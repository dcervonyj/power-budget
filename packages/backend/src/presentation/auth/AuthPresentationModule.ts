import { EvaluateOverBudgetUseCase } from '../../application/notifications/use-cases/EvaluateOverBudgetUseCase.js';
import { OverBudgetModule } from '../../infrastructure/notifications/OverBudgetModule.js';
import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import type { Redis } from 'ioredis';
import { AuthModule } from '../../infrastructure/auth/AuthModule.js';
import { AuthController } from './AuthController.js';
import { UsersController } from './UsersController.js';
import { HouseholdsController } from './HouseholdsController.js';
import { JwtAuthGuard } from './guards/JwtAuthGuard.js';
import { TotpStepUpGuard } from './guards/TotpStepUpGuard.js';
import { AppConfigAdapter } from './AppConfigAdapter.js';
import { DrizzleUserRepository } from '../../infrastructure/auth/DrizzleUserRepository.js';
import { DrizzleHouseholdRepository } from '../../infrastructure/auth/DrizzleHouseholdRepository.js';
import { DrizzleUserRegistrationRepository } from '../../infrastructure/auth/DrizzleUserRegistrationRepository.js';
import { DrizzleHouseholdExportRepository } from '../../infrastructure/auth/DrizzleHouseholdExportRepository.js';
import { DeferredHouseholdExportQueue } from '../../infrastructure/auth/DeferredHouseholdExportQueue.js';
import { DrizzleMagicLinkTokenRepository } from '../../infrastructure/auth/DrizzleMagicLinkTokenRepository.js';
import { DrizzleEmailVerificationTokenRepository } from '../../infrastructure/auth/DrizzleEmailVerificationTokenRepository.js';
import { DrizzleTotpSecretRepository } from '../../infrastructure/auth/DrizzleTotpSecretRepository.js';
import { DrizzleHouseholdInviteRepository } from '../../infrastructure/auth/DrizzleHouseholdInviteRepository.js';
import { NotificationsModule } from '../../infrastructure/notifications/NotificationsModule.js';
import { BullMQNotificationDispatchQueue } from '../../infrastructure/notifications/BullMQNotificationDispatchQueue.js';
import { NOTIFICATION_OUTBOX } from '../../infrastructure/notifications/notification-tokens.js';
import type { NotificationOutbox } from '../../domain/notifications/ports.js';
import { Argon2PasswordHashing } from '../../infrastructure/auth/Argon2PasswordHashing.js';
import { OtplibTotpVerifier } from '../../infrastructure/auth/OtplibTotpVerifier.js';
import { JwtAccessTokenIssuerAdapter } from '../../infrastructure/auth/JwtAccessTokenIssuer.js';
import {
  RedisRefreshTokenStore,
  REDIS_CLIENT,
} from '../../infrastructure/auth/RedisRefreshTokenStore.js';
import { EnvKekEncryption } from '../../infrastructure/auth/EnvKekEncryption.js';
import { TotpAuthenticator } from '../../application/auth/services/TotpAuthenticator.js';
import { LoginPolicy } from '../../application/auth/services/LoginPolicy.js';
import { buildThrottlerOptions } from './throttling.js';
import { RedisTotpStepUpStore } from '../../infrastructure/auth/RedisTotpStepUpStore.js';
import { RedisFailedAttemptCounter } from '../../infrastructure/auth/RedisFailedAttemptCounter.js';
import { RegisterUserUseCase } from '../../application/auth/use-cases/RegisterUserUseCase.js';
import { LoginWithPasswordUseCase } from '../../application/auth/use-cases/LoginWithPasswordUseCase.js';
import { RequestMagicLinkUseCase } from '../../application/auth/use-cases/RequestMagicLinkUseCase.js';
import { ConsumeMagicLinkUseCase } from '../../application/auth/use-cases/ConsumeMagicLinkUseCase.js';
import { LoginWithGoogleUseCase } from '../../application/auth/use-cases/LoginWithGoogleUseCase.js';
import { GoogleSigninChallengeUseCase } from '../../application/auth/use-cases/GoogleSigninChallengeUseCase.js';
import { DrizzleAuthMethodRepository } from '../../infrastructure/auth/DrizzleAuthMethodRepository.js';
import { RedisGoogleNonceStore } from '../../infrastructure/auth/RedisGoogleNonceStore.js';
import type { JWTVerifyGetKey } from 'jose';
import {
  GOOGLE_JWKS,
  JoseGoogleIdentityVerifier,
  googleRemoteKeys,
} from '../../infrastructure/auth/JoseGoogleIdentityVerifier.js';
import { GoogleSigninNotConfiguredError } from '../../domain/auth/errors.js';
import type { GoogleIdentityVerifier } from '../../domain/auth/ports.js';
import { APP_CONFIG, type AppConfig } from '../../config/AppConfig.js';
import { GetTotpStatusUseCase } from '../../application/auth/use-cases/GetTotpStatusUseCase.js';
import { EnableTotpUseCase } from '../../application/auth/use-cases/EnableTotpUseCase.js';
import { VerifyTotpUseCase } from '../../application/auth/use-cases/VerifyTotpUseCase.js';
import { RefreshTokenUseCase } from '../../application/auth/use-cases/RefreshTokenUseCase.js';
import { LogoutUseCase } from '../../application/auth/use-cases/LogoutUseCase.js';
import { GetCurrentUserUseCase } from '../../application/auth/use-cases/GetCurrentUserUseCase.js';
import { UpdateLocalePreferenceUseCase } from '../../application/auth/use-cases/UpdateLocalePreferenceUseCase.js';
import { CreateHouseholdUseCase } from '../../application/auth/use-cases/CreateHouseholdUseCase.js';
import { InviteToHouseholdUseCase } from '../../application/auth/use-cases/InviteToHouseholdUseCase.js';
import { AcceptInviteUseCase } from '../../application/auth/use-cases/AcceptInviteUseCase.js';
import { ResendHouseholdInviteUseCase } from '../../application/auth/use-cases/ResendHouseholdInviteUseCase.js';
import { RevokeHouseholdInviteUseCase } from '../../application/auth/use-cases/RevokeHouseholdInviteUseCase.js';
import { ListHouseholdInvitesUseCase } from '../../application/auth/use-cases/ListHouseholdInvitesUseCase.js';
import { ListHouseholdMembersUseCase } from '../../application/auth/use-cases/ListHouseholdMembersUseCase.js';
import { EmailVerificationMailer } from '../../application/auth/services/EmailVerificationMailer.js';
import { VerifyEmailUseCase } from '../../application/auth/use-cases/VerifyEmailUseCase.js';
import { ResendEmailVerificationUseCase } from '../../application/auth/use-cases/ResendEmailVerificationUseCase.js';
import {
  GetHouseholdNotificationSettingsUseCase,
  UpdateHouseholdNotificationSettingsUseCase,
} from '../../application/auth/use-cases/HouseholdNotificationSettingsUseCases.js';
import { DrizzleOverBudgetThresholdRepository } from '../../infrastructure/notifications/DrizzleOverBudgetThresholdRepository.js';
import { HouseholdAccess } from '../../application/auth/services/HouseholdAccess.js';
import { HouseholdInviteMailer } from '../../application/auth/services/HouseholdInviteMailer.js';
import { GetHouseholdExportStatusUseCase } from '../../application/auth/use-cases/GetHouseholdExportStatusUseCase.js';
import { ExportHouseholdDataUseCase } from '../../application/auth/use-cases/ExportHouseholdDataUseCase.js';
import { DeleteHouseholdUseCase } from '../../application/auth/use-cases/DeleteHouseholdUseCase.js';
import { GetUserProfileUseCase } from '../../application/auth/use-cases/GetUserProfileUseCase.js';
import { UpdateUserProfileUseCase } from '../../application/auth/use-cases/UpdateUserProfileUseCase.js';
import { DrizzleUserProfileRepository } from '../../infrastructure/auth/DrizzleUserProfileRepository.js';

