/**
 * Battleship rules shared by the API server and the browser.
 *
 * A battleship board is plain, serialisable data:
 *
 * ```js
 * {
 *   size: 10,
 *   ships: [
 *     {
 *       id: 'carrier',
 *       name: 'Carrier',
 *       length: 5,
 *       cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }, ...],
 *       hits: 0,
 *       sunk: false
 *     }
 *   ],
 *   shots: [
 *     { x: 4, y: 4, result: 'miss', shipId: null }
 *   ]
 * }
 * ```
 *
 * `x` is the column (0-9, displayed as A-J) and `y` is the row (0-9,
 * displayed as 1-10). Every function here is pure: a new board is returned and
 * the input is never mutated. No function touches the DOM, the network, a
 * clock, or a framework.
 *
 * @typedef {{ x: number, y: number }} Cell
 * @typedef {{
 *   id: string,
 *   name: string,
 *   length: number,
 *   cells: Cell[],
 *   hits: number,
 *   sunk: boolean
 * }} Ship
 * @typedef {{
 *   x: number,
 *   y: number,
 *   result: 'hit' | 'miss' | 'sunk',
 *   shipId: string | null
 * }} Shot
 * @typedef {{ size: number, ships: Ship[], shots: Shot[] }} Board
 */

/** The board is always square: 10 columns by 10 rows. */
export const BATTLESHIP_SIZE = 10;

/**
 * The classic five-ship fleet. The order is the order ships are placed in.
 * Ships may touch each other; they may not overlap or leave the board.
 */
export const BATTLESHIP_FLEET = Object.freeze([
	Object.freeze({ id: 'carrier', name: 'Carrier', length: 5 }),
	Object.freeze({ id: 'battleship', name: 'Battleship', length: 4 }),
	Object.freeze({ id: 'cruiser', name: 'Cruiser', length: 3 }),
	Object.freeze({ id: 'submarine', name: 'Submarine', length: 3 }),
	Object.freeze({ id: 'destroyer', name: 'Destroyer', length: 2 })
]);

const SHOT_RESULTS = new Set(['hit', 'miss', 'sunk']);

/**
 * @param {unknown} value
 * @returns {value is number}
 */
function isCoordinate(value) {
	return Number.isInteger(value) && value >= 0 && value < BATTLESHIP_SIZE;
}

/**
 * Deep-copy a board. Used so callers never share mutable objects with us.
 *
 * @param {Board} board
 * @returns {Board}
 */
function cloneBoard(board) {
	return {
		size: board.size,
		ships: board.ships.map((ship) => ({
			id: ship.id,
			name: ship.name,
			length: ship.length,
			cells: ship.cells.map((cell) => ({ x: cell.x, y: cell.y })),
			hits: ship.hits,
			sunk: ship.sunk
		})),
		shots: board.shots.map((shot) => ({ ...shot }))
	};
}

/**
 * Validate the shape of a board. Throws a TypeError when the data could not
 * have come from this package, so corrupt stored games fail loudly instead of
 * producing a wrong hit or a leaked ship.
 *
 * @param {unknown} board
 * @returns {asserts board is Board}
 */
export function assertBattleshipBoard(board) {
	if (!board || typeof board !== 'object') {
		throw new TypeError('A battleship board must be an object.');
	}

	const candidate = /** @type {{ size?: unknown, ships?: unknown, shots?: unknown }} */ (board);

	if (candidate.size !== BATTLESHIP_SIZE) {
		throw new TypeError(`A battleship board must be ${BATTLESHIP_SIZE} by ${BATTLESHIP_SIZE}.`);
	}

	if (!Array.isArray(candidate.ships) || !Array.isArray(candidate.shots)) {
		throw new TypeError('A battleship board must have ships and shots arrays.');
	}

	/** @type {Set<string>} */
	const occupied = new Set();
	/** @type {Set<string>} */
	const shipIds = new Set();

	for (const ship of candidate.ships) {
		if (!ship || typeof ship !== 'object') {
			throw new TypeError('Every ship must be an object.');
		}
		if (typeof ship.id !== 'string' || ship.id.length === 0) {
			throw new TypeError('Every ship needs a non-empty id.');
		}
		if (shipIds.has(ship.id)) {
			throw new TypeError(`Ship id "${ship.id}" is used twice.`);
		}
		shipIds.add(ship.id);
		if (typeof ship.name !== 'string' || ship.name.length === 0) {
			throw new TypeError('Every ship needs a name.');
		}
		if (!Number.isInteger(ship.length) || ship.length < 1) {
			throw new TypeError('Every ship needs a positive integer length.');
		}
		if (!Array.isArray(ship.cells) || ship.cells.length !== ship.length) {
			throw new TypeError('A ship must have exactly as many cells as its length.');
		}
		if (!Number.isInteger(ship.hits) || ship.hits < 0 || ship.hits > ship.length) {
			throw new TypeError('A ship hit count must be between 0 and its length.');
		}
		if (typeof ship.sunk !== 'boolean') {
			throw new TypeError('A ship must record whether it is sunk.');
		}

		for (const cell of ship.cells) {
			if (!cell || !isCoordinate(cell.x) || !isCoordinate(cell.y)) {
				throw new TypeError('Every ship cell must be on the 10 x 10 board.');
			}

			const key = `${cell.x},${cell.y}`;
			if (occupied.has(key)) {
				throw new TypeError(`Ships overlap at ${key}.`);
			}
			occupied.add(key);
		}
	}

	/** @type {Set<string>} */
	const firedAt = new Set();

	for (const shot of candidate.shots) {
		if (!shot || typeof shot !== 'object') {
			throw new TypeError('Every shot must be an object.');
		}
		if (!isCoordinate(shot.x) || !isCoordinate(shot.y)) {
			throw new TypeError('Every shot must be on the 10 x 10 board.');
		}
		if (!SHOT_RESULTS.has(shot.result)) {
			throw new TypeError('Every shot result must be hit, miss, or sunk.');
		}
		if (shot.shipId !== null && typeof shot.shipId !== 'string') {
			throw new TypeError('A shot shipId must be a string or null.');
		}

		const key = `${shot.x},${shot.y}`;
		if (firedAt.has(key)) {
			throw new TypeError(`The square ${key} was fired at more than once.`);
		}
		firedAt.add(key);
	}
}

