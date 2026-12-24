import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_VERSION, APP_VERSION_LABEL } from '../../src/core';

describe('v1.16.12 Version Unification & Permanent Trader Handle Lock', () => {
  const rootDir = process.cwd();

  it('keeps APP_VERSION aligned with package.json, game_config.json, and all UI version labels', () => {
    expect(APP_VERSION).toBe('1.16.12');
    expect(APP_VERSION_LABEL).toBe('v1.16.12');

    const pkg = JSON.parse(fs.readFileSync(path.resolve(rootDir, 'package.json'), 'utf8')) as {
      version: string;
    };
    expect(pkg.version).toBe(APP_VERSION);

    const gameConfig = JSON.parse(
      fs.readFileSync(path.resolve(rootDir, 'public/data/game_config.json'), 'utf8')
    ) as { game_version: string };
    expect(gameConfig.game_version).toBe(APP_VERSION_LABEL);

    const uiFilesWithVersion = [
      'src/ui/EnterExchangeScreen.tsx',
      'src/ui/TitleScreen.tsx',
      'src/ui/RankingsModal.tsx',
      'src/ui/AccountModal.tsx',
      'src/ui/HelpModal.tsx',
      'src/ui/SettingsDrawer.tsx',
    ];

    for (const rel of uiFilesWithVersion) {
      const src = fs.readFileSync(path.resolve(rootDir, rel), 'utf8');
      expect(src, `${rel} should reference APP_VERSION_LABEL`).toContain('APP_VERSION_LABEL');
    }

    // Ensure no stale hardcoded menu version strings remain
    const enterSrc = fs.readFileSync(path.resolve(rootDir, 'src/ui/EnterExchangeScreen.tsx'), 'utf8');
    expect(enterSrc).not.toContain('TACTICS ONLINE // v1.4');

    const titleSrc = fs.readFileSync(path.resolve(rootDir, 'src/ui/TitleScreen.tsx'), 'utf8');
    expect(titleSrc).not.toContain('TACTICS ONLINE // v1.12');

    const rankingsSrc = fs.readFileSync(path.resolve(rootDir, 'src/ui/RankingsModal.tsx'), 'utf8');
    expect(rankingsSrc).not.toContain('v{rankingConfig.version}');
  });

  it('enforces one-time permanent Trader Handle confirmation and lock in store and AccountModal', () => {
    const storeSrc = fs.readFileSync(path.resolve(rootDir, 'src/state/gameStore.ts'), 'utf8');
    expect(storeSrc).toContain('const [handleLocked, setHandleLocked] = useState<boolean>(false);');
    expect(storeSrc).toContain('if (hasCustomHandleRef.current)');
    expect(storeSrc).toContain('Your Trader Handle is permanently locked and cannot be changed.');

    const modalSrc = fs.readFileSync(path.resolve(rootDir, 'src/ui/AccountModal.tsx'), 'utf8');
    expect(modalSrc).toContain('data-testid="trader-handle-confirm-box"');
    expect(modalSrc).toContain('data-testid="trader-handle-confirm-btn"');
    expect(modalSrc).toContain('data-testid="trader-handle-cancel-btn"');
    expect(modalSrc).toContain('data-testid="trader-handle-locked"');
    expect(modalSrc).toContain('Confirm Permanent Trader Handle');
    expect(modalSrc).toContain('permanent for now and cannot be changed');

    // Zero Unicode emojis/pictographs in AccountModal
    expect(modalSrc).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });

  it('enforces one-time hasCustomHandle immutability in firestore.rules', () => {
    const rulesSrc = fs.readFileSync(path.resolve(rootDir, 'firestore.rules'), 'utf8');
    expect(rulesSrc).toContain("allow delete: if false;");
    expect(rulesSrc).toContain("!resource.data.get('hasCustomHandle', false)");
    expect(rulesSrc).toContain('request.resource.data.hasCustomHandle == true');
    expect(rulesSrc).toContain("request.resource.data.traderHandle == resource.data.get('traderHandle', '')");
    expect(rulesSrc).toContain('function matchesLockedTraderHandle(userId, handle)');
    expect(rulesSrc).toContain('matchesLockedTraderHandle(userId, request.resource.data.traderHandle)');
    expect(rulesSrc).toContain('matchesLockedTraderHandle(request.auth.uid, request.resource.data.hostHandle)');
    expect(rulesSrc).toContain('matchesLockedTraderHandle(request.auth.uid, request.resource.data.guestHandle)');
  });

  it('consolidates Audio, UI, and Help (?) into SettingsDrawer and moves Settings to TitleScreen utility row', () => {
    const titleSrc = fs.readFileSync(path.resolve(rootDir, 'src/ui/TitleScreen.tsx'), 'utf8');
    expect(titleSrc).toContain('data-testid="title-settings-btn"');
    expect(titleSrc).toContain('aria-label="Settings"');
    expect(titleSrc).not.toContain('UI: {prefs.uiModeOverride.toUpperCase()}');
    expect(titleSrc).not.toContain('toggleMute');
    expect(titleSrc).not.toContain('Help and keybindings');

    const utilIdx = titleSrc.indexOf('className="title-util-row"');
    expect(utilIdx).toBeGreaterThan(-1);
    const settingsBtnIdx = titleSrc.indexOf('data-testid="title-settings-btn"');
    expect(settingsBtnIdx).toBeGreaterThan(utilIdx);

    const settingsSrc = fs.readFileSync(path.resolve(rootDir, 'src/ui/SettingsDrawer.tsx'), 'utf8');
    expect(settingsSrc).toContain('data-testid="settings-audio-mute-btn"');
    expect(settingsSrc).toContain('settings-ui-mode-');
    expect(settingsSrc).toContain('data-testid="settings-help-btn"');
    expect(settingsSrc).toContain('aria-label="Help and keybindings"');

    // Zero Unicode emojis/pictographs in TitleScreen, SettingsDrawer, LimitedTimeBoardBanner, or RankedPlaylistModal
    expect(titleSrc).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
    expect(settingsSrc).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);

    const bannerSrc = fs.readFileSync(path.resolve(rootDir, 'src/ui/LimitedTimeBoardBanner.tsx'), 'utf8');
    expect(bannerSrc).toContain('data-testid="btn-limited-board-ranked-skirmish"');
    expect(bannerSrc).toContain('data-testid="btn-limited-board-ranked-online"');
    expect(bannerSrc).toContain('btn-ranked-paper');
    expect(bannerSrc).toContain('btn-ranked-online');
    expect(bannerSrc).not.toContain('CUSTOMIZE');
    expect(bannerSrc).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);

    const playlistSrc = fs.readFileSync(path.resolve(rootDir, 'src/ui/RankedPlaylistModal.tsx'), 'utf8');
    expect(playlistSrc).toContain('data-testid="ranked-featured-board-callout"');
    expect(playlistSrc).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
