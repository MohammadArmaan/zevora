'use client';

import { indentWithTab } from '@codemirror/commands';
import type { Extension } from '@codemirror/state';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { keymap } from '@codemirror/view';
import { CODE_LANGUAGES, type CodeLanguage, type WorkspaceDto } from '@zevora/contracts';
import { basicSetup, EditorView } from 'codemirror';
import { Loader2, Play, Square } from 'lucide-react';
import { useTheme } from 'next-themes';
import { useEffect, useRef, useState } from 'react';
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next';
import * as Y from 'yjs';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api/errors';
import { workspacesApi } from './api';
import { BrowserRunner, type RunOutput } from './runner';
import type { SharedDoc } from './use-shared-doc';

/** The last run, shared so everyone in the file sees the same result. */
interface Run extends RunOutput {
  by: string;
  language: CodeLanguage;
}

async function syntaxOf(language: CodeLanguage): Promise<Extension> {
  switch (language) {
    case 'javascript':
      return (await import('@codemirror/lang-javascript')).javascript();
    case 'typescript':
      return (await import('@codemirror/lang-javascript')).javascript({ typescript: true });
    case 'python':
      return (await import('@codemirror/lang-python')).python();
    case 'html':
      return (await import('@codemirror/lang-html')).html();
    case 'c':
    case 'cpp':
      return (await import('@codemirror/lang-cpp')).cpp();
    case 'java':
      return (await import('@codemirror/lang-java')).java();
    case 'go':
      return (await import('@codemirror/lang-go')).go();
    case 'rust':
      return (await import('@codemirror/lang-rust')).rust();
    case 'php':
      return (await import('@codemirror/lang-php')).php();
    case 'csharp':
    case 'ruby': {
      const { StreamLanguage } = await import('@codemirror/language');
      return StreamLanguage.define(
        language === 'ruby'
          ? (await import('@codemirror/legacy-modes/mode/ruby')).ruby
          : (await import('@codemirror/legacy-modes/mode/clike')).csharp,
      );
    }
  }
}

const fill = EditorView.theme({
  '&': { height: '100%', fontSize: '13px' },
  '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--font-mono, monospace)' },
});

