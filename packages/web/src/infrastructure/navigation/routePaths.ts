/**
 * The web route table: `App.tsx` declares its routes with these paths and the
 * navigation adapter builds its URLs from them, so the two cannot drift apart.
 */
export const ROUTE_PATHS = {
  login: '/login',
  register: '/register',
  magicLink: '/auth/magic-link',
  /** The verification email links here (AUTH-002). */
  verifyEmail: '/auth/verify-email',
  totpEnroll: '/auth/totp-enroll',
  onboarding: '/onboarding',
  dashboard: '/dashboard',
  transactions: '/transactions',
  transactionDetail: '/transactions/:id?',
  plans: '/plans',
  planEditor: '/plans/:id',
  planDashboard: '/plans/:id/dashboard',
  bankConnections: '/bank-connections',
  addBankConnection: '/bank-connections/new',
  categories: '/categories',
  household: '/household',
  /** The household invite email links here (CLN-006). */
  acceptInvite: '/invite/accept',
  bankConsentCallback: '/bank/consent/callback',
  settings: '/settings',
  settingsProfile: '/settings/profile',
  settingsAppearance: '/settings/appearance',
  settingsLocale: '/settings/locale',
  settingsCurrency: '/settings/currency',
  settingsNotifications: '/settings/notifications',
  settingsAccounts: '/settings/accounts',
  settingsSecurity: '/settings/security',
  settingsData: '/settings/data',
  audit: '/audit',
  /** Public: the privacy policy needs no sign-in. */
  privacyPolicy: '/privacy',
} as const;

/** Screens a session-end redirect must not come back to: the user is signing in there. */
export const PUBLIC_AUTH_PATHS: readonly string[] = [
  ROUTE_PATHS.login,
  ROUTE_PATHS.register,
  ROUTE_PATHS.magicLink,
  ROUTE_PATHS.verifyEmail,
];
