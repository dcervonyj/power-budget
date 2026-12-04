import React from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { AuthStackParamList } from '../../navigation/types.js';
import { TotpEnrollmentContainer } from './TotpEnrollmentContainer.js';

type Props = NativeStackScreenProps<AuthStackParamList, 'TotpEnrollment'>;

/** Enrolment from the pre-login stack: finishing goes back to Login. */
export function TotpEnrollmentScreen({ navigation }: Props): React.JSX.Element {
  return (
    <TotpEnrollmentContainer
      onDone={() => {
        navigation.popTo('Login');
      }}
    />
  );
}
