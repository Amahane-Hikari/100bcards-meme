import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as settle } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../ext/workshop.js', import.meta.url), 'utf8')
  .replace(/^import .*\r?\n/, '');
const core = readFileSync(new URL('../ext/custom-core.js', import.meta.url), 'utf8');
const gameHtml = readFileSync(new URL('../../100bcards.html', import.meta.url), 'utf8');
const reloadBridge = gameHtml.slice(gameHtml.indexOf('function reloadArchive('), gameHtml.indexOf('function writeArchiveEntries('));
const key = '100b-workshop-draft-v1';

function element(properties = {}) {
  const children = new Map();
  return Object.assign(new EventTarget(), {
    value: '', dataset: {}, classList: { toggle() {} }, focus() {}, setAttribute() {}, removeAttribute() {},
    querySelector(selector) {
      if (!children.has(selector)) children.set(selector, element());
      return children.get(selector);
    },
    querySelectorAll: () => [],
  }, properties);
}

function openWorkshop({
  stored, rejectWrite = () => false, registry = new Map(), stale = false, language = 'zh',
  useReloadBridge = false, decode = async () => {},
} = {}) {
  let beforeReload, editor, timer, submitted, download, draftAtReload, reloads = 0, confirmDiscard = false;
  const document = element(), window = element();
  const modal = document.querySelector('#dialog');
  const canvas = {
    width: 336, height: 176,
    getContext() {
      return { clearRect() {}, fillRect() {}, drawImage: source => { this.imageSource = source.src ?? source.imageSource; } };
    },
    toDataURL(type) { return this.imageSource ? `data:${type};base64,bmV3LWltYWdl` : 'data:,'; },
  };
  function fields(markup) {
    // The fixture models the form controls used by the editor and its draft collector.
    const result = [];
    for (const match of markup.matchAll(/<(input|select|textarea)\b([^>]*)(?:>([^<]*))?/g)) {
      const [, tag, attrs, body] = match;
      const attr = name => attrs.match(new RegExp('(?:^|\\s)' + name + '="([^"]*)"'))?.[1];
      const name = attr('name'), id = attr('id'), type = attr('type') || tag;
      if (!name && id !== 'hb-talent-search') continue;
      result.push(element({ name, id, type, checked: /\bchecked\b/.test(attrs),
        value: attr('value') ?? (tag === 'textarea' ? body ?? '' : ''),
        get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); },
      }));
    }
    return result;
  }
  window.HB = {
    language: () => language, attributes: () => Array(6).fill('attribute'),
    abilities: () => [{ name: '讲故事', label: '讲故事' }], rankForScore: () => ({ rank: 1, tier: 0 }),
    custom: {
      get: id => registry.get(id),
      upsert(card) {
        submitted = card;
        const saved = { ...card, id: card.id ?? Math.max(100000100000, ...registry.keys()) + 1 };
        registry.set(saved.id, saved);
        return saved;
      },
    },
    isStale: () => stale,
    onBeforeReload(callback) { beforeReload = callback; },
    openDialog(_title, markup) {
      const controls = fields(markup);
      const elements = Object.fromEntries(controls.map(field => [field.name || field.id, field]));
      elements.tier = { get value() { return controls.find(field => field.name === 'tier' && field.checked)?.value; } };
      editor = element({ elements, querySelectorAll: () => controls });
      const lookup = editor.querySelector.bind(editor);
      const artwork = lookup('.hb-image-controls');
      const query = artwork.querySelector.bind(artwork);
      artwork.querySelector = selector => Object.assign(query(selector), canvas);
      editor.querySelector = selector => elements[selector.slice(1)] ?? lookup(selector);
      // The actual editor asks for score rows separately from named form controls.
      editor.querySelectorAll = selector => selector === '[data-score]' ? [] : controls;
      document.querySelector('#dialogBody > .hb-panel').querySelector = () => editor;
      modal.open = true;
    },
    closeDialog() { modal.open = false; modal.dispatchEvent(new Event('close')); },
  };
  document.querySelector('#dialogBody > .hb-panel').closest = () => modal;
  window.sessionStorage = {
    getItem: () => stored,
    setItem(_key, value) {
      if (rejectWrite(JSON.parse(value))) throw new Error('QuotaExceededError');
      stored = value;
    },
    removeItem() { stored = null; },
  };
  const staleDialog = document.querySelector('#hb-archive-stale');
  staleDialog.showModal = () => { staleDialog.open = true; };
  document.createElement = tag => tag === 'canvas' ? { ...canvas } : { click() {} };
  const ctx = {
    window, document, Event, CustomEvent, Blob,
    Image: class { naturalWidth = 640; naturalHeight = 480; decode() { return decode(this.src); } },
    location: { reload() { draftAtReload = stored; reloads++; } },
    confirm: () => confirmDiscard,
    URL: { createObjectURL(blob) { download = blob; return 'blob:draft'; }, revokeObjectURL() {} },
    addEventListener: window.addEventListener.bind(window),
    setTimeout(callback) { timer = callback; return 1; },
    clearTimeout() { timer = null; }, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
  };
  if (useReloadBridge) {
    Object.assign(ctx, {
      LANG: language, reloadListeners: new Set(), STORE: 'save', CUSTOM_STORE: 'custom',
      saveRaw: null, customRaw: null, archiveNeedsRepair: false, localStorage: { getItem: () => null },
      byId: id => id === 'hb-editor' ? editor : document.querySelector('#' + id),
    });
    runInNewContext(`
      let archiveReloading=false, reloadWhenVisible=false, archiveStale=false, archiveWatchReady=false;
      ${reloadBridge}
      window.HB.isStale = isStale;
      window.HB.onBeforeReload = cb => reloadListeners.add(cb);
      watchArchive();
    `, ctx);
  }
  runInNewContext(core + '\nwindow.HBCustomCore = HBCustomCore;\n' + source, ctx);
  return {
    get editor() { return editor; },
    get rawDraft() { return stored; },
    get draftAtReload() { return JSON.parse(draftAtReload); },
    get submitted() { return submitted; },
    open(id) {
      const entry = { id: id ? 'hb-edit-card' : 'hb-workshop', dataset: { id }, closest: () => entry };
      document.dispatchEvent(Object.defineProperty(new Event('click'), 'target', { value: entry }));
    },
    submit() { editor.dispatchEvent(new Event('submit', { cancelable: true })); },
    paste() {
      editor.dispatchEvent(new CustomEvent('hb-paste-image', { detail: new Blob(['image'], { type: 'image/png' }) }));
    },
    beforeReload() { return beforeReload(); },
    pagehide() { window.dispatchEvent(new Event('pagehide')); },
    pageshow(persisted) { window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted })); },
    tick() { timer?.(); },
    draft() { return JSON.parse(window.sessionStorage.getItem(key)); },
    get reloads() { return reloads; },
    get download() { return download; },
    confirmDiscard() { confirmDiscard = true; },
    staleAction(action) { document.querySelector('#hb-stale-' + action).dispatchEvent(new Event('click')); },
    staleButton(action) { return document.querySelector('#hb-stale-' + action); },
    staleText() { return document.querySelector('#hb-stale-detail').textContent; },
    setHidden(hidden) {
      document.hidden = hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    },
    staleEvent() {
      window.dispatchEvent(Object.assign(new Event('storage'), { storageArea: ctx.localStorage, key: 'save' }));
    },
  };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

