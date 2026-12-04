import { pixelate } from './pixelate.js';

const HB = window.HB;
const tiers = ['N', 'R', 'SR', 'SSR', 'UR'];
const maxCodeFileBytes = 180 * 1024;
const maxBackupFileBytes = 42 * 1024 * 1024;
const draftKey = '100b-workshop-draft-v1';
let activeDraft;

function readDraft() {
  try {
    const draft = JSON.parse(window.sessionStorage.getItem(draftKey));
    if (draft?.fields && Array.isArray(draft.tags)) return draft;
  } catch { /* Storage can be unavailable or contain an unreadable draft. */ }
}

function writeDraft(draft) {
  try {
    window.sessionStorage.setItem(draftKey, JSON.stringify(draft));
  } catch {
    try {
      const { source, ...artwork } = draft.artwork;
      window.sessionStorage.setItem(draftKey, JSON.stringify({ ...draft, artwork }));
    } catch { return false; }
  }
  return true;
}

function discardDraft() {
  activeDraft?.stop();
  activeDraft = undefined;
  try { window.sessionStorage.removeItem(draftKey); } catch { /* Storage is disabled. */ }
}
const chinese = () => HB.language().startsWith('zh');
const tr = (zh, en) => chinese() ? zh : en;
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const button = (action, label, style = '', extra = '') =>
  `<button type="button" class="hb-button ${style}" data-hb-action="${action}" ${extra}>${label}</button>`;

function openPanel(title, html, back) {
  HB.openDialog(title, `<div class="hb-panel" translate="no">${html}</div>`, back);
  const panel = document.querySelector('#dialogBody > .hb-panel');
  panel.closest('dialog').querySelector('#dialogTitle').focus({ preventScroll: true });
  return panel;
}

function action(panel, name) {
  return panel.querySelector(`[data-hb-action="${name}"]`);
}

function tell(panel, message, error = false) {
  const status = panel.querySelector('[data-hb-status]');
  status.textContent = message;
  status.classList.toggle('hb-error', error);
  status.hidden = !message;
}

function failure(panel, error) {
  tell(panel, error?.message || tr('操作失败，请重试。', 'Could not complete the operation. Try again.'), true);
}

