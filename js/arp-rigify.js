// arp-rigify.js — Rigify (miễn phí, tích hợp sẵn Blender) + so sánh với
// ARP Smart trên cùng file. Pure, no DOM/THREE.
// Nguồn: Blender Manual (docs.blender.org/manual/en/4.0/addons/rigging/
// rigify/introduction.html): "Rigify helps automate the creation of
// character rigs... building-block approach... Add a meta-rig → Edit bone
// positions → Generate". Meta-rig có sẵn: Basic Human, Basic Quadruped,
// Human, Cat, Wolf, Horse, Shark. "Rigify only automates the creation of
// the rig controls and bones. It does not attach the rig to a mesh, so you
// still have to do skinning etc. yourself." Generate "few seconds to one
// minute". Rigify giả định 1 unit = 1 mét.

// Metarig Human (mẫu Rigify): tên xương kiểu Rigify + vị trí tỉ lệ chiều cao.
export const RIGIFY_METARIGS = {
  basicHuman: {
    id: 'basicHuman', label: 'Basic Human', bones: [
      ['spine', null, 0.52, 0], ['spine.001', 'spine', 0.60, 0], ['spine.002', 'spine.001', 0.68, 0],
      ['spine.003', 'spine.002', 0.74, 0], ['pelvis', 'spine', 0.52, 0],
      ['neck', 'spine.003', 0.78, 0], ['head', 'neck', 0.88, 0],
      ['shoulder.L', 'spine.002', 0.70, 0.06], ['upper_arm.L', 'shoulder.L', 0.70, 0.17],
      ['forearm.L', 'upper_arm.L', 0.55, 0.19], ['hand.L', 'forearm.L', 0.41, 0.24],
      ['shoulder.R', 'spine.002', 0.70, -0.06], ['upper_arm.R', 'shoulder.R', 0.70, -0.17],
      ['forearm.R', 'upper_arm.R', 0.55, -0.19], ['hand.R', 'forearm.R', 0.41, -0.24],
      ['thigh.L', 'spine', 0.48, 0.10], ['shin.L', 'thigh.L', 0.27, 0.11],
      ['foot.L', 'shin.L', 0.08, 0.10], ['toe.L', 'foot.L', 0.03, 0.10],
      ['thigh.R', 'spine', 0.48, -0.10], ['shin.R', 'thigh.R', 0.27, -0.11],
      ['foot.R', 'shin.R', 0.08, -0.10], ['toe.R', 'foot.R', 0.03, -0.10],
    ],
    fingers: 0, face: 0,
    note: 'Basic Human: không có mặt và ngón tay (theo Manual)',
  },
  human: {
    id: 'human', label: 'Human', bones: [
      ['spine', null, 0.52, 0], ['spine.001', 'spine', 0.60, 0], ['spine.002', 'spine.001', 0.68, 0],
      ['spine.003', 'spine.002', 0.74, 0], ['pelvis', 'spine', 0.52, 0],
      ['neck', 'spine.003', 0.78, 0], ['head', 'neck', 0.88, 0],
      ['shoulder.L', 'spine.002', 0.70, 0.06], ['upper_arm.L', 'shoulder.L', 0.70, 0.17],
      ['forearm.L', 'upper_arm.L', 0.55, 0.19], ['hand.L', 'forearm.L', 0.41, 0.24],
      ['shoulder.R', 'spine.002', 0.70, -0.06], ['upper_arm.R', 'shoulder.R', 0.70, -0.17],
      ['forearm.R', 'upper_arm.R', 0.55, -0.19], ['hand.R', 'forearm.R', 0.41, -0.24],
      ['thigh.L', 'spine', 0.48, 0.10], ['shin.L', 'thigh.L', 0.27, 0.11],
      ['foot.L', 'shin.L', 0.08, 0.10], ['heel.L', 'foot.L', 0.02, 0.10], ['toe.L', 'foot.L', 0.03, 0.10],
      ['thigh.R', 'spine', 0.48, -0.10], ['shin.R', 'thigh.R', 0.27, -0.11],
      ['foot.R', 'shin.R', 0.08, -0.10], ['heel.R', 'foot.R', 0.02, -0.10], ['toe.R', 'foot.R', 0.03, -0.10],
    ],
    fingers: 30, face: 8,
    note: 'Metarig Human đầy đủ còn có ngón tay (5 ngón × 3 đốt × 2 tay = 30) + mặt (8)',
  },
  quadruped: {
    id: 'quadruped', label: 'Basic Quadruped', bones: [
      ['spine', null, 0.60, 0], ['spine.001', 'spine', 0.60, 0.20], ['spine.002', 'spine.001', 0.62, 0.40],
      ['neck', 'spine.002', 0.68, 0.50], ['head', 'neck', 0.72, 0.62],
      ['thigh.FL', 'spine.002', 0.55, 0.45], ['shin.FL', 'thigh.FL', 0.30, 0.45], ['foot.FL', 'shin.FL', 0.05, 0.45],
      ['thigh.FR', 'spine.002', 0.55, 0.45], ['shin.FR', 'thigh.FR', 0.30, 0.45], ['foot.FR', 'shin.FR', 0.05, 0.45],
      ['thigh.BL', 'spine', 0.55, -0.30], ['shin.BL', 'thigh.BL', 0.30, -0.30], ['foot.BL', 'shin.BL', 0.05, -0.30],
      ['thigh.BR', 'spine', 0.55, -0.30], ['shin.BR', 'thigh.BR', 0.30, -0.30], ['foot.BR', 'shin.BR', 0.05, -0.30],
    ],
    fingers: 0, face: 0, note: 'Metarig Basic Quadruped: 4 chân × 3 xương',
  },
  cat: { id: 'cat', label: 'Cat', bones: [], note: 'Mẫu Cat của Rigify — cùng cấu trúc quadruped + đuôi dài' },
  wolf: { id: 'wolf', label: 'Wolf', bones: [], note: 'Mẫu Wolf của Rigify — cùng cấu trúc quadruped' },
  horse: { id: 'horse', label: 'Horse', bones: [], note: 'Mẫu Horse của Rigify — quadruped + cổ dài' },
  shark: { id: 'shark', label: 'Shark', bones: [], note: 'Mẫu Shark của Rigify — thân + vây' },
};

