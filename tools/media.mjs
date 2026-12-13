// Films the store art from the real game: covers for CrazyGames and Poki, and the preview videos, frame by frame on a fake clock.
// CrazyGames: covers 1920x1080, 800x1200, 800x800; silent videos of 15-20 s in 1080p landscape and portrait (2:3), starting on the cover.
// Poki: a square thumbnail without text plus a moving square one.
// usage: npm run build && GPU=1 FFMPEG=/path/to/ffmpeg node tools/media.mjs [covers|landscape|portrait|square|all]
import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
import { launch, openPage, serve } from '../tests/harness.mjs';
const what = process.argv[2] || 'all', FPS = 60, OUT = 'media', RAW = 'media/raw', ff = process.env.FFMPEG || 'ffmpeg'; fs.mkdirSync(RAW, { recursive: true });
const SIZES = { landscape: { vp: [1280, 720], dpr: 1.5, cover: 'crazygames-cover-landscape-1920x1080' }, portrait: { vp: [432, 648], dpr: 2.5, cover: 'crazygames-cover-portrait-800x1200', cdpr: 800 / 432 }, square: { vp: [640, 640], dpr: 1.6875, cover: 'crazygames-cover-square-800x800', cdpr: 1.25 }, plain: { vp: [640, 640], dpr: 1.6875, cover: 'poki-thumbnail-1080x1080' } };
const srv = await serve(), url = `http://127.0.0.1:${srv.address().port}/`, b = await launch();

/** A page whose clock only moves when told to. */
async function studio([width, height], dpr) {
  const { page } = await openPage(b, url, { width, height }); await page.setViewport({ width, height, deviceScaleFactor: dpr }); await new Promise((r) => setTimeout(r, 900));
  await page.evaluate(() => {
    let V = performance.now(), id = 1e6, seed = 7; const raf = [], timers = new Map();
    performance.now = () => V; Math.random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
    window.requestAnimationFrame = (f) => { raf.push(f); return 0; }; window.setTimeout = (f, ms = 0, ...a) => { timers.set(++id, { f, at: V + ms, a }); return id; }; window.clearTimeout = (i) => timers.delete(i);
    const S = SLICR; S.stage.setTier(0); S.stage.maxPR = devicePixelRatio; S.stage.lockQuality = true; S.stage.resize(); for (const k of ['tut', 'tilt', 'ice', 'bomb', 'vine', 'bubble', 'hole', 'gem', 'magma', 'gear', 'gift', 'rocket']) S.save.seen[k] = 1; S.save.ach = new Proxy({}, { get: () => 1 });
    const css = document.createElement('style'); css.textContent = '.hint,.toast,.devbox,#toasts{display:none!important}'; document.head.append(css);
    window.step = (ms) => {
      V += ms; for (const [i, t] of [...timers]) if (t.at <= V) { timers.delete(i); t.f(...t.a); }
      for (const f of raf.splice(0)) f(V);
      for (const a of document.getAnimations()) { if (a.t0 === undefined) { a.t0 = V; a.pause(); } const end = a.effect.getComputedTiming().endTime, t = V - a.t0; if (t >= end) a.finish(); else a.currentTime = t; }
    };
    window.run = (s) => { for (let i = 0; i < s * 60; i++) step(1000 / 60); };
    /** world look, cube size, cells the piece fills (the gap), and what sits in every other square */
    window.setup = ({ world = 'classic', n = 4, h = 4, shape, gap, cell, active = 0, cfg = {}, start, yaw = 0.3 }) => {
      S.startClassic('beginner', false, { n, h, bombRate: 0, rescues: 0, dripEvery: 999, ...cfg }); S.worlds.set(world, true); S.stage.bgMix = 1; const g = S.run.g; g.grid.fill(null); S.run.dareAt = 999; S.run.best = 0;
      const hole = new Set(gap.map(String)); for (let y = 0; y < h; y++) for (const [x, z] of [...g.layer(y)]) if (!hole.has(String([x, y, z]))) { const c = cell(x, y, z); if (c) g.put(x, y, z, { ...c, hp: c.k === 'ice' ? 2 : 1 }); }
      const m = [0, 1, 2].map((k) => Math.min(...gap.map((c) => c[k]))); g.tray = [shape[1] || 'bend', shape[0], shape[2] || 'tee'].map((s) => g.makePiece(s)); const p = g.tray[1]; p.cells = start || gap.map((c) => c.map((v, k) => v - m[k])); p.color = shape[3] ?? 4; window.goal = { m, gap }; g.score = cfg.score || 0;
      S.view.setGame(g, { intro: false, active }); S.refresh(); S.stage.yaw = yaw; S.stage.tyaw = null; S.stage.vyaw = 0; run(2.6); document.querySelectorAll('.banner').forEach((q) => q.remove()); S.stage.auto = 0;
    };
    const ease = (u) => (u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2); let from, to;
    window.aim = () => { const r = document.querySelectorAll('.slot')[1].getBoundingClientRect(), { m, gap } = goal, e = [0, 1, 2].map((k) => Math.max(...gap.map((c) => c[k])) - m[k]), q = S.stage.project(...S.view.world(m[0] + e[0] / 2, S.view.active, m[2] + e[2] / 2)); from = [r.x + r.width / 2, r.y + r.height / 2]; to = [q.x, q.y]; };
    window.grab = () => { aim(); S.view.startDrag(1, ...from, false); };
    window.carry = (u) => { const k = ease(u), arc = Math.sin(u * Math.PI) * -26; S.view.moveDrag(from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k + arc); };
    window.let_go = () => { const { m, gap } = goal, s = S.view.drop(); if (!s || !s.some((q) => q.t === 'clear')) throw new Error(`the piece missed (${JSON.stringify(m)}, ${gap.length} cells, ${s ? 'no slice' : 'not placed'})`); S.refresh(); };
  });
  return page;
}

