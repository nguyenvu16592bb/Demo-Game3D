// test-viewer-scroll-autofit.js — Node tests for the viewport scroll +
// auto-fit fix (user report 2026-11-30 ~18:25: wheel scroll loses the
// image; oversized objects must auto-fit the screen).
//
// Coverage (Node, no browser needed — js/viewer-fit.js is pure math):
//  1) fit distance frames the bounding sphere: angular radius at the fit
//     distance is <= the limiting half-FOV (vertical or horizontal).
//  2) narrow screens need a LONGER fit distance (aspect is the limiting
//     factor): 390px-wide (aspect 0.5) vs 1280px (aspect 1.42).
//  3) zoom limits: min < fit < max; min keeps the camera outside the inner
//     half of the bounding sphere (0.6r); max keeps the model >= ~9 deg
//     wide (never a dot).
//  4) clampDistance: below min -> min, above max -> max, inside unchanged.
//  5) wheel simulation: 40 notches in (x0.95 each) + 60 notches out
//     (x1/0.95 each), clamped into [min, max] every step — the camera can
//     never enter the model and the model can never shrink to a dot.
//  6) needsRefit: distance below fit -> true (resize must pull back);
//     at/above fit -> false (no yank when it already fits).
//  7) source wiring (same pattern as test-idle.js): js/viewer.js sets
//     controls.minDistance/maxDistance in fitModel() and calls
//     ensureFramed() from resize(); js/viewer-exact.js sets limits in
//     fitModel() and clamps the first-person wheel move.
// Run: node test/test-viewer-scroll-autofit.js — writes test/test-viewer-scroll-autofit.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  fitDistanceForSphere, zoomLimitsFor, clampDistance, needsRefit,
  angularDiameterDeg, halfAngles,
} from '../js/viewer-fit.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const OUT = path.join(DIR, 'test-viewer-scroll-autofit.json');

let pass = 0, fail = 0;
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail ?? '' });
  if (ok) pass++; else { fail++; console.log('FAIL', name, detail ?? ''); }
}
const approx = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// --- 1) fit distance frames the sphere -------------------------------
for (const [label, r, fov, aspect] of [
  ['nv2 FBX 1.8m desktop', 0.99, 45, 1280 / 900],
  ['nv3 GLB 1.0m desktop', 0.55, 45, 1280 / 900],
  ['nv2 FBX 1.8m phone-narrow', 0.99, 45, 0.5],
  ['nv2 FBX 1.8m 3d-viewer fov50', 0.99, 50, 1280 / 900],
]) {
  const d = fitDistanceForSphere(r, fov, aspect);
  const { limiting } = halfAngles(fov, aspect);
  const ang = Math.asin(r / d); // half-angle subtended by the sphere
  check(`fit frames sphere: ${label}`, ang <= limiting * 1.001,
    `d=${d.toFixed(2)} ang=${(ang * 180 / Math.PI).toFixed(1)}deg limiting=${(limiting * 180 / Math.PI).toFixed(1)}deg`);
  check(`fit has margin: ${label}`, d > r / Math.sin(limiting),
    `d=${d.toFixed(2)} vs no-margin ${(r / Math.sin(limiting)).toFixed(2)}`);
}

// --- 2) narrow screen needs longer fit distance ----------------------
{
  const wide = fitDistanceForSphere(0.99, 45, 1280 / 900);
  const narrow = fitDistanceForSphere(0.99, 45, 0.5);
  check('narrow aspect needs longer fit', narrow > wide * 1.5,
    `wide=${wide.toFixed(2)} narrow=${narrow.toFixed(2)}`);
  const phone = fitDistanceForSphere(0.99, 45, 390 / 700);
  check('phone aspect 390x700 needs longer fit than desktop', phone > wide,
    `phone=${phone.toFixed(2)} wide=${wide.toFixed(2)}`);
}

// --- 3) zoom limits ---------------------------------------------------
for (const [label, r, fov, aspect] of [
  ['nv2 FBX 1.8m', 0.99, 45, 1280 / 900],
  ['nv3 GLB 1.0m', 0.55, 45, 1280 / 900],
  ['tiny model r=0.1', 0.1, 45, 1],
  ['huge model r=5', 5, 45, 1],
]) {
  const fit = fitDistanceForSphere(r, fov, aspect);
  const { min, max } = zoomLimitsFor(r, fit);
  check(`limits ordered: ${label}`, min < fit && fit < max, `min=${min.toFixed(2)} fit=${fit.toFixed(2)} max=${max.toFixed(2)}`);
  check(`min outside inner sphere: ${label}`, min >= r * 0.5, `min=${min.toFixed(2)} 0.5r=${(r * 0.5).toFixed(2)}`);
  check(`model visible at max: ${label}`, angularDiameterDeg(r, max) >= 8,
    `angDia@max=${angularDiameterDeg(r, max).toFixed(1)}deg`);
}

