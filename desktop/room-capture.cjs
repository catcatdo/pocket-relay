// The shortcut and status item share a single, foreground-only capture operation.
const { createHmac, randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const sessionKey = randomBytes(32);
function sourceId(kind, identity) {
  return identity ? kind + ':' + createHmac('sha256', sessionKey).update(identity).digest('hex') : kind + ':' + randomUUID();
}
function createRoomCapture({ platform, globalShortcut, capture, makeStatusItem, preferencesPath, requestAccessibility, deliver, showFailure }) {
  const key = 'CommandOrControl+Alt+K';
  const shortcut = platform === 'darwin' ? '⌘⌥K' : 'Ctrl+Alt+K';
  let enabled = false, item, working = false, generation = 0;

  function status(message = '') { return {enabled, shortcut, message}; }

  async function trigger() {
    if (!enabled || working) return;
    const run = generation;
    working = true;
    try {
      const room = await capture();
      if (run !== generation) return;
      if (!room?.name || !room.text?.trim()) throw new Error('이 방에서 읽을 수 있는 대화를 찾지 못했습니다.');
      if (Buffer.byteLength(room.text, 'utf8') > 10 * 1024 * 1024) throw new Error('대화가 10 MiB를 넘습니다. 가져올 범위를 줄여 주세요.');
      deliver({ name: room.name, text: room.text, kind: 'capture', partial: !!room.partial,
        sourceId: sourceId('capture', room.identity) });
    } catch (error) {
      if (run === generation) showFailure(error.message || '대화를 가져오지 못했습니다.');
    } finally { working = false; }
  }
  function disable() {
    generation++;
    if (enabled) globalShortcut.unregister(key);
    enabled = false;
    item?.destroy();
    item = undefined;
  }
  function setEnabled(value, fromUser = true) {
    if (!['darwin', 'win32'].includes(platform)) return status('Mac 또는 Windows용 앱에서 사용할 수 있습니다.');
    let message = '';
    if (value && !enabled) {
      try {
        enabled = globalShortcut.register(key, trigger);
        if (enabled && platform === 'darwin') item = makeStatusItem(trigger);
      } catch { disable(); }
      if (!enabled) return status('단축키를 등록하지 못했습니다. 다른 앱의 단축키 설정을 확인한 뒤 다시 켜 주세요.');
    } else if (!value) disable();
    if (fromUser) {
      if (value && platform === 'darwin' && !requestAccessibility()) {
        message = '시스템 설정 → 개인정보 보호 및 보안 → 손쉬운 사용에서 Pocket Relay를 허용한 뒤 채팅방을 여세요.';
      }
      try { fs.writeFileSync(preferencesPath, JSON.stringify({enabled}), { mode: 0o600 }); }
      catch { message += ' 이 설정은 다음 실행까지 저장되지 않습니다.'; }
    }
    return status(message.trim());
  }
  function restore() {
    try {
      if (JSON.parse(fs.readFileSync(preferencesPath, 'utf8')).enabled === true) return setEnabled(true, false);
    } catch { /* First launch uses the default off setting. */ }
    return status();
  }
  return {status, setEnabled, trigger, restore, dispose: disable};
}
module.exports = {createRoomCapture, sourceId};