function download(name, source) {
  const url = source instanceof Blob ? URL.createObjectURL(source) : source;
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  if (source instanceof Blob) setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const status = '<p class="hb-status" data-hb-status role="status" hidden></p>';
const textField = (name, label, value, length, extra = '') =>
  `<label class="hb-field">${label}<input name="${name}" value="${escapeHtml(value)}" maxlength="${length}" ${extra}></label>`;
const numberField = (name, label, value, min, max, required = true) =>
  `<label class="hb-field">${label}<input type="number" name="${name}" value="${escapeHtml(value)}"
    min="${min}" max="${max}" step="1" ${required ? 'required' : ''}></label>`;
const section = (title, html, style = '') =>
  `<section class="hb-section ${style}"><h3>${title}</h3>${html}</section>`;
const tierOptions = selected => tiers.map((tier, index) =>
  `<option value="${index}" ${index === selected ? 'selected' : ''}>${tier}</option>`).join('');

function ageFields(name, label, value, required) {
  return `<fieldset class="hb-age"><legend>${label}</legend><div class="hb-grid">
    ${numberField(name + 'Years', tr('岁', 'Years'), value == null ? '' : Math.floor(value / 12), 0, 121, required)}
    ${numberField(name + 'Months', tr('月', 'Months'), value == null ? '' : value % 12, 0, 11, required)}
    </div></fieldset>`;
}

function editorMarkup(card) {
  const basic = `<div class="hb-grid">
    ${textField('name', tr('名字', 'Name'), card.name, 20, 'required')}
    ${textField('latin', tr('英文名', 'English name'), card.latin, 40)}
    <label class="hb-field">${tr('性别', 'Gender')}<select name="female">
      <option value="0" ${card.female ? '' : 'selected'}>${tr('男', 'Male')}</option>
      <option value="1" ${card.female ? 'selected' : ''}>${tr('女', 'Female')}</option>
    </select></label>
    ${numberField('birthYear', tr('出生年份', 'Birth year'), card.birthYear, -3000, 2026)}
    ${ageFields('age', tr('抽到时年龄', 'Age on card'), card.age, true)}
    ${ageFields('life', tr('寿命（留空为未知）', 'Lifespan (blank if unknown)'), card.life, false)}
    ${textField('role', tr('职业', 'Occupation'), card.role, 12)}
    ${textField('region', tr('出生地', 'Birthplace'), card.region, 12)}
  </div>
  <fieldset class="hb-tiers"><legend>${tr('稀有度', 'Rarity')}</legend><div>
    ${tiers.map((tier, index) => `<label class="hb-tier"><input name="tier" type="radio" value="${index}"
      ${card.tier === index ? 'checked' : ''}><span class="rarity ${tier}">${tier}</span></label>`).join('')}
  </div></fieldset>`;
  const scores = HB.attributes().map((label, index) => `<div class="hb-score" data-score="${index}">
    <label for="hb-attr-${index}">${escapeHtml(label)}</label>
    <output class="hb-score-rank" for="hb-attr-${index}"></output>
    <input type="range" id="hb-attr-${index}" value="${card.attr[index]}" min="0" max="199" step="1">
    <input type="number" name="attr${index}" value="${card.attr[index]}" min="0" max="199" step="1" required
      aria-label="${escapeHtml(label)}">
  </div>`).join('');
  return `<form id="hb-editor" class="hb-editor">
    ${button('close', '×', 'hb-dismiss', `aria-label="${tr('关闭', 'Close')}"`)}
    <div class="hb-editor-content">
      <div class="hb-stack">
        ${section(tr('基本信息', 'Card details'), basic)}
        ${section(tr('属性', 'Attributes'), `${scores}<div class="hb-actions">${button('random', tr('随机属性', 'Randomize attributes'))}</div>`)}
        ${section(tr('天赋', 'Talents'), `<label class="hb-field">${tr('搜索天赋', 'Search talents')}
          <input id="hb-talent-search" type="search" autocomplete="off"></label>
          <div id="hb-talent-choices" class="hb-talent-choices" aria-label="${tr('搜索结果', 'Search results')}"></div>
          <div id="hb-talents" class="hb-talents"></div>`)}
        ${section(tr('文字', 'Card text'), `<div class="hb-stack">${textField('wish', tr('愿望', 'Wish'), card.wish, 40)}
          <label class="hb-field">${tr('设计说明', 'Design notes')}
          <textarea name="note" maxlength="120" rows="3">${escapeHtml(card.note)}</textarea></label></div>`)}
      </div>
      ${section(tr('卡面图片', 'Card artwork'), imageMarkup(card.image), 'hb-image-section')}
    </div>
    <footer class="hb-editor-footer">${status}
      <div class="hb-actions">
        <button type="submit" class="hb-button hb-primary" data-hb-action="save">${tr('保存', 'Save')}</button>
        <button type="submit" class="hb-button" data-hb-action="save-show">${tr('保存并查看卡面', 'Save and view card')}</button>
        ${button('export', tr('导出分享代码', 'Export share code'))}
        ${button('import', tr('导入分享代码', 'Import share code'))}
        ${button('pack-io', tr('卡包合集导入/导出', 'Pack bundle'))}
        ${card.id ? button('delete', tr('删除', 'Delete'), 'hb-danger') : ''}
      </div>
    </footer>
  </form>`;
}

function imageMarkup(image) {
  return `<div class="hb-image-controls">
    <label class="hb-field hb-image-file">${tr('选择图片', 'Choose image')}
      <input id="hb-image-file" type="file" accept="image/*"></label>
    <div id="hb-crop" class="hb-crop" tabindex="0" aria-label="${tr('图片裁剪预览', 'Image crop preview')}">
      <canvas id="hb-crop-preview" width="336" height="176" hidden></canvas>
      <span>${tr('拖入或粘贴图片', 'Drop or paste an image')}</span>
    </div>
    <p class="hb-hint" id="hb-crop-help" hidden>${tr('拖动图片或使用方向键调整，滑动或滚轮缩放。', 'Drag or use arrow keys to pan. Use the slider or scroll wheel to zoom.')}</p>
    <label class="hb-field hb-image-dependent" hidden>${tr('缩放', 'Zoom')}
      <input name="zoom" type="range" min="1" max="6" value="1" step=".01"></label>
    <label class="hb-field">${tr('图片模式', 'Artwork mode')}<select name="imageMode">
      <option value="pixel">${tr('像素化（推荐）', 'Pixel art (recommended)')}</option>
      <option value="photo" ${image?.mode === 'photo' ? 'selected' : ''}>${tr('原图', 'Photo')}</option>
    </select></label>
    <div class="hb-stack" id="hb-pixel-controls" ${image?.mode === 'photo' ? 'hidden' : ''}>
      <label class="hb-field">${tr('调色板颜色数', 'Palette colors')}<select name="colors">
        <option>8</option><option>16</option><option selected>24</option><option>32</option>
      </select></label>
      <label class="hb-check"><input name="dither" type="checkbox">${tr('Bayer 4×4 抖动', 'Bayer 4×4 dithering')}</label>
      <label class="hb-field"><span>${tr('对比度', 'Contrast')} <output id="hb-contrast">+10%</output></span>
        <input name="contrast" type="range" min="-50" max="50" value="10"></label>
      <label class="hb-field"><span>${tr('饱和度', 'Saturation')} <output id="hb-saturation">+10%</output></span>
        <input name="saturation" type="range" min="-50" max="50" value="10"></label>
    </div>
    <div class="hb-image-output hb-image-dependent" hidden>
      <figure class="hb-pixel-figure"><figcaption>${tr('像素预览 · 84×44', 'Pixel preview · 84×44')}</figcaption>
        <canvas id="hb-pixel-preview" width="84" height="44" aria-label="${tr('像素预览', 'Pixel preview')}"></canvas></figure>
      <figure><figcaption>${tr('游戏卡面尺寸', 'In-game portrait size')}</figcaption>
        <div class="hb-card-preview"><canvas id="hb-card-preview" width="84" height="44"
          aria-label="${tr('游戏卡面尺寸预览', 'In-game portrait preview')}"></canvas></div></figure>
      <div class="hb-actions">${button('clear-image', tr('移除图片', 'Remove image'))}</div>
    </div>
    ${status}
  </div>`;
}

function bindScores(form) {
  const rows = [...form.querySelectorAll('[data-score]')];
  function update(row, value) {
    const { rank, tier } = HB.rankForScore(value);
    const text = rank.toLocaleString(chinese() ? 'zh-CN' : 'en');
    row.querySelector('output').textContent = tr(`约第 ${text} 名 · ${tiers[tier]}`, `Approx. #${text} · ${tiers[tier]}`);
  }
  for (const row of rows) {
    const range = row.querySelector('input[type=range]');
    const number = row.querySelector('input[type=number]');
    const updateFromNumber = () => {
      if (number.validity.valid) {
        range.value = number.value;
        update(row, number.valueAsNumber);
      } else {
        row.querySelector('output').textContent = '0–199';
      }
    };
    updateFromNumber();
    range.addEventListener('input', () => {
      number.value = range.value;
      update(row, range.valueAsNumber);
    });
    number.addEventListener('input', updateFromNumber);
  }
  action(form, 'random').addEventListener('click', () => {
    for (const row of rows) {
      const range = row.querySelector('input[type=range]');
      range.value = Math.floor(Math.random() * 200);
      range.dispatchEvent(new Event('input'));
    }
  });
}

function bindTalents(form, existing, draftChanged) {
  const choices = form.querySelector('#hb-talent-choices');
  const selected = form.querySelector('#hb-talents');
  const search = form.querySelector('#hb-talent-search');
  const abilities = HB.abilities();
  const labels = new Map(abilities.map(({ name, label }) => [name, label]));
  const tags = new Map(existing);

  function paintChoices() {
    const query = search.value.trim().toLocaleLowerCase();
    const available = abilities.filter(({ name, label }) => !tags.has(name) &&
      (name.toLocaleLowerCase().includes(query) || label.toLocaleLowerCase().includes(query)));
    choices.innerHTML = tags.size >= 9 ? `<p>${tr('已选满 9 项天赋。', 'All 9 talent slots are full.')}</p>` :
      available.map(({ name, label }) => `<button type="button" data-talent-add="${escapeHtml(name)}">${escapeHtml(label)}</button>`).join('') ||
      `<p>${tr('未找到匹配的天赋。', 'No matching talents.')}</p>`;
  }

  function paintSelected() {
    selected.innerHTML = `<p class="hb-hint">${tr(`已选 ${tags.size} / 9`, `${tags.size} of 9 selected`)}</p>` +
      Array.from(tags, ([name, tier]) => {
        const label = escapeHtml(labels.get(name) ?? name);
        const encoded = escapeHtml(name);
        return `<div class="hb-talent">
          <span>${label}</span>
          <select data-talent-tier="${encoded}" aria-label="${tr('等级', 'Tier')} · ${label}">${tierOptions(tier)}</select>
          <button type="button" class="hb-button" data-talent-remove="${encoded}"
            aria-label="${tr('移除', 'Remove')} · ${label}">×</button>
        </div>`;
      }).join('');
  }

  search.addEventListener('input', paintChoices);
  choices.addEventListener('click', event => {
    const item = event.target.closest('[data-talent-add]');
    if (!item || tags.size >= 9) return;
    tags.set(item.dataset.talentAdd, 0);
    draftChanged();
    paintChoices();
    paintSelected();
    search.focus();
  });
  selected.addEventListener('change', event => {
    const name = event.target.dataset.talentTier;
    if (name) tags.set(name, Number(event.target.value));
    draftChanged();
  });
  selected.addEventListener('click', event => {
    const item = event.target.closest('[data-talent-remove]');
    if (!item) return;
    tags.delete(item.dataset.talentRemove);
    draftChanged();
    paintChoices();
    paintSelected();
    search.focus();
  });
  paintChoices();
  paintSelected();
  return tags;
}

function bindArtwork(form, savedImage, draftChanged, restored) {
  const controls = form.querySelector('.hb-image-controls');
  const drop = controls.querySelector('#hb-crop');
  const crop = controls.querySelector('#hb-crop-preview');
  const pixel = controls.querySelector('#hb-pixel-preview');
  const preview = controls.querySelector('#hb-card-preview');
  const pixelFigure = controls.querySelector('.hb-pixel-figure');
  const cropContext = crop.getContext('2d', { willReadFrequently: true });
  const pixelContext = pixel.getContext('2d');
  const previewContext = preview.getContext('2d');
  const fields = form.elements;
  const dependents = controls.querySelectorAll('.hb-image-dependent, #hb-crop-help');
  let original = null;
  let changed = false;
  let loading = false;
  let loadFailed = false;
  let paintError;
  let loadNumber = 0;
  let frame = 0;
  let panX = 0;
  let panY = 0;
  let drag = null;
  let sourceData = restored?.source;
  let resultImage;
  let lastResult = savedImage;

  function paint() {
    const pixelMode = fields.imageMode.value === 'pixel';
    controls.querySelector('#hb-pixel-controls').hidden = !pixelMode;
    pixelFigure.hidden = !original || !pixelMode;
    for (const key of ['contrast', 'saturation']) {
      const value = Number(fields[key].value);
      controls.querySelector(`#hb-${key}`).textContent = `${value > 0 ? '+' : ''}${value}%`;
    }
    if (!original) return;

    const scale = Math.max(crop.width / original.naturalWidth, crop.height / original.naturalHeight) * Number(fields.zoom.value);
    const width = original.naturalWidth * scale;
    const height = original.naturalHeight * scale;
    const limitX = Math.max(0, (width - crop.width) / 2);
    const limitY = Math.max(0, (height - crop.height) / 2);
    panX = clamp(panX, -limitX, limitX);
    panY = clamp(panY, -limitY, limitY);
    cropContext.clearRect(0, 0, crop.width, crop.height);
    cropContext.imageSmoothingEnabled = changed || savedImage?.mode !== 'pixel';
    cropContext.drawImage(original, panX - limitX, panY - limitY, width, height);

    preview.classList.toggle('hb-pixel-art', pixelMode);
    if (pixelMode) {
      if (!changed && resultImage && savedImage?.mode === 'pixel') {
        pixelContext.clearRect(0, 0, pixel.width, pixel.height);
        pixelContext.drawImage(resultImage, 0, 0);
      } else {
        const { data } = cropContext.getImageData(0, 0, crop.width, crop.height);
        const output = pixelate(data, crop.width, crop.height, {
          colors: Number(fields.colors.value), dither: fields.dither.checked,
          contrast: Number(fields.contrast.value) / 100, saturation: Number(fields.saturation.value) / 100,
        });
        pixelContext.putImageData(new ImageData(output, pixel.width, pixel.height), 0, 0);
      }
      preview.width = pixel.width;
      preview.height = pixel.height;
      previewContext.drawImage(pixel, 0, 0);
    } else {
      preview.width = crop.width;
      preview.height = crop.height;
      previewContext.fillStyle = '#2a2740';
      previewContext.fillRect(0, 0, preview.width, preview.height);
      previewContext.drawImage(!changed && resultImage ? resultImage : crop, 0, 0);
    }
  }

  function paintPreview() {
    try {
      paint();
      paintError = undefined;
    } catch (error) {
      paintError = error;
    }
  }

  function queuePaint() {
    draftChanged();
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      paintPreview();
    });
  }

  function updateCropControls() {
    for (const element of dependents) element.hidden = !original;
    controls.querySelector('.hb-image-output').hidden = !original && !loadFailed;
    controls.querySelector('.hb-image-output figure:not(.hb-pixel-figure)').hidden = !original;
    if (!original) pixelFigure.hidden = true;
    crop.hidden = !original;
    drop.querySelector('span').hidden = !!original;
    drop.classList.toggle('hb-has-image', !!original);
    if (original) drop.setAttribute('aria-describedby', 'hb-crop-help');
    else drop.removeAttribute('aria-describedby');
  }

  async function loadImage(source, isNew, cropState) {
    const current = ++loadNumber;
    const mime = source instanceof Blob ? source.type : '';
    if (isNew && mime && (!mime.startsWith('image/') || mime === 'image/svg+xml')) {
      loading = false;
      loadFailed = true;
      updateCropControls();
      tell(controls, tr('请选择浏览器可读取的位图。', 'Choose a supported raster image.'), true);
      draftChanged();
      return;
    }
    loading = true;
    loadFailed = false;
    let url;
    try {
      url = isNew ? URL.createObjectURL(source) : source;
      const image = new Image();
      image.src = url;
      await image.decode();
      let result = !isNew ? image : null;
      if (cropState && savedImage) {
        result = new Image();
        result.src = savedImage.data;
        await result.decode();
      }
      if (loadNumber !== current) return;
      original = image;
      resultImage = result;
      fields.zoom.value = cropState?.zoom ?? '1';
      panX = cropState?.panX ?? 0;
      panY = cropState?.panY ?? 0;
      changed = isNew || !savedImage;
      sourceData = cropState ? source : undefined;
      updateCropControls();
      tell(controls, '');
      queuePaint();
    } catch {
      if (loadNumber === current) {
        if (cropState && savedImage) {
          sourceData = undefined;
          void loadImage(savedImage.data, false);
          return;
        }
        loadFailed = true;
        updateCropControls();
        tell(controls, tr('无法读取这张图片。', 'Could not read this image.'), true);
      }
    } finally {
      if (isNew && url) URL.revokeObjectURL(url);
      if (loadNumber === current) {
        loading = false;
        draftChanged();
      }
    }
  }

  const file = controls.querySelector('#hb-image-file');
  file.addEventListener('change', () => {
    if (file.files[0]) void loadImage(file.files[0], true);
    file.value = '';
  });
  function dragFiles(event, active) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    drop.classList.toggle('hb-drag-over', active);
  }
  drop.addEventListener('dragover', event => dragFiles(event, true));
  drop.addEventListener('dragleave', () => drop.classList.remove('hb-drag-over'));
  drop.addEventListener('drop', event => {
    dragFiles(event, false);
    if (event.dataTransfer.files[0]) void loadImage(event.dataTransfer.files[0], true);
  });
  form.addEventListener('hb-paste-image', event => void loadImage(event.detail, true));
  controls.addEventListener('input', event => {
    if (event.target === file) return;
    if (original) changed = true;
    queuePaint();
  });
  drop.addEventListener('wheel', event => {
    if (!original) return;
    event.preventDefault();
    const direction = Math.sign(event.deltaY);
    fields.zoom.value = clamp(Number(fields.zoom.value) * (direction > 0 ? .9 : 1.1), 1, 6);
    changed = true;
    queuePaint();
  }, { passive: false });
  drop.addEventListener('keydown', event => {
    const offsets = { ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, -6], ArrowDown: [0, 6] };
    const offset = offsets[event.key];
    if (!original || !offset) return;
    event.preventDefault();
    panX += offset[0];
    panY += offset[1];
    changed = true;
    queuePaint();
  });
  drop.addEventListener('pointerdown', event => {
    if (!original || drag || event.button !== 0) return;
    drop.setPointerCapture(event.pointerId);
    const bounds = crop.getBoundingClientRect();
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY,
      panX, panY, scaleX: crop.width / bounds.width, scaleY: crop.height / bounds.height };
  });
  drop.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const x = event.clientX - drag.x;
    const y = event.clientY - drag.y;
    if (!x && !y) return;
    panX = drag.panX + x * drag.scaleX;
    panY = drag.panY + y * drag.scaleY;
    changed = true;
    queuePaint();
  });
  drop.addEventListener('lostpointercapture', () => { drag = null; });
  action(controls, 'clear-image').addEventListener('click', () => {
    loadNumber++;
    loading = false;
    loadFailed = false;
    paintError = undefined;
    changed = false;
    original = null;
    savedImage = null;
    lastResult = null;
    resultImage = null;
    sourceData = undefined;
    draftChanged();
    updateCropControls();
    tell(controls, '');
  });
  paint();
  if (sourceData) {
    void loadImage(sourceData, false, { ...restored, zoom: fields.zoom.value });
  } else if (savedImage) {
    void loadImage(savedImage.data, false);
  }

  function read() {
    if (!changed) return savedImage;
    if (!original) return null;
    if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
      paintPreview();
    }
    if (paintError) throw paintError;
    const mode = fields.imageMode.value;
    const canvas = mode === 'pixel' ? pixel : preview;
    const type = mode === 'pixel' ? 'image/png' : 'image/jpeg';
    let quality = .92;
    let data = canvas.toDataURL(type, quality);
    while (mode === 'photo' && data.length > 80 * 1024 && quality > .2) {
      quality -= .1;
      data = canvas.toDataURL(type, quality);
    }
    if (data.length > 80 * 1024 || !data.startsWith(`data:${type};base64,`)) {
      throw new Error(tr('无法将图片编码到 80 KB 以内。', 'Could not encode the image within 80 KB.'));
    }
    return { mode, data };
  }

  return {
    draftReadiness: () => loading ? null : !loadFailed,
    read() {
      if (loading) throw new Error(tr('图片正在读取，请稍后重试。', 'The image is loading. Try again in a moment.'));
      return read();
    },
    draft(allowFallback) {
      if (!loading && !loadFailed) {
        try { lastResult = read(); }
        catch (error) { if (!allowFallback) throw error; }
      }
      if (original && changed && sourceData === undefined) {
        try {
          const resized = document.createElement('canvas');
          const scale = Math.min(1, 1024 / Math.max(original.naturalWidth, original.naturalHeight));
          resized.width = Math.max(1, Math.round(original.naturalWidth * scale));
          resized.height = Math.max(1, Math.round(original.naturalHeight * scale));
          const context = resized.getContext('2d');
          context.fillStyle = '#2a2740';
          context.fillRect(0, 0, resized.width, resized.height);
          context.drawImage(original, 0, 0, resized.width, resized.height);
          sourceData = resized.toDataURL('image/jpeg', .85);
        } catch { sourceData = null; }
      }
      return { image: lastResult, source: sourceData, panX: original ? panX : restored?.panX, panY: original ? panY : restored?.panY };
    },
  };
}

