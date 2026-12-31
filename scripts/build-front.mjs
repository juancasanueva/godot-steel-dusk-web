// Turns the campaign map of the game into src/data/front.ts.
//
//     node scripts/build-front.mjs <folder of the game> [preview.png]
//
// The map file stores no outlines, only two pictures: `ids` says which territory lies where, at half size, and the alpha
// channel of `skin` marks the pixels at every border, at full size. Together they give back the territories at full size.
// Their shared lines are then traced and simplified once each, so the territories always fit together.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { zstdDecompressSync } from 'node:zlib';
import sharp from 'sharp';

const WIDTH = 1000;
const MARGIN = 10;
const TOLERANCE = 1.2; // how far a simplified line may stray, in pixels of the view
const SPECK = 16; // smaller islands and lakes are left out, in square pixels of the map picture
const OUT = path.join(import.meta.dirname, '../src/data/front.ts');

const [game, preview] = process.argv.slice(2);
if (!game) throw new Error('usage: node scripts/build-front.mjs <folder of the game> [preview.png]');

/** @param {unknown} ok @param {string} message */
function check(ok, message) {
	if (!ok) throw new Error(message);
}

// ---- The map file: "SDM1", length of the header, header as JSON, then the blobs. ----

const file = await readFile(path.join(game, 'maps/campaign/germany.map'));
check(file.toString('latin1', 0, 4) === 'SDM1', 'not a map file');
const start = 8 + file.readUInt32LE(4);
const map = JSON.parse(file.toString('utf8', 8, start));

/** @param {string} name */
function blob(name) {
	const [offset, size, , packed] = map.toc[name];
	const raw = file.subarray(start + offset, start + offset + size);
	return packed ? zstdDecompressSync(raw) : raw;
}

/** @param {string} name @param {number} channel */
async function picture(name, channel) {
	const { data, info } = await sharp(blob(name)).extractChannel(channel).raw().toBuffer({ resolveWithObject: true });
	check(info.channels === 1, `${name}: one channel expected`);
	return { data, w: info.width, h: info.height };
}

const skin = await picture('skin', 3);
const half = await picture('ids', 0);
const { w, h } = skin;
check(half.w * 2 === w && half.h * 2 === h, 'ids should be half the size of skin');

/** @type {string[]} */
const ids = map.places.map((/** @type {{ id: string }} */ p) => p.id);
check(ids.every((id, n) => map.pieces[n] === id), 'places should come first among the pieces');

/** The lands beside Germany that one side holds for good. Seas and bystanders count as 0. @type {Record<string, 'blue' | 'red'>} */
const LANDS = { west: 'blue', east: 'red' };
check(map.sides.west === 'nato' && map.sides.east === 'russia', 'the lands beside Germany have other holders');
const names = ['', ...map.pieces];
const inGermany = (/** @type {number} */ t) => t > 0 && t <= ids.length;

// ---- Territories at full size. A pixel that is not marked equals the ones above and to its left. ----

const UNKNOWN = 255;
const grid = new Uint8Array(w * h).fill(UNKNOWN);
{
	/** @type {number[]} */
	const queue = [];
	for (let y = 0; y < half.h; y++)
		for (let x = 0; x < half.w; x++) {
			const at = (y * 2 + 1) * w + x * 2 + 1;
			grid[at] = half.data[y * half.w + x];
			queue.push(at);
		}
	const marked = (/** @type {number} */ at) => skin.data[at] === 255;
	let clashes = 0;
	const same = (/** @type {number} */ from, /** @type {number} */ to) => {
		if (grid[to] === UNKNOWN) {
			grid[to] = grid[from];
			queue.push(to);
		} else if (grid[to] !== grid[from]) clashes++;
	};
	for (let n = 0; n < queue.length; n++) {
		const at = queue[n];
		const x = at % w;
		if (x > 0 && !marked(at)) same(at, at - 1);
		if (at >= w && !marked(at)) same(at, at - w);
		if (x < w - 1 && !marked(at + 1)) same(at, at + 1);
		if (at + w < w * h && !marked(at + w)) same(at, at + w);
	}
	check(clashes === 0, `${clashes} pixels contradict the marks`);
	let open = 0;
	for (let at = 0; at < grid.length; at++)
		if (grid[at] === UNKNOWN) {
			open++;
			grid[at] = at % w ? grid[at - 1] : grid[at - w];
		}
	console.log(`map picture ${w}x${h}, ${open} pixels guessed`);
}
for (let at = 0; at < grid.length; at++) if (!inGermany(grid[at]) && !(names[grid[at]] in LANDS)) grid[at] = 0;

