import { esc } from '../ui.js';
import { yen } from '../money.js';
import { WEDDING_CATS, fmtDate, daysBetween, todayISO } from '../model.js';
import { compute } from '../calc.js';
import { withAuto } from '../store.js';
import { lineAmount, hasLines, linesPatch, parseSigned, parseQty } from '../lines.js';
import { priceLogHTML, pendingEntry } from '../pricelog.js';

export function summaryBar(cost, paid, budget) {
  if (!(budget > 0)) budget = Math.max(cost, paid); // 予算が未設定なら超過の赤は出さない
  const max = Math.max(cost, budget, 1);
  const p = (paid / max) * 100; const u = (Math.max(0, Math.min(cost, budget) - paid) / max) * 100;
  const o = (Math.max(0, cost - Math.max(budget, paid)) / max) * 100;
  return `<div class="summary-bar" role="img" aria-label="支払い済み ${yen(paid)}、見込み ${yen(cost)}、予算 ${yen(budget)}"><i style="width:${p}%;background:var(--paid)"></i><i style="width:${u}%;background:var(--unpaid);opacity:.45"></i>${o > 0 ? `<i style="width:${o}%;background:var(--danger)"></i>` : ''}</div>`;
}

// 費用1件のカード：見積・支払い済み・未払いを同じ位置に並べる
export function itemCard({ act, id, title, sub = '', status = '', cost, paid, unpaid, costLabel = '見積もり' }) {
  const pp = cost > 0 ? Math.min(100, (paid / cost) * 100) : 0;
  return `<button class="row item" data-act="${act}" data-id="${id}">
    <div class="item-head"><div class="row-main"><div class="row-title">${title}</div>${sub ? `<div class="row-sub">${sub}</div>` : ''}</div>${status}</div>
    <div class="item-nums"><div><span>${costLabel}</span><b>${yen(cost)}</b></div><div><span>支払い済み</span><b class="${paid > 0 ? 'pos' : 'muted'}">${yen(paid)}</b></div><div><span>未払い</span><b class="${unpaid > 0 ? 'warn' : 'muted'}">${yen(Math.max(0, unpaid))}</b></div></div>
    <div class="bar"><i class="p" style="width:${pp}%"></i></div>
  </button>`;
}

const has = (v) => v !== null && v !== undefined && v !== '';
const fmtU = (u) => (u < 0 ? '-' : '') + Math.abs(u).toLocaleString('ja-JP');
// 明細がない項目は「見積もり × 1」の1行で出す（数字を変えると明細として保存）
const rowsOf = (it) => (hasLines(it) ? it.lines : [{ n: '金額（明細なし）', u: Number(has(it.latest) ? it.latest : it.initial) || 0, q: 1 }]);

// 費用項目1件：見出し（項目名・合計）と、内容・単価・数量・合計の行
function itemBlock(x, today) {
  const { it, c } = x;
  const due = it.due && c.unpaid > 0 ? (() => { const d = daysBetween(today, it.due); return d < 0 ? '<span class="chip overdue">期限切れ</span>' : d <= 14 ? `<span class="chip soon">${fmtDate(it.due)}期限</span>` : ''; })() : '';
  const status = c.cost > 0 && c.unpaid <= 0 ? '<span class="chip paid">支払い完了</span>' : c.paid > 0 ? `<span class="wt-paid">支払い済み ${yen(c.paid)}</span>` : '';
  const fixed = has(it.final);
  const meta = [it.auto ? `<span class="wt-paid">自動計算 ${esc(it.auto.rate)}%</span>` : '', fixed ? '<span class="chip">確定</span>' : '', it.unplanned ? '<span class="chip over">予定外</span>' : '', due, status].filter(Boolean).join('');
  const head = `<button class="wt-head" data-act="edit-witem" data-id="${it.id}"><span class="wt-hm"><span class="wt-name">${esc(it.name)}</span>${meta ? `<span class="wt-meta">${meta}</span>` : ''}</span><b class="wt-tot" data-itot="${it.id}">${yen(c.cost)}</b><svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>`;
  if (it.auto) return `<section class="wt-item">${head}</section>`;
  const rows = rowsOf(it).map((l, i) => `<div class="wt-row">
      <span class="wt-n">${esc(l.n)}</span>
      <input class="wt-u" data-inline data-i="${i}" inputmode="numeric" value="${fmtU(Number(l.u) || 0)}" aria-label="${esc(l.n)}の単価"${fixed ? ' disabled' : ''}>
      <input class="wt-q" data-inline data-i="${i}" inputmode="numeric" value="${Number(l.q) || 0}" aria-label="${esc(l.n)}の数量"${fixed ? ' disabled' : ''}>
      <b class="wt-a${lineAmount(l) < 0 ? ' neg' : ''}">${yen(lineAmount(l))}</b>
    </div>`).join('');
  const add = fixed ? '' : `<button type="button" class="wt-add" data-add aria-label="${esc(it.name)}に行を追加"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>行を追加</button>`;
  return `<section class="wt-item" data-item="${it.id}">${head}${rows}${add}</section>`;
}

