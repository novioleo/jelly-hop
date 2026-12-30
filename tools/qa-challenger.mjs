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
  if (!condition) { failures++; console.log('  ✗', message, extra); }
  else console.log('  ✓', message);
};
const read = (js) => page.evaluate(js);
const click = (selector) => page.evaluate(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); if(!e) return false; e.click(); return true; })()`);
const stateExpr = `(() => { const s=window.__JELLY_DEBUG__.getState(); return { active:s.active, locked:s.locked, mode:s.mode, n:s.n, total:s.total, boardCount:s.boardCount, tray:s.tray.length, trayTypes:s.tray.map(t=>t.type), moves:s.moves, pairs:s.pairs, rotations:s.rotations, score:s.score, finalScore:s.finalScore, result:s.result, endReason:s.endReason, dropWaves:s.dropWaves, iceTotal:s.iceTotal, iceRemaining:s.iceRemaining, seed:s.seed, roundMs:s.cfg.roundMs, dropEveryMs:s.cfg.dropEveryMs, dropSize:s.cfg.dropSize, trayCap:s.cfg.trayCap, rotationLimit:s.cfg.rotationLimit }; })()`;
const getState = () => read(stateExpr);
async function waitUnlocked(timeout = 5000) {
  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.active && !s.locked; })()`, timeout, 20);
}
async function startPaused(seed) {
  await page.evaluate(`window.__JELLY_DEBUG__.startWithSeed('challenger', ${seed})`);
  await waitUnlocked();
  await page.evaluate(`window.__JELLY_DEBUG__.pauseChallengerClock()`);
}
async function miniBoard(types) {
  await page.evaluate(`(() => {
    const D=window.__JELLY_DEBUG__, s=D.getState(), n=s.n;
    s.board=Array.from({length:n},()=>Array(n).fill(null));
    const types=${JSON.stringify(types)}; let id=70000;
    types.forEach((t,c)=>{ s.board[n-1][c]={ id:id++, type:t, iceLeft:0 }; });
    s.boardCount=types.length; s.tray=[]; s.iceTotal=0; s.iceRemaining=0;
    D.renderBoard(); D.renderTray(); D.updateRemaining();
  })()`);
}
async function pickColumn(col, until = '!s.locked') {
  const clicked = await click(`#boardGrid .tile.can-pick[data-col="${col}"]`);
  if (!clicked) throw new Error(`column ${col} is not clickable`);
  if (until === 'result') {
    await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return !s.locked || s.result !== null; })()`, 4000, 12);
  } else {
    await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return !s.locked; })()`, 4000, 12);
  }
}

