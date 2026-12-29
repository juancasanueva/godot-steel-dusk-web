import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stage } from './world.ts';

const { Battle } = await import('../src/world/battle.ts');
const { Conditions } = await import('../src/world/conditions.ts');
const { Fx } = await import('../src/world/fx.ts');
const { SKIES } = await import('../src/world/light.ts');
const { UNITS } = await import('../src/world/catalog.ts');
const { model } = await import('../src/world/vehicle.ts');
type Models = import('../src/world/battle.ts').Models;

const ids = Object.keys(UNITS) as (keyof typeof UNITS)[];

async function field() {
	const set = await stage();
	const models = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await model(id)]))) as Models;
	const battle = new Battle(set, new Fx(set), models, new Conditions(SKIES.dusk));
	/** A building whose own middle cannot be driven over. */
	const house = set.city.buildings.findIndex(({ x, z }, id) => id > 1 && set.city.building(x, z) === id && !set.city.cost(x, z));
	return { battle, city: set.city, house };
}

const run = (battle: InstanceType<typeof Battle>, seconds: number) => {
	for (let t = 0; t < seconds; t += 0.05) battle.tick(0.05);
};

test('a fallen building lies in rubble that can be driven over', async () => {
	const { battle, city, house } = await field();
	const { x, z } = city.buildings[house];
	battle.damageBuilding(house, 1e6);
	run(battle, 3);
	assert.ok(battle.damage.collapsed.has(house));
	assert.equal(city.texels[house * 4], 1);
	assert.ok(city.cost(x, z) > 0);
});

test('a new battle starts in a city that stands again, for the eye, for shots and for the way', async () => {
	const { battle, city, house } = await field();
	const [roads, looks] = [city.nav.slice(), city.texels.slice()];
	battle.damageBuilding(house, 1e6);
	battle.damageBuilding(house + 1, 10);
	run(battle, 3);
	// One more that is still coming down, and whose ground is not open yet.
	battle.damageBuilding(house + 2, 1e6);
	battle.begin('nato');
	assert.equal(battle.damage.collapsed.size, 0);
	assert.deepEqual(city.nav, roads);
	assert.deepEqual(city.texels, looks);
	run(battle, 3);
	assert.deepEqual(city.nav, roads);
	assert.deepEqual(city.texels, looks);
	// It is as strong as before, too.
	battle.damageBuilding(house, 1);
	assert.ok(!battle.damage.collapsed.has(house));
});

test('clearing the map leaves the rubble', async () => {
	const { battle, house } = await field();
	battle.damageBuilding(house, 1e6);
	battle.clear();
	assert.ok(battle.damage.collapsed.has(house));
});

test('while the film runs, shots only scar buildings, and the staged one falls and stands up again', async () => {
	const { battle, city, house } = await field();
	battle.scored = false;
	for (let i = 0; i < 50; i++) battle.damageBuilding(house, 1e5);
	assert.equal(battle.damage.collapsed.size, 0);
	assert.ok(city.texels[house * 4 + 1] > 0.5);
	battle.topple(house);
	battle.topple(house);
	assert.deepEqual([...battle.damage.collapsed], [house]);
	battle.rebuild();
	assert.equal(battle.damage.collapsed.size, 0);
	battle.scored = true;
	battle.damageBuilding(house, 1e6);
	assert.ok(battle.damage.collapsed.has(house));
});
