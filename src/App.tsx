/**
 * Nasdaqia Tactics Online v1 — Root App Shell
 */

import React from 'react';
import {
  BattleClashModal,
  EventBanner,
  HyperscaleCutIn,
} from './ui/battle';
import { GameStoreProvider, useGameStore } from './state/gameStore';
import { AccountModal } from './ui/AccountModal';
import { ArmyBuilderScreen } from './ui/ArmyBuilderScreen';
import { CodexScreen } from './ui/CodexScreen';
import { DraftScreen } from './ui/DraftScreen';
import { EnterExchangeScreen } from './ui/EnterExchangeScreen';
import { HelpModal } from './ui/HelpModal';
import { JukeboxScreen } from './ui/JukeboxScreen';
import { MatchHUD } from './ui/MatchHUD';
import { MatchSetupModal } from './ui/MatchSetupModal';
import { OnlineLobbyModal } from './ui/OnlineLobbyModal';
import { PrivacyCurtain } from './ui/PrivacyCurtain';
import { RankedPlaylistModal } from './ui/RankedPlaylistModal';
import { RankingsModal } from './ui/RankingsModal';
import { ReplayViewerScreen } from './ui/ReplayViewerScreen';
import { SettingsDrawer } from './ui/SettingsDrawer';
import { TitleScreen } from './ui/TitleScreen';
import { TutorialCoach } from './ui/TutorialCoach';

const AppContent: React.FC = () => {
  const {
    ready,
    loadError,
    hasEnteredExchange,
    screen,
    setScreen,
    prefs,
    activeClash,
    dismissClash,
    activeCutIn,
    dismissCutIn,
    activeBanner,
    dismissBanner,
    startMatch,
    leaveMatchToTitle,
    currentReplayLog,
    setActiveReplayToView,
    toasts,
  } = useGameStore();

  if (loadError) {
    return (
      <div
        className="app-root"
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center' }}
      >
        <div className="modal-card" style={{ maxWidth: 480, padding: 20 }}>
          <h1 className="font-display text-danger" style={{ margin: '0 0 8px' }}>
            Failed to Load Market Data
          </h1>
          <p className="text-secondary" style={{ fontSize: 'var(--type-body)' }}>
            {loadError}
          </p>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            Reload Client
          </button>
        </div>
      </div>
    );
  }

  if (!ready) {
    return (
      <div
        className="app-root"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
        }}
      >
        <div
          className="font-display"
          style={{
            fontSize: '2rem',
            fontWeight: 700,
            fontStyle: 'italic',
            letterSpacing: '0.06em',
            color: 'var(--text-primary)',
          }}
        >
          NASDAQIA
        </div>
        <div className="font-mono text-hype" style={{ fontSize: 'var(--type-micro)', letterSpacing: '0.16em' }}>
          INITIALIZING TRADING FLOOR…
        </div>
      </div>
    );
  }

  if (!hasEnteredExchange) {
    return (
      <div className="app-root">
        <EnterExchangeScreen />
      </div>
    );
  }

  return (
    <div className="app-root">
      {screen === 'title' && <TitleScreen />}
      {screen === 'draft' && <DraftScreen />}
      {screen === 'match' && <MatchHUD />}
      {screen === 'builder' && <ArmyBuilderScreen />}
      {screen === 'codex' && <CodexScreen />}
      {screen === 'jukebox' && <JukeboxScreen />}
      {screen === 'replay' && <ReplayViewerScreen />}

      {/* Persistent Modals & Drawers */}
      <MatchSetupModal />
      <OnlineLobbyModal />
      <RankingsModal />
      <RankedPlaylistModal />
      <AccountModal />
      <SettingsDrawer />
      <HelpModal />
      <PrivacyCurtain />
      <TutorialCoach />

      {/* Battle Theater Overlays */}
      <BattleClashModal
        data={activeClash}
        speed={prefs.vignetteSpeed}
        reducedMotion={prefs.reducedMotion}
        onComplete={dismissClash}
        onSkip={dismissClash}
      />
      <HyperscaleCutIn
        data={activeCutIn}
        speed={prefs.vignetteSpeed}
        reducedMotion={prefs.reducedMotion}
        onComplete={dismissCutIn}
        onSkip={dismissCutIn}
      />
      <EventBanner
        data={activeBanner}
        speed={prefs.vignetteSpeed}
        reducedMotion={prefs.reducedMotion}
        onDismiss={dismissBanner}
        onRematch={() => void startMatch()}
        onViewReplay={() => {
          if (currentReplayLog) setActiveReplayToView(currentReplayLog);
          dismissBanner();
          setScreen('replay');
        }}
        onReturnToLobby={leaveMatchToTitle}
      />

      {/* Ephemeral Toast Stack */}
      <div className="toast-container" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast-msg ${
              t.kind === 'error'
                ? 'toast-msg--error'
                : t.kind === 'warn'
                  ? 'toast-msg--warn'
                  : t.kind === 'bull'
                    ? 'toast-msg--bull'
                    : ''
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
};

export function App(): React.ReactElement {
  return (
    <GameStoreProvider>
      <AppContent />
    </GameStoreProvider>
  );
}

export default App;
