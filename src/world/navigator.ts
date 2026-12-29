// Weighted grid search, a port of `navigator.gd`. The game searches on another thread; here each search is spread over pictures instead.
import { Vector3 } from 'three';
import type { City } from './city';
import { clamp } from './light';

const RUBBLE = 34;
const BASE_COST = 8;
const DIAGONAL = Math.SQRT2;
/** Milliseconds of search per picture. */
const BUDGET = 1.5;
const NEXT = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
const AROUND = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]] as const;

interface Request {
	from: Vector3;
	to: Vector3;
	done: (path: Vector3[]) => void;
}

/** The cells still to be looked at, the most promising one first. */
class Heap {
	private readonly cells: number[] = [];
	private readonly ranks: number[] = [];

	get size() {
		return this.cells.length;
	}

	clear() {
		this.cells.length = this.ranks.length = 0;
	}

	push(cell: number, rank: number) {
		const { cells, ranks } = this;
		let i = cells.length;
		while (i > 0) {
			const up = (i - 1) >> 1;
			if (ranks[up] <= rank) break;
			cells[i] = cells[up];
			ranks[i] = ranks[up];
			i = up;
		}
		cells[i] = cell;
		ranks[i] = rank;
	}

	pop() {
		const { cells, ranks } = this;
		const first = cells[0];
		const cell = cells.pop()!;
		const rank = ranks.pop()!;
		const size = cells.length;
		if (size) {
			let i = 0;
			for (;;) {
				let low = i * 2 + 1;
				if (low >= size) break;
				if (low + 1 < size && ranks[low + 1] < ranks[low]) low++;
				if (ranks[low] >= rank) break;
				cells[i] = cells[low];
				ranks[i] = ranks[low];
				i = low;
			}
			cells[i] = cell;
			ranks[i] = rank;
		}
		return first;
	}
}

export class Navigator {
	private readonly size: number;
	private readonly costs: Uint8Array;
	private readonly spent: Float32Array;
	private readonly before: Int32Array;
	/** The search that last reached a cell, and the one that settled it. */
	private readonly seen: Uint32Array;
	private readonly settled: Uint32Array;
	private readonly open = new Heap();
	private round = 0;
	private queue: Request[] = [];
	private current: { request: Request; start: number; goal: number } | null = null;
	private opened: number[] = [];
	/** Cells that were blocked before a building fell on them. */
	private rubble: number[] = [];

	constructor(private readonly city: City) {
		this.size = city.head.navSize;
		this.costs = city.nav;
		const count = this.size * this.size;
		this.spent = new Float32Array(count);
		this.before = new Int32Array(count);
		this.seen = new Uint32Array(count);
		this.settled = new Uint32Array(count);
	}

	/** Queues a search. `done` receives the way, empty when there is none. */
	request(from: Vector3, to: Vector3, done: Request['done']) {
		this.queue.push({ from: from.clone(), to: to.clone(), done });
	}

	tick(budget = BUDGET) {
		const until = performance.now() + budget;
		do {
			if (this.current) {
				const path = this.search(this.current, until);
				if (!path) return;
				const { done } = this.current.request;
				this.current = null;
				done(path);
			}
			// The grid never changes while a search is running.
			for (const id of this.opened) this.openNow(id);
			this.opened = [];
			const request = this.queue.shift();
			if (!request) return;
			this.begin(request);
		} while (performance.now() < until);
	}

	clear() {
		this.queue = [];
		this.current = null;
	}

	private begin(request: Request) {
		const start = this.nearestOpen(this.city.cell(request.from.x, request.from.z));
		const goal = this.nearestOpen(this.city.cell(request.to.x, request.to.z));
		this.current = { request, start, goal };
		this.open.clear();
		this.round++;
		if (start < 0 || goal < 0) return;
		this.spent[start] = 0;
		this.before[start] = -1;
		this.seen[start] = this.round;
		this.open.push(start, 0);
	}

	/** Goes on with a search. Returns nothing while it needs more time. */
	private search({ request, goal }: NonNullable<Navigator['current']>, until: number): Vector3[] | null {
		const { size, costs, spent, before, seen, settled, open, round } = this;
		const goalX = goal % size;
		const goalY = Math.floor(goal / size);
		for (let steps = 1; open.size; steps++) {
			if (steps % 256 === 0 && performance.now() >= until) return null;
			const cell = open.pop();
			if (cell === goal) return this.way(goal, request.to);
			if (settled[cell] === round) continue;
			settled[cell] = round;
			const x = cell % size;
			const y = (cell - x) / size;
			for (const [dx, dy] of NEXT) {
				const nx = x + dx;
				const ny = y + dy;
				if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
				const next = ny * size + nx;
				if (!costs[next] || settled[next] === round) continue;
				// No cutting of corners.
				if (dx && dy && (!costs[cell + dx] || !costs[cell + dy * size])) continue;
				const cost = spent[cell] + (dx && dy ? DIAGONAL : 1) * (costs[next] / BASE_COST);
				if (seen[next] === round && cost >= spent[next]) continue;
				seen[next] = round;
				spent[next] = cost;
				before[next] = cell;
				const ax = Math.abs(goalX - nx);
				const ay = Math.abs(goalY - ny);
				open.push(next, cost + Math.max(ax, ay) + (DIAGONAL - 1) * Math.min(ax, ay));
			}
		}
		return [];
	}

