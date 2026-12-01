import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
	BATTLESHIP_FLEET,
	BATTLESHIP_SIZE,
	createRandomBoard,
	getCellState,
	isGameComplete,
	isValidShot,
	remainingShipCount,
	toPublicBoard,
	updateBoard
} from '../src/battleship.js';
import { createRng } from '../src/rng.js';

/** A minimal board with one two-cell destroyer at (0, 0) and (1, 0). */
function destroyerBoard() {
	return {
		size: BATTLESHIP_SIZE,
		ships: [
			{
				id: 'destroyer',
				name: 'Destroyer',
				length: 2,
				cells: [
					{ x: 0, y: 0 },
					{ x: 1, y: 0 }
				],
				hits: 0,
				sunk: false
			}
		],
		shots: []
	};
}

describe('createRandomBoard', () => {
	it('places the full fleet inside the board without overlaps', () => {
		const board = createRandomBoard(createRng('fleet-test'));

		assert.equal(board.size, BATTLESHIP_SIZE);
		assert.equal(board.ships.length, BATTLESHIP_FLEET.length);
		assert.deepEqual(
			board.ships.map((ship) => [ship.name, ship.length]),
			BATTLESHIP_FLEET.map((ship) => [ship.name, ship.length])
		);
		assert.equal(board.shots.length, 0);

		const occupied = new Set();
		for (const ship of board.ships) {
			assert.equal(ship.cells.length, ship.length);
			assert.equal(ship.hits, 0);
			assert.equal(ship.sunk, false);

			const xs = new Set(ship.cells.map((cell) => cell.x));
			const ys = new Set(ship.cells.map((cell) => cell.y));
			assert.ok(
				xs.size === 1 || ys.size === 1,
				`${ship.name} must be horizontal or vertical`
			);

			for (const cell of ship.cells) {
				assert.ok(cell.x >= 0 && cell.x < BATTLESHIP_SIZE);
				assert.ok(cell.y >= 0 && cell.y < BATTLESHIP_SIZE);
				const key = `${cell.x},${cell.y}`;
				assert.ok(!occupied.has(key), `ships overlap at ${key}`);
				occupied.add(key);
			}
		}
	});

	it('is reproducible when given the same seeded generator', () => {
		const first = createRandomBoard(createRng('repeatable'));
		const second = createRandomBoard(createRng('repeatable'));

		assert.deepEqual(first, second);
	});

	it('defaults to Math.random and still returns a full fleet', () => {
		const board = createRandomBoard();
		assert.equal(board.ships.length, 5);
		assert.equal(board.shots.length, 0);
	});

	it('rejects a random function that leaves [0, 1)', () => {
		assert.throws(() => createRandomBoard(() => 1), RangeError);
		assert.throws(() => createRandomBoard('not a function'), TypeError);
	});
});

describe('isValidShot', () => {
	it('accepts unshot squares and rejects repeats and out-of-bounds coordinates', () => {
		const board = updateBoard(destroyerBoard(), 9, 9);

		assert.equal(isValidShot(board, 0, 0), true);
		assert.equal(isValidShot(board, 9, 9), false);
		assert.equal(isValidShot(board, -1, 0), false);
		assert.equal(isValidShot(board, 10, 0), false);
		assert.equal(isValidShot(board, 0.5, 3), false);
		assert.equal(isValidShot(board, Number.NaN, 3), false);
	});
});

describe('updateBoard', () => {
	it('records a miss without changing the input board', () => {
		const board = destroyerBoard();
		const before = structuredClone(board);
		const next = updateBoard(board, 5, 5);

		assert.deepEqual(board, before);
		assert.notEqual(next, board);
		assert.equal(next.shots.length, 1);
		assert.deepEqual(next.shots[0], {
			x: 5,
			y: 5,
			result: 'miss',
			shipId: null
		});
		assert.equal(next.ships[0].hits, 0);
		assert.equal(next.ships[0].sunk, false);
	});

	it('records hits and marks a ship sunk on its last cell', () => {
		const firstHit = updateBoard(destroyerBoard(), 0, 0);
		assert.equal(firstHit.shots[0].result, 'hit');
		assert.equal(firstHit.shots[0].shipId, 'destroyer');
		assert.equal(firstHit.ships[0].hits, 1);
		assert.equal(firstHit.ships[0].sunk, false);
		assert.equal(isGameComplete(firstHit), false);

		const secondHit = updateBoard(firstHit, 1, 0);
		assert.equal(secondHit.shots[1].result, 'sunk');
		assert.equal(secondHit.shots[1].shipId, 'destroyer');
		assert.equal(secondHit.ships[0].hits, 2);
		assert.equal(secondHit.ships[0].sunk, true);
		assert.equal(isGameComplete(secondHit), true);
	});

	it('rejects repeat shots and out-of-bounds shots', () => {
		const board = updateBoard(destroyerBoard(), 4, 4);

		assert.throws(() => updateBoard(board, 4, 4), RangeError);
		assert.throws(() => updateBoard(board, -1, 0), RangeError);
		assert.throws(() => updateBoard(board, 10, 10), RangeError);
		assert.throws(() => updateBoard(board, 1.5, 2), RangeError);
	});

	it('keeps two shots made in sequence and never mutates earlier boards', () => {
		const start = destroyerBoard();
		const one = updateBoard(start, 0, 0);
		const two = updateBoard(one, 5, 5);

		assert.equal(start.shots.length, 0);
		assert.equal(one.shots.length, 1);
		assert.equal(two.shots.length, 2);
		assert.deepEqual(
			two.shots.map((shot) => shot.result),
			['hit', 'miss']
		);
	});
});

