import assert from 'node:assert/strict';
import { test } from 'node:test';
import { borders, places } from '../src/data/front.ts';
import { opening } from '../src/data/game.ts';
import { held, isFront, setUp, take, targets, type Side } from '../src/lib/campaign.ts';

const sides: Side[] = ['blue', 'red'];

test('a new campaign starts with nothing, and only the places at the own border can be attacked', () => {
	const owners = setUp(places, 'blue');
	assert.equal(held(owners, 'blue'), 0);
	assert.deepEqual(targets(places, owners, 'blue').sort(), ['cologne', 'frankfurt', 'friedrichstadt', 'leer', 'tuebingen']);
	assert.deepEqual(targets(places, setUp(places, 'red'), 'red').sort(), ['buckow', 'dresden', 'goerlitz', 'straubing', 'ummerstadt', 'wismar']);
});

test('taking a place opens its neighbours', () => {
	const before = setUp(places, 'blue');
	const after = take(places, before, 'blue', 'cologne');
	assert.equal(after.cologne, 'blue');
	assert.equal(held(before, 'blue'), 0);
	const open = targets(places, after, 'blue');
	for (const id of places.find((place) => place.id === 'cologne')!.neighbours) assert.ok(open.includes(id), id);
});

test('a place out of reach, or already taken, changes nothing', () => {
	const owners = setUp(places, 'blue', ['cologne']);
	assert.equal(take(places, owners, 'blue', 'goerlitz'), owners);
	assert.equal(take(places, owners, 'blue', 'cologne'), owners);
});

test('the opening names real places that could have been taken in that order or another', () => {
	for (const side of sides) {
		let owners = setUp(places, side);
		const left = new Set<string>(opening[side]);
		while (left.size > 0) {
			const next = targets(places, owners, side).find((id) => left.has(id));
			assert.ok(next, `${side} cannot reach ${[...left]}`);
			owners = take(places, owners, side, next);
			left.delete(next);
		}
	}
});

test('both sides can take all of Germany', () => {
	for (const side of sides) {
		let owners = setUp(places, side);
		for (let next = targets(places, owners, side)[0]; next; next = targets(places, owners, side)[0]) owners = take(places, owners, side, next);
		assert.equal(held(owners, side), places.length);
	}
});

test('the front runs only between the two sides', () => {
	const owners = setUp(places, 'blue', ['cologne']);
	assert.equal(isFront(owners, 'cologne', 'west'), false);
	assert.equal(isFront(owners, 'leer', 'west'), true);
	assert.equal(isFront(owners, 'berlin', 'east'), false);
	assert.equal(isFront(owners, 'cologne', 'leer'), true);
});

test('neighbours agree with each other and share a drawn border', () => {
	for (const place of places) {
		for (const other of place.neighbours) {
			assert.ok(places.find(({ id }) => id === other)?.neighbours.includes(place.id), `${place.id} and ${other}`);
			assert.ok(borders.some(({ a, b }) => (a === place.id && b === other) || (a === other && b === place.id)), `${place.id} and ${other}`);
		}
	}
});
