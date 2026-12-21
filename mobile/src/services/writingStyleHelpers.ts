import { getStrings } from '../i18n/strings';
import { UiLanguage, WritingStyle } from '../types/models';

export const DEFAULT_WRITING_STYLE: WritingStyle = 'natural';

export const WRITING_STYLE_OPTIONS: ReadonlyArray<{
  key: WritingStyle;
  icon:
    | 'chatbubble-ellipses-outline'
    | 'briefcase-outline'
    | 'happy-outline'
    | 'sunny-outline'
    | 'book-outline'
    | 'pricetag-outline';
}> = [
  { key: 'natural', icon: 'chatbubble-ellipses-outline' },
  { key: 'professional', icon: 'briefcase-outline' },
  { key: 'humorous', icon: 'happy-outline' },
  { key: 'inspiring', icon: 'sunny-outline' },
  { key: 'storytelling', icon: 'book-outline' },
  { key: 'soft_sell', icon: 'pricetag-outline' }
];

const VALID_STYLES = new Set<string>(WRITING_STYLE_OPTIONS.map((o) => o.key));

export function isValidWritingStyle(value: unknown): value is WritingStyle {
  return typeof value === 'string' && VALID_STYLES.has(value);
}

export function normalizeWritingStyle(value: unknown): WritingStyle {
  return isValidWritingStyle(value) ? value : DEFAULT_WRITING_STYLE;
}

export function getWritingStyleLabel(
  style: WritingStyle | undefined,
  uiLang: UiLanguage
): string {
  const safe = normalizeWritingStyle(style);
  return getStrings(uiLang).writingStyles.options[safe];
}
