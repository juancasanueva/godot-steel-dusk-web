// Moves a helicopter: straight over low roofs, around towers, leaning into its turns. A port of the game's `flight.gd`.
import { Vector2, Vector3 } from 'three';
import type { City } from './city';
import { clamp } from './light';
import { approach, wrap } from './rules';

/** Metres above the ground. */
const CRUISE = 27;
/** Metres kept above roofs. */
const CLEARANCE = 9;
/** Buildings above this are flown around. */
const TALL = 62;
const CLIMB = 24;
const PUSH = 15;
const ARRIVED = 3;
/** Metres kept from the edge of the map. */
const EDGE = 6;
const FEELERS = [6, 16, 28, 42, 58, 74];
const BENDS = [0, 0.3, 0.6, 0.9, 1.25, 1.6, 2];
const UP = new Vector3(0, 1, 0);

export class Flight {
	readonly position: Vector3;
	readonly velocity = new Vector3();
	heading: number;
	/** Roll and pitch in radians. */
	readonly lean = new Vector2();
	/** Look here instead of along the way. */
	face: Vector3 | null = null;
	/** Hover even when the goal is not reached. */
	hold = false;
	private readonly wanted = new Vector3();
	private side = 1;
	private wander = Math.random() * Math.PI * 2;

	constructor(private readonly city: City, at: Vector3, facing: number) {
		this.position = new Vector3(at.x, city.height(at.x, at.z), at.z);
		this.goal = this.position;
		this.heading = facing;
	}

	/** Always inside the area that can be reached. */
	get goal() {
		return this.wanted;
	}

	set goal(to: Vector3) {
		const limit = this.city.head.play - EDGE;
		this.wanted.set(clamp(to.x, -limit, limit), to.y, clamp(to.z, -limit, limit));
	}

	travelling() {
		return Math.hypot(this.goal.x - this.position.x, this.goal.z - this.position.z) > ARRIVED;
	}

	tick(delta: number, topSpeed: number, collapsed: Set<number>) {
		const { city, position, velocity, goal } = this;
		const to = new Vector3(goal.x - position.x, 0, goal.z - position.z);
		const distance = to.length();
		const wish = new Vector3();
		if (distance > ARRIVED * 0.6 && !this.hold) wish.copy(this.clearWay(to.divideScalar(distance), distance, collapsed)).multiplyScalar(Math.min(topSpeed, 1.5 + distance * 0.75));
		else if (this.hold) {
			this.wander += delta * 0.35;
			wish.set(Math.cos(this.wander) * 3.2, 0, Math.sin(this.wander) * 3.2);
		}
		const floor = this.floorAhead(wish, collapsed);
		const lift = clamp((floor - position.y) * 1.6, -CLIMB * 0.5, CLIMB);
		// Slow down when the roof ahead is higher than we are.
		if (position.y < floor - CLEARANCE * 0.5) wish.multiplyScalar(clamp(1 - (floor - position.y - CLEARANCE * 0.5) / 26, 0, 1));
		const before = new Vector3(velocity.x, 0, velocity.z);
		const change = wish.clone().sub(before);
		change.clampLength(0, PUSH * delta * (wish.length() < 1 ? 1.8 : 1));
		const flat = before.clone().add(change);
		const gained = change.divideScalar(Math.max(delta, 0.001));
		velocity.set(flat.x, approach(velocity.y, lift, 40 * delta), flat.z);
		const next = position.clone().addScaledVector(velocity, delta);
		const limit = city.head.play - EDGE;
		next.x = clamp(next.x, -limit, limit);
		next.z = clamp(next.z, -limit, limit);
		if (next.y < this.roof(next.x, next.z, collapsed) + 4 && next.y >= city.height(next.x, next.z) + 4) {
			next.set(position.x, position.y + CLIMB * delta, position.z);
			velocity.set(0, CLIMB, 0);
		}
		position.copy(next);
		this.turn(delta, flat, gained);
	}

	private turn(delta: number, flat: Vector3, gained: Vector3) {
		const x = this.face ? this.face.x - this.position.x : flat.x;
		const z = this.face ? this.face.z - this.position.z : flat.z;
		if (Math.hypot(x, z) > 1.5) {
			const diff = wrap(Math.atan2(-x, -z) - this.heading);
			this.heading = wrap(this.heading + clamp(diff * 2.6, -1.9, 1.9) * delta);
		}
		const ahead = new Vector3(-Math.sin(this.heading), 0, -Math.cos(this.heading));
		const right = ahead.clone().cross(UP);
		const roll = clamp(-gained.dot(right) * 0.022, -0.45, 0.45);
		const pitch = clamp(-gained.dot(ahead) * 0.018 - flat.dot(ahead) * 0.006, -0.4, 0.4);
		const share = 1 - Math.exp(-delta * 3.5);
		this.lean.x += (roll - this.lean.x) * share;
		this.lean.y += (pitch - this.lean.y) * share;
	}

	/** Height of whatever stands here: ground or roof. */
	roof(x: number, z: number, collapsed: Set<number>) {
		const ground = this.city.height(x, z);
		const id = this.city.building(x, z);
		if (!id || collapsed.has(id)) return ground;
		const building = this.city.buildings[id];
		return Math.max(ground, building.ground + building.top);
	}

	private tall(x: number, z: number, collapsed: Set<number>) {
		const id = this.city.building(x, z);
		return id > 0 && !collapsed.has(id) && this.city.buildings[id].top > TALL;
	}

	private floorAhead(way: Vector3, collapsed: Set<number>) {
		const { x, z } = this.position;
		let top = this.city.height(x, z) + CRUISE;
		const ahead = way.clone().normalize();
		const across = ahead.clone().cross(UP).multiplyScalar(5);
		for (const reach of [0, 6, 12, 20, 30, 40]) {
			for (const side of [-1, 0, 1]) {
				const px = x + ahead.x * reach + across.x * side;
				const pz = z + ahead.z * reach + across.z * side;
				if (!this.tall(px, pz, collapsed)) top = Math.max(top, this.roof(px, pz, collapsed) + CLEARANCE);
			}
		}
		return top;
	}

	/** The wanted direction, bent just enough to miss every tower. */
	private clearWay(ahead: Vector3, distance: number, collapsed: Set<number>) {
		for (const bend of BENDS) {
			for (const side of [this.side, -this.side]) {
				const way = ahead.clone().applyAxisAngle(UP, bend * side);
				if (!this.free(way, distance, collapsed)) continue;
				if (bend > 0) this.side = side;
				return way;
			}
		}
		return ahead.clone().applyAxisAngle(UP, Math.PI * 0.8 * this.side);
	}

	private free(way: Vector3, distance: number, collapsed: Set<number>) {
		const across = way.clone().cross(UP).multiplyScalar(9);
		for (const reach of FEELERS) {
			if (reach > distance + 8) break;
			for (const side of [-1, 0, 1]) if (this.tall(this.position.x + way.x * reach + across.x * side, this.position.z + way.z * reach + across.z * side, collapsed)) return false;
		}
		return true;
	}
}
