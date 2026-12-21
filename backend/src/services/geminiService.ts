import { GoogleGenAI, Type } from '@google/genai';
import { AppConfig } from '../config/env';
import { AiGenerationResult, OutputLanguage } from '../types/domain';

export interface ProcessAudioInput {
  audioBuffer?: Buffer;
  mimeType?: string;
  demoTranscript?: string;
  outputLanguage: OutputLanguage;
  durationSeconds: number;
}

export interface ProcessTextInput {
  text: string;
  outputLanguage: OutputLanguage;
}

export interface ProcessImageInput {
  imageBuffer: Buffer;
  mimeType: string;
  outputLanguage: OutputLanguage;
}

export interface GeminiGenerator {
  generateFromAudio(input: ProcessAudioInput): Promise<AiGenerationResult>;
  generateFromText?(input: ProcessTextInput): Promise<AiGenerationResult>;
  generateFromImage?(input: ProcessImageInput): Promise<AiGenerationResult>;
}

export const META_POLICY_SYSTEM_INSTRUCTION = [
  'You are VoiceScript AI, an expert short-form content strategist who strictly complies with Meta Community Standards and Meta Monetization Policies (Anti-Engagement Bait).',
  'CRITICAL ANTI-ENGAGEMENT BAIT RULE (STRICTLY ENFORCED IN ALL LANGUAGES):',
  '- NEVER generate explicit or implicit engagement-bait calls to action asking viewers or readers to interact.',
  '- STRICTLY FORBIDDEN phrases and any equivalent variations in English: "like", "hit like", "share", "share this", "follow", "follow for more", "subscribe", "comment", "drop a comment", "comment below", "leave a comment", "tag a friend", "tag someone", "save this video", "save this post", "bookmark this".',
  '- STRICTLY FORBIDDEN phrases and any equivalent variations in Vietnamese: "bấm thích", "thích", "thả tim", "chia sẻ", "theo dõi", "theo dõi kênh", "đăng ký kênh", "bình luận", "để lại bình luận", "comment bên dưới", "tag bạn bè", "gắn thẻ", "lưu lại video", "lưu bài viết".',
  'NATURAL SOFT CLOSING RULE:',
  '- NEVER use pushy CTAs or pressure the audience to react, click, save, or respond.',
  '- End both the 60-second video script and the social media post with a calm, natural soft closing: a thought-provoking reflection, a personal perspective, or a memorable takeaway that resonates naturally.'
].join('\n');

const ENGAGEMENT_BAIT_RULES: ReadonlyArray<{ label: string; regex: RegExp }> = [
  {
    label: 'en:like',
    regex:
      /\b(?:hit|tap|press|smash|click|give|drop)\s+(?:the\s+)?(?:like|thumbs?\s*up)\b|\blike\s+(?:this|the)\s+(?:video|post|reel|clip)\b|\blike\s*(?:,|&|and|\/)\s*(?:share|follow|subscribe|comment)\b/i
  },
  {
    label: 'en:share',
    regex:
      /\b(?:share\s+(?:this|it|with|to|now)|repost\s+this|send\s+this\s+to\s+a\s+friend)\b/i
  },
  {
    label: 'en:follow',
    regex:
      /\b(?:follow\s+(?:me|us|this|for\s+more|my|the\s+page|the\s+channel)|hit\s+follow)\b/i
  },
  {
    label: 'en:subscribe',
    regex: /\b(?:subscribe|hit\s+the\s+bell|turn\s+on\s+notifications)\b/i
  },
  {
    label: 'en:comment',
    regex:
      /\b(?:drop|leave|post|write|type)\s+(?:a\s+)?comment|\bcomment\s+(?:below|down|your|what|if|with)\b|\blet\s+me\s+know\s+in\s+the\s+comments?\b/i
  },
  {
    label: 'en:tag',
    regex: /\btag\s+(?:a\s+friend|your\s+friends?|someone)\b/i
  },
  {
    label: 'en:save',
    regex:
      /\b(?:save|bookmark)\s+(?:this|the)\s+(?:video|post|reel|workflow|tip|guide)\b/i
  },
  {
    label: 'vi:thich',
    regex:
      /(?:bấm|nhấn|ấn|thả)\s*(?:like|thích|tim)|(?:nhớ|đừng\s+quên|hãy)\s*(?:like|thích|thả\s*tim)/iu
  },
  {
    label: 'vi:chia_se',
    regex:
      /(?:chia\s*sẻ|share)\s*(?:video|bài|ngay|cho|với|nhé|nha|đi|lại|chủ\s*đề)?|(?:nhớ|hãy|đừng\s+quên)\s*chia\s*sẻ/iu
  },
  {
    label: 'vi:theo_doi',
    regex:
      /(?:theo\s*dõi|follow)\s*(?:kênh|trang|mình|tôi|ngay|để|nhé|nha)?|(?:nhớ|hãy|đừng\s+quên)\s*(?:theo\s*dõi|follow)/iu
  },
  {
    label: 'vi:dang_ky',
    regex: /(?:đăng\s*ký|subscribe)\s*(?:kênh|ngay|để|nhé|nha)?/iu
  },
  {
    label: 'vi:binh_luan',
    regex:
      /(?:để\s*lại\s*bình\s*luận|bình\s*luận\s*(?:bên\s*dưới|ở\s*dưới|ngay|cho|nhé|nha)|comment\s*(?:bên\s*dưới|ở\s*dưới|ngay))/iu
  },
  {
    label: 'vi:tag',
    regex: /(?:tag|gắn\s*thẻ)\s*(?:bạn\s*bè|người\s*thân|ai\s*đó)/iu
  },
  {
    label: 'vi:luu_lai',
    regex: /(?:lưu\s*lại|lưu\s*ngay)\s*(?:video|bài\s*viết|bài\s*này|clip)/iu
  }
];

