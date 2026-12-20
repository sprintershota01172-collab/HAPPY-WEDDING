import { esc } from '../ui.js';
import { yen } from '../money.js';
import { OWNERS, INCOME_TYPES, fmtDate } from '../model.js';

export function renderFunds(ctx) {
  const { c, db } = ctx;
  const acc = c.accounts;
  const cashAcc = acc.filter((x) => x.a.kind !== 'invest');
  const invAcc = acc.filter((x) => x.a.kind === 'invest');
  const planned = db.incomes.filter((i) => i.status !== 'received').sort((a, b) => ((a.expDate || '9') < (b.expDate || '9') ? -1 : 1));
  const received = db.incomes.filter((i) => i.status === 'received').sort((a, b) => ((b.actDate || '') < (a.actDate || '') ? -1 : 1));
  const name = (id) => db.accounts.find((a) => a.id === id)?.name || (id === 'none' ? '口座外' : '未指定');
  const accRow = (x) => `<button class="row" data-act="edit-account" data-id="${x.a.id}"><div class="row-main"><div class="row-title">${esc(x.a.name)}</div><div class="row-sub">${OWNERS[x.a.owner] || ''}・${x.a.kind === 'invest' ? '換金が必要' : 'すぐ使える'}</div></div><div class="row-end"><span class="row-amt ${x.balance < 0 ? 'neg' : ''}">${yen(x.balance)}</span></div></button>`;

  return `
  <div class="panel"><div class="summary">
    <div class="stat"><span class="k">使える現金</span><span class="v">${yen(c.cash)}</span></div>
    <div class="stat"><span class="k">投資資産</span><span class="v">${yen(c.invest)}</span></div>
    <div class="stat"><span class="k">入金予定</span><span class="v">${yen(c.firmIncome + c.tentativeIncome)}</span></div>
    <div class="stat"><span class="k">必要追加資金</span><span class="v ${c.needAdditional > 0 ? 'neg' : 'pos'}">${yen(Math.max(0, c.needAdditional))}</span></div>
  </div>
  <div class="calc-line" style="margin-top:8px">
    <span>今後の支払い</span><span>${yen(c.totalUnpaid)}</span>
    <span>− 使える現金</span><span>${yen(c.cash)}</span>
    <span>− 確定している入金予定</span><span>${yen(c.firmIncome)}</span>
    <span class="total">${c.needAdditional > 0 ? '不足（必要追加資金）' : '余裕'}</span><span class="total ${c.needAdditional > 0 ? 'neg' : 'pos'}">${yen(Math.abs(c.needAdditional))}</span>
  </div></div>
  <div class="summary-note" style="margin-top:4px"><span>見込みの入金 ${yen(c.tentativeIncome)}・未受取のご祝儀 ${yen(c.gifts.outstanding)} は含めていません</span></div>

  <div class="sec"><div class="sec-head"><h2>予備資金・式のあとの予定</h2><button class="link" data-act="quick-item" data-dest="extra">＋ 追加</button></div>
    ${db.extras.length ? `<div class="list">${db.extras.map((x) => `<button class="row" data-act="edit-extra" data-id="${x.id}"><div class="row-main"><div class="row-title">${esc(x.name)}</div>${x.memo ? `<div class="row-sub">${esc(x.memo)}</div>` : ''}</div><div class="row-end"><span class="row-amt">${yen(x.amount)}</span></div></button>`).join('')}</div>
      <div class="summary-note" style="margin-top:4px"><span>合計 ${yen(c.extrasTotal)}</span><span>取り分けたあとに残るお金 ${c.afterExtras < 0 ? '−' + yen(-c.afterExtras) : yen(c.afterExtras)}</span></div>`
      : '<p class="muted small">予備資金や、式のあとに使う予定のお金（内祝い・引っ越しなど）を登録すると、ホームの「手元に残るお金」から取り分けて表示します。</p>'}</div>

  <div class="sec"><div class="sec-head"><h2>現金・預金</h2><button class="link" data-act="add-account">口座を追加</button></div>
    <div class="list">${cashAcc.map(accRow).join('')}</div></div>
  <div class="sec"><div class="sec-head"><h2>投資資産（換金が必要）</h2><button class="link" data-act="add-transfer" data-from="${invAcc[0]?.a.id || ''}">換金する</button></div>
    ${invAcc.length ? `<div class="list">${invAcc.map(accRow).join('')}</div>` : '<p class="muted small">登録はありません。</p>'}</div>

  <div class="sec"><div class="sec-head"><h2>入金予定</h2><button class="link" data-act="add-income">入金予定を追加</button></div>
    ${planned.length ? `<div class="list">${planned.map((i) => `<div class="row">
      <button class="row-main" data-act="edit-income" data-id="${i.id}" style="text-align:left"><div class="row-title">${esc(i.name || INCOME_TYPES[i.type])}</div><div class="row-sub">${[i.expDate ? fmtDate(i.expDate, { year: true }) + ' 予定' : '日付未定', OWNERS[i.owner], i.purpose].filter(Boolean).map(esc).join('・')}</div></button>
      <div class="row-end"><span class="row-amt">${yen(i.expAmount)}</span><span style="display:flex;gap:4px"><span class="chip ${i.certainty === 'firm' ? 'firm' : 'tent'}">${i.certainty === 'firm' ? '確定' : '見込み'}</span><button class="chip paid" data-act="receive-income" data-id="${i.id}" style="height:28px">入金を確認</button></span></div>
    </div>`).join('')}</div>` : '<p class="muted small">入金予定はありません。</p>'}</div>

  ${received.length ? `<div class="sec"><div class="sec-head"><h2>入金済み</h2></div><div class="list">${received.map((i) => `<button class="row" data-act="edit-income" data-id="${i.id}"><div class="row-main"><div class="row-title">${esc(i.name || INCOME_TYPES[i.type])}</div><div class="row-sub">${esc([fmtDate(i.actDate, { year: true }), name(i.accountId) + 'へ'].filter(Boolean).join('・'))}</div></div><div class="row-end"><span class="row-amt pos">${yen(i.actAmount)}</span>${i.actAmount !== i.expAmount && i.expAmount ? `<span class="tiny muted">予定 ${yen(i.expAmount)}</span>` : ''}</div></button>`).join('')}</div></div>` : ''}

  <div class="sec"><div class="sec-head"><h2>資金移動・換金</h2><button class="link" data-act="add-transfer">記録する</button></div>
    ${db.transfers.length ? `<div class="list">${db.transfers.slice().sort((a, b) => (b.date < a.date ? -1 : 1)).map((t) => `<button class="row" data-act="edit-transfer" data-id="${t.id}"><div class="row-main"><div class="row-title">${esc(name(t.from))} → ${esc(name(t.to))}</div><div class="row-sub">${fmtDate(t.date, { year: true })}${t.memo ? '・' + esc(t.memo) : ''}</div></div><div class="row-end"><span class="row-amt">${yen(t.amount)}</span></div></button>`).join('')}</div>` : '<p class="muted small">口座間の移動や投資の換金は、収入ではなく「移動」として記録します。合計の資金は変わりません。</p>'}</div>`;
}
