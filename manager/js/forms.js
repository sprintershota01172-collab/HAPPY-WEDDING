// 入力・編集のシート。保存はすべて store を通し、計算は calc に任せる。
import { esc, openSheet, closeSheet, fieldsHTML, validate, toast, undo, $, $$, bindForm } from './ui.js';
import { yen, fmtCur, toJPY, CURRENCIES, parseAmount } from './money.js';
import { WEDDING_CATS, TRIP_CATS, TRIP_BOOKING_CATS, OWNERS, SIDES, RELS, RSVP, INVITE, INCOME_TYPES, METHODS, TRIP_STATUS, todayISO, fmtDate, tripDaysSeed, isISODate } from './model.js';
import { weddingItemCalc, tripItemCalc, paymentJPY } from './calc.js';
import { newId } from './store.js';
import { linesSum, hasLines, autoAmounts } from './lines.js';
import { priceLogHTML, pendingEntry } from './pricelog.js';
import { prepareFile, putBlob, getBlob, delBlob, blobToDataURL, dataURLToBlob } from './files.js';

let A = null;
export function initForms(app) { A = app; }
const S = () => A.store;
const opts = (o) => Object.entries(o);
const list = (arr) => arr.map((x) => [x, x]);
const has = (v) => v !== null && v !== undefined && v !== '';
// 計算用の項目（自動計算の額を含む画面用の版）
const dbItem = (it) => (it && A.ctx().db.weddingItems.find((x) => x.id === it.id)) || it;
const ownerOpts = opts(OWNERS);

function accountOpts({ withNone = true, kind } = {}) {
  const out = S().list('accounts').filter((a) => !kind || a.kind === kind).map((a) => [a.id, `${a.name}（${OWNERS[a.owner] || ''}${a.kind === 'invest' ? '・投資' : ''}）`]);
  if (withNone) out.push(['none', '資金から差し引かない（登録前に支払い済み・親が直接支払いなど）']);
  return out;
}
function defaultAccount() {
  const last = A.prefs.lastAccount;
  const accs = S().list('accounts');
  if (last && (last === 'none' || accs.some((a) => a.id === last))) return last;
  return accs.find((a) => a.kind !== 'invest')?.id || 'none';
}
function histPush(rec, value) {
  const hist = (rec?.hist || []).slice();
  const last = hist[hist.length - 1];
  if (last && last.v === value) return hist;
  const d = todayISO();
  if (last && last.d === d) hist[hist.length - 1] = { d, v: value }; else hist.push({ d, v: value });
  return hist;
}
function deleteWithUndo(label, entries) {
  // entries: [[col, id], ...]
  S().transact((t) => entries.forEach(([c, id]) => t.remove(c, id)), { label });
  closeSheet();
  undo(`${label}を削除しました`, () => S().transact((t) => entries.forEach(([c, id]) => t.restore(c, id))));
}

// ---------- 添付 ----------
function filesBlock(parentCol, parentId) {
  if (!parentId) return '<p class="hint muted tiny">保存すると見積書・領収書の写真を添付できます。</p>';
  const files = S().list('files').filter((f) => f.parent?.id === parentId);
  return `<div class="field full"><span class="lbl">見積書・請求書・領収書</span><div class="files" data-files="${parentCol}:${parentId}">
    ${files.map((f) => `<button type="button" class="file" data-act="open-file" data-id="${f.id}" data-file-id="${f.id}" aria-label="${esc(f.name)}を開く">${esc(f.type.startsWith('image/') ? '' : (f.name || 'ファイル').slice(0, 14))}</button>`).join('')}
    <label class="file file-add">＋ 追加<input type="file" accept="image/*,application/pdf" data-add-file="${parentCol}:${parentId}" multiple></label>
  </div></div>`;
}
export async function hydrateFiles(root) {
  for (const el of root.querySelectorAll('[data-file-id]')) {
    const f = S().get('files', el.dataset.fileId);
    if (!f || !f.type.startsWith('image/')) continue;
    const blob = await getBlob(f.id).catch(() => null);
    if (blob) { const img = document.createElement('img'); img.alt = f.name; img.src = URL.createObjectURL(blob); el.prepend(img); }
    else el.textContent = '同期待ち';
  }
  root.querySelectorAll('[data-add-file]').forEach((input) => input.addEventListener('change', async () => {
    const [col, id] = input.dataset.addFile.split(':');
    for (const file of input.files) {
      try {
        const p = await prepareFile(file);
        const fid = newId();
        await putBlob(fid, p.blob);
        S().put('files', { id: fid, name: p.name, type: p.type, size: p.blob.size, parent: { col, id }, createdAt: new Date().toISOString() });
        A.uploadFile(fid, p).catch(() => {});
      } catch (e) { toast(e.message || '添付できませんでした'); }
    }
    const block = root.querySelector(`[data-files="${col}:${id}"]`)?.closest('.field');
    if (block) { block.outerHTML = filesBlock(col, id); hydrateFiles(root); }
  }));
}
export async function openFile(id) {
  const f = S().get('files', id);
  if (!f) return;
  let blob = await getBlob(id).catch(() => null);
  if (!blob && A.downloadFile) { const url = await A.downloadFile(id).catch(() => null); if (url) { blob = await dataURLToBlob(url); await putBlob(id, blob); } }
  if (!blob) { toast('この端末にファイルがありません（相手の端末からの同期待ち）'); return; }
  const url = URL.createObjectURL(blob);
  openSheet({
    title: f.name || '添付ファイル', tall: true,
    html: `${f.type.startsWith('image/') ? `<img src="${url}" alt="${esc(f.name)}" style="width:100%;border-radius:10px">` : `<p><a class="btn block" href="${url}" target="_blank" rel="noopener">ファイルを開く</a></p>`}
      <div class="btn-row"><a class="btn ghost" href="${url}" download="${esc(f.name)}">保存</a><button class="btn danger" data-act="delete-file" data-id="${id}">添付を削除</button></div>`,
  });
}
export function deleteFile(id) {
  const f = S().get('files', id);
  S().remove('files', id);
  closeSheet();
  undo('添付を削除しました', () => S().transact((t) => t.restore('files', id)));
  setTimeout(() => { if (!S().get('files', id)) delBlob(id).catch(() => {}); }, 8000);
  return f;
}

// ---------- 支払いのリスト（項目の中） ----------
function itemPayments(itemId) {
  const ps = S().list('payments').filter((p) => p.itemId === itemId).sort((a, b) => ((a.paidOn || a.due || '9') < (b.paidOn || b.due || '9') ? -1 : 1));
  const rates = A.ctx().db.rates;
  if (!ps.length) return '<p class="muted small">支払いの記録はまだありません。</p>';
  return `<div class="list sub-list">${ps.map((p) => `<button type="button" class="row ${p.status === 'paid' ? 'is-paid' : ''}" data-act="edit-payment" data-id="${p.id}" data-return="item">
    <div class="row-main"><div class="row-title">${esc(p.title || (p.status === 'paid' ? '支払い' : '支払い予定'))}</div><div class="row-sub">${p.status === 'paid' ? fmtDate(p.paidOn, { year: true }) + ' 支払い' : (p.due ? fmtDate(p.due, { year: true }) + ' 期限' : '期限未設定')}${p.method ? '・' + esc(p.method) : ''}</div></div>
    <div class="row-end"><span class="row-amt">${yen(paymentJPY(p, rates).jpy)}</span><span class="chip ${p.status === 'paid' ? 'paid' : 'unpaid'}">${p.status === 'paid' ? '支払い済み' : '予定'}</span></div></button>`).join('')}</div>`;
}

// ---------- 結婚式の費用項目 ----------
const W_INFO = [
  { k: 'name', t: 'text', label: '項目名', req: true, full: true, ph: '例 会場装花（メイン・ゲスト卓）' },
  { k: 'cat', t: 'select', label: 'カテゴリー', opts: list(WEDDING_CATS) },
  { k: 'vendor', t: 'text', label: '支払い先', ph: '例 ミライエウェディング' },
  { k: 'due', t: 'date', label: '支払い期限' },
  { k: 'method', t: 'select', label: '支払い方法', opts: [['', '未定'], ...list(METHODS)] },
  { k: 'unplanned', t: 'toggle', label: '予定外の追加項目', hint: '当初の予定になかった支出として分析に出します', more: true },
  { k: 'memo', t: 'textarea', label: 'メモ', more: true },
];
const W_MONEY = [
  { k: 'initial', t: 'amount', label: '当初見積もり', req: true },
  { k: 'latest', t: 'amount', label: '最新見積もり', hint: '空欄なら当初見積もり' },
  { k: 'final', t: 'amount', label: '最終確定金額', hint: '入れるとこれを最優先' },
  { k: 'paidTotal', t: 'amount', label: '支払い済み額', hint: '変えると差額を支払い記録で自動調整' },
  { k: 'reason', t: 'text', label: '増額・減額の理由', full: true, ph: '例 ゲスト卓を8卓→10卓に変更' },
];
const W_FIELDS = [...W_INFO, ...W_MONEY];

