const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { deflateRawSync, deflateSync, inflateRawSync } = require('node:zlib');

const coreScript = path.join(__dirname, '../ext/custom-core.js');
const abilityIndex = new Map([['逻辑推理', 0], ['足球', 7]]);
const prefix = '100B-CARD1:';
const core = import('../ext/custom-core.js').then(() => globalThis.HBCustomCore);

function fixture(changes = {}) {
  return {
    id: 100000100004, name: '陆遥', latin: 'Lu Yao', female: true, birthYear: 1992,
    age: 400, life: 980, role: '教师', region: '广州', tier: 3,
    attr: [0, 1, 93, 123, 181, 199], tags: [['逻辑推理', 4], ['足球', 0]],
    wish: '继续学习', note: '备注\n第二行', image: null, created: 1700000000000, updated: 1700000050000,
    ...changes
  };
}

function fallbackCore() {
  const context = vm.createContext({ TextDecoder, TextEncoder, atob, btoa, Blob });
  vm.runInContext(readFileSync(coreScript, 'utf8'), context);
  return context.HBCustomCore;
}

function pngChunk(type, data) {
  const chunk = Buffer.concat([Buffer.alloc(4), Buffer.from(type), data, Buffer.alloc(4)]);
  chunk.writeUInt32BE(data.length, 0);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, -4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4);
  return chunk;
}

function png(width, height) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(Buffer.alloc((width * 4 + 1) * height))), pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function jpeg(width, height) {
  const frame = Buffer.from([8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  frame.writeUInt16BE(height, 1);
  frame.writeUInt16BE(width, 3);
  const blocks = Math.ceil(width / 8) * Math.ceil(height / 8);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0, 67, 0]), Buffer.alloc(64, 1),
    Buffer.from([0xff, 0xc0, 0, 11]), frame,
    Buffer.from([0xff, 0xc4, 0, 38, 0, 1]), Buffer.alloc(16),
    Buffer.from([0x10, 1]), Buffer.alloc(16),
    Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0]), Buffer.alloc(Math.ceil(blocks * 2 / 8)),
    Buffer.from([0xff, 0xd9])
  ]);
}

function imageFixture(type, bytes) {
  return { mode: type === 'png' ? 'pixel' : 'photo', data: `data:image/${type};base64,${bytes.toString('base64')}` };
}

function plainCode(bytes) {
  return prefix + '~' + Buffer.from(bytes).toString('base64url');
}

test('normalizes text and the local record without mutating the source', async () => {
  const api = await core;
  const source = fixture({ name: `  ${'𠮷'.repeat(22)}  `, latin: 'x'.repeat(45), role: '甲'.repeat(14), secret: 'drop' });
  const normalized = api.normalizeCard(source, abilityIndex, { id: api.ID_BASE + 1, now: 1700000070000 });
  assert.deepEqual(normalized, fixture({
    id: api.ID_BASE + 1, name: '𠮷'.repeat(20), latin: 'x'.repeat(40), role: '甲'.repeat(12), updated: 1700000070000
  }));
  assert.deepEqual(api.normalizeCard(normalized, abilityIndex), normalized);
  assert.notEqual(normalized.attr, source.attr);
  assert.notEqual(normalized.tags[0], source.tags[0]);
  assert.equal(api.normalizeCard(fixture({ created: undefined }), abilityIndex, { now: 12 }).created, 12);
  assert.equal(api.normalizeCard(fixture({ name: '<img onerror=evil>' }), abilityIndex).name, '<img onerror=evil>');
});

