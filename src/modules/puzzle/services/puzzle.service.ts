import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Clock } from '../../../common/clock';
import { PUZZLE_ATTEMPT_KIND, PUZZLE_ATTEMPT_STATUS, PUZZLE_REPLAY_GRANT, PUZZLE_STATE, PuzzleAttemptKind } from '../../../common/constants/domain';
import { ApiError } from '../../../common/http/api-error';
import { newId } from '../../../common/ids';
import { AppConfig } from '../../../config/app-config';
import { POLICY } from '../../../config/policy';
import { Tx } from '../../../db/db';
import { normalizeKey } from '../../challenge/domain/chapter-content';
import { EntitlementService } from '../../entitlement/services/entitlement.service';
import { resolveAudioUrl } from '../../practice-resolver/asset-url';
import { canonicalHash } from '../../session-commit/domain/canonical';
import { composeSet, replaySetOrder } from '../domain/compose-set';
import { countPairs } from '../domain/pairing';
import { planView, PuzzlePlan } from '../domain/puzzle-plan';
import { currentPicture, receivingSet, setProgress, setView, shownSet } from '../domain/puzzle-sets';
import { puzzleStatus } from '../domain/puzzle-state';
import { replayEvents } from '../domain/replay-events';
import { CommitAttemptBody, PlacementBody, ReplayBody } from '../dto/puzzle.schemas';
import { BoardRow, PuzzleRepository, StateRow } from '../repositories/puzzle.repository';

const { puzzle } = POLICY;
const newSeed = () => randomBytes(16).toString('hex');
const waitingPieces = (board: BoardRow) => board.pieces - board.placements.length;
/** The stage a replay starts at: where the first try ran out of hearts. */
const lostStage = (board: BoardRow) => board.turn?.attempts.find((a) => a.kind === PUZZLE_ATTEMPT_KIND.FIRST)?.lostStage ?? null;

const attemptView = (a: { id: string; turnId: string; kind: PuzzleAttemptKind; policyVersion: string; plan: PuzzlePlan | null }) => ({
  turnId: a.turnId, attemptId: a.id, kind: a.kind, policyVersion: a.policyVersion, ...planView(a.plan!),
});

@Injectable()
export class PuzzleService {
  constructor(
    private readonly repository: PuzzleRepository,
    private readonly entitlements: EntitlementService,
    private readonly config: AppConfig,
    private readonly clock: Clock,
  ) {}

  /** Pure read: a turn gets a row only when its main screen is opened. */
  async overview(userId: string) {
    const now = this.clock.now();
    const row = await this.repository.state(userId, now);
    const status = this.status(row);
    const isReplay = status.state === PUZZLE_STATE.REPLAY;
    const shown = this.shown(row, isReplay);
    return {
      state: status.state,
      wordsNeeded: status.wordsNeeded,
      studyDaysNeeded: status.studyDaysNeeded,
      studyTodayCounts: status.studyTodayCounts,
      turnId: status.openAttempt || isReplay ? row.turn!.id : null,
      replayRequiresAd: isReplay ? await this.replayRequiresAd(userId, now) : null,
      replaySegment: isReplay ? lostStage(row) : null,
      waitingPieces: waitingPieces(row),
      set: shown && { ...setView(shown), current: currentPicture(shown, puzzle.traySize) },
    };
  }

  async collection(userId: string) {
    const now = this.clock.now();
    const board = await this.repository.board(userId, now);
    const shown = this.shown(board);
    return {
      sets: this.progress(board).filter((p) => p.lastPlacedAt > 0 || p.set.id === shown?.set.id).map(setView),
    };
  }

  /** Creates the turn that is ready, or returns the attempt still open, first or replay. */
  openTurn(userId: string) {
    return this.repository.locked(userId, async (tx) => {
      const now = this.clock.now();
      const row = await this.repository.state(userId, now, tx);
      const status = this.status(row);
      if (status.openAttempt) return { created: false, attempt: await this.storedAttempt(tx, userId, status.openAttempt.id) };
      if (!this.enabled(row)) throw new ApiError('PUZZLE_DISABLED', 'New turns are turned off');
      if (waitingPieces(row) > 0) throw new ApiError('PUZZLE_PIECES_WAITING', 'Place the waiting pieces first', { waitingPieces: waitingPieces(row) });
      if (status.wordsNeeded > 0 || row.lastStudyDay === null) {
        throw new ApiError('PUZZLE_LOCKED', 'Learn more words first', { wordsNeeded: status.wordsNeeded });
      }
      if (!status.nextOpenedOn) throw new ApiError('PUZZLE_TURN_NOT_READY', 'Study more days first', { studyDaysNeeded: status.studyDaysNeeded });

      const number = (row.turn?.number ?? 0) + 1;
      const receiving = receivingSet(this.progress(row));
      const plan = await this.compose(tx, userId, row.locale, number, receiving?.remaining ?? 0);
      const turn = { id: newId(), userId, number, setId: receiving?.set.id ?? null, openedOn: status.nextOpenedOn, createdAt: now };
      await this.repository.insertTurn(tx, turn);
      return { created: true, attempt: await this.issue(tx, userId, turn.id, plan, now) };
    });
  }