describe('isGameComplete', () => {
	it('is true only when every ship is sunk', () => {
		const board = createRandomBoard(createRng('complete'));

		/** @type {ReturnType<typeof createRandomBoard>} */
		let current = board;
		let shots = 0;

		for (const ship of board.ships) {
			for (const cell of ship.cells) {
				current = updateBoard(current, cell.x, cell.y);
				shots += 1;
				assert.equal(
					isGameComplete(current),
					shots === board.ships.reduce((total, item) => total + item.length, 0)
				);
			}
		}

		assert.equal(isGameComplete(current), true);
	});
});

describe('getCellState and toPublicBoard', () => {
	it('reports unknown, ship, miss, hit, and sunk for a revealed board', () => {
		const board = updateBoard(destroyerBoard(), 9, 9);

		assert.equal(getCellState(board, 0, 0), 'ship');
		assert.equal(getCellState(board, 9, 9), 'miss');
		assert.equal(getCellState(board, 8, 8), 'unknown');

		const hit = updateBoard(board, 0, 0);
		assert.equal(getCellState(hit, 0, 0), 'hit');

		const sunk = updateBoard(hit, 1, 0);
		assert.equal(getCellState(sunk, 0, 0), 'sunk');
		assert.equal(getCellState(sunk, 1, 0), 'sunk');
	});

	it('hides every ship that is still afloat but keeps sunk ships and shots', () => {
		const sunkBoard = updateBoard(updateBoard(destroyerBoard(), 0, 0), 1, 0);
		const publicView = toPublicBoard(sunkBoard);

		assert.equal(publicView.ships.length, 1);
		assert.equal(publicView.ships[0].sunk, true);
		assert.equal(publicView.shots.length, 2);
		assert.equal(getCellState(publicView, 0, 0), 'sunk');
		assert.equal(remainingShipCount(publicView), 0);

		const hidden = toPublicBoard(destroyerBoard());
		assert.equal(hidden.ships.length, 0);
		assert.equal(getCellState(hidden, 0, 0), 'unknown');
		assert.equal(remainingShipCount(hidden), 0);
		assert.equal(remainingShipCount(destroyerBoard()), 1);
	});

	it('drops the ship id from hits on a ship that is still afloat', () => {
		const hit = updateBoard(destroyerBoard(), 0, 0);
		const hidden = toPublicBoard(hit);

		assert.equal(hidden.shots[0].result, 'hit');
		assert.equal(hidden.shots[0].shipId, null);

		const sunk = updateBoard(hit, 1, 0);
		const revealed = toPublicBoard(sunk);
		assert.ok(revealed.shots.every((shot) => shot.shipId === 'destroyer'));
	});

	it('never mutates the source board when masking', () => {
		const board = updateBoard(destroyerBoard(), 0, 0);
		const before = structuredClone(board);
		toPublicBoard(board);
		assert.deepEqual(board, before);
	});
});

describe('board validation', () => {
	it('rejects malformed boards instead of trusting stored data', () => {
		assert.throws(() => isValidShot({ size: 9, ships: [], shots: [] }, 0, 0), TypeError);
		assert.throws(
			() =>
				isGameComplete({
					size: 10,
					ships: [
						{
							id: 'a',
							name: 'A',
							length: 2,
							cells: [
								{ x: 0, y: 0 },
								{ x: 0, y: 0 }
							],
							hits: 0,
							sunk: false
						}
					],
					shots: []
				}),
			TypeError
		);
		assert.throws(
			() =>
				isValidShot(
					{
						size: 10,
						ships: [],
						shots: [
							{ x: 1, y: 1, result: 'miss', shipId: null },
							{ x: 1, y: 1, result: 'miss', shipId: null }
						]
					},
					2,
					2
				),
			TypeError
		);
	});
});
