# Paper Alliances — Europe, 1901

A single-screen title scene for **Paper Alliances**, built from the game's own
board, typefaces and wax-red menu language. The page now has a **latest-release
download menu**: one card notes the current version and how recently it was
released, and the packages are grouped and sorted by OS.

## Quick preview

```powershell
# from the repository root
python -m http.server 8090
# → http://127.0.0.1:8090/
```

No build step is required. The page reads `releases.json` from this folder. The
committed manifest starts in the empty state ("No release published yet");
after the sync workflow has run it contains the mirrored downloads.

To exercise every UI state without waiting for a real release:

```powershell
node scripts/cdp_check.mjs
```

The QA script uses local fixtures and writes screenshots plus `report.json` to
`../website-preview/`.

---

## How the downloads work

`AlzeLemon/DiplomacyGame` is private, so a browser on a static website cannot
call its Releases API directly without exposing a token. Instead:

```
AlzeLemon/DiplomacyGame · latest stable GitHub Release
        │  read-only GAME_REPO_TOKEN (server side only)
        ▼
PaperAlliancesSite · .github/workflows/sync-release.yml
        │  recognizes player packages by name
        │  mirrors them into a release in PaperAlliancesSite
        │  writes releases.json
        ▼
index.html + script.js
        │  fetch('releases.json') — same-origin, no token
        ▼
GitHub Release download URLs in the visitor's browser
```

- **No secret is shipped to the browser.** `releases.json` contains only public
  version metadata and mirror download URLs.
- **The mirror is a normal GitHub Release in this repository.** Old
  `game-r…` mirror releases are preserved so a previously shared link does not
  break during an update.
- **The workflow fails closed:** if the token is missing, an upstream request
  fails or an upload breaks, `releases.json` is not replaced. A draft mirror is
  resumed on the next run; a changed asset gets a fresh mirror tag.
- **No generated-at timestamp** is written, so an unchanged release produces no
  commit churn and an unchanged re-run does not re-upload a 1.3 GB package.
- **Scheduling is cost-aware.** The site workflow has a four-times-a-day
  safety-net check, a manual Run workflow button, and a `repository_dispatch`
  trigger. The optional bridge in
  [`docs/game-repo-release-notify.yml`](docs/game-repo-release-notify.yml)
  asks the site to sync as soon as a release is published.

Full setup, asset naming rules and edge-case behavior:
**[RELEASES.md](RELEASES.md)**.

### Publish a release: quick version

1. In **`AlzeLemon/DiplomacyGame` → Releases**, draft a release with a new tag
   such as `v1.2.3`.
2. Attach all OS packages to that **one** release, named like
   `PaperAlliances-Windows-x64.zip`, `PaperAlliances-Linux-x64.tar.gz` or
   `PaperAlliances-macOS-universal.dmg`. Unsupported suffixes, server packages
   and checksum files are ignored.
3. Publish it as a stable release (not a draft, pre-release unchecked).
4. Let the optional release-event workflow start the sync, run
   **Actions → Sync latest game release** in `PaperAlliancesSite`, or wait for
   the scheduled check.

One-time secrets and repository visibility are covered in
[RELEASES.md](RELEASES.md). In short: add a read-only fine-grained
`GAME_REPO_TOKEN` secret in this repository, and make this website repository
public if anonymous visitors should be able to download.

---

## What the site does

### Download menu

- A persistent release line under **Download** reads
  `Latest release · v1.2.3 · 2 hours ago` (or `just now`, days, months, years).
  It refreshes every minute while the page is open. Hovering it shows the
  exact local date and time.
- Opening **Download** shows packages grouped under **Windows**, **Linux** and
  **macOS** headings, with architecture, format and file size on each button.
  OS order is Windows → Linux → macOS; a detected desktop visitor sees their
  own OS first with a **Your device** badge. Windows, macOS, Linux, Android,
  iOS/tablet and unknown-OS cases are handled by the detector; mobile and
  unknown systems keep the plain order.
