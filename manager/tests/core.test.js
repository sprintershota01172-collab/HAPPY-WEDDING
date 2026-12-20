// node --test manager/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount, toJPY, parseRate } from '../js/money.js';
import { compute } from '../js/calc.js';
import { Store, snapshot, mergeRecord } from '../js/store.js';
import { SyncEngine, MemoryServer } from '../js/sync.js';

const TODAY = '2026-12-16';
function memStorage() { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v), m }; }
function newStore(storage = memStorage(), deviceId = 'devA') { return new Store({ storage, deviceId }); }
const calc = (store) => compute(snapshot(store), TODAY);

test('金額入力: 全角・カンマ・円・万に対応し、不正値は拒否', () => {
  assert.equal(parseAmount('５００００'), 50000);
  assert.equal(parseAmount('50,000円'), 50000);
  assert.equal(parseAmount('¥50,000'), 50000);
  assert.equal(parseAmount('5万'), 50000);
  assert.equal(parseAmount('64万5000'), 645000);
  assert.equal(parseAmount('1.5万'), 15000);
  assert.equal(parseAmount('12.5'), 13); // 円は整数に四捨五入
  assert.equal(parseAmount('12.345', { decimals: 2 }), 12.35);
  assert.equal(parseAmount('-100'), null);
  assert.equal(parseAmount('abc'), null);
  assert.equal(parseAmount(''), null);
  assert.equal(parseRate('152.30'), 152.3);
  assert.equal(parseRate('0'), null);
});

test('初期データの計算（仮登録の値）', () => {
  const c = calc(newStore());
  assert.equal(c.wedding.budget, 4800000);
  assert.equal(c.trip.budget, 980000);
  assert.equal(c.totalBudget, 5780000);
  assert.equal(c.wedding.paid, 100000);
  assert.equal(c.trip.paid, 180000);
  assert.equal(c.totalPaid, 280000);
  assert.equal(c.totalUnpaid, 5780000 - 280000);
  assert.equal(c.cash, 620000 + 1000000); // 投資は現金に含めない
  assert.equal(c.invest, 800000);
  assert.equal(c.firmIncome, 1800000); // 親の援助（確定予定）
  assert.equal(c.tentativeIncome, 800000); // ボーナスは見込み
  assert.equal(c.support, 1800000);
  assert.equal(c.finalBurden, 5780000 - 0 - 1800000);
  assert.equal(c.needAdditional, 5500000 - 1620000 - 1800000);
});

test('テスト1: 結婚式の費用を追加すると総額が増える', () => {
  const s = newStore();
  const before = calc(s);
  s.put('weddingItems', { id: 'w1', cat: '装花', name: '会場装花', initial: 250000, latest: 280000, final: null, hist: [] });
  const after = calc(s);
  assert.equal(after.wedding.cost - before.wedding.cost, 280000); // 最新見積もりが優先
  assert.equal(after.totalCost - before.totalCost, 280000);
  assert.equal(after.wedding.left, 4800000 - (4800000 + 280000));
  assert.equal(after.increases[0].it.id, 'w1');
  assert.equal(after.increases[0].c.diff, 30000);
  s.patch('weddingItems', 'w1', { final: 300000 });
  assert.equal(calc(s).wedding.cost - before.wedding.cost, 300000); // 確定金額が最優先
});

test('テスト2: 支払い済み金額の変更で残額が正しく変わる', () => {
  const s = newStore();
  s.put('weddingItems', { id: 'w1', cat: '写真・映像', name: '写真', initial: 300000, hist: [] });
  s.put('payments', { id: 'p1', scope: 'wedding', itemId: 'w1', amount: 100000, cur: 'JPY', status: 'paid', paidOn: '2026-12-10', accountId: 'seed-a-bride' });
  let x = calc(s).wItems.find((v) => v.it.id === 'w1').c;
  assert.deepEqual([x.cost, x.paid, x.unpaid], [300000, 100000, 200000]);
  s.patch('payments', 'p1', { amount: 150000 });
  x = calc(s).wItems.find((v) => v.it.id === 'w1').c;
  assert.deepEqual([x.cost, x.paid, x.unpaid], [300000, 150000, 150000]);
  // 予定の支払いは支払い済みに含めない
  s.put('payments', { id: 'p2', scope: 'wedding', itemId: 'w1', amount: 50000, cur: 'JPY', status: 'planned', due: '2027-01-10' });
  x = calc(s).wItems.find((v) => v.it.id === 'w1').c;
  assert.deepEqual([x.paid, x.unpaid, x.planned, x.unscheduled], [150000, 150000, 50000, 100000]);
  // 見積もりを超えて払ったら、見込み額は支払い額に合わせ、未払いはマイナスにならない
  s.patch('payments', 'p1', { amount: 350000 });
  x = calc(s).wItems.find((v) => v.it.id === 'w1').c;
  assert.equal(x.cost, 350000); assert.equal(x.unpaid, 0); assert.equal(x.overpaid, true);
});

