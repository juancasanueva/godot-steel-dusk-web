// Lights and draws the world: a port of the game's `dusk.gd` and of what Godot's renderer does around it.
import {
	BufferAttribute, BufferGeometry, DataTexture, DepthTexture, DoubleSide, GLSL3, HalfFloatType, type IUniform, LessEqualCompare, LessEqualDepth, LinearFilter, LinearMipmapLinearFilter,
	Matrix4, Mesh, NearestFilter, NoBlending, AdditiveBlending, NoColorSpace, NoToneMapping, Object3D, OrthographicCamera, PerspectiveCamera, Plane, RedFormat, RepeatWrapping, RGFormat, Scene, ShaderMaterial, type ShaderMaterialParameters,
	Texture, UnsignedByteType, UnsignedIntType, Vector2, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { City, FAR_SHADOW, NEAR_SHADOW, type CityHead } from './city';
import { Downpour } from './downpour';
import { clamp, lookOf, mix, type Look, type Rgb, type Sky } from './light';
import type { Pack } from './pack';
import { Props, type PropHead } from './props';
import * as source from './shaders';

export interface Quality {
	/** Most pixels of the picture for each pixel of the page. */
	ratio: number;
	samples: number;
	shadow: number;
	drops: number;
	detail: number;
	/** Whether the river mirrors the city. */
	mirror: boolean;
}

export const QUALITY = {
	high: { ratio: 2, samples: 4, shadow: 2048, drops: 7000, detail: 1, mirror: true },
	middle: { ratio: 1.5, samples: 4, shadow: 2048, drops: 3600, detail: 0.8, mirror: true },
	low: { ratio: 1, samples: 2, shadow: 1024, drops: 1500, detail: 0.55, mirror: false },
} satisfies Record<string, Quality>;

const FLASH: Rgb = [0.72, 0.78, 1];
/** Metres from the middle of the map that the far shadow map covers. */
const FAR_REACH = 1000;
const LEVELS = 6;

const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toward = (from: Rgb, to: Rgb, share: number): Rgb => [mix(from[0], to[0], share), mix(from[1], to[1], share), mix(from[2], to[2], share)];
const put = (into: Vector3, [r, g, b]: Rgb, by = 1) => into.set(linear(r) * by, linear(g) * by, linear(b) * by);

/** Soft noise that repeats at its sides, like the game's own texture. */
function noise(size = 256) {
	let seed = 7;
	const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
	const sum = new Float32Array(size * size);
	for (let octave = 0; octave < 4; octave++) {
		const cells = 5 << octave;
		const ways = Array.from({ length: cells * cells }, () => random() * Math.PI * 2).map((a) => [Math.cos(a), Math.sin(a)]);
		for (let y = 0; y < size; y++)
			for (let x = 0; x < size; x++) {
				const u = (x / size) * cells;
				const v = (y / size) * cells;
				const i = Math.floor(u);
				const j = Math.floor(v);
				const a = u - i;
				const b = v - j;
				const corner = (di: number, dj: number) => {
					const [gx, gy] = ways[((j + dj) % cells) * cells + ((i + di) % cells)];
					return gx * (a - di) + gy * (b - dj);
				};
				const sa = a * a * a * (a * (a * 6 - 15) + 10);
				const sb = b * b * b * (b * (b * 6 - 15) + 10);
				sum[y * size + x] += mix(mix(corner(0, 0), corner(1, 0), sa), mix(corner(0, 1), corner(1, 1), sa), sb) / (1 << octave);
			}
	}
	let low = Infinity;
	let high = -Infinity;
	for (const value of sum) [low, high] = [Math.min(low, value), Math.max(high, value)];
	const texture = new DataTexture(Uint8Array.from(sum, (value) => ((value - low) / (high - low)) * 255), size, size, RedFormat, UnsignedByteType);
	texture.wrapS = texture.wrapT = RepeatWrapping;
	texture.magFilter = LinearFilter;
	texture.minFilter = LinearMipmapLinearFilter;
	texture.generateMipmaps = true;
	texture.anisotropy = 4;
	texture.needsUpdate = true;
	return texture;
}

async function picture(url: string) {
	const answer = await fetch(url);
	if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
	const image = await createImageBitmap(await answer.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
	const texture = new Texture(image);
	texture.format = RGFormat;
	texture.colorSpace = NoColorSpace;
	texture.generateMipmaps = false;
	texture.minFilter = texture.magFilter = LinearFilter;
	texture.flipY = false;
	texture.needsUpdate = true;
	return texture;
}

/** One triangle that covers the whole picture. */
function cover(material: ShaderMaterial) {
	const geometry = new BufferGeometry();
	geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
	const mesh = new Mesh(geometry, material);
	mesh.frustumCulled = false;
	return mesh;
}

class Shadow {
	readonly target: WebGLRenderTarget;
	readonly camera = new OrthographicCamera(-1, 1, 1, -1, 1, 1700);
	readonly matrix = new Matrix4();
	private readonly bias = new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

	constructor(readonly size: number, layer: number) {
		const depth = new DepthTexture(size, size, UnsignedIntType);
		depth.compareFunction = LessEqualCompare;
		depth.minFilter = depth.magFilter = LinearFilter;
		this.target = new WebGLRenderTarget(size, size, { depthTexture: depth, format: RedFormat, type: UnsignedByteType, minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false });
		this.camera.layers.set(layer);
	}

	/** Covers a square of `reach` metres around a place, moved in steps of whole texels so its edges do not crawl. */
	aim(at: Vector3, way: Vector3, reach: number) {
		const { camera } = this;
		camera.left = camera.bottom = -reach;
		camera.right = camera.top = reach;
		camera.position.set(0, 0, 0);
		camera.up.set(0, 1, 0);
		camera.lookAt(-way.x, -way.y, -way.z);
		camera.updateMatrixWorld();
		const local = at.clone().applyMatrix4(camera.matrixWorldInverse);
		const texel = (reach * 2) / this.size;
		local.x = Math.round(local.x / texel) * texel;
		local.y = Math.round(local.y / texel) * texel;
		camera.position.copy(local.applyMatrix4(camera.matrixWorld)).addScaledVector(way, 850);
		camera.updateMatrixWorld();
		camera.updateProjectionMatrix();
		this.matrix.copy(this.bias).multiply(camera.projectionMatrix).multiply(camera.matrixWorldInverse);
		return texel;
	}
}

export class Stage {
	readonly renderer: WebGLRenderer;
	readonly scene = new Scene();
	readonly camera = new PerspectiveCamera(38, 16 / 9, 2, 5200);
	/** Uniforms that every material of the world shares. */
	readonly shared: Record<string, IUniform>;
	/** Meshes that throw a shadow; each has its shadow material in `userData.shadow`. */
	readonly casters: Mesh[] = [];
	readonly sunWay = new Vector3(0, 1, 0);
	city!: City;
	props!: Props;
	look!: Look;
	quality: Quality;
	/** Metres from the camera to what it looks at. */
	distance = 190;
	/** Lightning, 0 to 1. Fades by itself. */
	bolt = 0;
	/** 1 is a black picture. */
	dark = 0;
	vignette = 0.34;
	time = 0;

	private readonly rain: Downpour;
	private readonly snow: Downpour;
	private readonly near: Shadow;
	private readonly far: Shadow;
	private readonly skyPaint: ShaderMaterial;
	private readonly drift = new Vector2();
	private readonly mirror = new WebGLRenderTarget(2, 2, { type: HalfFloatType, generateMipmaps: false });
	private readonly under = new PerspectiveCamera();
	private readonly mirrored = { mirror: { value: this.mirror.texture as Texture | null }, mirrorMatrix: { value: new Matrix4() }, mirrorPower: { value: 0 } };
	private water: Mesh[] = [];
	private readonly sunFar = new Vector3();
	private frames = 0;
	private picture!: WebGLRenderTarget;
	private levels: WebGLRenderTarget[] = [];
	private readonly down: ShaderMaterial;
	private readonly up: ShaderMaterial;
	private readonly last: ShaderMaterial;
	private readonly lens = new Scene();
	private readonly sheet: Mesh<BufferGeometry, ShaderMaterial>;
	private readonly flat = new OrthographicCamera();
	private readonly size = new Vector2(1, 1);
	private scale = 1;

	constructor(readonly canvas: HTMLCanvasElement, quality: Quality) {
		this.quality = quality;
		this.renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
		this.renderer.toneMapping = NoToneMapping;
		this.renderer.autoClear = false;
		this.renderer.info.autoReset = false;
		this.near = new Shadow(quality.shadow, NEAR_SHADOW);
		this.far = new Shadow(quality.shadow, FAR_SHADOW);
		const colour = () => ({ value: new Vector3() });
		const number = (value = 0) => ({ value });
		this.shared = {
			lampNear: { value: null }, lampFar: { value: null }, noiseMap: { value: noise() }, buildingState: { value: null },
			shadowNear: { value: this.near.target.depthTexture }, shadowFar: { value: this.far.target.depthTexture },
			shadowNearMatrix: { value: this.near.matrix }, shadowFarMatrix: { value: this.far.matrix }, shadowTexel: { value: new Vector3(1 / quality.shadow, 0.1, 1) },
			mapPlay: number(768), mapHalf: number(1792), lampPower: number(1), daylight: number(), windowLight: number(1), wetGround: number(), snowCover: number(), rainfall: number(), gale: number(), mist: number(),
			cloudPatches: number(), cloudDrift: { value: this.drift }, skyLight: colour(), hazeLight: colour(), airLight: colour(), sunWay: { value: this.sunWay }, sunLight: colour(), ambientLight: colour(), shade: number(),
			fogRange: { value: new Vector2(260, 2300) }, eye: colour(), time: number(),
			flashAt: { value: Array.from({ length: source.FLASHES }, () => new Vector4(0, 0, 0, 1)) }, flashLight: { value: Array.from({ length: source.FLASHES }, () => new Vector3()) },
		};
		this.skyPaint = this.material(source.sky, { unproject: { value: new Matrix4() }, top: colour(), middle: colour(), horizon: colour(), stars: number(), clouds: number(), bolt: number() }, { depthWrite: false, depthFunc: LessEqualDepth });
		const dome = cover(this.skyPaint);
		dome.renderOrder = 5;
		this.scene.add(dome);
		this.rain = new Downpour('rain', quality.drops, this.shared);
		this.snow = new Downpour('snow', quality.drops, this.shared);
		this.scene.add(this.rain.mesh, this.snow.mesh);

		const pass = (fragment: string, uniforms: Record<string, IUniform>, more: ShaderMaterialParameters = {}) =>
			new ShaderMaterial({ glslVersion: GLSL3, vertexShader: source.post.vertex, fragmentShader: fragment, uniforms, depthTest: false, depthWrite: false, blending: NoBlending, ...more });
		const texel = () => ({ value: new Vector2() });
		this.down = pass(source.post.down, { from: { value: null }, texel: texel(), threshold: number() });
		this.up = pass(source.post.up, { from: { value: null }, texel: texel() }, { blending: AdditiveBlending, transparent: true });
		this.last = pass(source.post.last, { from: { value: null }, glow: { value: null }, screen: texel(), glowPower: number(0.55), dark: number(), vignette: number(), time: number() });
		this.sheet = cover(this.last);
		this.lens.add(this.sheet);
	}

	/** A material for this world. Its shared uniforms are the very same objects everywhere. */
	material({ vertex, fragment }: { vertex: string; fragment: string }, own: Record<string, IUniform> = {}, more: ShaderMaterialParameters = {}) {
		return new ShaderMaterial({ glslVersion: GLSL3, vertexShader: vertex, fragmentShader: fragment, uniforms: { ...this.shared, ...own }, ...more });
	}

	/** What an object looks like to the shadow maps: only its depth counts. */
	shadowMaterial(vertex: string, own: Record<string, IUniform> = {}) {
		return this.material({ vertex, fragment: source.casters.fragment }, own, { colorWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 3 });
	}

	/** Adds an object and everything in it that throws a shadow. */
	add(object: Object3D, parent: Object3D = this.scene) {
		parent.add(object);
		object.traverse((part) => {
			if (part instanceof Mesh && part.userData.shadow) this.casters.push(part);
		});
	}

	async build(city: Pack<CityHead>, models: Pack<PropHead>, lights: [string, string], from: { x: number; z: number }, rest: () => Promise<void>, done?: (share: number) => void) {
		const { shared } = this;
		this.city = new City(city);
		shared.mapPlay.value = city.head.play;
		shared.mapHalf.value = city.head.half;
		shared.buildingState.value = this.city.state;
		const [inside, outside] = await Promise.all(lights.map(picture));
		shared.lampNear.value = inside;
		this.city.keepLamps(inside.image as ImageBitmap);
		shared.lampFar.value = outside;
		let water!: ShaderMaterial;
		const plain = this.shadowMaterial(source.casters.city);
		await this.city.build(
			{ ground: this.material(source.ground), building: this.material(source.building), water: (water = this.material(source.water, this.mirrored)), groundShadow: plain, buildingShadow: this.shadowMaterial(source.casters.building) },
			from, rest, done,
		);
		this.water = this.city.group.children.filter((part): part is Mesh => part instanceof Mesh && part.material === water);
		this.add(this.city.group);
		const soft = { sway: { value: 1 }, lampGain: { value: 3.4 } };
		const hard = { sway: { value: 0 }, lampGain: { value: 2.2 } };
		this.props = new Props(city, models, { soft: this.material(source.prop, soft), hard: this.material(source.prop, hard), softShadow: this.shadowMaterial(source.casters.prop, soft), hardShadow: this.shadowMaterial(source.casters.prop, hard) });
		this.props.detail = this.quality.detail;
		this.add(this.props.group);
	}

	/** Fits the picture to the page. `scale` below 1 draws fewer pixels, for slow machines. */
	resize(width: number, height: number, scale = this.scale) {
		this.scale = scale;
		const ratio = Math.min(window.devicePixelRatio || 1, this.quality.ratio) * scale;
		this.renderer.setPixelRatio(ratio);
		this.renderer.setSize(width, height, false);
		this.renderer.getDrawingBufferSize(this.size);
		const { x, y } = this.size;
		this.camera.aspect = width / height;
		this.camera.updateProjectionMatrix();
		this.picture?.dispose();
		this.picture = new WebGLRenderTarget(x, y, { type: HalfFloatType, samples: this.quality.samples, generateMipmaps: false, resolveDepthBuffer: false });
		for (const level of this.levels) level.dispose();
		this.levels = Array.from({ length: LEVELS }, (_, i) => new WebGLRenderTarget(Math.max(x >> (i + 1), 2), Math.max(y >> (i + 1), 2), { type: HalfFloatType, depthBuffer: false, generateMipmaps: false }));
		this.last.uniforms.screen.value.copy(this.size);
		this.mirror.setSize(Math.max(x >> 1, 2), Math.max(y >> 1, 2));
	}

	/** Lights the world for this sky. */
	light(sky: Sky, delta: number) {
		const look = (this.look = lookOf(sky));
		const { shared, skyPaint, sunWay } = this;
		this.bolt = Math.max(this.bolt - delta * 2.6, 0);
		const { bolt } = this;
		const pace = (0.35 + sky.wind * 2.2) * delta;
		this.drift.x += 0.0042 * pace;
		this.drift.y += 0.0016 * pace;
		const pitch = (look.pitch * Math.PI) / 180;
		const yaw = (look.yaw * Math.PI) / 180;
		sunWay.set(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
		put(shared.sunLight.value, toward(look.sun, FLASH, bolt), look.power + bolt * 1.5);
		shared.shade.value = Math.max(look.shade, bolt * 0.8);
		put(shared.ambientLight.value, toward(look.ambient, FLASH, bolt * 0.6), look.ambientPower * (1 + bolt * 0.8));
		put(shared.hazeLight.value, toward(look.haze, FLASH, bolt * 0.35));
		put(shared.skyLight.value, look.middle);
		put(shared.airLight.value, toward(look.air, [1.2, 1.25, 1.4], bolt));
		shared.fogRange.value.set(mix(260, this.distance * 0.75, look.thickness), mix(2300, this.distance * 1.3 + 380, look.thickness));
		const values = { lampPower: look.lamps, daylight: look.day, windowLight: look.windows, wetGround: look.wet, snowCover: look.cover, rainfall: sky.rain, gale: look.gale, mist: look.mist, cloudPatches: look.patches };
		for (const [name, value] of Object.entries(values)) shared[name].value = value;
		for (const name of ['top', 'middle', 'horizon'] as const) put(skyPaint.uniforms[name].value, look[name]);
		skyPaint.uniforms.stars.value = look.stars;
		skyPaint.uniforms.clouds.value = look.clouds;
		skyPaint.uniforms.bolt.value = bolt;
		this.rain.fall(sky.rain, look.gale, delta, this.camera, this.distance);
		this.snow.fall(sky.snow, look.gale, delta, this.camera, this.distance);
	}

	private shadows() {
		const { shared, near, far, city, casters, renderer, scene } = this;
		if (this.look.shade < 0.01) return;
		const texel = shared.shadowTexel.value as Vector3;
		const way = this.camera.getWorldDirection(new Vector3());
		const reach = clamp(this.distance * 1.15, 70, 420);
		const level = new Vector3(way.x, 0, way.z).normalize();
		const middle = this.camera.position.clone().addScaledVector(level, Math.min(this.distance * Math.hypot(way.x, way.z) + reach * 0.1, reach * 0.95 + 40));
		middle.y = city.height(middle.x, middle.z);
		texel.y = near.aim(middle, this.sunWay, reach);
		const moved = this.sunFar.distanceTo(this.sunWay);
		// The far map holds the whole city, so it is only drawn again when something in it has changed.
		const again = moved > 0.06 || ((city.stale || moved > 1e-4) && this.frames % 6 === 0);
		if (again) {
			texel.z = far.aim(new Vector3(), this.sunWay, FAR_REACH);
			this.sunFar.copy(this.sunWay);
			city.stale = false;
		}
		const paints = casters.map((mesh) => mesh.material);
		for (const mesh of casters) mesh.material = mesh.userData.shadow;
		// A map cannot be read while it is being drawn.
		const [readNear, readFar] = [shared.shadowNear.value, shared.shadowFar.value];
		shared.shadowNear.value = shared.shadowFar.value = null;
		for (const map of again ? [near, far] : [near]) {
			renderer.setRenderTarget(map.target);
			renderer.clear();
			renderer.render(scene, map.camera);
		}
		shared.shadowNear.value = readNear;
		shared.shadowFar.value = readFar;
		casters.forEach((mesh, i) => (mesh.material = paints[i]));
	}

	/** Draws the world upside down for the water, if the camera is low enough to see it there. */
	private reflect() {
		const { camera, under, mirrored, renderer, skyPaint } = this;
		const level = this.city.head.water;
		const high = camera.position.y - level;
		const power = this.quality.mirror && this.water.length ? clamp((190 - high) / 90, 0, 1) : 0;
		mirrored.mirrorPower.value = power;
		if (!power) return;
		const flip = (v: Vector3) => ((v.y = -v.y), v);
		const way = flip(camera.getWorldDirection(new Vector3()));
		under.position.set(camera.position.x, level - high, camera.position.z);
		under.up.copy(flip(new Vector3(0, 1, 0).applyQuaternion(camera.quaternion)));
		under.lookAt(way.add(under.position));
		under.updateMatrixWorld();
		under.projectionMatrix.copy(camera.projectionMatrix);
		mirrored.mirrorMatrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(under.projectionMatrix).multiply(under.matrixWorldInverse);
		const unproject = skyPaint.uniforms.unproject.value as Matrix4;
		const kept = unproject.clone();
		unproject.copy(under.matrixWorld).multiply(camera.projectionMatrixInverse);
		// Tilt the near plane onto the water, so that nothing below it shows.
		const plane = new Plane(new Vector3(0, 1, 0), -level - 0.05).applyMatrix4(under.matrixWorldInverse);
		const cut = new Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
		const e = under.projectionMatrix.elements;
		const q = new Vector4((Math.sign(cut.x) + e[8]) / e[0], (Math.sign(cut.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
		cut.multiplyScalar(2 / cut.dot(q));
		[e[2], e[6], e[10], e[14]] = [cut.x, cut.y, cut.z + 1, cut.w];
		const eye = (this.shared.eye.value as Vector3).clone();
		this.shared.eye.value.copy(under.position);
		const hidden = [...this.water, this.rain.mesh, this.snow.mesh].filter((mesh) => mesh.visible);
		for (const mesh of hidden) mesh.visible = false;
		renderer.setRenderTarget(this.mirror);
		renderer.clear();
		renderer.render(this.scene, under);
		for (const mesh of hidden) mesh.visible = true;
		this.shared.eye.value.copy(eye);
		unproject.copy(kept);
	}

	private pass(material: ShaderMaterial, to: WebGLRenderTarget | null) {
		this.sheet.material = material;
		this.renderer.setRenderTarget(to);
		this.renderer.render(this.lens, this.flat);
	}

	draw(delta: number) {
		const { renderer, camera, shared, levels, down, up, last } = this;
		this.time += delta;
		this.frames++;
		renderer.info.reset();
		shared.time.value = this.time;
		camera.updateMatrixWorld();
		(shared.eye.value as Vector3).setFromMatrixPosition(camera.matrixWorld);
		(this.skyPaint.uniforms.unproject.value as Matrix4).copy(camera.matrixWorld).multiply(camera.projectionMatrixInverse);
		this.props.sort(camera);
		this.shadows();
		this.reflect();
		renderer.setRenderTarget(this.picture);
		renderer.clear();
		renderer.render(this.scene, camera);

		levels.forEach((level, i) => {
			const from = i ? levels[i - 1] : this.picture;
			down.uniforms.from.value = from.texture;
			down.uniforms.texel.value.set(1 / from.width, 1 / from.height);
			down.uniforms.threshold.value = i ? 0 : 0.82;
			this.pass(down, level);
		});
		for (let i = levels.length - 1; i > 0; i--) {
			up.uniforms.from.value = levels[i].texture;
			up.uniforms.texel.value.set(1 / levels[i].width, 1 / levels[i].height);
			this.pass(up, levels[i - 1]);
		}
		last.uniforms.from.value = this.picture.texture;
		last.uniforms.glow.value = levels[0].texture;
		last.uniforms.dark.value = this.dark;
		last.uniforms.vignette.value = this.vignette;
		last.uniforms.time.value = this.time;
		this.pass(last, null);
	}

	dispose() {
		this.renderer.dispose();
	}
}