export function renderWedding(ctx) {
  const { c, ui } = ctx;
  const w = c.wedding;
  const view = ui.weddingView || 'items';
  const head = `
  <div class="panel wt-sum"><div class="summary">
    <div class="stat"><span class="k">予算</span><span class="v">${w.budget > 0 ? yen(w.budget) : '<span class="muted">未設定</span>'}</span></div>
    <div class="stat"><span class="k">見込み</span><span class="v ${w.left < 0 && w.budget > 0 ? 'neg' : ''}" data-ws="cost">${yen(w.cost)}</span></div>
    <div class="stat"><span class="k">支払い済み</span><span class="v pos">${yen(w.paid)}</span></div>
    <div class="stat"><span class="k">未払い</span><span class="v warn" data-ws="unpaid">${yen(w.unpaid)}</span></div>
  </div>
  ${summaryBar(w.cost, w.paid, w.budget)}
  <div class="summary-note"><span data-ws="left">${leftText(w.left, w.budget)}</span><span>${ctx.db.settings.venue ? esc(ctx.db.settings.venue) + '・' : ''}${fmtDate(ctx.db.settings.weddingDate, { year: true })}</span></div></div>
  <div class="toolbar"><div class="seg" role="group" aria-label="表示"><button data-act="wview" data-v="items" aria-pressed="${view === 'items'}">費用項目</button><button data-act="wview" data-v="compare" aria-pressed="${view === 'compare'}">見積もり比較</button><button data-act="wview" data-v="log" aria-pressed="${view === 'log'}">変更履歴</button></div></div>`;

  if (!c.wItems.length) {
    return head + `<div class="empty"><p>費用項目がありません。見積書の項目を追加すると、予算との差と未払いが自動で計算されます。</p><button class="btn" data-act="add-witem">費用項目を追加</button></div>`;
  }

  if (view === 'compare') return head + compareView(c);
  if (view === 'log') return head + priceLogHTML(ctx.db.priceLog || [], { myDev: ctx.dev, pending: ctx.store ? pendingEntry(ctx.store) : null, empty: '<div class="empty"><p>まだ変更はありません。費用項目で単価や数量を変えたあと、下に出る「変更完了」を押すと、日時・変更内容・金額の内訳がここに残ります。</p></div>' });

  const order = (x) => (x.it.auto ? 999 : WEDDING_CATS.includes(x.it.cat) ? WEDDING_CATS.indexOf(x.it.cat) : 900);
  const items = c.wItems.slice().sort((a, b) => order(a) - order(b));
  // 見積書から取り込んだ項目に明細がない（古い版で取り込んだ等）ときは、明細つきの取り込みを案内する
  const noLines = c.wItems.filter((x) => !x.it.auto && (x.it.est || String(x.it.id).startsWith('est-')) && !hasLines(x.it)).length;
  const notice = noLines ? `<div class="wt-notice"><p><b>${noLines}項目に明細（単価・数量）が入っていません。</b>今は項目の合計が1行で出ています。「明細つき」の見積書ファイルを取り込むと、PDFどおりの単価と数量が入ります（合計や支払いは変わりません）。</p><button class="btn" data-act="import-estimate">見積書を取り込む</button></div>` : '';
  return head + notice + `<div class="wt">
      <div class="wt-colhead"><span>内容</span><span>単価</span><span>数量</span><span>合計</span></div>
      ${items.map((x) => itemBlock(x, c.today)).join('')}
    </div>`;
}

