import { describe, expect, it } from 'vitest';
import { formatDateKeyDdMmYyyy } from '../services/historyGrouping';
import {
  buildMonthCalendarGrid,
  countActiveHistoryFilters,
  DEFAULT_HISTORY_FILTERS,
  extractAvailableHistoryDates,
  filterHistoryItems,
  getTodayLocalDateKey,
  hasActiveHistoryQueryOrFilters,
  normalizeSearchText,
  parseDateInputToLocalKey,
  parseSearchQuery
} from '../services/historySearch';
import { GeneratedScriptItem } from '../types/models';

function makeLocalIso(
  year: number,
  month1Based: number,
  day: number,
  hour = 10,
  minute = 0
): string {
  return new Date(year, month1Based - 1, day, hour, minute, 0).toISOString();
}

const SAMPLE_ITEMS: GeneratedScriptItem[] = [
  {
    id: 'rec-melbourne',
    uid: 'u1',
    inputType: 'audio',
    outputLanguage: 'vi',
    writingStyle: 'inspiring',
    durationSeconds: 45,
    transcript: 'Giáng sinh tại Melbourne năm nay thật ấm áp.',
    videoScript60s:
      '[HOOK 0-3s] Đêm Giáng sinh ở Melbourne đẹp đến ngỡ ngàng!\n\n[NỘI DUNG CHÍNH 4-48s] Dọc con đường trung tâm đầy ánh đèn ấm áp.\n\n[KẾT MỞ 49-60s] Hãy dành thời gian bên người thân yêu.',
    socialPost:
      'Một buổi tối Giáng sinh dịu dàng giữa lòng Melbourne.\n\nĐôi khi hạnh phúc chỉ là đi dạo cùng nhau.',
    modelUsed: 'studio',
    createdAt: makeLocalIso(2026, 12, 22, 18, 30)
  },
  {
    id: 'rec-melbourne-morning',
    uid: 'u1',
    inputType: 'text',
    outputLanguage: 'en',
    writingStyle: 'storytelling',
    durationSeconds: 0,
    transcript: 'Morning tram ride through Melbourne CBD',
    videoScript60s:
      '[HOOK 0-3s] Morning trams carry quiet stories across the city.\n\n[MAIN BODY 4-48s] Notice small details before the rush begins.\n\n[SOFT CLOSING 49-60s] Carry that calm with you all day.',
    socialPost:
      'Early mornings in the city feel like a different world.\n\nA short pause sets the tone for everything ahead.',
    modelUsed: 'studio',
    createdAt: makeLocalIso(2026, 12, 22, 8, 5)
  },
  {
    id: 'rec-coffee-en',
    uid: 'u1',
    inputType: 'text',
    outputLanguage: 'en',
    writingStyle: 'professional',
    durationSeconds: 0,
    transcript: 'Melbourne coffee culture for founders',
    videoScript60s:
      '[HOOK 0-3s] Why Melbourne laneways spark the sharpest founder ideas.\n\n[MAIN BODY 4-48s] Quiet focus beats noisy multitasking.\n\n[SOFT CLOSING 49-60s] Protect your first hour each morning.',
    socialPost:
      'Great strategy rarely comes from back-to-back meetings.\n\nA calm cup of coffee in Melbourne resets your clarity.',
    modelUsed: 'studio',
    createdAt: makeLocalIso(2026, 12, 21, 9, 15)
  },
  {
    id: 'rec-ocr-sell',
    uid: 'u1',
    inputType: 'image',
    outputLanguage: 'vi',
    writingStyle: 'soft_sell',
    durationSeconds: 0,
    transcript: 'Ghi chú sản phẩm đồng hồ tối giản',
    videoScript60s:
      '[HOOK 0-3s] Chiếc đồng hồ tối giản giúp bạn đúng giờ mỗi sáng.\n\n[NỘI DUNG CHÍNH 4-48s] Thiết kế mặt kính chống xước và dây da mềm.\n\n[KẾT MỞ 49-60s] Đầu tư vào một món đồ bền bỉ luôn xứng đáng.',
    socialPost:
      'Sự tinh tế đôi khi nằm ở chiếc đồng hồ gọn nhẹ trên cổ tay.\n\nGiáng xuống những lựa chọn cầu kỳ để giữ nhịp sống sinh động hơn.',
    modelUsed: 'studio',
    createdAt: makeLocalIso(2026, 12, 20, 14, 0)
  },
  {
    id: 'rec-legacy-audio',
    uid: 'u1',
    // Legacy item without inputType or writingStyle defaults to audio + natural
    outputLanguage: 'vi',
    durationSeconds: 30,
    transcript: 'Bí quyết giữ thói quen đọc sách',
    videoScript60s:
      '[HOOK 0-3s] Chỉ 10 trang sách mỗi tối tạo nên khác biệt lớn.\n\n[NỘI DUNG CHÍNH 4-48s] Đừng đặt mục tiêu quá nặng nề.\n\n[KẾT MỞ 49-60s] Sự đều đặn luôn thắng tốc độ.',
    socialPost:
      'Mỗi tối 10 phút đọc sách giúp tâm trí nhẹ nhàng hơn rất nhiều.\n\nBắt đầu từ một chương ngắn hôm nay.',
    modelUsed: 'studio',
    createdAt: makeLocalIso(2026, 12, 19, 21, 0)
  }
];

