// The battle: units, points, seeing, shooting and losses. A port of `battle.gd`, without saved games.
import { Group, Vector3, type Object3D } from 'three';
import { SCALE, UNITS, openingForce, opponent, SIDE_NAMES, type Side, type UnitId, type Weapon } from './catalog';
import type { City } from './city';
import { Commander } from './commander';
import { Conditions } from './conditions';
import { Damage } from './damage';
import type { Fx } from './fx';
import { clamp, type Rgb } from './light';
import { Navigator } from './navigator';
import { Marker, POINT_RADIUS, Point } from './point';
import { between, damage, facing, lobbed, penetrationAt, splash } from './rules';
import { Shells, type Round, type Target } from './shells';
import { SideState, UNIT_LIMIT } from './side';
import type { Stage } from './stage';
import { Flyer, Supports } from './supports';
import { Unit } from './unit';
import type { Model, ModelId } from './vehicle';

const DEPLOY_DELAY = 1.1;
const HQ_RADIUS = 62;
const WRECK_TIME = 38;
const SEEN_FOR = 1.6;
/** Share of the missiles that decoys lead astray. */
const FLARES_WORK = 0.28;
const SIDES: Side[] = ['nato', 'russia'];
const UP = new Vector3(0, 1, 0);

export type Models = Record<ModelId, Model>;

export interface BattleEvents {
	added?(unit: Unit): void;
	lost?(unit: Unit, killer: Unit | null): void;
	promoted?(unit: Unit): void;
	pointChanged?(point: Point, change: Side | 'neutral'): void;
	ended?(winner: Side): void;
	notice?(text: string, side: Side): void;
	/** Words that rise from a hit. */
	floated?(at: Vector3, text: string, colour: Rgb): void;
	sound?(name: string, at: Vector3 | null, volume: number): void;
}

interface Wreck {
	unit: Unit;
	turret: Object3D | null;
	age: number;
	puff: number;
	seen: boolean;
	falling: boolean;
	drop: Vector3;
}

interface Loose {
	node: Object3D;
	velocity: Vector3;
	spin: Vector3;
}

/** A normally distributed number around 0. */
const normal = (spread: number) => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(Math.random() * Math.PI * 2) * spread;
const smooth = (from: number, to: number, value: number) => {
	const t = clamp((value - from) / (to - from), 0, 1);
	return t * t * (3 - 2 * t);
};
const blend = (a: Rgb, b: Rgb, share: number) => a.map((part, i) => part + (b[i] - part) * share) as Rgb;
const above = (at: Vector3, height: number) => new Vector3(at.x, at.y + height, at.z);

export class Battle {
	readonly group = new Group();
	readonly city: City;
	readonly navigator: Navigator;
	readonly damage: Damage;
	readonly shells: Shells;
	readonly supports: Supports;
	readonly sides: Record<Side, SideState> = { nato: new SideState('nato'), russia: new SideState('russia') };
	readonly bases: Record<Side, Vector3>;
	readonly points: Point[];
	readonly on: BattleEvents = {};
	units: Unit[] = [];
	commanders: Commander[] = [];
	/** The side the visitor leads; null shows everything. */
	player: Side | null = null;
	clock = 0;
	over = false;
	private counted = true;
	private readonly markers: Marker[];
	private readonly hqs: Marker[];
	private wrecks: Wreck[] = [];
	private loose: Loose[] = [];
	private readonly deployWait: Record<Side, number> = { nato: 0, russia: 0 };
	private readonly lines = new Map<string, { until: number; open: boolean }>();

	constructor(
		readonly stage: Stage,
		readonly fx: Fx,
		readonly models: Models,
		readonly weather: Conditions,
	) {
		const { city } = stage;
		this.city = city;
		this.navigator = new Navigator(city);
		this.damage = new Damage(city);
		this.shells = new Shells(this);
		this.supports = new Supports(this);
		const place = ([x, z]: [number, number]) => city.onGround({ x, z });
		this.bases = { nato: place(city.head.spawns.nato), russia: place(city.head.spawns.russia) };
		this.points = city.head.objectives.map(({ letter, name, x, z }) => new Point(letter, name, city.onGround({ x, z })));
		this.markers = this.points.map(({ position }) => new Marker(stage, position, POINT_RADIUS));
		this.hqs = SIDES.map((side) => {
			const marker = new Marker(stage, this.bases[side], HQ_RADIUS * 0.7);
			marker.show(side, side, 1);
			return marker;
		});
		this.group.add(this.shells.mesh, this.supports.group, ...[...this.markers, ...this.hqs].map(({ group }) => group));
		stage.scene.add(this.group);
	}

