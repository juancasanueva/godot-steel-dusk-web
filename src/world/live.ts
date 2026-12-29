// Loads the live world, draws it behind the page and stops when nobody can see it.
import { Battle, type Models } from './battle';
import { Cast, FIRST, LATER } from './cast';
import type { UnitId } from './catalog';
import { Conditions } from './conditions';
import { between, covered, follow, place, pose, skyAt, type Place, type Pose, type Span } from './film';
import { Fx } from './fx';
import { drift, SKIES, type SkyName } from './light';
import { Pace } from './pace';
import { load, type Pack } from './pack';
import { SHOTS } from './shots';
import { Show } from './show';
import { Sound } from './sound';
import { QUALITY, Stage } from './stage';
import { Title, type TitleHead } from './title';
import { model, type ModelId } from './vehicle';

/** Seconds that the camera takes to go to the visitor's hands and back, and that the sky takes to change. */
const HAND_OVER = 1.6;
const SKY_CHANGE = 0.7;
/** The place of the vehicles in the film. */
const SHOW = SHOTS.findIndex(({ id }) => id === 'vehicles');
/** Seconds between two flashes of a thunderstorm. */
const CALM = [2.5, 8];

/** Whoever moves the camera instead of the film. */
export interface Hand {
	/** Called before each picture. */
	pose(delta: number): Pose;
	/** Called after each picture, with the camera where it was drawn from. */
	drawn?(delta: number): void;
}

/** Everything the page may ask of the world. */
export interface World {
	readonly stage: Stage;
	readonly battle: Battle;
	readonly fx: Fx;
	readonly sound: Sound;
	/** Chooses the sky of the weather section; null gives it back to the film. */
	setSky(sky: SkyName | null): void;
	/** Puts two other vehicles on show in their section. */
	showPair(blue: UnitId, red: UnitId): Promise<void>;
	/** Brings models that the film itself does not need. */
	load(ids: ModelId[]): Promise<void>;
	/** Hands the camera over until it is given back with null. The film clears its actors away meanwhile. */
	takeCamera(hand: Hand | null, sky?: SkyName): void;
	/** Takes the world away for good. */
	stop(): void;
}

interface Options {
	/** One element for each shot, in the order of the film. */
	sections: HTMLElement[];
	/** Parts of the page that nothing can be seen through. */
	solid: HTMLElement[];
	/** Called when the first picture is on the canvas. */
	ready(): void;
	/** Called when the graphics card gives up, or is too slow for this. */
	lost(): void;
}

const breath = () => new Promise<void>((done) => setTimeout(done));

export async function start(canvas: HTMLCanvasElement, { sections, solid, ready, lost }: Options): Promise<World> {
	const small = Math.min(screen.width, screen.height) < 700;
	const files = Promise.all([load<never>('/world/city.bin'), load<never>('/world/props.bin'), load<TitleHead>('/world/title.bin'), ...FIRST.map((id) => model(id))] as const);
	const stage = new Stage(canvas, small ? QUALITY.middle : QUALITY.high);
	try {
		const [city, props, letters, ...first] = await files;
		await stage.build(city as Pack<never>, props as Pack<never>, ['/world/light_in.avif', '/world/light_out.avif'], { x: -390, z: -170 }, breath);
		return run(stage, letters, Object.fromEntries(FIRST.map((id, i) => [id, first[i]])) as Models, { sections, solid, ready, lost });
	} catch (error) {
		stage.dispose();
		throw error;
	}
}

