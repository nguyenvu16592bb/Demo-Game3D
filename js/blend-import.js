// js/blend-import.js - inspect a .blend file in the browser (pure ES module,
// Node-safe: no document/window; only Uint8Array/DataView; DecompressionStream
// is only touched when it exists).
//
// HONEST LIMIT (read this before using this module):
// A browser CANNOT fully read a .blend file. The .blend format is Blender's
// own binary format: file data is laid out from a DNA (SDNA) description
// embedded in the file, pointers/structs are version- and platform-specific,
// and there is no three.js BlenderLoader and no complete JS decoder for it.
// This module therefore only does what can REALLY be measured from the raw
// bytes, and never pretends to read geometry, rigs or animation:
//   READABLE: the file header (pointer size, endianness, Blender version),
//     the block list (code/size/count per block), and ID names ("OBCube",
//     "MECube", ...) from the ID structs of OB/ME/AR/AC blocks.
//   NOT READABLE (see BLEND_LIMITS): mesh vertices, skin weights, animation
//     curves, modifiers, materials/textures, shape keys. Bone count is NOT
//     readable either: bones live inside armature DATA blocks, not ID blocks.
// To get real geometry/rig/animation out of a .blend file, export it from
// Blender first - see scripts/export_blend_to_glb.py and
// scripts/export_blend_to_fbx.py (run inside Blender), then load the
// exported .glb/.fbx with the existing GLB/FBX tools.
//
// TWO HEADER FORMATS (both supported, verified against a real file):
//   Format 0 - Blender 4.5 and earlier: 12-byte header "BLENDER" + pointer
//     marker ('-' = 4-byte pointers, '_' = 8-byte) + endianness ('v'/'V') +
//     3-digit version ("293" = 2.9.3). Block header 20/24 bytes, ID name at
//     4 pointers into the ID struct, name[66], SDNA names TYPE-padded to 4.
//   Format 1 - Blender 5.0 and later: 17-byte header "BLENDER17-01v0501"
//     ("17" = header size, "01" = format version, "v" = little-endian,
//     "0501" = Blender 5.1). Always little-endian, always 8-byte pointers.
//     Block header is always the 32-byte LargeBHead8 (code, sdna_index i32,
//     old-address u64, length i64, count i32, 4 pad bytes), block codes are
//     NUL-padded ("OB\0\0"), the ID struct has a 5th pointer (*asset_data)
//     so the name sits at 5 pointers and is name[258], and SDNA NAME/TYPE
//     strings are packed with NO per-name padding (only each section is
//     4-aligned, and the STRC struct entries start 2 pad bytes after the
//     u16 struct count). Verified on a real Blender 5.1 file (8,563,479 B,
//     38,848 blocks, 981 SDNA structs) - see test/test-blend-import-animation.js.
// A Zstandard-compressed .blend (Blender 5.0+ default when "Compress" is
// on) starts with the zstd magic 28 B5 2F FD, not "BLENDER": the browser
// has no zstd decoder, so analyzeBlend reports ZSTD_COMPRESSED instead of
// pretending the file is unreadable for another reason.
//
// NOTE: this file intentionally contains NO hard-coded Vietnamese strings -
// only English error codes/messages and numbers. All user-facing text is
// rendered by the page (HTML / data-i18n) from the codes returned here.

// Codes for the parts of a .blend file a browser cannot read.
export const BLEND_LIMITS = [
  'mesh-vertices',
  'skin-weights',
  'animation-curves',
  'modifiers',
  'materials-textures',
  'shape-keys',
];

// Block codes whose ID struct carries a human-readable name.
const NAMED_BLOCKS = {
  OB: 'objectNames',
  ME: 'meshNames',
  AR: 'armatureNames',
  AC: 'actionNames',
};

