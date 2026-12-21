import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ACTION_PACKET_BYTES,
  applyAction,
  buildNeutralMarketState,
  computeStateHash,
  createInitialState,
  decodeActionPacket,
  encodeActionPacket,
  getLegalMoves,
  hexToPacket,
  loadAllMaps,
  loadCanonicalData,
  packetToHex,
} from '../../src/core';
import type { Action, CanonicalGameData, GameState, MapDef } from '../../src/core';
import {
  DEFAULT_ICE_SERVERS,
  NETPLAY_PROTOCOL_VERSION,
  NETPLAY_TIMINGS,
  PEER_ID_PREFIX,
  PeerJSTransport,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  WIRE_VERSION,
  advanceToRematch,
  buildActionPacketPayload,
  buildPeerId,
  buildRoomShareUrl,
  createCommitHash,
  createCommitRecord,
  createLocalHotseatPair,
  createRematchState,
  createWireEnvelope,
  declineRematch,
  generateCommitNonce,
  generateRoomCode,
  getPlayerForRole,
  isValidRoomCode,
  offerRematch,
  parseRoomCodeFromPeerId,
  parseRoomCodeFromUrl,
  parseWireEnvelope,
  registerNasdaqiaNetplay,
  safeJsonParse,
  serializeWireEnvelope,
  sha256Hex,
  sha256PureJs,
  verifyCommitHash,
} from '../../src/net';
import type {
  DataConnectionLike,
  PeerConfigOptions,
  PeerLike,
  TransportStatus,
  WireEnvelope,
  WirePayloadMap,
} from '../../src/net';
import { createTransport, hasRegisteredTransport } from '../../src/state/transportBridge';

let data: CanonicalGameData;
let mapsById: Record<string, MapDef>;

beforeAll(async () => {
  data = await loadCanonicalData();
  mapsById = await loadAllMaps();
});

function buildLegalSmallDraft(faction: 'Appla' | 'Micro'): string[] {
  const capCents = Math.round(data.config.match_tiers.medium_ranked.funding_cap_usd * 100);
  const pool = data.units.units.filter(
    (u) => u.faction === faction && u.class !== 'Death Fodder'
  );
  const picked: string[] = [];
  let total = 0;
  for (const unit of pool) {
    const cost = Math.round(unit.cost * 100);
    if (total + cost <= capCents && picked.length < 4) {
      picked.push(unit.id);
      total += cost;
    }
  }
  return picked;
}

class MockDataConnection implements DataConnectionLike {
  open = false;
  peer: string;
  private handlers = new Map<string, Array<(...args: unknown[]) => void>>();
  public sent: unknown[] = [];
  public remote: MockDataConnection | null = null;
  public closed = false;

  constructor(peer: string) {
    this.peer = peer;
  }

  on(event: string, cb: (...args: unknown[]) => void): void {
    const list = this.handlers.get(event) ?? [];
    list.push(cb);
    this.handlers.set(event, list);
  }

  emit(event: string, ...args: unknown[]): void {
    for (const cb of this.handlers.get(event) ?? []) {
      cb(...args);
    }
  }

  send(payload: unknown): void {
    this.sent.push(payload);
    if (this.remote && this.remote.open && !this.remote.closed) {
      this.remote.emit('data', payload);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    this.emit('close');
    if (this.remote && !this.remote.closed) {
      this.remote.open = false;
      this.remote.closed = true;
      this.remote.emit('close');
    }
  }
}

class MockPeer implements PeerLike {
  id: string;
  open = false;
  destroyed = false;
  disconnected = false;
  public options: PeerConfigOptions;
  private handlers = new Map<string, Array<(...args: unknown[]) => void>>();
  private readonly registry: Map<string, MockPeer>;

  constructor(
    id: string | undefined,
    options: PeerConfigOptions,
    registry: Map<string, MockPeer>
  ) {
    this.id = id ?? `ephemeral-${Math.random().toString(36).slice(2, 10)}`;
    this.options = options;
    this.registry = registry;
    this.registry.set(this.id, this);
    queueMicrotask(() => {
      if (!this.destroyed) {
        this.open = true;
        this.emit('open', this.id);
      }
    });
  }

  on(event: string, cb: (...args: unknown[]) => void): void {
    const list = this.handlers.get(event) ?? [];
    list.push(cb);
    this.handlers.set(event, list);
  }

  emit(event: string, ...args: unknown[]): void {
    for (const cb of this.handlers.get(event) ?? []) {
      cb(...args);
    }
  }

