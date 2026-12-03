// `api` is the global exposed by preload.js through contextBridge.
const $ = (s) => document.querySelector(s);

const RULE_TYPES = [
  ['contains', '包含'],
  ['equals', '完全等于'],
  ['startsWith', '开头是'],
  ['regex', '正则表达式'],
  ['exclude', '排除（包含则不打印）'],
];
const STATUS_TEXT = {
  queued: ['打印中', 'st-warn'],
  printed: ['已打印', 'st-ok'],
  failed: ['打印失败', 'st-err'],
  dup: ['防多打未打印', 'st-muted'],
  roundDup: ['本轮已扣过', 'st-muted'],
  limit: ['超出限量', 'st-muted'],
  history: ['历史弹幕', 'st-muted'],
  manual: ['未自动打印', 'st-muted'],
};
const MAX_ROWS = 2000;

let config;
let saveTimer;
let listening = false;
const comments = [];
const rowsById = new Map();
const filter = { seg: 'all', nick: '' };

function errText(err) {
  return String(err?.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

let toastTimer;
function toast(msg) {
  const node = $('#toast');
  node.textContent = msg;
  node.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.add('hidden'), 3000);
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await api.saveConfig(config);
    } catch (err) {
      toast('保存设置失败：' + errText(err));
    }
  }, 300);
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const c of children) node.append(c);
  return node;
}

let modalOk = null;
// onOk may return false (or a promise of false) to keep the dialog open.
function openModal(title, body, { okText = '确定', onOk = null, cancel = false, wide = false } = {}) {
  $('#modal-title').textContent = title;
  $('#modal-body').replaceChildren(...body);
  $('#modal-ok').textContent = okText;
  $('#modal-cancel').classList.toggle('hidden', !cancel);
  document.querySelector('.modal-box').classList.toggle('wide', wide);
  modalOk = onOk;
  $('#modal').classList.remove('hidden');
}
const closeModal = () => $('#modal').classList.add('hidden');

/* ---------- live rooms ---------- */

let lastPage = null;
const XHS_PAGE = /^https?:\/\/([^/]+\.)?(xiaohongshu\.com|xhslink\.com)\//;
const samePage = (a, b) => {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.origin + x.pathname === y.origin + y.pathname;
  } catch {
    return false;
  }
};
const activeRoom = () => config.rooms.find((r) => r.id === config.activeRoomId) || null;

function renderRooms() {
  const select = $('#room-select');
  if (!config.rooms.length) {
    select.replaceChildren(el('option', { value: '', textContent: '请先添加直播间' }));
    return;
  }
  select.replaceChildren(...config.rooms.map((r) => el('option', { value: r.id, textContent: r.name })));
  select.value = config.activeRoomId;
}

function addRoom(name, url) {
  const existing = config.rooms.find((r) => samePage(r.url, url));
  if (existing) {
    config.activeRoomId = existing.id;
    toast(`已经保存过：${existing.name}`);
  } else {
    const room = { id: 'room' + Date.now().toString(36), name: (name || '').trim().slice(0, 40) || `直播间${config.rooms.length + 1}`, url };
    config.rooms.push(room);
    config.activeRoomId = room.id;
    toast(`已保存直播间：${room.name}`);
  }
  renderRooms();
  save();
}

function pageName(title) {
  return String(title || '').replace(/\s*[-|｜_]\s*小红书.*$/, '').trim().slice(0, 40);
}

async function saveCurrentPage() {
  if (!lastPage || !XHS_PAGE.test(lastPage.url)) {
    toast('直播窗口没有打开小红书页面');
    return false;
  }
  addRoom(pageName(lastPage.title), lastPage.url);
  return true;
}

