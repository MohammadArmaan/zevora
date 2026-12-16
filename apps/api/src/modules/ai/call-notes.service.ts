import type { AiGate } from '../billing/ai-gate.js';
import { randomUUID } from 'node:crypto';
import { ASSISTANT_NAME, type CallNotesDto, type CallNotesState } from '@zevora/contracts';
import type { PrismaClient } from '@zevora/db';
import type { Redis } from 'ioredis';
import type { Logger } from '../../infra/logger.js';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { AppError } from '../../lib/app-error.js';
import { RULES } from '../../middleware/rate-limit.js';
import type { ChatSettings, ConversationsService } from '../chat/conversations.service.js';
import type { MessagesService } from '../chat/messages.service.js';
import type { RealtimeHub } from '../realtime/hub.js';
import { plainText } from './ai.service.js';
import type { LlmProvider, SpeechToText } from './llm.js';
import { callDigestPrompt, callSummaryPrompt, withChatNotes } from './prompts.js';
import { requireInside, shutOut } from '../organizations/walls.js';

/** Long enough for any call; also how an abandoned transcript disappears. */
const TTL_S = 6 * 3600;
/** After the call ends, the last pieces of speech are still on their way. */
const DEFAULT_GRACE_MS = 8_000;
/** Above this much unsummarised speech, the older part is folded into running notes. */
const FOLD_ABOVE = 10_000;
const SUMMARY_MAX_CHARS = 3_800;

const stateKey = (conversationId: string) => `notes:${conversationId}`;
const linesKey = (id: string) => `notes-lines:${id}`;
const digestKey = (id: string) => `notes-digest:${id}`;

interface NotesState extends Omit<CallNotesDto, 'consented' | 'declined'> {
  startedBy: string;
  consented: string[];
  declined: string[];
  /** Everyone who agreed at any point, for the "notes include" line. */
  heard: string[];
}

interface Line {
  at: number;
  name: string;
  text: string;
}

export interface CallPresence {
  isOnCall(userId: string, conversationId: string): Promise<boolean>;
}

const clean = (text: string) => text.replace(/\s+/g, ' ').replace(/[<>]/g, '').trim();
const asText = (lines: Line[]) =>
  [...lines]
    .sort((a, b) => a.at - b.at)
    .map((l) => `${l.name}: ${l.text}`)
    .join('\n');
const toDto = ({ startedBy: _startedBy, heard: _heard, ...dto }: NotesState): CallNotesDto => dto;

/**
 * Notes for a call. Browsers send short recordings of their own microphone, and only after
 * their owner agreed. Audio is transcribed and dropped; the words live in Redis until the
 * summary is posted.
 */
export class CallNotesService {
  constructor(
    private readonly redis: Redis,
    private readonly prisma: PrismaClient,
    private readonly conversations: ConversationsService,
    private readonly messages: MessagesService,
    private readonly hub: RealtimeHub,
    private readonly limiter: RateLimiter,
    private readonly gate: AiGate,
    private readonly llm: LlmProvider | undefined,
    private readonly stt: SpeechToText | undefined,
    private readonly calls: CallPresence[],
    private readonly logger: Logger,
    private readonly graceMs = DEFAULT_GRACE_MS,
  ) {}

  async state(userId: string, conversationId: string): Promise<CallNotesState> {
    await this.conversations.requireMember(userId, conversationId);
    await requireInside(this.prisma, userId, conversationId);
    const state = await this.load(conversationId);
    const available =
      !!this.llm && !!this.stt && (await this.settings(conversationId)).aiEnabled !== false;
    return { available, notes: state ? toDto(state) : null };
  }

  async start(userId: string, conversationId: string, botId: string): Promise<CallNotesDto> {
    await this.requireOnCall(userId, conversationId);
    await this.requireAvailable(conversationId);
    const noteTaker = await this.noteTaker(conversationId, botId);
    const state: NotesState = {
      id: randomUUID(),
      conversationId,
      startedBy: userId,
      startedByName: await this.nameOf(userId),
      startedAt: new Date().toISOString(),
      noteTaker,
      consented: [userId],
      declined: [],
      ending: false,
      heard: [userId],
    };
    const created = await this.redis.set(
      stateKey(conversationId),
      JSON.stringify(state),
      'EX',
      TTL_S,
      'NX',
    );
    if (!created) throw new AppError('CONFLICT', 'Notes are already being taken');
    return this.announce(state);
  }

  async consent(userId: string, conversationId: string, agree: boolean): Promise<CallNotesDto> {
    await this.requireOnCall(userId, conversationId);
    // Two people answering at once must not overwrite each other.
    return this.locked(conversationId, async () => {
      const state = await this.require(conversationId);
      const without = (ids: string[]) => ids.filter((id) => id !== userId);
      state.consented = agree ? [...without(state.consented), userId] : without(state.consented);
      state.declined = agree ? without(state.declined) : [...without(state.declined), userId];
      if (agree) state.heard = [...without(state.heard), userId];
      await this.save(state);
      return this.announce(state);
    });
  }

