"use client";

import { useEffect, useReducer, useRef, useState } from "react";
import { api } from "@/lib/api";
import { PAGE_SIZE } from "@/lib/pagination";
import { toast } from "@/components/ui/toaster";

/** An admin list's request, from `useAdminQuery`. */
export interface AdminQuery<T> {
  /**
   * The latest answer: the current path's once `loading` is over, unless
   * `failed`. While the next path loads, or after it failed, it's an
   * earlier path's.
   */
  data: T | null;
  loading: boolean;
  /** The current path's request failed (toasted): show that, with `reload`, not `data`'s rows. */
  failed: boolean;
  reload: () => void;
}

/** What `useAdminQuery` keeps: the key it's asking for (its path and reload count) and the latest answer. */
export interface AdminQueryState<T> {
  key: string;
  /** The latest answer, whichever key it was for. */
  loaded: { key: string; data: T } | null;
  /** This visit's request for `key` failed. */
  failed: boolean;
}

export type AdminQueryEvent<T> =
  /** The page asks for `key`: another path, or a reload. */
  | { type: "visit"; key: string }
  | { type: "loaded"; key: string; data: T }
  | { type: "failed"; key: string };

/**
 * `useAdminQuery`'s bookkeeping. A failure belongs to one visit of a key:
 * leaving the key and coming back asks again (loading, not a failure from
 * last time), and its answer clears it. An answer for a key the page has
 * left is dropped.
 */
export function adminQueryReducer<T>(state: AdminQueryState<T>, event: AdminQueryEvent<T>): AdminQueryState<T> {
  if (event.type === "visit") return event.key === state.key ? state : { ...state, key: event.key, failed: false };
  if (event.key !== state.key) return state;
  return event.type === "loaded"
    ? { key: event.key, loaded: { key: event.key, data: event.data }, failed: false }
    : { ...state, failed: true };
}

/** What the page shows for `state` (see AdminQuery). */
export function adminQueryView<T>(state: AdminQueryState<T>): Omit<AdminQuery<T>, "reload"> {
  return {
    data: state.loaded?.data ?? null,
    loading: !state.failed && state.loaded?.key !== state.key,
    failed: state.failed,
  };
}

/**
 * GET `path` from the API whenever it changes (or `reload()` is called),
 * for the admin lists. Only the latest request lands, so typing in a filter
 * never shows an older response; the rows on screen are kept while the next
 * page loads, and `loading` is derived (the loaded key isn't the current
 * one) rather than set inside the effect. A failed request leaves `failed`
 * set for its path, never another filter's or page's rows as if they were
 * this one's.
 */
export function useAdminQuery<T>(path: string, errorMessage: string): AdminQuery<T> {
  const [tick, setTick] = useState(0);
  const key = `${path}#${tick}`;
  const [state, dispatch] = useReducer(adminQueryReducer<T>, { key, loaded: null, failed: false });
  // While rendering, not in the effect: a revisit's first frame reads loading, not last time's failure.
  if (state.key !== key) dispatch({ type: "visit", key });
  const requestRef = useRef(0);

  useEffect(() => {
    const requestId = ++requestRef.current;
    api<T>(path)
      .then((data) => {
        if (requestId === requestRef.current) dispatch({ type: "loaded", key, data });
      })
      .catch((err: unknown) => {
        if (requestId !== requestRef.current) return;
        toast(err instanceof Error && err.message !== "Request failed" ? err.message : errorMessage, "error");
        dispatch({ type: "failed", key });
      });
  }, [path, key, errorMessage]);

  return { ...adminQueryView(state), reload: () => setTick((t) => t + 1) };
}

/** The last page with rows, for a list of `total` (the first when it's empty). */
export function lastPage(total: number): number {
  return Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);
}

/**
 * Steps `page` back to the list's last page once it loads past the end: an
 * action on a row (a ban with "Active" picked) can empty the page on screen,
 * which would read "No data found." under "Showing 21-20 of 20". Call it
 * while rendering, with the page's own state.
 */
export function keepPageInRange(
  list: Pick<AdminQuery<{ total: number }>, "data" | "loading" | "failed">,
  page: number,
  setPage: (page: number) => void,
): void {
  // Only the current page's answer says where the end is.
  if (list.loading || list.failed || !list.data) return;
  const last = lastPage(list.data.total);
  if (page > last) setPage(last);
}

/**
 * `value` once it has stopped changing for `ms`; `onSettle` runs with it
 * (the lists go back to their first page when the filter changes).
 */
export function useDebounced(value: string, ms: number, onSettle?: () => void): string {
  const [settled, setSettled] = useState(value);
  const settledRef = useRef(value);
  const onSettleRef = useRef(onSettle);
  useEffect(() => {
    onSettleRef.current = onSettle;
  });
  useEffect(() => {
    const timer = setTimeout(() => {
      if (settledRef.current === value) return;
      settledRef.current = value;
      setSettled(value);
      onSettleRef.current?.();
    }, ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
