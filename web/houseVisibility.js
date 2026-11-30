import * as THREE from 'three';

// Keep normal houses and trees in the opaque pass so they correctly hide ice.
// Separate fade materials avoid changing shader flags while the player moves.
export class HouseVisibility {
  constructor(homes) {
    this.homes = homes.map(home => {
      const isTree = home.obj.name.startsWith('tree');
      const parts = [];
      home.obj.traverse(part => {
        if (!part.isMesh) return;
        const prepare = material => {
          // Retain the original so garland animation and custom snow hooks survive.
          const opaque = isTree ? material.clone() : material;
          opaque.onBeforeCompile = material.onBeforeCompile;
          opaque.customProgramCacheKey = material.customProgramCacheKey;
          opaque.transparent = false;
          opaque.depthTest = opaque.depthWrite = true;
          opaque.opacity = 1;
          const faded = opaque.clone();
          // Material.clone does not copy custom shader hooks (e.g. roof snow).
          faded.onBeforeCompile = opaque.onBeforeCompile;
          faded.customProgramCacheKey = opaque.customProgramCacheKey;
          faded.transparent = true;
          faded.depthWrite = false;
          faded.opacity = 0.12;
          if (isTree) faded.forceSinglePass = true;
          return { opaque, faded };
        };
        const variants = (Array.isArray(part.material) ? part.material : [part.material]).map(prepare);
        const opaque = variants.map(v => v.opaque), faded = variants.map(v => v.faded);
        parts.push({ mesh: part, variants,
          opaque: Array.isArray(part.material) ? opaque : opaque[0],
          faded: Array.isArray(part.material) ? faded : faded[0] });
        // Layered double-sided foliage can shadow itself almost black at close
        // range. Keep its ground shadow while lighting the atlas normally.
        if (isTree) part.receiveShadow = false;
      });
      home.obj.updateWorldMatrix(true, true);
      const state = { ...home, parts, meshes: parts.map(part => part.mesh),
        isTree, faded: false };
      this.setFaded(state, false);
      return state;
    });
    this.ray = new THREE.Ray();
    this.hit = new THREE.Vector3();
    this.surfaceRay = new THREE.Raycaster();
    this.intersections = [];
  }

  setFaded(home, faded) {
    home.faded = faded;
    for (const part of home.parts) part.mesh.material = faded ? part.faded : part.opaque;
  }

  update(camera, position) {
    // Cover the body silhouette: one ray to the head misses a roof over the torso.
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).setY(0).normalize();
    const targets = [0.35, 1.1, 1.8].map(y => position.clone().add(new THREE.Vector3(0, y, 0)));
    targets.push(targets[1].clone().addScaledVector(right, -0.4),
      targets[1].clone().addScaledVector(right, 0.4));
    for (const home of this.homes) {
      for (const part of home.parts) for (const { opaque, faded } of part.variants) {
        faded.emissiveIntensity = opaque.emissiveIntensity;
      }
      const cameraInside = home.box.containsPoint(camera.position);
      const blocked = (!home.isTree && cameraInside) || targets.some(target => {
        this.ray.set(camera.position, target.clone().sub(camera.position).normalize());
        const hit = this.ray.intersectBox(home.box, this.hit);
        const distance = target.distanceTo(camera.position);
        if (!cameraInside && (hit === null || hit.distanceTo(camera.position) >= distance)) return false;
        if (!home.isTree) return true;
        // A tree's box includes gaps between branches. Fade only when a visible
        // trunk/branch surface lies strictly between the camera and the player.
        this.surfaceRay.ray.copy(this.ray);
        this.surfaceRay.near = 0.001;
        this.surfaceRay.far = Math.max(0, distance - 0.05);
        this.intersections.length = 0;
        this.surfaceRay.intersectObjects(home.meshes, false, this.intersections);
        return this.intersections.length > 0;
      });
      if (home.faded !== blocked) this.setFaded(home, blocked);
    }
  }

  withOpaqueHouses(render) {
    const faded = this.homes.filter(home => home.faded);
    for (const home of faded) this.setFaded(home, false);
    try { return render(); }
    finally { for (const home of faded) this.setFaded(home, true); }
  }

  async warmup(renderer, scene, camera) {
    // Compile both render passes before enabling the start button.
    const faded = this.homes.map(home => home.faded);
    try {
      for (const home of this.homes) this.setFaded(home, false);
      await renderer.compileAsync(scene, camera);
      for (const home of this.homes) this.setFaded(home, true);
      await renderer.compileAsync(scene, camera);
    } finally {
      this.homes.forEach((home, i) => this.setFaded(home, faded[i]));
    }
  }
}
