# Paper Alliances — Europe, 1901

A campaign-board landing page for **Paper Alliances**, built from the game's
own Spring 1901 political campaign board, campaign header, letterpaper message panels and
wax-red menu language. The map fills the screen and eases in slightly when
**Download** opens. A release line keeps the version and recency visible, and
packages are grouped and sorted by OS. A field guide, privacy policy and report
page use the same letterpaper styling.

## Quick preview

```powershell
# from the repository root
python -m http.server 8090
# → http://127.0.0.1:8090/
```

No build step is required. The page reads `releases.json` from this folder.
The sync workflow replaces that generated manifest whenever the game release
changes; when no release has been published, it contains the empty state
("No release published yet").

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
  safety-net check, a manual Run workflow button with a **Force** option that
  redeploys even when the manifest is unchanged, and a `repository_dispatch`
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
   **Actions → Sync latest game release** in `PaperAlliancesSite` (tick
   **Force** to redeploy even when `releases.json` is unchanged), or wait for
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

- A persistent recency line under **Download** reads `Released 2 hours ago` (or
  `just now`, days, months, years). It refreshes every minute while the page is
  open. Hovering it shows the exact local date and time.
- Version and dev status are printed **inside each download row**, after the
  OS/architecture label and before the format/size: `Windows x64  v0.1dev  DEV BUILD  ZIP · 1.21 GB`.
  A pre-release fallback also gets an amber summary dot and says “development
  build” in the link's accessible name/tooltip. It never claims to be the
  latest stable release; a stable release always wins once one exists.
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

- **High-resolution political map:** a clean 3840 × 2160 capture of the game's
  Spring 1901 `CampaignMap` rendered from Unity at 4608 × 2592, cropped inside
  the wooden frame and perspective-rectified to 16:9. It shows all seven
  powers' **1901 country colours**, province labels and starting units. The
  desktop source is `assets/img/map-1901.webp` (713 KB); narrow screens get
  `map-1901-1920.webp` at 1920 × 1080 (192 KB) through `srcset`. A tiny
  480 × 270 `map-1901-blur.webp` paints behind the picture so the first frame
  has the right composition while the full map decodes. The current captures
  have been graded and written with `python scripts/build_map.py --source
  <rectified-3840x2160.png>`.
- **Zoom on Download:** `.scene.is-download-open` eases the map picture from
  scale 1.012 to **1.14** over 1.15 s (origin `56% 48%`), and the Download
  button itself grows to **1.06** while its menu is open. The title, message
  board, top bar and footer controls stay put. Closing via Download, Escape or
  an outside click eases everything back. Reduced-motion mode makes the state
  change instant and keeps the final framing.
- **Fog:** the original `assets/img/mist-border.webp` procedural mist sits above
  the map and below the HUD — dark billows and pale steam around the edges with
  a clear centre behind the hero. On download-open it zooms outward from
  scale 1.005 to **1.24** while fading from 0.96 to **0**, then returns on
  close. It is fixed and non-interactive, so it never blocks clicks.
- **Campaign top bar:** a fixed navy strip with the game's brass hairline,
  wine-red under-edge and a centred dark plaque. It is deliberately decluttered
  to one piece of text — **Spring 1901** — flanked by rules and tiny brass
  diamonds. There are no radio controls, flags, supply counts or player stats.
- **Hero:** the Cinzel wordmark is **centred on one line on every viewport**,
  with the `EUROPE / 1901` eyebrow, tagline and Download menu centred beneath
  it. The HTML and CSS carry explicit comments to keep the wordmark centred
  and single-line; browser QA enforces both. On desktop the whole hero stack is
  also **centred vertically on the viewport**. Narrow viewports use the same
  horizontally centred stack.
