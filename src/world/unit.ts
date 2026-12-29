// One vehicle: orders, driving, aiming and damage. A port of the game's `unit.gd`, number for number.
import { Group, Matrix4, Quaternion, Vector3 } from 'three';
import type { Battle } from './battle';
import { COLOURS, SCALE, UNITS, opponent, type Side, type UnitDef, type UnitId, type Weapon } from './catalog';
import { Flight } from './flight';
import { Ring } from './fx';
import { clamp } from './light';
import { TOP_RANK, approach, between, canTarget, lobbed, rankFor, wrap } from './rules';
import type { Flyer } from './supports';
import { Vehicle, type Model } from './vehicle';

export type Order = 'hold' | 'move' | 'attack-move' | 'attack';

interface Task {
	order: Order;
	goal: Vector3;
	focus: Unit | null;
}

const SCAN_TIME = 0.3;
const RANK_BONUS = 0.09;
const REPAIR_DELAY = 7;
const REPAIR_RATE = 0.035;
const DEGREE = Math.PI / 180;
const UP = new Vector3(0, 1, 0);
const AHEAD = new Vector3(0, 0, -1);
const RIGHT = new Vector3(1, 0, 0);
/** How far a shot throws the gun back. */
const KICK: Partial<Record<Weapon['kind'], number>> = { cannon: 0.62, howitzer: 0.85, autocannon: 0.12 };

const matrix = new Matrix4();
const spin = new Matrix4();
const turned = new Quaternion();

export class Unit {
	readonly group = new Group();
	readonly view: Vehicle;
	readonly def: UnitDef;
	readonly side: Side;
	readonly radius: number;
	readonly airborne: boolean;
	/** Only for helicopters. */
	readonly flight: Flight | null = null;
	readonly position: Vector3;
	health: number;
	alive = true;
	heading: number;
	speed = 0;
	order: Order = 'hold';
	/** Jet or drone that a SAM is tracking. */
	bogey: Flyer | null = null;
	/** Target that was ordered. */
	focus: Unit | null = null;
	/** Target being engaged now. */
	target: Unit | null = null;
	/** Whoever landed the last hit. */
	killer: Unit | null = null;
	goal: Vector3;
	queue: Task[] = [];
	/** Whether the player's side sees this unit. */
	spotted = true;
	/** The visitor gives this one its orders, not the commander of its side. */
	led = false;
	readonly seenUntil: Record<Side, number> = { nato: 0, russia: 0 };
	dealt = 0;
	rank = 0;

	private path: Vector3[] = [];
	private leg = 0;
	private waiting = false;
	private request = 0;
	private readonly reload: number[];
	private scan = Math.random() * SCAN_TIME;
	private hurtAt = -100;
	private stuck = 0;
	private readonly up = new Vector3(0, 1, 0);
	private rock = 0;
	private rockSpeed = 0;
	private crushTime = 0;
	private readonly trackFrom: Vector3;
	private readonly ring: Ring;
	/** Headlights on the ground. */
	private readonly beam: Ring | null = null;
	private layDust = 0;
	private lights = 0;

	constructor(
		private readonly battle: Battle,
		readonly id: UnitId,
		model: Model,
		at: Vector3,
		facing: number,
	) {
		const def: UnitDef = UNITS[id];
		this.def = def;
		this.side = def.faction;
		this.health = def.health;
		this.radius = def.width * 0.62 * SCALE;
		this.heading = facing;
		this.position = battle.onGround(at);
		this.goal = this.position.clone();
		this.trackFrom = this.position.clone();
		this.reload = def.weapons.map(() => Math.random() * 0.8);
		this.view = new Vehicle(battle.stage, model, this.side);
		this.group.add(this.view.group);
		this.airborne = def.air ?? false;
		this.ring = new Ring(battle.stage, 0, def.length * 0.72 * SCALE, COLOURS[this.side]);
		this.ring.position.y = 0.28;
		this.ring.visible = false;
		if (this.airborne) {
			this.flight = new Flight(battle.city, at, facing);
			// It stays on the ground, whatever the helicopter does.
			battle.group.add(this.ring);
			this.group.rotation.y = facing;
		} else {
			this.group.add(this.ring);
			this.beam = new Ring(battle.stage, 5, 11, [1, 0.86, 0.58]);
			this.beam.scale.z = 13;
			this.beam.position.set(0, 0.5, -def.length * 0.45 * SCALE - 13);
			this.beam.visible = false;
			this.group.add(this.beam);
			this.settle(1);
		}
		this.group.position.copy(this.position);
		this.group.updateMatrixWorld(true);
	}

