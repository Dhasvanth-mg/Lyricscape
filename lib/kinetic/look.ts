// A "Look" is every user-facing customisation of the visuals in one serialisable object.
// It drives the live stage AND the video exporter, can be saved as a preset, and is validated field by
// field: a bad or missing value falls back to its default instead of breaking the whole look.

import { z } from 'zod';
import { MOTIFS, type MotifId } from './emotion';
import { FONT_KEYS, PRESET_IDS } from './types';
import { mulberry32 } from './util';

export const ENTRANCES = ['auto', 'pop', 'fade', 'rise', 'drop', 'zoom', 'blur', 'unfold', 'spin', 'snap', 'slide', 'scatter', 'bounce', 'glitch', 'elastic'] as const;
export const EXITS = ['auto', 'fade', 'rise', 'drop', 'zoom', 'shrink', 'slide', 'scatter', 'spin', 'blur', 'cut'] as const;
export const LINE_TRANSITIONS = ['none', 'zoomPunch', 'pan', 'tilt', 'wipe', 'iris', 'bars', 'flash'] as const;
export const LAYOUTS = ['auto', ...PRESET_IDS] as const;
export const BACKGROUNDS = ['auto', 'palette', 'mono', 'paper', 'cycle', 'grid'] as const;
export const COLOR_MODES = ['blend', 'album', 'emotion'] as const;

export type Entrance = (typeof ENTRANCES)[number];
export type Exit = (typeof EXITS)[number];
export type LineTransition = (typeof LINE_TRANSITIONS)[number];
export type Layout = (typeof LAYOUTS)[number];

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
/** a number clamped into range; anything invalid becomes the default */
const num = (min: number, max: number, def: number) => z.number().min(min).max(max).catch(def);
const optNum = (min: number, max: number) => z.number().min(min).max(max).nullable().catch(null);
const bool = (def: boolean) => z.boolean().catch(def);
const pick = <T extends readonly [string, ...string[]]>(values: T, def: T[number]) => z.enum(values).catch(def);
const optHex = hex.nullable().catch(null);

export const lookSchema = z.object({
  // ---- colors ----------------------------------------------------------------------------------------------
  colorMode: pick(COLOR_MODES, 'blend'),
  /** replaces the album colors with your own (2 to 4 colors: 3 accents + a dark base, missing ones are filled in) */
  palette: z.array(hex).min(2).max(4).nullable().catch(null),
  hueShift: num(-180, 180, 0),
  saturation: num(0, 2, 1),
  background: pick(BACKGROUNDS, 'auto'),
  bgColor: optHex,
  bgColor2: optHex,
  gradientAngle: optNum(0, 360),
  invertChorus: bool(true),
  textColor: optHex,
  activeColor: optHex,
  wordColors: pick(['auto', 'single', 'palette'] as const, 'auto'),

  // ---- album art -------------------------------------------------------------------------------------------
  artwork: pick(['off', 'background'] as const, 'background'),
  artOpacity: optNum(0, 1),
  artDetail: pick(['dreamy', 'soft', 'sharp'] as const, 'soft'),
  glow: bool(true),

  // ---- text --------------------------------------------------------------------------------------------------
  fontDisplay: pick(['auto', ...FONT_KEYS] as const, 'auto'),
  fontAccent: pick(['auto', ...FONT_KEYS] as const, 'auto'),
  textCase: pick(['auto', 'upper', 'lower', 'title'] as const, 'auto'),
  textScale: num(0.6, 1.5, 1),
  letterSpacing: num(-0.08, 0.3, 0),
  align: pick(['auto', 'left', 'center', 'right'] as const, 'auto'),
  outline: pick(['auto', 'on', 'off'] as const, 'auto'),
  layout: pick(LAYOUTS, 'auto'),

  // ---- motion ------------------------------------------------------------------------------------------------
  intensity: num(0, 1.5, 1),
  beatPump: num(0, 2, 1),
  punch: num(0, 2, 1),
  shake: num(0, 2, 1),
  drift: num(0, 2, 1),
  wordEffects: bool(true),
  echo: optNum(0, 4),

  // ---- transitions ---------------------------------------------------------------------------------------------
  entrance: pick(ENTRANCES, 'auto'),
  exit: pick(EXITS, 'auto'),
  speed: num(0.5, 2, 1),
  lineTransition: pick(LINE_TRANSITIONS, 'none'),
  lineTransitionOn: pick(['all', 'hooks'] as const, 'all'),

  // ---- texture / overlays (null = the style's own amount) -------------------------------------------------
  grain: optNum(0, 0.4),
  halftone: optNum(0, 0.6),
  scanlines: optNum(0, 0.4),
  vignette: optNum(0, 1),
  flash: bool(true),

  // ---- emoji & doodles ------------------------------------------------------------------------------------------
  emojis: bool(true),
  emojiWords: bool(true),
  emojiShower: bool(true),
  emojiSet: z.string().max(60).catch(''),
  emojiSize: num(0.5, 1.8, 1),
  doodles: bool(true),
  doodleAmount: num(0, 2, 1),
  doodleSize: num(0.5, 2, 1),
  doodleMotifs: z.array(z.enum(MOTIFS)).min(1).nullable().catch(null),
  doodleStyle: pick(['auto', 'sticker', 'line'] as const, 'auto'),
  hookMarquee: bool(true),

  // ---- instrumental / no-lyrics show -----------------------------------------------------------------------------
  interlude: bool(true),
  interludeIntensity: num(0.3, 1.5, 1),
  interludeParts: z
    .object({ aurora: bool(true), rings: bool(true), ribbons: bool(true), particles: bool(true), orbit: bool(true), title: bool(true) })
    .catch({ aurora: true, rings: true, ribbons: true, particles: true, orbit: true, title: true }),
});

