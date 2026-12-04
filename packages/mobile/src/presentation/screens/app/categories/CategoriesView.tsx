import React, { useState } from 'react';
import { ActivityIndicator, ScrollView, Switch, Text, View } from 'react-native';
import { useIntl, type IntlShape } from 'react-intl';
import { isCategoryEditable } from '@power-budget/shared-app';
import type {
  CategoryDto,
  CategoryKindDto,
  CategoryPrivacyDto,
  UpdateCategoryDto,
} from '@power-budget/shared-app/contract';
import { Button } from '../../../components/Button.js';
import { Input } from '../../../components/Input.js';
import { Icon } from '../../../glass/atoms/Icon.js';
import { ICON_NAMES, type IconName } from '../../../glass/atoms/iconPaths.js';
import { StatusTag } from '../../../glass/atoms/StatusTag.js';
import { SegmentedControl } from '../../../glass/controls/SegmentedControl.js';
import { GlassPanel } from '../../../glass/material/GlassPanel.js';
import { BODY_FONT } from '../../../glass/controls/fonts.js';
import { makeStyles, useGlass } from '../../../theme/index.js';
import { usePlanStyles } from '../plan/planStyles.js';

/** Why the last change was rejected: 409 name taken, 403 read-only, else a failure. */
export type CategoryActionError = 'nameTaken' | 'readOnly' | 'failed';

export interface CategoriesViewProps {
  readonly categories: readonly CategoryDto[];
  readonly loading: boolean;
  readonly loadFailed: boolean;
  /** Every refusal not yet cleared by a new action, in the order they came. */
  readonly actionErrors: readonly CategoryActionError[];
  readonly adding: boolean;
  readonly onRetry: () => void;
  readonly onUpdate: (category: CategoryDto, changes: UpdateCategoryDto) => void;
  /** PRIV-001: the signed-in member's own level, settable on every category, built-in ones too. */
  readonly onPrivacyChange: (category: CategoryDto, privacy: CategoryPrivacyDto) => void;
  /** Resolves true when the category was created, so the form can clear. */
  readonly onAdd: (name: string, kind: CategoryKindDto) => Promise<boolean>;
}

const PRIVACY_LEVELS: readonly CategoryPrivacyDto[] = [
  'full_detail',
  'total_with_counts',
  'total_only',
];

const useStyles = makeStyles((glass) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: glass.space.md },
  tile: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: glass.radius.control,
    backgroundColor: glass.colors.clear,
  },
  text: { flex: 1, gap: 2 },
  name: {
    color: glass.colors.fg,
    fontFamily: 'Geist_600SemiBold',
    fontSize: glass.type.heading.mobile,
  },
  archivedName: { textDecorationLine: 'line-through' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: glass.space.xs },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  body: { color: glass.colors.fg, fontFamily: BODY_FONT, fontSize: glass.type.body.mobile },
}));

export function CategoriesView({
  categories,
  loading,
  loadFailed,
  actionErrors,
  adding,
  onRetry,
  onUpdate,
  onPrivacyChange,
  onAdd,
}: CategoriesViewProps): React.JSX.Element {
  const intl = useIntl();
  const glass = useGlass();
  const shared = usePlanStyles();

  return (
    <ScrollView contentContainerStyle={shared.page} keyboardShouldPersistTaps="handled">
      {actionErrors.map(renderActionError)}

      {loading ? (
        <View style={shared.centered}>
          <ActivityIndicator
            accessibilityLabel={intl.formatMessage({
              id: 'screen.categories.loading',
              defaultMessage: 'Loading categories…',
            })}
            color={glass.colors.fg}
          />
        </View>
      ) : null}

      {!loading && loadFailed ? (
        <GlassPanel material="tinted" depth={1} contentStyle={shared.panelContent}>
          <Text accessibilityRole="alert" style={shared.noticeText}>
            {intl.formatMessage({
              id: 'screen.categories.error',
              defaultMessage: 'Failed to load categories. Please try again.',
            })}
          </Text>
          <Button variant="secondary" onPress={onRetry}>
            {intl.formatMessage({ id: 'plan.retry', defaultMessage: 'Try again' })}
          </Button>
        </GlassPanel>
      ) : null}

      {!loading && !loadFailed && categories.length === 0 ? (
        <GlassPanel material="frosted" depth={1} contentStyle={shared.panelContent}>
          <Text style={shared.label}>
            {intl.formatMessage({
              id: 'screen.categories.empty',
              defaultMessage: 'No categories yet. Add one below.',
            })}
          </Text>
        </GlassPanel>
      ) : null}

      {!loading && !loadFailed
        ? categories.map((category, index) => (
            <CategoryItem
              key={category.id}
              category={category}
              index={index}
              onUpdate={onUpdate}
              onPrivacyChange={onPrivacyChange}
            />
          ))
        : null}

      {!loading && !loadFailed ? <AddCategoryForm adding={adding} onAdd={onAdd} /> : null}
    </ScrollView>
  );
}

