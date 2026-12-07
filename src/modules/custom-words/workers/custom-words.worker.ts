import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AppConfig } from '../../../config/app-config';
import { CustomWordsService } from '../services/custom-words.service';

@Injectable()
export class CustomWordsWorker {
  private readonly logger = new Logger(CustomWordsWorker.name);
  private readonly running = new Set<string>();

  constructor(private readonly customWords: CustomWordsService, private readonly config: AppConfig) {}

  @Cron(CronExpression.EVERY_10_SECONDS)
  translate() {
    return this.once('translate', () => this.customWords.translateNextPending());
  }

  @Cron(CronExpression.EVERY_MINUTE)
  repairAudio() {
    return this.once('repairAudio', () => this.customWords.repairNextAudio());
  }

  // A slow provider call must not stack ticks of its own job, nor hold up the other one.
  private async once(name: string, job: () => Promise<boolean>) {
    if (!this.config.enableCron || this.running.has(name)) return;
    this.running.add(name);
    try {
      await job();
    } catch (error) {
      // Drizzle's message is only the SQL; the Postgres or connection error is in cause.
      const { message, cause } = error as Error;
      this.logger.warn(cause ? `${message}\ncause: ${String(cause)}` : message);
    } finally {
      this.running.delete(name);
    }
  }
}
