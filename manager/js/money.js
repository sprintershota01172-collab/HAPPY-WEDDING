// 金額の解析・換算・表示。円は常に整数、外貨は小数2桁まで。
// 換算は整数演算で行い、0.5円以上を切り上げる（四捨五入）。

const FW = '０１２３４５６７８９．，－';
const HW = '0123456789.,-';

export function toHalfWidth(s) {
  return String(s ?? '').replace(/[０-９．，－]/g, (c) => HW[FW.indexOf(c)]);
}

// "５００００" "50,000円" "¥50,000" "5万" "64万5000" "1.5万" を数値に。
// 解釈できない・負数は null。decimals=0 なら円（整数）として扱う。
export function parseAmount(input, { decimals = 0, allowZero = true } = {}) {
  let s = toHalfWidth(input).trim();
  if (!s) return null;
  s = s.replace(/[¥￥$€£\s]|円|ドル|ユーロ|JPY|USD|EUR/gi, '').replace(/,/g, '');
  if (!s) return null;
  let value;
  const man = s.match(/^(\d+(?:\.\d+)?)万(\d*)$/);
  if (man) {
    value = Number(man[1]) * 10000 + (man[2] ? Number(man[2]) : 0);
  } else if (/^\d+(\.\d+)?$/.test(s)) {
    value = Number(s);
  } else {
    return null;
  }
  if (!Number.isFinite(value) || value < 0) return null;
  if (value > 1e11) return null;
  if (!allowZero && value === 0) return null;
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

// レートは小数4桁まで（例: 152.3456）
export function parseRate(input) {
  const s = toHalfWidth(input).trim().replace(/[円¥\s,]/g, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const v = Number(s);
  if (!(v > 0) || v > 100000) return null;
  return Math.round(v * 10000) / 10000;
}

// 整数同士の割り算を四捨五入（正の数のみ）
function divRound(p, d) {
  return Math.floor((2 * p + d) / (2 * d));
}

// 外貨額 × レート → 円（整数）。amount は小数2桁、rate は小数4桁まで。
export function toJPY(amount, rate) {
  if (amount == null || rate == null) return null;
  const cents = Math.round(Number(amount) * 100);
  const r = Math.round(Number(rate) * 10000);
  if (!Number.isFinite(cents) || !Number.isFinite(r)) return null;
  const neg = cents < 0;
  const v = divRound(Math.abs(cents) * r, 1000000);
  return neg ? -v : v;
}

export function int(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

export function yen(v, { sign = false } = {}) {
  const n = Math.round(Number(v) || 0);
  const s = Math.abs(n).toLocaleString('ja-JP');
  if (n < 0) return '−¥' + s;
  return (sign && n > 0 ? '+' : '') + '¥' + s;
}

// 一覧用の短い表記（480万、9.8万）。判断に使う桁は残す
export function yenShort(v) {
  const n = Math.round(Number(v) || 0);
  const a = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (a >= 100000000) return sign + (a / 100000000).toFixed(a % 100000000 ? 2 : 0).replace(/\.?0+$/, '') + '億';
  if (a >= 10000) return sign + (Math.round(a / 1000) / 10).toLocaleString('ja-JP') + '万';
  return sign + a.toLocaleString('ja-JP');
}

export const CURRENCIES = {
  JPY: { sym: '¥', name: '円', dec: 0 },
  USD: { sym: '$', name: '米ドル', dec: 2 },
  EUR: { sym: '€', name: 'ユーロ', dec: 2 },
  KRW: { sym: '₩', name: 'ウォン', dec: 0 },
  TWD: { sym: 'NT$', name: '台湾ドル', dec: 2 },
  THB: { sym: '฿', name: 'バーツ', dec: 2 },
  AUD: { sym: 'A$', name: '豪ドル', dec: 2 },
  GBP: { sym: '£', name: 'ポンド', dec: 2 },
};

export function fmtCur(amount, cur) {
  if (cur === 'JPY' || !cur) return yen(amount);
  const c = CURRENCIES[cur] || { sym: cur + ' ', dec: 2 };
  const n = Number(amount) || 0;
  return c.sym + n.toLocaleString('en-US', { minimumFractionDigits: c.dec, maximumFractionDigits: c.dec });
}