function openAddRoom() {
  const name = el('input', { type: 'text', placeholder: '例如：店铺名 / 主播名（可不填）', maxLength: 40 });
  const link = el('input', { type: 'text', placeholder: '粘贴直播间链接或分享文本' });
  const openBtn = (text, url) => {
    const b = el('button', { className: 'small', textContent: text });
    b.onclick = () => api.openLive(url).catch((err) => toast(errText(err)));
    return b;
  };
  const savePage = el('button', { className: 'small primary', textContent: '保存当前页面' });
  savePage.onclick = async () => {
    if (await saveCurrentPage()) closeModal();
  };
  openModal(
    '添加直播间',
    [
      el('div', { className: 'mrow' }, [el('span', { textContent: '名称' }), name]),
      el('div', { className: 'mrow' }, [el('span', { textContent: '直播间链接' }), link]),
      el('div', { className: 'msec' }, [
        el('div', { textContent: '没有链接？在弹出的窗口里登录账号，打开你的直播间或千帆直播中控台，再点“保存当前页面”。登录状态会保留，之后开启自动打印都在后台进行，不会再弹出窗口。' }),
        el('div', { className: 'mbtns' }, [
          openBtn('打开小红书网页版', 'https://www.xiaohongshu.com/explore'),
          openBtn('打开千帆商家后台', 'https://ark.xiaohongshu.com/'),
          savePage,
        ]),
      ]),
    ],
    {
      okText: '保存链接',
      cancel: true,
      wide: true,
      onOk: async () => {
        try {
          addRoom(name.value, await api.checkRoomUrl(link.value));
          return true;
        } catch (err) {
          toast(errText(err));
          return false;
        }
      },
    },
  );
  link.focus();
}

function openManageRooms() {
  const list = el('div');
  const render = () => {
    list.replaceChildren();
    if (!config.rooms.length) list.append(el('p', { className: 'muted', textContent: '还没有保存的直播间。' }));
    for (const room of config.rooms) {
      const name = el('input', { type: 'text', value: room.name, maxLength: 40 });
      name.oninput = () => {
        room.name = name.value;
        renderRooms();
        save();
      };
      const open = el('a', { className: 'link', textContent: '打开' });
      open.onclick = () => api.openLive(room.url).catch((err) => toast(errText(err)));
      const del = el('a', { className: 'link', textContent: '删除' });
      del.onclick = () => {
        if (!confirm(`删除直播间“${room.name}”？`)) return;
        config.rooms = config.rooms.filter((r) => r !== room);
        if (config.activeRoomId === room.id) config.activeRoomId = config.rooms[0]?.id || '';
        renderRooms();
        render();
        save();
      };
      list.append(el('div', { className: 'room-row' }, [name, el('span', { className: 'url', textContent: room.url, title: room.url }), open, del]));
    }
  };
  render();
  openModal('管理直播间', [list], { wide: true });
}

const getPath = (obj, p) => p.split('.').reduce((o, k) => o?.[k], obj);
function setPath(obj, p, v) {
  const keys = p.split('.');
  const last = keys.pop();
  keys.reduce((o, k) => o[k], obj)[last] = v;
}

// Binds every [data-bind="a.b.c"] control to the matching config path.
function bindPaths(root = document) {
  root.querySelectorAll('[data-bind]').forEach((node) => {
    const p = node.dataset.bind;
    const v = getPath(config, p);
    const isToggle = node.type === 'checkbox' || node.type === 'radio';
    if (node.type === 'checkbox') node.checked = !!v;
    else if (node.type === 'radio') node.checked = node.value === v;
    else node.value = v ?? '';
    node.addEventListener(isToggle || node.tagName === 'SELECT' ? 'change' : 'input', () => {
      let val = node.type === 'checkbox' ? node.checked : node.value;
      if (node.type === 'number') {
        if (node.value === '' || !Number.isFinite(Number(node.value))) return;
        val = Number(node.value);
      }
      setPath(config, p, val);
      save();
    });
  });
}

function renderRules() {
  const box = $('#rules');
  box.replaceChildren();
  config.rules.forEach((rule, i) => {
    const enabled = el('input', { type: 'checkbox', checked: rule.enabled, title: '启用' });
    enabled.onchange = () => { rule.enabled = enabled.checked; save(); };
    const type = el('select');
    for (const [v, label] of RULE_TYPES) type.append(el('option', { value: v, textContent: label, selected: v === rule.type }));
    type.onchange = () => { rule.type = type.value; save(); };
    const pattern = el('input', { type: 'text', value: rule.pattern, placeholder: '关键词' });
    pattern.oninput = () => { rule.pattern = pattern.value; save(); };
    const del = el('button', { className: 'del', textContent: '×', title: '删除' });
    del.onclick = () => { config.rules.splice(i, 1); renderRules(); save(); };
    box.append(el('div', { className: 'rule-row' }, [enabled, type, pattern, del]));
  });
  if (!config.rules.length) box.append(el('p', { className: 'muted', textContent: '暂无其他规则。' }));
}

