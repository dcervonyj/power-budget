import { Logger, Module } from '@nestjs/common';
import { CategoriesModule } from '../categories/CategoriesModule.js';
import { DrizzleCategoryRepository } from '../categories/DrizzleCategoryRepository.js';
import { PlansModule } from '../plans/PlansModule.js';
import { DrizzlePlanRepository } from '../plans/DrizzlePlanRepository.js';
import { DrizzlePlannedItemRepository } from '../plans/DrizzlePlannedItemRepository.js';
import { CLOCK, SystemModule } from '../system/SystemModule.js';
import { PlanActualsService } from '../../application/plans/PlanActualsService.js';
import { EnqueueNotificationUseCase } from '../../application/notifications/use-cases/EnqueueNotificationUseCase.js';
import { OverBudgetDetectorUseCase } from '../../application/notifications/use-cases/OverBudgetDetectorUseCase.js';
import { EvaluateOverBudgetUseCase } from '../../application/notifications/use-cases/EvaluateOverBudgetUseCase.js';
import { RetryPendingOverBudgetEvaluationsUseCase } from '../../application/notifications/use-cases/RetryPendingOverBudgetEvaluationsUseCase.js';
import type { Clock } from '../../domain/shared/ports.js';
import { DrizzleOverBudgetThresholdRepository } from './DrizzleOverBudgetThresholdRepository.js';
import { DrizzleOverBudgetEpisodeRepository } from './DrizzleOverBudgetEpisodeRepository.js';
import { DrizzleNotificationRepository } from './DrizzleNotificationRepository.js';
import { NotificationsModule } from './NotificationsModule.js';

/**
 * The over-budget check (household thresholds, default 80 % / 100 %) (PRODUCT §4.10), shared by every process that changes
 * plan actuals: the API (map a transaction, edit a planned amount) and the worker (bank sync).
 */
@Module({
  imports: [NotificationsModule, PlansModule, CategoriesModule, SystemModule],
  providers: [
    {
      provide: OverBudgetDetectorUseCase,
      inject: [EnqueueNotificationUseCase],
      useFactory: (enqueue: EnqueueNotificationUseCase) => new OverBudgetDetectorUseCase(enqueue),
    },
    {
      provide: EvaluateOverBudgetUseCase,
      inject: [
        DrizzlePlanRepository,
        DrizzlePlannedItemRepository,
        PlanActualsService,
        DrizzleCategoryRepository,
        DrizzleNotificationRepository,
        DrizzleOverBudgetThresholdRepository,
        DrizzleOverBudgetEpisodeRepository,
        OverBudgetDetectorUseCase,
        CLOCK,
      ],
      useFactory: (
        plans: DrizzlePlanRepository,
        plannedItems: DrizzlePlannedItemRepository,
        actuals: PlanActualsService,
        categories: DrizzleCategoryRepository,
        notificationRepo: DrizzleNotificationRepository,
        thresholds: DrizzleOverBudgetThresholdRepository,
        episodes: DrizzleOverBudgetEpisodeRepository,
        detector: OverBudgetDetectorUseCase,
        clock: Clock,
      ) =>
        new EvaluateOverBudgetUseCase(
          plans,
          plannedItems,
          actuals,
          categories,
          notificationRepo,
          thresholds,
          episodes,
          detector,
          clock,
          (message) => new Logger(EvaluateOverBudgetUseCase.name).error(message),
        ),
    },
    {
      provide: RetryPendingOverBudgetEvaluationsUseCase,
      inject: [
        DrizzleOverBudgetThresholdRepository,
        EvaluateOverBudgetUseCase,
        DrizzleOverBudgetEpisodeRepository,
      ],
      useFactory: (
        thresholds: DrizzleOverBudgetThresholdRepository,
        evaluate: EvaluateOverBudgetUseCase,
        episodes: DrizzleOverBudgetEpisodeRepository,
      ) => new RetryPendingOverBudgetEvaluationsUseCase(thresholds, evaluate, episodes),
    },
  ],
  exports: [EvaluateOverBudgetUseCase, RetryPendingOverBudgetEvaluationsUseCase],
})
export class OverBudgetModule {}
