import { Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config/AppConfig.js';
import { DatabaseModule } from '../database/database.module.js';
import { AuthModule } from '../auth/AuthModule.js';
import { QueueModule } from '../queue/queue.module.js';
import { EnvKekEncryption } from '../auth/EnvKekEncryption.js';
import { DrizzleBankConnectionRepository } from './DrizzleBankConnectionRepository.js';
import { DrizzleBankAccountRepository } from './DrizzleBankAccountRepository.js';
import { DrizzleAccountRepository } from './DrizzleAccountRepository.js';
import { InMemoryBankConnector } from './InMemoryBankConnector.js';
import { InMemoryBankConnectorRegistry } from './InMemoryBankConnectorRegistry.js';
import { GoCardlessBankConnector } from './GoCardlessBankConnector.js';
import { WiseBankConnector } from './WiseBankConnector.js';
import { DrizzleCurrencyExponentSource } from './DrizzleCurrencyExponentSource.js';
import { createEnableBankingConnector } from './enable-banking/createEnableBankingConnector.js';
import { StubSyncRunRepository } from './StubSyncRunRepository.js';
import { DrizzleSyncRunRepository } from './DrizzleSyncRunRepository.js';
import { DrizzleBankFetchLedgerRepository } from './DrizzleBankFetchLedgerRepository.js';
import { BullMQBankSyncQueue } from './BullMQBankSyncQueue.js';
import { RedisBankCatalogCache } from './RedisBankCatalogCache.js';

/**
 * Bank adapters shared by the API and the worker: repositories, the connector
 * registry and the bank-sync queue producer. The sync processor and the
 * scheduling cron live in BankWorkerModule, which only the worker loads.
 */
@Module({
  imports: [DatabaseModule, AuthModule, QueueModule],
  providers: [
    DrizzleBankConnectionRepository,
    DrizzleBankAccountRepository,
    DrizzleAccountRepository,
    StubSyncRunRepository,
    DrizzleSyncRunRepository,
    DrizzleBankFetchLedgerRepository,
    BullMQBankSyncQueue,
    RedisBankCatalogCache,
    DrizzleCurrencyExponentSource,
    {
      provide: InMemoryBankConnectorRegistry,
      inject: [APP_CONFIG, EnvKekEncryption, DrizzleCurrencyExponentSource],
      useFactory: (
        config: AppConfig,
        encryption: EnvKekEncryption,
        exponents: DrizzleCurrencyExponentSource,
      ) => {
        const registry = new InMemoryBankConnectorRegistry();
        // The mock hands out fake consent URLs: only where BANK_MOCK_ENABLED (CLN-092).
        if (config.bankMockEnabled) {
          registry.register(new InMemoryBankConnector());
        }
        registry.register(new WiseBankConnector(encryption, config.wiseApiBaseUrl));

        // Enable Banking is registered only when EB_APP_ID and EB_PRIVATE_KEY_PATH are set.
        const enableBanking = createEnableBankingConnector(
          config,
          encryption,
          config.jwtSecret,
          exponents,
        );
        if (enableBanking !== null) {
          registry.register(enableBanking);
        }

        // GoCardless is legacy and optional (removed with BNK-008).
        const { gocardlessSecretId, gocardlessSecretKey } = config;
        if (gocardlessSecretId && gocardlessSecretKey) {
          registry.register(
            new GoCardlessBankConnector(gocardlessSecretId, gocardlessSecretKey, encryption),
          );
        }

        return registry;
      },
    },
  ],
  exports: [
    DrizzleBankConnectionRepository,
    DrizzleBankAccountRepository,
    DrizzleAccountRepository,
    StubSyncRunRepository,
    DrizzleSyncRunRepository,
    DrizzleBankFetchLedgerRepository,
    BullMQBankSyncQueue,
    RedisBankCatalogCache,
    InMemoryBankConnectorRegistry,
  ],
})
export class BankModule {}
