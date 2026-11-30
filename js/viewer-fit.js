// viewer-fit.js — pure camera-fit / zoom-limit math shared by js/viewer.js
// (shared 3D viewer: animation.html, blender-addons.html, basicrig, ...) and
// js/viewer-exact.js (tools/3d-viewer.html). NO three.js import: plain
// numbers in, plain numbers out, so Node tests can import it directly.
//
// Model: the model's bounding SPHERE (radius r, centre c). A sphere of
// radius r seen from distance d subtends half-angle asin(r / d); it fits
// inside the frustum when asin(r / d) <= min(vHalf, hHalf), i.e.
// d >= r / sin(min(vHalf, hHalf)). The vertical half-angle comes from the
// camera fov; the horizontal one from fov * aspect — on a narrow (phone)
// screen the horizontal angle is the limiting one, which the old
// maxDim-only fit ignored, so wide models overflowed sideways at 390px.
//
// Zoom limits keep the camera outside the mesh (min) and the model bigger
// than a dot (max): scroll/pinch can never make the image disappear.
export const FIT_MARGIN_DEFAULT = 1.15;
// minDistance = ZOOM_MIN_RADIUS_FACTOR * radius: camera stays this far from
// the model centre. 0.6r is outside the torso of a humanoid (torso
// half-depth ~0.25r) while still allowing a close-up of the face/hands.
export const ZOOM_MIN_RADIUS_FACTOR = 0.6;
// maxDistance = ZOOM_MAX_FIT_FACTOR * fitDistance: at that distance the
// model still spans ~2*asin(1 / (4 * fit/r)) ≈ 9-10 deg — clearly visible,
// never a dot.
export const ZOOM_MAX_FIT_FACTOR = 4;
export const ZOOM_MIN_ABSOLUTE = 0.05; // metres
export const ZOOM_MAX_ABSOLUTE = 500; // metres

function finiteOr(n, fallback) {
  const v = Number(n);
  return Number.isFinite(v) ? v : fallback;
}
// Vertical half-angle (deg) clamped to a sane range; horizontal half-angle
// from fov + aspect. Returns both in RADIANS.
export function halfAngles(vFovDeg, aspect) {
  const fov = Math.min(170, Math.max(10, finiteOr(vFovDeg, 45)));
  const a = Math.max(0.05, finiteOr(aspect, 1));
  const vHalf = ((fov / 2) * Math.PI) / 180;
  const hHalf = Math.atan(Math.tan(vHalf) * a);
  return { vHalf, hHalf, limiting: Math.min(vHalf, hHalf) };
}
// Distance from the sphere centre so the whole bounding sphere fits inside
// the frustum (exact for a sphere), times margin.
export function fitDistanceForSphere(radius, vFovDeg, aspect, margin = FIT_MARGIN_DEFAULT) {
  const r = Math.max(0.01, finiteOr(radius, 0.5));
  const m = Math.max(1, finiteOr(margin, FIT_MARGIN_DEFAULT));
  const { limiting } = halfAngles(vFovDeg, aspect);
  return (r / Math.sin(limiting)) * m;
}
// OrbitControls min/max distance for a model of this bounding-sphere radius
// seen with this camera. `fit` is the distance from fitDistanceForSphere.
export function zoomLimitsFor(radius, fitDistance) {
  const r = Math.max(0.01, finiteOr(radius, 0.5));
  const fit = Math.max(0.1, finiteOr(fitDistance, 1));
  const min = Math.max(ZOOM_MIN_ABSOLUTE, r * ZOOM_MIN_RADIUS_FACTOR);
  const max = Math.min(ZOOM_MAX_ABSOLUTE, fit * ZOOM_MAX_FIT_FACTOR);
  return { fit, min: Math.min(min, fit), max: Math.max(max, fit) };
}
export function clampDistance(d, min, max) {
  const v = finiteOr(d, min);
  return Math.min(Math.max(v, min), max);
}
// True when the camera (at `distance` from the target) does NOT frame the
// whole model any more — the caller should pull back to `fitDistance`.
export function needsRefit(distance, fitDistance) {
  return finiteOr(distance, Infinity) < finiteOr(fitDistance, 0) * 0.999;
}
// Angular diameter (deg) of the bounding sphere seen from `distance` —
// used by tests to prove the model never shrinks to a dot at maxDistance.
export function angularDiameterDeg(radius, distance) {
  const r = Math.max(0.01, finiteOr(radius, 0.5));
  const d = Math.max(r * 1.001, finiteOr(distance, r * 2));
  return (2 * Math.asin(Math.min(1, r / d)) * 180) / Math.PI;
}