/**
 * Detects Meta Engagement Bait phrases in Vietnamese or English text.
 * Returns a list of matched rule labels (empty array means compliant).
 */
export function detectEngagementBait(text: string): string[] {
  const matches: string[] = [];
  for (const rule of ENGAGEMENT_BAIT_RULES) {
    if (rule.regex.test(text)) {
      matches.push(rule.label);
    }
  }
  return matches;
}

/**
 * Formats a social media post into 2 distinct, breathable paragraphs separated by
 * a blank line (`\n\n`). Preserves existing multi-paragraph formatting and cleanly
 * splits single-block 2–4 sentence posts into two balanced paragraphs without
 * breaking numbers like 9.99 or abbreviations.
 */
export function formatSocialPostTwoParagraphs(rawPost: string): string {
  const normalized = rawPost
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .trim();
  if (!normalized) return '';

  const explicitParagraphs = normalized
    .split(/\n{2,}/)
    .map((p) => p.replace(/[ \t]+/g, ' ').trim())
    .filter((p) => p.length > 0);

  if (explicitParagraphs.length >= 2) {
    return explicitParagraphs.join('\n\n');
  }

  const singleLines = normalized
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0);

  if (singleLines.length >= 2) {
    const splitAt = Math.ceil(singleLines.length / 2);
    const first = singleLines.slice(0, splitAt).join(' ');
    const second = singleLines.slice(splitAt).join(' ');
    return `${first}\n\n${second}`;
  }

  const flat = singleLines[0] ?? normalized;
  // Split at sentence-ending punctuation followed by whitespace (avoiding decimals like 9.99)
  const sentences = flat
    .split(/(?<=[.!?…])(?=\s+[^\s])/u)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (sentences.length < 2) {
    return flat;
  }

  const splitAt = Math.ceil(sentences.length / 2);
  const first = sentences.slice(0, splitAt).join(' ');
  const second = sentences.slice(splitAt).join(' ');
  return `${first}\n\n${second}`;
}

