// すべての集計はここで行う。画面は計算しない。
// 入力 db: { settings:{...}, trip:{...}, rates:{USD:150}, weddingItems:[], tripItems:[], payments:[], accounts:[], incomes:[], transfers:[], guests:[], days:[] }
import { toJPY, int } from './money.js';
import { SUPPORT_TYPES, todayISO, daysBetween, addDays } from './model.js';
import { hasLines, linesSum } from './lines.js';

const has = (v) => v !== null && v !== undefined && v !== '';
const sum = (arr, f) => arr.reduce((a, x) => a + (f ? f(x) : x), 0);

// ---- 支払い ----
export function paymentJPY(p, rates) {
  if (!p.cur || p.cur === 'JPY') return { jpy: int(p.amount), ok: true };
  if (p.status === 'paid' && has(p.jpy)) return { jpy: int(p.jpy), ok: true };
  const r = rates[p.cur];
  if (!(r > 0)) return { jpy: 0, ok: false };
  return { jpy: toJPY(p.amount, r), ok: true };
}

function paymentsByItem(db) {
  const m = new Map();
  for (const p of db.payments) {
    if (!m.has(p.itemId)) m.set(p.itemId, []);
    m.get(p.itemId).push(p);
  }
  return m;
}

// ---- 結婚式の項目 ----
// 見積もり額: 確定 → 自動計算（サービス料・消費税） → 明細の合計 → 最新 → 当初
export function estimateOf(it) {
  if (it.auto && has(it._auto)) return int(it._auto);
  if (hasLines(it)) return linesSum(it.lines);
  if (has(it.latest)) return int(it.latest);
  return int(it.initial);
}
export function weddingBase(it) {
  if (has(it.final)) return int(it.final);
  return estimateOf(it);
}
export function weddingItemCalc(it, pays, rates) {
  const paid = sum(pays.filter((p) => p.status === 'paid'), (p) => paymentJPY(p, rates).jpy);
  const planned = sum(pays.filter((p) => p.status !== 'paid'), (p) => paymentJPY(p, rates).jpy);
  const base = weddingBase(it);
  const cost = Math.max(base, paid);
  const initial = int(it.initial);
  const latest = has(it.final) ? int(it.final) : estimateOf(it);
  return {
    id: it.id, base, cost, paid, unpaid: cost - paid, planned,
    unscheduled: Math.max(0, cost - paid - planned),
    overPlanned: planned > cost - paid,
    overpaid: paid > base,
    initial, latest, diff: latest - initial,
    confirmed: has(it.final),
  };
}

// ---- 旅行の項目 ----
export function tripItemCalc(it, pays, rates, { ended = false } = {}) {
  const paidPays = pays.filter((p) => p.status === 'paid');
  const paid = sum(paidPays, (p) => paymentJPY(p, rates).jpy);
  const planned = sum(pays.filter((p) => p.status !== 'paid'), (p) => paymentJPY(p, rates).jpy);
  const budget = int(it.budget);
  let cost; let rateMissing = false; let remainingCur = 0;
  if (it.phase === 'local') {
    cost = ended ? paid : Math.max(budget, paid);
  } else if (has(it.booked)) {
    const cur = it.cur || 'JPY';
    const paidInCur = sum(paidPays.filter((p) => (p.cur || 'JPY') === cur), (p) => Number(p.amount) || 0);
    remainingCur = Math.max(0, Math.round((Number(it.booked) - paidInCur) * 100) / 100);
    let remainingJPY = 0;
    if (cur === 'JPY') remainingJPY = int(remainingCur);
    else if (rates[cur] > 0) remainingJPY = toJPY(remainingCur, rates[cur]);
    else rateMissing = true;
    cost = paid + remainingJPY;
  } else {
    cost = Math.max(budget, paid);
  }
  return {
    id: it.id, cost, paid, unpaid: cost - paid, planned, budget,
    unscheduled: Math.max(0, cost - paid - planned),
    overPlanned: planned > cost - paid,
    over: budget > 0 ? cost - budget : 0,
    remainingCur, rateMissing,
  };
}