  /** The one extra try at a lost turn: the same questions in another order, no wager. */
  async replay(userId: string, turnId: string, body: ReplayBody) {
    const now = this.clock.now();
    // Read before the transaction: it takes its own connection.
    const requiresAd = await this.replayRequiresAd(userId, now);
    return this.repository.locked(userId, async (tx) => {
      const row = await this.repository.state(userId, now, tx);
      const { turn } = row;
      if (turn?.id !== turnId) {
        if (!await this.repository.ownsTurn(tx, userId, turnId)) throw new ApiError('PUZZLE_NOT_FOUND');
        throw new ApiError('PUZZLE_REPLAY_UNAVAILABLE', 'A newer turn is open');
      }
      const status = this.status(row);
      if (status.openAttempt?.kind === PUZZLE_ATTEMPT_KIND.REPLAY) {
        return { created: false, attempt: await this.storedAttempt(tx, userId, status.openAttempt.id) };
      }
      if (!this.enabled(row)) throw new ApiError('PUZZLE_DISABLED', 'Replays are turned off');
      if (status.state !== PUZZLE_STATE.REPLAY) throw new ApiError('PUZZLE_REPLAY_UNAVAILABLE', 'This turn cannot be replayed');
      if (requiresAd && !body.grant) throw new ApiError('PUZZLE_AD_REQUIRED', 'Watch an ad to replay');

      const first = await this.repository.attempt(tx, userId, turn.attempts[0].id);
      const startStage = lostStage(row);
      const plan = { ...replaySetOrder(first.plan!, newSeed()), ...(startStage && { startStage }) };
      const grant = requiresAd ? body.grant! : PUZZLE_REPLAY_GRANT.NOT_REQUIRED;
      return { created: true, attempt: await this.issue(tx, userId, turnId, plan, now, grant) };
    });
  }

  /** Never expires and works with the challenge turned off. */
  commit(userId: string, attemptId: string, body: CommitAttemptBody) {
    const requestHash = canonicalHash(body);
    return this.repository.locked(userId, async (tx) => {
      const attempt = await this.repository.attempt(tx, userId, attemptId);
      if (!attempt) throw new ApiError('PUZZLE_NOT_FOUND');
      if (attempt.status === PUZZLE_ATTEMPT_STATUS.COMMITTED) {
        if (attempt.commitRequestSha256 === requestHash) return attempt.commitResponse;
        throw new ApiError('PUZZLE_COMMIT_CONFLICT', 'This attempt was already committed with a different body');
      }
      const replayed = replayEvents(attempt.plan!, body.events);
      if (!replayed.ok) throw new ApiError('PUZZLE_INVALID_EVENTS', replayed.reason);
      const { outcome, pieces, heartsLeft, asked } = replayed.result;

      const now = this.clock.now();
      const isFirst = attempt.kind === PUZZLE_ATTEMPT_KIND.FIRST;
      if (isFirst) {
        // A commit sent late still counts the days studied since the game ended.
        const endedAt = new Date(Math.min(now.getTime(), Math.max(attempt.issuedAt.getTime(), Date.parse(body.endedAt))));
        await this.repository.endFirstAttempt(tx, userId, attempt.turnId, endedAt, this.config.puzzleStudyDaysPerTurn);
      }
      // The response is stored with the commit, so the state is worked out as if it were already written.
      const row = await this.repository.state(userId, now, tx);
      const after: StateRow = {
        ...row,
        pieces: row.pieces + pieces,
        turn: { ...row.turn!, attempts: row.turn!.attempts.map((a) => (a.id === attemptId ? { ...a, status: PUZZLE_ATTEMPT_STATUS.COMMITTED, outcome } : a)) },
      };
      const response = {
        attemptId,
        status: PUZZLE_ATTEMPT_STATUS.COMMITTED,
        result: {
          outcome, heartsLeft, pieces, waitingPieces: waitingPieces(after), canReplay: this.status(after).state === PUZZLE_STATE.REPLAY,
          ...(replayed.result.lostStage && { lostStage: replayed.result.lostStage }),
        },
      };
      await this.repository.commitAttempt(tx, attemptId, {
        committedAt: now, events: body.events, commitRequestSha256: requestHash, commitResponse: response, outcome, pieces,
      });
      await this.repository.recordWords(tx, userId, attempt.turnNumber, asked);
      if (isFirst) {
        // A replay follows a look at the answers, so it clears nothing.
        const missed = new Set(asked.filter((a) => a.missed).map((a) => a.wordId));
        await this.repository.clearMissed(tx, userId, [...new Set(asked.map((a) => a.wordId))].filter((id) => !missed.has(id)));
      }
      return response;
    });
  }

