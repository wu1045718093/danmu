// Heuristic extraction of {nickname, content} from JSON pushed by the live page.
// 小红书's message schema is not public, so we look for objects that carry a text field
// next to a user nickname (directly or in a nested user object).

const TEXT_KEYS = ['content', 'text', 'msg', 'message', 'comment', 'comment_content', 'commentContent'];
const NICK_KEYS = ['nickname', 'nick_name', 'nickName', 'user_name', 'userName', 'uname'];
const USER_KEYS = ['user', 'user_info', 'userInfo', 'sender', 'from', 'from_user', 'fromUser', 'author', 'profile'];
const TIME_KEYS = ['time', 'timestamp', 'create_time', 'createTime', 'send_time', 'sendTime', 'ts'];
// red_id is the 小红书号 shown on profiles, so prefer it over internal ids.
const USER_ID_KEYS = ['red_id', 'redId', 'user_id', 'userId', 'uid'];
const ID_KEYS =['msg_id', 'msgId', 'message_id', 'messageId', 'comment_id', 'commentId', 'id'];

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const pickStr = (o, keys) => {
  for (const k of keys) if (typeof o[k] === 'string' && o[k].trim()) return o[k].trim();
  return null;
};

const pickId = (o) => {
  for (const k of USER_ID_KEYS) if ((typeof o[k] === 'string' && o[k].trim()) || typeof o[k] === 'number') return String(o[k]).trim();
  return null;
};

function findUser(o) {
  const direct = pickStr(o, NICK_KEYS);
  if (direct) return { nickname: direct, userId: pickId(o) };
  for (const k of USER_KEYS) {
    const u = o[k];
    if (isObj(u)) {
      const n = pickStr(u, NICK_KEYS) || pickStr(u, ['name']);
      if (n) return { nickname: n, userId: pickId(u) || pickId(o) };
    }
  }
  return null;
}

function walk(node, out, depth) {
  if (depth > 12 || out.length > 200) return;
  if (typeof node === 'string') {
    const t = node.trim();
    if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
      try {
        walk(JSON.parse(t), out, depth + 1);
      } catch {}
    }
    return;
  }
  if (Array.isArray(node)) {
    for (const v of node) walk(v, out, depth + 1);
    return;
  }
  if (!isObj(node)) return;

  const content = pickStr(node, TEXT_KEYS);
  const user = content && content.length <= 500 ? findUser(node) : null;
  if (content && user) {
    const idVal = ID_KEYS.map((k) => node[k]).find((v) => typeof v === 'string' || typeof v === 'number');
    const timeVal = TIME_KEYS.map((k) => node[k]).find((v) => v !== undefined && v !== null);
    out.push({
      nickname: user.nickname,
      userId: user.userId,
      content,
      msgId: idVal !== undefined ? String(idVal) : null,
      time: timeVal ?? null,
    });
    return;
  }
  for (const v of Object.values(node)) walk(v, out, depth + 1);
}

// 小红书 live IM frames look like {"v":1,"t":4,"b":{"d":{"b":[{"d":"<base64 JSON>"}]}}}.
// Each base64 item decodes to {customData: "<JSON>"}; customData.type === 'text' is a viewer comment and
// audience_join* is a viewer entering (others: refresh, gifts, likes, banners...).
// Returns null when the text is not in this format, otherwise the comments and joins found (possibly none).
// The item list is usually an array, but some frames carry a single item object or an index-keyed object.
function frameItems(items) {
  if (Array.isArray(items)) return items;
  if (!isObj(items)) return [];
  return typeof items.d === 'string' ? [items] : Object.values(items).filter(isObj);
}

function extractXhs(text) {
  let frame;
  try {
    frame = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(frame) || typeof frame.v !== 'number' || typeof frame.t !== 'number') return null;
  const comments = [];
  const joins = [];
  for (const item of frameItems(frame.b?.d?.b)) {
    let msg;
    let custom;
    try {
      msg = JSON.parse(Buffer.from(String(item?.d), 'base64').toString('utf8'));
      custom = typeof msg.customData === 'string' ? JSON.parse(msg.customData) : msg.customData;
    } catch {
      continue;
    }
    if (!isObj(custom)) continue;
    if (custom.type === 'text') {
      const nickname = custom.profile?.nickname;
      const content = custom.desc;
      if (typeof nickname !== 'string' || typeof content !== 'string' || !content.trim()) continue;
      const id = custom.commentId ?? msg.msgId;
      comments.push({
        nickname,
        userId: custom.profile.user_id != null ? String(custom.profile.user_id) : null,
        content,
        msgId: id != null ? String(id) : null,
        time: custom.current_time ?? msg.ts ?? null,
      });
    } else if (typeof custom.type === 'string' && custom.type.startsWith('audience_join')) {
      const p = [custom.profile, custom.user, custom.user_info, custom.data?.profile, custom.data, custom].find(
        (x) => isObj(x) && pickStr(x, NICK_KEYS),
      );
      if (!p) continue;
      const idOf = (v) => (v != null && String(v).trim() ? String(v).trim() : null);
      // raw is kept so the debug log can show the real message layout.
      joins.push({
        nickname: pickStr(p, NICK_KEYS),
        userId: idOf(p.user_id ?? p.userId ?? p.uid),
        redId: idOf(p.red_id ?? p.redId),
        raw: custom,
      });
    }
  }
  return { comments, joins };
}

const extractXhsComments = (text) => extractXhs(text)?.comments ?? null;

function extractComments(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return [];
    try {
      data = JSON.parse(text.slice(start, end + 1));
    } catch {
      return [];
    }
  }
  const out = [];
  walk(data, out, 0);
  return out;
}

module.exports = { extractComments, extractXhs, extractXhsComments };
