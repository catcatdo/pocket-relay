import test from 'node:test';
import assert from 'node:assert/strict';
import native from '../desktop/kakao-windows.cjs';

test('Windows open-room identity distinguishes separate windows with identical titles', () => {
  const title = Buffer.from('모임').toString('base64');
  const first = native.parseRoomMetadata('22:33:44\t' + title);
  const next = native.parseRoomMetadata('22:33:45\t' + title);
  assert.equal(first.name, '모임');
  assert.equal(first.source, 'kakao-window');
  assert.notEqual(first.roomKey, next.roomKey);
  assert.deepEqual(first, native.parseRoomMetadata('22:33:44\t' + title + '\r\n'));
  assert.notEqual(first.roomKey, native.parseRoomMetadata('22:33:44\t' + Buffer.from('다른 방').toString('base64')).roomKey);
});
test('Windows helper output must contain a single bounded title', () => {
  for (const output of ['hello', '2:3:4\t!!!!', '2:3:4\t' + Buffer.from('다른\n방').toString('base64')]) {
    assert.throws(() => native.parseRoomMetadata(output));
  }
});
