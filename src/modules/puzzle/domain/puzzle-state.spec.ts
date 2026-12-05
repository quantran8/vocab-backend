import { APP_LANGUAGES } from '../../../common/constants/domain';
import { imageSize } from './image-size';
import { currentPicture, PictureSet, Placement, receivingSet, releaseProblems, setProgress, setView, shownSet } from './puzzle-sets';
import { AttemptSummary, PuzzleFacts, puzzleStatus, TurnSummary } from './puzzle-state';

const first = (over: Partial<AttemptSummary> = {}): AttemptSummary => ({ id: 'a1', kind: 'first', status: 'committed', outcome: 'cleared', ...over });
const turn = (over: Partial<TurnSummary> = {}): TurnSummary => ({
  id: 't1', number: 1, setId: 's', openedOn: '2027-01-05', firstEndedOn: '2027-01-05', nextTurnDays: 2, attempts: [first()], ...over,
});
const facts = (over: Partial<PuzzleFacts> = {}): PuzzleFacts => ({
  enabled: true, today: '2027-01-06', lastStudyDay: '2027-01-05', wordsNeeded: 0, waitingPieces: 0, turn: turn(), countedDays: [], ...over,
});
const lost = turn({ attempts: [first({ outcome: 'out_of_hearts' })] });
const DAYS = ['2027-01-06', '2027-01-08'];

describe('puzzleStatus', () => {
  it.each<[string, Partial<PuzzleFacts>, string]>([
    ['no session yet', { lastStudyDay: null, turn: null }, 'hidden'],
    ['turned off, never played', { enabled: false, turn: null }, 'hidden'],
    ['pieces before anything else', { waitingPieces: 1, countedDays: DAYS }, 'piece'],
    ['first turn needs only words', { turn: null }, 'ready'],
    ['first turn without words', { turn: null, wordsNeeded: 2 }, 'locked'],
    ['open attempt', { turn: turn({ firstEndedOn: null, nextTurnDays: null, attempts: [first({ status: 'issued', outcome: null })] }) }, 'ready'],
    ['open attempt after words were recalled', { wordsNeeded: 3, turn: turn({ attempts: [first({ status: 'issued', outcome: null })] }) }, 'ready'],
    ['enough days', { countedDays: DAYS }, 'ready'],
    ['too few days', { countedDays: DAYS.slice(0, 1) }, 'waiting'],
    ['lost', { turn: lost }, 'replay'],
    ['lost, but the next turn opened', { turn: lost, countedDays: DAYS }, 'ready'],
    ['lost a practice turn', { turn: { ...lost, setId: null } }, 'waiting'],
    ['lost the replay too', { turn: { ...lost, attempts: [...lost.attempts, first({ id: 'a2', kind: 'replay', outcome: 'out_of_hearts' })] } }, 'waiting'],
    ['lost the wager', { turn: turn({ attempts: [first({ outcome: 'wager_lost' })] }) }, 'waiting'],
    ['words recalled while waiting', { wordsNeeded: 1 }, 'locked'],
    ['turned off after a loss', { enabled: false, turn: lost, countedDays: DAYS, wordsNeeded: 1 }, 'waiting'],
  ])('%s', (_, over, state) => {
    expect(puzzleStatus(facts(over)).state).toBe(state);
  });

  it('spends the last needed day on the turn, or the latest study day on the first one', () => {
    expect(puzzleStatus(facts({ countedDays: DAYS })).nextOpenedOn).toBe('2027-01-08');
    expect(puzzleStatus(facts({ turn: null })).nextOpenedOn).toBe('2027-01-05');
  });

  it('counts the days still needed and whether today helps', () => {
    const view = (over: Partial<PuzzleFacts>) => {
      const s = puzzleStatus(facts(over));
      return [s.studyDaysNeeded, s.studyTodayCounts];
    };
    expect(view({})).toEqual([2, true]);
    expect(view({ countedDays: ['2027-01-06'], lastStudyDay: '2027-01-06' })).toEqual([1, false]);
    expect(view({ today: '2027-01-05', lastStudyDay: '2027-01-04' })).toEqual([2, false]);
    expect(view({ countedDays: DAYS })).toEqual([0, false]);
    expect(view({ turn: null })).toEqual([null, false]);
    expect(view({ enabled: false })).toEqual([null, false]);
  });
});

