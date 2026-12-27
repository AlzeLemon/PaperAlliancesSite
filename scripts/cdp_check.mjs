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
// The old fixed 9335 now falls inside a Windows excluded-port range. Ask the
// OS for a free loopback port instead of hard-coding one.
async function getFreeTcpPort() {
  return new Promise((resolve, reject) => {
    const probe = http.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}
const CDP_PORT = await getFreeTcpPort();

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
  fs.stat(target, (statError, stat) => {
    const file = !statError && stat.isDirectory() ? path.join(target, 'index.html') : target;
    fs.readFile(file, (error, contents) => {
      if (error) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not found');
        return;
      }
      res.writeHead(200, {
        'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-store',
        'content-length': contents.length,
      });
      if (req.method === 'HEAD') res.end();
      else res.end(contents);
    });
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

  async function load({ waitForSummary = true, pathname = '' } = {}) {
    const loaded = cdp.once('Page.loadEventFired');
    await cdp.send('Page.navigate', { url: `${SITE_URL}${pathname}` });
    await loaded;
    await cdp.eval('document.fonts.ready.then(() => true)', true);
    await waitFor(cdp, `(() => { const img = document.querySelector('.scene__map-image'); return !!(img && img.complete && img.naturalWidth > 0); })()`);
    await cdp.eval(`document.querySelector('.scene__map-image').decode().catch(() => true)`, true);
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
        summary: document.querySelector('[data-release-summary-text]').textContent.replace(/\\s+/g, ' ').trim(),
        summaryChannel: document.querySelector('[data-release-summary]').dataset.channel || '',
        groups: Array.from(options.querySelectorAll('.os-group')).map(g => g.getAttribute('data-os')),
        labels: Array.from(options.querySelectorAll('[data-download-link] .ui-button__label')).map(e => e.textContent),
        versions: Array.from(options.querySelectorAll('[data-download-version]')).map(e => e.textContent.trim()),
        devBadges: Array.from(options.querySelectorAll('[data-download-dev]')).map(e => e.textContent.trim()),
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
      const measure = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          top: +r.top.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1),
          width: +r.width.toFixed(1), height: +r.height.toFixed(1),
          cx: +(r.left + r.width / 2).toFixed(1), cy: +(r.top + r.height / 2).toFixed(1),
          insideViewport: r.top >= -1 && r.left >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1
        };
      };
      const data = {};
      const vw = innerWidth, vh = innerHeight;
      for (const sel of ${JSON.stringify(selectors)}) {
        const el = document.querySelector(sel);
        data[sel] = measure(el);
      }
      const h1 = document.querySelector('.wordmark');
      const range = document.createRange();
      range.selectNodeContents(h1);
      const textRects = Array.from(range.getClientRects()).filter(r => r.width > 0).map(r => ({
        top: +r.top.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1),
        width: +r.width.toFixed(1), height: +r.height.toFixed(1)
      }));
      const textLeft = Math.min(...textRects.map(r => r.left));
      const textRight = Math.max(...textRects.map(r => r.right));
      const textCenter = (textLeft + textRight) / 2;
      const pic = document.querySelector('.scene__map-picture');
      const transform = getComputedStyle(pic).transform;
      let scale = 1;
      try { scale = new DOMMatrixReadOnly(transform).a; } catch (e) {}
      const phase = document.querySelector('.phase-bar');
      const footer = document.querySelector('.scene-footer');
      const mapImage = document.querySelector('.scene__map-image');
      const fog = document.querySelector('.scene__fog');
      const fogStyle = getComputedStyle(fog);
      let fogScale = 1;
      try { fogScale = new DOMMatrixReadOnly(fogStyle.transform).a; } catch (e) {}
      return {
        viewport: { width: vw, height: vh },
        scrollY: window.scrollY,
        scrollHeight: document.documentElement.scrollHeight,
        scrollWidth: document.documentElement.scrollWidth,
        rects: data,
        title: {
          text: h1.innerText.replace(/\\s+/g, ' ').trim(),
          lineCount: new Set(textRects.map(r => Math.round(r.top))).size,
          whiteSpace: getComputedStyle(h1).whiteSpace,
          textRects,
          textLeft: +textLeft.toFixed(1),
          textRight: +textRight.toFixed(1),
          textCenter: +textCenter.toFixed(1),
          centered: Math.abs(textCenter - vw / 2) <= 1.5,
          insideViewport: textRects.every(r => r.left >= -1 && r.right <= vw + 1),
          fontSize: getComputedStyle(h1).fontSize,
          width: +(textRight - textLeft).toFixed(1)
        },
        map: {
          scale: +scale.toFixed(4),
          transform,
          naturalWidth: mapImage.naturalWidth,
          currentSrc: (mapImage.currentSrc || '').split('/').pop()
        },
        fog: {
          opacity: +parseFloat(fogStyle.opacity).toFixed(4),
          scale: +fogScale.toFixed(4)
        },
        phaseBar: {
          text: phase.textContent.replace(/\\s+/g, ' ').trim(),
          position: getComputedStyle(phase).position
        },
        footerPosition: getComputedStyle(footer).position
      };
    })()`);
  }

  function overlaps(a, b) {
    return a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
  }

  const COMPOSITION_SELECTORS = [
    '.phase-bar',
    '.stage',
    '.hero',
    '.eyebrow',
    '.wordmark',
    '.hero__tagline',
    '.download-menu',
    '#download-toggle',
    '[data-release-summary]',
    '#platform-options',
    '.message-board',
    '.scene-footer',
    '.guide-cta',
    '.credits-trigger',
    '.privacy-link',
  ];

  async function checkComposition(label, options = {}) {
    const { desktop = false, allowPageScroll = false, allowInnerScroll = false } = options;
    const info = await layout(COMPOSITION_SELECTORS);
    results.checks[`layout_${label}`] = info;
    const menu = await menuState();
    const { width, height } = info.viewport;
    for (const selector of COMPOSITION_SELECTORS) assert.ok(info.rects[selector], `${label}: missing ${selector}`);
    assert.equal(info.title.text, 'PAPER ALLIANCES', `${label}: title text`);
    assert.equal(info.title.lineCount, 1, `${label}: Paper Alliances must stay on one line`);
    assert.ok(info.title.centered, `${label}: Paper Alliances must stay centred`);
    assert.ok(info.title.insideViewport, `${label}: title is clipped horizontally`);
    assert.equal(info.phaseBar.text, 'Spring 1901', `${label}: top bar should contain only the phase`);
    assert.equal(info.phaseBar.position, 'fixed', `${label}: phase bar should be fixed`);
    assert.equal(info.scrollWidth, width, `${label}: document width changed`);
    const bar = info.rects['.phase-bar'];
    assert.ok(bar.top <= 0.5 && bar.bottom >= 50, `${label}: top bar is not anchored`);
    for (const selector of ['.eyebrow', '.wordmark', '.hero__tagline', '.download-menu']) {
      assert.ok(!overlaps(info.rects[selector], info.rects['.message-board']), `${label}: ${selector} overlaps the message board`);
    }
    if (menu.open) assert.ok(info.rects['#platform-options'].height > 20, `${label}: options did not expand`);
    else assert.ok(info.rects['#platform-options'].height < 1, `${label}: collapsed list still has height`);

    if (desktop) {
      assert.equal(info.footerPosition, 'fixed', `${label}: footer should be fixed on desktop`);
      const hero = info.rects['.hero'];
      const board = info.rects['.message-board'];
      const cta = info.rects['.guide-cta'];
      const credits = info.rects['.credits-trigger'];
      const privacy = info.rects['.privacy-link'];
      assert.ok(Math.abs(hero.cx - width / 2) <= 1.5, `${label}: hero is not centred on desktop`);
      if (!allowPageScroll) {
        assert.ok(Math.abs(hero.cy - height / 2) <= 1.5, `${label}: hero is not vertically centred`);
      }
      assert.ok(board.left > width * 0.55, `${label}: message board is not on the right`);
      const rightGap = width - board.right;
      assert.ok(rightGap >= 0 && rightGap <= 16, `${label}: message board should hug the right edge (gap ${rightGap})`);
      assert.ok(board.top >= bar.bottom, `${label}: message board collides with top bar`);
      assert.ok(board.bottom <= cta.top + 1, `${label}: message board overlaps the bottom-right plaque`);
      assert.ok(cta.right <= width && cta.bottom <= height, `${label}: field-guide plaque leaves the viewport`);
      assert.ok(credits.left < width * 0.1, `${label}: credits should sit bottom-left`);
      assert.ok(privacy.left >= credits.right + 1, `${label}: legal links overlap`);
      assert.ok(cta.left > privacy.right + 10, `${label}: bottom controls overlap`);
      assert.ok(cta.top > height * 0.8 && credits.top > height * 0.8, `${label}: bottom controls are not at the bottom`);
      if (!allowPageScroll) assert.equal(info.scrollHeight, height, `${label}: desktop page should fit one screen`);
      for (const selector of ['.hero', '.message-board', '#platform-options', '.guide-cta', '.credits-trigger', '.privacy-link']) {
        if (!allowPageScroll) assert.ok(info.rects[selector].insideViewport, `${label}: ${selector} outside viewport: ${JSON.stringify(info.rects[selector])}`);
      }
    } else {
      assert.equal(info.footerPosition, 'relative', `${label}: footer should follow the content when stacked`);
      const hero = info.rects['.hero'];
      const board = info.rects['.message-board'];
      const footer = info.rects['.scene-footer'];
      const cta = info.rects['.guide-cta'];
      const credits = info.rects['.credits-trigger'];
      const privacy = info.rects['.privacy-link'];
      assert.ok(Math.abs(hero.cx - width / 2) <= 1.5, `${label}: hero is not centred when stacked`);
      assert.ok(Math.abs(board.cx - width / 2) <= 1.5, `${label}: message board is not centred when stacked`);
      assert.ok(hero.bottom <= board.top + 0.5, `${label}: message board should follow the hero`);
      assert.ok(board.bottom <= footer.top + 1, `${label}: footer should follow the message board`);
      assert.ok(privacy.left >= credits.right + 1, `${label}: legal links overlap`);
      assert.ok(cta.left >= privacy.right + 1, `${label}: footer controls overlap`);
      assert.ok(cta.right <= width - 8 && credits.left >= 8 && privacy.right <= width - 8, `${label}: footer controls leave the viewport horizontally`);
      if (allowPageScroll) assert.ok(info.scrollHeight >= height - 1, `${label}: short page did not keep its viewport height`);
      else assert.equal(info.scrollHeight, height, `${label}: stacked layout should fit one screen`);
    }
    if (menu.open) {
      assert.ok(
        menu.innerScrollHeight <= menu.innerClientHeight + 1 || allowInnerScroll,
        `${label}: unexpected internal scroll`
      );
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
    const titleLines = new Set(Array.from(range.getClientRects()).filter(r => r.width > 0).map(r => Math.round(r.top))).size;
    const mapImage = document.querySelector('.scene__map-image');
    const guideCta = document.querySelector('.guide-cta');
    const guideIconHref = guideCta.querySelector('.guide-cta__icon use');
    return {
      title: document.title,
      canonicalHref: document.querySelector('link[rel="canonical"]')?.href || '',
      ogUrl: document.querySelector('meta[property="og:url"]')?.content || '',
      h1: h1.innerText.replace(/\\s+/g, ' ').trim(),
      titleLineCount: titleLines,
      titleWhiteSpace: css('.wordmark').whiteSpace,
      fonts: {
        cinzel: document.fonts.check('700 16px "Cinzel"'),
        barlow: document.fonts.check('400 16px "Barlow"'),
        barlowSC: document.fonts.check('600 16px "Barlow Semi Condensed"'),
        crimson: document.fonts.check('400 16px "Crimson Text"')
      },
      mapImage: {
        currentSrc: (mapImage.currentSrc || '').split('/').pop(),
        naturalWidth: mapImage.naturalWidth,
        naturalHeight: mapImage.naturalHeight,
        objectFit: getComputedStyle(mapImage).objectFit,
        pictureTransform: css('.scene__map-picture').transform
      },
      phaseBarText: document.querySelector('.phase-bar').textContent.replace(/\\s+/g, ' ').trim(),
      messageBoard: {
        title: document.getElementById('message-board-title').textContent.trim(),
        lead: document.querySelector('.message-board__lead').textContent.trim(),
        body: document.querySelector('.message-board__body').textContent.trim(),
        stats: Array.from(document.querySelectorAll('.message-board__stats strong')).map(e => e.textContent),
        statLabels: Array.from(document.querySelectorAll('.message-board__stats span')).map(e => e.textContent)
      },
      metaDescriptions: [
        document.querySelector('meta[name="description"]')?.content || '',
        document.querySelector('meta[property="og:description"]')?.content || '',
        document.querySelector('meta[name="twitter:description"]')?.content || ''
      ],
      guideCta: {
        href: guideCta.getAttribute('href'),
        target: guideCta.getAttribute('target'),
        rel: guideCta.getAttribute('rel'),
        ariaLabel: guideCta.getAttribute('aria-label'),
        visibleText: guideCta.innerText.replace(/\\s+/g, ' ').trim(),
        iconHref: guideIconHref ? guideIconHref.getAttribute('href') : null,
        imageCount: guideCta.querySelectorAll('img').length
      },
      hasItchReference: /itch\\.io/i.test(document.documentElement.innerHTML),
      hasStaticDownloadHref: !!document.querySelector('a[href*="downloads/PaperAlliances"]'),
      hasOfflineToast: !!document.getElementById('toast'),
      hasCreditsTrigger: !!document.querySelector('[data-open-credits]'),
      privacyLink: (() => {
        const link = document.querySelector('.privacy-link');
        return link ? { href: link.getAttribute('href'), text: link.textContent.trim(), ariaLabel: link.getAttribute('aria-label') } : null;
      })(),
      imgElements: document.images.length,
      linkCount: document.querySelectorAll('a').length,
      buttonCount: document.querySelectorAll('button').length,
      duplicateIds: (() => { const ids = {}; document.querySelectorAll('[id]').forEach(e => ids[e.id] = (ids[e.id] || 0) + 1); return Object.entries(ids).filter(([, n]) => n > 1); })(),
      idleAnimationsBeforeOpen: document.getAnimations().filter(a => a.playState === 'running').length,
      summaryState: document.querySelector('[data-release-summary]').dataset.state,
      summaryChannel: document.querySelector('[data-release-summary]').dataset.channel,
      summaryText: document.querySelector('[data-release-summary-text]').textContent.replace(/\\s+/g, ' ').trim()
    };
  })()`);
  assert.equal(results.checks.desktopInitial.titleLineCount, 1);
  assert.equal(results.checks.desktopInitial.h1, 'PAPER ALLIANCES');
  assert.equal(results.checks.desktopInitial.canonicalHref, 'https://paper-alliances.com/');
  assert.equal(results.checks.desktopInitial.ogUrl, 'https://paper-alliances.com/');
  assert.ok(results.checks.desktopInitial.fonts.cinzel);
  assert.ok(results.checks.desktopInitial.fonts.barlow);
  assert.ok(results.checks.desktopInitial.fonts.barlowSC);
  assert.ok(results.checks.desktopInitial.fonts.crimson);
  assert.equal(results.checks.desktopInitial.mapImage.currentSrc, 'map-1901.webp');
  assert.equal(results.checks.desktopInitial.mapImage.naturalWidth, 3840);
  assert.equal(results.checks.desktopInitial.mapImage.naturalHeight, 2160);
  assert.equal(results.checks.desktopInitial.mapImage.objectFit, 'cover');
  assert.equal(results.checks.desktopInitial.phaseBarText, 'Spring 1901');
  assert.equal(results.checks.desktopInitial.messageBoard.title, 'Message Board');
  assert.match(results.checks.desktopInitial.messageBoard.lead, /Seven powers wake to the spring of 1901/);
  assert.match(results.checks.desktopInitial.messageBoard.lead, /thirty-four supply centres/);
  assert.match(results.checks.desktopInitial.messageBoard.body, /Sandbox with all seven cabinets/);
  assert.match(results.checks.desktopInitial.messageBoard.body, /online with seven players/);
  assert.deepEqual(results.checks.desktopInitial.messageBoard.stats, ['7', '34', '7']);
  assert.deepEqual(results.checks.desktopInitial.messageBoard.statLabels, ['Powers', 'Centres', 'Players']);
  for (const description of results.checks.desktopInitial.metaDescriptions) {
    assert.match(description, /thirty-four supply centres/i, 'meta description should state 34 supply centres');
    assert.doesNotMatch(description, /Linux|macOS|eighteen supply centres/i, 'meta description should match the Windows-only demo');
  }
  assert.deepEqual(results.checks.desktopInitial.guideCta, {
    href: 'how-to-play.html',
    target: null,
    rel: null,
    ariaLabel: 'How to play Paper Alliances',
    visibleText: 'HOW TO PLAY',
    iconHref: '#i-open-book',
    imageCount: 0,
  });
  assert.equal(results.checks.desktopInitial.hasItchReference, false, 'landing page should have no itch.io references');
  assert.equal(results.checks.desktopInitial.hasStaticDownloadHref, false);
  assert.equal(results.checks.desktopInitial.hasOfflineToast, false);
  assert.deepEqual(results.checks.desktopInitial.privacyLink, {
    href: 'privacy.html',
    text: 'Privacy',
    ariaLabel: 'Privacy policy',
  });
  assert.deepEqual(results.checks.desktopInitial.duplicateIds, []);
  assert.equal(results.checks.desktopInitial.summaryState, 'ready');
  assert.equal(results.checks.desktopInitial.summaryChannel, 'release');
  assert.equal(results.checks.desktopInitial.summaryText, 'Released 2 hours ago');
  await checkComposition('desktop-closed', { desktop: true });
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

  // Opening with a real mouse click: the map zooms, the list reveals, the HUD stays still.
  results.checks.zoomBefore = await cdp.eval(`(() => {
    const pic = document.querySelector('.scene__map-picture');
    const fog = document.querySelector('.scene__fog');
    const fogStyle = getComputedStyle(fog);
    const toggleStyle = getComputedStyle(document.getElementById('download-toggle'));
    const board = document.querySelector('.message-board').getBoundingClientRect();
    return {
      scale: new DOMMatrixReadOnly(getComputedStyle(pic).transform).a,
      fogOpacity: parseFloat(fogStyle.opacity),
      fogScale: new DOMMatrixReadOnly(fogStyle.transform).a,
      buttonScale: toggleStyle.transform === 'none' ? 1 : new DOMMatrixReadOnly(toggleStyle.transform).a,
      sceneOpen: document.querySelector('[data-scene]').classList.contains('is-download-open'),
      board: { left: +board.left.toFixed(1), top: +board.top.toFixed(1), width: +board.width.toFixed(1), height: +board.height.toFixed(1) }
    };
  })()`);
  assert.ok(Math.abs(results.checks.zoomBefore.scale - 1.012) < 0.0005);
  assert.ok(results.checks.zoomBefore.fogOpacity > 0.94, 'fog should be visible while Download is closed');
  assert.ok(Math.abs(results.checks.zoomBefore.fogScale - 1.005) < 0.001);
  assert.ok(Math.abs(results.checks.zoomBefore.buttonScale - 1) < 0.001);
  assert.equal(results.checks.zoomBefore.sceneOpen, false);
  await clickSelector('#download-toggle');
  await sleep(160);
  results.checks.openingMid = await menuState();
  results.checks.zoomMid = await cdp.eval(`new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.scene__map-picture')).transform).a`);
  await shot('desktop-opening.png');
  await waitForMenu(true);
  await waitFor(cdp, `(() => {
    const map = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.scene__map-picture')).transform).a;
    const f = getComputedStyle(document.querySelector('.scene__fog'));
    return Math.abs(map - 1.14) < 0.0005 && parseFloat(f.opacity) < 0.005 && new DOMMatrixReadOnly(f.transform).a > 1.235;
  })()`);
  results.checks.menuOpen = await menuState();
  assert.deepEqual(results.checks.menuOpen.groups, ['windows', 'linux', 'macos']);
  assert.deepEqual(results.checks.menuOpen.labels, ['Windows x64', 'Linux x64', 'macOS Universal']);
  assert.deepEqual(results.checks.menuOpen.versions, ['v1.2.3', 'v1.2.3', 'v1.2.3']);
  assert.deepEqual(results.checks.menuOpen.devBadges, []);
  assert.deepEqual(results.checks.menuOpen.metas, ['ZIP · 1.23 GB', 'TAR.GZ · 1 GB', 'DMG · 1.1 GB']);
  assert.deepEqual(results.checks.menuOpen.recommended, ['windows']);
  assert.deepEqual(results.checks.menuOpen.badges, ['Your device']);
  assert.equal(results.checks.menuOpen.missing, '');
  assert.ok(results.checks.menuOpen.hrefs.every((href) => href.startsWith('https://github.com/AlzeLemon/PaperAlliancesSite/releases/download/')));
  assert.match(results.checks.menuOpen.ariaLabels[0], /Download PaperAlliances-Windows-x64\.zip — Paper Alliances v1\.2\.3, Windows x64 ZIP, 1\.23 GB, released 2 hours ago\./);
  assert.ok(results.checks.menuOpen.hrefs.every((href) => !href.includes('DiplomacyGame')), 'download links must point at the mirror, never the private repo');
  assert.ok(results.checks.menuOpen.opacities.every((opacity) => opacity === '1'));
  results.checks.zoomOpen = await cdp.eval(`(() => {
    const pic = document.querySelector('.scene__map-picture');
    const fogStyle = getComputedStyle(document.querySelector('.scene__fog'));
    const toggleStyle = getComputedStyle(document.getElementById('download-toggle'));
    const board = document.querySelector('.message-board').getBoundingClientRect();
    return {
      scale: new DOMMatrixReadOnly(getComputedStyle(pic).transform).a,
      fogOpacity: parseFloat(fogStyle.opacity),
      fogScale: new DOMMatrixReadOnly(fogStyle.transform).a,
      buttonScale: new DOMMatrixReadOnly(toggleStyle.transform).a,
      sceneOpen: document.querySelector('[data-scene]').classList.contains('is-download-open'),
      board: { left: +board.left.toFixed(1), top: +board.top.toFixed(1), width: +board.width.toFixed(1), height: +board.height.toFixed(1) }
    };
  })()`);
  assert.ok(results.checks.zoomMid > results.checks.zoomBefore.scale + 0.002, 'map scale should be moving mid-transition');
  assert.ok(results.checks.zoomMid < results.checks.zoomOpen.scale - 0.001, 'map should not have snapped to full zoom');
  assert.ok(Math.abs(results.checks.zoomOpen.scale - 1.14) < 0.0005);
  assert.ok(results.checks.zoomOpen.fogOpacity < 0.005, 'fog should be gone while the download list is open');
  assert.ok(Math.abs(results.checks.zoomOpen.fogScale - 1.24) < 0.002, 'fog should zoom outward as it disappears');
  assert.ok(Math.abs(results.checks.zoomOpen.buttonScale - 1.06) < 0.002, 'Download button should enlarge while open');
  assert.equal(results.checks.zoomOpen.sceneOpen, true);
  assert.deepEqual(results.checks.zoomOpen.board, results.checks.zoomBefore.board, 'HUD panels must not move with the map');
  results.checks.desktopOpenLayout = await checkComposition('desktop-open', { desktop: true });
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
  await waitFor(cdp, `(() => {
    const pic = document.querySelector('.scene__map-picture');
    const map = new DOMMatrixReadOnly(getComputedStyle(pic).transform).a;
    const f = getComputedStyle(document.querySelector('.scene__fog'));
    const t = getComputedStyle(document.getElementById('download-toggle'));
    const ts = t.transform === 'none' ? 1 : new DOMMatrixReadOnly(t.transform).a;
    return Math.abs(map - 1.012) < 0.0005 && parseFloat(f.opacity) > 0.94 && Math.abs(new DOMMatrixReadOnly(f.transform).a - 1.005) < 0.001 && Math.abs(ts - 1) < 0.002;
  })()`);
  results.checks.zoomAfterClose = await cdp.eval(`(() => {
    const f = getComputedStyle(document.querySelector('.scene__fog'));
    const t = getComputedStyle(document.getElementById('download-toggle'));
    return { scale: new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.scene__map-picture')).transform).a, fogOpacity: parseFloat(f.opacity), fogScale: new DOMMatrixReadOnly(f.transform).a, buttonScale: t.transform === 'none' ? 1 : new DOMMatrixReadOnly(t.transform).a, sceneOpen: document.querySelector('[data-scene]').classList.contains('is-download-open') };
  })()`);
  assert.ok(Math.abs(results.checks.zoomAfterClose.scale - 1.012) < 0.0005);
  assert.ok(results.checks.zoomAfterClose.fogOpacity > 0.94);
  assert.ok(Math.abs(results.checks.zoomAfterClose.fogScale - 1.005) < 0.001);
  assert.ok(Math.abs(results.checks.zoomAfterClose.buttonScale - 1) < 0.002);
  assert.equal(results.checks.zoomAfterClose.sceneOpen, false);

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
  await clickPoint(1000, 700);
  await waitForMenu(false);
  assert.equal((await menuState()).open, false);

  // At 1440 x 900 the desktop composition fits; wheel gestures leave the page at 0.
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

  // Screenshot lightbox: tap a gallery image, show the full version, close.
  await clickSelector('[data-gallery-open]');
  await sleep(400);
  results.checks.galleryOpen = await cdp.eval(`(() => {
    const d = document.getElementById('gallery-dialog');
    const img = d.querySelector('[data-gallery-image]');
    const r = d.getBoundingClientRect();
    return {
      open: d.open,
      modal: d.matches(':modal'),
      src: img.getAttribute('src'),
      naturalWidth: img.naturalWidth,
      caption: d.querySelector('[data-gallery-caption]').textContent,
      shots: document.querySelectorAll('[data-gallery-open]').length,
      fits: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth
    };
  })()`);
  assert.equal(results.checks.galleryOpen.open, true);
  assert.equal(results.checks.galleryOpen.modal, true);
  assert.match(results.checks.galleryOpen.src || '', /assets\/img\/gallery\/cabinet\.webp$/);
  assert.equal(results.checks.galleryOpen.naturalWidth, 1920);
  assert.equal(results.checks.galleryOpen.caption, 'Cabinet orders — France, Spring 1901');
  assert.equal(results.checks.galleryOpen.shots, 5);
  assert.equal(results.checks.galleryOpen.fits, true);
  await shot('desktop-gallery.png');
  await pressKey('Escape', 'Escape', 27);
  await sleep(250);
  assert.equal(await cdp.eval(`document.getElementById('gallery-dialog').open`), false);

  // Reduced motion: no running reveal animation, links immediately visible.
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await sleep(100);
  await cdp.eval(`document.getElementById('download-toggle').click()`);
  await waitForMenu(true);
  results.checks.reducedMotion = await cdp.eval(`(() => {
    const fog = getComputedStyle(document.querySelector('.scene__fog'));
    const toggle = getComputedStyle(document.getElementById('download-toggle'));
    return {
      open: document.querySelector('[data-download-menu]').classList.contains('is-open'),
      running: document.getAnimations().filter(a => a.playState === 'running').length,
      opacity: getComputedStyle(document.querySelector('[data-download-link]')).opacity,
      mapScale: new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.scene__map-picture')).transform).a,
      fogOpacity: parseFloat(fog.opacity),
      fogScale: new DOMMatrixReadOnly(fog.transform).a,
      buttonScale: new DOMMatrixReadOnly(toggle.transform).a
    };
  })()`);
  assert.equal(results.checks.reducedMotion.running, 0);
  assert.equal(results.checks.reducedMotion.opacity, '1');
  assert.ok(Math.abs(results.checks.reducedMotion.mapScale - 1.14) < 0.0005);
  assert.ok(results.checks.reducedMotion.fogOpacity < 0.005);
  assert.ok(Math.abs(results.checks.reducedMotion.fogScale - 1.24) < 0.002);
  assert.ok(Math.abs(results.checks.reducedMotion.buttonScale - 1.06) < 0.002);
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
  assert.equal(results.checks.noDownloadsState.summary, 'Released 2 hours ago');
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

  // Pre-release fallback: a dev build is usable but unmistakably labelled.
  await setControl({
    manifest: makeReadyManifest(Date.now(), {
      version: '0.1dev',
      tag: 'v0.1dev',
      prerelease: true,
      releaseUrl: 'https://github.com/AlzeLemon/PaperAlliancesSite/releases/tag/game-r486877700-dev',
      downloads: [
        asset('windows', 'x64', 'ZIP', 'Paper-Alliances-Windows-x64.zip', 1296485606, 'game-r486877700-dev'),
      ],
    }),
  });
  await load();
  await clickSelector('#download-toggle');
  await waitForMenu(true);
  results.checks.devBuildState = await menuState();
  assert.equal(results.checks.devBuildState.summaryState, 'ready');
  assert.equal(results.checks.devBuildState.summaryChannel, 'dev');
  assert.equal(results.checks.devBuildState.summary, 'Released 2 hours ago');
  assert.deepEqual(results.checks.devBuildState.groups, ['windows']);
  assert.deepEqual(results.checks.devBuildState.labels, ['Windows x64']);
  assert.deepEqual(results.checks.devBuildState.versions, ['v0.1dev']);
  assert.deepEqual(results.checks.devBuildState.devBadges, ['Dev build']);
  assert.deepEqual(results.checks.devBuildState.metas, ['ZIP · 1.21 GB']);
  assert.deepEqual(results.checks.devBuildState.badges, ['Your device']);
  assert.equal(results.checks.devBuildState.hrefs.length, 1);
  assert.match(
    results.checks.devBuildState.ariaLabels[0],
    /Download Paper-Alliances-Windows-x64\.zip — Paper Alliances v0\.1dev development build, Windows x64 ZIP, 1\.21 GB, released 2 hours ago\./
  );
  await shot('desktop-dev-build.png');
  await clickSelector('#download-toggle');
  await waitForMenu(false);

  // The inline version + dev badge must also fit at the tightest phone width.
  for (const [vw, vh, name] of [[390, 844, 'mobile-dev'], [320, 568, 'tiny-dev']]) {
    await viewport(vw, vh, true);
    await load();
    await clickSelector('#download-toggle');
    await waitForMenu(true);
    const smallDev = await menuState();
    assert.deepEqual(smallDev.versions, ['v0.1dev']);
    assert.deepEqual(smallDev.devBadges, ['Dev build']);
    const row = await cdp.eval(`(() => {
      const link = document.querySelector('[data-download-link]');
      const r = (sel) => { const b = link.querySelector(sel).getBoundingClientRect(); return { left: +b.left.toFixed(1), right: +b.right.toFixed(1), top: +b.top.toFixed(1), bottom: +b.bottom.toFixed(1) }; };
      const b = link.getBoundingClientRect();
      return { button: { left: +b.left.toFixed(1), right: +b.right.toFixed(1) }, label: r('.ui-button__label'), version: r('.ui-button__version'), meta: r('.ui-button__meta'), arrow: r('.ui-button__arrow'), scrollWidth: link.scrollWidth, clientWidth: link.clientWidth };
    })()`);
    results.checks[`${name}InlineFit`] = row;
    assert.ok(row.label.right <= row.version.left + 1, `${name}: version is not after Windows x64`);
    assert.ok(row.version.right <= row.meta.left + 1, `${name}: version is not before ZIP/size meta`);
    assert.ok(row.meta.right <= row.arrow.left + 1, `${name}: size meta is not before the arrow`);
    assert.ok(row.label.left >= row.button.left && row.arrow.right <= row.button.right, `${name}: download row overflows its button`);
    assert.ok(row.scrollWidth <= row.clientWidth + 1, `${name}: download row has horizontal overflow`);
    await shot(`${name}.png`);
    await clickSelector('#download-toggle');
    await waitForMenu(false);
  }
  await viewport(1440, 900, false);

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
  async function responsive(width, height, mobile, name, options = {}) {
    const {
      closedMayScroll = false,
      openMayScroll = false,
      allowInnerScroll = false,
    } = options;
    const desktop = width > 980;
    await viewport(width, height, mobile);
    await resetControl();
    await load();
    const closed = await checkComposition(`${name}-closed`, { desktop, allowPageScroll: closedMayScroll });
    await shot(`${name}-closed.png`);
    await clickSelector('#download-toggle');
    await waitForMenu(true);
    await waitFor(cdp, `Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.scene__map-picture')).transform).a - 1.14) < 0.0005`);
    const open = await checkComposition(`${name}-open`, {
      desktop,
      allowPageScroll: openMayScroll,
      allowInnerScroll,
    });
    open.menu = await menuState();
    assert.ok(open.map.scale > 1.13, `${name}: map did not zoom when the menu opened`);
    await shot(`${name}-open.png`);

    if (!desktop && open.scrollHeight > height + 1) {
      await cdp.eval(`window.scrollTo(0, document.documentElement.scrollHeight)`);
      await sleep(140);
      const bottom = await cdp.eval(`(() => {
        const m = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1) }; };
        return { scrollY: window.scrollY, bar: m('.phase-bar'), footer: m('.scene-footer'), cta: m('.guide-cta'), credits: m('.credits-trigger'), privacy: m('.privacy-link') };
      })()`);
      results.checks[`responsive_${name}_bottom`] = bottom;
      assert.ok(bottom.scrollY > 0, `${name}: could not scroll to the end`);
      assert.ok(Math.abs(bottom.bar.top) <= 0.5, `${name}: fixed phase bar scrolled away`);
      for (const key of ['footer', 'cta', 'credits', 'privacy']) {
        assert.ok(bottom[key].top >= -1 && bottom[key].bottom <= height + 1, `${name}: ${key} is unreachable at page bottom`);
      }
      await shot(`${name}-bottom.png`);
      await cdp.eval(`window.scrollTo(0, 0)`);
      await sleep(100);
    }
    await clickSelector('#download-toggle');
    await waitForMenu(false);
    return { closed, open };
  }

  await responsive(1920, 1080, false, 'wide');
  await responsive(1366, 768, false, 'laptop', { allowInnerScroll: true });
  await responsive(1280, 720, false, 'laptop-short', { allowInnerScroll: true });
  await responsive(390, 844, true, 'mobile', { closedMayScroll: true, openMayScroll: true });
  await responsive(360, 640, true, 'small-phone', { closedMayScroll: true, openMayScroll: true, allowInnerScroll: true });
  await responsive(320, 568, true, 'tiny-phone', { closedMayScroll: true, openMayScroll: true, allowInnerScroll: true });
  await responsive(844, 390, false, 'landscape', { closedMayScroll: true, openMayScroll: true, allowInnerScroll: true });
  await responsive(1024, 768, false, 'mid-desktop', { allowInnerScroll: true });

  console.log('→ overflow list scrolls internally while the page stays still');
  await viewport(1440, 900, false);
  await resetControl();
  await setControl({ manifest: makeManyManifest(Date.now()) });
  await load();
  await clickSelector('#download-toggle');
  await waitForMenu(true);
  await waitFor(cdp, `Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.scene__map-picture')).transform).a - 1.14) < 0.0005`);
  results.checks.manyManifest = await checkComposition('desktop-many', { desktop: true, allowInnerScroll: true });
  results.checks.manyMenu = await menuState();
  assert.ok(results.checks.manyMenu.innerScrollHeight > results.checks.manyMenu.innerClientHeight, 'many manifest should overflow its list');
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
  await clickSelector('#download-toggle');
  await waitForMenu(false);

  console.log('→ privacy policy');
  const privacyViewports = [
    { width: 1440, height: 900, mobile: false, name: 'desktop' },
    { width: 390, height: 844, mobile: true, name: 'mobile' },
    { width: 320, height: 568, mobile: true, name: 'tiny' },
  ];
  const expectedPolicyHeadings = [
    'Scope',
    'Information we collect',
    'Online multiplayer',
    'How we use information',
    'Cookies and browser storage',
    'Downloads and third-party services',
    'Retention and security',
    'Your rights and choices',
    "Children's privacy",
    'Changes to this policy',
    'Contact',
  ];

  for (const { width, height, mobile, name } of privacyViewports) {
    await viewport(width, height, mobile);
    await load({ waitForSummary: false, pathname: 'privacy.html' });
    const info = await cdp.eval(`(() => {
      const doc = document.querySelector('.paper-document');
      const r = doc.getBoundingClientRect();
      const bar = document.querySelector('.phase-bar').getBoundingClientRect();
      const back = document.querySelector('.paper-nav__home');
      const image = document.querySelector('.scene__map-image');
      const outOfBounds = Array.from(doc.querySelectorAll('h1, h2, p, li, a, time, code'))
        .filter(el => {
          const b = el.getBoundingClientRect();
          return b.left < r.left - 1 || b.right > r.right + 1;
        })
        .map(el => el.tagName + ': ' + el.textContent.replace(/\\s+/g, ' ').trim().slice(0, 60));
      return {
        title: document.title,
        canonicalHref: document.querySelector('link[rel="canonical"]')?.href || '',
        ogUrl: document.querySelector('meta[property="og:url"]')?.content || '',
        ogImage: document.querySelector('meta[property="og:image"]')?.content || '',
        twitterCard: document.querySelector('meta[name="twitter:card"]')?.content || '',
        h1: document.querySelector('h1').textContent.trim(),
        updated: document.querySelector('.paper-document__updated').textContent.replace(/\\s+/g, ' ').trim(),
        updatedDate: document.querySelector('time').getAttribute('datetime'),
        sectionHeadings: Array.from(doc.querySelectorAll('.paper-document__body h2')).map(el => el.textContent.trim()),
        summary: document.querySelector('.paper-summary').textContent.replace(/\\s+/g, ' ').trim(),
        externalLinks: Array.from(doc.querySelectorAll('a[href^="https://"]')).map(a => a.getAttribute('href')),
        internalLinks: Array.from(doc.querySelectorAll('a[href^="#"]')).map(a => a.getAttribute('href')),
        contactLinks: Array.from(doc.querySelectorAll('a[href^="mailto:"]')).map(a => a.getAttribute('href')),
        contactText: doc.querySelector('[aria-labelledby="contact"]').textContent.replace(/\\s+/g, ' ').trim(),
        onlineText: doc.querySelector('[aria-labelledby="online-multiplayer"]').textContent.replace(/\\s+/g, ' ').trim(),
        downloadsText: doc.querySelector('[aria-labelledby="downloads-and-third-parties"]').textContent.replace(/\\s+/g, ' ').trim(),
        retentionText: doc.querySelector('[aria-labelledby="retention-and-security"]').textContent.replace(/\\s+/g, ' ').trim(),
        backHref: back.getAttribute('href'),
        backText: back.textContent.replace(/\\s+/g, ' ').trim(),
        documentRect: { top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1), width: +r.width.toFixed(1) },
        topBar: { top: +bar.top.toFixed(1), bottom: +bar.bottom.toFixed(1), text: document.querySelector('.phase-bar').textContent.replace(/\\s+/g, ' ').trim() },
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        docOverflow: doc.scrollWidth - doc.clientWidth,
        textOutOfBounds: outOfBounds,
        mapLoaded: image.complete && image.naturalWidth > 0,
        scriptCount: document.scripts.length,
        failedFonts: Array.from(document.fonts).filter(face => face.status === 'error').map(face => face.family)
      };
    })()`);
    results.checks[`privacy_${name}`] = info;
    assert.equal(info.title, 'Privacy Policy — Paper Alliances', `${name}: privacy title`);
    assert.equal(info.canonicalHref, 'https://paper-alliances.com/privacy', `${name}: privacy canonical URL`);
    assert.equal(info.ogUrl, 'https://paper-alliances.com/privacy', `${name}: privacy og:url`);
    assert.equal(info.ogImage, 'https://paper-alliances.com/og-image.jpg', `${name}: privacy share image`);
    assert.equal(info.twitterCard, 'summary_large_image', `${name}: privacy Twitter card`);
    assert.equal(info.h1, 'Privacy Policy', `${name}: privacy heading`);
    assert.equal(info.updated, 'Last updated 27 December 2026', `${name}: updated date`);
    assert.equal(info.updatedDate, '2026-12-27', `${name}: machine-readable date`);
    assert.deepEqual(info.sectionHeadings, expectedPolicyHeadings, `${name}: policy sections`);
    assert.match(info.summary, /no accounts, forms, analytics/, `${name}: summary`);
    for (const href of [
      'https://www.cloudflare.com/privacypolicy/',
      'https://www.cloudflare.com/cookie-policy/',
      'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement',
    ]) {
      assert.ok(info.externalLinks.includes(href), `${name}: missing policy link ${href}`);
    }
    assert.ok(info.externalLinks.every(href => !/itch\.io/i.test(href)), `${name}: policy should not link to itch.io`);
    assert.deepEqual(info.internalLinks, ['#cookies-and-storage', '#contact'], `${name}: internal policy links`);
    assert.deepEqual(info.contactLinks, ['mailto:contact@paper-alliances.com'], `${name}: privacy contact email`);
    assert.match(info.contactText, /contact@paper-alliances\.com/, `${name}: contact section should show the email`);
    assert.match(info.onlineText, /player name/, `${name}: online policy should name stored player names`);
    assert.match(info.onlineText, /salted hashes/, `${name}: online policy should explain password storage`);
    assert.match(info.onlineText, /visible only to their members/, `${name}: online policy should explain chat visibility`);
    assert.match(info.downloadsText, /title screen automatically checks for a newer version/i, `${name}: policy should mention the automatic version check on the title screen`);
    assert.match(info.retentionText, /30 days/, `${name}: online policy should state active-match retention`);
    assert.match(info.retentionText, /finished match is retained for 7 days after its last activity/i, `${name}: online policy should state finished-match retention from last activity`);
    assert.doesNotMatch(info.retentionText, /7 days after completion/i, `${name}: finished-match retention must not run from completion`);
    assert.match(info.retentionText, /Expired rooms are no longer served/, `${name}: online policy should explain expiry`);
    assert.equal(info.backHref, './', `${name}: back link target`);
    assert.equal(info.backText, 'Back to Paper Alliances', `${name}: back link text`);
    assert.equal(info.topBar.text, 'Privacy Policy', `${name}: document top bar`);
    assert.ok(info.documentRect.top >= info.topBar.bottom, `${name}: policy starts under the top bar`);
    assert.ok(info.documentRect.left >= -0.5 && info.documentRect.right <= width + 0.5, `${name}: policy leaves the viewport horizontally`);
    assert.equal(info.scrollWidth, width, `${name}: policy document width changed`);
    assert.ok(info.docOverflow <= 1, `${name}: policy content overflows its paper panel`);
    assert.deepEqual(info.textOutOfBounds, [], `${name}: policy text is clipped`);
    assert.equal(info.mapLoaded, true, `${name}: privacy background map did not load`);
    assert.equal(info.scriptCount, 0, `${name}: privacy page should not need JavaScript`);
    assert.deepEqual(info.failedFonts, [], `${name}: privacy fonts failed`);
    await shot(`privacy-${name}.png`);

    await cdp.eval(`document.querySelector('.paper-document a[href="#contact"]').click()`);
    await sleep(140);
    const anchor = await cdp.eval(`(() => {
      const heading = document.querySelector('#contact').getBoundingClientRect();
      const bar = document.querySelector('.phase-bar').getBoundingClientRect();
      return { hash: location.hash, scrollY: window.scrollY, headingTop: +heading.top.toFixed(1), barBottom: +bar.bottom.toFixed(1) };
    })()`);
    results.checks[`privacy_${name}_anchor`] = anchor;
    assert.equal(anchor.hash, '#contact', `${name}: Contact link did not navigate to its section`);
    assert.ok(anchor.scrollY > 0, `${name}: Contact link did not scroll`);
    assert.ok(anchor.headingTop >= anchor.barBottom, `${name}: Contact heading is hidden behind the fixed header`);

    await cdp.eval(`window.scrollTo(0, document.documentElement.scrollHeight)`);
    await sleep(140);
    const bottom = await cdp.eval(`(() => {
      const r = document.querySelector('.paper-nav__home').getBoundingClientRect();
      return {
        scrollY: window.scrollY,
        maxScrollY: document.documentElement.scrollHeight - innerHeight,
        back: { top: +r.top.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1), left: +r.left.toFixed(1) }
      };
    })()`);
    results.checks[`privacy_${name}_bottom`] = bottom;
    assert.ok(bottom.scrollY > 0, `${name}: privacy policy did not scroll`);
    assert.ok(bottom.scrollY >= bottom.maxScrollY - 1, `${name}: could not reach the end of the privacy policy`);
    assert.ok(bottom.back.left >= 8 && bottom.back.right <= width - 8, `${name}: back link leaves the viewport horizontally`);
    assert.ok(bottom.back.top >= 0 && bottom.back.bottom <= height + 1, `${name}: back link is not reachable at the end of the policy`);
    await shot(`privacy-${name}-bottom.png`);
  }

  async function inspectPaperPage(pathname) {
    await load({ waitForSummary: false, pathname });
    return cdp.eval(`(() => {
      const doc = document.querySelector('.paper-document');
      const r = doc.getBoundingClientRect();
      const bar = document.querySelector('.phase-bar').getBoundingClientRect();
      const image = document.querySelector('.scene__map-image');
      const outOfBounds = Array.from(doc.querySelectorAll('h1, h2, h3, p, li, a, time, code, th, td, kbd, strong, em'))
        .filter(el => {
          const b = el.getBoundingClientRect();
          return b.left < r.left - 1 || b.right > r.right + 1;
        })
        .map(el => el.tagName + ': ' + el.textContent.replace(/\\s+/g, ' ').trim().slice(0, 60));
      const tableWrap = doc.querySelector('.guide-table-wrap');
      const emailButton = doc.querySelector('.report-email__link');
      return {
        title: document.title,
        canonicalHref: document.querySelector('link[rel="canonical"]')?.href || '',
        ogUrl: document.querySelector('meta[property="og:url"]')?.content || '',
        ogImage: document.querySelector('meta[property="og:image"]')?.content || '',
        twitterCard: document.querySelector('meta[name="twitter:card"]')?.content || '',
        h1: document.querySelector('h1').textContent.replace(/\\s+/g, ' ').trim(),
        topBar: { top: +bar.top.toFixed(1), bottom: +bar.bottom.toFixed(1), text: document.querySelector('.phase-bar').textContent.replace(/\\s+/g, ' ').trim() },
        sectionHeadings: Array.from(doc.querySelectorAll('.paper-document__body h2')).map(el => el.textContent.trim()),
        bodyText: doc.textContent.replace(/\\s+/g, ' ').trim(),
        documentRect: { top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1), width: +r.width.toFixed(1) },
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        docOverflow: doc.scrollWidth - doc.clientWidth,
        tableOverflow: tableWrap ? tableWrap.scrollWidth - tableWrap.clientWidth : 0,
        textOutOfBounds: outOfBounds,
        mapLoaded: image.complete && image.naturalWidth > 0,
        scriptCount: document.scripts.length,
        failedFonts: Array.from(document.fonts).filter(face => face.status === 'error').map(face => face.family),
        counts: {
          steps: doc.querySelectorAll('.guide-steps > li').length,
          modes: doc.querySelectorAll('.guide-mode').length,
          orders: doc.querySelectorAll('.guide-order').length,
          tableRows: doc.querySelectorAll('.guide-table tbody tr').length
        },
        links: Array.from(doc.querySelectorAll('a')).map(a => ({
          href: a.getAttribute('href'),
          text: a.textContent.replace(/\\s+/g, ' ').trim()
        })),
        navLinks: Array.from(document.querySelectorAll('.paper-nav__home')).map(a => ({
          href: a.getAttribute('href'),
          text: a.textContent.replace(/\\s+/g, ' ').trim()
        })),
        emailButton: emailButton ? {
          href: emailButton.getAttribute('href'),
          text: emailButton.textContent.trim(),
          fontSize: getComputedStyle(emailButton).fontSize
        } : null
      };
    })()`);
  }

  async function inspectBottomNav(width, height, { allowNoScroll = false } = {}) {
    await cdp.eval(`window.scrollTo(0, document.documentElement.scrollHeight)`);
    await sleep(140);
    const bottom = await cdp.eval(`(() => {
      const rect = el => { const r = el.getBoundingClientRect(); return { top: +r.top.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1), left: +r.left.toFixed(1) }; };
      return {
        scrollY: window.scrollY,
        maxScrollY: document.documentElement.scrollHeight - innerHeight,
        links: Array.from(document.querySelectorAll('.paper-nav__home')).map(rect)
      };
    })()`);
    if (!allowNoScroll || bottom.maxScrollY > 0) {
      assert.ok(bottom.scrollY > 0, 'content page did not scroll');
      assert.ok(bottom.scrollY >= bottom.maxScrollY - 1, 'could not reach the end of the content page');
    }
    assert.ok(bottom.links.length >= 1, 'missing bottom navigation');
    for (const link of bottom.links) {
      assert.ok(link.left >= 8 && link.right <= width - 8, 'bottom navigation leaves the viewport horizontally');
      assert.ok(link.top >= 0 && link.bottom <= height + 1, 'bottom navigation is not reachable at the end of the page');
    }
    return bottom;
  }

  const contentViewports = [
    { width: 1440, height: 900, mobile: false, name: 'desktop' },
    { width: 390, height: 844, mobile: true, name: 'mobile' },
    { width: 320, height: 568, mobile: true, name: 'tiny' },
  ];

  console.log('→ how to play');
  const expectedGuideHeadings = [
    'Choose your table',
    'Your first turn',
    'Orders at a glance',
    'Supply centres and victory',
    'Map controls',
    'Playing online',
    'Need a hand?',
  ];
  for (const { width, height, mobile, name } of contentViewports) {
    await viewport(width, height, mobile);
    const info = await inspectPaperPage('how-to-play.html');
    const fullText = info.bodyText;
    delete info.bodyText;
    results.checks[`guide_${name}`] = info;
    assert.equal(info.title, 'How to Play — Paper Alliances', `${name}: guide title`);
    assert.equal(info.canonicalHref, 'https://paper-alliances.com/how-to-play', `${name}: guide canonical URL`);
    assert.equal(info.ogUrl, 'https://paper-alliances.com/how-to-play', `${name}: guide og:url`);
    assert.equal(info.ogImage, 'https://paper-alliances.com/og-image.jpg', `${name}: guide share image`);
    assert.equal(info.twitterCard, 'summary_large_image', `${name}: guide Twitter card`);
    assert.equal(info.h1, 'How to Play', `${name}: guide heading`);
    assert.equal(info.topBar.text, 'How to Play', `${name}: guide top bar`);
    assert.deepEqual(info.sectionHeadings, expectedGuideHeadings, `${name}: guide sections`);
    assert.deepEqual(info.counts, { steps: 5, modes: 2, orders: 6, tableRows: 10 }, `${name}: guide components`);
    assert.match(fullText, /reach 18 of the board's 34 supply centres with a sole lead/i, `${name}: guide goal`);
    assert.match(fullText, /all seven cabinets active/i, `${name}: guide Sandbox rule`);
    assert.match(fullText, /Standard games require seven connected players/i, `${name}: guide multiplayer rule`);
    assert.match(fullText, /current demo is for Windows x64/i, `${name}: guide platform note`);
    assert.match(fullText, /Lobby chat is visible to everyone in the lobby/i, `${name}: guide chat visibility`);
    assert.doesNotMatch(fullText, /two to seven players|Pass and Play|eighteen supply centres/i, `${name}: removed inaccurate copy should not return`);
    for (const href of ['mailto:contact@paper-alliances.com', 'report.html', 'privacy.html']) {
      assert.ok(info.links.some(link => link.href === href), `${name}: guide missing link ${href}`);
    }
    assert.deepEqual(info.navLinks, [
      { href: './', text: 'Back to Paper Alliances' },
      { href: 'report.html', text: 'Report a problem' },
    ], `${name}: guide navigation`);
    assert.ok(info.documentRect.top >= info.topBar.bottom, `${name}: guide starts under the top bar`);
    assert.ok(info.documentRect.left >= -0.5 && info.documentRect.right <= width + 0.5, `${name}: guide leaves the viewport horizontally`);
    assert.equal(info.scrollWidth, width, `${name}: guide document width changed`);
    assert.ok(info.docOverflow <= 1, `${name}: guide content overflows its paper panel`);
    assert.ok(info.tableOverflow <= 1, `${name}: guide table scrolls sideways`);
    assert.deepEqual(info.textOutOfBounds, [], `${name}: guide text is clipped`);
    assert.equal(info.mapLoaded, true, `${name}: guide background map did not load`);
    assert.equal(info.scriptCount, 0, `${name}: guide should not need JavaScript`);
    assert.deepEqual(info.failedFonts, [], `${name}: guide fonts failed`);
    await shot(`guide-${name}.png`);
    await cdp.eval(`document.querySelector('#map-controls').scrollIntoView()`);
    await sleep(140);
    const controlsView = await cdp.eval(`(() => {
      const heading = document.querySelector('#map-controls').getBoundingClientRect();
      const bar = document.querySelector('.phase-bar').getBoundingClientRect();
      return { headingTop: +heading.top.toFixed(1), barBottom: +bar.bottom.toFixed(1), scrollY: window.scrollY };
    })()`);
    results.checks[`guide_${name}_controls`] = controlsView;
    assert.ok(controlsView.scrollY > 0, `${name}: could not scroll to the controls table`);
    assert.ok(controlsView.headingTop >= controlsView.barBottom, `${name}: controls heading is hidden behind the fixed header`);
    await shot(`guide-${name}-controls.png`);
    results.checks[`guide_${name}_bottom`] = await inspectBottomNav(width, height);
    await shot(`guide-${name}-bottom.png`);
  }

  console.log('→ report page');
  for (const { width, height, mobile, name } of contentViewports) {
    await viewport(width, height, mobile);
    const info = await inspectPaperPage('report.html');
    const fullText = info.bodyText;
    delete info.bodyText;
    results.checks[`report_${name}`] = info;
    assert.equal(info.title, 'Report a Bug — Paper Alliances', `${name}: report title`);
    assert.equal(info.canonicalHref, 'https://paper-alliances.com/report', `${name}: report canonical URL`);
    assert.equal(info.ogUrl, 'https://paper-alliances.com/report', `${name}: report og:url`);
    assert.equal(info.ogImage, 'https://paper-alliances.com/og-image.jpg', `${name}: report share image`);
    assert.equal(info.twitterCard, 'summary_large_image', `${name}: report Twitter card`);
    assert.equal(info.h1, 'Report a Bug', `${name}: report heading`);
    assert.equal(info.topBar.text, 'Report a Bug', `${name}: report top bar`);
    assert.deepEqual(info.sectionHeadings, [], `${name}: report should be a placeholder without extra sections`);
    assert.match(fullText, /placeholder/i, `${name}: report placeholder text`);
    assert.match(fullText, /contact@paper-alliances\.com/, `${name}: report email`);
    assert.match(fullText, /To report a bug, please contact/i, `${name}: report email instruction`);
    assert.ok(info.emailButton, `${name}: report email button missing`);
    assert.equal(info.emailButton.text, 'contact@paper-alliances.com', `${name}: report email button text`);
    assert.equal(info.emailButton.href, 'mailto:contact@paper-alliances.com', `${name}: report email button target`);
    assert.deepEqual(info.navLinks, [
      { href: './', text: 'Back to Paper Alliances' },
    ], `${name}: report navigation`);
    assert.ok(info.documentRect.top >= info.topBar.bottom, `${name}: report starts under the top bar`);
    assert.ok(info.documentRect.left >= -0.5 && info.documentRect.right <= width + 0.5, `${name}: report leaves the viewport horizontally`);
    assert.equal(info.scrollWidth, width, `${name}: report document width changed`);
    assert.ok(info.docOverflow <= 1, `${name}: report content overflows its paper panel`);
    assert.deepEqual(info.textOutOfBounds, [], `${name}: report text is clipped`);
    assert.equal(info.mapLoaded, true, `${name}: report background map did not load`);
    assert.equal(info.scriptCount, 0, `${name}: report page should not need JavaScript`);
    assert.deepEqual(info.failedFonts, [], `${name}: report fonts failed`);
    await shot(`report-${name}.png`);
    results.checks[`report_${name}_bottom`] = await inspectBottomNav(width, height, { allowNoScroll: true });
    await shot(`report-${name}-bottom.png`);
  }

  const sitemap = fs.readFileSync(path.join(SITE, 'sitemap.xml'), 'utf8');
  for (const url of [
    'https://paper-alliances.com/',
    'https://paper-alliances.com/how-to-play',
    'https://paper-alliances.com/privacy',
    'https://paper-alliances.com/report',
  ]) {
    assert.ok(sitemap.includes(`<loc>${url}</loc>`), `sitemap should list ${url}`);
  }
  results.checks.sitemap = { urls: 4 };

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
