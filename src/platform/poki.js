// Poki SDK v2. Rules: https://developers.poki.com/guide/sdk-html5 and /guide/requirements-quality
// Every natural break is reported and Poki decides which ones show an ad. They forbid ad timers in the game and ask for a break before every gameplayStart.
import web from './web.js';
let sdk = null;
const safe = (f) => { try { return f(); } catch (e) { console.warn('Poki', e?.message || e); return undefined; } };
export default {
  ...web, name: 'poki', ads: true, resumeBreak: true, firstBreak: true, breakLevels: 5, firstInput: true,
  async init() {
    const s = window.PokiSDK; if (!s) return;
    if (await Promise.race([s.init().then(() => true, () => false), new Promise((r) => setTimeout(r, 8000, false))])) sdk = s;
  },
  // their checklist wants saved-game storage to be clearly labelled as such
  get: () => localStorage.getItem('slicr-saved-game'),
  set: (k, v) => localStorage.setItem('slicr-saved-game', v),
  loaded() { if (sdk) safe(() => sdk.gameLoadingFinished()); },
  play() { if (sdk) safe(() => sdk.gameplayStart()); },
  stop() { if (sdk) safe(() => sdk.gameplayStop()); },
  async adBreak(onStart) { if (sdk) try { await sdk.commercialBreak(onStart); } catch { /* blocked or unavailable: play on */ } },
};