- Each button's accessible name and title include the full filename, version,
  OS, architecture, format, size and release recency.
- A missing OS is stated honestly (`No build in this release: Linux · macOS.`).
- **No release yet**, **release has no matching packages**, **loading** and
  **manifest request failed** are separate, styled states with a **Try again**
  button where it helps. There are no dead download buttons or stale fallback
  links.
- A long list scrolls inside its own capped region, while the page itself stays
  fixed. Wheel input is let through only when that list actually overflows.
- `releases.json` is validated before rendering: schema version, HTTPS-only
  links, known OS values, valid date/size/filenames. Anything invalid produces
  the error state rather than a broken link. All release text is inserted with
  `textContent`, never `innerHTML`.
- OS detection is best-effort and never required: if it fails, the normal OS
  order remains. Android, iPadOS desktop-mode and ChromeOS are not mislabelled
  as desktop Linux/macOS.
- Release recency uses the upstream `publishedAt`, so a later asset replacement
  does not pretend the build is newer. Future timestamps caused by clock skew
  clamp to `just now`.
- Without JavaScript, the download list is hidden behind a short `<noscript>`
  explanation and a link to the releases page.

### Title scene

- **Background:** the actual 1901 board from the game, cropped cleanly from
  `Build/AtlasReview/Overview.png` and gently graded to the site's candle-lit
  palette (`assets/img/map-1901.webp`, 1920 × 1080).
- **Foggy borders:** a purpose-built RGBA overlay
  (`assets/img/mist-border.webp`) with transparent centre and dark petrol
  vignette/smoke/steam at the edges. The board is `cover`-cropped; the mist
  stretches to the viewport edges.
- **Centre light:** one radial veil behind the title and menu for legibility.
- **Title:** "PAPER ALLIANCES" on one line in Cinzel Bold, cream on dark.
- **Menu:** the game's wax-red Download bar, dark petrol platform rows, brass
  icons and near-square corners.
- **Type:** only the game's bundled Cinzel Bold, Barlow Regular and Barlow Semi
  Condensed SemiBold (SIL OFL).
- **Credits:** a small top-right trigger opens a modal with updated copy; the
  old hard-coded "Windows only / does not exist yet" build claim has been
  removed because releases now drive the available platforms.

The eyebrow, one-line title, Download control, release line and open list form
one centred stack, horizontally and vertically, at every tested viewport. The
page itself never scrolls.

---

## Files

| Path | Purpose |
| --- | --- |
| `index.html` | Title scene, Download control, release summary, state containers, `<noscript>` fallback, credits dialog, icon sprite and metadata. |
| `styles.css` | Board/mist scene, responsive type, Download reveal, release summary, OS groups, loading/error/empty states, dialog and scroll containment. |
| `script.js` | Reads and validates `releases.json`; formats version/recency/size; detects visitor OS; renders grouped downloads; loading/retry/error handling; menu, keyboard, credits and page scroll lock. |
| `releases.json` | Generated manifest read by the page. Committed as `status: "empty"` until the first sync. |
| `.github/workflows/sync-release.yml` | Scheduled/manual/dispatch workflow: mirror latest stable game release, update manifest. |
| `scripts/sync_release.mjs` | Sync implementation: GitHub API calls, package filtering, streaming download/upload, idempotent mirroring, atomic manifest write. |
| `scripts/release-utils.mjs` | Pure naming classifier, OS sorting, version normalization and manifest builders shared by the sync and page tests. |
| `scripts/release-utils.test.mjs` | Unit tests for naming aliases, ignored assets, sort order, version/date/URL validation. |
| `scripts/sync_release.test.mjs` | Integration test with a mock GitHub API: first sync, idempotent re-run, asset additions/replacements, new versions, upload failure/resume, empty/unpublished edge cases. |
| `scripts/cdp_check.mjs` | Dependency-free headless Chrome QA using a local fixture server: visual, layout, accessibility, OS detection, loading/retry/error, overflow, wheel-lock and reduced-motion checks. |
| `scripts/prepare_assets.py`, `scripts/package_windows.py` | Legacy source-project helpers retained for asset/package preparation; not required to serve the site. |
| `assets/img/map-1901.webp`, `assets/img/mist-border.webp` | Scene backgrounds. |
| `assets/fonts/` | Cinzel Bold, Barlow Regular, Barlow Semi Condensed SemiBold + SIL OFL texts. |
| `og-image.jpg` | 1200 × 630 share card. |
| `favicon-32.png`, `apple-touch-icon.png`, `assets/img/icon-64.png` | Envelope-seal site icons. |
| `RELEASES.md` | Publishing, one-time setup, naming contract and troubleshooting. |
| `docs/game-repo-release-notify.yml` | Optional copy into the game repository for immediate release-event sync. |

