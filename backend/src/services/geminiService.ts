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
    const langInstruction =
      outputLanguage === 'vi'
        ? 'Viết TOÀN BỘ kết quả đầu ra (kịch bản video và bài đăng mạng xã hội) bằng TIẾNG VIỆT tự nhiên, cuốn hút.'
        : 'Write ALL outputs (the 60-second video script and the social media post) in crisp, natural ENGLISH.';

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

    return [
      'You are VoiceScript AI, an expert short-form content strategist.',
      sourceInstruction,
      langInstruction,
      'Return strictly valid JSON with 3 fields:',
      transcriptDesc,
      '2. "videoScript60s": a ready-to-film 60-second short video script (TikTok/Reels/Shorts) structured clearly with an attention-grabbing opening HOOK (first 3 seconds), concise main body with key points, and a strong closing CTA.',
      '3. "socialPost": a punchy social media post consisting of EXACTLY 3 to 4 sentences summarizing the idea with a conversational tone.'
    ].join('\n');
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
          '[HOOK 0–3s] Bạn có biết chỉ cần vài dòng ghi chú ngắn, bạn đã có sẵn kịch bản video triệu view chưa?',
          '',
          `[NỘI DUNG CHÍNH 4–48s] Phần lớn người làm nội dung bị kẹt ở trang giấy trắng vì cố gắng viết quá hoàn hảo. Hãy đi thẳng vào ý cốt lõi: "${cleanTranscript}". Sau đó, chia thành 3 ý rõ ràng: vấn đề khách hàng gặp phải, giải pháp thực tế của bạn và một ví dụ dễ nhớ.`,
          '',
          '[CTA 49–60s] Lưu lại video này ngay và áp dụng cho bài đăng tiếp theo của bạn nhé!'
        ].join('\n'),
        socialPost:
          'Đừng để ý tưởng hay bị bỏ quên chỉ vì bạn chưa có thời gian biên tập dài dòng. Chỉ từ ghi chú ngắn hoặc hình ảnh có chữ, AI sẽ giúp chắt lọc thành kịch bản video 60 giây sắc bén ngay lập tức. Sự đều đặn luôn thắng sự hoàn hảo trên mạng xã hội. Bạn đang muốn chia sẻ chủ đề nào trong tuần này?',
        modelUsed: `${this.config.geminiModel} (sandbox-preview)`
      };
    }

    return {
      transcript: cleanTranscript,
      videoScript60s: [
        '[HOOK 0–3s] Stop staring at a blank screen—your next viral 60-second video is already in your notes.',
        '',
        `[MAIN BODY 4–48s] Most creators burn hours trying to draft the perfect script. Here is the core takeaway from your input: "${cleanTranscript}". Break it into three punchy beats: name the relatable pain point, share your practical fix, and give one concrete takeaway viewers can try today.`,
        '',
        '[CTA 49–60s] Save this workflow for your next shoot and drop a comment with the topic you want to post next!'
      ].join('\n'),
      socialPost:
        'Great content starts with one clear idea, not a two-hour writing session. Turn raw notes or text from an image into both a ready-to-film 60-second script and a crisp social post in seconds. Consistency beats perfection on every platform. What topic are you sharing today?',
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

  private async runStructuredGeneration(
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
      socialPost: parsed.socialPost.trim(),
      modelUsed: this.config.geminiModel
    };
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

    return this.runStructuredGeneration(parts);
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
    return this.runStructuredGeneration([
      { text: prompt },
      { text: `User raw text/notes:\n${cleanText}` }
    ]);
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
    return this.runStructuredGeneration([
      { text: prompt },
      {
        inlineData: {
          mimeType: input.mimeType,
          data: input.imageBuffer.toString('base64')
        }
      }
    ]);
  }
}
