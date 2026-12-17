import { esc } from '../ui.js';
import { yen } from '../money.js';
import { SIDES, RELS, RSVP } from '../model.js';

export const GUEST_FILTERS = [['all', '全員'], ['groom', '新郎側'], ['bride', '新婦側'], ['notyet', '未受取'], ['pending', '出欠未回答'], ['uninvited', '招待状未送付']];

export function renderGuests(ctx) {
  const { c, db, ui } = ctx;
  const g = c.gifts;
  const f = ui.guestFilter || 'all';
  const list = db.guests.filter((x) => f === 'all' || (f === 'groom' || f === 'bride' ? x.side === f
    : f === 'notyet' ? !x.received && x.rsvp !== 'no' : f === 'pending' ? x.rsvp === 'pending' : f === 'uninvited' ? x.invite !== 'sent' : true))
    .sort((a, b) => (a.side === b.side ? (a.rel === b.rel ? (a.name < b.name ? -1 : 1) : (a.rel < b.rel ? -1 : 1)) : a.side === 'groom' ? -1 : 1));
  const side = (k) => g.bySide[k] || { expected: 0, received: 0, forecast: 0, people: 0 };

  const head = `
  <div class="panel"><div class="summary">
    <div class="stat"><span class="k">予想総額</span><span class="v">${yen(g.expectedTotal)}</span></div>
    <div class="stat"><span class="k">受取総額</span><span class="v pos">${yen(g.received)}</span></div>
    <div class="stat"><span class="k">未受取</span><span class="v warn">${yen(g.outstanding)}</span></div>
    <div class="stat"><span class="k">ゲスト</span><span class="v">${g.people}<span class="t">名</span></span></div>
  </div>
  <div class="stats two" style="margin-top:8px">
    <div class="stat"><span class="k">新郎側（受取／見込み）</span><span class="v">${yen(side('groom').received)} <span class="t">/ ${yen(side('groom').forecast)}</span></span></div>
    <div class="stat"><span class="k">新婦側（受取／見込み）</span><span class="v">${yen(side('bride').received)} <span class="t">/ ${yen(side('bride').forecast)}</span></span></div>
  </div>
  <div class="summary-note" style="margin-top:6px"><span>${Object.entries(RELS).map(([k, l]) => g.byRel[k] ? `${l} ${yen(g.byRel[k].forecast)}` : '').filter(Boolean).join('　') || '属性別の合計は、ゲストを登録すると表示されます'}</span></div></div>
  <div class="btn-row g-add"><button class="btn" data-act="add-received-gift">＋ 受け取ったご祝儀</button><button class="btn ghost" data-act="add-guest">＋ ゲスト（予想）</button></div>
  <div class="btn-row g-add" style="margin-top:6px"><button class="btn ghost" data-act="add-gift-group">＋ 人数と金額でまとめて登録（例 友人 3万円 × 5名）</button></div>
  <div class="filter" role="group" aria-label="絞り込み" style="margin-top:8px">${GUEST_FILTERS.map(([k, l]) => `<button data-act="gfilter" data-v="${k}" aria-pressed="${f === k}">${l}</button>`).join('')}</div>`;

  if (!db.guests.length) {
    return head + `<div class="empty"><p>すでに受け取ったご祝儀は「受け取ったご祝儀」から、これからの分はゲストとして予想額を登録します。新郎側・新婦側に分けて集計します。招待予定は約${esc(db.settings.guestPlan || 0)}名です。</p>
      <div class="btn-row"><button class="btn ghost" data-act="bulk-guests">名前をまとめて追加</button></div></div>`;
  }
  return head + `<div class="list">${list.map((x) => guestRow(x)).join('') || '<p class="muted small" style="padding:12px 0">この条件のゲストはいません。</p>'}</div>
    <div class="btn-row"><button class="btn ghost" data-act="bulk-guests">名前をまとめて追加</button><button class="btn ghost" data-act="receive-mode">受取額を続けて入力</button></div>`;
}

function guestRow(x) {
  const n = Math.max(1, Number(x.count) || 1);
  const sub = [SIDES[x.side], RELS[x.rel], x.rsvp !== 'yes' ? RSVP[x.rsvp] : '', x.invite === 'sent' ? '' : '招待状未送付'].filter(Boolean).join('・');
  const amt = x.received ? `<span class="row-amt">${yen(x.actual)}</span><span class="chip paid">受取済み</span>`
    : x.rsvp === 'no' ? `<span class="row-amt muted">—</span><span class="chip">欠席</span>`
      : `<span class="row-amt muted">${x.expected ? yen(x.expected) : '未設定'}</span><span class="chip unpaid">予想</span>`;
  return `<div class="row">
    <button class="row-main" data-act="edit-guest" data-id="${x.id}" style="text-align:left"><div class="row-title">${esc(x.name)}${n > 1 ? `<span class="muted small">（${n}名）</span>` : ''}</div><div class="row-sub">${esc(sub)}</div></button>
    <button class="row-end" data-act="receive-gift" data-id="${x.id}" aria-label="${esc(x.name)}のご祝儀を入力" style="min-height:44px;justify-content:center">${amt}</button>
  </div>`;
}
