// Makes the trailer for the page out of the App Store previews of the game, with a still for each.
//
//     node scripts/build-film.mjs <folder of the game>
import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const [game] = process.argv.slice(2);
if (!game) throw new Error('usage: node scripts/build-film.mjs <folder of the game>');
const root = path.join(import.meta.dirname, '..');
const films = path.join(root, 'public/film');
const stills = path.join(root, 'src/assets/film');
for (const folder of [films, stills]) await mkdir(folder, { recursive: true });
const ffmpeg = (/** @type {string[]} */ ...args) => promisify(execFile)('ffmpeg', ['-v', 'error', '-y', ...args]);

/** Seconds into the film: the missile strike hits. */
const STILL = '5';
/** Widths of the small film, for phones, and how much detail each size may lose. */
const SMALL = { iphone: 1280, ipad: 960 };
const LOSS = { large: '27', small: '28' };

for (const [device, width] of Object.entries(SMALL)) {
	const source = path.join(game, `build/store/${device}-preview.mp4`);
	const film = (/** @type {'large' | 'small'} */ size, /** @type {string} */ scale) =>
		ffmpeg('-i', source, '-vf', scale, '-c:v', 'libx264', '-preset', 'slow', '-crf', LOSS[size], '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', path.join(films, `${device}-${size}.mp4`));
	await Promise.all([
		film('large', 'null'),
		film('small', `scale=${width}:-2`),
		ffmpeg('-ss', STILL, '-i', source, '-frames:v', '1', '-q:v', '2', path.join(stills, `${device}.jpg`)),
	]);
}