/** Gives small patches to whatever surrounds them. */
function dropSpecks() {
	const seen = new Uint8Array(w * h);
	let dropped = 0;
	for (let first = 0; first < grid.length; first++) {
		if (seen[first]) continue;
		const patch = [first];
		seen[first] = 1;
		/** @type {Map<number, number>} */
		const around = new Map();
		for (let n = 0; n < patch.length; n++) {
			const at = patch[n];
			const x = at % w;
			for (const to of [x > 0 ? at - 1 : -1, x < w - 1 ? at + 1 : -1, at - w, at + w]) {
				if (to < 0 || to >= grid.length) continue;
				if (grid[to] !== grid[first]) around.set(grid[to], (around.get(grid[to]) ?? 0) + 1);
				else if (!seen[to]) {
					seen[to] = 1;
					patch.push(to);
				}
			}
		}
		if (patch.length >= SPECK) continue;
		const other = [...around].sort((a, b) => b[1] - a[1])[0][0];
		for (const at of patch) grid[at] = other;
		dropped++;
	}
	return dropped;
}

/** Where a territory touches itself only by a corner, fill the gap: every line then has one clear course. */
function fillCorners() {
	let filled = 0;
	for (let y = 1; y < h; y++)
		for (let x = 1; x < w; x++) {
			const d = y * w + x;
			const [a, b, c] = [d - w - 1, d - w, d - 1];
			if (grid[a] === grid[d] && grid[b] !== grid[a] && grid[c] !== grid[a]) {
				grid[inGermany(grid[b]) ? c : b] = grid[a];
				filled++;
			} else if (grid[b] === grid[c] && grid[a] !== grid[b] && grid[d] !== grid[b]) {
				grid[inGermany(grid[a]) ? d : a] = grid[b];
				filled++;
			}
		}
	return filled;
}
for (let n = 0; dropSpecks() + fillCorners() > 0; n++) check(n < 50, 'cleaning the picture does not end');

// ---- Lines between territories, from one meeting point of three to the next. ----

/** @typedef {[number, number]} Point */
/** @typedef {{ left: number, right: number, points: Point[] }} Arc */

const W = w + 1; // corners of pixels in a row
const pixel = (/** @type {number} */ x, /** @type {number} */ y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : grid[y * w + x]);
const STEPS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // east, south, west, north

/** Territories to the left and right when leaving the corner in this direction, in a picture where y points down. */
function sides(/** @type {number} */ corner, /** @type {number} */ way) {
	const x = corner % W;
	const y = Math.floor(corner / W);
	const nw = pixel(x - 1, y - 1), ne = pixel(x, y - 1), sw = pixel(x - 1, y), se = pixel(x, y);
	return [[ne, se], [se, sw], [sw, nw], [nw, ne]][way];
}
const ways = (/** @type {number} */ corner) => [0, 1, 2, 3].filter((way) => sides(corner, way)[0] !== sides(corner, way)[1]);
const next = (/** @type {number} */ corner, /** @type {number} */ way) => corner + STEPS[way][0] + STEPS[way][1] * W;

const units = (map.bounds[2] - map.bounds[0]);
const scale = (WIDTH - MARGIN * 2) / units;
const HEIGHT = Math.round((map.bounds[3] - map.bounds[1]) * scale + MARGIN * 2);
const perUnit = w / (map.skin[0] * 2);
/** From units of the map to pixels of the view. @returns {Point} */
const view = (/** @type {number} */ x, /** @type {number} */ z) => [(x - map.bounds[0]) * scale + MARGIN, (z - map.bounds[1]) * scale + MARGIN];
/** @returns {Point} */
const viewCorner = (/** @type {number} */ x, /** @type {number} */ y) => view(x / perUnit - map.skin[0], y / perUnit - map.skin[1]);

/** @returns {number} */
function gap(/** @type {Point} */ p, /** @type {Point} */ a, /** @type {Point} */ b) {
	const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
	const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
	return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
}

