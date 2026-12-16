/**
 * Reusable, dependency-free browser QA for the Paper Alliances download page.
 *
 * It starts a temporary local server (serving the real files plus switchable
 * releases.json fixtures), drives headless Chrome over CDP, checks behaviors,
 * and writes screenshots + report.json to ../website-preview.
 *
 * Usage: node scripts/cdp_check.mjs
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..');
const OUT = path.resolve(SITE, '..', 'website-preview');
const PROFILE = path.join(SITE, '.chrome-profile');
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);
const CHROME = CHROME_CANDIDATES.find((candidate) => fs.existsSync(candidate));
const CDP_PORT = 9335;

if (!CHROME) {
  console.error('No Chrome/Edge executable found. Set CHROME_PATH to a Chromium browser.');
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });
fs.rmSync(PROFILE, { recursive: true, force: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
};

function asset(os, arch, format, filename, bytes, slug) {
  return {
    os,
    arch,
    format,
    filename,
    sizeBytes: bytes,
    url: `https://github.com/AlzeLemon/PaperAlliancesSite/releases/download/${slug}/${encodeURIComponent(filename)}`,
  };
}

function makeReadyManifest(now = Date.now(), overrides = {}) {
  const publishedAt = new Date(now - 2 * 60 * 60 * 1000).toISOString();
  return {
    schemaVersion: 1,
    status: 'ready',
    version: '1.2.3',
    tag: 'v1.2.3',
    publishedAt,
    releaseUrl: 'https://github.com/AlzeLemon/PaperAlliancesSite/releases/tag/game-r101-abc',
    downloads: [
      asset('macos', 'universal', 'DMG', 'PaperAlliances-macOS-universal.dmg', 1181116006, 'game-r101-abc'),
      asset('linux', 'x64', 'TAR.GZ', 'PaperAlliances-Linux-x64.tar.gz', 1073741824, 'game-r101-abc'),
      asset('windows', 'x64', 'ZIP', 'PaperAlliances-Windows-x64.zip', 1322775413, 'game-r101-abc'),
    ],
    ...overrides,
  };
}

function makeManyManifest(now = Date.now()) {
  const base = makeReadyManifest(now, {
    version: '2.0.0',
    tag: 'v2.0.0',
    publishedAt: new Date(now - 3 * 24 * 60 * 60 * 1000).toISOString(),
    releaseUrl: 'https://github.com/AlzeLemon/PaperAlliancesSite/releases/tag/game-r202-many',
  });
  base.downloads = [
    asset('macos', 'universal', 'DMG', 'PaperAlliances-macOS-universal.dmg', 1181116006, 'game-r202-many'),
    asset('linux', 'arm64', 'TAR.GZ', 'PaperAlliances-Linux-arm64.tar.gz', 987654321, 'game-r202-many'),
    asset('linux', 'x64', 'APPIMAGE', 'PaperAlliances-Linux-x64.AppImage', 1048576000, 'game-r202-many'),
    asset('windows', 'arm64', 'ZIP', 'PaperAlliances-Windows-arm64.zip', 932277541, 'game-r202-many'),
    asset('windows', 'x64', 'EXE', 'PaperAlliances-Windows-x64.exe', 1288888888, 'game-r202-many'),
    asset('windows', 'x64', 'ZIP', 'PaperAlliances-Windows-x64.zip', 1322775413, 'game-r202-many'),
  ];
  return base;
}

const initialNow = Date.now();
const initialManifest = makeReadyManifest(initialNow);

const results = {
  browser: CHROME,
  consoleErrors: [],
  pageErrors: [],
  logErrors: [],
  failedRequests: [],
  unexpectedBadResponses: [],
  externalRequests: [],
  checks: {},
};

const control = {
  status: 200,
  delayMs: 0,
  manifest: initialManifest,
  manifestRequests: 0,
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/__control' && req.method === 'POST') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const update = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (typeof update.status === 'number') control.status = update.status;
    if (typeof update.delayMs === 'number') control.delayMs = update.delayMs;
    if ('manifest' in update) control.manifest = update.manifest;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === '/releases.json') {
    control.manifestRequests += 1;
    const body = Buffer.from(JSON.stringify(control.manifest));
    const deliver = () => {
      if (res.destroyed) return;
      res.writeHead(control.status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': body.length,
      });
      res.end(body);
    };
    if (control.delayMs > 0) setTimeout(deliver, control.delayMs);
    else deliver();
    return;
  }

  let relative = decodeURIComponent(url.pathname);
  if (relative === '/') relative = '/index.html';
  const target = path.resolve(SITE, `.${relative}`);
  if (target !== SITE && !target.startsWith(`${SITE}${path.sep}`)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  fs.readFile(target, (error, contents) => {
    if (error) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
      'content-length': contents.length,
    });
    if (req.method === 'HEAD') res.end();
    else res.end(contents);
  });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const SITE_URL = `http://127.0.0.1:${server.address().port}/`;
const controlUrl = `${SITE_URL}__control`;

async function setControl(update) {
  const res = await fetch(controlUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(update),
  });
  if (!res.ok) throw new Error(`Control request failed: ${res.status}`);
  await res.json();
}

async function resetControl() {
  await setControl({ status: 200, delayMs: 0, manifest: initialManifest });
}

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--remote-allow-origins=*',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${PROFILE}`,
    'about:blank',
  ],
  { stdio: 'ignore' }
);

async function waitForTarget() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
      const targets = await res.json();
      const page = targets.find((target) => target.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  throw new Error('Chrome DevTools endpoint did not come up');
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(`${message.error.message} (${JSON.stringify(message.error.data || '')})`));
        else pending.resolve(message.result);
      } else {
        const listeners = this.handlers.get(message.method);
        if (listeners) listeners.forEach((listener) => listener(message.params));
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, listener) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(listener);
  }

  once(method, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${method}`)), timeout);
      const listener = (params) => {
        clearTimeout(timer);
        const list = this.handlers.get(method) || [];
        const index = list.indexOf(listener);
        if (index >= 0) list.splice(index, 1);
        resolve(params);
      };
      this.on(method, listener);
    });
  }

  async eval(expression, awaitPromise = false) {
    const response = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise,
      userGesture: true,
    });
    if (response.exceptionDetails) {
      throw new Error(`JS exception: ${response.exceptionDetails.text} :: ${response.exceptionDetails.exception?.description || ''}`);
    }
    return response.result.value;
  }
}

async function waitFor(cdp, expression, timeout = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await cdp.eval(expression)) return true;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for: ${expression}`);
}

try {
  const wsUrl = await waitForTarget();
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  const cdp = new CDP(ws);

  cdp.on('Runtime.exceptionThrown', (params) => {
    results.pageErrors.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'unknown');
  });
  cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params.type === 'error' || params.type === 'warning') {
      results.consoleErrors.push(`${params.type}: ${params.args.map((arg) => arg.value ?? arg.description ?? '').join(' ')}`);
    }
  });
  cdp.on('Log.entryAdded', (params) => {
    if (params.entry?.level === 'error') results.logErrors.push(`${params.entry.text} ${params.entry.url || ''}`);
  });
  cdp.on('Network.loadingFailed', (params) => {
    if (params.errorText !== 'net::ERR_ABORTED') results.failedRequests.push(`${params.errorText} ${params.blockedReason || ''}`);
  });
  cdp.on('Network.responseReceived', (params) => {
    if (params.response.status >= 400 && !params.response.url.endsWith('/releases.json')) {
      results.unexpectedBadResponses.push(`${params.response.status} ${params.response.url}`);
    }
    if (!params.response.url.startsWith(SITE_URL) && !params.response.url.startsWith('data:')) {
      results.externalRequests.push(params.response.url);
    }
  });

  await Promise.all([
    cdp.send('Page.enable'),
    cdp.send('Runtime.enable'),
    cdp.send('Log.enable'),
    cdp.send('Network.enable'),
  ]);

  async function viewport(width, height, mobile = false) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
      screenWidth: width,
      screenHeight: height,
    });
  }

  async function load({ waitForSummary = true } = {}) {
    const loaded = cdp.once('Page.loadEventFired');
    await cdp.send('Page.navigate', { url: SITE_URL });
    await loaded;
    await cdp.eval('document.fonts.ready.then(() => true)', true);
    if (waitForSummary) {
      await waitFor(cdp, `document.querySelector('[data-release-summary]')?.dataset.state !== 'loading'`);
      await sleep(120);
    }
  }

  async function shot(name) {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const file = path.join(OUT, name);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    results.checks.screenshots ??= {};
    results.checks.screenshots[name] = fs.statSync(file).size;
  }

  async function clickSelector(selector) {
    const rect = await cdp.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (!rect) throw new Error(`Cannot click missing selector ${selector}`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
  }

  async function clickPoint(x, y) {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }

  async function pressKey(key, code, vk) {
    const text = key === 'Enter' ? '\r' : undefined;
    await cdp.send('Input.dispatchKeyEvent', {
      type: text ? 'keyDown' : 'rawKeyDown',
      key,
      code,
      ...(text ? { text, unmodifiedText: text } : {}),
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
    });
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code,
      windowsVirtualKeyCode: vk,
      nativeVirtualKeyCode: vk,
    });
  }

  async function waitForMenu(open) {
    await waitFor(
      cdp,
      `document.querySelector('[data-download-menu]').classList.contains('is-open') === ${open ? 'true' : 'false'}`
    );
    await sleep(700);
  }

  async function menuState() {
    return cdp.eval(`(() => {
      const menu = document.querySelector('[data-download-menu]');
      const toggle = document.getElementById('download-toggle');
      const options = document.getElementById('platform-options');
      const inner = options.querySelector('.platform-options__inner');
      const r = options.getBoundingClientRect();
      return {
        open: menu.classList.contains('is-open'),
        expanded: toggle.getAttribute('aria-expanded'),
        optionsHeight: Math.round(r.height),
        optionsInert: options.inert,
        optionsAriaHidden: options.getAttribute('aria-hidden'),
        summaryState: document.querySelector('[data-release-summary]').dataset.state,
        summary: document.querySelector('[data-release-summary]').textContent.replace(/\\s+/g, ' ').trim(),
        groups: Array.from(options.querySelectorAll('.os-group')).map(g => g.getAttribute('data-os')),
        labels: Array.from(options.querySelectorAll('[data-download-link] .ui-button__label')).map(e => e.textContent),
        metas: Array.from(options.querySelectorAll('[data-download-link] .ui-button__meta')).map(e => e.textContent),
        hrefs: Array.from(options.querySelectorAll('[data-download-link]')).map(e => e.getAttribute('href')),
        ariaLabels: Array.from(options.querySelectorAll('[data-download-link]')).map(e => e.getAttribute('aria-label')),
        stateTitle: options.querySelector('.release-state__title')?.textContent || '',
        stateMessage: options.querySelector('.release-state__message')?.textContent || options.querySelector('.release-state')?.textContent.replace(/\\s+/g, ' ').trim() || '',
        recommended: Array.from(options.querySelectorAll('.os-group--recommended')).map(g => g.getAttribute('data-os')),
        badges: Array.from(options.querySelectorAll('.os-group__badge')).map(e => e.textContent),
        missing: options.querySelector('.release-missing')?.textContent || '',
        innerClientHeight: inner.clientHeight,
        innerScrollHeight: inner.scrollHeight,
        innerScrollTop: inner.scrollTop,
        opacities: Array.from(options.querySelectorAll('.ui-button--platform')).map(e => getComputedStyle(e).opacity),
        animating: document.getAnimations().filter(a => a.playState === 'running').length
      };
    })()`);
  }

  async function layout(selectors) {
    return cdp.eval(`(() => {
      const data = {};
      const vw = innerWidth, vh = innerHeight;
      for (const sel of ${JSON.stringify(selectors)}) {
        const el = document.querySelector(sel);
        if (!el) { data[sel] = null; continue; }
        const r = el.getBoundingClientRect();
        data[sel] = { top: +r.top.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1), cx: +(r.left + r.width / 2).toFixed(1), cy: +(r.top + r.height / 2).toFixed(1), insideViewport: r.top >= -1 && r.left >= -1 && r.right <= vw + 1 && r.bottom <= vh + 1 };
      }
      const h1 = document.querySelector('.wordmark');
      const range = document.createRange();
      range.selectNodeContents(h1);
      const rects = Array.from(range.getClientRects()).map(r => ({ top: +r.top.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1), width: +r.width.toFixed(1) }));
      const rail = document.querySelector('.rail').getBoundingClientRect();
      const wordrect = h1.getBoundingClientRect();
      return {
        viewport: { width: vw, height: vh },
        scrollY: window.scrollY,
        scrollHeight: document.documentElement.scrollHeight,
        scrollWidth: document.documentElement.scrollWidth,
        rects: data,
        title: {
          text: h1.textContent.trim(),
          oneLine: new Set(rects.map(r => r.top)).size === 1,
          lineCount: new Set(rects.map(r => r.top)).size,
          whiteSpace: getComputedStyle(h1).whiteSpace,
          rects,
          centeredX: Math.abs((wordrect.left + wordrect.width / 2) - vw / 2) <= 1.5,
          fontSize: getComputedStyle(h1).fontSize,
          width: +wordrect.width.toFixed(1),
          viewportWidth: vw
        },
        railCenteredX: Math.abs((rail.left + rail.width / 2) - vw / 2) <= 1.5,
        railCenteredY: Math.abs((rail.top + rail.height / 2) - vh / 2) <= 1.5
      };
    })()`);
  }

  async function assertLayout(label, allowInnerScroll = false) {
    const info = await layout([
      '.rail',
      '.eyebrow',
      '.wordmark',
      '#download-toggle',
      '[data-release-summary]',
      '#platform-options',
      '.corner-credits',
    ]);
    results.checks[`layout_${label}`] = info;
    for (const [selector, rect] of Object.entries(info.rects)) {
      assert.ok(rect, `${label}: missing ${selector}`);
      assert.ok(rect.insideViewport, `${label}: ${selector} outside viewport: ${JSON.stringify(rect)}`);
    }
    const menu = await menuState();
    if (menu.open) assert.ok(info.rects['#platform-options'].height > 10, `${label}: options did not expand`);
    assert.ok(info.title.oneLine, `${label}: title wrapped`);
    assert.ok(info.title.centeredX, `${label}: title not centred`);
    assert.ok(info.railCenteredX, `${label}: rail not centred horizontally: ${JSON.stringify(info.rects['.rail'])}`);
    assert.ok(info.railCenteredY, `${label}: rail not centred vertically: ${JSON.stringify(info.rects['.rail'])}`);
    assert.equal(info.scrollHeight, info.viewport.height, `${label}: document height changed`);
    assert.equal(info.scrollWidth, info.viewport.width, `${label}: document width changed`);
    if (menu.open) {
      assert.ok(menu.open, `${label}: menu should be open`);
      assert.ok(menu.innerScrollHeight <= menu.innerClientHeight + 1 || allowInnerScroll, `${label}: unexpected internal scroll`);
    }
    return info;
  }

  console.log('→ desktop 1440×900');
  await viewport(1440, 900, false);
  await resetControl();
  await load();

  results.checks.desktopInitial = await cdp.eval(`(() => {
    const css = (sel, pseudo) => getComputedStyle(document.querySelector(sel), pseudo || null);
    const h1 = document.querySelector('.wordmark');
    const range = document.createRange();
    range.selectNodeContents(h1);
    const distinctTops = new Set(Array.from(range.getClientRects()).map(r => Math.round(r.top))).size;
    return {
      title: document.title,
      h1: h1.innerText.replace(/\\s+/g, ' ').trim(),
      titleLineCount: distinctTops,
      titleWhiteSpace: css('.wordmark').whiteSpace,
      fonts: {
        cinzel: document.fonts.check('700 16px "Cinzel"'),
        barlow: document.fonts.check('400 16px "Barlow"'),
        barlowSC: document.fonts.check('600 16px "Barlow Semi Condensed"')
      },
      mapBackground: css('.screen').backgroundImage,
      mapSize: css('.screen').backgroundSize,
      mistBackground: css('.screen', '::before').backgroundImage,
      veilBackground: css('.screen', '::after').backgroundImage,
      htmlOverflow: css('html').overflow,
      bodyOverflow: css('body').overflow,
      hasStaticDownloadHref: !!document.querySelector('a[href*="downloads/PaperAlliances"]'),
      hasOfflineToast: !!document.getElementById('toast'),
      hasCreditsTrigger: !!document.querySelector('[data-open-credits]'),
      imgElements: document.images.length,
      linkCount: document.querySelectorAll('a').length,
      buttonCount: document.querySelectorAll('button').length,
      duplicateIds: (() => { const ids = {}; document.querySelectorAll('[id]').forEach(e => ids[e.id] = (ids[e.id] || 0) + 1); return Object.entries(ids).filter(([, n]) => n > 1); })(),
      idleAnimationsBeforeOpen: document.getAnimations().filter(a => a.playState === 'running').length,
      summaryState: document.querySelector('[data-release-summary]').dataset.state,
      summaryText: document.querySelector('[data-release-summary]').textContent.replace(/\\s+/g, ' ').trim()
    };
  })()`);
  assert.equal(results.checks.desktopInitial.titleLineCount, 1);
  assert.ok(results.checks.desktopInitial.fonts.cinzel);
  assert.ok(results.checks.desktopInitial.fonts.barlow);
  assert.ok(results.checks.desktopInitial.fonts.barlowSC);
  assert.equal(results.checks.desktopInitial.hasStaticDownloadHref, false);
  assert.equal(results.checks.desktopInitial.hasOfflineToast, false);
  assert.deepEqual(results.checks.desktopInitial.duplicateIds, []);
  assert.equal(results.checks.desktopInitial.summaryState, 'ready');
  assert.match(results.checks.desktopInitial.summaryText, /Latest release · v1\.2\.3 · 2 hours ago/);
  results.checks.desktopClosedLayout = await layout(['.rail', '.eyebrow', '.wordmark', '#download-toggle', '[data-release-summary]', '.corner-credits']);
  assert.ok(results.checks.desktopClosedLayout.railCenteredY);
  await shot('desktop-closed.png');

  results.checks.menuClosed = await menuState();
  assert.equal(results.checks.menuClosed.open, false);
  assert.equal(results.checks.menuClosed.optionsHeight, 0);
  assert.equal(results.checks.menuClosed.optionsInert, true);
  assert.equal(results.checks.menuClosed.optionsAriaHidden, 'true');
  assert.equal(results.checks.menuClosed.groups.length, 3);

  // The DOM contains inert links while closed; they must not accept focus.
  const closedFocus = await cdp.eval(`(() => {
    const link = document.querySelector('[data-download-link]');
    if (!link) return { missing: true };
    link.focus();
    return { focused: document.activeElement === link, inert: document.getElementById('platform-options').inert };
  })()`);
  assert.equal(closedFocus.focused, false);
  assert.equal(closedFocus.inert, true);

  // Opening with a real mouse click, sampling the reveal and the final layout.
  await clickSelector('#download-toggle');
  await sleep(140);
  results.checks.openingMid = await menuState();
  await shot('desktop-opening.png');
  await waitForMenu(true);
  results.checks.menuOpen = await menuState();
  assert.deepEqual(results.checks.menuOpen.groups, ['windows', 'linux', 'macos']);
  assert.deepEqual(results.checks.menuOpen.labels, ['Windows x64', 'Linux x64', 'macOS Universal']);
  assert.deepEqual(results.checks.menuOpen.metas, ['ZIP · 1.23 GB', 'TAR.GZ · 1 GB', 'DMG · 1.1 GB']);
  assert.deepEqual(results.checks.menuOpen.recommended, ['windows']);
  assert.deepEqual(results.checks.menuOpen.badges, ['Your device']);
  assert.equal(results.checks.menuOpen.missing, '');
  assert.ok(results.checks.menuOpen.hrefs.every((href) => href.startsWith('https://github.com/AlzeLemon/PaperAlliancesSite/releases/download/')));
  assert.match(results.checks.menuOpen.ariaLabels[0], /Download PaperAlliances-Windows-x64\.zip — Paper Alliances v1\.2\.3, Windows x64 ZIP, 1\.23 GB, released 2 hours ago\./);
  assert.ok(results.checks.menuOpen.hrefs.every((href) => !href.includes('DiplomacyGame')), 'download links must point at the mirror, never the private repo');
  assert.ok(results.checks.menuOpen.opacities.every((opacity) => opacity === '1'));
  results.checks.desktopOpenLayout = await assertLayout('desktop-open');
  await shot('desktop-open.png');

  // Recency is refreshed without refetching or replacing focused links.
  const beforeRecency = results.checks.menuOpen.summary;
  const updatedSummary = await cdp.eval(`(() => {
    const realNow = Date.now;
    const base = realNow();
    Date.now = () => base + 2 * 60 * 60 * 1000;
    window.dispatchEvent(new Event('focus'));
    const text = document.querySelector('[data-release-summary]').textContent.replace(/\\s+/g, ' ').trim();
    Date.now = realNow;
    window.dispatchEvent(new Event('focus'));
    return text;
  })()`);
  results.checks.recencyRefresh = { before: beforeRecency, after: updatedSummary };
  assert.match(updatedSummary, /4 hours ago/);

  await pressKey('Escape', 'Escape', 27);
  await waitForMenu(false);

  // Escape closes and restores focus; Enter/Tab/Space work as expected.
  await cdp.eval(`document.getElementById('download-toggle').focus()`);
  await pressKey('Enter', 'Enter', 13);
  await waitForMenu(true);
  await pressKey('Tab', 'Tab', 9);
  await sleep(120);
  results.checks.keyboard = await cdp.eval(`(() => ({
    openedByEnter: document.querySelector('[data-download-menu]').classList.contains('is-open'),
    activeTag: document.activeElement.tagName,
    activeHref: document.activeElement.getAttribute('href'),
    activeLabel: document.activeElement.getAttribute('aria-label'),
    activeIsDownload: document.activeElement.hasAttribute('data-download-link')
  }))()`);
  assert.equal(results.checks.keyboard.openedByEnter, true);
  assert.equal(results.checks.keyboard.activeIsDownload, true);
  await pressKey('Escape', 'Escape', 27);
  await waitForMenu(false);
  results.checks.keyboard.afterEscape = await cdp.eval(`({ open: document.querySelector('[data-download-menu]').classList.contains('is-open'), expanded: document.getElementById('download-toggle').getAttribute('aria-expanded'), focusId: document.activeElement.id })`);
  assert.equal(results.checks.keyboard.afterEscape.open, false);
  assert.equal(results.checks.keyboard.afterEscape.focusId, 'download-toggle');

  // Click outside closes; clicking the trigger again closes too.
  await clickSelector('#download-toggle');
  await waitForMenu(true);
  await clickPoint(1200, 430);
  await waitForMenu(false);
  assert.equal((await menuState()).open, false);

  // Wheel outside the menu never scrolls the document.
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 900, y: 450, deltaX: 0, deltaY: 520 });
  await sleep(250);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 500, y: 450, deltaX: 0, deltaY: -520 });
  await sleep(250);
  results.checks.wheelLock = await cdp.eval(`({ scrollY: window.scrollY, docScrollTop: document.documentElement.scrollTop, bodyScrollTop: document.body.scrollTop })`);
  assert.equal(results.checks.wheelLock.scrollY, 0);
  assert.equal(results.checks.wheelLock.docScrollTop, 0);
  assert.equal(results.checks.wheelLock.bodyScrollTop, 0);

  // Credits dialog still works with updated build copy.
  await clickSelector('[data-open-credits]');
  await sleep(350);
  results.checks.creditsOpen = await cdp.eval(`(() => {
    const d = document.getElementById('credits-dialog');
    const r = d.getBoundingClientRect();
    return { open: d.open, modal: d.matches(':modal'), rect: { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }, fits: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, hasOldPlatformClaim: /Only the Windows player|do not exist yet/i.test(d.innerText) };
  })()`);
  assert.equal(results.checks.creditsOpen.open, true);
  assert.equal(results.checks.creditsOpen.fits, true);
  assert.equal(results.checks.creditsOpen.hasOldPlatformClaim, false);
  await shot('desktop-credits.png');
  await pressKey('Escape', 'Escape', 27);
  await sleep(250);
  assert.equal(await cdp.eval(`document.getElementById('credits-dialog').open`), false);

  // Reduced motion: no running reveal animation, links immediately visible.
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await sleep(100);
  await cdp.eval(`document.getElementById('download-toggle').click()`);
  await waitForMenu(true);
  results.checks.reducedMotion = await cdp.eval(`({ open: document.querySelector('[data-download-menu]').classList.contains('is-open'), running: document.getAnimations().filter(a => a.playState === 'running').length, opacity: getComputedStyle(document.querySelector('[data-download-link]')).opacity })`);
  assert.equal(results.checks.reducedMotion.running, 0);
  assert.equal(results.checks.reducedMotion.opacity, '1');
  await cdp.eval(`document.getElementById('download-toggle').click()`);
  await cdp.send('Emulation.setEmulatedMedia', { features: [] });
  await waitForMenu(false);

  console.log('→ loading, retry and failure states');
  await setControl({ status: 200, delayMs: 900, manifest: initialManifest });
  await load({ waitForSummary: false });
  results.checks.loadingSummary = await cdp.eval(`document.querySelector('[data-release-summary]').dataset.state`);
  assert.equal(results.checks.loadingSummary, 'loading');
  await clickSelector('#download-toggle');
  await sleep(250);
  results.checks.loadingOpen = await menuState();
  assert.equal(results.checks.loadingOpen.summaryState, 'loading');
  assert.match(results.checks.loadingOpen.stateMessage, /Checking the latest release/);
  await shot('desktop-loading.png');
  await waitFor(cdp, `document.querySelector('[data-release-summary]')?.dataset.state === 'ready'`);
  await sleep(650);
  assert.equal((await menuState()).groups.length, 3, 'links appear after a slow load without another click');
  await clickSelector('#download-toggle');
  await waitForMenu(false);

  await resetControl();
  await setControl({ status: 500 });
  await load();
  results.checks.errorState = await menuState();
  assert.equal(results.checks.errorState.summaryState, 'error');
  assert.equal(results.checks.errorState.stateTitle, 'Could not load downloads');
  await shot('desktop-error-closed.png').catch(() => {});
  await clickSelector('#download-toggle');
  await waitForMenu(true);
  await shot('desktop-error.png');
  assert.ok(await cdp.eval(`!!document.querySelector('.release-state__retry')`));
  assert.equal((await menuState()).groups.length, 0);
  assert.equal(results.checks.errorState.hrefs.length, 0);
  // Recovery via the in-panel Try again button, with a delayed successful response.
  await setControl({ status: 200, delayMs: 350, manifest: initialManifest });
  await clickSelector('.release-state__retry');
  await sleep(80);
  assert.equal(await cdp.eval(`document.querySelector('[data-release-summary]').dataset.state`), 'loading');
  await waitFor(cdp, `document.querySelector('[data-release-summary]')?.dataset.state === 'ready'`);
  await sleep(650);
  results.checks.retryRecovered = await menuState();
  assert.equal(results.checks.retryRecovered.summaryState, 'ready');
  assert.equal(results.checks.retryRecovered.groups.length, 3);
  await shot('desktop-retry-recovered.png');
  results.checks.intentionalErrorLog = {
    logErrors: results.logErrors.splice(0),
    consoleErrors: results.consoleErrors.splice(0),
  };
  assert.ok(
    results.checks.intentionalErrorLog.logErrors.some((line) => line.includes('500 (Internal Server Error)')),
    'the simulated HTTP 500 should be observed'
  );

  console.log('→ release edge states');
  // Empty: no release exists yet.
  await resetControl();
  await setControl({
    manifest: { schemaVersion: 1, status: 'empty', version: null, tag: null, publishedAt: null, releaseUrl: null, downloads: [] },
  });
  await load();
  await clickSelector('#download-toggle');
  await waitForMenu(true);
  results.checks.emptyState = await menuState();
  assert.equal(results.checks.emptyState.summaryState, 'empty');
  assert.equal(results.checks.emptyState.summary, 'No release published yet');
  assert.equal(results.checks.emptyState.stateTitle, 'No release published yet');
  assert.equal(results.checks.emptyState.groups.length, 0);
  await shot('desktop-empty.png');
  await clickSelector('#download-toggle');
  await waitForMenu(false);

  // Ready release with no matching player packages.
  await setControl({ manifest: makeReadyManifest(Date.now(), { downloads: [], version: '1.4.0', tag: 'v1.4.0' }) });
  await load();
  await clickSelector('#download-toggle');
  await waitForMenu(true);
  results.checks.noDownloadsState = await menuState();
  assert.equal(results.checks.noDownloadsState.summaryState, 'ready');
  assert.match(results.checks.noDownloadsState.summary, /v1\.4\.0/);
  assert.equal(results.checks.noDownloadsState.stateTitle, 'No player downloads in this release');
  assert.equal(results.checks.noDownloadsState.groups.length, 0);
  await shot('desktop-no-downloads.png');
  await clickSelector('#download-toggle');
  await waitForMenu(false);

  // Missing OSes are named honestly; only available groups get buttons.
  const windowsOnly = makeReadyManifest(Date.now(), { downloads: [asset('windows', 'x64', 'ZIP', 'PaperAlliances-Windows-x64.zip', 1322775413, 'game-r101-abc')] });
  await setControl({ manifest: windowsOnly });
  await load();
  await clickSelector('#download-toggle');
  await waitForMenu(true);
  results.checks.windowsOnly = await menuState();
  assert.deepEqual(results.checks.windowsOnly.groups, ['windows']);
  assert.equal(results.checks.windowsOnly.missing, 'No build in this release: Linux · macOS.');
  await shot('desktop-windows-only.png');
  await cdp.eval(`document.getElementById('download-toggle').click()`);
  await waitForMenu(false);

  // Invalid schema is rejected instead of rendering arbitrary or broken data.
  await setControl({ manifest: { schemaVersion: 99, status: 'ready', downloads: 'nope' } });
  await load();
  await clickSelector('#download-toggle');
  await waitForMenu(true);
  results.checks.invalidManifestState = await menuState();
  assert.equal(results.checks.invalidManifestState.summaryState, 'error');
  assert.equal(results.checks.invalidManifestState.groups.length, 0);
  assert.equal(results.checks.invalidManifestState.hrefs.length, 0);
  await cdp.eval(`document.getElementById('download-toggle').click()`);
  await waitForMenu(false);

  console.log('→ OS detection and ordering');
  await resetControl();
  const linuxUaScript = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `Object.defineProperty(navigator, 'userAgentData', { configurable: true, get: () => ({ platform: 'Linux' }) });
             Object.defineProperty(navigator, 'platform', { configurable: true, get: () => 'Linux x86_64' });
             Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140 Safari/537.36' });`,
  });
  await load();
  await clickSelector('#download-toggle');
  await waitForMenu(true);
  results.checks.linuxVisitor = await menuState();
  assert.deepEqual(results.checks.linuxVisitor.groups, ['linux', 'windows', 'macos']);
  assert.deepEqual(results.checks.linuxVisitor.recommended, ['linux']);
  assert.deepEqual(results.checks.linuxVisitor.badges, ['Your device']);
  await shot('desktop-linux-visitor.png');
  await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: linuxUaScript.identifier });
  const androidUaScript = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `Object.defineProperty(navigator, 'userAgentData', { configurable: true, get: () => ({ platform: 'Android' }) });
             Object.defineProperty(navigator, 'platform', { configurable: true, get: () => 'Linux armv8l' });
             Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36' });`,
  });
  await load();
  await clickSelector('#download-toggle');
  await waitForMenu(true);
  results.checks.androidVisitor = await menuState();
  assert.deepEqual(results.checks.androidVisitor.groups, ['windows', 'linux', 'macos']);
  assert.deepEqual(results.checks.androidVisitor.recommended, []);
  assert.deepEqual(results.checks.androidVisitor.badges, []);
  await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: androidUaScript.identifier });

  console.log('→ responsive layouts');
  await resetControl();
  // Reload with the normal browser UA (the previous Android injection was removed).
  async function openResponsive(width, height, mobile, name, allowScroll) {
    await viewport(width, height, mobile);
    await load();
    const closed = await layout(['.rail', '.eyebrow', '.wordmark', '#download-toggle', '[data-release-summary]', '.corner-credits']);
    results.checks[`responsive_${name}_closed`] = closed;
    await clickSelector('#download-toggle');
    await waitForMenu(true);
    const open = await layout(['.rail', '.eyebrow', '.wordmark', '#download-toggle', '[data-release-summary]', '#platform-options', '.corner-credits']);
    open.menu = await menuState();
    results.checks[`responsive_${name}_open`] = open;
    for (const selector of ['.rail', '.eyebrow', '.wordmark', '#download-toggle', '[data-release-summary]', '#platform-options', '.corner-credits']) {
      assert.ok(open.rects[selector]?.insideViewport, `${name}: ${selector} outside viewport: ${JSON.stringify(open.rects[selector])}`);
    }
    assert.ok(open.title.oneLine, `${name}: title wrapped`);
    assert.ok(open.railCenteredX, `${name}: not centred X`);
    assert.ok(open.railCenteredY, `${name}: not centred Y: ${JSON.stringify(open.rects['.rail'])}`);
    assert.equal(open.scrollHeight, height, `${name}: page scroll height`);
    assert.equal(open.scrollWidth, width, `${name}: page scroll width`);
    assert.ok(open.menu.innerScrollHeight <= open.menu.innerClientHeight + 1 || allowScroll, `${name}: inner list clipped`);
    await shot(`${name}.png`);
    return open;
  }

  await openResponsive(1920, 1080, false, 'wide-open', false);
  await openResponsive(390, 844, true, 'mobile-open', false);
  // The page is left open from this snapshot; reset for closed mobile art.
  await viewport(390, 844, true);
  await load();
  await shot('mobile-closed.png');
  await openResponsive(360, 640, true, 'small-phone-open', false);
  await openResponsive(320, 568, true, 'tiny-phone-open', false);
  await openResponsive(844, 390, false, 'landscape-open', true);

  console.log('→ overflow list scrolls internally while the page stays still');
  await viewport(844, 390, false);
  await setControl({ manifest: makeManyManifest(Date.now()) });
  await load();
  await clickSelector('#download-toggle');
  await waitForMenu(true);
  results.checks.manyManifest = await layout(['.rail', '.wordmark', '#download-toggle', '[data-release-summary]', '#platform-options']);
  results.checks.manyMenu = await menuState();
  assert.ok(results.checks.manyMenu.innerScrollHeight > results.checks.manyMenu.innerClientHeight, 'many manifest should overflow its list');
  assert.ok(results.checks.manyManifest.rects['#platform-options'].insideViewport);
  assert.ok(results.checks.manyManifest.railCenteredY);
  assert.deepEqual(results.checks.manyMenu.groups, ['windows', 'linux', 'macos']);
  assert.deepEqual(results.checks.manyMenu.labels.slice(0, 3), ['Windows x64', 'Windows x64', 'Windows arm64']);
  assert.deepEqual(results.checks.manyMenu.labels.slice(3), ['Linux x64', 'Linux arm64', 'macOS Universal']);
  await shot('desktop-many-scroll.png');
  const scrollRect = await cdp.eval(`(() => { const r = document.querySelector('.platform-options__inner').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 100) }; })()`);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: scrollRect.x, y: scrollRect.y, deltaX: 0, deltaY: 280 });
  await sleep(350);
  results.checks.internalScroll = await cdp.eval(`({ innerScrollTop: document.querySelector('.platform-options__inner').scrollTop, windowScrollY: window.scrollY, docScrollTop: document.documentElement.scrollTop })`);
  assert.ok(results.checks.internalScroll.innerScrollTop > 0, 'the overflowing download list did not scroll');
  assert.equal(results.checks.internalScroll.windowScrollY, 0);
  assert.equal(results.checks.internalScroll.docScrollTop, 0);

  await viewport(320, 568, true);
  await resetControl();
  await load();
  await clickSelector('#download-toggle');
  await waitForMenu(true);
  results.checks.mobileSmallMenu = await menuState();
  assert.deepEqual(results.checks.mobileSmallMenu.groups, ['windows', 'linux', 'macos']);
  const smallInfo = await layout(['.rail', '.eyebrow', '.wordmark', '#download-toggle', '[data-release-summary]', '#platform-options', '.corner-credits']);
  assert.ok(smallInfo.railCenteredY);
  assert.ok(smallInfo.rects['.rail'].insideViewport);
  await shot('tiny-phone-open-final.png');

  // Final background-manifest count and errors.
  results.checks.networkSummary = {
    manifestRequests: control.manifestRequests,
    consoleErrors: results.consoleErrors,
    pageErrors: results.pageErrors,
    logErrors: results.logErrors,
    failedRequests: results.failedRequests,
    unexpectedBadResponses: results.unexpectedBadResponses,
    externalRequests: results.externalRequests,
  };
  assert.equal(results.pageErrors.length, 0, `page errors: ${results.pageErrors.join('; ')}`);
  assert.equal(results.consoleErrors.length, 0, `console errors: ${results.consoleErrors.join('; ')}`);
  assert.equal(results.logErrors.length, 0, `log errors: ${results.logErrors.join('; ')}`);
  assert.equal(results.unexpectedBadResponses.length, 0, `bad responses: ${results.unexpectedBadResponses.join('; ')}`);
  assert.equal(results.externalRequests.length, 0, `external requests: ${results.externalRequests.join('; ')}`);

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ ok: true, screenshots: Object.keys(results.checks.screenshots || {}).length, manifestRequests: control.manifestRequests, out: OUT }, null, 2));
  ws.close();
} catch (error) {
  console.error('Browser QA failed:', error);
  try {
    fs.writeFileSync(path.join(OUT, 'report-error.json'), JSON.stringify({ error: String(error), stack: error.stack, results }, null, 2));
  } catch {
    /* ignore */
  }
  process.exitCode = 1;
} finally {
  try {
    chrome.kill();
  } catch {
    /* ignore */
  }
  await new Promise((resolve) => server.close(resolve));
}
