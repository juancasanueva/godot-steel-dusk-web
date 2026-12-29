// The two vehicles on show: they roll in from both sides, face each other and turn their guns to the pointer.
import { Vector3 } from 'three';
import { UNITS, type UnitId } from './catalog';
import { layout } from './film';
import { approach, wrap } from './rules';
import type { Stage } from './stage';
import { Vehicle, type Model } from './vehicle';

interface Stand {
	x: number;
	z: number;
	/** The way the vehicle looks, as for units: 0 is north. */
	heading: number;
}

/** The quay across the river from the letters. South is on the left. */
const STANDS: Record<'wide' | 'tall', [blue: Stand, red: Stand]> = {
	wide: [{ x: 618, z: -116.5, heading: -0.62 }, { x: 618, z: -138.5, heading: Math.PI + 0.62 }],
	tall: [{ x: 612, z: -112, heading: -0.75 }, { x: 612, z: -128, heading: Math.PI + 0.75 }],
};
const RUN_UP = 26;
const ARRIVAL = 1.5;
/** Radians a second for turrets. */
const TRAVERSE = 0.9;
const HOVER = 5.5;
/** Metres in front of the camera at which the pointer is. */
const POINTER = 20;

export class Show {
	/** Where the visitor points, from -1 to 1 on both axes, or null. */
	pointer: { x: number; y: number } | null = null;
	private cast: { view: Vehicle; air: boolean; stand: Stand }[] = [];
	private layout: 'wide' | 'tall' = 'wide';
	private age = 0;
	private clock = 0;

	constructor(private readonly stage: Stage) {}

	set(blue: Model, red: Model) {
		this.clear();
		this.age = 0;
		this.cast = [blue, red].map((model, i) => {
			const { faction, air = false } = UNITS[model.id as UnitId] as (typeof UNITS)[UnitId] & { air?: boolean };
			return { view: new Vehicle(this.stage, model, faction), air, stand: STANDS[this.layout][i] };
		});
	}

	clear() {
		for (const { view } of this.cast) view.remove();
		this.cast = [];
	}

	fit(shape: number) {
		this.layout = layout(shape);
		this.cast.forEach((actor, i) => (actor.stand = STANDS[this.layout][i]));
	}

	tick(delta: number, seen: boolean) {
		// They wait outside until somebody comes to see them.
		if (seen) this.age += delta;
		else this.age = 0;
		this.clock += delta;
		const left = Math.max(1 - this.age / ARRIVAL, 0);
		const away = RUN_UP * left ** 3;
		const pace = seen ? (RUN_UP * 3 * left ** 2) / ARRIVAL : 0;
		const aim = this.aim();
		this.cast.forEach(({ view, air, stand }, i) => {
			const { group } = view;
			group.visible = seen;
			const sway = Math.sin(this.clock * 0.35 + i * Math.PI) * 0.09;
			const heading = stand.heading + sway;
			const x = stand.x + Math.sin(stand.heading) * away;
			const z = stand.z + Math.cos(stand.heading) * away;
			const lift = air ? HOVER + Math.sin(this.clock * 1.1 + i) * 0.5 + away * 0.5 : 0;
			group.position.set(x, this.stage.city.height(x, z) + lift, z);
			group.rotation.set(air ? -0.05 - away * 0.008 : 0, heading, 0, 'YXZ');
			const rival = this.cast[1 - i].stand;
			const to = aim ?? new Vector3(rival.x, group.position.y + 2, rival.z);
			const wanted = wrap(Math.atan2(group.position.x - to.x, group.position.z - to.z) - heading);
			view.turretYaw = wrap(view.turretYaw + Math.sign(wrap(wanted - view.turretYaw)) * Math.min(Math.abs(wrap(wanted - view.turretYaw)), TRAVERSE * delta));
			view.gunPitch = approach(view.gunPitch, aim ? Math.min(Math.max((to.y - group.position.y - 3) * 0.05, -0.08), 0.35) : 0.04, delta * 0.5);
			view.animate(delta, pace, pace);
		});
	}

	private aim() {
		if (!this.pointer) return null;
		const { camera } = this.stage;
		const from = new Vector3().setFromMatrixPosition(camera.matrixWorld);
		return new Vector3(this.pointer.x, this.pointer.y, 0.5).unproject(camera).sub(from).normalize().multiplyScalar(POINTER).add(from);
	}
}
