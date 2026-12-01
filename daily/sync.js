function setupDailyProgressSync({ endpoint, readLegacyDone, applyDone }) {
  const pendingPrefix = 'quant-room.daily-shared.pending.v1.';
  const importedKey = 'quant-room.daily-shared.imported.v2';
  const importButton = document.getElementById('sync-import');
  const retryButton = document.getElementById('sync-retry');
  const status = document.getElementById('sync-status');
  const fallback = new Map();
  const oldChecks = readLegacyDone();
  let missingOldChecks = [];
  let imported = false;
  let readController;
  let running = false;
  let requested = false;

  try { imported = localStorage.getItem(importedKey) === '1'; } catch {}

  if (new URLSearchParams(location.hash.slice(1)).has('sync')) {
    history.replaceState(history.state, '', location.pathname + location.search);
  }

  function setStatus(message) {
    if (status.textContent !== message) status.textContent = message;
  }

  function queueChange(id, completed) {
    const name = pendingPrefix + id;
    const nonce = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    const value = JSON.stringify({ completed, nonce });
    try {
      localStorage.setItem(name, value);
      fallback.delete(name);
    } catch { fallback.set(name, value); }
  }

  function pendingChanges() {
    const queued = new Map();
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const name = localStorage.key(i);
        if (name?.startsWith(pendingPrefix)) queued.set(name, localStorage.getItem(name));
      }
    } catch {}
    for (const [name, value] of fallback) queued.set(name, value);
    const changes = [];
    for (const [name, value] of queued) {
      try {
        const { completed } = JSON.parse(value);
        if (typeof completed === 'boolean') changes.push({ name, value, id:name.slice(pendingPrefix.length), completed });
      } catch {}
    }
    return changes;
  }

  function acknowledge(changes) {
    for (const { name, value } of changes) {
      try {
        if (localStorage.getItem(name) === value) localStorage.removeItem(name);
      } catch {}
      if (fallback.get(name) === value) fallback.delete(name);
    }
  }

  async function exchange() {
    const changes = pendingChanges();
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    const options = { cache:'no-store', credentials:'omit', referrerPolicy:'no-referrer', signal:controller.signal };
    if (changes.length) {
      setStatus(`正在保存 ${changes.length} 项改动…`);
      options.method = 'POST';
      options.keepalive = true;
      options.body = JSON.stringify(Object.fromEntries(changes.map(({ id, completed }) => [id, completed])));
    } else readController = controller;
    try {
      const response = await fetch(endpoint, options);
      if (!response.ok) throw new Error('Sync request failed');
      const { done } = await response.json();
      if (!Array.isArray(done)) throw new Error('Invalid sync response');
      acknowledge(changes);
      const checked = new Set(done);
      missingOldChecks = imported ? [] : oldChecks.filter(id => !checked.has(id));
      importButton.hidden = !missingOldChecks.length;
      retryButton.hidden = true;
      const unsaved = pendingChanges();
      for (const { id, completed } of unsaved) {
        if (completed) checked.add(id);
        else checked.delete(id);
      }
      applyDone(checked);
      if (!unsaved.length) setStatus(`已保存到云端 · ${checked.size} 项已勾选`);
    } finally {
      window.clearTimeout(timeout);
      if (readController === controller) readController = undefined;
    }
  }

  async function exchangeInOrder() {
    let acquired = false;
    try {
      if (navigator.locks?.request) {
        return await navigator.locks.request(pendingPrefix, () => {
          acquired = true;
          return exchange();
        });
      }
    } catch (error) {
      if (acquired) throw error;
    }
    return exchange();
  }

  async function synchronize() {
    requested = true;
    if (running) return;
    running = true;
    while (requested) {
      requested = false;
      try {
        await exchangeInOrder();
      } catch {
        if (requested) continue;
        const pending = pendingChanges().length;
        setStatus(pending ? `${pending} 项改动尚未保存到云端，联网后会重试。` : '暂时无法读取云端进度，联网后会重试。');
        retryButton.hidden = false;
      }
    }
    running = false;
  }

  function saveSoon() {
    readController?.abort();
    void synchronize();
  }

  importButton.addEventListener('click', () => {
    for (const id of missingOldChecks) queueChange(id, true);
    imported = true;
    try { localStorage.setItem(importedKey, '1'); } catch {}
    importButton.hidden = true;
    saveSoon();
  });
  retryButton.addEventListener('click', synchronize);
  window.addEventListener('focus', synchronize);
  window.addEventListener('online', synchronize);
  window.addEventListener('pageshow', synchronize);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void synchronize();
    else if (pendingChanges().length) saveSoon();
  });
  window.setInterval(() => { if (document.visibilityState === 'visible') void synchronize(); }, 8000);

  void synchronize();

  return (id, completed) => {
    queueChange(id, completed);
    saveSoon();
  };
}
