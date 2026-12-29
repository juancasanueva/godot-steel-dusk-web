// Help from off the map: recon drone, artillery barrage and air strike. A port of `supports.gd` and `flyer.gd`.
import { Group, MathUtils, Vector3 } from 'three';
import type { Battle } from './battle';
import { COLOURS, SUPPORTS, opponent, type Side, type SupportId } from './catalog';
import { Ring } from './fx';
import { clamp } from './light';
import { between, wrap } from './rules';
import type { Round } from './shells';
import { Vehicle } from './vehicle';

const DRONE_TIME = 25;
const JET_SPEED = 250;
const JET_HEIGHT = 62;
/** Bombs and shells may not be called this close to the enemy headquarters. */
const SAFE_RADIUS = 130;
const bomb = (damage: number, penetration: number, splash: number): Round => ({ kind: 'howitzer', damage, penetration, splash, velocity: 90, range: 900, arch: 0, reload: 0, spread: 0, traverse: 0 });
const CRASH = bomb(260, 300, 14);
const SHELL = bomb(300, 480, 15);
const BOMB = bomb(620, 900, 21);

/** A jet or drone passing over the battle. It takes no orders but can be shot down. */
export class Flyer {
	alive = true;
	along = 0;
	time = 0;
	angle = 0;
	dropped = 0;
	heard = false;
	readonly way = new Vector3();
	readonly velocity = new Vector3();

	constructor(
		readonly kind: 'jet' | 'drone',
		readonly side: Side,
		public health: number,
		readonly view: Vehicle,
		readonly goal: Vector3,
	) {
		view.group.rotation.order = 'YXZ';
	}

	get position() {
		return this.view.group.position;
	}

	aimPoint() {
		return this.position.clone();
	}

	/** Returns true when this hit brings it down. */
	suffer(amount: number) {
		if (!this.alive) return false;
		this.health -= amount;
		this.alive = this.health > 0;
		return !this.alive;
	}
}

export class Supports {
	readonly group = new Group();
	flyers: Flyer[] = [];
	private events: { time: number; side: Side; at: Vector3 }[] = [];
	private zones: { ring: Ring; time: number }[] = [];

	constructor(private readonly battle: Battle) {}

	readyIn(side: Side, id: SupportId) {
		return this.battle.sides[side].cooldowns[id];
	}

	canCall(side: Side, id: SupportId) {
		return !this.battle.over && this.readyIn(side, id) <= 0 && this.battle.sides[side].supply >= SUPPORTS[id].cost;
	}

	/** Headquarters are out of bounds. Drones may look. */
	allows(side: Side, id: SupportId, at: Vector3) {
		const base = this.battle.bases[opponent(side)];
		return id === 'drone' || Math.hypot(at.x - base.x, at.z - base.z) >= SAFE_RADIUS;
	}

	callIn(side: Side, id: SupportId, place: Vector3) {
		if (!this.canCall(side, id) || !this.allows(side, id, place)) return false;
		const { battle } = this;
		const { cost, cooldown, warning } = SUPPORTS[id];
		battle.sides[side].spend(cost);
		battle.sides[side].cooldowns[id] = cooldown;
		this.send(side, id, battle.onGround(place));
		if (battle.player && side !== battle.player) battle.on.notice?.(warning, side);
		return true;
	}

	/** The same without asking what it costs; the film uses this. */
	send(side: Side, id: SupportId, at: Vector3) {
		const { battle } = this;
		const { radius } = SUPPORTS[id];
		if (id === 'drone') this.launchDrone(side, at);
		else if (id === 'barrage') {
			this.zone(side, at, radius, 7.5);
			for (let i = 0; i < 10; i++) {
				const angle = Math.random() * Math.PI * 2;
				const reach = Math.sqrt(Math.random()) * radius * 0.9 * battle.weather.scatter();
				this.events.push({ time: 2.6 + i * 0.42 + Math.random() * 0.2, side, at: new Vector3(at.x + Math.cos(angle) * reach, at.y, at.z + Math.sin(angle) * reach) });
			}
			battle.play('howitzer', battle.bases[side], 0);
		} else {
			this.zone(side, at, radius, 5.5);
			this.launchJet(side, at);
		}
	}

	/** Marks the ground for whoever plays. In the film it would only be a line through the picture. */
	private zone(side: Side, at: Vector3, radius: number, time: number) {
		if (!this.battle.scored) return;
		const ring = new Ring(this.battle.stage, 2, radius, side === this.battle.player ? COLOURS[side] : [1, 0.4, 0.25]);
		ring.position.set(at.x, at.y + 1.2, at.z);
		this.group.add(ring);
		this.zones.push({ ring, time });
	}

	private flyer(kind: Flyer['kind'], side: Side, health: number, goal: Vector3) {
		const { battle } = this;
		const view = new Vehicle(battle.stage, battle.models[kind === 'drone' ? 'drone' : side === 'nato' ? 'f35' : 'su34'], side, kind === 'drone' ? 2.4 : 1.5);
		battle.stage.add(view.group, this.group);
		const flyer = new Flyer(kind, side, health, view, goal);
		this.flyers.push(flyer);
		return flyer;
	}

	private launchDrone(side: Side, at: Vector3) {
		const drone = this.flyer('drone', side, 60, at);
		drone.position.copy(this.battle.bases[side]).y += 60;
		drone.time = DRONE_TIME;
		this.battle.play('drone', at, -6);
	}

