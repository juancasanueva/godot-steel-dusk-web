// A strategic point with its flag, a port of `capture_point.gd` and `point_marker.gd`.
import { CylinderGeometry, Group, MathUtils, Matrix4, Mesh, PlaneGeometry, Vector3, type ShaderMaterial } from 'three';
import { COLOURS, type Side } from './catalog';
import { Ring } from './fx';
import type { Rgb } from './light';
import { approach } from './rules';
import { flag } from './shaders';
import type { Stage } from './stage';

export const POINT_RADIUS = 34;
const RATE = 0.085;
const MAX_CREW = 3;
const NEUTRAL: Rgb = [0.86, 0.82, 0.92];
/** Cloth, as plain light. */
const CLOTH: Record<Side | 'none', Rgb> = { none: [0.72, 0.68, 0.8], nato: [0.02, 0.16, 0.8], russia: [0.78, 0.04, 0.05] };

export class Marker {
	readonly group = new Group();
	private readonly ring: Ring;
	private readonly cloth: Mesh<PlaneGeometry, ShaderMaterial>;

	constructor(stage: Stage, at: { x: number; z: number }, radius: number) {
		const { city } = stage;
		this.group.position.copy(city.onGround(at));
		this.ring = new Ring(stage, 1, radius, [0.9, 0.86, 0.95]);
		const up = city.normal(at.x, at.z);
		const right = new Vector3(1, 0, 0).addScaledVector(up, -up.x).normalize();
		this.ring.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(right, up, right.clone().cross(up)));
		this.ring.position.y = 0.5;
		this.ring.rival = NEUTRAL;
		const pole = new Mesh(new CylinderGeometry(0.16, 0.26, 17, 8), stage.material(flag, { paint: { value: [0.71, 0.64, 0.79] }, cloth: { value: 0 } }));
		pole.position.y = 8.5;
		const plane = new PlaneGeometry(7.2, 4.4, 14, 3);
		plane.translate(3.6, 0, 0);
		this.cloth = new Mesh(plane, stage.material(flag, { paint: { value: CLOTH.none }, cloth: { value: 1 } }, { side: 2 }));
		this.group.add(this.ring, pole, this.cloth);
		this.show(null, null, 0);
	}

	show(owner: Side | null, taking: Side | null, progress: number) {
		const side = owner ?? taking;
		this.ring.colour = side ? COLOURS[side] : NEUTRAL;
		this.ring.progress = progress;
		this.cloth.material.uniforms.paint.value = CLOTH[side ?? 'none'];
		this.cloth.position.y = MathUtils.lerp(4, 14.4, side ? progress : 0);
	}
}

export class Point {
	owner: Side | null = null;
	/** The side that the progress belongs to. */
	taking: Side | null = null;
	progress = 0;
	contested = false;

	constructor(
		readonly letter: string,
		readonly name: string,
		readonly position: Vector3,
	) {}

	/** Takes the living units of each side. Returns who owns it now, if that has just changed. */
	advance(present: Record<Side, number>, delta: number): Side | 'neutral' | null {
		this.contested = present.nato > 0 && present.russia > 0;
		if (this.contested) return null;
		const side: Side | null = present.nato > 0 ? 'nato' : present.russia > 0 ? 'russia' : null;
		if (!side) {
			this.progress = approach(this.progress, this.owner ? 1 : 0, RATE * 0.5 * delta);
			return null;
		}
		const pace = RATE * (0.55 + 0.45 * Math.min(present[side], MAX_CREW)) * delta;
		if (this.owner === side) {
			this.taking = side;
			this.progress = Math.min(this.progress + pace, 1);
			return null;
		}
		if (this.owner) {
			this.progress -= pace * 1.4;
			if (this.progress > 0) return null;
			this.progress = 0;
			this.owner = null;
			this.taking = side;
			return 'neutral';
		}
		if (this.taking !== side && this.progress > 0) {
			this.progress = Math.max(this.progress - pace * 1.4, 0);
			return null;
		}
		this.taking = side;
		this.progress += pace;
		if (this.progress < 1) return null;
		this.progress = 1;
		this.owner = side;
		return side;
	}
}