const leftText = (left, budget) => (!(budget > 0) ? '予算は未設定（ホームの予算から設定）' : left >= 0 ? `予算の残り ${yen(left)}` : `<span class="neg">予算超過 ${yen(-left)}</span>`);

// ---------- 一覧での単価・数量の入力 ----------
// 入力中はその場で合計を計算して見せ、欄を離れたら保存する
function readRows(sec) {
  const out = [];
  for (const row of sec.querySelectorAll('.wt-row:not(.wt-new)')) {
    const u = parseSigned(row.querySelector('.wt-u').value);
    const q = parseQty(row.querySelector('.wt-q').value);
    if (u === null || q === null) return null;
    out.push({ u, q });
  }
  return out;
}
function linesFor(it, rows) {
  if (hasLines(it)) return it.lines.map((l, i) => ({ ...l, u: rows[i].u, q: rows[i].q }));
  return [{ n: it.name, u: rows[0].u, q: rows[0].q, note: '', svc: false }];
}
// 追加中の行（内容が入っているものだけ）
function readDraft(row) {
  const n = row.querySelector('.wt-nn').value.trim();
  const u = parseSigned(row.querySelector('.wt-u').value);
  const q = parseQty(row.querySelector('.wt-q').value);
  return { n, u, q, ok: !!n && u !== null && q !== null };
}
const draftHTML = () => `<div class="wt-row wt-new">
    <input class="wt-nn" data-inline maxlength="80" placeholder="内容を入力" aria-label="追加する行の内容" enterkeyhint="next" autocomplete="off">
    <input class="wt-u" data-inline inputmode="numeric" placeholder="0" aria-label="追加する行の単価">
    <input class="wt-q" data-inline inputmode="numeric" value="1" aria-label="追加する行の数量">
    <b class="wt-a">¥0</b>
  </div>`;
export function initWeddingTable(app) {
  const main = document.querySelector('#main');
  const live = (sec) => {
    const rows = readRows(sec);
    if (!rows) return;
    const db = app.ctx().db;
    const id = sec.dataset.item;
    const drafts = [...sec.querySelectorAll('.wt-new')].map(readDraft).filter((d) => d.ok).map((d) => ({ n: d.n, u: d.u, q: d.q }));
    const wi = withAuto(db.weddingItems.map((it) => (it.id === id ? { ...it, lines: [...linesFor(it, rows), ...drafts], latest: null } : it)));
    const c = compute({ ...db, weddingItems: wi }, todayISO());
    for (const x of c.wItems) { const el = main.querySelector(`[data-itot="${x.it.id}"]`); if (el) el.textContent = yen(x.c.cost); }
    const w = c.wedding;
    const set = (k, h) => { const el = main.querySelector(`[data-ws="${k}"]`); if (el) el.innerHTML = h; };
    set('cost', yen(w.cost)); set('unpaid', yen(w.unpaid)); set('left', leftText(w.left, w.budget));
  };
  // 単価・数量の欄を押したら中身を選び、打った数字で置き換わるようにする
  main.addEventListener('focusin', (e) => { const t = e.target; if (t.matches('.wt-u, .wt-q')) setTimeout(() => { if (document.activeElement === t) t.select(); }, 0); });
  main.addEventListener('click', (e) => {
    const b = e.target.closest('[data-add]'); if (!b) return;
    b.insertAdjacentHTML('beforebegin', draftHTML());
    b.previousElementSibling.querySelector('.wt-nn').focus();
  });
  main.addEventListener('input', (e) => {
    const t = e.target; if (!t.matches('.wt-u, .wt-q, .wt-nn')) return;
    if (t.matches('.wt-nn')) { live(t.closest('.wt-item')); return; }
    const v = t.matches('.wt-u') ? parseSigned(t.value) : parseQty(t.value);
    t.classList.toggle('bad', v === null);
    const row = t.closest('.wt-row');
    const u = parseSigned(row.querySelector('.wt-u').value); const q = parseQty(row.querySelector('.wt-q').value);
    const a = row.querySelector('.wt-a');
    if (u !== null && q !== null) { a.textContent = yen(lineAmount({ u, q })); a.classList.toggle('neg', u * q < 0); } else a.textContent = '—';
    live(t.closest('.wt-item'));
  });
  main.addEventListener('change', (e) => {
    const t = e.target; if (!t.matches('.wt-u, .wt-q, .wt-nn')) return;
    const sec = t.closest('.wt-item'); const rows = readRows(sec);
    if (!rows) return;
    const draft = t.closest('.wt-new');
    if (draft) {
      // 内容が入ったら行として保存し、以降は普通の行として扱う
      const d = readDraft(draft);
      if (!d.ok) return;
      const cur = app.store.get('weddingItems', sec.dataset.item);
      if (!cur) return;
      const svc = hasLines(cur) && cur.lines.some((l) => l.svc);
      const lines = [...linesFor(cur, rows), { n: d.n, u: d.u, q: d.q, note: '', svc }];
      app.store.transact((tx) => tx.patch('weddingItems', cur.id, linesPatch(cur, lines, todayISO())), { label: '行の追加' });
      draft.classList.remove('wt-new');
      const nm = document.createElement('span'); nm.className = 'wt-n'; nm.textContent = d.n;
      draft.querySelector('.wt-nn').replaceWith(nm);
      if (t.matches('.wt-u')) t.value = fmtU(d.u);
      return;
    }
    if (t.matches('.wt-u')) t.value = fmtU(parseSigned(t.value));
    const cur = app.store.get('weddingItems', sec.dataset.item);
    if (!cur) return;
    const before = rowsOf(cur).map((l) => [Number(l.u) || 0, Number(l.q) || 0]);
    if (JSON.stringify(before) === JSON.stringify(rows.map((r) => [r.u, r.q]))) return;
    app.store.transact((tx) => tx.patch('weddingItems', cur.id, linesPatch(cur, linesFor(cur, rows), todayISO())), { label: '単価・数量' });
  });
}