test('rejects invalid field types, intervals, missing required values and ability tags', async () => {
  const api = await core;
  assert.equal(api.isCustomId(api.ID_BASE + 1), true);
  assert.equal(api.isCustomId(api.ID_MAX), true);
  assert.equal(api.isCustomId(api.ID_BASE), false);
  assert.equal(api.isCustomId(api.ID_MAX + 1), false);
  assert.equal(api.isCustomId(String(api.ID_BASE)), false);
  assert.equal(api.normalizeCard(fixture({ age: 1463, life: null, birthYear: -3000 }), abilityIndex).age, 1463);

  const invalid = [
    { id: api.ID_MAX + 1 }, { name: ' \t ' }, { name: undefined }, { name: '\ud800' }, { latin: [] }, { female: 1 },
    { birthYear: 2027 }, { birthYear: -3001 }, { age: '400' }, { age: 1.2 }, { age: 1464 }, { life: 399 },
    { life: 1464 }, { tier: 5 }, { attr: Array(6) }, { attr: [0, 0, 0, 0, 0, 200] },
    { attr: [0, 0, 0, 0, 0, NaN] }, { tags: [[undefined, 1]] }, { tags: [[' 足球', 2]] },
    { tags: [['足球', 2], ['足球', 3]] }, { tags: [['足球', 5]] }, { tags: Array(10).fill(['足球', 0]) },
    { wish: {} }, { note: false }, { updated: undefined }, { created: -1 }, { updated: 2 ** 53 }
  ];
  for (const change of invalid) {
    assert.equal(api.normalizeCard(fixture(change), abilityIndex), null, JSON.stringify(change));
  }
});

test('normalizes a versioned registry with deduplicated IDs and a cap of 200', async () => {
  const api = await core;
  const first = fixture({ id: api.ID_BASE + 1 });
  const input = {
    v: 1,
    cards: [null, fixture({ name: '  ' }), first, { ...first, name: '重复' },
      ...Array.from({ length: 205 }, (_, index) => fixture({ id: api.ID_BASE + index + 2 }))]
  };
  const { cards } = api.normalizeRegistry(input, abilityIndex);
  assert.equal(cards.length, api.MAX_CARDS);
  assert.deepEqual(cards[0], first);
  assert.equal(cards.at(-1).id, api.ID_BASE + api.MAX_CARDS);
  assert.deepEqual(api.normalizeRegistry({ ...input, v: 2 }, abilityIndex), { v: 1, cards: [] });
  assert.deepEqual(api.normalizeRegistry(null, abilityIndex), { v: 1, cards: [] });
});

test('accepts correctly sized PNG/JPEG and rejects wrong, corrupted, or oversized images', async () => {
  const api = await core;
  const pixel = png(84, 44);
  const photo = jpeg(336, 176);
  for (const image of [imageFixture('png', pixel), imageFixture('jpeg', photo)]) {
    const normalized = api.normalizeCard(fixture({ image: { ...image, unknown: true } }), abilityIndex).image;
    assert.deepEqual(normalized, image);
    assert.notEqual(normalized, image);
  }
  const corrupt = Buffer.from(pixel);
  corrupt[40] ^= 1;
  const oversized = Buffer.concat([pixel.subarray(0, -12), pngChunk('tEXt', Buffer.alloc(61 * 1024)), pixel.subarray(-12)]);
  for (const image of [
    imageFixture('png', pixel).data, { mode: 'pixel', data: 'https://example.invalid/image.png' },
    { mode: 'pixel', data: 'data:image/svg+xml;base64,PHN2Zz4=' }, { ...imageFixture('png', pixel), mode: 'photo' },
    imageFixture('jpeg', pixel), imageFixture('png', png(85, 44)), imageFixture('png', corrupt),
    imageFixture('png', pixel.subarray(0, -1)), imageFixture('jpeg', jpeg(336, 177)),
    imageFixture('jpeg', photo.subarray(0, -2)), imageFixture('png', oversized),
    { mode: 'pixel', data: `${imageFixture('png', pixel).data}\n` }
  ]) {
    assert.equal(api.normalizeCard(fixture({ image }), abilityIndex), null);
  }
});

