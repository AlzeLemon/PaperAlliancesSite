# Publishing a game release that appears on the website

The website never reads the private `AlzeLemon/DiplomacyGame` repository from the
browser. A GitHub Actions workflow in **this** repository reads the latest game
release using a secret token (falling back to the newest published pre-release
only while no stable release exists), copies the recognized player packages into
a GitHub Release here, and commits a small `releases.json` manifest. The page
then reads that manifest and links to the mirrored files.

```
DiplomacyGame release (private) · latest stable, or newest pre-release if no stable exists
        │  GAME_REPO_TOKEN, read-only, server side
        ▼
PaperAlliancesSite · Sync latest game release
        │  mirrors player packages → a release in PaperAlliancesSite
        │  writes releases.json
        ▼
Browser → releases.json → GitHub Release download URLs
```

No token is ever sent to the browser.

---

## One-time setup

Do these once, in the website repository.

### 1. Let the website read the private game repository

Create a **fine-grained personal access token**:

1. GitHub → your avatar → **Settings → Developer settings → Personal access
   tokens → Fine-grained tokens → Generate new token**.
2. Resource owner: `AlzeLemon`.
3. Repository access: **Only select repositories → `AlzeLemon/DiplomacyGame`**.
4. Repository permissions: **Contents: Read-only**. (`Metadata: Read-only` is
   added automatically and is enough for the repository check.)
5. Generate the token and copy it.

In `AlzeLemon/PaperAlliancesSite` → **Settings → Secrets and variables → Actions
→ New repository secret**:

- Name: `GAME_REPO_TOKEN`
- Secret: the token you just created

Set an expiry reminder. If the token expires, the sync workflow fails closed:
the existing downloads stay online, but nothing updates.

### 2. Let the workflow publish its mirror and commit the manifest

The workflow requests `contents: write` for this repository's built-in
`github.token`, which is enough for creating releases and pushing
`releases.json`. No extra write token is needed here.

If the repository or organisation restricts Actions, allow workflows to write
repository contents. If `main` is protected, let the Actions bot push to it (or
run the sync and merge its `releases.json` commit yourself).

### 3. Make the website and its mirror reachable by your audience

- Downloads are served from **this repository's** GitHub Releases. Private
  repositories have private release assets.
- If visitors should download without a GitHub account, make
  `PaperAlliancesSite` **public** (free GitHub Pages also requires a public
  repository). Only the mirrored, recognized player packages become public;
  `DiplomacyGame` can stay private.
- If the site is private and only collaborators use it, keep the repository
  private. Everyone using it must be signed in to GitHub with access.
- If the site is hosted on another static host, make sure it serves
  `releases.json` from the repository root after each sync commit. Any static
  host works; there is no server-side code.

### 4. Optional: make a new release sync immediately

Without a release notification the site still catches up on the safety-net
schedule (four checks a day) or when you run **Sync latest game release**
manually. For a near-instant update:

1. Create another fine-grained token, this time for
   **`AlzeLemon/PaperAlliancesSite`** with **Contents: Read and write**.
2. In `AlzeLemon/DiplomacyGame` → **Settings → Secrets and variables → Actions
   → New repository secret**, add it as `SITE_REPO_TOKEN`.
3. Copy [`docs/game-repo-release-notify.yml`](docs/game-repo-release-notify.yml)
   to `DiplomacyGame/.github/workflows/notify-paper-alliances-site.yml` and
   commit it.

That workflow sends a `repository_dispatch` (`game-release`) when a release is
published, edited, unpublished or deleted. It does not react to asset uploads
made after publishing, so upload assets first; otherwise run the site sync by
hand.

To pull the latest release right now, run **Sync latest game release → Run
workflow** on `main`. Tick **Force a sync and redeploy even when the latest
release looks unchanged** to create an empty sync commit when `releases.json`
is already current; this gives the hosting/CDN a fresh deploy to pick up.

---

## Publishing a build

Do all of this in **`AlzeLemon/DiplomacyGame` → Releases**. Do not upload build
files as git blobs or to `PaperAlliancesSite`'s Releases yourself; the action
manages the mirror.

