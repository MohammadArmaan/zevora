import { Skeleton } from '@/components/ui/skeleton';

export default function Loading() {
  return (
    <div className="grid max-w-xl gap-4" aria-busy="true">
      <Skeleton className="h-8 w-40" />
      <Skeleton className="h-4 w-64" />
      <Skeleton className="h-24 rounded-2xl" />
      <Skeleton className="h-12 rounded-2xl" />
      <Skeleton className="h-12 rounded-2xl" />
    </div>
  );
}
