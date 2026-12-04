import type { HttpClient } from '@power-budget/shared-app';
import type { AccountDto, UpdateAccountDto } from '@power-budget/shared-app/contract';
import type { PersonalAccountsApi } from '../../application/settings/PersonalAccountsStore.js';

/** The caller's own accounts over HTTP: the list and the "personal" mark (ACC-001). */
export class HttpAccountsApi implements PersonalAccountsApi {
  constructor(private readonly http: HttpClient) {}

  async accounts(): Promise<AccountDto[]> {
    const response = await this.http.get<AccountDto[]>('/accounts');

    return response.data;
  }

  async setPersonal(accountId: string, isPersonal: boolean): Promise<AccountDto> {
    const body: UpdateAccountDto = { isPersonal };
    const response = await this.http.patch<AccountDto>(`/accounts/${accountId}`, body);

    return response.data;
  }
}
