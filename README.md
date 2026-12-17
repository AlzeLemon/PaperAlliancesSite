# Paper Alliances — Europe, 1901

A campaign-board landing page for **Paper Alliances**, built from the game's
own 16K terrain cartography, campaign header, letterpaper message panels and
wax-red menu language. The map fills the screen and eases in slightly when
**Download** opens. A release line keeps the version and recency visible, and
packages are grouped and sorted by OS.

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
AlzeLemon/DiplomacyGame · latest stable Release, or newest pre-release if no stable exists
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
   `PaperAlliances-Windows-x64.zip` / `Paper-Alliances-Windows-x64.zip`,
   `PaperAlliances-Linux-x64.tar.gz` or `PaperAlliances-macOS-universal.dmg`.
   Unsupported suffixes, server packages and checksum files are ignored.
3. Publish it as a stable release (not a draft, pre-release unchecked).
4. Let the optional release-event workflow start the sync, run
   **Actions → Sync latest game release** in `PaperAlliancesSite`, or wait for
   the scheduled check.

**Dev builds:** a pre-release is used only while the game repository has no
stable release at all. The page marks it **DEV BUILD**, shows its version and
recency without calling it the latest release, and automatically switches to a
stable release as soon as one is published. For example, `v0.1dev` with
`Paper-Alliances-Windows-x64.zip` is accepted by this fallback.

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
- A pre-release fallback is labelled with an amber dot and **DEV BUILD** badge
  (`v0.1dev · 2 hours ago`), and its download links say “development build” in
  their accessible name/tooltip. It is never presented as the latest stable
  release; a stable release always wins once one exists.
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
- On desktop the long list scrolls inside its own capped region while the HUD
  and page stay still. On narrow screens the page stacks and scrolls normally;
  the fixed phase bar stays in place and the footer controls follow the content
  instead of covering the download list.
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

### Campaign-board scene

- **High-resolution map:** built from the game's own 16,384 × 8,192
  `TerrainColor.jpg` cartography, cropped safely inside the valid region and
  graded toward the site's candle-lit palette. The desktop source is
  `assets/img/map-1901.webp` at **3840 × 2160** (1.25 MB); narrow screens get
  `map-1901-1920.webp` at 1920 × 1080 (273 KB) through `srcset`. A tiny
  480 × 270 `map-1901-blur.webp` paints behind the picture so the first frame
  has the right composition while the full map decodes. Regenerate all three
  with `python scripts/build_map.py`.
- **Zoom on Download:** `.scene.is-download-open` eases only the map picture
  from scale 1.012 to 1.066 over 1.15 s (origin `56% 48%`). The title, message
  board, top bar, footer controls and download list do not move. Closing via
  Download, Escape or an outside click eases the map back. Reduced-motion mode
  makes the state change instant and keeps the final framing.
- **Campaign top bar:** a fixed navy strip with the game's brass hairline,
  wine-red under-edge and a centred dark plaque. It is deliberately decluttered
  to one piece of text — **Spring 1901** — flanked by rules and tiny brass
  diamonds. There are no radio controls, flags, supply counts or player stats.
- **Hero:** the two-line Cinzel wordmark, `EUROPE / 1901` eyebrow, tagline and
  Download menu sit over a left-to-right dark gradient. Desktop aligns left
  like the main game's home/cabinet side; narrow screens centre the same stack.
- **Message board:** a right-hand aside with the game's dark navy header and
  letterpaper body. It uses the game's reading face, Crimson Text, for a small
  campaign summary and a three-cell **7 Powers / 18 Centres / 2–7 Players**
  strip. It is not interactive and never pretends to be a live inbox.
- **itch.io plaque:** the main game's wax-red bottom-right campaign plaque
  rebuilt as an external link, using the official itch.io controller mark and
  wordmark (local SVGs in `assets/img/itchio-*.svg`). It currently points to
  `https://alzelemon.itch.io/`; replace the `href` in `index.html` with the
  dedicated Paper Alliances page when that page exists.
- **Footer controls:** a small **Credits** button takes the game's bottom-left
  control slot on desktop; the itch plaque takes the bottom-right slot. On
  stacked layouts they become a two-item footer row after the message board.
- **Type:** the game's bundled Cinzel Bold, Barlow Regular, Barlow Semi
  Condensed SemiBold and Crimson Text Regular (all SIL OFL; licence files in
  `assets/fonts/`).
- **Credits:** the dialog now credits terrain cartography, the campaign
  interface, the itch.io logo, the adjudicator, typefaces and dynamic builds.
  The old hard-coded "Windows only / does not exist yet" claim is gone.

On desktop (tested 1440 × 900, 1920 × 1080 and 1024 × 768) the hero stays on
the left, the message board on the right, and the full HUD, top bar, footer
controls and open download list fit one viewport. At widths up to 980 px the
messages stack under the hero, the footer follows the content, and only then
may the page scroll vertically. Closed layouts fit 390 × 844 exactly; 360 × 640,
320 × 568 and 844 × 390 scroll when needed. No tested viewport has horizontal
overflow, clipped titles, overlapping HUD items or a covered Download button.

