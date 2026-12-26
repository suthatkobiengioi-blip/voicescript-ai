import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { GoogleGenAI, Type } from '@google/genai';
import { AppConfig, MAX_VIDEO_INLINE_BYTES } from '../config/env';
import {
  AiGenerationResult,
  DEFAULT_WRITING_STYLE,
  OutputLanguage,
  WRITING_STYLES,
  WritingStyle
} from '../types/domain';
import { resolveFfmpegBinaryPath } from './ttsVideoService';
import {
  adjustScriptLengthDeterministically,
  calculateVideoWordBudget,
  countSpokenScriptWords,
  evaluateWordCountDeviation,
  formatDurationMmSs,
  stripStageDirectionsFromScript,
  VideoWordBudget
} from './videoDurationService';

const execFileAsync = promisify(execFile);

export interface ProcessAudioInput {
  audioBuffer?: Buffer;
  mimeType?: string;
  demoTranscript?: string;
  outputLanguage: OutputLanguage;
  writingStyle?: WritingStyle;
  durationSeconds: number;
}

export interface ProcessTextInput {
  text: string;
  outputLanguage: OutputLanguage;
  writingStyle?: WritingStyle;
}

export interface ProcessImageInput {
  imageBuffer: Buffer;
  mimeType: string;
  outputLanguage: OutputLanguage;
  writingStyle?: WritingStyle;
}

export interface ProcessVideoInput {
  videoBuffer?: Buffer;
  gcsUri?: string;
  mimeType: string;
  fileName?: string;
  outputLanguage: OutputLanguage;
  writingStyle?: WritingStyle;
  durationSeconds?: number;
}

