const { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, protocol, session, shell, systemPreferences, Tray } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const { createRoomCapture, sourceId } = require('./room-capture.cjs');
const { createHermesShare } = require('./hermes-share.cjs');

const MAX_BYTES = 10 * 1024 * 1024;
const START_URL = 'pocket://app/';
const GLOBAL_IMPORT = 'CommandOrControl+Alt+Shift+K';
const POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self' https: http://localhost:* http://127.0.0.1:* http://[::1]:*",
  "worker-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join('; ');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.webp': 'image/webp', '.jpg': 'image/jpeg'
};

let win;
let rendererReady = false;
const pendingImports = [];
let roomCapture;
let hermesShare;
let watchedFile;
let watcher;
let watchTimer;
let windowGeneration = 0;
let sessionRef;
let allowGlobalImport = false;

protocol.registerSchemesAsPrivileged([
  { scheme: 'pocket', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }
]);

function isLocalPage(address) {
  try {
    const url = new URL(address);
    return url.protocol === 'pocket:' && url.host === 'app' && !url.username && !url.password;
  } catch {
    return false;
  }
}

async function serveAsset(request) {
  if (request.method !== 'GET' || !isLocalPage(request.url)) return new Response(null, { status: 403 });
  const root = path.join(app.getAppPath(), 'dist');
  try {
    const name = decodeURIComponent(new URL(request.url).pathname);
    if (name.includes('\\') || name.includes('\0')) return new Response(null, { status: 400 });
    const file = path.resolve(root, '.' + (name === '/' ? '/index.html' : name));
    const relative = path.relative(root, file);
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      return new Response(null, { status: 403 });
    }
    const type = MIME[path.extname(file).toLowerCase()];
    if (!type) return new Response(null, { status: 404 });
    const body = await fs.promises.readFile(file);
    return new Response(body, { headers: {
      'Content-Type': type, 'Content-Security-Policy': POLICY, 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store'
    } });
  } catch {
    return new Response(null, { status: 404 });
  }
}

function decodeConversation(bytes) {
  let text;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    text = new TextDecoder('utf-16le', { fatal: true }).decode(bytes);
  } else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    text = new TextDecoder('utf-16be', { fatal: true }).decode(bytes);
  } else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder('euc-kr', { fatal: true }).decode(bytes);
    }
  }
  if (text.includes('\0') || !text.trim()) throw new Error('대화 내용이 담긴 텍스트 파일을 선택해 주세요.');
  return text;
}

function isChatFile(filename) {
  return /\.(txt|csv)$/i.test(filename);
}
async function loadConversation(filename) {
  if (!isChatFile(filename)) throw new Error('내보낸 TXT 또는 CSV 파일을 선택해 주세요.');
  const handle = await fs.promises.open(filename, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | (fs.constants.O_NOFOLLOW || 0));
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error('일반 텍스트 파일만 열 수 있습니다.');
    if (info.size > MAX_BYTES) throw new Error('10 MiB 이하의 텍스트 파일을 선택해 주세요.');
    // Cap reads even if the selected file grows between stat and read.
    const bytes = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== info.size) throw new Error('파일을 저장한 뒤 다시 열어 주세요.');
    return { name: path.basename(filename), text: decodeConversation(bytes.subarray(0, offset)) };
  } finally {
    await handle.close();
  }
}

