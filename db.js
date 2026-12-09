// Almacenamiento local (IndexedDB). Todo vive solo en este teléfono.
const DB_NAME = 'fitcal';
const STORE = 'kv';
let dbp;

function open() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    const res = fn(store);
    t.oncomplete = () => resolve(res && 'result' in res ? res.result : res);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const get = (k) => tx('readonly', (s) => s.get(k));
export const set = (k, v) => tx('readwrite', (s) => { s.put(v, k); });
export const del = (k) => tx('readwrite', (s) => { s.delete(k); });
export const clear = () => tx('readwrite', (s) => { s.clear(); });

export async function all() {
  const db = await open();
  return new Promise((resolve, reject) => {
    const out = {};
    const t = db.transaction(STORE, 'readonly');
    const req = t.objectStore(STORE).openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (c) { out[c.key] = c.value; c.continue(); } else resolve(out);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function setMany(obj) {
  return tx('readwrite', (s) => { for (const [k, v] of Object.entries(obj)) s.put(v, k); });
}
