/**
 * Nasdaqia Tactics Online v1 — Interactive First-Match Tutorial Coach Overlay
 */

import React from 'react';
import { useGameStore } from '../state/gameStore';
import { TUTORIAL_STEPS } from '../state/tutorialSteps';

export const TutorialCoach: React.FC = () => {
  const { tutorialStep, advanceTutorial, prevTutorial, skipTutorial, screen } = useGameStore();
  if (screen !== 'match' || tutorialStep === null) return null;

  const step = TUTORIAL_STEPS[tutorialStep];
  if (!step) return null;

  return (
    <div className="coach-backdrop" aria-live="polite">
      <div className="coach-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span className="pill pill-indigo tnum">
            STEP {step.stepNumber} / {TUTORIAL_STEPS.length}
          </span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={skipTutorial}>
            Skip Tutorial ×
          </button>
        </div>
        <h3 className="font-display" style={{ margin: 0, fontSize: '1.05rem', color: 'var(--text-primary)' }}>
          {step.title}
        </h3>
        <p style={{ margin: 0, fontSize: 'var(--type-ui)', color: 'var(--text-secondary)', lineHeight: 1.4 }}>
          {step.body}
        </p>
        <div className="font-mono text-hype" style={{ fontSize: 'var(--type-micro)' }}>
          {step.hint}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 4 }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={tutorialStep === 0}
            onClick={prevTutorial}
          >
            ◀ Back
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={advanceTutorial}>
            {tutorialStep + 1 < TUTORIAL_STEPS.length ? 'Next ▶' : 'Finish ✓'}
          </button>
        </div>
      </div>
    </div>
  );
};