function openEditor(id, restored) {
  const current = id ? HB.custom.get(id) : null;
  if (id && !current && !restored) return;
  const fingerprint = current ? window.HBCustomCore.contentKey(current) : undefined;
  const saveAsNew = restored && current && restored.fingerprint !== fingerprint;
  const existing = saveAsNew ? null : current;
  const card = existing ?? {
    name: '', latin: '', female: false, birthYear: 2000, age: 216, life: null,
    role: '', region: '', tier: 0, attr: [50, 50, 50, 50, 50, 50],
    tags: [], wish: '', note: '', image: null,
  };
  const title = existing ? tr('编辑自制卡牌', 'Edit custom card') : tr('自制卡牌工坊', 'Card workshop');
  const savedImage = restored?.artwork ? restored.artwork.image : card.image;
  const panel = openPanel(title, editorMarkup({ ...card, image: savedImage }));
  const form = panel.querySelector('form');
  const fields = form.elements;
  const draftFields = [...form.querySelectorAll('input[name], select[name], textarea[name], #hb-talent-search')];
  const fieldKey = field => field.type === 'radio' ? field.name + ':' + field.value : field.name || field.id;
  const checkable = field => field.type === 'radio' || field.type === 'checkbox';
  for (const field of draftFields) {
    const value = restored?.fields[fieldKey(field)];
    if (checkable(field) && typeof value === 'boolean') field.checked = value;
    else if (typeof value === 'string') field.value = value;
  }
  let draftTimer;
  function stopDraftTimer() {
    clearTimeout(draftTimer);
    draftTimer = undefined;
  }
  function collectDraft(allowFallback = false) {
    const fields = Object.fromEntries(draftFields.map(field => [
      fieldKey(field), checkable(field) ? field.checked : field.value,
    ]));
    return { id: existing?.id, fingerprint: existing ? fingerprint : undefined,
      fields, tags: [...tags], artwork: artwork.draft(allowFallback) };
  }
  function flushDraft() {
    stopDraftTimer();
    if (activeDraft?.flush !== flushDraft) return true;
    const readiness = artwork.draftReadiness();
    if (readiness !== true) return readiness;
    try { return writeDraft(collectDraft()); }
    catch { return false; }
  }
  function draftChanged() {
    if (activeDraft?.flush !== flushDraft || draftTimer !== undefined) return;
    draftTimer = setTimeout(() => {
      const saved = flushDraft();
      if (saved !== null) document.dispatchEvent(new CustomEvent('hb-draft-settled', { detail: saved }));
    }, 300);
  }
  activeDraft?.stop();
  activeDraft = { collect: collectDraft, flush: flushDraft, stop: stopDraftTimer };
  bindScores(form);
  const tags = bindTalents(form, restored?.tags ?? card.tags, draftChanged);
  const artwork = bindArtwork(form, savedImage, draftChanged, restored?.artwork);
  if (restored) {
    let message = tr('已恢复未保存的草稿', 'Recovered your unsaved draft');
    if (saveAsNew) {
      message = typeof restored.fingerprint === 'string'
        ? tr('这张卡已在其他标签页修改，草稿将另存为新卡',
          'This card was edited in another tab. Your draft will be saved as a new card.')
        : tr('无法确认原卡版本，草稿将另存为新卡',
          'The original card version could not be verified. Your draft will be saved as a new card.');
    }
    tell(form.querySelector('.hb-editor-footer'), message);
  }
  form.addEventListener('input', draftChanged);
  form.addEventListener('change', draftChanged);

  function readCard() {
    const age = fields.ageYears.valueAsNumber * 12 + fields.ageMonths.valueAsNumber;
    const life = fields.lifeYears.value === '' && fields.lifeMonths.value === '' ? null :
      Number(fields.lifeYears.value) * 12 + Number(fields.lifeMonths.value);
    if (!fields.name.value.trim()) throw new Error(tr('请输入卡牌名字。', 'Enter a card name.'));
    if (life !== null && life < age) throw new Error(tr('寿命不能小于抽到时年龄。', 'Lifespan must be at least the age on the card.'));
    return {
      ...card,
      name: fields.name.value, latin: fields.latin.value, female: fields.female.value === '1',
      birthYear: fields.birthYear.valueAsNumber, age, life,
      role: fields.role.value, region: fields.region.value, tier: Number(fields.tier.value),
      attr: card.attr.map((_, index) => fields[`attr${index}`].valueAsNumber),
      tags: [...tags], wish: fields.wish.value, note: fields.note.value, image: artwork.read(),
    };
  }

  function returnToEditor() {
    const scroll = form.closest('dialog').scrollTop;
    const focus = document.activeElement;
    return () => {
      const restored = openPanel(title, '');
      restored.append(form);
      restored.closest('dialog').scrollTop = scroll;
      if (form.contains(focus)) focus.focus({ preventScroll: true });
    };
  }

  const footer = form.querySelector('.hb-editor-footer');
  function keepStaleDraft() {
    if (!HB.isStale()) return false;
    const saved = flushDraft();
    tell(footer, saved === null
      ? tr('正在处理图片，完成后会自动暂存草稿。', 'Processing the image. The draft will be saved when it is ready.')
      : saved
      ? tr('存档已更新，请刷新后继续编辑草稿。', 'Your save changed. Reload to continue editing this draft.')
      : tr('工坊草稿暂存失败。请在过期提示中导出草稿。', 'The draft could not be saved. Export it from the reload prompt.'), true);
    return true;
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    tell(footer, '');
    if (keepStaleDraft()) return;
    try {
      const saved = HB.custom.upsert(readCard());
      discardDraft();
      HB.closeDialog();
      if (event.submitter?.dataset.hbAction === 'save-show') HB.showCard(saved.id);
    } catch (error) {
      if (!keepStaleDraft()) failure(footer, error);
    }
  });
  action(form, 'close').addEventListener('click', () => { discardDraft(); HB.closeDialog(); });
  action(form, 'export').addEventListener('click', () => {
    if (!form.reportValidity()) return;
    try {
      const draft = readCard();
      shareCode(draft, returnToEditor());
    } catch (error) {
      failure(form.querySelector('.hb-editor-footer'), error);
    }
  });
  action(form, 'import').addEventListener('click', () => openCodeImport(returnToEditor()));
  action(form, 'pack-io').addEventListener('click', () => openPackBundle(returnToEditor()));
  action(form, 'delete')?.addEventListener('click', () => {
    const back = returnToEditor();
    const confirm = openPanel(tr('删除自制卡牌', 'Delete custom card'), `
      <p>${tr(`删除「${escapeHtml(card.name)}」？这张卡也会从图鉴移除。`,
        `Delete “${escapeHtml(card.name)}”? It will also be removed from your collection.`)}</p>
      ${status}<div class="hb-actions">${button('confirm-delete', tr('确认删除', 'Delete card'), 'hb-danger')}
      ${button('back', tr('取消', 'Cancel'))}</div>`, back);
    action(confirm, 'back').addEventListener('click', back);
    action(confirm, 'confirm-delete').addEventListener('click', () => {
      try {
        HB.custom.remove(id);
        discardDraft();
        HB.closeDialog();
      } catch (error) {
        failure(confirm, error);
      }
    });
  });
}

