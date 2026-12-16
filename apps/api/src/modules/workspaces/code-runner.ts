import type { ServerLanguage } from '@zevora/contracts';
import { z } from 'zod';
import type { Logger } from '../../infra/logger.js';
import { AppError } from '../../lib/app-error.js';

/** Wandbox (wandbox.org): free, no key, shared with the whole internet and sometimes busy. */
const ENDPOINT = 'https://wandbox.org/api/compile.json';
const COMPILERS: Record<ServerLanguage, string> = {
  c: 'gcc-13.2.0-c',
  cpp: 'gcc-13.2.0',
  java: 'openjdk-jdk-22+36',
  go: 'go-1.26.11',
  rust: 'rust-1.100.0',
  csharp: 'mono-6.12.0.199',
  php: 'php-8.3.12',
  ruby: 'ruby-4.0.2',
};
/** Go alone can take most of a minute there. */
const TIMEOUT_MS = 90_000;
const OUTPUT_MAX = 20_000;

const responseSchema = z.object({
  status: z.string().optional(),
  signal: z.string().optional(),
  compiler_error: z.string().optional(),
  program_output: z.string().optional(),
  program_error: z.string().optional(),
});
type Reply = z.infer<typeof responseSchema>;

const clip = (text: string) =>
  text.length > OUTPUT_MAX ? `${text.slice(0, OUTPUT_MAX)}\n… output cut here` : text;

/** Their container failed to start: nothing of ours ran. */
const hiccup = (reply: Reply) =>
  /OCI runtime error|Resource temporarily unavailable/.test(
    `${reply.compiler_error ?? ''}${reply.program_error ?? ''}`,
  ) && !reply.program_output;

/** The source is saved as `prog.java`, so no type in it may be `public`. */
const prepare = (language: ServerLanguage, code: string) =>
  language === 'java'
    ? code.replace(
        /\bpublic\s+(?=(?:(?:final|abstract)\s+)?(?:class|interface|record|enum)\b)/g,
        '',
      )
    : code;

export class CodeRunner {
  constructor(
    private readonly logger: Logger,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async run(language: ServerLanguage, code: string, stdin: string) {
    const startedAt = Date.now();
    let reply = await this.send(language, code, stdin);
    if (hiccup(reply)) {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      reply = await this.send(language, code, stdin);
    }
    if (hiccup(reply)) throw busy();
    const status = Number.parseInt(reply.status ?? '', 10);
    const errors = [reply.compiler_error, reply.program_error, reply.signal]
      .filter(Boolean)
      .join('\n');
    return {
      output: clip(reply.program_output ?? ''),
      errors: clip(errors),
      exitCode: Number.isNaN(status) ? null : status,
      durationMs: Date.now() - startedAt,
    };
  }

  private async send(language: ServerLanguage, code: string, stdin: string): Promise<Reply> {
    try {
      const response = await this.fetcher(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'code-runner' },
        body: JSON.stringify({
          compiler: COMPILERS[language],
          code: prepare(language, code),
          stdin,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`compile service answered ${response.status}`);
      return responseSchema.parse(await response.json());
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new AppError(
          'SERVICE_UNAVAILABLE',
          'The run took too long. Check for a loop that never ends.',
        );
      }
      this.logger.warn({ err: error, language }, 'code run failed');
      throw busy();
    }
  }
}

const busy = () =>
  new AppError('SERVICE_UNAVAILABLE', 'The free compile service is busy. Try again in a moment.');
