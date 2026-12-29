/** The rules of the campaign map, as in the game: only a place that touches your own ground can be attacked. */
export type Side = 'blue' | 'red';
export type Owners = Readonly<Record<string, Side>>;

export interface Ground {
	id: string;
	neighbours: readonly string[];
	/** The side whose homeland touches this place, so it can be attacked from the start. */
	entry: Side | null;
}

export const enemyOf = (side: Side): Side => (side === 'blue' ? 'red' : 'blue');

export function setUp(ground: readonly Ground[], side: Side, held: readonly string[] = []): Owners {
	return Object.fromEntries(ground.map(({ id }) => [id, held.includes(id) ? side : enemyOf(side)]));
}

export function targets(ground: readonly Ground[], owners: Owners, side: Side): string[] {
	return ground
		.filter(({ id, neighbours, entry }) => owners[id] !== side && (entry === side || neighbours.some((other) => owners[other] === side)))
		.map(({ id }) => id);
}

export function take(ground: readonly Ground[], owners: Owners, side: Side, id: string): Owners {
	return targets(ground, owners, side).includes(id) ? { ...owners, [id]: side } : owners;
}

export function held(owners: Owners, side: Side): number {
	return Object.values(owners).filter((owner) => owner === side).length;
}

/** Whether a border is part of the front. The lands outside never change hands: west is BLUE, east is RED. */
export function isFront(owners: Owners, a: string, b: string): boolean {
	const holder = (id: string): Side | undefined => (id === 'west' ? 'blue' : id === 'east' ? 'red' : owners[id]);
	return holder(a) !== holder(b);
}
