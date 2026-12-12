import { pickLookalikes, shapeDistance } from './distractor-shape';

const answer = 'mắc (bệnh), phát sinh (sự cố)';
const short = ['tốt', 'giỏi', 'hay', 'đẹp', 'nhanh', 'chậm', 'to', 'nhỏ', 'xa', 'gần'];
const long = ['gây ra (lỗi), dẫn đến (hậu quả)', 'nhận (việc), đảm nhận (vai trò)', 'rơi (xuống), giảm (giá)'];

describe('distractor shape', () => {
  it('ranks a multi-sense gloss with notes closer to a similar one than to a single short word', () => {
    expect(shapeDistance(long[0], answer)).toBeLessThan(shapeDistance('tốt', answer));
  });

  it('picks lookalikes of a long answer over short single words', () => {
    for (let seed = 0; seed < 20; seed += 1) {
      let state = seed;
      const rng = () => ((state = (state * 9301 + 49297) % 233280) / 233280);
      const wrong = pickLookalikes([...short, ...long], (t) => t, answer, 3, rng);
      expect(wrong).toHaveLength(3);
      expect([...wrong].sort()).toEqual([...long].sort());
    }
  });

  it('drops the answer and duplicates, and returns fewer when the pool is small', () => {
    expect(pickLookalikes(['tốt', 'tốt', answer], (t) => t, answer, 3, () => 0)).toEqual(['tốt']);
    expect(pickLookalikes([], (t: string) => t, answer, 3, () => 0)).toEqual([]);
  });

  it('still varies between near-equal candidates', () => {
    const picks = new Set(Array.from({ length: 30 }, (_, i) => pickLookalikes(short, (t) => t, 'xấu', 1, () => (i * 0.033) % 1)[0]));
    expect(picks.size).toBeGreaterThan(1);
  });
});
