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

async function getState() {
  return page.evaluate(`(() => { const s=window.__JELLY_DEBUG__.getState(); return {
    active:s.active, locked:s.locked, mode:s.mode, n:s.n, seed:s.seed, total:s.total, boardCount:s.boardCount,
    moves:s.moves, pairs:s.pairs, rotations:s.rotations, result:s.result, iceTotal:s.iceTotal, iceRemaining:s.iceRemaining,
    tray:s.tray.map(t=>t.type), trayLength:s.tray.length,
    bottom:Array.from({length:s.n},(_,c)=>s.board[s.n-1][c] ? s.board[s.n-1][c].type : null),
  }; })()`);
}
async function waitUnlocked(timeout = 4000) {
  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return (s.active && !s.locked) || s.result !== null; })()`, timeout, 12);
}
async function prepareSolution(mode, seed) {
  return page.evaluate(`(() => {
    const D=window.__JELLY_DEBUG__; const log=[];
    const cols=D.generateCols(${JSON.stringify(mode)}, ${seed >>> 0}, log);
    const opts=D.LEVELS[${JSON.stringify(mode)}];
    const verify=D.verifyLog(cols, opts.n, log);
    return { cols, colsTypes: cols.map(stack => stack.map(i => opts.types[i])), log: log.map(o=>o.kind==='click' ? {kind:'click', col:o.col, type:opts.types[o.type]} : {kind:'rot', col:-1, type:null, dir:o.dir}), verify };
  })()`);
}
async function boardTypesFromState() {
  return page.evaluate(`(() => { const s=window.__JELLY_DEBUG__.getState(); const n=s.n; const cols=Array.from({length:n},()=>[]); for(let c=0;c<n;c++) for(let r=n-1;r>=0;r--) { const t=s.board[r][c]; if(t) cols[c].push(t.type); } return cols; })()`);
}
async function playLog(mode, seed, label) {
  const solution = await prepareSolution(mode, seed);
  check(solution.verify.ok, `${label}: generated board has a verified full solution`, JSON.stringify(solution.verify));
  await page.evaluate(`window.__JELLY_DEBUG__.startWithSeed(${JSON.stringify(mode)}, ${seed >>> 0})`);
  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.active && !s.locked; })()`, 3000, 12);
  const stateCols = await boardTypesFromState();
  check(JSON.stringify(stateCols) === JSON.stringify(solution.colsTypes), `${label}: UI board matches the generated board`);
  if (mode === 'challenge') {
    const startIce = await getState();
    check(startIce.iceTotal === 23 && startIce.iceRemaining === 23 && startIce.rotations === 0, `${label}: challenge starts with 23 intact ice blocks`, JSON.stringify(startIce));
  }
  let steps = 0;
  let rotations = 0;
  let maxTray = 0;
  let firstPickChecked = false;
  for (let i = solution.log.length - 1; i >= 0; i--) {
    const op = solution.log[i];
    const before = await getState();
    if (before.result) break;
    maxTray = Math.max(maxTray, before.trayLength);
    if (op.kind === 'rot') {
      await page.evaluate(`document.querySelector('.rot-btn[data-dir="${op.dir}"]').click()`);
      rotations++;
    } else {
      if (mode === 'challenge' && !firstPickChecked) {
        firstPickChecked = true;
        check(before.iceRemaining === 0 && before.rotations >= 10, `${label}: all ice is shattered by the opening rotation chain before the first pick`, JSON.stringify({ rotations: before.rotations, iceRemaining: before.iceRemaining }));
      }
      const clicked = await page.evaluate(`(() => { const tile=document.querySelector('#boardGrid .tile.can-pick[data-col="${op.col}"]'); if(!tile) return null; const type=tile.dataset.type; tile.click(); return type; })()`);
      if (clicked !== op.type) {
        check(false, `${label}: UI bottom tile matches solution step`, `step ${i}, expected ${op.type}, got ${clicked}`);
        break;
      }
      steps++;
    }
    await waitUnlocked();
  }
  const end = await getState();
  const title = await page.evaluate(`document.getElementById('resultTitle').textContent`);
  const visible = await page.evaluate(`!document.getElementById('resultOverlay').hidden`);
  const stats = await page.evaluate(`({moves:document.getElementById('statMoves').textContent, pairs:document.getElementById('statPairs').textContent})`);
  check(end.result === 'win' && end.boardCount === 0 && end.trayLength === 0, `${label}: cleared board & tray triggers a win`, JSON.stringify(end));
  if (mode === 'challenge') check(end.iceRemaining === 0 && rotations >= 10, `${label}: win required at least 10 real rotations and broke every ice block`, JSON.stringify({ rotations, iceRemaining: end.iceRemaining }));
  else check(end.iceTotal === 0, `${label}: tutorial has no ice blocks`);
  check(stats.moves === String(steps) && stats.pairs === String(steps / 2), `${label}: result stats match the playthrough`, JSON.stringify({ stats, steps }));
  check(visible && title === '清空啦！', `${label}: win dialog is visible`, `${visible} / ${title}`);
  console.log(`  · ${label}: ${steps} picks, ${rotations} rotates, max tray ${maxTray}`);
  return { end, steps, rotations };
}

