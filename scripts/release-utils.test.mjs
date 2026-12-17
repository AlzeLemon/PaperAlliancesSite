import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyAsset,
  createManifest,
  emptyManifest,
  isAuxiliaryAsset,
  normalizedVersion,
  sortDownloads,
} from './release-utils.mjs';

test('classifies supported player packages by OS, architecture and format', () => {
  assert.deepEqual(classifyAsset('PaperAlliances-Windows-x64.zip'), {
    os: 'windows',
    arch: 'x64',
    format: 'ZIP',
  });
  assert.deepEqual(classifyAsset('Paper-Alliances-Windows-x64.zip'), {
    os: 'windows',
    arch: 'x64',
    format: 'ZIP',
  });
  assert.deepEqual(classifyAsset('Paper_Alliances-Linux-arm64.tar.gz'), {
    os: 'linux',
    arch: 'arm64',
    format: 'TAR.GZ',
  });
  assert.deepEqual(classifyAsset('PaperAlliances-windows-amd64.exe'), {
    os: 'windows',
    arch: 'x64',
    format: 'EXE',
  });
  assert.deepEqual(classifyAsset('PaperAlliances-Linux-aarch64.tar.gz'), {
    os: 'linux',
    arch: 'arm64',
    format: 'TAR.GZ',
  });
  assert.deepEqual(classifyAsset('PaperAlliances-macOS-universal.dmg'), {
    os: 'macos',
    arch: 'universal',
    format: 'DMG',
  });
  assert.deepEqual(classifyAsset('PaperAlliances-macOS-x86_64.AppImage'), {
    os: 'macos',
    arch: 'x64',
    format: 'AppImage',
  });
});

test('does not mislabel checksums, server packages, source bundles or unsafe names', () => {
  for (const name of [
    'PaperAlliances-Windows-x64.zip.sha256',
    'PaperAlliances-Windows-x64.zip.sig',
    'PaperAlliances-Linux-x64-dedicated-server.tar.gz',
    'PaperAlliances-Server-Linux-x64.tar.gz',
    'PaperAlliances-Linux-x64.pdb',
    'PaperAlliances-Linux-x64.tar.gz.sha512',
    'PaperAlliances-Windows-x64.7z',
    'PaperAlliances-1.2.3.dmg',
    'PaperAlliances-Windows-x64.zip.exe',
    '../PaperAlliances-Windows-x64.zip',
    'PaperAlliances-Windows-x64.zip/evil',
    '',
    null,
    undefined,
  ]) {
    assert.equal(classifyAsset(name), null, String(name));
  }

  assert.equal(isAuxiliaryAsset('PaperAlliances-Linux-x64.tar.gz.sha256'), true);
  assert.equal(isAuxiliaryAsset('PaperAlliances-macOS-universal.dmg.blockmap'), true);
  assert.equal(isAuxiliaryAsset('PaperAlliances-Windows-x64.zip'), false);
});

test('sorts downloads by OS, then architecture, format and filename', () => {
  const sorted = sortDownloads([
    { os: 'macos', arch: 'universal', format: 'DMG', filename: 'm.dmg' },
    { os: 'linux', arch: 'arm64', format: 'TAR.GZ', filename: 'l-arm.tar.gz' },
    { os: 'windows', arch: 'arm64', format: 'ZIP', filename: 'w-arm.zip' },
    { os: 'linux', arch: 'x64', format: 'TAR.GZ', filename: 'l-x64.tar.gz' },
    { os: 'windows', arch: 'x64', format: 'ZIP', filename: 'w-x64.zip' },
    { os: 'windows', arch: 'x64', format: 'EXE', filename: 'w-x64.exe' },
    { os: 'linux', arch: 'x64', format: 'AppImage', filename: 'l-x64.AppImage' },
  ]);
  assert.deepEqual(
    sorted.map((item) => item.filename),
    ['w-x64.exe', 'w-x64.zip', 'w-arm.zip', 'l-x64.AppImage', 'l-x64.tar.gz', 'l-arm.tar.gz', 'm.dmg']
  );
});

