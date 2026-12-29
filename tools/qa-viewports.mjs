import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { launchBrowser, sleep } from './cdp.mjs';

const root = resolve(import.meta.dirname, '..');
const url = pathToFileURL(resolve(root, 'dist', '兔兔果冻棋.html')).href;
const preview = resolve(root, 'preview');
const browser = await launchBrowser();
const page = browser.page;
const viewports = [
  [360, 640, true],
  [320, 568, true],
  [430, 932, true],
  [768, 1024, true],
  [1440, 900, false],
];

async function metrics() {
  return page.evaluate(`(() => {
    const rect = (sel) => { const e=document.querySelector(sel); if(!e) return null; const r=e.getBoundingClientRect(); return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),bottom:Math.round(r.bottom),right:Math.round(r.right)}; };
    const m=document.querySelector('.menu-screen'); const gm=document.getElementById('gameScreen'); const main=document.querySelector('.game-main');
    return {
      viewport:[innerWidth,innerHeight],
      menu: {scrollH:m.scrollHeight,clientH:m.clientHeight,scrollW:m.scrollWidth,clientW:m.clientWidth},
      menuInner: rect('.menu-inner'), topbar:rect('.topbar'), coach:rect('.coach'), boardZone:rect('.board-zone'), tray:rect('.tray-panel'), controls:rect('.controls'), main:rect('.game-main'),
      gameHidden:gm.hidden, boardSize:getComputedStyle(gm).getPropertyValue('--board-size'), bodyScroll:[document.documentElement.scrollWidth,document.documentElement.scrollHeight]
    };
  })()`);
}
async function waitUnlocked() {
  await page.waitFor(`(() => { const s = window.__JELLY_DEBUG__.getState(); return s.active && !s.locked; })()`, 8000);
  await sleep(100);
}
async function domClick(sel) {
  await page.evaluate(`document.querySelector(${JSON.stringify(sel)}).click()`);
}

try {
  for (const [w, h, mobile] of viewports) {
    await page.setViewport(w, h, { mobile, deviceScaleFactor: 1 });
    await page.navigate(url);
    await sleep(220);
    console.log(`\n=== ${w}x${h} ===`);
    console.log('menu', (await metrics()).menu);
    await page.screenshot(resolve(preview, `menu-${w}x${h}.png`));
    await domClick('.mode-card.tutorial');
    await waitUnlocked();
    console.log('tutorial', await metrics());
    await page.screenshot(resolve(preview, `tutorial-${w}x${h}.png`));
    await domClick('#homeBtn');
    await sleep(120);
    await domClick('.mode-card.challenge');
    await waitUnlocked();
    console.log('challenge', await metrics());
    await page.screenshot(resolve(preview, `challenge-${w}x${h}.png`));
  }
  console.log('errors', page.exceptions, page.console.filter(x => x.type === 'error'));
} finally {
  await browser.close();
}
