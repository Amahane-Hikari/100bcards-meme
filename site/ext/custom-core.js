(function (root) {
  'use strict';

  const ID_BASE = 100000100000;
  const ID_MAX = 100000999999;
  const MAX_CARDS = 200;
  const MAX_IMAGE_LENGTH = 80 * 1024;
  const MAX_PAYLOAD_BYTES = 128 * 1024;
  const CODE_PREFIX = '100B-CARD1:';
  const PLAIN_MARKER = '~';
  const MAX_CODE_LENGTH = CODE_PREFIX.length + PLAIN_MARKER.length + Math.ceil(MAX_PAYLOAD_BYTES * 4 / 3);
  const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
  const PNG_DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };

  function integerIn(value, min, max) {
    return Number.isInteger(value) && value >= min && value <= max;
  }

  function isCustomId(id) {
    return integerIn(id, ID_BASE + 1, ID_MAX);
  }

  function object(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function cleanText(value, limit, multiline = false) {
    if (typeof value !== 'string') return null;
    let result = '';
    let count = 0;
    for (const character of value.trim()) {
      const code = character.codePointAt(0);
      if (code >= 0xd800 && code <= 0xdfff) return null;
      if ((code < 0x20 && !(multiline && (code === 9 || code === 10))) || code === 0x7f) continue;
      result += character;
      if (++count === limit) break;
    }
    return result.trim();
  }

  function toBase64(bytes) {
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 16384) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
    }
    return root.btoa(binary);
  }

  function fromBase64(value) {
    try {
      const binary = root.atob(value);
      if (root.btoa(binary) !== value) return null;
      return Uint8Array.from(binary, character => character.charCodeAt(0));
    } catch {
      return null;
    }
  }

  const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    return value;
  });

  function pngCrc(bytes, start, end) {
    let crc = 0xffffffff;
    for (let offset = start; offset < end; offset++) {
      crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[offset]) & 255];
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function validPng(bytes) {
    if (!PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return false;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let colorType;
    let palette = false;
    let dataEnded = false;
    let dataLength = 0;
    let zlibHeader = 0;

    for (let offset = 8; offset + 12 <= bytes.length;) {
      const length = view.getUint32(offset);
      const data = offset + 8;
      const end = data + length;
      if (end + 4 > bytes.length) return false;
      const type = String.fromCharCode(...bytes.subarray(offset + 4, data));
      if (!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type)) return false;
      if (view.getUint32(end) !== pngCrc(bytes, offset + 4, end)) return false;
      if (offset === 8 && type !== 'IHDR') return false;

      if (type === 'IHDR') {
        if (offset !== 8 || length !== 13 || view.getUint32(data) !== 84 || view.getUint32(data + 4) !== 44) return false;
        colorType = bytes[data + 9];
        if (!PNG_DEPTHS[colorType]?.includes(bytes[data + 8])) return false;
        if (bytes[data + 10] !== 0 || bytes[data + 11] !== 0 || bytes[data + 12] > 1) return false;
      } else if (type === 'PLTE') {
        if (palette || dataLength || colorType === 0 || colorType === 4 || !length || length > 768 || length % 3) return false;
        palette = true;
      } else if (type === 'IDAT') {
        if (dataEnded || (colorType === 3 && !palette)) return false;
        for (let index = 0; index < length && dataLength + index < 2; index++) {
          zlibHeader = (zlibHeader << 8) | bytes[data + index];
        }
        dataLength += length;
      } else if (type === 'IEND') {
        return length === 0 && end + 4 === bytes.length && dataLength >= 6
          && (zlibHeader & 0x8f00) === 0x0800 && (zlibHeader & 0x20) === 0 && zlibHeader % 31 === 0;
      } else {
        // Reject unknown critical chunks and animation frames.
        if (type[0] === type[0].toUpperCase() || ['acTL', 'fcTL', 'fdAT'].includes(type)) return false;
        if (dataLength) dataEnded = true;
      }
      offset = end + 4;
    }
    return false;
  }

  function jpegScanEnd(bytes, start) {
    let dataSeen = false;
    for (let offset = start; offset < bytes.length; offset++) {
      if (bytes[offset] !== 255) {
        dataSeen = true;
        continue;
      }
      const markerStart = offset++;
      while (bytes[offset] === 255) offset++;
      if (bytes[offset] === 0) dataSeen = true;
      else if (!integerIn(bytes[offset], 0xd0, 0xd7)) return dataSeen ? markerStart : -1;
    }
    return -1;
  }

  function validJpeg(bytes) {
    if (bytes[0] !== 255 || bytes[1] !== 0xd8) return false;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let components = 0;
    let quantization = false;
    let huffman = false;
    let scan = false;
    let offset = 2;

    while (offset < bytes.length) {
      if (bytes[offset++] !== 255) return false;
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 0xd9) return scan && offset === bytes.length;
      if (!integerIn(marker, 0xc0, 0xfe) || integerIn(marker, 0xd0, 0xd8) || offset + 2 > bytes.length) return false;

      const length = view.getUint16(offset);
      const end = offset + length;
      if (length < 2 || end > bytes.length) return false;
      const data = offset + 2;

      if (integerIn(marker, 0xc0, 0xcf) && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (components || marker > 0xc2 || length < 11 || bytes[data] !== 8) return false;
        if (view.getUint16(data + 1) !== 176 || view.getUint16(data + 3) !== 336) return false;
        components = bytes[data + 5];
        if (!integerIn(components, 1, 4) || length !== 8 + components * 3) return false;
      } else if (marker === 0xdb) {
        if (length < 67) return false;
        quantization = true;
      } else if (marker === 0xc4) {
        if (length < 20) return false;
        huffman = true;
      } else if (marker === 0xda) {
        if (!components || !quantization || !huffman || length < 8) return false;
        const scanComponents = bytes[data];
        if (!integerIn(scanComponents, 1, components) || length !== 6 + scanComponents * 2) return false;
        offset = jpegScanEnd(bytes, end);
        if (offset === -1) return false;
        scan = true;
        continue;
      }
      offset = end;
    }
    return false;
  }

  function validImage(value) {
    if (value === null) return true;
    if (!object(value)) return false;
    const { mode, data } = value;
    if (mode !== 'pixel' && mode !== 'photo') return false;
    if (typeof data !== 'string' || data.length > MAX_IMAGE_LENGTH) return false;
    const prefix = mode === 'pixel' ? 'data:image/png;base64,' : 'data:image/jpeg;base64,';
    if (!data.startsWith(prefix)) return false;
    const bytes = fromBase64(data.slice(prefix.length));
    return Boolean(bytes && (mode === 'pixel' ? validPng(bytes) : validJpeg(bytes)));
  }

  function normalizeCard(input, abilityIndex, { id, now } = {}) {
    if (!object(input)) return null;
    const cardId = id ?? input.id;
    const { female, birthYear, age, tier, attr, life = null, tags = [], image = null } = input;
    const created = input.created === undefined ? now : input.created;
    const updated = now ?? input.updated;
    if (!isCustomId(cardId) || typeof female !== 'boolean') return null;
    if (!integerIn(birthYear, -3000, 2026) || !integerIn(age, 0, 1463) || !integerIn(tier, 0, 4)) return null;
    if (life !== null && !integerIn(life, age, 1463)) return null;
    if (!Number.isSafeInteger(created) || created < 0 || !Number.isSafeInteger(updated) || updated < 0) return null;
    if (!Array.isArray(attr) || attr.length !== 6 || !Array.from(attr).every(value => integerIn(value, 0, 199))) return null;
    if (!Array.isArray(tags) || tags.length > 9) return null;

    const names = new Set();
    const normalizedTags = [];
    for (const tag of tags) {
      if (!Array.isArray(tag) || tag.length !== 2) return null;
      const [name, rank] = tag;
      if (typeof name !== 'string' || !abilityIndex?.has(name) || names.has(name) || !integerIn(rank, 0, 4)) return null;
      names.add(name);
      normalizedTags.push([name, rank]);
    }

    const name = cleanText(input.name, 20);
    const latin = cleanText(input.latin === undefined ? '' : input.latin, 40);
    const role = cleanText(input.role === undefined ? '' : input.role, 12);
    const region = cleanText(input.region === undefined ? '' : input.region, 12);
    const wish = cleanText(input.wish === undefined ? '' : input.wish, 40);
    const note = cleanText(input.note === undefined ? '' : input.note, 120, true);
    if (!name || [latin, role, region, wish, note].includes(null) || !validImage(image)) return null;

    return {
      id: cardId, name, latin, female, birthYear, age, life, role, region, tier,
      attr: [...attr], tags: normalizedTags, wish, note,
      image: image === null ? null : { mode: image.mode, data: image.data }, created, updated
    };
  }

  function normalizeRegistry(input, abilityIndex) {
    const cards = [];
    if (object(input) && input.v === 1 && Array.isArray(input.cards)) {
      const ids = new Set();
      for (const entry of input.cards) {
        if (!object(entry) || ids.has(entry.id)) continue;
        const card = normalizeCard(entry, abilityIndex);
        if (card === null) continue;
        if (typeof entry.owned === 'boolean') card.owned = entry.owned;
        if (typeof entry.fav === 'boolean') card.fav = entry.fav;
        cards.push(card);
        ids.add(card.id);
        if (cards.length === MAX_CARDS) break;
      }
    }
    return { v: 1, cards };
  }

  function contentKey(card) {
    const { name, latin, female, birthYear, age, life, role, region, tier, attr, tags, wish, note, image } = card;
    return JSON.stringify({
      name, latin, female, birthYear, age, life, role, region, tier, attr, tags, wish, note,
      image: image === null ? null : { mode: image.mode, data: image.data }
    });
  }

  function encodeBase64Url(bytes) {
    return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeBase64Url(value) {
    if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) return null;
    const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4);
    return fromBase64(padded);
  }

  async function boundedStream(bytes, transform) {
    const reader = new root.Blob([bytes]).stream().pipeThrough(transform).getReader();
    const chunks = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_PAYLOAD_BYTES) {
          await reader.cancel();
          return null;
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const output = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.length;
    }
    return output;
  }

  async function exportCode(card, abilityIndex) {
    const normalized = normalizeCard(card, abilityIndex);
    if (!normalized) return null;
    const bytes = new root.TextEncoder().encode(contentKey(normalized));
    if (bytes.length > MAX_PAYLOAD_BYTES) return null;
    try {
      const packed = await boundedStream(bytes, new root.CompressionStream('deflate-raw'));
      if (packed) return CODE_PREFIX + encodeBase64Url(packed);
    } catch {
      // Older browsers can send the same payload as plain UTF-8.
    }
    return CODE_PREFIX + PLAIN_MARKER + encodeBase64Url(bytes);
  }

  async function importCode(value, abilityIndex) {
    if (typeof value !== 'string' || value.length > MAX_CODE_LENGTH + 64) return null;
    const code = value.trim();
    if (!code.startsWith(CODE_PREFIX) || code.length > MAX_CODE_LENGTH) return null;
    const body = code.slice(CODE_PREFIX.length);
    const plain = body.startsWith(PLAIN_MARKER);
    const packed = decodeBase64Url(plain ? body.slice(1) : body);
    if (!packed || packed.length > MAX_PAYLOAD_BYTES) return null;

    try {
      const bytes = plain ? packed : await boundedStream(packed, new root.DecompressionStream('deflate-raw'));
      if (!bytes) return null;
      const data = JSON.parse(new root.TextDecoder('utf-8', { fatal: true }).decode(bytes));
      if (!object(data)) return null;
      return normalizeCard({ ...data, id: ID_BASE + 1, created: 0, updated: 0 }, abilityIndex);
    } catch {
      return null;
    }
  }

  const hashConstants = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function rotateRight(value, amount) {
    return (value >>> amount) | (value << (32 - amount));
  }

  function sha256Fallback(bytes) {
    const message = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
    message.set(bytes);
    message[bytes.length] = 128;
    const view = new DataView(message.buffer);
    const bits = bytes.length * 8;
    view.setUint32(message.length - 8, Math.floor(bits / 0x100000000));
    view.setUint32(message.length - 4, bits);
    const state = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const words = new Uint32Array(64);

    for (let offset = 0; offset < message.length; offset += 64) {
      for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4);
      for (let i = 16; i < 64; i++) {
        const before = words[i - 15];
        const recent = words[i - 2];
        const sigma0 = rotateRight(before, 7) ^ rotateRight(before, 18) ^ (before >>> 3);
        const sigma1 = rotateRight(recent, 17) ^ rotateRight(recent, 19) ^ (recent >>> 10);
        words[i] = words[i - 16] + sigma0 + words[i - 7] + sigma1;
      }

      let [a, b, c, d, e, f, g, h] = state;
      for (let i = 0; i < 64; i++) {
        const sum1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
        const choose = (e & f) ^ (~e & g);
        const next = h + sum1 + choose + hashConstants[i] + words[i];
        const sum0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
        const majority = (a & b) ^ (a & c) ^ (b & c);
        h = g;
        g = f;
        f = e;
        e = (d + next) >>> 0;
        d = c;
        c = b;
        b = a;
        a = (next + sum0 + majority) >>> 0;
      }
      [a, b, c, d, e, f, g, h].forEach((value, index) => { state[index] += value; });
    }
    return Array.from(state, value => value.toString(16).padStart(8, '0')).join('');
  }

  async function hashCard(card) {
    const bytes = new root.TextEncoder().encode(contentKey(card));
    try {
      if (root.crypto?.subtle) {
        const digest = new Uint8Array(await root.crypto.subtle.digest('SHA-256', bytes));
        return Array.from(digest, value => value.toString(16).padStart(2, '0')).join('');
      }
    } catch {
      // Keep the same digest where SubtleCrypto cannot run.
    }
    return sha256Fallback(bytes);
  }

  const PACK_TYPE = '100b-custom-pack';

  function exportPack(cards, abilityIndex, { title = '' } = {}) {
    if (!Array.isArray(cards) || !cards.length || cards.length > MAX_CARDS) return null;
    const normalized = [];
    const seen = new Set();
    for (const item of cards) {
      const card = normalizeCard({ ...item, id: ID_BASE + 1, created: 0, updated: 0 }, abilityIndex);
      if (!card) return null;
      const key = contentKey(card);
      if (seen.has(key)) continue;
      seen.add(key);
      normalized.push(JSON.parse(key));
    }
    if (!normalized.length) return null;
    const cleanTitle = typeof title === 'string' ? title.replace(/\p{Cc}/gu, '').trim().slice(0, 60) : '';
    return {
      v: 1,
      type: PACK_TYPE,
      created: new Date().toISOString(),
      ...(cleanTitle ? { title: cleanTitle } : {}),
      cards: normalized,
    };
  }

  function importPack(raw, abilityIndex) {
    let data = raw;
    if (typeof raw === 'string') {
      try { data = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch { return null; }
    }
    if (!object(data) || data.v !== 1 || data.type !== PACK_TYPE ||
        !Array.isArray(data.cards) || !data.cards.length || data.cards.length > MAX_CARDS) {
      return null;
    }
    const cards = [];
    const seen = new Set();
    for (const entry of data.cards) {
      if (!object(entry)) return null;
      const card = normalizeCard({ ...entry, id: ID_BASE + 1, created: 0, updated: 0 }, abilityIndex);
      if (!card) return null;
      const key = contentKey(card);
      if (seen.has(key)) continue;
      seen.add(key);
      cards.push(card);
    }
    const title = typeof data.title === 'string' ? data.title.replace(/\p{Cc}/gu, '').trim().slice(0, 60) : '';
    const created = typeof data.created === 'string' && Number.isFinite(Date.parse(data.created)) ? data.created : null;
    return { title, created, cards };
  }

  root.HBCustomCore = Object.freeze({
    ID_BASE, ID_MAX, MAX_CARDS, isCustomId, normalizeCard, normalizeRegistry, contentKey, hashCard,
    exportCode, importCode, exportPack, importPack,
  });
})(globalThis);
