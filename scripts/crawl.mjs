#!/usr/bin/env node
// Imports service.json files from real public GitHub repos into a staging directory.
//
//   node scripts/crawl.mjs --query "topic:docker-compose" --limit 50 [--out .crawl/staging] [--import /path/to/flisk-import/dist/cli.js]
//
//   node scripts/crawl.mjs --refresh --out .     import every app of this registry again from its source repository
//                                                (--only owner/app,owner/app for some of them)
//
// Only public, non-fork, non-archived repos with an SPDX license are considered. Nothing is written to apps/;
// review the staging directory, then copy what you want in. Values that look
// like real credentials are refused, and the source repo, license and commit go into app.json.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  APP_PATTERN, OWNER_PATTERN, appPath, canonicalJson, createValidator, listApps, validateApp,
} from './lib/validate.mjs';
import { normalizeServices } from './lib/normalize.mjs';

const run = promisify(execFile);
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
}

const query = arg('query', 'topic:docker-compose');
const limit = Number(arg('limit', '50'));
const out = resolve(arg('out', join(REPO_ROOT, '.crawl', 'staging')));
const importer = resolve(arg('import', join(REPO_ROOT, '..', 'flisk-import', 'dist', 'cli.js')));

const slug = (value) => value.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function discover() {
  const repos = [];
  for (let page = 1; repos.length < limit && page <= 10; page++) {
    const { stdout } = await run('gh', [
      'api', '-X', 'GET', 'search/repositories',
      '-f', `q=${query} fork:false archived:false is:public`,
      '-f', 'sort=stars', '-f', 'per_page=100', '-f', `page=${page}`,
    ], { maxBuffer: 64 * 1024 * 1024 });
    const items = JSON.parse(stdout).items ?? [];
    if (items.length === 0) break;
    for (const repo of items) {
      const license = repo.license?.spdx_id;
      if (!license || license === 'NOASSERTION') continue;
      if (repo.size > 200_000) continue; // KB
      repos.push(repo);
    }
    await sleep(2500); // search API allows 30 requests/minute
  }
  return repos.slice(0, limit);
}

/** The registry's own apps, in the shape GitHub's search returns. An app without a source repository is written by hand. */
async function registered() {
  const only = arg('only', '').split(',').filter(Boolean);
  const repos = [];
  for (const appRel of await listApps(REPO_ROOT)) {
    if (only.length > 0 && !only.some((name) => appRel.endsWith(`${sep}${name}`))) continue;
    const app = JSON.parse(await readFile(join(REPO_ROOT, appRel, 'app.json'), 'utf8'));
    const [, base, owner, name, folder] =
      app.repository?.match(/^(https:\/\/github\.com\/([^/]+)\/([^/]+))(?:\/tree\/[^/]+\/([A-Za-z0-9][\w.-]*))?$/) ?? [];
    // The slug must lead back to this directory. An app from a folder of a larger repository (awesome-compose) goes by the folder's name.
    if (!app.sourceCommit || !owner || appPath(slug(owner), slug(folder ?? name)) !== appRel) continue;
    repos.push({
      owner: { login: owner }, name: folder ?? name, folder, full_name: `${owner}/${name}${folder ? `/${folder}` : ''}`,
      html_url: app.repository, clone_url: `${base}.git`, description: app.description, license: { spdx_id: app.license },
    });
  }
  return repos;
}

async function importRepo(repo, validator, stats) {
  const owner = slug(repo.owner.login);
  const app = slug(repo.name);
  if (!OWNER_PATTERN.test(owner) || !APP_PATTERN.test(app)) return stats.skipped('bad slug', repo);

  const temp = await mkdtemp(join(tmpdir(), 'flisk-crawl-'));
  // flisk-import names the stack after the folder, as docker compose does.
  let work = join(temp, app);
  let staging;
  try {
    await run('git', ['clone', '--depth', '1', '--quiet', '--filter=blob:limit=1m', repo.clone_url, work], { timeout: 120_000 });
    const { stdout: sha } = await run('git', ['-C', work, 'rev-parse', 'HEAD']);
    if (repo.folder) {
      // Out of the clone: inside it, flisk-import would write its files at the repository's root.
      await mkdir(join(temp, 'folder'));
      const folder = join(temp, 'folder', app);
      await rename(join(work, repo.folder), folder);
      work = folder;
    }
    await run('node', [importer, work, '--yes'], {
      timeout: 60_000,
      // 0 (the default here) keeps the importer from calling Docker on an untrusted repo.
      env: { ...process.env, FLISK_IMPORT_DOCKER: process.env.FLISK_IMPORT_DOCKER ?? '0' },
    }).catch((error) => {
      throw new Error(`flisk-import failed: ${String(error.stderr || error.message).split('\n')[0]}`);
    });

    const found = [];
    const servicesRoot = join(work, 'services');
    for (const stack of await readdir(servicesRoot).catch(() => [])) {
      for (const name of await readdir(join(servicesRoot, stack)).catch(() => [])) {
        const doc = JSON.parse(await readFile(join(servicesRoot, stack, name, 'service.json'), 'utf8').catch(() => 'null'));
        if (doc) found.push(doc);
      }
    }
    if (found.length === 0) return stats.skipped('no services', repo);

    const appRel = appPath(owner, app);
    const appDir = join(out, appRel);
    // Keep the previous import intact until its replacement passes validation.
    await mkdir(out, { recursive: true });
    staging = await mkdtemp(join(out, '.flisk-crawl-'));
    const stagedApp = join(staging, appRel);
    for (const doc of normalizeServices(found)) {
      const dir = join(stagedApp, 'services', doc.appName);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'service.json'), canonicalJson({
        $schema: 'https://flisk.sh/schema.service.json', ...doc,
      }));
    }
    await writeFile(join(stagedApp, 'app.json'), canonicalJson({
      name: `@${owner}/${app}`,
      ...(repo.description ? { description: repo.description.slice(0, 280) } : {}),
      repository: repo.html_url,
      license: repo.license.spdx_id,
      sourceCommit: sha.trim(),
    }));

    const result = await validateApp(staging, appRel, validator, { fix: true });
    if (result.errors.length > 0) {
      return stats.skipped(`invalid: ${result.errors[0]}`, repo);
    }
    await mkdir(dirname(appDir), { recursive: true });
    await rm(appDir, { recursive: true, force: true });
    await rename(stagedApp, appDir);
    stats.imported += 1;
    stats.services += result.services;
  } catch (error) {
    stats.skipped(`error: ${String(error.message).split('\n')[0]}`, repo);
  } finally {
    await rm(temp, { recursive: true, force: true });
    if (staging) await rm(staging, { recursive: true, force: true });
  }
}

const validator = await createValidator();
const stats = {
  imported: 0, services: 0, reasons: {},
  skipped(reason, repo) {
    const key = reason.replace(/(invalid|error): .*/, '$1');
    this.reasons[key] = (this.reasons[key] ?? 0) + 1;
    console.log(`skip ${repo.full_name}: ${reason}`);
  },
};

const refresh = process.argv.includes('--refresh');
const repos = refresh ? await registered() : await discover();
console.log(refresh ? `importing ${repos.length} registered apps again` : `discovered ${repos.length} candidate repos for "${query}"`);
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let repo; (repo = repos.shift()); ) await importRepo(repo, validator, stats);
}));
console.log(`\nimported ${stats.imported} apps / ${stats.services} services into ${out}`);
console.log('skipped:', stats.reasons);