export function CodeEditor({
  shared,
  workspace,
  myName,
}: {
  shared: SharedDoc;
  workspace: WorkspaceDto;
  myName: string;
}) {
  const { doc, awareness, loaded, canEdit } = shared;
  const { resolvedTheme } = useTheme();
  const holder = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const [parts] = useState(() => ({
    syntax: new Compartment(),
    theme: new Compartment(),
    editable: new Compartment(),
  }));
  const [runner] = useState(() => new BrowserRunner());
  const [language, setLanguage] = useState<CodeLanguage>(workspace.language ?? 'javascript');
  const [run, setRun] = useState<Run>();
  const [running, setRunning] = useState(false);
  const [stdin, setStdin] = useState('');
  const [preview, setPreview] = useState<string>();
  /** The key binding outlives renders, so it reaches the current Run through this. */
  const runNow = useRef(() => {});

  useEffect(() => () => runner.dispose(), [runner]);

  useEffect(() => {
    const text = doc.getText('code');
    const undoManager = new Y.UndoManager(text);
    const editor = new EditorView({
      parent: holder.current!,
      state: EditorState.create({
        doc: text.toString(),
        extensions: [
          Prec.highest(keymap.of([{ key: 'Mod-Enter', run: () => (runNow.current(), true) }])),
          keymap.of([...yUndoManagerKeymap, indentWithTab]),
          basicSetup,
          fill,
          parts.syntax.of([]),
          parts.theme.of([]),
          parts.editable.of([EditorState.readOnly.of(true)]),
          yCollab(text, awareness, { undoManager }),
        ],
      }),
    });
    view.current = editor;
    return () => {
      view.current = null;
      editor.destroy();
      undoManager.destroy();
    };
  }, [doc, awareness, parts]);

  // Read-only until the stored text has arrived, or typing would land above it.
  useEffect(() => {
    view.current?.dispatch({
      effects: parts.editable.reconfigure(EditorState.readOnly.of(!(loaded && canEdit))),
    });
  }, [loaded, canEdit, parts]);

  useEffect(() => {
    view.current?.dispatch({
      effects: parts.theme.reconfigure(resolvedTheme === 'dark' ? oneDark : []),
    });
  }, [resolvedTheme, parts]);

  useEffect(() => {
    let current = true;
    void syntaxOf(language).then((syntax) => {
      if (current) view.current?.dispatch({ effects: parts.syntax.reconfigure(syntax) });
    });
    return () => {
      current = false;
    };
  }, [language, parts]);

  useEffect(() => {
    const meta = doc.getMap<CodeLanguage>('meta');
    const runs = doc.getMap<Run>('run');
    const onMeta = () => {
      const next = meta.get('language');
      if (next) setLanguage(next);
    };
    const onRun = () => setRun(runs.get('last'));
    meta.observe(onMeta);
    runs.observe(onRun);
    return () => {
      meta.unobserve(onMeta);
      runs.unobserve(onRun);
    };
  }, [doc]);

  const chosen = CODE_LANGUAGES.find((l) => l.id === language)!;

  const choose = (next: CodeLanguage) => {
    setLanguage(next);
    setPreview(undefined);
    doc.getMap('meta').set('language', next);
    void workspacesApi.update(workspace.id, { language: next }).catch(() => {});
  };

  const publish = (result: RunOutput) => {
    const next = { ...result, by: myName, language };
    if (canEdit) doc.getMap<Run>('run').set('last', next);
    else setRun(next);
  };

  const start = async () => {
    const code = doc.getText('code').toString();
    if (!loaded || running || !code.trim()) return;
    if (language === 'html') return setPreview(code);
    setRunning(true);
    const startedAt = performance.now();
    try {
      if (language === 'javascript' || language === 'typescript' || language === 'python') {
        publish(await runner.run(language, code, stdin));
      } else {
        publish(await workspacesApi.run(workspace.id, { language, code, stdin }));
      }
    } catch (error) {
      publish({
        output: '',
        errors: errorMessage(error),
        exitCode: null,
        durationMs: Math.round(performance.now() - startedAt),
      });
    }
    setRunning(false);
  };
  useEffect(() => {
    runNow.current = () => void start();
  });

  const onServer = chosen.runs === 'server';

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <Select
          value={language}
          onValueChange={(v) => choose(v as CodeLanguage)}
          disabled={!canEdit}
        >
          <SelectTrigger size="sm" aria-label="Language">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CODE_LANGUAGES.map((l) => (
              <SelectItem key={l.id} value={l.id}>
                {l.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          size="sm"
          onClick={() => void start()}
          disabled={!loaded || running || (onServer && !canEdit)}
          title="Ctrl/⌘ + Enter"
        >
          {running ? <Loader2 className="animate-spin" /> : <Play />}
          {running ? 'Running' : language === 'html' ? 'Preview' : 'Run'}
        </Button>
        {running && !onServer ? (
          <Button size="sm" variant="outline" onClick={() => runner.stop()}>
            <Square /> Stop
          </Button>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {onServer
            ? 'Run sends this code to Wandbox, a free public compile service. No secrets here.'
            : 'Runs on your own device.'}
          {language === 'typescript' ? ' Types are removed, not checked.' : ''}
        </p>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div ref={holder} className="min-h-64 min-w-0 flex-1 overflow-hidden" />
        <div className="flex max-h-[45%] min-h-40 flex-col border-t lg:max-h-none lg:w-[38%] lg:border-t-0 lg:border-l">
          {language === 'html' ? (
            preview === undefined ? (
              <p className="p-3 text-sm text-muted-foreground">Press Preview to see the page.</p>
            ) : (
              <iframe
                title="HTML preview"
                sandbox="allow-scripts"
                srcDoc={preview}
                className="h-full min-h-60 w-full flex-1 bg-white"
              />
            )
          ) : (
            <>
              <div className="border-b p-2">
                <Textarea
                  value={stdin}
                  onChange={(e) => setStdin(e.target.value)}
                  maxLength={10_000}
                  rows={2}
                  placeholder="Input for your program (stdin)"
                  aria-label="Program input"
                  className="max-h-32 font-mono text-xs"
                />
              </div>
              <div className="min-h-0 flex-1 overflow-auto p-3" aria-live="polite">
                {run ? (
                  <>
                    <p className="mb-2 text-xs text-muted-foreground">
                      Run by {run.by} · {CODE_LANGUAGES.find((l) => l.id === run.language)?.label} ·{' '}
                      {(run.durationMs / 1000).toFixed(1)}s
                      {run.exitCode === null ? '' : ` · exit ${run.exitCode}`}
                    </p>
                    <pre className="font-mono text-xs break-words whitespace-pre-wrap">
                      {run.output}
                    </pre>
                    {run.errors ? (
                      <pre className="mt-2 font-mono text-xs break-words whitespace-pre-wrap text-destructive">
                        {run.errors}
                      </pre>
                    ) : null}
                    {!run.output && !run.errors ? (
                      <p className="text-xs text-muted-foreground">No output.</p>
                    ) : null}
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">Output appears here.</p>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
