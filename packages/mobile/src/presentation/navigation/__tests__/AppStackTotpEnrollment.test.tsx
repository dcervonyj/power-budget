import React from 'react';
import { Pressable as MockPressable, Text as MockText } from 'react-native';
import { IntlProvider } from 'react-intl';
import {
  NavigationContainer,
  type NavigationContainerRef,
  type ParamListBase,
} from '@react-navigation/native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../theme/index.js';
import { AppStackNavigator } from '../AppStackNavigator.js';
import shell from '../../../../assets/locales/en/shell.json';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('../../../infrastructure/index.js', () => ({}));
jest.mock('../AppTabNavigator.js', () => ({
  AppTabNavigator: (): React.JSX.Element => <MockText>tabs</MockText>,
}));
jest.mock('../../screens/auth/TotpEnrollmentContainer.js', () => ({
  TotpEnrollmentContainer: ({ onDone }: { onDone: () => void }): React.JSX.Element => (
    <MockPressable accessibilityRole="button" onPress={onDone}>
      <MockText>enrolment flow</MockText>
    </MockPressable>
  ),
}));

async function mountAt(route: object) {
  return await render(
    <ThemeProvider>
      <IntlProvider locale="en" messages={shell}>
        <NavigationContainer initialState={{ routes: [{ name: 'Tabs' }, route] }}>
          <AppStackNavigator />
        </NavigationContainer>
      </IntlProvider>
    </ThemeProvider>,
  );
}

describe('the 2FA enrolment in the logged-in stack', () => {
  it('has a TotpEnrollment route after login, titled and showing the enrolment flow', async () => {
    await mountAt({ name: 'TotpEnrollment', params: { returnTo: 'Settings' } });

    expect(await screen.findByText('enrolment flow')).toBeTruthy();
    expect(screen.getByText('Two-factor authentication')).toBeTruthy();
  });

  it('returns to the Settings tab when the enrolment is done', async () => {
    await mountAt({ name: 'TotpEnrollment', params: { returnTo: 'Settings' } });

    await fireEvent.press(await screen.findByText('enrolment flow'));

    expect(await screen.findByText('tabs')).toBeTruthy();
    expect(screen.queryByText('enrolment flow')).toBeNull();
  });

  it('does not reopen the finished enrolment on Back', async () => {
    const container = React.createRef<NavigationContainerRef<ParamListBase>>();
    await render(
      <ThemeProvider>
        <IntlProvider locale="en" messages={shell}>
          <NavigationContainer
            ref={container}
            initialState={{
              routes: [
                { name: 'Tabs' },
                { name: 'TotpEnrollment', params: { returnTo: 'Settings' } },
              ],
            }}
          >
            <AppStackNavigator />
          </NavigationContainer>
        </IntlProvider>
      </ThemeProvider>,
    );
    await fireEvent.press(await screen.findByText('enrolment flow'));
    await screen.findByText('tabs');

    await act(async () => {
      container.current?.goBack();
    });

    expect(screen.queryByText('enrolment flow')).toBeNull();
    expect(container.current?.getRootState().routes.map((route) => route.name)).not.toContain(
      'TotpEnrollment',
    );
  });
});
