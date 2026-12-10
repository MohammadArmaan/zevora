# Zevora — AI Architecture

> Status: Stage 0 draft for review

## 1. Principles

1. **Provider-agnostic.** Feature code depends on interfaces, never on Groq SDK types.
2. **Structured, validated output.** Every structured response is parsed by a Zod schema. If it fails, there is one repair retry, then a typed failure. Unvalidated model output never reaches the DB.
3. **Authorized context only.** Retrieval runs as the requesting user. It only returns messages that user is allowed to read (membership + `joinedAtSeq` + not deleted + conversation `aiEnabled`).
4. **Facts vs inference.** Answers separate retrieved facts (with source message IDs) from model inference.
5. **Human in the loop.** AI posts into a chat only in these cases: a member calls Zevora AI or a bot; a bot that a chat manager set to answer questions sees a message ending in "?"; or a member has turned on "Reply for me", which posts under their name with a visible "Auto-reply" label. It never passes itself off as a person typing, never confirms events and never acts in calls without visible consent. On calls, a person's speech is transcribed only after they agree, and everyone on the call can see that notes are being taken.
6. **Metered on the server.** Token counts come from provider responses; audio seconds come from server-measured media duration.

## 1a. What is built today

`modules/ai`: `llm.ts` (provider interface + Groq, falling back to the other model when one is out of quota), `prompts.ts`, `ai.service.ts`, `ai.routes.ts`.

- **Mention reply:** context is limited to messages every current member can see.
- **Private help:** `POST /conversations/:id/ai/summary` and `/ai/suggest`; limited to what the asker can see.
- **Per-chat bot behaviour:** chat managers give Zevora AI or an installed bot extra notes for that chat, and can let a bot answer questions without being tagged. Stored in `conversations.settings.botSettings`.
- **Reply for me** (`auto-reply.service.ts`): answers direct messages (groups only on @mention, if allowed) for someone who is away, using their instructions in `preferences.autoReply`. Limits: one per chat per 2 minutes, paused for 10 minutes after the person writes there, at most 2 per message, off where the chat has AI off, and auto-replies never trigger further replies.
- **Call notes** (`call-notes.service.ts`): each consenting browser records its own microphone in 20–35 s pieces (silence and muted time are not sent) and uploads them for transcription with Groq Whisper (`AI_MODEL_STT`). Audio is never stored. The transcript lives in Redis and is deleted once the summary is posted; long calls are folded into running notes. Limits: 6 pieces a minute per person and 18 for the whole server, because Groq's free tier allows 20, so about 9 people can be transcribed at once.
- **Controls:** `PUT /conversations/:id/ai` turns it off per chat (either person in a DM, admins in a group); on by default. Tone is the `aiTone` preference. 20 requests per person per 10 minutes.
- **Data leaves the server:** the names and text of recent messages, and call audio from people who agreed to notes, are sent to Groq. Say so in the privacy policy before launch.

The sections below are the wider design; the rest is not built yet.

## 2. Module layout (`apps/api/src/modules/ai`)

```
ai/
  providers/
    llm.provider.ts             interface LLMProvider
    groq.llm.provider.ts
    stt.provider.ts             interface SpeechToTextProvider
    groq.stt.provider.ts        (Groq-hosted Whisper models)
    tts.provider.ts             interface TextToSpeechProvider
    groq.tts.provider.ts        (if/when available on the account) + browser-TTS fallback on the client
    embedding.provider.ts       interface EmbeddingProvider
    local-onnx.embedding.provider.ts   self-hosted model in the worker
  core/
    ai-orchestrator.service.ts  entitlement check → context build → prompt → call → validate → meter → persist
    model-registry.ts           task → { provider, model, maxTokens, temperature, timeoutMs } from config/DB
    prompt-registry.ts          versioned prompt templates
    context-builder.ts          authorized retrieval + token budgeting + redaction
    output-validator.ts         Zod parse + repair loop
    usage-meter.ts
  services/
    chat-summary.service.ts
    conversation-search.service.ts
    message-assistant.service.ts
    humor.service.ts            GIF/meme suggestion
    event-extraction.service.ts
    meeting-intelligence.service.ts
  prompts/  (*.prompt.ts, versioned: summary.v1, event-extract.v1 …)
  jobs/     (processors for the `ai`, `embeddings`, `events` queues)
```

The **interviews** module (`modules/interviews`) has its own services (`interview.service`, `coding-interview.service`, `mcq.service`, `voice-turn.service`). It uses the same orchestrator and providers but never touches the messaging pipeline.

## 3. Provider interfaces

```ts
interface LLMProvider {
  id: string;
  generate(req: {
    model: string; messages: ChatMessage[]; temperature?: number; maxTokens?: number;
    responseFormat?: { type: 'json_object' } | { type: 'json_schema'; schema: JSONSchema };
    signal: AbortSignal;
  }): Promise<{ text: string; usage: { inputTokens: number; outputTokens: number }; model: string; latencyMs: number }>;
  stream(req: …): AsyncIterable<{ delta: string } | { usage: … }>;
}
interface SpeechToTextProvider { transcribe(audio: Readable | Buffer, opts: { language?: string; mime: string }): Promise<{ text: string; segments: Seg[]; durationSec: number }> }
interface TextToSpeechProvider { synthesize(text: string, opts: { voice: string; format: 'mp3'|'wav'|'opus' }): Promise<{ audio: Buffer; durationSec: number }> }
interface EmbeddingProvider { dims: number; model: string; embed(texts: string[]): Promise<number[][]> }
```

