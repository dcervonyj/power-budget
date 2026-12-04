import React from 'react';
import { IntlProvider } from 'react-intl';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type {
  HouseholdInviteResponseDto,
  HouseholdMemberResponseDto,
  UserProfileDto,
} from '@power-budget/shared-app/contract';
import { ThemeProvider } from '../../../../theme/index.js';
import { MESSAGES } from '../../../../glass/atoms/__tests__/glassTestUtils.js';
import householdEn from '../../../../../../assets/locales/en/household.json';
import householdPl from '../../../../../../assets/locales/pl/household.json';
import { HouseholdScreen } from '../../HouseholdScreen.js';
import { householdStore } from '../../../../../infrastructure/index.js';
import {
  peekPendingInvite,
  rememberInviteFromPath,
} from '../../../../../application/household/pendingInvite.js';
import { http, tokens } from './householdTestDoubles.js';

jest.mock('../../../../../infrastructure/index.js', () => {
  const { HouseholdStore } = jest.requireActual(
    '../../../../../application/household/HouseholdStore.js',
  );
  const { HouseholdsApi } = jest.requireActual('@power-budget/shared-app');
  const doubles = jest.requireActual('./householdTestDoubles.js');

  return {
    householdStore: new HouseholdStore(
      new HouseholdsApi(doubles.http),
      doubles.http,
      doubles.tokens,
    ),
  };
});
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const ME = '01900000-0000-7000-8000-0000000000a1';
const PARTNER = '01900000-0000-7000-8000-0000000000a2';
const HOUSEHOLD = '01900000-0000-7000-8000-0000000000b1';
const INVITE_ID = '01900000-0000-7000-8000-0000000000c1';

const PROFILE = {
  id: ME,
  email: 'anna@example.com',
  displayName: 'Anna',
  householdId: HOUSEHOLD,
} as UserProfileDto;

const OWNER: HouseholdMemberResponseDto = {
  userId: ME,
  email: 'anna@example.com',
  displayName: 'Anna',
  role: 'owner',
  joinedAt: '2026-11-01T10:00:00.000Z',
} as HouseholdMemberResponseDto;
const PARTNER_MEMBER: HouseholdMemberResponseDto = {
  userId: PARTNER,
  email: 'piotr@example.com',
  displayName: '',
  role: 'member',
  joinedAt: '2026-11-02T10:00:00.000Z',
} as HouseholdMemberResponseDto;
const INVITE: HouseholdInviteResponseDto = {
  id: INVITE_ID,
  email: 'piotr@example.com',
  status: 'pending',
  expiresAt: '2026-12-20T10:00:00.000Z',
  createdAt: '2026-12-13T10:00:00.000Z',
};

function ok<T>(data: T): Promise<{ status: number; data: T; headers: Record<string, string> }> {
  return Promise.resolve({ status: 200, data, headers: {} });
}

function apiError(status: number, code: string): Error {
  return Object.assign(new Error(code), { response: { status, data: { code } } });
}

/** Routes the GETs the screen makes to the given fixtures. */
function serve(opts: {
  profile?: UserProfileDto;
  members: HouseholdMemberResponseDto[];
  invites?: HouseholdInviteResponseDto[];
}): void {
  http.get.mockImplementation((url: string) => {
    if (url === '/users/me') {
      return ok(opts.profile ?? PROFILE);
    }
    if (url === '/households/members') {
      return ok(opts.members);
    }
    if (url === '/households/invites') {
      return ok(opts.invites ?? []);
    }

    return Promise.reject(new Error(`unexpected GET ${url}`));
  });
}

function screenTree(token?: string, locale: 'en' | 'pl' = 'en'): React.JSX.Element {
  const route = {
    key: 'k',
    name: 'Household',
    params: token === undefined ? undefined : { token },
  };
  const navigation = {};

  return (
    <ThemeProvider>
      <IntlProvider
        locale={locale}
        messages={{ ...MESSAGES[locale], ...(locale === 'pl' ? householdPl : householdEn) }}
      >
        <HouseholdScreen
          {...({ route, navigation } as unknown as React.ComponentProps<typeof HouseholdScreen>)}
        />
      </IntlProvider>
    </ThemeProvider>
  );
}

async function renderScreen(token?: string, locale: 'en' | 'pl' = 'en') {
  return await render(screenTree(token, locale));
}

beforeEach(() => {
  for (const double of [...Object.values(http), ...Object.values(tokens)]) {
    double.mockReset();
  }
  householdStore.resetSession();
});

