// Music sequencer + effects. Everything plays from pre-rendered samples, scheduled ahead on the audio clock.
import { SR, impulse, jobs, renderJob } from './dsp.js';
import { SONGS, KITS, chord, parseBar, midi } from './songs.js';
const PENT = { maj: [0, 2, 4, 7, 9], min: [0, 3, 5, 7, 10] };
const WORLD = { classic: ['snapGlass', 'shatter'], forest: ['snapWood', 'woodcrash'], ocean: ['snapWater', 'splash'], space: ['snapSynth', 'zap'], ember: ['snapStone', 'quake'], clock: ['snapBrass', 'clank'], xmas: ['snapSnow', 'jingle'], newyear: ['snapPop', 'firework'], dunes: ['snapSand', 'sandfall'], storm: ['snapStorm', 'thunder'], glow: ['snapCap', 'sporeburst'], volt: ['snapVolt', 'powercut'], aurora: ['snapFrost', 'glacier'] };
const LEVEL = { kalimba: 0.66, marimba: 0.56, epiano: 0.52, steel: 0.54, pluck: 0.5, lead: 0.36, flute: 0.2, pad: 0.17, punch: 0.36, round: 0.4, drive: 0.34, chime: 0.44, oud: 0.5 };

export class AudioEngine {
  constructor() { this.raw = {}; this.bufs = {}; this.ctx = null; this.vol = { music: 0.7, sfx: 0.9 }; this.intensity = 0; this.song = null; this.beatAt = []; this.world = 'classic'; this.queue = this.renderAll(); }
  /** Every sound is synthesized once, in a worker. Where workers are not allowed it happens here in small slices, so the page never freezes. */
  async renderAll() {
    const list = jobs(); this.total = list.length; this.done = 0;
    const take = (k, b) => { this.raw[k] = b; this.done++; };
    const left = () => list.filter((k) => !(k in this.raw));
    try {
      await new Promise((ok, no) => { const w = new Worker(new URL('./dsp-worker.js', import.meta.url), { type: 'module' }); w.onerror = (e) => { e.preventDefault?.(); w.terminate(); no(e); }; w.onmessage = (e) => { if (e.data) take(...e.data); else { w.terminate(); ok(); } }; w.postMessage(list); });
    } catch { let t0 = performance.now(); for (const k of left()) { take(k, renderJob(k)); if (performance.now() - t0 > 10) { await new Promise((r) => setTimeout(r)); t0 = performance.now(); } } }
    this.rendered = true; if (this.ctx) this.upload();
  }
  upload() { for (const k in this.raw) if (!this.bufs[k]) { const b = this.ctx.createBuffer(1, this.raw[k].length, SR); b.copyToChannel(this.raw[k], 0); this.bufs[k] = b; } this.raw = {}; }
  /** Must be called from a user gesture once. */
  unlock() {
    if (this.ctx) { if (this.ctx.state !== 'running' && !document.hidden) this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = this.ctx = new AC({ latencyHint: 'interactive', sampleRate: SR });
    const g = (v, to) => { const n = c.createGain(); n.gain.value = v; n.connect(to); return n; };
    const lim = c.createDynamicsCompressor(); lim.threshold.value = -8; lim.ratio.value = 8; lim.attack.value = 0.003; lim.release.value = 0.16; lim.connect(c.destination);
    this.master = g(this.quiet?.size ? 0 : 0.85, lim); this.sfxBus = g(this.vol.sfx, this.master); this.musicBus = g(this.vol.music, this.master);
    this.duck = g(1, this.musicBus); this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 18000; this.lp.Q.value = 0.6; this.lp.connect(this.duck);
    const cv = c.createConvolver(), [l, r] = impulse(), ib = c.createBuffer(2, l.length, SR); ib.copyToChannel(l, 0); ib.copyToChannel(r, 1); cv.buffer = ib;
    this.verb = c.createGain(); this.verb.gain.value = 1; this.verb.connect(cv); cv.connect(g(0.9, this.master));
    this.mverb = c.createGain(); this.mverb.connect(cv); this.mverb.gain.value = this.vol.music * 0.6;
    if (this.rendered) this.upload(); else this.queue.then(() => this.upload());
    this.timer = setInterval(() => this.schedule(), 40);
    document.addEventListener('visibilitychange', () => { if (document.hidden) c.suspend(); else c.resume(); });
  }
  /** Silence for a reason (an ad, the site's mute switch). Sound comes back when no reason is left. */
  hush(why, on) { this.quiet ||= new Set(); if (on) this.quiet.add(why); else this.quiet.delete(why); if (this.ctx) this.master.gain.value = this.quiet.size ? 0 : 0.85; }
  setVol(kind, v) { this.vol[kind] = v; if (!this.ctx) return; const t = this.ctx.currentTime; if (kind === 'music') { this.musicBus.gain.setTargetAtTime(v, t, 0.05); this.mverb.gain.setTargetAtTime(v * 0.6, t, 0.05); } else this.sfxBus.gain.setTargetAtTime(v, t, 0.05); }

  voice(key, { gain = 1, rate = 1, pan = 0, at = 0, out = this.sfxBus, send = 0, sendTo = this.verb, stop = 0 } = {}) {
    const b = this.bufs[key]; if (!this.ctx || !b || this.ctx.state !== 'running') return null;
    const c = this.ctx, s = c.createBufferSource(), g = c.createGain(), t = Math.max(c.currentTime, at || 0); s.buffer = b; s.playbackRate.value = rate; g.gain.value = gain; s.connect(g);
    let n = g; if (pan) { const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); g.connect(p); n = p; }
    n.connect(out); if (send) { const sg = c.createGain(); sg.gain.value = send; n.connect(sg); sg.connect(sendTo); }
    s.start(t);
    if (stop) { g.gain.setValueAtTime(gain, t + stop); g.gain.linearRampToValueAtTime(0, t + stop + 0.05); s.stop(t + stop + 0.08); }
    return s;
  }
  note(inst, m, o = {}) {
    const keys = this.keysOf(inst); if (!keys.length) return; let best = keys[0]; for (const k of keys) if (Math.abs(k - m) < Math.abs(best - m)) best = k;
    return this.voice(`${inst}:${best}`, { ...o, rate: 2 ** ((m - best) / 12), gain: (o.gain ?? 1) * LEVEL[inst] });
  }
  keysOf(inst) { this._k ||= {}; if (!this._k[inst]?.length) this._k[inst] = Object.keys(this.bufs).filter((k) => k.startsWith(inst + ':')).map((k) => +k.split(':')[1]); return this._k[inst]; }