  place(userId: string, body: PlacementBody) {
    return this.repository.locked(userId, async (tx) => {
      const now = this.clock.now();
      const board = await this.repository.board(userId, now, tx);
      const isPlaced = board.placements.some((p) => p.setId === body.setId && p.picture === body.picture && p.piece === body.piece);
      const after = isPlaced ? board : { ...board, placements: [...board.placements, { ...body, placedAt: now.toISOString() }] };
      if (!isPlaced) {
        const shown = this.shown(board);
        const current = shown && currentPicture(shown, puzzle.traySize);
        const fits = shown?.set.id === body.setId && current?.picture === body.picture && current.tray.includes(body.piece);
        if (waitingPieces(board) <= 0 || !fits) throw new ApiError('PUZZLE_PLACEMENT_INVALID', 'This piece cannot be placed now');
        await this.repository.place(tx, { userId, ...body, placedAt: now });
      }
      const progress = this.progress(after).find((p) => p.set.id === body.setId);
      if (!progress) throw new ApiError('PUZZLE_PLACEMENT_INVALID', 'Unknown picture set');
      return {
        waitingPieces: waitingPieces(after),
        pictureCompleted: progress.placed[body.picture - 1].length === progress.set.pictures[body.picture - 1].pieces,
        setCompleted: progress.remaining === 0,
        current: currentPicture(progress, puzzle.traySize),
      };
    });
  }

  private status(row: StateRow) {
    const meanings = row.meanings
      .map((m) => ({ key: normalizeKey(m.lemma), glossKey: normalizeKey(m.gloss) }))
      .filter((m) => m.key && m.glossKey);
    const wordsNeeded = puzzle.minWords - countPairs(meanings, puzzle.minWords);
    const facts = { ...row, enabled: this.enabled(row), waitingPieces: waitingPieces(row), wordsNeeded };
    return { ...puzzleStatus(facts), wordsNeeded };
  }

  /** Without a picture to fill, opening turns would only waste the learner's study days. */
  private enabled(board: BoardRow) {
    return this.config.puzzleChallengeEnabled && board.sets.length > 0;
  }

  private progress(board: BoardRow) {
    return board.sets.map((set) => setProgress(set, board.placements));
  }

  /** While a turn can still bring pieces, its own set is the one shown, even if a newer set came out meanwhile. */
  private shown(board: BoardRow, canReplay = false) {
    const isOpen = board.turn?.attempts.some((a) => a.status === PUZZLE_ATTEMPT_STATUS.ISSUED);
    const keepsSet = isOpen || canReplay || waitingPieces(board) > 0;
    return shownSet(this.progress(board), keepsSet ? board.turn?.setId ?? null : null);
  }

  private async compose(tx: Tx, userId: string, locale: string, turnNumber: number, piecesLeft: number): Promise<PuzzlePlan> {
    const pool = await this.repository.pool(tx, userId, locale);
    const words = pool.words.map((w) => ({
      ...w, meanings: w.meanings.map((m) => ({ ...m, audioUrl: resolveAudioUrl(m.audioUrl, this.config.allowPlaceholderAudio) })),
    }));
    const seed = newSeed();
    // A wager needs room for both pieces.
    const offerWager = piecesLeft >= puzzle.reward.wagerPieces;
    const set = composeSet(words, { seed, turnNumber, offerWager, lastWagerLemma: pool.lastWagerLemma }, puzzle);
    if (!set) throw new ApiError('PUZZLE_LOCKED', 'Learn more words first', { wordsNeeded: 1 });
    return {
      ...set, seed, explanationLocale: locale,
      rules: { hearts: puzzle.hearts, visiblePairs: puzzle.visiblePairs, heardFirst: puzzle.heardFirst },
      reward: piecesLeft > 0 ? puzzle.reward : { pieces: 0, wagerPieces: 0 },
    };
  }

  private async issue(tx: Tx, userId: string, turnId: string, plan: PuzzlePlan, now: Date, replayGrant?: (typeof PUZZLE_REPLAY_GRANT)[keyof typeof PUZZLE_REPLAY_GRANT]) {
    const kind = replayGrant ? PUZZLE_ATTEMPT_KIND.REPLAY : PUZZLE_ATTEMPT_KIND.FIRST;
    const attempt = { id: newId(), turnId, userId, kind, replayGrant, policyVersion: puzzle.version, plan, issuedAt: now };
    await this.repository.insertAttempt(tx, attempt);
    return attemptView(attempt);
  }

  private async storedAttempt(tx: Tx, userId: string, attemptId: string) {
    return attemptView(await this.repository.attempt(tx, userId, attemptId));
  }

  /** Follows the ads of the app: none for Premium, none when they are off everywhere. */
  private async replayRequiresAd(userId: string, now: Date) {
    return this.config.adEverySessions > 0 && (await this.entitlements.plan(userId, now)).limits !== null;
  }
}