// Size of one block header: format 1 (Blender 5.0+) always uses the 32-byte
// LargeBHead8; format 0 uses 4 (code) + 4 (size) + pointerSize (address)
// + 4 (sdnaIndex) + 4 (count) = 16 + pointerSize.
function blockHeaderSize(pointerSize, formatVersion = 0) {
  return formatVersion === 1 ? 32 : 16 + pointerSize;
}

// Block codes are 4 chars, space-padded in format-0 files ("OB  ") and
// NUL-padded in format-1 files ("OB\0\0"). JS trim() removes neither NUL
// nor (reliably) the mix, so strip trailing spaces and NULs explicitly.
function trimBlockCode(s) {
  return s.replace(/[\0 ]+$/, '');
}

function asciiAt(buf, offset, length) {
  let s = '';
  for (let i = 0; i < length && offset + i < buf.length; i++) {
    s += String.fromCharCode(buf[offset + i]);
  }
  return s;
}

function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}

function fail(code, error) {
  return { ok: false, code, error };
}

// Parse the .blend header. Two forms (see the module header comment):
//   Format 0 (Blender <= 4.5), 12 bytes: "BLENDER" + pointer marker
//     ('-' = 4, '_' = 8) + endianness ('v' = little, 'V' = big) + 3-digit
//     version, e.g. "293" = Blender 2.9.3.
//   Format 1 (Blender >= 5.0), 17 bytes: "BLENDER" + "17" (header size) +
//     '-' + "01" (format version) + 'v' + 4-digit version, e.g. "0501" =
//     Blender 5.1. Always little-endian, always 8-byte pointers.
// The forms are told apart by byte 7: a digit means format 1, '-'/'_'
// means format 0. Returns { ok:true, formatVersion, headerSize,
// pointerSize, pointerChar, littleEndian, version, versionMajor,
// versionMinor, versionLabel } or { ok:false, code, error }.
// Any numerically parseable version is accepted; the version actually read
// is always reported, never assumed.
export function parseBlendHeader(buf) {
  if (!buf || typeof buf.length !== 'number' || buf.length < 7) {
    return fail('TOO_SHORT', 'Buffer too short for a .blend header (needs 12 bytes)');
  }
  if (asciiAt(buf, 0, 7) !== 'BLENDER') {
    return fail('NOT_BLEND', 'Missing BLENDER magic: not a .blend file');
  }
  if (buf.length < 12) {
    return fail('TOO_SHORT', 'Buffer too short for a .blend header (needs 12 bytes)');
  }
  // Format 1 (Blender 5.0+): byte 7 is a digit (the header size, "17").
  if (isDigit(String.fromCharCode(buf[7]))) {
    if (buf.length < 17) {
      return fail('TOO_SHORT', 'Buffer too short for a Blender 5.0+ .blend header (needs 17 bytes)');
    }
    const headerSize = Number(asciiAt(buf, 7, 2));
    if (headerSize !== 17) {
      return fail('BAD_HEADER_SIZE', `Unknown .blend header size ${JSON.stringify(asciiAt(buf, 7, 2))} (expected "17" for Blender 5.0+)`);
    }
    if (asciiAt(buf, 9, 1) !== '-') {
      return fail('BAD_HEADER', `Expected '-' at byte 9 of a Blender 5.0+ .blend header, got ${JSON.stringify(asciiAt(buf, 9, 1))}`);
    }
    const formatVersion = asciiAt(buf, 10, 2);
    if (formatVersion !== '01') {
      return fail('BAD_FORMAT_VERSION', `Unknown .blend format version ${JSON.stringify(formatVersion)} (expected "01" for Blender 5.0+)`);
    }
    if (asciiAt(buf, 12, 1) !== 'v') {
      return fail('BAD_ENDIANNESS', 'Blender 5.0+ .blend files are always little-endian (expected \'v\' at byte 12)');
    }
    const version = asciiAt(buf, 13, 4);
    if (!isDigit(version[0]) || !isDigit(version[1]) || !isDigit(version[2]) || !isDigit(version[3])) {
      return fail('BAD_VERSION', `Unparseable version ${JSON.stringify(version)} (expected 4 digits, e.g. "0501")`);
    }
    // 4 version digits read as major (first 2) . minor (last 2):
    // "0501" = 5.1, "0405" = 4.5.
    const versionMajor = Number(version.slice(0, 2));
    const versionMinor = Number(version.slice(2, 4));
    return {
      ok: true,
      formatVersion: 1,
      headerSize: 17,
      pointerSize: 8,
      pointerChar: '_',
      littleEndian: true,
      version,
      versionMajor,
      versionMinor,
      versionLabel: `${versionMajor}.${versionMinor}`,
    };
  }
  const pointerChar = String.fromCharCode(buf[7]);
  let pointerSize;
  if (pointerChar === '-') pointerSize = 4;
  else if (pointerChar === '_') pointerSize = 8;
  else {
    return fail('BAD_POINTER_SIZE', `Unknown pointer-size marker ${JSON.stringify(pointerChar)} (expected '-' or '_')`);
  }
  const endianChar = String.fromCharCode(buf[8]);
  let littleEndian;
  if (endianChar === 'v') littleEndian = true;
  else if (endianChar === 'V') littleEndian = false;
  else {
    return fail('BAD_ENDIANNESS', `Unknown endianness marker ${JSON.stringify(endianChar)} (expected 'v' or 'V')`);
  }
  const version = asciiAt(buf, 9, 3);
  if (!isDigit(version[0]) || !isDigit(version[1]) || !isDigit(version[2])) {
    return fail('BAD_VERSION', `Unparseable version ${JSON.stringify(version)} (expected 3 digits, e.g. "510")`);
  }
  // The 3 version digits read as major.minor.patch: "510" = 5.1.0 -> 5.1,
  // "293" = 2.9.3 -> 2.9. (Blender also writes 2.93-style two-digit minors;
  // the third digit is kept in `version` so no information is lost.)
  const versionMajor = Number(version[0]);
  const versionMinor = Number(version[1]);
  return {
    ok: true,
    formatVersion: 0,
    headerSize: 12,
    pointerSize,
    pointerChar,
    littleEndian,
    version,
    versionMajor,
    versionMinor,
    versionLabel: `${versionMajor}.${versionMinor}`,
  };
}

