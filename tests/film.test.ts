import assert from 'node:assert/strict';
import { test } from 'node:test';
import './world.ts';

const { place, pair, pose, follow, skyAt, covered, compose } = await import('../src/world/film.ts');
type Shot = import('../src/world/film.ts').Shot;
type Span = import('../src/world/film.ts').Span;

const VIEW = 900;
const spans: Span[] = [
	{ top: 0, height: 900 },
	{ top: 900, height: 1300 },
	{ top: 2200, height: 1900 },
	{ top: 4100, height: 400 },
	{ top: 4500, height: 1200 },
];
const END = 5700 - VIEW;
const frame = (x: number, fov = 40) => compose([x, 50, 0], [x, 50, -100], fov);
const shots: Shot[] = spans.map((_, i) => ({ id: `s${i}`, sky: i % 2 ? 'night' : 'dusk', wide: [frame(i * 100), frame(i * 100 + 20)], tall: [frame(i * 100 + 1000, 60)] }));
const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
const same = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, by: number) => near(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z), 0, by);

test('the page starts on the first shot and ends on the last, however far it is scrolled', () => {
	for (const scroll of [0, -400]) assert.deepEqual(pair(place(spans, scroll, VIEW).at, spans.length), { from: 0, to: 0, share: 0 });
	for (const scroll of [END, END + 900, 1e6]) assert.deepEqual(pair(place(spans, scroll, VIEW).at, spans.length), { from: 4, to: 4, share: 0 });
	for (const at of [-1, 9]) assert.ok(pose(shots, { at, along: spans.map(() => 0) }, 1.6).x >= 0);
});

test('the last shot is reached even when its section is lower than the window', () => {
	const short = [...spans.slice(0, 4), { top: 4500, height: 300 }];
	assert.equal(place(short, 4800 - VIEW, VIEW).at, 4);
	assert.equal(place(short, 4800 - VIEW, VIEW).along[4], 1);
});

test('two shots blend while the line between their sections crosses the window', () => {
	assert.deepEqual(pair(place(spans, 900, VIEW).at, 5), { from: 1, to: 1, share: 0 });
	assert.deepEqual(pair(place(spans, 1300, VIEW).at, 5), { from: 1, to: 1, share: 0 });
	const middle = pair(place(spans, 2200 - VIEW / 2, VIEW).at, 5);
	assert.deepEqual([middle.from, middle.to], [1, 2]);
	near(middle.share, 0.5);
	const late = pair(place(spans, 2200 - 100, VIEW).at, 5);
	assert.ok(late.share > 0.9 && late.share < 1);
});

test('the film only runs forward and never jumps, even over a section shorter than the window', () => {
	let before = place(spans, 0, VIEW);
	let from = pose(shots, before, 1.6);
	for (let scroll = 1; scroll <= END; scroll++) {
		const now = place(spans, scroll, VIEW);
		const to = pose(shots, now, 1.6);
		assert.ok(now.at >= before.at);
		same(from, to, 1);
		[before, from] = [now, to];
	}
});

test('a section that changes its height does not make the camera jump', () => {
	const grown = (id: number, by: number) => spans.map(({ top, height }, i) => ({ top: i > id ? top + by : top, height: i === id ? height + by : height }));
	// Far below the window: nothing changes at all.
	assert.deepEqual(place(grown(4, 500), 1500, VIEW), place(spans, 1500, VIEW));
	// Above it, while the browser keeps the text in its place.
	near(place(grown(1, 500), 3000 + 500, VIEW).at, place(spans, 3000, VIEW).at);
	// While its end is on screen the goal moves, a little for a little.
	const goal = pose(shots, place(spans, 1800, VIEW), 1.6);
	same(goal, pose(shots, place(grown(1, 1), 1800, VIEW), 1.6), 1);
	// However much it grows, the camera itself only goes a small way in one picture.
	const start = place(spans, 1800, VIEW);
	const next = follow(start, place(grown(1, 700), 1800, VIEW), 1 / 60);
	same(goal, pose(shots, next, 1.6), 8);
});

