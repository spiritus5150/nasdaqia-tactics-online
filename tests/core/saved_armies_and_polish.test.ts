import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  buildNeutralMarketState,
  createInitialState,
  formatMarketDate,
  loadCanonicalData,
  loadMap,
  validateDraft,
} from '../../src/core';
import type { CanonicalGameData, MapDef } from '../../src/core';
import {
  MAX_CUSTOM_BUILDS_PER_GODDESS,
  analyzeArmyRoster,
  getSavedArmiesForFaction,
  getSavedArmiesForFactionAndTier,
  loadSavedArmies,
  saveCustomGoddessBuild,
} from '../../src/state/savedArmies';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

let data: CanonicalGameData;
let largeMap: MapDef;

beforeAll(async () => {
  data = await loadCanonicalData();
  largeMap = await loadMap('large_wall_street_corridor');
});

describe('v1.16.10 Market Date, 3 Custom Builds per Goddess, Draft & UI Polish', () => {
  const hadWindow = 'window' in globalThis;
  const origWindow = (globalThis as { window?: unknown }).window;

  beforeEach(() => {
    const storage = createMemoryStorage();
    (globalThis as { window: unknown }).window = { localStorage: storage };
  });

  afterEach(() => {
    if (hadWindow) {
      (globalThis as { window: unknown }).window = origWindow;
    } else {
      delete (globalThis as { window?: unknown }).window;
    }
  });

  it('formats YYYY-MM-DD market dates as MM/DD/YYYY and passes through invalid strings', () => {
    expect(formatMarketDate('2026-12-21')).toBe('12/21/2026');
    expect(formatMarketDate('2027-01-05')).toBe('01/05/2027');
    expect(formatMarketDate('bad')).toBe('bad');
    expect(formatMarketDate('')).toBe('');
  });

  it('enforces up to 3 custom builds per Goddess, in-place updates, independent Goddess slots, and strict tier+faction filtering', () => {
    expect(MAX_CUSTOM_BUILDS_PER_GODDESS).toBe(3);

    const b1 = saveCustomGoddessBuild({
      name: 'Appla Aggro',
      faction: 'Appla',
      tier: 'medium_ranked',
      unitIds: ['APP-SOL-1', 'APP-TNK-1'],
    });
    expect(b1.ok).toBe(true);
    expect(b1.saved?.id).toBeTruthy();

    const b2 = saveCustomGoddessBuild({
      name: 'Appla Siege',
      faction: 'Appla',
      tier: 'large',
      unitIds: ['APP-SOL-1', 'APP-EXC-1'],
    });
    expect(b2.ok).toBe(true);

    const b3 = saveCustomGoddessBuild({
      name: 'Appla Small',
      faction: 'Appla',
      tier: 'small',
      unitIds: ['APP-SOL-1'],
    });
    expect(b3.ok).toBe(true);

    // 4th distinct build for Appla must be rejected
    const b4 = saveCustomGoddessBuild({
      name: 'Appla Fourth',
      faction: 'Appla',
      tier: 'medium_ranked',
      unitIds: ['APP-SOL-1'],
    });
    expect(b4.ok).toBe(false);
    expect(b4.error).toMatch(/3 custom builds per Goddess/i);

    // In-place update by id succeeds even at 3/3
    const b1Updated = saveCustomGoddessBuild({
      id: b1.saved!.id,
      name: 'Appla Aggro v2',
      faction: 'Appla',
      tier: 'medium_ranked',
      unitIds: ['APP-SOL-1', 'APP-TNK-1', 'APP-RNG-1'],
    });
    expect(b1Updated.ok).toBe(true);
    expect(b1Updated.saved?.id).toBe(b1.saved!.id);
    expect(getSavedArmiesForFaction(loadSavedArmies(), 'Appla')).toHaveLength(3);

    // Separate Goddess has independent 3-build cap
    const m1 = saveCustomGoddessBuild({
      name: 'Micro Hold',
      faction: 'Micro',
      tier: 'medium_ranked',
      unitIds: ['MIC-SOL-1'],
    });
    const m2 = saveCustomGoddessBuild({
      name: 'Micro Push',
      faction: 'Micro',
      tier: 'medium_ranked',
      unitIds: ['MIC-TNK-1'],
    });
    const m3 = saveCustomGoddessBuild({
      name: 'Micro Flex',
      faction: 'Micro',
      tier: 'small',
      unitIds: ['MIC-SOL-1'],
    });
    expect(m1.ok && m2.ok && m3.ok).toBe(true);
    expect(getSavedArmiesForFaction(loadSavedArmies(), 'Micro')).toHaveLength(3);

    // Strict faction + tier filter
    const applaMedium = getSavedArmiesForFactionAndTier(loadSavedArmies(), 'Appla', 'medium_ranked');
    expect(applaMedium).toHaveLength(1);
    expect(applaMedium[0].name).toBe('Appla Aggro v2');

    const microMedium = getSavedArmiesForFactionAndTier(loadSavedArmies(), 'Micro', 'medium_ranked');
    expect(microMedium).toHaveLength(2);
  });

  it('rejects duplicate Executives in Large tier via validateDraft', () => {
    const state = createInitialState({
      data,
      mapDef: largeMap,
      matchSeed: 4242,
      marketState: buildNeutralMarketState(),
      rules: {
        tier: 'large',
        enableV11Terrain: true,
        enableVixHazards: false,
        fogOfWarActive: false,
      },
    });
    state.players.p1.faction = 'Appla';
    const res = validateDraft(state, 'p1', ['APP-EXC-1', 'APP-EXC-1', 'APP-SOL-1'], data);
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/max 1 copy/i);
  });

  it('flags all 4 Closing-Bell-locked heal units in analyzeArmyRoster', () => {
    for (const healId of ['APP-EXC-1', 'NIV-EXC-1', 'MIC-EXC-2', 'NIV-SIG-1']) {
      const analysis = analyzeArmyRoster([healId], data);
      const healCheck = analysis.synergies.find((s) => s.label === 'Closing Bell Heal Caution');
      expect(healCheck, `Missing Closing Bell check for ${healId}`).toBeDefined();
      expect(healCheck?.ok, `${healId} should trigger Closing Bell heal caution`).toBe(false);
    }
  });

  it('keeps ArmyBuilderScreen and DraftScreen free of Unicode emojis', () => {
    const rootDir = process.cwd();
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    for (const rel of ['src/ui/ArmyBuilderScreen.tsx', 'src/ui/DraftScreen.tsx']) {
      const src = fs.readFileSync(path.resolve(rootDir, rel), 'utf8');
      expect(src, `${rel} must not contain Unicode emojis`).not.toMatch(emojiRe);
    }
  });
});
