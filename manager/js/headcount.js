// 人数と単価：ゲストの人数で変わる明細（料理・ドリンク・ケーキなど）を1画面でまとめて変える
import { esc, openSheet, toast } from './ui.js';
import { yen } from './money.js';
import { compute } from './calc.js';
import { withAuto } from './store.js';
import { todayISO } from './model.js';
import { lineAmount, linesSum, linkOf, linesPatch, headcountItems, parseSigned, parseQty } from './lines.js';

let A = null;
export function initHeadcount(app) { A = app; }

const MAX_GUESTS = 999;
const fmtU = (u) => (u < 0 ? '-' : '') + Math.abs(u).toLocaleString('ja-JP');
const linkLabel = (per) => (per === 0 ? '人数' : per > 0 ? `人数+${per}` : `人数${per}`);
const shown = (l) => Number(l.u) !== 0 || l.per !== null;

// 結婚式タブに出す入口のカード
export function headcountCard(db) {
  const g = Number(db.settings.guestPlan) || 0;
  const items = headcountItems(db.weddingItems, g);
  if (!items.length) return '';
  return `<button class="hc-card" data-act="headcount">
    <span class="hc-card-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="17" cy="9" r="2.6"/><path d="M15.5 14.2c2.6-.3 4.5 1.4 5 4.8"/></svg></span>
    <span class="hc-card-main"><span class="hc-card-t">人数と単価を変える</span><span class="hc-card-s">料理・ドリンク・ケーキなど</span></span>
    <span class="hc-card-g"><b>${g}</b>名</span>
    <svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
  </button>`;
}