test('テスト3: ご祝儀を追加すると自己負担額が減る（予想→実額で更新）', () => {
  const s = newStore();
  const base = calc(s).finalBurden;
  s.put('guests', { id: 'g1', name: '佐藤 健', side: 'groom', rel: 'friend', count: 1, rsvp: 'yes', expected: 30000, actual: null, received: false });
  s.put('guests', { id: 'g2', name: '田中家', side: 'bride', rel: 'family', count: 3, rsvp: 'yes', expected: 100000, actual: null, received: false });
  s.put('guests', { id: 'g3', name: '欠席の友人', side: 'bride', rel: 'friend', count: 1, rsvp: 'no', expected: 30000 });
  let c = calc(s);
  assert.equal(c.gifts.forecast, 130000); // 欠席は0
  assert.equal(c.finalBurden, base - 130000);
  s.patch('guests', 'g1', { received: true, actual: 50000, accountId: 'seed-a-hand' });
  c = calc(s);
  assert.equal(c.gifts.received, 50000);
  assert.equal(c.gifts.outstanding, 100000);
  assert.equal(c.gifts.forecast, 150000);
  assert.equal(c.finalBurden, base - 150000);
  assert.equal(c.gifts.bySide.groom.received, 50000);
  assert.equal(c.gifts.bySide.bride.forecast, 100000);
  assert.equal(c.gifts.byRel.family.expected, 100000);
  // 受け取ったご祝儀は預け先の口座残高に1回だけ入る
  assert.equal(c.accounts.find((a) => a.a.id === 'seed-a-hand').balance, 50000);
  assert.equal(c.cash, 1620000 + 50000);
});

test('結婚式後に手元に残るお金: 受け取りや支払いで二重に増減しない', () => {
  const s = newStore();
  let c = calc(s);
  const expect = (c) => c.cash + c.firmIncome + c.tentativeIncome + c.gifts.outstanding - c.wedding.unpaid;
  assert.equal(c.afterWedding, expect(c));
  assert.equal(c.afterTrip, c.afterWedding - c.trip.unpaid);
  s.put('guests', { id: 'g1', name: '友人（新郎側）', side: 'groom', rel: 'friend', count: 5, rsvp: 'pending', expected: 150000, received: false });
  const before = calc(s).afterWedding;
  assert.equal(before, c.afterWedding + 150000);
  // 予想どおり受け取っても残るお金は同じ（未受取 → 口座へ移るだけ）
  s.patch('guests', 'g1', { received: true, actual: 150000, accountId: 'seed-a-hand' });
  assert.equal(calc(s).afterWedding, before);
  // 結婚式の費用を貯蓄から払っても同じ（未払い → 口座から出るだけ）
  const it = calc(s).wItems.find((x) => x.c.unpaid >= 100000);
  s.put('payments', { id: 'p-left', itemId: it.it.id, scope: 'wedding', amount: 100000, cur: 'JPY', status: 'paid', paidOn: '2026-06-01', accountId: 'seed-a-hand' });
  assert.equal(calc(s).afterWedding, before);
  // 費用が増えると、その分だけ減る
  s.put('weddingItems', { id: 'w-left', cat: 'other', name: '追加', initial: 40000 });
  assert.equal(calc(s).afterWedding, before - 40000);
});

