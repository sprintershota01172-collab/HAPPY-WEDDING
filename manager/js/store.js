// 端末内のデータ置き場。フィールド単位の時刻を持ち、2台の変更を後勝ちで統合する。
import { COLLECTIONS, seedData, SEED_CLOCK } from './model.js';
import { autoAmounts } from './lines.js';

export function makeClock(deviceId, now = () => Date.now()) {
  let last = 0;
  return {
    next() {
      const t = Math.max(now(), last + 1);
      last = t;
      return String(t).padStart(15, '0') + '-' + deviceId;
    },
    observe(clock) {
      const t = Number(String(clock).slice(0, 15));
      if (t > last && t < now() + 86400000) last = t;
    },
  };
}

const META = new Set(['id', '_t']);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 2つの版をフィールド単位で統合。新しい時刻の値が勝つ
export function mergeRecord(a, b) {
  if (!a) return clone(b);
  if (!b) return clone(a);
  const out = { id: a.id, _t: {} };
  const keys = new Set([...Object.keys(a._t || {}), ...Object.keys(b._t || {})]);
  for (const k of keys) {
    const ta = a._t?.[k] || ''; const tb = b._t?.[k] || '';
    const win = tb > ta ? b : a;
    out._t[k] = tb > ta ? tb : ta;
    out[k] = clone(win[k]);
  }
  for (const k of Object.keys(a)) if (!META.has(k) && !(k in out)) out[k] = clone(a[k]);
  for (const k of Object.keys(b)) if (!META.has(k) && !(k in out)) out[k] = clone(b[k]);
  return out;
}
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

export function emptyDB() { return Object.fromEntries(COLLECTIONS.map((c) => [c, {}])); }

// storage: { get(key), set(key, value) } — ブラウザでは localStorage
export class Store {
  constructor({ storage, key = 'hwm_data_v1', deviceId, now } = {}) {
    this.storage = storage; this.key = key; this.deviceId = deviceId;
    this.clock = makeClock(deviceId, now);
    this.listeners = new Set();
    this.dirty = new Set(); // 送信待ち "col/id"
    this.transport = null;
    this.load();
  }

  load() {
    let raw = null;
    try { raw = JSON.parse(this.storage.get(this.key) || 'null'); } catch { raw = null; }
    if (raw && raw.data) {
      this.data = emptyDB();
      for (const c of COLLECTIONS) this.data[c] = raw.data[c] || {};
      this.dirty = new Set(raw.dirty || []);
      this.fresh = false;
    } else {
      this.data = emptyDB();
      const seed = seedData();
      for (const c of COLLECTIONS) for (const r of seed[c]) this.data[c][r.id] = r;
      this.fresh = true;
      this.persist();
    }
  }

