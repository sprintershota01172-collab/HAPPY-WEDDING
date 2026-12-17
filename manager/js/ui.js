// 画面の共通部品: エスケープ、シート、トースト、フォーム
import { parseAmount, parseRate, CURRENCIES } from './money.js';
import { isISODate } from './model.js';

export const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
export const attr = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== false).map(([k, v]) => (v === true ? k : `${k}="${esc(v)}"`)).join(' ');

// ---------- トースト ----------
let toastTimer = 0;
export function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), 2200);
}

// ---------- シート ----------
let sheetCtl = null; let current = null;
export function initSheet() {
  sheetCtl = window.Kit.sheet('#sheet', { scrim: '#scrim', app: '#app', onClose() { const c = current; current = null; $('#sheet').classList.remove('tall'); if (c?.onClose) c.onClose(); } });
  $('#sheet-save').addEventListener('click', () => {
    if (!current?.onSave) return;
    const ok = current.onSave($('#sheet-body'));
    if (ok !== false) closeSheet();
  });
  $('#sheet-body').addEventListener('focusout', () => setTimeout(() => { if (refreshLater && !typingInSheet()) refreshSheet(); }, 0));
  $('#sheet-body').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.target.matches('input:not([type=file])') && current?.onSave && !current.noEnter) {
      e.preventDefault(); $('#sheet-save').click();
    }
  });
}
// opt: { title, html, onSave, saveLabel, tall, live: () => html, onMount, onClose, focus }
export function openSheet(opt) {
  const wasOpen = sheetCtl.isOpen;
  current = opt;
  $('#sheet-title').textContent = opt.title || '';
  const save = $('#sheet-save');
  save.hidden = !opt.onSave; save.textContent = opt.saveLabel || '保存';
  $('#sheet-cancel').textContent = opt.onSave ? 'キャンセル' : '閉じる';
  $('#sheet').classList.toggle('tall', !!opt.tall);
  const body = $('#sheet-body');
  body.innerHTML = opt.live ? opt.live() : opt.html;
  body.scrollTop = 0;
  bindForm(body);
  if (opt.onMount) opt.onMount(body);
  if (!wasOpen) sheetCtl.open({ focus: opt.focus ? '#sheet-body ' + opt.focus : null });
  else if (opt.focus) { const f = $('#sheet-body ' + opt.focus); if (f) f.focus({ preventScroll: true }); }
}
export function closeSheet() { if (sheetCtl?.isOpen) sheetCtl.close(); }
export function sheetOpen() { return !!sheetCtl?.isOpen; }
// シートの中で入力している間は作り直さない（欄が消えてキーボードが閉じ、開き直すのを防ぐ）。欄を離れたら作り直す
let refreshLater = false;
const typingInSheet = () => { const a = document.activeElement; return !!a && $('#sheet-body').contains(a) && a.matches('input, textarea, select'); };
export function refreshSheet() {
  if (!current?.live || !sheetCtl.isOpen) return;
  if (typingInSheet()) { refreshLater = true; return; }
  refreshLater = false;
  const body = $('#sheet-body'); const top = body.scrollTop;
  body.innerHTML = current.live(); bindForm(body); if (current.onMount) current.onMount(body); body.scrollTop = top;
}
export function currentSheet() { return current; }

export function undo(msg, restore) { window.Kit.undo(msg, restore); }

// ---------- フォーム ----------
// field: { k, t, label, req, opts, ph, hint, full, more, dec, cur(通貨キー), min }
export function fieldsHTML(fields, v = {}) {
  const main = fields.filter((f) => !f.more);
  const more = fields.filter((f) => f.more);
  const g = (list) => `<div class="fgrid">${list.map((f) => fieldHTML(f, v)).join('')}</div>`;
  return `<div class="form">${g(main)}${more.length ? `<details class="more"${more.some((f) => has(v[f.k])) ? '' : ''}><summary>詳細（任意）</summary>${g(more)}</details>` : ''}</div>`;
}
const has = (x) => x !== null && x !== undefined && x !== '' && !(Array.isArray(x) && !x.length) && x !== false;

