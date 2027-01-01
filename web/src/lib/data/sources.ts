/* Folders of the person's computer taken into the library (`/library/sources`). Addresses and keys never come here. */
import { useQuery } from '@tanstack/react-query';
import { call } from '../api';
import type { Estimate, Offer, Source } from '../sources';

export interface Sources {
  apps: Offer[];
  sources: Source[];
}

/** While something is on, the list is read again every half minute, so that the counts move by themselves. */
export const useSources = () =>
  useQuery({
    queryKey: ['sources'],
    queryFn: () => call<Sources>('/library/sources'),
    refetchInterval: q => (q.state.data?.sources.some(s => s.on) ? 30_000 : false),
  });

export const estimateSource = (app: string, folder: string) =>
  call<Estimate>('/library/sources/estimate', { json: { app, folder } });
export const addSource = (app: string, folder: string) =>
  call<{ source: Source }>('/library/sources', { json: { app, folder, on: true } });
export const switchSource = (id: string, on: boolean) =>
  call<{ source: Source }>(`/library/sources/${encodeURIComponent(id)}/switch`, { json: { on } });
export const lookSource = (id: string) =>
  call<{ source: Source }>(`/library/sources/${encodeURIComponent(id)}/look`, { method: 'POST' });
export const removeSource = (id: string) =>
  call<void>(`/library/sources/${encodeURIComponent(id)}`, { method: 'DELETE' });
