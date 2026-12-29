// Every projectile in flight. Direct shots collide with vehicles, buildings and ground on the way. A port of `shells.gd`.
import { CapsuleGeometry, DynamicDrawUsage, InstancedMesh, Matrix4, MeshBasicMaterial, Vector3 } from 'three';
import type { Battle } from './battle';
import { SCALE, type Side, type Weapon } from './catalog';
import { clamp } from './light';
import type { Flyer } from './supports';
import type { Unit } from './unit';

/** A weapon, or what an artillery barrage or a jet drops. */
export type Round = Weapon & {
	/** Height of the arc, when it is not the usual one. */
	arch?: number;
};

export type Target = Unit | Flyer;

interface Shell {
	shooter: Unit | null;
	side: Side;
	round: Round;
	from: Vector3;
	to: Vector3;
	at: Vector3;
	way: Vector3;
	target: Target | null;
	decoyed: boolean;
	age: number;
	travelled: number;
	/** Seconds in the air, for what falls from above. */
	time: number;
	arc: boolean;
	height: number;
	trail: number;
	/** The building that the muzzle stands in. */
	ignore: number;
	show?: Matrix4;
}

const POOL = 90;
const UP = new Vector3(0, 1, 0);
const RIGHT = new Vector3(1, 0, 0);

/** Turns one direction towards another by a share of the angle between them. */
function slerp(from: Vector3, to: Vector3, share: number) {
	const angle = from.angleTo(to);
	const sine = Math.sin(angle);
	if (sine < 1e-4) return from.clone().lerp(to, share).normalize();
	return from.clone().multiplyScalar(Math.sin((1 - share) * angle) / sine).addScaledVector(to, Math.sin(share * angle) / sine).normalize();
}

export class Shells {
	readonly mesh: InstancedMesh;
	private flying: Shell[] = [];

	constructor(private readonly battle: Battle) {
		const material = new MeshBasicMaterial();
		material.color.setRGB(14.9, 4.4, 0.6); // The game's (3.2, 1.9, 0.8), as plain light.
		this.mesh = new InstancedMesh(new CapsuleGeometry(0.16, 0.68, 1, 6), material, POOL);
		this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
		this.mesh.frustumCulled = false;
		this.mesh.count = 0;
	}

	launch(shooter: Unit | null, side: Side, round: Round, from: Vector3, to: Vector3, target: Target | null, decoyed = false) {
		const distance = from.distanceTo(to);
		const way = to.clone().sub(from).normalize();
		if (round.kind === 'sam') way.lerp(UP, 0.55).normalize();
		this.flying.push({
			shooter, side, round, target, decoyed, way,
			from: from.clone(), to: to.clone(), at: from.clone(),
			age: 0, travelled: 0, trail: 0,
			time: Math.max(distance / round.velocity, 0.6),
			arc: round.kind === 'howitzer',
			height: round.arch ?? distance * 0.3,
			ignore: this.battle.city.building(from.x, from.z),
		});
	}

	tick(delta: number) {
		this.flying = this.flying.filter((shell) => {
			shell.age += delta;
			return !(shell.arc ? this.arc(shell) : this.straight(shell, delta));
		});
		let count = 0;
		for (const { show } of this.flying) if (show && count < POOL) this.mesh.setMatrixAt(count++, show);
		this.mesh.count = count;
		this.mesh.instanceMatrix.needsUpdate = true;
	}

	clear() {
		this.flying = [];
		this.mesh.count = 0;
	}

	private arc(shell: Shell) {
		const t = Math.min(shell.age / shell.time, 1);
		const at = shell.from.clone().lerp(shell.to, t);
		at.y += shell.height * 4 * t * (1 - t);
		this.show(shell, at, 3);
		if (t < 1) return false;
		this.battle.burst(shell.to, shell.round, shell.shooter, shell.side);
		return true;
	}

	private straight(shell: Shell, delta: number) {
		const { battle } = this;
		const { round, target } = shell;
		const sam = round.kind === 'sam';
		const missile = sam || round.kind === 'missile';
		if (missile && target?.alive) {
			const aim = target.aimPoint();
			shell.way = slerp(shell.way, aim.clone().sub(shell.at).normalize(), clamp(delta * (sam ? 7.5 : 3.5), 0, 1));
			const gap = shell.at.distanceTo(aim);
			if (sam && shell.decoyed && gap < 60) {
				battle.fx.flares(aim);
				shell.target = null;
			} else if (sam && gap < 8 + round.velocity * delta) {
				battle.intercept(target, round, shell.shooter, shell.side, shell.at, shell.way);
				return true;
			}
		}
		const stretch = round.velocity * delta * (missile ? Math.min(shell.age * 2.5 + 0.3, 1) : 1);
		const steps = Math.ceil(stretch / 2.6);
		for (let s = 0; s < steps; s++) {
			const next = shell.at.clone().addScaledVector(shell.way, stretch / steps);
			if (!sam && this.collide(shell, next)) return true;
			shell.at = next;
		}
		shell.travelled += stretch;
		if (missile) {
			shell.trail -= delta;
			if (shell.trail <= 0) {
				shell.trail = 0.028;
				battle.fx.smoke(shell.at, 0.55, [0.78, 0.72, 0.8], 0.3);
			}
		}
		this.show(shell, shell.at, round.kind === 'autocannon' ? 2 : missile ? 2.6 : 6);
		if (shell.travelled <= round.range * 1.5) return false;
		if (sam) battle.fx.explosion(shell.at, 0.6, false);
		return true;
	}

	private collide({ side, round, shooter, way, travelled, ignore }: Shell, at: Vector3) {
		const { battle } = this;
		const { city } = battle;
		for (const unit of battle.units) {
			if (!unit.alive || unit.side === side) continue;
			const to = unit.aimPoint().sub(at);
			const reach = unit.def.length * 0.36 * SCALE;
			if (Math.abs(to.y) < 3.4 && to.x * to.x + to.z * to.z < reach * reach) {
				battle.strike(unit, round, shooter, side, way, at, travelled);
				return true;
			}
		}
		if (at.y <= city.height(at.x, at.z) + 0.1) {
			battle.miss(at, round);
			return true;
		}
		const id = city.building(at.x, at.z);
		if (id > 0 && id !== ignore && !battle.damage.collapsed.has(id) && at.y < city.buildings[id].ground + city.buildings[id].top) {
			battle.hitBuilding(id, at, round);
			return true;
		}
		return false;
	}

	private show(shell: Shell, at: Vector3, length: number) {
		const way = shell.arc ? at.clone().sub(shell.at) : shell.way.clone();
		shell.at = at;
		if (way.lengthSq() < 0.0001) return;
		way.normalize();
		const side = way.clone().cross(Math.abs(way.y) < 0.95 ? UP : RIGHT).normalize();
		const thick = length > 2 ? 1.7 : 0.8;
		const front = side.clone().cross(way).multiplyScalar(thick);
		shell.show = (shell.show ?? new Matrix4()).makeBasis(side.multiplyScalar(thick), way.multiplyScalar(length), front).setPosition(at);
	}
}
