// Plays one side: buys vehicles, sends groups to points, calls support and pulls damaged vehicles back. A port of `commander.gd`.
import { Vector3 } from 'three';
import type { Battle } from './battle';
import { UNITS, opponent, roster, type Side, type UnitDef, type UnitId } from './catalog';
import { clamp } from './light';
import { POINT_RADIUS, type Point } from './point';
import { between } from './rules';
import type { Unit } from './unit';

const LEVELS = [
	{ think: 4, income: 0.75, retreat: false, supports: 0.15 },
	{ think: 2.4, income: 1, retreat: true, supports: 0.5 },
	{ think: 1.4, income: 1.3, retreat: true, supports: 1 },
];
const MIX: Record<UnitDef['role'], number> = { scout: 1, ifv: 3, mbt: 5, heavy: 2.6, artillery: 1.6, sam: 0.35, helicopter: 1.8 };

export class Commander {
	private wait = 2;
	private saving: UnitId | null = null;
	/** The point each unit was sent to. */
	private readonly missions = new Map<Unit, number>();
	private readonly level: (typeof LEVELS)[number];

	constructor(
		private readonly battle: Battle,
		readonly side: Side,
		difficulty: number,
	) {
		this.level = LEVELS[clamp(difficulty, 0, 2)];
		battle.sides[side].incomeFactor = this.level.income;
	}

	tick(delta: number) {
		this.wait -= delta;
		if (this.wait > 0) return;
		this.wait = this.level.think * between(0.8, 1.2);
		this.buy();
		this.command();
		if (Math.random() < this.level.supports) this.support();
	}

	private buy() {
		this.saving ??= this.nextPurchase();
		if (!this.battle.canDeploy(this.saving)) return;
		this.battle.deploy(this.saving);
		this.saving = null;
	}

	private nextPurchase() {
		const count = (mine: boolean, role: UnitDef['role']) => this.battle.units.filter((unit) => (unit.side === this.side) === mine && unit.def.role === role).length;
		let best = roster(this.side)[0];
		let most = -Infinity;
		for (const id of roster(this.side)) {
			const { role } = UNITS[id];
			let want = MIX[role];
			if (role === 'sam') want += count(false, 'helicopter') * 2.4;
			else if (role === 'helicopter') want /= 1 + count(false, 'sam') * 1.3;
			const need = (want / (count(true, role) + 0.7)) * between(0.7, 1.3);
			if (need <= most) continue;
			most = need;
			best = id;
		}
		return best;
	}

	private command() {
		const { battle, level, missions, side } = this;
		const base = battle.bases[side];
		const idle: Unit[] = [];
		const load = battle.points.map(() => 0);
		for (const unit of missions.keys()) if (!unit.alive) missions.delete(unit);
		for (const unit of battle.units) {
			if (unit.side !== side || unit.led) continue;
			const share = unit.health / unit.def.health;
			const home = battle.isFriendlyGround(unit);
			if (level.retreat && share < (unit.airborne ? 0.45 : 0.28) && !home) {
				missions.delete(unit);
				const slots = battle.navigator.formation(base, 9, 13);
				unit.move(slots[Math.floor(Math.random() * slots.length)]);
				continue;
			}
			// Damaged ones on friendly ground stay for repairs.
			if (level.retreat && share < 0.7 && home && !unit.target) continue;
			if (unit.airborne) {
				this.hunt(unit);
				continue;
			}
			const mission = missions.get(unit);
			if (mission !== undefined && unit.isMoving() && this.needsUs(battle.points[mission])) load[mission]++;
			else if (!unit.target || mission === undefined) idle.push(unit);
		}
		for (const unit of idle) {
			const pick = this.choosePoint(unit, load);
			if (pick < 0) continue;
			load[pick]++;
			const point = battle.points[pick];
			if (missions.get(unit) === pick && unit.position.distanceTo(point.position) < POINT_RADIUS) continue;
			missions.set(unit, pick);
			const { role } = unit.def;
			const goal = point.position.clone();
			if (role === 'artillery' || role === 'sam') goal.lerp(base, clamp((role === 'artillery' ? 210 : 75) / Math.max(goal.distanceTo(base), 1), 0, 1));
			const slots = battle.navigator.formation(goal, 8, 12);
			unit.move(slots[load[pick] % slots.length], role !== 'scout');
		}
	}

	/** Helicopters look for something worth a missile and keep away from air defences. */
	private hunt(unit: Unit) {
		const { battle, side } = this;
		if (unit.target || (unit.isMoving() && Math.random() < 0.6)) return;
		const seen = battle.units.filter((enemy) => enemy.side !== side && battle.sees(side, enemy));
		let best: Unit | null = null;
		let most = 0;
		for (const enemy of seen) {
			if (enemy.airborne) continue;
			let score = enemy.def.cost / (120 + unit.position.distanceTo(enemy.position));
			for (const guard of seen) if (guard.def.radar && guard.position.distanceTo(enemy.position) < 260) score *= 0.35;
			if (score <= most) continue;
			most = score;
			best = enemy;
		}
		if (best) unit.move(best.position, true);
		else {
			const { position } = battle.points[this.choosePoint(unit, battle.points.map(() => 0))];
			unit.move(position.clone().add(new Vector3(between(-60, 60), 0, between(-60, 60))), true);
		}
	}

	private needsUs(point: Point) {
		return point.owner !== this.side || point.progress < 1 || point.contested;
	}

	private choosePoint(unit: Unit, load: number[]) {
		const { battle, side } = this;
		const heavy = unit.def.role === 'heavy' || unit.def.role === 'mbt';
		let best = -1;
		let least = Infinity;
		battle.points.forEach((point, i) => {
			let score = unit.position.distanceTo(point.position) + load[i] * 130;
			if (!this.needsUs(point)) score += 420 - point.position.distanceTo(battle.bases[side]) * 0.35;
			if (point.owner === opponent(side)) score -= 90;
			score += this.threat(point.position) * (heavy ? 45 : 110);
			score *= between(0.88, 1.12);
			if (score >= least) return;
			least = score;
			best = i;
		});
		return best;
	}

	private threat(at: Vector3) {
		const { battle, side } = this;
		return battle.units.filter((enemy) => enemy.side !== side && battle.sees(side, enemy) && enemy.position.distanceTo(at) < 130).length;
	}

	private support() {
		const { battle, side } = this;
		const { supports } = battle;
		let best: Unit | null = null;
		let crowd = 1;
		for (const enemy of battle.units) {
			if (enemy.side === side || !battle.sees(side, enemy) || enemy.speed > 5 || !supports.allows(side, 'airstrike', enemy.position)) continue;
			let near = 0;
			for (const other of battle.units) if (other.position.distanceTo(enemy.position) < 34) near += other.side !== side ? 1 : -2;
			if (near <= crowd) continue;
			crowd = near;
			best = enemy;
		}
		if (!best) return;
		if (crowd >= 3 && supports.canCall(side, 'airstrike')) supports.callIn(side, 'airstrike', best.position);
		else if (supports.canCall(side, 'barrage')) supports.callIn(side, 'barrage', best.position);
	}
}
