// Pure game rules. No rendering, no DOM. Every mutation returns a list of "steps" the view plays back in order.
import { SHAPES, POOLS, weighted, rotateCells, customShape, orientations } from './pieces.js';
import { makeRng } from './rng.js';

export const COLORS = 7;
const DIR4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// Special blocks: the goal (and statistic) each one counts towards.
export const KINDS = { ice: 'ice', bomb: 'bombs', bubble: 'bubbles', vine: 'vines', hole: 'holes', magma: 'magma', gear: 'gears', gift: 'gifts', rocket: 'rockets', hour: 'hours', storm: 'storms', spore: 'spores', flick: 'flicks', frost: 'frosts' };
const CARRIED = ['bomb', 'ice', 'bubble', 'magma', 'gear', 'gift', 'rocket', 'hour', 'storm', 'spore', 'flick', 'frost']; // kinds that can arrive inside a piece

// Footprints: a layer only has to fill the cells marked here.
export const FOOTPRINTS = {
  square: () => true,
  round: (x, z, n) => !((x === 0 || x === n - 1) && (z === 0 || z === n - 1)),
  ring: (x, z, n) => { const a = Math.floor((n - 1) / 2), b = Math.ceil((n - 1) / 2); return !(x >= a && x <= b && z >= a && z <= b); },
  plus: (x, z, n) => { const k = n >= 6 ? 2 : 1; return (x >= k && x < n - k) || (z >= k && z < n - k); },
  diamond: (x, z, n) => Math.abs(x - (n - 1) / 2) + Math.abs(z - (n - 1) / 2) <= n / 2 + 0.1,
  ell: (x, z, n) => !(x >= Math.ceil(n / 2) && z < Math.floor(n / 2)),
  hourglass: (x, z, n) => { const m = Math.floor(n / 2); return !((x === 0 || x === n - 1) && (n % 2 ? z === m : z === m || z === m - 1)); },
  steps: (x, z, n) => x + z >= 2 && x + z <= 2 * n - 4,
  shoe: (x, z, n) => !(z < Math.ceil(n / 2) && x >= Math.floor((n - 1) / 2) && x <= Math.ceil((n - 1) / 2)),
  zed: (x, z, n) => !((x < 2 && z < 2) || (x >= n - 2 && z >= n - 2)),
};

export const isFilled = (c) => !!c && c.k !== 'vine' && c.k !== 'hole' && !c.off; // flicker blocks only count while they are lit

/** Can this shape go into an empty cube of this size at all, turned any way? A long piece in a small cube can not, and must never be dealt. */
const ROOM = new Map();
function roomFor(shape, n, h, foot) {
  const id = [shape, n, h, foot].join(); if (ROOM.has(id)) return ROOM.get(id);
  const free = (x, y, z) => x < n && z < n && y < h && FOOTPRINTS[foot](x, z, n);
  const ok = orientations(SHAPES[shape].rots[0]).some(({ cells }) => { for (let y = 0; y < h; y++) for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) if (cells.every(([a, b, c]) => free(x + a, y + b, z + c))) return true; return false; });
  ROOM.set(id, ok); return ok;
}

export class Game {
  /**
   * cfg: n, h, shape, pool, help, guarantee, gemRate, bombRate, iceRate, bubbleRate,
   *      goals {type: amount}, moves, preset(game), vineEvery, vineGrow, vineCap, holeEvery, powers, ramp
   */
  constructor(cfg, seed = (Math.random() * 2 ** 32) >>> 0) {
    this.cfg = { pool: 'easy', help: 0.6, gemRate: 0, bombRate: 0, iceRate: 0, bubbleRate: 0, magmaRate: 0, gearRate: 0, giftRate: 0, rocketRate: 0, magmaEvery: 0, gearEvery: 0, rescues: 0, shape: 'square', vineEvery: 0, vineGrow: 1, vineCap: 99, holeEvery: 0, goals: null, moves: 0, ramp: false, levelStep: 3, levelPieces: 12, helpDrop: 0.07, poolSpan: 8, mercyDrop: 1, dripFrom: 4, dripEvery: 9, dripGrow: 5, ...cfg };
    this.n = cfg.n; this.h = cfg.h ?? cfg.n;
    this.seed = seed; this.rng = makeRng(seed);
    const n = this.n, fp = FOOTPRINTS[this.cfg.shape];
    this.mask = Array.from({ length: n * n }, (_, i) => !!fp(i % n, Math.floor(i / n), n));
    this.area = this.mask.filter(Boolean).length;
    this.grid = new Array(n * n * this.h).fill(null);
    this.nextId = 1;
    this.score = 0; this.moves = 0; this.clears = 0; this.level = 1;
    this.combo = 0; this.comboLeft = 0; this.bestCombo = 0;
    this.comboWindow = Math.round(this.area / 3.6) + 1;
    this.charge = 0; this.surge = 0;
    this.rescues = this.cfg.rescues ? this.cfg.rescues - (seed & 1) : 0; this.rescuedAt = -99; // lifelines left this game
    this.powers = { hammer: 1, prism: 1, swap: 1, ...(cfg.powers || {}) };
    this.stats = { gems: 0, ice: 0, vines: 0, holes: 0, bubbles: 0, bombs: 0, magma: 0, gears: 0, gifts: 0, rockets: 0, hours: 0, storms: 0, spores: 0, flicks: 0, frosts: 0, lines: 0, layers: 0, perfect: 0, maxMulti: 0, cells: 0 };
    this.dark = false; // flicker blocks are switched off
    this.over = null; // 'win' | 'stuck' | 'moves'
    this.tray = [null, null, null];
    this.cfg.preset?.(this);
    this.deal();
  }