// ---- 口座 ----
export function accountBalances(db) {
  const bal = new Map(db.accounts.map((a) => [a.id, int(a.opening) + sum(a.adj || [], (x) => int(x.amount))]));
  const add = (id, v) => { if (bal.has(id)) bal.set(id, bal.get(id) + v); };
  for (const i of db.incomes) if (i.status === 'received') add(i.accountId, int(i.actAmount));
  for (const g of db.guests) if (g.received) add(g.accountId, int(g.actual));
  for (const t of db.transfers) { add(t.from, -int(t.amount)); add(t.to, int(t.amount)); }
  for (const p of db.payments) if (p.status === 'paid' && p.accountId && p.accountId !== 'none') add(p.accountId, -paymentJPY(p, db.rates).jpy);
  return bal;
}

// ---- ご祝儀 ----
export function guestGift(g) {
  if (g.received) return int(g.actual);
  if (g.rsvp === 'no') return 0;
  return int(g.expected);
}
export function giftSummary(guests) {
  const live = guests.filter((g) => g.rsvp !== 'no');
  const expectedTotal = sum(live, (g) => int(g.expected));
  const received = sum(guests.filter((g) => g.received), (g) => int(g.actual));
  const outstanding = sum(live.filter((g) => !g.received), (g) => int(g.expected));
  const forecast = sum(guests, guestGift);
  const by = (key) => {
    const out = {};
    for (const g of guests) {
      const k = g[key] || 'other';
      out[k] = out[k] || { expected: 0, received: 0, forecast: 0, people: 0, records: 0 };
      if (g.rsvp !== 'no') out[k].expected += int(g.expected);
      if (g.received) out[k].received += int(g.actual);
      out[k].forecast += guestGift(g);
      out[k].people += g.rsvp === 'no' ? 0 : Math.max(1, int(g.count) || 1);
      out[k].records += 1;
    }
    return out;
  };
  const attending = guests.filter((g) => g.rsvp === 'yes');
  return {
    expectedTotal, received, outstanding, forecast,
    receivedCount: guests.filter((g) => g.received).length,
    bySide: by('side'), byRel: by('rel'),
    people: sum(live, (g) => Math.max(1, int(g.count) || 1)),
    attendingPeople: sum(attending, (g) => Math.max(1, int(g.count) || 1)),
    invitedSent: guests.filter((g) => g.invite === 'sent').length,
    pendingRsvp: guests.filter((g) => g.rsvp === 'pending').length,
  };
}

