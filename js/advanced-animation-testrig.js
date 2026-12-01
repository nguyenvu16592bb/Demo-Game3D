// advanced-animation-testrig.js — đo Test Rig + Neck Check thật cho
// trang Advanced Animation, tái dùng module có sẵn (không viết lại).
// Pure, no THREE, no DOM — Node-testable. Module trình duyệt
// js/advanced-animation-rigbiendang.js thu thập dữ liệu từ S.object
// rồi gọi 2 hàm này; test Node gọi trực tiếp với cùng input.
import { measureTestRig } from './testrig-measure.js';
import { checkNeckHeadGeometry } from './neck-autofix.js';

// input: plain data của measureTestRig (positions, indices,
// skinJoints/skinWeights hoặc segments, jointPositions, jointNames,
// height, feetMinY, mapping). Trả measurement thô (có poseChecks) để
// js/rigbiendang.js runGates chấm điểm bằng scoreTestRig.
export function runTestRigFromInput(input) {
  if (!input || !input.positions || !input.positions.length) return null;
  if (!input.jointPositions || !Object.keys(input.jointPositions).length) return null;
  return measureTestRig(input);
}

// positions: đỉnh mesh ở HỆ RIG (chân y=0, giữa x/z=0) — đúng hệ mà
// checkNeckHeadGeometry đo. Trả kết quả checkNeckHeadGeometry
// ({usable, neck, head}) hoặc null khi chưa có dữ liệu.
export function runNeckCheckFromPositions(rigPositions, height) {
  if (!Array.isArray(rigPositions) || !rigPositions.length || !height) return null;
  return checkNeckHeadGeometry(rigPositions, height);
}
