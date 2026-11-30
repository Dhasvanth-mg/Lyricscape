// "Grunge posters": modelled on three edits of one lyric-video template (giant distressed type over warm grainy grounds).
//
// What the reference does, measured frame by frame (10 fps) and against its audio (80 BPM, cuts on vocal onsets, not on beats):
// - it opens on a music app's track list flying past in 3D, the song's row highlighted, then whips into the type;
// - every word slams in on its own syllable: from about 1.6x with a heavy blur to rest in roughly a quarter of a second;
// - two to four words pile into one poster, each row in its own face: rough white or orange brush capitals, white on a torn pink
//   block, tall italic scratched capitals on a dark wine ground; fat orange capitals with a dark outline and extrusion, sketchy
//   outline capitals, ransom-note letters on cream paper; a long run of words as a rust-red marquee echoing above and below; the
//   last words before a pause thin and glowing over an orange lens flare;
// - little hand-drawn extras: a heart, a looping arrow, a sticky note with an outlined box, a scribble;
// - the camera holds with a slow push or slide and a hand-held wobble, and whips (motion blur) to the next poster;
// - an illustration sits in the middle, over a yellow paint splash, with the words running behind it; warm light leaks, grain.
// The creators' characters, handles and the app's brand are not copied: the illustration comes from our own art library, and the
// track list is drawn from scratch with the song's own title and artist and blank rows for the rest.

import { pickArt, drawArt } from '../../art/library';
import { hashKey, seeded } from '../../variety';
import { mul, rotate, scale, translate, type Affine } from '../gpu';
import { camera, clamp, easeOut, easeOutExpo, hash01, lerp, lineAt, noise1, smooth, textTex } from './common';
import { GROUND_OF, INKS, landTimes, posterPlan, type Doodle, type Ground, type Poster, type Treatment } from './posterPlan';
import type { SceneFx, SceneHost } from './types';

const ANTON = (px: number) => `400 ${px}px "Anton", Impact, sans-serif`;
const BEBAS = (px: number) => `400 ${px}px "Bebas Neue", "Anton", sans-serif`;
const ARCHIVO = (px: number) => `800 ${px}px "Archivo Variable", "Anton", sans-serif`;
const SERIF = (px: number) => `400 ${px}px "DM Serif Display", serif`;
const THIN = (px: number) => `300 ${px}px "Inter Variable", sans-serif`;
const INTER = (w: number) => (px: number) => `${w} ${px}px "Inter Variable", sans-serif`;

const FACE: Record<Treatment, (px: number) => string> = { brush: ANTON, cutout: ANTON, ransom: ANTON, block3d: ANTON, hollow: ARCHIVO, stretch: BEBAS, echo: BEBAS, thin: THIN };
/** the size words are painted at; they are drawn scaled from it */
const P = 150;

const plans = new WeakMap<object, Map<number, Poster[]>>();
function plansFor(h: SceneHost, i: number): Poster[] {
  const { tl } = h;
  let m = plans.get(tl);
  if (!m) plans.set(tl, (m = new Map()));
  let p = m.get(i);
  if (!p) {
    const sc = tl.scenes[i]!;
    const next = tl.scenes[i + 1];
    const beforePause = !next || next.startMs - sc.endMs > 2200;
    p = posterPlan(`${tl.trackId}|${tl.seed}`, i, sc.words.map((w) => w.text), { beforePause, reduced: h.reduced });
    m.set(i, p);
  }
  return p;
}

/** capitals, without the commas and quotes a poster would not print (a full stop, ! and ? stay) */
const upper = (s: string) => s.toLocaleUpperCase().replace(/^["“‘(]+|[,;:"”’)]+$/gu, '');

// ---- painting (once per word and look, cached as textures) -------------------------------------------------------------------------

