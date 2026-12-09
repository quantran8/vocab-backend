import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, getTableColumns, notInArray, sql } from 'drizzle-orm';
import { CONTENT_STATUS, OrganizedBy } from '../../../common/constants/domain';
import { DB, Db, Tx } from '../../../db/db';
import { syncListedSql } from '../../ranking/repositories/listing.sql';
import { appUsers, topics, userActiveTopics, userLearningScope, userPriorityTopics, userSettings } from '../../../db/schema';

const { userId: _userId, ...settingsView } = getTableColumns(userSettings);

type SettingsPatch = Partial<Omit<typeof userSettings.$inferInsert, 'userId'>>;

export interface StoredScope {
  collectionId: string;
  organizedBy: OrganizedBy;
  /** Topic collections, in the learner's order. */
  topicIds: string[];
  /** Level collections. */
  priorityTopicIds: string[];
  sequential: boolean;
}

@Injectable()
export class IdentityRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  findProfile(userId: string) {
    return this.db.query.appUsers.findFirst({
      where: eq(appUsers.id, userId),
      columns: { id: true, proficiencyLevel: true, username: true, avatarKey: true, usernameGenerated: true, usernameChangedAt: true, rankingIntroSeen: true },
      with: {
        effortTotals: { columns: { lifetimeLp: true, lifetimeActiveDays: true, tierLevel: true } },
        settings: { columns: { userId: false } },
        learningScope: { columns: { collectionId: true, sequential: true }, with: { collection: { columns: { organizedBy: true } } } },
        reviewPauses: { columns: { collectionId: true, pausedAt: true }, orderBy: (p) => p.pausedAt },
        // The personal topic is not a catalog choice; clients echo this list back to setScope.
        activeTopics: {
          columns: { topicId: true }, where: (t) => notInArray(t.topicId, this.personalTopics(userId)),
          orderBy: (t) => [asc(t.position), asc(t.topicId)],
        },
        priorityTopics: { columns: { topicId: true }, orderBy: (t) => asc(t.topicId) },
      },
    });
  }

  async updateProficiency(userId: string, proficiencyLevel: typeof appUsers.$inferInsert['proficiencyLevel']) {
    await this.db.update(appUsers).set({ proficiencyLevel }).where(eq(appUsers.id, userId));
  }

  // A goal or a session length picks the mode and clears the other. A new goal cancels the temporary override (§7.4),
  // auto mode has none; SET reads the old goal.
  async updateSettings(userId: string, patch: SettingsPatch) {
    const goal = patch.dailyNewWordGoal;
    const keepIfSameGoal = <T>(column: T) => sql`CASE WHEN ${userSettings.dailyNewWordGoal} = ${goal}::smallint THEN ${column} END`;
    const cancel = patch.sessionMinutes != null
      ? { dailyNewWordGoal: null, newWordOverride: null, newWordOverrideMode: null, newWordOverrideUntil: null }
      : goal == null ? {} : {
        sessionMinutes: null,
        newWordOverride: keepIfSameGoal(userSettings.newWordOverride),
        newWordOverrideMode: keepIfSameGoal(userSettings.newWordOverrideMode),
        newWordOverrideUntil: keepIfSameGoal(userSettings.newWordOverrideUntil),
      };
    const update = (db: Db | Tx) => db.update(userSettings).set({ ...patch, ...cancel }).where(eq(userSettings.userId, userId)).returning(settingsView);
    if (patch.leaderboardVisible === undefined) return (await update(this.db))[0];
    return this.db.transaction(async (tx) => {
      const [row] = await update(tx);
      await tx.execute(syncListedSql(userId));
      return row;
    });
  }

  /** The published collection's division and how many of `topicIds` are its published catalog topics; undefined when it is not published. */
  async scopeTarget(collectionId: string, topicIds: string[]) {
    const ids = topicIds.length ? sql.join(topicIds.map((id) => sql`${id}::uuid`), sql`, `) : sql`NULL::uuid`;
    const { rows: [row] } = await this.db.execute<{ organizedBy: OrganizedBy; validTopics: number }>(sql`
      SELECT c.organized_by AS "organizedBy",
        (SELECT count(*)::int FROM topics t
         WHERE t.id IN (${ids}) AND t.collection_id = c.id AND t.status = ${CONTENT_STATUS.PUBLISHED} AND t.owner_user_id IS NULL) AS "validTopics"
      FROM collections c WHERE c.id = ${collectionId}::uuid AND c.status = ${CONTENT_STATUS.PUBLISHED}`);
    return row;
  }

  async replaceScope(userId: string, scope: StoredScope, updatedAt: Date) {
    const { collectionId, sequential } = scope;
    await this.db.transaction(async (tx) => {
      await tx
        .insert(userLearningScope)
        .values({ userId, collectionId, sequential, updatedAt })
        .onConflictDoUpdate({ target: userLearningScope.userId, set: { collectionId, sequential, updatedAt } });
      // Changing the catalog scope must not drop the words the learner added.
      await tx.delete(userActiveTopics).where(and(eq(userActiveTopics.userId, userId), notInArray(userActiveTopics.topicId, this.personalTopics(userId))));
      await tx.delete(userPriorityTopics).where(eq(userPriorityTopics.userId, userId));
      if (scope.topicIds.length) {
        await tx.insert(userActiveTopics).values(scope.topicIds.map((topicId, position) => ({ userId, topicId, position })));
      }
      if (scope.priorityTopicIds.length) {
        await tx.insert(userPriorityTopics).values(scope.priorityTopicIds.map((topicId) => ({ userId, topicId })));
      }
    });
  }

  private personalTopics(userId: string) {
    return this.db.select({ id: topics.id }).from(topics).where(eq(topics.ownerUserId, userId));
  }
}
