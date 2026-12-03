import type { AccountDto, UpdateAccountDto } from '@power-budget/shared-app/contract';
import { apiClient } from '../index.js';

/** The caller's own accounts: the list and the "personal" mark (ACC-001). */
export interface AccountsApi {
  accounts(): Promise<AccountDto[]>;
  setPersonal(accountId: string, isPersonal: boolean): Promise<AccountDto>;
}

export const httpAccountsApi: AccountsApi = {
  async accounts(): Promise<AccountDto[]> {
    const response = await apiClient.get<AccountDto[]>('/accounts');

    return response.data;
  },
  async setPersonal(accountId: string, isPersonal: boolean): Promise<AccountDto> {
    const body: UpdateAccountDto = { isPersonal };
    const response = await apiClient.patch<AccountDto>(`/accounts/${accountId}`, body);

    return response.data;
  },
};