try {
  await page.setViewport(390, 844, { mobile: true, deviceScaleFactor: 1 });
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await page.navigate(url);
  await sleep(220);
  await page.evaluate(`localStorage.removeItem(window.__JELLY_DEBUG__.scoreKey)`);
  await page.reload();
  await sleep(220);

  const generatorStress = await read(`(() => {
    const D=window.__JELLY_DEBUG__; let failures=0, generated=0;
    for (let i=1;i<=120;i++) {
      const seed=(i*2654435761)>>>0, log=[], cfg=D.resolveLevelConfig('challenger', seed);
      const cols=D.generateCols('challenger', seed, log);
      if (!cols) { failures++; continue; }
      const flat=cols.flat(), counts=new Array(cfg.m).fill(0); for (const t of flat) counts[t]++;
      const okShape = cfg.m===16 && cfg.types.length===16 && new Set(cfg.types).size===16 && flat.length===32 && counts.every(c=>c>0 && c%2===0);
      const okPath = D.verifyLog(cols,8,log,4);
      const opening = log.slice().reverse().findIndex(o=>o.kind!=='rot') === -1 ? log.length : log.slice().reverse().findIndex(o=>o.kind!=='rot');
      const quals=D.countRotationQualifications(cols,8,log,cfg.types);
      const iceBoard=D.boardFromCols(cols,cfg.types);
      const iceAssigned=D.assignIceBlocks(iceBoard,8,seed,quals,3);
      const iceTiles=iceBoard.flat().filter(t=>t&&t.iceLeft>0);
      const okIce = iceAssigned && iceTiles.length===3 && [1,3,5].every(t=>iceTiles.some(x=>x.iceMax===t));
      if (!okShape || !okPath.ok || opening < 10 || !okIce) failures++; else generated++;
    }
    return { failures, generated };
  })()`);
  check(generatorStress.failures === 0 && generatorStress.generated === 120, '120 challenger seeds generate valid 32-tile boards with four-slot-limited verified paths', JSON.stringify(generatorStress));

  // ---- Home entry + lobby ----
  check(await read(`document.querySelectorAll('.mode-card').length`) === 3, 'homepage now has three mode cards');
  check(await read(`Boolean(document.querySelector('.mode-card.challenger'))`), 'challenger entry exists on the homepage');
  await click('.mode-card.challenger');
  await sleep(120);
  check(await read(`(!challengerScreen.hidden) && menuScreen.hidden && gameScreen.hidden`), 'challenger card opens the new lobby page, not directly a game');
  const lobbyMetrics = await read(`(() => { const s=document.getElementById('challengerScreen'); return { scrollW:s.scrollWidth, clientW:s.clientWidth, rows:document.querySelectorAll('#challengerRanking .score-row').length, emptyVisible:!document.getElementById('challengerRankEmpty').hidden, best:document.getElementById('challengerBest').textContent }; })()`);
  check(lobbyMetrics.scrollW <= lobbyMetrics.clientW + 1, 'challenger lobby has no horizontal overflow', JSON.stringify(lobbyMetrics));
  check(lobbyMetrics.rows === 0 && lobbyMetrics.emptyVisible && lobbyMetrics.best === '—', 'empty leaderboard has a friendly zero-state');
  await page.screenshot(resolve(preview, '20-challenger-lobby.png'));
  await click('#challengerBack');
  await sleep(100);
  check(await read(`!menuScreen.hidden && challengerScreen.hidden`), 'back button returns from the challenger lobby to the home menu');
  await click('.mode-card.challenger');
  await sleep(80);
  await click('#challengerStart');
  await waitUnlocked();
  let s = await getState();
  check(s.mode === 'challenger' && s.n === 8, 'start button enters the challenger game');
  check(s.total === 32 && s.boardCount === 32, 'challenger starts with N×N×0.5 = 32 tiles');
  check(s.trayCap === 4 && s.rotationLimit === 12 && s.iceTotal === 3 && s.iceRemaining === 3, 'challenger setup is 4 tray slots, 12 spins, 3 ice blocks', JSON.stringify(s));
  check(s.roundMs === 60000 && s.dropEveryMs === 3000 && s.dropSize === 2, 'challenger config is 60s, a 2-tile drop every 3s');
  check(await read(`document.querySelectorAll('#trayRow .tray-slot').length`) === 4, 'only four tray slots are rendered');
  check(await read(`document.getElementById('levelName').textContent`) === '挑战者', 'top bar names the challenger mode');
  check(await read(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.dropTypes.length===18 && new Set(s.dropTypes).size===18; })()`), 'the drop pool keeps all 18 icon types');
  check(await read(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.typeKeys.length; })()`) === 16 && await read(`(() => { const s=window.__JELLY_DEBUG__.getState(); return new Set(s.typeKeys).size; })()`) === 16, 'initial half board uses 16 distinct types from the 18-icon pool');
  check(await read(`document.querySelectorAll('#boardGrid .tile.is-ice').length`) === 3, 'three iced jelly tiles are shown on the board');
  check(await read(`!document.getElementById('challengeHud').hidden && getComputedStyle(document.getElementById('challengeHud')).display !== 'none'`), 'challenge HUD is visible');
  const gameLayout = await read(`(() => { const gs=document.getElementById('gameScreen').getBoundingClientRect(); const sels=['.topbar','.challenge-hud','.board-zone','.tray-panel','.controls']; const rects=sels.map(x=>{const r=document.querySelector(x).getBoundingClientRect(); return {sel:x,top:r.top,bottom:r.bottom};}); return { screenBottom:gs.bottom, maxBottom:Math.max(...rects.map(r=>r.bottom)), rects, scrollW:document.getElementById('gameScreen').scrollWidth, clientW:document.getElementById('gameScreen').clientWidth, boardSize:getComputedStyle(document.getElementById('gameScreen')).getPropertyValue('--board-size') }; })()`);
  check(gameLayout.maxBottom <= gameLayout.screenBottom + 1 && gameLayout.scrollW <= gameLayout.clientW + 1, 'challenger game fits the 390×844 viewport without overflow', JSON.stringify(gameLayout));
  await page.screenshot(resolve(preview, '21-challenger-game.png'));
  const timeA = await read(`parseFloat(document.getElementById('hudTime').textContent)`);
  await sleep(320);
  const timeB = await read(`parseFloat(document.getElementById('hudTime').textContent)`);
  check(timeB < timeA && timeB > 0, '60-second countdown is visibly ticking', `${timeA} -> ${timeB}`);
  check(await read(`document.querySelector('.hud-time i').textContent`) === 's' && await read(`document.querySelector('.hud-drop-count').textContent`) === '×2', 'HUD time unit and drop-count elements render');

  // ---- Hiding the page pauses the round clock and drop schedule ----
  await page.evaluate(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); })()`);
  await sleep(80);
  const pausedSnap = await read(`(() => { const s=window.__JELLY_DEBUG__.getState(); return { pausedAt:s.clockPausedAt, roundEndsAt:s.roundEndsAt, nextDropAt:s.nextDropAt, hud:document.getElementById('hudTime').textContent, drop:document.getElementById('hudDropIn').textContent }; })()`);
  await sleep(420);
  const pausedSnap2 = await read(`(() => { const s=window.__JELLY_DEBUG__.getState(); return { pausedAt:s.clockPausedAt, roundEndsAt:s.roundEndsAt, nextDropAt:s.nextDropAt, hud:document.getElementById('hudTime').textContent, drop:document.getElementById('hudDropIn').textContent }; })()`);
  check(pausedSnap.pausedAt > 0 && JSON.stringify(pausedSnap) === JSON.stringify(pausedSnap2), 'hiding the page freezes the round clock and next-drop countdown', JSON.stringify({ pausedSnap, pausedSnap2 }));
  await page.evaluate(`(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); })()`);
  await sleep(280);
  const resumedSnap = await read(`(() => { const s=window.__JELLY_DEBUG__.getState(); return { pausedAt:s.clockPausedAt, roundEndsAt:s.roundEndsAt, hud:parseFloat(document.getElementById('hudTime').textContent) }; })()`);
  check(resumedSnap.pausedAt === 0 && resumedSnap.roundEndsAt > pausedSnap.roundEndsAt && resumedSnap.hud < parseFloat(pausedSnap.hud), 'returning to the page resumes both timers without jumping ahead', JSON.stringify(resumedSnap));

  // ---- First timed drop ----
  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.dropWaves === 1 && !s.locked; })()`, 5000, 30);
  s = await getState();
  const dropInfo = await read(`(() => { const s=window.__JELLY_DEBUG__.getState(); const fresh=[]; for (let r=0;r<s.n;r++) for (let c=0;c<s.n;c++) { const t=s.board[r][c]; if (t && t.id>32) fresh.push({ id:t.id, type:t.type, allowed:s.dropTypes.includes(t.type), ice:Boolean(t.iceLeft), r, c, aboveEmpty:s.board.slice(0,r).every(row=>!row[c]), hasSupport:r===s.n-1||Boolean(s.board[r+1][c]) }); } return { fresh, toast:document.getElementById('toast').textContent, dropHud:document.getElementById('hudDropIn').textContent, boardHeights:Array.from({length:s.n},(_,c)=>s.board.filter(r=>r[c]).length) }; })()`);
  check(s.dropWaves === 1 && s.boardCount === 34, 'after 3 seconds a wave of new jelly has dropped', JSON.stringify({ boardCount: s.boardCount, dropWaves: s.dropWaves }));
  check(dropInfo.fresh.length === 2 && dropInfo.fresh.every((t) => t.allowed && !t.ice), 'each wave drops two plain jelly chosen from the full 18-icon pool', JSON.stringify(dropInfo));
  check(dropInfo.toast.includes('空投') && dropInfo.fresh.every((t) => t.aboveEmpty && t.hasSupport), 'drop gives visible toast feedback and each new tile sits on top of its column');
  await page.screenshot(resolve(preview, '22-challenger-drop.png'));

  // ---- Drops vary in type and column instead of repeating a forced pair ----
  const sampleDrops = [];
  for (const seed of [101, 202, 303, 404, 505, 606, 707, 808, 909, 1010, 1111, 1212]) {
    await startPaused(seed);
    const wave = await read(`(async () => {
      const D=window.__JELLY_DEBUG__, s=D.getState();
      s.nextDropAt=performance.now()+100000;
      await D.dropChallengerWave();
      const tiles=[]; for (let r=0;r<s.n;r++) for (let c=0;c<s.n;c++) { const t=s.board[r][c]; if (t && t.id>32) tiles.push({ type:t.type, col:c }); }
      return tiles;
    })()`);
    sampleDrops.push(...wave);
  }
  const mixedWaves = [];
  for (let i = 0; i < sampleDrops.length; i += 2) mixedWaves.push(sampleDrops[i].type !== sampleDrops[i + 1].type);
  const distinctTypes = new Set(sampleDrops.map((t) => t.type)).size;
  const distinctColumns = new Set(sampleDrops.map((t) => t.col)).size;
  check(sampleDrops.length === 24 && mixedWaves.filter(Boolean).length >= 3, 'dropped jelly types are independent random rolls, not a forced same-type pair', JSON.stringify({ distinctTypes, mixed: mixedWaves.filter(Boolean).length }));
  check(distinctTypes >= 6 && distinctColumns >= 4, 'over 12 sampled waves, drop types and landing columns both vary broadly', JSON.stringify({ distinctTypes, distinctColumns, columns: sampleDrops.map((t) => t.col) }));
  const dropColumns = [...new Set(sampleDrops.map((t) => t.col))].sort((a, b) => a - b);
  check(dropColumns.length >= 4 && dropColumns[dropColumns.length - 1] - dropColumns[0] >= 4, 'landing spots span multiple columns instead of clustering in one area', JSON.stringify(dropColumns));

  // ---- Rotation quota + ice shattering ----
  await startPaused(1234567);
  s = await read(stateExpr);
  let iceAfterFive = null;
  for (let i = 0; i < 12; i++) {
    await click('.rot-btn.rot-cw');
    await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.rotations === ${i + 1} && !s.locked; })()`, 2500, 12);
    if (i === 4) iceAfterFive = (await getState()).iceRemaining;
  }
  s = await getState();
  check(s.rotations === 12, 'exactly twelve rotations are accepted');
  check(iceAfterFive === 0 && s.iceRemaining === 0, 'shattering three ice blocks is possible inside the spin budget', `after5=${iceAfterFive}`);
  check(await read(`[...document.querySelectorAll('.rot-btn')].every(b=>b.disabled)`) && await read(`document.getElementById('hudSpins').textContent`) === '0', 'both rotate buttons disable when the spin quota reaches zero');
  await click('.rot-btn.rot-ccw');
  await sleep(80);
  s = await getState();
  check(s.rotations === 12 && !s.locked, 'a disabled rotation button cannot spend a thirteenth spin');
  await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', bubbles: true }))`);
  await sleep(80);
  s = await getState();
  check(s.rotations === 12, 'the Q rotation shortcut is also rejected at zero remaining spins');

  // ---- Candidate-tray capacity 4 and pairing from a 3-full tray ----
  await startPaused(22334455);
  const fourTypes = await read(`window.__JELLY_DEBUG__.getState().dropTypes.slice(0,4)`);
  await miniBoard([fourTypes[0], fourTypes[1], fourTypes[2], fourTypes[3]]);
  for (let c = 0; c < 3; c++) await pickColumn(c);
  s = await getState();
  check(s.active && s.tray === 3 && s.moves === 3, 'three different jellies can sit in the four-slot tray');
  await pickColumn(3, 'result');
  await page.waitFor(`(() => window.__JELLY_DEBUG__.getState().result !== null)()`, 3000, 12);
  s = await getState();
  check(s.result === 'lose' && s.endReason === 'tray' && s.tray === 4, 'a fourth different jelly overflows the four-slot tray', JSON.stringify(s));
  check(await read(`document.getElementById('resultTitle').textContent`) === '格子满出来啦' && await read(`document.getElementById('resultMsg').textContent`).then((m) => m.includes('4 颗')), 'tray-full result explains the four-slot loss');

  await startPaused(22334456);
  await miniBoard([fourTypes[0], fourTypes[1], fourTypes[2], fourTypes[0]]);
  for (let c = 0; c < 3; c++) await pickColumn(c);
  s = await getState();
  check(s.tray === 3 && s.score === 0, 'tray holds three different jellies before a rescue pair');
  await pickColumn(3);
  s = await getState();
  check(s.active && s.tray === 2 && s.score === 100 && s.pairs === 1, 'picking a matching fourth tile clears the pair instead of losing', JSON.stringify({ tray: s.tray, score: s.score, active: s.active }));

  // ---- Full 32-tile verified solution: +100 per pair then 10000 jackpot ----
  await startPaused(7654321);
  const ops = await read(`(() => { const D=window.__JELLY_DEBUG__, s=D.getState(), log=[]; const cols=D.generateCols('challenger', s.seed, log); let maxTray=0, sim=null; return log.slice().reverse().map(o=>o.kind==='click'?{kind:'click',col:o.col}:{kind:'rot',dir:o.dir}); })()`);
  check(ops.length === 42 && ops.filter((o) => o.kind === 'rot').length === 10, 'challenger seed has a 10-spin + 32-pick verified path');
  const verified = await read(`(() => { const D=window.__JELLY_DEBUG__, s=D.getState(), log=[]; const cols=D.generateCols('challenger', s.seed, log); return D.verifyLog(cols, 8, log, 4); })()`);
  check(verified.ok && verified.clicks === 32 && verified.left === 0, 'pure verifier accepts the path with a four-slot tray limit', JSON.stringify(verified));
  let maxTraySeen = 0;
  let scoreBeforeClear = 0;
  let failedMove = null;
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    const selector = op.kind === 'rot' ? `.rot-btn[data-dir="${op.dir}"]` : `#boardGrid .tile.can-pick[data-col="${op.col}"]`;
    const ok = await click(selector);
    if (!ok) { failedMove = { i, op, s: await getState() }; break; }
    await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return !s.locked || s.result !== null; })()`, 3000, 10);
    const cur = await getState();
    maxTraySeen = Math.max(maxTraySeen, cur.tray);
    if (i + 1 < ops.length && cur.result !== null) { failedMove = { i, op, cur }; break; }
    if (i < ops.length - 1) scoreBeforeClear = cur.score;
  }
  check(!failedMove, 'all 42 verified solution operations can be performed through real DOM clicks', failedMove ? JSON.stringify(failedMove) : '');
  await page.waitFor(`(() => window.__JELLY_DEBUG__.getState().result !== null)()`, 2500, 10);
  s = await getState();
  check(maxTraySeen <= 3, 'the verified four-slot path never needs more than three resolved tray tiles', `max=${maxTraySeen}`);
  check(s.result === 'win' && s.endReason === 'clear' && s.score === 10000 && s.finalScore === 10000, 'clearing board and tray sets the final score directly to 10000', JSON.stringify({ result: s.result, reason: s.endReason, score: s.score }));
  check(s.pairs === 16 && s.moves === 32 && s.rotations === 10, 'clear run keeps correct stats: 16 pairs, 32 picks, 10 rotations');
  check(scoreBeforeClear === 1500, 'a regular pair is worth 100 points before the jackpot override', `beforeClear=${scoreBeforeClear}`);
  const clearView = await read(`(() => ({ title:document.getElementById('resultTitle').textContent, msg:document.getElementById('resultMsg').textContent, stat:document.getElementById('statScore').textContent, kind:document.getElementById('resultOverlay').dataset.kind, mode:document.getElementById('resultOverlay').dataset.mode, again:document.getElementById('resultAgain').textContent, home:document.getElementById('resultHome').textContent, confetti:document.querySelectorAll('#fxLayer .confetti').length, scores:JSON.parse(localStorage.getItem(window.__JELLY_DEBUG__.scoreKey)||'[]') }))()`);
  check(clearView.title === '完美清盘！' && clearView.stat === '10000' && clearView.kind === 'win', 'jackpot result dialog shows the perfect-clear title and 10000 score', JSON.stringify(clearView));
  check(clearView.scores.length === 1 && clearView.scores[0].score === 10000 && clearView.scores[0].reason === 'clear', '10000 clear is saved as the first local leaderboard entry');
  await page.screenshot(resolve(preview, '23-challenger-clear.png'));
  await click('#resultHome');
  await sleep(120);
  check(await read(`!challengerScreen.hidden && gameScreen.hidden`), 'result home returns to the challenger lobby');
  const rankAfterClear = await read(`(() => ({ rows:document.querySelectorAll('#challengerRanking .score-row').length, best:document.getElementById('challengerBest').textContent, first:document.querySelector('#challengerRanking .score-row .score-points b')?.textContent || '', text:document.getElementById('challengerRanking').textContent }))()`);
  check(rankAfterClear.rows === 1 && rankAfterClear.best === '10000' && rankAfterClear.first === '10000' && rankAfterClear.text.includes('完美清盘'), 'lobby ranking shows the 10000 perfect-clear entry', JSON.stringify(rankAfterClear));
  await page.screenshot(resolve(preview, '24-challenger-ranking.png'));

  // ---- Time-up result after a scored pair ----
  await click('#challengerStart');
  await waitUnlocked();
  await page.evaluate(`window.__JELLY_DEBUG__.pauseChallengerClock()`);
  await miniBoard([fourTypes[0], fourTypes[1], fourTypes[0], fourTypes[2]]);
  await pickColumn(0);
  await pickColumn(2);
  s = await getState();
  check(s.active && s.score === 100 && s.boardCount === 2, 'one matching pair earns 100 points in a live challenger run', JSON.stringify({ score: s.score, boardCount: s.boardCount, active: s.active }));
  await page.evaluate(`(() => { const D=window.__JELLY_DEBUG__; D.resumeChallengerClock(); const s=D.getState(); s.roundEndsAt=performance.now()+140; s.nextDropAt=performance.now()+100000; })()`);
  await page.waitFor(`(() => window.__JELLY_DEBUG__.getState().result !== null)()`, 2500, 12);
  s = await getState();
  check(s.result === 'score' && s.endReason === 'timeup' && s.finalScore === 100, 'time-up finishes the round and keeps earned score', JSON.stringify({ result: s.result, reason: s.endReason, finalScore: s.finalScore }));
  const timeView = await read(`(() => ({ title:document.getElementById('resultTitle').textContent, stat:document.getElementById('statScore').textContent, kind:document.getElementById('resultOverlay').dataset.kind, msg:document.getElementById('resultMsg').textContent, scores:JSON.parse(localStorage.getItem(window.__JELLY_DEBUG__.scoreKey)||'[]') }))()`);
  check(timeView.title === '60 秒到！' && timeView.stat === '100' && timeView.kind === 'score', 'time-up dialog shows final score in score-result styling', JSON.stringify(timeView));
  check(timeView.scores.length === 2 && timeView.scores[0].score === 10000 && timeView.scores[1].score === 100 && timeView.scores[1].reason === 'timeup', 'leaderboard sorts the time-up score below the 10000 jackpot', JSON.stringify(timeView.scores));

  // ---- Board full via a real drop when only one cell remains ----
  await click('#resultAgain');
  await waitUnlocked();
  await page.evaluate(`window.__JELLY_DEBUG__.pauseChallengerClock()`);
  const fill = await read(`(() => { const D=window.__JELLY_DEBUG__, s=D.getState(), n=s.n, ty=s.dropTypes; const b=Array.from({length:n},()=>Array(n).fill(null)); let id=80000; for(let r=1;r<n;r++) for(let c=0;c<n;c++) b[r][c]={id:id++, type:ty[(r*n+c)%ty.length], iceLeft:0}; for(let c=0;c<7;c++) b[0][c]={id:id++, type:ty[c], iceLeft:0}; s.board=b; s.boardCount=63; s.nextTileId=id+10; s.iceTotal=0; s.iceRemaining=0; D.renderBoard(); D.updateRemaining(); s.nextDropAt=performance.now()+100000; return {free:n*n-s.boardCount, boardCount:s.boardCount}; })()`);
  check(fill.boardCount === 63 && fill.free === 1, 'test fixture leaves exactly one empty cell before the next wave');
  await page.evaluate(`window.__JELLY_DEBUG__.dropChallengerWave()`);
  await page.waitFor(`(() => window.__JELLY_DEBUG__.getState().result !== null)()`, 3000, 12);
  s = await getState();
  const fullView = await read(`(() => ({ title:document.getElementById('resultTitle').textContent, msg:document.getElementById('resultMsg').textContent, kind:document.getElementById('resultOverlay').dataset.kind }))()`);
  check(s.result === 'lose' && s.endReason === 'full' && s.boardCount === 64, 'a drop that fills the 64th cell triggers board-full failure', JSON.stringify({ result: s.result, reason: s.endReason, boardCount: s.boardCount }));
  check(fullView.title === '棋盘铺满啦' && fullView.kind === 'lose', 'board-full result has its own title and lose styling', JSON.stringify(fullView));
  await page.screenshot(resolve(preview, '25-challenger-board-full.png'));

  // ---- Leaderboard survives a page reload ----
  await click('#resultHome');
  await sleep(120);
  const beforeReload = await read(`document.querySelectorAll('#challengerRanking .score-row').length`);
  check(beforeReload === 2, 'ranking still has the two scored runs after the zero-score board-full');
  await page.reload();
  await sleep(250);
  await click('.mode-card.challenger');
  await sleep(100);
  const persisted = await read(`(() => ({ rows:document.querySelectorAll('#challengerRanking .score-row').length, best:document.getElementById('challengerBest').textContent, text:document.getElementById('challengerRanking').textContent }))()`);
  check(persisted.rows === 2 && persisted.best === '10000' && persisted.text.includes('60 秒完赛'), 'local leaderboard persists after reload', JSON.stringify(persisted));
  await page.screenshot(resolve(preview, '26-challenger-ranking-persisted.png'));

  check(page.exceptions.length === 0, 'no uncaught exceptions in challenger flows', page.exceptions.join(' | '));
  const errs = page.console.filter((x) => x.type === 'error');
  check(errs.length === 0, 'no console errors in challenger flows', JSON.stringify(errs));
} finally {
  await browser.close();
}
if (failures || page.exceptions.length) {
  console.error('CHALLENGER FAILURES:', failures);
  process.exitCode = 1;
} else {
  console.log('CHALLENGER OK');
}