	private way(goal: number, to: Vector3) {
		const cells: number[] = [];
		for (let cell = goal; cell >= 0; cell = this.before[cell]) cells.push(cell);
		const out = this.straighten(cells.reverse());
		if (goal === this.city.cell(to.x, to.z)) out[out.length - 1] = this.city.onGround(to);
		return out;
	}

	/** Drops every waypoint that can be skipped without touching a wall or leaving the cheap way. */
	private straighten(cells: number[]) {
		const out = [this.city.cellCentre(cells[0])];
		let anchor = 0;
		for (let i = 1; i < cells.length; ) {
			let reach = i;
			for (let probe = i; probe < cells.length && probe - anchor <= 40 && this.clearWay(cells[anchor], cells[probe], this.worst(cells, anchor, probe)); probe += probe - i < 3 ? 1 : 4) reach = probe;
			out.push(this.city.cellCentre(cells[reach]));
			anchor = reach;
			i = reach + 1;
		}
		return out;
	}

	private worst(cells: number[], from: number, to: number) {
		return Math.max(this.costs[cells[from]], this.costs[cells[to]], this.costs[cells[(from + to) >> 1]]) + 2;
	}

	private clearWay(a: number, b: number, limit: number) {
		const { size, costs } = this;
		const ax = a % size;
		const ay = Math.floor(a / size);
		const dx = (b % size) - ax;
		const dy = Math.floor(b / size) - ay;
		const steps = Math.max(Math.abs(dx), Math.abs(dy)) * 2;
		for (let s = 1; s < steps; s++) {
			const cost = costs[Math.round(ay + (dy * s) / steps) * size + Math.round(ax + (dx * s) / steps)];
			if (!cost || cost > limit) return false;
		}
		return true;
	}

	isOpen(p: Vector3) {
		return this.city.cost(p.x, p.z) > 0;
	}

	/** The closest cell that can be driven over, or -1. */
	nearestOpen(cell: number, limit = 60) {
		const { size, costs } = this;
		if (cell >= 0 && costs[cell]) return cell;
		if (cell < 0) return -1;
		const x = cell % size;
		const y = Math.floor(cell / size);
		for (let ring = 1; ring < limit; ring++) {
			let best = -1;
			let near = Infinity;
			for (let d = -ring; d <= ring; d++) {
				for (const [dx, dy] of [[d, -ring], [d, ring], [-ring, d], [ring, d]]) {
					const nx = x + dx;
					const ny = y + dy;
					if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
					const distance = Math.hypot(dx, dy);
					if (distance < near && costs[ny * size + nx]) {
						best = ny * size + nx;
						near = distance;
					}
				}
			}
			if (best >= 0) return best;
		}
		return -1;
	}

	/** Open parking spots around a point, nearest first. */
	formation(centre: Vector3, count: number, spacing: number) {
		const { city } = this;
		const out: Vector3[] = [];
		const origin = this.isOpen(centre) ? centre : city.cellCentre(Math.max(this.nearestOpen(city.cell(centre.x, centre.z)), 0));
		for (let ring = 0; out.length < count && ring < 14; ring++) {
			const slots = ring ? ring * 6 : 1;
			for (let k = 0; k < slots && out.length < count; k++) {
				const angle = (Math.PI * 2 * k) / slots + ring * 0.4;
				const p = new Vector3(origin.x + Math.cos(angle) * ring * spacing, 0, origin.z + Math.sin(angle) * ring * spacing);
				if (this.isOpen(p)) out.push(city.onGround(p));
			}
		}
		while (out.length < count) out.push(city.onGround(origin));
		return out;
	}

	/** Rubble can be driven over, slowly. */
	openBuilding(id: number) {
		if (this.current) this.opened.push(id);
		else this.openNow(id);
	}

	/** Blocks the ground of fallen buildings again. Drops every search, because the grid may not change during one. */
	rebuild() {
		this.clear();
		for (const cell of this.rubble) this.costs[cell] = 0;
		this.rubble = [];
		this.opened = [];
	}

	private openNow(id: number) {
		const { city, size, costs } = this;
		const { ids } = city;
		const { x, z, radius } = city.buildings[id];
		const centre = city.cell(x, z);
		if (centre < 0) return;
		const cx = centre % size;
		const cy = Math.floor(centre / size);
		const reach = Math.floor((radius * 2.6) / city.head.navCell) + 3;
		for (let y = clamp(cy - reach, 0, size); y < clamp(cy + reach + 1, 0, size); y++) {
			for (let x = clamp(cx - reach, 0, size); x < clamp(cx + reach + 1, 0, size); x++) {
				if (costs[y * size + x]) continue;
				let mine = false;
				let other = false;
				for (const [dx, dy] of AROUND) {
					if (x + dx < 0 || y + dy < 0 || x + dx >= size || y + dy >= size) continue;
					const owner = ids[(y + dy) * size + x + dx];
					mine ||= owner === id;
					other ||= owner !== 0 && owner !== id;
				}
				if (!mine || other) continue;
				costs[y * size + x] = RUBBLE;
				this.rubble.push(y * size + x);
			}
		}
	}
}
