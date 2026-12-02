import { noopOverBudgetEvaluator } from '../../../test/doubles/NoopOverBudgetEvaluator.js';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createMock } from '@golevelup/ts-vitest';
import { ThrottlerModule } from '@nestjs/throttler';
import type { Provider } from '@nestjs/common';
import { HouseholdId, UserId, HouseholdInviteId } from '@power-budget/core';
import { EncryptedString } from '@power-budget/core';
import type {
  HouseholdRepository,
  TotpSecretRepository,
  TotpStepUpStore,
} from '../../../domain/auth/ports.js';
import type { Household, HouseholdMembership, TotpSecret } from '../../../domain/auth/entities.js';
import { RedisTotpStepUpStore } from '../../../infrastructure/auth/RedisTotpStepUpStore.js';
import { DrizzleTotpSecretRepository } from '../../../infrastructure/auth/DrizzleTotpSecretRepository.js';
import { HouseholdsController } from '../HouseholdsController.js';
import { CreateHouseholdUseCase } from '../../../application/auth/use-cases/CreateHouseholdUseCase.js';
import { InviteToHouseholdUseCase } from '../../../application/auth/use-cases/InviteToHouseholdUseCase.js';
import { AcceptInviteUseCase } from '../../../application/auth/use-cases/AcceptInviteUseCase.js';
import { ExportHouseholdDataUseCase } from '../../../application/auth/use-cases/ExportHouseholdDataUseCase.js';
import { GetHouseholdExportStatusUseCase } from '../../../application/auth/use-cases/GetHouseholdExportStatusUseCase.js';
import { DeleteHouseholdUseCase } from '../../../application/auth/use-cases/DeleteHouseholdUseCase.js';
import { ResendHouseholdInviteUseCase } from '../../../application/auth/use-cases/ResendHouseholdInviteUseCase.js';
import { RevokeHouseholdInviteUseCase } from '../../../application/auth/use-cases/RevokeHouseholdInviteUseCase.js';
import { ListHouseholdInvitesUseCase } from '../../../application/auth/use-cases/ListHouseholdInvitesUseCase.js';
import { ListHouseholdMembersUseCase } from '../../../application/auth/use-cases/ListHouseholdMembersUseCase.js';
import type { HouseholdInviteView } from '../../../application/auth/use-cases/HouseholdInviteView.js';
import { HouseholdAccess } from '../../../application/auth/services/HouseholdAccess.js';
import {
  GetHouseholdNotificationSettingsUseCase,
  UpdateHouseholdNotificationSettingsUseCase,
} from '../../../application/auth/use-cases/HouseholdNotificationSettingsUseCases.js';
import type { OverBudgetThresholdRepository } from '../../../domain/notifications/ports.js';
import { AUTH_THROTTLERS } from '../throttling.js';
import {
  EmailMismatchError,
  HouseholdFullError,
  HouseholdNotEmptyError,
  HouseholdNotFoundError,
  HouseholdOwnerRequiredError,
  InviteExpiredError,
  InviteNotFoundError,
} from '../../../domain/auth/errors.js';
import {
  bearerFor,
  createHttpTestApp,
  type HttpTestApp,
} from '../../../test/http/createHttpTestApp.js';

const ALICE = UserId.of('01900000-0000-7000-8000-00000000000a');
const ALICE_HOUSEHOLD = HouseholdId.of('01900000-0000-7000-8000-0000000000a1');
const BOB_HOUSEHOLD = HouseholdId.of('01900000-0000-7000-8000-0000000000b1');

const INVITE_ID = HouseholdInviteId.of('01900000-0000-7000-8000-0000000000c1');

interface InviteUseCaseMocks {
  readonly invite: ReturnType<typeof createMock<InviteToHouseholdUseCase>>;
  readonly accept: ReturnType<typeof createMock<AcceptInviteUseCase>>;
  readonly resend: ReturnType<typeof createMock<ResendHouseholdInviteUseCase>>;
  readonly revoke: ReturnType<typeof createMock<RevokeHouseholdInviteUseCase>>;
  readonly list: ReturnType<typeof createMock<ListHouseholdInvitesUseCase>>;
  readonly members: ReturnType<typeof createMock<ListHouseholdMembersUseCase>>;
}

