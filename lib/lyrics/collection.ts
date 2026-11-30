import { z } from 'zod';
import { lyricHitSchema, savedLineInput, savedLineSchema, type LyricHit, type SavedLineInput } from './search';
import { getLocalTrack } from '../library/db';
import { loadDemoCatalog } from '../player/providers';
import { mapTrack, spFetch } from '../spotify/api';
import type { Track } from '../types';

const spotifyTrack = z.object({
  id: z.string().nullable(), name: z.string(), duration_ms: z.number().nonnegative(),
  artists: z.array(z.object({ name: z.string(), id: z.string().nullable().optional() })),
  album: z.object({ name: z.string(), images: z.array(z.object({ url: z.string(), width: z.number().nullable().optional() })).optional() }).optional(),
  is_local: z.boolean().optional(), type: z.string().optional(),
  external_urls: z.object({ spotify: z.string().optional() }).optional(),
});

async function json(path: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(path, init);
  const body: unknown = await res.json();
  if (!res.ok) {
    const error = z.object({ message: z.string() }).safeParse(body);
    throw new Error(error.success ? error.data.message : `Request failed (${res.status}).`);
  }
  return body;
}
export async function searchLyricLines(q: string, signal?: AbortSignal) {
  return z.object({ available: z.boolean(), hits: z.array(lyricHitSchema) }).parse(
    await json(`/api/lyrics/search?${new URLSearchParams({ q, limit: '60' })}`, { signal }),
  );
}
export async function getSavedLines(signal?: AbortSignal) {
  return z.object({ available: z.boolean(), lines: z.array(savedLineSchema) }).parse(await json('/api/saved-lines', { signal }));
}
export async function saveLyricLine(input: SavedLineInput) {
  return z.object({ line: savedLineSchema }).parse(await json('/api/saved-lines', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(savedLineInput.parse(input)),
  })).line;
}
export async function removeSavedLine(id: string) {
  return z.object({ removed: z.boolean() }).parse(await json(`/api/saved-lines?${new URLSearchParams({ id: z.string().uuid().parse(id) })}`, { method: 'DELETE' }));
}

/** Resolve the original recording, never a title-search approximation that could have different cues. */
export async function trackForLyricLine(line: Pick<LyricHit, 'key'>, current: Track | null): Promise<Track> {
  if (current?.id === line.key) return current;
  if (line.key.startsWith('spotify:')) {
    const id = line.key.split(':').at(-1)!;
    if (!/^[a-zA-Z0-9]+$/.test(id)) throw new Error('This saved line has an invalid Spotify track ID.');
    if (current?.provider === 'spotify' && current.providerTrackId === id) return current;
    const track = await spFetch(`/tracks/${encodeURIComponent(id)}`);
    const mapped = track ? mapTrack(spotifyTrack.parse(track)) : null;
    if (mapped) return mapped;
    throw new Error('This Spotify recording is no longer available.');
  }
  if (line.key.startsWith('demo:')) {
    const found = (await loadDemoCatalog()).find(t => t.id === line.key);
    if (found) return found;
  } else {
    const found = await getLocalTrack(line.key);
    if (found) return found.track;
  }
  throw new Error('This recording is not on this browser. Import the original audio file to play it.');
}
