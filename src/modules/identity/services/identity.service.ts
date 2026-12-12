import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Clock } from '../../../common/clock';
import { ApiError } from '../../../common/http/api-error';
import { ORGANIZED_BY } from '../../../common/constants/domain';
import { IdentityRepository, StoredScope } from '../repositories/identity.repository';
import { EntitlementService } from '../../entitlement/services/entitlement.service';
import { SpeechQuotaService } from '../../speech/services/speech-quota.service';
import { tierKey } from '../../learning-points/domain/tier';
import { usernameChangeAvailableAt } from '../../ranking/domain/username';
import { levelsSchema, scopeSchema, settingsSchema } from '../dto/identity.schemas';

@Injectable()
export class IdentityService {
  constructor(
    private readonly repository: IdentityRepository,
    private readonly entitlements: EntitlementService,
    private readonly speechQuota: SpeechQuotaService,
    private readonly clock: Clock,
  ) {}

  async getMe(userId: string) {
    const [user, { plan, limitOffer }] = await Promise.all([this.repository.findProfile(userId), this.entitlements.planAndOffer(userId)]);
    if (!user) throw new ApiError('NOT_FOUND', 'User not found');
    const speechAllowance = await this.speechQuota.allowance(userId, plan);
    const { learningScope, activeTopics, priorityTopics, effortTotals, usernameGenerated, usernameChangedAt, ...profile } = user;
    const tierLevel = effortTotals?.tierLevel ?? 0;
    return {
      ...profile,
      usernameChangeAvailableAt: usernameChangeAvailableAt({ usernameGenerated, usernameChangedAt }, this.clock.now()),
      tierSummary: {
        level: tierLevel, key: tierKey(tierLevel), lifetimeLP: effortTotals?.lifetimeLp ?? 0, lifetimeActiveDays: effortTotals?.lifetimeActiveDays ?? 0,
      },
      scope: learningScope && {
        collectionId: learningScope.collectionId,
        organizedBy: learningScope.collection.organizedBy,
        topicIds: activeTopics.map((t) => t.topicId),
        priorityTopicIds: priorityTopics.map((t) => t.topicId),
        sequential: learningScope.sequential,
      } satisfies StoredScope,
      plan,
      limitOffer,
      speechAllowance,
      features: this.entitlements.features(),
    };
  }

  async setLevels(userId: string, body: z.infer<typeof levelsSchema>) {
    await this.repository.updateProficiency(userId, body.proficiencyLevel);
    return { proficiencyLevel: body.proficiencyLevel };
  }

  async updateSettings(userId: string, body: z.infer<typeof settingsSchema>) {
    const row = await this.repository.updateSettings(userId, { ...body, updatedAt: this.clock.now() });
    if (!row) throw new ApiError('NOT_FOUND', 'Settings not found');
    return row;
  }

  async setScope(userId: string, body: z.infer<typeof scopeSchema>) {
    const { collectionId } = body;
    const chosen = body.topicIds ?? body.priorityTopicIds ?? [];
    const target = await this.repository.scopeTarget(collectionId, chosen);
    if (!target) throw new ApiError('VALIDATION_FAILED', 'The Collection must be published');
    const level = target.organizedBy === ORGANIZED_BY.LEVEL;
    if (level && (body.topicIds || body.sequential !== undefined)) {
      throw new ApiError('VALIDATION_FAILED', 'A level Collection takes priorityTopicIds only: its scope is the whole Collection');
    }
    if (!level && (body.priorityTopicIds || !body.topicIds?.length)) {
      throw new ApiError('VALIDATION_FAILED', 'A topic Collection takes topicIds (at least one) and sequential');
    }
    if (target.validTopics !== chosen.length) throw new ApiError('VALIDATION_FAILED', 'Topics must be published and belong to the Collection');
    // A level collection's scope is the whole collection: its priority topics are an order, not a scope to cap.
    await this.entitlements.assertScope(userId, collectionId, level ? 0 : chosen.length);
    const scope: StoredScope = {
      collectionId,
      organizedBy: target.organizedBy,
      topicIds: level ? [] : chosen,
      priorityTopicIds: level ? chosen : [],
      sequential: !level && (body.sequential ?? false),
    };
    await this.repository.replaceScope(userId, scope, this.clock.now());
    return scope;
  }
}
