import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
	LIAR_MIN_PLAYERS,
	LIAR_STARTING_DICE,
	autoAction,
	challengeBid,
	countMatching,
	createLiarGame,
	createRng,
	isHigherBid,
	nextRound,
	placeBid,
	playerDice,
	resolveChallenge,
	rollDice,
	toPublicState,
	totalDiceInPlay
} from '../src/index.js';

/**
 * A hand-built three-player bidding state for challenge tests. Player 0 has
 * just bid; player 1 is on turn and can challenge.
 *
 * @param {Partial<import('../src/liars-dice.js').LiarState>} [overrides]
 */
function challengeState(overrides = {}) {
	return {
		players: [
			{ id: 'a', email: 'a@example.com', diceCount: 5, dice: [2, 3, 4, 5, 6], alive: true },
			{ id: 'b', email: 'b@example.com', diceCount: 5, dice: [1, 1, 1, 1, 1], alive: true },
			{ id: 'c', email: 'c@example.com', diceCount: 5, dice: [2, 2, 2, 2, 2], alive: true }
		],
		round: 1,
		phase: 'bidding',
		turn: 1,
		startingPlayer: 0,
		currentBid: { quantity: 1, face: 2 },
		bidderId: 'a',
		totalDice: 15,
		lastAction: { type: 'bid', playerId: 'a' },
		lastReveal: null,
		winnerId: null,
		...overrides
	};
}

describe('rollDice', () => {
	it('rolls the requested number of faces in 1..6', () => {
		const dice = rollDice(5, createRng('dice'));

		assert.equal(dice.length, 5);
		for (const die of dice) {
			assert.ok(Number.isInteger(die) && die >= 1 && die <= 6);
		}
	});

	it('is deterministic for the same seed', () => {
		assert.deepEqual(rollDice(10, createRng('same')), rollDice(10, createRng('same')));
	});

	it('calls the injected generator exactly once per die', () => {
		let calls = 0;
		const random = () => {
			calls += 1;
			return 0.5;
		};

		assert.deepEqual(rollDice(4, random), [4, 4, 4, 4]);
		assert.equal(calls, 4);
	});

	it('rejects invalid input', () => {
		assert.throws(() => rollDice(-1), RangeError);
		assert.throws(() => rollDice(1.5), TypeError);
		assert.throws(() => rollDice(1, /** @type {any} */ ('nope')), TypeError);
		assert.throws(() => rollDice(1, () => 1), RangeError);
	});
});

describe('countMatching', () => {
	it('counts a face plus wild ones', () => {
		assert.equal(countMatching([1, 3, 3, 5], 3), 3);
		assert.equal(countMatching([1, 3, 3, 5], 6), 1);
	});

	it('counts only actual ones for a bid on ones', () => {
		assert.equal(countMatching([1, 1, 2, 3], 1), 2);
	});

	it('accepts one array per player', () => {
		assert.equal(countMatching([[1, 2], [2, 6]], 2), 3);
	});

	it('rejects malformed dice and faces', () => {
		assert.throws(() => countMatching([0], 2), RangeError);
		assert.throws(() => countMatching([7], 2), RangeError);
		assert.throws(() => countMatching([2], 0), RangeError);
		assert.throws(() => countMatching(/** @type {any} */ ('nope'), 2), TypeError);
	});
});

