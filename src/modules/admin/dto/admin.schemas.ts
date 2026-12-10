import { z } from 'zod';
import { ACCENT_LOCALES, CEFR_LEVELS, CONTENT_STATUS, EDITORIAL_STATE, ITEM_STATUS, LEARNING_LANGUAGE, LEARNING_LANGUAGES, ORGANIZED_BY_VALUES, PARTS_OF_SPEECH, SENSE_TIERS, TEMPLATES, VARIANTS, ASSIGNABLE_ROLES } from '../../../common/constants/domain';
import { ZodPipe } from '../../../common/http/zod.pipe';
import { POLICY } from '../../../config/policy';
import { cleanLemma } from '../../custom-words/domain/custom-word-text';
import { hasLocaleCopy } from '../../practice-resolver/locale-copy';
import { hasValidHighlight } from '../services/publication.service';

const lemma = z.string().transform(cleanLemma).pipe(z.string().min(1));
const locale = z.string().min(2).max(32);
const accentLocale = z.string().refine((v) => (ACCENT_LOCALES as readonly string[]).includes(v), 'Unsupported accent');
const editorial = z.enum(Object.values(EDITORIAL_STATE));
// NULL counts as common.
const senseTier = z.enum(SENSE_TIERS).nullable();

export const createWordSchema = z.strictObject({
  language: z.string().refine((v) => (LEARNING_LANGUAGES as readonly string[]).includes(v), 'Unsupported language').default(LEARNING_LANGUAGE),
  lemma,
  // An empty key is no key: '' and NULL would be two words of one spelling.
  homographKey: z.string().trim().transform((key) => key || undefined).optional(),
  types: z.array(
    z.strictObject({
      partOfSpeech: z.enum(PARTS_OF_SPEECH),
      meanings: z.array(
        z.strictObject({
          cefrLevel: z.enum(CEFR_LEVELS).optional(),
          coreDefinition: z.string().optional(),
          senseTier: senseTier.optional(),
          // Per meaning: senses of one spelling can sound different.
          pronunciations: z.array(
            z.strictObject({ accentLocale, ipa: z.string().optional(), audioAssetKey: z.string().optional() }),
          ).default([]),
          examples: z.array(z.strictObject({ sourceText: z.string().min(1), targetLocator: z.record(z.string(), z.unknown()) })).default([]),
        }),
      ).min(1),
    }),
  ).min(1),
});
export type CreateWord = z.infer<typeof createWordSchema>;

export const meaningLocaleSchema = z.strictObject({
  meaningText: z.string().trim().min(1),
  definitionText: z.string().trim().min(1),
  editorialState: editorial.default(EDITORIAL_STATE.DRAFT),
  exampleTranslations: z.array(z.strictObject({ exampleId: z.uuid(), translationText: z.string().trim().min(1) })).default([]),
});
export type MeaningLocale = z.infer<typeof meaningLocaleSchema>;

export const createItemSchema = z.strictObject({
  template: z.enum(TEMPLATES),
  variant: z.enum(VARIANTS),
  contextCefrLevel: z.enum(CEFR_LEVELS).optional(),
  sourceContent: z.record(z.string(), z.unknown()),
  sourceEvaluation: z.record(z.string(), z.unknown()),
  supersedesItemId: z.uuid().optional(),
  targets: z.array(
    z.strictObject({ meaningId: z.uuid().optional(), pronunciationId: z.uuid().optional() })
      .refine((t) => t.meaningId || t.pronunciationId, 'Target needs meaningId or pronunciationId'),
  ).min(1),
});
export type CreateItem = z.infer<typeof createItemSchema>;

export const itemLocaleSchema = z.strictObject({
  localizedContent: z.record(z.string(), z.unknown()).default({}),
  contextualExplain: z.string().optional(),
  editorialState: editorial.default(EDITORIAL_STATE.DRAFT),
});
export type ItemLocale = z.infer<typeof itemLocaleSchema>;

export const localePipe = new ZodPipe(z.string().refine(hasLocaleCopy, 'Unsupported locale'), 'VALIDATION_FAILED');

