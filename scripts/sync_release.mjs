#!/usr/bin/env node
/**
 * Mirror the latest published build from the private game repository into this
 * site repository's GitHub Releases and write releases.json for the page.
 *
 * Why a mirror: a browser on a static site cannot hold a token for the private
 * source repository. The mirror contains only recognized player packages, and
 * its release assets become public when this site repository is public.
 *
 * Required environment:
 *   GAME_REPO_TOKEN  fine-grained token with read access to UPSTREAM_REPO
 *   SITE_TOKEN       token with write access to SITE_REPO (github.token works)
 *   SITE_REPO        owner/name of this website repository
 * Optional:
 *   UPSTREAM_REPO    defaults to AlzeLemon/DiplomacyGame
 *   GITHUB_API_URL   defaults to https://api.github.com
 *   MANIFEST_PATH    defaults to <repo>/releases.json
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import {
  classifyAsset,
  compareDownloads,
  createManifest,
  emptyManifest,
  isAuxiliaryAsset,
  normalizedVersion,
  sortDownloads,
} from './release-utils.mjs';

const API_VERSION = '2022-11-28';
const USER_AGENT = 'PaperAlliancesSite-release-sync';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
  }
}

function withoutTrailingSlash(value) {
  return String(value || '').replace(/\/+$/, '');
}

export function resolveConfig(env = process.env) {
  return {
    upstreamRepo: env.UPSTREAM_REPO || 'AlzeLemon/DiplomacyGame',
    siteRepo: env.SITE_REPO || env.GITHUB_REPOSITORY || '',
    upstreamToken: env.GAME_REPO_TOKEN || '',
    siteToken: env.SITE_TOKEN || '',
    apiBase: withoutTrailingSlash(env.GITHUB_API_URL || 'https://api.github.com'),
    manifestPath: env.MANIFEST_PATH ? path.resolve(env.MANIFEST_PATH) : path.join(ROOT, 'releases.json'),
  };
}

function repoPath(repo) {
  const parts = String(repo || '').split('/');
  if (parts.length !== 2 || parts.some((part) => !part)) {
    throw new Error(`Invalid repository name "${repo}" (expected owner/name)`);
  }
  return parts.map(encodeURIComponent).join('/');
}

function authHeaders(token) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'User-Agent': USER_AGENT,
    'X-GitHub-Api-Version': API_VERSION,
  };
}

async function githubJson(base, token, method, route, options = {}) {
  const { body, allow404 = false } = options;
  const headers = authHeaders(token);
  const init = { method, headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(`${base}${route}`, init);
  } catch (error) {
    throw new Error(`${method} ${route}: network error (${error.cause?.code || error.message})`);
  }

  const text = await response.text();
  if (response.status === 404 && allow404) return null;
  if (!response.ok) {
    let detail = text.replace(/\s+/g, ' ').trim().slice(0, 320);
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed.message === 'string') detail = parsed.message;
    } catch {
      /* non-JSON proxy or server error */
    }
    throw new GitHubError(`${method} ${route} failed with HTTP ${response.status}: ${detail || response.statusText}`, response.status);
  }
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${method} ${route} returned invalid JSON`);
  }
}

async function listReleaseAssets(config, token, repo, releaseId) {
  const all = [];
  for (let page = 1; page <= 50; page += 1) {
    const batch = await githubJson(
      config.apiBase,
      token,
      'GET',
      `/repos/${repoPath(repo)}/releases/${encodeURIComponent(releaseId)}/assets?per_page=100&page=${page}`
    );
    if (!Array.isArray(batch)) throw new Error('GitHub returned a non-array asset list');
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

export function fingerprintSourceAssets(assets) {
  const rows = [...assets]
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'en'))
    .map((asset) => [asset.id, asset.name, asset.size, asset.updated_at || '', asset.digest || '']);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 16);
}

export function mirrorTagFor(releaseId, assets) {
  return `game-r${releaseId}-${fingerprintSourceAssets(assets)}`;
}

export function sourceLabel(sourceAsset) {
  let stamp = '';
  if (sourceAsset.updated_at) {
    const parsed = Date.parse(sourceAsset.updated_at);
    if (!Number.isNaN(parsed)) stamp = `-${Math.floor(parsed / 1000)}`;
  }
  return `pa-src-${sourceAsset.id}${stamp}`.slice(0, 50);
}

function mirrorBody(sourceRelease, version) {
  const lines = [
    'Automated download mirror for the Paper Alliances website.',
    '',
    `Source release: ${sourceRelease.tag_name}${version ? ` (${version})` : ''}`,
    `Published upstream: ${sourceRelease.published_at || sourceRelease.created_at || 'unknown'}`,
    `Channel: ${sourceRelease.prerelease ? 'pre-release (development build)' : 'stable release'}`,
    '',
    'Only files matching the website download naming convention are mirrored here.',
  ];
  return lines.join('\n');
}

function mirrorName(sourceRelease, version) {
  const shown = version ? (/^\d/.test(version) ? `v${version}` : version) : sourceRelease.tag_name;
  const name = `Paper Alliances ${shown}`;
  return name.slice(0, 125);
}

function sourceAssetsToDownloads(sourceAssets, sourceRelease) {
  const matches = [];
  const ignored = [];
  for (const asset of sourceAssets) {
    if (asset.state && asset.state !== 'uploaded') {
      ignored.push(`${asset.name} (state: ${asset.state})`);
      continue;
    }
    const kind = classifyAsset(asset.name);
    if (!kind) {
      if (!isAuxiliaryAsset(asset.name)) ignored.push(`${asset.name} (name does not match convention)`);
      continue;
    }
    if (!Number.isSafeInteger(asset.size) || asset.size <= 0) {
      ignored.push(`${asset.name} (empty or invalid size)`);
      continue;
    }
    if (asset.id === undefined || asset.id === null) {
      ignored.push(`${asset.name} (missing asset id)`);
      continue;
    }
    matches.push({
      ...kind,
      filename: asset.name,
      sizeBytes: asset.size,
      source: asset,
      releaseTag: sourceRelease.tag_name,
    });
  }
  matches.sort(compareDownloads);
  return { matches, ignored };
}

function labelMatches(mirrorAsset, desired) {
  return mirrorAsset.label === sourceLabel(desired.source);
}

function mirrorAssetMatches(mirrorAsset, desired) {
  if (!mirrorAsset) return false;
  if (mirrorAsset.name !== desired.filename) return false;
  if (mirrorAsset.size !== desired.sizeBytes) return false;
  if (!labelMatches(mirrorAsset, desired)) return false;
  if (desired.source.digest && mirrorAsset.digest && mirrorAsset.digest !== desired.source.digest) return false;
  return true;
}

function mirrorIsComplete(mirrorAssets, downloads) {
  if (!Array.isArray(mirrorAssets) || mirrorAssets.length !== downloads.length) return false;
  return downloads.every((download) => {
    const existing = mirrorAssets.filter((asset) => asset.name === download.filename);
    return existing.length === 1 && mirrorAssetMatches(existing[0], download);
  });
}

async function downloadSourceAsset(config, sourceAsset, destination) {
  const route = `/repos/${repoPath(config.upstreamRepo)}/releases/assets/${encodeURIComponent(sourceAsset.id)}`;
  let response;
  try {
    response = await fetch(`${config.apiBase}${route}`, {
      headers: {
        Accept: 'application/octet-stream',
        Authorization: `Bearer ${config.upstreamToken}`,
        'User-Agent': USER_AGENT,
        'X-GitHub-Api-Version': API_VERSION,
      },
      redirect: 'follow',
    });
  } catch (error) {
    throw new Error(`Downloading ${sourceAsset.name} failed: ${error.cause?.code || error.message}`);
  }
  if (!response.ok || !response.body) {
    throw new GitHubError(`Downloading ${sourceAsset.name} failed with HTTP ${response.status}`, response.status);
  }

  const hash = createHash('sha256');
  const body = Readable.fromWeb(response.body);
  body.on('data', (chunk) => hash.update(chunk));
  await pipeline(body, createWriteStream(destination));
  const stat = await fs.stat(destination);
  if (stat.size !== sourceAsset.size) {
    throw new Error(`${sourceAsset.name}: downloaded ${stat.size} bytes, expected ${sourceAsset.size}`);
  }
  if (typeof sourceAsset.digest === 'string' && sourceAsset.digest.startsWith('sha256:')) {
    const actual = `sha256:${hash.digest('hex')}`;
    if (actual !== sourceAsset.digest) {
      throw new Error(`${sourceAsset.name}: downloaded file failed its SHA-256 digest check`);
    }
  }
}

function uploadAsset(uploadUrlTemplate, filePath, name, label, size, token) {
  const base = String(uploadUrlTemplate).replace(/\{[^}]*\}$/, '');
  const separator = base.includes('?') ? '&' : '?';
  const url = new URL(`${base}${separator}name=${encodeURIComponent(name)}&label=${encodeURIComponent(label)}`);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return Promise.reject(new Error(`Unsupported upload URL protocol: ${url.protocol}`));
  }
  const client = url.protocol === 'https:' ? https : http;

  return new Promise((resolve, reject) => {
    const request = client.request(
      url,
      {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'Content-Length': String(size),
          'Content-Type': 'application/octet-stream',
          'User-Agent': USER_AGENT,
          'X-GitHub-Api-Version': API_VERSION,
        },
      },
      (response) => {
        const chunks = [];
        let total = 0;
        response.on('data', (chunk) => {
          total += chunk.length;
          if (total <= 1_000_000) chunks.push(chunk);
        });
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = text ? JSON.parse(text) : null;
          } catch {
            /* handled below */
          }
          if (response.statusCode >= 200 && response.statusCode < 300 && parsed) {
            resolve(parsed);
          } else {
            const detail = parsed?.message || text.replace(/\s+/g, ' ').slice(0, 280) || 'empty response';
            reject(new GitHubError(`Uploading ${name} failed with HTTP ${response.statusCode}: ${detail}`, response.statusCode));
          }
        });
        response.on('error', reject);
      }
    );
    request.on('error', reject);
    const file = createReadStream(filePath);
    file.on('error', (error) => {
      request.destroy(error);
      reject(error);
    });
    file.pipe(request);
  });
}

async function getSiteReleaseByTag(config, tag) {
  let release = await githubJson(
    config.apiBase,
    config.siteToken,
    'GET',
    `/repos/${repoPath(config.siteRepo)}/releases/tags/${encodeURIComponent(tag)}`,
    { allow404: true }
  );
  if (!release) {
    // GitHub's "get a release by tag" endpoint only returns published
    // releases. Draft mirror releases left by an interrupted upload therefore
    // have to be found through the list endpoint (which includes drafts for a
    // token with write access).
    for (let page = 1; page <= 10 && !release; page += 1) {
      const batch = await githubJson(
        config.apiBase,
        config.siteToken,
        'GET',
        `/repos/${repoPath(config.siteRepo)}/releases?per_page=100&page=${page}`
      );
      if (!Array.isArray(batch)) throw new Error('GitHub returned a non-array release list');
      release = batch.find((candidate) => candidate.tag_name === tag && candidate.draft) || null;
      if (batch.length < 100) break;
    }
  }
  if (!release) return null;
  release.assets = await listReleaseAssets(config, config.siteToken, config.siteRepo, release.id);
  return release;
}

async function removeMirrorAsset(config, asset) {
  await githubJson(
    config.apiBase,
    config.siteToken,
    'DELETE',
    `/repos/${repoPath(config.siteRepo)}/releases/assets/${encodeURIComponent(asset.id)}`
  );
}

async function syncDraftAssets(config, mirror, downloads, tempDir, log) {
  let assets = await listReleaseAssets(config, config.siteToken, config.siteRepo, mirror.id);
  const desiredByName = new Map(downloads.map((download) => [download.filename, download]));

  for (const asset of [...assets]) {
    const desired = desiredByName.get(asset.name);
    if (desired && mirrorAssetMatches(asset, desired)) continue;
    log(`Removing stale draft asset ${asset.name}`);
    await removeMirrorAsset(config, asset);
    assets = assets.filter((candidate) => candidate.id !== asset.id);
  }

  for (const [index, download] of downloads.entries()) {
    const existing = assets.find((asset) => asset.name === download.filename);
    if (existing) continue;

    const tempFile = path.join(tempDir, `source-${index}.bin`);
    log(`Downloading ${download.filename} (${download.sizeBytes} bytes) from upstream`);
    await downloadSourceAsset(config, download.source, tempFile);
    try {
      log(`Uploading ${download.filename} to ${config.siteRepo} release ${mirror.tag_name}`);
      const uploaded = await uploadAsset(
        mirror.upload_url,
        tempFile,
        download.filename,
        sourceLabel(download.source),
        download.sizeBytes,
        config.siteToken
      );
      assets.push(uploaded);
    } finally {
      await fs.rm(tempFile, { force: true });
    }
  }

  return assets;
}

async function ensureMirror(config, sourceRelease, baseTag, downloads, tempDir, log) {
  const version = normalizedVersion(sourceRelease.tag_name, sourceRelease.name);
  const prerelease = sourceRelease.prerelease === true;
  const name = mirrorName(sourceRelease, version);
  const body = mirrorBody(sourceRelease, version);

  for (let attempt = 1; attempt <= 20; attempt += 1) {
    const tag = attempt === 1 ? baseTag : `${baseTag}-${attempt}`;
    let mirror = await getSiteReleaseByTag(config, tag);

    if (mirror && !mirror.draft) {
      if (!mirrorIsComplete(mirror.assets, downloads)) {
        log(`Existing mirror ${tag} is incomplete; preserving it and trying a new tag`);
        continue;
      }
      log(`Mirror ${tag} is already current`);
      const patchBody = {};
      if (mirror.prerelease !== prerelease) patchBody.prerelease = prerelease;
      if (!prerelease) patchBody.make_latest = 'true';
      const updated = Object.keys(patchBody).length
        ? await githubJson(
            config.apiBase,
            config.siteToken,
            'PATCH',
            `/repos/${repoPath(config.siteRepo)}/releases/${encodeURIComponent(mirror.id)}`,
            { body: patchBody }
          )
        : mirror;
      return { ...mirror, ...updated, assets: mirror.assets };
    }

    if (!mirror) {
      log(`Creating draft mirror release ${tag}`);
      mirror = await githubJson(
        config.apiBase,
        config.siteToken,
        'POST',
        `/repos/${repoPath(config.siteRepo)}/releases`,
        {
          body: {
            tag_name: tag,
            name,
            body,
            draft: true,
            prerelease,
          },
        }
      );
      mirror.assets = [];
    } else {
      log(`Resuming draft mirror release ${tag}`);
    }

    const assets = await syncDraftAssets(config, mirror, downloads, tempDir, log);
    const publishBody = { draft: false, prerelease, name, body };
    if (!prerelease) publishBody.make_latest = 'true';
    const published = await githubJson(
      config.apiBase,
      config.siteToken,
      'PATCH',
      `/repos/${repoPath(config.siteRepo)}/releases/${encodeURIComponent(mirror.id)}`,
      { body: publishBody }
    );
    // Asset download URLs change when a draft becomes published (GitHub swaps
    // the temporary `untagged-…` path for the release tag), so always re-read
    // the assets after publishing instead of using the upload responses.
    const finalAssets = await listReleaseAssets(config, config.siteToken, config.siteRepo, mirror.id);
    const result = { ...mirror, ...published, assets: finalAssets };
    if (!mirrorIsComplete(result.assets, downloads)) {
      throw new Error(`Mirror ${tag} was published but its assets did not verify`);
    }
    return result;
  }

  throw new Error(`Could not find a free or reusable mirror tag based on ${baseTag}`);
}

async function writeManifest(manifestPath, manifest) {
  await fs.mkdir(path.dirname(manifestPath), { recursive: true });
  const temporary = `${manifestPath}.${process.pid}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  await fs.rename(temporary, manifestPath);
}