describe('isHigherBid', () => {
	it('treats the opening bid as legal', () => {
		assert.equal(isHigherBid({ quantity: 1, face: 1 }, null), true);
		assert.equal(isHigherBid({ quantity: 1, face: 1 }, undefined), true);
	});

	it('orders bids on ordinary faces by quantity then face', () => {
		assert.equal(isHigherBid({ quantity: 4, face: 2 }, { quantity: 3, face: 6 }), true);
		assert.equal(isHigherBid({ quantity: 3, face: 5 }, { quantity: 3, face: 3 }), true);
		assert.equal(isHigherBid({ quantity: 3, face: 3 }, { quantity: 3, face: 3 }), false);
		assert.equal(isHigherBid({ quantity: 2, face: 6 }, { quantity: 3, face: 2 }), false);
	});

	it('lets a player switch from ordinary faces to ones at half the quantity', () => {
		assert.equal(isHigherBid({ quantity: 3, face: 1 }, { quantity: 5, face: 2 }), true);
		assert.equal(isHigherBid({ quantity: 2, face: 1 }, { quantity: 5, face: 2 }), false);
	});

	it('requires double plus one when switching from ones to an ordinary face', () => {
		assert.equal(isHigherBid({ quantity: 7, face: 4 }, { quantity: 3, face: 1 }), true);
		assert.equal(isHigherBid({ quantity: 6, face: 6 }, { quantity: 3, face: 1 }), false);
	});

	it('orders bids on ones by quantity', () => {
		assert.equal(isHigherBid({ quantity: 4, face: 1 }, { quantity: 3, face: 1 }), true);
		assert.equal(isHigherBid({ quantity: 3, face: 1 }, { quantity: 3, face: 1 }), false);
	});

	it('rejects malformed bids', () => {
		assert.throws(() => isHigherBid({ quantity: 0, face: 2 }, null), RangeError);
		assert.throws(() => isHigherBid({ quantity: 1, face: 7 }, null), RangeError);
		assert.throws(() => isHigherBid(/** @type {any} */ (null), null), TypeError);
	});
});

describe('resolveChallenge', () => {
	it('reports a true bid and the matching count', () => {
		const result = resolveChallenge({ quantity: 3, face: 2 }, [1, 2, 2, 4]);

		assert.deepEqual(result.bid, { quantity: 3, face: 2 });
		assert.equal(result.count, 3);
		assert.equal(result.wasTrue, true);
		assert.equal(result.difference, 0);
	});

	it('reports a false bid', () => {
		const result = resolveChallenge({ quantity: 5, face: 6 }, [1, 2, 3, 4]);

		assert.equal(result.count, 1);
		assert.equal(result.wasTrue, false);
		assert.equal(result.difference, -4);
	});
});

describe('createLiarGame', () => {
	it('starts every player with five dice and a valid turn', () => {
		const state = createLiarGame(
			[
				{ id: 'a', email: 'a@example.com' },
				{ id: 'b', email: 'b@example.com' },
				{ id: 'c', email: 'c@example.com' }
			],
			createRng('start')
		);

		assert.equal(state.phase, 'bidding');
		assert.equal(state.round, 1);
		assert.equal(state.players.length, 3);
		assert.equal(state.totalDice, 15);
		assert.ok(state.turn >= 0 && state.turn < 3);

		for (const player of state.players) {
			assert.equal(player.diceCount, LIAR_STARTING_DICE);
			assert.equal(player.dice.length, LIAR_STARTING_DICE);
			assert.equal(player.alive, true);
		}
	});

	it('is deterministic for the same seed', () => {
		const players = [
			{ id: 'a', email: 'a@example.com' },
			{ id: 'b', email: 'b@example.com' },
			{ id: 'c', email: 'c@example.com' }
		];

		assert.deepEqual(createLiarGame(players, createRng('same')), createLiarGame(players, createRng('same')));
	});

	it('requires at least three unique players', () => {
		assert.throws(
			() =>
				createLiarGame([
					{ id: 'a', email: 'a@example.com' },
					{ id: 'b', email: 'b@example.com' }
				]),
			RangeError
		);

		assert.throws(
			() =>
				createLiarGame([
					{ id: 'a', email: 'a@example.com' },
					{ id: 'a', email: 'b@example.com' },
					{ id: 'c', email: 'c@example.com' }
				]),
			RangeError
		);

		assert.equal(LIAR_MIN_PLAYERS, 3);
	});
});

