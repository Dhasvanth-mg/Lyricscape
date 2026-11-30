// What the "Grunge posters" scene puts on screen, worked out without drawing: which words share a poster, how they stack into rows,
// what each row is painted as and on which ground. Pure (the song, the line and its words in, a plan out), so it is tested.
//
// Measured on the three reference edits (same template, three artists): cuts follow the sung syllables, not the beat grid (median
// 40 ms from a vocal onset against 187 ms from the nearest beat at 80 BPM). Each word slams in on its own cue; two to four words
// pile up into one poster; the next word that does not fit whips the camera to a fresh poster.

import { hashKey, seeded, pick } from '../../variety';

/** How a row of words is painted (each is drawn from scratch to match a look in the reference). */
export const TREATMENTS = [
  /** rough condensed capitals in one flat colour, dry-brush streaks through them */
  'brush',
  /** white capitals on a torn pink paper block */
  'cutout',
  /** ransom-note letters: every letter its own box, colour and face */
  'ransom',
  /** fat orange capitals with a thick dark outline and a dark extrusion */
  'block3d',
  /** outline-only capitals in a dark sketchy double line */
  'hollow',
  /** tall italic condensed capitals, scratched */
  'stretch',
  /** a long condensed row that repeats faintly above and below and scrolls (a marquee) */
  'echo',
  /** thin light capitals glowing over a lens flare (the last words before a pause) */
  'thin',
] as const;
export type Treatment = (typeof TREATMENTS)[number];

export const GROUNDS = ['wine', 'rust', 'cream', 'flare'] as const;
export type Ground = (typeof GROUNDS)[number];

/** which ground each treatment sits on in the reference */
export const GROUND_OF: Record<Treatment, Ground> = { brush: 'wine', cutout: 'wine', stretch: 'wine', ransom: 'cream', block3d: 'cream', hollow: 'cream', echo: 'rust', thin: 'flare' };
/** treatments that can share a poster with each one (same ground) */
const MATES: Record<Ground, Treatment[]> = { wine: ['brush', 'cutout', 'stretch'], cream: ['block3d', 'hollow', 'ransom'], rust: ['echo'], flare: ['thin'] };

export const INKS = {
  white: '#f6efe4',
  orange: '#ff5714',
  amber: '#ffb21f',
  pink: '#ff4d97',
  cream: '#f3e6d4',
  brown: '#3b1409',
} as const;
export type Ink = keyof typeof INKS;

export const DOODLES = ['heart', 'arrow', 'note', 'scribble'] as const;
export type Doodle = (typeof DOODLES)[number];

export type PosterRow = {
  /** indices into the line's words */
  words: number[];
  treat: Treatment;
  ink: Ink;
  /** -1 left, 0 centre, 1 right: where the row sits across the poster */
  align: -1 | 0 | 1;
  /** share of the poster width the row is stretched to fill (0.4..0.98) */
  fill: number;
  rot: number;
  /** horizontal shear (italic lean) and vertical stretch */
  skew: number;
  tall: number;
};

export type Poster = {
  /** indices into the line's words, in order */
  words: number[];
  rows: PosterRow[];
  ground: Ground;
  doodle: Doodle | null;
  /** which way the camera whips in: 1 = from the right */
  dir: 1 | -1;
  /** a hand-held push-in (1) or a slow slide (0) while it holds */
  push: boolean;
};