  // ---------------------------------------------------------------- music
  play(id) {
    if (this.songId === id) return; this.songId = id; const s = SONGS[id];
    const sec = (k) => ({ ch: s[k].ch.split(' ').map(chord), mel: s[k].mel.map(parseBar) });
    this.song = { ...s, A: sec('A'), B: sec('B') }; this.bar = 0; this.step = 0; this.next = 0;
    const r = midi(s.root); this.scaleRoot = r; this.minor = s.A.ch.split(' ')[0].includes('m');
    this.intensity = 0;
  }
  schedule() {
    const c = this.ctx, s = this.song; if (!s || !this.rendered || c.state !== 'running' || !this.bufs['d:kick']) return;
    const st = 60 / s.bpm / 4; if (!this.next || this.next < c.currentTime - 0.3) this.next = c.currentTime + 0.12;
    while (this.next < c.currentTime + 0.18) { const t = this.next; this.next += st; this.tick(t, st); if (++this.step === 16) { this.step = 0; this.bar++; } }
  }
  tick(t, st) {
    // form: A A B A' B B' then around again, with the arrangement thinning and filling so it never loops flat
    const s = this.song, form = ['A', 'A', 'B', 'A', 'B', 'B'], si = Math.floor(this.bar / 8), part = form[si % 6], sec = s[part], b = this.bar % 8, i = this.step, I = this.intensity, band = s.band;
    const ch = sec.ch[b], intro = this.bar < 4, brk = si % 6 === 3 && b < 4, full = !intro && !brk, B = this.lp, send = { sendTo: this.mverb };
    if (i === 0) { this.chordNow = ch; const open = brk ? 1400 : 18000; B.frequency.setTargetAtTime(open, t, brk ? 0.2 : 0.35); }
    if (i % 4 === 0) { this.beatAt.push(t); if (this.beatAt.length > 16) this.beatAt.shift(); }
    if (i === 0 && b === 0 && si && full) this.voice('d:crash', { at: t, gain: 0.13, out: B, pan: 0.2, send: 0.2, ...send }); // every new section lands with a cymbal
    const m = (n) => Math.max(1, Math.min(9, n)) / 9;
    const kit = KITS[band.kit];
    for (const [d, pat] of Object.entries(kit)) {
      const v = +pat[i]; if (!v) continue;
      if (intro && d !== 'shaker' && !(d === 'kick' && this.bar > 1)) continue; if (brk && d !== 'shaker' && d !== 'hat') continue; if (I < 1 && d === 'open') continue;
      const gain = m(v) * { kick: 0.4, snare: 0.36, clap: 0.36, hat: 0.24, open: 0.2, shaker: 0.22, rim: 0.28, conga: 0.34, anvil: 0.2, tick: 0.2, bell: 0.2, frame: 0.36 }[d] * (0.9 + Math.random() * 0.2);
      this.voice('d:' + d, { at: t, gain, out: d === 'kick' ? this.duck : B, pan: { hat: 0.25, shaker: -0.3, conga: 0.35, open: 0.2, anvil: 0.3, tick: -0.3, bell: 0.25 }[d] || 0, send: d === 'clap' || d === 'snare' || d === 'rim' ? 0.18 : 0, ...send });
    }
    if (I >= 2 && full && i % 2 === 0) this.voice('d:hat', { at: t, gain: 0.1, out: B, pan: -0.25 });
    if (b === 7 && i >= 12 && full) this.voice('d:snare', { at: t, gain: 0.12 + (i - 12) * 0.05, out: B });
    // bass
    const root = 28 + ((ch.root - 4 + 12) % 12), pats = { house: '9..6..6.9..6..5.', disco: '9.5.9.5.9.5.9.57', soft: '9.......6..5....', hand: '9.....6.7...6...', tropic: '9..7..7.9..7..5.', synth: '9.7.7.7.9.7.7.77', forge: '9..9..7.9..7..5.', clock: '8...6...8...6...', sleigh: '9...6...9...6...', party: '9.6.9.6.9.6.9.68', desert: '9..6..9...6.7...', storm: '9.7.9.7.9.7.9.77', cave: '8.....6...8.....', arcade: '9.6.9.6.9.69.6.7', snow: '8.......6...5...' }, bp = +pats[band.kit][i];
    if (bp && !intro) { const oct = ((band.kit === 'disco' || band.kit === 'party' || band.kit === 'arcade') && i % 4 === 2) || (band.kit === 'synth' && i % 8 === 6) ? 12 : i === 14 ? 7 : 0; this.note(band.bass, root + oct, { at: t, gain: m(bp) * 0.8, out: this.duck }); }
    // pad
    if (i === 0) for (const n of ch.notes) { const p = 55 + ((n - 7 + 24) % 12); this.note(band.pad, p + (band.pad === 'flute' ? 12 : 0), { at: t, gain: 0.8, out: B, send: 0.35, ...send, pan: (n - ch.root - 4) * 0.08 }); }
    // arpeggio: pattern changes per section so it stays fresh
    const ap = ['0.2.1.2.0.2.1.2.', '0..1..2..1..2.1.', '012.012.012.0121'][(si + (part === 'B' ? 1 : 0)) % 3][i];
    if (ap !== '.' && ap !== undefined && (I >= 1 || part === 'B' || intro || brk)) this.note(band.arp, 67 + ((ch.notes[+ap] - 7 + 24) % 12), { at: t, gain: 0.30 + (i % 4 ? 0 : 0.08), out: B, pan: i % 4 < 2 ? -0.32 : 0.32, send: 0.25, ...send });
    // melody
    if (!intro) for (const n of sec.mel[b]) if (n.t === i && n.m) { this.note(band.lead, n.m, { at: t, gain: 0.82, out: B, send: 0.28, ...send, stop: band.lead === 'lead' ? n.len * st * 0.92 : 0 }); if (I >= 2 || si % 6 === 5) this.note(band.lead, n.m - 12, { at: t, gain: 0.3, out: B, pan: 0.2 }); if (I >= 3) this.note('chime', n.m + 12, { at: t + 0.01, gain: 0.22, out: B, send: 0.3, ...send, pan: -0.2 }); }
  }
  /** 1 right on the beat, fading to 0: visuals pulse with the music. */
  beat() { if (!this.ctx) return 0; const t = this.ctx.currentTime; let l = -9; for (const b of this.beatAt) if (b <= t && b > l) l = b; return Math.exp(-(t - l) * 6); }
  duckBy(a = 0.45, rel = 0.35) { if (!this.ctx) return; const g = this.duck.gain, t = this.ctx.currentTime; g.cancelScheduledValues(t); g.setTargetAtTime(1 - a, t, 0.012); g.setTargetAtTime(1, t + 0.09, rel); }
  /** n-th step of the current song's pentatonic scale: effects are always in key. */
  scale(n, base = 12) { const p = this.minor ? PENT.min : PENT.maj; return (this.scaleRoot ?? 69) + base + p[((n % 5) + 5) % 5] + 12 * Math.floor(n / 5); }