// True when the buffer starts with the gzip magic 1F 8B. A gzip-compressed
// .blend file does NOT start with "BLENDER" - the magic only appears after
// decompression.
export function isGzipBlend(buf) {
  return !!buf && buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
}

// Decompress a gzip-compressed .blend buffer with DecompressionStream.
// Returns a Uint8Array. Throws an Error with a clear message when the
// platform has no DecompressionStream or the data is not valid gzip.
export async function decompressBlendGzip(buf) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream is not available in this environment: cannot decompress a gzip-compressed .blend file here');
  }
  let stream;
  try {
    stream = new DecompressionStream('gzip');
  } catch (err) {
    throw new Error(`Cannot create gzip decompressor: ${err && err.message ? err.message : String(err)}`);
  }
  try {
    const writer = stream.writable.getWriter();
    await writer.write(buf);
    await writer.close();
    const reader = stream.readable.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  } catch (err) {
    throw new Error(`Failed to decompress gzip .blend data: ${err && err.message ? err.message : String(err)}`);
  }
}

// True when the buffer starts with the zstd magic 28 B5 2F FD. Blender
// 3.0+ (and by default 5.0+) writes compressed .blend files as zstd, which
// starts with this magic instead of "BLENDER". The browser has no zstd
// decoder, so such files cannot be inspected here at all.
export function isZstdBlend(buf) {
  return !!buf && buf.length >= 4
    && buf[0] === 0x28 && buf[1] === 0xb5 && buf[2] === 0x2f && buf[3] === 0xfd;
}