function fieldHTML(f, v) {
  const out = fieldInner(f, v);
  return f.show ? out.replace('<div class="', `<div data-show="${esc(f.show)}" class="`) : out;
}
function fieldInner(f, v) {
  const val = v[f.k];
  const id = 'f-' + f.k;
  const cls = 'field' + (f.full || ['textarea', 'chips', 'toggle', 'html'].includes(f.t) ? ' full' : '');
  const label = `<label for="${id}">${esc(f.label)}${f.req ? '' : f.t === 'toggle' || f.t === 'html' ? '' : ''}${f.aside ? `<span class="muted">${f.aside}</span>` : ''}</label>`;
  const hint = f.hint ? `<span class="hint">${f.hint}</span>` : '';
  const err = `<span class="err" data-err="${f.k}" hidden></span>`;
  switch (f.t) {
    case 'html': return `<div class="${cls}">${f.html}</div>`;
    case 'textarea': return `<div class="${cls}">${label}<textarea id="${id}" data-k="${f.k}" placeholder="${esc(f.ph || '')}">${esc(val ?? '')}</textarea>${hint}${err}</div>`;
    case 'select': return `<div class="${cls}">${label}<select id="${id}" data-k="${f.k}">${(f.opts || []).map(([ov, ol]) => `<option value="${esc(ov)}"${String(ov) === String(val ?? '') ? ' selected' : ''}>${esc(ol)}</option>`).join('')}</select>${hint}${err}</div>`;
    case 'chips': return `<div class="${cls}"><span class="lbl">${esc(f.label)}</span><div class="chips" role="group" aria-label="${esc(f.label)}">${(f.opts || []).map(([ov, ol]) => `<button type="button" data-chip="${f.k}" data-v="${esc(ov)}" aria-pressed="${String(ov) === String(val ?? '')}">${esc(ol)}</button>`).join('')}</div><input type="hidden" data-k="${f.k}" value="${esc(val ?? '')}">${hint}${err}</div>`;
    case 'toggle': return `<div class="${cls}"><label class="toggle" for="${id}"><span>${esc(f.label)}${f.hint ? `<br><span class="hint">${f.hint}</span>` : ''}</span><input type="checkbox" role="switch" id="${id}" data-k="${f.k}"${val ? ' checked' : ''}></label>${err}</div>`;
    case 'date': return `<div class="${cls}">${label}<input type="date" id="${id}" data-k="${f.k}" value="${esc(val || '')}">${hint}${err}</div>`;
    case 'rate': return `<div class="${cls}">${label}<input id="${id}" data-k="${f.k}" inputmode="decimal" enterkeyhint="done" autocomplete="off" class="amount" value="${esc(val ?? '')}" placeholder="${esc(f.ph || '例 150.25')}">${hint}${err}</div>`;
    case 'amount': return `<div class="${cls}">${label}<input id="${id}" data-k="${f.k}" inputmode="decimal" enterkeyhint="done" autocomplete="off" class="amount" value="${val === null || val === undefined || val === '' ? '' : esc(Number(val).toLocaleString('ja-JP', { maximumFractionDigits: f.dec || 0 }))}" placeholder="${esc(f.ph || '¥0')}">${hint}${err}</div>`;
    case 'money': {
      const cur = v[f.cur] || 'JPY';
      const dec = CURRENCIES[cur]?.dec ?? 2;
      return `<div class="${cls}">${label}<div class="money"><input id="${id}" data-k="${f.k}" data-money="${f.cur}" inputmode="decimal" enterkeyhint="done" autocomplete="off" class="amount" value="${val === null || val === undefined || val === '' ? '' : esc(Number(val).toLocaleString('en-US', { maximumFractionDigits: dec }))}" placeholder="0"><select data-k="${f.cur}" aria-label="通貨">${Object.entries(CURRENCIES).map(([c, o]) => `<option value="${c}"${c === cur ? ' selected' : ''}>${c} ${o.sym}</option>`).join('')}</select></div>${hint}${err}</div>`;
    }
    case 'number': return `<div class="${cls}">${label}<input id="${id}" data-k="${f.k}" inputmode="numeric" enterkeyhint="done" autocomplete="off" value="${esc(val ?? '')}" placeholder="${esc(f.ph || '')}">${hint}${err}</div>`;
    default: return `<div class="${cls}">${label}<input id="${id}" data-k="${f.k}" type="text" enterkeyhint="done" autocomplete="off" value="${esc(val ?? '')}" placeholder="${esc(f.ph || '')}" maxlength="${f.max || 80}">${hint}${err}</div>`;
  }
}

