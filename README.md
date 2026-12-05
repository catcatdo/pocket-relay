# Pocket Relay

[웹에서 열기](https://lilhwang.com/pocket/) · [데스크톱 다운로드](https://github.com/catcatdo/pocket-relay/releases/latest)

카카오톡에서 **내가 고른 대화**를 AI에서 쓸 수 있게 준비하는 독립 오픈소스 작업실입니다. 검색, 날짜·참여자 필터, 요청·질문 후보 찾기, AI에 붙여넣을 텍스트 만들기는 내 기기에서 동작합니다.

### 처음 사용하기

1. 웹 작업실에서 **예시 대화**를 열어 봅니다. 실제 대화는 카카오톡에서 필요한 메시지를 복사해 붙여넣거나, 채팅방 메뉴에서 대화를 텍스트로 저장해 TXT 파일을 끌어놓습니다. 메뉴 이름은 카카오톡 버전에 따라 다릅니다.
2. 참여자·기간·검색어로 범위를 좁히고 함께 보낼 메시지를 고릅니다. 체크한 메시지가 없으면 화면에 표시된 필터 결과를 사용합니다.
3. 질문을 적고 **AI에 붙여넣을 대화 복사**를 선택합니다. 미리보기를 확인하고 복사한 뒤 평소 사용하는 AI에 붙여넣습니다. 이 경로에는 개발자 계정이나 API 키가 필요 없습니다.
4. 앱 안에서 직접 답변을 받으려면 AI 설정에 개인 Gemini API 키를 입력하고, 보낼 질문과 대화를 확인한 다음 전송합니다. 키는 현재 창 메모리에만 두고 Google로 직접 요청합니다. 개인 키에 연결된 요금 및 공급자 데이터 처리 조건이 적용됩니다. [Google AI Studio API 키 관리](https://aistudio.google.com/apikey)

### 데스크톱

다운로드한 ZIP을 풀고 macOS에서는 Pocket Relay 앱을, Windows에서는 폴더 안의 Pocket Relay.exe를 엽니다. 초기 배포본에는 Apple Developer ID 공증 또는 Windows 게시자 인증서가 없어 운영체제에서 경고하거나 실행을 제한할 수 있습니다. 설치가 어려우면 위 웹 버전에서 같은 대화 작업실을 쓸 수 있습니다.

- **⌘/Ctrl+O** — 내가 내보낸 TXT 파일 열기.
- **⌘/Ctrl+Shift+V** — 앱 안에서 복사한 대화 가져오기.
- **파일 → 다른 앱에서도 가져오기 단축키 사용** — 켠 뒤 카카오톡에서 메시지를 복사하고 **Mac ⌘⌥⇧K / Windows Ctrl+Alt+Shift+K**를 누르면 작업실이 열립니다. 평소 클립보드를 감시하지 않습니다.
- **파일 → 내가 고른 파일 변경 감지** — 같은 파일에 대화를 다시 내보내 저장하면 앱에 반영합니다. 열린 채팅방 자체와 실시간 동기화하는 기능은 아닙니다. 파일 메뉴에서 중지할 수 있습니다.

### 데이터 처리

카카오 계정 로그인이나 채팅 DB 접근 권한을 요청하지 않습니다. 메시지·검색 결과는 현재 창 메모리에서 처리합니다. 브라우저 새로고침이나 창을 닫으면 작업실의 대화는 사라집니다. 복사하면 운영체제 클립보드에 남을 수 있습니다. 타임라인은 날짜와 시간을 채팅 파일에 표시된 현지 시간 그대로 사용합니다. 헤더가 없는 복사본은 일반 텍스트로 열립니다. 텍스트 내보내기와 최대 10 MiB의 UTF-8, BOM이 있는 UTF-16, CP949 파일을 지원합니다. 첨부파일 내용과 이미지는 분석하지 않습니다.

대화 자체가 서버로 자동 업로드되지는 않습니다. Gemini 또는 외부 MCP를 선택할 때는 보낼 입력을 먼저 확인하세요. 도구 설명과 대화 원문은 외부에서 받은 데이터입니다. 연결하는 서비스의 보관 및 비용 정책은 해당 서비스에서 확인할 수 있습니다. 로컬 ‘요청·질문’은 문장 패턴을 찾아 보여주므로 답변 여부나 실제 약속을 판정하지 않습니다. Pocket Relay는 카카오와 독립된 프로젝트입니다. [카카오 공식 메시지 API](https://developers.kakao.com/docs/ko/kakaotalk-message/common)

### MCP 도구 연결

**연결 도구**에서 연습 서버로 먼저 시도하거나 HTTPS Streamable HTTP MCP URL을 입력합니다. 인증이 필요하면 개인 Bearer 토큰을 입력할 수 있습니다. 원격 도구 이름·입력값을 미리 보고 실행합니다. 연결과 도구 탐색은 서버에 네트워크 요청을 보냅니다. 원격 서버는 브라우저의 CORS 정책을 지원해야 하며 웹 작업실의 origin은 `https://lilhwang.com`, 데스크톱의 origin은 `pocket://app`입니다. OAuth 대화형 로그인 및 원격 stdio 명령 실행은 지원 범위 밖입니다.

처음 외부 서버를 써 본다면 URL에 `https://learn.microsoft.com/api/mcp`를 입력하고 토큰 칸을 비워 두세요. **연결 → microsoft_docs_search**를 선택해 Microsoft 문서에 대한 검색어를 입력하고, 전송할 입력을 확인한 뒤 실행합니다. 공개 문서 검색을 해보는 데 카카오톡 대화가 필요하지 않습니다.

### 다른 AI에서 선택한 파일 읽기

Node.js 24 환경에서 아래 개발 설치의 `npm ci`까지 마친 뒤, stdio MCP를 지원하는 AI 앱의 설정에 다음 예시를 추가합니다. 절대 경로는 이 컴퓨터의 실제 경로로 바꿉니다. GUI 앱에서 Node를 찾지 못하면 `command`에도 node 실행 파일의 절대 경로를 넣습니다.

~~~json
{
  "mcpServers": {
    "pocket-relay-chat": {
      "command": "node",
      "args": ["/absolute/path/to/pocket-relay/bin/chat-mcp.mjs", "/absolute/path/to/export.txt"]
    }
  }
}
~~~

이 서버는 시작 시 명시한 파일 한 개만 읽어 메모리에 보관합니다. AI는 `chat_overview`, `search_messages`, `read_messages`를 사용할 수 있습니다. 이 방식은 파일 전체를 해당 AI 클라이언트가 조회할 수 있도록 허용합니다. 일부 메시지만 공유하려면 작업실의 선택·복사 기능을 사용하세요. 파일을 바꾸거나 갱신한 후에는 MCP 서버를 재시작합니다.

### Development

Pocket Relay is a local-first desktop and browser workspace. It combines a text parser, an optional direct Gemini connection, a Streamable HTTP MCP client and a separate read-only stdio MCP server. No application backend or shared API key is required.

~~~sh
git clone https://github.com/catcatdo/pocket-relay.git
cd pocket-relay
npm ci
npm test
npm run dev
~~~

`npm run desktop` launches Electron. `npm run build` produces a portable static bundle in `dist/`. `npm run dist:mac` packages an Apple Silicon ZIP; the Windows workflow builds and smoke-tests a Windows x64 ZIP. The web version is hosted at `/pocket/` on lilhwang.com. Browser and desktop use the same UI and parser. Test fixtures contain invented conversations. License: MIT.

For a macOS checkout under iCloud Drive, keep the native build output off the synchronized volume. Finder metadata added by a file provider can invalidate signing. Build the verified ZIP in a temporary folder:

~~~sh
npm run build
output_dir="$(mktemp -d)"
npx --no-install electron-builder --mac zip --arm64 --publish never --config.directories.output="$output_dir"
open "$output_dir"
~~~
