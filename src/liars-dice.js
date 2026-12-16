/**
 * Liar's Dice rules for Project 4.
 *
 * Everything here is pure data in, pure data out: no sockets, timers, database,
 * Svelte, or DOM. The API owns rooms, connections, and turn timers; both the
 * API and the SvelteKit frontend import these functions from the published
 * package so the rules cannot drift apart.
 *
 * Variant choices (also documented in the package README):
 *   - Every player starts with five dice.
 *   - Ones are wild when counting a bid on faces 2-6.
 *   - Ones may be bid as their own face. Raising into or out of ones uses the
 *     standard Perudo half/double rule:
 *       non-ones -> ones: quantity must be at least ceil(previous / 2);
 *       ones -> non-ones: quantity must be at least previous * 2 + 1.
 *   - The loser of a challenge loses one die and starts the next round.
 *   - The last player holding at least one die wins.
 */

export const LIAR_MIN_PLAYERS = 3;
export const LIAR_STARTING_DICE = 5;
export const LIAR_FACES = 6;

/**
 * @typedef {{ quantity: number, face: number }} LiarBid
 * @typedef {{
 *   id: string,
 *   email: string,
 *   diceCount: number,
 *   dice: number[],
 *   alive: boolean
 * }} LiarPlayer
 * @typedef {{
 *   players: LiarPlayer[],
 *   round: number,
 *   phase: 'bidding' | 'reveal' | 'finished',
 *   turn: number,
 *   startingPlayer: number,
 *   currentBid: LiarBid | null,
 *   bidderId: string | null,
 *   totalDice: number,
 *   lastAction: { type: 'bid' | 'challenge' | 'auto', playerId: string } | null,
 *   lastReveal: {
 *     bid: LiarBid,
 *     bidderId: string,
 *     challengerId: string,
 *     loserId: string,
 *     count: number,
 *     wasTrue: boolean,
 *     dice: { playerId: string, dice: number[] }[],
 *     eliminatedId: string | null
 *   } | null,
 *   winnerId: string | null
 * }} LiarState
 */

/**
 * @param {unknown} value
 * @param {string} label
 * @returns {number}
 */
function requireInteger(value, label) {
	if (typeof value !== 'number' || !Number.isInteger(value)) {
		throw new TypeError(`${label} must be an integer.`);
	}

	return value;
}

/**
 * @param {unknown} value
 * @param {string} label
 * @returns {number}
 */
function requireFace(value, label) {
	const face = requireInteger(value, label);

	if (face < 1 || face > LIAR_FACES) {
		throw new RangeError(`${label} must be between 1 and ${LIAR_FACES}.`);
	}

	return face;
}

/**
 * @param {unknown} value
 * @param {string} label
 * @returns {LiarBid}
 */
function requireBid(value, label) {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		throw new TypeError(`${label} must be an object with quantity and face.`);
	}

	const quantity = requireInteger(
		/** @type {{ quantity?: unknown }} */ (value).quantity,
		`${label}.quantity`
	);
	const face = requireFace(/** @type {{ face?: unknown }} */ (value).face, `${label}.face`);

	if (quantity < 1) {
		throw new RangeError(`${label}.quantity must be at least 1.`);
	}

	return { quantity, face };
}

/**
 * @param {() => number} random
 * @returns {() => number}
 */
function requireRandom(random) {
	if (typeof random !== 'function') {
		throw new TypeError('random must be a function returning a number in [0, 1).');
	}

	return random;
}

/**
 * @param {() => number} random
 * @returns {number}
 */
function randomFace(random) {
	const value = random();

	if (typeof value !== 'number' || !(value >= 0 && value < 1)) {
		throw new RangeError('random must return a number in [0, 1).');
	}

	return Math.floor(value * LIAR_FACES) + 1;
}

/**
 * Roll `count` dice with the injected generator.
 *
 * @param {number} count
 * @param {() => number} [random]
 * @returns {number[]}
 */
export function rollDice(count, random = Math.random) {
	const diceCount = requireInteger(count, 'count');
	requireRandom(random);

	if (diceCount < 0) {
		throw new RangeError('count must not be negative.');
	}

	const dice = [];
	for (let index = 0; index < diceCount; index += 1) {
		dice.push(randomFace(random));
	}

	return dice;
}

