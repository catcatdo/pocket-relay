import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, writeFile, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import mac from '../desktop/capture-mac.cjs';

async function directory(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'pocket-capture-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('waits for a single finished Mac text export, including a BOM and a multiline CSV cell', async t => {
  const dir = await directory(t);
  const csv = 'Date,User,Message\n2026-11-01 12:00:01,Fixture,"one\ntwo"';
  await writeFile(path.join(dir, 'room.csv'), Buffer.from('\uFEFF' + csv, 'utf16le'));
  assert.equal(await mac.readExport(dir, 1000, 0), csv);
});
test('rejects oversized, ambiguous and linked exports', async t => {
  const dir = await directory(t);
  const file = path.join(dir, 'room.txt');
  await writeFile(file, 'synthetic');
  await truncate(file, 10 * 1024 * 1024 + 1);
  await assert.rejects(mac.readExport(dir), /10 MiB/);
  await writeFile(path.join(dir, 'room2.csv'), 'synthetic');
  await assert.rejects(mac.readExport(dir), /한 개/);
  await rm(dir, { recursive: true });
  if (process.platform !== 'win32') {
    const links = await directory(t);
    await symlink(import.meta.filename, path.join(links, 'room.txt'));
    await assert.rejects(mac.readExport(links), /확인할 수 없습니다/);
  }
});