function shareCode(value, back = HB.closeDialog, withImage = false) {
  const card = typeof value === 'object' ? value : HB.custom.get(value);
  if (!card) return;
  const panel = openPanel(tr('分享自制卡代码', 'Share custom card code'), `
    <label class="hb-field">${tr('分享代码', 'Share code')}
      <textarea id="hb-code" rows="5" readonly spellcheck="false" placeholder="${tr('正在生成…', 'Generating…')}"></textarea></label>
    <div class="hb-actions">${button('copy-code', tr('复制代码', 'Copy code'), 'hb-primary', 'disabled')}
      ${button('download-code', tr('下载代码 .txt', 'Download code .txt'), '', 'disabled')}
      ${button('back', tr('返回', 'Back'))}</div>
    ${status}
    ${withImage ? `<figure class="hb-share-figure" hidden><img alt="${tr('分享卡面', 'Card share image')}">
      <div class="hb-actions">${button('download-picture', tr('下载卡面图片', 'Download card image'))}</div></figure>` : ''}`,
    withImage ? undefined : back);
  const code = panel.querySelector('#hb-code');
  const copy = action(panel, 'copy-code');
  const save = action(panel, 'download-code');
  action(panel, 'back').addEventListener('click', back);
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code.value);
      tell(panel, tr('已复制分享代码。', 'Share code copied.'));
    } catch {
      code.focus();
      code.select();
      tell(panel, tr('代码已选中，可以手动复制或下载。', 'Code selected. Copy it manually or download it.'));
    }
  });
  save.addEventListener('click', () => download('100b-card.txt', new Blob([code.value], { type: 'text/plain;charset=utf-8' })));
  (async () => {
    try {
      code.value = await HB.custom.exportCode(value);
      code.placeholder = '';
      copy.disabled = save.disabled = false;
    } catch (error) {
      code.placeholder = '';
      failure(panel, error);
    }
  })();
  if (withImage) {
    (async () => {
      const figure = panel.querySelector('figure');
      try {
        const data = await HB.custom.shareImage(card.id);
        if (!data || !panel.isConnected) return;
        figure.querySelector('img').src = data;
        figure.hidden = false;
        action(panel, 'download-picture').addEventListener('click', () => download('100b-card.png', data));
      } catch {
        if (panel.isConnected && panel.querySelector('[data-hb-status]').hidden) {
          tell(panel, tr('卡面图片生成失败。', 'Could not generate the card image.'), true);
        }
      }
    })();
  }
}

