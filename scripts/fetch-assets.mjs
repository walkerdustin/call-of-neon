import fs from 'node:fs';
import path from 'node:path';

const PUBLIC = path.resolve('public/assets');

async function download(url, dest) {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1000) {
    console.log('SKIP (exists):', path.relative(process.cwd(), dest));
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
  console.log(`OK (${(buf.length / 1024).toFixed(0)} KB):`, path.relative(process.cwd(), dest));
}

async function fetchHdri(id, resKey = '2k') {
  const meta = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json();
  const entry = meta?.hdri?.[resKey]?.hdr;
  if (!entry?.url) throw new Error(`No HDR ${resKey} for ${id}`);
  await download(entry.url, path.join(PUBLIC, 'hdri', `${id}_${resKey}.hdr`));
}

async function fetchTexture(id, resKey = '2k') {
  const meta = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json();
  const maps = ['Diffuse', 'nor_gl', 'Rough', 'arm'];
  for (const m of maps) {
    const entry = meta?.[m]?.[resKey]?.jpg || meta?.[m]?.[resKey]?.png;
    if (!entry?.url) {
      console.log(`  (no ${m} map for ${id})`);
      continue;
    }
    const ext = entry.url.endsWith('.png') ? 'png' : 'jpg';
    const outName = m === 'Diffuse' ? 'diff' : m === 'Rough' ? 'rough' : m;
    await download(entry.url, path.join(PUBLIC, 'textures', id, `${outName}.${ext}`));
  }
}

async function main() {
  console.log('Fetching Poly Haven CC0 HDRIs...');
  await Promise.all([
    fetchHdri('hangar_interior', '2k'),
    fetchHdri('studio_small_09', '1k'),
  ]);

  console.log('Fetching Poly Haven CC0 2K PBR Textures...');
  await Promise.all([
    fetchTexture('hangar_concrete_floor', '2k'),
    fetchTexture('precast_concrete_wall', '2k'),
    fetchTexture('ribbed_concrete_wall', '2k'),
    fetchTexture('metal_plate_02', '2k'),
    fetchTexture('rubber_tiles', '2k'),
    fetchTexture('fabric_leather_02', '2k'),
  ]);
  console.log('All Poly Haven assets fetched successfully!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
