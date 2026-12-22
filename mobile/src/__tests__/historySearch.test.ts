import { describe, expect, it } from 'vitest';
import {
  countActiveHistoryFilters,
  DEFAULT_HISTORY_FILTERS,
  filterHistoryItems,
  hasActiveHistoryQueryOrFilters,
  normalizeSearchText,
  parseSearchQuery,
  shouldCaptureFilterSwipeUp,
  shouldDismissFilterSwipeUp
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

describe('historySearch — diacritic-insensitive, exact phrase, and multi-facet filtering', () => {
  it('normalizes Vietnamese diacritics, đ/Đ, case, and whitespace reliably', () => {
    expect(normalizeSearchText('Đêm Giáng Sinh ở ĐÀ NẴNG!')).toBe(
      'dem giang sinh o da nang!'
    );
    expect(normalizeSearchText('  Truyền   cảm   hứng  ')).toBe(
      'truyen cam hung'
    );
  });

  it('matches accented Vietnamese records when searching without accents (including đ/Đ, date, and style)', () => {
    // Unaccented search with đ -> d hits HOOK + BODY + SOCIAL POST
    const byDongHo = filterHistoryItems(SAMPLE_ITEMS, {
      ...DEFAULT_HISTORY_FILTERS,
      query: 'dong ho toi gian'
    });
    expect(byDongHo.map((x) => x.id)).toEqual(['rec-ocr-sell']);

    // Unaccented search for writing style name ("Truyền cảm hứng")
    const byStyleName = filterHistoryItems(SAMPLE_ITEMS, {
      ...DEFAULT_HISTORY_FILTERS,
      query: 'truyen cam hung'
    });
    expect(byStyleName.map((x) => x.id)).toEqual(['rec-melbourne']);

    // Search by local date dd/MM/yyyy
    const byDate = filterHistoryItems(SAMPLE_ITEMS, {
      ...DEFAULT_HISTORY_FILTERS,
      query: '21/12/2026'
    });
    expect(byDate.map((x) => x.id)).toEqual(['rec-coffee-en']);
  });

  it('supports exact phrase search inside straight "..." and iOS smart “...” quotes', () => {
    // Without quotes: "giang sinh" matches both rec-melbourne ("Giáng sinh") AND rec-ocr-sell ("Giáng ... sinh")
    const loose = filterHistoryItems(SAMPLE_ITEMS, {
      ...DEFAULT_HISTORY_FILTERS,
      query: 'giang sinh'
    });
    expect(loose.map((x) => x.id)).toEqual(['rec-melbourne', 'rec-ocr-sell']);

    // With straight quotes: "Giáng sinh" matches ONLY exact contiguous phrase in rec-melbourne
    const exactStraight = filterHistoryItems(SAMPLE_ITEMS, {
      ...DEFAULT_HISTORY_FILTERS,
      query: '"Giang sinh"'
    });
    expect(exactStraight.map((x) => x.id)).toEqual(['rec-melbourne']);

    // With iOS curly smart quotes: “Melbourne” matches both Melbourne items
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

  it('combines Input Type, Output Language, Writing Style, and keyword search accurately', () => {
    // Legacy audio record without inputType/writingStyle matches audio + natural
    const audioNatural = filterHistoryItems(SAMPLE_ITEMS, {
      query: '',
      inputType: 'audio',
      outputLanguage: 'vi',
      writingStyle: 'natural'
    });
    expect(audioNatural.map((x) => x.id)).toEqual(['rec-legacy-audio']);

    // Image + VI + soft_sell + keyword
    const imageSoftSell = filterHistoryItems(SAMPLE_ITEMS, {
      query: 'day da mem',
      inputType: 'image',
      outputLanguage: 'vi',
      writingStyle: 'soft_sell'
    });
    expect(imageSoftSell.map((x) => x.id)).toEqual(['rec-ocr-sell']);

    // Text + EN + exact phrase "Melbourne"
    const enMelbourne = filterHistoryItems(SAMPLE_ITEMS, {
      query: '"Melbourne"',
      inputType: 'text',
      outputLanguage: 'en',
      writingStyle: 'professional'
    });
    expect(enMelbourne.map((x) => x.id)).toEqual(['rec-coffee-en']);
  });

  it('returns empty results cleanly when nothing matches and tracks active filter counts', () => {
    const noMatch = filterHistoryItems(SAMPLE_ITEMS, {
      ...DEFAULT_HISTORY_FILTERS,
      query: '"Sydney Opera House"'
    });
    expect(noMatch).toEqual([]);

    expect(countActiveHistoryFilters(DEFAULT_HISTORY_FILTERS)).toBe(0);
    expect(hasActiveHistoryQueryOrFilters(DEFAULT_HISTORY_FILTERS)).toBe(false);

    expect(
      hasActiveHistoryQueryOrFilters({
        ...DEFAULT_HISTORY_FILTERS,
        query: 'Melbourne'
      })
    ).toBe(true);

    expect(
      countActiveHistoryFilters({
        query: '',
        inputType: 'image',
        outputLanguage: 'vi',
        writingStyle: 'soft_sell'
      })
    ).toBe(3);
  });

  it('matches full dd/MM/yyyy, unpadded d/M/yyyy, and combined keyword + date queries accurately', () => {
    const withJanDates: GeneratedScriptItem[] = [
      ...SAMPLE_ITEMS,
      {
        id: 'rec-jan-05',
        uid: 'u1',
        inputType: 'audio',
        outputLanguage: 'vi',
        writingStyle: 'natural',
        durationSeconds: 35,
        transcript: 'Kế hoạch đọc sách đầu năm mới',
        videoScript60s:
          '[HOOK 0-3s] Khởi đầu năm mới bằng thói quen đọc sách 10 trang mỗi sáng.\n\n[NỘI DUNG CHÍNH 4-48s] Giữ thói quen nhỏ mỗi ngày.\n\n[KẾT MỞ 49-60s] Sự bền bỉ luôn tạo kết quả.',
        socialPost:
          'Mùng năm đầu năm bắt đầu nhẹ nhàng bằng vài trang sách hay.\n\nChậm mà chắc luôn đi xa hơn.',
        modelUsed: 'studio',
        createdAt: makeLocalIso(2026, 1, 5, 8, 15)
      },
      {
        id: 'rec-jan-15',
        uid: 'u1',
        inputType: 'text',
        outputLanguage: 'vi',
        writingStyle: 'natural',
        durationSeconds: 0,
        transcript: 'Tổng kết giữa tháng một',
        videoScript60s:
          '[HOOK 0-3s] Đã nửa tháng trôi qua, bạn giữ được thói quen đọc sách chưa?\n\n[NỘI DUNG CHÍNH 4-48s] Nhìn lại tiến độ nhỏ mỗi tuần.\n\n[KẾT MỞ 49-60s] Điều chỉnh nhẹ nhàng để tiếp tục.',
        socialPost:
          'Giữa tháng một là lúc thích hợp để rà lại mục tiêu đọc sách.\n\nChỉ cần giữ nhịp đều mỗi ngày.',
        modelUsed: 'studio',
        createdAt: makeLocalIso(2026, 1, 15, 19, 0)
      }
    ];

    // Full padded dd/MM/yyyy
    expect(
      filterHistoryItems(withJanDates, {
        ...DEFAULT_HISTORY_FILTERS,
        query: '05/01/2026'
      }).map((x) => x.id)
    ).toEqual(['rec-jan-05']);

    // Unpadded d/M/yyyy normalizes to 05/01/2026 and does NOT falsely match 15/01/2026
    expect(
      filterHistoryItems(withJanDates, {
        ...DEFAULT_HISTORY_FILTERS,
        query: '5/1/2026'
      }).map((x) => x.id)
    ).toEqual(['rec-jan-05']);

    // Unpadded date inside exact quotes
    expect(
      filterHistoryItems(withJanDates, {
        ...DEFAULT_HISTORY_FILTERS,
        query: '"5/1/2026"'
      }).map((x) => x.id)
    ).toEqual(['rec-jan-05']);

    // Combined keyword + unpadded/padded date
    expect(
      filterHistoryItems(withJanDates, {
        ...DEFAULT_HISTORY_FILTERS,
        query: 'doc sach 5/1/2026'
      }).map((x) => x.id)
    ).toEqual(['rec-jan-05']);

    expect(
      filterHistoryItems(withJanDates, {
        ...DEFAULT_HISTORY_FILTERS,
        query: '"Giang sinh" 22/12/2026'
      }).map((x) => x.id)
    ).toEqual(['rec-melbourne']);

    // Invalid calendar dates return no matches
    expect(
      filterHistoryItems(withJanDates, {
        ...DEFAULT_HISTORY_FILTERS,
        query: '32/12/2026'
      })
    ).toEqual([]);
    expect(
      filterHistoryItems(withJanDates, {
        ...DEFAULT_HISTORY_FILTERS,
        query: '30/02/2026'
      })
    ).toEqual([]);
  });

  it('captures only vertical upward drags on the filter panel and dismisses past swipe thresholds', () => {
    // Taps, tiny jitter, horizontal swipes, and downward drags must NOT hijack chip taps
    expect(shouldCaptureFilterSwipeUp(0, 0)).toBe(false);
    expect(shouldCaptureFilterSwipeUp(2, -8)).toBe(false);
    expect(shouldCaptureFilterSwipeUp(25, -15)).toBe(false);
    expect(shouldCaptureFilterSwipeUp(0, 20)).toBe(false);

    // Genuine upward vertical swipe captures
    expect(shouldCaptureFilterSwipeUp(4, -14)).toBe(true);
    expect(shouldCaptureFilterSwipeUp(-6, -24)).toBe(true);

    // Dismiss triggers on dy < -30 or upward velocity vy < -0.35
    expect(shouldDismissFilterSwipeUp(-18, -0.1)).toBe(false);
    expect(shouldDismissFilterSwipeUp(-30, -0.35)).toBe(false);
    expect(shouldDismissFilterSwipeUp(-31, 0)).toBe(true);
    expect(shouldDismissFilterSwipeUp(-15, -0.45)).toBe(true);
  });
});