  // ---------- grid helpers
  i(x, y, z) { return (y * this.n + z) * this.n + x; }
  inside(x, y, z) { return x >= 0 && z >= 0 && y >= 0 && x < this.n && z < this.n && y < this.h && this.mask[z * this.n + x]; }
  at(x, y, z) { return this.inside(x, y, z) ? this.grid[this.i(x, y, z)] : undefined; }
  put(x, y, z, cell) {
    const c = { id: this.nextId++, c: 0, k: 'block', hp: 1, gem: false, ...cell, x, y, z };
    if (c.k === 'hour') c.t0 = c.t ??= this.cfg.hourLife || 9;
    if (c.k === 'flick') c.off = this.dark;
    this.grid[this.i(x, y, z)] = c;
    return c;
  }
  remove(c) { this.grid[this.i(c.x, c.y, c.z)] = null; }
  *layer(y) { for (let z = 0; z < this.n; z++) for (let x = 0; x < this.n; x++) if (this.mask[z * this.n + x]) yield [x, z, this.grid[this.i(x, y, z)]]; }
  layerCount(y) { let c = 0; for (const [, , v] of this.layer(y)) if (isFilled(v)) c++; return c; }
  layerBlocked(y) { for (const [, , v] of this.layer(y)) if (v && !isFilled(v)) return true; return false; }
  freeCells() { const o = []; for (let y = 0; y < this.h; y++) for (const [x, z, v] of this.layer(y)) if (!v) o.push([x, y, z]); return o; }
  isEmpty() { return this.grid.every((c) => !c); }

  canPlace(cells, x, y, z) {
    for (const [cx, cy, cz] of cells) if (!this.inside(x + cx, y + cy, z + cz) || this.grid[this.i(x + cx, y + cy, z + cz)]) return false;
    return true;
  }
  /** Does this piece fit on layer y in any rotation? */
  fitsLayer(piece, y) {
    for (const cells of SHAPES[piece.shape].rots) {
      for (let z = 0; z < this.n; z++) for (let x = 0; x < this.n; x++) if (this.canPlace(cells, x, y, z)) return true;
    }
    return false;
  }
  fitsAnywhere(piece) { for (let y = 0; y < this.h; y++) if (this.fitsLayer(piece, y)) return true; return false; }
  anyMove() { return this.tray.some((p) => p && this.fitsAnywhere(p)); }

  // ---------- the very first game
  /**
   * How hard a first game is being brought to its end, 0..1. A new player's first game is staged (cfg.debut): generous up to
   * debut.ease points, then ever less kind until debut.full, so that it is over in a few minutes, below debut.cap.
   * Every later game is dealt by the ordinary rules.
   */
  get squeeze() { const d = this.cfg.debut; return d ? Math.max(0, Math.min(1, Math.max((this.score - d.ease) / (d.full - d.ease), (this.moves - d.pieces) / 12))) : 0; }
  /** The least helpful shapes that could be dealt. At least one of the three always fits, unless nothing does. */
  toughTrio() {
    const r = this.rng, s = this.squeeze, fits = {}, hard = {};
    for (const [k, w] of Object.entries(POOLS.hard)) if (SHAPES[k].rots.some((c) => c.every(([x, y, z]) => x < this.n && y < this.h && z < this.n))) hard[k] = w + SHAPES[k].size;
    const open = (k) => (fits[k] ??= this.fitsAnywhere({ shape: k }));
    return [0, 1, 2].map(() => {
      if (r() > 0.35 + s * 0.65) return weighted(r, this.pool());
      let worst = null, low = Infinity;
      for (let i = 0; i < 4 + s * 6; i++) { const k = weighted(r, hard), v = (open(k) ? this.fitScore(k) : -1) + r() * 0.3; if (v < low) { low = v; worst = k; } }
      return worst;
    });
  }

  // ---------- dealing
  makePiece(shape) {
    const r = this.rng, s = SHAPES[shape], c = this.cfg;
    const turns = r.int(4);
    let cells = s.rots[0];
    for (let i = 0; i < turns; i++) cells = rotateCells(cells);
    const extras = cells.map(() => {
      const e = { k: 'block', gem: false };
      if (r() < c.gemRate) e.gem = true;
      return e;
    });
    const special = (k) => { const e = extras[r.int(extras.length)]; if (e.k === 'block') { e.k = k; e.gem = false; } };
    const lv = this.cfg.ramp ? Math.min(1, (this.level - 1) / 4) : 1;
    for (const k of CARRIED) if (c[k + 'Rate'] && r() < c[k + 'Rate'] * lv) special(k);
    return { shape, cells, color: r.int(COLORS), extras, uid: this.nextId++ };
  }
  get help() { return this.cfg.ramp ? Math.max(0, this.cfg.help - (this.level - 1) * this.cfg.helpDrop) : this.cfg.help; }

