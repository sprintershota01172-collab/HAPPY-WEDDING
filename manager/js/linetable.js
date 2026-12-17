// 見積もりの明細一覧：全項目を「内容・単価・数量・合計」の表で並べ、単価と数量を変えるとその場で金額が変わる
import { esc, openSheet, toast } from './ui.js';
import { yen } from './money.js';
import { compute } from './calc.js';
import { withAuto } from './store.js';
import { todayISO } from './model.js';
import { lineAmount, linesSum, hasLines, linesPatch, parseSigned, parseQty } from './lines.js';

let A = null;
export function initLineTable(app) { A = app; }

const has = (v) => v !== null && v !== undefined && v !== '';
const fmtU = (u) => (u < 0 ? '-' : '') + Math.abs(u).toLocaleString('ja-JP');

// 結婚式タブに出す入口
export function lineTableCard(db) {
  if (!db.weddingItems.length) return '';
  return `<button class="lt-card" data-act="line-table">
    <span class="lt-card-main"><span class="lt-card-t">明細の一覧（単価・数量）</span><span class="lt-card-s">数字を変えると金額がすぐ変わります</span></span>
    <svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
  </button>`;
}

export function openLineTable() {
  const db = A.ctx().db;
  const today = todayISO();
  const all = db.weddingItems;
  if (!all.length) { toast('費用項目がまだありません'); return; }
  // 明細がない項目は「項目名 × 1」の1行として出す（変えたときだけ明細として保存）
  const groups = all.filter((it) => !it.auto).map((it) => ({
    it,
    fixed: has(it.final),
    rows: hasLines(it) ? it.lines.map((l) => ({ ...l })) : [{ n: it.name, u: Number(has(it.latest) ? it.latest : it.initial) || 0, q: 1, note: '', svc: false, solo: true }],
  }));
  const autos = all.filter((it) => it.auto);
  const sig = (g) => JSON.stringify(g.rows.map((r) => [r.u, r.q]));
  const orig = groups.map(sig);

  const linesOf = (g) => g.rows.map(({ solo, ...l }) => l);
  const dbWith = () => {
    const repl = new Map(groups.map((g, i) => [g.it.id, sig(g) === orig[i] ? null : g]));
    const wi = withAuto(all.map((it) => { const g = repl.get(it.id); return g ? { ...it, lines: linesOf(g), latest: null } : it; }));
    return { ...db, weddingItems: wi };
  };
  const base = A.ctx().c.wedding.cost;

  const row = (r, gi, ri, fixed) => `<div class="lt-row">
      <span class="lt-n">${esc(r.n)}</span>
      <input class="lt-u" data-g="${gi}" data-r="${ri}" inputmode="numeric" value="${fmtU(Number(r.u) || 0)}" aria-label="${esc(r.n)}の単価"${fixed ? ' disabled' : ''}>
      <input class="lt-q" data-g="${gi}" data-r="${ri}" inputmode="numeric" value="${Number(r.q) || 0}" aria-label="${esc(r.n)}の数量"${fixed ? ' disabled' : ''}>
      <b class="lt-a" id="lt-a-${gi}-${ri}"></b>
    </div>`;
  const html = `<div class="lt">
    <div class="lt-head"><span>内容</span><span>単価</span><span>数量</span><span>合計</span></div>
    ${groups.map((g, gi) => `<div class="lt-group">
      <div class="lt-gh"><span>${esc(g.it.name)}${g.fixed ? ' <span class="chip">確定</span>' : ''}</span><b id="lt-g-${gi}"></b></div>
      ${g.rows.map((r, ri) => row(r, gi, ri, g.fixed)).join('')}
    </div>`).join('')}
    ${autos.length ? `<div class="lt-group"><div class="lt-gh"><span>自動計算</span></div>
      ${autos.map((a) => `<div class="lt-row lt-auto"><span class="lt-n">${esc(a.name)}</span><span class="lt-c">${esc(a.auto.rate)}%</span><span class="lt-c">—</span><b class="lt-a" id="lt-auto-${esc(a.id)}"></b></div>`).join('')}
    </div>` : ''}
  </div>
  <div class="lt-foot" aria-live="polite"><div><span>結婚式の合計（見込み）</span><b id="lt-total"></b></div><span id="lt-diff"></span></div>`;

  openSheet({
    title: '明細の一覧',
    tall: true,
    noEnter: true,
    html,
    onMount: (root) => {
      const upd = () => {
        groups.forEach((g, gi) => {
          g.rows.forEach((r, ri) => {
            const el = root.querySelector(`#lt-a-${gi}-${ri}`);
            const ok = r.u !== null && r.q !== null;
            const a = ok ? lineAmount(r) : null;
            el.textContent = a === null ? '—' : yen(a); el.classList.toggle('neg', a < 0);
          });
          const ok = g.rows.every((r) => r.u !== null && r.q !== null);
          root.querySelector(`#lt-g-${gi}`).textContent = g.fixed ? yen(g.it.final) : ok ? yen(linesSum(g.rows)) : '—';
        });
        const bad = groups.some((g) => g.rows.some((r) => r.u === null || r.q === null));
        if (bad) { root.querySelector('#lt-total').textContent = '—'; root.querySelector('#lt-diff').textContent = ''; return; }
        const d2 = dbWith();
        for (const a of d2.weddingItems.filter((x) => x.auto)) { const el = root.querySelector(`#lt-auto-${CSS.escape(a.id)}`); if (el) el.textContent = yen(has(a.final) ? a.final : a._auto ?? 0); }
        const t = compute(d2, today).wedding.cost;
        root.querySelector('#lt-total').textContent = yen(t);
        const d = t - base; const de = root.querySelector('#lt-diff');
        de.textContent = d ? `${d > 0 ? '+' : '−'}${yen(Math.abs(d))}` : '変更なし';
        de.className = d > 0 ? 'neg' : d < 0 ? 'pos' : 'muted';
      };
      root.addEventListener('input', (e) => {
        const t = e.target; if (!t.dataset.g) return;
        const r = groups[t.dataset.g].rows[t.dataset.r];
        if (t.matches('.lt-u')) r.u = parseSigned(t.value);
        else r.q = parseQty(t.value);
        t.classList.toggle('bad', (t.matches('.lt-u') ? r.u : r.q) === null);
        upd();
      });
      // 単価は入力を終えたらカンマ区切りに整える
      root.addEventListener('focusout', (e) => { const t = e.target; if (t.matches('.lt-u')) { const r = groups[t.dataset.g].rows[t.dataset.r]; if (r.u !== null) t.value = fmtU(r.u); } });
      upd();
    },
    onSave: (root) => {
      const bad = root.querySelector('.bad');
      if (bad) { toast('数字になっていない欄があります'); bad.focus(); return false; }
      const changed = groups.filter((g, i) => sig(g) !== orig[i]);
      if (!changed.length) return true;
      const before = A.ctx().c.wedding.cost;
      A.store.transact((t) => {
        for (const g of changed) t.patch('weddingItems', g.it.id, linesPatch(A.store.get('weddingItems', g.it.id), linesOf(g), today));
      }, { label: '明細の一覧' });
      const after = A.ctx().c.wedding.cost;
      toast(after !== before ? `保存しました（合計 ${yen(before)} → ${yen(after)}）` : '保存しました');
      return true;
    },
  });
}
