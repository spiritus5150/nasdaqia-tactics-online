/**
 * Nasdaqia Tactics Online v1 — Online PvP Lobby Modal (PeerJS Bridge Shell)
 * Clean 4-letter room code host/join + shareable `?room=WXYZ` copy button + connection status + rematch.
 * Wired strictly to `src/state/transportBridge.ts` so Milestone 4 `netplay-p2p` drops straight in.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  createTransport,
  hasRegisteredTransport,
} from '../state/transportBridge';
import type { NetTransport, TransportStatus } from '../state/transportBridge';
import { useGameStore } from '../state/gameStore';

export const OnlineLobbyModal: React.FC = () => {
  const {
    onlineModalOpen,
    setOnlineModalOpen,
    onlineRoomCode,
    setOnlineRoomCode,
    pushToast,
    startMatch,
  } = useGameStore();

  const transportRef = useRef<NetTransport | null>(null);
  const [joinInput, setJoinInput] = useState(onlineRoomCode ?? '');
  const [status, setStatus] = useState<TransportStatus>('idle');
  const [statusDetail, setStatusDetail] = useState(
    hasRegisteredTransport()
      ? 'Ready to host or join a P2P match.'
      : 'PeerJS module connecting in v1 online lobby.'
  );

  useEffect(() => {
    if (!onlineModalOpen) return;
    setJoinInput(onlineRoomCode ?? '');
    const t = createTransport();
    transportRef.current = t;
    const unsubStatus = t.onStatus((st, detail) => {
      setStatus(st);
      if (detail) setStatusDetail(detail);
    });
    return () => {
      unsubStatus();
      t.disconnect();
      transportRef.current = null;
    };
  }, [onlineModalOpen, onlineRoomCode]);

  if (!onlineModalOpen) return null;

  const shareUrl = onlineRoomCode && typeof window !== 'undefined'
    ? `${window.location.origin}${window.location.pathname}?room=${onlineRoomCode}`
    : '';

  const handleCreateRoom = async () => {
    if (!transportRef.current) return;
    const code = await transportRef.current.createRoom();
    setOnlineRoomCode(code);
    setJoinInput(code);
  };

  const handleJoinRoom = async () => {
    const clean = joinInput.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    if (clean.length !== 4) {
      pushToast('Enter a 4-letter room code (e.g. WXYZ)', 'warn');
      return;
    }
    setOnlineRoomCode(clean);
    await transportRef.current?.joinRoom(clean);
  };

  const handleCopyLink = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      pushToast(`Copied invite link for room ${onlineRoomCode}`, 'bull');
    } catch {
      pushToast(`Room code: ${onlineRoomCode}`, 'info');
    }
  };

  const badgeCls =
    status === 'connected'
      ? 'pill-bull'
      : status === 'error'
        ? 'pill-danger'
        : status === 'stub' || status === 'connecting' || status === 'waiting_peer'
          ? 'pill-warn'
          : 'pill-flat';

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="online-lobby-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOnlineModalOpen(false);
      }}
    >
      <div className="modal-card" style={{ maxWidth: 540 }}>
        <div className="modal-header">
          <div>
            <h2 id="online-lobby-title" className="font-display" style={{ margin: 0, fontSize: '1.18rem' }}>
              ONLINE PVP ROOM
            </h2>
            <div className="font-mono text-muted" style={{ fontSize: 'var(--type-micro)' }}>
              PeerJS Direct WebRTC · Medium $48 Ranked · Commit-Reveal Blind Pick
            </div>
          </div>
          <button
            type="button"
            className="drawer-close-btn"
            style={{ minWidth: 36, minHeight: 36 }}
            onClick={() => setOnlineModalOpen(false)}
            aria-label="Close online lobby"
          >
            ×
          </button>
        </div>

        <div className="modal-body">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '8px 10px',
              borderRadius: 'var(--radius-sm)',
              background: 'var(--surface-inset)',
              border: '1px solid var(--border-hairline)',
            }}
          >
            <span className="font-mono text-secondary" style={{ fontSize: 'var(--type-micro)' }}>
              {statusDetail}
            </span>
            <span className={`pill ${badgeCls}`}>{status.toUpperCase()}</span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="rail-section-title">Host Private Match</div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button type="button" className="btn btn-primary" onClick={() => void handleCreateRoom()}>
                Generate Room Code
              </button>
              {onlineRoomCode && (
                <div
                  className="font-mono tnum"
                  style={{
                    fontSize: '1.25rem',
                    fontWeight: 700,
                    letterSpacing: '0.24em',
                    padding: '4px 12px',
                    borderRadius: 'var(--radius-xs)',
                    background: 'var(--surface-inset)',
                    border: '1px solid var(--hype-core)',
                    color: 'var(--hype-peak)',
                  }}
                >
                  {onlineRoomCode}
                </div>
              )}
              {shareUrl && (
                <button type="button" className="btn btn-sm" onClick={() => void handleCopyLink()}>
                  Copy ?room=
                </button>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="rail-section-title">Join Existing Room</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                maxLength={4}
                value={joinInput}
                onChange={(e) => setJoinInput(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
                placeholder="WXYZ"
                className="input-field font-mono"
                style={{ letterSpacing: '0.2em', textTransform: 'uppercase', maxWidth: 140 }}
                aria-label="4-letter room code"
              />
              <button type="button" className="btn btn-primary" onClick={() => void handleJoinRoom()}>
                Join Room
              </button>
            </div>
          </div>

          <div
            style={{
              padding: 10,
              borderRadius: 'var(--radius-sm)',
              background: 'rgba(129, 140, 248, 0.08)',
              border: '1px solid rgba(129, 140, 248, 0.35)',
              fontSize: 'var(--type-micro)',
              color: 'var(--text-secondary)',
            }}
          >
            Want to test the Blind Pick + Draft flow right now while waiting for an opponent?
            Launch a local hotseat or skirmish preview directly from this lobby.
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={() => setOnlineModalOpen(false)}>
            Close
          </button>
          <button
            type="button"
            className="btn btn-hype"
            onClick={() => void startMatch({ mode: 'hotseat', tier: 'medium_ranked', mapId: 'medium_ipo_trading_floor' })}
          >
            Local Practice Match
          </button>
        </div>
      </div>
    </div>
  );
};
