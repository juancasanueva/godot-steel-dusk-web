// What the hour and the weather do to every vehicle alike, from the game's `weather.gd`.
import { clamp, type Sky } from './light';

/** Sight never drops below this share. */
const SHORTEST = 0.45;
const smooth = (from: number, to: number, value: number) => {
	const share = clamp((value - from) / (to - from), 0, 1);
	return share * share * (3 - 2 * share);
};

export class Conditions {
	constructor(public sky: Sky) {}

	get cover() {
		return this.sky.cover;
	}

	/** 0 by day, 1 at night. */
	darkness() {
		const { hour } = this.sky;
		return hour > 12 ? smooth(20.3, 22.3, hour) : smooth(6.2, 4.6, hour);
	}

	gale() {
		return smooth(0.55, 1, this.sky.wind);
	}

	/** Share of its normal distance over which a vehicle sees something. `lamps` is the street light that falls on it. */
	sight(lamps = 0) {
		const { fog, rain, snow } = this.sky;
		const dark = this.darkness() * (1 - clamp(lamps, 0, 1) * 0.85);
		return Math.max((1 - 0.3 * dark) * (1 - 0.42 * fog) * (1 - 0.16 * rain) * (1 - 0.2 * snow), SHORTEST);
	}

	/** Share of its normal pace that a vehicle keeps on ground of this navigation cost. */
	grip(cost: number, wheeled: boolean) {
		const { wet, cover } = this.sky;
		if (cost <= 9) return 1 - 0.06 * cover;
		return 1 - (wheeled ? 0.3 : 0.2) * Math.max(cover ? 0 : wet, cover) * (cost > 13 ? 1 : 0.5);
	}

	/** Share of their normal pace that helicopters keep. */
	lift() {
		return 1 - 0.22 * this.gale();
	}

	/** How much further shots, shells and bombs stray. */
	scatter() {
		return 1 + 0.35 * this.gale();
	}

	/** How far vehicles have their lights on. */
	lights() {
		const { fog, thunder, snow } = this.sky;
		return clamp(this.darkness() + 0.6 * fog + 0.45 * thunder + 0.35 * snow, 0, 1);
	}
}