for (const trigger of ['manual', 'automatic']) {
  test(`${trigger} stale reload waits for the selected image and stashes it before reload`, async () => {
    const { promise, resolve } = deferred();
    const writes = [];
    const game = openWorkshop({
      useReloadBridge: true, decode: () => promise,
      rejectWrite(draft) { writes.push(draft); return false; },
    });
    game.open();
    game.editor.elements.imageMode.value = 'photo';
    game.editor.elements.name.value = 'Before image selection';
    game.editor.dispatchEvent(new Event('input'));
    game.tick();
    game.editor.elements.name.value = 'Latest edit';
    game.paste();
    game.editor.dispatchEvent(new Event('input'));
    game.tick();
    if (trigger === 'automatic') game.setHidden(true);
    game.staleEvent();
    if (trigger === 'manual') game.staleAction('reload');
    else game.setHidden(false);

    assert.equal(game.reloads, 0);
    assert.equal(writes.length, 1);
    assert.equal(game.draft().fields.name, 'Before image selection');
    assert.equal(game.editor.elements.name.value, 'Latest edit');
    assert.equal(game.staleButton('export').hidden, true);
    assert.equal(game.staleButton('reload').disabled, true);

    resolve();
    await settle();
    game.tick();
    assert.deepEqual(game.draft().artwork.image, { mode: 'photo', data: 'data:image/jpeg;base64,bmV3LWltYWdl' });
    assert.equal(game.draft().fields.name, 'Latest edit');
    assert.ok(writes.slice(1).every(draft => draft.artwork.image));
    if (trigger === 'manual') {
      assert.equal(game.reloads, 0);
      assert.equal(game.staleButton('reload').disabled, false);
      game.staleAction('reload');
    }
    assert.equal(game.reloads, 1);
    assert.deepEqual(game.draftAtReload, game.draft());
  });
}

