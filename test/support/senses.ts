import { eq, max } from 'drizzle-orm';
import { CefrLevel, SenseTier } from '../../src/common/constants/domain';
import { meanings, topicMeanings } from '../../src/db/schema';
import { AdminService } from '../../src/modules/admin/services/admin.service';
import { PublicationService } from '../../src/modules/admin/services/publication.service';
import { Harness } from './app';

export interface SenseSpec { text: string; tier?: SenseTier; inTopic?: boolean; cefr?: CefrLevel }

/** One Word with several published Meanings; those marked `inTopic` join `topicId` in order. */
export async function seedSenses(h: Harness, lemma: string, senses: SenseSpec[], topicId?: string) {
  const admin = h.app.get(AdminService);
  const example = { sourceText: `Use ${lemma} here.`, targetLocator: { start: 4, end: 4 + lemma.length } };
  const created = await admin.createWord({
    language: 'en', lemma,
    types: [{
      partOfSpeech: 'verb',
      meanings: senses.map((sense) => ({ cefrLevel: sense.cefr ?? 'B1', pronunciations: [{ accentLocale: 'en-US', ipa: `/${lemma}/` }], examples: [example] })),
    }],
  });
  const ids = created.types[0].meanings.map((m) => m.id);
  for (const [index, meaning] of created.types[0].meanings.entries()) {
    await admin.putMeaningLocale(meaning.id, 'vi-VN', {
      meaningText: senses[index].text, definitionText: `định nghĩa ${senses[index].text}`, editorialState: 'approved',
      exampleTranslations: [{ exampleId: meaning.examples[0].id, translationText: 'dịch' }],
    });
    await h.app.get(PublicationService).publish(meaning.id, 'vi-VN');
    const tier = senses[index].tier;
    if (tier) await h.db.update(meanings).set({ senseTier: tier }).where(eq(meanings.id, meaning.id));
  }
  const members = ids.filter((_, i) => senses[i].inTopic);
  if (topicId && members.length > 0) {
    const [{ top }] = await h.db.select({ top: max(topicMeanings.curatedRank) }).from(topicMeanings).where(eq(topicMeanings.topicId, topicId));
    await h.db.insert(topicMeanings).values(members.map((meaningId, i) => ({ topicId, meaningId, curatedRank: (top ?? 0) + i + 1 })));
  }
  return { wordId: created.wordId, meaningIds: ids };
}
