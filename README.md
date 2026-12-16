# @nefelibataaaaa/arcade-core

Pure, dependency-free game logic for JavaScript: the full **2048** ruleset, the
complete **Battleship** ruleset (ten-by-ten fleet, shot resolution, and win
detection), and the **Liar's Dice** capstone ruleset (private dice, raising
bids, challenges, elimination, and win detection).

The package has no Svelte, DOM, browser, Node-only, network, timer, or database
dependencies, so the same functions run in the API server, in the SvelteKit
server, and in the browser.

- No side effects: every board function returns a new board and never mutates its input.
- No hidden randomness: random functions are injected, and `createRng(seed)`
  makes openings and fleet placement reproducible.
- No framework code: only board maths lives here. Rendering, storage, and
  animation belong to the application.

## Install

```bash
npm install @nefelibataaaaa/arcade-core
```

The package is ESM-only and requires Node 18 or newer (or any modern bundler).

## 2048

### Board structure

A 2048 board is a 4 x 4 array of numbers:

```js
const board = [
  [2, 0, 0, 0],
  [0, 4, 0, 0],
  [0, 0, 0, 0],
  [0, 0, 0, 0]
];
```

- Each row has exactly four cells.
- `0` means empty.
- A tile is a positive integer: `2`, `4`, `8`, ... `2048`, `4096`, and so on.
- Boards are plain data. Serialize them with `JSON.stringify` if you need to save
  a game.

### Basic usage

```js
import {
  move,
  spawn,
  hasMoves,
  canMove,
  createRng
} from '@nefelibataaaaa/arcade-core';

const rng = createRng('my-seed');

let board = [
  [2, 2, 0, 0],
  [0, 0, 0, 0],
  [0, 0, 0, 0],
  [0, 0, 0, 0]
];

if (canMove(board, 'left')) {
  board = move(board, 'left'); // [[4, 0, 0, 0], ...]
  board = spawn(board, rng); // reproducible 2 or 4 in an empty cell
}

console.log(hasMoves(board)); // true while another move exists
```

### 2048 API

#### `move(board, direction)`

Slides every tile as far as possible in `direction` and merges equal neighbours.
Each tile can merge **once per move**, so `2 2 2 2` becomes `4 4` and never `8`.

- `direction`: `'up' | 'down' | 'left' | 'right'`
- Returns a new 4 x 4 board. If nothing can move, the returned board has the same
  values as the input.
- Throws `TypeError` for a malformed board or an unknown direction.

#### `spawn(board, rng?)`

Adds one tile to a random empty cell: a `2` with 90% probability or a `4` with
10% probability.

- `rng`: optional function returning a number in `[0, 1)`. Defaults to
  `Math.random`. Pass a seeded generator for reproducible games.
- Returns a new board. When the board is full the unchanged board is returned
  and `rng` is not called.
- Does not touch the DOM, timers, or global state.

#### `hasMoves(board)`

Returns `true` when at least one direction would change the board. It returns
`false` only when the board is full and no two orthogonally adjacent tiles are
equal — in other words, when the game is over.

#### `canMove(board, direction)`

Returns `true` when moving in `direction` would change at least one cell. It
returns `false` when that direction is blocked (for example, all tiles are
already against that edge and cannot merge).

#### Seeded games and UI helpers

These functions were added in **1.1.0**. They are optional: the four functions
above are enough to play 2048.

##### `createBoard(rng?)`

Creates a fresh board with exactly two starting tiles, placed with `spawn`.
Passing a seeded `rng` makes the opening position reproducible.

```js
const board = createBoard(createRng('opening'));
```

##### `createRng(seed)`

Creates a deterministic pseudo-random number generator (mulberry32). The same
seed always yields the same sequence of numbers in `[0, 1)`, and different
generators keep independent state.

```js
const rng = createRng(42);
rng(); // always the same first number for seed 42
```

Seeds may be numbers or strings; a number and its string form are equivalent.

##### `moveDetails(board, direction)`

Runs the same logic as `move`, but also returns the data a UI needs to animate
the turn:

```js
const details = moveDetails(board, 'left');

details.board; // the resulting board, identical to move(board, 'left')
details.moved; // false when the direction is blocked
details.gained; // score earned by merges in this move
details.moves; // [{ from: { row, col }, to: { row, col }, value, merged }, ...]
details.merges; // [{ row, col, value, sources: [{ row, col }, ...] }, ...]
```

