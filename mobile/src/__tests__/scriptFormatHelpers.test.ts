import { describe, expect, it } from 'vitest';
import { parseVideoScriptSections } from '../services/scriptFormatHelpers';

describe('parseVideoScriptSections', () => {
  it('splits a Vietnamese 60s script into Hook, Main Body, and Soft Closing with normalized time badges', () => {
    const viScript = [
      '[HOOK 0-3s] Đôi khi ý tưởng hay nhất lại nằm ngay trong vài dòng ghi chú ngắn.',
      '',
      '[NỘI DUNG CHÍNH 4-48s] Phần lớn người làm nội dung bị kẹt trước trang giấy trắng vì muốn viết quá hoàn hảo.',
      'Hãy đi thẳng vào một góc nhìn chân thật và gần gũi.',
      '',
      '[KẾT MỞ 49-60s] Sự chân thật và đều đặn mỗi ngày luôn có sức lan tỏa bền bỉ.'
    ].join('\n');

    const sections = parseVideoScriptSections(viScript, 'vi');
    expect(sections).not.toBeNull();
    expect(sections).toHaveLength(3);

    expect(sections?.[0]).toEqual({
      kind: 'hook',
      label: 'HOOK',
      timeRange: '0–3s',
      content: 'Đôi khi ý tưởng hay nhất lại nằm ngay trong vài dòng ghi chú ngắn.'
    });
    expect(sections?.[1]).toEqual({
      kind: 'body',
      label: 'NỘI DUNG CHÍNH',
      timeRange: '4–48s',
      content:
        'Phần lớn người làm nội dung bị kẹt trước trang giấy trắng vì muốn viết quá hoàn hảo.\nHãy đi thẳng vào một góc nhìn chân thật và gần gũi.'
    });
    expect(sections?.[2]).toEqual({
      kind: 'closing',
      label: 'KẾT MỞ',
      timeRange: '49–60s',
      content: 'Sự chân thật và đều đặn mỗi ngày luôn có sức lan tỏa bền bỉ.'
    });
  });

  it('splits an English 60s script including single-line inline bracketed headers', () => {
    const enInline =
      '[HOOK 0–3s] One quiet morning habit changes your focus. [MAIN BODY 4–48s] Wake up twenty minutes earlier and read five pages before touching your phone. [SOFT CLOSING 49–60s] Protecting your peace early sets the tone for the day.';

    const sections = parseVideoScriptSections(enInline, 'en');
    expect(sections).not.toBeNull();
    expect(sections).toHaveLength(3);
    expect(sections?.map((s) => s.label)).toEqual([
      'HOOK',
      'MAIN BODY',
      'SOFT CLOSING'
    ]);
    expect(sections?.map((s) => s.timeRange)).toEqual([
      '0–3s',
      '4–48s',
      '49–60s'
    ]);
    expect(sections?.[2].content).toBe(
      'Protecting your peace early sets the tone for the day.'
    );
  });

  it('supports inline colon-style headers without square brackets', () => {
    const colonScript = [
      'Hook (0-5s): Stop overthinking your first sentence.',
      'Main Body (6-48s): Share one clear story from your own workday.',
      'Closing (49-60s): Simple honesty always stays memorable.'
    ].join('\n');

    const sections = parseVideoScriptSections(colonScript, 'en');
    expect(sections).not.toBeNull();
    expect(sections).toHaveLength(3);
    expect(sections?.[0].timeRange).toBe('0–5s');
    expect(sections?.[1].label).toBe('MAIN BODY');
    expect(sections?.[2].label).toBe('SOFT CLOSING');
  });

  it('returns null safely for legacy unstructured scripts so UI falls back without losing text', () => {
    const plain =
      'Đây là một đoạn kịch bản cũ không có các nhãn cấu trúc phân đoạn nào cả.';
    expect(parseVideoScriptSections(plain, 'vi')).toBeNull();

    const withPreamble =
      'Lời mở đầu ngoài nhãn.\n[HOOK] Câu một.\n[KẾT MỞ] Câu hai.';
    expect(parseVideoScriptSections(withPreamble, 'vi')).toBeNull();
  });
});