`downloads/` is no longer part of this repository. Release binaries live as
GitHub Release assets; nothing large is committed to git.

---

## Tests and QA

```powershell
# dependency-free Node tests (Node 20+; uses the built-in test runner)
node --test scripts/release-utils.test.mjs scripts/sync_release.test.mjs

# headless browser QA (Chrome or Edge; set CHROME_PATH if it is elsewhere)
node scripts/cdp_check.mjs
```

The browser check starts its own temporary server on a random local port, swaps
`releases.json` fixtures between scenarios, and verifies:

- No external browser requests, page errors, console errors or unexpected bad
  responses. The intentional HTTP 500 during the retry test is logged separately.
- No idle animations; reduced-motion mode has zero running animations.
- Menu closed: zero height, `inert`, `aria-hidden`, links cannot take focus.
  Enter opens; Tab lands on a real download button; Escape closes and returns
  focus to Download; outside click closes.
- Release summary shows `v1.2.3` and `2 hours ago` (and updates to `4 hours ago`
  via a clock-focus check) without refetching. Accessible names include version
  and recency.
- OS groups appear in the expected order, with the visitor OS first and badged;
  Linux-visitor and Android-visitor cases are both tested.
- Missing-OS notice, no-downloads release, no-release manifest, invalid schema,
  slow loading, HTTP 500 + Try again recovery, internal list scrolling while
  `window.scrollY` stays 0, credits modal and updated build copy.
- Layouts at 1440 × 900, 1920 × 1080, 390 × 844, 360 × 640, 320 × 568 and
  844 × 390: one-line centred title, centred rail both axes, everything inside
  the viewport, document scroll height/width equal to the viewport.

Screenshots and `report.json` are written to `../website-preview/` (outside the
git worktree). If no Chrome/Edge exists at the default Windows path, pass
`CHROME_PATH` to a Chromium executable.

The sync integration test uses a local mock GitHub API and checks compressed
fixture bytes; it does not hit GitHub or require tokens. A real sync test is
best done after adding `GAME_REPO_TOKEN`:

```powershell
# in PaperAlliancesSite → Actions → Sync latest game release → Run workflow
# or locally with a read-only game token and a write site token:
$env:GAME_REPO_TOKEN = '…'
$env:SITE_TOKEN = '…'
$env:SITE_REPO = 'AlzeLemon/PaperAlliancesSite'
node scripts/sync_release.mjs
```

---

## Deploying

Serve the repository root as static files. There is no runtime server, database
or framework. `releases.json` must be deployed alongside `index.html`; `.github`,
docs, scripts and tests are not required by the static host.

- If you use GitHub Pages from a branch, the workflow's `releases.json` commit
  redeploys the page. If you use a host that builds on push (Netlify, Vercel,
  Cloudflare Pages, etc.), connect the repository normally.
- A private repository's Releases are only downloadable to signed-in users with
  access. Make `PaperAlliancesSite` public when anonymous downloads are wanted.
- For social previews, replace the relative `og:image` / `twitter:image` values
  in `index.html` with absolute URLs once the final domain is known.
- Update the fixed `https://github.com/AlzeLemon/PaperAlliancesSite/releases`
  fallback links in `script.js` / `index.html` if the website repository is ever
  renamed.