function validateConfig(config) {
  if (!config.upstreamRepo || !config.upstreamRepo.includes('/')) {
    throw new Error('UPSTREAM_REPO must be in owner/name form');
  }
  if (!config.siteRepo || !config.siteRepo.includes('/')) {
    throw new Error('SITE_REPO must be in owner/name form');
  }
  if (!config.upstreamToken) {
    throw new Error('GAME_REPO_TOKEN is missing. Add a fine-grained token with read access to the game repository.');
  }
  if (!config.siteToken) {
    throw new Error('SITE_TOKEN is missing. The workflow must pass github.token to this step.');
  }
}

/**
 * GitHub's /releases/latest endpoint deliberately excludes pre-releases. While
 * a repository has no stable release at all, the site falls back to the newest
 * published non-draft pre-release so a first dev build can still be downloaded.
 * The page labels it as a dev build and switches back to a stable release as
 * soon as one exists.
 */
async function findNewestPrerelease(config) {
  let newest = null;
  let newestTime = -Infinity;
  for (let page = 1; page <= 10; page += 1) {
    const batch = await githubJson(
      config.apiBase,
      config.upstreamToken,
      'GET',
      `/repos/${repoPath(config.upstreamRepo)}/releases?per_page=100&page=${page}`
    );
    if (!Array.isArray(batch)) throw new Error('GitHub returned a non-array release list');
    for (const release of batch) {
      if (!release || release.draft === true || release.prerelease !== true) continue;
      const published = Date.parse(release.published_at || release.created_at || '');
      if (!Number.isFinite(published)) continue;
      if (published > newestTime) {
        newest = release;
        newestTime = published;
      }
    }
    if (batch.length < 100) break;
  }
  return newest;
}

