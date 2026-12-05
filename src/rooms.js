// Room IDs and source keys live only for the current workspace session.
function exportTitle(text) {
  const first = text.slice(0, 300).split(/[\r\n]/, 1)[0].replace(/^\uFEFF/, '').trim();
  return first.match(/^(.{1,180}?)\s*님과(?:의)?\s*카카오톡 대화$/)?.[1]?.trim() || '';
}

function messageKey({date, time, speaker, text}) {
  return JSON.stringify([date, time, speaker, text]);
}

// Two messages with identical text and timestamps can be genuine repetitions. Keep
// the highest observed occurrence count for each tuple across snapshots of one source.
function mergeSnapshot(room, snapshot) {
  const seen = new Map();
  let added = 0;
  for (const row of snapshot) {
    const key = messageKey(row);
    const count = (seen.get(key) || 0) + 1;
    seen.set(key, count);
    if (count > (room.counts.get(key) || 0)) {
      room.messages.push(row);
      room.counts.set(key, count);
      added++;
    }
  }
  return added;
}

export class RoomLibrary {
  constructor() {
    this.rooms = new Map();
    this.nextId = 1;
  }

  add({text, name, sourceId, kind, partial}, data) {
    if (!data.messages.length) throw new Error('읽을 메시지가 없습니다. 대화가 포함된 파일이나 텍스트를 선택해 주세요.');
    let room = sourceId && [...this.rooms.values()].find(item => item.sourceId === sourceId);
    const isNew = !room;
    if (!room) {
      const base = ((kind === 'file' ? exportTitle(text) || name : name || exportTitle(text)) || '붙여넣은 대화').trim() || '이름 없는 대화';
      const used = new Set([...this.rooms.values()].map(item => item.name));
      let label = base, suffix = 2;
      while (used.has(label)) label = base + ' (' + suffix++ + ')';
      room = {id: String(this.nextId++), sourceId, name: label, format: data.format, partial: Boolean(partial), messages: [], counts: new Map()};
      this.rooms.set(room.id, room);
    }
    const added = mergeSnapshot(room, data.messages);
    return {room, added, isNew};
  }

  rows(roomId) {
    const rooms = roomId ? [this.rooms.get(roomId)].filter(Boolean) : this.rooms.values();
    const rows = [];
    for (const room of rooms) {
      for (const msg of room.messages) rows.push({...msg, room: room.name});
    }
    // Stable ties retain export order, including multiline messages and repeated times.
    rows.sort((a,b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.date ? a.time.localeCompare(b.time) : 0));
    return rows;
  }
}
