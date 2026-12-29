// Rain and snow: a port of the game's `downpour.gd`. One draw call, and nothing to work out for single drops.
import { BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, type PerspectiveCamera, ShaderMaterial, type IUniform, Vector3, GLSL3 } from 'three';
import { clamp } from './light';
import { falling } from './shaders';

const SPEED = { rain: 62, snow: 6.5 };
const LEAN = { rain: 26, snow: 17 };
const WIND = new Vector3(0.93, 0, 0.36);

export class Downpour {
	readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
	private readonly middle = new Vector3();
	private resting = true;

	constructor(
		private readonly kind: 'rain' | 'snow',
		drops: number,
		shared: Record<string, IUniform>,
	) {
		const geometry = new InstancedBufferGeometry();
		geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
		geometry.setIndex([0, 1, 2, 0, 2, 3]);
		const seeds = new Float32Array(drops * 4).map(() => Math.random());
		geometry.setAttribute('seedIn', new InstancedBufferAttribute(seeds, 4));
		geometry.instanceCount = drops;
		const own = { amount: { value: 0 }, box: { value: 100 }, middleAt: { value: this.middle }, moved: { value: new Vector3() }, fallen: { value: new Vector3() }, way: { value: new Vector3(0, -1, 0) }, flakes: { value: kind === 'snow' } };
		const material = new ShaderMaterial({ glslVersion: GLSL3, vertexShader: falling.vertex, fragmentShader: falling.fragment, uniforms: { ...shared, ...own }, transparent: true, depthWrite: false, side: 2 });
		this.mesh = new Mesh(geometry, material);
		this.mesh.frustumCulled = false;
		this.mesh.visible = false;
		this.mesh.renderOrder = 20;
	}

	/** `distance` is how far the camera is from what it looks at. */
	fall(amount: number, gale: number, delta: number, camera: PerspectiveCamera, distance: number) {
		this.mesh.visible = amount > 0.01;
		if (!this.mesh.visible) {
			this.resting = true;
			return;
		}
		const { uniforms } = this.mesh.material;
		const box = clamp(distance * 0.9, 45, 420);
		const e = camera.matrixWorld.elements;
		const middle = new Vector3(e[12] - e[8] * box * 0.52, e[13] - e[9] * box * 0.52, e[14] - e[10] * box * 0.52);
		const lean = LEAN[this.kind] * (0.12 + gale);
		const velocity = new Vector3(WIND.x * lean, -SPEED[this.kind], WIND.z * lean).multiplyScalar(0.45 + box / 260);
		if (!this.resting) {
			const moved = uniforms.moved.value as Vector3;
			const fallen = uniforms.fallen.value as Vector3;
			for (const axis of ['x', 'y', 'z'] as const) {
				moved[axis] = (((moved[axis] + (middle[axis] - this.middle[axis]) / box) % 1) + 1) % 1;
				fallen[axis] = (fallen[axis] + (velocity[axis] * delta) / box) % 1000;
			}
		}
		this.resting = false;
		this.middle.copy(middle);
		uniforms.amount.value = amount;
		uniforms.box.value = box;
		(uniforms.way.value as Vector3).copy(velocity).normalize();
	}
}