---

## Files

| Path | Purpose |
| --- | --- |
| `index.html` | Campaign-board scene: responsive 4K map, phase top bar, hero, Download menu, message board, itch.io plaque, credits trigger, dialog, icon sprite and metadata. |
| `styles.css` | Map layer and zoom, dark room lighting, fixed phase bar, letterpaper message board, wax-red plaques, responsive stacked layout, Download reveal, release states and dialog. |
| `script.js` | Reads and validates `releases.json`; formats version/recency/size; detects visitor OS; renders grouped downloads; toggles the map-zoom class with the menu; loading/retry/error handling; keyboard, credits and menu state. |
| `releases.json` | Generated manifest read by the page. Committed as `status: "empty"` until the first sync. |
| `.github/workflows/sync-release.yml` | Scheduled/manual/dispatch workflow: mirror latest stable game release (or newest pre-release while no stable exists), update manifest. |
| `scripts/sync_release.mjs` | Sync implementation: GitHub API calls, package filtering, streaming download/upload, idempotent mirroring, atomic manifest write. |
| `scripts/release-utils.mjs` | Pure naming classifier, OS sorting, version normalization and manifest builders shared by the sync and page tests. |
| `scripts/release-utils.test.mjs` | Unit tests for naming aliases, ignored assets, sort order, version/date/URL validation. |
| `scripts/sync_release.test.mjs` | Integration test with a mock GitHub API: first sync, idempotent re-run, asset additions/replacements, new versions, upload failure/resume, empty/unpublished edge cases. |
| `scripts/cdp_check.mjs` | Dependency-free headless Chrome QA using a local fixture server: visual composition, map decode/zoom, top bar, message board, itch link, OS detection, loading/retry/error, scroll behavior and reduced motion. |
| `scripts/build_map.py` | Rebuilds the responsive graded map assets from the game's 16K `TerrainColor.jpg`. |
| `scripts/prepare_assets.py`, `scripts/package_windows.py` | Legacy source-project helpers retained for icon/social-card/package preparation; not required to serve the site. The new map pipeline is `build_map.py`. |
| `assets/img/map-1901.webp`, `assets/img/map-1901-1920.webp`, `assets/img/map-1901-blur.webp` | 3840 × 2160 desktop map, 1920 × 1080 narrow-screen fallback and tiny first-paint placeholder. |
| `assets/img/itchio-icon.svg`, `assets/img/itchio-wordmark.svg` | Official itch.io controller mark and wordmark, locally hosted and recoloured cream. |
| `assets/fonts/` | Cinzel Bold, Barlow Regular, Barlow Semi Condensed SemiBold, Crimson Text Regular + SIL OFL texts. |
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
- **Map:** desktop loads the 3840 × 2160 WebP (not the fallback); the picture
  decodes before screenshots. Opening Download only changes the map picture
  scale: `1.012 → ~1.036 mid-transition → 1.066`, then back to `1.012` on
  Escape. The message board's bounding box is unchanged by the zoom, and reduced
  motion snaps the framing without any running animation.
- **Main-game HUD language:** the top bar's only text is `Spring 1901`; the
  letterpaper aside holds the summary and `7 / 18 / 2–7` stats; the official
  itch.io icon + wordmark both load; its link is
  `https://alzelemon.itch.io/` with `target="_blank"` and
  `rel="noopener noreferrer"`; the credits button owns the bottom-left slot.
- Menu closed: zero height, `inert`, `aria-hidden`, links cannot take focus.
  Enter opens; Tab lands on a real download button; Escape closes and returns
  focus to Download; outside click closes.
- Release summary shows `v1.2.3` and `2 hours ago` (and updates to `4 hours ago`
  via a clock-focus check) without refetching. Accessible names include version
  and recency.
- OS groups appear in the expected order, with the visitor OS first and badged;
  Linux-visitor and Android-visitor cases are both tested.
- Pre-release UI fixture: `v0.1dev` with `Paper-Alliances-Windows-x64.zip` shows
  the amber **DEV BUILD** badge, omits the “Latest release” wording, labels the
  download link/tooltip as a development build, and keeps the map/summary HUD.
- Missing-OS notice, no-downloads release, no-release manifest, invalid schema,
  slow loading, HTTP 500 + Try again recovery, credits modal and updated build
  copy.
- Many-asset manifest: six packages overflow the inner list and the wheel
  scrolls that list while `window.scrollY` stays 0.
- Layouts at 1440 × 900, 1920 × 1080, 1024 × 768, 390 × 844, 360 × 640,
  320 × 568 and 844 × 390. Desktop checks the hero-left / message-board-right
  composition and one-screen fit; stacked layouts check centred hero and board,
  footer ordering, fixed top bar, no horizontal overflow, and scroll-to-bottom
  reachability of the Credits and itch controls. 390 × 844 closed fits exactly;
  smaller and short-window layouts are allowed to scroll vertically.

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