function run(stage: Stage, letters: Pack<TitleHead>, models: Models, { sections, solid, ready, lost }: Options): World {
	const { canvas, camera } = stage;
	const fx = new Fx(stage);
	stage.scene.add(fx.group);
	const title = new Title(stage, letters);
	const chosen: Record<string, SkyName | undefined> = {};
	const weather = new Conditions(skyAt(SHOTS, { at: 0, along: [] }));
	const battle = new Battle(stage, fx, models, weather);
	battle.scored = false;
	const cast = new Cast(battle, fx);
	const stop = new AbortController();
	const { signal } = stop;

	let spans: Span[] = [];
	let now: Place | null = null;
	// The battle reads the very sky that is drawn.
	const { sky } = weather;
	let hand: Hand | null = null;
	let handSky: SkyName = 'dusk';
	let held: Pose | null = null;
	let share = 0;
	let shake = 0;
	let frame = 0;
	let last = 0;
	let drawn = 0;
	let flash = CALM[0];
	let wanted = '';
	const show = new Show(stage);
	const pace = new Pace();
	const sound = new Sound();
	battle.on.sound = (name, at, volume) => sound.play(name, at, volume);

	fx.shake = (at, power) => {
		const far = camera.position.distanceTo(at);
		shake = Math.min(shake + (power * 5) / (far + 25), 0.7);
	};

	const measure = () => {
		const top = window.scrollY;
		spans = sections.map((part) => {
			const box = part.getBoundingClientRect();
			return { top: box.top + top, height: box.height };
		});
		// The last shot stays to the very end of the page.
		const end = spans[spans.length - 1];
		end.height = document.documentElement.scrollHeight - end.top;
		wake();
	};
	const fit = () => {
		const { clientWidth, clientHeight } = canvas;
		if (!clientWidth || !clientHeight) return;
		stage.resize(clientWidth, clientHeight);
		title.fit(clientWidth / clientHeight);
		show.fit(clientWidth / clientHeight);
		measure();
	};
	const seen = () => !document.hidden && canvas.clientWidth > 0 && !covered(solid.map((part) => part.getBoundingClientRect()), window.innerHeight);

	const draw = (time: number) => {
		frame = 0;
		if (signal.aborted) return;
		if (!seen()) return sound.rest();
		// After a pause the world goes on where it was.
		const passed = last ? (time - last) / 1000 : 1 / 60;
		const delta = Math.min(passed, 0.05);
		const scale = last ? pace.feed(passed) : pace.rest();
		if (scale === 0) {
			end();
			return lost();
		}
		if (scale) stage.resize(canvas.clientWidth, canvas.clientHeight, scale);
		last = time;
		frame = requestAnimationFrame(draw);

		const goal = place(spans, window.scrollY, window.innerHeight);
		now = now ? follow(now, goal, delta) : goal;
		drift(sky, hand ? SKIES[handSky] : skyAt(SHOTS, now, chosen), drawn ? 1 - Math.exp(-delta / SKY_CHANGE * 3) : 1);
		if (hand) held = hand.pose(delta);
		share = Math.min(Math.max(share + (hand ? delta : -delta) / HAND_OVER, 0), 1);
		const film = pose(SHOTS, now, camera.aspect);
		const view = held && share ? between(film, held, share * share * (3 - 2 * share)) : film;
		shake = Math.max(shake - delta * 1.4, 0);
		const tremble = () => (Math.random() - 0.5) * shake * shake * 0.03;
		camera.position.set(view.x, Math.max(view.y, stage.city.height(view.x, view.z) + 1.5), view.z);
		camera.rotation.set(view.pitch + tremble(), view.yaw + tremble(), 0, 'YXZ');
		if (camera.fov !== view.fov) {
			camera.fov = view.fov;
			camera.updateProjectionMatrix();
		}
		camera.updateMatrixWorld();
		stage.distance = view.distance;

		if (!hand) cast.tick(now.at, delta);
		// In the first shot other tanks stand in their place.
		show.tick(delta, !hand && Math.abs(now.at - SHOW) < 0.7);
		if (sky.thunder > 0.5 && (flash -= delta) < 0) {
			flash = CALM[0] + Math.random() * (CALM[1] - CALM[0]);
			stage.bolt = 1;
			battle.play('thunder', null);
		}
		battle.tick(delta);
		fx.tick(delta);
		const { elements } = camera.matrixWorld;
		sound.tick(camera.position, { x: elements[0], z: elements[2] }, sky, battle.units, delta);
		stage.light(sky, delta);
		stage.draw(delta);
		hand?.drawn?.(delta);
		// The very first pictures still wait for shaders and shadows.
		if (++drawn === 3) ready();
	};
	const wake = () => {
		if (frame || signal.aborted || !seen()) return;
		last = 0;
		frame = requestAnimationFrame(draw);
	};
	const end = () => {
		if (signal.aborted) return;
		stop.abort();
		cancelAnimationFrame(frame);
		sound.stop();
		page.disconnect();
		size.disconnect();
		stage.dispose();
	};

	const page = new ResizeObserver(measure);
	page.observe(document.body);
	const size = new ResizeObserver(fit);
	size.observe(canvas);
	document.addEventListener('visibilitychange', () => (document.hidden ? (cancelAnimationFrame(frame), (frame = 0), sound.rest()) : wake()), { signal });
	window.addEventListener('scroll', wake, { signal, passive: true });
	canvas.addEventListener('webglcontextlost', () => { end(); lost(); }, { signal });

	// Guns follow a mouse. A finger has better things to do.
	window.addEventListener('pointermove', ({ pointerType, clientX, clientY }) => {
		show.pointer = pointerType === 'mouse' ? { x: (clientX / window.innerWidth) * 2 - 1, y: 1 - (clientY / window.innerHeight) * 2 } : null;
	}, { signal, passive: true });

	const load = async (ids: ModelId[]) => {
		await Promise.all(ids.map(async (id) => (models[id] ??= await model(id))));
	};
	const showPair = async (blue: UnitId, red: UnitId) => {
		wanted = blue + red;
		await load([blue, red]);
		if (wanted === blue + red && !signal.aborted) show.set(models[blue], models[red]);
	};

	// The rest comes while the first shot is already on screen. Scenes simply miss what does not arrive.
	void (async () => {
		for (const id of ['f35', 'su34', ...LATER] as ModelId[]) {
			try {
				await load([id]);
			} catch (error) {
				console.warn('A vehicle is missing in the world', error);
			}
			if (signal.aborted) return;
		}
	})();
	fit();
	return {
		stage, battle, fx, sound, load, showPair,
		setSky: (name) => (chosen.weather = name ?? undefined),
		takeCamera(next, sky = 'dusk') {
			handSky = sky;
			if (next && !hand) battle.clear();
			if (!next && hand) cast.reset();
			hand = next;
			// Another scene, with other work to do.
			pace.rest();
		},
		stop: end,
	};
}