// ---- 全体 ----
export function compute(db, today = todayISO()) {
  const rates = db.rates || {};
  const byItem = paymentsByItem(db);
  const tripEnded = !!(db.trip?.ret && today > db.trip.ret);
  const warnings = [];

  const wItems = db.weddingItems.map((it) => ({ it, c: weddingItemCalc(it, byItem.get(it.id) || [], rates) }));
  const tItems = db.tripItems.map((it) => ({ it, c: tripItemCalc(it, byItem.get(it.id) || [], rates, { ended: tripEnded }) }));

  const wedding = {
    budget: int(db.settings.weddingBudget),
    cost: sum(wItems, (x) => x.c.cost),
    paid: sum(wItems, (x) => x.c.paid),
    initial: sum(wItems, (x) => x.c.initial),
    latest: sum(wItems, (x) => x.c.latest),
  };
  wedding.unpaid = wedding.cost - wedding.paid;
  wedding.left = wedding.budget - wedding.cost;

  const tripLocal = tItems.filter((x) => x.it.phase === 'local');
  const tripBook = tItems.filter((x) => x.it.phase !== 'local');
  const trip = {
    budget: int(db.settings.tripBudget),
    cost: sum(tItems, (x) => x.c.cost),
    paid: sum(tItems, (x) => x.c.paid),
    bookingCost: sum(tripBook, (x) => x.c.cost),
    bookingPaid: sum(tripBook, (x) => x.c.paid),
    localBudget: sum(tripLocal, (x) => x.c.budget),
    localSpent: sum(tripLocal, (x) => x.c.paid),
    itemBudgets: sum(tItems, (x) => x.c.budget),
    ended: tripEnded,
  };
  trip.unpaid = trip.cost - trip.paid;
  trip.left = trip.budget - trip.cost;

  const totalBudget = wedding.budget + trip.budget;
  const totalCost = wedding.cost + trip.cost;
  const totalPaid = wedding.paid + trip.paid;
  const totalUnpaid = totalCost - totalPaid;

  // 資金
  const bal = accountBalances(db);
  const accounts = db.accounts.map((a) => ({ a, balance: bal.get(a.id) || 0 }));
  const cash = sum(accounts.filter((x) => x.a.kind !== 'invest'), (x) => x.balance);
  const invest = sum(accounts.filter((x) => x.a.kind === 'invest'), (x) => x.balance);
  const plannedIncomes = db.incomes.filter((i) => i.status !== 'received');
  const firmIncome = sum(plannedIncomes.filter((i) => i.certainty === 'firm'), (i) => int(i.expAmount));
  const tentativeIncome = sum(plannedIncomes.filter((i) => i.certainty !== 'firm'), (i) => int(i.expAmount));
  const receivedIncome = sum(db.incomes.filter((i) => i.status === 'received'), (i) => int(i.actAmount));
  const support = sum(db.incomes.filter((i) => SUPPORT_TYPES.includes(i.type)), (i) => (i.status === 'received' ? int(i.actAmount) : int(i.expAmount)));
  const supportReceived = sum(db.incomes.filter((i) => SUPPORT_TYPES.includes(i.type) && i.status === 'received'), (i) => int(i.actAmount));

  const gifts = giftSummary(db.guests);

  const finalBurden = totalCost - gifts.forecast - support;
  const needAdditional = totalUnpaid - cash - firmIncome;
  const needWithForecast = totalUnpaid - cash - firmIncome - tentativeIncome - gifts.outstanding;
  const needWithInvest = needAdditional - invest;
  // 結婚式後に手元に残るお金（現金のみ。投資は含めない）
  // 今の貯蓄 + まだ入っていない入金予定（確定・見込み）+ まだ受け取っていないご祝儀 − 結婚式の未払い
  const plannedIncome = firmIncome + tentativeIncome;
  const afterWedding = cash + plannedIncome + gifts.outstanding - wedding.unpaid;
  const afterTrip = afterWedding - trip.unpaid;
  // 予備資金・式のあとの予定（取り分けておくお金）
  const extrasTotal = sum(db.extras || [], (x) => int(x.amount));
  const afterExtras = afterTrip - extrasTotal;

  // 支払いスケジュール（明示の予定 + 項目の未予定残り）
  const schedule = buildSchedule(db, wItems, tItems, rates, today);
  const cashflow = simulateCashflow(db, schedule, cash, today);

  // 負担割合（支払い済み）
  const accOwner = new Map(db.accounts.map((a) => [a.id, a.owner]));
  const burdenBy = { groom: 0, bride: 0, shared: 0, parents: 0 };
  for (const p of db.payments) {
    if (p.status !== 'paid') continue;
    const owner = (p.accountId && p.accountId !== 'none' && accOwner.get(p.accountId)) || p.payer || 'shared';
    burdenBy[owner] = (burdenBy[owner] || 0) + paymentJPY(p, rates).jpy;
  }

  // 予算超過・増額
  const increases = wItems.filter((x) => x.c.diff > 0).sort((a, b) => b.c.diff - a.c.diff);
  const unplanned = wItems.filter((x) => x.it.unplanned);
  const tripOver = tItems.filter((x) => x.c.over > 0).sort((a, b) => b.c.over - a.c.over);
  for (const x of [...wItems, ...tItems]) {
    if (x.c.overPlanned) warnings.push({ kind: 'overPlanned', id: x.it.id, text: `${x.it.name}：支払い予定の合計が未払い額を超えています` });
    if (x.c.overpaid) warnings.push({ kind: 'overpaid', id: x.it.id, text: `${x.it.name}：支払い済みが見積もりを超えています。最終金額を更新してください` });
    if (x.c.rateMissing) warnings.push({ kind: 'rate', id: x.it.id, text: `${x.it.name}：${x.it.cur} の為替レートが未登録です` });
  }
  for (const p of db.payments) if (!paymentJPY(p, rates).ok) warnings.push({ kind: 'rate', id: p.id, text: `${p.title || '支払い'}：${p.cur} の為替レートが未登録です` });
  for (const x of accounts) if (x.balance < 0) warnings.push({ kind: 'negative', id: x.a.id, text: `${x.a.name}の残高がマイナスです` });

  // 日別予算
  const days = (db.days || []).slice().sort((a, b) => (a.date < b.date ? -1 : 1)).map((d) => {
    const spent = sum(db.payments.filter((p) => p.local && p.status === 'paid' && p.paidOn === d.date), (p) => paymentJPY(p, rates).jpy);
    return { d, spent, budget: int(d.budget), over: int(d.budget) > 0 && spent > int(d.budget) };
  });

  return {
    today, wedding, trip, wItems, tItems,
    totalBudget, totalCost, totalPaid, totalUnpaid,
    budgetLeft: totalBudget - totalCost,
    unpaidVsBudget: totalBudget - totalPaid,
    accounts, cash, invest, firmIncome, tentativeIncome, receivedIncome, support, supportReceived,
    gifts, finalBurden, needAdditional, needWithForecast, needWithInvest, plannedIncome, afterWedding, afterTrip, extrasTotal, afterExtras,
    recoveryRate: wedding.cost > 0 ? gifts.forecast / wedding.cost : null,
    schedule, cashflow, burdenBy, increases, unplanned, tripOver, days, warnings,
  };
}

