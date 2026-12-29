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

async function getState() {
  return page.evaluate(`(() => { const s=window.__JELLY_DEBUG__.getState(); return {
    active:s.active, locked:s.locked, n:s.n, boardCount:s.boardCount, moves:s.moves, pairs:s.pairs,
    rotations:s.rotations, iceTotal:s.iceTotal, iceRemaining:s.iceRemaining, trayLength:s.tray.length, result:s.result,
  }; })()`);
}
async function waitUnlocked() {
  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.active && !s.locked; })()`, 5000, 20);
}
async function centerOf(expr) {
  return page.evaluate(`(() => { const e=${expr}; if(!e) return null; const r=e.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
}

try {
  await page.setViewport(390, 844, { mobile: true, deviceScaleFactor: 1 });
  await page.navigate(url);
  await page.evaluate(`window.__JELLY_DEBUG__.startWithSeed('challenge', 12345)`);
  await waitUnlocked();
  await sleep(80);
  let st = await getState();
  check(st.iceTotal === 6 && st.iceRemaining === 6, 'challenge starts with round(8×8×0.1) = 6 ice blocks', JSON.stringify(st));
  const iceData = await page.evaluate(`(() => {
    const s=window.__JELLY_DEBUG__.getState(); const tiles=[]; let bottom=null; let any=null;
    for(let r=0;r<s.n;r++) for(let c=0;c<s.n;c++){const t=s.board[r][c]; if(t&&t.iceLeft>0){ tiles.push({id:t.id,left:t.iceLeft,max:t.iceMax,r,c}); if(!any) any={r,c,left:t.iceLeft}; if(r===s.n-1&&!bottom) bottom={r,c,left:t.iceLeft}; }}
    const tiers={}; for(const t of tiles) tiers[t.max]=(tiers[t.max]||0)+1;
    const dom=[...document.querySelectorAll('#boardGrid .tile.is-ice')];
    const badges=dom.map(t=>({left:Number(t.dataset.iceLeft),badge:t.querySelector('.ice-badge')?.textContent.trim()||''}));
    return {tiles,tiers,bottom,any,domCount:dom.length,badges};
  })()`);
  check(iceData.domCount === 6, '6 tiles render an ice shell', `${iceData.domCount}`);
  check(Boolean(iceData.tiers[1] && iceData.tiers[3] && iceData.tiers[5]), 'ice blocks randomly include 1-hit, 3-hit and 5-hit tiers', JSON.stringify(iceData.tiers));
  check(iceData.tiles.every(t => [1,3,5].includes(t.max) && t.left === t.max), 'each ice block starts intact at its randomly assigned tier');
  check(iceData.badges.every((b, i) => b.badge === String(b.left)), 'ice badges show the remaining crack count', JSON.stringify(iceData.badges.slice(0, 6)));

  // Tap a frozen bottom-row tile. It must not be picked; instead a frost-blue
  // mask explains exactly how many more rotations are needed.
  let target = iceData.bottom || iceData.any;
  check(Boolean(target), 'there is a frozen tile available for the hint test');
  const beforeHint = await getState();
  const tc = await centerOf(target.r === 7
    ? `document.querySelector('#boardGrid .tile.can-pick[data-col="${target.c}"]')`
    : `document.querySelector('#boardGrid .cell[data-r="${target.r}"][data-c="${target.c}"]')`);
  await page.click(tc.x, tc.y);
  await sleep(220);
  const hint = await page.evaluate(`(() => { const m=document.getElementById('noReachMask'); return {
    show:m.classList.contains('is-show'), ice:m.classList.contains('is-ice'),
    title:document.getElementById('blockTitle').textContent, sub:document.getElementById('blockSub').textContent,
    iceDenied:document.querySelectorAll('#boardGrid .cell.is-ice-denied').length,
    live:document.getElementById('srStatus').textContent,
  }; })()`);
  const afterHint = await getState();
  check(hint.show && hint.ice && hint.iceDenied === 1, 'tapping an intact ice block shows the frost-blue ice hint mask', JSON.stringify(hint));
  check(hint.title.includes('先旋转碎冰') && hint.sub.includes(`还需旋转 ${target.left} 次`) && hint.sub.includes('请选择其他果冻'), 'ice hint states the remaining rotations and asks to pick another jelly', JSON.stringify(hint));
  check(hint.live.includes('碎冰') && hint.live.includes('请选择其他果冻'), 'ice refusal is announced politely');
  check(afterHint.moves === beforeHint.moves && afterHint.trayLength === 0 && afterHint.boardCount === beforeHint.boardCount && afterHint.iceRemaining === beforeHint.iceRemaining && !afterHint.locked, 'an intact ice block is never removed by tapping it');
  await page.screenshot(resolve(preview, 'ice-hint.png'));
  await sleep(1600);
  check(await page.evaluate(`!document.getElementById('noReachMask').classList.contains('is-show')`), 'ice hint mask fades back out');

  // First 90° rotation: every ice tile loses exactly one layer through its
  // tile-or-bottom-edge collision; ice events cascade top → bottom.
  const beforeRotate = await page.evaluate(`(() => { const s=window.__JELLY_DEBUG__.getState(); const map={}; for(let r=0;r<s.n;r++)for(let c=0;c<s.n;c++){const t=s.board[r][c]; if(t&&t.iceLeft>0) map[t.id]={r,c,left:t.iceLeft,max:t.iceMax};} const log=[]; const cols=window.__JELLY_DEBUG__.generateCols('challenge', s.seed, log); return {map, log: log.map(o=>o.kind==='click'?{kind:'click',col:o.col,type:o.type}:{kind:'rot',dir:o.dir})}; })()`);
  const rc = await centerOf(`document.querySelector('.rot-btn.rot-cw')`);
  await page.click(rc.x, rc.y, { settleMs: 0 });
  await page.waitFor(`window.__JELLY_DEBUG__.getState().rotations === 1`, 2500, 8);
  const mid = await page.evaluate(`(() => {
    const D=window.__JELLY_DEBUG__, s=D.getState();
    const before=${JSON.stringify(beforeRotate.map)};
    let cracked=0,broken=0,expectedRemain=0,unsupported=0; const wrong=[];
    for(const key of Object.keys(before)){ const old=before[key]; let t=null,now=null; for(let r=0;r<s.n;r++)for(let c=0;c<s.n;c++){const x=s.board[r][c]; if(x&&String(x.id)===String(key)){t=x;now={r,c};}}
      if(!t) continue;
      const supported=now.r===s.n-1 || Boolean(s.board[now.r+1][now.c]);
      if(!supported) unsupported++;
      const should=old.left-1;
      if(t.iceLeft===should){cracked++; if(t.iceLeft<=0) broken++;} else wrong.push({id:t.id,got:t.iceLeft,want:should});
      if(t.iceLeft>0) expectedRemain++;
    }
    const bursts=[...document.querySelectorAll('.ice-burst')];
    const tops=bursts.map(b=>parseFloat(b.style.top));
    const shards=document.querySelectorAll('.ice-shard').length;
    const sweeps=document.querySelectorAll('.ice-sweep').length;
    const brokenBursts=document.querySelectorAll('.ice-burst.is-break').length;
    const domIce=document.querySelectorAll('#boardGrid .tile.is-ice').length;
    const badgeMismatch=[...document.querySelectorAll('#boardGrid .tile.is-ice')].filter(el=>el.querySelector('.ice-badge')?.textContent.trim()!==el.dataset.iceLeft).length;
    return {locked:s.locked,remaining:s.iceRemaining,rotations:s.rotations,counts:{cracked,broken,expectedRemain,unsupported},wrong,bursts:bursts.length,sweeps,shards,brokenBursts,domIce,badgeMismatch,tops,ordered:tops.every((v,i)=>i===0||v>=tops[i-1]),shardCount:shards};
  })()`);
  check(mid.locked && mid.rotations === 1, 'rotation enters its locked animation phase');
  check(mid.wrong.length === 0 && mid.counts.cracked > 0 && mid.counts.broken > 0 && mid.counts.unsupported === 0, 'one rotation cracks every ice block once through its tile-or-bottom-edge collision', JSON.stringify(mid.counts) + ' wrong=' + JSON.stringify(mid.wrong.slice(0,3)));
  check(mid.remaining === mid.counts.expectedRemain && mid.domIce === mid.remaining && mid.badgeMismatch === 0, 'ice state, DOM shells and number badges stay in sync after a crack', JSON.stringify({remaining:mid.remaining,domIce:mid.domIce,badgeMismatch:mid.badgeMismatch}));
  check(mid.bursts === mid.counts.cracked && mid.sweeps === mid.bursts, 'a frost sweep appears for every cracked ice block', JSON.stringify({bursts:mid.bursts,cracked:mid.counts.cracked,sweeps:mid.sweeps}));
  check(mid.brokenBursts === mid.counts.broken && mid.shardCount >= mid.counts.broken * 8, 'fully broken shells emit downward-falling ice shards', JSON.stringify({brokenBursts:mid.brokenBursts,shards:mid.shardCount,broken:mid.counts.broken}));
  check(mid.ordered && mid.tops.length === mid.bursts, 'ice bursts are ordered from the top row to the bottom row', JSON.stringify(mid.tops.slice(0, 8)));
  await page.screenshot(resolve(preview, 'ice-rotation-mid.png'));
  await waitUnlocked();
  await sleep(80);

  // Finish the generator's verified opening rotation chain: after all ten
  // rotations every ice block must be gone, before any tile is picked.
  const dirs = [];
  for (let i = beforeRotate.log.length - 1; i >= 0 && beforeRotate.log[i].kind === 'rot'; i--) dirs.push(beforeRotate.log[i].dir);
  check(dirs.length === 10 && dirs[0] === 'cw', 'the verified solution opens with ten rotations', JSON.stringify(dirs));
  for (let i = 1; i < dirs.length; i++) {
    await page.evaluate(`document.querySelector('.rot-btn[data-dir="${dirs[i]}"]').click()`);
    await waitUnlocked();
  }
  await sleep(80);
  st = await getState();
  const noIce = await page.evaluate(`({shells:document.querySelectorAll('#boardGrid .tile.is-ice').length, remaining:window.__JELLY_DEBUG__.getState().iceRemaining})`);
  check(st.rotations === 10 && st.iceRemaining === 0 && noIce.shells === 0 && noIce.remaining === 0, 'ten verified collisions shatter all 6 ice blocks before the first pick', JSON.stringify({ st, noIce }));
  check(st.boardCount === 48 && st.moves === 0 && st.trayLength === 0, 'the board is still complete after the ice-clearing opening chain');
  await page.screenshot(resolve(preview, 'ice-cleared.png'));
  const pick = await page.evaluate(`(() => { const t=document.querySelector('#boardGrid .tile.can-pick'); const r=t.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2,ice:t.classList.contains('is-ice')}; })()`);
  await page.click(pick.x, pick.y);
  await waitUnlocked();
  st = await getState();
  check(!pick.ice && st.moves === 1 && st.boardCount === 47 && st.trayLength === 1, 'after its ice is gone, a jelly can be picked normally');
  check(page.exceptions.length === 0, 'no uncaught page exceptions', page.exceptions.join(' | '));
} finally {
  await browser.close();
}
if (failures || page.exceptions.length) { console.error('ICE FAILURES:', failures); process.exitCode = 1; } else console.log('ICE OK');