describe('placeBid', () => {
	it('records the bid, passes the turn, and leaves the input untouched', () => {
		const state = createLiarGame(
			[
				{ id: 'a', email: 'a@example.com' },
				{ id: 'b', email: 'b@example.com' },
				{ id: 'c', email: 'c@example.com' }
			],
			createRng('bid')
		);
		const snapshot = structuredClone(state);
		const playerId = state.players[state.turn].id;

		const next = placeBid(state, playerId, { quantity: 1, face: 1 });

		assert.deepEqual(state, snapshot);
		assert.deepEqual(next.currentBid, { quantity: 1, face: 1 });
		assert.equal(next.bidderId, playerId);
		assert.notEqual(next.turn, state.turn);
		assert.equal(next.lastAction?.type, 'bid');
	});

	it('rejects wrong players, illegal raises, and impossible quantities', () => {
		const state = createLiarGame(
			[
				{ id: 'a', email: 'a@example.com' },
				{ id: 'b', email: 'b@example.com' },
				{ id: 'c', email: 'c@example.com' }
			],
			createRng('bid-invalid')
		);
		const current = state.players[state.turn].id;
		const other = state.players.find((player) => player.id !== current).id;

		assert.throws(() => placeBid(state, other, { quantity: 1, face: 1 }), RangeError);
		assert.throws(() => placeBid(state, current, { quantity: 16, face: 2 }), RangeError);

		const afterOpening = placeBid(state, current, { quantity: 2, face: 2 });

		assert.throws(
			() => placeBid(afterOpening, afterOpening.players[afterOpening.turn].id, { quantity: 1, face: 2 }),
			RangeError
		);
	});

	it('supports raising from ones back to ordinary faces', () => {
		const state = challengeState({
			currentBid: { quantity: 2, face: 1 },
			bidderId: 'a',
			turn: 1
		});

		const next = placeBid(state, 'b', { quantity: 5, face: 3 });
		assert.deepEqual(next.currentBid, { quantity: 5, face: 3 });
	});
});

describe('challengeBid', () => {
	it('makes the challenger lose a die when the bid was true', () => {
		const state = challengeState();
		const next = challengeBid(state, 'b');

		assert.equal(next.phase, 'reveal');
		assert.equal(next.lastReveal?.wasTrue, true);
		assert.equal(next.lastReveal?.count, 11);
		assert.equal(next.lastReveal?.loserId, 'b');
		assert.equal(next.players[1].diceCount, 4);
		assert.equal(next.players[1].alive, true);
		assert.equal(next.startingPlayer, 1);
		assert.equal(next.currentBid, null);
		assert.equal(next.totalDice, 14);
	});

	it('makes the bidder lose a die when the bid was false', () => {
		const state = challengeState({
			currentBid: { quantity: 4, face: 6 },
			bidderId: 'a',
			players: [
				{ id: 'a', email: 'a@example.com', diceCount: 5, dice: [2, 2, 2, 2, 2], alive: true },
				{ id: 'b', email: 'b@example.com', diceCount: 5, dice: [3, 3, 3, 3, 3], alive: true },
				{ id: 'c', email: 'c@example.com', diceCount: 5, dice: [4, 4, 4, 4, 4], alive: true }
			]
		});
		const next = challengeBid(state, 'b');

		assert.equal(next.lastReveal?.wasTrue, false);
		assert.equal(next.lastReveal?.loserId, 'a');
		assert.equal(next.players[0].diceCount, 4);
		assert.equal(next.startingPlayer, 0);
	});

	it('eliminates a player at zero dice and skips them next round', () => {
		const state = challengeState({
			currentBid: { quantity: 4, face: 6 },
			bidderId: 'a',
			players: [
				{ id: 'a', email: 'a@example.com', diceCount: 1, dice: [2], alive: true },
				{ id: 'b', email: 'b@example.com', diceCount: 5, dice: [3, 3, 3, 3, 3], alive: true },
				{ id: 'c', email: 'c@example.com', diceCount: 5, dice: [4, 4, 4, 4, 4], alive: true }
			],
			totalDice: 11
		});
		const next = challengeBid(state, 'b');

		assert.equal(next.players[0].alive, false);
		assert.equal(next.players[0].diceCount, 0);
		assert.equal(next.lastReveal?.eliminatedId, 'a');
		assert.equal(next.phase, 'reveal');
		assert.equal(next.startingPlayer, 1);
	});

	it('finishes when only one player still has dice', () => {
		const state = challengeState({
			currentBid: { quantity: 4, face: 6 },
			bidderId: 'a',
			players: [
				{ id: 'a', email: 'a@example.com', diceCount: 1, dice: [2], alive: true },
				{ id: 'b', email: 'b@example.com', diceCount: 5, dice: [3, 3, 3, 3, 3], alive: true },
				{ id: 'c', email: 'c@example.com', diceCount: 0, dice: [], alive: false }
			],
			totalDice: 6
		});
		const next = challengeBid(state, 'b');

		assert.equal(next.phase, 'finished');
		assert.equal(next.winnerId, 'b');
		assert.equal(next.currentBid, null);
	});

	it('rejects challenges without a bid or out of turn', () => {
		const noBid = challengeState({ currentBid: null, bidderId: null });
		assert.throws(() => challengeBid(noBid, 'b'), RangeError);

		const wrongTurn = challengeState({ turn: 2 });
		assert.throws(() => challengeBid(wrongTurn, 'b'), RangeError);
	});

	it('does not mutate the input state', () => {
		const state = challengeState();
		const snapshot = structuredClone(state);

		challengeBid(state, 'b');

		assert.deepEqual(state, snapshot);
	});
});

