// What a hit does, from the game's `ballistics.gd`, and the small sums its scripts share.
import type { Vector3 } from 'three';
import type { UnitDef, Weapon } from './catalog';
import { clamp } from './light';

const DEGREE = Math.PI / 180;
const FRONT_ARC = 52 * DEGREE;
const REAR_ARC = 125 * DEGREE;
/** Below this share of the armour a round bounces off. */
const BOUNCE_BELOW = 0.62;
const OVERMATCH = 1.25;
/** Share of the penetration that is lost at the end of the range. */
const RANGE_LOSS = 0.15;
const RANK_DAMAGE = [0, 250, 700, 1500];
export const TOP_RANK = RANK_DAMAGE.length - 1;

/** Moves a number towards another one by a fixed step. */
export function approach(from: number, to: number, step: number) {
	return Math.abs(to - from) <= step ? to : from + Math.sign(to - from) * step;
}

/** The same angle between -PI and PI. */
export function wrap(angle: number) {
	const turn = Math.PI * 2;
	return ((((angle + Math.PI) % turn) + turn) % turn) - Math.PI;
}

export const between = (low: number, high: number) => low + Math.random() * (high - low);

export type Plate = keyof UnitDef['armour'];

/** The plate that a round flying along `travel` hits on a vehicle looking along `forward`. */
export function facing(forward: Vector3, travel: Vector3): Plate {
	const long = Math.hypot(forward.x, forward.z) * Math.hypot(travel.x, travel.z);
	if (long < 1e-6) return 'side';
	const angle = Math.acos(clamp(-(forward.x * travel.x + forward.z * travel.z) / long, -1, 1));
	return angle <= FRONT_ARC ? 'front' : angle >= REAR_ARC ? 'rear' : 'side';
}

/** What is left of a hit behind the armour; 0 when it bounces off. */
export function damage(amount: number, penetration: number, armour: number) {
	const ratio = penetration / Math.max(armour, 1);
	if (ratio < BOUNCE_BELOW) return 0;
	if (ratio < 1) return amount * (0.3 + ((ratio - BOUNCE_BELOW) / (1 - BOUNCE_BELOW)) * 0.7);
	return amount * Math.min(1 + (ratio - 1) * 0.25, OVERMATCH);
}

export function penetrationAt(penetration: number, distance: number, reach: number) {
	return penetration * (1 - RANGE_LOSS * clamp(distance / reach, 0, 1));
}

export function splash(amount: number, distance: number, radius: number) {
	return distance >= radius ? 0 : amount * (1 - (distance / radius) ** 1.5);
}

export function rankFor(dealt: number) {
	return RANK_DAMAGE.findLastIndex((wanted) => dealt >= wanted);
}

export function canTarget(weapon: Weapon, airborne: boolean) {
	if (weapon.kind === 'sam') return airborne;
	return weapon.kind === 'autocannon' || !airborne;
}

/** Howitzers and SAMs need no free line to their target. */
export const lobbed = (weapon: Weapon) => weapon.kind === 'howitzer' || weapon.kind === 'sam';