function openCodeImport(back) {
  const panel = openPanel(tr('导入自制卡代码', 'Import custom card code'), `
    <label class="hb-field">${tr('粘贴分享代码', 'Paste a share code')}<textarea id="hb-code" rows="5"
      spellcheck="false" autocomplete="off" placeholder="100B-CARD1:…"></textarea></label>
    <label class="hb-field">${tr('或选择代码文件', 'Or choose a code file')}
      <input id="hb-code-file" type="file" accept=".txt,text/plain"></label>
    ${status}
    <div class="hb-actions">${button('import-code', tr('导入并查看', 'Import and view'), 'hb-primary')}
    ${button('back', tr('返回', 'Back'))}</div>`, back);
  const code = panel.querySelector('#hb-code');
  const file = panel.querySelector('#hb-code-file');
  const submit = action(panel, 'import-code');
  const backButton = action(panel, 'back');
  file.addEventListener('change', async () => {
    const selected = file.files[0];
    if (!selected) return;
    if (selected.size > maxCodeFileBytes) {
      tell(panel, tr('代码文件超过 180 KB。', 'The code file exceeds 180 KB.'), true);
      file.value = '';
      return;
    }
    tell(panel, '');
    submit.disabled = file.disabled = true;
    try { code.value = await selected.text(); }
    catch (error) { failure(panel, error); }
    finally {
      file.value = '';
      submit.disabled = file.disabled = false;
    }
  });
  backButton.addEventListener('click', back);
  submit.addEventListener('click', async () => {
    tell(panel, '');
    if (!code.value.trim()) {
      tell(panel, tr('请粘贴或选择要导入的代码。', 'Paste or choose a share code to import.'), true);
      code.focus();
      return;
    }
    submit.disabled = file.disabled = backButton.disabled = true;
    try {
      const imported = await HB.custom.importCode(code.value.trim());
      if (panel.isConnected && panel.closest('dialog').open) {
        HB.closeDialog();
        HB.showCard(imported.id);
      }
    } catch (error) {
      failure(panel, error);
    } finally {
      submit.disabled = file.disabled = backButton.disabled = false;
    }
  });
}