async function cover(kind) {
  const { vp, dpr, cdpr = dpr, cover: name } = SIZES[kind], page = await studio(vp, cdpr);
  await page.evaluate((kind) => {
    const S = SLICR, wide = kind === 'landscape', text = kind !== 'plain', tall = kind === 'portrait'; setup({ shape: ['dot'], gap: [[0, 3, 0]], cell: () => ({}), yaw: 0.62 });
    const g = S.run.g, hues = [0, 5, 2, 3, 1, 4], { view, stage, fx } = S; g.grid.fill(null); for (let y = 0; y < 4; y++) for (const [x, z] of [...g.layer(y)]) g.put(x, y, z, { c: hues[(x * 2 + z * 3 + y * 5 + ((x * z + y) % 3)) % 6] }); g.tray = [null, null, null]; view.setGame(g, { intro: false, active: 3 }); view.whole = view.wholeT = 1; stage.bloom.strength = 0.3;
    document.querySelector('.hud').style.visibility = 'hidden'; document.querySelector('#pops').style.display = 'none';
    view.layerAlpha = () => 1; view.elev = (y) => y + (y === 3 ? 0.95 : 0); // the top layer has just been sliced off
    const W = innerWidth, H = innerHeight, rect = wide ? { x: W * 0.40, y: H * 0.03, w: W * 0.60, h: H * 0.94 } : tall ? { x: -W * 0.02, y: H * 0.25, w: W * 1.04, h: H * 0.72 } : text ? { x: W * 0.02, y: H * 0.24, w: W * 0.96, h: H * 0.76 } : { x: -W * 0.04, y: -H * 0.02, w: W * 1.08, h: H * 1.04 };
    if (text) { const l = document.createElement('div'); l.innerHTML = '<h1 class="logo" aria-label="Slicr"><span>SLICR</span><span aria-hidden="true">SLICR</span></h1>'; const s = l.style; s.cssText = `position:fixed;z-index:20;${wide ? 'left:5%;top:50%;transform:translateY(-50%)' : `left:50%;top:${tall ? 6 : 5}%;transform:translateX(-50%)`}`; l.firstChild.style.fontSize = `${wide ? W * 0.125 : W * 0.235}px`; document.body.append(l); }
    stage.pitch = 0.62; const hold = () => { stage.rect = rect; stage.yaw = 0.62; stage.box = { ...stage.box, h: 5 }; view.af = 3; view.wholeT = 1; for (const e of view.ents.values()) if (e.y === 3) e.turn = 0.28; };
    for (let i = 0; i < 160; i++) { hold(); step(1000 / 60); }
    stage.shake = 0; const Y = 3.45, gold = { r: 1, g: 0.78, b: 0.3 }, blue = { r: 0.35, g: 0.8, b: 1 };
    for (let i = 0; i < 26; i++) { const a = i / 26 * 6.283; fx.shatter(Math.cos(a) * 2, Y, Math.sin(a) * 2, i % 2 ? gold : blue, { n: 2, speed: 3.2 }); fx.burst(Math.cos(a) * 1.9, Y, Math.sin(a) * 1.9, i % 2 ? gold : blue, { n: 5, speed: 3.4, size: 0.13 }); }
    fx.ring(0, Y, 0, 4.6, { r: 0.55, g: 0.85, b: 1 }, 1.1, 0.5); for (let i = 0; i < 15; i++) { hold(); step(1000 / 60); }
  }, kind);
  const f = `${OUT}/${name}.png`; await page.screenshot({ path: f }); await page.close(); console.log(f);
}

