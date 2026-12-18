'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { useDebouncedValue } from './hooks';

/**
 * A list page's page number and filters, kept in the URL (`?page=23&status=…`)
 * instead of component state. Opening a row and pressing Back (or refreshing)
 * then lands on the same page of the same filtered list, instead of page 1.
 *
 * Defaults stay out of the URL, so page 1 unfiltered is just the bare path.
 * Pages using this must render under a <Suspense> boundary (useSearchParams).
 */
export function useListUrlState() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const page = Math.max(1, Math.floor(Number(params.get('page'))) || 1);
  const get = useCallback((key: string) => params.get(key) ?? '', [params]);

  // One URL write per change, merging into the current query — two separate
  // writes in the same tick would each start from the old query and the
  // second would undo the first.
  const update = useCallback(
    (changes: Record<string, string | number | undefined>) => {
      const qs = new URLSearchParams(params.toString());
      for (const [key, raw] of Object.entries(changes)) {
        const value = raw === undefined ? '' : String(raw);
        if (!value || (key === 'page' && Number(value) <= 1)) qs.delete(key);
        else qs.set(key, value);
      }
      const query = qs.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );

  const setPage = useCallback((next: number) => update({ page: next }), [update]);

  /** Change one or more filters. A new filter always restarts at page 1 —
   *  page 23 of the old result set means nothing for the new one. */
  const setFilters = useCallback(
    (changes: Record<string, string>) => update({ ...changes, page: 1 }),
    [update],
  );

  return { page, get, setPage, setFilters };
}

/**
 * A search box backed by the URL key `key`. The box updates instantly; the
 * URL (and so the query) only once typing pauses — one history write per
 * pause instead of one per keystroke.
 */
export function useUrlSearchInput(list: ReturnType<typeof useListUrlState>, key: string) {
  const urlValue = list.get(key);
  const [value, setValue] = useState(urlValue);
  const debounced = useDebouncedValue(value);
  const { setFilters } = list;

  useEffect(() => {
    if (debounced !== urlValue) setFilters({ [key]: debounced });
  }, [debounced, urlValue, key, setFilters]);

  return [value, setValue] as const;
}
