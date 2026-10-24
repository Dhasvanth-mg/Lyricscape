'use client';

import { create } from 'zustand';
import type { StyleId } from './kinetic/types';
import type { EmotionId } from './kinetic/emotion';
import { DEFAULT_LOOK, lookDiff, normalizeLook, type Look } from './kinetic/look';

const PREFS_KEY = 'lyricscape.prefs.v1';
const LOOKS_KEY = 'lyricscape.looks.v1';

type SyncFamily = 'spotify' | 'local';

export type SavedLook = { id: string; name: string; look: Partial<Look> };

export type Prefs = {
  style: StyleId;
  /** every customisation of the visuals: colors, fonts, transitions, effects, emoji, doodles, art... */
  look: Look;
  /** 'auto' adapts to the machine; the others pin a level */
  quality: 'auto' | 'high' | 'medium' | 'low';
  /** 'auto' = detect from lyrics + tempo */
  mood: EmotionId | 'auto';
  /** keep ONE sync delay for every song instead of resetting per track */
  syncShared: boolean;
  syncGlobal: Record<SyncFamily, number>;
};

const DEFAULTS: Prefs = { style: 'maximalist', look: DEFAULT_LOOK, quality: 'auto', mood: 'auto', syncShared: true, syncGlobal: { spotify: 0, local: 0 } };

function readPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    const legacyStyle = localStorage.getItem('lyricscape.style') as StyleId | null;
    const parsed = raw ? (JSON.parse(raw) as Partial<Prefs> & Record<string, unknown>) : {};
    // older versions kept a few look switches at the top level
    const legacy: Record<string, unknown> = {};
    for (const k of ['colorMode', 'emojis', 'doodles', 'interlude', 'artwork']) if (k in parsed) legacy[k] = parsed[k];
    const look = normalizeLook({ ...legacy, ...(parsed.look ?? {}) });
    const { look: _l, ...rest } = parsed;
    void _l;
    return { ...DEFAULTS, ...(legacyStyle ? { style: legacyStyle } : {}), ...(rest as Partial<Prefs>), look, syncGlobal: { ...DEFAULTS.syncGlobal, ...(parsed.syncGlobal ?? {}) } };
  } catch {
    return DEFAULTS;
  }
}

function readSavedLooks(): SavedLook[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LOOKS_KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((x): x is { id: string; name: string; look: unknown } => !!x && typeof x.id === 'string' && typeof x.name === 'string')
      .map((x) => ({ id: x.id, name: x.name.slice(0, 40), look: lookDiff(normalizeLook(x.look)) }));
  } catch {
    return [];
  }
}

type UiState = Prefs & {
  /** Fullscreen lyric stage that can be opened from anywhere ("chill mode") */
  stageOpen: boolean;
  openStage: () => void;
  closeStage: () => void;
  /** the export dialog is open: the live stage stops drawing so the exporter has the machine to itself */
  exportOpen: boolean;
  setExportOpen: (v: boolean) => void;
  /** the customise drawer on the stage */
  studioOpen: boolean;
  setStudioOpen: (v: boolean) => void;
  queueOpen: boolean;
  setQueueOpen: (v: boolean) => void;
  savedLooks: SavedLook[];
  hydrate: () => void;
  setStyle: (s: StyleId) => void;
  set: (patch: Partial<Prefs>) => void;
  /** change some look fields */
  setLook: (patch: Partial<Look>) => void;
  /** replace the whole look (preset, import, surprise me) */
  replaceLook: (look: Look) => void;
  saveLook: (name: string) => void;
  deleteLook: (id: string) => void;
  setSyncGlobal: (family: SyncFamily, ms: number) => void;
};

export const useUi = create<UiState>((set, get) => {
  const persist = () => {
    const { style, look, quality, mood, syncShared, syncGlobal } = get();
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ style, look: lookDiff(look), quality, mood, syncShared, syncGlobal }));
    } catch {
      /* storage unavailable */
    }
  };
  const persistLooks = () => {
    try {
      localStorage.setItem(LOOKS_KEY, JSON.stringify(get().savedLooks));
    } catch {
      /* storage unavailable */
    }
  };
  return {
    ...DEFAULTS,
    stageOpen: false,
    openStage: () => set({ stageOpen: true }),
    closeStage: () => set({ stageOpen: false }),
    exportOpen: false,
    setExportOpen: (exportOpen) => set({ exportOpen }),
    studioOpen: false,
    setStudioOpen: (studioOpen) => set({ studioOpen }),
    queueOpen: false,
    setQueueOpen: (queueOpen) => set({ queueOpen }),
    savedLooks: [],
    hydrate: () => set({ ...readPrefs(), savedLooks: readSavedLooks() }),
    setStyle: (style) => {
      set({ style });
      persist();
    },
    set: (patch) => {
      set(patch);
      persist();
    },
    setLook: (patch) => {
      set({ look: normalizeLook({ ...get().look, ...patch }) });
      persist();
    },
    replaceLook: (look) => {
      set({ look: normalizeLook(look) });
      persist();
    },
    saveLook: (name) => {
      const clean = name.trim().slice(0, 40);
      if (!clean) return;
      const entry: SavedLook = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: clean, look: lookDiff(get().look) };
      set({ savedLooks: [...get().savedLooks.filter((l) => l.name !== clean), entry].slice(-30) });
      persistLooks();
    },
    deleteLook: (id) => {
      set({ savedLooks: get().savedLooks.filter((l) => l.id !== id) });
      persistLooks();
    },
    setSyncGlobal: (family, ms) => {
      set({ syncGlobal: { ...get().syncGlobal, [family]: ms } });
      persist();
    },
  };
});
