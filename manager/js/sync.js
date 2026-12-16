import { mergeRecord } from './store.js';

// 同期エンジン。保存先（Firestore など）とは backend で切り離す。
// backend: { subscribe(onEntries, onError) -> unsubscribe, write(key, rec) -> Promise, readFile?, writeFile? }
// onEntries(entries, { initial }) の entries は [{ col, rec }]

export class SyncEngine {
  constructor(store, backend, { onStatus = () => {}, isOnline = () => true } = {}) {
    this.store = store; this.backend = backend; this.onStatus = onStatus; this.isOnline = isOnline;
    this.flushing = false; this.again = false; this.ready = false; this.unsub = null; this.failed = new Map();
    this.status = 'idle';
  }

  setStatus(s) { if (s !== this.status) { this.status = s; this.onStatus(s); } }

  start() {
    this.store.transport = this;
    this.setStatus('connecting');
    this.unsub = this.backend.subscribe((entries, { initial } = {}) => {
      const remoteKeys = new Set(entries.map((e) => e.col + '/' + e.rec.id));
      this.store.applyRemoteBatch(entries);
      if (initial && !this.ready) {
        this.ready = true;
        this.store.markAllDirtyExcept(remoteKeys);
      }
      this.flush();
    }, (err) => { this.setStatus('error'); this.lastError = err; });
    return this;
  }

  stop() { if (this.unsub) this.unsub(); this.unsub = null; if (this.store.transport === this) this.store.transport = null; this.setStatus('idle'); }

  pending() { return this.store.takeDirty().length; }

  async flush() {
    if (!this.ready) return;
    if (this.flushing) { this.again = true; return; }
    if (!this.isOnline()) { this.setStatus('offline'); return; }
    this.flushing = true;
    try {
      do {
        this.again = false;
        const keys = this.store.takeDirty();
        if (keys.length) this.setStatus('sending');
        for (const key of keys) {
          const [col, id] = key.split('/');
          const rec = this.store.raw(col, id);
          if (!rec) { this.store.dirty.delete(key); continue; }
          const sent = JSON.parse(JSON.stringify(rec));
          try {
            await this.backend.write(key, sent);
            this.failed.delete(key);
            this.store.markClean(key, sent);
          } catch (err) {
            if (err && (err.code === 'permission-denied' || err.code === 'invalid-argument')) { this.failed.set(key, err); continue; }
            throw err;
          }
        }
      } while (this.again);
      this.setStatus(this.failed.size ? 'error' : 'synced');
    } catch (err) {
      this.lastError = err;
      this.setStatus(this.isOnline() ? 'error' : 'offline');
    } finally {
      this.flushing = false;
    }
  }
}

// テスト・同じ端末内用のメモリ上のサーバー（Firestore と同じ「上書き＋変更通知」の性質）
export class MemoryServer {
  constructor() { this.docs = new Map(); this.subs = new Set(); this.down = false; }
  backend() {
    const server = this;
    return {
      subscribe(onEntries) {
        const sub = { onEntries };
        server.subs.add(sub);
        queueMicrotask(() => onEntries([...server.docs.entries()].map(([k, rec]) => ({ col: k.split('/')[0], rec: JSON.parse(JSON.stringify(rec)) })), { initial: true }));
        return () => server.subs.delete(sub);
      },
      async write(key, rec) {
        if (server.down) { const e = new Error('offline'); e.code = 'unavailable'; throw e; }
        const cur = server.docs.get(key);
        const merged = cur ? mergeRecord(cur, rec) : JSON.parse(JSON.stringify(rec));
        server.docs.set(key, merged);
        const entry = [{ col: key.split('/')[0], rec: JSON.parse(JSON.stringify(merged)) }];
        for (const s of server.subs) queueMicrotask(() => s.onEntries(entry, { initial: false }));
      },
    };
  }
}