/** dry-brush streaks and speckles knocked out of what is painted, so flat type looks printed and worn */
function distress(c: CanvasRenderingContext2D, w: number, hh: number, seed: number, amt: number, vertical = false) {
  const r = seeded(seed);
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.strokeStyle = '#000';
  c.lineCap = 'round';
  const n = Math.round((w / 6) * amt);
  for (let i = 0; i < n; i++) {
    const x = r() * w;
    const y = r() * hh;
    const L = (vertical ? hh : w) * (0.05 + r() * 0.25);
    c.globalAlpha = 0.35 + r() * 0.6;
    c.lineWidth = 0.6 + r() * 2.2;
    c.beginPath();
    if (vertical) {
      c.moveTo(x, y);
      c.lineTo(x + L * 0.18, y + L);
    } else {
      c.moveTo(x, y);
      c.lineTo(x + L, y + (r() - 0.5) * 3);
    }
    c.stroke();
  }
  for (let i = 0; i < n * 1.4; i++) {
    c.globalAlpha = 0.5 + r() * 0.5;
    c.beginPath();
    c.arc(r() * w, r() * hh, 0.5 + r() * 2.2, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

/** a torn-edged polygon around a rectangle */
function tornRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, hh: number, seed: number) {
  const r = seeded(seed);
  c.beginPath();
  const step = 9;
  c.moveTo(x, y + r() * 5);
  for (let px = x; px <= x + w; px += step) c.lineTo(px, y + r() * 7);
  for (let py = y; py <= y + hh; py += step) c.lineTo(x + w - r() * 7, py);
  for (let px = x + w; px >= x; px -= step) c.lineTo(px, y + hh - r() * 7);
  for (let py = y + hh; py >= y; py -= step) c.lineTo(x + r() * 7, py);
  c.closePath();
}

type WordTex = { tex: ReturnType<SceneHost['tex']>['tex']; w: number; h: number; /** the word's own width (no padding) at P */ tw: number };

const RANSOM_BOX = ['#1b0d0a', '#c8321e', '#f1e2c8', '#ffffff', '#ff6a1a', '#2b2b2b'];
const RANSOM_FACES = [ANTON, SERIF, BEBAS, ARCHIVO];

function wordTex(h: SceneHost, text: string, treat: Treatment, ink: string): WordTex {
  const T = upper(text);
  const seed = hashKey(`${T}|${treat}`);
  const font = FACE[treat](P);
  if (treat === 'ransom') {
    // every letter in its own box: measure each in its own face
    const r = seeded(seed);
    const letters = [...T].map((ch) => {
      const f = RANSOM_FACES[Math.floor(r() * RANSOM_FACES.length)]!;
      const box = RANSOM_BOX[Math.floor(r() * RANSOM_BOX.length)]!;
      const sz = 0.82 + r() * 0.3;
      return { ch, f, box, sz, rot: (r() - 0.5) * 0.16, w: h.measure(f(P * sz), ch) };
    });
    const tw = letters.reduce((a, l) => a + l.w + P * 0.2, 0);
    const pad = P * 0.3;
    const W = Math.ceil(tw + pad * 2);
    const H = Math.ceil(P * 1.6);
    const t = h.tex(`pst|ransom|${T}`, W, H, (c) => {
      let x = pad;
      for (const l of letters) {
        const bw = l.w + P * 0.16;
        c.save();
        c.translate(x + bw / 2, H / 2);
        c.rotate(l.rot);
        c.fillStyle = l.box;
        tornRect(c, -bw / 2, -P * 0.58 * l.sz, bw, P * 1.12 * l.sz, seed + x);
        c.fill();
        const dark = l.box === '#1b0d0a' || l.box === '#2b2b2b' || l.box === '#c8321e';
        c.fillStyle = l.box === '#c8321e' ? '#f1e2c8' : dark ? '#ffffff' : l.box === '#ff6a1a' ? '#1b0d0a' : '#c8321e';
        c.font = l.f(P * l.sz);
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(l.ch, 0, P * 0.04);
        c.restore();
        x += l.w + P * 0.2;
      }
      distress(c, W, H, seed, 0.5);
    });
    return { tex: t.tex, w: W, h: H, tw };
  }
  const tw = h.measure(font, T);
  const pad = Math.ceil(P * (treat === 'block3d' ? 0.4 : treat === 'cutout' ? 0.35 : treat === 'thin' ? 0.5 : 0.25));
  const W = Math.ceil(tw + pad * 2);
  const H = Math.ceil(P * 1.55 + (treat === 'block3d' ? P * 0.12 : 0));
  const key = `pst|${treat}|${ink}|${T}`;
  const t = h.tex(key, Math.min(4096, W), H, (c) => {
    c.font = font;
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    c.lineJoin = 'round';
    const y = H / 2 + P * 0.04;
    switch (treat) {
      case 'brush':
      case 'stretch': {
        c.fillStyle = ink;
        // a second, slightly offset pass roughens the edges like a dry brush
        c.globalAlpha = 0.55;
        c.fillText(T, pad + 2.5, y - 1.5);
        c.globalAlpha = 1;
        c.fillText(T, pad, y);
        distress(c, W, H, seed, treat === 'stretch' ? 1.3 : 1, treat === 'stretch');
        break;
      }
      case 'cutout': {
        c.fillStyle = INKS.pink;
        tornRect(c, pad * 0.45, H / 2 - P * 0.56, tw + pad * 1.1, P * 1.12, seed);
        c.fill();
        distress(c, W, H, seed + 1, 0.35);
        c.fillStyle = ink;
        c.fillText(T, pad, y);
        distress(c, W, H, seed + 2, 0.4);
        break;
      }
      case 'block3d': {
        const depth = Math.round(P * 0.07);
        c.fillStyle = INKS.brown;
        for (let i = depth; i >= 1; i--) c.fillText(T, pad + i, y + i);
        c.strokeStyle = INKS.brown;
        c.lineWidth = P * 0.075;
        c.strokeText(T, pad, y);
        c.fillStyle = ink;
        c.fillText(T, pad, y);
        // a lighter top half, as if lit from above
        c.save();
        c.globalCompositeOperation = 'source-atop';
        const g = c.createLinearGradient(0, y - P * 0.5, 0, y + P * 0.5);
        g.addColorStop(0, 'rgba(255,220,150,0.35)');
        g.addColorStop(0.5, 'rgba(255,220,150,0)');
        c.fillStyle = g;
        c.fillRect(0, 0, W, H);
        c.restore();
        distress(c, W, H, seed, 0.6);
        break;
      }
      case 'hollow': {
        c.strokeStyle = ink;
        c.lineWidth = P * 0.028;
        c.globalAlpha = 0.9;
        c.strokeText(T, pad, y);
        c.globalAlpha = 0.6;
        c.lineWidth = P * 0.016;
        c.strokeText(T, pad + P * 0.025, y - P * 0.018);
        c.globalAlpha = 1;
        distress(c, W, H, seed, 0.25);
        break;
      }
      case 'echo': {
        c.fillStyle = ink;
        c.fillText(T, pad, y);
        break;
      }
      case 'thin': {
        c.shadowColor = 'rgba(255,190,120,0.9)';
        c.shadowBlur = P * 0.12;
        c.fillStyle = ink;
        c.fillText(T, pad, y);
        c.shadowBlur = 0;
        c.fillText(T, pad, y);
        break;
      }
      default:
        c.fillStyle = ink;
        c.fillText(T, pad, y);
    }
  });
  return { tex: t.tex, w: W, h: H, tw };
}

function doodleTex(h: SceneHost, kind: Doodle) {
  const S = 256;
  return h.tex(`pst|doodle|${kind}`, S, S, (c) => {
    const r = seeded(hashKey(kind));
    c.translate(S / 2, S / 2);
    c.lineJoin = 'round';
    c.lineCap = 'round';
    if (kind === 'heart') {
      const R = 88;
      const path = () => {
        c.beginPath();
        c.moveTo(0, R * 0.9);
        c.bezierCurveTo(-R * 1.4, R * 0.02, -R * 0.62, -R * 1.05, 0, -R * 0.38);
        c.bezierCurveTo(R * 0.62, -R * 1.05, R * 1.4, R * 0.02, 0, R * 0.9);
        c.closePath();
      };
      path();
      c.fillStyle = '#f7a9c4';
      c.fill();
      c.strokeStyle = '#ffffff';
      c.lineWidth = 9;
      c.stroke();
      c.rotate(0.06);
      path();
      c.lineWidth = 3;
      c.strokeStyle = 'rgba(255,255,255,0.7)';
      c.stroke();
    } else if (kind === 'arrow') {
      // a looping hand-drawn arrow
      c.strokeStyle = '#ffffff';
      c.lineWidth = 7;
      c.beginPath();
      c.moveTo(-90, -70);
      c.bezierCurveTo(-20, -110, 60, -60, 10, -10);
      c.bezierCurveTo(-30, 30, -60, -20, 0, -30);
      c.bezierCurveTo(60, -40, 70, 40, 40, 90);
      c.stroke();
      c.beginPath();
      c.moveTo(8, 62);
      c.lineTo(40, 92);
      c.lineTo(66, 58);
      c.stroke();
    } else if (kind === 'note') {
      c.save();
      c.rotate(-0.22);
      c.fillStyle = '#f5c842';
      c.fillRect(-100, -60, 70, 66);
      c.fillStyle = 'rgba(120,80,0,0.25)';
      c.fillRect(-100, 0, 70, 6);
      c.restore();
      c.strokeStyle = '#3b1409';
      c.lineWidth = 5;
      c.strokeRect(-20, -40, 120, 92);
      c.lineWidth = 2;
      c.strokeRect(-16, -36, 116, 88);
    } else {
      c.strokeStyle = '#ffffff';
      c.lineWidth = 6;
      c.beginPath();
      let x = -100;
      c.moveTo(x, 0);
      while (x < 100) {
        x += 14 + r() * 8;
        c.lineTo(x, (r() - 0.5) * 70);
      }
      c.stroke();
    }
  });
}

/** the grounds, painted small and stretched (they are soft anyway) */
function groundTex(h: SceneHost, g: Ground) {
  const Wt = 480;
  const Ht = 480;
  return h.tex(`pst|ground|${g}`, Wt, Ht, (c) => {
    const r = seeded(hashKey(g));
    const rad = (c0: string, c1: string, x = 0.5, y = 0.45) => {
      const gr = c.createRadialGradient(Wt * x, Ht * y, 10, Wt * 0.5, Ht * 0.5, Wt * 0.75);
      gr.addColorStop(0, c0);
      gr.addColorStop(1, c1);
      c.fillStyle = gr;
      c.fillRect(0, 0, Wt, Ht);
    };
    if (g === 'wine') rad('#5e161a', '#16050a', 0.42);
    else if (g === 'rust') {
      const gr = c.createLinearGradient(0, 0, 0, Ht);
      gr.addColorStop(0, '#5a1a0e');
      gr.addColorStop(0.5, '#8a3018');
      gr.addColorStop(1, '#3a0e07');
      c.fillStyle = gr;
      c.fillRect(0, 0, Wt, Ht);
    } else if (g === 'cream') rad('#fbf0e2', '#e7a77c', 0.55, 0.4);
    else {
      c.fillStyle = '#0e0504';
      c.fillRect(0, 0, Wt, Ht);
      const gr = c.createRadialGradient(Wt * 0.5, Ht * 0.5, 4, Wt * 0.5, Ht * 0.5, Wt * 0.55);
      gr.addColorStop(0, 'rgba(255,190,110,1)');
      gr.addColorStop(0.25, 'rgba(255,110,30,0.85)');
      gr.addColorStop(0.7, 'rgba(120,30,6,0.4)');
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      c.save();
      c.translate(Wt / 2, Ht / 2);
      c.scale(1.5, 0.55);
      c.translate(-Wt / 2, -Ht / 2);
      c.fillStyle = gr;
      c.fillRect(0, 0, Wt, Ht);
      c.restore();
    }
    // blotches and paper fibres
    for (let i = 0; i < 70; i++) {
      c.globalAlpha = 0.04 + r() * 0.06;
      c.fillStyle = g === 'cream' ? (r() < 0.5 ? '#c98a5e' : '#ffffff') : r() < 0.5 ? '#000000' : '#c0502a';
      c.beginPath();
      c.ellipse(r() * Wt, r() * Ht, 10 + r() * 60, 6 + r() * 40, r() * 3, 0, Math.PI * 2);
      c.fill();
    }
    c.globalAlpha = 1;
  });
}

/** the illustration in the middle: an art-library drawing over a yellow paint splash */
function stickerTex(h: SceneHost, artId: string, fill: string, accent: string) {
  const S = 512;
  return h.tex(`pst|sticker|${artId}|${fill}`, S, S, (c) => {
    const r = seeded(hashKey(artId));
    c.translate(S / 2, S / 2);
    c.fillStyle = '#f2c230';
    c.beginPath();
    for (let i = 0; i <= 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const k = 0.78 + 0.16 * Math.sin(a * 3 + 1.3) + 0.1 * Math.sin(a * 7 + r() * 0.3) + r() * 0.06;
      const x = Math.cos(a) * 225 * k;
      const y = Math.sin(a) * 212 * k;
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    c.closePath();
    c.globalAlpha = 0.92;
    c.fill();
    // splatters
    for (let i = 0; i < 26; i++) {
      const a = r() * Math.PI * 2;
      const d = 205 + r() * 45;
      c.beginPath();
      c.arc(Math.cos(a) * d, Math.sin(a) * d, 2 + r() * 9, 0, Math.PI * 2);
      c.fill();
    }
    c.globalAlpha = 1;
    drawArt(c, artId, 200, { fill, stroke: '#1d0b07', lineWidth: 8, accent });
  });
}

// ---- the intro: a track list flying past ---------------------------------------------------------------------------------------------

function drawIntro(h: SceneHost, t: number, firstMs: number, fx: SceneFx) {
  const { W, H, tl } = h;
  h.clear('#050505');
  const [title = 'Untitled', artist = ''] = (tl.label ?? '').split(' • ');
  const left = firstMs - t;
  const k = Math.min(W, H * 1.4) / 1280;
  // panel in sheet units
  const PW = 900;
  const rowH = 96;
  const PH = rowH * 5 + 60;
  const intro = clamp(t / 1600);
  const out = 1 - smooth(0, 320, left);
  const cam = camera(W, H, {
    fx: PW * 0.42 + lerp(260, 0, easeOutExpo(intro)),
    fy: PH * 0.42 + lerp(-140, 0, easeOutExpo(intro)),
    zoom: k * lerp(0.75, 1.25, easeOut(intro)) * (1 + out * 0.8) * lerp(1, 1.06, clamp(t / 12000)),
    rot: lerp(-14, -7, easeOut(intro)) + (h.reduced ? 0 : noise1(t / 1300, 4) * 1.2),
    skew: 0.12,
    tx: -out * W * 0.7,
  });
  const R = (x: number, y: number, w: number, hh: number, color: string, a = 1, rad = 0) => h.shape({ kind: 0, m: mul(cam, translate(x + w / 2, y + hh / 2)), w, h: hh, color, alpha: a, radius: rad, soft: 0.6, camera: false });
  R(0, 0, PW, PH, '#101010', 1, 18);
  const head = textTex(h, '#        Title', INTER(500), 22, '#9a9a9a');
  h.sprite({ tex: head.tex, m: mul(cam, translate(40 + (head.tex.w * head.k) / 2 - head.pad * head.k, 34)), w: head.tex.w * head.k, h: head.tex.h * head.k, alpha: 1, mode: 0, camera: false });
  const pal = tl.palette;
  for (let i = 0; i < 5; i++) {
    const y = 60 + i * rowH;
    const on = i === 1;
    if (on) R(16, y + 6, PW - 32, rowH - 12, '#2a2a2a', 1, 8);
    const cx = 110;
    // cover thumbnails: the song's own colours for its row, darker greys for the blank rows
    R(cx, y + 16, 64, 64, on ? (pal[0] ?? '#888') : ['#3a3a3a', '#444', '#333', '#3d3d3d', '#363636'][i]!, 1, 4);
    if (on) R(cx + 32, y + 16, 32, 64, pal[1] ?? '#666', 0.85, 4);
    if (on) {
      const tt = textTex(h, title, INTER(700), 34, '#ffffff');
      const at = textTex(h, artist, INTER(500), 26, '#b3b3b3');
      h.sprite({ tex: tt.tex, m: mul(cam, translate(200 + (tt.tex.w * tt.k) / 2 - tt.pad * tt.k, y + 34)), w: tt.tex.w * tt.k, h: tt.tex.h * tt.k, alpha: 1, mode: 0, camera: false });
      h.sprite({ tex: at.tex, m: mul(cam, translate(200 + (at.tex.w * at.k) / 2 - at.pad * at.k, y + 66)), w: at.tex.w * at.k, h: at.tex.h * at.k, alpha: 1, mode: 0, camera: false });
      // play triangle
      const tri = h.tex('pst|play', 64, 64, (c) => {
        c.fillStyle = '#fff';
        c.beginPath();
        c.moveTo(18, 12);
        c.lineTo(52, 32);
        c.lineTo(18, 52);
        c.closePath();
        c.fill();
      });
      h.sprite({ tex: tri.tex, m: mul(cam, translate(56, y + 48)), w: 30, h: 30, alpha: 1, mode: 0, camera: false });
    } else {
      const n = textTex(h, String(i + 1), INTER(500), 28, '#8a8a8a');
      h.sprite({ tex: n.tex, m: mul(cam, translate(56, y + 48)), w: n.tex.w * n.k, h: n.tex.h * n.k, alpha: 1, mode: 0, camera: false });
      // blank rows: grey bars where another song's name would be
      R(200, y + 26, 180 + hash01(i * 7) * 160, 18, '#4a4a4a', 1, 9);
      R(200, y + 58, 110 + hash01(i * 3) * 90, 14, '#333333', 1, 7);
    }
  }
  fx.mblur = [(h.reduced ? 0 : 1) * ((1 - easeOut(intro)) * 0.04 + out * 0.07), 0];
  fx.vignette = 0.6;
  fx.grain = 0.08;
}

// ---- the scene -----------------------------------------------------------------------------------------------------------------------

export function drawPosterScene(h: SceneHost): SceneFx {
  const { W, H, tl, frame } = h;
  const t = frame.tMs;
  const fx: SceneFx = { grain: 0.13, grainCell: 1.5, chroma: 0.06, vignette: 0.55, aber: 0.35, bloom: 0.6, exposure: 1, mblur: [0, 0], zblur: 0 };
  const songKey = `${tl.trackId}|${tl.seed}`;
  const artId = pickArt(hashKey(`${songKey}|poster-art`));
  const pal = tl.palette;
  const sticker = stickerTex(h, artId, pal[0] ?? '#e0402a', pal[1] ?? '#2a6ae0');
  const portrait = H > W;
  const k = Math.min(W, H) / 720;
  const line = lineAt(tl, t);
  const firstMs = tl.scenes[0]?.startMs ?? Infinity;

  const drawSticker = (zoom: number, dx: number, alpha: number) => {
    const S = (portrait ? W * 0.92 : H * 1.08) * zoom;
    const bob = h.reduced ? 0 : Math.sin(t / 1700) * 6 * k;
    h.sprite({ tex: sticker.tex, m: translate(W * (portrait ? 0.5 : 0.56) + dx, H * (portrait ? 0.74 : 0.62) + bob), w: S, h: S, alpha, mode: 0, camera: false });
  };
  const leaks = (g: Ground) => {
    if (g === 'cream') return;
    h.additive(true);
    for (let i = 0; i < 2; i++) {
      const x = W * (0.15 + 0.7 * (0.5 + 0.5 * Math.sin(t / (5200 + i * 1900) + i * 2)));
      const y = H * (i ? 0.15 : 0.85);
      h.pool(x, y, Math.max(W, H) * 0.42, i ? '#ff7a2a' : '#ff3d1a', g === 'flare' ? 0.25 : 0.16);
    }
    h.additive(false);
  };

  if (!line) {
    if (t < firstMs) {
      drawIntro(h, t, firstMs, fx);
      return fx;
    }
    // a pause in the vocals: the flare ground and the illustration
    const g = groundTex(h, 'flare');
    h.sprite({ tex: g.tex, m: translate(W / 2, H / 2), w: W * 1.1, h: H * 1.1, alpha: 1, mode: 0, camera: false });
    leaks('flare');
    drawSticker(1, 0, 0.9);
    return fx;
  }

  const plan = plansFor(h, line.i);
  const lands = landTimes(line.words, line.startMs, line.dur);
  const age = line.age;
  // the poster on screen: the last one whose first word has landed
  let pi = 0;
  for (let i = 0; i < plan.length; i++) if (age >= lands[plan[i]!.words[0]!]! - 40) pi = i;
  const poster = plan[pi]!;
  const pStart = pi === 0 ? 0 : lands[poster.words[0]!]! - 40;
  const pEnd = pi + 1 < plan.length ? lands[plan[pi + 1]!.words[0]!]! - 40 : line.dur;
  const pAge = age - pStart;
  const pP = clamp(pAge / Math.max(1, pEnd - pStart));
  const ground = poster.ground;
  // whip in: the camera arrives fast from one side with a smear
  const whip = h.reduced ? 0 : 1 - easeOut(clamp(pAge / 190));
  const dir = poster.dir;
  const shakeX = h.reduced ? 0 : noise1(t / 700, 1) * 5 * k;
  const shakeY = h.reduced ? 0 : noise1(t / 650, 2) * 4 * k;
  const zoom = poster.push && !h.reduced ? lerp(1, 1.07, easeOut(pP)) : 1.02;
  const slide = poster.push || h.reduced ? 0 : -dir * W * 0.035 * pP;
  const cam: Affine = camera(W, H, { fx: W / 2, fy: H / 2, zoom, tx: dir * W * 0.55 * whip + slide + shakeX, ty: shakeY, rot: h.reduced ? 0 : noise1(t / 1500, 3) * 0.8 });

  const gt = groundTex(h, ground);
  h.sprite({ tex: gt.tex, m: mul(cam, translate(W / 2, H / 2)), w: W * 1.25, h: H * 1.25, alpha: 1, mode: 0, camera: false });
  leaks(ground);

  // ---- lay the rows out: fill the poster's width, stack them, overlap a little like the reference ----
  const words = line.words;
  const AW = W * (portrait ? 0.92 : 0.86);
  const AH = H * (portrait ? 0.58 : 0.8);
  // a tall screen is narrow: one word to a row, so each can be big
  const exploded = poster.rows.flatMap((row) => (row.treat === 'echo' || row.treat === 'thin' || row.words.length < 2 ? [row] : row.words.map((w) => ({ ...row, words: [w], fill: 0.94 }))));
  const srcRows = portrait && exploded.length <= 4 ? exploded : poster.rows;
  if (portrait) drawSticker(lerp(1, 1.03, pP), -dir * whip * W * 0.12, 0.9);
  const rows = srcRows.map((row) => {
    const ink = INKS[row.ink];
    const texs = row.words.map((wi) => wordTex(h, words[wi]!.text, row.treat, ink));
    const space = P * (row.treat === 'echo' || row.treat === 'thin' ? 0.28 : 0.18);
    const natural = texs.reduce((a, x) => a + x.tw, 0) + space * (texs.length - 1);
    let s = (row.fill * AW) / Math.max(1, natural);
    s = Math.min(s, (AH / srcRows.length) * (row.treat === 'thin' ? 0.55 : portrait ? 1.6 : 1.3) / (P * row.tall));
    return { row, texs, space, natural, s, hgt: P * s * row.tall * 0.86 };
  });
  const totalH = rows.reduce((a, r) => a + r.hgt, 0);
  let y = H * (portrait ? 0.36 : 0.5) - totalH / 2;
  let lastLand = 0;
  let doodleAt: { x: number; y: number; s: number } | null = null;
  for (const R of rows) {
    const { row, texs, space, natural, s } = R;
    const rowW = natural * s;
    const cy = y + R.hgt / 2;
    y += R.hgt;
    if (row.treat === 'echo') {
      // the marquee: the row scrolls, a faint copy above and below
      const scroll = h.reduced ? 0 : -(pAge / 1000) * W * 0.07 * dir;
      const x0 = W / 2 - rowW / 2 + scroll + W * 0.1 * dir;
      for (const [dy, a, lod] of [
        [-R.hgt * 0.95, 0.22, 1.6],
        [R.hgt * 0.95, 0.22, 1.6],
        [0, 1, 0],
      ] as const) {
        let x = x0;
        row.words.forEach((wi, j) => {
          const tx = texs[j]!;
          const wa = age - lands[wi]!;
          if (wa < -30) return;
          lastLand = Math.max(lastLand, lands[wi]!);
          const e = easeOutExpo(clamp((wa + 30) / 260));
          const sc = s * lerp(1.5, 1, e) * (h.reduced ? 1 : 1);
          const m = mul(cam, mul(translate(x + (tx.tw * s) / 2, cy + dy), scale(sc / s, (sc / s) * row.tall)));
          h.sprite({ tex: tx.tex, m, w: tx.w * s, h: tx.h * s, alpha: a * clamp((wa + 30) / 70), lod: lod + (1 - e) * 3, mode: 0, camera: false });
          x += (tx.tw + space) * s;
        });
      }
      continue;
    }
    let x = row.align < 0 ? (W - AW) / 2 : row.align > 0 ? W - (W - AW) / 2 - rowW : W / 2 - rowW / 2;
    const rot = (row.rot * Math.PI) / 180;
    row.words.forEach((wi, j) => {
      const tx = texs[j]!;
      const wa = age - lands[wi]!;
      const cx = x + (tx.tw * s) / 2;
      x += (tx.tw + space) * s;
      if (wa < -30) return;
      lastLand = Math.max(lastLand, lands[wi]!);
      // the slam: from about 1.6x, blurred, to rest in a quarter second
      const e = h.reduced ? 1 : easeOutExpo(clamp((wa + 30) / 250));
      const sc = lerp(1.6, 1, e);
      const off = (1 - e) * dir * W * 0.05;
      let m = mul(cam, translate(cx + off, cy));
      m = mul(m, rotate(rot));
      if (row.skew) m = mul(m, [1, 0, row.skew, 1, 0, 0]);
      m = mul(m, scale(sc, sc * row.tall));
      h.sprite({ tex: tx.tex, m, w: tx.w * s, h: tx.h * s, alpha: clamp((wa + 30) / 60), lod: (1 - e) * 3.5, mode: 0, camera: false });
      if (!doodleAt) doodleAt = { x: cx + (tx.tw * s) / 2, y: cy, s };
    });
  }
  // the newest word's landing kicks a zoom blur
  const sinceLand = age - lastLand;
  if (!h.reduced) fx.zblur = 0.05 * (1 - easeOut(clamp(sinceLand / 200)));
  // the doodle pops in with the poster's last word
  const lastWord = poster.words[poster.words.length - 1]!;
  if (poster.doodle && doodleAt && age >= lands[lastWord]!) {
    const d = doodleAt as { x: number; y: number; s: number };
    const e = easeOutExpo(clamp((age - lands[lastWord]!) / 260));
    const dt = doodleTex(h, poster.doodle);
    const S = P * d.s * 1.15 * lerp(0.4, 1, e);
    const dx = poster.doodle === 'note' ? -S * 0.2 : S * 0.45;
    h.sprite({ tex: dt.tex, m: mul(cam, mul(translate(d.x + dx, d.y - S * 0.15), rotate(poster.doodle === 'heart' ? 0.12 : -0.08))), w: S, h: S, alpha: e, mode: 0, camera: false });
  }
  // the illustration over the words, see-through as in the reference
  if (!portrait) drawSticker(lerp(1, 1.03, pP), -dir * whip * W * 0.12, ground === 'cream' ? 0.78 : 0.72);

  fx.mblur = [dir * 0.065 * whip, 0];
  if (ground === 'cream') {
    fx.vignette = 0.35;
    fx.bloom = 0.25;
    fx.grain = 0.1;
  }
  if (ground === 'flare') fx.bloom = 1;
  // a soft white flash when the whip lands on cream paper
  if (ground === 'cream' && pi > 0 && GROUND_OF[plan[pi - 1]!.rows[0]!.treat] !== 'cream') fx.flash = 0.25 * whip;
  return fx;
}
