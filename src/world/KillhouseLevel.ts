import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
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

export interface KillhouseData {
  group: THREE.Group;
  colliders: THREE.Box3[];
  shootableMeshes: THREE.Object3D[];
  droneHatches: THREE.Vector3[];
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

  // Subtle architectural brushed aluminum grain
  for (let y = 0; y < 384; y += 3) {
    ctx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.05)';
    ctx.fillRect(0, y, 1024, 2);
  }

  // Clean bold left military color bar (Treyarch Specialist HQ graphic style!)
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 34, 384);
  ctx.fillRect(990, 0, 34, 384);

  ctx.fillStyle = '#edf0f4';
  ctx.font = 'bold 96px "Rajdhani", "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, 512, 198);

  ctx.fillStyle = 'rgba(220, 226, 232, 0.72)';
  ctx.font = 'bold 34px "Share Tech Mono", monospace';
  ctx.fillText(subtitle, 512, 272);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeFloorDecalTexture(label: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 1024, 192);
  ctx.fillStyle = 'rgba(210, 152, 32, 0.56)';
  ctx.fillRect(24, 88, 210, 7);
  ctx.fillRect(790, 88, 210, 7);
  ctx.font = 'bold 54px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(232, 236, 240, 0.52)';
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
  g.addColorStop(0.0, 'rgba(240, 238, 232, 0.8)');
  g.addColorStop(0.35, 'rgba(200, 206, 212, 0.3)');
  g.addColorStop(1.0, 'rgba(150, 160, 170, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * TREYARCH SPECIALIST HQ BREACH BAY (Modeled directly after BO4 08_indoor_hipfire & 09_sprint_running):
 *  - Warm horizontal architectural wood-slat wall bands over dark ribbed corrugated steel
 *  - Bold crimson-red & white architectural stripe accent wall on the right flank
 *  - Raised Glass-Walled SECURITY OFFICE Control Booth overlooking the far end with glowing monitor banks
 *  - Asymmetric tactical cover clusters using real 2K Poly Haven photoscanned props
 *  - Grounded warm/cool military lighting — ZERO cyberpunk neon!
 */
export function buildKillhouseLevel(scene: THREE.Scene, assets: LoadedAssets): KillhouseData {
  const group = new THREE.Group();
  const colliders: THREE.Box3[] = [];
  const shootableMeshes: THREE.Object3D[] = [];
  const droneHatches: THREE.Vector3[] = [];
  const lightBanks: FloodlightBank[] = [];

  const W = 18;
  const L = 28;
  const H = 7.6;

  // ===================== AUTHENTIC BLACK OPS 4 ARCHITECTURAL PBR MATERIALS =====================
  const floorMat = new THREE.MeshStandardMaterial({
    map: assets.textures.floor.map,
    normalMap: assets.textures.floor.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: assets.textures.floor.roughnessMap,
    roughness: 0.65,
    metalness: 0.10,
    color: new THREE.Color(0x96999e),
    transparent: true,
    opacity: 0.90,
  });

  const concreteWallMat = new THREE.MeshStandardMaterial({
    map: assets.textures.wallDirtyConcrete.map,
    normalMap: assets.textures.wallDirtyConcrete.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: assets.textures.wallDirtyConcrete.roughnessMap,
    roughness: 0.88,
    metalness: 0.04,
    color: new THREE.Color(0x989ca0),
  });

  const woodSlatMat = new THREE.MeshStandardMaterial({
    map: assets.textures.woodPlanks.map,
    normalMap: assets.textures.woodPlanks.normalMap,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughnessMap: assets.textures.woodPlanks.roughnessMap,
    roughness: 0.68,
    metalness: 0.04,
    color: new THREE.Color(0xb88656), // Warm modern Treyarch corporate-military cedar wood slats!
  });

  const corrugatedMat = new THREE.MeshStandardMaterial({
    map: assets.textures.corrugatedIron.map,
    normalMap: assets.textures.corrugatedIron.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: assets.textures.corrugatedIron.roughnessMap,
    roughness: 0.62,
    metalness: 0.64,
    color: new THREE.Color(0x3a4047),
  });

  const darkSteelMat = new THREE.MeshStandardMaterial({
    map: assets.textures.metalPlate.map,
    normalMap: assets.textures.metalPlate.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: assets.textures.metalPlate.roughnessMap,
    roughness: 0.48,
    metalness: 0.80,
    color: new THREE.Color(0x282c32),
  });

  const rubberZoneMat = new THREE.MeshStandardMaterial({
    map: assets.textures.rubber.map,
    normalMap: assets.textures.rubber.normalMap,
    roughnessMap: assets.textures.rubber.roughnessMap,
    roughness: 0.88,
    metalness: 0.04,
    color: new THREE.Color(0x26292e),
  });

  // Treyarch BO4 iconic crimson-red architectural wall paint (matches 09_sprint_running.jpg!)
  const bo4RedPaintMat = new THREE.MeshStandardMaterial({
    map: assets.textures.wallDirtyConcrete.map,
    normalMap: assets.textures.wallDirtyConcrete.normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughness: 0.72,
    metalness: 0.04,
    color: new THREE.Color(0x9a2024),
  });

  const bo4WhiteStripeMat = new THREE.MeshStandardMaterial({
    roughness: 0.65,
    metalness: 0.05,
    color: new THREE.Color(0xd8dde2),
  });

  const controlGlassMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x88aeb8),
    roughness: 0.08,
    metalness: 0.1,
    transmission: 0.0,
    transparent: true,
    opacity: 0.24,
    reflectivity: 0.9,
  });

  // ===================== 1. CONCRETE BAY FLOOR + SUBTLE 512px REFLECTOR =====================
  const reflector = new Reflector(new THREE.PlaneGeometry(W, L), {
    clipBias: 0.003,
    textureWidth: 512,
    textureHeight: 512,
    color: 0x454c54,
  });
  reflector.rotation.x = -Math.PI / 2;
  reflector.position.y = -0.002;
  group.add(reflector);

  const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(W, L), floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.receiveShadow = true;
  group.add(floorMesh);
  shootableMeshes.push(floorMesh);

  // Firing-line rubberized mat + yellow painted firing line
  const firingMat = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.025, 3.8), rubberZoneMat);
  firingMat.position.set(0, 0.012, 9.2);
  firingMat.receiveShadow = true;
  group.add(firingMat);

  const firingLinePaint = new THREE.Mesh(
    new THREE.PlaneGeometry(7.2, 0.09),
    new THREE.MeshStandardMaterial({ color: 0xd49b24, roughness: 0.78 })
  );
  firingLinePaint.rotation.x = -Math.PI / 2;
  firingLinePaint.position.set(0, 0.026, 7.35);
  group.add(firingLinePaint);

  for (const [zPos, label] of [
    [5.2, '05M // LIVE LINE'],
    [-1.4, '10M // BREACH ZONE'],
    [-7.8, '15M // SECURITY BAY'],
  ] as const) {
    const decalMat = new THREE.MeshBasicMaterial({
      map: makeFloorDecalTexture(label),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 0.85), decalMat);
    decal.rotation.x = -Math.PI / 2;
    decal.position.set(0, 0.012, zPos);
    group.add(decal);
  }

  // ===================== 2. ARCHITECTURAL SHELL (WOOD SLATS, RIBBED STEEL, CONCRETE, RED STRIPE) =====================
  const addStaticBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    collide = true,
    castShadow = false
  ) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    mesh.castShadow = castShadow;
    group.add(mesh);
    shootableMeshes.push(mesh);
    if (collide) colliders.push(new THREE.Box3().setFromObject(mesh));
    return mesh;
  };

  // Perimeter structural shell
  addStaticBox(W, H, 0.6, 0, H / 2, -L / 2 - 0.3, concreteWallMat, true);
  addStaticBox(W, H, 0.6, 0, H / 2, L / 2 + 0.3, concreteWallMat, true);
  addStaticBox(0.6, H, L, -W / 2 - 0.3, H / 2, 0, concreteWallMat, true);
  addStaticBox(0.6, H, L, W / 2 + 0.3, H / 2, 0, concreteWallMat, true);

  // Dark ribbed corrugated steel ceiling
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(W, L), corrugatedMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = H;
  group.add(ceiling);

  // LEFT WALL (BO4 Specialist HQ signature: dark corrugated lower dado + warm cedar wood slats upper band!)
  addStaticBox(0.18, 2.55, L - 1.2, -W / 2 + 0.09, 1.45, 0, corrugatedMat, false, false);
  addStaticBox(0.20, 2.35, L - 1.2, -W / 2 + 0.10, 4.0, 0, woodSlatMat, false, false);
  addStaticBox(0.32, 0.16, L - 1.0, -W / 2 + 0.16, 2.78, 0, darkSteelMat, false, false); // crisp horizontal steel divider trim

  // RIGHT WALL (BO4 signature: poured concrete + bold crimson-red architectural feature bays with white stripes!)
  addStaticBox(0.18, 2.55, L - 1.2, W / 2 - 0.09, 1.45, 0, corrugatedMat, false, false);
  for (const rz of [-7.0, 0.0, 7.0]) {
    addStaticBox(0.16, 4.6, 4.2, W / 2 - 0.08, 2.75, rz, bo4RedPaintMat, false, false);
    // Crisp white vertical Treyarch architectural stripes inside red panel!
    for (const off of [-1.45, -1.15, -0.95]) {
      addStaticBox(0.19, 4.6, 0.12, W / 2 - 0.095, 2.75, rz + off, bo4WhiteStripeMat, false, false);
    }
  }
  addStaticBox(0.20, 2.1, L - 1.2, W / 2 - 0.10, 6.25, 0, woodSlatMat, false, false);

  // Heavy Concrete Baseboard Curbs & Structural Steel Columns + Overhead I-Beam Trusses
  for (const side of [-1, 1]) {
    addStaticBox(0.42, 0.38, L, side * (W / 2 - 0.21), 0.19, 0, concreteWallMat, true, false);
    addStaticBox(0.88, 0.22, L - 1, side * (W / 2 - 0.44), 5.32, 0, darkSteelMat, false, true);
  }
  for (let z = -10.5; z <= 10.5; z += 7.0) {
    for (const side of [-1, 1]) {
      addStaticBox(0.72, H, 0.86, side * (W / 2 - 0.32), H / 2, z, darkSteelMat, true, true);
    }
    addStaticBox(W - 0.6, 0.54, 0.46, 0, H - 0.38, z, darkSteelMat, false, true);
  }

  // ===================== 3. GLASS-WALLED RAISED "SECURITY OFFICE" CONTROL ROOM (FAR WALL!) =====================
  // Modeled directly after BO4 Specialist HQ `08_indoor_hipfire.jpg` & `09_sprint_running.jpg`!
  const boothZ = -L / 2 + 1.4;
  // Dark recessed interior ceiling/wall/desk inside control room behind the observation glass
  addStaticBox(10.4, 0.34, 2.8, 0, 3.65, -L / 2 + 1.4, darkSteelMat, false, true); // Control room floor overhang slab!
  addStaticBox(10.4, 0.34, 2.8, 0, 6.95, -L / 2 + 1.4, darkSteelMat, false, false); // Control room upper fascia

  // Interior security monitor bank glowing through the tinted glass (3 wide tactical displays!)
  const monitorMat = new THREE.MeshStandardMaterial({
    map: assets.textures.holoSignage,
    emissiveMap: assets.textures.holoSignage,
    emissive: new THREE.Color(0xcde6f8),
    emissiveIntensity: 1.05,
    roughness: 0.2,
    metalness: 0.1,
  });
  for (const mx of [-3.1, 0.0, 3.1]) {
    const mon = new THREE.Mesh(new THREE.PlaneGeometry(2.75, 1.42), monitorMat);
    mon.position.set(mx, 5.45, -L / 2 + 0.32);
    group.add(mon);
  }
  // Control room operator desk silhouette behind glass
  addStaticBox(9.2, 0.85, 0.85, 0, 4.25, -L / 2 + 1.1, woodSlatMat, false, false);

  // Observation glass panes & sleek black vertical steel mullions
  const glassPane = new THREE.Mesh(new THREE.PlaneGeometry(10.0, 3.0), controlGlassMat);
  glassPane.position.set(0, 5.3, boothZ + 1.28);
  group.add(glassPane);
  for (const mullX of [-5.0, -2.5, 0.0, 2.5, 5.0]) {
    addStaticBox(0.12, 3.15, 0.16, mullX, 5.3, boothZ + 1.32, darkSteelMat, false, false);
  }
  // Warm interior control-room bounce light so the monitor room has rich architectural depth!
  const boothLight = new THREE.PointLight(0xffd2a0, 12, 12, 1.6);
  boothLight.position.set(0, 6.1, -L / 2 + 1.5);
  group.add(boothLight);

  // Clean BO4 architectural header sign above the glass window: "SECURITY OFFICE"
  const headerSignMat = new THREE.MeshStandardMaterial({
    map: makeFacilitySignTexture('SECURITY OFFICE', 'SPECIALIST HQ // TRAINING BAY 04', '#b82528'),
    roughness: 0.42,
    metalness: 0.25,
  });
  const headerSign = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 0.72), headerSignMat);
  headerSign.position.set(0, 6.96, boothZ + 1.44);
  group.add(headerSign);

  // Clean grounded side bay signage (mounted cleanly inside open wall bays, zero neon glow!)
  const signLeftTex = makeFacilitySignTexture('BAY 04', 'LIVE FIRE // COMBAT IMMERSION', '#d49b24');
  const signRightTex = makeFacilitySignTexture('SECTOR 04', 'AUTHORIZED PERSONNEL ONLY', '#b82528');
  for (const zSign of [0.0, -7.0]) {
    for (const [side, tex] of [
      [-1, signLeftTex],
      [1, signRightTex],
    ] as const) {
      const sMat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.48,
        metalness: 0.32,
      });
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.10, 1.35, 3.4), darkSteelMat);
      frame.position.set(side * (W / 2 - 0.24), 3.7, zSign);
      group.add(frame);

      const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.18), sMat);
      sign.position.set(side * (W / 2 - 0.30), 3.7, zSign);
      sign.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
      group.add(sign);
    }
  }

  // ===================== 4. ASYMMETRIC REAL POLY HAVEN PHOTOSCAN 2K STUDIO PROPS! =====================
  const placeScanned = (
    key: PhotoscannedPropKey,
    x: number,
    y: number,
    z: number,
    rotY = 0,
    scale = 1.0,
    collide = false,
    castShadow = true,
    tint?: [number, number, number]
  ): THREE.Object3D | null => {
    const gltf = assets.models.scannedProps[key];
    if (!gltf) return null;
    const obj = gltf.scene.clone(true);
    obj.position.set(x, y, z);
    obj.rotation.set(0, rotY, 0);
    obj.scale.setScalar(scale);
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = castShadow;
        child.receiveShadow = true;
        if (tint && child.material) {
          const m = (child.material as THREE.MeshStandardMaterial).clone();
          m.color.setRGB(tint[0], tint[1], tint[2]);
          m.roughness = Math.max(m.roughness, 0.84);
          child.material = m;
        }
      }
    });
    group.add(obj);
    shootableMeshes.push(obj);
    if (collide) {
      obj.updateMatrixWorld(true);
      colliders.push(new THREE.Box3().setFromObject(obj));
    }
    return obj;
  };

  // ASYMMETRIC weathered concrete Jersey barriers (darker realistic poured-concrete tint!)
  const barrierSpots: Array<[number, number, number]> = [
    [-4.2, 3.2, 0.24],
    [3.5, 1.2, -0.32],
    [-0.8, -3.2, 0.08],
    [-5.2, -7.2, 0.42],
    [4.4, -6.4, -0.22],
  ];
  for (const [bx, bz, ry] of barrierSpots) {
    placeScanned('concrete_road_barrier_02', bx, 0, bz, ry, 1.15, true, true, [0.42, 0.44, 0.45]);
  }

  // Asymmetric tactical supply clusters (military crates + ammo boxes + red barrels)
  placeScanned('old_military_crate', -6.6, 0, 5.4, 0.28, 1.28, true, true);
  placeScanned('ammo_box', -6.4, 0.68, 5.3, 0.65, 1.35, false, true);
  placeScanned('ammo_box', -5.4, 0, 6.1, -0.35, 1.35, false, true);

  placeScanned('old_military_crate', 6.4, 0, 5.9, -0.42, 1.28, true, true);
  placeScanned('ammo_box', 6.3, 0.68, 6.0, 0.22, 1.35, false, true);
  placeScanned('old_military_crate', -1.8, 0, -4.3, 0.14, 1.22, true, true);
  placeScanned('ammo_box', -1.7, 0.64, -4.3, -0.5, 1.3, false, true);
  placeScanned('old_military_crate', 6.2, 0, -9.8, -0.34, 1.3, true, true);

  placeScanned('Barrel_01', -7.1, 0, 1.4, 0.4, 1.15, true, true);
  placeScanned('Barrel_01', -6.6, 0, 2.5, 1.8, 1.15, true, true);
  placeScanned('Barrel_01', 6.9, 0, -2.0, 0.9, 1.15, true, true);
  placeScanned('Barrel_01', 6.7, 0, -3.1, 2.3, 1.15, true, true);
  placeScanned('Barrel_01', -7.2, 0, -9.2, 0.2, 1.15, true, true);

  placeScanned('worn_metal_rack', -7.7, 0, 8.6, Math.PI / 2, 1.25, true, true);
  placeScanned('worn_metal_rack', 7.7, 0, 8.6, -Math.PI / 2, 1.25, true, true);

  for (const side of [-1, 1]) {
    for (let pz = -9; pz <= 9; pz += 6) {
      placeScanned('modular_industrial_pipes_01', side * (W / 2 - 0.55), 5.0, pz, side === -1 ? 0 : Math.PI, 1.18, false, false);
    }
  }

  placeScanned('security_camera_01', -W / 2 + 0.85, 4.95, -10.2, 0.65, 1.45, false, false);
  placeScanned('security_camera_01', W / 2 - 0.85, 4.95, -10.2, -0.65, 1.45, false, false);
  placeScanned('power_box_01', -W / 2 + 0.35, 1.55, 3.5, Math.PI / 2, 1.35, false, false);
  placeScanned('power_box_01', W / 2 - 0.35, 1.55, 3.5, -Math.PI / 2, 1.35, false, false);
  placeScanned('korean_fire_extinguisher_01', -W / 2 + 0.52, 0.42, 7.2, 0.3, 1.28, false, false);
  placeScanned('korean_fire_extinguisher_01', W / 2 - 0.52, 0.42, 7.2, -0.3, 1.28, false, false);
  placeScanned('flood_lights', -6.8, 0, 10.6, 0.65, 1.15, false, true);
  placeScanned('flood_lights', 6.8, 0, 10.6, -0.65, 1.15, false, true);

  // ===================== 5. BLAST DOORS & CEILING DRONE DEPLOYMENT HATCHES =====================
  const propsScene = assets.models.facilityProps.scene;
  const cloneFacilityProp = (name: string): THREE.Object3D | null => {
    const src = propsScene.getObjectByName(name);
    if (!src) return null;
    const clone = src.clone(true);
    clone.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        const m = (o.material as THREE.MeshStandardMaterial).clone();
        if (m.name === 'PropSteel' || m.name === 'PropDark') {
          m.normalMap = assets.textures.metalPlate.normalMap;
          m.roughnessMap = assets.textures.metalPlate.roughnessMap;
          m.normalScale = new THREE.Vector2(0.7, 0.7);
          m.roughness = 0.54;
        }
        o.material = m;
      }
    });
    return clone;
  };

  // Lower ground-floor steel entry blast door centered beneath the raised Security Control Room!
  const northDoor = cloneFacilityProp('BlastDoor');
  if (northDoor) {
    northDoor.position.set(0, 0, -L / 2 + 0.36);
    northDoor.scale.set(0.85, 0.82, 0.85);
    group.add(northDoor);
    shootableMeshes.push(northDoor);
  }
  const southDoor = cloneFacilityProp('BlastDoor');
  if (southDoor) {
    southDoor.position.set(0, 0, L / 2 - 0.36);
    southDoor.rotation.y = Math.PI;
    group.add(southDoor);
    shootableMeshes.push(southDoor);
  }

  const hatchCoords: Array<[number, number]> = [
    [0.0, -5.0],
    [-4.8, -9.0],
    [4.8, -9.0],
    [0.0, -10.5],
  ];
  for (const [hx, hz] of hatchCoords) {
    const hatch = cloneFacilityProp('CeilingHatch');
    if (hatch) {
      hatch.position.set(hx, H - 0.12, hz);
      group.add(hatch);
    }
    droneHatches.push(new THREE.Vector3(hx, H - 0.4, hz));
  }

  // ===================== 6. GROUNDED 3-BANK DAYLIGHT/HID FACILITY LIGHTING (1 SHADOW CASTER = 115+ FPS!) =====================
  const bankConfigs = [
    { z: 6.2, color: 0xebeef2, beamColor: 0xc2d4e4, spotIntensity: 84, fillIntensity: 12 },
    { z: -1.8, color: 0xf4f4f0, beamColor: 0xd0dce6, spotIntensity: 105, fillIntensity: 15 },
    { z: -9.6, color: 0xffdeb8, beamColor: 0xffc98e, spotIntensity: 95, fillIntensity: 14 },
  ];

  const beamConeGeo = new THREE.CylinderGeometry(0.9, 4.1, 6.8, 22, 1, true);
  beamConeGeo.translate(0, -3.4, 0);

  for (let b = 0; b < bankConfigs.length; b++) {
    const cfg = bankConfigs[b];
    const bank: FloodlightBank = {
      spotLights: [],
      fillLights: [],
      beamMaterials: [],
      diffuserMaterials: [],
      targetIntensity: 1.0,
      currentIntensity: 1.0,
    };

    for (const sx of [-3.6, 3.6]) {
      placeScanned('mounted_fluorescent_lights', sx, H - 0.45, cfg.z, Math.PI / 2, 1.5, false, false);

      const diffMat = new THREE.MeshStandardMaterial({
        color: cfg.color,
        emissive: new THREE.Color(cfg.color),
        emissiveIntensity: 4.5,
        roughness: 0.15,
      });
      const diffMesh = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.04, 0.28), diffMat);
      diffMesh.position.set(sx, H - 0.62, cfg.z);
      group.add(diffMesh);
      bank.diffuserMaterials.push(diffMat);

      const spot = new THREE.SpotLight(cfg.color, cfg.spotIntensity, 26, Math.PI * 0.42, 0.68, 1.45);
      spot.position.set(sx, H - 0.72, cfg.z);
      spot.target.position.set(sx * 0.55, 0, cfg.z - 0.5);
      if (b === 1 && sx < 0) {
        spot.castShadow = true;
        spot.shadow.mapSize.set(2048, 2048);
        spot.shadow.bias = -0.0004;
        spot.shadow.normalBias = 0.03;
      }
      group.add(spot);
      group.add(spot.target);
      bank.spotLights.push(spot);

      const beamMat = createVolumetricBeamMaterial(cfg.beamColor, 0.075);
      const beamMesh = new THREE.Mesh(beamConeGeo, beamMat);
      beamMesh.position.set(sx, H - 0.68, cfg.z);
      beamMesh.rotation.z = sx < 0 ? 0.12 : -0.12;
      group.add(beamMesh);
      bank.beamMaterials.push(beamMat);
    }

    const fill = new THREE.PointLight(cfg.color, cfg.fillIntensity, 20, 1.6);
    fill.position.set(0, 3.6, cfg.z);
    group.add(fill);
    bank.fillLights.push(fill);

    lightBanks.push(bank);
  }

  group.add(new THREE.HemisphereLight(0x7c8a96, 0x2a2622, 0.72));

  const emergencyLight = new THREE.PointLight(0xff7818, 6, 22, 1.5);
  emergencyLight.position.set(0, 4.4, 2.8);
  group.add(emergencyLight);

  // Soft bokeh atmospheric dust motes
  const dustCount = 220;
  const dustPositions = new Float32Array(dustCount * 3);
  const dustSeeds = new Float32Array(dustCount);
  for (let i = 0; i < dustCount; i++) {
    dustPositions[i * 3] = (Math.random() - 0.5) * (W - 2.5);
    dustPositions[i * 3 + 1] = 0.4 + Math.random() * (H - 1.2);
    dustPositions[i * 3 + 2] = (Math.random() - 0.5) * (L - 2.5);
    dustSeeds[i] = Math.random() * Math.PI * 2;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dustMat = new THREE.PointsMaterial({
    map: makeSoftDustTexture(),
    color: 0xe2e4e6,
    size: 0.075,
    transparent: true,
    opacity: 0.30,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  group.add(new THREE.Points(dustGeo, dustMat));

  scene.add(group);
  scene.fog = new THREE.FogExp2(0x101317, 0.019);
  scene.background = new THREE.Color(0x0d1014);

  const baseSpotIntensities = bankConfigs.map((c) => c.spotIntensity);
  const baseFillIntensities = bankConfigs.map((c) => c.fillIntensity);

  const applyBankPower = (idx: number, p: number) => {
    const bank = lightBanks[idx];
    if (!bank) return;
    bank.currentIntensity = p;
    for (const s of bank.spotLights) s.intensity = baseSpotIntensities[idx] * p;
    for (const f of bank.fillLights) f.intensity = baseFillIntensities[idx] * p;
    for (const bm of bank.beamMaterials) bm.uniforms.uIntensity.value = p;
    for (const dm of bank.diffuserMaterials) dm.emissiveIntensity = 0.12 + 4.5 * p;
  };

  const setLightBankPower = (idx: number, power: number) => {
    if (!lightBanks[idx]) return;
    lightBanks[idx].targetIntensity = power;
  };

  const setAllLightsPower = (power: number) => {
    for (let i = 0; i < lightBanks.length; i++) {
      lightBanks[i].targetIntensity = power;
      applyBankPower(i, power);
    }
  };

  const update = (time: number, dt: number) => {
    for (let i = 0; i < lightBanks.length; i++) {
      const bank = lightBanks[i];
      const next = THREE.MathUtils.lerp(bank.currentIntensity, bank.targetIntensity, Math.min(1, dt * 16));
      if (Math.abs(next - bank.currentIntensity) > 0.001) applyBankPower(i, next);
      for (const bm of bank.beamMaterials) bm.uniforms.uTime.value = time;
    }

    monitorMat.emissiveIntensity = 1.02 + Math.sin(time * 4.5) * 0.04;

    const posAttr = dustGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < dustCount; i++) {
      let y = posAttr.getY(i) + dt * 0.05;
      if (y > H - 0.6) y = 0.35;
      const x = posAttr.getX(i) + Math.sin(time * 0.38 + dustSeeds[i]) * dt * 0.03;
      posAttr.setXY(i, x, y);
    }
    posAttr.needsUpdate = true;
  };

  return {
    group,
    colliders,
    shootableMeshes,
    droneHatches,
    lightBanks,
    emergencyLight,
    update,
    setLightBankPower,
    setAllLightsPower,
  };
}
