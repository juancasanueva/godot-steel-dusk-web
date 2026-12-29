// The actors behind the page. Everything here is staged and starts over by itself, so each shot looks good however long the page stays open.
import { Vector3 } from 'three';
import { UNITS, type UnitId } from './catalog';
import type { Battle } from './battle';
import type { Fx } from './fx';
import type { Unit } from './unit';

type Ground = [x: number, z: number];

/** Two tanks on the east bank look at the letters. */
const QUAY: [UnitId, ...Ground, heading: number][] = [['leopard2a7', 624, -130, 1.25], ['m1a2', 607, -143, 1.45]];
/** The column rolls north along the river, and starts again where nobody looks. */
const COLUMN: UnitId[] = ['leopard2a7', 'm1a2', 'bradley', 'leopard2a7', 'leopard2a7', 'm1a2', 'bradley', 'leopard2a7', 'm1a2', 'leopard2a7', 'bradley', 'm1a2', 'leopard2a7', 'leopard2a7', 'm1a2'];
const ROAD = { from: { x: 60, z: 430 }, to: { x: 72, z: -270 }, gap: 46 };
/** The enemy that holds the road ahead. They fall, and others take their place. */
const AMBUSH: [UnitId, ...Ground][] = [['t90m', 14, -22], ['bmp3', 40, -66], ['t90m', 30, -112]];
const NEXT_ENEMY = 9;
/** Houses beside the road that come down one after the other. */
const FALLS = [676, 270, 671, 268];
/** Where the city burns: the nearest roof to each of these. */
const FIRES: Ground[] = [[-83, 40], [-150, 330], [-190, -20], [-250, 190], [-340, 60], [-60, 560], [-420, 380], [-330, -330], [-560, 0], [-230, -470]];
const FIRE_PACE = 0.12;
/** What was hit beside the road before the page came by. */
const EMBERS: Ground[] = [[-6, 10], [28, -62]];

/** Shots by their place in the film. */
const FRONT = 1;
const BATTLE = 2;
const NIGHT = 4.4;

export class Cast {
	private scene: 'quay' | 'column' | null = null;
	private enemies: { unit: Unit | null; wait: number }[] = [];
	private clock = 0;
	private fire = 0;
	private readonly roofs: Vector3[];
	private next = { shells: 3, jets: 6, far: 5, fall: 5 };

	constructor(private readonly battle: Battle, private readonly fx: Fx) {
		const houses = battle.city.buildings.filter(({ top, ground }) => top - ground > 8 && top - ground < 26);
		this.roofs = FIRES.map(([x, z]) => {
			const house = houses.reduce((best, next) => (Math.hypot(next.x - x, next.z - z) < Math.hypot(best.x - x, best.z - z) ? next : best));
			return new Vector3(house.x, house.top + 3, house.z);
		});
	}

	/** Sets the scene for a place in the film. The scenes change behind the map, where nobody can see it. */
	tick(at: number, delta: number) {
		this.clock += delta;
		const scene = at < FRONT ? 'quay' : 'column';
		if (scene !== this.scene) this.set(scene);
		if (scene === 'quay') this.quay();
		else this.column(at, delta);
		this.burn(at, delta);
	}

	/** Starts the scene over at the next picture. */
	reset() {
		this.scene = null;
	}

	private set(scene: 'quay' | 'column') {
		const { battle } = this;
		this.scene = scene;
		battle.clear();
		battle.rebuild();
		this.enemies = [];
		const { clock } = this;
		this.next = { shells: clock + 2, jets: clock + 4, far: clock + 4, fall: clock + 4 };
		if (scene === 'quay') {
			for (const [id, x, z, heading] of QUAY) if (battle.models[id]) battle.spawn(id, battle.onGround({ x, z }), heading);
			return;
		}
		COLUMN.forEach((id, i) => this.roll(id, ROAD.from.z - i * ROAD.gap));
		this.enemies = AMBUSH.map(() => ({ unit: null, wait: 0 }));
	}

	private due(name: keyof Cast['next'], every: number) {
		if (this.clock < this.next[name]) return false;
		this.next[name] = this.clock + every;
		return true;
	}

	private ground(x: number, z: number): Vector3 {
		return this.battle.onGround({ x, z });
	}

	/** Far bombs light up the sky behind the skyline. */
	private quay() {
		if (this.battle.models.f35 && this.due('far', 17)) this.battle.supports.send('nato', 'airstrike', this.ground(-560, 60));
	}

	private roll(id: UnitId, z: number) {
		if (!this.battle.models[id]) return;
		const unit = this.battle.spawn(id, this.ground(ROAD.from.x, z), 0);
		unit.move(this.ground(ROAD.to.x, ROAD.to.z));
	}

	private column(at: number, delta: number) {
		const { battle } = this;
		for (const unit of [...battle.units]) {
			if (unit.side !== 'nato') continue;
			// The film needs its column, whatever hits it.
			unit.health = unit.def.health;
			if (unit.isMoving()) continue;
			unit.remove();
			battle.units.splice(battle.units.indexOf(unit), 1);
			this.roll(unit.id, ROAD.from.z);
		}
		if (Math.abs(at - BATTLE) > 0.95) {
			// Out of sight, the fallen building stands up for the next visit. This drops every search for a way, so all start again.
			if (battle.damage.collapsed.size) this.set('column');
			return;
		}
		this.enemies.forEach((enemy, i) => {
			if (enemy.unit?.alive) return;
			if (enemy.unit) Object.assign(enemy, { unit: null, wait: NEXT_ENEMY });
			enemy.wait -= delta;
			const [id, x, z] = AMBUSH[i];
			if (enemy.wait <= 0 && battle.models[id]) enemy.unit = battle.spawn(id, this.ground(x, z), Math.PI);
		});
		if (Math.abs(at - BATTLE) > 0.6) return;
		if (this.due('shells', 10)) battle.supports.send('russia', 'barrage', this.ground(10, 70));
		if (battle.models.f35 && this.due('jets', 16)) battle.supports.send('nato', 'airstrike', this.ground(20, -100));
		if (battle.damage.collapsed.size < FALLS.length && this.due('fall', 19)) battle.topple(FALLS[battle.damage.collapsed.size]);
	}

	private burn(at: number, delta: number) {
		if (at < BATTLE - 0.6) return;
		this.fire += delta;
		if (this.fire < FIRE_PACE) return;
		this.fire = 0;
		// By night all of the city burns; before that only smoke stands behind the roofs.
		const night = at > NIGHT;
		for (const roof of night ? this.roofs : this.roofs.slice(0, 2)) {
			this.fx.blaze(roof, night ? 15 : 8);
			if (Math.random() < 0.4) this.fx.smoke(new Vector3(roof.x, roof.y + 14, roof.z), night ? 11 : 8, night ? [0.42, 0.24, 0.24] : [0.24, 0.17, 0.22], 11);
		}
		for (const [x, z] of night ? [] : EMBERS) {
			const from = this.ground(x, z);
			this.fx.blaze(from, 5);
			from.y += 6;
			if (Math.random() < 0.6) this.fx.smoke(from, 5, [0.2, 0.15, 0.22], 10);
		}
		if (!night) return;
		const { x, y, z } = this.roofs[Math.floor(Math.random() * this.roofs.length)];
		this.fx.flash(new Vector3(x, y + 8, z), 6, 0.6);
	}
}

/** What each scene needs, the first one first. */
export const FIRST: UnitId[] = QUAY.map(([id]) => id);
export const LATER = [...new Set([...COLUMN, ...AMBUSH.map(([id]) => id)])].filter((id) => !FIRST.includes(id) && id in UNITS);
