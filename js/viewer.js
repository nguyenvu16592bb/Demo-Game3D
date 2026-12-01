// viewer.js — Three.js viewport (browser only). Touch-friendly OrbitControls.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildRigOverlayData, OVERLAY_COLORS, jointRadius, boneRadius } from './rig-overlay.js';
// Viewport scroll + auto-fit (2026-11-30): pure zoom-limit / fit-distance
// math — no three import, Node-testable (test/test-viewer-scroll-autofit.js).
import { fitDistanceForSphere, zoomLimitsFor, needsRefit } from './viewer-fit.js';
// Playback loop (boss1-Walk fix, error 3): wall-clock advance +
// time-based sampling — pure, Node-tested (test/test-playback-loop.js).
import { advancePlaybackTime, diagnosePlayback } from './playback.js';
import { sampleTrackAt } from './clip-tracks.js';

export class Viewer {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1a1d24);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000);
    this.camera.position.set(0, 1.2, 2.5);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.target.set(0, 0.6, 0);
    this.grid = new THREE.GridHelper(4, 20, 0x444444, 0x2a2a2a);
    this.scene.add(this.grid);
    this.axes = new THREE.AxesHelper(1);
    this.scene.add(this.axes);
    const hemi = new THREE.HemisphereLight(0xffffff, 0x333333, 1.2);
    this.scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffffff, 1.5);
    dir.position.set(2, 4, 3);
    this.scene.add(dir);
    this.model = null;
    // Auto-fit state (2026-11-30): bounding sphere + fit distance of the
    // current model, set by fitModel(). resize()/tick() use it to keep the
    // model framed; 0 / empty = no model loaded yet.
    this.fitRadius = 0;
    this.fitCenter = new THREE.Vector3(0, 0.6, 0);
    this.fitDistance = 0;
    this.skeletonHelper = null;
    // Generated-rig overlay (js/rig-overlay.js data): one dot per joint +
    // one segment per parent -> child pair. A generated rig has no THREE
    // bones, so SkeletonHelper cannot show it — this is what the
    // "Bộ xương" button shows for generated rigs.
    this.rigOverlay = null;
    this.rigOverlayKey = null;
    this.overlayJoints = null; // joints passed to setRigOverlay (for picking)
    this.highlightedJoint = -1;
    this.markers = new THREE.Group(); // small spheres: Smart markers, cues
    this.markers.name = 'BaMarkers';
    this.scene.add(this.markers);
    this.paths = new THREE.Group(); // lines: motion path, onion-skin chains
    this.paths.name = 'BaPaths';
    this.scene.add(this.paths);
    this.restPose = new Map(); // bone -> {position, quaternion} at load/bind
    this.displayMode = 'material';
    this.clock = new THREE.Clock();
    this.onTick = null; // hook: called every frame for AnimationMixer updates
    this.playing = null; // {clip, boneMap, time, loop, speed}
    // Playback diagnostics (boss1-Walk fix): real frame rate + tick count,
    // read by the page diagnostics line. fps is measured over ~0.5 s
    // windows from performance.now() (never from throttled page timers).
    this.tickCount = 0;
    this.fps = 0;
    this._fpsFrames = 0;
    this._fpsWindowStart = 0;
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.renderer.setAnimationLoop(() => this.tick());
  }
  resize() {
    const w = this.container.clientWidth || 300, h = this.container.clientHeight || 300;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // A resize that shrinks the frame (e.g. 1280 -> 390 px) can push the
    // model out of view; pull the camera back just enough to re-frame it.
    this.ensureFramed();
  }
  setObject(obj) {
    if (this.model) { this.scene.remove(this.model); this.setSkeletonVisible(false); }
    this.clearRigOverlay();
    this.clearMarkers();
    this.clearPaths();
    this.model = obj;
    this.scene.add(obj);
    this.snapshotRestPose();
    this.fitModel();
  }
  // Snapshot the TRUE rest pose (position + rotation) of every bone in the
  // model. BUGFIX 2026-11-30: resetPose() used to zero every bone rotation,
  // which corrupts an imported rig whose rest pose has non-zero rotations
  // (Mixamo: measured 6.81% viewport change after Play then Stop on the
  // user's FBX — the character's pose was mangled). Call again after a
  // rebind, when new bones exist.
  snapshotRestPose() {
    this.restPose.clear();
    if (!this.model) return;
    this.model.updateMatrixWorld(true);
    this.model.traverse((o) => {
      if (!o.isBone) return;
      this.restPose.set(o, { position: o.position.clone(), quaternion: o.quaternion.clone() });
    });
  }
  // Frame the whole model and (re)bound the zoom range — 2026-11-30 fix for
  // the scroll-loses-the-picture bug. The old code put the camera at
  // maxDim x (1.2, 0.6, 1.6) with NO min/maxDistance (OrbitControls
  // defaults: 0 / Infinity), so ~40 wheel notches in put the camera INSIDE
  // the mesh (measured: FBX 1.8 m, dist 3.76 m -> 0.32 m) and ~60 notches
  // out left a ~40 px dot (dist 12.87 m). The old fit also ignored the
  // aspect ratio, so on a narrow canvas (3d-viewer 480x737, aspect 0.65)
  // the 1.8 m model overflowed at import (head + feet cut off).
  // The fix is camera-only: the model's real scale is never touched.
  fitModel() {
    if (!this.model) return;
    const box = new THREE.Box3().setFromObject(this.model);
    // A model with no geometry (e.g. a bare generated rig) has an empty
    // box — fall back to a 0.5 m sphere at the default target so zoom
    // limits still exist instead of leaving them at 0 / Infinity.
    const sphere = box.isEmpty()
      ? new THREE.Sphere(new THREE.Vector3(0, 0.6, 0), 0.5)
      : box.getBoundingSphere(new THREE.Sphere());
    const center = sphere.center;
    const radius = Math.max(sphere.radius, 0.05);
    const fit = fitDistanceForSphere(radius, this.camera.fov, this.camera.aspect);
    const { min, max } = zoomLimitsFor(radius, fit);
    this.fitRadius = radius;
    this.fitCenter.copy(center);
    this.fitDistance = fit;
    this.controls.minDistance = min;
    this.controls.maxDistance = max;
    // near/far follow the model scale: close-ups must not clip the mesh,
    // and the far plane must stay beyond maxDistance.
    this.camera.near = Math.max(0.001, min * 0.02);
    this.camera.far = Math.max(1000, max * 4);
    this.camera.updateProjectionMatrix();
    // Keep the user's current orbit direction — only the distance changes,
    // so "Vừa khít mô hình" never yanks the view to a fixed angle.
    const dir = this.camera.position.clone().sub(this.controls.target);
    if (dir.lengthSq() < 1e-8) dir.set(0.55, 0.27, 0.79);
    dir.normalize();
    this.camera.position.copy(center).addScaledVector(dir, fit);
    this.controls.target.copy(center);
    this.controls.update();
  }
  // Pull the camera back just enough to frame the whole model — only ever
  // zooms OUT, never yanks a deliberate close-up inward. Called on resize.
  ensureFramed() {
    if (!this.model || !this.fitDistance) return;
    const dist = this.camera.position.distanceTo(this.controls.target);
    if (!needsRefit(dist, this.fitDistance)) return;
    const dir = this.camera.position.clone().sub(this.controls.target);
    if (dir.lengthSq() < 1e-8) dir.set(0.55, 0.27, 0.79);
    dir.normalize();
    this.camera.position.copy(this.controls.target).addScaledVector(dir, this.fitDistance);
    this.controls.update();
  }
  // Keep the orbit target near the model so panning cannot lose it.
  clampTarget() {
    if (!this.model || this.fitRadius <= 0) return;
    const maxOff = this.fitRadius * 2;
    const off = this.controls.target.clone().sub(this.fitCenter);
    const len = off.length();
    if (len > maxOff) {
      this.controls.target.copy(this.fitCenter).addScaledVector(off.normalize(), maxOff);
    }
  }
  resetCamera() {
    this.camera.position.set(0, 1.2, 2.5);
    this.controls.target.set(0, 0.6, 0);
    this.controls.update();
  }
  // AccuRIG-style 6 camera angles for placing joints precisely:
  // Front/Back/Left/Right/Top/Bottom. The camera looks at the model centre
  // from the chosen direction (Top/Bottom look straight down/up with a
  // tiny z offset so OrbitControls has a valid up vector).
  setCameraAngle(angle) {
    if (!this.model) return;
    const box = new THREE.Box3().setFromObject(this.model);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    // Prefer the aspect-aware fit distance (set by fitModel on import) so
    // Front/Back/... also frame the model on narrow screens.
    const d = this.fitDistance > 0 ? this.fitDistance : Math.max(size.x, size.y, size.z, 0.1) * 1.6;
    const cy = center.y;
    const pos = {
      Front: [center.x, cy, center.z + d],
      Back: [center.x, cy, center.z - d],
      Left: [center.x - d, cy, center.z],
      Right: [center.x + d, cy, center.z],
      Top: [center.x, center.y + d, center.z + 0.001],
      Bottom: [center.x, center.y - d, center.z + 0.001],
    }[angle];
    if (!pos) return;
    this.camera.position.set(pos[0], pos[1], pos[2]);
    this.controls.target.copy(center);
    this.controls.update();
  }
  setGrid(v) { this.grid.visible = v; }
  setAxes(v) { this.axes.visible = v; }
  setSkeletonVisible(v) {
    if (this.skeletonHelper) { this.scene.remove(this.skeletonHelper); this.skeletonHelper = null; }
    if (v && this.model) {
      this.skeletonHelper = new THREE.SkeletonHelper(this.model);
      this.skeletonHelper.visible = true;
      this.scene.add(this.skeletonHelper);
    }
  }
  // Generated-rig overlay: joints are dots (orange, root yellow + bigger)
  // and parent -> child segments are cyan cylinders. Unlit + depthTest off
  // so the rig reads through the mesh (X-ray style, like Blender "In
  // Front") — most generated joints sit inside the mesh and would otherwise
  // be invisible. Rebuilds only when the joint list actually changed
  // (same reference/positions -> no-op); visibility is separate.
  setRigOverlay(joints, height = 1) {
    if (!joints || !joints.length) { this.clearRigOverlay(); return; }
    const key = joints.length + ':' + joints.map((j) => j.position.join(',')).join(';');
    if (this.rigOverlay && this.rigOverlayKey === key) return;
    this.clearRigOverlay();
    this.overlayJoints = joints;
    const data = buildRigOverlayData(joints);
    const group = new THREE.Group();
    group.name = 'RigOverlay';
    group.renderOrder = 999;
    const jr = jointRadius(height), br = boneRadius(height);
    // Joints: one InstancedMesh of spheres (1 draw call for 35-133 joints).
    const sphere = new THREE.SphereGeometry(1, 12, 8);
    const jmat = new THREE.MeshBasicMaterial({ depthTest: false });
    const inst = new THREE.InstancedMesh(sphere, jmat, data.points.length);
    inst.frustumCulled = false;
    inst.renderOrder = 999;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    const s = new THREE.Vector3(), p = new THREE.Vector3(), col = new THREE.Color();
    data.points.forEach((pt, i) => {
      p.set(pt.position[0], pt.position[1], pt.position[2]);
      const r = pt.isRoot ? jr * 1.8 : jr;
      m.compose(p, q, s.set(r, r, r));
      inst.setMatrixAt(i, m);
      inst.setColorAt(i, col.setHex(pt.isRoot ? OVERLAY_COLORS.root : OVERLAY_COLORS.joint));
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);
    // Bones: one InstancedMesh of unit cylinders, oriented per segment.
    if (data.segments.length) {
      const cyl = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
      const bmat = new THREE.MeshBasicMaterial({ color: OVERLAY_COLORS.bone, depthTest: false });
      const bins = new THREE.InstancedMesh(cyl, bmat, data.segments.length);
      bins.frustumCulled = false;
      bins.renderOrder = 999;
      const up = new THREE.Vector3(0, 1, 0);
      const a = new THREE.Vector3(), b = new THREE.Vector3();
      const dir = new THREE.Vector3(), mid = new THREE.Vector3();
      data.segments.forEach((sg, i) => {
        a.set(sg.a[0], sg.a[1], sg.a[2]);
        b.set(sg.b[0], sg.b[1], sg.b[2]);
        dir.subVectors(b, a);
        const len = Math.max(dir.length(), 1e-6);
        mid.addVectors(a, b).multiplyScalar(0.5);
        q.setFromUnitVectors(up, dir.normalize());
        m.compose(mid, q, s.set(br, len, br));
        bins.setMatrixAt(i, m);
      });
      bins.instanceMatrix.needsUpdate = true;
      group.add(bins);
    }
    this.rigOverlay = group;
    this.rigOverlayKey = key;
    this.scene.add(group);
  }
  setRigOverlayVisible(v) { if (this.rigOverlay) this.rigOverlay.visible = !!v; }
  clearRigOverlay() {
    if (!this.rigOverlay) return;
    this.scene.remove(this.rigOverlay);
    this.rigOverlay.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    this.rigOverlay = null;
    this.rigOverlayKey = null;
    this.overlayJoints = null;
    this.highlightedJoint = -1;
  }
  // Click-select a bone: raycast the overlay joint dots (InstancedMesh —
  // instanceId maps to the joint list). Returns {index, name, position} or
  // null. The dots are X-ray (depthTest off) so they stay clickable even
  // when the joint sits inside the mesh.
  pickJoint(clientX, clientY) {
    if (!this.rigOverlay || !this.overlayJoints) return null;
    const inst = this.rigOverlay.children.find((c) => c.isInstancedMesh);
    if (!inst) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hits = ray.intersectObject(inst, false);
    if (!hits.length || hits[0].instanceId === undefined) return null;
    const i = hits[0].instanceId;
    const j = this.overlayJoints[i];
    if (!j) return null;
    return { index: i, name: j.name, position: [...j.position] };
  }
  // Highlight one overlay joint (selected bone) by recolouring its dot.
  highlightJoint(index) {
    if (!this.rigOverlay) return;
    const inst = this.rigOverlay.children.find((c) => c.isInstancedMesh);
    if (!inst || !this.overlayJoints) return;
    const col = new THREE.Color();
    const prev = this.highlightedJoint;
    if (prev >= 0 && this.overlayJoints[prev]) {
      inst.setColorAt(prev, col.setHex(this.overlayJoints[prev].isRoot ? OVERLAY_COLORS.root : OVERLAY_COLORS.joint));
    }
    this.highlightedJoint = index;
    if (index >= 0 && this.overlayJoints[index]) {
      inst.setColorAt(index, col.setHex(0xffd400));
    }
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  }
  // Small marker spheres in the scene (Smart markers, silhouette cues,
  // onion-skin points). Positions are world coordinates.
  addMarker(name, position, color = 0x00ff88, radius = 0.02) {
    this.removeMarker(name);
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 12, 8),
      new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }));
    m.name = 'marker:' + name;
    m.position.set(position[0], position[1], position[2]);
    m.renderOrder = 998;
    this.markers.add(m);
    return m;
  }
  removeMarker(name) {
    const m = this.markers.children.find((c) => c.name === 'marker:' + name);
    if (m) { this.markers.remove(m); m.geometry.dispose(); m.material.dispose(); }
  }
  clearMarkers() {
    for (const c of [...this.markers.children]) { this.markers.remove(c); c.geometry?.dispose?.(); c.material?.dispose?.(); }
  }
  // A polyline in the scene (motion path, onion-skin bone chain).
  showPath(name, points, color = 0x00e5ff) {
    this.clearPath(name);
    if (!points || points.length < 2) return null;
    const geo = new THREE.BufferGeometry().setFromPoints(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.9 }));
    line.name = 'path:' + name;
    line.renderOrder = 998;
    this.paths.add(line);
    return line;
  }
  clearPath(name) {
    const l = this.paths.children.find((c) => c.name === 'path:' + name);
    if (l) { this.paths.remove(l); l.geometry.dispose(); l.material.dispose(); }
  }
  clearPaths() {
    for (const c of [...this.paths.children]) { this.paths.remove(c); c.geometry?.dispose?.(); c.material?.dispose?.(); }
  }
  setDisplayMode(mode) {
    this.displayMode = mode;
    if (!this.model) return;
    this.model.traverse((o) => {
      if (o.isMesh) {
        o.material.wireframe = mode === 'wireframe';
      }
    });
  }
  // M6/Viggle "Background": the viewport background (Default = the
  // viewer's dark grey; green screen is for keying the character out in
  // a video editor). Stored per session only.
  setBackground(color) {
    this.scene.background = new THREE.Color(color);
    this.backgroundColor = color;
  }
  // Procedural playback: procClip tracks use generic bone keys
  // (hips/spine/armL/armR/legL/legR/head); boneMap maps key -> THREE.Object3D.
  play(procClip, boneMap, { loop = true, speed = 1 } = {}) {
    // Reset to the TRUE rest pose BEFORE snapshotting base: the previous
    // clip may still be mid-flight (user clicked another clip's ▶ without
    // Stop), and snapshotting base from the live pose bakes the old clip's
    // pose into the new one. Measured 2026-11-30 on nv3_1 (real browser):
    // Attack mid-swing (armR x 65°, spine y 23°) -> click basic_idle ->
    // idle played with armR stuck at x 70° and spine y 25° for the whole
    // 2 s loop, mesh 476 mm off rest. After this reset the same switch
    // plays idle from rest (armR x 0°, spine y 0°). stop() already resets;
    // play() must too, so every preview starts from rest.
    this.resetPose();
    // Snapshot base pose so 'm' (hips bob) tracks don't drift frame to frame.
    for (const b of Object.values(boneMap)) {
      if (!b) continue;
      b.userData.baseY = b.position.y;
      b.userData.baseRot = [b.rotation.x, b.rotation.y, b.rotation.z];
    }
    this.playing = { clip: procClip, boneMap, time: 0, loop, speed };
    // BOSS1-REVIEW-SCRUB (lỗi 7 + 9): remember this play so seekTo()
    // can pose the mesh after Stop, and resume from a scrubbed position
    // (set by seekTo while stopped) instead of always restarting at 0.
    // Matched by clip id, not object identity: the page's play wrapper
    // (animation.html quad guard) adapts the clip, so the object seen
    // here may differ from the one the app scrubbed.
    this.lastPlayed = { clip: procClip, boneMap, clipId: procClip.id };
    const pend = this._pendingSeek;
    if (pend && pend.clipId === procClip.id) {
      this.playing.time = Math.min(Math.max(pend.time, 0), procClip.duration);
    }
    this._pendingSeek = null;
    this.applyClipPose(procClip, boneMap, this.playing.time);
    // Playback diagnosis (boss1-Walk fix): which of the clip's tracks
    // actually reach a bone. Shown in the page diagnostics line; the
    // viewer itself still skips null-bone tracks, but never silently.
    this.playing.diag = diagnosePlayback(procClip, boneMap);
  }
  // BOSS1-REVIEW-SCRUB (lỗi 7 + 9): the clip + bone map of the last
  // play() call, so seekTo() can pose the mesh at a scrubbed time even
  // after Stop (viewer.playing is null then). Set by play(), never by
  // tick(); _pendingSeek is the scrubbed resume position for that clip.
  seekTo(time) {
    const p = this.playing;
    if (p) {
      const t = Math.min(Math.max(Number(time) || 0, 0), p.clip.duration);
      p.time = t;
      this.applyClipPose(p.clip, p.boneMap, t);
      return t;
    }
    const lp = this.lastPlayed;
    if (!lp || !lp.clip) return null;
    const t = Math.min(Math.max(Number(time) || 0, 0), lp.clip.duration);
    this._pendingSeek = { clipId: lp.clipId ?? lp.clip.id, time: t };
    this.applyClipPose(lp.clip, lp.boneMap, t);
    return t;
  }
  // Apply one clip's tracks at one time, without starting playback.
  // Factored out of tick() (same code, same order) so seekTo() poses
  // the mesh at the scrubbed frame immediately, paused or playing.
  applyClipPose(clip, boneMap, time) {
    if (!clip || !boneMap) return;
    for (const tr of clip.tracks) {
      const bone = boneMap[tr.bone];
      if (!bone) continue;
      // Time-based sample (boss1-Walk fix, error 3): the old phase index
      // floor(u * (n-1)) is wrong on non-uniform keyframes (30 instead
      // of 56.67 at t = 1.0 s on times [0, 0.2, 2.0]).
      const val = sampleTrackAt(tr, time);
      if (tr.unit === 'm') bone.position.y = (bone.userData.baseY ?? bone.position.y) + val;
      // BUGFIX 2026-11-30: track values are DELTAS on the pose at play()
      // time, not absolute rotations. Absolute assignment overwrote the
      // non-zero rest rotations of imported (Mixamo) rigs. For generated
      // rigs baseRot is 0, so behaviour is unchanged.
      else {
        const base = bone.userData.baseRot || [0, 0, 0];
        const ai = tr.axis === 'x' ? 0 : tr.axis === 'y' ? 1 : 2;
        bone.rotation[tr.axis] = base[ai] + THREE.MathUtils.degToRad(val);
      }
    }
  }
  stop() { this.playing = null; this._pendingSeek = null; this.resetPose(); }
  resetPose() {
    if (!this.model) return;
    this.model.traverse((o) => {
      if (!o.isBone) return;
      const rest = this.restPose.get(o);
      if (rest) {
        // True rest pose (imported rigs have non-zero rest rotations).
        o.position.copy(rest.position);
        o.quaternion.copy(rest.quaternion);
      } else {
        // Bone added after the snapshot (generated rig): bind rotation is
        // identity, bind position must NOT be touched (except the hips bob,
        // which play() snapshots as baseY).
        o.rotation.set(0, 0, 0);
        if (o.userData.baseY !== undefined) o.position.y = o.userData.baseY;
      }
    });
  }
  tick() {
    // Wall-clock delta — deliberately NO 0.1 s clamp (boss1-Walk fix):
    // min(dt, 0.1) lost wall time on every frame slower than 100 ms
    // (measured after importing boss1: rAF ~6.5 fps, p90 gap 118 ms,
    // max 6 s), so the timeline crawled at a fraction of real speed.
    // A looping clip just wraps to its correct wall position; a
    // one-shot ends on time. See js/playback.js advancePlaybackTime.
    const dt = this.clock.getDelta();
    this.tickCount++;
    const now = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    if (!this._fpsWindowStart) this._fpsWindowStart = now;
    this._fpsFrames++;
    if (now - this._fpsWindowStart >= 500) {
      this.fps = (this._fpsFrames * 1000) / (now - this._fpsWindowStart);
      this._fpsFrames = 0;
      this._fpsWindowStart = now;
    }
    this.controls.update();
    this.clampTarget();
    if (this.onTick) this.onTick(dt);
    const p = this.playing;
    if (p) {
      const next = advancePlaybackTime(
        { time: p.time, duration: p.clip.duration, speed: p.speed, loop: p.loop }, dt);
      p.time = next.time;
      this.applyClipPose(p.clip, p.boneMap, p.time);
      if (next.ended) this.playing = null;
    }
    this.renderer.render(this.scene, this.camera);
  }
}
