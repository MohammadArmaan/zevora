/**
 * Runs JavaScript, TypeScript and Python on the reader's own device. The code may have been
 * written by a colleague, so it runs in a sandboxed frame with its own opaque origin: it cannot
 * read this page, its storage or its cookies.
 */
export interface RunOutput {
  output: string;
  errors: string;
  exitCode: number | null;
  durationMs: number;
}

export type BrowserLanguage = 'javascript' | 'typescript' | 'python';

const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v314.0.8/full/';
const OUTPUT_MAX = 20_000;
const SCRIPT_MS = 10_000;
/** First Python run downloads the interpreter. */
const LOAD_MS = 90_000;
const PYTHON_MS = 20_000;

const WORKER = `
const out = (stream, text) => postMessage({ type: 'out', stream, text });
const show = (v) => {
  if (typeof v === 'string') return v;
  if (v instanceof Error) return v.stack || String(v);
  try { return JSON.stringify(v) ?? String(v); } catch { return String(v); }
};
for (const [name, stream] of [['log','out'],['info','out'],['debug','out'],['warn','err'],['error','err']]) {
  console[name] = (...args) => out(stream, args.map(show).join(' ') + '\\n');
}
let python;
onmessage = async ({ data: { language, code, stdin } }) => {
  const lines = stdin ? stdin.split('\\n') : [];
  let line = 0;
  try {
    if (language === 'python') {
      if (!python) {
        const { loadPyodide } = await import('${PYODIDE}pyodide.mjs');
        python = await loadPyodide({ indexURL: '${PYODIDE}' });
      }
      postMessage({ type: 'started' });
      python.setStdout({ batched: (text) => out('out', text + '\\n') });
      python.setStderr({ batched: (text) => out('err', text + '\\n') });
      python.setStdin({ stdin: () => (line < lines.length ? lines[line++] : undefined) });
      await python.loadPackagesFromImports(code);
      const globals = python.globals.get('dict')();
      globals.set('__name__', '__main__');
      try { await python.runPythonAsync(code, { globals }); } finally { globals.destroy(); }
    } else {
      const input = () => (line < lines.length ? lines[line++] : '');
      const Script = (async () => {}).constructor;
      await new Script('input', 'stdin', code)(input, stdin);
      // Give timers that were just started a moment to print.
      await new Promise((done) => setTimeout(done, 200));
    }
    postMessage({ type: 'done', exitCode: 0 });
  } catch (error) {
    out('err', String((error && error.message) || error));
    postMessage({ type: 'done', exitCode: 1 });
  }
};
`;

const FRAME = `<script>
let worker;
addEventListener('message', (event) => {
  if (event.source !== parent) return;
  if (!worker) {
    // A data: module worker: Python needs a module, and Chrome will not start one from a blob here.
    worker = new Worker('data:text/javascript;charset=utf-8,' + encodeURIComponent(${JSON.stringify(WORKER).replace(/</g, '\\u003c')}), { type: 'module' });
    worker.onmessage = (message) => parent.postMessage(message.data, '*');
    worker.onerror = (error) => {
      parent.postMessage({ type: 'out', stream: 'err', text: error.message || 'The program crashed' }, '*');
      parent.postMessage({ type: 'done', exitCode: 1 }, '*');
    };
  }
  worker.postMessage(event.data);
});
parent.postMessage({ type: 'ready' }, '*');
</script>`;

type Message =
  | { type: 'ready' }
  | { type: 'started' }
  | { type: 'out'; stream: 'out' | 'err'; text: string }
  | { type: 'done'; exitCode: number };

export class BrowserRunner {
  private frame: HTMLIFrameElement | null = null;
  private frameIsPython = false;
  private cancel: ((reason: string) => void) | null = null;

  async run(language: BrowserLanguage, source: string, stdin: string): Promise<RunOutput> {
    const startedAt = performance.now();
    let code = source;
    if (language === 'typescript') {
      try {
        const { transform } = await import('sucrase');
        code = transform(source, { transforms: ['typescript'] }).code;
      } catch (error) {
        return {
          output: '',
          errors: error instanceof Error ? error.message : 'Could not read the TypeScript',
          exitCode: 1,
          durationMs: Math.round(performance.now() - startedAt),
        };
      }
    }
    const python = language === 'python';
    // Python keeps its frame, so the interpreter loads once. JavaScript always starts clean.
    if (!python || !this.frameIsPython) this.destroyFrame();

    return new Promise((resolve) => {
      let output = '';
      let errors = '';
      let timer: ReturnType<typeof setTimeout>;
      const finish = (exitCode: number | null, keep: boolean) => {
        clearTimeout(timer);
        window.removeEventListener('message', onMessage);
        this.cancel = null;
        if (!keep) this.destroyFrame();
        resolve({
          output,
          errors,
          exitCode,
          durationMs: Math.round(performance.now() - startedAt),
        });
      };
      const stop = (reason: string) => {
        errors += `${errors ? '\n' : ''}${reason}`;
        finish(null, false);
      };
      const limit = (ms: number) => {
        clearTimeout(timer);
        timer = setTimeout(
          () => stop(`Stopped after ${ms / 1000} seconds. Check for a loop that never ends.`),
          ms,
        );
      };
      const send = () =>
        this.frame?.contentWindow?.postMessage(
          { language: python ? 'python' : 'javascript', code, stdin },
          '*',
        );
      const onMessage = (event: MessageEvent<Message>) => {
        if (!this.frame || event.source !== this.frame.contentWindow) return;
        const message = event.data;
        if (message.type === 'ready') send();
        else if (message.type === 'started') limit(PYTHON_MS);
        else if (message.type === 'out') {
          if (message.stream === 'out') output += message.text;
          else errors += message.text;
          if (output.length + errors.length > OUTPUT_MAX) {
            output = output.slice(0, OUTPUT_MAX);
            stop('Stopped: too much output');
          }
        } else if (message.type === 'done') finish(message.exitCode, python);
      };

      window.addEventListener('message', onMessage);
      this.cancel = stop;
      limit(python ? LOAD_MS : SCRIPT_MS);
      if (this.frame) send();
      else {
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.style.display = 'none';
        frame.srcdoc = FRAME;
        document.body.append(frame);
        this.frame = frame;
        this.frameIsPython = python;
      }
    });
  }

  stop(): void {
    this.cancel?.('Stopped');
  }

  dispose(): void {
    this.stop();
    this.destroyFrame();
  }

  private destroyFrame(): void {
    this.frame?.remove();
    this.frame = null;
    this.frameIsPython = false;
  }
}