test('予備資金・式のあと: 手元に残るお金から取り分けて表示し、全部消すと消える', () => {
  const s = newStore();
  const c0 = calc(s);
  assert.equal(c0.extrasTotal, 0);
  assert.equal(c0.afterExtras, c0.afterTrip);
  s.put('extras', { id: 'x1', name: '予備資金', amount: 300000 });
  s.put('extras', { id: 'x2', name: '内祝い（お返し）', amount: 120000 });
  const c = calc(s);
  assert.equal(c.extrasTotal, 420000);
  assert.equal(c.afterWedding, c0.afterWedding); // 式後の残りそのものは変えない
  assert.equal(c.afterExtras, c0.afterTrip - 420000);
  assert.equal(c.totalCost, c0.totalCost);         // 結婚式・旅行の費用には入れない
});

test('テスト4: 外貨の支出を円換算（未払いは現在レート、支払い済みは確定円額）', () => {
  assert.equal(toJPY(123.45, 152.3), 18801); // 18801.435 → 18801
  assert.equal(toJPY(0.1, 150.5), 15); // 15.05 → 15
  assert.equal(toJPY(10.01, 149.95), 1501); // 1500.9995 → 1501（浮動小数の誤差なし）
  assert.equal(toJPY(1.15, 100), 115);
  const s = newStore();
  s.put('rates', { id: 'USD', rate: 150 });
  s.put('tripItems', { id: 't1', cat: 'ホテル', name: 'ホテル', phase: 'booking', budget: 400000, booked: 2500, cur: 'USD', hist: [] });
  let x = calc(s).tItems.find((v) => v.it.id === 't1').c;
  assert.equal(x.cost, 375000);
  s.put('payments', { id: 'p1', scope: 'trip', itemId: 't1', amount: 1000, cur: 'USD', jpy: 151230, status: 'paid', paidOn: '2026-12-15', accountId: 'seed-a-groom' });
  s.patch('rates', 'USD', { rate: 155 });
  x = calc(s).tItems.find((v) => v.it.id === 't1').c;
  assert.equal(x.paid, 151230); // 支払い済みはレート変更の影響を受けない
  assert.equal(x.cost, 151230 + 232500); // 残り1500ドル × 155
  // 現地支出（日別）
  s.put('tripItems', { id: 't2', cat: '食事', name: '食事', phase: 'local', budget: 60000, cur: 'USD', hist: [] });
  s.put('payments', { id: 'p2', scope: 'trip', itemId: 't2', amount: 85.5, cur: 'USD', jpy: toJPY(85.5, 155), status: 'paid', paidOn: '2027-02-22', local: true, accountId: 'seed-a-hand' });
  const c = calc(s);
  assert.equal(c.trip.localSpent, 13253); // 85.5 × 155 = 13252.5 → 13253
  assert.equal(c.tItems.find((v) => v.it.id === 't2').c.cost, 60000); // 旅行中は予算と実績の大きい方
  assert.equal(c.days.find((d) => d.d.date === '2027-02-22').spent, 13253);
});

test('テスト5: 貯蓄から支払うと口座残高と未払いが両方正しく変わる（二重計上なし）', () => {
  const s = newStore();
  s.put('weddingItems', { id: 'w1', cat: 'ウェディングドレス', name: 'ドレス', initial: 400000, hist: [] });
  const before = calc(s);
  s.put('payments', { id: 'p1', scope: 'wedding', itemId: 'w1', amount: 200000, cur: 'JPY', status: 'paid', paidOn: '2026-12-16', accountId: 'seed-a-bride' });
  const after = calc(s);
  assert.equal(after.accounts.find((a) => a.a.id === 'seed-a-bride').balance, 800000);
  assert.equal(after.cash, before.cash - 200000);
  assert.equal(after.totalUnpaid, before.totalUnpaid - 200000);
  assert.equal(after.totalCost, before.totalCost); // 総費用は変わらない
  assert.equal(after.needAdditional, before.needAdditional); // 現金も未払いも同額減る
  // 資金移動・換金は合計を変えない
  s.put('transfers', { id: 'tr1', from: 'seed-a-groom-inv', to: 'seed-a-groom', amount: 300000, date: '2026-12-16' });
  const moved = calc(s);
  assert.equal(moved.cash, after.cash + 300000);
  assert.equal(moved.invest, after.invest - 300000);
  assert.equal(moved.cash + moved.invest, after.cash + after.invest);
  // 入金予定 → 入金済み：予定から外れて残高に1回だけ入る
  s.patch('incomes', 'seed-i-bonus', { status: 'received', actAmount: 750000, actDate: '2026-12-25', accountId: 'seed-a-groom' });
  const got = calc(s);
  assert.equal(got.tentativeIncome, 0);
  assert.equal(got.cash, moved.cash + 750000);
  // 口座から差し引かない支払い（登録前に支払い済み）は残高を変えない
  s.put('payments', { id: 'p2', scope: 'wedding', itemId: 'w1', amount: 10000, cur: 'JPY', status: 'paid', paidOn: '2026-12-01', accountId: 'none' });
  assert.equal(calc(s).cash, got.cash);
});

