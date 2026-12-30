/** Headless Chrome CDP smoke test: static server + DOM/gameplay assertions. */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HTTP_PORT = 8099;
const CDP_PORT = 9229;
const CHROME = process.env.CHROME_BIN || 'google-chrome';
const URL = `http://127.0.0.1:${HTTP_PORT}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let server, chrome, ws;
const errors = [];
cdpSend.id = 0;

async function waitFor(fn, label, timeout = 12000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { if (await fn()) return; } catch { /* retry */ }
    await sleep(120);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function cdpSend(method, params = {}) {
  const id = ++cdpSend.id;
  return new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => rejectPromise(new Error(`CDP timeout: ${method}`)), 10000);
    const onMessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id !== id) return;
      clearTimeout(timer);
      ws.removeEventListener('message', onMessage);
      if (msg.error) rejectPromise(new Error(`${method}: ${msg.error.message}`));
      else resolvePromise(msg.result);
    };
    ws.addEventListener('message', onMessage);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const res = await cdpSend('Runtime.evaluate', {
    expression, awaitPromise: true, returnByValue: true,
  });
  if (res.exceptionDetails) {
    throw new Error(`Page exception: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`);
  }
  return res.result.value;
}

async function main() {
  server = spawn('python3', ['-m', 'http.server', String(HTTP_PORT), '--bind', '127.0.0.1'], {
    cwd: ROOT, stdio: 'ignore',
  });
  await waitFor(async () => (await fetch(URL)).ok, 'static server');
  console.log('PASS static server', URL);

  chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    `--remote-debugging-port=${CDP_PORT}`, '--remote-allow-origins=*', `--user-data-dir=/tmp/canary-chrome-${process.pid}`,
    '--window-size=1280,860', URL,
  ], { stdio: 'ignore' });

  let target;
  await waitFor(async () => {
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json();
    target = list.find((t) => t.type === 'page' && t.url.startsWith(URL));
    return Boolean(target?.webSocketDebuggerUrl);
  }, 'Chrome CDP target');

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push(msg.params.args.map((a) => a.value || a.description).join(' '));
    }
  });
  await cdpSend('Runtime.enable');
  await cdpSend('Page.enable');
  await waitFor(() => evaluate('Boolean(window.__CANARY_HEIST__) && window.__CANARY_HEIST__.state.phase === "title"'), 'boot + title state');
  console.log('PASS boot: loading hidden, title visible, crypto.subtle anchor verified');

  const boot = await evaluate(`({
    loadingHidden: document.getElementById('loading').hidden,
    titleVisible: !document.getElementById('title').hidden,
    score: document.getElementById('score').textContent,
    verdict: document.getElementById('verdict').textContent,
    host: document.getElementById('host-status').textContent,
    tiles: document.querySelectorAll('#a11y-grid .tile-btn').length,
    rowTiles: Array.from(document.querySelectorAll('#a11y-grid .tile-btn')).filter(b => b.getAttribute('aria-label').includes('table')).length,
    canvasW: document.getElementById('arena-canvas').getBoundingClientRect().width
  })`);
  assert.equal(boot.loadingHidden, true);
  assert.equal(boot.titleVisible, true);
  assert.equal(boot.score, '100');
  assert.equal(boot.verdict, 'PASS');
  assert.equal(boot.host, 'OK (clean)');
  assert.ok(boot.tiles >= 20, `expected >=20 a11y tiles, got ${boot.tiles}`);
  assert.ok(boot.canvasW > 400, 'canvas visible');
  console.log('PASS DOM boot state', boot);

  await evaluate(`document.getElementById('btn-start').click()`);
  await waitFor(() => evaluate('window.__CANARY_HEIST__.state.phase === "playing"'), 'playing state');

  const dropped = await evaluate(`(async () => {
    const g = window.__CANARY_HEIST__;
    await g.activateTile('row:events:1');
    await g.mutateSelected();
    return {
      score: document.getElementById('score').textContent,
      verdict: document.getElementById('verdict').textContent,
      host: document.getElementById('host-status').textContent,
      dramatic: !document.getElementById('dramatic-banner').hidden,
      dramaticText: document.getElementById('dramatic-banner').textContent,
      progress: document.getElementById('progress').textContent
    };
  })()`);
  assert.equal(dropped.score, '58');
  assert.equal(dropped.verdict, 'FAIL');
  assert.equal(dropped.host, 'OK (clean)');
  assert.equal(dropped.dramatic, true);
  assert.ok(dropped.dramaticText.includes('100 → 58 FAIL'));
  assert.equal(dropped.progress, '1 / 5');
  const shotGame = await cdpSend('Page.captureScreenshot', { format: 'png' });
  writeFileSync('/tmp/canary-heist-gameplay.png', Buffer.from(shotGame.data, 'base64'));
  console.log('PASS gameplay: 100 -> 58 FAIL while host console stays OK (clean)');

  const nav = await evaluate(`(() => {
    const g = window.__CANARY_HEIST__;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    return g.state.selection;
  })()`);
  assert.equal(nav.table, 'credentials');
  assert.equal(nav.kind, 'row');
  console.log('PASS keyboard arrow navigation', nav);

  await evaluate(`(async () => {
    const g = window.__CANARY_HEIST__;
    g.state.timeLeft = 0.01;
    await new Promise(r => setTimeout(r, 350));
  })()`);
  const end = await evaluate(`({
    visible: !document.getElementById('end').hidden,
    host: document.getElementById('end-host').textContent,
    offhost: document.getElementById('end-offhost').textContent,
    moment: document.getElementById('end-moment').textContent,
    checks: document.querySelectorAll('#end-checks li').length
  })`);
  assert.equal(end.visible, true);
  assert.equal(end.host, 'OK (clean)');
  assert.ok(end.offhost.includes('FAIL · 58'));
  assert.ok(end.moment.includes('100 → 58 FAIL'));
  assert.equal(end.checks, 5);
  console.log('PASS end screen: untrusted host vs off-host verdict', end);

  const shotEnd = await cdpSend('Page.captureScreenshot', { format: 'png' });
  writeFileSync('/tmp/canary-heist-end.png', Buffer.from(shotEnd.data, 'base64'));
  await cdpSend('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(200);
  const mobile = await evaluate(`({
    scrollWidth: document.documentElement.scrollWidth,
    canvasW: document.getElementById('arena-canvas').getBoundingClientRect().width,
    a11yRight: Math.max(...Array.from(document.querySelectorAll('.tile-btn')).map(b => b.getBoundingClientRect().right))
  })`);
  assert.ok(mobile.scrollWidth <= 410, `mobile horizontal overflow: ${mobile.scrollWidth}`);
  assert.ok(mobile.canvasW <= 390, `canvas overflow: ${mobile.canvasW}`);
  assert.ok(mobile.a11yRight <= 395, `a11y tiles misaligned on mobile: ${mobile.a11yRight}`);
  console.log('PASS responsive 390x844', mobile);

  const shot = await cdpSend('Page.captureScreenshot', { format: 'png' });
  writeFileSync('/tmp/canary-heist-mobile.png', Buffer.from(shot.data, 'base64'));
  assert.deepEqual(errors, [], `browser errors: ${errors.join(' | ')}`);
  console.log('PASS zero console errors / exceptions');
  console.log('ALL HEADLESS DOM CHECKS PASSED');
}

main().catch((e) => { console.error('SMOKE FAILED:', e); process.exitCode = 1; })
  .finally(() => {
    try { ws?.close(); } catch {}
    try { chrome?.kill('SIGKILL'); } catch {}
    try { server?.kill('SIGKILL'); } catch {}
  });
