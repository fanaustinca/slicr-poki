import '@fontsource-variable/unbounded';
import '@fontsource-variable/figtree';
import './style.css';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Game, CLASSIC, DEBUT, GEM_RATE, isFilled } from './core/game.js';
import { bestMove, botMove } from './core/bot.js';
import { LEVELS, WORLDS, ORDER, MAIN_LEVELS, nextLevel, levelConfig, starsFor, seasonLeft } from './core/levels.js';
import { hashStr } from './core/rng.js';
import { Stage } from './render/stage.js';
import { Blocks } from './render/blocks.js';
import { Extras } from './render/extras.js';
import { Fx } from './render/fx.js';
import { Worlds, THEMES } from './render/worlds.js';
import { BoardView } from './render/view.js';
import { AudioEngine } from './audio.js';
import { SONGS } from './songs.js';
import { $, $$, el, fmt, I, popup, banner, toast, confetti, countUp } from './ui.js';
import { makeDev } from './dev.js';
import platform from './platform/index.js';
import { save, persist, wipe, addScore, best, worldStars, levelOpen, worldOpen, skinOpen, SKINS, ACH, today } from './save.js';

const ui = $('#ui'); const loading = el('<div class="load"><i></i></div>'); document.body.append(loading);
const stage = new Stage($('#gl')); { const pm = new THREE.PMREMGenerator(stage.renderer); stage.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; stage.scene.environmentIntensity = 0.35; }
const audio = new AudioEngine(); audio.vol = { music: save.set.music, sfx: save.set.sfx };
const blocks = new Blocks(stage.scene, stage.shared), extras = new Extras(stage.scene, stage.shared), fx = new Fx(stage.scene, stage.shared), worlds = new Worlds(stage, fx);
// a phone whose graphics driver refuses the full block shader still gets blocks, just simpler ones
stage.renderer.debug.onShaderError = (gl, program, vs, fs) => { if (!blocks.simplify(gl.getShaderSource(fs))) console.error("Shader Error", gl.getShaderInfoLog(vs), gl.getShaderInfoLog(fs), gl.getProgramInfoLog(program)); };
const WIDS = WORLDS.map((w) => w.id);

// ------------------------------------------------------------------ HUD callbacks from the board view
const hud = {
  popup, scored() { bumpScore(); },
  gemTarget() { const n = $('.chip[data-g=gems]') || $('.sc .n'); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; },
  layerChanged() { coach('layer'); }, refresh: () => refresh(),
  cleared(s) {
    const st = save.stats, n = s.full.length; coach('clear');
    const words = ['', '', 'Sharp!', 'Razor sharp!', 'Surgical!', 'Unreal!', 'Legendary!'];
    if (s.perfect) banner('CRYSTAL CLEAR', '+2,500 for an empty cube', 'gold', 1.9);
    else if (n > 1) banner(['', '', 'DOUBLE SLICE', 'TRIPLE SLICE', 'MEGA SLICE'][Math.min(4, n)], s.combo > 1 ? `${s.combo}× combo` : '', 'gold');
    else if (s.combo > 1) banner(`${s.combo}× COMBO`, words[Math.min(6, s.combo)], s.combo > 3 ? 'gold' : '', 1.25);
    else if (s.bombs.length) banner('KABOOM', '', 'gold', 1.1); else if (s.gems) banner('GEMS!', `${s.gems} collected`, 'gold', 1.1); else banner('SLICE!', '', '', 0.95);
    if (s.combo >= 5 || n > 1 || s.perfect) confetti(50 + Math.min(120, s.combo * 10));
    st.multi = Math.max(st.multi, n);
    // the points never sit on top of the banner's words (the banner animates, so measure its place in the layout)
    const b = $('.banner'), q = $$('.pop.points').at(-1); if (b && q) { q.style.setProperty('--rise', '26px'); q.style.top = Math.max(parseFloat(q.style.top) || 0, b.offsetTop + b.offsetHeight + q.offsetHeight / 2 + 6) + 'px'; } // and it sinks away instead of rising into them
  },
  buzz: (p) => buzz(p),
  gift(k) { if (k !== 'points' && k !== 'surge') gain(k); refresh(); },
  step(s) {
    if (s.t === 'surge') { if (s.on) { banner('SURGE', 'Double points for 6 pieces, plus a power-up', 'gold', 1.8); audio.sfx('surge', { gain: 0.6, send: 0.3 }); stage.ca = 1; stage.flashTo('#ffc860', 0.2); save.stats.surges++; gain(s.power); } refresh(); return 0.05; }
    if (s.t === 'level') { const every = platform.breakLevels; if (every && !run.g.cfg.debut && s.level >= (run.restAt ||= every)) { run.rest = true; run.restAt = (Math.floor(s.level / every) + 1) * every; } banner(`LEVEL ${s.level}`, s.level === run.g.cfg.dripFrom ? 'Watch out: blobs start dripping in' : 'Shapes get trickier', 'lvl', 1.6); audio.fanfare(); worlds.setPalette(s.level - 1); audio.play(Math.floor((s.level - 1) / 3) % 2 ? 'classic2' : 'classic'); fx.ring(0, 0.1, 0, 7, new THREE.Color(THEMES.classic.accent), 1); refresh(); return 0.2; }
    if (s.t === 'rescue') { banner('LIFELINE', s.slots.length > 1 ? 'The golden pieces are cut to fit' : 'The golden piece is cut to fit', 'gold', 2); audio.fanfare(); stage.flashTo('#ffc860', 0.16); run.stuck = false; unhint('stuck'); save.stats.lifelines += run.dev ? 0 : 1; for (const i of s.slots) view.trayFx[i] = { in: -0.3 }; view.setActive(s.y); refresh(); return 0.2; }
    if (s.t === 'stuck') { hint('No piece fits. Use a power-up to keep going!', 'stuck'); $$('.pw').forEach((b) => b.classList.toggle('nudge', !b.disabled)); audio.sfx('deny', { gain: 0.4 }); run.stuck = true; refresh(); return 0; }
    if (s.t === 'win') { winLevel(s); return 0; } if (s.t === 'lose') { endRun(s.why); return 0; }
    return 0;
  },
};
const view = new BoardView(stage, blocks, extras, fx, worlds, audio, hud);

// ------------------------------------------------------------------ state
let screen = '', run = null, mapWorld = save.world, shown = 0, hintEl = null, attract = { t: 0 };
const devOn = __DEVTOOLS__ && /[?&]dev\b/.test(location.search); // the developer commands only exist with ?dev in the address
if (!devOn) save.dev = false;
if (!skinOpen(SKINS.find((s) => s.id === save.skin) || SKINS[0])) save.skin = 0;
if (save.tier) stage.setTier(save.tier); stage.ontier = (t) => { save.tier = t; persist(); };
const applySettings = () => { view.motion = save.set.motion ? 1 : 0.15; view.autoLayer = save.set.auto; view.skin = save.skin; audio.setVol('music', save.set.music); audio.setVol('sfx', save.set.sfx); };
applySettings();
function buzz(p) { if (save.set.buzz && ptrTouch) try { navigator.vibrate?.(p); } catch { /* not allowed here */ } }
let ptrTouch = false; addEventListener('pointerdown', (e) => { ptrTouch = e.pointerType === 'touch'; }, { capture: true });
const click = () => { audio.unlock(); audio.sfx('click', { gain: 0.35 }); };
// ------------------------------------------------------------------ the site around the game: ad breaks, mute switch, gameplay signals
const ad = { on: false, played: false }; let playing = false;
platform.onmute = () => audio.hush('site', platform.muted); platform.onmute();
/** Runs `next` after an ad, if the site has one to show. Only ever called between games or from a pause the player ends. */
async function adBreak(next) {
  if (ad.on) return; if (!platform.ads) { next(); return; }
  ad.on = true; signal(); const wall = el('<div class="adwait"></div>'); document.body.append(wall);
  await platform.adBreak(() => { audio.hush('ad', true); });
  audio.hush('ad', false); wall.remove(); ad.on = false; next(); signal();
}
/**
 * Every start of a game, next level and retry is reported as an ad opportunity. How often one really shows an ad is up to the site: both Poki
 * and CrazyGames keep their own minimum time between ads and ask games not to add one. Only CrazyGames is spared the first start of a visit.
 */