`moves` contains one entry for every occupied source cell. In a merge, both
source tiles map to the same destination, and `merges` records the new tile
value plus its two sources.

## Battleship

The Battleship rules were added in **1.2.0**. The server and the browser import
the same published build, so fleet placement, hit/miss/sunk resolution, and the
win condition cannot drift apart.

### Board structure

A battleship board is plain, serialisable data:

```js
{
  size: 10,
  ships: [
    {
      id: 'carrier',
      name: 'Carrier',
      length: 5,
      cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 4, y: 0 }],
      hits: 0,
      sunk: false
    }
  ],
  shots: [
    { x: 4, y: 4, result: 'miss', shipId: null }
  ]
}
```

- `size` is always `10`.
- `x` is the column, 0-9, displayed as **A-J**.
- `y` is the row, 0-9, displayed as **1-10**.
- `cells` are the squares the ship occupies. Ships are horizontal or vertical,
  never overlap, and never leave the board. Touching is allowed.
- `hits` counts shots that landed on this ship; `sunk` becomes true when
  `hits === length`.
- Each shot records whether it was a `hit`, a `miss`, or the `sunk` shot that
  finished a ship, plus the `shipId` when a ship was hit.

### Basic usage

```js
import {
  createRandomBoard,
  createRng,
  isValidShot,
  updateBoard,
  isGameComplete,
  toPublicBoard
} from '@nefelibataaaaa/arcade-core';

let board = createRandomBoard(createRng('battle-1'));

if (isValidShot(board, 3, 4)) {
  board = updateBoard(board, 3, 4);
}

console.log(board.shots.at(-1)); // { x: 3, y: 4, result: 'hit' | 'miss' | 'sunk', ... }
console.log(isGameComplete(board)); // false until all five ships are sunk

const safeForOpponent = toPublicBoard(board); // un-sunk ships removed
```

### Battleship API

#### `createRandomBoard(random = Math.random)`

Returns a new 10 x 10 board with the classic five-ship fleet placed randomly:

| Ship | Length |
|---|---|
| Carrier | 5 |
| Battleship | 4 |
| Cruiser | 3 |
| Submarine | 3 |
| Destroyer | 2 |

Ships are horizontal or vertical, never overlap, and never leave the board.
Pass a seeded generator (`createRng(seed)`) to make a fleet reproducible, which
is what the API does for new games and the tests do for repeatable fixtures.

#### `isValidShot(board, x, y)`

Returns `true` when `(x, y)` is inside the board and has not been fired at yet.
Out-of-bounds and non-integer coordinates return `false`. A malformed board
throws `TypeError`.

#### `updateBoard(board, x, y)`

Returns a **new** board with the shot recorded; the input board is untouched.

- Water produces a `miss` shot.
- A ship cell produces a `hit` shot and increments the ship's hit count.
- The shot that reaches the ship's length produces a `sunk` result and marks the
  ship sunk.

Repeat shots and out-of-bounds coordinates throw `RangeError`; call
`isValidShot` first for a non-throwing check.

#### `isGameComplete(board)`

Returns `true` when every ship on the board is sunk. This is the server's single
source of truth for ending a game.

#### `getCellState(board, x, y)`

Returns one of `'unknown'`, `'ship'`, `'miss'`, `'hit'`, or `'sunk'` for UI
rendering. On a board masked with `toPublicBoard`, un-sunk ship cells correctly
read as `'unknown'`.

#### `toPublicBoard(board)`

Returns a copy with every ship that is still afloat removed. Shots and already
sunk ships stay. A shot that hit an un-sunk ship has its `shipId` cleared too,
so neither the ship's cells nor its identity leak. This is the masking rule
used before an opponent board is sent to the browser: hits, misses, and sunk
ships are visible; un-sunk ships are not.

#### `remainingShipCount(board)`

Returns the number of ships still afloat. Call it on the full board before
masking when an API response needs a "ships remaining" counter.

### Board validation helpers

`assertBattleshipBoard(board)` checks the full shape of a stored board: size,
ship lengths, cell bounds, overlapping ships, hit counts, shot results, and
repeat shots. Every public board function runs it, so corrupt data fails loudly
instead of leaking a ship or scoring a shot twice.

