// Run explicitly on an unlocked Mac. The terminal needs Accessibility permission.
// Tests both an AppKit button and a custom mouse-operated caption control,
// using only the synthetic app and the real NSSavePanel on this Mac.
const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const { readExport } = require('../desktop/capture-mac.cjs');
const run = promisify(execFile);
const repo = path.join(__dirname, '..');
const id = 'com.lilhwang.relay-capture-fixture';
const expected = 'Date,User,Message\n2026-10-02 11:30:01,Fixture,Test message';
const compile = args => run('/usr/bin/xcrun', ['swiftc', ...args], { timeout: 90000 });

async function smoke() {
  if (process.platform !== 'darwin') throw new Error('Run this test on macOS.');
  const dir = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'relay-mac-smoke-'));
  try {
    const bundle = path.join(dir, 'Chat Fixture.app');
    const macos = path.join(bundle, 'Contents', 'MacOS');
    const binary = path.join(macos, 'ChatFixture');
    const helper = path.join(dir, 'fixture-capture');
    await fs.mkdir(macos, { recursive: true });
    await fs.writeFile(path.join(bundle, 'Contents', 'Info.plist'), `<plist version="1.0"><dict>
      <key>CFBundleIdentifier</key><string>${id}</string>
      <key>CFBundleExecutable</key><string>ChatFixture</string>
      <key>CFBundlePackageType</key><string>APPL</string>
      <key>CFBundleName</key><string>Chat Fixture</string></dict></plist>`);
    await compile([path.join(repo, 'tests/fixtures/kakao-room.swift'), '-o', binary]);
    await compile(['-D', 'CAPTURE_FIXTURE', path.join(repo, 'desktop/native/capture.swift'), '-o', helper]);
    for (const args of [[], ['--split-caption'], ['--switch-room']]) {
      await testLayout({args, bundle, binary, helper, dir});
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function testLayout({args, bundle, binary, helper, dir}) {
  const switchRoom = args.includes('--switch-room');
  const layout = args.includes('--split-caption') ? 'custom caption' : 'standard button';
  const destination = await fs.mkdtemp(path.join(dir, 'pocket-relay-chat-'));
  // Launch and terminate only our own child, even when another copy exists.
  const fixture = spawn(binary, args, { stdio: ['ignore', 'pipe', 'ignore'] });
  let fixtureEvents = '';
  fixture.stdout.setEncoding('utf8').on('data', data => { fixtureEvents += data; });
  try {
    await once(fixture, 'spawn');
    const check = `ObjC.import('AppKit');
      const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${fixture.pid});
      app && ObjC.unwrap(app.bundleIdentifier) === '${id}' && app.finishedLaunching ? 'ready' : 'wait';`;
    let ready = false;
    for (let i = 0; i < 25 && !ready; i++) {
      const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', check], { timeout: 2000 });
      ready = stdout.trim() === 'ready';
      if (!ready) await delay(100);
    }
    assert.ok(ready, 'The synthetic room did not open.');
    // Activate our specific bundle URL. No Apple Events for other applications.
    await run('/usr/bin/open', ['-a', bundle], { timeout: 3000 });
    const front = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e',
      "ObjC.import('AppKit'); String($.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier);"
    ], { timeout: 2000 });
    assert.equal(front.stdout.trim(), String(fixture.pid), 'Bring the synthetic test room to the front.');
    const { stdout } = await run(helper, [destination], { timeout: 45000 });
    const receipt = JSON.parse(stdout);
    if (switchRoom) {
      assert.equal(fixtureEvents.trim(), 'switched-room', 'The decoy room must take focus without receiving input');
      assert.equal(receipt.ok, false);
      assert.ok(['changed', 'panel'].includes(receipt.reason), 'Unexpected abort: ' + receipt.reason);
      assert.equal(receipt.stage, 'savePanel');
      assert.deepEqual(await fs.readdir(destination), [], 'Nothing should be exported from either room');
      console.log('Passed: another same-title room took focus before save and received no input.');
      return;
    }
    assert.equal(receipt.ok, true, 'Native capture (' + layout + ') stopped at ' + receipt.stage + ' (' + receipt.reason + ')' +
      '. Ensure the terminal has Accessibility permission and leave the fixture in front.');
    assert.equal(receipt.name, 'Synthetic Room');
    assert.equal(await readExport(destination), expected);
    console.log('Passed: ' + layout + ', native save panel, temporary CSV, and decoded messages.');
  } finally {
    if (fixture?.pid && fixture.exitCode === null && fixture.signalCode === null) {
      const exited = once(fixture, 'exit');
      fixture.kill();
      await Promise.race([exited, delay(1200)]);
    }
  }
}
smoke().catch(error => { console.error(error.message); process.exitCode = 1; });