test('a failed image decode uses the stale draft export or discard prompt', async () => {
  const { promise, reject } = deferred();
  const game = openWorkshop({ useReloadBridge: true, decode: () => promise, language: 'en' });
  game.open();
  game.editor.elements.name.value = 'Keep this text';
  game.paste();
  game.setHidden(true);
  game.staleEvent();
  game.setHidden(false);
  assert.equal(game.reloads, 0);

  reject(new Error('Invalid image'));
  await settle();
  game.tick();
  assert.equal(game.reloads, 0);
  assert.equal(game.rawDraft, undefined);
  assert.match(game.staleText(), /could not be saved/);
  assert.equal(game.staleButton('reload').hidden, true);
  assert.equal(game.staleButton('discard').hidden, false);
  game.staleAction('export');
  assert.equal(JSON.parse(await game.download.text()).fields.name, 'Keep this text');
});

for (const succeeded of [true, false]) {
  test(`persisted pageshow settles a stale draft after image decode ${succeeded ? 'succeeds' : 'fails'}`, async () => {
    const { promise, resolve, reject } = deferred();
    const game = openWorkshop({ useReloadBridge: true, decode: () => promise });
    game.open();
    game.editor.elements.name.value = 'Keep this draft';
    game.paste();
    game.staleEvent();
    game.staleAction('reload');
    assert.equal(game.staleButton('reload').disabled, true);

    if (succeeded) resolve();
    else reject(new Error('Invalid image'));
    await settle();
    game.pagehide();
    assert.equal(game.reloads, 0);
    assert.equal(game.staleButton('reload').disabled, true);
    game.pageshow(true);

    if (succeeded) {
      assert.equal(game.staleButton('reload').disabled, false);
      assert.equal(game.staleButton('export').hidden, true);
      assert.equal(game.draft().artwork.image.data, 'data:image/jpeg;base64,bmV3LWltYWdl');
      game.staleAction('reload');
      assert.deepEqual(game.draftAtReload, game.draft());
    } else {
      assert.equal(game.rawDraft, undefined);
      assert.equal(game.staleButton('reload').hidden, true);
      assert.equal(game.staleButton('export').hidden, false);
      assert.equal(game.staleButton('discard').hidden, false);
      assert.equal(game.staleButton('export').textContent, '导出草稿');
      assert.equal(game.staleButton('discard').textContent, '放弃草稿并刷新');
      game.staleAction('export');
      assert.equal(JSON.parse(await game.download.text()).fields.name, 'Keep this draft');
      game.confirmDiscard();
      game.staleAction('discard');
    }
    assert.equal(game.reloads, 1);
  });
}

