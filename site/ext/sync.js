(() => {
  if (!['http:', 'https:'].includes(location.protocol)) return;

  const HB = window.HB;
  const AUTH_KEY = '100b-auth-v1';
  const BASE_KEY = '100b-sync-base-v1';
  const SAVED_AT = '100b-cloud-local-updated-v1';
  const RESTORED = '100b-cloud-restored-v1';
  const DEBOUNCE = 15_000;
  const chinese = () => HB.language().startsWith('zh');
  const tr = (zh, en) => chinese() ? zh : en;
  const statusText = {
    clean: ['已同步', 'Synced'], syncing: ['同步中', 'Syncing'], pending: ['待同步', 'Pending'],
    offline: ['离线', 'Offline'], conflict: ['冲突', 'Conflict'], stale: ['请刷新', 'Refresh required'],
  };
  const boards = {
    score: ['收藏分', 'Collection score'], cards: ['收藏数', 'Cards'],
    level: ['等级', 'Level'], meme: ['迷因图鉴', 'Meme collection'],
    acg: ['二次元图鉴', 'ACG collection'],
  };
  const errors = {
    INVALID_CREDENTIALS: ['用户名或密码错误。', 'Incorrect username or password.'],
    INVALID_CURRENT_PASSWORD: ['当前密码错误。', 'Current password is incorrect.'],
    SAME_PASSWORD: ['新密码不能与当前密码相同。', 'New password must be different from the current password.'],
    INVALID_USERNAME: ['用户名须为 2–20 个汉字、英文字母、数字或下划线。', 'Use 2–20 Chinese characters, English letters, digits, or underscores.'],
    USERNAME_TAKEN: ['该用户名已被使用。', 'That username is already taken.'],
    RATE_LIMITED: ['操作太频繁，请稍后再试。', 'Too many requests. Try again later.'],
    REV_CONFLICT: ['云存档已更新，请选择要保留的进度。', 'The cloud save has changed. Choose which save to keep.'],
    CONFLICT: ['云存档已更新，请选择要保留的进度。', 'The cloud save has changed. Choose which save to keep.'],
    BODY_TOO_LARGE: ['请求体不能超过 2.5 MB。', 'The request cannot exceed 2.5 MB.'],
    SAVE_TOO_LARGE: ['云存档不能超过 2 MB。', 'The cloud save cannot exceed 2 MB.'],
    PAYLOAD_TOO_LARGE: ['存档太大，无法上传。', 'The save is too large to upload.'],
    INVALID_SAVE: ['存档格式或版本号有误。', 'The save format or version is invalid.'],
    INVALID_BOARD: ['排行榜类型或条数有误。', 'The leaderboard type or entry count is invalid.'],
    INVALID_PROFILE: ['账号设置有误。', 'The account settings are invalid.'],
    NO_SAVE: ['暂无云存档。', 'There is no cloud save yet.'],
    UNAUTHORIZED: ['登录已过期，请重新登录。', 'Your session expired. Sign in again.'],
  };
  const accountTitle = () => tr('账号与云同步', 'Account and cloud sync');
  const boardTitle = () => tr('排行榜', 'Leaderboard');
  const staleMessage = () => tr('存档已在其他标签页更新，请刷新。', 'Your save was updated in another tab. Refresh this page.');
  const phaseLabel = value => tr(...statusText[value]);
  const encoder = new TextEncoder();
  const dialog = document.querySelector('#dialog');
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
  trophyEntry.textContent = boardTitle();
  trophyEntry.setAttribute('translate', 'no');
  trophyTitle.append(trophyEntry);

  let session = null;
  let timer = null;
  let phase = 'pending';
  let localTime = storageGet(SAVED_AT);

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
      ? phase === 'clean' && session.updatedFromCloud ? tr('已从云端更新', 'Updated from the cloud') : phaseLabel(phase)
      : accountTitle();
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
      throw Object.assign(new Error(tr('连接失败，请检查网络后重试。', 'Connection failed. Check your network and try again.')), { status: 0 });
    }
    if (response.status === 401 && current) endSession(current);
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      const rawCode = data?.error?.code;
      const code = typeof rawCode === 'string' ? rawCode.toUpperCase() : undefined;
      const message = code === 'INVALID_PASSWORD'
        ? response.status === 403
          ? tr('密码错误，无法注销账号。', 'Incorrect password. The account was not deleted.')
          : tr('密码长度须为 8–128 个字符。', 'Use a password with 8–128 characters.')
        : Object.hasOwn(errors, code) ? tr(...errors[code])
          : tr(data?.error?.message || '云端暂不可用，请稍后重试。', 'The cloud service is unavailable. Try again later.');
      throw Object.assign(new Error(message), {
        status: response.ok ? 502 : response.status, code,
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

  function comparableMarket(market) {
    const goldClaimLevel = market?.goldClaimLevel ?? (market?.goldClaims ?? 0) * 10;
    const baseAt = market?.baseAt ?? 0;
    const claimed = Array.isArray(market?.claimed) ? [...new Set(market.claimed)].sort((a, b) => a - b) : [];
    return { goldClaimLevel, baseAt, ...(claimed.length && { slot: market.slot, claimed }) };
  }

  function comparableCustom(custom) {
    if (!Array.isArray(custom.cards)) return custom;
    return { ...custom, cards: custom.cards.map(card => {
      if (!card || typeof card !== 'object') return card;
      const { owned, fav, ...definition } = card;
      return definition;
    }) };
  }

  function comparableData(data) {
    const { market, ...save } = data.save;
    const state = comparableMarket(market);
    if (state.goldClaimLevel || state.baseAt || state.claimed) save.market = state;
    return stableData({ ...data, save, custom: comparableCustom(data.custom) });
  }

  async function matchesBase(base, data, comparable) {
    if (await hashData(comparable) === base.hash) return true;
    // Startup can restock the shelf before sync reads the local archive.
    const startupMarket = HB.getInitialMarket();
    const currentMarket = comparableMarket(data.save.market);
    const initialMarket = comparableMarket(startupMarket);
    const canUseInitial = currentMarket.goldClaimLevel === initialMarket.goldClaimLevel &&
      currentMarket.baseAt === initialMarket.baseAt &&
      (stableData(currentMarket) === stableData(initialMarket) ||
        (!currentMarket.claimed && startupMarket?.slot !== data.save.market?.slot));
    const initial = canUseInitial ? { ...data, save: { ...data.save, market: startupMarket } } : data;
    const initialComparable = comparableData(initial);
    return initialComparable !== comparable && await hashData(initialComparable) === base.hash;
  }

  function hashData(serialized) {
    // Hash the canonical snapshot in a fixed envelope using the existing SHA-256 fallback.
    return window.HBCustomCore.hashCard({ name: serialized, image: null });
  }

  function readBase() {
    let base;
    try { base = JSON.parse(storageGet(BASE_KEY)); } catch { return null; }
    return base?.format === 2 && typeof base.username === 'string' && Number.isSafeInteger(base.rev) && base.rev > 0 &&
      typeof base.hash === 'string' && /^[0-9a-f]{64}$/.test(base.hash) ? base : null;
  }

  function saveBase(current, rev, hash, observedRev) {
    if (storageGet(AUTH_KEY) !== current.token) return;
    const username = current.user.username.toLowerCase();
    const stored = readBase();
    // A delayed response must not replace a newer baseline another tab just recorded.
    if (stored?.username === username && stored.rev > rev && stored.rev !== observedRev) return;
    storageSet(BASE_KEY, JSON.stringify({ username, rev, hash, format: 2 }));
  }

  function refreshAccount() {
    if (session?.choice) return;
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
        : tr(current.user.displayName + '（' + current.user.username + '）',
          current.user.displayName + ' (' + current.user.username + ')')
      : tr('正在读取账号…', 'Loading account…');
    panel.querySelector('#hb-cloud-meta').textContent = current.meta
      ? formatTime(current.meta.updatedAt) + ' · ' + formatBytes(current.meta.bytes)
      : current.rev === null ? tr('正在读取云存档…', 'Loading cloud save…') : tr('暂无云存档', 'No cloud save');
    const optIn = panel.querySelector('#hb-cloud-opt-in');
    if (optIn.dataset.writing !== 'true') {
      optIn.checked = current.user?.onBoard ?? false;
      optIn.disabled = !current.user;
    }
  }

  function schedule(delay, current = session) {
    if (!current || current !== session || current.choice || current.reloading) return;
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

  function pauseChoice(current, root) {
    clearTimeout(timer);
    timer = null;
    return current.choice = { root };
  }

  function resumeChoice(current, choice) {
    if (current.choice !== choice) return;
    current.choice = null;
    if (current.rev === null || (current.dirty && !current.blocked) || current.retrying) {
      schedule(current.retrying ? current.backoff : DEBOUNCE, current);
    }
  }

  function choiceIsOpen(current, choice) {
    return current === session && current.choice === choice &&
      choice.root?.isConnected && choice.root.closest('dialog').open;
  }

  function releaseClosedChoice() {
    const current = session;
    if (current?.choice?.root && !choiceIsOpen(current, current.choice)) resumeChoice(current, current.choice);
  }

  async function loadConflict(current, choice) {
    const cloud = await getCloud(current);
    if (current !== session || stopIfStale(current)) return;
    if (!cloud) {
      // The user can explicitly confirm an upload against the empty revision.
      current.conflict = { rev: 0, data: null };
    } else {
      current.conflict = cloud;
    }
    current.backoff = 5000;
    showPhase('conflict');
    if (choice ? choiceIsOpen(current, choice) : !current.choice &&
        document.querySelector('#hb-cloud-conflict, #hb-cloud-account')?.closest('dialog')?.open) {
      const root = openConflict(current);
      if (choice) tell(root, tr('云存档刚刚更新，请重新确认。', 'The cloud save just changed. Review it again.'), true);
    }
  }

  function blockOnInitialConflict(current, cloud) {
    current.blocked = true;
    current.conflict = cloud ?? { rev: 0, data: null };
    showPhase('conflict');
    if (!current.choice && document.querySelector('#hb-cloud-account')?.closest('dialog')?.open) openConflict(current);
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
    if (current !== session || stopIfStale(current)) return;
    if (!cloud) {
      current.rev = 0;
      current.meta = null;
      current.dirty = true;
    } else {
      current.meta = { updatedAt: cloud.updatedAt, bytes: encoder.encode(JSON.stringify(cloud.data)).length };
      const data = snapshot();
      const local = comparableData(data);
      const remote = comparableData(cloud.data);
      const change = current.change;
      const restored = current.restored;
      const justRestored = base?.rev === cloud.rev && restored?.username === username && restored.rev === cloud.rev &&
        restored.savedAt === localTime && !current.dirty;
      if (local === remote || justRestored) {
        const hash = await hashData(local);
        if (current !== session || stopIfStale(current)) return;
        saveBase(current, cloud.rev, hash, storedBase?.rev);
        current.lastSynced = local;
        current.dirty = current.change !== change;
        current.updatedFromCloud = justRestored && restored.automatic && !current.dirty;
      } else if (base?.rev === cloud.rev) {
        current.lastSynced = remote;
        current.dirty = true;
      } else {
        if (base && cloud.rev > base.rev && await matchesBase(base, data, local)) {
          const hash = await hashData(remote);
          if (current !== session || current.choice) return;
          if ((current.change === change || comparableData(snapshot()) === local) && !HB.isStale() &&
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

  async function upload(current, baseRev, hidden, choice) {
    const data = snapshot();
    const comparable = comparableData(data);
    const change = current.change;
    const observedRev = readBase()?.rev;
    const body = JSON.stringify({ baseRev, data, stats: HB.stats() });
    const keepalive = hidden && encoder.encode(body).length < 60_000;
    if (stopIfStale(current)) return;
    try {
      const result = await api('sync', { method: 'PUT', body, current, keepalive });
      if (current !== session || stopIfStale(current)) return;
      const hash = await hashData(comparable);
      if (current !== session || stopIfStale(current)) return;
      current.rev = result.rev;
      saveBase(current, result.rev, hash, observedRev);
      current.lastSynced = comparable;
      current.meta = { updatedAt: result.updatedAt, bytes: encoder.encode(JSON.stringify(data)).length };
      current.dirty = current.change !== change;
      current.blocked = false;
      current.conflict = null;
      current.updatedFromCloud = false;
      current.backoff = 5000;
      current.notice = result.boardRejected
        ? tr('云存档已保存，排行榜统计未通过校验。', 'Cloud save synced. The leaderboard stats failed validation.') : '';
      showPhase(current.dirty ? 'pending' : 'clean');
      refreshAccount();
      if (current.dirty) schedule(document.hidden ? 0 : DEBOUNCE, current);
    } catch (error) {
      if (current !== session || stopIfStale(current)) return;
      if (error.status !== 409) throw error;
      current.blocked = true;
      current.conflict = null;
      showPhase('conflict');
      await loadConflict(current, choice);
    }
  }

  function stopIfStale(current) {
    if (!HB.isStale()) return false;
    current.notice = staleMessage();
    showPhase('stale');
    return true;
  }

  function run(current = session, { hidden = false, force = false, choice } = {}) {
    if (!current || current !== session || current.running || current.reloading || (current.choice ?? undefined) !== choice) return;
    const running = runSync(current, { hidden, force, choice }).finally(() => {
      current.running = null;
    });
    current.running = running;
    return running;
  }

  async function runSync(current, { hidden, force, choice }) {
    clearTimeout(timer);
    timer = null;
    if (stopIfStale(current)) return;
    if (navigator.onLine === false) {
      showPhase(current.blocked ? 'conflict' : 'offline');
      return;
    }
    current.retrying = false;
    current.notice = '';
    if (!current.blocked) showPhase('syncing');
    try {
      if (current.rev === null) await initialize(current);
      if (current !== session || current.reloading || (current.choice ?? undefined) !== choice || stopIfStale(current)) return;
      if (current.blocked) {
        if (choice && choiceIsOpen(current, choice) && current.conflict?.rev === choice.cloudRev) {
          await upload(current, choice.cloudRev, hidden, choice);
        } else if (choice || !current.conflict) {
          await loadConflict(current, choice);
        }
      } else if (current.lastSynced !== undefined && (current.dirty || force) &&
          comparableData(snapshot()) === current.lastSynced) {
        current.dirty = false;
        if (force) {
          current.initialBase = readBase();
          await initialize(current);
        }
        if (current !== session || current.choice || current.blocked || current.reloading || phase === 'stale') return;
        if (current.dirty) await upload(current, current.rev, hidden);
        else showPhase('clean');
      } else if (current.dirty || force) {
        await upload(current, current.rev, hidden);
      } else {
        current.backoff = 5000;
        showPhase('clean');
      }
    } catch (error) {
      retry(current, error);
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
      change: 0, running: null, choice: null, retrying: false, notice: '', backoff: 5000,
      restored, initialBase,
    };
    showPhase('pending');
    return session;
  }

  function markDirty() {
    if (HB.isStale()) {
      if (session) stopIfStale(session);
      return;
    }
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
      ? new Date(value).toLocaleString(chinese() ? 'zh-CN' : 'en') : tr('未知', 'Unknown');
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
    const login = tr('登录', 'Sign in');
    const signUp = tr('注册', 'Create account');
    const root = panel(accountTitle(), 'account',
      '<div class="hb-actions" aria-label="' + tr('账号操作', 'Account actions') + '">' +
      '<button type="button" class="hb-button" data-cloud="login" aria-pressed="' + !register + '">' + login + '</button>' +
      '<button type="button" class="hb-button" data-cloud="register" aria-pressed="' + register + '">' + signUp + '</button></div>' +
      '<p>' + tr('登录是可选的，只用于云端备份和排行榜。不收集邮箱，忘记密码无法找回，请自行备份。',
        'An account is optional and lets you back up your save and join the leaderboard. We don’t collect email addresses or offer password recovery. Keep a local backup.') + '</p>' +
      '<form class="hb-stack"><label class="hb-field">' + tr('用户名', 'Username') +
      '<input name="username" required maxlength="40" autocomplete="username"></label>' +
      '<label class="hb-field">' + tr('密码', 'Password') + '<input name="password" type="password" required maxlength="256" autocomplete="' +
      (register ? 'new-password' : 'current-password') + '"></label>' +
      (register ? '<label class="hb-cloud-check"><input name="onBoard" type="checkbox" checked> ' +
        tr('参加排行榜', 'Join the leaderboard') + '</label>' : '') +
      '<button type="submit" class="hb-button hb-primary">' + (register ? signUp : login) + '</button></form>' +
      '<div class="hb-actions">' + button('board', boardTitle()) + button('close', tr('关闭', 'Close')) + '</div>');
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
    const root = panel(accountTitle(), 'account',
      '<b id="hb-cloud-name"></b><p>' + tr('云存档', 'Cloud save') + ' · <span id="hb-cloud-meta"></span></p>' +
      '<p id="hb-cloud-phase"></p>' +
      '<label class="hb-cloud-check"><input id="hb-cloud-opt-in" type="checkbox"> ' +
      tr('参加排行榜', 'Join the leaderboard') + '</label>' +
      '<div class="hb-actions">' + button('sync', tr('立即同步', 'Sync now'), 'hb-primary') +
      button('restore', tr('从云端恢复', 'Restore from cloud')) +
      button('board', boardTitle()) + button('password', tr('修改密码', 'Change password')) +
      button('logout-others', tr('下线其他设备', 'Sign out other devices')) +
      button('logout', tr('退出登录', 'Sign out')) +
      button('delete', tr('注销账号', 'Delete account'), 'hb-danger') + button('close', tr('关闭', 'Close')) + '</div>');
    root.dataset.view = 'account';
    fillAccount(root, current);
    showPhase(phase);
    tell(root, current.notice);
    click(root, 'sync', async () => {
      if (current.choice) return;
      if (HB.isStale()) {
        stopIfStale(current);
        return tell(root, current.notice, true);
      }
      if (current.conflict) return openConflict(current);
      await run(current, { force: true });
      if (current.conflict && root.isConnected && root.closest('dialog').open) return openConflict(current);
      tell(root, current.notice || phaseLabel(phase), !!current.notice && phase !== 'clean');
    });
    click(root, 'restore', async event => {
      if (current.choice || current.reloading) return;
      const control = event.currentTarget;
      control.disabled = true;
      const choice = pauseChoice(current, root);
      try {
        await current.running;
        if (!choiceIsOpen(current, choice) || current.reloading) return;
        if (!current.user) return tell(root, current.notice || phaseLabel(phase), true);
        const cloud = await getCloud(current);
        if (!choiceIsOpen(current, choice)) return;
        if (cloud) openRestore(current, cloud);
        else tell(root, tr('暂无云存档。', 'There is no cloud save yet.'));
      } catch (error) {
        tell(root, error.message, true);
      } finally {
        resumeChoice(current, choice);
        control.disabled = false;
      }
    });
    click(root, 'board', () => openBoard('score', openAccount));
    click(root, 'password', () => openPassword(current));
    click(root, 'logout-others', async event => {
      const control = event.currentTarget;
      control.disabled = true;
      try {
        const result = await api('auth/logout-others', { method: 'POST', current });
        tell(root, result.revoked
          ? tr(`已下线 ${result.revoked} 台其他设备。`, `Signed out ${result.revoked} other ${result.revoked === 1 ? 'device' : 'devices'}.`)
          : tr('当前没有其他已登录设备。', 'No other signed-in devices were found.'));
      } catch (error) {
        tell(root, error.message, true);
      } finally {
        control.disabled = false;
      }
    });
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
        tell(root, tr('排行榜设置已保存。', 'Leaderboard setting saved.'));
      } catch (error) {
        tell(root, error.message, true);
      } finally {
        delete checkbox.dataset.writing;
        fillAccount(root, current);
      }
    });
  }

  function openPassword(current) {
    const root = panel(tr('修改密码', 'Change password'), 'account',
      '<p>' + tr('修改密码后，其他已登录设备会自动下线，当前设备保持登录。',
        'Changing your password signs out other devices while keeping this device signed in.') + '</p>' +
      '<form class="hb-stack">' +
      '<label class="hb-field">' + tr('当前密码', 'Current password') +
      '<input type="password" name="currentPassword" required maxlength="256" autocomplete="current-password"></label>' +
      '<label class="hb-field">' + tr('新密码（8–128 位）', 'New password (8–128 chars)') +
      '<input type="password" name="newPassword" required minlength="8" maxlength="256" autocomplete="new-password"></label>' +
      '<label class="hb-field">' + tr('确认新密码', 'Confirm new password') +
      '<input type="password" name="confirmPassword" required minlength="8" maxlength="256" autocomplete="new-password"></label>' +
      '<button type="submit" class="hb-button hb-primary">' + tr('保存新密码', 'Save new password') + '</button></form>' +
      '<div class="hb-actions">' + button('back', tr('返回', 'Back')) + '</div>', openAccount);
    click(root, 'back', openAccount);
    formAction(root, async fields => {
      const currentPassword = fields.get('currentPassword');
      const newPassword = fields.get('newPassword');
      if (newPassword !== fields.get('confirmPassword')) {
        throw new Error(tr('两次输入的新密码不一致。', 'The new passwords do not match.'));
      }
      const result = await api('auth/password', {
        method: 'POST', current, body: JSON.stringify({ currentPassword, newPassword }),
      });
      current.notice = result.revoked
        ? tr(`密码已更新，已下线 ${result.revoked} 台其他设备。`, `Password updated. Signed out ${result.revoked} other ${result.revoked === 1 ? 'device' : 'devices'}.`)
        : tr('密码已更新。', 'Password updated.');
      openAccount();
    });
  }

  function describe(root, selector, data, time) {
    if (!data) {
      root.querySelector(selector).textContent = tr('暂无云存档', 'No cloud save');
      return;
    }
    const summary = HB.summarizeSave(data.save);
    const { cards, level, meme, acg = 0 } = summary;
    const acgPart = acg > 0 ? tr(` · ${acg} 种二次元`, ` · ${acg} ACG`) : '';
    root.querySelector(selector).textContent = tr(
      `${cards} 张卡 · 等级 ${level} · ${meme} 种迷因`,
      `${cards} ${cards === 1 ? 'card' : 'cards'} · Level ${level} · ${meme} ${meme === 1 ? 'meme' : 'memes'}`,
    ) + acgPart + ' · ' + formatTime(time);
  }

  function applyCloudSave(current, cloud, hash, observedRev, automatic = false) {
    if (stopIfStale(current)) return;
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

  async function restore(current, cloud, choice, conflict, control) {
    if (!choiceIsOpen(current, choice) || current.reloading || choice.confirming || current.running) return;
    const root = choice.root;
    choice.confirming = control.disabled = true;
    try {
      if (stopIfStale(current)) return tell(root, current.notice, true);
      const observedRev = readBase()?.rev;
      const hash = await hashData(comparableData(cloud.data));
      if (!choiceIsOpen(current, choice)) return;
      const latest = await getCloud(current) ?? { rev: 0, data: null };
      if (!choiceIsOpen(current, choice)) return;
      if (latest.rev !== cloud.rev) {
        if (current.blocked) current.conflict = latest;
        const next = conflict ? openConflict(current) : openRestore(current, latest);
        tell(next, tr('云存档刚刚更新，请重新确认。', 'The cloud save just changed. Review it again.'), true);
        return;
      }
      if (stopIfStale(current)) tell(root, current.notice, true);
      else if (storageGet(AUTH_KEY) === current.token) applyCloudSave(current, latest, hash, observedRev);
    } catch (error) {
      tell(root, error.message, true);
    } finally {
      choice.confirming = control.disabled = false;
    }
  }

  function restorePanel(title, current, cloud, actions, conflict = false) {
    const choice = pauseChoice(current, null);
    const summaries = '<div class="hb-grid"><section class="hb-section"><h3>' + tr('本地存档', 'Local save') +
      '</h3><p id="hb-cloud-local"></p></section><section class="hb-section"><h3>' + tr('云端存档', 'Cloud save') +
      '</h3><p id="hb-cloud-remote"></p></section></div>';
    const root = panel(title, 'conflict', summaries +
      '<p>' + tr('使用云端前会先下载本地存档备份。', 'Restoring from the cloud downloads a backup of your local save first.') +
      '</p><div class="hb-actions">' +
      button('use-cloud', tr('使用云端（本地将被覆盖）', 'Use cloud save (replaces local save)'), 'hb-primary') +
      actions + button('back', tr('返回', 'Back')) + '</div>', openAccount);
    choice.root = root;
    choice.cloudRev = cloud.rev;
    describe(root, '#hb-cloud-local', snapshot(), localTime);
    describe(root, '#hb-cloud-remote', cloud.data, cloud.updatedAt);
    root.querySelector('[data-cloud="use-cloud"]').disabled = !cloud.data;
    click(root, 'use-cloud', event => restore(current, cloud, choice, conflict, event.currentTarget));
    click(root, 'back', openAccount);
    return root;
  }

  function openConflict(current) {
    if (current !== session) return;
    if (!current.conflict) return openAccount();
    const root = restorePanel(tr('选择要保留的存档', 'Choose which save to keep'), current, current.conflict,
      button('use-local', tr('上传本地（云端将被覆盖）', 'Upload local save (replaces cloud save)')), true);
    const choice = current.choice;
    click(root, 'use-local', async event => {
      if (!choiceIsOpen(current, choice) || choice.confirming || current.running) return;
      const control = event.currentTarget;
      control.disabled = true;
      await run(current, { choice });
      if (current === session && !current.blocked && root.isConnected && root.closest('dialog').open) {
        openAccount();
      } else {
        tell(root, current.notice || phaseLabel(phase), !!current.notice);
        control.disabled = false;
      }
    });
    return root;
  }

  function openRestore(current, cloud) {
    return restorePanel(tr('从云端恢复', 'Restore from cloud'), current, cloud, '');
  }

  function openDelete(current) {
    const root = panel(tr('注销账号', 'Delete account'), 'account',
      '<p>' + tr('注销会永久删除账号、云存档和排行榜记录。请输入密码确认。',
        'Deleting your account permanently removes the account, cloud save, and leaderboard entries. Enter your password to confirm.') + '</p>' +
      '<form class="hb-stack"><label class="hb-field">' + tr('密码', 'Password') +
      '<input type="password" name="password" required maxlength="256" autocomplete="current-password"></label>' +
      '<button type="submit" class="hb-button hb-danger">' + tr('确认注销账号', 'Confirm account deletion') + '</button></form>' +
      '<div class="hb-actions">' + button('back', tr('返回', 'Back')) + '</div>', openAccount);
    click(root, 'back', openAccount);
    formAction(root, async fields => {
      await api('me', { method: 'DELETE', current, body: JSON.stringify({ password: fields.get('password') }) });
      endSession(current);
    });
  }

  async function openBoard(board = 'score', back) {
    const tabs = Object.entries(boards).map(([key, label]) =>
      '<button type="button" class="hb-button" data-cloud="' + key + '" aria-pressed="' +
      (key === board) + '">' + tr(...label) + '</button>').join('');
    const [zhBoard, enBoard] = boards[board];
    const root = panel(boardTitle(), 'board', '<div class="hb-actions" aria-label="' +
      tr('排行榜分类', 'Leaderboard categories') + '">' + tabs + '</div>' +
      '<p id="hb-board-me"></p><ol class="hb-board-list" aria-label="' + tr(zhBoard + '前 50 名', enBoard + ' top 50') + '"></ol>' +
      '<p class="hb-board-footnote">' + tr('排行榜数据由客户端上传，仅统计亲手抽到的卡（礼物码领取与自制卡不计），仅供娱乐。',
        'The leaderboard uses scores uploaded by players for fun. Only cards drawn from packs count. Gift and custom cards are excluded.') + '</p>' +
      '<div class="hb-actions">' + button('back', back ? tr('返回账号', 'Back to account') : tr('关闭', 'Close')) + '</div>', back);
    for (const key of Object.keys(boards)) click(root, key, () => openBoard(key, back));
    click(root, 'back', back || HB.closeDialog);
    tell(root, tr('正在加载…', 'Loading…'));
    const url = 'leaderboard?board=' + board + '&limit=50';
    try {
      const result = await api(url, { current: session }).catch(error => {
        if (error.status === 401) return api(url);
        throw error;
      });
      if (!root.isConnected) return;
      tell(root, result.entries.length ? '' : tr('暂无上榜记录。', 'No leaderboard entries yet.'));
      root.querySelector('#hb-board-me').textContent = result.me
        ? tr(`我的名次 · 第 ${result.me.rank} 名`, `My rank · #${result.me.rank}`) + ' · ' + result.me.value
        : session ? tr('暂无个人名次', 'You are not ranked yet') : '';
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
  dialog?.addEventListener('hb-dialog-open', releaseClosedChoice);
  dialog?.addEventListener('close', releaseClosedChoice);
  HB.onSave(markDirty);
  document.addEventListener('langchange', () => {
    trophyEntry.textContent = boardTitle();
    showPhase(phase);
    markDirty();
  });
  function flushOnHide() {
    if (session?.dirty && !session.blocked && !session.retrying) run(session, { hidden: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushOnHide();
  });
  window.addEventListener('pagehide', flushOnHide);
  window.addEventListener('online', () => {
    if (!session || stopIfStale(session)) return;
    if (session.dirty || session.blocked || session.rev === null) run(session);
    else showPhase('clean');
  });
  window.addEventListener('offline', () => {
    if (session && !session.blocked && !stopIfStale(session)) showPhase('offline');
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
