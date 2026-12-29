import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { stage } from './world.ts';

const { Vehicle, model, isUnit } = await import('../src/world/vehicle.ts');
type ModelId = import('../src/world/vehicle.ts').ModelId;

const ids = readdirSync(new URL('../public/world/vehicles', import.meta.url)).map((file) => file.replace('.bin', '') as ModelId);

test('every packed model becomes a vehicle, with its parts where the game has them', async () => {
	const set = await stage();
	let straight = 0;
	for (const id of ids) {
		const shape = await model(id);
		const vehicle = new Vehicle(set, shape, 'nato');
		for (const { name, at, turn } of shape.parts) {
			if (shape.parts.filter((part) => part.name === name).length > 1) continue;
			const node = vehicle.group.getObjectByName(name);
			assert.ok(node, `${id} has no ${name}`);
			assert.deepEqual(node.position.toArray(), at, `${id} ${name}`);
			// The packed files say null for a part that is not turned.
			assert.deepEqual(node.quaternion.toArray(), turn ?? [0, 0, 0, 1], `${id} ${name}`);
			if (turn === null) straight++;
		}
		assert.ok(vehicle.meshes.length, `${id} has nothing to draw`);
	}
	assert.ok(ids.filter(isUnit).length === 14 && straight > 0);
});