test('workshop draft restores incomplete fields, talent choices and artwork after reload', async () => {
  const game = openWorkshop();
  game.open();
  Object.assign(game.editor.elements.name, { value: '工坊草稿' });
  Object.assign(game.editor.elements.ageYears, { value: '' });
  Object.assign(game.editor.elements.note, { value: '第一行\n第二行' });
  game.editor.dispatchEvent(new Event('input'));
  game.tick();
  assert.equal(game.draft().fields.name, '工坊草稿');
  game.editor.elements.attr2.value = '177';
  game.beforeReload();
  const draft = game.draft();
  draft.id = 100000100001;
  draft.tags = [['讲故事', 2]];
  draft.fields.ageYears = '';
  draft.fields.dither = true;
  draft.fields.imageMode = 'pixel';
  draft.fields.colors = '32';
  draft.artwork.image = { mode: 'pixel', data: 'data:image/png;base64,fixture' };
  const reload = openWorkshop({ stored: JSON.stringify(draft) });
  await settle();
  assert.equal(reload.editor.elements.ageYears.value, '');
  assert.equal(reload.editor.querySelector('.hb-editor-footer').querySelector('[data-hb-status]').textContent, '已恢复未保存的草稿');
  reload.pagehide();
  assert.deepEqual(reload.draft().fields, { ...draft.fields, zoom: '1' });
  assert.deepEqual(reload.draft().tags, draft.tags);
  assert.deepEqual(reload.draft().artwork.image, draft.artwork.image);
  reload.editor.elements.ageYears.value = '18';
  reload.editor.elements.ageMonths.value = '0';
  reload.editor.elements.lifeYears.value = reload.editor.elements.lifeMonths.value = '';
  reload.submit();
  assert.equal(reload.submitted.id, undefined);
  assert.equal(reload.rawDraft, null);
});

const originalCard = {
  id: 100000100001, name: 'Original', latin: '', female: false, birthYear: 2000, age: 216,
  life: null, role: 'Writer', region: '', tier: 1, attr: [50, 50, 50, 50, 50, 50],
  tags: [], wish: '', note: '', image: null,
};

test('a same-card draft restores as a new card after another tab saves an edit', () => {
  const { id } = originalCard;
  const registry = new Map([[id, originalCard]]);
  const tabA = openWorkshop({ registry });
  const tabB = openWorkshop({ registry, stale: true });
  tabA.open(id);
  tabB.open(id);
  tabB.editor.elements.name.value = 'New name from B';
  tabB.editor.dispatchEvent(new Event('input'));
  tabB.tick();
  tabA.editor.elements.role.value = 'Editor';
  tabA.submit();
  assert.equal(registry.get(id).role, 'Editor');
  tabB.beforeReload();

  const reloaded = openWorkshop({ registry, stored: tabB.rawDraft });
  const footer = reloaded.editor.querySelector('.hb-editor-footer');
  assert.equal(footer.querySelector('[data-hb-status]').textContent, '这张卡已在其他标签页修改，草稿将另存为新卡');
  reloaded.pagehide();
  assert.equal(reloaded.draft().id, undefined);
  reloaded.submit();
  assert.equal(registry.get(id).role, 'Editor');
  assert.equal(registry.get(id).name, originalCard.name);
  assert.equal(registry.size, 2);
  assert.equal(registry.get(id + 1).name, 'New name from B');
  assert.equal(registry.get(id + 1).role, originalCard.role);
});

test('a matching workshop draft still updates its original card', () => {
  const { id } = originalCard;
  const registry = new Map([[id, originalCard]]);
  const tab = openWorkshop({ registry });
  tab.open(id);
  tab.editor.elements.name.value = 'Renamed';
  tab.pagehide();
  registry.set(id, { ...originalCard, fav: true });
  const reloaded = openWorkshop({ registry, stored: tab.rawDraft });
  reloaded.submit();
  assert.equal(registry.size, 1);
  assert.equal(registry.get(id).name, 'Renamed');
});

