// "Messages": modelled on a reference clip of a lyric thread on a laptop in a dark room.
//
// What the reference does, frame by frame (and from its audio: 126 BPM, no hard cuts, one continuous hand-held shot):
// - it opens on a bright blue app window that shows off the look (big serif title, a pair of sample bubbles, a row of style
//   cards), tilted, drifting; the camera then whips down to the laptop;
// - the laptop screen is black with a violet light running round its edge (brightest along the bottom), a notch at the top; the
//   keyboard below is barely lit; the room is black;
// - each line is one chat bubble: grey on the left (received, often with a small place caption) or blue on the right (sent, with
//   "Delivered" under the latest); a received line now and then arrives as a map card (a green map strip over the text);
// - words arrive one by one with the voice, each smearing in from a blur; the bubble grows to fit; older bubbles scroll up and fade;
// - the camera drifts and sways the whole time, pushing in on the new bubble and easing back out.
// The creator's handle and the app's own brand are not copied; the window, bubbles and map card are drawn from scratch.

import { hashKey, seeded } from '../../variety';
import { mul, rotate, translate, type Affine } from '../gpu';
import { camera, clamp, easeInOut, easeOut, easeOutExpo, lerp, lineAt, noise1, smooth, textTex, type TextTex } from './common';
import { landTimes } from './posterPlan';
import { placeFor, threadKinds, wrapWords, type BubbleKind } from './messagesPlan';
import type { SceneFx, SceneHost } from './types';

const INTER = (w: number) => (px: number) => `${w} ${px}px "Inter Variable", system-ui, sans-serif`;
const SERIF = (px: number) => `400 ${px}px "DM Serif Display", serif`;

// the laptop screen, in sheet units
const SW = 1000;
const SH = 640;
const FONT = 25;
const LINE = 31;
const PADX = 17;
const PADY = 11;
const MAXW = 470;
const BLUE = '#2f6ff5';
const GREY = '#26252b';
const RIM = '#8d7bff';

const kindsCache = new WeakMap<object, BubbleKind[]>();
function kindsOf(h: SceneHost): BubbleKind[] {
  let k = kindsCache.get(h.tl);
  if (!k) kindsCache.set(h.tl, (k = threadKinds(`${h.tl.trackId}|${h.tl.seed}`, h.tl.scenes)));
  return k;
}

