import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { launchBrowser, sleep } from './cdp.mjs';

// Regression suite for the producer → consumer action queue:
//  - input stays open while a previous action is still animating
//  - rotation buttons are never disabled just because the board is busy
//  - queued actions are applied strictly in FIFO order
//  - restarting throws away anything still waiting in the queue
const root = resolve(import.meta.dirname, '..');
const url = pathToFileURL(resolve(root, 'dist', '兔兔果冻棋.html')).href;
const browser = await launchBrowser();
const page = browser.page;
let failures = 0;
const check = (condition, message, extra = '') => {
  if (!condition) { failures++; console.log('  ✗', message, extra); } else console.log('  ✓', message);
};

const DRAIN = `(async () => {
  const D = window.__JELLY_DEBUG__;
  await new Promise((resolve) => {
    const tick = () => {
      const st = D.getState();
      if (!st.locked || st.result !== null) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
})()`;

async function startTutorial(seed) {
  await page.evaluate(`window.__JELLY_DEBUG__.startWithSeed('tutorial', ${seed})`);
  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.active && s.ready && !s.locked; })()`, 5000, 20);
  await sleep(60);
}

try {
  await page.setViewport(390, 844, { mobile: true, deviceScaleFactor: 1 });
  // Normal motion: the point of the queue is that input works *while* the
  // previous action is still animating.
  await page.navigate(url);
  await sleep(250);

  // ---- 1. click → rotate → click, all issued while the first pick animates ----
  await startTutorial(17000051);
  const burst = await page.evaluate(`(async () => {
    const D = window.__JELLY_DEBUG__, s = D.getState(), n = s.n;
    const cols = [];
    for (let c = 0; c < n; c++) if (s.board[n - 1][c] && !(s.board[n - 1][c].iceLeft > 0)) cols.push(c);
    const colA = cols[0], colB = cols[1];
    const snapshot = s.board.map(row => row.map(t => t ? { id:t.id, type:t.type } : null));
    const trayBefore = s.tray.map(t => t.type);
    const before = { moves:s.moves, pairs:s.pairs, rotations:s.rotations };

    document.querySelector('#boardGrid .tile.can-pick[data-col="' + colA + '"]').click();
    const afterFirstClick = { locked:s.locked, queued:s.queued, moves:s.moves, rotations:s.rotations };
    const rotButtons = [...document.querySelectorAll('.rot-btn')];
    const rotEnabledDuringPick = rotButtons.every(b => !b.disabled && b.getAttribute('aria-disabled') === 'false');
    const busyAria = document.getElementById('boardGrid').getAttribute('aria-busy');
    const gridLocked = document.getElementById('boardGrid').classList.contains('is-locked');
    const pickable = document.querySelector('#boardGrid .tile.can-pick');
    const pickPointerEvents = pickable ? getComputedStyle(pickable).pointerEvents : 'none';
    const pickableCount = document.querySelectorAll('#boardGrid .tile.can-pick').length;

    rotButtons.find(b => b.dataset.dir === 'cw').click();
    document.querySelector('#boardGrid .tile.can-pick[data-col="' + colB + '"]').click();
    const afterBurst = { locked:s.locked, queued:s.queued, moves:s.moves, rotations:s.rotations };
    const queuedNow = D.getQueue();

    const samples = [];
    await new Promise((resolve) => {
      const tick = () => {
        const st = D.getState();
        samples.push({ moves:st.moves, rotations:st.rotations, queued:st.queued, locked:st.locked });
        if (!st.locked || st.result !== null) resolve(); else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    const final = { moves:s.moves, pairs:s.pairs, rotations:s.rotations, queued:s.queued, locked:s.locked,
      tray:s.tray.map(t => t.type), boardCount:s.boardCount, result:s.result };
    const ariaAfter = document.getElementById('boardGrid').getAttribute('aria-busy');

    // Replay the same three operations against a snapshot using the pure rules.
    const exp = snapshot.map(row => row.map(t => t ? { id:t.id, type:t.type } : null));
    const gravity = (b, c) => {
      const stack = [];
      for (let r = b.length - 1; r >= 0; r--) if (b[r][c]) stack.push(b[r][c]);
      for (let r = 0; r < b.length; r++) b[r][c] = null;
      for (let k = 0; k < stack.length; k++) b[b.length - 1 - k][c] = stack[k];
    };
    const tray = trayBefore.slice();
    let gainedPairs = 0;
    const enterTray = (type) => { const i = tray.indexOf(type); if (i >= 0) { tray.splice(i, 1); gainedPairs++; } else tray.push(type); };
    const tA = exp[n - 1][colA]; exp[n - 1][colA] = null; gravity(exp, colA); enterTray(tA.type);
    const turned = D.rotateBoardWithGravity(exp, n, 'cw');
    const tB = turned[n - 1][colB]; turned[n - 1][colB] = null; gravity(turned, colB); enterTray(tB.type);
    const ids = (b) => JSON.stringify(b.map(row => row.map(t => t ? t.id : null)));
    const expected = { moves: before.moves + 2, pairs: before.pairs + gainedPairs, rotations: before.rotations + 1, tray, ids: ids(turned) };

    return { colA, colB, before, afterFirstClick, afterBurst, queuedNow, rotEnabledDuringPick, busyAria, gridLocked,
      pickPointerEvents, pickableCount, samples, final, ariaAfter,
      matchesExpected: ids(s.board) === expected.ids && JSON.stringify(final.tray) === JSON.stringify(expected.tray)
        && final.moves === expected.moves && final.pairs === expected.pairs && final.rotations === expected.rotations };
  })()`);

  check(burst.afterFirstClick.locked === true && burst.afterFirstClick.queued === 0 && burst.afterFirstClick.moves === burst.before.moves,
    'a click starts animating immediately and is the action being consumed', JSON.stringify(burst.afterFirstClick));
  check(burst.rotEnabledDuringPick, 'rotation buttons stay enabled (not greyed) while a pick is animating');
  check(burst.busyAria === 'true' && burst.gridLocked === false && burst.pickPointerEvents === 'auto' && burst.pickableCount > 1,
    'the board is aria-busy yet still interactive during animation', JSON.stringify({ busyAria: burst.busyAria, gridLocked: burst.gridLocked, pickPointerEvents: burst.pickPointerEvents, pickableCount: burst.pickableCount }));
  check(burst.afterBurst.locked === true && burst.afterBurst.queued === 2 && burst.afterBurst.moves === burst.before.moves && burst.afterBurst.rotations === burst.before.rotations,
    'a rotate and a second pick pressed mid-animation are both queued', JSON.stringify(burst.afterBurst));
  check(JSON.stringify(burst.queuedNow) === JSON.stringify([{ type: 'rotate', dir: 'cw' }, { type: 'pick', col: burst.colB }]),
    'the pending queue holds the rotate then the second pick in order', JSON.stringify(burst.queuedNow));

  const firstMove1 = burst.samples.findIndex((x) => x.moves === burst.before.moves + 1);
  const firstRot1 = burst.samples.findIndex((x) => x.rotations === burst.before.rotations + 1);
  const firstMove2 = burst.samples.findIndex((x) => x.moves === burst.before.moves + 2);
  check(firstMove1 >= 0 && firstRot1 > firstMove1 && firstMove2 > firstRot1,
    'the consumer applies queued actions strictly in FIFO order: pick → rotate → pick', JSON.stringify({ firstMove1, firstRot1, firstMove2, sampleCount: burst.samples.length }));
  const queuedDuring = Math.max(...burst.samples.map((x) => x.queued));
  check(queuedDuring <= 2 && burst.samples.some((x) => x.locked) && burst.samples.at(-1).locked === false,
    'the queue drains one action at a time and ends idle', JSON.stringify({ queuedDuring, last: burst.samples.at(-1) }));
  check(burst.final.moves === burst.before.moves + 2 && burst.final.rotations === burst.before.rotations + 1
    && burst.final.queued === 0 && burst.final.locked === false && burst.final.result === null,
    'every queued action is applied exactly once without ending the round early', JSON.stringify(burst.final));
  check(burst.matchesExpected, 'final board, tray, pairs, moves and rotations match the same operations replayed with the pure rules');
  check(burst.ariaAfter === 'false', 'aria-busy clears once the queue is empty');

  // ---- 2. two rotation presses during the previous action are both queued ----
  await startTutorial(17000051);
  const rotateDouble = await page.evaluate(`(async () => {
    const D = window.__JELLY_DEBUG__, s = D.getState();
    const before = s.rotations;
    document.querySelector('.rot-btn.rot-cw').click();
    document.querySelector('.rot-btn.rot-ccw').click();
    const immediate = { locked:s.locked, queued:s.queued, rotations:s.rotations,
      disabled: [...document.querySelectorAll('.rot-btn')].some(b => b.disabled) };
    await ${DRAIN};
    return { before, immediate, after:s.rotations, locked:s.locked, queued:s.queued };
  })()`);
  check(rotateDouble.immediate.locked === true && rotateDouble.immediate.rotations === rotateDouble.before
    && rotateDouble.immediate.disabled === false, 'a rotation pressed while the board is still spinning is accepted, not ignored', JSON.stringify(rotateDouble.immediate));
  check(rotateDouble.immediate.queued === 1 && rotateDouble.after === rotateDouble.before + 2 && rotateDouble.queued === 0 && rotateDouble.locked === false,
    'both queued rotations are consumed one after the other', JSON.stringify(rotateDouble));

  // ---- 3. a pick pressed while the rotation is spinning waits for it ----
  await startTutorial(17000051);
  const rotateThenPick = await page.evaluate(`(async () => {
    const D = window.__JELLY_DEBUG__, s = D.getState(), n = s.n;
    let col = -1;
    for (let c = 0; c < n; c++) if (s.board[n - 1][c]) { col = c; break; }
    const before = { moves:s.moves, rotations:s.rotations };
    document.querySelector('.rot-btn.rot-ccw').click();
    document.querySelector('#boardGrid .tile.can-pick[data-col="' + col + '"]').click();
    const immediate = { locked:s.locked, queued:s.queued, moves:s.moves, rotations:s.rotations };
    await ${DRAIN};
    return { col, before, immediate, after:{ moves:s.moves, rotations:s.rotations, locked:s.locked, queued:s.queued } };
  })()`);
  check(rotateThenPick.immediate.locked === true && rotateThenPick.immediate.queued === 1
    && rotateThenPick.immediate.moves === rotateThenPick.before.moves && rotateThenPick.immediate.rotations === rotateThenPick.before.rotations,
    'a pick pressed during the rotation spin is queued behind the rotation', JSON.stringify(rotateThenPick.immediate));
  check(rotateThenPick.after.moves === rotateThenPick.before.moves + 1 && rotateThenPick.after.rotations === rotateThenPick.before.rotations + 1
    && rotateThenPick.after.locked === false && rotateThenPick.after.queued === 0,
    'the queued pick is applied after the rotation settles', JSON.stringify(rotateThenPick.after));

  // ---- 4. "restart" discards the pending queue so old presses never leak ----
  await startTutorial(17000051);
  const restart = await page.evaluate(`(() => {
    const D = window.__JELLY_DEBUG__, s = D.getState();
    const tokenBefore = s.token;
    document.querySelector('.rot-btn.rot-cw').click();
    document.querySelector('.rot-btn.rot-ccw').click();
    document.querySelector('.rot-btn.rot-cw').click();
    const queuedBeforeRestart = s.queued;
    document.getElementById('restartBtn').click();
    return { tokenBefore, queuedBeforeRestart, tokenAfter:s.token, queuedAfter:s.queued,
      rotationsAfter:s.rotations, movesAfter:s.moves, locked:s.locked, active:s.active };
  })()`);
  check(restart.queuedBeforeRestart === 2 && restart.tokenAfter === restart.tokenBefore + 1
    && restart.queuedAfter === 0 && restart.rotationsAfter === 0 && restart.locked === true,
    'restart clears the pending queue and starts a fresh round', JSON.stringify(restart));
  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.active && s.ready && !s.locked; })()`, 5000, 20);
  await sleep(1500);
  const afterRestart = await page.evaluate(`(() => { const s=window.__JELLY_DEBUG__.getState(); return { rotations:s.rotations, moves:s.moves, queued:s.queued, locked:s.locked }; })()`);
  check(afterRestart.rotations === 0 && afterRestart.moves === 0 && afterRestart.queued === 0 && afterRestart.locked === false,
    'abandoned actions from before the restart never leak into the new round', JSON.stringify(afterRestart));

  check(page.exceptions.length === 0, 'no uncaught page exceptions', page.exceptions.join(' | '));
  const errs = page.console.filter((x) => x.type === 'error');
  check(errs.length === 0, 'no console errors', JSON.stringify(errs));
} finally {
  await browser.close();
}
if (failures || page.exceptions.length) { console.error('QUEUE FAILURES:', failures); process.exitCode = 1; } else console.log('QUEUE OK');
