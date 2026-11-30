// Minimap HUD: a second, top-down orthographic camera drawn into a corner viewport.
// Same idea as python/minimap.py:
//   - setViewport + setScissor restrict drawing (and clearing) to the corner rectangle
//   - the camera looks straight down with "up" = -Z, so north is up on the map
//   - three.js culls objects outside the camera frustum by itself
//   - icons live on layer 1, which only the minimap camera renders
//   - clicking the map makes the player walk to that spot
import * as THREE from 'three';
import { ICE_PATCHES } from './ice.js?v=park-ice-20261128-4';
import { parkPathGeometry } from './parkPathGeometry.js';

export const SIZE = 220;     // CSS pixels
export const MARGIN = 16;    // CSS pixels from the window corner
export const RANGE = 34;     // show one quarter of the former map area around the player
export const FULL_RANGE = 85;
const ICON_LAYER = 1;
const Y = 100;               // icons stay above the ice and all scenery

export function deliveryStarTexture(color, backdrop = true) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.translate(64, 64);
  if (backdrop) {
    ctx.fillStyle = '#253044';
    ctx.beginPath();
    ctx.arc(0, 0, 54, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + i * Math.PI / 5;
    const radius = i % 2 ? 21 : 47;
    const x = Math.cos(angle) * radius, y = Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.shadowColor = color;
  ctx.shadowBlur = backdrop ? 26 : 8;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = color;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 4;
  ctx.strokeStyle = backdrop ? '#fff9e8' : '#72501f';
  ctx.stroke();
  return new THREE.CanvasTexture(canvas);
}

function icon(geometry, color, order) {
  const m = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;      // lay the flat shape on the ground plane
  m.renderOrder = order;
  m.layers.set(ICON_LAYER);
  return m;
}

function treeShape(size) {         // Three branches and a trunk, pointing along +Y.
  const s = new THREE.Shape();
  s.moveTo(0,size); s.lineTo(-0.35*size,0.45*size); s.lineTo(-0.18*size,0.45*size);
  s.lineTo(-0.55*size,-0.05*size); s.lineTo(-0.30*size,-0.05*size);
  s.lineTo(-0.75*size,-0.55*size); s.lineTo(-0.16*size,-0.55*size);
  s.lineTo(-0.16*size,-0.85*size); s.lineTo(0.16*size,-0.85*size);
  s.lineTo(0.16*size,-0.55*size); s.lineTo(0.75*size,-0.55*size);
  s.lineTo(0.30*size,-0.05*size); s.lineTo(0.55*size,-0.05*size);
  s.lineTo(0.18*size,0.45*size); s.lineTo(0.35*size,0.45*size); s.closePath();
  return new THREE.ShapeGeometry(s);
}
function iceShape(shape) {
  if (shape === 'rectangle' || shape === 'long-rectangle') return new THREE.PlaneGeometry(2, 2);
  if (shape === 'triangle') {
    const triangle = new THREE.Shape();
    triangle.moveTo(0, 1); triangle.lineTo(-1, -1); triangle.lineTo(1, -1); triangle.closePath();
    return new THREE.ShapeGeometry(triangle);
  }
  return new THREE.CircleGeometry(1, 32);
}

export class Minimap {
  constructor(scene) {
    this.scene = scene;
    this.camera = new THREE.OrthographicCamera(-RANGE, RANGE, RANGE, -RANGE, 1, 240);
    this.camera.up.set(0, 0, -1);
    this.camera.layers.enable(ICON_LAYER);
    this.center = new THREE.Vector3();
    this.fullCenter = new THREE.Vector3();
    this.fullRange = FULL_RANGE;
    this.fullHalfSize = new THREE.Vector2(FULL_RANGE, FULL_RANGE);
    this.full = false;
    const s = RANGE * 0.07;          // icon size in metres (about 8 px)
    this.icons = {
      playerBack: icon(treeShape(1.2), 0x102d21, 1000), player: icon(treeShape(1), 0x19e879, 1001),
      ballBack: icon(new THREE.CircleGeometry(s * 0.55, 12), 0x1a1a1a, 20), ball: icon(new THREE.CircleGeometry(s * 0.4, 12), 0xe61a10, 21),
      target: icon(new THREE.RingGeometry(s * 0.45, s * 0.6, 20), 0x33ff66, 19),
    };
    // Ice and delivery sprites use the transparent pass, which follows opaque
    // meshes regardless of renderOrder. Draw the player in that same pass last.
    this.icons.playerBack.material.transparent = true;
    this.icons.player.material.transparent = true;
    const wedgeGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Array(12).fill(0), 3));
    this.wedge = new THREE.LineSegments(wedgeGeo, new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false }));
    this.wedge.renderOrder = 18;
    this.wedge.layers.set(ICON_LAYER);
    this.wedge.frustumCulled = false;
    for (const patch of ICE_PATCHES) {
      if (patch.shape === 'bezier') {
        const path = new THREE.Mesh(parkPathGeometry(patch),new THREE.MeshBasicMaterial({color:patch.color,depthTest:false,depthWrite:false}));
        path.position.y = Y;
        path.layers.set(ICON_LAYER);
        path.renderOrder = 12;
        path.name = 'park-bezier-minimap';
        scene.add(path);
        continue;
      }
      const iceIcon = icon(iceShape(patch.shape), '#cff1fc', 12);
      iceIcon.scale.set(patch.h[0], patch.h[1], 1);
      this.place(iceIcon, { x: patch.c[0], z: patch.c[1] });
      scene.add(iceIcon);
    }
    for (const m of [...Object.values(this.icons), this.wedge]) scene.add(m);
  }

  fitVillage(props) {
    // Exclude the ground, moving villagers and distant light halos from framing.
    const bounds = new THREE.Box3();
    for (const { obj, box } of props) {
      if (!obj.userData.ambient) bounds.union(box);
    }
    if (bounds.isEmpty()) return;
    bounds.getCenter(this.fullCenter).setY(0);
    const size = bounds.getSize(new THREE.Vector3());
    this.fullRange = Math.max(size.x, size.z) / 2 + 2;
    this.fullHalfSize.set(size.x / 2 + 2, size.z / 2 + 2);
  }

  get range() {
    if (!this.full) return RANGE;
    const r = this.rect();
    return Math.max(this.fullHalfSize.x, this.fullHalfSize.y * r.width / r.height);
  }

  get rangeZ() {
    const r = this.rect();
    return this.range * r.height / r.width;
  }

  setDeliveryTargets(targets) {
    for (const marker of this.deliveryMarkers ?? []) this.scene.remove(marker);
    this.deliveryMarkers = targets.map(({ position, texture }) => {
      const marker = new THREE.Sprite(new THREE.SpriteMaterial({
        map: texture, depthTest: false, depthWrite: false, transparent: true,
      }));
      marker.layers.set(ICON_LAYER);
      marker.renderOrder = 25;
      marker.scale.set(6.5, 6.5, 1); // keep delivery stars legible at the closer map zoom
      this.place(marker, position);
      this.scene.add(marker);
      return marker;
    });
  }

  rect() {   // window CSS pixels, origin top-left
    const scale = this.full ? Math.max(0.01, Math.min(1,
      (innerWidth - 2 * MARGIN) / 500, (innerHeight - 2 * MARGIN - 52) / 390)) : 1;
    const width = this.full ? Math.round(500 * scale) : SIZE;
    const height = this.full ? Math.round(390 * scale) : SIZE;
    return { left: innerWidth - MARGIN - width, top: MARGIN, width, height };
  }
  contains(mx, my) {
    const r = this.rect();
    return mx >= r.left && mx < r.left + r.width && my >= r.top && my < r.top + r.height;
  }
  toWorld(mx, my) {          // window pixel inside the map -> point on the ground
    const r = this.rect();
    const u = (mx - r.left) / r.width, v = (my - r.top) / r.height;
    const range = this.range;
    const rangeZ = this.rangeZ;
    return new THREE.Vector3(this.center.x - range + 2 * range * u, 0, this.center.z - rangeZ + 2 * rangeZ * v);
  }

  place(m, p, heading = null) {
    m.position.set(p.x, Y, p.z);
    if (heading !== null) m.rotation.set(-Math.PI / 2, 0, heading + Math.PI);   // shape +Y -> model +Z
  }

  update({ player, ball, walkTarget, mainCamera, camYaw }) {
    this.center.copy(this.full ? this.fullCenter : player.pos).setY(0);
    const range = this.range;
    const rangeZ = this.rangeZ;
    Object.assign(this.camera,{left:-range,right:range,top:rangeZ,bottom:-rangeZ});
    this.camera.updateProjectionMatrix();
    this.camera.position.set(this.center.x, 150, this.center.z);
    this.camera.lookAt(this.center);
    const I = this.icons;
    // Enlarge the full-map tree along with the reference-sized map panel.
    const playerPixels = this.full ? 26 : 18.5;
    const playerScale = 2 * rangeZ / this.rect().height * playerPixels / 1.85;
    I.player.scale.setScalar(playerScale);
    I.playerBack.scale.setScalar(playerScale);
    this.place(I.playerBack, player.pos, player.obj.rotation.y);
    this.place(I.player, player.pos, player.obj.rotation.y);
    const showBall = !ball.held;
    I.ball.visible = I.ballBack.visible = showBall;
    this.place(I.ballBack, ball.pos); this.place(I.ball, ball.pos);
    I.target.visible = walkTarget !== null;
    if (walkTarget) this.place(I.target, walkTarget);
    // what the main camera sees: a wedge of the horizontal field of view
    const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(mainCamera.fov) / 2) * mainCamera.aspect);
    const yaw = camYaw + Math.PI;       // camera forward heading
    const a = this.wedge.geometry.attributes.position;
    [yaw - half, yaw + half].forEach((h, k) => {
      a.setXYZ(2 * k, player.pos.x, Y, player.pos.z);
      a.setXYZ(2 * k + 1, player.pos.x + 12 * Math.sin(h), Y, player.pos.z + 12 * Math.cos(h));
    });
    a.needsUpdate = true;
  }

  render(renderer) {
    const r = this.rect();
    const x = r.left, y = innerHeight - r.top - r.height;   // three.js viewports start at the bottom-left
    const border = 3;
    renderer.setScissorTest(true);
    renderer.setScissor(x - border, y - border, r.width + 2 * border, r.height + 2 * border);
    renderer.setClearColor(0x1f2924, 1);
    renderer.clear();
    renderer.setViewport(x, y, r.width, r.height);
    renderer.setScissor(x, y, r.width, r.height);
    const fog = this.scene.fog;
    this.scene.fog = null;                                // no fog from 80 m above
    renderer.render(this.scene, this.camera);
    this.scene.fog = fog;
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, innerWidth, innerHeight);
  }
}