export function buildContentSystemPrompt(
  outputLanguage: OutputLanguage,
  sourceKind: 'audio' | 'text' | 'image'
): string {
  const langInstruction =
    outputLanguage === 'vi'
      ? 'Viết TOÀN BỘ kết quả đầu ra (kịch bản video và bài đăng mạng xã hội) bằng TIẾNG VIỆT tự nhiên, chân thật, giàu cảm xúc.'
      : 'Write ALL outputs (the 60-second video script and the social media post) in crisp, natural, authentic ENGLISH.';

  const sourceInstruction =
    sourceKind === 'image'
      ? 'Carefully read and extract (OCR) all visible text and key ideas from the provided image.'
      : sourceKind === 'text'
        ? 'Read the user raw notes/text carefully and preserve all key facts and core ideas.'
        : 'Listen carefully to the user voice recording and transcribe the core message accurately.';

  const transcriptDesc =
    sourceKind === 'image'
      ? '1. "transcript": accurate OCR text extracted from the image (cleaned into readable sentences).'
      : sourceKind === 'text'
        ? '1. "transcript": faithful cleaned summary of the user text input.'
        : '1. "transcript": faithful cleaned transcript of what the speaker said.';

  const scriptClosingInstruction =
    outputLanguage === 'vi'
      ? '2. "videoScript60s": kịch bản video ngắn 60 giây sẵn sàng quay (TikTok/Reels/Shorts), bố cục rõ ràng gồm: [HOOK 0–3s] mở đầu thu hút tự nhiên, [NỘI DUNG CHÍNH 4–48s] trình bày súc tích các ý cốt lõi, và [KẾT MỞ 49–60s] kết thúc bằng một câu gợi mở suy nghĩ, góc nhìn cá nhân hoặc thông điệp đọng lại tự nhiên. TUYỆT ĐỐI KHÔNG kêu gọi like, share, follow, subscribe, comment, tag bạn bè, bấm thích, chia sẻ, theo dõi kênh, đăng ký kênh, để lại bình luận hay lưu lại video.'
      : '2. "videoScript60s": a ready-to-film 60-second short video script (TikTok/Reels/Shorts) clearly structured with [HOOK 0–3s] an organic attention-grabbing opening, [MAIN BODY 4–48s] concise core insights, and [SOFT CLOSING 49–60s] a natural soft closing using a thoughtful reflection, personal perspective, or lingering takeaway. STRICTLY NO engagement bait (never ask viewers to like, share, follow, subscribe, comment, tag friends, or save).';

  const socialPostInstruction =
    outputLanguage === 'vi'
      ? '3. "socialPost": bài đăng mạng xã hội gồm ĐÚNG 3 đến 4 câu ngắn gọn, BẮT BUỘC chia thành ĐÚNG 2 đoạn riêng biệt cách nhau bằng một dòng trống thật (không in chữ \\n ra văn bản): Đoạn 1 (1–2 câu) mở đầu thu hút và nêu thông tin chính ngắn gọn; Đoạn 2 (1–2 câu) là góc nhìn đọng lại hoặc câu kết mở tự nhiên. Tuyệt đối tuân thủ Meta Policies & Monetization Policies (không kêu gọi tương tác hay engagement bait).'
      : '3. "socialPost": a punchy social media post consisting of EXACTLY 3 to 4 sentences, STRICTLY formatted as TWO distinct short paragraphs separated by an actual blank line (never output literal backslash-n): Paragraph 1 (1–2 sentences) with an engaging opening and concise core insight; Paragraph 2 (1–2 sentences) with a lingering perspective or natural soft closing. Strictly comply with Meta Policies & Monetization Policies (zero engagement bait or calls to interact).';

  return [
    META_POLICY_SYSTEM_INSTRUCTION,
    sourceInstruction,
    langInstruction,
    'Return strictly valid JSON with 3 fields:',
    transcriptDesc,
    scriptClosingInstruction,
    socialPostInstruction
  ].join('\n');
}

/**
 * Gemini Flash service running exclusively on the Google Cloud backend.
 * Uses Gemini Flash for low latency, OCR + multimodal audio/image understanding, and high margin.
 * NEVER exposes GEMINI_API_KEY to mobile clients.
 */
export class GeminiFlashService implements GeminiGenerator {
  private client: GoogleGenAI | null = null;

  constructor(private readonly config: AppConfig) {
    if (this.config.aiMode === 'live') {
      if (this.config.useVertexAi) {
        this.client = new GoogleGenAI({
          vertexai: true,
          project: this.config.gcpProjectId,
          location: this.config.gcpLocation
        });
      } else if (this.config.geminiApiKey) {
        this.client = new GoogleGenAI({
          apiKey: this.config.geminiApiKey
        });
      }
    }
  }

  private buildPrompt(
    outputLanguage: OutputLanguage,
    sourceKind: 'audio' | 'text' | 'image'
  ): string {
    return buildContentSystemPrompt(outputLanguage, sourceKind);
  }

