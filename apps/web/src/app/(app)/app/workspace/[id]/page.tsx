'use client';

import { useParams } from 'next/navigation';
import { RequireAuth } from '@/features/auth/guards';
import { WorkspaceView } from '@/features/workspaces/workspace-view';

function Current() {
  const { id } = useParams<{ id: string }>();
  return <WorkspaceView key={id} id={id} />;
}

export default function Page() {
  return (
    <RequireAuth>
      <Current />
    </RequireAuth>
  );
}
