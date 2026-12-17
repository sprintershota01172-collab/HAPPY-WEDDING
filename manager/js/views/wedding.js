import { esc } from '../ui.js';
import { yen } from '../money.js';
import { WEDDING_CATS, fmtDate, daysBetween, todayISO } from '../model.js';
import { compute } from '../calc.js';
import { withAuto } from '../store.js';
import { lineAmount, hasLines, linesPatch, parseSigned, parseQty } from '../lines.js';

export function summaryBar(cost, paid, budget) {
  const max = Math.max(cost, budget, 1);
  const p = (paid / max) * 100; const u = (Math.max(0, Math.min(cost, budget) - paid) / max) * 100;
  const o = (Math.max(0, cost - Math.max(budget, paid)) / max) * 100;
  return `<div class="summary-bar" role="img" aria-label="支払い済み ${yen(paid)}、見込み ${yen(cost)}、予算 ${yen(budget)}"><i style="width:${p}%;background:var(--paid)"></i><i style="width:${u}%;background:var(--unpaid);opacity:.45"></i>${o > 0 ? `<i style="width:${o}%;background:var(--danger)"></i>` : ''}</div>`;
}

// 費用1件のカード：見積・支払い済み・未払いを同じ位置に並べる
export function itemCard({ act, id, title, sub = '', status = '', cost, paid, unpaid, costLabel = '見積もり' }) {
  const pp = cost > 0 ? Math.min(100, (paid / cost) * 100) : 0;
  return `<button class="row item" data-act="${act}" data-id="${id}">
    <div class="item-head"><div class="row-main"><div class="row-title">${title}</div>${sub ? `<div class="row-sub">${sub}</div>` : ''}</div>${status}</div>
    <div class="item-nums"><div><span>${costLabel}</span><b>${yen(cost)}</b></div><div><span>支払い済み</span><b class="${paid > 0 ? 'pos' : 'muted'}">${yen(paid)}</b></div><div><span>未払い</span><b class="${unpaid > 0 ? 'warn' : 'muted'}">${yen(Math.max(0, unpaid))}</b></div></div>
    <div class="bar"><i class="p" style="width:${pp}%"></i></div>
  </button>`;
}

const has = (v) => v !== null && v !== undefined && v !== '';
const fmtU = (u) => (u < 0 ? '-' : '') + Math.abs(u).toLocaleString('ja-JP');
// 明細がない項目は「見積もり × 1」の1行で出す（数字を変えると明細として保存）
const rowsOf = (it) => (hasLines(it) ? it.lines : [{ n: '金額（明細なし）', u: Number(has(it.latest) ? it.latest : it.initial) || 0, q: 1 }]);

// 費用項目1件：見出し（項目名・合計）と、内容・単価・数量・合計の行
function itemBlock(x, today) {
  const { it, c } = x;
  const due = it.due && c.unpaid > 0 ? (() => { const d = daysBetween(today, it.due); return d < 0 ? '<span class="chip overdue">期限切れ</span>' : d <= 14 ? `<span class="chip soon">${fmtDate(it.due)}期限</span>` : ''; })() : '';
  const status = c.cost > 0 && c.unpaid <= 0 ? '<span class="chip paid">支払い完了</span>' : c.paid > 0 ? `<span class="wt-paid">支払い済み ${yen(c.paid)}</span>` : '';
  const fixed = has(it.final);
  const meta = [it.auto ? `<span class="wt-paid">自動計算 ${esc(it.auto.rate)}%</span>` : '', fixed ? '<span class="chip">確定</span>' : '', it.unplanned ? '<span class="chip over">予定外</span>' : '', due, status].filter(Boolean).join('');
  const head = `<button class="wt-head" data-act="edit-witem" data-id="${it.id}"><span class="wt-hm"><span class="wt-name">${esc(it.name)}</span>${meta ? `<span class="wt-meta">${meta}</span>` : ''}</span><b class="wt-tot" data-itot="${it.id}">${yen(c.cost)}</b><svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>`;
  if (it.auto) return `<section class="wt-item">${head}</section>`;
  const rows = rowsOf(it).map((l, i) => `<div class="wt-row">
      <span class="wt-n">${esc(l.n)}</span>
      <input class="wt-u" data-inline data-i="${i}" inputmode="numeric" value="${fmtU(Number(l.u) || 0)}" aria-label="${esc(l.n)}の単価"${fixed ? ' disabled' : ''}>
      <input class="wt-q" data-inline data-i="${i}" inputmode="numeric" value="${Number(l.q) || 0}" aria-label="${esc(l.n)}の数量"${fixed ? ' disabled' : ''}>
      <b class="wt-a${lineAmount(l) < 0 ? ' neg' : ''}">${yen(lineAmount(l))}</b>
    </div>`).join('');
  return `<section class="wt-item" data-item="${it.id}">${head}${rows}</section>`;
}

