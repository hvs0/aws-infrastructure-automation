import type { ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { Inventory } from "../api";

export function Loading() {
  return (
    <div className="state" role="status" aria-live="polite">
      <div className="skeleton" />
      <div className="skeleton" />
      <div className="skeleton short" />
      <p className="muted">Loading live AWS inventory...</p>
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const message = error instanceof Error ? error.message : "Unknown error";
  return (
    <div className="state error" role="alert">
      <h2>Could not load inventory</h2>
      <p>{message}</p>
      <button className="btn" onClick={onRetry}>Try again</button>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="state empty"><p>{children}</p></div>;
}

// Renders the right state for any query: loading, error, empty or ready.
export function QueryBoundary({
  query,
  isEmpty,
  emptyMessage,
  children,
}: {
  query: UseQueryResult<Inventory>;
  isEmpty?: (data: Inventory) => boolean;
  emptyMessage?: string;
  children: (data: Inventory) => ReactNode;
}) {
  if (query.isPending) return <Loading />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  const data = query.data;
  if (isEmpty?.(data)) return <Empty>{emptyMessage ?? "Nothing to show yet."}</Empty>;
  return <>{children(data)}</>;
}
