import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import type { LoadedAssets } from '../engine/AssetLoader';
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

  // Dark brushed metal backing
  ctx.fillStyle = '#0e1218';
  ctx.fillRect(0, 0, 1024, 512);

  // Subtle horizontal metallic grain
  ctx.fillStyle = 'rgba(255,255,255,0.025)';
  for (let y = 0; y < 512; y += 3) {
    ctx.fillRect(0, y, 1024, 1);
  }

  // Top & bottom amber hazard stripes
  const drawStripes = (y0: number, h: number) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, y0, 1024, h);
    ctx.clip();
    ctx.fillStyle = '#181c22';
    ctx.fillRect(0, y0, 1024, h);
    ctx.fillStyle = '#f59e0b';
    for (let x = -120; x < 1180; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, y0 + h);
      ctx.lineTo(x + 32, y0 + h);
      ctx.lineTo(x + 68, y0);
      ctx.lineTo(x + 36, y0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  };
  drawStripes(0, 46);
  drawStripes(466, 46);

  // Crisp cyan tactical framing
  ctx.strokeStyle = 'rgba(0, 229, 255, 0.45)';
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 68, 976, 376);

  // Main stencil header
  ctx.fillStyle = '#eef6ff';
  ctx.font = 'bold 88px "Orbitron", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, 512, 232);

  // Glowing cyan divider
  ctx.fillStyle = '#00e5ff';
  ctx.fillRect(212, 265, 600, 4);

  // Subtitle
  ctx.fillStyle = '#ff9800';
  ctx.font = 'bold 30px "Share Tech Mono", monospace';
  ctx.fillText(subtitle, 512, 326);

  // Small technical barcode & coordinates
  ctx.fillStyle = 'rgba(180, 220, 245, 0.55)';
  ctx.font = '20px "Share Tech Mono", monospace';
  ctx.fillText('AUTOMATED COMBAT SIMULATOR // TALON-X LIVE MUNITIONS // CLASS-IV', 512, 392);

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
  ctx.fillStyle = 'rgba(255, 160, 20, 0.72)';
  ctx.fillRect(20, 88, 220, 8);
  ctx.fillRect(784, 88, 220, 8);
  ctx.font = 'bold 64px "Chakra Petch", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(235, 248, 255, 0.76)';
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
  g.addColorStop(0.0, 'rgba(230, 248, 255, 0.95)');
  g.addColorStop(0.35, 'rgba(170, 225, 255, 0.45)');
  g.addColorStop(1.0, 'rgba(120, 200, 255, 0.0)');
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

  // Room dimensions: X in [-9, 9] (18m wide), Z in [-14, 14] (28m long), Y in [0, 7.6]
  // Player spawns near Z = +9.5 facing -Z (toward SECTOR 04 wall & drones!)
  const W = 18;
  const L = 28;
  const H = 7.6;

  // ===================== MATERIALS =====================
  const floorMat = new THREE.MeshStandardMaterial({
    map: assets.textures.floor.map,
    normalMap: assets.textures.floor.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: assets.textures.floor.roughnessMap,
    roughness: 0.42,
    metalness: 0.18,
    color: new THREE.Color(0x9ea8b4),
    transparent: true,
    opacity: 0.80, // Lets real-time Planar Reflector shimmer cleanly through concrete grain!
  });

  const wallConcreteMat = new THREE.MeshStandardMaterial({
    map: assets.textures.wallConcrete.map,
    normalMap: assets.textures.wallConcrete.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: assets.textures.wallConcrete.roughnessMap,
    roughness: 0.84,
    metalness: 0.08,
    color: new THREE.Color(0x6d7784),
  });

  const wallRibbedMat = new THREE.MeshStandardMaterial({
    map: assets.textures.wallRibbed.map,
    normalMap: assets.textures.wallRibbed.normalMap,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughnessMap: assets.textures.wallRibbed.roughnessMap,
    roughness: 0.78,
    metalness: 0.14,
    color: new THREE.Color(0x525c68),
  });

  const darkSteelMat = new THREE.MeshStandardMaterial({
    map: assets.textures.metalPlate.map,
    normalMap: assets.textures.metalPlate.normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: assets.textures.metalPlate.roughnessMap,
    roughness: 0.42,
    metalness: 0.84,
    color: new THREE.Color(0x303741),
  });

  const ceilingMat = new THREE.MeshStandardMaterial({
    map: assets.textures.metalPlate.map,
    roughnessMap: assets.textures.metalPlate.roughnessMap,
    roughness: 0.72,
    metalness: 0.62,
    color: new THREE.Color(0x161b22),
  });

  const rubberZoneMat = new THREE.MeshStandardMaterial({
    map: assets.textures.rubber.map,
    normalMap: assets.textures.rubber.normalMap,
    roughnessMap: assets.textures.rubber.roughnessMap,
    roughness: 0.82,
    metalness: 0.08,
    color: new THREE.Color(0x282f38),
  });

  const cyanStripMat = new THREE.MeshStandardMaterial({
    color: 0x00e5ff,
    emissive: new THREE.Color(0x00e5ff),
    emissiveIntensity: 3.6,
    roughness: 0.15,
  });

  const amberStripMat = new THREE.MeshStandardMaterial({
    color: 0xff9800,
    emissive: new THREE.Color(0xff9800),
    emissiveIntensity: 3.2,
    roughness: 0.15,
  });

  // ===================== 1. SEALED FLOOR + REAL-TIME PLANAR REFLECTOR =====================
  const reflector = new Reflector(new THREE.PlaneGeometry(W, L), {
    clipBias: 0.003,
    textureWidth: 1024,
    textureHeight: 1024,
    color: 0x627386,
  });
  reflector.rotation.x = -Math.PI / 2;
  reflector.position.y = -0.002;
  group.add(reflector);

  const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(W, L), floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.receiveShadow = true;
  group.add(floorMesh);
  shootableMeshes.push(floorMesh);

  // Operator firing-line rubberized mat near spawn
  const firingMat = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.03, 3.6), rubberZoneMat);
  firingMat.position.set(0, 0.015, 9.2);
  firingMat.receiveShadow = true;
  group.add(firingMat);

  // Painted range distance lane decals on floor (10M, 15M, 20M)
  for (const [zPos, label] of [
    [4.5, '05M // LIVE LINE'],
    [-1.0, '10M // SECTOR A'],
    [-7.0, '15M // SECTOR B'],
  ] as const) {
    const decalMat = new THREE.MeshBasicMaterial({
      map: makeFloorDecalTexture(label),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 0.86), decalMat);
    decal.rotation.x = -Math.PI / 2;
    decal.position.set(0, 0.012, zPos);
    group.add(decal);
  }

  // Recessed glowing floor guidance strips (reflect gorgeously on the concrete floor!)
  for (const sx of [-7.6, 7.6]) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.025, L - 2.4), cyanStripMat);
    strip.position.set(sx, 0.014, 0);
    group.add(strip);
  }
  const firingLineGlow = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.022, 0.06), amberStripMat);
  firingLineGlow.position.set(0, 0.018, 7.35);
  group.add(firingLineGlow);

  // ===================== 2. ARCHITECTURAL SHELL (WALLS, COLUMNS, TRUSSES) =====================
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
  addStaticBox(W, H, 0.6, 0, H / 2, -L / 2 - 0.3, wallConcreteMat, true); // North (far wall)
  addStaticBox(W, H, 0.6, 0, H / 2, L / 2 + 0.3, wallConcreteMat, true);  // South (behind player)
  addStaticBox(0.6, H, L, -W / 2 - 0.3, H / 2, 0, wallConcreteMat, true); // West
  addStaticBox(0.6, H, L, W / 2 + 0.3, H / 2, 0, wallConcreteMat, true);  // East

  // Ceiling slab
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(W, L), ceilingMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.y = H;
  group.add(ceiling);

  // Ribbed acoustic concrete wall inset panels & heavy structural steel columns
  for (let z = -10.5; z <= 10.5; z += 7.0) {
    for (const side of [-1, 1]) {
      // Heavy steel architectural column
      addStaticBox(0.75, H, 0.92, side * (W / 2 - 0.32), H / 2, z, darkSteelMat, true, true);
      // Vertical cyan accent light tucked along column inner edge
      const colGlow = new THREE.Mesh(new THREE.BoxGeometry(0.05, 4.4, 0.06), cyanStripMat);
      colGlow.position.set(side * (W / 2 - 0.72), 2.5, z);
      group.add(colGlow);
    }
    // Overhead steel I-beam truss spanning the bay!
    addStaticBox(W - 0.6, 0.52, 0.44, 0, H - 0.38, z, darkSteelMat, false, true);
  }

  // Ribbed concrete architectural wall bays between columns
  for (const zBay of [-7.0, 0.0, 7.0]) {
    for (const side of [-1, 1]) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.24, 4.4, 5.4), wallRibbedMat);
      panel.position.set(side * (W / 2 - 0.12), 2.8, zBay);
      panel.receiveShadow = true;
      group.add(panel);
      shootableMeshes.push(panel);
    }
  }

  // Upper wall dark-steel catwalk / observation gallery trim
  for (const side of [-1, 1]) {
    addStaticBox(0.95, 0.24, L - 1, side * (W / 2 - 0.48), 5.35, 0, darkSteelMat, false, true);
    // Subtle warm amber rail accent above catwalk
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, L - 3), amberStripMat);
    rail.position.set(side * (W / 2 - 0.94), 5.48, 0);
    group.add(rail);
  }

  // ===================== 3. HERO HOLOGRAPHIC TELEMETRY WALL DISPLAYS =====================
  // Massive far-wall "SECTOR 04 // LIVE FIRE" backlit display above Blast Door!
  const holoMat = new THREE.MeshStandardMaterial({
    map: assets.textures.holoSignage,
    emissiveMap: assets.textures.holoSignage,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 1.55,
    roughness: 0.18,
    metalness: 0.1,
  });

  // Backlit screen bezel on far wall (centered above blast door, visible right down sightline!)
  addStaticBox(6.8, 3.05, 0.22, 0, 5.55, -L / 2 + 0.12, darkSteelMat, false);
  const mainHoloScreen = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 2.75), holoMat);
  mainHoloScreen.position.set(0, 5.55, -L / 2 + 0.25);
  group.add(mainHoloScreen);

  // Side tactical warning stencil panels centered cleanly inside open ribbed wall bays (z = 0.0 & z = -7.0)!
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
        emissive: new THREE.Color(0xbadfff),
        emissiveIntensity: 0.42,
        roughness: 0.34,
        metalness: 0.48,
      });
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.95, 3.65), darkSteelMat);
      frame.position.set(side * (W / 2 - 0.28), 2.8, zSign);
      group.add(frame);

      const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.45, 1.74), warnMat);
      sign.position.set(side * (W / 2 - 0.37), 2.8, zSign);
      sign.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
      group.add(sign);
    }
  }

  // ===================== 4. BLENDER MODULAR PROPS (ENHANCED WITH 2K PBR) =====================
  const enhancePropMaterials = (root: THREE.Object3D) => {
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.castShadow = true;
      obj.receiveShadow = true;
      const mat = obj.material as THREE.MeshStandardMaterial;
      if (!mat || !mat.name) return;
      if (mat.name === 'PropSteel' || mat.name === 'PropDark') {
        mat.normalMap = assets.textures.metalPlate.normalMap;
        mat.roughnessMap = assets.textures.metalPlate.roughnessMap;
        mat.normalScale = new THREE.Vector2(0.65, 0.65);
        mat.envMapIntensity = 1.25;
      } else if (mat.name === 'PropCarbon') {
        mat.map = assets.textures.carbonWeave;
        mat.color.setHex(0xb8c4d0);
        mat.roughness = 0.42;
        mat.metalness = 0.22;
      }
    });
  };

  const propsScene = assets.models.props.scene;
  const cloneProp = (name: string): THREE.Object3D | null => {
    const src = propsScene.getObjectByName(name);
    if (!src) return null;
    const clone = src.clone(true);
    // Clone materials so each light rig can dim independently
    clone.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material) {
        o.material = (o.material as THREE.Material).clone();
      }
    });
    enhancePropMaterials(clone);
    return clone;
  };

  // Heavy Pneumatic Blast Doors at North (far) and South (behind spawn)
  const northDoor = cloneProp('BlastDoor');
  if (northDoor) {
    northDoor.position.set(0, 0, -L / 2 + 0.36);
    group.add(northDoor);
    shootableMeshes.push(northDoor);
  }
  const southDoor = cloneProp('BlastDoor');
  if (southDoor) {
    southDoor.position.set(0, 0, L / 2 - 0.36);
    southDoor.rotation.y = Math.PI;
    group.add(southDoor);
    shootableMeshes.push(southDoor);
  }

  // Tactical Ballistic Cover Barriers (clean BO4 sightlines + flank lanes!)
  const coverPlacements: Array<[number, number, number]> = [
    [-3.6, 3.6, 0.14],
    [3.8, 2.2, -0.18],
    [0.0, -2.6, 0.0],
    [-4.8, -6.2, 0.25],
    [4.8, -6.5, -0.25],
  ];
  for (const [cx, cz, ry] of coverPlacements) {
    const cover = cloneProp('BallisticCover');
    if (!cover) continue;
    cover.position.set(cx, 0, cz);
    cover.rotation.y = ry;
    group.add(cover);
    shootableMeshes.push(cover);
    // Tight accurate AABB for sliding collision
    const box = new THREE.Box3().setFromObject(cover);
    box.expandByVector(new THREE.Vector3(-0.08, 0, -0.05));
    colliders.push(box);
  }

  // Tactical Munitions Crates (clustered nicely near pillars & cover)
  const cratePlacements: Array<[number, number, number, number]> = [
    [-6.6, 0, 5.2, 0.35],
    [-6.4, 0, 6.4, -0.15],
    [-6.5, 0.85, 5.7, 0.1], // stacked crate!
    [6.5, 0, 5.8, -0.4],
    [6.6, 0, -2.0, 0.12],
    [-6.5, 0, -10.8, 0.45],
    [6.2, 0, -10.5, -0.28],
  ];
  for (const [x, y, z, ry] of cratePlacements) {
    const crate = cloneProp('TacticalCrate');
    if (!crate) continue;
    crate.position.set(x, y, z);
    crate.rotation.y = ry;
    group.add(crate);
    shootableMeshes.push(crate);
    if (y === 0) {
      colliders.push(new THREE.Box3().setFromObject(crate));
    }
  }

  // 4 Ceiling Drone Deployment Hatches (drones actually drop out of these!)
  const hatchCoords: Array<[number, number]> = [
    [0.0, -5.0],   // Center hero hatch (used in 5s trailer hook cutscene!)
    [-4.8, -9.0],  // North-West hatch
    [4.8, -9.0],   // North-East hatch
    [0.0, -10.5],  // Deep center hatch
  ];
  for (const [hx, hz] of hatchCoords) {
    const hatch = cloneProp('CeilingHatch');
    if (hatch) {
      hatch.position.set(hx, H - 0.12, hz);
      group.add(hatch);
    }
    droneHatches.push(new THREE.Vector3(hx, H - 0.4, hz));
  }

  // ===================== 5. DRAMATIC 3-BANK OVERHEAD FLOODLIGHTS & VOLUMETRIC SHAFTS =====================
  // Bank 0: Near spawn (Z = +6.5), Bank 1: Mid bay (Z = -1.5), Bank 2: Far bay (Z = -9.5)
  const bankConfigs = [
    { z: 6.2, color: 0xd6ecff, beamColor: 0x72c8ff, spotIntensity: 135, fillIntensity: 12 },
    { z: -1.8, color: 0xe6f3ff, beamColor: 0x86d6ff, spotIntensity: 165, fillIntensity: 16 },
    { z: -9.6, color: 0xffe4c4, beamColor: 0xffb366, spotIntensity: 155, fillIntensity: 15 },
  ];

  const beamConeGeo = new THREE.CylinderGeometry(0.95, 4.3, 6.8, 28, 1, true);
  // Shift cylinder pivot to top center so it hangs down cleanly from the light fixture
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
      const rig = cloneProp('FloodlightRig');
      if (rig) {
        rig.position.set(sx, H - 0.72, cfg.z);
        group.add(rig);
        rig.traverse((o) => {
          if (o instanceof THREE.Mesh && o.name === 'LightDiffuser') {
            bank.diffuserMaterials.push(o.material as THREE.MeshStandardMaterial);
          }
        });
      }

      // Shadow-casting SpotLight (one shadow caster per bank side for ultra-clean shadows & 60+ fps!)
      const spot = new THREE.SpotLight(cfg.color, cfg.spotIntensity, 24, Math.PI * 0.36, 0.62, 1.45);
      spot.position.set(sx, H - 0.9, cfg.z);
      spot.target.position.set(sx * 0.62, 0, cfg.z - 0.6);
      if (sx < 0) {
        spot.castShadow = true;
        spot.shadow.mapSize.set(1024, 1024);
        spot.shadow.bias = -0.0005;
        spot.shadow.normalBias = 0.03;
      }
      group.add(spot);
      group.add(spot.target);
      bank.spotLights.push(spot);

      // Volumetric god-ray shaft cone
      const beamMat = createVolumetricBeamMaterial(cfg.beamColor, 0.13);
      const beamMesh = new THREE.Mesh(beamConeGeo, beamMat);
      beamMesh.position.set(sx, H - 0.85, cfg.z);
      beamMesh.rotation.z = sx < 0 ? 0.14 : -0.14;
      group.add(beamMesh);
      bank.beamMaterials.push(beamMat);
    }

    // Center cool/warm bounce fill point light per bank
    const fill = new THREE.PointLight(cfg.color, cfg.fillIntensity, 18, 1.6);
    fill.position.set(0, 3.4, cfg.z);
    group.add(fill);
    bank.fillLights.push(fill);

    lightBanks.push(bank);
  }

  // Ambient + Hemisphere base lighting (moody BO4 dark blue-steel shadows!)
  const hemi = new THREE.HemisphereLight(0x3e6288, 0x161c24, 0.55);
  group.add(hemi);

  // Subtle cyan bounce light near the SECTOR 04 holographic wall display
  const holoBounce = new THREE.PointLight(0x00d4ff, 14, 15, 1.7);
  holoBounce.position.set(0, 4.8, -L / 2 + 2.4);
  group.add(holoBounce);

  // Emergency amber pulse light (dramatic hero light during opening 0.0s-0.8s of 5s trailer hook!)
  const emergencyLight = new THREE.PointLight(0xff6b00, 10, 22, 1.5);
  emergencyLight.position.set(0, 4.5, 2.5);
  group.add(emergencyLight);

  // ===================== 6. VOLUMETRIC FLOATING DUST MOTES =====================
  const dustCount = 340;
  const dustPositions = new Float32Array(dustCount * 3);
  const dustSeeds = new Float32Array(dustCount);
  for (let i = 0; i < dustCount; i++) {
    dustPositions[i * 3] = (Math.random() - 0.5) * (W - 2);
    dustPositions[i * 3 + 1] = 0.4 + Math.random() * (H - 1.2);
    dustPositions[i * 3 + 2] = (Math.random() - 0.5) * (L - 2);
    dustSeeds[i] = Math.random() * Math.PI * 2;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dustMat = new THREE.PointsMaterial({
    map: makeSoftDustTexture(),
    color: 0xcbeeff,
    size: 0.085,
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const dustPoints = new THREE.Points(dustGeo, dustMat);
  group.add(dustPoints);

  scene.add(group);
  scene.fog = new THREE.FogExp2(0x060b12, 0.024);
  scene.background = new THREE.Color(0x050910);

  const baseSpotIntensities = bankConfigs.map((c) => c.spotIntensity);
  const baseFillIntensities = bankConfigs.map((c) => c.fillIntensity);

  const applyBankPower = (idx: number, p: number) => {
    const bank = lightBanks[idx];
    if (!bank) return;
    bank.currentIntensity = p;
    for (const s of bank.spotLights) s.intensity = baseSpotIntensities[idx] * p;
    for (const f of bank.fillLights) f.intensity = baseFillIntensities[idx] * p;
    for (const bm of bank.beamMaterials) bm.uniforms.uIntensity.value = p;
    for (const dm of bank.diffuserMaterials) dm.emissiveIntensity = 0.15 + 7.2 * p;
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
    // Smooth snappy ballast ramp for floodlight banks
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

    // Subtle holographic wall flicker
    holoMat.emissiveIntensity = 1.48 + Math.sin(time * 5.2) * 0.07;

    // Gentle upward/lateral drift of illuminated dust motes
    const posAttr = dustGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < dustCount; i++) {
      let y = posAttr.getY(i) + dt * 0.065;
      if (y > H - 0.6) y = 0.35;
      const x = posAttr.getX(i) + Math.sin(time * 0.4 + dustSeeds[i]) * dt * 0.04;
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
