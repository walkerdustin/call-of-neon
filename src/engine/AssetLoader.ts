import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

export interface PBRTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  aoMap?: THREE.Texture;
}

export interface LoadedAssets {
  envMap: THREE.Texture;
  weaponEnvMap: THREE.Texture;
  textures: {
    floor: PBRTextureSet;
    wallConcrete: PBRTextureSet;
    wallRibbed: PBRTextureSet;
    metalPlate: PBRTextureSet;
    rubber: PBRTextureSet;
    fabric: PBRTextureSet;
    holoSignage: THREE.Texture;
    carbonWeave: THREE.Texture;
  };
  models: {
    rifle: GLTF;
    drone: GLTF;
    props: GLTF;
  };
}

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
    const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());

    let done = 0;
    const total = 13;
    const step = (label: string) => {
      done++;
      onProgress(Math.min(1, done / total), label);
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
            step(label);
            resolve(gltf);
          },
          undefined,
          reject
        );
      });

    onProgress(0.03, 'LOADING HDRI ENVIRONMENT & 2K PBR MATERIALS...');

    const [
      envMap,
      weaponEnvMap,
      floor,
      wallConcrete,
      wallRibbed,
      metalPlate,
      rubber,
      fabric,
      holoSignage,
      carbonWeave,
      rifle,
      drone,
      props,
    ] = await Promise.all([
      loadHDRI('/assets/hdri/hangar_interior_2k.hdr', 'BAKED HANGAR HDRI LIGHTING'),
      loadHDRI('/assets/hdri/studio_small_09_1k.hdr', 'BAKED WEAPON SPECULAR IBL'),
      loadPBR('hangar_concrete_floor', 6, 9, 'LOADED 2K CONCRETE FLOOR PBR'),
      loadPBR('precast_concrete_wall', 4, 2, 'LOADED 2K PRECAST WALL PBR'),
      loadPBR('ribbed_concrete_wall', 3, 2, 'LOADED 2K RIBBED CONCRETE PBR'),
      loadPBR('metal_plate_02', 2, 2, 'LOADED 2K GUNMETAL PLATE PBR'),
      loadPBR('rubber_tiles', 4, 4, 'LOADED 2K TACTICAL RUBBER PBR'),
      loadPBR('fabric_leather_02', 2, 2, 'LOADED 2K OPERATOR FABRIC PBR'),
      loadTex('/assets/textures/custom/holo_signage.jpg', true, 1, 1).then((t) => {
        t.wrapS = THREE.ClampToEdgeWrapping;
        t.wrapT = THREE.ClampToEdgeWrapping;
        step('LOADED HOLOGRAPHIC TELEMETRY DISPLAY');
        return t;
      }),
      loadTex('/assets/textures/custom/carbon_weave.jpg', true, 4, 4).then((t) => {
        step('LOADED 2K CARBON FIBER WEAVE');
        return t;
      }),
      loadGLB('/assets/models/nx7_rifle.glb', 'LOADED NX-7 MODULAR AR MODEL'),
      loadGLB('/assets/models/talon_drone.glb', 'LOADED TALON-X DRONE MODEL'),
      loadGLB('/assets/models/facility_props.glb', 'LOADED KILLHOUSE FACILITY PROPS'),
    ]);

    pmrem.dispose();

    return {
      envMap,
      weaponEnvMap,
      textures: {
        floor,
        wallConcrete,
        wallRibbed,
        metalPlate,
        rubber,
        fabric,
        holoSignage,
        carbonWeave,
      },
      models: { rifle, drone, props },
    };
  }
}