/** Douglas-Peucker. @returns {Point[]} */
function simplify(/** @type {Point[]} */ points) {
	const keep = new Uint8Array(points.length);
	keep[0] = keep[points.length - 1] = 1;
	const open = [[0, points.length - 1]];
	for (let range = open.pop(); range; range = open.pop()) {
		const [a, b] = range;
		let far = 0;
		let at = -1;
		for (let n = a + 1; n < b; n++) {
			const d = gap(points[n], points[a], points[b]);
			if (d > far) [far, at] = [d, n];
		}
		if (far > TOLERANCE) {
			keep[at] = 1;
			open.push([a, at], [at, b]);
		}
	}
	return points.filter((_, n) => keep[n]);
}

const round = (/** @type {number} */ v) => Math.round(v * 10) / 10;

/** @type {Arc[]} */
const arcs = [];
{
	const used = new Set();
	const trace = (/** @type {number} */ from, /** @type {number} */ first) => {
		const [left, right] = sides(from, first);
		if (!inGermany(left) && !inGermany(right)) return;
		let corner = from;
		let way = first;
		const corners = [from];
		do {
			used.add(corner * 4 + way);
			corner = next(corner, way);
			used.add(corner * 4 + ((way + 2) % 4));
			corners.push(corner);
			const on = ways(corner);
			if (on.length !== 2) break;
			way = on[0] === (way + 2) % 4 ? on[1] : on[0];
		} while (corner !== from);
		// The middles of the pixel edges turn stairs into straight lines. Meeting points stay where they are.
		const xy = corners.map((c) => viewCorner(c % W, Math.floor(c / W)));
		/** @type {Point[]} */
		const middles = xy.slice(1).map((p, n) => [(p[0] + xy[n][0]) / 2, (p[1] + xy[n][1]) / 2]);
		/** @type {Point[]} */
		let points;
		if (corner === from && ways(from).length === 2) {
			const other = middles.reduce((best, p, n) => (Math.hypot(p[0] - middles[0][0], p[1] - middles[0][1]) > Math.hypot(middles[best][0] - middles[0][0], middles[best][1] - middles[0][1]) ? n : best), 0);
			points = [...simplify(middles.slice(0, other + 1)), ...simplify([...middles.slice(other), middles[0]]).slice(1)];
		} else points = simplify([xy[0], ...middles, xy[xy.length - 1]]);
		arcs.push({ left, right, points: points.map(([x, y]) => [round(x), round(y)]) });
	};
	/** @type {number[]} */
	const plain = [];
	for (let corner = 0; corner < W * (h + 1); corner++) {
		const on = ways(corner);
		if (on.length === 2) plain.push(corner);
		else for (const way of on) if (!used.has(corner * 4 + way)) trace(corner, way);
	}
	for (const corner of plain) for (const way of ways(corner)) if (!used.has(corner * 4 + way)) trace(corner, way);
}

const key = (/** @type {Point} */ p) => p.join();

/** Joins the lines around an area to closed rings with the area on the right. @returns {Point[][]} */
function rings(/** @type {(territory: number) => boolean} */ inside) {
	/** @type {Map<string, Point[]>} */
	const from = new Map();
	/** @type {Point[][]} */
	const out = [];
	for (const { left, right, points } of arcs) {
		if (inside(left) === inside(right)) continue;
		const run = inside(right) ? points : points.toReversed();
		if (key(run[0]) === key(run[run.length - 1])) out.push(run.slice(0, -1));
		else {
			check(!from.has(key(run[0])), `two lines leave ${key(run[0])}`);
			from.set(key(run[0]), run);
		}
	}
	for (const first of from.values()) {
		if (!from.delete(key(first[0]))) continue;
		const ring = first.slice(0, -1);
		for (let at = key(first[first.length - 1]); at !== key(first[0]); ) {
			const run = from.get(at);
			if (!run) throw new Error(`no line goes on from ${at}`);
			from.delete(at);
			ring.push(...run.slice(0, -1));
			at = key(run[run.length - 1]);
		}
		out.push(ring);
	}
	return out.filter((ring) => ring.length > 2).sort((a, b) => Math.abs(area([b])) - Math.abs(area([a])));
}

function area(/** @type {Point[][]} */ shape) {
	let sum = 0;
	for (const ring of shape) ring.forEach(([x, y], n) => (sum += x * ring[(n + 1) % ring.length][1] - y * ring[(n + 1) % ring.length][0]));
	return sum / 2;
}

