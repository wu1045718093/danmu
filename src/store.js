const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const kit = require('./renderer/template.js');

const RULE_TYPES = ['contains', 'equals', 'startsWith', 'regex', 'exclude'];
const SOURCE_MODES = ['auto', 'net', 'dom'];

const CLAIM_FORMAT_KEYS = ['pure', 'symbol', 'fourDigits', 'code', 'size', 'keyword', 'contains'];
const SEQ_MODES = ['serial', 'round'];
const SEQ_RESETS = ['never', 'onStart', 'daily'];

const DEFAULTS = {
  rooms: [],
  activeRoomId: '',
  claim: {
    range: { mode: 'range', min: 1, max: 999999, decimal: true, list: '' },
    formats: { pure: true, symbol: false, fourDigits: false, code: false, size: false, keyword: true, contains: false },
    sizes: 'XS,S,M,L,XL,XXL,XXXL,2XL,3XL,均码',
    keywords: '扣,要,拍',
  },
  rules: [],
  round: { limitEnabled: false, limitCount: 100, single: false, quickEnabled: false, quickSeconds: 30 },
  antiDup: { enabled: true, seconds: 5 },
  seq: { mode: 'serial', autoReset: 'onStart' },
  ignoreCase: true,
  autoPrint: true,
  sourceMode: 'auto',
  domSelectors: { item: '', nickname: '', content: '' },
  print: { deviceName: '' },
  templates: kit.defaultTemplates(),
  activeTemplateId: 'tpl-58',
  debug: false,
  orders: { enabled: false, url: '', refreshSeconds: 60 },
  fans: {
    colors: '玫瑰金,香槟金,白金,金,银,黑,白,红,粉,蓝,绿,紫,黄',
    styles: '素圈,钻戒,对戒,开口,排钻,珍珠,编织,镶嵌,复古,简约',
    levelHigh: 500,
    levelMid: 200,
  },
};

const file = () => path.join(app.getPath('userData'), 'config.json');

const str = (v, max) => String(v ?? '').slice(0, max);
const clamp = (v, min, max, def) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
};
const num = (v, min, max, def) => {
  const n = Number(v);
  return v !== '' && v !== null && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n * 10) / 10)) : def;
};

function sanitizeElement(e, def) {
  if (!e || typeof e !== 'object') return def;
  return {
    key: def.key,
    enabled: !!e.enabled,
    x: num(e.x, -50, 300, def.x),
    y: num(e.y, -50, 500, def.y),
    width: num(e.width, 1, 300, def.width),
    fontSize: num(e.fontSize, 4, 72, def.fontSize),
    bold: !!e.bold,
    align: kit.ALIGNS.includes(e.align) ? e.align : def.align,
    overflow: kit.OVERFLOWS.includes(e.overflow) ? e.overflow : def.overflow,
    prefix: str(e.prefix, 40),
    text: str(e.text, 200),
    divider: !!e.divider,
  };
}

function sanitizeTemplate(t, i = 0) {
  const t0 = t && typeof t === 'object' ? t : {};
  const paper = { width: num(t0.paper?.width, 20, 300, 58), height: num(t0.paper?.height, 0, 500, 0) };
  const given = Array.isArray(t0.elements) ? t0.elements : [];
  return {
    id: str(t0.id, 40) || `tpl${Date.now()}${i}`,
    name: str(t0.name, 40).trim() || '未命名模板',
    paper,
    offsetX: num(t0.offsetX, -30, 30, 0),
    offsetY: num(t0.offsetY, -30, 30, 0),
    elements: kit.defaultElements(paper).map((d) => sanitizeElement(given.find((g) => g?.key === d.key), d)),
  };
}

function sanitizeTemplates(list) {
  const out = [];
  const ids = new Set();
  (Array.isArray(list) ? list : []).slice(0, 50).forEach((t, i) => {
    const tpl = sanitizeTemplate(t, i);
    if (ids.has(tpl.id)) tpl.id = `tpl${Date.now()}${i}`;
    ids.add(tpl.id);
    out.push(tpl);
  });
  return out.length ? out : kit.defaultTemplates();
}

