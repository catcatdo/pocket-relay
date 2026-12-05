import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema, ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/cfworker-provider.js';

const HANDSHAKE_MS = 15_000;
const CALL_MS = 45_000;
const MAX_TOOLS = 1000;
const schemaValidator = new CfWorkerJsonSchemaValidator();

const demoTools = [
  {
    name: 'get_time',
    description: '도시의 현재 시간을 확인합니다.',
    inputSchema: {
      type: 'object',
      properties: { timezone: { type: 'string', description: '시간대 (예: Asia/Seoul)', default: 'Asia/Seoul' } },
      additionalProperties: false,
    },
  },
  {
    name: 'add_minutes',
    description: '지정한 시간에 몇 분을 더하거나 뺍니다.',
    inputSchema: {
      type: 'object',
      properties: {
        start: { type: 'string', description: '기준 시각 (예: 2026-01-01T09:00:00+09:00)' },
        minutes: { type: 'integer', description: '더할 시간(분)', minimum: -525600, maximum: 525600 },
      },
      required: ['start', 'minutes'],
      additionalProperties: false,
    },
  },
];

function createDemoServer() {
  const server = new Server({ name: 'Pocket Relay · 연습용 시계', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: demoTools }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const args = params.arguments ?? {};
    let text;
    if (params.name === 'get_time') {
      const timezone = args.timezone ?? 'Asia/Seoul';
      const format = new Intl.DateTimeFormat('ko-KR', { timeZone: timezone, dateStyle: 'full', timeStyle: 'long' });
      text = format.format(new Date()) + ' (' + timezone + ')';
    } else if (params.name === 'add_minutes') {
      const start = Date.parse(args.start);
      if (!Number.isFinite(start) || !/(Z|[+-]\d{2}:\d{2})$/i.test(args.start)) {
        return { isError: true, content: [{ type: 'text', text: '기준 시각에 날짜와 시간대를 포함해 주세요.' }] };
      }
      text = new Date(start + args.minutes * 60_000).toISOString();
    } else {
      throw new Error('알 수 없는 도구입니다.');
    }
    return { content: [{ type: 'text', text }] };
  });
  return server;
}

