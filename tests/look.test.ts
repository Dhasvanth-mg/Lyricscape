import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseLrc } from '@/lib/lyrics/parse';
import { compileTimeline } from '@/lib/kinetic/compile';
import { computeFrame } from '@/lib/kinetic/frame';
import { BUILTIN_LOOKS, DEFAULT_LOOK, ENTRANCES, EXITS, LAYOUTS, LINE_TRANSITIONS, layoutKey, lookDiff, normalizeLook, parseEmojiSet, randomLook, resolveLook, type Look } from '@/lib/kinetic/look';
import { FONT_LABELS, caseText, resolveStyle } from '@/lib/kinetic/styles';
import { FONT_KEYS, STYLE_IDS, type FrameEnv, type StyleId } from '@/lib/kinetic/types';
import { analyzeEmotion } from '@/lib/kinetic/emotion';
import { adjustColor, contrastRatio } from '@/lib/kinetic/util';

const catalog = JSON.parse(readFileSync(join(process.cwd(), 'public/demo/catalog.json'), 'utf8')) as { id: string; durationMs: number; bpm: number; beatTimesMs: number[]; palette: string[] }[];
const entry = catalog.find((c) => c.id === 'neon-static')!;
const doc = parseLrc(readFileSync(join(process.cwd(), 'public/demo/neon-static.lrc'), 'utf8'), 'CC0 demo');
const build = (style: StyleId = 'maximalist') =>
  compileTimeline(doc, { trackId: 'demo:neon-static', durationMs: entry.durationMs, palette: entry.palette, bpm: entry.bpm, beatTimesMs: entry.beatTimesMs, style, mood: analyzeEmotion(doc, { bpm: entry.bpm }), label: 'Neon Static • Demo Lab', cover: { light: 0.3, focal: { x: 0.7, y: 0.4 }, vibrance: 0.6 } });
const tl = build();
const env: FrameEnv = { width: 1280, height: 720, reducedMotion: false };
const withLook = (look: Partial<Look>, extra: Partial<FrameEnv> = {}): FrameEnv => ({ ...env, ...extra, look });
const finite = (n: number) => Number.isFinite(n);
const sceneStart = tl.scenes[6]!.startMs;

describe('look schema', () => {
  it('has a full default look and merges partials over it', () => {
    expect(DEFAULT_LOOK.colorMode).toBe('blend');
    expect(resolveLook({ speed: 2 }).speed).toBe(2);
    expect(resolveLook({ interludeParts: { aurora: false } as Look['interludeParts'] }).interludeParts.rings).toBe(true);
  });

  it('falls back field by field on bad input instead of throwing', () => {
    const l = normalizeLook({ speed: 99, entrance: 'nope', bgColor: 'red', palette: ['#fff'], textScale: 'big', emojis: 'yes', doodleMotifs: ['star', 'not-a-motif'], extra: 1 });
    expect(l.speed).toBe(1);
    expect(l.entrance).toBe('auto');
    expect(l.bgColor).toBeNull();
    expect(l.palette).toBeNull();
    expect(l.textScale).toBe(1);
    expect(l.emojis).toBe(true);
    expect(l.doodleMotifs).toBeNull();
    expect('extra' in l).toBe(false);
    expect(normalizeLook(null)).toEqual(DEFAULT_LOOK);
  });

  it('round-trips through lookDiff, storing only what changed', () => {
    const l = normalizeLook({ entrance: 'glitch', hueShift: 40, interludeParts: { aurora: false, rings: true, ribbons: true, particles: true, orbit: true, title: true } });
    const d = lookDiff(l);
    expect(Object.keys(d).sort()).toEqual(['entrance', 'hueShift', 'interludeParts']);
    expect(normalizeLook(d)).toEqual(l);
    expect(lookDiff(DEFAULT_LOOK)).toEqual({});
  });

  it('every built-in preset is valid and surprise-me is reproducible', () => {
    for (const p of BUILTIN_LOOKS) expect(() => normalizeLook(p.look)).not.toThrow();
    expect(randomLook(5)).toEqual(randomLook(5));
    expect(JSON.stringify(randomLook(5))).not.toBe(JSON.stringify(randomLook(6)));
    for (let s = 1; s < 40; s++) expect(normalizeLook(randomLook(s))).toEqual(randomLook(s));
  });

  it('parses custom emoji text into single emoji', () => {
    expect(parseEmojiSet('🔥✨ 💖 abc')).toEqual(['🔥', '✨', '💖']);
    expect(parseEmojiSet('👩‍🎤🎶')).toEqual(['👩‍🎤', '🎶']);
    expect(parseEmojiSet('')).toEqual([]);
    expect(parseEmojiSet('🔥'.repeat(60))).toHaveLength(24);
  });
});

