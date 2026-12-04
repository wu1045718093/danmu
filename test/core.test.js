const test = require('node:test');
const assert = require('node:assert');
const { matchComment } = require('../src/rules');
const { extractComments } = require('../src/parser');
const kit = require('../src/renderer/template');
const { sanitize, sanitizeTemplate } = require('../src/store');

const rule = (type, pattern, enabled = true) => ({ id: type + pattern, type, pattern, enabled });
const noFormats = { pure: false, symbol: false, fourDigits: false, code: false, size: false, keyword: false, contains: false };
const cfg = ({ formats = {}, range = {}, rules = [], ignoreCase = true } = {}) => {
  const c = sanitize({ rules, ignoreCase });
  c.claim.formats = { ...noFormats, ...formats };
  Object.assign(c.claim.range, range);
  return c;
};
const val = (content, c) => matchComment(content, c)?.value ?? null;

test('pure numbers respect range, decimals and full-width digits', () => {
  const c = cfg({ formats: { pure: true }, range: { min: 1, max: 100 } });
  assert.equal(val('23', c), '23');
  assert.equal(val(' ２３ ', c), '23');
  assert.equal(val('1.5', c), '1.5');
  assert.equal(val('0', c), null);
  assert.equal(val('101', c), null);
  assert.equal(val('扣1', c), null);
  c.claim.range.decimal = false;
  assert.equal(val('1.5', c), null);
});

test('specified number list', () => {
  const c = cfg({ formats: { pure: true }, range: { mode: 'list', list: '1, 3，5' } });
  assert.equal(val('3', c), '3');
  assert.equal(val('5', c), '5');
  assert.equal(val('2', c), null);
});

test('symbol, four digits, code and contains formats', () => {
  assert.equal(val('1+', cfg({ formats: { symbol: true } })), '1');
  assert.equal(val('【2】', cfg({ formats: { symbol: true } })), '2');
  assert.equal(val('2', cfg({ formats: { symbol: true } })), null);
  assert.equal(val('0012', cfg({ formats: { fourDigits: true }, range: { min: 0 } })), '0012');
  assert.equal(val('123', cfg({ formats: { fourDigits: true } })), null);
  assert.equal(val('abc1', cfg({ formats: { code: true } })), 'ABC1');
  assert.equal(val('abcd1', cfg({ formats: { code: true } })), null);
  assert.equal(val('我想要第3个颜色', cfg({ formats: { contains: true } })), '3');
});

test('keyword and size formats extract the value', () => {
  const kw = cfg({ formats: { keyword: true } });
  assert.equal(val('扣1', kw), '1');
  assert.equal(val('要 2 件', kw), '2');
  assert.equal(val('拍3个', kw), '3');
  assert.equal(val('3', kw), null);
  assert.equal(val('我扣1', kw), null);
  const size = cfg({ formats: { size: true } });
  assert.equal(val('1 M', size), '1 M');
  assert.equal(val('2xl', size), '2 XL');
  assert.equal(val('XL3', size), '3 XL');
  assert.equal(val('扣1 L码', size), '1 L');
  assert.equal(val('1 Q', size), null);
});

test('custom rules after claims, exclude vetoes everything', () => {
  const c = cfg({ formats: { pure: true }, rules: [rule('contains', '我要'), rule('exclude', '不要'), rule('regex', '^来\\d+$')] });
  assert.equal(matchComment('1', c).label, '纯数字');
  assert.deepStrictEqual(matchComment('我要这个', c), { value: '我要', label: '规则：我要' });
  assert.equal(val('来5', c), '来5');
  assert.equal(val('不要了', c), null);
  assert.equal(val('ABC', cfg({ rules: [rule('equals', 'abc')] })), 'ABC');
  assert.equal(val('ABC', cfg({ rules: [rule('equals', 'abc')], ignoreCase: false })), null);
  assert.equal(val('x', cfg({ rules: [rule('regex', '([')] })), null);
  assert.equal(val('1', cfg({ rules: [rule('equals', '1', false)] })), null);
});

test('parser finds nickname and content in nested JSON', () => {
  const msg = JSON.stringify({
    type: 'comment',
    data: { msg_id: 'm1', content: '扣1', create_time: 1700000000, user_info: { nickname: '小明', red_id: '95001', user_id: 'abc' } },
  });
  assert.deepStrictEqual(extractComments(msg), [{ nickname: '小明', userId: '95001', content: '扣1', msgId: 'm1', time: 1700000000 }]);
});

test('parser handles JSON encoded as a string and batches', () => {
  const inner = JSON.stringify([{ nickname: 'A', text: '1' }, { nickName: 'B', text: '2' }]);
  const out = extractComments(JSON.stringify({ payload: inner }));
  assert.deepStrictEqual(out.map((c) => [c.nickname, c.content]), [['A', '1'], ['B', '2']]);
});

const { extractXhsComments } = require('../src/parser');
const xhsFrame = (...customs) =>
  JSON.stringify({
    v: 1,
    t: 4,
    m: 'x',
    b: {
      d: {
        a: 0,
        b: customs.map((c, i) => ({
          d: Buffer.from(JSON.stringify({ command: 1, customData: JSON.stringify(c), msgId: 'm' + i, ts: 1 })).toString('base64'),
        })),
      },
    },
  });