@Module({
  imports: [
    AuthModule,
    NotificationsModule,
    OverBudgetModule,
    // Per-IP and per-account limits on the credential endpoints, counted in Redis (audit H4).
    ThrottlerModule.forRootAsync({
      imports: [AuthModule],
      inject: [REDIS_CLIENT],
      useFactory: (redis: Redis) => buildThrottlerOptions(redis),
    }),
  ],
  controllers: [AuthController, UsersController, HouseholdsController],
  providers: [
    JwtAuthGuard,
    TotpStepUpGuard,
    {
      provide: TotpAuthenticator,
      inject: [
        DrizzleTotpSecretRepository,
        OtplibTotpVerifier,
        EnvKekEncryption,
        RedisTotpStepUpStore,
      ],
      useFactory: (
        totpSecretRepo: DrizzleTotpSecretRepository,
        totpVerifier: OtplibTotpVerifier,
        encryption: EnvKekEncryption,
        stepUpStore: RedisTotpStepUpStore,
      ) => new TotpAuthenticator(totpSecretRepo, totpVerifier, encryption, stepUpStore),
    },
    {
      provide: LoginPolicy,
      inject: [
        TotpAuthenticator,
        DrizzleHouseholdRepository,
        JwtAccessTokenIssuerAdapter,
        RedisRefreshTokenStore,
        RedisFailedAttemptCounter,
      ],
      useFactory: (
        totp: TotpAuthenticator,
        householdRepo: DrizzleHouseholdRepository,
        jwtIssuer: JwtAccessTokenIssuerAdapter,
        refreshTokenStore: RedisRefreshTokenStore,
        attemptCounter: RedisFailedAttemptCounter,
      ) => new LoginPolicy(totp, householdRepo, jwtIssuer, refreshTokenStore, attemptCounter),
    },
    AppConfigAdapter,
    {
      provide: GoogleSigninChallengeUseCase,
      inject: [APP_CONFIG, RedisGoogleNonceStore],
      useFactory: (config: AppConfig, nonceStore: RedisGoogleNonceStore) =>
        new GoogleSigninChallengeUseCase(config.googleClientId, nonceStore),
    },
    // Google's signing keys; integration tests replace it with a local key set.
    {
      provide: GOOGLE_JWKS,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => googleRemoteKeys(config.googleJwksUrl),
    },
    {
      provide: LoginWithGoogleUseCase,
      inject: [
        APP_CONFIG,
        GOOGLE_JWKS,
        RedisGoogleNonceStore,
        DrizzleUserRepository,
        DrizzleUserRegistrationRepository,
        DrizzleAuthMethodRepository,
        LoginPolicy,
      ],
      useFactory: (
        config: AppConfig,
        keys: JWTVerifyGetKey,
        nonceStore: RedisGoogleNonceStore,
        userRepo: DrizzleUserRepository,
        registrationRepo: DrizzleUserRegistrationRepository,
        authMethodRepo: DrizzleAuthMethodRepository,
        loginPolicy: LoginPolicy,
      ) =>
        new LoginWithGoogleUseCase(
          config.googleClientId,
          buildGoogleVerifier(config.googleClientId, keys),
          nonceStore,
          userRepo,
          registrationRepo,
          authMethodRepo,
          loginPolicy,
        ),
    },
    {
      provide: EmailVerificationMailer,
      inject: [
        DrizzleEmailVerificationTokenRepository,
        BullMQNotificationDispatchQueue,
        AppConfigAdapter,
      ],
      useFactory: (
        tokenRepo: DrizzleEmailVerificationTokenRepository,
        dispatchQueue: BullMQNotificationDispatchQueue,
        config: AppConfigAdapter,
      ) => new EmailVerificationMailer(tokenRepo, dispatchQueue, config),
    },
    {
      provide: RegisterUserUseCase,
      inject: [
        DrizzleUserRepository,
        DrizzleUserRegistrationRepository,
        Argon2PasswordHashing,
        EmailVerificationMailer,
      ],
      useFactory: (
        userRepo: DrizzleUserRepository,
        registrationRepo: DrizzleUserRegistrationRepository,
        passwordHashing: Argon2PasswordHashing,
        mailer: EmailVerificationMailer,
      ) => new RegisterUserUseCase(userRepo, registrationRepo, passwordHashing, mailer),
    },
    {
      provide: VerifyEmailUseCase,
      inject: [
        DrizzleEmailVerificationTokenRepository,
        DrizzleUserRepository,
        Argon2PasswordHashing,
      ],
      useFactory: (
        tokenRepo: DrizzleEmailVerificationTokenRepository,
        userRepo: DrizzleUserRepository,
        passwordHashing: Argon2PasswordHashing,
      ) => new VerifyEmailUseCase(tokenRepo, userRepo, passwordHashing),
    },
    {
      provide: ResendEmailVerificationUseCase,
      inject: [DrizzleUserRepository, EmailVerificationMailer, RedisFailedAttemptCounter],
      useFactory: (
        userRepo: DrizzleUserRepository,
        mailer: EmailVerificationMailer,
        attemptCounter: RedisFailedAttemptCounter,
      ) => new ResendEmailVerificationUseCase(userRepo, mailer, attemptCounter),
    },
    {
      provide: LoginWithPasswordUseCase,
      inject: [DrizzleUserRepository, Argon2PasswordHashing, LoginPolicy],
      useFactory: (
        userRepo: DrizzleUserRepository,
        passwordHashing: Argon2PasswordHashing,
        loginPolicy: LoginPolicy,
      ) => new LoginWithPasswordUseCase(userRepo, passwordHashing, loginPolicy),
    },
    {
      provide: RequestMagicLinkUseCase,
      inject: [
        DrizzleUserRepository,
        DrizzleMagicLinkTokenRepository,
        NOTIFICATION_OUTBOX,
        AppConfigAdapter,
      ],
      useFactory: (
        userRepo: DrizzleUserRepository,
        magicLinkTokenRepo: DrizzleMagicLinkTokenRepository,
        notificationOutbox: NotificationOutbox,
        config: AppConfigAdapter,
      ) => new RequestMagicLinkUseCase(userRepo, magicLinkTokenRepo, notificationOutbox, config),
    },
    {
      provide: ConsumeMagicLinkUseCase,
      inject: [
        DrizzleMagicLinkTokenRepository,
        DrizzleUserRepository,
        LoginPolicy,
        RedisFailedAttemptCounter,
      ],
      useFactory: (
        magicLinkTokenRepo: DrizzleMagicLinkTokenRepository,
        userRepo: DrizzleUserRepository,
        loginPolicy: LoginPolicy,
        attemptCounter: RedisFailedAttemptCounter,
      ) => new ConsumeMagicLinkUseCase(magicLinkTokenRepo, userRepo, loginPolicy, attemptCounter),
    },
    {
      provide: EnableTotpUseCase,
      inject: [DrizzleUserRepository, TotpAuthenticator],
      useFactory: (userRepo: DrizzleUserRepository, totp: TotpAuthenticator) =>
        new EnableTotpUseCase(userRepo, totp),
    },
    {
      provide: GetTotpStatusUseCase,
      inject: [TotpAuthenticator],
      useFactory: (totp: TotpAuthenticator) => new GetTotpStatusUseCase(totp),
    },
    {
      provide: VerifyTotpUseCase,
      inject: [TotpAuthenticator],
      useFactory: (totp: TotpAuthenticator) => new VerifyTotpUseCase(totp),
    },
    {
      provide: RefreshTokenUseCase,
      inject: [
        DrizzleUserRepository,
        DrizzleHouseholdRepository,
        JwtAccessTokenIssuerAdapter,
        RedisRefreshTokenStore,
      ],
      useFactory: (
        userRepo: DrizzleUserRepository,
        householdRepo: DrizzleHouseholdRepository,
        jwtIssuer: JwtAccessTokenIssuerAdapter,
        refreshTokenStore: RedisRefreshTokenStore,
      ) => new RefreshTokenUseCase(userRepo, householdRepo, jwtIssuer, refreshTokenStore),
    },
    {
      provide: LogoutUseCase,
      inject: [RedisRefreshTokenStore],
      useFactory: (refreshTokenStore: RedisRefreshTokenStore) =>
        new LogoutUseCase(refreshTokenStore),
    },
    {
      provide: GetCurrentUserUseCase,
      inject: [DrizzleUserRepository],
      useFactory: (userRepo: DrizzleUserRepository) => new GetCurrentUserUseCase(userRepo),
    },
    {
      provide: UpdateLocalePreferenceUseCase,
      inject: [DrizzleUserRepository],
      useFactory: (userRepo: DrizzleUserRepository) => new UpdateLocalePreferenceUseCase(userRepo),
    },
    {
      provide: GetUserProfileUseCase,
      inject: [DrizzleUserProfileRepository],
      useFactory: (profileRepo: DrizzleUserProfileRepository) =>
        new GetUserProfileUseCase(profileRepo),
    },
    {
      provide: UpdateUserProfileUseCase,
      inject: [DrizzleUserProfileRepository],
      useFactory: (profileRepo: DrizzleUserProfileRepository) =>
        new UpdateUserProfileUseCase(profileRepo),
    },
    {
      provide: CreateHouseholdUseCase,
      inject: [DrizzleHouseholdRepository, DrizzleUserRepository],
      useFactory: (householdRepo: DrizzleHouseholdRepository, userRepo: DrizzleUserRepository) =>
        new CreateHouseholdUseCase(householdRepo, userRepo),
    },
    {
      provide: HouseholdAccess,
      inject: [DrizzleHouseholdRepository],
      useFactory: (householdRepo: DrizzleHouseholdRepository) => new HouseholdAccess(householdRepo),
    },
    {
      provide: HouseholdInviteMailer,
      inject: [
        DrizzleUserRepository,
        DrizzleHouseholdRepository,
        NOTIFICATION_OUTBOX,
        AppConfigAdapter,
      ],
      useFactory: (
        userRepo: DrizzleUserRepository,
        householdRepo: DrizzleHouseholdRepository,
        outbox: NotificationOutbox,
        config: AppConfigAdapter,
      ) => new HouseholdInviteMailer(userRepo, householdRepo, outbox, config),
    },
    {
      provide: InviteToHouseholdUseCase,
      inject: [
        DrizzleHouseholdRepository,
        DrizzleUserRepository,
        DrizzleHouseholdInviteRepository,
        HouseholdAccess,
        HouseholdInviteMailer,
      ],
      useFactory: (
        householdRepo: DrizzleHouseholdRepository,
        userRepo: DrizzleUserRepository,
        inviteRepo: DrizzleHouseholdInviteRepository,
        access: HouseholdAccess,
        mailer: HouseholdInviteMailer,
      ) => new InviteToHouseholdUseCase(householdRepo, userRepo, inviteRepo, access, mailer),
    },
    {
      provide: ResendHouseholdInviteUseCase,
      inject: [
        DrizzleUserRepository,
        DrizzleHouseholdInviteRepository,
        HouseholdAccess,
        HouseholdInviteMailer,
      ],
      useFactory: (
        userRepo: DrizzleUserRepository,
        inviteRepo: DrizzleHouseholdInviteRepository,
        access: HouseholdAccess,
        mailer: HouseholdInviteMailer,
      ) => new ResendHouseholdInviteUseCase(userRepo, inviteRepo, access, mailer),
    },
    {
      provide: RevokeHouseholdInviteUseCase,
      inject: [DrizzleHouseholdInviteRepository, HouseholdAccess],
      useFactory: (inviteRepo: DrizzleHouseholdInviteRepository, access: HouseholdAccess) =>
        new RevokeHouseholdInviteUseCase(inviteRepo, access),
    },
    {
      provide: ListHouseholdInvitesUseCase,
      inject: [DrizzleHouseholdInviteRepository, HouseholdAccess],
      useFactory: (inviteRepo: DrizzleHouseholdInviteRepository, access: HouseholdAccess) =>
        new ListHouseholdInvitesUseCase(inviteRepo, access),
    },
    {
      provide: GetHouseholdNotificationSettingsUseCase,
      inject: [DrizzleOverBudgetThresholdRepository, HouseholdAccess],
      useFactory: (thresholds: DrizzleOverBudgetThresholdRepository, access: HouseholdAccess) =>
        new GetHouseholdNotificationSettingsUseCase(thresholds, access),
    },
    {
      provide: UpdateHouseholdNotificationSettingsUseCase,
      inject: [DrizzleOverBudgetThresholdRepository, HouseholdAccess, EvaluateOverBudgetUseCase],
      useFactory: (
        thresholds: DrizzleOverBudgetThresholdRepository,
        access: HouseholdAccess,
        overBudget: EvaluateOverBudgetUseCase,
      ) => new UpdateHouseholdNotificationSettingsUseCase(thresholds, access, overBudget),
    },
    {
      provide: ListHouseholdMembersUseCase,
      inject: [DrizzleHouseholdRepository, HouseholdAccess],
      useFactory: (householdRepo: DrizzleHouseholdRepository, access: HouseholdAccess) =>
        new ListHouseholdMembersUseCase(householdRepo, access),
    },
    {
      provide: AcceptInviteUseCase,
      inject: [
        DrizzleHouseholdRepository,
        DrizzleUserRepository,
        DrizzleHouseholdInviteRepository,
        JwtAccessTokenIssuerAdapter,
      ],
      useFactory: (
        householdRepo: DrizzleHouseholdRepository,
        userRepo: DrizzleUserRepository,
        inviteRepo: DrizzleHouseholdInviteRepository,
        jwtIssuer: JwtAccessTokenIssuerAdapter,
      ) => new AcceptInviteUseCase(householdRepo, userRepo, inviteRepo, jwtIssuer),
    },
    {
      provide: ExportHouseholdDataUseCase,
      inject: [DrizzleHouseholdExportRepository, DeferredHouseholdExportQueue],
      useFactory: (
        exportRepo: DrizzleHouseholdExportRepository,
        exportQueue: DeferredHouseholdExportQueue,
      ) => new ExportHouseholdDataUseCase(exportRepo, exportQueue),
    },
    {
      provide: GetHouseholdExportStatusUseCase,
      inject: [DrizzleHouseholdExportRepository],
      useFactory: (exportRepo: DrizzleHouseholdExportRepository) =>
        new GetHouseholdExportStatusUseCase(exportRepo),
    },
    {
      provide: DeleteHouseholdUseCase,
      inject: [DrizzleHouseholdRepository],
      useFactory: (householdRepo: DrizzleHouseholdRepository) =>
        new DeleteHouseholdUseCase(householdRepo),
    },
  ],
})
export class AuthPresentationModule {}

/** Google sign-in off: a verifier that is never reached (the use case checks the config first). */
function buildGoogleVerifier(
  clientId: string | null,
  keys: JWTVerifyGetKey,
): GoogleIdentityVerifier {
  if (clientId === null) {
    return {
      verify: () => Promise.reject(new GoogleSigninNotConfiguredError()),
    };
  }

  return new JoseGoogleIdentityVerifier(clientId, keys);
}
