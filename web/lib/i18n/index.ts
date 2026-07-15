import { en } from './messages/en';

export type Locale = 'en';
export type MessageKey = keyof typeof en;

const messages: Record<Locale, Record<MessageKey, string>> = { en };

export function t(key: MessageKey, locale: Locale = 'en'): string {
  return messages[locale][key];
}
