// Owner-approved TEST-only update of World TV Live to 0.1.0-beta.2 (bundle 166). Never publishes.
// Usage:
//   node scripts/prepare_world_tv_live_beta2.mjs stage <World-TV-Live beta.2 ZIP> <S2 certification.json>
//   node scripts/sign_repository.mjs --community --write
//   node scripts/prepare_world_tv_live_beta2.mjs finalize
// Signing happens only in sign_repository.mjs; finalize rebinds the bundled
// subtitle-provider payload to the freshly signed index and refreshes checksums.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { signatureErrors } from './repository_signatures.mjs';

const root = path.resolve(import.meta.dirname, '..');
const read = file => fs.readFileSync(path.join(root, file));
const json = file => JSON.parse(read(file));
const encode = value => JSON.stringify(value, null, 2) + '\n';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const unzip = (file, name) => execFileSync('unzip', ['-p', file, name], { maxBuffer: 64 * 1024 * 1024 });
const verify = () => execFileSync(process.execPath, [path.join(root, 'scripts/verify_repository.mjs')], { stdio: 'inherit' });
const oldFileName = 'World-TV-Live-0.1.0-beta.1.zip';
const fileName = 'World-TV-Live-0.1.0-beta.2.zip';
const modulePath = 'modules/' + fileName;
const oldBundlePath = 'bundles/Synthetiq-Module-Bundle-165.zip';
const bundlePath = 'bundles/Synthetiq-Module-Bundle-166.zip';
const providerName = 'synthetiq-subtitles.provider.json';
const descriptor = file => ({
  packageUrl: 'https://raw.githubusercontent.com/kas021/Module-Testing-PL/main/' + file,
  packagePath: '/kas021/Module-Testing-PL/main/' + file,
  sha256: sha(read(file)),
});
const writeSums = files => {
  const sums = new Map(read('SHA256SUMS').toString().trimEnd().split('\n').map(line => {
    const match = /^([a-f0-9]{64})\s+(.+)$/.exec(line);
    assert(match, 'Malformed checksum manifest');
    return [match[2], match[1]];
  }));
  for (const file of files) sums.set(file, sha(read(file)));
  fs.writeFileSync(path.join(root, 'SHA256SUMS'), [...sums].map(([file, digest]) => `${digest}  ${file}\n`).join(''));
};
const [mode, sourceArg, certificationArg] = process.argv.slice(2);

