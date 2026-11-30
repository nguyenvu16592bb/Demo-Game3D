// meshy-limits.js — Meshy.ai hard limits + pre-rig file checks (pure, no DOM/THREE).
// Numbers come from the user's Meshy analysis (section 2.2): max 380,000
// triangles (quad counts as 2), GLB mandatory for the rigging API, max
// 400 MB from URL / 100 MB as data URI, files over 100 MB also capped at
// 10,000,000 faces and no Draco. Facing must be +Z (glTF forward).
// The clone enforces the same gates locally BEFORE rigging, and fixes what
// it can (facing rotation, origin/ground) instead of failing silently.

export const MESH_LIMITS = {
  MAX_TRIS: 380000,
  REMESH_TARGET: 300000, // safe target before rigging
  REMESH_TARGET_QUAD: 150000, // quad-topology target
  MAX_GLB_MB_URL: 400,
  MAX_GLB_MB_DATA_URI: 100,
  MAX_FACES_BIG_FILE: 10000000,
  SUPPORTED_UPLOAD: ['.glb', '.gltf', '.fbx', '.obj', '.usdz'],
  RIG_API_FORMAT: '.glb',
  MAX_GROUND_OFFSET_M: 0.01, // feet must sit on Y=0 within this
  MAX_CENTER_OFFSET_M: 0.02, // character must be centred on the origin
};

// ---------- triangle limit ----------
// Returns {ok, tris, limit, action, remeshTarget, message}.
// action: 'ok' | 'remesh' (over the safe target but under the hard cap —
// rigging is allowed, with a remesh recommendation) | 'block' (over the
// hard cap — Meshy API returns 400, the clone refuses to rig).
export function checkTriLimit(tris) {
  const t = Math.round(tris || 0);
  if (t > MESH_LIMITS.MAX_TRIS) {
    return {
      ok: false, tris: t, limit: MESH_LIMITS.MAX_TRIS, action: 'block',
      remeshTarget: MESH_LIMITS.REMESH_TARGET,
      message: `Vượt giới hạn cứng Meshy: ${t.toLocaleString('vi-VN')} tris > ${MESH_LIMITS.MAX_TRIS.toLocaleString('vi-VN')} (API trả lỗi 400). Chạy Remesh về ≤ ${MESH_LIMITS.REMESH_TARGET.toLocaleString('vi-VN')} tris (≤ ${MESH_LIMITS.REMESH_TARGET_QUAD.toLocaleString('vi-VN')} nếu topology quad) rồi rig lại.`,
    };
  }
  if (t > MESH_LIMITS.REMESH_TARGET) {
    return {
      ok: true, tris: t, limit: MESH_LIMITS.MAX_TRIS, action: 'remesh',
      remeshTarget: MESH_LIMITS.REMESH_TARGET,
      message: `${t.toLocaleString('vi-VN')} tris — dưới giới hạn cứng nhưng trên ngưỡng an toàn ${MESH_LIMITS.REMESH_TARGET.toLocaleString('vi-VN')}. Rig được, nhưng nên Remesh về ≤ ${MESH_LIMITS.REMESH_TARGET.toLocaleString('vi-VN')} để rig ổn định hơn.`,
    };
  }
  return {
    ok: true, tris: t, limit: MESH_LIMITS.MAX_TRIS, action: 'ok',
    remeshTarget: null,
    message: `${t.toLocaleString('vi-VN')} tris — trong giới hạn Meshy.`,
  };
}