function focusWorkspace() {
  if (!win || win.isDestroyed()) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function deliver(payload, focus) {
  if (focus) focusWorkspace();
  if (win && !win.isDestroyed() && rendererReady) {
    win.webContents.send('pocket:deliver-import', payload);
  } else {
    pendingImports.push(payload);
  }
}

function showFailure(message) {
  const options = { type: 'warning', title: '가져오기', message };
  void (win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
}

function importClipboard() {
  // Only native menu clicks and the explicit keyboard actions reach this read.
  focusWorkspace();
  const text = clipboard.readText();
  if (!text.trim()) return showFailure('클립보드에 먼저 대화 내용을 복사해 주세요.');
  if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) return showFailure('10 MiB 이하의 텍스트만 가져올 수 있습니다.');
  if (watchedFile) {
    stopWatching();
    installMenu();
  }
  deliver({ name: '클립보드', text, kind: 'clipboard' }, true);
}

async function importFile(filename, focus = true) {
  const generation = windowGeneration;
  try {
    const payload = await loadConversation(filename);
    if (generation !== windowGeneration || (!focus && watchedFile !== filename)) return false;
    const identity = process.platform === 'win32' ? path.resolve(filename).toLowerCase() : path.resolve(filename);
    deliver({...payload, sourceId: sourceId('file', identity), kind: 'file', background: !focus}, focus);
    return true;
  } catch (error) {
    if (generation === windowGeneration && focus) {
      const unsupported = Boolean(error.code) || error instanceof TypeError;
      const message = unsupported ? '파일을 읽을 수 없습니다. UTF-8, UTF-16 또는 CP949로 내보낸 텍스트 파일인지 확인해 주세요.' : error.message;
      showFailure(message);
    }
    return false;
  }
}

function stopWatching() {
  watchedFile = undefined;
  clearTimeout(watchTimer);
  watcher?.close();
  watcher = undefined;
}

function watchSelectedFile(file) {
  stopWatching();
  watchedFile = file;
  try {
    // Watch the directory for atomic-save renames, but read only the explicitly selected path.
    watcher = fs.watch(path.dirname(file), (_event, name) => {
      if (name !== path.basename(file) || watchedFile !== file) return;
      clearTimeout(watchTimer);
      watchTimer = setTimeout(() => {
        if (watchedFile === file) void importFile(file, false);
      }, 650);
    });
    watcher.once('error', () => {
      stopWatching();
      installMenu();
      showFailure('선택한 파일의 변경 감지가 종료되었습니다.');
    });
  } catch {
    stopWatching();
    showFailure('선택한 파일의 변경을 감지할 수 없습니다.');
  }
  installMenu();
}

async function chooseFile(watch) {
  focusWorkspace();
  const result = await dialog.showOpenDialog(win, {
    title: watch ? '변경을 감지할 내보내기 파일 선택' : '카카오톡 내보내기 파일 열기',
    properties: watch ? ['openFile'] : ['openFile', 'multiSelections'], filters: [{ name: 'Chat', extensions: ['txt', 'csv'] }]
  });
  if (result.canceled || !result.filePaths.length) return;
  stopWatching();
  installMenu();
  for (const file of result.filePaths) {
    if (await importFile(file) && watch) watchSelectedFile(file);
  }
}

function toggleGlobalImport(checked) {
  if (checked) {
    try {
      allowGlobalImport = globalShortcut.register(GLOBAL_IMPORT, importClipboard);
    } catch {
      allowGlobalImport = false;
    }
    if (!allowGlobalImport) showFailure('단축키를 등록하지 못했습니다. 파일 메뉴의 클립보드 가져오기를 사용할 수 있습니다.');
  } else {
    globalShortcut.unregister(GLOBAL_IMPORT);
    allowGlobalImport = false;
  }
  installMenu();
}

function installMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { label: '파일', submenu: [
      { label: '내보낸 대화 파일 열기…', accelerator: 'CmdOrCtrl+O', click: () => chooseFile(false) },
      { label: '클립보드에서 가져오기', accelerator: 'CmdOrCtrl+Shift+V', click: importClipboard },
      { type: 'separator' },
      { label: '내가 고른 파일 변경 감지…', click: () => chooseFile(true) },
      { label: watchedFile ? '변경 감지 중지 · ' + path.basename(watchedFile) : '변경 감지 중지', enabled: !!watchedFile,
        click: () => { stopWatching(); installMenu(); } },
      { type: 'separator' },
      { label: '다른 앱에서도 가져오기 단축키 사용 (' + (isMac ? '⌘⌥⇧K' : 'Ctrl+Alt+Shift+K') + ')',
        type: 'checkbox', checked: allowGlobalImport, click: item => toggleGlobalImport(item.checked) },
      { type: 'separator' }, { role: isMac ? 'close' : 'quit' }
    ] },
    { label: '편집', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: '보기', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function handleLink(raw) {
  let url;
  try { url = new URL(raw); } catch { return; }
  if (url.origin !== 'https://github.com' || url.username || url.password ||
      !/^\/catcatdo\/pocket-relay(?:\/|$)/.test(url.pathname)) return;
  const owner = win;
  if (!owner || owner.isDestroyed()) return;
  void dialog.showMessageBox(owner, { type: 'question', message: '기본 브라우저에서 GitHub를 열까요?',
    detail: url.href, buttons: ['취소', '열기'], cancelId: 0, defaultId: 0 }).then(({response}) => {
      if (response === 1) return shell.openExternal(url.href);
    }).catch(() => {});
}

function createWindow() {
  win = new BrowserWindow({
    width: 1060, height: 790, minWidth: 430, minHeight: 500,
    title: 'Pocket Relay', backgroundColor: '#f7f8f4', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), session: sessionRef, sandbox: true,
      contextIsolation: true, webSecurity: true, nodeIntegration: false, webviewTag: false,
      allowRunningInsecureContent: false, navigateOnDragDrop: false }
  });
  win.webContents.setWindowOpenHandler(({url}) => { handleLink(url); return {action: 'deny'}; });
  win.webContents.on('will-navigate', (event, url) => { event.preventDefault(); handleLink(url); });
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  win.webContents.on('did-start-navigation', (_event, _url, inPage, isMainFrame) => {
    if (isMainFrame && !inPage) rendererReady = false;
  });
  win.once('ready-to-show', () => win?.show());
  win.on('closed', () => {
    ++windowGeneration;
    stopWatching();
    pendingImports.length = 0;
    win = undefined;
    rendererReady = false;
    installMenu();
  });
  void win.loadURL(START_URL);
}

