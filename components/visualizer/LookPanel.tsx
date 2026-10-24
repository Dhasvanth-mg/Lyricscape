'use client';

import { useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { ChevronDown, Clipboard, ClipboardPaste, Dices, RotateCcw, Save, Trash2 } from 'lucide-react';
import { EMOTIONS, EMOTION_DEFS, MOTIFS, type EmotionId } from '@/lib/kinetic/emotion';
import { BACKGROUNDS, BUILTIN_LOOKS, DEFAULT_LOOK, ENTRANCES, EXITS, LAYOUTS, LINE_TRANSITIONS, MOTIF_LABELS, lookDiff, normalizeLook, randomLook, type Look } from '@/lib/kinetic/look';
import { FONT_LABELS, STYLES } from '@/lib/kinetic/styles';
import { FONT_KEYS, STYLE_IDS, type StyleId } from '@/lib/kinetic/types';
import type { SavedLook } from '@/lib/ui-store';

// ---- labels -------------------------------------------------------------------------------------------------
const ENTRANCE_LABELS: Record<(typeof ENTRANCES)[number], string> = {
  auto: 'Auto (director picks per line)', pop: 'Pop', fade: 'Fade in', rise: 'Rise up', drop: 'Drop with bounce', zoom: 'Zoom through', blur: 'Focus pull (blur in)', unfold: 'Unfold', spin: 'Spin in', snap: 'Snap (instant)', slide: 'Slide in', scatter: 'Scatter in', bounce: 'Bounce', glitch: 'Glitch', elastic: 'Elastic',
};
const EXIT_LABELS: Record<(typeof EXITS)[number], string> = {
  auto: 'Auto (matches the layout)', fade: 'Fade out', rise: 'Float away', drop: 'Fall away', zoom: 'Zoom past', shrink: 'Shrink', slide: 'Slide out', scatter: 'Scatter', spin: 'Spin out', blur: 'Blur out', cut: 'Hard cut',
};
const LINE_LABELS: Record<(typeof LINE_TRANSITIONS)[number], string> = {
  none: 'None', zoomPunch: 'Zoom punch', pan: 'Camera pan', tilt: 'Camera tilt', wipe: 'Color wipe', iris: 'Iris ring', bars: 'Venetian bars', flash: 'Soft flash',
};
const LAYOUT_LABELS: Record<(typeof LAYOUTS)[number], string> = {
  auto: 'Auto (director picks per line)', ticker: 'Ticker (centered block)', stack: 'Stack (one big word per row)', burst: 'Burst (scattered, big)', drop: 'Drop (tidy block)', wave: 'Wave (rippling)', cut: 'Cut (one word at a time)',
};
const BG_LABELS: Record<(typeof BACKGROUNDS)[number], string> = { auto: 'Auto (from the style)', palette: 'Album gradient', mono: 'Near-black', paper: 'Paper / ink', cycle: 'Hue cycling', grid: 'Y2K grid' };

// ---- small controlled fields ------------------------------------------------------------------------------------
function Section({ title, hint, defaultOpen = false, children }: { title: string; hint?: string; defaultOpen?: boolean; children: ReactNode }) {
  return (
    <details open={defaultOpen} className="group rounded-2xl border border-ink-700 bg-ink-900/60">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 select-none [&::-webkit-details-marker]:hidden">
        <span className="font-mono text-[11px] tracking-wide text-ink-200 uppercase">{title}</span>
        {hint && <span className="truncate text-[11px] text-ink-400">{hint}</span>}
        <ChevronDown size={16} className="ml-auto shrink-0 text-ink-400 transition group-open:rotate-180" aria-hidden />
      </summary>
      <div className="grid gap-3 px-4 pb-4">{children}</div>
    </details>
  );
}

const field = 'h-9 w-full min-w-0 rounded-full border border-ink-600 bg-ink-900 px-3 text-sm';

function Row({ label, children, htmlFor }: { label: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="grid gap-1">
      <label htmlFor={htmlFor} className="text-xs text-ink-300">
        {label}
      </label>
      {children}
    </div>
  );
}

function Toggle({ label, value, onChange, hint }: { label: string; value: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <button type="button" role="switch" aria-checked={value} title={hint} onClick={() => onChange(!value)} className="flex items-center justify-between gap-3 rounded-full px-1 py-0.5 text-left text-sm hover:bg-ink-800/60">
      <span>{label}</span>
      <span className={clsx('relative h-5 w-9 shrink-0 rounded-full transition', value ? 'bg-signal' : 'bg-ink-600')}>
        <span className={clsx('absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all', value ? 'left-[18px]' : 'left-0.5')} />
      </span>
    </button>
  );
}

function Select<T extends string>({ id, value, onChange, options }: { id?: string; value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)} className={field}>
      {options.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
}

/** A slider. With `auto`, null means "use the style's own value" and a checkbox switches it back. */
function Slider({ label, value, onChange, min, max, step, fallback, unit = '', digits = 2 }: { label: string; value: number | null; onChange: (v: number | null) => void; min: number; max: number; step: number; fallback?: number; unit?: string; digits?: number }) {
  const auto = value === null;
  const shown = value ?? fallback ?? min;
  const id = `sl-${label.replace(/\W+/g, '-')}`;
  return (
    <div className="grid gap-1">
      <div className="flex items-center gap-2 text-xs text-ink-300">
        <label htmlFor={id}>{label}</label>
        <span className="ml-auto font-mono tabular-nums text-ink-200">{auto ? 'auto' : `${shown.toFixed(digits)}${unit}`}</span>
        {fallback !== undefined && (
          <label className="inline-flex cursor-pointer items-center gap-1 text-[11px]">
            <input type="checkbox" checked={auto} onChange={(e) => onChange(e.target.checked ? null : shown)} className="accent-[var(--color-signal)]" /> auto
          </label>
        )}
      </div>
      <input id={id} type="range" className="seek w-full" min={min} max={max} step={step} value={shown} disabled={auto && fallback !== undefined} style={{ ['--pct' as string]: `${((shown - min) / (max - min)) * 100}%` }} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

function ColorField({ label, value, onChange, fallback = '#ff2e63' }: { label: string; value: string | null; onChange: (v: string | null) => void; fallback?: string }) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <label className="flex-1 text-xs text-ink-300" htmlFor={`col-${label}`}>
        {label}
      </label>
      {value === null ? (
        <button type="button" onClick={() => onChange(fallback)} className="rounded-full border border-ink-600 px-3 py-1 text-xs text-ink-200 hover:border-ink-400">
          auto · set
        </button>
      ) : (
        <>
          <input id={`col-${label}`} type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-8 w-10 cursor-pointer rounded-md border border-ink-600 bg-transparent p-0.5" />
          <button type="button" onClick={() => onChange(null)} className="text-xs underline">
            auto
          </button>
        </>
      )}
    </div>
  );
}

const sorted = <T extends string>(labels: Record<T, string>, keys: readonly T[]): [T, string][] => keys.map((k) => [k, labels[k]]);

// ---- the panel -------------------------------------------------------------------------------------------------------
type Props = {
  look: Look;
  onChange: (patch: Partial<Look>) => void;
  onReplace: (look: Look) => void;
  style: StyleId;
  onStyle: (s: StyleId) => void;
  mood: EmotionId | 'auto';
  onMood: (m: EmotionId | 'auto') => void;
  savedLooks: SavedLook[];
  onSave: (name: string) => void;
  onDelete: (id: string) => void;
  /** the live stage also lets you pick the performance level */
  quality?: { value: 'auto' | 'high' | 'medium' | 'low'; onChange: (q: 'auto' | 'high' | 'medium' | 'low') => void };
  hasCover?: boolean;
};

export function LookPanel({ look, onChange, onReplace, style, onStyle, mood, onMood, savedLooks, onSave, onDelete, quality, hasCover = true }: Props) {
  const [name, setName] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const seed = useRef(7);
  const set = onChange;
  const palette = look.palette ?? null;
  const setPaletteColor = (i: number, c: string) => {
    const cur = [...(palette ?? ['#ff2e63', '#ffb703', '#4cc9f0', '#14121f'])];
    cur[i] = c;
    set({ palette: cur });
  };

  const flash = (m: string) => {
    setNote(m);
    setTimeout(() => setNote(null), 2200);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify({ lyricscapeLook: 1, style, look: lookDiff(look) }));
      flash('Look copied to the clipboard');
    } catch {
      flash('Could not copy (clipboard blocked)');
    }
  };
  const paste = async () => {
    try {
      const txt = await navigator.clipboard.readText();
      const raw = JSON.parse(txt) as { lyricscapeLook?: number; style?: StyleId; look?: unknown };
      if (!raw || typeof raw !== 'object' || !raw.lyricscapeLook) throw new Error('not a look');
      onReplace(normalizeLook(raw.look));
      if (raw.style && (STYLE_IDS as readonly string[]).includes(raw.style)) onStyle(raw.style);
      flash('Look pasted');
    } catch {
      flash('The clipboard does not hold a Lyricscape look');
    }
  };

  return (
    <div className="grid gap-3" data-testid="look-panel">
      {/* presets */}
      <Section title="Presets" hint="start from a vibe" defaultOpen>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Built-in looks">
          {BUILTIN_LOOKS.map((p) => (
            <button key={p.id} type="button" title={p.description} onClick={() => onReplace(normalizeLook(p.look))} className="rounded-full border border-ink-600 px-3 py-1.5 text-sm font-semibold text-ink-100 transition hover:border-signal hover:text-white">
              {p.label}
            </button>
          ))}
        </div>
        {savedLooks.length > 0 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Your saved looks">
            {savedLooks.map((p) => (
              <span key={p.id} className="inline-flex items-center overflow-hidden rounded-full border border-signal/60 bg-signal/10 text-sm">
                <button type="button" onClick={() => onReplace(normalizeLook(p.look))} className="px-3 py-1.5 font-semibold hover:bg-signal/20">
                  {p.name}
                </button>
                <button type="button" aria-label={`Delete ${p.name}`} onClick={() => onDelete(p.id)} className="px-2 py-1.5 text-ink-300 hover:bg-red-500/20 hover:text-red-200">
                  <Trash2 size={13} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="look-name">
            Name for this look
          </label>
          <input id="look-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Name this look…" className={clsx(field, 'flex-1')} onKeyDown={(e) => e.key === 'Enter' && name.trim() && (onSave(name), setName(''))} />
          <button type="button" disabled={!name.trim()} onClick={() => (onSave(name), setName(''))} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-bone px-3.5 text-sm font-bold text-ink-950 disabled:opacity-40">
            <Save size={14} /> Save
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button type="button" onClick={() => onReplace(randomLook((seed.current = (seed.current * 1664525 + 1013904223 + Date.now()) >>> 0)))} className="inline-flex items-center gap-1.5 rounded-full border border-ink-600 px-3 py-1.5 font-semibold hover:border-ink-400">
            <Dices size={14} /> Surprise me
          </button>
          <button type="button" onClick={() => onReplace(DEFAULT_LOOK)} className="inline-flex items-center gap-1.5 rounded-full border border-ink-600 px-3 py-1.5 font-semibold hover:border-ink-400">
            <RotateCcw size={14} /> Reset
          </button>
          <button type="button" onClick={() => void copy()} className="inline-flex items-center gap-1.5 rounded-full border border-ink-600 px-3 py-1.5 font-semibold hover:border-ink-400" title="Copy this look as text to share it">
            <Clipboard size={14} /> Copy
          </button>
          <button type="button" onClick={() => void paste()} className="inline-flex items-center gap-1.5 rounded-full border border-ink-600 px-3 py-1.5 font-semibold hover:border-ink-400" title="Paste a look someone shared">
            <ClipboardPaste size={14} /> Paste
          </button>
          {note && (
            <span role="status" className="text-xs text-ink-300">
              {note}
            </span>
          )}
        </div>
      </Section>

      <Section title="Style & mood" hint={`${STYLES[style].label}`}>
        <Row label="Base style" htmlFor="lp-style">
          <Select id="lp-style" value={style} onChange={onStyle} options={STYLE_IDS.map((s) => [s, STYLES[s].label] as [StyleId, string])} />
        </Row>
        <Row label="Mood (detected from lyrics and tempo, or pick one)" htmlFor="lp-mood">
          <Select id="lp-mood" value={mood} onChange={onMood} options={[['auto', 'Auto-detect'], ...EMOTIONS.map((e) => [e, `${EMOTION_DEFS[e].emoji} ${EMOTION_DEFS[e].label}`] as [EmotionId | 'auto', string])]} />
        </Row>
        {quality && (
          <Row label="Performance" htmlFor="lp-quality">
            <Select id="lp-quality" value={quality.value} onChange={quality.onChange} options={[['auto', 'Auto (adapts to your machine)'], ['high', 'High'], ['medium', 'Balanced'], ['low', 'Light']]} />
          </Row>
        )}
      </Section>

      <Section title="Colors" hint={look.palette ? 'custom palette' : look.colorMode}>
        <div className="flex gap-1 rounded-full bg-ink-800/80 p-1" role="radiogroup" aria-label="Color source">
          {([['blend', 'Blend'], ['album', 'Album'], ['emotion', 'Mood']] as const).map(([id, label]) => (
            <button key={id} type="button" role="radio" aria-checked={look.colorMode === id} onClick={() => set({ colorMode: id })} className={clsx('flex-1 rounded-full px-3 py-1 text-sm font-semibold transition', look.colorMode === id ? 'bg-bone text-ink-950' : 'text-ink-300 hover:text-bone')}>
              {label}
            </button>
          ))}
        </div>
        <Toggle label="Use my own palette" hint="Replace the album colors with 4 colors you pick" value={!!palette} onChange={(v) => set({ palette: v ? ['#ff2e63', '#ffb703', '#4cc9f0', '#14121f'] : null })} />
        {palette && (
          <div className="flex items-center gap-3" role="group" aria-label="Custom palette">
            {['Accent 1', 'Accent 2', 'Accent 3', 'Dark base'].map((l, i) => (
              <label key={l} className="grid justify-items-center gap-1 text-[11px] text-ink-300">
                <input type="color" aria-label={l} value={palette[i] ?? '#14121f'} onChange={(e) => setPaletteColor(i, e.target.value)} className="h-9 w-12 cursor-pointer rounded-md border border-ink-600 bg-transparent p-0.5" />
                {l}
              </label>
            ))}
          </div>
        )}
        <Slider label="Hue shift" value={look.hueShift} onChange={(v) => set({ hueShift: v ?? 0 })} min={-180} max={180} step={5} unit="°" digits={0} />
        <Slider label="Saturation" value={look.saturation} onChange={(v) => set({ saturation: v ?? 1 })} min={0} max={2} step={0.05} />
        <Row label="Background" htmlFor="lp-bg">
          <Select id="lp-bg" value={look.background} onChange={(v) => set({ background: v })} options={sorted(BG_LABELS, BACKGROUNDS)} />
        </Row>
        <ColorField label="Background color" value={look.bgColor} onChange={(v) => set({ bgColor: v })} fallback="#14121f" />
        {look.bgColor && <ColorField label="Gradient end color" value={look.bgColor2} onChange={(v) => set({ bgColor2: v })} fallback="#2a1a4a" />}
        <Slider label="Gradient angle" value={look.gradientAngle} onChange={(v) => set({ gradientAngle: v })} min={0} max={360} step={5} fallback={160} unit="°" digits={0} />
        <ColorField label="Text color" value={look.textColor} onChange={(v) => set({ textColor: v })} fallback="#ffffff" />
        <ColorField label="Sung-word color" value={look.activeColor} onChange={(v) => set({ activeColor: v })} fallback="#ffd60a" />
        <Row label="Word colors" htmlFor="lp-wc">
          <Select id="lp-wc" value={look.wordColors} onChange={(v) => set({ wordColors: v })} options={[['auto', 'Auto (from the style)'], ['single', 'One color'], ['palette', 'Cycle the palette']]} />
        </Row>
        <Toggle label="Invert on choruses" value={look.invertChorus} onChange={(v) => set({ invertChorus: v })} />
      </Section>

      <Section title="Album art" hint={look.artwork === 'off' ? 'off' : look.artDetail}>
        <Toggle label="Show the cover as the background" value={look.artwork === 'background'} onChange={(v) => set({ artwork: v ? 'background' : 'off' })} hint={hasCover ? undefined : 'This track has no cover'} />
        <Row label="Look of the cover" htmlFor="lp-art">
          <Select id="lp-art" value={look.artDetail} onChange={(v) => set({ artDetail: v })} options={[['dreamy', 'Dreamy (very blurred)'], ['soft', 'Soft'], ['sharp', 'Sharp (barely blurred)']]} />
        </Row>
        <Slider label="Cover opacity" value={look.artOpacity} onChange={(v) => set({ artOpacity: v })} min={0} max={1} step={0.02} fallback={0.36} />
        <Toggle label="Glow where the cover is brightest" value={look.glow} onChange={(v) => set({ glow: v })} />
      </Section>

      <Section title="Text" hint={look.fontDisplay === 'auto' ? 'style fonts' : FONT_LABELS[look.fontDisplay].split(' (')[0]}>
        <Row label="Main font" htmlFor="lp-fd">
          <Select id="lp-fd" value={look.fontDisplay} onChange={(v) => set({ fontDisplay: v })} options={[['auto', 'Auto (from the style)'], ...FONT_KEYS.map((k) => [k, FONT_LABELS[k]] as [(typeof FONT_KEYS)[number], string])]} />
        </Row>
        <Row label="Emphasis font (big words)" htmlFor="lp-fa">
          <Select id="lp-fa" value={look.fontAccent} onChange={(v) => set({ fontAccent: v })} options={[['auto', 'Auto (from the style)'], ...FONT_KEYS.map((k) => [k, FONT_LABELS[k]] as [(typeof FONT_KEYS)[number], string])]} />
        </Row>
        <Row label="Letter case" htmlFor="lp-case">
          <Select id="lp-case" value={look.textCase} onChange={(v) => set({ textCase: v })} options={[['auto', 'Auto (from the font)'], ['upper', 'UPPERCASE'], ['lower', 'lowercase'], ['title', 'Title Case']]} />
        </Row>
        <Slider label="Text size" value={look.textScale} onChange={(v) => set({ textScale: v ?? 1 })} min={0.6} max={1.5} step={0.02} />
        <Slider label="Letter spacing" value={look.letterSpacing} onChange={(v) => set({ letterSpacing: v ?? 0 })} min={-0.08} max={0.3} step={0.01} unit=" em" />
        <Row label="Alignment" htmlFor="lp-al">
          <Select id="lp-al" value={look.align} onChange={(v) => set({ align: v })} options={[['auto', 'Auto'], ['left', 'Left'], ['center', 'Center'], ['right', 'Right']]} />
        </Row>
        <Row label="Word layout" htmlFor="lp-lay">
          <Select id="lp-lay" value={look.layout} onChange={(v) => set({ layout: v })} options={sorted(LAYOUT_LABELS, LAYOUTS)} />
        </Row>
        <Row label="Outline" htmlFor="lp-ol">
          <Select id="lp-ol" value={look.outline} onChange={(v) => set({ outline: v })} options={[['auto', 'Auto (from the style)'], ['on', 'Outlined'], ['off', 'No outline']]} />
        </Row>
      </Section>

      <Section title="Transitions" hint={look.entrance === 'auto' ? 'auto' : `${look.entrance} → ${look.exit}`}>
        <Row label="Words enter with" htmlFor="lp-en">
          <Select id="lp-en" value={look.entrance} onChange={(v) => set({ entrance: v })} options={sorted(ENTRANCE_LABELS, ENTRANCES)} />
        </Row>
        <Row label="Words leave with" htmlFor="lp-ex">
          <Select id="lp-ex" value={look.exit} onChange={(v) => set({ exit: v })} options={sorted(EXIT_LABELS, EXITS)} />
        </Row>
        <Slider label="Transition speed" value={look.speed} onChange={(v) => set({ speed: v ?? 1 })} min={0.5} max={2} step={0.05} unit="×" />
        <Row label="Between lines" htmlFor="lp-lt">
          <Select id="lp-lt" value={look.lineTransition} onChange={(v) => set({ lineTransition: v })} options={sorted(LINE_LABELS, LINE_TRANSITIONS)} />
        </Row>
        {look.lineTransition !== 'none' && (
          <Row label="Use it on" htmlFor="lp-lto">
            <Select id="lp-lto" value={look.lineTransitionOn} onChange={(v) => set({ lineTransitionOn: v })} options={[['all', 'Every line'], ['hooks', 'Hooks / choruses only']]} />
          </Row>
        )}
      </Section>

      <Section title="Motion" hint={look.intensity === 1 ? 'normal' : `${Math.round(look.intensity * 100)}%`}>
        <Slider label="Overall intensity" value={look.intensity} onChange={(v) => set({ intensity: v ?? 1 })} min={0} max={1.5} step={0.05} />
        <Slider label="Beat pump" value={look.beatPump} onChange={(v) => set({ beatPump: v ?? 1 })} min={0} max={2} step={0.05} />
        <Slider label="Syllable punch" value={look.punch} onChange={(v) => set({ punch: v ?? 1 })} min={0} max={2} step={0.05} />
        <Slider label="Camera shake" value={look.shake} onChange={(v) => set({ shake: v ?? 1 })} min={0} max={2} step={0.05} />
        <Slider label="Camera drift & zoom" value={look.drift} onChange={(v) => set({ drift: v ?? 1 })} min={0} max={2} step={0.05} />
        <Slider label="Echo trails" value={look.echo} onChange={(v) => set({ echo: v === null ? null : Math.round(v) })} min={0} max={4} step={1} fallback={0} digits={0} />
        <Toggle label="Per-word effects (stretch, shake, mask…)" value={look.wordEffects} onChange={(v) => set({ wordEffects: v })} />
      </Section>

      <Section title="Texture & overlays">
        <Slider label="Film grain" value={look.grain} onChange={(v) => set({ grain: v })} min={0} max={0.4} step={0.01} fallback={0.1} />
        <Slider label="Halftone dots" value={look.halftone} onChange={(v) => set({ halftone: v })} min={0} max={0.6} step={0.01} fallback={0.1} />
        <Slider label="Scanlines" value={look.scanlines} onChange={(v) => set({ scanlines: v })} min={0} max={0.4} step={0.01} fallback={0} />
        <Slider label="Vignette" value={look.vignette} onChange={(v) => set({ vignette: v })} min={0} max={1} step={0.02} fallback={0.55} />
        <Toggle label="Soft flash on strong beats" value={look.flash} onChange={(v) => set({ flash: v })} />
        <Toggle label="Scrolling lyric marquee on choruses" value={look.hookMarquee} onChange={(v) => set({ hookMarquee: v })} />
      </Section>

      <Section title="Emoji & doodles" hint={`${look.emojis ? 'emoji' : 'no emoji'} · ${look.doodles ? 'doodles' : 'no doodles'}`}>
        <Toggle label="Emoji" value={look.emojis} onChange={(v) => set({ emojis: v })} />
        {look.emojis && (
          <>
            <Toggle label="Pop up next to matching words" value={look.emojiWords} onChange={(v) => set({ emojiWords: v })} />
            <Toggle label="Shower on choruses" value={look.emojiShower} onChange={(v) => set({ emojiShower: v })} />
            <Row label="My own emoji (leave empty to follow the mood)" htmlFor="lp-es">
              <input id="lp-es" value={look.emojiSet} maxLength={60} onChange={(e) => set({ emojiSet: e.target.value })} placeholder="🔥✨💖🎶" className={field} />
            </Row>
            <Slider label="Emoji size" value={look.emojiSize} onChange={(v) => set({ emojiSize: v ?? 1 })} min={0.5} max={1.8} step={0.05} unit="×" />
          </>
        )}
        <Toggle label="Vector doodles" value={look.doodles} onChange={(v) => set({ doodles: v })} />
        {look.doodles && (
          <>
            <Slider label="How many" value={look.doodleAmount} onChange={(v) => set({ doodleAmount: v ?? 1 })} min={0} max={2} step={0.05} unit="×" />
            <Slider label="How big" value={look.doodleSize} onChange={(v) => set({ doodleSize: v ?? 1 })} min={0.5} max={2} step={0.05} unit="×" />
            <Row label="Drawing style" htmlFor="lp-ds">
              <Select id="lp-ds" value={look.doodleStyle} onChange={(v) => set({ doodleStyle: v })} options={[['auto', 'Auto (from the style)'], ['sticker', 'Filled stickers'], ['line', 'Line art']]} />
            </Row>
            <div className="grid gap-1.5">
              <div className="flex items-center text-xs text-ink-300">
                Shapes
                <button type="button" onClick={() => set({ doodleMotifs: null })} className={clsx('ml-auto text-[11px] underline', !look.doodleMotifs && 'opacity-50')}>
                  auto (follow the mood)
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Doodle shapes">
                {MOTIFS.map((m) => {
                  const on = look.doodleMotifs?.includes(m) ?? false;
                  return (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        const cur = look.doodleMotifs ?? [];
                        const next = on ? cur.filter((x) => x !== m) : [...cur, m];
                        set({ doodleMotifs: next.length ? next : null });
                      }}
                      className={clsx('rounded-full border px-2.5 py-1 text-xs font-semibold transition', on ? 'border-signal bg-signal text-white' : 'border-ink-600 text-ink-300 hover:border-ink-400')}
                    >
                      {MOTIF_LABELS[m]}
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </Section>

      <Section title="Breaks show" hint="intros, solos, songs without lyrics">
        <Toggle label="Run the show when nobody is singing" value={look.interlude} onChange={(v) => set({ interlude: v })} />
        {look.interlude && (
          <>
            <Slider label="Intensity" value={look.interludeIntensity} onChange={(v) => set({ interludeIntensity: v ?? 1 })} min={0.3} max={1.5} step={0.05} unit="×" />
            {(
              [
                ['aurora', 'Drifting aurora lights'],
                ['rings', 'Rings on the beat'],
                ['ribbons', 'Flowing ribbons'],
                ['particles', 'Rising particles'],
                ['orbit', 'Orbiting doodles & mood emoji'],
                ['title', 'Song title marquee'],
              ] as const
            ).map(([k, l]) => (
              <Toggle key={k} label={l} value={look.interludeParts[k]} onChange={(v) => set({ interludeParts: { ...look.interludeParts, [k]: v } })} />
            ))}
          </>
        )}
      </Section>
    </div>
  );
}
