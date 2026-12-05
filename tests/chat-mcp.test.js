import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const command = fileURLToPath(new URL('../bin/chat-mcp.mjs', import.meta.url));
const run = promisify(execFile);

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'pocket-relay-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function connect(t, ...files) {
  const client = new Client({ name: 'fixture-client', version: '1.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [command, ...files], stderr: 'pipe' });
  await client.connect(transport);
  t.after(() => client.close());
  return client;
}

test('stdio client can read only its selected synthetic export, with dates and literal filtering', async t => {
  const dir = await temporary(t);
  const file = join(dir, 'selected.TXT');
  const other = join(dir, 'other.txt');
  await writeFile(other, 'PRIVATE SIBLING');
  const fixture = '2026년 1월 5일 월요일\n[민수] [오전 9:00] 회의 [준비]\n[민지] [오후 2:05] 회의 [준비] 점검\n2026년 1월 6일 화요일\n[민수] [오전 10:00] 다음 일정';
  await writeFile(file, Buffer.concat([Buffer.from([255, 254]), Buffer.from(fixture, 'utf16le')]));
  const client = await connect(t, file);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), ['chat_overview', 'search_messages', 'read_messages']);
  assert.ok(tools.every(tool => tool.annotations.readOnlyHint));
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const overview = (await call('chat_overview')).structuredContent;
  assert.deepEqual(overview, { messageCount: 3, participantCount: 2, firstDate: '2026-01-05', lastDate: '2026-01-06', format: '카카오톡 대화' });
  const first = (await call('read_messages', { date: '2026-01-05', limit: 1 })).structuredContent;
  assert.equal(first.nextOffset, 1);
  assert.equal(first.messages[0].text, '회의 [준비]');
  const second = (await call('read_messages', { date: '2026-01-05', limit: 1, offset: first.nextOffset })).structuredContent;
  assert.equal(second.messages[0].time, '14:05');
  assert.equal(second.nextOffset, null);
  const search = (await call('search_messages', { query: '[준비]', participant: '민지', date: '2026-01-05' })).structuredContent;
  assert.deepEqual(search.messages.map(m => m.speaker), ['민지']);
  assert.equal((await call('search_messages', { query: '.*' })).structuredContent.totalMatches, 0);
  assert.equal((await call('search_messages', { query: 'PRIVATE SIBLING' })).structuredContent.totalMatches, 0);
  for (const args of [{ file: other }, { limit: 51 }, { offset: -1 }, { date: '2026-33-77' }]) {
    assert.equal((await call('read_messages', args)).isError, true);
  }
});

test('truncation is explicit, search includes its match, and bounded pages resume without gaps', async t => {
  const dir = await temporary(t);
  const file = join(dir, 'large-messages.txt');
  const items = Array.from({ length: 13 }, (_, i) => '[민수] [오전 9:00] ' + '가'.repeat(1450) + 'needle' + i);
  await writeFile(file, '2026년 1월 5일 월요일\n' + items.join('\n'));
  const client = await connect(t, file);
  const query = async (name, args) => (await client.callTool({ name, arguments: args })).structuredContent;
  const search = await query('search_messages', { query: 'needle', limit: 50 });
  assert.equal(search.totalMatches, 13);
  assert.equal(search.nextOffset, 8);
  assert.ok(search.messages.every(m => m.text.includes('needle') && m.textTruncated && m.textStart > 0 && m.text.length <= 1000));
  assert.ok(search.messages.reduce((n, m) => n + m.text.length, 0) <= search.maxTextCharactersPerPage);
  const more = await query('search_messages', { query: 'needle', offset: search.nextOffset });
  assert.deepEqual([...search.messages, ...more.messages].map(m => m.index), Array.from({ length: 13 }, (_, i) => i));
  assert.equal(more.nextOffset, null);
});

test('CLI fails without a selected regular text file of allowed size', async t => {
  const dir = await temporary(t);
  const largeFile = join(dir, 'huge.txt');
  await writeFile(largeFile, '');
  await truncate(largeFile, 10 * 1024 * 1024 + 1);
  const directory = join(dir, 'folder.txt');
  await mkdir(directory);
  for (const args of [[], [join(dir, 'other.bin')], [largeFile], [directory]]) {
    await assert.rejects(run(process.execPath, [command, ...args]), err => err.code === 1 && err.stdout === '' && err.stderr.length > 0);
  }
});

test('multiple chosen rooms can be queried together or scoped by room ID, even with matching names', async t => {
  const base = await temporary(t);
  await mkdir(join(base, 'also'));
  const one = join(base, 'chat.csv'), two = join(base, 'also', 'chat.csv');
  await writeFile(one, 'Date,User,Message\n2026-12-06 10:14:00,Lee,Plan A');
  await writeFile(two, 'Date,User,Message\n2026-12-06 10:15:00,Lee,Plan B');
  const client = await connect(t, one, two, two);
  const query = async (name, args={}) => (await client.callTool({name, arguments: args})).structuredContent;
  assert.deepEqual((await query('chat_overview')).rooms.map(r=>r.id), [1,2]);
  assert.equal((await query('search_messages', {query:'Plan'})).totalMatches, 2);
  assert.deepEqual((await query('read_messages', {roomId:2})).messages.map(m=>[m.roomId,m.room,m.text]), [[2,'chat.csv','Plan B']]);
});
