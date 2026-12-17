// 一覧・分析・AI・設定のシート
import { APP_VERSION } from './version.js';
import { esc, openSheet, closeSheet, fieldsHTML, validate, toast, $ } from './ui.js';
import { yen } from './money.js';
import { fmtDate, daysBetween, todayISO, OWNERS, SIDES, RELS, RSVP, INCOME_TYPES } from './model.js';
import { scheduleRow } from './views/home.js';
import { hbars, stack, lineChart, bindLineHover, SERIES } from './charts.js';
import { costTrend, paymentJPY } from './calc.js';
import { QUESTIONS, answer, detectIntent, contextForAI, askClaude } from './assistant.js';
import { isRoomCode, newRoomCode } from './firebase.js';
import { listBackups, getBackup, autoBackup } from './files.js';
import { resetPriceBase } from './pricelog.js';

let A = null;
export function initSheets(app) { A = app; }

// ---------- 支払いスケジュール ----------
export function openSchedule(filter) {
  if (filter) A.ui.schedFilter = filter;
  openSheet({ title: '支払いスケジュール', tall: true, live: scheduleHTML });
}
function scheduleHTML() {
  const { c } = A.ctx();
  const ui = A.ui;
  const mode = ui.schedMode || 'list';
  const filter = ui.schedFilter || 'unpaid';
  const rows = c.schedule.filter((r) => (filter === 'all' ? true : filter === 'paid' ? r.status === 'paid' : r.status !== 'paid'));
  const unpaid = c.schedule.filter((r) => r.status !== 'paid');
  const sumOf = (arr) => arr.reduce((a, r) => a + r.jpy, 0);
  const head = `<div class="toolbar" style="margin-top:0"><div class="seg" role="group" aria-label="表示"><button data-act="sched-mode" data-v="list" aria-pressed="${mode === 'list'}">時系列</button><button data-act="sched-mode" data-v="cal" aria-pressed="${mode === 'cal'}">カレンダー</button></div></div>
  <div class="filter" role="group" aria-label="絞り込み">${[['unpaid', '未払い'], ['paid', '支払い済み'], ['all', 'すべて']].map(([k, l]) => `<button data-act="sched-filter" data-v="${k}" aria-pressed="${filter === k}">${l}</button>`).join('')}</div>
  <div class="calc-line"><span>期限切れ</span><span class="neg">${yen(sumOf(unpaid.filter((r) => r.status === 'overdue')))}</span><span>7日以内</span><span class="warn">${yen(sumOf(unpaid.filter((r) => r.date && r.status === 'planned' && daysBetween(c.today, r.date) <= 7)))}</span><span>未払いの合計</span><span>${yen(sumOf(unpaid))}</span><span>最低残高（確定入金のみ）</span><span class="${c.cashflow.firm.min < 0 ? 'neg' : ''}">${yen(c.cashflow.firm.min)}${c.cashflow.firm.min < 0 ? `（${fmtDate(c.cashflow.firm.shortDate)}〜不足）` : ''}</span></div>`;
  if (mode === 'cal') return head + calendarHTML(rows, c);
  const groups = [
    ['期限切れ', rows.filter((r) => r.status === 'overdue')],
    ['7日以内', rows.filter((r) => r.status === 'planned' && r.date && daysBetween(c.today, r.date) <= 7)],
    ['今後', rows.filter((r) => r.status === 'planned' && r.date && daysBetween(c.today, r.date) > 7)],
    ['期限未設定', rows.filter((r) => r.status === 'planned' && !r.date)],
    ['支払い済み', rows.filter((r) => r.status === 'paid').reverse()],
  ].filter(([, g]) => g.length);
  if (!groups.length) return head + `<div class="empty"><p>${filter === 'paid' ? '支払い済みの記録はまだありません。' : '未払いはありません。'}</p><button class="btn ghost" data-act="add-payment">支払い予定を追加</button></div>`;
  return head + groups.map(([name, g]) => `<div class="group-head"><span>${name}</span><span class="num">${yen(sumOf(g))}</span></div><div class="list">${g.map((r) => scheduleRow(r, c.today)).join('')}</div>`).join('')
    + '<p class="hint muted tiny" style="margin-top:8px">「残額」は、費用項目の未払いのうち支払い予定を登録していない分です。期限は費用項目の支払い期限を使います。</p>';
}
function calendarHTML(rows, c) {
  const ui = A.ui;
  const month = ui.calMonth || c.today.slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1); const start = new Date(y, m - 1, 1 - first.getDay());
  const sel = ui.calDay || '';
  const byDay = new Map();
  for (const r of rows) if (r.date) { if (!byDay.has(r.date)) byDay.set(r.date, []); byDay.get(r.date).push(r); }
  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const items = byDay.get(iso) || [];
    cells.push(`<button data-act="cal-day" data-v="${iso}" class="${d.getMonth() !== m - 1 ? 'out' : ''} ${iso === c.today ? 'today' : ''}" aria-pressed="${iso === sel}" aria-label="${fmtDate(iso)} ${items.length}件">${d.getDate()}<span class="dots">${items.slice(0, 3).map((r) => `<i class="${r.status}"></i>`).join('')}</span></button>`);
    if (i >= 34 && d.getMonth() !== m - 1 && i % 7 === 6) break;
  }
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  const dayRows = sel ? (byDay.get(sel) || []) : rows.filter((r) => r.date && r.date.startsWith(month));
  const monthSum = rows.filter((r) => r.date && r.date.startsWith(month)).reduce((a, r) => a + r.jpy, 0);
  return `<div class="cal-head"><button class="icon-btn" data-act="cal-month" data-v="${prev}" aria-label="前の月">‹</button><b>${y}年${m}月 <span class="muted small">${yen(monthSum)}</span></b><button class="icon-btn" data-act="cal-month" data-v="${next}" aria-label="次の月">›</button></div>
  <div class="cal">${'日月火水木金土'.split('').map((d) => `<span class="dow">${d}</span>`).join('')}${cells.join('')}</div>
  <div class="group-head"><span>${sel ? fmtDate(sel, { week: true }) : `${m}月の支払い`}</span>${sel ? '<button class="link" data-act="cal-day" data-v="">月全体</button>' : ''}</div>
  ${dayRows.length ? `<div class="list">${dayRows.map((r) => scheduleRow(r, c.today)).join('')}</div>` : '<p class="muted small">この期間の支払いはありません。</p>'}`;
}