function enter(go) { if (ad.played || platform.firstBreak) adBreak(go); else go(); ad.played = true; }
/** Tells the site whether somebody is actually playing right now. */
/** Share of the 200 main levels cleared, for sites that ask how far players get. */
function reportProgress() { platform.progress(Math.floor(LEVELS.filter((l) => !l.fest && save.levels[l.id]?.stars).length / MAIN_LEVELS * 100)); }
let touched = false; for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { touched = true; }, { capture: true });
function signal() { const now = S.ready && (touched || !platform.firstInput) && !run?.intro && !ad.on && screen === 'play' && !!run && !run.g.over && !$('.sheet'); if (now !== playing) { playing = now; if (now) platform.play(); else platform.stop(); } }
/** Endless games have no natural breaks, so every few levels (never on a timer) there is a breather, held back during a big combo. The ad waits for the player's click. */
function breather() {
  if (!run?.rest || run.g.over || $('.sheet') || view.drag || !view.idle || run.g.combo > 3) return;
  run.rest = false; if (!platform.breakLevels) return;
  const c = el(`<div class="card"><h2>Level ${run.g.level} reached</h2><p style="margin:8px 0 18px">Take a breath. ${fmt(run.g.score)} points and counting.</p></div>`), go = () => { s.close(); adBreak(() => {}); }, s = sheet(c); s.esc = go; const b = btn('main', `${I.play} Keep going`, go); b.style.width = '100%'; c.append(b); b.focus({ preventScroll: true });
}
addEventListener('pointerdown', () => audio.unlock(), { capture: true }); addEventListener('keydown', () => audio.unlock(), { capture: true });
const btn = (cls, html, fn, label) => { const b = el(`<button class="btn ${cls}" ${label ? `aria-label="${label}"` : ''}>${html}</button>`); b.onclick = () => { click(); fn(); }; return b; };
function setScreen(name, node) { screen = name; $$('.screen,.sheet,.hud', ui).forEach((n) => n.remove()); hintEl = null; document.body.dataset.s = name; if (node) ui.append(node); layout(); if (playing && name !== 'play') signal(); }
function sheet(node, close) { const s = el('<div class="sheet"></div>'); s.append(node); if (close) s.onpointerdown = (e) => { if (e.target === s) { click(); close(); } }; ui.append(s); s.close = () => s.remove(); s.esc = close; $('button.main,button', node)?.focus({ preventScroll: true }); signal(); /* the site hears about the stop at once, not a frame later */ return s; }
const head = (t, close) => { const h = el(`<div class="head"><h2>${t}</h2></div>`); h.append(btn('ic', I.back, close, 'Back')); return h; };

// ------------------------------------------------------------------ title
function logo() { return '<h1 class="logo" aria-label="Slicr"><span>SLICR</span><span aria-hidden="true">SLICR</span></h1>'; }
function title() {
  run = null; audio.world = 'classic'; worlds.set('classic', !worlds.id); worlds.setPalette(0); audio.play('menu'); startAttract();
  const n = el(`<main class="screen title">${logo()}<p class="tag">Fill a layer of the glass cube, then watch it get sliced clean off.</p><nav class="menu"></nav><div class="corner"></div></main>`), m = $('.menu', n);
  const fresh = !save.stats.games; // the very first game starts on one click, without choosing a mode or a level
  const road = LEVELS.filter((l) => !l.fest).sort((a, b) => a.num - b.num), at = road.find((l) => levelOpen(l.id) && !save.levels[l.id]?.stars), done = road.filter((l) => save.levels[l.id]?.stars).length;
  m.append(btn('main', `${I.layers} Classic`, () => { if (fresh) startClassic('beginner'); else classicSheet(); }), btn('adv', `${I.map} <span>Adventure<small>${!at ? `All ${MAIN_LEVELS} levels cleared` : done ? `Level ${at.num} of ${MAIN_LEVELS}, ${WORLDS[at.world].name}` : `${MAIN_LEVELS} levels in ${MAIN_LEVELS / 20} worlds`}</small></span>`, () => { if (fresh) return startLevel(1); if (at && done) mapWorld = at.world; map(); }));
  const r = el('<div class="row"></div>'), dd = save.daily.last === today();
  r.append(btn(dd ? '' : 'gold', `${dd ? I.check : I.day} Daily cube`, daily), btn('', `${I.cup} Records`, records)); m.append(r);
  $('.corner', n).append(btn('ic', I.skin, skins, 'Block styles'), btn('ic', I.help, help, 'How to play'), btn('ic', I.gear, () => settings(), 'Settings'));
  setScreen('title', n);
}
const cube = (n) => { let s = ''; const P = (x, y, z) => [(x - z) * 0.866, (x + z) * 0.5 - y]; const k = 29 / n, f = (p) => p.map(([a, b]) => `${(32 + a * k).toFixed(1)},${(32 + b * k).toFixed(1)}`).join(' '); const cols = ['#4db8ff', '#ffb52a', '#2bd48f', '#ff8a3a'];
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) { const c = cols[(a * 3 + b * 5 + n) % 4]; s += `<polygon points="${f([P(a, n, b), P(a + 1, n, b), P(a + 1, n, b + 1), P(a, n, b + 1)])}" fill="${c}"/><polygon points="${f([P(a, b + 1, n), P(a + 1, b + 1, n), P(a + 1, b, n), P(a, b, n)])}" fill="${cols[(a + b * 2) % 4]}" opacity=".7"/><polygon points="${f([P(n, b + 1, a), P(n, b + 1, a + 1), P(n, b, a + 1), P(n, b, a)])}" fill="${cols[(a * 2 + b) % 4]}" opacity=".45"/>`; }
  return `<svg class="cube" viewBox="0 0 64 64" stroke="#0b1c36" stroke-width="1.1" stroke-linejoin="round">${s}</svg>`; };