  // ---------------------------------------------------------------- effects
  sfx(k, o = {}) { return this.voice(k, { gain: 0.5, rate: 0.97 + Math.random() * 0.06, ...o }); }
  place(fill = 0, pan = 0, size = 4) { this.voice(WORLD[this.world][0], { gain: 0.85, rate: 1.08 - size * 0.025 + Math.random() * 0.04, pan }); this.note('chime', this.scale(Math.round(fill * 7), 0), { gain: 0.5, pan, send: 0.2 }); }
  combo(n) { const N = Math.min(n, 12); for (let i = 0; i < 4; i++) this.note('chime', this.scale(N + i, 12), { gain: 0.85 - i * 0.08, at: this.ctx ? this.ctx.currentTime + i * 0.065 : 0, send: 0.4, pan: (i - 1.5) * 0.25 }); if (n > 2) for (let i = 0; i < 3; i++) this.note('epiano', this.scale(N + i * 2, 0), { gain: 0.55, send: 0.3 }); }
  clear(size, n = 1) { const t = this.ctx?.currentTime || 0; this.voice('boom', { gain: 0.85 + 0.08 * n, rate: 1.06 - 0.06 * Math.min(4, n) }); this.voice(WORLD[this.world][1], { gain: 0.62, rate: 0.95 + Math.random() * 0.1, send: 0.35 }); this.voice('slice', { gain: 0.5, send: 0.3 }); if (this.world !== 'classic') this.voice('shatter', { gain: 0.22, at: t + 0.02, send: 0.2 }); this.duckBy(0.6, 0.3); }
  lines(n) { for (let i = 0; i < 2 + n; i++) this.note('chime', this.scale(4 + i * 2, 0), { gain: 0.5, at: (this.ctx?.currentTime || 0) + i * 0.045, send: 0.25 }); }
  /** A layer is one or two squares from full: a held breath. */
  almost(left) { const t = (this.ctx?.currentTime || 0) + 0.12; this.note('epiano', this.scale(left === 1 ? 4 : 3, 0), { gain: 0.42, at: t, send: 0.4 }); this.note('epiano', this.scale(left === 1 ? 6 : 5, 0), { gain: 0.36, at: t + 0.09, send: 0.4 }); }
  gem(i = 0) { const t = (this.ctx?.currentTime || 0) + i * 0.07; this.note('chime', this.scale(7 + i, 12), { gain: 0.9, at: t, send: 0.5 }); this.note('chime', this.scale(9 + i, 12), { gain: 0.5, at: t + 0.05, send: 0.5 }); }
  star(i) { const t = this.ctx?.currentTime || 0; for (const [k, n] of [0, 2, 4].entries()) this.note('chime', this.scale(i * 2 + n, 12), { gain: 0.9, at: t + k * 0.03, send: 0.5 }); this.voice('boom', { gain: 0.4, rate: 1.4 }); }
  fanfare() { const t = this.ctx?.currentTime || 0; [0, 2, 4, 5, 7, 9].forEach((n, i) => { this.note('epiano', this.scale(n, 0), { gain: 0.9, at: t + i * 0.09, send: 0.4 }); this.note('chime', this.scale(n, 12), { gain: 0.7, at: t + i * 0.09, send: 0.5 }); }); for (const n of [0, 2, 3, 5]) this.note('pluck', this.scale(n, 0), { gain: 0.8, at: t + 0.6, send: 0.5 }); this.duckBy(0.7, 0.9); }
  lose() { const t = this.ctx?.currentTime || 0;[5, 4, 2, 0].forEach((n, i) => this.note('epiano', this.scale(n, -12), { gain: 0.9, at: t + i * 0.19, send: 0.5 })); this.duckBy(0.75, 1.2); if (this.lp) { this.lp.frequency.setTargetAtTime(500, t, 0.3); } }
}