describe('HouseholdScreen members and invite (AC1, AC2)', () => {
  it('shows members with name, email and role, and the open invite with resend and revoke', async () => {
    // A one-member household with a pending invite.
    serve({ members: [OWNER], invites: [INVITE] });
    await renderScreen();

    expect(await screen.findByText('Anna (you)')).toBeTruthy();
    expect(screen.getByText('anna@example.com')).toBeTruthy();
    expect(screen.getByText('Owner')).toBeTruthy();
    expect(screen.getByText('piotr@example.com')).toBeTruthy();
    expect(screen.getByText(/Invite pending, valid until/)).toBeTruthy();
    expect(screen.getByLabelText('Resend the invite to piotr@example.com')).toBeTruthy();
    expect(screen.getByLabelText('Revoke the invite to piotr@example.com')).toBeTruthy();
  });

  it('shows a member without a display name by email, with the member role', async () => {
    serve({ members: [OWNER, PARTNER_MEMBER] });
    await renderScreen();

    expect(await screen.findByText('piotr@example.com')).toBeTruthy();
    expect(screen.getByText('Member')).toBeTruthy();
  });

  it('sends an invite with the same API call as web and shows the confirmation', async () => {
    serve({ members: [OWNER] });
    http.post.mockReturnValue(ok(INVITE));
    await renderScreen();

    await fireEvent.changeText(
      await screen.findByLabelText("Partner's email"),
      'piotr@example.com',
    );
    http.get.mockImplementation((url: string) =>
      ok(url === '/households/invites' ? [INVITE] : url === '/users/me' ? PROFILE : [OWNER]),
    );
    await fireEvent.press(screen.getByText('Invite partner'));

    expect(await screen.findByText('Invite sent.')).toBeTruthy();
    expect(http.post).toHaveBeenCalledWith('/households/invites', { email: 'piotr@example.com' });
    expect(await screen.findByText('Send a new invite')).toBeTruthy();
  });

  it('resends and revokes the open invite', async () => {
    serve({ members: [OWNER], invites: [INVITE] });
    http.post.mockReturnValue(ok(INVITE));
    http.delete.mockReturnValue(ok(undefined));
    await renderScreen();

    await fireEvent.press(await screen.findByLabelText('Resend the invite to piotr@example.com'));
    expect(
      await screen.findByText('Invite sent again. The previous link no longer works.'),
    ).toBeTruthy();
    expect(http.post).toHaveBeenCalledWith(`/households/invites/${INVITE_ID}/resend`, {});

    await fireEvent.press(screen.getByLabelText('Revoke the invite to piotr@example.com'));
    expect(await screen.findByText('Invite revoked.')).toBeTruthy();
    expect(http.delete).toHaveBeenCalledWith(`/households/invites/${INVITE_ID}`);
  });

  it('rejects an empty or wrong email without calling the API', async () => {
    serve({ members: [OWNER] });
    await renderScreen();

    await fireEvent.changeText(await screen.findByLabelText("Partner's email"), 'not-an-email');
    await fireEvent.press(screen.getByText('Invite partner'));

    expect(await screen.findByText('Enter a valid email address.')).toBeTruthy();
    expect(http.post).not.toHaveBeenCalled();
  });

  it.each([
    ['household_full', 409, 'Your household already has two members.'],
    ['invite_self', 400, 'You cannot invite yourself.'],
    ['too_many_requests', 429, 'Too many invites. Please wait a little and try again.'],
    ['something_else', 500, 'The invite could not be sent. Please try again.'],
  ])('shows a message for the invite error %s', async (code, status, message) => {
    serve({ members: [OWNER] });
    http.post.mockRejectedValue(apiError(status, code));
    await renderScreen();

    await fireEvent.changeText(
      await screen.findByLabelText("Partner's email"),
      'piotr@example.com',
    );
    await fireEvent.press(screen.getByText('Invite partner'));

    expect(await screen.findByText(message)).toBeTruthy();
  });

  it('shows a clear message and no invite button when the household is full', async () => {
    serve({ members: [OWNER, PARTNER_MEMBER] });
    await renderScreen();

    expect(
      await screen.findByText(
        'Your household already has two members. No more people can be invited.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Invite partner')).toBeNull();
    expect(screen.queryByLabelText("Partner's email")).toBeNull();
    expect(screen.queryByText('Accept invite')).toBeNull();
  });

  it('shows a plain member the full household without reading the invites', async () => {
    serve({ profile: { ...PROFILE, id: PARTNER }, members: [OWNER, PARTNER_MEMBER] });
    await renderScreen();

    expect(await screen.findByText('Member')).toBeTruthy();
    expect(screen.queryByText('Invite partner')).toBeNull();
    expect(http.get).not.toHaveBeenCalledWith('/households/invites');
  });

  it('tells a non-owner that only the owner invites while there is room', async () => {
    serve({ profile: { ...PROFILE, id: PARTNER }, members: [OWNER] });
    await renderScreen();

    expect(await screen.findByText('Only the household owner can invite a partner.')).toBeTruthy();
    expect(screen.queryByText('Invite partner')).toBeNull();
  });
});

