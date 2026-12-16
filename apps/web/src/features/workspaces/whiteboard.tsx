'use client';

import { CaptureUpdateAction, Excalidraw } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { useTheme } from 'next-themes';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import type { SharedDoc } from './use-shared-doc';

type Api = Parameters<NonNullable<ComponentProps<typeof Excalidraw>['excalidrawAPI']>>[0];
type Element = ReturnType<Api['getSceneElements']>[number];
type Collaborators = NonNullable<Parameters<Api['updateScene']>[0]['collaborators']>;
type Pointer = { x: number; y: number; tool: 'pointer' | 'laser' };

/** Marks changes made on this device, which are already on screen. */
const LOCAL = 'local';
/** Freehand strokes change many times a second; this is how often they are shared. */
const SHARE_EVERY_MS = 150;

const stamp = (element: Element) => `${element.version}:${element.versionNonce}`;

export default function Whiteboard({ shared }: { shared: SharedDoc }) {
  const { doc, awareness, loaded, canEdit } = shared;
  const { resolvedTheme } = useTheme();
  const [api, setApi] = useState<Api>();
  /** Excalidraw empties the scene as it starts, so nothing is put on it before this. */
  const [started, setStarted] = useState(false);
  /** Which version of each element the shared document already has. */
  const seen = useRef(new Map<string, string>());
  const pending = useRef(new Map<string, Element>());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const share = () => {
    timer.current = undefined;
    const map = doc.getMap<Element>('elements');
    const changed = [...pending.current.values()];
    pending.current.clear();
    doc.transact(() => {
      for (const element of changed) map.set(element.id, structuredClone(element));
    }, LOCAL);
  };

  // The last stroke still goes out when the board is closed.
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
        share();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc],
  );

  useEffect(() => {
    if (!api || !started || !loaded) return;
    const map = doc.getMap<Element>('elements');
    const draw = () => {
      const scene = new Map(
        api.getSceneElementsIncludingDeleted().map((element) => [element.id, element as Element]),
      );
      for (const remote of map.values()) {
        const mine = scene.get(remote.id);
        // Something being drawn here right now is newer than what came back.
        if (mine && mine.version > remote.version) continue;
        scene.set(remote.id, structuredClone(remote));
        seen.current.set(remote.id, stamp(remote));
      }
      // `index` is the stacking order, the same for everyone.
      const elements = [...scene.values()].sort((a, b) =>
        (a.index ?? '') < (b.index ?? '') ? -1 : 1,
      );
      api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
    };
    const onChange = (_: unknown, transaction: { origin: unknown }) => {
      if (transaction.origin !== LOCAL) draw();
    };
    draw();
    map.observe(onChange);
    return () => map.unobserve(onChange);
  }, [api, started, loaded, doc]);

  useEffect(() => {
    if (!api) return;
    const cursors = () => {
      const collaborators = new Map() as Map<string, object>;
      for (const [clientId, state] of awareness.getStates()) {
        if (clientId === doc.clientID) continue;
        const { user, pointer, button } = state as {
          user?: { name: string; color: string };
          pointer?: Pointer;
          button?: 'up' | 'down';
        };
        if (!user) continue;
        collaborators.set(String(clientId), {
          username: user.name,
          color: { background: user.color, stroke: user.color },
          pointer,
          button,
        });
      }
      api.updateScene({ collaborators: collaborators as Collaborators });
    };
    cursors();
    awareness.on('change', cursors);
    return () => awareness.off('change', cursors);
  }, [api, awareness, doc]);

  return (
    <div className="relative min-h-0 flex-1">
      <div className="absolute inset-0">
        <Excalidraw
          excalidrawAPI={setApi}
          isCollaborating
          viewModeEnabled={!(loaded && canEdit)}
          theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
          UIOptions={{
            // Images are files, which the board does not store.
            tools: { image: false },
            canvasActions: { loadScene: false, toggleTheme: false, saveToActiveFile: false },
          }}
          onChange={(elements, appState) => {
            if (!started && !appState.isLoading) setStarted(true);
            if (!loaded || !canEdit) return;
            for (const element of elements) {
              if (seen.current.get(element.id) === stamp(element)) continue;
              seen.current.set(element.id, stamp(element));
              pending.current.set(element.id, element);
            }
            if (pending.current.size) timer.current ??= setTimeout(share, SHARE_EVERY_MS);
          }}
          onPointerUpdate={({ pointer, button }) => {
            awareness.setLocalStateField('pointer', pointer);
            awareness.setLocalStateField('button', button);
          }}
        />
      </div>
    </div>
  );
}