describe('every preset and every option produces sane, deterministic frames', () => {
  const times = Array.from({ length: 40 }, (_, i) => Math.floor((i / 40) * tl.durationMs));
  const sane = (look: Partial<Look>) => {
    for (const t of times) {
      const f = computeFrame(tl, t, withLook(look));
      for (const w of f.words) {
        expect(finite(w.x) && finite(w.y) && finite(w.sizePx) && finite(w.scaleX) && finite(w.scaleY) && finite(w.rotationDeg) && finite(w.alpha) && finite(w.skewX) && finite(w.blur)).toBe(true);
        expect(w.alpha).toBeGreaterThanOrEqual(0);
        expect(w.alpha).toBeLessThanOrEqual(1);
      }
      expect(finite(f.camera.zoom) && finite(f.camera.x) && finite(f.camera.rotationDeg)).toBe(true);
      expect(f.overlays.flash).toBeLessThanOrEqual(0.12);
    }
    const a = JSON.stringify(computeFrame(tl, 20000, withLook(look)));
    expect(JSON.stringify(computeFrame(tl, 20000, withLook(look)))).toBe(a);
  };
  for (const p of BUILTIN_LOOKS) it(`preset: ${p.label}`, () => sane(normalizeLook(p.look)));
  for (const entrance of ENTRANCES) it(`entrance: ${entrance}`, () => sane({ entrance }));
  for (const exit of EXITS) it(`exit: ${exit}`, () => sane({ exit }));
  for (const lineTransition of LINE_TRANSITIONS) it(`line transition: ${lineTransition}`, () => sane({ lineTransition }));
  for (const layout of LAYOUTS) it(`layout: ${layout}`, () => sane({ layout }));
  it('random looks', () => {
    for (let s = 1; s <= 12; s++) sane(randomLook(s));
  });
  it('every base style with a wild look', () => {
    for (const style of STYLE_IDS) {
      const t2 = build(style);
      const f = computeFrame(t2, 20000, withLook({ entrance: 'spin', exit: 'scatter', lineTransition: 'wipe', hueShift: 90, saturation: 1.5, textScale: 1.3, letterSpacing: 0.2 }));
      for (const w of f.words) expect(finite(w.x) && finite(w.sizePx)).toBe(true);
    }
  });
});

