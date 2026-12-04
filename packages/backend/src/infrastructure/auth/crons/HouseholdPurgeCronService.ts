import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PurgeDeletedHouseholdsUseCase } from '../../../application/auth/use-cases/PurgeDeletedHouseholdsUseCase.js';
import { errorKind } from '../../observability/log-fields.js';

@Injectable()
export class HouseholdPurgeCronService {
  private readonly logger = new Logger(HouseholdPurgeCronService.name);

  constructor(
    @Inject(PurgeDeletedHouseholdsUseCase)
    private readonly purgeUseCase: PurgeDeletedHouseholdsUseCase,
  ) {}

  /** Daily 03:30 UTC: hard-delete households whose 30-day grace period has passed. */
  @Cron('30 3 * * *', { name: 'household-purge', timeZone: 'UTC' })
  async runPurge(): Promise<void> {
    const output = await this.purgeUseCase.execute(new Date());

    this.logger.log({
      event: 'household_purged',
      purged: output.purged.length,
      failed: output.failed.length,
    });
    for (const failure of output.failed) {
      this.logger.error({
        event: 'household_purge_failed',
        householdId: failure.householdId,
        errType: errorKind(failure.error),
      });
    }
  }
}
