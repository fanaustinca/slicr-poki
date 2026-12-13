// Draws the Android launcher icons from public/icon.svg. usage: node tools/icons.mjs
import fs from 'node:fs'; import { launch } from '../tests/harness.mjs';
const svg = fs.readFileSync('public/icon.svg', 'utf8'), art = svg.replace(/<rect[^>]*>/, ''), white = art.replace(/fill="(url\(#a\)|#ffb52a)"/g, 'fill="#fff"').replace(/<path d="M6 47[^>]*>/, '');
const b = await launch(), p = await b.newPage(), RES = 'android/app/src/main/res';
async function draw(file, size, inner, code, clip = '') {
  await p.setViewport({ width: size, height: size }); const m = (size - inner) / 2;
  await p.setContent(`<body style="margin:0;background:transparent"><div style="position:absolute;left:${m}px;top:${m}px;width:${inner}px;height:${inner}px;${clip}">${code.replace('<svg', '<svg style="display:block;width:100%;height:100%"')}</div></body>`); await p.screenshot({ path: file, omitBackground: true });
}
for (const [d, k] of [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]]) {
  const dir = `${RES}/mipmap-${d}`; // a launcher only promises to show the middle 66 of 108 units
  await draw(`${dir}/ic_launcher_foreground.png`, 108 * k, 66 * k, art); await draw(`${dir}/ic_launcher_monochrome.png`, 108 * k, 66 * k, white);
  await draw(`${dir}/ic_launcher.png`, 48 * k, 44 * k, svg); await draw(`${dir}/ic_launcher_round.png`, 48 * k, 48 * k, svg.replace('rx="15"', 'rx="32"'));
}
await draw('media/android-icon-512.png', 512, 512, svg.replace('rx="15"', '')); await b.close();