- **Message board:** a fixed aside almost glued to the right viewport edge
  (`5–10 px` gap) on desktop, anchored in the lower-right above the How to Play
  plaque so it never collides with the vertically centred hero. It uses the
  game's dark navy header and letterpaper body, the reading face Crimson Text,
  a small campaign summary and a three-cell
  **7 Powers / 34 Centres / 7 Players** strip. The copy reflects the current
  demo: 34 supply centres on the board, all seven cabinets active in local
  Sandbox play, and a player count of exactly seven for online games. On
  stacked narrow screens it returns to normal flow after the hero.
- **How to Play plaque:** the main game's wax-red bottom-right campaign plaque
  is now an internal link to [how-to-play.html](how-to-play.html), with a local
  open-book icon from the page's SVG sprite. The old external itch.io button and
  its local logo assets have been removed.
- **Footer controls:** small **Credits** and **Privacy** controls take the
  game's bottom-left control slot on desktop; the How to Play plaque takes the
  bottom-right slot. On stacked layouts they share a footer row after the
  message board.
- **Type:** the game's bundled Cinzel Bold, Barlow Regular, Barlow Semi
  Condensed SemiBold and Crimson Text Regular (all SIL OFL; licence files in
  `assets/fonts/`).
- **Credits:** the dialog credits the campaign cartography, the campaign
  interface, the adjudicator, typefaces and dynamic builds. The old hard-coded
  "Windows only / does not exist yet" claim is gone.

### Privacy policy

- A dedicated [privacy.html](privacy.html) page explains the site's data
  practices in a letterpaper legal document that matches the campaign style.
  It is linked as **Privacy** beside **Credits** in the landing-page footer,
  and its back link returns to the game page.
- The policy covers the website and the online multiplayer service at
  `play.paper-alliances.com`. It explains that the site has no accounts, forms,
  newsletter, analytics, advertising or tracking code of its own, and that its
  code sets no cookies or browser storage. It also covers request data handled
  by Cloudflare, direct GitHub download links, the automatic version check on
  the game's title screen, what online play stores (player names, countries,
  orders, match history, messages, hashed credentials and connection metadata),
  retention (finished matches are kept for 7 days after their last activity),
  security, privacy rights, children's privacy and changes.
- Privacy questions and data requests go to **contact@paper-alliances.com**.
  The page is HTML and CSS only (no JavaScript). It makes no third-party
  requests while reading; Cloudflare and GitHub policy links open only when a
  visitor chooses them. The visible "Last updated" date records the policy
  revision.

### How to Play guide and report page

- [how-to-play.html](how-to-play.html) is the destination for the landing
  page's red How to Play plaque. It explains the goal and victory rules, the
  difference between Sandbox and online multiplayer, the five steps of a turn,
  the six order types, supply centres and winter adjustments, map and keyboard
  controls, and online chat and reconnection.
- [report.html](report.html) is served at `/report`, the feedback link in the
  game's welcome message. It is deliberately just a placeholder: it tells
  visitors to contact **contact@paper-alliances.com** to report a bug.
- Both pages match the privacy policy's letterpaper document layout, are
  responsive down to 320 px, use only local assets and need no JavaScript.

On desktop (tested 1440 × 900, 1920 × 1080, 1366 × 768, 1280 × 720 and 1024 × 768) the hero is centred
horizontally and vertically, the message board hugs the lower-right edge, and the full HUD, top bar, footer
controls and open download list fit one viewport. At widths up to 980 px the
messages stack under the hero, the footer follows the content, and only then
may the page scroll vertically. Closed layouts fit 390 × 844 exactly; 360 × 640,
320 × 568 and 844 × 390 scroll when needed. No tested viewport has horizontal
overflow, clipped titles, overlapping HUD items or a covered Download button.

---

## Files