  /** How nicely can this shape land right now? Rewards finishing layers and snug fits. */
  fitScore(shape) {
    let best = -1;
    for (let y = 0; y < this.h; y++) {
      const have = this.layerCount(y);
      if (have === this.area) continue;
      for (const cells of SHAPES[shape].rots) {
        const here = cells.filter((c) => c[1] === 0).length;
        for (let z = 0; z < this.n; z++) for (let x = 0; x < this.n; x++) {
          if (!this.canPlace(cells, x, y, z)) continue;
          let snug = 0, edges = 0;
          for (const [cx, cy, cz] of cells) for (const [dx, dz] of DIR4) {
            if (cells.some((o) => o[0] === cx + dx && o[1] === cy && o[2] === cz + dz)) continue;
            edges++;
            const nb = this.at(x + cx + dx, y + cy, z + cz + dz);
            if (nb !== null) snug++;
          }
          const s = snug / edges * 2 + (have + here) / this.area + (have + here === this.area ? 2.2 : 0) + cells.length * 0.05;
          if (s > best) best = s;
        }
      }
    }
    return best;
  }
  /** Share of the current pool that still fits somewhere, 0..1. */
  mobility() { let all = 0, ok = 0; for (const [s, w] of Object.entries(this.pool())) { all += w; if (this.fitsAnywhere({ shape: s })) ok += w; } return ok / all; }
  /** The pieces that would finish the nearly-full layer that is quickest to finish, or null. */
  perfectFit(slots) {
    let best = null;
    for (let y = 0; y < this.h; y++) {
      const gaps = []; let blocked = false;
      for (const [x, z, c] of this.layer(y)) if (!c) gaps.push([x, y, z]); else if (!isFilled(c)) blocked = true;
      if (blocked || !gaps.length) continue;
      const groups = [], left = new Set(gaps.map((g) => g.join()));
      for (const g of gaps) {
        if (!left.delete(g.join())) continue;
        const part = [g];
        for (let i = 0; i < part.length; i++) for (const [dx, dz] of DIR4) { const q = [part[i][0] + dx, y, part[i][2] + dz]; if (left.delete(q.join())) part.push(q); }
        groups.push(part);
      }
      if (groups.length > slots || groups.some((p) => p.length > 7)) continue;
      const cost = groups.length * 20 + gaps.length;
      if (!best || cost < best.cost) best = { cost, y, groups };
    }
    return best;
  }
  /** Endless modes watch the cube: when the end is near, a few times per game, the next piece is cut to fit. */
  rescue(slots) {
    if (this.rescues <= 0 || this.squeeze || this.moves - this.rescuedAt < 10) return false;
    const fit = this.perfectFit(slots.length);
    if (!fit) return false;
    fit.groups.forEach((cells, i) => {
      const shape = customShape(cells), m = [0, 1, 2].map((k) => Math.min(...cells.map((c) => c[k])));
      this.tray[slots[i]] = { shape, cells: cells.map((c) => c.map((v, k) => v - m[k])), color: 3, extras: cells.map(() => ({ k: 'star', gem: false })), uid: this.nextId++, lifeline: true };
    });
    this.rescues--; this.rescuedAt = this.moves; this.saved = { t: 'rescue', y: fit.y, slots: slots.slice(0, fit.groups.length) };
    return true;
  }
  /** Deals and reports it, plus the lifeline if one was handed out. */
  dealInto(steps, extra = {}) { this.saved = null; this.deal(); steps.push({ t: 'deal', ...extra }); if (this.saved) steps.push(this.saved); }
  deal() {
    const pool = this.pool(), debut = this.cfg.debut, squeeze = this.squeeze;
    const r = this.rng, memo = {}, worth = (s) => (memo[s] ??= this.fitScore(s));
    const draw = () => {
      if (r() >= (debut ? 0.9 : this.help)) return weighted(r, pool);
      let best = null, bs = -Infinity;
      for (let k = 0; k < 5; k++) {
        const s = weighted(r, pool), v = worth(s) + r() * 0.5;
        if (v > bs) { bs = v; best = s; }
      }
      return best;
    };
    let pick = null;
    const tries = squeeze ? 0 : debut ? 12 : this.cfg.ramp ? Math.max(1, 10 - this.level * this.cfg.mercyDrop) : 12;
    for (let t = 0; t < tries; t++) {
      pick = [draw(), draw(), draw()];
      if (new Set(pick).size === 1) continue;
      if (this.sequenceFits(pick)) break;
    }
    if (squeeze) pick = this.toughTrio();
    if (!pick.some((s) => this.fitsAnywhere({ shape: s }))) {
      const ok = Object.keys(pool).filter((s) => this.fitsAnywhere({ shape: s }));
      if (ok.length) pick[r.int(3)] = r.pick(ok);
    }
    this.tray = pick.map((s) => this.makePiece(s));
    if (this.rescues > 0 && this.grid.filter(Boolean).length > this.area * this.h * 0.66 && this.mobility() < 0.3) this.rescue([1, 0, 2]);
    // goals can never run dry: if the cube no longer holds enough gems/ice/bombs/bubbles, the next pieces bring some
    for (const [type, kind] of [['gems', ''], ...CARRIED.map((k) => [KINDS[k], k])]) {
      let need = this.missing(type);
      for (const p of this.tray) {
        if (need <= 0) break;
        const e = p.extras[r.int(p.extras.length)];
        if (e.k !== 'block' || e.gem) continue;
        if (!kind) e.gem = true; else e.k = kind;
        need--;
      }
    }
  }
  /** How many more of a goal item are needed than are still in play. */
  missing(type) {
    const goal = this.cfg.goals?.[type];
    if (!goal) return 0;
    const is = type === 'gems' ? (c) => c.gem : (c) => KINDS[c.k] === type;
    const have = this.grid.filter((c) => c && is(c)).length + this.tray.reduce((n, p) => n + (p ? p.extras.filter(is).length : 0), 0);
    return goal - this.goalValue(type) - have;
  }
  /** The current shape mix, without anything too big for this cube. */
  pool() { return Object.fromEntries(Object.entries(this.mix()).filter(([s]) => roomFor(s, this.n, this.h, this.cfg.shape))); }
  /** In endless modes it slides from the gentle pool to the tough one as levels go up. */
  mix() {
    const a = typeof this.cfg.pool === 'string' ? POOLS[this.cfg.pool] : this.cfg.pool;
    if (!this.cfg.poolHard) return a;
    const b = POOLS[this.cfg.poolHard], k = Math.min(1, (this.level - 1) / this.cfg.poolSpan), out = {};
    for (const s of new Set([...Object.keys(a), ...Object.keys(b)])) { const w = (a[s] || 0) * (1 - k) + (b[s] || 0) * k; if (w > 0.01) out[s] = w; }
    return out;
  }
  /** Rough check that the trio can all be placed one after another (ignores clears, so it errs on the kind side). */
  sequenceFits(shapes) {
    const ghost = [];
    const order = shapes.slice().sort((a, b) => SHAPES[b].size - SHAPES[a].size);
    let ok = true;
    outer: for (const s of order) {
      for (let y = 0; y < this.h; y++) for (const cells of SHAPES[s].rots) for (let z = 0; z < this.n; z++) for (let x = 0; x < this.n; x++) {
        if (this.canPlace(cells, x, y, z)) {
          for (const [cx, cy, cz] of cells) { const i = this.i(x + cx, y + cy, z + cz); this.grid[i] = { k: 'ghost' }; ghost.push(i); }
          continue outer;
        }
      }
      ok = false; break;
    }
    for (const i of ghost) this.grid[i] = null;
    return ok;
  }
  /** axis: 'y' spins on the spot, 'x' tips, 'z' rolls. */
  rotate(slot, axis = 'y', n = 1) { const p = this.tray[slot]; if (p) p.cells = rotateCells(p.cells, axis, n); return p; }