describe('historySearch — diacritic-insensitive, exact phrase, dateKey, and multi-facet filtering', () => {
  it('normalizes Vietnamese diacritics, đ/Đ, case, and whitespace reliably', () => {
    expect(normalizeSearchText('Đêm Giáng Sinh ở ĐÀ NẴNG!')).toBe(
      'dem giang sinh o da nang!'
    );
    expect(normalizeSearchText('  Truyền   cảm   hứng  ')).toBe(
      'truyen cam hung'
    );
  });

  it('matches accented Vietnamese records when searching without accents (including đ/Đ, date, and style)', () => {
    const byDongHo = filterHistoryItems(SAMPLE_ITEMS, {
      ...DEFAULT_HISTORY_FILTERS,
      query: 'dong ho toi gian'
    });
    expect(byDongHo.map((x) => x.id)).toEqual(['rec-ocr-sell']);

    const byStyleName = filterHistoryItems(SAMPLE_ITEMS, {
      ...DEFAULT_HISTORY_FILTERS,
      query: 'truyen cam hung'
    });
    expect(byStyleName.map((x) => x.id)).toEqual(['rec-melbourne']);

    const byDate = filterHistoryItems(SAMPLE_ITEMS, {
      ...DEFAULT_HISTORY_FILTERS,
      query: '21/12/2026'
    });
    expect(byDate.map((x) => x.id)).toEqual(['rec-coffee-en']);
  });

  it('supports exact phrase search inside straight "..." and iOS smart “...” quotes', () => {
    const loose = filterHistoryItems(SAMPLE_ITEMS, {
      ...DEFAULT_HISTORY_FILTERS,
      query: 'giang sinh'
    });
    expect(loose.map((x) => x.id)).toEqual(['rec-melbourne', 'rec-ocr-sell']);

    const exactStraight = filterHistoryItems(SAMPLE_ITEMS, {
      ...DEFAULT_HISTORY_FILTERS,
      query: '"Giang sinh"'
    });
    expect(exactStraight.map((x) => x.id)).toEqual(['rec-melbourne']);

    const exactSmart = filterHistoryItems(SAMPLE_ITEMS, {
      ...DEFAULT_HISTORY_FILTERS,
      query: '“Melbourne”'
    });
    expect(exactSmart.map((x) => x.id)).toEqual([
      'rec-melbourne',
      'rec-coffee-en'
    ]);

    expect(parseSearchQuery('"Giang sinh" melbourne')).toEqual({
      phrases: ['giang sinh'],
      tokens: ['melbourne']
    });
  });

  it('extracts available local dates sorted descending with dd/MM/yyyy labels and accurate counts', () => {
    const available = extractAvailableHistoryDates([
      ...SAMPLE_ITEMS,
      { createdAt: 'not-a-valid-date' }
    ]);

    expect(available).toEqual([
      { dateKey: '2026-12-22', label: '22/12/2026', count: 2 },
      { dateKey: '2026-12-21', label: '21/12/2026', count: 1 },
      { dateKey: '2026-12-20', label: '20/12/2026', count: 1 },
      { dateKey: '2026-12-19', label: '19/12/2026', count: 1 }
    ]);

    expect(getTodayLocalDateKey(new Date(2026, 11, 22, 0, 10, 0))).toBe(
      '2026-12-22'
    );
  });

  it('filters accurately by specific local dateKey alone and combined with keyword/language/style/type', () => {
    // Specific local date 22/12/2026 returns both records from that date
    const onDec22 = filterHistoryItems(SAMPLE_ITEMS, {
      ...DEFAULT_HISTORY_FILTERS,
      dateKey: '2026-12-22'
    });
    expect(onDec22.map((x) => x.id)).toEqual([
      'rec-melbourne',
      'rec-melbourne-morning'
    ]);

    // Combine dateKey + outputLanguage + writingStyle + keyword
    const dec22ViInspiring = filterHistoryItems(SAMPLE_ITEMS, {
      query: '"Giang sinh"',
      inputType: 'audio',
      outputLanguage: 'vi',
      writingStyle: 'inspiring',
      dateKey: '2026-12-22'
    });
    expect(dec22ViInspiring.map((x) => x.id)).toEqual(['rec-melbourne']);

    // Combine dateKey + EN storytelling
    const dec22En = filterHistoryItems(SAMPLE_ITEMS, {
      query: 'trams',
      inputType: 'text',
      outputLanguage: 'en',
      writingStyle: 'storytelling',
      dateKey: '2026-12-22'
    });
    expect(dec22En.map((x) => x.id)).toEqual(['rec-melbourne-morning']);

    // Non-matching dateKey returns empty array
    const noMatchDate = filterHistoryItems(SAMPLE_ITEMS, {
      ...DEFAULT_HISTORY_FILTERS,
      dateKey: '2026-12-01'
    });
    expect(noMatchDate).toEqual([]);
  });

  it('combines Input Type, Output Language, Writing Style, and keyword search accurately', () => {
    const audioNatural = filterHistoryItems(SAMPLE_ITEMS, {
      ...DEFAULT_HISTORY_FILTERS,
      inputType: 'audio',
      outputLanguage: 'vi',
      writingStyle: 'natural'
    });
    expect(audioNatural.map((x) => x.id)).toEqual(['rec-legacy-audio']);

    const imageSoftSell = filterHistoryItems(SAMPLE_ITEMS, {
      ...DEFAULT_HISTORY_FILTERS,
      query: 'day da mem',
      inputType: 'image',
      outputLanguage: 'vi',
      writingStyle: 'soft_sell'
    });
    expect(imageSoftSell.map((x) => x.id)).toEqual(['rec-ocr-sell']);
  });

  it('counts dateKey in active filters, resets cleanly to null, and handles empty matches', () => {
    expect(DEFAULT_HISTORY_FILTERS.dateKey).toBeNull();
    expect(countActiveHistoryFilters(DEFAULT_HISTORY_FILTERS)).toBe(0);
    expect(hasActiveHistoryQueryOrFilters(DEFAULT_HISTORY_FILTERS)).toBe(false);

    const dateOnly = {
      ...DEFAULT_HISTORY_FILTERS,
      dateKey: '2026-12-22'
    };
    expect(countActiveHistoryFilters(dateOnly)).toBe(1);
    expect(hasActiveHistoryQueryOrFilters(dateOnly)).toBe(true);

    const allFourFacets = {
      query: '',
      inputType: 'image' as const,
      outputLanguage: 'vi' as const,
      writingStyle: 'soft_sell' as const,
      dateKey: '2026-12-20'
    };
    expect(countActiveHistoryFilters(allFourFacets)).toBe(4);

    // Resetting back to DEFAULT_HISTORY_FILTERS clears dateKey and all facets
    const reset = { ...DEFAULT_HISTORY_FILTERS };
    expect(reset.dateKey).toBeNull();
    expect(countActiveHistoryFilters(reset)).toBe(0);
    expect(filterHistoryItems(SAMPLE_ITEMS, reset)).toHaveLength(
      SAMPLE_ITEMS.length
    );

    expect(
      filterHistoryItems(SAMPLE_ITEMS, {
        ...DEFAULT_HISTORY_FILTERS,
        query: '"Sydney Opera House"'
      })
    ).toEqual([]);
  });

  it('parses dd/MM/yyyy inputs strictly into local YYYY-MM-DD keys and rejects invalid calendar dates', () => {
    // Valid padded & unpadded dates
    expect(parseDateInputToLocalKey('21/12/2026')).toBe('2026-12-21');
    expect(parseDateInputToLocalKey('5/1/2026')).toBe('2026-01-05');
    expect(parseDateInputToLocalKey('  09-04-2026  ')).toBe('2026-04-09');
    expect(parseDateInputToLocalKey('29/02/2024')).toBe('2024-02-29'); // leap year

    // Bidirectional round-trip with dd/MM/yyyy formatter
    const parsedKey = parseDateInputToLocalKey('5/1/2026');
    expect(parsedKey).toBe('2026-01-05');
    expect(formatDateKeyDdMmYyyy(parsedKey ?? '')).toBe('05/01/2026');

    // Invalid calendar dates strictly rejected
    expect(parseDateInputToLocalKey('32/12/2026')).toBeNull();
    expect(parseDateInputToLocalKey('30/02/2026')).toBeNull();
    expect(parseDateInputToLocalKey('29/02/2025')).toBeNull(); // non-leap year
    expect(parseDateInputToLocalKey('31/04/2026')).toBeNull();
    expect(parseDateInputToLocalKey('00/12/2026')).toBeNull();
    expect(parseDateInputToLocalKey('15/13/2026')).toBeNull();

    // Empty and malformed strings rejected
    expect(parseDateInputToLocalKey('')).toBeNull();
    expect(parseDateInputToLocalKey('   ')).toBeNull();
    expect(parseDateInputToLocalKey('2026-12-21')).toBeNull();
    expect(parseDateInputToLocalKey('21/12/26')).toBeNull();
    expect(parseDateInputToLocalKey('abc/def/2026')).toBeNull();

    // Parsed dd/MM/yyyy integrates seamlessly with combined filterHistoryItems
    const parsedDec22 = parseDateInputToLocalKey('22/12/2026');
    const matched = filterHistoryItems(SAMPLE_ITEMS, {
      query: 'melbourne',
      inputType: 'audio',
      outputLanguage: 'vi',
      writingStyle: 'inspiring',
      dateKey: parsedDec22
    });
    expect(matched.map((x) => x.id)).toEqual(['rec-melbourne']);
  });

  it('builds a clean Monday-first 7-column local calendar grid for any month', () => {
    // December 2026 has 31 days; Dec 1, 2026 is Tuesday -> 1 leading blank (Monday)
    const cells = buildMonthCalendarGrid(2026, 12);
    expect(cells.length % 7).toBe(0);
    expect(cells[0]).toEqual({ dateKey: null, day: null });
    expect(cells[1]).toEqual({ dateKey: '2026-12-01', day: 1 });
    const nonNullDays = cells.filter((c) => c.day !== null);
    expect(nonNullDays).toHaveLength(31);
    expect(nonNullDays[30]).toEqual({ dateKey: '2026-12-31', day: 31 });
  });
});