describe('entrances and exits', () => {
  const cue = tl.scenes[6]!.words[1]!;
  const pose = (look: Partial<Look>, t: number) => computeFrame(tl, t, withLook(look)).words.find((w) => w.id === cue.id);
  const early = cue.startMs + 40;
  const settled = cue.startMs + 700;

  it('different entrances start differently but all settle to full visibility', () => {
    const starts = new Set<string>();
    for (const entrance of ENTRANCES.filter((e) => e !== 'auto')) {
      const a = pose({ entrance }, early);
      const b = pose({ entrance }, settled);
      expect(b?.alpha ?? 0).toBeGreaterThan(0.9);
      expect(Math.abs((b?.scaleX ?? 1) - 1)).toBeLessThan(0.4);
      if (a) starts.add([a.scaleX.toFixed(2), a.scaleY.toFixed(2), Math.round(a.x), Math.round(a.y), a.alpha.toFixed(2), Math.round(a.rotationDeg)].join('|'));
    }
    expect(starts.size).toBeGreaterThanOrEqual(8);
  });

  it('faster transitions finish sooner', () => {
    const t = cue.startMs + 100;
    const slow = pose({ entrance: 'fade', speed: 0.5 }, t)!;
    const fast = pose({ entrance: 'fade', speed: 2 }, t)!;
    expect(fast.alpha).toBeGreaterThan(slow.alpha);
  });

  it('exits remove the word after the line ends, and a hard cut is instant', () => {
    const scene = tl.scenes[6]!;
    const last = scene.words[scene.words.length - 1]!;
    const at = (look: Partial<Look>, dt: number) => computeFrame(tl, scene.endMs + dt, withLook(look)).words.find((w) => w.id === last.id);
    expect(at({ exit: 'cut' }, 10)?.alpha ?? 0).toBe(0);
    expect(at({ exit: 'fade' }, 120)?.alpha ?? 0).toBeLessThan(0.7);
    expect(at({ exit: 'fade' }, 900)).toBeUndefined();
    expect(at({ exit: 'fade', speed: 0.5 }, 300)?.alpha ?? 0).toBeGreaterThan(0);
  });

  it('are ignored in reduced-motion mode (plain fades only)', () => {
    const f = computeFrame(tl, cue.startMs + 60, withLook({ entrance: 'spin' }, { reducedMotion: true }));
    for (const w of f.words) {
      expect(w.rotationDeg).toBe(0);
      expect(w.scaleX).toBe(1);
    }
  });
});

describe('line transitions', () => {
  const at = (look: Partial<Look>, dt: number, extra: Partial<FrameEnv> = {}) => computeFrame(tl, sceneStart + dt, withLook(look, extra));
  it('emit a shape for wipe / iris / bars right after a line starts, then finish', () => {
    for (const kind of ['wipe', 'iris', 'bars'] as const) {
      const f = at({ lineTransition: kind }, 120);
      expect(f.transition?.kind).toBe(kind);
      expect(f.transition!.p).toBeGreaterThan(0);
      expect(at({ lineTransition: kind }, 1400).transition).toBeNull();
    }
    expect(at({ lineTransition: 'none' }, 120).transition).toBeNull();
  });
  it('camera-based ones move the camera', () => {
    const base = at({}, 100).camera;
    expect(at({ lineTransition: 'zoomPunch' }, 100).camera.zoom).toBeGreaterThan(base.zoom + 0.02);
    expect(Math.abs(at({ lineTransition: 'pan' }, 100).camera.x - base.x)).toBeGreaterThan(5);
    expect(Math.abs(at({ lineTransition: 'tilt' }, 100).camera.rotationDeg - base.rotationDeg)).toBeGreaterThan(0.3);
  });
  it('flash stays under the 12% limit', () => {
    for (let dt = -50; dt < 700; dt += 20) expect(at({ lineTransition: 'flash' }, dt).overlays.flash).toBeLessThanOrEqual(0.12);
    expect(at({ lineTransition: 'flash' }, 40).overlays.flash).toBeGreaterThan(0.05);
  });
  it('can be limited to choruses and are off in reduced motion', () => {
    const hook = tl.scenes.find((s) => s.hook)!;
    const verse = tl.scenes.find((s) => !s.hook && s.words.length > 2)!;
    expect(computeFrame(tl, hook.startMs + 100, withLook({ lineTransition: 'wipe', lineTransitionOn: 'hooks' })).transition).not.toBeNull();
    expect(computeFrame(tl, verse.startMs + 100, withLook({ lineTransition: 'wipe', lineTransitionOn: 'hooks' })).transition).toBeNull();
    expect(at({ lineTransition: 'wipe' }, 100, { reducedMotion: true }).transition).toBeNull();
  });
});