// ---------- upload validation ----------
// file: {name, sizeBytes, tris}. Returns {checks: [{id, label, status, detail}], ok, fatal}.
// status: 'pass' | 'warn' | 'fail'. fail = cannot rig (format or hard cap).
export function validateUpload(file) {
  const checks = [];
  const name = (file && file.name) || '';
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : '';
  const supported = MESH_LIMITS.SUPPORTED_UPLOAD.includes(ext);
  checks.push({
    id: 'format', label: 'Định dạng file',
    status: supported ? 'pass' : 'fail',
    detail: supported
      ? `${ext.toUpperCase()} — Meshy nhận ${MESH_LIMITS.SUPPORTED_UPLOAD.join(' · ')}`
      : `${ext || '(không có đuôi)'} — Meshy chỉ nhận ${MESH_LIMITS.SUPPORTED_UPLOAD.join(' · ')}`,
  });
  const sizeMB = (file.sizeBytes || 0) / (1024 * 1024);
  checks.push({
    id: 'size', label: 'Kích thước file',
    status: sizeMB <= MESH_LIMITS.MAX_GLB_MB_DATA_URI ? 'pass'
      : sizeMB <= MESH_LIMITS.MAX_GLB_MB_URL ? 'warn' : 'fail',
    detail: sizeMB <= MESH_LIMITS.MAX_GLB_MB_DATA_URI
      ? `${sizeMB.toFixed(1)} MB — trong giới hạn data URI ${MESH_LIMITS.MAX_GLB_MB_DATA_URI} MB`
      : sizeMB <= MESH_LIMITS.MAX_GLB_MB_URL
        ? `${sizeMB.toFixed(1)} MB — vượt ${MESH_LIMITS.MAX_GLB_MB_DATA_URI} MB (data URI): chỉ dùng được qua URL, và file > 100 MB còn bị giới hạn ${MESH_LIMITS.MAX_FACES_BIG_FILE.toLocaleString('vi-VN')} face + không dùng Draco`
        : `${sizeMB.toFixed(1)} MB — vượt giới hạn tối đa ${MESH_LIMITS.MAX_GLB_MB_URL} MB`,
  });
  const tri = checkTriLimit(file.tris || 0);
  checks.push({
    id: 'tris', label: 'Số triangle',
    status: tri.action === 'block' ? 'fail' : tri.action === 'remesh' ? 'warn' : 'pass',
    detail: tri.message,
  });
  if (ext === '.glb' || ext === '.gltf') {
    checks.push({
      id: 'rig-format', label: 'Định dạng rigging API',
      status: 'pass',
      detail: 'GLB — đúng định dạng bắt buộc của Rigging API Meshy.',
    });
  } else if (supported) {
    checks.push({
      id: 'rig-format', label: 'Định dạng rigging API',
      status: 'warn',
      detail: 'Rigging API Meshy bắt buộc GLB — file này cần convert sang GLB trước khi gọi API (trong trình duyệt, convert qua trang 3D Converter của clone).',
    });
  }
  const fatal = checks.some((c) => c.status === 'fail');
  return { checks, ok: !fatal, fatal };
}

// ---------- facing detection (+Z = glTF forward) ----------
// Feet-zone verts (y < minY + 12% H): toes stick out forward, so the
// horizontal direction with the largest extent from the centre is where
// the character faces. Returns {axis, rotateYDeg, confidence, extents,
// needsFix, detail}. rotateYDeg is the Y rotation that brings the facing
// axis onto +Z (applied to the group, in degrees).
export function detectFacing(positions, bbox) {
  if (!positions || !positions.length || !bbox) {
    return { axis: 'unknown', rotateYDeg: 0, confidence: 0, extents: null, needsFix: false, detail: 'Không có hình học để đo hướng mặt.' };
  }
  const H = bbox.max[1] - bbox.min[1] || 1;
  const yFeet = bbox.min[1] + 0.12 * H;
  const cx = (bbox.min[0] + bbox.max[0]) / 2;
  const cz = (bbox.min[2] + bbox.max[2]) / 2;
  const ext = { '+x': 0, '-x': 0, '+z': 0, '-z': 0 };
  let n = 0;
  for (const p of positions) {
    if (p[1] > yFeet) continue;
    n++;
    ext['+x'] = Math.max(ext['+x'], p[0] - cx);
    ext['-x'] = Math.max(ext['-x'], cx - p[0]);
    ext['+z'] = Math.max(ext['+z'], p[2] - cz);
    ext['-z'] = Math.max(ext['-z'], cz - p[2]);
  }
  if (n < 4) {
    return { axis: 'unknown', rotateYDeg: 0, confidence: 0, extents: ext, needsFix: false, detail: `Chỉ ${n} đỉnh ở vùng bàn chân — không đủ để đo hướng mặt.` };
  }
  const sorted = Object.entries(ext).sort((a, b) => b[1] - a[1]);
  // Facing is decided by FRONT/BACK ASYMMETRY per axis, not by the raw
  // max extent: a wide robe is symmetric sideways (ex+ ≈ ex-) but the
  // toes stick out forward (ez+ >> ez-). The axis with the largest
  // |ext+ - ext-| is the facing axis; the side with the larger extent
  // is the facing direction.
  const asym = {
    x: Math.abs(ext['+x'] - ext['-x']),
    z: Math.abs(ext['+z'] - ext['-z']),
  };
  const axisKey = asym.z >= asym.x ? 'z' : 'x';
  const dir = axisKey === 'z'
    ? (ext['+z'] >= ext['-z'] ? '+z' : '-z')
    : (ext['+x'] >= ext['-x'] ? '+x' : '-x');
  const maxExt = Math.max(ext['+x'], ext['-x'], ext['+z'], ext['-z']);
  const confidence = maxExt > 0 ? asym[axisKey] / maxExt : 0;
  const ROTATE = { '+z': 0, '+x': -90, '-z': 180, '-x': 90 };
  const needsFix = dir !== '+z';
  return {
    axis: dir, rotateYDeg: ROTATE[dir] || 0, confidence, extents: ext, needsFix,
    detail: confidence < 0.1
      ? `Hướng mặt không rõ (độ lệch trước/sau lớn nhất chỉ ${(confidence * 100).toFixed(0)}% — bàn chân đối xứng hoặc không có mũi chân rõ). Giữ nguyên hướng, kiểm tra bằng mắt.`
      : needsFix
        ? `Nhân vật đang quay mặt về ${dir} (không phải +Z — pose estimation của Meshy sẽ thất bại). Xoay ${ROTATE[dir]}° quanh trục Y để về +Z.`
        : 'Nhân vật quay mặt về +Z — đúng hướng forward chuẩn glTF.',
  };
}

