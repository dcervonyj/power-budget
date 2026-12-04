import React from 'react';
import { IntlProvider } from 'react-intl';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { CategoryDto } from '@power-budget/shared-app/contract';
import { ThemeProvider } from '../../../../theme/index.js';
import { MESSAGES } from '../../../../glass/atoms/__tests__/glassTestUtils.js';
import categoriesEn from '../../../../../../assets/locales/en/categories.json';
import planEn from '../../../../../../assets/locales/en/plan.json';
import { CategoriesScreen } from '../../CategoriesScreen.js';
import {
  answerLater,
  answerWith,
  failOffline,
  failWith,
  failLater,
  requests,
  reset,
} from './categoriesTestHttp.js';

jest.mock('../../../../../infrastructure/index.js', () => {
  const { CategoriesApi } = jest.requireActual('@power-budget/shared-app');
  const doubles = jest.requireActual('./categoriesTestHttp.js');

  return { categoriesApi: new CategoriesApi(doubles.http) };
});
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

// Shapes of GET/POST/PATCH /categories answers (CategoryDto of CategoriesController).
const groceries: CategoryDto = {
  id: '01900000-0000-7000-8000-0000000000a1',
  name: 'Groceries',
  kind: 'expense',
  icon: 'cart',
  color: '#6B7280',
  isSystem: false,
  seedKey: null,
  privacy: 'full_detail',
  archived: false,
  archivedAt: null,
  createdAt: '2026-10-01T00:00:00.000Z',
};
const salary: CategoryDto = {
  ...groceries,
  id: '01900000-0000-7000-8000-0000000000a2',
  name: 'Salary',
  kind: 'income',
  icon: 'wallet',
  isSystem: true,
  seedKey: 'income.salary',
};
const oldGym: CategoryDto = {
  ...groceries,
  id: '01900000-0000-7000-8000-0000000000a3',
  name: 'Old gym',
  archived: true,
  archivedAt: '2026-11-01T00:00:00.000Z',
};

async function mountScreen(): Promise<void> {
  await render(
    <ThemeProvider>
      <IntlProvider
        locale="en"
        messages={{
          ...MESSAGES.en,
          ...planEn,
          ...categoriesEn,
          'screen.categories.title': 'Categories',
        }}
      >
        <CategoriesScreen />
      </IntlProvider>
    </ThemeProvider>,
  );
}

async function mountWithList(list: CategoryDto[]): Promise<void> {
  answerWith(list);
  await mountScreen();
  await screen.findByText(list[0]?.name ?? 'No categories yet. Add one below.');
}

async function openEditor(name: string): Promise<void> {
  await fireEvent.press(screen.getByLabelText(`Edit ${name}`));
  await screen.findByText('Done');
}

beforeEach(reset);

describe('CategoriesScreen list (AC1, AC3)', () => {
  it('lists active, archived and built-in categories from GET /categories?includeArchived=true', async () => {
    await mountWithList([groceries, salary, oldGym]);

    expect(requests).toEqual([{ method: 'GET', url: '/categories?includeArchived=true' }]);
    expect(screen.getByText('Salary')).toBeTruthy();
    expect(screen.getByText('Old gym')).toBeTruthy();
    // Once on the Salary row, once on the add form's kind control.
    expect(screen.getAllByText('Income')).toHaveLength(2);
    expect(screen.getAllByText('Archived')).toHaveLength(1);
    expect(screen.getAllByText('Built-in')).toHaveLength(1);
    // Built-in categories are read-only: no Edit for them.
    expect(screen.getByLabelText('Edit Groceries')).toBeTruthy();
    // Built-in rows still open the editor: the member sets their own privacy level there.
    expect(screen.getByLabelText('Edit Salary')).toBeTruthy();
  });

  it('shows the empty state with the add form', async () => {
    await mountWithList([]);

    expect(screen.getByText('No categories yet. Add one below.')).toBeTruthy();
    expect(screen.getByLabelText('New category name')).toBeTruthy();
  });

  it('shows an error when the network is down and loads again on retry', async () => {
    failOffline();
    await mountScreen();
    await screen.findByText('Failed to load categories. Please try again.');

    answerWith([groceries]);
    await fireEvent.press(screen.getByText('Try again'));

    await screen.findByText('Groceries');
    expect(requests.map((request) => request.url)).toEqual([
      '/categories?includeArchived=true',
      '/categories?includeArchived=true',
    ]);
  });
});