// ---------- 分析レポート ----------
export function openReport() { openSheet({ title: '分析レポート', tall: true, live: reportHTML, onMount: bindLineHover }); }
function reportHTML() {
  const { c, db } = A.ctx();
  const byCat = (items) => {
    const m = new Map();
    for (const x of items) m.set(x.it.cat, (m.get(x.it.cat) || 0) + x.c.cost);
    const total = [...m.values()].reduce((a, v) => a + v, 0) || 1;
    return [...m.entries()].map(([name, value]) => ({ name, value, pct: Math.round((value / total) * 100) })).sort((a, b) => b.value - a.value);
  };
  const trend = costTrend(db, c, c.today);
  const burden = c.burdenBy;
  const unplannedTotal = c.unplanned.reduce((a, x) => a + x.c.cost, 0);
  const incTotal = c.increases.reduce((a, x) => a + x.c.diff, 0);
  const rec = c.recoveryRate;
  return `
  <div class="calc-line"><span>最終自己負担見込み</span><span>${yen(c.finalBurden)}</span><span>総費用（見込み）</span><span>${yen(c.totalCost)}</span><span>− ご祝儀見込み</span><span>${yen(c.gifts.forecast)}</span><span>− 親の援助・補助金</span><span>${yen(c.support)}</span></div>
  <div class="report-card"><h3>予算と実績（黒い線が予算）</h3>
    ${hbars([{ name: '結婚式', value: c.wedding.cost, budget: c.wedding.budget }, { name: '新婚旅行', value: c.trip.cost, budget: c.trip.budget }, { name: '合計', value: c.totalCost, budget: c.totalBudget }])}
    <div class="legend"><span>支払い済み ${yen(c.totalPaid)}（総費用の${c.totalCost ? Math.round((c.totalPaid / c.totalCost) * 100) : 0}%）</span></div></div>
  <div class="report-card"><h3>結婚式の費用内訳</h3>${hbars(byCat(c.wItems))}</div>
  <div class="report-card"><h3>新婚旅行の費用内訳</h3>${hbars(byCat(c.tItems))}</div>
  <div class="report-card"><h3>総費用の推移（月末時点）</h3>${trend.length < 2 ? '<p class="muted small" style="margin:0 0 8px">見積もりの更新や支払いが2か月分以上たまると、推移を線で表示します。</p>' : ''}${lineChart(trend.map((t) => Number(t.month.slice(5)) + '月'), [{ name: '見込み総額', color: SERIES[0], values: trend.map((t) => t.cost) }, { name: '支払い済み（累計）', color: SERIES[1], values: trend.map((t) => t.paid) }])}</div>
  <div class="report-card"><h3>負担割合（支払い済みの支払い元）</h3>${stack([
    { name: db.settings.groomName || '新郎', value: burden.groom || 0, color: SERIES[0] },
    { name: db.settings.brideName || '新婦', value: burden.bride || 0, color: SERIES[1] },
    { name: '共同', value: burden.shared || 0, color: SERIES[2] },
    { name: '親', value: burden.parents || 0, color: SERIES[3] },
  ])}<p class="hint muted tiny">支払い元の口座の名義で集計します。口座を使わない支払いは「負担した人」で集計します。</p></div>
  <div class="report-card"><h3>ご祝儀による費用回収率</h3>
    <div style="display:flex;align-items:baseline;gap:8px"><b style="font-size:var(--fs-title)">${rec === null ? '—' : Math.round(rec * 100) + '%'}</b><span class="muted small">ご祝儀見込み ${yen(c.gifts.forecast)} ÷ 結婚式費用 ${yen(c.wedding.cost)}（うち受取済み ${yen(c.gifts.received)}）</span></div>
    <div class="summary-bar"><i style="width:${c.wedding.cost ? Math.min(100, (c.gifts.received / c.wedding.cost) * 100) : 0}%;background:var(--paid)"></i><i style="width:${c.wedding.cost ? Math.min(100, (c.gifts.outstanding / c.wedding.cost) * 100) : 0}%;background:var(--paid);opacity:.35"></i></div></div>
  <div class="report-card"><h3>予定外の追加支出</h3>
    <div class="calc-line"><span>当初見積もりからの増額</span><span class="neg">${yen(incTotal)}</span><span>予定外として追加した項目</span><span class="neg">${yen(unplannedTotal)}</span></div>
    ${c.increases.length || c.unplanned.length ? `<div class="list" style="margin-top:8px">${[...c.increases.map((x) => ({ x, t: `${yen(x.c.diff, { sign: true })}`, s: x.it.reason || '理由未入力' })), ...c.unplanned.map((x) => ({ x, t: yen(x.c.cost), s: '予定外の項目' }))].map(({ x, t, s }) => `<button class="row" data-act="edit-witem" data-id="${x.it.id}"><div class="row-main"><div class="row-title">${esc(x.it.name)}</div><div class="row-sub">${esc(s)}</div></div><div class="row-end"><span class="row-amt neg">${t}</span></div></button>`).join('')}</div>` : '<p class="muted small">ありません。</p>'}</div>
  <div class="btn-row"><button class="btn ghost" data-act="print-report">PDFで保存</button><button class="btn ghost" data-act="open-export">CSVで書き出す</button></div>`;
}