describe('colors', () => {
  const ms = 20000;
  it('a custom palette replaces the album colors; hue and saturation shift them', () => {
    const custom = computeFrame(tl, ms, withLook({ palette: ['#ff0000', '#00ff00', '#0000ff', '#101010'], colorMode: 'album' })).palette;
    expect(custom.slice(0, 4)).toEqual(['#ff0000', '#00ff00', '#0000ff', '#101010']);
    const shifted = computeFrame(tl, ms, withLook({ colorMode: 'album', hueShift: 120 })).palette[0]!;
    const plain = computeFrame(tl, ms, withLook({ colorMode: 'album' })).palette[0]!;
    expect(shifted).not.toBe(plain);
    expect(adjustColor('#ff0000', 0, 1)).toBe('#ff0000');
    expect(adjustColor('#ff0000', 120, 1)).toBe('#00ff00');
    expect(adjustColor('#ff0000', 0, 0)).toBe('#808080');
  });
  it('pads a 2-color custom palette', () => {
    const p = computeFrame(tl, ms, withLook({ palette: ['#ff0000', '#00ff00'], colorMode: 'album' })).palette;
    expect(p).toHaveLength(4);
    expect(p[0]).toBe('#ff0000');
  });
  it('honours chosen background and text colors', () => {
    const f = computeFrame(tl, ms, withLook({ bgColor: '#102030', bgColor2: '#304050', textColor: '#ffee00', activeColor: '#00ffaa', invertChorus: false, gradientAngle: 90 }));
    expect(f.bg.c0).toBe('#102030');
    expect(f.bg.c1).toBe('#304050');
    expect(f.textColor).toBe('#ffee00');
    expect(f.accent).toBe('#00ffaa');
    expect(Math.round(f.bg.angleDeg)).toBeGreaterThan(70);
    expect(Math.round(f.bg.angleDeg)).toBeLessThan(110);
  });
  it('can turn off chorus inversion', () => {
    const hook = tl.scenes.find((s) => s.hook)!;
    expect(computeFrame(tl, hook.startMs + 400, withLook({})).bg.invert).toBe(true);
    expect(computeFrame(tl, hook.startMs + 400, withLook({ invertChorus: false })).bg.invert).toBe(false);
  });
  it('keeps automatic text readable on every background kind and style', () => {
    for (const style of STYLE_IDS) {
      for (const background of ['auto', 'palette', 'mono', 'paper', 'cycle', 'grid'] as const) {
        const t2 = build(style);
        for (let t = 4000; t < 30000; t += 3000) {
          const f = computeFrame(t2, t, withLook({ background }));
          expect(contrastRatio(f.textColor, f.bg.c0)).toBeGreaterThan(3);
          expect(contrastRatio(f.textColor, f.bg.c1)).toBeGreaterThan(3);
        }
      }
    }
  });
  it('word coloring modes', () => {
    const colors = (wordColors: Look['wordColors']) => new Set(computeFrame(tl, ms, withLook({ wordColors })).words.filter((w) => !w.active).map((w) => w.fill));
    expect(colors('single').size).toBe(1);
  });
});

describe('text', () => {
  it('casing, fonts and letter spacing resolve onto the style', () => {
    const style = resolveStyle('maximalist', normalizeLook({ textCase: 'lower', fontDisplay: 'marker', fontAccent: 'script', letterSpacing: 0.1 }));
    expect(style.displayFont).toBe('marker');
    expect(style.accentFont).toBe('script');
    expect(style.fonts.display.letterSpacingEm).toBeCloseTo(0.11, 5);
    expect(caseText(style.fonts.display, 'Hello WORLD')).toBe('hello world');
    expect(caseText({ ...style.fonts.display, textCase: 'upper' }, 'hi there')).toBe('HI THERE');
    expect(caseText({ ...style.fonts.display, textCase: 'title' }, "don't STOP me-now")).toBe("Don't Stop Me-Now");
    expect(resolveStyle('maximalist', DEFAULT_LOOK)).toBe(resolveStyle('maximalist', DEFAULT_LOOK)); // memoised
  });
  it('every font has a label and a definition', () => {
    const style = resolveStyle('maximalist', DEFAULT_LOOK);
    for (const k of FONT_KEYS) {
      expect(FONT_LABELS[k]).toBeTruthy();
      expect(style.fonts[k].family).toBeTruthy();
    }
  });
  it('text case and size change what is drawn', () => {
    const word = (look: Partial<Look>) => computeFrame(tl, sceneStart + 700, withLook(look)).words[0]!;
    const lower = word({ textCase: 'lower', fontDisplay: 'body' });
    expect(lower.text).toBe(lower.text.toLowerCase());
    expect(word({ textScale: 0.7 }).sizePx).toBeLessThan(word({ textScale: 1.3 }).sizePx);
  });
  it('left alignment moves a stacked block left of the centered version', () => {
    const xs = (align: Look['align']) => computeFrame(tl, sceneStart + 900, withLook({ layout: 'ticker', align })).words.map((w) => w.x);
    expect(Math.min(...xs('left'))).toBeLessThanOrEqual(Math.min(...xs('center')));
    expect(Math.max(...xs('right'))).toBeGreaterThanOrEqual(Math.max(...xs('center')));
  });
  it('layout is part of the layout cache key (switching it re-lays-out words)', () => {
    expect(layoutKey(normalizeLook({ layout: 'stack' }))).not.toBe(layoutKey(DEFAULT_LOOK));
    const a = computeFrame(tl, sceneStart + 900, withLook({ layout: 'stack' })).words.map((w) => `${Math.round(w.x)},${Math.round(w.y)}`).join();
    const b = computeFrame(tl, sceneStart + 900, withLook({ layout: 'ticker' })).words.map((w) => `${Math.round(w.x)},${Math.round(w.y)}`).join();
    expect(a).not.toBe(b);
  });
});

