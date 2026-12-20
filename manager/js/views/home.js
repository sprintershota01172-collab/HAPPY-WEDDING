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

  const upcoming = c.schedule.filter((r) => r.status !== 'paid' && !r.undated).slice(0, 3);
  const undatedCount = c.schedule.filter((r) => r.status !== 'paid' && r.undated).length;
  const shortDate = c.cashflow.firm.shortDate;

  const alerts = [];
  if (shortDate) alerts.push(`<button class="alert" data-act="open-schedule">${fmtDate(shortDate)} の支払いで現金が足りなくなる見込み</button>`);
  const overdue = c.schedule.filter((r) => r.status === 'overdue').length;
  if (overdue) alerts.push(`<button class="alert" data-act="open-schedule">支払い期限を過ぎた未払いが${overdue}件あります</button>`);
  for (const w of c.warnings.slice(0, 2)) alerts.push(`<button class="alert w" data-act="open-warning" data-id="${esc(w.id)}" data-kind="${w.kind}">${esc(w.text)}</button>`);

  // 押すと開く先は1つずつ別にする（同じ画面に行くボタンを並べない）。act がないものは表示だけ
  const stat = (k, v, act, cls = '') => (act ? `<button class="stat" ${act}>` : '<div class="stat">') + `<span class="k">${k}</span><span class="v ${cls}">${v}</span>` + (act ? '</button>' : '</div>');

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
  <section class="left ${c.afterWedding < 0 ? 'short' : ''}" aria-label="結婚式後に手元に残るお金">
    <div class="left-head"><span class="k">結婚式後に手元に残るお金</span><span class="v">${c.afterWedding < 0 ? '−' + yen(-c.afterWedding) : yen(c.afterWedding)}</span></div>
    <div class="left-ledger">
      <button data-tab-go="funds"><span>今の貯蓄（現金）</span><span>${yen(c.cash)}</span></button>
      ${c.plannedIncome ? `<button data-tab-go="funds"><span>＋ 入金予定${c.tentativeIncome ? '（見込み含む）' : ''}</span><span>${yen(c.plannedIncome)}</span></button>` : ''}
      <button data-tab-go="guests"><span>＋ まだ受け取っていないご祝儀</span><span>${yen(c.gifts.outstanding)}</span></button>
      <button data-tab-go="wedding"><span>− 結婚式のこれからの支払い</span><span>${yen(c.wedding.unpaid)}</span></button>
    </div>
    ${c.trip.unpaid > 0 ? `<button class="left-after" data-tab-go="trip"><span>新婚旅行の残り ${yen(c.trip.unpaid)} も払うと</span><b class="${c.afterTrip < 0 ? 'neg' : ''}">${c.afterTrip < 0 ? '−' + yen(-c.afterTrip) : yen(c.afterTrip)}</b></button>` : ''}
    ${c.extrasTotal > 0 ? `<button class="left-after" data-tab-go="funds"><span>予備資金など ${yen(c.extrasTotal)} を取り分けると</span><b class="${c.afterExtras < 0 ? 'neg' : ''}">${c.afterExtras < 0 ? '−' + yen(-c.afterExtras) : yen(c.afterExtras)}</b></button>` : ''}
    ${c.afterWedding < 0 ? `<p class="left-note">このままだと ${yen(-c.afterWedding)} 足りません${c.invest > 0 ? `（投資 ${yen(c.invest)} は含めていません）` : ''}</p>` : c.invest > 0 ? `<p class="left-note muted">投資 ${yen(c.invest)} は含めていません</p>` : ''}
  </section>
  <button class="btn ghost add-any" data-act="quick-item">＋ 項目を追加<span>エステ代・食費・予備資金など</span></button>
  ${alerts.length ? `<div class="alerts">${alerts.slice(0, 3).join('')}</div>` : ''}
  <div class="sec">
    <div class="sec-head"><h2>予想額と資金</h2><button class="link" data-act="open-report">分析レポート</button></div>
    <div class="stats">
      ${stat('結婚式の予想額', yen(c.wedding.cost), 'data-tab-go="wedding"')}
      ${stat('新婚旅行の予想額', yen(c.trip.cost), 'data-tab-go="trip"')}
      ${stat('ご祝儀の予想額', yen(c.gifts.expectedTotal), 'data-tab-go="guests"')}
      ${stat('支払い済み', yen(c.totalPaid), '', 'pos')}
      ${stat('今後の支払い', yen(c.totalUnpaid), '', 'warn')}
      ${stat('現在の貯蓄（現金）', yen(c.cash), 'data-tab-go="funds"')}
    </div>
  </div>
  <div class="sec">
    <div class="sec-head"><h2>直近の支払い期限</h2><button class="link" data-act="open-schedule">すべて${undatedCount ? `（期限未設定 ${undatedCount}件）` : ''}</button></div>
    ${upcoming.length ? `<div class="list">${upcoming.map((r) => scheduleRow(r, c.today)).join('')}</div>`
      : `<div class="empty"><p>期限のある支払い予定はまだありません。<br>見積書の支払い期限を登録すると、ここに近い順に並びます。</p><button class="btn ghost" data-act="add-payment">支払い予定を追加</button></div>`}
  </div>`;
}
