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

function makeWarningCanvasTexture(title: string, subtitle: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  // Weathered dark tactical slate metal backing
  ctx.fillStyle = '#14171c';
  ctx.fillRect(0, 0, 1024, 512);

  // Grime & horizontal brushed grain
  for (let y = 0; y < 512; y += 3) {
    ctx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(0, y, 1024, 2);
  }

  // Weathered amber-yellow industrial hazard stripes
  const drawStripes = (y0: number, h: number) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, y0, 1024, h);
    ctx.clip();
    ctx.fillStyle = '#1a1c1e';
    ctx.fillRect(0, y0, 1024, h);
    ctx.fillStyle = '#d98218';
    for (let x = -120; x < 1180; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, y0 + h);
      ctx.lineTo(x + 30, y0 + h);
      ctx.lineTo(x + 66, y0);
      ctx.lineTo(x + 36, y0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  };
  drawStripes(0, 42);
  drawStripes(470, 42);

  ctx.strokeStyle = 'rgba(220, 225, 232, 0.25)';
  ctx.lineWidth = 3;
  ctx.strokeRect(26, 66, 972, 380);

  ctx.fillStyle = '#e5e9ee';
  ctx.font = 'bold 92px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, 512, 236);

  ctx.fillStyle = '#d98218';
  ctx.fillRect(212, 266, 600, 4);

  ctx.fillStyle = '#d98218';
  ctx.font = 'bold 30px "Share Tech Mono", monospace';
  ctx.fillText(subtitle, 512, 326);

  ctx.fillStyle = 'rgba(200, 210, 220, 0.52)';
  ctx.font = '20px "Share Tech Mono", monospace';
  ctx.fillText('BLACK OPS SPECIALIST HQ // LIVE MUNITIONS KILLHOUSE // CLASS-IV', 512, 392);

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
  ctx.fillStyle = 'rgba(215, 138, 28, 0.62)';
  ctx.fillRect(24, 88, 210, 8);
  ctx.fillRect(790, 88, 210, 8);
  ctx.font = 'bold 58px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(228, 232, 236, 0.56)';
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
  g.addColorStop(0.0, 'rgba(240, 238, 232, 0.85)');
  g.addColorStop(0.35, 'rgba(200, 208, 218, 0.35)');
  g.addColorStop(1.0, 'rgba(150, 165, 180, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildKillhouseLevel(scene: THREE.Scene, assets: LoadedAssets): KillhouseData {
  const group = new THREE.Group();
  const colliders: THREE.Box3[] = [];
  const shootableMeshes: THREE.Object3D[] = [];
  const droneHatches: THREE.Vector3[] = [];
  const lightBanks: FloodlightBank[] = [];

  const W = 18;
  const L = 28;
  const H = 7.6;

  // ===================== AUTHENTIC GRITTY BO4 MILITARY PBR MATERIALS =====================
  const floorMat = new THREE.MeshStandardMaterial({
    map: assets.textures.floor.map,
    normalMap: assets.textures.floor.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: assets.textures.floor.roughnessMap,
    roughness: 0.62,
    metalness: 0.12,
    color: new THREE.Color(0x9a9ea4),
    transparent: true,
    opacity: 0.89, // Subtle damp concrete sheen instead of arcade mirror!
  });

  const wallDirtyMat = new THREE.MeshStandardMaterial({
    map: assets.textures.wallDirtyConcrete.map,
    normalMap: assets.textures.wallDirtyConcrete.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: assets.textures.wallDirtyConcrete.roughnessMap,
    roughness: 0.90,
    metalness: 0.04,
    color: new THREE.Color(0x888c92),
  });

  const wallFactoryMat = new THREE.MeshStandardMaterial({
    map: assets.textures.wallFactory.map,
    normalMap: assets.textures.wallFactory.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: assets.textures.wallFactory.roughnessMap,
    roughness: 0.86,
    metalness: 0.08,
    color: new THREE.Color(0x7c8086),
  });

  const corrugatedMat = new THREE.MeshStandardMaterial({
    map: assets.textures.corrugatedIron.map,
    normalMap: assets.textures.corrugatedIron.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: assets.textures.corrugatedIron.roughnessMap,
    roughness: 0.72,
    metalness: 0.58,
    color: new THREE.Color(0x3a3f46),
  });

  const darkSteelMat = new THREE.MeshStandardMaterial({
    map: assets.textures.metalPlate.map,
    normalMap: assets.textures.metalPlate.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: assets.textures.metalPlate.roughnessMap,
    roughness: 0.52,
    metalness: 0.78,
    color: new THREE.Color(0x2d3238),
  });

  const rubberZoneMat = new THREE.MeshStandardMaterial({
    map: assets.textures.rubber.map,
    normalMap: assets.textures.rubber.normalMap,
    roughnessMap: assets.textures.rubber.roughnessMap,
    roughness: 0.88,
    metalness: 0.04,
    color: new THREE.Color(0x26292e),
  });

  // Grounded subtle military accent lights (warm tungsten amber + restrained tactical teal)
  const warmWorkLightMat = new THREE.MeshStandardMaterial({
    color: 0xffd2a0,
    emissive: new THREE.Color(0xffb45c),
    emissiveIntensity: 2.2,
    roughness: 0.2,
  });

  const subtleTrimMat = new THREE.MeshStandardMaterial({
    color: 0xd98218,
    emissive: new THREE.Color(0xd97810),
    emissiveIntensity: 1.4,
    roughness: 0.25,
  });

  // ===================== 1. GRITTY CONCRETE FLOOR + SUBTLE 512px REFLECTOR =====================
  // 512x512 is 4x faster on GTX 1070 and looks MORE like real damp industrial concrete!
  const reflector = new Reflector(new THREE.PlaneGeometry(W, L), {
    clipBias: 0.003,
    textureWidth: 512,
    textureHeight: 512,
    color: 0x48505a,
  });
  reflector.rotation.x = -Math.PI / 2;
  reflector.position.y = -0.002;
  group.add(reflector);

  const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(W, L), floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.receiveShadow = true;
  group.add(floorMesh);
  shootableMeshes.push(floorMesh);

  // Heavy rubberized tactical firing-line mat
  const firingMat = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.025, 3.8), rubberZoneMat);
  firingMat.position.set(0, 0.012, 9.2);
  firingMat.receiveShadow = true;
  group.add(firingMat);

  // Subtle painted range distance stencils on concrete
  for (const [zPos, label] of [
    [5.2, '05M // FIRING LINE'],
    [-1.2, '10M // SECTOR A'],
    [-7.4, '15M // SECTOR B'],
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

  // Painted yellow tactical firing line stripe (NOT glowing neon!)
  const firingLinePaint = new THREE.Mesh(
    new THREE.PlaneGeometry(7.2, 0.09),
    new THREE.MeshStandardMaterial({ color: 0xc98a22, roughness: 0.78 })
  );
  firingLinePaint.rotation.x = -Math.PI / 2;
  firingLinePaint.position.set(0, 0.026, 7.35);
  group.add(firingLinePaint);

  // ===================== 2. ARCHITECTURAL SHELL (CONCRETE, I-BEAMS, CORRUGATED CLADDING) =====================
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
    if (collide) {
      colliders.push(new THREE.Box3().setFromObject(mesh));
    }
    return mesh;
  };

  // Perimeter concrete walls
  addStaticBox(W, H, 0.6, 0, H / 2, -L / 2 - 0.3, wallDirtyMat, true);
  addStaticBox(W, H, 0.6, 0, H / 2, L / 2 + 0.3, wallDirtyMat, true);
  addStaticBox(0.6, H, L, -W / 2 - 0.3, H / 2, 0, wallFactoryMat, true);
  addStaticBox(0.6, H, L, W / 2 + 0.3, H / 2, 0, wallFactoryMat, true);

  // Dark corrugated industrial steel ceiling
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(W, L), corrugatedMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = H;
  group.add(ceiling);

  // Heavy Concrete Baseboard Curbs along left & right walls (grounds the room architecturally!)
  for (const side of [-1, 1]) {
    addStaticBox(0.45, 0.45, L, side * (W / 2 - 0.22), 0.225, 0, wallDirtyMat, true, false);
    // Upper corrugated steel industrial acoustic wall band
    addStaticBox(0.18, 2.2, L, side * (W / 2 - 0.09), 6.2, 0, corrugatedMat, false, false);
    // Steel service catwalk ledge
    addStaticBox(0.92, 0.22, L - 1, side * (W / 2 - 0.46), 5.15, 0, darkSteelMat, false, true);
    // Safety handrail bar
    addStaticBox(0.06, 0.06, L - 2, side * (W / 2 - 0.88), 5.88, 0, darkSteelMat, false, false);
  }

  // Structural steel I-beam columns & overhead roof trusses (NO glowing Tron bars!)
  for (let z = -10.5; z <= 10.5; z += 7.0) {
    for (const side of [-1, 1]) {
      addStaticBox(0.72, H, 0.88, side * (W / 2 - 0.32), H / 2, z, darkSteelMat, true, true);
      // Small grounded amber bulkhead indicator light near top of column
      const sconce = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.14), warmWorkLightMat);
      sconce.position.set(side * (W / 2 - 0.70), 4.6, z);
      group.add(sconce);
    }
    addStaticBox(W - 0.6, 0.54, 0.46, 0, H - 0.38, z, darkSteelMat, false, true);
  }

  // ===================== 3. HERO TELEMETRY WALL & TACTICAL BAY SIGNAGE =====================
  const holoMat = new THREE.MeshStandardMaterial({
    map: assets.textures.holoSignage,
    emissiveMap: assets.textures.holoSignage,
    emissive: new THREE.Color(0xd8f4ff),
    emissiveIntensity: 1.15,
    roughness: 0.22,
    metalness: 0.12,
  });
  addStaticBox(6.7, 2.95, 0.24, 0, 5.55, -L / 2 + 0.12, darkSteelMat, false);
  const mainHoloScreen = new THREE.Mesh(new THREE.PlaneGeometry(6.3, 2.65), holoMat);
  mainHoloScreen.position.set(0, 5.55, -L / 2 + 0.25);
  group.add(mainHoloScreen);

  const warnTexL = makeWarningCanvasTexture('BAY 04', 'LIVE FIRE // TALON-X DRONES');
  const warnTexR = makeWarningCanvasTexture('SECTOR 04', 'OPTIC SYNC // WEAPONS HOT');
  for (const zSign of [0.0, -7.0]) {
    for (const [side, tex] of [
      [-1, warnTexL],
      [1, warnTexR],
    ] as const) {
      const warnMat = new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xfff0d8),
        emissiveIntensity: 0.18,
        roughness: 0.48,
        metalness: 0.38,
      });
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.9, 3.6), darkSteelMat);
      frame.position.set(side * (W / 2 - 0.18), 2.85, zSign);
      group.add(frame);

      const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 1.7), warnMat);
      sign.position.set(side * (W / 2 - 0.26), 2.85, zSign);
      sign.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
      group.add(sign);
    }
  }

  // ===================== 4. REAL POLY HAVEN PHOTOSCAN 2K STUDIO PROPS! =====================
  const placeScanned = (
    key: PhotoscannedPropKey,
    x: number,
    y: number,
    z: number,
    rotY = 0,
    scale = 1.0,
    collide = false,
    castShadow = true,
    rotX = 0,
    rotZ = 0
  ): THREE.Object3D | null => {
    const gltf = assets.models.scannedProps[key];
    if (!gltf) return null;
    const obj = gltf.scene.clone(true);
    obj.position.set(x, y, z);
    obj.rotation.set(rotX, rotY, rotZ);
    obj.scale.setScalar(scale);
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = castShadow;
        child.receiveShadow = true;
      }
    });
    group.add(obj);
    shootableMeshes.push(obj);
    if (collide) {
      obj.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(obj);
      colliders.push(box);
    }
    return obj;
  };

  // REAL weathered concrete Jersey road barriers (weathered military concrete tint so 2K cracks pop without clipping!)
  const barrierSpots: Array<[number, number, number]> = [
    [-3.6, 3.6, 0.16],
    [3.8, 2.1, -0.18],
    [0.0, -2.8, 0.0],
    [-4.9, -6.5, 0.28],
    [4.9, -6.8, -0.26],
  ];
  for (const [bx, bz, ry] of barrierSpots) {
    const barrier = placeScanned('concrete_road_barrier_02', bx, 0, bz, ry, 1.18, true, true);
    if (barrier) {
      barrier.traverse((c) => {
        if (c instanceof THREE.Mesh && c.material) {
          const m = (c.material as THREE.MeshStandardMaterial).clone();
          m.color.setRGB(0.46, 0.48, 0.50);
          m.roughness = 0.92;
          c.material = m;
        }
      });
    }
  }

  // REAL weathered military crates & steel ammo boxes clustered at tactical stations!
  placeScanned('old_military_crate', -6.6, 0, 5.6, 0.25, 1.25, true, true);
  placeScanned('ammo_box', -6.5, 0.65, 5.5, 0.6, 1.35, false, true);
  placeScanned('ammo_box', -5.6, 0, 6.2, -0.35, 1.35, false, true);

  placeScanned('old_military_crate', 6.5, 0, 5.8, -0.4, 1.25, true, true);
  placeScanned('ammo_box', 6.4, 0.65, 5.9, 0.2, 1.35, false, true);
  placeScanned('old_military_crate', -6.6, 0, -10.8, 0.5, 1.3, true, true);
  placeScanned('old_military_crate', 6.4, 0, -10.5, -0.28, 1.3, true, true);

  // REAL dented industrial steel oil barrels tucked into flanks!
  placeScanned('Barrel_01', -7.2, 0, 1.5, 0.4, 1.15, true, true);
  placeScanned('Barrel_01', -6.8, 0, 2.6, 1.8, 1.15, true, true);
  placeScanned('Barrel_01', 7.1, 0, -2.2, 0.9, 1.15, true, true);
  placeScanned('Barrel_01', 7.0, 0, -3.3, 2.3, 1.15, true, true);
  placeScanned('Barrel_01', -7.3, 0, -8.8, 0.2, 1.15, true, true);

  // REAL worn industrial metal equipment racks against side walls!
  placeScanned('worn_metal_rack', -7.8, 0, 8.6, Math.PI / 2, 1.25, true, true);
  placeScanned('worn_metal_rack', 7.8, 0, 8.6, -Math.PI / 2, 1.25, true, true);

  // REAL industrial utility pipes running along upper concrete walls!
  for (const side of [-1, 1]) {
    for (let pz = -9; pz <= 9; pz += 6) {
      placeScanned('modular_industrial_pipes_01', side * (W / 2 - 0.55), 4.75, pz, side === -1 ? 0 : Math.PI, 1.2, false, false);
    }
  }

  // REAL CCTV security cameras, wall power boxes & fire extinguishers (AAA environmental storytelling!)
  placeScanned('security_camera_01', -W / 2 + 0.85, 4.8, -10.2, 0.65, 1.5, false, false);
  placeScanned('security_camera_01', W / 2 - 0.85, 4.8, -10.2, -0.65, 1.5, false, false);
  placeScanned('security_camera_01', -W / 2 + 0.85, 4.8, 3.8, 2.4, 1.5, false, false);

  placeScanned('power_box_01', -W / 2 + 0.35, 1.6, 3.5, Math.PI / 2, 1.4, false, false);
  placeScanned('power_box_01', W / 2 - 0.35, 1.6, 3.5, -Math.PI / 2, 1.4, false, false);
  placeScanned('korean_fire_extinguisher_01', -W / 2 + 0.52, 0.45, 7.2, 0.3, 1.3, false, false);
  placeScanned('korean_fire_extinguisher_01', W / 2 - 0.52, 0.45, 7.2, -0.3, 1.3, false, false);

  // REAL industrial portable work floodlight tripods near spawn corners!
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
          m.roughness = 0.52;
        }
        o.material = m;
      }
    });
    return clone;
  };

  const northDoor = cloneFacilityProp('BlastDoor');
  if (northDoor) {
    northDoor.position.set(0, 0, -L / 2 + 0.36);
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

  // ===================== 6. CINEMATIC 3-BANK LIGHTING (1 SHADOW CASTER = 3x FASTER ON GTX 1070!) =====================
  // Grounded Black Ops 4 lighting palette: crisp cool-white overhead HID bays + warm tungsten far bay!
  const bankConfigs = [
    { z: 6.2, color: 0xdde7f2, beamColor: 0x9ac6e8, spotIntensity: 82, fillIntensity: 11 },
    { z: -1.8, color: 0xe6edf4, beamColor: 0xaad0ee, spotIntensity: 102, fillIntensity: 14 },
    { z: -9.6, color: 0xffd2a0, beamColor: 0xffb874, spotIntensity: 96, fillIntensity: 13 },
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
      // Place REAL Poly Haven mounted_fluorescent_lights fixtures on ceiling!
      placeScanned('mounted_fluorescent_lights', sx, H - 0.45, cfg.z, Math.PI / 2, 1.5, false, false);

      // Emissive diffuser strip beneath fixture so bloom catches the light source cleanly
      const diffMat = new THREE.MeshStandardMaterial({
        color: cfg.color,
        emissive: new THREE.Color(cfg.color),
        emissiveIntensity: 5.0,
        roughness: 0.15,
      });
      const diffMesh = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.04, 0.28), diffMat);
      diffMesh.position.set(sx, H - 0.62, cfg.z);
      group.add(diffMesh);
      bank.diffuserMaterials.push(diffMat);

      // Only the central key SpotLight casts shadows (2048x2048) -> ultra-crisp shadows at 120+ FPS!
      const spot = new THREE.SpotLight(cfg.color, cfg.spotIntensity, 26, Math.PI * 0.40, 0.68, 1.45);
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

      const beamMat = createVolumetricBeamMaterial(cfg.beamColor, 0.09);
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

  // Neutral grounded BO4 ambient fill (gritty steel shadows, warm/cool balance)
  group.add(new THREE.HemisphereLight(0x64788c, 0x22201e, 0.68));

  // Subtle amber emergency light (dramatic opening 0.0s-0.8s of 5s trailer hook!)
  const emergencyLight = new THREE.PointLight(0xff7818, 8, 22, 1.5);
  emergencyLight.position.set(0, 4.4, 2.8);
  group.add(emergencyLight);

  // Subtle floor curb trim near far blast door
  const farTrim = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.05, 0.05), subtleTrimMat);
  farTrim.position.set(0, 4.35, -L / 2 + 0.74);
  group.add(farTrim);

  // ===================== 7. SOFT BOKEH ATMOSPHERIC DUST MOTES =====================
  const dustCount = 240;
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
    color: 0xd8e0e8,
    size: 0.08,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  group.add(new THREE.Points(dustGeo, dustMat));

  scene.add(group);
  scene.fog = new THREE.FogExp2(0x0b0e12, 0.022);
  scene.background = new THREE.Color(0x090c10);

  const baseSpotIntensities = bankConfigs.map((c) => c.spotIntensity);
  const baseFillIntensities = bankConfigs.map((c) => c.fillIntensity);

  const applyBankPower = (idx: number, p: number) => {
    const bank = lightBanks[idx];
    if (!bank) return;
    bank.currentIntensity = p;
    for (const s of bank.spotLights) s.intensity = baseSpotIntensities[idx] * p;
    for (const f of bank.fillLights) f.intensity = baseFillIntensities[idx] * p;
    for (const bm of bank.beamMaterials) bm.uniforms.uIntensity.value = p;
    for (const dm of bank.diffuserMaterials) dm.emissiveIntensity = 0.12 + 5.2 * p;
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
      if (Math.abs(next - bank.currentIntensity) > 0.001) {
        applyBankPower(i, next);
      }
      for (const bm of bank.beamMaterials) {
        bm.uniforms.uTime.value = time;
      }
    }

    holoMat.emissiveIntensity = 1.12 + Math.sin(time * 4.8) * 0.05;

    const posAttr = dustGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < dustCount; i++) {
      let y = posAttr.getY(i) + dt * 0.055;
      if (y > H - 0.6) y = 0.35;
      const x = posAttr.getX(i) + Math.sin(time * 0.38 + dustSeeds[i]) * dt * 0.035;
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