	get selected() {
		return this.view.selected;
	}

	set selected(on: boolean) {
		this.view.selected = on;
		this.ring.visible = on;
	}

	forward(out = new Vector3()) {
		return out.set(-Math.sin(this.heading), 0, -Math.cos(this.heading));
	}

	aimHeight() {
		return (this.airborne ? 0.8 : 2.2) * SCALE;
	}

	aimPoint() {
		const { x, y, z } = this.position;
		return new Vector3(x, y + this.aimHeight() * 0.75, z);
	}

	isMoving() {
		if (this.flight) return this.order !== 'hold' && this.flight.travelling();
		return this.waiting || this.leg < this.path.length;
	}

	remainingPath() {
		if (this.flight) return this.isMoving() ? [this.battle.onGround(this.flight.goal)] : [];
		return this.path.slice(this.leg);
	}

	// --- Orders ---

	move(to: Vector3, attack = false, append = false) {
		this.enqueue({ order: attack ? 'attack-move' : 'move', goal: to.clone(), focus: null }, append);
	}

	/** Returns false when this vehicle has nothing that can hit such an enemy. */
	attack(enemy: Unit, append = false) {
		if (!this.weaponFor(enemy)) return false;
		this.enqueue({ order: 'attack', goal: enemy.position.clone(), focus: enemy }, append);
		return true;
	}

	stop() {
		this.queue = [];
		this.finish();
	}

	private enqueue(task: Task, append: boolean) {
		if (append && (this.order !== 'hold' || this.queue.length)) {
			this.queue.push(task);
			return;
		}
		this.queue = [];
		this.begin(task);
	}

	private begin({ order, focus, goal }: Task) {
		this.order = order;
		this.focus = focus;
		this.goal = goal;
		if (focus) this.target = focus;
		this.go(goal);
	}

	private finish() {
		this.order = 'hold';
		this.focus = null;
		this.path = [];
		this.leg = 0;
		this.waiting = false;
		this.request++;
		if (this.flight) this.flight.goal = this.flight.position;
		for (let next = this.queue.shift(); next; next = this.queue.shift()) {
			// The enemy may have been destroyed while the order was waiting.
			if (next.order !== 'attack' || next.focus?.alive) {
				this.begin(next);
				return;
			}
		}
	}

	private go(to: Vector3) {
		if (this.flight) {
			this.flight.goal = to;
			return;
		}
		this.waiting = true;
		const ticket = ++this.request;
		this.battle.navigator.request(this.position, to, (path) => {
			if (ticket !== this.request || !this.alive) return;
			this.waiting = false;
			this.path = path;
			this.leg = path.length > 1 ? 1 : 0;
			if (!path.length) this.finish();
		});
	}

	// --- Simulation ---

	tick(delta: number) {
		this.think(delta);
		if (this.flight) this.fly(this.flight, delta);
		else {
			this.drive(delta);
			this.shine(delta);
		}
		this.aim(delta);
		this.repair(delta);
		this.view.group.visible = this.spotted;
		this.group.position.copy(this.position);
		this.group.updateMatrixWorld(true);
	}

	private think(delta: number) {
		if (this.focus && !this.focus.alive) this.finish();
		if (this.target && !this.target.alive) this.target = null;
		this.scan -= delta;
		if (this.scan > 0) return;
		this.scan = SCAN_TIME;
		const { battle, focus } = this;
		battle.lookAround(this);
		if (this.def.radar) this.bogey = battle.supports.nearestFlyer(opponent(this.side), this.position, this.def.weapons[0].range);
		if (this.order === 'attack' && focus) {
			this.target = focus;
			const post = this.postAgainst(focus);
			if (!this.canHit(focus) && (this.goal.distanceTo(post) > 25 || !this.isMoving())) {
				this.goal = post;
				this.go(post);
			}
		} else this.target = battle.pickTarget(this);
	}

	/**
	 * The first weapon that reaches this enemy, otherwise the one with the longest range.
	 * Missiles are not wasted on cheap vehicles.
	 */
	weaponFor(enemy: Unit) {
		const distance = this.position.distanceTo(enemy.position);
		let best: Weapon | undefined;
		for (const weapon of this.def.weapons) {
			if (!canTarget(weapon, enemy.airborne) || (weapon.kind === 'missile' && enemy.def.cost < 150)) continue;
			if (distance <= weapon.range) return weapon;
			if (!best || weapon.range > best.range) best = weapon;
		}
		return best;
	}

