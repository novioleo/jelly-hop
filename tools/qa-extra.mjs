import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { launchBrowser, sleep } from './cdp.mjs';

const root = resolve(import.meta.dirname, '..');
const url = pathToFileURL(resolve(root, 'dist', '兔兔果冻棋.html')).href;
const preview = resolve(root, 'preview');
const browser = await launchBrowser();
const page = browser.page;
let failures = 0;
const check = (cond, msg, extra = '') => {
  if (!cond) { failures++; console.log('  ✗', msg, extra); } else console.log('  ✓', msg);
};
async function center(jsExpr) {
  return page.evaluate(`(() => { const e=${jsExpr}; if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
}
async function st() {
  return page.evaluate(`(() => { const s=window.__JELLY_DEBUG__.getState(); return {active:s.active,locked:s.locked,mode:s.mode,moves:s.moves,pairs:s.pairs,result:s.result,tray:s.tray.length,seed:s.seed,n:s.n,boardCount:s.boardCount}; })()`);
}
async function waitUnlocked() {
  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.active && !s.locked; })()`, 7000, 30);
}
async function waitResult() {
  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.result !== null && !document.getElementById('resultOverlay').hidden; })()`, 7000, 30);
}

try {
  // ---- Rules dialog ----
  await page.setViewport(390, 844, { mobile: true, deviceScaleFactor: 1 });
  await page.navigate(url);
  await sleep(250);
  let c = await center(`document.getElementById('openRules')`);
  await page.tap(c.x, c.y);
  await sleep(300);
  check(await page.evaluate(`!document.getElementById('rulesOverlay').hidden`), '玩法说明 opens from the menu');
  check(await page.evaluate(`document.querySelectorAll('#rulesOverlay .rules-list li').length`) === 5, 'rules dialog lists five concise rules including ice cracking');
  await page.screenshot(resolve(preview, '10-rules.png'));
  await page.pressKey('Escape', 'Escape', { keyCode: 27 });
  await sleep(150);
  check(await page.evaluate(`document.getElementById('rulesOverlay').hidden`), 'Escape closes the rules dialog');
  c = await center(`document.getElementById('openRules')`);
  await page.tap(c.x, c.y);
  await sleep(220);
  c = await center(`document.getElementById('rulesOk')`);
  await page.tap(c.x, c.y);
  await sleep(120);
  check(await page.evaluate(`document.getElementById('rulesOverlay').hidden`), '玩法说明 button closes the rules dialog');

  // ---- Real touch taps (Chrome touch emulation) ----
  c = await center(`document.querySelector('.mode-card.tutorial')`);
  await page.tap(c.x, c.y);
  await waitUnlocked();
  await sleep(80);
  let s = await st();
  check(s.mode === 'tutorial' && s.moves === 0, 'a touch tap starts the tutorial');
  c = await center(`document.querySelector('#boardGrid .tile.can-pick')`);
  await page.tap(c.x, c.y);
  await waitUnlocked();
  await sleep(80);
  s = await st();
  check(s.moves === 1 && s.tray === 1 && s.boardCount === 25, 'a touch tap picks a bottom-row jelly', JSON.stringify(s));
  c = await center(`document.querySelector('.rot-btn.rot-ccw')`);
  await page.tap(c.x, c.y);
  await sleep(60);
  check((await st()).locked === true, 'touch rotation starts consuming its animation');
  check(await page.evaluate(`[...document.querySelectorAll('.rot-btn')].every(b=>!b.disabled && b.getAttribute('aria-disabled')==='false')`), 'rotation buttons stay enabled while an action is animating');
  await waitUnlocked();
  await sleep(60);
  const afterRot = await st();
  check(afterRot.moves === 1 && afterRot.boardCount === 25 && afterRot.locked === false, 'reverse rotation works with touch');

  // Rapid double tap: the second tap is queued while the first pick animates
  // and is consumed as soon as the previous action settles.
  const tappable = await page.evaluate(`(() => { const s=window.__JELLY_DEBUG__.getState(); const c=s.board[s.n-1].findIndex(Boolean); const el=document.querySelector('#boardGrid .tile.can-pick[data-col="'+c+'"]'); const r=el.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2, col:c}; })()`);
  await page.tap(tappable.x, tappable.y);
  await sleep(45);
  await page.tap(tappable.x, tappable.y);
  await waitUnlocked();
  await sleep(80);
  s = await st();
  check(s.moves === afterRot.moves + 2 && s.locked === false, 'a second tap during the pick animation is queued and applied in order', JSON.stringify(s));

  // ---- Offline: block all HTTP(S), reload and play one more pick ----
  await page.send('Network.enable');
  await page.send('Network.setBlockedURLs', { urls: ['http://*', 'https://*'] });
  await page.reload();
  await sleep(300);
  check(await page.evaluate(`!document.getElementById('menuScreen').hidden && document.querySelectorAll('.mode-card').length === 3`), 'the standalone HTML reloads and works with all network requests blocked');
  check(await page.evaluate(`window.__JELLY_ASSETS__.audio.bgm.startsWith('data:audio/mp4;base64,') && Object.values(window.__JELLY_ASSETS__.iconData).every(x=>x.startsWith('data:image/webp;base64,'))`), 'all images and audio are embedded data URIs');
  const external = await page.evaluate(`(() => { const bad=[]; for(const e of document.querySelectorAll('script[src],link[href],img[src],audio[src],source[src]')) { const u=e.getAttribute('src')||e.getAttribute('href')||''; if(/^https?:/i.test(u)) bad.push(u); } return bad; })()`);
  check(external.length === 0, 'no external resource tags remain in the standalone page');

  // ---- Normal-motion win + confetti preview ----
  // Play almost the whole tutorial in reduced-motion mode, then switch motion
  // on for the final pick so the win animation and confetti are captured.
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const seed = 17000051;
  const sol = await page.evaluate(`(() => { const D=window.__JELLY_DEBUG__, L=D.LEVELS.tutorial, log=[]; const cols=D.generateCols('tutorial', ${seed}, log); return { log: log.map(o=>o.kind==='click'?{kind:'click',col:o.col,type:L.types[o.type]}:{kind:'rot',dir:o.dir}), cols:cols.map(s=>s.map(i=>L.types[i])) }; })()`);
  await page.evaluate(`window.__JELLY_DEBUG__.startWithSeed('tutorial', ${seed})`);
  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.active && !s.locked; })()`, 3000, 20);
  for (let i = sol.log.length - 1; i >= 1; i--) {
    const op = sol.log[i];
    if (op.kind === 'rot') await page.evaluate(`document.querySelector('.rot-btn[data-dir="${op.dir}"]').click()`);
    else await page.evaluate(`document.querySelector('#boardGrid .tile.can-pick[data-col="${op.col}"]').click()`);
    await waitUnlocked();
  }
  const lastOp = sol.log[0];
  check(lastOp.kind === 'click', 'final operation of the verified path is a pick');
  const preFinal = await st();
  check(preFinal.boardCount === 1 && preFinal.moves === 25, 'one last tile remains before the winning pick', JSON.stringify(preFinal));
  await page.send('Emulation.setEmulatedMedia', { features: [] });
  await page.evaluate(`document.querySelector('#boardGrid .tile.can-pick[data-col="${lastOp.col}"]').click()`);
  await waitResult();
  await sleep(420);
  await page.screenshot(resolve(preview, '11-win-tutorial-confetti.png'));
  s = await st();
  check(s.result === 'win' && s.boardCount === 0 && s.tray === 0, 'normal-motion final pick wins the tutorial');
  check(await page.evaluate(`document.querySelectorAll('#fxLayer .confetti').length > 0`), 'winning spawns jelly confetti');
  const winLines = await page.evaluate(`(() => { const el=document.getElementById('resultMsg'); const r=el.getBoundingClientRect(); const range=document.createRange(); range.selectNodeContents(el); const rects=[...range.getClientRects()]; return {height:Math.round(r.height), lines:new Set(rects.map(x=>Math.round(x.top))).size, text:el.textContent}; })()`);
  console.log('  win message layout', winLines);
  check(winLines.lines === 1, 'win message fits on one tidy line', JSON.stringify(winLines));

  // ---- Sound preference survives a reload ----
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await page.evaluate(`document.getElementById('resultHome').click()`);
  await sleep(120);
  const soundCenter = await center(`document.querySelector('#menuScreen .js-sound-btn')`);
  await page.tap(soundCenter.x, soundCenter.y);
  await sleep(250);
  await page.reload();
  await sleep(260);
  check(await page.evaluate(`document.body.classList.contains('sound-off') && document.querySelector('#menuScreen .js-sound-btn').getAttribute('aria-pressed') === 'false'`), 'muted sound preference survives reload');
  // Restore enabled for any following manual use of this browser profile (temp profile only).
  const soundCenter2 = await center(`document.querySelector('#menuScreen .js-sound-btn')`);
  await page.tap(soundCenter2.x, soundCenter2.y);
  await sleep(180);
  check(await page.evaluate(`!document.body.classList.contains('sound-off')`), 'sound can be enabled again from the menu');

  check(page.exceptions.length === 0, 'no uncaught page exceptions', page.exceptions.join(' | '));
  const errs = page.console.filter((x) => x.type === 'error');
  check(errs.length === 0, 'no console errors', JSON.stringify(errs));
} finally {
  await browser.close();
}
if (failures || page.exceptions.length) { console.error('EXTRA FAILURES:', failures); process.exitCode = 1; } else console.log('EXTRA OK');