**Model registry:** model IDs live in config (`AI_MODEL_<TASK>` env vars with DB overrides), never in feature code. Example tasks: `summary`, `search_answer`, `assist`, `event_extract`, `humor_query`, `interview_question`, `interview_eval`, `meeting_summary`. A boot-time check (`GET /models` on Groq) logs a warning for any configured model that isn't available. **Model availability on Groq changes; verify before each deploy.**

**Resilience:** per-call timeout (default 20 s; streaming 60 s), 2 retries with jittered backoff on 429/5xx only, circuit breaker per provider (opens after consecutive failures, fails fast with `AI_UNAVAILABLE`), and a global concurrency limiter per provider so we stay inside Groq rate limits.

## 4. Orchestrator pipeline

```
request ─► entitlement check (plan + period usage, Redis counter)  ─✗─► 403 PLAN_LIMIT_REACHED
        ─► consent check (user AISettings + conversation.aiEnabled)  ─✗─► 403 AI_NOT_PERMITTED
        ─► context build (authorized retrieval, token budget, strip media URLs/PII-sensitive fields)
        ─► prompt render (prompt id + version recorded)
        ─► provider call (timeout/retry/circuit)
        ─► validate (Zod) ─✗─► 1 repair attempt ─✗─► AI_INVALID_OUTPUT (not billed beyond tokens used)
        ─► post-validate (e.g. every cited sourceMessageId ∈ retrieved set; drop the rest)
        ─► persist AIArtifact + AIUsage + UsageRecord (one transaction)
        ─► respond / emit ai:job:completed
```

Short interactive calls (assist, reply suggestions) run inline in the API. Long ones (summaries over many messages, meeting summaries, event extraction, embeddings) run as BullMQ jobs and stream progress via `ai:job:progress`.

**Prompt-injection hygiene:** conversation content is always placed in a delimited data block, with a system instruction that content is untrusted data. Outputs are only structured data or draft text shown to the user. The model has no tools that act on the user's behalf, so injection can at worst produce a bad suggestion that the user sees before using.

## 5. Features

### 5.1 Chat summaries

- Scopes: unread (`seq > lastReadSeq`), since last visit, explicit range, whole group (bounded).
- Large ranges use **map-reduce**: chunk by ~token budget → chunk summaries → final merge.
- Output schema:
  ```ts
  { overview: string, topics: {title, summary, sourceMessageIds[]}[], decisions: {text, sourceMessageIds[]}[],
    dates: {text, isoDate?, sourceMessageIds[]}[], tasks: {text, assigneeUserId?, sourceMessageIds[]}[],
    participants?: {userId, role?}[] }
  ```
- Cache: an artifact is keyed by `(conversationId, fromSeq, toSeq, promptVersion)` and reused when it is still valid. It is invalidated if a covered message is edited or deleted.

### 5.2 Natural-language conversation search (RAG)

1. Query understanding (small model): extract keywords, date range, people → JSON (validated).
2. Hybrid retrieval within the conversations the user can read:
   - Postgres FTS (`search_tsv @@ websearch_to_tsquery`) — always available.
   - pgvector similarity on `MessageEmbedding` — only for opted-in conversations.
   - Fusion with reciprocal-rank fusion; include ±3 surrounding messages for context.
3. Answer generation with schema `{ answer, facts: [{statement, sourceMessageIds}], inferences: [{statement, basis}], notFound: bool }`.
4. The UI renders facts with clickable source chips and labels inferences as "AI inference".

**Embeddings:** self-hosted. Default model: a small multilingual sentence-embedding model (e.g. `multilingual-e5-small`, 384 dims, ONNX quantized) running in the worker via `@huggingface/transformers`. Final choice in Stage 6 after an English/Hindi/Hinglish quality check. Messages are embedded asynchronously in batches; this is a worker concern and never blocks sending.

### 5.3 Message assistant

Actions: rewrite, shorten, expand, grammar, translate, professional, friendly, humorous, plus reply suggestions (last N messages as context). Returns up to 3 suggestions. The composer inserts the chosen text, and the user presses send. There is **no** endpoint that sends AI text.

### 5.4 Meme / GIF recommendations

1. Last ≤ 20 messages (authorized) → humor service infers tone and returns `{ tone, queries: string[] (≤ 3), avoid: string[] }`.
2. Queries run against **Zevora's own sticker/GIF library** (FTS on tags + embedding similarity), filtered by the user's `humorLevel`.
3. Safety: edgy and irreverent is allowed according to the user's setting. Hard blocks apply to slurs, content targeting protected groups, harassment of a specific real person, sexual content involving minors, and gore. Blocks are enforced by a blocklist filter on queries and a `nsfw/edgy` flag on library items, not only by the prompt.
4. The user picks and sends; AI never sends.