/**
 * Validate that a random function returns numbers in [0, 1). Passing a seeded
 * generator is how callers make fleet placement reproducible.
 *
 * @param {unknown} random
 * @returns {asserts random is () => number}
 */
function assertRandom(random) {
	if (typeof random !== 'function') {
		throw new TypeError('random must be a function that returns a number in [0, 1).');
	}
}

/**
 * @param {() => number} random
 * @returns {number} A number in [0, 1).
 */
function draw(random) {
	const value = random();

	if (typeof value !== 'number' || !(value >= 0 && value < 1)) {
		throw new RangeError('random must return a number in [0, 1).');
	}

	return value;
}

/**
 * @param {() => number} random
 * @param {number} upperBound
 * @returns {number}
 */
function randomIndex(random, upperBound) {
	return Math.floor(draw(random) * upperBound);
}

/**
 * Create a board with a randomly placed fleet and no shots fired.
 *
 * Ships are horizontal or vertical, stay inside the board, and never overlap.
 * Touching is allowed, exactly as in the classic pen-and-paper game. The same
 * `random` sequence always produces the same fleet.
 *
 * @param {() => number} [random] A function returning numbers in [0, 1).
 * @returns {Board}
 */
export function createRandomBoard(random = Math.random) {
	assertRandom(random);

	// Each attempt lays out the whole fleet from scratch. A failed attempt is
	// unlikely, and restarting is simpler to reason about than backtracking.
	for (let attempt = 0; attempt < 50; attempt += 1) {
		/** @type {Ship[]} */
		const ships = [];
		/** @type {Set<string>} */
		const occupied = new Set();
		let placed = true;

		for (const specification of BATTLESHIP_FLEET) {
			/** @type {Cell[] | null} */
			let cells = null;

			for (let tryCount = 0; tryCount < 200; tryCount += 1) {
				const horizontal = draw(random) < 0.5;
				const span = specification.length;
				const maxX = horizontal ? BATTLESHIP_SIZE - span : BATTLESHIP_SIZE - 1;
				const maxY = horizontal ? BATTLESHIP_SIZE - 1 : BATTLESHIP_SIZE - span;
				const startX = randomIndex(random, maxX + 1);
				const startY = randomIndex(random, maxY + 1);

				/** @type {Cell[]} */
				const candidate = Array.from({ length: span }, (_, offset) =>
					horizontal
						? { x: startX + offset, y: startY }
						: { x: startX, y: startY + offset }
				);

				if (candidate.some((cell) => occupied.has(`${cell.x},${cell.y}`))) continue;
				cells = candidate;
				break;
			}

			if (!cells) {
				placed = false;
				break;
			}

			for (const cell of cells) occupied.add(`${cell.x},${cell.y}`);

			ships.push({
				id: specification.id,
				name: specification.name,
				length: specification.length,
				cells,
				hits: 0,
				sunk: false
			});
		}

		if (placed) return { size: BATTLESHIP_SIZE, ships, shots: [] };
	}

	// With 50 full attempts this is effectively unreachable, but failing loudly
	// is better than returning a board with a missing ship.
	throw new Error('Could not place the fleet on the board.');
}

