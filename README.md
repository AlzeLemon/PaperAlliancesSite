# Paper Alliances — Europe, 1901

A single-screen title scene for **Paper Alliances**, built from the game's own
material. The game's Europa 1901 board fills the screen, dissolves into dark
smoke and pale steam at the edges, and the title sits centred over it on one
line. The only action is a **Download** button that opens three platform bars:
**Windows**, **Linux** and **macOS**.

**Open it:** serve this folder with any static server.

```powershell
# from the repository root
python -m http.server 8090 --directory website
# → http://127.0.0.1:8090/
```

No build step is needed to serve the page. It makes no external requests: no
trackers, analytics, remote fonts, CDNs, video or audio. The server above is
only for local preview; any static host works.

---

## Art direction

- **Background:** the actual 1901 board from the game, not a painted stand-in.
  It is cropped cleanly from `Build/AtlasReview/Overview.png` (inside the
  wooden frame) and gently graded towards the site's candle-lit palette:
  slightly calmer colour, cooler shadows and a little more depth. The resulting
  1920 × 1080 board is `assets/img/map-1901.webp` (161 KB).
- **Foggy borders:** a purpose-built RGBA overlay, `assets/img/mist-border.webp`
  (1440 × 810, 73 KB). It is transparent over the middle of the board and builds
  out of three layers toward the edges: a dark petrol vignette, billowing
  smoke bands, and pale cool-to-warm steam caught in the cloud peaks. It hugs
  any viewport because the overlay is stretched to the screen edges while the
  board itself stays `cover`-cropped.
- **Centre light:** a single CSS radial gradient sits over the board, darkening
  just enough beneath the title and menu for them to read without flattening
  the map. No blur filters, blend-mode stacks or animated textures are used.
- **Title:** "PAPER ALLIANCES" on **one line**, centred in the game's Cinzel
  Bold, cream on dark, with a restrained two-layer shadow.
- **Menu:** the game's wax-red Download bar and dark petrol platform bars with
  brass icons and near-square corners, sized like the in-game title menu.
- **Type:** only the game's bundled fonts — Cinzel Bold, Barlow Semi Condensed
  SemiBold and Barlow Regular. No Instrument Serif or Crimson Text remains.
- **Copy:** none beyond the name, "Europe / 1901", the platform labels and the
  word "Credits". The description, footer and feature copy were removed.

### Composition

The eyebrow mark, one-line title and Download menu form one centred stack,
centred both horizontally and vertically. Opening the platform list grows the
stack while it stays centred (the layout settles smoothly with the height
transition). Verified centred at 1440 × 900, 1920 × 1080, 390 × 844, 360 × 640,
320 × 568 and 844 × 390, both closed and open.

`CREDITS` is a small, low-contrast label in the top-right corner — the only
persistent element outside the centred stack. Nothing else sits at the bottom
of the screen. It opens a short modal panel for map, rules, type and build
credits.

---

## The Download interaction

`Download` is a real button with `aria-expanded` and `aria-controls`. Clicking
it (or pressing Enter / Space) adds `.is-open` to the menu:

1. The platform list's CSS grid row grows from `0fr` to `1fr`.
2. **Windows**, **Linux** and **macOS** rows arrive with a 60/130/200 ms stagger
   and a short fade-and-lift animation. The Download arrow rotates from right
   to down.
3. A second click, Escape or a click outside closes the list; focus stays on
   the Download button when Escape is used.
4. Closed rows are `inert` and `aria-hidden`, so they are not tabbable or in the
   accessibility tree. With JavaScript off, the three rows are plain visible
   links/buttons beneath Download and the Windows download still works.

| Button | State | What happens |
| --- | --- | --- |
| **Windows** | Available | Downloads `downloads/PaperAlliances-Windows-x64.zip` (x64 · 1.3 GB) |
| **Linux** | Not available yet | Shows a notice: there is no playable Linux build; the Linux package is a dedicated server, not a game client. |
| **macOS** | Not available yet | Shows a notice: there is no macOS player build; the current player and its adjudicator are Windows x64 only. |

The unavailable rows are honest and clickable for an explanation rather than
pointing at fake files or being quietly hidden.

---

## Efficiency

The page is deliberately small and quiet:

| Resource | Decoded size |
| --- | --- |
| `map-1901.webp` | 161.0 KB |
| `mist-border.webp` | 73.1 KB |
| Cinzel Bold | 67.2 KB |
| Barlow Semi Condensed SemiBold | 107.2 KB |
| Barlow Regular | 101.6 KB |
| CSS + JS + HTML | 34.1 KB |
| Favicon | 1.8 KB |
| **Total, page load** | **≈ 546 KB, 9 requests** |

- Two static WebP images, three local font files, one HTML, one CSS, one tiny
  JS file. No JS libraries or frameworks.
- No ongoing animations when idle (`getAnimations()` running = 0); the only
  motion is the Download reveal and the dismissible notice.
- No `backdrop-filter`, blur filters, canvas, WebGL, video or audio loops.
- The mist border is pre-rendered at 1440 × 810 and stretched to the viewport;
  the board is 1920 × 1080 and cover-cropped.
- No external requests at runtime.
- `prefers-reduced-motion` keeps the reveal instantaneous instead of animated.

---

## Files