1. **Package the player builds.** Examples: `PaperAlliances-Windows-x64.zip` or
   `Paper-Alliances-Windows-x64.zip`. Upload every OS for the version to the
   **same** release.
2. Open **Releases → Draft a new release**.
3. Create a new tag such as `v1.0.0`. Use a new tag for every version; a tag
   cannot be reused for a different build. Semantic versions are recommended;
   the site displays the tag with a leading `v` (so `v1.0.0` becomes `v1.0.0`
   in the UI, and `1.0.0` also becomes `v1.0.0`). Non-numeric tags are shown
   verbatim.
4. Give the release a title (for example `Paper Alliances 1.0.0`).
5. **Upload the packages before publishing.** Use the naming convention below.
6. Leave **Set as a pre-release** unchecked for a stable release (and check
   **Set as the latest release** where the form offers it). A development build
   may be marked as a pre-release; it is used while the repository has **no
   stable release at all**, and the page labels it **DEV BUILD**. Once any
   stable release exists, the newest stable release takes over and pre-releases
   are no longer shown.
7. Click **Publish release**. With the optional notifier, the site sync starts
   within seconds. Otherwise open `PaperAlliancesSite` → **Actions → Sync latest
   game release → Run workflow** on `main` (tick **Force** if you want to force
   a redeploy), or wait for the six-hourly check.

### Asset naming convention

```text
PaperAlliances-<OS>-<architecture>.<extension>
Paper-Alliances-<OS>-<architecture>.<extension>
```

Canonical examples:

```text
PaperAlliances-Windows-x64.zip
Paper-Alliances-Windows-x64.zip
PaperAlliances-Windows-arm64.zip
PaperAlliances-Linux-x64.tar.gz
PaperAlliances-Linux-arm64.tar.gz
PaperAlliances-macOS-universal.dmg
PaperAlliances-macOS-arm64.zip
```

- **OS:** `Windows`, `Linux`, `macOS`. ASCII aliases `win`, `mac`, `osx` are
  recognized too, but use the canonical names.
- **Architecture:** `x64`, `arm64`, `x86`, `universal`. Recognized aliases:
  `amd64`/`x86_64` → x64, `aarch64` → arm64, `i386`/`i686` → x86, `all` →
  universal.
- **Extensions:** `.zip`, `.tar.gz`, `.tgz`, `.tar.xz`, `.txz`, `.dmg`, `.pkg`,
  `.exe`, `.msi`, `.AppImage`, `.deb`, `.rpm`. Case is ignored.
- The product prefix may be `PaperAlliances` or `Paper-Alliances` (or
  `Paper_Alliances`). Separators are hyphens; the name must match the full
  pattern through the extension.
- The version belongs in the **release tag**, not the file name. Files with an
  extra suffix such as `-v1.0.0`, `-portable`, `-setup` or `-server` do not
  match and are not offered.
- A missing OS is fine: the page says which OS has no build in that release.
- Multiple architectures/packages for one OS are fine: they are listed together
  under that OS heading and sorted deterministically.

Only recognized player packages are mirrored. Checksum/signature sidecars
(`.sha256`, `.sig`, `.asc`, `.blockmap`, …), `.pdb` files, server/dedicated
packages, and arbitrary extra files are ignored so that a checksum or admin
tool never appears as a download button. The workflow log lists non-sidecar
files it had to ignore; if a build is missing, check that log first.

### What the page shows

- The **version** comes from the release tag.
- Each download row shows the version **after the OS/architecture label and
  before the format/size**, e.g. `Windows x64  v0.1dev  DEV BUILD  ZIP · 1.21 GB`.
  A pre-release fallback gets the **DEV BUILD** pill inline and an amber summary
  dot, so a development build is never presented as stable.
- **Recency** comes from the upstream release's `published_at` timestamp and is
  recalculated in the visitor's browser every minute. The line under Download
  reads `Released 2 hours ago`; hovering it shows the exact local release date
  and time.
  Editing a release later does not make it look newly built; publish a new
  release for a new date.
