function setupDailyProgressSync({ endpoint, readLegacyDone, applyDone }) {
  const pendingPrefix = 'quant-room.daily-shared.pending.v1.';
  const importedKey = 'quant-room.daily-shared.imported.v1';
  const importButton = document.getElementById('sync-import');
  const status = document.getElementById('sync-status');
  const fallback = new Map();
  let running = false;
  let requested = false;

  if (new URLSearchParams(location.hash.slice(1)).has('sync')) {
    history.replaceState(history.state, '', location.pathname + location.search);
  }

  function setStatus(message) {
    if (status.textContent !== message) status.textContent = message;
  }

  function queueChange(id, completed) {
    const name = pendingPrefix + id;
    const value = JSON.stringify({ completed, nonce:crypto.randomUUID() });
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
    const options = { cache:'no-store', credentials:'omit', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(8000) };
    if (changes.length) {
      setStatus('正在同步勾选…');
      options.headers = { 'Content-Type':'application/json' };
      options.method = 'POST';
      options.body = JSON.stringify(Object.fromEntries(changes.map(({ id, completed }) => [id, completed])));
    }
    const response = await fetch(endpoint, options);
    if (!response.ok) throw new Error('Sync request failed');
    const { done } = await response.json();
    if (!Array.isArray(done)) throw new Error('Invalid sync response');
    acknowledge(changes);
    const checked = new Set(done);
    const unsaved = pendingChanges();
    for (const { id, completed } of unsaved) {
      if (completed) checked.add(id);
      else checked.delete(id);
    }
    applyDone(checked);
    if (!unsaved.length) setStatus('已同步到公开清单。');
  }

  async function synchronize() {
    requested = true;
    if (running) return;
    running = true;
    while (requested) {
      requested = false;
      try {
        if (navigator.locks) await navigator.locks.request(pendingPrefix, exchange);
        else await exchange();
      } catch {
        setStatus(pendingChanges().length ? '共享进度暂时无法保存，联网后会重试。' : '暂时无法读取共享进度，正在重试。');
      }
    }
    running = false;
  }

  try { importButton.hidden = !readLegacyDone().length || localStorage.getItem(importedKey) === '1'; } catch {}
  importButton.addEventListener('click', () => {
    for (const id of readLegacyDone()) queueChange(id, true);
    try { localStorage.setItem(importedKey, '1'); } catch {}
    importButton.hidden = true;
    void synchronize();
  });
  window.addEventListener('focus', synchronize);
  window.addEventListener('online', synchronize);
  window.setInterval(() => { if (document.visibilityState !== 'hidden') void synchronize(); }, 12000);

  void synchronize();

  return (id, completed) => {
    queueChange(id, completed);
    void synchronize();
  };
}
