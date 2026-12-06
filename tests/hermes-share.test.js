import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import shareModule from '../desktop/hermes-share.cjs';

const {createHermesShare} = shareModule;
const posixTest = process.platform === 'win32' ? test.skip : test;
const message = {room: '테스트 방', date: '', time: '', speaker: '샘플', text: 'test message'};

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-share-test-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const dir = path.join(root, 'hermes-share');
  const file = path.join(dir, 'shared.json');
  return {root, dir, file, share: createHermesShare(root)};
}

posixTest('nothing is shared until requested, replacement publishes only the selected fields and persists across restart', t => {
  const {root, dir, file, share} = setup(t);
  assert.deepEqual(share.status(), {shared: false});
  assert.equal(fs.existsSync(dir), false);
  share.replace([{...message, sourceId: 'private-path'}, {...message, text: 'another message'}]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {version: 1, messages: [message, {...message, text: 'another message'}]});
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const reopened = createHermesShare(root);
  assert.deepEqual(reopened.status(), {shared: true});
  reopened.replace([{...message, text: 'replacement'}]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).messages.map(m => m.text), ['replacement']);
  assert.deepEqual(reopened.revoke(), {shared: false});
  assert.deepEqual(share.status(), {shared: false});
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.deepEqual(reopened.revoke(), {shared: false});
});

posixTest('invalid and oversized selections preserve the previous publication', t => {
  const {file, share} = setup(t);
  share.replace([message]);
  const original = fs.readFileSync(file);
  for (const bad of [[], [{...message, room: '  '}], [{...message, text: null}], [{...message, text: '가'.repeat(3500000)}]]) {
    assert.throws(() => share.replace(bad));
    assert.deepEqual(fs.readFileSync(file), original);
  }
});

posixTest('reject linked directories, linked snapshots and relaxed permissions', t => {
  const {root, dir, file, share} = setup(t);
  const decoy = path.join(root, 'unrelated');
  fs.mkdirSync(decoy, {mode: 0o700});
  fs.symlinkSync(decoy, dir);
  assert.throws(() => share.replace([message]));
  assert.deepEqual(fs.readdirSync(decoy), []);
  fs.unlinkSync(dir);
  fs.mkdirSync(dir, {mode: 0o700});
  const target = path.join(decoy, 'untouched');
  fs.writeFileSync(target, 'unrelated', {mode: 0o600});
  fs.symlinkSync(target, file);
  assert.throws(() => share.replace([message]));
  assert.throws(() => share.revoke());
  assert.equal(fs.readFileSync(target, 'utf8'), 'unrelated');
  fs.unlinkSync(file);
  fs.chmodSync(dir, 0o755);
  assert.throws(() => share.replace([message]));
});

posixTest('a failed or interrupted staging write is not published and is cleared on the next operation', t => {
  const {dir, file, share} = setup(t);
  share.replace([message]);
  const original = fs.readFileSync(file);
  const pending = path.join(dir, '.shared.pending');
  fs.writeFileSync(pending, 'interrupted selection', {mode: 0o600});
  assert.equal(share.status().shared, true);
  assert.equal(fs.existsSync(pending), false);
  assert.deepEqual(fs.readFileSync(file), original);
});