/**
 * Flatten `number[]` or `number[][]` into one list of dice, validating every
 * face on the way. Array-of-arrays is the shape a reveal uses (one list per
 * player); a flat list is convenient in tests and single-bid checks.
 *
 * @param {number[] | number[][]} allDice
 * @returns {number[]}
 */
function flattenDice(allDice) {
	if (!Array.isArray(allDice)) {
		throw new TypeError('allDice must be an array of dice.');
	}

	/** @type {number[]} */
	const flat = [];

	for (const entry of allDice) {
		if (Array.isArray(entry)) {
			for (const die of entry) {
				flat.push(requireFace(die, 'die'));
			}
		} else {
			flat.push(requireFace(entry, 'die'));
		}
	}

	return flat;
}

/**
 * Count how many dice match a bid on `face`.
 *
 * Ones are wild: a bid on a face 2-6 is satisfied by that face **and** by
 * ones. A bid on ones counts only actual ones.
 *
 * @param {number[] | number[][]} allDice
 * @param {number} face
 * @returns {number}
 */
export function countMatching(allDice, face) {
	const wanted = requireFace(face, 'face');
	const dice = flattenDice(allDice);

	if (wanted === 1) {
		return dice.filter((die) => die === 1).length;
	}

	return dice.filter((die) => die === wanted || die === 1).length;
}

/**
 * Whether `bid` legally raises `previousBid`.
 *
 * Standard Perudo ordering with wild ones:
 *   - both are non-ones: higher quantity, or equal quantity with a higher face;
 *   - both are ones: higher quantity;
 *   - non-ones -> ones: at least half the previous quantity, rounded up;
 *   - ones -> non-ones: at least double the previous quantity, plus one.
 *
 * A null/undefined `previousBid` means this is the opening bid, which is
 * always legal.
 *
 * @param {LiarBid} bid
 * @param {LiarBid | null | undefined} previousBid
 * @returns {boolean}
 */
export function isHigherBid(bid, previousBid) {
	const next = requireBid(bid, 'bid');

	if (previousBid === null || previousBid === undefined) {
		return true;
	}

	const previous = requireBid(previousBid, 'previousBid');
	const bidOnes = next.face === 1;
	const previousOnes = previous.face === 1;

	if (previousOnes && bidOnes) {
		return next.quantity > previous.quantity;
	}

	if (previousOnes && !bidOnes) {
		return next.quantity >= previous.quantity * 2 + 1;
	}

	if (!previousOnes && bidOnes) {
		return next.quantity >= Math.ceil(previous.quantity / 2);
	}

	if (next.quantity !== previous.quantity) {
		return next.quantity > previous.quantity;
	}

	return next.face > previous.face;
}

/**
 * Resolve a challenge against a bid.
 *
 * `wasTrue` means the bidder was right: the count met or exceeded the
 * quantity. `difference` is positive when there were extra matching dice and
 * negative when the bid was short.
 *
 * @param {LiarBid} bid
 * @param {number[] | number[][]} allDice
 * @returns {{ bid: LiarBid, count: number, wasTrue: boolean, difference: number }}
 */
export function resolveChallenge(bid, allDice) {
	const checkedBid = requireBid(bid, 'bid');
	const count = countMatching(allDice, checkedBid.face);

	return {
		bid: checkedBid,
		count,
		wasTrue: count >= checkedBid.quantity,
		difference: count - checkedBid.quantity
	};
}

/**
 * @param {unknown} value
 * @param {string} label
 * @returns {string}
 */
function requirePlayerId(value, label) {
	if (typeof value !== 'string' || value.length === 0) {
		throw new TypeError(`${label} must be a non-empty string.`);
	}

	return value;
}

/**
 * @param {LiarState} state
 * @param {number} index
 * @returns {number}
 */
function playerIndexAt(state, index) {
	if (!Number.isInteger(index) || index < 0 || index >= state.players.length) {
		throw new RangeError('turn must point at a player.');
	}

	return index;
}