const names = Object.fromEntries(APP_LANGUAGES.map((l) => [l, `Tranh ${l}`]));
const set = (id: string, releasedOn: string, count = 12): PictureSet => ({
  id, releasedOn, pictures: Array.from({ length: count }, (_, i) => ({ pieces: 5, image: `https://cdn.test/${id}/${i + 1}.jpg`, order: [3, 2, 4, 0, 1], names })),
});

describe('picture sets', () => {
  const [newer, older] = [set('2028', '2028-01-01'), set('2027', '2027-01-01')];
  const placed = (setId: string, count: number, day = 1): Placement[] => Array.from({ length: count }, (_, i) => (
    { setId, picture: Math.floor(i / 5) + 1, piece: [3, 2, 4, 0, 1][i % 5], placedAt: `2028-02-0${day}T00:00:00Z` }));
  const progress = (placements: Placement[]) => [newer, older].map((s) => setProgress(s, placements));

  it('says what stops a draft from being released', () => {
    const pictures = (over: object = {}, count = 13) => set('x', '', count).pictures.map((p, i) => ({ ...p, picture: i + 1, ...(i === 1 ? over : {}) }));
    expect(releaseProblems(pictures())).toEqual([]);
    expect(releaseProblems([])).toEqual(['no picture']);
    expect(releaseProblems(pictures({ order: [0, 1, 2, 3, 3] }))).toEqual(['picture 2: order must list pieces 0–4 once each']);
    expect(releaseProblems(pictures({ image: null, names: { vi: 'Một' } }))).toEqual(['picture 2: no image', `picture 2: no name in ${APP_LANGUAGES.slice(1).join(', ')}`]);
    expect(releaseProblems(pictures().filter((p) => p.picture !== 2))).toContain('picture 2 is missing');
  });

  it('keeps filling a started set, then the newest, then the older one', () => {
    const receiving = (placements: Placement[]) => receivingSet(progress(placements))?.set.id ?? null;
    expect(receiving([])).toBe('2028');
    expect(receiving(placed('2027', 1))).toBe('2027');
    expect(receiving(placed('2027', 60))).toBe('2028');
    expect(receiving(placed('2028', 60))).toBe('2027');
    const all = [...placed('2027', 60, 2), ...placed('2028', 60, 1)];
    expect(receiving(all)).toBeNull();
    expect(shownSet(progress(all), null)!.set.id).toBe('2027');
    // A turn opened before 2028 came out still pays into 2027.
    expect(shownSet(progress([]), '2027')!.set.id).toBe('2027');
  });

  it('offers three pieces in order and moves on when a picture is done', () => {
    const tray = (n: number) => currentPicture(progress(placed('2027', n))[1], 3);
    expect(tray(0)).toEqual({ picture: 1, tray: [3, 2, 4] });
    expect(tray(1)).toEqual({ picture: 1, tray: [2, 4, 0] });
    expect(tray(3)).toEqual({ picture: 1, tray: [0, 1] });
    expect(tray(5)).toEqual({ picture: 2, tray: [3, 2, 4] });
    expect(tray(60)).toBeNull();
  });

  it('shows names of finished pictures and images of those and the current one, for any number of pictures', () => {
    const view = setView(setProgress(set('2027', '2027-01-01', 14), placed('2027', 6)));
    expect(view).toMatchObject({ id: '2027', isComplete: false, completedPictures: 1 });
    expect(view.pictures).toHaveLength(14);
    expect(view.pictures[0]).toMatchObject({ placed: [0, 1, 2, 3, 4], imageUrl: 'https://cdn.test/2027/1.jpg', names: { vi: 'Tranh vi' } });
    expect(view.pictures[1]).toMatchObject({ placed: [3], imageUrl: 'https://cdn.test/2027/2.jpg', names: null });
    expect(view.pictures[2]).toMatchObject({ placed: [], imageUrl: null, names: null });
  });
});

describe('imageSize', () => {
  it('reads PNG and JPEG headers', () => {
    const png = Buffer.alloc(24);
    png.writeUInt32BE(0x89504e47, 0);
    png.write('IHDR', 12, 'ascii');
    png.writeUInt32BE(2048, 16);
    png.writeUInt32BE(1024, 20);
    expect(imageSize(png)).toEqual({ width: 2048, height: 1024 });
    // SOI, an APP0 segment, then SOF2 (progressive) with height 300 and width 400.
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc2, 0x00, 0x11, 0x08, 0x01, 0x2c, 0x01, 0x90, 0x03]);
    expect(imageSize(jpeg)).toEqual({ width: 400, height: 300 });
    expect(imageSize(Buffer.from('GIF89a......'))).toBeNull();
  });
});
