import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
const entries = Object.entries(lock.packages);
const versions = name => entries.filter(([p]) => p.endsWith('/node_modules/' + name) || p === 'node_modules/' + name).map(([,v])=>v.version);
test('mail composer and parser resolve the reviewed patched releases', () => {
  assert.ok(versions('nodemailer').length > 0);
  assert.ok(versions('nodemailer').every(v=>v==='10.6.3'));
  assert.deepEqual(versions('mailparser'), ['3.15.2']);
});
test('legacy UTF7 dependency resolves patched semver without a major upgrade', () => {
  const utf7Require = createRequire(require.resolve('utf7/package.json'));
  assert.equal(utf7Require('semver/package.json').version, '5.7.2');
  assert.equal(utf7Require('semver').satisfies('0.8.19','^0.8.18'), true);
});
test('remaining targeted dependencies use reviewed releases', () => {
  for (const v of versions('brace-expansion')) assert.ok(['1.1.22','5.0.12'].includes(v),v);
  for (const v of versions('linkify-it')) assert.ok(['5.0.2','6.1.0'].includes(v),v);
  assert.ok(versions('source-map-js').length > 0);
  assert.ok(versions('source-map-js').every(v=>v==='1.2.2'));
});
test('offline mail composition and MIME parsing preserve a synthetic plain-text message', async () => {
  const nodemailer = require('nodemailer');
  const { simpleParser } = require('mailparser');
  const transport = nodemailer.createTransport({streamTransport:true,buffer:true,disableFileAccess:true,disableUrlAccess:true});
  try {
    const message = await transport.sendMail({from:'sender@example.invalid',to:'recipient@example.invalid',subject:'Local regression only',text:'Fixture body'});
    assert.ok(Buffer.isBuffer(message.message));
    const parsed = await simpleParser(message.message);
    assert.equal(parsed.subject,'Local regression only');
    assert.equal(parsed.from.value[0].address,'sender@example.invalid');
    assert.equal(parsed.to.value[0].address,'recipient@example.invalid');
    assert.equal(parsed.text.trim(),'Fixture body');
  } finally { transport.close(); }
});