function compareView(c) {
  const rows = c.wItems.slice().sort((a, b) => b.c.diff - a.c.diff);
  const maxAbs = Math.max(1, ...rows.map((x) => Math.abs(x.c.diff)));
  const up = rows.filter((x) => x.c.diff > 0).reduce((a, x) => a + x.c.diff, 0);
  const down = rows.filter((x) => x.c.diff < 0).reduce((a, x) => a + x.c.diff, 0);
  return `
  <div class="note">当初見積もりから <b class="neg">${yen(up)}</b> 増え、<b class="pos">${yen(-down)}</b> 減りました（差し引き <b>${yen(up + down, { sign: true })}</b>）。増えた順に並んでいます。</div>
  <table class="cmp" style="margin-top:8px">
    <thead><tr><th>項目</th><th>当初</th><th>最新</th><th>差額</th></tr></thead>
    <tbody>
    ${rows.map((x) => `<tr data-act="edit-witem" data-id="${x.it.id}">
      <td>${esc(x.it.name)}<span class="why">${esc(x.it.cat)}${x.it.reason ? '・' + esc(x.it.reason) : ''}</span>${x.c.diff ? `<span class="diffbar ${x.c.diff < 0 ? 'down' : ''}" style="width:${Math.round((Math.abs(x.c.diff) / maxAbs) * 100)}%"></span>` : ''}</td>
      <td>${yen(x.c.initial)}</td><td>${yen(x.c.latest)}${x.c.confirmed ? '<span class="why">確定</span>' : ''}</td>
      <td class="${x.c.diff > 0 ? 'neg' : x.c.diff < 0 ? 'pos' : 'muted'}">${x.c.diff ? (x.c.diff > 0 ? '▲' : '▼') + yen(Math.abs(x.c.diff)) : '±0'}</td></tr>`).join('')}
    <tr class="total"><td>合計</td><td>${yen(c.wedding.initial)}</td><td>${yen(c.wedding.latest)}</td><td class="${up + down > 0 ? 'neg' : up + down < 0 ? 'pos' : ''}">${up + down > 0 ? '▲' : up + down < 0 ? '▼' : '±'}${yen(Math.abs(up + down))}</td></tr>
    </tbody>
  </table>`;
}
