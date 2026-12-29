import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stage } from './world.ts';

const { Battle } = await import('../src/world/battle.ts');
const { Cast } = await import('../src/world/cast.ts');
const { UNITS } = await import('../src/world/catalog.ts');
const { Conditions } = await import('../src/world/conditions.ts');
const { Fx } = await import('../src/world/fx.ts');
const { SKIES } = await import('../src/world/light.ts');
const { model } = await import('../src/world/vehicle.ts');
type Models = import('../src/world/battle.ts').Models;
type ModelId = import('../src/world/vehicle.ts').ModelId;

const STEP = 0.05;

async function film(ids: ModelId[]) {
	const set = await stage();
	const fx = new Fx(set);
	const models = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await model(id)]))) as Models;
	const battle = new Battle(set, fx, models, new Conditions(SKIES.dusk));
	battle.scored = false;
	const cast = new Cast(battle, fx);
	const run = (at: number, seconds: number, each?: () => void) => {
		for (let t = 0; t < seconds; t += STEP) {
			cast.tick(at, STEP);
			battle.tick(STEP);
			fx.tick(STEP);
			each?.();
		}
	};
	return { set, battle, run };
}

const all = [...Object.keys(UNITS), 'f35', 'su34'] as ModelId[];

test('the battle behind the page goes on for minutes without growing', async () => {
	const { set, battle, run } = await film(all);
	const most = (seconds: number) => {
		let things = 0;
		run(2, seconds, () => (things = Math.max(things, set.casters.length)));
		return things;
	};
	run(2, 60);
	const early = most(60);
	run(2, 120);
	assert.ok(most(60) < early * 1.25);
	assert.ok(battle.units.filter(({ side }) => side === 'nato').length >= 12);
	assert.ok(battle.units.length <= 18);
	assert.ok(battle.damage.collapsed.size > 0);
});

test('every visit finds the street as it was', async () => {
	const { battle, run } = await film(all);
	run(2, 30);
	assert.ok(battle.damage.collapsed.size > 0);
	run(5, 1);
	assert.equal(battle.damage.collapsed.size, 0);
	run(0, 1);
	assert.deepEqual(battle.units.map(({ id }) => id), ['leopard2a7', 'm1a2']);
});

test('scenes do without the vehicles that have not arrived', async () => {
	const { battle, run } = await film(['leopard2a7']);
	for (const at of [0, 2, 5]) run(at, 20);
	assert.ok(battle.units.every(({ id }) => id === 'leopard2a7'));
});
