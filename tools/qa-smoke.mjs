import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { launchBrowser, sleep } from './cdp.mjs';

const root = resolve(import.meta.dirname, '..');
const url = pathToFileURL(resolve(root, 'dist', '兔兔果冻棋.html')).href;
const preview = resolve(root, 'preview');
const browser = await launchBrowser();
const page = browser.page;

async function clickSelector(selector) {
  const p = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`);
  if (!p) throw new Error(`missing ${selector}`);
  await page.click(p.x, p.y);
  return p;
}
async function state() {
  return page.evaluate(`(() => { const s = window.__JELLY_DEBUG__.getState(); return { active:s.active, locked:s.locked, mode:s.mode, n:s.n, total:s.total, boardCount:s.boardCount, trayLength:s.tray.length, moves:s.moves, pairs:s.pairs, rotations:s.rotations, seed:s.seed, result:s.result }; })()`);
}
async function waitUnlocked() {
  await page.waitFor(`(() => { const s = window.__JELLY_DEBUG__.getState(); return s.active && !s.locked; })()`, 7000);
}

try {
  await page.setViewport(390, 844, { mobile: true, deviceScaleFactor: 1 });
  await page.navigate(url);
  await sleep(300);
  await page.screenshot(resolve(preview, '01-menu-390x844.png'));
  console.log('menu metrics', await page.evaluate(`(() => { const m=document.querySelector('.menu-screen'); const i=document.querySelector('.menu-inner'); return {clientH:m.clientHeight, scrollH:m.scrollHeight, innerH:i.offsetHeight, appH:document.getElementById('app').clientHeight, innerW:i.offsetWidth, overflowX: m.scrollWidth-m.clientWidth}; })()`));
  console.log('errors after load', page.exceptions, page.console.filter(x => x.type === 'error'));

  await clickSelector('.mode-card.tutorial');
  await waitUnlocked();
  await sleep(250);
  console.log('tutorial state', await state());
  console.log('tutorial layout', await page.evaluate(`(() => { const ids=['gameScreen','boardZone','boardShell','trayPanel']; const out={}; for (const id of ids) {const r=document.getElementById(id).getBoundingClientRect(); out[id]={x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),bottom:Math.round(r.bottom)};} const g=document.querySelector('.game-main').getBoundingClientRect(); out.gameMain={top:g.top,h:g.height,bottom:g.bottom}; out.boardSize=getComputedStyle(document.getElementById('gameScreen')).getPropertyValue('--board-size'); out.coach=document.getElementById('coachText').textContent; return out;})()`));
  await page.screenshot(resolve(preview, '02-tutorial-390x844.png'));
  console.log('sound', await page.evaluate('window.__JELLY_DEBUG__.sound()'));
  console.log('errors after tutorial', page.exceptions, page.console.filter(x => x.type === 'error'));

  await clickSelector('#homeBtn');
  await sleep(250);
  await clickSelector('.mode-card.challenge');
  await waitUnlocked();
  await sleep(250);
  console.log('challenge state', await state());
  console.log('challenge layout', await page.evaluate(`(() => { const ids=['gameScreen','boardZone','boardShell','trayPanel']; const out={}; for (const id of ids) {const r=document.getElementById(id).getBoundingClientRect(); out[id]={x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),bottom:Math.round(r.bottom)};} out.boardSize=getComputedStyle(document.getElementById('gameScreen')).getPropertyValue('--board-size'); return out;})()`));
  await page.screenshot(resolve(preview, '03-challenge-390x844.png'));
  console.log('errors after challenge', page.exceptions, page.console.filter(x => x.type === 'error'));
  if (page.exceptions.length) process.exitCode = 1;
} finally {
  await browser.close();
}