	/** Off while the film arranges its own scenes: no points, no commanders, and buildings only fall when they are told to. */
	get scored() {
		return this.counted;
	}

	set scored(on: boolean) {
		this.counted = on;
		this.damage.spared = !on;
		for (const { group } of [...this.markers, ...this.hqs]) group.visible = on;
	}

	/** Starts a battle over the whole city. Sides without a player are led by a commander. */
	begin(player: Side | null, difficulty = 1) {
		this.clear();
		this.rebuild();
		this.player = player;
		for (const side of SIDES) {
			const force = openingForce(side);
			const slots = this.navigator.formation(this.bases[side], force.length, 15);
			force.forEach((id, i) => this.spawn(id, slots[i]));
			if (side !== player) this.commanders.push(new Commander(this, side, difficulty));
		}
	}

	/** Takes everything off the map. Buildings that fell stay down. */
	clear() {
		for (const unit of this.units) unit.remove();
		for (const { unit, turret } of this.wrecks) {
			turret?.removeFromParent();
			unit.remove();
		}
		this.units = [];
		this.wrecks = [];
		this.loose = [];
		this.commanders = [];
		this.lines.clear();
		this.navigator.clear();
		this.shells.clear();
		this.supports.clear();
		this.over = false;
		this.clock = 0;
		for (const side of SIDES) {
			this.sides[side] = new SideState(side);
			this.deployWait[side] = 0;
		}
		for (const point of this.points) this.give(point, null);
	}

	/** Puts fallen buildings back up. Only for an empty map: vehicles on the rubble would stand in a wall. */
	rebuild() {
		this.damage.rebuild();
		this.navigator.rebuild();
	}

	/** Hands a point to a side at once. */
	give(point: Point, side: Side | null) {
		point.owner = point.taking = side;
		point.progress = side ? 1 : 0;
		this.markers[this.points.indexOf(point)].show(side, side, point.progress);
	}

	spawn(id: UnitId, at: Vector3, heading?: number) {
		const { faction } = UNITS[id];
		const unit = new Unit(this, id, this.models[id], at, heading ?? (faction === 'nato' ? -Math.PI / 2 : Math.PI / 2));
		unit.spotted = !this.player || faction === this.player;
		this.stage.add(unit.group, this.group);
		this.units.push(unit);
		this.on.added?.(unit);
		return unit;
	}

	tick(step: number) {
		const delta = Math.min(step, 0.05);
		this.clock += delta;
		this.navigator.tick();
		this.damage.tick(delta);
		this.stage.props.tick(delta);
		for (const unit of [...this.units]) if (unit.alive) unit.tick(delta);
		this.shells.tick(delta);
		this.supports.tick(delta);
		this.buryTheDead();
		this.tickWrecks(delta);
		if (!this.over && this.scored) {
			this.tickPoints(delta);
			for (const commander of this.commanders) commander.tick(delta);
		}
		for (const side of SIDES) this.deployWait[side] = Math.max(this.deployWait[side] - delta, 0);
		if (this.player) for (const unit of this.units) unit.spotted = unit.side === this.player || unit.seenUntil[this.player] > this.clock;
	}

	play(name: string, at: Vector3 | null, volume = 0) {
		this.on.sound?.(name, at, volume);
	}

	onGround(at: { x: number; z: number }) {
		return this.city.onGround(at);
	}

	// --- Points and victory

	private tickPoints(delta: number) {
		const held = this.heldPoints();
		for (const side of SIDES) this.sides[side].earn(held[side], delta);
		SideState.bleed(this.sides.nato, this.sides.russia, held.nato - held.russia, delta);
		this.points.forEach((point, i) => {
			const present = { nato: 0, russia: 0 };
			for (const { alive, airborne, position, side } of this.units) {
				if (alive && !airborne && Math.hypot(position.x - point.position.x, position.z - point.position.z) < POINT_RADIUS) present[side]++;
			}
			const change = point.advance(present, delta);
			this.markers[i].show(point.owner, point.taking, point.progress);
			if (!change) return;
			this.on.pointChanged?.(point, change);
			if (change === 'neutral') return;
			this.on.notice?.(`${SIDE_NAMES[change]} captured ${point.name}`, change);
			if (this.player) this.play(change === this.player ? 'captured' : 'lost', null);
		});
		const beaten = SIDES.find((side) => this.sides[side].tickets <= 0);
		if (!beaten) return;
		this.over = true;
		this.on.ended?.(opponent(beaten));
	}