test('shares compressed UTF-8 and assigns local identity on import', async () => {
  const api = await core;
  const source = fixture({ image: imageFixture('png', png(84, 44)) });
  const code = await api.exportCode(source, abilityIndex);
  assert.match(code, /^100B-CARD1:[A-Za-z0-9_-]+$/);
  const wire = inflateRawSync(Buffer.from(code.slice(prefix.length), 'base64url')).toString('utf8');
  assert.equal(wire, api.contentKey(source));
  assert.equal(Object.hasOwn(JSON.parse(wire), 'id'), false);
  const imported = await api.importCode(` \n${code}\r\n `, abilityIndex);
  assert.deepEqual(imported, { ...source, id: api.ID_BASE + 1, created: 0, updated: 0 });
  assert.equal(await api.exportCode(imported, abilityIndex), code);
  assert.equal(await api.exportCode(fixture({ age: '400' }), abilityIndex), null);
});

test('plain share fallback interoperates and SHA-256 matches across crypto capabilities', async () => {
  const api = await core;
  const fallback = fallbackCore();
  const source = fixture({ image: imageFixture('jpeg', jpeg(336, 176)) });
  const content = api.contentKey(source);
  const uncompressed = await fallback.exportCode(source, abilityIndex);
  assert.equal(uncompressed, plainCode(content));
  const imported = await fallback.importCode(uncompressed, abilityIndex);
  assert.equal(api.contentKey(imported), content);
  assert.equal(api.contentKey(await api.importCode(uncompressed, abilityIndex)), content);

  const expected = createHash('sha256').update(content, 'utf8').digest('hex');
  assert.equal(await api.hashCard(source), expected);
  assert.equal(await fallback.hashCard({ ...source, id: 100000123456, created: 0, updated: 0 }), expected);
  assert.notEqual(await fallback.hashCard({ ...source, note: '另外一张卡' }), expected);
});

test('rejects invalid or oversized untrusted share payloads', async () => {
  const api = await core;
  const invalidCodes = [
    '', '100B-CARD2:~e30', `${prefix}~e30=`, `${prefix}~e31`, `${prefix}A`, `${prefix}~?`,
    plainCode(Buffer.from([0xc0, 0x80])), plainCode('null'), plainCode('[]'), plainCode('not json'),
    plainCode(JSON.stringify(fixture({ tags: [['__proto__', 1]] }))),
    plainCode(JSON.stringify(fixture({ female: 'true' }))),
    plainCode(Buffer.alloc(128 * 1024 + 1, 32)),
    prefix + deflateRawSync(Buffer.alloc(1024 * 1024, 32)).toString('base64url'),
    prefix + Buffer.from('invalid deflate payload').toString('base64url')
  ];
  for (const code of invalidCodes) assert.equal(await api.importCode(code, abilityIndex), null, code.slice(0, 50));
  const forgedIdentity = fixture({ id: -1, created: 'forged', updated: {} });
  const imported = await api.importCode(plainCode(JSON.stringify(forgedIdentity)), abilityIndex);
  assert.deepEqual(imported, { ...forgedIdentity, id: api.ID_BASE + 1, created: 0, updated: 0 });
});

test('exports and imports custom card packs with deduplication and validation', async () => {
  const api = await core;
  const a = fixture({ name: '角色甲' });
  const b = fixture({ name: '角色乙', age: 240 });
  const pack = api.exportPack([a, b, a], abilityIndex, { title: '测试包' });
  assert.equal(pack.type, '100b-custom-pack');
  assert.equal(pack.title, '测试包');
  assert.equal(pack.cards.length, 2);
  const parsed = api.importPack(JSON.stringify(pack), abilityIndex);
  assert.equal(parsed.title, '测试包');
  assert.equal(parsed.cards.length, 2);
  assert.equal(api.importPack('{"v":1,"type":"bad","cards":[]}', abilityIndex), null);
  assert.equal(api.importPack(JSON.stringify({ v: 1, type: '100b-custom-pack', cards: [] }), abilityIndex), null);
});