function parseEndpoint(value) {
  let endpoint;
  try { endpoint = new URL(value); } catch { throw new Error('전체 MCP 서버 주소를 입력해 주세요.'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
  if (endpoint.protocol !== 'https:' && !(local && endpoint.protocol === 'http:')) {
    throw new Error('HTTPS 주소를 사용해 주세요. 개발용 localhost는 HTTP도 가능합니다.');
  }
  if (endpoint.username || endpoint.password || endpoint.hash) {
    throw new Error('주소에서 사용자 이름, 비밀번호, # 부분을 제거해 주세요.');
  }
  return endpoint;
}

function endpointTransport(endpoint, bearer) {
  // Apply these restrictions to GET streams and DELETE requests as well as JSON-RPC POSTs.
  const scopedFetch = (input, init = {}) => {
    const address = new URL(input instanceof Request ? input.url : input);
    if (address.origin !== endpoint.origin || address.username || address.password) {
      throw new Error('설정한 MCP 서버의 주소와 일치하지 않습니다.');
    }
    const headers = new Headers(init.headers);
    if (bearer) headers.set('Authorization', 'Bearer ' + bearer);
    return fetch(input, {
      ...init, headers, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
    });
  };
  return new StreamableHTTPClientTransport(endpoint, {
    fetch: scopedFetch, requestInit: { redirect: 'error' },
  });
}

function displayText(text, secret, limit = 12000) {
  let clean = String(text ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '');
  if (secret) clean = clean.replaceAll(secret, '[redacted]');
  return clean.length > limit ? clean.slice(0, limit) + '…' : clean;
}

function resultText(result, secret) {
  const pieces = [];
  for (const item of result.content ?? []) {
    if (item.type === 'text') pieces.push(item.text);
    else if (item.type === 'resource' && typeof item.resource?.text === 'string') pieces.push(item.resource.text);
    else pieces.push('[' + item.type + ' 결과]');
  }
  if (result.structuredContent != null) {
    const json = JSON.stringify(result.structuredContent);
    if (!pieces.some(piece => piece.trim() === json)) pieces.push(JSON.stringify(result.structuredContent, null, 2));
  }
  return displayText(pieces.join('\n\n').trim() || (result.isError ? '서버에서 도구 실행에 실패했습니다.' : '도구가 실행되었습니다.'), secret);
}

async function readTools(client, signal) {
  const tools = new Map();
  const cursors = new Set();
  let cursor;
  do {
    // Keep input/output validators for every page, including after a later page is loaded.
    const page = await client.request({ method: 'tools/list', params: cursor ? { cursor } : {} }, ListToolsResultSchema, { signal, timeout: HANDSHAKE_MS });
    for (const tool of page.tools) {
      if (tools.has(tool.name)) throw new Error('서버에서 중복된 도구 이름을 보냈습니다.');
      if (displayText(tool.name, '', 256) !== tool.name || !tool.name.trim()) throw new Error('유효하지 않은 도구 이름입니다.');
      tools.set(tool.name, {
        tool,
        validateInput: schemaValidator.getValidator(tool.inputSchema),
        validateOutput: tool.outputSchema && schemaValidator.getValidator(tool.outputSchema),
      });
    }
    cursor = page.nextCursor;
    if (tools.size > MAX_TOOLS || cursors.has(cursor) || cursors.size > 100) throw new Error('도구 목록의 페이지 또는 항목이 너무 많습니다.');
    cursors.add(cursor);
  } while (cursor);
  return tools;
}

function friendlyError(error, bearer) {
  if (error instanceof TypeError && /fetch|network|load failed/i.test(error.message)) {
    return new Error('서버에 연결할 수 없습니다. 주소와 인터넷 연결, 서버의 브라우저 접근 허용(CORS)을 확인해 주세요.');
  }
  return new Error(displayText(error?.message || 'MCP 요청에 실패했습니다.', bearer, 800));
}

/** Connect only after a user chooses a local practice session or explicitly submits a server URL. */
export async function connectMcp({ url, token = '', demo = false }) {
  const bearer = demo ? '' : token.trim();
  if (/[\r\n]/.test(bearer)) throw new Error('토큰을 한 줄로 입력해 주세요.');
  const endpoint = demo ? undefined : parseEndpoint(url);
  const client = new Client({ name: 'pocket-relay', version: '1.0.0' }, { capabilities: {}, jsonSchemaValidator: schemaValidator });
  let transport, server;
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    // Some servers do not implement DELETE; abort their SSE connection in all cases.
    let timer;
    try {
      if (transport instanceof StreamableHTTPClientTransport && transport.sessionId) {
        await Promise.race([transport.terminateSession(), new Promise(resolve => { timer = setTimeout(resolve, 1500); })]);
      }
    } catch { /* Local teardown still releases a connection when the endpoint is offline. */ }
    finally {
      clearTimeout(timer);
      await Promise.allSettled([client.close(), server?.close()]);
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error('MCP 연결 시간이 초과되었습니다.')), HANDSHAKE_MS);
  try {
    if (demo) {
      const [local, peer] = InMemoryTransport.createLinkedPair();
      transport = local;
      server = createDemoServer();
      await server.connect(peer);
    } else {
      transport = endpointTransport(endpoint, bearer);
    }
    // The SDK's initialized notification is a separate HTTP request after the handshake.
    // Bound that request too if a server accepts initialize but stops responding.
    const deadline = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
    });
    await Promise.race([client.connect(transport, { timeout: HANDSHAKE_MS, signal: controller.signal }), deadline]);
    const entries = client.getServerCapabilities()?.tools ? await readTools(client, controller.signal) : new Map();
    return {
      name: displayText(client.getServerVersion()?.name || endpoint?.hostname || 'MCP', bearer, 100),
      tools: [...entries.values()].map(({ tool }) => ({
        name: tool.name, description: displayText(tool.description, bearer, 500), inputSchema: tool.inputSchema,
      })),
      async call(name, args = {}) {
        if (closed) throw new Error('연결이 종료되었습니다. 다시 연결해 주세요.');
        const entry = entries.get(name);
        if (!entry) throw new Error('연결된 서버의 도구를 선택해 주세요.');
        try {
          const check = entry.validateInput(args);
          if (!check.valid) throw new Error('입력값을 확인해 주세요. ' + check.errorMessage);
          const result = await client.callTool({ name, arguments: args }, undefined, { timeout: CALL_MS, maxTotalTimeout: CALL_MS });
          const text = resultText(result, bearer);
          if (result.isError) throw new Error(text);
          if (entry.validateOutput && (result.structuredContent == null || !entry.validateOutput(result.structuredContent).valid)) {
            throw new Error('서버 응답이 도구의 결과 형식과 일치하지 않습니다.');
          }
          return text;
        } catch (error) { throw friendlyError(error, bearer); }
      },
      close,
    };
  } catch (error) {
    await close();
    throw friendlyError(error, bearer);
  } finally { clearTimeout(timeout); }
}
