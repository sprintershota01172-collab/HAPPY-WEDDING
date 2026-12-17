import { esc } from '../ui.js';
import { yen } from '../money.js';
import { WEDDING_CATS, fmtDate, daysBetween } from '../model.js';
import { headcountCard } from '../headcount.js';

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

function itemRow(x, today) {
  const { it, c } = x;
  const due = it.due && c.unpaid > 0 ? (() => { const d = daysBetween(today, it.due); return d < 0 ? '<span class="chip overdue">期限切れ</span>' : d <= 14 ? `<span class="chip soon">${fmtDate(it.due)}期限</span>` : `<span class="chip">${fmtDate(it.due)}期限</span>`; })() : '';
  const status = c.unpaid <= 0 && c.cost > 0 ? '<span class="chip paid">支払い完了</span>' : due || (c.paid > 0 ? '<span class="chip unpaid">一部支払い</span>' : '<span class="chip unpaid">未払い</span>');
  const diff = c.diff ? ` <span class="${c.diff > 0 ? 'neg' : 'pos'}">${c.diff > 0 ? '▲' : '▼'}${yen(Math.abs(c.diff))}</span>` : '';
  const kind = c.confirmed ? '確定' : it.auto ? `自動計算 ${it.auto.rate}%` : (it.lines && it.lines.length) ? `明細 ${it.lines.length}行${c.diff ? '' : ''}` : it.latest != null && it.latest !== '' ? '最新見積もり' : '当初見積もり';
  return itemCard({
    act: 'edit-witem', id: it.id,
    title: esc(it.name) + (it.unplanned ? ' <span class="chip over">予定外</span>' : ''),
    sub: esc(kind) + diff, status, cost: c.cost, paid: c.paid, unpaid: c.unpaid, costLabel: c.confirmed ? '確定金額' : '見積もり',
  });
}

export function renderWedding(ctx) {
  const { c, ui } = ctx;
  const w = c.wedding;
  const view = ui.weddingView || 'items';
  const head = `
  <div class="panel"><div class="summary">
    <div class="stat"><span class="k">予算</span><span class="v">${yen(w.budget)}</span></div>
    <div class="stat"><span class="k">見込み</span><span class="v ${w.left < 0 ? 'neg' : ''}">${yen(w.cost)}</span></div>
    <div class="stat"><span class="k">支払い済み</span><span class="v pos">${yen(w.paid)}</span></div>
    <div class="stat"><span class="k">未払い</span><span class="v warn">${yen(w.unpaid)}</span></div>
  </div>
  ${summaryBar(w.cost, w.paid, w.budget)}
  <div class="summary-note"><span>${w.left >= 0 ? `予算の残り ${yen(w.left)}` : `<span class="neg">予算超過 ${yen(-w.left)}</span>`}</span><span>${ctx.db.settings.venue ? esc(ctx.db.settings.venue) + '・' : ''}${fmtDate(ctx.db.settings.weddingDate, { year: true })}</span></div></div>
  <div class="toolbar"><div class="seg" role="group" aria-label="表示"><button data-act="wview" data-v="items" aria-pressed="${view === 'items'}">費用項目</button><button data-act="wview" data-v="compare" aria-pressed="${view === 'compare'}">見積もり比較</button></div></div>`;

  if (!c.wItems.length) {
    return head + `<div class="empty"><p>費用項目がありません。見積書の項目を追加すると、予算との差と未払いが自動で計算されます。</p><button class="btn" data-act="add-witem">費用項目を追加</button></div>`;
  }

  if (view === 'compare') return head + compareView(c);

  const groups = WEDDING_CATS.map((cat) => ({ cat, items: c.wItems.filter((x) => x.it.cat === cat) })).filter((g) => g.items.length);
  const other = c.wItems.filter((x) => !WEDDING_CATS.includes(x.it.cat));
  if (other.length) groups.push({ cat: 'その他', items: other });
  return head + headcountCard(ctx.db) + groups.map((g) => `
    <div class="group-head"><span>${esc(g.cat)}</span><span class="num">${yen(g.items.reduce((a, x) => a + x.c.cost, 0))}</span></div>
    <div class="list">${g.items.map((x) => itemRow(x, c.today)).join('')}</div>`).join('');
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
