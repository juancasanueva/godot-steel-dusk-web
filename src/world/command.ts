// The visitor's own battle: a platoon that drives and fires where the page is pressed, while two commanders fight for the rest of the city.
import { Vector3, type PerspectiveCamera } from 'three';
import type { Battle } from './battle';
import { SUPPORTS, type Side, type SupportId, type UnitId } from './catalog';
import { Commander } from './commander';
import { compose, type Pose } from './film';
import { clamp, mix } from './light';
import type { Unit } from './unit';

export interface Order {
	kind: 'drive' | 'fire' | 'select' | 'call';
	at: Vector3;
}

interface Screen {
	width: number;
	height: number;
}

export const MINE: Side = 'nato';
/** Short enough to be decided within a few minutes. */
export const TICKETS = 200;
const PLATOON: UnitId[] = ['leopard2a7', 'm1a2', 'bradley'];
/** On the river bank, with the cathedral ahead. */
const START = { x: 60, z: 300 };
const HEADING = 0;
/** The first enemies come to meet the platoon. */
const AHEAD: [UnitId, x: number, z: number][] = [['t90m', 24, 40], ['bmp3', 48, -4], ['brdm2', 62, 74]];
/** Who holds the points from A to E when the visitor arrives. */
const HELD: (Side | null)[] = ['russia', 'nato', 'nato', 'russia', null];
const RELIEF = 3;
/** Nobody arrives this close to an enemy. */
const QUIET = 150;
/** Support comes sooner than in the game, whose battles are longer. */
const HURRY = 0.5;
/** Pixels around a vehicle that still count as the vehicle. */
const FINGER = 30;
/** Metres that one press of a key drives. */
const STRIDE = 45;
const NEAR = 40;
const FAR = 190;

export class Command {
	mine: Unit[] = [];
	/** Support that the next press calls. */
	armed: SupportId | null = null;
	/** Seconds until each support can be called again. */
	readonly wait: Record<SupportId, number> = { drone: 0, barrage: 0, airstrike: 0 };
	winner: Side | null = null;
	private screen: Screen = { width: 1, height: 1 };
	private readonly focus = new Vector3();
	private yaw = 0.5;
	private tilt = 0;
	private distance = 80;
	private relief = 0;

	constructor(private readonly battle: Battle, private readonly camera: PerspectiveCamera) {}

	begin(screen: Screen) {
		const { battle } = this;
		this.resize(screen);
		battle.scored = true;
		battle.begin(MINE, 0);
		battle.commanders.push(new Commander(battle, MINE, 1));
		for (const side of [battle.sides.nato, battle.sides.russia]) side.tickets = TICKETS;
		battle.points.forEach((point, i) => HELD[i] && battle.give(point, HELD[i]));
		for (const [id, x, z] of AHEAD) battle.spawn(id, battle.onGround({ x, z }), Math.PI);
		for (const id of Object.keys(this.wait) as SupportId[]) this.wait[id] = 0;
		this.armed = null;
		this.winner = null;
		this.yaw = 0.5;
		this.tilt = 0;
		this.distance = screen.width < screen.height ? 105 : 80;
		this.arrive(battle.onGround(START));
		this.focus.copy(this.middle());
	}

	/** Gives the city back to the film. */
	end() {
		const { battle } = this;
		this.mine = [];
		this.armed = null;
		battle.player = null;
		battle.clear();
		battle.rebuild();
		battle.damage.keep();
		battle.scored = false;
	}

	resize(screen: Screen) {
		this.screen = screen;
	}

	// --- Orders

	/** What a press at this pixel means: the called support, an enemy, an own vehicle or the ground. */
	press(x: number, y: number): Order | null {
		if (this.winner || !this.mine.length) return null;
		if (this.armed) {
			const at = this.ground(x, y);
			if (!at || !this.call(this.armed, at)) return null;
			this.armed = null;
			return { kind: 'call', at };
		}
		const unit = this.under(x, y);
		if (unit && unit.side !== MINE) return this.attack(unit);
		if (unit) return this.select(unit);
		const at = this.ground(x, y);
		return at && this.drive(at);
	}

	call(id: SupportId, at: Vector3) {
		const { supports } = this.battle;
		if (this.winner || this.wait[id] > 0 || !supports.allows(MINE, id, at)) return false;
		supports.send(MINE, id, this.battle.onGround(at));
		this.wait[id] = this.full(id);
		return true;
	}

	/** Seconds between two calls of the same support. */
	full(id: SupportId) {
		return SUPPORTS[id].cooldown * HURRY;
	}

	/** Drives to the right and ahead, as the camera sees it. For keys. */
	steer(right: number, ahead: number): Order | null {
		if (this.winner || !this.mine.length) return null;
		const [sin, cos] = [Math.sin(this.yaw), Math.cos(this.yaw)];
		const from = this.middle();
		return this.drive(this.battle.onGround({ x: from.x + (right * cos - ahead * sin) * STRIDE, z: from.z - (right * sin + ahead * cos) * STRIDE }));
	}

	/** Attacks the nearest enemy in sight. For keys. */
	fire(): Order | null {
		const enemy = this.nearestEnemy();
		return enemy && !this.winner ? this.attack(enemy) : null;
	}

	/** Where support goes when no place is pointed at. */
	mark() {
		return this.nearestEnemy()?.position ?? null;
	}

	private led() {
		return this.mine.filter(({ selected }) => selected);
	}

