import { cn } from '@/lib/utils';

/** Base placeholder block. Uses the same border color as cards, in both themes. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-pulse rounded-md bg-brand-border/50', className)} />;
}

/** In-page placeholder for a panel that loads on its own. */
export function SectionSkeleton({
  rows = 3,
  className,
  label = 'Loading',
}: {
  rows?: number;
  className?: string;
  label?: string;
}) {
  return (
    <div role="status" aria-label={label} className={cn('rounded-xl border border-brand-border bg-brand-surface p-6', className)}>
      <Skeleton className="mb-4 h-5 w-40" />
      <div className="space-y-2">
        {Array.from({ length: rows }).map((_, index) => (
          <Skeleton key={index} className={cn('h-3', index % 2 === 0 ? 'w-full' : 'w-2/3')} />
        ))}
      </div>
    </div>
  );
}

/** Grid of card placeholders, e.g. for topics, projects or the calendar. */
export function CardGridSkeleton({
  count = 6,
  columns = 'md:grid-cols-2 lg:grid-cols-3',
  label = 'Loading',
}: {
  count?: number;
  columns?: string;
  label?: string;
}) {
  return (
    <div role="status" aria-label={label} className={cn('grid gap-6', columns)}>
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="rounded-lg border border-brand-border bg-brand-surface p-6 shadow-sm">
          <Skeleton className="mb-4 h-5 w-1/2" />
          <Skeleton className="mb-2 h-3 w-full" />
          <Skeleton className="mb-2 h-3 w-5/6" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      ))}
    </div>
  );
}

type SkeletonVariant = 'cards' | 'list' | 'form' | 'settings' | 'session' | 'dashboard';

/** Full-page placeholder shown while the page data loads. */
export function PageSkeleton({
  variant = 'cards',
  label = 'Loading',
}: {
  variant?: SkeletonVariant;
  label?: string;
}) {
  const width =
    variant === 'list'
      ? 'max-w-4xl'
      : variant === 'session' || variant === 'form' || variant === 'settings'
        ? 'max-w-3xl'
        : 'max-w-6xl';

  return (
    <div role="status" aria-live="polite" aria-label={label} className="min-h-[calc(100vh-4rem)] bg-brand-background">
      <div className={cn('mx-auto px-4 py-10 sm:px-6 lg:px-8', width)}>
        <Skeleton className="mb-2 h-8 w-56 max-w-full" />
        <Skeleton className="mb-8 h-4 w-80 max-w-full" />

        {variant === 'dashboard' && (
          <>
            <div className="mb-8 grid gap-6 sm:grid-cols-2 xl:grid-cols-4">
              {Array.from({ length: 4 }).map((_, index) => (
                <div key={index} className="rounded-lg border border-brand-border bg-brand-surface p-6 shadow-sm">
                  <Skeleton className="mb-3 h-4 w-28" />
                  <Skeleton className="h-7 w-24" />
                </div>
              ))}
            </div>
            <div className="mb-8 grid gap-6 md:grid-cols-2">
              {Array.from({ length: 2 }).map((_, index) => (
                <div key={index} className="rounded-lg border border-brand-border bg-brand-surface p-6 shadow-sm">
                  <Skeleton className="mb-4 h-5 w-40" />
                  <Skeleton className="mb-2 h-3 w-full" />
                  <Skeleton className="mb-2 h-3 w-11/12" />
                  <Skeleton className="h-3 w-2/3" />
                </div>
              ))}
            </div>
          </>
        )}

        {variant === 'cards' && <CardGridSkeleton label={label} />}

        {variant === 'list' && (
          <div className="space-y-4">
            <Skeleton className="h-10 w-full" />
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="rounded-lg border border-brand-border bg-brand-surface p-5 shadow-sm">
                <Skeleton className="mb-3 h-5 w-1/3" />
                <Skeleton className="mb-2 h-3 w-full" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            ))}
          </div>
        )}

        {(variant === 'form' || variant === 'settings') && (
          <div className="space-y-6">
            {Array.from({ length: variant === 'settings' ? 3 : 2 }).map((_, index) => (
              <div key={index} className="rounded-lg border border-brand-border bg-brand-surface p-6 shadow-sm">
                <Skeleton className="mb-4 h-5 w-44" />
                <Skeleton className="mb-3 h-3 w-full" />
                <Skeleton className="mb-3 h-3 w-5/6" />
                <Skeleton className="h-10 w-full" />
              </div>
            ))}
          </div>
        )}

        {variant === 'session' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-20" />)}
            </div>
            <div className="rounded-lg border border-brand-border bg-brand-surface p-6 shadow-sm">
              <Skeleton className="mb-4 h-5 w-32" />
              <Skeleton className="mb-3 h-6 w-full" />
              <Skeleton className="mb-6 h-6 w-3/4" />
              <div className="flex flex-wrap gap-3">
                <Skeleton className="h-10 w-40" />
                <Skeleton className="h-10 w-36" />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
