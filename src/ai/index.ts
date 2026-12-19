/**
 * Nasdaqia Tactics Online v1 — AI Engine Barrel Export & Bridge Registration
 */

import { registerAIController } from '../state/aiBridge';
import type { AIController } from '../state/aiBridge';
import {
  deploySmartUnits,
  draftSmartArmy,
  pickSmartGoddess,
} from './DraftAI';
import { chooseTacticalAction } from './TacticalAI';

export {
  DAILY_CHALLENGE_STORAGE_KEY,
  createDailyChallenge,
  getDailyChallengeStatus,
  recordDailyChallengeWin,
} from './DailyChallenge';
export type {
  DailyChallenge,
  DailyChallengeRecord,
  DailyChallengeStatus,
} from './DailyChallenge';
export {
  deploySmartUnits,
  draftSmartArmy,
  pickSmartGoddess,
} from './DraftAI';
export {
  chooseTacticalAction,
  computeUnitEffectiveSummary,
} from './TacticalAI';

export const nasdaqiaAIController: AIController = {
  id: 'nasdaqia_tactical_ai_v1',
  name: 'Nasdaqia Tactical AI v1',
  pickGoddess: pickSmartGoddess,
  draftArmy: draftSmartArmy,
  deployUnits: deploySmartUnits,
  chooseNextAction: chooseTacticalAction,
};

/**
 * Registers the multi-difficulty Nasdaqia Tactical AI with `src/state/aiBridge.ts`.
 * Call once during app startup (e.g., in `src/main.tsx`).
 */
export function registerNasdaqiaAI(): AIController {
  registerAIController(nasdaqiaAIController);
  return nasdaqiaAIController;
}
