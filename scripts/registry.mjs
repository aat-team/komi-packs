#!/usr/bin/env node
// The KOMI pack registry: the reviewed packs (`packs/<id>.json`) and what the app reads
// (`index.json`). Pure Node, no dependencies.
//
//   node scripts/registry.mjs check                 every entry and the index agree
//   node scripts/registry.mjs plan                  ids whose entry is not yet published
//   node scripts/registry.mjs field <id> <path>     one field of an entry (source.repo, ...)
//   node scripts/registry.mjs record <id> <file> [--builder <repo@sha>]
//                                                   puts a built .komipack in index.json and
//                                                   prints its release tag and URL as JSON
//
// An entry is what a reviewer approved: a code pack's source at one commit (the publish
// workflow builds it), or a spec pack's file itself. The index is generated from built files.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const REGISTRY_FORMAT = 'komi-registry/1';
export const PACK_FORMAT = 'komipack/1';
export const REGISTRY_REPO = 'aat-team/komi-packs';
export const ID = /^[a-z0-9][a-z0-9-]{1,48}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The release a version is published in, and its file's address. */
export const releaseTag = (id, version) => `${id}-v${version}`;
export const releaseUrl = (id, version, file) => `https://github.com/${REGISTRY_REPO}/releases/download/${releaseTag(id, version)}/${file}`;

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

const get = (value, path) => path.split('.').reduce((at, key) => (at == null ? undefined : at[key]), value);

/** What is wrong with an entry (`packs/<id>.json`); empty when nothing. */
export function checkEntry(entry, fileName, exists = existsSync) {
  const errors = [];
  const id = entry?.id;
  if (typeof id !== 'string' || !ID.test(id)) errors.push('id must be lowercase letters, digits, and dashes');
  else if (fileName !== `${id}.json`) errors.push(`file must be named ${id}.json`);
  if (entry?.kind === 'code') {
    if (!REPO.test(entry.source?.repo ?? '')) errors.push('source.repo must be owner/name');
    if (!COMMIT.test(entry.source?.commit ?? '')) errors.push('source.commit must be a full 40-character commit');
    if (entry.file !== undefined) errors.push('a code pack is built from its source, not given as a file');
  } else if (entry?.kind === 'spec') {
    if (typeof entry.file !== 'string' || !entry.file.startsWith('packs/') || !entry.file.endsWith('.komipack')) {
      errors.push('file must be a .komipack under packs/');
    } else if (!exists(entry.file)) errors.push(`${entry.file} is missing`);
    if (entry.source !== undefined) errors.push('a spec pack is its file; it has no source to build');
  } else errors.push('kind must be code or spec');
  if (typeof entry?.reviewed?.by !== 'string' || !entry.reviewed.by.trim()) errors.push('reviewed.by must name the reviewer');
  if (!DATE.test(entry?.reviewed?.at ?? '')) errors.push('reviewed.at must be a date (YYYY-MM-DD)');
  return errors.map((message) => `${fileName}: ${message}`);
}

/** The manifest of a .komipack's text, checked as far as the registry needs. Throws on a bad file. */
export function packManifest(text, kind) {
  const file = JSON.parse(text);
  const manifest = file?.manifest;
  if (manifest?.format !== PACK_FORMAT) throw new Error(`not a ${PACK_FORMAT} file`);
  for (const key of ['id', 'name', 'version', 'api']) {
    if (typeof manifest[key] !== 'string' || !manifest[key]) throw new Error(`manifest.${key} is missing`);
  }
  if (!ID.test(manifest.id)) throw new Error(`manifest.id ${manifest.id} is not a registry id`);
  if (!VERSION.test(manifest.version)) throw new Error(`manifest.version ${manifest.version} is not x.y.z`);
  const actual = manifest.kind ?? 'code';
  if (kind && actual !== kind) throw new Error(`the file is a ${actual} pack, the entry says ${kind}`);
  // A spec pack carries only its agent spec: code in it would run unreviewed.
  if (actual === 'spec' && file.main !== undefined) throw new Error('a spec pack must not carry code');
  return manifest;
}

/** The index item for a built file of an entry. */
export function indexItem({ entry, text, file, builder }) {
  const manifest = packManifest(text, entry.kind);
  if (manifest.id !== entry.id) throw new Error(`the file is pack ${manifest.id}, the entry is ${entry.id}`);
  const bytes = Buffer.from(text, 'utf8');
  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    ...(manifest.description ? { description: manifest.description } : {}),
    kind: entry.kind,
    api: manifest.api,
    capabilities: manifest.capabilities ?? [],
    url: releaseUrl(manifest.id, manifest.version, basename(file)),
    sha256: sha256(bytes),
    size: bytes.length,
    source: entry.kind === 'code' ? { ...entry.source } : { file: entry.file },
    ...(entry.kind === 'code' && builder ? { builder } : {}),
    reviewed: { ...entry.reviewed },
  };
}