describe('CategoriesScreen create (AC2)', () => {
  it('posts the trimmed name with the chosen kind and shows the new row', async () => {
    await mountWithList([groceries]);
    answerWith({ ...groceries, id: 'new-1', name: 'Bonus', kind: 'income' });

    await fireEvent.changeText(screen.getByLabelText('New category name'), '  Bonus ');
    await fireEvent.press(screen.getByText('Income'));
    await fireEvent.press(screen.getByText('Add category'));

    await screen.findByText('Bonus');
    expect(requests[1]).toEqual({
      method: 'POST',
      url: '/categories',
      body: { name: 'Bonus', kind: 'income' },
    });
    expect(screen.getByLabelText('New category name').props.value).toBe('');
  });

  it('sends nothing for a blank name', async () => {
    await mountWithList([groceries]);

    await fireEvent.changeText(screen.getByLabelText('New category name'), '   ');
    await fireEvent.press(screen.getByText('Add category'));

    expect(requests).toHaveLength(1);
  });

  it('keeps a new name typed while the create request is pending', async () => {
    await mountWithList([groceries]);
    const release = answerLater();

    await fireEvent.changeText(screen.getByLabelText('New category name'), 'Bonus');
    await fireEvent.press(screen.getByText('Add category'));
    await fireEvent.changeText(screen.getByLabelText('New category name'), 'Coffee');
    release({ ...groceries, id: 'new-1', name: 'Bonus' });

    await screen.findByText('Bonus');
    expect(screen.getByLabelText('New category name').props.value).toBe('Coffee');
  });

  it('shows the duplicate-name message on 409 and keeps the typed name', async () => {
    await mountWithList([groceries]);
    failWith(409, { statusCode: 409, message: 'Conflict' });

    await fireEvent.changeText(screen.getByLabelText('New category name'), 'Groceries');
    await fireEvent.press(screen.getByText('Add category'));

    await screen.findByText('A category with this name already exists.');
    expect(screen.getAllByText('Groceries')).toHaveLength(1);
    expect(screen.getByLabelText('New category name').props.value).toBe('Groceries');
  });

  it('shows a save error on a server failure', async () => {
    await mountWithList([groceries]);
    failWith(500, { statusCode: 500, message: 'Internal server error' });

    await fireEvent.changeText(screen.getByLabelText('New category name'), 'Coffee');
    await fireEvent.press(screen.getByText('Add category'));

    await screen.findByText('Could not save the category. Please try again.');
  });

  it('shows a save error when the network is down', async () => {
    await mountWithList([groceries]);
    failOffline();

    await fireEvent.changeText(screen.getByLabelText('New category name'), 'Coffee');
    await fireEvent.press(screen.getByText('Add category'));

    await screen.findByText('Could not save the category. Please try again.');
  });
});

