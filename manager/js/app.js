// 起動・画面の切り替え・操作の振り分け・同期の接続
import { Store, snapshot } from './store.js';
import { compute } from './calc.js';
import { todayISO } from './model.js';
import { SyncEngine } from './sync.js';
import { firestoreBackend, isRoomCode } from './firebase.js';
import { initSheet, openSheet, closeSheet, refreshSheet, sheetOpen, toast, $, $$, fieldsHTML, esc } from './ui.js';
import { renderHome } from './views/home.js';
import { renderWedding, initWeddingTable } from './views/wedding.js';
import { renderGuests } from './views/guests.js';
import { renderTrip } from './views/trip.js';
import { renderFunds } from './views/funds.js';
import * as F from './forms.js';
import * as SH from './sheets.js';
import { autoBackup, getBlob, blobToDataURL } from './files.js';
import { isEstimate, planEstimate, applyEstimate } from './estimate.js';
import { newId } from './store.js';
import { yen } from './money.js';
import { APP_VERSION } from './version.js';
import { installPriceLog, pendingEntry, pendingSummary, commitPriceLog, purgeAutoLogs, resetPriceBase } from './pricelog.js';

const PREFS_KEY = 'hwm_prefs_v1';
const SYNC_KEY = 'hwm_sync_v1';
const ls = { get: (k) => localStorage.getItem(k), set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { toast('端末の保存容量が足りません。添付や古いデータをバックアップして整理してください'); throw e; } } };

const prefs = (() => { try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); } catch { return {}; } })();
if (!prefs.deviceId) { prefs.deviceId = Math.random().toString(36).slice(2, 10); }
const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
savePrefs();

const store = new Store({ storage: ls, deviceId: prefs.deviceId });
installPriceLog(store);
purgeAutoLogs(store);
const ui = { tab: prefs.tab || 'home', weddingView: 'items', tripView: 'booking', guestFilter: 'all' };
let cache = null;
function ctx() {
  if (!cache) { const db = snapshot(store); cache = { db, c: compute(db, todayISO()), ui, today: todayISO(), dev: prefs.deviceId, store }; }
  return cache;
}

// ---------- 同期 ----------
let engine = null; let syncState = 'local';
const syncCfg = () => { try { return JSON.parse(localStorage.getItem(SYNC_KEY) || 'null'); } catch { return null; } };
const LABELS = { local: 'この端末のみ', connecting: '接続中…', sending: '送信中…', synced: '同期済み', offline: 'オフライン（復帰後に送信）', error: '同期エラー', idle: 'この端末のみ' };
function setSync(s) {
  syncState = s;
  const el = $('#sync-status');
  el.dataset.state = s;
  el.querySelector('.sync-text').textContent = s === 'synced' ? '同期済み' : s === 'offline' ? 'オフライン' : s === 'error' ? '同期エラー' : s === 'connecting' || s === 'sending' ? '同期中' : 'この端末';
}
async function connect(cfg, { quiet = false } = {}) {
  if (engine) { engine.stop(); engine = null; }
  localStorage.setItem(SYNC_KEY, JSON.stringify(cfg));
  setSync('connecting');
  try {
    const backend = await firestoreBackend(cfg.firebase, cfg.room);
    engine = new SyncEngine(store, backend, { onStatus: setSync, isOnline: () => navigator.onLine }).start();
    app.backend = backend;
    if (!quiet) toast('共有を開始しました');
  } catch (e) {
    setSync(navigator.onLine ? 'error' : 'offline');
    if (!quiet) toast('接続できませんでした：' + (e.message || e));
  }
}
const sync = {
  label: () => LABELS[syncState] || syncState,
  pending: () => store.takeDirty().length,
  config: syncCfg,
  connect: (cfg) => connect(cfg),
  inviteLink: () => { const c = syncCfg(); if (!c?.room) return ''; const payload = btoa(unescape(encodeURIComponent(JSON.stringify({ f: c.firebase, r: c.room })))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); return location.origin + location.pathname + '#join=' + payload; },
  disconnect: () => { if (engine) engine.stop(); engine = null; app.backend = null; localStorage.removeItem(SYNC_KEY); setSync('local'); },
};
window.addEventListener('online', () => engine?.flush());
window.addEventListener('offline', () => engine && setSync('offline'));