	private drive(at: Vector3): Order {
		const { navigator } = this.battle;
		const led = this.led();
		const limit = this.battle.city.head.play - 20;
		const goal = this.battle.onGround({ x: clamp(at.x, -limit, limit), z: clamp(at.z, -limit, limit) });
		const slots = navigator.formation(goal, led.length, 13);
		for (const unit of led) {
			// The nearest one that is left, so that nobody crosses the way of another.
			slots.sort((a, b) => a.distanceTo(unit.position) - b.distanceTo(unit.position));
			unit.move(slots.shift()!);
		}
		return { kind: 'drive', at: goal };
	}

	private attack(enemy: Unit): Order {
		for (const unit of this.led()) unit.attack(enemy);
		return { kind: 'fire', at: enemy.position.clone() };
	}

	private select(unit: Unit): Order {
		const alone = unit.selected && this.led().length === 1;
		for (const other of this.mine) other.selected = alone || other === unit;
		return { kind: 'select', at: unit.position.clone() };
	}

	private nearestEnemy() {
		const from = this.middle();
		const seen = this.battle.units.filter((unit) => unit.side !== MINE && unit.alive && unit.spotted && this.mine.some((own) => own.weaponFor(unit)));
		return seen.sort((a, b) => a.position.distanceTo(from) - b.position.distanceTo(from))[0] ?? null;
	}

	// --- From pixels to the city and back

	/** The pixel at which a place is seen, or null behind the camera. */
	pixel(at: Vector3) {
		const p = at.clone().project(this.camera);
		return p.z > 1 ? null : { x: ((p.x + 1) / 2) * this.screen.width, y: ((1 - p.y) / 2) * this.screen.height };
	}

	private under(x: number, y: number) {
		let best: Unit | null = null;
		let least = 1;
		const right = new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
		for (const unit of this.battle.units) {
			if (!unit.alive || !unit.spotted || (unit.side === MINE && !unit.led)) continue;
			const at = this.pixel(unit.aimPoint());
			const edge = this.pixel(unit.aimPoint().addScaledVector(right, unit.radius * 1.2));
			if (!at || !edge) continue;
			// Shares of the reach, so that a near vehicle does not hide a far one right under the finger.
			const share = Math.hypot(at.x - x, at.y - y) / Math.max(Math.hypot(edge.x - at.x, edge.y - at.y), FINGER);
			if (share >= least) continue;
			least = share;
			best = unit;
		}
		return best;
	}

	private ground(x: number, y: number) {
		const { camera, screen } = this;
		const from = new Vector3().setFromMatrixPosition(camera.matrixWorld);
		const way = new Vector3((x / screen.width) * 2 - 1, 1 - (y / screen.height) * 2, 0.5).unproject(camera).sub(from).normalize();
		return this.battle.city.meet(from, way, 1200);
	}

	// --- Camera

	/** Turns the camera around the platoon. Both in radians. */
	turn(yaw: number, tilt: number) {
		this.yaw += yaw;
		this.tilt = clamp(this.tilt + tilt, -0.2, 0.5);
	}

	/** Below 1 comes closer. */
	zoom(factor: number) {
		this.distance = clamp(this.distance * factor, NEAR, FAR);
	}

	/** Runs everything that belongs to the visitor and says where the camera is. */
	pose(delta: number): Pose {
		this.tick(delta);
		const { focus, yaw, distance, screen } = this;
		if (this.mine.length) focus.lerp(this.middle(), 1 - Math.exp(-delta * 2.4));
		const tilt = clamp(mix(0.2, 0.8, (distance - NEAR) / (FAR - NEAR)) + this.tilt, 0.1, 1.3);
		const flat = Math.cos(tilt) * distance;
		const eye = new Vector3(focus.x + Math.sin(yaw) * flat, focus.y + Math.sin(tilt) * distance, focus.z + Math.cos(yaw) * flat);
		this.battle.damage.cutAway(eye, focus);
		return compose([eye.x, eye.y, eye.z], [focus.x, focus.y + distance * 0.07, focus.z], screen.width < screen.height ? 58 : 46);
	}

	private middle() {
		const units = this.led();
		return units.reduce((sum, { position }) => sum.add(position), new Vector3()).divideScalar(Math.max(units.length, 1));
	}

	// --- The platoon

	private tick(delta: number) {
		const { battle, wait } = this;
		for (const id of Object.keys(wait) as SupportId[]) wait[id] = Math.max(wait[id] - delta, 0);
		if (battle.over) {
			this.winner ??= battle.sides[MINE].tickets > 0 ? MINE : 'russia';
			this.armed = null;
		}
		const before = this.mine.length;
		this.mine = this.mine.filter(({ alive }) => alive);
		if (this.mine.length && !this.led().length) for (const unit of this.mine) unit.selected = true;
		if (before && !this.mine.length) this.relief = RELIEF;
		if (this.mine.length || this.winner) return;
		this.relief -= delta;
		if (this.relief <= 0) this.arrive(this.haven());
	}

	private arrive(at: Vector3) {
		const slots = this.battle.navigator.formation(at, PLATOON.length, 14);
		this.mine = PLATOON.map((id, i) => {
			const unit = this.battle.spawn(id, slots[i], HEADING);
			unit.led = unit.selected = true;
			return unit;
		});
	}

	/** The nearest safe place on own ground. */
	private haven() {
		const { battle, focus } = this;
		const own = battle.points.filter(({ owner }) => owner === MINE).map(({ position }) => position);
		const quiet = [battle.onGround(START), ...own].filter((place) => battle.units.every((unit) => unit.side === MINE || unit.position.distanceTo(place) > QUIET));
		return quiet.sort((a, b) => a.distanceTo(focus) - b.distanceTo(focus))[0] ?? battle.bases[MINE];
	}
}