const clean = (s: string) => s.replace(/[^\p{L}\p{N}'’!?.&-]/gu, '');
const len = (s: string) => [...clean(s)].length;

/**
 * Split a line's words into posters. A poster holds up to `maxWords` words and about `maxChars` letters; a long line becomes a run of
 * posters, a short one a single poster. Words are never reordered.
 */
export function splitPosters(words: readonly string[], maxWords = 4, maxChars = 15): number[][] {
  const out: number[][] = [];
  let cur: number[] = [];
  let chars = 0;
  for (let i = 0; i < words.length; i++) {
    const n = len(words[i]!);
    if (n === 0 && !cur.length) continue;
    if (cur.length && (cur.length >= maxWords || chars + n > maxChars)) {
      out.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(i);
    chars += n;
  }
  if (cur.length) out.push(cur);
  // a single short word left at the end joins the poster before it when there is room for one more
  if (out.length > 1) {
    const last = out[out.length - 1]!;
    const prev = out[out.length - 2]!;
    if (last.length === 1 && len(words[last[0]!]!) <= 3 && prev.length < maxWords + 1) {
      prev.push(...last);
      out.pop();
    }
  }
  return out;
}

/** Stack a poster's words into rows: a short word (3 letters or fewer) rides on the row with its neighbour; at most 3 rows. */
export function stackRows(words: readonly string[], idx: readonly number[]): number[][] {
  const rows: number[][] = [];
  for (const i of idx) {
    const last = rows[rows.length - 1];
    const short = len(words[i]!) <= 3;
    if (last && last.length === 1 && (short || len(words[last[0]!]!) <= 3) && last.reduce((a, j) => a + len(words[j]!), 0) + len(words[i]!) <= 8) last.push(i);
    else rows.push([i]);
  }
  while (rows.length > 3) {
    // fold the two shortest neighbours together
    let best = 0;
    let bestLen = Infinity;
    for (let r = 0; r < rows.length - 1; r++) {
      const l = [...rows[r]!, ...rows[r + 1]!].reduce((a, j) => a + len(words[j]!), 0);
      if (l < bestLen) {
        bestLen = l;
        best = r;
      }
    }
    rows.splice(best, 2, [...rows[best]!, ...rows[best + 1]!]);
  }
  return rows;
}

/**
 * The posters for one line.
 * @param lineIdx the line's index in the song (picks the look, so a replay is identical)
 * @param words   the line's words as sung
 * @param opts.beforePause the line is followed by a pause or ends the song: its last poster gets the thin-on-flare look
 */
export function posterPlan(songKey: string, lineIdx: number, words: readonly string[], opts: { beforePause?: boolean; reduced?: boolean } = {}): Poster[] {
  const groups = splitPosters(words);
  return groups.map((g, gi) => {
    const r = seeded(hashKey(`${songKey}|poster|${lineIdx}|${gi}`));
    const last = gi === groups.length - 1;
    // the run of looks in the reference: dark brush and cut-outs, cream outlines and 3D blocks, a rust marquee for a long run of words
    const total = g.reduce((a, i) => a + len(words[i]!), 0);
    let lead: Treatment;
    if (last && opts.beforePause) lead = 'thin';
    else if (g.length >= 4 && total >= 12 && r() < 0.55) lead = 'echo';
    else lead = pick(r, ['brush', 'brush', 'cutout', 'stretch', 'block3d', 'block3d', 'hollow', 'ransom'] as const);
    const ground = GROUND_OF[lead];
    const rowsIdx = lead === 'echo' || lead === 'thin' ? [g] : stackRows(words, g);
    const mates = MATES[ground];
    const rows: PosterRow[] = rowsIdx.map((ws, ri) => {
      // the first row keeps the lead look; later rows mix in its mates, as the reference mixes faces within one poster
      const treat = ri === 0 || mates.length === 1 ? lead : r() < 0.55 ? lead : pick(r, mates);
      const rowLen = ws.reduce((a, i) => a + len(words[i]!), 0);
      const ink = inkFor(treat, r);
      return {
        words: ws,
        treat,
        ink,
        align: rowsIdx.length === 1 ? 0 : (pick(r, [-1, 0, 1] as const) as -1 | 0 | 1),
        // short rows are not stretched across the whole poster: a 2-letter word stays chunky but not absurd
        fill: treat === 'thin' ? 0.62 : treat === 'echo' ? 1.25 : Math.min(0.98, 0.42 + rowLen * 0.085 + r() * 0.12),
        rot: opts.reduced ? 0 : treat === 'echo' || treat === 'thin' ? 0 : (r() - 0.5) * 9,
        skew: treat === 'stretch' ? -0.22 : treat === 'brush' && r() < 0.3 ? -0.12 : 0,
        tall: treat === 'stretch' ? 1.55 : treat === 'echo' ? 1.25 : 1,
      };
    });
    const doodle: Doodle | null = lead === 'echo' || lead === 'thin' ? null : r() < 0.55 ? (ground === 'cream' ? pick(r, ['note', 'scribble', 'heart'] as const) : pick(r, ['heart', 'arrow', 'scribble'] as const)) : null;
    return { words: g, rows, ground, doodle, dir: r() < 0.5 ? 1 : -1, push: r() < 0.6 };
  });
}

function inkFor(t: Treatment, r: () => number): Ink {
  switch (t) {
    case 'brush':
      return pick(r, ['white', 'orange', 'orange', 'amber', 'white'] as const);
    case 'stretch':
      return pick(r, ['white', 'white', 'cream'] as const);
    case 'cutout':
      return 'white';
    case 'block3d':
      return pick(r, ['orange', 'orange', 'amber'] as const);
    case 'hollow':
    case 'ransom':
      return 'brown';
    case 'echo':
    case 'thin':
      return 'white';
  }
}

/** The ms each word lands, relative to the line start: its own cue when timed, else spread evenly through the first 80% of the line. */
export function landTimes(words: readonly { startMs: number; timing?: string }[], lineStartMs: number, lineDurMs: number): number[] {
  const n = words.length;
  return words.map((w, i) => (w.timing !== 'none' ? Math.max(0, w.startMs - lineStartMs) : (lineDurMs * 0.8 * i) / Math.max(1, n)));
}