async function handleInvite() {
  const m = location.hash.match(/#join=([\w-]+)/);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  let data = null;
  try { data = JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g, '+').replace(/_/g, '/'))))); } catch { data = null; }
  if (!data?.f || !isRoomCode(data.r)) { toast('招待リンクが正しくありません'); return; }
  openSheet({
    title: '共有に参加',
    html: `<p class="note y" style="margin:0 0 12px">パートナーの家計に参加します。この端末で入力済みのデータは統合され、両方の端末で同じ内容になります。参加前に自動でバックアップします。</p>`,
    saveLabel: '参加する',
    onSave: () => { autoBackup(store.exportJSON(), { force: true, reason: 'join' }).finally(() => connect({ firebase: data.f, room: data.r })); return true; },
  });
}

// 添付ファイルの同期（700KB以下のみ。超える場合は端末内だけに保存）
async function uploadFile(id, p) {
  if (!app.backend?.writeFile || p.blob.size > 700 * 1024) return;
  await app.backend.writeFile(id, { name: p.name, type: p.type }, await blobToDataURL(p.blob));
}
async function downloadFile(id) { return app.backend?.readFile ? app.backend.readFile(id) : null; }

const app = { store, ctx, ui, prefs, savePrefs, sync, uploadFile, downloadFile, backend: null, render: () => render() };
F.initForms(app); SH.initSheets(app); initWeddingTable(app);