if (mode === 'stage') {
  assert(sourceArg && certificationArg, 'Pass the World TV Live ZIP and its S2 certification JSON');
  const index = json('repository.json');
  const catalogue = json('catalogue.json');
  assert.equal(index.repositoryId, 'module-testing-pl');
  assert.equal(index.bundle.version, 165);
  assert.equal(catalogue.bundleVersion, 165);
  assert.equal(catalogue.bundleFile, oldBundlePath);
  assert.equal(index.signature, '');
  assert.equal(index.bundle.signature, '');
  assert.equal(index.modules.length, 46);
  assert.equal(catalogue.modules.length, 46);
  const entryIndex = index.modules.findIndex(m => m.moduleId === 'world-tv-live-v1');
  const catIndex = catalogue.modules.findIndex(m => m.file === 'modules/' + oldFileName);
  assert(entryIndex >= 0 && catIndex >= 0, 'World TV Live beta.1 entry missing');
  assert.equal(index.modules[entryIndex].version, '0.1.0-beta.1');
  verify();

  const source = path.resolve(sourceArg);
  const bytes = fs.readFileSync(source);
  const digest = sha(bytes);
  assert.deepEqual(execFileSync('unzip', ['-Z1', source], { encoding: 'utf8' }).trim().split('\n').sort(), ['index.js', 'module.json']);
  const manifest = JSON.parse(unzip(source, 'module.json'));
  assert.equal(manifest.id, 'world-tv-live-v1');
  assert.equal(manifest.moduleVersion, '0.1.0-beta.2');
  assert.equal(manifest.moduleIdentity, 'SP-VID-116-WORLD-TV-LIVE');
  assert.equal(manifest.moduleIdentityNumber, 116);
  assert.equal(manifest.contentType, 'video');
  assert.equal(index.modules.filter(m => m.moduleId === manifest.id || m.moduleIdentityNumber === 116 ||
    m.moduleFamilyId === manifest.moduleFamilyId).length, 1, 'World TV Live identity must exist exactly once');
  const prev = index.modules[entryIndex];
  assert.equal(prev.moduleIdentity, manifest.moduleIdentity);
  assert.equal(prev.moduleFamilyId, manifest.moduleFamilyId);

  const certification = JSON.parse(fs.readFileSync(path.resolve(certificationArg), 'utf8'));
  const sim = certification.simulator;
  const reportedZip = typeof certification.sourceZip === 'string' ? path.resolve(certification.sourceZip) : '';
  if (certification.grade !== 'PASS' || certification.profile !== 'standard' ||
      certification.runtime?.ok !== true || sim?.ok !== true ||
      sim.fixture !== 'shared-playback-host-live' ||
      sim.summary?.fixture !== 'shared-playback-host-live' ||
      sim.summary?.moduleId !== manifest.id || sim.summary?.sha256 !== digest ||
      !reportedZip || !fs.existsSync(reportedZip) || sha(fs.readFileSync(reportedZip)) !== digest) {
    throw new Error('Candidate requires exact S2 PASS standard/runtime/simulator/live-fixture/hash evidence');
  }
  for (const file of [modulePath, bundlePath]) assert(!fs.existsSync(path.join(root, file)), `Refusing overwrite: ${file}`);

  const others = (list, skip) => encode(list.filter((_, i) => i !== skip));
  const originalModules = others(index.modules, entryIndex);
  const originalCatalogueModules = others(catalogue.modules, catIndex);
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'world-tv-live-b2-bundle-'));
  try {
    const previous = path.join(root, oldBundlePath);
    const names = execFileSync('unzip', ['-Z1', previous], { encoding: 'utf8' }).trim().split('\n');
    assert(names.every(name => /^[A-Za-z0-9_.-]+$/.test(name) && !name.startsWith('.')));
    assert(names.includes(providerName) && names.includes(oldFileName) && !names.includes(fileName));
    const next = path.join(root, bundlePath);
    fs.copyFileSync(previous, next, fs.constants.COPYFILE_EXCL);
    execFileSync('zip', ['-q', '-d', next, oldFileName]);
    fs.writeFileSync(path.join(stage, fileName), bytes, { flag: 'wx' });
    execFileSync('zip', ['-q', '-X', next, fileName], { cwd: stage });
    for (const name of names.filter(n => n !== oldFileName)) assert(unzip(previous, name).equals(unzip(next, name)), name);
    const after = execFileSync('unzip', ['-Z1', next], { encoding: 'utf8' }).trim().split('\n');
    assert(!after.includes(oldFileName) && after.length === names.length);
    assert(unzip(next, fileName).equals(bytes));
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
  fs.writeFileSync(path.join(root, modulePath), bytes, { flag: 'wx' });

  const publishedAtMs = Date.now();
  const presentation = { category: 'Live TV', purpose: 'General', recommended: false, language: 'Multiple languages' };
  const changelog = ['0.1.0-beta.2: Channel logos added. Every channel re-tested twice; dead, low-quality and filler channels removed.',
    ...prev.changelog];
  index.publishedAtMs = publishedAtMs;
  index.modules[entryIndex] = {
    moduleId: manifest.id,
    moduleFamilyId: manifest.moduleFamilyId,
    moduleIdentity: manifest.moduleIdentity,
    moduleIdentityNumber: manifest.moduleIdentityNumber,
    contentType: 'video',
    version: manifest.moduleVersion,
    minAppVersion: '9.0.0',
    ...descriptor(modulePath),
    signature: '',
    publishedAtMs,
    presentation,
    changelog,
  };
  catalogue.modules[catIndex] = { file: modulePath, presentation, changelog };
  assert.equal(others(index.modules, entryIndex), originalModules);
  assert.equal(others(catalogue.modules, catIndex), originalCatalogueModules);
  Object.assign(index.bundle, descriptor(bundlePath), { version: 166 });
  Object.assign(catalogue, { bundleVersion: 166, bundleFile: bundlePath });
  index.testingIdentity = index.modules.map(m => `${m.moduleId}:${m.version}:${m.sha256}`).join('|');
  fs.writeFileSync(path.join(root, 'catalogue.json'), encode(catalogue));
  fs.writeFileSync(path.join(root, 'repository.json'), encode(index));
  writeSums([modulePath, bundlePath, 'catalogue.json', 'repository.json']);
  console.log(`Staged World TV Live beta.2 (${digest}) in TEST Bundle 166. Run sign_repository.mjs --community --write, then finalize.`);
} else if (mode === 'finalize') {
  const index = json('repository.json');
  assert.equal(index.bundle.version, 166);
  const errors = signatureErrors(index, { allowCommunityIndex: true });
  assert.deepEqual(errors, [], 'Index is not signed for its current publishedAtMs');
  const provider = json('subtitle-provider.json');
  assert.equal(provider.publishedAtMs, index.publishedAtMs);
  assert.deepEqual(provider.provider, index.subtitleProviders[0]);
  const bundle = path.join(root, bundlePath);
  const before = execFileSync('unzip', ['-Z1', bundle], { encoding: 'utf8' }).trim().split('\n');
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'world-tv-live-b2-provider-'));
  try {
    fs.writeFileSync(path.join(stage, providerName), read('subtitle-provider.json'));
    const preserved = new Map(before.filter(n => n !== providerName).map(n => [n, sha(unzip(bundle, n))]));
    execFileSync('zip', ['-q', '-X', bundle, providerName], { cwd: stage });
    for (const [name, digest] of preserved) assert.equal(sha(unzip(bundle, name)), digest, name);
    assert(unzip(bundle, providerName).equals(read('subtitle-provider.json')));
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
  Object.assign(index.bundle, descriptor(bundlePath));
  fs.writeFileSync(path.join(root, 'repository.json'), encode(index));
  writeSums([bundlePath, 'repository.json', 'subtitle-provider.json']);
  verify();
  console.log('Finalized TEST Bundle 166. Nothing published.');
} else {
  throw new Error('Usage: stage <zip> <certification.json> | finalize');
}