describe('nextRound', () => {
	it('rolls fresh dice for living players and clears the bid', () => {
		const revealed = challengeBid(challengeState(), 'b');
		const next = nextRound(revealed, createRng('next-round'));

		assert.equal(next.phase, 'bidding');
		assert.equal(next.round, 2);
		assert.equal(next.currentBid, null);
		assert.equal(next.bidderId, null);
		assert.equal(next.lastReveal, null);
		assert.equal(next.turn, 1);
		assert.equal(next.players[1].dice.length, 4);
		assert.equal(next.players[0].dice.length, 5);
		assert.equal(next.totalDice, 14);
	});

	it('does not reroll eliminated players or start before a reveal', () => {
		const state = challengeState({
			currentBid: { quantity: 4, face: 6 },
			bidderId: 'a',
			players: [
				{ id: 'a', email: 'a@example.com', diceCount: 1, dice: [2], alive: true },
				{ id: 'b', email: 'b@example.com', diceCount: 5, dice: [3, 3, 3, 3, 3], alive: true },
				{ id: 'c', email: 'c@example.com', diceCount: 5, dice: [4, 4, 4, 4, 4], alive: true }
			],
			totalDice: 11
		});

		assert.throws(() => nextRound(state), RangeError);

		const revealed = challengeBid(state, 'b');
		const next = nextRound(revealed, createRng('skip-dead'));

		assert.equal(next.players[0].alive, false);
		assert.deepEqual(next.players[0].dice, [2]);
		assert.equal(next.players[1].dice.length, 5);
	});
});

describe('autoAction', () => {
	it('opens with one one when there is no bid', () => {
		const state = challengeState({ currentBid: null, bidderId: null });

		assert.deepEqual(autoAction(state), { type: 'bid', bid: { quantity: 1, face: 1 } });
	});

	it('challenges an existing bid', () => {
		assert.deepEqual(autoAction(challengeState()), { type: 'challenge' });
	});

	it('does nothing outside a bidding phase', () => {
		assert.equal(autoAction(challengeState({ phase: 'reveal' })), null);
		assert.equal(autoAction(challengeState({ phase: 'finished' })), null);
	});
});

describe('public views', () => {
	it('hides every player dice during bidding', () => {
		const state = challengeState();
		const view = toPublicState(state);

		assert.equal('dice' in view.players[0], false);
		assert.equal(view.turn, 'b');
		assert.deepEqual(view.currentBid, { quantity: 1, face: 2 });
		assert.equal(view.lastReveal, null);
		assert.doesNotMatch(JSON.stringify(view), /"dice":\[/);
	});

	it('reveals the dice only after a challenge', () => {
		const revealed = challengeBid(challengeState(), 'b');
		const view = toPublicState(revealed);

		assert.equal(view.phase, 'reveal');
		assert.ok(view.lastReveal);
		assert.equal(view.lastReveal.dice.length, 3);
		assert.equal(view.lastReveal.dice[1].playerId, 'b');
	});

	it('returns a copy of a player own dice and nothing for strangers', () => {
		const state = challengeState();
		const own = playerDice(state, 'a');

		assert.ok(own);
		assert.deepEqual(own.dice, state.players[0].dice);
		own.dice.push(6);
		assert.notDeepEqual(own.dice, state.players[0].dice);

		assert.equal(playerDice(state, 'stranger'), null);
	});

	it('counts only living dice', () => {
		const state = challengeState({
			players: [
				{ id: 'a', email: 'a@example.com', diceCount: 1, dice: [2], alive: true },
				{ id: 'b', email: 'b@example.com', diceCount: 4, dice: [3, 3, 3, 3], alive: true },
				{ id: 'c', email: 'c@example.com', diceCount: 0, dice: [], alive: false }
			]
		});

		assert.equal(totalDiceInPlay(state), 5);
	});
});
