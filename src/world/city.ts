// The city as the game knows it: ground, buildings and water to draw, heights and ways to ask about.
import { BufferAttribute, BufferGeometry, DataTexture, FloatType, Group, Mesh, NearestFilter, RGBAFormat, Sphere, Vector3, type ShaderMaterial } from 'three';
import type { Side } from './catalog';
import { clamp } from './light';
import type { Pack } from './pack';

interface Tile {
	part: 'g' | 'b' | 'w';
	near: boolean;
	x: number;
	z: number;
	low: number;
	high: number;
	reach: number;
}

export interface CityHead {
	half: number;
	play: number;
	water: number;
	heightStep: number;
	navSize: number;
	navCell: number;
	step: number;
	objectives: { name: string; letter: string; x: number; z: number }[];
	/** Headquarters of both sides: x, z. */
	spawns: Record<Side, [number, number]>;
	tiles: Tile[];
	props: Record<string, number>;
}

export interface Building {
	x: number;
	z: number;
	ground: number;
	top: number;
	radius: number;
	area: number;
}

export interface CityMaterials {
	ground: ShaderMaterial;
	building: ShaderMaterial;
	water: ShaderMaterial;
	groundShadow: ShaderMaterial;
	buildingShadow: ShaderMaterial;
}

/** Pixels across the copy of the light picture. */
const LAMPS = 512;
/** Layers of the scene: what the near and the far shadow map see. */
export const NEAR_SHADOW = 1;
export const FAR_SHADOW = 2;

/** WebGL wants every corner to start at a multiple of four bytes. */
function padded<T extends Int16Array | Int8Array>(from: T): T {
	const count = from.length / 3;
	const out = new (from.constructor as new (length: number) => T)(count * 4);
	for (let i = 0; i < count; i++) {
		out[i * 4] = from[i * 3];
		out[i * 4 + 1] = from[i * 3 + 1];
		out[i * 4 + 2] = from[i * 3 + 2];
	}
	return out;
}

/** An attribute whose numbers are thrown away once the graphics card has them. */
function sent(array: Int16Array | Int8Array | Uint8Array | Uint16Array, width: number, normalized = false) {
	const attribute = new BufferAttribute(array, width, normalized);
	attribute.onUpload(function (this: BufferAttribute) {
		(this as { array: unknown }).array = null;
	});
	return attribute;
}

/** Corners and flat sides of a model in one of the packs. */
export function shape(pack: Pack<unknown>, id: string | number, colour?: string) {
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', sent(padded(pack.read<Int16Array<ArrayBuffer>>(`${id}/pos`)), 4));
	if (pack.has(`${id}/nrm`)) geometry.setAttribute('normal', sent(padded(pack.read<Int8Array<ArrayBuffer>>(`${id}/nrm`)), 4, true));
	if (colour && pack.has(`${id}/${colour}`)) geometry.setAttribute('paintIn', sent(pack.read<Uint8Array<ArrayBuffer>>(`${id}/${colour}`), 4, true));
	geometry.setIndex(sent(pack.read<Uint16Array<ArrayBuffer>>(`${id}/idx`), 1));
	return geometry;
}

export class City {
	readonly group = new Group();
	readonly head: CityHead;
	readonly buildings: Building[] = [];
	/** One texel for each building: collapse, damage, ground height, visible share. */
	readonly state: DataTexture;
	readonly texels: Float32Array<ArrayBuffer>;
	/** Set when something changed that the far shadow map has to show. */
	stale = true;
	private readonly heights: Int16Array;
	private readonly across: number;
	/** What it costs to drive over each cell of the play area, row by row; 0 is blocked. Rubble changes it. */
	readonly nav: Uint8Array;
	/** The building on each cell, or 0. */
	readonly ids: Uint16Array;

	private lamps?: Uint8Array;