function contains(/** @type {Point[][]} */ shape, /** @type {Point} */ [x, y]) {
	let inside = false;
	for (const ring of shape)
		ring.forEach(([ax, ay], n) => {
			const [bx, by] = ring[(n + 1) % ring.length];
			if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
		});
	return inside;
}

const line = (/** @type {Point[]} */ points) => `M${points.map(key).join('L')}`;
const closed = (/** @type {Point[][]} */ shape) => shape.map((ring) => `${line(ring)}Z`).join('');

// ---- Names, neighbours and owners, as the game has them. ----

/** @type {{ id: string, name: string, subtitle: string, kind: string }[]} */
const texts = JSON.parse(await readFile(path.join(game, 'tools/mapgen/maps.json'), 'utf8'));
const shapes = ids.map((_, n) => rings((t) => t === n + 1));
const germany = rings(inGermany);

const places = map.places.map((/** @type {{ id: string, name: string, kind: string, x: number, z: number }} */ p, /** @type {number} */ n) => {
	const text = texts.find((t) => t.id === p.id);
	check(text && text.name === p.name && text.kind === p.kind, `${p.id} differs between maps.json and the map file`);
	const [x, y] = view(p.x, p.z).map(round);
	return {
		id: p.id,
		name: p.name,
		kind: p.kind,
		description: text?.subtitle,
		x,
		y,
		path: closed(shapes[n]),
		neighbours: map.neighbours[p.id].filter((/** @type {string} */ id) => ids.includes(id)),
		entry: LANDS[Object.keys(LANDS).find((land) => map.neighbours[p.id].includes(land)) ?? ''] ?? null,
	};
});

/** @type {Map<string, Point[][]>} */
const shared = new Map();
for (const { left, right, points } of arcs) {
	if (!left || !right) continue;
	const pair = [left, right].sort((a, b) => a - b).map((t) => names[t]).join(' ');
	shared.set(pair, [...(shared.get(pair) ?? []), points]);
}
const borders = [...shared]
	.map(([pair, lines]) => ({ a: pair.split(' ')[0], b: pair.split(' ')[1], d: lines.map(line).join('') }));

// ---- Checks ----

check(places.length === 20, '20 places expected');
/** @type {Set<string>} */
const pairs = new Set();
places.forEach((/** @type {{ id: string, x: number, y: number, neighbours: string[] }} */ p) => {
	for (const other of p.neighbours) {
		check(map.neighbours[other].includes(p.id), `${p.id} and ${other} are neighbours in one direction only`);
		check(borders.some(({ a, b }) => (a === p.id && b === other) || (b === p.id && a === other)), `no border between ${p.id} and ${other}`);
		pairs.add([p.id, other].sort().join(' '));
	}
	const at = shapes.flatMap((shape, n) => (contains(shape, [p.x, p.y]) ? [ids[n]] : []));
	check(at.join() === p.id, `${p.id} lies in ${at.join() || 'no territory'}`);
});
for (const [land, side] of Object.entries(LANDS))
	for (const p of places) check((p.entry === side) === map.neighbours[land].includes(p.id), `${p.id} should ${p.entry === side ? 'not ' : ''}be open to ${side}`);
for (const { a, b } of borders) check(map.borders.some((/** @type {{ a: string, b: string }} */ g) => (g.a === a && g.b === b) || (g.a === b && g.b === a)), `the game has no border between ${a} and ${b}`);
for (const { a, b } of map.borders)
	if ([a, b].some((id) => ids.includes(id)) && [a, b].every((id) => ids.includes(id) || id in LANDS))
		check(borders.some((o) => (o.a === a && o.b === b) || (o.a === b && o.b === a)), `the border between ${a} and ${b} is missing`);

// No two lines may cross, and the territories together must be as large as Germany.
const segments = arcs.flatMap(({ points }) => points.slice(1).map((p, n) => /** @type {const} */ ([points[n], p])));
const turn = (/** @type {Point} */ a, /** @type {Point} */ b, /** @type {Point} */ c) => Math.sign(Math.round(((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * 100));
let crossings = 0;
segments.forEach(([a, b], n) => {
	for (let m = n + 1; m < segments.length; m++) {
		const [c, d] = segments[m];
		if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0])) continue;
		if (turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0) crossings++;
	}
});
check(crossings === 0, `${crossings} lines cross`);
const total = shapes.reduce((sum, shape) => sum + area(shape), 0);
check(Math.abs(total - area(germany)) < 0.01, 'the territories do not add up to Germany');