  private generateMockResult(params: {
    seedText: string;
    outputLanguage: OutputLanguage;
  }): AiGenerationResult {
    const cleanTranscript = params.seedText.trim();

    if (params.outputLanguage === 'vi') {
      return {
        transcript: cleanTranscript,
        videoScript60s: [
          '[HOOK 0–3s] Đôi khi ý tưởng đắt giá nhất lại nằm ngay trong vài dòng ghi chú tưởng chừng rất đơn giản.',
          '',
          `[NỘI DUNG CHÍNH 4–48s] Nhiều người làm nội dung bị kẹt ở trang giấy trắng vì cố gắng viết thật hoàn hảo ngay từ đầu. Thay vào đó, hãy đi thẳng vào điểm cốt lõi: "${cleanTranscript}". Khi tách thành ba ý mạch lạc gồm vấn đề thực tế, góc nhìn rõ ràng và một ví dụ gần gũi, thông điệp sẽ trở nên dễ hiểu và tự nhiên hơn nhiều.`,
          '',
          '[KẾT MỞ 49–60s] Sự chân thật và đều đặn mỗi ngày luôn có sức lan tỏa bền bỉ hơn mọi công thức cầu kỳ.'
        ].join('\n'),
        socialPost: [
          'Những ý tưởng giá trị thường xuất hiện vào lúc chúng ta ít ngờ nhất, chỉ cần được ghi lại kịp thời. Biến một ghi chú ngắn thành câu chuyện mạch lạc giúp tiết kiệm hàng giờ loay hoay trước màn hình trống.',
          'Khi nội dung đủ rõ ràng và chân thật, nó sẽ tự tìm thấy đúng người cần nghe. Đôi khi bắt đầu từ điều giản dị lại là bước đi nhẹ nhàng nhất.'
        ].join('\n\n'),
        modelUsed: `${this.config.geminiModel} (sandbox-preview)`
      };
    }

    return {
      transcript: cleanTranscript,
      videoScript60s: [
        '[HOOK 0–3s] Sometimes the clearest 60-second story starts as a rough note you almost ignored.',
        '',
        `[MAIN BODY 4–48s] Most creators stall at a blank page because they try to polish every word too early. Start directly from your core idea: "${cleanTranscript}". Shape it into three crisp beats: a relatable problem, a practical perspective, and one grounded example that makes the insight click.`,
        '',
        '[SOFT CLOSING 49–60s] Clarity and consistency always outlast perfection—especially when your message feels genuinely human.'
      ].join('\n'),
      socialPost: [
        'Great stories rarely begin as polished drafts; they start as one honest observation captured in the moment. Turning rough notes into a clear narrative removes the friction of staring at an empty screen.',
        'When a message is genuinely useful, it resonates on its own terms. Simplicity is often what makes an idea stay with someone long after the screen goes dark.'
      ].join('\n\n'),
      modelUsed: `${this.config.geminiModel} (sandbox-preview)`
    };
  }

  private normalizeAudioMimeType(mimeType?: string): string {
    const raw = (mimeType || '').split(';')[0].trim().toLowerCase();
    if (
      !raw ||
      raw === 'application/octet-stream' ||
      raw === 'audio/m4a' ||
      raw === 'audio/x-m4a' ||
      raw === 'audio/mp4a-latm'
    ) {
      return 'audio/mp4';
    }
    if (raw === 'audio/mp3') {
      return 'audio/mpeg';
    }
    return raw;
  }