	constructor(private readonly pack: Pack<CityHead>) {
		this.head = pack.head;
		this.heights = pack.read<Int16Array<ArrayBuffer>>('height');
		this.across = Math.round(Math.sqrt(this.heights.length));
		this.nav = pack.read<Uint8Array<ArrayBuffer>>('nav');
		this.ids = pack.read<Uint16Array<ArrayBuffer>>('ids');
		const rows = pack.read<Int16Array<ArrayBuffer>>('buildings');
		for (let i = 0; i < rows.length; i += 6) this.buildings.push({ x: rows[i] / 8, z: rows[i + 1] / 8, ground: rows[i + 2] / 16, top: rows[i + 3] / 16, radius: rows[i + 4] / 16, area: rows[i + 5] });
		const tall = Math.ceil(this.buildings.length / 256);
		this.texels = new Float32Array(256 * tall * 4);
		this.buildings.forEach(({ ground }, id) => this.texels.set([0, 0, ground, 1], id * 4));
		this.state = new DataTexture(this.texels, 256, tall, RGBAFormat, FloatType);
		this.state.minFilter = this.state.magFilter = NearestFilter;
		this.state.needsUpdate = true;
	}

	/** Builds the pieces nearest to `from` first and rests between them, so the page stays responsive. */
	async build(materials: CityMaterials, from: { x: number; z: number }, rest: () => Promise<void>, done?: (share: number) => void) {
		const order = this.head.tiles.map((tile, id) => ({ tile, id, gap: Math.hypot(tile.x - from.x, tile.z - from.z) - tile.reach })).sort((a, b) => a.gap - b.gap);
		let made = 0;
		for (const { tile, id } of order) {
			this.group.add(this.piece(tile, id, materials));
			done?.(++made / order.length);
			await rest();
		}
	}

	private piece(tile: Tile, id: number, materials: CityMaterials) {
		const { step } = this.head;
		const geometry = shape(this.pack, id, 'c0');
		if (tile.part !== 'w') geometry.setAttribute('paramIn', sent(this.pack.read<Uint8Array<ArrayBuffer>>(`${id}/c1`), 4, true));
		if (tile.part === 'b') geometry.setAttribute('uv', sent(this.pack.read<Int16Array<ArrayBuffer>>(`${id}/uv`), 2));
		const middle = (tile.low + tile.high) / 2;
		geometry.boundingSphere = new Sphere(new Vector3(0, middle * step, 0), Math.hypot(tile.reach, tile.high - middle) * step);
		const mesh = new Mesh(geometry, tile.part === 'g' ? materials.ground : tile.part === 'b' ? materials.building : materials.water);
		mesh.position.set(tile.x, 0, tile.z);
		mesh.scale.setScalar(1 / step);
		mesh.updateMatrix();
		mesh.matrixAutoUpdate = false;
		if (tile.part !== 'w') {
			mesh.userData.shadow = tile.part === 'g' ? materials.groundShadow : materials.buildingShadow;
			mesh.layers.enable(NEAR_SHADOW);
			mesh.layers.enable(FAR_SHADOW);
		}
		return mesh;
	}

	height(x: number, z: number) {
		const { half, heightStep } = this.head;
		const last = this.across - 1.001;
		const u = clamp((x + half) / heightStep, 0, last);
		const v = clamp((z + half) / heightStep, 0, last);
		const i = Math.floor(u);
		const j = Math.floor(v);
		const a = u - i;
		const b = v - j;
		const at = j * this.across + i;
		const { heights, across } = this;
		return ((heights[at] * (1 - a) + heights[at + 1] * a) * (1 - b) + (heights[at + across] * (1 - a) + heights[at + across + 1] * a) * b) / 64;
	}

	normal(x: number, z: number, out = new Vector3()) {
		return out.set(this.height(x - 2, z) - this.height(x + 2, z), 4, this.height(x, z - 2) - this.height(x, z + 2)).normalize();
	}

	/** The place on the ground above or below a point. */
	onGround({ x, z }: { x: number; z: number }) {
		return new Vector3(x, this.height(x, z), z);
	}

