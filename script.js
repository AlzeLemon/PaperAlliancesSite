/* Paper Alliances — one-screen download page.
   Download opens the three platform buttons; Linux and macOS explain that
   no player build exists yet. No dependencies, no network calls. */
(function () {
  'use strict';

  var menu = document.querySelector('[data-download-menu]');
  var toggle = document.querySelector('[data-download-toggle]');
  var options = document.querySelector('[data-platform-options]');
  var unavailable = Array.prototype.slice.call(document.querySelectorAll('[data-unavailable]'));
  var toast = document.getElementById('toast');
  var toastTimer = null;

  /* ---------------------------------------------------------------- *
   * In-UI notice
   * ---------------------------------------------------------------- */
  function hideToast() {
    if (!toast) return;
    window.clearTimeout(toastTimer);
    toast.classList.remove('is-visible');
  }

  function showToast(message) {
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(hideToast, 5200);
  }

  /* ---------------------------------------------------------------- *
   * Download → Windows / Linux / macOS
   * ---------------------------------------------------------------- */
  function setMenu(open) {
    if (!menu || !toggle) return;
    menu.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');

    if (options) {
      // Keep collapsed links out of the tab order and accessibility tree.
      options.inert = !open;
      options.setAttribute('aria-hidden', open ? 'false' : 'true');
    }

    if (!open) hideToast();
  }

  if (menu && toggle && options) {
    // The buttons are usable without JS (plain links in the HTML); with JS the
    // list starts collapsed and is opened by the Download button.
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
      if (document.getElementById('credits-dialog') && document.getElementById('credits-dialog').open) return;
      if (menu.classList.contains('is-open')) {
        setMenu(false);
        toggle.focus({ preventScroll: true });
      }
    });
  }

  unavailable.forEach(function (button) {
    button.addEventListener('click', function () {
      var message = button.getAttribute('data-unavailable-message') || 'This platform does not have a player build yet.';
      showToast(message);
    });
  });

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
      hideToast();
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

  /* ---------------------------------------------------------------- *
   * The page is a single fixed screen: no wheel-driven scrolling at all.
   * The credits panel is allowed to scroll its own contents.
   * ---------------------------------------------------------------- */
  window.addEventListener(
    'wheel',
    function (event) {
      if (dialog && dialog.open && dialog.contains(event.target)) return;
      event.preventDefault();
    },
    { passive: false }
  );
})();
