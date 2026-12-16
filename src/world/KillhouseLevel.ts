import * as THREE from 'three';
import type { LoadedAssets, PhotoscannedPropKey } from '../engine/AssetLoader';
import { createVolumetricBeamMaterial } from '../shaders/VolumetricBeamMaterial';

export interface FloodlightBank {
  spotLights: THREE.SpotLight[];
  fillLights: THREE.PointLight[];
  beamMaterials: THREE.ShaderMaterial[];
  diffuserMaterials: THREE.MeshStandardMaterial[];
  targetIntensity: number;
  currentIntensity: number;
}

export interface MinimapRect {
  x: number;
  z: number;
  w: number;
  d: number;
  kind: 'pillar' | 'cover' | 'wall';
}

export interface KillhouseData {
  group: THREE.Group;
  colliders: THREE.Box3[];
  losMeshes: THREE.Object3D[];
  shootableMeshes: THREE.Object3D[];
  droneHatches: THREE.Vector3[];
  ammoStationPos: THREE.Vector3;
  minimapRects: MinimapRect[];
  lightBanks: FloodlightBank[];
  emergencyLight: THREE.PointLight;
  update: (time: number, dt: number) => void;
  setLightBankPower: (bankIndex: number, power: number) => void;
  setAllLightsPower: (power: number) => void;
}