export function renderWedding(ctx) {
  const { c, ui } = ctx;
  const w = c.wedding;
  const view = ui.weddingView || 'items';
  const head = `
  <div class="panel"><div class="summary">
    <div class="stat"><span class="k">予算</span><span class="v">${yen(w.budget)}</span></div>
    <div class="stat"><span class="k">見込み</span><span class="v ${w.left < 0 ? 'neg' : ''}" data-ws="cost">${yen(w.cost)}</span></div>
    <div class="stat"><span class="k">支払い済み</span><span class="v pos">${yen(w.paid)}</span></div>
    <div class="stat"><span class="k">未払い</span><span class="v warn" data-ws="unpaid">${yen(w.unpaid)}</span></div>
  </div>
  ${summaryBar(w.cost, w.paid, w.budget)}
  <div class="summary-note"><span data-ws="left">${leftText(w.left)}</span><span>${ctx.db.settings.venue ? esc(ctx.db.settings.venue) + '・' : ''}${fmtDate(ctx.db.settings.weddingDate, { year: true })}</span></div></div>
  <div class="toolbar"><div class="seg" role="group" aria-label="表示"><button data-act="wview" data-v="items" aria-pressed="${view === 'items'}">費用項目</button><button data-act="wview" data-v="compare" aria-pressed="${view === 'compare'}">見積もり比較</button></div></div>`;

  if (!c.wItems.length) {
    return head + `<div class="empty"><p>費用項目がありません。見積書の項目を追加すると、予算との差と未払いが自動で計算されます。</p><button class="btn" data-act="add-witem">費用項目を追加</button></div>`;
  }

  if (view === 'compare') return head + compareView(c);

  const order = (x) => (x.it.auto ? 999 : WEDDING_CATS.includes(x.it.cat) ? WEDDING_CATS.indexOf(x.it.cat) : 900);
  const items = c.wItems.slice().sort((a, b) => order(a) - order(b));
  // 見積書から取り込んだ項目に明細がない（古い版で取り込んだ等）ときは、明細つきの取り込みを案内する
  const noLines = c.wItems.filter((x) => !x.it.auto && (x.it.est || String(x.it.id).startsWith('est-')) && !hasLines(x.it)).length;
  const notice = noLines ? `<div class="wt-notice"><p><b>${noLines}項目に明細（単価・数量）が入っていません。</b>今は項目の合計が1行で出ています。「明細つき」の見積書ファイルを取り込むと、PDFどおりの単価と数量が入ります（合計や支払いは変わりません）。</p><button class="btn" data-act="import-estimate">見積書を取り込む</button></div>` : '';
  return head + notice + `<p class="hint muted tiny wt-hint">単価と数量を直接変えられます。項目名を押すと支払いや詳細を入力できます。</p>
    <div class="wt">
      <div class="wt-colhead"><span>内容</span><span>単価</span><span>数量</span><span>合計</span></div>
      ${items.map((x) => itemBlock(x, c.today)).join('')}
    </div>`;
}

const leftText = (left) => (left >= 0 ? `予算の残り ${yen(left)}` : `<span class="neg">予算超過 ${yen(-left)}</span>`);

