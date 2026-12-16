import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('public/assets/props');

const MODELS = [
  'concrete_road_barrier_02',
  'ammo_box',
  'old_military_crate',
  'Barrel_01',
  'mounted_fluorescent_lights',
  'flood_lights',
  'modular_industrial_pipes_01',
  'modular_electric_cables',
  'security_camera_01',
  'power_box_01',
  'worn_metal_rack',
  'korean_fire_extinguisher_01',
];

async function download(url, dest) {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 500) {
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
}

async function fetchModel(id) {
  const meta = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json();
  const gltfInfo = meta?.gltf?.['2k']?.gltf || meta?.gltf?.['1k']?.gltf;
  if (!gltfInfo?.url) {
    console.warn(`No glTF found for ${id}`);
    return;
  }
  const dir = path.join(OUT, id);
  const mainFile = path.join(dir, `${id}.gltf`);
  await download(gltfInfo.url, mainFile);

  const includes = gltfInfo.include || {};
  await Promise.all(
    Object.entries(includes).map(([relPath, info]) =>
      download(info.url, path.join(dir, relPath))
    )
  );
  console.log(`OK MODEL: ${id} (${Object.keys(includes).length + 1} files)`);
}

async function main() {
  console.log('Fetching Poly Haven CC0 Photoscanned 3D Studio Models...');
  await Promise.all(MODELS.map((id) => fetchModel(id)));
  console.log('All Poly Haven 3D studio models downloaded!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