/**
 * @param {LiarState} state
 * @param {string} playerId
 * @returns {number}
 */
function findPlayerIndex(state, playerId) {
	const id = requirePlayerId(playerId, 'playerId');
	const index = state.players.findIndex((player) => player.id === id);

	if (index === -1) {
		throw new RangeError('playerId is not in this game.');
	}

	return index;
}

/**
 * Next living player at or after `startIndex`, wrapping around. The game must
 * still have at least one living player.
 *
 * @param {LiarState} state
 * @param {number} startIndex
 * @returns {number}
 */
function nextAliveIndex(state, startIndex) {
	const count = state.players.length;

	for (let offset = 0; offset < count; offset += 1) {
		const index = (startIndex + offset + count) % count;
		if (state.players[index].alive) return index;
	}

	throw new RangeError('The game has no living players.');
}

/**
 * @param {LiarState} state
 * @returns {number}
 */
function countLivingPlayers(state) {
	return state.players.filter((player) => player.alive).length;
}

/**
 * Validate the parts of a state that core functions rely on. Kept lightweight:
 * the API owns room metadata, so this checks game shape rather than sockets.
 *
 * @param {LiarState} state
 * @returns {LiarState}
 */
function requireState(state) {
	if (typeof state !== 'object' || state === null) {
		throw new TypeError('state must be a LiarState object.');
	}

	if (!Array.isArray(state.players) || state.players.length < 1) {
		throw new TypeError('state.players must be a non-empty array.');
	}

	if (!['bidding', 'reveal', 'finished'].includes(state.phase)) {
		throw new RangeError('state.phase must be bidding, reveal, or finished.');
	}

	for (const player of state.players) {
		requirePlayerId(player.id, 'player.id');
		if (typeof player.email !== 'string') {
			throw new TypeError('player.email must be a string.');
		}
		if (!Number.isInteger(player.diceCount) || player.diceCount < 0) {
			throw new RangeError('player.diceCount must be a non-negative integer.');
		}
		if (!Array.isArray(player.dice)) {
			throw new TypeError('player.dice must be an array.');
		}
		if (typeof player.alive !== 'boolean') {
			throw new TypeError('player.alive must be a boolean.');
		}
	}

	if (!Number.isInteger(state.turn) || state.turn < 0 || state.turn >= state.players.length) {
		throw new RangeError('state.turn must point at a player.');
	}

	if (state.currentBid !== null) {
		requireBid(state.currentBid, 'state.currentBid');
	}

	return state;
}

/**
 * Create a started game for three or more players. Each player is dealt five
 * dice immediately and the starting player is chosen with `random`.
 *
 * @param {{ id: string, email: string }[]} players
 * @param {() => number} [random]
 * @returns {LiarState}
 */
export function createLiarGame(players, random = Math.random) {
	requireRandom(random);

	if (!Array.isArray(players) || players.length < LIAR_MIN_PLAYERS) {
		throw new RangeError(`Liar's Dice needs at least ${LIAR_MIN_PLAYERS} players.`);
	}

	const seen = new Set();

	const prepared = players.map((player) => {
		const id = requirePlayerId(player?.id, 'player.id');

		if (typeof player?.email !== 'string' || player.email.length === 0) {
			throw new TypeError('player.email must be a non-empty string.');
		}

		if (seen.has(id)) {
			throw new RangeError('player ids must be unique.');
		}

		seen.add(id);

		return {
			id,
			email: player.email,
			diceCount: LIAR_STARTING_DICE,
			dice: rollDice(LIAR_STARTING_DICE, random),
			alive: true
		};
	});

	const startingPlayer = Math.floor(random() * prepared.length);

	if (!Number.isInteger(startingPlayer) || startingPlayer < 0 || startingPlayer >= prepared.length) {
		throw new RangeError('random must return a number in [0, 1).');
	}

	return {
		players: prepared,
		round: 1,
		phase: 'bidding',
		turn: startingPlayer,
		startingPlayer,
		currentBid: null,
		bidderId: null,
		totalDice: LIAR_STARTING_DICE * prepared.length,
		lastAction: null,
		lastReveal: null,
		winnerId: null
	};
}