- Packages are grouped and sorted by OS: **Windows, Linux, macOS** by default.
  The visitor's detected desktop OS is moved first and marked **Your device**.
  Android, iOS, ChromeOS, tablets and unknown systems keep the plain order.
- Each button shows OS, architecture, package format and file size. Its
  accessible name and tooltip include the full filename, version, OS,
  architecture, format, size and recency.
- Loading, no release yet, a release with no matching packages, and a failed
  manifest request all have their own honest state and a **Try again** button.
  There are no dead or fake download buttons.

---

## How updates and edge cases behave

| Situation | What happens |
| --- | --- |
| Draft release | Ignored. Only published releases are candidates. |
| Pre-release checkbox checked | Ignored while any stable release exists. If no stable release exists, the newest published pre-release is used and the page marks it **DEV BUILD**. |
| Several OS uploads in one release | All recognized packages appear, grouped by OS, with the same version/date. |
| Separate releases for Windows, Linux and macOS | Only the selected release (latest stable, or newest pre-release while no stable exists) is mirrored; upload all OS packages to that one release. |
| You add/replace an asset after publishing | The next sync detects the new asset fingerprint, creates a fresh mirror release, and updates `releases.json`. Run the sync manually (or wait for the schedule); asset uploads do not send the optional release event. |
| You edit only notes/title, or re-run with no changes | No duplicate mirror, no new uploads, no manifest churn. |
| No published stable release, or the latest was deleted/unpublished | The next sync uses the newest published pre-release if one exists (labelled **DEV BUILD**); otherwise it writes the empty manifest. Existing mirror releases are kept so old download URLs do not break. |
| One OS is missing in the latest release | Its group is absent and a line names it under **No build in this release**. No hard-coded "Not available yet" claims survive. |
| Renamed/mistyped asset | It is not shown. Correct the filename by replacing the asset in the release, then run the sync. |
| Release has no matching assets | The site shows "No player downloads in this release", rather than showing old builds. |
| Sync/upload/download fails | The workflow fails before committing `releases.json`; the previous working downloads remain live. Re-run it; an unfinished mirror draft is resumed, and published mirrors are immutable-ish (new tag on changed assets). |
| `GAME_REPO_TOKEN` expires or lacks access | The workflow fails at the repository check and leaves the last good manifest untouched. Renew the secret. |
| Scheduled workflow was paused after 60 days without repository activity | Re-enable it from the Actions tab and run it manually, or use the optional release-event notifier. |
| Asset larger than GitHub's 2 GiB release-asset limit | GitHub rejects the upload; split packaging is not supported by this naming contract. |
| Visitor is not signed in while site/repo is private | GitHub returns 404/auth for release assets. Make the website repository public or sign in with access. |
| Visitor has an unknown OS or phone/tablet | All builds stay usable in base OS order; no wrong "Your device" badge. |
| Manifest response is slow or fails | Up to 12 seconds is allowed, then the page shows an error with **Try again**. It never silently falls back to an unverified download. |
| Manifest is stale in a CDN cache | The page uses `cache: 'no-store'`; after the `releases.json` commit deploys, a refresh gets the new manifest. |

### Rolling back

- To return to an earlier stable build, publish a new stable release containing
  the earlier assets (new tag/version), or use GitHub's release controls to make
  the intended stable release the latest. The site follows GitHub's latest
  stable release, not semver ordering. Pre-releases are only a fallback while
  no stable release exists.
- Do not delete the site's `game-r…` mirror releases unless you also accept
  breaking previously shared download links. They are kept deliberately.

### Release security

- `GAME_REPO_TOKEN` belongs only in `PaperAlliancesSite` Actions secrets and
  should be read-only on `DiplomacyGame`.
- `SITE_REPO_TOKEN` belongs only in `DiplomacyGame` Actions secrets and should
  write only to `PaperAlliancesSite`.
- The browser only sees `releases.json` and public mirror URLs. No token is in
  the page, source, or built files.
- The mirror release body is generated by the workflow; upstream release notes
  are not copied into the public mirror.
