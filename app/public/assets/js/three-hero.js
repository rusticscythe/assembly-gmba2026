import * as THREE from '../../vendor/three.module.min.js';
import { RoomEnvironment } from '../../vendor/RoomEnvironment.js';

/**
 * The hero scene: three glass memory boxes floating on a golden thread,
 * with a firefly (Ada) moving between them. Built with plain Three.js,
 * no post-processing, so it stays light enough for a landing page.
 */
export async function initHero(canvas) {
  if (!canvas) return null;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.8));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x050814, 0.028);

  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 120);
  camera.position.set(0, 0.5, 8.8);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new RoomEnvironment();
  const envTexture = pmrem.fromScene(envScene, 0.04).texture;
  scene.environment = envTexture;

  const group = new THREE.Group();
  group.position.set(3.05, 0.12, 0);
  scene.add(group);

  /* ------------------------------------------------------------ gold thread */

  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-1.9, -1.65, 1.3),
    new THREE.Vector3(-0.9, -0.7, 0.9),
    new THREE.Vector3(0.2, 0.15, 0.35),
    new THREE.Vector3(1.4, 0.45, -0.1),
    new THREE.Vector3(2.5, -0.15, -0.55),
    new THREE.Vector3(3.4, -1.05, -1.1),
  ], false, 'catmullrom', 0.5);

  const thread = new THREE.Mesh(
    new THREE.TubeGeometry(curve, 220, 0.010, 6, false),
    new THREE.MeshBasicMaterial({
      color: 0xf7e4b2, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }),
  );
  group.add(thread);

  const threadGlow = new THREE.Mesh(
    new THREE.TubeGeometry(curve, 160, 0.055, 6, false),
    new THREE.MeshBasicMaterial({
      color: 0xe6c57e, transparent: true, opacity: 0.055,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }),
  );
  group.add(threadGlow);

  /* --------------------------------------------------------------- textures */

  const loader = new THREE.TextureLoader();
  const photoSources = [
    '/assets/photos/table-wide.jpg',
    '/assets/photos/lunch-spread.jpg',
    '/assets/photos/table-selfie.jpg',
  ];

  /* ------------------------------------------------------------- memory cubes */

  const cubeSpecs = [
    { t: 0.24, size: 1.24, tilt: 0.14, phase: 0.4, x: -0.05 },
    { t: 0.5, size: 1.42, tilt: -0.1, phase: 2.1, x: 0.08 },
    { t: 0.76, size: 1.2, tilt: 0.18, phase: 4.0, x: -0.04 },
  ];

  const cubes = [];
  cubeSpecs.forEach((spec, index) => {
    const pivot = new THREE.Group();
    const point = curve.getPointAt(spec.t);
    pivot.position.copy(point);
    pivot.position.y += spec.x;
    pivot.rotation.z = spec.tilt;
    group.add(pivot);

    const cube = new THREE.Group();
    pivot.add(cube);

    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(spec.size, spec.size, spec.size),
      new THREE.MeshPhysicalMaterial({
        color: 0xcfe0ff,
        metalness: 0.15,
        roughness: 0.06,
        transparent: true,
        opacity: 0.075,
        envMapIntensity: 1.5,
        clearcoat: 1,
        clearcoatRoughness: 0.08,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    cube.add(glass);

    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(spec.size, spec.size, spec.size)),
      new THREE.LineBasicMaterial({
        color: 0xe6c57e, transparent: true, opacity: 0.85,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    cube.add(edges);

    const frame = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(spec.size * 0.78, spec.size * 0.78)),
      new THREE.LineBasicMaterial({
        color: 0xf7e4b2, transparent: true, opacity: 0.55,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    frame.position.z = spec.size / 2 + 0.006;
    cube.add(frame);

    const photoMaterial = new THREE.MeshBasicMaterial({
      transparent: true, opacity: 0.0, toneMapped: false, side: THREE.DoubleSide,
    });
    const photo = new THREE.Mesh(
      new THREE.PlaneGeometry(spec.size * 0.74, spec.size * 0.74),
      photoMaterial,
    );
    photo.position.z = spec.size / 2 - 0.02;
    cube.add(photo);

    loader.load(photoSources[index % photoSources.length], (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
      photoMaterial.map = texture;
      photoMaterial.opacity = 0.94;
      photoMaterial.needsUpdate = true;
    }, undefined, () => {
      photoMaterial.color = new THREE.Color(0x2a3a66);
      photoMaterial.opacity = 0.4;
      photoMaterial.needsUpdate = true;
    });

    // A small constellation of dust inside each box.
    const dustGeometry = new THREE.BufferGeometry();
    const dustPositions = [];
    for (let i = 0; i < 26; i += 1) {
      dustPositions.push(
        (Math.random() - 0.5) * spec.size * 0.7,
        (Math.random() - 0.5) * spec.size * 0.7,
        (Math.random() - 0.5) * spec.size * 0.7,
      );
    }
    dustGeometry.setAttribute('position', new THREE.Float32BufferAttribute(dustPositions, 3));
    const dust = new THREE.Points(dustGeometry, new THREE.PointsMaterial({
      color: 0xf7e4b2, size: 0.012, transparent: true, opacity: 0.6,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    cube.add(dust);

    cubes.push({ pivot, cube, edges, photoMaterial, dust, spec, baseY: pivot.position.y, baseRotZ: spec.tilt });
  });

  /* ------------------------------------------------------------- far stars */

  const starCount = window.innerWidth < 700 ? 500 : 1100;
  const starGeometry = new THREE.BufferGeometry();
  const starPositions = new Float32Array(starCount * 3);
  const starColors = new Float32Array(starCount * 3);
  const gold = new THREE.Color(0xf7e4b2);
  const white = new THREE.Color(0xdfe8ff);
  for (let i = 0; i < starCount; i += 1) {
    starPositions[i * 3] = (Math.random() - 0.5) * 26;
    starPositions[i * 3 + 1] = (Math.random() - 0.5) * 14;
    starPositions[i * 3 + 2] = -4 - Math.random() * 14;
    const c = Math.random() > 0.55 ? gold : white;
    starColors[i * 3] = c.r;
    starColors[i * 3 + 1] = c.g;
    starColors[i * 3 + 2] = c.b;
  }
  starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  starGeometry.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
  const stars = new THREE.Points(starGeometry, new THREE.PointsMaterial({
    size: 0.035, transparent: true, opacity: 0.75, vertexColors: true,
    blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
  }));
  scene.add(stars);

  /* ------------------------------------------------------------ gold dust */

  const dustCount = 380;
  const dustGeometry = new THREE.BufferGeometry();
  const dustPositions = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i += 1) {
    const p = curve.getPointAt(Math.random());
    dustPositions[i * 3] = p.x + (Math.random() - 0.5) * 1.8;
    dustPositions[i * 3 + 1] = p.y + (Math.random() - 0.5) * 1.2;
    dustPositions[i * 3 + 2] = p.z + (Math.random() - 0.5) * 1.2;
  }
  dustGeometry.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const arcDust = new THREE.Points(dustGeometry, new THREE.PointsMaterial({
    color: 0xf7e4b2, size: 0.022, transparent: true, opacity: 0.55,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  group.add(arcDust);

  /* ------------------------------------------------------------- firefly Ada */

  function radialTexture(inner, outer) {
    const size = 128;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, inner);
    grad.addColorStop(0.35, outer);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  const firefly = new THREE.Group();
  const glowSprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: radialTexture('rgba(255,252,235,1)', 'rgba(230,197,126,0.55)'),
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  glowSprite.scale.set(0.85, 0.85, 1);
  firefly.add(glowSprite);

  const core = new THREE.Mesh(
    new THREE.SphereGeometry(0.045, 16, 16),
    new THREE.MeshBasicMaterial({ color: 0xfff8e2 }),
  );
  firefly.add(core);

  const fireflyLight = new THREE.PointLight(0xf7e4b2, 9, 5, 1.8);
  firefly.add(fireflyLight);
  group.add(firefly);

  const lightGold = new THREE.PointLight(0xe6c57e, 12, 14, 1.6);
  lightGold.position.set(3, 3, 4);
  scene.add(lightGold);
  const lightLilac = new THREE.PointLight(0x8f7ad8, 8, 14, 1.8);
  lightLilac.position.set(-4, -1, 3);
  scene.add(lightLilac);

  /* ---------------------------------------------------------------- resize */

  let width = 0;
  let height = 0;
  function resize() {
    width = canvas.clientWidth || window.innerWidth;
    height = canvas.clientHeight || window.innerHeight;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    const mobile = width < 760;
    camera.fov = mobile ? 46 : 40;
    camera.position.z = mobile ? 10.4 : 8.8;
    group.position.x = mobile ? 0.35 : 3.05;
    group.position.y = mobile ? 0.55 : 0.12;
    group.scale.setScalar(mobile ? 0.78 : 0.8);
    camera.updateProjectionMatrix();
  }
  resize();
  window.addEventListener('resize', resize, { passive: true });

  /* ----------------------------------------------------------------- input */

  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  window.addEventListener('pointermove', (event) => {
    pointer.tx = (event.clientX / window.innerWidth) * 2 - 1;
    pointer.ty = (event.clientY / window.innerHeight) * 2 - 1;
  }, { passive: true });

  let scrollP = 0;
  function onScroll() {
    scrollP = Math.min(1, Math.max(0, window.scrollY / Math.max(1, window.innerHeight)));
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* ------------------------------------------------------------------ loop */

  const clock = new THREE.Clock();
  let raf = 0;
  let visible = true;
  let disposed = false;

  function frame() {
    if (disposed) return;
    const t = clock.getElapsedTime();
    pointer.x += (pointer.tx - pointer.x) * 0.045;
    pointer.y += (pointer.ty - pointer.y) * 0.045;

    group.rotation.y = pointer.x * 0.10 + scrollP * 0.16;
    group.rotation.x = -pointer.y * 0.035;
    stars.rotation.y = t * 0.004;
    stars.rotation.x = pointer.y * 0.02;

    cubes.forEach((entry, index) => {
      const { spec, pivot, cube, edges, dust, photoMaterial } = entry;
      const bob = Math.sin(t * 0.55 + spec.phase) * 0.07;
      pivot.position.y = entry.baseY + bob;
      cube.rotation.y = Math.sin(t * 0.22 + spec.phase) * 0.14 + pointer.x * 0.06;
      cube.rotation.x = Math.cos(t * 0.18 + spec.phase) * 0.06;
      dust.rotation.y = t * (0.15 + index * 0.04);
      dust.rotation.x = t * 0.08;

      const fireflyT = ((t * 0.028 + scrollP * 0.35) % 1);
      const distance = Math.abs(fireflyT - spec.t);
      const glow = Math.max(0, 1 - distance / 0.16);
      edges.material.opacity = 0.55 + glow * 0.45;
      photoMaterial.opacity = 0.72 + glow * 0.26;
      cube.scale.setScalar(1 + glow * 0.03);
    });

    const ft = ((t * 0.028 + scrollP * 0.35) % 1);
    const fp = curve.getPointAt(ft);
    firefly.position.set(fp.x, fp.y + Math.sin(t * 1.6) * 0.06, fp.z + 0.35);
    const pulse = 0.78 + Math.sin(t * 2.1) * 0.12;
    glowSprite.scale.setScalar(pulse);
    fireflyLight.intensity = 7 + Math.sin(t * 2.1) * 3;

    camera.position.y = 0.5 + scrollP * 0.7;
    camera.lookAt(1.4, 0.05 + scrollP * 0.25, 0);
    renderer.render(scene, camera);
  }

  function loop() {
    if (disposed) return;
    if (visible) frame();
    raf = requestAnimationFrame(loop);
  }

  if (reduced) {
    frame();
    renderer.render(scene, camera);
  } else {
    loop();
  }

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
    }, { threshold: 0 });
    io.observe(canvas);
  }

  document.addEventListener('visibilitychange', () => {
    visible = !document.hidden;
  });

  canvas.classList.add('is-ready');

  return {
    scene,
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      pmrem.dispose();
      envTexture.dispose();
      renderer.dispose();
    },
  };
}