// The game stores its own border lines for the glow of the front. They were simplified more, but must run along ours.
let worst = 0;
let sum = 0;
let count = 0;
for (const { a, b, blob: name } of map.borders) {
	const [m, n] = [names.indexOf(a), names.indexOf(b)];
	const ours = arcs.filter((arc) => (arc.left === m && arc.right === n) || (arc.left === n && arc.right === m));
	if (!ours.length) continue;
	const raw = blob(name);
	for (let at = 0; at < raw.length; at += 12) {
		const p = view(raw.readFloatLE(at), raw.readFloatLE(at + 8));
		const d = Math.min(...ours.flatMap(({ points }) => points.slice(1).map((q, k) => gap(p, points[k], q))));
		worst = Math.max(worst, d);
		sum += d;
		count++;
	}
}
check(sum / count < 1.5 && worst < 12, `borders stray from the game: ${sum / count} on average, ${worst} at most`);

// ---- Output ----

const json = (/** @type {unknown} */ v) => JSON.stringify(v);
const text = `// Made by scripts/build-front.mjs from the campaign map of the game. Do not edit.
// ${map.attribution}

export type Side = 'blue' | 'red';

export interface Place {
	id: string;
	name: string;
	kind: 'city' | 'town' | 'fields';
	description: string;
	/** Where the battlefield lies, in the units of VIEW. */
	x: number;
	y: number;
	/** Outline of the territory, islands included. */
	path: string;
	neighbours: string[];
	/** Who can attack here first: the place borders land that this side holds from the start. */
	entry: Side | null;
}

/**
 * The line that two territories share: a place, and another one or the land beside Germany, "west" (BLUE) or "east" (RED).
 * Two places can meet too briefly to be neighbours. The front still runs between them then, as in the game.
 */
export interface Border {
	a: string;
	b: string;
	d: string;
}

export const VIEW = { width: ${WIDTH}, height: ${HEIGHT} };

export const places: Place[] = [
${places.map((/** @type {unknown} */ p) => `\t${json(p)},`).join('\n')}
];

export const borders: Border[] = [
${borders.map((b) => `\t${json(b)},`).join('\n')}
];

/** Outline of all of Germany, islands included. */
export const coast =
	${json(closed(germany))};
`;
await writeFile(OUT, text);

console.log(`view ${WIDTH}x${HEIGHT}, ${places.length} places, ${borders.length} borders, ${germany.length} outlines, ${segments.length} segments, ${(Buffer.byteLength(text) / 1000).toFixed(1)} kB`);
console.log(`distance to the border lines of the game: ${(sum / count).toFixed(2)} on average, ${worst.toFixed(2)} at most`);
console.log(`touching, but too briefly to be neighbours: ${borders.filter(({ a, b }) => !map.neighbours[a].includes(b)).map(({ a, b }) => `${a} ${b}`).join(', ') || 'none'}`);
for (const p of places) console.log(`  ${p.id} (${p.entry}): ${p.neighbours.join(', ')}`);

if (preview) {
	const colours = ['#3b6fb5', '#5e8fcf', '#88add9', '#2f5488', '#b5543b', '#cf7a5e', '#d9a088', '#88402f', '#4f8a5b', '#7fb08a', '#a58fc4', '#75609a', '#c4a24f', '#8a7a3b', '#5aa3a3'];
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}"><rect width="100%" height="100%" fill="#161226"/>
${places.map((/** @type {{ path: string }} */ p, /** @type {number} */ n) => `<path d="${p.path}" fill="${colours[n]}"/>`).join('')}
${borders.map((b) => `<path d="${b.d}" fill="none" stroke="${LANDS[b.b] ? (b.b === 'west' ? '#4af' : '#f33') : '#fff'}" stroke-width="${LANDS[b.b] ? 5 : 1.5}"/>`).join('')}
<path d="${closed(germany)}" fill="none" stroke="#fc6" stroke-width="1.5"/>
${places.map((/** @type {{ x: number, y: number, name: string }} */ p) => `<circle cx="${p.x}" cy="${p.y}" r="6"/><text x="${p.x}" y="${p.y + 28}" font-size="22" font-family="sans-serif" text-anchor="middle" fill="#fff">${p.name}</text>`).join('')}</svg>`;
	await sharp(Buffer.from(svg)).png().toFile(preview);
}