describe('emoji, doodles and the breaks show', () => {
  const hook = tl.scenes.find((s) => s.hook)!;
  it('custom emoji replace the mood set in showers', () => {
    const chars = new Set<string>();
    for (let dt = 0; dt < 2500; dt += 120) for (const e of computeFrame(tl, hook.startMs + dt, withLook({ emojiSet: '🦄🍕', emojiWords: false })).emojis) chars.add(e.char);
    expect(chars.size).toBeGreaterThan(0);
    for (const c of chars) expect(['🦄', '🍕']).toContain(c);
  });
  it('word emoji and showers can be switched separately', () => {
    const count = (look: Partial<Look>) => {
      let n = 0;
      for (let dt = 0; dt < 2500; dt += 120) n += computeFrame(tl, hook.startMs + dt, withLook(look)).emojis.filter((e) => !e.id.startsWith('int:')).length;
      return n;
    };
    expect(count({ emojiWords: false, emojiShower: false })).toBe(0);
    expect(count({ emojiWords: false })).toBeGreaterThan(0);
  });
  it('doodle amount, size and shapes follow the look', () => {
    const doodles = (look: Partial<Look>) => computeFrame(tl, hook.startMs + 700, withLook(look)).doodles.filter((d) => !d.id.startsWith('int:'));
    expect(doodles({ doodleAmount: 0 })).toHaveLength(0);
    expect(doodles({ doodleAmount: 2 }).length).toBeGreaterThan(doodles({ doodleAmount: 0.5 }).length);
    const only = doodles({ doodleMotifs: ['heart'] });
    expect(only.length).toBeGreaterThan(0);
    for (const d of only) expect(d.kind).toBe('heart');
    expect(Math.max(...doodles({ doodleSize: 2 }).map((d) => d.size))).toBeGreaterThan(Math.max(...doodles({ doodleSize: 0.5 }).map((d) => d.size)));
    for (const d of doodles({ doodleStyle: 'line' })) expect(d.fill).toBeNull();
    for (const d of doodles({ doodleStyle: 'sticker' })) expect(d.fill).not.toBeNull();
  });
  it('breaks show parts can be toggled one by one', () => {
    const gap = tl.gaps[0]!;
    const t = (gap.startMs + gap.endMs) / 2;
    const all = computeFrame(tl, t, withLook({})).interlude;
    expect(all.aurora.length && all.ribbons.length && all.particles.length).toBeTruthy();
    const parts = { aurora: true, rings: true, ribbons: true, particles: true, orbit: true, title: true };
    expect(computeFrame(tl, t, withLook({ interludeParts: { ...parts, aurora: false } })).interlude.aurora).toHaveLength(0);
    expect(computeFrame(tl, t, withLook({ interludeParts: { ...parts, ribbons: false } })).interlude.ribbons).toHaveLength(0);
    expect(computeFrame(tl, t, withLook({ interludeParts: { ...parts, particles: false } })).interlude.particles).toHaveLength(0);
    const noOrbit = computeFrame(tl, t, withLook({ interludeParts: { ...parts, orbit: false } }));
    expect(noOrbit.doodles.filter((d) => d.id.startsWith('int:'))).toHaveLength(0);
    expect(noOrbit.emojis.filter((e) => e.id === 'int:mood')).toHaveLength(0);
    expect(computeFrame(tl, t, withLook({ interludeParts: { ...parts, title: false } })).marquee).toHaveLength(0);
    expect(computeFrame(tl, t, withLook({ interludeIntensity: 0.3 })).interlude.particles.length).toBeLessThan(all.particles.length);
  });
});

