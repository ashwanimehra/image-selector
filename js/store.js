// Saves sessions in the browser (IndexedDB): the folder handle, photo list and decisions.
(function (root) {
  'use strict';

  let dbPromise = null;

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open('image-selector', 1);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('sessions', { keyPath: 'id' });
          req.result.createObjectStore('progress', { keyPath: 'id' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }

  async function run(storeName, mode, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const req = action(tx.objectStore(storeName));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  root.store = {
    putSession: (session) => run('sessions', 'readwrite', (s) => s.put(session)),
    putProgress: (progress) => run('progress', 'readwrite', (s) => s.put(progress)),
    getProgress: (id) => run('progress', 'readonly', (s) => s.get(id)),
    listSessions: () => run('sessions', 'readonly', (s) => s.getAll()),
    async removeSession(id) {
      await run('sessions', 'readwrite', (s) => s.delete(id));
      await run('progress', 'readwrite', (s) => s.delete(id));
    },
  };
})(window);