/** the index of the last line that has begun by `t` (it stays on the thread after it ends), or -1 */
function lastBegun(h: SceneHost, t: number): number {
  const sc = h.tl.scenes;
  let lo = 0;
  let hi = sc.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sc[mid]!.startMs - 30 <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

type Bubble = {
  i: number;
  kind: BubbleKind;
  words: { tt: TextTex; x: number; row: number; at: number }[];
  /** revealed size now */
  w: number;
  h: number;
  place: string | null;
  /** 0..1: how far the bubble has come in (it pushes the others up as it does) */
  grow: number;
  done: boolean;
};

function bubbleFor(h: SceneHost, i: number, t: number, kind: BubbleKind): Bubble | null {
  const sc = h.tl.scenes[i]!;
  const start = sc.startMs - 30;
  const next = h.tl.scenes[i + 1];
  const until = Math.min(next ? next.startMs - 30 : Infinity, sc.endMs + 900);
  const dur = Math.max(500, until - start);
  const age = t - start;
  const lands = landTimes(sc.words, start, dur);
  const color = kind === 'sent' ? '#ffffff' : '#f2f2f7';
  const tts = sc.words.map((w) => textTex(h, w.text, INTER(500), FONT, color, { hi: 2 }));
  const widths = tts.map((tt) => tt.textW * tt.k);
  const space = h.measure(INTER(500)(FONT * 2), ' ') / 2;
  const maxW = kind === 'map' ? 400 : MAXW;
  const shown = lands.filter((l) => age >= l).length;
  if (shown === 0) return null;
  const lay = wrapWords(widths.slice(0, shown), space, maxW);
  const prev = shown > 1 ? wrapWords(widths.slice(0, shown - 1), space, maxW) : null;
  const since = age - lands[shown - 1]!;
  const e = easeOut(clamp(since / 150));
  const wNow = Math.max(...lay.lineW);
  const wPrev = prev ? Math.max(...prev.lineW) : wNow * 0.6;
  const words = tts.slice(0, shown).map((tt, j) => ({ tt, x: lay.x[j]!, row: lay.line[j]!, at: lands[j]! }));
  const place = kind === 'sent' ? null : placeFor(`${h.tl.trackId}|${h.tl.seed}`, i);
  // a bubble is never narrower than its place caption (pin, gap, text)
  const placeW = place ? h.measure(INTER(500)(34), place) / 2 + 22 : 0;
  const rows = lay.lineW.length;
  const textH = rows * LINE;
  const hh = textH + PADY * 2 + (place ? 26 : 0) + (kind === 'map' ? 92 : 0);
  return {
    i,
    kind,
    words: words.map((w) => ({ ...w, at: w.at - age })),
    w: Math.max(kind === 'map' ? Math.max(wNow, 300) : lerp(wPrev, wNow, e), placeW) + PADX * 2,
    h: hh,
    place,
    grow: easeOutExpo(clamp(age / 260)),
    done: shown === sc.words.length && age > lands[shown - 1]! + 500,
  };
}

function pinTex(h: SceneHost) {
  return h.tex('msg|pin', 48, 48, (c) => {
    c.fillStyle = '#9a9aa2';
    c.beginPath();
    c.moveTo(24, 44);
    c.bezierCurveTo(10, 28, 8, 22, 8, 18);
    c.arc(24, 18, 16, Math.PI, 0);
    c.bezierCurveTo(40, 22, 38, 28, 24, 44);
    c.fill();
    c.fillStyle = '#26252b';
    c.beginPath();
    c.arc(24, 18, 6, 0, Math.PI * 2);
    c.fill();
  });
}

function mapTex(h: SceneHost, seed: number) {
  return h.tex(`msg|map|${seed % 7}`, 420, 100, (c) => {
    const r = seeded(seed);
    const g = c.createLinearGradient(0, 0, 420, 100);
    g.addColorStop(0, '#1d5e4e');
    g.addColorStop(1, '#2f8a6c');
    c.fillStyle = g;
    c.fillRect(0, 0, 420, 100);
    // blocks and roads
    c.fillStyle = 'rgba(255,255,255,0.05)';
    for (let i = 0; i < 14; i++) c.fillRect(r() * 420, r() * 100, 20 + r() * 50, 10 + r() * 30);
    c.strokeStyle = 'rgba(210,235,220,0.75)';
    c.lineCap = 'round';
    c.lineWidth = 5;
    c.beginPath();
    const y0 = 70 + r() * 25;
    c.moveTo(150 + r() * 40, 105);
    c.lineTo(300 + r() * 40, -5);
    c.stroke();
    c.lineWidth = 2;
    c.strokeStyle = 'rgba(210,235,220,0.35)';
    c.beginPath();
    c.moveTo(0, y0);
    c.lineTo(420, y0 - 30);
    c.stroke();
    c.fillStyle = 'rgba(255,255,255,0.85)';
    c.font = INTER(600)(13);
    c.fillText('Maps', 12, 20);
  });
}

function drawBubble(h: SceneHost, cam: Affine, b: Bubble, x: number, yBottom: number, alpha: number, latestSent: boolean) {
  const right = b.kind === 'sent';
  const left = right ? x - b.w : x;
  const top = yBottom - b.h;
  const s = lerp(0.86, 1, b.grow);
  // bubbles pop from their tail corner
  const ox = right ? left + b.w : left;
  const m: Affine = mul(cam, mul(translate(ox, yBottom), mul([s, 0, 0, s, 0, 0], translate(-ox, -yBottom))));
  const a = alpha * clamp(b.grow * 2);
  const box = (bx: number, by: number, bw: number, bh: number, color: string, rad: number, al = a) => h.shape({ kind: 0, m: mul(m, translate(bx + bw / 2, by + bh / 2)), w: bw, h: bh, color, alpha: al, radius: rad, soft: 0.7, camera: false });
  const fill = right ? BLUE : GREY;
  box(left, top, b.w, b.h, fill, 21);
  // the tail
  const tx = right ? left + b.w - 6 : left + 6;
  h.shape({ kind: 0, m: mul(m, mul(translate(tx, yBottom - 8), rotate(right ? -0.7 : 0.7))), w: 14, h: 18, color: fill, alpha: a, radius: 6, soft: 0.7, camera: false });
  let y = top + PADY;
  if (b.kind === 'map') {
    const mt = mapTex(h, hashKey(`${b.i}`));
    h.sprite({ tex: mt.tex, m: mul(m, translate(left + b.w / 2, top + 46)), w: b.w, h: 92, alpha: a, mode: 0, camera: false, round: 0 });
    y += 92;
  }
  for (const w of b.words) {
    // each new word smears in from a blur
    const e = easeOutExpo(clamp(-w.at / 170));
    const lod = (1 - e) * 2.2;
    const wx = left + PADX + w.x + (1 - e) * 8;
    const wy = y + w.row * LINE + LINE / 2;
    const tt = w.tt;
    const ww = tt.tex.w * tt.k;
    h.sprite({ tex: tt.tex, m: mul(m, translate(wx - tt.pad * tt.k + ww / 2, wy)), w: ww, h: tt.tex.h * tt.k, alpha: a * clamp(e * 1.6), lod, mode: 0, camera: false });
  }
  y += Math.max(1, ...b.words.map((w) => w.row + 1)) * LINE;
  if (b.place) {
    const pt = pinTex(h);
    h.sprite({ tex: pt.tex, m: mul(m, translate(left + PADX + 8, y + 12)), w: 15, h: 15, alpha: a * 0.9, mode: 0, camera: false });
    const tt = textTex(h, b.place, INTER(500), 17, '#9a9aa2', { hi: 2 });
    h.sprite({ tex: tt.tex, m: mul(m, translate(left + PADX + 22 - tt.pad * tt.k + (tt.tex.w * tt.k) / 2, y + 12)), w: tt.tex.w * tt.k, h: tt.tex.h * tt.k, alpha: a * 0.95, mode: 0, camera: false });
  }
  if (latestSent && b.done) {
    const dt = textTex(h, 'Delivered', INTER(500), 15, '#8e8e96', { hi: 2 });
    const ww = dt.tex.w * dt.k;
    h.sprite({ tex: dt.tex, m: mul(cam, translate(x - dt.textW * dt.k - 4 - dt.pad * dt.k + ww / 2, yBottom + 16)), w: ww, h: dt.tex.h * dt.k, alpha, mode: 0, camera: false });
  }
}

function drawTyping(h: SceneHost, cam: Affine, x: number, yBottom: number, t: number) {
  const w = 76;
  const hh = 44;
  h.shape({ kind: 0, m: mul(cam, translate(x + w / 2, yBottom - hh / 2)), w, h: hh, color: GREY, alpha: 1, radius: 21, soft: 0.7, camera: false });
  for (let i = 0; i < 3; i++) {
    const p = 0.5 + 0.5 * Math.sin(t / 180 - i * 0.9);
    h.shape({ kind: 0, m: mul(cam, translate(x + 22 + i * 16, yBottom - hh / 2)), w: 10, h: 10, color: '#8e8e96', alpha: 0.45 + p * 0.55, radius: 5, soft: 0.6, camera: false });
  }
}

/** the laptop: black screen, violet rim light, notch, the keyboard below barely lit */
function drawLaptop(h: SceneHost, cam: Affine) {
  const R = (x: number, y: number, w: number, hh: number, color: string, a: number, rad = 0, soft = 0.6) => h.shape({ kind: 0, m: mul(cam, translate(x + w / 2, y + hh / 2)), w, h: hh, color, alpha: a, radius: rad, soft, camera: false });
  // keyboard
  const kw = 58;
  for (let row = 0; row < 5; row++)
    for (let col = 0; col < 15; col++) {
      const x = 40 + col * (kw + 8) + row * 9;
      const y = SH + 70 + row * (kw * 0.72 + 8);
      R(x, y, kw, kw * 0.72, '#0b0a12', 1, 6);
      R(x + 3, y + 2, kw - 6, 3, '#2a2640', 0.55 * (1 - row * 0.15), 2);
    }
  // the glow the rim throws, then the screen, then the rim itself
  h.additive(true);
  R(-30, -30, SW + 60, SH + 60, '#4b2fd0', 0.22, 40, 40);
  R(-10, SH - 20, SW + 20, 50, '#6a4cff', 0.35, 20, 22);
  h.additive(false);
  R(0, 0, SW, SH, '#030207', 1, 16);
  h.additive(true);
  const line = (x: number, y: number, w: number, hh: number, a: number) => {
    R(x, y, w, hh, RIM, a, 2, 1);
    R(x - 6, y - 6, w + 12, hh + 12, '#6a4cff', a * 0.35, 6, 8);
  };
  const notchW = 150;
  line(0, 0, SW / 2 - notchW / 2, 3, 0.75);
  line(SW / 2 + notchW / 2, 0, SW / 2 - notchW / 2, 3, 0.75);
  line(SW / 2 - notchW / 2, 0, 3, 24, 0.6);
  line(SW / 2 + notchW / 2 - 3, 0, 3, 24, 0.6);
  line(SW / 2 - notchW / 2, 22, notchW, 3, 0.6);
  line(0, 0, 3, SH, 0.7);
  line(SW - 3, 0, 3, SH, 0.7);
  line(0, SH - 4, SW, 5, 1);
  h.additive(false);
}

/** the opening: a bright app window that shows the look, tilted and drifting */
function drawIntro(h: SceneHost, t: number, firstMs: number, fx: SceneFx) {
  const { W, H, tl } = h;
  h.clear('#020104');
  const [title = 'Untitled', artist = ''] = (tl.label ?? '').split(' • ');
  const left = firstMs - t;
  const intro = clamp(t / 2400);
  const out = 1 - smooth(0, 450, left);
  const k = Math.min(W / SW, H / SH);
  const cam = camera(W, H, {
    fx: SW / 2 + lerp(120, 0, easeOut(intro)),
    fy: SH / 2 + out * 260,
    zoom: k * lerp(0.95, 1.08, easeOut(intro)) * lerp(1, 1.6, out),
    rot: lerp(-9, -4, easeInOut(intro)) + (h.reduced ? 0 : noise1(t / 1400, 5) * 1.2) - out * 8,
    skew: 0.08,
  });
  const R = (x: number, y: number, w: number, hh: number, color: string, a = 1, rad = 0) => h.shape({ kind: 0, m: mul(cam, translate(x + w / 2, y + hh / 2)), w, h: hh, color, alpha: a, radius: rad, soft: 0.7, camera: false });
  const win = h.tex('msg|introwin', 500, 320, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 320);
    g.addColorStop(0, '#081443');
    g.addColorStop(0.42, '#2a5cf0');
    g.addColorStop(0.75, '#0d1d5c');
    g.addColorStop(1, '#03040c');
    c.fillStyle = g;
    c.fillRect(0, 0, 500, 320);
    const r2 = c.createRadialGradient(330, 110, 10, 330, 110, 260);
    r2.addColorStop(0, 'rgba(120,170,255,0.55)');
    r2.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = r2;
    c.fillRect(0, 0, 500, 320);
  });
  h.sprite({ tex: win.tex, m: mul(cam, translate(SW / 2, SH / 2)), w: SW, h: SH, alpha: 1, mode: 0, camera: false, round: 18 });
  // window chrome: traffic lights, the tab pills
  ['#ff5f57', '#febc2e', '#28c840'].forEach((c, i) => R(22 + i * 20, 18, 12, 12, c, 1, 6));
  R(SW / 2 - 130, 22, 260, 30, '#ffffff', 0.14, 15);
  ['Size', 'Font', 'Screen', 'Style'].forEach((s, i) => {
    const tt = textTex(h, s, INTER(600), 13, '#e8ecff', { hi: 2 });
    h.sprite({ tex: tt.tex, m: mul(cam, translate(SW / 2 - 96 + i * 64, 37)), w: tt.tex.w * tt.k, h: tt.tex.h * tt.k, alpha: 0.9, mode: 0, camera: false });
  });
  // two sample bubbles with the song's first words
  const first = tl.scenes[0]?.words.map((w) => w.text).join(' ') ?? '';
  const sample = first.length > 34 ? `${first.slice(0, 32)}…` : first;
  if (sample) {
    const tt = textTex(h, sample, INTER(500), 17, '#ffffff', { hi: 2 });
    const bw = tt.textW * tt.k + 28;
    R(SW / 2 - 60, 96, bw, 36, BLUE, 0.95, 18);
    h.sprite({ tex: tt.tex, m: mul(cam, translate(SW / 2 - 60 + 14 - tt.pad * tt.k + (tt.tex.w * tt.k) / 2, 114)), w: tt.tex.w * tt.k, h: tt.tex.h * tt.k, alpha: 1, mode: 0, camera: false });
    R(SW / 2 - 60, 140, bw * 0.55, 30, BLUE, 0.6, 15);
  }
  const tt = textTex(h, title, SERIF, 46, '#ffffff', { hi: 2 });
  h.sprite({ tex: tt.tex, m: mul(cam, translate(56 - tt.pad * tt.k + (tt.tex.w * tt.k) / 2, 300)), w: tt.tex.w * tt.k, h: tt.tex.h * tt.k, alpha: 1, mode: 0, camera: false });
  if (artist) {
    const at = textTex(h, artist, INTER(500), 16, '#c9d4ff', { hi: 2 });
    h.sprite({ tex: at.tex, m: mul(cam, translate(58 - at.pad * at.k + (at.tex.w * at.k) / 2, 336)), w: at.tex.w * at.k, h: at.tex.h * at.k, alpha: 0.9, mode: 0, camera: false });
  }
  R(56, 362, 74, 28, '#ffffff', 0.85, 14);
  R(140, 362, 28, 28, '#ffffff', 0.85, 14);
  for (let i = 0; i < 12; i++) R(SW / 2 - 66 + i * 12, 410, 5, 5, '#ffffff', i === 8 ? 0.95 : 0.35, 3);
  // style cards in the song's colours
  const pal = tl.palette;
  for (let i = 0; i < 4; i++) {
    const c0 = pal[i % pal.length] ?? '#555';
    const c1 = pal[(i + 1) % pal.length] ?? '#222';
    const card = h.tex(`msg|card|${c0}|${c1}`, 200, 92, (c) => {
      const g = c.createLinearGradient(0, 0, 200, 92);
      g.addColorStop(0, c0);
      g.addColorStop(1, c1);
      c.fillStyle = g;
      c.fillRect(0, 0, 200, 92);
    });
    h.sprite({ tex: card.tex, m: mul(cam, translate(56 + i * 222 + 100, 520)), w: 200, h: 92, alpha: 0.95, mode: 0, camera: false, round: 10 });
  }
  const sel = textTex(h, 'All styles', INTER(600), 15, '#ffffff', { hi: 2 });
  h.sprite({ tex: sel.tex, m: mul(cam, translate(56 - sel.pad * sel.k + (sel.tex.w * sel.k) / 2, 452)), w: sel.tex.w * sel.k, h: sel.tex.h * sel.k, alpha: 0.9, mode: 0, camera: false });
  h.additive(true);
  R(-10, SH - 6, SW + 20, 8, RIM, 0.8, 4);
  h.additive(false);
  fx.mblur = [0, (h.reduced ? 0 : 1) * out * 0.06];
  fx.vignette = 0.65;
  fx.bloom = 0.8;
}