  // ---------- scoring
  add(pts) { return this.bonus(Math.round(pts * (this.surge > 0 ? 2 : 1))); }
  /** Adds points as they are. A first game closes in on its cap without ever reaching it. */
  bonus(p) { const d = this.cfg.debut; if (d) p = Math.min(p, Math.max(0, Math.floor((d.cap - this.score) * 0.3))); this.score += p; return p; }
  addCharge(v) { if (this.surge <= 0 && !this.squeeze) this.charge = Math.min(100, this.charge + v); }

  // ---------- turns
  place(slot, x, y, z) {
    const p = this.tray[slot];
    if (this.over || !p || !this.canPlace(p.cells, x, y, z)) return null;
    const steps = [];
    const cells = p.cells.map(([cx, cy, cz], i) => {
      const e = p.extras[i];
      return this.put(x + cx, y + cy, z + cz, { c: p.color, k: e.k, gem: e.gem, hp: e.k === 'ice' ? 2 : 1, fresh: true });
    });
    this.tray[slot] = null;
    this.stats.cells += cells.length;
    steps.push({ t: 'place', slot, cells: cells.map((c) => ({ ...c })), pts: this.add(cells.length * 10) });
    this.moves++;
    this.turn(steps, cells);
    return steps;
  }

  turn(steps, placed) {
    const before = this.clears;
    this.feedHoles(steps, placed);
    this.checkLines(steps, placed);
    this.resolve(steps);
    if (this.clears === before) {
      if (this.comboLeft > 0 && --this.comboLeft === 0) { if (this.combo > 1) steps.push({ t: 'comboEnd', combo: this.combo }); this.combo = 0; }
    } else this.comboLeft = this.comboWindow;
    if (this.surge > 0 && --this.surge === 0) steps.push({ t: 'surge', on: false });
    if (this.charge >= 100) {
      this.charge = 0; this.surge = 6;
      const k = this.rng.pick(['hammer', 'prism', 'swap']);
      this.powers[k]++;
      steps.push({ t: 'surge', on: true, power: k });
    }
    if (this.checkGoals(steps)) return;
    this.hazards(steps);
    if (this.over || this.checkGoals(steps)) return;
    const c = this.cfg;
    if (c.ramp) { // level up every few clears, or every so many pieces, so careful play cannot hold the pressure off
      const lv = Math.max(this.level, 1 + Math.floor(this.clears / c.levelStep), 1 + Math.floor(this.moves / c.levelPieces));
      if (lv > this.level) { this.level = lv; steps.push({ t: 'level', level: lv }); }
    }
    if (this.cfg.moves && this.moves >= this.cfg.moves) { this.over = 'moves'; steps.push({ t: 'lose', why: 'moves' }); return; }
    if (this.tray.every((t) => !t)) this.dealInto(steps);
    this.checkStuck(steps);
  }
  checkStuck(steps) {
    if (this.over || this.anyMove()) return;
    // never end a game in the dark: the lights come on early, which may slice something
    const off = this.dark ? this.grid.filter((v) => v?.off) : [];
    if (off.length) { this.dark = false; for (const v of off) v.off = false; steps.push({ t: 'flick', on: true, ids: off.map((v) => v.id) }); this.resolve(steps); if (this.checkGoals(steps) || this.anyMove()) return; }
    if (this.powers.hammer || this.powers.swap || (this.powers.prism && this.grid.some((c, i) => !c && this.mask[i % (this.n * this.n)]))) { steps.push({ t: 'stuck' }); return; }
    const open = [0, 1, 2].sort((a, b) => (this.tray[a] ? 1 : 0) - (this.tray[b] ? 1 : 0)); // empty slots first
    if (this.rescue(open)) { steps.push(this.saved); return; }
    this.over = 'stuck'; steps.push({ t: 'lose', why: 'stuck' });
  }
  /** The player gives up while only power-ups could save them. */
  concede() { if (!this.over) this.over = 'stuck'; }