export function openHeadcount() {
  const db = A.ctx().db;
  const today = todayISO();
  const g0 = Number(db.settings.guestPlan) || 0;
  const items = headcountItems(db.weddingItems, g0);
  if (!items.length) { toast('人数で変わる明細がまだありません。見積書を取り込むか、費用項目に明細を入れてください'); return; }
  // 画面の状態（連動は明示した値にしておく）
  const st = { g: g0, items: items.map((it) => ({ id: it.id, name: it.name, lines: it.lines.map((l) => ({ ...l, per: linkOf(l, g0) })) })) };
  const orig = JSON.stringify(st.items.map((x) => x.lines));

  const qOf = (l) => (l.per !== null ? Math.max(0, st.g + l.per) : l.q);
  const curLines = (x) => x.lines.map((l) => ({ ...l, q: qOf(l) }));
  const totalFor = (g) => {
    const save = st.g; st.g = g;
    const repl = new Map(st.items.map((x) => [x.id, curLines(x)]));
    st.g = save;
    const wi = withAuto(db.weddingItems.map((it) => (repl.has(it.id) ? { ...it, lines: repl.get(it.id) } : it)));
    return compute({ ...db, weddingItems: wi }, today).wedding.cost;
  };
  const base = totalFor(g0);

  const qHTML = (l) => (l.per !== null
    ? `<button type="button" class="hc-link on" data-link aria-label="人数に連動中。押すと数量を個別に決められます"><span>${esc(linkLabel(l.per))}</span><b class="hc-qv">${qOf(l)}</b></button>`
    : `<div class="hc-qstep"><button type="button" data-q="-1" aria-label="数量を1減らす">−</button><input class="hc-qi" inputmode="numeric" value="${l.q}" aria-label="数量"><button type="button" data-q="1" aria-label="数量を1増やす">＋</button></div><button type="button" class="hc-link" data-link aria-label="人数に連動させる">連動</button>`);
  const lineHTML = (l, i, j) => `<div class="hc-line" data-i="${i}" data-j="${j}">
      <div class="hc-l1"><span class="hc-n">${esc(l.n)}</span><b class="hc-a${lineAmount({ u: l.u, q: qOf(l) }) < 0 ? ' neg' : ''}">${yen(lineAmount({ u: l.u, q: qOf(l) }))}</b></div>
      <div class="hc-l2"><label class="hc-u"><span>単価</span><input class="hc-ui" inputmode="numeric" value="${fmtU(Number(l.u) || 0)}" aria-label="${esc(l.n)}の単価"></label><span class="hc-x">×</span><div class="hc-q">${qHTML(l)}</div></div>
    </div>`;

  const html = `<section class="fs hc-guests">
      <h3 class="fs-h">ゲストの人数</h3>
      <div class="hc-step">
        <button type="button" class="hc-btn" data-g="-1" aria-label="1人減らす">−</button>
        <label class="hc-gv"><input id="hc-g" inputmode="numeric" value="${st.g}" aria-label="ゲストの人数"><span>名</span></label>
        <button type="button" class="hc-btn" data-g="1" aria-label="1人増やす">＋</button>
      </div>
      <p class="hc-sub">新郎新婦を含めると <b id="hc-g2">${st.g + 2}</b>名</p>
      <div class="hc-per"><span>ゲストが1人増えると</span><b id="hc-per"></b></div>
    </section>
    <p class="hint muted tiny" style="margin:0 0 12px">緑の「人数」は人数に合わせて数量が変わる明細です。押すと数量を個別に決められます。サービス料と消費税は自動で計算し直します。</p>
    ${st.items.map((x, i) => `<section class="fs"><h3 class="fs-h"><span>${esc(x.name)}</span><span class="hc-isum" data-isum="${i}"></span></h3>
      <div class="hc-lines">${x.lines.map((l, j) => (shown(l) ? lineHTML(l, i, j) : '')).join('')}</div></section>`).join('')}
    <div class="hc-foot" aria-live="polite"><div><span>結婚式の見込み</span><b id="hc-total"></b></div><span id="hc-diff"></span></div>`;

  openSheet({
    title: '人数と単価',
    tall: true,
    noEnter: true,
    html,
    onMount: (root) => {
      const upd = () => {
        root.querySelector('#hc-g2').textContent = st.g + 2;
        for (const el of root.querySelectorAll('.hc-line')) {
          const l = st.items[el.dataset.i].lines[el.dataset.j];
          const a = l.u === null ? null : lineAmount({ u: l.u, q: qOf(l) });
          const ae = el.querySelector('.hc-a'); ae.textContent = a === null ? '—' : yen(a); ae.classList.toggle('neg', a < 0);
          const qv = el.querySelector('.hc-qv'); if (qv) qv.textContent = qOf(l);
        }
        st.items.forEach((x, i) => { root.querySelector(`[data-isum="${i}"]`).textContent = yen(linesSum(curLines(x).map((l) => ({ ...l, u: l.u ?? 0 })))); });
        if (st.items.some((x) => x.lines.some((l) => l.u === null))) { root.querySelector('#hc-total').textContent = '—'; return; }
        const t = totalFor(st.g);
        root.querySelector('#hc-total').textContent = yen(t);
        const d = t - base;
        const de = root.querySelector('#hc-diff');
        de.textContent = d ? `${d > 0 ? '+' : '−'}${yen(Math.abs(d))}` : '変更なし';
        de.className = d > 0 ? 'neg' : d < 0 ? 'pos' : 'muted';
        root.querySelector('#hc-per').textContent = `+${yen(totalFor(st.g + 1) - t)}（サービス料・消費税込み）`;
      };
      const setG = (g) => { st.g = Math.max(0, Math.min(MAX_GUESTS, g)); root.querySelector('#hc-g').value = st.g; upd(); };
      const lineOf = (el) => { const r = el.closest('.hc-line'); return r && { r, l: st.items[r.dataset.i].lines[r.dataset.j] }; };
      root.addEventListener('click', (e) => {
        const gb = e.target.closest('[data-g]');
        if (gb) { setG(st.g + Number(gb.dataset.g)); return; }
        const qb = e.target.closest('[data-q]');
        if (qb) { const { r, l } = lineOf(qb); l.q = Math.max(0, Math.min(999999, (l.q || 0) + Number(qb.dataset.q))); r.querySelector('.hc-qi').value = l.q; upd(); return; }
        const lb = e.target.closest('[data-link]');
        if (lb) {
          const { r, l } = lineOf(lb);
          if (l.per !== null) { l.q = qOf(l); l.per = null; } else { l.per = l.q === st.g + 2 ? 2 : 0; }
          r.querySelector('.hc-q').innerHTML = qHTML(l); upd();
        }
      });
      root.addEventListener('input', (e) => {
        if (e.target.id === 'hc-g') { const v = parseQty(e.target.value); if (v !== null && v <= MAX_GUESTS) { st.g = v; e.target.classList.remove('bad'); upd(); } else e.target.classList.add('bad'); return; }
        const x = lineOf(e.target); if (!x) return;
        if (e.target.matches('.hc-ui')) { const v = parseSigned(e.target.value); x.l.u = v; e.target.classList.toggle('bad', v === null); }
        if (e.target.matches('.hc-qi')) { const v = parseQty(e.target.value); if (v !== null) x.l.q = v; e.target.classList.toggle('bad', v === null); }
        upd();
      });
      // 単価は入力を終えたらカンマ区切りに整える
      root.addEventListener('focusout', (e) => { if (e.target.matches('.hc-ui')) { const x = lineOf(e.target); if (x && x.l.u !== null) e.target.value = fmtU(x.l.u); } });
      upd();
    },
    onSave: (root) => {
      const bad = root.querySelector('.bad');
      if (bad) { toast('数字になっていない欄があります'); bad.focus(); return false; }
      const next = st.items.map((x) => curLines(x));
      const changedLines = JSON.stringify(next) !== orig;
      if (!changedLines && st.g === g0) return true;
      const before = A.ctx().c.wedding.cost;
      A.store.transact((t) => {
        st.items.forEach((x, i) => {
          const was = JSON.stringify(items[i].lines.map((l) => ({ ...l, per: linkOf(l, g0) })));
          if (JSON.stringify(next[i]) === was) return;
          t.patch('weddingItems', x.id, linesPatch(A.store.get('weddingItems', x.id), next[i], today));
        });
        if (st.g !== g0) t.patch('settings', 'main', { guestPlan: st.g });
      }, { label: '人数と単価' });
      const after = A.ctx().c.wedding.cost;
      toast(after !== before ? `保存しました（見込み ${yen(before)} → ${yen(after)}）` : '保存しました');
      return true;
    },
  });
}
