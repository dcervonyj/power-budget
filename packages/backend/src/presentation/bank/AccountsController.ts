import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { BankAccountId } from '@power-budget/core';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/JwtAuthGuard.js';
import { CurrentUser, type AuthenticatedUser } from '../auth/decorators/CurrentUser.js';
import { ListAccountsUseCase } from '../../application/bank/use-cases/ListAccountsUseCase.js';
import { CreateManualAccountUseCase } from '../../application/bank/use-cases/CreateManualAccountUseCase.js';
import { SetAccountPersonalUseCase } from '../../application/bank/use-cases/SetAccountPersonalUseCase.js';
import { AccountNotFoundError } from '../../domain/bank/errors.js';
import {
  AccountDto,
  CreateManualAccountDto,
  UpdateAccountDto,
  toAccountDto,
} from './dto/accounts.dto.js';

@ApiTags('accounts')
@ApiBearerAuth()
@Controller('accounts')
@UseGuards(JwtAuthGuard)
export class AccountsController {
  constructor(
    private readonly listAccounts: ListAccountsUseCase,
    private readonly createManualAccount: CreateManualAccountUseCase,
    private readonly setAccountPersonal: SetAccountPersonalUseCase,
  ) {}

  @Get()
  @ApiOperation({
    summary: "List the caller's own accounts (bank and manual)",
    description:
      "A partner's accounts are never listed: accounts are private to their owner; the partner's spending is shared only through category totals.",
  })
  @ApiResponse({ status: 200, description: 'Own accounts', type: [AccountDto] })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async list(@CurrentUser() user: AuthenticatedUser): Promise<AccountDto[]> {
    if (!user.householdId) {
      return [];
    }

    const accounts = await this.listAccounts.execute({
      userId: user.userId,
      householdId: user.householdId,
    });

    return accounts.map(toAccountDto);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a manual (cash) account for manual transactions' })
  @ApiBody({ type: CreateManualAccountDto })
  @ApiResponse({ status: 201, description: 'Account created', type: AccountDto })
  @ApiResponse({ status: 400, description: 'Invalid body' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: 'The caller has no household' })
  async create(
    @Body() dto: CreateManualAccountDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<AccountDto> {
    if (!user.householdId) {
      throw new NotFoundException('No household');
    }

    const account = await this.createManualAccount.execute({
      userId: user.userId,
      householdId: user.householdId,
      name: dto.name,
      currency: dto.currency,
    });

    return toAccountDto(account);
  }

  @Patch(':id')
  @ApiOperation({
    summary: "Mark one of the caller's own accounts personal, or share it again",
    description:
      "A personal account's transactions stay out of shared household totals, shared plan actuals and household emails; the owner still sees them in their own views (transactions list, personal plans). The rule is retroactive: totals are computed on read, so every period (past ones included) follows the current flag. Only the account owner can change it; a partner's account answers 404.",
  })
  @ApiBody({ type: UpdateAccountDto })
  @ApiResponse({ status: 200, description: 'Account updated', type: AccountDto })
  @ApiResponse({ status: 400, description: 'Invalid id or body' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  @ApiResponse({ status: 404, description: "Not one of the caller's accounts" })
  async update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateAccountDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<AccountDto> {
    if (!user.householdId) {
      throw new NotFoundException('Account not found');
    }

    try {
      const account = await this.setAccountPersonal.execute({
        userId: user.userId,
        householdId: user.householdId,
        accountId: BankAccountId.of(id),
        isPersonal: dto.isPersonal,
      });

      return toAccountDto(account);
    } catch (err) {
      if (err instanceof AccountNotFoundError) {
        throw new NotFoundException('Account not found');
      }
      throw err;
    }
  }
}