export function buildSchedule(db, wItems, tItems, rates, today) {
  const rows = [];
  const itemMap = new Map([...wItems, ...tItems].map((x) => [x.it.id, x]));
  for (const p of db.payments) {
    const x = itemMap.get(p.itemId);
    const { jpy } = paymentJPY(p, rates);
    const date = p.status === 'paid' ? p.paidOn : p.due;
    rows.push({
      kind: 'payment', id: p.id, itemId: p.itemId, scope: p.scope, title: p.title || x?.it.name || '支払い', payee: x?.it.vendor || '',
      itemName: x?.it.name || '', date: date || '', jpy, cur: p.cur || 'JPY', amount: p.amount, status: p.status === 'paid' ? 'paid' : (date && date < today ? 'overdue' : 'planned'),
      method: p.method || x?.it.method || '', local: !!p.local,
    });
  }
  for (const x of [...wItems, ...tItems]) {
    if (x.c.unscheduled <= 0) continue;
    if (x.it.phase === 'local') continue; // 現地支出は旅行中に都度記録
    const date = x.it.due || '';
    rows.push({
      kind: 'remainder', id: 'rem-' + x.it.id, itemId: x.it.id, scope: wItems.includes(x) ? 'wedding' : 'trip', title: x.it.name, payee: x.it.vendor || '', itemName: x.it.name,
      date, jpy: x.c.unscheduled, cur: 'JPY', amount: x.c.unscheduled, status: date && date < today ? 'overdue' : 'planned', method: x.it.method || '', undated: !date,
    });
  }
  rows.sort((a, b) => (a.date || '9999') < (b.date || '9999') ? -1 : (a.date || '9999') > (b.date || '9999') ? 1 : 0);
  return rows;
}

