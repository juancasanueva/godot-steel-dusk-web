// Packs one city of the game, its vehicles, trees and sounds into small files for the live scene of the page.
//
//     node scripts/build-world.mjs <folder of the game>
//
// Every `.bin` file is gzip of: header length (u32), header (JSON), then the arrays one after the other. Arrays are
// whole numbers, stored as differences and split into bytes, because that is what gzip shrinks best.
// src/world/pack.ts reads them.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gzipSync, zstdDecompressSync } from 'node:zlib';
import opentype from 'opentype.js';
import sharp from 'sharp';
import { ExtrudeGeometry, ShapePath } from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const [game] = process.argv.slice(2);
if (!game) throw new Error('usage: node scripts/build-world.mjs <folder of the game>');
const out = path.join(import.meta.dirname, '..', 'public/world');
await rm(out, { recursive: true, force: true });
await mkdir(path.join(out, 'vehicles'), { recursive: true });
await mkdir(path.join(out, 'sounds'), { recursive: true });

const STEP = 64; // Steps in a metre for the city.
const TILE = 512; // Metres. Pieces of this size are drawn, or skipped when they are out of sight.

// --- The container ---

class Pack {
	head = {};
	#arrays = {};
	#blobs = [];
	#size = 0;

	/** @param {string} name @param {Int16Array | Uint16Array | Uint8Array | Int8Array} array @param {number} width */
	add(name, array, width) {
		const count = array.length / width;
		const bytes = array.BYTES_PER_ELEMENT;
		const mask = bytes === 2 ? 0xffff : 0xff;
		const half = bytes === 2 ? 0x8000 : 0x80;
		const blob = Buffer.alloc(array.length * bytes);
		for (let part = 0; part < width; part++) {
			let before = 0;
			for (let i = 0; i < count; i++) {
				const value = array[i * width + part];
				let gap = (value - before) & mask;
				if (gap >= half) gap -= mask + 1;
				before = value;
				const plain = gap < 0 ? -2 * gap - 1 : 2 * gap;
				blob[part * count * bytes + i] = plain & 0xff;
				if (bytes === 2) blob[part * count * bytes + count + i] = plain >> 8;
			}
		}
		this.#arrays[name] = [this.#size, count, width, { Int16Array: 'i16', Uint16Array: 'u16', Uint8Array: 'u8', Int8Array: 'i8' }[array.constructor.name]];
		this.#blobs.push(blob);
		this.#size += blob.length;
	}

