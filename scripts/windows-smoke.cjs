// Run against the executable extracted from the actual release archive.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const net = require('node:net');
const { setTimeout: pause } = require('node:timers/promises');

async function freePort() {
  const server = net.createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function findWindow(port, child) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    assert.equal(child.exitCode, null, 'Packaged application exited before its workspace opened');
    try {
      const response = await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(1000) });
      const pages = await response.json();
      const page = pages.find(item => item.type === 'page' && item.url === 'pocket://app/');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* The app's local debug endpoint becomes available during startup. */ }
    await pause(200);
  }
  throw new Error('The packaged workspace did not open.');
}

async function main() {
  const executable = process.argv[2];
  if (!executable) throw new Error('Pass the extracted Pocket Relay executable path.');
  const folder = await mkdtemp(join(tmpdir(), 'pocket-relay-smoke-'));
  const marker = 'windows-packaged-import-fixture';
  let child, socket, exit;
  try {
    const fixture = join(folder, 'synthetic-chat.txt');
    await writeFile(fixture, '2026년 1월 5일 월요일\n[가람] [오전 9:00] ' + marker + '\n[나래] [오전 9:01] 확인했어요.');
    const port = await freePort();
    child = spawn(resolve(executable), [
      '--user-data-dir=' + join(folder, 'profile'), '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=' + port, '--disable-gpu', fixture,
    ], { stdio: ['ignore', 'ignore', 'inherit'] });
    await once(child, 'spawn');
    exit = once(child, 'exit');
    socket = new WebSocket(await findWindow(port, child));
    await once(socket, 'open', { signal: AbortSignal.timeout(5000) });
    const evaluate = `(async () => {
      for (let i = 0; i < 100; i++) {
        const conversation = document.getElementById('conversation');
        const rows = document.querySelectorAll('#messages .msg');
        if (conversation && !conversation.hidden && rows.length === 2 &&
            rows[0].textContent.includes(${JSON.stringify(marker)}) &&
            document.getElementById('source-meta').textContent.includes('synthetic-chat.txt')) {
          return typeof window.pocketRelay?.onImport === 'function';
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return false;
    })()`;
    const readResponse = new Promise((resolve, reject) => {
      socket.addEventListener('message', event => {
        const reply = JSON.parse(event.data);
        if (reply.id === 1) resolve(reply);
      });
      socket.addEventListener('close', () => reject(new Error('Renderer closed before checking the timeline.')), { once: true });
    });
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
      expression: evaluate, awaitPromise: true, returnByValue: true,
    } }));
    const reply = await Promise.race([readResponse, pause(15000, null, { ref: false })]);
    assert.equal(reply?.result?.result?.value, true, 'Packaged app must display both imported messages and its desktop bridge.');
    socket.send(JSON.stringify({ id: 2, method: 'Page.close' }));
    const ended = await Promise.race([exit, pause(10000, null, { ref: false })]);
    assert.equal(ended?.[0], 0, 'The Windows application must exit when its last window closes.');
    console.log('Packaged workspace opened, displayed the synthetic conversation, and quit.');
  } finally {
    if (socket?.readyState === WebSocket.OPEN) socket.close();
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      child.kill();
      if (exit) await Promise.race([exit, pause(5000, null, { ref: false })]);
    }
    await rm(folder, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