	heldPoints() {
		const held = { nato: 0, russia: 0 };
		for (const { owner } of this.points) if (owner) held[owner]++;
		return held;
	}

	// --- Reinforcements

	canDeploy(id: UnitId) {
		const { faction, cost } = UNITS[id];
		return !this.over && this.sides[faction].supply >= cost && this.units.filter(({ side, alive }) => alive && side === faction).length < UNIT_LIMIT && this.deployWait[faction] <= 0;
	}

	deploy(id: UnitId) {
		if (!this.canDeploy(id)) return null;
		const { faction, cost } = UNITS[id];
		this.sides[faction].spend(cost);
		this.deployWait[faction] = DEPLOY_DELAY;
		const slots = this.navigator.formation(this.bases[faction], 24, 14);
		return this.spawn(id, slots.find((slot) => this.units.every(({ position }) => position.distanceTo(slot) >= 11)) ?? this.bases[faction]);
	}

	// --- Seeing

	sees(side: Side, unit: Unit) {
		return unit.side === side || unit.seenUntil[side] > this.clock;
	}

	clearShot(shooter: Unit, enemy: Unit) {
		const key = `${shooter.group.id},${enemy.group.id}`;
		const known = this.lines.get(key);
		if (known && known.until > this.clock) return known.open;
		if (this.lines.size > 1500) this.lines.clear();
		const from = above(shooter.position, shooter.aimHeight());
		const to = enemy.aimPoint();
		const open = !this.city.buildingBetween(from, to, this.damage.collapsed) && !this.city.hillBetween(from, to);
		this.lines.set(key, { until: this.clock + 0.25, open });
		return open;
	}

	/** Refreshes which enemies this unit can see right now. */
	lookAround(unit: Unit) {
		for (const enemy of this.units) {
			if (enemy.side === unit.side || !enemy.alive || enemy.seenUntil[unit.side] > this.clock + SEEN_FOR * 0.6) continue;
			const distance = unit.position.distanceTo(enemy.position);
			const onRadar = enemy.airborne && distance < (unit.def.radar ?? 0);
			if (onRadar || (distance < unit.def.vision * this.weather.sight(this.city.lampAt(enemy.position)) && (distance < 40 || this.clearShot(unit, enemy)))) {
				enemy.seenUntil[unit.side] = this.clock + SEEN_FOR;
			}
		}
	}

	pickTarget(unit: Unit) {
		let best: Unit | null = null;
		let least = Infinity;
		const travel = new Vector3();
		for (const enemy of this.units) {
			if (enemy.side === unit.side || !enemy.alive || !this.sees(unit.side, enemy)) continue;
			const weapon = unit.weaponFor(enemy);
			if (!weapon) continue;
			const distance = unit.position.distanceTo(enemy.position);
			if (distance > weapon.range || distance < (weapon.minimum ?? 0)) continue;
			let score = distance + (enemy.health / enemy.def.health) * 40;
			const plate = enemy.def.armour[facing(enemy.forward(), travel.copy(enemy.position).sub(unit.position).normalize())];
			if (!unit.def.weapons.some(({ penetration }) => damage(1, penetration, plate) > 0)) score += 160;
			if (unit.airborne && enemy.def.radar) score -= 60;
			if (enemy === unit.target) score -= 35;
			if (score >= least || !(lobbed(weapon) || this.clearShot(unit, enemy))) continue;
			least = score;
			best = enemy;
		}
		return best;
	}

	/** Everything the visitor's side sees from, with how far. */
	private eyes(side: Side) {
		const sight = this.weather.sight();
		return [
			{ at: this.bases[side], reach: 130 * sight },
			...this.units.filter((unit) => unit.side === side).map(({ position, def }) => ({ at: position, reach: def.vision * sight })),
			...this.points.filter(({ owner }) => owner === side).map(({ position }) => ({ at: position, reach: 95 * sight })),
			...this.supports.eyes(side),
		];
	}

	private visibleSpot(spot: Vector3) {
		return !this.player || this.eyes(this.player).some(({ at, reach }) => at.distanceTo(spot) < reach + 60);
	}

	// --- Shooting

