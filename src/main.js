const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const store = require('./store');
const { matchComment } = require('./rules');
const { extractComments, extractXhs } = require('./parser');
const { extractOrders } = require('./orders');
const { createFanStore, profile } = require('./fans');
const printer = require('./printer');

let mainWin = null;
let liveWin = null;
let orderWin = null;
let orderTimer = null;
let fanStore = null;
const orderStats = { lastSyncAt: 0, seen: 0 };
const recentJoins = new Map();
let openedUrl = '';
let liveEnded = false;
let config = null;
let listening = false;
let listenStartedAt = 0;
let lastNetCommentAt = 0;
let seq = 0;
let counters = null;
let round = null;
let quickTimer = null;
const stats = { netFrames: 0, netComments: 0, domComments: 0 };
const seenIds = new Map();
const recentText = new Map();
const lastPrintedAt = new Map();

const debugLogPath = () => path.join(app.getPath('userData'), 'capture-debug.log');

function isXhsUrl(u) {
  try {
    const { protocol, hostname } = new URL(u);
    return /^https?:$/.test(protocol) && /(^|\.)(xiaohongshu\.com|xhslink\.com)$/.test(hostname);
  } catch {
    return false;
  }
}

function extractUrl(input) {
  const m = String(input || '').match(/https?:\/\/[^\s，。、"'<>]+/);
  return m ? m[0] : '';
}

function send(channel, payload) {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send(channel, payload);
}

const roundLimit = () => (config.round.single ? 1 : config.round.limitEnabled ? config.round.limitCount : 0);

function pushStatus() {
  send('status', {
    listening,
    noData: listening && !stats.netFrames && !stats.domComments && Date.now() - listenStartedAt > 15000,
    ended: listening && liveEnded,
    liveOpen: !!(liveWin && !liveWin.isDestroyed()),
    ...stats,
    round: { batch: round.batch, printed: round.printed, limit: roundLimit(), nextAt: round.nextAt },
    page: liveWin && !liveWin.isDestroyed() ? { url: liveWin.webContents.getURL(), title: liveWin.webContents.getTitle() } : null,
    seq: config.seq.mode === 'round' ? counters.roundSeq : counters.serial,
    orders: { ...orderStats, fans: fanStore.count() },
  });
}

const today = () => new Date().toLocaleDateString('sv');

function nextSeq() {
  if (config.seq.mode === 'round') {
    counters.roundSeq++;
  } else {
    if (config.seq.autoReset === 'daily' && counters.serialDay !== today()) counters.serial = 0;
    counters.serialDay = today();
    counters.serial++;
  }
  store.saveState(counters);
  return config.seq.mode === 'round' ? counters.roundSeq : counters.serial;
}

function resetSeq() {
  counters.serial = 0;
  counters.roundSeq = 0;
  store.saveState(counters);
}

const newRound = (batch) => ({ batch, printed: 0, buyers: new Set(), nextAt: null });

function scheduleQuick() {
  clearTimeout(quickTimer);
  round.nextAt = null;
  if (listening && config.round.quickEnabled) {
    const ms = config.round.quickSeconds * 1000;
    round.nextAt = Date.now() + ms;
    quickTimer = setTimeout(nextRound, ms);
  }
}

function nextRound() {
  counters.batch = round.batch + 1;
  counters.roundSeq = 0;
  store.saveState(counters);
  round = newRound(counters.batch);
  scheduleQuick();
  pushStatus();
}

// Decides whether a matched comment gets printed, applying 防多打 and the round limit.
function printDecision(comment, buyer) {
  if (!config.autoPrint) return 'manual';
  const now = Date.now();
  const last = lastPrintedAt.get(buyer);
  if (config.antiDup.enabled && last && now - last < config.antiDup.seconds * 1000) return 'dup';
  const limit = roundLimit();
  if (limit) {
    if (round.buyers.has(buyer)) return 'roundDup';
    if (round.buyers.size >= limit) return 'limit';
    round.buyers.add(buyer);
  }
  lastPrintedAt.delete(buyer);
  lastPrintedAt.set(buyer, now);
  prune(lastPrintedAt, 86400000, now);
  round.printed++;
  return 'queued';
}

function debugLog(kind, data, max = 4000) {
  if (!config.debug) return;
  fs.appendFile(debugLogPath(), `${new Date().toISOString()} [${kind}] ${String(data).slice(0, max)}\n`, () => {});
}

const maskPhones = (s) => s.replace(/(?<!\d)(1[3-9]\d)\d{4}(\d{4})(?!\d)/g, '$1****$2');

// Strip the Electron/app tokens so 小红书 serves the normal desktop web page.
function browserUserAgent() {
  const version = app.getVersion();
  return app.userAgentFallback
    .split(' ')
    .filter((t) => !t.startsWith('Electron/') && !t.endsWith('/' + version))
    .join(' ');
}

function validTime(v) {
  let n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n < 1e11) n *= 1000;
  return Math.abs(n - Date.now()) < 86400000 ? n : null;
}

function prune(map, ttl, now) {
  for (const [k, t] of map) {
    if (now - t < ttl) break;
    map.delete(k);
  }
}

function isDuplicate(msgId, key) {
  const now = Date.now();
  prune(seenIds, 3600000, now);
  prune(recentText, 10000, now);
  if (msgId) {
    if (seenIds.has(msgId)) return true;
    seenIds.set(msgId, now);
  }
  if (recentText.has(key)) return true;
  recentText.set(key, now);
  return false;
}

function printOptions(template) {
  const active = config.templates.find((t) => t.id === config.activeTemplateId) || config.templates[0];
  return { deviceName: config.print.deviceName, template: template || active };
}

const printData = (c) => ({
  seq: c.seq,
  batch: c.batch,
  nickname: c.nickname,
  userId: c.userId,
  content: c.content,
  matched: c.matched,
  time: c.time,
});

function queuePrint(comment) {
  printer
    .enqueue(printData(comment), printOptions())
    .then(() => send('print-result', { id: comment.id, ok: true }))
    .catch((err) => send('print-result', { id: comment.id, ok: false, error: err.message }));
}

function onComment(c) {
  const nickname = String(c.nickname || '').trim().slice(0, 100);
  const content = String(c.content || '').trim().slice(0, 500);
  if (!nickname || !content) return;
  const isTest = c.source === 'test';
  const key = nickname + '\u0001' + content;

  if (!isTest) {
    if (!listening) return;
    const mode = config.sourceMode;
    if (mode === 'net' && c.source === 'dom') return;
    if (mode === 'dom' && c.source === 'net') return;
    if (c.source === 'net') lastNetCommentAt = Date.now();
    // In auto mode the page's comment list is only a fallback for when network parsing finds nothing.
    if (mode === 'auto' && c.source === 'dom' && Date.now() - lastNetCommentAt < 60000) return;
    if (isDuplicate(c.msgId, key)) return;
    stats[c.source === 'net' ? 'netComments' : 'domComments']++;
  }

  const parsedTime = validTime(c.time);
  const comment = {
    id: ++seq,
    seq: null,
    nickname,
    userId: c.userId ? String(c.userId).slice(0, 60) : null,
    content,
    time: parsedTime || Date.now(),
    source: c.source,
    matched: null,
    matchedBy: null,
    batch: null,
    printStatus: null,
  };
  const match = matchComment(content, config);
  if (match) {
    comment.matched = match.value;
    comment.matchedBy = match.label;
    comment.batch = round.batch;
    if (!isTest && parsedTime && parsedTime < listenStartedAt - 30000) comment.printStatus = 'history';
    else comment.printStatus = printDecision(comment, comment.userId || nickname);
    if (comment.printStatus === 'queued') comment.seq = nextSeq();
    pushStatus();
  }
  send('comment', comment);
  if (comment.printStatus === 'queued') queuePrint(comment);
}

// Shows the fan card when a viewer with saved orders enters; each fan is announced at most once per 10 minutes.
// Returns whether a fan was found, so the 模拟进场 button can say when nobody matched.
function onJoin(j) {
  const isTest = j.source === 'test';
  if (!isTest) {
    if (!listening) return false;
    const mode = config.sourceMode;
    if (mode === 'net' && j.source === 'dom') return false;
    if (mode === 'dom' && j.source === 'net') return false;
    if (mode === 'auto' && j.source === 'dom' && Date.now() - lastNetCommentAt < 60000) return false;
  }
  const nickname = String(j.nickname || '').trim().slice(0, 100);
  const fan = fanStore.find({ userId: j.userId, redId: j.redId, nickname });
  if (!fan) return false;
  const now = Date.now();
  prune(recentJoins, 600000, now);
  if (!isTest && recentJoins.has(fan.id)) return true;
  recentJoins.delete(fan.id);
  recentJoins.set(fan.id, now);
  send('fan-enter', { ...profile(fan, config.fans), enteredAt: now, test: isTest });
  return true;
}

function ingestText(text) {
  const xhs = extractXhs(text);
  // Only comments parsed from the network (onComment sets lastNetCommentAt) switch off the page-list
  // fallback; frames that parse to nothing must not, or a changed frame layout silences both sources.
  if (xhs && config.debug && !Array.isArray(JSON.parse(text).b?.d?.b)) debugLog('frame non-array', text);
  for (const c of xhs?.comments || extractComments(text)) onComment({ ...c, source: 'net' });
  for (const { raw, ...j } of xhs?.joins || []) {
    debugLog('join', JSON.stringify(raw));
    onJoin({ ...j, source: 'net' });
  }
}

function decodeBinary(buf) {
  const raw = buf.toString('utf8');
  if (raw.includes('{"')) return raw;
  for (const fn of [zlib.gunzipSync, zlib.inflateSync, zlib.brotliDecompressSync, zlib.inflateRawSync]) {
    try {
      const out = fn(buf).toString('utf8');
      if (out.includes('{')) return out;
    } catch {}
  }
  return null;
}

function handleWsFrame(resp) {
  if (!listening) return;
  stats.netFrames++;
  let text = null;
  if (resp.opcode === 1) text = resp.payloadData;
  else if (resp.opcode === 2) text = decodeBinary(Buffer.from(resp.payloadData, 'base64'));
  debugLog(`ws op=${resp.opcode}`, text ?? resp.payloadData);
  if (!text) return;
  // Frames come from the 小红书 page; one unexpected layout must not stop capture mid-live.
  try {
    ingestText(text);
  } catch (err) {
    console.error('frame parse failed', err);
    debugLog('frame error', `${err.stack}\n${text}`);
  }
}

function attachDebugger(wc, onMessage) {
  const dbg = wc.debugger;
  try {
    dbg.attach('1.3');
  } catch (err) {
    console.error('debugger attach failed', err);
    return;
  }
  dbg.on('message', (_e, method, params) => onMessage(method, params, dbg));
  dbg.sendCommand('Network.enable').catch((err) => console.error('Network.enable failed', err));
}

function onOrderResponse(url, text) {
  const list = extractOrders(text);
  if (list.length || /order|package|trade/i.test(url)) debugLog(`order ${url}`, maskPhones(text), 20000);
  if (!list.length) return;
  orderStats.lastSyncAt = Date.now();
  orderStats.seen += list.length;
  if (fanStore.addOrders(list)) send('fans-updated');
}

// Reads JSON responses from 小红书 hosts once they finish loading and looks for orders in them.
function watchOrderResponses(wc) {
  const pending = new Map();
  attachDebugger(wc, (method, params, dbg) => {
    if (method === 'Network.responseReceived') {
      const { url, mimeType } = params.response;
      if (/json/i.test(mimeType) && isXhsUrl(url)) pending.set(params.requestId, url);
    } else if (method === 'Network.loadingFinished' && pending.has(params.requestId)) {
      const url = pending.get(params.requestId);
      pending.delete(params.requestId);
      dbg
        .sendCommand('Network.getResponseBody', { requestId: params.requestId })
        .then(({ body, base64Encoded }) => onOrderResponse(url, base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body))
        .catch(() => {});
    } else if (method === 'Network.loadingFailed') {
      pending.delete(params.requestId);
    }
  });
}

function createOrderWindow() {
  orderWin = new BrowserWindow({
    width: 1280,
    height: 860,
    title: '千帆订单（在此登录并打开订单管理）',
    autoHideMenuBar: true,
    show: false,
    webPreferences: { partition: 'persist:xhs', contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  const wc = orderWin.webContents;
  wc.setUserAgent(browserUserAgent());
  wc.setWindowOpenHandler(({ url }) => {
    if (isXhsUrl(url)) wc.loadURL(url);
    else if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  watchOrderResponses(wc);
  orderWin.on('close', (e) => {
    e.preventDefault();
    orderWin.hide();
  });
  orderWin.on('closed', () => {
    orderWin = null;
  });
}

function loadOrderPage(url = config.orders.url) {
  if (!orderWin || orderWin.isDestroyed()) createOrderWindow();
  orderWin.loadURL(url).catch((err) => {
    if (!/ERR_ABORTED/.test(err.message)) send('error', `打开订单页面失败：${err.message}`);
  });
}

// Reloads the saved order page on a timer, but not while the user has the window open in front of them.
function scheduleOrders() {
  clearTimeout(orderTimer);
  if (!config.orders.enabled || !config.orders.url) return;
  orderTimer = setTimeout(() => {
    if (!orderWin || orderWin.isDestroyed() || !orderWin.isVisible()) loadOrderPage();
    scheduleOrders();
  }, config.orders.refreshSeconds * 1000);
}

function createLiveWindow() {
  liveWin = new BrowserWindow({
    width: 1200,
    height: 800,
    title: '小红书直播间（在此登录）',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      partition: 'persist:xhs',
      preload: path.join(__dirname, 'capture-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Keeps the page's timers and comment list running while the window is hidden.
      backgroundThrottling: false,
    },
  });
  const wc = liveWin.webContents;
  wc.setUserAgent(browserUserAgent());
  // The stream plays in the background; only let it make sound while the window is visible.
  wc.setAudioMuted(true);
  liveWin.on('show', () => wc.setAudioMuted(false));
  liveWin.on('hide', () => wc.setAudioMuted(true));
  wc.setWindowOpenHandler(({ url }) => {
    if (isXhsUrl(url)) wc.loadURL(url);
    else if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  attachDebugger(wc, (method, params) => {
    if (method === 'Network.webSocketFrameReceived') handleWsFrame(params.response);
  });
  wc.on('render-process-gone', (_e, details) => send('error', `直播页面崩溃（${details.reason}），请重新开始监听`));
  // The 小红书 page may call window.close(); hide instead so capture keeps running.
  liveWin.on('close', (e) => {
    e.preventDefault();
    liveWin.hide();
    send('error', '直播窗口已隐藏，仍在后台监听。点“显示直播窗口”可重新打开');
  });
  liveWin.on('closed', () => {
    liveWin = null;
    openedUrl = '';
    listening = false;
    scheduleQuick();
    pushStatus();
  });
}

function checkedUrl(input) {
  const url = extractUrl(input);
  if (!isXhsUrl(url)) throw new Error('请粘贴小红书直播间或千帆直播中控台链接（xiaohongshu.com / xhslink.com）');
  return url;
}

function openPage(url, { force = false, show = false } = {}) {
  if (!liveWin || liveWin.isDestroyed()) createLiveWindow();
  if (force || url !== openedUrl) {
    openedUrl = url;
    liveEnded = false;
    liveWin.loadURL(url).catch((err) => {
      if (!/ERR_ABORTED/.test(err.message)) send('error', `打开页面失败：${err.message}`);
    });
  }
  if (show) {
    liveWin.show();
    liveWin.focus();
  }
}

// Loads the room in the hidden window; comments are captured without showing it.
function startListening(input) {
  const url = checkedUrl(input);
  openPage(url);
  listening = true;
  listenStartedAt = Date.now();
  lastNetCommentAt = 0;
  if (config.seq.autoReset === 'onStart') resetSeq();
  Object.assign(stats, { netFrames: 0, netComments: 0, domComments: 0 });
  scheduleQuick();
  pushStatus();
}

function createMainWindow() {
  mainWin = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1280,
    minHeight: 720,
    title: '弹幕打单助手',
    autoHideMenuBar: true,
    // macOS keeps its traffic-light buttons inset at the top left; Windows draws its controls over our title bar.
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 14 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#ffffff', symbolColor: '#4e5969', height: 36 } }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWin.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWin.on('closed', () => {
    mainWin = null;
    if (liveWin && !liveWin.isDestroyed()) liveWin.destroy();
    if (orderWin && !orderWin.isDestroyed()) orderWin.destroy();
  });
}

function registerIpc() {
  ipcMain.handle('config:get', () => config);
  ipcMain.handle('config:save', (_e, next) => {
    const prev = config.round;
    const prevOrders = config.orders;
    config = store.sanitize(next);
    store.save(config);
    if (prev.quickEnabled !== config.round.quickEnabled || prev.quickSeconds !== config.round.quickSeconds) scheduleQuick();
    if (JSON.stringify(prevOrders) !== JSON.stringify(config.orders)) {
      if (config.orders.enabled && config.orders.url && !prevOrders.enabled) loadOrderPage();
      scheduleOrders();
    }
    pushStatus();
    return config;
  });
  ipcMain.handle('fans:list', (_e, query) => fanStore.list(String(query || '').slice(0, 100), config.fans));
  ipcMain.handle('orders:open', () => {
    if (!orderWin || orderWin.isDestroyed() || !orderWin.webContents.getURL()) loadOrderPage(config.orders.url || 'https://ark.xiaohongshu.com/');
    orderWin.show();
    orderWin.focus();
  });
  ipcMain.handle('orders:save-page', () => {
    const url = orderWin && !orderWin.isDestroyed() ? orderWin.webContents.getURL() : '';
    if (!isXhsUrl(url)) throw new Error('订单窗口没有打开千帆页面，请先点“打开千帆订单页”');
    config = store.sanitize({ ...config, orders: { ...config.orders, url, enabled: true } });
    store.save(config);
    scheduleOrders();
    pushStatus();
    return config.orders;
  });
  ipcMain.handle('orders:sync', () => {
    if (!config.orders.url) throw new Error('还没有保存订单页面');
    loadOrderPage();
    scheduleOrders();
  });
  ipcMain.handle('join:simulate', (_e, j) => onJoin({ nickname: j?.nickname, source: 'test' }));
  ipcMain.handle('round:next', () => nextRound());
  ipcMain.handle('seq:reset', () => {
    resetSeq();
    pushStatus();
  });
  ipcMain.handle('printers:list', async () => {
    const list = await mainWin.webContents.getPrintersAsync();
    return list.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: !!p.isDefault }));
  });
  ipcMain.handle('live:start', (_e, input) => startListening(input));
  ipcMain.handle('live:open', (_e, input) => openPage(checkedUrl(input), { force: true, show: true }));
  ipcMain.handle('room:check', (_e, input) => checkedUrl(input));
  ipcMain.handle('live:stop', () => {
    listening = false;
    scheduleQuick();
    pushStatus();
  });
  ipcMain.handle('live:show', () => {
    if (liveWin && !liveWin.isDestroyed()) {
      liveWin.show();
      liveWin.focus();
    }
  });
  ipcMain.handle('comment:simulate', (_e, c) =>
    onComment({ nickname: c?.nickname, userId: c?.userId, content: c?.content, source: 'test' }),
  );
  ipcMain.handle('print:test', (_e, draft) =>
    printer.enqueue(
      { seq: 1, batch: round.batch, nickname: '测试用户', userId: '95000000000', content: '扣1', matched: '1', time: Date.now() },
      printOptions(draft ? store.sanitizeTemplate(draft) : null),
    ),
  );
  ipcMain.handle('print:reprint', (_e, c) => {
    const text = (v, max) => (v == null || v === '' ? null : String(v).slice(0, max));
    const seqNo = Number(c?.seq) > 0 ? Number(c.seq) : nextSeq();
    return printer
      .enqueue(
        {
          seq: seqNo,
          batch: Number(c?.batch) > 0 ? Number(c.batch) : round.batch,
          nickname: text(c?.nickname, 100),
          userId: text(c?.userId, 60),
          content: text(c?.content, 500),
          matched: text(c?.matched, 200),
          time: Number(c?.time) || Date.now(),
        },
        printOptions(),
      )
      .then(() => seqNo);
  });
  ipcMain.handle('app:info', () => ({ debugLogPath: debugLogPath(), version: app.getVersion() }));
  ipcMain.handle('app:open-debug-log', () => {
    if (fs.existsSync(debugLogPath())) shell.showItemInFolder(debugLogPath());
  });

  ipcMain.handle('capture:selectors', () => config.domSelectors);
  ipcMain.on('capture:ended', (e, value) => {
    if (liveWin && !liveWin.isDestroyed() && e.sender === liveWin.webContents) {
      liveEnded = !!value;
      pushStatus();
    }
  });
  ipcMain.on('capture:comment', (e, c) => {
    if (liveWin && !liveWin.isDestroyed() && e.sender === liveWin.webContents) {
      debugLog('dom', JSON.stringify(c));
      onComment({ nickname: c?.nickname, content: c?.content, source: 'dom' });
    }
  });
  ipcMain.on('capture:join', (e, j) => {
    if (liveWin && !liveWin.isDestroyed() && e.sender === liveWin.webContents) {
      debugLog('dom join', JSON.stringify(j));
      onJoin({ nickname: j?.nickname, source: 'dom' });
    }
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWin) {
      if (mainWin.isMinimized()) mainWin.restore();
      mainWin.focus();
    }
  });
  app.whenReady().then(() => {
    config = store.load();
    counters = store.loadState();
    fanStore = createFanStore(path.join(app.getPath('userData'), 'fans.json'));
    round = newRound(counters.batch);
    registerIpc();
    createMainWindow();
    if (config.orders.enabled && config.orders.url) loadOrderPage();
    scheduleOrders();
    setInterval(pushStatus, 1000);
  });
  app.on('before-quit', () => fanStore?.flush());
  app.on('window-all-closed', () => app.quit());
}
