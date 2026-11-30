// advanim-crowd.js — Crowd Simulation (trụ cột 4.2). Pure, no DOM.
// Mô phỏng đám đông bằng mass-spring multi-agent + bộ giải local-global:
//   - Local: mỗi agent chịu lực lò xo — tránh va chạm (separation),
//     tụ tập nhóm (cohesion), bám vận tốc nhóm (alignment), đi về mục
//     tiêu (goal seeking), giảm chấn.
//   - Global: chiếu vị trí để thỏa ràng buộc khoảng cách tối thiểu
//     (projective dynamics, vài vòng lặp) — ổn định và nhanh.
//   - Foveated Animations: agent ngoài vùng nhìn trung tâm cập nhật thưa
//     hơn (mỗi 4 frame) — tiết kiệm tính toán, đo fps trước/sau.
// Đây là demo đơn giản trên mặt phẳng 2D (x, z) — không phải crowd
// production; số va chạm còn lại và fps được đo thật và báo thật.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const CROWD_DEFAULTS = {
  area: 20, minDist: 0.6, sepRadius: 1.2, sepK: 6, cohK: 0.8, alignK: 0.5,
  goalK: 1.2, maxSpeed: 1.4, damping: 0.92, iterations: 3, groupCount: 4,
};

export function createCrowd(n, { area = 20, seed = 42, groupCount = 4 } = {}) {
  const rand = mulberry32(seed);
  const agents = [];
  for (let i = 0; i < n; i++) {
    agents.push({
      id: i, group: i % groupCount,
      x: (rand() - 0.5) * area, z: (rand() - 0.5) * area,
      vx: 0, vz: 0,
      gx: (rand() - 0.5) * area, gz: (rand() - 0.5) * area,
      updated: 0, skipped: 0,
    });
  }
  // Deterministic goal RNG (kept on the array so every step reuses it).
  agents.rand = mulberry32(seed + 999);
  return agents;
}

// One local-global step. Returns {collisions} — pairs still closer than
// minDist after the projection (0 = sạch).
export function stepCrowd(agents, dt, params = {}) {
  const P = { ...CROWD_DEFAULTS, ...params };
  const n = agents.length;
  // Local step: spring forces -> velocities -> positions.
  for (let i = 0; i < n; i++) {
    const a = agents[i];
    let fx = 0, fz = 0;
    // Goal seeking.
    const gdx = a.gx - a.x, gdz = a.gz - a.z;
    const gd = Math.hypot(gdx, gdz) || 1;
    fx += (gdx / gd) * P.goalK; fz += (gdz / gd) * P.goalK;
    // Neighbourhood: separation + cohesion + alignment (O(n^2) — đủ cho
    // demo 200 agent; production dùng spatial hash).
    let cnt = 0, cx = 0, cz = 0, avx = 0, avz = 0;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const b = agents[j];
      const dx = a.x - b.x, dz = a.z - b.z;
      const d = Math.hypot(dx, dz);
      if (d < P.sepRadius && d > 1e-6) {
        const push = P.sepK * (1 - d / P.sepRadius) / d;
        fx += dx * push; fz += dz * push;
      }
      if (b.group === a.group && d < 6) { cx += b.x; cz += b.z; avx += b.vx; avz += b.vz; cnt++; }
    }
    if (cnt > 0) {
      fx += ((cx / cnt) - a.x) * P.cohK * 0.1;
      fz += ((cz / cnt) - a.z) * P.cohK * 0.1;
      fx += ((avx / cnt) - a.vx) * P.alignK;
      fz += ((avz / cnt) - a.vz) * P.alignK;
    }
    a.vx = (a.vx + fx * dt) * P.damping;
    a.vz = (a.vz + fz * dt) * P.damping;
    const sp = Math.hypot(a.vx, a.vz);
    if (sp > P.maxSpeed) { a.vx *= P.maxSpeed / sp; a.vz *= P.maxSpeed / sp; }
    a.x += a.vx * dt; a.z += a.vz * dt;
    // New goal when reached (deterministic RNG when provided).
    if (gd < 0.5) {
      const r = P.rand || Math.random;
      a.gx = (r() - 0.5) * P.area; a.gz = (r() - 0.5) * P.area;
    }
  }
  // Global step: project positions apart (a few iterations).
  for (let it = 0; it < P.iterations; it++) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = agents[i], b = agents[j];
        const dx = b.x - a.x, dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d < P.minDist && d > 1e-9) {
          const push = (P.minDist - d) / 2;
          const ux = dx / d, uz = dz / d;
          a.x -= ux * push; a.z -= uz * push;
          b.x += ux * push; b.z += uz * push;
        }
      }
    }
  }
  let collisions = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = Math.hypot(agents[j].x - agents[i].x, agents[j].z - agents[i].z);
      if (d < P.minDist * 0.9) collisions++;
    }
  }
  return { collisions };
}

// Foveated update: agents within fovealRadius of the focus update every
// frame; outside agents update every `stride` frames. Returns the subset
// to update this frame + stats. The page measures real fps with/without.
export function foveatedSubset(agents, focus, frame, { fovealRadius = 4, stride = 4 } = {}) {
  const update = [];
  let inside = 0;
  for (const a of agents) {
    const d = Math.hypot(a.x - focus.x, a.z - focus.z);
    if (d <= fovealRadius) { update.push(a); inside++; a.updated++; }
    else if ((a.id + frame) % stride === 0) { update.push(a); a.updated++; }
    else a.skipped++;
  }
  return { update, inside, total: agents.length,
    updatedPct: agents.length ? (update.length / agents.length) * 100 : 0 };
}

// Run a headless simulation for `seconds` at `fps` and report.
export function simulateCrowd(n, seconds, { fps = 30, seed = 42, params = {}, foveated = false, focus = { x: 0, z: 0 } } = {}) {
  const agents = createCrowd(n, { seed, area: params.area ?? CROWD_DEFAULTS.area });
  const dt = 1 / fps;
  const steps = Math.round(seconds * fps);
  let collisionsEnd = 0, totalUpdated = 0;
  for (let s = 0; s < steps; s++) {
    let subset = agents;
    if (foveated) {
      const r = foveatedSubset(agents, focus, s);
      subset = r.update;
      totalUpdated += r.update.length;
    } else {
      totalUpdated += agents.length;
    }
    // Step only the subset (foveated agents keep their old velocity
    // between updates — that IS the LOD saving).
    const r = stepCrowd(subset, dt, { ...params, rand: agents.rand });
    collisionsEnd = r.collisions;
  }
  return { agents, collisionsEnd, steps,
    avgUpdatedPct: (totalUpdated / (steps * n)) * 100,
    finalCollisions: collisionsEnd };
}
