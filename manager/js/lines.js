// 見積もりの明細（品名・単価・数量）と、サービス料・消費税の自動計算
import { parseAmount } from './money.js';

// 明細1行: { n: 品名, u: 単価（円・値引きはマイナス）, q: 数量, note: 摘要, svc: サービス料の対象 }
export const lineAmount = (l) => Math.round(Number(l.u || 0) * Number(l.q || 0));
export const linesSum = (lines) => (lines || []).reduce((a, l) => a + lineAmount(l), 0);
export const hasLines = (it) => Array.isArray(it?.lines) && it.lines.length > 0;

// 単価の入力: 値引き用にマイナス（-, −, ▲）を許す
export function parseSigned(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return 0;
  const neg = /^[-−ー‐▲△]/.test(s);
  const n = parseAmount(neg ? s.replace(/^[-−ー‐▲△]\s*/, '') : s);
  if (n === null) return null;
  return neg ? -n : n;
}
export function parseQty(raw) {
  const s = String(raw ?? '').trim().replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0));
  if (!s) return 0;
  if (!/^\d{1,6}$/.test(s)) return null;
  return Number(s);
}

// 費用項目の見積もり額（確定 → 明細の合計 → 最新 → 当初）
function itemCost(it) {
  if (it.final !== null && it.final !== undefined && it.final !== '') return Number(it.final);
  if (hasLines(it)) return linesSum(it.lines);
  if (it.latest !== null && it.latest !== undefined && it.latest !== '') return Number(it.latest);
  return Number(it.initial || 0);
}

// 同じ見積書（est）の自動計算項目の金額。サービス料は（サ）の明細の合計×率、消費税は（項目の合計＋サービス料）×率。1円未満は切り捨て
export function autoAmounts(items) {
  const normal = items.filter((x) => !x.auto);
  const autos = items.filter((x) => x.auto);
  const out = {};
  const svcBase = normal.reduce((a, it) => a + (it.lines || []).filter((l) => l.svc).reduce((b, l) => b + lineAmount(l), 0), 0);
  let service = 0;
  for (const a of autos.filter((x) => x.auto.type === 'service')) { out[a.id] = Math.floor((svcBase * Number(a.auto.rate || 0)) / 100); service += out[a.id]; }
  const taxBase = normal.reduce((s, it) => s + itemCost(it), 0) + service;
  for (const a of autos.filter((x) => x.auto.type === 'tax')) out[a.id] = Math.floor((taxBase * Number(a.auto.rate || 0)) / 100);
  return { out, svcBase, taxBase };
}

export function checkLines(lines) {
  if (!Array.isArray(lines)) return '明細の形式が正しくありません';
  for (const l of lines) {
    if (!l || typeof l.n !== 'string' || !Number.isInteger(l.u) || Math.abs(l.u) >= 1e10 || !Number.isInteger(l.q) || l.q < 0 || l.q > 999999) return `明細「${l?.n || '?'}」の単価か数量が正しくありません`;
  }
  return null;
}

// ---------- 人数に連動する明細 ----------
// per: 数量 = ゲスト人数 + per（0 = ゲスト人数、2 = 新郎新婦を含む人数）。null は連動しない。
// per が未設定の明細（見積書から取り込んだまま）は、単価があり数量がゲスト人数か＋2と同じなら連動とみなす
export function linkOf(l, guests) {
  if (Number.isInteger(l?.per)) return l.per;
  if (l?.per === null || !(guests > 0) || !Number(l?.u)) return null;
  if (l.q === guests) return 0;
  if (l.q === guests + 2) return 2;
  return null;
}
// ゲスト人数を変えたときの明細。連動する行の数量を変え、連動を明示して残す。変化がなければ null
export function relink(lines, oldG, newG) {
  let changed = false;
  const out = (lines || []).map((l) => {
    const p = linkOf(l, oldG);
    if (p === null) return l;
    const q = Math.max(0, newG + p);
    if (q !== l.q || l.per !== p) changed = true;
    return { ...l, q, per: p };
  });
  return changed ? out : null;
}
// 明細を変えたときの費用項目の変更（当初見積もりは残し、明細の合計を最新見積もりに入れる）
export function linesPatch(cur, lines, today) {
  const sum = linesSum(lines);
  const initial = cur.initial ?? sum;
  const hist = (cur.hist || []).slice();
  const last = hist[hist.length - 1];
  if (!last || last.v !== sum) { if (last && last.d === today) hist[hist.length - 1] = { d: today, v: sum }; else hist.push({ d: today, v: sum }); }
  return { lines, initial, latest: sum === initial ? null : sum, hist };
}
// 人数と単価の画面に出す費用項目（人数に連動する明細があるか、料理・飲み物・引き出物）
export const HEADCOUNT_CATS = ['料理・飲み物', '引き出物'];
export function headcountItems(items, guests) {
  return items.filter((it) => !it.auto && hasLines(it) && (HEADCOUNT_CATS.includes(it.cat) || it.lines.some((l) => linkOf(l, guests) !== null)));
}
