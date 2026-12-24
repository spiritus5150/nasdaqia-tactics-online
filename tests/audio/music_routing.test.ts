import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AudioEngine,
  TITLE_AFTER_HOURS_TRACK_ID,
  TITLE_OPEN_MARKET_TRACK_ID,
  resolveMapMusicTrackId,
  resolveTitleLobbyMusicTrackId,
  type MusicTrackEntry,
} from '../../src/audio/AudioEngine';

const publicDir = path.resolve(process.cwd(), 'public');
const musicManifest = JSON.parse(
  fs.readFileSync(path.join(publicDir, 'data', 'music_manifest.json'), 'utf-8')
) as { tracks: MusicTrackEntry[] };
const mapsIndex = JSON.parse(
  fs.readFileSync(path.join(publicDir, 'data', 'maps', 'index.json'), 'utf-8')
) as { maps: Array<{ id?: string; map_id?: string }> } | Array<{ id?: string; map_id?: string }>;

function getCanonicalMapIds(): string[] {
  const list = Array.isArray(mapsIndex) ? mapsIndex : mapsIndex.maps;
  return list.map((m) => (m.map_id ?? m.id ?? '').trim()).filter(Boolean);
}

describe('Per-board music routing & audio manifest integrity', () => {
  it('maps all 13 boards to 13 strictly unique mus_map_* tracks and redirects legacy Winter Bell ID', () => {
    const mapIds = getCanonicalMapIds();
    expect(mapIds).toHaveLength(13);

    const resolved = mapIds.map((mapId) => resolveMapMusicTrackId(mapId, false, musicManifest.tracks));
    const unique = new Set(resolved);
    expect(unique.size).toBe(13);

    for (const trackId of resolved) {
      expect(trackId).toMatch(/^mus_map_/);
      expect(trackId).not.toBe('mus_battle_forecast_war');
      expect(musicManifest.tracks.some((t) => t.id === trackId)).toBe(true);
    }

    expect(resolveMapMusicTrackId('small_christmas_village', false, musicManifest.tracks)).toBe(
      'mus_map_christmas_village'
    );
    expect(resolveMapMusicTrackId('medium_polar_express_depot', false, musicManifest.tracks)).toBe(
      'mus_map_polar_express_depot'
    );
    expect(resolveMapMusicTrackId('medium_holiday_exchange', false, musicManifest.tracks)).toBe(
      'mus_map_polar_express_depot'
    );
  });

  it('does NOT collapse per-board music to mus_battle_forecast_war when Forecast of War is active', async () => {
    const mapIds = getCanonicalMapIds();
    const engine = new AudioEngine();
    const seen = new Set<string>();

    for (const mapId of mapIds) {
      await engine.playMapMusic(mapId, true, false, 0);
      const currentId = engine.getCurrentTrackId();
      expect(currentId).toBe(resolveMapMusicTrackId(mapId, false, musicManifest.tracks));
      expect(currentId).not.toBe('mus_battle_forecast_war');
      if (currentId) seen.add(currentId);
    }

    expect(seen.size).toBe(13);
    engine.dispose();
  });

  it('switches to mus_closing_bell when Closing Bell is active', async () => {
    expect(resolveMapMusicTrackId('small_silicon_strip', true, musicManifest.tracks)).toBe(
      'mus_closing_bell'
    );
    expect(resolveMapMusicTrackId('large_fab_foundry', true, musicManifest.tracks)).toBe(
      'mus_closing_bell'
    );

    const engine = new AudioEngine();
    await engine.playMapMusic('medium_ipo_trading_floor', true, true, 0);
    expect(engine.getCurrentTrackId()).toBe('mus_closing_bell');
    engine.dispose();
  });

  it('verifies all 18 music_manifest.json tracks exist on disk in both .ogg and .mp3 and are non-empty', () => {
    expect(musicManifest.tracks).toHaveLength(18);
    for (const track of musicManifest.tracks) {
      const oggPath = path.join(publicDir, track.ogg.replace(/^\/+/, ''));
      const mp3Path = path.join(publicDir, track.mp3.replace(/^\/+/, ''));
      expect(fs.existsSync(oggPath), `Missing OGG for ${track.id}: ${track.ogg}`).toBe(true);
      expect(fs.existsSync(mp3Path), `Missing MP3 for ${track.id}: ${track.mp3}`).toBe(true);
      expect(fs.statSync(oggPath).size, `Empty OGG for ${track.id}`).toBeGreaterThan(10_000);
      expect(fs.statSync(mp3Path).size, `Empty MP3 for ${track.id}`).toBeGreaterThan(10_000);
    }
  });

  it('verifies all 16 looping soundtrack tracks are 2–3 minutes (120–180s) while stings remain < 15s', () => {
    const looping = musicManifest.tracks.filter((t) => t.loop);
    const stings = musicManifest.tracks.filter((t) => !t.loop);
    expect(looping).toHaveLength(16);
    expect(stings).toHaveLength(2);

    for (const track of looping) {
      expect(
        track.durationSec,
        `${track.id} expected 120–180s, got ${track.durationSec}s`
      ).toBeGreaterThanOrEqual(120);
      expect(
        track.durationSec,
        `${track.id} expected 120–180s, got ${track.durationSec}s`
      ).toBeLessThanOrEqual(180);
    }
    for (const sting of stings) {
      expect(sting.durationSec).toBeGreaterThan(2);
      expect(sting.durationSec).toBeLessThan(15);
    }
  });

  it('selects Opening Bell Lounge during open market hours and After-Hours Fog otherwise', () => {
    expect(TITLE_OPEN_MARKET_TRACK_ID).toBe('mus_title_lobby');
    expect(TITLE_AFTER_HOURS_TRACK_ID).toBe('mus_battle_forecast_war');

    expect(
      resolveTitleLobbyMusicTrackId({
        market_session: 'open',
        is_market_holiday: false,
        fog_of_war_active: false,
      })
    ).toBe('mus_title_lobby');

    expect(
      resolveTitleLobbyMusicTrackId({
        market_session: 'closed',
        is_market_holiday: false,
        fog_of_war_active: true,
      })
    ).toBe('mus_battle_forecast_war');

    expect(
      resolveTitleLobbyMusicTrackId({
        market_session: 'weekend_closed',
        is_market_holiday: false,
        fog_of_war_active: true,
      })
    ).toBe('mus_battle_forecast_war');

    expect(
      resolveTitleLobbyMusicTrackId({
        market_session: 'holiday_closed',
        is_market_holiday: true,
        fog_of_war_active: true,
      })
    ).toBe('mus_battle_forecast_war');

    expect(
      resolveTitleLobbyMusicTrackId({
        market_session: 'open',
        is_market_holiday: true,
        fog_of_war_active: false,
      })
    ).toBe('mus_battle_forecast_war');

    expect(
      resolveTitleLobbyMusicTrackId({
        market_session: 'open',
        is_market_holiday: false,
        fog_of_war_active: true,
      })
    ).toBe('mus_battle_forecast_war');

    // Fallback to ET market clock when marketState is not yet loaded
    expect(resolveTitleLobbyMusicTrackId(null, new Date('2026-12-21T15:00:00Z'))).toBe('mus_title_lobby'); // Mon 10:00 ET
    expect(resolveTitleLobbyMusicTrackId(null, new Date('2026-12-21T23:00:00Z'))).toBe('mus_battle_forecast_war'); // Mon 18:00 ET
    expect(resolveTitleLobbyMusicTrackId(null, new Date('2026-12-19T17:00:00Z'))).toBe('mus_battle_forecast_war'); // Sat 12:00 ET
  });
});