function CategoryItem({
  category,
  index,
  onUpdate,
  onPrivacyChange,
}: {
  readonly category: CategoryDto;
  readonly index: number;
  readonly onUpdate: (category: CategoryDto, changes: UpdateCategoryDto) => void;
  readonly onPrivacyChange: (category: CategoryDto, privacy: CategoryPrivacyDto) => void;
}): React.JSX.Element {
  const intl = useIntl();
  const glass = useGlass();
  const shared = usePlanStyles();
  const styles = useStyles();
  const [editing, setEditing] = useState(false);
  // Seeded system categories are shared by every household and cannot be changed.
  const editable = isCategoryEditable(category);

  return (
    <GlassPanel
      material="frosted"
      depth={1}
      rise={index}
      decor={{ specular: true }}
      contentStyle={shared.panelContent}
    >
      <View style={styles.row}>
        <View style={styles.tile}>
          <Icon name={iconOf(category.icon)} size={22} color={glass.colors.fg} />
        </View>
        <View style={styles.text}>
          <Text style={[styles.name, category.archived ? styles.archivedName : null]}>
            {category.name}
          </Text>
          <Text style={shared.caption}>{kindLabel(intl, category.kind)}</Text>
        </View>
      </View>
      <View style={styles.tags}>
        <StatusTag kind="neutral" icon="lock" label={privacyLabel(intl, category.privacy)} />
        {category.archived ? (
          <StatusTag
            kind="neutral"
            icon="clock"
            label={intl.formatMessage({
              id: 'screen.categories.archive.label',
              defaultMessage: 'Archived',
            })}
          />
        ) : null}
        {!editable ? (
          <StatusTag
            kind="neutral"
            icon="check"
            label={intl.formatMessage({
              id: 'screen.categories.system',
              defaultMessage: 'Built-in',
            })}
          />
        ) : null}
      </View>
      {!editing ? (
        <Button
          variant="secondary"
          accessibilityLabel={intl.formatMessage(
            { id: 'categories.editAria', defaultMessage: 'Edit {name}' },
            { name: category.name },
          )}
          onPress={() => {
            setEditing(true);
          }}
        >
          {intl.formatMessage({ id: 'categories.edit', defaultMessage: 'Edit' })}
        </Button>
      ) : null}
      {editing ? (
        <CategoryEditor
          category={category}
          editable={editable}
          onUpdate={onUpdate}
          onPrivacyChange={onPrivacyChange}
          onDone={() => {
            setEditing(false);
          }}
        />
      ) : null}
    </GlassPanel>
  );
}

