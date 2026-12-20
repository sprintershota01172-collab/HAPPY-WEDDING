// ブラウザでの通し試験（テスト1〜7）。Firebase SDK は偽物に差し替え、2つのブラウザ間をこのプロセスで中継する。
// 実行: リポジトリ直下で python3 -m http.server 8765 を起動し、node manager/tests/e2e.cjs
const { chromium } = require('playwright');
const URL = process.env.HWM_URL || 'http://localhost:8765/manager/';
const docs = new Map(); const pages = []; let failures = 0;
const ok = (cond, msg) => { console.log((cond ? '  PASS ' : '  FAIL ') + msg); if (!cond) failures++; };
const FAKE = {
  'firebase-app.js': `export const getApps = () => []; export const initializeApp = (c, n) => ({ name: n });`,
  'firebase-auth.js': `export const getAuth = () => ({}); export const signInAnonymously = async () => ({ user: { uid: 'u' } });`,
  'firebase-firestore.js': `
    export const getFirestore = () => ({ __db: true });
    export const collection = (db, ...p) => ({ path: p.join('/') });
    export const doc = (base, ...p) => base.__db ? { path: p.join('/') } : { path: base.path + '/' + p.join('/') };
    const snapOf = (path, d) => ({ id: path.split('/').pop(), exists: () => d != null, data: () => d, metadata: { hasPendingWrites: false } });
    window.__fsL = window.__fsL || [];
    window.__fsPush = (path, d) => { for (const l of window.__fsL) if (path.startsWith(l.prefix + '/') && path.split('/').length === l.depth) l.cb({ docChanges: () => [{ type: 'modified', doc: snapOf(path, d) }] }); };
    export function onSnapshot(col, cb, err) {
      const l = { prefix: col.path, depth: col.path.split('/').length + 1, cb };
      window.__fsList(col.path).then((all) => { cb({ docChanges: () => all.map(([p, d]) => ({ type: 'added', doc: snapOf(p, d) })) }); window.__fsL.push(l); }, err);
      return () => { window.__fsL = window.__fsL.filter((x) => x !== l); };
    }
    const offline = () => { if (!navigator.onLine) { const e = new Error('offline'); e.code = 'unavailable'; throw e; } };
    export async function runTransaction(db, fn) {
      offline(); const sets = [];
      await fn({ get: async (ref) => snapOf(ref.path, await window.__fsGet(ref.path)), set: (ref, d) => sets.push([ref.path, d]) });
      for (const [p, d] of sets) await window.__fsSet(p, d);
    }
    export async function setDoc(ref, d) { offline(); await window.__fsSet(ref.path, d); }
    export async function getDoc(ref) { return snapOf(ref.path, await window.__fsGet(ref.path)); }`,
};
async function newDevice(browser, name) {
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, hasTouch: true });
  await ctx.route('https://www.gstatic.com/firebasejs/**', (r) => r.fulfill({ contentType: 'text/javascript', body: FAKE[r.request().url().split('/').pop()] || '' }));
  const page = await ctx.newPage(); page.errs = [];
  page.on('pageerror', (e) => page.errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') page.errs.push(m.text()); });
  await page.exposeFunction('__fsList', (prefix) => [...docs.entries()].filter(([p]) => p.startsWith(prefix + '/') && p.split('/').length === prefix.split('/').length + 1));
  await page.exposeFunction('__fsGet', (p) => docs.get(p) ?? null);
  await page.exposeFunction('__fsSet', async (p, d) => { docs.set(p, d); for (const o of pages) if (o !== page) o.evaluate(([p, d]) => window.__fsPush && window.__fsPush(p, d), [p, d]).catch(() => {}); });
  page.ctx = ctx; page.name = name; pages.push(page);
  await page.goto(URL); await page.waitForTimeout(1200);
  return page;
}
const C = (page) => page.evaluate(() => { const { c } = window.__hwm.ctx(); return { totalCost: c.totalCost, totalPaid: c.totalPaid, totalUnpaid: c.totalUnpaid, finalBurden: c.finalBurden, cash: c.cash, wcost: c.wedding.cost, tcost: c.trip.cost, tpaid: c.trip.paid, need: c.needAdditional, giftsF: c.gifts.forecast, acc: Object.fromEntries(c.accounts.map((x) => [x.a.id, x.balance])) }; });
const fill = async (page, k, v) => { const el = page.locator(`#sheet-body [data-k="${k}"]`).first(); await el.fill(String(v)); };
const save = async (page) => { await page.click('#sheet-save'); await page.waitForTimeout(450); };
const close = async (page) => { await page.click('#sheet-cancel'); await page.waitForTimeout(400); };
const tab = async (page, t) => { await page.click(`.tabs [data-tab=${t}]`); await page.waitForTimeout(300); };
const heroText = (page) => page.evaluate(() => document.querySelector('.hero')?.textContent.replace(/\s+/g, ' ') || '');

