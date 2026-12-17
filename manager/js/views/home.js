import { esc } from '../ui.js';
import { yen } from '../money.js';
import { daysBetween, fmtDate } from '../model.js';

export function scheduleRow(r, today) {
  const d = r.date ? daysBetween(today, r.date) : null;
  const cls = r.status === 'paid' ? 'is-paid' : r.status === 'overdue' ? 'is-overdue' : d !== null && d <= 7 ? 'is-soon' : '';
  const chip = r.status === 'paid' ? '<span class="chip paid">支払い済み</span>'
    : r.status === 'overdue' ? `<span class="chip overdue">期限切れ ${-d}日</span>`
      : d !== null && d <= 7 ? `<span class="chip soon">${d === 0 ? '今日' : 'あと' + d + '日'}</span>`
        : r.undated ? '<span class="chip unpaid">期限未設定</span>' : '<span class="chip unpaid">未払い</span>';
  const [m, day] = r.date ? [Number(r.date.slice(5, 7)), Number(r.date.slice(8, 10))] : [null, null];
  const act = r.kind === 'payment' ? `data-act="edit-payment" data-id="${r.id}"` : `data-act="pay-remainder" data-item="${r.itemId}"`;
  const sub = [r.scope === 'trip' ? '旅行' : '結婚式', r.kind === 'remainder' ? '残額' : r.itemName !== r.title ? r.itemName : '', r.payee, r.method].filter(Boolean).join('・');
  return `<button class="row ${cls}" ${act}>
    <div class="row-date">${r.date ? `<b>${m}/${day}</b><span>${'日月火水木金土'[new Date(r.date + 'T00:00').getDay()]}</span>` : '<b>—</b><span>未定</span>'}</div>
    <div class="row-main"><div class="row-title">${esc(r.title)}</div><div class="row-sub">${esc(sub)}</div></div>
    <div class="row-end"><span class="row-amt">${yen(r.jpy)}</span>${chip}</div>
  </button>`;
}

export function renderHome(ctx) {
  const { c, db } = ctx;
  const s = db.settings;
  const wd = s.weddingDate;
  const toWedding = wd ? daysBetween(c.today, wd) : null;
  const countdown = toWedding === null ? '' : toWedding > 0 ? `挙式まで${toWedding}日` : toWedding === 0 ? '今日は挙式日' : `挙式から${-toWedding}日`;

  const need = c.needAdditional;
  const needCls = need > 0 ? 'short' : 'ok';
  const needText = need > 0
    ? `<span class="t">${c.invest > 0 ? `投資を換金しても${c.needWithInvest > 0 ? ' ' + yen(c.needWithInvest) + ' 不足' : '足ります'}` : 'ご祝儀・見込みを含めても' + (c.needWithForecast > 0 ? ' ' + yen(c.needWithForecast) + ' 不足' : '足ります')}</span>`
    : `<span class="t">確定分だけで ${yen(-need)} の余裕</span>`;

  const upcoming = c.schedule.filter((r) => r.status !== 'paid' && !r.undated).slice(0, 3);
  const undatedCount = c.schedule.filter((r) => r.status !== 'paid' && r.undated).length;
  const shortDate = c.cashflow.firm.shortDate;

  const alerts = [];
  if (shortDate) alerts.push(`<button class="alert" data-act="open-schedule">${fmtDate(shortDate)} の支払いで現金が足りなくなる見込み</button>`);
  const overdue = c.schedule.filter((r) => r.status === 'overdue').length;
  if (overdue) alerts.push(`<button class="alert" data-act="open-schedule">支払い期限を過ぎた未払いが${overdue}件あります</button>`);
  if (c.wedding.left < 0 && c.wedding.budget > 0) alerts.push(`<button class="alert w" data-tab-go="wedding">結婚式が予算を ${yen(-c.wedding.left)} 超えています</button>`);
  if (c.trip.left < 0 && c.trip.budget > 0) alerts.push(`<button class="alert w" data-tab-go="trip">新婚旅行が予算を ${yen(-c.trip.left)} 超えています</button>`);
  for (const w of c.warnings.slice(0, 2)) alerts.push(`<button class="alert w" data-act="open-warning" data-id="${esc(w.id)}" data-kind="${w.kind}">${esc(w.text)}</button>`);

  const stat = (k, v, act, cls = '') => `<button class="stat" ${act}><span class="k">${k}</span><span class="v ${cls}">${v}</span></button>`;

  return `
  <button class="hero" data-act="explain-burden" aria-label="最終自己負担見込みの内訳">
    <div class="hero-top"><span>最終自己負担見込み</span>${countdown ? `<span class="hero-count">${countdown}</span>` : ''}</div>
    <div class="hero-amt">${yen(c.finalBurden)}</div>
    <div class="ledger">
      <span>総費用（見込み）</span><span>${yen(c.totalCost)}</span>
      <span>ご祝儀見込み</span><span>−${yen(c.gifts.forecast)}</span>
      <span>親の援助・補助金</span><span>−${yen(c.support)}</span>
    </div>
  </button>
  <button class="need ${needCls}" data-act="explain-need">
    <span><span class="k">${need > 0 ? '必要追加資金' : '資金は足りています'}</span><br>${needText}</span>
    <span class="v">${need > 0 ? yen(need) : '¥0'}</span>
  </button>
  ${alerts.length ? `<div class="alerts">${alerts.slice(0, 3).join('')}</div>` : ''}
  <div class="sec">
    <div class="sec-head"><h2>予算と資金</h2><button class="link" data-act="open-report">分析レポート</button></div>
    <div class="stats">
      ${stat('結婚式の予算', c.wedding.budget > 0 ? yen(c.wedding.budget) : '未設定', 'data-act="edit-budgets"')}
      ${stat('新婚旅行の予算', c.trip.budget > 0 ? yen(c.trip.budget) : '未設定', 'data-act="edit-budgets"')}
      ${stat('総予算', c.totalBudget > 0 ? yen(c.totalBudget) : '未設定', 'data-act="edit-budgets"')}
      ${stat('支払い済み', yen(c.totalPaid), 'data-act="open-schedule" data-filter="paid"', 'pos')}
      ${stat('今後の支払い', yen(c.totalUnpaid), 'data-act="open-schedule"', 'warn')}
      ${stat('予算残額', c.totalBudget > 0 ? yen(c.budgetLeft) : '未設定', 'data-act="open-report"', c.budgetLeft < 0 && c.totalBudget > 0 ? 'neg' : '')}
      ${stat('現在の貯蓄（現金）', yen(c.cash), 'data-tab-go="funds"')}
      ${stat('今後の入金予定', yen(c.firmIncome + c.tentativeIncome), 'data-tab-go="funds"')}
      ${stat('ご祝儀の予想額', yen(c.gifts.expectedTotal), 'data-tab-go="guests"')}
    </div>
  </div>
  <div class="sec">
    <div class="sec-head"><h2>直近の支払い期限</h2><button class="link" data-act="open-schedule">すべて${undatedCount ? `（期限未設定 ${undatedCount}件）` : ''}</button></div>
    ${upcoming.length ? `<div class="list">${upcoming.map((r) => scheduleRow(r, c.today)).join('')}</div>`
      : `<div class="empty"><p>期限のある支払い予定はまだありません。<br>見積書の支払い期限を登録すると、ここに近い順に並びます。</p><button class="btn ghost" data-act="add-payment">支払い予定を追加</button></div>`}
  </div>`;
}