  connect(peerId: string): DataConnectionLike {
    const outbound = new MockDataConnection(peerId);
    const target = this.registry.get(peerId);
    if (!target || target.destroyed) {
      queueMicrotask(() => {
        outbound.emit('error', { type: 'peer-unavailable' });
      });
      return outbound;
    }
    const inbound = new MockDataConnection(this.id);
    outbound.remote = inbound;
    inbound.remote = outbound;
    queueMicrotask(() => {
      target.emit('connection', inbound);
      outbound.open = true;
      inbound.open = true;
      outbound.emit('open');
      inbound.emit('open');
    });
    return outbound;
  }

  reconnect(): void {
    this.disconnected = false;
    queueMicrotask(() => this.emit('open', this.id));
  }

  destroy(): void {
    this.destroyed = true;
    this.registry.delete(this.id);
  }
}

describe('RoomLobby — Room Codes, Share Links & Rematch State', () => {
  it('excludes 0, O, 1, I, L and always generates 4-char valid codes', () => {
    for (const forbidden of ['0', 'O', '1', 'I', 'L']) {
      expect(ROOM_CODE_ALPHABET).not.toContain(forbidden);
    }
    expect(ROOM_CODE_LENGTH).toBe(4);

    for (let i = 0; i < 2000; i++) {
      const code = generateRoomCode();
      expect(code).toHaveLength(4);
      expect(isValidRoomCode(code)).toBe(true);
      expect(code).not.toMatch(/[0O1IL]/);
    }

    expect(isValidRoomCode('W0YZ')).toBe(false);
    expect(isValidRoomCode('WOYZ')).toBe(false);
    expect(isValidRoomCode('W1YZ')).toBe(false);
    expect(isValidRoomCode('WIYZ')).toBe(false);
    expect(isValidRoomCode('WLYZ')).toBe(false);
    expect(isValidRoomCode('WX23')).toBe(true);
  });

  it('builds and parses deterministic PeerJS IDs and GitHub Pages ?room= deep links', () => {
    const code = 'WXY7';
    const peerId = buildPeerId(code);
    expect(peerId).toBe(`${PEER_ID_PREFIX}WXY7`);
    expect(parseRoomCodeFromPeerId(peerId)).toBe('WXY7');
    expect(parseRoomCodeFromPeerId('other-prefix-WXY7')).toBeNull();
    expect(parseRoomCodeFromPeerId(`${PEER_ID_PREFIX}W0Y7`)).toBeNull();

    const shareUrl = buildRoomShareUrl(
      'wxy7',
      'https://spiritus5150.github.io/nasdaqia-tactics-online/#lobby'
    );
    expect(shareUrl).toBe(
      'https://spiritus5150.github.io/nasdaqia-tactics-online/?room=WXY7'
    );
    expect(parseRoomCodeFromUrl(shareUrl)).toBe('WXY7');
    expect(parseRoomCodeFromUrl('?room=ab23')).toBe('AB23');
    expect(parseRoomCodeFromUrl('/nasdaqia-tactics-online/?room=K9MP#top')).toBe('K9MP');
    expect(parseRoomCodeFromUrl('?room=I0OL')).toBeNull();
    expect(parseRoomCodeFromUrl('?room=TOO_LONG')).toBeNull();
  });

  it('alternates host/guest player seats across rematches deterministically', () => {
    let rematch = createRematchState(42);
    expect(getPlayerForRole(rematch, 'host')).toBe('p1');
    expect(getPlayerForRole(rematch, 'guest')).toBe('p2');

    rematch = offerRematch(rematch, 'host');
    expect(rematch.status).toBe('pending_guest');
    rematch = offerRematch(rematch, 'guest');
    expect(rematch.status).toBe('accepted');
    expect(rematch.nextMatchSeed).not.toBeNull();

    const secondMatchSeed = rematch.nextMatchSeed!;
    rematch = advanceToRematch(rematch);
    expect(rematch.matchNumber).toBe(2);
    expect(rematch.lastMatchSeed).toBe(secondMatchSeed);
    expect(getPlayerForRole(rematch, 'host')).toBe('p2');
    expect(getPlayerForRole(rematch, 'guest')).toBe('p1');

    // Declining resets pending offers cleanly
    rematch = offerRematch(rematch, 'guest');
    expect(rematch.status).toBe('pending_host');
    rematch = declineRematch(rematch);
    expect(rematch.status).toBe('declined');
    expect(rematch.hostOffered).toBe(false);
    expect(rematch.guestOffered).toBe(false);

    // Accepting again flips back to host=p1
    rematch = offerRematch(offerRematch(rematch, 'host'), 'guest');
    rematch = advanceToRematch(rematch);
    expect(rematch.matchNumber).toBe(3);
    expect(getPlayerForRole(rematch, 'host')).toBe('p1');
    expect(getPlayerForRole(rematch, 'guest')).toBe('p2');
  });
});

describe('RoomLobby — SHA-256 Commit-Reveal Blind Pick Protocol', () => {
  it('matches NIST FIPS 180-4 SHA-256 vectors and WebCrypto subtle digest', async () => {
    const enc = new TextEncoder();
    expect(sha256PureJs(enc.encode(''))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    );
    expect(sha256PureJs(enc.encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
    const multiBlock =
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'.repeat(2);
    expect(sha256PureJs(enc.encode(multiBlock))).toBe(await sha256Hex(multiBlock));
  });

  it('verifies valid Goddess and Draft commits and rejects tampered reveals', async () => {
    const goddessNonce = generateCommitNonce(16);
    const goddessCommit = await createCommitHash({ goddessId: 'APP-GOD-01' }, goddessNonce);
    expect(goddessCommit).toMatch(/^[0-9a-f]{64}$/);
    expect(
      await verifyCommitHash(goddessCommit, { goddessId: 'APP-GOD-01' }, goddessNonce)
    ).toBe(true);
    // Tampered goddessId rejected
    expect(
      await verifyCommitHash(goddessCommit, { goddessId: 'MIC-GOD-01' }, goddessNonce)
    ).toBe(false);
    // Tampered nonce rejected
    expect(
      await verifyCommitHash(
        goddessCommit,
        { goddessId: 'APP-GOD-01' },
        generateCommitNonce(16)
      )
    ).toBe(false);

    const draftRecord = await createCommitRecord({
      player: 'p1',
      unitIds: ['APP-SOL-1', 'APP-TNK-1'],
    });
    expect(await verifyCommitHash(draftRecord.hash, draftRecord.payload, draftRecord.nonce)).toBe(
      true
    );
    // Swapped draft unit rejected
    expect(
      await verifyCommitHash(
        draftRecord.hash,
        { player: 'p1', unitIds: ['APP-SOL-1', 'APP-TNK-2'] },
        draftRecord.nonce
      )
    ).toBe(false);
    // Reordered draft rejected
    expect(
      await verifyCommitHash(
        draftRecord.hash,
        { player: 'p1', unitIds: ['APP-TNK-1', 'APP-SOL-1'] },
        draftRecord.nonce
      )
    ).toBe(false);
    // Invalid hash length rejected
    expect(await verifyCommitHash('deadbeef', draftRecord.payload, draftRecord.nonce)).toBe(false);
  });
});

describe('TransportAdapter — Wire Envelope Validation & Prototype Safety', () => {
  it('accepts valid ACTION_PACKET envelopes and rejects malformed, oversized, unknown, or poisoned payloads', () => {
    const action: Action = { type: 'END_TURN', player: 'p1' };
    const payload = buildActionPacketPayload(action, {
      player: 'p1',
      seed: 123456,
      expectedStateHash: '0123456789abcdef',
    });
    const env = createWireEnvelope(
      { roomCode: 'WXYZ', sender: 'host', seq: 1 },
      'ACTION_PACKET',
      payload
    );
    const json = serializeWireEnvelope(env);
    const okResult = parseWireEnvelope(json);
    expect(okResult.ok).toBe(true);
    if (okResult.ok) {
      expect(okResult.value.v).toBe(WIRE_VERSION);
      expect(okResult.value.type).toBe('ACTION_PACKET');
    }

    // Wrong wire version
    expect(parseWireEnvelope({ ...env, v: 2 }).ok).toBe(false);
    // Unknown message type
    expect(parseWireEnvelope({ ...env, type: 'HACK_THE_BOARD' }).ok).toBe(false);
    // Invalid room code containing ambiguous '0'
    expect(parseWireEnvelope({ ...env, roomCode: 'W0YZ' }).ok).toBe(false);
    // Malformed packetHex length (must be 24 hex chars = 12 bytes)
    expect(
      parseWireEnvelope({
        ...env,
        payload: { ...payload, packetHex: 'abcd' },
      }).ok
    ).toBe(false);
    // Packet header mismatch against action.type
    const wrongHex = packetToHex(encodeActionPacket({ type: 'FORFEIT', player: 'p1' }));
    expect(
      parseWireEnvelope({
        ...env,
        payload: { ...payload, packetHex: wrongHex },
      }).ok
    ).toBe(false);
    // Invalid commit hash
    expect(
      parseWireEnvelope(
        createWireEnvelope(
          { roomCode: 'WXYZ', sender: 'host', seq: 2 },
          'PICK_COMMIT',
          { player: 'p1', hash: 'not-a-sha256' }
        )
      ).ok
    ).toBe(false);
    // Oversized JSON payload
    const oversized = `"${'x'.repeat(NETPLAY_TIMINGS.MAX_ENVELOPE_BYTES + 16)}"`;
    expect(safeJsonParse(oversized).ok).toBe(false);
    // Prototype pollution attempts
    expect(
      safeJsonParse(
        '{"v":1,"type":"PING","roomCode":"WXYZ","sender":"host","seq":1,"ts":1,"__proto__":{"polluted":true}}'
      ).ok
    ).toBe(false);
    expect(
      safeJsonParse(
        '{"v":1,"type":"PING","roomCode":"WXYZ","sender":"host","seq":1,"ts":1,"payload":{"constructor":{"prototype":{}}}}'
      ).ok
    ).toBe(false);
    // Excessive nesting depth
    const deep = '{"a":'.repeat(40) + '1' + '}'.repeat(40);
    expect(safeJsonParse(deep).ok).toBe(false);
    // Malformed JSON syntax
    expect(safeJsonParse('{oops').ok).toBe(false);
  });
});

describe('LocalHotseatTransport — Full Match Sync (Draft -> Deploy -> Turns -> Resync -> Rematch)', () => {
  it('syncs 12B action packets, state hashes, FoW-safe resync snapshots, turn handoffs, and rematch alternation', async () => {
    const handoffs: string[] = [];
    const { host, guest, roomCode } = await createLocalHotseatPair({
      roomCode: 'MKT7',
      deliveryMode: 'sync',
      onTurnHandoff: (nextPlayer) => handoffs.push(nextPlayer),
    });

    expect(roomCode).toBe('MKT7');
    expect(host.getRemotePeerInfo()?.player).toBe('p2');
    expect(guest.getRemotePeerInfo()?.player).toBe('p1');

    const mapDef = mapsById['medium_ipo_trading_floor'];
    const market = buildNeutralMarketState(new Date('2026-12-18T12:00:00Z'));
    const rules = {
      tier: 'medium_ranked' as const,
      mapId: mapDef.map_id,
      enableV11Terrain: true,
      enableVixHazards: false,
      fogOfWarActive: true,
      neutralMarketMode: true,
      isRanked: true,
      allowUndoMove: true,
    };
    const matchSeed = 20261218;

    let hostState: GameState = createInitialState({
      data,
      mapDef,
      matchSeed,
      marketState: market,
      matchId: 'netplay_sync_test',
      rules,
    });
    let guestState: GameState | null = null;
    const hostEnvelopes: WireEnvelope[] = [];
    const guestEnvelopes: WireEnvelope[] = [];
    const guestMismatches: string[] = [];

    host.onEnvelope((env) => hostEnvelopes.push(env));
    guest.onEnvelope((env) => {
      guestEnvelopes.push(env);
      if (env.type === 'MATCH_CONFIG') {
        const cfg = env.payload as WirePayloadMap['MATCH_CONFIG'];
        guestState = createInitialState({
          data,
          mapDef: mapsById[cfg.rules.mapId],
          matchSeed: cfg.matchSeed,
          marketState: market,
          matchId: 'netplay_sync_test',
          rules: cfg.rules,
        });
      }
      if (env.type === 'ACTION_PACKET' && guestState) {
        const p = env.payload as WirePayloadMap['ACTION_PACKET'];
        const pktBytes = hexToPacket(p.packetHex);
        expect(pktBytes.byteLength).toBe(ACTION_PACKET_BYTES);
        const decoded = decodeActionPacket(pktBytes);
        expect(decoded.actionType).toBe(p.action.type);

        const res = applyAction(guestState, p.action, data);
        expect(res.ok).toBe(true);
        guestState = res.state;
        const okHash = guest.verifyActionStateHash(
          p.packetHex,
          guestState.stateHash,
          p.expectedStateHash,
          env.seq
        );
        expect(okHash).toBe(true);
      }
    });

    guest.onStateMismatch((info) => guestMismatches.push(info.actualStateHash));

    // Step 1: MATCH_CONFIG negotiation
    host.sendEnvelope('MATCH_CONFIG', {
      rules,
      matchSeed,
      hostPlayer: 'p1',
      version: NETPLAY_PROTOCOL_VERSION,
    });
    expect(guestState).not.toBeNull();
    expect(guestState!.stateHash).toBe(hostState.stateHash);

    const dispatchSynced = (
      sender: typeof host,
      action: Action,
      actingPlayer: 'p1' | 'p2'
    ) => {
      const res = applyAction(hostState, action, data);
      if (!res.ok) {
        throw new Error(`Action ${action.type} failed: ${res.message}`);
      }
      hostState = res.state;
      const packetHex = packetToHex(
        encodeActionPacket(action, {
          player: actingPlayer,
          seed: hostState.rngState,
        })
      );
      expect(packetHex).toHaveLength(ACTION_PACKET_BYTES * 2);
      sender.sendEnvelope('ACTION_PACKET', {
        packetHex,
        action,
        expectedStateHash: hostState.stateHash,
      });
      expect(guestState!.stateHash).toBe(hostState.stateHash);
    };

    // Step 2: Blind Goddess Commit-Reveal
    const p1Goddess = data.goddessesByFaction['Appla'].id;
    const p2Goddess = data.goddessesByFaction['Micro'].id;
    const p1PickCommit = await createCommitRecord({ goddessId: p1Goddess });
    const p2PickCommit = await createCommitRecord({ goddessId: p2Goddess });

    host.sendEnvelope('PICK_COMMIT', { player: 'p1', hash: p1PickCommit.hash });
    guest.sendEnvelope('PICK_COMMIT', { player: 'p2', hash: p2PickCommit.hash });
    host.sendEnvelope('PICK_REVEAL', {
      player: 'p1',
      goddessId: p1Goddess,
      nonce: p1PickCommit.nonce,
    });
    guest.sendEnvelope('PICK_REVEAL', {
      player: 'p2',
      goddessId: p2Goddess,
      nonce: p2PickCommit.nonce,
    });

    const p2RevealEnv = hostEnvelopes.find((e) => e.type === 'PICK_REVEAL')!;
    const p2Reveal = p2RevealEnv.payload as WirePayloadMap['PICK_REVEAL'];
    const p2CommitEnv = hostEnvelopes.find((e) => e.type === 'PICK_COMMIT')!;
    const p2Commit = p2CommitEnv.payload as WirePayloadMap['PICK_COMMIT'];
    expect(
      await verifyCommitHash(p2Commit.hash, { goddessId: p2Reveal.goddessId }, p2Reveal.nonce)
    ).toBe(true);

    dispatchSynced(host, { type: 'PICK_GODDESS', player: 'p1', goddessId: p1Goddess }, 'p1');
    dispatchSynced(host, { type: 'PICK_GODDESS', player: 'p2', goddessId: p2Goddess }, 'p2');
    expect(hostState.phase).toBe('ARMY_DRAFT');

    // Step 3: Blind Army Draft Commit-Reveal
    const p1DraftIds = buildLegalSmallDraft('Appla');
    const p2DraftIds = buildLegalSmallDraft('Micro');
    const p1DraftCommit = await createCommitRecord({ player: 'p1', unitIds: p1DraftIds });
    const p2DraftCommit = await createCommitRecord({ player: 'p2', unitIds: p2DraftIds });

    host.sendEnvelope('DRAFT_COMMIT', { player: 'p1', hash: p1DraftCommit.hash });
    guest.sendEnvelope('DRAFT_COMMIT', { player: 'p2', hash: p2DraftCommit.hash });
    host.sendEnvelope('DRAFT_REVEAL', {
      player: 'p1',
      unitIds: p1DraftIds,
      nonce: p1DraftCommit.nonce,
    });
    guest.sendEnvelope('DRAFT_REVEAL', {
      player: 'p2',
      unitIds: p2DraftIds,
      nonce: p2DraftCommit.nonce,
    });

    expect(
      await verifyCommitHash(
        p1DraftCommit.hash,
        { player: 'p1', unitIds: p1DraftIds },
        p1DraftCommit.nonce
      )
    ).toBe(true);
    expect(
      await verifyCommitHash(
        p2DraftCommit.hash,
        { player: 'p2', unitIds: p2DraftIds },
        p2DraftCommit.nonce
      )
    ).toBe(true);

    dispatchSynced(host, { type: 'SUBMIT_DRAFT', player: 'p1', unitIds: p1DraftIds }, 'p1');
    dispatchSynced(host, { type: 'SUBMIT_DRAFT', player: 'p2', unitIds: p2DraftIds }, 'p2');
    expect(hostState.phase).toBe('DEPLOY');

    // Step 4: Deploy Confirmation (via DEPLOY_BATCH + synced CONFIRM_DEPLOY)
    const p1GoddessInst = hostState.units['p1_goddess'];
    host.sendEnvelope('DEPLOY_BATCH', {
      player: 'p1',
      placements: [{ unitId: p1GoddessInst.instanceId, x: p1GoddessInst.x, y: p1GoddessInst.y }],
      confirm: true,
    });
    dispatchSynced(host, { type: 'CONFIRM_DEPLOY', player: 'p1' }, 'p1');
    dispatchSynced(host, { type: 'CONFIRM_DEPLOY', player: 'p2' }, 'p2');
    expect(hostState.phase).toBe('PLAYING');
    expect(guestState!.phase).toBe('PLAYING');

    // Step 5: Gameplay Turn 1 (P1 moves a unit, ends turn -> P2 privacy curtain)
    const p1Unit = Object.values(hostState.units).find((u) => u.owner === 'p1' && u.alive)!;
    const moves = getLegalMoves(hostState, p1Unit.instanceId);
    expect(moves.length).toBeGreaterThan(0);
    dispatchSynced(
      host,
      { type: 'MOVE', player: 'p1', unitId: p1Unit.instanceId, toX: moves[0].x, toY: moves[0].y },
      'p1'
    );
    dispatchSynced(host, { type: 'END_TURN', player: 'p1' }, 'p1');
    expect(hostState.activePlayer).toBe('p2');
    expect(handoffs).toContain('p2');

    // P2 ends turn -> P1 privacy curtain (via host-side listener)
    const p2EndAction: Action = { type: 'END_TURN', player: 'p2' };
    const p2EndRes = applyAction(hostState, p2EndAction, data);
    expect(p2EndRes.ok).toBe(true);
    hostState = p2EndRes.state;
    const p2EndHex = packetToHex(
      encodeActionPacket(p2EndAction, { player: 'p2', seed: hostState.rngState })
    );
    guest.sendEnvelope('ACTION_PACKET', {
      packetHex: p2EndHex,
      action: p2EndAction,
      expectedStateHash: hostState.stateHash,
    });
    // Also mirror locally on guest state
    const gMirror = applyAction(guestState!, p2EndAction, data);
    expect(gMirror.ok).toBe(true);
    guestState = gMirror.state;
    expect(computeStateHash(guestState)).toBe(computeStateHash(hostState));
    expect(handoffs).toContain('p1');

    // Step 6: Mismatch hook & FoW-safe STATE_RESYNC_REQUEST / SNAPSHOT
    const badCheck = guest.verifyActionStateHash(
      p2EndHex,
      guestState.stateHash,
      'deadbeefdeadbeef',
      99
    );
    expect(badCheck).toBe(false);
    expect(guestMismatches).toHaveLength(1);

    guest.requestResync('hash_mismatch', guestState.actionSeq, guestState.stateHash);
    const reqEnv = hostEnvelopes.find((e) => e.type === 'STATE_RESYNC_REQUEST');
    expect(reqEnv).toBeDefined();

    // Host responds with FoW-sanitized snapshot for p2 (hides unspotted p1 units!)
    host.sendResyncSnapshot(hostState, 'p2');
    const snapEnv = guestEnvelopes.find((e) => e.type === 'STATE_RESYNC_SNAPSHOT')!;
    const snap = snapEnv.payload as WirePayloadMap['STATE_RESYNC_SNAPSHOT'];
    expect(snap.stateHash).toBe(hostState.stateHash);
    // p1_goddess in back row is concealed from p2 under Forecast of War
    expect(snap.state.units['p1_goddess']).toBeUndefined();
    expect(snap.state.units['p2_goddess']).toBeDefined();

    // Step 7: Rematch offer & seat alternation
    let rematch = createRematchState(matchSeed);
    host.sendEnvelope('REMATCH_OFFER', { player: 'p1' });
    rematch = offerRematch(rematch, 'host');
    guest.sendEnvelope('REMATCH_OFFER', { player: 'p2', accepted: true });
    rematch = offerRematch(rematch, 'guest');
    const nextMatch = advanceToRematch(rematch);
    expect(nextMatch.matchNumber).toBe(2);
    expect(getPlayerForRole(nextMatch, 'host')).toBe('p2');
    expect(getPlayerForRole(nextMatch, 'guest')).toBe('p1');

    host.disconnect();
    guest.disconnect();
  });
});

describe('PeerJSTransport — WebRTC Adapter Contract & Registration', () => {
  it('configures public Google STUN servers, namespaces room IDs, tracks PING/PONG RTT, and registers cleanly', async () => {
    const registry = new Map<string, MockPeer>();
    const createdPeerOptions: PeerConfigOptions[] = [];
    const peerFactory = async (id: string | undefined, opts: PeerConfigOptions) => {
      createdPeerOptions.push(opts);
      return new MockPeer(id, opts, registry);
    };

    const host = new PeerJSTransport({
      peerFactory,
      pingIntervalMs: 60_000,
    });
    const guest = new PeerJSTransport({
      peerFactory,
      pingIntervalMs: 60_000,
    });

    const hostStatuses: TransportStatus[] = [];
    const guestStatuses: TransportStatus[] = [];
    host.onStatus((s) => hostStatuses.push(s));
    guest.onStatus((s) => guestStatuses.push(s));

    const code = await host.createRoom('PK29');
    expect(code).toBe('PK29');
    expect(createdPeerOptions[0].config.iceServers).toEqual(DEFAULT_ICE_SERVERS);
    expect(DEFAULT_ICE_SERVERS).toEqual([
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ]);
    expect(registry.has(`${PEER_ID_PREFIX}PK29`)).toBe(true);

    const receivedAtHost: string[] = [];
    host.onMessage((m) => {
      if (m.type === 'CHAT_PING') receivedAtHost.push(m.emote);
    });

    await guest.joinRoom('pk29');
    await new Promise((r) => setTimeout(r, 20));

    expect(hostStatuses).toContain('connected');
    expect(guestStatuses).toContain('connected');

    guest.send({ type: 'CHAT_PING', player: 'p2', emote: 'GLHF' });
    expect(receivedAtHost).toEqual(['GLHF']);

    // Verify PING/PONG RTT measurement
    host.sendEnvelope('PING', { pingId: 1, sentAt: Date.now() - 5 });
    expect(host.getLatencyMs()).not.toBeNull();
    expect(host.getLatencyMs()!).toBeGreaterThanOrEqual(0);

    host.disconnect();
    guest.disconnect();
    expect(host.getRoomCode()).toBeNull();
    expect(guest.getRoomCode()).toBeNull();

    // Registration hook wires PeerJSTransport into transportBridge
    registerNasdaqiaNetplay({ peerFactory });
    expect(hasRegisteredTransport()).toBe(true);
    const created = createTransport();
    expect(created).toBeInstanceOf(PeerJSTransport);
    created.disconnect();
  });

  it('retries guest reconnect up to 3 attempts with backoff on transient DataChannel drops', async () => {
    vi.useFakeTimers();
    try {
      const registry = new Map<string, MockPeer>();
      const connectCalls: number[] = [];
      const peerFactory = async (id: string | undefined, opts: PeerConfigOptions) => {
        const peer = new MockPeer(id, opts, registry);
        const origConnect = peer.connect.bind(peer);
        peer.connect = (peerId: string) => {
          connectCalls.push(Date.now());
          const conn = new MockDataConnection(peerId);
          queueMicrotask(() => conn.emit('close'));
          void origConnect;
          return conn;
        };
        return peer;
      };

      const guest = new PeerJSTransport({
        peerFactory,
        reconnectMaxAttempts: 3,
        reconnectBaseDelayMs: 500,
        pingIntervalMs: 60_000,
      });

      const statuses: TransportStatus[] = [];
      guest.onStatus((s) => statuses.push(s));

      await guest.joinRoom('QWER');
      await vi.advanceTimersByTimeAsync(10); // open + initial connect + close -> attempt 1 scheduled (500ms)
      await vi.advanceTimersByTimeAsync(500); // attempt 2 scheduled (1000ms)
      await vi.advanceTimersByTimeAsync(1000); // attempt 3 scheduled (2000ms)
      await vi.advanceTimersByTimeAsync(2000); // exhausted -> error

      expect(statuses).toContain('reconnecting');
      expect(statuses[statuses.length - 1]).toBe('error');
      expect(connectCalls).toHaveLength(4); // initial + 3 retries
      guest.disconnect();
    } finally {
      vi.useRealTimers();
    }
  });

  it('SN-08: does not trigger spurious reconnects after receiving clean BYE', async () => {
    const registry = new Map<string, MockPeer>();
    const peerFactory = async (id: string | undefined, opts: PeerConfigOptions) =>
      new MockPeer(id, opts, registry);

    const host = new PeerJSTransport({ peerFactory, pingIntervalMs: 60_000, reconnectBaseDelayMs: 50 });
    const guest = new PeerJSTransport({ peerFactory, pingIntervalMs: 60_000, reconnectBaseDelayMs: 50 });

    const guestStatuses: TransportStatus[] = [];
    guest.onStatus((s) => guestStatuses.push(s));

    await host.createRoom('BYE2');
    await guest.joinRoom('BYE2');
    await new Promise((r) => setTimeout(r, 20));
    expect(guestStatuses).toContain('connected');

    // Host disconnects cleanly -> sends BYE and closes DataChannel
    host.disconnect();
    await new Promise((r) => setTimeout(r, 80));

    expect(guestStatuses[guestStatuses.length - 1]).toBe('disconnected');
    expect(guestStatuses).not.toContain('reconnecting');
    guest.disconnect();
  });

  it('SN-08: disconnect() during pending peerFactory keeps disconnected status (not error) and open timeout rejects', async () => {
    let resolveFactory!: (p: MockPeer) => void;
    const pendingFactory = () =>
      new Promise<MockPeer>((resolve) => {
        resolveFactory = resolve;
      });

    const t = new PeerJSTransport({ peerFactory: pendingFactory, pingIntervalMs: 60_000 });
    const statuses: TransportStatus[] = [];
    t.onStatus((s) => statuses.push(s));

    const createPromise = t.createRoom('PND2');
    t.disconnect();
    resolveFactory(new MockPeer(`${PEER_ID_PREFIX}PND2`, { config: { iceServers: [] } }, new Map()));
    const code = await createPromise;
    expect(code).toBe('');
    expect(statuses).not.toContain('error');

    // Signaling open timeout test
    const stalledFactory = async () => ({
      id: 'stalled',
      open: false,
      destroyed: false,
      on: () => {},
      connect: () => new MockDataConnection('x'),
      destroy: () => {},
    });
    const stalled = new PeerJSTransport({
      peerFactory: stalledFactory,
      connectTimeoutMs: 40,
      pingIntervalMs: 60_000,
    });
    await expect(stalled.createRoom('TMX2')).rejects.toThrow(/timed out/i);
    stalled.disconnect();
  });

  it('SN-09: setLocalPlayer updates player identity on rematch seat alternation for PeerJS and Hotseat', async () => {
    const pair = await createLocalHotseatPair({ roomCode: 'RMT2', deliveryMode: 'sync' });
    pair.host.setLocalPlayer('p2');
    pair.guest.setLocalPlayer('p1');
    expect(pair.host.getLocalPlayer()).toBe('p2');
    expect(pair.guest.getLocalPlayer()).toBe('p1');

    const receivedAtGuest: WireEnvelope[] = [];
    pair.guest.onEnvelope((env) => receivedAtGuest.push(env));
    pair.host.requestResync('Rematch resync check', 3);

    const req = receivedAtGuest.find((e) => e.type === 'STATE_RESYNC_REQUEST');
    expect(req).toBeDefined();
    expect((req!.payload as { player: string }).player).toBe('p2');

    pair.host.disconnect();
    pair.guest.disconnect();
  });

  it('SN-15: validates optional USE_SKILL targeting fields and STATE_RESYNC_SNAPSHOT structure', () => {
    const baseAction = {
      type: 'USE_SKILL' as const,
      player: 'p1' as const,
      actorId: 'u_actor',
      skillId: 'SK_TEST',
    };
    const packetHex = packetToHex(encodeActionPacket(baseAction, { player: 'p1', seed: 7 }));

    const validEnv = createWireEnvelope(
      { roomCode: 'VKD2', sender: 'host', seq: 1 },
      'ACTION_PACKET',
      {
        packetHex,
        action: {
          ...baseAction,
          targetUnitId: 'u_target',
          targetFlank: 1,
          targetPos: { x: 2, y: 3 },
        },
      }
    );
    expect(parseWireEnvelope(serializeWireEnvelope(validEnv)).ok).toBe(true);

    const badFlankEnv = createWireEnvelope(
      { roomCode: 'VKD2', sender: 'host', seq: 2 },
      'ACTION_PACKET',
      {
        packetHex,
        action: {
          ...baseAction,
          targetFlank: 9 as unknown as 0,
        },
      }
    );
    expect(parseWireEnvelope(JSON.stringify(badFlankEnv)).ok).toBe(false);

    const badPosEnv = createWireEnvelope(
      { roomCode: 'VKD2', sender: 'host', seq: 3 },
      'ACTION_PACKET',
      {
        packetHex,
        action: {
          ...baseAction,
          targetPos: { x: -1, y: 2 },
        },
      }
    );
    expect(parseWireEnvelope(JSON.stringify(badPosEnv)).ok).toBe(false);

    const badResyncEnv = createWireEnvelope(
      { roomCode: 'VKD2', sender: 'host', seq: 4 },
      'STATE_RESYNC_SNAPSHOT',
      {
        matchId: 'm1',
        stateHash: 'deadbeef',
        actionSeq: 1,
        state: { bogus: true } as unknown as GameState,
      }
    );
    expect(parseWireEnvelope(JSON.stringify(badResyncEnv)).ok).toBe(false);
  });
});
