import React from 'react';
import type { AppStackScreenProps } from '../../navigation/types.js';
import { TotpEnrollmentContainer } from '../auth/TotpEnrollmentContainer.js';

/** Enrolment from the logged-in stack: finishing returns to where the user came from. */
export function AppTotpEnrollmentScreen({
  navigation,
  route,
}: AppStackScreenProps<'TotpEnrollment'>): React.JSX.Element {
  const returnTo = route.params?.returnTo;

  return (
    <TotpEnrollmentContainer
      onDone={() => {
        if (returnTo === 'AddBankConnection') {
          navigation.navigate('AddBankConnection');
        } else if (returnTo === 'Settings') {
          navigation.navigate('Tabs', { screen: 'Settings' });
        } else {
          navigation.goBack();
        }
      }}
    />
  );
}
