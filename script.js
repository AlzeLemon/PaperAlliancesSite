/* Paper Alliances — campaign-board download page.
   The page reads the generated releases.json manifest, groups the latest
   release's player packages by OS, and keeps the version and release recency
   visible. Opening Download also eases the map layer in slightly. No
   dependencies. */
(function () {
  'use strict';

  var MANIFEST_URL = 'releases.json';
  var OS_ORDER = ['windows', 'linux', 'macos'];
  var OS_META = {
    windows: { label: 'Windows', icon: '#i-windows' },
    linux: { label: 'Linux', icon: '#i-terminal' },
    macos: { label: 'macOS', icon: '#i-command' }
  };
  var ARCH_ORDER = { x64: 0, arm64: 1, x86: 2, universal: 3 };
  var ARCH_LABELS = { x64: 'x64', arm64: 'arm64', x86: 'x86', universal: 'Universal' };
  var REQUEST_TIMEOUT_MS = 12000;

  var scene = document.querySelector('[data-scene]');
  var menu = document.querySelector('[data-download-menu]');
  var toggle = document.querySelector('[data-download-toggle]');
  var options = document.querySelector('[data-platform-options]');
  var summary = document.querySelector('[data-release-summary]');
  var summaryText = document.querySelector('[data-release-summary-text]');
  var stateBox = document.querySelector('[data-release-state]');
  var groupsBox = document.querySelector('[data-release-groups]');

  var releaseState = {
    manifest: null,
    phase: 'loading',
    requestId: 0,
    recencyTimer: null
  };
  var visitorOS = detectVisitorOS();

  /* ---------------------------------------------------------------- *
   * Small DOM and formatting helpers
   * ---------------------------------------------------------------- */
  function node(tag, className, text) {
    var element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function icon(href, className) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', className || '');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', href);
    svg.appendChild(use);
    return svg;
  }

  function versionLabel(version) {
    var value = String(version || '').trim();
    if (!value) return 'Unknown version';
    return /^\d/.test(value) ? 'v' + value : value;
  }

  function archLabel(arch) {
    var key = String(arch || '').toLowerCase();
    return ARCH_LABELS[key] || String(arch || 'Unknown');
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    var units = ['B', 'KB', 'MB', 'GB', 'TB'];
    var value = bytes;
    var unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit += 1;
    }
    var decimals = unit === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
    return value.toFixed(decimals).replace(/\.0+$|(\.\d*?)0+$/, '$1') + ' ' + units[unit];
  }

  function exactDate(iso) {
    var date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    try {
      return date.toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' });
    } catch (error) {
      return date.toLocaleString();
    }
  }

  function recency(iso, now) {
    var then = Date.parse(iso);
    if (Number.isNaN(then)) return '';
    var elapsed = Math.max(0, now - then);
    var seconds = Math.floor(elapsed / 1000);
    if (seconds < 45) return 'just now';

    var minutes = Math.floor(seconds / 60);
    if (minutes < 60) return minutes + (minutes === 1 ? ' minute ago' : ' minutes ago');

    var hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + (hours === 1 ? ' hour ago' : ' hours ago');

    var days = Math.floor(hours / 24);
    if (days === 1) return 'yesterday';
    if (days < 30) return days + ' days ago';

    if (days < 365) {
      var months = Math.floor(days / 30.4375);
      return months + (months === 1 ? ' month ago' : ' months ago');
    }
    var years = Math.floor(days / 365.25);
    return years + (years === 1 ? ' year ago' : ' years ago');
  }

  function detectVisitorOS() {
    try {
      var ua = navigator.userAgent || '';
      var platform =
        (navigator.userAgentData && typeof navigator.userAgentData.platform === 'string'
          ? navigator.userAgentData.platform
          : '') ||
        navigator.platform ||
        '';

      // Phones, tablets and ChromeOS are not desktop Windows/Linux/macOS downloads.
      if (/Android|iPhone|iPad|iPod|CrOS/i.test(ua) || /Android|iPhone|iPad|iPod|CrOS/i.test(platform)) {
        return null;
      }
      if (/Win/i.test(platform) || /Windows/i.test(ua)) return 'windows';
      if (/Mac/i.test(platform) || /Macintosh|Mac OS X/i.test(ua)) {
        // iPadOS in desktop mode reports a Macintosh user agent with touch support.
        if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return null;
        return 'macos';
      }
      if (/Linux|X11/i.test(platform) || /Linux/i.test(ua)) return 'linux';
    } catch (error) {
      /* Detection is a convenience; the plain OS ordering still works. */
    }
    return null;
  }

  /* ---------------------------------------------------------------- *
   * Manifest validation and normalization
   * ---------------------------------------------------------------- */
  function validHttpsUrl(value) {
    if (typeof value !== 'string' || !value) return false;
    try {
      return new URL(value).protocol === 'https:';
    } catch (error) {
      return false;
    }
  }

  function normalizeManifest(raw) {
    if (!raw || typeof raw !== 'object' || raw.schemaVersion !== 1) {
      throw new Error('Unsupported release manifest');
    }

    if (raw.status === 'empty') {
      return {
        schemaVersion: 1,
        status: 'empty',
        version: null,
        tag: null,
        publishedAt: null,
        prerelease: false,
        releaseUrl: null,
        downloads: []
      };
    }

    if (raw.status !== 'ready') throw new Error('Unknown release status');
    if (typeof raw.tag !== 'string' || !raw.tag.trim()) throw new Error('Release tag is missing');
    if (typeof raw.version !== 'string' || !raw.version.trim()) throw new Error('Release version is missing');
    if (typeof raw.publishedAt !== 'string' || Number.isNaN(Date.parse(raw.publishedAt))) {
      throw new Error('Release date is invalid');
    }
    if (!Array.isArray(raw.downloads)) throw new Error('Release downloads are missing');

    var downloads = raw.downloads.map(function (item) {
      if (!item || typeof item !== 'object') throw new Error('Invalid download entry');
      if (OS_ORDER.indexOf(item.os) === -1) throw new Error('Unknown operating system');
      if (typeof item.arch !== 'string' || !item.arch.trim()) throw new Error('Missing architecture');
      if (typeof item.format !== 'string' || !item.format.trim()) throw new Error('Missing package format');
      if (typeof item.filename !== 'string' || !item.filename.trim()) throw new Error('Missing filename');
      if (!Number.isFinite(item.sizeBytes) || item.sizeBytes <= 0) throw new Error('Invalid file size');
      if (!validHttpsUrl(item.url)) throw new Error('Invalid download URL');
      return {
        os: item.os,
        arch: item.arch,
        format: item.format,
        filename: item.filename,
        sizeBytes: item.sizeBytes,
        url: item.url
      };
    });

    downloads.sort(function (a, b) {
      return (
        OS_ORDER.indexOf(a.os) - OS_ORDER.indexOf(b.os) ||
        (ARCH_ORDER[a.arch.toLowerCase()] === undefined ? 99 : ARCH_ORDER[a.arch.toLowerCase()]) -
          (ARCH_ORDER[b.arch.toLowerCase()] === undefined ? 99 : ARCH_ORDER[b.arch.toLowerCase()]) ||
        a.format.localeCompare(b.format, 'en') ||
        a.filename.localeCompare(b.filename, 'en')
      );
    });

    return {
      schemaVersion: 1,
      status: 'ready',
      version: raw.version.trim(),
      tag: raw.tag.trim(),
      publishedAt: new Date(raw.publishedAt).toISOString(),
      prerelease: raw.prerelease === true,
      releaseUrl: validHttpsUrl(raw.releaseUrl) ? raw.releaseUrl : null,
      downloads: downloads
    };
  }

  /* ---------------------------------------------------------------- *
   * Download menu open/close
   * ---------------------------------------------------------------- */
  function setMenu(open) {
    if (!menu || !toggle) return;
    menu.classList.toggle('is-open', open);
    if (scene) scene.classList.toggle('is-download-open', open);
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');

    if (options) {
      // Keep collapsed links out of the tab order and accessibility tree.
      options.inert = !open;
      options.setAttribute('aria-hidden', open ? 'false' : 'true');
    }
  }

  if (menu && toggle && options) {
    // With JS the list starts collapsed; without JS the HTML stays open and
    // shows the <noscript> explanation.
    setMenu(false);

    toggle.addEventListener('click', function () {
      setMenu(!menu.classList.contains('is-open'));
    });

    document.addEventListener('pointerdown', function (event) {
      if (menu.classList.contains('is-open') && !menu.contains(event.target)) {
        setMenu(false);
      }
    });

    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      var dialog = document.getElementById('credits-dialog');
      if (dialog && dialog.open) return;
      var galleryOpen = document.getElementById('gallery-dialog');
      if (galleryOpen && galleryOpen.open) return;
      if (menu.classList.contains('is-open')) {
        setMenu(false);
        toggle.focus({ preventScroll: true });
      }
    });
  }

  /* ---------------------------------------------------------------- *
   * Release summary, states and OS-grouped download list
   * ---------------------------------------------------------------- */
  function summaryCopy(manifest, now) {
    if (!manifest || manifest.status === 'empty') {
      return { state: 'empty', channel: 'neutral', text: 'No release published yet' };
    }
    var age = recency(manifest.publishedAt, now);
    var isDev = manifest.prerelease === true;
    return {
      state: 'ready',
      channel: isDev ? 'dev' : 'release',
      text: 'Released ' + (age || 'recently'),
      title: (isDev ? 'Published ' : 'Released ') + exactDate(manifest.publishedAt)
    };
  }

  function paintSummary() {
    if (!summary || !summaryText) return;
    var copy = summaryCopy(releaseState.manifest, Date.now());
    summary.dataset.state = copy.state;
    summary.dataset.channel = copy.channel || 'release';
    summaryText.textContent = copy.text;
    if (copy.title) summary.title = copy.title;
    else summary.removeAttribute('title');
  }

  function paintSummaryForPhase(phase, message) {
    if (!summary || !summaryText) return;
    summary.dataset.state = phase;
    summary.dataset.channel = 'neutral';
    summaryText.textContent = message;
    summary.removeAttribute('title');
  }

  function linkTitle(manifest, download, now) {
    var age = recency(manifest.publishedAt, now);
    var size = formatBytes(download.sizeBytes);
    return (
      'Download ' +
      download.filename +
      ' — Paper Alliances ' +
      versionLabel(manifest.version) +
      (manifest.prerelease ? ' development build' : '') +
      ', ' +
      OS_META[download.os].label +
      ' ' +
      archLabel(download.arch) +
      ' ' +
      download.format +
      ', ' +
      size +
      (age ? ', released ' + age : '') +
      '.'
    );
  }

  function refreshLinkText() {
    var manifest = releaseState.manifest;
    if (!manifest || manifest.status !== 'ready') return;
    var now = Date.now();
    if (groupsBox) {
      Array.prototype.forEach.call(groupsBox.querySelectorAll('[data-download-link]'), function (link) {
        var os = link.getAttribute('data-os');
        var download = null;
        manifest.downloads.some(function (item) {
          if (item.os !== os || item.filename !== link.getAttribute('data-filename')) return false;
          download = item;
          return true;
        });
        if (!download) return;
        link.title = linkTitle(manifest, download, now);
        link.setAttribute('aria-label', linkTitle(manifest, download, now));
      });
    }
  }

  function updateRecency() {
    if (releaseState.phase !== 'ready') return;
    paintSummary();
    refreshLinkText();
  }

  function clearStateBox() {
    if (!stateBox) return;
    stateBox.className = 'release-state';
    stateBox.replaceChildren();
  }

  function showLoadingState() {
    if (!stateBox || !groupsBox) return;
    clearStateBox();
    stateBox.hidden = false;
    stateBox.classList.add('release-state--loading');
    stateBox.setAttribute('role', 'status');
    stateBox.appendChild(node('span', 'release-state__spinner'));
    stateBox.firstChild.setAttribute('aria-hidden', 'true');
    stateBox.appendChild(node('span', '', 'Checking the latest release…'));
    groupsBox.hidden = true;
    groupsBox.replaceChildren();
    options.setAttribute('aria-busy', 'true');
  }

  function showMessageState(kind, title, message, optionsForState) {
    if (!stateBox || !groupsBox) return;
    var settings = optionsForState || {};
    clearStateBox();
    stateBox.hidden = false;
    stateBox.classList.add('release-state--' + kind);
    stateBox.setAttribute('role', 'status');
    if (title) stateBox.appendChild(node('strong', 'release-state__title', title));
    if (message) stateBox.appendChild(node('span', 'release-state__message', message));

    if (settings.retry) {
      var retry = node('button', 'release-state__retry', 'Try again');
      retry.type = 'button';
      retry.addEventListener('click', function () {
        loadRelease();
      });
      stateBox.appendChild(retry);
    }
    if (settings.releaseUrl) {
      var details = node('a', 'release-state__link', 'Release details');
      details.href = settings.releaseUrl;
      details.target = '_blank';
      details.rel = 'noopener noreferrer';
      stateBox.appendChild(details);
    }

    groupsBox.hidden = true;
    groupsBox.replaceChildren();
    options.setAttribute('aria-busy', 'false');
  }

  function groupDownloads(downloads) {
    var byOS = {};
    downloads.forEach(function (download) {
      if (!byOS[download.os]) byOS[download.os] = [];
      byOS[download.os].push(download);
    });
    return byOS;
  }

  function orderedOS(byOS) {
    var present = OS_ORDER.filter(function (os) {
      return byOS[os] && byOS[os].length > 0;
    });
    if (visitorOS && present.indexOf(visitorOS) !== -1) {
      present = [visitorOS].concat(
        present.filter(function (os) {
          return os !== visitorOS;
        })
      );
    }
    return present;
  }

  function buildDownloadLink(manifest, download) {
    var link = node('a', 'ui-button ui-button--platform ui-button--asset');
    link.href = download.url;
    link.setAttribute('data-download-link', '');
    link.setAttribute('data-os', download.os);
    link.setAttribute('data-filename', download.filename);
    link.title = linkTitle(manifest, download, Date.now());
    link.setAttribute('aria-label', link.title);

    var label = node('span', 'ui-button__label', OS_META[download.os].label + ' ' + archLabel(download.arch));
    link.appendChild(label);

    var versionWrap = node('span', 'ui-button__version');
    var version = node('span', 'ui-button__version-text', versionLabel(manifest.version));
    version.setAttribute('data-download-version', '');
    versionWrap.appendChild(version);
    if (manifest.prerelease) {
      var dev = node('span', 'ui-button__dev', 'Dev build');
      dev.setAttribute('data-download-dev', '');
      versionWrap.appendChild(dev);
    }
    link.appendChild(versionWrap);

    var meta = node(
      'span',
      'ui-button__meta',
      download.format + ' · ' + formatBytes(download.sizeBytes)
    );
    link.appendChild(meta);
    link.appendChild(icon('#i-arrow-right', 'ui-button__arrow'));
    return link;
  }

  function buildOSGroup(manifest, os, downloads) {
    var meta = OS_META[os];
    var section = node('section', 'os-group');
    section.setAttribute('data-os', os);
    if (visitorOS === os) section.classList.add('os-group--recommended');

    var heading = node('h2', 'os-group__title');
    heading.id = 'download-os-' + os;
    section.setAttribute('aria-labelledby', heading.id);
    heading.appendChild(icon(meta.icon, 'os-group__icon'));
    heading.appendChild(node('span', '', meta.label));
    if (visitorOS === os) {
      heading.appendChild(node('span', 'os-group__badge', 'Your device'));
    }
    section.appendChild(heading);

    var list = node('div', 'os-group__items');
    downloads.forEach(function (download) {
      list.appendChild(buildDownloadLink(manifest, download));
    });
    section.appendChild(list);
    return section;
  }

  function renderRelease(manifest) {
    if (!groupsBox || !stateBox) return;
    releaseState.manifest = manifest;
    releaseState.phase = 'ready';
    clearStateBox();
    stateBox.hidden = true;
    groupsBox.replaceChildren();
    groupsBox.hidden = false;
    options.setAttribute('aria-busy', 'false');

    if (manifest.status === 'empty') {
      releaseState.phase = 'empty';
      paintSummaryForPhase('empty', 'No release published yet');
      groupsBox.hidden = true;
      showMessageState(
        'empty',
        'No release published yet',
        'Downloads will appear here after the first stable release is synced.',
        { retry: true }
      );
      return;
    }

    paintSummary();

    var byOS = groupDownloads(manifest.downloads);
    var present = orderedOS(byOS);
    present.forEach(function (os) {
      groupsBox.appendChild(buildOSGroup(manifest, os, byOS[os]));
    });

    var missing = OS_ORDER.filter(function (os) {
      return present.indexOf(os) === -1;
    });

    if (manifest.downloads.length === 0) {
      showMessageState(
        'ready',
        'No player downloads in this release',
        'This release has no packages matching the site naming convention yet.',
        { retry: true, releaseUrl: manifest.releaseUrl }
      );
      return;
    }

    if (missing.length > 0) {
      var missingText = missing
        .map(function (os) {
          return OS_META[os].label;
        })
        .join(' · ');
      var missingLine = node('p', 'release-missing', 'No build in this release: ' + missingText + '.');
      groupsBox.appendChild(missingLine);
    }

    if (manifest.releaseUrl) {
      var footer = node('p', 'release-footer');
      var details = node('a', 'release-footer__link', 'Release details');
      details.href = manifest.releaseUrl;
      details.target = '_blank';
      details.rel = 'noopener noreferrer';
      footer.appendChild(details);
      groupsBox.appendChild(footer);
    }
  }

  /* ---------------------------------------------------------------- *
   * Fetching the generated manifest
   * ---------------------------------------------------------------- */
  function loadRelease() {
    if (!stateBox || !groupsBox) return;
    var requestId = ++releaseState.requestId;
    releaseState.phase = 'loading';
    releaseState.manifest = null;
    paintSummaryForPhase('loading', 'Checking the latest release…');
    showLoadingState();

    if (typeof window.fetch !== 'function') {
      releaseState.phase = 'error';
      paintSummaryForPhase('error', 'Latest release unavailable');
      showMessageState(
        'error',
        'Downloads unavailable',
        'This browser cannot load the release list. Use a current browser or open the releases page.',
        { releaseUrl: 'https://github.com/AlzeLemon/PaperAlliancesSite/releases' }
      );
      return;
    }

    var controller = typeof window.AbortController === 'function' ? new window.AbortController() : null;
    var timedOut = false;
    var timer = window.setTimeout(function () {
      timedOut = true;
      if (controller) controller.abort();
    }, REQUEST_TIMEOUT_MS);

    window
      .fetch(MANIFEST_URL, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        signal: controller ? controller.signal : undefined
      })
      .then(function (response) {
        if (!response.ok) throw new Error('Manifest request failed: HTTP ' + response.status);
        return response.json();
      })
      .then(function (raw) {
        if (requestId !== releaseState.requestId) return;
        window.clearTimeout(timer);
        renderRelease(normalizeManifest(raw));
      })
      .catch(function (error) {
        if (requestId !== releaseState.requestId) return;
        window.clearTimeout(timer);
        releaseState.phase = 'error';
        releaseState.manifest = null;
        paintSummaryForPhase('error', 'Latest release unavailable');
        var timeoutMessage = timedOut || (error && error.name === 'AbortError');
        showMessageState(
          'error',
          'Could not load downloads',
          timeoutMessage
            ? 'The release check timed out. Check your connection and try again.'
            : 'The release list could not be loaded right now. Check your connection and try again.',
          { retry: true, releaseUrl: 'https://github.com/AlzeLemon/PaperAlliancesSite/releases' }
        );
      });
  }

  if (summary && summaryText && stateBox && groupsBox && options) {
    loadRelease();
    releaseState.recencyTimer = window.setInterval(updateRecency, 60000);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) updateRecency();
    });
    window.addEventListener('focus', updateRecency);
  }

  /* ---------------------------------------------------------------- *
   * Screenshot lightbox
   * ---------------------------------------------------------------- */
  var galleryDialog = document.getElementById('gallery-dialog');
  var galleryImage = galleryDialog ? galleryDialog.querySelector('[data-gallery-image]') : null;
  var galleryCaption = galleryDialog ? galleryDialog.querySelector('[data-gallery-caption]') : null;
  var galleryButtons = document.querySelectorAll('[data-gallery-open]');
  var galleryClose = galleryDialog ? galleryDialog.querySelector('[data-close-gallery]') : null;
  var lastGalleryFocus = null;

  if (galleryDialog && galleryImage && galleryCaption && galleryButtons.length) {
    Array.prototype.forEach.call(galleryButtons, function (button) {
      button.addEventListener('click', function () {
        var full = button.getAttribute('data-full') || '';
        var caption = button.getAttribute('data-caption') || '';
        if (!full) return;
        lastGalleryFocus = button;
        galleryImage.src = full;
        galleryImage.alt = caption;
        galleryCaption.textContent = caption;
        if (typeof galleryDialog.showModal === 'function') galleryDialog.showModal();
        else galleryDialog.setAttribute('open', '');
      });
    });

    if (galleryClose) {
      galleryClose.addEventListener('click', function () {
        if (typeof galleryDialog.close === 'function') galleryDialog.close();
        else galleryDialog.removeAttribute('open');
      });
    }

    // Clicking the dimmed backdrop closes the lightbox.
    galleryDialog.addEventListener('click', function (event) {
      if (event.target !== galleryDialog) return;
      if (typeof galleryDialog.close === 'function') galleryDialog.close();
      else galleryDialog.removeAttribute('open');
    });

    galleryDialog.addEventListener('close', function () {
      galleryImage.removeAttribute('src');
      galleryImage.alt = '';
      if (lastGalleryFocus && typeof lastGalleryFocus.focus === 'function') {
        lastGalleryFocus.focus({ preventScroll: true });
      }
    });
  }

  /* ---------------------------------------------------------------- *
   * Credits panel
   * ---------------------------------------------------------------- */
  var dialog = document.getElementById('credits-dialog');
  var openCredits = document.querySelector('[data-open-credits]');
  var closeCredits = document.querySelector('[data-close-credits]');
  var lastFocus = null;

  if (dialog && openCredits) {
    openCredits.addEventListener('click', function () {
      lastFocus = openCredits;
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
    });

    if (closeCredits) {
      closeCredits.addEventListener('click', function () {
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
      });
    }

    // Clicking the dimmed backdrop (the dialog element itself) closes it.
    dialog.addEventListener('click', function (event) {
      if (event.target !== dialog) return;
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    });

    dialog.addEventListener('close', function () {
      if (lastFocus && typeof lastFocus.focus === 'function') {
        lastFocus.focus({ preventScroll: true });
      }
    });
  }

})();
