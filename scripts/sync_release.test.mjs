import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { syncLatestRelease } from './sync_release.mjs';

const UP = 'AlzeLemon/DiplomacyGame';
const SITE = 'AlzeLemon/PaperAlliancesSite';
const UP_TOKEN = 'upstream-test-token';
const SITE_TOKEN = 'site-test-token';

function json(res, status, value) {
  const body = Buffer.from(JSON.stringify(value));
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': body.length });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function startMock() {
  const state = {
    release: null,
    prereleases: [],
    upstreamAssets: [],
    siteReleases: [],
    nextMirrorId: 500,
    nextAssetId: 9000,
    uploadCount: 0,
    failUploadAt: null,
    latestMirrorId: null,
    uploads: [],
  };
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const p = url.pathname;
      const auth = req.headers.authorization || '';
      const base = `http://127.0.0.1:${server.address().port}`;

      if (p === `/repos/${UP}` && req.method === 'GET') {
        assert.equal(auth, `Bearer ${UP_TOKEN}`);
        return json(res, 200, { full_name: UP, private: true });
      }
      if (p.startsWith(`/repos/${UP}/`) && auth !== `Bearer ${UP_TOKEN}`) {
        return json(res, 401, { message: 'upstream token required' });
      }
      if (p.startsWith(`/repos/${SITE}/`) || p.startsWith('/uploads/')) {
        if (auth !== `Bearer ${SITE_TOKEN}`) return json(res, 401, { message: 'site token required' });
      }

      if (p === `/repos/${UP}/releases/latest` && req.method === 'GET') {
        if (!state.release || state.release.draft || state.release.prerelease) {
          return json(res, 404, { message: 'Not Found' });
        }
        return json(res, 200, state.release);
      }

      if (p === `/repos/${UP}/releases` && req.method === 'GET') {
        const stable = state.release && !state.release.draft && !state.release.prerelease ? [state.release] : [];
        return json(res, 200, [...state.prereleases, ...stable]);
      }

      let match = new RegExp(`^/repos/${UP}/releases/(\\d+)/assets$`).exec(p);
      if (match && req.method === 'GET') {
        return json(
          res,
          200,
          state.upstreamAssets.map(({ content, ...asset }) => asset)
        );
      }

      match = new RegExp(`^/repos/${UP}/releases/assets/(\\d+)$`).exec(p);
      if (match && req.method === 'GET') {
        const asset = state.upstreamAssets.find((candidate) => String(candidate.id) === match[1]);
        if (!asset) return json(res, 404, { message: 'asset not found' });
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': asset.content.length,
        });
        return res.end(asset.content);
      }

      match = new RegExp(`^/repos/${SITE}/releases/tags/(.+)$`).exec(p);
      if (match && req.method === 'GET') {
        const tag = decodeURIComponent(match[1]);
        // Like GitHub, the tag endpoint does not reveal draft releases.
        const release = state.siteReleases.find((candidate) => candidate.tag_name === tag && !candidate.draft);
        if (!release) return json(res, 404, { message: 'Not Found' });
        return json(res, 200, release);
      }

      if (p === `/repos/${SITE}/releases` && req.method === 'GET') {
        return json(res, 200, [...state.siteReleases].reverse());
      }

      if (p === `/repos/${SITE}/releases` && req.method === 'POST') {
        const data = JSON.parse((await readBody(req)).toString('utf8'));
        const id = state.nextMirrorId++;
        const release = {
          id,
          tag_name: data.tag_name,
          name: data.name,
          body: data.body,
          draft: !!data.draft,
          prerelease: !!data.prerelease,
          created_at: '2026-12-16T20:10:00.000Z',
          published_at: null,
          html_url: `https://github.com/${SITE}/releases/tag/${encodeURIComponent(data.tag_name)}`,
          upload_url: `${base}/uploads/repos/${SITE}/releases/${id}/assets{?name,label}`,
          assets: [],
        };
        state.siteReleases.push(release);
        return json(res, 201, release);
      }

      match = new RegExp(`^/repos/${SITE}/releases/(\\d+)/assets$`).exec(p);
      if (match && req.method === 'GET') {
        const release = state.siteReleases.find((candidate) => String(candidate.id) === match[1]);
        if (!release) return json(res, 404, { message: 'release not found' });
        return json(res, 200, release.assets);
      }

      match = new RegExp(`^/repos/${SITE}/releases/(\\d+)$`).exec(p);
      if (match && req.method === 'PATCH') {
        const release = state.siteReleases.find((candidate) => String(candidate.id) === match[1]);
        if (!release) return json(res, 404, { message: 'release not found' });
        const data = JSON.parse((await readBody(req)).toString('utf8'));
        if (typeof data.draft === 'boolean') {
          release.draft = data.draft;
          if (!data.draft && !release.published_at) release.published_at = '2026-12-16T20:15:00.000Z';
          // Like GitHub, publishing swaps the temporary draft asset path for
          // the real release tag in browser_download_url.
          if (!release.draft) {
            for (const asset of release.assets) {
              asset.browser_download_url = `https://github.com/${SITE}/releases/download/${encodeURIComponent(release.tag_name)}/${encodeURIComponent(asset.name)}`;
            }
          }
        }
        if (typeof data.name === 'string') release.name = data.name;
        if (typeof data.body === 'string') release.body = data.body;
        if (typeof data.prerelease === 'boolean') release.prerelease = data.prerelease;
        if (data.make_latest === 'true') {
          if (release.draft || release.prerelease) {
            return json(res, 422, { message: 'drafts and pre-releases cannot be set as latest' });
          }
          state.latestMirrorId = release.id;
        }
        return json(res, 200, release);
      }

      match = new RegExp(`^/repos/${SITE}/releases/assets/(\\d+)$`).exec(p);
      if (match && req.method === 'DELETE') {
        for (const release of state.siteReleases) {
          const before = release.assets.length;
          release.assets = release.assets.filter((asset) => String(asset.id) !== match[1]);
          if (release.assets.length !== before) return json(res, 204, {});
        }
        return json(res, 404, { message: 'asset not found' });
      }

      match = new RegExp(`^/uploads/repos/${SITE}/releases/(\\d+)/assets$`).exec(p);
      if (match && req.method === 'POST') {
        const release = state.siteReleases.find((candidate) => String(candidate.id) === match[1]);
        if (!release) return json(res, 404, { message: 'release not found' });
        if (state.failUploadAt !== null && state.uploadCount + 1 === state.failUploadAt) {
          state.failUploadAt = null;
          return json(res, 500, { message: 'simulated upload outage' });
        }
        const bytes = await readBody(req);
        const name = url.searchParams.get('name');
        const label = url.searchParams.get('label') || '';
        const asset = {
          id: state.nextAssetId++,
          name,
          label,
          size: bytes.length,
          state: 'uploaded',
          digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
          updated_at: '2026-12-16T20:20:00.000Z',
          content_type: 'application/octet-stream',
          browser_download_url: `https://github.com/${SITE}/releases/download/${release.draft ? `untagged-${release.id}` : encodeURIComponent(release.tag_name)}/${encodeURIComponent(name)}`,
        };
        release.assets.push(asset);
        state.uploadCount += 1;
        state.uploads.push({ name, bytes });
        return json(res, 201, asset);
      }

      return json(res, 404, { message: `unhandled ${req.method} ${p}` });
    } catch (error) {
      return json(res, 500, { message: `mock error: ${error.message}` });
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    state,
    base: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function makeRelease(id, tag, publishedAt, assets = [], options = {}) {
  const release = {
    id,
    tag_name: tag,
    name: `Paper Alliances ${tag}`,
    draft: false,
    prerelease: !!options.prerelease,
    created_at: publishedAt,
    published_at: publishedAt,
    html_url: `https://github.com/${UP}/releases/tag/${encodeURIComponent(tag)}`,
  };
  const upstreamAssets = assets.map((entry) => {
    const content = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, 'utf8');
    return {
      id: entry.id,
      name: entry.name,
      label: '',
      size: content.length,
      state: entry.state || 'uploaded',
      content_type: 'application/octet-stream',
      digest: `sha256:${createHash('sha256').update(content).digest('hex')}`,
      updated_at: entry.updatedAt || publishedAt,
      browser_download_url: `https://github.com/${UP}/releases/download/${tag}/${encodeURIComponent(entry.name)}`,
      content,
    };
  });
  return { release, upstreamAssets };
}