	fire(unit: Unit, weapon: Weapon, target: Unit) {
		const { kind } = weapon;
		const guided = kind === 'missile' || kind === 'sam';
		const from = kind === 'missile' ? unit.view.launchPlace() : unit.view.muzzlePlace();
		const distance = from.distanceTo(target.position);
		let aim = target.aimPoint();
		if (!guided) {
			const pace = target.flight ? target.flight.velocity : target.forward().clone().multiplyScalar(target.speed);
			aim.addScaledVector(pace, distance / weapon.velocity);
			let error = ((weapon.spread * Math.PI) / 180) * distance * (1 + Math.min(Math.abs(unit.speed) / 14, 0.9)) / (1 + unit.rank * 0.15);
			if (kind === 'howitzer') {
				error = weapon.spread * (0.5 + distance / weapon.range);
				aim = this.onGround(aim);
			}
			error *= this.weather.scatter();
			aim.add(new Vector3(normal(0.5), kind === 'howitzer' ? 0 : normal(0.18), normal(0.5)).multiplyScalar(error));
		}
		this.shells.launch(unit, unit.side, weapon, from, aim, target, kind === 'sam' && Math.random() < FLARES_WORK);
		const rival = opponent(unit.side);
		unit.seenUntil[rival] = Math.max(unit.seenUntil[rival], this.clock + (this.heard(unit) ? 2.4 : 0));
		if (!unit.spotted) return;
		const way = kind === 'howitzer' ? unit.forward().clone().add(UP).normalize() : aim.clone().sub(from).normalize();
		const [power, sound, volume] = kind === 'cannon' ? ([1.25, 'cannon', 0] as const) : kind === 'howitzer' ? ([1.6, 'howitzer', 2] as const) : guided ? ([0.6, 'missile', -2] as const) : ([0.36, 'autocannon', -7] as const);
		this.fx.muzzle(from, way, power);
		this.play(sound, from, volume);
	}

	fireAtFlyer(unit: Unit, weapon: Weapon, flyer: Flyer) {
		const from = unit.view.muzzlePlace();
		this.shells.launch(unit, unit.side, weapon, from, flyer.aimPoint(), flyer, Math.random() < FLARES_WORK);
		if (!unit.spotted) return;
		this.fx.muzzle(from, UP, 0.7);
		this.play('missile', from, 0);
	}

	/** A missile reached its target in the air. */
	intercept(target: Target, round: Round, shooter: Unit | null, side: Side, at: Vector3, way: Vector3) {
		if (target instanceof Unit) return this.strike(target, round, shooter, side, way, at, 0);
		this.fx.explosion(at, 1.1, false);
		this.play('explosion', at, 1);
		this.supports.shotAt(target, round.damage);
	}

	/** A shot gives the position away to anyone reasonably close. */
	private heard(unit: Unit) {
		return this.units.some((enemy) => enemy.side !== unit.side && enemy.position.distanceTo(unit.position) < enemy.def.vision * 1.15);
	}

	strike(unit: Unit, round: Round, shooter: Unit | null, side: Side, way: Vector3, at: Vector3, travelled: number) {
		if (round.splash) return this.burst(at, round, shooter, side);
		const plate = facing(unit.forward(), way);
		const penetration = round.kind === 'missile' ? round.penetration : penetrationAt(round.penetration, travelled, round.range);
		const amount = damage(round.damage, penetration, unit.def.armour[plate]);
		const big = round.kind !== 'autocannon';
		if (unit.spotted) {
			const told = big && this.player && (unit.side === this.player || shooter?.side === this.player);
			if (amount <= 0) {
				this.fx.sparks(at, big ? 9 : 3, 20, [1, 0.9, 0.6]);
				this.play('ricochet', at, big ? -4 : -14);
				if (told) this.on.floated?.(at, 'BOUNCE', [0.85, 0.85, 0.95]);
			} else {
				this.fx.sparks(at, big ? 16 : 4, 18);
				if (big) {
					this.fx.explosion(at, 0.75, false);
					this.play('hit', at, 0);
				}
				if (told) this.on.floated?.(at, `-${Math.floor(amount)}${plate === 'front' ? '' : '  FLANK'}`, unit.side === this.player ? [1, 0.45, 0.4] : [1, 0.78, 0.35]);
			}
		}
		this.wound(unit, amount, shooter);
	}

	private wound(unit: Unit, amount: number, shooter: Unit | null) {
		if (amount <= 0 || !unit.alive) return;
		const real = Math.min(amount, unit.health);
		unit.suffer(amount, shooter);
		if (shooter && shooter.side !== unit.side) {
			shooter.credit(real);
			this.sides[shooter.side].dealt += real;
		}
		if (!unit.alive) unit.killer = shooter;
	}