| Path | Purpose |
| --- | --- |
| `index.html` | Campaign-board scene: responsive 4K map, phase top bar, hero, Download menu, message board, footer links, How to Play plaque, credits dialog, icon sprite and metadata. |
| `how-to-play.html` | Field guide: goal, Sandbox and online modes, turn walkthrough, orders, victory, map controls, online play and help links. |
| `privacy.html` | Privacy policy for the Site and Online Service: scope, data practices, storage and retention, third-party services, rights, email contact and back link. |
| `report.html` | Static `/report` bug report placeholder: tells visitors to email `contact@paper-alliances.com`. |
| `sitemap.xml` | Canonical URLs for the landing page, field guide, privacy policy and report page. |
| `styles.css` | Map layer and zoom, dark room lighting, fixed phase bar, letterpaper message board and documents, wax-red plaques, field-guide components, responsive stacked layout, Download reveal, release states and dialog. |
| `script.js` | Reads and validates `releases.json`; formats version/recency/size; detects visitor OS; renders grouped downloads; toggles the map-zoom class with the menu; loading/retry/error handling; keyboard, credits and menu state. |
| `releases.json` | Generated manifest read by the page. Committed as `status: "empty"` until the first sync. |
| `.github/workflows/sync-release.yml` | Scheduled/manual/dispatch workflow: mirror latest stable game release (or newest pre-release while no stable exists), update manifest. |
| `scripts/sync_release.mjs` | Sync implementation: GitHub API calls, package filtering, streaming download/upload, idempotent mirroring, atomic manifest write. |
| `scripts/release-utils.mjs` | Pure naming classifier, OS sorting, version normalization and manifest builders shared by the sync and page tests. |
| `scripts/release-utils.test.mjs` | Unit tests for naming aliases, ignored assets, sort order, version/date/URL validation. |
| `scripts/sync_release.test.mjs` | Integration test with a mock GitHub API: first sync, idempotent re-run, asset additions/replacements, new versions, upload failure/resume, empty/unpublished edge cases. |
| `scripts/cdp_check.mjs` | Dependency-free headless Chrome QA using a local fixture server: visual composition, map decode/zoom, top bar, message board, How to Play CTA, guide, report and privacy pages, OS detection, loading/retry/error, scroll behavior and reduced motion. |
| `scripts/build_map.py` | Grades and writes the responsive map assets from the rectified 3840 × 2160 Spring 1901 political board capture. |
| `scripts/prepare_assets.py`, `scripts/package_windows.py` | Legacy source-project helpers retained for icon/social-card/package preparation; not required to serve the site. The new map pipeline is `build_map.py`. |
| `assets/img/map-1901.webp`, `assets/img/map-1901-1920.webp`, `assets/img/map-1901-blur.webp` | 3840 × 2160 desktop map, 1920 × 1080 narrow-screen fallback and tiny first-paint placeholder. |
| `assets/img/mist-border.webp` | 1920 × 1080 procedural edge fog (transparent centre) that zooms away when Download opens. |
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
  decodes before screenshots. Opening Download changes the map picture scale:
  `1.012 → mid-transition → 1.14`, then back to `1.012` on Escape. The fog
  clears from 0.96 to 0 while scaling 1.005 → 1.24, the Download button grows
  from 1 to 1.06, and the message board's bounding box is unchanged. Reduced
  motion snaps the framing without any running animation.
- **Main-game HUD language:** the wordmark is centred and exactly one line on
  every size (the code comments guarding this are backed by Range-rect layout
  checks), and on desktop its hero rect is centred vertically to within 1.5 px;
  the top bar's only text is `Spring 1901`; the letterpaper aside holds
  the corrected 34-centre campaign summary and `7 / 34 / 7` stats (7 Powers,
  34 Centres, 7 Players) and, on
  desktop, ends within 16 px of the right viewport edge. The How to Play plaque
  carries the local `#i-open-book` icon, links to `how-to-play.html` without a
  new-tab target, has no images, and no itch.io reference remains in the page.
  The credits button owns the bottom-left slot.
- Menu closed: zero height, `inert`, `aria-hidden`, links cannot take focus.
  Enter opens; Tab lands on a real download button; Escape closes and returns
  focus to Download; outside click closes.
