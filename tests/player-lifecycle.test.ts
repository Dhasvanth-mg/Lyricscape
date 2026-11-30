import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  Reflect.deleteProperty(globalThis, '__lyricscapePlayer');
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('disposes the previous browser controller before a module reload installs its replacement', async () => {
  vi.stubGlobal('window', {});
  const dispose = vi.fn();
  vi.stubGlobal('__lyricscapePlayer', { dispose });
  const { player } = await import('@/lib/player/controller');
  expect(dispose).toHaveBeenCalledOnce();
  expect((globalThis as unknown as { __lyricscapePlayer: unknown }).__lyricscapePlayer).toBe(player);
});

it('cancels a paused but pending local player when Spotify takes over', async () => {
  vi.stubGlobal('window', { removeEventListener: vi.fn() });
  const { player } = await import('@/lib/player/controller');
  const pause = vi.fn().mockResolvedValue(undefined);
  Object.assign(player, { local: { audio: { paused: true }, pause, dispose: vi.fn() } });
  (player as unknown as { followExternal(track: unknown): void }).followExternal({ id: 'spotify:test', provider: 'spotify', title: 'Test', artists: ['Artist'], durationMs: 10000 });
  expect(pause).toHaveBeenCalledOnce();
  player.dispose();
});