function CategoryEditor({
  category,
  editable,
  onUpdate,
  onPrivacyChange,
  onDone,
}: {
  readonly category: CategoryDto;
  /** Built-in categories keep their name and archive state; only the member's privacy is theirs to set. */
  readonly editable: boolean;
  readonly onUpdate: (category: CategoryDto, changes: UpdateCategoryDto) => void;
  readonly onPrivacyChange: (category: CategoryDto, privacy: CategoryPrivacyDto) => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const intl = useIntl();
  const styles = useStyles();
  const [draftName, setDraftName] = useState(category.name);

  // A blank or unchanged name sends nothing; the field goes back to the saved name.
  function commitName(): boolean {
    const trimmed = draftName.trim();
    if (trimmed !== '' && trimmed !== category.name) {
      onUpdate(category, { name: trimmed });

      return true;
    }
    setDraftName(category.name);

    return false;
  }

  function handleDone(): void {
    if (editable) {
      commitName();
    }
    onDone();
  }

  return (
    <View>
      {editable ? (
        <Input
          label={intl.formatMessage({
            id: 'screen.categories.rename.label',
            defaultMessage: 'Name',
          })}
          value={draftName}
          onChangeText={setDraftName}
          autoCapitalize="sentences"
        />
      ) : null}
      <SegmentedControl<CategoryPrivacyDto>
        label={intl.formatMessage({
          id: 'screen.categories.privacy.ownLabel',
          defaultMessage: 'What your partner sees of your transactions',
        })}
        options={PRIVACY_LEVELS.map((value) => ({ value, label: privacyLabel(intl, value) }))}
        value={category.privacy}
        onChange={(privacy) => {
          onPrivacyChange(category, privacy);
        }}
      />
      {editable ? (
        <View style={styles.switchRow}>
          <Text style={styles.body}>
            {intl.formatMessage({
              id: 'screen.categories.archive.label',
              defaultMessage: 'Archived',
            })}
          </Text>
          <Switch
            accessibilityLabel={intl.formatMessage({
              id: 'screen.categories.archive.label',
              defaultMessage: 'Archived',
            })}
            value={category.archived}
            onValueChange={(archived) => {
              onUpdate(category, { archived });
            }}
          />
        </View>
      ) : null}
      <Button variant="secondary" onPress={handleDone}>
        {intl.formatMessage({ id: 'categories.done', defaultMessage: 'Done' })}
      </Button>
    </View>
  );
}

function AddCategoryForm({
  adding,
  onAdd,
}: {
  readonly adding: boolean;
  readonly onAdd: (name: string, kind: CategoryKindDto) => Promise<boolean>;
}): React.JSX.Element {
  const intl = useIntl();
  const shared = usePlanStyles();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<CategoryKindDto>('expense');
  const kinds: readonly CategoryKindDto[] = ['expense', 'income'];

  function handleSubmit(): void {
    const trimmed = name.trim();
    if (trimmed === '') {
      return;
    }
    const submitted = name;
    void onAdd(trimmed, kind).then((created) => {
      // A name typed while the request was pending stays; only the submitted draft clears.
      if (created) {
        setName((current) => (current === submitted ? '' : current));
      }
    });
  }

  return (
    <GlassPanel
      material="frosted"
      depth={1}
      rise={1}
      decor={{ specular: true }}
      contentStyle={shared.panelContent}
    >
      <Text style={shared.panelTitle}>
        {intl.formatMessage({ id: 'categories.new.title', defaultMessage: 'New category' })}
      </Text>
      <Input
        label={intl.formatMessage({
          id: 'screen.categories.add.placeholder',
          defaultMessage: 'New category name',
        })}
        value={name}
        onChangeText={setName}
        autoCapitalize="sentences"
      />
      <SegmentedControl<CategoryKindDto>
        label={intl.formatMessage({ id: 'screen.categories.kind.label', defaultMessage: 'Type' })}
        options={kinds.map((value) => ({ value, label: kindLabel(intl, value) }))}
        value={kind}
        onChange={setKind}
      />
      <Button variant="primary" loading={adding} onPress={handleSubmit}>
        {intl.formatMessage({ id: 'screen.categories.add', defaultMessage: 'Add category' })}
      </Button>
    </GlassPanel>
  );
}

function renderActionError(error: CategoryActionError, index: number): React.JSX.Element {
  return <ActionError key={`${index}-${error}`} error={error} />;
}

function ActionError({ error }: { readonly error: CategoryActionError }): React.JSX.Element {
  const intl = useIntl();
  const shared = usePlanStyles();

  return (
    <GlassPanel material="tinted" depth={1} contentStyle={shared.panelContent}>
      <Text accessibilityRole="alert" style={shared.noticeText}>
        {actionErrorText(intl, error)}
      </Text>
    </GlassPanel>
  );
}

function actionErrorText(intl: IntlShape, error: CategoryActionError): string {
  switch (error) {
    case 'nameTaken':
      return intl.formatMessage({
        id: 'screen.categories.error.nameTaken',
        defaultMessage: 'A category with this name already exists.',
      });
    case 'readOnly':
      return intl.formatMessage({
        id: 'screen.categories.error.readOnly',
        defaultMessage: 'Built-in categories cannot be changed.',
      });
    case 'failed':
      return intl.formatMessage({
        id: 'screen.categories.error.saveFailed',
        defaultMessage: 'Could not save the category. Please try again.',
      });
  }
}

function kindLabel(intl: IntlShape, kind: CategoryKindDto): string {
  return kind === 'income'
    ? intl.formatMessage({ id: 'screen.categories.kind.income', defaultMessage: 'Income' })
    : intl.formatMessage({ id: 'screen.categories.kind.expense', defaultMessage: 'Expense' });
}

function privacyLabel(intl: IntlShape, privacy: CategoryPrivacyDto): string {
  switch (privacy) {
    case 'full_detail':
      return intl.formatMessage({
        id: 'screen.categories.privacy.fullDetail',
        defaultMessage: 'Full detail',
      });
    case 'total_with_counts':
      return intl.formatMessage({
        id: 'screen.categories.privacy.totalWithCounts',
        defaultMessage: 'Totals and counts',
      });
    case 'total_only':
      return intl.formatMessage({
        id: 'screen.categories.privacy.totalOnly',
        defaultMessage: 'Totals only',
      });
  }
}

function iconOf(icon: string): IconName {
  for (const name of ICON_NAMES) {
    if (name === icon) {
      return name;
    }
  }

  return 'tag';
}