	private launchJet(side: Side, at: Vector3) {
		const way = at.clone().sub(this.battle.bases[side]).setY(0);
		if (way.length() > 1) way.normalize();
		else way.set(1, 0, 0);
		const jet = this.flyer('jet', side, 200, at);
		jet.view.group.rotation.y = Math.atan2(-way.x, -way.z);
		jet.way.copy(way);
		jet.along = -620;
		jet.position.copy(at).addScaledVector(way, jet.along).y += JET_HEIGHT;
	}

	/** Places from which a side sees, with how far. */
	eyes(side: Side) {
		return this.flyers.filter(({ kind, alive, side: whose }) => kind === 'drone' && alive && whose === side).map(({ position }) => ({ at: position, reach: this.droneReach() }));
	}

	/** Rain, snow, fog and darkness trouble the camera of a drone too. */
	private droneReach() {
		return SUPPORTS.drone.radius * this.battle.weather.sight();
	}

	/** Closest jet or drone of a side, or null. */
	nearestFlyer(side: Side, from: Vector3, reach: number) {
		let best: Flyer | null = null;
		for (const flyer of this.flyers) {
			if (flyer.side !== side || !flyer.alive) continue;
			const distance = from.distanceTo(flyer.position);
			if (distance >= reach) continue;
			reach = distance;
			best = flyer;
		}
		return best;
	}

	shotAt(flyer: Flyer, damage: number) {
		if (!flyer.suffer(damage)) return;
		flyer.velocity.copy(flyer.way).multiplyScalar(JET_SPEED * 0.55);
		this.battle.on.notice?.(flyer.kind === 'jet' ? 'Jet shot down' : 'Drone shot down', opponent(flyer.side));
	}

	tick(delta: number) {
		this.flyers = this.flyers.filter((flyer) => {
			const done = !flyer.alive ? this.fall(flyer, delta) : flyer.kind === 'drone' ? this.patrol(flyer, delta) : this.attackRun(flyer, delta);
			if (!done) return true;
			flyer.alive = false;
			flyer.view.remove();
			return false;
		});
		const due = this.events.filter((event) => (event.time -= delta) <= 0);
		this.events = this.events.filter(({ time }) => time > 0);
		for (const { side, at } of due) this.drop(side, SHELL, at.clone().add(new Vector3(side === 'russia' ? 30 : -30, 170, 0)), at, 210);
		this.zones = this.zones.filter((zone) => {
			zone.time -= delta;
			if (zone.time > 0) return true;
			zone.ring.discard();
			return false;
		});
	}

	clear() {
		for (const { view } of this.flyers) view.remove();
		for (const { ring } of this.zones) ring.discard();
		this.flyers = [];
		this.zones = [];
		this.events = [];
	}

	private drop(side: Side, round: Round, from: Vector3, to: Vector3, velocity: number) {
		this.battle.shells.launch(null, side, { ...round, velocity }, from, to, null);
	}

	private patrol(drone: Flyer, delta: number) {
		const { position, goal } = drone;
		const { rotation } = drone.view.group;
		drone.time -= delta;
		drone.angle += delta * 0.5;
		const post = new Vector3(goal.x + Math.cos(drone.angle) * 34, goal.y + 46, goal.z + Math.sin(drone.angle) * 34);
		const way = post.sub(position).clampLength(0, delta * 95);
		position.add(way);
		if (Math.hypot(way.x, way.z) > 0.01) rotation.y += wrap(Math.atan2(-way.x, -way.z) - rotation.y) * Math.min(delta * 4, 1);
		drone.view.animate(delta);
		const reach = this.droneReach();
		for (const unit of this.battle.units) if (unit.side !== drone.side && Math.hypot(unit.position.x - position.x, unit.position.z - position.z) < reach) unit.seenUntil[drone.side] = this.battle.clock + 1;
		return drone.time <= 0;
	}

	private attackRun(jet: Flyer, delta: number) {
		const { battle } = this;
		jet.along += delta * JET_SPEED;
		const climb = Math.max(jet.along - 60, 0);
		jet.position.copy(jet.goal).addScaledVector(jet.way, jet.along).y += JET_HEIGHT + climb * climb * 0.0009;
		jet.view.group.rotation.x = clamp(climb * 0.0012, 0, 0.5);
		if (!jet.heard && jet.along > -330) {
			jet.heard = true;
			battle.play('jet', jet.goal, 5);
		}
		while (jet.dropped < 5 && jet.along > -95 + jet.dropped * 14) {
			const stray = (battle.weather.scatter() - 1) * 20;
			const mark = jet.goal.clone().addScaledVector(jet.way, (jet.dropped - 2) * 14);
			mark.x += between(-stray, stray);
			mark.z += between(-stray, stray);
			this.drop(jet.side, BOMB, jet.position, battle.onGround(mark), 110);
			jet.dropped++;
		}
		return jet.along > 900;
	}

	/** Shot down: trails smoke to the ground and blows up. */
	private fall(flyer: Flyer, delta: number) {
		const { battle } = this;
		const { group } = flyer.view;
		flyer.velocity.y -= 26 * delta;
		flyer.position.addScaledVector(flyer.velocity, delta);
		group.rotateZ(3 * delta);
		group.rotation.x = MathUtils.lerp(group.rotation.x, -0.5, delta);
		battle.fx.smoke(flyer.position, 1.6, [0.16, 0.13, 0.17], 1);
		battle.fx.flame(flyer.position, 1.2);
		if (flyer.position.y > battle.city.height(flyer.position.x, flyer.position.z) + 2) return false;
		if (flyer.kind === 'jet') battle.burst(flyer.position, CRASH, null, flyer.side);
		else battle.fx.explosion(flyer.position, 0.7);
		return true;
	}
}
