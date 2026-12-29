// Watches how long pictures take, and says how many pixels this machine can draw.

/** Pictures that are judged together: this many, or fewer when they take longer than these seconds. */
const WINDOW = 50;
const FEWEST = 8;
const LONGEST = 1.2;
/** Pictures after a change that still suffer from it. */
const SETTLE = 12;
/** Seconds for a picture: above the first there are too many pixels, above the second there is no point in going on. */
const SLOW = 1 / 42;
const HOPELESS = 1 / 20;
/** Whatever takes longer was a pause and not a picture. */
const PAUSE = 0.5;
/** What is left of each side after a step, and after one on a machine that is far too slow. */
const STEP = 0.8;
const LEAP = 0.6;
const LEAST = 0.5;
/** Fewer pixels have to save at least this share of the time. */
const WORTH = 0.08;

const middle = (times: number[]) => [...times].sort((a, b) => a - b)[times.length >> 1];

export class Pace {
	/** Share of the pixels along each side. */
	scale = 1;
	private times: number[] = [];
	private total = 0;
	private skip = SETTLE;
	private slow = 0;
	/** The time before the last change. */
	private before = Infinity;
	/** Set when the number of pixels turned out not to matter. */
	private settled = false;

	/** Takes the seconds since the last picture. Returns the new share when it changes, 0 when it is better to stop, else null. */
	feed(delta: number): number | null {
		if (delta > PAUSE) return null;
		if (this.skip > 0) {
			this.skip--;
			return null;
		}
		this.total += delta;
		const count = this.times.push(delta);
		if (count < WINDOW && (count < FEWEST || this.total < LONGEST)) return null;
		// The middle one, because a single long picture says nothing.
		const time = middle(this.times);
		this.clear();
		if (time < SLOW) {
			this.slow = 0;
			this.before = Infinity;
			return null;
		}
		if (this.before < Infinity && time > this.before * (1 - WORTH)) {
			this.settled = true;
			this.before = Infinity;
			if (time < HOPELESS) return this.change(1);
		}
		// Twice in a row, so that a busy moment does not count.
		if (++this.slow < 2) return null;
		if (this.settled || this.scale <= LEAST) return time > HOPELESS ? (this.scale = 0) : null;
		this.before = time;
		return this.change(Math.max(this.scale * (time > HOPELESS ? LEAP : STEP), LEAST));
	}

	/** Pictures that come right after a pause are not judged. */
	rest(): null {
		this.skip = SETTLE;
		this.clear();
		return null;
	}

	private clear() {
		this.times = [];
		this.total = 0;
	}

	private change(scale: number) {
		this.scale = scale;
		this.slow = 0;
		this.rest();
		return scale;
	}
}