// 支払い済み額の手入力：差額を支払い記録で調整する（支払い済みは記録の合計だけで計算するため）
const MANUAL_PAID = '支払い済み額の手入力';
// 減らすときは、手入力で足した差額から先に減らす
function paidOf(itemId) {
  const rates = A.ctx().db.rates;
  const pays = S().list('payments').filter((p) => p.itemId === itemId && p.status === 'paid');
  return { pays, total: pays.reduce((a, p) => a + paymentJPY(p, rates).jpy, 0) };
}
function paidAdjustError(itemId, target) {
  if (target == null) return null;
  const { pays, total } = paidOf(itemId);
  if (target >= total) return null;
  const reducible = pays.filter((p) => !p.cur || p.cur === 'JPY').reduce((a, p) => a + Number(p.amount || 0), 0);
  return total - target > reducible ? '外貨で払った分は、下の「支払い」から個別に直してください' : null;
}
function adjustPaid(itemId, scope, target, local = false) {
  if (target == null || !itemId) return 0;
  const { pays, total } = paidOf(itemId);
  const diff = target - total;
  if (!diff) return 0;
  S().transact((t) => {
    if (diff > 0) {
      t.put('payments', { id: newId(), scope, itemId, title: MANUAL_PAID, amount: diff, cur: 'JPY', jpy: null, status: 'paid', due: '', paidOn: todayISO(), accountId: 'none', payer: 'shared', method: '', local, memo: '費用の画面で支払い済み額を変えたときの差額です。口座から差し引くなら支払い元を選んでください。', files: [] });
      return;
    }
    let rest = -diff;
    const jpyPays = pays.filter((p) => !p.cur || p.cur === 'JPY').sort((a, b) => (b.title === MANUAL_PAID) - (a.title === MANUAL_PAID) || String(b.paidOn || '').localeCompare(String(a.paidOn || '')));
    for (const p of jpyPays) {
      if (rest <= 0) break;
      const amt = Number(p.amount || 0);
      if (amt <= rest) { t.remove('payments', p.id); rest -= amt; } else { t.patch('payments', p.id, { amount: amt - rest }); rest = 0; }
    }
  }, { label: '支払い済み額' });
  return diff;
}
function liveCalcHTML() {
  return '<div class="calc-line live-calc" aria-live="polite"></div>';
}
// 金額欄を変えるたびに、見込み額・未払いをその場で計算して見せる
function bindLiveCalc(root, costOf) {
  const box = root.querySelector('.live-calc');
  if (!box) return;
  const num = (k) => { const el = root.querySelector(`[data-k="${k}"]`); if (!el || el.closest('[data-show][hidden]')) return null; return String(el.value).trim() ? parseAmount(el.value) : null; };
  const upd = () => {
    const cost = costOf(num);
    const paid = num('paidTotal') ?? 0;
    const unpaid = cost == null ? null : cost - paid;
    box.innerHTML = `<span>見込み額</span><span>${cost == null ? '—' : yen(cost)}</span><span>支払い済み</span><span class="pos">${yen(paid)}</span><span class="total">未払い</span><span class="total ${unpaid > 0 ? 'warn' : unpaid < 0 ? 'neg' : 'pos'}">${unpaid == null ? '—' : unpaid < 0 ? '払いすぎ ' + yen(-unpaid) : yen(unpaid)}</span>`;
  };
  root.addEventListener('input', upd); root.addEventListener('change', upd); upd();
}
const fs = (title, html, extra = '') => `<section class="fs"><h3 class="fs-h"><span>${title}</span>${extra}</h3>${html}</section>`;

// ---------- 見積もりの明細の行（追加・削除・名前）。単価と数量は結婚式タブの一覧で入力する ----------
function lineHTML(l = {}) {
  return `<div class="line" data-line data-u="${Number(l.u) || 0}" data-q="${has(l.q) ? Number(l.q) : 1}" data-note="${esc(l.note || '')}">
    <input class="ln-n" value="${esc(l.n || '')}" placeholder="内容" maxlength="80" aria-label="内容" enterkeyhint="done" autocomplete="off">
    <label class="ln-s" title="サービス料の対象"><input type="checkbox" class="ln-svc"${l.svc === false ? '' : ' checked'}><span>サ</span></label>
    <button type="button" class="line-del" data-line-del aria-label="この行を削除"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
  </div>`;
}
function linesBlock(lines) {
  return `<p class="hint muted tiny" style="margin:0 0 8px">単価と数量は、結婚式タブの一覧で入力します。ここでは行の追加・削除・名前の変更ができます。「サ」はサービス料の対象です。</p>
    <div class="lines" data-lines>${(lines || []).map(lineHTML).join('')}</div>
    <button type="button" class="btn ghost lines-add" data-line-add>＋ 行を追加</button>`;
}
function readLines(root) {
  const out = [];
  for (const el of root.querySelectorAll('[data-line]')) {
    const n = el.querySelector('.ln-n').value.trim();
    if (!n) continue;
    out.push({ n, u: Number(el.dataset.u) || 0, q: Number(el.dataset.q) || 0, note: el.dataset.note || '', svc: el.querySelector('.ln-svc').checked });
  }
  return { lines: out };
}
function bindLines(root, onChange) {
  const box = root.querySelector('[data-lines]');
  if (!box) return;
  // 明細の行があるときは、見積もり額は行の合計で決まるので金額の欄を隠す
  const upd = () => {
    const any = box.children.length > 0;
    for (const k of ['initial', 'latest']) { const f = root.querySelector(`[data-k="${k}"]`)?.closest('.field'); if (f) f.hidden = any; }
    onChange();
  };
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-line-add]')) {
      box.insertAdjacentHTML('beforeend', lineHTML({ q: 1 }));
      box.lastElementChild.querySelector('.ln-n').focus(); upd();
    } else if (e.target.closest('[data-line-del]')) {
      e.target.closest('[data-line]').remove(); upd();
    }
  });
  upd();
}
function linesTotalOnScreen(root) {
  const box = root.querySelector('[data-lines]');
  if (!box || !box.children.length) return null;
  return linesSum(readLines(root).lines);
}

export function editWeddingItem(id, preset = {}) {
  const rec = id ? S().get('weddingItems', id) : { cat: preset.cat || WEDDING_CATS[0], method: '', unplanned: false, ...preset };
  const db = A.ctx().db;
  const it = id ? dbItem(rec) : rec;
  const c = id ? weddingItemCalc(it, db.payments.filter((p) => p.itemId === id), db.rates) : null;
  const v = { ...rec, paidTotal: id ? (c.paid || null) : null };
  const auto = rec.auto;
  let moneyFields = W_MONEY;
  let top = liveCalcHTML();
  if (auto) {
    // サービス料・消費税: 金額は明細から自動。率だけ変えられる
    const g = db.weddingItems.filter((x) => x.est === rec.est);
    const { svcBase, taxBase } = autoAmounts(g);
    moneyFields = [{ k: 'autoRate', t: 'number', label: `${auto.type === 'service' ? 'サービス料' : '消費税'}の率（%）`, req: true }, ...W_MONEY.filter((f) => ['final', 'paidTotal', 'reason'].includes(f.k))];
    v.autoRate = auto.rate;
    top = `<div class="calc-line" style="margin-bottom:12px"><span>${auto.type === 'service' ? '（サ）の明細の合計' : '項目の合計＋サービス料'}</span><span>${yen(auto.type === 'service' ? svcBase : taxBase)}</span><span>× ${esc(auto.rate)}%（1円未満切り捨て）</span><span>${yen(it._auto ?? 0)}</span></div>` + top;
  }
  const money = fs('金額', top + fieldsHTML(moneyFields, v), c && c.planned ? `<span class="tiny muted">支払い予定 ${yen(c.planned)}</span>` : '');
  const detail = auto ? '' : fs('見積もりの明細', linesBlock(rec.lines), hasLines(rec) ? `<span class="tiny muted">${rec.lines.length}行</span>` : '');
  const info = fs('内容', fieldsHTML(W_INFO, v));
  openSheet({
    title: id ? '費用項目' : '費用項目を追加',
    tall: true,
    html: `${id ? money + detail + info : info + money + detail}
      ${id ? fs('支払い', `${itemPayments(id)}<div class="btn-row"><button type="button" class="btn" data-act="item-pay" data-id="${id}" data-mode="paid">支払いを記録</button><button type="button" class="btn ghost" data-act="item-pay" data-id="${id}" data-mode="planned">支払い予定を追加</button></div>`) : ''}
      ${fs('添付', filesBlock('weddingItems', id))}
      ${id ? fs('変更履歴', priceLogHTML(db.priceLog || [], { itemId: id, myDev: A.ctx().dev, pending: pendingEntry(S()), empty: '<p class="tiny muted">まだ記録はありません。単価や数量を変えて「変更完了」を押すと、ここに残ります。</p>' })) : ''}
      ${id ? `<div class="danger-zone"><button type="button" class="btn ghost" data-act="split-item" data-col="weddingItems" data-id="${id}">内訳に分ける</button><button type="button" class="btn danger" data-act="delete-witem" data-id="${id}">削除</button></div>` : ''}`,
    focus: id ? null : '[data-k="name"]',
    noEnter: true,
    onMount: (root) => {
      hydrateFiles(root);
      const costOf = (n) => n('final') ?? (auto ? (it._auto ?? null) : linesTotalOnScreen(root) ?? n('latest') ?? n('initial'));
      bindLiveCalc(root, costOf);
      bindLines(root, () => root.dispatchEvent(new Event('change')));
    },
    onSave: (root) => saveWeddingItem(root, id),
  });
}
function saveWeddingItem(root, id) {
  const cur = id ? S().get('weddingItems', id) : null;
  const auto = cur?.auto;
  const fields = auto ? [...W_INFO, { k: 'autoRate', t: 'number', label: '率', req: true }, ...W_MONEY.filter((f) => ['final', 'paidTotal', 'reason'].includes(f.k))] : W_FIELDS.map((f) => (f.k === 'initial' ? { ...f, req: false } : f));
  const lr = auto ? { lines: null } : readLines(root);
  if (lr.error) { toast(lr.error); lr.el?.querySelector('input')?.focus(); return false; }
  const lines = lr.lines;
  const r = validate(root, fields, (x) => {
    const e = {};
    const pe = paidAdjustError(id, x.paidTotal); if (pe) e.paidTotal = pe;
    if (!auto && !(lines && lines.length) && x.initial == null) e.initial = '当初見積もりか明細を入力してください';
    if (auto && !(Number(x.autoRate) >= 0 && Number(x.autoRate) <= 100)) e.autoRate = '0〜100の数字で入力してください';
    return e;
  });
  if (!r.ok) return false;
  const { paidTotal, autoRate, ...v } = r.v;
  if (auto) {
    v.auto = { ...auto, rate: Number(autoRate) };
    delete v.initial; delete v.latest;
  } else if (lines && lines.length) {
    // 明細がなかった項目に行を足したときは、今の見積もり額を最初の行の単価にする（見積もりが0円にならないように）
    if (!(cur && hasLines(cur)) && lines.every((l) => !l.u)) {
      const est = cur ? (has(cur.latest) ? cur.latest : cur.initial) : v.initial;
      if (est) lines[0] = { ...lines[0], u: Number(est), q: 1 };
    }
    // 明細があるときは、明細の合計が見積もり額（初めてなら当初見積もりにも入れる）
    const sumL = linesSum(lines);
    v.lines = lines;
    if (v.initial == null) v.initial = cur && has(cur.initial) ? cur.initial : sumL;
    v.latest = sumL === v.initial ? null : sumL;
  } else {
    v.lines = [];
  }
  const est = auto ? null : (has(v.final) ? v.final : has(v.latest) ? v.latest : v.initial);
  if (id) S().patch('weddingItems', id, { ...v, hist: est === null ? (cur.hist || []) : histPush(cur, est) }, { label: '費用項目' });
  else { id = newId(); S().put('weddingItems', { id, ...v, files: [], hist: histPush(null, est) }, { label: '費用項目' }); }
  const before = paidOf(id).total;
  const target = paidTotal === undefined ? null : (paidTotal ?? (cur ? 0 : null));
  const diff = adjustPaid(id, 'wedding', target);
  toast(diff ? `保存しました（支払い済み ${yen(before)} → ${yen(before + diff)}）` : '保存しました');
  return id;
}
export function deleteWeddingItem(id) {
  const pays = S().list('payments').filter((p) => p.itemId === id).map((p) => ['payments', p.id]);
  deleteWithUndo('費用項目' + (pays.length ? `と支払い${pays.length}件` : ''), [['weddingItems', id], ...pays]);
}