	/** Where to go to hit this enemy: towards it, or away from it when it is too close for a howitzer. */
	postAgainst(enemy: Unit) {
		const minimum = this.weaponFor(enemy)?.minimum ?? 0;
		if (this.position.distanceTo(enemy.position) >= minimum) return enemy.position.clone();
		const away = this.position.clone().sub(enemy.position).setY(0);
		if (away.length() > 0.1) away.normalize();
		else this.forward(away).negate();
		return away.multiplyScalar(minimum * 1.25).add(enemy.position);
	}

	/** In range, seen by this side and, for direct fire, with nothing in between. */
	canHit(enemy: Unit) {
		const weapon = this.weaponFor(enemy);
		return !!weapon && this.reaches(weapon, enemy);
	}

	private reaches(weapon: Weapon, enemy: Unit) {
		const distance = this.position.distanceTo(enemy.position);
		return distance <= weapon.range && distance >= (weapon.minimum ?? 0) && this.battle.sees(this.side, enemy) && (lobbed(weapon) || this.battle.clearShot(this, enemy));
	}

	private shouldHalt() {
		return !!this.target && (this.order === 'attack' || this.order === 'attack-move') && this.canHit(this.target);
	}

	private drive(delta: number) {
		const { def, battle } = this;
		let wish = 0;
		let turn = 0;
		if (!this.waiting && this.leg < this.path.length && !this.shouldHalt()) {
			const x = this.path[this.leg].x - this.position.x;
			const z = this.path[this.leg].z - this.position.z;
			const distance = Math.hypot(x, z);
			const last = this.leg === this.path.length - 1;
			if (distance < (last ? 2.4 : 5) || (last && distance < 9 && this.stuck > 0.8)) {
				this.leg++;
				this.stuck = 0;
				if (this.leg >= this.path.length && this.order !== 'attack') this.finish();
			} else {
				let diff = wrap(Math.atan2(-x, -z) - this.heading);
				const reversing = last && distance < 42 && Math.abs(diff) > 2;
				if (reversing) diff = wrap(diff + Math.PI);
				const dodge = this.dodge();
				diff += dodge;
				turn = clamp(diff, -1, 1);
				const align = clamp(1.15 - Math.abs(diff) / 0.95, def.wheeled ? 0.22 : 0, 1);
				wish = def.speed * this.terrainPace() * align * (reversing ? -0.5 : 1) * (dodge ? 0.65 : 1);
				if (last) wish = Math.sign(wish) * Math.min(Math.abs(wish), 2.5 + distance * 0.9);
			}
		}
		const rate = def.turn * DEGREE * clamp(turn * 2.4, -1, 1);
		this.heading = wrap(this.heading + rate * delta);
		const before = this.speed;
		this.speed = approach(this.speed, wish, (Math.abs(wish) > Math.abs(this.speed) ? 9 : 17) * delta);
		this.rockSpeed += ((this.speed - before) * -0.045 * delta) / Math.max(delta, 0.001);
		const step = this.forward().multiplyScalar(this.speed * delta).addScaledVector(battle.separation(this), delta);
		this.advance(step, delta, wish);
		this.settle(1 - Math.exp(-delta * 9));
		const half = rate * def.width * 0.9;
		this.view.animate(delta, this.speed / SCALE - half, this.speed / SCALE + half);
		this.leaveTraces(delta);
	}

	private shine(delta: number) {
		const wanted = this.battle.weather.lights();
		if (this.lights === wanted || !this.beam) return;
		this.lights = approach(this.lights, wanted, delta * 0.5);
		this.beam.visible = this.lights > 0.02;
		this.beam.strength = this.lights;
	}

	lightsOut() {
		if (this.beam) this.beam.visible = false;
	}

