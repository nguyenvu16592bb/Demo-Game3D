// test-blend-import.js — test js/blend-import.js (pure helpers, no DOM).
// Fixtures are SYNTHETIC, built in this file: this VM has no Blender and
// no real .blend file, so no real .blend is parsed here — every fixture is
// a hand-built buffer following the documented .blend layout (12-byte
// header, block headers, ID structs, DNA1 section). Real .blend files must
// be verified separately in a real browser with a file exported by Blender.
// Covers: header (valid/invalid/version/pointer/endianness), gzip detect +
// DecompressionStream round-trip (falls back to node:zlib if the platform
// has no DecompressionStream), block list + counts, SDNA ID names,
// truncated buffers, analyzeBlend end-to-end.
// Writes test/test-blend-import.json. Run: node test/test-blend-import.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import {
  BLEND_LIMITS,
  parseBlendHeader,
  isGzipBlend,
  decompressBlendGzip,
  parseBlendBlocks,
  parseBlendSDNA,
  analyzeBlend,
} from '../js/blend-import.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'test-blend-import.json');
let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return cond;
}
const enc = new TextEncoder();
function concat(...parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}
function u32buf(value, littleEndian) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, value, littleEndian);
  return b;
}
function u16buf(value, littleEndian) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, value, littleEndian);
  return b;
}
function pad4(bytes) {
  const out = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
  out.set(bytes);
  return out;
}
// Header: "BLENDER" + pointer marker ('-'=4, '_'=8) + endian ('v'=little,
// 'V'=big) + 3-digit version, e.g. "510" = 5.1.
function buildHeader({ version = '510', pointer = '_', endian = 'v' } = {}) {
  return concat(enc.encode('BLENDER'), enc.encode(pointer + endian + version));
}
// One block: code(4) + size u32 + address(pointerSize zero bytes) +
// sdnaIndex u32 + count u32 + data. `data` is a Uint8Array.
function buildBlock(code, data, { pointerSize = 8, littleEndian = true, sdnaIndex = 0, count = 1 } = {}) {
  return concat(
    enc.encode(code),
    u32buf(data.length, littleEndian),
    new Uint8Array(pointerSize),
    u32buf(sdnaIndex, littleEndian),
    u32buf(count, littleEndian),
    data,
  );
}
// ID-struct data: 4 pointers (next/prev/newid/lib) then name[66].
function buildIDData(name, pointerSize = 8) {
  const nameBytes = enc.encode(name);
  const data = new Uint8Array(4 * pointerSize + 66);
  data.set(nameBytes, 4 * pointerSize);
  return data;
}
// Minimal DNA1 block data: "SDNA" + NAME + TYPE + TLEN + STRC(count).
function buildDNA1Data(structCount, littleEndian = true) {
  return concat(
    enc.encode('SDNA'),
    enc.encode('NAME'), u32buf(1, littleEndian), pad4(enc.encode('Object\0')),
    enc.encode('TYPE'), u32buf(1, littleEndian), pad4(enc.encode('int\0')),
    enc.encode('TLEN'), u16buf(4, littleEndian), new Uint8Array(2),
    enc.encode('STRC'), u16buf(structCount, littleEndian),
  );
}

