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
import { getActiveLimitedTimeBoardGroups, pickRandomLimitedTimeBoard } from '../core';
import { useGameStore } from '../state/gameStore';
import { IconSnowflake } from './uiIcons';

export const LimitedTimeBoardBanner: React.FC = () => {
  const { startRankedSkirmish, openRankedPlaylist } = useGameStore();
  const activeGroups = useMemo(() => getActiveLimitedTimeBoardGroups(), []);
  const [selectedGroupId, setSelectedGroupId] = useState<string>(() => activeGroups[0]?.id ?? '');

  if (activeGroups.length === 0) return null;

  const group = activeGroups.find((g) => g.id === selectedGroupId) ?? activeGroups[0];
  const board = group.primaryBoard;
  const isRotation = group.boards.length > 1;
  const themeClass =
    group.bannerTheme === 'new_years'
      ? 'new-years-banner'
      : group.bannerTheme === 'holiday'
        ? 'holiday-banner'
        : 'holiday-banner limited-board-banner--event';

  return (
    <section
      className={`limited-board-banner limited-board-banner--${group.bannerTheme} ${themeClass}`}
      data-testid={group.bannerTestId ?? 'limited-time-board-announcement'}
      data-board-id={board.id}
      data-group-id={group.id}
      data-map-id={board.mapId}
      data-map-ids={group.boards.map((b) => b.mapId).join(',')}
      aria-label={`${group.title} Limited-Time Board Announcement`}
    >
      <div className="holiday-banner-copy">
        {activeGroups.length > 1 && (
          <div
            className="limited-board-switcher"
            role="tablist"
            aria-label="Active Limited-Time Boards"
            data-testid="limited-board-switcher"
          >
            {activeGroups.map((entry) => {
              const isSelected = entry.id === group.id;
              return (
                <button
                  key={entry.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  data-testid={`limited-board-tab-${entry.primaryBoard.id}`}
                  className={`limited-board-switch-pill ${isSelected ? 'is-active' : ''}`}
                  onClick={() => setSelectedGroupId(entry.id)}
                >
                  {entry.title}
                </button>
              );
            })}
          </div>
        )}
        <div className="holiday-banner-pills">
          {group.icon === 'snowflake' && (
            <span className="holiday-banner-icon" aria-hidden="true">
              <IconSnowflake size={15} />
            </span>
          )}
          <span className="pill pill-hype">{group.eyebrowBadge}</span>
          {group.bonusBadge && <span className="pill pill-bull">{group.bonusBadge}</span>}
          <span className="pill pill-flat">{group.sizeBadge}</span>
        </div>
        <div className="holiday-banner-title">{group.title}</div>
        <div className="holiday-banner-desc">{group.description}</div>
      </div>

      <div className="holiday-banner-actions limited-board-banner-actions">
        <button
          type="button"
          className="btn btn-cta btn-ranked-paper btn-touch"
          data-testid="btn-limited-board-ranked-skirmish"
          onClick={() => {
            const picked = pickRandomLimitedTimeBoard(group.boards);
            if (!picked) return;
            void startRankedSkirmish(picked.tier, picked.mapId);
          }}
        >
          RANKED SKIRMISH
        </button>
        <button
          type="button"
          className="btn btn-hype btn-ranked-online btn-touch"
          data-testid="btn-limited-board-ranked-online"
          onClick={() =>
            openRankedPlaylist(
              'trading',
              isRotation
                ? {
                    featuredMapId: board.mapId,
                    featuredMapIds: group.boards.map((b) => b.mapId),
                  }
                : { featuredMapId: board.mapId }
            )
          }
        >
          RANKED ONLINE
        </button>
      </div>
    </section>
  );
};
