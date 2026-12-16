'use client';

import { RequireAuth } from '@/features/auth/guards';
import { WorkspaceList } from '@/features/workspaces/workspace-list';

export default function Page() {
  return (
    <RequireAuth>
      <div className="mx-auto grid max-w-3xl gap-6 p-4 md:p-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Workspace</h1>
          <p className="text-muted-foreground">
            Whiteboards and code your organisation works on together, live.
          </p>
        </div>
        <WorkspaceList />
      </div>
    </RequireAuth>
  );
}
