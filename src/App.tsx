/**
 * Nasdaqia Tactics Online v1 — Root App Shell
 */

import React, { Component, Suspense, lazy, type ErrorInfo, type ReactNode } from 'react';
import {
  BattleClashModal,
  EventBanner,
  HyperscaleCutIn,
} from './ui/battle';
import { GameStoreProvider, useGameStore } from './state/gameStore';
import { EnterExchangeScreen } from './ui/EnterExchangeScreen';
import { PrivacyCurtain } from './ui/PrivacyCurtain';
import { TitleScreen } from './ui/TitleScreen';
import { TutorialCoach } from './ui/TutorialCoach';

// Lazy-loaded secondary screens (keeps Three.js, src/render, and heavy screens off initial bundle)
const DraftScreen = lazy(() =>
  import('./ui/DraftScreen').then((m) => ({ default: m.DraftScreen }))
);
const MatchHUD = lazy(() =>
  import('./ui/MatchHUD').then((m) => ({ default: m.MatchHUD }))
);
const ArmyBuilderScreen = lazy(() =>
  import('./ui/ArmyBuilderScreen').then((m) => ({ default: m.ArmyBuilderScreen }))
);
const CodexScreen = lazy(() =>
  import('./ui/CodexScreen').then((m) => ({ default: m.CodexScreen }))
);
const JukeboxScreen = lazy(() =>
  import('./ui/JukeboxScreen').then((m) => ({ default: m.JukeboxScreen }))
);
const ReplayViewerScreen = lazy(() =>
  import('./ui/ReplayViewerScreen').then((m) => ({ default: m.ReplayViewerScreen }))
);

// Lazy-loaded modals & drawers (fetched only when opened)
const MatchSetupModal = lazy(() =>
  import('./ui/MatchSetupModal').then((m) => ({ default: m.MatchSetupModal }))
);
const OnlineLobbyModal = lazy(() =>
  import('./ui/OnlineLobbyModal').then((m) => ({ default: m.OnlineLobbyModal }))
);
const RankingsModal = lazy(() =>
  import('./ui/RankingsModal').then((m) => ({ default: m.RankingsModal }))
);
const RankedPlaylistModal = lazy(() =>
  import('./ui/RankedPlaylistModal').then((m) => ({ default: m.RankedPlaylistModal }))
);
const AccountModal = lazy(() =>
  import('./ui/AccountModal').then((m) => ({ default: m.AccountModal }))
);
const SettingsDrawer = lazy(() =>
  import('./ui/SettingsDrawer').then((m) => ({ default: m.SettingsDrawer }))
);
const HelpModal = lazy(() =>
  import('./ui/HelpModal').then((m) => ({ default: m.HelpModal }))
);

const ScreenLoadingFallback: React.FC = () => (
  <div
    className="app-root"
    style={{
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
    }}
  >
    <div
      className="font-mono text-hype"
      style={{ fontSize: 'var(--type-micro)', letterSpacing: '0.16em' }}
    >
      LOADING EXCHANGE FLOOR…
    </div>
  </div>
);

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'A screen module failed to load.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[AppErrorBoundary] Recovered from render/load error:', error, info);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          className="app-root"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            textAlign: 'center',
          }}
        >
          <div className="modal-card" style={{ maxWidth: 460, padding: 20 }}>
            <h1 className="font-display text-danger" style={{ margin: '0 0 8px' }}>
              Display Interrupted
            </h1>
            <p className="text-secondary" style={{ fontSize: 'var(--type-body)', marginBottom: 16 }}>
              {this.state.message}
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.location.reload()}
            >
              Reload Exchange
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const AppContent: React.FC = () => {
  const {
    ready,
    loadError,
    hasEnteredExchange,
    screen,
    setScreen,
    setupModalOpen,
    onlineModalOpen,
    rankingsModalOpen,
    rankedPlaylistModalTrack,
    accountModalOpen,
    helpOpen,
    activeDrawer,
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

  // PF-06: Render EnterExchangeScreen immediately on mount without gating behind !ready
  if (!hasEnteredExchange) {
    return (
      <div className="app-root">
        <EnterExchangeScreen />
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

  return (
    <div className="app-root">
      {screen === 'title' && <TitleScreen />}
      <Suspense fallback={<ScreenLoadingFallback />}>
        {screen === 'draft' && <DraftScreen />}
        {screen === 'match' && <MatchHUD />}
        {screen === 'builder' && <ArmyBuilderScreen />}
        {screen === 'codex' && <CodexScreen />}
        {screen === 'jukebox' && <JukeboxScreen />}
        {screen === 'replay' && <ReplayViewerScreen />}
      </Suspense>

      {/* Persistent Modals & Drawers */}
      <Suspense fallback={null}>
        {setupModalOpen && <MatchSetupModal />}
        {onlineModalOpen && <OnlineLobbyModal />}
        {rankingsModalOpen && <RankingsModal />}
        {Boolean(rankedPlaylistModalTrack) && <RankedPlaylistModal />}
        {accountModalOpen && <AccountModal />}
        {activeDrawer === 'settings' && <SettingsDrawer />}
        {helpOpen && <HelpModal />}
      </Suspense>
      <PrivacyCurtain />
      <TutorialCoach />

      {/* Battle Theater Overlays (statically bundled for instant 0ms mount & zero CSS flash) */}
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
    <AppErrorBoundary>
      <GameStoreProvider>
        <AppContent />
      </GameStoreProvider>
    </AppErrorBoundary>
  );
}

export default App;
