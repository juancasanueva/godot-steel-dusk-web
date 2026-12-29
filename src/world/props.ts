// Trees, parked cars and street lamps. Every frame the ones in view are sorted into bands: the further away, the fewer corners.
import { DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, type PerspectiveCamera, type ShaderMaterial, Sphere, Vector3 } from 'three';
import { NEAR_SHADOW, shape, type CityHead } from './city';
import type { Pack } from './pack';

export interface PropHead {
	step: number;
	nodes: { name: string }[];
}

interface Band {
	mesh: Mesh;
	place: InstancedBufferAttribute;
	size: InstancedBufferAttribute;
	tint: InstancedBufferAttribute;
	reach: number;
	count: number;
}

export interface Kind {
	name: string;
	count: number;
	/** x, y, z, turn. */
	place: Float32Array<ArrayBuffer>;
	/** Width, height, fall (0 to 1), way it falls. */
	size: Float32Array<ArrayBuffer>;
	tint: Uint8Array<ArrayBuffer>;
	bands: Band[];
}

/** Metres up to which each version of a model is shown, from the game's `prop_field.gd`. */
const BANDS: Record<string, number[]> = { tree: [190, 520, 4200], bush: [170, 420], car: [230, 620], lamp: [430], mast: [1100], bale: [520] };
/** Metres around the middle of each kind that a vehicle runs into. */
const REACH: Record<string, number> = { tree_round: 0.6, tree_oval: 0.6, tree_cone: 0.6, bush: 0.9, lamp: 0.4, mast: 0.5, bale: 1, car_hatch: 1.6, car_sedan: 1.7, car_van: 1.9 };
/** Metres across one bucket of the index that finds props near a vehicle. */
const GRID = 12;
/** Room around the picture for shadows that fall into it. */
const MARGIN = 18;

export class Props {
	readonly group = new Group();
	readonly kinds: Kind[] = [];
	/** Share of the distances above, for slow machines. */
	detail = 1;
	/** Set when a tree has fallen. */
	stale = true;
	private readonly eye = new Vector3(Infinity, 0, 0);
	private readonly way = new Vector3();
	private lens = 0;
	/** What still stands, by the bucket it stands in. */
	private readonly buckets = new Map<string, { kind: Kind; index: number }[]>();
	private falling: { kind: Kind; at: number; time: number; size: number[]; tint: number[] }[] = [];

	constructor(city: Pack<CityHead>, models: Pack<PropHead>, materials: { soft: ShaderMaterial; hard: ShaderMaterial; softShadow: ShaderMaterial; hardShadow: ShaderMaterial }) {
		const { step, nodes } = models.head;
		for (const [name, count] of Object.entries(city.head.props)) {
			const rows = city.read<Int16Array<ArrayBuffer>>(`p/${name}`);
			const place = new Float32Array(count * 4);
			const size = new Float32Array(count * 4);
			for (let i = 0; i < count; i++) {
				const row = i * 6;
				place.set([rows[row] / 16, rows[row + 1] / city.head.step, rows[row + 2] / 16, rows[row + 3] / 10000], i * 4);
				// Models are stored in whole numbers, so their step goes into the size.
				size.set([rows[row + 4] / 4096 / step, rows[row + 5] / 4096 / step, 0, 0], i * 4);
			}
			const tint = city.read<Uint8Array<ArrayBuffer>>(`t/${name}`);
			const family = name.split('_')[0];
			const soft = family === 'tree' || family === 'bush';
			const bands = BANDS[family].map((reach, index): Band => {
				const wanted = index ? `${name}_${index}` : name;
				const node = nodes.findIndex((other) => other.name === wanted);
				const plain = shape(models, node, 'col');
				const geometry = new InstancedBufferGeometry();
				geometry.index = plain.index;
				geometry.attributes = plain.attributes as typeof geometry.attributes;
				const attribute = (array: Float32Array<ArrayBuffer> | Uint8Array<ArrayBuffer>, normalized = false) => {
					const made = new InstancedBufferAttribute(array, 4, normalized);
					made.setUsage(DynamicDrawUsage);
					return made;
				};
				const band = { place: attribute(new Float32Array(count * 4)), size: attribute(new Float32Array(count * 4)), tint: attribute(new Uint8Array(count * 4), true) };
				geometry.setAttribute('place', band.place);
				geometry.setAttribute('size', band.size);
				geometry.setAttribute('tintIn', band.tint);
				geometry.instanceCount = 0;
				geometry.boundingSphere = new Sphere();
				const mesh = new Mesh(geometry, soft ? materials.soft : materials.hard);
				mesh.frustumCulled = false;
				mesh.matrixAutoUpdate = false;
				mesh.userData.shadow = soft ? materials.softShadow : materials.hardShadow;
				mesh.layers.enable(NEAR_SHADOW);
				this.group.add(mesh);
				return { mesh, reach, count: 0, ...band };
			});
			const kind = { name, count, place, size, tint, bands };
			this.kinds.push(kind);
			for (let index = 0; index < count; index++) {
				const key = `${Math.floor(place[index * 4] / GRID)},${Math.floor(place[index * 4 + 2] / GRID)}`;
				const bucket = this.buckets.get(key);
				if (bucket) bucket.push({ kind, index });
				else this.buckets.set(key, [{ kind, index }]);
			}
		}
	}

