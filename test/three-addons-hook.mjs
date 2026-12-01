// Node ESM resolve hook: map 'three/addons/...' (used by js/export.js for
// GLTFExporter, and by any module importing three examples/jsm files) to
// the real three examples on this machine. Companion to
// test/three-resolve-hook.mjs (which maps only the bare 'three' specifier).
// Registered by test files via
//   import { register } from 'node:module';
//   register('./three-addons-hook.mjs', import.meta.url);
// BEFORE any dynamic import of a module that imports 'three/addons/...'.
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const CANDIDATES = [
  '/home/hatch/workspace/basicrig-human-test/node_modules/three/examples/jsm',
  '/tmp/neckfix-test/node_modules/three/examples/jsm',
];
const found = CANDIDATES.find((p) => existsSync(p)) || CANDIDATES[0];

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('three/addons/')) {
    const rel = specifier.slice('three/addons/'.length);
    return { url: pathToFileURL(found + '/' + rel).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
