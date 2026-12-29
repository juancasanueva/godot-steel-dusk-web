// How the world is lit at an hour and in some weather: a port of the game's `daylight.gd` and `weather.gd`.

export type Rgb = [number, number, number];

export interface Sky {
	hour: number;
	clouds: number;
	rain: number;
	snow: number;
	fog: number;
	wind: number;
	thunder: number;
	/** Wet ground and snow on the ground, which take time to come and go. */
	wet: number;
	cover: number;
}

interface Hour {
	pitch: number;
	yaw: number;
	sun: Rgb;
	power: number;
	shade: number;
	ambient: Rgb;
	ambientPower: number;
	top: Rgb;
	middle: Rgb;
	horizon: Rgb;
	haze: Rgb;
	lamps: number;
	windows: number;
	stars: number;
	day: number;
	air: Rgb;
}

export interface Look extends Hour {
	clouds: number;
	thickness: number;
	mist: number;
	wet: number;
	cover: number;
	gale: number;
	patches: number;
}

const NIGHT: Hour = {
	pitch: -52, yaw: -160, sun: [0.56, 0.68, 1], power: 0.42, shade: 0.55, ambient: [0.35, 0.41, 0.69], ambientPower: 0.56,
	top: [0.02, 0.028, 0.085], middle: [0.05, 0.065, 0.16], horizon: [0.11, 0.12, 0.25], haze: [0.085, 0.095, 0.21],
	lamps: 1.35, windows: 0.85, stars: 1, day: 0, air: [0.36, 0.4, 0.62],
};
const DUSK: Hour = {
	pitch: -46, yaw: -128, sun: [1, 0.85, 0.78], power: 1.05, shade: 0.72, ambient: [0.6, 0.53, 0.8], ambientPower: 0.62,
	top: [0.16, 0.14, 0.34], middle: [0.46, 0.33, 0.56], horizon: [0.93, 0.58, 0.5], haze: [0.44, 0.36, 0.55],
	lamps: 1, windows: 1, stars: 0.6, day: 0, air: [1, 1, 1],
};
const DAWN: Hour = {
	pitch: -32, yaw: 128, sun: [1, 0.76, 0.58], power: 0.95, shade: 0.62, ambient: [0.56, 0.58, 0.82], ambientPower: 0.62,
	top: [0.2, 0.27, 0.5], middle: [0.6, 0.52, 0.64], horizon: [1, 0.72, 0.5], haze: [0.55, 0.48, 0.58],
	lamps: 0.75, windows: 0.55, stars: 0.15, day: 0.25, air: [1, 0.98, 1],
};
const MORNING: Hour = {
	pitch: -42, yaw: 92, sun: [1, 0.93, 0.8], power: 1.45, shade: 0.72, ambient: [0.62, 0.7, 0.88], ambientPower: 0.66,
	top: [0.2, 0.38, 0.68], middle: [0.46, 0.63, 0.83], horizon: [0.86, 0.86, 0.84], haze: [0.62, 0.7, 0.8],
	lamps: 0, windows: 0.25, stars: 0, day: 0.85, air: [1.28, 1.28, 1.26],
};
const NOON: Hour = {
	pitch: -58, yaw: 24, sun: [1, 0.96, 0.88], power: 1.62, shade: 0.74, ambient: [0.62, 0.74, 0.92], ambientPower: 0.68,
	top: [0.16, 0.36, 0.7], middle: [0.4, 0.62, 0.86], horizon: [0.78, 0.87, 0.93], haze: [0.62, 0.74, 0.86],
	lamps: 0, windows: 0.16, stars: 0, day: 1, air: [1.36, 1.38, 1.4],
};
const AFTERNOON: Hour = {
	pitch: -46, yaw: -72, sun: [1, 0.88, 0.68], power: 1.45, shade: 0.74, ambient: [0.62, 0.66, 0.86], ambientPower: 0.66,
	top: [0.2, 0.32, 0.62], middle: [0.52, 0.58, 0.76], horizon: [0.98, 0.8, 0.62], haze: [0.62, 0.62, 0.72],
	lamps: 0, windows: 0.3, stars: 0, day: 0.75, air: [1.26, 1.22, 1.2],
};
const AFTERGLOW: Hour = {
	pitch: -42, yaw: -140, sun: [0.78, 0.66, 0.92], power: 0.5, shade: 0.55, ambient: [0.4, 0.42, 0.78], ambientPower: 0.56,
	top: [0.055, 0.06, 0.19], middle: [0.16, 0.14, 0.34], horizon: [0.52, 0.3, 0.42], haze: [0.2, 0.18, 0.36],
	lamps: 1.25, windows: 1.05, stars: 0.85, day: 0, air: [0.6, 0.58, 0.8],
};
const BEFORE_DAWN: Hour = {
	pitch: -34, yaw: 164, sun: [0.7, 0.7, 0.95], power: 0.3, shade: 0.4, ambient: [0.38, 0.44, 0.78], ambientPower: 0.54,
	top: [0.06, 0.085, 0.22], middle: [0.2, 0.21, 0.4], horizon: [0.55, 0.38, 0.42], haze: [0.24, 0.24, 0.4],
	lamps: 1.2, windows: 0.4, stars: 0.6, day: 0.05, air: [0.6, 0.62, 0.82],
};

/** The hour at which each light is reached. Dusk lasts a while. */
const HOURS: [number, Hour][] = [
	[0, NIGHT], [4, NIGHT], [5.1, BEFORE_DAWN], [6, DAWN], [8, MORNING], [12.5, NOON], [16.8, AFTERNOON], [18.9, DUSK], [19.8, DUSK], [21, AFTERGLOW], [22.3, NIGHT], [24, NIGHT],
];

