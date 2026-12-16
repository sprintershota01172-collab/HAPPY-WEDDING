// Firebase（匿名認証＋Firestore）の保存先。SDK は使うときだけ読み込む。
import { mergeRecord } from './store.js';
const SDK = 'https://www.gstatic.com/firebasejs/10.12.5/';
const ROOT = 'hwm';

export function isRoomCode(s) { return /^[a-f0-9]{48}$/.test(String(s || '')); }
export function newRoomCode() {
  const b = new Uint8Array(24); crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export async function firestoreBackend(config, room) {
  if (!config?.apiKey || !config?.projectId || !config?.appId) throw new Error('Firebase の apiKey・projectId・appId を入力してください');
  if (!isRoomCode(room)) throw new Error('共有コードは48文字の英数字です');
  const [fa, auth, fs] = await Promise.all([
    import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-firestore.js'),
  ]);
  const name = 'hwm-' + config.projectId;
  const app = fa.getApps().find((a) => a.name === name) || fa.initializeApp(config, name);
  await auth.signInAnonymously(auth.getAuth(app));
  const db = fs.getFirestore(app);
  const recs = fs.collection(db, ROOT, room, 'r');
  const docId = (key) => key.replace('/', '__');
  return {
    subscribe(onEntries, onError) {
      let first = true;
      return fs.onSnapshot(recs, (snap) => {
        const entries = [];
        for (const ch of snap.docChanges()) {
          if (ch.type === 'removed') continue;
          const d = ch.doc.data();
          if (ch.doc.metadata.hasPendingWrites) continue;
          try { entries.push({ col: d.c, rec: JSON.parse(d.d) }); } catch { /* 壊れたドキュメントは無視 */ }
        }
        onEntries(entries, { initial: first });
        first = false;
      }, onError);
    },
    async write(key, rec) {
      // サーバー上の版とフィールド単位で統合してから書く（古い版で上書きしない）
      const [c] = key.split('/');
      const ref = fs.doc(recs, docId(key));
      await fs.runTransaction(db, async (tx) => {
        const cur = await tx.get(ref);
        let merged = rec;
        if (cur.exists()) { try { merged = mergeRecord(JSON.parse(cur.data().d), rec); } catch { merged = rec; } }
        tx.set(ref, { c, i: rec.id, d: JSON.stringify(merged), u: Date.now() });
      });
    },
    async writeFile(id, meta, dataURL) {
      await fs.setDoc(fs.doc(db, ROOT, room, 'f', id), { n: meta.name || '', t: meta.type || '', d: dataURL, u: Date.now() });
    },
    async readFile(id) {
      const s = await fs.getDoc(fs.doc(db, ROOT, room, 'f', id));
      return s.exists() ? s.data().d : null;
    },
  };
}