try {
  await page.setViewport(390, 844, { mobile: true, deviceScaleFactor: 1 });
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await page.navigate(url);
  check(await page.evaluate(`matchMedia('(prefers-reduced-motion: reduce)').matches`), 'reduced-motion test mode is active');

  // 1. Tutorial can be solved from start to finish through the real UI.
  const tutorial = await playLog('tutorial', 17000051, 'tutorial win');
  await page.screenshot(resolve(preview, 'win-tutorial-reduced.png'));

  // 2. "Again" gives a fresh shuffled tutorial board and hides the result card.
  await page.evaluate(`document.getElementById('resultAgain').click()`);
  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.active && !s.locked; })()`, 3000, 12);
  const again = await getState();
  check(again.result === null && again.seed !== tutorial.end.seed && again.boardCount === 26 && again.moves === 0, 'again starts a fresh random tutorial board');
  check(await page.evaluate(`document.getElementById('resultOverlay').hidden`), 'again hides the result dialog');

  // 3. Full 15x15 challenge is solvable through real UI events as well.
  const challenge = await playLog('challenge', 19000057, 'challenge win');
  await page.screenshot(resolve(preview, 'win-challenge-reduced.png'));
  await page.evaluate(`document.getElementById('resultHome').click()`);
  await sleep(200);
  check(await page.evaluate(`!document.getElementById('menuScreen').hidden`), 'result dialog can return to the mode picker');

  // 4. Play until the tray is full. At four distinct items, first rescue a pair
  //    (newcomer enters, then matches), then deliberately fill the fifth slot.
  const lossSeed = 271828182;
  await page.evaluate(`window.__JELLY_DEBUG__.startWithSeed('challenge', ${lossSeed})`);
  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.active && !s.locked; })()`, 3000, 12);
  const lossPrefix = await page.evaluate(`(() => { const D=window.__JELLY_DEBUG__; const log=[]; D.generateCols('challenge', ${lossSeed}, log); const dirs=[]; for(let i=log.length-1; i>=0 && log[i].kind==='rot'; i--) dirs.push(log[i].dir); return dirs; })()`);
  for (const dir of lossPrefix) {
    await page.evaluate(`document.querySelector('.rot-btn[data-dir="${dir}"]').click()`);
    await waitUnlocked();
  }
  const iceCleared = await getState();
  check(lossPrefix.length === 10 && iceCleared.iceRemaining === 0 && iceCleared.rotations === lossPrefix.length, 'the tray-filling test board first clears all ice with its opening rotation chain', JSON.stringify({ prefix: lossPrefix.length, iceRemaining: iceCleared.iceRemaining, rotations: iceCleared.rotations }));
  let rescued = false;
  let loopCount = 0;
  while (loopCount++ < 60) {
    const st = await getState();
    if (st.result) break;
    const traySet = new Set(st.tray);
    let col = -1;
    if (!rescued && st.tray.length === 4) {
      col = st.bottom.findIndex((type) => type !== null && traySet.has(type));
      if (col >= 0) {
        const oldPairs = st.pairs;
        const oldMoves = st.moves;
        await page.evaluate(`document.querySelector('#boardGrid .tile.can-pick[data-col="${col}"]').click()`);
        await waitUnlocked();
        const rescuedState = await getState();
        check(!rescuedState.result && rescuedState.trayLength === 3 && rescuedState.pairs === oldPairs + 1 && rescuedState.moves === oldMoves + 1, 'with 4 items in the tray, a matching newcomer enters first and saves the game', JSON.stringify(rescuedState));
        rescued = true;
        continue;
      }
      await page.evaluate(`document.querySelector('.rot-btn.rot-cw').click()`);
      await waitUnlocked();
      continue;
    }
    col = st.bottom.findIndex((type) => type !== null && !traySet.has(type));
    if (col >= 0) {
      await page.evaluate(`document.querySelector('#boardGrid .tile.can-pick[data-col="${col}"]').click()`);
      await waitUnlocked();
    } else {
      await page.evaluate(`document.querySelector('.rot-btn.rot-cw').click()`);
      await waitUnlocked();
    }
  }
  const lost = await getState();
  const loseTitle = await page.evaluate(`document.getElementById('resultTitle').textContent`);
  const loseOverlay = await page.evaluate(`!document.getElementById('resultOverlay').hidden`);
  const loseStats = await page.evaluate(`({moves:document.getElementById('statMoves').textContent, pairs:document.getElementById('statPairs').textContent})`);
  check(rescued, 'the 4-tray rescue branch was exercised');
  check(lost.result === 'lose' && lost.trayLength === 5 && lost.active === false, 'a fifth distinct tile fills the tray and triggers a loss', JSON.stringify(lost));
  check(loseTitle === '格子满出来啦' && loseOverlay, 'loss dialog explains the full tray', `${loseTitle} / ${loseOverlay}`);
  check(Number(loseStats.moves) === lost.moves && Number(loseStats.pairs) === lost.pairs, 'loss stats match game state', JSON.stringify(loseStats));
  await page.screenshot(resolve(preview, 'lose-challenge-reduced.png'));

  // 5. "Try again" from the loss dialog creates another new board.
  const beforeAgainSeed = lost.seed;
  await page.evaluate(`document.getElementById('resultAgain').click()`);
  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.active && !s.locked; })()`, 3000, 12);
  const afterLoseAgain = await getState();
  check(afterLoseAgain.result === null && afterLoseAgain.seed !== beforeAgainSeed && afterLoseAgain.boardCount === 168 && afterLoseAgain.trayLength === 0, 'loss dialog retry shuffles a fresh challenge board');

  check(page.exceptions.length === 0, 'no uncaught page exceptions', page.exceptions.join(' | '));
} finally {
  await browser.close();
}
if (failures || page.exceptions.length) { console.error('PLAYTHROUGH FAILURES:', failures); process.exitCode = 1; } else console.log('PLAYTHROUGH OK');
