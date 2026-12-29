// Health and collapse of every building, a port of `building_damage.gd`. The shader reads it from `city.state`.
import { MathUtils, Vector3 } from 'three';
import type { City } from './city';
import { clamp } from './light';
import { approach } from './rules';

/** Lower roofs only hide things when the camera is close. */
const TALL = 38;

export class Damage {
	readonly collapsed = new Set<number>();
	/** While this is on, hits leave their marks but bring nothing down. */
	spared = false;
	private readonly health = new Map<number, number>();
	private readonly falling = new Map<number, number>();
	/** Buildings between the camera and the action, with the share of them that shows. */
	private readonly cuts = new Map<number, { share: number; wanted: boolean }>();

	constructor(private readonly city: City) {}

	private full(id: number) {
		const { area, top } = this.city.buildings[id];
		return clamp(180 + area * 0.55 + top * 9, 240, 2600);
	}

	/** Returns true when this hit brings the building down. */
	hit(id: number, amount: number) {
		if (id <= 0 || id >= this.city.buildings.length || this.collapsed.has(id)) return false;
		const full = this.full(id);
		const left = Math.max((this.health.get(id) ?? full) - amount, this.spared ? full * 0.4 : -Infinity);
		this.health.set(id, left);
		this.city.hurt(id, 0, clamp(1 - left / full, 0, 1));
		return left <= 0 && this.topple(id);
	}

	/** Brings a building down whatever it can take. Returns false when it lies already. */
	topple(id: number) {
		if (this.collapsed.has(id)) return false;
		this.health.set(id, 0);
		this.collapsed.add(id);
		this.falling.set(id, 0);
		return true;
	}

	/** Puts every building back up as it was built. */
	rebuild() {
		for (const id of this.health.keys()) this.city.hurt(id, 0, 0);
		this.health.clear();
		this.collapsed.clear();
		this.falling.clear();
	}

	tick(delta: number) {
		for (const [id, before] of this.falling) {
			const now = before + delta / 1.7;
			this.city.hurt(id, Math.min(now, 1), 1);
			if (now >= 1) this.falling.delete(id);
			else this.falling.set(id, now);
		}
		for (const [id, cut] of this.cuts) {
			const goal = cut.wanted ? 0 : 1;
			if (cut.share === goal) {
				if (!cut.wanted) this.cuts.delete(id);
				continue;
			}
			cut.share = approach(cut.share, goal, delta * 3.2);
			this.city.raise(id, cut.share);
		}
	}

	/** Lowers tall buildings on the way from the camera to what it looks at, and any building around the camera itself. */
	cutAway(camera: Vector3, focus: Vector3) {
		const wanted = new Set<number>();
		const limit = clamp(MathUtils.mapLinear(camera.distanceTo(focus), 90, 220, 5, TALL), 5, TALL);
		const p = new Vector3();
		for (let i = 0; i < 28; i++) {
			p.lerpVectors(camera, focus, i / 28);
			const id = this.city.building(p.x, p.z);
			if (!id || this.collapsed.has(id)) continue;
			const { ground, top } = this.city.buildings[id];
			if ((top > limit || i < 8) && p.y < ground + top + 3) wanted.add(id);
		}
		this.keep(wanted);
	}

	/** Lets every building stand at full height again. */
	keep(wanted: Set<number> = new Set()) {
		for (const [id, cut] of this.cuts) cut.wanted = wanted.has(id);
		for (const id of wanted) if (!this.cuts.has(id)) this.cuts.set(id, { share: 1, wanted: true });
	}
}