// Read the block list after the header (12 bytes for format 0, 17 for
// format 1).
//   Format 0 block header (20/24 bytes): 4-byte code, uint32 size,
//     pointerSize-byte address, uint32 sdnaIndex, uint32 count; then `size`
//     bytes of data.
//   Format 1 block header (32-byte LargeBHead8): 4-byte code, int32
//     sdnaIndex, 8-byte old address, int64 length, int32 count, 4 pad
//     bytes; then `length` bytes of data.
// Stops at the ENDB block or at the end of the buffer. A buffer cut in the
// middle of a block header or block data sets truncated=true instead of
// crashing. Requires a valid header (parseBlendHeader ok:true); throws
// otherwise. Each block also carries headerOffset/offset/pointerSize so
// parseBlendSDNA can locate the block data without re-reading the header.
export function parseBlendBlocks(buf, header) {
  if (!header || header.ok !== true) {
    throw new Error('parseBlendBlocks requires a valid header (parseBlendHeader ok:true)');
  }
  const { pointerSize, littleEndian } = header;
  const formatVersion = header.formatVersion || 0;
  const headerSize = blockHeaderSize(pointerSize, formatVersion);
  const startOffset = header.headerSize || 12;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const blocks = [];
  const counts = {};
  let offset = startOffset;
  let truncated = false;
  while (offset < buf.length) {
    if (offset + headerSize > buf.length) {
      truncated = true;
      break;
    }
    // Block codes are 4 chars, space-padded in format-0 files ("OB  ") and
    // NUL-padded in format-1 files ("OB\0\0"). Trim both so counts use
    // OB/ME/AR/AC and the ENDB/DNA1 checks match.
    const code = trimBlockCode(asciiAt(buf, offset, 4));
    let size, address, sdnaIndex, count;
    if (formatVersion === 1) {
      sdnaIndex = view.getInt32(offset + 4, littleEndian);
      let addressNum = 0n;
      for (let i = 0; i < 8; i++) addressNum |= BigInt(buf[offset + 8 + i]) << BigInt(8 * i);
      address = `0x${addressNum.toString(16)}`;
      const lenBig = view.getBigInt64(offset + 16, littleEndian);
      size = Number(lenBig);
      count = view.getInt32(offset + 24, littleEndian);
    } else {
      size = view.getUint32(offset + 4, littleEndian);
      address = '0x';
      for (let i = 0; i < pointerSize; i++) {
        address += buf[offset + 8 + i].toString(16).padStart(2, '0');
      }
      sdnaIndex = view.getUint32(offset + 8 + pointerSize, littleEndian);
      count = view.getUint32(offset + 12 + pointerSize, littleEndian);
    }
    const dataOffset = offset + headerSize;
    if (!Number.isSafeInteger(size) || size < 0 || dataOffset + size > buf.length) {
      truncated = true;
      break;
    }
    blocks.push({ code, size, address, sdnaIndex, count, headerOffset: offset, offset: dataOffset, pointerSize });
    counts[code] = (counts[code] || 0) + 1;
    offset = dataOffset + size;
    if (code === 'ENDB') break;
  }
  return { blocks, counts, totalBlocks: blocks.length, truncated };
}

