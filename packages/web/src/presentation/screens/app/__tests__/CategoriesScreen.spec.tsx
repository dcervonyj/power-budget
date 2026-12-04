import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { darkTheme } from '@power-budget/design-tokens';
import type { CategoryDto } from '@power-budget/shared-app/contract';
import { ThemeProvider } from '../../../components/ThemeContext.js';
import { CategoriesScreen } from '../CategoriesScreen.js';
import { spyOnApiClient } from '../../../../test/apiClientSpies.js';

const apiSpies = spyOnApiClient();

const mockGet = apiSpies.get;
const mockPost = apiSpies.post;
const mockPatch = apiSpies.patch;
const mockPut = apiSpies.put;

function category(overrides: Partial<CategoryDto>): CategoryDto {
  return {
    id: 'cat-1',
    name: 'Groceries',
    kind: 'expense',
    icon: 'tag',
    color: '#6B7280',
    isSystem: false,
    seedKey: null,
    privacy: 'full_detail',
    archived: false,
    archivedAt: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

const own = category({ id: 'cat-own', name: 'Hobbies' });
const system = category({ id: 'cat-sys', name: 'Rent', isSystem: true, seedKey: 'expense.rent' });

function ok<T>(data: T): { status: number; data: T; headers: Record<string, string> } {
  return { status: 200, data, headers: {} };
}

function apiError(status: number): Error & { response: unknown } {
  return Object.assign(new Error(`HTTP ${status}`), { response: { status, data: {} } });
}

function renderScreen(): void {
  render(
    <IntlProvider locale="en" messages={{}}>
      <ThemeProvider theme={darkTheme}>
        <CategoriesScreen />
      </ThemeProvider>
    </IntlProvider>,
  );
}

function editRow(name: string): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: `Edit ${name}` }));

  return screen.getByTestId(`category-row-${name === 'Hobbies' ? 'cat-own' : 'cat-sys'}`);
}

