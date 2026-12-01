// test-round5-schema.js — Schema CHUNG cho JSON kết quả 4 harness vòng 5
// (test-round5a/b/c/d.js). Tạo ở vòng làm-nốt P4 (A4-3): trước đây 5A/5C
// ghi `pass`/`fail` top-level còn 5B/5D chỉ lồng số đo trong `results`
// (không có pass/fail) — nay cả 4 ghi cùng 1 hình dạng.
//
// Hình dạng chuẩn (round5/v1):
// {
//   "generatedAt": "<ISO 8601 UTC, lúc chạy harness>",
//   "schema": "round5/v1",
//   "note": "<ghi chú vòng: tool nào, file thật nào, giới hạn nào — không đổi khi chạy lại>",
//   "pass": <số check PASS, số nguyên >= 0>,
//   "fail": <số check FAIL, số nguyên >= 0>,
//   "results": { "<key>": { ...số đo thật trên file nv2... } },
//   ...extra — trường phụ RIÊNG từng vòng, đặt SAU results (vd. 5B: "tools")
// }
// Quy ước:
// - `results` LUÔN là object (kể cả khi harness không đo file thật thì {}),
//   KHÔNG dùng tên riêng như `nv2` nữa — key bên trong tự mô tả file.
// - `pass`/`fail` là tổng số check của harness đó; harness exit(1) khi fail > 0.
// - Không đổi hình dạng này nếu không đổi ROUND5_SCHEMA_VERSION + cập nhật
//   cả 4 harness cùng lúc. File này CHỈ là test (không chạm code chạy).
// - Ghi file qua writeRound5Report() để cả 4 harness dùng chung 1 đường
//   ghi + tự kiểm hình dạng trước khi ghi (fail nhanh thay vì ghi JSON lệch).
import fs from 'node:fs';

export const ROUND5_SCHEMA_VERSION = 'round5/v1';

// Mô tả hình dạng chuẩn (để đọc + để validateRound5Report đối chiếu).
export const ROUND5_SCHEMA = {
  version: ROUND5_SCHEMA_VERSION,
  requiredTopLevel: ['generatedAt', 'schema', 'note', 'pass', 'fail', 'results'],
  fieldTypes: {
    generatedAt: 'string (ISO 8601)',
    schema: 'string, phải bằng ROUND5_SCHEMA_VERSION',
    note: 'string',
    pass: 'integer >= 0',
    fail: 'integer >= 0',
    results: 'object (không phải array, không null)',
  },
};

// Kiểm tra 1 report có đúng schema chung không. Trả về
// { ok: bool, errors: [string] } — không throw, để harness/tool ngoài
// tự quyết định (writeRound5Report thì throw khi !ok).
export function validateRound5Report(report) {
  const errors = [];
  if (!report || typeof report !== 'object' || Array.isArray(report)) {
    return { ok: false, errors: ['report phải là object'] };
  }
  for (const key of ROUND5_SCHEMA.requiredTopLevel) {
    if (!(key in report)) errors.push(`thiếu trường top-level: ${key}`);
  }
  if (typeof report.generatedAt !== 'string' || Number.isNaN(Date.parse(report.generatedAt || ''))) {
    errors.push('generatedAt phải là chuỗi ISO 8601 hợp lệ');
  }
  if (report.schema !== ROUND5_SCHEMA_VERSION) {
    errors.push(`schema phải là "${ROUND5_SCHEMA_VERSION}", nhận được: ${JSON.stringify(report.schema)}`);
  }
  if (typeof report.note !== 'string' || !report.note.length) errors.push('note phải là chuỗi khác rỗng');
  for (const key of ['pass', 'fail']) {
    if (!Number.isInteger(report[key]) || report[key] < 0) errors.push(`${key} phải là số nguyên >= 0`);
  }
  if (!report.results || typeof report.results !== 'object' || Array.isArray(report.results)) {
    errors.push('results phải là object (không phải array/null)');
  }
  return { ok: errors.length === 0, errors };
}

// Ghi 1 report đúng schema chung ra file JSON (2-space indent).
// opts: { note, pass, fail, results, extra?: {...trường phụ riêng vòng} }.
// Ném lỗi khi report không đúng schema (không ghi file lệch).
// Trả về object report đã ghi.
export function writeRound5Report(outPath, { note, pass, fail, results, extra = {} } = {}) {
  const report = {
    generatedAt: new Date().toISOString(),
    schema: ROUND5_SCHEMA_VERSION,
    note,
    pass,
    fail,
    results,
    ...extra,
  };
  const v = validateRound5Report(report);
  if (!v.ok) throw new Error('JSON kết quả round5 không đúng schema chung: ' + v.errors.join(' | '));
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  return report;
}
