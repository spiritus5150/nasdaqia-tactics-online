/**
 * Nasdaqia Tactics Online v1 — Interactive First-Match Tutorial Coach Overlay
 */

import React from 'react';
import { useGameStore } from '../state/gameStore';
import { TUTORIAL_STEPS } from '../state/tutorialSteps';

export const TutorialCoach: React.FC = () => {
  const {
    tutorialStep,
    advanceTutorial,
    prevTutorial,
    skipTutorial,
    screen,
    helpOpen,
    activeDrawer,
    privacyCurtainOpen,
    accountModalOpen,
    rankingsModalOpen,
    setupModalOpen,
    onlineModalOpen,
    rankedPlaylistModalTrack,
  } = useGameStore();
  if (
    screen !== 'match' ||
    tutorialStep === null ||
    helpOpen ||
    activeDrawer !== null ||
    privacyCurtainOpen ||
    accountModalOpen ||
    rankingsModalOpen ||
    setupModalOpen ||
    onlineModalOpen ||
    rankedPlaylistModalTrack !== null
  ) {
    return null;
  }

  const step = TUTORIAL_STEPS[tutorialStep];
  if (!step) return null;

  const isLast = tutorialStep + 1 >= TUTORIAL_STEPS.length;

  return (
    <div className="coach-backdrop" aria-live="polite">
      <div className="coach-card" role="region" aria-label={`Tutorial step ${step.stepNumber} of ${TUTORIAL_STEPS.length}`}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <span className="coach-badge tnum">
            <span className="pulse-dot" aria-hidden="true" />
            <span>COACH · {step.stepNumber} / {TUTORIAL_STEPS.length}</span>
          </span>
          <button
            type="button"
            className="btn btn-sm btn-ghost btn-touch"
            onClick={skipTutorial}
            aria-label="Skip tutorial"
          >
            Skip ×
          </button>
        </div>

        <div className="coach-progress" aria-hidden="true">
          {TUTORIAL_STEPS.map((st, idx) => (
            <span
              key={st.stepNumber}
              className={`coach-dot ${idx < tutorialStep ? 'is-done' : idx === tutorialStep ? 'is-current' : ''}`}
            />
          ))}
        </div>

        <h3 className="font-display" style={{ margin: 0, fontSize: '1.05rem', color: 'var(--text-primary)' }}>
          {step.title}
        </h3>
        <p style={{ margin: 0, fontSize: 'var(--type-ui)', color: 'var(--text-secondary)', lineHeight: 1.45 }}>
          {step.body}
        </p>
        <div
          className="font-mono text-hype"
          style={{
            fontSize: 'var(--type-micro)',
            padding: '5px 8px',
            borderRadius: 'var(--radius-xs)',
            background: 'var(--surface-inset)',
            border: '1px solid var(--border-hairline)',
          }}
        >
          {step.hint}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 2 }}>
          <button
            type="button"
            className="btn btn-sm btn-touch"
            disabled={tutorialStep === 0}
            title={tutorialStep === 0 ? 'Already on the first step' : 'Previous tutorial step'}
            onClick={prevTutorial}
            aria-label="Previous step"
          >
            Prev
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary btn-touch"
            onClick={advanceTutorial}
            aria-label={isLast ? 'Finish tutorial' : 'Next step'}
          >
            {isLast ? 'Finish' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
};