console.log('=== parseBlendHeader ===');
{
  const h = parseBlendHeader(buildHeader({ version: '510', pointer: '_', endian: 'v' }));
  check('5.1 pointer 8 little: ok, versionLabel 5.1',
    h.ok && h.pointerSize === 8 && h.pointerChar === '_' && h.littleEndian === true
    && h.version === '510' && h.versionMajor === 5 && h.versionMinor === 1 && h.versionLabel === '5.1',
    JSON.stringify(h));
}
{
  const h = parseBlendHeader(buildHeader({ version: '510', pointer: '-', endian: 'V' }));
  check('5.1 pointer 4 big: ok, pointerSize 4, littleEndian false',
    h.ok && h.pointerSize === 4 && h.pointerChar === '-' && h.littleEndian === false, JSON.stringify(h));
}
{
  const h = parseBlendHeader(buildHeader({ version: '293', pointer: '-', endian: 'v' }));
  check('2.93 accepted, versionLabel 2.9 (3 digits read major.minor.patch)',
    h.ok && h.version === '293' && h.versionMajor === 2 && h.versionMinor === 9 && h.versionLabel === '2.9',
    JSON.stringify(h));
}
{
  const h = parseBlendHeader(buildHeader({ version: '280', pointer: '_', endian: 'v' }));
  check('2.80 accepted, versionLabel 2.8', h.ok && h.versionLabel === '2.8');
}
{
  const h = parseBlendHeader(enc.encode('NOTBLENDER--v510'));
  check('wrong magic -> NOT_BLEND', !h.ok && h.code === 'NOT_BLEND', JSON.stringify(h));
}
{
  const h = parseBlendHeader(new Uint8Array(5));
  check('5-byte buffer -> TOO_SHORT', !h.ok && h.code === 'TOO_SHORT', JSON.stringify(h));
}
{
  const h = parseBlendHeader(enc.encode('BLENDER_'));
  check('8-byte "BLENDER_" -> TOO_SHORT (needs 12)', !h.ok && h.code === 'TOO_SHORT');
}
{
  const h = parseBlendHeader(buildHeader({ version: '5AB' }));
  check('non-numeric version "5AB" -> BAD_VERSION', !h.ok && h.code === 'BAD_VERSION', JSON.stringify(h));
}
{
  const h = parseBlendHeader(buildHeader({ pointer: 'X' }));
  check('bad pointer marker "X" -> BAD_POINTER_SIZE', !h.ok && h.code === 'BAD_POINTER_SIZE');
}
{
  const h = parseBlendHeader(buildHeader({ endian: 'x' }));
  check('bad endian marker "x" -> BAD_ENDIANNESS', !h.ok && h.code === 'BAD_ENDIANNESS');
}

console.log('\n=== isGzipBlend / decompressBlendGzip ===');
{
  const gz = zlib.gzipSync(buildHeader());
  check('isGzipBlend: gzip fixture true', isGzipBlend(gz) === true);
  check('isGzipBlend: plain header false', isGzipBlend(buildHeader()) === false);
  check('isGzipBlend: empty buffer false', isGzipBlend(new Uint8Array(0)) === false);
  check('isGzipBlend: 1-byte buffer false', isGzipBlend(new Uint8Array([0x1f])) === false);
}
{
  // Round-trip through the real DecompressionStream when the platform has
  // it (Node 18+ / browsers); otherwise verify with node:zlib and note it.
  const plain = concat(buildHeader(), buildBlock('ENDB', new Uint8Array(0)));
  const gz = zlib.gzipSync(plain);
  if (typeof DecompressionStream !== 'undefined') {
    const out = await decompressBlendGzip(gz);
    check('decompressBlendGzip round-trip matches original',
      out.length === plain.length && out.every((b, i) => b === plain[i]),
      `${out.length} bytes`);
    const h = parseBlendHeader(out);
    check('decompressed data parses as 5.1 header', h.ok && h.version === '510');
  } else {
    const out = zlib.gunzipSync(gz);
    check('DecompressionStream missing: zlib round-trip matches (fallback note)',
      out.length === plain.length);
    console.log('NOTE: DecompressionStream not available in this Node; gzip path verified via node:zlib only');
  }
  let threw = false;
  try { await decompressBlendGzip(enc.encode('this is not gzip data at all........')); } catch (e) { threw = true; }
  check('decompressBlendGzip on non-gzip data throws with a message', threw);
}