function makeInviteMocks(): InviteUseCaseMocks {
  return {
    invite: createMock<InviteToHouseholdUseCase>(),
    accept: createMock<AcceptInviteUseCase>(),
    resend: createMock<ResendHouseholdInviteUseCase>(),
    revoke: createMock<RevokeHouseholdInviteUseCase>(),
    list: createMock<ListHouseholdInvitesUseCase>(),
    members: createMock<ListHouseholdMembersUseCase>(),
  };
}

function inviteProviders(mocks: InviteUseCaseMocks): Provider[] {
  return [
    { provide: InviteToHouseholdUseCase, useValue: mocks.invite },
    { provide: AcceptInviteUseCase, useValue: mocks.accept },
    { provide: ResendHouseholdInviteUseCase, useValue: mocks.resend },
    { provide: RevokeHouseholdInviteUseCase, useValue: mocks.revoke },
    { provide: ListHouseholdInvitesUseCase, useValue: mocks.list },
    { provide: ListHouseholdMembersUseCase, useValue: mocks.members },
    {
      provide: GetHouseholdNotificationSettingsUseCase,
      useValue: createMock<GetHouseholdNotificationSettingsUseCase>(),
    },
    {
      provide: UpdateHouseholdNotificationSettingsUseCase,
      useValue: createMock<UpdateHouseholdNotificationSettingsUseCase>(),
    },
  ];
}

function makeHousehold(id: HouseholdId): Household {
  return { id, name: 'household', baseCurrency: 'PLN', createdAt: new Date() };
}

function makeTotpSecret(): TotpSecret {
  return {
    userId: ALICE,
    encryptedSecret: EncryptedString.of('env-v1:aes-256-gcm:iv:ct:tag'),
    enrolledAt: new Date(),
    verifiedAt: new Date(),
    lastUsedTimeStep: 1,
    pendingEncryptedSecret: null,
  };
}

function makeMembership(role: 'owner' | 'member'): HouseholdMembership {
  return { householdId: ALICE_HOUSEHOLD, userId: ALICE, role, joinedAt: new Date() };
}

