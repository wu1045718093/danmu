function normalize(s, lower) {
  const t = String(s)
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/　/g, ' ')
    .trim();
  return lower ? t.toLowerCase() : t;
}

const splitList = (s) =>
  String(s || '')
    .split(/[,，、\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SYMBOLS = /[\p{P}\p{S}]/gu;
const FILLER = /[码件个号]/g;

const CLAIM_FORMATS = {
  pure: '纯数字',
  symbol: '数字+符号',
  fourDigits: '4位数字',
  code: '3位字母+1位数字',
  size: '数字+尺码',
  keyword: '数字+关键词',
  contains: '包含数字',
};

function inRange(value, range) {
  const n = Number(value);
  if (!Number.isFinite(n)) return false;
  if (range.mode === 'list') return splitList(range.list).some((x) => Number(x) === n);
  return n >= range.min && n <= range.max;
}

// Removes claim keywords, filler words (码/件/个/号) and symbols, keeping decimal points.
function residue(text, keywords) {
  let t = text;
  for (const k of keywords) t = t.split(k).join(' ');
  t = t.replace(/(\d)\.(\d)/g, '$1\u0000$2').replace(FILLER, ' ').replace(SYMBOLS, ' ').replace(/\u0000/g, '.');
  return t.replace(/\s+/g, ' ').trim();
}

// Returns { value, label } for the first claim format that matches, or null.
function matchClaim(text, claim) {
  const f = claim.formats;
  const num = claim.range.decimal ? '\\d+(?:\\.\\d+)?' : '\\d+';
  const ok = (v) => inRange(v, claim.range);
  const hit = (format, value) => ({ value, label: CLAIM_FORMATS[format] });
  const t = text.trim();
  let m;

  if (f.pure && (m = t.match(new RegExp(`^(${num})$`))) && ok(m[1])) return hit('pure', m[1]);
  if (f.fourDigits && (m = t.match(/^(\d{4})$/)) && ok(m[1])) return hit('fourDigits', m[1]);
  if (f.symbol && /[\p{P}\p{S}]/u.test(t)) {
    m = t.match(new RegExp(`^[\\p{P}\\p{S}\\s]*(${num})[\\p{P}\\p{S}\\s]*$`, 'u'));
    if (m && ok(m[1])) return hit('symbol', m[1]);
  }
  const keywords = splitList(claim.keywords).sort((a, b) => b.length - a.length);
  if (f.keyword && keywords.some((k) => t.includes(k))) {
    const rest = residue(t, keywords);
    if (new RegExp(`^${num}$`).test(rest) && ok(rest)) return hit('keyword', rest);
  }
  const sizes = splitList(claim.sizes).sort((a, b) => b.length - a.length);
  if (f.size && sizes.length) {
    const rest = residue(t, keywords);
    const sz = sizes.map(escapeRe).join('|');
    m = rest.match(new RegExp(`^(${num}) ?(${sz})$`, 'i')) || rest.match(new RegExp(`^(${sz}) ?(${num})$`, 'i'));
    if (m) {
      const [n, s] = /^\d/.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]];
      const size = sizes.find((x) => x.toLowerCase() === s.toLowerCase()) || s;
      if (ok(n)) return hit('size', `${n} ${size}`);
    }
  }
  if (f.code && (m = t.match(/^([A-Za-z]{3}\d)$/))) return hit('code', m[1].toUpperCase());
  if (f.contains) {
    for (const n of t.match(new RegExp(num, 'g')) || []) if (ok(n)) return hit('contains', n);
  }
  return null;
}

function hitRule(rule, text, raw, ignoreCase) {
  if (rule.type === 'regex') {
    try {
      const m = raw.match(new RegExp(rule.pattern, ignoreCase ? 'i' : ''));
      return m ? m[0] || raw : null;
    } catch {
      return null;
    }
  }
  const p = normalize(rule.pattern, ignoreCase);
  if (!p) return null;
  if (rule.type === 'equals') return text === p ? raw : null;
  if (rule.type === 'startsWith') return text.startsWith(p) ? rule.pattern : null;
  return text.includes(p) ? rule.pattern : null;
}

// Exclude rules veto everything; otherwise claim formats are tried first, then custom rules.
function matchComment(content, config) {
  const raw = normalize(content, false);
  const text = config.ignoreCase ? raw.toLowerCase() : raw;
  const rules = config.rules.filter((r) => r.enabled && r.pattern);
  if (rules.some((r) => r.type === 'exclude' && hitRule(r, text, raw, config.ignoreCase))) return null;
  const claim = matchClaim(raw, config.claim);
  if (claim) return claim;
  for (const r of rules) {
    if (r.type === 'exclude') continue;
    const value = hitRule(r, text, raw, config.ignoreCase);
    if (value) return { value, label: `规则：${r.pattern}` };
  }
  return null;
}

module.exports = { matchComment, matchClaim, normalize, splitList, CLAIM_FORMATS };