export type Look = z.infer<typeof lookSchema>;
export const DEFAULT_LOOK: Look = lookSchema.parse({});

/** Merge a partial look over the defaults (cheap enough to call per frame). */
export function resolveLook(partial?: Partial<Look> | null): Look {
  if (!partial) return DEFAULT_LOOK;
  return { ...DEFAULT_LOOK, ...partial, interludeParts: { ...DEFAULT_LOOK.interludeParts, ...partial.interludeParts } };
}

/** Validate anything (saved JSON, an imported file) into a full look. Unknown keys are dropped. */
export function normalizeLook(raw: unknown): Look {
  return lookSchema.parse(raw && typeof raw === 'object' ? raw : {});
}

/** Only the fields that differ from the defaults: what we store and share. */
export function lookDiff(look: Look): Partial<Look> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(DEFAULT_LOOK) as (keyof Look)[]) {
    if (JSON.stringify(look[k]) !== JSON.stringify(DEFAULT_LOOK[k])) out[k] = look[k];
  }
  return out as Partial<Look>;
}

/** Key for everything that changes WHERE words sit or how they are measured (the layout cache). */
export function layoutKey(l: Look): string {
  return [l.layout, l.textScale, l.align, l.textCase, l.letterSpacing, l.fontDisplay, l.fontAccent].join('|');
}

/** Custom emoji from free text ("🔥✨ 💖"): one entry per visible emoji, at most 24. */
export function parseEmojiSet(text: string): string[] {
  if (!text.trim()) return [];
  const seg = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  const parts = seg ? Array.from(seg.segment(text), (s) => s.segment) : Array.from(text);
  return parts.filter((p) => p.trim() && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(p)).slice(0, 24);
}

// ---------------------------------------------------------------------------------------------------------------
// presets
// ---------------------------------------------------------------------------------------------------------------
export type LookPreset = { id: string; label: string; description: string; look: Partial<Look> };

