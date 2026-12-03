// Heuristic extraction of orders from JSON loaded by the 千帆 order list page.
// The API is not public, so an order is any object carrying both an order number and a paid amount.
// Only buyer ids, amount, item text, remark and time are kept; receiver name, phone and address are dropped.

const ORDER_ID_KEYS = ['order_id', 'orderId', 'package_id', 'packageId', 'order_no', 'orderNo', 'order_sn', 'orderSn'];
const AMOUNT_KEYS = [
  'pay_amount', 'payAmount', 'total_pay_amount', 'totalPayAmount', 'actual_pay', 'actualPay',
  'actual_pay_amount', 'actualPayAmount', 'paid_amount', 'paidAmount', 'order_amount', 'orderAmount',
  'total_amount', 'totalAmount', 'amount',
];
const RED_ID_KEYS = ['red_id', 'redId', 'buyer_red_id', 'buyerRedId'];
const USER_ID_KEYS = ['user_id', 'userId', 'buyer_id', 'buyerId', 'buyer_user_id', 'buyerUserId', 'uid'];
const NICK_KEYS = ['nickname', 'nick_name', 'nickName', 'buyer_nick', 'buyerNick', 'buyer_nickname', 'buyerNickname', 'buyer_name', 'buyerName', 'user_name', 'userName'];
const BUYER_KEYS = ['buyer', 'buyer_info', 'buyerInfo', 'user', 'user_info', 'userInfo', 'customer'];
const REMARK_KEYS = ['buyer_remark', 'buyerRemark', 'customer_remark', 'customerRemark', 'buyer_memo', 'buyerMemo', 'buyer_message', 'buyerMessage', 'remark', 'memo', 'note'];
const ITEM_KEYS = ['item_name', 'itemName', 'sku_name', 'skuName', 'sku_spec', 'skuSpec', 'spec', 'specification', 'specs', 'goods_name', 'goodsName', 'product_name', 'productName', 'item_title', 'itemTitle'];
// Inside a nested item list, plain name/title fields describe the product.
const LINE_ITEM_KEYS = [...ITEM_KEYS, 'name', 'title'];
const TIME_KEYS = ['pay_time', 'payTime', 'order_time', 'orderTime', 'create_time', 'createTime', 'created_at', 'createdAt', 'ordered_at'];

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const children = (o) => Object.values(o).filter(isObj);

const idOf = (v) => ((typeof v === 'string' && v.trim()) || (typeof v === 'number' && Number.isFinite(v)) ? String(v).trim() : null);
const strOf = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

// Looks in the object itself, then in its direct child objects (e.g. price_info, buyer_info).
function lookup(o, keys, read) {
  for (const k of keys) {
    const v = read(o[k], k);
    if (v != null) return v;
  }
  for (const c of children(o)) {
    for (const k of keys) {
      const v = read(c[k], k);
      if (v != null) return v;
    }
  }
  return null;
}

// Decimal values are yuan; integers are taken as fen (分) unless the key says yuan.
function readAmount(v, key) {
  let n;
  let decimal = false;
  if (typeof v === 'number') {
    n = v;
    decimal = !Number.isInteger(v);
  } else if (typeof v === 'string' && v.trim()) {
    const s = v.replace(/[¥￥,\s元]/g, '');
    n = Number(s);
    decimal = s.includes('.');
  } else {
    return null;
  }
  if (!Number.isFinite(n) || n < 0) return null;
  const yuan = decimal || /yuan/i.test(key) ? n : n / 100;
  return Math.round(yuan * 100) / 100;
}

function readTime(v) {
  let n = typeof v === 'string' && !/^\d+$/.test(v.trim()) ? Date.parse(v) : Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n < 1e11) n *= 1000;
  return n > Date.UTC(2015, 0, 1) ? n : null;
}

function leafStrings(v, depth = 0, out = []) {
  if (depth > 3 || out.length > 20) return out;
  if (typeof v === 'string' && v.trim()) out.push(v.trim());
  else if (Array.isArray(v)) v.forEach((x) => leafStrings(x, depth + 1, out));
  else if (isObj(v)) Object.values(v).forEach((x) => leafStrings(x, depth + 1, out));
  return out;
}

function itemText(order) {
  const parts = [];
  const take = (o, keys) => {
    for (const k of keys) if (o[k] != null) parts.push(...leafStrings(o[k]));
  };
  take(order, ITEM_KEYS);
  for (const v of Object.values(order)) {
    if (Array.isArray(v)) v.filter(isObj).forEach((line) => take(line, LINE_ITEM_KEYS));
  }
  return [...new Set(parts)].join(' / ').slice(0, 300);
}

function buyerOf(order) {
  const scopes = [order, ...BUYER_KEYS.map((k) => order[k]).filter(isObj)];
  const pick = (keys, read) => {
    for (const s of scopes) {
      for (const k of keys) {
        const v = read(s[k]);
        if (v != null) return v;
      }
    }
    return null;
  };
  return { redId: pick(RED_ID_KEYS, idOf), userId: pick(USER_ID_KEYS, idOf), nickname: pick(NICK_KEYS, strOf) };
}

function toOrder(o) {
  const orderId = ORDER_ID_KEYS.map((k) => idOf(o[k])).find(Boolean);
  if (!orderId) return null;
  const amount = lookup(o, AMOUNT_KEYS, readAmount);
  if (amount == null) return null;
  const buyer = buyerOf(o);
  if (!buyer.redId && !buyer.userId && !buyer.nickname) return null;
  return {
    orderId: orderId.slice(0, 80),
    redId: buyer.redId?.slice(0, 60) ?? null,
    userId: buyer.userId?.slice(0, 60) ?? null,
    nickname: buyer.nickname?.slice(0, 100) ?? null,
    amount,
    items: itemText(o),
    remark: (lookup(o, REMARK_KEYS, strOf) || '').slice(0, 300),
    time: lookup(o, TIME_KEYS, readTime),
  };
}

function walk(node, out, depth) {
  if (depth > 12 || out.length > 500) return;
  if (Array.isArray(node)) {
    for (const v of node) walk(v, out, depth + 1);
    return;
  }
  if (!isObj(node)) return;
  const order = toOrder(node);
  if (order) {
    out.push(order);
    return;
  }
  for (const v of Object.values(node)) walk(v, out, depth + 1);
}

function extractOrders(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  const out = [];
  walk(data, out, 0);
  const seen = new Set();
  return out.filter((o) => !seen.has(o.orderId) && seen.add(o.orderId));
}

const RING_PATTERNS = [
  /圈口\s*[:：是为]?\s*(\d{1,2}(?:\.5)?)/,
  /(\d{1,2}(?:\.5)?)\s*(?:号圈口|号圈|圈口|圈)/,
  // "12号" is also how dates are written ("12号发货"), so skip it when a date-like word follows.
  /(?:^|[^\d.])(\d{1,2}(?:\.5)?)\s*号(?![发到前之送日左右])/,
  /(?:^|[^\d.])(\d{1,2}(?:\.5)?)\s*#/,
];

function extractRingSize(text) {
  const t = String(text || '').replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  for (const re of RING_PATTERNS) {
    const m = t.match(re);
    if (m && Number(m[1]) >= 5 && Number(m[1]) <= 30) return m[1];
  }
  return null;
}

module.exports = { extractOrders, extractRingSize };