| Path | Purpose |
| --- | --- |
| `index.html` | Centred one-line title, Download control, three platform rows, credits dialog, icon sprite and metadata. |
| `styles.css` | Board + mist scene layers, gauntlet-tested responsive type, Download animation, dialog, notice and centring rules. |
| `script.js` | Download open/close, notices, credits dialog, keyboard handling and page scroll lock. |
| `assets/img/map-1901.webp` | Graded crop of the game's Europa 1901 board, 1920 × 1080. |
| `assets/img/mist-border.webp` | Pre-rendered smoke/steam border with transparency in the centre. |
| `assets/fonts/` | Cinzel Bold, Barlow Regular, Barlow Semi Condensed SemiBold + SIL OFL texts. |
| `downloads/` | Windows x64 ZIP, `.sha256` sidecar, `build.json`, `zip-verify.json`. |
| `og-image.jpg` | 1200 × 630 share card composed from the same board, mist, title and Download bar. |
| `favicon-32.png`, `apple-touch-icon.png`, `assets/img/icon-64.png` | Envelope-seal site icons. |
| `scripts/prepare_assets.py` | Rebuilds the board crop, mist overlay, icons and share card from the game project. |
| `scripts/package_windows.py` | Re-packages `Build/Current` and refreshes checksum/build metadata. |
| `scripts/cdp_check.mjs` | Headless-Chrome visual, interaction, layout and weight QA. |

`website-preview/` (one level above this folder) holds the current visual QA:
`desktop-closed.png`, `desktop-open.png`, `desktop-linux-notice.png`,
`mobile-open.png`, `landscape-open.png` and `report.json`.

---

## Download

- **File:** [downloads/PaperAlliances-Windows-x64.zip](downloads/PaperAlliances-Windows-x64.zip)
- **Size:** 1,322,775,413 bytes (1.3 GB) — Windows x64
- **SHA-256:** `c4a69bd4d3e90f334a60e69330f7e1ff31f50890e113ed2224b187140b04562d`
- **Packaged:** 16 December 2026 from `Build/Current`
- **Contents:** every file from `Build/Current` under `PaperAlliances/`, plus
  `READ_ME_FIRST.txt` at the archive root with extract, play and control notes.
- **Verified:** full zip CRC check (`zipfile.testzip()`), 436 entries; HTTP HEAD
  returns `200` with the exact byte count.

**Linux and macOS players do not exist yet.** The game README says the bundled
rules adjudicator is a Windows executable and phase resolution needs Windows;
`Adjudicator.cs` invokes `congress-adjudicator.exe`; only Windows build support
is installed in the local Unity editor; and the Linux artefact in
`Build/DedicatedServer` is a server, not a client. When native player builds
exist, add them to `downloads/` and turn the matching unavailable button into a
link.

---

## QA — latest headless-Chrome run

Tested at 1440 × 900, 1920 × 1080, 390 × 844, 360 × 640, 320 × 568 and
844 × 390:

- Console errors, page errors, failed requests, bad responses, external
  requests: **0 / 0 / 0 / 0 / 0**
- Title: **one line** at every tested size (CSS `nowrap`, one client-rect line)
  and horizontally centred; the whole stack is centred both axes when closed
  and open at every tested size; every element is inside the viewport
- Scroll: `scrollHeight == innerHeight`, `overflow: hidden`, and simulated
  wheel gestures in both directions leave `scrollY` at **0**
- Description removed (`hasDescription: false`); footer removed
  (`footer`/`.foot` count 0); no "Pass and Play" footer copy in the DOM
- Backgrounds: `map-1901.webp` is the `cover` background; `mist-border.webp`
  is the pseudo-element overlay; the radial centre veil is present
- Idle animations: **0**; page load: **9 resources / ≈ 546 KB decoded**
- Download menu: 0 px, `inert`, `aria-hidden` when closed; mid-animation sample
  **143 px** with **16 running animations**; final **178 px**, all three opacities
  1, labels Windows / Linux / macOS, `aria-expanded="true"`
- Keyboard: Enter opens, Tab lands on the Windows link, Escape closes and
  returns focus to `#download-toggle`; collapsed rows cannot receive focus
- Unavailable rows: Linux and macOS notices display correctly, stay open, fit
  on mobile, do not scroll the page
- Credits dialog: opens modally, fits at 1440 × 900 (600 × 487), Escape closes
  it and returns focus to the Credits trigger
- Reduced motion: menu opens, 0 running animations, rows immediately opacity 1
- Windows download endpoint: HTTP **200**, content-length **1322775413**

Reproduce:

```powershell
python website/scripts/prepare_assets.py
python website/scripts/package_windows.py

# terminal 1
python -m http.server 8090 --directory website
# terminal 2
node website/scripts/cdp_check.mjs
```

`prepare_assets.py` uses Python with Pillow + NumPy. `cdp_check.mjs` expects
Chrome at the path at the top of the file and the site on port 8090; it writes
its screenshots and `report.json` to `website-preview/`. Change those constants
if your environment differs.

---

## Deploying

Upload this folder's contents as static files. For social previews, replace the
relative `og:image` / `twitter:image` values in `index.html` with absolute URLs
once the final domain is known. No server-side logic is needed; the ZIP is a
normal static file.