export const BUILTIN_LOOKS: LookPreset[] = [
  { id: 'default', label: 'Default', description: 'The director picks everything from the song.', look: {} },
  {
    id: 'clean',
    label: 'Clean lyrics',
    description: 'Just the words on the album colors. No decoration.',
    look: { emojis: false, doodles: false, artwork: 'off', interlude: false, hookMarquee: false, grain: 0, halftone: 0, scanlines: 0, vignette: 0.3, entrance: 'fade', exit: 'fade', shake: 0, drift: 0.4, beatPump: 0.3, colorMode: 'album', glow: false },
  },
  {
    id: 'neon',
    label: 'Neon club',
    description: 'Glitchy entrances, light bars between lines, Y2K grid.',
    look: { background: 'grid', entrance: 'glitch', exit: 'cut', lineTransition: 'bars', colorMode: 'emotion', fontDisplay: 'wide', outline: 'on', scanlines: 0.14, halftone: 0, speed: 1.3, shake: 1.4 },
  },
  {
    id: 'dreamy',
    label: 'Dreamy',
    description: 'Slow blur-ins over a hazy cover, serif type.',
    look: { entrance: 'blur', exit: 'blur', speed: 0.65, fontDisplay: 'serif', fontAccent: 'script', textCase: 'lower', artDetail: 'dreamy', artOpacity: 0.62, lineTransition: 'iris', intensity: 0.7, shake: 0.2, halftone: 0, grain: 0.06, saturation: 0.9 },
  },
  {
    id: 'zine',
    label: 'Zine',
    description: 'Paper, marker pens and cut-out collage energy.',
    look: { background: 'paper', fontDisplay: 'marker', fontAccent: 'condensed', textCase: 'upper', entrance: 'scatter', exit: 'scatter', lineTransition: 'wipe', halftone: 0.3, grain: 0.18, doodleStyle: 'sticker', doodleAmount: 1.4, layout: 'burst', wordColors: 'palette' },
  },
  {
    id: 'cinema',
    label: 'Cinematic',
    description: 'Wide-set serif subtitles that rise and fade.',
    look: { fontDisplay: 'serif', fontAccent: 'serif', textCase: 'auto', letterSpacing: 0.08, textScale: 0.78, layout: 'ticker', entrance: 'rise', exit: 'fade', speed: 0.8, vignette: 0.85, emojis: false, doodles: false, hookMarquee: false, intensity: 0.5, shake: 0, wordColors: 'single', halftone: 0, artOpacity: 0.3, lineTransition: 'none' },
  },
  {
    id: 'karaoke',
    label: 'Karaoke',
    description: 'Big, legible lines; the sung word lights up yellow.',
    look: { layout: 'ticker', textScale: 1.1, wordColors: 'single', activeColor: '#ffd60a', entrance: 'snap', exit: 'cut', doodles: false, emojiShower: false, hookMarquee: false, intensity: 0.6, shake: 0.3, lineTransition: 'none', background: 'mono' },
  },
  {
    id: 'chaos',
    label: 'Maximum chaos',
    description: 'Everything on, everything fast.',
    look: { entrance: 'scatter', exit: 'scatter', speed: 1.5, lineTransition: 'zoomPunch', shake: 1.8, beatPump: 1.6, punch: 1.6, echo: 3, doodleAmount: 2, doodleSize: 1.3, emojiSize: 1.3, hueShift: 25, saturation: 1.25, intensity: 1.3 },
  },
];

/** A reproducible "surprise me" look: the same seed always gives the same result. */
export function randomLook(seed: number): Look {
  const r = mulberry32(seed || 1);
  const choose = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const chance = (p: number) => r() < p;
  const fonts = FONT_KEYS;
  return normalizeLook({
    entrance: choose(ENTRANCES.filter((e) => e !== 'auto')),
    exit: choose(EXITS.filter((e) => e !== 'auto')),
    speed: 0.7 + r() * 0.9,
    lineTransition: choose(LINE_TRANSITIONS),
    layout: chance(0.5) ? 'auto' : choose(LAYOUTS.filter((l) => l !== 'auto')),
    fontDisplay: chance(0.6) ? choose(fonts) : 'auto',
    fontAccent: chance(0.6) ? choose(fonts) : 'auto',
    textCase: chance(0.4) ? choose(['upper', 'lower', 'title']) : 'auto',
    hueShift: chance(0.6) ? Math.round((r() - 0.5) * 240) : 0,
    saturation: 0.8 + r() * 0.6,
    background: choose(BACKGROUNDS),
    wordColors: choose(['auto', 'single', 'palette']),
    echo: chance(0.3) ? Math.floor(r() * 4) : null,
    halftone: chance(0.5) ? Math.round(r() * 30) / 100 : null,
    grain: chance(0.5) ? Math.round(r() * 25) / 100 : null,
    doodleAmount: 0.6 + r() * 1.2,
    doodleStyle: choose(['auto', 'sticker', 'line']),
    shake: r() * 1.6,
    drift: r() * 1.6,
    letterSpacing: chance(0.3) ? Math.round((r() * 0.2 - 0.02) * 100) / 100 : 0,
  });
}

export const MOTIF_LABELS: Record<MotifId, string> = Object.fromEntries(MOTIFS.map((m) => [m, m[0]!.toUpperCase() + m.slice(1)])) as Record<MotifId, string>;