### 5.5 Event extraction

Trigger: after `message:new` in a conversation with `aiEnabled`, for members with `allowEventExtraction`. A cheap heuristic pre-filter (date/time words in en/hi, e.g. "tomorrow", "kal", "Saturday", "6 PM", "baje") decides whether to enqueue `events.extract` at all.

Schema:

```ts
{ isEvent: boolean, title?: string, date?: {text: string, iso?: string}, time?: {text: string, hhmm?: string},
  timezone?: { iana: string, source: 'EXPLICIT'|'USER_DEFAULT' } , durationMin?: number,
  participants?: { mentionedNames: string[], userIds: uuid[] }, confidence: number (0..1),
  missing: ('date'|'time'|'timezone'|'title')[], ambiguity?: string }
```

Rules (enforced in code, not only in prompts):

- Relative dates are resolved **in code** (not by the LLM) against the message's `createdAt` and the _recipient's_ timezone; the LLM only returns the textual expression and its interpretation.
- `confidence < 0.6` or any `missing` → proposal status `NEEDS_CLARIFICATION` (or discarded if `isEvent` is false). Never auto-confirmed.
- Timezone: an explicit mention wins; otherwise the recipient's profile timezone is used _as a proposal default_ and marked `USER_DEFAULT` in the UI.
- Dedupe: `dedupeKey = hash(conversationId, normalizedTitle, startsAt rounded to 15 min)`, unique per user.
- Confirmation creates `CalendarEvent` + `Reminder`s → BullMQ delayed jobs with deterministic job IDs.

### 5.6 Meeting intelligence (Professional AI)

- Transcription starts only through `/calls/:id/transcription` request → all participants see the indicator, and each participant must consent (non-consenting participants' audio tracks are excluded).
- Audio capture: in P2P/mesh, each consenting client records **its own** microphone in short chunks (MediaRecorder, ~15 s) and uploads them. With the SFU (Stage 5b), the server egress records per-track audio. Chunks → `stt` queue → `TranscriptSegment` with speaker = uploader.
- Post-meeting job: summary, decisions, action items (owner, due), follow-up questions, calendar proposals → `AIArtifact(MEETING_SUMMARY)` visible to participants.

### 5.7 Interviews (premium)

- **Mock interview (text/voice):** state machine `CONFIGURED → ASKING → AWAITING_ANSWER → EVALUATING → (FOLLOW_UP | NEXT) → REPORT`. The question plan is generated up front (validated), and follow-ups are generated per answer.
- **Voice loop:** browser records a turn (VAD-segmented) → upload → STT → LLM → TTS → audio played back. Speech-to-speech: the architecture keeps a `VoiceTurnProvider` interface so a native speech-to-speech model can replace the STT→LLM→TTS chain later. Free fallback: browser `SpeechSynthesis` for TTS.
- **Evaluation schema:** `{ score 0–10, strengths[], weaknesses[], mistakes:[{what, why, better}], modelAnswerOutline }`.
- **Coding mode:** question generation (with hidden + visible tests, validated), Monaco editor in the browser, submissions → `sandbox-runner` (never the API process). AI hints are levelled (nudge → approach → pseudo-code). Complexity analysis + feedback come after submission.
- **MCQ:** generated with an answer key and explanations, validated (exactly one correct option, options unique), timed on the server (`startedAt` + duration checked on submit).
- **Integrity boundary:** this module is for practice and _authorized_ assessments. Zevora will not provide covert listening or hidden answer overlays for real interviews. The meeting assistant is always visible to every participant.

## 6. Usage metering

| Feature key                                              | Unit     | Source of truth                                 |
| -------------------------------------------------------- | -------- | ----------------------------------------------- |
| `ai.tokens`                                              | tokens   | provider usage response                         |
| `ai.summary.count`, `ai.assist.count`, `ai.search.count` | requests | orchestrator                                    |
| `ai.stt.seconds`                                         | seconds  | ffprobe duration of the uploaded audio (server) |
| `ai.tts.seconds`                                         | seconds  | duration of the synthesized audio               |
| `interview.sessions`                                     | sessions | interviews service                              |
| `sandbox.exec.ms`                                        | ms       | runner report (signed)                          |
| `meeting.transcription.seconds`                          | seconds  | STT durations                                   |

The check before a call uses a Redis counter (`usage:<userId>:<feature>:<period>`). The record after a call is written to `UsageRecord` (idempotent by `(sourceType, sourceId, featureKey)`) and the counter is incremented. A nightly reconciliation job rebuilds Redis counters from Postgres.

## 7. Testing strategy

- Provider fakes implement the same interfaces (**used only in tests**, never in production paths).
- Contract tests for every output schema with recorded good/bad outputs (invalid JSON, missing fields, hallucinated source IDs).
- Event-extraction golden set (en/hi/Hinglish, ambiguous dates, timezones, DST edges) with expected proposals.
- Authorization tests: retrieval never returns messages from non-member conversations or from before `joinedAtSeq`.
- Timeout/circuit-breaker tests and plan-limit tests.
