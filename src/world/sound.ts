// The sounds of the game, from where they happen in the city. Silent until the visitor asks for them.
import type { Sky } from './light';

interface Spot {
	x: number;
	y: number;
	z: number;
}

interface Voice {
	files: string[];
	/** Decibels. */
	volume: number;
	/** How fast the file is played, which also makes it higher or lower. */
	rate: number;
}

const voice = (volume: number, rate: number, ...files: string[]): Voice => ({ files, volume, rate });
const CANNONS = ['cannon_1', 'cannon_2', 'cannon_3'];
const EXPLOSIONS = ['explosion_1', 'explosion_2', 'explosion_3'];
const IMPACTS = ['impact_1', 'impact_2'];

/** What the battle calls its sounds, and how they are made from the few files of the game. */
export const VOICES: Record<string, Voice> = {
	cannon: voice(0, 1, ...CANNONS),
	howitzer: voice(1, 0.72, ...CANNONS),
	autocannon: voice(0, 1, 'autocannon_1'),
	missile: voice(0, 1, 'missile_1'),
	explosion: voice(0, 1, ...EXPLOSIONS),
	destroyed: voice(0, 0.85, ...EXPLOSIONS),
	collapse: voice(0, 0.55, ...EXPLOSIONS),
	impact: voice(0, 1, ...IMPACTS),
	crush: voice(0, 0.7, ...IMPACTS),
	branch: voice(0, 1.5, ...IMPACTS),
	hit: voice(0, 1, 'hit_1'),
	ricochet: voice(0, 1.5, 'hit_1'),
	drone: voice(0, 1.6, 'missile_1'),
	jet: voice(2, 0.5, 'missile_1'),
	thunder: voice(2, 1, 'thunder_1', 'thunder_2'),
	order: voice(0, 1, 'order'),
	captured: voice(2, 1.25, 'order'),
	lost: voice(2, 0.7, 'order'),
};

/** Sounds that never end, only become louder and quieter. */
const BEDS = ['wind', 'rain', 'engine', 'battle'] as const;
type Bed = (typeof BEDS)[number];

/** Metres up to which a sound is as loud as it gets, and Hertz that are left of it from close by. */
const CLOSE = 45;
const CLEAR = 18000;
/** Sounds at the same time, and seconds between two of the same kind. */
const MOST = 28;
const GAP = 0.045;
const LOUDNESS = 0.8;
const MUSIC = 0.3;
const WAIT = 1;

const share = (decibels: number) => 10 ** (decibels / 20);
const pick = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)];

/** How loud and clear something is, and from which side: -1 is left, 1 is right. */
export function hear(at: Spot | null, ear: Spot, right: { x: number; z: number }) {
	if (!at) return { gain: 1, pan: 0, clear: CLEAR };
	const [x, y, z] = [at.x - ear.x, at.y - ear.y, at.z - ear.z];
	const far = Math.max(Math.hypot(x, y, z), 1);
	const gain = far < CLOSE ? 1 : (CLOSE / far) ** 1.2;
	return { gain, pan: ((x * right.x + z * right.z) / far) * 0.75, clear: Math.max(CLEAR * Math.exp(-far / 220), 500) };
}

export class Sound {
	/** Called whenever it goes on or off. */
	readonly changed = new Set<() => void>();
	/** Set while a film on the page plays, because that has its own sound. */
	film = false;
	private context: AudioContext | null = null;
	private out: GainNode | null = null;
	private readonly files = new Map<string, Promise<AudioBuffer | null>>();
	private readonly ready = new Map<string, AudioBuffer>();
	private readonly beds = new Map<Bed, { source: AudioBufferSourceNode; gain: GainNode }>();
	private readonly heard = new Map<string, number>();
	private playing = 0;
	/** What the visitor said, or null as long as that is nothing. */
	private choice: boolean | null = null;
	private fighting = false;
	private ear: Spot = { x: 0, y: 0, z: 0 };
	private right = { x: 1, z: 0 };
	private wait = 0;

	get on() {
		return this.choice ?? this.fighting;
	}

	/** The visitor presses the button. */
	toggle() {
		this.choice = !this.on;
		this.apply();
	}

	/** A battle has sound, unless the visitor does not want any. */
	begin() {
		this.change(true);
	}

	end() {
		this.change(false);
	}

	private change(fighting: boolean) {
		const before = this.on;
		this.fighting = fighting;
		if (this.on !== before) this.apply();
		else if (this.on) this.fetch();
	}

