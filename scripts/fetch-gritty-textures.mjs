import fs from 'node:fs';
import path from 'node:path';

const PUBLIC = path.resolve('public/assets/textures');

async function download(url, dest) {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1000) {
    console.log('SKIP:', path.relative(process.cwd(), dest));
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
  console.log(`OK (${(buf.length / 1024).toFixed(0)} KB):`, path.relative(process.cwd(), dest));
}

async function fetchTexture(id, resKey = '4k') {
  const meta = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json();
  for (const m of ['Diffuse', 'nor_gl', 'Rough', 'arm']) {
    const entry = meta?.[m]?.[resKey]?.jpg || meta?.[m]?.['2k']?.jpg;
    if (!entry?.url) continue;
    const outName = m === 'Diffuse' ? 'diff' : m === 'Rough' ? 'rough' : m;
    await download(entry.url, path.join(PUBLIC, id, `${outName}.jpg`));
  }
}

async function main() {
  console.log('Fetching 4K gritty Black Ops 4 military PBR textures...');
  await Promise.all([
    fetchTexture('dirty_concrete', '2k'),
    fetchTexture('factory_wall', '2k'),
    fetchTexture('damaged_concrete_floor_02', '2k'),
    fetchTexture('worn_corrugated_iron', '2k'),
  ]);
  console.log('All gritty military PBR textures ready!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