// ---------- AI ----------
const chat = [];
export function openAI() {
  openSheet({ title: 'AIアシスタント', tall: true, live: aiHTML, onMount: bindAI });
}
function renderMsg(m) {
  if (m.role === 'me') return `<div class="msg me">${esc(m.text)}</div>`;
  if (m.lines) return `<div class="msg ai">${m.lines.map((l) => `${l.tag ? `<span class="tag ${l.tag}">${l.tag === 'fix' ? '確定' : '見込み'}</span>` : ''}${esc(l.text)}`).join('\n')}</div>`;
  return `<div class="msg ai"><span class="tag ai">Claude</span>${esc(m.text).replace(/【確定】/g, '<span class="tag fix">確定</span>').replace(/【見込み】/g, '<span class="tag est">見込み</span>')}</div>`;
}
function aiHTML() {
  const key = A.prefs.aiKey;
  return `<div class="note" style="margin-bottom:12px">登録データから計算して答えます。<span class="tag fix" style="font-size:var(--fs-min);padding:0 6px;border-radius:6px">確定</span>は支払い済み・入金済みなどの事実、<span class="tag est" style="font-size:var(--fs-min);padding:0 6px;border-radius:6px">見込み</span>は見積もり・予定・予想を含む値です。${key ? '' : '<br>Claude に詳しく相談するには、設定でAPIキーを登録してください。'}</div>
  <div class="chips" style="margin-bottom:12px">${QUESTIONS.map(([k, q]) => `<button type="button" data-ask="${k}">${q}</button>`).join('')}</div>
  <div class="chat" id="chat">${chat.map(renderMsg).join('')}</div>
  <form class="ask" id="ask-form"><input id="ask-input" placeholder="質問を入力（例 来月までに必要な額は？）" enterkeyhint="send" autocomplete="off" aria-label="質問"><button type="submit" aria-label="送信"><svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button></form>
  ${key ? `<label class="toggle" style="margin-top:4px"><span class="small">Claude に詳しく聞く（データの要約を送信）</span><input type="checkbox" id="use-claude"${A.prefs.useClaude ? ' checked' : ''}></label>` : ''}`;
}
function bindAI(root) {
  const scroll = () => { const b = $('#sheet-body'); b.scrollTop = b.scrollHeight; };
  scroll();
  root.querySelectorAll('[data-ask]').forEach((b) => b.addEventListener('click', () => ask(b.textContent, b.dataset.ask)));
  root.querySelector('#ask-form').addEventListener('submit', (e) => { e.preventDefault(); const i = root.querySelector('#ask-input'); if (i.value.trim()) ask(i.value.trim()); i.value = ''; });
  root.querySelector('#use-claude')?.addEventListener('change', (e) => { A.prefs.useClaude = e.target.checked; A.savePrefs(); });
}
async function ask(q, intent) {
  const { c, db } = A.ctx();
  chat.push({ role: 'me', text: q });
  if (A.prefs.useClaude && A.prefs.aiKey) {
    const msg = { role: 'ai', text: '' };
    chat.push(msg); refresh();
    try {
      const history = []; for (let i = 0; i < chat.length - 2; i++) { const m = chat[i]; if (m.role === 'me') history.push({ role: 'user', content: m.text }); else history.push({ role: 'assistant', content: m.text || m.lines.map((l) => (l.tag === 'fix' ? '【確定】' : l.tag === 'est' ? '【見込み】' : '') + l.text).join('\n') }); }
      while (history.length && history[0].role !== 'user') history.shift();
      await askClaude({ apiKey: A.prefs.aiKey, question: q, history, context: contextForAI(c, db), onText: (t) => { msg.text += t; refresh(); } });
    } catch (e) {
      msg.text = ''; msg.lines = [{ tag: '', text: `Claude に接続できませんでした（${e.message || e}）。アプリ内の計算で答えます。` }, ...answer(intent || detectIntent(q), c, db)];
    }
  } else {
    chat.push({ role: 'ai', lines: answer(intent || detectIntent(q), c, db) });
  }
  refresh();
}
function refresh() {
  const el = document.getElementById('chat'); if (!el) return;
  el.innerHTML = chat.map(renderMsg).join('');
  const b = $('#sheet-body'); b.scrollTop = b.scrollHeight;
}

