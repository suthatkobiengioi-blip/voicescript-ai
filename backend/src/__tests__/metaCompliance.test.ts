import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/env';
import {
  buildContentSystemPrompt,
  buildWritingStyleInstruction,
  detectEngagementBait,
  formatSocialPostTwoParagraphs,
  GeminiFlashService,
  META_POLICY_SYSTEM_INSTRUCTION,
  resolveWritingStyle
} from '../services/geminiService';
import { OutputLanguage, WRITING_STYLES } from '../types/domain';

const BANNED_OUTPUT_TERMS: ReadonlyArray<RegExp> = [
  /\blike\b/i,
  /\bshare\b/i,
  /\bfollow\b/i,
  /\bsubscribe\b/i,
  /\bcomment\b/i,
  /\btag\b/i,
  /bấm\s*thích/iu,
  /thích\b/iu,
  /chia\s*sẻ/iu,
  /theo\s*dõi/iu,
  /đăng\s*ký/iu,
  /bình\s*luận/iu,
  /lưu\s*lại\s*video/iu,
  /\[CTA\b/i
];

describe('VoiceScript AI — Meta Policies & Anti-Engagement Bait Compliance', () => {
  it('enforces Meta anti-engagement bait, soft closing, and 2-paragraph socialPost rules across all 3 modes and both languages', () => {
    expect(META_POLICY_SYSTEM_INSTRUCTION).toMatch(/Meta.*Monetization Policies/i);
    expect(META_POLICY_SYSTEM_INSTRUCTION).toMatch(/Engagement Bait/i);
    expect(META_POLICY_SYSTEM_INSTRUCTION).toMatch(/soft closing/i);

    const modes: Array<'audio' | 'text' | 'image'> = ['audio', 'text', 'image'];
    const langs: OutputLanguage[] = ['vi', 'en'];

    for (const mode of modes) {
      for (const lang of langs) {
        const prompt = buildContentSystemPrompt(lang, mode);
        expect(prompt).toMatch(/Engagement Bait/i);
        expect(prompt).not.toMatch(/strong closing CTA/i);

        if (lang === 'vi') {
          expect(prompt).toContain('KẾT MỞ');
          expect(prompt).toContain('ĐÚNG 2 đoạn riêng biệt');
          expect(prompt).toContain('bấm thích');
          expect(prompt).toContain('chia sẻ');
          expect(prompt).toContain('theo dõi kênh');
          expect(prompt).toContain('đăng ký kênh');
          expect(prompt).toContain('để lại bình luận');
        } else {
          expect(prompt).toContain('SOFT CLOSING');
          expect(prompt).toContain('TWO distinct short paragraphs');
          expect(prompt).toMatch(/never ask viewers to like, share, follow/i);
        }
      }
    }
  });

  it('produces 2-paragraph socialPosts and zero banned engagement-bait phrases in all generated outputs (audio, text, image x vi, en)', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      AI_MODE: 'mock',
      GEMINI_MODEL: 'gemini-3.5-flash'
    });
    const service = new GeminiFlashService(config);
    const langs: OutputLanguage[] = ['vi', 'en'];

    for (const outputLanguage of langs) {
      const audioRes = await service.generateFromAudio({
        demoTranscript:
          outputLanguage === 'vi'
            ? 'Ghi lại một ý tưởng rõ ràng mỗi sáng giúp nội dung tự nhiên hơn.'
            : 'Capturing one clear insight each morning makes storytelling feel effortless.',
        durationSeconds: 45,
        outputLanguage
      });

      const textRes = await service.generateFromText({
        text:
          outputLanguage === 'vi'
            ? 'Ba nguyên tắc giữ nội dung ngắn súc tích và gần gũi với người xem.'
            : 'Three principles for keeping short-form stories concise and genuine.',
        outputLanguage
      });

      const imageRes = await service.generateFromImage({
        imageBuffer: Buffer.from('fake-image-bytes'),
        mimeType: 'image/png',
        outputLanguage
      });

      for (const result of [audioRes, textRes, imageRes]) {
        expect(detectEngagementBait(result.videoScript60s)).toEqual([]);
        expect(detectEngagementBait(result.socialPost)).toEqual([]);

        const paragraphs = result.socialPost.split('\n\n').filter(Boolean);
        expect(paragraphs).toHaveLength(2);

        const combined = `${result.videoScript60s}\n${result.socialPost}`;
        for (const banned of BANNED_OUTPUT_TERMS) {
          expect(combined).not.toMatch(banned);
        }
      }
    }
  });

  it('formats single-block 3-4 sentence social posts and literal escaped newlines into 2 clean paragraphs', () => {
    const alreadyTwo = 'Câu một mở đầu.\n\nCâu hai kết mở.';
    expect(formatSocialPostTwoParagraphs(alreadyTwo)).toBe(alreadyTwo);

    const escapedLiteral = 'Đoạn một mở đầu.\\n\\nĐoạn hai kết mở.';
    expect(formatSocialPostTwoParagraphs(escapedLiteral)).toBe(
      'Đoạn một mở đầu.\n\nĐoạn hai kết mở.'
    );

    const fourFlat =
      'Câu một mở đầu gọn gàng. Câu hai nêu ý chính rất rõ ràng. Câu ba mang góc nhìn sâu lắng. Câu bốn khép lại tự nhiên.';
    const formatted = formatSocialPostTwoParagraphs(fourFlat);
    expect(formatted.split('\n\n')).toEqual([
      'Câu một mở đầu gọn gàng. Câu hai nêu ý chính rất rõ ràng.',
      'Câu ba mang góc nhìn sâu lắng. Câu bốn khép lại tự nhiên.'
    ]);

    const oneSentence = 'Một câu duy nhất.';
    expect(formatSocialPostTwoParagraphs(oneSentence)).toBe(oneSentence);
  });

  it('detects Vietnamese and English engagement bait accurately while allowing natural soft closings', () => {
    const violationsCases = [
      'Nhớ bấm thích và chia sẻ video này nhé!',
      'Đừng quên theo dõi kênh, đăng ký kênh và để lại bình luận bên dưới.',
      'Tag bạn bè vào đây và lưu lại video để xem sau.',
      'Hit like, share this with friends, and follow for more tips!',
      'Subscribe now and drop a comment below with your thoughts.',
      'Save this post and tag a friend who needs to hear this.'
    ];

    for (const text of violationsCases) {
      expect(detectEngagementBait(text).length).toBeGreaterThan(0);
    }

    const cleanClosings = [
      'Đôi khi một thay đổi nhỏ mỗi ngày lại tạo ra sự khác biệt lớn nhất sau một năm.',
      'Khi thông điệp đủ chân thật, nó sẽ tự tìm thấy đúng người cần lắng nghe.',
      'Sometimes the simplest perspective is the one that stays with you long after the day ends.',
      'Clarity always outlasts noise when a story comes from real experience.'
    ];

    for (const clean of cleanClosings) {
      expect(detectEngagementBait(clean)).toEqual([]);
    }
  });

  it('builds distinct bilingual prompt instructions for all 6 writingStyle values while preserving Meta anti-engagement bait rules', async () => {
    expect(WRITING_STYLES).toEqual([
      'natural',
      'professional',
      'humorous',
      'inspiring',
      'storytelling',
      'soft_sell'
    ]);
    expect(resolveWritingStyle('soft_sell')).toBe('soft_sell');
    expect(resolveWritingStyle('invalid_clickbait')).toBe('natural');
    expect(resolveWritingStyle(undefined)).toBe('natural');

    const config = loadConfig({
      NODE_ENV: 'test',
      AI_MODE: 'mock',
      GEMINI_MODEL: 'gemini-3.5-flash'
    });
    const service = new GeminiFlashService(config);

    for (const lang of ['vi', 'en'] as OutputLanguage[]) {
      const seenDirectives = new Set<string>();
      const seenHooks = new Set<string>();

      for (const style of WRITING_STYLES) {
        const directive = buildWritingStyleInstruction(style, lang);
        expect(seenDirectives.has(directive)).toBe(false);
        seenDirectives.add(directive);

        const prompt = buildContentSystemPrompt(lang, 'text', style);
        expect(prompt).toContain(directive);
        expect(prompt).toMatch(/Engagement Bait/i);

        const res = await service.generateFromText({
          text:
            lang === 'vi'
              ? 'Ghi lại một ý tưởng rõ ràng mỗi sáng.'
              : 'Capture one clear insight every morning.',
          outputLanguage: lang,
          writingStyle: style
        });

        expect(detectEngagementBait(res.videoScript60s)).toEqual([]);
        expect(detectEngagementBait(res.socialPost)).toEqual([]);
        expect(res.socialPost.split('\n\n').filter(Boolean)).toHaveLength(2);

        const combined = `${res.videoScript60s}\n${res.socialPost}`;
        for (const banned of BANNED_OUTPUT_TERMS) {
          expect(combined).not.toMatch(banned);
        }

        const firstLine = res.videoScript60s.split('\n')[0];
        seenHooks.add(firstLine);
      }

      expect(seenDirectives.size).toBe(6);
      expect(seenHooks.size).toBe(6);
    }
  });
});