describe('CategoriesScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPut.mockReset();
    mockGet.mockResolvedValue(ok([own, system]));
  });

  it('lists archived categories too and keeps the name and archive state of system ones fixed', async () => {
    renderScreen();

    expect(await screen.findByText('Hobbies')).toBeTruthy();
    expect(mockGet).toHaveBeenCalledWith('/categories?includeArchived=true');
    const systemRow = screen.getByTestId('category-row-cat-sys');
    expect(systemRow.textContent).toContain('Rent');
    expect(systemRow.textContent).toContain('Built-in');
    expect(systemRow.querySelector('select')).toBeNull();

    editRow('Rent');

    expect(systemRow.querySelector('input')).toBeNull();
    expect(
      within(systemRow).getByLabelText('What your partner sees of your transactions'),
    ).toHaveValue('full_detail');
  });

  it("sets the member's own level on a system category", async () => {
    mockPut.mockResolvedValueOnce(ok({ ...system, privacy: 'total_with_counts' }));
    renderScreen();
    await screen.findByText('Rent');

    const row = editRow('Rent');
    fireEvent.change(row.querySelector('select')!, { target: { value: 'total_with_counts' } });

    await waitFor(() => {
      expect(mockPut).toHaveBeenCalledWith('/categories/cat-sys/privacy/me', {
        level: 'total_with_counts',
      });
    });
    expect(mockPatch).not.toHaveBeenCalled();
    // The option and the row tag: the tag follows the level the API answered with.
    expect(within(row).getAllByText('Totals and counts')).toHaveLength(2);
  });

  it('puts the level back and explains it when the API refuses the change', async () => {
    mockPut.mockRejectedValueOnce(apiError(500));
    renderScreen();
    await screen.findByText('Hobbies');

    const row = editRow('Hobbies');
    fireEvent.change(row.querySelector('select')!, { target: { value: 'total_only' } });

    await screen.findByRole('alert');
    expect(row.querySelector('select')).toHaveValue('full_detail');
    expect(within(row).getAllByText('Full detail')).toHaveLength(2);
    expect(within(row).getAllByText('Totals only')).toHaveLength(1);
  });

  it('shows the privacy level of every category as words and marks archived ones', async () => {
    mockGet.mockResolvedValue(
      ok([
        own,
        category({ id: 'cat-counts', name: 'Fuel', privacy: 'total_with_counts' }),
        category({ id: 'cat-total', name: 'Kids', privacy: 'total_only', archived: true }),
      ]),
    );
    renderScreen();

    const hobbies = await screen.findByTestId('category-row-cat-own');
    expect(within(hobbies).getByText('Full detail')).toBeTruthy();
    expect(within(hobbies).getByText('Expense')).toBeTruthy();
    expect(
      within(screen.getByTestId('category-row-cat-counts')).getByText('Totals and counts'),
    ).toBeTruthy();
    const kids = screen.getByTestId('category-row-cat-total');
    expect(within(kids).getByText('Totals only')).toBeTruthy();
    expect(within(kids).getByText('Archived')).toBeTruthy();
    expect(within(hobbies).queryByText('Archived')).toBeNull();
  });

  it('opens the editor from the edit button and closes it with Done', async () => {
    renderScreen();
    await screen.findByText('Hobbies');
    expect(screen.queryByLabelText('Category name')).toBeNull();

    const row = editRow('Hobbies');

    expect(within(row).getByLabelText('Category name')).toHaveValue('Hobbies');
    fireEvent.click(within(row).getByRole('button', { name: 'Done' }));
    expect(screen.queryByLabelText('Category name')).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit Hobbies' })).toBeTruthy();
  });

  it("sends a privacy change as the member's own level and keeps the API answer", async () => {
    mockPut.mockResolvedValueOnce(ok({ ...own, privacy: 'total_only' }));
    renderScreen();
    await screen.findByText('Hobbies');

    const row = editRow('Hobbies');
    fireEvent.change(row.querySelector('select')!, { target: { value: 'total_only' } });

    await waitFor(() => {
      expect(mockPut).toHaveBeenCalledWith('/categories/cat-own/privacy/me', {
        level: 'total_only',
      });
    });
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('archives a category from the editor', async () => {
    mockPatch.mockResolvedValueOnce(ok({ ...own, archived: true }));
    renderScreen();
    await screen.findByText('Hobbies');

    const row = editRow('Hobbies');
    fireEvent.click(within(row).getByLabelText('Archived'));

    await waitFor(() => {
      expect(mockPatch).toHaveBeenCalledWith('/categories/cat-own', { archived: true });
    });
  });

  it('rolls a rename back and explains a 409', async () => {
    mockPatch.mockRejectedValueOnce(apiError(409));
    renderScreen();
    await screen.findByText('Hobbies');
    const input = within(editRow('Hobbies')).getByLabelText('Category name');

    fireEvent.change(input, { target: { value: 'Rent' } });
    fireEvent.blur(input);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A category with this name already exists.',
    );
    expect(mockPatch).toHaveBeenCalledWith('/categories/cat-own', { name: 'Rent' });
    expect(screen.getByDisplayValue('Hobbies')).toBeTruthy();
  });

  it('drops an unsaved rename on Escape', async () => {
    renderScreen();
    await screen.findByText('Hobbies');
    const input = within(editRow('Hobbies')).getByLabelText('Category name');

    input.focus();
    fireEvent.change(input, { target: { value: 'Crafts' } });
    fireEvent.keyDown(input, { key: 'Escape' });

    expect(input).toHaveValue('Hobbies');
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('keeps a privacy change when an earlier rename on the same row is rejected', async () => {
    mockPatch.mockRejectedValueOnce(apiError(409));
    mockPut.mockResolvedValueOnce(ok({ ...own, privacy: 'total_only' }));
    renderScreen();
    await screen.findByText('Hobbies');
    const row = editRow('Hobbies');
    const input = within(row).getByLabelText('Category name');

    input.focus();
    fireEvent.change(input, { target: { value: 'Rent' } });
    input.blur();
    fireEvent.change(row.querySelector('select')!, { target: { value: 'total_only' } });

    await screen.findByRole('alert');
    await waitFor(() => {
      expect(within(row).getByLabelText('Category name')).toHaveValue('Hobbies');
    });
    expect(row.querySelector('select')).toHaveValue('total_only');
  });

  it('saves and shows the level chosen last when the answers arrive out of order', async () => {
    const puts: Array<() => void> = [];
    mockPut.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          puts.push(() => resolve(ok({ ...own, privacy: 'total_with_counts' })));
        }),
    );
    mockPut.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          puts.push(() => resolve(ok({ ...own, privacy: 'total_only' })));
        }),
    );
    renderScreen();
    await screen.findByText('Hobbies');
    const row = editRow('Hobbies');
    const select = row.querySelector('select')!;

    fireEvent.change(select, { target: { value: 'total_with_counts' } });
    fireEvent.change(select, { target: { value: 'total_only' } });
    // Only the first request is in flight; the more private choice waits its turn.
    expect(mockPut).toHaveBeenCalledTimes(1);
    expect(mockPut).toHaveBeenLastCalledWith('/categories/cat-own/privacy/me', {
      level: 'total_with_counts',
    });

    puts[0]!();
    await waitFor(() => {
      expect(mockPut).toHaveBeenCalledTimes(2);
    });
    expect(mockPut).toHaveBeenLastCalledWith('/categories/cat-own/privacy/me', {
      level: 'total_only',
    });
    expect(select).toHaveValue('total_only');
    puts[1]!();

    await waitFor(() => {
      expect(within(row).getAllByText('Totals only')).toHaveLength(2);
    });
    expect(select).toHaveValue('total_only');
    expect(within(row).queryByText('Totals and counts')).toBeTruthy();
    expect(within(row).getAllByText('Totals and counts')).toHaveLength(1);
  });

  it('shows the error and the saved level on a reopened screen when the pending write fails', async () => {
    let failWrite: () => void = () => undefined;
    mockPut.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failWrite = () => reject(apiError(500));
        }),
    );
    const first = render(
      <IntlProvider locale="en" messages={{}}>
        <ThemeProvider theme={darkTheme}>
          <CategoriesScreen />
        </ThemeProvider>
      </IntlProvider>,
    );
    await screen.findByText('Hobbies');
    fireEvent.change(editRow('Hobbies').querySelector('select')!, {
      target: { value: 'total_with_counts' },
    });
    first.unmount();

    renderScreen();
    await screen.findByText('Hobbies');
    const row = editRow('Hobbies');
    fireEvent.change(row.querySelector('select')!, { target: { value: 'total_only' } });
    expect(mockPut).toHaveBeenCalledTimes(1);
    failWrite();

    await screen.findByRole('alert');
    await waitFor(() => {
      expect(row.querySelector('select')).toHaveValue('full_detail');
    });
  });

  it('shows the saved level on a reopened screen that sent no change when the pending write succeeds', async () => {
    let finishWrite: () => void = () => undefined;
    mockPut.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishWrite = () => resolve(ok({ ...own, privacy: 'total_with_counts' }));
        }),
    );
    const first = render(
      <IntlProvider locale="en" messages={{}}>
        <ThemeProvider theme={darkTheme}>
          <CategoriesScreen />
        </ThemeProvider>
      </IntlProvider>,
    );
    await screen.findByText('Hobbies');
    fireEvent.change(editRow('Hobbies').querySelector('select')!, {
      target: { value: 'total_with_counts' },
    });
    first.unmount();

    renderScreen();
    await screen.findByText('Hobbies');
    const row = editRow('Hobbies');
    expect(row.querySelector('select')).toHaveValue('full_detail');
    finishWrite();

    await waitFor(() => {
      expect(row.querySelector('select')).toHaveValue('total_with_counts');
    });
    expect(mockPut).toHaveBeenCalledTimes(1);
  });

  it('shows the error on a reopened screen that sent no change when the pending write fails', async () => {
    let failWrite: () => void = () => undefined;
    mockPut.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failWrite = () => reject(apiError(500));
        }),
    );
    const first = render(
      <IntlProvider locale="en" messages={{}}>
        <ThemeProvider theme={darkTheme}>
          <CategoriesScreen />
        </ThemeProvider>
      </IntlProvider>,
    );
    await screen.findByText('Hobbies');
    fireEvent.change(editRow('Hobbies').querySelector('select')!, {
      target: { value: 'total_with_counts' },
    });
    first.unmount();

    renderScreen();
    await screen.findByText('Hobbies');
    const row = editRow('Hobbies');
    failWrite();

    await screen.findByRole('alert');
    await waitFor(() => {
      expect(row.querySelector('select')).toHaveValue('full_detail');
    });
  });

  it('shows the outcome of one pending write on a reopened screen while another is still pending', async () => {
    const finish: Record<string, () => void> = {};
    mockPut.mockImplementation((url: string) => {
      return new Promise((resolve) => {
        finish[url.includes('cat-own') ? 'own' : 'sys'] = () =>
          resolve(ok({ ...(url.includes('cat-own') ? own : system), privacy: 'total_only' }));
      });
    });
    const first = render(
      <IntlProvider locale="en" messages={{}}>
        <ThemeProvider theme={darkTheme}>
          <CategoriesScreen />
        </ThemeProvider>
      </IntlProvider>,
    );
    await screen.findByText('Hobbies');
    fireEvent.change(editRow('Hobbies').querySelector('select')!, {
      target: { value: 'total_only' },
    });
    fireEvent.change(editRow('Rent').querySelector('select')!, { target: { value: 'total_only' } });
    first.unmount();

    renderScreen();
    await screen.findByText('Hobbies');
    const rent = editRow('Rent');
    finish['sys']?.();

    await waitFor(() => {
      expect(rent.querySelector('select')).toHaveValue('total_only');
    });
    finish['own']?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it('drops an older pending outcome that arrives after a newer successful edit', async () => {
    const finish: Record<string, (level: string) => void> = {};
    mockPut.mockImplementation((url: string) => {
      return new Promise((resolve) => {
        const base = url.includes('cat-own') ? own : system;
        finish[`${base.id}-${Object.keys(finish).filter((k) => k.startsWith(base.id)).length}`] = (
          level: string,
        ) => resolve(ok({ ...base, privacy: level }));
      });
    });
    const first = render(
      <IntlProvider locale="en" messages={{}}>
        <ThemeProvider theme={darkTheme}>
          <CategoriesScreen />
        </ThemeProvider>
      </IntlProvider>,
    );
    await screen.findByText('Hobbies');
    fireEvent.change(editRow('Hobbies').querySelector('select')!, {
      target: { value: 'total_with_counts' },
    });
    fireEvent.change(editRow('Rent').querySelector('select')!, {
      target: { value: 'total_with_counts' },
    });
    first.unmount();

    renderScreen();
    await screen.findByText('Hobbies');
    const rent = editRow('Rent');
    finish['cat-sys-0']?.('total_with_counts');
    await waitFor(() => {
      expect(rent.querySelector('select')).toHaveValue('total_with_counts');
    });
    fireEvent.change(rent.querySelector('select')!, { target: { value: 'total_only' } });
    finish['cat-sys-1']?.('total_only');
    await waitFor(() => {
      expect(rent.querySelector('select')).toHaveValue('total_only');
    });
    finish['cat-own-0']?.('total_with_counts');
    await waitFor(() => {
      expect(mockPut).toHaveBeenCalledTimes(3);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(rent.querySelector('select')).toHaveValue('total_only');
  });

  it('keeps a privacy choice made while a rename of the same row is still in flight', async () => {
    let finishRename: () => void = () => undefined;
    mockPatch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRename = () => resolve(ok({ ...own, name: 'Rent', privacy: 'full_detail' }));
        }),
    );
    mockPut.mockResolvedValueOnce(ok({ ...own, privacy: 'total_only' }));
    renderScreen();
    await screen.findByText('Hobbies');
    const row = editRow('Hobbies');
    const input = within(row).getByLabelText('Category name');

    input.focus();
    fireEvent.change(input, { target: { value: 'Rent' } });
    input.blur();
    fireEvent.change(row.querySelector('select')!, { target: { value: 'total_only' } });
    await waitFor(() => {
      expect(mockPut).toHaveBeenCalledTimes(1);
    });
    finishRename();

    await waitFor(() => {
      expect(mockPatch).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(within(row).getByLabelText('Category name')).toHaveValue('Rent');
    });
    expect(row.querySelector('select')).toHaveValue('total_only');
  });

  it('creates a category with the chosen kind', async () => {
    mockPost.mockResolvedValueOnce(ok(category({ id: 'cat-new', name: 'Salary', kind: 'income' })));
    renderScreen();
    await screen.findByText('Hobbies');

    fireEvent.change(screen.getByPlaceholderText('New category name'), {
      target: { value: ' Salary ' },
    });
    fireEvent.change(document.getElementById('new-category-kind')!, {
      target: { value: 'income' },
    });
    fireEvent.click(screen.getByText('Add category'));

    expect(await screen.findByText('Salary')).toBeTruthy();
    expect(mockPost).toHaveBeenCalledWith('/categories', { name: 'Salary', kind: 'income' });
    expect(screen.getByPlaceholderText('New category name')).toHaveValue('');
  });

  it('offers a retry when the list cannot be loaded', async () => {
    mockGet.mockRejectedValueOnce(apiError(500));
    renderScreen();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Failed to load categories. Please try again.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('Hobbies')).toBeTruthy();
  });
});
