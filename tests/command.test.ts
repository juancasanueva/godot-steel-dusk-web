import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { stage } from './world.ts';

const { Battle } = await import('../src/world/battle.ts');
const { Command } = await import('../src/world/command.ts');
const { UNITS } = await import('../src/world/catalog.ts');
const { Conditions } = await import('../src/world/conditions.ts');
const { Fx } = await import('../src/world/fx.ts');
const { SKIES } = await import('../src/world/light.ts');
const { model } = await import('../src/world/vehicle.ts');
type Models = import('../src/world/battle.ts').Models;
type ModelId = import('../src/world/vehicle.ts').ModelId;

const STEP = 0.05;
const SCREEN = { width: 1440, height: 900 };

async function war() {
	const set = await stage();
	const fx = new Fx(set);
	const ids = [...Object.keys(UNITS), 'f35', 'su34', 'drone'] as ModelId[];
	const models = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await model(id)]))) as Models;
	const battle = new Battle(set, fx, models, new Conditions(SKIES.dusk));
	battle.scored = false;
	const camera = new PerspectiveCamera(46, SCREEN.width / SCREEN.height, 1, 5000);
	const command = new Command(battle, camera);
	command.begin(SCREEN);
	const run = (seconds: number, until?: () => boolean) => {
		for (let t = 0; t < seconds && !until?.(); t += STEP) {
			const { x, y, z, yaw, pitch, fov } = command.pose(STEP);
			camera.position.set(x, y, z);
			camera.rotation.set(pitch, yaw, 0, 'YXZ');
			camera.fov = fov;
			camera.updateProjectionMatrix();
			camera.updateMatrixWorld();
			battle.tick(STEP);
			fx.tick(STEP);
		}
	};
	run(1);
	/** The pixel at which something is seen. */
	const pixel = (at: Vector3) => {
		const p = at.clone().project(camera);
		return [((p.x + 1) / 2) * SCREEN.width, ((1 - p.y) / 2) * SCREEN.height] as const;
	};
	/** No enemies, so that nothing gets in the way. */
	const calm = () => {
		battle.commanders = [];
		for (const unit of [...battle.units]) if (!command.mine.includes(unit)) unit.remove();
		battle.units = [...command.mine];
	};
	return { battle, command, camera, run, pixel, calm };
}

const spread = (units: { position: Vector3 }[], at: Vector3) => Math.max(...units.map(({ position }) => Math.hypot(position.x - at.x, position.z - at.z)));

test('the platoon drives to the ground that is pressed', async () => {
	const { battle, command, run, pixel, calm } = await war();
	calm();
	const goal = battle.onGround({ x: 62, z: 262 });
	const order = command.press(...pixel(goal));
	assert.equal(order?.kind, 'drive');
	assert.ok(order.at.distanceTo(goal) < 2);
	run(14);
	assert.equal(command.mine.length, 3);
	assert.ok(spread(command.mine, goal) < 24);
});

test('pressing the sky gives no order', async () => {
	const { command, run, calm } = await war();
	calm();
	command.zoom(0.1);
	command.turn(0, -1);
	run(2);
	assert.equal(command.press(SCREEN.width / 2, 1), null);
	assert.ok(command.mine.every(({ order }) => order === 'hold'));
});

test('pressing an enemy makes the platoon fire at it', async () => {
	const { battle, command, run, pixel, calm } = await war();
	calm();
	const enemy = battle.spawn('t90m', battle.onGround({ x: 60, z: 210 }), Math.PI);
	run(0.6);
	const order = command.press(...pixel(enemy.aimPoint()));
	assert.equal(order?.kind, 'fire');
	assert.ok(command.mine.every(({ order, focus }) => order === 'attack' && focus === enemy));
	run(40, () => !enemy.alive);
	assert.equal(enemy.alive, false);
});

test('pressing an own vehicle leads it alone, and pressing it again leads all', async () => {
	const { battle, command, run, pixel, calm } = await war();
	calm();
	const [one, ...others] = command.mine;
	assert.equal(command.press(...pixel(one.aimPoint()))?.kind, 'select');
	assert.deepEqual(command.mine.map(({ selected }) => selected), [true, false, false]);
	command.press(...pixel(battle.onGround({ x: 62, z: 250 })));
	assert.equal(one.order, 'move');
	assert.ok(others.every(({ order }) => order === 'hold'));
	command.press(...pixel(one.aimPoint()));
	assert.ok(command.mine.every(({ selected }) => selected));
	run(0.1);
});

test('the commanders lead everyone but the platoon', async () => {
	const { battle, command, run } = await war();
	const [allies, mine] = [battle.units.filter((unit) => unit.side === 'nato' && !command.mine.includes(unit)), command.mine];
	const before = allies.map(({ position }) => position.clone());
	run(8);
	assert.ok(mine.every(({ order }) => order === 'hold'));
	assert.ok(allies.length > 2 && allies.every(({ position }, i) => position.distanceTo(before[i]) > 20));
});

test('support is called with the next press, and then takes its time', async () => {
	const { battle, command, run, pixel, calm } = await war();
	calm();
	command.armed = 'airstrike';
	const spot = battle.onGround({ x: 62, z: 200 });
	assert.equal(command.press(...pixel(spot))?.kind, 'call');
	assert.equal(command.armed, null);
	assert.equal(battle.supports.flyers.length, 1);
	assert.ok(command.wait.airstrike > 10);
	assert.equal(command.call('airstrike', spot), false);
	run(command.wait.airstrike + 1);
	assert.equal(command.wait.airstrike, 0);
	assert.equal(command.call('airstrike', spot), true);
});

test('keys drive the platoon the way the camera looks, and fire at the nearest enemy', async () => {
	const { battle, command, run, camera, calm } = await war();
	calm();
	const from = command.mine[0].position.clone();
	command.steer(0, 1);
	run(4);
	const way = camera.getWorldDirection(new Vector3()).setY(0).normalize();
	const gone = command.mine[0].position.clone().sub(from).setY(0);
	assert.ok(gone.length() > 15);
	assert.ok(gone.normalize().dot(way) > 0.7);
	assert.equal(command.fire(), null);
	const enemy = battle.spawn('bmp3', command.mine[0].position.clone().add(new Vector3(0, 0, -90)), 0);
	run(0.6);
	assert.equal(command.fire()?.kind, 'fire');
	assert.equal(command.mine[0].focus, enemy);
});

test('when the platoon is lost, another one arrives and the camera finds it', async () => {
	const { command, run } = await war();
	for (const unit of command.mine) unit.suffer(1e6, null);
	run(0.2);
	assert.equal(command.mine.length, 0);
	run(10, () => command.mine.length > 0);
	assert.equal(command.mine.length, 3);
	assert.ok(command.mine.every(({ selected, led }) => selected && led));
});

test('a battle has an end, and the film gets its street back', async () => {
	const { battle, command, run } = await war();
	battle.sides.russia.tickets = 0;
	run(0.1);
	assert.equal(command.winner, 'nato');
	assert.equal(command.press(700, 700), null);
	command.end();
	assert.equal(battle.scored, false);
	assert.equal(battle.player, null);
	assert.equal(battle.units.length, 0);
	assert.equal(battle.damage.collapsed.size, 0);
});