	async write(file) {
		const head = Buffer.from(JSON.stringify({ ...this.head, arrays: this.#arrays }));
		const length = Buffer.alloc(4);
		length.writeUInt32LE(head.length);
		const packed = gzipSync(Buffer.concat([length, head, ...this.#blobs]), { level: 9 });
		await writeFile(path.join(out, file), packed);
		console.log(file.padEnd(28), `${Math.round(packed.length / 1024)} KB`);
	}
}

const floats = (buffer) => new Float32Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length));
const short = (value, what) => {
	const whole = Math.round(value);
	if (whole < -32768 || whole > 32767) throw new Error(`${what} is out of range: ${value}`);
	return whole;
};
const small = (value) => Math.max(-127, Math.min(127, Math.round(value * 127)));

// --- The city ---

const map = readFileSync(path.join(game, 'maps/cologne.map'));
const headLength = map.readUInt32LE(4);
const meta = JSON.parse(map.subarray(8, 8 + headLength).toString());
function blob(name) {
	const [offset, size, , squeezed] = meta.toc[name];
	const bytes = map.subarray(8 + headLength + offset, 8 + headLength + offset + size);
	return squeezed === 1 ? zstdDecompressSync(bytes) : bytes;
}

const city = new Pack();
city.head = {
	half: meta.half, play: meta.play, water: meta.water, heightStep: meta.height_step, navSize: meta.nav_size, navCell: meta.nav_cell, step: STEP,
	objectives: meta.objectives.map(({ id, name, x, z }) => ({ letter: id, name, x, z })),
	spawns: meta.spawns,
	tiles: [],
};

// Pieces of 256 m or less become tiles of 512 m, each with fewer than 65536 corners.
const groups = new Map();
meta.chunks.forEach(([x, z, , near], index) => {
	for (const part of ['g', 'b', 'w']) {
		if (!meta.toc[`${index}${part}/pos`]) continue;
		const at = [Math.floor(x / TILE), Math.floor(z / TILE)];
		const key = `${part}${near}/${at}`;
		if (!groups.has(key)) groups.set(key, { part, near, x: (at[0] + 0.5) * TILE, z: (at[1] + 0.5) * TILE, chunks: [] });
		groups.get(key).chunks.push(index);
	}
});

/**
 * Roofs count their tiles from the middle of the map, which needs more than 16 bits. Only the pattern matters, so each
 * roof counts from its own middle. Far buildings have no number and go by their place.
 */
function shiftUv(uv, pos, c0, c1) {
	const count = uv.length / 2;
	const middles = new Map();
	const keys = Array.from({ length: count }, (_, i) => {
		const id = c1[i * 4] + c1[i * 4 + 1] * 256;
		return `${c0[i * 4 + 3]}/${id || `${Math.floor(pos[i * 3] / 32)},${Math.floor(pos[i * 3 + 2] / 32)}`}`;
	});
	keys.forEach((key, i) => {
		const box = middles.get(key) ?? middles.set(key, [Infinity, -Infinity, Infinity, -Infinity]).get(key);
		box[0] = Math.min(box[0], uv[i * 2]);
		box[1] = Math.max(box[1], uv[i * 2]);
		box[2] = Math.min(box[2], uv[i * 2 + 1]);
		box[3] = Math.max(box[3], uv[i * 2 + 1]);
	});
	return Int16Array.from(uv, (value, i) => {
		const box = middles.get(keys[i >> 1]);
		const [low, high] = i & 1 ? [box[2], box[3]] : [box[0], box[1]];
		const middle = Math.max(-low, high) > 250 ? Math.round((low + high) / 2) : 0;
		return Math.max(-32768, Math.min(32767, Math.round((value - middle) * 128)));
	});
}

for (const group of groups.values()) {
	const { part, near, x: midX, z: midZ } = group;
	const tile = { pos: [], nrm: [], uv: [], c0: [], c1: [], idx: [] };
	let low = Infinity;
	let high = -Infinity;
	let reach = 0;
	const flush = () => {
		if (!tile.idx.length) return;
		const id = city.head.tiles.length;
		city.head.tiles.push({ part, near, x: midX, z: midZ, low, high, reach });
		city.add(`${id}/pos`, Int16Array.from(tile.pos), 3);
		if (part !== 'w') {
			city.add(`${id}/nrm`, Int8Array.from(tile.nrm), 3);
			city.add(`${id}/c0`, Uint8Array.from(tile.c0), 4);
			city.add(`${id}/c1`, Uint8Array.from(tile.c1), 4);
		}
		if (part === 'b') city.add(`${id}/uv`, Int16Array.from(tile.uv), 2);
		city.add(`${id}/idx`, Uint16Array.from(tile.idx), 3);
		for (const list of Object.values(tile)) list.length = 0;
		low = Infinity;
		high = -Infinity;
		reach = 0;
	};
	for (const index of group.chunks) {
		const name = `${index}${part}`;
		const pos = floats(blob(`${name}/pos`));
		const nrm = floats(blob(`${name}/nrm`));
		const uv = floats(blob(`${name}/uv`));
		const c0 = blob(`${name}/c0`);
		const c1 = blob(`${name}/c1`);
		const raw = blob(`${name}/idx`);
		const idx = new Uint32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
		if (tile.pos.length / 3 + pos.length / 3 > 65535) flush();
		const first = tile.pos.length / 3;
		for (let i = 0; i < pos.length; i += 3) {
			tile.pos.push(short((pos[i] - midX) * STEP, 'x'), short(pos[i + 1] * STEP, 'y'), short((pos[i + 2] - midZ) * STEP, 'z'));
			tile.nrm.push(small(nrm[i]), small(nrm[i + 1]), small(nrm[i + 2]));
			low = Math.min(low, pos[i + 1]);
			high = Math.max(high, pos[i + 1]);
			reach = Math.max(reach, Math.hypot(pos[i] - midX, pos[i + 2] - midZ));
		}
		if (part === 'b') for (const value of shiftUv(uv, pos, c0, c1)) tile.uv.push(value);
		for (const byte of c0) tile.c0.push(byte);
		for (const byte of c1) tile.c1.push(byte);
		// The game's renderer takes flat colours from the first corner, WebGL from the last one. Godot also winds
		// triangles the other way round.
		for (let i = 0; i < idx.length; i += 3) tile.idx.push(first + idx[i + 2], first + idx[i + 1], first + idx[i]);
	}
	flush();
}
city.add('height', Int16Array.from(floats(blob('height')), (y) => short(y * STEP, 'height')), 1);
city.add('nav', new Uint8Array(blob('nav')), 1);
const ids = blob('ids');
city.add('ids', new Uint16Array(ids.buffer.slice(ids.byteOffset, ids.byteOffset + ids.length)), 1);
// x and z in eighths of a metre; ground, top and radius in sixteenths; area in square metres.
const table = floats(blob('buildings'));
const buildings = [];
const parts = [8, 8, 16, 16, 16, 1];
table.forEach((value, i) => buildings.push(short(value * parts[i % 6], 'building')));
city.add('buildings', Int16Array.from(buildings), 6);

// Trees, cars and lamps: x, y, z, turn, width, height and four bytes of paint.
city.head.props = {};
const kinds = Map.groupBy(Object.keys(meta.toc).filter((key) => key.startsWith('p/')), (key) => key.split('/')[1]);
for (const [kind, keys] of kinds) {
	const place = [];
	const tint = [];
	for (const key of keys) {
		const rows = floats(blob(key));
		for (let i = 0; i < rows.length; i += 16) {
			const [xx, , xz, x, , yy, , y, , , , z, r, g, b, a] = rows.subarray(i, i + 16);
			place.push(short(x * 16, 'prop'), short(y * STEP, 'prop'), short(z * 16, 'prop'), short(Math.atan2(xz, xx) * 10000, 'turn'),
				short(Math.hypot(xx, xz) * 4096, 'width'), short(yy * 4096, 'height'));
			tint.push(...[r, g, b, a].map((value) => Math.round(Math.max(0, Math.min(1, value)) * 255)));
		}
	}
	city.head.props[kind] = place.length / 6;
	city.add(`p/${kind}`, Int16Array.from(place), 6);
	city.add(`t/${kind}`, Uint8Array.from(tint), 4);
}
await city.write('city.bin');
console.log(`  ${city.head.tiles.length} tiles`);

// Street light in red, contact shade in green.
for (const [name, size, quality] of [['light_in', 2048, 58], ['light_out', 1024, 50]]) {
	const file = await sharp(blob(name)).resize(size, size).avif({ quality, chromaSubsampling: '4:4:4', effort: 7 }).toFile(path.join(out, `${name}.avif`));
	console.log(`${name}.avif`.padEnd(28), `${Math.round(file.size / 1024)} KB`);
}

// --- Models ---

/** Reads the nodes and meshes of a `.glb` made by the game's own tools: one buffer, one primitive for each mesh. */
function readModel(file) {
	const bytes = readFileSync(file);
	const length = bytes.readUInt32LE(12);
	const gltf = JSON.parse(bytes.subarray(20, 20 + length).toString());
	const data = bytes.subarray(28 + length);
	const read = (index) => {
		const { bufferView, byteOffset = 0, componentType, count, type, normalized } = gltf.accessors[index];
		const view = gltf.bufferViews[bufferView];
		const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type];
		const [size, method, scale] = { 5121: [1, 'readUInt8', 255], 5123: [2, 'readUInt16LE', 65535], 5125: [4, 'readUInt32LE', 1], 5126: [4, 'readFloatLE', 1] }[componentType];
		const stride = view.byteStride ?? size * width;
		const values = new Float64Array(count * width);
		for (let i = 0; i < count; i++)
			for (let n = 0; n < width; n++) values[i * width + n] = data[method]((view.byteOffset ?? 0) + byteOffset + i * stride + n * size) / (normalized ? scale : 1);
		return values;
	};
	const parents = {};
	gltf.nodes.forEach((node, index) => node.children?.forEach((child) => (parents[child] = index)));
	return gltf.nodes.map((node, index) => {
		if (node.matrix || node.scale?.some((n) => Math.abs(n - 1) > 1e-4)) throw new Error(`${file}: ${node.name} has a scale`);
		const primitive = node.mesh === undefined ? null : gltf.meshes[node.mesh].primitives[0];
		return {
			name: node.name, parent: parents[index] ?? -1, at: node.translation ?? [0, 0, 0], turn: node.rotation ?? null,
			mesh: primitive && {
				pos: read(primitive.attributes.POSITION), nrm: read(primitive.attributes.NORMAL), col: read(primitive.attributes.COLOR_0),
				uv: primitive.attributes.TEXCOORD_0 === undefined ? null : read(primitive.attributes.TEXCOORD_0),
				uv2: primitive.attributes.TEXCOORD_1 === undefined ? null : read(primitive.attributes.TEXCOORD_1),
				idx: read(primitive.indices),
			},
		};
	});
}

/** @param {boolean} tracks Keep what the tracks need to run. */
async function packModel(file, to, tracks) {
	const nodes = readModel(file);
	const pack = new Pack();
	const largest = Math.max(...nodes.flatMap(({ mesh }) => (mesh ? mesh.pos.reduce((far, value) => Math.max(far, Math.abs(value)), 0) : 0)));
	const step = Math.floor(32000 / largest);
	pack.head = { step, nodes: nodes.map(({ name, parent, at, turn, mesh }) => ({ name, parent, at: at.map((n) => +n.toFixed(4)), turn, mesh: Boolean(mesh) })) };
	nodes.forEach(({ mesh }, id) => {
		if (!mesh) return;
		pack.add(`${id}/pos`, Int16Array.from(mesh.pos, (n) => short(n * step, 'model')), 3);
		pack.add(`${id}/nrm`, Int8Array.from(mesh.nrm, small), 3);
		pack.add(`${id}/col`, Uint8Array.from(mesh.col, (n) => Math.round(Math.sqrt(Math.max(0, Math.min(1, n))) * 255)), 4);
		if (tracks && mesh.uv2) {
			pack.add(`${id}/uv`, Int16Array.from(mesh.uv, (n) => short(Math.max(-60, Math.min(60, n)) * 512, 'uv')), 2);
			pack.add(`${id}/uv2`, Int16Array.from(mesh.uv2, (n) => short(Math.max(-3, Math.min(3, n)) * 10000, 'uv2')), 2);
		}
		pack.add(`${id}/idx`, Uint16Array.from(mesh.idx), 3);
	});
	await pack.write(to);
}

await packModel(path.join(game, 'assets/props/props.glb'), 'props.bin', false);
for (const id of ['leopard2a7', 'm1a2', 'bradley', 'fennek', 'pzh2000', 'iris_t', 'ah64', 'f35', 't14', 't90m', 'bmp3', 'brdm2', 'msta', 'pantsir', 'ka52', 'su34', 'drone'])
	await packModel(path.join(game, `assets/vehicles/${id}.glb`), `vehicles/${id}.bin`, true);

// --- The title, one metre high, to stand in the city ---

const ttf = readFileSync(path.join(game, 'assets/fonts/BarlowSemiCondensed-Bold.ttf'));
const font = opentype.parse(ttf.buffer.slice(ttf.byteOffset, ttf.byteOffset + ttf.length));
const capital = 1 / (font.charToGlyph('E').getMetrics().yMax / font.unitsPerEm);

/** The outline of a letter whose capitals are one metre high. */
function outline(letter) {
	const shape = new ShapePath();
	for (const { type, x, y, x1, y1, x2, y2 } of font.charToGlyph(letter).getPath(0, 0, capital).commands) {
		if (type === 'M') shape.moveTo(x, -y);
		else if (type === 'L') shape.lineTo(x, -y);
		else if (type === 'Q') shape.quadraticCurveTo(x1, -y1, x, -y);
		else if (type === 'C') shape.bezierCurveTo(x1, -y1, x2, -y2, x, -y);
	}
	return shape.toShapes();
}

const title = new Pack();
title.head = { step: 8000, letters: [] };
for (const [line, word] of ['STEEL', 'DUSK'].entries()) {
	let x = 0;
	for (const letter of word) {
		const geometry = mergeVertices(new ExtrudeGeometry(outline(letter), { depth: 0.2, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 1, curveSegments: 8 }).deleteAttribute('uv'), 1e-4);
		geometry.computeBoundingBox();
		const id = title.head.letters.length;
		title.head.letters.push({ line, letter, x: +x.toFixed(4), box: [geometry.boundingBox.min.toArray(), geometry.boundingBox.max.toArray()].map((v) => v.map((n) => +n.toFixed(3))) });
		title.add(`${id}/pos`, Int16Array.from(geometry.attributes.position.array, (n) => short(n * 8000, 'title')), 3);
		title.add(`${id}/nrm`, Int8Array.from(geometry.attributes.normal.array, small), 3);
		title.add(`${id}/idx`, Uint16Array.from(geometry.index.array), 3);
		x += (font.charToGlyph(letter).advanceWidth / font.unitsPerEm) * capital + 0.03;
	}
}
await title.write('title.bin');

// --- Sounds, as MP3 because every browser plays it ---

const SOUNDS = { cannon_1: 80, cannon_2: 80, cannon_3: 80, autocannon_1: 72, explosion_1: 80, explosion_2: 80, explosion_3: 80, impact_1: 72, impact_2: 72, hit_1: 72, engine: 64, wind: 64, rain: 64, thunder_1: 72, thunder_2: 72, order: 64, missile_1: 72 };
for (const [name, rate] of Object.entries(SOUNDS))
	await promisify(execFile)('ffmpeg', ['-v', 'error', '-y', '-i', path.join(game, `assets/audio/${name}.ogg`), '-ac', '1', '-b:a', `${rate}k`, path.join(out, `sounds/${name}.mp3`)]);
await promisify(execFile)('ffmpeg', ['-v', 'error', '-y', '-i', path.join(game, 'assets/audio/battle.ogg'), '-b:a', '96k', path.join(out, 'sounds/battle.mp3')]);
