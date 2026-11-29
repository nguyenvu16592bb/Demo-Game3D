// viewer.js — Three.js viewport (browser only). Touch-friendly OrbitControls.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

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
    this.skeletonHelper = null;
    this.displayMode = 'material';
    this.clock = new THREE.Clock();
    this.onTick = null; // hook: called every frame for AnimationMixer updates
    this.playing = null; // {clip, boneMap, time, loop, speed}
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.renderer.setAnimationLoop(() => this.tick());
  }
  resize() {
    const w = this.container.clientWidth || 300, h = this.container.clientHeight || 300;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
  setObject(obj) {
    if (this.model) { this.scene.remove(this.model); this.setSkeletonVisible(false); }
    this.model = obj;
    this.scene.add(obj);
    this.fitModel();
  }
  fitModel() {
    if (!this.model) return;
    const box = new THREE.Box3().setFromObject(this.model);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.1);
    this.camera.position.set(center.x + maxDim * 1.2, center.y + maxDim * 0.6, center.z + maxDim * 1.6);
    this.controls.target.copy(center);
    this.controls.update();
  }
  resetCamera() {
    this.camera.position.set(0, 1.2, 2.5);
    this.controls.target.set(0, 0.6, 0);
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
    // Snapshot base pose so 'm' (hips bob) tracks don't drift frame to frame.
    for (const b of Object.values(boneMap)) {
      if (!b) continue;
      b.userData.baseY = b.position.y;
      b.userData.baseRot = [b.rotation.x, b.rotation.y, b.rotation.z];
    }
    this.playing = { clip: procClip, boneMap, time: 0, loop, speed };
  }
  stop() { this.playing = null; this.resetPose(); }
  resetPose() {
    if (!this.model) return;
    this.model.traverse((o) => {
      if (!o.isBone) return;
      if (o.userData.baseRot) o.rotation.set(...o.userData.baseRot);
      else o.rotation.set(0, 0, 0);
      if (o.userData.baseY !== undefined) o.position.y = o.userData.baseY;
    });
  }
  tick() {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    this.controls.update();
    if (this.onTick) this.onTick(dt);
    const p = this.playing;
    if (p) {
      p.time += dt * p.speed;
      if (p.time >= p.clip.duration) {
        if (p.loop) p.time %= p.clip.duration; else { p.time = p.clip.duration; this.playing = null; }
      }
      const u = p.time / p.clip.duration;
      for (const tr of p.clip.tracks) {
        const bone = p.boneMap[tr.bone];
        if (!bone) continue;
        const idx = Math.min(tr.times.length - 1, Math.floor(u * (tr.times.length - 1)));
        const val = tr.values[idx];
        if (tr.unit === 'm') bone.position.y = (bone.userData.baseY ?? bone.position.y) + val;
        else bone.rotation[tr.axis] = THREE.MathUtils.degToRad(val);
      }
    }
    this.renderer.render(this.scene, this.camera);
  }
}
