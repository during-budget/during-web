import { t, type Locale } from '@/lib/i18n';

/**
 * Default category seed (source: _docs/domain-reference.md §1). Used to seed a
 * user's categoryTemplate on first use; account creation then copies the
 * template into account-scoped category rows.
 *
 * i18n is the factory that stamps the initial name (current UI language at
 * seed time); the stored name is a plain string the user owns from then on.
 *
 * Order is fixed: expense list, income list, then the two Etc defaults —
 * default-expense second-to-last, default-income last. Code identifies the
 * Etc rows by isDefault, never by position.
 */

export interface DefaultCategorySeed {
  name: string;
  emoji: string;
  type: 'expense' | 'income';
  isDefault: boolean;
  sortOrder: number;
}

export function defaultCategorySeeds(locale: Locale = 'en'): DefaultCategorySeed[] {
  const rows: Array<Omit<DefaultCategorySeed, 'sortOrder'>> = [
    // Expense
    { name: t('category.seed.food', locale), emoji: '🍚', type: 'expense', isDefault: false },
    { name: t('category.seed.transport', locale), emoji: '🚉', type: 'expense', isDefault: false },
    { name: t('category.seed.living', locale), emoji: '🛒', type: 'expense', isDefault: false },
    { name: t('category.seed.shopping', locale), emoji: '🛍️', type: 'expense', isDefault: false },
    { name: t('category.seed.cultureLeisure', locale), emoji: '🎬', type: 'expense', isDefault: false },
    { name: t('category.seed.housingUtilities', locale), emoji: '🏠', type: 'expense', isDefault: false },
    { name: t('category.seed.medicalHealth', locale), emoji: '🏥', type: 'expense', isDefault: false },
    { name: t('category.seed.events', locale), emoji: '💌', type: 'expense', isDefault: false },
    // Income
    { name: t('category.seed.salary', locale), emoji: '💰', type: 'income', isDefault: false },
    { name: t('category.seed.allowance', locale), emoji: '💵', type: 'income', isDefault: false },
    { name: t('category.seed.interest', locale), emoji: '🏦', type: 'income', isDefault: false },
    { name: t('category.seed.benefits', locale), emoji: '👍', type: 'income', isDefault: false },
    { name: t('category.seed.secondhand', locale), emoji: '♻️', type: 'income', isDefault: false },
    // The two Etc fallbacks — always last, always tracksActual (no categoryGoal row is ever created for them)
    { name: t('category.seed.etcExpense', locale), emoji: '💸', type: 'expense', isDefault: true },
    { name: t('category.seed.etcIncome', locale), emoji: '💵', type: 'income', isDefault: true },
  ];
  return rows.map((row, i) => ({ ...row, sortOrder: i }));
}