describe('DELETE /households/:id (HTTP)', () => {
  let app: HttpTestApp;
  let householdRepo: ReturnType<typeof createMock<HouseholdRepository>>;
  let stepUpStore: ReturnType<typeof createMock<TotpStepUpStore>>;
  let totpSecretRepo: ReturnType<typeof createMock<TotpSecretRepository>>;

  beforeEach(async () => {
    householdRepo = createMock<HouseholdRepository>();
    stepUpStore = createMock<TotpStepUpStore>();
    stepUpStore.isRecent.mockResolvedValue(true);
    totpSecretRepo = createMock<TotpSecretRepository>();
    totpSecretRepo.findByUser.mockResolvedValue(makeTotpSecret());
    householdRepo.findById.mockImplementation(async (id: HouseholdId) => makeHousehold(id));
    householdRepo.scheduleDelete.mockResolvedValue(undefined);
    app = await createHttpTestApp({
      controllers: [HouseholdsController],
      providers: [
        { provide: CreateHouseholdUseCase, useValue: createMock<CreateHouseholdUseCase>() },
        ...inviteProviders(makeInviteMocks()),
        { provide: ExportHouseholdDataUseCase, useValue: createMock<ExportHouseholdDataUseCase>() },
        {
          provide: GetHouseholdExportStatusUseCase,
          useValue: createMock<GetHouseholdExportStatusUseCase>(),
        },
        { provide: DeleteHouseholdUseCase, useValue: new DeleteHouseholdUseCase(householdRepo) },
        { provide: RedisTotpStepUpStore, useValue: stepUpStore },
        { provide: DrizzleTotpSecretRepository, useValue: totpSecretRepo },
      ],
      imports: [ThrottlerModule.forRoot({ throttlers: [...AUTH_THROTTLERS] })],
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it('returns 404 and schedules nothing for a household the caller does not belong to', async () => {
    householdRepo.findMembership.mockResolvedValue(null);

    const res = await app.inject({
      method: 'DELETE',
      url: `/households/${BOB_HOUSEHOLD}`,
      headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
    });

    expect(res.statusCode).toBe(404);
    expect(householdRepo.scheduleDelete).not.toHaveBeenCalled();
  });

  it('returns 403 when a non-owner member deletes their own household', async () => {
    householdRepo.findMembership.mockResolvedValue(makeMembership('member'));

    const res = await app.inject({
      method: 'DELETE',
      url: `/households/${ALICE_HOUSEHOLD}`,
      headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
    });

    expect(res.statusCode).toBe(403);
    expect(householdRepo.scheduleDelete).not.toHaveBeenCalled();
  });

  it('returns 202 and schedules deletion when the owner deletes their own household', async () => {
    householdRepo.findMembership.mockResolvedValue(makeMembership('owner'));

    const res = await app.inject({
      method: 'DELETE',
      url: `/households/${ALICE_HOUSEHOLD}`,
      headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
    });

    expect(res.statusCode).toBe(202);
    expect(householdRepo.findMembership).toHaveBeenCalledWith(ALICE_HOUSEHOLD, ALICE);
    expect(householdRepo.scheduleDelete).toHaveBeenCalledOnce();
    expect(householdRepo.scheduleDelete.mock.calls[0]?.[0]).toBe(ALICE_HOUSEHOLD);
  });

  it('returns 403 requires_totp and schedules nothing without a recent TOTP step-up', async () => {
    householdRepo.findMembership.mockResolvedValue(makeMembership('owner'));
    stepUpStore.isRecent.mockResolvedValue(false);

    const res = await app.inject({
      method: 'DELETE',
      url: `/households/${ALICE_HOUSEHOLD}`,
      headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'requires_totp' });
    expect(stepUpStore.isRecent).toHaveBeenCalledWith(ALICE);
    expect(householdRepo.scheduleDelete).not.toHaveBeenCalled();
  });

  it('returns 403 requires_totp_enrollment for an owner without TOTP', async () => {
    householdRepo.findMembership.mockResolvedValue(makeMembership('owner'));
    stepUpStore.isRecent.mockResolvedValue(false);
    totpSecretRepo.findByUser.mockResolvedValue(null);

    const res = await app.inject({
      method: 'DELETE',
      url: `/households/${ALICE_HOUSEHOLD}`,
      headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'requires_totp_enrollment' });
    expect(householdRepo.scheduleDelete).not.toHaveBeenCalled();
  });
});

describe('GET /households/export/status (HTTP)', () => {
  let app: HttpTestApp;
  let statusUseCase: ReturnType<typeof createMock<GetHouseholdExportStatusUseCase>>;

  beforeEach(async () => {
    statusUseCase = createMock<GetHouseholdExportStatusUseCase>();
    app = await createHttpTestApp({
      controllers: [HouseholdsController],
      providers: [
        { provide: CreateHouseholdUseCase, useValue: createMock<CreateHouseholdUseCase>() },
        ...inviteProviders(makeInviteMocks()),
        { provide: ExportHouseholdDataUseCase, useValue: createMock<ExportHouseholdDataUseCase>() },
        { provide: GetHouseholdExportStatusUseCase, useValue: statusUseCase },
        { provide: DeleteHouseholdUseCase, useValue: createMock<DeleteHouseholdUseCase>() },
        { provide: RedisTotpStepUpStore, useValue: createMock<TotpStepUpStore>() },
        { provide: DrizzleTotpSecretRepository, useValue: createMock<TotpSecretRepository>() },
      ],
      imports: [ThrottlerModule.forRoot({ throttlers: [...AUTH_THROTTLERS] })],
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it('returns the status and download url of the latest export', async () => {
    statusUseCase.execute.mockResolvedValue({
      status: 'ready',
      url: 'https://dl.example/x',
      expiresAt: new Date('2026-10-23T12:00:00Z'),
    });

    const res = await app.inject({
      method: 'GET',
      url: '/households/export/status',
      headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      status: 'ready',
      url: 'https://dl.example/x',
      expiresAt: '2026-10-23T12:00:00.000Z',
    });
    expect(statusUseCase.execute).toHaveBeenCalledWith({ householdId: ALICE_HOUSEHOLD });
  });

  it('returns 404 when no export was requested', async () => {
    statusUseCase.execute.mockResolvedValue(null);

    const res = await app.inject({
      method: 'GET',
      url: '/households/export/status',
      headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
    });

    expect(res.statusCode).toBe(404);
  });

  it('returns 403 without a household', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/households/export/status',
      headers: { authorization: bearerFor(ALICE, null) },
    });

    expect(res.statusCode).toBe(403);
    expect(statusUseCase.execute).not.toHaveBeenCalled();
  });

  it('returns 401 without a token', async () => {
    const res = await app.inject({ method: 'GET', url: '/households/export/status' });

    expect(res.statusCode).toBe(401);
  });
});

describe('household invite endpoints (HTTP)', () => {
  const VIEW: HouseholdInviteView = {
    id: INVITE_ID,
    email: 'bob@example.com',
    status: 'pending',
    expiresAt: new Date('2026-10-28T12:00:00Z'),
    createdAt: new Date('2026-10-21T12:00:00Z'),
  };
  const VIEW_JSON = {
    id: INVITE_ID,
    email: 'bob@example.com',
    status: 'pending',
    expiresAt: '2026-10-28T12:00:00.000Z',
    createdAt: '2026-10-21T12:00:00.000Z',
  };
  let app: HttpTestApp;
  let mocks: InviteUseCaseMocks;

  beforeEach(async () => {
    mocks = makeInviteMocks();
    app = await createHttpTestApp({
      controllers: [HouseholdsController],
      providers: [
        { provide: CreateHouseholdUseCase, useValue: createMock<CreateHouseholdUseCase>() },
        ...inviteProviders(mocks),
        { provide: ExportHouseholdDataUseCase, useValue: createMock<ExportHouseholdDataUseCase>() },
        {
          provide: GetHouseholdExportStatusUseCase,
          useValue: createMock<GetHouseholdExportStatusUseCase>(),
        },
        { provide: DeleteHouseholdUseCase, useValue: createMock<DeleteHouseholdUseCase>() },
        { provide: RedisTotpStepUpStore, useValue: createMock<TotpStepUpStore>() },
        { provide: DrizzleTotpSecretRepository, useValue: createMock<TotpSecretRepository>() },
      ],
      imports: [ThrottlerModule.forRoot({ throttlers: [...AUTH_THROTTLERS] })],
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it('POST /households/invites returns 201 with the invite and no token', async () => {
    mocks.invite.execute.mockResolvedValue(VIEW);

    const res = await app.inject({
      method: 'POST',
      url: '/households/invites',
      headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
      payload: { email: 'bob@example.com' },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual(VIEW_JSON);
    expect(mocks.invite.execute).toHaveBeenCalledWith({
      inviterUserId: ALICE,
      inviteeEmail: 'bob@example.com',
      householdId: ALICE_HOUSEHOLD,
    });
  });

  it('POST /households/invites answers 403 household_owner_required without a household', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/households/invites',
      headers: { authorization: bearerFor(ALICE, null) },
      payload: { email: 'bob@example.com' },
    });

    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'household_owner_required' });
    expect(mocks.invite.execute).not.toHaveBeenCalled();
  });

  it.each([
    [new HouseholdOwnerRequiredError(), 403, 'household_owner_required'],
    [new HouseholdFullError(), 409, 'household_full'],
  ])('POST /households/invites maps %s', async (error, status, code) => {
    mocks.invite.execute.mockRejectedValue(error);

    const res = await app.inject({
      method: 'POST',
      url: '/households/invites',
      headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
      payload: { email: 'bob@example.com' },
    });

    expect(res.statusCode).toBe(status);
    expect(res.json()).toMatchObject({ code });
  });

  it('GET /households/invites lists the open invites', async () => {
    mocks.list.execute.mockResolvedValue([VIEW]);

    const res = await app.inject({
      method: 'GET',
      url: '/households/invites',
      headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([VIEW_JSON]);
    expect(mocks.list.execute).toHaveBeenCalledWith({
      userId: ALICE,
      householdId: ALICE_HOUSEHOLD,
    });
  });

  it('GET /households/members lists the members with their role', async () => {
    mocks.members.execute.mockResolvedValue([
      {
        userId: ALICE,
        email: 'alice@example.com',
        displayName: 'Alice',
        role: 'owner',
        joinedAt: new Date('2026-10-01T10:00:00Z'),
      },
    ]);

    const res = await app.inject({
      method: 'GET',
      url: '/households/members',
      headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      {
        userId: ALICE,
        email: 'alice@example.com',
        displayName: 'Alice',
        role: 'owner',
        joinedAt: '2026-10-01T10:00:00.000Z',
      },
    ]);
    expect(mocks.members.execute).toHaveBeenCalledWith({
      userId: ALICE,
      householdId: ALICE_HOUSEHOLD,
    });
  });

  it('GET /households/members answers 404 household_not_found for a non-member', async () => {
    mocks.members.execute.mockRejectedValue(new HouseholdNotFoundError());

    const res = await app.inject({
      method: 'GET',
      url: '/households/members',
      headers: { authorization: bearerFor(ALICE, BOB_HOUSEHOLD) },
    });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'household_not_found' });
  });

  it('POST /households/invites/accept returns the joined household and a new access token', async () => {
    mocks.accept.execute.mockResolvedValue({ householdId: BOB_HOUSEHOLD, accessToken: 'jwt' });

    const res = await app.inject({
      method: 'POST',
      url: '/households/invites/accept',
      headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
      payload: { token: 'raw-token' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ householdId: BOB_HOUSEHOLD, accessToken: 'jwt' });
    expect(mocks.accept.execute).toHaveBeenCalledWith({
      token: 'raw-token',
      acceptingUserId: ALICE,
    });
  });

  it.each([
    [new InviteNotFoundError(), 404, 'invite_not_found'],
    [new InviteExpiredError(), 410, 'invite_expired'],
    [new EmailMismatchError(), 403, 'email_mismatch'],
    [new HouseholdNotEmptyError(), 409, 'household_not_empty'],
  ])('POST /households/invites/accept maps %s', async (error, status, code) => {
    mocks.accept.execute.mockRejectedValue(error);

    const res = await app.inject({
      method: 'POST',
      url: '/households/invites/accept',
      headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
      payload: { token: 'raw-token' },
    });

    expect(res.statusCode).toBe(status);
    expect(res.json()).toMatchObject({ code });
  });

  it('POST /households/invites/:id/resend returns the rotated invite', async () => {
    mocks.resend.execute.mockResolvedValue(VIEW);

    const res = await app.inject({
      method: 'POST',
      url: `/households/invites/${INVITE_ID}/resend`,
      headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(VIEW_JSON);
    expect(mocks.resend.execute).toHaveBeenCalledWith({
      userId: ALICE,
      householdId: ALICE_HOUSEHOLD,
      inviteId: INVITE_ID,
    });
  });

  it('DELETE /households/invites/:id revokes and answers 204', async () => {
    mocks.revoke.execute.mockResolvedValue(undefined);

    const res = await app.inject({
      method: 'DELETE',
      url: `/households/invites/${INVITE_ID}`,
      headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
    });

    expect(res.statusCode).toBe(204);
    expect(mocks.revoke.execute).toHaveBeenCalledWith({
      userId: ALICE,
      householdId: ALICE_HOUSEHOLD,
      inviteId: INVITE_ID,
    });
  });

  it('DELETE /households/invites/:id answers 400 for an id that is not a uuid', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: '/households/invites/not-a-uuid',
      headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
    });

    expect(res.statusCode).toBe(400);
    expect(mocks.revoke.execute).not.toHaveBeenCalled();
  });

  it.each([
    ['POST', '/resend'],
    ['DELETE', ''],
  ] as const)(
    '%s /households/invites/:id%s answers 404 for a well-formed non-v7 uuid',
    async (method, suffix) => {
      const V4_ID = '3b241101-e2bb-4255-8caf-4136c566a962';
      mocks.resend.execute.mockRejectedValue(new InviteNotFoundError());
      mocks.revoke.execute.mockRejectedValue(new InviteNotFoundError());

      const res = await app.inject({
        method,
        url: `/households/invites/${V4_ID}${suffix}`,
        headers: { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) },
      });

      expect(res.statusCode).toBe(404);
    },
  );
});

describe('household notification settings endpoints (HTTP, REQ-003B)', () => {
  let app: HttpTestApp;
  let householdRepo: ReturnType<typeof createMock<HouseholdRepository>>;
  let thresholds: ReturnType<typeof createMock<OverBudgetThresholdRepository>>;
  const headers = { authorization: bearerFor(ALICE, ALICE_HOUSEHOLD) };

  beforeEach(async () => {
    householdRepo = createMock<HouseholdRepository>();
    householdRepo.findMembership.mockResolvedValue(makeMembership('owner'));
    thresholds = createMock<OverBudgetThresholdRepository>();
    thresholds.find.mockResolvedValue([80, 100]);
    const access = new HouseholdAccess(householdRepo);
    app = await createHttpTestApp({
      controllers: [HouseholdsController],
      providers: [
        { provide: CreateHouseholdUseCase, useValue: createMock<CreateHouseholdUseCase>() },
        ...inviteProviders(makeInviteMocks()).filter(
          (provider) => !('provide' in provider) || !isSettingsToken(provider.provide),
        ),
        { provide: ExportHouseholdDataUseCase, useValue: createMock<ExportHouseholdDataUseCase>() },
        {
          provide: GetHouseholdExportStatusUseCase,
          useValue: createMock<GetHouseholdExportStatusUseCase>(),
        },
        { provide: DeleteHouseholdUseCase, useValue: createMock<DeleteHouseholdUseCase>() },
        {
          provide: GetHouseholdNotificationSettingsUseCase,
          useValue: new GetHouseholdNotificationSettingsUseCase(thresholds, access),
        },
        {
          provide: UpdateHouseholdNotificationSettingsUseCase,
          useValue: new UpdateHouseholdNotificationSettingsUseCase(
            thresholds,
            access,
            noopOverBudgetEvaluator,
          ),
        },
        { provide: RedisTotpStepUpStore, useValue: createMock<TotpStepUpStore>() },
        { provide: DrizzleTotpSecretRepository, useValue: createMock<TotpSecretRepository>() },
      ],
      imports: [ThrottlerModule.forRoot({ throttlers: [...AUTH_THROTTLERS] })],
    });
  });

  afterEach(async () => {
    await app.close();
  });

  it('GET returns the stored thresholds to the owner', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/households/notification-settings',
      headers,
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ overBudgetThresholds: [80, 100] });
    expect(thresholds.find).toHaveBeenCalledWith(ALICE_HOUSEHOLD);
  });

  it('PUT saves the sorted list for the caller household only', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/households/notification-settings',
      headers,
      payload: { overBudgetThresholds: [120, 50] },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ overBudgetThresholds: [50, 120] });
    expect(thresholds.save).toHaveBeenCalledWith(ALICE_HOUSEHOLD, [50, 120]);
  });

  it.each([
    ['empty list', []],
    ['four values', [1, 2, 3, 4]],
    ['zero', [0]],
    ['above 200', [201]],
    ['a fraction', [80.5]],
    ['a string', ['80']],
    ['null', null],
  ])('PUT rejects %s with 422 and saves nothing', async (_name, overBudgetThresholds) => {
    const res = await app.inject({
      method: 'PUT',
      url: '/households/notification-settings',
      headers,
      payload: { overBudgetThresholds },
    });

    expect(res.statusCode).toBe(422);
    expect(thresholds.save).not.toHaveBeenCalled();
  });

  it('PUT rejects duplicates with 422 invalid_over_budget_thresholds and saves nothing', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/households/notification-settings',
      headers,
      payload: { overBudgetThresholds: [80, 80] },
    });

    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ code: 'invalid_over_budget_thresholds' });
    expect(thresholds.save).not.toHaveBeenCalled();
  });

  it('a member gets 403 household_owner_required on GET and PUT and saves nothing', async () => {
    householdRepo.findMembership.mockResolvedValue(makeMembership('member'));

    const read = await app.inject({
      method: 'GET',
      url: '/households/notification-settings',
      headers,
    });
    const write = await app.inject({
      method: 'PUT',
      url: '/households/notification-settings',
      headers,
      payload: { overBudgetThresholds: [10] },
    });

    expect(read.statusCode).toBe(403);
    expect(write.statusCode).toBe(403);
    expect(write.json()).toMatchObject({ code: 'household_owner_required' });
    expect(thresholds.save).not.toHaveBeenCalled();
  });

  it('a caller without a household gets 403 and the lookup never runs for another household', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/households/notification-settings',
      headers: { authorization: bearerFor(ALICE, null) },
    });

    expect(res.statusCode).toBe(403);
    expect(thresholds.find).not.toHaveBeenCalled();
  });

  it('is tenant isolated: the household comes from the token, never from the request', async () => {
    householdRepo.findMembership.mockImplementation(async (householdId) =>
      householdId === ALICE_HOUSEHOLD ? makeMembership('owner') : null,
    );

    const res = await app.inject({
      method: 'PUT',
      url: `/households/notification-settings?householdId=${BOB_HOUSEHOLD}`,
      headers,
      payload: { overBudgetThresholds: [10], householdId: BOB_HOUSEHOLD },
    });

    expect(res.statusCode).toBe(200);
    expect(thresholds.save).toHaveBeenCalledTimes(1);
    expect(thresholds.save).toHaveBeenCalledWith(ALICE_HOUSEHOLD, [10]);
  });
});

function isSettingsToken(token: unknown): boolean {
  return (
    token === GetHouseholdNotificationSettingsUseCase ||
    token === UpdateHouseholdNotificationSettingsUseCase
  );
}
