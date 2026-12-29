// Smoke, fire, sparks, flashes and marks on the ground: a port of the game's `fx.gd`.
import {
	AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry, InstancedInterleavedBuffer, InstancedMesh,
	InterleavedBufferAttribute, Matrix4, Mesh, type ShaderMaterial, Sphere, Vector3, type Vector4,
} from 'three';
import type { Rgb } from './light';
import { mark, particle } from './shaders';
import type { Stage } from './stage';

const UP = new Vector3(0, 1, 0);
const FLASH: Rgb = [1, 0.342, 0.073]; // The game's (1, 0.62, 0.3), as plain light.
const REACH = 42;
const MARKS = 1400;
const RINGS = 10;

const between = (low: number, high: number) => low + Math.random() * (high - low);
/** A random way of about `spread` metres. */
const scatter = (spread: number, out = new Vector3()) => out.set(between(-1, 1), between(-1, 1), between(-1, 1)).multiplyScalar(spread);
const outward = (lift: number, speed: number) => {
	const way = scatter(1).normalize();
	way.y += lift;
	return way.multiplyScalar(speed);
};

/** A flat square of two metres that lies on the ground. */
function plate() {
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, -1, -1, 0, 1, 1, 0, 1, 1, 0, -1]), 3));
	geometry.setIndex([0, 1, 2, 0, 2, 3]);
	return geometry;
}

const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** A mark that lies on the ground and follows something, like the game's `Fx.make_ring`. */
export class Ring extends Mesh<BufferGeometry, ShaderMaterial> {
	private static readonly flat = plate();

	constructor(stage: Stage, style: 0 | 1 | 2 | 4 | 5, reach: number, colour: Rgb) {
		super(Ring.flat, stage.material(mark, { colour: { value: [...colour.map(linear), 1] }, rival: { value: [1, 1, 1] }, style: { value: style }, progress: { value: 1 } }, { transparent: true, depthWrite: false, side: 2 }));
		this.scale.set(reach, 1, reach);
		this.renderOrder = 7;
	}

	/** How much of it shows, from 0 to 1. */
	set strength(share: number) {
		this.material.uniforms.colour.value[3] = share;
	}

	set progress(share: number) {
		this.material.uniforms.progress.value = share;
	}

	set colour(rgb: Rgb) {
		this.material.uniforms.colour.value.splice(0, 3, ...rgb.map(linear));
	}

	/** The colour of the part of a capture zone that is not taken yet. */
	set rival(rgb: Rgb) {
		this.material.uniforms.rival.value = rgb.map(linear);
	}

	/** Takes it off the map for good. */
	discard() {
		this.removeFromParent();
		this.material.dispose();
	}
}

/** A pool of particles. The oldest one makes room for the newest. */
class Emitter {
	readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
	private readonly rows: InstancedInterleavedBuffer;
	private next = 0;
	private fresh = 0;
	private until = -1;