  persist() {
    const payload = JSON.stringify({ v: 1, savedAt: Date.now(), data: this.data, dirty: [...this.dirty] });
    this.storage.set(this.key, payload);
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(info) { for (const fn of this.listeners) fn(info); }

  // 画面用: 削除されていないレコードの配列
  list(col) { return Object.values(this.data[col]).filter((r) => !r._del).map(strip); }
  get(col, id) { const r = this.data[col][id]; return r && !r._del ? strip(r) : null; }
  raw(col, id) { return this.data[col][id] || null; }

  // まとめて変更（1回の保存・1回の通知）
  transact(fn, info = {}) {
    const changed = [];
    const api = {
      put: (col, rec) => { this._put(col, rec, changed); return rec.id; },
      patch: (col, id, patch) => this._patch(col, id, patch, changed),
      remove: (col, id) => this._patch(col, id, { _del: true }, changed),
      restore: (col, id) => this._patch(col, id, { _del: false }, changed),
    };
    fn(api);
    if (!changed.length) return changed;
    for (const k of changed) this.dirty.add(k);
    this.persist();
    this.emit({ ...info, changed, source: 'local' });
    if (this.transport) this.transport.flush();
    return changed;
  }
  put(col, rec, info) { return this.transact((t) => t.put(col, rec), info); }
  patch(col, id, patch, info) { return this.transact((t) => t.patch(col, id, patch), info); }
  remove(col, id, info) { return this.transact((t) => t.remove(col, id), info); }

  _put(col, rec, changed) {
    if (!COLLECTIONS.includes(col)) throw new Error('unknown collection ' + col);
    if (!rec.id) rec.id = newId();
    const cur = this.data[col][rec.id];
    if (cur) return this._patch(col, rec.id, { ...rec, _del: false }, changed);
    const t = this.clock.next();
    const r = { ...clone(rec), _del: false, _t: {} };
    delete r._t; r._t = {};
    for (const k of Object.keys(r)) if (!META.has(k)) r._t[k] = t;
    this.data[col][rec.id] = r;
    changed.push(col + '/' + rec.id);
  }
  _patch(col, id, patch, changed) {
    const cur = this.data[col][id];
    if (!cur) return;
    let touched = false;
    for (const [k, v] of Object.entries(patch)) {
      if (META.has(k)) continue;
      if (same(cur[k], v)) continue;
      cur[k] = clone(v);
      cur._t = cur._t || {};
      cur._t[k] = this.clock.next();
      touched = true;
    }
    if (touched) changed.push(col + '/' + id);
  }

  // ---- 同期で使う ----
  // リモートの版を統合する。戻り値: { localChanged, needsPush }
  applyRemote(col, remote) {
    if (!COLLECTIONS.includes(col) || !remote?.id) return { localChanged: false, needsPush: false };
    for (const t of Object.values(remote._t || {})) this.clock.observe(t);
    const cur = this.data[col][remote.id];
    const merged = mergeRecord(cur, remote);
    const localChanged = !same(norm(cur), norm(merged));
    const needsPush = !same(norm(remote), norm(merged));
    if (localChanged) this.data[col][remote.id] = merged;
    if (needsPush) this.dirty.add(col + '/' + remote.id);
    return { localChanged, needsPush };
  }
  applyRemoteBatch(entries) {
    let changed = false; let push = false;
    for (const { col, rec } of entries) {
      const r = this.applyRemote(col, rec);
      changed = changed || r.localChanged; push = push || r.needsPush;
    }
    if (changed || push) this.persist();
    if (changed) this.emit({ source: 'remote' });
    return { changed, push };
  }
  // 初回接続: リモートにない／古いレコードをすべて送信待ちに
  markAllDirtyExcept(remoteKeys) {
    for (const c of COLLECTIONS) for (const id of Object.keys(this.data[c])) {
      const k = c + '/' + id;
      if (!remoteKeys.has(k)) {
        // 変更していない初期データは、相手にも同じものがあるので送らなくてよい（送っても害はない）
        const r = this.data[c][id];
        const onlySeed = Object.values(r._t || {}).every((t) => t === SEED_CLOCK);
        if (!onlySeed) this.dirty.add(k);
      }
    }
    this.persist();
  }
  takeDirty() { return [...this.dirty]; }
  markClean(key, sentRecord) {
    const [col, id] = key.split('/');
    const cur = this.data[col]?.[id];
    if (cur && same(norm(cur), norm(sentRecord))) { this.dirty.delete(key); this.persist(); }
  }

  // ---- バックアップ・復元 ----
  exportJSON() { return { app: 'wedding-honeymoon-manager', v: 1, exportedAt: new Date().toISOString(), data: this.data }; }
  importJSON(obj, { replace = true } = {}) {
    if (!obj || obj.app !== 'wedding-honeymoon-manager' || !obj.data) throw new Error('このアプリのバックアップファイルではありません');
    if (replace) {
      // 置き換えでも同期相手に伝わるよう、取り込んだ内容を新しい時刻で書き直す
      const next = emptyDB();
      for (const c of COLLECTIONS) for (const [id, r] of Object.entries(obj.data[c] || {})) {
        const t = this.clock.next(); const rec = { ...r, _t: {} };
        for (const k of Object.keys(rec)) if (!META.has(k)) rec._t[k] = t;
        next[c][id] = rec; this.dirty.add(c + '/' + id);
      }
      // 取り込み元にない今のレコードは削除扱い
      for (const c of COLLECTIONS) for (const id of Object.keys(this.data[c])) {
        if (!next[c][id]) { const r = this.data[c][id]; r._del = true; r._t = { ...(r._t || {}), _del: this.clock.next() }; next[c][id] = r; this.dirty.add(c + '/' + id); }
      }
      this.data = next;
    } else {
      for (const c of COLLECTIONS) for (const r of Object.values(obj.data[c] || {})) this.applyRemote(c, r);
    }
    this.persist();
    this.emit({ source: 'import' });
  }
  resetToSeed() {
    const seed = seedData();
    const keep = emptyDB();
    for (const c of COLLECTIONS) for (const r of seed[c]) keep[c][r.id] = r;
    this.importJSON({ app: 'wedding-honeymoon-manager', data: keep }, { replace: true });
  }
}

function strip(r) { const o = { ...r }; delete o._t; delete o._del; return o; }
function norm(r) { if (!r) return null; const o = {}; for (const k of Object.keys(r).sort()) o[k] = r[k]; if (o._t) { const t = {}; for (const k of Object.keys(o._t).sort()) t[k] = o._t[k]; o._t = t; } return o; }

export function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

// 自動計算の項目（サービス料・消費税）に、同じ見積書の明細から計算した額を付ける（保存はしない）
export function withAuto(items) {
  const groups = new Map();
  for (const it of items) if (it.est) { if (!groups.has(it.est)) groups.set(it.est, []); groups.get(it.est).push(it); }
  const amt = {};
  for (const g of groups.values()) if (g.some((x) => x.auto)) Object.assign(amt, autoAmounts(g).out);
  return items.map((it) => (it.auto && amt[it.id] !== undefined ? { ...it, _auto: amt[it.id] } : it));
}

// 画面と計算に渡す形（配列＋設定オブジェクト）
export function snapshot(store) {
  const rates = {};
  for (const r of store.list('rates')) rates[r.id] = Number(r.rate) || 0;
  return {
    settings: store.get('settings', 'main') || {},
    trip: store.get('trip', 'main') || {},
    rates,
    rateRecords: store.list('rates'),
    weddingItems: withAuto(store.list('weddingItems')),
    tripItems: store.list('tripItems'),
    payments: store.list('payments'),
    accounts: store.list('accounts'),
    incomes: store.list('incomes'),
    transfers: store.list('transfers'),
    guests: store.list('guests'),
    days: store.list('days'),
    files: store.list('files'),
    priceLog: store.list('priceLog'),
    extras: store.list('extras'),
  };
}
