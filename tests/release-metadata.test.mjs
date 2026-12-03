import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateMetadata } from '../scripts/check-release-metadata.mjs';

const sha = '69f9ff946450d7aa47932c6d6b46fc2f1db2e5ce';
const source = () => ({
  version: '1.7.4\n',
  manifest: { name: 'linki', version: '0.1.0', private: true },
  lock: { name: 'linki', version: '0.1.0', lockfileVersion: 3, packages: { '': { name: 'linki', version: '0.1.0' } } },
});

test('product and private package versions may differ intentionally', () => {
  assert.deepEqual(validateMetadata(source()), { productVersion: '1.7.4', packageVersion: '0.1.0' });
});
test('invalid product release is rejected', () => {
  assert.throws(() => validateMetadata({ ...source(), version: 'dev' }), /VERSION/);
});
test('package identity drift is rejected', () => {
  const input = source(); input.lock.packages[''].name = 'other';
  assert.throws(() => validateMetadata(input), /identity/);
});
test('package version drift is rejected', () => {
  const input = source(); input.lock.packages[''].version = '0.2.0';
  assert.throws(() => validateMetadata(input), /version/);
});
test('missing lock root is rejected', () => {
  const input = source(); delete input.lock.packages[''];
  assert.throws(() => validateMetadata(input), /lockfile root/);
});
test('release requires matching VERSION and exact commit', () => {
  assert.deepEqual(validateMetadata({ ...source(), release: { version: '1.7.4', revision: sha, expectedRevision: sha } }),
    { productVersion: '1.7.4', packageVersion: '0.1.0', revision: sha });
});
test('wrong release version is rejected', () => {
  assert.throws(() => validateMetadata({ ...source(), release: { version: '0.1.0', revision: sha, expectedRevision: sha } }), /release version/);
});
test('wrong release commit is rejected', () => {
  assert.throws(() => validateMetadata({ ...source(), release: { version: '1.7.4', revision: 'a'.repeat(40), expectedRevision: sha } }), /revision/);
});
test('abbreviated or missing release commit is rejected', () => {
  assert.throws(() => validateMetadata({ ...source(), release: { version: '1.7.4', revision: '69f9ff9', expectedRevision: sha } }), /revision/);
});
