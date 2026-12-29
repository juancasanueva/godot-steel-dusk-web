import assert from 'node:assert/strict';
import { test } from 'node:test';
import './world.ts';

const { Pace } = await import('../src/world/pace.ts');

/** Feeds pictures whose time depends on how sharp they are, and tells every sharpness that was asked for. */
function watch(time: (scale: number) => number, seconds: number, pace = new Pace()) {
	const asked: number[] = [];
	for (let t = 0; t < seconds; ) {
		const delta = time(pace.scale);
		t += delta;
		const scale = pace.feed(delta);
		if (scale !== null) asked.push(scale);
		if (scale === 0) break;
	}
	return asked;
}

test('a fast machine keeps every pixel', () => {
	assert.deepEqual(watch(() => 1 / 60, 60), []);
	assert.deepEqual(watch(() => 1 / 120, 60), []);
});

test('a slow one gets fewer pixels, until it is fast enough', () => {
	const asked = watch((scale) => 0.004 + 0.036 * scale * scale, 60);
	assert.ok(asked.length > 0 && asked.every((scale, i) => scale < (asked[i - 1] ?? 1)));
	const { length, [length - 1]: last } = asked;
	assert.ok(0.004 + 0.036 * last * last < 1 / 40);
});

test('where fewer pixels do not help, the picture stays sharp', () => {
	// A phone that saves power draws 30 pictures a second, whatever is in them.
	const asked = watch(() => 1 / 30, 60);
	assert.equal(asked.at(-1), 1);
	assert.ok(asked.length <= 2);
});

test('a machine that cannot do it at all gives up', () => {
	// Soon enough that nobody has to sit through it.
	assert.equal(watch((scale) => 0.05 + 0.15 * scale, 20).at(-1), 0);
	assert.equal(watch(() => 0.12, 20).at(-1), 0);
});

test('a short stutter, or a pause, changes nothing', () => {
	const pace = new Pace();
	for (let i = 0; i < 2000; i++) {
		const stutter = i % 300 < 12;
		assert.equal(pace.feed(stutter ? 0.09 : 1 / 60), null);
		if (i % 500 === 0) assert.equal(pace.feed(4), null);
	}
});
