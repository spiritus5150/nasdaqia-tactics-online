/**
 * Nasdaqia Tactics Online — Firebase Cloud Functions v2 Entrypoint
 *
 * Exports the server-authoritative ranked system (`rankedFunctions.js`).
 * Note: Live market/VIX snapshots in this repo are synced via `scripts/fetch_market.py`
 * and GitHub Actions; if a `marketSync.js` module is added later, re-export it alongside.
 */

export {
  startRankedSkirmish,
  completeRankedSkirmish,
  finalizeRankedOnlineMatch,
  getActiveMarketEvent,
} from './rankedFunctions.js';
