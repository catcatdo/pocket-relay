import test from 'node:test';
import assert from 'node:assert/strict';
import {RoomLibrary} from '../src/rooms.js';
import {parseChat, makeChatPrompt} from '../src/chat.js';

function add(library, text, name, sourceId, kind = 'capture') {
  return library.add({text, name, sourceId, kind, partial:kind === 'capture'}, parseChat(text));
}

test('separate same-named rooms stay distinct and their combined messages retain provenance', () => {
  const library = new RoomLibrary();
  const a = add(library, '[봄] [오전 9:10] 가 방에서만', '친구들', 'window-a').room;
  const b = add(library, '[봄] [오전 9:10] 나 방에서만', '친구들', 'window-b').room;
  assert.equal(a.name, '친구들');
  assert.equal(b.name, '친구들 (2)');
  assert.deepEqual(library.rows('').map(r => r.room), ['친구들','친구들 (2)']);
  assert.deepEqual(library.rows(b.id).map(r => r.text), ['나 방에서만']);
  const preview = makeChatPrompt({messages:library.rows(b.id)});
  assert.ok(!preview.includes('가 방에서만'));
  library.rooms.delete(a.id);
  assert.equal(library.rows('').length, 1);
});

test('refreshing the same capture merges overlapping messages and preserves repeated messages in the same minute', () => {
  const library = new RoomLibrary();
  const one = '[봄] [오전 9:10] 고마워';
  const two = '[여름] [오전 9:20] 여기까지';
  assert.equal(add(library, [one, one].join('\n'), '친구들', 'window-a').added, 2);
  assert.equal(add(library, [one, one, two].join('\n'), '친구들', 'window-a').added, 1);
  assert.equal(add(library, [one, two].join('\n'), '친구들', 'window-a').added, 0);
  assert.equal(library.rooms.size, 1);
  assert.deepEqual(library.rows('').map(r=>r.text), ['고마워','고마워','여기까지']);
});

test('file headers name rooms, unnamed or manually pasted excerpts remain independent', () => {
  const library = new RoomLibrary();
  const text = '기획 님과 카카오톡 대화\n[가람] [오전 9:02] 안녕하세요';
  assert.equal(add(library, text, 'KakaoTalk.txt', 'file-a', 'file').room.name, '기획');
  const first = add(library, text, '내 메모', undefined, 'clipboard');
  const second = add(library, text, '내 메모', undefined, 'clipboard');
  assert.notEqual(first.room.id, second.room.id);
  assert.equal(first.room.name, '내 메모');
  assert.throws(() => add(library, ' ', '빈 방'), /메시지/);
  assert.equal(library.rooms.size, 3);
});