const maxPackFileBytes = 12 * 1024 * 1024;

function openPackBundle(back) {
  const existing = HB.custom.list();
  const listMarkup = existing.length
    ? existing.map(c => `<label class="hb-check"><input type="checkbox" name="packCard" value="${c.id}" checked>
        <span>${escapeHtml(c.name)}${c.role ? ` · ${escapeHtml(c.role)}` : ''}</span></label>`).join('')
    : `<p class="hb-hint">${tr('当前还没有已保存的自制卡，可直接导入别人分享的合集 JSON。', 'No saved custom cards yet. You can still import a shared pack JSON below.')}</p>`;
  const panel = openPanel(tr('自制卡包合集', 'Custom card pack bundle'), `
    <div class="hb-stack">
      ${section(tr('导出合集 JSON', 'Export pack JSON'), `
        <div class="hb-stack">
          <label class="hb-field">${tr('合集名称（可选）', 'Pack title (optional)')}
            <input id="hb-pack-title" type="text" maxlength="60" placeholder="${tr('例如：我的自推合集', 'e.g. My favorites pack')}"></label>
          <div class="hb-pack-list">${listMarkup}</div>
          <div class="hb-actions">
            ${existing.length ? button('pack-all', tr('全选 / 反选', 'Toggle all')) : ''}
            ${button('pack-export', tr('下载合集 JSON', 'Download pack JSON'), 'hb-primary', existing.length ? '' : 'disabled')}
          </div>
        </div>`)}
      ${section(tr('批量导入合集 JSON', 'Import pack JSON'), `
        <div class="hb-stack">
          <label class="hb-field">${tr('选择卡包合集文件', 'Choose pack JSON file')}
            <input id="hb-pack-file" type="file" accept=".json,application/json"></label>
          <div class="hb-confirm" id="hb-pack-confirm" hidden>
            <p></p>
            <div class="hb-actions">
              ${button('pack-import', tr('确认批量导入', 'Import pack'), 'hb-primary')}
              ${button('pack-cancel', tr('取消', 'Cancel'))}
            </div>
          </div>
        </div>`)}
    </div>
    ${status}
    <div class="hb-actions">${button('back', tr('返回', 'Back'))}</div>`, back);

  const file = panel.querySelector('#hb-pack-file');
  const confirmBox = panel.querySelector('#hb-pack-confirm');
  const titleInput = panel.querySelector('#hb-pack-title');
  const exportBtn = action(panel, 'pack-export');
  const toggleBtn = action(panel, 'pack-all');
  const importBtn = action(panel, 'pack-import');
  let pendingRaw = null;

  action(panel, 'back').addEventListener('click', back);
  toggleBtn?.addEventListener('click', () => {
    const boxes = [...panel.querySelectorAll('input[name="packCard"]')];
    const allChecked = boxes.every(b => b.checked);
    boxes.forEach(b => { b.checked = !allChecked; });
  });
  exportBtn.addEventListener('click', () => {
    tell(panel, '');
    const ids = [...panel.querySelectorAll('input[name="packCard"]:checked')].map(b => Number(b.value));
    if (!ids.length) {
      tell(panel, tr('请至少勾选一张自制卡。', 'Select at least one custom card.'), true);
      return;
    }
    try {
      const json = HB.custom.exportPack(ids, titleInput.value.trim());
      const stamp = new Date().toISOString().slice(0, 10);
      download(`100b-pack-${stamp}.json`, new Blob([json], { type: 'application/json' }));
      tell(panel, tr(`已导出 ${ids.length} 张自制卡。`, `Exported ${ids.length} custom cards.`));
    } catch (error) {
      failure(panel, error);
    }
  });
  file.addEventListener('change', async () => {
    confirmBox.hidden = true;
    pendingRaw = null;
    tell(panel, '');
    const selected = file.files[0];
    file.value = '';
    if (!selected) return;
    if (selected.size > maxPackFileBytes) {
      tell(panel, tr('合集文件不能超过 12 MB。', 'The pack file exceeds 12 MB.'), true);
      return;
    }
    try {
      const text = await selected.text();
      const parsed = window.HBCustomCore.importPack(text, new Map(HB.abilities().map((a, i) => [a.name, i])));
      if (!parsed) throw new Error(tr('这不是有效的自制卡包合集文件。', 'This is not a valid custom card pack file.'));
      const ownedSet = new Set(HB.custom.list().map(c => window.HBCustomCore.contentKey(c)));
      const dupes = parsed.cards.filter(c => ownedSet.has(window.HBCustomCore.contentKey(c))).length;
      const fresh = parsed.cards.length - dupes;
      const namePart = parsed.title ? tr(`「${parsed.title}」`, `“${parsed.title}” `) : '';
      confirmBox.querySelector('p').textContent = tr(
        `合集 ${namePart}共 ${parsed.cards.length} 张卡：新增 ${fresh} 张，跳过重复 ${dupes} 张。`,
        `Pack ${namePart}contains ${parsed.cards.length} cards: ${fresh} new, ${dupes} already in your collection.`
      );
      pendingRaw = text;
      confirmBox.hidden = false;
    } catch (error) {
      failure(panel, error);
    }
  });
  action(panel, 'pack-cancel').addEventListener('click', () => {
    pendingRaw = null;
    confirmBox.hidden = true;
  });
  importBtn.addEventListener('click', () => {
    if (!pendingRaw) return;
    importBtn.disabled = true;
    try {
      const res = HB.custom.importPack(pendingRaw);
      pendingRaw = null;
      confirmBox.hidden = true;
      tell(panel, tr(
        `已导入合集：新增 ${res.added} 张，跳过重复 ${res.skipped} 张。`,
        `Imported pack: ${res.added} added, ${res.skipped} skipped.`
      ));
    } catch (error) {
      failure(panel, error);
    } finally {
      importBtn.disabled = false;
    }
  });
}