const full = (top, extra) => `(x, y, z) => { const q = (${extra || '() => null'})(x, y, z); if (q) return q; if (y <= ${top}) return { c: (x * 2 + z * 3 + y * 4) % 6 }; return y === ${top + 1} && (x + z) % 3 !== 1 ? { c: (x + z * 2 + y) % 6 } : null; }`;
const SCENES = [
  { shape: ['square', 'bend', 'ess', 1], gap: [[1, 0, 1], [2, 0, 1], [1, 0, 2], [2, 0, 2]], cell: full(0), after: 1.5 },
  { world: 'ocean', shape: ['tee', 'ell', 'duo', 5], gap: [[1, 0, 2], [2, 0, 2], [3, 0, 2], [2, 0, 3]], cell: full(0, '(x,y,z)=>y===1&&x===0?{k:"bubble",c:z}:null'), after: 1.5 },
  { shape: ['tri', 'zed', 'bend', 2], gap: [[3, 0, 3], [3, 1, 3], [3, 2, 3]], start: [[0, 0, 0], [0, 0, 1], [0, 0, 2]], tip: true, cell: full(2), after: 1.75 },
  { world: 'ember', n: 5, h: 5, shape: ['ell', 'square', 'tri', 4], gap: [[1, 1, 3], [2, 1, 3], [3, 1, 3], [1, 1, 4]], active: 1, cell: full(1, '(x,y,z)=>y===0&&(x+z)%4===1?"":y===1&&((x===0&&z===0)||(x===4&&z===1)||(x===2&&z===2))?{k:"bomb",c:1}:y===2&&x===z?{k:"magma",c:0}:null'), after: 1.6 },
  { world: 'glow', shape: ['ess', 'duo', 'quad', 3], gap: [[1, 0, 2], [2, 0, 2], [0, 0, 3], [1, 0, 3]], cell: full(0, '(x,y,z)=>y===0&&(x+z)%3===0?{c:x+z,gem:true}:y===0&&x===3&&z===1?{k:"spore",c:1}:null'), after: 1.5 },
  { world: 'storm', n: 5, h: 5, shape: ['tri', 'ell', 'square', 0], gap: [[1, 0, 4], [2, 0, 4], [3, 0, 4]], cell: full(0, '(x,y,z)=>y===0&&((x===0&&z===1)||(x===4&&z===1)||(x===2&&z===2)||(x===1&&z===3))?{k:"storm",c:1}:null'), after: 1.7 },
  { shape: ['brick', 'tee', 'ell', 0], gap: [[0, 0, 1], [1, 0, 1], [2, 0, 1], [0, 0, 2], [1, 0, 2], [2, 0, 2]], cell: '(x,y,z)=>y===0?{c:(x*2+z*3)%6}:null', after: 2.0 },
];
async function film(kind) {
  const { vp, dpr, cover: cov } = SIZES[kind], page = await studio(vp, dpr), dir = `${RAW}/${kind}`; fs.mkdirSync(dir, { recursive: true }); let n = 0, t0 = Date.now();
  const frames = async (sec, f) => { const N = Math.round(sec * FPS); for (let i = 1; i <= N; i++) { if (f) await page.evaluate(f, i / N); await page.evaluate((ms) => step(ms), 1000 / FPS); await page.screenshot({ path: `${dir}/${String(n++).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 96 }); } };
  for (const [i, s] of SCENES.entries()) {
    await page.evaluate((s) => setup({ ...s, cell: (0, eval)(s.cell) }), s); await frames(0.12); await page.evaluate(() => grab());
    if (s.tip) { await frames(0.4, (u) => carry(u * 0.55)); await page.evaluate(() => SLICR.view.rotateDrag('tip')); await frames(0.45, (u) => carry(0.55 + u * 0.45)); } else await frames(0.7, (u) => carry(u));
    await frames(0.06); await page.evaluate(() => let_go()); await frames(s.after); console.log(kind, 'scene', i + 1, 'done', ((Date.now() - t0) / 1000).toFixed(0) + 's');
  }
  const [W, H] = [Math.round(vp[0] * dpr), Math.round(vp[1] * dpr)], out = `${OUT}/${kind === 'square' ? 'poki-preview' : 'crazygames-preview-' + kind}-${W}x${H}.mp4`, first = `${OUT}/${kind === 'square' ? SIZES.plain.cover : cov}.png`;
  execFileSync(ff, ['-y', '-loglevel', 'error', '-loop', '1', '-framerate', String(FPS), '-t', '0.35', '-i', first, '-framerate', String(FPS), '-t', String(n / FPS), '-i', `${dir}/%05d.jpg`, '-filter_complex', `[0]scale=${W}:${H}:flags=lanczos:out_range=tv:out_color_matrix=bt709,setsar=1,format=yuv420p[a];[1]scale=${W}:${H}:in_range=pc:out_range=tv:out_color_matrix=bt709,setsar=1,format=yuv420p[b];[a][b]concat=n=2:v=1[v]`, '-map', '[v]', '-c:v', 'libx264', '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-preset', 'slow', '-crf', '18', '-maxrate', '18M', '-bufsize', '24M', '-movflags', '+faststart', '-an', out]);
  console.log(out, (fs.statSync(out).size / 1e6).toFixed(1) + ' MB', (0.35 + n / FPS).toFixed(1) + ' s'); await page.close();
}
/** Screenshots of real games: a bot plays a real level (or Classic) until a piece finishes a layer, and that moment is caught. */
const STILLS = [{ name: 'classic' }, { name: 'glow', id: 190 }, { name: 'ocean', id: 30, drag: true }, { name: 'space', id: 50, drag: true }];
async function still({ name, id, min = 9, drag }) {
  const page = await studio([1280, 720], 1.5);
  await page.evaluate(({ id, min, drag }) => {
    const S = SLICR; S.save.stats.games ||= 1; S.save.seen = new Proxy({}, { get: () => 1 }); if (id) S.startLevel(id); else S.startClassic('medium', true); run(4); const { view } = S, g = S.run.g;
    for (let k = 0; k < 200 && !g.over; k++) { const m = S.bestMove(g); if (!m) throw new Error('stuck'); for (const ax of m.ops) g.rotate(m.slot, ax); const c = g.tray[m.slot].cells, hit = [...new Set(c.map((q) => q[1]))].some((y) => g.layerCount(m.y + y) + c.filter((q) => q[1] === y).length === g.area);
      if (hit && k >= min && g.tray.filter(Boolean).length > 1) { window.next = m; break; } g.place(m.slot, m.x, m.y, m.z); }
    view.setGame(g, { intro: false, active: next.y }); S.refresh(); run(3); document.querySelectorAll('.banner').forEach((q) => q.remove()); if (!drag) { view.play(g.place(next.slot, next.x, next.y, next.z)); S.refresh(); return; }
    const r = document.querySelectorAll('.slot')[next.slot].getBoundingClientRect(), c = g.tray[next.slot].cells, e = [0, 2].map((k) => Math.max(...c.map((q) => q[k]))), q = S.stage.project(...view.world(next.x + e[0] / 2, view.active, next.z + e[1] / 2)), from = [r.x + r.width / 2, r.y + r.height / 2];
    view.startDrag(next.slot, ...from, false); for (let k = 1; k <= 30; k++) { view.moveDrag(from[0] + (q.x - from[0]) * k / 30, from[1] + (q.y - from[1]) * k / 30); step(1000 / 60); }
  }, { id, min, drag });
  for (let i = 0; i < (drag ? 2 : 13); i++) { await page.evaluate(() => { for (let k = 0; k < 6; k++) step(1000 / 60); }); await page.screenshot({ path: `${RAW}/still-${name}-${i}.png` }); }
  await page.close(); console.log('still', name);
}
if (what === 'stills') for (const s of STILLS) await still(s).catch((e) => console.log(s.name, e.message));
if (what === 'all' || what === 'covers') for (const k of Object.keys(SIZES)) await cover(k);
for (const k of ['landscape', 'portrait', 'square']) if (what === 'all' || what === k) await film(k);
await b.close(); srv.close();