// --- 4) clampDistance -------------------------------------------------
{
  const { min, max } = zoomLimitsFor(0.99, fitDistanceForSphere(0.99, 45, 1280 / 900));
  check('clamp below min -> min', approx(clampDistance(min - 1, min, max), min));
  check('clamp above max -> max', approx(clampDistance(max + 10, min, max), max));
  check('clamp inside unchanged', approx(clampDistance((min + max) / 2, min, max), (min + max) / 2));
  check('clamp NaN -> min', approx(clampDistance(NaN, min, max), min));
}

// --- 5) wheel simulation (OrbitControls r160: x0.95 in, x1/0.95 out) --
for (const [label, r, fov, aspect] of [
  ['nv2 FBX 1.8m', 0.99, 45, 1280 / 900],
  ['nv3 GLB 1.0m', 0.55, 45, 1280 / 900],
]) {
  const fit = fitDistanceForSphere(r, fov, aspect);
  const { min, max } = zoomLimitsFor(r, fit);
  let d = fit;
  for (let i = 0; i < 40; i++) d = clampDistance(d * 0.95, min, max);
  check(`40 wheel-in notches stop at min: ${label}`, approx(d, min),
    `d=${d.toFixed(3)} min=${min.toFixed(3)}`);
  check(`camera still outside inner sphere after 40 in: ${label}`, d >= r * 0.5);
  for (let i = 0; i < 60; i++) d = clampDistance(d * (1 / 0.95), min, max);
  check(`60 wheel-out notches stop at max: ${label}`, approx(d, max),
    `d=${d.toFixed(3)} max=${max.toFixed(3)}`);
  check(`model still visible after 60 out: ${label}`, angularDiameterDeg(r, d) >= 8,
    `angDia=${angularDiameterDeg(r, d).toFixed(1)}deg`);
}

// --- 6) needsRefit ----------------------------------------------------
{
  const fit = fitDistanceForSphere(0.99, 45, 1280 / 900);
  check('needsRefit below fit', needsRefit(fit * 0.5, fit) === true);
  check('needsRefit at fit', needsRefit(fit, fit) === false);
  check('needsRefit above fit', needsRefit(fit * 2, fit) === false);
  const narrowFit = fitDistanceForSphere(0.99, 45, 0.5);
  check('resize to narrow: old desktop distance needs refit',
    needsRefit(fit, narrowFit) === true, `desktopFit=${fit.toFixed(2)} narrowFit=${narrowFit.toFixed(2)}`);
}

// --- 7) source wiring -------------------------------------------------
{
  const viewer = fs.readFileSync(path.join(ROOT, 'js/viewer.js'), 'utf8');
  check('viewer.js: fitModel sets controls.minDistance', /controls\.minDistance\s*=/.test(viewer));
  check('viewer.js: fitModel sets controls.maxDistance', /controls\.maxDistance\s*=/.test(viewer));
  check('viewer.js: resize() calls ensureFramed()', /resize\(\)[\s\S]{0,400}ensureFramed\(\)/.test(viewer));
  check('viewer.js: setObject/fitModel uses bounding sphere', /getBoundingSphere/.test(viewer));
  check('viewer.js: play() resetPose fix intact (2026-11-30)', viewer.includes('this.resetPose();') && /play\(procClip/.test(viewer));
  const exact = fs.readFileSync(path.join(ROOT, 'js/viewer-exact.js'), 'utf8');
  check('viewer-exact.js: fitModel sets controls.minDistance', /controls\.minDistance\s*=/.test(exact));
  check('viewer-exact.js: fitModel sets controls.maxDistance', /controls\.maxDistance\s*=/.test(exact));
  check('viewer-exact.js: first-person wheel is clamped', /addEventListener\('wheel'[\s\S]{0,800}state\.zoomMin/.test(exact));
  check('viewer-exact.js: resize re-frames (ensureFramed/equivalent)', /function resize\(\)[\s\S]{0,800}refitIfNeeded\(\)/.test(exact));
}

fs.writeFileSync(OUT, JSON.stringify({ pass, fail, results }, null, 2));
console.log(`\n==== ${pass} PASS / ${fail} FAIL ====`);
if (fail) process.exit(1);