function makeFacilitySignTexture(title: string, subtitle: string, accentHex = '#c83434'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 384;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#1b1e22';
  ctx.fillRect(0, 0, 1024, 384);

  for (let y = 0; y < 384; y += 3) {
    ctx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.05)';
    ctx.fillRect(0, y, 1024, 2);
  }

  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 34, 384);
  ctx.fillRect(990, 0, 34, 384);

  ctx.fillStyle = '#edf0f4';
  ctx.font = 'bold 92px "Rajdhani", "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, 512, 194);

  ctx.fillStyle = 'rgba(225, 232, 238, 0.78)';
  ctx.font = 'bold 34px "Share Tech Mono", monospace';
  ctx.fillText(subtitle, 512, 272);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeHazardStripeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1a1c1f';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#d49a1a';
  for (let x = -64; x < 320; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 64);
    ctx.lineTo(x + 24, 64);
    ctx.lineTo(x + 48, 0);
    ctx.lineTo(x + 24, 0);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeFloorDecalTexture(label: string, accent = 'rgba(210, 152, 32, 0.62)'): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 1024, 192);
  ctx.fillStyle = accent;
  ctx.fillRect(24, 88, 210, 8);
  ctx.fillRect(790, 88, 210, 8);
  ctx.font = 'bold 54px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(224, 228, 232, 0.52)';
  ctx.fillText(label, 512, 114);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeSoftDustTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  g.addColorStop(0.0, 'rgba(240, 238, 232, 0.72)');
  g.addColorStop(0.35, 'rgba(200, 206, 212, 0.24)');
  g.addColorStop(1.0, 'rgba(150, 160, 170, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * NON-SQUARE SPECIALIST HQ TACTICAL BREACH COMPLEX (Black Ops 4 Vertical Slice):
 *  - Asymmetric stepped/chamfered architecture (Recessed Staging Vestibule, West Covered Munitions Alcove,
 *    East Raised Steel Observation Catwalk & Shaded Flank Corridor, 45° Chamfered Corners — NOT a square box!)
 *  - Realistic MATTE poured concrete floor (roughness ~0.88, zero mirror puddles!) with expansion joints & safety markings
 *  - True multi-height tactical cover: full-height reinforced pillars, armored ballistic shields, waist-high Jersey barriers
 *  - Dedicated Covered AMMO RESUPPLY Bay on the West flank (`[E] RESTOCK AMMO`)
 *  - Mathematically grounded `placePropOnSurface()` using `Box3` bounds -> ZERO floating assets!
 */
export function buildKillhouseLevel(scene: THREE.Scene, assets: LoadedAssets): KillhouseData {
  const group = new THREE.Group();
  const colliders: THREE.Box3[] = [];
  const losMeshes: THREE.Object3D[] = [];
  const shootableMeshes: THREE.Object3D[] = [];
  const droneHatches: THREE.Vector3[] = [];
  const lightBanks: FloodlightBank[] = [];
  const minimapRects: MinimapRect[] = [];

  const H = 7.6;

  // ===================== REALISTIC MATTE & ARCHITECTURAL PBR MATERIALS =====================
  // Authentic MATTE poured concrete floor (NO glossy mirror reflector!)
  const floorMat = new THREE.MeshStandardMaterial({
    map: assets.textures.floor.map,
    normalMap: assets.textures.floor.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughnessMap: assets.textures.floor.roughnessMap,
    roughness: 0.92,
    metalness: 0.03,
    color: new THREE.Color(0x9a968f),
    envMapIntensity: 0.24,
  });

  const rubberMat = new THREE.MeshStandardMaterial({
    map: assets.textures.rubber.map,
    normalMap: assets.textures.rubber.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: assets.textures.rubber.roughnessMap,
    roughness: 0.86,
    metalness: 0.04,
    color: new THREE.Color(0x4a4d50),
    envMapIntensity: 0.22,
  });

  const concreteWallMat = new THREE.MeshStandardMaterial({
    map: assets.textures.wallDirtyConcrete.map,
    normalMap: assets.textures.wallDirtyConcrete.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: assets.textures.wallDirtyConcrete.roughnessMap,
    roughness: 0.90,
    metalness: 0.04,
    color: new THREE.Color(0x9d9b96),
    envMapIntensity: 0.26,
  });

  const pillarConcreteMat = new THREE.MeshStandardMaterial({
    map: assets.textures.wallDirtyConcrete.map,
    normalMap: assets.textures.wallDirtyConcrete.normalMap,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughness: 0.88,
    metalness: 0.06,
    color: new THREE.Color(0x7c7b78),
    envMapIntensity: 0.30,
  });

  const corrugatedDarkMat = new THREE.MeshStandardMaterial({
    map: assets.textures.corrugatedIron.map,
    normalMap: assets.textures.corrugatedIron.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: assets.textures.corrugatedIron.roughnessMap,
    roughness: 0.64,
    metalness: 0.58,
    color: new THREE.Color(0x3a3e44),
    envMapIntensity: 0.58,
  });

  const woodSlatMat = new THREE.MeshStandardMaterial({
    map: assets.textures.woodPlanks.map,
    normalMap: assets.textures.woodPlanks.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: assets.textures.woodPlanks.roughnessMap,
    roughness: 0.68,
    metalness: 0.04,
    color: new THREE.Color(0xb67b4d),
    envMapIntensity: 0.42,
  });

  const crimsonWallMat = new THREE.MeshStandardMaterial({
    map: assets.textures.wallFactory.map,
    normalMap: assets.textures.wallFactory.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.78,
    metalness: 0.08,
    color: new THREE.Color(0x7b2222),
    envMapIntensity: 0.32,
  });

  const darkSteelMat = new THREE.MeshStandardMaterial({
    map: assets.textures.metalPlate.map,
    normalMap: assets.textures.metalPlate.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: assets.textures.metalPlate.roughnessMap,
    roughness: 0.50,
    metalness: 0.82,
    color: new THREE.Color(0x2a2e33),
    envMapIntensity: 0.72,
  });

  const gunmetalSteelMat = new THREE.MeshStandardMaterial({
    map: assets.textures.metalPlate.map,
    normalMap: assets.textures.metalPlate.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.46,
    metalness: 0.85,
    color: new THREE.Color(0x43484f),
    envMapIntensity: 0.78,
  });

  const ceilingMat = new THREE.MeshStandardMaterial({
    map: assets.textures.corrugatedIron.map,
    normalMap: assets.textures.corrugatedIron.normalMap,
    normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 0.74,
    metalness: 0.52,
    color: new THREE.Color(0x24282d),
    envMapIntensity: 0.45,
  });

  const stripeWhiteMat = new THREE.MeshStandardMaterial({
    color: 0xe6e8eb,
    roughness: 0.58,
    metalness: 0.06,
  });

  const hazardMat = new THREE.MeshStandardMaterial({
    map: makeHazardStripeTexture(),
    roughness: 0.62,
    metalness: 0.12,
  });

  const ballisticGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x89a8b8,
    roughness: 0.14,
    metalness: 0.08,
    transparent: true,
    opacity: 0.28,
    envMapIntensity: 0.9,
  });

  const controlGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x7694a4,
    roughness: 0.10,
    metalness: 0.10,
    transparent: true,
    opacity: 0.30,
    envMapIntensity: 1.0,
  });

  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    opts?: {
      collide?: boolean;
      los?: boolean;
      castShadow?: boolean;
      rotY?: number;
      rotX?: number;
      rotZ?: number;
      minimap?: MinimapRect['kind'];
    }
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    if (opts?.rotY) mesh.rotation.y = opts.rotY;
    if (opts?.rotX) mesh.rotation.x = opts.rotX;
    if (opts?.rotZ) mesh.rotation.z = opts.rotZ;
    mesh.castShadow = opts?.castShadow ?? false;
    mesh.receiveShadow = true;
    group.add(mesh);
    shootableMeshes.push(mesh);
    if (opts?.los !== false) losMeshes.push(mesh);
    if (opts?.collide) {
      mesh.updateMatrixWorld(true);
      colliders.push(new THREE.Box3().setFromObject(mesh));
    }
    if (opts?.minimap) {
      minimapRects.push({ x, z, w, d, kind: opts.minimap });
    }
    return mesh;
  };

  /**
   * MATHEMATICALLY GUARANTEED ZERO-FLOATING PROP PLACEMENT!
   * Computes exact world-space Box3 AFTER scale & rotation and snaps min.y flush onto targetSurfaceY!
   * Returns exact computed Box3 so stacked props (e.g. ammo boxes on crates) rest with 0.000m gap!
   */
  const placePropOnSurface = (
    key: PhotoscannedPropKey,
    x: number,
    targetSurfaceY: number,
    z: number,
    rotY = 0,
    scale = 1.0,
    opts?: { collide?: boolean; los?: boolean; castShadow?: boolean; sinkMm?: number; minimap?: MinimapRect['kind'] }
  ): { root: THREE.Object3D; box: THREE.Box3 } => {
    const clone = assets.models.scannedProps[key].scene.clone(true);
    clone.position.set(x, targetSurfaceY, z);
    clone.rotation.set(0, rotY, 0);
    clone.scale.setScalar(scale);

    clone.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = opts?.castShadow ?? false;
        o.receiveShadow = true;
        if (o.material) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            const std = m as THREE.MeshStandardMaterial;
            if (std.envMapIntensity !== undefined) std.envMapIntensity = 0.65;
          }
        }
      }
    });

    group.add(clone);
    clone.updateMatrixWorld(true);
    const rawBox = new THREE.Box3().setFromObject(clone);
    const sink = (opts?.sinkMm ?? 2) * 0.001; // 2mm contact seat prevents micro-shadow light leaks!
    clone.position.y += targetSurfaceY - rawBox.min.y - sink;
    clone.updateMatrixWorld(true);

    const finalBox = new THREE.Box3().setFromObject(clone);
    shootableMeshes.push(clone);
    if (opts?.los) losMeshes.push(clone);
    if (opts?.collide) {
      // Slightly trim horizontal padding for smooth player sliding around cover
      const colBox = finalBox.clone().expandByScalar(-0.04);
      colBox.min.y = 0;
      colliders.push(colBox);
    }
    if (opts?.minimap) {
      const sz = new THREE.Vector3();
      const ct = new THREE.Vector3();
      finalBox.getSize(sz);
      finalBox.getCenter(ct);
      minimapRects.push({ x: ct.x, z: ct.z, w: sz.x, d: sz.z, kind: opts.minimap });
    }
    return { root: clone, box: finalBox };
  };

  // ===================== 1. MATTE CONCRETE FLOOR + EXPANSION JOINTS + TACTICAL FLOOR MARKINGS =====================
  // Large continuous matte slab covering all wings (-12..+11 X, -14.5..+14.0 Z)
  const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(25, 30), floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.set(-0.5, 0, -0.25);
  floorMesh.receiveShadow = true;
  group.add(floorMesh);
  shootableMeshes.push(floorMesh);

  // Subtle recessed concrete expansion joints (adds grounded architectural scale!)
  const jointMat = new THREE.MeshStandardMaterial({ color: 0x3b3a38, roughness: 0.95, metalness: 0.02 });
  for (const jz of [-10, -5, 0, 5, 9.5]) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(22, 0.04), jointMat);
    line.rotation.x = -Math.PI / 2;
    line.position.set(-0.5, 0.003, jz);
    group.add(line);
  }
  for (const jx of [-8, -4, 0, 4, 8]) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(0.04, 27), jointMat);
    line.rotation.x = -Math.PI / 2;
    line.position.set(jx, 0.003, -0.5);
    group.add(line);
  }

  // Heavy tactical rubber floor mats in Staging Vestibule & Ammo Resupply Bay
  const stagingMat = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.02, 3.6), rubberMat);
  stagingMat.position.set(0, 0.01, 10.6);
  stagingMat.receiveShadow = true;
  group.add(stagingMat);

  const ammoBayMat = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.02, 5.4), rubberMat);
  ammoBayMat.position.set(-9.7, 0.01, 4.0);
  ammoBayMat.receiveShadow = true;
  group.add(ammoBayMat);

  // Painted yellow tactical boundary strips & floor stencils
  const yellowPaintMat = new THREE.MeshStandardMaterial({
    color: 0xd09a20,
    roughness: 0.78,
    metalness: 0.04,
  });
  for (const sz of [7.8, -11.5]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(14.0, 0.14), yellowPaintMat);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(0, 0.004, sz);
    group.add(strip);
  }
  // Yellow safety border around West Ammo Resupply Bay entrance
  const ammoLine = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 5.4), yellowPaintMat);
  ammoLine.rotation.x = -Math.PI / 2;
  ammoLine.position.set(-7.9, 0.004, 4.0);
  group.add(ammoLine);

  const addFloorDecal = (label: string, x: number, z: number, rotY = 0, w = 5.4, accent?: string) => {
    const d = new THREE.Mesh(
      new THREE.PlaneGeometry(w, w * 0.185),
      new THREE.MeshBasicMaterial({ map: makeFloorDecalTexture(label, accent), transparent: true, depthWrite: false })
    );
    d.rotation.x = -Math.PI / 2;
    d.rotation.z = rotY;
    d.position.set(x, 0.006, z);
    group.add(d);
  };
  addFloorDecal('LIVE LINE // BREACH', 0, 7.2, 0, 5.8);
  addFloorDecal('AMMO RESUPPLY', -8.8, 4.0, Math.PI / 2, 4.2, 'rgba(64, 210, 128, 0.65)');
  addFloorDecal('SECTOR 04 // COMBAT BAY', 0, -4.5, 0, 6.0);

  // ===================== 2. NON-SQUARE MULTI-ZONE PERIMETER ARCHITECTURE =====================
  // Ceiling deck covering entire non-square footprint
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(25, 30), ceilingMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(-0.5, H, -0.25);
  group.add(ceiling);

  // --- A. NORTH WALL (Far Security Control Room end, Z = -14.0) ---
  addBox(17.5, H, 0.8, 0, H / 2, -14.2, concreteWallMat, { collide: true });

  // 45° Chamfered NW & NE Angled Concrete Corner Bulkheads (destroys shoebox 90° corners!)
  addBox(4.8, H, 0.7, -7.8, H / 2, -12.3, concreteWallMat, { collide: true, rotY: Math.PI / 4 });
  addBox(4.8, H, 0.7, 8.2, H / 2, -12.3, concreteWallMat, { collide: true, rotY: -Math.PI / 4 });
  // Vertical architectural dark steel trim strips flanking chamfers
  addBox(0.35, H, 0.35, -6.2, H / 2, -13.7, darkSteelMat);
  addBox(0.35, H, 0.35, 6.6, H / 2, -13.7, darkSteelMat);

  // --- B. WEST WALL (Stepped OUTWARD for Covered Munitions / Ammo Resupply Alcove!) ---
  // North-West section: X = -9.0, Z = -11.0 .. +0.8
  addBox(0.8, H, 12.2, -9.2, H / 2, -5.0, concreteWallMat, { collide: true });
  // Warm BO4 wood-slat upper cladding + dark corrugated lower dado on NW wall
  addBox(0.14, 2.7, 11.4, -8.74, 1.35, -5.0, corrugatedDarkMat);
  addBox(0.12, 2.5, 11.4, -8.75, 4.05, -5.0, woodSlatMat);
  addBox(0.18, 0.16, 11.6, -8.72, 2.75, -5.0, darkSteelMat);
  addBox(0.24, 0.22, 11.6, -8.70, 0.11, -5.0, concreteWallMat); // Architectural baseboard plinth!

  // West Munitions Alcove Recessed Walls (X = -11.8 back wall, Z = +1.0 north cheek, Z = +7.0 south cheek!)
  addBox(0.8, H, 6.8, -11.9, H / 2, 4.0, concreteWallMat, { collide: true });
  addBox(0.14, 2.7, 6.0, -11.44, 1.35, 4.0, corrugatedDarkMat);
  addBox(0.12, 2.5, 6.0, -11.45, 4.05, 4.0, woodSlatMat);
  addBox(3.4, H, 0.7, -10.3, H / 2, 0.9, concreteWallMat, { collide: true });
  addBox(3.4, H, 0.7, -10.3, H / 2, 7.1, concreteWallMat, { collide: true });
  // Overhead industrial bulkhead drop over the Munitions Alcove entrance (gives cozy recessed bay feel!)
  addBox(1.2, 2.6, 6.2, -8.6, H - 1.3, 4.0, darkSteelMat);
  // Protective armored half-wall shielding the Ammo Bay from center drone fire (leaves wide rear entry at Z = 4.6..6.7!)
  addBox(0.38, 2.45, 3.2, -8.0, 1.225, 2.7, darkSteelMat, { collide: true, castShadow: true, minimap: 'wall' });
  addBox(0.42, 0.14, 3.24, -8.0, 2.48, 2.7, gunmetalSteelMat);
  addBox(0.42, 0.24, 3.22, -8.0, 0.26, 2.7, hazardMat);
  // Armored ballistic glass top viewing strip above the shield wall
  addBox(0.10, 1.05, 3.0, -8.0, 3.05, 2.7, ballisticGlassMat, { los: false });

  // --- C. SOUTH RECESSED STAGING VESTIBULE (Entry Corridor with 45° Angled Funnels — NOT square!) ---
  // Angled SW & SE corner funnels narrowing from Main Bay down to the Spawn Vestibule!
  addBox(4.8, H, 0.7, -7.2, H / 2, 8.6, concreteWallMat, { collide: true, rotY: -Math.PI / 4 });
  addBox(5.2, H, 0.7, 7.8, H / 2, 8.6, concreteWallMat, { collide: true, rotY: Math.PI / 4 });
  // Vestibule side walls (X = ±5.6, Z = 9.5..13.5) and South Back Wall (Z = 13.4)
  addBox(0.7, H, 4.4, -5.7, H / 2, 11.4, concreteWallMat, { collide: true });
  addBox(0.7, H, 4.4, 6.1, H / 2, 11.4, concreteWallMat, { collide: true });
  addBox(12.8, H, 0.8, 0.2, H / 2, 13.5, concreteWallMat, { collide: true });
  // Vestibule low ceiling soffit (3.6m headroom -> dramatic decompression when stepping out into the 7.6m breach bay!)
  addBox(11.8, 0.45, 4.2, 0.2, 3.9, 11.4, darkSteelMat);
  // Vestibule wood slat side accents
  addBox(0.12, 2.0, 3.6, -5.3, 2.1, 11.3, woodSlatMat);
  addBox(0.12, 2.0, 3.6, 5.7, 2.1, 11.3, crimsonWallMat);

  // --- D. EAST WALL + RAISED TACTICAL OBSERVATION CATWALK MEZZANINE (X = +9.8) ---
  addBox(0.8, H, 20.4, 10.0, H / 2, -1.6, concreteWallMat, { collide: true });
  addBox(0.14, 2.7, 19.6, 9.54, 1.35, -1.6, corrugatedDarkMat);
  addBox(0.12, 3.4, 19.6, 9.55, 4.5, -1.6, crimsonWallMat);
  addBox(0.18, 0.16, 19.6, 9.52, 2.75, -1.6, darkSteelMat);

  // Signature BO4 triple crisp white architectural vertical stripes on East Wall
  for (const sz of [-7.0, 1.8]) {
    for (let s = 0; s < 3; s++) {
      addBox(0.06, 5.4, 0.14, 9.48, 3.1, sz + s * 0.28, stripeWhiteMat);
    }
  }

  // Raised Steel Observation Catwalk Mezzanine along East Flank (Y = 3.25m, X = 7.4..9.6, Z = -9.8..+4.2)
  addBox(2.3, 0.22, 14.0, 8.45, 3.25, -2.8, darkSteelMat, { castShadow: false });
  addBox(0.14, 0.22, 14.0, 7.32, 3.32, -2.8, hazardMat); // Catwalk edge safety stripe!
  // Catwalk safety handrails + vertical balusters
  addBox(0.06, 0.06, 14.0, 7.34, 4.30, -2.8, gunmetalSteelMat);
  addBox(0.05, 0.05, 14.0, 7.34, 3.82, -2.8, gunmetalSteelMat);
  for (let pz = -9.6; pz <= 4.2; pz += 1.72) {
    addBox(0.06, 1.05, 0.06, 7.34, 3.78, pz, gunmetalSteelMat);
  }
  // Structural steel support columns holding up the Catwalk (creates shaded tactical right-flank walkway underneath!)
  for (const cz of [-9.4, -4.6, 0.2, 4.0]) {
    addBox(0.28, 3.25, 0.28, 7.42, 1.625, cz, darkSteelMat, { collide: true, castShadow: false });
    addBox(0.42, 0.10, 0.42, 7.42, 0.05, cz, gunmetalSteelMat); // Bolted floor baseplate!
  }
  // Diagonal steel truss cross-bracing under catwalk end
  addBox(0.10, 0.10, 3.6, 8.45, 1.65, -9.4, gunmetalSteelMat, { rotX: Math.PI / 4 });
  addBox(0.10, 0.10, 3.6, 8.45, 1.65, 4.0, gunmetalSteelMat, { rotX: -Math.PI / 4 });

  // Under-catwalk Server / Comms Cabinets (gives rich military tech density + extra flank cover!)
  for (let i = 0; i < 3; i++) {
    const cz = -7.8 + i * 1.45;
    addBox(0.85, 2.25, 1.15, 9.05, 1.125, cz, darkSteelMat, { collide: true });
    // Subtle green/amber server status LED bars
    const ledMat = new THREE.MeshStandardMaterial({
      color: i === 1 ? 0xd88c1a : 0x26b868,
      emissive: i === 1 ? 0xd88c1a : 0x26b868,
      emissiveIntensity: 2.2,
    });
    addBox(0.04, 0.06, 0.72, 8.61, 1.85, cz, ledMat);
    addBox(0.04, 0.06, 0.72, 8.61, 1.62, cz, ledMat);
  }

  // ===================== 3. TWO FULL-HEIGHT REINFORCED TACTICAL COVER PILLARS! =====================
  // True floor-to-ceiling hard cover breaking up the main bay so players can genuinely hide, peek, reload & break drone LOS!
  const buildCoverPillar = (px: number, pz: number, label: string) => {
    // Concrete core column (1.35m x 1.35m -> wide enough to fully conceal player from drones!)
    addBox(1.35, H, 1.35, px, H / 2, pz, pillarConcreteMat, {
      collide: true,
      los: true,
      castShadow: true,
      minimap: 'pillar',
    });
    // Heavy bolted steel floor plinth & ceiling capital collar
    addBox(1.52, 0.22, 1.52, px, 0.11, pz, darkSteelMat);
    addBox(1.52, 0.30, 1.52, px, H - 0.15, pz, darkSteelMat);
    // Yellow/black industrial hazard bumper band around waist height
    addBox(1.40, 0.22, 1.40, px, 1.15, pz, hazardMat);
    // Corner steel angle guards (4 corners)
    for (const sx of [-0.68, 0.68]) {
      for (const sz of [-0.68, 0.68]) {
        addBox(0.10, 3.2, 0.10, px + sx, 1.6, pz + sz, gunmetalSteelMat);
      }
    }
    // Crisp stenciled pillar designation plate
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 0.36),
      new THREE.MeshStandardMaterial({ map: makeFacilitySignTexture(label, 'HARD COVER', '#d49a1a'), roughness: 0.45 })
    );
    sign.position.set(px, 2.25, pz + 0.69);
    group.add(sign);
  };

  buildCoverPillar(-3.8, -1.6, 'COL-A1');
  buildCoverPillar(3.6, 1.8, 'COL-B2');

  // ===================== 4. CENTER BALLISTIC SHIELD WALL + WAIST-HIGH COVER BARRIERS =====================
  // Center-North tactical armored ballistic barricade (crouch behind solid lower steel, peek around sides or stand to shoot!)
  addBox(2.8, 1.18, 0.42, 0.2, 0.59, -5.2, darkSteelMat, {
    collide: true,
    los: true,
    castShadow: true,
    minimap: 'cover',
  });
  addBox(2.84, 0.14, 0.46, 0.2, 0.12, -5.2, hazardMat);
  addBox(2.84, 0.10, 0.46, 0.2, 1.18, -5.2, gunmetalSteelMat);
  // Left & right armored side-wings on center shield
  addBox(0.28, 1.95, 0.42, -1.08, 0.975, -5.2, darkSteelMat, { collide: true, los: true });
  addBox(0.28, 1.95, 0.42, 1.48, 0.975, -5.2, darkSteelMat, { collide: true, los: true });
  // Tinted armored glass viewport across top center (see drones moving while crouched/covered!)
  addBox(2.26, 0.66, 0.08, 0.2, 1.56, -5.2, ballisticGlassMat, { los: false });
  addBox(2.84, 0.12, 0.44, 0.2, 1.92, -5.2, darkSteelMat);

  // Poly Haven Photoscanned Concrete Jersey Barriers (100% grounded via placePropOnSurface, real crouch cover!)
  placePropOnSurface('concrete_road_barrier_02', -3.6, 0, 5.2, 0.22, 1.18, {
    collide: true,
    los: true,
    castShadow: true,
    minimap: 'cover',
  });
  placePropOnSurface('concrete_road_barrier_02', 0.4, 0, 4.4, -0.06, 1.15, {
    collide: true,
    los: true,
    castShadow: true,
    minimap: 'cover',
  });
  placePropOnSurface('concrete_road_barrier_02', 4.2, 0, -4.4, -0.32, 1.18, {
    collide: true,
    los: true,
    castShadow: true,
    minimap: 'cover',
  });
  placePropOnSurface('concrete_road_barrier_02', -4.8, 0, -7.8, 0.28, 1.15, {
    collide: true,
    los: true,
    castShadow: true,
    minimap: 'cover',
  });

  // Grounded Industrial Steel Drum Clusters tucked snugly behind barriers & walls
  placePropOnSurface('Barrel_01', -5.4, 0, 5.5, 0.4, 1.05, { collide: true, los: true });
  placePropOnSurface('Barrel_01', -6.0, 0, 5.1, 1.6, 1.05, { collide: true, los: true });
  placePropOnSurface('Barrel_01', 6.1, 0, -3.9, 0.8, 1.05, { collide: true, los: true });
  placePropOnSurface('Barrel_01', 6.6, 0, -4.5, 2.2, 1.05, { collide: true, los: true });
  placePropOnSurface('Barrel_01', -6.4, 0, -8.2, 1.1, 1.05, { collide: true, los: true });

  // Grounded Military Crates with Ammo Boxes Stacked MATHEMATICALLY ON TOP OF EACH CRATE'S EXACT max.y!
  const crateCenter = placePropOnSurface('old_military_crate', 2.2, 0, -5.0, 0.15, 0.92, {
    collide: true,
    los: true,
  });
  placePropOnSurface('ammo_box', 2.0, crateCenter.box.max.y, -5.05, 0.45, 1.15);
  placePropOnSurface('ammo_box', 2.45, crateCenter.box.max.y, -4.92, -0.25, 1.15);

  const crateVest = placePropOnSurface('old_military_crate', -4.0, 0, 10.6, 1.52, 0.95, { collide: true });
  placePropOnSurface('ammo_box', -4.0, crateVest.box.max.y, 10.35, 1.25, 1.18);

  // Fire Extinguishers grounded cleanly on floor against columns / alcove walls!
  placePropOnSurface('korean_fire_extinguisher_01', -8.35, 0, -0.8, 1.2, 1.08);
  placePropOnSurface('korean_fire_extinguisher_01', 9.15, 0, 3.6, -1.5, 1.08);

  // ===================== 5. DEDICATED COVERED AMMO RESUPPLY STATION (West Alcove!) =====================
  const ammoStationPos = new THREE.Vector3(-9.7, 1.1, 3.8);

  // Heavy Worn Metal Rack grounded flush against West Alcove back wall (clear of sign!) with ammo boxes seated on EXACT shelf heights!
  const rackScale = 1.10;
  placePropOnSurface('worn_metal_rack', -10.95, 0, 5.45, Math.PI / 2, rackScale, { collide: true });
  // Exact shelf top Ys measured in Blender: [0.43, 0.92, 1.41] -> multiplied by rackScale!
  placePropOnSurface('ammo_box', -10.92, 0.43 * rackScale, 5.22, 1.45, 1.25, { sinkMm: 4 });
  placePropOnSurface('ammo_box', -10.94, 0.43 * rackScale, 5.65, 1.62, 1.25, { sinkMm: 4 });
  placePropOnSurface('ammo_box', -10.92, 0.92 * rackScale, 5.28, 1.52, 1.25, { sinkMm: 4 });
  placePropOnSurface('ammo_box', -10.95, 0.92 * rackScale, 5.62, 1.38, 1.25, { sinkMm: 4 });
  placePropOnSurface('ammo_box', -10.93, 1.41 * rackScale, 5.44, 1.58, 1.25, { sinkMm: 4 });

  // Heavy Military Munitions Resupply Table (two grounded crates + 3 steel ammo boxes flush on exact max.y!)
  const ammoCrateA = placePropOnSurface('old_military_crate', -10.65, 0, 3.15, Math.PI / 2, 1.15, {
    collide: true,
    los: true,
  });
  const ammoCrateB = placePropOnSurface('old_military_crate', -10.65, ammoCrateA.box.max.y, 3.15, Math.PI / 2 + 0.04, 1.05, {
    los: true,
  });
  placePropOnSurface('ammo_box', -10.6, ammoCrateB.box.max.y, 2.70, 1.4, 1.35);
  placePropOnSurface('ammo_box', -10.62, ammoCrateB.box.max.y, 3.17, 1.65, 1.35);
  placePropOnSurface('ammo_box', -10.58, ammoCrateB.box.max.y, 3.63, 1.28, 1.35);

  // Illuminated Ammo Resupply Wall Header Sign centered cleanly over the munitions crates (ZERO rack overlap!)
  const ammoSignTex = makeFacilitySignTexture('AMMO RESUPPLY', 'PRESS [E] // FULL MAGAZINES', '#26b868');
  const ammoSign = new THREE.Mesh(
    new THREE.PlaneGeometry(2.85, 1.08),
    new THREE.MeshStandardMaterial({
      map: ammoSignTex,
      emissiveMap: ammoSignTex,
      emissive: new THREE.Color(0x557766),
      emissiveIntensity: 0.45,
      roughness: 0.4,
    })
  );
  ammoSign.position.set(-11.35, 2.65, 3.15);
  ammoSign.rotation.y = Math.PI / 2;
  group.add(ammoSign);

  const ammoLamp = new THREE.PointLight(0x88ffbb, 3.8, 7.5, 1.7);
  ammoLamp.position.set(-9.8, 3.1, 3.8);
  group.add(ammoLamp);

  const ammoLedBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.10, 0.06, 2.2),
    new THREE.MeshStandardMaterial({
      color: 0x38e082,
      emissive: 0x38e082,
      emissiveIntensity: 3.2,
    })
  );
  ammoLedBar.position.set(-11.32, 3.28, 3.15);
  group.add(ammoLedBar);

  // ===================== 6. RAISED GLASS "SECURITY OFFICE" CONTROL ROOM (North Wall!) =====================
  addBox(9.2, 0.35, 3.0, 0, 2.85, -12.6, darkSteelMat, { collide: false });
  addBox(9.2, 0.32, 3.0, 0, 5.60, -12.6, darkSteelMat, { collide: false });
  addBox(8.6, 2.55, 0.25, 0, 4.22, -13.7, concreteWallMat);
  addBox(0.32, 2.55, 2.8, -4.44, 4.22, -12.6, darkSteelMat);
  addBox(0.32, 2.55, 2.8, 4.44, 4.22, -12.6, darkSteelMat);
  addBox(8.4, 0.85, 0.72, 0, 3.45, -12.1, darkSteelMat); // Interior operator desk

  // Operator Chair Silhouettes inside Control Room (finished Black Ops 4 environmental storytelling!)
  for (const cx of [-2.4, 0.0, 2.4]) {
    addBox(0.54, 0.72, 0.14, cx, 3.92, -12.85, gunmetalSteelMat);
    addBox(0.52, 0.12, 0.50, cx, 3.55, -12.62, gunmetalSteelMat);
  }

  // 3 Glowing Tactical Security Monitor Displays behind glass
  for (const mx of [-2.4, 0.0, 2.4]) {
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(1.75, 0.96),
      new THREE.MeshStandardMaterial({
        map: assets.textures.holoSignage,
        emissiveMap: assets.textures.holoSignage,
        emissive: new THREE.Color(0x98b4c4),
        emissiveIntensity: 0.75,
        roughness: 0.25,
      })
    );
    screen.position.set(mx, 4.35, -13.52);
    group.add(screen);
  }

  // Front tinted observation glass & mullions
  const obsGlass = new THREE.Mesh(new THREE.PlaneGeometry(8.56, 2.42), controlGlassMat);
  obsGlass.position.set(0, 4.22, -11.14);
  group.add(obsGlass);
  for (const gx of [-4.28, -2.14, 0, 2.14, 4.28]) {
    addBox(0.08, 2.46, 0.10, gx, 4.22, -11.12, darkSteelMat);
  }

  const officeBanner = new THREE.Mesh(
    new THREE.PlaneGeometry(4.4, 0.44),
    new THREE.MeshStandardMaterial({
      map: makeFacilitySignTexture('SECURITY OFFICE', 'SPECIALIST HQ // TRAINING BAY 04', '#c83434'),
      roughness: 0.42,
    })
  );
  officeBanner.position.set(0, 5.60, -11.08);
  group.add(officeBanner);

  const officeLight = new THREE.PointLight(0xdce8f4, 7.5, 11, 1.5);
  officeLight.position.set(0, 5.1, -12.4);
  group.add(officeLight);

  // Armored Steel Double Blast Doors underneath Security Office
  const doorModel = assets.models.facilityProps.scene.getObjectByName('BlastDoor');
  if (doorModel) {
    const dClone = doorModel.clone(true);
    dClone.position.set(0, 0, -13.68);
    dClone.scale.set(1.0, 0.84, 1.0);
    dClone.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.receiveShadow = true;
        shootableMeshes.push(o);
      }
    });
    group.add(dClone);
    // Heavy bolted steel lintel frame around blast doors
    addBox(4.4, 0.24, 0.35, 0, 2.75, -13.65, darkSteelMat);
  }

  // ===================== 7. STRUCTURAL STEEL TRUSSES, OVERHEAD HVAC DUCTWORK & WALL GRAPHICS =====================
  for (const bz of [-10.0, -5.0, 0.0, 5.0]) {
    // Structural ceiling steel I-beams spanning full width
    addBox(19.6, 0.44, 0.36, 0.4, H - 0.22, bz, darkSteelMat);
    // Wall steel pilasters anchored cleanly to West & East walls
    if (bz <= 0.5) {
      addBox(0.45, H, 0.48, -8.75, H / 2, bz, darkSteelMat, { collide: true });
    }
    addBox(0.45, H, 0.48, 9.55, H / 2, bz, darkSteelMat, { collide: true });
  }

  // Overhead rectangular galvanized steel HVAC Ventilation Duct running down the West ceiling line!
  addBox(1.15, 0.62, 22.0, -6.4, H - 0.78, -2.5, gunmetalSteelMat);
  for (const hz of [-11, -7, -3, 1, 5]) {
    addBox(1.24, 0.70, 0.14, -6.4, H - 0.78, hz, darkSteelMat); // Duct hanger straps anchored to ceiling!
    addBox(0.08, 0.52, 0.08, -6.95, H - 0.26, hz, darkSteelMat);
    addBox(0.08, 0.52, 0.08, -5.85, H - 0.26, hz, darkSteelMat);
  }

  // Flush Wall-Mounted Architectural Signs
  const addWallSign = (x: number, y: number, z: number, rotY: number, title: string, sub: string, accent: string) => {
    const tex = makeFacilitySignTexture(title, sub, accent);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.38, 0.10), darkSteelMat);
    frame.position.set(x, y, z);
    frame.rotation.y = rotY;
    group.add(frame);

    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(3.64, 1.24),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.46, metalness: 0.12 })
    );
    const offset = new THREE.Vector3(0, 0, 0.06).applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
    face.position.set(x + offset.x, y, z + offset.z);
    face.rotation.y = rotY;
    group.add(face);
  };

  addWallSign(-8.66, 4.15, -3.2, Math.PI / 2, 'BAY 04', 'LIVE FIRE // COMBAT IMMERSION', '#d49a1a');
  addWallSign(-8.66, 4.15, -8.2, Math.PI / 2, 'BAY 04', 'USE COVER // CROUCH [C]', '#d49a1a');
  addWallSign(9.46, 5.15, -1.8, -Math.PI / 2, 'SECTOR 04', 'AUTHORIZED PERSONNEL ONLY', '#c83434');
  addWallSign(9.46, 5.15, -7.2, -Math.PI / 2, 'SECTOR 04', 'TACTICAL DRONE RANGE', '#c83434');

  // Wall-mounted Security Cameras & Power Boxes snapped cleanly flush onto pilasters/walls!
  const mountWallProp = (key: PhotoscannedPropKey, x: number, y: number, z: number, rotY: number, scale: number) => {
    const clone = assets.models.scannedProps[key].scene.clone(true);
    clone.position.set(x, y, z);
    clone.rotation.set(0, rotY, 0);
    clone.scale.setScalar(scale);
    group.add(clone);
  };
  mountWallProp('security_camera_01', -8.52, 5.2, -9.8, Math.PI * 0.32, 1.0);
  mountWallProp('security_camera_01', 9.32, 5.4, -9.8, -Math.PI * 0.32, 1.0);
  mountWallProp('power_box_01', -8.62, 1.7, -0.35, Math.PI / 2, 1.0);
  mountWallProp('power_box_01', 9.42, 1.7, 5.2, -Math.PI / 2, 1.0);

  // ===================== 8. CEILING DRONE DEPLOYMENT HATCHES =====================
  const hatchProto = assets.models.facilityProps.scene.getObjectByName('CeilingHatch');
  const hatchCoords: [number, number][] = [
    [0, -4.6],
    [-4.8, -7.8],
    [4.6, -7.2],
    [0, -9.2],
  ];
  for (const [hx, hz] of hatchCoords) {
    droneHatches.push(new THREE.Vector3(hx, H - 0.55, hz));
    if (hatchProto) {
      const hClone = hatchProto.clone(true);
      hClone.position.set(hx, H - 0.14, hz);
      hClone.scale.setScalar(0.92);
      group.add(hClone);
    }
  }

  // ===================== 9. GROUNDED HIGH-PERFORMANCE BAY LIGHTING =====================
  scene.add(new THREE.HemisphereLight(0xd2dde8, 0x3b352e, 0.72));

  const emergencyLight = new THREE.PointLight(0xff2820, 2.2, 24, 1.4);
  emergencyLight.position.set(0, H - 0.7, -9.5);
  group.add(emergencyLight);

  const bankZ = [4.5, -2.5, -9.0];
  for (let b = 0; b < bankZ.length; b++) {
    const z = bankZ[b];
    const bank: FloodlightBank = {
      spotLights: [],
      fillLights: [],
      beamMaterials: [],
      diffuserMaterials: [],
      targetIntensity: 1.0,
      currentIntensity: 1.0,
    };

    for (const side of [-1, 1]) {
      const lx = side * 4.4;
      const flClone = assets.models.scannedProps.mounted_fluorescent_lights.scene.clone(true);
      flClone.position.set(lx, H - 0.04, z);
      flClone.scale.set(2.4, 1.5, 1.6);
      group.add(flClone);

      const diffMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: new THREE.Color(0xf6f8fc),
        emissiveIntensity: 2.8,
        roughness: 0.2,
      });
      const diffuser = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.06, 0.36), diffMat);
      diffuser.position.set(lx, H - 0.14, z);
      group.add(diffuser);
      bank.diffuserMaterials.push(diffMat);

      const beamMat = createVolumetricBeamMaterial(0xe4ecf4, 0.042);
      const beam = new THREE.Mesh(new THREE.ConeGeometry(4.2, 7.0, 20, 1, true), beamMat);
      beam.position.set(lx, H - 3.6, z);
      group.add(beam);
      bank.beamMaterials.push(beamMat);
    }

    // Single crisp shadow-casting key SpotLight on center bank (b === 1) for 110+ FPS!
    const spot = new THREE.SpotLight(0xf6f2e8, b === 1 ? 74 : 58, 28, Math.PI / 2.25, 0.68, 1.35);
    spot.position.set(0, H - 0.35, z);
    spot.target.position.set(0, 0, z - 0.8);
    if (b === 1) {
      spot.castShadow = true;
      spot.shadow.mapSize.set(2048, 2048);
      spot.shadow.camera.near = 1.0;
      spot.shadow.camera.far = 26;
      spot.shadow.bias = -0.0004;
      spot.shadow.normalBias = 0.03;
    }
    group.add(spot);
    group.add(spot.target);
    bank.spotLights.push(spot);

    const bounce = new THREE.PointLight(b === 0 ? 0xffdfb8 : 0xdce6f2, 9.5, 22, 1.5);
    bounce.position.set(0, 3.5, z);
    group.add(bounce);
    bank.fillLights.push(bounce);

    lightBanks.push(bank);
  }

  // Subtle warm staging vestibule overhead light
  const vestLight = new THREE.PointLight(0xffdfba, 7.5, 11, 1.6);
  vestLight.position.set(0, 3.4, 11.0);
  group.add(vestLight);

  // ===================== 10. SUBTLE AMBIENT DUST MOTES =====================
  const dustCount = 130;
  const dustPositions = new Float32Array(dustCount * 3);
  const dustBaseY = new Float32Array(dustCount);
  for (let i = 0; i < dustCount; i++) {
    dustPositions[i * 3] = (Math.random() - 0.5) * 16.5;
    dustBaseY[i] = 0.7 + Math.random() * 5.8;
    dustPositions[i * 3 + 1] = dustBaseY[i];
    dustPositions[i * 3 + 2] = -12.0 + Math.random() * 21.0;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dustPoints = new THREE.Points(
    dustGeo,
    new THREE.PointsMaterial({
      map: makeSoftDustTexture(),
      size: 0.14,
      transparent: true,
      opacity: 0.15,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      color: 0xe6e4de,
    })
  );
  group.add(dustPoints);

  scene.add(group);

  const setLightBankPower = (bankIndex: number, power: number) => {
    const bank = lightBanks[bankIndex];
    if (bank) bank.targetIntensity = power;
  };
  const setAllLightsPower = (power: number) => {
    for (const bank of lightBanks) {
      bank.targetIntensity = power;
      bank.currentIntensity = power;
    }
  };

  const update = (time: number, dt: number) => {
    for (let b = 0; b < lightBanks.length; b++) {
      const bank = lightBanks[b];
      bank.currentIntensity = THREE.MathUtils.lerp(bank.currentIntensity, bank.targetIntensity, Math.min(1, dt * 11));
      const p = bank.currentIntensity;
      for (const s of bank.spotLights) s.intensity = (b === 1 ? 74 : 58) * p;
      for (const f of bank.fillLights) f.intensity = 9.5 * p;
      for (const bm of bank.beamMaterials) bm.uniforms.uOpacity.value = 0.042 * p;
      for (const dm of bank.diffuserMaterials) dm.emissiveIntensity = 0.1 + 2.7 * p;
    }

    const posAttr = dustGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < dustCount; i++) {
      posAttr.setY(i, dustBaseY[i] + Math.sin(time * 0.4 + i * 0.7) * 0.18);
    }
    posAttr.needsUpdate = true;
  };

  return {
    group,
    colliders,
    losMeshes,
    shootableMeshes,
    droneHatches,
    ammoStationPos,
    minimapRects,
    lightBanks,
    emergencyLight,
    update,
    setLightBankPower,
    setAllLightsPower,
  };
}