export interface GeminiGenerator {
  generateFromAudio(input: ProcessAudioInput): Promise<AiGenerationResult>;
  generateFromText?(input: ProcessTextInput): Promise<AiGenerationResult>;
  generateFromImage?(input: ProcessImageInput): Promise<AiGenerationResult>;
  generateFromVideo?(input: ProcessVideoInput): Promise<AiGenerationResult>;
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

export function resolveWritingStyle(raw?: string): WritingStyle {
  if (raw && (WRITING_STYLES as readonly string[]).includes(raw)) {
    return raw as WritingStyle;
  }
  return DEFAULT_WRITING_STYLE;
}

const WRITING_STYLE_DIRECTIVES: Record<
  WritingStyle,
  { vi: string; en: string }
> = {
  natural: {
    vi: 'PHONG CÁCH VIẾT: TỰ NHIÊN / ĐỜI THƯỜNG (Natural). Dùng ngôn ngữ giao tiếp gần gũi, chân thật, nhịp câu vừa phải như đang trò chuyện trực tiếp với một người bạn tin cậy; tránh từ ngữ học thuật cứng nhắc hay văn mẫu.',
    en: 'WRITING STYLE: NATURAL / CONVERSATIONAL (Natural). Use warm, everyday spoken language with an authentic, approachable rhythm—like speaking directly to a trusted friend—without stiff jargon or robotic phrasing.'
  },
  professional: {
    vi: 'PHONG CÁCH VIẾT: CHUYÊN GIA (Professional). Dùng giọng điệu điềm tĩnh, sắc bén, giàu uy tín chuyên môn; lập luận chặt chẽ theo cấu trúc rõ ràng, từ vựng chuẩn mực dễ hiểu và nhịp điệu tự tin, súc tích.',
    en: 'WRITING STYLE: PROFESSIONAL / EXPERT (Professional). Use an authoritative, structured, credible tone with crisp insights, clear domain vocabulary, and confident, concise pacing suitable for industry leaders.'
  },
  humorous: {
    vi: 'PHONG CÁCH VIẾT: HÀI HƯỚC (Humorous). Dùng giọng điệu dí dỏm, thông minh, có cú twist duyên dáng hoặc quan sát đời thường khiến người xem bật cười nhẹ nhàng; nhịp câu linh hoạt, tươi vui nhưng vẫn truyền tải rõ ý cốt lõi và tuyệt đối không dùng câu kêu gọi tương tác bị cấm.',
    en: 'WRITING STYLE: HUMOROUS / WITTY (Humorous). Use playful, sharp observational wit, light comedic timing, and relatable twists that bring a smile while keeping the core insight crystal clear and strictly avoiding forbidden engagement bait.'
  },
  inspiring: {
    vi: 'PHONG CÁCH VIẾT: TRUYỀN CẢM HỨNG (Inspiring). Dùng giọng điệu ấm áp, giàu hình ảnh và nội lực tích cực; nhịp câu uyển chuyển, nâng đỡ cảm xúc giúp người nghe thấy được thấu hiểu và có thêm động lực bền bỉ sau khi xem xong.',
    en: 'WRITING STYLE: INSPIRING / UPLIFTING (Inspiring). Use empathetic, evocative imagery and steady, empowering cadence that sparks quiet motivation, optimism, and a memorable emotional lift.'
  },
  storytelling: {
    vi: 'PHONG CÁCH VIẾT: KỂ CHUYỆN (Storytelling). Dẫn dắt theo mạch truyện sinh động: mở đầu bằng một khoảnh khắc hoặc bối cảnh cụ thể, phát triển qua nút thắt/bước ngoặt gần gũi và khép lại bằng bài học đọng lại tự nhiên thay vì liệt kê khô khan.',
    en: 'WRITING STYLE: STORYTELLING (Storytelling). Build a vivid narrative arc: open in a concrete scene or moment, move through a relatable turning point or tension, and land on an organic, lingering takeaway rather than a dry list.'
  },
  soft_sell: {
    vi: 'PHONG CÁCH VIẾT: BÁN HÀNG TINH TẾ (Soft-sell). Dẫn dắt bằng giá trị thực tế và sự đồng cảm với nỗi đau/nhu cầu của người xem, lồng ghép giải pháp hoặc lợi ích một cách khéo léo, thuyết phục nhẹ nhàng mà không phô trương, không ép mua và TUYỆT ĐỐI không kêu gọi tương tác bị cấm (như like, share, follow, comment, bình luận nhận giá).',
    en: 'WRITING STYLE: SOFT-SELL / VALUE-FIRST (Soft-sell). Lead with genuine empathy for a real pain point and weave in the practical value or solution subtly and persuasively—zero hard pressure, zero fake urgency, and STRICTLY zero forbidden engagement-bait CTAs (no like, share, follow, subscribe, or comment prompts).'
  }
};

export function buildWritingStyleInstruction(
  writingStyle: WritingStyle,
  outputLanguage: OutputLanguage
): string {
  const safeStyle = resolveWritingStyle(writingStyle);
  return WRITING_STYLE_DIRECTIVES[safeStyle][outputLanguage];
}

export function buildContentSystemPrompt(
  outputLanguage: OutputLanguage,
  sourceKind: 'audio' | 'text' | 'image' | 'video',
  writingStyle: WritingStyle = DEFAULT_WRITING_STYLE,
  videoDurationSeconds?: number
): string {
  const safeStyle = resolveWritingStyle(writingStyle);
  const videoBudget: VideoWordBudget | null =
    sourceKind === 'video' &&
    typeof videoDurationSeconds === 'number' &&
    Number.isFinite(videoDurationSeconds) &&
    videoDurationSeconds > 0
      ? calculateVideoWordBudget(videoDurationSeconds, outputLanguage)
      : null;

  const langInstruction =
    outputLanguage === 'vi'
      ? 'Viết TOÀN BỘ kết quả đầu ra (kịch bản video và bài đăng mạng xã hội) bằng TIẾNG VIỆT chuẩn xác, cuốn hút.'
      : 'Write ALL outputs (the video script and the social media post) in crisp, natural, authentic ENGLISH.';

  const styleInstruction = buildWritingStyleInstruction(
    safeStyle,
    outputLanguage
  );

  const styleConsistencyRule =
    outputLanguage === 'vi'
      ? 'Áp dụng nhất quán giọng điệu, cách chọn từ và nhịp câu của phong cách viết trên cho CẢ "videoScript60s" (3 khối Hook | Nội dung chính | Kết mở) lẫn "socialPost" (2 đoạn cách nhau bằng dòng trống).'
      : 'Apply the tone, vocabulary, and sentence rhythm of the selected writing style consistently across BOTH "videoScript60s" (Hook | Main Body | Soft Closing) and "socialPost" (2 distinct paragraphs).';

  const sourceInstruction =
    sourceKind === 'video'
      ? 'Watch and listen carefully to the uploaded video from start to finish (both spoken dialogue/audio and visual progression/on-screen text) so the narration closely follows the actual events in the video.'
      : sourceKind === 'image'
        ? 'Carefully read and extract (OCR) all visible text and key ideas from the provided image.'
        : sourceKind === 'text'
          ? 'Read the user raw notes/text carefully and preserve all key facts and core ideas.'
          : 'Listen carefully to the user voice recording and transcribe the core message accurately.';

  const transcriptDesc =
    sourceKind === 'video'
      ? '1. "transcript": faithful cleaned transcript and key on-screen highlights extracted from the uploaded video.'
      : sourceKind === 'image'
        ? '1. "transcript": accurate OCR text extracted from the image (cleaned into readable sentences).'
        : sourceKind === 'text'
          ? '1. "transcript": faithful cleaned summary of the user text input.'
          : '1. "transcript": faithful cleaned transcript of what the speaker said.';

  const noStageDirectionsRule =
    outputLanguage === 'vi'
      ? 'QUY TẮC LỜI ĐỌC TTS SẠCH: Phần nội dung bên dưới 3 tiêu đề chỉ chứa LỜI ĐỌC THUẦN TÚY cho giọng đọc AI (TTS). TUYỆT ĐỐI KHÔNG chèn chỉ dẫn sân khấu, mô tả cảnh quay hay hiệu ứng âm thanh như (cười), (nhạc nổi lên), (chuyển cảnh), (ngừng 2 giây), *nhấn giọng*, [cận cảnh].'
      : 'CLEAN TTS NARRATION RULE: Write PURE spoken narration only underneath the 3 section headers. NEVER insert stage directions, camera cues, or sound cues such as (smiles), (laughs), (music fades in), (cut to close-up), (pause), *whispers*, or [B-roll].';

  const scriptClosingInstruction = videoBudget
    ? outputLanguage === 'vi'
      ? `2. "videoScript60s": kịch bản lời đọc khớp chính xác thời lượng thực tế của video tải lên (${videoBudget.durationSeconds} giây — ${formatDurationMmSs(videoBudget.durationSeconds)}), bám sát diễn biến thực tế trong video theo đúng phong cách đã chọn. ĐỘ DÀI BẮT BUỘC: mục tiêu ~${videoBudget.targetWordCount} từ (bắt buộc nằm trong khoảng ${videoBudget.minWordCount}–${videoBudget.maxWordCount} từ lời đọc, KHÔNG tính các nhãn tiêu đề trong ngoặc vuông; đã trừ hao khoảng nghỉ TTS theo nhịp ~${videoBudget.baseWordsPerSecond} từ/giây). Bố cục 3 khối rõ ràng: [HOOK 0–${videoBudget.hookEndSecond}s], [NỘI DUNG CHÍNH ${videoBudget.bodyStartSecond}–${videoBudget.bodyEndSecond}s], và [KẾT MỞ ${videoBudget.closingStartSecond}–${videoBudget.durationSeconds}s] kết bằng câu gợi mở tự nhiên. ${noStageDirectionsRule} TUYỆT ĐỐI KHÔNG kêu gọi like, share, follow, subscribe, comment, tag bạn bè, bấm thích, chia sẻ, theo dõi kênh, đăng ký kênh, để lại bình luận hay lưu lại video.`
      : `2. "videoScript60s": a voiceover script calibrated to the exact uploaded video duration (${videoBudget.durationSeconds} seconds — ${formatDurationMmSs(videoBudget.durationSeconds)}), closely following the actual progression of the video in the selected writing style. MANDATORY WORD COUNT: aim for ~${videoBudget.targetWordCount} spoken words (strictly between ${videoBudget.minWordCount} and ${videoBudget.maxWordCount} spoken words, EXCLUDING the bracketed section headers; already buffered for natural TTS pauses at ~${videoBudget.baseWordsPerSecond} words/sec). Use 3 clear blocks: [HOOK 0–${videoBudget.hookEndSecond}s], [MAIN BODY ${videoBudget.bodyStartSecond}–${videoBudget.bodyEndSecond}s], and [SOFT CLOSING ${videoBudget.closingStartSecond}–${videoBudget.durationSeconds}s] ending with a calm natural soft closing. ${noStageDirectionsRule} STRICTLY NO engagement bait (never ask viewers to like, share, follow, subscribe, comment, tag friends, or save).`
    : outputLanguage === 'vi'
      ? '2. "videoScript60s": kịch bản video ngắn 60 giây sẵn sàng quay (TikTok/Reels/Shorts), bố cục rõ ràng gồm: [HOOK 0–3s] mở đầu thu hút tự nhiên đúng phong cách đã chọn, [NỘI DUNG CHÍNH 4–48s] trình bày súc tích các ý cốt lõi, và [KẾT MỞ 49–60s] kết thúc bằng một câu gợi mở suy nghĩ, góc nhìn cá nhân hoặc thông điệp đọng lại tự nhiên. TUYỆT ĐỐI KHÔNG kêu gọi like, share, follow, subscribe, comment, tag bạn bè, bấm thích, chia sẻ, theo dõi kênh, đăng ký kênh, để lại bình luận hay lưu lại video.'
      : '2. "videoScript60s": a ready-to-film 60-second short video script (TikTok/Reels/Shorts) clearly structured with [HOOK 0–3s] an organic opening matching the selected writing style, [MAIN BODY 4–48s] concise core insights, and [SOFT CLOSING 49–60s] a natural soft closing using a thoughtful reflection, personal perspective, or lingering takeaway. STRICTLY NO engagement bait (never ask viewers to like, share, follow, subscribe, comment, tag friends, or save).';

  const socialPostInstruction =
    outputLanguage === 'vi'
      ? '3. "socialPost": bài đăng mạng xã hội gồm ĐÚNG 3 đến 4 câu ngắn gọn đúng phong cách viết đã chọn, BẮT BUỘC chia thành ĐÚNG 2 đoạn riêng biệt cách nhau bằng một dòng trống thật (không in chữ \\n ra văn bản): Đoạn 1 (1–2 câu) mở đầu thu hút và nêu thông tin chính ngắn gọn; Đoạn 2 (1–2 câu) là góc nhìn đọng lại hoặc câu kết mở tự nhiên. Tuyệt đối tuân thủ Meta Policies & Monetization Policies (không kêu gọi tương tác hay engagement bait).'
      : '3. "socialPost": a punchy social media post in the selected writing style consisting of EXACTLY 3 to 4 sentences, STRICTLY formatted as TWO distinct short paragraphs separated by an actual blank line (never output literal backslash-n): Paragraph 1 (1–2 sentences) with an engaging opening and concise core insight; Paragraph 2 (1–2 sentences) with a lingering perspective or natural soft closing. Strictly comply with Meta Policies & Monetization Policies (zero engagement bait or calls to interact).';

  return [
    META_POLICY_SYSTEM_INSTRUCTION,
    sourceInstruction,
    langInstruction,
    styleInstruction,
    styleConsistencyRule,
    'Return strictly valid JSON with 3 fields:',
    transcriptDesc,
    scriptClosingInstruction,
    socialPostInstruction
  ].join('\n');
}

/**
 * Gemini Flash service running exclusively on the Google Cloud backend.
 * Uses Gemini Flash for low latency, OCR + multimodal audio/image/video understanding, and high margin.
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
    sourceKind: 'audio' | 'text' | 'image' | 'video',
    writingStyle: WritingStyle = DEFAULT_WRITING_STYLE,
    videoDurationSeconds?: number
  ): string {
    return buildContentSystemPrompt(
      outputLanguage,
      sourceKind,
      writingStyle,
      videoDurationSeconds
    );
  }

  private generateMockResult(params: {
    seedText: string;
    outputLanguage: OutputLanguage;
    writingStyle?: WritingStyle;
  }): AiGenerationResult {
    const cleanTranscript = params.seedText.trim();
    const style = resolveWritingStyle(params.writingStyle);

    if (params.outputLanguage === 'vi') {
      const hookByStyle: Record<WritingStyle, string> = {
        natural:
          'Đôi khi ý tưởng đắt giá nhất lại nằm ngay trong vài dòng ghi chú tưởng chừng rất đơn giản.',
        professional:
          'Dữ liệu thực tế cho thấy điểm nghẽn lớn nhất của đội ngũ sáng tạo nằm ở khâu cấu trúc thông điệp.',
        humorous:
          'Có ai từng mở máy lên định quay video nghiêm túc nhưng ngồi nhìn màn hình hết 20 phút vẫn chưa nói được câu nào chưa?',
        inspiring:
          'Mỗi câu chuyện chạm tới người nghe đều bắt đầu từ khoảnh khắc bạn dám nói ra điều mình thực sự tin tưởng.',
        storytelling:
          'Sáng hôm đó, tôi chỉ kịp ghi vội hai dòng trên điện thoại trước khi bước lên chuyến xe sớm.',
        soft_sell:
          'Nếu mỗi ngày bạn mất cả giờ để biến ý tưởng rời rạc thành bài đăng rõ ràng, có một cách nhẹ nhàng hơn nhiều.'
      };

      const closingByStyle: Record<WritingStyle, string> = {
        natural:
          'Sự chân thật và đều đặn mỗi ngày luôn có sức lan tỏa bền bỉ hơn mọi công thức cầu kỳ.',
        professional:
          'Một quy trình tinh gọn luôn tạo ra chất lượng ổn định và lợi thế dài hạn rõ rệt.',
        humorous:
          'Nói ngắn gọn, cười nhẹ một cái rồi bắt đầu luôn — đôi khi thế lại hiệu quả bất ngờ.',
        inspiring:
          'Một bước nhỏ hôm nay đủ sức mở ra cả một hành trình mới khi bạn giữ vững nhịp đi của riêng mình.',
        storytelling:
          'Và chính khoảnh khắc giản dị ấy lại trở thành khởi đầu cho những thay đổi lớn nhất về sau.',
        soft_sell:
          'Khi công cụ phù hợp gánh bớt phần rườm rà, bạn sẽ có thêm thời gian cho điều thực sự tạo nên giá trị.'
      };

      return {
        transcript: cleanTranscript,
        videoScript60s: [
          `[HOOK 0–3s] ${hookByStyle[style]}`,
          '',
          `[NỘI DUNG CHÍNH 4–48s] Nhiều người làm nội dung bị kẹt ở trang giấy trắng vì cố gắng viết thật hoàn hảo ngay từ đầu. Thay vào đó, hãy đi thẳng vào điểm cốt lõi: "${cleanTranscript}". Khi tách thành ba ý mạch lạc gồm vấn đề thực tế, góc nhìn rõ ràng và một ví dụ gần gũi, thông điệp sẽ trở nên dễ hiểu và tự nhiên hơn nhiều.`,
          '',
          `[KẾT MỞ 49–60s] ${closingByStyle[style]}`
        ].join('\n'),
        socialPost: [
          `${hookByStyle[style]} Biến một ghi chú ngắn thành câu chuyện mạch lạc giúp tiết kiệm hàng giờ loay hoay trước màn hình trống.`,
          `${closingByStyle[style]} Khi nội dung đủ rõ ràng và chân thật, nó sẽ tự tìm thấy đúng người cần nghe.`
        ].join('\n\n'),
        modelUsed: `${this.config.geminiModel} (sandbox-preview)`
      };
    }

    const enHookByStyle: Record<WritingStyle, string> = {
      natural:
        'Sometimes the clearest 60-second story starts as a rough note you almost ignored.',
      professional:
        'Most content bottlenecks have nothing to do with talent—they come down to message structure.',
      humorous:
        'Ever opened your notes app ready to create a masterpiece, only to stare at a blinking cursor for twenty minutes?',
      inspiring:
        'Every voice that truly resonates begins the moment you trust a simple, honest thought.',
      storytelling:
        'It started on an ordinary Tuesday morning with two hurried lines scribbled on a phone screen.',
      soft_sell:
        'When turning rough ideas into polished drafts takes hours out of your week, a smarter workflow changes everything.'
    };

    const enClosingByStyle: Record<WritingStyle, string> = {
      natural:
        'Clarity and consistency always outlast perfection—especially when your message feels genuinely human.',
      professional:
        'A disciplined framework turns scattered insights into reliable, repeatable communication.',
      humorous:
        'Keep it brief, keep it light, and let the message do the heavy lifting.',
      inspiring:
        'Small, steady steps today quietly shape the momentum you will thank yourself for tomorrow.',
      storytelling:
        'Looking back, that small unfiltered moment turned out to be the part people remembered most.',
      soft_sell:
        'When the right process removes the friction, your energy stays focused on the work that matters most.'
    };

    return {
      transcript: cleanTranscript,
      videoScript60s: [
        `[HOOK 0–3s] ${enHookByStyle[style]}`,
        '',
        `[MAIN BODY 4–48s] Most creators stall at a blank page because they try to polish every word too early. Start directly from your core idea: "${cleanTranscript}". Shape it into three crisp beats: a relatable problem, a practical perspective, and one grounded example that makes the insight click.`,
        '',
        `[SOFT CLOSING 49–60s] ${enClosingByStyle[style]}`
      ].join('\n'),
      socialPost: [
        `${enHookByStyle[style]} Turning rough notes into a clear narrative removes the friction of staring at an empty screen.`,
        `${enClosingByStyle[style]} Simplicity is often what makes an idea stay with someone long after the screen goes dark.`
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
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
      | { fileData: { fileUri: string; mimeType: string } }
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
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
      | { fileData: { fileUri: string; mimeType: string } }
    >,
    outputLanguage: OutputLanguage,
    writingStyle: WritingStyle = DEFAULT_WRITING_STYLE
  ): Promise<AiGenerationResult> {
    const initial = await this.callStructuredModel(parts);

    const violations = [
      ...detectEngagementBait(initial.videoScript60s),
      ...detectEngagementBait(initial.socialPost)
    ];

    if (violations.length === 0) {
      return initial;
    }

    const styleReminder = buildWritingStyleInstruction(
      writingStyle,
      outputLanguage
    );

    // Automatic single rewrite pass if the model accidentally included engagement bait
    const rewriteInstruction =
      outputLanguage === 'vi'
        ? `Bản nháp sau có chứa cụm từ kêu gọi tương tác bị cấm theo Meta Policies (engagement bait). Hãy giữ nguyên "transcript", ý chính và ${styleReminder}, nhưng viết lại "videoScript60s" và "socialPost" hoàn toàn bằng TIẾNG VIỆT, loại bỏ 100% các từ/câu kêu gọi like, share, follow, subscribe, comment, tag bạn bè, bấm thích, chia sẻ, theo dõi, đăng ký kênh, để lại bình luận, lưu lại video; thay câu kết bằng một câu gợi mở suy nghĩ hoặc thông điệp đọng lại tự nhiên.`
        : `The draft below contains Meta Engagement Bait phrases. Keep "transcript", the core insights, and ${styleReminder} intact, but rewrite "videoScript60s" and "socialPost" in crisp ENGLISH removing 100% of any requests to like, share, follow, subscribe, comment, tag friends, or save; replace the ending with a natural, calm soft closing.`;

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
    const writingStyle = resolveWritingStyle(input.writingStyle);

    if (this.config.aiMode === 'mock' || !this.client) {
      const seedText =
        input.demoTranscript?.trim() ||
        (input.outputLanguage === 'vi'
          ? `Bản ghi âm ${Math.round(input.durationSeconds)} giây về bí quyết biến ý tưởng nói nhanh thành nội dung video ngắn và bài viết mạng xã hội mỗi ngày.`
          : `A ${Math.round(input.durationSeconds)}-second voice note about turning spoken ideas into daily short-form videos and social media posts effortlessly.`);
      return this.generateMockResult({
        seedText,
        outputLanguage: input.outputLanguage,
        writingStyle
      });
    }

    const prompt = this.buildPrompt(input.outputLanguage, 'audio', writingStyle);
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

    return this.runStructuredGeneration(
      parts,
      input.outputLanguage,
      writingStyle
    );
  }

  async generateFromText(
    input: ProcessTextInput
  ): Promise<AiGenerationResult> {
    const cleanText = input.text.trim();
    if (!cleanText) {
      throw new Error('No text content provided for Gemini processing.');
    }
    const writingStyle = resolveWritingStyle(input.writingStyle);

    if (this.config.aiMode === 'mock' || !this.client) {
      return this.generateMockResult({
        seedText: cleanText,
        outputLanguage: input.outputLanguage,
        writingStyle
      });
    }

    const prompt = this.buildPrompt(input.outputLanguage, 'text', writingStyle);
    return this.runStructuredGeneration(
      [{ text: prompt }, { text: `User raw text/notes:\n${cleanText}` }],
      input.outputLanguage,
      writingStyle
    );
  }

  async generateFromImage(
    input: ProcessImageInput
  ): Promise<AiGenerationResult> {
    if (!input.imageBuffer || input.imageBuffer.length === 0) {
      throw new Error('No image content provided for Gemini OCR processing.');
    }
    const writingStyle = resolveWritingStyle(input.writingStyle);

    if (this.config.aiMode === 'mock' || !this.client) {
      const seedText =
        input.outputLanguage === 'vi'
          ? 'Nội dung văn bản được trích xuất (OCR) từ hình ảnh người dùng tải lên.'
          : 'Text extracted via OCR from the uploaded user image.';
      return this.generateMockResult({
        seedText,
        outputLanguage: input.outputLanguage,
        writingStyle
      });
    }

    const prompt = this.buildPrompt(input.outputLanguage, 'image', writingStyle);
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
      input.outputLanguage,
      writingStyle
    );
  }

  private normalizeVideoMimeType(mimeType?: string): string {
    const raw = (mimeType || '').split(';')[0].trim().toLowerCase();
    if (!raw || raw === 'video/x-m4v' || raw === 'application/octet-stream') {
      return 'video/mp4';
    }
    return raw;
  }

  /**
   * When an uploaded video exceeds Vertex AI's direct inline size ceiling (14 MB),
   * extracts a compact mono MP3 audio track via bundled ffmpeg (or a compact 360p 1fps
   * silent MP4 fallback if the video has no audio stream) so processing succeeds reliably.
   */
  private async extractCompactMediaForLargeVideo(
    videoBuffer: Buffer,
    mimeType: string
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'toorex-video-'));
    const ext =
      mimeType === 'video/quicktime'
        ? 'mov'
        : mimeType === 'video/webm'
          ? 'webm'
          : 'mp4';
    const inputPath = path.join(tempDir, `input.${ext}`);
    const audioOutPath = path.join(tempDir, 'extracted.mp3');
    const compactVideoPath = path.join(tempDir, 'compact.mp4');
    const ffmpegBin = resolveFfmpegBinaryPath();

    try {
      await fsp.writeFile(inputPath, videoBuffer);

      // 1. Try fast audio extraction first (handles talking videos up to 25 MB in <1s)
      try {
        await execFileAsync(
          ffmpegBin,
          [
            '-y',
            '-i',
            inputPath,
            '-vn',
            '-ac',
            '1',
            '-ar',
            '16000',
            '-b:a',
            '48k',
            '-f',
            'mp3',
            audioOutPath
          ],
          { timeout: 35_000, maxBuffer: 4 * 1024 * 1024 }
        );
        const audioBuf = await fsp.readFile(audioOutPath);
        if (audioBuf.length > 256) {
          return { buffer: audioBuf, mimeType: 'audio/mpeg' };
        }
      } catch {
        // Video may have no audio track (e.g., silent screen recording); fall back to compact visual video
      }

      // 2. Fallback: compact 360p 1fps H.264 MP4 so Gemini can read on-screen text/visuals
      await execFileAsync(
        ffmpegBin,
        [
          '-y',
          '-i',
          inputPath,
          '-an',
          '-vf',
          'scale=-2:360',
          '-r',
          '1',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '32',
          '-movflags',
          '+faststart',
          compactVideoPath
        ],
        { timeout: 45_000, maxBuffer: 4 * 1024 * 1024 }
      );
      const compactBuf = await fsp.readFile(compactVideoPath);
      if (compactBuf.length > 0 && compactBuf.length <= MAX_VIDEO_INLINE_BYTES) {
        return { buffer: compactBuf, mimeType: 'video/mp4' };
      }
      throw new Error('Could not compact large video within AI payload limits.');
    } finally {
      await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  private applyDynamicVideoHeaders(
    script: string,
    budget: VideoWordBudget
  ): string {
    if (budget.outputLanguage === 'vi') {
      return script
        .replace(/\[HOOK[^\]]*\]/i, `[HOOK 0–${budget.hookEndSecond}s]`)
        .replace(
          /\[NỘI DUNG CHÍNH[^\]]*\]/i,
          `[NỘI DUNG CHÍNH ${budget.bodyStartSecond}–${budget.bodyEndSecond}s]`
        )
        .replace(
          /\[KẾT MỞ[^\]]*\]/i,
          `[KẾT MỞ ${budget.closingStartSecond}–${budget.durationSeconds}s]`
        );
    }
    return script
      .replace(/\[HOOK[^\]]*\]/i, `[HOOK 0–${budget.hookEndSecond}s]`)
      .replace(
        /\[MAIN BODY[^\]]*\]/i,
        `[MAIN BODY ${budget.bodyStartSecond}–${budget.bodyEndSecond}s]`
      )
      .replace(
        /\[SOFT CLOSING[^\]]*\]/i,
        `[SOFT CLOSING ${budget.closingStartSecond}–${budget.durationSeconds}s]`
      );
  }

  async generateFromVideo(
    input: ProcessVideoInput
  ): Promise<AiGenerationResult> {
    const hasBuffer = Boolean(input.videoBuffer && input.videoBuffer.length > 0);
    const hasGcsUri = Boolean(input.gcsUri && input.gcsUri.startsWith('gs://'));
    if (!hasBuffer && !hasGcsUri) {
      throw new Error('No video content provided for Gemini processing.');
    }
    const writingStyle = resolveWritingStyle(input.writingStyle);
    const budget =
      typeof input.durationSeconds === 'number' && input.durationSeconds > 0
        ? calculateVideoWordBudget(input.durationSeconds, input.outputLanguage)
        : null;

    if (this.config.aiMode === 'mock' || !this.client) {
      const durationNote =
        budget && budget.durationSeconds > 0
          ? `${budget.durationSeconds}s`
          : '';
      const seedText =
        input.outputLanguage === 'vi'
          ? `Nội dung trích xuất từ video tải lên${durationNote ? ` (${durationNote})` : ''} với điểm nhấn chính sẵn sàng dựng thành kịch bản lời đọc.`
          : `Key dialogue and visual takeaways extracted from the uploaded video${durationNote ? ` (${durationNote})` : ''}.`;
      const mock = this.generateMockResult({
        seedText,
        outputLanguage: input.outputLanguage,
        writingStyle
      });
      let calibratedScript = stripStageDirectionsFromScript(
        mock.videoScript60s
      );
      if (budget) {
        calibratedScript = this.applyDynamicVideoHeaders(
          calibratedScript,
          budget
        );
        calibratedScript = adjustScriptLengthDeterministically(
          calibratedScript,
          budget
        );
      }
      return {
        ...mock,
        videoScript60s: calibratedScript,
        wordCount: countSpokenScriptWords(calibratedScript)
      };
    }

    const normalizedMime = this.normalizeVideoMimeType(input.mimeType);
    const prompt = this.buildPrompt(
      input.outputLanguage,
      'video',
      writingStyle,
      input.durationSeconds
    );

    const mediaPart:
      | { inlineData: { mimeType: string; data: string } }
      | { fileData: { fileUri: string; mimeType: string } } =
      hasGcsUri && this.config.useVertexAi && input.gcsUri
        ? {
            fileData: {
              fileUri: input.gcsUri,
              mimeType: normalizedMime
            }
          }
        : await (async () => {
            if (!input.videoBuffer || input.videoBuffer.length === 0) {
              throw new Error(
                'Direct GCS video processing requires Vertex AI mode.'
              );
            }
            let mediaBuffer = input.videoBuffer;
            let mediaMime = normalizedMime;
            if (mediaBuffer.length > MAX_VIDEO_INLINE_BYTES) {
              const compacted = await this.extractCompactMediaForLargeVideo(
                mediaBuffer,
                normalizedMime
              );
              mediaBuffer = compacted.buffer;
              mediaMime = compacted.mimeType;
            }
            return {
              inlineData: {
                mimeType: mediaMime,
                data: mediaBuffer.toString('base64')
              }
            };
          })();

    let result = await this.runStructuredGeneration(
      [{ text: prompt }, mediaPart],
      input.outputLanguage,
      writingStyle
    );

    let cleanScript = stripStageDirectionsFromScript(result.videoScript60s);

    if (budget) {
      const initialWords = countSpokenScriptWords(cleanScript);
      const deviation = evaluateWordCountDeviation(initialWords, budget);

      if (deviation.status !== 'within_range') {
        const styleReminder = buildWritingStyleInstruction(
          writingStyle,
          input.outputLanguage
        );
        const adjustmentDirective =
          input.outputLanguage === 'vi'
            ? deviation.status === 'too_long'
              ? `Kịch bản lời đọc hiện có ${initialWords} từ, vượt quá mức phù hợp cho video dài ${budget.durationSeconds} giây. Hãy rút gọn nhẹ có kiểm soát phần "videoScript60s" về ĐÚNG khoảng ${budget.minWordCount}–${budget.maxWordCount} từ (mục tiêu ~${budget.targetWordCount} từ lời đọc, KHÔNG tính các nhãn trong ngoặc vuông). Giữ nguyên "transcript", "socialPost", bám sát diễn biến video, ${styleReminder}, KHÔNG chèn chỉ dẫn sân khấu và TUYỆT ĐỐI KHÔNG dùng câu kêu gọi tương tác (like/share/follow/comment).`
              : `Kịch bản lời đọc hiện chỉ có ${initialWords} từ, ngắn hơn độ dài video ${budget.durationSeconds} giây. Hãy mở rộng nhẹ có kiểm soát phần "videoScript60s" lên ĐÚNG khoảng ${budget.minWordCount}–${budget.maxWordCount} từ (mục tiêu ~${budget.targetWordCount} từ lời đọc, KHÔNG tính các nhãn trong ngoặc vuông) dựa sát trên diễn biến thực tế của video. Giữ nguyên "transcript", "socialPost", ${styleReminder}, KHÔNG chèn chỉ dẫn sân khấu và TUYỆT ĐỐI KHÔNG dùng câu kêu gọi tương tác (like/share/follow/comment).`
            : deviation.status === 'too_long'
              ? `The spoken script currently has ${initialWords} words, which is too long for this ${budget.durationSeconds}-second video. Gently condense "videoScript60s" to strictly ${budget.minWordCount}–${budget.maxWordCount} spoken words (target ~${budget.targetWordCount} words, excluding bracketed headers). Keep "transcript", "socialPost", the video's real progression, and ${styleReminder} intact, with ZERO stage directions and ZERO engagement bait.`
              : `The spoken script currently has ${initialWords} words, which is too short for this ${budget.durationSeconds}-second video. Gently expand "videoScript60s" to strictly ${budget.minWordCount}–${budget.maxWordCount} spoken words (target ~${budget.targetWordCount} words, excluding bracketed headers) staying faithful to the video's actual content. Keep "transcript", "socialPost", and ${styleReminder} intact, with ZERO stage directions and ZERO engagement bait.`;

        try {
          const adjusted = await this.runStructuredGeneration(
            [
              { text: adjustmentDirective },
              {
                text: JSON.stringify({
                  transcript: result.transcript,
                  videoScript60s: cleanScript,
                  socialPost: result.socialPost
                })
              }
            ],
            input.outputLanguage,
            writingStyle
          );
          result = adjusted;
          cleanScript = stripStageDirectionsFromScript(adjusted.videoScript60s);
        } catch {
          // Fall through to deterministic bounded adjustment if rewrite fails
        }
      }

      // Final bounded guardrail if still outside ±20%
      cleanScript = adjustScriptLengthDeterministically(cleanScript, budget);
    }

    return {
      ...result,
      videoScript60s: cleanScript,
      wordCount: countSpokenScriptWords(cleanScript)
    };
  }
}
