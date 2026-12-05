// Desktop KakaoTalk for Mac exports a quoted Date,User,Message table.
export function parseKakaoCSV(input, dateAndTime) {
  if (!/^"?Date"?[ \t]*,[ \t]*"?User"?[ \t]*,[ \t]*"?Message"?[ \t]*(?:\r?\n|\r|$)/i.test(input)) return null;
  const messages = [];
  let cells = [], field = '', quoted = false, afterQuote = false, header = true;
  const invalid = () => new Error('CSV 형식을 읽지 못했습니다. 카카오톡에서 내보낸 원본 파일을 확인해 주세요.');
  const finish = () => {
    cells.push(field);
    if (header) header = false;
    else if (cells.length !== 1 || cells[0].trim()) {
      if (cells.length !== 3) throw invalid();
      const [stamp, person, text] = cells;
      const parsed = dateAndTime(stamp.trim());
      messages.push({...parsed, speaker: person.trim(), text});
    }
    field = ''; cells = []; afterQuote = false;
  };
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c !== '"') { field += c; continue; }
      if (input[i+1] === '"') { field += '"'; i++; continue; }
      quoted = false; afterQuote = true; continue;
    }
    if (c === ',') { cells.push(field); field = ''; afterQuote = false; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && input[i+1] === '\n') i++;
      finish();
    } else if (c === '"' && !field && !afterQuote) quoted = true;
    else if (afterQuote) { if (c !== ' ' && c !== '\t') throw invalid(); }
    else field += c;
  }
  if (quoted) throw invalid();
  if (field || cells.length || afterQuote) finish();
  return {messages, skipped: 1, format: '카카오톡 CSV'};
}
