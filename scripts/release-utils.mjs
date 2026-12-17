/**
 * Pure helpers for turning a GitHub release into the website's release manifest.
 * Kept dependency-free so both the sync workflow and its tests can import them.
 */

export const SCHEMA_VERSION = 1;
export const OS_ORDER = Object.freeze(['windows', 'linux', 'macos']);
export const OS_LABELS = Object.freeze({
  windows: 'Windows',
  linux: 'Linux',
  macos: 'macOS',
});
export const ARCH_LABELS = Object.freeze({
  x64: 'x64',
  arm64: 'arm64',
  x86: 'x86',
  universal: 'Universal',
});
export const FORMAT_LABELS = Object.freeze({
  zip: 'ZIP',
  'tar.gz': 'TAR.GZ',
  tgz: 'TGZ',
  'tar.xz': 'TAR.XZ',
  txz: 'TXZ',
  dmg: 'DMG',
  pkg: 'PKG',
  exe: 'EXE',
  msi: 'MSI',
  appimage: 'AppImage',
  deb: 'DEB',
  rpm: 'RPM',
});

const ARCH_ORDER = Object.freeze({ x64: 0, arm64: 1, x86: 2, universal: 3 });
const ASSET_PATTERN =
  /^Paper[-_]?Alliances[-_](windows|win|linux|macos|mac|osx)[-_](x64|amd64|x86_64|arm64|aarch64|x86|i386|i686|universal|all)\.(zip|tar\.gz|tgz|tar\.xz|txz|dmg|pkg|exe|msi|appimage|deb|rpm)$/i;

const OS_ALIASES = Object.freeze({
  windows: 'windows',
  win: 'windows',
  linux: 'linux',
  macos: 'macos',
  mac: 'macos',
  osx: 'macos',
});
const ARCH_ALIASES = Object.freeze({
  x64: 'x64',
  amd64: 'x64',
  x86_64: 'x64',
  arm64: 'arm64',
  aarch64: 'arm64',
  x86: 'x86',
  i386: 'x86',
  i686: 'x86',
  universal: 'universal',
  all: 'universal',
});

/** Files that commonly accompany a build and must never become download buttons. */
export function isAuxiliaryAsset(name) {
  return (
    typeof name === 'string' &&
    /(?:\.sha(?:1|224|256|384|512)|\.md5|\.sig|\.asc|\.minisig|\.blockmap|\.json|\.ya?ml|\.txt|\.md|\.pdb)$/i.test(
      name
    )
  );
}

/**
 * Recognize only player packages following the documented naming convention:
 *   PaperAlliances-<OS>-<architecture>.<extension>
 *   Paper-Alliances-<OS>-<architecture>.<extension>
 * Returns null for checksums, server builds, source bundles and unknown names.
 */
export function classifyAsset(name) {
  if (typeof name !== 'string' || !name || /[\\/]/.test(name)) return null;
  if (isAuxiliaryAsset(name)) return null;

  const match = ASSET_PATTERN.exec(name);
  if (!match) return null;

  const rawArch = match[2].toLowerCase();
  const rawFormat = match[3].toLowerCase();
  return {
    os: OS_ALIASES[match[1].toLowerCase()],
    arch: ARCH_ALIASES[rawArch],
    format: FORMAT_LABELS[rawFormat] || rawFormat.toUpperCase(),
  };
}

export function compareDownloads(a, b) {
  return (
    OS_ORDER.indexOf(a.os) - OS_ORDER.indexOf(b.os) ||
    (ARCH_ORDER[a.arch] ?? 99) - (ARCH_ORDER[b.arch] ?? 99) ||
    String(a.format).localeCompare(String(b.format), 'en') ||
    String(a.filename).localeCompare(String(b.filename), 'en')
  );
}

export function sortDownloads(downloads) {
  return [...downloads].sort(compareDownloads);
}

/**
 * Releases are expected to use semantic tags (v1.2.3). Only strip one leading
 * `v` when it is followed by a digit; arbitrary tags are shown verbatim.
 */
export function normalizedVersion(tag, releaseName = '') {
  const source = String(tag || releaseName || '').trim();
  if (!source) return '';
  return source.replace(/^v(?=\d)/i, '');
}

export function emptyManifest() {
  return {
    schemaVersion: SCHEMA_VERSION,
    status: 'empty',
    version: null,
    tag: null,
    publishedAt: null,
    prerelease: false,
    releaseUrl: null,
    downloads: [],
  };
}

function isoDate(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) {
    throw new Error(`Release has an invalid publication date: ${String(value)}`);
  }
  return date.toISOString();
}

/**
 * Builds the stable, browser-facing manifest. `downloads` entries need:
 * { os, arch, format, filename, sizeBytes, url }.
 */
export function createManifest(release, downloads) {
  if (!release || !release.tag_name) throw new Error('Release tag_name is required');

  const cleanDownloads = sortDownloads(
    downloads.map((download) => ({
      os: download.os,
      arch: download.arch,
      format: download.format,
      filename: download.filename,
      sizeBytes: download.sizeBytes,
      url: download.url,
    }))
  );

  for (const download of cleanDownloads) {
    if (!OS_ORDER.includes(download.os)) throw new Error(`Unsupported OS: ${download.os}`);
    if (!Number.isSafeInteger(download.sizeBytes) || download.sizeBytes <= 0) {
      throw new Error(`Invalid size for ${download.filename}`);
    }
    if (typeof download.url !== 'string' || !/^https:\/\//i.test(download.url)) {
      throw new Error(`Invalid download URL for ${download.filename}`);
    }
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    status: 'ready',
    version: normalizedVersion(release.tag_name, release.name),
    tag: release.tag_name,
    publishedAt: isoDate(release.published_at || release.created_at),
    prerelease: release.prerelease === true,
    releaseUrl:
      typeof release.html_url === 'string' && /^https:\/\//i.test(release.html_url)
        ? release.html_url
        : null,
    downloads: cleanDownloads,
  };
}
