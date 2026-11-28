import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { checkEntry, checkIndex, indexItem, packManifest, published, REGISTRY_FORMAT, releaseUrl, sha256, withItem } from '../scripts/registry.mjs';

const reviewed = { by: 'cks-egg', at: '2026-11-28' };
const commit = 'a'.repeat(40);
const codeEntry = { id: 'komi-finance', kind: 'code', source: { repo: 'cks-egg/komi-finance', commit }, reviewed };
const specEntry = { id: 'running-log', kind: 'spec', file: 'packs/running-log-1.0.0.komipack', reviewed };
const pack = (manifest, extra = {}) => JSON.stringify({ manifest: { format: 'komipack/1', name: 'X', version: '1.0.0', api: '1.3', agents: ['agent'], hostModules: [], ...manifest }, ...extra });
const emptyIndex = { format: REGISTRY_FORMAT, packs: [] };

test('an entry names what was reviewed: a code pack at one commit, or a spec pack file', () => {
  assert.deepEqual(checkEntry(codeEntry, 'komi-finance.json'), []);
  assert.deepEqual(checkEntry(specEntry, 'running-log.json', () => true), []);
  assert.match(checkEntry({ ...codeEntry, source: { repo: 'cks-egg/komi-finance', commit: 'main' } }, 'komi-finance.json').join(), /full 40-character commit/);
  assert.match(checkEntry(codeEntry, 'finance.json').join(), /named komi-finance\.json/);
  assert.match(checkEntry({ ...codeEntry, reviewed: { at: '2026-11-28' } }, 'komi-finance.json').join(), /reviewed\.by/);
  assert.match(checkEntry(specEntry, 'running-log.json', () => false).join(), /is missing/);
  assert.match(checkEntry({ ...codeEntry, kind: 'other' }, 'komi-finance.json').join(), /kind must be code or spec/);
});

test('a pack file must be what its entry says, and a spec pack carries no code', () => {
  assert.equal(packManifest(pack({ id: 'komi-finance' }), 'code').id, 'komi-finance');
  assert.throws(() => packManifest(pack({ id: 'running-log', kind: 'spec' }, { main: 'module.exports = {}' }), 'spec'), /must not carry code/);
  assert.throws(() => packManifest(pack({ id: 'komi-finance' }), 'spec'), /is a code pack, the entry says spec/);
  assert.throws(() => packManifest(pack({ id: 'Bad Id' })), /not a registry id/);
  assert.throws(() => packManifest(JSON.stringify({ manifest: { format: 'other/1' } })), /not a komipack\/1 file/);
});

test('the index item carries where to get the file and its checksum, and who reviewed it', () => {
  const text = pack({ id: 'komi-finance', name: 'KOMI Finance', version: '0.2.0', capabilities: ['screen-reader'], description: '포트폴리오' });
  const item = indexItem({ entry: codeEntry, text, file: 'out/komi-finance-0.2.0.komipack', builder: 'aat-team/komi-mobile@b'.padEnd(63, 'b') });
  assert.equal(item.url, 'https://github.com/aat-team/komi-packs/releases/download/komi-finance-v0.2.0/komi-finance-0.2.0.komipack');
  assert.equal(item.sha256, sha256(Buffer.from(text)));
  assert.deepEqual(item.capabilities, ['screen-reader']);
  assert.deepEqual(item.source, codeEntry.source);
  assert.deepEqual(item.reviewed, reviewed);
  assert.throws(() => indexItem({ entry: codeEntry, text: pack({ id: 'other-pack' }), file: 'x.komipack' }), /is pack other-pack/);
});

test('a version is published once; a new review needs a new version', () => {
  const item = { id: 'komi-finance', version: '0.2.0' };
  const index = withItem(emptyIndex, item);
  assert.throws(() => withItem(index, { ...item }), /already published/);
  assert.deepEqual(withItem(index, { id: 'komi-finance', version: '0.3.0' }).packs.map((pack) => pack.version), ['0.3.0'], 'the earlier version leaves the index');
  assert.deepEqual(withItem(withItem(emptyIndex, { id: 'z-pack', version: '1.0.0' }), { id: 'a-pack', version: '1.0.0' }).packs.map((pack) => pack.id), ['a-pack', 'z-pack']);
});

test('an entry waits to be published until its reviewed source or file is in the index', () => {
  const index = { ...emptyIndex, packs: [{ id: 'komi-finance', source: { ...codeEntry.source } }] };
  assert.equal(published(codeEntry, index), true);
  assert.equal(published({ ...codeEntry, source: { ...codeEntry.source, commit: 'b'.repeat(40) } }, index), false, 'a new commit was reviewed');
  assert.equal(published(specEntry, emptyIndex, () => ''), false);
  const text = pack({ id: 'running-log', kind: 'spec' });
  assert.equal(published(specEntry, { ...emptyIndex, packs: [{ id: 'running-log', source: { file: specEntry.file }, sha256: sha256(Buffer.from(text)) }] }, () => text), true);
});

test('the index lists only reviewed packs, from this registry', () => {
  const good = { id: 'komi-finance', version: '0.2.0', url: releaseUrl('komi-finance', '0.2.0', 'komi-finance-0.2.0.komipack'), sha256: 'f'.repeat(64) };
  assert.deepEqual(checkIndex({ ...emptyIndex, packs: [good] }, [codeEntry]), []);
  assert.match(checkIndex({ ...emptyIndex, packs: [good] }, []).join(), /has no entry/);
  assert.match(checkIndex({ ...emptyIndex, packs: [{ ...good, url: 'https://example.com/x.komipack' }] }, [codeEntry]).join(), /this registry's release/);
  assert.match(checkIndex({ format: 'x' }, []).join(), /format must be/);
});

test('the command line: check, plan, field, and record on a registry folder', () => {
  const root = mkdtempSync(join(tmpdir(), 'komi-registry-'));
  mkdirSync(join(root, 'packs'));
  writeFileSync(join(root, 'index.json'), JSON.stringify(emptyIndex));
  writeFileSync(join(root, 'packs/komi-finance.json'), JSON.stringify(codeEntry));
  const cli = (...args) => execFileSync(process.execPath, [join(import.meta.dirname, '../scripts/registry.mjs'), ...args], { cwd: root, encoding: 'utf8' }).trim();
  assert.match(cli('check'), /1 entries, 0 published: ok/);
  assert.equal(cli('plan'), 'komi-finance');
  assert.equal(cli('field', 'komi-finance', 'source.repo'), 'cks-egg/komi-finance');
  writeFileSync(join(root, 'built.komipack'), pack({ id: 'komi-finance', version: '0.2.0' }));
  const recorded = JSON.parse(cli('record', 'komi-finance', 'built.komipack', '--builder', 'aat-team/komi-mobile@abc'));
  assert.equal(recorded.tag, 'komi-finance-v0.2.0');
  assert.equal(cli('plan'), '', 'published now');
  const index = JSON.parse(readFileSync(join(root, 'index.json'), 'utf8'));
  assert.equal(index.packs[0].builder, 'aat-team/komi-mobile@abc');
  assert.match(cli('check'), /1 entries, 1 published: ok/);
});