async function loadPrinters() {
  const select = $('#print-device');
  let printers = [];
  try {
    printers = await api.listPrinters();
  } catch (err) {
    toast('读取打印机失败：' + errText(err));
  }
  select.replaceChildren(el('option', { value: '', textContent: '系统默认打印机' }));
  for (const p of printers) {
    select.append(el('option', { value: p.name, textContent: p.displayName + (p.isDefault ? '（默认）' : '') }));
  }
  if (config.print.deviceName && !printers.some((p) => p.name === config.print.deviceName)) {
    select.append(el('option', { value: config.print.deviceName, textContent: config.print.deviceName + '（未连接）' }));
  }
  select.value = config.print.deviceName;
}

function renderTemplateSelect() {
  const select = $('#print-template');
  select.replaceChildren(...config.templates.map((t) => el('option', { value: t.id, textContent: t.name })));
  select.value = config.activeTemplateId;
}

async function testPrint(tpl) {
  try {
    await api.testPrint(tpl);
    toast('测试小票已发送到打印机');
  } catch (err) {
    toast('测试打印失败：' + errText(err));
  }
}

function openTemplateEditor() {
  TemplateEditor.open({
    templates: config.templates,
    currentId: config.activeTemplateId,
    toast,
    onTest: testPrint,
    onSave: async (templates) => {
      clearTimeout(saveTimer);
      try {
        const saved = await api.saveConfig({ ...config, templates });
        config.templates = saved.templates;
        config.activeTemplateId = saved.activeTemplateId;
        renderTemplateSelect();
        toast('模板已保存');
        return true;
      } catch (err) {
        toast('保存模板失败：' + errText(err));
        return false;
      }
    },
  });
}

function showPage(name) {
  document.querySelectorAll('.nav').forEach((n) => n.classList.toggle('active', n.dataset.page === name));
  $('#page-print').classList.toggle('hidden', name !== 'print');
  $('#editor').classList.toggle('hidden', name !== 'template');
  $('#page-settings').classList.toggle('hidden', name !== 'settings');
  $('#page-fans').classList.toggle('hidden', name !== 'fans');
  if (name === 'template') openTemplateEditor();
  if (name === 'fans') FansPage.refresh();
}

/* ---------- comment table ---------- */

