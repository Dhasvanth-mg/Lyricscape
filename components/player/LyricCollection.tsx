'use client';

import { useEffect, useState } from 'react';
import { Bookmark, Play, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/bits';
import { player } from '@/lib/player/controller';
import { getSavedLines, removeSavedLine, saveLyricLine, searchLyricLines, trackForLyricLine } from '@/lib/lyrics/collection';
import { snippetParts, type LyricHit, type SavedLine } from '@/lib/lyrics/search';
import { fmtTime } from './hooks';

export function LyricCollection() {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<LyricHit[]>([]);
  const [saved, setSaved] = useState<SavedLine[]>([]);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [searching, setSearching] = useState(false);
  const [loadingSaved, setLoadingSaved] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    void getSavedLines(ctl.signal).then(data => {
      if (ctl.signal.aborted) return;
      setSaved(data.lines); setAvailable(data.available);
    }).catch(() => { if (!ctl.signal.aborted) setError('Could not load saved lines. Reload this page to retry.'); })
      .finally(() => { if (!ctl.signal.aborted) setLoadingSaved(false); });
    return () => ctl.abort();
  }, []);

  useEffect(() => {
    const ctl = new AbortController();
    setHits([]); setSearchError(null);
    if (!query.trim()) { setSearching(false); return () => ctl.abort(); }
    setSearching(true);
    const timer = setTimeout(() => {
      void searchLyricLines(query.trim(), ctl.signal).then(data => {
        if (ctl.signal.aborted) return;
        setHits(data.hits); setAvailable(data.available);
      }).catch(() => { if (!ctl.signal.aborted) setSearchError('Could not search lyrics. Change the search to retry.'); })
        .finally(() => { if (!ctl.signal.aborted) setSearching(false); });
    }, 300);
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [query]);

  async function act(key: string, action: () => Promise<void>) {
    setBusy(key); setError(null);
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not complete this action.'); }
    finally { setBusy(null); }
  }

  async function play(line: LyricHit | SavedLine) {
    await act(`play:${line.key}:${line.idx}`, async () => {
      const current = player.currentTrack();
      const track = await trackForLyricLine(line, current);
      if (current?.id !== track.id) await player.playTrack(track);
      if (player.currentTrack()?.id !== track.id) throw new Error('The song changed before the line could play. Try again.');
      if (line.ms !== null) await player.seek(line.ms);
      await player.play();
    });
  }

  function row(line: LyricHit | SavedLine, stored?: SavedLine) {
    return <li key={'id' in line ? line.id : `${line.key}:${line.idx}`} className="border-b border-ink-700 py-4 last:border-0">
      <p className="mb-2 break-words text-base leading-relaxed" dir="auto">{'snippet' in line ? snippetParts(line.snippet).map((p, i) => p.hit ? <mark key={i} className="bg-sun/20 text-bone">{p.text}</mark> : p.text) : line.text}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <span className="min-w-0 flex-1 break-words text-ink-300">{line.title} · {line.artists.join(', ') || 'Unknown artist'}</span>
        <Button size="sm" disabled={busy !== null} onClick={() => void play(line)} aria-label={`Play ${line.title}${line.ms === null ? '' : ` at ${fmtTime(line.ms)}`}`}>
          <Play size={14} /> {line.ms === null ? 'Play song' : fmtTime(line.ms)}
        </Button>
        {stored ? <Button size="sm" disabled={busy !== null} aria-label={`Remove saved line: ${line.text}`} onClick={() => void act(stored.id, async () => {
          await removeSavedLine(stored.id); setSaved(old => old.filter(s => s.id !== stored.id));
        })}><Trash2 size={14} /> Remove</Button> : <Button size="sm" disabled={busy !== null} aria-label={`Save line: ${line.text}`} onClick={() => void act(`save:${line.key}:${line.idx}`, async () => {
          const result = await saveLyricLine(line); setSaved(old => [result, ...old.filter(s => s.id !== result.id)]);
        })}><Bookmark size={14} /> Save</Button>}
      </div>
    </li>;
  }

  return <section aria-labelledby="lyric-collection-title" className="mb-10">
    <h2 id="lyric-collection-title" className="mb-3 font-display text-3xl tracking-wide uppercase">Lyric search &amp; saved lines</h2>
    <p className="mb-4 text-sm text-ink-300">Search lyrics from songs already in your song index. Saved lines stay on this computer. Spotify playback needs a connected Premium account.</p>
    {available === false ? <p role="status" className="text-sm text-ink-300">The song index is unavailable. Restart Lyricscape with Node 22.5 or newer to search and save lines.</p> : <>
      <label htmlFor="lyric-search" className="mb-2 block text-sm">Find a lyric</label>
      <input id="lyric-search" type="search" maxLength={200} value={query} onChange={e => setQuery(e.target.value)} placeholder="Words you remember" className="h-11 w-full rounded-lg border border-ink-600 bg-ink-850 px-3 text-sm outline-none focus:border-aqua" />
      <div aria-live="polite" className="mt-3 text-sm text-ink-300">{searching ? 'Searching lyrics…' : query.trim() && !searchError ? `${hits.length}${hits.length === 60 ? '+' : ''} matching lines` : null}</div>
      {searchError && <p role="alert" className="mt-3 text-sm text-red-300">{searchError}</p>}
      <ul aria-label="Lyric search results">{hits.map(line => row(line, saved.find(s => s.key === line.key && s.idx === line.idx && s.text === line.text)))}</ul>
      <h3 className="mt-6 text-lg font-semibold">Saved lines</h3>
      {loadingSaved ? <p className="mt-2 text-sm text-ink-300">Loading saved lines…</p> : !saved.length && <p className="mt-2 text-sm text-ink-300">Save a search result to keep it here.</p>}
      <ul aria-label="Saved lyric lines">{saved.map(line => row(line, line))}</ul>
    </>}
    {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
  </section>;
}