	/** The cell of a place, or -1 outside the play area. */
	cell(x: number, z: number) {
		const { play, navCell, navSize } = this.head;
		const i = Math.floor((x + play) / navCell);
		const j = Math.floor((z + play) / navCell);
		return i < 0 || j < 0 || i >= navSize || j >= navSize ? -1 : j * navSize + i;
	}

	cellCentre(cell: number) {
		const { play, navCell, navSize } = this.head;
		return this.onGround({ x: ((cell % navSize) + 0.5) * navCell - play, z: (Math.floor(cell / navSize) + 0.5) * navCell - play });
	}

	/** What it costs to drive over a place; 0 is blocked. */
	cost(x: number, z: number) {
		return this.nav[this.cell(x, z)] ?? 0;
	}

	/** The building that stands here, or 0. */
	building(x: number, z: number) {
		return this.ids[this.cell(x, z)] ?? 0;
	}

	/** The first standing building on the way between two places, or 0. */
	buildingBetween(from: Vector3, to: Vector3, collapsed: Set<number>) {
		const steps = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / (this.head.navCell * 0.8));
		for (let i = 1; i < steps; i++) {
			const t = i / steps;
			const id = this.building(from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t);
			if (!id || collapsed.has(id)) continue;
			const { ground, top } = this.buildings[id];
			if (from.y + (to.y - from.y) * t < ground + top) return id;
		}
		return 0;
	}

	hillBetween(from: Vector3, to: Vector3) {
		const steps = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / this.head.heightStep);
		for (let i = 1; i < steps; i++) {
			const t = i / steps;
			if (this.height(from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t) > from.y + (to.y - from.y) * t) return true;
		}
		return false;
	}

	/** Keeps a small copy of the light picture, to know where street lamps shine. */
	keepLamps(image: CanvasImageSource) {
		const canvas = new OffscreenCanvas(LAMPS, LAMPS);
		const brush = canvas.getContext('2d', { willReadFrequently: true })!;
		brush.drawImage(image, 0, 0, LAMPS, LAMPS);
		const { data } = brush.getImageData(0, 0, LAMPS, LAMPS);
		this.lamps = new Uint8Array(LAMPS * LAMPS).map((_, i) => data[i * 4]);
	}

	/** Street light on a place, from 0 to 1. */
	lampAt({ x, z }: { x: number; z: number }) {
		const { play } = this.head;
		if (!this.lamps || Math.abs(x) >= play || Math.abs(z) >= play) return 0;
		const cell = (at: number) => Math.floor((at / play + 1) * 0.5 * LAMPS);
		return this.lamps[cell(z) * LAMPS + cell(x)] / 255;
	}

	/** Where a line of sight meets the ground, or null. */
	meet(from: Vector3, way: Vector3, reach = 4000) {
		let gone = 0;
		const p = new Vector3();
		while (gone < reach) {
			p.copy(way).multiplyScalar(gone).add(from);
			const gap = p.y - this.height(p.x, p.z);
			if (gap < 0) {
				let low = Math.max(gone - 60, 0);
				let high = gone;
				for (let i = 0; i < 14; i++) {
					const middle = (low + high) / 2;
					p.copy(way).multiplyScalar(middle).add(from);
					if (p.y < this.height(p.x, p.z)) high = middle;
					else low = middle;
				}
				return p;
			}
			gone += clamp(gap * 0.6, 0.5, 60);
		}
		return null;
	}

	/** Collapse and damage of a building, both from 0 to 1. */
	hurt(id: number, collapse: number, damage: number) {
		this.texels[id * 4] = collapse;
		this.texels[id * 4 + 1] = damage;
		this.state.needsUpdate = true;
		this.stale = true;
	}

	/** How much of a building stands: 1 is all of it. */
	raise(id: number, share: number) {
		this.texels[id * 4 + 3] = share;
		this.state.needsUpdate = true;
		this.stale = true;
	}
}
