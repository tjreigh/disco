import type {
  MultiplayerConnectionState,
  MultiplayerLocalResult,
} from '../shared/multiplayer-contracts.js';
import type {
  MultiplayerTransportError,
} from '../platform/websocket-multiplayer-transport.js';
import type { MultiplayerCompatibilityError, MultiplayerPhase } from '../app/multiplayer-view-types.js';
import { assertNever, blurOnClick, cloneTemplate, mustQuery } from './dom-utils.js';

export interface RoomOverlayView {
  readonly phase: MultiplayerPhase;
  readonly connection: MultiplayerConnectionState;
  readonly roomId: string;
  readonly localReady: boolean;
  readonly opponentJoined: boolean;
  readonly opponentConnected: boolean;
  readonly opponentReady: boolean;
  readonly result: MultiplayerLocalResult | null;
  readonly compatibilityError: MultiplayerCompatibilityError | null;
  readonly paused: boolean;
  readonly pausedByLocal: boolean;
  readonly cpuOpponent?: boolean;
}

/**
 * Lobby, invite, terminal-result, and transport-error presentation.
 * This remains non-modal until every render branch can coordinate focus,
 * Escape handling, background inertness, and focus restoration together.
 */
export class MultiplayerRoomOverlay {
  private readonly root: HTMLElement;
  private readonly eyebrow: HTMLElement;
  private readonly title: HTMLElement;
  private readonly badge: HTMLElement;
  private readonly message: HTMLElement;
  private readonly players: HTMLElement;
  private readonly localPlayerStatus: HTMLElement;
  private readonly opponentPlayerStatus: HTMLElement;
  private readonly roomCode: HTMLElement;
  private readonly actions: HTMLElement;
  private readonly readyButton: HTMLButtonElement;
  private readonly copyButton: HTMLButtonElement;
  private readonly cpuButton: HTMLButtonElement;
  private readonly cpuStart: HTMLButtonElement;
  private readonly cpuBack: HTMLButtonElement;
  private readonly cpuChoice: HTMLElement;
  private readonly cpuDifficulty: HTMLSelectElement;
  private readonly opponentName: HTMLElement;
  private cpuSelecting = false;
  private cpuPending = false;
  private cpuError = '';
  private onCpu: ((difficulty: 'easy' | 'medium' | 'hard') => Promise<void>) | null = null;
  private readonly homeLink: HTMLAnchorElement;
  private inviteUrl = '';
  private onReady: ((ready: boolean) => void) | null = null;
  private copied = false;

  constructor(
    private readonly modeLabel: string = 'SCORE RACE',
    mount: HTMLElement = document.body,
  ) {
    const fragment = cloneTemplate('tpl-multiplayer-room-overlay');
    this.root = mustQuery(fragment, '.multiplayer-room');
    this.eyebrow = mustQuery(fragment, '.multiplayer-room__eyebrow');
    this.title = mustQuery(fragment, '.multiplayer-room__panel > h1');
    this.badge = mustQuery(fragment, '.multiplayer-room__badge');
    this.message = mustQuery(fragment, '.multiplayer-room__message');
    this.players = mustQuery(fragment, '.multiplayer-room__players');
    this.localPlayerStatus = mustQuery(fragment, '[data-player="local"] .multiplayer-room__player-status');
    this.opponentPlayerStatus = mustQuery(fragment, '[data-player="opponent"] .multiplayer-room__player-status');
    this.roomCode = mustQuery(fragment, '.multiplayer-room__code');
    this.actions = mustQuery(fragment, '.multiplayer-room__actions');
    this.readyButton = mustQuery(fragment, '.multiplayer-room__button--primary');
    this.copyButton = mustQuery(fragment, '[data-multiplayer-action="copy"]');
    this.cpuButton = mustQuery(fragment, '[data-multiplayer-action="cpu"]');
    this.cpuStart = mustQuery(fragment, '[data-multiplayer-action="cpu-start"]');
    this.cpuBack = mustQuery(fragment, '[data-multiplayer-action="cpu-back"]');
    this.cpuChoice = mustQuery(fragment, '.multiplayer-room__cpu-choice');
    this.cpuDifficulty = mustQuery(fragment, '[data-multiplayer-action="cpu-difficulty"]');
    this.opponentName = mustQuery(fragment, '[data-player="opponent"] .multiplayer-room__player-name');
    this.homeLink = mustQuery(fragment, '.multiplayer-room__button--quiet');

    this.readyButton.addEventListener('click', () => {
      const ready = this.readyButton.dataset.ready !== 'true';
      this.onReady?.(ready);
    });
    blurOnClick(this.readyButton);
    this.copyButton.addEventListener('click', () => void this.copyInvite());
    this.cpuButton.addEventListener('click', () => { this.cpuSelecting = true; this.cpuError = ''; });
    this.cpuBack.addEventListener('click', () => { this.cpuSelecting = false; this.cpuError = ''; });
    this.cpuStart.addEventListener('click', () => void this.startCpu());
    blurOnClick(this.copyButton);
    this.homeLink.href = location.pathname;

    mount.append(fragment);
    this.renderLoading();
  }

