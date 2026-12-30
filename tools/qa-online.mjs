import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { launchBrowser, sleep } from './cdp.mjs';

const root = resolve(import.meta.dirname, '..');
const BGM_DELAY_MS = 3200;
const mimetypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
};
const requests = [];
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/favicon.ico') { res.writeHead(204); res.end(); return; }
  const file = resolve(root, `.${pathname}`);
  if (!file.startsWith(root + sep)) { res.writeHead(403); res.end(); return; }
  const entry = { pathname, start: performance.now() };
  requests.push(entry);
  try {
    const data = await readFile(file);
    if (pathname === '/assets/audio/bgm.m4a') await sleep(BGM_DELAY_MS);
    res.writeHead(200, {
      'Content-Type': mimetypes[extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': 'no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
    entry.end = performance.now();
    entry.bytes = data.length;
  } catch {
    res.writeHead(404);
    res.end('not found');
    entry.end = performance.now();
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const baseUrl = `http://127.0.0.1:${server.address().port}/`;

let failures = 0;
const check = (cond, msg, extra = '') => {
  if (!cond) { failures++; console.log('  ✗', msg, extra); } else console.log('  ✓', msg);
};
const browser = await launchBrowser();
const page = browser.page;

try {
  const html = await readFile(resolve(root, 'index.html'), 'utf8');
  check(html.length < 700 * 1024, 'online entry HTML is lightweight', `${(html.length / 1024).toFixed(0)} KB`);
  check(!html.includes('data:audio/mp4;base64'), 'the BGM payload is not embedded in the initial HTML');
  check(html.includes('"bgm":"assets/audio/bgm.m4a"'), 'the initial HTML references assets/audio/bgm.m4a for later loading');

  await page.setViewport(390, 844, { mobile: true, deviceScaleFactor: 1 });
  await page.navigate(baseUrl);
  const nav = await page.evaluate(`(() => { const n=performance.getEntriesByType('navigation')[0]; return {dcl:n.domContentLoadedEventEnd,load:n.loadEventEnd,now:performance.now()}; })()`);
  check(nav.load < BGM_DELAY_MS, 'page load event fires while the delayed BGM is still downloading', JSON.stringify(nav));

  await page.waitFor(`window.__JELLY_DEBUG__ && window.__JELLY_DEBUG__.sound().bgmStatus === 'loading'`, 4000, 25);
  const loading = await page.evaluate(`(() => {
    const s=window.__JELLY_DEBUG__.sound();
    const imgs=[...document.querySelectorAll('#menuScreen img')];
    const meter=document.querySelector('#menuScreen .sound-meter');
    return {sound:s, cards:document.querySelectorAll('.mode-card').length, images:imgs.length,
      imagesReady:imgs.filter(i=>i.complete&&i.naturalWidth>0).length,
      loadingClass:document.body.classList.contains('bgm-loading'),
      meterDisplay:meter?getComputedStyle(meter).display:null,
      bgmNote:document.querySelector('#menuScreen .js-sound-btn').getAttribute('aria-busy')};
  })()`);
  check(loading.sound.bgmStatus === 'loading' && loading.sound.bgmProgress < 1 && loading.sound.bgmPaused === true && loading.sound.bgmCurrentTime === 0, 'BGM download is in progress in the background and has not started playback yet', JSON.stringify(loading.sound));
  check(loading.cards === 3 && loading.images > 10 && loading.imagesReady === loading.images, 'menu and all inline images are ready before the BGM completes', JSON.stringify({cards:loading.cards,images:loading.images,imagesReady:loading.imagesReady}));
  check(loading.loadingClass && loading.meterDisplay !== 'none' && loading.bgmNote === 'true', 'the sound button shows a small background-download meter');

  // The game must be fully usable while BGM is still downloading.
  await page.evaluate(`document.querySelector('.mode-card.tutorial').click()`);
  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.getState(); return s.active && !s.locked; })()`, 5000, 20);
  await page.evaluate(`document.querySelector('#boardGrid .tile.can-pick').click()`);
  await page.waitFor(`window.__JELLY_DEBUG__.getState().moves === 1 && !window.__JELLY_DEBUG__.getState().locked`, 5000, 20);
  const during = await page.evaluate(`(() => { const D=window.__JELLY_DEBUG__, s=D.getState(), snd=D.sound(); return {mode:s.mode,n:s.n,boardCount:s.boardCount,moves:s.moves,bgmStatus:snd.bgmStatus,bgmPaused:snd.bgmPaused,bgmWanted:snd.bgmWanted}; })()`);
  check(during.mode === 'tutorial' && during.n === 6 && during.boardCount === 25 && during.moves === 1, 'the tutorial loads and accepts a real pick before the BGM is ready', JSON.stringify(during));
  check(during.bgmStatus === 'loading' && during.bgmPaused === true && during.bgmWanted === true, 'queued BGM stays silent until its download finishes', JSON.stringify(during));

  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.sound(); return s.bgmStatus === 'ready'; })()`, 9000, 30);
  await page.waitFor(`(() => { const s=window.__JELLY_DEBUG__.sound(); return !s.bgmPaused && s.bgmCurrentTime > 0.05; })()`, 5000, 30);
  await sleep(300);
  const ready = await page.evaluate(`(() => { const s=window.__JELLY_DEBUG__.sound(); return {snd:s, loadingClass:document.body.classList.contains('bgm-loading'), meter:getComputedStyle(document.querySelector('#gameScreen .sound-meter')).display}; })()`);
  check(ready.snd.bgmStatus === 'ready' && ready.snd.bgmProgress === 1 && ready.snd.bgmWanted === true && !ready.snd.bgmPaused && ready.snd.bgmCurrentTime > 0.1, 'BGM starts automatically only after background download is complete', JSON.stringify(ready.snd));
  check(!ready.loadingClass && ready.meter === 'none', 'the sound-button download meter disappears when BGM is ready');

  const indexReq = requests.find(r => r.pathname === '/index.html');
  const bgmReqs = requests.filter(r => r.pathname === '/assets/audio/bgm.m4a');
  const otherRequests = requests.filter(r => !['/index.html', '/assets/audio/bgm.m4a'].includes(r.pathname));
  check(Boolean(indexReq && indexReq.end), 'the initial HTML was served');
  check(bgmReqs.length === 1 && bgmReqs[0].start > indexReq.end, 'the BGM request starts only after the HTML/UI has been delivered', JSON.stringify({htmlEnd:indexReq?.end,bgmStart:bgmReqs[0]?.start}));
  check(bgmReqs[0]?.bytes === 1815599, 'the full original BGM file was fetched in the background', String(bgmReqs[0]?.bytes));
  check(otherRequests.length === 0, 'no extra image requests are needed: every icon is already inline in the initial HTML', JSON.stringify(otherRequests.map(r => r.pathname)));
  check(page.exceptions.length === 0, 'no uncaught page exceptions', page.exceptions.join(' | '));
  console.log('  · navigation timing:', JSON.stringify(nav), 'BGM delay simulated:', BGM_DELAY_MS, 'ms');
} finally {
  await browser.close();
  await new Promise((resolveClose) => server.close(resolveClose));
}
if (failures || page.exceptions.length) { console.error('ONLINE LOAD FAILURES:', failures); process.exitCode = 1; } else console.log('ONLINE LOAD OK');
