import { Button } from "@/components/ui/button";

/**
 * In place of an admin list whose request failed (a toast says why): which
 * list, and Try again (`useAdminQuery`'s `reload`). Never its empty message,
 * which would say there's nobody.
 */
export function LoadFailed({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <span className="flex flex-wrap items-center gap-3">
      <span className="text-text-muted">We couldn&apos;t load {what}.</span>
      <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </span>
  );
}