test('a fingerprint-free workshop draft cannot replace an existing card', () => {
  const { id } = originalCard;
  const registry = new Map([[id, originalCard]]);
  const tab = openWorkshop({ registry });
  tab.open(id);
  tab.editor.elements.name.value = 'Older draft';
  tab.pagehide();
  const draft = tab.draft();
  assert.equal(typeof draft.fingerprint, 'string');
  delete draft.fingerprint;
  const reloaded = openWorkshop({ registry, stored: JSON.stringify(draft), language: 'en' });
  const footer = reloaded.editor.querySelector('.hb-editor-footer');
  assert.match(footer.querySelector('[data-hb-status]').textContent, /original card version could not be verified/);
  reloaded.submit();
  assert.equal(registry.get(id).name, originalCard.name);
  assert.equal(registry.get(id + 1).name, 'Older draft');
});

test('workshop draft falls back to result artwork on quota failure and preserves stale edits', async () => {
  const image = { mode: 'photo', data: 'data:image/jpeg;base64,result' };
  const initial = { fields: { name: 'draft', imageMode: 'photo', zoom: '2' }, tags: [],
    artwork: { image, source: 'data:image/jpeg;base64,source', panX: 12, panY: 7 } };
  const game = openWorkshop({ stored: JSON.stringify(initial), rejectWrite: draft => draft.artwork.source, stale: true, language: 'en' });
  await settle();
  game.editor.elements.note.value = 'unsaved';
  game.submit();
  assert.equal(game.submitted, undefined);
  assert.match(game.editor.querySelector('.hb-editor-footer').querySelector('[data-hb-status]').textContent, /Reload to continue/);
  assert.equal(game.draft().fields.note, 'unsaved');
  assert.deepEqual(game.draft().artwork.image, image);
  assert.equal(game.draft().artwork.source, undefined);
  const full = openWorkshop({ stored: JSON.stringify(initial), rejectWrite: () => true });
  await settle();
  assert.equal(full.beforeReload(), false);
  assert.deepEqual(full.draft(), initial);
  full.editor.querySelector('[data-hb-action="close"]').dispatchEvent(new Event('click'));
  assert.equal(full.rawDraft, null);
});

for (const [trigger, language] of [['manual', 'zh'], ['automatic', 'en']]) {
  test(`${trigger} stale reload preserves the latest edits when both draft writes fail`, async () => {
    let reject = false;
    const attempts = [];
    const game = openWorkshop({
      useReloadBridge: true, language,
      rejectWrite(draft) { attempts.push(draft.fields.name); return reject; },
    });
    game.open();
    game.editor.elements.name.value = 'First draft';
    game.editor.dispatchEvent(new Event('input'));
    game.tick();
    assert.equal(game.draft().fields.name, 'First draft');
    game.editor.elements.name.value = 'Latest edit';
    reject = true;

    if (trigger === 'automatic') game.setHidden(true);
    game.staleEvent();
    assert.equal(game.reloads, 0);
    if (trigger === 'manual') {
      assert.equal(game.staleButton('export').hidden, true);
      assert.equal(game.staleButton('discard').hidden, true);
      game.staleAction('reload');
    } else game.setHidden(false);
    assert.deepEqual(attempts, ['First draft', 'Latest edit', 'Latest edit']);
    assert.equal(game.reloads, 0);
    assert.equal(game.editor.elements.name.value, 'Latest edit');
    assert.equal(game.draft().fields.name, 'First draft');
    assert.match(game.staleText(), language === 'zh' ? /暂存失败/ : /could not be saved/);
    assert.equal(game.staleButton('reload').hidden, true);
    assert.equal(game.staleButton('export').hidden, false);
    assert.equal(game.staleButton('discard').hidden, false);

    game.setHidden(true);
    game.setHidden(false);
    game.staleAction('export');
    assert.equal(JSON.parse(await game.download.text()).fields.name, 'Latest edit');
    game.staleAction('discard');
    assert.equal(game.reloads, 0);
    assert.equal(game.editor.elements.name.value, 'Latest edit');
    game.confirmDiscard();
    game.staleAction('discard');
    game.pagehide();
    assert.equal(game.reloads, 1);
    assert.equal(game.rawDraft, null);
    assert.equal(attempts.length, 3);
  });
}