// ---------- 旅行の費用項目 ----------
const T_INFO = [
  { k: 'name', t: 'text', label: '項目名', req: true, full: true, ph: '例 ホノルル往復航空券' },
  { k: 'cat', t: 'select', label: 'カテゴリー', opts: list(TRIP_CATS) },
  { k: 'phase', t: 'chips', label: '区分', opts: [['booking', '旅行前の予約費用'], ['local', '旅行中の現地支出']] },
  { k: 'vendor', t: 'text', label: '予約先', ph: '例 JAL公式サイト' },
  { k: 'ref', t: 'text', label: '予約番号', show: 'phase=booking' },
  { k: 'status', t: 'select', label: '予約状況', opts: list(TRIP_STATUS), show: 'phase=booking' },
  { k: 'method', t: 'select', label: '支払い方法', opts: [['', '未定'], ...list(METHODS)], more: true },
  { k: 'memo', t: 'textarea', label: 'メモ', more: true },
];
const T_MONEY = [
  { k: 'budget', t: 'amount', label: '予想額（円）', hint: '予約前のおおよその金額' },
  { k: 'booked', t: 'money', cur: 'cur', label: '予約金額', full: true, show: 'phase=booking', hint: '外貨なら通貨を選択' },
  { k: 'paidTotal', t: 'amount', label: '支払い済み額（円）', show: 'phase=booking&cur=JPY', hint: '変えると差額を支払い記録で自動調整' },
];
const T_FIELDS = [...T_INFO, ...T_MONEY];
export function editTripItem(id, preset = {}) {
  const rec = id ? S().get('tripItems', id) : { cat: preset.phase === 'local' ? '食事' : '航空券', phase: preset.phase || 'booking', cur: A.prefs.tripCur || 'JPY', status: '未予約', ...preset };
  const db = A.ctx().db;
  const c = id ? tripItemCalc(rec, db.payments.filter((p) => p.itemId === id), db.rates, { ended: db.trip.ret && todayISO() > db.trip.ret }) : null;
  const v = { ...rec, paidTotal: c && c.paid ? c.paid : null };
  const foreign = rec.cur && rec.cur !== 'JPY';
  const fixed = c && (foreign || rec.phase === 'local') ? `<div class="calc-line" style="margin-bottom:12px"><span>見込み額（円）</span><span>${yen(c.cost)}</span>${foreign && has(rec.booked) ? `<span>未払いの外貨</span><span>${fmtCur(c.remainingCur, rec.cur)}</span>` : ''}<span>支払い済み</span><span class="pos">${yen(c.paid)}</span><span class="total">未払い</span><span class="total warn">${yen(c.unpaid)}</span>${c.budget ? `<span>予算との差</span><span class="${c.over > 0 ? 'neg' : 'pos'}">${yen(c.over, { sign: true })}</span>` : ''}</div>` : '';
  const money = fs('金額', (fixed || liveCalcHTML()) + fieldsHTML(T_MONEY, v));
  const info = fs('内容', fieldsHTML(T_INFO, v));
  const payBtns = id ? `<div class="btn-row"><button type="button" class="btn" data-act="item-pay" data-id="${id}" data-mode="paid">${rec.phase === 'local' ? '支出を記録' : '支払いを記録'}</button>${rec.phase === 'local' ? '' : `<button type="button" class="btn ghost" data-act="item-pay" data-id="${id}" data-mode="planned">支払い予定を追加</button>`}</div>` : '';
  openSheet({
    title: id ? '旅行の費用' : '旅行の費用を追加',
    html: `${id ? money + info : info + money}
      ${id ? fs('支払い', itemPayments(id) + payBtns) : ''}
      ${fs('添付', filesBlock('tripItems', id))}
      ${id ? `<div class="danger-zone"><button type="button" class="btn ghost" data-act="split-item" data-col="tripItems" data-id="${id}">内訳に分ける</button><button type="button" class="btn danger" data-act="delete-titem" data-id="${id}">削除</button></div>` : ''}`,
    focus: id ? null : '[data-k="name"]',
    onMount: (root) => {
      hydrateFiles(root);
      if (!fixed) bindLiveCalc(root, (n) => { const cur = root.querySelector('[data-k="cur"]')?.value || 'JPY'; if (cur !== 'JPY') return null; return n('booked') ?? n('budget'); });
    },
    onSave: (root) => saveTripItem(root, id),
  });
}
function saveTripItem(root, id) {
  const r = validate(root, T_FIELDS, (x) => {
    if (x.phase === 'booking' && x.booked == null && x.budget == null) return { budget: '予想額か予約金額のどちらかを入力してください' };
    const e = paidAdjustError(id, x.paidTotal); return e ? { paidTotal: e } : null;
  });
  if (!r.ok) return false;
  const { paidTotal, ...v } = r.v;
  if (v.phase === 'local') { v.booked = null; v.cur = v.cur || 'JPY'; }
  if (v.budget == null) v.budget = 0;
  if (v.cur && v.cur !== 'JPY') A.prefs.tripCur = v.cur;
  if (v.cur && v.cur !== 'JPY' && !S().get('rates', v.cur)) S().put('rates', { id: v.cur, rate: null, updatedOn: '' });
  const snap = A.ctx().db;
  const tmp = { ...(id ? S().get('tripItems', id) : {}), ...v, id: id || 'tmp' };
  const cost = tripItemCalc(tmp, snap.payments.filter((p) => p.itemId === id), snap.rates).cost;
  const cur = id ? S().get('tripItems', id) : null;
  if (id) S().patch('tripItems', id, { ...v, hist: histPush(cur, cost) }, { label: '旅行の費用' });
  else { id = newId(); S().put('tripItems', { id, ...v, files: [], hist: histPush(null, cost) }, { label: '旅行の費用' }); }
  const before = paidOf(id).total;
  const target = paidTotal === undefined ? null : (paidTotal ?? (cur ? 0 : null));
  const diff = adjustPaid(id, 'trip', target);
  if (v.cur && v.cur !== 'JPY' && !(snap.rates[v.cur] > 0)) setTimeout(() => editRate(v.cur), 50);
  toast(diff ? `保存しました（支払い済み ${yen(before)} → ${yen(before + diff)}）` : '保存しました');
  return id;
}
export function deleteTripItem(id) {
  const pays = S().list('payments').filter((p) => p.itemId === id).map((p) => ['payments', p.id]);
  deleteWithUndo('旅行の費用' + (pays.length ? `と支払い${pays.length}件` : ''), [['tripItems', id], ...pays]);
}

// 項目を保存してから、その項目の支払いを開く
export function itemPay(itemId, mode) {
  const root = $('#sheet-body');
  const isW = !!S().get('weddingItems', itemId);
  const saved = isW ? saveWeddingItem(root, itemId) : saveTripItem(root, itemId);
  if (saved === false) return;
  const it = S().get(isW ? 'weddingItems' : 'tripItems', itemId);
  editPayment(null, { itemId, status: mode, local: !isW && it.phase === 'local', returnTo: () => (isW ? editWeddingItem(itemId) : editTripItem(itemId)) });
}

// 内訳に分ける（総額は保ったまま新しい項目へ移す）
export function splitItem(col, id) {
  const it = S().get(col, id);
  const isW = col === 'weddingItems';
  const db = A.ctx().db;
  const base = isW ? weddingItemCalc(dbItem(it), db.payments.filter((p) => p.itemId === id), db.rates).base : (has(it.booked) && it.cur === 'JPY' ? Number(it.booked) : Number(it.budget) || 0);
  const fields = [
    { k: 'name', t: 'text', label: '新しい項目名', req: true, full: true, ph: isW ? '例 料理・飲み物（52名）' : '例 往復航空券' },
    { k: 'cat', t: 'select', label: 'カテゴリー', opts: list(isW ? WEDDING_CATS : TRIP_CATS) },
    { k: 'amount', t: 'amount', label: '移す金額', req: true, pos: true, hint: `「${it.name}」は ${yen(base)}` },
  ];
  openSheet({
    title: '内訳に分ける',
    html: `<p class="note" style="margin:0 0 12px">金額を新しい項目に移し、元の項目から同じ額を減らします。総額は変わりません。</p>${fieldsHTML(fields, { cat: isW ? WEDDING_CATS[2] : TRIP_CATS[0] })}`,
    focus: '[data-k="name"]', saveLabel: '分ける',
    onSave: (root) => {
      const r = validate(root, fields, (v) => (v.amount > base ? { amount: `元の金額（${yen(base)}）以下にしてください` } : null));
      if (!r.ok) return false;
      const nid = newId(); const amt = r.v.amount;
      S().transact((t) => {
        if (isW) {
          const patch = { initial: Math.max(0, Number(it.initial || 0) - amt) };
          if (has(it.latest)) patch.latest = Math.max(0, Number(it.latest) - amt);
          if (has(it.final)) patch.final = Math.max(0, Number(it.final) - amt);
          patch.hist = histPush(it, base - amt);
          t.patch(col, id, patch);
          t.put(col, { id: nid, name: r.v.name, cat: r.v.cat, vendor: it.vendor || '', initial: amt, latest: null, final: null, reason: '', due: '', method: it.method || '', unplanned: false, memo: '', hist: [{ d: todayISO(), v: amt }] });
        } else {
          const patch = { budget: Math.max(0, Number(it.budget || 0) - amt) };
          if (has(it.booked) && it.cur === 'JPY') patch.booked = Math.max(0, Number(it.booked) - amt);
          patch.hist = histPush(it, base - amt);
          t.patch(col, id, patch);
          t.put(col, { id: nid, name: r.v.name, cat: r.v.cat, phase: TRIP_BOOKING_CATS.includes(r.v.cat) ? 'booking' : 'local', budget: amt, booked: null, cur: 'JPY', vendor: '', ref: '', status: '未予約', method: '', memo: '', hist: [{ d: todayISO(), v: amt }] });
        }
      }, { label: '内訳' });
      toast(`「${r.v.name}」に ${yen(amt)} を移しました`);
      setTimeout(() => (isW ? editWeddingItem(nid) : editTripItem(nid)), 30);
      return false;
    },
  });
}