test('小红书 frames: only text messages become comments', () => {
  const frame = xhsFrame(
    { type: 'audience_join_v2', profile: { nickname: '路人', user_id: 'u0' } },
    { type: 'text', desc: '扣1', commentId: '771', current_time: 1796116770209, profile: { nickname: '小明', user_id: 'u1' } },
    { type: 'refresh', room_data: { viewers: [{ nickname: 'v', user_id: 'u2' }] } },
    { type: 'gift', desc: '送出了玫瑰', profile: { nickname: '土豪', user_id: 'u3' } },
  );
  assert.deepStrictEqual(extractXhsComments(frame), [
    { nickname: '小明', userId: 'u1', content: '扣1', msgId: '771', time: 1796116770209 },
  ]);
  assert.deepStrictEqual(extractXhsComments('{"v":1,"t":0}'), []);
  assert.equal(extractXhsComments('{"content":"hi","nickname":"C"}'), null);
  assert.equal(extractXhsComments('not json'), null);
});

test('小红书 frames whose item list is not an array are ignored, not thrown on', () => {
  for (const b of [{ d: { b: { d: 'x' } } }, { d: { b: 5 } }, { d: { b: 'abc' } }, { d: 'x' }, 'x']) {
    assert.deepStrictEqual(extractXhsComments(JSON.stringify({ v: 1, t: 4, b })), []);
  }
});

test('小红书 frames carrying a single item or an index-keyed object still yield comments', () => {
  const list = JSON.parse(
    xhsFrame(
      { type: 'text', desc: '扣1', commentId: 'a', profile: { nickname: '甲', user_id: 'u1' } },
      { type: 'text', desc: '扣2', commentId: 'b', profile: { nickname: '乙', user_id: 'u2' } },
    ),
  );
  const items = list.b.d.b;
  const withItems = (b) => JSON.stringify({ ...list, b: { d: { ...list.b.d, b } } });
  assert.deepStrictEqual(extractXhsComments(withItems(items[0])).map((c) => c.content), ['扣1']);
  assert.deepStrictEqual(extractXhsComments(withItems({ 0: items[0], 1: items[1] })).map((c) => c.content), ['扣1', '扣2']);
});

test('parser ignores non-comment data and garbage', () => {
  assert.deepStrictEqual(extractComments(JSON.stringify({ gift: { name: '玫瑰', count: 1 } })), []);
  assert.deepStrictEqual(extractComments('not json'), []);
  assert.deepStrictEqual(extractComments('\u0000\u0001{"content":"hi","nickname":"C"}\u0002').length, 1);
});

const receipt = () => kit.defaultTemplate('t', 'r', { width: 58, height: 0 });
const keys = (items) => items.map((i) => i.key);

test('template renders enabled fields with data and escapes html', () => {
  const html = kit.toHtml(receipt(), { seq: 3, nickname: '<b>A</b>', userId: '9', content: '扣1', time: Date.now() });
  assert.ok(html.includes('序号：3'));
  assert.ok(html.includes('昵称：&lt;b&gt;A&lt;/b&gt;'));
  assert.ok(!html.includes('<b>'));
  assert.ok(html.includes('我的店铺'));
  assert.ok(!html.includes('规则：'));
});

test('empty fields are skipped and continuous paper closes the gap', () => {
  const tpl = receipt();
  const full = kit.buildItems(tpl, { seq: 1, nickname: 'A', userId: '9', content: 'x', time: 1 }, 'data');
  const noId = kit.buildItems(tpl, { seq: 1, nickname: 'A', content: 'x', time: 1 }, 'data');
  assert.ok(keys(full).includes('userId'));
  assert.ok(!keys(noId).includes('userId'));
  const y = (items, k) => items.find((i) => i.key === k).y;
  assert.ok(y(noId, 'time') < y(full, 'time'));
  assert.equal(y(noId, 'nickname'), y(full, 'nickname'));

  const label = kit.defaultTemplate('l', 'l', { width: 40, height: 30 });
  const lab = kit.buildItems(label, { seq: 1, nickname: 'A', content: 'x', time: 1 }, 'data');
  const labFull = kit.buildItems(label, { seq: 1, nickname: 'A', userId: '9', content: 'x', time: 1 }, 'data');
  assert.equal(y(lab, 'time'), y(labFull, 'time'));
});

test('label layout scales with paper size', () => {
  const small = kit.defaultElements({ width: 40, height: 30 }).find((e) => e.key === 'nickname');
  const big = kit.defaultElements({ width: 80, height: 60 }).find((e) => e.key === 'nickname');
  assert.equal(big.width, small.width * 2);
  assert.equal(big.fontSize, small.fontSize * 2);
});

test('wide labels put ID and time on one row and stay inside the label', () => {
  const els = kit.defaultElements({ width: 70, height: 30 });
  const get = (k) => els.find((e) => e.key === k);
  assert.equal(get('userId').y, get('time').y);
  assert.ok(get('time').x > get('userId').x + get('userId').width - 0.1);
  for (const e of els.filter((x) => x.enabled)) {
    assert.ok(e.x + e.width <= 70, e.key);
    assert.ok(e.y + e.fontSize * 0.3528 * 1.3 <= 30, e.key);
  }
});

test('sanitize fills templates and repairs bad values', () => {
  const c = sanitize({});
  assert.deepStrictEqual(c.templates.map((t) => t.id), ['tpl-58', 'tpl-4030', 'tpl-7030']);
  assert.equal(c.activeTemplateId, c.templates[0].id);
  const t = sanitizeTemplate({
    name: '  ',
    paper: { width: 'abc', height: -5 },
    elements: [{ key: 'nickname', enabled: true, fontSize: 999, align: 'diagonal', x: '' }, { key: 'evil' }],
  });
  assert.equal(t.name, '未命名模板');
  assert.deepStrictEqual(t.paper, { width: 58, height: 0 });
  assert.equal(t.elements.length, kit.FIELDS.length);
  const nick = t.elements.find((e) => e.key === 'nickname');
  assert.equal(nick.fontSize, 72);
  assert.equal(nick.align, 'left');
  assert.equal(nick.x, 0);
  assert.ok(!t.elements.some((e) => e.key === 'evil'));
});