  feedHoles(steps, placed) {
    const eaten = new Set();
    for (const h of this.grid.filter((c) => c?.k === 'hole')) {
      const near = placed.filter((c) => !eaten.has(c.id) && this.grid[this.i(c.x, c.y, c.z)] === c && c.y === h.y && Math.abs(c.x - h.x) + Math.abs(c.z - h.z) === 1);
      if (!near.length) continue;
      const v = near.find((c) => !c.gem) || near[0];
      eaten.add(v.id); this.destroy(v);
      h.hp--;
      steps.push({ t: 'swallow', hole: { ...h }, block: { ...v } });
      if (h.hp <= 0) {
        h.k = 'star'; h.hp = 1; this.stats.holes++;
        steps.push({ t: 'collapse', hole: { ...h }, pts: this.add(400) });
        placed.push(h);
      }
    }
  }

  checkLines(steps, placed) {
    const lines = [], seen = new Set();
    const run = (y, fixed, axis) => {
      const k = axis + y + '.' + fixed; if (seen.has(k)) return; seen.add(k);
      const cells = [];
      for (let t = 0; t < this.n; t++) {
        const x = axis === 'x' ? t : fixed, z = axis === 'x' ? fixed : t;
        if (!this.mask[z * this.n + x]) continue;
        if (!isFilled(this.grid[this.i(x, y, z)])) return;
        cells.push([x, y, z]);
      }
      if (cells.length >= 3) lines.push(cells);
    };
    for (const c of placed) {
      if (this.grid[this.i(c.x, c.y, c.z)] !== c) continue;
      run(c.y, c.z, 'x'); run(c.y, c.x, 'z');
    }
    if (!lines.length) return;
    const vines = [];
    for (const l of lines) for (const [x, y, z] of l) for (const [dx, dz] of DIR4) {
      const v = this.at(x + dx, y, z + dz);
      if (v?.k === 'vine') { this.remove(v); this.stats.vines++; vines.push({ ...v }); }
    }
    this.stats.lines += lines.length;
    this.addCharge(lines.length * 7);
    steps.push({ t: 'lines', lines, vines, pts: this.add(lines.length * 50 + vines.length * 40) });
  }