// ---------- 描画 ----------
const TITLES = { home: 'ホーム', wedding: '結婚式', guests: 'ご祝儀', trip: '新婚旅行', funds: '資金' };
const FAB = { home: '記録', wedding: '費用', guests: 'ゲスト', trip: '支出', funds: '入金予定' };
const VIEWS = { home: renderHome, wedding: renderWedding, guests: renderGuests, trip: renderTrip, funds: renderFunds };
const scrollPos = {};
let rendering = false;
// 一覧で単価・数量を入力している間は画面を作り直さない（キーボードが閉じないように）。欄を離れたら描画する
let renderPending = false;
const editingInline = () => !!document.activeElement?.closest?.('#main [data-inline]');
function render() {
  if (editingInline()) { renderPending = true; return; }
  if (rendering) return; rendering = true;
  requestAnimationFrame(() => {
    rendering = false; cache = null;
    if (editingInline()) { renderPending = true; return; } // 次の欄に移った直後も作り直さない
    const main = $('#main');
    main.innerHTML = VIEWS[ui.tab](ctx());
    $('#top-title').textContent = TITLES[ui.tab];
    $$('.tabs [data-tab]').forEach((b) => (b.dataset.tab === ui.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
    const tv = ui.tripView;
    $('#fab').hidden = ui.tab !== 'home'; // 「＋」はホームだけ（各タブには追加ボタンが画面内にある）
    $('#fab-label').textContent = ui.tab === 'trip' ? (tv === 'booking' ? '予約費用' : '現地支出') : FAB[ui.tab];
    if (scrollPos[ui.tab] != null) main.scrollTop = scrollPos[ui.tab];
    refreshSheet();
    updatePend();
  });
}
// 見積もりを変えたあと「変更完了」を押すまで、画面の下に帯を出す（一覧の入力中も更新する）
function updatePend() {
  const e = ui.tab === 'wedding' ? pendingEntry(store) : null;
  const bar = $('#pend');
  bar.hidden = !e;
  $('#app').classList.toggle('has-pend', !!e);
  if (e) $('#pend-s').innerHTML = pendingSummary(e);
}
store.onChange((info) => { if (info?.source === 'remote' || info?.source === 'import') purgeAutoLogs(store); cache = null; updatePend(); render(); });
$('#main').addEventListener('focusout', () => setTimeout(() => { if (renderPending && !editingInline()) { renderPending = false; render(); } }, 0));
$('#main').addEventListener('scroll', (e) => { scrollPos[ui.tab] = e.target.scrollTop; }, { passive: true });

function go(tab) {
  if (!VIEWS[tab]) return;
  if (ui.tab === tab) { $('#main').scrollTo({ top: 0, behavior: 'smooth' }); return; }
  ui.tab = tab; prefs.tab = tab; savePrefs();
  closeSheet(); render();
}

// ---------- 操作の振り分け ----------
const ACT = {
  'fab': () => F.quickAdd(ui.tab),
  'open-schedule': (d) => SH.openSchedule(d.filter),
  'open-ai': () => SH.openAI(),
  'open-settings': () => SH.openSettings(),
  'open-report': () => SH.openReport(),
  'open-sync': () => SH.openSync(),
  'edit-budgets': () => F.editBudgets(),
  'explain-burden': () => SH.openReport(),
  'open-warning': (d) => { if (d.kind === 'negative') F.editAccount(d.id); else if (d.kind === 'rate') { const p = store.get('payments', d.id); const it = store.get('tripItems', d.id); F.editRate((p || it)?.cur); } else if (store.get('weddingItems', d.id)) F.editWeddingItem(d.id); else if (store.get('tripItems', d.id)) F.editTripItem(d.id); },
  'wview': (d) => { ui.weddingView = d.v; render(); },
  'commit-log': () => {
    // 入力中の欄があれば先に確定させてから記録する
    const a = document.activeElement; if (a?.closest?.('#main [data-inline]')) a.blur();
    const e = commitPriceLog(store);
    toast(e ? '変更履歴に残しました' : '記録する変更はありません');
  },
  'tview': (d) => { ui.tripView = d.v; render(); },
  'gfilter': (d) => { ui.guestFilter = d.v; render(); },
  // 結婚式
  'add-witem': () => F.editWeddingItem(null),
  'quick-item': (d) => F.quickItem(d.dest),
  'edit-extra': (d) => F.editExtra(d.id),
  'delete-extra': (d) => F.deleteExtra(d.id),
  'edit-witem': (d) => F.editWeddingItem(d.id),
  'delete-witem': (d) => F.deleteWeddingItem(d.id),
  'item-pay': (d) => F.itemPay(d.id, d.mode),
  'split-item': (d) => F.splitItem(d.col, d.id),
  // 旅行
  'add-titem': (d) => F.editTripItem(null, { phase: d.phase || 'booking' }),
  'edit-titem': (d) => F.editTripItem(d.id),
  'delete-titem': (d) => F.deleteTripItem(d.id),
  'add-local': () => F.addLocal(),
  'edit-trip': () => F.editTrip(),
  'edit-rate': (d) => F.editRate(d.id || null),
  'edit-rate-list': () => SH.editRateList(),
  'edit-day': (d) => F.editDay(d.id),
  'rebuild-days': () => F.rebuildDays(false),
  // 支払い
  'add-payment': () => F.editPayment(null, { status: 'planned' }),
  'add-payment-paid': () => F.editPayment(null, { status: 'paid' }),
  'edit-payment': (d) => { const p = store.get('payments', d.id); F.editPayment(d.id, d.return === 'item' && p ? { returnTo: () => (store.get('weddingItems', p.itemId) ? F.editWeddingItem(p.itemId) : F.editTripItem(p.itemId)) } : {}); },
  'pay-remainder': (d) => F.payRemainder(d.item),
  'mark-paid': (d) => F.markPaid(d.id),
  'delete-payment': (d) => F.deletePayment(d.id),
  // ゲスト
  'add-guest': () => F.editGuest(null),
  'edit-guest': (d) => F.editGuest(d.id),
  'delete-guest': (d) => F.deleteGuest(d.id),
  'receive-gift': (d) => F.receiveGift(d.id),
  'unreceive-gift': (d) => F.unreceiveGift(d.id),
  'receive-mode': () => F.receiveMode(),
  'bulk-guests': () => F.bulkGuests(),
  'add-received-gift': () => F.addReceivedGift(),
  'add-gift-group': () => F.addGiftGroup(),
  // 資金
  'add-account': () => F.editAccount(null),
  'edit-account': (d) => F.editAccount(d.id),
  'adjust-account': (d) => F.adjustAccount(d.id),
  'delete-account': (d) => F.deleteAccount(d.id),
  'add-income': () => F.editIncome(null),
  'edit-income': (d) => F.editIncome(d.id),
  'receive-income': (d) => F.receiveIncome(d.id),
  'delete-income': (d) => F.deleteIncome(d.id),
  'add-transfer': (d) => F.editTransfer(null, d.from ? { from: d.from } : {}),
  'edit-transfer': (d) => F.editTransfer(d.id),
  'delete-transfer': (d) => F.deleteTransfer(d.id),
  // 添付
  'open-file': (d) => F.openFile(d.id),
  'delete-file': (d) => F.deleteFile(d.id),
  // スケジュール
  'sched-mode': (d) => { ui.schedMode = d.v; refreshSheet(); },
  'sched-filter': (d) => { ui.schedFilter = d.v; refreshSheet(); },
  'cal-month': (d) => { ui.calMonth = d.v; ui.calDay = ''; refreshSheet(); },
  'cal-day': (d) => { ui.calDay = ui.calDay === d.v ? '' : d.v; refreshSheet(); },
  // 設定・データ
  'edit-ai': () => SH.editAI(),
  'clear-ai': () => { prefs.aiKey = ''; prefs.useClaude = false; savePrefs(); closeSheet(); toast('キーを削除しました'); },
  'new-room': () => SH.newRoom(),
  'sync-off': () => { if (confirm('共有をやめますか？この端末のデータは残ります。')) { sync.disconnect(); closeSheet(); toast('共有をやめました'); } },
  'sync-now': () => { engine?.flush(); toast('送信しました'); },
  'share-invite': async () => {
    const link = sync.inviteLink();
    try { if (navigator.share) await navigator.share({ title: '結婚資金の共有', text: 'ふたりのお金の管理アプリに参加してください', url: link }); else { await navigator.clipboard.writeText(link); toast('招待リンクをコピーしました'); } }
    catch { try { await navigator.clipboard.writeText(link); toast('招待リンクをコピーしました'); } catch { prompt('このリンクをパートナーに送ってください', link); } }
  },
  'export-json': () => { SH.download(`wedding-money-backup_${todayISO()}.json`, JSON.stringify(store.exportJSON()), 'application/json'); toast('バックアップを書き出しました'); },
  'import-json': () => importJSON(),
  'import-estimate': () => importJSON({ estimateOnly: true }),
  'open-backups': () => SH.openBackups(),
  'restore-backup': (d) => SH.restoreBackup(d.id),
  'open-export': () => SH.openExport(),
  'export-csv': (d) => SH.exportCSV(d.id),
  'print-report': () => SH.printReport(),
  'clear-data': () => SH.openClearData(),
};
function importJSON({ estimateOnly = false } = {}) {
  const input = document.createElement('input'); input.type = 'file'; input.accept = 'application/json,.json';
  input.onchange = async () => {
    const file = input.files[0]; input.remove(); if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      if (isEstimate(json)) { openEstimateImport(json); return; }
      if (estimateOnly) throw new Error('見積もりファイルではありません');
      if (!confirm('バックアップの内容で、今のデータを置き換えますか？（今の状態は自動バックアップに保存されます）')) return;
      await autoBackup(store.exportJSON(), { force: true, reason: 'import' });
      store.importJSON(json, { replace: true }); closeSheet(); toast('復元しました');
    } catch (e) { toast(e.message || '読み込めませんでした'); }
  };
  // iPhone の Safari では画面に置いていない input の選択結果が届かないことがあるため、一時的に置く
  input.hidden = true; document.body.appendChild(input);
  input.click();
}

// 見積書の取り込み（今のデータは置き換えず、結婚式の費用項目だけ追加・更新）
function openEstimateImport(json) {
  let plan;
  try { plan = planEstimate(store, json); } catch (e) { toast(e.message); return; }
  const before = ctx().c;
  const dep = plan.deposits.map((x) => `<span>${esc(x.d.title || '入金')} ${esc(x.d.date)}</span><span>${yen(x.d.amount)}・${x.already ? '登録済み' : x.move ? '仮の支払いを移す' : '支払い済みとして追加'}</span>`).join('');
  openSheet({
    title: '見積書を取り込む',
    tall: true,
    html: `<p class="note y" style="margin:0 0 12px">${esc(json.vendor || '')} 見積書 ${esc(json.estimateId)}（${esc(json.issued || '')}）。今のデータは置き換えず、結婚式の費用項目だけを${plan.isUpdate ? '更新します。<b>見積書の項目の単価・数量・行は、見積書のとおりに戻ります</b>（自分で追加した費用項目と、支払いの記録はそのまま）' : '追加します'}。取り込む前に自動でバックアップします。</p>
    <div class="calc-line" style="margin-bottom:12px"><span>見積もり総額</span><span>${yen(json.total)}</span><span>今の結婚式費用</span><span>${yen(before.wedding.cost)}</span>${dep}${plan.placeholder ? `<span>仮の総額項目</span><span>${plan.leftOnPlaceholder.length ? `残す（支払い ${plan.leftOnPlaceholder.length} 件あり）` : '削除して置き換え'}</span>` : ''}</div>
    ${plan.placeholder && plan.leftOnPlaceholder.length ? '<p class="note" style="margin:0 0 12px;color:var(--danger)">仮の総額項目に支払いが残っているため削除しません。総額が二重になるので、取り込み後に支払いを移してから仮の項目を削除してください。</p>' : ''}
    <div class="list">${plan.items.map(({ it, cur }) => `<div class="row"><div class="row-main"><div class="row-title">${esc(it.name)}</div><div class="row-sub">${esc(it.cat)}${cur ? '・更新' : ''}</div></div><div class="row-end"><span class="row-amt">${yen(it.amount)}</span></div></div>`).join('')}</div>`,
    saveLabel: '取り込む',
    onSave: () => {
      autoBackup(store.exportJSON(), { force: true, reason: 'estimate' }).finally(() => {
        try { applyEstimate(store, json, newId); resetPriceBase(store); closeSheet(); go('wedding'); toast(`見積書の ${json.items.length} 項目を取り込みました`); }
        catch (e) { toast(e.message || '取り込めませんでした'); }
      });
      return false;
    },
  });
}

document.addEventListener('click', (e) => {
  const tabBtn = e.target.closest('.tabs [data-tab]');
  if (tabBtn) { go(tabBtn.dataset.tab); return; }
  const goBtn = e.target.closest('[data-tab-go]');
  if (goBtn) { go(goBtn.dataset.tabGo); return; }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = ACT[el.dataset.act];
  if (!fn) return;
  e.preventDefault();
  fn({ ...el.dataset });
});

// ---------- 起動 ----------
initSheet();
window.Kit.viewport();
render();
setSync('local');
const cfg = syncCfg();
if (cfg?.room) connect(cfg, { quiet: true });
handleInvite();
window.addEventListener("hashchange", handleInvite);
autoBackup(store.exportJSON());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { cache = null; render(); engine?.flush(); } });
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('./sw.js').catch(() => {});

// ホーム画面に追加したアプリは、閉じても古い画面のまま再開することがある。
// 開くたび（前面に戻るたび）に公開中の版を確かめ、新しければ読み込み直す（入力中のシートがあるときは待つ）
async function checkUpdate() {
  if (location.protocol === 'file:' || sheetOpen()) return;
  try {
    const res = await fetch('./version.json', { cache: 'no-store' });
    if (!res.ok) return;
    const { v } = await res.json();
    if (!v || v === APP_VERSION || sessionStorage.getItem('hwm_reload_for') === v) return;
    sessionStorage.setItem('hwm_reload_for', v); // 同じ版で何度も読み込み直さない
    navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {});
    location.reload();
  } catch { /* 通信できないときはそのまま使う */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
setTimeout(checkUpdate, 1500);
if (store.fresh) setTimeout(() => toast('初期データ（仮登録）を表示しています。すべて編集できます'), 600);

// テスト・デバッグ用（画面からは使わない）
window.__hwm = { store, ctx, connectWith: (backend) => { engine = new SyncEngine(store, backend, { onStatus: setSync, isOnline: () => navigator.onLine }).start(); return engine; } };
export { fieldsHTML, getBlob };
