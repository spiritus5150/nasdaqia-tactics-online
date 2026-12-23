/**
 * Nasdaqia Tactics Online v1 — Interactive First-Match Guided Tutorial Steps
 * Small $24 Open Market onboarding coach (Bloomberg-meets-Clippy tone).
 */

export interface TutorialStepDef {
  id: string;
  stepNumber: number;
  title: string;
  body: string;
  hint: string;
}

export const TUTORIAL_STEPS: readonly TutorialStepDef[] = [
  {
    id: 'select_unit',
    stepNumber: 1,
    title: 'Select a Standee',
    body: 'Click or tap any cyan ▲ unit on the south rows. Flat rimless base colors reveal unit classes at a glance.',
    hint: 'Tip: Press Tab to cycle ready units.',
  },
  {
    id: 'flank_cp',
    stepNumber: 2,
    title: 'Three Flanks & CP Tolls',
    body: 'Each flank (West, Center, East) holds its own Command Points. Crossing a flank border costs a +3 MOV toll.',
    hint: 'Player 1 starts Turn 1 with -1 CP/flank (min 1).',
  },
  {
    id: 'road_bonus',
    stepNumber: 3,
    title: 'Express Lane Bonus (+1 MOV)',
    body: 'Road tiles cost 1 MOV and grant +1 bonus MOV when you begin your move standing on a Road.',
    hint: 'Move along fiber lanes to reach midfield faster.',
  },
  {
    id: 'exchange_points',
    stepNumber: 4,
    title: 'Capture Exchange Points ($)',
    body: 'Sticky Capture: +1 Hype when taken (max once per Exchange Point per player per round). Hold all Exchange Points on the board for 3 consecutive turns for Market Monopoly!',
    hint: 'Exchange Points grant +0 DEF — guard them carefully.',
  },
  {
    id: 'combat_cover',
    stepNumber: 5,
    title: 'Zero-Click Forecast & Cover',
    body: 'Hover an enemy in range to inspect exact DMG, Hit%, Crit%, and LETHAL thresholds. There are NO counterattacks!',
    hint: 'Grove (-10%/+1) & Rubble (-15%/+2) hit penalties apply to Ranged/Siege only.',
  },
  {
    id: 'hype_end_turn',
    stepNumber: 6,
    title: 'Hype, Hyperscale & End Turn',
    body: 'Spend Hype (max 12) for Goddess skills or Hyperscale Form (10H, 0 CP). Press End Turn (Space/E) when done.',
    hint: 'Closing Bell locks all healing during the final 4 rounds!',
  },
];
