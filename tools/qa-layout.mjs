import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { launchBrowser, sleep } from './cdp.mjs';

const root = resolve(import.meta.dirname, '..');
const url = pathToFileURL(resolve(root, 'dist', '兔兔果冻棋.html')).href;
const browser = await launchBrowser();
const page = browser.page;
let failures = 0;
const sizes = [[320, 480], [320, 568], [360, 560], [360, 640], [375, 667], [390, 844], [412, 915], [430, 932], [768, 1024], [1440, 900]];
try {
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await page.navigate(url);
  for (const [w, h] of sizes) {
    await page.setViewport(w, h, { mobile: w < 600, deviceScaleFactor: 1 });
    for (const mode of ['tutorial', 'challenge', 'challenger']) {
      await page.evaluate(`window.__JELLY_DEBUG__.startWithSeed(${JSON.stringify(mode)}, 1234567)`);
      await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.active && !s.locked; })()`, 2000, 20);
      const m = await page.evaluate(`(() => {
        const $ = (s) => document.querySelector(s); const R = (s) => { const r=$(s).getBoundingClientRect(); return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,w:r.width,h:r.height}; };
        const gs = R('#gameScreen');
        const cells=[...document.querySelectorAll('#boardGrid .cell')];
        const tiles=[...document.querySelectorAll('#boardGrid .tile.can-pick')];
        const coach=$('#coach');
        const all = ['.topbar','.coach','.challenge-hud','.board-zone','.tray-panel','.controls'].map(R);
        const hud = $('#challengeHud');
        return {
          mode:'${mode}', boardSize:getComputedStyle($('#gameScreen')).getPropertyValue('--board-size'),
          screen:[innerWidth,innerHeight], gameBottom:gs.bottom,
          contentBottom:Math.max(...all.map(x=>x.bottom)), topbar:R('.topbar').top,
          cells: cells.length, cellW: cells[0].getBoundingClientRect().width, pickW: tiles[0]?.getBoundingClientRect().width || 0,
          coachClip: coach.scrollHeight > coach.clientHeight + 1, coachH: coach.getBoundingClientRect().height,
          hudH: hud.getBoundingClientRect().height,
          hudClip: hud.scrollWidth > hud.clientWidth + 1 || hud.scrollHeight > hud.clientHeight + 1,
          horizontalOverflow: $('#app').scrollWidth - $('#app').clientWidth,
          trayScroll: $('#trayPanel').scrollWidth - $('#trayPanel').clientWidth,
          buttonH: $('.controls').getBoundingClientRect().height,
          fits: Math.max(...all.map(x=>x.bottom)) <= gs.bottom + 0.6,
        };
      })()`);
      const bad = !m.fits || m.contentBottom > m.gameBottom + .5 || m.coachClip || m.hudClip || m.horizontalOverflow > 1 || m.trayScroll > 1 || m.pickW < 10;
      if (bad) failures++;
      console.log(`${bad ? '✗' : '✓'} ${w}x${h} ${mode}: board=${m.boardSize} cell=${m.cellW.toFixed(1)} pick=${m.pickW.toFixed(1)} bottom=${m.contentBottom.toFixed(1)}/${m.gameBottom} coachH=${m.coachH} hudH=${m.hudH}${m.coachClip ? ' coachClipped' : ''}${m.hudClip ? ' hudClipped' : ''}${m.horizontalOverflow ? ' hOverflow=' + m.horizontalOverflow : ''}`);
    }
  }
  console.log('exceptions:', page.exceptions);
  if (page.exceptions.length) failures++;
} finally {
  await browser.close();
}
if (failures) { console.error('LAYOUT FAILURES', failures); process.exitCode = 1; } else console.log('LAYOUT OK');
