import { copyFor, hasLocaleCopy, SUPPORTED_LOCALES } from './locale-copy';
import enUS from './locale/en-US.json';

describe('locale copy', () => {
  it.each(SUPPORTED_LOCALES)('%s has every key', async (locale) => {
    const copy = (await import(`./locale/${locale}.json`)).default as Record<string, string>;
    expect(Object.keys(copy).sort()).toEqual(Object.keys(enUS).sort());
    expect(Object.values(copy).every((text) => text.trim())).toBe(true);
  });

  it('reads in English for a locale without copy', () => {
    expect(hasLocaleCopy('fr-FR')).toBe(false);
    expect(copyFor('fr-FR', 'match.title')).toBe(enUS['match.title']);
  });
});