test('テスト6: 保存後に読み込み直してもデータと計算結果が同じ', () => {
  const storage = memStorage();
  const a = newStore(storage);
  a.put('weddingItems', { id: 'w1', cat: '装花', name: '装花', initial: 200000, hist: [] });
  a.put('guests', { id: 'g1', name: '山本', side: 'bride', rel: 'work', rsvp: 'yes', expected: 30000 });
  a.remove('weddingItems', 'seed-w-total');
  const c1 = calc(a);
  const b = newStore(storage); // 再起動
  const c2 = calc(b);
  assert.equal(b.fresh, false);
  assert.equal(c2.totalCost, c1.totalCost);
  assert.equal(c2.finalBurden, c1.finalBurden);
  assert.equal(b.get('weddingItems', 'seed-w-total'), null);
  assert.equal(b.list('guests').length, 1);
});

test('統合: 別々の欄を同時に直すと両方残り、同じ欄は後の変更が勝つ', () => {
  const base = { id: 'x', a: 1, b: 1, _t: { a: '1', b: '1' } };
  const m = mergeRecord({ ...base, a: 2, _t: { a: '3', b: '1' } }, { ...base, b: 5, _t: { a: '1', b: '4' } });
  assert.equal(m.a, 2); assert.equal(m.b, 5);
  const m2 = mergeRecord({ ...base, a: 2, _t: { a: '3', b: '1' } }, { ...base, a: 9, _t: { a: '5', b: '1' } });
  assert.equal(m2.a, 9);
});

const tick = () => new Promise((r) => setTimeout(r, 5));
async function settle() { for (let i = 0; i < 20; i++) await tick(); }

test('テスト7: 夫婦2人の端末で同期（同時編集・オフライン・削除）', async () => {
  const server = new MemoryServer();
  const A = newStore(memStorage(), 'groomPhone');
  const B = newStore(memStorage(), 'bridePhone');
  // 新郎が先に入力してから共有を始める
  A.put('weddingItems', { id: 'w1', cat: '装花', name: '装花', initial: 200000, hist: [] });
  let online = true;
  const ea = new SyncEngine(A, server.backend(), { isOnline: () => online }).start();
  const eb = new SyncEngine(B, server.backend()).start();
  await settle();
  assert.equal(B.get('weddingItems', 'w1').initial, 200000);
  assert.equal(calc(A).totalCost, calc(B).totalCost);

  // 同時編集: 新郎は最新見積もり、新婦は支払い先を同じ項目で編集
  A.patch('weddingItems', 'w1', { latest: 230000 });
  B.patch('weddingItems', 'w1', { vendor: 'フローラ花店' });
  await settle();
  for (const S of [A, B]) {
    assert.equal(S.get('weddingItems', 'w1').latest, 230000);
    assert.equal(S.get('weddingItems', 'w1').vendor, 'フローラ花店');
  }

  // 新郎がオフラインで支払いを記録 → 復帰後に新婦へ届く
  online = false; server.down = true;
  A.put('payments', { id: 'p1', scope: 'wedding', itemId: 'w1', amount: 50000, cur: 'JPY', status: 'paid', paidOn: '2026-12-16', accountId: 'seed-a-groom' });
  await settle();
  assert.equal(B.get('payments', 'p1'), null);
  assert.ok(A.takeDirty().includes('payments/p1'));
  online = true; server.down = false;
  await ea.flush();
  await settle();
  assert.equal(B.get('payments', 'p1').amount, 50000);
  assert.equal(calc(B).cash, calc(A).cash);

  // 新婦がご祝儀を追加して削除 → 新郎側でも消える
  B.put('guests', { id: 'g1', name: '佐藤', side: 'bride', rsvp: 'yes', expected: 30000 });
  await settle();
  assert.equal(A.list('guests').length, 1);
  B.remove('guests', 'g1');
  await settle();
  assert.equal(A.list('guests').length, 0);
  assert.deepEqual(A.takeDirty(), []);
  assert.deepEqual(B.takeDirty(), []);
  const pick = (c) => [c.totalBudget, c.totalCost, c.totalPaid, c.totalUnpaid, c.cash, c.invest, c.finalBurden, c.needAdditional, c.gifts.forecast];
  assert.deepEqual(pick(calc(A)), pick(calc(B)));
  for (const col of ['weddingItems', 'payments', 'guests', 'accounts', 'incomes']) {
    const norm = (S) => JSON.stringify(S.list(col).map((r) => Object.fromEntries(Object.entries(r).sort())).sort((x, y) => (x.id < y.id ? -1 : 1)));
    assert.equal(norm(A), norm(B), col);
  }
  ea.stop(); eb.stop();
});