describe('CategoriesScreen rename, privacy, archive (AC2)', () => {
  it('renames with PATCH /categories/:id and shows the saved name', async () => {
    await mountWithList([groceries]);
    answerWith({ ...groceries, name: 'Food' });

    await openEditor('Groceries');
    await fireEvent.changeText(screen.getByLabelText('Name'), ' Food ');
    await fireEvent.press(screen.getByText('Done'));

    await screen.findByText('Food');
    expect(requests[1]).toEqual({
      method: 'PATCH',
      url: `/categories/${groceries.id}`,
      body: { name: 'Food' },
    });
  });

  it('sends nothing for a blank or unchanged name', async () => {
    await mountWithList([groceries]);

    await openEditor('Groceries');
    await fireEvent.changeText(screen.getByLabelText('Name'), '   ');
    await fireEvent.press(screen.getByText('Done'));

    expect(requests).toHaveLength(1);
    expect(screen.getByText('Groceries')).toBeTruthy();
  });

  it('puts the name back and says so when the new name is taken (409)', async () => {
    await mountWithList([groceries]);
    failWith(409, { statusCode: 409, message: 'Conflict' });

    await openEditor('Groceries');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Rent');
    await fireEvent.press(screen.getByText('Done'));

    await screen.findByText('A category with this name already exists.');
    await waitFor(() => {
      expect(screen.getByText('Groceries')).toBeTruthy();
    });
    expect(screen.queryByText('Rent')).toBeNull();
  });

  it('says a built-in category is read-only on 403 and rolls the rename back', async () => {
    await mountWithList([groceries]);
    failWith(403, { statusCode: 403, message: 'Forbidden' });

    await openEditor('Groceries');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Food');
    await fireEvent.press(screen.getByText('Done'));

    await screen.findByText('Built-in categories cannot be changed.');
    await waitFor(() => {
      expect(screen.getByText('Groceries')).toBeTruthy();
    });
    expect(screen.queryByText('Food')).toBeNull();
  });

  it('sets the own privacy level on PUT /categories/:id/privacy/me, not PATCH', async () => {
    await mountWithList([groceries]);
    answerWith({ ...groceries, privacy: 'total_only' });

    await openEditor('Groceries');
    await fireEvent.press(screen.getByText('Totals only'));

    await waitFor(() => {
      expect(requests[1]).toEqual({
        method: 'PUT',
        url: `/categories/${groceries.id}/privacy/me`,
        body: { level: 'total_only' },
      });
    });
  });

  it('lets the member set privacy on a built-in category, without name or archive fields', async () => {
    await mountWithList([salary]);
    answerWith({ ...salary, privacy: 'total_with_counts' });

    await openEditor('Salary');
    expect(screen.queryByLabelText('Name')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    await fireEvent.press(screen.getByText('Totals and counts'));

    await waitFor(() => {
      expect(requests[1]).toEqual({
        method: 'PUT',
        url: `/categories/${salary.id}/privacy/me`,
        body: { level: 'total_with_counts' },
      });
    });
  });

  it('puts the privacy level back and says so when the level is refused', async () => {
    await mountWithList([groceries]);
    failWith(500, { statusCode: 500, message: 'Internal server error' });

    await openEditor('Groceries');
    await fireEvent.press(screen.getByText('Totals only'));

    await screen.findByText('Could not save the category. Please try again.');
    await waitFor(() => {
      expect(screen.getAllByText('Full detail').length).toBeGreaterThan(0);
    });
  });

  it('still shows the error of a refused privacy level when a later level is saved (F5)', async () => {
    await mountWithList([groceries]);
    const refuseFirst = failLater(500, { statusCode: 500, message: 'Internal server error' });
    answerWith({ ...groceries, privacy: 'total_with_counts' });

    await openEditor('Groceries');
    await fireEvent.press(screen.getByText('Totals only'));
    await fireEvent.press(screen.getByText('Totals and counts'));
    refuseFirst();

    await waitFor(() => {
      expect(requests.filter((request) => request.method === 'PUT')).toHaveLength(2);
    });
    await screen.findByText('Could not save the category. Please try again.');
  });

  it('shows both errors when two queued privacy levels are refused differently (F6)', async () => {
    await mountWithList([groceries]);
    const refuseFirst = failLater(403, { statusCode: 403, message: 'Forbidden' });
    failWith(500, { statusCode: 500, message: 'Internal server error' });

    await openEditor('Groceries');
    await fireEvent.press(screen.getByText('Totals only'));
    await fireEvent.press(screen.getByText('Totals and counts'));
    refuseFirst();

    await screen.findByText('Built-in categories cannot be changed.');
    await screen.findByText('Could not save the category. Please try again.');
    expect(screen.getAllByRole('alert')).toHaveLength(2);
  });

  it('still shows the error of a refused rename when a later rename is saved (F5)', async () => {
    await mountWithList([groceries]);
    const refuseFirst = failLater(409, { statusCode: 409, message: 'Conflict' });
    answerWith({ ...groceries, name: 'Food too' });

    await openEditor('Groceries');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Food');
    await fireEvent.press(screen.getByText('Done'));
    await openEditor('Food');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Food too');
    await fireEvent.press(screen.getByText('Done'));
    refuseFirst();

    await screen.findByText('Food too');
    await screen.findByText('A category with this name already exists.');
  });

  it('shows both errors when two queued renames are refused differently (F6)', async () => {
    await mountWithList([groceries]);
    const refuseFirst = failLater(409, { statusCode: 409, message: 'Conflict' });
    failWith(403, { statusCode: 403, message: 'Forbidden' });

    await openEditor('Groceries');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Food');
    await fireEvent.press(screen.getByText('Done'));
    await openEditor('Food');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Food too');
    await fireEvent.press(screen.getByText('Done'));
    refuseFirst();

    await screen.findByText('A category with this name already exists.');
    await screen.findByText('Built-in categories cannot be changed.');
    expect(screen.getAllByRole('alert')).toHaveLength(2);
  });

  it('shows a refused privacy level on the reopened screen that joined the pending write (F7)', async () => {
    await mountWithList([groceries]);
    const refuseFirst = failLater(500, { statusCode: 500, message: 'Internal server error' });
    answerWith([groceries]);
    answerWith({ ...groceries, privacy: 'total_with_counts' });

    await openEditor('Groceries');
    await fireEvent.press(screen.getByText('Totals only'));
    await screen.unmount();
    await mountScreen();
    await screen.findByText('Groceries');
    await openEditor('Groceries');
    await fireEvent.press(screen.getByText('Totals and counts'));
    refuseFirst();

    await screen.findByText('Could not save the category. Please try again.');
  });

  it('sends two overlapping renames in order and ends on the newer name even if the older answer is late', async () => {
    await mountWithList([groceries]);
    const releaseFirst = answerLater();
    answerWith({ ...groceries, name: 'Food too' });

    await openEditor('Groceries');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Food');
    await fireEvent.press(screen.getByText('Done'));
    await openEditor('Food');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Food too');
    await fireEvent.press(screen.getByText('Done'));

    // The second request waits for the first: only one write is out.
    expect(requests).toHaveLength(2);
    releaseFirst({ ...groceries, name: 'Food' });
    await waitFor(() => {
      expect(requests).toHaveLength(3);
    });
    expect(requests.slice(1).map((request) => request.body)).toEqual([
      { name: 'Food' },
      { name: 'Food too' },
    ]);
    await screen.findByText('Food too');
    expect(screen.queryByText('Food')).toBeNull();
  });

  it('keeps the newer name when the older rename is refused', async () => {
    await mountWithList([groceries]);
    const refuseFirst = failLater(409, { statusCode: 409, message: 'Conflict' });
    answerWith({ ...groceries, name: 'Food too' });

    await openEditor('Groceries');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Food');
    await fireEvent.press(screen.getByText('Done'));
    await openEditor('Food');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Food too');
    await fireEvent.press(screen.getByText('Done'));
    refuseFirst();

    await waitFor(() => {
      expect(requests).toHaveLength(3);
    });
    await screen.findByText('Food too');
    expect(screen.queryByText('Groceries')).toBeNull();
  });

  it('queues a rename behind one still pending when the screen was closed and reopened (F2, F4)', async () => {
    await mountWithList([groceries]);
    const releaseFirst = answerLater();
    answerWith([groceries]);
    answerWith({ ...groceries, name: 'Food too' });

    await openEditor('Groceries');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Food');
    await fireEvent.press(screen.getByText('Done'));
    await screen.unmount();
    await mountScreen();
    await screen.findByText('Groceries');
    await openEditor('Groceries');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Food too');
    await fireEvent.press(screen.getByText('Done'));

    // GET, first PATCH, GET of the reopened screen: the second PATCH has not been sent.
    expect(requests).toHaveLength(3);
    releaseFirst({ ...groceries, name: 'Food' });
    await waitFor(() => {
      expect(requests).toHaveLength(4);
    });
    expect(requests.filter((request) => request.method === 'PATCH').map((r) => r.body)).toEqual([
      { name: 'Food' },
      { name: 'Food too' },
    ]);
    await screen.findByText('Food too');
  });

  it('archives with archived:true and the row shows the Archived tag', async () => {
    await mountWithList([groceries]);
    answerWith({ ...groceries, archived: true, archivedAt: '2026-12-01T00:00:00.000Z' });

    await openEditor('Groceries');
    await fireEvent(screen.getByRole('switch'), 'valueChange', true);

    await waitFor(() => {
      expect(requests[1]).toEqual({
        method: 'PATCH',
        url: `/categories/${groceries.id}`,
        body: { archived: true },
      });
    });
    await waitFor(() => {
      expect(screen.getAllByText('Archived').length).toBeGreaterThan(1);
    });
  });

  it('restores an archived category with archived:false', async () => {
    await mountWithList([oldGym]);
    answerWith({ ...oldGym, archived: false, archivedAt: null });

    await openEditor('Old gym');
    await fireEvent(screen.getByRole('switch'), 'valueChange', false);

    await waitFor(() => {
      expect(requests[1]).toEqual({
        method: 'PATCH',
        url: `/categories/${oldGym.id}`,
        body: { archived: false },
      });
    });
  });

  it('shows a save error when the rename request fails offline', async () => {
    await mountWithList([groceries]);
    failOffline();

    await openEditor('Groceries');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Food');
    await fireEvent.press(screen.getByText('Done'));

    await screen.findByText('Could not save the category. Please try again.');
  });
});
