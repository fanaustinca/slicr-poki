// Plays the CrazyGames and Poki builds against stand-in SDKs that record every call, and checks them against the sites' rules.
// usage: node tests/portal.mjs crazygames|poki   (builds into portal/ first)
import { execSync } from 'node:child_process';
const site = process.argv[2], dir = `portal/${site}-test`;
execSync('npx vite build', { env: { ...process.env, PLATFORM: site, DEVTOOLS: '1', OUT: dir, DIST: '' }, stdio: 'pipe' }); execSync('npx vite build', { env: { ...process.env, PLATFORM: site, OUT: `portal/${site}`, DEVTOOLS: '' }, stdio: 'pipe' });
process.env.DIST = `${dir}`;
const { launch, openPage, serve, test, assert, summary, root } = await import('./harness.mjs'); const fs = await import('node:fs'), path = await import('node:path');
const MOCK = {
  crazygames: `window.calls=[];window.adMode='ok';const log=(n)=>(...a)=>{calls.push(n)};const store=JSON.parse(sessionStorage.cg||'{}');window.CrazyGames={SDK:{environment:'uninitialized',async init(){this.environment='crazygames'},
    game:{settings:{muteAudio:false},addSettingsChangeListener(f){window.cgSet=f},loadingStart:log('loadingStart'),loadingStop:log('loadingStop'),gameplayStart:log('start'),gameplayStop:log('stop'),happytime:log('happy'),reportGameCompletedPercentage:(n)=>calls.push('done:'+n)},
    data:{getItem:(k)=>store[k]??null,setItem:(k,v)=>{store[k]=v;sessionStorage.cg=JSON.stringify(store)}},
    ad:{requestAd(t,c){calls.push('ad:'+t);if(adMode!=='ok'){setTimeout(()=>c.adError({code:adMode,message:''}),20);return;}setTimeout(()=>{c.adStarted();calls.push('quiet:'+(SLICR.audio.master?.gain.value===0||SLICR.audio.quiet.size>0));setTimeout(()=>{calls.push('adEnd');c.adFinished()},300)},30)}}}};`,
  poki: `window.calls=[];const log=(n)=>()=>{calls.push(n)};window.PokiSDK={init:async()=>{},gameLoadingFinished:log('loadingStop'),gameplayStart:log('start'),gameplayStop:log('stop'),commercialBreak(f){calls.push('ad:break');return new Promise(r=>setTimeout(()=>{f();calls.push('quiet:'+(SLICR.audio.quiet.size>0));setTimeout(()=>{calls.push('adEnd');r()},300)},30))}};`,
}[site];
const srv = await serve(), url = `http://127.0.0.1:${srv.address().port}/`, b = await launch(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function open(sdk = MOCK, prep = () => {}) {
  const ctx = await b.createBrowserContext(), outside = [];
  const { page, errors } = await openPage({ newPage: async () => { const p = await ctx.newPage(); await prep(p); await p.setRequestInterception(true); p.on('request', (r) => { if (r.url().startsWith(url) || r.url().startsWith('data:') || r.url().startsWith('blob:')) return r.continue(); outside.push(r.url()); return sdk ? r.respond({ contentType: 'text/javascript', body: sdk }) : r.abort(); }); return p; } }, url, { width: 907, height: 510 });
  const until = (f, ...a) => page.waitForFunction(f, { timeout: 60000 }, ...a), calls = () => page.evaluate(() => window.calls.splice(0)); return { page, errors, until, calls, outside, close: () => ctx.close() };
}
const { page, errors, until, calls, outside } = await open();
/** Stops the first page from drawing while another one is tested: without a GPU they would starve each other. */
const hold = (on) => page.evaluate((on) => { SLICR.ad.on = on; }, on);

await test('the game opens on the main menu, loading is reported, and a new player is one click from playing', async () => {
  await until(() => SLICR.ready); await wait(700); let c = await calls(); assert(await page.evaluate(() => SLICR.screen === 'title' && document.querySelector('.menu .btn').textContent.trim() === 'Classic'), 'not the menu');
  assert(c.join() === (site === 'poki' ? 'loadingStop' : 'loadingStart,loadingStop,done:0'), c.join()); await page.click('.menu .btn.main'); await until(() => SLICR.run?.key === 'classic-beginner' && SLICR.screen === 'play'); await until(() => window.calls.at(-1) === 'start'); await wait(700); c = await calls(); assert(c.join() === (site === 'poki' ? 'ad:break,quiet:true,adEnd,start' : 'start'), c.join()); assert(await page.evaluate(() => !!SLICR.run.g.cfg.debut), 'the first game is not the staged one');
  await page.evaluate(() => { SLICR.startLevel(1); }); await until(() => SLICR.run.id === 1 && window.calls.at(-1) === 'start'); await wait(500); await calls();
});
await test('nothing but the official SDK is loaded from outside', async () => { assert(outside.length === 1 && /crazygames-sdk-v3|poki-sdk/.test(outside[0]), outside.join()); });
const win = () => page.evaluate(() => { SLICR.save.seen.tut = SLICR.save.seen.tilt = 1; SLICR.run.g.over = 'win'; SLICR.results({ win: true, stars: 3 }); });
await test('every retry and next level is reported as an ad opportunity, even right after another one', async () => {
  for (const id of [1, 2, 1]) { await page.evaluate((id) => SLICR.startLevel(id), id); await until((id) => SLICR.run?.id === id && !SLICR.ad.on && window.calls.at(-1) === 'start', id); const c = await calls(); assert(c.filter((x) => x.startsWith('ad:')).length === 1, c.join()); }
});
await test('an ad plays between games: play stops first, sound and input are off, then play starts again', async () => {
  await page.evaluate(() => { SLICR.save.seen.tut = SLICR.save.seen.tilt = 1; SLICR.run.g.over = 'win'; SLICR.results({ win: true, stars: 3 }); }); await wait(300); await page.evaluate(() => document.querySelector('.card .btn.main').click());
  await until(() => document.querySelector('.adwait')); await page.keyboard.press('Escape'); await until(() => !document.querySelector('.adwait') && SLICR.run?.id === 2 && window.calls.at(-1) === 'start');
  const c = (await calls()).filter((x) => !/^(happy|done)/.test(x)); assert(/^stop,ad:(midgame|break),quiet:true,adEnd,start$/.test(c.join()), c.join()); assert(await page.evaluate(() => SLICR.audio.quiet.size === 0), 'still silent');
});
await test('pausing stops play; no ad interrupts a running game', async () => {
  await wait(600); assert(!(await calls()).length, 'something fired during play');
  await page.keyboard.press('p'); await until(() => document.querySelector('.sheet h2')?.textContent === 'Paused' && window.calls.at(-1) === 'stop'); await page.keyboard.press('p'); await until(() => window.calls.at(-1) === 'start');
  const ads = (await calls()).filter((x) => x.startsWith('ad:')).length; assert(ads === (site === 'poki' ? 1 : 0), `${ads} ads on resume`);
});
const levelUp = (to) => page.evaluate((to) => { const { run, view } = SLICR, g = run.g; g.grid.fill(null); g.combo = 0; g.level = to - 1; g.clears = (to - 1) * 3; g.tray = [g.makePiece('dot'), g.makePiece('duo'), g.makePiece('duo')]; view.setGame(g, { intro: false }); SLICR.refresh(); view.play(g.place(0, 0, 0, 0)); }, to);
await test('endless games: every fifth level offers a breather, and the ad waits for the click', async () => {
  await page.evaluate(() => SLICR.startClassic('beginner')); await until(() => !SLICR.ad.on && SLICR.run?.kind === 'classic' && SLICR.view.idle); await wait(300); await calls(); assert(await page.evaluate(() => !SLICR.run.g.cfg.debut), 'a later game is still staged');
  await levelUp(4); await wait(1500); let c = await calls(); assert(!c.length && !(await page.$('.sheet')), 'too early: ' + c.join());
  await levelUp(5); await until(() => document.querySelector('.sheet h2')?.textContent.includes('reached') && window.calls.length); await wait(300);
  c = await calls(); assert(c.join() === 'stop', c.join()); await page.click('.sheet .btn.main'); await until(() => window.calls.at(-1) === 'start'); c = await calls(); assert(/^ad:(midgame|break),quiet:true,adEnd,start$/.test(c.join()), c.join());
  await levelUp(6); await wait(1500); c = await calls(); assert(!c.length, 'again too soon: ' + c.join());
});
if (site === 'crazygames') {
  await test('no ad available (cooldown, unfilled): the game just goes on', async () => { await page.evaluate(() => { window.adMode = 'adCooldown'; SLICR.startLevel(3); }); await until(() => SLICR.run?.id === 3 && !SLICR.ad.on); });
  await test('the site mute switch is obeyed', async () => { const q = await page.evaluate(() => { cgSet({ muteAudio: true }); const a = SLICR.audio.quiet.size; cgSet({ muteAudio: false }); return [a, SLICR.audio.quiet.size]; }); assert(q.join() === '1,0', q.join()); });
  await test('progress is kept in the player\'s CrazyGames data', async () => { await page.evaluate(() => { SLICR.save.levels[1] = { stars: 3, score: 9, moves: 5 }; SLICR.persist(); localStorage.clear(); }); await page.reload(); await until(() => window.SLICR?.ready); assert(await page.evaluate(() => SLICR.save.levels[1]?.stars === 3 && SLICR.screen === 'title'), 'lost'); });
  await test('with ads switched off (basic launch) there are no empty breathers', async () => { await page.evaluate(() => { window.adMode = 'adsDisabled'; SLICR.startLevel(1); }); await until(() => SLICR.run?.id === 1); await page.evaluate(() => SLICR.startClassic('beginner')); await until(() => SLICR.run?.kind === 'classic' && SLICR.view.idle); assert(await page.evaluate(() => SLICR.platform.breakLevels === 0)); });
}
await test('layout fits the frame sizes the sites use', async () => {
  for (const [width, height] of [[640, 360], [836, 470], [821, 462], [907, 510], [1031, 580], [1216, 684], [800, 450], [1080, 607]]) { await page.setViewport({ width, height }); await wait(200); const bad = await page.evaluate(() => { const q = ['.tl', '.sc', '.left', '.slider', '.tray'].map((s) => [s, document.querySelector(s).getBoundingClientRect()]), out = q.filter(([, r]) => r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1).map((x) => x[0]); for (let i = 0; i < q.length; i++) for (let j = i + 1; j < q.length; j++) { const a = q[i][1], c = q[j][1]; if (Math.min(a.right, c.right) - Math.max(a.left, c.left) > 2 && Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top) > 2) out.push(q[i][0] + '/' + q[j][0]); } return out; }); assert(!bad.length, `${width}x${height}: ${bad}`); }
});
await test('a level with an intro card reports play once, after the card', async () => {
  await page.setViewport({ width: 907, height: 510 }); await page.evaluate(() => { SLICR.title(); }); await wait(400); await calls(); await page.evaluate(() => { SLICR.save.seen = { tut: 1, tilt: 1 }; SLICR.startLevel(3); });
  await until(() => document.querySelector('.sheet .mech')); await wait(300); let c = (await calls()).filter((x) => /^(start|stop)$/.test(x)); assert(!c.length, c.join()); await page.click('.sheet .btn.main'); await until(() => window.calls.includes('start')); await wait(2500); c = await calls(); assert(c.join() === 'start', c.join());
});
await test('start and stop always alternate, through pause, win, next level, menu and classic', async () => {
  await calls(); const log = [], grab = async () => { await wait(1200); log.push(...(await calls()).filter((x) => /^(start|stop)$/.test(x))); }; const s = (f) => page.evaluate(f).then(grab);
  await page.keyboard.press('p'); await grab(); await page.keyboard.press('p'); await grab(); await s(() => { SLICR.run.g.over = 'win'; SLICR.results({ win: true, stars: 3 }); }); await s(() => SLICR.startLevel(1)); await s(() => SLICR.title()); await s(() => SLICR.startClassic('beginner'));
  assert(log.join() === 'stop,start,stop,start,stop,start', log.join());
});
await test('keys never scroll the page around the game', async () => {
  await page.evaluate(() => { const d = document.createElement('div'); d.id = 'tall'; d.style.cssText = 'height:4000px'; document.body.append(d); document.documentElement.style.overflow = document.body.style.overflow = 'auto'; window.kept = []; addEventListener('keydown', (e) => kept.push(e.defaultPrevented)); });
  for (const k of ['Space', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']) await page.keyboard.press(k); const r = await page.evaluate(() => { const v = [scrollY, kept.every(Boolean)]; document.querySelector('#tall').remove(); document.documentElement.style.overflow = document.body.style.overflow = ''; return v; }); assert(r.join() === '0,true', r.join());
});
await test('incognito with storage blocked: the game still runs, without cookies', async () => {
  await hold(true); const o = await open(MOCK, (p) => p.evaluateOnNewDocument(() => { Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } }); })); await o.until(() => SLICR.ready); await o.page.evaluate(() => { SLICR.startLevel(1); SLICR.persist(); }); await o.until(() => SLICR.screen === 'play'); assert(!o.errors.length, o.errors.join()); assert(await o.page.evaluate(() => document.cookie === ''));
  await o.close(); await hold(false); });
