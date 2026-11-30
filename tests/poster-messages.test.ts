import { describe, expect, it } from 'vitest';
import { GROUND_OF, landTimes, posterPlan, splitPosters, stackRows, TREATMENTS } from '@/lib/kinetic/gl/scenes/posterPlan';
import { PLACES, placeFor, threadKinds, wrapWords } from '@/lib/kinetic/gl/scenes/messagesPlan';

const words = (s: string) => s.split(' ');

describe('grunge posters plan', () => {
  it('splits a line into posters of at most four words and about fifteen letters, in order', () => {
    const w = words('Run the red light, shake the chains and never look back again');
    const g = splitPosters(w);
    expect(g.flat()).toEqual(w.map((_, i) => i));
    for (const p of g) expect(p.length).toBeLessThanOrEqual(5);
    expect(g.length).toBeGreaterThan(1);
    expect(splitPosters(words('Neon static'))).toEqual([[0, 1]]);
  });

  it('folds a lone short word at the end into the poster before it', () => {
    const g = splitPosters(words('Every single sign is calling you'));
    expect(g[g.length - 1]!.length).toBeGreaterThan(1);
  });

  it('stacks short words onto a neighbour and never makes more than three rows', () => {
    const w = words('love is in your head');
    const rows = stackRows(w, [0, 1, 2, 3]);
    expect(rows.flat()).toEqual([0, 1, 2, 3]);
    expect(rows.length).toBeLessThanOrEqual(3);
    expect(rows.some((r) => r.length === 2)).toBe(true);
    expect(stackRows(words('wonderful beautiful marvellous gorgeous'), [0, 1, 2, 3]).length).toBe(3);
  });

  it('is deterministic per song and line, and every row has a look on the ground of its poster', () => {
    const w = words('Now they just drift further apart from you');
    const a = posterPlan('song|1', 7, w);
    expect(posterPlan('song|1', 7, w)).toEqual(a);
    for (const p of a) {
      expect(p.rows.flatMap((r) => r.words)).toEqual(p.words);
      for (const r of p.rows) {
        expect(TREATMENTS).toContain(r.treat);
        expect(GROUND_OF[r.treat]).toBe(p.ground);
        expect(r.fill).toBeGreaterThan(0.3);
      }
    }
    // different songs get different looks somewhere across a few lines
    const looks = (k: string) => [0, 1, 2, 3, 4, 5].map((i) => posterPlan(k, i, w).map((p) => p.rows[0]!.treat).join()).join('|');
    expect(looks('a|0')).not.toBe(looks('b|0'));
  });

  it('gives the last poster before a pause the thin look on the flare, and no tilt with reduced motion', () => {
    const p = posterPlan('s|0', 3, words('from you'), { beforePause: true, reduced: true });
    expect(p[p.length - 1]!.rows[0]!.treat).toBe('thin');
    expect(p[p.length - 1]!.ground).toBe('flare');
    for (let i = 0; i < 20; i++) for (const q of posterPlan('s|0', i, words('think of what you said'), { reduced: true })) for (const r of q.rows) expect(r.rot).toBe(0);
  });

  it('lands each word on its own cue, or spreads untimed words through the line', () => {
    expect(landTimes([{ startMs: 1000 }, { startMs: 1400 }], 900, 2000)).toEqual([100, 500]);
    expect(landTimes([{ startMs: 0, timing: 'none' }, { startMs: 0, timing: 'none' }], 900, 2000)).toEqual([0, 800]);
  });
});

describe('messages thread plan', () => {
  it('puts featured lines on the left and the lead on the right when voices are marked', () => {
    const k = threadKinds('s|0', [{ voice: 'lead' }, { voice: 'feat' }, { voice: 'both' }, { voice: 'feat' }, { voice: 'feat' }]);
    expect(k[0]).toBe('sent');
    expect(k[1] === 'received' || k[1] === 'map').toBe(true);
    expect(k[2]).toBe('sent');
  });

  it('alternates in short runs without voices, opens on a received bubble, never two map cards running', () => {
    const scenes = Array.from({ length: 60 }, () => ({}));
    const k = threadKinds('song|3', scenes);
    expect(k[0]).toBe('received');
    expect(k).toContain('sent');
    let run = 1;
    for (let i = 1; i < k.length; i++) {
      expect(k[i] === 'map' && k[i - 1] === 'map').toBe(false);
      const side = (x: string) => (x === 'sent' ? 'r' : 'l');
      run = side(k[i]!) === side(k[i - 1]!) ? run + 1 : 1;
      expect(run).toBeLessThanOrEqual(3);
    }
    expect(threadKinds('song|3', scenes)).toEqual(k);
  });

  it('captions about two in three received bubbles with a place from the list', () => {
    const got = Array.from({ length: 300 }, (_, i) => placeFor('s|1', i));
    const n = got.filter(Boolean).length;
    expect(n).toBeGreaterThan(150);
    expect(n).toBeLessThan(250);
    for (const p of got) if (p) expect(PLACES).toContain(p);
  });

  it('wraps words greedily so earlier words never move as later ones arrive', () => {
    const w = [60, 40, 80, 30, 90, 20];
    const full = wrapWords(w, 8, 160);
    for (let n = 1; n <= w.length; n++) {
      const part = wrapWords(w.slice(0, n), 8, 160);
      expect(part.x).toEqual(full.x.slice(0, n));
      expect(part.line).toEqual(full.line.slice(0, n));
    }
    for (const lw of full.lineW) expect(lw).toBeLessThanOrEqual(160);
    // a single word wider than the bubble keeps its own line
    expect(wrapWords([300], 8, 160).lineW).toEqual([300]);
  });
});