  /** A short recording of the sender's own voice. */
  async addAudio(
    userId: string,
    conversationId: string,
    audio: { buffer: Buffer; mimeType: string; at: number },
  ): Promise<void> {
    await this.conversations.requireMember(userId, conversationId);
    await requireInside(this.prisma, userId, conversationId);
    // No "on the call" check: the last piece arrives just after hanging up.
    const state = await this.require(conversationId);
    if (!state.consented.includes(userId)) {
      throw new AppError('FORBIDDEN', 'Agree to the notes before sending audio');
    }
    await this.requireAvailable(conversationId);
    if (
      !(await this.limiter.consume(RULES.notesAudio, userId)).allowed ||
      !(await this.limiter.consume(RULES.notesAudioAll, 'all')).allowed
    ) {
      throw new AppError('RATE_LIMITED', 'The note taker is busy');
    }
    let text: string;
    try {
      text = await this.stt!.transcribe(audio.buffer, audio.mimeType);
    } catch (error) {
      this.logger.warn({ err: error, conversationId }, 'transcription failed');
      throw new AppError('AI_UNAVAILABLE', 'Could not transcribe that');
    }
    if (!clean(text)) return;
    const startedAt = Date.parse(state.startedAt);
    const line: Line = {
      // Their clock, kept within the call so a wrong one cannot scramble the order.
      at: Math.min(Math.max(audio.at, startedAt), Date.now()),
      name: clean(await this.nameOf(userId)),
      text: clean(text).slice(0, 2_000),
    };
    await this.redis.rpush(linesKey(state.id), JSON.stringify(line));
    await this.redis.expire(linesKey(state.id), TTL_S);
    await this.fold(state).catch((error: unknown) =>
      this.logger.warn({ err: error, conversationId }, 'could not fold call notes'),
    );
  }

  /** What has been said so far, for the person asking only. */
  async soFar(userId: string, conversationId: string): Promise<{ summary: string }> {
    await this.requireOnCall(userId, conversationId);
    const state = await this.require(conversationId);
    await this.gate.require(userId, 'Give the note taker a few minutes');
    return { summary: (await this.summarise(state)) ?? 'Nothing has been picked up yet.' };
  }

  /** Someone on the call stops the notes; the summary goes to the chat. */
  async stop(userId: string, conversationId: string): Promise<void> {
    await this.requireOnCall(userId, conversationId);
    await this.require(conversationId);
    // Not awaited: transcribing the last pieces and summarising takes a while.
    void this.finish(conversationId);
  }

  /** Posts the summary and forgets the transcript. Safe to call when there are no notes. */
  async finish(conversationId: string): Promise<void> {
    try {
      const state = await this.load(conversationId);
      if (!state) return;
      const claimed = await this.redis.set(`notes-ending:${state.id}`, '1', 'EX', 120, 'NX');
      if (!claimed) return;
      await this.locked(conversationId, async () => {
        const current = await this.require(conversationId);
        current.ending = true;
        await this.save(current);
        await this.announce(current);
      });
      await new Promise((resolve) => setTimeout(resolve, this.graceMs));
      const latest = (await this.load(conversationId)) ?? state;
      let summary: string | null;
      try {
        summary = await this.summarise(latest);
      } catch (error) {
        this.logger.warn({ err: error, conversationId }, 'call summary failed');
        summary = 'I could not write the summary this time. Sorry about that.';
      }
      await this.redis.del(stateKey(conversationId), linesKey(state.id), digestKey(state.id));
      await this.tell(conversationId, null);
      // Nothing was picked up: no point posting an empty note.
      if (!summary) return;
      const names = await Promise.all(latest.heard.map((id) => this.nameOf(id)));
      const { id, name, emoji } = latest.noteTaker;
      await this.messages.postAssistant(conversationId, {
        body: `📝 Call notes (voices included: ${names.join(', ')})\n\n${summary}`,
        requestedBy: latest.startedBy,
        ...(id === 'zevora' ? {} : { bot: { id, name, emoji } }),
      });
    } catch (error) {
      this.logger.error({ err: error, conversationId }, 'could not finish call notes');
    }
  }

  private async lines(id: string): Promise<Line[]> {
    return (await this.redis.lrange(linesKey(id), 0, -1)).map((raw) => JSON.parse(raw) as Line);
  }