  resolve(steps) {
    for (let guard = 0; guard < 12; guard++) {
      const full = [];
      for (let y = 0; y < this.h; y++) if (this.layerCount(y) === this.area) full.push(y);
      if (!full.length) return;
      const hit = new Set(full), bombs = [], queue = full.slice();
      while (queue.length) {
        const y = queue.shift();
        for (const [, , c] of this.layer(y)) if (c?.k === 'bomb') {
          bombs.push({ ...c });
          for (const ny of [y - 1, y + 1]) if (ny >= 0 && ny < this.h && !hit.has(ny)) { hit.add(ny); queue.push(ny); }
        }
      }
      const removed = [], cracked = [], vines = [];
      let gems = 0;
      for (const y of hit) for (const [, , c] of [...this.layer(y)]) {
        if (!c) continue;
        if (c.k === 'ice' && c.hp > 1) { c.hp--; cracked.push({ ...c }); continue; }
        if (this.destroy(c)) gems++;
        (c.k === 'vine' ? vines : removed).push({ ...c });
      }
      // rockets shoot straight up and down, taking their whole column with them, and set off any rocket they meet
      const rockets = removed.filter((c) => c.k === 'rocket');
      for (let i = 0; i < rockets.length; i++) for (let y = 0; y < this.h; y++) {
        const c = this.at(rockets[i].x, y, rockets[i].z);
        if (!c || hit.has(y)) continue;
        if (c.k === 'ice' && c.hp > 1) { c.hp--; cracked.push({ ...c }); continue; }
        if (this.destroy(c)) gems++;
        (c.k === 'vine' ? vines : removed).push({ ...c });
        if (c.k === 'rocket') rockets.push({ ...c });
      }
      // presents: every one holds something good
      const gifts = removed.filter((c) => c.k === 'gift').map((c) => {
        const got = this.rng.pick(['hammer', 'prism', 'swap', 'points', 'points', 'surge']);
        if (got === 'points') this.add(750); else if (got === 'surge') this.addCharge(50); else this.powers[got]++;
        return { ...c, got };
      });
      // vines directly above or below a cleared layer wither too
      for (const y of full) for (const ny of [y - 1, y + 1]) if (ny >= 0 && ny < this.h) for (const [, , c] of [...this.layer(ny)]) if (c?.k === 'vine') { this.destroy(c); vines.push({ ...c }); }

      this.clears += full.length; this.stats.layers += full.length; this.stats.bombs += bombs.length;
      this.stats.maxMulti = Math.max(this.stats.maxMulti, full.length);
      this.combo += full.length + Math.min(2, gems);
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      const layersHit = hit.size;
      const mult = 1 + (this.combo - 1) * 0.5;
      const base = this.area * 25 * full.length * (1 + (full.length - 1) * 0.5) + Math.max(0, removed.length - full.length * this.area) * 20;
      const perfect = this.isEmpty();
      if (perfect) this.stats.perfect++;
      const sand = removed.reduce((n, c) => n + (c.k === 'hour' ? c.t * 40 : 0), 0); // sand left in an hourglass is worth points
      const pts = this.add((base + gems * 500) * mult + vines.length * 40 + sand + (perfect ? 2500 : 0));
      this.addCharge(26 * full.length + gems * 8);
      steps.push({ t: 'clear', layers: [...hit].sort((a, b) => a - b), full, bombs, rockets, gifts, removed, cracked, vines, gems, combo: this.combo, mult, pts, perfect, cascade: guard, layersHit });

      // cleared layers with nothing left in them are taken out, everything above slides down
      const low = Math.min(...hit);
      const gone = [...hit].filter((y) => [...this.layer(y)].every(([, , c]) => !c)).sort((a, b) => b - a);
      const moved = new Map();
      for (const y of gone) {
        const sz = this.n * this.n;
        this.grid.splice(y * sz, sz);
        for (let k = 0; k < sz; k++) this.grid.push(null);
        for (let i = y * sz; i < this.grid.length; i++) { const c = this.grid[i]; if (c) { c.y--; moved.set(c.id, c); } }
      }
      const snap = (m) => [...m.values()].map((c) => ({ id: c.id, x: c.x, y: c.y, z: c.z }));
      if (moved.size) steps.push({ t: 'drop', moves: snap(moved), n: gone.length });

      // bubbles above a cleared layer float up to the highest free cell of their column
      const floats = new Map();
      for (const b of this.grid.filter((c) => c?.k === 'bubble').sort((a, c) => c.y - a.y)) {
        if (b.y < low) continue;
        for (let y = this.h - 1; y > b.y; y--) if (!this.grid[this.i(b.x, y, b.z)]) {
          this.remove(b); b.y = y; this.grid[this.i(b.x, y, b.z)] = b; floats.set(b.id, b); break;
        }
      }
      if (floats.size) steps.push({ t: 'float', moves: snap(floats) });
      // storm blocks: lightning jumps to the fullest layer left and fills up to 3 of its gaps, which can set off the next slice
      for (const s of removed.filter((c) => c.k === 'storm')) {
        let y = -1, most = 0;
        for (let k = 0; k < this.h; k++) { const n = this.layerCount(k), gaps = [...this.layer(k)].some(([, , c]) => !c); if (gaps && n > most) { most = n; y = k; } }
        if (y < 0) break;
        const gaps = this.rng.shuffle([...this.layer(y)].filter(([, , c]) => !c)).slice(0, 3);
        steps.push({ t: 'bolt', y, from: { x: s.x, z: s.z }, cells: gaps.map(([x, z]) => ({ ...this.put(x, y, z, { c: this.rng.int(COLORS) }) })) });
      }
    }
  }
  /** Removes one cell and books it. Returns true when a gem was inside. */
  destroy(c) {
    this.remove(c);
    const s = this.stats;
    if (KINDS[c.k] && c.k !== 'bomb') s[KINDS[c.k]]++; // bombs count when they go off
    if (c.gem) s.gems++;
    return !!c.gem;
  }

