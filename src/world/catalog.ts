// Every vehicle of the game, number for number from its `unit_catalog.gd`.
import type { Rgb } from './light';

export type Side = 'nato' | 'russia';
export type WeaponKind = 'autocannon' | 'cannon' | 'howitzer' | 'missile' | 'sam';

export interface Weapon {
	kind: WeaponKind;
	damage: number;
	/** Rough millimetres of steel. */
	penetration: number;
	reload: number;
	range: number;
	minimum?: number;
	velocity: number;
	spread: number;
	splash?: number;
	traverse: number;
}

export interface UnitDef {
	name: string;
	faction: Side;
	role: 'scout' | 'ifv' | 'mbt' | 'heavy' | 'artillery' | 'sam' | 'helicopter';
	cost: number;
	health: number;
	length: number;
	width: number;
	armour: { front: number; side: number; rear: number };
	speed: number;
	turn: number;
	vision: number;
	radar?: number;
	wheeled?: boolean;
	air?: boolean;
	weapons: Weapon[];
}

/** Vehicles are drawn larger than life so they read from the air. */
export const SCALE = 1.45;
export const COLOURS: Record<Side, Rgb> = { nato: [0.3, 0.64, 1], russia: [1, 0.35, 0.3] };
export const opponent = (side: Side): Side => (side === 'nato' ? 'russia' : 'nato');