(async () => {
  const browser = await chromium.launch();
  const A = await newDevice(browser, 'A');
  const c0 = await C(A);
  console.log('初期', JSON.stringify(c0));

  console.log('テスト1 結婚式費用を追加すると合計が変わる');
  await tab(A, 'wedding'); await A.locator('#main [data-act=quick-item][data-dest=wedding]').last().click(); await A.waitForTimeout(400);
  await fill(A, 'name', '会場装花（メイン・ゲスト卓）'); await fill(A, 'amount', '35万'); await save(A);
  const c1 = await C(A);
  ok(c1.wcost === c0.wcost + 350000, `結婚式費用 ${c0.wcost} → ${c1.wcost}（+350,000）`);
  ok(c1.totalCost === c0.totalCost + 350000 && c1.finalBurden === c0.finalBurden + 350000, `総費用と最終自己負担も+350,000（${c1.finalBurden}）`);
  ok((await A.locator('.wt-name', { hasText: '会場装花' }).count()) === 1, '一覧に項目が表示される');

  console.log('テスト2・5 支払いを記録・金額変更 → 未払いと貯蓄残高');
  await A.locator('[data-act=edit-witem]', { hasText: '会場装花' }).click(); await A.waitForTimeout(400);
  await A.click('#sheet-body [data-act=item-pay][data-mode=paid]'); await A.waitForTimeout(400);
  await fill(A, 'amount', '120,000'); await A.selectOption('#sheet-body select[data-k="accountId"]', 'seed-a-groom'); await save(A);
  let c2 = await C(A);
  ok(c2.totalPaid === c1.totalPaid + 120000 && c2.totalUnpaid === c1.totalUnpaid - 120000, `支払い済み+120,000／未払い ${c1.totalUnpaid} → ${c2.totalUnpaid}`);
  ok(c2.acc['seed-a-groom'] === 500000 && c2.cash === c1.cash - 120000, `新郎の貯蓄 620,000 → ${c2.acc['seed-a-groom']}、使える現金 ${c2.cash}`);
  ok(c2.totalCost === c1.totalCost, '支払いで総費用は変わらない（二重計上なし）');
  // 支払い額を変更
  if (await A.locator('#sheet').evaluate((e) => e.classList.contains('open') || e.getAttribute('aria-hidden') === 'false').catch(() => false)) {}
  const opened = await A.locator('#sheet-body .row', { hasText: '支払い' }).count();
  if (!opened) { await tab(A, 'wedding'); await A.locator('[data-act=edit-witem]', { hasText: '会場装花' }).click(); await A.waitForTimeout(400); }
  await A.locator('#sheet-body [data-act=edit-payment]').first().click(); await A.waitForTimeout(400);
  await fill(A, 'amount', '150000'); await save(A);
  const c2b = await C(A);
  ok(c2b.totalUnpaid === c1.totalUnpaid - 150000 && c2b.acc['seed-a-groom'] === 470000, `支払い額を150,000に変更 → 未払い ${c2b.totalUnpaid}、新郎の貯蓄 ${c2b.acc['seed-a-groom']}`);
  for (let i = 0; i < 3 && await A.locator('#sheet-cancel').isVisible(); i++) await close(A);

  console.log('テスト3 ご祝儀を追加すると自己負担が変わる');
  await tab(A, 'guests'); await A.locator('#main [data-act=add-guest]').first().click(); await A.waitForTimeout(400);
  await fill(A, 'name', '佐藤 健'); await fill(A, 'expected', '30000'); await save(A);
  await fill(A, 'name', '田中家'); await fill(A, 'expected', '100000'); await fill(A, 'count', '3'); await save(A);
  await close(A);
  const c3 = await C(A);
  ok(c3.finalBurden === c2b.finalBurden - 130000 && c3.giftsF === 130000, `予想ご祝儀 130,000 → 最終自己負担 ${c2b.finalBurden} → ${c3.finalBurden}`);
  await A.locator('.row', { hasText: '佐藤 健' }).first().click(); await A.waitForTimeout(400);
  await A.click('#sheet-body label.toggle'); await A.waitForTimeout(150);
  await fill(A, 'actual', '50000'); await save(A);
  const c3b = await C(A);
  ok(c3b.finalBurden === c3.finalBurden - 20000 && c3b.acc['seed-a-hand'] === 50000, `受取 50,000（予想30,000）→ 自己負担 ${c3b.finalBurden}、手元現金 ${c3b.acc['seed-a-hand']}`);

  console.log('テスト4 外貨の円換算');
  await tab(A, 'trip'); await A.click('.seg button:nth-child(2)'); await A.waitForTimeout(300);
  await A.locator('#main [data-act=add-local]').first().click(); await A.waitForTimeout(400);
  await A.selectOption('#sheet-body select[data-k="cur"]', 'USD'); await fill(A, 'amount', '200.50');
  await A.selectOption('#sheet-body select[data-k="accountId"]', 'seed-a-bride'); await save(A);
  const c4 = await C(A);
  const pay = await A.evaluate(() => window.__hwm.store.list('payments').find((p) => p.local && p.cur === 'USD'));
  ok(pay && pay.jpy === 30075 && c4.tpaid === c3b.tpaid + 30075, `200.50 USD × 150 = ${pay?.jpy}円（支払い時点で確定）`);
  ok(c4.acc['seed-a-bride'] === 1000000 - 30075, `新婦の貯蓄から差し引き ${c4.acc['seed-a-bride']}`);
  await A.click('.seg button:nth-child(1)'); await A.waitForTimeout(300);
  await A.locator('#main [data-act=add-titem][data-phase=booking]').first().click(); await A.waitForTimeout(400);
  await fill(A, 'name', 'ホテル（ワイキキ）'); await A.selectOption('#sheet-body select[data-k="cur"]', 'USD'); await fill(A, 'booked', '2,400'); await save(A);
  const c4b = await C(A);
  ok(c4b.tcost - c4.tcost === 360000, `予約 2,400 USD（未払い）→ 旅行費用 +${c4b.tcost - c4.tcost}`);
  await A.click('.rate-chip[data-id=USD]'); await A.waitForTimeout(400); await fill(A, 'rate', '160'); await save(A);
  const c4c = await C(A);
  const pay2 = await A.evaluate(() => window.__hwm.store.list('payments').find((p) => p.local && p.cur === 'USD'));
  ok(c4c.tcost - c4.tcost === 384000 && pay2.jpy === 30075, `レート160に変更 → 未払いの予約は 384,000、支払い済みの現地支出は ${pay2.jpy} のまま`);

  console.log('手入力 見積もり・支払い済み額を項目の画面で直接変える');
  await tab(A, 'wedding'); await A.locator('[data-act=edit-witem]', { hasText: '会場装花' }).first().click(); await A.waitForTimeout(400);
  const live0 = await A.textContent('#sheet-body .live-calc');
  await fill(A, 'final', '420,000'); await fill(A, 'paidTotal', '200000'); await A.waitForTimeout(100);
  const live1 = (await A.textContent('#sheet-body .live-calc')).replace(/\s+/g, '');
  ok(live1.includes('¥420,000') && live1.includes('未払い¥220,000'), `入力中に未払いをその場で計算（${live1}）`);
  const m0 = await C(A); await save(A);
  const m1 = await C(A);
  const iid = await A.evaluate(() => window.__hwm.store.list('weddingItems').find((x) => x.name.includes('会場装花')).id);
  const paidNow = await A.evaluate((id) => window.__hwm.store.list('payments').filter((p) => p.itemId === id && p.status === 'paid').reduce((a, p) => a + p.amount, 0), iid);
  ok(paidNow === 200000 && m1.totalPaid === m0.totalPaid + 50000, `支払い済み額 150,000 → 200,000（差額50,000を記録として追加）`);
  ok(m1.wcost === m0.wcost + 70000, `最終確定金額 420,000（見積もり350,000）が見込みに反映（結婚式費用 +${m1.wcost - m0.wcost}）`);
  ok(m1.acc['seed-a-groom'] === m0.acc['seed-a-groom'], '手入力の差額は口座残高を勝手に減らさない');
  await A.locator('[data-act=edit-witem]', { hasText: '会場装花' }).first().click(); await A.waitForTimeout(400);
  await fill(A, 'paidTotal', '100000'); await save(A);
  const m2 = await C(A);
  const paid2 = await A.evaluate((id) => window.__hwm.store.list('payments').filter((p) => p.itemId === id && p.status === 'paid').reduce((a, p) => a + p.amount, 0), iid);
  ok(paid2 === 100000 && m2.acc['seed-a-groom'] === 520000, `支払い済み額を100,000に減らす → 記録を減らし、新郎の貯蓄も ${m2.acc['seed-a-groom']} に戻る`);
  for (let i = 0; i < 2 && await A.locator('#sheet-cancel').isVisible(); i++) await close(A);
  // 以降のテストのため元に戻す
  await A.locator('[data-act=edit-witem]', { hasText: '会場装花' }).first().click(); await A.waitForTimeout(400);
  await fill(A, 'final', ''); await fill(A, 'paidTotal', '150000'); await save(A);

  console.log('テスト6 保存後に再読み込み');
  const before = await C(A);
  await A.reload(); await A.waitForTimeout(1200);
  const after = await C(A);
  await tab(A, 'home');
  ok(JSON.stringify(before) === JSON.stringify(after), '再読み込み後も全ての集計が一致');
  ok((await heroText(A)).includes(after.finalBurden.toLocaleString('ja-JP')), `ホームの最終自己負担に ¥${after.finalBurden.toLocaleString('ja-JP')} が表示される`);

  console.log('テスト7 ふたりで同期（招待リンク・同時編集・オフライン）');
  await A.click('[data-act=open-sync]'); await A.waitForTimeout(400);
  await fill(A, 'apiKey', 'test-key'); await fill(A, 'projectId', 'test-proj'); await fill(A, 'appId', '1:2:web:3');
  await A.click('#sheet-body [data-act=new-room]'); await save(A); await A.waitForTimeout(1500);
  ok((await A.textContent('#sync-status')).includes('同期済み'), `A の状態: ${(await A.textContent('#sync-status')).trim()}`);
  const link = await A.evaluate(() => { const c = JSON.parse(localStorage.getItem('hwm_sync_v1')); return location.origin + location.pathname + '#join=' + btoa(unescape(encodeURIComponent(JSON.stringify({ f: c.firebase, r: c.room })))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); });
  const B = await newDevice(browser, 'B');
  await B.goto(link); await B.waitForTimeout(800);
  ok((await B.textContent('#sheet-title')).includes('共有に参加'), '招待リンクで参加画面が開く');
  await save(B); await B.waitForTimeout(1800);
  const a7 = await C(A), b7 = await C(B);
  ok(JSON.stringify(a7) === JSON.stringify(b7), `B が A と同じ集計になる（自己負担 ${b7.finalBurden}）`);
  // 同時編集：A は金額、B は名前（別フィールド）
  const itemId = await A.evaluate(() => window.__hwm.store.list('weddingItems').find((x) => x.name.includes('会場装花')).id);
  await Promise.all([
    A.evaluate((id) => window.__hwm.store.transact((t) => t.patch('weddingItems', id, { latest: 400000 })), itemId),
    B.evaluate((id) => window.__hwm.store.transact((t) => t.patch('weddingItems', id, { name: '会場装花（変更後）' })), itemId),
  ]);
  await A.waitForTimeout(1500);
  const ia = await A.evaluate((id) => window.__hwm.store.get('weddingItems', id), itemId);
  const ib = await B.evaluate((id) => window.__hwm.store.get('weddingItems', id), itemId);
  ok(ia.latest === 400000 && ia.name === '会場装花（変更後）' && ib.latest === 400000 && ib.name === ia.name, '同じ項目の別々の欄を同時に編集 → 両方の変更が残る');
  // B が UI からゲスト追加 → A に届く
  await tab(B, 'guests'); await B.locator('#main [data-act=add-guest]').first().click(); await B.waitForTimeout(400);
  await fill(B, 'name', '鈴木 花子'); await fill(B, 'expected', '30000'); await save(B); await close(B); await B.waitForTimeout(1200);
  ok(await A.evaluate(() => window.__hwm.store.list('guests').some((g) => g.name === '鈴木 花子')), 'B が追加したゲストが A に届く');
  await tab(A, 'guests'); ok((await A.locator('.row-title', { hasText: '鈴木 花子' }).count()) === 1, 'A の画面にも表示される');
  // オフライン中の入力
  await A.ctx.setOffline(true); await A.waitForTimeout(300);
  await A.locator('#main [data-act=add-guest]').first().click(); await A.waitForTimeout(400); await fill(A, 'name', '高橋 一郎'); await fill(A, 'expected', '50000'); await save(A); await close(A);
  await A.waitForTimeout(500);
  ok((await A.textContent('#sync-status')).includes('オフライン'), 'オフライン表示になる');
  ok(!(await B.evaluate(() => window.__hwm.store.list('guests').some((g) => g.name === '高橋 一郎'))), 'オフライン中は B に届かない（A の端末には保存済み）');
  await A.reload().catch(() => {}); await A.waitForTimeout(1200);
  ok(await A.evaluate(() => window.__hwm.store.list('guests').some((g) => g.name === '高橋 一郎')), 'オフライン中に再読み込みしても A のデータは残る');
  await A.ctx.setOffline(false); await A.waitForTimeout(300);
  await A.evaluate(() => window.dispatchEvent(new Event('online'))); await A.waitForTimeout(1800);
  ok(await B.evaluate(() => window.__hwm.store.list('guests').some((g) => g.name === '高橋 一郎')), '復帰後に B に届く');
  // 削除の同期
  await B.evaluate(() => { const g = window.__hwm.store.list('guests').find((x) => x.name === '鈴木 花子'); window.__hwm.store.transact((t) => t.remove('guests', g.id)); });
  await A.waitForTimeout(1200);
  ok(!(await A.evaluate(() => window.__hwm.store.list('guests').some((g) => g.name === '鈴木 花子'))), 'B での削除が A に反映される');
  const a8 = await C(A), b8 = await C(B);
  ok(JSON.stringify(a8) === JSON.stringify(b8), `最終的に両端末の集計が一致（自己負担 ${a8.finalBurden}）`);

  for (const p of pages) if (p.errs.length) { console.log(p.name, 'errors:', p.errs.join(' | ')); failures++; }
  console.log(failures ? `\n${failures} 件失敗` : '\nすべて成功');
  await browser.close(); process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
