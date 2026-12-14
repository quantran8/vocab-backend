import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, Public } from '../../../common/auth/auth.decorators';
import { DEFAULT_LOCALE, ORGANIZED_BY, RATE_LIMIT_BUCKET } from '../../../common/constants/domain';
import { ApiError } from '../../../common/http/api-error';
import { RateLimit } from '../../../common/http/rate-limit';
import { ZodPipe } from '../../../common/http/zod.pipe';
import { AppConfig } from '../../../config/app-config';
import { toDate } from '../../../db/db';
import { hasLocaleCopy } from '../../practice-resolver/locale-copy';
import { catalogCounts, CollectionCounts, CountRow, TopicCounts } from '../domain/catalog-counts';
import { CatalogRepository } from '../repositories/catalog.repository';
import { CatalogCountsService } from '../services/catalog-counts.service';

type Localized = { id: string; slug: string; title: string; localizations: { title: string; description: string | null }[] };
type PublishedCollection = Awaited<ReturnType<CatalogRepository['listPublished']>>[number];

const view = (row: Localized) => ({
  id: row.id,
  slug: row.slug,
  title: row.localizations[0]?.title ?? row.title,
  description: row.localizations[0]?.description ?? null,
});

const EMPTY_COLLECTION: CollectionCounts = {
  totalWords: 0, learnedWords: 0, totalMeanings: 0, learnedMeanings: 0, levelRange: null, levels: [], unleveledWords: 0,
};
const EMPTY_TOPIC: TopicCounts = { totalWords: 0, learnedWords: 0, totalMeanings: 0, learnedMeanings: 0, lastLearnedAt: null };

/**
 * `levels`, `levelRange` and `unleveledWords` describe a level collection only; a topic collection has `levels: []`.
 * Without progress (onboarding) the learned counts are left out.
 */
function collectionsView(rows: PublishedCollection[], countRows: CountRow[], withProgress: boolean) {
  const { collections, topics } = catalogCounts(countRows);
  return rows.map((c) => {
    const { learnedWords, learnedMeanings, levels, levelRange, unleveledWords, ...totals } = collections.get(c.id) ?? EMPTY_COLLECTION;
    const level = c.organizedBy === ORGANIZED_BY.LEVEL;
    return {
      ...view(c),
      organizedBy: c.organizedBy,
      ...totals,
      ...(withProgress && { learnedWords, learnedMeanings }),
      levelRange: level ? levelRange : null,
      levels: level ? levels.map(({ learnedWords: learned, topics: cells, ...l }) => ({
        ...l,
        ...(withProgress && { learnedWords: learned }),
        topics: cells.map(({ learnedWords: done, ...cell }) => ({ ...cell, ...(withProgress && { learnedWords: done }) })),
      })) : [],
      unleveledWords: level ? unleveledWords : 0,
      color: c.color,
      topics: c.topics.map((t) => {
        const { learnedWords: done, learnedMeanings: doneMeanings, lastLearnedAt, ...topicTotals } = topics.get(t.id) ?? EMPTY_TOPIC;
        return {
          ...view(t),
          ...topicTotals,
          // lastLearnedAt orders a level's topics on Home: the one with the latest new word first.
          ...(withProgress && { learnedWords: done, learnedMeanings: doneMeanings, lastLearnedAt: lastLearnedAt && toDate(lastLearnedAt) }),
          iosIcon: t.iosIcon,
          color: t.color,
        };
      }),
    };
  });
}

// An unsupported locale reads like a signed-in learner's, whose settings keep the default.
const publicLocale = z.string().max(32).optional().transform((locale) => (locale && hasLocaleCopy(locale) ? locale : DEFAULT_LOCALE));
const publicCatalogQuerySchema = z.strictObject({ locale: publicLocale });
const wordCountQuerySchema = z.strictObject({
  locale: publicLocale,
  topicIds: z.string().transform((v) => [...new Set(v.split(',').map((id) => id.trim()).filter(Boolean))])
    .pipe(z.array(z.uuid()).min(1).max(100)),
});

@Controller('v1/catalog')
export class CatalogController {
  constructor(private readonly repository: CatalogRepository, private readonly counts: CatalogCountsService) {}

  @Get('collections')
  async collections(@CurrentUser() user: AuthUser) {
    const locales = await this.repository.locales(user.id);
    if (!locales) throw new ApiError('NOT_FOUND', 'Settings not found');
    const [rows, counts] = await Promise.all([
      this.repository.listPublished(locales.uiLocale), this.counts.forLearner(locales.explanationLocale, user.id),
    ]);
    return { collections: collectionsView(rows, counts, true) };
  }
}

/** Onboarding before sign-up: the catalog and its sizes without progress, plus the free topic cap the topic picker enforces. */
@Public()
@RateLimit(RATE_LIMIT_BUCKET.PUBLIC)
@Controller('v1/public/catalog')
export class PublicCatalogController {
  constructor(
    private readonly repository: CatalogRepository,
    private readonly counts: CatalogCountsService,
    private readonly config: AppConfig,
  ) {}

  @Get('collections')
  async collections(@Query(new ZodPipe(publicCatalogQuerySchema)) query: z.infer<typeof publicCatalogQuerySchema>) {
    const [rows, counts] = await Promise.all([this.repository.listPublished(query.locale), this.counts.totals(query.locale)]);
    return { collections: collectionsView(rows, counts, false), freeLimits: { maxTopics: this.config.freeMaxTopics } };
  }

  /** A Word may sit in several topics, so the chips' counts can add up to more than the Words chosen. */
  @Get('collections/:collectionId/word-count')
  async wordCount(
    @Param('collectionId', ParseUUIDPipe) collectionId: string,
    @Query(new ZodPipe(wordCountQuerySchema)) query: z.infer<typeof wordCountQuerySchema>,
  ) {
    return { totalWords: await this.repository.wordCount(collectionId, query.topicIds, query.locale) };
  }
}