await test('phone: fits upright and sideways, and a finger can place a piece', async () => {
  await hold(true); const o = await open(MOCK, (p) => p.emulate({ viewport: { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true }, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36' })); await o.page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await wait(1500); // switching to a touch screen reloads the page
  await o.until(() => window.SLICR?.ready && SLICR.screen === 'title'); const b1 = await o.page.evaluate(() => { const r = document.querySelector('.menu .btn.main').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }); await o.page.touchscreen.tap(...b1);
  await o.until(() => SLICR.screen === 'play' && SLICR.run.key === 'classic-beginner' && SLICR.view.idle);
  for (const [width, height] of [[844, 390], [390, 844]]) { await o.page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await wait(400); const bad = await o.page.evaluate(() => ['.tl', '.sc', '.left', '.slider', '.tray'].filter((q) => { const r = document.querySelector(q).getBoundingClientRect(); return r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1; })); assert(!bad.length, `${width}: ${bad}`); }
  await o.until(() => { const s = SLICR.stage; return Math.abs(s.dist - s.fitDistance()) < 0.05; });
  const m = await o.page.evaluate(() => { const g = SLICR.run.g, m = SLICR.bestMove(g); for (const ax of m.ops) g.rotate(m.slot, ax); SLICR.view.autoLayer = false; SLICR.view.setActive(m.y); const r = document.querySelectorAll('.slot')[m.slot].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await wait(900); const t = await o.page.touchscreen.touchStart(m.x, m.y); let at = [m.x, m.y]; for (let i = 0; i < 45 && !(await o.page.evaluate(() => SLICR.view.drag?.target?.ok)); i++) { at = [m.x + (195 - m.x) * Math.min(1, i / 8) + Math.sin(i) * i * 2, m.y - i * 12]; await t.move(...at); await wait(30); }
  await t.end(); await wait(500); assert(await o.page.evaluate(() => SLICR.run.g.moves === 1), 'the piece was not placed'); await o.page.screenshot({ path: `tests/screenshots/portal-phone-${site}.png` });
  await o.close(); await hold(false); });
await test('if the SDK is blocked the game still runs', async () => { await hold(true); const o = await open(null); await o.until(() => SLICR.ready); await o.page.evaluate(() => SLICR.startLevel(2)); await o.until(() => SLICR.run?.id === 2 && !SLICR.ad.on); assert(!o.errors.some((e) => !/ERR_FAILED|Failed to load/.test(e)), o.errors.join());  await o.close(); await hold(false); });
await test('the build to upload has no developer tools, only relative paths, and is small', async () => {
  const d = path.resolve(root, '..', site), files = fs.readdirSync(d, { recursive: true }).filter((f) => fs.statSync(path.join(d, f)).isFile()), js = files.filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(d, f), 'utf8')).join(''), html = fs.readFileSync(path.join(d, 'index.html'), 'utf8');
  assert(!/window\.SLICR|window\.dev\b|devbox/.test(js), 'dev tools inside'); assert(!/(src|href)="\//.test(html), 'absolute path'); const mb = files.reduce((n, f) => n + fs.statSync(path.join(d, f)).size, 0) / 1e6; assert(mb < 5, mb + ' MB'); console.log(`    ${files.length} files, ${mb.toFixed(2)} MB`);
});
await test('no console errors', async () => { assert(!errors.length, errors.join('\n')); });
await b.close(); srv.close(); process.exit(summary() ? 1 : 0);