const notEmpty = (value: object) => Object.keys(value).length > 0;
const NOTHING_TO_UPDATE = 'Nothing to update';
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const slug = z.string().regex(SLUG, 'Use lowercase letters, digits and hyphens');
const page = { limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) };
const searchText = z.string().trim().min(1).max(100).optional();

export const listWordsSchema = z.object({
  ...page, q: searchText, language: z.string().max(16).optional(), partOfSpeech: z.enum(PARTS_OF_SPEECH).optional(),
  sort: z.enum(['lemma', 'createdAt']).default('lemma'), order: z.enum(['asc', 'desc']).default('asc'),
});
export type ListWords = z.infer<typeof listWordsSchema>;
export const patchWordSchema = z.strictObject({ lemma: lemma.optional(), homographKey: z.string().trim().min(1).nullable().optional() })
  .refine(notEmpty, NOTHING_TO_UPDATE);
export type PatchWord = z.infer<typeof patchWordSchema>;

export const pronunciationSchema = z.strictObject({ accentLocale, ipa: z.string().trim().min(1).optional(), audioAssetKey: z.string().trim().min(1).optional() });
export type PronunciationBody = z.infer<typeof pronunciationSchema>;
export const patchPronunciationSchema = z.strictObject({
  accentLocale: accentLocale.optional(), ipa: z.string().trim().min(1).nullable().optional(), audioAssetKey: z.string().trim().min(1).nullable().optional(),
}).refine(notEmpty, NOTHING_TO_UPDATE);
export type PatchPronunciation = z.infer<typeof patchPronunciationSchema>;

// Stricter than POST /admin/words: a bad highlight fails here, not later at publish.
export const exampleSchema = z.strictObject({
  sourceText: z.string().trim().min(1),
  targetLocator: z.strictObject({ start: z.number().int(), end: z.number().int() }),
}).refine((e) => hasValidHighlight(e.sourceText, e.targetLocator), { path: ['targetLocator'], message: 'Highlight is outside the sentence' });
export type ExampleBody = z.infer<typeof exampleSchema>;

export const meaningSchema = z.strictObject({
  cefrLevel: z.enum(CEFR_LEVELS).optional(),
  coreDefinition: z.string().trim().min(1).optional(),
  senseTier: senseTier.optional(),
  pronunciations: z.array(pronunciationSchema).default([]),
  examples: z.array(exampleSchema).default([]),
});
export type MeaningBody = z.infer<typeof meaningSchema>;
export const patchMeaningSchema = z.strictObject({
  cefrLevel: z.enum(CEFR_LEVELS).nullable().optional(), coreDefinition: z.string().trim().min(1).nullable().optional(), senseTier: senseTier.optional(),
})
  .refine(notEmpty, NOTHING_TO_UPDATE);
export type PatchMeaning = z.infer<typeof patchMeaningSchema>;

export const wordTypeSchema = z.strictObject({
  partOfSpeech: z.enum(PARTS_OF_SPEECH),
  meanings: z.array(meaningSchema).default([]),
});
export type WordTypeBody = z.infer<typeof wordTypeSchema>;

export const listMeaningsSchema = z.object({
  ...page, q: searchText, locale: z.string().refine(hasLocaleCopy, 'Unsupported locale').optional(), cefr: z.enum(CEFR_LEVELS).optional(), live: z.stringbool().optional(),
});
export type ListMeanings = z.infer<typeof listMeaningsSchema>;

export const listItemsSchema = z.object({
  ...page, template: z.enum(TEMPLATES).optional(), variant: z.enum(VARIANTS).optional(), status: z.enum(Object.values(ITEM_STATUS)).optional(), meaningId: z.uuid().optional(),
});
export type ListItems = z.infer<typeof listItemsSchema>;
export const patchItemSchema = z.strictObject({
  template: z.enum(TEMPLATES).optional(),
  variant: z.enum(VARIANTS).optional(),
  contextCefrLevel: z.enum(CEFR_LEVELS).nullable().optional(),
  sourceContent: z.record(z.string(), z.unknown()).optional(),
  sourceEvaluation: z.record(z.string(), z.unknown()).optional(),
  targets: createItemSchema.shape.targets.optional(),
}).refine(notEmpty, NOTHING_TO_UPDATE);
export type PatchItem = z.infer<typeof patchItemSchema>;