// ---------- origin + ground ----------
// bbox in rig space (feet should be at y=0, centred x/z). Returns
// {feetY, centerX, centerZ, feetOnGround, centered, needsFix, fix, detail}.
export function checkGroundAndOrigin(bbox) {
  if (!bbox) return { feetY: null, centerX: null, centerZ: null, feetOnGround: false, centered: false, needsFix: false, fix: null, detail: 'Không có bbox.' };
  const H = bbox.max[1] - bbox.min[1] || 1;
  const feetY = bbox.min[1];
  const centerX = (bbox.min[0] + bbox.max[0]) / 2;
  const centerZ = (bbox.min[2] + bbox.max[2]) / 2;
  const feetOnGround = Math.abs(feetY) <= Math.max(MESH_LIMITS.MAX_GROUND_OFFSET_M, 0.01 * H);
  const centered = Math.abs(centerX) <= MESH_LIMITS.MAX_CENTER_OFFSET_M && Math.abs(centerZ) <= MESH_LIMITS.MAX_CENTER_OFFSET_M;
  const needsFix = !feetOnGround || !centered;
  return {
    feetY, centerX, centerZ, feetOnGround, centered, needsFix,
    fix: needsFix ? { dx: -centerX, dy: -feetY, dz: -centerZ } : null,
    detail: needsFix
      ? `Cần căn lại: ${!feetOnGround ? `bàn chân ở Y=${feetY.toFixed(3)}m (phải là Y=0)` : ''}${!feetOnGround && !centered ? '; ' : ''}${!centered ? `tâm lệch (x=${centerX.toFixed(3)}, z=${centerZ.toFixed(3)})` : ''}.`
      : 'Nhân vật căn giữa origin, bàn chân đặt trên mặt đất Y=0.',
  };
}

// ---------- texture readiness (Step 2) ----------
// Inputs are measured by the page: uvCoverage (0..1 fraction of UV space
// covered by triangles), uvOverlap (0..1 estimated overlapping fraction),
// textureCount, maxRes (px), hasUV. Returns {checks, ready, score}.
export function checkTextureReadiness(m) {
  const checks = [];
  checks.push({
    id: 'uv', label: 'Có UV',
    status: m.hasUV ? 'pass' : 'fail',
    detail: m.hasUV ? 'Mesh có thuộc tính UV.' : 'Mesh không có UV — Texture trước khi rig sẽ không có gì để map; cần tạo UV (trang Texture Optimizer) trước.',
  });
  if (m.hasUV) {
    checks.push({
      id: 'uv-coverage', label: 'UV coverage',
      status: m.uvCoverage >= 0.5 ? 'pass' : m.uvCoverage >= 0.3 ? 'warn' : 'fail',
      detail: `UV phủ ${(m.uvCoverage * 100).toFixed(0)}% không gian UV${m.uvCoverage < 0.5 ? ' — thấp, texture sẽ bị lãng phí / mờ.' : ' — tốt.'}`,
    });
    checks.push({
      id: 'uv-overlap', label: 'UV overlap (ước lượng)',
      status: m.uvOverlap <= 0.05 ? 'pass' : m.uvOverlap <= 0.15 ? 'warn' : 'fail',
      // M4: the number is area-based (1 - covered/summed UV area, 256x256
      // grid), NOT the old vertex-density count that always said 100%.
      // Mirrored symmetric parts sharing UV space on purpose also count
      // as overlap here — that is by design, not necessarily an error.
      detail: `Chồng lấn UV ước lượng ${(m.uvOverlap * 100).toFixed(0)}% (đo bằng diện tích: 1 − diện tích phủ/diện tích UV cộng dồn, lưới 256×256)${m.uvOverlap > 0.05 ? ' — vùng chồng chia sẻ cùng pixel texture, dễ lem màu khi bake. Lưu ý: tay/chân đối xứng dùng chung vùng UV (mirroring) là chủ đích thường gặp — chỉ tách UV khi 2 vùng khác chất liệu bị chồng.' : ' — tốt.'}`,
    });
  }
  checks.push({
    id: 'textures', label: 'Số texture',
    status: (m.textureCount || 0) >= 1 ? 'pass' : 'warn',
    detail: (m.textureCount || 0) >= 1
      ? `${m.textureCount} texture, lớn nhất ${m.maxRes || '?'}px.`
      : 'Không có texture nào — nhân vật sẽ chỉ có màu vật liệu; nên texture trước khi rig để bản export "trông hoàn chỉnh".',
  });
  if ((m.maxRes || 0) > 4096) {
    checks.push({
      id: 'tex-res', label: 'Độ phân giải texture',
      status: 'warn',
      detail: `Texture lớn nhất ${m.maxRes}px — quá 4096px sẽ làm file export nặng; nên thu về ≤ 2048px cho game.`,
    });
  }
  const fails = checks.filter((c) => c.status === 'fail').length;
  const warns = checks.filter((c) => c.status === 'warn').length;
  const score = Math.max(0, 100 - fails * 50 - warns * 15);
  return { checks, ready: fails === 0, score };
}