/**
 * Exported for integration tests. Throws on any transient/permission failure so
 * the workflow never replaces a good manifest with an error or an empty one.
 */
export async function syncLatestRelease(config, options = {}) {
  validateConfig(config);
  const log = options.log || ((message) => console.log(message));

  const upstreamRepository = await githubJson(
    config.apiBase,
    config.upstreamToken,
    'GET',
    `/repos/${repoPath(config.upstreamRepo)}`
  );
  if (upstreamRepository.private !== true) {
    log('Note: upstream repository is public; the mirror workflow still works the same way.');
  }

  let latest = await githubJson(
    config.apiBase,
    config.upstreamToken,
    'GET',
    `/repos/${repoPath(config.upstreamRepo)}/releases/latest`,
    { allow404: true }
  );

  // Defensive: the endpoint is documented to return only published stable
  // releases, but never mirror a draft or a surprise pre-release from it.
  if (latest && (latest.draft || latest.prerelease)) latest = null;

  if (!latest) {
    latest = await findNewestPrerelease(config);
    if (latest) log(`No stable release exists yet; using the newest published pre-release ${latest.tag_name} (labelled as a dev build).`);
  }

  if (!latest) {
    const manifest = emptyManifest();
    await writeManifest(config.manifestPath, manifest);
    log('No published release found upstream; wrote the empty manifest.');
    return manifest;
  }

  const sourceAssets = await listReleaseAssets(config, config.upstreamToken, config.upstreamRepo, latest.id);
  const { matches, ignored } = sourceAssetsToDownloads(sourceAssets, latest);
  for (const line of ignored) log(`Ignoring release asset: ${line}`);

  if (matches.length === 0) {
    // There is no mirror release to link to in this case, and the upstream
    // release page is private, so omit releaseUrl rather than exposing a
    // dead/private link to site visitors.
    const manifest = createManifest({ ...latest, html_url: null }, []);
    await writeManifest(config.manifestPath, manifest);
    log('The latest release has no player packages matching the website convention; wrote an empty download list.');
    return manifest;
  }

  const baseTag = mirrorTagFor(latest.id, matches.map((match) => match.source));
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'paper-alliances-release-'));
  let mirror;
  try {
    mirror = await ensureMirror(config, latest, baseTag, matches, tempDir, log);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }

  const assetsByName = new Map(mirror.assets.map((asset) => [asset.name, asset]));
  const downloads = matches.map((match) => {
    const asset = assetsByName.get(match.filename);
    if (!asset || typeof asset.browser_download_url !== 'string') {
      throw new Error(`Mirror is missing a browser download URL for ${match.filename}`);
    }
    return {
      os: match.os,
      arch: match.arch,
      format: match.format,
      filename: match.filename,
      sizeBytes: match.sizeBytes,
      url: asset.browser_download_url,
    };
  });

  const manifest = createManifest(
    {
      tag_name: latest.tag_name,
      name: latest.name,
      published_at: latest.published_at,
      created_at: latest.created_at,
      prerelease: latest.prerelease === true,
      html_url: mirror.html_url,
    },
    sortDownloads(downloads)
  );
  await writeManifest(config.manifestPath, manifest);
  log(
    `Wrote manifest for ${latest.tag_name} (${latest.prerelease ? 'dev build' : 'stable'}): ` +
      `${manifest.downloads.length} download(s), published ${manifest.publishedAt}.`
  );
  return manifest;
}

async function main() {
  const manifest = await syncLatestRelease(resolveConfig());
  if (manifest.status === 'empty') console.log('Website status: no release yet.');
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`Release sync failed: ${error.message}`);
    process.exitCode = 1;
  });
}