	constructor(stage: Stage, kind: 0 | 1 | 2 | 3, private readonly amount: number, private readonly life: number, private readonly gravity: Vector3, private readonly drag: number, sizes: Vector3) {
		const plain = kind === 3 ? new BoxGeometry() : null;
		const geometry = new InstancedBufferGeometry();
		geometry.setAttribute('position', plain?.getAttribute('position') ?? new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
		geometry.setAttribute('normal', plain?.getAttribute('normal') ?? new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
		geometry.setIndex(plain?.index ?? [0, 1, 2, 0, 2, 3]);
		this.rows = new InstancedInterleavedBuffer(new Float32Array(amount * 12), 12);
		this.rows.setUsage(DynamicDrawUsage);
		['born', 'speed', 'tintIn'].forEach((name, i) => geometry.setAttribute(name, new InterleavedBufferAttribute(this.rows, 4, i * 4)));
		geometry.instanceCount = amount;
		geometry.boundingSphere = new Sphere();
		const sparks = kind === 2;
		const material = stage.material(particle, { pull: { value: new Vector3() }, drag: { value: drag }, sizes: { value: sizes }, kind: { value: kind } }, sparks ? { transparent: true, blending: AdditiveBlending, depthWrite: false, side: 2 } : {});
		this.mesh = new Mesh(geometry, material);
		this.mesh.frustumCulled = false;
		this.mesh.visible = false;
		this.mesh.renderOrder = sparks ? 12 : 8;
		this.pull(gravity);
	}

	/** What pulls at the particles, less the braking that holds against it. */
	pull(gravity: Vector3) {
		const power = gravity.length();
		(this.mesh.material.uniforms.pull.value as Vector3).copy(gravity).multiplyScalar(Math.max(1 - this.drag / power, 0));
	}

	blow(x: number, z: number) {
		this.pull(new Vector3(this.gravity.x + x, this.gravity.y, this.gravity.z + z));
	}

	emit(now: number, at: Vector3, size: number, speed: Vector3, [r, g, b]: Rgb = [1, 1, 1]) {
		const life = this.life * between(0.55, 1);
		this.rows.array.set([at.x, at.y, at.z, now, speed.x, speed.y, speed.z, life, r, g, b, size], this.next * 12);
		this.next = (this.next + 1) % this.amount;
		this.fresh = Math.min(this.fresh + 1, this.amount);
		this.until = Math.max(this.until, now + life);
	}

	/** Sends the particles born since the last picture to the graphics card. */
	flush(now: number) {
		this.mesh.visible = now <= this.until;
		if (!this.fresh) return;
		const { rows, next, fresh, amount } = this;
		rows.clearUpdateRanges();
		const first = next - fresh;
		if (first >= 0) rows.addUpdateRange(first * 12, fresh * 12);
		else {
			rows.addUpdateRange(0, next * 12);
			rows.addUpdateRange((first + amount) * 12, -first * 12);
		}
		rows.needsUpdate = true;
		this.fresh = 0;
	}

	clear() {
		this.rows.array.fill(0);
		this.fresh = this.amount;
		this.next = 0;
		this.until = -1;
	}
}

interface Wave {
	mesh: Mesh<BufferGeometry, ShaderMaterial>;
	age: number;
	reach: number;
}

export class Fx {
	readonly group = new Group();
	/** Told about every blast, so that the camera can shake. */
	shake?: (at: Vector3, power: number) => void;
	private readonly puffs: Emitter;
	private readonly dirt: Emitter;
	private readonly fires: Emitter;
	private readonly streaks: Emitter;
	private readonly chunks: Emitter;
	private readonly lights: { energy: number; left: number; time: number }[];
	private readonly rings: Wave[] = [];
	private readonly marks: InstancedMesh<BufferGeometry, ShaderMaterial>;
	private readonly inks: InstancedBufferAttribute;
	private mark = 0;
	private inked = 0;

	constructor(private readonly stage: Stage) {
		this.puffs = new Emitter(stage, 0, 900, 4.2, new Vector3(1.2, 1.1, 0), 0.7, new Vector3(0.45, 1, 1.25));
		this.dirt = new Emitter(stage, 0, 700, 1.5, new Vector3(0.6, 0.5, 0), 1.6, new Vector3(0.5, 1, 1.15));
		this.fires = new Emitter(stage, 1, 500, 0.95, new Vector3(0, 3, 0), 2.6, new Vector3(0.55, 1, 1.1));
		this.streaks = new Emitter(stage, 2, 600, 0.75, new Vector3(0, -22, 0), 0.4, new Vector3(1, 0.8, 0.2));
		this.chunks = new Emitter(stage, 3, 400, 1.7, new Vector3(0, -20, 0), 0.1, new Vector3(1, 1, 0));
		this.group.add(...this.emitters.map(({ mesh }) => mesh));
		this.lights = (stage.shared.flashAt.value as Vector4[]).map((at) => {
			at.w = 1 / REACH;
			return { energy: 0, left: 0, time: 1 };
		});
		const flat = plate();
		for (let i = 0; i < RINGS; i++) {
			const mesh = new Mesh(flat, stage.material(mark, { colour: { value: [1, 0.708, 0.393, 1] }, style: { value: 3 }, progress: { value: 0 } }, { transparent: true, depthWrite: false, side: 2 }));
			mesh.visible = false;
			mesh.renderOrder = 11;
			this.rings.push({ mesh, age: 1, reach: 1 });
			this.group.add(mesh);
		}
		const ground = stage.material(mark, { style: { value: 6 }, progress: { value: 0 } }, { transparent: true, depthWrite: false, defines: { MANY: 1 } });
		const square = plate();
		this.inks = new InstancedBufferAttribute(new Float32Array(MARKS * 4), 4);
		square.setAttribute('tintIn', this.inks);
		this.marks = new InstancedMesh(square, ground, MARKS);
		this.marks.count = 0;
		this.marks.frustumCulled = false;
		this.marks.renderOrder = 6;
		for (const attribute of [this.inks, this.marks.instanceMatrix]) attribute.setUsage(DynamicDrawUsage);
		this.group.add(this.marks);
	}

	private get emitters() {
		return [this.puffs, this.dirt, this.fires, this.streaks, this.chunks];
	}

	smoke(at: Vector3, size: number, colour: Rgb = [0.3, 0.26, 0.34], rise = 3) {
		this.puffs.emit(this.stage.time, scatter(size * 0.3).add(at), size * between(0.8, 1.2), new Vector3(between(-0.6, 1.2), rise, between(-0.6, 0.6)), colour);
	}

	dust(at: Vector3, size: number, speed: Vector3, colour: Rgb) {
		this.dirt.emit(this.stage.time, scatter(size * 0.4).add(at), size * between(0.7, 1.3), scatter(0.8).add(speed), colour);
	}

	flame(at: Vector3, size: number) {
		const speed = scatter(0.8);
		speed.y += 2.4;
		this.fires.emit(this.stage.time, scatter(size * 0.35).add(at), size * between(0.7, 1.2), speed);
	}

	muzzle(at: Vector3, way: Vector3, power: number) {
		const now = this.stage.time;
		for (let i = 0; i < Math.floor(5 + power * 4); i++) this.fires.emit(now, at.clone().addScaledVector(way, i * 0.35 * power), power * between(0.55, 1.1), scatter(2.4 * power).addScaledVector(way, between(6, 26) * power));
		for (let i = 0; i < Math.floor(3 + power * 4); i++) this.puffs.emit(now, at.clone().addScaledVector(way, power), power * between(0.7, 1.3), scatter(1.6).addScaledVector(way, between(3, 11)), [0.62, 0.55, 0.64]);
		if (power <= 0.7) return;
		this.flash(at, 2.2 * power, 0.1);
		const ground = new Vector3(at.x, this.stage.city.height(at.x, at.z), at.z);
		for (let i = 0; i < 8; i++) {
			const a = (i / 8) * Math.PI * 2;
			this.dust(new Vector3(Math.cos(a) * 2, 0.4, Math.sin(a) * 2).add(ground), 0.9 * power, new Vector3(Math.cos(a) * 9, 1.35, Math.sin(a) * 9), [0.6, 0.5, 0.5]);
		}
	}

	sparks(at: Vector3, count: number, speed: number, colour: Rgb = [1, 0.72, 0.36]) {
		for (let i = 0; i < Math.floor(count); i++) this.streaks.emit(this.stage.time, at, between(0.25, 0.5), outward(0.55, speed * between(0.4, 1)), colour);
	}

	/** Tall light of a fire that is seen from far away. */
	blaze(at: Vector3, size: number) {
		for (let i = 0; i < 3; i++) {
			const from = scatter(size * 0.3).add(at);
			from.y = at.y + size * between(0.1, 0.5);
			this.streaks.emit(this.stage.time, from, size * between(0.6, 1.1), new Vector3(between(-1, 1), between(8, 14), between(-1, 1)), [1, between(0.3, 0.5), 0.1]);
		}
	}

	debris(at: Vector3, count: number, speed: number, colour: Rgb, size = 0.4) {
		for (let i = 0; i < Math.floor(count); i++) {
			const by = between(0.8, 1.1);
			this.chunks.emit(this.stage.time, scatter(0.8).add(at), size * between(0.5, 1.5), outward(0.9, speed * between(0.4, 1)), [colour[0] * by, colour[1] * by, colour[2] * by]);
		}
	}

	explosion(at: Vector3, power: number, dirt = true) {
		const now = this.stage.time;
		const above = new Vector3(at.x, at.y + power, at.z);
		for (let i = 0; i < Math.floor(10 * power) + 6; i++) this.fires.emit(now, scatter(0.8 * power).add(at), power * between(1, 2.1), outward(0.5, 8 * power * between(0.3, 1)));
		for (let i = 0; i < Math.floor(7 * power) + 3; i++) this.smoke(above, power * 1.7, [0.27, 0.23, 0.31], between(2, 6));
		this.sparks(at, 10 * power, 17 * Math.sqrt(power));
		if (dirt) {
			this.debris(at, 8 * power, 13 * Math.sqrt(power), [0.34, 0.27, 0.27]);
			for (let i = 0; i < 12; i++) {
				const a = (i / 12) * Math.PI * 2;
				const way = new Vector3(Math.cos(a), 0, Math.sin(a));
				this.dust(at.clone().addScaledVector(way, power).addScaledVector(UP, 0.2 * power), 1.3 * power, way.multiplyScalar(13 * power).setY(1.56 * power), [0.56, 0.47, 0.48]);
			}
			this.scorch(at, 3.4 * power);
			this.shockwave(at, 11 * power);
		}
		this.flash(new Vector3(at.x, at.y + 2, at.z), 4 * power, 0.3);
		this.shake?.(at, power);
	}

	/** Smoke and dust drift with the wind. `gale` runs from 0 to 1. */
	blow(gale: number) {
		this.puffs.blow(gale * 4, gale * 1.5);
		this.dirt.blow(gale * 6, gale * 2.3);
	}

	/** Burning decoys falling away from an aircraft. */
	flares(at: Vector3) {
		for (let i = 0; i < 14; i++) {
			const a = (i / 14) * Math.PI * 2;
			this.streaks.emit(this.stage.time, at, 0.75, new Vector3(Math.cos(a) * 16, between(-6, 5), Math.sin(a) * 16), [1, 0.9, 0.62]);
		}
		for (let i = 0; i < 5; i++) this.smoke(scatter(4).add(at), 0.8, [0.82, 0.78, 0.84], -1);
	}

	/** The dust of a building that comes down. */
	collapse(at: Vector3, radius: number, height: number) {
		const now = this.stage.time;
		const count = Math.min(Math.max(Math.floor(radius * 3), 16), 70);
		for (let i = 0; i < count; i++) {
			const a = Math.random() * Math.PI * 2;
			const far = radius * Math.sqrt(Math.random()) * 1.1;
			const from = new Vector3(Math.cos(a) * far, Math.random() * height * 0.5, Math.sin(a) * far).add(at);
			this.dirt.emit(now, from, between(2.4, 5), new Vector3(Math.cos(a) * 8, between(0, 3), Math.sin(a) * 8), [0.66, 0.56, 0.58]);
			if (i % 2 === 0) this.puffs.emit(now, from, between(2.5, 4.5), new Vector3(Math.cos(a) * 3, between(2, 5), Math.sin(a) * 3), [0.58, 0.5, 0.54]);
		}
		this.debris(new Vector3(at.x, at.y + height * 0.6, at.z), 26, 15, [0.52, 0.42, 0.4], 0.9);
		this.shake?.(at, 1 + radius * 0.05);
	}

	/** Lights up the surroundings for a moment, if one of the few lights is free. */
	flash(at: Vector3, energy: number, time: number) {
		const free = this.lights.findIndex(({ left }) => left <= 0);
		if (free < 0) return;
		Object.assign(this.lights[free], { energy, time, left: time });
		const place = (this.stage.shared.flashAt.value as Vector4[])[free];
		place.set(at.x, at.y, at.z, place.w);
	}

	shockwave(at: Vector3, reach: number) {
		const ring = this.rings.find(({ mesh }) => !mesh.visible);
		if (!ring) return;
		Object.assign(ring, { age: 0, reach });
		ring.mesh.visible = true;
		ring.mesh.position.set(at.x, at.y + 0.6, at.z);
		ring.mesh.scale.setScalar(reach * 0.2);
	}

	private draw(at: Vector3, heading: number, width: number, length: number, ink: [number, number, number, number]) {
		const { city } = this.stage;
		const up = city.normal(at.x, at.z);
		const right = new Vector3(-Math.sin(heading), 0, -Math.cos(heading)).cross(up).normalize();
		const back = new Vector3().crossVectors(right, up);
		const place = new Matrix4().makeBasis(right.multiplyScalar(width / 2), up, back.multiplyScalar(length / 2));
		place.setPosition(at.x + up.x * 0.36, city.height(at.x, at.z) + up.y * 0.36, at.z + up.z * 0.36);
		this.marks.setMatrixAt(this.mark, place);
		this.inks.set(ink, this.mark * 4);
		this.mark = (this.mark + 1) % MARKS;
		this.marks.count = Math.max(this.marks.count, this.mark || MARKS);
		this.inked = Math.min(this.inked + 1, MARKS);
	}

	scorch(at: Vector3, radius: number) {
		this.draw(at, Math.random() * Math.PI * 2, radius * 2, radius * 2, [0.05, 0.035, 0.06, 0.78]);
	}

	track(at: Vector3, heading: number, width: number, length: number, strength: number) {
		this.draw(at, heading, width, length, [0.13, 0.09, 0.13, strength]);
	}

	tick(delta: number) {
		const now = this.stage.time;
		const shine = this.stage.shared.flashLight.value as Vector3[];
		this.lights.forEach((light, i) => {
			light.left = Math.max(light.left - delta, 0);
			shine[i].set(...FLASH).multiplyScalar((light.energy * light.left) / light.time);
		});
		for (const ring of this.rings) {
			if (!ring.mesh.visible) continue;
			ring.age += delta / 0.38;
			ring.mesh.visible = ring.age < 1;
			ring.mesh.material.uniforms.progress.value = Math.min(ring.age, 1);
			ring.mesh.scale.setScalar(ring.reach * (0.2 + 0.8 * (1 - (1 - Math.min(ring.age, 1)) ** 4)));
		}
		for (const emitter of this.emitters) emitter.flush(now);
		if (this.inked) {
			for (const attribute of [this.inks, this.marks.instanceMatrix]) {
				const wide = attribute.itemSize;
				const first = this.mark - this.inked;
				attribute.clearUpdateRanges();
				if (first >= 0) attribute.addUpdateRange(first * wide, this.inked * wide);
				attribute.needsUpdate = true;
			}
			this.inked = 0;
		}
	}

	/** Wipes everything away, for a fresh start. */
	clear() {
		for (const emitter of this.emitters) emitter.clear();
		for (const light of this.lights) light.left = 0;
		for (const { mesh } of this.rings) mesh.visible = false;
		this.marks.count = this.mark = this.inked = 0;
	}
}
