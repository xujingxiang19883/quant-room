function setupDailyProgressSync({ endpoint, readDone, applyDone }) {
  const profileKey = 'quant-room.daily-sync.key';
  const keyPattern = /^[a-f0-9]{64}$/;
  const button = document.getElementById('sync-enable');
  const copyButton = document.getElementById('sync-copy');
  const linkField = document.getElementById('sync-link');
  const status = document.getElementById('sync-status');
  const fallback = new Map();
  let activeKey = '';
  let pairedKey = new URLSearchParams(location.hash.slice(1)).get('sync') ?? '';
  let running = false;
  let requested = false;

  try { activeKey = localStorage.getItem(profileKey) ?? ''; } catch {}
  if (!keyPattern.test(activeKey)) activeKey = '';
  if (!keyPattern.test(pairedKey)) pairedKey = '';

  function setStatus(message) {
    if (status.textContent !== message) status.textContent = message;
  }

  function updateControls() {
    const switching = pairedKey && pairedKey !== activeKey;
    button.hidden = !!activeKey && !switching;
    button.textContent = switching ? '连接链接里的进度' : '启用同步';
    copyButton.hidden = !activeKey;
  }

  function queuePrefix(key) { return `quant-room.daily-sync.pending.${key}.`; }

  function queueChange(id, completed) {
    const name = queuePrefix(activeKey) + id;
    const value = JSON.stringify({ completed, nonce:crypto.randomUUID() });
    try {
      localStorage.setItem(name, value);
      fallback.delete(name);
    } catch { fallback.set(name, value); }
  }

  function pendingChanges(key) {
    const prefix = queuePrefix(key);
    const queued = new Map();
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const name = localStorage.key(i);
        if (name?.startsWith(prefix)) queued.set(name, localStorage.getItem(name));
      }
    } catch {}
    for (const [name, value] of fallback) {
      if (name.startsWith(prefix)) queued.set(name, value);
    }
    const changes = [];
    for (const [name, value] of queued) {
      try {
        const { completed } = JSON.parse(value);
        if (typeof completed === 'boolean') changes.push({ name, value, id:name.slice(prefix.length), completed });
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

  async function exchange(key) {
    const changes = pendingChanges(key);
    const headers = { 'X-Quant-Room-Sync':key };
    const options = { headers, cache:'no-store', credentials:'omit', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(8000) };
    if (changes.length) {
      setStatus('正在同步勾选…');
      headers['Content-Type'] = 'application/json';
      options.method = 'POST';
      options.body = JSON.stringify(Object.fromEntries(changes.map(({ id, completed }) => [id, completed])));
    }
    const response = await fetch(endpoint, options);
    if (!response.ok) throw new Error('Sync request failed');
    const { done } = await response.json();
    if (!Array.isArray(done)) throw new Error('Invalid sync response');
    acknowledge(changes);
    if (key !== activeKey) return;
    const checked = new Set(done);
    for (const { id, completed } of pendingChanges(key)) {
      if (completed) checked.add(id);
      else checked.delete(id);
    }
    applyDone(checked);
    setStatus(pairedKey ? '此链接指向另一份进度，可选择连接。' : '已同步。其他设备打开同步链接一次即可连接。');
  }

  async function synchronize() {
    if (!activeKey) return;
    requested = true;
    if (running) return;
    running = true;
    while (requested) {
      requested = false;
      const key = activeKey;
      try {
        if (navigator.locks) await navigator.locks.request(queuePrefix(key), () => exchange(key));
        else await exchange(key);
      } catch {
        if (key === activeKey) setStatus('暂时无法同步。勾选已在此设备记录，联网后会重试。');
      }
    }
    running = false;
  }

  function activate(key) {
    const initialDone = activeKey ? [] : [...readDone()];
    const switching = activeKey && activeKey !== key;
    activeKey = key;
    try {
      localStorage.setItem(profileKey, key);
      if (location.hash) history.replaceState(history.state, '', location.pathname + location.search);
    } catch {}
    if (switching) applyDone(new Set());
    for (const id of initialDone) queueChange(id, true);
    pairedKey = '';
    updateControls();
    setStatus('正在连接同步…');
    void synchronize();
  }

  button.addEventListener('click', () => {
    const key = pairedKey || Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
    activate(key);
  });
  copyButton.addEventListener('click', async () => {
    const link = new URL(location.pathname, location.origin);
    link.hash = `sync=${activeKey}`;
    try {
      await navigator.clipboard.writeText(link.href);
      setStatus('同步链接已复制，可以在另一台设备打开。');
    } catch {
      linkField.value = link.href;
      linkField.hidden = false;
      linkField.focus();
      linkField.select();
    }
  });

  window.addEventListener('storage', event => {
    if (event.key !== profileKey || event.newValue === activeKey || !keyPattern.test(event.newValue ?? '')) return;
    activeKey = event.newValue;
    updateControls();
    void synchronize();
  });
  window.addEventListener('focus', synchronize);
  window.addEventListener('online', synchronize);
  window.setInterval(() => { if (document.visibilityState !== 'hidden') void synchronize(); }, 12000);

  updateControls();
  if (pairedKey && (!activeKey || pairedKey === activeKey)) activate(pairedKey);
  else if (activeKey) void synchronize();

  return (id, completed) => {
    if (!activeKey) return;
    queueChange(id, completed);
    void synchronize();
  };
}