/**
 * Place the current player's bid and pass the turn to the next living player.
 *
 * @param {LiarState} state
 * @param {string} playerId
 * @param {LiarBid} bid
 * @returns {LiarState}
 */
export function placeBid(state, playerId, bid) {
	const current = requireState(state);
	const index = findPlayerIndex(current, playerId);
	const player = current.players[index];

	if (current.phase !== 'bidding') {
		throw new RangeError('Bids are only allowed while the round is bidding.');
	}

	if (!player.alive) {
		throw new RangeError('Eliminated players cannot bid.');
	}

	if (current.turn !== index) {
		throw new RangeError('It is not this player’s turn.');
	}

	const checked = requireBid(bid, 'bid');

	if (checked.quantity > current.totalDice) {
		throw new RangeError(`A bid cannot be higher than ${current.totalDice} dice.`);
	}

	if (!isHigherBid(checked, current.currentBid)) {
		throw new RangeError('The bid must raise the previous bid.');
	}

	return {
		...current,
		currentBid: checked,
		bidderId: player.id,
		turn: nextAliveIndex(current, index + 1),
		lastAction: { type: 'bid', playerId: player.id }
	};
}

/**
 * Challenge the current bid, reveal every living player's dice, and remove one
 * die from the loser. The round stays in `reveal` until `nextRound` is called,
 * so clients have time to animate the reveal.
 *
 * @param {LiarState} state
 * @param {string} playerId
 * @returns {LiarState}
 */
export function challengeBid(state, playerId) {
	const current = requireState(state);
	const challengerIndex = findPlayerIndex(current, playerId);
	const challenger = current.players[challengerIndex];

	if (current.phase !== 'bidding') {
		throw new RangeError('Challenges are only allowed while the round is bidding.');
	}

	if (!challenger.alive) {
		throw new RangeError('Eliminated players cannot challenge.');
	}

	if (current.turn !== challengerIndex) {
		throw new RangeError('It is not this player’s turn.');
	}

	if (!current.currentBid || !current.bidderId) {
		throw new RangeError('There is no bid to challenge yet.');
	}

	const bidderIndex = findPlayerIndex(current, current.bidderId);
	const bidder = current.players[bidderIndex];
	const livingDice = current.players
		.filter((player) => player.alive)
		.map((player) => ({ playerId: player.id, dice: [...player.dice] }));

	const result = resolveChallenge(
		current.currentBid,
		livingDice.map((entry) => entry.dice)
	);

	// A true bid means the challenger was wrong; a false bid means the bidder
	// was. Only the loser loses a die.
	const loserIndex = result.wasTrue ? challengerIndex : bidderIndex;
	const loser = current.players[loserIndex];
	const nextDiceCount = loser.diceCount - 1;
	const eliminated = nextDiceCount <= 0;

	const players = current.players.map((player, index) => {
		if (index !== loserIndex) return { ...player };
		return {
			...player,
			diceCount: Math.max(0, nextDiceCount),
			alive: !eliminated
		};
	});

	const lastReveal = {
		bid: result.bid,
		bidderId: bidder.id,
		challengerId: challenger.id,
		loserId: loser.id,
		count: result.count,
		wasTrue: result.wasTrue,
		dice: livingDice,
		eliminatedId: eliminated ? loser.id : null
	};

	const withPlayers = { ...current, players, lastReveal };
	const living = players.filter((player) => player.alive);

	if (living.length <= 1) {
		const winner = living[0] ?? null;

		return {
			...withPlayers,
			phase: 'finished',
			turn: loserIndex,
			startingPlayer: loserIndex,
			currentBid: null,
			bidderId: null,
			totalDice: players.reduce((sum, player) => sum + player.diceCount, 0),
			lastAction: { type: 'challenge', playerId: challenger.id },
			winnerId: winner ? winner.id : null
		};
	}

	const startingPlayer = players[loserIndex].alive
		? loserIndex
		: nextAliveIndex({ ...withPlayers, players }, loserIndex + 1);

	return {
		...withPlayers,
		phase: 'reveal',
		turn: startingPlayer,
		startingPlayer,
		currentBid: null,
		bidderId: null,
		totalDice: players.reduce((sum, player) => sum + player.diceCount, 0),
		lastAction: { type: 'challenge', playerId: challenger.id },
		winnerId: null
	};
}