  setCpuAction(action: (difficulty: 'easy' | 'medium' | 'hard') => Promise<void>): void {
    this.onCpu = action;
  }

  private async startCpu(): Promise<void> {
    if (!this.onCpu || this.cpuPending) return;
    this.cpuPending = true;
    this.cpuError = '';
    try {
      const difficulty = this.cpuDifficulty.value;
      if (difficulty !== 'easy' && difficulty !== 'medium' && difficulty !== 'hard') return;
      await this.onCpu(difficulty);
      this.cpuSelecting = false;
    } catch {
      this.cpuError = 'Could not add the CPU. The room may already be full; try again.';
    } finally {
      this.cpuPending = false;
    }
  }

  setRoom(roomId: string, inviteUrl: string, onReady: (ready: boolean) => void): void {
    this.inviteUrl = inviteUrl;
    this.onReady = onReady;
    this.roomCode.textContent = roomId;
  }

  renderLoading(message = 'Opening a private room…'): void {
    this.root.hidden = false;
    this.root.dataset.state = 'loading';
    this.eyebrow.textContent = `MULTIPLAYER · ${this.modeLabel}`;
    this.title.textContent = 'CONNECTING';
    this.message.textContent = message;
    this.players.hidden = true;
    this.roomCode.textContent = '';
    this.readyButton.hidden = true;
    this.copyButton.hidden = true;
  }

  render(view: RoomOverlayView, error: MultiplayerTransportError | null): void {
    this.cpuButton.hidden = true;
    this.cpuStart.hidden = true;
    this.cpuBack.hidden = true;
    this.cpuChoice.hidden = true;
    this.opponentName.textContent = view.cpuOpponent ? 'CPU' : 'OPPONENT';
    // Only the result state ever shows a badge — clear it up front so no
    // other branch has to remember to do so.
    this.badge.hidden = true;
    this.homeLink.hidden = false;

    // A result is authoritative and terminal. A transport error can race in
    // immediately afterward (for example, when both deadline timers fire), but
    // it must never replace the winner presentation the player already earned.
    if (view.result) {
      this.root.hidden = false;
      this.root.dataset.state = 'result';
      this.eyebrow.textContent = 'MATCH COMPLETE';
      this.title.textContent = view.result.outcome === 'win'
        ? 'YOU WIN'
        : view.result.outcome === 'loss' ? 'YOU LOSE' : 'TIE';
      if (view.result.forfeitedBy) {
        this.badge.hidden = false;
        this.badge.textContent = view.result.forfeitedBy === 'local'
          ? 'YOU FORFEITED'
          : 'OPPONENT FORFEITED';
      }
      const score =
        `${view.result.localScore.toLocaleString('en-US')} – ${view.result.opponentScore.toLocaleString('en-US')}`;
      this.message.textContent = view.localReady
        ? `${score} · Waiting for your opponent…`
        : view.opponentReady
          ? `${score} · Your opponent wants another round.`
          : score;
      this.renderPlayerStatus(view);
      this.roomCode.textContent = '';
      this.readyButton.hidden = false;
      this.readyButton.disabled = view.connection !== 'connected';
      this.readyButton.dataset.ready = String(view.localReady);
      this.readyButton.textContent = view.localReady ? 'CANCEL REMATCH' : 'PLAY AGAIN';
      this.copyButton.hidden = true;
      return;
    }
    if (error) {
      this.renderError(transportErrorText(error));
      return;
    }
    if (view.compatibilityError) {
      this.renderError(compatibilityErrorText(view.compatibilityError));
      return;
    }
    if (view.phase === 'finished') {
      this.root.hidden = false;
      this.root.dataset.state = 'finishing';
      this.eyebrow.textContent = this.modeLabel;
      this.title.textContent = 'RUN COMPLETE';
      this.message.textContent = 'Waiting for the other player’s final score…';
      this.renderPlayerStatus(view);
      this.roomCode.textContent = '';
      this.readyButton.hidden = true;
      this.copyButton.hidden = true;
      return;
    }
    // The pausing player sees their own pause-menu dialog instead of this
    // overlay — this branch is only for the other player, who has no
    // controls to offer here beyond waiting. The match is still live and
    // resumable, unlike every other state this overlay renders, so — unlike
    // those — leaving via the home link isn't a real option here: there's no
    // way back into an in-progress match, only the room code from before
    // the match started. Hide it rather than offer a dead end.
    if (view.paused && !view.pausedByLocal && view.phase === 'playing') {
      this.root.hidden = false;
      this.root.dataset.state = 'paused';
      this.eyebrow.textContent = this.modeLabel;
      this.title.textContent = 'PAUSED';
      this.message.textContent = 'Your opponent paused the match.';
      this.players.hidden = true;
      this.roomCode.textContent = '';
      this.readyButton.hidden = true;
      this.copyButton.hidden = true;
      this.homeLink.hidden = true;
      return;
    }
    if (view.phase !== 'lobby' && view.phase !== 'ready') {
      this.root.hidden = true;
      return;
    }

    this.root.hidden = false;
    this.root.dataset.state = 'lobby';
    this.eyebrow.textContent = `PRIVATE ${this.modeLabel}`;
    this.title.textContent = 'ROOM CODE';
    this.message.textContent = lobbyMessage(view);
    this.renderPlayerStatus(view);
    this.roomCode.textContent = view.roomId;
    this.readyButton.hidden = false;
    this.readyButton.disabled = view.connection !== 'connected';
    this.readyButton.dataset.ready = String(view.localReady);
    this.readyButton.textContent = view.localReady ? 'NOT READY' : 'READY';
    this.copyButton.hidden = false;
    this.copyButton.textContent = this.copied ? 'LINK COPIED' : 'COPY INVITE LINK';
    if (this.cpuSelecting && !view.opponentJoined && this.onCpu) {
      this.title.textContent = 'PLAY AGAINST CPU';
      this.message.textContent = this.cpuError || 'Choose a difficulty to start your race.';
      this.players.hidden = true;
      this.roomCode.textContent = '';
      this.readyButton.hidden = true;
      this.copyButton.hidden = true;
      this.cpuChoice.hidden = false;
      this.cpuStart.hidden = false;
      this.cpuStart.disabled = this.cpuPending || view.connection !== 'connected';
      this.cpuBack.hidden = false;
      this.cpuBack.disabled = this.cpuPending;
    } else if (this.onCpu && !view.opponentJoined && view.connection === 'connected') {
      this.cpuButton.hidden = false;
    }
  }

