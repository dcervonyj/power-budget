import { useEffect } from 'react';
import { useNavigation } from '@react-navigation/native';
import type { NavigationProp } from '@react-navigation/native';
import { peekPendingInvite } from '../../application/household/pendingInvite.js';
import type { AppStackParamList } from './types.js';

/** After login, resumes an invite link that was opened while signed out. */
export function PendingInviteRedirect(): null {
  const navigation = useNavigation<NavigationProp<AppStackParamList>>();

  useEffect(() => {
    const token = peekPendingInvite();
    if (token !== null) {
      navigation.navigate('Household', { token });
    }
  }, [navigation]);

  return null;
}