function sanitize(input) {
  const c = input && typeof input === 'object' ? input : {};
  const s = c.domSelectors || {};
  const templates = sanitizeTemplates(c.templates ?? DEFAULTS.templates);
  const claim = c.claim || {};
  const range = claim.range || {};
  const formats = claim.formats || DEFAULTS.claim.formats;
  const round = c.round || {};
  const antiDup = c.antiDup || {};
  const seq = c.seq || {};
  const orders = c.orders || {};
  const fans = c.fans || {};
  const levelHigh = num(fans.levelHigh, 0, 99999999, DEFAULTS.fans.levelHigh);
  const min = num(range.min, 0, 99999999, DEFAULTS.claim.range.min);
  const rooms = (Array.isArray(c.rooms) ? c.rooms : [])
    .filter((r) => r && /^https?:\/\//.test(String(r.url)))
    .slice(0, 50)
    .map((r, i) => ({ id: str(r.id, 40) || `room${Date.now()}${i}`, name: str(r.name, 40).trim() || `直播间${i + 1}`, url: str(r.url, 2000) }));
  return {
    rooms,
    activeRoomId: rooms.some((r) => r.id === c.activeRoomId) ? c.activeRoomId : rooms[0]?.id || '',
    claim: {
      range: {
        mode: range.mode === 'list' ? 'list' : 'range',
        min,
        max: Math.max(min, num(range.max, 0, 99999999, DEFAULTS.claim.range.max)),
        decimal: range.decimal !== false,
        list: str(range.list, 1000),
      },
      formats: Object.fromEntries(CLAIM_FORMAT_KEYS.map((k) => [k, !!formats[k]])),
      sizes: str(claim.sizes ?? DEFAULTS.claim.sizes, 500),
      keywords: str(claim.keywords ?? DEFAULTS.claim.keywords, 500),
    },
    round: {
      limitEnabled: !!round.limitEnabled,
      limitCount: clamp(round.limitCount, 1, 100000, DEFAULTS.round.limitCount),
      single: !!round.single,
      quickEnabled: !!round.quickEnabled,
      quickSeconds: clamp(round.quickSeconds, 5, 86400, DEFAULTS.round.quickSeconds),
    },
    antiDup: { enabled: antiDup.enabled !== false, seconds: clamp(antiDup.seconds, 1, 86400, DEFAULTS.antiDup.seconds) },
    seq: {
      mode: SEQ_MODES.includes(seq.mode) ? seq.mode : 'serial',
      autoReset: SEQ_RESETS.includes(seq.autoReset) ? seq.autoReset : 'onStart',
    },
    rules: (Array.isArray(c.rules) ? c.rules : DEFAULTS.rules).slice(0, 200).map((r, i) => ({
      id: str(r?.id || `r${Date.now()}${i}`, 40),
      enabled: r?.enabled !== false,
      type: RULE_TYPES.includes(r?.type) ? r.type : 'contains',
      pattern: str(r?.pattern, 200),
    })),
    ignoreCase: c.ignoreCase !== false,
    autoPrint: c.autoPrint !== false,
    sourceMode: SOURCE_MODES.includes(c.sourceMode) ? c.sourceMode : 'auto',
    domSelectors: { item: str(s.item, 300), nickname: str(s.nickname, 300), content: str(s.content, 300) },
    print: { deviceName: str(c.print?.deviceName, 300) },
    templates,
    activeTemplateId: templates.some((t) => t.id === c.activeTemplateId) ? c.activeTemplateId : templates[0].id,
    debug: !!c.debug,
    orders: {
      enabled: !!orders.enabled,
      url: /^https?:\/\//.test(String(orders.url)) ? str(orders.url, 2000) : '',
      refreshSeconds: clamp(orders.refreshSeconds, 30, 3600, DEFAULTS.orders.refreshSeconds),
    },
    fans: {
      colors: str(fans.colors ?? DEFAULTS.fans.colors, 500),
      styles: str(fans.styles ?? DEFAULTS.fans.styles, 500),
      levelHigh,
      levelMid: Math.min(levelHigh, num(fans.levelMid, 0, 99999999, DEFAULTS.fans.levelMid)),
    },
  };
}

function load() {
  try {
    return sanitize(JSON.parse(fs.readFileSync(file(), 'utf8')));
  } catch {
    return sanitize(DEFAULTS);
  }
}

function save(config) {
  const target = file();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target + '.tmp', JSON.stringify(config, null, 2), 'utf8');
  fs.renameSync(target + '.tmp', target);
}

// Counters that must survive restarts but are owned by the main process, not the settings UI.
const stateFile = () => path.join(app.getPath('userData'), 'state.json');

function loadState() {
  let s = {};
  try {
    s = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {}
  const int = (v, def) => (Number.isInteger(v) && v >= 0 ? v : def);
  return { serial: int(s.serial, 0), serialDay: str(s.serialDay, 10), batch: int(s.batch, 1) || 1, roundSeq: int(s.roundSeq, 0) };
}

function saveState(state) {
  const target = stateFile();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target + '.tmp', JSON.stringify(state), 'utf8');
  fs.renameSync(target + '.tmp', target);
}

module.exports = { load, save, sanitize, sanitizeTemplate, loadState, saveState };