export const clamp = (value: number, low = 0, high = 1) => Math.min(Math.max(value, low), high);
export const mix = (from: number, to: number, share: number) => from + (to - from) * share;
export const smooth = (from: number, to: number, value: number) => {
	const t = clamp((value - from) / (to - from));
	return t * t * (3 - 2 * t);
};
const blend = (from: Rgb, to: Rgb, share: number): Rgb => [mix(from[0], to[0], share), mix(from[1], to[1], share), mix(from[2], to[2], share)];
const times = (colour: Rgb, by: number): Rgb => [colour[0] * by, colour[1] * by, colour[2] * by];
const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const dull = (colour: Rgb, amount: number): Rgb => {
	const grey = luminance(colour);
	return blend(colour, [grey, grey * 1.02, grey * 1.08], amount);
};

function at(hour: number): Hour {
	const now = ((hour % 24) + 24) % 24;
	const next = Math.max(1, HOURS.findIndex(([start]) => start > now));
	const [start, from] = HOURS[next - 1];
	const [end, to] = HOURS[next];
	const share = (now - start) / (end - start);
	const out = {} as Record<string, number | Rgb>;
	for (const [name, value] of Object.entries(from) as [keyof Hour, number | Rgb][]) {
		const goal = to[name];
		if (name === 'yaw') {
			const turn = ((((goal as number) - (value as number)) % 360) + 540) % 360 - 180;
			out[name] = (value as number) + turn * share;
		} else out[name] = typeof value === 'number' ? mix(value, goal as number, share) : blend(value, goal as Rgb, share);
	}
	return out as unknown as Hour;
}

export function lookOf(sky: Sky): Look {
	const out = at(sky.hour) as Look;
	const clouds = clamp((sky.clouds - 0.12) / 0.88);
	const { fog } = sky;
	const grey = Math.max(clouds, fog);
	out.power *= (1 - 0.8 * clouds) * (1 - 0.55 * fog);
	out.shade *= (1 - 0.75 * clouds) * (1 - 0.8 * fog);
	out.ambientPower *= 1 + 0.3 * grey - 0.18 * sky.thunder;
	out.ambient = dull(out.ambient, 0.55 * grey);
	out.sun = dull(out.sun, 0.5 * grey);
	out.air = times(out.air, 1 - 0.28 * clouds);
	for (const name of ['top', 'middle', 'horizon', 'haze'] as const) out[name] = times(dull(out[name], 0.6 * grey), 1 - 0.22 * clouds - 0.18 * sky.thunder);
	const cloud = blend(out.haze, out.middle, 0.4);
	for (const name of ['top', 'middle', 'horizon'] as const) out[name] = blend(out[name], cloud, 0.75 * grey);
	const pale = Math.max(luminance(out.haze) * 1.25, 0.17);
	out.haze = blend(out.haze, [pale, pale, pale], 0.5 * Math.max(fog, sky.snow * 0.8));
	out.stars *= 1 - Math.min(grey * 1.4, 1);
	// Under thick clouds the lamps come on early.
	const gloom = out.day * clamp(grey * 1.6 - 0.8);
	out.lamps = Math.max(out.lamps, 0.65 * gloom);
	out.windows = Math.max(out.windows, 0.6 * gloom);
	out.day *= 1 - 0.45 * grey;
	out.patches = 0.42 * smooth(0.35, 0.9, out.day) * smooth(0, 0.1, sky.clouds) * (1 - clouds) * (1 - fog);
	out.clouds = clouds;
	out.thickness = clamp(fog + 0.32 * sky.rain + 0.42 * sky.snow);
	out.mist = clamp(fog * 1.1 - 0.08);
	out.wet = sky.cover === 0 ? sky.wet : sky.wet * clamp(1 - sky.cover * 4);
	out.cover = sky.cover;
	out.gale = clamp((sky.wind - 0.2) / 0.8);
	return out;
}

/** The game's kinds of weather, at the hour the page shows them. */
export const SKIES = {
	dusk: { hour: 19.3, clouds: 0.12, rain: 0, snow: 0, fog: 0, wind: 0.2, thunder: 0, wet: 0, cover: 0 },
	/** The last light over the skyline, with every lamp on. */
	last: { hour: 20.25, clouds: 0.12, rain: 0, snow: 0, fog: 0, wind: 0.2, thunder: 0, wet: 0, cover: 0 },
	clear: { hour: 13, clouds: 0.12, rain: 0, snow: 0, fog: 0, wind: 0.2, thunder: 0, wet: 0, cover: 0 },
	night: { hour: 23.5, clouds: 0.12, rain: 0, snow: 0, fog: 0, wind: 0.2, thunder: 0, wet: 0, cover: 0 },
	rain: { hour: 22.4, clouds: 1, rain: 1, snow: 0, fog: 0.08, wind: 0.8, thunder: 1, wet: 1, cover: 0 },
	snow: { hour: 17.6, clouds: 0.85, rain: 0, snow: 0.6, fog: 0.1, wind: 0.3, thunder: 0, wet: 0, cover: 0.85 },
	fog: { hour: 6.6, clouds: 0.55, rain: 0, snow: 0, fog: 1, wind: 0.05, thunder: 0, wet: 0.25, cover: 0 },
} satisfies Record<string, Sky>;

export type SkyName = keyof typeof SKIES;

/** Moves one sky toward another. The hour takes the short way round the clock. */
export function drift(now: Sky, goal: Sky, share: number) {
	for (const name of Object.keys(goal) as (keyof Sky)[]) {
		if (name === 'hour') {
			const turn = ((goal.hour - now.hour + 36) % 24) - 12;
			now.hour = (now.hour + turn * share + 24) % 24;
		} else now[name] = Math.abs(goal[name] - now[name]) < 1e-3 ? goal[name] : mix(now[name], goal[name], share);
	}
}
