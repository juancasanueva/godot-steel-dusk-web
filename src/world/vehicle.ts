// The visible part of a vehicle: model, turret, gun recoil, running tracks, rotors and team paint. A port of `vehicle_view.gd`.
import { BufferAttribute, type BufferGeometry, CylinderGeometry, Group, type IUniform, Mesh, MeshBasicMaterial, Object3D, type ShaderMaterial, Sphere, Vector3 } from 'three';
import { COLOURS, SCALE, UNITS, type Side, type UnitId } from './catalog';
import { FAR_SHADOW, NEAR_SHADOW, shape } from './city';
import { load, type Pack } from './pack';
import { casters, vehicle } from './shaders';
import type { Stage } from './stage';

export type ModelId = UnitId | 'f35' | 'su34' | 'drone';

interface Node {
	name: string;
	parent: number;
	at: [number, number, number];
	/** A quaternion, or null for a part that is not turned. */
	turn: [number, number, number, number] | null;
	mesh: boolean;
}

export interface ModelHead {
	step: number;
	nodes: Node[];
}

interface Part extends Node {
	geometry?: BufferGeometry;
	/** Metres from the middle of the part to its furthest corner. */
	reach: number;
}

export interface Model {
	id: ModelId;
	step: number;
	parts: Part[];
}

const RIGHT = new Vector3(1, 0, 0);
const UP = new Vector3(0, 1, 0);
/** Axis and radians per second. */
const ROTORS: Record<string, [Vector3, number]> = { Rotor: [UP, 19], RotorLower: [UP, -19], RotorTail: [RIGHT, 31] };
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const approach = (from: number, to: number, by: number) => (Math.abs(to - from) <= by ? to : from + Math.sign(to - from) * by);

/** Stand-in for tracks that a vehicle on wheels does not have: values below zero turn the pattern off. */
function still(geometry: BufferGeometry, count: number) {
	geometry.setAttribute('uv', new BufferAttribute(new Float32Array(count * 2).fill(-1), 2));
	geometry.setAttribute('pad', new BufferAttribute(new Float32Array(count * 2), 2));
}

function open(id: ModelId, pack: Pack<ModelHead>): Model {
	const { step, nodes } = pack.head;
	const parts = nodes.map((node, index): Part => {
		if (!node.mesh) return { ...node, reach: 0 };
		const corners = pack.read<Int16Array<ArrayBuffer>>(`${index}/pos`);
		let far = 0;
		for (let i = 0; i < corners.length; i += 3) far = Math.max(far, Math.hypot(corners[i], corners[i + 1], corners[i + 2]));
		const geometry = shape(pack, index, 'col');
		geometry.boundingSphere = new Sphere(new Vector3(), far);
		const count = corners.length / 3;
		if (pack.has(`${index}/uv`)) {
			geometry.setAttribute('uv', new BufferAttribute(Float32Array.from(pack.read<Int16Array<ArrayBuffer>>(`${index}/uv`), (n) => n / 512), 2));
			geometry.setAttribute('pad', new BufferAttribute(Float32Array.from(pack.read<Int16Array<ArrayBuffer>>(`${index}/uv2`), (n) => n / 10000), 2));
		} else still(geometry, count);
		return { ...node, geometry, reach: far / step };
	});
	return { id, step, parts };
}

const models = new Map<string, Promise<Model>>();

/** A model from the game. Each one is fetched once. */
export function model(id: ModelId, folder = '/world/vehicles'): Promise<Model> {
	let known = models.get(id);
	if (!known) {
		known = load<ModelHead>(`${folder}/${id}.bin`).then((pack) => open(id, pack));
		known.catch(() => models.delete(id));
		models.set(id, known);
	}
	return known;
}

const blur = new MeshBasicMaterial({ color: 0x9e8fb8, transparent: true, opacity: 0.13, depthWrite: false });

export class Vehicle {
	/** Moves and turns with the vehicle. The model in it is larger than life, like in the game. */
	readonly group = new Group();
	readonly meshes: Mesh<BufferGeometry, ShaderMaterial>[] = [];
	turretYaw = 0;
	gunPitch = 0;
	readonly turret?: Object3D;
	private readonly gun?: Object3D;
	private readonly muzzle?: Object3D;
	private readonly exhaust?: Object3D;
	private readonly rest = new Vector3();
	private readonly rotors: { node: Object3D; axis: Vector3; pace: number }[] = [];
	private readonly tracks: { scroll: IUniform<number> }[] = [];
	private readonly hardpoints: Object3D[] = [];
	private readonly paints: Record<'team' | 'burnt' | 'flash' | 'selected', IUniform>;
	private turn = 0;
	private recoil = 0;

