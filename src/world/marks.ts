// What is written over the battle: health, points, orders and hits. Drawn flat, over the picture of the city.
import { Vector3 } from 'three';
import type { Battle } from './battle';
import { COLOURS } from './catalog';
import { MINE, type Command, type Order } from './command';
import type { Rgb } from './light';

const ORDER_TIME = 0.7;
const FLOAT_TIME = 1.3;
const css = (colour: Rgb, share = 1) => `rgb(${colour.map((part) => Math.round(part * 255)).join(' ')} / ${share})`;
const INK = 'rgb(27 20 42 / 0.8)';
const NEUTRAL: Rgb = [0.86, 0.82, 0.92];

export class Marks {
	private readonly brush: CanvasRenderingContext2D;
	private orders: { order: Order; age: number }[] = [];
	private floats: { at: Vector3; text: string; colour: Rgb; age: number }[] = [];

	constructor(private readonly canvas: HTMLCanvasElement, private readonly battle: Battle, private readonly command: Command) {
		this.brush = canvas.getContext('2d')!;
	}

	order(order: Order) {
		this.orders.push({ order, age: 0 });
	}

	float(at: Vector3, text: string, colour: Rgb) {
		this.floats.push({ at: at.clone(), text, colour, age: 0 });
	}

	draw(delta: number) {
		const { brush, canvas } = this;
		const ratio = Math.min(devicePixelRatio || 1, 2);
		const [width, height] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)];
		if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
		brush.setTransform(ratio, 0, 0, ratio, 0, 0);
		brush.clearRect(0, 0, width, height);
		brush.textAlign = 'center';
		brush.textBaseline = 'middle';
		this.points();
		this.health();
		this.orders = this.orders.filter((mark) => (mark.age += delta) < ORDER_TIME);
		for (const { order, age } of this.orders) this.ring(order, age / ORDER_TIME);
		this.floats = this.floats.filter((mark) => (mark.age += delta) < FLOAT_TIME);
		brush.font = "700 17px 'Barlow Semi Condensed', sans-serif";
		for (const { at, text, colour, age } of this.floats) {
			const spot = this.command.pixel(at);
			if (!spot) continue;
			const share = Math.min((FLOAT_TIME - age) * 3, 1);
			brush.lineWidth = 4;
			brush.strokeStyle = `rgb(27 20 42 / ${share * 0.8})`;
			brush.fillStyle = css(colour, share);
			brush.strokeText(text, spot.x, spot.y - 20 - age * 34);
			brush.fillText(text, spot.x, spot.y - 20 - age * 34);
		}
	}

	private points() {
		const { brush, battle, command } = this;
		brush.font = "700 16px 'Barlow Semi Condensed', sans-serif";
		for (const { letter, position, owner } of battle.points) {
			const spot = command.pixel(new Vector3(position.x, position.y + 27, position.z));
			if (!spot) continue;
			brush.beginPath();
			brush.arc(spot.x, spot.y, 14, 0, Math.PI * 2);
			brush.fillStyle = INK;
			brush.fill();
			brush.lineWidth = 3;
			brush.strokeStyle = css(owner ? COLOURS[owner] : NEUTRAL);
			brush.stroke();
			brush.fillStyle = '#f6f1ff';
			brush.fillText(letter, spot.x, spot.y + 1);
		}
	}

	private health() {
		const { brush, battle, command } = this;
		for (const unit of battle.units) {
			if (!unit.alive || !unit.spotted) continue;
			const { x, y, z } = unit.position;
			const spot = command.pixel(new Vector3(x, y + 8.5, z));
			if (!spot) continue;
			const wide = unit.led ? 46 : 32;
			const high = unit.led ? 6 : 4;
			brush.fillStyle = INK;
			brush.fillRect(spot.x - wide / 2 - 1, spot.y - 1, wide + 2, high + 2);
			brush.fillStyle = css(COLOURS[unit.side], unit.side === MINE && !unit.led ? 0.7 : 1);
			brush.fillRect(spot.x - wide / 2, spot.y, (wide * unit.health) / unit.def.health, high);
		}
	}

	private ring({ kind, at }: Order, share: number) {
		if (kind === 'select') return;
		const { brush, command } = this;
		const spot = command.pixel(at);
		const side = command.pixel(new Vector3(at.x + 6, at.y, at.z));
		const deep = command.pixel(new Vector3(at.x, at.y, at.z + 6));
		if (!spot || !side || !deep) return;
		// A circle on the ground, as the camera sees it.
		const reach = 1.5 - share;
		brush.save();
		brush.transform(side.x - spot.x, side.y - spot.y, deep.x - spot.x, deep.y - spot.y, spot.x, spot.y);
		brush.beginPath();
		brush.arc(0, 0, Math.max(reach, 0.1), 0, Math.PI * 2);
		brush.restore();
		brush.lineWidth = 4;
		brush.strokeStyle = css(kind === 'drive' ? [1, 0.76, 0.42] : COLOURS.russia, 1 - share);
		brush.stroke();
	}
}
