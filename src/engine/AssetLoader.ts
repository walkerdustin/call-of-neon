import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

export interface PBRTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

export type PhotoscannedPropKey =
  | 'concrete_road_barrier_02'
  | 'ammo_box'
  | 'old_military_crate'
  | 'Barrel_01'
  | 'mounted_fluorescent_lights'
  | 'flood_lights'
  | 'modular_industrial_pipes_01'
  | 'security_camera_01'
  | 'power_box_01'
  | 'worn_metal_rack'
  | 'korean_fire_extinguisher_01';

export interface LoadedAssets {
  envMap: THREE.Texture;
  weaponEnvMap: THREE.Texture;
  textures: {
    floor: PBRTextureSet;
    wallDirtyConcrete: PBRTextureSet;
    wallFactory: PBRTextureSet;
    corrugatedIron: PBRTextureSet;
    woodPlanks: PBRTextureSet;
    metalPlate: PBRTextureSet;
    rubber: PBRTextureSet;
    holoSignage: THREE.Texture;
  };
  models: {
    m4Fps: GLTF;
    eotech: GLTF;
    pistol: GLTF;
    c4Charge: GLTF;
    brassShell: GLTF;
    drone: GLTF;
    facilityProps: GLTF;
    scannedProps: Record<PhotoscannedPropKey, GLTF>;
  };
  allTextures: THREE.Texture[];
}

const SCANNED_PROP_KEYS: PhotoscannedPropKey[] = [
  'concrete_road_barrier_02',
  'ammo_box',
  'old_military_crate',
  'Barrel_01',
  'mounted_fluorescent_lights',
  'flood_lights',
  'modular_industrial_pipes_01',
  'security_camera_01',
  'power_box_01',
  'worn_metal_rack',
  'korean_fire_extinguisher_01',
];

export class AssetLoader {
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly gltfLoader = new GLTFLoader();
  private readonly rgbeLoader = new RGBELoader();

