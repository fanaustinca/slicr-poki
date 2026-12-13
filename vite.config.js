import { defineConfig } from 'vite';
import fs from 'node:fs';

// Which site (or the android app) this build is for. platform.json is the only file that differs between the main, crazygames and poki branches.
const target = process.env.PLATFORM || JSON.parse(fs.readFileSync('platform.json', 'utf8')).target;
const SDK = { crazygames: 'https://sdk.crazygames.com/crazygames-sdk-v3.js', poki: 'https://game-cdn.poki.com/scripts/v2/poki-sdk.js' }[target];
if (!['web', 'android'].includes(target) && !SDK) throw new Error(`Unknown platform "${target}"`);

export default defineConfig({
  base: './',
  resolve: { alias: { '#platform': new URL(`./src/platform/${target}.js`, import.meta.url).pathname } },
  // portal builds ship without any developer tools; DEVTOOLS=1 puts them back for the automated tests
  define: { __DEVTOOLS__: JSON.stringify(target === 'web' || process.env.DEVTOOLS === '1') },
  plugins: [{ name: 'portal-sdk', transformIndexHtml: () => (SDK ? [{ tag: 'script', attrs: { src: SDK }, injectTo: 'head-prepend' }] : []) }],
  build: { target: 'es2022', chunkSizeWarningLimit: 4000, outDir: process.env.OUT || 'dist' },
});
