import { categoriesApi, referenceCatalogue } from '../../../composition.js';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { readApiError } from '@power-budget/shared-app';
import type {
  CategoryDto,
  CategoryKindDto,
  CategoryPrivacyDto,
  UpdateCategoryDto,
} from '@power-budget/shared-app/contract';
import {
  OwnPrivacyWrites,
  type OwnPrivacyOutcome,
} from '../../../application/categories/OwnPrivacyWrites.js';
import { CategoriesView, type CategoryActionError } from './CategoriesView.js';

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

/** Puts back only the fields a rejected edit touched, so a concurrent edit of the row survives. */
function revertChanges(
  list: CategoryDto[],
  original: CategoryDto,
  changes: UpdateCategoryDto,
): CategoryDto[] {
  const previous: UpdateCategoryDto = {};
  if (changes.name !== undefined) {
    previous.name = original.name;
  }
  if (changes.archived !== undefined) {
    previous.archived = original.archived;
  }

  return applyChanges(list, original.id, previous);
}

export function CategoriesScreen(): React.JSX.Element {
  const [categories, setCategories] = useState<CategoryDto[]>([]);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [adding, setAdding] = useState(false);
  const [actionError, setActionError] = useState<CategoryActionError | null>(null);

  // Per category, the number of the newest privacy edit or subscription of this screen: an
  // outcome that is not of the newest one is stale and is dropped.
  const privacySeq = useRef(new Map<string, number>());

  const seqOf = useCallback((categoryId: string): number => {
    return privacySeq.current.get(categoryId) ?? 0;
  }, []);

  const newerEdit = useCallback((categoryId: string): number => {
    const next = (privacySeq.current.get(categoryId) ?? 0) + 1;
    privacySeq.current.set(categoryId, next);

    return next;
  }, []);

  const settlePrivacy = useCallback(
    async (categoryId: string, seq: number, outcome: Promise<OwnPrivacyOutcome>): Promise<void> => {
      const settled = await outcome;
      if (seqOf(categoryId) !== seq) {
        return;
      }
      setCategories((prev) => withPrivacy(prev, categoryId, settled.level));
      if (settled.failed) {
        setActionError(toActionError(settled.failure));
      }
    },
    [seqOf],
  );

  const fetchCategories = useCallback(async (): Promise<void> => {
    setLoadState('loading');
    // A write of an earlier screen may still be pending: this screen shows its outcome too.
    const pending = [...ownPrivacyWrites.pending()];
    try {
      // Archived categories are listed too, so they can be restored.
      setCategories(await categoriesApi.list({ includeArchived: true }));
      setLoadState('idle');
    } catch {
      setLoadState('error');
    }
    // Each pending outcome is followed on its own, so a slow one never holds back another.
    for (const [categoryId, outcome] of pending) {
      void settlePrivacy(categoryId, seqOf(categoryId), outcome);
    }
  }, [settlePrivacy, seqOf]);

  useEffect(() => {
    void fetchCategories();
  }, [fetchCategories]);

  const update = useCallback(
    async (category: CategoryDto, changes: UpdateCategoryDto): Promise<void> => {
      setActionError(null);
      setCategories((prev) => applyChanges(prev, category.id, changes));
      try {
        const updated = await categoriesApi.update(category.id, changes);
        referenceCatalogue.invalidate();
        setCategories((prev) => replaceKeepingPrivacy(prev, updated));
      } catch (err) {
        setCategories((prev) => revertChanges(prev, category, changes));
        setActionError(toActionError(err));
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
      const seq = newerEdit(category.id);
      const outcome = await ownPrivacyWrites.request(category, privacy);
      // Every call of a category gets the same outcome, also a screen opened while a
      // write of an earlier one is still pending.
      if (seqOf(category.id) !== seq) {
        return;
      }
      setCategories((prev) => withPrivacy(prev, category.id, outcome.level));
      if (outcome.failed) {
        setActionError(toActionError(outcome.failure));
      }
    },
    [newerEdit, seqOf],
  );

  async function add(name: string, kind: CategoryKindDto): Promise<boolean> {
    setAdding(true);
    setActionError(null);
    try {
      const created = await categoriesApi.create({ name, kind });
      referenceCatalogue.invalidate();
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
