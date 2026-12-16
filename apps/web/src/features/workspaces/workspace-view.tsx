'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { WorkspaceDto } from '@zevora/contracts';
import { ArrowLeft, Loader2, Trash2 } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useMe } from '@/features/auth/api';
import { errorMessage } from '@/lib/api/errors';
import { workspacesApi, workspacesKey } from './api';
import { DeleteDialog } from './delete-dialog';
import { useSharedDoc } from './use-shared-doc';

const spinner = () => (
  <div className="grid flex-1 place-items-center">
    <Loader2 className="animate-spin text-muted-foreground" aria-label="Loading" />
  </div>
);

// Both are large and need the browser, so they load only when one is opened.
const CodeEditor = dynamic(() => import('./code-editor').then((m) => m.CodeEditor), {
  ssr: false,
  loading: spinner,
});
const Whiteboard = dynamic(() => import('./whiteboard'), { ssr: false, loading: spinner });

function Gone() {
  return (
    <div className="grid h-full place-content-center gap-3 p-6 text-center">
      <p>This board or file is not available to you.</p>
      <Button asChild variant="outline">
        <Link href="/app/workspace">Back to Workspace</Link>
      </Button>
    </div>
  );
}

function Open({ workspace, me }: { workspace: WorkspaceDto; me: { id: string; name: string } }) {
  const shared = useSharedDoc(workspace.id, me);
  const router = useRouter();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState(workspace.title);
  const [deleting, setDeleting] = useState(false);

  if (shared.status === 'denied') return <Gone />;

  const rename = async () => {
    const next = title.trim();
    if (!next || next === workspace.title) return setTitle(workspace.title);
    try {
      await workspacesApi.update(workspace.id, { title: next });
      await queryClient.invalidateQueries({ queryKey: workspacesKey });
    } catch (error) {
      toast.error(errorMessage(error));
      setTitle(workspace.title);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-2 border-b px-2 py-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to Workspace">
          <Link href="/app/workspace">
            <ArrowLeft />
          </Link>
        </Button>
        <Input
          value={title}
          maxLength={80}
          aria-label="Title"
          readOnly={!workspace.canEdit}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => void rename()}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          className="h-8 max-w-xs border-transparent font-semibold shadow-none"
        />
        <p className="truncate text-xs text-muted-foreground" role="status">
          {shared.status === 'connecting' ? (
            'Connecting…'
          ) : !shared.canEdit ? (
            'Read-only'
          ) : (
            // No room for it beside the title on a phone.
            <span className="hidden sm:inline">{workspace.organizationName}</span>
          )}
        </p>
        <ul className="ml-auto flex -space-x-2" aria-label="Also here">
          {shared.peers.slice(0, 6).map((peer) => (
            <li
              key={peer.clientId}
              title={peer.name}
              style={{ backgroundColor: peer.color }}
              className="grid size-7 place-items-center rounded-full border-2 border-background text-xs font-semibold text-white"
            >
              {peer.name.charAt(0).toUpperCase()}
              <span className="sr-only">{peer.name}</span>
            </li>
          ))}
        </ul>
        {workspace.canDelete ? (
          <Button variant="ghost" size="icon" aria-label="Delete" onClick={() => setDeleting(true)}>
            <Trash2 />
          </Button>
        ) : null}
      </header>
      {shared.problem ? (
        <p role="alert" className="bg-destructive/10 px-3 py-1.5 text-sm text-destructive">
          {shared.problem}
        </p>
      ) : null}
      {workspace.kind === 'code' ? (
        <CodeEditor shared={shared} workspace={workspace} myName={me.name} />
      ) : (
        <Whiteboard shared={shared} />
      )}
      <DeleteDialog
        workspace={deleting ? workspace : undefined}
        onClose={() => setDeleting(false)}
        onDeleted={() => router.replace('/app/workspace')}
      />
    </div>
  );
}

export function WorkspaceView({ id }: { id: string }) {
  const me = useMe().data;
  const { data, error } = useQuery({
    queryKey: [...workspacesKey, id],
    queryFn: () => workspacesApi.get(id),
    retry: false,
  });
  if (error) return <Gone />;
  if (!data || !me) return <div className="flex h-full">{spinner()}</div>;
  return <Open workspace={data} me={{ id: me.id, name: me.profile.displayName }} />;
}
