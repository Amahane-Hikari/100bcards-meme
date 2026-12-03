(() => {
  if (!['http:', 'https:'].includes(location.protocol)) return;

  const HB = window.HB;
  const AUTH_KEY = '100b-auth-v1';
  const BASE_KEY = '100b-sync-base-v1';
  const SAVED_AT = '100b-cloud-local-updated-v1';
  const RESTORED = '100b-cloud-restored-v1';
  const DEBOUNCE = 15_000;
  const statusText = {
    clean: '已同步', syncing: '同步中', pending: '待同步', offline: '离线', conflict: '冲突',
  };
  const boards = { score: '收藏分', cards: '收藏数', level: '等级', meme: '迷因图鉴' };
  const encoder = new TextEncoder();
  const toolbar = document.querySelector('.topbar .tools');
  const trophyTitle = document.querySelector('#trophyTitle');
  if (!HB || !toolbar || !trophyTitle) return;

  const badge = document.createElement('button');
  badge.type = 'button';
  badge.id = 'hb-account';
  badge.className = 'hb-button';
  badge.setAttribute('translate', 'no');
  toolbar.append(badge);

  const trophyEntry = document.createElement('button');
  trophyEntry.type = 'button';
  trophyEntry.id = 'hb-trophy-board';
  trophyEntry.className = 'hb-button';
  trophyEntry.textContent = '排行榜';
  trophyEntry.setAttribute('translate', 'no');
  trophyTitle.append(trophyEntry);

  let session = null;
  let timer = null;
  let phase = 'pending';
  let localTime = storageGet(SAVED_AT);
  let localStale = false;

  function storageGet(key, storage = 'localStorage') {
    try { return window[storage].getItem(key); } catch { return null; }
  }

  function storageSet(key, value, storage = 'localStorage') {
    try {
      if (value === null) window[storage].removeItem(key);
      else window[storage].setItem(key, value);
    } catch { /* The current tab can continue with an in-memory session. */ }
  }

  function showPhase(next) {
    phase = next;
    const label = session
      ? phase === 'clean' && session.updatedFromCloud ? '已从云端更新' : statusText[phase]
      : '账号与云同步';
    badge.dataset.state = session ? phase : 'guest';
    badge.setAttribute('aria-label', label);
    badge.title = label;
    if (session) {
      badge.textContent = label;
    } else {
      badge.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 18a4 4 0 1 1 .8-7.9 5.5 5.5 0 0 1 10.7 1.4A3.3 3.3 0 1 1 18 18Z"/></svg>';
    }
    const labelInDialog = document.querySelector('#hb-cloud-phase');
    if (labelInDialog) labelInDialog.textContent = label;
  }

  function endSession(current) {
    if (session !== current) return;
    const token = storageGet(AUTH_KEY);
    if (!token || token === current.token) storageSet(BASE_KEY, null);
    if (token === current.token) storageSet(AUTH_KEY, null);
    clearTimeout(timer);
    timer = null;
    session = null;
    showPhase('pending');
    if (document.querySelector('#hb-cloud-account, #hb-cloud-conflict')?.closest('dialog')?.open) openAccount();
  }

  async function api(path, { method = 'GET', body, current = null, keepalive = false } = {}) {
    const headers = {};
    if (current) headers.Authorization = 'Bearer ' + current.token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetch('/api/' + path, {
        method, body, headers, keepalive, redirect: 'error', signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw Object.assign(new Error('连接失败，请检查网络后重试。'), { status: 0 });
    }
    if (response.status === 401 && current) endSession(current);
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      throw Object.assign(new Error(data?.error?.message || '云端暂不可用，请稍后重试。'), {
        status: response.ok ? 502 : response.status, code: data?.error?.code,
      });
    }
    return data;
  }

  function snapshot() {
    return { v: 1, save: HB.getSave(), custom: HB.custom.snapshot(), lang: HB.language() };
  }

  function stableData(data) {
    const sortRecord = (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
      : value;
    return JSON.stringify(data, sortRecord);
  }

  function hashData(serialized) {
    // Hash the canonical snapshot in a fixed envelope using the existing SHA-256 fallback.
    return window.HBCustomCore.hashCard({ name: serialized, image: null });
  }

  function readBase() {
    let base;
    try { base = JSON.parse(storageGet(BASE_KEY)); } catch { return null; }
    return typeof base?.username === 'string' && Number.isSafeInteger(base.rev) && base.rev > 0 &&
      typeof base.hash === 'string' && /^[0-9a-f]{64}$/.test(base.hash) ? base : null;
  }

  function localSaveIsCurrent() {
    return !localStale && storageGet(SAVED_AT) === localTime;
  }

  function saveBase(current, rev, hash, observedRev) {
    if (storageGet(AUTH_KEY) !== current.token) return;
    const username = current.user.username.toLowerCase();
    const stored = readBase();
    // A delayed response must not replace a newer baseline another tab just recorded.
    if (stored?.username === username && stored.rev > rev && stored.rev !== observedRev) return;
    storageSet(BASE_KEY, JSON.stringify({ username, rev, hash }));
  }

  function refreshAccount() {
    const panel = document.querySelector('#hb-cloud-account');
    if (!panel || !panel.closest('dialog').open) return;
    if (session && panel.dataset.view === 'account') {
      fillAccount(panel, session);
    } else if (session) {
      openAccount();
    }
  }

  function fillAccount(panel, current) {
    panel.querySelector('#hb-cloud-name').textContent = current.user
      ? current.user.displayName === current.user.username || !current.user.displayName
        ? current.user.username
        : current.user.displayName + '（' + current.user.username + '）'
      : '正在读取账号…';
    panel.querySelector('#hb-cloud-meta').textContent = current.meta
      ? formatTime(current.meta.updatedAt) + ' · ' + formatBytes(current.meta.bytes)
      : current.rev === null ? '正在读取云存档…' : '暂无云存档';
    const optIn = panel.querySelector('#hb-cloud-opt-in');
    if (optIn.dataset.writing !== 'true') {
      optIn.checked = current.user?.onBoard ?? false;
      optIn.disabled = !current.user;
    }
  }

  function schedule(delay, current = session) {
    if (!current || current !== session) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      run(current);
    }, delay);
  }

  function retry(current, error) {
    if (current !== session) return;
    const transient = error.status === 0 || error.status === 429 || error.status >= 500;
    current.retrying = transient;
    showPhase(current.blocked ? 'conflict' : error.status === 0 ? 'offline' : 'pending');
    current.notice = error.message;
    if (transient && navigator.onLine !== false) {
      const delay = Math.max(error.status === 429 ? 60_000 : 0, current.backoff);
      current.backoff = Math.min(300_000, delay * 2);
      schedule(delay, current);
    }
  }

  async function getCloud(current) {
    try {
      return await api('sync', { current });
    } catch (error) {
      if (error.status === 404 && error.code === 'NO_SAVE') return null;
      throw error;
    }
  }

  async function loadConflict(current) {
    const cloud = await getCloud(current);
    if (current !== session) return;
    if (!cloud) {
      // The user can explicitly confirm an upload against the empty revision.
      current.conflict = { rev: 0, data: null };
    } else {
      current.conflict = cloud;
    }
    current.backoff = 5000;
    showPhase('conflict');
    if (document.querySelector('#hb-cloud-conflict, #hb-cloud-account')?.closest('dialog')?.open) {
      openConflict(current);
    }
  }

  function blockOnInitialConflict(current, cloud) {
    current.blocked = true;
    current.conflict = cloud ?? { rev: 0, data: null };
    showPhase('conflict');
    if (document.querySelector('#hb-cloud-account')?.closest('dialog')?.open) openConflict(current);
  }

  async function initialize(current) {
    if (!current.user) {
      const profile = await api('me', { current });
      if (current !== session) return;
      current.user = profile.user;
      current.meta = profile.save;
      refreshAccount();
    }
    const username = current.user.username.toLowerCase();
    const storedBase = readBase();
    if (storedBase && storedBase.username !== username && storageGet(AUTH_KEY) === current.token) {
      storageSet(BASE_KEY, null);
    }
    const base = current.initialBase?.username === username ? current.initialBase : null;
    const cloud = await getCloud(current);
    if (current !== session) return;
    if (!cloud) {
      current.rev = 0;
      current.meta = null;
      if (localSaveIsCurrent()) current.dirty = true;
      else blockOnInitialConflict(current, cloud);
    } else {
      current.meta = { updatedAt: cloud.updatedAt, bytes: encoder.encode(JSON.stringify(cloud.data)).length };
      const local = stableData(snapshot());
      const remote = stableData(cloud.data);
      const change = current.change;
      const restored = current.restored;
      const justRestored = restored?.username === username && restored.rev === cloud.rev &&
        restored.savedAt === localTime && localSaveIsCurrent() && !current.dirty;
      if (local === remote || justRestored) {
        const hash = await hashData(local);
        if (current !== session) return;
        saveBase(current, cloud.rev, hash, storedBase?.rev);
        current.dirty = current.change !== change;
        current.updatedFromCloud = justRestored && restored.automatic && !current.dirty;
      } else if (base?.rev === cloud.rev && localSaveIsCurrent()) {
        current.dirty = true;
      } else {
        if (base && cloud.rev > base.rev && await hashData(local) === base.hash) {
          const hash = await hashData(remote);
          if (current !== session) return;
          if (current.change === change && localSaveIsCurrent() &&
              storageGet(AUTH_KEY) === current.token) {
            applyCloudSave(current, cloud, hash, storedBase?.rev, true);
            return;
          }
        }
        if (current !== session) return;
        blockOnInitialConflict(current, cloud);
      }
      current.restored = null;
      current.rev = cloud.rev;
    }
    refreshAccount();
  }

  async function upload(current, baseRev, hidden) {
    const data = snapshot();
    const change = current.change;
    const observedRev = readBase()?.rev;
    const body = JSON.stringify({ baseRev, data, stats: HB.stats() });
    try {
      const result = await api('sync', {
        method: 'PUT', body, current, keepalive: hidden && encoder.encode(body).length < 60_000,
      });
      if (current !== session) return;
      const hash = await hashData(stableData(data));
      if (current !== session) return;
      current.rev = result.rev;
      saveBase(current, result.rev, hash, observedRev);
      current.meta = { updatedAt: result.updatedAt, bytes: encoder.encode(JSON.stringify(data)).length };
      current.dirty = current.change !== change;
      current.blocked = false;
      current.conflict = null;
      current.updatedFromCloud = false;
      current.backoff = 5000;
      current.notice = result.boardRejected ? '云存档已保存，排行榜统计未通过校验。' : '';
      showPhase(current.dirty ? 'pending' : 'clean');
      refreshAccount();
      if (current.dirty) schedule(document.hidden ? 0 : DEBOUNCE, current);
    } catch (error) {
      if (current !== session) return;
      if (error.status !== 409) throw error;
      current.blocked = true;
      current.conflict = null;
      showPhase('conflict');
      await loadConflict(current);
    }
  }

  async function run(current = session, { hidden = false, force = false, uploadLocal = false } = {}) {
    if (!current || current !== session || current.running || current.reloading) return;
    clearTimeout(timer);
    timer = null;
    if (navigator.onLine === false) {
      showPhase(current.blocked ? 'conflict' : 'offline');
      return;
    }
    current.running = true;
    current.retrying = false;
    current.notice = '';
    if (!current.blocked) showPhase('syncing');
    try {
      if (current.rev === null) await initialize(current);
      if (current !== session || current.reloading) return;
      if (current.blocked) {
        if (uploadLocal && current.conflict) await upload(current, current.conflict.rev, hidden);
        else if (!current.conflict) await loadConflict(current);
      } else if (current.dirty || force) {
        await upload(current, current.rev, hidden);
      } else {
        current.backoff = 5000;
        showPhase('clean');
      }
    } catch (error) {
      retry(current, error);
    } finally {
      current.running = false;
    }
  }

  function startSession(token, user = null, initialBase = null) {
    clearTimeout(timer);
    timer = null;
    let restored = null;
    try { restored = JSON.parse(storageGet(RESTORED, 'sessionStorage')); } catch { /* expired marker */ }
    storageSet(RESTORED, null, 'sessionStorage');
    session = {
      token, user, meta: null, rev: null, dirty: false, blocked: false, conflict: null,
      change: 0, running: false, retrying: false, notice: '', backoff: 5000,
      restored, initialBase,
    };
    showPhase('pending');
    return session;
  }

  function markDirty() {
    // Another tab may have saved while this tab still holds an older game in memory.
    if (storageGet(SAVED_AT) !== localTime) localStale = true;
    localTime = new Date().toISOString();
    storageSet(SAVED_AT, localTime);
    if (!session) return;
    session.updatedFromCloud = false;
    session.change++;
    session.dirty = true;
    if (session.blocked) return;
    if (phase !== 'offline' && !session.running) showPhase('pending');
    if (!session.retrying) schedule(DEBOUNCE);
  }

  function formatTime(value) {
    return value && Number.isFinite(Date.parse(value))
      ? new Date(value).toLocaleString('zh-CN') : '未知';
  }

  function formatBytes(bytes) {
    return bytes < 1024 ? bytes + ' B'
      : bytes < 1024 * 1024 ? (bytes / 1024).toFixed(1) + ' KB'
        : (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function panel(title, name, html, back) {
    HB.openDialog(title, '<div class="hb-panel hb-cloud" id="hb-cloud-' + name + '" translate="no">' +
      html + '<p class="hb-status" role="status" hidden></p></div>', back);
    document.querySelector('#dialogTitle').focus({ preventScroll: true });
    return document.querySelector('#hb-cloud-' + name);
  }

  function tell(root, message, error = false) {
    const line = root.querySelector('.hb-status');
    line.hidden = !message;
    line.textContent = message;
    line.classList.toggle('hb-error', error);
  }

  const button = (name, label, style = '') =>
    '<button type="button" class="hb-button ' + style + '" data-cloud="' + name + '">' + label + '</button>';

  function click(root, name, callback) {
    root.querySelector('[data-cloud="' + name + '"]').addEventListener('click', callback);
  }

  function formAction(root, callback) {
    const form = root.querySelector('form');
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const submit = event.submitter ?? form.querySelector('button[type=submit]');
      if (submit.disabled) return;
      submit.disabled = true;
      tell(root, '');
      try {
        await callback(new FormData(form));
      } catch (error) {
        tell(root, error.message, true);
      } finally {
        submit.disabled = false;
      }
    });
  }

  function openGuest(register = false) {
    const root = panel('账号与云同步', 'account',
      '<div class="hb-actions" aria-label="账号操作">' +
      '<button type="button" class="hb-button" data-cloud="login" aria-pressed="' + !register + '">登录</button>' +
      '<button type="button" class="hb-button" data-cloud="register" aria-pressed="' + register + '">注册</button></div>' +
      '<p>登录是可选的，只用于云端备份和排行榜。不收集邮箱，忘记密码无法找回，请自行备份。</p>' +
      '<form class="hb-stack"><label class="hb-field">用户名<input name="username" required maxlength="40" autocomplete="username"></label>' +
      '<label class="hb-field">密码<input name="password" type="password" required maxlength="256" autocomplete="' +
      (register ? 'new-password' : 'current-password') + '"></label>' +
      (register ? '<label class="hb-cloud-check"><input name="onBoard" type="checkbox" checked> 参加排行榜</label>' : '') +
      '<button type="submit" class="hb-button hb-primary">' + (register ? '注册' : '登录') + '</button></form>' +
      '<div class="hb-actions">' + button('board', '排行榜') + button('close', '关闭') + '</div>');
    click(root, 'login', () => openGuest());
    click(root, 'register', () => openGuest(true));
    click(root, 'close', HB.closeDialog);
    click(root, 'board', () => openBoard('score', openAccount));
    formAction(root, async fields => {
      const body = { username: fields.get('username'), password: fields.get('password') };
      if (register) body.onBoard = fields.has('onBoard');
      const result = await api(register ? 'auth/register' : 'auth/login', { method: 'POST', body: JSON.stringify(body) });
      if (session) return;
      storageSet(BASE_KEY, null);
      const current = startSession(result.token, result.user);
      storageSet(AUTH_KEY, result.token);
      if (root.isConnected && root.closest('dialog').open) openAccount();
      await run(current);
    });
  }

  function openAccount() {
    if (!session) return openGuest();
    const current = session;
    const root = panel('账号与云同步', 'account',
      '<b id="hb-cloud-name"></b><p>云存档 · <span id="hb-cloud-meta"></span></p>' +
      '<p id="hb-cloud-phase"></p>' +
      '<label class="hb-cloud-check"><input id="hb-cloud-opt-in" type="checkbox"> 参加排行榜</label>' +
      '<div class="hb-actions">' + button('sync', '立即同步', 'hb-primary') + button('restore', '从云端恢复') +
      button('board', '排行榜') + button('logout', '退出登录') + button('delete', '注销账号', 'hb-danger') +
      button('close', '关闭') + '</div>');
    root.dataset.view = 'account';
    fillAccount(root, current);
    showPhase(phase);
    tell(root, current.notice);
    click(root, 'sync', async () => {
      if (current.conflict) return openConflict(current);
      await run(current, { force: true });
      if (current.conflict && root.isConnected && root.closest('dialog').open) return openConflict(current);
      tell(root, current.notice || statusText[phase], !!current.notice && phase !== 'clean');
    });
    click(root, 'restore', async event => {
      const control = event.currentTarget;
      control.disabled = true;
      try {
        const cloud = await getCloud(current);
        if (current !== session || !root.isConnected || !root.closest('dialog').open) return;
        if (cloud) openRestore(current, cloud);
        else tell(root, '暂无云存档。');
      } catch (error) {
        tell(root, error.message, true);
      } finally {
        control.disabled = false;
      }
    });
    click(root, 'board', () => openBoard('score', openAccount));
    click(root, 'close', HB.closeDialog);
    click(root, 'delete', () => openDelete(current));
    click(root, 'logout', async event => {
      event.currentTarget.disabled = true;
      try {
        await api('auth/logout', { method: 'POST', current });
        endSession(current);
      } catch (error) {
        tell(root, error.message, true);
        const control = root.querySelector('[data-cloud="logout"]');
        control.disabled = false;
      }
    });
    root.querySelector('#hb-cloud-opt-in').addEventListener('change', async event => {
      const checkbox = event.currentTarget;
      checkbox.dataset.writing = 'true';
      checkbox.disabled = true;
      try {
        const result = await api('me', {
          method: 'PATCH', current, body: JSON.stringify({ onBoard: checkbox.checked }),
        });
        current.user = result.user;
        refreshAccount();
        tell(root, '排行榜设置已保存。');
      } catch (error) {
        tell(root, error.message, true);
      } finally {
        delete checkbox.dataset.writing;
        fillAccount(root, current);
      }
    });
  }

  function describe(root, selector, data, time) {
    if (!data) {
      root.querySelector(selector).textContent = '暂无云存档';
      return;
    }
    const summary = HB.summarizeSave(data.save);
    root.querySelector(selector).textContent =
      summary.cards + ' 张卡 · 等级 ' + summary.level + ' · ' + summary.meme + ' 种迷因 · ' + formatTime(time);
  }

  function applyCloudSave(current, cloud, hash, observedRev, automatic = false) {
    HB.exportBackup();
    HB.replaceSave(cloud.data.save, { custom: cloud.data.custom, language: cloud.data.lang });
    storageSet(RESTORED, JSON.stringify({
      username: current.user.username.toLowerCase(), rev: cloud.rev, savedAt: localTime, automatic,
    }), 'sessionStorage');
    saveBase(current, cloud.rev, hash, observedRev);
    current.reloading = true;
    clearTimeout(timer);
    timer = null;
  }

  async function restore(current, cloud, root) {
    if (current !== session || current.running || current.reloading) {
      tell(root, '同步正在进行，请稍后重试。', true);
      return;
    }
    clearTimeout(timer);
    timer = null;
    current.running = true;
    try {
      const observedRev = readBase()?.rev;
      const hash = await hashData(stableData(cloud.data));
      if (current === session) applyCloudSave(current, cloud, hash, observedRev);
    } catch (error) {
      tell(root, error.message, true);
      if (!current.blocked && current.dirty) schedule(DEBOUNCE, current);
    } finally {
      current.running = false;
    }
  }

  const summaries = '<div class="hb-grid"><section class="hb-section"><h3>本地存档</h3><p id="hb-cloud-local"></p></section>' +
    '<section class="hb-section"><h3>云端存档</h3><p id="hb-cloud-remote"></p></section></div>';

  function restorePanel(title, current, cloud, actions) {
    const root = panel(title, 'conflict', summaries +
      '<p>使用云端前会先下载本地存档备份。</p><div class="hb-actions">' +
      button('use-cloud', '使用云端（本地将被覆盖）', 'hb-primary') + actions + button('back', '返回') + '</div>', openAccount);
    describe(root, '#hb-cloud-local', snapshot(), localTime);
    describe(root, '#hb-cloud-remote', cloud.data, cloud.updatedAt);
    root.querySelector('[data-cloud="use-cloud"]').disabled = !cloud.data;
    click(root, 'use-cloud', () => restore(current, cloud, root));
    click(root, 'back', openAccount);
    return root;
  }

  function openConflict(current) {
    if (current !== session) return;
    if (!current.conflict) return openAccount();
    const root = restorePanel('选择要保留的存档', current, current.conflict,
      button('use-local', '上传本地（云端将被覆盖）'));
    click(root, 'use-local', async event => {
      const control = event.currentTarget;
      control.disabled = true;
      await run(current, { uploadLocal: true });
      if (current === session && !current.blocked && root.isConnected && root.closest('dialog').open) {
        openAccount();
      } else {
        tell(root, current.notice || statusText[phase], !!current.notice);
        control.disabled = false;
      }
    });
  }

  function openRestore(current, cloud) {
    restorePanel('从云端恢复', current, cloud, '');
  }

  function openDelete(current) {
    const root = panel('注销账号', 'account',
      '<p>注销会永久删除账号、云存档和排行榜记录。请输入密码确认。</p>' +
      '<form class="hb-stack"><label class="hb-field">密码<input type="password" name="password" required maxlength="256" autocomplete="current-password"></label>' +
      '<button type="submit" class="hb-button hb-danger">确认注销账号</button></form>' +
      '<div class="hb-actions">' + button('back', '返回') + '</div>', openAccount);
    click(root, 'back', openAccount);
    formAction(root, async fields => {
      await api('me', { method: 'DELETE', current, body: JSON.stringify({ password: fields.get('password') }) });
      endSession(current);
    });
  }

  async function openBoard(board = 'score', back) {
    const tabs = Object.entries(boards).map(([key, label]) =>
      '<button type="button" class="hb-button" data-cloud="' + key + '" aria-pressed="' +
      (key === board) + '">' + label + '</button>').join('');
    const root = panel('排行榜', 'board', '<div class="hb-actions" aria-label="排行榜分类">' + tabs + '</div>' +
      '<p id="hb-board-me"></p><ol class="hb-board-list" aria-label="' + boards[board] + '前 50 名"></ol>' +
      '<p class="hb-board-footnote">排行榜数据由客户端上传，仅统计亲手抽到的卡（礼物码领取与自制卡不计），仅供娱乐。</p>' +
      '<div class="hb-actions">' + button('back', back ? '返回账号' : '关闭') + '</div>', back);
    for (const key of Object.keys(boards)) click(root, key, () => openBoard(key, back));
    click(root, 'back', back || HB.closeDialog);
    tell(root, '正在加载…');
    const url = 'leaderboard?board=' + board + '&limit=50';
    try {
      const result = await api(url, { current: session }).catch(error => {
        if (error.status === 401) return api(url);
        throw error;
      });
      if (!root.isConnected) return;
      tell(root, result.entries.length ? '' : '暂无上榜记录。');
      root.querySelector('#hb-board-me').textContent = result.me
        ? '我的名次 · 第 ' + result.me.rank + ' 名 · ' + result.me.value
        : session ? '暂无个人名次' : '';
      const list = root.querySelector('ol');
      for (const entry of result.entries) {
        const row = document.createElement('li');
        row.value = entry.rank;
        const name = document.createElement('bdi');
        name.textContent = entry.name;
        const value = document.createElement('strong');
        value.textContent = entry.value;
        row.append(name, value);
        list.append(row);
      }
    } catch (error) {
      tell(root, error.message, true);
    }
  }

  badge.addEventListener('click', openAccount);
  trophyEntry.addEventListener('click', () => openBoard());
  HB.onSave(markDirty);
  document.addEventListener('langchange', markDirty);
  function flushOnHide() {
    if (session?.dirty && !session.blocked && !session.retrying) run(session, { hidden: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushOnHide();
  });
  window.addEventListener('pagehide', flushOnHide);
  window.addEventListener('online', () => {
    if (!session) return;
    if (session.dirty || session.blocked || session.rev === null) run(session);
    else showPhase('clean');
  });
  window.addEventListener('offline', () => {
    if (session && !session.blocked) showPhase('offline');
  });
  window.addEventListener('storage', event => {
    if (event.key !== AUTH_KEY) return;
    if (event.newValue && event.newValue !== session?.token) {
      const current = startSession(event.newValue);
      if (document.querySelector('#hb-cloud-account, #hb-cloud-conflict')?.closest('dialog')?.open) openAccount();
      run(current);
    } else if (!event.newValue && session) {
      endSession(session);
    }
  });

  const token = storageGet(AUTH_KEY);
  if (token) run(startSession(token, null, readBase()));
  else {
    storageSet(BASE_KEY, null);
    showPhase('pending');
  }
})();