describe('HouseholdScreen states (AC4)', () => {
  it('shows a skeleton while loading', async () => {
    http.get.mockReturnValue(new Promise(() => undefined));
    await renderScreen();

    expect(screen.getAllByTestId('skeleton', { hidden: true }).length).toBeGreaterThan(0);
    expect(screen.queryByText('Members')).toBeNull();
    expect(screen.queryByText('The household could not be loaded.')).toBeNull();
  });

  it('shows the empty state when the user has no household', async () => {
    serve({ profile: { ...PROFILE, householdId: null }, members: [] });
    await renderScreen();

    expect(await screen.findByText('You are not in a household yet.')).toBeTruthy();
  });

  it('shows an error with retry on a network failure, then loads', async () => {
    http.get.mockRejectedValue(new Error('Network Error'));
    await renderScreen();

    expect(await screen.findByText('The household could not be loaded.')).toBeTruthy();

    serve({ members: [OWNER, PARTNER_MEMBER] });
    await fireEvent.press(screen.getByText('Retry'));

    expect(await screen.findByText('Anna (you)')).toBeTruthy();
  });

  it('shows an error when the members call fails after the profile loaded', async () => {
    http.get.mockImplementation((url: string) =>
      url === '/users/me' ? ok(PROFILE) : Promise.reject(apiError(500, 'internal')),
    );
    await renderScreen();

    expect(await screen.findByText('The household could not be loaded.')).toBeTruthy();
  });

  it('renders in Polish', async () => {
    serve({ members: [OWNER, PARTNER_MEMBER] });
    await renderScreen(undefined, 'pl');

    expect(await screen.findByText('Członkowie')).toBeTruthy();
    expect(screen.getByText('Anna (Ty)')).toBeTruthy();
  });
});

