import { test } from 'node:test';
import assert from 'node:assert/strict';
import {parseChat, decodeChatFile, findFollowUps, makeChatPrompt, answerChat} from '../src/chat.js';
import {planRequest} from '../src/actions.js';

test('normalizes a Korean PC export and keeps multiline messages intact', () => {
  const data = '\ufeff예시 님과 카카오톡 대화\r\n저장한 날짜 : 2026-12-05\r\n--------------- 2026년 12월 5일 토요일 ---------------\r\n[가람] [오전 12:10] 다음 회의 시간은요?\r\n[솔] [오후 12:04] 2시입니다.\r\n링크는 나중에 보낼게요.';
  const {messages} = parseChat(data);
  assert.deepEqual(messages, [
    {date:'2026-12-05',time:'00:10',speaker:'가람',text:'다음 회의 시간은요?'},
    {date:'2026-12-05',time:'12:04',speaker:'솔',text:'2시입니다.\n링크는 나중에 보낼게요.'}
  ]);
  assert.equal(findFollowUps(messages).length, 1);
});
test('mobile dates, system events, alternate historical date order and raw clipboard text', () => {
  const {messages} = parseChat(['2026. 12. 5. 오후 1:04, 누리 : 자료: 3장',
    '2026. 12. 5. 오후 1:05, 다온님이 들어왔습니다.', '오후 2:50, 2026년 12월 5일, 누리 : 보내 주세요'].join('\n'));
  assert.deepEqual(messages.map(m => [m.date,m.time,m.speaker]), [
    ['2026-12-05','13:04','누리'], ['2026-12-05','13:05',''], ['2026-12-05','14:50','누리']
  ]);
  assert.equal(messages[0].text, '자료: 3장');
  assert.deepEqual(parseChat('copy only\nmore').messages,[{date:'', time:'', speaker:'', text:'copy only\nmore'}]);
  assert.deepEqual(parseChat(' \n').messages,[]);
});
test('decodes Korean exports and rejects binary data', () => {
  assert.equal(decodeChatFile(Buffer.from('\ufeff대화','utf16le')), '대화');
  assert.equal(decodeChatFile(new Uint8Array([0xb0,0xa1])), '가');
  assert.throws(() => decodeChatFile(new Uint8Array([0,1,2])), /텍스트/);
});
test('only the supplied selection is sent to a fixed provider; key is not embedded in the URL', async t => {
  const selection = parseChat('[가람] [오전 9:10] 이 문장만').messages;
  const expected = makeChatPrompt({messages:selection,question:'요약'});
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls++;
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com');
    assert(!url.includes('synthetic-key'));
    assert.equal(opts.headers['x-goog-api-key'], 'synthetic-key');
    assert.equal(JSON.parse(opts.body).contents[0].parts[0].text, expected);
    return Response.json({candidates:[{content:{parts:[{text:'테스트 답변'}]}}]});
  });
  assert.equal(await answerChat({messages:selection,question:'요약',apiKey:'synthetic-key'}), '테스트 답변');
  await assert.rejects(answerChat({messages:selection,question:'a'.repeat(50000),apiKey:'k'}),/48,000/);
  assert.equal(calls,1);
});
test('exact tool name gives a draft offline',async () => {
  assert.deepEqual(await planRequest({text:'get_time',tools:[{name:'get_time'}]}),{kind:'mcp',name:'get_time',args:{}});
});

test('Mac CSV preserves quoted multiline text, duplicate rows, seconds and room attribution', () => {
  const lines = ['\ufeff"Date","User","Message"', '2026-12-05 21:30:04,"민,서","첫 줄, ""예""',
    '둘째 줄"', '2026. 12. 6. 오전 1:00,봄,같은 말', '2026. 12. 6. 오전 1:00,봄,같은 말'];
  const { messages } = parseChat(lines.join('\r\n'));
  assert.equal(messages.length, 3);
  assert.deepEqual(messages[0], {date:'2026-12-05', time:'21:30:04', speaker:'민,서', text:'첫 줄, "예"\r\n둘째 줄'});
  assert.deepEqual(messages[1], {date:'2026-12-06', time:'01:00', speaker:'봄', text:'같은 말'});
  assert.deepEqual(messages[2], messages[1]);
  assert.throws(() => parseChat('Date,User,Message\n2026-12-05 01:00,봄,"partial'), /CSV/);
  assert.match(makeChatPrompt({messages:[{room:'기획팀',...messages[0]}]}), /"room": "기획팀"/);
});