// 見積書ファイルの取り込み（架空のデータ）
import { applyEstimate, checkEstimate } from '../js/estimate.js';
test('見積書の取り込み: 仮の総額を置き換え、申込金を移し、2回目は重複しない', () => {
  const s = newStore(memStorage(), 'dev-est');
  const est = { app: 'wedding-honeymoon-manager', kind: 'estimate', estimateId: 'T1', issued: '2026-10-01', vendor: '式場', total: 1100000,
    items: [{ key: '01', cat: '挙式費用', name: '挙式', amount: 300000 }, { key: '02', cat: '料理・飲み物', name: '料理', amount: 700000 }, { key: '03', cat: 'その他', name: '消費税', amount: 100000 }],
    deposits: [{ date: '2026-01-10', amount: 100000, title: '申込金', itemKey: '01' }] };
  let n = 1; const nid = () => 'np' + n++;
  applyEstimate(s, est, nid);
  const c = compute(snapshot(s), '2026-12-16');
  assert.equal(c.wedding.cost, 1100000);
  assert.equal(c.wedding.paid, 100000);
  assert.equal(s.get('weddingItems', 'seed-w-total'), null);
  assert.equal(s.list('payments').filter((p) => p.scope === 'wedding').length, 1);
  applyEstimate(s, est, nid);
  const c2 = compute(snapshot(s), '2026-12-16');
  assert.equal(c2.wedding.cost, 1100000);
  assert.equal(s.list('weddingItems').length, 3);
  // 合計が合わないファイルは拒否
  assert.throws(() => checkEstimate({ ...est, total: 1 }));
});

// 明細（単価×数量）とサービス料・消費税の自動計算（架空のデータ）
import { parseSigned, parseQty } from '../js/lines.js';
test('見積もりの明細: 単価×数量の合計、値引き、サービス料と消費税の自動計算', () => {
  assert.equal(parseSigned('▲5,000'), -5000);
  assert.equal(parseSigned('-1万'), -10000);
  assert.equal(parseQty('５０'), 50);
  assert.equal(parseQty('1.5'), null);
  const s = newStore(memStorage(), 'dev-lines');
  const est = { app: 'wedding-honeymoon-manager', kind: 'estimate', estimateId: 'T2', issued: '2026-10-01', vendor: '式場', total: 145000 + 10000 + 15500,
    items: [
      { key: '01', cat: '料理・飲み物', name: '料理', amount: 130000, lines: [{ n: 'コース', u: 2500, q: 50, svc: true }, { n: '乾杯酒', u: 500, q: 50, svc: true }, { n: '値引き', u: -20000, q: 1 }] },
      { key: '02', cat: '挙式費用', name: '挙式', amount: 15000, lines: [{ n: '挙式料', u: 15000, q: 1 }] },
      { key: '03', cat: 'その他', name: 'サービス料', amount: 15000, auto: { type: 'service', rate: 10 } },
      { key: '04', cat: 'その他', name: '消費税', amount: 16000, auto: { type: 'tax', rate: 10 } },
    ], deposits: [{ date: '2026-01-10', amount: 100000, title: '申込金', itemKey: '01' }] };
  // サービス料 = (125,000+25,000)×10% = 15,000、消費税 = (130,000+15,000+15,000)×10% = 16,000
  est.total = 130000 + 15000 + 15000 + 16000;
  assert.deepEqual(checkEstimate(est), { sum: 176000, count: 4 });
  applyEstimate(s, est, () => 'nl1');
  assert.equal(s.get('weddingItems', 'seed-w-total'), null);
  assert.equal(calc(s).wedding.cost, 176000);
  // 人数を50→52に変更すると、サービス料と消費税も追従する（1円未満切り捨て）
  const it = s.get('weddingItems', 'est-T2-01');
  s.transact((t) => t.patch('weddingItems', it.id, { lines: it.lines.map((l) => (l.n === 'コース' ? { ...l, q: 52 } : l)) }));
  // 料理 135,000、サービス料 15,500、消費税 (135,000+15,000+15,500)×10% = 16,550
  assert.equal(calc(s).wedding.cost, 135000 + 15000 + 15500 + 16550);
  // 自動計算の金額は保存されない（いつも明細から計算し直す）
  assert.equal(s.get('weddingItems', 'est-T2-03')._auto, undefined);
  // 明細とファイルの金額が合わない見積書は拒否
  assert.throws(() => checkEstimate({ ...est, items: est.items.map((x) => (x.key === '01' ? { ...x, amount: 1 } : x)) }));
});

