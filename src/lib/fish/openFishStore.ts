// Each call opens an independent connection. The caller owns its lifetime and transaction.
export function openFishStore(database: string, store: string, label: string, workspace = false): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!workspace && typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
    const request = indexedDB.open(database, 1);
    let expired = false;
    const fail = (reason: string) => {
      expired = true;
      clearTimeout(timer);
      reject(new Error(label + '存储' + reason + (workspace ? '，请重试' : '')));
    };
    const timer = setTimeout(() => fail('超时'), 8_000);
    request.onupgradeneeded = () => request.result.createObjectStore(store);
    request.onsuccess = () => {
      clearTimeout(timer);
      if (expired) request.result.close();
      else resolve(request.result);
    };
    request.onerror = request.onblocked = () => fail('不可用');
  });
}