function classicSheet(gem = save.gemPick || false) {
  const c = el('<div class="card wide"></div>'), s = sheet(c, () => s.close());
  const draw = () => {
    c.replaceChildren(head('Classic', () => s.close())); const g = el(`<div class="seg"><button class="${gem ? '' : 'on'}">${I.layers} Classic</button><button class="${gem ? 'on g' : ''}">${I.gems} Gem rush</button></div>`);
    g.children[0].onclick = () => { click(); gem = false; draw(); }; g.children[1].onclick = () => { click(); gem = true; draw(); }; c.append(g); const m = el('<div class="modes"></div>');
    for (const [k, d] of Object.entries(CLASSIC)) { const b = el(`<button class="mode">${cube(d.n)}<b>${d.label}</b><i>${d.blurb}</i><u>Best ${fmt(best(`classic-${k}${gem ? '-gem' : ''}`))}</u></button>`); b.onclick = () => { click(); save.gemPick = gem; startClassic(k, gem); }; m.append(b); }
    c.append(m, el(`<p class="note">${gem ? 'Glowing gems hide inside some blocks. Each one you slice is worth 500 points and pushes your combo up.' : 'Play until nothing fits. The level keeps rising, the shapes get harder and blobs start dripping in, so see how long you can last.'}</p>`));
  }; draw();
}
function settings(inGame) {
  const c = el('<div class="card"></div>'), s = sheet(c, () => { persist(); s.close(); if (inGame) pause(); }); c.append(head('Settings', s.esc));
  const b = el(`<div class="set"><label>Music<input type="range" min="0" max="1" step=".05" value="${save.set.music}" data-k="music"></label><label>Sound effects<input type="range" min="0" max="1" step=".05" value="${save.set.sfx}" data-k="sfx"></label>
  <label><span>Screen shake<small>Turn off for calmer effects</small></span><input type="checkbox" data-k="motion" ${save.set.motion ? 'checked' : ''}></label>${navigator.vibrate && matchMedia('(pointer:coarse)').matches ? `<label><span>Vibration<small>A little tap when you place and slice</small></span><input type="checkbox" data-k="buzz" ${save.set.buzz ? 'checked' : ''}></label>` : ''}<label><span>Smart layer<small>Jump to a layer that fits when you pick up a piece</small></span><input type="checkbox" data-k="auto" ${save.set.auto ? 'checked' : ''}></label></div>`);
  $$('input', b).forEach((i) => { i.oninput = () => { save.set[i.dataset.k] = i.type === 'checkbox' ? i.checked : +i.value; applySettings(); persist(); if (i.dataset.k === 'sfx' || i.type === 'checkbox') audio.sfx('snapGlass', { gain: 0.6 }); }; });
  c.append(b); if (!inGame) { let sure = false; const w = btn('', 'Erase all progress', () => { if (!sure) { sure = true; w.textContent = 'Tap again to erase everything'; return; } wipe(); applySettings(); title(); }); w.style.marginTop = '20px'; c.append(w); }
}
function records() {
  const c = el('<div class="card wide"></div>'), s = sheet(c, () => s.close()); c.append(head('Records', () => s.close())); const b = el('<div class="boards"></div>');
  const add = (k, t) => { const l = save.boards[k] || []; b.append(el(`<section class="board"><h3>${t}</h3><ol>${l.length ? l.map((e, i) => `<li>${i + 1}<span>${new Date(e.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span><b>${fmt(e.score)}</b></li>`).join('') : '<li>No games yet</li>'}${save.oldBest[k] ? `<li>Old rules<b>${fmt(save.oldBest[k])}</b></li>` : ''}</ol></section>`)); };
  for (const k in CLASSIC) add(`classic-${k}`, CLASSIC[k].label); for (const k in CLASSIC) add(`classic-${k}-gem`, `${CLASSIC[k].label} gems`); add('daily', 'Daily cube');
  ORDER.forEach((i) => { const w = WORLDS[i], n = LEVELS.filter((l) => l.world === i && save.levels[l.id]?.stars); if (!worldOpen(i) && !n.length) return; const sc = n.reduce((a, l) => a + save.levels[l.id].score, 0); b.append(el(`<section class="board"><h3>${w.name}${w.fest ? ' <small>Seasonal</small>' : ''}</h3><ol><li>Stars<b>${worldStars(i)} / 60</b></li><li>Levels<b>${n.length} / 20</b></li><li>Total score<b>${fmt(sc)}</b></li></ol></section>`)); });
  const got = ACH.filter((a) => save.ach[a.id]).length; c.append(b, el(`<h2 style="margin:18px 0 12px;font-size:1.300em">Achievements ${got} / ${ACH.length}</h2>`)); const g = el('<div class="grid"></div>'); for (const a of ACH) g.append(el(`<div class="ach ${save.ach[a.id] ? 'on' : ''}"><em>${save.ach[a.id] ? I.star : I.lock}</em><div><b>${a.name}</b><i>${a.how}</i></div></div>`)); c.append(g);
}
const SW = { 0: 'linear-gradient(135deg,#bfe6ff,#1d6bff 70%)', 1: 'radial-gradient(circle at 35% 30%,#b6ffce,#35c24c 60%)', 5: 'linear-gradient(#071326,#071326) padding-box,linear-gradient(135deg,#4fe0ff,#ffb52a) border-box', 4: 'radial-gradient(circle at 40% 35%,#ffe3a0,#f39a12 45%,#a85406)', 2: 'linear-gradient(180deg,#c9f7ff 38%,#08c9d2 39%,#0a6fb8)', 13: 'linear-gradient(125deg,#eafaff 0 22%,#9fdcf5 22% 46%,#5fb4e6 46% 70%,#d4f3ff 70%)', 15: 'conic-gradient(from 40deg,#35d9f2,#5af273,#ffd23f,#4d80ff,#35d9f2)', 14: 'radial-gradient(circle at 35% 65%,#ffd870 0 14%,#ff7a18 26%,transparent 44%),radial-gradient(circle at 68% 30%,#ffb63c 0 10%,#e8480c 24%,transparent 40%),#4a1206', 16: 'radial-gradient(circle,#4a2c0c 0 16%,#f0b656 18% 46%,transparent 48%),repeating-conic-gradient(#e0a03a 0 15deg,#6b4214 15deg 30deg)', 17: 'linear-gradient(#f4faff 0 24%,#2f9be0 25% 68%,#e6f2fc 69%)', 18: 'radial-gradient(circle at 34% 36%,#fff 0 3%,#ffc23a 5% 12%,transparent 24%),radial-gradient(circle at 70% 62%,#fff 0 2%,#4db8ff 4% 11%,transparent 24%),#0a1236', 23: 'linear-gradient(176deg,#bfe4f0 0 24%,#e08a24 25% 42%,#b5601a 43% 56%,#f0bc3c 57% 74%,#c43f18 75%)', 24: 'linear-gradient(115deg,transparent 46%,#ffe27a 47% 52%,transparent 53%),radial-gradient(circle at 35% 30%,#7fa0d8,#22345c 70%)', 25: 'radial-gradient(circle at 30% 32%,#d8ffe8 0 10%,transparent 13%),radial-gradient(circle at 68% 45%,#d8ffe8 0 14%,transparent 17%),radial-gradient(circle at 40% 74%,#d8ffe8 0 9%,transparent 12%),#0f8a70', 26: 'linear-gradient(90deg,transparent 46%,#4fd8ff 47% 53%,transparent 54%),linear-gradient(transparent 30%,#4fd8ff 31% 36%,transparent 37% 66%,#ffb81c 67% 72%,transparent 73%),#0c1c3c', 27: 'linear-gradient(100deg,transparent 18%,rgba(90,255,180,.85) 30%,transparent 44%,rgba(90,200,255,.8) 60%,transparent 76%),linear-gradient(#0c2c48,#2b86a0)', 3: 'radial-gradient(circle at 30% 30%,#fff 0 2%,transparent 3%),radial-gradient(circle at 70% 60%,#fff 0 2%,transparent 3%),radial-gradient(circle at 55% 45%,#2f8dff,#0a1240 70%)' };
function skins() {
  const c = el('<div class="card"></div>'), s = sheet(c, () => s.close());
  const draw = () => { c.replaceChildren(head('Block styles', () => s.close()), el('<p style="margin:-8px 0 16px">Used in Classic, Gem rush and the Daily cube.</p>')); const g = el('<div class="skins"></div>'); for (const k of SKINS) { const ok = skinOpen(k), b = el(`<button class="skin ${save.skin === k.id ? 'on' : ''}" ${ok ? '' : 'disabled'}><span class="sw" style="background:${SW[k.id]};${k.id === 5 ? 'border:4px solid transparent' : ''}"></span><b>${k.name}</b><i>${ok ? (save.skin === k.id ? 'In use' : 'Tap to use') : k.how}</i></button>`); b.onclick = () => { audio.unlock(); audio.place(0.6); save.skin = k.id; applySettings(); persist(); draw(); }; g.append(b); } c.append(g); }; draw();
}
function help() {
  const c = el('<div class="card"></div>'), s = sheet(c, () => s.close()); c.append(head('How to play', () => s.close()), el(`<div class="how"><div><em>${I.moves}</em><p><b>Drag</b> a piece onto the glowing layer. Tap it to spin it (R or right-click).</p></div><div><em>${I.tip}</em><p><b>Tip it over</b> with the two buttons on its corners (F and G), so a flat piece can stand up and fill several layers at once. On a touch screen you can also tap with a second finger while dragging.</p></div><div><em>${I.layers}</em><p><b>Slide</b> the layer bar, scroll, or use the arrow keys to move up and down the cube. Green dots mark layers where your piece fits.</p></div><div><em>${I.combo}</em><p><b>Fill every square</b> of one flat layer to slice it off. Slice again within a few pieces to build a combo.</p></div><div><em>${I.gems}</em><p><b>Finish rows</b> for bonus points and Surge charge. A full Surge bar means double points and a free power-up.</p></div><div><em>${I.retry}</em><p><b>Spin the cube</b> by dragging empty space, or with Q and E.</p></div></div>`));
}

// ------------------------------------------------------------------ attract mode: the bot plays behind the menu
function startAttract() { view.silent = true; view.speed = 1; const k = ['beginner', 'medium'][Math.floor(Math.random() * 2)]; view.setGame(new Game({ ...CLASSIC[k], gemRate: 0.08, rescues: 0 }, undefined)); const g = view.game; for (let i = 0; i < 9; i++) { const m = bestMove(g, 1.5); if (m) { botMove(g, m); } } view.setGame(g); view.wholeT = 1; view.showT = 1; view.gapT = 0; stage.auto = 0.16; stage.desatT = 0; view.updateBox(); attract.t = 1.6; }
function attractTick(dt) { if (!view.silent || screen === 'map') return; attract.t -= dt; if (attract.t > 0 || !view.idle) return; attract.t = 0.75; const g = view.game, m = g.over ? null : bestMove(g, 1); if (!m) { startAttract(); return; } const s = botMove(g, m); if (s) view.play(s.filter((x) => !['win', 'lose', 'stuck', 'level', 'surge', 'deal', 'rescue'].includes(x.t))); }

// ------------------------------------------------------------------ map
function map(w = mapWorld) {
  cancelDrag(); if (!worldOpen(w)) w = 0;
  mapWorld = save.world = w; run = null; view.silent = true; view.showT = 0; view.queue.length = 0; stage.desatT = 0; stage.auto = 0.1; worlds.set(WIDS[w]); audio.world = WIDS[w]; audio.play(WIDS[w]);
  const W = WORLDS[w], n = el(`<main class="screen map"><div class="mapside"><div style="display:flex;gap:10px;align-items:center" class="bar"></div><div class="worlds"></div><h2 class="h">${W.name}</h2><p>${W.sub}</p><div><span class="chip gold">${I.star} ${worldStars(w)} / 60</span>${W.fest && seasonLeft() ? ` <span class="chip">${I.day} ${seasonLeft() === 1 ? 'Last day' : `${seasonLeft()} days left`}</span>` : ''}</div></div><div class="path"></div></main>`);
  $('.bar', n).append(btn('ic', I.back, title, 'Back to title')); ORDER.forEach((i) => { const x = WORLDS[i]; if (!worldOpen(i)) return; const b = el(`<button class="${i === w ? 'on' : ''}">${x.name}<small>${x.fest ? x.fest : `${ORDER.indexOf(i) * 20 + 1} to ${ORDER.indexOf(i) * 20 + 20}`}</small></button>`); b.onclick = () => { click(); audio.sfx('whoosh', { gain: 0.3 }); if (i !== w) map(i); }; $('.worlds', n).append(b); });
  setScreen('map', n); drawPath(); { const l = $('.worlds'), o = $('.on', l); l.scrollTop = o.offsetTop - l.offsetTop - (l.clientHeight - o.offsetHeight) / 2; l.scrollLeft = o.offsetLeft - l.offsetLeft - (l.clientWidth - o.offsetWidth) / 2; }
}
function drawPath() {
  const W = WORLDS[mapWorld], box = $('.path'); if (!box) return; const r = box.getBoundingClientRect(), tall = r.height > r.width * 1.05, cols = tall ? 4 : 5, rows = 20 / cols, base = mapWorld * 20, pts = [];
  for (let i = 0; i < 20; i++) { const row = Math.floor(i / cols), k = i % cols, c = row % 2 ? cols - 1 - k : k; pts.push([((c + 0.5) / cols) * 100 + Math.sin(row * 2.1 + k) * 1.5, 100 - ((row + 0.5) / rows) * 100 + Math.sin(k * 1.9 + row * 1.3) * (tall ? 2.4 : 5)]); }
  const X = (p) => [p[0] / 100 * r.width, p[1] / 100 * r.height]; let d = ''; pts.map(X).forEach((p, i, a) => { if (!i) { d = `M${p}`; return; } const q = a[i - 1], turn = i % cols === 0, side = Math.floor((i - 1) / cols) % 2 ? -1 : 1, b = r.width / cols * 0.42; d += turn ? ` C${q[0] + side * b},${q[1]} ${p[0] + side * b},${p[1]} ${p}` : ` C${(q[0] + p[0]) / 2},${q[1]} ${(q[0] + p[0]) / 2},${p[1]} ${p}`; });
  const nd = Math.min(r.width / cols * 0.58, r.height / rows * 0.56, 78); box.style.setProperty('--nd', nd + 'px'); box.style.setProperty('--ndb', nd + 'px');
  const ac = THEMES[WIDS[mapWorld]].accent, nc = ['#1f8a4c', '#1277c4', '#2a51d6', '#c24a12', '#9a6a1c', '#1b7f5c', '#2c49c9', '#b0641a', '#3a64b8', '#128068', '#1a78c8', '#1f8f78'][mapWorld]; box.innerHTML = `<svg class="road" viewBox="0 0 ${r.width} ${r.height}" fill="none"><path d="${d}" stroke="rgba(2,12,28,.55)" stroke-width="${nd * 0.34}" stroke-linecap="round"/><path d="${d}" stroke="${ac}" stroke-width="3" stroke-dasharray="2 14" stroke-linecap="round" opacity=".9"/></svg>`;
  let cur = true; for (let i = 0; i < 20; i++) { const id = base + i + 1, l = LEVELS[id - 1], open = levelOpen(id), st = save.levels[id]?.stars || 0, b = el(`<button class="node ${l.boss ? 'boss' : ''} ${open && !st && cur ? 'cur' : ''}" style="left:${pts[i][0]}%;top:${pts[i][1]}%;--nc:${nc};--i:${i}" ${open ? '' : 'disabled'} aria-label="${l.fest ? W.name + ' level' : 'Level'} ${l.num}, ${l.name}${open ? '' : ', locked'}">${open ? l.num : I.lock}${open ? `<span class="st">${[1, 2, 3].map((k) => I.star.replace('<svg', `<svg class="${k <= st ? 'on' : ''}"`)).join('')}</span>` : ''}</button>`); if (open && !st) cur = false; b.onclick = () => { click(); levelCard(id); }; box.append(b); }
}
const GT = { layers: (n) => `Slice ${n} layers`, gems: (n) => `Collect ${n} gems`, ice: (n) => `Break ${n} ice blocks`, vines: (n) => `Cut ${n} vines`, bubbles: (n) => `Pop ${n} bubbles`, holes: (n) => (n > 1 ? `Collapse ${n} black holes` : 'Collapse a black hole'), bombs: (n) => `Set off ${n} bombs`, magma: (n) => `Slice ${n} magma blocks`, gears: (n) => `Slice ${n} gear blocks`, gifts: (n) => `Open ${n} presents`, rockets: (n) => (n > 1 ? `Launch ${n} rockets` : 'Launch a rocket'), hours: (n) => `Slice ${n} hourglasses`, storms: (n) => `Slice ${n} storm blocks`, spores: (n) => `Slice ${n} spores`, flicks: (n) => `Slice ${n} flicker blocks`, frosts: (n) => `Slice ${n} frost hearts`, score: (n) => `Score ${fmt(n)}`, combo: (n) => `Reach a ${n}× combo` };
function levelCard(id) {
  const l = LEVELS[id - 1], sv = save.levels[id], c = el(`<div class="card"></div>`), s = sheet(c, () => s.close()); c.append(head(`${l.num}. ${l.name}`, () => s.close()));
  c.append(el(`<div class="goals">${Object.entries(l.g).map(([k, v]) => `<div class="goal"><em>${I[k]}</em>${GT[k](v)}</div>`).join('')}${l.limit ? `<div class="goal"><em>${I.moves}</em>Within ${l.limit} pieces</div>` : ''}</div>`), el(`<p>${I.star.replace('<svg', '<svg style="display:inline;vertical-align:-4px;color:var(--gold)"')} Three stars: finish in ${l.star3} pieces or fewer.${sv?.stars ? ` Your best: ${sv.moves} pieces, ${fmt(sv.score)} points.` : ''}</p>`));
  const b = btn('main', `${I.play} Play`, () => startLevel(id)); b.style.cssText = 'width:100%;margin-top:20px;min-height:62px'; c.append(b); b.focus({ preventScroll: true });
}

// ------------------------------------------------------------------ starting a run
function startClassic(k, gem, over) { let made; enter(() => { made = playClassic(k, gem, over); }); return made; }
function playClassic(k, gem, over) { const g = new Game({ ...CLASSIC[k], gemRate: gem ? GEM_RATE : 0, ...(save.stats.games ? {} : DEBUT), ...over }); begin({ kind: 'classic', key: `classic-${k}${gem ? '-gem' : ''}`, label: `${CLASSIC[k].label}${gem ? ' gems' : ''}`, again: () => startClassic(k, gem) }, g, 'classic', 'classic'); return g; }
function daily() { enter(playDaily); }
function playDaily() { const d = today(); begin({ kind: 'daily', key: 'daily', label: 'Daily cube', date: d, again: daily }, new Game({ ...CLASSIC.medium, gemRate: 0.07, bombRate: 0.09 }, hashStr('slicr' + d)), 'classic', 'classic2'); }
function startLevel(id) { enter(() => playLevel(id)); }
function playLevel(id) { const l = LEVELS[id - 1]; begin({ kind: 'level', id, l, key: 'level-' + id, label: l.name, again: () => startLevel(id) }, new Game(levelConfig(id), (Date.now() ^ (id * 7919)) >>> 0), WIDS[l.world], WIDS[l.world]); }
function begin(r, g, world, song) {
  run = { ...r, g, t: 0, best: r.kind === 'level' ? save.levels[r.id]?.score || 0 : best(r.key), dare: null, dareAt: 6, before: { ...g.stats } }; shown = 0; save.stats.games++;
  fx.later.length = 0; worlds.set(world); worlds.setPalette(0); audio.world = world; audio.play(song); audio.intensity = 0; if (audio.lp) audio.lp.frequency.value = 18000; view.silent = false; view.speed = 1; view.wholeT = 0; view.showT = 1; view.gapT = g.n > 5 ? 1.5 : 1.25; stage.auto = 0; stage.desatT = 0; stage.yaw = ((stage.yaw + Math.PI) % (Math.PI * 2)) - Math.PI; stage.tyaw = 0.3; stage.vyaw = 0; stage.pitch = 0.88;
  let act = 0, most = -1; for (let y = 0; y < g.h; y++) { const c = g.layerCount(y); if (c > most && c < g.area) { most = c; act = y; } } view.setGame(g, { active: act });
  const h = el(`<div class="hud"><div class="top"><div style="display:flex;gap:10px" class="tl"></div><div class="sc"><div class="n">0</div><div class="b">${run.best ? `Best ${fmt(run.best)}` : r.label}</div><div class="surge" style="--v:0" title="Surge charge"><i></i></div></div><div class="info"></div></div>
   <div class="left"><button class="pw h" data-p="hammer" aria-label="Hammer: smash one block" title="Hammer: smash one block">${I.hammer}<em></em></button><button class="pw p" data-p="prism" aria-label="Filler: fill one square" title="Filler: fill one square">${I.prism}<em></em></button><button class="pw s" data-p="swap" aria-label="Swap: three new pieces" title="Swap: three new pieces">${I.swap}<em></em></button><div class="combo"><span></span><div></div></div></div>
   <div class="slider hit" role="slider" tabindex="0" aria-label="Active layer" aria-orientation="vertical" aria-valuemin="1" aria-valuemax="${g.h}"><div class="lbl">LAYER</div><div class="thumb"></div>${Array.from({ length: g.h }, (_, i) => `<div class="seglay" data-y="${g.h - 1 - i}"><canvas width="96" height="96"></canvas></div>`).join('')}</div>
   <div class="tray">${[0, 1, 2].map((i) => `<div class="slot" data-i="${i}"><button class="tb" data-how="tip" aria-label="Tip piece ${i + 1} towards you" title="Tip over (F)">${I.tip}</button><button class="tb r" data-how="roll" aria-label="Roll piece ${i + 1} sideways" title="Roll sideways (G)">${I.roll}</button></div>`).join('')}</div></div>`);
  if (g.h > 5) h.style.setProperty('--ss', `calc(${getComputedStyle(document.documentElement).getPropertyValue('--ss')} * .84)`);
  $('.tl', h).append(btn('ic', I.pause, pause, 'Pause')); if (r.kind !== 'level') $('.tl', h).append(btn('ic', I.skin, () => { if ($('.sheet') || !run || run.g.over) return; view.drag && cancelDrag(); skins(); }, 'Block styles')); /* the adventure worlds have blocks of their own */ setScreen('play', h); bindSlider($('.slider', h));
  $$('.tb', h).forEach((b) => { b.onclick = () => { if (!blocked() && !view.drag) rotateSlot(+b.parentNode.dataset.i, b.dataset.how); }; });
  $$('.pw', h).forEach((b) => { b.onclick = () => power(b.dataset.p); }); refresh(true);
  if (r.kind === 'level') { banner(r.l.name, Object.entries(r.l.g).map(([k, v]) => GT[k](v)).join(' · '), 'lvl', 2.3); mechCheck(); } else banner(r.label, r.kind === 'daily' ? 'Same cube for everyone today' : 'Fill a layer to slice it', 'lvl', 1.8);
  audio.sfx('whoosh', { gain: 0.4 }); if (!save.seen.tut) { run.coach = 0; setTimeout(() => run && coach(), 2300); } else if (!save.seen.tilt) setTimeout(() => { if (run?.g === g && !hintEl) hint('New: the corner buttons tip a piece over, so it can stand up through several layers', 'tilt'); }, 2600);
  signal();
}
// --- first-time guidance
const COACH = [['Drag a piece onto the glowing layer', 'place'], ['Tap a piece to spin it. Its two corner buttons tip it over, so it can stand up through several layers', 'rotate'], ['Slide here to move between layers', 'layer', 'side'], ['Fill every square on one layer to slice it!', 'clear']];
function coach(ev) { if (!run || run.coach === undefined) return; const c = COACH[run.coach]; if (ev) { if (!c || c[1] !== ev) { if (ev === 'clear') run.sliced = true; return; } run.coach++; if (run.coach >= COACH.length || (run.sliced && COACH[run.coach][1] === 'clear')) { run.coach = undefined; save.seen.tut = 1; persist(); unhint(); return; } } const n = COACH[run.coach]; hint(n[0], 'tut', n[2]); }
function hint(t, kind, cls = '') { unhint(); const h = $('.hud'); if (!h) return; hintEl = el(`<div class="hint ${cls}"></div>`); hintEl.textContent = t; hintEl.dataset.k = kind; h.append(hintEl); }
function unhint(kind) { if (hintEl && (!kind || hintEl.dataset.k === kind)) { hintEl.remove(); hintEl = null; } }
const MECH = { ice: ['ice', 'Ice blocks', 'Ice takes two hits. The first slice cracks it, so fill that layer once more to shatter it.'], bomb: ['bombs', 'Bomb blocks', 'Slice a layer with a bomb in it and the layers above and below blow up too. Bombs set off other bombs.'], vine: ['vines', 'Creeping vines', 'Vines lock empty squares and spread every 3 pieces. Finish a row right beside them, or slice a layer next to them, to cut them back.'], bubble: ['bubbles', 'Bubble blocks', 'When a layer below them is sliced, bubbles float to the highest free spot in their column. Plan for where they will land.'], hole: ['holes', 'Black holes', 'A black hole swallows one block you place right beside it. The sparks circling it show how many it still wants. Feed them all and it becomes a star block.'], magma: ['magma', 'Magma blocks', 'Magma melts through empty squares: every 2 pieces it drops one layer. Leave a gap underneath and it will fill it for you.'], gear: ['gears', 'Gear blocks', 'Every 3 pieces, a layer with a gear in it makes a quarter turn. Slice the layer to stop the machine.'], gift: ['gifts', 'Presents', 'Slice the layer a present is in to open it. Inside: points, a power-up or a Surge boost.'], rocket: ['rockets', 'Rockets', 'Slice a layer with a rocket in it and the rocket clears everything above and below it. Rockets light other rockets.'], hour: ['hours', 'Hourglasses', 'The dial on top shows the sand left, and every piece you place uses one grain. Slice it in time for bonus points. If it runs out, the block crumbles and leaves a gap.'], storm: ['storms', 'Storm blocks', 'Slice one and lightning fills up to 3 gaps in your fullest remaining layer. Get a second layer nearly full first, and one slice sets off the next.'], spore: ['spores', 'Spores', 'Every 4 pieces a spore grows a cap on a free square beside it. Caps are ordinary blocks, so let them help you fill. They never take the last gap.'], flick: ['flicks', 'Flicker blocks', 'They switch off and on every 2 pieces. While they are dark their layer cannot be sliced. Fill the layer anyway, and it goes the moment the lights come back.'], frost: ['frosts', 'Frost hearts', 'Every 3 pieces a frost heart freezes an ordinary block beside it, and ice takes two slices. Slice the heart to stop the cold.'], gem: ['gems', 'Buried gems', 'Slice the layer a gem is in to collect it. Each gem is worth 500 points and raises your combo.'] };
function mechCheck() { const g = run.g, have = new Set(g.grid.filter(Boolean).map((c) => c.k)); if (g.grid.some((c) => c?.gem)) have.add('gem'); const k = Object.keys(MECH).find((m) => have.has(m) && !save.seen[m]); if (!k) return; const [ic, t, d] = MECH[k], r = run; r.intro = true; /* play starts once the card has been read */ setTimeout(() => { r.intro = false; if (!run || run.g !== g || $('.sheet')) return; save.seen[k] = 1; persist(); const c = el(`<div class="card"><div class="mech"><em>${I[ic]}</em><div><h2>${t}</h2><p style="margin-top:8px">${d}</p></div></div></div>`), s = sheet(c, () => { s.close(); mechCheck(); }); const b = btn('main', 'Got it', s.esc); b.style.cssText = 'width:100%;margin-top:20px'; c.append(b); b.focus({ preventScroll: true }); audio.sfx('surge', { gain: 0.25, rate: 1.4 }); }, 1500); }

// ------------------------------------------------------------------ HUD refresh
function bumpScore() { const n = $('.sc .n'); if (!n || !run) return; n.classList.remove('bump'); void n.offsetWidth; n.classList.add('bump'); const to = run.g.score, from = shown; shown = to; const id = (run.cid = (run.cid || 0) + 1); const t0 = performance.now(); const f = (t) => { if (!run || run.cid !== id) return; const k = Math.min(1, (t - t0) / 420); n.textContent = fmt(from + (to - from) * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(f); }; requestAnimationFrame(f); if (run.best && to > run.best && !run.beat) { run.beat = true; banner('NEW BEST', 'Everything from here is a record', 'gold', 1.7); audio.fanfare(); confetti(120); $('.sc .b').textContent = 'New best!'; } }
function refresh(first) {
  if (!run || screen !== 'play') return; const g = run.g; view.refreshFits(); if (shown !== g.score) bumpScore();
  const sb = $('.surge'); sb.style.setProperty('--v', g.surge > 0 ? (g.surge / 6) * 100 : g.charge); sb.classList.toggle('on', g.surge > 0);
  $$('.pw').forEach((b) => { const n = g.powers[b.dataset.p]; $('em', b).textContent = n; b.disabled = !n || !!g.over; b.classList.toggle('on', view.tool === b.dataset.p); });
  const cb = $('.combo'); cb.classList.toggle('on', g.combo > 1 && g.comboLeft > 0); $('span', cb).textContent = `${g.combo}× combo`; $('div', cb).innerHTML = Array.from({ length: g.comboWindow }, (_, i) => `<i class="${i < g.comboLeft ? 'on' : ''}"></i>`).join('');
  const info = $('.info'), chips = [];
  if (run.kind === 'level') {
    for (const [k, v] of Object.entries(run.l.g)) { const have = Math.min(v, g.goalValue(k)), done = have >= v; chips.push([k, `<div class="chip ${done ? 'done' : v > 1 && k !== 'score' && v - have === 1 ? 'near' : ''}" data-g="${k}">${done ? I.check : I[k]}${k === 'score' ? `${fmt(have)} / ${fmt(v)}` : `${have} / ${v}`}</div>`, have]); }
    const left = run.l.limit - g.moves, st = starsFor(run.l, g.moves + (g.over ? 0 : 1)); chips.push(['mv', `<div class="chip ${run.l.limit && left <= 5 ? 'low' : ''}">${I.moves}${run.l.limit ? `${Math.max(0, left)} left` : g.moves}<span class="trk">${[1, 2, 3].map((i) => I.star.replace('<svg', `<svg class="${i <= st ? 'on' : ''}"`)).join('')}</span></div>`, 0]);
  } else { chips.push(['lv', `<div class="chip">${I.layers}Level ${g.level}</div>`, 0]); const d = run.dare; if (d) chips.push(['dare', `<div class="chip dare">${I.combo}<span>${DARES[d.k][0](d.n)} <b>${Math.min(d.n, darePro(d))}/${d.n}</b> in ${d.left}</span></div>`, 0]); }
  const old = run.vals || {}; run.vals = {}; info.innerHTML = chips.map((c) => c[1]).join(''); chips.forEach((c, i) => { run.vals[c[0]] = c[2]; if (!first && old[c[0]] !== undefined && old[c[0]] !== c[2]) info.children[i].classList.add('hit'); });
  $$('.slot').forEach((s, i) => s.classList.toggle('empty', !g.tray[i])); drawMini(); audio.intensity = g.surge > 0 ? 3 : Math.min(2, (g.combo > 1 ? 1 : 0) + (g.clears > 0 ? 1 : 0)); if (first) layout();
}
function gain(k) { const b = $(`.pw[data-p=${k}]`); if (b) { b.classList.remove('gain'); void b.offsetWidth; b.classList.add('gain'); } }
const hex = (c) => '#' + c.getHexString();
const quarter = () => (((Math.round((stage.yaw - 0.3) / (Math.PI / 2))) % 4) + 4) % 4;
function drawMini() {
  const g = run.g, n = g.n, th = THEMES[worlds.id], q = run.q = quarter(); $$('.seglay').forEach((s) => { const y = +s.dataset.y, c = s.firstChild, x2 = c.getContext('2d'), W = 96, u = W / n; x2.clearRect(0, 0, W, W); let left = 0;
    for (const [x, z, v] of g.layer(y)) { const [mx, mz] = q === 0 ? [x, z] : q === 1 ? [n - 1 - z, x] : q === 2 ? [n - 1 - x, n - 1 - z] : [z, n - 1 - x], a = mx * u + 1.5, b = mz * u + 1.5, w = u - 3; x2.beginPath(); x2.roundRect(a, b, w, w, w * 0.24); if (!isFilled(v)) left++; x2.fillStyle = !v ? 'rgba(150,200,255,.15)' : v.k === 'vine' ? '#5f9f2f' : v.k === 'hole' ? '#000' : v.k === 'ice' ? '#cfeeff' : v.k === 'bomb' ? '#ff6a2a' : v.k === 'star' ? '#ffd24a' : v.k === 'bubble' ? '#9df3ff' : v.k === 'magma' ? '#ff7a10' : v.k === 'gear' ? '#e0a440' : v.k === 'gift' ? '#ffffff' : v.k === 'rocket' ? '#2b48c8' : v.k === 'hour' ? '#f0a840' : v.k === 'storm' ? '#4a6a98' : v.k === 'spore' ? '#1f7a66' : v.k === 'flick' ? (v.off ? '#2c3444' : '#3fd0ff') : v.k === 'frost' ? '#2f7fd0' : hex(th.colors[v.c % 7]); x2.fill(); if (v?.k === 'hole') { x2.strokeStyle = '#ffb867'; x2.lineWidth = 4; x2.stroke(); } if (v?.k === 'gift' || v?.k === 'rocket' || v?.k === 'gear') { x2.fillStyle = v.k === 'gift' ? '#e03a24' : v.k === 'rocket' ? '#ffd060' : '#5a3a10'; x2.fillRect(a + w * 0.38, b, w * 0.24, w); if (v.k !== 'rocket') x2.fillRect(a, b + w * 0.38, w, w * 0.24); } if (v?.k === 'hour' || v?.k === 'storm' || v?.k === 'spore' || v?.k === 'flick' || v?.k === 'frost') { x2.fillStyle = { hour: '#5a3210', storm: '#ffe27a', spore: '#ff9a3c', flick: v.off ? '#5a6680' : '#ffffff', frost: '#e8f8ff' }[v.k]; x2.beginPath(); x2.arc(a + w / 2, b + w / 2, w * 0.26, 0, 7); x2.fill(); } if (v?.gem) { x2.fillStyle = '#fff'; x2.beginPath(); x2.arc(a + w / 2, b + w / 2, w * 0.24, 0, 7); x2.fill(); } }
    s.classList.toggle('hot', left > 0 && left <= Math.max(2, Math.round(g.area / 9))); });
}
function bindSlider(s) {
  const pos = (e) => { const a = $$('.seglay', s), t = a[0].getBoundingClientRect(), b = a.at(-1).getBoundingClientRect(), h = run.g.h; const k = (e.clientY - (t.top + t.height / 2)) / Math.max(1, b.top - t.top); return Math.max(0, Math.min(h - 1, (1 - k) * (h - 1))); };
  s.onpointerdown = (e) => { e.preventDefault(); audio.unlock(); s.setPointerCapture(e.pointerId); s.drag = true; view.scrub = pos(e); view.setActive(Math.round(view.scrub)); };
  s.onpointermove = (e) => { if (s.drag) { view.scrub = pos(e); view.setActive(Math.round(view.scrub)); } }; s.onpointerup = s.onpointercancel = () => { s.drag = false; view.scrub = undefined; };
}

// ------------------------------------------------------------------ dares: short optional challenges in endless modes
const DARES = { lines: [(n) => `Finish ${n} rows`, 'lines', 3, 8], layers: [(n) => (n > 1 ? `Slice ${n} layers` : 'Slice a layer'), 'layers', 1, 8], layers2: [(n) => `Slice ${n} layers`, 'layers', 2, 14], cells: [(n) => `Place ${n} blocks`, 'cells', 24, 6], gems: [(n) => `Grab ${n} gems`, 'gems', 2, 12] };
const darePro = (d) => run.g.stats[DARES[d.k][1]] - d.base;
function dareTick() {
  const g = run.g; if (run.kind === 'level' || g.over) return; const d = run.dare;
  if (d) { d.left--; if (darePro(d) >= d.n) { run.dare = null; run.dareAt = g.moves + 4; const p = ['hammer', 'prism', 'swap'][Math.floor(Math.random() * 3)]; g.powers[p]++; const won = g.bonus(750); save.stats.dares++; toast('combo', 'Dare won!', `+${won} and a free ${{ hammer: 'Hammer', prism: 'Filler', swap: 'Swap' }[p]}`); audio.fanfare(); gain(p); } else if (d.left <= 0) { run.dare = null; run.dareAt = g.moves + 4; } }
  else if (g.moves >= run.dareAt && !g.squeeze) { const ks = Object.keys(DARES).filter((k) => k !== run.lastDare && (k !== 'gems' || g.cfg.gemRate > 0.05)), k = ks[Math.floor(Math.random() * ks.length)], D = DARES[k]; run.lastDare = k; run.dare = { k, n: D[2], left: D[3] + (g.n - 4) * 2, base: g.stats[D[1]] }; audio.sfx('surge', { gain: 0.2, rate: 1.6 }); }
}

// ------------------------------------------------------------------ turn plumbing
function afterMove(steps) { if (!steps) return; if (run.stuck && steps.some((s) => s.t !== 'stuck')) { if (!steps.some((s) => s.t === 'stuck')) { run.stuck = false; unhint('stuck'); $$('.pw').forEach((b) => b.classList.remove('nudge')); } } save.stats.pieces++; dareTick(); checkAch(); }
function power(k) {
  const g = run?.g; if (!g || g.over || !g.powers[k] || !view.idle) return; audio.unlock();
  if (k === 'swap') { const s = g.usePower('swap'); if (s) { audio.sfx('whoosh', { gain: 0.5 }); run.stuck = false; unhint('stuck'); view.play(s); afterMove(s); refresh(); } return; }
  view.tool = view.tool === k ? null : k; view.toolCell = null; audio.sfx('turn', { gain: 0.3 }); if (view.tool) hint(k === 'hammer' ? 'Tap anything on the glowing layer to smash it' : 'Tap an empty square to fill it', 'tool'); else unhint('tool'); refresh();
}
function useTool(px, py) { const c = view.cellAt(px, py), k = view.tool; if (!c) { view.tool = null; unhint('tool'); refresh(); return; } const s = run.g.usePower(k, c.x, c.y, c.z); if (!s) { audio.sfx('deny', { gain: 0.3 }); return; } view.tool = null; view.toolCell = null; unhint('tool'); view.play(s); afterMove(s); refresh(); }
const STATK = ['magma', 'gears', 'gifts', 'rockets', 'hours', 'storms', 'spores', 'flicks', 'frosts', 'gems', 'ice', 'vines', 'holes', 'bubbles', 'bombs', 'layers', 'perfect'];
function checkAch() { if (run?.dev) return; const g = run?.g, st = save.stats; if (g) { for (const k of STATK) { st[k] += g.stats[k] - run.before[k]; run.before[k] = g.stats[k]; } st.bestCombo = Math.max(st.bestCombo, g.bestCombo); st.multi = Math.max(st.multi, g.stats.maxMulti); } const sk = new Set(save.skinsSeen || []); for (const a of ACH) if (!save.ach[a.id] && a.ok(save)) { save.ach[a.id] = Date.now(); toast('star', a.name, a.how); } for (const s of SKINS) if (s.id && s.ok(save) && !save.seen['skin' + s.id]) { save.seen['skin' + s.id] = 1; toast('skin', `${s.name} blocks unlocked`, 'Pick them under Block styles'); } persist(); }

function winLevel(s) {
  const r = run, g = r.g, st = starsFor(r.l, g.moves), prev = save.levels[r.id] || {}, rec = !r.dev && !!prev.score && g.score > prev.score; if (!r.dev) save.levels[r.id] = { stars: Math.max(st, prev.stars || 0), score: Math.max(g.score, prev.score || 0), moves: Math.min(g.moves, prev.moves || 999) }; reportProgress(); checkAch(); unhint(); refresh();
  buzz([30, 40, 30, 40, 80]); const on = r.l.idx === 19 && !r.l.fest && nextLevel(r.id); banner(r.l.idx === 19 ? 'WORLD CLEARED' : r.l.boss ? 'BOSS BEATEN' : 'LEVEL CLEAR', on ? `Next stop: ${WORLDS[on.world].name}` : s.left ? `${s.left} pieces to spare` : '', 'gold', 1.9); stage.auto = 0.5; view.finale(() => { if (run === r) results({ win: true, stars: st, rec }); });
}
function endRun(why) { const r = run, g = r.g; checkAch(); unhint(); refresh(); audio.lose(); stage.desatT = 0.75; stage.shake = 0.5; banner(why === 'moves' ? 'OUT OF PIECES' : 'NO ROOM LEFT', '', 'lvl', 1.8); setTimeout(() => { if (run !== r) return; let rec = false, rank = -1; if (r.kind !== 'level' && !r.dev) { ({ record: rec, rank } = addScore(r.key, g.score, { level: g.level })); if (r.kind === 'daily' && save.daily.last !== r.date) { const y = new Date(); y.setDate(y.getDate() - 1); const ys = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`; save.daily = { last: r.date, streak: save.daily.last === ys ? save.daily.streak + 1 : 1 }; } checkAch(); } results({ win: false, why, rec, rank }); }, 1900); }
function results({ win, stars = 0, rec, why, rank }) {
  const r = run, g = r.g, lvl = r.kind === 'level', c = el(`<div class="card res"><h2>${lvl ? (win ? r.l.name : 'So close!') : r.label}</h2>${lvl && win ? `<div class="stars">${I.star.repeat(3)}</div>` : lvl ? `<p style="margin:10px 0 4px">${why === 'moves' ? 'You ran out of pieces.' : 'Nothing fits any more.'} ${Object.entries(r.l.g).filter(([k, v]) => g.goalValue(k) < v).map(([k, v]) => `${fmt(v - g.goalValue(k))} ${{ layers: 'layers', gems: 'gems', ice: 'ice blocks', vines: 'vines', bubbles: 'bubbles', holes: 'black holes', bombs: 'bombs', magma: 'magma blocks', gears: 'gear blocks', gifts: 'presents', rockets: 'rockets', hours: 'hourglasses', storms: 'storm blocks', spores: 'spores', flicks: 'flicker blocks', frosts: 'frost hearts', score: 'points', combo: 'combo steps' }[k]} to go.`).join(' ')}</p>` : ''}<div class="total">0</div>${rec ? '<div class="rec">New Record!</div>' : lvl ? '' : `<p>${rank >= 0 ? `Number ${rank + 1} on your board.` : ''} Best ${fmt(best(r.key))}</p>`}<div class="facts"><div><b>${g.stats.layers}</b>layers</div><div><b>${g.bestCombo}×</b>best combo</div><div><b>${g.moves}</b>pieces</div>${g.stats.gems ? `<div><b>${g.stats.gems}</b>gems</div>` : ''}${r.kind === 'daily' ? `<div><b>${save.daily.streak}</b>day streak</div>` : ''}</div><div class="acts"></div></div>`), s = sheet(c); s.classList.add('win');
  countUp($('.total', c), 0, g.score, 1100); const a = $('.acts', c), nl = lvl ? nextLevel(r.id) : null, more = !!nl; if (win && lvl && !more && !r.l.fest) $('.total', c).before(el(`<p style="margin:8px 0">That was level ${MAIN_LEVELS}, the last one. A new cube waits for you every day.</p>`)); if (win && more) a.append(btn('main', `Next level ${I.next}`, () => { if (nl.world !== r.l.world) map(nl.world); else startLevel(nl.id); })); a.append(btn(win && more ? '' : 'main', `${I.retry} ${win ? 'Replay' : 'Try again'}`, r.again), btn('', lvl ? `${I.map} Map` : `${I.home} Menu`, lvl ? () => map(r.l.world) : title)); $('button', a).focus({ preventScroll: true });
  if (win) { $$('.stars svg', c).forEach((n, i) => { if (i < stars) setTimeout(() => { if (!n.isConnected) return; n.classList.add('on'); audio.star(i); stage.shake = 0.3; if (i === 2) confetti(140); }, 450 + i * 380); }); if (r.l.boss) { confetti(220); platform.happy(); } }
  if (rec) { platform.happy(); confetti(260); setTimeout(() => { audio.fanfare(); confetti(160); }, 600); }
}
function pause() { if (screen !== 'play' || $('.sheet') || !run || run.g.over) return; view.drag && cancelDrag(); const c = el(`<div class="card"><h2>Paused</h2><p style="margin:6px 0 18px">${run.label}</p><div class="menu" style="width:100%;grid-template-columns:1fr"></div></div>`), back = () => { s.close(); if (platform.resumeBreak) adBreak(() => {}); }, s = sheet(c, back), m = $('.menu', c); m.append(btn('main', `${I.play} Resume`, back), btn('', `${I.retry} Restart`, () => run.again()), btn('', `${I.gear} Settings`, () => { s.close(); settings(true); }));
  if (run.kind === 'level') m.append(btn('', `${I.map} Level map`, () => map(run.l.world))); else m.append(btn('', `${I.home} End run and save score`, () => { s.close(); run.g.concede(); endRun('stuck'); })); if (run.kind === 'level') m.append(btn('', `${I.home} Main menu`, title)); }

// ------------------------------------------------------------------ input
const canvas = $('#gl'); let ptr = null;
const slotAt = (x, y) => $$('.slot').findIndex((s) => { const r = s.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; });
const blocked = () => screen !== 'play' || !run || run.g.over || $('.sheet');
addEventListener('pointerdown', (e) => {
  if (e.target.closest?.('button,input,.slider,.sheet')) return;
  if (view.drag) { if (e.button === 2) { view.rotateDrag(); } else if (ptr?.touch && e.pointerId !== ptr.id) view.rotateDrag('tip'); else if (ptr?.carry) { finishDrag(); } return; }
  if (screen === 'play' && !blocked()) {
    const i = slotAt(e.clientX, e.clientY); if (i >= 0) { if (run.g.tray[i]) { if (e.button === 2) { rotateSlot(i); return; } ptr = { id: e.pointerId, slot: i, x: e.clientX, y: e.clientY, t: performance.now(), touch: e.pointerType === 'touch' }; } return; }
    if (view.tool) { useTool(e.clientX, e.clientY); return; }
  }
  if (screen !== 'map' && !$('.sheet')) ptr = { id: e.pointerId, orbit: true, x: e.clientX, y: e.clientY };
});
function rotateSlot(i, how) { if (!run.g.tray[i]) return; view.turnPiece(i, how); if (how) { save.seen.tilt = 1; unhint('tilt'); } coach('rotate'); }
addEventListener('pointermove', (e) => {
  if (screen === 'play') { view.hoverSlot = view.drag ? -1 : slotAt(e.clientX, e.clientY); if (view.tool) view.toolCell = (() => { const c = view.cellAt(e.clientX, e.clientY); return c ? { ...c, id: run.g.at(c.x, c.y, c.z)?.id } : null; })(); }
  if (worlds.theme?.water && performance.now() - (stage._wt || 0) > 24) { stage._wt = performance.now(); const sp = Math.min(1, Math.hypot(e.movementX || 0, e.movementY || 0) / 26); if (sp > 0.02) stage.water.drop(e.clientX / innerWidth, 1 - e.clientY / innerHeight, 0.022, 0.08 + sp * 0.16); }
  if (!ptr || (e.pointerId !== ptr.id && !ptr.carry)) return;
  if (ptr.orbit) { const dx = e.clientX - ptr.x, dy = e.clientY - ptr.y; ptr.x = e.clientX; ptr.y = e.clientY; stage.tyaw = null; stage.yaw -= dx * 0.008; stage.vyaw = -dx * 0.22; stage.pitch = Math.max(0.5, Math.min(1.42, stage.pitch + dy * 0.005)); return; }
  if (ptr.slot !== undefined && !view.drag) { if (blocked()) { ptr = null; return; } if (Math.hypot(e.clientX - ptr.x, e.clientY - ptr.y) > 7) { if (view.startDrag(ptr.slot, e.clientX, e.clientY, ptr.touch)) { document.body.style.cursor = 'grabbing'; syncFits(); } else ptr = null; } return; }
  if (view.drag) { view.moveDrag(e.clientX, e.clientY); if (ptr.touch) { const sl = $('.slider').getBoundingClientRect(); if (e.clientX > sl.left - 4 && e.clientY > sl.top && e.clientY < sl.bottom) { const s = $$('.seglay').find((q) => { const r = q.getBoundingClientRect(); return e.clientY >= r.top && e.clientY <= r.bottom; }); if (s) view.setActive(+s.dataset.y); } } }
});
function finishDrag() { const s = view.drop(); ptr = null; document.body.style.cursor = ''; syncFits(); if (s) { coach('place'); afterMove(s); } refresh(); }
function cancelDrag() { const d = view.drag; if (d) { view.drag = null; view.fits = null; view.trayFx[d.slot] = { in: 1 }; } ptr = null; document.body.style.cursor = ''; syncFits(); }
addEventListener('pointerup', (e) => { if (!ptr || ptr.carry || e.pointerId !== ptr.id) return; if (view.drag) { finishDrag(); return; } if (ptr.slot !== undefined && !blocked()) rotateSlot(ptr.slot); ptr = null; });
addEventListener('pointercancel', cancelDrag); addEventListener('contextmenu', (e) => e.preventDefault()); addEventListener('blur', () => { if (view.drag) cancelDrag(); });
/** The phone's back button does what Escape does; on the results it goes to the menu or the map, and on the main menu it puts the app away. */
platform.onaway = (away) => { if (away && view.drag) cancelDrag(); if (audio.ctx) audio.ctx[away ? 'suspend' : 'resume'](); };
platform.onback = () => { const sh = $$('.sheet').at(-1); if (ad.on) return; if (!sh && screen === 'title') platform.leave(); else if (sh && !sh.esc) { if (run?.g.over) { if (run.kind === 'level') map(run.l.world); else title(); } } else dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); };
function syncFits() { document.body.classList.toggle('drag', !!view.drag); $$('.seglay').forEach((s) => s.classList.toggle('fit', !!view.fits?.[+s.dataset.y])); }
let wheelT = 0; addEventListener('wheel', (e) => { if (!e.target.closest?.('.sheet,.worlds')) e.preventDefault(); if (blocked() || Math.abs(e.deltaY) < 4) return; const n = performance.now(); if (n - wheelT < 90) return; wheelT = n; view.setActive(view.active + (e.deltaY < 0 ? 1 : -1)); }, { passive: false });
let mouse = { x: innerWidth / 2, y: innerHeight / 2 }; addEventListener('pointermove', (e) => { mouse = { x: e.clientX, y: e.clientY }; }, { capture: true });
addEventListener('keydown', (e) => {
  if (ad.on) { e.preventDefault(); return; } const sh = $$('.sheet').at(-1), k0 = e.key.toLowerCase(); if (e.key === 'Escape') { if (view.drag) cancelDrag(); else if (view.tool) { view.tool = null; unhint('tool'); refresh(); } else if (sh) sh.esc?.(); else if (screen === 'play') pause(); else if (screen === 'map') title(); return; }
  if (k0 === 'p') { if (sh) { if ($('h2', sh)?.textContent === 'Paused') sh.esc(); } else pause(); return; }
  if (/^(Arrow| $)/.test(e.key) && !e.target.closest?.('input,button')) e.preventDefault(); // the page around the game must not scroll
  if (blocked() || e.repeat && !/Arrow/.test(e.key)) return; const k = e.key.toLowerCase();
  if (k === 'arrowup' || k === 'w') { view.setActive(view.active + 1); e.preventDefault(); } else if (k === 'arrowdown' || k === 's') { view.setActive(view.active - 1); e.preventDefault(); } else if (k === 'q' || k === 'arrowleft') stage.tyaw = (stage.tyaw ?? stage.yaw) - Math.PI / 2; else if (k === 'e' || k === 'arrowright') stage.tyaw = (stage.tyaw ?? stage.yaw) + Math.PI / 2;
  else if (/^[rfg]$/.test(k) || (k === ' ' && e.target === document.body)) { const how = { f: 'tip', g: 'roll' }[k]; if (view.drag) view.rotateDrag(how); else if (view.hoverSlot >= 0) rotateSlot(view.hoverSlot, how); e.preventDefault(); } else if (/^[1-3]$/.test(k)) { if (view.drag) cancelDrag(); if (view.startDrag(+k - 1, mouse.x, mouse.y, false)) { ptr = { carry: true }; syncFits(); } } else if (k === 'z') power('hammer'); else if (k === 'x') power('prism'); else if (k === 'c') power('swap');
});

// ------------------------------------------------------------------ layout: the cube always fits the space the HUD leaves free
function layout() {
  const W = innerWidth, H = innerHeight, small = W <= 700 && H > 520;
  if (screen === 'play') { const t = $('.top').getBoundingClientRect(), s = $('.slider').getBoundingClientRect(), l = $('.left .pw').getBoundingClientRect(), tr = $('.tray').getBoundingClientRect(), sc = $('.sc').getBoundingClientRect(), topY = small ? t.bottom : sc.bottom, x = l.right + (small ? 2 : 24), y = topY + (H < 520 ? 2 : 10); stage.rect = { x, y, w: Math.max(80, s.left - x - (small ? 2 : 24)), h: Math.max(80, tr.top - y - (H < 520 ? 8 : 14)) }; view.slots = $$('.slot').map((q) => { const r = q.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * 0.54, size: Math.min(r.width, r.height * 1.12) * 0.77 }; }); }
  else if (screen === 'map') stage.rect = small ? { x: 0, y: H * 0.2, w: W, h: H * 0.7 } : { x: 0, y: H * 0.46, w: W * 0.3, h: H * 0.5 }; else stage.rect = small ? { x: W * 0.06, y: H * 0.27, w: W * 0.88, h: H * 0.36 } : H < 520 ? { x: W * 0.56, y: 10, w: W * 0.42, h: H - 20 } : { x: W * 0.44, y: H * 0.1, w: W * 0.54, h: H * 0.8 };
  worlds.bare = screen === 'map' && (small || H < 520); view.updateBox();
}
stage.onresize = () => { layout(); if (screen === 'map') drawPath(); };

// ------------------------------------------------------------------ loop
let last = performance.now(), frames = 0, pausedNow = false;
function frame(now) {
  requestAnimationFrame(frame); const ms = now - last; last = now; const dt = Math.min(0.05, ms / 1000); frames++;
  if (ad.on) return; // nothing to draw behind an ad
  try {
    signal(); breather(); pausedNow = screen === 'play' && !!$('.sheet .card') && !run?.g.over; attractTick(dt); stage.updateCamera(dt); worlds.update(dt, audio.beat()); view.update(dt); fx.update(dt); stage.render(dt); stage.adapt(ms);
    if (screen === 'play' && run && run.q !== quarter()) drawMini(); devTick?.();
    const th = $('.thumb'); if (th && run) { const a = $$('.seglay'), h = run.g.h, top = a[0].offsetTop, gap = h > 1 ? a[1].offsetTop - top : 0; th.style.transform = `translateY(${top - 8 + (h - 1 - view.af) * gap}px)`; const s = $('.slider'); if (s.ariaValueNow !== String(view.active + 1)) s.setAttribute('aria-valuenow', view.active + 1); }
    document.documentElement.style.setProperty('--acc', THEMES[worlds.id].accent);
  } catch (e) { if (!frame.err) { frame.err = e; console.error(e); } }
}
title();
Promise.all([document.fonts?.ready, new Promise((r) => setTimeout(r, 350))]).then(() => { loading.classList.add('off'); setTimeout(() => loading.remove(), 700); layout(); S.ready = true; platform.loaded(); reportProgress(); });
const S = { ready: false, platform, ad, stage, view, blocks, worlds, audio, fx, save, persist, title, map, startLevel, startClassic, daily, LEVELS, SONGS, Game, bestMove, refresh, get run() { return run; }, get screen() { return screen; }, get frames() { return frames; }, confetti, results, applySettings, hint: (t) => hint(t, 'dev'), WORLDS, CLASSIC, botMove };
let devTick = null; if (devOn) { window.SLICR = S; const d = makeDev(S); window.dev = d.dev; devTick = d.tick; }
requestAnimationFrame((t) => { last = t; frame(t); });
