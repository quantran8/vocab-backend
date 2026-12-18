import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { SupabaseJwtGuard } from './common/auth/supabase-jwt.guard';
import { UserIdCache } from './common/auth/user-id-cache';
import { ApiExceptionFilter } from './common/http/api-exception.filter';
import { RateLimiter, RateLimitGuard } from './common/http/rate-limit';
import { DbModule } from './db/db.module';
import { AdminController } from './modules/admin/controllers/admin.controller';
import { AdminCatalogController, AdminPracticeItemsController, AdminUsersController, AdminWordsController } from './modules/admin/controllers/admin-content.controller';
import { AdminCatalogService } from './modules/admin/services/admin-catalog.service';
import { AdminPracticeItemsService } from './modules/admin/services/admin-practice-items.service';
import { AdminUsersService } from './modules/admin/services/admin-users.service';
import { AdminWordsService } from './modules/admin/services/admin-words.service';
import { AdminService } from './modules/admin/services/admin.service';
import { PublicationService } from './modules/admin/services/publication.service';
import { PublicationRepository } from './modules/admin/repositories/publication.repository';
import { AdminRepository } from './modules/admin/repositories/admin.repository';
import { AdminWordsRepository } from './modules/admin/repositories/admin-words.repository';
import { AdminPracticeItemsRepository } from './modules/admin/repositories/admin-practice-items.repository';
import { AdminCatalogRepository } from './modules/admin/repositories/admin-catalog.repository';
import { AdminUsersRepository } from './modules/admin/repositories/admin-users.repository';
import { AuthController } from './modules/auth/controllers/auth.controller';
import { AuthProvider } from './modules/auth/providers/auth.provider';
import { AuthService } from './modules/auth/services/auth.service';
import { CatalogController, PublicCatalogController } from './modules/catalog/controllers/catalog.controller';
import { AnthropicLexicalProvider } from './modules/custom-words/providers/anthropic-lexical.provider';
import { AudioStorage, R2AudioStorage } from './modules/custom-words/providers/audio-storage';
import { CustomWordsController } from './modules/custom-words/controllers/custom-words.controller';
import { AccountDeletionRepository } from './modules/identity/repositories/account-deletion.repository';
import { IdentityRepository } from './modules/identity/repositories/identity.repository';
import { CheckpointRepository } from './modules/checkpoint/repositories/checkpoint.repository';
import { MaintenanceRepository } from './modules/maintenance/repositories/maintenance.repository';
import { CatalogRepository } from './modules/catalog/repositories/catalog.repository';
import { CatalogCountsService } from './modules/catalog/services/catalog-counts.service';
import { SpeechRepository } from './modules/speech/repositories/speech.repository';
import { UserProvisioningRepository } from './common/auth/user-provisioning.repository';
import { CommitRepository } from './modules/session-commit/repositories/commit.repository';
import { ProgressRepository } from './modules/progress/repositories/progress.repository';
import { CustomWordsRepository } from './modules/custom-words/repositories/custom-words.repository';
import { PronunciationAudio } from './modules/custom-words/services/pronunciation-audio.service';
import { CustomWordsService } from './modules/custom-words/services/custom-words.service';
import { CustomWordsWorker } from './modules/custom-words/workers/custom-words.worker';
import { LexicalProvider } from './modules/custom-words/providers/lexical.provider';
import { ElevenLabsTtsProvider, TtsProvider } from './modules/custom-words/providers/tts.provider';
import { AccountDeletionService } from './modules/identity/services/account-deletion.service';
import { IdentityController } from './modules/identity/controllers/identity.controller';
import { IdentityService } from './modules/identity/services/identity.service';
import { MaintenanceService } from './modules/maintenance/services/maintenance.service';
import { ProgressController } from './modules/progress/controllers/progress.controller';
import { ProgressService } from './modules/progress/services/progress.service';
import { CommitService } from './modules/session-commit/services/commit.service';
import { SessionCommitController } from './modules/session-commit/controllers/session-commit.controller';
import { PlacementController, PublicPlacementController } from './modules/placement/controllers/placement.controller';
import { PlacementRepository } from './modules/placement/repositories/placement.repository';
import { PlacementService } from './modules/placement/services/placement.service';
import { PlannerRepository } from './modules/session-planner/repositories/planner.repository';
import { PlannerService } from './modules/session-planner/services/planner.service';
import { SessionPlannerController } from './modules/session-planner/controllers/session-planner.controller';
import { SpeechController } from './modules/speech/controllers/speech.controller';
import { AzureRestSpeechProvider, SpeechProvider } from './modules/speech/providers/speech.provider';
import { SpeechQuotaService } from './modules/speech/services/speech-quota.service';
import { SpeechService } from './modules/speech/services/speech.service';
import { CheckpointController } from './modules/checkpoint/controllers/checkpoint.controller';
import { CheckpointService } from './modules/checkpoint/services/checkpoint.service';
import { JourneyController } from './modules/journey/controllers/journey.controller';
import { JourneyRepository } from './modules/journey/repositories/journey.repository';
import { JourneyService } from './modules/journey/services/journey.service';
import { ChallengeController } from './modules/challenge/controllers/challenge.controller';
import { ReviewLoadController } from './modules/review-load/controllers/review-load.controller';
import { ReviewLoadRepository } from './modules/review-load/repositories/review-load.repository';
import { ReviewLoadService } from './modules/review-load/services/review-load.service';
import { ChallengeRepository } from './modules/challenge/repositories/challenge.repository';
import { ChallengeMapService } from './modules/challenge/services/challenge-map.service';
import { ChallengeRunService } from './modules/challenge/services/challenge-run.service';
import { PuzzleController } from './modules/puzzle/controllers/puzzle.controller';
import { PuzzleRepository } from './modules/puzzle/repositories/puzzle.repository';
import { AdminPuzzleSetsController } from './modules/puzzle/controllers/admin-puzzle-sets.controller';
import { PuzzleSetsRepository } from './modules/puzzle/repositories/puzzle-sets.repository';
import { AdminPuzzleSetsService } from './modules/puzzle/services/admin-puzzle-sets.service';
import { PuzzleService } from './modules/puzzle/services/puzzle.service';
import { HealthController } from './modules/health/health.controller';
import { AdminAudioController } from './modules/admin/controllers/admin-audio.controller';
import { AdminAudioRepository } from './modules/admin/repositories/admin-audio.repository';
import { AdminAudioService } from './modules/admin/services/admin-audio.service';
import { AdminRankingController } from './modules/admin/controllers/admin-ranking.controller';
import { AdminRankingService } from './modules/admin/services/admin-ranking.service';
import { EffortRepository } from './modules/learning-points/repositories/effort.repository';
import { MeRankingController, RankingController } from './modules/ranking/controllers/ranking.controller';
import { RankingRepository } from './modules/ranking/repositories/ranking.repository';
import { RankingService } from './modules/ranking/services/ranking.service';
import {
  AdminRedeemCodesController, AppStoreNotificationsController, MeEntitlementController, PlayStoreNotificationsController,
} from './modules/entitlement/controllers/entitlement.controller';
import { GooglePlayApiClient, GooglePlayClient } from './modules/entitlement/providers/google-play.client';
import { GooglePubSubPushVerifier, PubSubPushVerifier } from './modules/entitlement/providers/pubsub-push.verifier';
import { EntitlementRepository } from './modules/entitlement/repositories/entitlement.repository';
import { AdminContentReportController, ContentReportController } from './modules/content-report/controllers/content-report.controller';
import { ContentReportRepository } from './modules/content-report/repositories/content-report.repository';
import { ContentReportService } from './modules/content-report/services/content-report.service';
import { LearningHistoryController } from './modules/learning-history/controllers/learning-history.controller';
import { YearReviewController } from './modules/year-review/controllers/year-review.controller';
import { YearReviewRepository } from './modules/year-review/repositories/year-review.repository';
import { YearReviewService } from './modules/year-review/services/year-review.service';
import { LearningHistoryRepository } from './modules/learning-history/repositories/learning-history.repository';
import { LearningHistoryService } from './modules/learning-history/services/learning-history.service';
import { AppStoreService } from './modules/entitlement/services/appstore.service';
import { EntitlementService } from './modules/entitlement/services/entitlement.service';
import { PlayStoreService } from './modules/entitlement/services/playstore.service';
import { ANALYTICS_CLIENT, AnalyticsService, createAnalyticsClient } from './modules/analytics/services/analytics.service';
import { AnalyticsRepository } from './modules/analytics/repositories/analytics.repository';
import { AppConfig } from './config/app-config';