console.log('\n=== parseBlendBlocks ===');
const header8LE = parseBlendHeader(buildHeader({ pointer: '_', endian: 'v' }));
const header4BE = parseBlendHeader(buildHeader({ pointer: '-', endian: 'V' }));
function sampleFile(header, pointerSize, littleEndian) {
  return concat(
    buildHeader({ pointer: pointerSize === 8 ? '_' : '-', endian: littleEndian ? 'v' : 'V' }),
    buildBlock('OB  ', buildIDData('OBCube', pointerSize), { pointerSize, littleEndian }),
    buildBlock('ME  ', buildIDData('MECube', pointerSize), { pointerSize, littleEndian }),
    buildBlock('AR  ', buildIDData('ARArmature', pointerSize), { pointerSize, littleEndian }),
    buildBlock('AC  ', buildIDData('ACWalk', pointerSize), { pointerSize, littleEndian }),
    buildBlock('ENDB', new Uint8Array(0), { pointerSize, littleEndian, count: 0 }),
  );
}
{
  const file = sampleFile(header8LE, 8, true);
  const p = parseBlendBlocks(file, header8LE);
  check('blocks: 5 total (OB/ME/AR/AC/ENDB)',
    p.totalBlocks === 5 && p.blocks.length === 5, `total=${p.totalBlocks}`);
  check('counts: OB/ME/AR/AC/ENDB = 1 each',
    p.counts.OB === 1 && p.counts.ME === 1 && p.counts.AR === 1 && p.counts.AC === 1 && p.counts.ENDB === 1,
    JSON.stringify(p.counts));
  check('block codes in order', p.blocks.map((b) => b.code).join(',') === 'OB,ME,AR,AC,ENDB');
  check('not truncated, ends at ENDB', p.truncated === false);
  check('OB block size = ID struct size', p.blocks[0].size === 4 * 8 + 66);
  check('OB block count = 1', p.blocks[0].count === 1);
}
{
  const file = sampleFile(header4BE, 4, false);
  const p = parseBlendBlocks(file, header4BE);
  check('pointer 4 big-endian: 5 blocks, counts match',
    p.totalBlocks === 5 && p.counts.OB === 1 && p.counts.ME === 1, `total=${p.totalBlocks}`);
  check('pointer 4 big-endian: not truncated', p.truncated === false);
}
{
  const file = sampleFile(header8LE, 8, true);
  const cut = file.slice(0, file.length - 10); // cut inside the last data area
  const p = parseBlendBlocks(cut, header8LE);
  check('cut mid-file -> truncated=true, no crash',
    p.truncated === true && p.totalBlocks < 5, `total=${p.totalBlocks} truncated=${p.truncated}`);
}
{
  const file = sampleFile(header8LE, 8, true);
  const cutHeader = file.slice(0, 12 + 24 + 10); // cut inside 1st block data
  const p = parseBlendBlocks(cutHeader, header8LE);
  check('cut mid-data -> truncated=true, incomplete block not counted',
    p.truncated === true && p.totalBlocks === 0);
}
{
  const headerOnly = buildHeader();
  const p = parseBlendBlocks(headerOnly, header8LE);
  check('header only: 0 blocks, not truncated', p.totalBlocks === 0 && p.truncated === false);
  let threw = false;
  try { parseBlendBlocks(headerOnly, { ok: false, code: 'NOT_BLEND' }); } catch { threw = true; }
  check('invalid header -> parseBlendBlocks throws', threw);
}

console.log('\n=== parseBlendSDNA ===');
{
  const file = sampleFile(header8LE, 8, true);
  const p = parseBlendBlocks(file, header8LE);
  const names = parseBlendSDNA(file, p.blocks);
  check('objectNames = [OBCube]', names.objectNames.join(',') === 'OBCube', names.objectNames.join(','));
  check('meshNames = [MECube]', names.meshNames.join(',') === 'MECube');
  check('armatureNames = [ARArmature]', names.armatureNames.join(',') === 'ARArmature');
  check('actionNames = [ACWalk]', names.actionNames.join(',') === 'ACWalk');
  check('no DNA1 block -> sdnaFound false, structCount 0',
    names.sdnaFound === false && names.structCount === 0);
}
{
  const file = concat(
    buildHeader(),
    buildBlock('DNA1', buildDNA1Data(42), { pointerSize: 8, littleEndian: true }),
    buildBlock('OB  ', buildIDData('OBHero', 8), { pointerSize: 8, littleEndian: true }),
    buildBlock('ENDB', new Uint8Array(0), { pointerSize: 8, littleEndian: true, count: 0 }),
  );
  const p = parseBlendBlocks(file, header8LE);
  const names = parseBlendSDNA(file, p.blocks);
  check('DNA1 present -> sdnaFound true, structCount 42',
    names.sdnaFound === true && names.structCount === 42,
    `sdnaFound=${names.sdnaFound} structCount=${names.structCount}`);
  check('OB name still extracted with DNA1 present', names.objectNames.join(',') === 'OBHero');
}
{
  const file = concat(
    buildHeader(),
    buildBlock('DNA1', enc.encode('GARBAGE-NOT-SDNA'), { pointerSize: 8, littleEndian: true }),
    buildBlock('ENDB', new Uint8Array(0), { pointerSize: 8, littleEndian: true, count: 0 }),
  );
  const p = parseBlendBlocks(file, header8LE);
  const names = parseBlendSDNA(file, p.blocks);
  check('corrupt DNA1 -> sdnaFound true, structCount 0, no throw',
    names.sdnaFound === true && names.structCount === 0);
}
{
  const file = concat(
    buildHeader(),
    buildBlock('OB  ', buildIDData('XXNotAnObject', 8), { pointerSize: 8, littleEndian: true }),
    buildBlock('ENDB', new Uint8Array(0), { pointerSize: 8, littleEndian: true, count: 0 }),
  );
  const p = parseBlendBlocks(file, header8LE);
  const names = parseBlendSDNA(file, p.blocks);
  check('ID name without OB prefix is rejected', names.objectNames.length === 0);
}
{
  const names = parseBlendSDNA(new Uint8Array(0), []);
  check('empty buffer + no blocks -> empty names, no throw',
    names.objectNames.length === 0 && names.sdnaFound === false && names.structCount === 0);
  const names2 = parseBlendSDNA(null, null);
  check('null inputs -> empty result, no throw', names2.meshNames.length === 0);
}