function readBackup(text) {
  const invalid = () => new Error(tr('这不是有效的 1000 亿分之一存档备份。', 'This backup file is invalid.'));
  let backup;
  try { backup = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw invalid(); }
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  const card = value => record(value) && Number.isSafeInteger(value.id) && typeof value.name === 'string' &&
    !!value.name.trim() && Number.isInteger(value.age) && Array.isArray(value.attr) &&
    value.attr.length === 6 && Array.isArray(value.tags);
  if (!record(backup) || backup.v !== 1 || typeof backup.created !== 'string' || !Number.isFinite(Date.parse(backup.created)) ||
      !record(backup.save) || !Array.isArray(backup.save.keys) ||
      !backup.save.keys.every(key => typeof key === 'string' && /^\d{1,12}:\d{1,4}$/.test(key)) ||
      !record(backup.custom) || backup.custom.v !== 1 || !Array.isArray(backup.custom.cards) ||
      backup.custom.cards.length > 200 || !backup.custom.cards.every(card) ||
      new Set(backup.custom.cards.map(value => value.id)).size !== backup.custom.cards.length ||
      typeof backup.language !== 'string' || !/^[a-z]{2,3}(?:-[A-Za-z]{2,8})*$/.test(backup.language)) {
    throw invalid();
  }
  return backup;
}

