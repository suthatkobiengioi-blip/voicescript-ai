import { GeneratedScriptItem, OutputLanguage } from '../types/models';
import { parseVideoScriptSections } from './scriptFormatHelpers';
import { stripScriptSectionHeaders } from './speechHelpers';

export const UNKNOWN_DATE_KEY = 'unknown';

export interface HistoryDateSection<
  T extends { createdAt: string } = GeneratedScriptItem
> {
  /** Local calendar key in `YYYY-MM-DD` format (or `unknown` for invalid dates). */
  dateKey: string;
  /** Human-readable date title in `dd/MM/yyyy` format. */
  title: string;
  /** Total records under this local calendar date. */
  count: number;
  /** Records sorted descending by timestamp (newest first). */
  data: T[];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseTimestamp(value: string | Date): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Normalizes a timestamp into a LOCAL calendar `YYYY-MM-DD` key
 * (never UTC `toISOString().slice(0, 10)`) so late-night / early-morning
 * recordings always land on the user's true local date.
 */
export function toLocalDateKey(createdAt: string | Date): string {
  const date = parseTimestamp(createdAt);
  if (!date) return UNKNOWN_DATE_KEY;
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  return `${year}-${month}-${day}`;
}

/**
 * Formats a `YYYY-MM-DD` key into `dd/MM/yyyy` for History section headers.
 */
export function formatDateKeyDdMmYyyy(
  dateKey: string,
  unknownFallback = '—'
): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return unknownFallback;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * Formats a timestamp into local `HH:mm` for compact history rows.
 */
export function formatLocalTimeHm(createdAt: string | Date): string {
  const date = parseTimestamp(createdAt);
  if (!date) return '--:--';
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/**
 * Formats a timestamp into local `dd/MM/yyyy • HH:mm` for the History Detail modal.
 */
export function formatLocalDateTime(createdAt: string | Date): string {
  const dateKey = toLocalDateKey(createdAt);
  if (dateKey === UNKNOWN_DATE_KEY) return '—';
  return `${formatDateKeyDdMmYyyy(dateKey)} • ${formatLocalTimeHm(createdAt)}`;
}

/**
 * Groups history items by local calendar date (`YYYY-MM-DD`), sorting both
 * date sections and items within each section descending (newest first).
 * Pure function: never mutates the input array.
 */
export function groupHistoryByLocalDate<T extends { createdAt: string }>(
  items: readonly T[]
): HistoryDateSection<T>[] {
  if (items.length === 0) return [];

  const decorated = items.map((item, originalIndex) => {
    const parsed = parseTimestamp(item.createdAt);
    return {
      item,
      originalIndex,
      timestampMs: parsed ? parsed.getTime() : Number.NEGATIVE_INFINITY,
      dateKey: parsed ? toLocalDateKey(parsed) : UNKNOWN_DATE_KEY
    };
  });

  // Sort newest first; preserve original order as deterministic tiebreaker
  decorated.sort((a, b) => {
    if (b.timestampMs !== a.timestampMs) {
      return b.timestampMs - a.timestampMs;
    }
    return a.originalIndex - b.originalIndex;
  });

  const bucketMap = new Map<string, T[]>();
  for (const entry of decorated) {
    const existing = bucketMap.get(entry.dateKey);
    if (existing) {
      existing.push(entry.item);
    } else {
      bucketMap.set(entry.dateKey, [entry.item]);
    }
  }

  const sortedKeys = Array.from(bucketMap.keys()).sort((a, b) => {
    if (a === UNKNOWN_DATE_KEY) return 1;
    if (b === UNKNOWN_DATE_KEY) return -1;
    return b.localeCompare(a);
  });

  return sortedKeys.map((dateKey) => {
    const data = bucketMap.get(dateKey) ?? [];
    return {
      dateKey,
      title: formatDateKeyDdMmYyyy(dateKey),
      count: data.length,
      data
    };
  });
}

/**
 * Extracts a clean 1-line HOOK preview for compact Master list rows
 * without bracket labels ([HOOK 0-3s]) or markdown noise.
 */
export function extractHistoryHookPreview(
  videoScript60s: string,
  outputLanguage?: OutputLanguage,
  fallbackText?: string
): string {
  const sections = parseVideoScriptSections(videoScript60s, outputLanguage);
  if (sections && sections.length > 0) {
    const hookSection = sections.find((s) => s.kind === 'hook') ?? sections[0];
    const singleLine = hookSection.content.replace(/\s+/g, ' ').trim();
    if (singleLine) return singleLine;
  }

  const stripped = stripScriptSectionHeaders(videoScript60s)
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (stripped) {
    return stripped.replace(/\s+/g, ' ').trim();
  }

  const fallback = (fallbackText || videoScript60s || '')
    .replace(/\s+/g, ' ')
    .trim();
  return fallback;
}