describe('HouseholdScreen accept invite (AC3)', () => {
  beforeEach(() => {
    serve({ members: [OWNER] });
    tokens.getRefreshToken.mockReturnValue('refresh-1');
    tokens.setAccessToken.mockResolvedValue(true);
  });

  it('accepts the token of a pasted link, swaps in the new access token and reloads', async () => {
    http.post.mockReturnValue(ok({ householdId: HOUSEHOLD, accessToken: 'access-2' }));
    await renderScreen();

    await fireEvent.changeText(
      await screen.findByLabelText('Invite link or code'),
      'https://app.power-budget.com/invite/accept?token=abc%2Fdef',
    );
    await fireEvent.press(screen.getByText('Accept invite'));

    expect(await screen.findByText('You joined the household.')).toBeTruthy();
    expect(http.post).toHaveBeenCalledWith('/households/invites/accept', { token: 'abc/def' });
    expect(tokens.setAccessToken).toHaveBeenCalledWith('access-2');
  });

  it('accepts a bare code', async () => {
    http.post.mockReturnValue(ok({ householdId: HOUSEHOLD, accessToken: 'access-2' }));
    await renderScreen();

    await fireEvent.changeText(await screen.findByLabelText('Invite link or code'), ' tok123 ');
    await fireEvent.press(screen.getByText('Accept invite'));

    await waitFor(() => {
      expect(http.post).toHaveBeenCalledWith('/households/invites/accept', { token: 'tok123' });
    });
  });

  it('prefills the field from the deep link token', async () => {
    await renderScreen('from-link');

    expect((await screen.findByLabelText('Invite link or code')).props.value).toBe('from-link');
  });

  it('asks for a link or code when the field is empty', async () => {
    await renderScreen();

    await fireEvent.press(await screen.findByText('Accept invite'));

    expect(
      await screen.findByText('Paste the link from the invite email, or the invite code.'),
    ).toBeTruthy();
    expect(http.post).not.toHaveBeenCalled();
  });

  it('explains that the partner must accept before plans or banks on household_not_empty', async () => {
    http.post.mockRejectedValue(apiError(409, 'household_not_empty'));
    await renderScreen();

    await fireEvent.changeText(await screen.findByLabelText('Invite link or code'), 'tok123');
    await fireEvent.press(screen.getByText('Accept invite'));

    expect(
      await screen.findByText(/Accept the invite before you create plans or connect banks/),
    ).toBeTruthy();
    expect(tokens.setAccessToken).not.toHaveBeenCalled();
  });

  it.each([
    ['email_mismatch', 'This invite was sent to another email address.'],
    ['invite_not_found', 'This invite is no longer valid.'],
    ['invite_expired', 'This invite has expired. Ask your partner to send it again.'],
    ['invite_already_used', 'This invite has already been used.'],
    ['already_in_household', 'You already share a household with someone.'],
    ['household_full', 'This household already has two members.'],
    ['whatever', 'The invite could not be accepted. Please try again.'],
  ])('shows a message for the accept error %s', async (code, message) => {
    http.post.mockRejectedValue(apiError(409, code));
    await renderScreen();

    await fireEvent.changeText(await screen.findByLabelText('Invite link or code'), 'tok123');
    await fireEvent.press(screen.getByText('Accept invite'));

    expect(await screen.findByText(new RegExp(`^${message}`))).toBeTruthy();
  });

  it('shows a message on a network failure while accepting', async () => {
    http.post.mockRejectedValue(new Error('Network Error'));
    await renderScreen();

    await fireEvent.changeText(await screen.findByLabelText('Invite link or code'), 'tok123');
    await fireEvent.press(screen.getByText('Accept invite'));

    expect(
      await screen.findByText('The invite could not be accepted. Please try again.'),
    ).toBeTruthy();
  });

  it('does not accept without a session', async () => {
    tokens.getRefreshToken.mockReturnValue(null);
    await renderScreen();

    await fireEvent.changeText(await screen.findByLabelText('Invite link or code'), 'tok123');
    await fireEvent.press(screen.getByText('Accept invite'));

    expect(
      await screen.findByText('The invite could not be accepted. Please try again.'),
    ).toBeTruthy();
    expect(http.post).not.toHaveBeenCalled();
  });

  it('does not write tokens when the session ended while the accept was in flight', async () => {
    let resolveAccept: (value: unknown) => void = () => undefined;
    http.post.mockReturnValue(
      new Promise((resolve) => {
        resolveAccept = resolve;
      }),
    );
    await renderScreen();

    await fireEvent.changeText(await screen.findByLabelText('Invite link or code'), 'tok123');
    await fireEvent.press(screen.getByText('Accept invite'));
    await waitFor(() => {
      expect(http.post).toHaveBeenCalled();
    });
    householdStore.resetSession();
    resolveAccept({
      status: 200,
      data: { householdId: HOUSEHOLD, accessToken: 'late' },
      headers: {},
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(tokens.setAccessToken).not.toHaveBeenCalled();
  });

  it('shows a message and sends nothing for a link with broken percent encoding', async () => {
    await renderScreen();

    await fireEvent.changeText(
      await screen.findByLabelText('Invite link or code'),
      'https://app.power-budget.com/invite/accept?token=%E0%A4%A',
    );
    await fireEvent.press(screen.getByText('Accept invite'));

    expect(await screen.findByText(/^This invite is no longer valid\./)).toBeTruthy();
    expect(http.post).not.toHaveBeenCalled();
  });
});

describe('HouseholdScreen without a household (AC3)', () => {
  it('offers the join form and joins from the empty state', async () => {
    http.get.mockImplementation((url: string) => {
      if (url === '/users/me') {
        return ok(http.post.mock.calls.length === 0 ? { ...PROFILE, householdId: null } : PROFILE);
      }

      return ok(url === '/households/members' ? [OWNER, PARTNER_MEMBER] : []);
    });
    tokens.getRefreshToken.mockReturnValue('refresh-1');
    tokens.setAccessToken.mockResolvedValue(true);
    http.post.mockReturnValue(ok({ householdId: HOUSEHOLD, accessToken: 'access-2' }));
    await renderScreen();

    expect(await screen.findByText('You are not in a household yet.')).toBeTruthy();
    await fireEvent.changeText(await screen.findByLabelText('Invite link or code'), 'tok123');
    await fireEvent.press(screen.getByText('Accept invite'));

    expect(await screen.findByText('Members')).toBeTruthy();
    expect(http.post).toHaveBeenCalledWith('/households/invites/accept', { token: 'tok123' });
    expect(tokens.setAccessToken).toHaveBeenCalledWith('access-2');
  });
});

describe('HouseholdScreen opened from an invite link while signed out (AC3)', () => {
  it('keeps the token the signed-out link carried and drops it once the screen opened', async () => {
    rememberInviteFromPath('/invite/accept?token=kept-1');
    expect(peekPendingInvite()).toBe('kept-1');
    serve({ members: [OWNER] });
    await renderScreen();

    await screen.findByText('Members');
    expect(peekPendingInvite()).toBeNull();
  });
});

describe('HouseholdScreen a new invite link while mounted (AC3)', () => {
  it('shows the token of the new link in the field', async () => {
    serve({ profile: { ...PROFILE, householdId: null }, members: [] });
    const view = await renderScreen('old-token');

    const field = await screen.findByLabelText('Invite link or code');
    expect(field.props.value).toBe('old-token');

    await view.rerender(screenTree('new-token'));

    expect((await screen.findByLabelText('Invite link or code')).props.value).toBe('new-token');
  });
});
