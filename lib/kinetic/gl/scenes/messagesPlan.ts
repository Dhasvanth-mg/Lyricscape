// What the "Messages" scene's thread looks like, decided without drawing: which side each line's bubble sits on, which received
// lines become a map card, and the place caption under a received bubble. Pure, so it is tested.
//
// From the reference (a lyric thread on a laptop, 126 BPM, no hard cuts): a line is one bubble, its words arrive one by one as they
// are sung; grey received bubbles on the left carry a small place caption ("pin, landmark, city"); blue sent bubbles sit on the
// right with "Delivered" under the latest; now and then a received line arrives as a map card (a green map strip over the text).
// The places are decoration picked from a fixed list, not anything the song says; that is stated in docs/turbo-styles.md.

import { hashKey, seeded } from '../../variety';

export type BubbleKind = 'sent' | 'received' | 'map';

/** Landmarks for the caption under a received bubble (public places, no brands). */
export const PLACES = [
  'Golden Gate Bridge, San Francisco',
  'Christ the Redeemer, Rio de Janeiro',
  'Marina Bay, Singapore',
  'Shibuya Crossing, Tokyo',
  'Tower Bridge, London',
  'Eiffel Tower, Paris',
  'Brooklyn Bridge, New York',
  'Santa Monica Pier, Los Angeles',
  'Gateway of India, Mumbai',
  'Marine Drive, Kochi',
  'Bondi Beach, Sydney',
  'Table Mountain, Cape Town',
  'Charles Bridge, Prague',
  'Brandenburg Gate, Berlin',
  'Puerta del Sol, Madrid',
  'Navy Pier, Chicago',
  'Lake Louise, Banff',
  'Victoria Peak, Hong Kong',
  'Times Square, New York',
  'Grand Bazaar, Istanbul',
  'Galata Tower, Istanbul',
  'Hollywood Hills, Los Angeles',
  'Cliffs of Moher, Clare',
  'Nyhavn, Copenhagen',
] as const;

/**
 * The side of each line's bubble. Lines the lyrics give to a featured voice are received (left), the lead's are sent (right). With no
 * voices marked, the thread alternates in short runs (one to three bubbles), opening on a received one as the reference does.
 */
export function threadKinds(songKey: string, scenes: readonly { voice?: 'lead' | 'feat' | 'both' }[]): BubbleKind[] {
  const r = seeded(hashKey(`${songKey}|thread`));
  const voiced = scenes.some((s) => s.voice === 'feat');
  const out: BubbleKind[] = [];
  let side: 'sent' | 'received' = 'received';
  let run = 0;
  let left = 1 + Math.floor(r() * 2);
  for (let i = 0; i < scenes.length; i++) {
    if (voiced) side = scenes[i]!.voice === 'feat' ? 'received' : 'sent';
    else {
      if (run >= left) {
        side = side === 'sent' ? 'received' : 'sent';
        run = 0;
        left = 1 + Math.floor(r() * 3);
      }
      run++;
    }
    const prev = out[i - 1];
    // a received line sometimes arrives as a map card, never twice running
    const map = side === 'received' && prev !== 'map' && i > 0 && r() < 0.22;
    out.push(map ? 'map' : side);
  }
  return out;
}

/** The caption under a received bubble (about two in three of them), or null. */
export function placeFor(songKey: string, i: number): string | null {
  const r = seeded(hashKey(`${songKey}|place|${i}`));
  if (r() > 0.66) return null;
  return PLACES[Math.floor(r() * PLACES.length) % PLACES.length]!;
}

/** Lay out words into lines no wider than maxW, given each word's width and the space width. Returns the line index of each word. */
export function wrapWords(widths: readonly number[], space: number, maxW: number): { line: number[]; x: number[]; lineW: number[] } {
  const line: number[] = [];
  const x: number[] = [];
  const lineW: number[] = [0];
  let cur = 0;
  for (let i = 0; i < widths.length; i++) {
    const w = widths[i]!;
    const at = lineW[cur]! === 0 ? 0 : lineW[cur]! + space;
    if (lineW[cur]! > 0 && at + w > maxW) {
      cur++;
      lineW.push(0);
      x.push(0);
      lineW[cur] = w;
    } else {
      x.push(at);
      lineW[cur] = at + w;
    }
    line.push(cur);
  }
  return { line, x, lineW };
}
