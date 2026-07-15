/**
 * English messages. All UI text goes through this layer (message key → value);
 * adding a language later = adding one more file shaped like this.
 *
 * The category.seed.* values are used ONLY at seed time: they are copied into
 * categoryTemplate / category rows as plain strings (category names are DATA,
 * not i18n keys — CLAUDE.md "Language and i18n").
 */
export const en = {
  'category.seed.food': 'Food',
  'category.seed.transport': 'Transport',
  'category.seed.living': 'Living',
  'category.seed.shopping': 'Shopping',
  'category.seed.cultureLeisure': 'Culture/Leisure',
  'category.seed.housingUtilities': 'Housing/Utilities',
  'category.seed.medicalHealth': 'Medical/Health',
  'category.seed.events': 'Events',
  'category.seed.salary': 'Salary',
  'category.seed.allowance': 'Allowance',
  'category.seed.interest': 'Interest',
  'category.seed.benefits': 'Benefits',
  'category.seed.secondhand': 'Secondhand',
  'category.seed.etcExpense': 'Etc',
  'category.seed.etcIncome': 'Etc',
} as const;
