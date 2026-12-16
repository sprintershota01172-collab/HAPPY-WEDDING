import { esc } from '../ui.js';
import { yen, fmtCur } from '../money.js';
import { fmtDate, daysBetween, TRIP_CATS } from '../model.js';
import { paymentJPY } from '../calc.js';
import { summaryBar } from './wedding.js';

export function renderTrip(ctx) {
  const { c, db, ui } = ctx;
  const t = db.trip; const tr = c.trip;
  const view = ui.tripView || 'booking';
  const nights = t.depart && t.ret ? daysBetween(t.depart, t.ret) : null;
  const kv = [['航空会社', [t.airline, t.flights].filter(Boolean).join(' ')], ['ホテル', t.hotel], ['予約番号', t.bookingRef]].filter(([, v]) => v);
  const rates = db.rateRecords.filter((r) => r.id !== 'JPY');

  let html = `
  <button class="trip-card" data-act="edit-trip">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><span class="dest">${esc(t.destination || '行き先未設定')}</span><span class="chip ${t.status === '手配完了' || t.status === '予約済み' ? 'paid' : 'unpaid'}">${esc(t.status || '未予約')}</span></div>
    <div class="meta">${t.depart ? fmtDate(t.depart, { week: true, year: true }) : '出発日未設定'} → ${t.ret ? fmtDate(t.ret, { week: true }) : '帰国日未設定'}${nights !== null ? `（${nights}泊${nights + 1}日）` : ''}・${esc(t.travelers || 2)}名</div>
    ${kv.length ? `<div class="kv">${kv.map(([k, v]) => `<span>${k}</span><span>${esc(v)}</span>`).join('')}</div>` : '<div class="meta" style="margin-top:4px">タップしてフライト・ホテル・予約番号を登録</div>'}
  </button>
  <div class="summary" style="margin-top:12px">
    <div class="stat"><span class="k">予算</span><span class="v">${yen(tr.budget)}</span></div>
    <div class="stat"><span class="k">見込み</span><span class="v ${tr.left < 0 ? 'neg' : ''}">${yen(tr.cost)}</span></div>
    <div class="stat"><span class="k">支払い済み</span><span class="v pos">${yen(tr.paid)}</span></div>
    <div class="stat"><span class="k">現地支出</span><span class="v">${yen(tr.localSpent)}</span></div>
  </div>
  ${summaryBar(tr.cost, tr.paid, tr.budget)}
  <div class="summary-note"><span>${tr.left >= 0 ? `使える残り予算 ${yen(tr.left)}` : `<span class="neg">予算超過 ${yen(-tr.left)}</span>`}</span><span>予約 ${yen(tr.bookingCost)}・現地 ${yen(Math.max(tr.localBudget, tr.localSpent))}</span></div>
  <div class="toolbar">
    <div class="seg" role="group" aria-label="表示"><button data-act="tview" data-v="booking" aria-pressed="${view === 'booking'}">予約費用</button><button data-act="tview" data-v="local" aria-pressed="${view === 'local'}">現地支出</button><button data-act="tview" data-v="days" aria-pressed="${view === 'days'}">日別予算</button></div>
  </div>
  <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">${rates.map((r) => `<button class="rate-chip" data-act="edit-rate" data-id="${r.id}">1 ${r.id} = ${Number(r.rate).toLocaleString('ja-JP', { maximumFractionDigits: 4 })}円</button>`).join('')}<button class="rate-chip" data-act="edit-rate" style="background:var(--surface);color:var(--text-2)">＋ 通貨</button></div>`;

  if (view === 'booking') {
    const items = c.tItems.filter((x) => x.it.phase !== 'local');
    html += items.length ? `<div class="list">${items.map((x) => {
      const { it, c: ic } = x;
      const curTxt = it.booked != null && it.booked !== '' && it.cur && it.cur !== 'JPY' ? fmtCur(it.booked, it.cur) + '・' : '';
      const st = ic.unpaid <= 0 && ic.cost > 0 ? '<span class="chip paid">支払い完了</span>' : ic.paid > 0 ? `<span class="tiny muted">残り ${yen(ic.unpaid)}</span>` : '<span class="chip unpaid">未払い</span>';
      return `<button class="row" data-act="edit-titem" data-id="${it.id}"><div class="row-main"><div class="row-title">${esc(it.name)}</div><div class="row-sub">${esc(curTxt + [it.cat, it.vendor, it.ref ? '予約番号 ' + it.ref : '', it.status].filter(Boolean).join('・'))}${ic.over > 0 ? ` <span class="neg">予算超過 ${yen(ic.over)}</span>` : ''}</div><div class="bar"><i class="p" style="width:${ic.cost ? (ic.paid / ic.cost) * 100 : 0}%"></i></div></div><div class="row-end"><span class="row-amt">${yen(ic.cost)}</span>${st}</div></button>`;
    }).join('')}</div>` : '';
    html += `<div class="btn-row"><button class="btn ghost" data-act="add-titem" data-phase="booking">予約費用を追加</button></div>`;
  } else if (view === 'local') {
    const local = c.tItems.filter((x) => x.it.phase === 'local');
    const pays = db.payments.filter((p) => p.local).sort((a, b) => ((b.paidOn || '') < (a.paidOn || '') ? -1 : 1));
    const maxv = Math.max(1, ...local.map((x) => Math.max(x.c.budget, x.c.paid)));
    html += local.length ? `<div class="sec-head"><h3>カテゴリー別（予算と実際）</h3><button class="link" data-act="add-titem" data-phase="local">予算を追加</button></div>
      ${local.map((x) => `<button class="hbar" data-act="edit-titem" data-id="${x.it.id}" style="width:100%;text-align:left"><span class="name">${esc(x.it.name)}</span><span class="track"><i style="width:${(x.c.paid / maxv) * 100}%;${x.c.budget && x.c.paid > x.c.budget ? 'background:var(--danger)' : ''}"></i>${x.c.budget ? `<b style="left:${(x.c.budget / maxv) * 100}%"></b>` : ''}</span><span class="val">${yen(x.c.paid)}<span class="muted tiny"> / ${yen(x.c.budget)}</span></span></button>`).join('')}
      <div class="legend"><span><i style="background:var(--accent-2)"></i>実際の支出</span><span><i style="background:var(--text);width:2px"></i>予算</span></div>`
      : `<div class="note">食事・ショッピングなど現地で使うお金の予算を、カテゴリーごとに設定できます。<button class="link" data-act="add-titem" data-phase="local">予算を追加</button></div>`;
    html += `<div class="sec-head" style="margin-top:16px"><h3>現地支出の記録</h3></div>`;
    html += pays.length ? `<div class="list">${pays.map((p) => {
      const it = db.tripItems.find((x) => x.id === p.itemId);
      return `<button class="row" data-act="edit-payment" data-id="${p.id}"><div class="row-date"><b>${p.paidOn ? Number(p.paidOn.slice(5, 7)) + '/' + Number(p.paidOn.slice(8)) : '—'}</b><span>${p.paidOn ? '日月火水木金土'[new Date(p.paidOn + 'T00:00').getDay()] : ''}</span></div><div class="row-main"><div class="row-title">${esc(p.title || it?.name || '現地支出')}</div><div class="row-sub">${esc([it?.cat, p.method].filter(Boolean).join('・'))}</div></div><div class="row-end"><span class="row-amt">${yen(paymentJPY(p, db.rates).jpy)}</span>${p.cur && p.cur !== 'JPY' ? `<span class="tiny muted">${fmtCur(p.amount, p.cur)}</span>` : ''}</div></button>`;
    }).join('')}</div>` : `<div class="empty"><p>旅行中に使ったお金を記録すると、日別・カテゴリー別の予算と比べられます。外貨は登録したレートで円に換算します。</p><button class="btn" data-act="add-local">現地支出を記録</button></div>`;
  } else {
    const maxv = Math.max(1, ...c.days.map((d) => Math.max(d.budget, d.spent)));
    const totalB = c.days.reduce((a, d) => a + d.budget, 0); const totalS = c.days.reduce((a, d) => a + d.spent, 0);
    html += c.days.length ? `<div class="summary-note" style="margin-bottom:4px"><span>日別予算の合計 ${yen(totalB)}</span><span>使った額 ${yen(totalS)}</span></div>
      ${c.days.map((d, i) => `<button class="day" data-act="edit-day" data-id="${d.d.id}"><div class="row-date"><b>${i + 1}日目</b><span>${fmtDate(d.d.date, { week: true })}</span></div><div style="min-width:0"><div class="row-title">${esc(d.d.label || '')}</div><div class="bar"><i class="${d.over ? 'o' : 'p'}" style="width:${(d.spent / maxv) * 100}%"></i></div></div><div class="row-end"><span class="row-amt ${d.over ? 'neg' : ''}">${yen(d.spent)}</span><span class="tiny muted">予算 ${d.budget ? yen(d.budget) : '未設定'}</span></div></button>`).join('')}
      <div class="btn-row"><button class="btn ghost" data-act="rebuild-days">旅行日程から日を作り直す</button></div>`
      : `<div class="empty"><p>出発日と帰国日から、日ごとの予算表を作ります。</p><button class="btn" data-act="rebuild-days">日別予算を作る</button></div>`;
  }
  return html;
}

export { TRIP_CATS };
