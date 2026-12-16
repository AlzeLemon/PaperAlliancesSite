/**
 * Headless Chrome smoke, layout and performance check for the Paper Alliances
 * one-screen page. Uses the Chrome DevTools Protocol directly.
 *
 * Usage: node website/scripts/cdp_check.mjs
 * Expects the site on http://127.0.0.1:8090/ and Chrome at the path below.
 * Writes screenshots + report.json into ../website-preview.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(__dirname, '..');
const OUT = path.resolve(SITE, '..', 'website-preview');
const PROFILE = path.join(SITE, '.chrome-profile');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const URL = process.env.SITE_URL || 'http://127.0.0.1:8090/';
const PORT = 9335;

fs.mkdirSync(OUT, { recursive: true });
fs.rmSync(PROFILE, { recursive: true, force: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--remote-allow-origins=*',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    'about:blank',
  ],
  { stdio: 'ignore' }
);

async function waitForTarget() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch (error) {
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
    this.events = [];
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${msg.error.message} (${JSON.stringify(msg.error.data || '')})`));
        else p.resolve(msg.result);
      } else {
        this.events.push(msg);
        const list = this.handlers.get(msg.method);
        if (list) list.forEach((fn) => fn(msg.params));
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

  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }

  once(method, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${method}`)), timeout);
      const fn = (params) => {
        clearTimeout(timer);
        const list = this.handlers.get(method) || [];
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
        resolve(params);
      };
      this.on(method, fn);
    });
  }

  async eval(expression, awaitPromise = false) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise,
      userGesture: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`JS exception: ${res.exceptionDetails.text} :: ${res.exceptionDetails.exception?.description || ''}`);
    }
    return res.result.value;
  }
}

const results = {
  consoleErrors: [],
  pageErrors: [],
  logErrors: [],
  failedRequests: [],
  badResponses: [],
  externalRequests: [],
  checks: {},
};

try {
  const wsUrl = await waitForTarget();
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  const cdp = new CDP(ws);

  cdp.on('Runtime.exceptionThrown', (p) => {
    results.pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'unknown');
  });
  cdp.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error' || p.type === 'warning') {
      results.consoleErrors.push(`${p.type}: ${p.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
    }
  });
  cdp.on('Log.entryAdded', (p) => {
    if (p.entry?.level === 'error') results.logErrors.push(p.entry.text + ' ' + (p.entry.url || ''));
  });
  cdp.on('Network.loadingFailed', (p) => {
    if (p.errorText !== 'net::ERR_ABORTED') results.failedRequests.push(`${p.errorText} ${p.blockedReason || ''}`);
  });
  cdp.on('Network.responseReceived', (p) => {
    if (p.response.status >= 400) results.badResponses.push(`${p.response.status} ${p.response.url}`);
    if (!p.response.url.startsWith(URL) && !p.response.url.startsWith('data:')) results.externalRequests.push(p.response.url);
  });

  await Promise.all([cdp.send('Page.enable'), cdp.send('Runtime.enable'), cdp.send('Log.enable'), cdp.send('Network.enable')]);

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

  async function load() {
    const loaded = cdp.once('Page.loadEventFired');
    await cdp.send('Page.navigate', { url: URL });
    await loaded;
    await cdp.eval('document.fonts.ready.then(() => true)', true);
    await sleep(600);
  }

  async function shot(name) {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    const file = path.join(OUT, name);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    return { file, bytes: fs.statSync(file).size };
  }

  async function rect(selector) {
    return cdp.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top, left: r.left, width: r.width, height: r.height, bottom: r.bottom, right: r.right };
    })()`);
  }

  async function clickSelector(selector) {
    const r = await rect(selector);
    if (!r) throw new Error('Cannot click missing selector ' + selector);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', clickCount: 1 });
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
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  }

  async function menuState() {
    return cdp.eval(`(() => {
      const menu = document.querySelector('[data-download-menu]');
      const toggle = document.getElementById('download-toggle');
      const options = document.getElementById('platform-options');
      const buttons = Array.from(options.querySelectorAll('.ui-button--platform'));
      const r = options.getBoundingClientRect();
      return {
        open: menu.classList.contains('is-open'),
        expanded: toggle.getAttribute('aria-expanded'),
        optionsHeight: Math.round(r.height),
        optionsInert: options.inert,
        optionsAriaHidden: options.getAttribute('aria-hidden'),
        toggleLabel: toggle.querySelector('.ui-button__label')?.textContent,
        labels: buttons.map(b => b.querySelector('.ui-button__label')?.textContent),
        metas: buttons.map(b => b.querySelector('.ui-button__meta')?.textContent?.trim()),
        opacities: buttons.map(b => getComputedStyle(b).opacity),
        animating: document.getAnimations().filter(a => a.playState === 'running').length
      };
    })()`);
  }

  // Layout + centring + one-line title information.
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

  async function pageWeight() {
    return cdp.eval(`(() => {
      const entries = performance.getEntriesByType('resource').concat(performance.getEntriesByType('navigation'));
      const rows = entries.map(e => ({ name: (e.name || '').split('/').pop() || 'document', type: e.initiatorType || 'navigation', decoded: e.decodedBodySize || 0, transfer: e.transferSize || 0 }));
      return {
        count: rows.length,
        decodedTotal: rows.reduce((n, r) => n + r.decoded, 0),
        rows: rows.map(r => ({ name: r.name, decodedKB: +(r.decoded / 1024).toFixed(1), transferKB: +(r.transfer / 1024).toFixed(1) }))
      };
    })()`);
  }

  /* ======================= DESKTOP 1440 x 900 ======================= */
  await viewport(1440, 900, false);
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
      fontFamilies: {
        wordmark: css('.wordmark').fontFamily,
        button: css('.ui-button').fontFamily,
        base: css('body').fontFamily
      },
      mapBackground: css('.screen').backgroundImage,
      mapSize: css('.screen').backgroundSize,
      mapPosition: css('.screen').backgroundPosition,
      mistBackground: css('.screen', '::before').backgroundImage,
      veilBackground: css('.screen', '::after').backgroundImage,
      htmlOverflow: css('html').overflow,
      bodyOverflow: css('body').overflow,
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      downloadHref: document.querySelector('.ui-button--windows')?.getAttribute('href'),
      downloadAttr: document.querySelector('.ui-button--windows')?.hasAttribute('download'),
      hasDescription: !!document.querySelector('.lede'),
      hasFooter: document.querySelectorAll('footer, .foot').length > 0,
      footerCopyPresent: /Pass and Play|LAN & direct IP|Dedicated server/i.test(document.body.innerText),
      hasCreditsTrigger: !!document.querySelector('[data-open-credits]'),
      imgElements: document.images.length,
      linkCount: document.querySelectorAll('a').length,
      buttonCount: document.querySelectorAll('button').length,
      brokenAnchors: Array.from(document.querySelectorAll('a[href^="#"]')).map(a => a.getAttribute('href')).filter(h => h !== '#' && !document.getElementById(h.slice(1))),
      duplicateIds: (() => { const ids = {}; document.querySelectorAll('[id]').forEach(e => ids[e.id] = (ids[e.id] || 0) + 1); return Object.entries(ids).filter(([, n]) => n > 1); })(),
      idleAnimations: document.getAnimations().filter(a => a.playState === 'running').length,
      text: document.body.innerText.replace(/\\s+/g, ' ').trim()
    };
  })()`);
  results.checks.desktopInitialLayout = await layout(['.rail', '.eyebrow', '.wordmark', '#download-toggle', '.corner-credits']);
  results.checks.pageWeight = await pageWeight();
  results.checks.menuClosed = await menuState();
  await shot('desktop-closed.png');

  // Wheel gestures must not move the page.
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 900, y: 450, deltaX: 0, deltaY: 520 });
  await sleep(300);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 500, y: 450, deltaX: 0, deltaY: -520 });
  await sleep(300);
  results.checks.wheel = await cdp.eval(`({ scrollY: window.scrollY, docScrollTop: document.documentElement.scrollTop, bodyScrollTop: document.body.scrollTop, open: document.querySelector('[data-download-menu]').classList.contains('is-open') })`);

  // Open Download with a real mouse click; sample the animation, then the final layout.
  await clickSelector('#download-toggle');
  await sleep(140);
  results.checks.openingMid = await menuState();
  await shot('desktop-opening.png');
  await sleep(850);
  results.checks.menuOpen = await menuState();
  results.checks.desktopOpenLayout = await layout(['.rail', '.eyebrow', '.wordmark', '#download-toggle', '#platform-options', '.ui-button--windows', '.ui-button--unavailable:last-of-type', '.corner-credits']);
  await shot('desktop-open.png');

  // Linux & macOS notices.
  await clickSelector('[data-unavailable="Linux"]');
  await sleep(450);
  results.checks.linuxNotice = await cdp.eval(`(() => ({
    toastVisible: document.getElementById('toast').classList.contains('is-visible'),
    toastText: document.getElementById('toast').textContent,
    menuStillOpen: document.querySelector('[data-download-menu]').classList.contains('is-open'),
    scrollY: window.scrollY
  }))()`);
  await shot('desktop-linux-notice.png');
  await clickSelector('[data-unavailable="macOS"]');
  await sleep(450);
  results.checks.macNotice = await cdp.eval(`({ toastVisible: document.getElementById('toast').classList.contains('is-visible'), toastText: document.getElementById('toast').textContent })`);

  // Close via Download.
  await clickSelector('#download-toggle');
  await sleep(650);
  results.checks.menuAfterClose = await menuState();

  // Closed rows must not be focusable / tabbable.
  results.checks.closedFocusTest = await cdp.eval(`(() => {
    const win = document.querySelector('.ui-button--windows');
    win.focus();
    return { active: document.activeElement === win, activeTag: document.activeElement.tagName, inert: document.getElementById('platform-options').inert };
  })()`);

  // Keyboard: Enter opens, Tab reaches Windows, Escape closes and restores focus.
  await cdp.eval(`document.getElementById('download-toggle').focus()`);
  await pressKey('Enter', 'Enter', 13);
  await sleep(650);
  const afterEnter = await menuState();
  await pressKey('Tab', 'Tab', 9);
  await sleep(120);
  results.checks.keyboard = {
    openedByEnter: afterEnter.open,
    expanded: afterEnter.expanded,
    activeAfterTab: await cdp.eval(`({ tag: document.activeElement.tagName, text: document.activeElement.textContent.replace(/\\s+/g, ' ').trim().slice(0, 80), isWindows: document.activeElement.classList.contains('ui-button--windows') })`),
  };
  await pressKey('Escape', 'Escape', 27);
  await sleep(650);
  results.checks.keyboard.afterEscape = await cdp.eval(`({ open: document.querySelector('[data-download-menu]').classList.contains('is-open'), expanded: document.getElementById('download-toggle').getAttribute('aria-expanded'), focusId: document.activeElement.id })`);

  // Credits dialog.
  await clickSelector('[data-open-credits]');
  await sleep(450);
  results.checks.creditsOpen = await cdp.eval(`(() => {
    const d = document.getElementById('credits-dialog');
    const r = d.getBoundingClientRect();
    return { open: d.open, modal: d.matches(':modal'), title: document.getElementById('credits-title').textContent, rect: { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height) }, fits: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth };
  })()`);
  await shot('desktop-credits.png');
  await pressKey('Escape', 'Escape', 27);
  await sleep(400);
  results.checks.creditsAfterEscape = await cdp.eval(`({ open: document.getElementById('credits-dialog').open, focusClass: document.activeElement.className })`);

  // Click outside closes the menu.
  await clickSelector('#download-toggle');
  await sleep(600);
  await clickPoint(1200, 430);
  await sleep(500);
  results.checks.outsideClick = await menuState();

  // Download endpoint.
  const head = await fetch(URL + 'downloads/PaperAlliances-Windows-x64.zip', { method: 'HEAD' });
  results.checks.downloadHead = { status: head.status, contentLength: Number(head.headers.get('content-length')) };

  // Reduced motion sanity.
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await sleep(120);
  await cdp.eval(`document.getElementById('download-toggle').click()`);
  await sleep(250);
  results.checks.reducedMotion = await cdp.eval(`({ open: document.querySelector('[data-download-menu]').classList.contains('is-open'), runningAnimations: document.getAnimations().filter(a => a.playState === 'running').length, optionOpacity: getComputedStyle(document.querySelector('.ui-button--windows')).opacity })`);
  await cdp.eval(`document.getElementById('download-toggle').click()`);
  await cdp.send('Emulation.setEmulatedMedia', { features: [] });
  await sleep(250);

  /* ======================= RESPONSIVE LAYOUTS ======================= */
  async function openAndMeasure(width, height, mobile, shotName) {
    await viewport(width, height, mobile);
    await load();
    await clickSelector('#download-toggle');
    await sleep(800);
    const info = await layout(['.rail', '.eyebrow', '.wordmark', '#download-toggle', '.ui-button--windows', '.ui-button--unavailable:last-of-type', '.corner-credits']);
    info.menu = await menuState();
    await shot(shotName);
    return info;
  }

  await viewport(390, 844, true);
  await load();
  results.checks.mobileClosed = await layout(['.rail', '.eyebrow', '.wordmark', '#download-toggle', '.corner-credits']);
  await shot('mobile-closed.png');
  await clickSelector('#download-toggle');
  await sleep(800);
  results.checks.mobileOpen = await layout(['.rail', '.eyebrow', '.wordmark', '#download-toggle', '.ui-button--windows', '.ui-button--unavailable:last-of-type', '.corner-credits']);
  results.checks.mobileMenu = await menuState();
  await shot('mobile-open.png');
  await clickSelector('[data-unavailable="Linux"]');
  await sleep(450);
  results.checks.mobileToast = await cdp.eval(`(() => { const t = document.getElementById('toast'); const r = t.getBoundingClientRect(); return { visible: t.classList.contains('is-visible'), text: t.textContent, left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), fits: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight }; })()`);
  await shot('mobile-linux-notice.png');

  results.checks.smallPhoneOpen = await openAndMeasure(360, 640, true, 'small-phone-open.png');
  results.checks.tinyPhoneOpen = await openAndMeasure(320, 568, true, 'tiny-phone-open.png');
  results.checks.landscapeOpen = await openAndMeasure(844, 390, false, 'landscape-open.png');
  results.checks.wideOpen = await openAndMeasure(1920, 1080, false, 'wide-open.png');

  results.checks.finalCounts = {
    consoleErrors: results.consoleErrors.length,
    pageErrors: results.pageErrors.length,
    logErrors: results.logErrors.length,
    failedRequests: results.failedRequests.length,
    badResponses: results.badResponses.length,
    externalRequests: results.externalRequests.length,
  };
  results.checks.requestsSeen = cdp.events.filter((e) => e.method === 'Network.responseReceived').length;

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  ws.close();
} catch (error) {
  console.error('CDP check failed:', error);
  try {
    fs.writeFileSync(path.join(OUT, 'report-error.json'), JSON.stringify({ error: String(error), results }, null, 2));
  } catch (e) {}
  process.exitCode = 1;
} finally {
  try {
    chrome.kill();
  } catch (e) {}
}
