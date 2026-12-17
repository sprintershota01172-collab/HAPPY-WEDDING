// 見積もりの変更履歴：単価・数量・行・項目を変えたとき、日時・変更内容・金額（内訳）を残す
import { esc } from './ui.js';
import { yen } from './money.js';
import { withAuto } from './store.js';
import { lineAmount, linesSum, hasLines } from './lines.js';

const has = (v) => v !== null && v !== undefined && v !== '';

// 項目の見積もり額（確定 → 自動計算 → 明細 → 最新 → 当初）
function estOf(it) {
  if (has(it.final)) return Number(it.final);
  if (it.auto) return Number(it._auto || 0);
  if (hasLines(it)) return linesSum(it.lines);
  return Number(has(it.latest) ? it.latest : it.initial) || 0;
}
const slim = (lines) => (Array.isArray(lines) && lines.length ? lines.map((l) => ({ n: l.n, u: Number(l.u) || 0, q: Number(l.q) || 0 })) : null);

// 今の見積もりの状態（項目ごと＋サービス料・消費税・合計）
export function priceState(store) {
  const items = withAuto(store.list('weddingItems'));
  const map = new Map();
  let svc = 0, tax = 0, all = 0;
  for (const it of items) {
    const v = estOf(it);
    all += v;
    if (it.auto?.type === 'service') svc += v;
    if (it.auto?.type === 'tax') tax += v;
    map.set(it.id, { name: it.name, lines: slim(it.lines), cost: v, rate: it.auto ? Number(it.auto.rate) : null, auto: !!it.auto, fixed: has(it.final) });
  }
  return { map, svc, tax, all };
}

const sameLines = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 2つの状態の差から履歴1件を作る（変わっていなければ null）
export function buildEntry(before, after, meta) {
  const items = [];
  const ids = new Set([...before.map.keys(), ...after.map.keys()]);
  for (const id of ids) {
    const b = before.map.get(id); const a = after.map.get(id);
    if (b && a) {
      if (a.auto) { if (b.rate !== a.rate || b.fixed !== a.fixed) items.push({ id, name: a.name, auto: true, rb: b.rate, ra: a.rate, cb: b.cost, ca: a.cost }); continue; }
      if (b.cost === a.cost && sameLines(b.lines, a.lines)) continue;
      items.push({ id, name: a.name, from: b.lines, to: a.lines, cb: b.cost, ca: a.cost, fixed: a.fixed && !b.fixed });
    } else if (a) items.push({ id, name: a.name, added: true, to: a.lines, cb: 0, ca: a.cost });
    else items.push({ id, name: b.name, removed: true, from: b.lines, cb: b.cost, ca: 0 });
  }
  if (!items.length) return null;
  return { ...meta, items, svc: [before.svc, after.svc], tax: [before.tax, after.tax], all: [before.all, after.all] };
}

// 変更の記録は「変更完了」を押したときだけ。
// 最初に見積もりが変わったときの状態（基準）を端末に覚えておき、完了で基準→今の差を1件として残す
const BASE_KEY = 'hwm_price_base_v1';
const toJSON = (st) => ({ map: [...st.map], svc: st.svc, tax: st.tax, all: st.all });
const fromJSON = (o) => ({ map: new Map(o.map), svc: o.svc, tax: o.tax, all: o.all });
function loadBase(store) { try { const o = JSON.parse(store.storage.get(BASE_KEY) || 'null'); return o && o.state ? { state: fromJSON(o.state), ids: o.ids || [], at: o.at } : null; } catch { return null; } }
function saveBase(store, b) { store.storage.set(BASE_KEY, b ? JSON.stringify({ state: toJSON(b.state), ids: b.ids, at: b.at }) : 'null'); }

// store.transact を包み、見積もりが変わったら基準と変えた項目を覚える（履歴にはまだ書かない）
export function installPriceLog(store) {
  const orig = store.transact.bind(store);
  let depth = 0;
  store.transact = (fn, info = {}) => {
    if (depth || info.noLog) return orig(fn, info);
    const before = priceState(store);
    depth++;
    try {
      const r = orig(fn, info);
      const e = buildEntry(before, priceState(store), {});
      if (e) {
        const b = loadBase(store) || { state: before, ids: [], at: new Date().toISOString() };
        b.ids = [...new Set([...b.ids, ...e.items.map((i) => i.id)])];
        saveBase(store, b);
        store.emit({ source: 'pricelog' });
      }
      return r;
    } finally { depth--; }
  };
}

// まだ履歴に残していない変更（基準→今）。差がなければ null
export function pendingEntry(store) {
  const b = loadBase(store);
  if (!b) return null;
  const e = buildEntry(b.state, priceState(store), { at: new Date().toISOString(), dev: store.deviceId, src: '変更' });
  if (!e) return null;
  // 同期で届いたもう1台の変更は混ぜない（この端末で変えた項目だけ）
  e.items = e.items.filter((i) => b.ids.includes(i.id));
  return e.items.length ? e : null;
}

