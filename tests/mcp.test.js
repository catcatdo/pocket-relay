import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { connectMcp } from '../src/mcp.js';

async function endpoint(t, handler) {
  const server = createServer(handler).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return 'http://127.0.0.1:' + server.address().port + '/mcp';
}

test('practice session uses the local MCP protocol without the network', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected network access'); });
  const session = await connectMcp({ demo: true });
  assert.deepEqual(session.tools.map(tool => tool.name), ['get_time', 'add_minutes']);
  assert.equal(await session.call('add_minutes', { start: '2026-01-01T09:00:00+09:00', minutes: 35 }), '2026-01-01T00:35:00.000Z');
  assert.match(await session.call('get_time'), /Asia\/Seoul/);
  await assert.rejects(session.call('add_minutes', { minutes: 5 }), /입력값/);
  await assert.rejects(session.call('add_minutes', { start: 'abc', minutes: 5 }), /기준 시각/);
  await assert.rejects(session.call('absent'), /도구/);
  await session.close();
  await session.close();
  await assert.rejects(session.call('get_time'), /종료/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('reject unsafe URLs before opening a connection', async () => {
  for (const url of ['http://example.com/mcp', 'https://someone:secret@example.org', 'https://example.org/#fragment', 'ftp://localhost', './mcp']) {
    await assert.rejects(connectMcp({ url }));
  }
});

test('remote session initializes, lists all pages, validates results, and terminates', async t => {
  const requests = [];
  let invalidOutput = false;
  const token = 'test-opaque-bearer';
  const url = await endpoint(t, async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer ' + token);
    if (req.method === 'GET') return res.writeHead(405).end();
    if (req.method === 'DELETE') {
      requests.push('DELETE');
      return res.writeHead(200).end();
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const { id, method, params } = JSON.parse(body);
    requests.push(method);
    if (id === undefined) return res.writeHead(202).end();
    let result;
    if (method === 'initialize') {
      result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'Test', version: '1' } };
    } else if (method === 'tools/list') {
      const inputSchema = { type: 'object', properties: {} };
      result = params.cursor ? { tools: [{ name: 'second', inputSchema }] }
        : { tools: [{ name: 'first', inputSchema, outputSchema: { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean' } } } }], nextCursor: 'page-two' };
    } else if (method === 'tools/call') {
      result = { content: [{ type: 'text', text: 'Text ' + token }], structuredContent: invalidOutput ? {} : { ok: true } };
    } else return res.writeHead(500).end();
    res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'unit-test-session' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });
  const session = await connectMcp({ url, token });
  assert.equal(session.name, 'Test');
  assert.deepEqual(session.tools.map(tool => tool.name), ['first', 'second']);
  assert.equal(await session.call('first', {}), 'Text [redacted]\n\n{\n  "ok": true\n}');
  invalidOutput = true;
  await assert.rejects(session.call('first', {}), /결과 형식/);
  await session.close();
  assert.deepEqual(requests, ['initialize', 'notifications/initialized', 'tools/list', 'tools/list', 'tools/call', 'tools/call', 'DELETE']);
});

test('redirecting servers never receive credentials on a second origin', async t => {
  let forwarded = 0;
  const other = await endpoint(t, (_req, res) => { forwarded++; res.writeHead(401).end(); });
  const origin = await endpoint(t, (_req, res) => res.writeHead(307, { Location: other }).end());
  await assert.rejects(connectMcp({ url: origin, token: 'test-token' }));
  assert.equal(forwarded, 0);
});