// ---------- 設定 ----------
export function openSettings() { openSheet({ title: '設定', tall: true, live: settingsHTML }); }
function settingsHTML() {
  const { db } = A.ctx();
  const s = db.settings;
  const row = (act, t, sub) => `<button class="row" data-act="${act}"><div class="row-main"><div class="row-title">${t}</div>${sub ? `<div class="row-sub">${sub}</div>` : ''}</div><span class="muted">›</span></button>`;
  return `
  <div class="group-head"><span>基本</span></div><div class="list">
    ${row('edit-budgets', '予算と基本情報', `結婚式 ${yen(s.weddingBudget)}・旅行 ${yen(s.tripBudget)}・挙式 ${fmtDate(s.weddingDate, { year: true })}`)}
    ${row('edit-trip', '旅行情報', `${esc(db.trip.destination || '')} ${fmtDate(db.trip.depart)}〜${fmtDate(db.trip.ret)}`)}
    ${row('edit-rate-list', '為替レート', db.rateRecords.map((r) => `1${r.id}=${r.rate ?? '未登録'}円`).join('・') || '未登録')}
  </div>
  <div class="group-head"><span>ふたりで共有</span></div><div class="list">
    ${row('open-sync', '同期と招待', A.sync.label())}
  </div>
  <div class="group-head"><span>データ</span></div><div class="list">
    ${row('export-json', 'バックアップを書き出す（JSON）', 'すべてのデータを1つのファイルに保存')}
    ${row('import-estimate', '見積書を取り込む', '見積もりファイル（JSON）から結婚式の費用項目を追加')}
    ${row('import-json', 'バックアップから復元', '書き出したJSONファイルを読み込む')}
    ${row('open-backups', '自動バックアップ', '毎日この端末に10日分を保存しています')}
    ${row('open-export', 'CSVで書き出す', '費用・支払い・ゲスト・入金など')}
    ${row('print-report', 'PDFで保存（印刷）', '資金状況のレポート')}
  </div>
  <div class="group-head"><span>AIアシスタント</span></div><div class="list">
    ${row('edit-ai', 'Claude APIキー', A.prefs.aiKey ? '登録済み（この端末だけに保存）' : '未登録（なくても計算による回答は使えます）')}
  </div>
  <div class="group-head"><span>その他</span></div><div class="list">
    ${row('clear-data', 'データを消す', '予算・貯金・入金予定・仮登録などを選んで消します（直前に自動バックアップ）')}
  </div>
  <p class="hint muted tiny" style="margin-top:12px">データはこの端末に保存され、共有中はふたりの端末に同期されます。保存の種類：端末内・自動バックアップ・JSON書き出し。バージョン ${APP_VERSION}</p>`;
}
export function editRateList() {
  const { db } = A.ctx();
  openSheet({
    title: '為替レート', live: () => `<div class="list">${db.rateRecords.map((r) => `<button class="row" data-act="edit-rate" data-id="${r.id}"><div class="row-main"><div class="row-title">${r.id}</div><div class="row-sub">${r.updatedOn ? fmtDate(r.updatedOn, { year: true }) + ' 更新' : '初期値'}</div></div><div class="row-end"><span class="row-amt">${r.rate ? r.rate + '円' : '未登録'}</span></div></button>`).join('')}</div><div class="btn-row"><button class="btn ghost" data-act="edit-rate">通貨を追加</button></div>`,
  });
}
export function editAI() {
  const fields = [{ k: 'aiKey', t: 'text', label: 'Anthropic APIキー', full: true, ph: 'sk-ant-…', hint: 'この端末の中だけに保存し、同期・バックアップには含めません。質問時に登録データの要約（ゲスト名・口座名を除く）を Anthropic に送信します。' }];
  openSheet({
    title: 'Claude APIキー', html: fieldsHTML(fields, { aiKey: A.prefs.aiKey || '' }) + (A.prefs.aiKey ? '<div class="danger-zone"><button type="button" class="btn danger" data-act="clear-ai">キーを削除</button></div>' : ''),
    onSave: (root) => { const r = validate(root, fields); if (!r.ok) return false; A.prefs.aiKey = r.v.aiKey; A.prefs.useClaude = !!r.v.aiKey; A.savePrefs(); toast(r.v.aiKey ? '保存しました' : '削除しました'); return true; },
  });
}

