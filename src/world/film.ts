// The film behind the page: which shot belongs to which part of the page, and the plain maths that turns scroll into a camera.
import { clamp, drift, mix, SKIES, smooth, type Sky, type SkyName } from './light';

type Spot = [x: number, y: number, z: number];

/** A camera as angles. Unlike two points, these blend without ever tilting the horizon or turning the picture over. */
export interface Pose {
	x: number;
	y: number;
	z: number;
	/** Radians. Yaw 0 looks north, pitch 0 looks at the horizon. */
	yaw: number;
	pitch: number;
	/** Upright angle of view in degrees. */
	fov: number;
	/** Metres to what it looks at. */
	distance: number;
}

export interface Shot {
	id: string;
	sky: SkyName;
	/** The way the camera takes while its section scrolls by, for a wide and for an upright screen. */
	wide: Pose[];
	tall: Pose[];
	/** Places it passes on the way to the next shot. */
	leave?: { wide: Pose[]; tall: Pose[] };
}

/** Where a part of the page lies, in pixels from its top. */
export interface Span {
	top: number;
	height: number;
}

/** A place in the film. */
export interface Place {
	/** 1.5 is halfway between the second and the third shot. */
	at: number;
	/** How far each part of the page has gone by, from 0 to 1. */
	along: number[];
}

/** Proportions that the two framings are made for. */
const TALL = 390 / 844;
const WIDE = 1.6;
/** Up to here a screen is upright: the letters stand in two lines, and the camera takes a mix of both framings. */
const UPRIGHT = 0.9;
/** How quickly the camera catches up with the page, and the most shots it passes in a second. */
const CATCH_UP = 4.5;
const TOP_SPEED = 2.2;
const ARRIVED = 1e-4;
const PARTS = ['x', 'y', 'z', 'yaw', 'pitch', 'fov', 'distance'] as const;

export function compose([x, y, z]: Spot, [tx, ty, tz]: Spot, fov: number): Pose {
	const flat = Math.hypot(tx - x, tz - z);
	return { x, y, z, yaw: Math.atan2(x - tx, z - tz), pitch: Math.atan2(ty - y, flat), fov, distance: Math.hypot(flat, ty - y) };
}

export function place(spans: Span[], scroll: number, view: number): Place {
	const last = spans[spans.length - 1];
	const end = last.top + last.height;
	// A shot takes over while the top of its section climbs through the window, or as far as the page lets it.
	const at = spans.slice(1).reduce((sum, { top }) => sum + smooth(0, 1, (scroll + view - top) / Math.min(view, end - top)), 0);
	const along = spans.map(({ top, height }) => {
		const first = Math.max(top - view, 0);
		return clamp((scroll - first) / Math.max(Math.min(top + height, end - view) - first, 1));
	});
	return { at, along };
}

export function pair(at: number, count: number) {
	const now = clamp(at, 0, count - 1);
	const from = Math.floor(now);
	return { from, to: Math.min(from + 1, now === from ? from : count - 1), share: now - from };
}

export function follow(now: Place, goal: Place, delta: number): Place {
	const share = 1 - Math.exp(-delta * CATCH_UP);
	const near = (from: number, to: number, most = Infinity) => (Math.abs(to - from) < ARRIVED ? to : from + clamp((to - from) * share, -most, most));
	return { at: near(now.at, goal.at, TOP_SPEED * delta), along: goal.along.map((to, i) => near(now.along[i] ?? to, to)) };
}

/** The same direction, but written as the number closest to another one. */
const beside = (yaw: number, other: number) => other + ((((yaw - other) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2)) - Math.PI;

/** A smooth line through some poses, from the first one at 0 to the last one at 1. */
function glide(poses: Pose[], share: number): Pose {
	const way = poses.map((pose) => ({ ...pose, distance: Math.log(pose.distance) }));
	for (let i = 1; i < way.length; i++) way[i].yaw = beside(way[i].yaw, way[i - 1].yaw);
	const reach = share * (way.length - 1);
	const i = Math.min(Math.floor(reach), Math.max(way.length - 2, 0));
	const t = reach - i;
	const pick = (id: number) => way[clamp(id, 0, way.length - 1)];
	const [a, b, c, d] = [pick(i - 1), pick(i), pick(i + 1), pick(i + 2)];
	const out = { ...b };
	for (const part of PARTS) out[part] = b[part] + 0.5 * t * (c[part] - a[part] + t * (2 * a[part] - 5 * b[part] + 4 * c[part] - d[part] + t * (3 * (b[part] - c[part]) + d[part] - a[part])));
	out.pitch = clamp(out.pitch, -Math.PI / 2, Math.PI / 2);
	out.distance = Math.exp(out.distance);
	return out;
}

function framed(shots: Shot[], { at, along }: Place, kind: 'wide' | 'tall') {
	const { from, to, share } = pair(at, shots.length);
	const start = glide(shots[from][kind], along[from] ?? 0);
	return share ? glide([start, ...(shots[from].leave?.[kind] ?? []), glide(shots[to][kind], along[to] ?? 0)], share) : start;
}

/** A camera on the straight way from one to another, for hand-overs. */
export function between(from: Pose, to: Pose, share: number): Pose {
	const goal = { ...to, yaw: beside(to.yaw, from.yaw) };
	const out = { ...from };
	for (const part of PARTS) out[part] = mix(from[part], goal[part], share);
	return out;
}

export const layout = (shape: number) => (shape < UPRIGHT ? 'tall' : 'wide');

/** The camera for a place in the film, on a screen of this shape (width by height). */
export function pose(shots: Shot[], now: Place, shape: number): Pose {
	const wide = framed(shots, now, 'wide');
	if (layout(shape) === 'tall') return between(framed(shots, now, 'tall'), wide, clamp(Math.log(shape / TALL) / Math.log(WIDE / TALL)));
	// Nothing at the sides may be cut off, so a screen that is less wide sees more above and below.
	const more = Math.max(WIDE / shape, 1);
	return { ...wide, fov: (Math.atan(Math.tan((wide.fov * Math.PI) / 360) * more) * 360) / Math.PI };
}

/** The sky at a place in the film. `chosen` holds skies that the visitor picked, by the name of the shot. */
export function skyAt(shots: Shot[], { at }: Place, chosen: Record<string, SkyName | undefined> = {}): Sky {
	const { from, to, share } = pair(at, shots.length);
	const of = ({ id, sky }: Shot): Sky => ({ ...SKIES[chosen[id] ?? sky] });
	const sky = of(shots[from]);
	drift(sky, of(shots[to]), share);
	return sky;
}

/** Whether one closed part of the page hides the whole window. Less than a pixel at an edge does not count. */
export const covered = (solid: { top: number; bottom: number }[], view: number) => solid.some(({ top, bottom }) => top < 1 && bottom > view - 1);
