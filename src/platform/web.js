// Plain website: no ads, progress in localStorage. The other files in this folder have the same shape.
export default {
  name: 'web',
  ads: false,          // has ad breaks at all
  breakLevels: 0,      // an endless game offers a pause with an ad break every so many levels, 0 = never
  firstBreak: false,   // the first start of a visit is reported as an ad break too
  firstInput: false,   // true: play is only reported once the player has touched something
  resumeBreak: false,  // leaving the pause menu counts as an ad break
  muted: false,        // the site asks for silence
  onmute: null,
  onback: null,        // set by the game: the phone's back button was pressed
  onaway: null,        // set by the game: (true) the app went to the background, (false) it is back
  leave() {},          // back on the main menu: put the app away
  async init() {},
  get: (k) => localStorage.getItem(k),
  set: (k, v) => localStorage.setItem(k, v),
  loaded() {}, play() {}, stop() {}, happy() {},
  progress() {},       // (0 to 100) how much of the adventure is done
  async adBreak() {},  // (onStart) => resolves when the game may go on
};
