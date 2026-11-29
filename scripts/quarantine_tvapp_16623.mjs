// One-off TEST release: hide a known failing channel, without changing resolution.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');
const read = file => fs.readFileSync(path.join(root, file));
const json = file => JSON.parse(read(file));
const encode = value => JSON.stringify(value, null, 2) + '\n';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const oldName = 'TVApp-Live-0.1.0-beta.11.zip';
const newName = 'TVApp-Live-0.1.0-beta.12.zip';
const oldPath = 'modules/' + oldName;
const newPath = 'modules/' + newName;
const bundlePath = 'bundles/Synthetiq-Module-Bundle-164.zip';
const index = json('repository.json');
const catalogue = json('catalogue.json');
assert.equal(index.repositoryId, 'module-testing-pl');
assert.equal(index.bundle.version, 163);
assert.equal(catalogue.bundleVersion, 163);
assert.equal(index.signature, '');
assert.equal(index.bundle.signature, '');
const entry = index.modules.find(item => item.moduleId === 'tvapp-live-v1');
const card = catalogue.modules.find(item => item.file === oldPath);
assert.equal(entry.version, '0.1.0-beta.11');
assert.equal(entry.signature, '');
assert.equal(sha(read(oldPath)), '9881b840268a79e6a10070db758132dff76f3cf760b84933b217b9317b962c13');
assert.equal(entry.sha256, sha(read(oldPath)));
assert.equal(index.bundle.sha256, sha(read(catalogue.bundleFile)));
for (const file of [newPath, bundlePath]) assert(!fs.existsSync(path.join(root, file)));
const unzip = (file, name) => execFileSync('unzip', ['-p', file, name], { maxBuffer: 64 * 1024 * 1024 });
const before = unzip(path.join(root, oldPath), 'index.js').toString();
const replaceOnce = (source, old, next) => {
  assert.equal(source.split(old).length, 2);
  return source.replace(old, next);
};
const after = replaceOnce(replaceOnce(before,
  '    if (id == null || !name) return null;',
  '    if (id == null || !name) return null;\n    // Temporarily hide the reported failing PPV channel.\n    if (String(id) === \'16623\') return null;'),
  '    return { family: m[1].toLowerCase(), key: m[2] };',
  '    const family = m[1].toLowerCase();\n    if (family === \'ppv\' && m[2] === \'16623\') return null;\n    return { family, key: m[2] };');
async function fixture(source, quarantined) {
  const channel = (id, name) => ({ id, name, always_live: 1, iframe: 'https://example.test/stream' });
  let calls = 0;
  const context = vm.createContext({ fetchv2: async url => {
    calls++;
    assert(calls <= 2);
    return { status: 200, json: async () => url.includes('api.ppv.st')
      ? { streams: [{ category: 'TV', streams: [channel(16623, 'SpongeBob'), channel('16624', 'Other channel')] }] }
      : [] };
  } });
  vm.runInContext(source, context);
  assert.equal((await context.liveHome()).items.map(row => row.id).join(','), quarantined ? 'ppv:16624' : 'ppv:16623,ppv:16624');
  assert.equal((await context.searchResults('SpongeBob')).length, quarantined ? 0 : 1);
  assert.equal((await context.extractDetails('ppv:16624')).title, 'Other channel');
  assert.equal((await context.extractEpisodes('ppv:16624'))[0].id, 'ppv:16624');
  if (quarantined) {
    for (const id of ['ppv:16623', 'https://example.test/PPV:16623']) {
      await assert.rejects(context.extractDetails(id), /Unknown TVApp live id/);
      await assert.rejects(context.extractEpisodes(id), /Unknown TVApp live id/);
      await assert.rejects(context.extractStreamUrl(id, 'sub'), /Unknown TVApp live id/);
    }
  }
  assert.equal(calls, 2);
}
await fixture(before, false);
await fixture(after, true);

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'tvapp-hold-'));
try {
  const manifest = JSON.parse(unzip(path.join(root, oldPath), 'module.json'));
  assert.equal(manifest.id, entry.moduleId);
  assert.equal(manifest.moduleVersion, entry.version);
  manifest.moduleVersion = '0.1.0-beta.12';
  fs.writeFileSync(path.join(stage, 'module.json'), encode(manifest));
  fs.writeFileSync(path.join(stage, 'index.js'), after);
  execFileSync('zip', ['-q', '-X', path.join(root, newPath), 'module.json', 'index.js'], { cwd: stage });
  const previous = path.join(root, catalogue.bundleFile);
  const names = execFileSync('unzip', ['-Z1', previous], { encoding: 'utf8' }).trim().split('\n');
  assert(names.every(name => /^[A-Za-z0-9_.-]+$/.test(name) && !name.startsWith('.')));
  assert.equal(new Set(names).size, names.length);
  assert(names.includes(oldName) && !names.includes(newName));
  const next = path.join(root, bundlePath);
  fs.copyFileSync(previous, next, fs.constants.COPYFILE_EXCL);
  fs.copyFileSync(path.join(root, newPath), path.join(stage, newName));
  execFileSync('zip', ['-qd', next, oldName]);
  execFileSync('zip', ['-q', '-X', next, newName], { cwd: stage });
  for (const name of names.filter(name => name !== oldName)) {
    assert(unzip(previous, name).equals(unzip(next, name)), name);
  }
  assert(unzip(next, newName).equals(read(newPath)));
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}

const descriptor = file => ({
  packageUrl: 'https://raw.githubusercontent.com/kas021/Module-Testing-PL/main/' + file,
  packagePath: '/kas021/Module-Testing-PL/main/' + file,
  sha256: sha(read(file)),
});
const note = 'Temporarily hides the unavailable 24/7 SpongeBob channel. Other channels and playback are unchanged.';
const changelog = [note, ...entry.changelog].slice(0, 6);
Object.assign(entry, descriptor(newPath), { version: '0.1.0-beta.12', publishedAtMs: Date.now(), changelog });
Object.assign(card, { file: newPath, changelog });
Object.assign(index.bundle, descriptor(bundlePath), { version: 164 });
Object.assign(catalogue, { bundleVersion: 164, bundleFile: bundlePath });
index.testingIdentity = index.modules.map(m => `${m.moduleId}:${m.version}:${m.sha256}`).join('|');
for (const [file, data] of [['repository.json', index], ['catalogue.json', catalogue]]) {
  fs.writeFileSync(path.join(root, file), encode(data));
}
const sums = new Map(read('SHA256SUMS').toString().trimEnd().split('\n').map(line => {
  const match = /^([a-f0-9]{64})\s+(.+)$/.exec(line);
  return [match[2], match[1]];
}));
for (const file of [newPath, bundlePath, 'repository.json', 'catalogue.json']) sums.set(file, sha(read(file)));
fs.writeFileSync(path.join(root, 'SHA256SUMS'), [...sums].map(([file, digest]) => `${digest}  ${file}\n`).join(''));
console.log('Targeted quarantine fixture passed on old and new code. TEST Bundle 164 prepared, not published.');