	/** Knocks over whatever stands within `radius`. Returns what was hit and where. */
	crush(at: Vector3, radius: number, heading: Vector3) {
		const hits: { kind: string; at: Vector3 }[] = [];
		const cell = (value: number) => Math.floor(value / GRID);
		for (let kz = cell(at.z - radius - 2); kz <= cell(at.z + radius + 2); kz++) {
			for (let kx = cell(at.x - radius - 2); kx <= cell(at.x + radius + 2); kx++) {
				const bucket = this.buckets.get(`${kx},${kz}`);
				if (!bucket) continue;
				for (let n = bucket.length - 1; n >= 0; n--) {
					const { kind, index } = bucket[n];
					const x = kind.place[index * 4];
					const z = kind.place[index * 4 + 2];
					if (Math.hypot(x - at.x, z - at.z) > radius + REACH[kind.name]) continue;
					bucket.splice(n, 1);
					const push = new Vector3(x - at.x, 0, z - at.z).normalize().multiplyScalar(0.4).add(heading);
					this.topple(kind, index * 4, push);
					hits.push({ kind: kind.name, at: new Vector3(x, at.y, z) });
				}
			}
		}
		return hits;
	}

	private topple(kind: Kind, at: number, push: Vector3) {
		// The axis it turns around lies on the ground, across the push.
		kind.size[at + 3] = push.length() > 0.05 ? Math.atan2(-push.x, push.z) : 0;
		this.falling.push({ kind, at, time: 0, size: [kind.size[at], kind.size[at + 1]], tint: [...kind.tint.subarray(at, at + 4)] });
	}

	tick(delta: number) {
		if (!this.falling.length) return;
		this.stale = true;
		this.falling = this.falling.filter((fall) => {
			const { kind, at, size, tint } = fall;
			const tree = kind.name.startsWith('tree');
			const lamp = kind.name === 'lamp' || kind.name === 'mast';
			fall.time = Math.min(fall.time + delta * (tree || lamp ? 1.5 : 5), 1);
			if (tree || lamp) kind.size[at + 2] = fall.time;
			else {
				kind.size[at] = size[0] * (1 + 0.1 * fall.time);
				kind.size[at + 1] = size[1] * (1 - 0.66 * fall.time);
			}
			if (lamp) kind.tint[at + 3] = tint[3] * (1 - fall.time);
			else for (let part = 0; part < 3; part++) kind.tint[at + part] = tint[part] * (1 - (tree ? 0.3 : 0.45) * fall.time);
			return fall.time < 1;
		});
	}

	/** Puts what this camera sees into the bands. Does nothing while the camera hardly moves. */
	sort(camera: PerspectiveCamera) {
		const e = camera.matrixWorld.elements;
		const x = e[12];
		const y = e[13];
		const z = e[14];
		const { eye, way } = this;
		const lens = camera.projectionMatrix.elements[0] + camera.projectionMatrix.elements[8] * 3;
		if (!this.stale && Math.hypot(eye.x - x, eye.y - y, eye.z - z) < 2.5 && way.x * -e[8] + way.y * -e[9] + way.z * -e[10] > 0.9997 && Math.abs(lens - this.lens) < 0.01) return;
		this.stale = false;
		this.lens = lens;
		eye.set(x, y, z);
		way.set(-e[8], -e[9], -e[10]);

		// The four sides of the picture, as planes through the eye.
		const m = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse).elements;
		const sides = [0, 1].flatMap((row) =>
			[1, -1].map((sign) => {
				const a = m[3] + sign * m[row];
				const b = m[7] + sign * m[row + 4];
				const c = m[11] + sign * m[row + 8];
				const d = m[15] + sign * m[row + 12];
				const long = Math.hypot(a, b, c);
				return [a / long, b / long, c / long, d / long];
			}),
		);

		for (const kind of this.kinds) {
			const { bands, place, size, tint } = kind;
			for (const band of bands) band.count = 0;
			for (let i = 0; i < kind.count; i++) {
				const at = i * 4;
				const px = place[at];
				const py = place[at + 1] + 4;
				const pz = place[at + 2];
				let seen = true;
				for (const [a, b, c, d] of sides) if (a * px + b * py + c * pz + d < -MARGIN) seen = false;
				if (!seen) continue;
				const gap = Math.hypot(px - x, py - y, pz - z);
				const band = bands.find(({ reach }) => gap < reach * this.detail);
				if (!band) continue;
				const to = band.count++ * 4;
				for (let part = 0; part < 4; part++) {
					band.place.array[to + part] = place[at + part];
					band.size.array[to + part] = size[at + part];
					band.tint.array[to + part] = tint[at + part];
				}
			}
			for (const band of bands) {
				(band.mesh.geometry as InstancedBufferGeometry).instanceCount = band.count;
				band.mesh.visible = band.count > 0;
				if (!band.count) continue;
				for (const attribute of [band.place, band.size, band.tint]) {
					attribute.clearUpdateRanges();
					attribute.addUpdateRange(0, band.count * 4);
					attribute.needsUpdate = true;
				}
			}
		}
	}
}
