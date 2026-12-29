// Copies the pictures of the game into src/assets and public.
//
//     node scripts/build-images.mjs <folder of the game>
import { copyFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const [game] = process.argv.slice(2);
if (!game) throw new Error('usage: node scripts/build-images.mjs <folder of the game>');
const root = path.join(import.meta.dirname, '..');
const assets = path.join(root, 'src/assets');
const site = path.join(root, 'public');
for (const folder of [path.join(assets, 'units'), path.join(assets, 'weather'), site]) await mkdir(folder, { recursive: true });

const icons = path.join(game, 'assets/icons');
const docs = path.join(game, 'docs');
await copyFile(path.join(icons, 'key_art.png'), path.join(assets, 'key-art.png'));
for (const name of ['berlin', 'cologne', 'boerde', 'campaign']) await copyFile(path.join(docs, `${name}.jpg`), path.join(assets, `${name}.jpg`));
for (const name of await readdir(path.join(icons, 'units')))
	if (name.endsWith('.png') && !name.startsWith('.')) await copyFile(path.join(icons, 'units', name), path.join(assets, 'units', name));

// Four pictures of 800x450 with light lines between and around them. Two pixels less on each side keep the lines out.
const TILES = { clear: [2, 2], night: [806, 2], snow: [2, 456], fog: [806, 456] };
for (const [name, [left, top]] of Object.entries(TILES))
	await sharp(path.join(docs, 'weather.jpg'))
		.extract({ left: left + 2, top: top + 2, width: 796, height: 446 })
		.jpeg({ quality: 94, chromaSubsampling: '4:4:4' })
		.toFile(path.join(assets, 'weather', `${name}.jpg`));

for (const [name, size] of /** @type {const} */ ([['favicon', 64], ['apple-touch-icon', 180], ['icon-512', 512]]))
	await sharp(path.join(icons, 'app_icon.png')).resize(size, size).png({ compressionLevel: 9 }).toFile(path.join(site, `${name}.png`));

// The full width of the key art shows both tanks; only sky is cut off.
await sharp(path.join(icons, 'key_art.png'))
	.resize(1200, 630, { fit: 'cover', position: 'bottom' })
	.jpeg({ quality: 86, mozjpeg: true })
	.toFile(path.join(site, 'og.jpg'));
