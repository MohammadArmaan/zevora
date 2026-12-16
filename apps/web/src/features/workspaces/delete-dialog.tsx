'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { WorkspaceDto } from '@zevora/contracts';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { errorMessage } from '@/lib/api/errors';
import { workspacesApi, workspacesKey } from './api';

export function DeleteDialog({
  workspace,
  onClose,
  onDeleted,
}: {
  workspace: WorkspaceDto | undefined;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: (id: string) => workspacesApi.remove(id),
    onSuccess: () => {
      onClose();
      onDeleted?.();
      void queryClient.invalidateQueries({ queryKey: workspacesKey, exact: true });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <Dialog open={!!workspace} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {workspace?.title}?</DialogTitle>
          <DialogDescription>
            It goes for everyone in {workspace?.organizationName}, and cannot be brought back.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={remove.isPending}
            onClick={() => workspace && remove.mutate(workspace.id)}
          >
            {remove.isPending && <Loader2 className="animate-spin" />}
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
