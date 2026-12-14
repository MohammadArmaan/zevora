import type { Logger } from '../../infra/logger.js';
import { AppError } from '../../lib/app-error.js';

export interface LlmRequest {
  system: string;
  user: string;
  /** `fast` for as-you-type help, `smart` for replies and summaries. */
  tier: 'fast' | 'smart';
  maxTokens: number;
  temperature: number;
  json?: boolean;
  /** Pictures for the model to look at (JPEG, already small). Needs a vision model. */
  images?: Array<{ mime: string; base64: string }>;
}

/** The only thing feature code knows about the model vendor. */
export interface LlmProvider {
  generate(request: LlmRequest): Promise<string>;
}

const URL = 'https://api.groq.com/openai/v1/chat/completions';
const TIMEOUT_MS = 20_000;

export class GroqProvider implements LlmProvider {
  constructor(
    private readonly apiKey: string,
    private readonly models: Record<LlmRequest['tier'], string>,
    private readonly logger: Logger,
    private readonly visionModel?: string,
  ) {}

  async generate(request: LlmRequest): Promise<string> {
    if (request.images?.length) {
      // Only the vision model can read pictures, so there is no other model to fall back to.
      if (!this.visionModel) {
        throw new AppError('AI_UNAVAILABLE', 'Zevora AI cannot look at pictures on this server.');
      }
      try {
        const text = await this.call(this.visionModel, request);
        if (text) return text;
      } catch (error) {
        this.logger.warn({ err: error, model: this.visionModel }, 'vision call failed');
      }
      throw new AppError(
        'AI_UNAVAILABLE',
        'Zevora AI could not look at that picture. Try again in a minute.',
      );
    }
    const preferred = this.models[request.tier];
    // Free-tier quotas are per model, so the other one often still has room.
    const backup = this.models[request.tier === 'smart' ? 'fast' : 'smart'];
    for (const model of new Set([preferred, backup])) {
      try {
        const text = await this.call(model, request);
        if (text) return text;
        this.logger.warn({ model }, 'model returned no text');
      } catch (error) {
        this.logger.warn({ err: error, model }, 'model call failed');
      }
    }
    throw new AppError(
      'AI_UNAVAILABLE',
      'Zevora AI is catching its breath. Try again in a minute.',
    );
  }

  private async call(model: string, request: LlmRequest): Promise<string> {
    const response = await fetch(URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify({
        model,
        temperature: request.temperature,
        max_completion_tokens: request.maxTokens,
        // These models think before answering; keep that short and out of the reply.
        ...(model.includes('gpt-oss') ? { reasoning_effort: 'low', include_reasoning: false } : {}),
        ...(request.json ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          { role: 'system', content: request.system },
          {
            role: 'user',
            content: request.images?.length
              ? [
                  { type: 'text', text: request.user },
                  ...request.images.map((image) => ({
                    type: 'image_url',
                    image_url: { url: `data:${image.mime};base64,${image.base64}` },
                  })),
                ]
              : request.user,
          },
        ],
      }),
    });
    if (!response.ok) throw new Error(`Groq answered ${response.status}`);
    const body = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    return body.choices?.[0]?.message?.content?.trim() ?? '';
  }
}

export interface SpeechToText {
  /** The words in a short recording; empty when nothing was said. */
  transcribe(audio: Buffer, mimeType: string): Promise<string>;
}

const STT_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';

export class GroqSpeechToText implements SpeechToText {
  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async transcribe(audio: Buffer, mimeType: string): Promise<string> {
    const form = new FormData();
    // Groq picks the decoder from the file name.
    const extension = mimeType.includes('mp4') ? 'mp4' : mimeType.includes('ogg') ? 'ogg' : 'webm';
    form.append('file', new Blob([new Uint8Array(audio)], { type: mimeType }), `a.${extension}`);
    form.append('model', this.model);
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0');
    const response = await fetch(STT_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      body: form,
    });
    if (!response.ok) throw new Error(`Groq answered ${response.status}`);
    const body = (await response.json()) as {
      segments?: Array<{ text: string; no_speech_prob?: number }>;
      text?: string;
    };
    // Whisper invents phrases for silence and noise; it also says how likely that is.
    const spoken = body.segments
      ? body.segments
          .filter((s) => (s.no_speech_prob ?? 0) < 0.6)
          .map((s) => s.text)
          .join('')
      : (body.text ?? '');
    return spoken.trim();
  }
}