  private async callStructuredModel(
    parts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    >
  ): Promise<AiGenerationResult> {
    if (!this.client) {
      throw new Error('Gemini client is not initialized.');
    }

    const response = await this.client.models.generateContent({
      model: this.config.geminiModel,
      contents: [{ role: 'user', parts }],
      config: {
        systemInstruction: META_POLICY_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            transcript: { type: Type.STRING },
            videoScript60s: { type: Type.STRING },
            socialPost: { type: Type.STRING }
          },
          required: ['transcript', 'videoScript60s', 'socialPost']
        }
      }
    });

    const rawText = response.text?.trim();
    if (!rawText) {
      throw new Error('Gemini Flash returned an empty response.');
    }

    const parsed = JSON.parse(rawText) as {
      transcript?: string;
      videoScript60s?: string;
      socialPost?: string;
    };

    if (!parsed.videoScript60s || !parsed.socialPost) {
      throw new Error('Gemini Flash response missed required output sections.');
    }

    return {
      transcript: parsed.transcript?.trim() || '',
      videoScript60s: parsed.videoScript60s.trim(),
      socialPost: formatSocialPostTwoParagraphs(parsed.socialPost),
      modelUsed: this.config.geminiModel
    };
  }

  private async runStructuredGeneration(
    parts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    >,
    outputLanguage: OutputLanguage
  ): Promise<AiGenerationResult> {
    const initial = await this.callStructuredModel(parts);

    const violations = [
      ...detectEngagementBait(initial.videoScript60s),
      ...detectEngagementBait(initial.socialPost)
    ];

    if (violations.length === 0) {
      return initial;
    }

    // Automatic single rewrite pass if the model accidentally included engagement bait
    const rewriteInstruction =
      outputLanguage === 'vi'
        ? 'Bản nháp sau có chứa cụm từ kêu gọi tương tác bị cấm theo Meta Policies (engagement bait). Hãy giữ nguyên "transcript" và ý chính, nhưng viết lại "videoScript60s" và "socialPost" hoàn toàn bằng TIẾNG VIỆT, loại bỏ 100% các từ/câu kêu gọi like, share, follow, subscribe, comment, tag bạn bè, bấm thích, chia sẻ, theo dõi, đăng ký kênh, để lại bình luận, lưu lại video; thay câu kết bằng một câu gợi mở suy nghĩ hoặc thông điệp đọng lại tự nhiên.'
        : 'The draft below contains Meta Engagement Bait phrases. Keep "transcript" and the core insights intact, but rewrite "videoScript60s" and "socialPost" in crisp ENGLISH removing 100% of any requests to like, share, follow, subscribe, comment, tag friends, or save; replace the ending with a natural, calm soft closing.';

    return this.callStructuredModel([
      { text: rewriteInstruction },
      {
        text: JSON.stringify({
          transcript: initial.transcript,
          videoScript60s: initial.videoScript60s,
          socialPost: initial.socialPost
        })
      }
    ]);
  }

  async generateFromAudio(
    input: ProcessAudioInput
  ): Promise<AiGenerationResult> {
    if (this.config.aiMode === 'mock' || !this.client) {
      const seedText =
        input.demoTranscript?.trim() ||
        (input.outputLanguage === 'vi'
          ? `Bản ghi âm ${Math.round(input.durationSeconds)} giây về bí quyết biến ý tưởng nói nhanh thành nội dung video ngắn và bài viết mạng xã hội mỗi ngày.`
          : `A ${Math.round(input.durationSeconds)}-second voice note about turning spoken ideas into daily short-form videos and social media posts effortlessly.`);
      return this.generateMockResult({
        seedText,
        outputLanguage: input.outputLanguage
      });
    }

    const prompt = this.buildPrompt(input.outputLanguage, 'audio');
    const parts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
    > = [{ text: prompt }];

    if (input.audioBuffer && input.audioBuffer.length > 0) {
      parts.push({
        inlineData: {
          mimeType: this.normalizeAudioMimeType(input.mimeType),
          data: input.audioBuffer.toString('base64')
        }
      });
    } else if (input.demoTranscript) {
      parts.push({
        text: `Speaker transcript input:\n${input.demoTranscript}`
      });
    } else {
      throw new Error('No audio content provided for Gemini processing.');
    }

    return this.runStructuredGeneration(parts, input.outputLanguage);
  }

  async generateFromText(
    input: ProcessTextInput
  ): Promise<AiGenerationResult> {
    const cleanText = input.text.trim();
    if (!cleanText) {
      throw new Error('No text content provided for Gemini processing.');
    }

    if (this.config.aiMode === 'mock' || !this.client) {
      return this.generateMockResult({
        seedText: cleanText,
        outputLanguage: input.outputLanguage
      });
    }

    const prompt = this.buildPrompt(input.outputLanguage, 'text');
    return this.runStructuredGeneration(
      [{ text: prompt }, { text: `User raw text/notes:\n${cleanText}` }],
      input.outputLanguage
    );
  }

  async generateFromImage(
    input: ProcessImageInput
  ): Promise<AiGenerationResult> {
    if (!input.imageBuffer || input.imageBuffer.length === 0) {
      throw new Error('No image content provided for Gemini OCR processing.');
    }

    if (this.config.aiMode === 'mock' || !this.client) {
      const seedText =
        input.outputLanguage === 'vi'
          ? 'Nội dung văn bản được trích xuất (OCR) từ hình ảnh người dùng tải lên.'
          : 'Text extracted via OCR from the uploaded user image.';
      return this.generateMockResult({
        seedText,
        outputLanguage: input.outputLanguage
      });
    }

    const prompt = this.buildPrompt(input.outputLanguage, 'image');
    return this.runStructuredGeneration(
      [
        { text: prompt },
        {
          inlineData: {
            mimeType: input.mimeType,
            data: input.imageBuffer.toString('base64')
          }
        }
      ],
      input.outputLanguage
    );
  }
}