function openBackup() {
  const panel = openPanel(tr('存档备份', 'Save backup'), `
    <p>${tr('备份包含游戏进度、自制卡牌和语言设置。', 'A backup includes your game progress, custom cards, and language setting.')}</p>
    <div class="hb-actions">${button('export-backup', tr('下载备份 JSON', 'Download backup JSON'), 'hb-primary')}</div>
    <label class="hb-field">${tr('选择备份文件', 'Choose backup file')}
      <input id="hb-backup-file" type="file" accept=".json,application/json"></label>
    <div class="hb-confirm" hidden>
      <p></p><div class="hb-actions">${button('restore-backup', tr('确认覆盖当前存档', 'Replace current save'), 'hb-danger')}
      ${button('cancel-restore', tr('取消导入', 'Cancel import'))}</div>
    </div>
    ${status}<div class="hb-actions">${button('back', tr('关闭', 'Close'))}</div>`);
  const file = panel.querySelector('#hb-backup-file');
  const confirm = panel.querySelector('.hb-confirm');
  const restore = action(panel, 'restore-backup');
  let backup = null;
  let selection = 0;
  action(panel, 'back').addEventListener('click', HB.closeDialog);
  action(panel, 'export-backup').addEventListener('click', () => {
    try {
      const created = new Date().toISOString();
      const data = {
        v: 1, created, save: HB.getSave(), custom: { v: 1, cards: HB.custom.list() }, language: HB.language(),
      };
      download(`100b-backup-${created.slice(0, 10)}.json`, new Blob([JSON.stringify(data)], { type: 'application/json' }));
    } catch (error) {
      failure(panel, error);
    }
  });
  file.addEventListener('change', async () => {
    const current = ++selection;
    confirm.hidden = true;
    backup = null;
    tell(panel, '');
    const selected = file.files[0];
    file.value = '';
    if (!selected) return;
    if (selected.size > maxBackupFileBytes) {
      tell(panel, tr('备份文件超过 42 MB。', 'The backup file exceeds 42 MB.'), true);
      return;
    }
    try {
      const data = readBackup(await selected.text());
      if (selection !== current) return;
      backup = data;
      const date = new Date(backup.created).toLocaleString(chinese() ? 'zh-CN' : 'en');
      const cards = backup.save.keys.length;
      const custom = backup.custom.cards.length;
      confirm.querySelector('p').textContent = tr(
        `${date} 的备份包含 ${cards} 张收藏和 ${custom} 张自制卡。导入会覆盖当前进度、自制卡牌和语言设置。`,
        `The backup from ${date} includes ${cards} collected cards and ${custom} custom cards. Restoring it replaces your current progress, custom cards, and language setting.`);
      restore.disabled = false;
      confirm.hidden = false;
    } catch (error) {
      if (selection === current) failure(panel, error);
    }
  });
  action(panel, 'cancel-restore').addEventListener('click', () => {
    selection++;
    backup = null;
    confirm.hidden = true;
    file.focus();
  });
  restore.addEventListener('click', async () => {
    if (!backup) return;
    restore.disabled = file.disabled = action(panel, 'cancel-restore').disabled = true;
    try {
      await HB.replaceSave(backup.save, { custom: backup.custom, language: backup.language });
      HB.closeDialog();
    } catch (error) {
      failure(panel, error);
    } finally {
      restore.disabled = file.disabled = action(panel, 'cancel-restore').disabled = false;
    }
  });
}

if (HB) {
  const flushDraft = () => activeDraft ? activeDraft.flush() : true;
  HB.onBeforeReload(flushDraft);
  let draftAtPagehide;
  window.addEventListener('pagehide', () => {
    draftAtPagehide = flushDraft();
  });
  window.addEventListener('pageshow', event => {
    const saved = draftAtPagehide;
    draftAtPagehide = undefined;
    // pagehide canceled the debounce that would otherwise announce the result.
    if (event.persisted && typeof saved === 'boolean') {
      document.dispatchEvent(new CustomEvent('hb-draft-settled', { detail: saved }));
    }
  });
  document.querySelector('#hb-stale-export').addEventListener('click', () => {
    if (!activeDraft) return;
    const json = JSON.stringify(activeDraft.collect(true));
    download('100b-workshop-draft.json', new Blob([json], { type: 'application/json' }));
  });
  document.querySelector('#hb-archive-stale').addEventListener('hb-discard-draft', discardDraft);
  const dialog = document.querySelector('#dialog');
  dialog.addEventListener('close', () => { if (!dialog.open && activeDraft) discardDraft(); });
  document.addEventListener('click', event => {
    const element = event.target.closest?.('#hb-workshop, #hb-edit-card, #hb-share-card, #hb-backup');
    if (!element) return;
    const id = Number(element.dataset.id);
    if (element.id === 'hb-backup') openBackup();
    else if (element.id === 'hb-share-card') shareCode(id, HB.closeDialog, true);
    else openEditor(id);
  });
  document.addEventListener('paste', event => {
    const editor = document.querySelector('#dialog[open] #hb-editor');
    if (!editor || !editor.closest('dialog').contains(event.target)) return;
    const item = [...(event.clipboardData?.items ?? [])].find(entry => entry.kind === 'file' && entry.type.startsWith('image/'));
    const pasted = item?.getAsFile();
    if (!pasted) return;
    event.preventDefault();
    editor.dispatchEvent(new CustomEvent('hb-paste-image', { detail: pasted }));
  });
  const draft = readDraft();
  if (draft) openEditor(draft.id, draft);
}