	private fly(flight: Flight, delta: number) {
		const { battle, group } = this;
		flight.hold = this.shouldHalt();
		flight.face = this.target && this.canHit(this.target) ? this.target.position : null;
		flight.position.addScaledVector(battle.separation(this), delta);
		flight.tick(delta, this.def.speed * battle.weather.lift(), battle.damage.collapsed);
		if (this.order !== 'hold' && this.order !== 'attack' && !flight.travelling()) this.finish();
		this.position.copy(flight.position);
		this.heading = flight.heading;
		this.speed = Math.hypot(flight.velocity.x, flight.velocity.z);
		group.quaternion
			.setFromAxisAngle(UP, this.heading)
			.multiply(turned.setFromAxisAngle(AHEAD, flight.lean.x))
			.multiply(turned.setFromAxisAngle(RIGHT, flight.lean.y));
		const ground = battle.onGround(this.position);
		this.ring.position.set(ground.x, ground.y + 0.6, ground.z);
		this.view.animate(delta);
		this.layDust -= delta;
		if (this.spotted && this.layDust <= 0 && this.position.y - ground.y < 14) {
			this.layDust = 0.07;
			const a = Math.random() * Math.PI * 2;
			const way = new Vector3(Math.cos(a), 0.1, Math.sin(a));
			battle.fx.dust(ground.addScaledVector(way, 5), 1.3, way.clone().multiplyScalar(10), battle.kickedUp([0.6, 0.52, 0.52]));
		}
	}

	private advance(step: Vector3, delta: number, wish: number) {
		const { battle, position } = this;
		const { city } = battle;
		let x = position.x + step.x;
		let z = position.z + step.z;
		if (city.cost(position.x, position.z) > 0 && city.cost(x, z) === 0) {
			if (city.cost(x, position.z) > 0) z = position.z;
			else if (city.cost(position.x, z) > 0) x = position.x;
			else [x, z] = [position.x, position.z];
		}
		const limit = city.head.play - 4;
		x = clamp(x, -limit, limit);
		z = clamp(z, -limit, limit);
		const moved = Math.hypot(x - position.x, z - position.z);
		position.set(x, city.height(x, z), z);
		if (Math.abs(wish) > 1 && moved < Math.abs(wish) * delta * 0.25) {
			this.stuck += delta;
			if (this.stuck > 2.6) {
				this.stuck = 0;
				this.go(this.goal);
			}
		} else this.stuck = Math.max(this.stuck - delta, 0);
	}

	private terrainPace() {
		const cost = this.battle.city.cost(this.position.x, this.position.z);
		const pace = cost <= 9 ? 1 : cost <= 13 ? 0.88 : cost < 24 ? 0.72 : 0.5;
		return pace * this.battle.weather.grip(cost, this.def.wheeled ?? false);
	}

	/** Steers around whatever stands right ahead. */
	private dodge() {
		const ahead = this.forward();
		for (const other of this.battle.units) {
			if (other === this || !other.alive || other.airborne) continue;
			const x = other.position.x - this.position.x;
			const z = other.position.z - this.position.z;
			const distance = Math.hypot(x, z);
			if (distance > 8 + this.radius + other.radius || distance < 0.1) continue;
			if ((ahead.x * x + ahead.z * z) / distance < 0.62) continue;
			if (other.speed > this.speed - 1 && other.speed > 2 && other.forward().dot(ahead) > 0.5) continue;
			return ahead.z * x - ahead.x * z <= 0 ? 0.75 : -0.75;
		}
		return 0;
	}

	private settle(weight: number) {
		const { up } = this;
		up.lerp(this.battle.city.normal(this.position.x, this.position.z), weight).normalize();
		this.rockSpeed += (-this.rock * 60 - this.rockSpeed * 7) * 0.016;
		this.rock += this.rockSpeed * 0.016;
		const right = this.forward().cross(up).normalize();
		const back = right.clone().cross(up).normalize();
		matrix.makeBasis(right, up, back).premultiply(spin.makeRotationAxis(right, clamp(this.rock, -0.12, 0.12)));
		this.group.quaternion.setFromRotationMatrix(matrix);
	}

	private leaveTraces(delta: number) {
		const { battle, def, position } = this;
		if (Math.abs(this.speed) < 1) return;
		const ahead = this.forward().multiplyScalar(Math.sign(this.speed));
		this.crushTime -= delta;
		if (this.crushTime <= 0) {
			this.crushTime = 0.12;
			battle.crush(this, position.clone().addScaledVector(ahead, def.length * 0.3 * SCALE));
		}
		if (!this.spotted) return;
		const cost = battle.city.cost(position.x, position.z);
		const gone = position.distanceTo(this.trackFrom);
		if (gone > 3.4) {
			const middle = position.clone().add(this.trackFrom).multiplyScalar(0.5);
			const across = this.forward().cross(UP);
			const strength = (cost <= 13 ? 0.2 : 0.42) + 0.22 * battle.weather.cover;
			for (const s of [-1, 1]) battle.fx.track(middle.clone().addScaledVector(across, s * def.width * 0.4 * SCALE), this.heading, def.width * 0.27 * SCALE, gone * 1.35, strength);
			this.trackFrom.copy(position);
		}
		this.layDust -= delta * Math.abs(this.speed);
		if (this.layDust <= 0) {
			this.layDust = 3.4;
			const rear = position.clone().addScaledVector(ahead, -def.length * 0.5 * SCALE);
			rear.y += 0.6;
			const road = cost <= 9;
			battle.fx.dust(rear, road ? 0.8 : 1.4, new Vector3(0, 0.9, 0), battle.kickedUp(road ? [0.5, 0.42, 0.5] : [0.6, 0.47, 0.33]));
		}
	}

