// The name of the game as floodlit letters in the skyline, each as tall as the towers of the cathedral.
import { Group, Mesh, Sphere, Vector3, type ShaderMaterial } from 'three';
import { FAR_SHADOW, NEAR_SHADOW, shape } from './city';
import { layout } from './film';
import type { Pack } from './pack';
import { casters, letter } from './shaders';
import type { Stage } from './stage';

export interface TitleHead {
	step: number;
	/** One for each letter: the word it belongs to, and how far into the word it stands, with capitals one metre high. */
	letters: { line: number; letter: string; x: number; box: [number[], number[]] }[];
}

/** Metres. The words stand on both sides of the cathedral, or on top of each other for an upright screen. */
const LAYOUTS = {
	wide: { high: 118, foot: 40, x: -372, words: [{ z: 372, up: 0 }, { z: -275, up: 0 }] },
	tall: { high: 62, foot: 24, x: -120, words: [{ z: 0, up: 1.16 }, { z: 0, up: 0 }] },
};

export class Title {
	readonly group = new Group();
	private readonly material: ShaderMaterial;
	private readonly meshes: { mesh: Mesh; line: number; x: number }[];
	private layout?: keyof typeof LAYOUTS;

	constructor(private readonly stage: Stage, pack: Pack<TitleHead>) {
		const { step, letters } = pack.head;
		this.material = stage.material(letter, { glow: { value: 1.3 }, foot: { value: 0 }, paint: { value: new Vector3(1, 0.74, 0.5) } });
		const shadow = stage.shadowMaterial(casters.city);
		this.meshes = letters.map(({ line, x, box: [low, high] }, id) => {
			const geometry = shape(pack, id);
			const middle = new Vector3(...low).add(new Vector3(...high)).multiplyScalar(step / 2);
			geometry.boundingSphere = new Sphere(middle, new Vector3(...high).multiplyScalar(step).distanceTo(middle));
			const mesh = new Mesh(geometry, this.material);
			mesh.scale.setScalar(1 / step);
			mesh.userData.shadow = shadow;
			mesh.layers.enable(NEAR_SHADOW);
			mesh.layers.enable(FAR_SHADOW);
			this.group.add(mesh);
			return { mesh, line, x };
		});
		// They face the river, in the east.
		this.group.rotation.y = Math.PI / 2;
		stage.add(this.group);
	}

	/** Puts the letters where a screen of this shape can hold both words. */
	fit(shape: number) {
		const kind = layout(shape);
		if (kind === this.layout) return;
		this.layout = kind;
		const { high, foot, x: east, words } = LAYOUTS[kind];
		this.material.uniforms.foot.value = foot;
		this.group.position.set(east, foot, 0);
		this.group.scale.setScalar(high);
		for (const { mesh, line, x } of this.meshes) mesh.position.set(x - words[line].z / high, words[line].up, 0);
		this.stage.city.stale = true;
	}
}