/** Whether the index already has this entry as reviewed (same source, or same spec file). */
export function published(entry, index, readFile = (path) => readFileSync(path, 'utf8')) {
  const item = index.packs.find((pack) => pack.id === entry.id);
  if (!item) return false;
  if (entry.kind === 'code') return item.source?.repo === entry.source.repo && item.source?.commit === entry.source.commit;
  return item.source?.file === entry.file && item.sha256 === sha256(Buffer.from(readFile(entry.file), 'utf8'));
}

/** What is wrong between the entries and the index; empty when they agree. */
export function checkIndex(index, entries) {
  const errors = [];
  if (index?.format !== REGISTRY_FORMAT) return [`index.json: format must be ${REGISTRY_FORMAT}`];
  if (!Array.isArray(index.packs)) return ['index.json: packs must be a list'];
  const ids = new Set(entries.map((entry) => entry.id));
  for (const item of index.packs) {
    const where = `index.json: ${item.id}`;
    if (!ids.has(item.id)) errors.push(`${where} has no entry in packs/`);
    if (!VERSION.test(item.version ?? '')) errors.push(`${where}: version must be x.y.z`);
    if (item.url !== releaseUrl(item.id, item.version, basename(item.url ?? ''))) errors.push(`${where}: url must be this registry's release of ${releaseTag(item.id, item.version)}`);
    if (!/^[0-9a-f]{64}$/.test(item.sha256 ?? '')) errors.push(`${where}: sha256 must be 64 hex characters`);
  }
  if (new Set(index.packs.map((item) => item.id)).size !== index.packs.length) errors.push('index.json: an id is listed twice');
  return errors;
}

/** Puts an item in the index (replacing that pack's earlier version), sorted by id. */
export function withItem(index, item) {
  const earlier = index.packs.find((pack) => pack.id === item.id);
  if (earlier && earlier.version === item.version) {
    throw new Error(`${item.id} ${item.version} is already published: raise the version in the pack before publishing a new review`);
  }
  const packs = [...index.packs.filter((pack) => pack.id !== item.id), item].sort((a, b) => a.id.localeCompare(b.id));
  return { ...index, packs };
}

function readEntries(root) {
  const dir = join(root, 'packs');
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => ({ name, entry: JSON.parse(readFileSync(join(dir, name), 'utf8')) }));
}

function main(args, root = process.cwd()) {
  const [command, ...rest] = args;
  const indexPath = join(root, 'index.json');
  const index = JSON.parse(readFileSync(indexPath, 'utf8'));
  const entries = readEntries(root);
  const entry = (id) => entries.find((candidate) => candidate.entry.id === id)?.entry ?? fail(`no entry ${id}`);
  switch (command) {
    case 'check': {
      const errors = [
        ...entries.flatMap(({ name, entry: each }) => checkEntry(each, name, (path) => existsSync(join(root, path)))),
        ...checkIndex(index, entries.map((each) => each.entry)),
      ];
      if (errors.length) fail(errors.join('\n'));
      console.log(`${entries.length} entries, ${index.packs.length} published: ok`);
      return;
    }
    case 'plan':
      for (const { entry: each } of entries) if (!published(each, index, (path) => readFileSync(join(root, path), 'utf8'))) console.log(each.id);
      return;
    case 'field': {
      const value = get(entry(rest[0]), rest[1]);
      if (value === undefined) fail(`${rest[0]} has no ${rest[1]}`);
      console.log(value);
      return;
    }
    case 'record': {
      const [id, file] = rest;
      const builderAt = rest.indexOf('--builder');
      const item = indexItem({ entry: entry(id), text: readFileSync(file, 'utf8'), file, ...(builderAt >= 0 ? { builder: rest[builderAt + 1] } : {}) });
      const next = { ...withItem(index, item), updatedAt: new Date().toISOString() };
      writeFileSync(indexPath, `${JSON.stringify(next, null, 2)}\n`);
      console.log(JSON.stringify({ tag: releaseTag(item.id, item.version), url: item.url, version: item.version }));
      return;
    }
    default:
      fail('usage: registry.mjs check | plan | field <id> <path> | record <id> <file> [--builder <repo@sha>]');
  }
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