// ---------- 同期 ----------
export function openSync() {
  let legacy = null;
  try { const o = JSON.parse(localStorage.getItem('happy_wedding_cloud_v1') || 'null'); if (o?.config?.apiKey) legacy = { firebase: o.config, room: isRoomCode(o.room) ? o.room : '' }; } catch { legacy = null; }
  const cfg = A.sync.config() || legacy || {};
  const fields = [
    { k: 'apiKey', t: 'text', label: 'apiKey', full: true, max: 200 },
    { k: 'projectId', t: 'text', label: 'projectId', max: 200 },
    { k: 'appId', t: 'text', label: 'appId', max: 200 },
    { k: 'authDomain', t: 'text', label: 'authDomain', full: true, max: 200 },
    { k: 'room', t: 'text', label: '共有コード（48文字）', full: true, max: 48 },
  ];
  const v = { ...(cfg.firebase || {}), room: cfg.room || '' };
  const link = A.sync.inviteLink();
  openSheet({
    title: '同期と招待',
    html: `<div class="calc-line" style="margin-bottom:12px"><span>状態</span><span>${esc(A.sync.label())}</span><span>送信待ちの変更</span><span>${A.sync.pending()}件</span></div>
    ${link ? `<div class="btn-row" style="margin:0 0 12px"><button type="button" class="btn" data-act="share-invite">パートナーを招待</button><button type="button" class="btn ghost" data-act="sync-now">今すぐ同期</button></div>` : ''}
    <p class="note" style="margin:0 0 12px">ふたりの端末をリアルタイムで同期するには Firebase（無料枠で利用可）の設定が必要です。手順はリポジトリの manager/README.md にあります。通信できないときも入力は端末に保存され、つながったときに送信します。${cfg.room ? '' : '<br>パートナーから届いた招待リンクを開くと、この画面の入力は不要です。'}${legacy && !A.sync.config() ? '<br>準備アプリ（HAPPWED）の共有設定を読み込みました。同じ共有コードならパートナーとそのままつながります。' : ''}</p>
    ${fieldsHTML(fields, v)}
    <div class="btn-row"><button type="button" class="btn ghost" data-act="new-room">新しい共有コードを作る</button>${cfg.room ? '<button type="button" class="btn danger" data-act="sync-off">共有をやめる</button>' : ''}</div>`,
    saveLabel: '接続',
    onSave: (root) => {
      const r = validate(root, fields, (x) => { const e = {}; if (!x.apiKey) e.apiKey = 'apiKey を入力してください'; if (!x.projectId) e.projectId = 'projectId を入力してください'; if (!x.appId) e.appId = 'appId を入力してください'; if (!isRoomCode(x.room)) e.room = '「新しい共有コードを作る」を押すか、招待された48文字のコードを入力してください'; return e; });
      if (!r.ok) return false;
      const { room, ...firebase } = r.v;
      A.sync.connect({ firebase: { ...firebase, authDomain: firebase.authDomain || `${firebase.projectId}.firebaseapp.com` }, room });
      return true;
    },
  });
}
export function newRoom() { const i = $('#sheet-body [data-k="room"]'); if (i) { i.value = newRoomCode(); toast('共有コードを作りました。「接続」を押してください'); } }

// ---------- バックアップ ----------
export async function openBackups() {
  const keys = (await listBackups()).sort().reverse();
  openSheet({
    title: '自動バックアップ',
    html: `<p class="note" style="margin:0 0 12px">アプリを開いた日に1回、この端末に保存します（10世代）。復元すると今のデータは置き換わり、復元前の状態も自動で保存します。</p>
    ${keys.length ? `<div class="list">${keys.map((k) => `<button class="row" data-act="restore-backup" data-id="${esc(k)}"><div class="row-main"><div class="row-title">${esc(k.slice(0, 10))}</div><div class="row-sub">${k.includes('_') ? esc(k.split('_')[1]) + ' の前' : '自動'}</div></div><span class="link">復元</span></button>`).join('')}</div>` : '<p class="muted small">まだありません。</p>'}`,
  });
}
export async function restoreBackup(key) {
  if (!confirm(`${key.slice(0, 10)} のバックアップに戻しますか？今のデータは置き換わります。`)) return;
  const json = await getBackup(key);
  if (!json) { toast('バックアップが見つかりません'); return; }
  await autoBackup(A.store.exportJSON(), { force: true, reason: 'restore' });
  A.store.importJSON(json, { replace: true });
  closeSheet(); toast('バックアップから復元しました');
}

