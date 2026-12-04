import React, { useCallback, useEffect, useState } from 'react';
import { readApiError } from '@power-budget/shared-app';
import type {
  CategoryDto,
  CategoryKindDto,
  CategoryPrivacyDto,
  UpdateCategoryDto,
} from '@power-budget/shared-app/contract';
import { CategoryWrites } from '../../../application/categories/CategoryWrites.js';
import { OwnPrivacyWrites } from '../../../application/categories/OwnPrivacyWrites.js';
import { categoriesApi } from '../../../infrastructure/index.js';
import { CategoriesView, type CategoryActionError } from './categories/CategoriesView.js';

// Shared by every screen instance, so a reopened screen queues behind a write still pending.
const categoryWrites = new CategoryWrites(categoriesApi);
const ownPrivacyWrites = new OwnPrivacyWrites(categoriesApi);

type LoadState = 'loading' | 'idle' | 'error';

function toActionError(err: unknown): CategoryActionError {
  switch (readApiError(err).status) {
    case 409:
      return 'nameTaken';
    case 403:
      return 'readOnly';
    default:
      return 'failed';
  }
}

function withPrivacy(list: CategoryDto[], id: string, privacy: CategoryPrivacyDto): CategoryDto[] {
  return list.map((category) => (category.id === id ? { ...category, privacy } : category));
}

/**
 * A rename or archive answer carries the privacy level as it was when the request ran.
 * The row keeps its own level: the member may have changed it since (PRIV-001), and
 * that change has its own queue and answer.
 */
function replaceKeepingPrivacy(list: CategoryDto[], next: CategoryDto): CategoryDto[] {
  return list.map((category) =>
    category.id === next.id ? { ...next, privacy: category.privacy } : category,
  );
}

function applyChanges(list: CategoryDto[], id: string, changes: UpdateCategoryDto): CategoryDto[] {
  return list.map((category) => (category.id === id ? { ...category, ...changes } : category));
}

export function CategoriesScreen(): React.JSX.Element {
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [adding, setAdding] = useState(false);
  const [actionError, setActionError] = useState<CategoryActionError | null>(null);
  const fetchCategories = useCallback(async (): Promise<void> => {
    setLoadState('loading');
    try {
      // Archived categories are listed too, so they can be restored.
      const listed = await categoriesApi.list({ includeArchived: true });
      categoryWrites.confirm(listed);
      setCategories(listed);
      setLoadState('idle');
    } catch {
      setLoadState('error');
    }
  }, []);

  useEffect(() => {
    void fetchCategories();
  }, [fetchCategories]);

  /**
   * Writes of one category are sent one at a time in the order made, so an older answer can
   * never overwrite a newer edit. The row shows the server's answer, or goes back to the last
   * confirmed row after a refusal, only once no later write of it is waiting.
   */
  const update = useCallback(
    async (category: CategoryDto, changes: UpdateCategoryDto): Promise<void> => {
      setActionError(null);
      setCategories((prev) => applyChanges(prev, category.id, changes));
      const outcome = await categoryWrites.request(category, changes);
      if (outcome.settled) {
        setCategories((prev) => replaceKeepingPrivacy(prev, outcome.row));
      }
      if (outcome.failed) {
        setActionError(toActionError(outcome.failure));
      }
    },
    [],
  );

  /**
   * PRIV-001: the level is the signed-in member's own; the API never takes a partner's.
   * Changes of one category are sent one at a time, so the level chosen last is the one
   * saved and shown, whatever order the answers arrive in.
   */
  const updatePrivacy = useCallback(
    async (category: CategoryDto, privacy: CategoryPrivacyDto): Promise<void> => {
      setActionError(null);
      setCategories((prev) => withPrivacy(prev, category.id, privacy));
      const outcome = await ownPrivacyWrites.request(category, privacy);
      setCategories((prev) => withPrivacy(prev, category.id, outcome.level));
      if (outcome.failed) {
        setActionError(toActionError(outcome.failure));
      }
    },
    [],
  );

  async function add(name: string, kind: CategoryKindDto): Promise<boolean> {
    setAdding(true);
    setActionError(null);
    try {
      const created = await categoriesApi.create({ name, kind });
      categoryWrites.confirm([created]);
      setCategories((prev) => [...prev, created]);

      return true;
    } catch (err) {
      setActionError(toActionError(err));

      return false;
    } finally {
      setAdding(false);
    }
  }

  function handleUpdate(category: CategoryDto, changes: UpdateCategoryDto): void {
    void update(category, changes);
  }

  function handlePrivacyChange(category: CategoryDto, privacy: CategoryPrivacyDto): void {
    void updatePrivacy(category, privacy);
  }

  function retry(): void {
    void fetchCategories();
  }

  return (
    <CategoriesView
      categories={categories}
      loading={loadState === 'loading'}
      loadFailed={loadState === 'error'}
      actionError={actionError}
      adding={adding}
      onRetry={retry}
      onUpdate={handleUpdate}
      onPrivacyChange={handlePrivacyChange}
      onAdd={add}
    />
  );
}
