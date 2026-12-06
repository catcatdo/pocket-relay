import './styles.css';
import {parseChat, decodeChatFile, makeChatPrompt, findFollowUps, answerChat} from './chat.js';
import {RoomLibrary} from './rooms.js';
import {planRequest} from './actions.js';
import {connectMcp} from './mcp.js';

const $ = id => document.getElementById(id);
const icons = {
  chat:'M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8l-5 4v-4H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M8 10h8 M8 13h5',
  plug:'m7 6 3 3m3-7 3 3m-2 1 4 4-5 5a4 4 0 0 1-6-6l5-5m-5 11-4 5',
  settings:'m9 4 1-2h4l1 2 2 1 2-.3 2 3-1.3 2 .3 2-.3 2 1.3 2-2 3-2-.3-2 1-1 2h-4l-1-2-2-1-2 .3-2-3 1.3-2-.3-2 .3-2L3 8l2-3 2 .3z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  monitor:'M3 4h18v13H3z M8 21h8 M12 17v4',code:'m8 7-5 5 5 5m8-10 5 5-5 5m-3-14-2 18',
  external:'M14 4h6v6m0-6-9 9m-1-7H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4',
  grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',plus:'M12 5v14 M5 12h14',
  inbox:'m3 13 4-8h10l4 8v6H3z M3 13h6l1 3h4l1-3h6',file:'M6 3h8l4 4v14H6z M14 3v5h4 M9 13h6 M9 16h5',
  folder:'M3 7V5h7l2 3h9v11H3z',clipboard:'M8 5H5v16h14V5h-3 M9 3h6v4H9z M9 12h6 M9 15h5',
  play:'m8 5 12 7-12 7z',search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  checklist:'m3 7 2 2 3-5m2 3h10M3 16l2 2 3-5m2 3h10',spark:'m12 2 2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z M20 16v5m-2.5-2.5h5',
  chevron:'m9 5 7 7-7 7',shield:'M12 2 3.5 6v6c0 4.5 4.5 8.3 8.5 10 4-1.7 8.5-5.5 8.5-10V6z m-4 10 3 3 5-6',
  book:'M3 4h5c2 0 3.5 1 4 2 1-1 2-2 4-2h5v15h-5c-2 0-3 1-4 2-1-1-2-2-4-2H3z M12 6v15',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 6v6l4 2',close:'m6 6 12 12M18 6 6 18'
};
for (const slot of document.querySelectorAll('[data-icon]')) {
  const path = icons[slot.dataset.icon];
  if (!path) continue;
  slot.setAttribute('aria-hidden','true');
  slot.innerHTML = '<svg viewBox="0 0 24 24" focusable="false"><path d="'+path+'"/></svg>';
}
function el(tag,text,cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function feedback(id,text='',error=false) {
  $(id).textContent = text;
  $(id).classList.toggle('error',error);
}
function openDialog(id) { if (!$(id).open) $(id).showModal(); }
function closeDialog(id) { if ($(id).open) $(id).close(); }
function showPage(tools=false) {
  $('chat-page').hidden = tools;
  $('tools-page').hidden = !tools;
  $('breadcrumb').textContent = tools ? '연결 도구' : '대화 작업실';
  for (const [id,current] of [['nav-chat',!tools],['nav-mcp',tools]]) {
    $(id).classList.toggle('active',current);
    if (current) $(id).setAttribute('aria-current','page'); else $(id).removeAttribute('aria-current');
  }
}
$('nav-chat').onclick = () => showPage(false);
$('nav-mcp').onclick = () => showPage(true);
for (const button of document.querySelectorAll('[data-close]')) button.onclick = () => closeDialog(button.dataset.close);
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click', e => {
    if (e.target === dialog) {
      const rect = dialog.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) dialog.close();
    }
  });
}