	burst(place: Vector3, round: Round, shooter: Unit | null, _side: Side) {
		const radius = round.splash ?? 6;
		const at = this.onGround(place);
		if (this.visibleSpot(at)) {
			this.fx.explosion(at, radius / 8.5);
			this.play('explosion', at, 2);
		}
		for (const unit of [...this.units]) {
			if (!unit.alive) continue;
			const amount = splash(round.damage, Math.max(unit.position.distanceTo(at) - unit.radius * 0.6, 0), radius);
			if (amount > 0) this.wound(unit, damage(amount, round.penetration, unit.def.armour.rear), shooter);
		}
		this.stage.props.crush(at, radius * 0.7, new Vector3());
		for (let n = 0; n < 5; n++) {
			const angle = (Math.PI * 2 * n) / 5;
			const reach = n > 0 ? radius * 0.6 : 0;
			const id = this.city.building(at.x + Math.cos(angle) * reach, at.z + Math.sin(angle) * reach);
			if (id) this.damageBuilding(id, round.damage * 0.45);
		}
	}

	miss(at: Vector3, round: Round) {
		if (round.splash) return;
		if (round.kind === 'autocannon') this.fx.dust(at, 0.9, new Vector3(0, 3, 0), this.kickedUp([0.6, 0.5, 0.48]));
		else {
			this.fx.explosion(at, 0.7);
			this.play('impact', at, -3);
		}
	}

	hitBuilding(id: number, at: Vector3, round: Round) {
		if (round.kind === 'autocannon') this.fx.dust(at, 0.8, new Vector3(0, 1.5, 0), [0.72, 0.62, 0.6]);
		else {
			this.fx.explosion(at, 0.8, false);
			this.fx.debris(at, 8, 9, [0.55, 0.45, 0.42], 0.6);
			this.play('impact', at, 0);
		}
		this.damageBuilding(id, round.damage);
	}

	damageBuilding(id: number, amount: number) {
		if (this.damage.hit(id, amount)) this.fell(id);
	}

	/** Brings a building down at once, whatever it can take. */
	topple(id: number) {
		if (this.damage.topple(id)) this.fell(id);
	}

	private fell(id: number) {
		const { x, z, ground, radius, top } = this.city.buildings[id];
		const centre = new Vector3(x, ground, z);
		this.fx.collapse(centre, radius, top);
		this.play('collapse', centre, 4);
		this.navigator.openBuilding(id);
	}

	crush(unit: Unit, at: Vector3) {
		for (const { kind, at: spot } of this.stage.props.crush(at, unit.def.width * 0.5 * SCALE, unit.forward().clone().multiplyScalar(Math.sign(unit.speed)))) {
			if (!unit.spotted) continue;
			if (kind.startsWith('car')) {
				this.fx.sparks(above(spot, 1), 8, 9);
				this.fx.debris(above(spot, 1), 6, 7, [0.5, 0.5, 0.56], 0.35);
				this.play('crush', spot, -2);
			} else if (kind.startsWith('tree') || kind === 'bush') {
				for (let i = 0; i < 5; i++) this.fx.dust(above(spot, 1 + i * 0.7), 1.1, new Vector3(0, 1.5, 0), [0.16, 0.36, 0.15]);
				this.play('branch', spot, -9);
			} else {
				this.fx.sparks(above(spot, 3), 10, 8, [1, 0.85, 0.5]);
				this.play('crush', spot, -8);
			}
		}
	}

	/** Dust turns into spray on wet ground and into powder on snow. */
	kickedUp(dust: Rgb): Rgb {
		const { sky, cover } = this.weather;
		return blend(blend(dust, [0.47, 0.45, 0.54], sky.wet * 0.7), [0.88, 0.9, 0.96], smooth(0.1, 0.6, cover) * 0.9);
	}

	// --- Movement help

	separation(unit: Unit) {
		const push = new Vector3();
		const away = new Vector3();
		for (const other of this.units) {
			if (other === unit || !other.alive || other.airborne !== unit.airborne) continue;
			away.copy(unit.position).sub(other.position).setY(0);
			const limit = unit.radius + other.radius + 1;
			let distance = away.length();
			if (distance >= limit) continue;
			if (distance < 0.05) {
				away.set(Math.random() - 0.5, 0, Math.random() - 0.5);
				distance = Math.max(away.length(), 0.01);
			}
			const yields = unit.isMoving() === other.isMoving() ? 1 : unit.isMoving() ? 0.55 : 1.5;
			push.addScaledVector(away, ((limit - distance) * 2.6 * yields) / distance);
		}
		return push.clampLength(0, 9);
	}