	constructor(private readonly stage: Stage, readonly model: Model, side: Side, scale = SCALE) {
		const { step, parts } = model;
		this.paints = { team: { value: new Vector3(...COLOURS[side].map(linear)) }, burnt: { value: 0 }, flash: { value: 0 }, selected: { value: 0 } };
		const fixed = { value: 0 };
		const unit = { value: step };
		const body = stage.material(vehicle, { ...this.paints, scroll: fixed, unit });
		const shadow = Vehicle.shadow(stage);
		const nodes = parts.map((part) => {
			const node = new Object3D();
			node.name = part.name;
			node.position.set(...part.at);
			if (part.turn) node.quaternion.set(...part.turn);
			if (part.geometry) {
				let paint = body;
				if (part.name.startsWith('Track')) {
					const scroll = { value: 0 };
					this.tracks.push({ scroll });
					paint = stage.material(vehicle, { ...this.paints, scroll, unit });
				}
				const mesh = new Mesh(part.geometry, paint);
				mesh.scale.setScalar(1 / step);
				mesh.userData.shadow = shadow;
				mesh.layers.enable(NEAR_SHADOW);
				node.add(mesh);
				this.meshes.push(mesh);
			}
			return node;
		});
		parts.forEach(({ parent }, i) => (parent < 0 ? this.group : nodes[parent]).add(nodes[i]));
		parts.forEach(({ parent }, i) => parent < 0 && nodes[i].scale.setScalar(scale));
		const find = (name: string) => nodes.find((node) => node.name === name);
		[this.turret, this.gun, this.muzzle, this.exhaust] = ['Turret', 'Gun', 'Muzzle', 'Exhaust'].map(find);
		if (this.gun) this.rest.copy(this.gun.position);
		for (const [name, [axis, pace]] of Object.entries(ROTORS)) {
			const node = find(name);
			if (!node) continue;
			this.rotors.push({ node, axis, pace });
			if (axis !== UP) continue;
			const reach = parts.find((part) => part.name === name)?.reach || 6;
			const disc = new Mesh(new CylinderGeometry(reach, reach, 0.02, 28), blur);
			disc.renderOrder = 9;
			node.add(disc);
		}
		for (const name of ['HardpointL', 'HardpointR']) {
			const node = find(name);
			if (node) this.hardpoints.push(node);
		}
		stage.add(this.group);
	}

	private static readonly shadows = new WeakMap<Stage, ShaderMaterial>();

	private static shadow(stage: Stage) {
		let known = Vehicle.shadows.get(stage);
		if (!known) Vehicle.shadows.set(stage, (known = stage.shadowMaterial(casters.city)));
		return known;
	}

	set burnt(share: number) {
		this.paints.burnt.value = share;
	}

	get selected() {
		return this.paints.selected.value === 1;
	}

	set selected(on: boolean) {
		this.paints.selected.value = on ? 1 : 0;
	}

	/** Lights the whole vehicle up for a moment. */
	hit() {
		this.paints.flash.value = 1;
	}

	kick(amount: number) {
		this.recoil = amount;
	}

	private world(node: Object3D | undefined, high: number) {
		if (!node) return this.group.getWorldPosition(new Vector3()).addScaledVector(UP, high);
		node.updateWorldMatrix(true, false);
		return new Vector3().setFromMatrixPosition(node.matrixWorld);
	}

	muzzlePlace() {
		return this.world(this.muzzle, 3);
	}

	exhaustPlace() {
		return this.world(this.exhaust, 2);
	}

	/** Missiles leave from the stub wings in turn; vehicles without them use the muzzle. */
	launchPlace() {
		if (!this.hardpoints.length) return this.muzzlePlace();
		this.turn = (this.turn + 1) % this.hardpoints.length;
		return this.world(this.hardpoints[this.turn], 3);
	}

	/** Moves everything that moves by itself. Speeds of the tracks are in metres of the model per second. */
	animate(delta: number, left = 0, right = 0) {
		for (const { node, axis, pace } of this.rotors) node.rotateOnAxis(axis, pace * delta);
		if (this.turret) this.turret.rotation.y = this.turretYaw;
		if (this.gun) {
			this.gun.rotation.x = this.gunPitch;
			this.recoil = approach(this.recoil, 0, delta * Math.max(this.recoil * 3.2, 0.25));
			this.gun.position.set(0, 0, this.recoil).applyAxisAngle(RIGHT, this.gunPitch).add(this.rest);
		}
		this.tracks.forEach(({ scroll }, i) => {
			scroll.value = (((scroll.value + (i ? right : left) * delta) % 42) + 42) % 42;
		});
		const { flash } = this.paints;
		if (flash.value > 0) flash.value = Math.max(flash.value - delta * 6, 0);
	}

	/** Takes the vehicle out of the world. Its shape stays, for the next one of its type. */
	remove() {
		const gone = new Set<Mesh>(this.meshes);
		const { casters: list } = this.stage;
		for (let i = list.length - 1; i >= 0; i--) if (gone.has(list[i])) list.splice(i, 1);
		for (const mesh of this.meshes) mesh.material.dispose();
		this.group.removeFromParent();
		this.turret?.removeFromParent();
	}
}

/** Vehicles are too small for the far shadow map; only wrecks and buildings change it. */
export const VEHICLE_LAYERS = [NEAR_SHADOW, FAR_SHADOW] as const;

export const isUnit = (id: string): id is UnitId => id in UNITS;
