const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {captureWindowsRoom} = require('../desktop/kakao-windows.cjs');

async function main() {
  const [helperPath, mode] = process.argv.slice(2);
  let exported;
  const request = () => captureWindowsRoom({helperPath, async loadConversation(file) {
    exported = file;
    return {text: (await fs.readFile(file)).toString('utf16le').replace(/^\uFEFF/, '')};
  }});
  if (mode === 'room') {
    const result = await request();
    assert.equal(result.name, 'Fixture room - room');
    assert.match(result.roomKey, /^win:[0-9a-f]{64}$/);
    assert.equal(result.source, 'kakao-window');
    assert.equal(result.text, '[테스트] [오전 9:00] synthetic-export-fixture');
    assert.equal(await fs.stat(path.dirname(exported)).then(() => true, () => false), false);
  } else {
    await assert.rejects(request, /채팅방 창을 맨 앞에/);
    assert.equal(exported, undefined);
  }
}
main().catch(error => { console.error(error.stack, 'Helper stage', error.cause); process.exitCode = 1; });