  hazards(steps) {
    const c = this.cfg, r = this.rng;
    // a black hole that is completely boxed in starts eating its neighbours, so it can never dead-lock a layer
    if (this.moves % 2 === 0) for (const h of this.grid.filter((v) => v?.k === 'hole')) {
      const nb = DIR4.map(([dx, dz]) => this.at(h.x + dx, h.y, h.z + dz)).filter((v) => v !== undefined);
      const food = nb.filter((v) => v && isFilled(v));
      if (nb.some((v) => v === null) || !food.length) continue;
      this.feedHoles(steps, [food.find((v) => !v.gem && v.k === 'block') || food[0]]);
      this.checkGoals(steps);
      if (this.over) return;
    }
    if (c.vineEvery && this.moves % c.vineEvery === 0) {
      const grown = [];
      for (let g = 0; g < c.vineGrow; g++) {
        const vines = this.grid.filter((v) => v?.k === 'vine');
        if (!vines.length && this.missing('vines') > 0) {
          const free = this.freeCells();
          if (!free.length) break;
          const [x, y, z] = r.pick(free);
          grown.push({ ...this.put(x, y, z, { k: 'vine' }), from: [x, y - 1, z] });
          continue;
        }
        if (!vines.length || vines.length >= c.vineCap) break;
        const opts = [];
        for (const v of vines) for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]]) {
          if (this.at(v.x + dx, v.y + dy, v.z + dz) === null) opts.push([v.x + dx, v.y + dy, v.z + dz, v]);
        }
        if (!opts.length) break;
        const [x, y, z, from] = r.pick(opts);
        const nv = this.put(x, y, z, { k: 'vine' });
        grown.push({ ...nv, from: [from.x, from.y, from.z] });
      }
      if (grown.length) steps.push({ t: 'spread', vines: grown });
    }
    // magma melts its way down through empty squares, one layer at a time
    if (c.magmaEvery && this.moves % c.magmaEvery === 0) {
      const sunk = [];
      for (const m of this.grid.filter((v) => v?.k === 'magma').sort((a, b) => a.y - b.y)) {
        if (m.y === 0 || this.grid[this.i(m.x, m.y - 1, m.z)]) continue;
        this.remove(m); m.y--; this.grid[this.i(m.x, m.y, m.z)] = m; sunk.push({ id: m.id, x: m.x, y: m.y, z: m.z });
      }
      if (sunk.length) { const was = this.clears; steps.push({ t: 'sink', moves: sunk }); this.resolve(steps); if (this.clears > was) this.comboLeft = this.comboWindow; }
    }
    // clockwork: every layer with a gear block in it makes a quarter turn
    if (c.gearEvery && this.moves % c.gearEvery === 0) for (let y = 0; y < this.h; y++) {
      const cells = [...this.layer(y)].map(([, , v]) => v).filter(Boolean);
      if (!cells.some((v) => v.k === 'gear')) continue;
      for (const v of cells) this.remove(v);
      for (const v of cells) { [v.x, v.z] = [this.n - 1 - v.z, v.x]; this.grid[this.i(v.x, y, v.z)] = v; }
      steps.push({ t: 'turn', y, moves: cells.map((v) => ({ id: v.id, x: v.x, y, z: v.z })) });
    }
    const again = (was) => { this.resolve(steps); if (this.clears > was) this.comboLeft = this.comboWindow; };
    // hourglasses run down one grain per piece and crumble when they are empty
    { const gone = []; for (const v of this.grid) if (v?.k === 'hour' && !--v.t) gone.push(v); for (const v of gone) this.remove(v); if (gone.length) steps.push({ t: 'crumble', cells: gone.map((v) => ({ ...v })) }); }
    // spores grow a cap on a free square beside them, but never take the last gap of a layer
    if (c.sporeEvery && this.moves % c.sporeEvery === 0) {
      const cells = [];
      for (const s of r.shuffle(this.grid.filter((v) => v?.k === 'spore')).slice(0, 4)) {
        const free = DIR4.map(([dx, dz]) => [s.x + dx, s.y, s.z + dz]).filter(([x, y, z]) => this.at(x, y, z) === null);
        if (!free.length || [...this.layer(s.y)].filter(([, , v]) => !v).length < 2) continue;
        cells.push({ ...this.put(...r.pick(free), { c: s.c }), from: [s.x, s.y, s.z] });
      }
      if (cells.length) steps.push({ t: 'sprout', cells });
    }
    // frost hearts turn one ordinary block beside them to ice
    if (c.frostEvery && this.moves % c.frostEvery === 0) {
      const cells = [];
      for (const f of r.shuffle(this.grid.filter((v) => v?.k === 'frost')).slice(0, 4)) {
        const near = DIR4.map(([dx, dz]) => this.at(f.x + dx, f.y, f.z + dz)).filter((v) => v?.k === 'block' && !v.gem);
        if (!near.length) continue;
        const v = r.pick(near); v.k = 'ice'; v.hp = 2; cells.push({ ...v, from: [f.x, f.y, f.z] });
      }
      if (cells.length) steps.push({ t: 'freeze', cells });
    }
    // flicker blocks switch off and on together; a full layer is sliced the moment its lights come back
    if (c.flickEvery && this.moves % c.flickEvery === 0) {
      this.dark = !this.dark; const was = this.clears, all = this.grid.filter((v) => v?.k === 'flick');
      for (const v of all) v.off = this.dark;
      if (all.length) { steps.push({ t: 'flick', on: !this.dark, ids: all.map((v) => v.id) }); if (!this.dark) again(was); }
    }
    // endless modes: after a few levels loose blobs drip into the cube, more often and more at once as levels go up
    const squeeze = this.squeeze;
    if (squeeze > 0.3 ? this.moves % 2 === 0 || squeeze === 1 : c.ramp && this.level >= c.dripFrom && this.moves % Math.max(2, c.dripEvery - Math.floor(this.level / 2)) === 0) {
      const cells = [];
      for (let k = 0; k < Math.min(Math.floor(this.area / 4), 1 + Math.floor(this.level / c.dripGrow) + Math.round(squeeze)); k++) {
        const free = this.freeCells().filter(([, y]) => this.area - this.layerCount(y) > 2); // a blob gets in the way, it never finishes a layer for you
        if (!free.length) break;
        const [x, y, z] = r.pick(free);
        cells.push(this.put(x, y, z, { c: r.int(COLORS), k: r() < 0.15 + this.level * 0.015 ? 'ice' : 'block', hp: 1 }));
        const n = cells.at(-1); if (n.k === 'ice') n.hp = 2;
      }
      if (cells.length) steps.push({ t: 'drip', cells: cells.map((v) => ({ ...v })) });
      this.resolve(steps);
    }
    const holes = this.grid.filter((v) => v?.k === 'hole').length;
    if ((c.holeEvery && this.moves % c.holeEvery === 0 && holes < (c.holeCap ?? 2)) || (!holes && this.moves % 3 === 0 && this.missing('holes') > 0)) {
      const free = this.freeCells();
      if (free.length > 4) { const [x, y, z] = r.pick(free); steps.push({ t: 'holeOpen', hole: { ...this.put(x, y, z, { k: 'hole', hp: c.holeHp ?? 2 }) } }); }
    }
  }

  // ---------- goals
  goalValue(type) {
    const s = this.stats;
    return type === 'score' ? this.score : type === 'combo' ? this.bestCombo : s[type];
  }
  checkGoals(steps) {
    if (!this.cfg.goals) return false;
    if (!Object.entries(this.cfg.goals).every(([k, v]) => this.goalValue(k) >= v)) return false;
    this.over = 'win';
    const left = this.cfg.moves ? this.cfg.moves - this.moves : 0;
    steps.push({ t: 'win', left, pts: this.add(1000 + left * 250) });
    return true;
  }

  // ---------- power-ups
  usePower(kind, x, y, z) {
    if (this.over || !this.powers[kind]) return null;
    const steps = [];
    if (kind === 'swap') {
      this.powers.swap--; const got = []; this.dealInto(got, { swap: true });
      // a swap bought with a power-up should always be worth it
      for (let t = 0; t < 20 && !this.anyMove(); t++) this.deal();
      steps.push(...got); this.checkStuck(steps); return steps;
    }
    const c = this.at(x, y, z);
    if (kind === 'hammer') {
      if (!c) return null;
      this.powers.hammer--;
      const gem = this.destroy(c);
      steps.push({ t: 'smash', cell: { ...c }, gem, pts: this.add(50 + (gem ? 500 : 0)) });
      if (this.checkGoals(steps)) return steps;
      this.checkStuck(steps); return steps;
    }
    if (c !== null) return null;
    this.powers.prism--;
    const n = this.put(x, y, z, { k: 'star', c: 0 });
    steps.push({ t: 'place', prism: true, cells: [{ ...n }], pts: this.add(10) });
    this.checkLines(steps, [n]);
    const before = this.clears;
    this.resolve(steps);
    if (this.clears > before) this.comboLeft = this.comboWindow;
    if (this.checkGoals(steps)) return steps;
    this.checkStuck(steps);
    return steps;
  }
}