// 明細を変えたときの費用項目（架空のデータ）
import { linesPatch } from '../js/lines.js';
test('明細を変えると、当初見積もりは残り、明細の合計が最新見積もりになる', () => {
  const cur = { initial: 100000, latest: null, hist: [{ d: '2026-10-01', v: 100000 }] };
  const p = linesPatch(cur, [{ n: 'コース', u: 10000, q: 11 }], '2026-12-17');
  assert.equal(p.initial, 100000);
  assert.equal(p.latest, 110000);
  assert.deepEqual(p.hist.at(-1), { d: '2026-12-17', v: 110000 });
  assert.equal(linesPatch(cur, [{ n: 'コース', u: 10000, q: 10 }], '2026-12-17').latest, null);
});

test('変更履歴: 変更しただけでは残らず、「変更完了」で日時・変更内容・金額の内訳が1件残る', async () => {
  const { installPriceLog, lineDiff, priceLogHTML, pendingEntry, commitPriceLog } = await import('../js/pricelog.js');
  const { linesPatch } = await import('../js/lines.js');
  const st = memStorage();
  const s = newStore(st);
  installPriceLog(s);
  s.transact((t) => {
    t.put('weddingItems', { id: 'food', est: 'E', cat: '料理・飲物', name: '料理', initial: 900000, latest: null, final: null, lines: [{ n: 'コース', u: 15000, q: 60, svc: true }] });
    t.put('weddingItems', { id: 'svc', est: 'E', cat: 'その他', name: 'サービス料', auto: { type: 'service', rate: 10 }, initial: 0, latest: null, final: null });
    t.put('weddingItems', { id: 'tax', est: 'E', cat: 'その他', name: '消費税', auto: { type: 'tax', rate: 10 }, initial: 0, latest: null, final: null });
  }, { label: '準備' });
  commitPriceLog(s);
  const n0 = s.list('priceLog').length;
  const edit = (lines) => { const cur = s.get('weddingItems', 'food'); s.transact((t) => t.patch('weddingItems', 'food', linesPatch(cur, lines, TODAY)), { label: '単価・数量' }); };
  edit([{ n: 'コース', u: 15000, q: 62, svc: true }]);
  edit([{ n: 'コース', u: 16000, q: 62, svc: true }]);
  assert.equal(s.list('priceLog').length, n0, '変更しただけでは履歴に残らない');
  // 元に戻すと「未記録の変更」もなくなる
  edit([{ n: 'コース', u: 15000, q: 60, svc: true }]);
  assert.equal(pendingEntry(s), null);
  edit([{ n: 'コース', u: 16000, q: 62, svc: true }]);
  // 支払いの記録など、見積もりが変わらない操作は関係しない
  s.transact((t) => t.put('payments', { id: 'p1', itemId: 'food', amount: 1000, date: TODAY, kind: 'wedding' }), { label: '支払い' });
  // 再読み込みしても未記録の変更は消えない
  const s2 = newStore(st); installPriceLog(s2);
  assert.ok(pendingEntry(s2));
  const e = commitPriceLog(s2);
  assert.equal(s2.list('priceLog').length, n0 + 1, '変更完了で1件');
  assert.equal(pendingEntry(s2), null);
  const it = e.items.find((i) => i.id === 'food');
  assert.equal(it.cb, 900000); assert.equal(it.ca, 992000);
  assert.deepEqual(e.svc, [90000, 99200]);
  assert.deepEqual(e.tax, [99000, 109120]);
  assert.equal(e.all[1] - e.all[0], 92000 + 9200 + 10120);
  const d = lineDiff(it.from, it.to);
  assert.equal(d.length, 1); assert.equal(d[0].from.q, 60); assert.equal(d[0].to.u, 16000);
  const html = priceLogHTML(s2.list('priceLog'), { itemId: 'food' });
  assert.match(html, /サービス料/); assert.match(html, /消費税/); assert.match(html, /992,000/);
  // 押しても変更がなければ何も残らない
  assert.equal(commitPriceLog(s2), null);
  assert.equal(s2.list('priceLog').length, n0 + 1);
  // 行の追加と削除
  assert.deepEqual(lineDiff([{ n: 'A', u: 1, q: 1 }], [{ n: 'A', u: 1, q: 1 }, { n: 'B', u: 2, q: 1 }]).map((x) => x.kind + x.n), ['addB']);
  assert.deepEqual(lineDiff([{ n: 'A', u: 1, q: 1 }, { n: 'B', u: 2, q: 1 }], [{ n: 'B', u: 2, q: 1 }]).map((x) => x.kind + x.n), ['delA']);
});

