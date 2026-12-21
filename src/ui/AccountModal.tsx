/**
 * Nasdaqia Tactics Online v1.8 — Cloud Account, Trader Handle & Career Stats Modal
 *
 * Manages:
 * - Google Sign-In (with standalone browser fallback link when embedded/popup-blocked)
 * - Public Trader Handle editor (2-24 chars, [A-Za-z0-9 _.-]) for Global Leaderboards
 * - Lifetime Career Stats dashboard + 5-Goddess breakdown (available for both Guest & Signed-In)
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  APP_VERSION_LABEL,
  FACTION_LIST,
  TRADER_HANDLE_MAX_LEN,
  TRADER_HANDLE_MIN_LEN,
  getFavoriteGoddess,
  validateTraderHandle,
} from '../core';
import { useGameStore } from '../state/gameStore';
import { FACTION_META } from './uiIcons';
import { useDialogA11y } from './useDialogA11y';

export const AccountModal: React.FC = () => {
  const {
    accountModalOpen,
    setAccountModalOpen,
    authUser,
    authLoading,
    authError,
    authPopupFallbackUrl,
    traderHandle,
    needsHandleSetup,
    handleLocked,
    careerStats,
    signInWithGoogle,
    signOutUser,
    saveTraderHandle,
  } = useGameStore();

  const [handleInput, setHandleInput] = useState(traderHandle);
  const [pendingConfirmHandle, setPendingConfirmHandle] = useState<string | null>(null);
  const [handleSaving, setHandleSaving] = useState(false);
  const [handleFeedback, setHandleFeedback] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const modalCardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setHandleInput(traderHandle);
  }, [traderHandle, accountModalOpen]);

  useEffect(() => {
    if (handleLocked) {
      setPendingConfirmHandle(null);
    }
  }, [handleLocked]);

  useEffect(() => {
    setAvatarFailed(false);
  }, [authUser?.photoURL]);

  useEffect(() => {
    if (!accountModalOpen) {
      setHandleFeedback(null);
      setPendingConfirmHandle(null);
    }
  }, [accountModalOpen]);

  useDialogA11y({
    open: accountModalOpen,
    onClose: () => {
      if (pendingConfirmHandle && !handleSaving) {
        setPendingConfirmHandle(null);
      } else {
        setAccountModalOpen(false);
      }
    },
    containerRef: modalCardRef,
  });

  if (!accountModalOpen) return null;

  const winRateLabel =
    careerStats.totalMatches > 0
      ? `${Math.round((careerStats.wins / careerStats.totalMatches) * 100)}%`
      : '—';
  const favoriteGoddess = getFavoriteGoddess(careerStats);
  const avatarInitial = (traderHandle || authUser?.displayName || 'T').charAt(0).toUpperCase();

  const handleRequestConfirmHandle = (e: React.FormEvent) => {
    e.preventDefault();
    if (handleLocked) return;
    const check = validateTraderHandle(handleInput);
    if (!check.ok) {
      setHandleFeedback({ kind: 'error', text: check.error ?? 'Invalid Trader Handle.' });
      return;
    }
    setHandleFeedback(null);
    setPendingConfirmHandle(check.handle);
  };

  const handleConfirmPermanentHandle = async () => {
    if (!pendingConfirmHandle || handleLocked || handleSaving) return;
    setHandleSaving(true);
    setHandleFeedback(null);
    const target = pendingConfirmHandle;
    const res = await saveTraderHandle(target);
    setHandleSaving(false);
    if (res.ok) {
      setPendingConfirmHandle(null);
      setHandleFeedback({
        kind: 'ok',
        text: `Permanent Trader Handle locked: @${target}`,
      });
    } else {
      setHandleFeedback({ kind: 'error', text: res.error ?? 'Failed to save handle.' });
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-modal-title"
      data-testid="account-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) setAccountModalOpen(false);
      }}
    >
      <div ref={modalCardRef} className="modal-card account-modal-card" style={{ maxWidth: 620 }}>
        <div className="modal-header">
          <div>
            <h2
              id="account-modal-title"
              className="font-display"
              style={{ margin: 0, fontSize: '1.18rem' }}
            >
              {authUser ? 'TRADER ACCOUNT & CAREER' : 'SIGN IN TO NASDAQIA'}
            </h2>
            <div className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)' }}>
              {authUser
                ? `Cross-Device Cloud Sync · Global Leaderboards · Ranked Online · ${APP_VERSION_LABEL}`
                : `Guest Session · Local Storage Only · ${APP_VERSION_LABEL}`}
            </div>
          </div>
          <button
            type="button"
            className="drawer-close-btn"
            style={{ minWidth: 44, minHeight: 44 }}
            onClick={() => setAccountModalOpen(false)}
            aria-label="Close account modal"
          >
            ×
          </button>
        </div>

        <div className="modal-body account-modal-body">
          {authError && (
            <div className="account-alert account-alert--error" role="alert">
              <span>{authError}</span>
            </div>
          )}

          {!authUser ? (
            <section className="account-guest-card">
              <div className="account-guest-eyebrow">
                <span className="pill pill-hype">GOOGLE CLOUD SYNC</span>
                <span className="pill pill-bull">FREE ACCOUNT</span>
              </div>
              <h3 className="font-display account-guest-title">
                Sync Your Trading Floor Everywhere
              </h3>
              <p className="account-guest-desc">
                Sign in with Google to unlock cross-device cloud saves, global Wall Street
                Leaderboards, and live Ranked Online matchmaking.
              </p>
              <ul className="account-benefits-list">
                <li>
                  <strong>Cross-Device Rank Sync:</strong> Carry Paper Trading &amp; Trading Rank
                  Shares seamlessly between phone and computer.
                </li>
                <li>
                  <strong>Lifetime Career Stats &amp; Saved Armies:</strong> Automatically back up
                  per-Goddess records and up to 20 custom decks in the cloud.
                </li>
                <li>
                  <strong>Global Leaderboards &amp; Ranked Online:</strong> Claim your public{' '}
                  <code>@TraderHandle</code> and queue skill-based PvP matches.
                </li>
              </ul>
              <div className="account-guest-actions">
                <button
                  type="button"
                  className="btn btn-cta btn-touch account-google-btn"
                  data-testid="account-google-signin-btn"
                  disabled={authLoading}
                  onClick={() => void signInWithGoogle()}
                >
                  {authLoading ? 'Signing in…' : 'Sign in with Google'}
                </button>
                {authPopupFallbackUrl && (
                  <a
                    href={authPopupFallbackUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-sm btn-touch account-standalone-link"
                    data-testid="auth-standalone-link"
                  >
                    Open in Browser to Sign In ↗
                  </a>
                )}
              </div>
            </section>
          ) : (
            <>
              {/* Signed-In Profile Header */}
              <section className="account-profile-header">
                <div className="account-avatar-wrap" aria-hidden="true">
                  {authUser.photoURL && !avatarFailed ? (
                    <img
                      src={authUser.photoURL}
                      alt=""
                      className="account-avatar-img"
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarFailed(true)}
                    />
                  ) : (
                    <span className="account-avatar-fallback font-display">{avatarInitial}</span>
                  )}
                </div>
                <div className="account-profile-meta">
                  <div className="account-profile-top">
                    <strong className="font-display account-profile-handle">@{traderHandle}</strong>
                    <span className="pill pill-bull account-sync-pill">
                      <span className="title-account-dot" aria-hidden="true" />
                      Cloud Synced
                    </span>
                  </div>
                  {authUser.email && (
                    <div className="font-mono text-muted account-profile-email">
                      {authUser.email}
                    </div>
                  )}
                </div>
              </section>

              {/* One-Time Permanent Trader Handle Card */}
              <section
                className={`account-handle-card ${!handleLocked || needsHandleSetup ? 'is-highlighted' : 'is-locked'}`}
              >
                {handleLocked ? (
                  <div className="account-handle-locked" data-testid="trader-handle-locked">
                    <div className="rail-section-title" style={{ marginBottom: 4 }}>
                      <span>Public Trader Handle</span>
                      <span className="pill pill-flat account-handle-lock-badge">
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <rect x="4" y="11" width="16" height="10" rx="2" />
                          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                        </svg>
                        <span>LOCKED</span>
                      </span>
                    </div>
                    <div className="account-handle-locked-value font-mono">@{traderHandle}</div>
                    <div className="account-handle-locked-note text-muted">
                      Your Trader Handle is permanently locked and cannot be changed.
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="account-handle-banner font-mono" role="note">
                      Choose your Trader Handle carefully — once confirmed, your handle is permanent
                      for now and cannot be changed.
                    </div>
                    <div className="rail-section-title" style={{ marginBottom: 6 }}>
                      <span>Public Trader Handle</span>
                      <span className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)' }}>
                        {TRADER_HANDLE_MIN_LEN}–{TRADER_HANDLE_MAX_LEN} CHARS · A-Z 0-9 _ . -
                      </span>
                    </div>

                    {pendingConfirmHandle === null ? (
                      <form
                        className="account-handle-form"
                        data-testid="trader-handle-form"
                        onSubmit={handleRequestConfirmHandle}
                      >
                        <div className="account-handle-input-wrap">
                          <span className="account-handle-prefix font-mono" aria-hidden="true">
                            @
                          </span>
                          <input
                            type="text"
                            className="input-field account-handle-input font-mono"
                            data-testid="trader-handle-input"
                            value={handleInput}
                            minLength={TRADER_HANDLE_MIN_LEN}
                            maxLength={TRADER_HANDLE_MAX_LEN}
                            pattern="[A-Za-z0-9 _.\-]+"
                            placeholder="TraderHandle"
                            aria-label="Public Trader Handle"
                            onChange={(e) => {
                              setHandleInput(e.target.value);
                              if (handleFeedback) setHandleFeedback(null);
                            }}
                          />
                        </div>
                        <button
                          type="submit"
                          className="btn btn-primary btn-touch account-handle-save-btn"
                          data-testid="trader-handle-save-btn"
                          disabled={handleSaving}
                        >
                          Continue
                        </button>
                      </form>
                    ) : (
                      <div
                        className="account-handle-confirm"
                        data-testid="trader-handle-confirm-box"
                        role="alertdialog"
                        aria-label="Confirm permanent Trader Handle"
                      >
                        <div className="account-handle-confirm-title font-display">
                          Confirm Permanent Trader Handle
                        </div>
                        <div className="account-handle-confirm-handle font-mono">
                          @{pendingConfirmHandle}
                        </div>
                        <p className="account-handle-confirm-desc">
                          This Trader Handle is permanent for now and cannot be changed after
                          confirmation. Are you sure you want to lock in{' '}
                          <strong className="font-mono">@{pendingConfirmHandle}</strong>?
                        </p>
                        <div className="account-handle-confirm-actions">
                          <button
                            type="button"
                            className="btn btn-cta btn-touch"
                            data-testid="trader-handle-confirm-btn"
                            disabled={handleSaving}
                            onClick={() => void handleConfirmPermanentHandle()}
                          >
                            {handleSaving ? 'Locking…' : 'Confirm Permanent Handle'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-touch"
                            data-testid="trader-handle-cancel-btn"
                            disabled={handleSaving}
                            onClick={() => setPendingConfirmHandle(null)}
                          >
                            Go Back
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}

                {handleFeedback && (
                  <div
                    className={`account-handle-feedback font-mono ${
                      handleFeedback.kind === 'ok' ? 'text-bull' : 'text-danger'
                    }`}
                    role={handleFeedback.kind === 'error' ? 'alert' : 'status'}
                  >
                    {handleFeedback.text}
                  </div>
                )}
              </section>
            </>
          )}

          {/* Career Stats Dashboard (Shown for both Guest and Signed-In) */}
          <section className="account-career-section" data-testid="account-career-stats">
            <div className="rail-section-title" style={{ marginBottom: 8 }}>
              <span>Career Stats</span>
              <span className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)' }}>
                {authUser ? 'LIFETIME · CLOUD SYNCED' : 'LOCAL SESSION'}
              </span>
            </div>

            <div className="account-stats-grid tnum">
              <div className="account-stat-tile">
                <span className="account-stat-label">Total Matches</span>
                <strong className="account-stat-value font-mono">
                  {careerStats.totalMatches.toLocaleString('en-US')}
                </strong>
              </div>
              <div className="account-stat-tile">
                <span className="account-stat-label">Win Rate</span>
                <strong className="account-stat-value font-mono text-bull">{winRateLabel}</strong>
              </div>
              <div className="account-stat-tile">
                <span className="account-stat-label">Record (W-L)</span>
                <strong className="account-stat-value font-mono">
                  {careerStats.wins}W-{careerStats.losses}L
                </strong>
              </div>
              <div className="account-stat-tile">
                <span className="account-stat-label">Damage Dealt</span>
                <strong className="account-stat-value font-mono">
                  {careerStats.totalDamageDealt.toLocaleString('en-US')}
                </strong>
              </div>
              <div className="account-stat-tile">
                <span className="account-stat-label">Exchanges Captured</span>
                <strong className="account-stat-value font-mono">
                  {careerStats.totalExchangesCaptured.toLocaleString('en-US')}
                </strong>
              </div>
              <div className="account-stat-tile">
                <span className="account-stat-label">Hyperscales</span>
                <strong className="account-stat-value font-mono text-hype">
                  {careerStats.totalHyperscales.toLocaleString('en-US')}
                </strong>
              </div>
              <div className="account-stat-tile account-stat-tile--wide">
                <span className="account-stat-label">Favorite Goddess</span>
                <strong className="account-stat-value font-display">
                  {favoriteGoddess ?? '—'}
                </strong>
              </div>
            </div>

            {/* 5-Goddess Breakdown Row */}
            <div className="account-goddess-row" aria-label="Goddess career breakdown">
              {FACTION_LIST.map((faction) => {
                const stat = careerStats.goddessStats[faction];
                const meta = FACTION_META[faction];
                const isFav = favoriteGoddess === faction;
                return (
                  <div
                    key={faction}
                    data-faction={meta.key}
                    className={`account-goddess-chip ${isFav ? 'is-favorite' : ''}`}
                  >
                    <span className="account-goddess-name font-display">{faction}</span>
                    <span className="account-goddess-record font-mono tnum">
                      {stat.wins}W-{stat.losses}L
                    </span>
                    <span className="account-goddess-matches font-mono tnum text-muted">
                      {stat.matches} {stat.matches === 1 ? 'game' : 'games'}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        <div className={`modal-footer ${authUser ? 'modal-footer--split' : ''}`}>
          {authUser && (
            <button
              type="button"
              className="btn btn-sm btn-touch text-danger"
              data-testid="account-signout-btn"
              disabled={authLoading}
              onClick={() => void signOutUser()}
            >
              Sign Out
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary btn-touch"
            onClick={() => setAccountModalOpen(false)}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
