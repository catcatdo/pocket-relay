const fs = require('node:fs');
const path = require('node:path');

const MAX_BYTES = 10 * 1024 * 1024;
const FIELDS = ['room', 'date', 'time', 'speaker', 'text'];
const unsafe = () => new Error('공유 폴더 또는 파일의 소유권과 접근 권한을 확인해 주세요.');

function encode(messages) {
  if (!Array.isArray(messages) || !messages.length) throw new Error('공유할 메시지를 선택해 주세요.');
  const rows = [];
  let bytes = Buffer.byteLength('{"version":1,"messages":[]}');
  for (const message of messages) {
    if (!message || FIELDS.some(key => typeof message[key] !== 'string') || !message.room.trim()) {
      throw new Error('공유할 메시지 형식을 확인해 주세요.');
    }
    const {room, date, time, speaker, text} = message;
    const row = JSON.stringify({room: room.trim(), date, time, speaker, text});
    bytes += Buffer.byteLength(row) + (rows.length ? 1 : 0);
    if (bytes > MAX_BYTES) throw new Error('공유 용량은 10 MiB까지입니다. 메시지를 더 적게 선택해 주세요.');
    rows.push(row);
  }
  return '{"version":1,"messages":[' + rows.join(',') + ']}';
}

// The Electron main process is the single writer. The user-data path is never
// accepted from renderer IPC. Both names reside in an owner-only directory.
function createHermesShare(userData) {
  const directory = path.join(userData, 'hermes-share');
  const published = path.join(directory, 'shared.json');
  const pending = path.join(directory, '.shared.pending');
  const uid = process.getuid();

  function inspect(file, type, allowedMode) {
    const stat = fs.lstatSync(file, {throwIfNoEntry: false});
    if (!stat) return false;
    const correctType = type === 'directory' ? stat.isDirectory() : stat.isFile() && stat.nlink === 1;
    if (!correctType || stat.uid !== uid || (stat.mode & 0o777 & ~allowedMode)) throw unsafe();
    return true;
  }

  function prepare(create) {
    if (!inspect(userData, 'directory', 0o755)) throw unsafe();
    if (!inspect(directory, 'directory', 0o700)) {
      if (!create) return false;
      fs.mkdirSync(directory, {mode: 0o700});
    }
    // Discard a partial write left by an interrupted app before any new action.
    if (inspect(pending, 'file', 0o600)) fs.unlinkSync(pending);
    return inspect(published, 'file', 0o600);
  }

  return {
    status() { return {shared: prepare(false)}; },
    replace(messages) {
      const data = encode(messages);
      prepare(true);
      const fd = fs.openSync(pending, 'wx', 0o600);
      try {
        try {
          fs.writeFileSync(fd, data, 'utf8');
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
        fs.renameSync(pending, published);
      } finally {
        if (inspect(pending, 'file', 0o600)) fs.unlinkSync(pending);
      }
      return {shared: true};
    },
    revoke() {
      if (prepare(false)) fs.unlinkSync(published);
      return {shared: false};
    }
  };
}

module.exports = {createHermesShare};
