import React, { useCallback, useEffect, useRef, useState } from 'react';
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

/** Marks a failure reported in `reported` and says whether it was before. Primitives cannot be tracked: always new. */
function isReported(reported: WeakSet<object>, failure: unknown): boolean {
  if (typeof failure !== 'object' || failure === null) {
    return false;
  }
  const seen = reported.has(failure);
  reported.add(failure);

  return seen;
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
  // Per screen instance: a closed screen must not mark a failure reported for the one that replaces it.
  const reportedFailures = useRef(new WeakSet<object>());
  const [actionErrors, setActionErrors] = useState<CategoryActionError[]>([]);
  /** Adds one message per refusal; a refusal this screen already reported (its callers share a queue outcome) is skipped. */
  const reportFailures = useCallback((failures: readonly unknown[]): void => {
    const reported = reportedFailures.current;
    const fresh = failures.filter((failure) => !isReported(reported, failure));
    setActionErrors((prev) => [...prev, ...fresh.map(toActionError)]);
  }, []);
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
      setActionErrors([]);
      setCategories((prev) => applyChanges(prev, category.id, changes));
      const outcome = await categoryWrites.request(category, changes);
      if (outcome.settled) {
        setCategories((prev) => replaceKeepingPrivacy(prev, outcome.row));
      }
      if (outcome.failed) {
        reportFailures([outcome.failure]);
      }
    },
    [reportFailures],
  );

  /**
   * PRIV-001: the level is the signed-in member's own; the API never takes a partner's.
   * Changes of one category are sent one at a time, so the level chosen last is the one
   * saved and shown, whatever order the answers arrive in.
   */
  const updatePrivacy = useCallback(
    async (category: CategoryDto, privacy: CategoryPrivacyDto): Promise<void> => {
      setActionErrors([]);
      setCategories((prev) => withPrivacy(prev, category.id, privacy));
      const outcome = await ownPrivacyWrites.request(category, privacy);
      setCategories((prev) => withPrivacy(prev, category.id, outcome.level));
      reportFailures(outcome.failures);
    },
    [reportFailures],
  );

  async function add(name: string, kind: CategoryKindDto): Promise<boolean> {
    setAdding(true);
    setActionErrors([]);
    try {
      const created = await categoriesApi.create({ name, kind });
      categoryWrites.confirm([created]);
      setCategories((prev) => [...prev, created]);

      return true;
    } catch (err) {
      reportFailures([err]);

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
      actionErrors={actionErrors}
      adding={adding}
      onRetry={retry}
      onUpdate={handleUpdate}
      onPrivacyChange={handlePrivacyChange}
      onAdd={add}
    />
  );
}
