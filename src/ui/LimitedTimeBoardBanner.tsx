/**
 * Nasdaqia Tactics Online — Plug-and-Play Limited-Time Board Banner
 *
 * Reads active boards from `LIMITED_TIME_BOARDS` in `src/core/seasonal.ts`.
 * Every limited-time board banner presents two matching Ranked CTAs side by side:
 * - Ranked Skirmish (`btn-cta btn-ranked-paper`) launching directly on that board
 * - Ranked Online (`btn-hype btn-ranked-online`) opening matchmaking locked to that board
 *
 * When multiple limited-time boards overlap (e.g. Dec 31), a compact pill switcher
 * lets players switch the featured board without cluttering the main menu.
 */

import React, { useMemo, useState } from 'react';
import { getActiveLimitedTimeBoards } from '../core';
import { useGameStore } from '../state/gameStore';
import { IconSnowflake } from './uiIcons';

export const LimitedTimeBoardBanner: React.FC = () => {
  const { startRankedSkirmish, openRankedPlaylist } = useGameStore();
  const activeBoards = useMemo(() => getActiveLimitedTimeBoards(), []);
  const [selectedBoardId, setSelectedBoardId] = useState<string>(() => activeBoards[0]?.id ?? '');

  if (activeBoards.length === 0) return null;

  const board = activeBoards.find((b) => b.id === selectedBoardId) ?? activeBoards[0];
  const themeClass =
    board.bannerTheme === 'new_years'
      ? 'new-years-banner'
      : board.bannerTheme === 'holiday'
        ? 'holiday-banner'
        : 'holiday-banner limited-board-banner--event';

  return (
    <section
      className={`limited-board-banner limited-board-banner--${board.bannerTheme} ${themeClass}`}
      data-testid={board.bannerTestId ?? 'limited-time-board-announcement'}
      data-board-id={board.id}
      data-map-id={board.mapId}
      aria-label={`${board.title} Limited-Time Board Announcement`}
    >
      <div className="holiday-banner-copy">
        {activeBoards.length > 1 && (
          <div
            className="limited-board-switcher"
            role="tablist"
            aria-label="Active Limited-Time Boards"
            data-testid="limited-board-switcher"
          >
            {activeBoards.map((entry) => {
              const isSelected = entry.id === board.id;
              return (
                <button
                  key={entry.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  data-testid={`limited-board-tab-${entry.id}`}
                  className={`limited-board-switch-pill ${isSelected ? 'is-active' : ''}`}
                  onClick={() => setSelectedBoardId(entry.id)}
                >
                  {entry.title}
                </button>
              );
            })}
          </div>
        )}
        <div className="holiday-banner-pills">
          {board.icon === 'snowflake' && (
            <span className="holiday-banner-icon" aria-hidden="true">
              <IconSnowflake size={15} />
            </span>
          )}
          <span className="pill pill-hype">{board.eyebrowBadge}</span>
          {board.bonusBadge && <span className="pill pill-bull">{board.bonusBadge}</span>}
          <span className="pill pill-flat">{board.sizeBadge}</span>
        </div>
        <div className="holiday-banner-title">{board.title}</div>
        <div className="holiday-banner-desc">{board.description}</div>
      </div>

      <div className="holiday-banner-actions limited-board-banner-actions">
        <button
          type="button"
          className="btn btn-cta btn-ranked-paper btn-touch"
          data-testid="btn-limited-board-ranked-skirmish"
          onClick={() => void startRankedSkirmish(board.tier, board.mapId)}
        >
          RANKED SKIRMISH
        </button>
        <button
          type="button"
          className="btn btn-hype btn-ranked-online btn-touch"
          data-testid="btn-limited-board-ranked-online"
          onClick={() => openRankedPlaylist('trading', { featuredMapId: board.mapId })}
        >
          RANKED ONLINE
        </button>
      </div>
    </section>
  );
};
