import type {
  PlanDashboardResponseDto,
  PlanDto,
  PlannedItemDto,
} from '@power-budget/shared-app/contract';

/** What the screens read for one plan: its dashboard, the plan itself and its planned items. */
export interface CapturedPlan {
  readonly dashboard: PlanDashboardResponseDto;
  readonly plan: PlanDto;
  readonly items: PlannedItemDto[];
}
