import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, Max, Min } from 'class-validator';

export class HouseholdNotificationSettingsDto {
  @ApiProperty({
    type: [Number],
    example: [80, 100],
    description:
      'Percent of a category plan at which an over-budget email is sent: 1 to 3 different whole numbers from 1 to 200',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(200, { each: true })
  overBudgetThresholds!: number[];
}