// ---------- red zones (what Meshy AI cannot do) ----------
// Evidence-based flags from measured mesh facts. Each entry:
// {id, label, level: 'red'|'warn', evidence, advice}.
export function redZoneReport(facts) {
  const out = [];
  // Fingers: hand-zone verts are sparse relative to the hand size.
  if (facts.handVerts != null && facts.handVerts < 40) {
    out.push({
      id: 'fingers', label: 'Ngón tay còn thô', level: 'red',
      evidence: `Chỉ ${facts.handVerts} đỉnh ở vùng bàn tay — AI đặt được bone tay nhưng điều khiển từng ngón còn thô.`,
      advice: 'Close-up bàn tay cần keyframe thủ công từng ngón trong Blender; đừng trông chờ vào weight tự động.',
    });
  }
  // Cloth / skirt: lower body flares far wider than the hips.
  if (facts.flareRatio != null && facts.flareRatio > 1.6) {
    out.push({
      id: 'cloth', label: 'Váy / áo choàng / tóc dài', level: 'red',
      evidence: `Phần dưới thân rộng gấp ${facts.flareRatio.toFixed(2)}x hông — weight được tính cho "da thịt", váy sẽ biến dạng như cao su dưới skeleton biped thuần.`,
      advice: 'Tách váy/cape thành object riêng, parent vào bone gần nhất, hoặc simulate vải trong DCC.',
    });
  }
  // Accessories: more than one mesh object besides the body.
  if (facts.extraMeshes != null && facts.extraMeshes > 0) {
    out.push({
      id: 'accessories', label: 'Phụ kiện gắn liền mesh', level: 'warn',
      evidence: `${facts.extraMeshes} mesh phụ ngoài thân chính (vũ khí/túi/cape) — sẽ nhận weight của da thịt và di chuyển như da thịt.`,
      advice: 'Tách phụ kiện thành object riêng, parent vào bone gần nhất.',
    });
  }
  // Facial: no morph targets / blendshapes.
  if (facts.morphCount === 0) {
    out.push({
      id: 'facial', label: 'Không có facial rig / blendshape', level: 'red',
      evidence: 'Mesh không có morph target nào — Meshy không tạo facial rig.',
      advice: 'Biểu cảm khuôn mặt làm thủ công trong Blender/Maya (Character Creator / MetaHuman nếu cần).',
    });
  }
  // Extreme poses: Test Rig pose score below 14/14.
  if (facts.testRigPoses != null && facts.testRigPoses < 14) {
    out.push({
      id: 'extreme', label: 'Pose cực đoan có thể collapse', level: 'warn',
      evidence: `Test Rig chỉ đạt ${facts.testRigPoses}/14 tư thế — vai/hông/cổ tay ở pose cực đoan có thể bị collapse hoặc stretch.`,
      advice: 'Test 5 tư thế cực đoan ở Bước 4 rồi sửa weight ở vùng lỗi trước khi export.',
    });
  }
  return out;
}