// Best-effort count of structs declared in a DNA1 (SDNA) block.
// Walks the SDNA sections NAME / TYPE / TLEN / STRC and returns the u16
// struct count after the STRC marker. Returns 0 on any inconsistency -
// never throws. This counts struct *declarations*, it does NOT decode any
// struct layout, vertex, bone or curve data.
// `padded` selects the string layout: format 0 pads every NAME/TYPE
// string to 4 bytes; format 1 (Blender 5.0+) packs the strings with no
// per-name padding and only aligns each SECTION end to 4 bytes. Callers
// try both layouts (see parseBlendSDNA) so a file is read whichever
// layout it uses.
function parseDNA1StructCount(data, littleEndian, padded = true) {
  try {
    if (!data || data.length < 4 || asciiAt(data, 0, 4) !== 'SDNA') return 0;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const u32 = (o) => {
      if (o + 4 > data.length) throw new Error('oob');
      return view.getUint32(o, littleEndian);
    };
    const u16 = (o) => {
      if (o + 2 > data.length) throw new Error('oob');
      return view.getUint16(o, littleEndian);
    };
    const align4 = (o) => (o + 3) & ~3;
    const skipCString = (o) => {
      while (o < data.length && data[o] !== 0) o++;
      if (o >= data.length) throw new Error('oob');
      return padded ? align4(o + 1) : o + 1;
    };
    let off = 4;
    if (asciiAt(data, off, 4) !== 'NAME') return 0;
    off += 4;
    const nameCount = u32(off);
    off += 4;
    for (let i = 0; i < nameCount; i++) off = skipCString(off);
    off = align4(off); // each section end is 4-aligned in both formats
    if (asciiAt(data, off, 4) !== 'TYPE') return 0;
    off += 4;
    const typeCount = u32(off);
    off += 4;
    for (let i = 0; i < typeCount; i++) off = skipCString(off);
    off = align4(off);
    if (asciiAt(data, off, 4) !== 'TLEN') return 0;
    off += 4;
    off = align4(off + 2 * typeCount);
    if (asciiAt(data, off, 4) !== 'STRC') return 0;
    off += 4;
    return u16(off);
  } catch {
    return 0;
  }
}

// Best-effort ID-name extraction. NEVER throws: a missing or damaged SDNA
// just yields empty lists and sdnaFound=false.
// An ID struct starts with pointers (next/prev/newid/lib, plus *asset_data
// in Blender 5.0+), followed by name[] - a NUL-terminated string such as
// "OBCube" or "MECube". The name therefore starts at data offset
// 4 * pointerSize (format 0, name[66]) or 5 * pointerSize (format 1,
// name[258]); when no header is given, both offsets are tried and the
// first one yielding a name with the block-code prefix wins. Only the NAME
// is extracted. Mesh vertices, skin weights and animation curves are NOT
// read - there is no reliable way to decode them from raw bytes without
// the full SDNA struct layout of that exact Blender version.
// `header` (from parseBlendHeader) is optional; without it the SDNA walk
// tries both string layouts (padded format 0, packed format 1).
export function parseBlendSDNA(buf, blocks, header = null) {
  const result = {
    objectNames: [],
    meshNames: [],
    armatureNames: [],
    actionNames: [],
    sdnaFound: false,
    structCount: 0,
  };
  try {
    if (!buf || !Array.isArray(blocks)) return result;
    // Name offset: format 1 has a 5th ID pointer (*asset_data) before the
    // name; format 0 has 4. Without a header, try 5 first, then 4.
    const ptrCounts = header
      ? [header.formatVersion === 1 ? 5 : 4]
      : [5, 4];
    for (const block of blocks) {
      if (!block || typeof block.offset !== 'number' || typeof block.size !== 'number') continue;
      if (block.code === 'DNA1') {
        result.sdnaFound = true;
        const data = buf.subarray(block.offset, block.offset + block.size);
        // Endianness for the DNA1 walk: recover it from the block layout -
        // the header size is 16 + pointerSize, and the file header is
        // little-endian iff the 9th byte was 'v'. We do not have the header
        // here, so try little-endian first (the overwhelmingly common case)
        // and fall back to big-endian when it yields no structs. Each
        // endianness is tried with both SDNA string layouts (format 0
        // padded, format 1 packed) - the first walk that yields structs
        // wins.
        let n = 0;
        for (const littleEndian of [true, false]) {
          for (const padded of [true, false]) {
            n = parseDNA1StructCount(data, littleEndian, padded);
            if (n > 0) break;
          }
          if (n > 0) break;
        }
        result.structCount = n;
        continue;
      }
      const key = NAMED_BLOCKS[block.code];
      if (!key) continue;
      const pointerSize = block.pointerSize || 8;
      let name = '';
      for (const ptrCount of ptrCounts) {
        const nameOffset = block.offset + ptrCount * pointerSize;
        const nameEnd = Math.min(nameOffset + 258, block.offset + block.size, buf.length);
        if (nameOffset >= nameEnd) continue;
        let candidate = '';
        for (let i = nameOffset; i < nameEnd; i++) {
          const byte = buf[i];
          if (byte === 0) break;
          // Keep only printable ASCII; anything else ends the name.
          if (byte < 0x20 || byte > 0x7e) break;
          candidate += String.fromCharCode(byte);
        }
        // An ID name must start with its block-code prefix ("OBCube",
        // "MECube", ...). Anything else is not a valid ID struct.
        if (candidate.length > 2 && candidate.startsWith(block.code)) {
          name = candidate;
          break;
        }
      }
      if (name) result[key].push(name);
    }
  } catch {
    // Best-effort by design: return whatever was collected so far.
  }
  return result;
}

