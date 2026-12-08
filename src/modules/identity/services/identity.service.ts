import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { Clock } from '../../../common/clock';
import { ApiError } from '../../../common/http/api-error';
import { IdentityRepository } from '../repositories/identity.repository';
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
    const { learningScope, activeTopics, effortTotals, usernameGenerated, usernameChangedAt, ...profile } = user;
    const tierLevel = effortTotals?.tierLevel ?? 0;
    return {
      ...profile,
      usernameChangeAvailableAt: usernameChangeAvailableAt({ usernameGenerated, usernameChangedAt }, this.clock.now()),
      tierSummary: {
        level: tierLevel, key: tierKey(tierLevel), lifetimeLP: effortTotals?.lifetimeLp ?? 0, lifetimeActiveDays: effortTotals?.lifetimeActiveDays ?? 0,
      },
      scope: learningScope && { collectionId: learningScope.collectionId, topicIds: activeTopics.map((t) => t.topicId) },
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

  async setScope(userId: string, { collectionId, topicIds }: z.infer<typeof scopeSchema>) {
    const ids = [...new Set(topicIds)];
    await this.entitlements.assertScope(userId, collectionId, ids.length);
    if ((await this.repository.countPublishedTopics(collectionId, ids)) !== ids.length) {
      throw new ApiError('VALIDATION_FAILED', 'Topics must be published and belong to the Collection');
    }
    await this.repository.replaceScope(userId, collectionId, ids, this.clock.now());
    return { collectionId, topicIds: ids };
  }
}