// data-show="status=paid|planned" / "cur!=JPY" / "received=true" を評価して表示を切り替える
function applyShow(root) {
  root.querySelectorAll('[data-show]').forEach((el) => {
    const ok = el.dataset.show.split('&').every((cond) => {
      const m = cond.match(/^(\w+)(!?=)(.*)$/); if (!m) return true;
      const input = root.querySelector(`[data-k="${m[1]}"]`);
      const val = input ? (input.type === 'checkbox' ? String(input.checked) : input.value) : '';
      const hit = m[3].split('|').includes(val);
      return m[2] === '=' ? hit : !hit;
    });
    el.hidden = !ok;
  });
}
export function bindForm(root) {
  if (root.querySelector('[data-show]')) { applyShow(root); if (root._showBound) return bindChips(root); root._showBound = true; root.addEventListener('change', () => applyShow(root)); root.addEventListener('input', () => applyShow(root)); }
  bindChips(root);
}
function bindChips(root) {
  root.querySelectorAll('[data-chip]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.chip;
    root.querySelectorAll(`[data-chip="${k}"]`).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    const input = root.querySelector(`input[type=hidden][data-k="${k}"]`);
    input.value = b.dataset.v; input.dispatchEvent(new Event('change', { bubbles: true }));
  }));
}

// 値を読み、検査する。戻り値 { ok, v, errors }
export function readFields(root, fields) {
  const v = {}; const errors = {};
  const el = (k) => root.querySelector(`[data-k="${k}"]`);
  for (const f of fields) {
    if (f.t === 'html') continue;
    const input = el(f.k);
    if (!input) continue;
    if (input.closest('[data-show][hidden]')) { v[f.k] = undefined; continue; }
    const raw = input.value;
    switch (f.t) {
      case 'toggle': v[f.k] = input.checked; break;
      case 'amount': {
        if (!String(raw).trim()) { v[f.k] = null; break; }
        const n = parseAmount(raw, { decimals: f.dec || 0 });
        if (n === null) errors[f.k] = '金額を数字で入力してください（例 50000、5万）'; else v[f.k] = n;
        break;
      }
      case 'money': {
        const cur = el(f.cur)?.value || 'JPY';
        v[f.cur] = cur;
        if (!String(raw).trim()) { v[f.k] = null; break; }
        const n = parseAmount(raw, { decimals: CURRENCIES[cur]?.dec ?? 2 });
        if (n === null) errors[f.k] = '金額を数字で入力してください'; else v[f.k] = n;
        break;
      }
      case 'rate': {
        if (!String(raw).trim()) { v[f.k] = null; break; }
        const n = parseRate(raw);
        if (n === null) errors[f.k] = 'レートを数字で入力してください（例 150.25）'; else v[f.k] = n;
        break;
      }
      case 'number': {
        if (!String(raw).trim()) { v[f.k] = null; break; }
        const n = parseAmount(raw);
        if (n === null || n > 100000) errors[f.k] = '数字で入力してください'; else v[f.k] = n;
        break;
      }
      case 'date':
        if (raw && !isISODate(raw)) errors[f.k] = '日付が正しくありません';
        v[f.k] = raw || '';
        break;
      default: v[f.k] = String(raw ?? '').trim();
    }
    if (f.req && !errors[f.k] && (v[f.k] === null || v[f.k] === '' || v[f.k] === undefined)) errors[f.k] = `${f.label}を入力してください`;
    if (f.min !== undefined && !errors[f.k] && v[f.k] !== null && v[f.k] < f.min) errors[f.k] = `${f.min}以上で入力してください`;
    if (f.pos && !errors[f.k] && v[f.k] !== null && !(v[f.k] > 0)) errors[f.k] = '0より大きい金額を入力してください';
  }
  return { ok: !Object.keys(errors).length, v, errors };
}

export function showErrors(root, errors) {
  root.querySelectorAll('.field.invalid').forEach((x) => x.classList.remove('invalid'));
  root.querySelectorAll('[data-err]').forEach((x) => { x.hidden = true; x.textContent = ''; });
  let first = null;
  for (const [k, msg] of Object.entries(errors)) {
    const e = root.querySelector(`[data-err="${k}"]`);
    if (!e) continue;
    e.textContent = msg; e.hidden = false;
    const field = e.closest('.field'); field.classList.add('invalid');
    const det = field.closest('details'); if (det) det.open = true;
    if (!first) first = field;
  }
  if (first) {
    first.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const input = first.querySelector('input:not([type=hidden]),select,textarea');
    if (input) input.focus({ preventScroll: true });
    toast(Object.values(errors)[0]);
  }
  return !first;
}

export function validate(root, fields, extra) {
  const r = readFields(root, fields);
  if (r.ok && extra) Object.assign(r.errors, extra(r.v) || {});
  r.ok = !Object.keys(r.errors).length;
  showErrors(root, r.errors);
  return r;
}
