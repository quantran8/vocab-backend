import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, Public } from '../../../common/auth/auth.decorators';
import { DEFAULT_LOCALE, RATE_LIMIT_BUCKET } from '../../../common/constants/domain';
import { ApiError } from '../../../common/http/api-error';
import { RateLimit } from '../../../common/http/rate-limit';
import { ZodPipe } from '../../../common/http/zod.pipe';
import { AppConfig } from '../../../config/app-config';
import { hasLocaleCopy } from '../../practice-resolver/locale-copy';
import { CatalogRepository } from '../repositories/catalog.repository';

type Localized = { id: string; slug: string; title: string; localizations: { title: string; description: string | null }[] };
type PublishedCollection = Awaited<ReturnType<CatalogRepository['listPublished']>>[number];

const view = (row: Localized) => ({
  id: row.id,
  slug: row.slug,
  title: row.localizations[0]?.title ?? row.title,
  description: row.localizations[0]?.description ?? null,
});

const collectionsView = (rows: PublishedCollection[], counts: (id: string) => object = () => ({})) =>
  rows.map((c) => ({
    ...view(c), ...counts(c.id), color: c.color,
    topics: c.topics.map((t) => ({ ...view(t), ...counts(t.id), iosIcon: t.iosIcon, color: t.color })),
  }));

// An unsupported locale reads like a signed-in learner's, whose settings keep the default.
const publicCatalogQuerySchema = z.strictObject({
  locale: z.string().max(32).optional().transform((locale) => (locale && hasLocaleCopy(locale) ? locale : DEFAULT_LOCALE)),
});

@Controller('v1/catalog')
export class CatalogController {
  constructor(private readonly repository: CatalogRepository) {}

  @Get('collections')
  async collections(@CurrentUser() user: AuthUser) {
    const locale = await this.repository.uiLocale(user.id);
    if (!locale) throw new ApiError('NOT_FOUND', 'Settings not found');
    const [rows, progress] = await Promise.all([this.repository.listPublished(locale), this.repository.progress(user.id)]);
    const counts = (id: string) => ({ learnedMeanings: progress.get(id)?.learned ?? 0, totalMeanings: progress.get(id)?.total ?? 0 });
    return { collections: collectionsView(rows, counts) };
  }
}

/** Onboarding before sign-up: the catalog without progress, plus the free topic cap the topic picker enforces. */
@Public()
@RateLimit(RATE_LIMIT_BUCKET.PUBLIC)
@Controller('v1/public/catalog')
export class PublicCatalogController {
  constructor(private readonly repository: CatalogRepository, private readonly config: AppConfig) {}

  @Get('collections')
  async collections(@Query(new ZodPipe(publicCatalogQuerySchema)) query: z.infer<typeof publicCatalogQuerySchema>) {
    const rows = await this.repository.listPublished(query.locale);
    return {
      collections: collectionsView(rows),
      freeLimits: this.config.freemiumEnabled ? { maxTopics: this.config.freeMaxTopics } : null,
    };
  }
}
