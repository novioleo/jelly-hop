import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { launchBrowser, sleep } from './cdp.mjs';

const root = resolve(import.meta.dirname, '..');
const url = pathToFileURL(resolve(root, 'dist', '兔兔果冻棋.html')).href;
const preview = resolve(root, 'preview');
const browser = await launchBrowser();
const page = browser.page;
let failures = 0;
const check = (condition, message, extra = '') => {
  if (!condition) { failures++; console.log('  ✗', message, extra); } else console.log('  ✓', message);
};

async function rectOf(expr) {
  return page.evaluate(`(() => { const el = ${expr}; if (!el) return null; const r = el.getBoundingClientRect(); return { x:r.left+r.width/2, y:r.top+r.height/2, w:r.width, h:r.height }; })()`);
}
async function clickReal(targetExpr) {
  const p = await rectOf(targetExpr);
  if (!p) throw new Error('missing element for click: ' + targetExpr);
  await page.click(p.x, p.y);
}
async function getState() {
  return page.evaluate(`(() => { const s=window.__JELLY_DEBUG__.getState(); return {
    active:s.active, locked:s.locked, mode:s.mode, n:s.n, typeKeys:s.typeKeys, seed:s.seed, total:s.total,
    boardCount:s.boardCount, moves:s.moves, pairs:s.pairs, rotations:s.rotations, result:s.result,
    tray:s.tray.map(t=>t.type), trayLength:s.tray.length,
    bottom:Array.from({length:s.n},(_,c)=>s.board[s.n-1][c] ? s.board[s.n-1][c].type : null),
  }; })()`);
}
async function waitUnlocked(timeout = 6000) {
  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.active && !s.locked; })()`, timeout, 35);
}

try {
  await page.setViewport(390, 844, { mobile: true, deviceScaleFactor: 1 });
  await page.navigate(url);
  await sleep(350);
  const anyRabbit = await page.evaluate(`document.querySelectorAll('.bunny-svg, .bunny-mount, #gameBunny, .rabbit-dock, .hero-bunny').length`);
  check(anyRabbit === 0, 'homepage and game markup contain no rabbit illustration');
  check(await page.evaluate(`document.querySelectorAll('.mode-card').length`) === 3, 'homepage offers tutorial, challenge and challenger modes');

  // Enter tutorial with a genuine pointer click.
  await clickReal(`document.querySelector('.mode-card.tutorial')`);
  await waitUnlocked();
  await sleep(120);
  let s = await getState();
  check(s.mode === 'tutorial' && s.n === 6 && s.typeKeys.length === 4 && s.boardCount === 26, 'tutorial is 6x6, 4 types, 26 tiles');
  check(s.trayLength === 0 && s.active && !s.locked, 'tutorial starts unlocked with empty tray');
  const initialHints = await page.evaluate(`document.querySelectorAll('#boardGrid .cell.is-hint').length`);
  check(initialHints === s.bottom.filter((x) => x !== null).length && initialHints > 0, 'tutorial highlights all pickable bottom-row jelly tiles', `${initialHints}`);
  await page.waitFor(`(() => { const a=window.__JELLY_DEBUG__.sound(); return a.bgmStatus==='ready' && !a.bgmPaused && a.bgmCurrentTime>0.05; })()`, 6000, 30);
  let sound = await page.evaluate(`window.__JELLY_DEBUG__.sound()`);
  check(!sound.paused && sound.currentTime > 0 && sound.clickBufferReady, 'BGM starts and click buffer is ready', JSON.stringify(sound));
  await sleep(300);
  sound = await page.evaluate(`window.__JELLY_DEBUG__.sound()`);
  check(!sound.paused && sound.currentTime > 0.2, 'BGM is advancing', JSON.stringify(sound));

  // Tap a tile above the bottom row: nothing may be picked, and the mask +
  // explanation should make the reachable row obvious.
  const deniedTarget = await page.evaluate(`(() => { const s=window.__JELLY_DEBUG__.getState(); for(let r=0;r<s.n-1;r++) for(let c=0;c<s.n;c++) if(s.board[r][c]) { const cell=document.querySelector('#boardGrid .cell[data-r="'+r+'"][data-c="'+c+'"]'); const rr=cell.getBoundingClientRect(); return {x:rr.left+rr.width/2,y:rr.top+rr.height/2,r,c}; } return null; })()`);
  check(Boolean(deniedTarget), 'tutorial has an upper-row tile to test the unreachable feedback');
  const beforeDeny = await getState();
  await page.click(deniedTarget.x, deniedTarget.y);
  await sleep(190);
  const denyView = await page.evaluate(`(() => { const m=document.getElementById('noReachMask'); const cs=getComputedStyle(m); return {show:m.classList.contains('is-show'),opacity:Number(cs.opacity),visibility:cs.visibility,denied:document.querySelectorAll('#boardGrid .cell.is-denied').length,title:m.querySelector('b').textContent,sub:m.querySelector('small').textContent,live:document.getElementById('srStatus').textContent}; })()`);
  check(denyView.show && denyView.opacity > .85 && denyView.visibility === 'visible', 'tapping an upper-row tile reveals the unreachable-row mask', JSON.stringify(denyView));
  check(denyView.denied === 1 && denyView.title.includes('够不到') && denyView.sub.includes('最下面一排'), 'the tapped cell is marked and the mask explains the bottom-row rule', JSON.stringify(denyView));
  check(denyView.live.includes('只能摘最下面一排'), 'the denial is announced through the polite live region', denyView.live);
  const afterDeny = await getState();
  check(afterDeny.moves === beforeDeny.moves && afterDeny.trayLength === beforeDeny.trayLength && afterDeny.boardCount === beforeDeny.boardCount && !afterDeny.locked, 'denied taps never pick a tile or lock the board');
  await page.screenshot(resolve(preview, '04a-denied-upper-mask.png'));
  await sleep(1250);
  check(await page.evaluate(`!document.getElementById('noReachMask').classList.contains('is-show') && document.querySelectorAll('#boardGrid .cell.is-denied').length === 0`), 'the unreachable mask fades away after a short beat');

  // Click one bottom jelly with a real pointer click. Check BGM never pauses.
  const beforeBgm = await page.evaluate(`window.__JELLY_DEBUG__.sound()`);
  const pickTarget = await page.evaluate(`(() => { const el=document.querySelector('#boardGrid .tile.can-pick'); const r=el.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2,col:Number(el.dataset.col),id:Number(el.dataset.id)}; })()`);
  const beforeFirstBoard = await page.evaluate(`JSON.parse(JSON.stringify(window.__JELLY_DEBUG__.getState().board))`);
  await page.click(pickTarget.x, pickTarget.y);
  await sleep(45);
  const mid = await getState();
  check(mid.locked, 'tile flight briefly locks input');
  await sleep(170);
  await page.screenshot(resolve(preview, '04-tutorial-flying.png'));
  await waitUnlocked();
  await sleep(80);
  s = await getState();
  check(s.moves === 1 && s.boardCount === 25 && s.trayLength === 1 && s.pairs === 0, 'first pick enters tray and removes one board tile', JSON.stringify(s));
  const gravityCheck = await page.evaluate(`(() => { const s=window.__JELLY_DEBUG__.getState(); const old=${JSON.stringify(beforeFirstBoard)}; const c=${pickTarget.col}; const n=s.n; let ok=true; for(let r=0;r<n;r++){ const expected=r>0?old[r-1][c]:null; const got=s.board[r][c]?s.board[r][c].id:null; const want=expected?expected.id:null; if(got!==want) ok=false; } return {ok,newBottom:s.board[n-1][c]?.id,oldAbove:old[n-2][c]?.id}; })()`);
  check(gravityCheck.ok && gravityCheck.newBottom === gravityCheck.oldAbove, 'the tile above drops into the picked tile original cell', JSON.stringify(gravityCheck));
  check(await page.evaluate(`document.querySelectorAll('#trayRow .tray-slot.filled').length`) === 1, 'one tray slot is visibly filled');
  await sleep(360);
  const afterClickBgm = await page.evaluate(`window.__JELLY_DEBUG__.sound()`);
  check(!afterClickBgm.bgmPaused && afterClickBgm.bgmCurrentTime > beforeBgm.bgmCurrentTime + 0.2, 'BGM keeps playing continuously through click SFX', `${beforeBgm.bgmCurrentTime.toFixed(2)} -> ${afterClickBgm.bgmCurrentTime.toFixed(2)}`);
  check(Math.abs(afterClickBgm.volume - 0.42) < 0.02, 'click SFX does not duck BGM volume', `${afterClickBgm.volume}`);
  check(afterClickBgm.sfxPlayed > beforeBgm.sfxPlayed && afterClickBgm.clickBufferReady, 'click SFX plays on its own Web Audio graph', JSON.stringify({ before: beforeBgm.sfxPlayed, after: afterClickBgm.sfxPlayed }));
  const matchHintCount = await page.evaluate(`document.querySelectorAll('#boardGrid .cell.is-hint').length`);
  check(matchHintCount === s.bottom.filter((x, i) => x !== null && x === s.tray[0]).length, 'tutorial now hints matching bottom-row tiles', `${matchHintCount}`);
  await page.screenshot(resolve(preview, '05-tutorial-one-picked.png'));

  // Pick a matching tile to verify pair removal and tray compaction.
  const wanted = s.tray[0];
  let prePairRotations = 0;
  while (prePairRotations < 4 && !(await page.evaluate(`Boolean(document.querySelector('#boardGrid .tile.can-pick[data-type="${wanted}"]'))`))) {
    await clickReal(`document.querySelector('.rot-btn.rot-cw')`);
    await waitUnlocked();
    await sleep(70);
    prePairRotations++;
  }
  check(prePairRotations < 4, 'a matching tutorial tile is reachable, rotating first when necessary', `rotations=${prePairRotations}`);
  await clickReal(`document.querySelector('#boardGrid .tile.can-pick[data-type="${wanted}"]')`);
  await sleep(250);
  await page.screenshot(resolve(preview, '06-tutorial-pair-popping.png'));
  await waitUnlocked();
  s = await getState();
  check(s.moves === 2 && s.pairs === 1 && s.trayLength === 0 && s.boardCount === 24, 'matching pair disappears after the newcomer enters the tray', JSON.stringify(s));
  check(await page.evaluate(`document.querySelectorAll('#trayRow .tray-slot.filled').length`) === 0, 'tray is empty after the pair vanishes');
  const coach = await page.evaluate(`document.getElementById('coachText').textContent`);
  check(coach.includes('旋转'), 'tutorial prompts the first rotation after a pair', coach);
  const glow = await page.evaluate(`document.querySelectorAll('.rot-btn.coach-glow').length`);
  check(glow === (prePairRotations === 0 ? 2 : 0), prePairRotations === 0 ? 'both rotation buttons glow in the tutorial step' : 'after an earlier rotation the tutorial moves on to open practice');

  // Rotate CW with a real click; capture mid-spin and verify the pure matrix result.
  const beforeRot = await page.evaluate(`(() => { const s=window.__JELLY_DEBUG__.getState(); return JSON.parse(JSON.stringify(s.board)); })()`);
  const beforeRotCount = s.boardCount;
  await clickReal(`document.querySelector('.rot-btn.rot-cw')`);
  await sleep(110);
  await page.screenshot(resolve(preview, '07-tutorial-rotating.png'));
  await waitUnlocked();
  await sleep(80);
  s = await getState();
  check(s.rotations === prePairRotations + 1 && s.boardCount === beforeRotCount, 'CW rotate completes and keeps the tile count');
  const rotateMatches = await page.evaluate(`(() => { const D=window.__JELLY_DEBUG__; const s=D.getState(); const expected=D.rotateBoardWithGravity(${JSON.stringify(beforeRot)}, 6, 'cw'); const ids=(b)=>b.map(row=>row.map(t=>t?t.id:null)); return JSON.stringify(ids(s.board)) === JSON.stringify(ids(expected)); })()`);
  check(rotateMatches, 'CW rotation + gravity matches the pure rule implementation');
  await page.screenshot(resolve(preview, '08-tutorial-after-rotate.png'));
  await sleep(320);
  const afterRotBgm = await page.evaluate(`window.__JELLY_DEBUG__.sound()`);
  check(!afterRotBgm.bgmPaused && afterRotBgm.bgmCurrentTime > afterClickBgm.bgmCurrentTime + 0.4, 'BGM continues through rotation SFX', `${afterClickBgm.bgmCurrentTime.toFixed(2)} -> ${afterRotBgm.bgmCurrentTime.toFixed(2)}`);

  // Mute and resume: BGM / SFX toggle, resuming from its own position.
  const posBeforeMute = afterRotBgm.bgmCurrentTime;
  await clickReal(`document.querySelector('#gameScreen .js-sound-btn')`);
  await sleep(650);
  const muted = await page.evaluate(`window.__JELLY_DEBUG__.sound()`);
  check(muted.enabled === false && muted.bgmPaused === true, 'sound toggle pauses BGM', JSON.stringify(muted));
  await clickReal(`document.querySelector('#gameScreen .js-sound-btn')`);
  await sleep(500);
  const unmuted = await page.evaluate(`window.__JELLY_DEBUG__.sound()`);
  check(unmuted.enabled === true && unmuted.bgmPaused === false && unmuted.bgmCurrentTime >= posBeforeMute - 0.3, 'sound toggle resumes BGM from its previous position', JSON.stringify({ posBeforeMute, unmuted }));

  // Keys and restart.
  const seedBefore = s.seed;
  await clickReal(`document.querySelector('#restartBtn')`);
  await waitUnlocked();
  await sleep(80);
  s = await getState();
  check(s.seed !== seedBefore && s.moves === 0 && s.boardCount === 26 && s.trayLength === 0, 'restart shuffles a brand-new tutorial board', JSON.stringify({seedBefore, seed:s.seed}));

  // Back home, then enter the challenge.
  await clickReal(`document.querySelector('#homeBtn')`);
  await sleep(250);
  check(await page.evaluate(`!document.getElementById('menuScreen').hidden && document.getElementById('gameScreen').hidden`), 'home returns to the level picker');
  await clickReal(`document.querySelector('.mode-card.challenge')`);
  await waitUnlocked();
  await sleep(100);
  s = await getState();
  check(s.mode === 'challenge' && s.n === 8 && s.typeKeys.length === 18 && s.boardCount === 48, 'challenge is 8x8, 18 types, 48 tiles');
  const counts = await page.evaluate(`(() => { const s=window.__JELLY_DEBUG__.getState(); const c={}; s.board.flat().forEach(t=>{if(t)c[t.type]=(c[t.type]||0)+1}); return c; })()`);
  check(Object.keys(counts).length === 18 && Object.values(counts).every((n) => n % 2 === 0), 'every one of the 18 image types appears an even number of times', JSON.stringify(counts));
  await page.screenshot(resolve(preview, '09-challenge-fresh.png'));
  const denied16 = await page.evaluate(`(() => { const s=window.__JELLY_DEBUG__.getState(); for(let r=0;r<s.n-1;r++) for(let c=0;c<s.n;c++) if(s.board[r][c] && !(s.board[r][c].iceLeft>0)) { const cell=document.querySelector('#boardGrid .cell[data-r="'+r+'"][data-c="'+c+'"]'); const rr=cell.getBoundingClientRect(); return {x:rr.left+rr.width/2,y:rr.top+rr.height/2}; } return null; })()`);
  const challengeBeforeDeny = await getState();
  await page.click(denied16.x, denied16.y);
  await sleep(200);
  const mask16 = await page.evaluate(`(() => { const m=document.getElementById('noReachMask'); return {show:m.classList.contains('is-show'), opacity:Number(getComputedStyle(m).opacity), denied:document.querySelectorAll('#boardGrid .cell.is-denied').length}; })()`);
  const challengeAfterDeny = await getState();
  check(mask16.show && mask16.opacity > .85 && mask16.denied === 1, 'the unreachable-row mask also works on the 8x8 challenge board', JSON.stringify(mask16));
  check(challengeAfterDeny.moves === challengeBeforeDeny.moves && challengeAfterDeny.boardCount === 48 && !challengeAfterDeny.locked, 'a denied challenge tap preserves the board and game state');
  await page.screenshot(resolve(preview, '13-challenge-denied-mask.png'));
  await sleep(1200);
  check(page.exceptions.length === 0, 'no uncaught page exceptions', page.exceptions.join(' | '));
} finally {
  await browser.close();
}
if (failures || page.exceptions.length) { console.error('INTERACTION FAILURES:', failures); process.exitCode = 1; } else console.log('INTERACTION OK');
