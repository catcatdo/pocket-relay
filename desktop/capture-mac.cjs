// KakaoTalk creates the text export through its own visible macOS save panel.
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const run = promisify(execFile);
const limit = 10 * 1024 * 1024;

const hints = {
  notFront: '가져올 카카오톡 채팅방을 맨 앞으로 연 뒤 다시 눌러 주세요.',
  permission: '시스템 설정 → 개인정보 보호 및 보안 → 손쉬운 사용에서 Pocket Relay를 허용한 뒤 다시 눌러 주세요.',
  notRoom: '카카오톡의 채팅방 목록 대신 개별 채팅방 창을 연 뒤 다시 눌러 주세요.',
  changed: '가져오는 동안 열린 창이 바뀌었습니다. 원하는 채팅방으로 돌아가 다시 눌러 주세요.',
  settingsOpen: '채팅방 설정 메뉴를 열지 못했습니다. 가져올 방에서 카카오톡의 채팅 → 채팅방 설정을 열어 주세요.',
  settingsSurface: '채팅방 설정 화면을 확인하지 못했습니다. 카카오톡에서 채팅방 설정을 열고 대화 내용 관리를 선택해 주세요.',
  manageControl: '채팅방 설정에서 대화 내용 관리를 열지 못했습니다. 해당 항목을 직접 선택한 뒤 대화를 텍스트 파일로 저장해 주세요.',
  exportControl: '대화 내용 관리에서 텍스트 저장 버튼을 찾지 못했습니다. 저장한 대화 파일은 Pocket Relay의 파일 → 내보낸 대화 파일 열기에서 가져올 수 있습니다.',
  exportAction: '텍스트 저장 버튼을 찾았지만 누르지 못했습니다. 카카오톡에서 직접 버튼을 눌러 파일을 저장한 뒤 Pocket Relay에서 열어 주세요.',
  controls: '카카오톡 화면의 항목을 누르지 못했습니다. 채팅방 설정에서 대화를 텍스트 파일로 저장한 뒤 Pocket Relay에서 열어 주세요.',
  panel: '카카오톡의 파일 저장 창을 확인하지 못했습니다. 열린 창을 닫고 다시 시도하거나 대화 파일을 가져와 주세요.',
  destination: '임시 저장 위치를 확인하지 못했습니다. 열린 저장 창을 닫고 다시 시도해 주세요.'
};

const stageNames = {
  roomMenu: '채팅 메뉴', openSettings: '채팅방 설정', manageTab: '대화 내용 관리',
  exportButton: '텍스트 파일로 저장', savePanel: '저장 창 열기', panelFocus: '저장 창 포커스',
  folderField: '폴더로 이동', folderCompletion: '폴더 경로 확인',
  returnToPanel: '저장 창으로 복귀', saveFile: '파일 저장'
};

function decode(bytes) {
  let encoding = 'utf-8';
  if (bytes[0] === 255 && bytes[1] === 254) encoding = 'utf-16le';
  if (bytes[0] === 254 && bytes[1] === 255) encoding = 'utf-16be';
  try { return new TextDecoder(encoding, { fatal: true }).decode(bytes); }
  catch {
    try { return new TextDecoder('euc-kr', { fatal: true }).decode(bytes); }
    catch { throw new Error('카카오톡이 저장한 대화의 문자 인코딩을 읽지 못했습니다.'); }
  }
}

async function readExport(dir, timeout = 30000, settle = 1200) {
  const deadline = Date.now() + timeout;
  let signature, stableSince = 0;
  while (Date.now() < deadline) {
    const entries = (await fs.readdir(dir, { withFileTypes: true })).filter(entry => !entry.name.startsWith('.'));
    if (entries.length > 1) throw new Error('내보낸 파일을 한 개로 확인할 수 없습니다.');
    const entry = entries[0];
    if (entry && (!entry.isFile() || !/\.(?:txt|csv)$/i.test(entry.name))) throw new Error('텍스트 대화 파일을 확인할 수 없습니다.');
    if (entry) {
      const file = await fs.open(path.join(dir, entry.name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const s = await file.stat();
        if (!s.isFile() || s.size > limit) throw new Error('10 MiB 이하의 텍스트 대화만 가져올 수 있습니다.');
        const current = [s.ino, s.size, s.mtimeMs].join('/');
        if (signature !== current) { signature = current; stableSince = Date.now(); }
        if (s.size && Date.now() - stableSince >= settle) {
          const buf = Buffer.alloc(s.size + 1);
          let offset = 0;
          while (offset < buf.length) {
            const { bytesRead } = await file.read(buf, offset, buf.length - offset, null);
            if (!bytesRead) break;
            offset += bytesRead;
          }
          const after = await file.stat();
          if (offset === s.size && after.size === s.size && after.mtimeMs === s.mtimeMs) {
            const text = decode(buf.subarray(0, offset));
            if (!text.trim() || text.includes('\0')) throw new Error('가져올 텍스트 대화가 없습니다.');
            return text;
          }
        }
      } finally { await file.close(); }
    }
    await delay(Math.min(200, timeout));
  }
  throw new Error('카카오톡 대화 파일 저장을 기다리는 시간이 지났습니다. 열린 채팅방에서 다시 시도해 주세요.');
}

async function captureFrontRoom() {
  const pkg = path.join(process.resourcesPath || __dirname, 'relay-kakao-mac');
  const helper = __dirname.includes('app.asar') ? pkg : path.join(__dirname, 'native', 'relay-kakao-mac');
  const dir = await fs.mkdtemp(path.join(await fs.realpath(tmpdir()), 'pocket-relay-chat-'));
  try {
    let reply;
    try {
      const { stdout } = await run(helper, [dir], { encoding: 'utf8', timeout: 45000, maxBuffer: 16000 });
      reply = JSON.parse(stdout);
    } catch {
      throw new Error('Mac 채팅방 가져오기 도구를 시작하지 못했습니다. 최신 데스크톱 앱을 확인해 주세요.');
    }
    if (!reply.ok) {
      const hint = hints[reply.reason] || hints.controls;
      const stage = stageNames[reply.stage];
      throw new Error(stage ? `[${stage}] ${hint}` : hint);
    }
    return { name: reply.name || '카카오톡 채팅방', text: await readExport(dir),
      ...(reply.identity ? { identity: reply.identity } : {}), partial: false };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

module.exports = { captureFrontRoom, readExport };