// ---------- 書き出し ----------
function csv(rows) {
  return '﻿' + rows.map((r) => r.map((v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n');
}
export function download(name, text, type = 'text/csv') {
  const blob = new Blob([text], { type: type + ';charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export function openExport() {
  const kinds = [['all', 'すべて（1ファイル）'], ['wedding', '結婚式の費用'], ['trip', '新婚旅行の費用'], ['payments', '支払い'], ['guests', 'ゲスト・ご祝儀'], ['funds', '資金（口座・入金・移動）']];
  openSheet({ title: 'CSVで書き出す', html: `<div class="list">${kinds.map(([k, l]) => `<button class="row" data-act="export-csv" data-id="${k}"><div class="row-main"><div class="row-title">${l}</div></div><span class="link">書き出す</span></button>`).join('')}</div><p class="hint muted tiny" style="margin-top:8px">Excel・Numbersで文字化けしない形式（UTF-8 BOM付き）です。</p>` });
}
export function exportCSV(kind) {
  const { c, db } = A.ctx();
  const acc = (id) => db.accounts.find((a) => a.id === id)?.name || (id === 'none' ? '資金から差し引かない' : '');
  const item = (id) => db.weddingItems.find((x) => x.id === id)?.name || db.tripItems.find((x) => x.id === id)?.name || '';
  const parts = {
    wedding: [['カテゴリー', '項目', '支払い先', '当初見積もり', '最新見積もり', '最終確定金額', '見込み額', '支払い済み', '未払い', '差額', '増減理由', '支払い期限', '支払い方法', '予定外', 'メモ'], ...c.wItems.map(({ it, c: x }) => [it.cat, it.name, it.vendor, x.initial, it.latest ?? '', it.final ?? '', x.cost, x.paid, x.unpaid, x.diff, it.reason, it.due, it.method, it.unplanned ? '○' : '', it.memo])],
    trip: [['カテゴリー', '項目', '区分', '予算(円)', '予約金額', '通貨', '見込み額(円)', '支払い済み(円)', '未払い(円)', '予約先', '予約番号', '予約状況', 'メモ'], ...c.tItems.map(({ it, c: x }) => [it.cat, it.name, it.phase === 'local' ? '現地支出' : '予約費用', x.budget, it.booked ?? '', it.cur, x.cost, x.paid, x.unpaid, it.vendor, it.ref, it.status, it.memo])],
    payments: [['区分', '費用項目', '内容', '状態', '予定日', '支払日', '金額', '通貨', '円換算', '支払い元', '支払い方法', '現地支出', 'メモ'], ...db.payments.map((p) => [p.scope === 'trip' ? '旅行' : '結婚式', item(p.itemId), p.title, p.status === 'paid' ? '支払い済み' : '予定', p.due, p.paidOn, p.amount, p.cur, paymentJPY(p, db.rates).jpy, acc(p.accountId), p.method, p.local ? '○' : '', p.memo])],
    guests: [['名前', '招待側', '関係', '人数', '招待状', '出欠', '予想額', '受取', '実際の受取額', '受取日', '預け先', 'メモ'], ...db.guests.map((g) => [g.name, SIDES[g.side], RELS[g.rel], g.count, g.invite === 'sent' ? '送付済み' : '未送付', RSVP[g.rsvp], g.expected, g.received ? '済' : '', g.actual ?? '', g.recvDate, acc(g.accountId), g.memo])],
    funds: [['種類', '名前', '名義・所有者', '金額', '日付', '状態', '口座', 'メモ'],
      ...c.accounts.map((x) => ['口座', x.a.name, OWNERS[x.a.owner], x.balance, '', x.a.kind === 'invest' ? '投資資産' : '現金・預金', '', x.a.memo]),
      ...db.incomes.map((i) => ['入金', i.name || INCOME_TYPES[i.type], OWNERS[i.owner], i.status === 'received' ? i.actAmount : i.expAmount, i.status === 'received' ? i.actDate : i.expDate, i.status === 'received' ? '入金済み' : i.certainty === 'firm' ? '予定（確定）' : '予定（見込み）', acc(i.accountId), i.memo]),
      ...db.transfers.map((t) => ['資金移動', `${acc(t.from)}→${acc(t.to)}`, '', t.amount, t.date, '', '', t.memo])],
  };
  const d = todayISO();
  if (kind === 'all') {
    const names = { wedding: '結婚式の費用', trip: '新婚旅行の費用', payments: '支払い', guests: 'ゲスト・ご祝儀', funds: '資金' };
    const rows = [];
    for (const [k, r] of Object.entries(parts)) { rows.push([`■${names[k]}`]); rows.push(...r); rows.push([]); }
    download(`wedding-money_${d}.csv`, csv(rows));
  } else download(`wedding-money_${kind}_${d}.csv`, csv(parts[kind]));
  toast('書き出しました');
}

// 印刷用レポート（PDF保存は印刷画面から）
export function printReport() {
  const { c, db } = A.ctx();
  const r = (k, v) => `<tr><td>${k}</td><td class="n">${v}</td></tr>`;
  $('#print-root').innerHTML = `<h1>結婚式・新婚旅行 資金レポート</h1><p>${fmtDate(c.today, { year: true })} 時点／挙式 ${fmtDate(db.settings.weddingDate, { year: true })}（${esc(db.settings.venue || '')}）／${esc(db.trip.destination || '')} ${fmtDate(db.trip.depart)}〜${fmtDate(db.trip.ret)}</p>
  <p>最終自己負担見込み <span class="big">${yen(c.finalBurden)}</span>　必要追加資金 <b>${yen(Math.max(0, c.needAdditional))}</b></p>
  <h2>概要</h2><table>${r('結婚式の予算', yen(c.wedding.budget))}${r('新婚旅行の予算', yen(c.trip.budget))}${r('総予算', yen(c.totalBudget))}${r('総費用（見込み）', yen(c.totalCost))}${r('支払い済み', yen(c.totalPaid))}${r('今後の支払い', yen(c.totalUnpaid))}${r('予算残額', yen(c.budgetLeft))}${r('使える現金', yen(c.cash))}${r('投資資産（換金が必要）', yen(c.invest))}${r('入金予定（確定）', yen(c.firmIncome))}${r('入金予定（見込み）', yen(c.tentativeIncome))}${r('ご祝儀見込み', yen(c.gifts.forecast))}${r('うち受取済み', yen(c.gifts.received))}${r('親の援助・補助金', yen(c.support))}</table>
  <h2>結婚式の費用</h2><table><tr><th>項目</th><th class="n">当初</th><th class="n">見込み</th><th class="n">支払い済み</th><th class="n">未払い</th><th>期限</th></tr>${c.wItems.map(({ it, c: x }) => `<tr><td>${esc(it.cat)}｜${esc(it.name)}</td><td class="n">${yen(x.initial)}</td><td class="n">${yen(x.cost)}</td><td class="n">${yen(x.paid)}</td><td class="n">${yen(x.unpaid)}</td><td>${fmtDate(it.due)}</td></tr>`).join('')}</table>
  <h2>新婚旅行の費用</h2><table><tr><th>項目</th><th class="n">予算</th><th class="n">見込み</th><th class="n">支払い済み</th><th class="n">未払い</th></tr>${c.tItems.map(({ it, c: x }) => `<tr><td>${esc(it.cat)}｜${esc(it.name)}</td><td class="n">${yen(x.budget)}</td><td class="n">${yen(x.cost)}</td><td class="n">${yen(x.paid)}</td><td class="n">${yen(x.unpaid)}</td></tr>`).join('')}</table>
  <h2>未払いの支払いスケジュール</h2><table><tr><th>期限</th><th>内容</th><th class="n">金額</th></tr>${c.schedule.filter((x) => x.status !== 'paid').map((x) => `<tr><td>${x.date ? fmtDate(x.date, { year: true }) : '未設定'}</td><td>${esc(x.title)}</td><td class="n">${yen(x.jpy)}</td></tr>`).join('')}</table>
  <h2>資金</h2><table>${c.accounts.map((x) => r(`${esc(x.a.name)}（${x.a.kind === 'invest' ? '投資' : '現金'}）`, yen(x.balance))).join('')}</table>`;
  closeSheet();
  setTimeout(() => window.print(), 350);
}

// ---------- データを消す ----------
// 予算・貯金（口座）・入金予定・仮登録などを選んで消す。消す前に自動バックアップを取る
export function openClearData() {
  const s = A.store;
  const set = s.get('settings', 'main') || {};
  const accs = s.list('accounts');
  const incomes = s.list('incomes');
  const seedItems = [...s.list('weddingItems'), ...s.list('tripItems')].filter((x) => String(x.id).startsWith('seed-'));
  const seedPays = s.list('payments').filter((p) => String(p.id).startsWith('seed-') && String(p.itemId || '').startsWith('seed-'));
  const accSum = accs.reduce((a, x) => a + (Number(x.opening) || 0), 0);
  const incSum = incomes.reduce((a, x) => a + (Number(x.status === 'received' ? x.actAmount : x.expAmount) || 0), 0);
  const opts = [
    { k: 'budget', label: '予算', hint: `結婚式 ${yen(Number(set.weddingBudget) || 0)}・旅行 ${yen(Number(set.tripBudget) || 0)} を0円にします` },
    { k: 'savings', label: '貯金・口座', hint: `口座 ${accs.length}件（登録時の残高 合計 ${yen(accSum)}）と資金移動を消します。「手元現金・ご祝儀」は残高0円で残します` },
    { k: 'incomes', label: '入金予定', hint: `親からの援助・ボーナスなど ${incomes.length}件（${yen(incSum)}）を消します` },
    { k: 'seed', label: '仮登録の費用と支払い', hint: seedItems.length || seedPays.length ? `${seedItems.map((x) => esc(x.name)).join('・')}${seedPays.length ? `、仮の支払い ${seedPays.length}件` : ''}` : '残っていません' },
    { k: 'all', label: 'すべて消す', hint: '費用・支払い・ご祝儀・旅行・口座・入金・履歴をすべて消し、空の状態から始めます（挙式日や会場名などの基本設定と、残高0円の「手元現金・ご祝儀」は残します）' },
  ];
  openSheet({
    title: 'データを消す',
    html: `<p class="note y" style="margin:0 0 12px">消したいものを選んでください。消す前に、今の状態を自動バックアップに保存します（設定の「自動バックアップ」から戻せます）。共有中は相手の端末からも消えます。</p>
      <div class="form"><div class="fgrid">${opts.map((o) => `<div class="field full"><label class="toggle" for="clr-${o.k}"><span>${o.label}<br><span class="hint">${o.hint}</span></span><input type="checkbox" role="switch" id="clr-${o.k}" data-clr="${o.k}"></label></div>`).join('')}</div></div>`,
    saveLabel: '消す',
    onMount: (root) => {
      const all = root.querySelector('[data-clr=all]');
      all.addEventListener('change', () => root.querySelectorAll('[data-clr]').forEach((x) => { if (x !== all) { x.checked = all.checked; x.disabled = all.checked; } }));
    },
    onSave: (root) => {
      const pick = Object.fromEntries([...root.querySelectorAll('[data-clr]')].map((x) => [x.dataset.clr, x.checked]));
      if (!Object.values(pick).some(Boolean)) { toast('消すものを選んでください'); return false; }
      const names = opts.filter((o) => pick[o.k]).map((o) => o.label);
      if (!confirm(`${pick.all ? 'すべてのデータ' : names.join('・')}を消します。よろしいですか？`)) return false;
      autoBackup(s.exportJSON(), { force: true, reason: 'clear' }).finally(() => {
        clearData(s, pick);
        resetPriceBase(s);
        closeSheet();
        toast(pick.all ? 'すべてのデータを消しました' : `${names.join('・')}を消しました`);
      });
      return false;
    },
  });
}

export function clearData(s, pick) {
  s.transact((t) => {
    if (pick.all) {
      for (const col of ['weddingItems', 'tripItems', 'payments', 'accounts', 'incomes', 'transfers', 'guests', 'priceLog']) for (const r of s.list(col)) {
        // ご祝儀の受け取り先に使う「手元現金・ご祝儀」は残高0円で残す
        if (col === 'accounts' && r.id === 'seed-a-hand') t.patch(col, r.id, { opening: 0, adj: [] }); else t.remove(col, r.id);
      }
      t.patch('settings', 'main', { weddingBudget: 0, tripBudget: 0 });
      return;
    }
    if (pick.budget) t.patch('settings', 'main', { weddingBudget: 0, tripBudget: 0 });
    if (pick.savings) {
      const keep = 'seed-a-hand';
      const gone = new Set();
      for (const a of s.list('accounts')) {
        if (a.id === keep) t.patch('accounts', a.id, { opening: 0, adj: [] });
        else { t.remove('accounts', a.id); gone.add(a.id); }
      }
      for (const r of s.list('transfers')) t.remove('transfers', r.id);
      // 消した口座を使っていた記録は「資金から差し引かない」にする
      for (const col of ['payments', 'incomes', 'guests']) for (const r of s.list(col)) if (gone.has(r.accountId)) t.patch(col, r.id, { accountId: col === 'payments' ? 'none' : '' });
    }
    if (pick.incomes) for (const r of s.list('incomes')) t.remove('incomes', r.id);
    if (pick.seed) {
      for (const p of s.list('payments')) if (String(p.id).startsWith('seed-') && String(p.itemId || '').startsWith('seed-')) t.remove('payments', p.id);
      for (const col of ['weddingItems', 'tripItems']) for (const r of s.list(col)) if (String(r.id).startsWith('seed-') && !s.list('payments').some((p) => p.itemId === r.id && !String(p.id).startsWith('seed-'))) t.remove(col, r.id);
    }
  }, { label: 'データを消す', noLog: true });
}