console.log('\n=== analyzeBlend ===');
{
  const r = await analyzeBlend(sampleFile(header8LE, 8, true));
  check('analyzeBlend plain: ok true, 5 blocks',
    r.ok === true && r.totalBlocks === 5, `ok=${r.ok} total=${r.totalBlocks}`);
  check('analyzeBlend: header 5.1 reported',
    r.header && r.header.versionLabel === '5.1' && r.header.pointerSize === 8);
  check('analyzeBlend: counts OB/ME/AR/AC present',
    r.counts.OB === 1 && r.counts.ME === 1 && r.counts.AR === 1 && r.counts.AC === 1);
  check('analyzeBlend: names extracted',
    r.names.objectNames.join(',') === 'OBCube' && r.names.actionNames.join(',') === 'ACWalk');
  check('analyzeBlend: readable = header + block-list + id-names',
    r.readable.join(',') === 'header,block-list,id-names', r.readable.join(','));
  check('analyzeBlend: unreadable = BLEND_LIMITS (6 codes)',
    r.unreadable.length === 6 && r.unreadable.every((c) => BLEND_LIMITS.includes(c)),
    r.unreadable.join(','));
  check('analyzeBlend: fileSize matches buffer', r.fileSize === sampleFile(header8LE, 8, true).length);
  check('analyzeBlend: compressed false', r.compressed === false);
}
{
  const gz = zlib.gzipSync(sampleFile(header8LE, 8, true));
  const r = await analyzeBlend(gz);
  check('analyzeBlend gzip: ok true, compressed true',
    r.ok === true && r.compressed === true, `ok=${r.ok} compressed=${r.compressed}`);
  check('analyzeBlend gzip: names still extracted', r.names.objectNames.join(',') === 'OBCube');
  check('analyzeBlend gzip: warning mentions gzip', r.warnings.some((w) => w.includes('gzip')));
}
{
  const r = await analyzeBlend(enc.encode('NOTBLENDER--v510xxxxxxxxxxxx'));
  check('analyzeBlend non-blend: ok false, NOT_BLEND',
    r.ok === false && r.code === 'NOT_BLEND', `ok=${r.ok} code=${r.code}`);
  check('analyzeBlend non-blend: header null', r.header === null);
}
{
  const r = await analyzeBlend(new Uint8Array(0));
  check('analyzeBlend empty: ok false, TOO_SHORT', r.ok === false && r.code === 'TOO_SHORT');
}
{
  const file = sampleFile(header8LE, 8, true);
  const r = await analyzeBlend(file.slice(0, file.length - 10));
  check('analyzeBlend truncated: ok true, warning about truncation',
    r.ok === true && r.warnings.some((w) => w.includes('truncated')), r.warnings.join(' | '));
}
{
  const r = await analyzeBlend(buildHeader({ version: '279' }));
  check('analyzeBlend 2.79: ok true + old-version warning',
    r.ok === true && r.warnings.some((w) => w.includes('Old Blender version')), r.warnings.join(' | '));
}
{
  check('BLEND_LIMITS lists all 6 unreadable parts',
    BLEND_LIMITS.join(',') === 'mesh-vertices,skin-weights,animation-curves,modifiers,materials-textures,shape-keys',
    BLEND_LIMITS.join(','));
}

fs.writeFileSync(OUT, JSON.stringify({
  generatedAt: new Date().toISOString(),
  note: 'Pure-helper tests for js/blend-import.js. Fixtures are synthetic buffers built in this file (VM has no Blender and no real .blend file); real .blend files must be verified in a real browser with a Blender-exported file.',
  decompressionStreamAvailable: typeof DecompressionStream !== 'undefined',
  pass, fail,
}, null, 2));
console.log(`\nWrote ${OUT}`);
console.log(`==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