// 「変更完了」：今までの変更を1件の履歴にして、基準を消す
export function commitPriceLog(store) {
  const e = pendingEntry(store);
  saveBase(store, null);
  if (e) store.transact((t) => t.put('priceLog', e), { label: '変更履歴', noLog: true });
  else store.emit({ source: 'pricelog' });
  return e;
}

// 下の帯に出す一言
export function pendingSummary(e) {
  const n = e.items.length;
  const d = e.all[1] - e.all[0];
  return `${esc(e.items[0].name)}${n > 1 ? ` ほか${n - 1}項目` : ''}・合計 ${d === 0 ? '±0' : (d > 0 ? '+' : '−') + yen(Math.abs(d))}`;
}

// ---------- 行の差分 ----------
// 同じ位置で同じ名前 → 名前が同じ → 残りは同じ位置どうし、の順で対応づける
export function lineDiff(from, to) {
  const F = from || []; const T = to || [];
  const used = new Set(); const pair = new Array(T.length).fill(-1);
  T.forEach((l, i) => { if (F[i] && F[i].n === l.n) { pair[i] = i; used.add(i); } });
  T.forEach((l, i) => { if (pair[i] < 0) { const j = F.findIndex((f, k) => !used.has(k) && f.n === l.n); if (j >= 0) { pair[i] = j; used.add(j); } } });
  T.forEach((l, i) => { if (pair[i] < 0 && F[i] && !used.has(i)) { pair[i] = i; used.add(i); } });
  const out = [];
  T.forEach((l, i) => {
    const f = pair[i] >= 0 ? F[pair[i]] : null;
    if (!f) out.push({ kind: 'add', n: l.n, to: l });
    else if (f.n !== l.n || f.u !== l.u || f.q !== l.q) out.push({ kind: 'chg', n: l.n, oldN: f.n !== l.n ? f.n : null, from: f, to: l });
  });
  F.forEach((f, k) => { if (!used.has(k)) out.push({ kind: 'del', n: f.n, from: f }); });
  return out;
}