const contentStatus = z.enum(Object.values(CONTENT_STATUS));
export const listCatalogSchema = z.object(page);
const catalogEntry = { slug, title: z.string().trim().min(1), status: contentStatus.default(CONTENT_STATUS.DRAFT) };
const patchEntry = { slug: slug.optional(), title: z.string().trim().min(1).optional(), status: contentStatus.optional() };
const color = z.string().regex(/^#[0-9a-f]{6}$/i, 'Use #RRGGBB').transform((v) => v.toUpperCase()).nullable();
const iosIcon = z.string().max(100).regex(/^[a-z0-9]+(\.[a-z0-9]+)*$/, 'Use an SF Symbol name, e.g. airplane.departure').nullable();
const organizedBy = z.enum(ORGANIZED_BY_VALUES);
export const createCollectionSchema = z.strictObject({ ...catalogEntry, color: color.optional(), organizedBy: organizedBy.optional() });
export type CreateCollection = z.infer<typeof createCollectionSchema>;
export const patchCollectionSchema = z.strictObject({ ...patchEntry, color: color.optional(), organizedBy: organizedBy.optional() }).refine(notEmpty, NOTHING_TO_UPDATE);
export type PatchCollection = z.infer<typeof patchCollectionSchema>;
export const createTopicSchema = z.strictObject({ ...catalogEntry, iosIcon: iosIcon.optional(), color: color.optional() });
export type CreateTopic = z.infer<typeof createTopicSchema>;
export const patchTopicSchema = z.strictObject({ ...patchEntry, iosIcon: iosIcon.optional(), color: color.optional() }).refine(notEmpty, NOTHING_TO_UPDATE);
export type PatchTopic = z.infer<typeof patchTopicSchema>;
export const catalogLocaleSchema = z.strictObject({ title: z.string().trim().min(1), description: z.string().trim().min(1).nullable().optional() });
export type CatalogLocale = z.infer<typeof catalogLocaleSchema>;

const uniqueIds = z.array(z.uuid()).min(1).max(1000).refine((ids) => new Set(ids).size === ids.length, 'Ids must be unique');
export const topicMeaningIdsSchema = z.strictObject({ meaningIds: uniqueIds });
export type TopicMeaningIds = z.infer<typeof topicMeaningIdsSchema>;

export const listUsersSchema = z.object({ page: z.coerce.number().int().min(1).default(1), perPage: z.coerce.number().int().min(1).max(100).default(50) });
export const setRoleSchema = z.strictObject({ role: z.enum(ASSIGNABLE_ROLES).nullable() });
export type SetRole = z.infer<typeof setRoleSchema>;

const audioIds = z.array(z.uuid()).min(1).max(POLICY.audio.maxBatchSize);
export const generateAudioSchema = z.strictObject({
  pronunciationIds: audioIds.optional(),
  wordIds: audioIds.optional(),
  // false only fills pronunciations without audio; true re-voices the picked ones.
  overwrite: z.boolean().default(false),
  limit: z.number().int().min(1).max(POLICY.audio.maxBatchSize).default(POLICY.audio.defaultBatchSize),
  // One of GET /admin/audio/status `voices`; omitted uses the default voice.
  voiceId: z.string().trim().min(1).max(64).optional(),
}).refine((b) => !(b.pronunciationIds && b.wordIds), 'Use pronunciationIds or wordIds, not both');
export type GenerateAudio = z.infer<typeof generateAudioSchema>;

export const listAudioMissingSchema = z.object({ ...page, q: searchText });
export type ListAudioMissing = z.infer<typeof listAudioMissingSchema>;
export const listAudioStaleSchema = z.object(page);
export type ListAudioStale = z.infer<typeof listAudioStaleSchema>;

const publicationKey = z.strictObject({ meaningId: z.uuid(), locale });
export type PublicationKey = z.infer<typeof publicationKey>;
export const refreshAudioSchema = z.strictObject({
  // Omitted: refresh the first `limit` stale publications.
  publications: z.array(publicationKey).min(1).max(POLICY.audio.maxRefreshBatch).optional(),
  limit: z.number().int().min(1).max(POLICY.audio.maxRefreshBatch).default(POLICY.audio.maxRefreshBatch),
});
export type RefreshAudio = z.infer<typeof refreshAudioSchema>;