- Release summary shows `Released 2 hours ago` (and updates to `4 hours ago` via
  a clock-focus check) without refetching. Each download row prints its version
  after the OS/architecture text and before the format/size meta; accessible
  names include version and recency.
- OS groups appear in the expected order, with the visitor OS first and badged;
  Linux-visitor and Android-visitor cases are both tested.
- Pre-release UI fixture: `v0.1dev` with `Paper-Alliances-Windows-x64.zip` shows
  its version and **DEV BUILD** pill inline between `Windows x64` and
  `ZIP · 1.21 GB`, uses the amber summary dot, labels the download
  link/tooltip as a development build, and fits that row at 390 px and 320 px.
- Missing-OS notice, no-downloads release, no-release manifest, invalid schema,
  slow loading, HTTP 500 + Try again recovery, credits modal and updated build
  copy.
- Privacy link in the footer, and the privacy page at desktop, mobile and tiny
  phone widths: headings including online multiplayer, revision date, official
  Cloudflare and GitHub policy links, `contact@paper-alliances.com`, the
  automatic version check on the title screen, finished-match retention of
  7 days after last activity, no itch.io links, back link, no horizontal
  overflow or clipped text, local fonts and map, zero scripts, and zero
  third-party requests.
- How to Play page at the same widths: all seven sections, corrected 18-of-34
  goal, Sandbox and seven-player online rules, Windows x64 note, five steps,
  six order cards, ten control rows, help links, no sideways table scroll, no
  clipped text, zero scripts and zero third-party requests. The report page is
  checked at `/report` for placeholder wording, the
  `contact@paper-alliances.com` mailto action, layout and back navigation.
- Canonical and social metadata on every page, and the four canonical URLs in
  `sitemap.xml`, including Cloudflare's clean-URL forms for the HTML files and
  `/report` for the bug report page.
- Many-asset manifest: six packages overflow the inner list and the wheel
  scrolls that list while `window.scrollY` stays 0.
- Layouts at 1440 × 900, 1920 × 1080, 1366 × 768, 1280 × 720, 1024 × 768, 390 × 844, 360 × 640,
  320 × 568 and 844 × 390. Desktop checks the horizontally and vertically centred hero / edge-hugging
  message-board composition and one-screen fit; stacked layouts check centred hero and board,
  footer ordering, fixed top bar, no horizontal overflow, and scroll-to-bottom
  reachability of the Credits and How to Play controls. 390 × 844 closed fits exactly;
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
or framework. `releases.json`, `privacy.html`, `how-to-play.html` and
`report.html` must be deployed alongside `index.html`; `.github`, docs,
scripts and tests are not required by the static host. `report.html` provides
`/report`, which the game's welcome message opens in a browser.

- Production runs on **Cloudflare Pages** at <https://paper-alliances.com/>. The
  apex domain is canonical. Keep `www.paper-alliances.com` redirected to the apex
  and enable Cloudflare's **Always Use HTTPS** setting at the zone level; neither
  is controlled by files in this repository.
- Any push to `main`, including the workflow's `releases.json` commit, is deployed
  by Cloudflare Pages. If hosting moves, connect the repository to the new host.
- A private repository's Releases are only downloadable to signed-in users with
  access. Make `PaperAlliancesSite` public when anonymous downloads are wanted.
- The canonical URLs in `index.html`, `how-to-play.html`, `privacy.html`,
  `report.html` and `sitemap.xml` use the production domain. Cloudflare Pages
  serves `how-to-play.html` at `/how-to-play`, `privacy.html` at `/privacy` and
  `report.html` at `/report`; the canonical links and sitemap use those clean
  URLs. Update them together if the site moves to another domain.
- Update the fixed `https://github.com/AlzeLemon/PaperAlliancesSite/releases`
  fallback links in `script.js` / `index.html` if the website repository is ever
  renamed.
