'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { WorkspaceDto, WorkspaceKind } from '@zevora/contracts';
import { Code2, Loader2, PenTool, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/lib/api/errors';
import { useWorkspaces, workspacesApi, workspacesKey } from './api';
import { DeleteDialog } from './delete-dialog';

function NewOne({ organizations }: { organizations: Array<{ id: string; name: string }> }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [chosen, setChosen] = useState('');
  const organizationId = chosen || organizations[0]!.id;
  const create = useMutation({
    mutationFn: (kind: WorkspaceKind) =>
      workspacesApi.create({
        organizationId,
        kind,
        title: title.trim() || (kind === 'board' ? 'Untitled board' : 'Untitled code'),
      }),
    onSuccess: (workspace) => {
      void queryClient.invalidateQueries({ queryKey: workspacesKey, exact: true });
      router.push(`/app/workspace/${workspace.id}`);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        value={title}
        maxLength={80}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Name (optional)"
        aria-label="Name"
        className="w-full sm:w-64"
      />
      {organizations.length > 1 ? (
        <Select value={organizationId} onValueChange={setChosen}>
          <SelectTrigger aria-label="Organisation">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {organizations.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {o.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      <Button disabled={create.isPending} onClick={() => create.mutate('board')}>
        {create.isPending ? <Loader2 className="animate-spin" /> : <PenTool />} New whiteboard
      </Button>
      <Button variant="outline" disabled={create.isPending} onClick={() => create.mutate('code')}>
        <Code2 /> New code file
      </Button>
    </div>
  );
}

export function WorkspaceList() {
  const { data, error } = useWorkspaces();
  const [deleting, setDeleting] = useState<WorkspaceDto>();

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{errorMessage(error)}</AlertDescription>
      </Alert>
    );
  }
  if (!data) return <Skeleton className="h-40 w-full" />;
  if (data.organizations.length === 0) {
    return (
      <Alert>
        <AlertDescription>
          Whiteboards and shared code are for organisations.{' '}
          <Link href="/app/settings/organization" className="underline">
            See your team settings
          </Link>
          .
        </AlertDescription>
      </Alert>
    );
  }
  const editable = data.organizations.filter((o) => o.canEdit);

  return (
    <div className="grid gap-5">
      {editable.length > 0 ? (
        <NewOne organizations={editable} />
      ) : (
        <Alert>
          <AlertDescription>
            The Enterprise plan has ended. You can still read what is here.
          </AlertDescription>
        </Alert>
      )}
      {data.items.length === 0 ? (
        <p className="text-muted-foreground">Nothing yet.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {data.items.map((item) => (
            <li key={item.id} className="glass flex items-center gap-2 rounded-2xl border p-3">
              <Link
                href={`/app/workspace/${item.id}`}
                className="flex min-w-0 flex-1 items-center gap-3"
              >
                {item.kind === 'board' ? (
                  <PenTool className="size-5 shrink-0 text-primary" aria-hidden />
                ) : (
                  <Code2 className="size-5 shrink-0 text-primary" aria-hidden />
                )}
                <span className="min-w-0">
                  <span className="block truncate font-medium">{item.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {item.organizationName}
                    {item.createdBy ? ` · by ${item.createdBy}` : ''} ·{' '}
                    {new Date(item.updatedAt).toLocaleDateString()}
                  </span>
                </span>
              </Link>
              {item.canDelete ? (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Delete ${item.title}`}
                  onClick={() => setDeleting(item)}
                >
                  <Trash2 />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <DeleteDialog workspace={deleting} onClose={() => setDeleting(undefined)} />
    </div>
  );
}