const pad = (n) => String(n).padStart(2, '0');
function fullTime(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

const passes = (c) =>
  (filter.seg === 'all' || (filter.seg === 'hit' ? !!c.matched : !c.matched)) && (!filter.nick || c.nickname.includes(filter.nick));

function statusCell(c) {
  if (!c.matched) return el('span', { className: 'st-muted', textContent: '未扣中' });
  const [text, cls] = STATUS_TEXT[c.printStatus] || ['', ''];
  return el('span', { className: cls, textContent: text });
}

function buildRow(c) {
  const nick = el('td', { className: 'nick', textContent: c.nickname, title: c.userId ? `ID：${c.userId}` : '' });
  if (c.source === 'test') nick.append(el('span', { className: 'tag test', textContent: '模拟' }));
  const matched = el('td');
  if (c.matched) matched.append(el('span', { className: 'tag hit', textContent: c.matched, title: c.matchedBy || '' }));
  else matched.textContent = '-';
  const ops = el('td');
  if (c.matched) {
    const btn = el('a', { className: 'link', textContent: '补打' });
    btn.onclick = () => reprint(c);
    ops.append(btn);
  }
  return el('tr', { className: c.matched ? 'hit' : '' }, [
    el('td', { className: 'seq', textContent: c.seq ? '#' + c.seq : '-' }),
    nick,
    el('td', { className: 'content', textContent: c.content }),
    matched,
    el('td', { textContent: c.batch ? `第${c.batch}轮` : '-' }),
    el('td', { textContent: fullTime(c.time) }),
    el('td', { className: 'status' }, [statusCell(c)]),
    ops,
  ]);
}

function refreshRow(c) {
  const row = rowsById.get(c.id);
  if (!row) return;
  row.querySelector('.seq').textContent = c.seq ? '#' + c.seq : '-';
  row.querySelector('.status').replaceChildren(statusCell(c));
}

async function reprint(c) {
  try {
    c.seq = await api.reprint(c);
    c.printStatus = 'printed';
    refreshRow(c);
    toast('已补打：' + c.nickname);
  } catch (err) {
    toast('补打失败：' + errText(err));
  }
}

function updateCounts() {
  $('#cnt-total').textContent = comments.length;
  $('#cnt-hit').textContent = comments.filter((c) => c.matched).length;
  $('#empty').classList.toggle('hidden', rowsById.size > 0);
}

function renderTable() {
  rowsById.clear();
  const rows = [];
  for (let i = comments.length - 1; i >= 0; i--) {
    const c = comments[i];
    if (!passes(c)) continue;
    const row = buildRow(c);
    rowsById.set(c.id, row);
    rows.push(row);
  }
  $('#rows').replaceChildren(...rows);
  updateCounts();
}

function addComment(c) {
  comments.push(c);
  if (comments.length > MAX_ROWS) {
    const old = comments.shift();
    rowsById.get(old.id)?.remove();
    rowsById.delete(old.id);
  }
  if (passes(c)) {
    const row = buildRow(c);
    rowsById.set(c.id, row);
    $('#rows').prepend(row);
  }
  updateCounts();
}

function onPrintResult({ id, ok, error }) {
  const c = comments.find((x) => x.id === id);
  if (!c) return;
  c.printStatus = ok ? 'printed' : 'failed';
  refreshRow(c);
  if (!ok) toast('打印失败：' + error);
}

function onStatus(s) {
  listening = s.listening;
  lastPage = s.page;
  const unsaved = !!s.page && XHS_PAGE.test(s.page.url) && !config.rooms.some((r) => samePage(r.url, s.page.url));
  $('#save-page-row').classList.toggle('hidden', !unsaved);
  $('#save-page-gap').classList.toggle('hidden', !unsaved);
  const st = $('#live-status');
  const warn = s.ended ? '直播已结束' : s.noData ? '未收到直播数据' : '';
  st.textContent = warn || (s.listening ? '后台监听中' : s.liveOpen ? '已暂停' : '未连接');
  st.className = 'state ' + (warn ? 'err' : s.listening ? 'on' : 'off');
  st.title = s.ended ? '这个直播间当前没有在直播' : s.noData ? '可能需要登录，点“显示直播窗口”查看页面' : '';
  const toggle = $('#btn-toggle');
  toggle.textContent = s.listening ? '停止自动打印' : '开启自动打印';
  toggle.className = (s.listening ? 'danger' : 'primary') + ' big';
  $('#st-frames').textContent = s.netFrames;
  $('#st-net').textContent = s.netComments;
  $('#st-dom').textContent = s.domComments;
  $('#st-seq').textContent = s.seq;
  $('#rb-batch').textContent = s.round.batch;
  $('#rb-printed').textContent = s.round.printed;
  $('#rb-printed').classList.toggle('full', !!s.round.limit && s.round.printed >= s.round.limit);
  $('#rb-limit').textContent = s.round.limit || '不限';
  $('#rb-next').textContent = s.round.nextAt ? `${Math.max(0, Math.ceil((s.round.nextAt - Date.now()) / 1000))} 秒后自动下一轮` : '';
  FansPage.onStatus(s.orders);
}

/* ---------- wiring ---------- */

function bindSettings() {
  renderRooms();
  $('#room-select').addEventListener('change', async () => {
    config.activeRoomId = $('#room-select').value;
    save();
    const room = activeRoom();
    if (listening && room) {
      try {
        await api.startLive(room.url);
        toast(`已切换到：${room.name}`);
      } catch (err) {
        toast(errText(err));
      }
    }
  });
  bindPaths();
  const device = $('#print-device');
  device.addEventListener('change', () => {
    config.print.deviceName = device.value;
    save();
  });
  renderTemplateSelect();
  $('#print-template').addEventListener('change', () => {
    config.activeTemplateId = $('#print-template').value;
    save();
  });
}

function boundInput(path, placeholder) {
  const input = el('input', { type: 'text', placeholder });
  input.dataset.bind = path;
  return input;
}

function bindActions() {
  document.querySelectorAll('.nav').forEach((n) => (n.onclick = () => showPage(n.dataset.page)));
  $('#btn-toggle').onclick = async () => {
    try {
      if (listening) {
        await api.stopLive();
      } else if (!activeRoom()) {
        openAddRoom();
      } else {
        await api.startLive(activeRoom().url);
        toast(`已开启自动打印，正在后台抓取「${activeRoom().name}」的弹幕`);
      }
    } catch (err) {
      toast(errText(err));
    }
  };
  $('#btn-show').onclick = () => api.showLive();
  $('#btn-add-room').onclick = openAddRoom;
  $('#btn-manage-rooms').onclick = openManageRooms;
  $('#btn-save-page').onclick = saveCurrentPage;
  $('#btn-edit-template').onclick = () => showPage('template');
  $('#btn-test-print').onclick = () => testPrint();
  $('#btn-reset-seq').onclick = async () => {
    if (!confirm('把序号重置为从 1 开始？')) return;
    await api.resetSeq();
    toast('序号已重置，下一单从 1 开始');
  };
  $('#btn-seq-rule').onclick = () => {
    const select = el('select');
    select.dataset.bind = 'seq.autoReset';
    for (const [v, t] of [['onStart', '每次开启自动打印时'], ['daily', '每天第一单'], ['never', '从不自动重置']]) {
      select.append(el('option', { value: v, textContent: t }));
    }
    openModal('流水序号自动重置', [el('p', { textContent: '流水序号在什么时候自动回到 1：' }), select]);
    bindPaths($('#modal-body'));
  };
  $('#btn-sizes').onclick = () => {
    openModal('设置尺码', [
      el('p', { textContent: '弹幕里“数字+尺码”会按这些尺码识别，例如 1 M、2XL、XL3。多个尺码用逗号隔开。' }),
      boundInput('claim.sizes', 'XS,S,M,L,XL,XXL'),
    ]);
    bindPaths($('#modal-body'));
  };
  $('#btn-keyword-help').onclick = () =>
    openModal('关键词匹配规则', [
      el('p', { textContent: '弹幕去掉关键词、空格、符号和“码/件/个/号”之后只剩一个数字，就算扣中。' }),
      el('p', { textContent: '例如关键词是“扣,要,拍”时：扣1、要 2 件、拍3个 都会识别出数字；“我扣1”因为多了“我”不会匹配，可以把“我扣”加进关键词。' }),
    ]);
  $('#modal-ok').onclick = async () => {
    if (modalOk && (await modalOk()) === false) return;
    closeModal();
  };
  $('#modal-cancel').onclick = closeModal;
  document.querySelectorAll('.tab-mini').forEach((tab) => {
    tab.onclick = () => {
      document.querySelectorAll('.tab-mini').forEach((t) => t.classList.toggle('active', t === tab));
      $('#tab-claim').classList.toggle('hidden', tab.dataset.tab !== 'claim');
      $('#tab-advanced').classList.toggle('hidden', tab.dataset.tab !== 'advanced');
    };
  });
  $('#btn-next-round').onclick = () => api.nextRound();
  $('#btn-add-rule').onclick = () => {
    config.rules.push({ id: 'r' + Date.now(), enabled: true, type: 'contains', pattern: '' });
    renderRules();
    save();
    $('#rules .rule-row:last-child input[type="text"]').focus();
  };
  $('#btn-open-log').onclick = () => api.openDebugLog();

  document.querySelectorAll('.filters .seg-btn').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('.filters .seg-btn').forEach((x) => x.classList.toggle('active', x === b));
      filter.seg = b.dataset.seg;
      renderTable();
    };
  });
  const query = () => {
    filter.nick = $('#filter-nick').value.trim();
    renderTable();
  };
  $('#btn-query').onclick = query;
  $('#filter-nick').onkeydown = (e) => e.key === 'Enter' && query();
  $('#btn-filter-reset').onclick = () => {
    $('#filter-nick').value = '';
    filter.nick = '';
    filter.seg = 'all';
    document.querySelectorAll('.filters .seg-btn').forEach((x) => x.classList.toggle('active', x.dataset.seg === 'all'));
    renderTable();
  };
  $('#btn-clear').onclick = () => {
    comments.length = 0;
    renderTable();
  };
  $('#sim').onsubmit = async (e) => {
    e.preventDefault();
    const content = $('#sim-content').value.trim();
    if (!content) return;
    await api.simulate({ nickname: $('#sim-nick').value.trim() || '测试用户', content });
    $('#sim-content').value = '';
  };
  window.addEventListener('focus', loadPrinters);
}

async function init() {
  document.body.classList.toggle('mac', api.platform === 'darwin');
  config = await api.getConfig();
  bindSettings();
  renderRules();
  bindActions();
  FansPage.init();
  renderTable();
  await loadPrinters();
  api.onComment(addComment);
  api.onPrintResult(onPrintResult);
  api.onStatus(onStatus);
  api.onError(toast);
}

init();