// ---------- 表示 ----------
const num = (v) => (v < 0 ? '-' : '') + Math.abs(v).toLocaleString('ja-JP');
const dlt = (d) => (d ? `<span class="lg-d ${d > 0 ? 'neg' : 'pos'}">${d > 0 ? '+' : '−'}${yen(Math.abs(d))}</span>` : '<span class="lg-d muted">±0</span>');
const ba = (b, a) => `${yen(b)} → <b>${yen(a)}</b>`;
const hl = (old, nu, fmt) => (old === nu ? fmt(nu) : `<s>${fmt(old)}</s> <b class="lg-hl">${fmt(nu)}</b>`);
const pad = (n) => String(n).padStart(2, '0');
const localDate = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const WEEK = '日月火水木金土';
const dateHead = (iso) => { const d = new Date(iso); return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日（${WEEK[d.getDay()]}）`; };
const timeOf = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function lineHTML(x) {
  if (x.kind === 'add') return `<div class="lg-ln"><span class="lg-n"><i class="lg-tag add">追加</i>${esc(x.n)}</span><span class="lg-m">${num(x.to.u)} × ${num(x.to.q)}</span>${dlt(lineAmount(x.to))}</div>`;
  if (x.kind === 'del') return `<div class="lg-ln"><span class="lg-n"><i class="lg-tag del">削除</i>${esc(x.n)}</span><span class="lg-m"><s>${num(x.from.u)} × ${num(x.from.q)}</s></span>${dlt(-lineAmount(x.from))}</div>`;
  const what = [x.from.u !== x.to.u ? '単価' : '', x.from.q !== x.to.q ? '数量' : '', x.oldN ? '名前' : ''].filter(Boolean).join('・');
  return `<div class="lg-ln"><span class="lg-n">${x.oldN ? `<s>${esc(x.oldN)}</s> ` : ''}${esc(x.n)}${what ? `<i class="lg-tag">${what}</i>` : ''}</span>
    <span class="lg-m">${hl(x.from.u, x.to.u, num)} × ${hl(x.from.q, x.to.q, num)}<br>${ba(lineAmount(x.from), lineAmount(x.to))}</span>${dlt(lineAmount(x.to) - lineAmount(x.from))}</div>`;
}

function itemHTML(i, showName, brief = false) {
  const head = (tag) => (!showName ? (tag ? `<div class="lg-it"><i class="lg-tag ${tag[1]}">${tag[0]}</i></div>` : '') : `<div class="lg-it"><b>${esc(i.name)}</b>${tag ? `<i class="lg-tag ${tag[1]}">${tag[0]}</i>` : ''}<span class="lg-it-a">${ba(i.cb, i.ca)}</span>${dlt(i.ca - i.cb)}</div>`);
  if (brief) return head(i.added ? ['追加', 'add'] : i.removed ? ['削除', 'del'] : null);
  if (i.auto) return head(null) + `<div class="lg-ln"><span class="lg-n">率</span><span class="lg-m">${hl(i.rb, i.ra, (v) => v + '%')}</span>${dlt(i.ca - i.cb)}</div>`;
  if (i.added) return head(['項目を追加', 'add']);
  if (i.removed) return head(['項目を削除', 'del']);
  const diff = i.from && i.to ? lineDiff(i.from, i.to) : [];
  const rows = diff.map(lineHTML).join('') || (i.fixed ? '<div class="lg-ln"><span class="lg-n">確定額を入力</span></div>' : !i.from && i.to ? lineDiff(null, i.to).map(lineHTML).join('') : '<div class="lg-ln"><span class="lg-n">見積もり額を変更</span></div>');
  return head(i.fixed ? ['確定', ''] : null) + rows;
}

function entryHTML(e, { itemId, myDev }) {
  const items = itemId ? e.items.filter((i) => i.id === itemId) : e.items;
  if (!items.length) return '';
  const own = items.reduce((a, i) => a + (i.ca - i.cb), 0);
  const sv = e.svc[1] - e.svc[0]; const tx = e.tax[1] - e.tax[0]; const all = e.all[1] - e.all[0];
  const who = e.dev && myDev && e.dev !== myDev ? '<i class="lg-tag">もう1台の端末</i>' : '';
  const title = items.length === 1 ? esc(items[0].name) : `${esc(items[0].name)} ほか${items.length - 1}項目`;
  // 内訳：項目の小計、サービス料・消費税の増減、見積もり合計
  const bd = [
    sv ? `<div class="lg-bd"><span>サービス料</span><span>${ba(e.svc[0], e.svc[1])}</span>${dlt(sv)}</div>` : '',
    tx ? `<div class="lg-bd"><span>消費税</span><span>${ba(e.tax[0], e.tax[1])}</span>${dlt(tx)}</div>` : '',
    `<div class="lg-bd lg-all"><span>見積もり合計</span><span>${ba(e.all[0], e.all[1])}</span>${dlt(all)}</div>`,
  ].join('');
  const showName = items.length > 1;
  // 見積書の取り込みなど一度に多くの項目が変わったときは、項目ごとの金額だけ出す
  const body = items.map((i) => itemHTML(i, showName, items.length > 3)).join('');
  const itemLine = items.length === 1 ? `<div class="lg-bd"><span>${itemId ? 'この項目' : '項目の小計'}</span><span>${ba(items[0].cb, items[0].ca)}</span>${dlt(own)}</div>` : '';
  return `<div class="lg">
    <div class="lg-h"><span class="lg-t">${timeOf(e.at)}</span><b class="lg-title">${itemId ? esc(e.src || '変更') : title}</b>${who}${dlt(itemId ? own : all)}</div>
    ${body}<div class="lg-sum">${itemLine}${bd}</div>
  </div>`;
}

// 履歴の一覧（itemId を渡すとその項目だけ）
export function priceLogHTML(entries, { itemId = null, myDev = null, empty = '', pending = null } = {}) {
  const list = entries.filter((e) => !itemId || e.items.some((i) => i.id === itemId)).sort((a, b) => (a.at < b.at ? 1 : -1));
  const pend = pending && (!itemId || pending.items.some((i) => i.id === itemId)) ? `<div class="lg-day lg-pend-h">未記録の変更（「変更完了」を押すと履歴に残ります）</div><div class="lg-pend">${entryHTML(pending, { itemId, myDev })}</div>` : '';
  if (!list.length) return pend ? `<div class="lg-list">${pend}</div>` : empty;
  let out = pend; let day = '';
  for (const e of list) {
    const d = localDate(e.at);
    if (d !== day) { out += `<div class="lg-day">${dateHead(e.at)}</div>`; day = d; }
    out += entryHTML(e, { itemId, myDev });
  }
  return `<div class="lg-list">${out}</div>`;
}

// 1.9.0 で変更のたびに自動で残っていた履歴を消す（「変更完了」で残したものは src が「変更」）
export function purgeAutoLogs(store) {
  const old = store.list('priceLog').filter((e) => e.src !== '変更');
  if (old.length) store.transact((t) => old.forEach((e) => t.remove('priceLog', e.id)), { label: '変更履歴の整理', noLog: true });
  return old.length;
}

// 見積書を取り込み直したときは、その状態を新しい基準にする（「未記録の変更」に出さない）
export function resetPriceBase(store) { saveBase(store, null); store.emit({ source: 'pricelog' }); }
