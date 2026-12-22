import {
  ContentInputType,
  GeneratedScriptItem,
  OutputLanguage,
  WritingStyle
} from '../types/models';
import {
  formatDateKeyDdMmYyyy,
  toLocalDateKey,
  UNKNOWN_DATE_KEY
} from './historyGrouping';
import {
  getWritingStyleLabel,
  normalizeWritingStyle
} from './writingStyleHelpers';

export interface HistoryFilterCriteria {
  query: string;
  inputType: 'all' | ContentInputType;
  outputLanguage: 'all' | OutputLanguage;
  writingStyle: 'all' | WritingStyle;
  /** Local `YYYY-MM-DD` key, or `null` for all dates. */
  dateKey: string | null;
}

export const DEFAULT_HISTORY_FILTERS: HistoryFilterCriteria = {
  query: '',
  inputType: 'all',
  outputLanguage: 'all',
  writingStyle: 'all',
  dateKey: null
};

export interface HistoryDateOption {
  /** Local calendar key `YYYY-MM-DD`. */
  dateKey: string;
  /** Human-readable `dd/MM/yyyy` label. */
  label: string;
  /** Number of history items recorded on this local date. */
  count: number;
}

export interface ParsedSearchQuery {
  phrases: string[];
  tokens: string[];
}

/**
 * Returns today's local `YYYY-MM-DD` key using the device's local timezone.
 */
export function getTodayLocalDateKey(now: Date = new Date()): string {
  return toLocalDateKey(now);
}

/**
 * Extracts distinct local calendar dates present in history items,
 * sorted descending (newest first), formatted as `dd/MM/yyyy` with item counts.
 */
export function extractAvailableHistoryDates(
  items: readonly { createdAt: string }[]
): HistoryDateOption[] {
  const counts = new Map<string, number>();

  for (const item of items) {
    const key = toLocalDateKey(item.createdAt);
    if (key === UNKNOWN_DATE_KEY) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return Array.from(counts.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([dateKey, count]) => ({
      dateKey,
      label: formatDateKeyDdMmYyyy(dateKey),
      count
    }));
}

export interface CalendarDayCell {
  /** Local `YYYY-MM-DD` key for this cell, or `null` for leading/trailing padding cells. */
  dateKey: string | null;
  day: number | null;
}

/**
 * Parses a manual date string in `dd/MM/yyyy` (or `d/M/yyyy`, tolerating `-` separators)
 * into a local `YYYY-MM-DD` key via `toLocalDateKey`.
 * Strictly validates real calendar dates (rejects 32/12/2026, 30/02/2026, 29/02/2025, etc.).
 */
export function parseDateInputToLocalKey(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const match = /^(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{4})$/.exec(
    trimmed
  );
  if (!match) return null;

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);

  if (
    !Number.isInteger(day) ||
    !Number.isInteger(month) ||
    !Number.isInteger(year) ||
    year < 1900 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }

  // Construct in local timezone and verify JS Date did not roll over an invalid calendar date
  const candidate = new Date(year, month - 1, day, 12, 0, 0);
  if (
    candidate.getFullYear() !== year ||
    candidate.getMonth() !== month - 1 ||
    candidate.getDate() !== day
  ) {
    return null;
  }

  const key = toLocalDateKey(candidate);
  return key === UNKNOWN_DATE_KEY ? null : key;
}

/**
 * Builds a Monday-first 7-column calendar grid for a given year and 1-based month (1..12).
 * Uses local calendar dates exclusively to stay 100% consistent with `toLocalDateKey`.
 */
export function buildMonthCalendarGrid(
  year: number,
  month1Based: number
): CalendarDayCell[] {
  const firstDay = new Date(year, month1Based - 1, 1, 12, 0, 0);
  const daysInMonth = new Date(year, month1Based, 0, 12, 0, 0).getDate();
  // Convert JS Sunday=0..Saturday=6 into Monday=0..Sunday=6
  const leadingBlanks = (firstDay.getDay() + 6) % 7;

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < leadingBlanks; i += 1) {
    cells.push({ dateKey: null, day: null });
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateKey = toLocalDateKey(new Date(year, month1Based - 1, day, 12, 0, 0));
    cells.push({ dateKey, day });
  }

  const remainder = cells.length % 7;
  if (remainder !== 0) {
    for (let i = 0; i < 7 - remainder; i += 1) {
      cells.push({ dateKey: null, day: null });
    }
  }

  return cells;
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
 * Counts active facet filters (Date, Input Type, Language, Writing Style),
 * excluding the search text.
 */
export function countActiveHistoryFilters(
  filters: HistoryFilterCriteria
): number {
  let count = 0;
  if (filters.dateKey !== null) count += 1;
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
 * case- and Vietnamese-diacritic-insensitive) combined with local Date (`dateKey`),
 * Input Type, Output Language, and Writing Style filters. Pure function (never mutates input).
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
    if (
      filters.dateKey !== null &&
      toLocalDateKey(item.createdAt) !== filters.dateKey
    ) {
      return false;
    }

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
