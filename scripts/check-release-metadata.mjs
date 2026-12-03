import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const fullSha = /^[a-f0-9]{40}$/;

export function validateMetadata({ version, manifest, lock, release }) {
  const productVersion = typeof version === 'string' ? version.trim() : '';
  if (!stableVersion.test(productVersion)) throw new Error('VERSION must be a stable semantic version');
  if (!manifest || typeof manifest.name !== 'string' || !manifest.name || !stableVersion.test(manifest.version ?? '')) {
    throw new Error('Invalid package identity or version');
  }
  const root = lock?.packages?.[''];
  if (lock?.lockfileVersion !== 3 || !root) throw new Error('Missing or unsupported lockfile root');
  if (manifest.name !== lock.name || manifest.name !== root.name) throw new Error('Package identity differs from lockfile');
  if (manifest.version !== lock.version || manifest.version !== root.version) throw new Error('Package version differs from lockfile');
  const result = { productVersion, packageVersion: manifest.version };
  if (release !== undefined) {
    if (release.version !== productVersion) throw new Error('Requested release version differs from VERSION');
    if (!fullSha.test(release.revision ?? '') || !fullSha.test(release.expectedRevision ?? '') || release.revision !== release.expectedRevision) {
      throw new Error('Release revision must match the full source commit SHA');
    }
    result.revision = release.revision;
  }
  return result;
}

function main(args) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const read = (path) => readFileSync(resolve(root, path), 'utf8');
  const metadata = { version: read('VERSION'), manifest: JSON.parse(read('package.json')), lock: JSON.parse(read('package-lock.json')) };
  if (args.length !== 0) {
    if (args.length !== 4 || args[0] !== '--release-version' || args[2] !== '--revision') {
      throw new Error('Usage: node scripts/check-release-metadata.mjs [--release-version VERSION --revision SHA]');
    }
    const git = (...argv) => execFileSync('git', argv, { cwd: root, encoding: 'utf8' }).trim();
    if (git('status', '--porcelain', '--untracked-files=normal')) throw new Error('Release requires a clean source checkout');
    metadata.release = { version: args[1], revision: args[3], expectedRevision: git('rev-parse', 'HEAD') };
  }
  console.log(JSON.stringify(validateMetadata(metadata)));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
