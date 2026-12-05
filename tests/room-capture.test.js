import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import captureModule from '../desktop/room-capture.cjs';

async function setup(t, capture) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-shortcut-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let hotkey, trayClick, permissionRequests = 0;
  const received = [], failures = [];
  const options = {
    platform:'darwin',
    preferencesPath:path.join(dir, 'preferences.json'),
    globalShortcut:{register(_key, fn){hotkey = fn; return true;}, unregister(){hotkey = undefined;}},
    makeStatusItem(fn){trayClick = fn; return {destroy(){trayClick = undefined;}};},
    requestAccessibility(){permissionRequests++; return true;}, showFailure:e=>failures.push(e),
    capture, deliver:payload=>received.push(payload)
  };
  return {options, received, failures, hotkey:()=>hotkey, tray:()=>trayClick, prompts:()=>permissionRequests};
}
test('user enables the native button and shortcut once; startup restores only the preference', async t => {
  const env = await setup(t, async () => ({name:'테스트 방', text:'대화', identity:'room-1'}));
  const controller = captureModule.createRoomCapture(env.options);
  assert.equal(controller.restore().enabled, false);
  assert.equal(controller.setEnabled(true).enabled, true);
  assert.equal(env.prompts(), 1);
  await env.tray()();
  await env.hotkey()();
  assert.equal(env.received.length, 2);
  assert.equal(env.received[0].sourceId, env.received[1].sourceId);
  assert.equal(env.received[0].kind, 'capture');
  assert.doesNotMatch(env.received[0].sourceId, /room-1|테스트/);
  assert.deepEqual(JSON.parse(await fs.readFile(env.options.preferencesPath)), {enabled:true});
  controller.dispose();
  assert.equal(controller.restore().enabled, true);
  assert.equal(env.prompts(), 1);
  controller.setEnabled(false);
  assert.equal(env.tray(), undefined);
  assert.equal(env.hotkey(), undefined);
  controller.dispose();
});
test('rapid repeated triggers run once and disabling discards an in-flight result', async t => {
  let finish, count = 0;
  const env = await setup(t, () => {count++; return new Promise(resolve=>{finish=resolve;});});
  const ctl = captureModule.createRoomCapture(env.options);
  ctl.setEnabled(true);
  const first = env.tray()();
  await env.hotkey()();
  assert.equal(count, 1);
  ctl.setEnabled(false);
  finish({name:'테스트 방',text:'비공개'});
  await first;
  assert.deepEqual(env.received, []);
});