// Tuned with tools/endless.mjs so that even a player who plans the whole tray runs out of room in the end.
export const CLASSIC = {
  beginner: { label: 'Beginner', n: 4, h: 4, pool: 'easy', poolHard: 'mid', help: 0.62, bombRate: 0.05, ramp: true, rescues: 3, levelPieces: 8, poolSpan: 6, helpDrop: 0.12, mercyDrop: 2, dripFrom: 3, dripEvery: 7, dripGrow: 4, blurb: '4×4×4, flat pieces' },
  medium: { label: 'Medium', n: 5, h: 5, pool: 'mid', poolHard: 'hard', help: 0.6, bombRate: 0.07, iceRate: 0.03, ramp: true, rescues: 3, levelPieces: 9, poolSpan: 6, helpDrop: 0.1, mercyDrop: 2, dripFrom: 3, dripEvery: 7, dripGrow: 4, blurb: '5×5×5, bigger shapes' },
  expert: { label: 'Expert', n: 6, h: 6, pool: 'deep', poolHard: 'abyss', help: 0.6, bombRate: 0.08, iceRate: 0.04, ramp: true, rescues: 3, levelPieces: 9, poolSpan: 6, helpDrop: 0.1, mercyDrop: 2, dripFrom: 3, dripEvery: 6, dripGrow: 3, levelStep: 2, blurb: '6×6×6, multi-layer pieces' },
};
// Added to the very first game a player ever plays, see squeeze().
export const DEBUT = { debut: { ease: 13000, full: 20000, cap: 29900, pieces: 45 } };
export const GEM_RATE = 0.09;