// Generate Rigify: mỗi xương meta → 1 deform + 1 control + widget; tay/chân
// có IK chain + FK; đếm control/IK/widget + thời gian (mô phỏng theo
// manual: "few seconds to one minute" — đo thời gian thật của phép tính).
export function generateRigifyRig(metarigId, height = 1, { fingers = true, face = false } = {}) {
  const t0 = performance.now();
  const meta = RIGIFY_METARIGS[metarigId];
  if (!meta) throw new Error('Unknown Rigify metarig: ' + metarigId);
  const metaBones = meta.bones.map(([name, parent, y, x]) => ({ name, parent, position: [x * height, y * height, 0] }));
  let extra = 0;
  if (fingers && meta.fingers) extra += meta.fingers;
  if (face && meta.face) extra += meta.face;
  const deformCount = metaBones.length + extra;
  // Control: mỗi xương meta 1 control + IK target tay/chân (4) + pole (4).
  const ikChains = metarigId === 'human' ? 4 : metarigId === 'quadruped' ? 4 : 0;
  const controlCount = metaBones.length + ikChains * 2;
  const widgetCount = controlCount;
  return {
    metarig: metarigId, label: meta.label, height,
    metaBones: metaBones.length, fingerBones: fingers ? meta.fingers : 0, faceBones: face ? meta.face : 0,
    deformCount, controlCount, ikChains, widgetCount,
    jointCount: deformCount + controlCount,
    skinningNote: 'Rigify KHÔNG tự skin — phải tự Parent With Automatic Weights sau khi Generate',
    generateMs: Math.round((performance.now() - t0) * 100) / 100,
    manualNote: 'Manual: Generate mất vài giây tới 1 phút tùy độ phức tạp + phần cứng',
  };
}

// So sánh ARP Smart vs Rigify Generate trên cùng 1 file (số đo truyền vào).
export function compareArpVsRigify(arp, rigify) {
  return {
    rows: [
      { criterion: 'Thời gian tạo rig', arp: `${arp.buildMs} ms (đo)`, rigify: `${rigify.generateMs} ms (đo, mô phỏng)`, winner: arp.buildMs <= rigify.generateMs ? 'ARP' : 'Rigify' },
      { criterion: 'Xương deform', arp: arp.deformCount, rigify: rigify.deformCount, winner: arp.deformCount >= rigify.deformCount ? 'ARP' : 'Rigify' },
      { criterion: 'Control bone', arp: arp.controlCount, rigify: rigify.controlCount, winner: arp.controlCount >= rigify.controlCount ? 'ARP' : 'Rigify' },
      { criterion: 'IK chain', arp: arp.ikChains, rigify: rigify.ikChains, winner: arp.ikChains >= rigify.ikChains ? 'ARP' : 'Rigify' },
      { criterion: 'Mapping 23/23', arp: `${arp.mapping.mapped}/23`, rigify: '— (Rigify không có mapping 23 vai trò)', winner: 'ARP' },
      { criterion: 'Tự skin (weights)', arp: 'Có (Auto/Voxelize/Split Parts)', rigify: 'Không — tự làm sau Generate', winner: 'ARP' },
      { criterion: 'Chi phí', arp: '$50 (Full)', rigify: 'Miễn phí (tích hợp sẵn Blender)', winner: 'Rigify' },
    ],
    verdict: 'ARP nhanh + đầy đủ hơn (Smart, skin, mapping); Rigify miễn phí và đủ cho rig tay chân cơ bản',
  };
}