/**
 * True when (x, y) is on the board and has not been fired at yet.
 *
 * The function is used by the client to keep dead squares out of the tab order
 * and by the server as the duplicate-shot check. It never throws for a bad
 * coordinate; it returns false. A malformed board still throws.
 *
 * @param {Board} board
 * @param {number} x Column, 0-9.
 * @param {number} y Row, 0-9.
 * @returns {boolean}
 */
export function isValidShot(board, x, y) {
	assertBattleshipBoard(board);

	if (!isCoordinate(x) || !isCoordinate(y)) return false;

	return !board.shots.some((shot) => shot.x === x && shot.y === y);
}

/**
 * Fire at (x, y) and return a new board that records the outcome.
 *
 * - Firing at water adds a `miss` shot.
 * - Firing at a ship adds a `hit` shot and increments that ship's hit count.
 * - When the final cell of a ship is hit, the shot result and the ship both
 *   become `sunk`, which is the signal both players are allowed to see.
 *
 * The original board is untouched. Invalid coordinates, repeat shots, and
 * mis-shaped boards throw instead of being silently ignored; callers that want
 * a gentle check should call `isValidShot` first.
 *
 * @param {Board} board
 * @param {number} x Column, 0-9.
 * @param {number} y Row, 0-9.
 * @returns {Board} A new board with the shot recorded.
 */
export function updateBoard(board, x, y) {
	assertBattleshipBoard(board);

	if (!isCoordinate(x) || !isCoordinate(y)) {
		throw new RangeError('Shot coordinates must be whole numbers between 0 and 9.');
	}
	if (!isValidShot(board, x, y)) {
		throw new RangeError(`The square (${x}, ${y}) has already been fired at.`);
	}

	const next = cloneBoard(board);
	const ship = next.ships.find((candidate) =>
		candidate.cells.some((cell) => cell.x === x && cell.y === y)
	);

	if (!ship) {
		next.shots.push({ x, y, result: 'miss', shipId: null });
		return next;
	}

	ship.hits += 1;
	ship.sunk = ship.hits >= ship.length;

	next.shots.push({
		x,
		y,
		result: ship.sunk ? 'sunk' : 'hit',
		shipId: ship.id
	});

	return next;
}

/**
 * True when no ship is still afloat. This is the single source of truth for
 * "the game is over" on both the server and the client.
 *
 * @param {Board} board
 * @returns {boolean}
 */
export function isGameComplete(board) {
	assertBattleshipBoard(board);

	return board.ships.every((ship) => ship.sunk);
}

/**
 * Describe one square for a UI, without ever inventing information the caller
 * does not have. When a board is masked with `toPublicBoard`, un-sunk ships are
 * absent, so their cells correctly read as `unknown`.
 *
 * @param {Board} board
 * @param {number} x Column, 0-9.
 * @param {number} y Row, 0-9.
 * @returns {'unknown' | 'ship' | 'miss' | 'hit' | 'sunk'}
 */
export function getCellState(board, x, y) {
	assertBattleshipBoard(board);

	const shot = board.shots.find((candidate) => candidate.x === x && candidate.y === y);
	if (shot) {
		if (shot.result === 'miss') return 'miss';

		const ship = board.ships.find((candidate) => candidate.id === shot.shipId);
		return ship?.sunk ? 'sunk' : 'hit';
	}

	const occupied = board.ships.some((ship) =>
		ship.cells.some((cell) => cell.x === x && cell.y === y)
	);

	return occupied ? 'ship' : 'unknown';
}

/**
 * Remove every ship that is still afloat. Shots stay, because both players may
 * see where shots landed and which ships are already sunk.
 *
 * This is the only helper a server should use before sending a board to the
 * opponent. It is exported so the masking rule is testable and lives in one
 * place rather than being re-implemented in a route handler.
 *
 * @param {Board} board
 * @returns {Board} A new board with only sunk ships.
 */
export function toPublicBoard(board) {
	assertBattleshipBoard(board);

	const next = cloneBoard(board);
	next.ships = next.ships.filter((ship) => ship.sunk);

	// A hit on a ship that is still afloat must not carry that ship's id: the
	// id would reveal which vessel was struck. Sunk ships stay identifiable.
	const visibleShipIds = new Set(next.ships.map((ship) => ship.id));
	next.shots = next.shots.map((shot) =>
		shot.shipId !== null && !visibleShipIds.has(shot.shipId)
			? { ...shot, shipId: null }
			: shot
	);

	return next;
}

/**
 * The cells still afloat, useful for a "ships remaining" counter.
 *
 * @param {Board} board
 * @returns {number}
 */
export function remainingShipCount(board) {
	assertBattleshipBoard(board);

	return board.ships.filter((ship) => !ship.sunk).length;
}