// ---------- 支払い ----------
function itemOptions() {
  const w = S().list('weddingItems').map((x) => [x.id, '結婚式｜' + x.name]);
  const t = S().list('tripItems').map((x) => [x.id, '旅行｜' + x.name]);
  return [['', '選択してください'], ...w, ...t];
}
function payFields(p) {
  return [
    { k: 'itemId', t: 'select', label: '費用項目', req: true, full: true, opts: itemOptions() },
    { k: 'status', t: 'chips', label: '状態', opts: [['planned', '支払い予定'], ['paid', '支払い済み']] },
    { k: 'amount', t: 'money', cur: 'cur', label: '金額', req: true, pos: true },
    { k: 'due', t: 'date', label: '支払い予定日', show: 'status=planned' },
    { k: 'paidOn', t: 'date', label: '支払った日', show: 'status=paid', req: true },
    { k: 'accountId', t: 'select', label: '支払い元の資金', full: true, show: 'status=paid', opts: accountOpts(), hint: '選んだ口座の残高から自動で差し引きます' },
    { k: 'jpy', t: 'amount', label: '確定した円額', show: 'status=paid&cur!=JPY', hint: 'カード明細の円額。空欄なら現在のレートで換算して確定' },
    { k: 'payer', t: 'chips', label: '負担した人', show: 'status=paid&accountId=none', opts: ownerOpts },
    { k: 'title', t: 'text', label: '内容', ph: '例 内金・2回目の支払い', more: !p.local },
    { k: 'method', t: 'select', label: '支払い方法', opts: [['', '未定'], ...list(METHODS)], more: true },
    { k: 'memo', t: 'textarea', label: 'メモ', more: true },
  ];
}
export function editPayment(id, preset = {}) {
  const today = todayISO();
  const rec = id ? S().get('payments', id) : {
    status: preset.status || 'planned', cur: 'JPY', paidOn: today, due: '', accountId: defaultAccount(), payer: 'shared', method: '', title: '', ...preset,
  };
  if (!id && rec.itemId) {
    const it = S().get('weddingItems', rec.itemId) || S().get('tripItems', rec.itemId);
    if (it) {
      if (!rec.method) rec.method = it.method || '';
      if (it.cur && !preset.cur) rec.cur = it.cur;
      if (rec.status === 'planned' && !rec.due && it.due) rec.due = it.due;
      if (preset.amount == null) {
        const db = A.ctx().db; const isW = !!S().get('weddingItems', it.id);
        const c = isW ? weddingItemCalc(dbItem(it), db.payments.filter((p) => p.itemId === it.id), db.rates) : tripItemCalc(it, db.payments.filter((p) => p.itemId === it.id), db.rates);
        const remain = c.unscheduled || (rec.status === 'paid' ? c.unpaid : 0);
        if (remain > 0 && (!it.cur || it.cur === 'JPY')) rec.amount = remain;
        else if (!isW && it.cur && it.cur !== 'JPY' && c.remainingCur > 0) rec.amount = c.remainingCur;
      }
    }
  }
  if (rec.status === 'paid' && rec.jpy == null && rec.cur !== 'JPY') rec.jpy = null;
  const fields = payFields(rec);
  const returnTo = preset.returnTo;
  openSheet({
    title: id ? (rec.local ? '現地支出' : '支払い') : rec.status === 'paid' ? '支払いを記録' : '支払い予定を追加',
    html: `${fieldsHTML(fields, rec)}<div id="pay-preview" class="calc-line" style="margin-top:12px" hidden></div>
      <div class="sec">${filesBlock('payments', id)}</div>
      ${id ? `<div class="danger-zone">${rec.status !== 'paid' ? `<button type="button" class="btn" data-act="mark-paid" data-id="${id}">支払い済みにする</button>` : ''}<button type="button" class="btn danger" data-act="delete-payment" data-id="${id}">削除</button></div>` : ''}`,
    focus: id || rec.amount ? null : '[data-k="amount"]',
    onMount: (root) => { hydrateFiles(root); payPreview(root); root.addEventListener('input', () => payPreview(root)); root.addEventListener('change', () => payPreview(root)); },
    onClose: undefined,
    onSave: (root) => {
      const ok = savePayment(root, id, rec);
      if (ok && returnTo) { setTimeout(returnTo, 30); }
      return ok;
    },
  });
}
function payPreview(root) {
  const el = root.querySelector('#pay-preview'); if (!el) return;
  const cur = root.querySelector('[data-k="cur"]')?.value || 'JPY';
  const amt = parseAmount(root.querySelector('[data-k="amount"]')?.value, { decimals: 2 });
  const rate = A.ctx().db.rates[cur];
  const acc = root.querySelector('[data-k="accountId"]')?.value;
  const status = root.querySelector('[data-k="status"]')?.value;
  const lines = [];
  if (cur !== 'JPY') lines.push(['円換算（1' + cur + '=' + (rate || '未登録') + '円）', amt != null && rate ? yen(toJPY(amt, rate)) : 'レートを登録してください']);
  if (status === 'paid' && acc && acc !== 'none' && amt != null) {
    const bal = A.ctx().c.accounts.find((x) => x.a.id === acc)?.balance ?? 0;
    const jpy = cur === 'JPY' ? Math.round(amt) : rate ? toJPY(amt, rate) : 0;
    lines.push(['支払い後の残高', yen(bal - jpy)]);
  }
  el.hidden = !lines.length;
  el.innerHTML = lines.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('');
}
function savePayment(root, id, rec) {
  const fields = payFields(rec);
  const db = A.ctx().db;
  const r = validate(root, fields, (v) => {
    const e = {};
    if (v.status === 'paid' && !v.accountId) e.accountId = '支払い元を選んでください';
    if (v.cur !== 'JPY' && !(db.rates[v.cur] > 0) && !(v.status === 'paid' && v.jpy)) e.amount = `${v.cur} の為替レートを先に登録してください`;
    return e;
  });
  if (!r.ok) return false;
  const v = { ...r.v };
  const isW = !!S().get('weddingItems', v.itemId);
  const it = isW ? S().get('weddingItems', v.itemId) : S().get('tripItems', v.itemId);
  if (!it) return false;
  const out = {
    itemId: v.itemId, scope: isW ? 'wedding' : 'trip', status: v.status, amount: v.amount, cur: v.cur || 'JPY',
    due: v.status === 'planned' ? v.due || '' : rec.due || '', paidOn: v.status === 'paid' ? v.paidOn : '',
    accountId: v.status === 'paid' ? v.accountId : '', payer: v.status === 'paid' && v.accountId === 'none' ? v.payer || 'shared' : '',
    jpy: null, title: v.title ?? rec.title ?? '', method: v.method ?? rec.method ?? '', memo: v.memo ?? rec.memo ?? '', local: !isW && it.phase === 'local',
  };
  if (out.status === 'paid' && out.cur !== 'JPY') out.jpy = has(v.jpy) ? v.jpy : toJPY(out.amount, db.rates[out.cur]);
  // 支払いが見込み額を超える場合は確認
  if (isW && out.status === 'paid') {
    const others = db.payments.filter((p) => p.itemId === it.id && p.id !== id);
    const c = weddingItemCalc(dbItem(it), others, db.rates);
    const jpy = paymentJPY({ ...out }, db.rates).jpy;
    if (c.paid + jpy > c.base && !root.dataset.overOk) {
      root.dataset.overOk = '1';
      toast(`支払い合計が見積もり（${yen(c.base)}）を超えます。正しければもう一度「保存」を押してください`);
      return false;
    }
  }
  if (out.status === 'paid') A.prefs.lastAccount = out.accountId;
  A.savePrefs();
  if (id) S().patch('payments', id, out, { label: '支払い' });
  else S().put('payments', { id: newId(), ...out }, { label: '支払い' });
  toast(out.status === 'paid' ? (out.accountId && out.accountId !== 'none' ? '支払いを記録し、口座残高から差し引きました' : '支払いを記録しました') : '支払い予定を追加しました');
  return true;
}
export function markPaid(id) {
  const p = S().get('payments', id);
  const root = $('#sheet-body');
  const st = root.querySelector('input[type=hidden][data-k="status"]');
  if (st) {
    st.value = 'paid';
    root.querySelectorAll('[data-chip="status"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === 'paid')));
    st.dispatchEvent(new Event('change', { bubbles: true }));
    const d = root.querySelector('[data-k="paidOn"]'); if (d && !d.value) d.value = todayISO();
    toast('支払った日と支払い元を確認して「保存」を押してください');
  } else if (p) editPayment(id);
}
export function deletePayment(id) { deleteWithUndo('支払い', [['payments', id]]); }

// 項目の未予定の残りを、そのまま支払い記録にする
export function payRemainder(itemId) {
  editPayment(null, { itemId, status: 'paid' });
}

// ---------- 現地支出（旅行中にすばやく） ----------
export function addLocal(preset = {}) {
  const db = A.ctx().db;
  const today = todayISO();
  const t = db.trip;
  const day = t.depart && t.ret && today >= t.depart && today <= t.ret ? today : (t.depart || today);
  const cur = A.prefs.localCur || (db.rates.USD > 0 ? 'USD' : 'JPY');
  const localCats = TRIP_CATS.filter((c) => !['航空券', 'ホテル', '海外旅行保険'].includes(c));
  const fields = [
    { k: 'amount', t: 'money', cur: 'cur', label: '金額', req: true, pos: true },
    { k: 'cat', t: 'chips', label: 'カテゴリー', opts: list(localCats) },
    { k: 'paidOn', t: 'date', label: '日付', req: true },
    { k: 'method', t: 'chips', label: '支払い方法', opts: [['クレジットカード', 'カード'], ['現金', '現金'], ['デビットカード', 'デビット']] },
    { k: 'accountId', t: 'select', label: '支払い元の資金', full: true, opts: accountOpts() },
    { k: 'title', t: 'text', label: '内容', full: true, ph: '例 ディナー（ワイキキ）' },
    { k: 'jpy', t: 'amount', label: '確定した円額', show: 'cur!=JPY', hint: '空欄なら現在のレートで換算', more: true },
  ];
  openSheet({
    title: '現地支出を記録',
    html: `${fieldsHTML(fields, { cur, cat: A.prefs.localCat || '食事', paidOn: day, method: A.prefs.localMethod || 'クレジットカード', accountId: defaultAccount(), ...preset })}<div id="pay-preview" class="calc-line" style="margin-top:12px" hidden></div>`,
    focus: '[data-k="amount"]',
    onMount: (root) => { payPreview(root); root.addEventListener('input', () => payPreview(root)); root.addEventListener('change', () => payPreview(root)); },
    onSave: (root) => {
      const r = validate(root, fields, (v) => (v.cur !== 'JPY' && !(db.rates[v.cur] > 0) && !v.jpy ? { amount: `${v.cur} の為替レートを先に登録してください` } : null));
      if (!r.ok) return false;
      const v = r.v;
      let item = S().list('tripItems').find((x) => x.phase === 'local' && x.cat === v.cat);
      let itemId = item?.id;
      S().transact((tx) => {
        if (!itemId) { itemId = newId(); tx.put('tripItems', { id: itemId, name: v.cat, cat: v.cat, phase: 'local', budget: 0, booked: null, cur: 'JPY', vendor: '', ref: '', status: '', method: '', memo: '', hist: [] }); }
        tx.put('payments', { id: newId(), scope: 'trip', itemId, status: 'paid', amount: v.amount, cur: v.cur, jpy: v.cur === 'JPY' ? null : (has(v.jpy) ? v.jpy : toJPY(v.amount, db.rates[v.cur])), paidOn: v.paidOn, due: '', accountId: v.accountId, payer: v.accountId === 'none' ? 'shared' : '', method: v.method, title: v.title || v.cat, memo: '', local: true });
      }, { label: '現地支出' });
      Object.assign(A.prefs, { localCur: v.cur, localCat: v.cat, localMethod: v.method, lastAccount: v.accountId }); A.savePrefs();
      toast(`${v.cat} ${fmtCur(v.amount, v.cur)} を記録しました`);
      return true;
    },
  });
}

// ---------- ゲスト・ご祝儀 ----------
const G_FIELDS = () => [
  { k: 'name', t: 'text', label: 'ゲスト名（連名・家族名も可）', req: true, full: true, ph: '例 佐藤 健／田中家' },
  { k: 'side', t: 'chips', label: '招待側', opts: opts(SIDES) },
  { k: 'rel', t: 'chips', label: '関係', opts: opts(RELS) },
  { k: 'received', t: 'toggle', label: 'ご祝儀をもう受け取った', full: true, hint: 'オンにすると、予想額ではなく受け取った金額で集計します' },
  { k: 'actual', t: 'amount', label: '受け取った金額', show: 'received=true', req: true },
  { k: 'expected', t: 'amount', label: 'ご祝儀の予想額', show: 'received!=true' },
  { k: 'count', t: 'number', label: '出席人数', hint: '家族単位なら人数' },
  { k: 'rsvp', t: 'chips', label: '出欠', opts: opts(RSVP) },
  { k: 'invite', t: 'chips', label: '招待状', opts: opts(INVITE) },
  { k: 'recvDate', t: 'date', label: '受取日', show: 'received=true' },
  { k: 'accountId', t: 'select', label: '預け先', show: 'received=true', full: true, opts: accountOpts({ withNone: false }), hint: '受け取ったご祝儀はこの口座の残高に入ります' },
  { k: 'memo', t: 'textarea', label: 'メモ', more: true },
];
function handAccount() { return S().list('accounts').find((a) => /手元/.test(a.name))?.id || S().list('accounts').find((a) => a.kind !== 'invest')?.id || ''; }
export function editGuest(id) {
  const last = A.prefs.lastGuest || {};
  const rec = id ? S().get('guests', id) : { side: last.side || 'groom', rel: last.rel || 'friend', count: 1, expected: last.expected ?? 30000, rsvp: 'pending', invite: 'none', received: false, recvDate: A.ctx().db.settings.weddingDate || todayISO(), accountId: handAccount() };
  if (id && !rec.accountId) rec.accountId = handAccount();
  if (id && !rec.recvDate) rec.recvDate = A.ctx().db.settings.weddingDate || todayISO();
  openSheet({
    title: id ? 'ゲスト' : 'ゲストを追加',
    html: fieldsHTML(G_FIELDS(), rec) + (id ? `<div class="danger-zone"><button type="button" class="btn danger" data-act="delete-guest" data-id="${id}">削除</button></div>` : '<p class="hint muted tiny" style="margin-top:8px">保存すると、次のゲストの入力に進みます。</p>'),
    focus: id ? null : '[data-k="name"]',
    saveLabel: id ? '保存' : '追加',
    onSave: (root) => {
      const r = validate(root, G_FIELDS(), (v) => (v.received && !v.accountId ? { accountId: '預け先を選んでください' } : null));
      if (!r.ok) return false;
      const v = r.v;
      const out = { ...v, count: Math.max(1, v.count || 1), expected: v.expected ?? (id ? S().get('guests', id).expected : null) ?? (v.received ? v.actual : 0), actual: v.received ? v.actual : null, recvDate: v.received ? v.recvDate || todayISO() : '', accountId: v.received ? v.accountId : '' };
      A.prefs.lastGuest = { side: v.side, rel: v.rel, expected: v.expected ?? A.prefs.lastGuest?.expected }; A.savePrefs();
      if (id) { S().patch('guests', id, out, { label: 'ゲスト' }); toast('保存しました'); return true; }
      S().put('guests', { id: newId(), ...out }, { label: 'ゲスト' });
      toast(`${v.name}さんを追加しました`);
      setTimeout(() => editGuest(null), 20);
      return false;
    },
  });
}
// ---------- ご祝儀をまとめて登録（例 友人 30,000円 × 5名） ----------
const GG_FIELDS = () => [
  { k: 'side', t: 'chips', label: '新郎側・新婦側', opts: opts(SIDES) },
  { k: 'rel', t: 'chips', label: '関係', opts: opts(RELS) },
  { k: 'per', t: 'amount', label: '1人あたりの金額', req: true, pos: true },
  { k: 'count', t: 'number', label: '人数', req: true, min: 1 },
  { k: 'received', t: 'toggle', label: 'もう受け取った', full: true, hint: 'オフなら予想額として登録します' },
  { k: 'recvDate', t: 'date', label: '受取日', show: 'received=true' },
  { k: 'accountId', t: 'select', label: '預け先', show: 'received=true', full: true, opts: accountOpts({ withNone: false }) },
  { k: 'name', t: 'text', label: '名前（空なら「友人（新郎側）」のように自動）', full: true, more: true },
];
export function addGiftGroup() {
  const last = A.prefs.lastGuest || {};
  const v0 = { side: last.side || 'groom', rel: last.rel || 'friend', per: 30000, count: null, received: false, recvDate: A.ctx().db.settings.weddingDate || todayISO(), accountId: handAccount() };
  const total = (root) => {
    const per = parseAmount(root.querySelector('[data-k="per"]').value) || 0;
    const n = parseAmount(root.querySelector('[data-k="count"]').value) || 0;
    root.querySelector('#gg-total').innerHTML = per && n ? `${yen(per)} × ${n}名 = <b>${yen(per * n)}</b>` : '金額と人数を入れると合計が出ます';
  };
  openSheet({
    title: 'ご祝儀をまとめて登録',
    html: `<p class="note" style="margin:0 0 12px">同じ関係・同じ金額の方を、人数でまとめて1件にします（例 友人 30,000円 × 5名）。</p>`
      + fieldsHTML(GG_FIELDS(), v0)
      + `<div class="keypad" style="margin-top:8px">${[10000, 20000, 30000, 50000, 70000, 100000].map((n) => `<button type="button" data-per="${n}">${n / 10000}万</button>`).join('')}</div>`
      + '<div class="calc-line" style="margin-top:12px"><span>合計</span><span id="gg-total"></span></div>',
    focus: '[data-k="count"]', saveLabel: '登録',
    onMount: (root) => {
      root.querySelectorAll('[data-per]').forEach((b) => b.addEventListener('click', () => { root.querySelector('[data-k="per"]').value = Number(b.dataset.per).toLocaleString('ja-JP'); total(root); }));
      root.addEventListener('input', () => total(root)); total(root);
    },
    onSave: (root) => {
      const r = validate(root, GG_FIELDS(), (v) => {
        const e = {};
        if (v.count != null && (!Number.isInteger(v.count) || v.count > 999)) e.count = '1〜999の整数で入力してください';
        if (v.received && !v.accountId) e.accountId = '預け先を選んでください';
        return e;
      });
      if (!r.ok) return false;
      const v = r.v;
      const sum = v.per * v.count;
      const name = v.name || `${RELS[v.rel] || 'ゲスト'}（${SIDES[v.side] || ''}）`; // 人数は一覧で（5名）と出る
      S().put('guests', {
        id: newId(), name, side: v.side, rel: v.rel, count: v.count, expected: sum, rsvp: v.received ? 'yes' : 'pending', invite: v.received ? 'sent' : 'none',
        received: !!v.received, actual: v.received ? sum : null, recvDate: v.received ? v.recvDate || todayISO() : '', accountId: v.received ? v.accountId : '',
        memo: `1人 ${yen(v.per)} × ${v.count}名`,
      }, { label: 'ご祝儀' });
      A.prefs.lastGuest = { ...(A.prefs.lastGuest || {}), side: v.side, rel: v.rel }; A.savePrefs();
      toast(`${name}${v.count}名（${yen(sum)}）を登録しました`);
      return true;
    },
  });
}
export function deleteGuest(id) { deleteWithUndo('ゲスト', [['guests', id]]); }

const PRESETS = [10000, 20000, 30000, 50000, 70000, 100000, 150000, 200000];
function receiveHTML(g, { intro = true } = {}) {
  return `${intro ? `<div class="note" style="margin-bottom:12px"><b>${esc(g.name)}</b>${g.count > 1 ? `（${g.count}名）` : ''}・${SIDES[g.side] || ''}・${RELS[g.rel] || ''}<br>予想額 ${yen(g.expected || 0)}</div>` : ''}
  <div class="form"><div class="fgrid"${intro ? '' : ' style="margin-top:12px"'}>
    <div class="field full"><label for="f-actual">実際の受取額</label><input id="f-actual" data-k="actual" inputmode="decimal" enterkeyhint="done" class="amount" autocomplete="off" value="${g.received ? Number(g.actual).toLocaleString('ja-JP') : ''}" placeholder="${esc((g.expected || 30000).toLocaleString('ja-JP'))}"><span class="err" data-err="actual" hidden></span></div>
    <div class="field full"><div class="keypad">${PRESETS.map((v) => `<button type="button" data-preset="${v}">${v / 10000}万</button>`).join('')}</div></div>
    <div class="field"><label for="f-recvDate">受取日</label><input type="date" id="f-recvDate" data-k="recvDate" value="${esc(g.recvDate || A.ctx().db.settings.weddingDate || todayISO())}"><span class="err" data-err="recvDate" hidden></span></div>
    <div class="field"><label for="f-accountId">預け先</label><select id="f-accountId" data-k="accountId">${accountOpts({ withNone: false }).map(([v, l]) => `<option value="${v}"${v === (g.accountId || handAccount()) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select><span class="err" data-err="accountId" hidden></span></div>
  </div></div>`;
}
const R_FIELDS = [{ k: 'actual', t: 'amount', label: '受取額', req: true }, { k: 'recvDate', t: 'date', label: '受取日', req: true }, { k: 'accountId', t: 'select', label: '預け先', req: true }];
function bindPresets(root) { root.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => { const i = root.querySelector('[data-k="actual"]'); i.value = Number(b.dataset.preset).toLocaleString('ja-JP'); })); }
export function receiveGift(id) {
  const g = S().get('guests', id);
  openSheet({
    title: 'ご祝儀を受け取る', html: receiveHTML(g) + (g.received ? `<div class="danger-zone"><button type="button" class="btn ghost" data-act="unreceive-gift" data-id="${id}">受取を取り消す（予想に戻す）</button></div>` : ''),
    focus: '[data-k="actual"]', onMount: bindPresets, saveLabel: '受取済みにする',
    onSave: (root) => {
      const r = validate(root, R_FIELDS); if (!r.ok) return false;
      S().patch('guests', id, { received: true, actual: r.v.actual, recvDate: r.v.recvDate, accountId: r.v.accountId, rsvp: g.rsvp === 'pending' ? 'yes' : g.rsvp }, { label: 'ご祝儀' });
      toast(`${g.name}さん ${yen(r.v.actual)} を受取済みにしました`);
      return true;
    },
  });
}
// 受け取ったご祝儀をそのまま登録する（招待リストに同じ名前の未受取ゲストがいれば、その人の受取として記録）
const RG_FIELDS = () => [
  { k: 'name', t: 'text', label: 'いただいた方（連名・家族名も可）', req: true, full: true, ph: '例 佐藤 健／田中家' },
  { k: 'side', t: 'chips', label: '新郎側・新婦側', opts: opts(SIDES) },
  { k: 'rel', t: 'chips', label: '関係', opts: opts(RELS) },
];
export function addReceivedGift() {
  const last = A.prefs.lastGuest || {};
  const v0 = { side: last.side || 'groom', rel: last.rel || 'friend' };
  const g0 = { name: '', count: 1, expected: 0, recvDate: todayISO(), accountId: handAccount() };
  openSheet({
    title: '受け取ったご祝儀を登録',
    html: fieldsHTML(RG_FIELDS(), v0) + receiveHTML(g0, { intro: false }) + '<p class="hint muted tiny" style="margin-top:8px">招待リストに同じ名前の方がいれば、その方の受取として記録します。保存すると次の入力に進みます。</p>',
    focus: '[data-k="name"]', onMount: bindPresets, saveLabel: '登録',
    onSave: (root) => {
      const r = validate(root, [...RG_FIELDS(), ...R_FIELDS]); // 1回で確かめる（2回に分けると先のエラー表示が消える）
      if (!r.ok) return false;
      const a = r;
      const name = a.v.name.trim();
      const same = S().list('guests').find((g) => !g.received && g.name.replace(/\s/g, '') === name.replace(/\s/g, ''));
      const recv = { received: true, actual: r.v.actual, recvDate: r.v.recvDate, accountId: r.v.accountId };
      if (same) S().patch('guests', same.id, { ...recv, rsvp: same.rsvp === 'pending' ? 'yes' : same.rsvp }, { label: 'ご祝儀' });
      else S().put('guests', { id: newId(), name, side: a.v.side, rel: a.v.rel, count: 1, expected: r.v.actual, rsvp: 'pending', invite: 'none', memo: '', ...recv }, { label: 'ご祝儀' });
      A.prefs.lastGuest = { ...last, side: a.v.side, rel: a.v.rel }; A.savePrefs();
      toast(`${name}さん ${yen(r.v.actual)} を登録しました${same ? '（招待リストの方の受取として記録）' : ''}`);
      setTimeout(addReceivedGift, 20);
      return false;
    },
  });
}
export function unreceiveGift(id) {
  const g = S().get('guests', id);
  S().patch('guests', id, { received: false, actual: null }, { label: 'ご祝儀' });
  closeSheet();
  undo('受取を取り消しました', () => S().patch('guests', id, { received: true, actual: g.actual }));
}
export function receiveMode() {
  const queue = S().list('guests').filter((g) => !g.received && g.rsvp !== 'no').sort((a, b) => (a.side === b.side ? (a.name < b.name ? -1 : 1) : a.side === 'groom' ? -1 : 1));
  if (!queue.length) { toast('未受取のゲストはいません'); return; }
  let i = 0;
  const show = () => {
    const g = queue[i];
    openSheet({
      title: `受取額の入力（${i + 1}/${queue.length}）`, html: receiveHTML(g) + '<div class="btn-row"><button type="button" class="btn ghost" data-skip>入力せず次へ</button></div>',
      focus: '[data-k="actual"]', saveLabel: '保存して次へ',
      onMount: (root) => { bindPresets(root); root.querySelector('[data-skip]').addEventListener('click', () => { i += 1; if (i < queue.length) show(); else closeSheet(); }); },
      onSave: (root) => {
        const r = validate(root, R_FIELDS); if (!r.ok) return false;
        S().patch('guests', g.id, { received: true, actual: r.v.actual, recvDate: r.v.recvDate, accountId: r.v.accountId, rsvp: g.rsvp === 'pending' ? 'yes' : g.rsvp }, { label: 'ご祝儀' });
        i += 1;
        if (i < queue.length) { setTimeout(show, 20); return false; }
        toast('すべて入力しました'); return true;
      },
    });
  };
  show();
}
export function bulkGuests() {
  const fields = [
    { k: 'names', t: 'textarea', label: '名前（1行に1組。「名前,金額,人数」も可）', req: true, ph: '佐藤 健\n田中家,100000,3\n鈴木 花子,30000' },
    { k: 'side', t: 'chips', label: '招待側', opts: opts(SIDES) },
    { k: 'rel', t: 'chips', label: '関係', opts: opts(RELS) },
    { k: 'received', t: 'toggle', label: 'もう受け取ったご祝儀として登録', full: true, hint: '書いた金額を受取額にします' },
    { k: 'expected', t: 'amount', label: '予想額（金額を書かなかった人）', show: 'received!=true' },
    { k: 'recvDate', t: 'date', label: '受取日', show: 'received=true' },
    { k: 'accountId', t: 'select', label: '預け先', show: 'received=true', full: true, opts: accountOpts({ withNone: false }) },
  ];
  openSheet({
    title: '名前をまとめて追加', html: fieldsHTML(fields, { side: 'groom', rel: 'friend', expected: 30000, received: false, recvDate: todayISO(), accountId: handAccount() }), focus: '[data-k="names"]', saveLabel: '追加', noEnter: true,
    onSave: (root) => {
      const r = validate(root, fields); if (!r.ok) return false;
      const rows = r.v.names.split(/\n/).map((l) => l.trim()).filter(Boolean);
      const bad = []; const missing = [];
      const recs = rows.map((line, n) => {
        const [name, amt, cnt] = line.split(/[,，、\t]/).map((s) => s.trim());
        const e = amt ? parseAmount(amt) : r.v.expected ?? 0;
        if (amt && e === null) bad.push(n + 1);
        if (r.v.received && !amt) missing.push(n + 1);
        const base = { id: newId(), name, side: r.v.side, rel: r.v.rel, count: Math.max(1, parseAmount(cnt || '1') || 1), expected: e ?? 0, rsvp: 'pending', invite: 'none', memo: '' };
        return r.v.received ? { ...base, received: true, actual: e ?? 0, recvDate: r.v.recvDate || todayISO(), accountId: r.v.accountId } : { ...base, actual: null, received: false, recvDate: '', accountId: '' };
      });
      if (bad.length) { validate(root, fields, () => ({ names: `${bad.join('・')}行目の金額が読めません` })); return false; }
      if (missing.length) { validate(root, fields, () => ({ names: `${missing.join('・')}行目に受取額を「名前,金額」の形で書いてください` })); return false; }
      S().transact((t) => recs.forEach((g) => t.put('guests', g)), { label: 'ゲスト' });
      toast(`${recs.length}組を追加しました`);
      return true;
    },
  });
}

// ---------- 口座 ----------
const A_FIELDS = [
  { k: 'name', t: 'text', label: '名前', req: true, full: true, ph: '例 新婦の貯蓄（○○銀行）' },
  { k: 'owner', t: 'chips', label: '名義', opts: ownerOpts },
  { k: 'kind', t: 'chips', label: '種類', opts: [['cash', '現金・預金（すぐ使える）'], ['invest', '投資資産（換金が必要）']] },
  { k: 'opening', t: 'amount', label: '基準残高（登録時点）', req: true, full: true, hint: 'この後の支払い・入金・移動は自動で反映されます。口座番号は登録しません' },
  { k: 'memo', t: 'textarea', label: 'メモ', more: true },
];
export function editAccount(id) {
  const rec = id ? S().get('accounts', id) : { owner: 'shared', kind: 'cash', opening: null };
  const bal = id ? A.ctx().c.accounts.find((x) => x.a.id === id)?.balance : null;
  openSheet({
    title: id ? '口座' : '口座を追加',
    html: (id ? `<div class="calc-line" style="margin-bottom:12px"><span>現在の残高</span><span>${yen(bal)}</span></div>` : '') + fieldsHTML(A_FIELDS, rec)
      + (id ? `<div class="danger-zone"><button type="button" class="btn ghost" data-act="adjust-account" data-id="${id}">実際の残高に合わせる</button><button type="button" class="btn danger" data-act="delete-account" data-id="${id}">削除</button></div>` : ''),
    focus: id ? null : '[data-k="name"]',
    onSave: (root) => {
      const r = validate(root, A_FIELDS); if (!r.ok) return false;
      if (id) S().patch('accounts', id, r.v, { label: '口座' }); else S().put('accounts', { id: newId(), adj: [], ...r.v }, { label: '口座' });
      toast('保存しました'); return true;
    },
  });
}
export function adjustAccount(id) {
  const a = S().get('accounts', id);
  const bal = A.ctx().c.accounts.find((x) => x.a.id === id)?.balance || 0;
  const fields = [{ k: 'actual', t: 'amount', label: '通帳・アプリで確認した残高', req: true, full: true }, { k: 'memo', t: 'text', label: '理由', full: true, ph: '例 利息・手数料・記録漏れ' }];
  openSheet({
    title: '残高を合わせる', html: `<p class="note" style="margin:0 0 12px">アプリ上の残高 ${yen(bal)}。差額を「残高調整」として記録します（収入・支出には数えません）。</p>${fieldsHTML(fields, {})}`, focus: '[data-k="actual"]', saveLabel: '合わせる',
    onSave: (root) => {
      const r = validate(root, fields); if (!r.ok) return false;
      const diff = r.v.actual - bal;
      if (!diff) { toast('差額はありません'); return true; }
      S().patch('accounts', id, { adj: [...(a.adj || []), { d: todayISO(), amount: diff, memo: r.v.memo }] }, { label: '口座' });
      toast(`${yen(diff, { sign: true })} を調整しました`); return true;
    },
  });
}
export function deleteAccount(id) {
  const db = A.ctx().db;
  const used = db.payments.some((p) => p.accountId === id) || db.incomes.some((i) => i.accountId === id) || db.transfers.some((t) => t.from === id || t.to === id) || db.guests.some((g) => g.accountId === id);
  if (used) { toast('この口座を使った記録があるため削除できません。先に記録の口座を変更してください'); return; }
  deleteWithUndo('口座', [['accounts', id]]);
}

// ---------- 入金 ----------
const I_FIELDS = () => [
  { k: 'type', t: 'select', label: '種類', opts: opts(INCOME_TYPES) },
  { k: 'name', t: 'text', label: '名前', ph: '例 冬のボーナス' },
  { k: 'owner', t: 'chips', label: '資金の所有者', opts: ownerOpts },
  { k: 'expAmount', t: 'amount', label: '入金予定額', req: true },
  { k: 'expDate', t: 'date', label: '入金予定日' },
  { k: 'certainty', t: 'chips', label: '確実さ', opts: [['firm', '確定（約束済み）'], ['tentative', '見込み（未確定）']], hint: '必要追加資金には「確定」だけを含めます' },
  { k: 'status', t: 'chips', label: '状態', opts: [['planned', '入金予定'], ['received', '入金済み']] },
  { k: 'actAmount', t: 'amount', label: '実際の入金額', show: 'status=received', req: true },
  { k: 'actDate', t: 'date', label: '入金日', show: 'status=received', req: true },
  { k: 'accountId', t: 'select', label: '入金先の口座', show: 'status=received', full: true, opts: accountOpts({ withNone: false }), req: true },
  { k: 'purpose', t: 'text', label: '用途', ph: '例 結婚式', more: true },
  { k: 'memo', t: 'textarea', label: 'メモ', more: true },
];
export function editIncome(id, preset = {}) {
  const rec = id ? S().get('incomes', id) : { type: 'other', owner: 'shared', certainty: 'tentative', status: 'planned', actDate: todayISO(), ...preset };
  if (id && rec.status !== 'received') { rec.actDate = rec.actDate || todayISO(); if (rec.actAmount == null) rec.actAmount = rec.expAmount; }
  if (!rec.accountId) rec.accountId = S().list('accounts').find((a) => a.kind !== 'invest' && (a.owner === rec.owner))?.id || defaultAccount();
  openSheet({
    title: id ? '入金' : '入金予定を追加', html: fieldsHTML(I_FIELDS(), rec) + (id ? `<div class="danger-zone"><button type="button" class="btn danger" data-act="delete-income" data-id="${id}">削除</button></div>` : ''),
    focus: id ? null : '[data-k="expAmount"]',
    onSave: (root) => {
      const r = validate(root, I_FIELDS()); if (!r.ok) return false;
      const v = { ...r.v, name: r.v.name || INCOME_TYPES[r.v.type] };
      if (v.status !== 'received') { v.actAmount = null; v.actDate = ''; v.accountId = ''; }
      if (id) S().patch('incomes', id, v, { label: '入金' }); else S().put('incomes', { id: newId(), ...v }, { label: '入金' });
      toast(v.status === 'received' ? '入金済みにし、口座残高に加えました' : '保存しました'); return true;
    },
  });
}
export function receiveIncome(id) {
  const i = S().get('incomes', id);
  const fields = [
    { k: 'actAmount', t: 'amount', label: '実際の入金額', req: true },
    { k: 'actDate', t: 'date', label: '入金日', req: true },
    { k: 'accountId', t: 'select', label: '入金先の口座', full: true, req: true, opts: accountOpts({ withNone: false }) },
  ];
  const acc = S().list('accounts').find((a) => a.kind !== 'invest' && a.owner === i.owner)?.id || defaultAccount();
  openSheet({
    title: '入金を確認', html: `<p class="note" style="margin:0 0 12px">${esc(i.name)}：予定 ${yen(i.expAmount)}${i.expDate ? `（${fmtDate(i.expDate)}）` : ''}。入金済みにすると予定から外れ、口座残高に1回だけ加わります。</p>${fieldsHTML(fields, { actAmount: i.expAmount, actDate: todayISO(), accountId: acc })}`,
    saveLabel: '入金済みにする',
    onSave: (root) => {
      const r = validate(root, fields); if (!r.ok) return false;
      S().patch('incomes', id, { status: 'received', ...r.v }, { label: '入金' });
      toast(`${yen(r.v.actAmount)} を入金済みにしました`); return true;
    },
  });
}
export function deleteIncome(id) { deleteWithUndo('入金', [['incomes', id]]); }

// ---------- 資金移動 ----------
export function editTransfer(id, preset = {}) {
  const accs = accountOpts({ withNone: false });
  const fields = [
    { k: 'from', t: 'select', label: '移動元', opts: accs, full: true },
    { k: 'to', t: 'select', label: '移動先', opts: accs, full: true },
    { k: 'amount', t: 'amount', label: '金額', req: true, pos: true },
    { k: 'date', t: 'date', label: '日付', req: true },
    { k: 'memo', t: 'text', label: 'メモ', full: true, ph: '例 投資信託を一部売却' },
  ];
  const cashFirst = S().list('accounts').find((a) => a.kind !== 'invest')?.id;
  const rec = id ? S().get('transfers', id) : { from: preset.from || cashFirst, to: S().list('accounts').find((a) => a.kind !== 'invest' && a.id !== (preset.from || cashFirst))?.id, date: todayISO(), ...preset };
  openSheet({
    title: id ? '資金移動' : '資金移動・換金', html: `<p class="note" style="margin:0 0 12px">口座間の移動や投資の換金は収入ではありません。合計の資金は変わらず、現金と投資の内訳だけが変わります。</p>${fieldsHTML(fields, rec)}` + (id ? `<div class="danger-zone"><button type="button" class="btn danger" data-act="delete-transfer" data-id="${id}">削除</button></div>` : ''),
    focus: id ? null : '[data-k="amount"]',
    onSave: (root) => {
      const r = validate(root, fields, (v) => (v.from === v.to ? { to: '移動元と別の口座を選んでください' } : null)); if (!r.ok) return false;
      if (id) S().patch('transfers', id, r.v, { label: '資金移動' }); else S().put('transfers', { id: newId(), ...r.v }, { label: '資金移動' });
      toast('資金移動を記録しました'); return true;
    },
  });
}
export function deleteTransfer(id) { deleteWithUndo('資金移動', [['transfers', id]]); }

// ---------- 旅行情報・為替・日別 ----------
const TRIP_FIELDS = [
  { k: 'destination', t: 'text', label: '行き先', req: true, full: true },
  { k: 'depart', t: 'date', label: '出発日', req: true },
  { k: 'ret', t: 'date', label: '帰国日', req: true },
  { k: 'travelers', t: 'number', label: '人数' },
  { k: 'status', t: 'select', label: '予約状況', opts: list(TRIP_STATUS) },
  { k: 'airline', t: 'text', label: '航空会社' },
  { k: 'flights', t: 'text', label: 'フライト', ph: '例 JL784 / JL783' },
  { k: 'hotel', t: 'text', label: 'ホテル', full: true },
  { k: 'bookingRef', t: 'text', label: '予約番号', full: true },
  { k: 'memo', t: 'textarea', label: 'メモ', more: true },
];
export function editTrip() {
  const rec = S().get('trip', 'main');
  openSheet({
    title: '旅行情報', html: fieldsHTML(TRIP_FIELDS, rec),
    onSave: (root) => {
      const r = validate(root, TRIP_FIELDS, (v) => (v.depart && v.ret && v.ret < v.depart ? { ret: '帰国日は出発日以降にしてください' } : null)); if (!r.ok) return false;
      const changedDates = r.v.depart !== rec.depart || r.v.ret !== rec.ret;
      S().patch('trip', 'main', { ...r.v, travelers: r.v.travelers || 2 }, { label: '旅行情報' });
      if (changedDates) rebuildDays(true);
      toast('保存しました'); return true;
    },
  });
}
export function rebuildDays(silent) {
  const t = S().get('trip', 'main');
  if (!isISODate(t.depart) || !isISODate(t.ret)) { toast('出発日と帰国日を先に登録してください'); return; }
  const existing = S().list('days');
  const next = tripDaysSeed(t.depart, t.ret);
  S().transact((tx) => {
    for (const d of existing) if (!next.some((n) => n.date === d.date)) tx.remove('days', d.id);
    for (const n of next) { const cur = existing.find((d) => d.date === n.date); if (!cur) tx.put('days', n); }
  }, { label: '日別予算' });
  if (!silent) toast('旅行日程に合わせて日別予算を作りました');
}
export function editDay(id) {
  const d = S().get('days', id);
  const fields = [{ k: 'label', t: 'text', label: '予定', full: true, ph: '例 観光' }, { k: 'budget', t: 'amount', label: 'この日の予算（円）', full: true }];
  openSheet({
    title: fmtDate(d.date, { week: true, year: true }), html: fieldsHTML(fields, d), focus: '[data-k="budget"]',
    onSave: (root) => { const r = validate(root, fields); if (!r.ok) return false; S().patch('days', id, { label: r.v.label, budget: r.v.budget || 0 }, { label: '日別予算' }); return true; },
  });
}
export function editRate(cur) {
  const isNew = !cur;
  const rec = cur ? S().get('rates', cur) || { id: cur } : { id: 'EUR' };
  const fields = [
    ...(isNew ? [{ k: 'id', t: 'select', label: '通貨', opts: Object.entries(CURRENCIES).filter(([c]) => c !== 'JPY').map(([c, o]) => [c, `${c}（${o.name}）`]) }] : []),
    { k: 'rate', t: 'rate', label: `1${isNew ? '通貨' : cur}あたりの円`, req: true, full: true, hint: '未払いの外貨と、確定円額を入れていない支出の換算に使います。支払い済みの円額は変わりません' },
  ];
  openSheet({
    title: isNew ? '通貨を追加' : `為替レート（${cur}）`, html: fieldsHTML(fields, rec), focus: '[data-k="rate"]',
    onSave: (root) => {
      const r = validate(root, fields); if (!r.ok) return false;
      const id = isNew ? r.v.id : cur;
      S().put('rates', { id, rate: r.v.rate, updatedOn: todayISO() }, { label: '為替レート' });
      toast(`1${id} = ${r.v.rate}円 にしました`); return true;
    },
  });
}

// ---------- 基本情報 ----------
const B_FIELDS = [
  { k: 'weddingDate', t: 'date', label: '挙式日', req: true },
  { k: 'guestPlan', t: 'number', label: '招待予定人数' },
  { k: 'venue', t: 'text', label: '会場', full: true },
  { k: 'groomName', t: 'text', label: '新郎の表示名' },
  { k: 'brideName', t: 'text', label: '新婦の表示名' },
];
export function editBudgets() {
  const rec = S().get('settings', 'main');
  openSheet({
    title: '基本情報', html: fieldsHTML(B_FIELDS, rec),
    onSave: (root) => {
      const r = validate(root, B_FIELDS); if (!r.ok) return false;
      S().patch('settings', 'main', { ...r.v, groomName: r.v.groomName || '新郎', brideName: r.v.brideName || '新婦' }, { label: '基本情報' });
      toast('保存しました'); return true;
    },
  });
}

// ---------- ＋ボタン ----------
// ---------- かんたん項目追加（名前と予想額だけ。行き先は結婚式・新婚旅行・予備資金/式のあと） ----------
const DEST = { wedding: '結婚式', trip: '新婚旅行', extra: '予備資金・式のあと' };
const SUGGEST = {
  wedding: ['エステ代', 'ネイル', '前撮り', '結婚指輪', '二次会', 'お車代・お礼', '衣装の追加'],
  trip: ['ハワイでの食費', 'ショッピング', 'お土産', '現地の交通費', 'オプショナルツアー', 'チップ'],
  extra: ['予備資金', '内祝い（お返し）', '引っ越し', '新居の家具・家電'],
};
// 旅行の名前からカテゴリーを決める
function tripCatOf(name) {
  const rules = [[/食|ごはん|ご飯|レストラン|カフェ/, '食事'], [/買|ショッピング/, 'ショッピング'], [/土産/, 'お土産'], [/交通|タクシー|バス|レンタカー|Uber/i, '現地交通費'], [/ツアー|アクティビティ|観光|体験/, '観光・アクティビティ'], [/航空|飛行機|フライト/, '航空券'], [/ホテル|宿/, 'ホテル'], [/保険/, '海外旅行保険'], [/通信|Wi-?Fi|SIM/i, '通信費']];
  return (rules.find(([re]) => re.test(name)) || [null, 'その他'])[1];
}
function weddingCatOf(name) {
  const rules = [[/エステ|ネイル|ヘア|メイク/, 'ヘアメイク'], [/前撮り|写真|映像|カメラ/, '写真・映像'], [/ドレス|衣装|インナー/, 'ウェディングドレス'], [/タキシード/, 'タキシード'], [/花|ブーケ/, '装花'], [/引き出物|ギフト/, '引き出物']];
  return (rules.find(([re]) => re.test(name)) || [null, 'その他'])[1];
}
export function quickItem(dest) {
  const fixed = DEST[dest] ? dest : null;
  const where = fixed || A.prefs.lastDest || 'wedding';
  const sugHTML = (d) => SUGGEST[d].map((n) => `<button type="button" data-sug="${esc(n)}">${esc(n)}</button>`).join('');
  openSheet({
    title: fixed ? `${DEST[fixed]}に項目を追加` : '項目を追加',
    html: `${fixed ? '' : fieldsHTML([{ k: 'where', t: 'chips', label: 'どこに入れる？', opts: opts(DEST) }], { where })}
      <div class="field full"><span class="lbl">よく使う項目（押すと名前に入ります）</span><div class="chips sug" id="qi-sug">${sugHTML(where)}</div></div>
      ${fieldsHTML([{ k: 'name', t: 'text', label: '項目名', req: true, full: true, ph: '例 エステ代' }, { k: 'amount', t: 'amount', label: '予想額（円）', req: true, pos: true, full: true }], {})}
      <p class="tiny muted" id="qi-note" style="margin:8px 2px 0"></p>`,
    focus: '[data-k="name"]', saveLabel: '追加',
    onMount: (root) => {
      const cur = () => fixed || root.querySelector('[data-k="where"]')?.value || 'wedding';
      const NOTE = {
        wedding: '結婚式の予想額に足されます（見積もり外の追加として表示）。',
        trip: '新婚旅行の予想額に足されます。食費などは現地で使うお金の予算になります。',
        extra: '式のあとに使う・取っておくお金です。資金タブに並び、ホームの「手元に残るお金」から取り分けて表示します。',
      };
      const refresh = () => { root.querySelector('#qi-note').textContent = NOTE[cur()]; };
      root.addEventListener('click', (e) => {
        const chip = e.target.closest('[data-chip="where"]');
        if (chip) setTimeout(() => { root.querySelector('#qi-sug').innerHTML = sugHTML(cur()); refresh(); }, 0);
        const s = e.target.closest('[data-sug]');
        if (s) { const n = root.querySelector('[data-k="name"]'); n.value = s.dataset.sug; root.querySelector('[data-k="amount"]').focus(); }
      });
      refresh();
    },
    onSave: (root) => {
      const r = validate(root, [{ k: 'name', t: 'text', label: '項目名', req: true }, { k: 'amount', t: 'amount', label: '予想額', req: true, pos: true }]);
      if (!r.ok) return false;
      const d = fixed || root.querySelector('[data-k="where"]')?.value || 'wedding';
      const { name, amount } = r.v;
      if (d === 'wedding') {
        S().put('weddingItems', { id: newId(), cat: weddingCatOf(name), name, vendor: '', method: '', due: '', initial: amount, latest: null, final: null, reason: '', unplanned: true, memo: '', lines: [], files: [], hist: histPush(null, amount) }, { label: '費用項目' });
      } else if (d === 'trip') {
        const cat = tripCatOf(name);
        const phase = TRIP_BOOKING_CATS.includes(cat) ? 'booking' : 'local';
        S().put('tripItems', { id: newId(), cat, name, phase, budget: amount, booked: null, cur: 'JPY', vendor: '', ref: '', status: '未予約', method: '', memo: '', files: [], hist: histPush(null, amount) }, { label: '旅行の費用' });
      } else {
        S().put('extras', { id: newId(), name, amount, memo: '' }, { label: '予備資金・式のあと' });
      }
      if (!fixed) { A.prefs.lastDest = d; A.savePrefs(); }
      toast(`${DEST[d]}に「${name}」${yen(amount)}を追加しました`);
      return true;
    },
  });
}
const X_FIELDS = [
  { k: 'name', t: 'text', label: '項目名', req: true, full: true, ph: '例 予備資金' },
  { k: 'amount', t: 'amount', label: '金額（円）', req: true, pos: true, full: true },
  { k: 'memo', t: 'textarea', label: 'メモ', more: true },
];
export function editExtra(id) {
  if (!id) return quickItem('extra');
  const rec = S().get('extras', id); if (!rec) return;
  openSheet({
    title: '予備資金・式のあと',
    html: fieldsHTML(X_FIELDS, rec) + `<div class="danger-zone"><button type="button" class="btn danger" data-act="delete-extra" data-id="${id}">削除</button></div>`,
    onSave: (root) => {
      const r = validate(root, X_FIELDS); if (!r.ok) return false;
      S().patch('extras', id, r.v, { label: '予備資金・式のあと' }); toast('保存しました'); return true;
    },
  });
}
export function deleteExtra(id) { deleteWithUndo('予備資金・式のあと', [['extras', id]]); }

export function quickAdd(tab) {
  if (tab === 'wedding') return editWeddingItem(null);
  if (tab === 'guests') return editGuest(null);
  if (tab === 'trip') { const v = A.ui.tripView; return v === 'local' || v === 'days' ? addLocal() : editTripItem(null, { phase: 'booking' }); }
  if (tab === 'funds') return editIncome(null);
  openSheet({
    title: '記録する',
    html: `<div class="list">
      ${[['quick-item', '項目を追加', 'エステ代・ハワイでの食費・予備資金など。名前と金額だけ'], ['add-payment-paid', '支払いを記録', '支払い済みの費用。口座残高から差し引きます'], ['add-payment', '支払い予定を追加', '期限のある支払い'], ['add-witem', '結婚式の費用項目を追加', '見積書の項目'], ['add-guest', 'ご祝儀・ゲストを追加', '予想額と受取額'], ['add-local', '旅行の現地支出を記録', '外貨は自動で円換算'], ['add-income', '入金予定を追加', 'ボーナス・援助など'], ['add-transfer', '資金移動・換金を記録', '収入には数えません']]
    .map(([act, t, s]) => `<button class="row" data-act="${act}"><div class="row-main"><div class="row-title">${t}</div><div class="row-sub">${s}</div></div></button>`).join('')}</div>`,
  });
}

export { bindForm, $$ };