	/** Browsers only allow this while the visitor presses something. */
	private apply() {
		if (this.on) {
			if (!this.context) this.open();
			void this.context!.resume();
			this.fetch();
		}
		const { context } = this;
		if (context) {
			this.out!.gain.setTargetAtTime(this.on ? LOUDNESS : 0, context.currentTime, 0.05);
			if (!this.on) setTimeout(() => !this.on && this.context === context && this.rest(), 300);
		}
		for (const tell of this.changed) tell();
	}

	private open() {
		const context = new AudioContext();
		this.context = context;
		this.out = context.createGain();
		this.out.gain.value = 0;
		// Many explosions at once would be too much for a loudspeaker.
		this.out.connect(context.createDynamicsCompressor()).connect(context.destination);
	}

	private fetch() {
		for (const file of new Set(Object.values(VOICES).flatMap(({ files }) => files))) void this.file(file);
		for (const bed of BEDS) if (bed !== 'battle' || this.fighting) void this.lay(bed);
	}

	private file(name: string) {
		let file = this.files.get(name);
		if (!file) {
			file = fetch(`/world/sounds/${name}.mp3`)
				.then((answer) => (answer.ok ? answer.arrayBuffer() : Promise.reject(new Error(`${name}: ${answer.status}`))))
				.then((data) => this.context!.decodeAudioData(data))
				.then((buffer) => (this.ready.set(name, buffer), buffer))
				.catch((error) => {
					// A battle without one of its sounds is still a battle.
					console.warn('A sound is missing', error);
					return null;
				});
			this.files.set(name, file);
		}
		return file;
	}

	private async lay(name: Bed) {
		const buffer = await this.file(name);
		if (!buffer || !this.context || this.beds.has(name)) return;
		const source = this.context.createBufferSource();
		source.buffer = buffer;
		source.loop = true;
		const gain = this.context.createGain();
		gain.gain.value = 0;
		source.connect(gain).connect(this.out!);
		source.start();
		this.beds.set(name, { source, gain });
	}

	play(name: string, at: Spot | null, volume: number) {
		const { context } = this;
		const voice = VOICES[name];
		if (!voice || !context || !this.on || context.state !== 'running' || this.playing >= MOST) return;
		const now = context.currentTime;
		if (now - (this.heard.get(name) ?? -1) < GAP) return;
		const buffer = this.ready.get(pick(voice.files));
		const { gain, pan, clear } = hear(at, this.ear, this.right);
		const loud = gain * share(voice.volume + volume);
		if (!buffer || loud < 0.01) return;
		this.heard.set(name, now);
		const source = context.createBufferSource();
		source.buffer = buffer;
		source.playbackRate.value = voice.rate * (0.94 + Math.random() * 0.12);
		const filter = context.createBiquadFilter();
		filter.frequency.value = clear;
		const side = context.createStereoPanner();
		side.pan.value = pan;
		const dial = context.createGain();
		dial.gain.value = loud;
		source.connect(filter).connect(side).connect(dial).connect(this.out!);
		this.playing++;
		source.addEventListener('ended', () => this.playing--);
		source.start();
	}

	/** Called for each picture. `ear` is where the camera is, `right` what is on its right, `engines` who can be heard driving. */
	tick(ear: Spot, right: { x: number; z: number }, sky: Sky, engines: Iterable<{ position: Spot; speed: number }>, delta: number) {
		this.ear = ear;
		this.right = right;
		const { context } = this;
		if (!context || !this.on) return;
		if (this.film) return this.rest();
		if (context.state !== 'running') {
			// The tab was hidden, or a phone call came in.
			if ((this.wait -= delta) < 0) {
				this.wait = WAIT;
				void context.resume();
			}
			return;
		}
		let [loud, pace] = [0, 0];
		for (const { position, speed } of engines) {
			const fast = Math.min(Math.abs(speed) / 14, 1);
			const gain = hear(position, ear, right).gain * (0.3 + 0.7 * fast);
			if (gain > loud) [loud, pace] = [gain, fast];
		}
		this.set('wind', 0.12 + 0.5 * sky.wind);
		this.set('rain', 0.6 * sky.rain);
		this.set('engine', 0.4 * loud, 0.8 + 0.5 * pace);
		this.set('battle', this.fighting ? MUSIC : 0);
	}

	private set(name: Bed, loud: number, rate = 1) {
		const bed = this.beds.get(name);
		if (!bed) return;
		const now = this.context!.currentTime;
		bed.gain.gain.setTargetAtTime(loud, now, 0.4);
		bed.source.playbackRate.setTargetAtTime(rate, now, 0.4);
	}

	/** Nobody looks, so nobody listens. The next picture brings it back. */
	rest() {
		this.wait = 0;
		if (this.context?.state === 'running') void this.context.suspend();
	}

	stop() {
		this.choice = false;
		void this.context?.close();
		this.context = this.out = null;
		for (const tell of this.changed) tell();
	}
}
