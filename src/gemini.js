// Only an explicit UI confirmation may call this module. Never persist the personal key.
export async function requestGemini({apiKey, prompt, json = false}) {
  if (!apiKey?.trim()) throw new Error('개인 Gemini API 키를 먼저 입력해 주세요.');
  if (prompt.length > 48000) throw new Error('전송할 내용이 너무 깁니다. 메시지를 더 적게 선택해 주세요 (48,000자 이하).');
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent', {
    method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    headers: {'Content-Type': 'application/json', 'x-goog-api-key': apiKey.trim()},
    signal: AbortSignal.timeout(60000),
    body: JSON.stringify({contents: [{role: 'user', parts: [{text: prompt}]}],
      generationConfig: {maxOutputTokens: 3072, ...(json ? {responseMimeType: 'application/json'} : {})}})
  });
  if (!res.ok) {
    const hints = {400:'키 또는 요청을 확인해 주세요.', 403:'키 권한이나 사용 지역을 확인해 주세요.',
      404:'현재 Gemini 모델을 사용할 수 없습니다.', 429:'요청 한도 또는 결제 상태를 확인해 주세요.'};
    throw new Error('Gemini 요청 실패 (' + res.status + '). ' + (hints[res.status] || '잠시 뒤 다시 시도해 주세요.'));
  }
  const data = await res.json();
  const text = data.candidates?.[0]?.content?.parts?.filter(p => !p.thought && typeof p.text === 'string').map(p => p.text).join('\n').trim();
  if (!text) throw new Error('Gemini가 텍스트 답변을 반환하지 않았습니다.');
  return text;
}