test('normalizes only a leading v before a digit', () => {
  assert.equal(normalizedVersion('v1.2.3'), '1.2.3');
  assert.equal(normalizedVersion('V2.0.0-beta.1'), '2.0.0-beta.1');
  assert.equal(normalizedVersion('release-2026-12-16'), 'release-2026-12-16');
  assert.equal(normalizedVersion('version-1.2.3'), 'version-1.2.3');
  assert.equal(normalizedVersion('', 'v3.4.5'), '3.4.5');
});

test('builds a sorted, stable manifest without generated-at churn', () => {
  const release = {
    tag_name: 'v1.2.3',
    name: 'Paper Alliances 1.2.3',
    published_at: '2026-12-16T20:00:00Z',
    created_at: '2026-12-15T20:00:00Z',
    html_url: 'https://github.com/AlzeLemon/PaperAlliancesSite/releases/tag/game-r1-abc',
  };
  const downloads = [
    {
      os: 'macos',
      arch: 'universal',
      format: 'DMG',
      filename: 'PaperAlliances-macOS-universal.dmg',
      sizeBytes: 30,
      url: 'https://github.com/example/releases/download/tag/mac.dmg',
    },
    {
      os: 'windows',
      arch: 'x64',
      format: 'ZIP',
      filename: 'PaperAlliances-Windows-x64.zip',
      sizeBytes: 20,
      url: 'https://github.com/example/releases/download/tag/win.zip',
    },
  ];
  const first = createManifest(release, downloads);
  const second = createManifest(release, [...downloads].reverse());
  assert.deepEqual(first, second);
  assert.equal(first.schemaVersion, 1);
  assert.equal(first.status, 'ready');
  assert.equal(first.version, '1.2.3');
  assert.equal(first.tag, 'v1.2.3');
  assert.equal(first.publishedAt, '2026-12-16T20:00:00.000Z');
  assert.equal(first.prerelease, false);
  assert.deepEqual(first.downloads.map((item) => item.os), ['windows', 'macos']);
});

test('manifest records a prerelease flag for dev builds', () => {
  const manifest = createManifest(
    {
      tag_name: 'v0.1dev',
      prerelease: true,
      published_at: '2026-12-17T19:01:51Z',
    },
    []
  );
  assert.equal(manifest.version, '0.1dev');
  assert.equal(manifest.prerelease, true);
  assert.equal(manifest.tag, 'v0.1dev');
});

test('manifest validation rejects bad URLs, sizes, dates and OS values', () => {
  const release = { tag_name: 'v1.0.0', published_at: '2026-12-16T20:00:00Z' };
  const good = {
    os: 'windows',
    arch: 'x64',
    format: 'ZIP',
    filename: 'PaperAlliances-Windows-x64.zip',
    sizeBytes: 10,
    url: 'https://github.com/example/releases/download/v1/win.zip',
  };
  assert.throws(() => createManifest(release, [{ ...good, url: 'javascript:alert(1)' }]), /Invalid download URL/);
  assert.throws(() => createManifest(release, [{ ...good, sizeBytes: 0 }]), /Invalid size/);
  assert.throws(() => createManifest(release, [{ ...good, sizeBytes: 1.5 }]), /Invalid size/);
  assert.throws(() => createManifest(release, [{ ...good, os: 'android' }]), /Unsupported OS/);
  assert.throws(() => createManifest({ ...release, published_at: 'not-a-date' }, [good]), /invalid publication date/i);
  assert.throws(() => createManifest({ published_at: release.published_at }, [good]), /tag_name is required/);
});

test('empty manifest has all fields the page expects', () => {
  assert.deepEqual(emptyManifest(), {
    schemaVersion: 1,
    status: 'empty',
    version: null,
    tag: null,
    publishedAt: null,
    prerelease: false,
    releaseUrl: null,
    downloads: [],
  });
});
