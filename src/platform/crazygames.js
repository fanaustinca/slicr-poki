// CrazyGames SDK v3. Rules: https://docs.crazygames.com/requirements/ads/
// Every natural break is reported, without limits of our own. The SDK itself refuses anything sooner than 3 minutes after the last ad (adCooldown).
import web from './web.js';
let sdk = null, off = false;
const safe = (f) => { try { return f(); } catch (e) { console.warn('CrazyGames', e?.message || e); return undefined; } };
const P = {
  ...web, name: 'crazygames', ads: true, breakLevels: 5,
  async init() {
    const s = window.CrazyGames?.SDK; if (!s) return;
    const ok = await Promise.race([s.init().then(() => true, () => false), new Promise((r) => setTimeout(r, 8000, false))]);
    if (!ok || s.environment === 'disabled') return;
    sdk = s; safe(() => sdk.game.loadingStart());
    safe(() => { const set = (v) => { P.muted = !!v?.muteAudio; P.onmute?.(); }; set(sdk.game.settings); sdk.game.addSettingsChangeListener(set); });
  },
  // the data module follows the player's account; if it is switched off, plain localStorage takes over
  get(k) { const v = sdk && safe(() => sdk.data.getItem(k)); return v ?? localStorage.getItem(k); },
  set(k, v) { if (sdk) safe(() => sdk.data.setItem(k, v)); localStorage.setItem(k, v); },
  loaded() { if (sdk) safe(() => sdk.game.loadingStop()); },
  play() { if (sdk) safe(() => sdk.game.gameplayStart()); },
  stop() { if (sdk) safe(() => sdk.game.gameplayStop()); },
  progress(n) { if (sdk) safe(() => sdk.game.reportGameCompletedPercentage?.(n)); },
  happy() { if (sdk) safe(() => sdk.game.happytime()); },
  adBreak(onStart) {
    if (!sdk || off) return Promise.resolve();
    return new Promise((done) => {
      try { sdk.ad.requestAd('midgame', { adStarted: onStart, adFinished: () => done(), adError: (e) => { if (e?.code === 'adsDisabled' || e?.code === 'adblock') { off = true; P.breakLevels = 0; } done(); } }); } catch { done(); }
    });
  },
};
export default P;
