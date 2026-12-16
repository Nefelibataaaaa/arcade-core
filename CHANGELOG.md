# Changelog

All notable changes to this package are documented in this file. The format is
based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
project follows [Semantic Versioning](https://semver.org/).

## [1.3.0] - 2026-12-12

### Added

- Liar's Dice rules for the Project 4 capstone: `rollDice`,
  `countMatching`, `isHigherBid`, and `resolveChallenge`, plus the pure state
  machine `createLiarGame`, `placeBid`, `challengeBid`, `nextRound`,
  `autoAction`, `toPublicState`, `playerDice`, and `totalDiceInPlay`.
- Wild ones, ones bidding with the half/double raise rules, private dice,
  elimination, per-round rerolls, and a deterministic timeout action.
- A Liar's Dice test suite covering bid ordering, challenge resolution,
  elimination, purity, and public/private views.

## [1.2.0] - 2026-11-30

### Added

- `createRandomBoard(random?)` — places the five-ship Battleship fleet on a
  10 x 10 board, optionally reproducibly.
- `isValidShot(board, x, y)` — reports whether a square can be fired at.
- `updateBoard(board, x, y)` — records a hit, miss, or sinking shot on a new
  board without mutating the input.
- `isGameComplete(board)` — reports whether every ship is sunk.
- `getCellState(board, x, y)` — maps a square to `unknown`, `ship`, `miss`,
  `hit`, or `sunk` for UI rendering.
- `toPublicBoard(board)` — removes un-sunk ships and clears the ship id on
  hits against ships that are still afloat, before a board is sent to the
  opponent.
- `remainingShipCount(board)` and `assertBattleshipBoard(board)` helpers, plus
  a battleship test suite covering placement, purity, sinking, masking, and
  invalid data.

## [1.1.0] - 2026-11-01

### Added

- `createBoard(rng?)` — starts a game with two tiles, optionally reproducible.
- `createRng(seed)` — deterministic mulberry32 generator for seeded games.
- `moveDetails(board, direction)` — describes every tile move, merge, and the
  score gained, for applications that animate turns.

### Changed

- `move` now shares its line-scanning implementation with `moveDetails`. Its
  behaviour, signature, and purity are unchanged; existing tests still pass.

## [1.0.0] - 2026-11-01

### Added

- Initial release.
- `move(board, direction)` — slides and merges tiles, one merge per tile per move.
- `spawn(board, rng?)` — adds a 2 or 4 to a random empty cell.
- `hasMoves(board)` — reports whether any direction can change the board.
- `canMove(board, direction)` — reports whether one direction can change the board.
- Input validation for boards, directions, and random functions.
