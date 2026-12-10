import { describe, expect, it } from 'vitest';
import { foreignLetters, translationRuleProblems } from './translation-rules';

describe('translation rules', () => {
  it('finds a stray word of another language', () => {
    expect(foreignLetters('th-TH', 'เขา sẽรับมือยาก')).toEqual(['ẽ']);
    expect(foreignLetters('es-MX', 'Él được ir')).toEqual(['đ', 'ư', 'ợ']);
    expect(foreignLetters('ko-KR', '그는 ありがとう')).toContain('あ');
    expect(foreignLetters('vi-VN', 'một ví dụ 太陽')).toEqual(['太', '陽']);
  });

  it('accepts the locale script, names and quoted English', () => {
    expect(foreignLetters('ja-JP', 'canやcouldと使い、コーヒーを飲みます。')).toEqual([]);
    expect(foreignLetters('hi-IN', 'Bluetooth चालू करें।')).toEqual([]);
    expect(foreignLetters('pt-BR', 'Você está à vontade, José.')).toEqual([]);
    expect(foreignLetters('vi-VN', 'Đừng để em bé ngoài nắng.'.normalize('NFD'))).toEqual([]);
  });

  it('rejects Traditional characters in Simplified Chinese only', () => {
    expect(foreignLetters('zh-CN', '他們学习')).toEqual(['們']);
    expect(foreignLetters('zh-TW', '他們學習')).toEqual([]);
  });

  it('checks every field', () => {
    const t = { meaningText: 'ยาก', definitionText: 'ยาก', exampleTranslations: ['เขา sẽมา'] };
    expect(translationRuleProblems('th-TH', t, ['hard'])).toEqual([expect.stringContaining('wrong_script')]);
  });
});