test('the camera catches up with the page and then rests', () => {
	const goal = place(spans, END, VIEW);
	let now = place(spans, 0, VIEW);
	for (let i = 0; i < 60 * 8; i++) {
		const next = follow(now, goal, 1 / 60);
		assert.ok(next.at >= now.at && next.at <= goal.at);
		now = next;
	}
	assert.deepEqual(now, goal);
	// After a long pause it does not shoot past.
	assert.ok(follow(place(spans, 0, VIEW), goal, 1000).at <= goal.at);
});

test('upright screens have their own framing', () => {
	const at = { at: 0, along: spans.map(() => 0) };
	near(pose(shots, at, 16 / 9).x, 0);
	near(pose(shots, at, 390 / 844).x, 1000);
	near(pose(shots, at, 390 / 844).fov, 60);
	const pad = pose(shots, at, 820 / 1180);
	assert.ok(pad.x > 0 && pad.x < 1000);
	// Resizing the window moves the camera without a gap, except where the letters change places as well.
	for (const [first, last] of [[0.3, 0.899], [0.901, 2.5]]) {
		let before = pose(shots, at, first);
		for (let shape = first; shape < last; shape += 0.001) {
			const now = pose(shots, at, shape);
			same(before, now, 5);
			near(before.fov, now.fov, 0.2);
			before = now;
		}
	}
});

test('a screen that is nearly square sees as much from left to right as a wide one', () => {
	const at = { at: 0, along: spans.map(() => 0) };
	const across = (shape: number) => Math.tan((pose(shots, at, shape).fov * Math.PI) / 360) * shape;
	for (const shape of [0.9, 4 / 3, 1180 / 820]) {
		near(pose(shots, at, shape).x, 0);
		near(across(shape), across(1.6));
	}
	near(pose(shots, at, 2.2).fov, 40);
});

test('a camera that looks straight down keeps a level horizon on its way there', () => {
	const down: Shot[] = [
		{ id: 'low', sky: 'dusk', wide: [compose([0, 10, 0], [0, 10, -90], 40)], tall: [frame(0)], leave: { wide: [compose([0, 40, -60], [0, 20, -150], 40)], tall: [] } },
		{ id: 'map', sky: 'night', wide: [compose([0, 900, -100], [0, 0, -100.1], 40)], tall: [frame(0)] },
	];
	const along = [0, 0];
	const end = pose(down, { at: 1, along }, 2);
	near(end.pitch, -Math.PI / 2, 0.01);
	near(end.distance, 900, 0.1);
	let before = pose(down, { at: 0, along }, 2);
	near(before.distance, 90);
	for (let at = 0; at <= 1; at += 0.002) {
		const now = pose(down, { at, along }, 2);
		near(now.yaw, before.yaw, 0.05);
		near(now.pitch, before.pitch, 0.05);
		assert.ok(now.pitch >= -Math.PI / 2 - 1e-6);
		before = now;
	}
});

test('the sky blends with the shots, unless one is chosen', () => {
	const along = spans.map(() => 0);
	near(skyAt(shots, { at: 0, along }).hour, 19.3);
	near(skyAt(shots, { at: 0.5, along }).hour, 21.4);
	near(skyAt(shots, { at: 1, along }).hour, 23.5);
	near(skyAt(shots, { at: 1, along }, { s1: 'snow' }).cover, 0.85);
	near(skyAt(shots, { at: 1, along }, { s2: 'snow' }).cover, 0);
});

test('the world is hidden only when one closed part of the page fills the window', () => {
	assert.equal(covered([{ top: -10, bottom: 900 }], 900), true);
	assert.equal(covered([{ top: 0, bottom: 899 }], 900), false);
	assert.equal(covered([{ top: 1, bottom: 2000 }, { top: -500, bottom: 0 }], 900), false);
	assert.equal(covered([], 900), false);
	// Browsers scroll to fractions of a pixel, so the end of a page can stop just short of the window.
	assert.equal(covered([{ top: -180.5, bottom: 899.5 }], 900), true);
	assert.equal(covered([{ top: 0.4, bottom: 900.4 }], 900), true);
});
