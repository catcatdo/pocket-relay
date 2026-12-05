const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);
const executable = 'PocketRelay.KakaoCapture.exe';
const wrongWindow = '카카오톡에서 가져올 채팅방 창을 맨 앞에 열어 주세요.';
const saveFailure = '카카오톡이 대화 파일을 저장하지 못했습니다. 파일 가져오기로 다시 시도해 주세요.';
const messages = {
  2: wrongWindow, 20: wrongWindow, 21: wrongWindow, 22: wrongWindow,
  3: '가져오는 중에 활성 창이 바뀌었습니다. 같은 채팅방에서 다시 눌러 주세요.',
  4: '카카오톡의 대화 저장 창을 확인하지 못했습니다. 이 버전에서는 파일 가져오기를 이용해 주세요.',
  5: saveFailure, 50: saveFailure, 51: saveFailure, 52: saveFailure,
  6: '대화가 10 MiB를 초과합니다. 더 작은 대화 파일을 선택해 주세요.',
  7: '대화를 가져올 임시 폴더를 준비하지 못했습니다.',
};

function parseRoomMetadata(output) {
  const match = /^(\d+:\d+:\d+)\t([A-Za-z0-9+/]+={0,2})$/.exec(output.trim());
  if (!match) throw new Error('카카오톡 채팅방을 확인할 수 없습니다.');
  const name = Buffer.from(match[2], 'base64').toString('utf8').trim();
  if (!name || name.length > 512 || /[\u0000-\u001F\u007F]/u.test(name)) {
    throw new Error('카카오톡 채팅방 이름을 확인할 수 없습니다.');
  }
  const identity = createHash('sha256').update(match[1] + '\0' + name).digest('hex');
  return {name, roomKey: 'win:' + identity, source: 'kakao-window'};
}

async function captureWindowsRoom({loadConversation, helperPath} = {}) {
  const packaged = process.resourcesPath && path.join(process.resourcesPath, executable);
  const helper = helperPath || (packaged && await fs.access(packaged).then(() => true, () => false)
    ? packaged : path.join(__dirname, '..', '.native-win', executable));
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pocket-relay-room-'));
  const target = path.join(directory, 'conversation.txt');
  try {
    const {stdout} = await run(helper, [target], {windowsHide: true, timeout: 40000, maxBuffer: 4096});
    const room = parseRoomMetadata(stdout);
    const {text} = await loadConversation(target);
    return {...room, text};
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('열린 방 가져오기 도우미를 찾지 못했습니다. 최신 Windows 배포판을 설치해 주세요.');
    if (error.code || error.killed) {
      throw new Error(messages[error.code] || '카카오톡 가져오기를 완료하지 못했습니다. 채팅방과 저장 창을 확인해 주세요.',
        {cause: typeof error.code === 'number' ? error.code : 'helper'});
    }
    throw error;
  } finally {
    await fs.rm(directory, {recursive: true, force: true, maxRetries: 6, retryDelay: 250});
  }
}

module.exports = {captureWindowsRoom, parseRoomMetadata};