	private aim(delta: number) {
		const { battle, def, reload, target, view, bogey } = this;
		for (let i = 0; i < reload.length; i++) reload[i] = Math.max(reload[i] - delta * (1 + this.rank * RANK_BONUS), 0);
		const weapon = (target && this.weaponFor(target)) || def.weapons[0];
		const launcher = !!def.radar;
		let wanted = 0;
		let pitch = launcher ? 0.35 : 0;
		let ready = false;
		if (bogey?.alive) {
			const to = bogey.aimPoint().sub(this.position);
			wanted = wrap(Math.atan2(-to.x, -to.z) - this.heading);
			pitch = 0.8;
			if (reload[0] <= 0) {
				reload[0] = def.weapons[0].reload;
				battle.fireAtFlyer(this, def.weapons[0], bogey);
			}
		} else if (target) {
			const to = target.aimPoint().sub(this.position);
			wanted = wrap(Math.atan2(-to.x, -to.z) - this.heading);
			const flat = Math.hypot(to.x, to.z);
			if (weapon.kind === 'howitzer' || launcher) pitch = 0.72;
			else if (this.airborne) pitch = clamp(Math.atan2(to.y, flat), -0.9, 0.2);
			else pitch = clamp(Math.atan2(to.y - 3, flat), -0.12, 0.75);
			ready = true;
		}
		const turn = weapon.traverse * DEGREE * delta;
		const error = wrap(wanted - view.turretYaw);
		view.turretYaw = wrap(view.turretYaw + clamp(error, -turn, turn));
		view.gunPitch = approach(view.gunPitch, pitch, 0.7 * delta);
		if (!ready || !target || Math.abs(error) > (launcher ? 0.6 : 0.05)) return;
		if (weapon.kind === 'howitzer' && (Math.abs(this.speed) > 0.5 || Math.abs(view.gunPitch - pitch) > 0.05)) return;
		for (const [i, gun] of def.weapons.entries()) {
			if (reload[i] > 0 || !this.worthFiring(gun, target)) continue;
			reload[i] = gun.reload * between(0.94, 1.08);
			battle.fire(this, gun, target);
			const kick = KICK[gun.kind] ?? 0;
			view.kick(kick);
			this.rockSpeed += kick * 1.7 * Math.cos(view.turretYaw);
			break;
		}
	}

	private worthFiring(weapon: Weapon, target: Unit) {
		if (!canTarget(weapon, target.airborne)) return false;
		if (weapon.kind === 'missile' && (target.def.cost < 150 || (Math.abs(this.speed) > 3 && !this.airborne))) return false;
		return this.reaches(weapon, target);
	}

	private repair(delta: number) {
		const { health } = this.def;
		if (this.health < health && this.battle.clock - this.hurtAt > REPAIR_DELAY && this.battle.isFriendlyGround(this)) this.health = Math.min(this.health + health * REPAIR_RATE * delta, health);
	}

	suffer(amount: number, attacker: Unit | null) {
		if (!this.alive) return;
		this.hurtAt = this.battle.clock;
		this.health -= amount;
		this.view.hit();
		this.rockSpeed += amount * 0.0016;
		if (this.order === 'hold' && !this.target && attacker?.alive && this.canHit(attacker)) this.target = attacker;
		if (this.health <= 0) {
			this.health = 0;
			this.alive = false;
		}
	}

	credit(amount: number) {
		this.dealt += amount;
		const now = rankFor(this.dealt);
		if (now <= this.rank) return;
		this.rank = now;
		if (now === TOP_RANK) this.battle.sides[this.side].aces++;
		this.battle.on.promoted?.(this);
	}

	remove() {
		this.view.remove();
		for (const mark of [this.ring, this.beam]) mark?.discard();
		this.group.removeFromParent();
	}
}