const sample = [
  '기획 회의 님과 카카오톡 대화','--------------- 2026년 11월 30일 월요일 ---------------',
  '[민서] [오전 9:10] 이번 주 시연 준비 일정을 정해 볼까요?',
  '[지우] [오전 9:12] 목요일 오후까지 소개 자료 초안을 공유할게요.',
  '[민서] [오전 9:18] 데모 화면에 들어갈 예시를 세 가지 부탁해요.',
  '[도윤] [오후 2:03] 화면 캡처는 제가 준비하겠습니다.',
  '--------------- 2026년 12월 1일 화요일 ---------------',
  '[지우] [오전 10:35] 다음 회의는 금요일 오후 2시가 어떨까요?',
  '[민서] [오전 10:39] 좋아요. 그 전에 초안을 검토해 주세요.'
].join('\n');
const library = new RoomLibrary();
let messages = [], filtered = [], selected = new Set(), page = 0;
let chatVersion = 0, apiKey = '', connection = null, currentTool = null;
let connectBusy = false, toolVersion = 0, questionMode = 'ai', questionScope = [];
let toolScope = [], readers = [], rawArgs = null, reviewed = null, resultText = '';
const PAGE_SIZE = 40;
function scope() {
  const ids = selected.size ? filtered.filter(id => selected.has(id)) : filtered;
  return ids.map(id => messages[id]);
}
function whichScope() { return selected.size ? '선택한 메시지' : '필터 결과'; }
function clearRenderedOutput() {
  $('chat-output').hidden = true;
  $('output-content').replaceChildren();
  resultText = ''; feedback('copy-status');
}
function clearToolDraft() {
  toolScope = []; currentTool = null; readers = []; rawArgs = null;
  $('tool-editor').hidden = true; $('tool-fields').replaceChildren();
  $('tool-output').hidden = true; $('tool-result').textContent = '';
}
function invalidateScope() {
  selected = new Set(); page = 0; chatVersion++;
  questionScope = []; reviewed = null; $('question').value = ''; $('review-data').textContent = '';
  closeDialog('review-dialog'); closeDialog('ask-dialog');
  clearRenderedOutput(); clearToolDraft();
}
function showRooms(roomId, preserveFilters = false) {
  invalidateScope();
  const rooms = [...library.rooms.values()];
  const picker = $('room-filter');
  picker.replaceChildren(new Option('모든 방 함께 보기 (' + rooms.length + ')', ''));
  for (const room of rooms) picker.append(new Option(room.name, room.id));
  picker.value = roomId;
  const room = library.rooms.get(roomId);
  messages = library.rows(roomId);
  const speaker = preserveFilters ? $('speaker-filter').value : '';
  if (!preserveFilters) $('text-filter').value = $('from-date').value = $('to-date').value = '';
  const people = [...new Set(messages.map(m => m.speaker).filter(Boolean))].sort((a,b) => a.localeCompare(b,'ko'));
  $('speaker-filter').replaceChildren(new Option('참여자 전체',''));
  for (const name of people) $('speaker-filter').append(new Option(name, name));
  if (people.includes(speaker)) $('speaker-filter').value = speaker;
  const total = '메시지 ' + messages.length.toLocaleString() + '개';
  $('source-meta').textContent = room ? [room.name, room.partial ? '부분 가져오기' : room.format, total, people.length ? '참여자 '+people.length+'명' : ''].filter(Boolean).join(' · ')
    : '채팅방 ' + rooms.length + '개 · ' + total;
  $('clear-chat').textContent = room ? '이 방 닫기' : '모든 방 닫기';
  $('welcome').hidden = rooms.length > 0;
  $('conversation').hidden = !rooms.length;
  updateFilters();
}
$('room-filter').onchange = e => showRooms(e.target.value);
function addImport(payload) {
  return library.add(payload, parseChat(payload.text));
}
function finishImport(roomId, status, preserveFilters = false) {
  closeDialog('import-dialog');
  $('paste-input').value = $('paste-name').value = '';
  showPage(false); showRooms(roomId, preserveFilters);
  feedback('chat-status', status);
  $('conversation-title').focus();
}
function takeImport(payload) {
  const active = $('room-filter').value;
  if (payload.background && ![...library.rooms.values()].some(room => room.sourceId === payload.sourceId)) return;
  const {room, added, isNew} = addImport(payload);
  const status = isNew ? '‘' + room.name + '’ 방을 추가했습니다.' : (added ? '‘' + room.name + '’에 메시지 ' + added + '개를 추가했습니다.' : '‘' + room.name + '’에는 새로 가져올 메시지가 없습니다.');
  if (payload.background) {
    if (added && (!active || active === room.id)) {
      showRooms(active, true);
      feedback('chat-status', status);
    }
    return;
  }
  if (!isNew && !added && active === room.id) {
    feedback('chat-status', status);
    return;
  }
  finishImport(room.id, status, !isNew && $('room-filter').value === room.id);
}
function openImport(message='') { feedback('import-status',message); openDialog('import-dialog'); }
$('open-import').onclick = () => openImport();
$('open-paste').onclick = () => {openImport(); $('paste-input').focus();};
$('load-sample').onclick = () => takeImport({text:sample,name:'샘플 기획 회의',sourceId:'sample',kind:'sample'});
$('pick-file').onclick = $('pick-another').onclick = () => $('file-input').click();
async function importFiles(files) {
  if (!files.length) return;
  const results = [], errors = [];
  for (const file of files) {
    try {
      if (!/\.(txt|csv)$/i.test(file.name)) throw new Error('TXT 또는 CSV 파일을 선택해 주세요.');
      if (file.size > 10*1024*1024) throw new Error('파일당 10MB 이하로 선택해 주세요.');
      const bytes = await file.arrayBuffer();
      // Browsers do not expose a file's path. Only auto-match exact reimports of
      // the same named contents; separate files often have generic export names.
      let sourceId;
      if (globalThis.crypto?.subtle) {
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        sourceId = 'browser-file:' + file.name + ':' + Array.from(digest, b => b.toString(16).padStart(2,'0')).join('');
      }
      results.push(addImport({text:decodeChatFile(bytes), name:file.name, sourceId, kind:'file'}));
    } catch (err) { errors.push(file.name+' · '+err.message); }
  }
  $('file-input').value = '';
  if (results.length) {
    const last = results[results.length-1];
    const total = results.reduce((sum,{added}) => sum+added, 0);
    finishImport(results.length > 1 ? '' : last.room.id, '파일 ' + results.length + '개에서 새 메시지 ' + total.toLocaleString() + '개를 가져왔습니다.');
  }
  if (errors.length) {
    openImport();
    feedback('import-status', errors.join(' / '), true);
  }
}
$('file-input').onchange = e => importFiles([...e.target.files]);
for (const zone of [$('drop-zone'),$('conversation')]) {
  zone.ondragover = e => {e.preventDefault(); zone.classList.add('dragging');};
  zone.ondragleave = () => zone.classList.remove('dragging');
  zone.ondrop = e => {e.preventDefault(); zone.classList.remove('dragging'); importFiles([...e.dataTransfer.files]);};
}
$('paste-form').onsubmit = e => {
  e.preventDefault();
  try { takeImport({text:$('paste-input').value, name:$('paste-name').value.trim() || '붙여넣은 대화', kind:'clipboard'}); }
  catch (err) { feedback('import-status',err.message,true); }
};
$('read-clipboard').onclick = async () => {
  try {
    if (!navigator.clipboard?.readText) throw new Error();
    const text = await navigator.clipboard.readText();
    if (!text) { feedback('import-status','클립보드에 텍스트가 없습니다.',true); return; }
    $('paste-input').value = text; feedback('import-status','원문을 확인한 뒤 대화 열기를 눌러 주세요.');
  } catch { feedback('import-status','클립보드를 읽을 수 없습니다. 입력란에 직접 붙여넣어 주세요.',true); $('paste-input').focus(); }
};
$('clear-chat').onclick = () => {
  const roomId = $('room-filter').value;
  if (roomId) library.rooms.delete(roomId);
  else {
    if (!window.confirm('이 창에서 가져온 모든 방과 분석 결과를 비울까요?')) return;
    library.rooms.clear();
  }
  const remaining = [...library.rooms.keys()];
  showRooms(remaining.length === 1 ? remaining[0] : '');
  feedback('chat-status', roomId ? '이 방을 닫았습니다.' : '모든 채팅방을 비웠습니다.');
  (remaining.length ? $('room-filter') : $('pick-file')).focus();
};
function updateFilters() {
  const text = $('text-filter').value.trim().toLocaleLowerCase(), speaker = $('speaker-filter').value;
  const from = $('from-date').value, to = $('to-date').value;
  filtered = [];
  for (const [i,m] of messages.entries()) {
    if ((!speaker || m.speaker === speaker) && (!from || m.date && m.date >= from)
      && (!to || m.date && m.date <= to) && (!text || m.text.toLocaleLowerCase().includes(text))) filtered.push(i);
  }
  page = 0;
  if (selected.size) {const allowed = new Set(filtered); selected = new Set([...selected].filter(i => allowed.has(i)));}
  feedback('chat-status', from && to && from > to ? '종료일을 시작일 이후로 지정해 주세요.' : '',Boolean(from && to && from > to));
  renderMessages();
}
for (const id of ['text-filter','speaker-filter','from-date','to-date']) $(id).addEventListener('input',updateFilters);
function updateSelection() {
  $('selection-info').textContent = '결과 '+filtered.length.toLocaleString()+'개 · 선택 '+selected.size.toLocaleString()+'개';
  const box = $('select-all'); box.checked = Boolean(filtered.length && selected.size === filtered.length);
  box.indeterminate = selected.size > 0 && selected.size < filtered.length; box.disabled = filtered.length === 0;
  $('hermes-share').disabled = filtered.length === 0 || (!selected.size && !$('room-filter').value);
}
function renderMessages() {
  const wrap = $('messages'), items = document.createDocumentFragment();
  const pages = Math.ceil(filtered.length/PAGE_SIZE);
  let date;
  for (const id of filtered.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE)) {
    const m = messages[id];
    if (date !== m.date) {date = m.date; items.append(el('h3',date || '날짜 미상','msg-date'));}
    const row = el('label',null,'msg'), box = el('input');
    box.type = 'checkbox'; box.checked = selected.has(id); box.setAttribute('aria-label',m.speaker+' '+m.time+' 메시지 선택');
    box.onchange = () => { if(box.checked) selected.add(id); else selected.delete(id); updateSelection(); };
    const body = el('span');
    if (!$('room-filter').value) body.append(el('small',m.room,'message-room'));
    body.append(el('b',m.speaker || '원문'),el('time',m.time),el('p',m.text));
    row.append(box,body); items.append(row);
  }
  if (!filtered.length) items.append(el('p','조건에 맞는 대화가 없습니다. 검색어나 필터를 변경해 주세요.','field-help'));
  wrap.replaceChildren(items); wrap.scrollTop=0; updateSelection();
  $('page-info').textContent = pages ? (page+1)+' / '+pages : '0 / 0';
  $('prev-page').disabled = page<=0; $('next-page').disabled = page+1>=pages;
}
$('prev-page').onclick = () => {page--; renderMessages();}; $('next-page').onclick = () => {page++; renderMessages();};
$('select-all').onchange = () => {selected = $('select-all').checked ? new Set(filtered) : new Set(); renderMessages();};
function getScope() {
  if (!messages.length) {openImport('먼저 대화를 불러오세요. 샘플은 작업실의 ‘샘플로 체험’에서 열 수 있습니다.'); return null;}
  const rows = scope();
  if(!rows.length) { feedback('chat-status','분석할 메시지가 없습니다. 필터를 조정해 주세요.',true); $('text-filter').focus(); return null;}
  return rows;
}
function showOutput(title,content,text) {
  $('output-content').replaceChildren(content); resultText = text; $('output-title').textContent = title;
  $('chat-output').hidden = false; feedback('copy-status'); $('output-title').focus();
}
$('followups').onclick = () => {
  const rows = getScope(); if (!rows) return;
  const found = findFollowUps(rows), list = el('ul',null,'output-list');
  for (const m of found.slice(0,100)) {const li = el('li');li.append(el('b',[m.room,m.speaker || '원문',m.date,m.time].filter(Boolean).join(' · ')),document.createTextNode(m.text));list.append(li);}
  if (!found.length) list.append(el('li','선택한 범위에서 할 일·질문 표현을 찾지 못했습니다.'));
  else if (found.length>100) list.append(el('li','화면에는 처음 100개를 표시합니다. 복사하면 전체 결과를 가져갈 수 있습니다.'));
  const summary = found.map(m=>[m.room,m.date,m.time,m.speaker,m.text].join(' ')).join('\n');
  showOutput('할 일과 질문 · '+found.length+'개',list,summary || '해당 표현을 찾지 못했습니다.');
};
async function copy(text) {
  if (!navigator.clipboard?.writeText) throw new Error('복사를 사용할 수 없습니다. 내용을 선택해 직접 복사하세요.');
  await navigator.clipboard.writeText(text);
}
$('copy-output').onclick = async () => {
  try { await copy(resultText); feedback('copy-status','복사했습니다.'); }
  catch(err){feedback('copy-status',err.message,true);}
};
$('nav-settings').onclick = () => {feedback('key-status',apiKey ? '이 탭에 개인 키가 설정되어 있습니다.' : '');openDialog('settings-dialog');};
$('ai-settings-form').onsubmit = e => {
  e.preventDefault(); apiKey = $('api-key').value.trim(); $('api-key').value='';
  $('clear-key').hidden = !apiKey; feedback('key-status',apiKey ? '이 탭에서 사용할 키를 설정했습니다.' : '키를 입력해 주세요.',!apiKey);
};
$('clear-key').onclick = () => {apiKey='';$('api-key').value='';$('clear-key').hidden=true;feedback('key-status','키를 지웠습니다.');};
function beginQuestion(mode) {
  const rows = getScope(); if (!rows) return;
  questionMode = mode; questionScope = rows;
  $('ask-title').textContent = mode==='copy' ? 'AI에 붙여넣을 대화 복사' : 'AI에게 물어보기';
  $('question').required = mode!=='copy'; $('question').placeholder = mode==='copy' ? '선택 사항 · 비워 두면 핵심 내용과 일정을 정리합니다.' : '다음 회의 전에 무엇을 준비해야 해?';
  $('question-next').textContent = mode==='copy' ? '복사 내용 확인' : '전송 내용 확인';
  $('ask-scope').textContent = whichScope()+' '+rows.length+'개 · '+new Set(rows.map(m=>m.room)).size+'개 방 · '+(mode==='copy' ? '복사한 뒤 사용 중인 AI에 붙여넣으세요.' : '다음 화면에서 Google에 보낼 원문을 확인하세요.');
  feedback('ask-status'); openDialog('ask-dialog');
}
$('copy-prompt').onclick = () => beginQuestion('copy'); $('ask-ai').onclick = () => beginQuestion('ai');
$('question-form').onsubmit = e => {
  e.preventDefault();
  const question = $('question').value.trim(), rows = questionScope, version = chatVersion;
  const prompt = makeChatPrompt({messages:rows,question});
  const copying = questionMode==='copy';
  if (!copying && !apiKey) {feedback('ask-status','개인 Gemini 키가 필요합니다. AI 설정에서 키를 추가한 뒤 다시 눌러 주세요.',true);openDialog('settings-dialog');return;}
  if (!copying && prompt.length>48000) {feedback('ask-status','48,000자 이하로 메시지를 줄인 후 다시 시도하세요.',true);return;}
  closeDialog('ask-dialog');
  review(copying ? '복사할 내용' : 'Google에 보낼 내용', copying ? '아래 내용을 복사한 뒤 사용 중인 AI에 붙여넣으세요.' : '질문, 방 이름, 발신자, 날짜와 선택한 메시지 원문이 Gemini에 전송됩니다.',
    prompt,copying ? '대화 복사' : 'Google에 전송', async () => {
      if(copying){await copy(prompt);feedback('chat-status','복사했습니다. 사용 중인 AI에 붙여넣으세요.');return;}
      const answer=await answerChat({messages:rows,question,apiKey});
      if(version===chatVersion)showOutput('AI 응답',el('div',answer,'result-body'),answer);
    });
};
function review(title,intro,body,action,run) {
  reviewed=run; $('review-title').textContent=title; $('review-intro').textContent=intro; $('review-data').textContent=body; $('run-now').textContent=action;
  $('run-now').disabled=false; feedback('run-status'); openDialog('review-dialog');
}
$('review-dialog').addEventListener('close',() => {reviewed=null; $('review-data').textContent='';});
$('run-now').onclick=async () => {
  const run=reviewed;if(!run)return; $('run-now').disabled=true; feedback('run-status','처리 중…');
  try {await run(); if(reviewed===run)closeDialog('review-dialog');}
  catch(err){if(reviewed===run){feedback('run-status',err.message || '실행하지 못했습니다.',true);$('run-now').disabled=false;}}
};
function renderTools() {
  const tools = connection?.tools || [], list = $('tools-list');
  $('connection-state').textContent = connection ? connection.name+' · 도구 '+tools.length+'개' : '연결된 서버 없음';
  $('disconnect').hidden = !connection; $('tool-count').hidden = !tools.length; $('tool-count').textContent = String(tools.length);
  list.replaceChildren();
  if (!tools.length) list.append(el('p',connection ? '이 서버가 제공하는 도구가 없습니다.' : '서버를 연결하면 도구가 표시됩니다.','muted'));
  for (const tool of tools) {
    const button = el('button',null,'tool-choice');button.type='button';
    button.append(el('strong',tool.name)); if(tool.description)button.append(el('small',tool.description));
    button.onclick=()=>openTool(tool); list.append(button);
  }
  if(!tools.length)return;
  const form=el('form',null,'split'),label=el('label','사용할 도구 찾기'),command=el('input'),submit=el('button','도구 초안 만들기','secondary'),note=el('p',null,'field-help'),status=el('p',null,'feedback');
  command.id='tool-plan-request';label.htmlFor=command.id;command.placeholder='도구 이름 또는 요청 입력';command.required=true;status.setAttribute('role','status');submit.type='submit';
  note.textContent='도구 이름은 키 없이 찾을 수 있습니다. 자연어 요청은 개인 Gemini 키로 해석합니다.';
  form.append(label,command,note,submit,status);list.append(form);
  form.onsubmit=async e=>{
    e.preventDefault(); const text=command.value.trim(),active=connection;
    const run=async()=>{
      const draft=await planRequest({text,tools,apiKey});
      if(connection!==active)return;
      if(draft.kind==='mcp'){const tool=tools.find(t=>t.name===draft.name); if(tool)openTool(tool,draft.args); status.textContent='입력값을 검토해 주세요.';}
      else status.textContent=draft.text;
    };
    if(!apiKey || tools.some(t=>t.name.toLowerCase()===text.toLowerCase())) {
      try{await run();}catch(err){status.textContent=err.message;}return;
    }
    review('도구 요청 해석','요청과 아래 도구의 이름·설명·입력 형식을 Google에 보내 초안을 만듭니다.',
      JSON.stringify({요청:text,도구:tools.map(({name,description,inputSchema})=>({name,description,inputSchema}))},null,2),'Google에 전송',run);
  };
}
let connectionLabel='';
async function attach(demo) {
  if(connectBusy)return;
  connectBusy=true; $('connect-submit').disabled=$('demo-connect').disabled=$('disconnect').disabled=true;
  feedback('connect-status','서버에 연결하는 중…');
  try {
    const endpoint=$('server-url').value.trim();
    const next=await connectMcp({url:endpoint,token:demo?'':$('server-token').value.trim(),demo});
    const prev=connection;
    connection=next; connectionLabel=demo?'이 기기의 체험 서버':new URL(endpoint).origin;toolVersion++;
    currentTool=null; $('tool-editor').hidden=true;$('tool-fields').replaceChildren();$('tool-output').hidden=true;$('tool-result').textContent='';
    $('server-token').value=''; renderTools();
    feedback('connect-status','연결했습니다. 목록에서 사용할 도구를 선택하세요.');
    if(prev)await prev.close().catch(()=>{});
  } catch(err){feedback('connect-status',err.message || '서버에 연결하지 못했습니다.',true);}
  finally { connectBusy=false; $('connect-submit').disabled=$('demo-connect').disabled=$('disconnect').disabled=false; }
}
$('connect-form').onsubmit=e=>{e.preventDefault();attach(false);};
$('demo-connect').onclick=()=>attach(true);
$('disconnect').onclick=async()=>{
  const previous=connection; connection=null; connectionLabel='';toolVersion++; clearToolDraft();renderTools();$('server-token').value='';
  feedback('connect-status','연결을 해제했습니다.');await previous?.close().catch(()=>{});
};
$('send-tools').onclick=()=>{
  const rows=getScope();if(!rows)return;
  toolScope=rows;currentTool=null;$('tool-editor').hidden=true;$('tool-fields').replaceChildren();
  showPage(true);feedback('connect-status',rows.length+'개 메시지를 골랐습니다. 서버와 도구를 선택한 뒤 원하는 입력란에 대화를 넣으세요.');
  (connection?$('tools-list').querySelector('button'):$('server-url'))?.focus();
};
function scopeText() {
  return toolScope.map(({room,date,time,speaker,text})=>'['+[room,date,time].filter(Boolean).join(' ')+'] '+speaker+': '+text).join('\n');
}
function parseJSON(value,what) {
  try {return JSON.parse(value);}
  catch {throw new Error(what+'에 올바른 JSON을 입력해 주세요.');}
}
function makeField(name,schema,required,initial) {
  const wrap=el('div',null,'input-group'),label=el('label'),index=readers.length;
  const id='tool-input-'+index;
  label.htmlFor=id;label.textContent=name;
  if(required)label.append(el('small',' 필수'));
  let field,read,isString=false;
  const value=initial ?? schema.default;
  if(Array.isArray(schema.enum)) {
    field=el('select');field.append(new Option('값 선택',''));
    schema.enum.forEach((item,i)=>{field.append(new Option(typeof item==='string'?item:JSON.stringify(item),String(i)));});
    const choice=schema.enum.findIndex(v=>JSON.stringify(v)===JSON.stringify(value));field.value=choice<0?'':String(choice);
    read=()=>field.value===''?undefined:schema.enum[Number(field.value)];
  } else if(schema.type==='boolean') {
    field=el('select');field.append(new Option('값 선택',''),new Option('예 (true)','true'),new Option('아니요 (false)','false'));
    if(typeof value==='boolean')field.value=String(value);
    read=()=>field.value===''?undefined:field.value==='true';
  } else if(schema.type==='integer'||schema.type==='number'){
    field=el('input');field.type='number';field.step=schema.type==='integer'?'1':'any';
    if(typeof schema.minimum==='number')field.min=String(schema.minimum);if(typeof schema.maximum==='number')field.max=String(schema.maximum);
    field.value=value==null?'':String(value);read=()=>field.value===''?undefined:Number(field.value);
  } else if(schema.type==='object'||schema.type==='array'||Array.isArray(schema.type)||schema.oneOf||schema.anyOf||schema.allOf||!schema.type){
    field=el('textarea');field.rows=3;field.placeholder=schema.type==='array'?'[]':'JSON';
    if(value!==undefined)field.value=JSON.stringify(value,null,2);
    read=()=>{if(!field.value.trim())return undefined;const result=parseJSON(field.value,name);
      if(schema.type==='object'&&(result===null||Array.isArray(result)||typeof result!=='object'))throw new Error(name+'에 JSON 객체를 입력해 주세요.');
      if(schema.type==='array'&&!Array.isArray(result))throw new Error(name+'에 JSON 배열을 입력해 주세요.');
      return result;};
  } else {
    isString=true;field=el('textarea');field.rows=2;field.value=value==null?'':String(value);
    if(schema.maxLength!=null)field.maxLength=schema.maxLength;
    if(schema.minLength!=null)field.minLength=schema.minLength;
    read=()=>field.value===''?undefined:field.value;
  }
  field.id=id;field.required=required;wrap.append(label,field);
  if(schema.description)wrap.append(el('p',schema.description,'field-help'));
  if(isString&&toolScope.length) {
    const button=el('button','선택한 대화 '+toolScope.length+'개 넣기','text-button');button.type='button';
    button.onclick=()=>{field.value=scopeText();field.focus();};wrap.append(button);
  }
  $('tool-fields').append(wrap);readers.push({name,read,required,field});
}
function openTool(tool,preset={}) {
  currentTool=tool;readers=[];rawArgs=null; $('tool-fields').replaceChildren();
  $('tool-editor').hidden=false;$('tool-name').textContent=tool.name;$('tool-desc').textContent=tool.description || '';
  $('tool-scope').textContent=toolScope.length?'선택한 대화 '+toolScope.length+'개 · 필요한 입력란에 직접 넣어 주세요.':'';
  feedback('tool-error'); const schema=tool.inputSchema||{};
  for(const [name,property] of Object.entries(schema.properties||{}))makeField(name,property||{},(schema.required||[]).includes(name),Object.hasOwn(preset,name)?preset[name]:undefined);
  const details=el('details'),summary=el('summary','JSON으로 직접 입력'),input=el('textarea');
  input.rows=5;input.id='tool-raw';input.setAttribute('aria-label','전체 입력 JSON');input.placeholder='{}';
  const help=el('p','이 입력란에 JSON 객체를 작성하면 위 항목 대신 그대로 사용합니다.','field-help');
  details.append(summary,help,input);$('tool-fields').append(details);
  if(Object.keys(preset).some(n=>!Object.hasOwn(schema.properties||{},n))){input.value=JSON.stringify(preset,null,2);details.open=true;}
  rawArgs=input;
  const disableFields=()=>readers.forEach(({field})=>{field.disabled=Boolean(input.value.trim());});
  input.oninput=disableFields;disableFields();
  if(!readers.length&&!input.value) $('tool-fields').prepend(el('p','추가 입력 없이 실행하거나 JSON으로 직접 입력할 수 있습니다.','field-help'));
  $('tool-name').focus();
}
$('tool-form').onsubmit=e=>{
  e.preventDefault();if(!currentTool||!connection)return;
  try{
    let args=Object.create(null);
    if(rawArgs?.value.trim()){
      args=parseJSON(rawArgs.value,'입력란');if(!args||Array.isArray(args)||typeof args!=='object')throw new Error('입력은 JSON 객체 형태여야 합니다.');
    }else for(const {name,read,required} of readers){const value=read();if(value!==undefined)args[name]=value;else if(required)throw new Error(name+' 값을 입력해 주세요.');}
    feedback('tool-error');
    const tool=currentTool,server=connection,revision=toolVersion,chatRevision=chatVersion;
    review('도구 실행 전 확인',connectionLabel+' · '+tool.name+'에 전달할 입력입니다.',JSON.stringify(args,null,2),'도구 실행',async()=>{
      if(revision!==toolVersion || server!==connection)throw new Error('도구 연결이 변경됐습니다. 다시 확인해 주세요.');
      const value=await server.call(tool.name,args);
      if(revision!==toolVersion||chatRevision!==chatVersion)return;
      $('tool-output').hidden=false;$('tool-result').textContent=value;$('tool-result-title').focus();
    });
  }catch(err){feedback('tool-error',err.message,true);}
};
const desktop=window.pocketRelay ?? window.pocketDesktop;
if(typeof desktop?.onImport==='function'){
  desktop.onImport(payload => {
    try { takeImport(payload); }
    catch(err) { openImport(); feedback('import-status',err.message,true); }
  });
}