function setPermissions(ses) {
  const trustedDocument = (wc, details, origin) => win && wc === win.webContents &&
    wc.isFocused() && details.isMainFrame && isLocalPage(details.requestingUrl || origin);
  let askingToRead = false;
  ses.setPermissionCheckHandler((wc, permission, origin, details) =>
    permission === 'clipboard-sanitized-write' && Boolean(trustedDocument(wc, details, origin)));
  ses.setPermissionRequestHandler((wc, permission, answer, details) => {
    if (!trustedDocument(wc, details)) return answer(false);
    if (permission === 'clipboard-sanitized-write') return answer(true);
    if (permission !== 'clipboard-read' || askingToRead) return answer(false);
    askingToRead = true;
    void dialog.showMessageBox(win, {
      type: 'question', message: '클립보드의 텍스트를 지금 한 번 가져올까요?',
      buttons: ['취소', '가져오기'], cancelId: 0, defaultId: 0
    }).then(({response}) => {
      answer(response === 1 && !wc.isDestroyed() && wc === win?.webContents && isLocalPage(wc.getURL()));
    }, () => answer(false)).finally(() => { askingToRead = false; });
  });
}

ipcMain.on('pocket:ready-for-import', (event) => {
  if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame ||
      !isLocalPage(event.senderFrame.url)) return;
  rendererReady = true;
  for (const payload of pendingImports.splice(0)) deliver(payload, false);
});

function trustedPage(event) {
  return win && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame &&
    isLocalPage(event.senderFrame.url);
}
function shareHandler(action, modifying = false) {
  return (event, messages) => {
    if (!hermesShare || !trustedPage(event) || (modifying && !win.isFocused())) {
      return {error: 'Pocket Relay 창에서 다시 시도해 주세요.'};
    }
    try {
      return hermesShare[action](messages);
    } catch (error) {
      return {error: error.code ? '공유 파일에 접근할 수 없습니다. 폴더 권한과 저장 공간을 확인해 주세요.' : error.message};
    }
  };
}
ipcMain.handle('pocket:hermes-status', shareHandler('status'));
ipcMain.handle('pocket:hermes-share', shareHandler('replace', true));
ipcMain.handle('pocket:hermes-revoke', shareHandler('revoke', true));
ipcMain.handle('pocket:capture-state', event => trustedPage(event) ? roomCapture.status() : null);
ipcMain.handle('pocket:enable-capture', (event, value) => {
  if (!trustedPage(event) || !win.isFocused() || typeof value !== 'boolean') return null;
  return roomCapture.setEnabled(value);
});

const launchFiles = [];
function openUserFile(filename) {
  if (app.isReady() && sessionRef) {
    stopWatching();
    installMenu();
    void importFile(filename);
  } else {
    launchFiles.push(filename);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('open-file', (event, filename) => { event.preventDefault(); openUserFile(filename); });
  app.on('second-instance', (_event, args, cwd) => {
    const files = args.filter(arg => !arg.startsWith('-') && isChatFile(arg));
    if (files.length) for (const file of files) openUserFile(path.resolve(cwd, file));
    else if (sessionRef) focusWorkspace();
  });
  app.whenReady().then(() => {
    if (process.platform === 'darwin') hermesShare = createHermesShare(app.getPath('userData'));
    roomCapture = createRoomCapture({
      platform: process.platform, globalShortcut,
      preferencesPath: path.join(app.getPath('userData'), 'room-shortcut.json'),
      requestAccessibility: () => systemPreferences.isTrustedAccessibilityClient(true),
      makeStatusItem: click => {
        const image = nativeImage.createFromPath(path.join(__dirname, 'roomTemplate.png'));
        image.setTemplateImage(true);
        const item = new Tray(image);
        item.setToolTip('Pocket Relay · 열린 카카오톡 채팅방 가져오기 (⌘⌥K)');
        item.on('click', click);
        return item;
      },
      capture: async () => {
        if (process.platform === 'darwin') return require('./capture-mac.cjs').captureFrontRoom();
        const room = await require('./kakao-windows.cjs').captureWindowsRoom({loadConversation});
        return {...room, identity: room.roomKey};
      },
      deliver: payload => deliver(payload, true),
      showFailure: message => { focusWorkspace(); showFailure(message); }
    });
    sessionRef = session.fromPartition('pocket-relay-session');
    setPermissions(sessionRef);
    sessionRef.on('will-download', event => event.preventDefault());
    sessionRef.protocol.handle('pocket', serveAsset);
    installMenu();
    createWindow();
    roomCapture.restore();
    const initialFiles = [...launchFiles.splice(0), ...process.argv.slice(1).filter(arg => !arg.startsWith('-') && isChatFile(arg))];
    for (const filename of new Set(initialFiles.map(arg => path.resolve(arg)))) openUserFile(filename);
    app.on('activate', () => { if (!win) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('will-quit', () => {
    stopWatching();
    roomCapture?.dispose();
    if (allowGlobalImport) globalShortcut.unregister(GLOBAL_IMPORT);
  });
}
