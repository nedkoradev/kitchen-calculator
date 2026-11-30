import {t} from './i18n.mjs';
import {createTransportDimensions} from './transport-dimensions.mjs';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';

export function createTransportView(host) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#eef3f9');
  const camera = new THREE.PerspectiveCamera(40, 1, 1, 1000000);
  const renderer = new THREE.WebGLRenderer({antialias: true});
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', t('3D изглед на транспортната подредба'));
  host.append(canvas);
  const controls = new OrbitControls(camera, canvas);
  const projected = new THREE.Vector3();
  const dimensions = createTransportDimensions(host, (x, y, z) => {
    projected.set(x, y, z).project(camera);
    return {x: (projected.x + 1) * host.clientWidth / 2, y: (1 - projected.y) * host.clientHeight / 2};
  });
  const boxes = new THREE.Group();
  scene.add(boxes);

  function draw() {
    renderer.render(scene, camera);
    dimensions.draw(camera);
  }
  controls.addEventListener('change', draw);
  const observer = new ResizeObserver(() => {
    if (!host.clientWidth || !host.clientHeight) return;
    camera.aspect = host.clientWidth / host.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(host.clientWidth, host.clientHeight);
    draw();
  });
  observer.observe(host);

  function clear() {
    for (const mesh of boxes.children) {
      mesh.traverse(object => {
        object.geometry?.dispose();
        object.material?.dispose();
      });
    }
    boxes.clear();
  }

  function update(load, area) {
    clear();
    dimensions.setLoad(load, area);
    const frame = new THREE.BoxGeometry(area.w, area.h, area.d);
    const border = new THREE.LineSegments(new THREE.EdgesGeometry(frame),
      new THREE.LineDashedMaterial({color: '#5982aa', dashSize: Math.max(area.w, area.d, area.h) / 80,
        gapSize: Math.max(area.w, area.d, area.h) / 150}));
    frame.dispose();
    border.position.set(area.w / 2, area.h / 2, area.d / 2);
    border.computeLineDistances();
    boxes.add(border);

    for (const panel of load) {
      const geometry = new THREE.BoxGeometry(panel.w, panel.h, panel.d);
      const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({color: panel.color ?? '#a4c8e5'}));
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry),
        new THREE.LineBasicMaterial({color: '#496178'})));
      mesh.position.set(panel.x + panel.w / 2, panel.z + panel.h / 2, panel.y + panel.d / 2);
      boxes.add(mesh);
    }
    const radius = Math.hypot(area.w, area.d, area.h) / 2;
    const verticalHalfFov = THREE.MathUtils.degToRad(camera.fov) / 2;
    const horizontalHalfFov = Math.atan(Math.tan(verticalHalfFov) * camera.aspect);
    const distance = radius / Math.sin(Math.min(verticalHalfFov, horizontalHalfFov)) * (host.clientWidth < 420 ? 1.3 : 1.15);
    controls.target.set(area.w / 2, area.h / 2, area.d / 2);
    camera.position.copy(controls.target).add(new THREE.Vector3(1, .78, 1).setLength(distance));
    controls.update();
    draw();
  }

  return {update, localize() {
    canvas.setAttribute('aria-label', t('3D изглед на транспортната подредба'));
    draw();
  }, dispose() {
    observer.disconnect();
    controls.dispose();
    clear();
    renderer.dispose();
    renderer.forceContextLoss();
    host.replaceChildren();
  }};
}
