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

export interface GeminiGenerator {
  generateFromAudio(input: ProcessAudioInput): Promise<AiGenerationResult>;
}

/**
 * Gemini Flash service running exclusively on the Google Cloud backend.
 * Prioritizes gemini-2.5-flash for low latency and high profit margin.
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

  private buildPrompt(outputLanguage: OutputLanguage): string {
    const langInstruction =
      outputLanguage === 'vi'
        ? 'Viết TOÀN BỘ kết quả đầu ra (kịch bản video và bài đăng mạng xã hội) bằng TIẾNG VIỆT tự nhiên, cuốn hút.'
        : 'Write ALL outputs (the 60-second video script and the social media post) in crisp, natural ENGLISH.';

    return [
      'You are VoiceScript AI, an expert short-form content strategist.',
      'Listen carefully to the user voice recording and transcribe the core message accurately.',
      langInstruction,
      'Return strictly valid JSON with 3 fields:',
      '1. "transcript": faithful cleaned transcript of what the speaker said.',
      '2. "videoScript60s": a ready-to-film 60-second short video script (TikTok/Reels/Shorts) structured clearly with an attention-grabbing opening HOOK (first 3 seconds), concise main body with key points, and a strong closing CTA.',
      '3. "socialPost": a punchy social media post consisting of EXACTLY 3 to 4 sentences summarizing the idea with a conversational tone.'
    ].join('\n');
  }

  private generateMockResult(input: ProcessAudioInput): AiGenerationResult {
    const cleanTranscript =
      input.demoTranscript?.trim() ||
      (input.outputLanguage === 'vi'
        ? `Bản ghi âm ${Math.round(input.durationSeconds)} giây về bí quyết biến ý tưởng nói nhanh thành nội dung video ngắn và bài viết mạng xã hội mỗi ngày.`
        : `A ${Math.round(input.durationSeconds)}-second voice note about turning spoken ideas into daily short-form videos and social media posts effortlessly.`);

    if (input.outputLanguage === 'vi') {
      return {
        transcript: cleanTranscript,
        videoScript60s: [
          '[HOOK 0–3s] Bạn có biết chỉ cần nói ra suy nghĩ trong 60 giây, bạn đã có sẵn nội dung đăng cả tuần không?',
          '',
          `[NỘI DUNG CHÍNH 4–48s] Phần lớn người làm nội dung bị kẹt ở trang giấy trắng vì cố gắng viết quá hoàn hảo. Thay vì ngồi gõ hàng giờ, hãy bấm ghi âm ngay khi ý tưởng vừa xuất hiện: "${cleanTranscript}". Sau đó, chia thành 3 ý rõ ràng: vấn đề khách hàng gặp phải, giải pháp thực tế của bạn và một ví dụ dễ nhớ.`,
          '',
          '[CTA 49–60s] Thử nói ra 1 ý tưởng ngay hôm nay và lưu lại video này để áp dụng cho bài đăng tiếp theo của bạn nhé!'
        ].join('\n'),
        socialPost:
          'Đừng để ý tưởng hay trôi qua chỉ vì bạn không có thời gian ngồi viết. Chỉ cần ghi âm nhanh suy nghĩ tự nhiên nhất của bạn, AI sẽ giúp chắt lọc thành kịch bản video 60 giây sắc bén ngay lập tức. Sự đều đặn luôn thắng sự hoàn hảo trên mạng xã hội. Bạn đang muốn chia sẻ chủ đề nào trong tuần này?',
        modelUsed: `${this.config.geminiModel} (sandbox-preview)`
      };
    }

    return {
      transcript: cleanTranscript,
      videoScript60s: [
        '[HOOK 0–3s] Stop staring at a blank screen—your next viral 60-second video is already in your voice.',
        '',
        `[MAIN BODY 4–48s] Most creators burn hours trying to type the perfect script when speaking takes less than a minute. Here is the core takeaway from your note: "${cleanTranscript}". Break it into three punchy beats: name the relatable pain point, share your practical fix, and give one concrete takeaway viewers can try today.`,
        '',
        '[CTA 49–60s] Save this workflow for your next shoot and drop a comment with the topic you want to record next!'
      ].join('\n'),
      socialPost:
        'Great content starts with a clear spoken thought, not a two-hour writing session. Recording your natural voice captures the energy and authenticity audiences connect with most. Turn one quick voice memo into both a ready-to-film script and a clean social update in seconds. What topic is on your mind to share today?',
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

  async generateFromAudio(
    input: ProcessAudioInput
  ): Promise<AiGenerationResult> {
    if (this.config.aiMode === 'mock' || !this.client) {
      return this.generateMockResult(input);
    }

    const prompt = this.buildPrompt(input.outputLanguage);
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
}