@Module({
  imports: [DbModule, ScheduleModule.forRoot()],
  controllers: [
    AuthController, IdentityController, PlacementController, PublicPlacementController, CatalogController, PublicCatalogController, ProgressController, SessionPlannerController,
    SessionCommitController, SpeechController, CheckpointController, JourneyController, LearningHistoryController, YearReviewController, ContentReportController, AdminContentReportController, ChallengeController, PuzzleController, AdminPuzzleSetsController, ReviewLoadController, CustomWordsController, AdminController,
    AdminWordsController, AdminPracticeItemsController, AdminCatalogController, AdminUsersController, AdminRankingController, AdminAudioController,
    MeRankingController, RankingController, HealthController, MeEntitlementController, AppStoreNotificationsController, PlayStoreNotificationsController,
    AdminRedeemCodesController,
  ],
  providers: [
    UserIdCache, UserProvisioningRepository, SpeechRepository, RateLimiter,
    // Runs first, so a refused request never reaches token checks.
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: SupabaseJwtGuard },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: SpeechProvider, useClass: AzureRestSpeechProvider },
    { provide: LexicalProvider, useClass: AnthropicLexicalProvider },
    { provide: TtsProvider, useClass: ElevenLabsTtsProvider },
    { provide: AudioStorage, useClass: R2AudioStorage },
    { provide: GooglePlayClient, useClass: GooglePlayApiClient },
    { provide: PubSubPushVerifier, useClass: GooglePubSubPushVerifier },
    { provide: ANALYTICS_CLIENT, inject: [AppConfig], useFactory: createAnalyticsClient },
    AnalyticsService, AnalyticsRepository,
    AuthProvider, AuthService, IdentityService, PlacementRepository, PlacementService, AccountDeletionService, ProgressService, PlannerRepository, PlannerService, CommitService,
    SpeechService, SpeechQuotaService, CheckpointService, JourneyService, ChallengeMapService, ChallengeRunService, ChallengeRepository, MaintenanceService, AdminService, PublicationService,
    AdminRepository, PublicationRepository, AdminWordsRepository, AdminPracticeItemsRepository, AdminCatalogRepository, AdminUsersRepository,
    AdminWordsService, AdminPracticeItemsService, AdminCatalogService, AdminUsersService,
    CommitRepository, ProgressRepository, IdentityRepository, AccountDeletionRepository, CheckpointRepository, JourneyRepository, MaintenanceRepository, CatalogRepository, CatalogCountsService,
    CustomWordsRepository, CustomWordsService, CustomWordsWorker, PronunciationAudio, ReviewLoadRepository, ReviewLoadService,
    EffortRepository, RankingRepository, RankingService, AdminRankingService, AdminAudioRepository, AdminAudioService,
    EntitlementRepository, EntitlementService, AppStoreService, LearningHistoryRepository, LearningHistoryService, YearReviewRepository, YearReviewService,
    ContentReportRepository, ContentReportService,
    PuzzleRepository, PuzzleService, PuzzleSetsRepository, AdminPuzzleSetsService,
    EntitlementRepository, EntitlementService, AppStoreService, PlayStoreService,
  ],
})
export class AppModule {}