  private async summarise(state: NotesState): Promise<string | null> {
    const digest = await this.redis.get(digestKey(state.id));
    const transcript = asText(await this.lines(state.id));
    if (!digest && !transcript) return null;
    const bot =
      state.noteTaker.id === 'zevora'
        ? null
        : await this.prisma.bot.findUnique({ where: { id: state.noteTaker.id } });
    const notes = (await this.settings(state.conversationId)).botSettings?.[state.noteTaker.id]
      ?.notes;
    const system = callSummaryPrompt(bot);
    const answer = await this.llm!.generate({
      system: notes ? withChatNotes(system, notes) : system,
      user: `<call>\n${digest ? `Notes from earlier in the call:\n${digest}\n\n` : ''}${transcript}\n</call>`,
      tier: 'smart',
      maxTokens: 1_800,
      temperature: 0.3,
    });
    return plainText(answer).slice(0, SUMMARY_MAX_CHARS);
  }

  /** Keeps a long meeting within the model's budget. */
  private async fold(state: NotesState): Promise<void> {
    const lines = await this.lines(state.id);
    if (asText(lines).length <= FOLD_ABOVE) return;
    const lock = `notes-folding:${state.id}`;
    if (!(await this.redis.set(lock, '1', 'EX', 60, 'NX'))) return;
    try {
      const digest = (await this.redis.get(digestKey(state.id))) ?? '(none yet)';
      const updated = await this.llm!.generate({
        system: callDigestPrompt,
        user: `Notes so far:\n${digest}\n\n<call>\n${asText(lines)}\n</call>`,
        tier: 'fast',
        maxTokens: 1_500,
        temperature: 0.2,
      });
      await this.redis.set(digestKey(state.id), updated.slice(0, 5_000), 'EX', TTL_S);
      // Only what was folded; anything said meanwhile stays.
      await this.redis.ltrim(linesKey(state.id), lines.length, -1);
    } finally {
      await this.redis.del(lock);
    }
  }

  private async noteTaker(conversationId: string, botId: string) {
    if (botId === 'zevora') return { id: 'zevora', name: ASSISTANT_NAME, emoji: '✨' };
    const installed = await this.prisma.conversationBot.findUnique({
      where: { conversationId_botId: { conversationId, botId } },
      select: { bot: { select: { id: true, name: true, emoji: true } } },
    });
    if (!installed) throw new AppError('NOT_FOUND', 'That bot is not in this chat');
    return installed.bot;
  }

  private async requireOnCall(userId: string, conversationId: string): Promise<void> {
    await this.conversations.requireMember(userId, conversationId);
    await requireInside(this.prisma, userId, conversationId);
    for (const calls of this.calls) {
      if (await calls.isOnCall(userId, conversationId)) return;
    }
    throw new AppError('FORBIDDEN', 'Join the call first');
  }

  private async requireAvailable(conversationId: string): Promise<void> {
    if (!this.llm || !this.stt) {
      throw new AppError('AI_UNAVAILABLE', 'Call notes are not set up on this server');
    }
    if ((await this.settings(conversationId)).aiEnabled === false) {
      throw new AppError('AI_NOT_PERMITTED', 'Zevora AI is turned off in this chat');
    }
  }

  private async settings(conversationId: string): Promise<ChatSettings> {
    const row = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { settings: true },
    });
    return (row?.settings ?? {}) as ChatSettings;
  }

  private async nameOf(userId: string): Promise<string> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: { displayName: true },
    });
    return profile?.displayName ?? 'Someone';
  }

  private async load(conversationId: string): Promise<NotesState | null> {
    const raw = await this.redis.get(stateKey(conversationId));
    return raw ? (JSON.parse(raw) as NotesState) : null;
  }

  private async require(conversationId: string): Promise<NotesState> {
    const state = await this.load(conversationId);
    if (!state) throw new AppError('NOT_FOUND', 'No notes are being taken');
    return state;
  }

  private async save(state: NotesState): Promise<void> {
    await this.redis.set(stateKey(state.conversationId), JSON.stringify(state), 'EX', TTL_S);
  }

  private async locked<T>(conversationId: string, work: () => Promise<T>): Promise<T> {
    const lock = `notes-lock:${conversationId}`;
    for (let tries = 0; !(await this.redis.set(lock, '1', 'PX', 3_000, 'NX')); tries++) {
      if (tries > 100) throw new AppError('CONFLICT', 'Please try again');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    try {
      return await work();
    } finally {
      await this.redis.del(lock);
    }
  }

  private async announce(state: NotesState): Promise<CallNotesDto> {
    const notes = toDto(state);
    await this.tell(state.conversationId, notes);
    return notes;
  }

  /** To each member: someone in a brand-new DM has not joined its live room yet. */
  private async tell(conversationId: string, notes: CallNotesDto | null): Promise<void> {
    const members = await this.prisma.conversationMember.findMany({
      where: { conversationId, leftAt: null },
      select: { userId: true },
    });
    const shut = await shutOut(this.prisma, conversationId);
    for (const { userId } of members.filter((m) => !shut.has(m.userId))) {
      this.hub.toUser(userId, 'callnotes:updated', { conversationId, notes });
    }
  }
}
