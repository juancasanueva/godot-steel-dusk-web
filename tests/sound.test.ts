import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import './world.ts';

const { hear, Sound, VOICES } = await import('../src/world/sound.ts');

const ear = { x: 0, y: 10, z: 0 };
/** Looking north, east is on the right. */
const right = { x: 1, z: 0 };

test('everything the battle plays has a voice, and every voice has its files', () => {
	const folder = new URL('../src/', import.meta.url);
	const code = (readdirSync(folder, { recursive: true }) as string[]).filter((name) => /\.(ts|astro)$/.test(name)).map((name) => readFileSync(new URL(name, folder), 'utf8')).join('\n');
	const names = [...code.matchAll(/\.play\('(\w+)'/g), ...code.matchAll(/\[[\d.]+, '(\w+)', -?\d+\] as const/g)].map(([, name]) => name);
	assert.ok(names.includes('thunder') && names.includes('autocannon') && names.includes('order'));
	for (const name of [...names, 'captured', 'lost']) assert.ok(VOICES[name], name);
	for (const { files } of Object.values(VOICES)) for (const file of files) assert.ok(existsSync(new URL(`../public/world/sounds/${file}.mp3`, import.meta.url)), file);
});

test('what is far away is quieter and duller', () => {
	const near = hear({ x: 0, y: 0, z: -20 }, ear, right);
	const far = hear({ x: 0, y: 0, z: -400 }, ear, right);
	assert.ok(near.gain > far.gain * 4 && far.gain > 0);
	assert.ok(near.clear > far.clear);
	assert.ok(near.gain <= 1);
});

test('a sound comes from the side where it happens', () => {
	assert.ok(hear({ x: 60, y: 0, z: -10 }, ear, right).pan > 0.3);
	assert.ok(hear({ x: -60, y: 0, z: -10 }, ear, right).pan < -0.3);
	assert.equal(hear({ x: 0, y: 0, z: -60 }, ear, right).pan, 0);
});

test('a sound without a place is heard in full', () => {
	assert.deepEqual([hear(null, ear, right).gain, hear(null, ear, right).pan], [1, 0]);
});

/** Just enough of the browser's audio to be switched on and off. */
class FakeContext {
	static made = 0;
	currentTime = 0;
	state = 'running';
	destination = {};
	constructor() {
		FakeContext.made++;
	}
	private node = () => ({ connect: (next: unknown) => next, gain: this.dial(), frequency: this.dial(), pan: this.dial(), playbackRate: this.dial(), start() {}, stop() {}, addEventListener() {} });
	private dial = () => ({ value: 0, setTargetAtTime() {}, setValueAtTime() {} });
	createGain = this.node;
	createDynamicsCompressor = this.node;
	createBufferSource = this.node;
	createBiquadFilter = this.node;
	createStereoPanner = this.node;
	decodeAudioData = async () => ({});
	resume = async () => void (this.state = 'running');
	suspend = async () => void (this.state = 'suspended');
	close = async () => void (this.state = 'closed');
}
Object.assign(globalThis, { AudioContext: FakeContext });

test('the page is silent until somebody asks for sound', () => {
	const made = FakeContext.made;
	const sound = new Sound();
	assert.equal(sound.on, false);
	sound.play('cannon', null, 0);
	assert.equal(FakeContext.made, made);
	sound.toggle();
	assert.equal(sound.on, true);
	assert.equal(FakeContext.made, made + 1);
});

test('a battle has sound, and leaves the page silent again', () => {
	const sound = new Sound();
	let told = 0;
	sound.changed.add(() => told++);
	sound.begin();
	assert.equal(sound.on, true);
	sound.end();
	assert.equal(sound.on, false);
	assert.equal(told, 2);
});

test('what the visitor chose stays', () => {
	const off = new Sound();
	off.begin();
	off.toggle();
	off.end();
	off.begin();
	assert.equal(off.on, false);
	const on = new Sound();
	on.toggle();
	on.begin();
	on.end();
	assert.equal(on.on, true);
});

test('the city keeps quiet while a film plays, and is heard again afterwards', () => {
	const sound = new Sound();
	const context = () => (sound as unknown as { context: FakeContext }).context.state;
	const tick = () => sound.tick(ear, right, { wind: 0, rain: 0 } as Parameters<typeof sound.tick>[2], [], 0.02);
	sound.toggle();
	tick();
	assert.equal(context(), 'running');
	sound.film = true;
	tick();
	assert.equal(context(), 'suspended');
	tick();
	assert.equal(context(), 'suspended');
	assert.equal(sound.on, true);
	sound.film = false;
	tick();
	assert.equal(context(), 'running');
});