test('変更履歴: 自動で残っていた古い履歴だけを消し、「変更完了」で残したものは残す', async () => {
  const { purgeAutoLogs } = await import('../js/pricelog.js');
  const s = newStore();
  s.transact((t) => {
    t.put('priceLog', { id: 'a', at: '2026-12-17T05:00:00Z', src: '単価・数量', items: [], svc: [0, 0], tax: [0, 0], all: [0, 0] });
    t.put('priceLog', { id: 'b', at: '2026-12-17T05:01:00Z', src: '見積もりの取り込み', items: [], svc: [0, 0], tax: [0, 0], all: [0, 0] });
    t.put('priceLog', { id: 'c', at: '2026-12-17T06:00:00Z', src: '変更', items: [], svc: [0, 0], tax: [0, 0], all: [0, 0] });
  });
  assert.equal(purgeAutoLogs(s), 2);
  assert.deepEqual(s.list('priceLog').map((e) => e.id), ['c']);
  assert.equal(purgeAutoLogs(s), 0);
});

test('データを消す: 予算・貯金・入金予定・仮登録を選んで消し、使っていた口座の記録は「差し引かない」になる', async () => {
  globalThis.window = globalThis.window || {};
  const { clearData } = await import('../js/sheets.js');
  const s = newStore();
  s.put('weddingItems', { id: 'w1', cat: '料理・飲物', name: '料理', initial: 500000 });
  s.put('payments', { id: 'p1', scope: 'wedding', itemId: 'w1', amount: 100000, cur: 'JPY', status: 'paid', paidOn: '2026-12-10', accountId: 'seed-a-bride' });
  clearData(s, { budget: true, savings: true, incomes: true, seed: true });
  const c = calc(s);
  assert.equal(c.wedding.budget, 0); assert.equal(c.trip.budget, 0);
  assert.deepEqual(s.list('accounts').map((a) => a.id), ['seed-a-hand']);
  assert.equal(c.cash, 0); assert.equal(c.invest, 0);
  assert.equal(s.list('incomes').length, 0); assert.equal(c.firmIncome, 0);
  assert.equal(s.get('payments', 'p1').accountId, 'none');
  assert.equal(s.get('weddingItems', 'seed-w-total'), null); assert.equal(s.get('tripItems', 'seed-t-total'), null);
  assert.equal(s.get('payments', 'seed-p-t1'), null);
  assert.ok(s.get('weddingItems', 'w1'), '自分で入れた費用は残る');
  s.put('extras', { id: 'x1', name: '予備資金', amount: 300000 });
  clearData(s, { all: true });
  assert.equal(s.list('extras').length, 0);
  assert.equal(s.list('weddingItems').length, 0); assert.equal(s.list('payments').length, 0); assert.deepEqual(s.list('accounts').map((a) => [a.id, a.opening]), [['seed-a-hand', 0]]);
  assert.equal(s.get('settings', 'main').weddingDate, '2027-02-20', '基本設定は残る');
});
