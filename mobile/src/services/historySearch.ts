import {
  ContentInputType,
  GeneratedScriptItem,
  OutputLanguage,
  WritingStyle
} from '../types/models';
import { formatDateKeyDdMmYyyy, toLocalDateKey } from './historyGrouping';
import {
  getWritingStyleLabel,
  normalizeWritingStyle
} from './writingStyleHelpers';

export interface HistoryFilterCriteria {
  query: string;
  inputType: 'all' | ContentInputType;
  outputLanguage: 'all' | OutputLanguage;
  writingStyle: 'all' | WritingStyle;
}

export const DEFAULT_HISTORY_FILTERS: HistoryFilterCriteria = {
  query: '',
  inputType: 'all',
  outputLanguage: 'all',
  writingStyle: 'all'
};

export interface ParsedSearchQuery {
  phrases: string[];
  tokens: string[];
}

/**
 * Normalizes text for case-insensitive and Vietnamese diacritic-insensitive matching:
 * - Unicode NFD decomposition + stripping combining diacritical marks
 * - Explicit đ/Đ -> d conversion
 * - Lowercase + normalized single spaces
 */
export function normalizeSearchText(input: string): string {
  if (!input) return '';
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses a user search query supporting both:
 * - Exact phrases wrapped in straight (`"..."`) or iOS smart (`“...”`) quotes
 * - Standard whitespace-separated keywords (all must match)
 */
export function parseSearchQuery(rawQuery: string): ParsedSearchQuery {
  const phrases: string[] = [];
  const quoteRegex = /["“]([^"”]+)["”]/g;

  const remainder = rawQuery.replace(quoteRegex, (_full, inner: string) => {
    const normalizedPhrase = normalizeSearchText(inner);
    if (normalizedPhrase.length > 0) {
      phrases.push(normalizedPhrase);
    }
    return ' ';
  });

  // Strip any leftover unmatched quote characters before splitting tokens
  const cleanedRemainder = normalizeSearchText(
    remainder.replace(/["“”]/g, ' ')
  );
  const tokens = cleanedRemainder
    ? cleanedRemainder.split(' ').filter((tok) => tok.length > 0)
    : [];

  return { phrases, tokens };
}

/**
 * Builds the normalized searchable corpus for a history record covering:
 * - Complete 60s video script (HOOK, NỘI DUNG CHÍNH, KẾT MỞ / MAIN BODY, SOFT CLOSING)
 * - Social media post (BÀI ĐĂNG MẠNG XÃ HỘI)
 * - Local creation date (`dd/MM/yyyy`)
 * - Writing style labels in both Vietnamese and English
 */
export function buildHistorySearchableText(item: GeneratedScriptItem): string {
  const localDateKey = toLocalDateKey(item.createdAt);
  const formattedDate = formatDateKeyDdMmYyyy(localDateKey, '');
  const styleKey = normalizeWritingStyle(item.writingStyle);
  const styleVi = getWritingStyleLabel(styleKey, 'vi');
  const styleEn = getWritingStyleLabel(styleKey, 'en');

  return normalizeSearchText(
    [
      item.videoScript60s,
      item.socialPost,
      formattedDate,
      styleVi,
      styleEn,
      styleKey
    ]
      .filter(Boolean)
      .join(' ')
  );
}

/**
 * Counts active facet filters (Input Type, Language, Writing Style), excluding the search text.
 */
export function countActiveHistoryFilters(
  filters: HistoryFilterCriteria
): number {
  let count = 0;
  if (filters.inputType !== 'all') count += 1;
  if (filters.outputLanguage !== 'all') count += 1;
  if (filters.writingStyle !== 'all') count += 1;
  return count;
}

/**
 * Returns true when either a search query or any facet filter is active.
 */
export function hasActiveHistoryQueryOrFilters(
  filters: HistoryFilterCriteria
): boolean {
  return (
    filters.query.trim().length > 0 || countActiveHistoryFilters(filters) > 0
  );
}

/**
 * Filters history items by search query (exact quoted phrases + keywords,
 * case- and Vietnamese-diacritic-insensitive) combined with Input Type,
 * Output Language, and Writing Style filters. Pure function (never mutates input).
 */
export function filterHistoryItems(
  items: readonly GeneratedScriptItem[],
  filters: HistoryFilterCriteria
): GeneratedScriptItem[] {
  const parsed = parseSearchQuery(filters.query);
  const hasQuery = parsed.phrases.length > 0 || parsed.tokens.length > 0;
  const hasFacet = countActiveHistoryFilters(filters) > 0;

  if (!hasQuery && !hasFacet) {
    return items.slice();
  }

  return items.filter((item) => {
    const resolvedType: ContentInputType = item.inputType ?? 'audio';
    if (filters.inputType !== 'all' && resolvedType !== filters.inputType) {
      return false;
    }

    if (
      filters.outputLanguage !== 'all' &&
      item.outputLanguage !== filters.outputLanguage
    ) {
      return false;
    }

    if (filters.writingStyle !== 'all') {
      const resolvedStyle = normalizeWritingStyle(item.writingStyle);
      if (resolvedStyle !== filters.writingStyle) {
        return false;
      }
    }

    if (!hasQuery) {
      return true;
    }

    const haystack = buildHistorySearchableText(item);

    for (const phrase of parsed.phrases) {
      if (!haystack.includes(phrase)) {
        return false;
      }
    }

    for (const token of parsed.tokens) {
      if (!haystack.includes(token)) {
        return false;
      }
    }

    return true;
  });
}