test('mirrors only classified assets, stays idempotent and survives updates and failures', async () => {
  const mock = await startMock();
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'sync-release-test-'));
  const manifestPath = path.join(tmp, 'releases.json');
  const logs = [];
  const config = {
    upstreamRepo: UP,
    siteRepo: SITE,
    upstreamToken: UP_TOKEN,
    siteToken: SITE_TOKEN,
    apiBase: mock.base,
    manifestPath,
  };
  const sync = () => syncLatestRelease(config, { log: (line) => logs.push(String(line)) });

  try {
    // 1. No published release yet.
    let manifest = await sync();
    assert.equal(manifest.status, 'empty');
    assert.equal(manifest.prerelease, false);
    assert.deepEqual(JSON.parse(await fs.readFile(manifestPath, 'utf8')), manifest);
    assert.equal(mock.state.siteReleases.length, 0);

    // 2. First release: recognized builds, checksums, a server package, and an empty file.
    let setup = makeRelease(101, 'v1.2.3', '2026-12-16T20:00:00Z', [
      { id: 1001, name: 'PaperAlliances-Windows-x64.zip', content: 'windows-payload-v1' },
      { id: 1002, name: 'PaperAlliances-Linux-x64.tar.gz', content: 'linux-payload-v1' },
      { id: 1003, name: 'PaperAlliances-Windows-x64.zip.sha256', content: 'checksum' },
      { id: 1004, name: 'PaperAlliances-Linux-x64-server.tar.gz', content: 'not a player' },
      { id: 1005, name: 'PaperAlliances-macOS-universal.zip', content: '' },
    ]);
    mock.state.release = setup.release;
    mock.state.upstreamAssets = setup.upstreamAssets;

    manifest = await sync();
    assert.equal(manifest.status, 'ready');
    assert.equal(manifest.version, '1.2.3');
    assert.equal(manifest.tag, 'v1.2.3');
    assert.equal(manifest.prerelease, false);
    assert.equal(manifest.publishedAt, '2026-12-16T20:00:00.000Z');
    assert.deepEqual(
      manifest.downloads.map((item) => item.filename),
      ['PaperAlliances-Windows-x64.zip', 'PaperAlliances-Linux-x64.tar.gz']
    );
    assert.ok(manifest.downloads.every((item) => item.url.startsWith(`https://github.com/${SITE}/releases/download/`)));
    assert.equal(mock.state.siteReleases.length, 1);
    const firstMirror = mock.state.siteReleases[0];
    assert.equal(firstMirror.draft, false);
    assert.equal(firstMirror.name, 'Paper Alliances v1.2.3');
    assert.equal(mock.state.latestMirrorId, firstMirror.id);
    assert.ok(
      manifest.downloads.every((item) => item.url.includes(`/download/${firstMirror.tag_name}/`)),
      'published manifest must use the final tagged asset URLs, not draft untagged URLs'
    );
    assert.equal(firstMirror.assets.length, 2);
    assert.deepEqual(
      firstMirror.assets.map((asset) => asset.name).sort(),
      ['PaperAlliances-Linux-x64.tar.gz', 'PaperAlliances-Windows-x64.zip']
    );
    assert.equal(
      mock.state.uploads.find((upload) => upload.name === 'PaperAlliances-Windows-x64.zip').bytes.toString('utf8'),
      'windows-payload-v1'
    );
    assert.equal(mock.state.uploadCount, 2);
    assert.ok(logs.some((line) => line.includes('PaperAlliances-Linux-x64-server.tar.gz')));
    assert.ok(logs.some((line) => line.includes('PaperAlliances-macOS-universal.zip (empty or invalid size)')));

    // 3. Unchanged rerun: no duplicate release, no re-upload, byte-identical manifest.
    const firstManifestText = await fs.readFile(manifestPath, 'utf8');
    const firstUploads = mock.state.uploadCount;
    manifest = await sync();
    assert.equal(mock.state.siteReleases.length, 1);
    assert.equal(mock.state.uploadCount, firstUploads);
    assert.equal(await fs.readFile(manifestPath, 'utf8'), firstManifestText);
    assert.equal(mock.state.latestMirrorId, firstMirror.id);

    // 4. Adding an asset to the same release changes the fingerprint, not the version.
    mock.state.upstreamAssets.push(
      ...makeRelease(101, 'v1.2.3', '2026-12-16T20:00:00Z', [
        { id: 1010, name: 'PaperAlliances-macOS-universal.zip', content: 'mac-payload', updatedAt: '2026-12-16T20:05:00Z' },
      ]).upstreamAssets
    );
    manifest = await sync();
    assert.equal(manifest.version, '1.2.3');
    assert.deepEqual(manifest.downloads.map((item) => item.os), ['windows', 'linux', 'macos']);
    assert.equal(mock.state.siteReleases.length, 2);
    assert.equal(mock.state.siteReleases[0].assets.length, 2, 'old mirror is preserved');
    assert.equal(mock.state.siteReleases[1].assets.length, 3);

    // 5. Replacing an asset with different bytes produces a fresh mirror and URL.
    const oldWindowsUrl = manifest.downloads.find((item) => item.os === 'windows').url;
    mock.state.upstreamAssets = mock.state.upstreamAssets.map((asset) =>
      asset.name === 'PaperAlliances-Windows-x64.zip'
        ? {
            ...asset,
            id: 2001,
            content: Buffer.from('windows-payload-v2', 'utf8'),
            size: Buffer.byteLength('windows-payload-v2'),
            digest: `sha256:${createHash('sha256').update('windows-payload-v2').digest('hex')}`,
            updated_at: '2026-12-16T20:30:00Z',
          }
        : asset
    );
    manifest = await sync();
    assert.equal(mock.state.siteReleases.length, 3);
    assert.notEqual(manifest.downloads.find((item) => item.os === 'windows').url, oldWindowsUrl);
    const thirdMirror = mock.state.siteReleases[2];
    assert.equal(
      mock.state.uploads
        .filter((upload) => upload.name === 'PaperAlliances-Windows-x64.zip')
        .at(-1).bytes.toString('utf8'),
      'windows-payload-v2'
    );

    // 6. A newer release replaces the manifest version and re-sorts two architectures of one OS.
    setup = makeRelease(202, 'v1.2.4', '2026-12-17T09:00:00Z', [
      { id: 3001, name: 'PaperAlliances-Windows-arm64.zip', content: 'win-arm64' },
      { id: 3002, name: 'PaperAlliances-Windows-x64.zip', content: 'win-x64-124' },
    ]);
    mock.state.release = setup.release;
    mock.state.upstreamAssets = setup.upstreamAssets;
    manifest = await sync();
    assert.equal(manifest.version, '1.2.4');
    assert.equal(manifest.publishedAt, '2026-12-17T09:00:00.000Z');
    assert.deepEqual(manifest.downloads.map((item) => item.arch), ['x64', 'arm64']);
    assert.equal(mock.state.siteReleases.length, 4);
    const manifestBeforeFailure = await fs.readFile(manifestPath, 'utf8');

    // 7. Upload failure leaves the previous manifest and a resumable draft; rerun publishes it.
    setup = makeRelease(303, 'v1.3.0', '2026-12-18T12:00:00Z', [
      { id: 4001, name: 'PaperAlliances-Windows-x64.zip', content: 'win-130' },
      { id: 4002, name: 'PaperAlliances-Linux-x64.tar.gz', content: 'linux-130' },
    ]);
    mock.state.release = setup.release;
    mock.state.upstreamAssets = setup.upstreamAssets;
    mock.state.failUploadAt = mock.state.uploadCount + 2; // first file succeeds, second fails
    await assert.rejects(sync(), /simulated upload outage|Uploading .* failed with HTTP 500/);
    assert.equal(await fs.readFile(manifestPath, 'utf8'), manifestBeforeFailure);
    assert.equal(mock.state.siteReleases.length, 5);
    const draft = mock.state.siteReleases[4];
    assert.equal(draft.draft, true);
    assert.equal(draft.assets.length, 1);
    assert.equal(mock.state.latestMirrorId, mock.state.siteReleases[3].id);

    manifest = await sync();
    assert.equal(manifest.version, '1.3.0');
    assert.equal(manifest.downloads.length, 2);
    assert.equal(mock.state.siteReleases.length, 5, 'draft was resumed, not duplicated');
    assert.equal(draft.draft, false);
    assert.equal(draft.assets.length, 2);
    assert.equal(mock.state.latestMirrorId, draft.id);
    assert.equal(draft.body.includes('Automated download mirror'), true);

    // 8. A release with only unrecognized assets is valid but has no buttons.
    setup = makeRelease(404, 'v1.4.0', '2026-12-19T12:00:00Z', [
      { id: 5001, name: 'PaperAlliances-Windows-x64.zip.sha256', content: 'only a checksum' },
      { id: 5002, name: 'notes.txt', content: 'not a download' },
    ]);
    mock.state.release = setup.release;
    mock.state.upstreamAssets = setup.upstreamAssets;
    const mirrorCount = mock.state.siteReleases.length;
    manifest = await sync();
    assert.equal(manifest.status, 'ready');
    assert.equal(manifest.version, '1.4.0');
    assert.deepEqual(manifest.downloads, []);
    assert.equal(manifest.releaseUrl, null);
    assert.equal(mock.state.siteReleases.length, mirrorCount);

    // 9. Removing or unpublishing the latest release clears the site manifest, not the mirrors.
    mock.state.release = null;
    manifest = await sync();
    assert.equal(manifest.status, 'empty');
    assert.deepEqual(manifest.downloads, []);
    assert.equal(mock.state.siteReleases.length, mirrorCount);

    // 10. No stable release yet: fall back to the newest published pre-release and label it.
    const devSetup = makeRelease(
      505,
      'v0.1dev',
      '2026-12-17T19:01:51Z',
      [{ id: 6001, name: 'Paper-Alliances-Windows-x64.zip', content: 'dev-windows-payload' }],
      { prerelease: true }
    );
    mock.state.release = null;
    mock.state.prereleases = [devSetup.release];
    mock.state.upstreamAssets = devSetup.upstreamAssets;
    const stableMirrorId = mock.state.latestMirrorId;
    manifest = await sync();
    assert.equal(manifest.status, 'ready');
    assert.equal(manifest.version, '0.1dev');
    assert.equal(manifest.tag, 'v0.1dev');
    assert.equal(manifest.prerelease, true);
    assert.equal(manifest.publishedAt, '2026-12-17T19:01:51.000Z');
    assert.deepEqual(manifest.downloads.map((item) => item.filename), ['Paper-Alliances-Windows-x64.zip']);
    assert.equal(mock.state.siteReleases.length, mirrorCount + 1);
    const devMirror = mock.state.siteReleases.at(-1);
    assert.equal(devMirror.prerelease, true);
    assert.equal(devMirror.draft, false);
    assert.equal(mock.state.latestMirrorId, stableMirrorId, 'a dev-build mirror must not replace the stable latest mirror');
    assert.ok(manifest.downloads[0].url.includes(`/download/${devMirror.tag_name}/`));
    assert.ok(devMirror.body.includes('pre-release (development build)'));
    assert.ok(logs.some((line) => line.includes('newest published pre-release v0.1dev')));
    const devMirrorCount = mock.state.siteReleases.length;

    // 10b. A newer pre-release does not beat a stable release when one exists.
    const stableSetup = makeRelease(606, 'v1.5.0', '2026-12-20T12:00:00Z', [
      { id: 6101, name: 'PaperAlliances-Windows-x64.zip', content: 'stable-150' },
    ]);
    mock.state.release = stableSetup.release;
    mock.state.upstreamAssets = stableSetup.upstreamAssets;
    mock.state.prereleases = [
      { ...devSetup.release, published_at: '2026-12-25T12:00:00Z' },
    ];
    manifest = await sync();
    assert.equal(manifest.version, '1.5.0');
    assert.equal(manifest.prerelease, false);
    assert.equal(manifest.downloads.length, 1);
    assert.equal(mock.state.siteReleases.length, devMirrorCount + 1);
    assert.notEqual(mock.state.latestMirrorId, devMirror.id);

    // 10c. Reclassifying the already-mirrored dev build as stable updates the mirror in place.
    mock.state.release = { ...devSetup.release, prerelease: false };
    mock.state.upstreamAssets = devSetup.upstreamAssets;
    mock.state.prereleases = [];
    manifest = await sync();
    assert.equal(manifest.version, '0.1dev');
    assert.equal(manifest.prerelease, false);
    assert.equal(mock.state.siteReleases.length, devMirrorCount + 1, 'no duplicate mirror for a channel flip');
    assert.equal(devMirror.prerelease, false);
    assert.equal(mock.state.latestMirrorId, devMirror.id);
    assert.equal(manifest.downloads[0].url.includes(`/download/${devMirror.tag_name}/`), true);
  } finally {
    await mock.close();
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
