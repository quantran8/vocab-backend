import { APP_LANGUAGES, AppLanguage, PUZZLE_PIECE_COUNTS } from '../../../common/constants/domain';

export interface Picture { pieces: number; image: string | null; order: number[]; names: Partial<Record<AppLanguage, string>> }
/** A released set as stored; pictures by number, from 1. */
export interface PictureSet { id: string; releasedOn: string; pictures: Picture[] }

/** What still stops a draft from being released: every picture numbered in turn, cut, ordered, drawn and named. */
export function releaseProblems(pictures: (Picture & { picture: number })[]) {
  if (pictures.length === 0) return ['no picture'];
  return pictures.toSorted((a, b) => a.picture - b.picture).flatMap((p, i) => {
    const problems: string[] = [];
    if (p.picture !== i + 1) problems.push(`picture ${i + 1} is missing`);
    if (!(PUZZLE_PIECE_COUNTS as readonly number[]).includes(p.pieces)) problems.push(`picture ${p.picture}: ${p.pieces} pieces`);
    if (p.order.length !== p.pieces || p.order.toSorted((a, b) => a - b).some((piece, at) => piece !== at)) {
      problems.push(`picture ${p.picture}: order must list pieces 0–${p.pieces - 1} once each`);
    }
    if (!p.image) problems.push(`picture ${p.picture}: no image`);
    const unnamed = APP_LANGUAGES.filter((l) => !p.names[l]?.trim());
    if (unnamed.length > 0) problems.push(`picture ${p.picture}: no name in ${unnamed.join(', ')}`);
    return problems;
  });
}

export interface Placement { setId: string; picture: number; piece: number; placedAt: string }
export interface SetProgress {
  set: PictureSet;
  /** Placed pieces per picture, ascending. */
  placed: number[][];
  remaining: number;
  lastPlacedAt: number;
}

export function setProgress(set: PictureSet, placements: readonly Placement[]): SetProgress {
  const own = placements.filter((p) => p.setId === set.id);
  return {
    set,
    placed: set.pictures.map((_, i) => own.filter((p) => p.picture === i + 1).map((p) => p.piece).sort((a, b) => a - b)),
    remaining: set.pictures.reduce((sum, p) => sum + p.pieces, 0) - own.length,
    lastPlacedAt: Math.max(0, ...own.map((p) => Date.parse(p.placedAt))),
  };
}

const isPictureDone = (p: SetProgress, index: number) => p.placed[index].length === p.set.pictures[index].pieces;

/** The set a new turn's pieces go to: one already started, else the newest unfinished; null when all are complete. */
export const receivingSet = (progress: readonly SetProgress[]) => {
  const open = progress.filter((p) => p.remaining > 0);
  return open.find((p) => p.lastPlacedAt > 0) ?? open[0] ?? null;
};

/** The set to show: the one that gets this turn's pieces, else the next to fill, else the last one completed. */
export const shownSet = (progress: readonly SetProgress[], turnSetId: string | null) =>
  progress.find((p) => p.set.id === turnSetId && p.remaining > 0) ?? receivingSet(progress)
    ?? progress.toSorted((a, b) => b.lastPlacedAt - a.lastPlacedAt)[0] ?? null;

/** The picture being put together and the pieces on offer; null once the set is complete. */
export function currentPicture(progress: SetProgress, traySize: number) {
  const index = progress.set.pictures.findIndex((_, i) => !isPictureDone(progress, i));
  if (index < 0) return null;
  const placed = new Set(progress.placed[index]);
  return { picture: index + 1, tray: progress.set.pictures[index].order.filter((piece) => !placed.has(piece)).slice(0, traySize) };
}

/** Names show only once a picture is done, images only for done pictures and the current one. */
export function setView(progress: SetProgress) {
  const current = currentPicture(progress, 0)?.picture;
  const pictures = progress.set.pictures.map((p, i) => {
    const done = isPictureDone(progress, i);
    return { picture: i + 1, pieces: p.pieces, placed: progress.placed[i], imageUrl: done || i + 1 === current ? p.image : null, names: done ? p.names : null };
  });
  return {
    id: progress.set.id,
    isComplete: progress.remaining === 0,
    completedPictures: pictures.filter((p) => p.names !== null).length,
    pictures,
  };
}
