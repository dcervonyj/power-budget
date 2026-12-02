import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AppConfigModule } from './config/app-config.module.js';
import { HealthModule } from './health/health.module';
import { AuthPresentationModule } from './presentation/auth/AuthPresentationModule.js';
import { TransactionsPresentationModule } from './presentation/transactions/TransactionsPresentationModule.js';
import { AuditPresentationModule } from './presentation/audit/AuditPresentationModule.js';
import { BankPresentationModule } from './presentation/bank/BankPresentationModule.js';
import { PlansPresentationModule } from './presentation/plans/PlansPresentationModule.js';
import { NotificationsPresentationModule } from './presentation/notifications/NotificationsPresentationModule.js';
import { HouseholdsPresentationModule } from './presentation/households/HouseholdsPresentationModule.js';
import { CategoriesPresentationModule } from './presentation/categories/CategoriesPresentationModule.js';
import { FxPresentationModule } from './presentation/fx/FxPresentationModule.js';
import { DbScopeInterceptor } from './infrastructure/database/DbScopeInterceptor.js';
import { SessionVersionModule } from './infrastructure/auth/session-version.js';
import { validationPipeProvider } from './presentation/http/validation.js';

@Module({
  imports: [
    AppConfigModule.forRole('api'),
    HealthModule,
    SessionVersionModule,
    AuthPresentationModule,
    TransactionsPresentationModule,
    AuditPresentationModule,
    BankPresentationModule,
    PlansPresentationModule,
    NotificationsPresentationModule,
    HouseholdsPresentationModule,
    CategoriesPresentationModule,
    FxPresentationModule,
  ],
  providers: [
    // Global ValidationPipe (audit C5); registered here, not in main.ts, so the
    // integration and OpenAPI apps get it too.
    validationPipeProvider,
    // Every handler runs in the caller's DbScope, which sets the RLS settings (CLN-005).
    { provide: APP_INTERCEPTOR, useClass: DbScopeInterceptor },
  ],
})
export class AppModule {}
