'use client';

import { RequireAuth } from '@/features/auth/guards';
import { StoriesPage } from '@/features/stories/stories-page';

export default function Page() {
  return (
    <RequireAuth>
      <StoriesPage />
    </RequireAuth>
  );
}
