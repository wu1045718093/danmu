const fs = require('fs');
const path = require('path');
const { splitList } = require('./rules');
const { extractRingSize } = require('./orders');

const MAX_ORDERS = 200;

// Counts each keyword at most once per text; longer words are matched first so 玫瑰金 is not also counted as 金.
function topKeywords(texts, words, limit = 3) {
  const sorted = [...new Set(words)].sort((a, b) => b.length - a.length);
  const counts = new Map();
  for (const text of texts) {
    let t = String(text || '');
    for (const w of sorted) {
      if (!t.includes(w)) continue;
      counts.set(w, (counts.get(w) || 0) + 1);
      t = t.split(w).join('\u0000');
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([word, count]) => ({ word, count }));
}

const byTimeDesc = (a, b) => (b.time || 0) - (a.time || 0);

function profile(fan, settings) {
  const orders = [...fan.orders].sort(byTimeDesc);
  const total = Math.round(orders.reduce((s, o) => s + o.amount, 0) * 100) / 100;
  const count = orders.length;
  const avg = count ? Math.round((total / count) * 100) / 100 : 0;
  const level = avg >= settings.levelHigh ? '高' : avg >= settings.levelMid ? '中' : '低';
  const texts = orders.map((o) => `${o.items} ${o.remark}`);
  return {
    id: fan.id,
    nickname: fan.nickname,
    redId: fan.redId,
    userId: fan.userId,
    orderCount: count,
    total,
    avg,
    level,
    colors: topKeywords(texts, splitList(settings.colors)),
    styles: topKeywords(texts, splitList(settings.styles)),
    ringSizes: [...new Set(orders.map((o) => extractRingSize(o.remark)).filter(Boolean))],
    recentItems: [...new Set(orders.map((o) => o.items).filter(Boolean))].slice(0, 3),
    lastOrderAt: orders[0]?.time || null,
  };
}

function createFanStore(file) {
  let fans = [];
  const index = new Map();
  let saveTimer = null;

  const keysOf = (f) => [f.userId && 'u:' + f.userId, f.redId && 'r:' + f.redId].filter(Boolean);
  const reindex = (f) => keysOf(f).forEach((k) => index.set(k, f));

  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    fans = (Array.isArray(data.fans) ? data.fans : []).filter((f) => f && Array.isArray(f.orders));
  } catch {}
  fans.forEach(reindex);

  function flush() {
    clearTimeout(saveTimer);
    saveTimer = null;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify({ version: 1, fans }), 'utf8');
    fs.renameSync(file + '.tmp', file);
  }
  const scheduleSave = () => {
    if (!saveTimer) saveTimer = setTimeout(flush, 1000);
  };

  // Nickname-only lookups must be unambiguous, since two buyers can share a nickname.
  function byNickname(nickname) {
    if (!nickname) return null;
    const hits = fans.filter((f) => f.nickname === nickname);
    return hits.length === 1 ? hits[0] : null;
  }

  function find({ userId, redId, nickname } = {}) {
    return (userId && index.get('u:' + userId)) || (redId && index.get('r:' + redId)) || byNickname(nickname) || null;
  }

  // Returns how many orders were new.
  function addOrders(list) {
    let added = 0;
    for (const o of list) {
      let fan = o.userId || o.redId ? find({ userId: o.userId, redId: o.redId }) : byNickname(o.nickname);
      if (!fan) {
        fan = { id: 'f' + Date.now().toString(36) + fans.length, userId: null, redId: null, nickname: null, orders: [] };
        fans.push(fan);
      }
      fan.userId = fan.userId || o.userId;
      fan.redId = fan.redId || o.redId;
      fan.nickname = o.nickname || fan.nickname;
      reindex(fan);
      if (fan.orders.some((x) => x.orderId === o.orderId)) continue;
      fan.orders.push({ orderId: o.orderId, amount: o.amount, items: o.items, remark: o.remark, time: o.time || Date.now() });
      if (fan.orders.length > MAX_ORDERS) fan.orders.sort(byTimeDesc).length = MAX_ORDERS;
      added++;
    }
    if (added) scheduleSave();
    return added;
  }

  function list(query, settings) {
    const q = String(query || '').trim();
    return fans
      .filter((f) => !q || (f.nickname || '').includes(q) || (f.redId || '').includes(q))
      .map((f) => profile(f, settings))
      .sort((a, b) => (b.lastOrderAt || 0) - (a.lastOrderAt || 0))
      .slice(0, 500);
  }

  return { find, addOrders, list, flush: () => saveTimer && flush(), count: () => fans.length };
}

module.exports = { createFanStore, profile, topKeywords };
