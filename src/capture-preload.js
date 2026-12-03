// Runs inside the 小红书 page. Watches newly added DOM nodes for comment items and
// reports {nickname, content} to the main process. Entry notices are reported separately as joins;
// gift, like and other notices are skipped.
const { ipcRenderer } = require('electron');

// 小红书 web live page: a real comment is
//   .msg-item > .msg-content > span.nickname + span.content
// while notices ("xx 来了", folded interaction bar in .enter-msgs) have no span.content.
const XHS_ITEM = '.msg-item';
const XHS_SKIP = '.enter-msgs, .folded-interaction-bar';
const XHS_ENTER = '.enter-msgs';
const ENTER_TEXT = /^(.{1,40}?)\s*(?:来了|进入了?直播间)/;

const CLASS_HINT = /comment|chat|message|msg|barrage|danmu/i;
const HINT_SELECTOR = ['comment', 'chat', 'message', 'msg', 'barrage', 'danmu'].map((h) => `[class*="${h}"]`).join(',');
// Used only by the generic fallback, where the markup gives no way to tell notices apart.
const NOTICE_TEXT = /^(来了|进入了?直播间|送出?了|赠送了|点赞了|为主播点赞|点了赞|关注了|分享了|加入了?粉丝团|成为了|购买了|正在购买|下单了)/;
const seen = new WeakSet();

const text = (node) => (node ? node.textContent.replace(/\s+/g, ' ').trim() : '');

function parseXhs(el) {
  if (el.closest(XHS_SKIP)) return null;
  const nickname = text(el.querySelector('.nickname')).replace(/[:：]\s*$/, '');
  const content = text(el.querySelector('.content'));
  return nickname && content ? { nickname, content } : null;
}

function parseWithSelectors(el, sel) {
  const nickname = text(el.querySelector(sel.nickname)).replace(/[:：]\s*$/, '');
  const content = text(el.querySelector(sel.content));
  return nickname && content ? { nickname, content } : null;
}

function textSegments(el) {
  const out = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    const t = n.nodeValue.trim();
    if (t) out.push(t);
  }
  return out;
}

function parseHeuristic(el) {
  const cls = typeof el.className === 'string' ? el.className : '';
  if (!CLASS_HINT.test(cls)) return null;
  const segs = textSegments(el);
  if (!segs.length || segs.length > 6 || segs.join('').length > 300) return null;
  let nickname;
  let content;
  if (segs.length >= 2) {
    nickname = segs[0];
    content = segs.slice(1).join(' ');
  } else {
    const m = segs[0].match(/^(.{1,30}?)[:：]\s*(.+)$/);
    if (!m) return null;
    [, nickname, content] = m;
  }
  nickname = nickname.replace(/[:：]\s*$/, '').trim();
  content = content.replace(/^[:：]\s*/, '').trim();
  if (!nickname || !content || NOTICE_TEXT.test(content)) return null;
  return { nickname, content };
}

// The entry notice may be a new node or the same node with its text replaced, so remember the last text per node.
const lastEnterText = new WeakMap();
function scanEnter(node) {
  const el = node.nodeType === 1 ? node : node.parentElement;
  if (!el || !el.closest(XHS_ENTER)) return;
  const t = text(el);
  if (!t || lastEnterText.get(el) === t) return;
  lastEnterText.set(el, t);
  const m = t.match(ENTER_TEXT);
  if (m) ipcRenderer.send('capture:join', { nickname: m[1].trim() });
}

const isXhsPage = () => !!document.querySelector(`${XHS_ITEM}, .chat-area`);

// Picks how to read items: user selectors first, then the known 小红书 markup, then a generic guess.
function strategy(sel) {
  if (sel.item && sel.nickname && sel.content) return { query: sel.item, parse: (el) => parseWithSelectors(el, sel) };
  if (isXhsPage()) return { query: XHS_ITEM, parse: parseXhs };
  return { query: HINT_SELECTOR, parse: parseHeuristic };
}

function scan(root, sel) {
  const { query, parse } = strategy(sel);
  const candidates = [];
  try {
    if (root.matches(query)) candidates.push(root);
    candidates.push(...root.querySelectorAll(query));
  } catch {
    return;
  }
  for (const el of candidates) {
    if (seen.has(el)) continue;
    seen.add(el);
    const item = parse(el);
    if (item) ipcRenderer.send('capture:comment', item);
  }
}

window.addEventListener('DOMContentLoaded', async () => {
  let sel = { item: '', nickname: '', content: '' };
  try {
    sel = (await ipcRenderer.invoke('capture:selectors')) || sel;
  } catch {}
  // Mark what is already on the page as seen so old comments are not reported on load.
  try {
    document.querySelectorAll(`${strategy(sel).query}, ${XHS_ITEM}, ${HINT_SELECTOR}`).forEach((el) => seen.add(el));
  } catch {}
  // The window is usually hidden, so tell the main window when the page says the live has ended.
  let ended = null;
  setInterval(() => {
    const now = document.body.textContent.includes('直播已结束');
    if (now !== ended) ipcRenderer.send('capture:ended', (ended = now));
  }, 5000);
  new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'characterData') {
        scanEnter(m.target);
        continue;
      }
      for (const node of m.addedNodes) {
        if (node.nodeType === 1) scan(node, sel);
        scanEnter(node);
      }
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
});