  renderError(message: string): void {
    this.root.hidden = false;
    this.root.dataset.state = 'error';
    this.eyebrow.textContent = 'MULTIPLAYER UNAVAILABLE';
    this.title.textContent = 'ROOM ERROR';
    this.message.textContent = message;
    this.players.hidden = true;
    this.roomCode.textContent = '';
    this.readyButton.hidden = true;
    this.copyButton.hidden = true;
  }

  destroy(): void {
    this.root.remove();
  }

  private async copyInvite(): Promise<void> {
    if (!this.inviteUrl) return;
    try {
      await navigator.clipboard.writeText(this.inviteUrl);
      this.copied = true;
      this.copyButton.textContent = 'LINK COPIED';
    } catch {
      this.copyButton.textContent = 'COPY FAILED';
    }
  }

  private renderPlayerStatus(view: RoomOverlayView): void {
    this.players.hidden = false;
    this.localPlayerStatus.textContent = view.connection === 'connected'
      ? view.localReady ? 'CONNECTED · READY' : 'CONNECTED · NOT READY'
      : view.connection === 'reconnecting' ? 'RECONNECTING' : 'DISCONNECTED';
    this.opponentPlayerStatus.textContent = !view.opponentJoined
      ? 'NOT JOINED'
      : !view.opponentConnected
        ? 'JOINED · DISCONNECTED'
        : view.opponentReady ? 'CONNECTED · READY' : 'CONNECTED · NOT READY';
  }
}

function lobbyMessage(view: RoomOverlayView): string {
  if (!view.opponentJoined) {
    return view.localReady
      ? 'You’re ready. Share the invite and wait for your opponent to join.'
      : 'Share this private link, then ready up while you wait for your opponent.';
  }
  if (!view.opponentConnected) return 'Your opponent joined and is reconnecting.';
  if (view.opponentReady && !view.localReady) return 'Your opponent is ready. Ready up to start.';
  if (view.localReady && !view.opponentReady) return 'You’re ready. Waiting for your opponent.';
  return 'Your opponent joined. Ready up when you’re set.';
}

// Keep distinct remediation guidance; controllers log the underlying detail.
function compatibilityErrorText(error: MultiplayerCompatibilityError): string {
  switch (error) {
    case 'protocol-mismatch':
      return 'Your Disco client is out of date. Refresh the page to get the latest version.';
    case 'rules-mismatch':
      return 'This match uses a different ruleset than this client expects. Refresh and try again.';
    case 'session-mismatch':
      return 'This match’s session settings don’t match what this client expects. Refresh and try again.';
    case 'invalid-message':
      return 'The server sent a message this client couldn’t understand. This is likely a bug — check the browser console for details.';
    default:
      return assertNever(error, 'multiplayer-room-overlay: compatibilityErrorText');
  }
}

function transportErrorText(error: MultiplayerTransportError): string {
  switch (error) {
    case 'room-not-found': return 'This private room no longer exists.';
    case 'room-full': return 'This private room already has two players.';
    case 'invalid-credential': return 'This player link is no longer valid.';
    case 'protocol-mismatch':
    case 'mode-mismatch':
      return 'This match requires a different version of Disco.';
    default:
      return 'The room rejected the connection. Return home and try a new room.';
  }
}
