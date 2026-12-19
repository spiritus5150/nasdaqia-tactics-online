/**
 * Nasdaqia Tactics Online v1 — Deterministic Seeded PRNG (`mulberry32`)
 *
 * Pure, cloneable cursor-based random number generator so every Hit roll,
 * Crit roll, ProPilot selection, AI Boom roll, and Monetized Flank rotation
 * stays 100% reproducible across client, server, and replay playback.
 */

export interface RngCursor {
  state: number;
  seq: number;
}

/**
 * Normalizes any numeric seed into an unsigned 32-bit integer.
 */
export function normalizeSeed(seed: number): number {
  return (seed >>> 0) || 0x9e3779b9;
}

export function createRngCursor(seed: number): RngCursor {
  return {
    state: normalizeSeed(seed),
    seq: 0,
  };
}

export function cloneRngCursor(cursor: RngCursor): RngCursor {
  return {
    state: cursor.state >>> 0,
    seq: cursor.seq,
  };
}

/**
 * Advances `mulberry32` by one step and returns the unsigned 32-bit output
 * alongside the next immutable cursor state.
 */
export function nextUint32(cursor: RngCursor): { value: number; cursor: RngCursor } {
  const nextState = (cursor.state + 0x6d2b79f5) >>> 0;
  let t = Math.imul(nextState ^ (nextState >>> 15), 1 | nextState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  const value = (t ^ (t >>> 14)) >>> 0;
  return {
    value,
    cursor: {
      state: nextState,
      seq: cursor.seq + 1,
    },
  };
}

/**
 * Returns a deterministic float in `[0, 1)`.
 */
export function nextFloat(cursor: RngCursor): { value: number; cursor: RngCursor } {
  const step = nextUint32(cursor);
  return {
    value: step.value / 4294967296,
    cursor: step.cursor,
  };
}

/**
 * Returns a deterministic integer in `[min, max]` inclusive.
 */
export function nextInt(
  cursor: RngCursor,
  min: number,
  max: number
): { value: number; cursor: RngCursor } {
  const lo = Math.ceil(min);
  const hi = Math.floor(max);
  if (hi <= lo) {
    return { value: lo, cursor: cloneRngCursor(cursor) };
  }
  const span = hi - lo + 1;
  const step = nextUint32(cursor);
  const value = lo + (step.value % span);
  return { value, cursor: step.cursor };
}

/**
 * Keyed Fair Dice roll in `[1, 100]` inclusive.
 * Attack lands iff `roll <= hitPct`.
 */
export function rollD100(cursor: RngCursor): { value: number; cursor: RngCursor } {
  return nextInt(cursor, 1, 100);
}

/**
 * Deterministically picks one item from a non-empty array.
 */
export function pickRandom<T>(
  cursor: RngCursor,
  items: readonly T[]
): { value: T; cursor: RngCursor } {
  if (items.length === 0) {
    throw new Error('Cannot pickRandom from empty array');
  }
  const step = nextInt(cursor, 0, items.length - 1);
  return { value: items[step.value], cursor: step.cursor };
}

/**
 * Deterministically samples up to `count` unique items without replacement
 * using a partial Fisher-Yates shuffle on a shallow copy.
 */
export function sampleWithoutReplacement<T>(
  cursor: RngCursor,
  items: readonly T[],
  count: number
): { values: T[]; cursor: RngCursor } {
  const pool = [...items];
  const take = Math.max(0, Math.min(count, pool.length));
  let cur = cloneRngCursor(cursor);
  const values: T[] = [];

  for (let i = 0; i < take; i++) {
    const step = nextInt(cur, i, pool.length - 1);
    cur = step.cursor;
    const tmp = pool[i];
    pool[i] = pool[step.value];
    pool[step.value] = tmp;
    values.push(pool[i]);
  }

  return { values, cursor: cur };
}
