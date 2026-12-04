import React from 'react';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { TotpEnrollmentContainer } from '../TotpEnrollmentContainer.js';
import { renderAuth } from './authTestUtils.js';

const mockEnableTotp = jest.fn();
const mockVerifyTotp = jest.fn();

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('../../../../infrastructure/index.js', () => ({
  authService: {
    enableTotp: (): Promise<unknown> => mockEnableTotp(),
    verifyTotp: (code: string): Promise<unknown> => mockVerifyTotp(code),
  },
}));

describe('TotpEnrollmentContainer', () => {
  it('finishes right after the code is verified, without an empty recovery-codes step', async () => {
    mockEnableTotp.mockResolvedValue({ qrCodeUri: 'otpauth://totp/x', secret: 'SECRET' });
    mockVerifyTotp.mockResolvedValue(undefined);
    const onDone = jest.fn();
    await renderAuth(<TotpEnrollmentContainer onDone={onDone} />);

    await fireEvent.changeText(await screen.findByLabelText('6-digit code'), '123456');
    await fireEvent.press(screen.getByText('Verify'));

    await waitFor(() => {
      expect(onDone).toHaveBeenCalledTimes(1);
    });
    expect(mockVerifyTotp).toHaveBeenCalledWith('123456');
    expect(screen.queryByText('Recovery codes')).toBeNull();
  });
});