// 今日の現金から、確定入金と支払い予定を日付順に足し引きして、最初に足りなくなる日を探す
export function simulateCashflow(db, schedule, cash, today) {
  const wd = db.settings.weddingDate || today;
  const fallback = (r) => (r.scope === 'trip' ? (db.trip?.depart || wd) : wd);
  const events = [];
  for (const r of schedule) {
    if (r.status === 'paid') continue;
    const d = r.date && r.date >= today ? r.date : (r.date ? today : fallback(r));
    events.push({ date: d < today ? today : d, delta: -r.jpy, label: r.title, kind: 'out' });
  }
  const evIn = [];
  for (const i of db.incomes) {
    if (i.status === 'received') continue;
    const d = i.expDate && i.expDate >= today ? i.expDate : today;
    evIn.push({ date: d, delta: int(i.expAmount), label: i.name, kind: i.certainty === 'firm' ? 'firm' : 'tentative' });
  }
  const gifts = db.guests.filter((g) => !g.received && g.rsvp !== 'no');
  const giftAmount = sum(gifts, (g) => int(g.expected));
  const run = (includeTentative) => {
    const evs = [...events, ...evIn.filter((e) => e.kind === 'firm' || includeTentative)];
    if (includeTentative && giftAmount) evs.push({ date: wd < today ? today : wd, delta: giftAmount, label: 'ご祝儀（予想）', kind: 'gift' });
    // 同じ日は入金を先に
    evs.sort((a, b) => (a.date === b.date ? b.delta - a.delta : a.date < b.date ? -1 : 1));
    let b = cash; let min = cash; let minDate = today; let shortDate = null;
    const points = [{ date: today, balance: cash }];
    for (const e of evs) {
      b += e.delta;
      points.push({ date: e.date, balance: b, label: e.label, delta: e.delta });
      if (b < min) { min = b; minDate = e.date; }
      if (b < 0 && !shortDate) shortDate = e.date;
    }
    return { min, minDate, shortDate, end: b, points };
  };
  return { firm: run(false), forecast: run(true) };
}

// 総費用の推移（月末時点の見込み総額と、累計の支払い済み）
export function costTrend(db, c, today = todayISO()) {
  const dates = [];
  for (const it of [...db.weddingItems, ...db.tripItems]) for (const h of it.hist || []) if (h.d) dates.push(h.d);
  for (const p of db.payments) if (p.status === 'paid' && p.paidOn) dates.push(p.paidOn);
  if (!dates.length) dates.push(today);
  dates.sort();
  let start = dates[0].slice(0, 7);
  const end = today.slice(0, 7) > dates[dates.length - 1].slice(0, 7) ? today.slice(0, 7) : dates[dates.length - 1].slice(0, 7);
  const months = [];
  let [y, m] = start.split('-').map(Number);
  while (true) {
    const key = y + '-' + String(m).padStart(2, '0');
    months.push(key);
    if (key >= end || months.length > 36) break;
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  const lastDay = (key) => { const [yy, mm] = key.split('-').map(Number); return addDays(key + '-01', new Date(yy, mm, 0).getDate() - 1); };
  const valueAt = (it, d) => {
    const hs = (it.hist || []).filter((h) => h.d <= d).sort((a, b) => (a.d < b.d ? -1 : 1));
    return hs.length ? int(hs[hs.length - 1].v) : null;
  };
  const currentCost = new Map([...c.wItems, ...c.tItems].map((x) => [x.it.id, x.c.cost]));
  return months.map((key) => {
    const d = key === today.slice(0, 7) ? today : lastDay(key);
    let cost = 0;
    for (const it of [...db.weddingItems, ...db.tripItems]) {
      const v = valueAt(it, d);
      if (v != null) cost += v;
      else if (!(it.hist || []).length) cost += currentCost.get(it.id) || 0;
    }
    if (key === today.slice(0, 7)) cost = c.totalCost;
    const paid = sum(db.payments.filter((p) => p.status === 'paid' && p.paidOn && p.paidOn <= d), (p) => paymentJPY(p, db.rates).jpy);
    return { month: key, cost, paid };
  });
}

// 目標日までに毎月いくら貯めるか
export function savingPlan(c, targetDate, today = todayISO()) {
  const need = Math.max(0, c.needAdditional);
  const days = Math.max(0, daysBetween(today, targetDate));
  const months = days / 30.4375;
  return { need, days, perMonth: months >= 1 ? Math.ceil(need / months) : need };
}
