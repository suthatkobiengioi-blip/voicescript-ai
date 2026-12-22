import { describe, expect, it } from 'vitest';
import {
  extractHistoryHookPreview,
  formatDateKeyDdMmYyyy,
  formatLocalDateTime,
  formatLocalTimeHm,
  groupHistoryByLocalDate,
  toLocalDateKey,
  UNKNOWN_DATE_KEY
} from '../services/historyGrouping';

function makeLocalIso(
  year: number,
  month1Based: number,
  day: number,
  hour: number,
  minute: number,
  second = 0
): string {
  return new Date(year, month1Based - 1, day, hour, minute, second).toISOString();
}

describe('historyGrouping — local date grouping & Master–Detail formatting', () => {
  it('normalizes timestamps to local YYYY-MM-DD keys without UTC date drift', () => {
    const earlyMorningLocal = new Date(2026, 11, 22, 0, 15, 0); // 00:15 local on 22/12/2026
    const lateNightLocal = new Date(2026, 11, 21, 23, 50, 0); // 23:50 local on 21/12/2026

    expect(toLocalDateKey(earlyMorningLocal)).toBe('2026-12-22');
    expect(toLocalDateKey(earlyMorningLocal.toISOString())).toBe('2026-12-22');
    expect(toLocalDateKey(lateNightLocal)).toBe('2026-12-21');
    expect(toLocalDateKey(lateNightLocal.toISOString())).toBe('2026-12-21');
    expect(toLocalDateKey('not-a-date')).toBe(UNKNOWN_DATE_KEY);
  });

  it('formats dd/MM/yyyy headers, HH:mm times, and dd/MM/yyyy • HH:mm timestamps cleanly', () => {
    expect(formatDateKeyDdMmYyyy('2026-01-05')).toBe('05/01/2026');
    expect(formatDateKeyDdMmYyyy('2026-12-22')).toBe('22/12/2026');
    expect(formatDateKeyDdMmYyyy(UNKNOWN_DATE_KEY)).toBe('—');

    const dt = new Date(2026, 11, 22, 8, 5, 0);
    expect(formatLocalTimeHm(dt)).toBe('08:05');
    expect(formatLocalDateTime(dt)).toBe('22/12/2026 • 08:05');
    expect(formatLocalTimeHm('invalid')).toBe('--:--');
    expect(formatLocalDateTime('invalid')).toBe('—');
  });

  it('groups items by local date descending, sorts items newest-first inside each date, and counts accurately', () => {
    const items = [
      { id: 'older-day-morning', createdAt: makeLocalIso(2026, 12, 20, 9, 0) },
      { id: 'newest-day-early', createdAt: makeLocalIso(2026, 12, 22, 8, 10) },
      { id: 'middle-day-evening', createdAt: makeLocalIso(2026, 12, 21, 21, 30) },
      { id: 'newest-day-late', createdAt: makeLocalIso(2026, 12, 22, 19, 45) },
      { id: 'newest-day-noon', createdAt: makeLocalIso(2026, 12, 22, 12, 0) },
      { id: 'bad-date', createdAt: 'invalid-timestamp' }
    ];

    const snapshotBefore = items.map((x) => x.id);
    const sections = groupHistoryByLocalDate(items);

    // Input array is never mutated
    expect(items.map((x) => x.id)).toEqual(snapshotBefore);

    expect(sections).toHaveLength(4);

    // Section 0: 22/12/2026 with 3 items sorted newest -> oldest
    expect(sections[0]).toMatchObject({
      dateKey: '2026-12-22',
      title: '22/12/2026',
      count: 3
    });
    expect(sections[0].data.map((x) => x.id)).toEqual([
      'newest-day-late',
      'newest-day-noon',
      'newest-day-early'
    ]);

    // Section 1: 21/12/2026 with 1 item
    expect(sections[1]).toMatchObject({
      dateKey: '2026-12-21',
      title: '21/12/2026',
      count: 1
    });

    // Section 2: 20/12/2026 with 1 item
    expect(sections[2]).toMatchObject({
      dateKey: '2026-12-20',
      title: '20/12/2026',
      count: 1
    });

    // Section 3: invalid timestamps always pushed to the bottom cleanly
    expect(sections[3]).toMatchObject({
      dateKey: UNKNOWN_DATE_KEY,
      title: '—',
      count: 1
    });
    expect(sections[3].data[0].id).toBe('bad-date');
  });

  it('returns an empty array for empty history input', () => {
    expect(groupHistoryByLocalDate([])).toEqual([]);
  });

  it('extracts clean 1-line HOOK previews for structured and unstructured scripts', () => {
    const structuredVi =
      '[HOOK 0-3s] Bí quyết quay video ngắn thu hút chỉ trong 3 giây đầu.\n\n[NỘI DUNG CHÍNH 4-48s] Hãy đi thẳng vào vấn đề.\n\n[KẾT MỞ 49-60s] Thực hành ngay hôm nay.';
    expect(extractHistoryHookPreview(structuredVi, 'vi')).toBe(
      'Bí quyết quay video ngắn thu hút chỉ trong 3 giây đầu.'
    );

    const structuredEn =
      '[HOOK 0-3s] One simple habit changes how fast you write scripts.\n\n[MAIN BODY 4-48s] Record your raw thoughts first.\n\n[SOFT CLOSING 49-60s] Clarity beats perfection.';
    expect(extractHistoryHookPreview(structuredEn, 'en')).toBe(
      'One simple habit changes how fast you write scripts.'
    );

    const legacyRaw = 'Một đoạn kịch bản cũ không có nhãn cấu trúc.\nDòng thứ hai.';
    expect(extractHistoryHookPreview(legacyRaw, 'vi')).toBe(
      'Một đoạn kịch bản cũ không có nhãn cấu trúc.'
    );
  });
});
