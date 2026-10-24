'use client';

import { useEffect } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import { useUi } from '@/lib/ui-store';
import { LookPanel } from './LookPanel';

/** Right-hand drawer with every customisation. Edits apply live to the stage behind it. */
export function StudioDrawer({ onClose, hasCover }: { onClose: () => void; hasCover: boolean }) {
  const ui = useUi();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation(); // don't also close the fullscreen stage
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <aside
      role="dialog"
      aria-label="Customize visuals"
      // keep typing and slider keys from triggering the player shortcuts (L, M, space...)
      onKeyDown={(e) => e.stopPropagation()}
      className="fixed inset-y-0 right-0 z-[280] flex w-[min(440px,100vw)] flex-col border-l border-ink-700 bg-ink-950/92 text-bone shadow-2xl backdrop-blur-md"
    >
      <header className="flex items-center gap-2 border-b border-ink-700 px-4 py-3">
        <SlidersHorizontal size={16} aria-hidden />
        <h2 className="font-display text-lg uppercase leading-none">Customize</h2>
        <span className="text-xs text-ink-400">changes apply live</span>
        <button onClick={onClose} aria-label="Close customize panel" className="ml-auto rounded-full p-2 text-ink-300 hover:bg-ink-800 hover:text-bone">
          <X size={18} />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <LookPanel
          look={ui.look}
          onChange={ui.setLook}
          onReplace={ui.replaceLook}
          style={ui.style}
          onStyle={ui.setStyle}
          mood={ui.mood}
          onMood={(m) => ui.set({ mood: m })}
          savedLooks={ui.savedLooks}
          onSave={ui.saveLook}
          onDelete={ui.deleteLook}
          quality={{ value: ui.quality, onChange: (q) => ui.set({ quality: q }) }}
          hasCover={hasCover}
        />
      </div>
    </aside>
  );
}
