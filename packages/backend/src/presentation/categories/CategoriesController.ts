import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { isUUID } from 'class-validator';
import { ApiQueryFrom } from '../http/ApiQueryFrom.js';
import { CategoryId, UserId } from '@power-budget/core';
import type { HouseholdId } from '@power-budget/core';
import { JwtAuthGuard } from '../auth/guards/JwtAuthGuard.js';
import { CurrentUser, type AuthenticatedUser } from '../auth/decorators/CurrentUser.js';
import { ListCategoriesUseCase } from '../../application/categories/use-cases/ListCategoriesUseCase.js';
import { CreateCategoryUseCase } from '../../application/categories/use-cases/CreateCategoryUseCase.js';
import { UpdateCategoryUseCase } from '../../application/categories/use-cases/UpdateCategoryUseCase.js';
import { SetCategoryPrivacyUseCase } from '../../application/categories/use-cases/SetCategoryPrivacyUseCase.js';
import {
  CategoryDto,
  CreateCategoryDto,
  ListCategoriesQueryDto,
  SetCategoryPrivacyDto,
  UpdateCategoryDto,
  toCategoryDto,
} from './dto/categories.dto.js';

@ApiTags('categories')
@ApiBearerAuth()
@Controller('categories')
@UseGuards(JwtAuthGuard)
@ApiResponse({ status: 401, description: 'Unauthorized' })
@ApiResponse({ status: 403, description: 'No household' })
export class CategoriesController {
  constructor(
    private readonly listCategories: ListCategoriesUseCase,
    private readonly createCategory: CreateCategoryUseCase,
    private readonly updateCategory: UpdateCategoryUseCase,
    private readonly setCategoryPrivacy: SetCategoryPrivacyUseCase,
  ) {}

  @Get()
  @ApiOperation({ summary: "List system categories and the household's own categories" })
  @ApiResponse({ status: 200, description: 'Categories', type: [CategoryDto] })
  @ApiQueryFrom(ListCategoriesQueryDto)
  async list(
    @Query() query: ListCategoriesQueryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CategoryDto[]> {
    const categories = await this.listCategories.execute({
      householdId: this.householdOf(user),
      userId: user.userId,
      includeArchived: query.includeArchived ?? false,
    });

    return categories.map(toCategoryDto);
  }

  @Post()
  @ApiOperation({ summary: 'Create a household category' })
  @ApiBody({ type: CreateCategoryDto })
  @ApiResponse({ status: 201, description: 'Category created', type: CategoryDto })
  @ApiResponse({ status: 409, description: 'An active category with this name exists' })
  async create(
    @Body() dto: CreateCategoryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CategoryDto> {
    const category = await this.createCategory.execute({
      householdId: this.householdOf(user),
      userId: user.userId,
      name: dto.name,
      kind: dto.kind ?? 'expense',
      ...(dto.icon !== undefined ? { icon: dto.icon } : {}),
      ...(dto.color !== undefined ? { color: dto.color } : {}),
    });

    return toCategoryDto(category);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Rename, restyle or archive/restore a category' })
  @ApiParam({ name: 'id', description: 'Category ID' })
  @ApiBody({ type: UpdateCategoryDto })
  @ApiResponse({ status: 200, description: 'Updated category', type: CategoryDto })
  @ApiResponse({ status: 403, description: 'System categories are read-only' })
  @ApiResponse({ status: 404, description: 'Category not found' })
  @ApiResponse({ status: 409, description: 'An active category with this name exists' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CategoryDto> {
    const category = await this.updateCategory.execute({
      householdId: this.householdOf(user),
      userId: user.userId,
      categoryId: CategoryId.of(id),
      changes: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.icon !== undefined ? { icon: dto.icon } : {}),
        ...(dto.color !== undefined ? { color: dto.color } : {}),
        ...(dto.archived !== undefined ? { archived: dto.archived } : {}),
      },
    });

    return toCategoryDto(category);
  }

  @Put(':id/privacy/:userId')
  @ApiOperation({
    summary:
      "Set what the household sees of a member's own transactions in a category; only that member can",
  })
  @ApiParam({ name: 'id', description: 'Category ID (own or system)' })
  @ApiParam({
    name: 'userId',
    description: "The member whose level is set: the caller's own id, or `me` for the caller",
  })
  @ApiBody({ type: SetCategoryPrivacyDto })
  @ApiResponse({ status: 200, description: "Category with the caller's level", type: CategoryDto })
  @ApiResponse({ status: 403, description: "Another member's level cannot be changed" })
  @ApiResponse({ status: 404, description: 'Category not found' })
  async setPrivacy(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId') userId: string,
    @Body() dto: SetCategoryPrivacyDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CategoryDto> {
    const category = await this.setCategoryPrivacy.execute({
      householdId: this.householdOf(user),
      userId: user.userId,
      ownerUserId: this.privacyOwnerOf(userId, user),
      categoryId: CategoryId.of(id),
      level: dto.level,
    });

    return toCategoryDto(category);
  }

  /** `me` addresses the caller; any other value must be a member id (checked by the use case). */
  private privacyOwnerOf(userId: string, user: AuthenticatedUser): UserId {
    if (userId === 'me') {
      return user.userId;
    }
    if (!isUUID(userId)) {
      throw new BadRequestException('Validation failed (uuid is expected)');
    }

    return UserId.of(userId);
  }

  private householdOf(user: AuthenticatedUser): HouseholdId {
    if (!user.householdId) {
      throw new ForbiddenException('No household');
    }

    return user.householdId;
  }
}