## Liar's Dice

The Liar's Dice rules were added in **1.3.0** for the Project 4 capstone. The
API owns rooms and sockets; this package owns every rule and every state
transition, so the browser and the real-time service cannot disagree about a
challenge.

### Variant

These are the rules this package enforces:

- Three or more players; every player starts with five dice.
- Each round the dice are rolled in secret. A player sees only their own faces
  and the number of dice everyone else holds.
- A bid is a `quantity` and a `face`. Every bid must raise the previous one.
- **Ones are wild** when counting a bid on faces 2-6. A bid on ones counts only
  actual ones.
- Raising from an ordinary face to ones needs at least half the previous
  quantity, rounded up (`ceil(previous / 2)`).
- Raising from ones back to an ordinary face needs at least double the
  quantity, plus one (`previous * 2 + 1`).
- A challenge reveals every living player's dice. The bidder loses a die when
  the bid was false; the challenger loses a die when it was true.
- The loser starts the next round (or the next living player starts if the
  loser was eliminated).
- The last player holding at least one die wins.

### State

A game state is plain, serialisable data:

```js
{
  players: [
    { id: 'user-1', email: 'one@example.com', diceCount: 5, dice: [2, 5, 1, 6, 6], alive: true }
  ],
  round: 1,
  phase: 'bidding',       // 'bidding' | 'reveal' | 'finished'
  turn: 0,                 // index into players
  startingPlayer: 0,
  currentBid: { quantity: 2, face: 3 }, // or null
  bidderId: 'user-1',      // or null
  totalDice: 15,
  lastAction: { type: 'bid', playerId: 'user-1' },
  lastReveal: null,
  winnerId: null
}
```

Every transition returns a new state and never mutates its input.

### Liar's Dice API

#### `rollDice(count, random?)`

Returns `count` faces in `1..6` using the injected generator. Pass
`createRng(seed)` to make a round reproducible.

#### `countMatching(allDice, face)`

Counts matching dice in a flat `number[]` or an array of per-player arrays.
Ones are wild for faces 2-6; a bid on face 1 counts only ones.

#### `isHigherBid(bid, previousBid)`

Returns whether `bid` legally raises `previousBid`, including the ones
half/double rules. A `null` previous bid is always legal.

#### `resolveChallenge(bid, allDice)`

Returns `{ bid, count, wasTrue, difference }`. `wasTrue` means the count met or
exceeded the quantity.

#### `createLiarGame(players, random?)`

Starts a game for three or more `{ id, email }` players. Each player gets five
dice and a random starting player.

#### `placeBid(state, playerId, bid)`

Validates the phase, turn, player, quantity, and raise, then records the bid
and passes the turn to the next living player.

#### `challengeBid(state, playerId)`

Resolves the current bid, moves the game to `reveal`, records the loser, and
removes one of their dice. The round stays in `reveal` until `nextRound` is
called, so the UI can animate the reveal.

#### `nextRound(state, random?)`

Rolls a fresh round for every living player and returns the game to
`bidding`. The previous loser starts.

#### `autoAction(state)`

The deterministic safe action for a turn timer: challenge an existing bid, or
open with one one when there is no bid. The caller still applies it through
`placeBid` or `challengeBid`.

#### `toPublicState(state)`

The view safe to broadcast to everyone. Players carry counts and liveness but
never their dice. During `reveal`, `lastReveal` contains the dice because the
round is over.

#### `playerDice(state, playerId)`

Returns a copy of one player's own dice, or `null` if that player is not in the
game. The API sends this only to that player's socket.

#### `totalDiceInPlay(state)`

Counts the dice held by living players.

## Errors and validation

All game functions validate their input:

- a 2048 board must be 4 rows of 4 non-negative integers;
- a Battleship board must be a valid 10 x 10 fleet and shot list;
- Liar's Dice needs 3+ unique players, bids with a positive integer quantity
  and a face in `1..6`, and a turn that points at a living player;
- a direction must be one of the four supported strings;
- `rng` must be a function returning a number in `[0, 1)`.

Invalid input throws `TypeError` or `RangeError`; valid states are never
mutated.

## License

MIT © Cheney Gong