const capturePlatform = desktop?.capturePlatform;
if (capturePlatform === 'darwin' && typeof desktop?.getHermesShare === 'function') {
  $('hermes-panel').hidden = false;
  $('privacy-copy').textContent = '가져온 대화는 현재 창에서 처리합니다. Hermes에 공유하면 고른 메시지가 이 Mac에 저장됩니다. Hermes에 연결한 AI는 질문에 따라 이 내용을 받을 수 있습니다.';

  function showShareState(state, message) {
    if (typeof state?.shared !== 'boolean') throw new Error(state?.error || '공유 상태를 확인하지 못했습니다.');
    $('hermes-revoke').disabled = !state.shared;
    feedback('hermes-status', message || (state.shared ? 'Hermes가 이전에 공유한 메시지를 읽을 수 있습니다.' : '공유 중인 메시지가 없습니다.'));
  }
  desktop.getHermesShare().then(state => showShareState(state)).catch(error => feedback('hermes-status', error.message, true));

  $('hermes-share').onclick = () => {
    if (!selected.size && !$('room-filter').value) return;
    const rows = scope();
    if (!rows.length) return;
    const roomCount = new Set(rows.map(row => row.room)).size;
    const count = roomCount + '개 방의 메시지 ' + rows.length.toLocaleString() + '개';
    const preview = rows.map(m => '[' + m.room + '] ' + [m.date, m.time, m.speaker].filter(Boolean).join(' ') + '\n' + m.text).join('\n\n');
    review('Hermes에 공유할 대화', count + '를 이 Mac에 저장합니다. 다음에 공유하거나 해제할 때까지 Hermes에서 조회할 수 있습니다.', preview, '이 내용 공유', async () => {
      showShareState(await desktop.shareWithHermes(rows), count + '를 공유했습니다.');
    });
  };
  $('hermes-revoke').onclick = async () => {
    try {
      showShareState(await desktop.revokeHermesShare(), '공유 사본을 삭제했습니다. Hermes는 이 연결로 대화를 다시 조회할 수 없습니다.');
    } catch (error) { feedback('hermes-status', error.message, true); }
  };
}
if (capturePlatform === 'darwin' || capturePlatform === 'win32') {
  const toggle = $('capture-toggle');
  const isMac = capturePlatform === 'darwin';
  let captureEnabled = false;
  toggle.hidden = false; toggle.disabled = true;
  $('capture-panel').hidden = false;
  function showCaptureState(state) {
    captureEnabled = state.enabled;
    toggle.setAttribute('aria-pressed', String(captureEnabled));
    toggle.textContent = captureEnabled ? '단축키 끄기' : '단축키 켜기';
    $('capture-help').textContent = '카카오톡에서 방을 열고 ' + state.shortcut + '를 누르세요.' +
      (isMac ? ' 메뉴 막대의 Pocket Relay 아이콘을 클릭해도 됩니다.' : '') + ' 다른 방을 추가하면 함께 검색할 수 있습니다.';
    feedback('capture-status', state.message);
    toggle.disabled = false;
  }
  async function captureState(change) {
    toggle.disabled = true;
    try {
      showCaptureState(await (change ? desktop.setCaptureEnabled(!captureEnabled) : desktop.getCaptureState()));
    } catch {
      $('capture-help').textContent = '열린 채팅방 가져오기를 설정하지 못했습니다.';
      feedback('capture-status','잠시 뒤 다시 시도하거나 파일로 가져와 주세요.',true);
      toggle.disabled = false;
    }
  }
  toggle.onclick = () => captureState(true);
  void captureState(false);
  window.addEventListener('focus', () => { if (!toggle.disabled) void captureState(false); });
} else if (!desktop) {
  $('capture-panel').hidden = false;
  $('capture-help').textContent = '컴퓨터 앱에서는 카카오톡에서 채팅방을 열고 단축키로 바로 가져올 수 있습니다.';
  $('capture-download').hidden = false;
}
