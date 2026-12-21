/**
 * Nasdaqia Tactics Online — Firebase Cloud Functions v2 Entrypoint
 *
 * Exports the server-authoritative ranked system (`rankedFunctions.js`) and
 * the scheduled Yahoo Finance -> Firestore market feed (`marketSync.js`).
 */

export {
  startRankedSkirmish,
  completeRankedSkirmish,
  finalizeRankedOnlineMatch,
  getActiveMarketEvent,
} from './rankedFunctions.js';

export {
  syncMarketOpen,
  syncMarketMidday,
  syncMarketClose,
  syncMarketNow,
} from './marketSync.js';