  async loadAll(
    renderer: THREE.WebGLRenderer,
    onProgress: (ratio: number, status: string) => void
  ): Promise<LoadedAssets> {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const allTextures: THREE.Texture[] = [];

    let done = 0;
    const total = 17 + SCANNED_PROP_KEYS.length;
    const step = (label: string) => {
      done++;
      onProgress(Math.min(0.92, (done / total) * 0.92), label);
    };

    const loadTex = (url: string, isColor: boolean, repeatX = 1, repeatY = 1): Promise<THREE.Texture> =>
      new Promise((resolve, reject) => {
        this.textureLoader.load(
          url,
          (tex) => {
            tex.wrapS = THREE.RepeatWrapping;
            tex.wrapT = THREE.RepeatWrapping;
            tex.repeat.set(repeatX, repeatY);
            tex.anisotropy = maxAniso;
            tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
            tex.needsUpdate = true;
            allTextures.push(tex);
            resolve(tex);
          },
          undefined,
          reject
        );
      });

    const loadPBR = async (dir: string, rx: number, ry: number, label: string): Promise<PBRTextureSet> => {
      const [map, normalMap, roughnessMap] = await Promise.all([
        loadTex(`/assets/textures/${dir}/diff.jpg`, true, rx, ry),
        loadTex(`/assets/textures/${dir}/nor_gl.jpg`, false, rx, ry),
        loadTex(`/assets/textures/${dir}/rough.jpg`, false, rx, ry),
      ]);
      step(label);
      return { map, normalMap, roughnessMap };
    };

    const loadHDRI = (url: string, label: string): Promise<THREE.Texture> =>
      new Promise((resolve, reject) => {
        this.rgbeLoader.load(
          url,
          (hdr) => {
            const envRT = pmrem.fromEquirectangular(hdr);
            hdr.dispose();
            step(label);
            resolve(envRT.texture);
          },
          undefined,
          reject
        );
      });

    const loadGLB = (url: string, label: string): Promise<GLTF> =>
      new Promise((resolve, reject) => {
        this.gltfLoader.load(
          url,
          (gltf) => {
            gltf.scene.traverse((o) => {
              if (o instanceof THREE.Mesh && o.material) {
                const mats = Array.isArray(o.material) ? o.material : [o.material];
                for (const m of mats) {
                  const std = m as THREE.MeshStandardMaterial;
                  for (const t of [std.map, std.normalMap, std.roughnessMap, std.metalnessMap, std.aoMap]) {
                    if (t) {
                      t.anisotropy = maxAniso;
                      allTextures.push(t);
                    }
                  }
                }
              }
            });
            step(label);
            resolve(gltf);
          },
          undefined,
          reject
        );
      });

    onProgress(0.02, 'LOADING 2K M4A1 FPS RIG, EOTECH SCOPE & SPECIALIST HQ PROPS...');

    const [
      envMap,
      weaponEnvMap,
      floor,
      wallDirtyConcrete,
      wallFactory,
      corrugatedIron,
      woodPlanks,
      metalPlate,
      rubber,
      holoSignage,
      m4Fps,
      eotech,
      pistol,
      c4Charge,
      brassShell,
      drone,
      facilityProps,
      ...scannedList
    ] = await Promise.all([
      loadHDRI('/assets/hdri/hangar_interior_2k.hdr', 'HDRI ENVIRONMENT LIGHTING READY'),
      loadHDRI('/assets/hdri/studio_small_09_1k.hdr', 'HDRI WEAPON IBL READY'),
      loadPBR('damaged_concrete_floor_02', 5, 8, 'LOADED 2K CONCRETE FLOOR PBR'),
      loadPBR('dirty_concrete', 4, 2, 'LOADED 2K POURED CONCRETE PBR'),
      loadPBR('factory_wall', 3, 2, 'LOADED 2K INDUSTRIAL WALL PBR'),
      loadPBR('worn_corrugated_iron', 5, 3, 'LOADED 2K CORRUGATED STEEL PBR'),
      loadPBR('wood_planks', 3, 2, 'LOADED 2K ARCHITECTURAL WOOD SLAT PBR'),
      loadPBR('metal_plate_02', 2, 2, 'LOADED 2K BRUSHED STEEL PBR'),
      loadPBR('rubber_tiles', 4, 4, 'LOADED 2K TACTICAL RUBBER PBR'),
      loadTex('/assets/textures/custom/holo_signage.jpg', true, 1, 1).then((t) => {
        t.wrapS = THREE.ClampToEdgeWrapping;
        t.wrapT = THREE.ClampToEdgeWrapping;
        step('LOADED SECURITY MONITOR DISPLAY');
        return t;
      }),
      loadGLB('/assets/models/m4_fps.glb', 'LOADED 2K ANIMATED M4A1 + GLOVED HANDS'),
      loadGLB('/assets/models/eotech.glb', 'LOADED 2K EOTECH XPS2-1 HOLOGRAPHIC SCOPE'),
      loadGLB('/assets/models/strife_pistol.glb', 'LOADED STRIFE-9 TACTICAL PISTOL SIDEARM'),
      loadGLB('/assets/models/c4_charge.glb', 'LOADED 3D C4 BREACHING CHARGE'),
      loadGLB('/assets/models/brass_shell.glb', 'LOADED 3D BRASS SHELL CASING'),
      loadGLB('/assets/models/talon_drone.glb', 'LOADED HIGH-POLY COMBAT DRONE'),
      loadGLB('/assets/models/facility_props.glb', 'LOADED BLAST DOORS & CEILING HATCHES'),
      ...SCANNED_PROP_KEYS.map((id) =>
        loadGLB(`/assets/props/${id}/${id}.gltf`, `LOADED PHOTOSCAN: ${id.toUpperCase()}`)
      ),
    ]);

    pmrem.dispose();

    const scannedProps = {} as Record<PhotoscannedPropKey, GLTF>;
    SCANNED_PROP_KEYS.forEach((id, i) => {
      scannedProps[id] = scannedList[i];
    });

    return {
      envMap,
      weaponEnvMap,
      textures: {
        floor,
        wallDirtyConcrete,
        wallFactory,
        corrugatedIron,
        woodPlanks,
        metalPlate,
        rubber,
        holoSignage,
      },
      models: {
        m4Fps,
        eotech,
        pistol,
        c4Charge,
        brassShell,
        drone,
        facilityProps,
        scannedProps,
      },
      allTextures,
    };
  }
}