describe('album art, texture and motion', () => {
  const ms = 20000;
  it('cover opacity and detail are passed through, and art can be off', () => {
    expect(computeFrame(tl, ms, withLook({ artOpacity: 0.8 })).artwork.alpha).toBe(0.8);
    expect(computeFrame(tl, ms, withLook({ artDetail: 'sharp' })).artwork.detail).toBe('sharp');
    expect(computeFrame(tl, ms, withLook({ artwork: 'off' })).artwork.alpha).toBe(0);
  });
  it('the cover glow can be disabled', () => {
    expect(computeFrame(tl, ms, withLook({})).bg.glow).not.toBeNull();
    expect(computeFrame(tl, ms, withLook({ glow: false })).bg.glow).toBeNull();
  });
  it('texture amounts override the style, 0 turns them off', () => {
    const o = computeFrame(tl, ms, withLook({ grain: 0, halftone: 0, scanlines: 0, vignette: 0 })).overlays;
    expect(o).toMatchObject({ grain: 0, halftone: 0, scanlines: 0, vignette: 0 });
    expect(computeFrame(tl, ms, withLook({ grain: 0.3 })).overlays.grain).toBe(0.3);
  });
  it('motion sliders scale the camera and flash', () => {
    const beat = tl.beatTimesMs[10]!;
    const calm = computeFrame(tl, beat + 20, withLook({ shake: 0, drift: 0, beatPump: 0, flash: false }));
    const wild = computeFrame(tl, beat + 20, withLook({ shake: 2, drift: 2, beatPump: 2 }));
    expect(Math.abs(calm.camera.x)).toBeLessThanOrEqual(Math.abs(wild.camera.x));
    expect(calm.camera.zoom).toBeLessThanOrEqual(wild.camera.zoom);
    expect(calm.overlays.flash).toBe(0);
  });
  it('echo override applies to every word', () => {
    const f = computeFrame(tl, sceneStart + 700, withLook({ echo: 3 }));
    expect(f.words.length).toBeGreaterThan(0);
    for (const w of f.words) expect(w.echo).toBe(3);
  });
});

describe('saved looks', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
    });
  });
  it('saves, reloads and deletes named looks, keeping only what differs from the default', async () => {
    const { useUi } = await import('@/lib/ui-store');
    useUi.getState().replaceLook(normalizeLook({ entrance: 'glitch', hueShift: 30 }));
    useUi.getState().saveLook('  My club look  ');
    expect(useUi.getState().savedLooks[0]).toMatchObject({ name: 'My club look', look: { entrance: 'glitch', hueShift: 30 } });
    useUi.setState({ savedLooks: [], look: DEFAULT_LOOK });
    useUi.getState().hydrate();
    expect(useUi.getState().savedLooks).toHaveLength(1);
    const id = useUi.getState().savedLooks[0]!.id;
    useUi.getState().deleteLook(id);
    expect(useUi.getState().savedLooks).toHaveLength(0);
    useUi.getState().saveLook('   ');
    expect(useUi.getState().savedLooks).toHaveLength(0);
  });
  it('migrates the old flat preferences into the look', async () => {
    localStorage.setItem('lyricscape.prefs.v1', JSON.stringify({ colorMode: 'album', emojis: false, doodles: false, artwork: 'off' }));
    const { useUi } = await import('@/lib/ui-store');
    useUi.getState().hydrate();
    expect(useUi.getState().look).toMatchObject({ colorMode: 'album', emojis: false, doodles: false, artwork: 'off' });
  });
});
