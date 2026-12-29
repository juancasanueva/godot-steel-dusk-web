// Supply, tickets and statistics of one side, a port of `side_state.gd`.
import { SUPPORTS, type Side, type SupportId } from './catalog';

export const UNIT_LIMIT = 20;
const START_TICKETS = 600;
const BLEED = 0.62;

export class SideState {
	supply = 420;
	tickets = START_TICKETS;
	incomeFactor = 1;
	readonly cooldowns: Record<SupportId, number> = { drone: 0, barrage: 0, airstrike: 0 };
	kills = 0;
	/** Destroyed ones of the enemy. */
	helicopters = 0;
	losses = 0;
	dealt = 0;
	/** Vehicles that have reached the highest rank in this battle. */
	aces = 0;

	constructor(readonly side: Side) {}

	/** Supply for each second. */
	income(points: number) {
		return (4.2 + 1.9 * points) * this.incomeFactor;
	}

	earn(points: number, delta: number) {
		this.supply = Math.min(this.supply + this.income(points) * delta, 2000);
		for (const id of Object.keys(SUPPORTS) as SupportId[]) this.cooldowns[id] = Math.max(this.cooldowns[id] - delta, 0);
	}

	spend(cost: number) {
		if (cost > this.supply) return false;
		this.supply -= cost;
		return true;
	}

	loseUnit(cost: number) {
		this.losses++;
		this.tickets = Math.max(this.tickets - cost * 0.11, 0);
	}

	/** Whoever holds fewer points loses tickets. */
	static bleed(first: SideState, second: SideState, lead: number, delta: number) {
		const loser = lead > 0 ? second : first;
		loser.tickets = Math.max(loser.tickets - Math.abs(lead) * BLEED * delta, 0);
	}
}
