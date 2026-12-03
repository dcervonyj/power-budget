import { ApiProperty } from '@nestjs/swagger';
import type { CategoryAggregate } from '@power-budget/core';
import { minorUnitsToString } from '../../http/money.js';

export class HouseholdDashboardUnconvertedDto {
  @ApiProperty({ type: String, description: 'Minor units as an integer string', example: '1500' })
  amountMinor!: string;

  @ApiProperty({ type: String, description: 'Original currency (ISO 4217)', example: 'USD' })
  currency!: string;
}

export class HouseholdDashboardCategoryDto {
  @ApiProperty({ type: String, description: 'Category ID' })
  categoryId!: string;

  @ApiProperty({ type: String, description: 'Category name' })
  categoryName!: string;

  @ApiProperty({
    enum: ['full_detail', 'total_with_counts', 'total_only'],
    description:
      "Level the partner set for their own transactions in this category (total_only when not set; the most private one when partners differ); the viewer's own are always counted",
  })
  privacyLevel!: 'full_detail' | 'total_with_counts' | 'total_only';

  @ApiProperty({
    type: String,
    description:
      "Both members' total in the plan's base currency, minor units as an integer string. Expense categories: spend net of refunds; income categories: received",
    example: '150000',
  })
  totalAmountMinor!: string;

  @ApiProperty({ type: String, description: "The plan's base currency (ISO 4217)", example: 'PLN' })
  currency!: string;

  @ApiProperty({
    type: Number,
    description:
      "The viewer's own transactions, plus those of every partner whose own level is not total_only",
  })
  transactionCount!: number;

  @ApiProperty({
    type: [HouseholdDashboardUnconvertedDto],
    description:
      'Transactions with no exchange rate on their booking date, summed per original currency and signed like the total. Not part of totalAmountMinor. Empty when everything converted',
  })
  unconverted!: HouseholdDashboardUnconvertedDto[];
}

export class HouseholdDashboardResponseDto {
  @ApiProperty({ type: String, description: 'Plan ID this dashboard is computed for' })
  planId!: string;

  @ApiProperty({ type: [HouseholdDashboardCategoryDto], description: 'Per-category aggregates' })
  categories!: HouseholdDashboardCategoryDto[];
}

export function toHouseholdDashboardCategoryDto(
  aggregate: CategoryAggregate,
): HouseholdDashboardCategoryDto {
  return {
    categoryId: aggregate.categoryId,
    categoryName: aggregate.category.name,
    privacyLevel: aggregate.privacyLevel,
    totalAmountMinor: minorUnitsToString(aggregate.totalAmount.amountMinor),
    currency: aggregate.totalAmount.currency,
    transactionCount: aggregate.transactionCount,
    unconverted: aggregate.unconverted.map((money) => ({
      amountMinor: minorUnitsToString(money.amountMinor),
      currency: money.currency,
    })),
  };
}
