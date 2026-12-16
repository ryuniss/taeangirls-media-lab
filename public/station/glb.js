// Optional GLB animation player (three.js bundled locally from node_modules).
// Loaded lazily only when an animation in config has "type": "glb".
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export function createGlbPlayer(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 1);
  container.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x333333, 2.0));
  const dir = new THREE.DirectionalLight(0xffffff, 1.5); dir.position.set(2, 4, 3); scene.add(dir);
  let camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.01, 1000);
  const loader = new GLTFLoader();
  const cache = new Map();
  const clock = new THREE.Clock();
  let current = null; let mixer = null; let onDone = null;

  function resize() {
    const w = container.clientWidth || window.innerWidth; const h = container.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%';
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize); resize();

  function load(url) {
    if (!cache.has(url)) cache.set(url, new Promise((res, rej) => loader.load(url, res, undefined, rej)));
    return cache.get(url);
  }

  function frame(gltf) {
    // Use the exported Blender camera when present, otherwise frame the model.
    if (gltf.cameras && gltf.cameras.length) { camera = gltf.cameras[0]; resize(); return; }
    const box = new THREE.Box3().setFromObject(gltf.scene);
    const size = box.getSize(new THREE.Vector3()).length() || 1;
    const center = box.getCenter(new THREE.Vector3());
    camera.position.copy(center).add(new THREE.Vector3(0, size * 0.2, size * 1.2));
    camera.lookAt(center);
  }

  renderer.setAnimationLoop(() => {
    const dt = clock.getDelta();
    if (mixer) mixer.update(dt);
    renderer.render(scene, camera);
  });

  return {
    async play(url, clipName, loop, done) {
      const gltf = await load(url);
      if (current) scene.remove(current.scene);
      current = gltf; scene.add(gltf.scene); frame(gltf);
      mixer = new THREE.AnimationMixer(gltf.scene);
      const clip = THREE.AnimationClip.findByName(gltf.animations, clipName) || gltf.animations[0];
      onDone = done;
      if (!clip) { if (!loop) setTimeout(() => onDone && onDone(), 2000); return; }
      const action = mixer.clipAction(clip);
      action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      action.clampWhenFinished = !loop;
      action.reset().play();
      mixer.addEventListener('finished', () => { if (onDone) { const f = onDone; onDone = null; f(); } });
    }
  };
}