// Full pipeline: gzip? -> decompress -> header -> blocks -> SDNA names.
// Never claims a non-blend file is a blend: a bad header returns
// { ok:false, code:'NOT_BLEND' | 'TOO_SHORT' | ..., error }.
// On success returns a report whose `readable` list contains ONLY what was
// actually read, and whose `unreadable` list is always BLEND_LIMITS.
export async function analyzeBlend(buf) {
  const fileSize = buf ? buf.length : 0;
  const report = {
    fileSize,
    compressed: false,
    header: null,
    totalBlocks: 0,
    counts: {},
    names: null,
    readable: [],
    unreadable: [...BLEND_LIMITS],
    warnings: [],
  };
  if (!buf || buf.length === 0) {
    return { ...report, ok: false, code: 'TOO_SHORT', error: 'Empty buffer: not a .blend file' };
  }
  let raw = buf;
  if (isZstdBlend(buf)) {
    return {
      ...report,
      ok: false,
      code: 'ZSTD_COMPRESSED',
      error: 'File is compressed with Zstandard (Blender 5.0+ default when "Compress" is on): the browser has no zstd decoder, so the file cannot be inspected here. Open it in Blender and save it with compression off, or export GLB/FBX from Blender instead.',
    };
  }
  if (isGzipBlend(buf)) {
    report.compressed = true;
    try {
      raw = await decompressBlendGzip(buf);
    } catch (err) {
      return { ...report, ok: false, code: 'GZIP_ERROR', error: err.message };
    }
    report.warnings.push('File was gzip-compressed; header and blocks were read from the decompressed data');
  }
  const header = parseBlendHeader(raw);
  if (!header.ok) {
    return { ...report, ok: false, code: header.code, error: header.error };
  }
  report.header = header;
  report.readable.push('header');
  let parsed;
  try {
    parsed = parseBlendBlocks(raw, header);
  } catch (err) {
    return { ...report, ok: false, code: 'BLOCK_ERROR', error: err.message };
  }
  report.totalBlocks = parsed.totalBlocks;
  report.counts = parsed.counts;
  if (parsed.totalBlocks > 0) report.readable.push('block-list');
  if (parsed.truncated) {
    report.warnings.push('File is truncated: block list stops mid-file, counts and names may be incomplete');
  }
  if (!parsed.counts.ENDB) {
    report.warnings.push('No ENDB block found: file may be truncated or incomplete');
  }
  const names = parseBlendSDNA(raw, parsed.blocks, header);
  report.names = names;
  const totalNames = names.objectNames.length + names.meshNames.length
    + names.armatureNames.length + names.actionNames.length;
  if (totalNames > 0) report.readable.push('id-names');
  if (!names.sdnaFound) {
    report.warnings.push('No DNA1 (SDNA) block found: struct layout is unavailable and ID names may be incomplete');
  }
  if (parsed.totalBlocks > 0 && totalNames === 0) {
    report.warnings.push('No ID names extracted from OB/ME/AR/AC blocks');
  }
  if (Number(header.version) < 280) {
    report.warnings.push(`Old Blender version ${header.versionLabel}: block layout may differ from current files`);
  }
  return { ...report, ok: true };
}