export const UNITS = {
	fennek: {
		name: 'Fennek', faction: 'nato', role: 'scout', cost: 90, health: 260, length: 5.7, width: 2.5, armour: { front: 60, side: 30, rear: 25 }, speed: 22, turn: 95, vision: 280, wheeled: true,
		weapons: [
			{ kind: 'autocannon', damage: 11, penetration: 70, reload: 0.24, range: 170, velocity: 300, spread: 0.9, traverse: 120 },
		],
	},
	brdm2: {
		name: 'BRDM-2', faction: 'russia', role: 'scout', cost: 85, health: 250, length: 5.75, width: 2.35, armour: { front: 55, side: 30, rear: 25 }, speed: 21, turn: 95, vision: 270, wheeled: true,
		weapons: [
			{ kind: 'autocannon', damage: 12, penetration: 75, reload: 0.26, range: 165, velocity: 300, spread: 1, traverse: 110 },
		],
	},
	bradley: {
		name: 'M2A3 Bradley', faction: 'nato', role: 'ifv', cost: 170, health: 620, length: 6.6, width: 3.3, armour: { front: 220, side: 130, rear: 70 }, speed: 16.5, turn: 70, vision: 220,
		weapons: [
			{ kind: 'autocannon', damage: 24, penetration: 170, reload: 0.32, range: 185, velocity: 320, spread: 0.7, traverse: 75 },
			{ kind: 'missile', damage: 420, penetration: 900, reload: 13, range: 235, velocity: 95, spread: 0, traverse: 75 },
		],
	},
	bmp3: {
		name: 'BMP-3', faction: 'russia', role: 'ifv', cost: 165, health: 580, length: 7.1, width: 3.3, armour: { front: 200, side: 120, rear: 65 }, speed: 17.5, turn: 72, vision: 215,
		weapons: [
			{ kind: 'autocannon', damage: 23, penetration: 165, reload: 0.3, range: 185, velocity: 320, spread: 0.8, traverse: 80 },
			{ kind: 'missile', damage: 390, penetration: 860, reload: 12, range: 230, velocity: 95, spread: 0, traverse: 80 },
		],
	},
	leopard2a7: {
		name: 'Leopard 2A7', faction: 'nato', role: 'mbt', cost: 280, health: 1150, length: 7.7, width: 3.75, armour: { front: 1000, side: 330, rear: 130 }, speed: 15, turn: 56, vision: 215,
		weapons: [
			{ kind: 'cannon', damage: 235, penetration: 830, reload: 5.2, range: 225, velocity: 330, spread: 0.55, traverse: 52 },
		],
	},
	t90m: {
		name: 'T-90M', faction: 'russia', role: 'mbt', cost: 265, health: 1080, length: 6.9, width: 3.75, armour: { front: 980, side: 310, rear: 120 }, speed: 14.5, turn: 54, vision: 205,
		weapons: [
			{ kind: 'cannon', damage: 240, penetration: 800, reload: 5.4, range: 220, velocity: 325, spread: 0.65, traverse: 46 },
		],
	},
	m1a2: {
		name: 'M1A2 Abrams', faction: 'nato', role: 'heavy', cost: 390, health: 1520, length: 7.9, width: 3.7, armour: { front: 1100, side: 380, rear: 140 }, speed: 13.5, turn: 50, vision: 210,
		weapons: [
			{ kind: 'cannon', damage: 285, penetration: 880, reload: 5.8, range: 230, velocity: 335, spread: 0.5, traverse: 46 },
		],
	},
	t14: {
		name: 'T-14 Armata', faction: 'russia', role: 'heavy', cost: 400, health: 1480, length: 8.7, width: 3.6, armour: { front: 1120, side: 370, rear: 140 }, speed: 14.5, turn: 52, vision: 215,
		weapons: [
			{ kind: 'cannon', damage: 290, penetration: 870, reload: 5.6, range: 230, velocity: 340, spread: 0.55, traverse: 50 },
		],
	},
	pzh2000: {
		name: 'PzH 2000', faction: 'nato', role: 'artillery', cost: 330, health: 520, length: 7.9, width: 3.6, armour: { front: 110, side: 80, rear: 50 }, speed: 11.5, turn: 38, vision: 150,
		weapons: [
			{ kind: 'howitzer', damage: 260, penetration: 420, reload: 6.5, range: 620, minimum: 95, velocity: 120, spread: 7, splash: 15, traverse: 30 },
		],
	},
	msta: {
		name: '2S19 Msta-S', faction: 'russia', role: 'artillery', cost: 320, health: 500, length: 7.2, width: 3.6, armour: { front: 100, side: 75, rear: 50 }, speed: 11.5, turn: 38, vision: 150,
		weapons: [
			{ kind: 'howitzer', damage: 270, penetration: 420, reload: 7, range: 600, minimum: 95, velocity: 120, spread: 8, splash: 15, traverse: 28 },
		],
	},
	iris_t: {
		name: 'IRIS-T SLM', faction: 'nato', role: 'sam', cost: 210, health: 340, length: 10.3, width: 2.6, armour: { front: 40, side: 30, rear: 25 }, speed: 14, turn: 60, vision: 190, radar: 420, wheeled: true,
		weapons: [
			{ kind: 'sam', damage: 250, penetration: 200, reload: 6.5, range: 400, velocity: 210, spread: 0, traverse: 90 },
		],
	},
	pantsir: {
		name: 'Pantsir-S1', faction: 'russia', role: 'sam', cost: 215, health: 360, length: 10.4, width: 2.9, armour: { front: 40, side: 30, rear: 25 }, speed: 14, turn: 60, vision: 190, radar: 360, wheeled: true,
		weapons: [
			{ kind: 'sam', damage: 240, penetration: 200, reload: 5, range: 340, velocity: 215, spread: 0, traverse: 90 },
			{ kind: 'autocannon', damage: 13, penetration: 80, reload: 0.2, range: 170, velocity: 330, spread: 1.1, traverse: 90 },
		],
	},
	ah64: {
		name: 'AH-64 Apache', faction: 'nato', role: 'helicopter', cost: 360, health: 500, length: 13, width: 5, air: true, armour: { front: 60, side: 50, rear: 40 }, speed: 31, turn: 100, vision: 260,
		weapons: [
			{ kind: 'missile', damage: 400, penetration: 950, reload: 7.5, range: 240, velocity: 110, spread: 0, traverse: 100 },
			{ kind: 'autocannon', damage: 17, penetration: 110, reload: 0.22, range: 165, velocity: 300, spread: 1.1, traverse: 100 },
		],
	},
	ka52: {
		name: 'Ka-52 Hokum', faction: 'russia', role: 'helicopter', cost: 350, health: 520, length: 13, width: 5, air: true, armour: { front: 60, side: 50, rear: 40 }, speed: 30, turn: 110, vision: 250,
		weapons: [
			{ kind: 'missile', damage: 385, penetration: 930, reload: 7, range: 235, velocity: 110, spread: 0, traverse: 100 },
			{ kind: 'autocannon', damage: 19, penetration: 120, reload: 0.27, range: 165, velocity: 300, spread: 1, traverse: 100 },
		],
	},
} satisfies Record<string, UnitDef>;

export type UnitId = keyof typeof UNITS;

const ROLE_ORDER: UnitDef['role'][] = ['scout', 'ifv', 'mbt', 'heavy', 'artillery', 'sam', 'helicopter'];

/** Help from off the map. */
export const SUPPORTS = {
	drone: { name: 'Recon drone', cost: 60, cooldown: 25, radius: 170, warning: 'Enemy drone incoming' },
	barrage: { name: 'Artillery barrage', cost: 170, cooldown: 50, radius: 42, warning: 'Enemy artillery barrage incoming' },
	airstrike: { name: 'Air strike', cost: 260, cooldown: 80, radius: 26, warning: 'Enemy air strike incoming' },
} as const;

export type SupportId = keyof typeof SUPPORTS;

/** What players read. */
export const SIDE_NAMES: Record<Side, string> = { nato: 'BLUE', russia: 'RED' };

/** Every vehicle a side can buy, lightest first. */
export function roster(side: Side) {
	const ids = Object.keys(UNITS) as UnitId[];
	return ROLE_ORDER.flatMap((role) => ids.filter((id) => UNITS[id].faction === side && UNITS[id].role === role));
}

/** The vehicles a side starts a battle with. */
export function openingForce(side: Side): UnitId[] {
	const team = roster(side);
	return [team[2], team[2], team[1], team[1], team[0]];
}
