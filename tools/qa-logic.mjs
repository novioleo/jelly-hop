import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { launchBrowser } from './cdp.mjs';

const root = resolve(import.meta.dirname, '..');
const url = pathToFileURL(resolve(root, 'dist', '兔兔果冻棋.html')).href;
const browser = await launchBrowser();
const page = browser.page;
let failed = 0;
try {
  await page.setViewport(390, 844, { mobile: true });
  await page.navigate(url);
  const result = await page.evaluate(`(() => {
    const D = window.__JELLY_DEBUG__;
    const out = { levels: {}, generated: [], rules: {}, ice: { target: D.iceTargetCount(D.LEVELS.challenge.n) }, failures: [] };
    for (const mode of ['tutorial', 'challenge']) {
      const L = D.LEVELS[mode];
      const cap = L.n * L.n * 0.75;
      out.levels[mode] = { n: L.n, m: L.m, total: L.total, cap, types: L.types.length };
      if (L.total > cap || L.total % 2 || L.types.length !== L.m) out.failures.push(mode + ': level config');
    }
    for (const mode of ['tutorial', 'challenge']) {
      const L = D.LEVELS[mode];
      const seeds = mode === 'tutorial' ? 60 : 30;
      for (let seed = 1; seed <= seeds; seed++) {
        const log = [];
        const actualSeed = (seed * 2654435761) >>> 0;
        const cols = D.generateCols(mode, actualSeed, log);
        if (!cols) { out.failures.push(mode + ': generation failed ' + seed); continue; }
        const flat = cols.flat();
        const counts = new Array(L.m).fill(0);
        for (const t of flat) counts[t]++;
        const verify = D.verifyLog(cols, L.n, log);
        const board = D.boardFromCols(cols, L.types);
        const bad = [];
        if (flat.length !== L.total) bad.push('count=' + flat.length);
        if (cols.length !== L.n) bad.push('ncols');
        if (cols.some(s => s.length > L.n)) bad.push('height');
        if (counts.some(c => c % 2 !== 0)) bad.push('odd count');
        if (counts.some(c => c === 0)) bad.push('unused type');
        if (D.countTiles(board) !== L.total) bad.push('board count');
        if (!verify.ok) bad.push('verify=' + JSON.stringify(verify));
        // Gravity stability: every column has no gap above a tile.
        if (cols.some(s => s.some(x => !Number.isInteger(x) || x < 0 || x >= L.m))) bad.push('bad type');
        let openingRotations = 0;
        for (let i = log.length - 1; i >= 0 && log[i].kind === 'rot'; i--) openingRotations++;
        if (mode === 'challenge') {
          if (openingRotations < 10) bad.push('opening rotations=' + openingRotations);
          const quals = D.countRotationQualifications(cols, L.n, log, L.types);
          const target = D.iceTargetCount(L.n);
          let eligible = 0;
          for (const v of quals.values()) if (v >= 1) eligible++;
          if (eligible < target) bad.push('ice candidates=' + eligible);
          const board2 = D.boardFromCols(cols, L.types);
          if (!D.assignIceBlocks(board2, L.n, actualSeed, quals)) bad.push('ice assign failed');
          else {
            const iceTiles = board2.flat().filter(t => t && t.iceLeft > 0);
            const tiers = {};
            for (const tile of iceTiles) {
              if (![1, 3, 5].includes(tile.iceMax) || tile.iceLeft !== tile.iceMax) bad.push('bad ice tier');
              tiers[tile.iceMax] = (tiers[tile.iceMax] || 0) + 1;
            }
            if (iceTiles.length !== target) bad.push('ice count=' + iceTiles.length);
            if (!tiers[1] || !tiers[3] || !tiers[5]) bad.push('missing ice tier ' + JSON.stringify(tiers));
            if (iceTiles.some(tile => (quals.get(tile.id) || 0) < tile.iceLeft)) bad.push('ice cannot break in opening rotations');
          }
        }
        if (bad.length) out.failures.push({ mode, seed, bad });
        if (seed <= 4 || bad.length) out.generated.push({ mode, seed, len: flat.length, log: log.length, openingRotations, rotations: log.filter(o=>o.kind==='rot').length, verify, bad });
      }
    }
    const t = (type, id=type) => ({ type, id });
    out.rules.emptyPair = D.resolveAddedTile([t('a'), t('b'), t('c'), t('d')], t('b', 'new'));
    out.rules.fullLose = D.resolveAddedTile([t('a'), t('b'), t('c'), t('d')], t('e', 'new'));
    out.rules.fourThenMatch = D.resolveAddedTile([t('a'), t('b'), t('c'), t('d')], t('a', 'new'));
    out.rules.threeThenMatch = D.resolveAddedTile([t('a'), t('b'), t('c')], t('b', 'new'));
    if (out.rules.fourThenMatch.tray.length !== 3 || !out.rules.fourThenMatch.matched) out.failures.push('fourThenMatch');
    if (out.rules.fourThenMatch.tray.map(x => x.type).join('') !== 'bcd') out.failures.push('order after match');
    if (out.rules.fullLose.tray.length !== 5 || out.rules.fullLose.matched) out.failures.push('fullLose');
    if (out.rules.emptyPair.tray.map(x => x.type).join('') !== 'acd') out.failures.push('emptyPair order');
    return out;
  })()`);
  console.log(JSON.stringify({ levels: result.levels, failures: result.failures, generated: result.generated, rules: result.rules }, null, 2));
  failed += result.failures.length;
  console.log('logic exceptions:', page.exceptions);
  if (page.exceptions.length) failed++;
} finally {
  await browser.close();
}
if (failed) { console.error('FAILURES', failed); process.exitCode = 1; } else console.log('LOGIC OK');