// ---------- 一覧での単価・数量の入力 ----------
// 入力中はその場で合計を計算して見せ、欄を離れたら保存する
function readRows(sec) {
  const out = [];
  for (const row of sec.querySelectorAll('.wt-row')) {
    const u = parseSigned(row.querySelector('.wt-u').value);
    const q = parseQty(row.querySelector('.wt-q').value);
    if (u === null || q === null) return null;
    out.push({ u, q });
  }
  return out;
}
function linesFor(it, rows) {
  if (hasLines(it)) return it.lines.map((l, i) => ({ ...l, u: rows[i].u, q: rows[i].q }));
  return [{ n: it.name, u: rows[0].u, q: rows[0].q, note: '', svc: false }];
}
export function initWeddingTable(app) {
  const main = document.querySelector('#main');
  const live = (sec) => {
    const rows = readRows(sec);
    if (!rows) return;
    const db = app.ctx().db;
    const id = sec.dataset.item;
    const wi = withAuto(db.weddingItems.map((it) => (it.id === id ? { ...it, lines: linesFor(it, rows), latest: null } : it)));
    const c = compute({ ...db, weddingItems: wi }, todayISO());
    for (const x of c.wItems) { const el = main.querySelector(`[data-itot="${x.it.id}"]`); if (el) el.textContent = yen(x.c.cost); }
    const w = c.wedding;
    const set = (k, h) => { const el = main.querySelector(`[data-ws="${k}"]`); if (el) el.innerHTML = h; };
    set('cost', yen(w.cost)); set('unpaid', yen(w.unpaid)); set('left', leftText(w.left));
  };
  main.addEventListener('input', (e) => {
    const t = e.target; if (!t.matches('.wt-u, .wt-q')) return;
    const v = t.matches('.wt-u') ? parseSigned(t.value) : parseQty(t.value);
    t.classList.toggle('bad', v === null);
    const row = t.closest('.wt-row');
    const u = parseSigned(row.querySelector('.wt-u').value); const q = parseQty(row.querySelector('.wt-q').value);
    const a = row.querySelector('.wt-a');
    if (u !== null && q !== null) { a.textContent = yen(lineAmount({ u, q })); a.classList.toggle('neg', u * q < 0); } else a.textContent = '—';
    live(t.closest('.wt-item'));
  });
  main.addEventListener('change', (e) => {
    const t = e.target; if (!t.matches('.wt-u, .wt-q')) return;
    const sec = t.closest('.wt-item'); const rows = readRows(sec);
    if (!rows) return;
    if (t.matches('.wt-u')) t.value = fmtU(parseSigned(t.value));
    const cur = app.store.get('weddingItems', sec.dataset.item);
    if (!cur) return;
    const before = rowsOf(cur).map((l) => [Number(l.u) || 0, Number(l.q) || 0]);
    if (JSON.stringify(before) === JSON.stringify(rows.map((r) => [r.u, r.q]))) return;
    app.store.transact((tx) => tx.patch('weddingItems', cur.id, linesPatch(cur, linesFor(cur, rows), todayISO())), { label: '単価・数量' });
  });
}

function compareView(c) {
  const rows = c.wItems.slice().sort((a, b) => b.c.diff - a.c.diff);
  const maxAbs = Math.max(1, ...rows.map((x) => Math.abs(x.c.diff)));
  const up = rows.filter((x) => x.c.diff > 0).reduce((a, x) => a + x.c.diff, 0);
  const down = rows.filter((x) => x.c.diff < 0).reduce((a, x) => a + x.c.diff, 0);
  return `
  <div class="note">当初見積もりから <b class="neg">${yen(up)}</b> 増え、<b class="pos">${yen(-down)}</b> 減りました（差し引き <b>${yen(up + down, { sign: true })}</b>）。増えた順に並んでいます。</div>
  <table class="cmp" style="margin-top:8px">
    <thead><tr><th>項目</th><th>当初</th><th>最新</th><th>差額</th></tr></thead>
    <tbody>
    ${rows.map((x) => `<tr data-act="edit-witem" data-id="${x.it.id}">
      <td>${esc(x.it.name)}<span class="why">${esc(x.it.cat)}${x.it.reason ? '・' + esc(x.it.reason) : ''}</span>${x.c.diff ? `<span class="diffbar ${x.c.diff < 0 ? 'down' : ''}" style="width:${Math.round((Math.abs(x.c.diff) / maxAbs) * 100)}%"></span>` : ''}</td>
      <td>${yen(x.c.initial)}</td><td>${yen(x.c.latest)}${x.c.confirmed ? '<span class="why">確定</span>' : ''}</td>
      <td class="${x.c.diff > 0 ? 'neg' : x.c.diff < 0 ? 'pos' : 'muted'}">${x.c.diff ? (x.c.diff > 0 ? '▲' : '▼') + yen(Math.abs(x.c.diff)) : '±0'}</td></tr>`).join('')}
    <tr class="total"><td>合計</td><td>${yen(c.wedding.initial)}</td><td>${yen(c.wedding.latest)}</td><td class="${up + down > 0 ? 'neg' : up + down < 0 ? 'pos' : ''}">${up + down > 0 ? '▲' : up + down < 0 ? '▼' : '±'}${yen(Math.abs(up + down))}</td></tr>
    </tbody>
  </table>`;
}