export function drawMessagesScene(h: SceneHost): SceneFx {
  const { W, H, tl, frame } = h;
  const t = frame.tMs;
  const fx: SceneFx = { grain: 0.06, grainCell: 1.2, vignette: 0.7, bloom: 1.1, aber: 0.15, exposure: 1, mblur: [0, 0] };
  const firstMs = (tl.scenes[0]?.startMs ?? Infinity) - 30;
  if (t < firstMs) {
    drawIntro(h, t, firstMs, fx);
    return fx;
  }
  h.clear('#020104');
  const kinds = kindsOf(h);
  const cur = lastBegun(h, t);
  const line = lineAt(tl, t);
  // bubbles: the newest few lines, newest at the bottom
  const bubbles: Bubble[] = [];
  for (let i = cur; i >= 0 && i > cur - 7; i--) {
    const b = bubbleFor(h, i, t, kinds[i]!);
    if (b) bubbles.push(b);
  }
  // the camera: per line a framing (close on the new bubble, or wide on the whole screen), eased from the last one
  const framing = (i: number) => {
    const r = seeded(hashKey(`${tl.trackId}|${tl.seed}|msgcam|${i}`));
    return { close: r() < 0.62, rot: -3 - r() * 5, dx: (r() - 0.5) * 120, skew: 0.04 + r() * 0.08 };
  };
  const startOf = (i: number) => (i >= 0 ? tl.scenes[i]!.startMs - 30 : 0);
  const a = framing(Math.max(0, cur - 1));
  const b = framing(Math.max(0, cur));
  const blend = h.reduced ? 1 : easeInOut(clamp((t - startOf(cur)) / 700));
  // a tall screen is narrow: frame the screen a little tighter so the bubbles stay readable
  const baseK = H > W ? W / (SW * 0.9) : Math.min(W / (SW * 1.08), H / (SH * 1.25));
  const zoomOf = (f: ReturnType<typeof framing>) => baseK * (f.close ? 1.4 : 1.02);
  const anchorY = SH * 0.74;
  const newest = bubbles[0];
  const focusY = (f: ReturnType<typeof framing>) => (f.close ? anchorY - (newest ? newest.h / 2 : 30) : SH * 0.62);
  const focusX = (f: ReturnType<typeof framing>) => (f.close ? (newest && newest.kind === 'sent' ? SW * 0.62 : SW * 0.38) + f.dx * 0.3 : SW / 2 + f.dx * 0.2);
  const wob = h.reduced ? 0 : 1;
  const cam = camera(W, H, {
    fx: lerp(focusX(a), focusX(b), blend) + noise1(t / 1800, 1) * 14 * wob,
    fy: lerp(focusY(a), focusY(b), blend) + noise1(t / 1600, 2) * 10 * wob,
    zoom: lerp(zoomOf(a), zoomOf(b), blend) * (1 + 0.025 * Math.sin(t / 2300) * wob),
    rot: lerp(a.rot, b.rot, blend) + noise1(t / 2100, 3) * 1.3 * wob,
    skew: lerp(a.skew, b.skew, blend),
  });
  // a little smear while the camera moves to the new framing
  fx.mblur = [0, (1 - blend) * blend * 4 * 0.012 * wob];
  // the room's faint violet spill
  h.additive(true);
  h.pool(W * 0.5, H * 0.95, Math.max(W, H) * 0.5, '#3a1fb0', 0.12);
  h.additive(false);
  drawLaptop(h, cam);
  // the thread
  let y = anchorY;
  let latestSentDone = false;
  const next = tl.scenes[cur + 1];
  const typing = next && (kinds[cur + 1] === 'received' || kinds[cur + 1] === 'map') && t > next.startMs - 900 && t < next.startMs - 30 && (!line || line.i !== cur || t > tl.scenes[cur]!.endMs);
  if (typing) {
    drawTyping(h, cam, 70, y, t);
    y -= 44 + 14;
  }
  bubbles.forEach((bb, n) => {
    const right = bb.kind === 'sent';
    const x = right ? SW - 64 : 64;
    const alpha = clamp((y - bb.h - 40) / 90 + 1);
    if (alpha <= 0.01) return;
    const latestSent = right && !latestSentDone;
    if (right) latestSentDone = true;
    drawBubble(h, cam, bb, x, y, alpha, latestSent);
    const prev = bubbles[n + 1];
    const gap = prev && (prev.kind === 'sent') !== right ? 22 : 8;
    y -= (bb.h + gap + (latestSent && bb.done ? 18 : 0)) * (n === 0 ? bb.grow : 1);
  });
  // the song, small in the corner, as in the reference
  const [title = '', artist = ''] = (tl.label ?? '').split(' • ');
  if (title) {
    const ct = textTex(h, artist ? `${artist} · ${title}` : title, INTER(500), Math.max(12, Math.min(W, H) * 0.022), '#ffffff', { hi: 2 });
    const ww = ct.tex.w * ct.k;
    h.sprite({ tex: ct.tex, m: translate(W - Math.min(W, H) * 0.05 - ct.textW * ct.k - ct.pad * ct.k + ww / 2, H * 0.06), w: ww, h: ct.tex.h * ct.k, alpha: 0.75, mode: 0, camera: false });
  }
  return fx;
}
