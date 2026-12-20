import { describe, expect, it } from 'vitest';
import { isSnowSeason, mountMenuSnow } from '../../src/ui/menuSnow';

describe('Seasonal Main Menu Snow (Dec 1 – Dec 31)', () => {
  it('enables snow throughout December and disables starting January 1', () => {
    expect(isSnowSeason(new Date(2026, 11, 1, 0, 0, 0))).toBe(true);
    expect(isSnowSeason(new Date(2026, 11, 20, 12, 0, 0))).toBe(true);
    expect(isSnowSeason(new Date(2026, 11, 31, 23, 59, 59))).toBe(true);

    expect(isSnowSeason(new Date(2027, 0, 1, 0, 0, 0))).toBe(false);
    expect(isSnowSeason(new Date(2026, 10, 30, 23, 59, 59))).toBe(false);
    expect(isSnowSeason(new Date(2026, 6, 15, 12, 0, 0))).toBe(false);
  });

  it('no-ops cleanly in non-DOM environments, outside December, or under reducedMotion', () => {
    const noDom = mountMenuSnow(null, { date: new Date(2026, 11, 20) });
    expect(noDom.isActive).toBe(false);
    expect(() => {
      noDom.start();
      noDom.stop();
      noDom.destroy();
    }).not.toThrow();

    const offSeason = mountMenuSnow(null, { date: new Date(2027, 0, 1) });
    expect(offSeason.isActive).toBe(false);

    const reduced = mountMenuSnow(null, {
      date: new Date(2026, 11, 20),
      forceEnable: true,
      reducedMotion: true,
    });
    expect(reduced.isActive).toBe(false);
  });
});
