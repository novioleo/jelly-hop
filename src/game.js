/* 果冻叠叠棋 · Jelly Hop — all game logic, no external dependencies. */
(() => {
  'use strict';

  const ASSETS = window.__JELLY_ASSETS__;
  const ICON_META = ASSETS.meta;
  const ICONS = Object.fromEntries(ICON_META.icons.map((item) => [item.key, { ...item, src: ASSETS.iconData[item.key] }]));
  const ALL_KEYS = ICON_META.icons.map((item) => item.key);
  const TUTORIAL_KEYS = ICON_META.tutorial.slice();
  const CHALLENGER = {
    roundMs: 60000,
    dropEveryMs: 3000,
    dropSize: 2,
    trayCap: 4,
    rotationLimit: 12,
    initialTypeCount: 16,
    iceCount: 3,
    pairScore: 100,
    topScore: 10000,
    maxScores: 8,
  };
  const LEVELS = {
    tutorial: {
      key: 'tutorial',
      n: 6,
      m: TUTORIAL_KEYS.length,
      total: Math.floor((6 * 6 * 0.75) / 2) * 2,
      types: TUTORIAL_KEYS,
      label: '教程',
      trayCap: 5,
      generator: 'solvable',
    },
    challenge: {
      key: 'challenge',
      n: 8,
      m: ALL_KEYS.length,
      total: Math.floor((8 * 8 * 0.75) / 2) * 2,
      types: ALL_KEYS,
      label: '挑战',
      trayCap: 5,
      generator: 'rotationRich',
      ice: true,
      iceCount: 6,
    },
    challenger: {
      key: 'challenger',
      n: 8,
      m: CHALLENGER.initialTypeCount,
      total: Math.floor((8 * 8 * 0.5) / 2) * 2,
      types: ALL_KEYS.slice(0, CHALLENGER.initialTypeCount),
      dropTypes: ALL_KEYS,
      initialTypeCount: CHALLENGER.initialTypeCount,
      label: '挑战者',
      trayCap: CHALLENGER.trayCap,
      generator: 'rotationRich',
      ice: true,
      iceCount: CHALLENGER.iceCount,
      rotationLimit: CHALLENGER.rotationLimit,
      roundMs: CHALLENGER.roundMs,
      dropEveryMs: CHALLENGER.dropEveryMs,
      dropSize: CHALLENGER.dropSize,
    },
  };
  const T = {
    spin: 300,
    drop: 290,
    fly: 250,
    pairWait: 115,
    pop: 215,
    settle: 105,
    resultDelay: 160,
  };
  const PREFS_KEY = 'jelly-hop-prefs-v1';
  const SCORES_KEY = 'jelly-hop-challenger-scores-v1';

  let prefs = { sound: true };
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
    if (saved && typeof saved === 'object' && typeof saved.sound === 'boolean') prefs = { ...prefs, ...saved };
  } catch {
    // localStorage can be unavailable in private or sandboxed file views.
  }
  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* optional */ }
  }

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const el = (id) => document.getElementById(id);
  const app = el('app');
  const menuScreen = el('menuScreen');
  const challengerScreen = el('challengerScreen');
  const gameScreen = el('gameScreen');
  const gameMain = $('.game-main', gameScreen);
  const topbar = $('.topbar', gameScreen);
  const coach = el('coach');
  const coachText = el('coachText');
  const challengeHud = el('challengeHud');
  const hudTime = el('hudTime');
  const hudScore = el('hudScore');
  const hudSpins = el('hudSpins');
  const hudDropIn = el('hudDropIn');
  const hudDropFill = el('hudDropFill');
  const boardZone = el('boardZone');
  const boardRotor = el('boardRotor');
  const boardShell = el('boardShell');
  const boardGrid = el('boardGrid');
  const trayPanel = el('trayPanel');
  const trayRow = el('trayRow');
  const remainCount = el('remainCount');
  const controls = $('.controls', gameScreen);
  const noReachMask = el('noReachMask');
  const blockTitle = el('blockTitle');
  const blockSub = el('blockSub');
  const srStatus = el('srStatus');
  const rotBtns = $$('.rot-btn', gameScreen);
  const rulesOverlay = el('rulesOverlay');
  const rulesClose = el('rulesClose');
  const rulesOk = el('rulesOk');
  const resultOverlay = el('resultOverlay');
  const emblemMain = el('emblemMain');
  const resultKicker = el('resultKicker');
  const resultTitle = el('resultTitle');
  const resultMsg = el('resultMsg');
  const statMoves = el('statMoves');
  const statPairs = el('statPairs');
  const statScore = el('statScore');
  const resultAgain = el('resultAgain');
  const resultHome = el('resultHome');
  const toast = el('toast');
  const fxLayer = el('fxLayer');
  const levelName = el('levelName');
  const levelMeta = el('levelMeta');
  const homeBtn = el('homeBtn');
  const restartBtn = el('restartBtn');
  const openRulesBtn = el('openRules');
  const heroBoardGrid = el('heroBoardGrid');
  const challengerBack = el('challengerBack');
  const challengerStart = el('challengerStart');
  const challengerBest = el('challengerBest');
  const challengerRanking = el('challengerRanking');
  const challengerRankEmpty = el('challengerRankEmpty');

  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const motionOK = () => !motionQuery.matches;
  const dur = (ms) => (motionOK() ? ms : 1);
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const rand = (min, max) => min + Math.random() * (max - min);

  /* ------------------------------------------------------------------------
     Seeded PRNG, reverse construction and pure rules helpers
     ------------------------------------------------------------------------ */
  function makeRng(seed) {
    let a = seed >>> 0;
    return function rng() {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function randomSeed() {
    try {
      const arr = new Uint32Array(1);
      crypto.getRandomValues(arr);
      return arr[0] >>> 0;
    } catch {
      return (Date.now() ^ Math.floor(Math.random() * 0xFFFFFFFF)) >>> 0;
    }
  }
  function shuffleInPlace(list, rng) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }

  // Level configs used by the generator need one concrete type list. For the
  // challenger mode the 32-tile half board cannot hold all 18 types in pairs,
  // so every seed draws 16 of the 18 icons while drops still use the full pool.
  function resolveLevelConfig(mode, seed) {
    const base = LEVELS[mode] || LEVELS.tutorial;
    if (!base.initialTypeCount || !base.dropTypes || base.initialTypeCount >= base.dropTypes.length) return base;
    const rng = makeRng((seed ^ 0x51A7E123) >>> 0);
    const pool = base.dropTypes.slice();
    shuffleInPlace(pool, rng);
    const types = pool.slice(0, base.initialTypeCount);
    return { ...base, types, m: types.length };
  }

  function reverseClick(cols, tray, c, x, n, maxTray = 4) {
    if (cols[c].length >= n) return null;
    const nt = tray.includes(x) ? tray.filter((v) => v !== x) : [...tray, x];
    if (nt.length > maxTray) return null;
    const nc = cols.map((s, i) => (i === c ? [x, ...s] : s));
    return { cols: nc, tray: nt };
  }

  // Inverse of a clockwise/counter-clockwise rotation followed by gravity.
  // S is a gravity-stable board. Each returned P is also stable and satisfies
  // forwardRotateTypes(P) === S.
  function inverseRotate(cols, n, dir, rng, heightOrder = null) {
    const hs = cols.map((s) => s.length);
    if (dir === 'cw') {
      for (let i = 0; i < n - 1; i++) if (hs[i] < hs[i + 1]) return null;
    } else {
      for (let i = 0; i < n - 1; i++) if (hs[i] > hs[i + 1]) return null;
    }
    // If a stable board has column heights h, then the heights after a
    // CW+gravity move are [#h>0, #h>1, …] (non-increasing). For CCW they are
    // the reverse of that sequence. Recover a valid height multiset...
    const afterCounts = new Array(n);
    for (let t = 1; t <= n; t++) {
      let count = 0;
      for (const h of hs) if (h >= t) count++;
      afterCounts[t - 1] = count;
    }
    let heights;
    if (dir === 'cw') {
      // #predecessor columns with height >= t equals S_height[t-1]
      // (which is non-increasing). Conjugate that partition.
      heights = afterCounts.slice();
    } else {
      // #predecessor columns with height >= t equals S_height[n-t].
      const k = hs.slice().reverse();
      heights = [];
      for (let j = 1; j <= n; j++) {
        let count = 0;
        for (const c of k) if (c >= j) count++;
        heights.push(count);
      }
    }
    if (heightOrder === 'asc') heights.sort((a, b) => a - b);
    else if (heightOrder === 'desc') heights.sort((a, b) => b - a);
    else shuffleInPlace(heights, rng);

    const P = Array.from({ length: n }, () => new Array(n).fill(-1));
    if (dir === 'cw') {
      // Gravity reverses the order it packs: after CW, S[c'] (bottom→top)
      // is P row n-1-c' read right→left.
      for (let rp = 0; rp < n; rp++) {
        const cNew = n - 1 - rp;
        const active = [];
        for (let c = 0; c < n; c++) if (heights[c] > cNew) active.push(c);
        if (active.length !== cols[cNew].length) return null;
        for (let j = 0; j < active.length; j++) P[rp][active[active.length - 1 - j]] = cols[cNew][j];
      }
    } else {
      // After CCW, S[c'] (bottom→top) is P row c' read left→right.
      for (let rp = 0; rp < n; rp++) {
        const active = [];
        for (let c = 0; c < n; c++) if (heights[c] > n - 1 - rp) active.push(c);
        if (active.length !== cols[rp].length) return null;
        for (let j = 0; j < active.length; j++) P[rp][active[j]] = cols[rp][j];
      }
    }
    const Pcols = [];
    for (let c = 0; c < n; c++) {
      const stack = [];
      for (let r = n - 1; r >= 0; r--) if (P[r][c] !== -1) stack.push(P[r][c]);
      if (stack.length !== heights[c]) return null;
      Pcols.push(stack);
    }
    return Pcols;
  }

  // Reverse-play construction: start from an empty board and un-pick tiles /
  // un-rotate the board until it holds `target` tiles with an empty tray.
  // Reversing this path is a guaranteed solution for the generated board.
  function generateSolvable(n, m, target, rng, log = null, maxTray = 4) {
    let cols = Array.from({ length: n }, () => []);
    let tray = [];
    let occ = 0;
    let guard = 0;
    while (occ < target && guard++ < 240000) {
      const hs = cols.map((s) => s.length);
      const rem = target - occ;
      if (rem <= 4) {
        if (rem === 0) break;
        if (tray.length > rem) return null;
        if (tray.length === 0 && rem < 2) return null;
        const x = tray.length ? tray[Math.floor(rng() * tray.length)] : Math.floor(rng() * m);
        const cs = [];
        for (let c = 0; c < n; c++) if (hs[c] < n) cs.push(c);
        if (!cs.length) return null;
        const c = cs[Math.floor(rng() * cs.length)];
        const r = reverseClick(cols, tray, c, x, n, maxTray);
        if (!r) continue;
        cols = r.cols; tray = r.tray; occ++;
        if (log) log.push({ kind: 'click', col: c, type: x });
        continue;
      }
      const nonIncreasing = hs.every((h, i) => i === 0 || hs[i - 1] >= h);
      const nonDecreasing = hs.every((h, i) => i === 0 || hs[i - 1] <= h);
      const opts = [];
      if (nonIncreasing) opts.push('cw');
      if (nonDecreasing) opts.push('ccw');
      if (occ > 0 && opts.length && (rng() < 0.35 || (Math.max(...hs) >= n && Math.min(...hs) > Math.floor(n / 2)))) {
        const d = opts[Math.floor(rng() * opts.length)];
        const p = inverseRotate(cols, n, d, rng);
        if (p && forwardRotateTypes(p, n, d).every((stack, c) => stack.length === cols[c].length && stack.every((v, k) => v === cols[c][k]))) {
          cols = p;
          if (log) log.push({ kind: 'rot', dir: d });
          continue;
        }
      }
      let x;
      if (tray.length && rng() < 0.45) x = tray[Math.floor(rng() * tray.length)];
      else x = Math.floor(rng() * m);
      const cs = [];
      for (let c = 0; c < n; c++) if (hs[c] < n) cs.push(c);
      if (!cs.length) return null;
      let totalW = 0;
      const weights = cs.map((c) => {
        const w = 1 + 2 * (n - hs[c]) / n;
        totalW += w;
        return w;
      });
      let pick = rng() * totalW;
      let c = cs[cs.length - 1];
      for (let i = 0; i < cs.length; i++) {
        pick -= weights[i];
        if (pick <= 0) { c = cs[i]; break; }
      }
      const r = reverseClick(cols, tray, c, x, n, maxTray);
      if (!r) continue;
      cols = r.cols; tray = r.tray; occ++;
      if (log) log.push({ kind: 'click', col: c, type: x });
    }
    if (occ !== target || tray.length) return null;
    const counts = new Array(m).fill(0);
    for (const stack of cols) for (const x of stack) counts[x]++;
    if (counts.some((v) => v % 2 !== 0)) return null;
    return cols;
  }

  function monotonicHeights(hs) {
    let asc = true;
    let desc = true;
    for (let i = 0; i < hs.length - 1; i++) {
      if (hs[i] > hs[i + 1]) asc = false;
      if (hs[i] < hs[i + 1]) desc = false;
    }
    if (asc) return 'asc';
    if (desc) return 'desc';
    return null;
  }

  function sameColumns(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (let c = 0; c < a.length; c++) {
      if (a[c].length !== b[c].length) return false;
      for (let k = 0; k < a[c].length; k++) if (a[c][k] !== b[c][k]) return false;
    }
    return true;
  }

  // Challenge generator. The board is built backwards while its column
  // heights stay monotonic, so a long chain of inverse rotations is possible
  // at full occupancy. The last `rotations` inverse steps become the first
  // forward rotations of the solution — ten guaranteed 90° turns before the
  // first pick. That gives the ice system plenty of real movement to use.
  function generateRotationRich(n, m, target, rng, log = null, rotations = 10, maxTray = 4) {
    if (target < 2 * m || (target - 2 * m) % 2 !== 0) return null;
    const extraPairs = (target - 2 * m) / 2;
    if (extraPairs > m) return null;
    // 24 distinct pair types on 8×8: every image gets one pair, and six
    // randomly chosen images get a second pair (so counts are 2 or 4).
    const allTypes = Array.from({ length: m }, (_, i) => i);
    const bonusTypes = allTypes.slice();
    shuffleInPlace(bonusTypes, rng);
    const pairTypes = [...allTypes, ...bonusTypes.slice(0, extraPairs)];
    shuffleInPlace(pairTypes, rng);
    // Open 2–4 different types (capped by the run's one-spare-slot tray
    // limit), then close them in a shuffled order. This keeps the candidate
    // tray legal on every reverse step while avoiding same-type neighbours.
    const chunks = [];
    while (pairTypes.length) {
      const remain = pairTypes.length;
      const sizes = [2, 3, 4].filter((k) => k <= maxTray && k <= remain && remain - k !== 1);
      const k = sizes.length ? sizes[Math.floor(rng() * sizes.length)] : remain;
      chunks.push(pairTypes.splice(0, k));
    }
    const clickTypes = [];
    for (const chunk of chunks) {
      for (const t of chunk) clickTypes.push(t);
      const closing = shuffleInPlace(chunk.slice(), rng);
      if (closing.length > 1 && closing[0] === chunk[chunk.length - 1]) {
        [closing[0], closing[1]] = [closing[1], closing[0]];
      }
      for (const t of closing) clickTypes.push(t);
    }
    if (clickTypes.length !== target) return null;
    let cols = Array.from({ length: n }, () => []);
    let tray = [];
    let occ = 0;
    let guard = 0;
    while (occ < target && guard++ < 240000) {
      const hs = cols.map((s) => s.length);
      const order = monotonicHeights(hs);
      if (!order) return null;
      const x = clickTypes[occ];
      const allowed = [];
      for (let c = 0; c < n; c++) {
        if (order === 'asc') {
          if (c === n - 1 || hs[c] < hs[c + 1]) allowed.push(c);
        } else if (c === 0 || hs[c - 1] > hs[c]) {
          allowed.push(c);
        }
      }
      if (!allowed.length) return null;
      // Grow the shorter allowed columns first. The staircase stays nearly
      // level, while choosing among ties keeps the column order varied.
      let minH = Infinity;
      for (const c of allowed) if (hs[c] < minH) minH = hs[c];
      const pool = allowed.filter((c) => hs[c] === minH);
      const c = pool[Math.floor(rng() * pool.length)];
      const r = reverseClick(cols, tray, c, x, n, maxTray);
      if (!r) return null;
      cols = r.cols; tray = r.tray; occ++;
      if (log) log.push({ kind: 'click', col: c, type: x });
    }
    if (occ !== target || tray.length) return null;
    let order = monotonicHeights(cols.map((s) => s.length));
    if (!order) return null;
    let cur = cols;
    for (let step = 0; step < rotations; step++) {
      const dir = order === 'asc' ? 'ccw' : 'cw';
      const nextOrder = step < rotations - 1 ? (order === 'asc' ? 'desc' : 'asc') : null;
      const pre = inverseRotate(cur, n, dir, rng, nextOrder);
      if (!pre || !sameColumns(forwardRotateTypes(pre, n, dir), cur)) return null;
      cur = pre;
      if (log) log.push({ kind: 'rot', dir });
      if (nextOrder) order = nextOrder;
    }
    return cur;
  }

  function generateCols(cfg, seed, log = null) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const rng = makeRng((seed + Math.imul(attempt, 0x9E3779B1)) >>> 0);
      const attemptLog = log ? [] : null;
      // One tray slot is always left free to receive the next tile. With a
      // 4-slot challenger tray the verified path must therefore peak at 3.
      const maxTray = Math.max(1, (cfg.trayCap || 5) - 1);
      const cols = cfg.generator === 'rotationRich'
        ? generateRotationRich(cfg.n, cfg.m, cfg.total, rng, attemptLog, 10, maxTray)
        : generateSolvable(cfg.n, cfg.m, cfg.total, rng, attemptLog, maxTray);
      if (cols) {
        const seen = new Set();
        for (const stack of cols) for (const type of stack) seen.add(type);
        if (seen.size !== cfg.m) continue;
        if (cfg.ice) {
          const qual = countRotationQualifications(cols, cfg.n, attemptLog, cfg.types);
          let eligible = 0;
          for (const count of qual.values()) if (count >= 1) eligible++;
          if (eligible < (cfg.iceCount || iceTargetCount(cfg.n))) continue;
        }
        if (log && attemptLog) log.push(...attemptLog);
        return cols;
      }
    }
    return null;
  }

  function forwardRotateTypes(cols, n, dir) {
    const m = Array.from({ length: n }, () => new Array(n).fill(-1));
    for (let c = 0; c < n; c++) {
      for (let k = 0; k < cols[c].length; k++) m[n - 1 - k][c] = cols[c][k];
    }
    const q = Array.from({ length: n }, () => new Array(n).fill(-1));
    if (dir === 'cw') {
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m[r][c] !== -1) q[c][n - 1 - r] = m[r][c];
    } else {
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m[r][c] !== -1) q[n - 1 - c][r] = m[r][c];
    }
    const out = [];
    for (let c = 0; c < n; c++) {
      const vals = [];
      for (let r = n - 1; r >= 0; r--) if (q[r][c] !== -1) vals.push(q[r][c]);
      out.push(vals);
    }
    return out;
  }

  function verifyLog(cols, n, log, trayLimit = 5) {
    let cur = cols.map((s) => s.slice());
    let tray = [];
    let clicks = 0;
    for (let i = log.length - 1; i >= 0; i--) {
      const op = log[i];
      if (op.kind === 'rot') {
        cur = forwardRotateTypes(cur, n, op.dir);
      } else {
        if (!cur[op.col] || cur[op.col][0] !== op.type) return { ok: false, reason: 'wrong bottom tile', step: i };
        cur = cur.map((s) => s.slice());
        cur[op.col].shift();
        const idx = tray.indexOf(op.type);
        if (idx >= 0) tray.splice(idx, 1);
        else tray.push(op.type);
        if (tray.length >= trayLimit) return { ok: false, reason: 'tray full', step: i };
        clicks++;
      }
    }
    const left = cur.reduce((sum, s) => sum + s.length, 0);
    return { ok: left === 0 && tray.length === 0, left, tray, clicks };
  }

  function resolveAddedTile(tray, tile) {
    // The new tile is appended first, then compared. A matching older tile and
    // the newcomer both disappear; remaining tiles close the gaps in order.
    const index = tray.findIndex((item) => item.type === tile.type);
    if (index >= 0) return { tray: tray.filter((_, i) => i !== index), matched: true, matchIndex: index };
    return { tray: [...tray, tile], matched: false, matchIndex: -1 };
  }

  /* ------------------------------------------------------------------------
     Sound: two independent pipelines.
       • BGM is one looping <audio> element with its own volume/fade.
       • Every sound effect goes through a separate Web Audio graph (the
         supplied click is decoded to an AudioBuffer). Clicking a tile never
         pauses, restarts or re-seeks the BGM.
     ------------------------------------------------------------------------ */
  const Sound = (() => {
    let enabled = prefs.sound !== false;
    let bgm = null;
    let ctx = null;
    let sfxMaster = null;
    let clickBuffer = null;
    let decodingClick = null;
    let pendingClick = null;
    let bgmWanted = false;
    let bgmStatus = 'idle';
    let bgmProgress = 0;
    let bgmObjectUrl = null;
    let sfxCount = 0;
    const BGM_VOLUME = 0.42;
    const SFX_LEVEL = 0.86;

    function applyButtons() {
      document.body.classList.toggle('sound-off', !enabled);
      $$('.js-sound-btn').forEach((btn) => {
        btn.setAttribute('aria-pressed', String(enabled));
        btn.setAttribute('aria-label', enabled ? '关闭声音' : '打开声音');
      });
      syncBgmUi();
    }
    function syncBgmUi() {
      const loading = bgmStatus === 'loading';
      document.body.classList.toggle('bgm-loading', loading);
      document.body.classList.toggle('bgm-ready', bgmStatus === 'ready');
      document.body.classList.toggle('bgm-error', bgmStatus === 'error');
      $$('.js-sound-btn').forEach((btn) => {
        btn.classList.toggle('is-bgm-loading', loading);
        btn.setAttribute('aria-busy', String(loading));
        btn.dataset.bgmStatus = bgmStatus;
        btn.dataset.bgmProgress = loading ? String(Math.round(bgmProgress * 100)) : '';
        if (loading) btn.title = `背景音乐下载中 ${Math.round(bgmProgress * 100)}%（点击${enabled ? '静音' : '开启声音'}）`;
        else if (bgmStatus === 'error') btn.title = '背景音乐加载失败，音效仍可用';
        else btn.title = enabled ? '关闭声音' : '打开声音';
      });
    }
    function dataUriToArrayBuffer(uri) {
      const binary = atob(uri.slice(uri.indexOf(',') + 1));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes.buffer;
    }
    function init() {
      bgm = new Audio();
      bgm.loop = true;
      bgm.preload = 'none';
      bgm.volume = 0;
      bgm.addEventListener('canplaythrough', onBgmCanPlay);
      bgm.addEventListener('error', onBgmError);
      bgmStatus = 'idle';
      bgmProgress = 0;
      applyButtons();
      // If playback was queued before the background download finished and
      // the browser blocked delayed autoplay, the next real gesture retries.
      const resumeOnGesture = () => {
        if (!enabled || !bgmWanted || !bgm || bgmStatus !== 'ready' || !bgm.paused) return;
        attemptBgmPlay();
      };
      window.addEventListener('pointerdown', resumeOnGesture, { capture: true, passive: true });
      window.addEventListener('keydown', resumeOnGesture, { capture: true, passive: true });
      // Decode the supplied click up front in an OfflineAudioContext so the
      // first tap is instantaneous, without starting any autoplay-restricted
      // audio context before the player touches the screen.
      try {
        const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        if (Offline) {
          const offline = new Offline(1, 1, 44100);
          const p = offline.decodeAudioData(dataUriToArrayBuffer(ASSETS.audio.click));
          if (p && p.then) p.then((buffer) => { clickBuffer = buffer; flushPendingClick(); }).catch(() => {});
        }
      } catch { /* the context will decode it on the first tap instead */ }
    }
    function ensureSfxContext() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          try {
            ctx = new AC();
            sfxMaster = ctx.createGain();
            sfxMaster.gain.value = SFX_LEVEL;
            sfxMaster.connect(ctx.destination);
          } catch { ctx = null; sfxMaster = null; }
        }
      }
      if (ctx && !clickBuffer && !decodingClick) {
        try {
          const p = ctx.decodeAudioData(dataUriToArrayBuffer(ASSETS.audio.click));
          decodingClick = Promise.resolve(p)
            .then((buffer) => {
              clickBuffer = buffer;
              flushPendingClick();
            })
            .catch(() => {})
            .finally(() => { decodingClick = null; });
        } catch { decodingClick = null; }
      }
      return ctx;
    }
    function wake() {
      // This only wakes the SFX graph. The BGM's play/pause state is never
      // touched by any glyph, click, chime or rotation sound.
      const context = ensureSfxContext();
      if (context && context.state === 'suspended') context.resume().catch(() => {});
      return context;
    }
    function fade(media, target, ms, done) {
      if (!media) return;
      if (media._jellyFade) clearInterval(media._jellyFade);
      const from = media.volume;
      const steps = Math.max(1, Math.ceil(ms / 30));
      let n = 0;
      media._jellyFade = setInterval(() => {
        n++;
        const k = Math.min(1, n / steps);
        try { media.volume = Math.max(0, Math.min(1, from + (target - from) * k)); } catch { /* iOS can ignore programmatic volume */ }
        if (k >= 1) {
          clearInterval(media._jellyFade);
          media._jellyFade = null;
          if (done) done();
        }
      }, 30);
    }
    function onBgmCanPlay() {
      if (bgmStatus !== 'ready') {
        bgmStatus = 'ready';
        bgmProgress = 1;
        syncBgmUi();
      }
      if (bgmWanted) attemptBgmPlay();
    }
    function onBgmError() {
      if (bgmStatus === 'ready') return;
      bgmStatus = 'error';
      syncBgmUi();
    }
    function attemptBgmPlay() {
      if (!enabled || !bgmWanted || !bgm || bgmStatus !== 'ready') return;
      if (bgm.paused) {
        try {
          const p = bgm.play();
          if (p && p.catch) p.catch(() => { /* retried by the next gesture */ });
        } catch { /* retried by the next gesture */ }
      }
      fade(bgm, BGM_VOLUME, 900);
    }
    function finishBgmBlob(blob) {
      if (!bgm) return;
      const previous = bgmObjectUrl;
      bgmObjectUrl = URL.createObjectURL(blob);
      bgm.preload = 'auto';
      bgm.src = bgmObjectUrl;
      try { bgm.load(); } catch { /* the ready event will handle it */ }
      if (previous) setTimeout(() => URL.revokeObjectURL(previous), 1200);
    }
    // Called only after the first paint. Icons and click sounds are already in
    // the page; the big BGM payload is a low-priority background download and
    // playback starts only after the whole file is ready.
    function preloadBgm() {
      if (!bgm || bgmStatus === 'loading' || bgmStatus === 'ready' || bgmStatus === 'error') return;
      bgmStatus = 'loading';
      bgmProgress = 0;
      syncBgmUi();
      const src = ASSETS.audio.bgm;
      if (typeof src !== 'string') return;
      if (src.startsWith('data:')) {
        // Offline single-file build: the bytes are already local.
        bgm.preload = 'auto';
        bgm.src = src;
        try { bgm.load(); } catch { bgmStatus = 'error'; syncBgmUi(); }
        return;
      }
      if (typeof fetch !== 'function') {
        bgm.preload = 'auto';
        bgm.src = src;
        try { bgm.load(); } catch { bgmStatus = 'error'; syncBgmUi(); }
        return;
      }
      fetch(src, { priority: 'low', cache: 'force-cache' })
        .then(async (response) => {
          if (!response.ok) throw new Error(`BGM HTTP ${response.status}`);
          const total = Number(response.headers.get('content-length')) || 0;
          if (!response.body || !response.body.getReader || !total) {
            const blob = await response.blob();
            bgmProgress = 1;
            syncBgmUi();
            finishBgmBlob(blob);
            return;
          }
          const reader = response.body.getReader();
          const chunks = [];
          let received = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            received += value.length;
            bgmProgress = Math.min(1, received / total);
            syncBgmUi();
          }
          finishBgmBlob(new Blob(chunks, { type: response.headers.get('content-type') || 'audio/mp4' }));
        })
        .catch(() => {
          // Let the browser's own media loader retry in the background.
          try {
            bgm.preload = 'auto';
            bgm.src = src;
            bgm.load();
            syncBgmUi();
          } catch {
            bgmStatus = 'error';
            syncBgmUi();
          }
        });
    }
    function startBgm() {
      if (!enabled || !bgm) return;
      bgmWanted = true;
      if (bgmStatus === 'ready') attemptBgmPlay();
      else if (bgmStatus === 'idle') preloadBgm();
    }
    function resumeIfWanted() {
      if (!enabled || !bgmWanted) return;
      if (bgmStatus === 'ready') attemptBgmPlay();
    }
    function stopBgm() {
      bgmWanted = false;
      if (!bgm) return;
      fade(bgm, 0, 240, () => { if (!bgmWanted && bgm) bgm.pause(); });
    }
    function applySfxGain() {
      if (!ctx || !sfxMaster) return;
      try {
        const now = ctx.currentTime;
        sfxMaster.gain.cancelScheduledValues(now);
        sfxMaster.gain.setTargetAtTime(enabled ? SFX_LEVEL : 0, now, 0.012);
      } catch {
        sfxMaster.gain.value = enabled ? SFX_LEVEL : 0;
      }
    }
    function setEnabled(value) {
      enabled = Boolean(value);
      prefs.sound = enabled;
      savePrefs();
      applyButtons();
      if (enabled) {
        wake();
        applySfxGain();
        startBgm();
      } else {
        applySfxGain();
        stopBgm();
      }
    }
    function toggle() { setEnabled(!enabled); }
    function tone(freq, seconds, type = 'sine', gain = 0.05, delay = 0, glideTo = 0) {
      if (!enabled || !ctx || !sfxMaster) return;
      try {
        const t0 = ctx.currentTime + delay;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t0);
        if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, t0 + seconds);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + Math.min(0.025, seconds * 0.25));
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + seconds);
        osc.connect(g);
        g.connect(sfxMaster);
        osc.start(t0);
        osc.stop(t0 + seconds + 0.04);
        sfxCount++;
      } catch { /* sound is a nice-to-have */ }
    }
    function fx(name) {
      if (!enabled) return;
      wake();
      if (name === 'rotate') {
        tone(520, 0.16, 'sine', 0.032, 0, 760);
        tone(760, 0.16, 'sine', 0.02, 0.09, 480);
      } else if (name === 'match') {
        tone(880, 0.18, 'sine', 0.055, 0);
        tone(1174.66, 0.22, 'sine', 0.045, 0.075);
        tone(1567.98, 0.24, 'triangle', 0.022, 0.15);
      } else if (name === 'win') {
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => tone(f, 0.42, 'sine', 0.05, i * 0.09));
        tone(1567.98, 0.5, 'sine', 0.03, 0.48);
      } else if (name === 'lose') {
        tone(392, 0.25, 'triangle', 0.045, 0);
        tone(329.63, 0.25, 'triangle', 0.04, 0.13);
        tone(261.63, 0.42, 'sine', 0.04, 0.28);
      } else if (name === 'ui') {
        tone(660, 0.07, 'sine', 0.022, 0);
      } else if (name === 'deny') {
        tone(246.94, 0.1, 'triangle', 0.036, 0);
        tone(207.65, 0.15, 'triangle', 0.03, 0.085);
      } else if (name === 'ice') {
        tone(1760, 0.055, 'triangle', 0.024, 0);
        tone(1318.51, 0.085, 'sine', 0.02, 0.035);
        tone(2093, 0.06, 'sine', 0.015, 0.085);
      } else if (name === 'iceBreak') {
        tone(1975.53, 0.075, 'triangle', 0.028, 0);
        tone(2637.02, 0.09, 'sine', 0.018, 0.05);
        tone(1567.98, 0.18, 'sine', 0.02, 0.085);
      } else if (name === 'drop') {
        tone(196, 0.13, 'sine', 0.045, 0, 130);
        tone(392, 0.09, 'triangle', 0.025, 0.055, 330);
        tone(784, 0.07, 'sine', 0.015, 0.11, 990);
      }
    }
    function startClickBuffer(volume, rate, when = 0) {
      if (!enabled || !ctx || !sfxMaster || !clickBuffer) return false;
      try {
        const source = ctx.createBufferSource();
        source.buffer = clickBuffer;
        source.playbackRate.value = rate;
        const gain = ctx.createGain();
        gain.gain.value = Math.max(0, Math.min(1, volume));
        source.connect(gain);
        gain.connect(sfxMaster);
        source.start(when);
        sfxCount++;
        return true;
      } catch { return false; }
    }
    function flushPendingClick() {
      if (!pendingClick) return;
      const { volume, rate, at } = pendingClick;
      pendingClick = null;
      if (!enabled || performance.now() - at > 350) return;
      startClickBuffer(volume, rate, 0);
    }
    function playClick(volume = 0.65, rate = 1) {
      if (!enabled) return;
      const context = wake();
      if (!context) return;
      if (clickBuffer) {
        startClickBuffer(volume, rate, 0);
      } else {
        // Tiny jelly "bloop" fallback while the short mp3 decodes; the real
        // supplied click plays as soon as its buffer is ready.
        pendingClick = { volume, rate, at: performance.now() };
        tone(560, 0.075, 'sine', 0.035, 0, 760);
      }
    }
    function snapshot() {
      return {
        enabled,
        paused: bgm ? bgm.paused : true,
        currentTime: bgm ? bgm.currentTime : 0,
        volume: bgm ? bgm.volume : 0,
        bgmPaused: bgm ? bgm.paused : true,
        bgmCurrentTime: bgm ? bgm.currentTime : 0,
        bgmStatus,
        bgmProgress: Math.round(bgmProgress * 100) / 100,
        bgmWanted,
        sfxContextState: ctx ? ctx.state : 'none',
        clickBufferReady: Boolean(clickBuffer),
        sfxPlayed: sfxCount,
      };
    }
    return { init, startBgm, preloadBgm, resumeIfWanted, setEnabled, toggle, playClick, fx, wake, snapshot };
  })();

  /* ------------------------------------------------------------------------
     Game state + DOM helpers
     ------------------------------------------------------------------------ */
  const state = {
    mode: 'tutorial', cfg: LEVELS.tutorial, n: 6, typeKeys: LEVELS.tutorial.types.slice(),
    board: [], tray: [], boardCount: 0, total: 0, active: false, locked: true,
    ready: false, queued: 0, timeUpPending: false,
    seed: 0, token: 0, moves: 0, pairs: 0, rotations: 0, result: null, iceTotal: 0, iceRemaining: 0,
    score: 0, finalScore: 0, endReason: null, dropWaves: 0, dropRng: null,
    roundStartedAt: 0, roundEndsAt: 0, nextDropAt: 0, clockPausedAt: 0,
    lastScorePlace: null, lastScoreRecorded: false, lastScoreBest: false,
    nextTileId: 1,
  };
  let cellEls = [];
  let tileEls = new Map();
  let traySlots = [];
  let challengeRaf = 0;
  let denyTimer = 0;
  let deniedCell = null;
  let toastTimer = 0;
  let lastBoardSize = 0;
  // Producer → consumer action queue. Pointer/keyboard handlers only append
  // intents; a single async pump consumes them one at a time so the board is
  // always updated in order while the player can keep clicking and rotating.
  const MAX_QUEUED_ACTIONS = 48;
  let actionQueue = [];
  let pumpRunning = false;
  let pumpGeneration = 0;

  function createTileEl(tile) {
    const wrap = document.createElement('div');
    wrap.className = `tile type-${tile.type}`;
    wrap.dataset.id = String(tile.id);
    wrap.dataset.type = tile.type;
    const art = document.createElement('span');
    art.className = 'tile-art';
    const img = document.createElement('img');
    img.src = ICONS[tile.type].src;
    img.alt = '';
    img.draggable = false;
    art.append(img);
    wrap.append(art);
    const ice = document.createElement('span');
    ice.className = 'ice-shell';
    ice.setAttribute('aria-hidden', 'true');
    const cracks = document.createElement('span');
    cracks.className = 'ice-cracks';
    const badge = document.createElement('span');
    badge.className = 'ice-badge';
    ice.append(cracks, badge);
    wrap.append(ice);
    return wrap;
  }

  function syncTileIce(node, tile) {
    const left = tile && tile.iceLeft > 0 ? tile.iceLeft : 0;
    node.classList.toggle('is-ice', left > 0);
    if (!left) {
      delete node.dataset.iceLeft;
      delete node.dataset.iceMax;
      node.style.removeProperty('--ice-crack');
      return;
    }
    const max = tile.iceMax || left;
    node.dataset.iceLeft = String(left);
    node.dataset.iceMax = String(max);
    node.style.setProperty('--ice-crack', String(Math.min(1, (max - left) / Math.max(1, max))));
    const badge = node.querySelector('.ice-badge');
    if (badge) badge.textContent = String(left);
  }

  function makeMiniJelly(key) {
    const wrap = document.createElement('span');
    wrap.className = `mini-jelly type-${key}`;
    const art = document.createElement('span');
    art.className = 'tile-art';
    const img = document.createElement('img');
    img.src = ICONS[key].src;
    img.alt = '';
    img.draggable = false;
    art.append(img);
    wrap.append(art);
    return wrap;
  }

  function initBubbles() {
    const specs = [
      ['-4%', '18%', 90, 12, -5, .30], ['78%', '7%', 52, 9, -2, .42],
      ['66%', '36%', 22, 7, -4, .40], ['-4%', '43%', 34, 10, -6, .36],
      ['88%', '57%', 16, 6, -1, .42], ['8%', '71%', 13, 7, -3, .36],
      ['79%', '82%', 74, 13, -8, .17], ['14%', '8%', 18, 8, -2, .34],
      ['57%', '4%', 11, 7, -4, .42], ['92%', '31%', 10, 6, -3, .42],
    ];
    $$('.wall-bg').forEach((bg, screenIndex) => {
      specs.forEach((spec, i) => {
        const b = document.createElement('i');
        b.className = 'bubble';
        const [left, top, size, d, delay, op] = spec;
        b.style.left = left;
        b.style.top = `${Number.parseFloat(top) + (screenIndex === 1 ? -5 : 0)}%`;
        b.style.width = `${size}px`;
        b.style.height = `${size}px`;
        b.style.setProperty('--dur', `${d + (i % 3) * .8}s`);
        b.style.setProperty('--delay', `${delay}s`);
        b.style.setProperty('--opacity', String(op));
        bg.append(b);
      });
    });
  }

  function hydrateStaticArt() {
    const fans = $$('.mini-fan');
    const spots = [[2, 2, -9], [44, -1, 8], [4, 34, -5], [43, 34, 10]];
    fans.forEach((fan) => {
      const keys = (fan.dataset.icons || '').split(',').filter(Boolean).slice(0, 4);
      keys.forEach((key, i) => {
        const jelly = makeMiniJelly(key);
        const [x, y, r] = spots[i];
        jelly.style.left = `${x}px`;
        jelly.style.top = `${y}px`;
        jelly.style.transform = `rotate(${r}deg)`;
        jelly.style.zIndex = String(i + 1);
        fan.append(jelly);
      });
    });
    $$('[data-hero-key]').forEach((host) => {
      if (ICONS[host.dataset.heroKey]) host.append(makeMiniJelly(host.dataset.heroKey));
    });
    const heroPattern = ['bluebow', null, 'strawberry', 'whale', 'berryroll', 'doodle', null, 'pawup', 'mushroom'];
    heroPattern.forEach((key) => {
      const cell = document.createElement('span');
      cell.className = 'hero-cell';
      if (key) cell.append(makeMiniJelly(key));
      heroBoardGrid.append(cell);
    });
    ensureTraySlots(5);
    initBubbles();
  }

  function ensureTraySlots(count) {
    if (traySlots.length === count) return;
    trayRow.replaceChildren();
    traySlots = [];
    trayRow.dataset.capacity = String(count);
    for (let i = 0; i < count; i++) {
      const slot = document.createElement('div');
      slot.className = 'tray-slot';
      slot.dataset.index = String(i);
      const num = document.createElement('span');
      num.className = 'tray-num';
      num.textContent = String(i + 1);
      const content = document.createElement('div');
      content.className = 'tray-content';
      slot.append(num, content);
      trayRow.append(slot);
      traySlots.push(slot);
    }
  }

  function buildBoardGrid(n) {
    boardGrid.replaceChildren();
    boardGrid.style.setProperty('--n', String(n));
    boardGrid.setAttribute('aria-label', `果冻棋盘，只能拿取最下面一排的果冻，共${n}列`);
    cellEls = Array.from({ length: n }, () => new Array(n));
    tileEls = new Map();
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const cell = document.createElement('div');
        cell.className = `cell${((r + c) & 1) ? ' alt' : ''}`;
        cell.dataset.r = String(r);
        cell.dataset.c = String(c);
        cellEls[r][c] = cell;
        boardGrid.append(cell);
      }
    }
  }

  function renderBoard() {
    for (let r = 0; r < state.n; r++) for (let c = 0; c < state.n; c++) cellEls[r][c].replaceChildren();
    const used = new Set();
    for (let r = 0; r < state.n; r++) {
      for (let c = 0; c < state.n; c++) {
        const tile = state.board[r][c];
        if (!tile) continue;
        let node = tileEls.get(tile.id);
        if (!node) {
          node = createTileEl(tile);
          tileEls.set(tile.id, node);
        }
        syncTileIce(node, tile);
        used.add(tile.id);
        cellEls[r][c].append(node);
        const pickable = state.active && r === state.n - 1;
        if (pickable) {
          node.classList.add('can-pick');
          node.dataset.col = String(c);
          node.setAttribute('role', 'button');
          node.setAttribute('tabindex', '0');
          node.setAttribute('aria-label', tile.iceLeft > 0
            ? `冰冻的「${ICONS[tile.type].label}」果冻，还需旋转${tile.iceLeft}次碎冰`
            : `拿取第${c + 1}列最下面的「${ICONS[tile.type].label}」果冻`);
          node.setAttribute('aria-disabled', String(!state.active));
          node.removeAttribute('aria-hidden');
        } else {
          node.classList.remove('can-pick');
          delete node.dataset.col;
          node.removeAttribute('role');
          node.removeAttribute('tabindex');
          node.removeAttribute('aria-label');
          node.removeAttribute('aria-disabled');
          node.setAttribute('aria-hidden', 'true');
        }
      }
    }
    for (const id of [...tileEls.keys()]) if (!used.has(id)) tileEls.delete(id);
  }

  function renderTray(arrivingIndex = -1) {
    for (let i = 0; i < traySlots.length; i++) {
      const slot = traySlots[i];
      const content = $('.tray-content', slot);
      content.replaceChildren();
      const tile = state.tray[i];
      slot.classList.toggle('filled', Boolean(tile));
      if (!tile) continue;
      const node = createTileEl(tile);
      node.classList.add('tray-tile');
      if (i === arrivingIndex) node.classList.add('is-arriving');
      node.setAttribute('role', 'img');
      node.setAttribute('aria-label', `${ICONS[tile.type].label}，候选格第${i + 1}格`);
      content.append(node);
    }
  }

  function updateRemaining() {
    remainCount.textContent = String(state.boardCount);
  }

  function trayCapacity() {
    return state.cfg.trayCap || 5;
  }

  function rotationsLeft() {
    const limit = state.cfg.rotationLimit;
    return Number.isFinite(limit) ? Math.max(0, limit - state.rotations) : Infinity;
  }

  function isChallenger() {
    return state.mode === 'challenger' && Boolean(state.cfg.roundMs);
  }

  function formatTenths(ms) {
    return (Math.ceil(Math.max(0, ms) / 100) / 10).toFixed(1);
  }

  function challengeTimeLeft(now = performance.now()) {
    if (!isChallenger()) return 0;
    if (!state.roundStartedAt) return state.cfg.roundMs;
    return Math.max(0, state.roundEndsAt - (state.clockPausedAt || now));
  }

  function challengeDropLeft(now = performance.now()) {
    if (!isChallenger()) return 0;
    if (!state.roundStartedAt) return state.cfg.dropEveryMs;
    return Math.max(0, state.nextDropAt - (state.clockPausedAt || now));
  }

  function updateChallengeHud(now = performance.now()) {
    if (!isChallenger()) return;
    const timeLeft = challengeTimeLeft(now);
    const dropLeft = challengeDropLeft(now);
    hudTime.textContent = formatTenths(timeLeft);
    hudScore.textContent = String(state.score);
    const left = rotationsLeft();
    hudSpins.textContent = Number.isFinite(left) ? String(left) : '∞';
    hudDropIn.textContent = `${formatTenths(dropLeft)}s`;
    const fraction = Math.max(0, Math.min(1, 1 - dropLeft / state.cfg.dropEveryMs));
    hudDropFill.style.width = `${(fraction * 100).toFixed(1)}%`;
    challengeHud.classList.toggle('is-urgent', Boolean(state.roundStartedAt) && timeLeft <= 10000 && state.active);
    challengeHud.classList.toggle('is-drop-soon', Boolean(state.roundStartedAt) && dropLeft <= 1000 && state.active);
    challengeHud.dataset.dropSoon = String(Boolean(state.roundStartedAt) && dropLeft <= 1000 && state.active);
  }

  function stopChallengerClock() {
    if (challengeRaf) cancelAnimationFrame(challengeRaf);
    challengeRaf = 0;
  }

  function startChallengerClock(token) {
    stopChallengerClock();
    if (token !== state.token || !state.active || !isChallenger()) return;
    const now = performance.now();
    state.roundStartedAt = now;
    state.roundEndsAt = now + state.cfg.roundMs;
    state.nextDropAt = now + state.cfg.dropEveryMs;
    state.clockPausedAt = 0;
    updateChallengeHud(now);
    challengeRaf = requestAnimationFrame(challengerFrame);
  }

  function challengerFrame() {
    challengeRaf = 0;
    if (!state.active || !isChallenger() || state.clockPausedAt) return;
    const now = performance.now();
    updateChallengeHud(now);
    if (state.roundStartedAt && now >= state.roundEndsAt) {
      beginChallengerTimeUp();
      if (!state.active) return;
    } else if (state.roundStartedAt && !state.timeUpPending) {
      // Drops are time-based: once due they join the same queue as player
      // actions, so they land in order after the actions already waiting.
      let guard = 0;
      while (state.nextDropAt <= now && guard++ < 8) {
        state.nextDropAt += state.cfg.dropEveryMs;
        enqueueAction({ type: 'drop' });
      }
    }
    if (state.active && isChallenger() && !state.clockPausedAt) {
      challengeRaf = requestAnimationFrame(challengerFrame);
    }
  }

  // Time is up: no further actions are accepted, queued (not yet started)
  // actions are discarded, and the action currently animating is allowed to
  // finish so that its result still counts. When the queue is idle we finish now.
  function beginChallengerTimeUp() {
    if (!state.active || !isChallenger() || state.timeUpPending) return;
    state.timeUpPending = true;
    const pending = actionQueue;
    actionQueue = [];
    state.queued = 0;
    for (const action of pending) {
      if (typeof action.done === 'function') action.done(false);
    }
    if (!pumpRunning) finishChallenger('timeup');
  }

  function pauseChallengerClock() {
    if (!state.active || !isChallenger() || !state.roundStartedAt || state.clockPausedAt) return;
    state.clockPausedAt = performance.now();
  }

  function resumeChallengerClock() {
    if (!state.active || !isChallenger() || !state.roundStartedAt || !state.clockPausedAt) return;
    const now = performance.now();
    const delta = now - state.clockPausedAt;
    state.roundEndsAt += delta;
    state.nextDropAt += delta;
    state.roundStartedAt += delta;
    state.clockPausedAt = 0;
    updateChallengeHud(now);
    if (!challengeRaf) challengeRaf = requestAnimationFrame(challengerFrame);
  }

  function sortChallengerScores(list) {
    return list.sort((a, b) => b.score - a.score || a.at - b.at);
  }

  function sanitizeChallengerScore(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const score = Math.round(Number(raw.score));
    const at = Number(raw.at);
    if (!Number.isFinite(score) || score <= 0 || score > CHALLENGER.topScore) return null;
    if (!Number.isFinite(at) || at <= 0) return null;
    const reasons = ['clear', 'timeup', 'full', 'tray'];
    return {
      score,
      at: Math.round(at),
      reason: reasons.includes(raw.reason) ? raw.reason : 'timeup',
      pairs: Math.max(0, Math.round(Number(raw.pairs) || 0)),
      moves: Math.max(0, Math.round(Number(raw.moves) || 0)),
    };
  }

  function readChallengerScores() {
    try {
      const raw = JSON.parse(localStorage.getItem(SCORES_KEY) || '[]');
      if (!Array.isArray(raw)) return [];
      return sortChallengerScores(raw.map(sanitizeChallengerScore).filter(Boolean)).slice(0, CHALLENGER.maxScores);
    } catch {
      return [];
    }
  }

  function recordChallengerScore(reason) {
    const score = state.finalScore;
    if (!Number.isFinite(score) || score <= 0) return { recorded: false, place: null, isBest: false };
    const previous = readChallengerScores();
    const previousBest = previous.length ? previous[0].score : 0;
    const entry = { score, at: Date.now(), reason, pairs: state.pairs, moves: state.moves };
    const sorted = sortChallengerScores([...previous, entry]);
    const place = sorted.indexOf(entry) + 1;
    const kept = sorted.slice(0, CHALLENGER.maxScores);
    try { localStorage.setItem(SCORES_KEY, JSON.stringify(kept)); } catch { /* optional */ }
    return { recorded: place <= CHALLENGER.maxScores, place, isBest: score > previousBest };
  }

  function challengerScoreReason(reason) {
    if (reason === 'clear') return '完美清盘';
    if (reason === 'timeup') return '60 秒完赛';
    if (reason === 'full') return '棋盘堵满';
    return '候选格满';
  }

  function formatChallengerScoreTime(at) {
    const d = new Date(at);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function renderChallengerRanking() {
    const entries = readChallengerScores();
    challengerBest.textContent = entries.length ? String(entries[0].score) : '—';
    challengerRanking.replaceChildren();
    challengerRankEmpty.hidden = entries.length > 0;
    entries.forEach((entry, index) => {
      const row = document.createElement('li');
      row.className = 'score-row';
      if (entry.reason === 'clear') row.classList.add('is-clear');
      row.setAttribute('aria-label', `第${index + 1}名，${entry.score}分，${challengerScoreReason(entry.reason)}，${formatChallengerScoreTime(entry.at)}`);
      const rank = document.createElement('span');
      rank.className = 'score-rank';
      rank.textContent = String(index + 1);
      const points = document.createElement('span');
      points.className = 'score-points';
      const value = document.createElement('b');
      value.textContent = String(entry.score);
      const unit = document.createElement('small');
      unit.textContent = '分';
      points.append(value, unit);
      const detail = document.createElement('span');
      detail.className = 'score-detail';
      const reason = document.createElement('em');
      reason.textContent = challengerScoreReason(entry.reason);
      const when = document.createElement('time');
      when.dateTime = new Date(entry.at).toISOString();
      when.textContent = formatChallengerScoreTime(entry.at);
      detail.append(reason, when);
      row.append(rank, points, detail);
      challengerRanking.append(row);
    });
  }

  function syncLock() {
    // Input stays open for the whole round — even while the consumer is
    // animating a previous action. Only an ended round or a spent rotation
    // quota disables a control.
    const interactive = state.active;
    const busy = state.locked || state.queued > 0;
    const noSpins = isChallenger() && rotationsLeft() <= 0;
    boardGrid.classList.toggle('is-locked', !interactive);
    gameScreen.classList.toggle('is-locked', !interactive);
    gameScreen.classList.toggle('is-no-spins', noSpins);
    boardGrid.setAttribute('aria-busy', String(busy));
    rotBtns.forEach((btn) => {
      btn.disabled = !interactive || noSpins;
      btn.setAttribute('aria-disabled', String(!interactive || noSpins));
    });
    $$('.tile.can-pick', boardGrid).forEach((node) => node.setAttribute('aria-disabled', String(!interactive)));
  }

  function clearCoachHints() {
    if (!cellEls.length) return;
    for (const row of cellEls) for (const cell of row) cell.classList.remove('is-hint');
    rotBtns.forEach((btn) => btn.classList.remove('coach-glow'));
  }

  function updateCoach() {
    clearCoachHints();
    if (state.mode !== 'tutorial' || !state.active) return;
    const bottom = state.n - 1;
    const trayTypes = new Set(state.tray.map((t) => t.type));
    const allBottom = [];
    const matching = [];
    for (let c = 0; c < state.n; c++) {
      const tile = state.board[bottom][c];
      if (!tile) continue;
      allBottom.push(c);
      if (trayTypes.has(tile.type)) matching.push(c);
    }
    let text = '';
    let glow = false;
    const mark = (columns) => columns.forEach((c) => cellEls[bottom][c].classList.add('is-hint'));
    if (state.pairs === 0) {
      if (state.tray.length === 0) {
        text = '点一下最下面一排的果冻，把它摘下来。';
        mark(allBottom);
      } else if (matching.length === 0) {
        text = '这一面没有能配对的，转一下棋盘，换个方向找找看。';
        glow = true;
      } else {
        text = '再找一颗和候选格相同的果冻，凑成一对就会一起消失。';
        mark(matching);
      }
    } else if (state.rotations === 0) {
      text = '配对成功！按一下旋转按钮，让棋盘转个 90° 吧。';
      glow = true;
    } else if (state.boardCount === 0) {
      text = '棋盘清空啦！把候选格也清空，就赢啦。';
      mark(matching);
    } else if (state.tray.length >= 3) {
      text = '候选格快满啦，先找能配对的果冻，别让它堆满 5 格。';
      mark(matching);
    } else if (state.tray.length > 0 && matching.length > 0) {
      text = '候选格里还有果冻，再摘一颗相同的就能配对消失。';
      mark(matching);
    } else {
      text = '每次旋转，果冻都会重新落到底部。慢慢来，没有计时。';
      if (state.tray.length === 0) mark(allBottom);
    }
    coachText.textContent = text;
    if (glow) rotBtns.forEach((btn) => btn.classList.add('coach-glow'));
  }

  function clearReachHint() {
    clearTimeout(denyTimer);
    noReachMask.classList.remove('is-show', 'is-ice');
    if (deniedCell) {
      deniedCell.classList.remove('is-denied', 'is-ice-denied');
      deniedCell = null;
    }
  }

  function showBlockMask(cell, options) {
    if (!state.active) return;
    clearTimeout(denyTimer);
    if (deniedCell) deniedCell.classList.remove('is-denied', 'is-ice-denied');
    noReachMask.classList.remove('is-show', 'is-ice');
    deniedCell = cell;
    cell.classList.add('is-denied');
    if (options.ice) cell.classList.add('is-ice-denied');
    blockTitle.textContent = options.title;
    blockSub.textContent = options.sub;
    noReachMask.classList.toggle('is-ice', Boolean(options.ice));
    // Restart the short mask reveal so rapid taps all visibly register.
    void noReachMask.offsetWidth;
    noReachMask.classList.add('is-show');
    srStatus.textContent = '';
    void srStatus.offsetWidth;
    srStatus.textContent = options.live;
    Sound.playClick(options.volume ?? 0.44, options.rate ?? 0.82);
    Sound.fx(options.sound || 'deny');
    denyTimer = setTimeout(() => {
      noReachMask.classList.remove('is-show', 'is-ice');
      if (deniedCell) {
        deniedCell.classList.remove('is-denied', 'is-ice-denied');
        deniedCell = null;
      }
    }, options.duration || 1250);
  }

  function denyNonBottomTile(cell) {
    showBlockMask(cell, {
      ice: false,
      title: '这排够不到呀',
      sub: '只能摘最下面一排',
      live: '这排够不到，只能摘最下面一排的果冻。',
      volume: 0.44,
      rate: 0.82,
      sound: 'deny',
      duration: 1150,
    });
  }

  function denyFrozenTile(cell, tile) {
    const left = Math.max(1, tile.iceLeft || 0);
    showBlockMask(cell, {
      ice: true,
      title: '先旋转碎冰吧',
      sub: `还需旋转 ${left} 次 · 请选择其他果冻`,
      live: `这块果冻还被冰封着，还需旋转 ${left} 次碎冰，请选择其他果冻。`,
      volume: 0.42,
      rate: 0.9,
      sound: 'deny',
      duration: 1450,
    });
  }

  function hideToast() {
    clearTimeout(toastTimer);
    toast.classList.remove('is-show');
  }
  function showToast(text) {
    clearTimeout(toastTimer);
    toast.textContent = text;
    toast.classList.add('is-show');
    toastTimer = setTimeout(() => toast.classList.remove('is-show'), 1300);
  }

  /* ------------------------------------------------------------------------
     Producer → consumer action queue
     Input handlers only enqueue { type, ... } intents. A single async consumer
     (pumpActionQueue) applies them to the board in FIFO order, awaiting each
     action's animation. Input therefore stays open for the whole round: more
     clicks and rotations are always accepted while a previous action is still
     animating, and a queued rotation runs as soon as the board is still.
     ------------------------------------------------------------------------ */
  function alive(token) {
    return state.active && token === state.token;
  }

  function resetActionQueue() {
    const pending = actionQueue;
    actionQueue = [];
    pumpRunning = false;
    pumpGeneration++;
    state.queued = 0;
    for (const action of pending) {
      if (typeof action.done === 'function') action.done(false);
    }
  }

  function enqueueAction(action) {
    if (!state.active) return false;
    if (action.type !== 'drop' && actionQueue.length >= MAX_QUEUED_ACTIONS) {
      showToast('手速太快啦 · 先等果冻排完队');
      return false;
    }
    actionQueue.push(action);
    state.queued = actionQueue.length;
    void pumpActionQueue();
    return true;
  }

  async function pumpActionQueue() {
    if (pumpRunning || !state.active || !state.ready) return;
    pumpRunning = true;
    const token = state.token;
    const generation = pumpGeneration;
    state.locked = true;
    syncLock();
    try {
      while (generation === pumpGeneration && alive(token) && state.ready) {
        if (state.timeUpPending) break;
        const action = actionQueue.shift();
        if (!action) break;
        state.queued = actionQueue.length;
        await consumeAction(action, token);
      }
    } finally {
      if (generation === pumpGeneration && token === state.token) {
        pumpRunning = false;
        if (state.active && state.timeUpPending) {
          finishChallenger('timeup');
        } else if (state.active) {
          state.locked = false;
          syncLock();
          updateCoach();
          if (isChallenger()) updateChallengeHud();
        }
      }
    }
  }

  async function consumeAction(action, token) {
    if (!alive(token)) return;
    try {
      if (action.type === 'rotate') await applyRotation(action.dir, token);
      else if (action.type === 'pick') await applyPick(action.col, token);
      else if (action.type === 'drop') await applyDropWave(token);
    } finally {
      if (typeof action.done === 'function') action.done(true);
    }
  }

  function fitBoard() {
    if (gameScreen.hidden) return;
    const h = gameScreen.clientHeight;
    const w = gameScreen.clientWidth;
    const coachVisible = getComputedStyle(coach).display !== 'none';
    const hudVisible = isChallenger() && getComputedStyle(challengeHud).display !== 'none';
    const topH = topbar.offsetHeight;
    const coachH = coachVisible ? coach.offsetHeight : 0;
    const hudH = hudVisible ? challengeHud.offsetHeight : 0;
    const trayH = trayPanel.offsetHeight;
    const controlsH = controls.offsetHeight;
    const ms = getComputedStyle(gameMain);
    const padTop = Number.parseFloat(ms.paddingTop) || 0;
    const padBottom = Number.parseFloat(ms.paddingBottom) || 0;
    const gap = Number.parseFloat(ms.gap) || 6;
    const items = 3 + (coachVisible ? 1 : 0) + (hudVisible ? 1 : 0);
    const gapTotal = gap * (items - 1);
    const hangH = Number.parseFloat(getComputedStyle(boardZone).paddingTop) || 18;
    const extra = 8;
    const avail = h - topH - padTop - padBottom - coachH - hudH - trayH - controlsH - gapTotal - hangH - extra;
    const widthCap = w - (state.mode === 'tutorial' ? 28 : 16);
    const maxCap = state.mode === 'tutorial' ? 360 : 480;
    const next = Math.max(152, Math.floor(Math.min(avail, widthCap, maxCap)));
    if (next !== lastBoardSize) {
      lastBoardSize = next;
      gameScreen.style.setProperty('--board-size', `${next}px`);
    }
  }

  let fitRaf = 0;
  function scheduleFit() {
    cancelAnimationFrame(fitRaf);
    fitRaf = requestAnimationFrame(() => {
      fitBoard();
      requestAnimationFrame(fitBoard);
    });
  }

  function getTileRects() {
    const rects = new Map();
    for (const [id, node] of tileEls) {
      if (node.isConnected) rects.set(id, node.getBoundingClientRect());
    }
    return rects;
  }

  function animateFromRects(oldRects, duration) {
    if (!motionOK()) return;
    for (const [id, oldRect] of oldRects) {
      const node = tileEls.get(id);
      if (!node) continue;
      const now = node.getBoundingClientRect();
      const dx = oldRect.left - now.left;
      const dy = oldRect.top - now.top;
      const sx = oldRect.width / Math.max(1, now.width);
      const sy = oldRect.height / Math.max(1, now.height);
      if (Math.abs(dx) + Math.abs(dy) < 0.4) continue;
      node.animate([
        { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
        { transform: 'translate(0px, 2px) scale(1, 1)', offset: .82 },
        { transform: 'translate(0px, 0px) scale(1, 1)' },
      ], {
        duration: Math.max(180, duration + 30),
        easing: 'cubic-bezier(.2, .82, .3, 1.05)',
      });
    }
  }

  function unionRect(rects) {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const r of rects) {
      left = Math.min(left, r.left);
      top = Math.min(top, r.top);
      right = Math.max(right, r.right);
      bottom = Math.max(bottom, r.bottom);
    }
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  function toLocalPoint(clientX, clientY) {
    const ar = app.getBoundingClientRect();
    return { x: clientX - ar.left, y: clientY - ar.top };
  }

  function spawnBurst(clientX, clientY, type, count = 11) {
    if (!motionOK()) return;
    const p = toLocalPoint(clientX, clientY);
    const palette = ICONS[type].palette;
    const colors = [palette[0], palette[1], palette[2], '#fff8df'];
    for (let i = 0; i < count; i++) {
      const node = document.createElement('i');
      node.className = 'jelly-particle';
      const angle = (Math.PI * 2 * i) / count + rand(-0.35, 0.35);
      const dist = rand(22, 58);
      node.style.left = `${p.x + rand(-8, 8)}px`;
      node.style.top = `${p.y + rand(-6, 6)}px`;
      node.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
      node.style.setProperty('--dy', `${Math.sin(angle) * dist - 12}px`);
      node.style.setProperty('--size', `${rand(5, 11)}px`);
      node.style.setProperty('--c1', colors[i % colors.length]);
      node.style.setProperty('--c2', colors[(i + 2) % colors.length]);
      node.style.setProperty('--dur', `${Math.round(rand(500, 780))}ms`);
      node.style.setProperty('--delay', `${Math.round(rand(0, 50))}ms`);
      node.style.setProperty('--rot', `${Math.round(rand(-210, 210))}deg`);
      fxLayer.append(node);
      node.addEventListener('animationend', () => node.remove(), { once: true });
      setTimeout(() => node.remove(), 1300);
    }
  }

  function showFloatNote(clientX, clientY, text) {
    if (!motionOK()) return;
    const p = toLocalPoint(clientX, clientY);
    const span = document.createElement('span');
    span.className = 'float-note';
    span.textContent = text;
    span.style.left = `${p.x}px`;
    span.style.top = `${p.y}px`;
    fxLayer.append(span);
    span.addEventListener('animationend', () => span.remove(), { once: true });
    setTimeout(() => span.remove(), 1100);
  }

  function spawnConfetti(count = 48) {
    if (!motionOK()) return;
    const ar = app.getBoundingClientRect();
    const colors = ['#8ff3d8', '#fff2a8', '#ff9cb8', '#ffba6b', '#77d3ff', '#c8a5f7', '#fff7df'];
    for (let i = 0; i < count; i++) {
      const node = document.createElement('i');
      node.className = 'confetti';
      node.style.setProperty('--x', `${rand(4, 96)}%`);
      node.style.setProperty('--w', `${rand(7, 14)}px`);
      node.style.setProperty('--h', `${rand(9, 18)}px`);
      node.style.setProperty('--r', `${Math.round(rand(2, 8))}px`);
      node.style.setProperty('--c', colors[i % colors.length]);
      node.style.setProperty('--drift', `${rand(-80, 80) - (ar.left > 0 ? 0 : 0)}px`);
      node.style.setProperty('--rot', `${Math.round(rand(260, 880)) * (i % 2 ? 1 : -1)}deg`);
      node.style.setProperty('--dur', `${rand(2.2, 3.4)}s`);
      node.style.setProperty('--delay', `${rand(0, 0.45)}s`);
      fxLayer.append(node);
      node.addEventListener('animationend', () => node.remove(), { once: true });
      setTimeout(() => node.remove(), 4400);
    }
  }

  // Ice feedback for one rotation. Events arrive sorted top→bottom. Each
  // cracked tile gets a frosted sweep from its top edge to its bottom edge;
  // fully shattered shells additionally shed shards that fall downward.
  function playIceEffects(events) {
    if (!motionOK()) return;
    const ar = app.getBoundingClientRect();
    const cascade = events.length > 1 ? Math.min(32, 540 / (events.length - 1)) : 0;
    events.forEach((ev, index) => {
      const cell = cellEls[ev.r] && cellEls[ev.r][ev.c];
      if (!cell) return;
      const rect = cell.getBoundingClientRect();
      const baseDelay = Math.round(index * cascade);
      const holder = document.createElement('span');
      holder.className = `ice-burst ${ev.broke ? 'is-break' : 'is-crack'}`;
      holder.style.left = `${rect.left - ar.left}px`;
      holder.style.top = `${rect.top - ar.top}px`;
      holder.style.width = `${rect.width}px`;
      holder.style.height = `${rect.height}px`;
      const sweep = document.createElement('span');
      sweep.className = 'ice-sweep';
      sweep.style.setProperty('--delay', `${baseDelay}ms`);
      holder.append(sweep);
      const shardCount = ev.broke ? 8 : 3;
      for (let k = 0; k < shardCount; k++) {
        const shard = document.createElement('i');
        shard.className = 'ice-shard';
        shard.style.setProperty('--left', `${rand(8, 84)}%`);
        shard.style.setProperty('--top', `${rand(4, 46)}%`);
        shard.style.setProperty('--w', `${rand(4, ev.broke ? 8.5 : 5)}px`);
        shard.style.setProperty('--h', `${rand(5, ev.broke ? 12 : 7)}px`);
        shard.style.setProperty('--dx', `${rand(-18, 18)}px`);
        shard.style.setProperty('--dy', `${rand(ev.broke ? 26 : 12, ev.broke ? 56 : 24)}px`);
        shard.style.setProperty('--rot', `${Math.round(rand(-140, 140))}deg`);
        shard.style.setProperty('--delay', `${baseDelay + rand(10, 70)}ms`);
        holder.append(shard);
      }
      fxLayer.append(holder);
      setTimeout(() => holder.remove(), baseDelay + 1400);
      const tileNode = tileEls.get(ev.tile.id);
      const shell = tileNode && tileNode.querySelector('.ice-shell');
      if (shell && ev.tile.iceLeft > 0) {
        shell.animate([
          { transform: 'translateY(0) scale(1) rotate(0deg)', filter: 'brightness(1)' },
          { transform: 'translateY(-2px) scale(1.12) rotate(-3deg)', filter: 'brightness(1.34)', offset: .34 },
          { transform: 'translateY(0) scale(.96) rotate(1.5deg)', filter: 'brightness(1)', offset: .68 },
          { transform: 'translateY(0) scale(1) rotate(0deg)', filter: 'brightness(1)' },
        ], { duration: 360, delay: baseDelay, easing: 'ease-out' });
      }
    });
  }

  /* ------------------------------------------------------------------------
     Game rules on DOM state
     ------------------------------------------------------------------------ */
  function boardFromCols(cols, typeKeys) {
    const n = cols.length;
    const board = Array.from({ length: n }, () => new Array(n).fill(null));
    let id = 1;
    for (let c = 0; c < n; c++) {
      for (let k = 0; k < cols[c].length; k++) {
        board[n - 1 - k][c] = { id: id++, type: typeKeys[cols[c][k]] };
      }
    }
    return board;
  }

  function countTiles(board) {
    let count = 0;
    for (const row of board) for (const tile of row) if (tile) count++;
    return count;
  }

  function gravityColumn(board, c, n) {
    const stack = [];
    for (let r = n - 1; r >= 0; r--) if (board[r][c]) stack.push(board[r][c]);
    for (let r = n - 1; r >= 0; r--) board[r][c] = null;
    for (let k = 0; k < stack.length; k++) board[n - 1 - k][c] = stack[k];
  }

  function rotateBoardWithGravity(board, n, dir) {
    const q = Array.from({ length: n }, () => new Array(n).fill(null));
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const tile = board[r][c];
        if (!tile) continue;
        if (dir === 'cw') q[c][n - 1 - r] = tile;
        else q[n - 1 - c][r] = tile;
      }
    }
    const out = Array.from({ length: n }, () => new Array(n).fill(null));
    for (let c = 0; c < n; c++) {
      let write = n - 1;
      for (let r = n - 1; r >= 0; r--) {
        if (q[r][c]) out[write--][c] = q[r][c];
      }
    }
    return out;
  }

  function tilePositions(board) {
    const map = new Map();
    for (let r = 0; r < board.length; r++) {
      for (let c = 0; c < board[r].length; c++) {
        const tile = board[r][c];
        if (tile) map.set(tile.id, { r, c, tile });
      }
    }
    return map;
  }

  function prefixRotationDirs(log) {
    const dirs = [];
    if (!log) return dirs;
    for (let i = log.length - 1; i >= 0; i--) {
      const op = log[i];
      if (op.kind !== 'rot') break;
      dirs.push(op.dir);
    }
    return dirs;
  }

  // After a rotation and gravity settle, a tile has collided when it is
  // resting on another tile or on the bottom edge of the board. Count those
  // collisions during the verified opening rotations; only tiles with enough
  // collisions can host ice.
  function countRotationQualifications(cols, n, log, types) {
    const counts = new Map();
    const dirs = prefixRotationDirs(log);
    if (!dirs.length) return counts;
    let sim = boardFromCols(cols, types);
    for (const dir of dirs) {
      sim = rotateBoardWithGravity(sim, n, dir);
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          const tile = sim[r][c];
          if (!tile) continue;
          const hitEdge = r === n - 1;
          const hitTile = !hitEdge && Boolean(sim[r + 1][c]);
          if (hitEdge || hitTile) counts.set(tile.id, (counts.get(tile.id) || 0) + 1);
        }
      }
    }
    return counts;
  }

  function iceTargetCount(n) {
    return Math.round(n * n * 0.1);
  }

  function assignIceBlocks(board, n, seed, qualifications, total = iceTargetCount(n)) {
    const candidates = [];
    for (const row of board) {
      for (const tile of row) {
        if (!tile) continue;
        const qual = qualifications.get(tile.id) || 0;
        if (qual >= 1) candidates.push({ tile, qual });
      }
    }
    if (candidates.length < total) return false;
    const rng = makeRng((seed ^ 0x51CEB10C) >>> 0);
    const tiers = [1, 3, 5];
    while (tiers.length < total) tiers.push([1, 3, 5][Math.floor(rng() * 3)]);
    shuffleInPlace(tiers, rng);
    tiers.sort((a, b) => b - a);
    let pool = candidates.slice();
    for (const wanted of tiers) {
      let eligible = pool.filter((entry) => entry.qual >= wanted);
      if (!eligible.length) {
        // Extremely defensive: use the strongest tier this tile can still
        // complete within the verified opening rotation chain.
        let best = 0;
        for (const entry of pool) if (entry.qual > best) best = entry.qual;
        eligible = pool.filter((entry) => entry.qual === best);
      }
      if (!eligible.length) return false;
      const pick = eligible[Math.floor(rng() * eligible.length)];
      const tier = Math.min(wanted, pick.qual);
      pick.tile.iceMax = tier;
      pick.tile.iceLeft = tier;
      pool = pool.filter((entry) => entry !== pick);
    }
    return true;
  }

  /* ------------------------------------------------------------------------
     Overlay helpers
     ------------------------------------------------------------------------ */
  let rulesReturnFocus = null;
  function openRules() {
    Sound.playClick(0.55, 1.04);
    Sound.fx('ui');
    rulesReturnFocus = document.activeElement;
    rulesOverlay.hidden = false;
    requestAnimationFrame(() => rulesOverlay.classList.add('is-visible'));
    setTimeout(() => rulesClose.focus({ preventScroll: true }), 80);
  }
  function closeRules() {
    if (rulesOverlay.hidden) return;
    rulesOverlay.classList.remove('is-visible');
    rulesOverlay.hidden = true;
    if (rulesReturnFocus && typeof rulesReturnFocus.focus === 'function') rulesReturnFocus.focus({ preventScroll: true });
    rulesReturnFocus = null;
  }
  function closeResult() {
    resultOverlay.classList.remove('is-visible');
    resultOverlay.hidden = true;
    if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.overlay')) document.activeElement.blur();
  }

  function showResult(kind) {
    if (!state.active) return;
    const token = state.token;
    const win = kind === 'win';
    const challenger = state.mode === 'challenger';
    const reason = state.endReason;
    state.active = false;
    state.locked = true;
    state.ready = false;
    state.timeUpPending = false;
    resetActionQueue();
    state.result = kind;
    clearCoachHints();
    clearReachHint();
    hideToast();
    resultOverlay.dataset.kind = kind;
    resultOverlay.dataset.mode = challenger ? 'challenger' : 'classic';
    emblemMain.classList.remove('is-top-score');
    if (challenger) {
      const finalScore = Number(state.finalScore) || 0;
      const extra = state.lastScoreBest
        ? ' 刷新本机最高分！'
        : (state.lastScoreRecorded && state.lastScorePlace ? ` 本机排行榜第 ${state.lastScorePlace} 名。` : '');
      if (reason === 'clear') {
        emblemMain.textContent = String(CHALLENGER.topScore);
        emblemMain.classList.add('is-top-score');
        resultKicker.textContent = 'PERFECT CLEAR!';
        resultTitle.textContent = '完美清盘！';
        resultMsg.textContent = `在下一波空投前清空棋盘，直接拿下 ${CHALLENGER.topScore} 分顶分！${extra}`;
      } else if (reason === 'timeup') {
        emblemMain.textContent = '60s';
        resultKicker.textContent = 'TIME UP!';
        resultTitle.textContent = '60 秒到！';
        resultMsg.textContent = `坚持满 60 秒，本局得到 ${finalScore} 分。${extra}`;
      } else if (reason === 'full') {
        emblemMain.textContent = 'FULL';
        resultKicker.textContent = 'BOARD FULL!';
        resultTitle.textContent = '棋盘铺满啦';
        resultMsg.textContent = `空投把棋盘塞满了，本局得到 ${finalScore} 分。${extra}`;
      } else {
        emblemMain.textContent = `${trayCapacity()}/${trayCapacity()}`;
        resultKicker.textContent = 'POCKET FULL';
        resultTitle.textContent = '格子满出来啦';
        resultMsg.textContent = `候选格已经装满 ${trayCapacity()} 颗不同的果冻，本局得到 ${finalScore} 分。${extra}`;
      }
      statScore.textContent = String(finalScore);
      resultAgain.textContent = '再挑战一次';
      resultHome.textContent = '返回挑战者页';
    } else {
      emblemMain.textContent = win ? '✦' : '5/5';
      resultKicker.textContent = win ? 'JELLY CLEAR!' : 'POCKET FULL';
      resultTitle.textContent = win ? '清空啦！' : '格子满出来啦';
      resultMsg.textContent = win
        ? '整面果冻墙都被你收好啦，清得真干净！'
        : (state.boardCount === 0
          ? '棋盘已经空啦，但候选格里还剩着果冻。再随机来一把吧。'
          : '候选格已经装满 5 颗不同的果冻。先清掉能配对的，或者重新洗一把～');
      statScore.textContent = '0';
      resultAgain.textContent = win ? '再随机来一把' : '重新来一把';
      resultHome.textContent = '换个难度';
    }
    statMoves.textContent = String(state.moves);
    statPairs.textContent = String(state.pairs);
    $$('.tile.can-pick', boardGrid).forEach((node) => {
      node.classList.remove('can-pick');
      node.removeAttribute('tabindex');
      node.removeAttribute('role');
      node.removeAttribute('aria-label');
      node.removeAttribute('aria-disabled');
      node.setAttribute('aria-hidden', 'true');
      delete node.dataset.col;
    });
    syncLock();
    Sound.fx(challenger && reason === 'timeup' ? 'win' : (win ? 'win' : 'lose'));
    resultOverlay.hidden = false;
    requestAnimationFrame(() => resultOverlay.classList.add('is-visible'));
    if (win) setTimeout(() => { if (state.token === token) spawnConfetti(54); }, 150);
    setTimeout(() => {
      if (state.token === token && !resultOverlay.hidden) resultAgain.focus({ preventScroll: true });
    }, 280);
  }

  /* ------------------------------------------------------------------------
     Starting, leaving, rotating, picking
     ------------------------------------------------------------------------ */
  function startGame(mode, options = {}) {
    const baseCfg = LEVELS[mode] || LEVELS.tutorial;
    const seed = (options.seed ?? randomSeed()) >>> 0;
    const cfg = resolveLevelConfig(baseCfg.key, seed);
    stopChallengerClock();
    state.token++;
    resetActionQueue();
    const token = state.token;
    state.active = true;
    state.locked = true;
    state.ready = false;
    state.timeUpPending = false;
    state.result = null;
    state.endReason = null;
    state.mode = cfg.key;
    state.cfg = cfg;
    state.n = cfg.n;
    state.typeKeys = cfg.types.slice();
    state.dropTypes = (cfg.dropTypes || cfg.types).slice();
    state.moves = 0;
    state.pairs = 0;
    state.rotations = 0;
    state.score = 0;
    state.finalScore = 0;
    state.dropWaves = 0;
    state.dropRng = makeRng((seed ^ 0xD20F5A11) >>> 0);
    state.roundStartedAt = 0;
    state.roundEndsAt = 0;
    state.nextDropAt = 0;
    state.clockPausedAt = 0;
    state.lastScorePlace = null;
    state.lastScoreRecorded = false;
    state.lastScoreBest = false;
    state.seed = seed;
    state.tray = [];
    Sound.startBgm();
    Sound.playClick(0.74, 1.02);
    closeResult();
    closeRules();
    hideToast();
    clearCoachHints();
    clearReachHint();
    boardRotor.classList.remove('is-spinning', 'is-cw', 'is-ccw');
    boardRotor.style.transition = '';
    boardRotor.style.transform = '';
    boardShell.getAnimations().forEach((animation) => animation.cancel());
    fxLayer.replaceChildren();
    menuScreen.hidden = true;
    challengerScreen.hidden = true;
    gameScreen.hidden = false;
    gameScreen.dataset.mode = cfg.key;
    ensureTraySlots(cfg.trayCap || 5);
    levelName.textContent = cfg.label;
    levelMeta.textContent = `${cfg.n}×${cfg.n}`;
    trayPanel.setAttribute('aria-label', `候选格，共${cfg.trayCap || 5}格`);
    homeBtn.setAttribute('aria-label', cfg.key === 'challenger' ? '返回挑战者页' : '返回选择关卡');
    homeBtn.title = cfg.key === 'challenger' ? '返回挑战者页' : '返回选择关卡';
    coachText.textContent = '点一下最下面一排的果冻，把它摘下来。';
    boardGrid.classList.remove('is-locked');
    const buildLog = cfg.ice ? [] : null;
    const cols = generateCols(cfg, state.seed, buildLog);
    if (!cols) {
      // The reverse generator succeeds for every normal seed; this keeps the
      // game usable even if an exotic PRNG fails unexpectedly.
      console.error('Jelly Hop: board generation failed', state.seed);
      state.active = false;
      goHome();
      return;
    }
    state.board = boardFromCols(cols, state.typeKeys);
    state.boardCount = countTiles(state.board);
    state.total = state.boardCount;
    state.nextTileId = state.total + 1;
    state.iceTotal = 0;
    state.iceRemaining = 0;
    if (cfg.ice) {
      const qualifications = countRotationQualifications(cols, cfg.n, buildLog, cfg.types);
      const assigned = assignIceBlocks(state.board, cfg.n, state.seed, qualifications, cfg.iceCount);
      if (!assigned) console.error('Jelly Hop: ice assignment failed', state.seed);
      for (const row of state.board) {
        for (const tile of row) {
          if (tile && tile.iceLeft > 0) {
            state.iceTotal++;
            state.iceRemaining++;
          }
        }
      }
    }
    buildBoardGrid(state.n);
    renderBoard();
    renderTray();
    updateRemaining();
    updateChallengeHud();
    syncLock();
    lastBoardSize = 0;
    fitBoard();
    requestAnimationFrame(() => { if (token === state.token) fitBoard(); });
    const introMs = playIntroAnimation();
    const introWait = introMs > 0 ? introMs + 30 : 30;
    setTimeout(() => {
      if (token !== state.token) return;
      state.ready = true;
      state.locked = false;
      syncLock();
      updateCoach();
      if (isChallenger()) startChallengerClock(token);
      // Actions pressed during the intro were queued; consume them now that
      // the board has settled.
      if (actionQueue.length) void pumpActionQueue();
    }, introWait);
  }

  function playIntroAnimation() {
    if (!motionOK()) return 0;
    let maxDelay = 0;
    for (let r = 0; r < state.n; r++) {
      for (let c = 0; c < state.n; c++) {
        const tile = state.board[r][c];
        if (!tile) continue;
        const node = tileEls.get(tile.id);
        if (!node) continue;
        const delay = Math.min(250, (state.n - 1 - r) * 12 + c * 5 + 12);
        maxDelay = Math.max(maxDelay, delay);
        node.animate([
          { opacity: 0, transform: 'translate3d(0, -18px, 0) scale(.55) rotate(-10deg)' },
          { opacity: 1, transform: 'translate3d(0, 2px, 0) scale(1.055) rotate(2deg)', offset: .72 },
          { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1) rotate(0deg)' },
        ], {
          duration: 410,
          delay,
          easing: 'cubic-bezier(.2, .9, .3, 1)',
          fill: 'backwards',
        });
      }
    }
    return maxDelay + 410;
  }

  function teardownGame() {
    stopChallengerClock();
    state.token++;
    resetActionQueue();
    state.active = false;
    state.locked = true;
    state.ready = false;
    state.timeUpPending = false;
    state.roundStartedAt = 0;
    state.roundEndsAt = 0;
    state.clockPausedAt = 0;
    clearCoachHints();
    clearReachHint();
    hideToast();
    closeRules();
    closeResult();
    boardRotor.classList.remove('is-spinning', 'is-cw', 'is-ccw');
    boardRotor.style.transition = '';
    boardRotor.style.transform = '';
    fxLayer.replaceChildren();
    gameScreen.hidden = true;
    lastBoardSize = 0;
  }

  function goHome() {
    teardownGame();
    challengerScreen.hidden = true;
    menuScreen.hidden = false;
    menuScreen.scrollTop = 0;
    Sound.fx('ui');
  }

  function goChallengerScreen() {
    teardownGame();
    menuScreen.hidden = true;
    gameScreen.hidden = true;
    challengerScreen.hidden = false;
    renderChallengerRanking();
    challengerScreen.scrollTop = 0;
    Sound.fx('ui');
  }

  // Producer: a rotation press always joins the queue immediately, even while
  // the previous action is still animating. The consumer rotates the board
  // once every tile has settled.
  function rotateBoard(dir) {
    if (!state.active) return;
    enqueueAction({ type: 'rotate', dir: dir === 'ccw' ? 'ccw' : 'cw' });
  }

  async function applyRotation(dir, token) {
    if (!alive(token)) return;
    if (state.boardCount === 0) return;
    if (isChallenger() && rotationsLeft() <= 0) {
      showToast('旋转次数用尽啦 · 只能靠摘取继续');
      Sound.fx('deny');
      return;
    }
    clearCoachHints();
    clearReachHint();
    Sound.playClick(0.76, 1.05);
    Sound.fx('rotate');
    if (motionOK()) {
      boardRotor.classList.remove('is-spinning', 'is-cw', 'is-ccw');
      void boardRotor.offsetWidth;
      boardRotor.style.setProperty('--spin-dur', `${T.spin}ms`);
      boardRotor.classList.add('is-spinning', dir === 'cw' ? 'is-cw' : 'is-ccw');
      await wait(T.spin);
      if (!alive(token)) return;
    } else {
      await wait(1);
      if (!alive(token)) return;
    }
    const oldRects = getTileRects();
    boardRotor.classList.remove('is-spinning', 'is-cw', 'is-ccw');
    state.board = rotateBoardWithGravity(state.board, state.n, dir);
    state.rotations++;
    updateChallengeHud();
    const iceEvents = [];
    if (state.cfg.ice) {
      const afterPositions = tilePositions(state.board);
      for (const [id, now] of afterPositions) {
        const tile = now.tile;
        if (!tile.iceLeft) continue;
        const hitEdge = now.r === state.n - 1;
        const hitTile = !hitEdge && Boolean(state.board[now.r + 1][now.c]);
        if (!hitEdge && !hitTile) continue;
        tile.iceLeft -= 1;
        const broke = tile.iceLeft <= 0;
        if (broke) state.iceRemaining = Math.max(0, state.iceRemaining - 1);
        iceEvents.push({ r: now.r, c: now.c, tile, broke });
      }
      iceEvents.sort((a, b) => a.r - b.r || a.c - b.c);
    }
    renderBoard();
    animateFromRects(oldRects, T.drop);
    if (iceEvents.length) {
      if (motionOK()) playIceEffects(iceEvents);
      Sound.fx('ice');
      const brokenCount = iceEvents.filter((ev) => ev.broke).length;
      if (brokenCount) Sound.fx('iceBreak');
      srStatus.textContent = '';
      void srStatus.offsetWidth;
      srStatus.textContent = brokenCount
        ? `碎冰！${iceEvents.length} 块冰层裂开，其中 ${brokenCount} 块完全碎裂。`
        : `碎冰！${iceEvents.length} 块冰层裂开一层。`;
    }
    if (motionOK()) {
      boardShell.animate([
        { transform: 'scale(1, 1)' },
        { transform: 'scale(1.022, .978)', offset: .35 },
        { transform: 'scale(.99, 1.012)', offset: .68 },
        { transform: 'scale(1, 1)' },
      ], { duration: 360, easing: 'ease-out' });
    }
    await wait(dur(T.drop) + (motionOK() ? 35 : 2));
    if (!alive(token)) return;
    updateCoach();
    updateChallengeHud();
  }

  function pickRandomDropColumns(count, rng) {
    const heights = [];
    for (let c = 0; c < state.n; c++) {
      let h = 0;
      for (let r = 0; r < state.n; r++) if (state.board[r][c]) h++;
      heights.push(h);
    }
    const sim = heights.slice();
    const cols = [];
    for (let i = 0; i < count; i++) {
      const available = [];
      for (let c = 0; c < state.n; c++) if (sim[c] < state.n) available.push(c);
      if (!available.length) break;
      // Every column that still has room is an equally likely landing spot.
      // This deliberately abandons the old "shortest column" bias.
      const c = available[Math.floor(rng() * available.length)];
      cols.push(c);
      sim[c]++;
    }
    return cols;
  }

  // Public/debug entry: enqueue one cold-snap wave and resolve once the
  // consumer has actually dropped it. Scheduled waves go straight through
  // enqueueAction({ type: 'drop' }) from challengerFrame.
  function dropChallengerWave() {
    if (!state.active || !isChallenger() || !state.roundStartedAt) return Promise.resolve(false);
    return new Promise((resolve) => {
      if (!enqueueAction({ type: 'drop', done: resolve })) resolve(false);
    });
  }

  async function applyDropWave(token) {
    if (!alive(token) || !isChallenger() || !state.roundStartedAt) return;
    clearCoachHints();
    clearReachHint();
    const free = state.n * state.n - state.boardCount;
    if (free <= 0) {
      finishChallenger('full');
      return;
    }
    const rng = state.dropRng || Math.random;
    const count = Math.min(state.cfg.dropSize, free);
    const cols = pickRandomDropColumns(count, rng);
    if (!cols.length) {
      finishChallenger('full');
      return;
    }
    const oldRects = getTileRects();
    const added = [];
    for (const c of cols) {
      let row = state.n - 1;
      while (row >= 0 && state.board[row][c]) row--;
      if (row < 0) continue;
      // Each incoming jelly independently rolls its own type from the full
      // 18-icon pool. They are no longer forced to be an identical pair.
      const type = state.dropTypes[Math.floor(rng() * state.dropTypes.length)];
      const tile = { id: state.nextTileId++, type, iceLeft: 0 };
      state.board[row][c] = tile;
      state.boardCount++;
      added.push(tile);
    }
    state.dropWaves++;
    renderBoard();
    animateFromRects(oldRects, T.drop);
    if (motionOK()) {
      added.forEach((tile, index) => {
        const node = tileEls.get(tile.id);
        if (!node) return;
        node.animate([
          { transform: 'translateY(-150%) scale(.72) rotate(-8deg)', opacity: 0 },
          { transform: 'translateY(3%) scale(1.07) rotate(2deg)', opacity: 1, offset: .82 },
          { transform: 'translateY(0) scale(1) rotate(0deg)', opacity: 1 },
        ], {
          duration: T.fly + 120,
          delay: index * 55,
          easing: 'cubic-bezier(.2, .82, .3, 1.05)',
          fill: 'backwards',
        });
      });
    }
    updateRemaining();
    updateChallengeHud();
    Sound.fx('drop');
    const labelCounts = new Map();
    for (const tile of added) {
      const label = ICONS[tile.type].label;
      labelCounts.set(label, (labelCounts.get(label) || 0) + 1);
    }
    const summary = Array.from(labelCounts, ([label, n]) => n > 1 ? `${label} ×${n}` : label).join('、');
    showToast(`寒潮空投 · ${summary}`);
    srStatus.textContent = '';
    void srStatus.offsetWidth;
    srStatus.textContent = `寒潮空投！${summary}，${added.length} 颗落到棋盘顶部。`;
    await wait(dur(T.drop) + (motionOK() ? 35 : 2));
    if (!alive(token)) return;
    if (state.boardCount >= state.n * state.n) {
      finishChallenger('full');
      return;
    }
    updateCoach();
    updateChallengeHud();
  }

  function finishChallenger(reason) {
    if (!state.active || !isChallenger()) return;
    stopChallengerClock();
    state.clockPausedAt = 0;
    state.locked = true;
    if (reason === 'clear') state.score = CHALLENGER.topScore;
    state.finalScore = state.score;
    state.endReason = reason;
    const result = recordChallengerScore(reason);
    state.lastScoreRecorded = result.recorded;
    state.lastScorePlace = result.place;
    state.lastScoreBest = result.isBest;
    updateChallengeHud();
    syncLock();
    showResult(reason === 'clear' ? 'win' : (reason === 'timeup' ? 'score' : 'lose'));
  }

  // Producer: a tap becomes a "pick the bottom tile of column c" intent in the
  // queue. It is validated and applied by the consumer in FIFO order.
  function pickTile(col) {
    if (!state.active) return;
    enqueueAction({ type: 'pick', col });
  }

  async function applyPick(col, token) {
    if (!alive(token)) return;
    const tile = state.board[state.n - 1][col];
    if (!tile) return;
    const sourceNode = tileEls.get(tile.id);
    if (!sourceNode) return;
    if (tile.iceLeft > 0) {
      denyFrozenTile(cellEls[state.n - 1][col], tile);
      return;
    }
    clearCoachHints();
    clearReachHint();
    const oldRects = getTileRects();
    const startRect = sourceNode.getBoundingClientRect();
    const targetIndex = state.tray.length;
    const targetSlot = traySlots[targetIndex];
    const targetContent = $('.tray-content', targetSlot) || targetSlot;
    const targetRect = targetContent.getBoundingClientRect();
    const targetCenterX = targetRect.left + targetRect.width / 2;
    const targetCenterY = targetRect.top + targetRect.height / 2;
    const startCenterX = startRect.left + startRect.width / 2;
    const startCenterY = startRect.top + startRect.height / 2;
    const dx = targetCenterX - startCenterX;
    const dy = targetCenterY - startCenterY;

    Sound.playClick(0.64, 1.02);
    sourceNode.classList.add('is-picking');

    const fly = createTileEl({ id: 'fly', type: tile.type });
    fly.removeAttribute('data-id');
    fly.removeAttribute('role');
    fly.setAttribute('aria-hidden', 'true');
    fly.classList.add('fly-tile');
    fly.style.left = `${startRect.left}px`;
    fly.style.top = `${startRect.top}px`;
    fly.style.width = `${startRect.width}px`;
    fly.style.height = `${startRect.height}px`;
    // A percentage padding would resolve against the fixed-position containing
    // block (the whole viewport), inflating the flying clone. Copy the source
    // tile's resolved padding instead so it keeps its jelly proportions.
    fly.style.padding = getComputedStyle(sourceNode).paddingTop;
    fxLayer.append(fly);

    if (motionOK()) {
      const sc = Math.max(0.55, Math.min(1.85, (targetRect.width * 0.82) / Math.max(1, startRect.width)));
      const arc = Math.min(42, Math.max(16, Math.abs(dx) * 0.13 + 12));
      const tilt = dx > 0 ? 10 : -10;
      const flight = fly.animate([
        { transform: 'translate(0px, 0px) scale(1) rotate(0deg)' },
        { transform: `translate(${dx * 0.55}px, ${dy * 0.45 - arc}px) scale(${1 + (sc - 1) * 0.5}) rotate(${tilt}deg)`, offset: .55 },
        { transform: `translate(${dx}px, ${dy}px) scale(${sc}) rotate(0deg)` },
      ], { duration: T.fly, easing: 'cubic-bezier(.25, .82, .32, 1)' });
      try { await flight.finished; } catch { /* canceled by leaving the screen */ }
    } else {
      await wait(1);
    }
    if (!alive(token)) { fly.remove(); return; }
    fly.remove();

    // The new tile leaves the board and enters the tray before comparison.
    state.board[state.n - 1][col] = null;
    gravityColumn(state.board, col, state.n);
    state.boardCount--;
    state.moves++;
    const preTray = [...state.tray, tile];
    const matchIndex = state.tray.findIndex((item) => item.type === tile.type);
    state.tray = preTray;
    renderBoard();
    animateFromRects(oldRects, T.drop);
    renderTray(preTray.length - 1);
    updateRemaining();

    if (matchIndex >= 0) {
      await wait(dur(T.pairWait));
      if (!alive(token)) return;
      const pairNodes = [
        traySlots[matchIndex].querySelector('.tray-tile'),
        traySlots[preTray.length - 1].querySelector('.tray-tile'),
      ].filter(Boolean);
      const pairRects = pairNodes.map((node) => node.getBoundingClientRect());
      Sound.fx('match');
      if (motionOK() && pairNodes.length) {
        const animations = pairNodes.map((node) => node.animate([
          { transform: 'scale(1) rotate(0deg)', opacity: 1 },
          { transform: 'scale(1.13) rotate(-5deg)', opacity: 1, offset: .3 },
          { transform: 'scale(1.08) rotate(5deg)', opacity: 1, offset: .62 },
          { transform: 'scale(.82) rotate(0deg)', opacity: 1, offset: .82 },
          { transform: 'scale(.16) rotate(-12deg)', opacity: 0 },
        ], { duration: T.pop, easing: 'ease-in', fill: 'forwards' }));
        await Promise.all(animations.map((animation) => animation.finished.catch(() => {})));
      } else {
        await wait(1);
      }
      if (!alive(token)) return;
      const burst = pairRects.length ? unionRect(pairRects) : targetRect;
      const bx = burst.left + burst.width / 2;
      const by = burst.top + burst.height / 2;
      spawnBurst(bx, by, tile.type, 12);
      showFloatNote(bx, by - 18, isChallenger() ? `配对 +${CHALLENGER.pairScore}` : '配对 +1');
      state.tray = preTray.filter((_, i) => i !== matchIndex && i !== preTray.length - 1);
      state.pairs++;
      if (isChallenger()) state.score += CHALLENGER.pairScore;
      renderTray();
      updateRemaining();
      if (state.mode === 'challenge') showToast('配对成功 · 收好两颗果冻');
    } else {
      await wait(dur(T.settle));
      if (!alive(token)) return;
    }
    updateCoach();

    if (isChallenger()) {
      updateChallengeHud();
      if (state.boardCount === 0 && state.tray.length === 0) {
        await wait(dur(T.resultDelay));
        if (!alive(token)) return;
        finishChallenger('clear');
        return;
      }
      if (state.tray.length >= trayCapacity()) {
        await wait(dur(T.resultDelay));
        if (!alive(token)) return;
        finishChallenger('tray');
        return;
      }
      // A half-empty tray with an empty board is not a loss here: the next
      // timed drop can still complete the pair, so simply keep playing.
      updateCoach();
      updateChallengeHud();
      return;
    }

    const lost = state.tray.length >= trayCapacity() || (state.boardCount === 0 && state.tray.length > 0);
    const won = state.boardCount === 0 && state.tray.length === 0;
    if (won || lost) {
      await wait(dur(T.resultDelay));
      if (!alive(token)) return;
      showResult(won ? 'win' : 'lose');
      return;
    }
    updateCoach();
  }

  /* ------------------------------------------------------------------------
     Events
     ------------------------------------------------------------------------ */
  function bindEvents() {
    $$('.js-sound-btn').forEach((btn) => {
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        Sound.toggle();
        Sound.playClick(0.5, 1.04);
        Sound.fx('ui');
      });
    });
    $$('.mode-card', menuScreen).forEach((card) => {
      card.addEventListener('click', () => {
        Sound.startBgm();
        if (card.dataset.mode === 'challenger') goChallengerScreen();
        else startGame(card.dataset.mode);
      });
    });
    challengerBack.addEventListener('click', () => {
      Sound.playClick(0.6, 1.03);
      goHome();
    });
    challengerStart.addEventListener('click', () => {
      Sound.startBgm();
      startGame('challenger');
    });
    openRulesBtn.addEventListener('click', openRules);
    rulesClose.addEventListener('click', closeRules);
    rulesOk.addEventListener('click', closeRules);
    rulesOverlay.addEventListener('click', (event) => { if (event.target === rulesOverlay) closeRules(); });
    homeBtn.addEventListener('click', () => {
      Sound.playClick(0.6, 1.03);
      if (state.mode === 'challenger') goChallengerScreen();
      else goHome();
    });
    restartBtn.addEventListener('click', () => {
      if (gameScreen.hidden) return;
      restartBtn.classList.remove('is-spinning');
      void restartBtn.offsetWidth;
      restartBtn.classList.add('is-spinning');
      Sound.playClick(0.7, 0.98);
      startGame(state.mode);
    });
    rotBtns.forEach((btn) => {
      btn.addEventListener('click', () => { rotateBoard(btn.dataset.dir); });
    });
    boardGrid.addEventListener('click', (event) => {
      if (!state.active) return;
      const node = event.target.closest ? event.target.closest('.tile.can-pick') : null;
      if (node) {
        pickTile(Number(node.dataset.col));
        return;
      }
      // Non-bottom tiles intentionally have pointer-events:none, so the tap
      // lands on their cell. Catch it here and explain why it cannot be picked.
      const cell = event.target.closest ? event.target.closest('.cell') : null;
      if (!cell) return;
      const r = Number(cell.dataset.r);
      const c = Number(cell.dataset.c);
      const tile = state.board[r] && state.board[r][c];
      if (!tile) return;
      if (tile.iceLeft > 0) denyFrozenTile(cell, tile);
      else if (r !== state.n - 1) denyNonBottomTile(cell);
    });
    boardGrid.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const node = event.target.closest ? event.target.closest('.tile.can-pick') : null;
      if (!node) return;
      event.preventDefault();
      pickTile(Number(node.dataset.col));
    });
    resultAgain.addEventListener('click', () => {
      Sound.playClick(0.76, 1.02);
      startGame(state.mode);
    });
    resultHome.addEventListener('click', () => {
      Sound.playClick(0.6, 1.03);
      if (state.mode === 'challenger') goChallengerScreen();
      else goHome();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !rulesOverlay.hidden) {
        closeRules();
        return;
      }
      if (gameScreen.hidden || !state.active || !rulesOverlay.hidden || !resultOverlay.hidden) return;
      if (event.repeat) return;
      const k = event.key.toLowerCase();
      if (k === 'q' || k === 'a') rotateBoard('ccw');
      else if (k === 'e' || k === 'd') rotateBoard('cw');
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        pauseChallengerClock();
      } else {
        resumeChallengerClock();
        Sound.resumeIfWanted();
      }
    });
    window.addEventListener('resize', scheduleFit);
    window.addEventListener('orientationchange', () => setTimeout(scheduleFit, 180));
    if (window.visualViewport) window.visualViewport.addEventListener('resize', scheduleFit);
    // Makes CSS :active reliable on older mobile Safari without blocking scroll.
    document.addEventListener('touchstart', () => {}, { passive: true });
  }

  function init() {
    hydrateStaticArt();
    Sound.init();
    bindEvents();
    const initial = LEVELS.challenge;
    state.cfg = initial;
    state.n = initial.n;
    state.mode = initial.key;
    state.active = false;
    state.locked = true;
    state.ready = false;
    state.queued = 0;
    state.timeUpPending = false;
    menuScreen.hidden = false;
    challengerScreen.hidden = true;
    gameScreen.hidden = true;
    renderChallengerRanking();
    scheduleBgmBackgroundLoad();
  }

  function scheduleBgmBackgroundLoad() {
    const kick = () => {
      const run = () => Sound.preloadBgm();
      if ('requestIdleCallback' in window) {
        window.requestIdleCallback(run, { timeout: 1200 });
      } else {
        setTimeout(run, 180);
      }
    };
    const afterPaint = () => {
      if (document.readyState === 'complete') kick();
      else window.addEventListener('load', kick, { once: true });
    };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => window.requestAnimationFrame(afterPaint));
    } else {
      setTimeout(afterPaint, 0);
    }
  }

  window.__JELLY_DEBUG__ = {
    LEVELS,
    CHALLENGER,
    getState: () => state,
    getQueue: () => actionQueue.map(({ type, col, dir }) => ({ type, col, dir })),
    maxQueuedActions: MAX_QUEUED_ACTIONS,
    generateCols: (mode, seed, log = null) => generateCols(resolveLevelConfig(mode, seed >>> 0), seed >>> 0, log),
    resolveLevelConfig,
    verifyLog: (cols, n, log, trayLimit = 5) => verifyLog(cols, n, log, trayLimit),
    forwardRotateTypes,
    inverseRotate,
    generateRotationRich,
    makeRng,
    resolveAddedTile,
    rotateBoardWithGravity,
    boardFromCols,
    countTiles,
    tilePositions,
    countRotationQualifications,
    assignIceBlocks,
    iceTargetCount,
    readChallengerScores,
    finishChallenger,
    dropChallengerWave,
    pauseChallengerClock,
    resumeChallengerClock,
    renderBoard,
    renderTray,
    updateRemaining,
    scoreKey: SCORES_KEY,
    sound: () => Sound.snapshot(),
    startWithSeed: (mode, seed) => startGame(mode, { seed }),
  };

  init();
})();
