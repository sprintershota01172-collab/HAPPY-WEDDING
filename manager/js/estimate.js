// 見積書ファイル（kind: 'estimate'）の取り込み。
// 今のデータを置き換えず、結婚式の費用項目だけを追加・更新する。
// 形式: { app, kind:'estimate', estimateId, issued, vendor, total, settings?, items:[{key,cat,name,amount,memo}], deposits:[{date,amount,method,title,itemKey}] }
import { WEDDING_CATS } from './model.js';
import { linesSum, checkLines, autoAmounts } from './lines.js';

const PLACEHOLDER = 'seed-w-total';
const isInt = (n) => Number.isInteger(n) && n >= 0 && n < 1e11;

export function isEstimate(obj) { return obj && obj.app === 'wedding-honeymoon-manager' && obj.kind === 'estimate'; }

export function checkEstimate(obj) {
  if (!isEstimate(obj)) throw new Error('見積もりファイルではありません');
  if (!/^[\w-]{1,40}$/.test(String(obj.estimateId || ''))) throw new Error('見積もり番号がありません');
  if (!Array.isArray(obj.items) || !obj.items.length) throw new Error('費用の項目がありません');
  const keys = new Set();
  for (const it of obj.items) {
    if (!it || !/^[\w-]{1,20}$/.test(String(it.key || '')) || keys.has(it.key)) throw new Error('項目の番号が正しくありません');
    keys.add(it.key);
    if (!WEDDING_CATS.includes(it.cat)) throw new Error(`カテゴリー「${it.cat}」はありません`);
    if (!it.name || !isInt(it.amount)) throw new Error(`「${it.name || '?'}」の金額が正しくありません`);
    if (it.lines !== undefined) {
      const e = checkLines(it.lines); if (e) throw new Error(e);
      if (linesSum(it.lines) !== it.amount) throw new Error(`「${it.name}」の明細の合計が金額と一致しません`);
    }
    if (it.auto !== undefined && !(['service', 'tax'].includes(it.auto?.type) && Number(it.auto.rate) >= 0 && Number(it.auto.rate) <= 100)) throw new Error(`「${it.name}」の自動計算の設定が正しくありません`);
  }
  // 自動計算の項目は、明細から計算した額と一致すること
  const autos = obj.items.filter((x) => x.auto);
  if (autos.length) {
    const asItems = obj.items.map((x) => ({ id: x.key, lines: x.lines, initial: x.amount, auto: x.auto }));
    const { out } = autoAmounts(asItems);
    for (const a of autos) if (out[a.key] !== a.amount) throw new Error(`「${a.name}」の計算額 ${out[a.key]} 円が見積書の金額と一致しません`);
  }
  const sum = obj.items.reduce((s, it) => s + it.amount, 0);
  if (!isInt(obj.total) || sum !== obj.total) throw new Error(`項目の合計 ${sum.toLocaleString('ja-JP')} 円が総額と一致しません`);
  for (const d of obj.deposits || []) {
    if (!isInt(d.amount) || d.amount <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(d.date || '') || !keys.has(d.itemKey)) throw new Error('入金済みの記録が正しくありません');
  }
  return { sum, count: obj.items.length };
}

const itemId = (obj, key) => `est-${obj.estimateId}-${key}`;

// 取り込みで何が起きるかを先に計算する（確認画面用）
export function planEstimate(store, obj) {
  checkEstimate(obj);
  const items = obj.items.map((it) => ({ it, id: itemId(obj, it.key), cur: store.get('weddingItems', itemId(obj, it.key)) }));
  const placeholder = store.get('weddingItems', PLACEHOLDER);
  const pays = store.list('payments');
  const deposits = (obj.deposits || []).map((d) => {
    const toId = itemId(obj, d.itemKey);
    // 同じ金額の支払い済みが、仮の総額項目か取り込み先に既にあれば、それを移す／そのままにする（二重計上しない）
    const onPlaceholder = pays.find((p) => p.status === 'paid' && p.itemId === PLACEHOLDER && p.amount === d.amount);
    const already = pays.find((p) => p.status === 'paid' && p.itemId === toId && p.amount === d.amount);
    return { d, toId, move: already ? null : onPlaceholder || null, create: !already && !onPlaceholder, already: !!already };
  });
  const leftOnPlaceholder = placeholder ? pays.filter((p) => p.itemId === PLACEHOLDER && !deposits.some((x) => x.move && x.move.id === p.id)) : [];
  return { items, placeholder, deposits, leftOnPlaceholder, isUpdate: items.some((x) => x.cur) };
}

export function applyEstimate(store, obj, newPaymentId) {
  const plan = planEstimate(store, obj);
  const d = obj.issued || '';
  store.transact((t) => {
    for (const { it, id, cur } of plan.items) {
      const memo = [it.memo, `見積書 ${obj.estimateId}（${d}）`].filter(Boolean).join('\n');
      if (cur) {
        // 2回目以降は「最新見積もり」として入れ、当初見積もりとの差が比較画面に出るようにする
        const base = cur.final ?? cur.latest ?? cur.initial;
        const hist = (cur.hist || []).slice();
        if (base !== it.amount) hist.push({ d, v: it.amount });
        t.patch('weddingItems', id, { cat: it.cat, name: it.name, latest: it.amount === cur.initial ? null : it.amount, memo, hist, est: String(obj.estimateId), lines: it.lines || cur.lines || [], ...(it.auto ? { auto: { type: it.auto.type, rate: Number(it.auto.rate) } } : {}) });
      } else {
        t.put('weddingItems', { id, cat: it.cat, name: it.name, vendor: obj.vendor || '', method: '', due: '', initial: it.amount, latest: null, final: null, reason: '', unplanned: false, memo, files: [], hist: [{ d, v: it.amount }], est: String(obj.estimateId), lines: it.lines || [], ...(it.auto ? { auto: { type: it.auto.type, rate: Number(it.auto.rate) } } : {}) });
      }
    }
    for (const x of plan.deposits) {
      const patch = { itemId: x.toId, title: x.d.title || '申込金', paidOn: x.d.date, method: x.d.method || '' };
      if (x.move) t.patch('payments', x.move.id, patch);
      else if (x.create) t.put('payments', { id: newPaymentId(), scope: 'wedding', amount: x.d.amount, cur: 'JPY', jpy: null, status: 'paid', due: '', accountId: 'none', payer: 'shared', local: false, memo: '', files: [], ...patch });
    }
    // 仮の総額項目は、支払いが残っていなければ削除（総額の二重計上を防ぐ）
    if (plan.placeholder && !plan.leftOnPlaceholder.length) t.remove('weddingItems', PLACEHOLDER);
    if (obj.settings && typeof obj.settings === 'object') {
      const s = {};
      if (Number.isInteger(obj.settings.guestPlan) && obj.settings.guestPlan > 0) s.guestPlan = obj.settings.guestPlan;
      if (typeof obj.settings.venue === 'string' && obj.settings.venue.trim()) s.venue = obj.settings.venue.trim().slice(0, 80);
      if (Object.keys(s).length) t.patch('settings', 'main', s);
    }
  }, { label: '見積もりの取り込み' });
  return plan;
}