	isFriendlyGround(unit: Unit) {
		if (unit.position.distanceTo(this.bases[unit.side]) < HQ_RADIUS) return true;
		return this.points.some(({ owner, position }) => owner === unit.side && position.distanceTo(unit.position) < POINT_RADIUS * 1.3);
	}

	// --- Losses

	private buryTheDead() {
		const dead = this.units.filter(({ alive }) => !alive);
		if (!dead.length) return;
		this.units = this.units.filter(({ alive }) => alive);
		for (const unit of dead) {
			const rival = this.sides[opponent(unit.side)];
			this.sides[unit.side].loseUnit(unit.def.cost);
			rival.kills++;
			if (unit.airborne) rival.helicopters++;
			this.on.lost?.(unit, unit.killer);
			this.wreck(unit);
		}
	}

	private wreck(unit: Unit) {
		unit.selected = false;
		unit.lightsOut();
		unit.view.burnt = 1;
		if (unit.spotted) {
			const at = above(unit.position, 2);
			this.fx.explosion(at, 1.9);
			this.play('destroyed', at, 4);
		}
		const turret = (!unit.airborne && unit.view.turret) || null;
		if (turret && Math.random() < 0.75) {
			this.group.attach(turret);
			this.loose.push({ node: turret, velocity: new Vector3(between(-4, 4), between(15, 24), between(-4, 4)), spin: new Vector3(between(-3, 3), between(-2, 2), between(-3, 3)) });
		}
		this.wrecks.push({ unit, turret, age: 0, puff: 0, seen: unit.spotted, falling: unit.airborne, drop: unit.flight?.velocity.clone() ?? new Vector3() });
	}

	private tickCrash(wreck: Wreck, delta: number) {
		const { unit, drop, seen } = wreck;
		const { position } = unit;
		drop.y -= 15 * delta;
		position.addScaledVector(drop, delta);
		unit.group.rotateOnWorldAxis(UP, 4.2 * delta);
		unit.view.animate(delta * 0.4);
		if (seen && Math.random() < delta * 30) this.fx.flame(position, 1);
		const id = this.city.building(position.x, position.z);
		if (position.y > unit.flight!.roof(position.x, position.z, this.damage.collapsed) + 1.5) return;
		wreck.falling = false;
		wreck.age = 0;
		if (seen) {
			this.fx.explosion(position, 2);
			this.play('destroyed', position, 4);
		}
		if (id) this.damageBuilding(id, 420);
		this.stage.props.crush(position, 6, new Vector3());
	}

	private tickWrecks(delta: number) {
		this.loose = this.loose.filter(({ node, velocity, spin }) => {
			const { position } = node;
			velocity.y -= 24 * delta;
			position.addScaledVector(velocity, delta);
			node.rotateOnWorldAxis(new Vector3(1, 0, 0), spin.x * delta);
			node.rotateOnWorldAxis(new Vector3(0, 0, -1), spin.z * delta);
			if (Math.random() < delta * 24) this.fx.flame(position, 0.8);
			const floor = this.city.height(position.x, position.z) + 1;
			if (position.y >= floor || velocity.y >= 0) return true;
			position.y = floor;
			if (velocity.y >= -7) return false;
			velocity.set(velocity.x * 0.5, velocity.y * -0.25, velocity.z * 0.5);
			spin.multiplyScalar(0.4);
			this.fx.explosion(position, 0.5);
			this.play('impact', position, -4);
			return true;
		});
		this.wrecks = this.wrecks.filter((wreck) => {
			const { unit, turret } = wreck;
			wreck.age += delta;
			wreck.puff -= delta;
			if (wreck.falling) this.tickCrash(wreck, delta);
			if (wreck.puff <= 0 && wreck.age < WRECK_TIME - 6 && wreck.seen) {
				wreck.puff = 0.16 + wreck.age * 0.006;
				this.fx.smoke(above(unit.position, 3.4), 1.7, [0.27, 0.23, 0.3], 6.5);
				if (wreck.age < 18) this.fx.flame(above(unit.position, 2.6), 1.15);
			}
			const blownOff = turret?.parent === this.group;
			if (wreck.age > WRECK_TIME - 5) {
				unit.position.y -= delta * 1.1;
				if (blownOff) turret!.position.y -= delta * 1.1;
			}
			if (wreck.age <= WRECK_TIME) return true;
			if (blownOff) turret!.removeFromParent();
			unit.remove();
			return false;
		});
	}
}