/**
 * Roll a fresh round for every living player after a reveal. The loser of the
 * previous challenge starts the round; if they were eliminated, the next
 * living player does.
 *
 * @param {LiarState} state
 * @param {() => number} [random]
 * @returns {LiarState}
 */
export function nextRound(state, random = Math.random) {
	const current = requireState(state);
	requireRandom(random);

	if (current.phase !== 'reveal') {
		throw new RangeError('The next round can only start after a reveal.');
	}

	const players = current.players.map((player) => {
		if (!player.alive) return { ...player };
		return {
			...player,
			dice: rollDice(player.diceCount, random)
		};
	});

	return {
		...current,
		players,
		round: current.round + 1,
		phase: 'bidding',
		turn: current.startingPlayer,
		currentBid: null,
		bidderId: null,
		totalDice: players.reduce((sum, player) => sum + player.diceCount, 0),
		lastAction: null,
		lastReveal: null,
		winnerId: null
	};
}

/**
 * A deterministic safe action for a player whose turn timer expired: challenge
 * an existing bid, or open with a single one if there is nothing to challenge.
 * The API applies this through `placeBid` or `challengeBid`, so the server is
 * still the only authority.
 *
 * @param {LiarState} state
 * @returns {{ type: 'bid', bid: LiarBid } | { type: 'challenge' } | null}
 */
export function autoAction(state) {
	const current = requireState(state);

	if (current.phase !== 'bidding') return null;

	if (current.currentBid) {
		return { type: 'challenge' };
	}

	return { type: 'bid', bid: { quantity: 1, face: 1 } };
}

/**
 * The state that can be broadcast to everyone. During bidding it contains
 * counts and the current bid but never another player's dice. During a reveal
 * the dice are public because the round is over.
 *
 * @param {LiarState} state
 * @returns {{
 *   round: number,
 *   phase: 'bidding' | 'reveal' | 'finished',
 *   totalDice: number,
 *   turn: string | null,
 *   startingPlayer: string | null,
 *   currentBid: LiarBid | null,
 *   bidderId: string | null,
 *   players: { id: string, email: string, diceCount: number, alive: boolean }[],
 *   lastAction: LiarState['lastAction'],
 *   lastReveal: LiarState['lastReveal'],
 *   winnerId: string | null
 * }}
 */
export function toPublicState(state) {
	const current = requireState(state);

	return {
		round: current.round,
		phase: current.phase,
		totalDice: current.totalDice,
		turn: current.phase === 'bidding' ? current.players[current.turn].id : null,
		startingPlayer: current.players[current.startingPlayer].id,
		currentBid: current.currentBid ? { ...current.currentBid } : null,
		bidderId: current.bidderId,
		players: current.players.map((player) => ({
			id: player.id,
			email: player.email,
			diceCount: player.diceCount,
			alive: player.alive
		})),
		lastAction: current.lastAction ? { ...current.lastAction } : null,
		lastReveal: current.lastReveal ? structuredClone(current.lastReveal) : null,
		winnerId: current.winnerId
	};
}

/**
 * A player's own hidden dice. Returns null when the player is not in the game.
 *
 * @param {LiarState} state
 * @param {string} playerId
 * @returns {{ dice: number[], diceCount: number, alive: boolean } | null}
 */
export function playerDice(state, playerId) {
	const current = requireState(state);
	const index = current.players.findIndex((player) => player.id === playerId);

	if (index === -1) return null;

	const player = current.players[index];

	return {
		dice: [...player.dice],
		diceCount: player.diceCount,
		alive: player.alive
	};
}

/**
 * Total dice still in play. The API uses it for room summaries and the UI uses
 * it to bound the quantity selector.
 *
 * @param {LiarState} state
 * @returns {number}
 */
export function totalDiceInPlay(state) {
	const current = requireState(state);
	return current.players.reduce((sum, player) => sum + (player.alive ? player.diceCount : 0), 0);
}
