/* ==========================================================================
   Toorex Web App (/app) — End-User Client Controller
   Zero secrets, zero innerHTML, strict auth state machine, full 4-mode studio
   ========================================================================== */

(function () {
  const DEFAULT_API_BASE = 'https://voicescript-ai.cloud.run';
  const LANG_STORAGE_KEY = 'toorex_web_lang';
  const STYLE_STORAGE_KEY = 'toorex_web_writing_style';
  const OUTPUT_LANG_STORAGE_KEY = 'toorex_web_output_lang';
  const TOKEN_STORAGE_KEY = 'toorex_web_session_token';
  const EMAIL_STORAGE_KEY = 'toorex_web_session_email';

  const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
  const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
  const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
  const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const ALLOWED_VIDEO_MIMES = new Set([
    'video/mp4',
    'video/quicktime',
    'video/webm',
    'video/x-m4v',
    'video/3gpp',
    'video/mpeg'
  ]);
  const ALLOWED_VIDEO_EXTS = new Set(['mp4', 'mov', 'm4v', 'webm', '3gp', 'mpeg', 'mpg']);

  const AUTH_STEPS = new Set([
    'login',
    'register',
    'email_otp',
    'totp_2fa',
    'authenticated'
  ]);

  function resolveApiBaseUrl() {
    try {
      const override = new URLSearchParams(window.location.search).get('api');
      if (
        override &&
        /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/i.test(override)
      ) {
        return override.replace(/\/+$/, '');
      }
    } catch {
      // Ignore query errors
    }
    return DEFAULT_API_BASE;
  }

  const API_BASE = resolveApiBaseUrl();

  const STYLE_LABELS = {
    natural: { vi: 'Tự nhiên', en: 'Natural' },
    professional: { vi: 'Chuyên gia', en: 'Professional' },
    humorous: { vi: 'Hài hước', en: 'Humorous' },
    inspiring: { vi: 'Truyền cảm hứng', en: 'Inspiring' },
    storytelling: { vi: 'Kể chuyện', en: 'Storytelling' },
    soft_sell: { vi: 'Bán hàng tinh tế', en: 'Soft-sell' }
  };

  const INPUT_LABELS = {
    audio: { vi: 'Ghi âm', en: 'Audio' },
    text: { vi: 'Văn bản', en: 'Text' },
    image: { vi: 'Hình ảnh', en: 'Image' },
    video: { vi: 'Video', en: 'Video' }
  };

  const COPY = {
    vi: {
      showPw: 'Hiện',
      hidePw: 'Ẩn',
      networkError: 'Không thể kết nối máy chủ Toorex. Vui lòng thử lại.',
      passwordMismatch: 'Mật khẩu xác nhận không khớp.',
      passwordTooShort: 'Mật khẩu cần tối thiểu 8 ký tự.',
      otpSentMsg: (masked, sandboxCode) =>
        sandboxCode
          ? `Đã gửi mã xác minh 6 số tới ${masked} (Sandbox OTP: ${sandboxCode}).`
          : `Đã gửi mã xác minh 6 số tới ${masked}. Vui lòng kiểm tra hộp thư.`,
      resendWait: (s) => `Gửi lại (${s}s)`,
      resendReady: 'Gửi lại mã',
      recIdle: 'Nhấn nút đỏ để bắt đầu ghi âm trực tiếp',
      recRecording: 'Đang ghi âm... Nhấn lại nút đỏ để dừng',
      recDone: 'Đã ghi âm xong! Nhấn "Tạo kịch bản từ âm thanh" để xử lý.',
      recUnsupported: 'Trình duyệt không hỗ trợ ghi âm Micro. Bạn có thể tải tệp âm thanh từ máy.',
      recPermissionDenied: 'Không có quyền truy cập Micro. Hãy cấp quyền Micro trong trình duyệt hoặc tải file lên.',
      maxDurHint: (secs) => `Thời lượng tối đa theo gói: ${formatMmSs(secs)}`,
      audioTooLarge: 'Tệp âm thanh vượt quá giới hạn 10 MB.',
      imageInvalidType: 'Chỉ hỗ trợ hình ảnh JPG, PNG hoặc WebP.',
      imageTooLarge: 'Hình ảnh vượt quá giới hạn 5 MB.',
      videoInvalidType: 'Định dạng video chưa hỗ trợ. Vui lòng chọn MP4, MOV, M4V hoặc WebM.',
      videoTooLarge: (maxMb) => `Tệp video vượt quá giới hạn ${maxMb || 25} MB của gói hiện tại.`,
      videoDropHint: (maxMb, maxMins) =>
        `MP4, MOV, M4V hoặc WebM • Tối đa ${maxMb} MB / ${maxMins} phút • Tự căn số từ theo thời lượng thật`,
      textTooShort: 'Vui lòng nhập ít nhất 3 ký tự văn bản.',
      uploadingStep: 'Đang tải tệp lên máy chủ...',
      uploadingCloudStep: (pct) => `Đang tải video trực tiếp lên đám mây (${pct}%)...`,
      stageQueued: 'Đã vào hàng đợi xử lý video...',
      stageProbing: 'Đang đo chính xác thời lượng video...',
      stageAnalyzing: 'AI đang phân tích hình ảnh & lời thoại video...',
      stageSynthesizing: 'Đang tạo giọng đọc AI...',
      stageMerging: 'Đang ghép giọng đọc AI vào video MP4...',
      stageUploadingOutput: 'Đang hoàn tất tệp video MP4...',
      downloadingVideoStep: 'Đang tải tệp video MP4 về máy...',
      processingStep: 'Đang tạo nội dung...',
      processingFailed: 'Xử lý video không thành công',
      pollConnectionLost: 'Mất kết nối trong lúc theo dõi tiến trình xử lý video. Nếu tác vụ bị lỗi, credit sẽ tự động được hoàn lại — bạn có thể bấm Thử lại.',
      retryReuseCloud: 'Video gốc đã có sẵn trên đám mây — bấm Thử lại để chạy ngay mà không cần tải lên lại.',
      retryReupload: 'Bạn có thể bấm Thử lại ngay bên cạnh.',
      doneStep: 'Hoàn tất!',
      copiedScript: 'Đã sao chép kịch bản!',
      copiedPost: 'Đã sao chép bài đăng!',
      copiedKey: 'Đã sao chép khóa 2FA!',
      copiedRecovery: 'Đã sao chép đủ 8 mã khôi phục!',
      voiceTitle: 'Giọng đọc AI',
      voiceTierPro: 'Pro Studio AI',
      voiceTierStd: 'Chuẩn (Standard)',
      voiceFemale: 'Nữ',
      voiceMale: 'Nam',
      voiceNorth: 'Miền Bắc',
      voiceSouth: 'Miền Nam',
      voiceFreeNote: 'Gói Miễn phí dùng giọng AI Chuẩn. Nâng cấp Pro để mở khóa giọng Studio Miền Bắc / Miền Nam.',
      generatingAudio: 'Đang tạo giọng đọc AI...',
      audioReady: (voice, cache) => `Đã sẵn sàng • ${voice || 'AI Voice'}${cache === 'HIT' ? ' (Cache)' : ''}`,
      downloadingAudio: 'Đang chuẩn bị tệp MP3...',
      audioDownloaded: 'Đã tải tệp âm thanh MP3 về máy!',
      renderingVideo: 'Đang tạo giọng đọc AI & ghép vào video gốc (có thể mất 15–45 giây)...',
      videoDownloaded: 'Đã tạo và tải video lồng tiếng MP4 về máy!',
      pickSourceVideoPrompt: 'Vui lòng chọn lại tệp video gốc để ghép giọng đọc AI.',
      wordsUnit: (n) => `${n} từ`,
      quotaUsedFree: (used, limit) => `Đã dùng ${used}/${limit} lượt trong tháng này`,
      quotaUnlimited: (used) => `Đã dùng ${used} lượt • Không giới hạn`,
      quotaPro: (used, limit) => `Đã dùng ${used}/${limit} lượt trong tháng này`,
      filterLabel: 'Lọc',
      filterCount: (n) => `Lọc (${n})`,
      matchCount: (shown, total) => `Hiển thị ${shown} / ${total} bản ghi`,
      historyEmpty: 'Chưa có lịch sử kịch bản nào. Hãy tạo bản đầu tiên ở tab Trang chủ!',
      historyNoMatch: 'Không tìm thấy bản ghi nào khớp với từ khóa hoặc bộ lọc hiện tại.',
      itemCount: (n) => `${n} mục`,
      confirmDeleteItem: 'Bạn có chắc muốn xóa bản ghi lịch sử này?',
      itemDeleted: 'Đã xóa bản ghi khỏi lịch sử.',
      twoFaOn: 'Đã bật',
      twoFaOff: 'Chưa bật',
      twoFaSubOn: (rem) => `Đang bảo vệ tài khoản • Còn ${rem}/8 mã khôi phục`,
      twoFaSubOff: 'TOTP + 8 Mã khôi phục (Khuyên dùng)',
      twoFaEnabledInfo: (rem) =>
        `Xác thực 2FA đang BẬT trên tài khoản này. Bạn còn ${rem}/8 Mã khôi phục chưa sử dụng.`,
      twoFaDisabledMsg: 'Đã tắt xác thực 2FA thành công.',
      accountDeletedMsg: 'Tài khoản và toàn bộ dữ liệu đã được xóa vĩnh viễn.',
      sessionExpiredMsg: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
    },
    en: {
      showPw: 'Show',
      hidePw: 'Hide',
      networkError: 'Unable to connect to Toorex server. Please try again.',
      passwordMismatch: 'Confirmation password does not match.',
      passwordTooShort: 'Password must be at least 8 characters.',
      otpSentMsg: (masked, sandboxCode) =>
        sandboxCode
          ? `6-digit verification code sent to ${masked} (Sandbox OTP: ${sandboxCode}).`
          : `A 6-digit verification code was sent to ${masked}. Please check your inbox.`,
      resendWait: (s) => `Resend (${s}s)`,
      resendReady: 'Resend Code',
      recIdle: 'Tap the red button to start recording',
      recRecording: 'Recording... Tap the red button again to stop',
      recDone: 'Recording ready! Click "Generate Script from Audio" to process.',
      recUnsupported: 'Browser microphone recording is unavailable. You can upload an audio file below.',
      recPermissionDenied: 'Microphone permission denied. Allow microphone access or upload an audio file.',
      maxDurHint: (secs) => `Max duration for your plan: ${formatMmSs(secs)}`,
      audioTooLarge: 'Audio file exceeds the 10 MB limit.',
      imageInvalidType: 'Only JPG, PNG, or WebP images are supported.',
      imageTooLarge: 'Image file exceeds the 5 MB limit.',
      videoInvalidType: 'Unsupported video format. Please choose MP4, MOV, M4V, or WebM.',
      videoTooLarge: (maxMb) => `Video file exceeds your plan limit of ${maxMb || 25} MB.`,
      videoDropHint: (maxMb, maxMins) =>
        `MP4, MOV, M4V, or WebM • Up to ${maxMb} MB / ${maxMins} mins • Auto-synced to actual clip duration`,
      textTooShort: 'Please enter at least 3 characters of text.',
      uploadingStep: 'Uploading media...',
      uploadingCloudStep: (pct) => `Uploading video directly to cloud (${pct}%)...`,
      stageQueued: 'Queued for cloud video processing...',
      stageProbing: 'Reading exact video duration...',
      stageAnalyzing: 'AI is analyzing video visuals & dialogue...',
      stageSynthesizing: 'Synthesizing AI voiceover...',
      stageMerging: 'Merging AI voiceover into MP4 video...',
      stageUploadingOutput: 'Finalizing dubbed MP4 video...',
      downloadingVideoStep: 'Downloading dubbed MP4 video...',
      processingStep: 'Creating your content...',
      processingFailed: 'Video processing failed',
      pollConnectionLost: 'Lost connection while tracking video processing. If the job failed, your credits will be refunded automatically — click Retry to try again.',
      retryReuseCloud: 'Your video is already uploaded to the cloud — click Retry to run again without re-uploading.',
      retryReupload: 'You can click Retry to try again.',
      doneStep: 'Done!',
      copiedScript: 'Video script copied!',
      copiedPost: 'Social post copied!',
      copiedKey: '2FA setup key copied!',
      copiedRecovery: 'All 8 recovery codes copied!',
      voiceTitle: 'AI Voice',
      voiceTierPro: 'Pro Studio AI',
      voiceTierStd: 'Standard',
      voiceFemale: 'Female',
      voiceMale: 'Male',
      voiceNorth: 'Northern VN',
      voiceSouth: 'Southern VN',
      voiceFreeNote: 'Free plan uses Standard AI voice. Upgrade to Pro to unlock regional Studio AI voices.',
      generatingAudio: 'Synthesizing AI audio...',
      audioReady: (voice, cache) => `Ready • ${voice || 'AI Voice'}${cache === 'HIT' ? ' (Cached)' : ''}`,
      downloadingAudio: 'Preparing MP3 file...',
      audioDownloaded: 'MP3 audio downloaded!',
      renderingVideo: 'Synthesizing AI voiceover & merging with source video (15–45s)...',
      videoDownloaded: 'Dubbed MP4 video downloaded!',
      pickSourceVideoPrompt: 'Please select the original source video file to merge with AI voiceover.',
      wordsUnit: (n) => `${n} words`,
      quotaUsedFree: (used, limit) => `Used ${used}/${limit} scripts this month`,
      quotaUnlimited: (used) => `Used ${used} scripts • Unlimited`,
      quotaPro: (used, limit) => `Used ${used}/${limit} scripts this month`,
      filterLabel: 'Filter',
      filterCount: (n) => `Filter (${n})`,
      matchCount: (shown, total) => `Showing ${shown} of ${total} entries`,
      historyEmpty: 'No scripts yet. Create your first one in the Home tab!',
      historyNoMatch: 'No entries match your search or selected filters.',
      itemCount: (n) => `${n} ${n === 1 ? 'item' : 'items'}`,
      confirmDeleteItem: 'Delete this history entry permanently?',
      itemDeleted: 'History entry deleted.',
      twoFaOn: 'Enabled',
      twoFaOff: 'Off',
      twoFaSubOn: (rem) => `Account protected • ${rem}/8 recovery codes left`,
      twoFaSubOff: 'TOTP + 8 Recovery Codes (Recommended)',
      twoFaEnabledInfo: (rem) =>
        `Two-Factor Authentication is ENABLED. You have ${rem}/8 unused recovery codes remaining.`,
      twoFaDisabledMsg: 'Two-Factor Authentication has been disabled.',
      accountDeletedMsg: 'Your account and all data have been permanently deleted.',
      sessionExpiredMsg: 'Your session expired. Please sign in again.'
    }
  };

  const DEFAULT_CREDIT_COSTS = {
    text: 1,
    image: 2,
    audio: 2,
    audioExtended: 3,
    video_script: 5,
    video_voiceover: 5,
    tts_pro: 1,
    text_script: 1,
    image_script: 2,
    audio_script: 2,
    tts_studio: 1,
    dubbed_video: 5
  };

  const state = {
    lang: 'vi',
    authStep: 'login', // 'login' | 'register' | 'email_otp' | 'totp_2fa' | 'authenticated'
    activeTab: 'home', // 'home' | 'history' | 'settings'
    token: null,
    user: null,
    quota: null,
    credits: null,
    videoLimits: null,
    creditLedger: [],
    twoFactor: null,
    pendingOtpEmail: '',
    pending2faToken: '',
    pending2faEmail: '',
    resendCooldown: 0,

    // Composer
    inputMode: 'audio',
    outputLanguage: 'vi',
    writingStyle: 'natural',
    isProcessing: false,
    audioFile: null,
    audioDurationSeconds: 0,
    audioPreviewUrl: null,
    imageFile: null,
    imagePreviewUrl: null,
    videoFile: null,
    videoDurationSeconds: 0,
    videoPreviewUrl: null,

    // Recorder
    mediaRecorder: null,
    mediaStream: null,
    recChunks: [],
    recStartedAt: 0,
    recTimerId: null,

    // Result & Voice
    currentResult: null,
    voiceGender: 'female',
    voiceTier: 'standard',
    voiceRegion: 'north',
    activeDetailScript: null,
    pendingVideoRenderTarget: null, // { script, context: 'result' | 'detail' }
    lastFailedVideoScript: null, // { file, objectPath, contentType, durationSeconds }
    lastFailedVideoDub: null, // { script, sourceFile, context, objectPath }

    // History
    historyItems: [],
    historySearch: '',
    historyFilters: {
      inputType: '',
      outputLanguage: '',
      writingStyle: ''
    },
    historyFilterOpen: false,

    // 2FA Modal state
    twoFaManualKey: '',
    twoFaRecoveryCodes: []
  };

  // In-memory caches (never stored in localStorage)
  const sourceVideoByScriptId = new Map();
  const objectPathByScriptId = new Map();
  const ttsBlobCache = new Map();
  const activeObjectUrls = new Set();

  const $ = (id) => document.getElementById(id);

  function t() {
    return COPY[state.lang] || COPY.vi;
  }

  function formatMmSs(totalSecs) {
    const safe = Math.max(0, Math.round(Number(totalSecs) || 0));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function setVisible(el, visible) {
    if (!el) return;
    const show = Boolean(visible);
    el.hidden = !show;
    el.style.display = show ? '' : 'none';
    el.setAttribute('aria-hidden', String(!show));
  }

  function setBannerMessage(el, msg) {
    if (!el) return;
    const text = typeof msg === 'string' ? msg.trim() : '';
    el.textContent = text;
    setVisible(el, text.length > 0);
  }

  function showAuthAlert(msg) {
    setBannerMessage($('auth-alert'), msg);
  }

  function showAuthInfo(msg) {
    setBannerMessage($('auth-info'), msg);
  }

  function showOtpHint(msg) {
    setBannerMessage($('otp-hint-banner'), msg);
  }

  function showGlobalError(msg) {
    setBannerMessage($('global-error'), msg);
  }

  let globalToastTimer = null;
  function showGlobalToast(msg) {
    const el = $('global-toast');
    if (globalToastTimer) {
      window.clearTimeout(globalToastTimer);
      globalToastTimer = null;
    }
    const text = typeof msg === 'string' ? msg.trim() : '';
    setBannerMessage(el, text);
    if (!text) return;
    globalToastTimer = window.setTimeout(() => {
      setBannerMessage(el, '');
      globalToastTimer = null;
    }, 4000);
  }

  function hasProVoiceAccess() {
    const plan = String(state.quota?.plan || state.user?.plan || 'free').toLowerCase();
    return plan === 'pro' || plan === 'unlimited' || Boolean(state.quota?.isUnlimited);
  }

  function getMaxRecordingSeconds() {
    const plan = String(state.quota?.plan || state.user?.plan || 'free').toLowerCase();
    if (plan === 'unlimited') return 600;
    if (plan === 'pro') return 300;
    return 120;
  }

  function getVideoLimits() {
    if (state.videoLimits && typeof state.videoLimits.maxFileBytes === 'number') {
      return state.videoLimits;
    }
    const plan = String(state.quota?.plan || state.user?.plan || 'free').toLowerCase();
    return {
      plan,
      directUploadEnabled: false,
      maxFileBytes: MAX_VIDEO_BYTES,
      maxFileMb: 25,
      maxDurationSeconds: getMaxRecordingSeconds(),
      legacyMultipartMaxBytes: MAX_VIDEO_BYTES
    };
  }

  function updateVideoDropzoneHint() {
    const el = $('video-dropzone-hint');
    if (!el) return;
    const limits = getVideoLimits();
    const maxMins = Math.max(1, Math.round((limits.maxDurationSeconds || 120) / 60));
    el.textContent = t().videoDropHint(limits.maxFileMb || 25, maxMins);
  }

  /* ========================================================================
     Text Formatting, TTS Preparation & Search Helpers
     ======================================================================== */

  function prepareTextForTts(raw) {
    if (!raw || typeof raw !== 'string') return '';
    return raw
      .replace(/\[[^\]\n]{1,64}\]/g, ' ')
      .replace(
        /^\s*(?:hook|nội dung chính|noi dung chinh|kết mở|ket mo|kết|soft closing|main body|closing|cta)\s*(?:\([^)]*\))?\s*[:\-–—]\s*/gim,
        ''
      )
      .replace(/\r\n/g, '\n')
      .replace(/\n{2,}/g, '. ')
      .replace(/\n/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }

  function parseVideoScriptSections(scriptText) {
    const raw = (scriptText || '').trim();
    if (!raw) return [];
    const regex = /\[([^\]\n]{2,64})\]/g;
    const matches = [...raw.matchAll(regex)];
    if (matches.length < 2) {
      return [{ label: state.lang === 'en' ? 'FULL SCRIPT' : 'KỊCH BẢN ĐẦY ĐỦ', body: raw, isClosing: false }];
    }

    const sections = [];
    for (let i = 0; i < matches.length; i += 1) {
      const m = matches[i];
      const label = m[1].trim();
      const start = m.index + m[0].length;
      const end = i + 1 < matches.length ? matches[i + 1].index : raw.length;
      const body = raw.slice(start, end).trim();
      if (!body) continue;
      const lower = label.toLowerCase();
      const isClosing =
        lower.includes('kết') ||
        lower.includes('ket') ||
        lower.includes('closing') ||
        lower.includes('outro');
      sections.push({ label, body, isClosing });
    }

    return sections.length
      ? sections
      : [{ label: state.lang === 'en' ? 'FULL SCRIPT' : 'KỊCH BẢN ĐẦY ĐỦ', body: raw, isClosing: false }];
  }

  function splitSocialPostParagraphs(text) {
    const raw = (text || '').trim();
    if (!raw) return [];
    const byDouble = raw
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (byDouble.length >= 2) return byDouble;

    const sentences = raw.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g);
    if (!sentences || sentences.length < 2) return [raw];
    const clean = sentences.map((s) => s.trim()).filter(Boolean);
    if (clean.length < 2) return [raw];
    const mid = Math.ceil(clean.length / 2);
    return [clean.slice(0, mid).join(' '), clean.slice(mid).join(' ')].filter(Boolean);
  }

  function normalizeVietnamese(str) {
    return String(str || '')
      .replace(/[đĐ]/g, 'd')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function toLocalDateKey(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '0000-00-00';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function formatLocalDdMmYyyy(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    const day = String(d.getDate()).padStart(2, '0');
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const y = d.getFullYear();
    return `${day}/${m}/${y}`;
  }

  function formatLocalTime(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString(state.lang === 'en' ? 'en-AU' : 'vi-VN', {
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function normalizeDateTokensInQuery(q) {
    return q.replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, (_m, d, mo, y) => {
      return `${String(d).padStart(2, '0')}/${String(mo).padStart(2, '0')}/${y}`;
    });
  }

  function filterAndSearchHistory(items) {
    const { inputType, outputLanguage, writingStyle } = state.historyFilters;
    const rawQuery = normalizeDateTokensInQuery((state.historySearch || '').trim());

    const quotedPhrases = [];
    const stripped = rawQuery.replace(/["“”]([^"“”]+)["“”]/g, (_m, inner) => {
      const n = normalizeVietnamese(inner);
      if (n) quotedPhrases.push(n);
      return ' ';
    });
    const tokens = normalizeVietnamese(stripped)
      .split(' ')
      .filter((tok) => tok.length > 0);

    return items.filter((item) => {
      if (inputType && (item.inputType || 'audio') !== inputType) return false;
      if (outputLanguage && item.outputLanguage !== outputLanguage) return false;
      if (writingStyle && (item.writingStyle || 'natural') !== writingStyle) return false;

      if (!quotedPhrases.length && !tokens.length) return true;

      const styleObj = STYLE_LABELS[item.writingStyle || 'natural'] || STYLE_LABELS.natural;
      const haystack = normalizeVietnamese(
        [
          item.videoScript60s,
          item.socialPost,
          item.transcript,
          formatLocalDdMmYyyy(item.createdAt),
          styleObj.vi,
          styleObj.en
        ].join(' ')
      );

      for (const phrase of quotedPhrases) {
        if (!haystack.includes(phrase)) return false;
      }
      for (const tok of tokens) {
        if (!haystack.includes(tok)) return false;
      }
      return true;
    });
  }

  function groupHistoryByLocalDate(items) {
    const sorted = [...items].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    const groups = new Map();
    for (const item of sorted) {
      const key = toLocalDateKey(item.createdAt);
      if (!groups.has(key)) {
        groups.set(key, {
          dateKey: key,
          label: formatLocalDdMmYyyy(item.createdAt),
          items: []
        });
      }
      groups.get(key).items.push(item);
    }
    return Array.from(groups.values());
  }

  /* ========================================================================
     Language & i18n
     ======================================================================== */

  function detectLang() {
    try {
      const q = new URLSearchParams(window.location.search).get('lang');
      if (q === 'vi' || q === 'en') return q;
      const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
      if (saved === 'vi' || saved === 'en') return saved;
    } catch {
      // Ignore
    }
    return (navigator.language || 'vi').toLowerCase().startsWith('en') ? 'en' : 'vi';
  }

  function applyLanguage(lang) {
    state.lang = lang === 'en' ? 'en' : 'vi';
    document.documentElement.lang = state.lang;
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, state.lang);
    } catch {
      // Ignore
    }

    const titleEl = document.querySelector('title[data-vi][data-en]');
    if (titleEl) {
      document.title = titleEl.getAttribute(`data-${state.lang}`) || document.title;
    }

    document.querySelectorAll('[data-vi][data-en]').forEach((el) => {
      if (el.tagName === 'TITLE' || el.tagName === 'META') return;
      if (el.dataset && el.dataset.progressing === 'true') return;
      const val = el.getAttribute(`data-${state.lang}`);
      if (val !== null) el.textContent = val;
    });

    document.querySelectorAll('[data-placeholder-vi][data-placeholder-en]').forEach((el) => {
      const ph = el.getAttribute(`data-placeholder-${state.lang}`);
      if (ph !== null) el.placeholder = ph;
    });

    document.querySelectorAll('.lang-btn[data-set-lang]').forEach((btn) => {
      const active = btn.getAttribute('data-set-lang') === state.lang;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    document.querySelectorAll('.pw-toggle-btn[data-toggle-pw]').forEach((btn) => {
      const input = $(btn.getAttribute('data-toggle-pw'));
      if (input) {
        btn.textContent = input.type === 'password' ? t().showPw : t().hidePw;
      }
    });

    if (state.authStep === 'authenticated') {
      renderQuotaAndHeader();
      renderVoicePicker($('result-voice-picker'), state.currentResult);
      if (state.currentResult) renderResult(state.currentResult);
      renderHistory();
      renderSettings();
      if (state.activeDetailScript) {
        renderVoicePicker($('detail-voice-picker'), state.activeDetailScript);
        renderDetailModalContent(state.activeDetailScript);
      }
    }
    updateRecMaxHint();
    updateVideoDropzoneHint();
    updateFilterToggleLabel();
  }

  /* ========================================================================
     Auth State Machine & Session Persistence
     ======================================================================== */

  let resendIntervalId = null;
  function startResendCooldown(seconds) {
    if (resendIntervalId) {
      window.clearInterval(resendIntervalId);
      resendIntervalId = null;
    }
    state.resendCooldown = Math.max(0, Math.round(Number(seconds) || 60));
    const btn = $('otp-resend-btn');
    const tick = () => {
      if (!btn) return;
      if (state.resendCooldown <= 0) {
        btn.disabled = false;
        btn.textContent = t().resendReady;
        if (resendIntervalId) {
          window.clearInterval(resendIntervalId);
          resendIntervalId = null;
        }
      } else {
        btn.disabled = true;
        btn.textContent = t().resendWait(state.resendCooldown);
        state.resendCooldown -= 1;
      }
    };
    tick();
    if (state.resendCooldown > 0) {
      resendIntervalId = window.setInterval(tick, 1000);
    }
  }

  function setAuthStep(nextStep) {
    const step = AUTH_STEPS.has(nextStep) ? nextStep : 'login';
    state.authStep = step;
    if (document.body) {
      document.body.dataset.authStep = step;
    }

    const isAuthed = step === 'authenticated';
    setVisible($('auth-view'), !isAuthed);
    setVisible($('app-workspace'), isAuthed);
    setVisible($('webapp-nav'), isAuthed);
    setVisible($('webapp-mobile-nav'), isAuthed);
    setVisible($('header-credit-badge'), isAuthed);
    setVisible($('header-plan-badge'), isAuthed);
    setVisible($('header-user-btn'), isAuthed);
    setVisible($('header-signout-btn'), isAuthed);

    setVisible($('auth-login-form'), step === 'login');
    setVisible($('auth-register-form'), step === 'register');
    setVisible($('auth-otp-form'), step === 'email_otp');
    setVisible($('auth-2fa-form'), step === 'totp_2fa');

    showAuthAlert('');
    showAuthInfo('');
    if (step !== 'email_otp') {
      showOtpHint('');
    }
    if (!isAuthed) {
      showGlobalError('');
      showGlobalToast('');
      closeHistoryDetailModal();
      closeTwoFaModal();
      closeDeleteModal();
    }
  }

  function persistToken(token, email) {
    try {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
      window.localStorage.setItem(EMAIL_STORAGE_KEY, email || '');
    } catch {
      try {
        window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
        window.sessionStorage.setItem(EMAIL_STORAGE_KEY, email || '');
      } catch {
        // Ignore
      }
    }
  }

  function loadStoredToken() {
    try {
      const tkn = window.localStorage.getItem(TOKEN_STORAGE_KEY);
      if (tkn) return tkn;
    } catch {
      // Ignore
    }
    try {
      return window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
      return null;
    }
  }

  function clearStoredToken() {
    try {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
      window.localStorage.removeItem(EMAIL_STORAGE_KEY);
    } catch {
      // Ignore
    }
    try {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
      window.sessionStorage.removeItem(EMAIL_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }

  function clearSession(alertMsg) {
    stopRecording(true);
    clearStoredToken();
    state.token = null;
    state.user = null;
    state.quota = null;
    state.credits = null;
    state.videoLimits = null;
    state.creditLedger = [];
    state.twoFactor = null;
    state.pendingOtpEmail = '';
    state.pending2faToken = '';
    state.pending2faEmail = '';
    state.currentResult = null;
    state.historyItems = [];
    state.lastFailedVideoScript = null;
    state.lastFailedVideoDub = null;
    sourceVideoByScriptId.clear();
    objectPathByScriptId.clear();
    ttsBlobCache.clear();
    for (const url of activeObjectUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore
      }
    }
    activeObjectUrls.clear();

    setAuthStep('login');
    if (alertMsg) {
      showAuthAlert(alertMsg);
    }
  }

  /* ========================================================================
     Network Layer (Fetch JSON + XHR Multipart Upload + Binary Blob)
     ======================================================================== */

  function extractErrorFromJson(data, status) {
    const code = data?.error?.code || 'API_ERROR';
    const details = data?.error?.details || null;
    let msg =
      state.lang === 'en' && data?.error?.messageEn
        ? data.error.messageEn
        : data?.error?.message || `HTTP ${status}`;

    if (code === 'COST_CAP_EXCEEDED' && !data?.error?.message) {
      const spent =
        typeof details?.periodSpendUsd === 'number'
          ? `$${details.periodSpendUsd.toFixed(2)}`
          : '';
      const cap =
        typeof details?.periodCostCapUsd === 'number'
          ? `$${details.periodCostCapUsd.toFixed(2)}`
          : '';
      const ratioTxt = spent && cap ? ` (${spent} / ${cap} USD)` : '';
      msg =
        state.lang === 'en'
          ? `Your Pro account has reached the monthly safety cost cap${ratioTxt}. Your budget resets automatically next month.`
          : `Tài khoản Pro của bạn đã đạt trần ngân sách an toàn của chu kỳ tháng này${ratioTxt}. Ngân sách sẽ tự động đặt lại vào đầu tháng sau.`;
    }

    if (status === 402 && state.authStep === 'authenticated') {
      void loadCreditLedger();
    }

    const err = new Error(msg);
    err.status = status;
    err.code = code;
    err.details = details;
    err.retryAfterSeconds = data?.error?.retryAfterSeconds;
    return err;
  }

  function handleFatalAuthError(err) {
    if (
      state.authStep === 'authenticated' &&
      (err.status === 401 ||
        (err.status === 403 && err.code === 'ACCOUNT_DISABLED'))
    ) {
      clearSession(err.message || t().sessionExpiredMsg);
      return true;
    }
    return false;
  }

  async function apiJson(path, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    };
    const authToken = options.token !== undefined ? options.token : state.token;
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }

    let res;
    try {
      res = await fetch(`${API_BASE}${path}`, {
        method: options.method || 'GET',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined
      });
    } catch {
      const err = new Error(t().networkError);
      err.status = 0;
      err.code = 'NETWORK_ERROR';
      throw err;
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = extractErrorFromJson(data, res.status);
      handleFatalAuthError(err);
      throw err;
    }
    return data;
  }

  function apiMultipartXhr(path, formData, onUploadFraction) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE}${path}`, true);
      if (state.token) {
        xhr.setRequestHeader('Authorization', `Bearer ${state.token}`);
      }
      xhr.timeout = 180000;

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable && evt.total > 0 && typeof onUploadFraction === 'function') {
          onUploadFraction(evt.loaded / evt.total);
        }
      };

      xhr.onerror = () => {
        const err = new Error(t().networkError);
        err.status = 0;
        err.code = 'NETWORK_ERROR';
        reject(err);
      };

      xhr.ontimeout = () => {
        const err = new Error(t().networkError);
        err.status = 408;
        err.code = 'TIMEOUT';
        reject(err);
      };

      xhr.onload = () => {
        let data = {};
        try {
          data = xhr.responseText ? JSON.parse(xhr.responseText) : {};
        } catch {
          data = {};
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data);
        } else {
          const err = extractErrorFromJson(data, xhr.status);
          handleFatalAuthError(err);
          reject(err);
        }
      };

      xhr.send(formData);
    });
  }

  async function apiBinary(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (state.token) {
      headers.Authorization = `Bearer ${state.token}`;
    }
    if (options.jsonBody !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    let res;
    try {
      res = await fetch(`${API_BASE}${path}`, {
        method: options.method || 'POST',
        headers,
        body:
          options.formData !== undefined
            ? options.formData
            : options.jsonBody !== undefined
              ? JSON.stringify(options.jsonBody)
              : undefined
      });
    } catch {
      const err = new Error(t().networkError);
      err.status = 0;
      err.code = 'NETWORK_ERROR';
      throw err;
    }

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const err = extractErrorFromJson(data, res.status);
      handleFatalAuthError(err);
      throw err;
    }

    const blob = await res.blob();
    const creditBalHeader = res.headers.get('X-Credits-Balance');
    if (creditBalHeader && creditBalHeader !== 'unlimited') {
      const parsedBal = Number(creditBalHeader);
      if (Number.isFinite(parsedBal) && state.credits) {
        state.credits = { ...state.credits, balance: Math.max(0, parsedBal) };
        renderQuotaAndHeader();
        renderSettings();
      }
    }
    return {
      blob,
      voice: res.headers.get('X-TTS-Voice') || '',
      cache: res.headers.get('X-TTS-Cache') || '',
      tier: res.headers.get('X-TTS-Tier') || '',
      creditsCharged: Number(res.headers.get('X-Credits-Charged') || 0)
    };
  }

  /* ========================================================================
     Authenticated Entry & Profile Sync
     ======================================================================== */

  function getCreditCosts() {
    return state.credits?.costs || DEFAULT_CREDIT_COSTS;
  }

  function isUnlimitedCredits() {
    const plan = String(state.quota?.plan || state.user?.plan || 'free').toLowerCase();
    return Boolean(state.credits?.isUnlimited || state.quota?.isUnlimited || plan === 'unlimited');
  }

  function formatCreditBadgeText() {
    if (isUnlimitedCredits()) return '∞';
    const bal = Number(
      state.credits?.balance ?? state.quota?.creditBalance ?? state.user?.creditBalance ?? 0
    );
    return bal === 1 ? '1 credit' : `${bal} credits`;
  }

  function computeAudioDisplayCost() {
    const costs = getCreditCosts();
    const base = costs.audio_script ?? costs.audio ?? 2;
    const extended = costs.audioExtended ?? 3;
    if (!state.audioFile) {
      return `${base}–${extended}`;
    }
    const isExtended =
      state.audioDurationSeconds > 120 ||
      state.audioFile.size > 5 * 1024 * 1024;
    return isExtended ? extended : base;
  }

  function formatCreateVideoBtnProgress(stageKey, pct) {
    const safePct = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    const isEn = state.lang === 'en';
    if (stageKey === 'done' || safePct >= 100) {
      return isEn ? 'Done 100%' : 'Hoàn tất 100%';
    }
    if (stageKey === 'uploading') {
      return isEn ? `Uploading... ${safePct}%` : `Đang tải... ${safePct}%`;
    }
    if (stageKey === 'merging') {
      return isEn ? `Merging... ${safePct}%` : `Đang ghép... ${safePct}%`;
    }
    if (stageKey === 'saving') {
      return isEn ? `Saving... ${safePct}%` : `Đang lưu... ${safePct}%`;
    }
    return isEn ? `Creating... ${safePct}%` : `Đang tạo... ${safePct}%`;
  }

  function mapJobStageToBtnKey(stage) {
    if (stage === 'merging_video') return 'merging';
    if (stage === 'uploading_output') return 'saving';
    if (stage === 'completed') return 'done';
    return 'creating';
  }

  function setCreateVideoBtnProgress(btn, stageKey, pct) {
    if (!btn) return;
    const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    btn.dataset.progressing = 'true';
    btn.dataset.progressStage = stageKey;
    btn.dataset.progressPct = String(clamped);
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.classList.add('is-progressing');
    btn.style.setProperty('--btn-progress', `${clamped}%`);

    let labelEl = btn.querySelector('.action-btn-label');
    if (!labelEl) {
      labelEl = document.createElement('span');
      labelEl.className = 'action-btn-label';
      btn.replaceChildren(labelEl);
    }
    labelEl.textContent = formatCreateVideoBtnProgress(stageKey, clamped);
  }

  function resetCreateVideoBtn(btn) {
    if (!btn) return;
    delete btn.dataset.progressing;
    delete btn.dataset.progressStage;
    delete btn.dataset.progressPct;
    btn.classList.remove('is-progressing');
    btn.style.removeProperty('--btn-progress');
    btn.removeAttribute('aria-busy');
    btn.disabled = false;
    updateCreditCostButtons();
  }

  function updateCreditCostButtons() {
    const costs = getCreditCosts();
    const unlimited = isUnlimitedCredits();
    const isEn = state.lang === 'en';
    const costTag = (n) => {
      if (unlimited) return '';
      if (typeof n === 'string') return ` (-${n} credits)`;
      return ` (-${n} ${n === 1 ? 'credit' : 'credits'})`;
    };

    const audioBtn = $('audio-generate-btn');
    if (audioBtn) {
      audioBtn.textContent =
        (isEn ? 'Generate Script from Audio' : 'Tạo kịch bản từ âm thanh') +
        costTag(computeAudioDisplayCost());
    }
    const textBtn = $('text-generate-btn');
    if (textBtn) {
      textBtn.textContent =
        (isEn ? 'Generate Script from Text' : 'Tạo kịch bản từ văn bản') +
        costTag(costs.text_script ?? costs.text ?? 1);
    }
    const imgBtn = $('image-generate-btn');
    if (imgBtn) {
      imgBtn.textContent =
        (isEn ? 'Scan Image & Generate Script' : 'Đọc ảnh & Tạo kịch bản') +
        costTag(costs.image_script ?? costs.image ?? 2);
    }
    const vidBtn = $('video-generate-btn');
    if (vidBtn) {
      vidBtn.textContent =
        (isEn ? 'Analyze Video & Generate Script' : 'Phân tích Video & Tạo kịch bản') +
        costTag(costs.video_script ?? 5);
    }
    const dubTag = costTag(costs.dubbed_video ?? costs.video_voiceover ?? 5);
    const defaultDubLabel = (isEn ? 'Create Video' : 'Tạo Video') + dubTag;
    const resCreateBtn = $('res-create-video-btn');
    if (resCreateBtn) {
      if (resCreateBtn.dataset.progressing === 'true') {
        setCreateVideoBtnProgress(
          resCreateBtn,
          resCreateBtn.dataset.progressStage || 'creating',
          Number(resCreateBtn.dataset.progressPct || 0)
        );
      } else {
        resCreateBtn.textContent = defaultDubLabel;
      }
    }
    const detailCreateBtn = $('detail-create-video-btn');
    if (detailCreateBtn) {
      if (detailCreateBtn.dataset.progressing === 'true') {
        setCreateVideoBtnProgress(
          detailCreateBtn,
          detailCreateBtn.dataset.progressStage || 'creating',
          Number(detailCreateBtn.dataset.progressPct || 0)
        );
      } else {
        detailCreateBtn.textContent = defaultDubLabel;
      }
    }
  }

  async function enterWorkspace(token, preloaded) {
    state.token = token;
    const meData =
      preloaded &&
      preloaded.user &&
      preloaded.quota &&
      preloaded.credits &&
      preloaded.videoLimits
        ? preloaded
        : await apiJson('/api/me', { token });

    state.user = meData.user;
    state.quota = meData.quota;
    state.credits = meData.credits || null;
    state.videoLimits = meData.videoLimits || null;
    state.twoFactor = meData.twoFactor || { enabled: false, recoveryCodesRemaining: 0 };
    persistToken(token, state.user?.email || '');

    // Default voice tier based on plan
    state.voiceTier = hasProVoiceAccess() ? 'pro' : 'standard';

    setAuthStep('authenticated');
    setAppTab(state.activeTab || 'home');
    renderQuotaAndHeader();
    renderSettings();
    updateRecMaxHint();
    updateVideoDropzoneHint();

    // Load history & credit ledger in background
    void loadHistory();
    void loadCreditLedger();
  }

  function renderQuotaAndHeader() {
    if (!state.user) return;
    const email = state.user.email || '';
    const displayName = state.user.displayName || email.split('@')[0] || 'Toorex';
    const initial = (displayName.trim()[0] || 'T').toUpperCase();
    const plan = String(state.quota?.plan || state.user.plan || 'free').toLowerCase();
    const unlimited = isUnlimitedCredits();
    const bal = Number(
      state.credits?.balance ?? state.quota?.creditBalance ?? state.user?.creditBalance ?? 0
    );
    const allow = Math.max(
      1,
      Number(
        state.credits?.monthlyCreditAllowance ??
          state.credits?.monthlyAllowance ??
          state.quota?.creditMonthlyAllowance ??
          (plan === 'pro' ? 250 : 15)
      )
    );

    $('header-avatar-initial').textContent = initial;
    $('header-user-email').textContent = email;

    const badge = $('header-plan-badge');
    badge.textContent = plan.toUpperCase();
    badge.className = `plan-pill${plan === 'pro' ? ' is-pro' : plan === 'unlimited' ? ' is-unlimited' : ''}`;

    const creditPill = $('header-credit-badge');
    if (creditPill) {
      creditPill.textContent = formatCreditBadgeText();
      creditPill.className = `credit-pill${
        unlimited ? ' is-unlimited' : bal <= 2 ? ' is-low' : ''
      }`;
    }

    updateCreditCostButtons();

    // Show Credit Wallet strip on Home only for FREE plan
    const isFree = plan === 'free';
    const banner = $('home-quota-banner');
    setVisible(banner, isFree);
    if (isFree) {
      $('home-quota-title').textContent = 'FREE CREDIT WALLET';
      $('home-quota-meta').textContent =
        state.lang === 'en'
          ? `${bal} / ${allow} credits remaining this month`
          : `Còn ${bal} / ${allow} credits trong tháng này`;
      $('home-quota-bar').style.width = `${Math.min(100, Math.round((bal / allow) * 100))}%`;
    }
  }

  function setAppTab(tab) {
    const valid = tab === 'history' || tab === 'settings' ? tab : 'home';
    state.activeTab = valid;

    document.querySelectorAll('.webapp-nav-btn[data-app-tab]').forEach((btn) => {
      const active = btn.getAttribute('data-app-tab') === valid;
      btn.classList.toggle('is-active', active);
      if (active) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });

    setVisible($('tab-home'), valid === 'home');
    setVisible($('tab-history'), valid === 'history');
    setVisible($('tab-settings'), valid === 'settings');

    if (valid === 'history') {
      void loadHistory();
    } else if (valid === 'settings') {
      renderSettings();
      void loadCreditLedger();
    }
  }

  /* ========================================================================
     Composer: 4 Input Modes + MediaRecorder + Drag & Drop + Progress
     ======================================================================== */

  function setInputMode(mode) {
    const valid = ['audio', 'text', 'image', 'video'].includes(mode) ? mode : 'audio';
    state.inputMode = valid;
    document.querySelectorAll('.mode-tab[data-input-mode]').forEach((btn) => {
      const active = btn.getAttribute('data-input-mode') === valid;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    setVisible($('mode-panel-audio'), valid === 'audio');
    setVisible($('mode-panel-text'), valid === 'text');
    setVisible($('mode-panel-image'), valid === 'image');
    setVisible($('mode-panel-video'), valid === 'video');
  }

  function setOutputLanguage(lang) {
    state.outputLanguage = lang === 'en' ? 'en' : 'vi';
    try {
      window.localStorage.setItem(OUTPUT_LANG_STORAGE_KEY, state.outputLanguage);
    } catch {
      // Ignore
    }
    document.querySelectorAll('.choice-pill[data-output-lang]').forEach((btn) => {
      btn.classList.toggle(
        'is-active',
        btn.getAttribute('data-output-lang') === state.outputLanguage
      );
    });
  }

  function setWritingStyle(style) {
    state.writingStyle = STYLE_LABELS[style] ? style : 'natural';
    try {
      window.localStorage.setItem(STYLE_STORAGE_KEY, state.writingStyle);
    } catch {
      // Ignore
    }
    document.querySelectorAll('.style-chip[data-writing-style]').forEach((btn) => {
      btn.classList.toggle(
        'is-active',
        btn.getAttribute('data-writing-style') === state.writingStyle
      );
    });
  }

  function updateRecMaxHint() {
    const el = $('rec-max-hint');
    if (el) el.textContent = t().maxDurHint(getMaxRecordingSeconds());
  }

  function setSelectedAudio(file, durationSeconds) {
    if (state.audioPreviewUrl) {
      URL.revokeObjectURL(state.audioPreviewUrl);
      activeObjectUrls.delete(state.audioPreviewUrl);
      state.audioPreviewUrl = null;
    }
    state.audioFile = file;
    state.audioDurationSeconds = Math.max(1, Math.round(durationSeconds || 1));

    const previewCard = $('audio-preview-card');
    const genBtn = $('audio-generate-btn');
    if (!file) {
      setVisible(previewCard, false);
      $('audio-input-preview').removeAttribute('src');
      genBtn.disabled = true;
      updateCreditCostButtons();
      return;
    }

    const url = URL.createObjectURL(file);
    state.audioPreviewUrl = url;
    activeObjectUrls.add(url);
    $('audio-file-name').textContent = file.name || 'recording.webm';
    $('audio-file-meta').textContent = `${formatMmSs(state.audioDurationSeconds)} • ${formatBytes(file.size)}`;
    $('audio-input-preview').src = url;
    setVisible(previewCard, true);
    genBtn.disabled = false;
    updateCreditCostButtons();
  }

  async function probeMediaElementDuration(file, tagName) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const el = document.createElement(tagName);
      el.preload = 'metadata';
      const cleanup = (secs) => {
        URL.revokeObjectURL(url);
        resolve(secs);
      };
      el.onloadedmetadata = () => {
        const d = Number(el.duration);
        cleanup(Number.isFinite(d) && d > 0 ? Math.round(d) : 0);
      };
      el.onerror = () => cleanup(0);
      el.src = url;
    });
  }

  async function handleAudioFilePicked(file) {
    showGlobalError('');
    if (!file) return;
    if (file.size > MAX_AUDIO_BYTES) {
      showGlobalError(t().audioTooLarge);
      return;
    }
    const dur = (await probeMediaElementDuration(file, 'audio')) || 10;
    setSelectedAudio(file, dur);
  }

  async function startRecording() {
    showGlobalError('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
      showGlobalError(t().recUnsupported);
      return;
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      showGlobalError(t().recPermissionDenied);
      return;
    }

    const mimeCandidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus'
    ];
    let chosenMime = '';
    for (const candidate of mimeCandidates) {
      if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(candidate)) {
        chosenMime = candidate;
        break;
      }
    }

    state.mediaStream = stream;
    state.recChunks = [];
    const recorder = chosenMime
      ? new MediaRecorder(stream, { mimeType: chosenMime })
      : new MediaRecorder(stream);
    state.mediaRecorder = recorder;
    state.recStartedAt = Date.now();

    recorder.ondataavailable = (evt) => {
      if (evt.data && evt.data.size > 0) {
        state.recChunks.push(evt.data);
      }
    };

    recorder.onstop = () => {
      const elapsedSec = Math.max(1, Math.round((Date.now() - state.recStartedAt) / 1000));
      const finalMime = recorder.mimeType || chosenMime || 'audio/webm';
      const ext = finalMime.includes('mp4') ? 'm4a' : finalMime.includes('ogg') ? 'ogg' : 'webm';
      if (state.recChunks.length > 0) {
        const blob = new Blob(state.recChunks, { type: finalMime });
        if (blob.size > MAX_AUDIO_BYTES) {
          showGlobalError(t().audioTooLarge);
        } else {
          const recordedFile = new File([blob], `toorex-recording.${ext}`, {
            type: finalMime
          });
          setSelectedAudio(recordedFile, elapsedSec);
          $('rec-status-text').textContent = t().recDone;
        }
      }
      if (state.mediaStream) {
        state.mediaStream.getTracks().forEach((tr) => tr.stop());
        state.mediaStream = null;
      }
      state.mediaRecorder = null;
    };

    recorder.start(250);
    $('rec-toggle-btn').classList.add('is-recording');
    $('rec-status-text').textContent = t().recRecording;

    const maxSec = getMaxRecordingSeconds();
    if (state.recTimerId) window.clearInterval(state.recTimerId);
    state.recTimerId = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - state.recStartedAt) / 1000);
      $('rec-timer').textContent = formatMmSs(elapsed);
      if (elapsed >= maxSec) {
        stopRecording(false);
      }
    }, 250);
  }

  function stopRecording(discard) {
    if (state.recTimerId) {
      window.clearInterval(state.recTimerId);
      state.recTimerId = null;
    }
    $('rec-toggle-btn')?.classList.remove('is-recording');
    if (discard) {
      state.recChunks = [];
    }
    if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
      try {
        state.mediaRecorder.stop();
      } catch {
        // Ignore
      }
    } else if (state.mediaStream) {
      state.mediaStream.getTracks().forEach((tr) => tr.stop());
      state.mediaStream = null;
    }
    if (discard) {
      $('rec-timer').textContent = '00:00';
      $('rec-status-text').textContent = t().recIdle;
    }
  }

  function setSelectedImage(file) {
    if (state.imagePreviewUrl) {
      URL.revokeObjectURL(state.imagePreviewUrl);
      activeObjectUrls.delete(state.imagePreviewUrl);
      state.imagePreviewUrl = null;
    }
    state.imageFile = file;
    const card = $('image-preview-card');
    const drop = $('image-dropzone');
    const btn = $('image-generate-btn');

    if (!file) {
      setVisible(card, false);
      setVisible(drop, true);
      btn.disabled = true;
      return;
    }

    const url = URL.createObjectURL(file);
    state.imagePreviewUrl = url;
    activeObjectUrls.add(url);
    $('image-preview-thumb').src = url;
    $('image-file-name').textContent = file.name;
    $('image-file-meta').textContent = `${file.type} • ${formatBytes(file.size)}`;
    setVisible(drop, false);
    setVisible(card, true);
    btn.disabled = false;
  }

  function handleImageFilePicked(file) {
    showGlobalError('');
    if (!file) return;
    const mime = (file.type || '').toLowerCase() === 'image/jpg' ? 'image/jpeg' : (file.type || '').toLowerCase();
    if (!ALLOWED_IMAGE_MIMES.has(mime)) {
      showGlobalError(t().imageInvalidType);
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      showGlobalError(t().imageTooLarge);
      return;
    }
    setSelectedImage(file);
  }

  function setSelectedVideo(file, durationSeconds) {
    if (state.videoPreviewUrl) {
      URL.revokeObjectURL(state.videoPreviewUrl);
      activeObjectUrls.delete(state.videoPreviewUrl);
      state.videoPreviewUrl = null;
    }
    state.videoFile = file;
    state.videoDurationSeconds = Math.max(0, Math.round(durationSeconds || 0));
    const card = $('video-preview-card');
    const drop = $('video-dropzone');
    const btn = $('video-generate-btn');

    if (!file) {
      setVisible(card, false);
      setVisible(drop, true);
      $('video-preview-el').removeAttribute('src');
      btn.disabled = true;
      return;
    }

    const url = URL.createObjectURL(file);
    state.videoPreviewUrl = url;
    activeObjectUrls.add(url);
    $('video-preview-el').src = url;
    $('video-file-name').textContent = file.name;
    const durPart = state.videoDurationSeconds > 0 ? `${formatMmSs(state.videoDurationSeconds)} • ` : '';
    $('video-file-meta').textContent = `${durPart}${formatBytes(file.size)}`;
    setVisible(drop, false);
    setVisible(card, true);
    btn.disabled = false;
  }

  function isValidVideoFile(file) {
    const mime = (file.type || '').split(';')[0].trim().toLowerCase();
    if (ALLOWED_VIDEO_MIMES.has(mime)) return true;
    const ext = (file.name || '').split('.').pop()?.toLowerCase() || '';
    return ALLOWED_VIDEO_EXTS.has(ext);
  }

  async function handleVideoFilePicked(file) {
    showGlobalError('');
    if (!file) return;
    if (!isValidVideoFile(file)) {
      showGlobalError(t().videoInvalidType);
      return;
    }
    const limits = getVideoLimits();
    if (file.size > limits.maxFileBytes) {
      showGlobalError(t().videoTooLarge(limits.maxFileMb));
      return;
    }
    const dur = await probeMediaElementDuration(file, 'video');
    setSelectedVideo(file, dur);
  }

  /* ========================================================================
     Phase B — Direct-to-GCS Resumable Upload & Async Video Job Polling
     ======================================================================== */

  function uploadFileToGcsDirect(uploadUrl, file, contentType, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', uploadUrl, true);
      if (contentType) {
        xhr.setRequestHeader('Content-Type', contentType);
      }
      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable && evt.total > 0 && typeof onProgress === 'function') {
          onProgress(Math.min(1, evt.loaded / evt.total));
        }
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve();
        } else {
          const err = new Error(
            state.lang === 'en'
              ? `Direct cloud upload failed (HTTP ${xhr.status}). Please try again.`
              : `Tải video lên đám mây thất bại (HTTP ${xhr.status}). Vui lòng thử lại.`
          );
          err.status = xhr.status;
          reject(err);
        }
      };
      xhr.onerror = () => {
        const err = new Error(t().networkError);
        err.status = 0;
        reject(err);
      };
      xhr.send(file);
    });
  }

  async function uploadVideoDirectToGcs(file, durationSeconds, onProgress) {
    const init = await apiJson('/api/video/uploads/init', {
      method: 'POST',
      body: {
        fileName: file.name || 'video.mp4',
        mimeType: file.type || undefined,
        fileSizeBytes: file.size,
        ...(durationSeconds > 0 ? { durationSeconds } : {})
      }
    });
    await uploadFileToGcsDirect(
      init.uploadUrl,
      file,
      init.contentType || file.type || 'video/mp4',
      onProgress
    );
    return {
      objectPath: init.objectPath,
      contentType: init.contentType || file.type || 'video/mp4'
    };
  }

  function formatVideoJobStageLabel(stage) {
    const c = t();
    switch (stage) {
      case 'queued':
        return c.stageQueued;
      case 'validating':
      case 'probing':
        return c.stageProbing;
      case 'analyzing':
        return c.stageAnalyzing;
      case 'synthesizing_tts':
        return c.stageSynthesizing;
      case 'merging_video':
        return c.stageMerging;
      case 'uploading_output':
        return c.stageUploadingOutput;
      case 'completed':
        return c.doneStep;
      default:
        return c.processingStep;
    }
  }

  async function runAsyncVideoJob(jobId, onProgress) {
    let settled = false;
    let pollTimer = null;

    const extractJobFailure = (job) => {
      const msg =
        state.lang === 'en'
          ? job.errorMessageEn || job.errorMessageVi || t().networkError
          : job.errorMessageVi || job.errorMessageEn || t().networkError;
      const err = new Error(msg);
      err.code = job.errorCode || 'AI_PROCESSING_FAILED';
      err.job = job;
      return err;
    };

    const pollUntilTerminal = async () => {
      let consecutiveErrors = 0;
      const MAX_CONSECUTIVE_POLL_ERRORS = 5;
      for (let i = 0; i < 300; i += 1) {
        await new Promise((r) => window.setTimeout(r, 2000));
        try {
          const snap = await apiJson(`/api/video/jobs/${encodeURIComponent(jobId)}`);
          consecutiveErrors = 0;
          if (snap?.credits) {
            state.credits = snap.credits;
            renderQuotaAndHeader();
            renderSettings();
          }
          if (snap?.job) {
            if (typeof onProgress === 'function') {
              onProgress(
                snap.job.progressPercent || 50,
                formatVideoJobStageLabel(snap.job.stage),
                snap.job
              );
            }
            if (snap.job.status === 'completed') return snap;
            if (snap.job.status === 'failed') throw extractJobFailure(snap.job);
          }
        } catch (pollErr) {
          if (pollErr && pollErr.job && pollErr.job.status === 'failed') {
            throw pollErr;
          }
          if (pollErr && (pollErr.status === 401 || pollErr.status === 403 || pollErr.status === 404)) {
            throw pollErr;
          }
          consecutiveErrors += 1;
          if (consecutiveErrors >= MAX_CONSECUTIVE_POLL_ERRORS) {
            const err = new Error(t().pollConnectionLost);
            err.code = 'POLL_NETWORK_LOST';
            throw err;
          }
        }
      }
      const timeoutErr = new Error(t().pollConnectionLost);
      timeoutErr.code = 'POLL_TIMEOUT';
      throw timeoutErr;
    };

    const startLivePollOverlay = () => {
      pollTimer = window.setInterval(async () => {
        if (settled) return;
        try {
          const snap = await apiJson(`/api/video/jobs/${encodeURIComponent(jobId)}`);
          if (settled || !snap?.job) return;
          if (snap.credits) {
            state.credits = snap.credits;
            renderQuotaAndHeader();
          }
          if (typeof onProgress === 'function') {
            onProgress(
              snap.job.progressPercent || 20,
              formatVideoJobStageLabel(snap.job.stage),
              snap.job
            );
          }
        } catch {
          // Transient poll hiccup; handled cleanly if /process drops
        }
      }, 2000);
    };

    startLivePollOverlay();
    try {
      let proc = null;
      try {
        proc = await apiJson(
          `/api/video/jobs/${encodeURIComponent(jobId)}/process`,
          { method: 'POST' }
        );
      } catch (procErr) {
        // If /process HTTP connection dropped (network glitch / proxy timeout / 502 / 504),
        // seamlessly switch to authoritative polling instead of hanging or failing prematurely!
        const isTransient =
          !procErr ||
          procErr.status === 0 ||
          procErr.status === 502 ||
          procErr.status === 503 ||
          procErr.status === 504;
        if (!isTransient) {
          throw procErr;
        }
        settled = true;
        if (pollTimer) {
          window.clearInterval(pollTimer);
          pollTimer = null;
        }
        return await pollUntilTerminal();
      }

      settled = true;
      if (pollTimer) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
      if (proc?.credits) {
        state.credits = proc.credits;
        renderQuotaAndHeader();
        renderSettings();
      }
      if (!proc?.job) {
        return await pollUntilTerminal();
      }
      if (proc.job.status === 'failed') {
        throw extractJobFailure(proc.job);
      }
      if (proc.job.status === 'completed') {
        return proc;
      }
      return await pollUntilTerminal();
    } finally {
      settled = true;
      if (pollTimer) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    }
  }

  /* ========================================================================
     Generation Execution & Progress Tracking
     ======================================================================== */

  let progressTimerId = null;
  let currentPct = 0;

  function startProgress(labelText) {
    state.isProcessing = true;
    currentPct = 6;
    setProcessingButtonsDisabled(true);
    const box = $('processing-box');
    if (box) box.classList.remove('is-failed');
    setVisible($('processing-retry-row'), false);
    const sub = $('processing-sub');
    if (sub) {
      sub.textContent =
        sub.getAttribute(`data-${state.lang}`) || sub.textContent;
    }
    setVisible(box, true);
    updateProgressUi(6, labelText || t().processingStep);

    if (progressTimerId) window.clearInterval(progressTimerId);
    progressTimerId = window.setInterval(() => {
      if (currentPct < 35) return; // Upload controls 5->35% when uploading
      if (currentPct < 88) {
        currentPct = Math.min(88, currentPct + 2.5);
      } else if (currentPct < 94) {
        currentPct = Math.min(94, currentPct + 0.5);
      }
      updateProgressUi(currentPct, t().processingStep);
    }, 350);
  }

  function updateProgressUi(pct, labelText) {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    $('processing-pct').textContent = `${clamped}%`;
    $('processing-bar').style.width = `${clamped}%`;
    if (labelText) $('processing-label').textContent = labelText;
  }

  function finishProgress(success, failedOptions) {
    if (progressTimerId) {
      window.clearInterval(progressTimerId);
      progressTimerId = null;
    }
    state.isProcessing = false;
    setProcessingButtonsDisabled(false);

    const box = $('processing-box');
    if (success) {
      if (box) box.classList.remove('is-failed');
      setVisible($('processing-retry-row'), false);
      updateProgressUi(100, t().doneStep);
      window.setTimeout(() => {
        if (!state.isProcessing) {
          setVisible(box, false);
        }
      }, 650);
    } else if (failedOptions && failedOptions.showRetry) {
      if (box) box.classList.add('is-failed');
      setVisible(box, true);
      updateProgressUi(currentPct, t().processingFailed);
      const sub = $('processing-sub');
      if (sub) sub.textContent = failedOptions.message || t().networkError;
      const note = $('processing-retry-note');
      if (note) {
        note.textContent = failedOptions.reuseCloud
          ? t().retryReuseCloud
          : t().retryReupload;
      }
      setVisible($('processing-retry-row'), true);
    } else {
      if (box) box.classList.remove('is-failed');
      setVisible($('processing-retry-row'), false);
      setVisible(box, false);
    }
  }

  function setProcessingButtonsDisabled(disabled) {
    $('audio-generate-btn').disabled = disabled || !state.audioFile;
    $('text-generate-btn').disabled = disabled;
    $('image-generate-btn').disabled = disabled || !state.imageFile;
    $('video-generate-btn').disabled = disabled || !state.videoFile;
  }

  async function runGeneration(mode, retryOptions) {
    if (state.isProcessing) return;
    showGlobalError('');

    let uploadedObjectPathForRetry = retryOptions?.objectPath || '';
    let uploadedContentTypeForRetry = retryOptions?.contentType || '';

    try {
      let data;
      if (mode === 'audio') {
        if (!state.audioFile) return;
        startProgress(t().uploadingStep);
        const fd = new FormData();
        fd.append('audio', state.audioFile, state.audioFile.name || 'recording.webm');
        fd.append('outputLanguage', state.outputLanguage);
        fd.append('writingStyle', state.writingStyle);
        fd.append('durationSeconds', String(Math.max(1, state.audioDurationSeconds || 10)));
        data = await apiMultipartXhr('/api/voice/process', fd, (frac) => {
          currentPct = Math.max(currentPct, 5 + frac * 30);
          updateProgressUi(currentPct, frac < 1 ? t().uploadingStep : t().processingStep);
        });
      } else if (mode === 'text') {
        const text = ($('text-source-input').value || '').trim();
        if (text.length < 3) {
          showGlobalError(t().textTooShort);
          return;
        }
        startProgress(t().processingStep);
        currentPct = 36;
        updateProgressUi(36, t().processingStep);
        data = await apiJson('/api/content/process', {
          method: 'POST',
          body: {
            text,
            outputLanguage: state.outputLanguage,
            writingStyle: state.writingStyle
          }
        });
      } else if (mode === 'image') {
        if (!state.imageFile) return;
        startProgress(t().uploadingStep);
        const fd = new FormData();
        fd.append('image', state.imageFile, state.imageFile.name);
        fd.append('outputLanguage', state.outputLanguage);
        fd.append('writingStyle', state.writingStyle);
        data = await apiMultipartXhr('/api/content/process', fd, (frac) => {
          currentPct = Math.max(currentPct, 5 + frac * 30);
          updateProgressUi(currentPct, frac < 1 ? t().uploadingStep : t().processingStep);
        });
      } else if (mode === 'video') {
        const uploadedVideoFile = retryOptions?.file || state.videoFile;
        if (!uploadedVideoFile) return;
        const durationForJob =
          retryOptions?.durationSeconds ?? state.videoDurationSeconds;
        const limits = getVideoLimits();
        state.lastFailedVideoScript = null;

        if (limits.directUploadEnabled) {
          // Phase B: Direct-to-GCS resumable upload + Firestore async video job
          startProgress(
            uploadedObjectPathForRetry ? t().stageQueued : t().uploadingCloudStep(0)
          );
          if (progressTimerId) {
            window.clearInterval(progressTimerId);
            progressTimerId = null;
          }

          let objectPath = uploadedObjectPathForRetry;
          let contentType = uploadedContentTypeForRetry || uploadedVideoFile.type || 'video/mp4';

          if (!objectPath) {
            const uploaded = await uploadVideoDirectToGcs(
              uploadedVideoFile,
              durationForJob,
              (frac) => {
                const upPct = Math.round(frac * 100);
                currentPct = Math.max(currentPct, 5 + frac * 43);
                updateProgressUi(currentPct, t().uploadingCloudStep(upPct));
              }
            );
            objectPath = uploaded.objectPath;
            contentType = uploaded.contentType;
            uploadedObjectPathForRetry = objectPath;
            uploadedContentTypeForRetry = contentType;
          } else {
            currentPct = 48;
            updateProgressUi(48, t().stageQueued);
          }

          const createJobWithPath = (targetPath) =>
            apiJson('/api/video/jobs', {
              method: 'POST',
              body: {
                jobType: 'script',
                objectPath: targetPath,
                fileName: uploadedVideoFile.name,
                mimeType: contentType,
                outputLanguage: state.outputLanguage,
                writingStyle: state.writingStyle,
                ...(durationForJob > 0 ? { durationSeconds: durationForJob } : {})
              }
            });

          updateProgressUi(50, t().stageQueued);
          let created;
          try {
            created = await createJobWithPath(objectPath);
          } catch (createErr) {
            // If cached GCS object expired, re-upload seamlessly once
            if (createErr.status === 400 && retryOptions?.objectPath) {
              const reuploaded = await uploadVideoDirectToGcs(
                uploadedVideoFile,
                durationForJob,
                (frac) => {
                  const upPct = Math.round(frac * 100);
                  currentPct = Math.max(currentPct, 5 + frac * 43);
                  updateProgressUi(currentPct, t().uploadingCloudStep(upPct));
                }
              );
              objectPath = reuploaded.objectPath;
              contentType = reuploaded.contentType;
              uploadedObjectPathForRetry = objectPath;
              uploadedContentTypeForRetry = contentType;
              created = await createJobWithPath(objectPath);
            } else {
              throw createErr;
            }
          }

          if (created?.credits) state.credits = created.credits;
          if (created?.quota) state.quota = created.quota;
          renderQuotaAndHeader();

          const finished = await runAsyncVideoJob(
            created.jobId,
            (jobPct, stageLabel) => {
              const mappedPct = Math.min(98, 50 + Math.round((jobPct / 100) * 48));
              currentPct = Math.max(currentPct, mappedPct);
              updateProgressUi(currentPct, stageLabel);
            }
          );

          const resultScript = finished?.job?.resultScript;
          data = {
            script: resultScript,
            credits: finished?.credits || created?.credits,
            quota: created?.quota,
            videoDurationSeconds:
              finished?.job?.durationSeconds ?? resultScript?.durationSeconds,
            wordCount: finished?.job?.wordCount ?? resultScript?.wordCount
          };

          if (resultScript?.id) {
            sourceVideoByScriptId.set(resultScript.id, uploadedVideoFile);
            objectPathByScriptId.set(resultScript.id, objectPath);
          }
        } else {
          // Backward-compatible legacy multipart fallback when direct GCS is disabled
          startProgress(t().uploadingStep);
          const fd = new FormData();
          fd.append('video', uploadedVideoFile, uploadedVideoFile.name);
          fd.append('outputLanguage', state.outputLanguage);
          fd.append('writingStyle', state.writingStyle);
          if (state.videoDurationSeconds > 0) {
            fd.append('durationSeconds', String(state.videoDurationSeconds));
          }
          data = await apiMultipartXhr('/api/video/process', fd, (frac) => {
            currentPct = Math.max(currentPct, 5 + frac * 30);
            updateProgressUi(currentPct, frac < 1 ? t().uploadingStep : t().processingStep);
          });
          if (data?.script?.id) {
            sourceVideoByScriptId.set(data.script.id, uploadedVideoFile);
          }
        }
      }

      if (data?.credits) {
        state.credits = data.credits;
      }
      if (data?.quota || data?.credits) {
        if (data?.quota) state.quota = data.quota;
        renderQuotaAndHeader();
        renderSettings();
      }
      if (data?.script) {
        const script = {
          ...data.script,
          videoDurationSeconds:
            data.videoDurationSeconds ?? data.script.videoDurationSeconds,
          wordCount: data.wordCount ?? data.script.wordCount
        };
        state.currentResult = script;
        renderResult(script);
        // Prepend to history list
        state.historyItems = [
          script,
          ...state.historyItems.filter((it) => it.id !== script.id)
        ];
        renderHistory();
      }
      finishProgress(true);
    } catch (err) {
      if (mode === 'video' && state.authStep === 'authenticated') {
        const fileForRetry = retryOptions?.file || state.videoFile;
        state.lastFailedVideoScript = fileForRetry
          ? {
              file: fileForRetry,
              objectPath: uploadedObjectPathForRetry,
              contentType: uploadedContentTypeForRetry,
              durationSeconds:
                retryOptions?.durationSeconds ?? state.videoDurationSeconds
            }
          : null;
        finishProgress(false, {
          showRetry: Boolean(fileForRetry),
          reuseCloud: Boolean(uploadedObjectPathForRetry),
          message: err.message || t().networkError
        });
      } else {
        finishProgress(false);
      }
      if (state.authStep === 'authenticated') {
        if (err.status === 402 || err.code === 'INSUFFICIENT_CREDITS') {
          void loadCreditLedger();
        }
        showGlobalError(err.message || t().networkError);
      }
    }
  }

  /* ========================================================================
     Result Rendering, Voice Selector, TTS Audio & Dubbed MP4 Export
     ======================================================================== */

  function makeBadge(text, toneClass) {
    const span = document.createElement('span');
    span.className = `mini-badge${toneClass ? ` ${toneClass}` : ''}`;
    span.textContent = text;
    return span;
  }

  function renderScriptMetaBadges(container, script) {
    container.replaceChildren();
    const inType = script.inputType || 'audio';
    const inLabel = (INPUT_LABELS[inType] || INPUT_LABELS.audio)[state.lang];
    const styleLabel = (STYLE_LABELS[script.writingStyle || 'natural'] || STYLE_LABELS.natural)[state.lang];

    container.appendChild(makeBadge(inLabel.toUpperCase(), inType === 'video' ? 'is-amber' : 'is-blue'));
    container.appendChild(makeBadge((script.outputLanguage || 'vi').toUpperCase(), ''));
    container.appendChild(makeBadge(styleLabel, ''));

    if (inType === 'video') {
      const dur = script.videoDurationSeconds || script.durationSeconds || 0;
      if (dur > 0) {
        container.appendChild(makeBadge(`⏱ ${formatMmSs(dur)}`, 'is-amber'));
      }
      if (typeof script.wordCount === 'number' && script.wordCount > 0) {
        container.appendChild(makeBadge(t().wordsUnit(script.wordCount), 'is-green'));
      }
    }
  }

  function renderScriptSections(container, scriptText) {
    container.replaceChildren();
    const sections = parseVideoScriptSections(scriptText);
    for (const sec of sections) {
      const card = document.createElement('div');
      card.className = `script-section-card${sec.isClosing ? ' is-closing' : ''}`;
      const tag = document.createElement('div');
      tag.className = 'script-section-tag';
      tag.textContent = sec.label;
      const body = document.createElement('div');
      body.className = 'script-section-body';
      body.textContent = sec.body;
      card.append(tag, body);
      container.appendChild(card);
    }
  }

  function renderSocialParagraphs(container, socialText) {
    container.replaceChildren();
    const paragraphs = splitSocialPostParagraphs(socialText);
    for (const para of paragraphs) {
      const p = document.createElement('p');
      p.className = 'social-paragraph';
      p.textContent = para;
      container.appendChild(p);
    }
  }

  function renderVoicePicker(container, script) {
    if (!container) return;
    container.replaceChildren();
    const isPro = hasProVoiceAccess();
    const scriptLang = script?.outputLanguage || state.outputLanguage || 'vi';
    if (!isPro) {
      state.voiceTier = 'standard';
    }

    const head = document.createElement('div');
    head.className = 'voice-picker-head';
    const title = document.createElement('span');
    title.className = 'voice-picker-title';
    title.textContent = t().voiceTitle;
    head.appendChild(title);
    head.appendChild(
      makeBadge(
        isPro && state.voiceTier === 'pro' ? t().voiceTierPro : t().voiceTierStd,
        isPro && state.voiceTier === 'pro' ? 'is-amber' : ''
      )
    );
    container.appendChild(head);

    const row = document.createElement('div');
    row.className = 'voice-picker-rows';

    // Tier chips (Pro users can toggle Pro Studio vs Standard)
    if (isPro) {
      const proBtn = document.createElement('button');
      proBtn.type = 'button';
      proBtn.className = `voice-chip${state.voiceTier === 'pro' ? ' is-amber-active' : ''}`;
      proBtn.textContent = t().voiceTierPro;
      proBtn.addEventListener('click', () => {
        state.voiceTier = 'pro';
        renderVoicePicker($('result-voice-picker'), state.currentResult);
        renderVoicePicker($('detail-voice-picker'), state.activeDetailScript);
      });

      const stdBtn = document.createElement('button');
      stdBtn.type = 'button';
      stdBtn.className = `voice-chip${state.voiceTier === 'standard' ? ' is-active' : ''}`;
      stdBtn.textContent = t().voiceTierStd;
      stdBtn.addEventListener('click', () => {
        state.voiceTier = 'standard';
        renderVoicePicker($('result-voice-picker'), state.currentResult);
        renderVoicePicker($('detail-voice-picker'), state.activeDetailScript);
      });
      row.append(proBtn, stdBtn);
    }

    // Gender chips
    const femaleBtn = document.createElement('button');
    femaleBtn.type = 'button';
    femaleBtn.className = `voice-chip${state.voiceGender === 'female' ? ' is-active' : ''}`;
    femaleBtn.textContent = t().voiceFemale;
    femaleBtn.addEventListener('click', () => {
      state.voiceGender = 'female';
      renderVoicePicker($('result-voice-picker'), state.currentResult);
      renderVoicePicker($('detail-voice-picker'), state.activeDetailScript);
    });

    const maleBtn = document.createElement('button');
    maleBtn.type = 'button';
    maleBtn.className = `voice-chip${state.voiceGender === 'male' ? ' is-active' : ''}`;
    maleBtn.textContent = t().voiceMale;
    maleBtn.addEventListener('click', () => {
      state.voiceGender = 'male';
      renderVoicePicker($('result-voice-picker'), state.currentResult);
      renderVoicePicker($('detail-voice-picker'), state.activeDetailScript);
    });
    row.append(femaleBtn, maleBtn);

    // Vietnamese Regional chips (Pro Studio + Vietnamese output)
    if (isPro && state.voiceTier === 'pro' && scriptLang === 'vi') {
      const northBtn = document.createElement('button');
      northBtn.type = 'button';
      northBtn.className = `voice-chip${state.voiceRegion === 'north' ? ' is-amber-active' : ''}`;
      northBtn.textContent = t().voiceNorth;
      northBtn.addEventListener('click', () => {
        state.voiceRegion = 'north';
        renderVoicePicker($('result-voice-picker'), state.currentResult);
        renderVoicePicker($('detail-voice-picker'), state.activeDetailScript);
      });

      const southBtn = document.createElement('button');
      southBtn.type = 'button';
      southBtn.className = `voice-chip${state.voiceRegion === 'south' ? ' is-amber-active' : ''}`;
      southBtn.textContent = t().voiceSouth;
      southBtn.addEventListener('click', () => {
        state.voiceRegion = 'south';
        renderVoicePicker($('result-voice-picker'), state.currentResult);
        renderVoicePicker($('detail-voice-picker'), state.activeDetailScript);
      });
      row.append(northBtn, southBtn);
    }

    container.appendChild(row);

    if (!isPro) {
      const note = document.createElement('div');
      note.className = 'voice-pro-note';
      note.textContent = t().voiceFreeNote;
      container.appendChild(note);
    }
  }

  function renderResult(script) {
    setVisible($('result-empty-state'), false);
    setVisible($('result-content-wrap'), true);
    renderScriptMetaBadges($('result-meta-badges'), script);
    renderVoicePicker($('result-voice-picker'), script);
    renderScriptSections($('result-script-sections'), script.videoScript60s);
    renderSocialParagraphs($('result-social-paragraphs'), script.socialPost);

    // Hide stale players & status banners
    setVisible($('result-audio-player-wrap'), false);
    setVisible($('result-social-audio-wrap'), false);
    setBannerMessage($('result-video-render-status'), '');
    setVisible($('result-video-retry-row'), false);

    const isVideo = script.inputType === 'video';
    setVisible($('res-create-video-btn'), isVideo);
    $('res-download-audio-btn').classList.toggle('is-span-full', !isVideo);
  }

  function buildTtsPayload(rawText, outputLang) {
    const cleanText = prepareTextForTts(rawText);
    const isPro = hasProVoiceAccess() && state.voiceTier === 'pro';
    const payload = {
      text: cleanText,
      language: outputLang === 'en' ? 'en' : 'vi',
      voiceGender: state.voiceGender === 'male' ? 'male' : 'female',
      voiceTier: isPro ? 'pro' : 'standard'
    };
    if (isPro && payload.language === 'vi') {
      payload.voiceRegion = state.voiceRegion === 'south' ? 'south' : 'north';
    }
    return payload;
  }

  async function fetchOrReuseTtsMp3(rawText, outputLang) {
    const payload = buildTtsPayload(rawText, outputLang);
    const cacheKey = JSON.stringify(payload);
    if (ttsBlobCache.has(cacheKey)) {
      return { ...ttsBlobCache.get(cacheKey), cache: 'HIT' };
    }
    const res = await apiBinary('/api/tts', {
      method: 'POST',
      jsonBody: payload
    });
    ttsBlobCache.set(cacheKey, res);
    return res;
  }

  function triggerBrowserDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function handleListenAudio(script, part, opts) {
    const { buttonEl, playerWrapEl, audioEl, captionEl, errorHandler } = opts;
    const rawText = part === 'social' ? script.socialPost : script.videoScript60s;
    const origLabel = buttonEl.textContent;
    buttonEl.disabled = true;
    buttonEl.textContent = t().generatingAudio;
    errorHandler('');

    try {
      const res = await fetchOrReuseTtsMp3(rawText, script.outputLanguage);
      const url = URL.createObjectURL(res.blob);
      activeObjectUrls.add(url);
      audioEl.src = url;
      captionEl.textContent = t().audioReady(res.voice, res.cache);
      setVisible(playerWrapEl, true);
      void audioEl.play().catch(() => {
        // User can click play if browser blocks autoplay
      });
    } catch (err) {
      errorHandler(err.message || t().networkError);
    } finally {
      buttonEl.disabled = false;
      buttonEl.textContent = origLabel;
    }
  }

  async function handleDownloadAudio(script, part, opts) {
    const { buttonEl, errorHandler } = opts;
    const rawText = part === 'social' ? script.socialPost : script.videoScript60s;
    const origLabel = buttonEl.textContent;
    buttonEl.disabled = true;
    buttonEl.textContent = t().downloadingAudio;
    errorHandler('');

    try {
      const res = await fetchOrReuseTtsMp3(rawText, script.outputLanguage);
      const langTag = script.outputLanguage === 'en' ? 'en' : 'vi';
      const partTag = part === 'social' ? 'social' : 'script';
      triggerBrowserDownload(res.blob, `toorex-${partTag}-${langTag}.mp3`);
      showGlobalToast(t().audioDownloaded);
    } catch (err) {
      errorHandler(err.message || t().networkError);
    } finally {
      buttonEl.disabled = false;
      buttonEl.textContent = origLabel;
    }
  }

  async function renderDubbedVideo(script, sourceFile, context, preuploadedObjectPath) {
    const statusBanner =
      context === 'detail' ? $('detail-status-banner') : $('result-video-render-status');
    const retryRow =
      context === 'detail' ? $('detail-video-retry-row') : $('result-video-retry-row');
    const retryNote =
      context === 'detail' ? $('detail-video-retry-note') : $('result-video-retry-note');
    const errorHandler =
      context === 'detail'
        ? (m) => setBannerMessage($('detail-error-banner'), m)
        : showGlobalError;
    const btn =
      context === 'detail' ? $('detail-create-video-btn') : $('res-create-video-btn');

    errorHandler('');
    setVisible(retryRow, false);
    setBannerMessage(statusBanner, t().renderingVideo);

    let btnPct = 5;
    let legacyProgressTimer = null;
    let completedSuccessfully = false;
    const advanceBtnProgress = (stageKey, nextPct) => {
      btnPct = Math.max(btnPct, Math.min(100, Math.round(nextPct)));
      setCreateVideoBtnProgress(btn, stageKey, btnPct);
    };
    advanceBtnProgress('creating', 5);

    let activeObjectPath = preuploadedObjectPath || objectPathByScriptId.get(script.id) || '';

    try {
      const ttsPayload = buildTtsPayload(script.videoScript60s, script.outputLanguage);
      const limits = getVideoLimits();

      if (limits.directUploadEnabled) {
        let objectPath = activeObjectPath;
        let contentType = sourceFile?.type || 'video/mp4';

        if (!objectPath) {
          if (!sourceFile) {
            throw new Error(t().pickSourceVideoPrompt);
          }
          setBannerMessage(statusBanner, t().uploadingCloudStep(0));
          advanceBtnProgress('uploading', 5);
          const uploaded = await uploadVideoDirectToGcs(
            sourceFile,
            script.videoDurationSeconds || script.durationSeconds || 0,
            (frac) => {
              const upPct = Math.round(frac * 100);
              setBannerMessage(statusBanner, t().uploadingCloudStep(upPct));
              advanceBtnProgress('uploading', 5 + frac * 20);
            }
          );
          objectPath = uploaded.objectPath;
          contentType = uploaded.contentType;
          activeObjectPath = objectPath;
          objectPathByScriptId.set(script.id, objectPath);
        }

        const createVoiceoverJob = async (targetObjectPath) =>
          apiJson('/api/video/jobs', {
            method: 'POST',
            body: {
              jobType: 'voiceover',
              objectPath: targetObjectPath,
              fileName: sourceFile?.name || 'source.mp4',
              mimeType: contentType,
              scriptId: script.id,
              text: ttsPayload.text,
              outputLanguage: script.outputLanguage === 'en' ? 'en' : 'vi',
              voiceGender: ttsPayload.voiceGender,
              voiceTier: ttsPayload.voiceTier,
              ...(ttsPayload.voiceRegion ? { voiceRegion: ttsPayload.voiceRegion } : {})
            }
          });

        let created;
        try {
          setBannerMessage(statusBanner, t().stageQueued);
          advanceBtnProgress('creating', Math.max(btnPct, 15));
          created = await createVoiceoverJob(objectPath);
        } catch (createErr) {
          // If cached GCS object expired (24h lifecycle) and we still have sourceFile, re-upload once
          if (createErr.status === 400 && sourceFile && preuploadedObjectPath) {
            objectPathByScriptId.delete(script.id);
            const reuploaded = await uploadVideoDirectToGcs(
              sourceFile,
              script.videoDurationSeconds || script.durationSeconds || 0,
              (frac) => {
                const upPct = Math.round(frac * 100);
                setBannerMessage(statusBanner, t().uploadingCloudStep(upPct));
                advanceBtnProgress('uploading', 5 + frac * 20);
              }
            );
            objectPath = reuploaded.objectPath;
            contentType = reuploaded.contentType;
            activeObjectPath = objectPath;
            objectPathByScriptId.set(script.id, objectPath);
            created = await createVoiceoverJob(objectPath);
          } else {
            throw createErr;
          }
        }

        if (created?.credits) {
          state.credits = created.credits;
          renderQuotaAndHeader();
          renderSettings();
        }

        await runAsyncVideoJob(created.jobId, (pct, stageLabel, job) => {
          const safeJobPct = Math.max(15, Math.min(90, Math.round(Number(pct) || 15)));
          setBannerMessage(statusBanner, `${stageLabel} (${safeJobPct}%)`);
          advanceBtnProgress(mapJobStageToBtnKey(job?.stage), safeJobPct);
        });

        setBannerMessage(statusBanner, t().downloadingVideoStep);
        advanceBtnProgress('saving', 92);
        const res = await apiBinary(
          `/api/video/jobs/${encodeURIComponent(created.jobId)}/download`,
          { method: 'GET' }
        );

        advanceBtnProgress('done', 100);
        triggerBrowserDownload(res.blob, `toorex-voiceover-${script.id}.mp4`);
        setBannerMessage(statusBanner, '');
        setVisible(retryRow, false);
        state.lastFailedVideoDub = null;
        completedSuccessfully = true;
        showGlobalToast(t().videoDownloaded);
        return;
      }

      // Legacy multipart fallback when direct GCS upload is disabled
      advanceBtnProgress('creating', 15);
      legacyProgressTimer = window.setInterval(() => {
        if (btnPct < 55) {
          advanceBtnProgress('creating', btnPct + 5);
        } else if (btnPct < 88) {
          advanceBtnProgress('merging', btnPct + 3);
        }
      }, 900);

      const fd = new FormData();
      fd.append('video', sourceFile, sourceFile.name || 'source.mp4');
      fd.append('scriptId', script.id);
      fd.append('text', ttsPayload.text);
      fd.append('language', ttsPayload.language);
      fd.append('voiceGender', ttsPayload.voiceGender);
      fd.append('voiceTier', ttsPayload.voiceTier);
      if (ttsPayload.voiceRegion) {
        fd.append('voiceRegion', ttsPayload.voiceRegion);
      }

      const res = await apiBinary('/api/video/render-with-voiceover', {
        method: 'POST',
        formData: fd
      });

      if (legacyProgressTimer) {
        window.clearInterval(legacyProgressTimer);
        legacyProgressTimer = null;
      }
      advanceBtnProgress('done', 100);
      triggerBrowserDownload(res.blob, `toorex-voiceover-${script.id}.mp4`);
      setBannerMessage(statusBanner, '');
      setVisible(retryRow, false);
      state.lastFailedVideoDub = null;
      completedSuccessfully = true;
      showGlobalToast(t().videoDownloaded);
    } catch (err) {
      setBannerMessage(statusBanner, '');
      const errMsg = err.message || t().networkError;
      errorHandler(errMsg);
      state.lastFailedVideoDub = {
        script,
        sourceFile: sourceFile || sourceVideoByScriptId.get(script.id) || null,
        context,
        objectPath: activeObjectPath || objectPathByScriptId.get(script.id) || ''
      };
      if (retryNote) {
        retryNote.textContent = state.lastFailedVideoDub.objectPath
          ? `${errMsg} — ${t().retryReuseCloud}`
          : errMsg;
      }
      setVisible(retryRow, true);
    } finally {
      if (legacyProgressTimer) {
        window.clearInterval(legacyProgressTimer);
        legacyProgressTimer = null;
      }
      if (completedSuccessfully) {
        // Hold "Hoàn tất 100%" / "Done 100%" briefly before restoring the default button label
        window.setTimeout(() => {
          resetCreateVideoBtn(btn);
        }, 900);
      } else {
        resetCreateVideoBtn(btn);
      }
    }
  }

  function startCreateVideoFlow(script, context) {
    if (!script) return;
    const cachedFile = sourceVideoByScriptId.get(script.id);
    const cachedObjectPath = objectPathByScriptId.get(script.id);
    if (cachedFile || (cachedObjectPath && getVideoLimits().directUploadEnabled)) {
      void renderDubbedVideo(script, cachedFile || null, context, cachedObjectPath || '');
      return;
    }

    // Prompt user to select original source video file
    state.pendingVideoRenderTarget = { script, context };
    if (context === 'detail') {
      setBannerMessage($('detail-status-banner'), t().pickSourceVideoPrompt);
    } else {
      setBannerMessage($('result-video-render-status'), t().pickSourceVideoPrompt);
    }
    const picker = $('reselect-video-input');
    picker.value = '';
    picker.click();
  }

  async function copyToClipboard(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showGlobalToast(successMsg);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showGlobalToast(successMsg);
    }
  }

  /* ========================================================================
     History Master–Detail
     ======================================================================== */

  async function loadHistory() {
    try {
      const data = await apiJson('/api/history');
      state.historyItems = Array.isArray(data.items) ? data.items : [];
      renderHistory();
    } catch (err) {
      if (state.authStep === 'authenticated') {
        showGlobalError(err.message || t().networkError);
      }
    }
  }

  function countActiveHistoryFilters() {
    let n = 0;
    if (state.historyFilters.inputType) n += 1;
    if (state.historyFilters.outputLanguage) n += 1;
    if (state.historyFilters.writingStyle) n += 1;
    return n;
  }

  function updateFilterToggleLabel() {
    const n = countActiveHistoryFilters();
    const labelEl = $('history-filter-toggle-label');
    if (!labelEl) return;
    labelEl.textContent = n > 0 ? t().filterCount(n) : t().filterLabel;
  }

  function renderHistory() {
    const container = $('history-list-container');
    if (!container) return;
    container.replaceChildren();

    const filtered = filterAndSearchHistory(state.historyItems);
    const isFiltering =
      Boolean(state.historySearch.trim()) || countActiveHistoryFilters() > 0;
    const matchBar = $('history-match-bar');
    if (isFiltering && state.historyItems.length > 0) {
      matchBar.textContent = t().matchCount(filtered.length, state.historyItems.length);
      setVisible(matchBar, true);
    } else {
      setVisible(matchBar, false);
    }

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'history-empty-card';
      empty.textContent =
        state.historyItems.length === 0 ? t().historyEmpty : t().historyNoMatch;
      container.appendChild(empty);
      return;
    }

    const groups = groupHistoryByLocalDate(filtered);
    for (const group of groups) {
      const groupWrap = document.createElement('div');
      groupWrap.className = 'history-date-group';

      const header = document.createElement('div');
      header.className = 'history-date-header';
      const dateTitle = document.createElement('span');
      dateTitle.className = 'history-date-title';
      dateTitle.textContent = group.label;
      header.append(dateTitle, makeBadge(t().itemCount(group.items.length), ''));
      groupWrap.appendChild(header);

      for (const item of group.items) {
        const row = document.createElement('div');
        row.className = 'history-row-card';
        row.tabIndex = 0;
        row.setAttribute('role', 'button');

        const main = document.createElement('div');
        main.className = 'history-row-main';

        const badges = document.createElement('div');
        badges.className = 'badge-row';
        const inType = item.inputType || 'audio';
        badges.appendChild(
          makeBadge(
            (INPUT_LABELS[inType] || INPUT_LABELS.audio)[state.lang],
            inType === 'video' ? 'is-amber' : 'is-blue'
          )
        );
        badges.appendChild(makeBadge((item.outputLanguage || 'vi').toUpperCase(), ''));
        badges.appendChild(
          makeBadge(
            (STYLE_LABELS[item.writingStyle || 'natural'] || STYLE_LABELS.natural)[state.lang],
            ''
          )
        );
        const timeStr = formatLocalTime(item.createdAt);
        if (timeStr) {
          badges.appendChild(makeBadge(timeStr, ''));
        }

        const hook = document.createElement('div');
        hook.className = 'history-row-hook';
        const sections = parseVideoScriptSections(item.videoScript60s);
        hook.textContent = sections[0]?.body || item.videoScript60s || '—';

        main.append(badges, hook);

        const right = document.createElement('div');
        right.className = 'history-row-right';
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn-danger-soft btn-xs';
        delBtn.textContent = state.lang === 'en' ? 'Delete' : 'Xóa';
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          void handleDeleteHistoryItem(item.id);
        });
        right.appendChild(delBtn);

        row.append(main, right);
        row.addEventListener('click', () => openHistoryDetailModal(item));
        row.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openHistoryDetailModal(item);
          }
        });
        groupWrap.appendChild(row);
      }

      container.appendChild(groupWrap);
    }
  }

  async function handleDeleteHistoryItem(id) {
    if (!window.confirm(t().confirmDeleteItem)) return;
    try {
      await apiJson(`/api/history/${encodeURIComponent(id)}`, { method: 'DELETE' });
      state.historyItems = state.historyItems.filter((it) => it.id !== id);
      if (state.activeDetailScript?.id === id) {
        closeHistoryDetailModal();
      }
      renderHistory();
      showGlobalToast(t().itemDeleted);
    } catch (err) {
      showGlobalError(err.message || t().networkError);
    }
  }

  function renderDetailModalContent(script) {
    renderScriptMetaBadges($('detail-meta-badges'), script);
    renderVoicePicker($('detail-voice-picker'), script);
    renderScriptSections($('detail-script-sections'), script.videoScript60s);
    renderSocialParagraphs($('detail-social-paragraphs'), script.socialPost);

    const isVideo = script.inputType === 'video';
    setVisible($('detail-create-video-btn'), isVideo);
    $('detail-download-audio-btn').classList.toggle('is-span-full', !isVideo);
  }

  function openHistoryDetailModal(script) {
    state.activeDetailScript = script;
    setBannerMessage($('detail-status-banner'), '');
    setBannerMessage($('detail-error-banner'), '');
    setVisible($('detail-video-retry-row'), false);
    setVisible($('detail-audio-wrap'), false);
    $('detail-audio-el').pause();
    renderDetailModalContent(script);
    setVisible($('history-detail-modal'), true);
  }

  function closeHistoryDetailModal() {
    state.activeDetailScript = null;
    const audioEl = $('detail-audio-el');
    if (audioEl) audioEl.pause();
    setVisible($('history-detail-modal'), false);
  }

  /* ========================================================================
     Settings, 2FA Modal & Permanent Account Deletion
     ======================================================================== */

  function formatLedgerReason(reason) {
    const isEn = state.lang === 'en';
    const map = {
      // Standardized Credit Wallet v2 reason codes
      text_script: isEn ? 'Text → Script' : 'Văn bản → Kịch bản',
      image_script: isEn ? 'Image → Script (OCR)' : 'Hình ảnh → Kịch bản',
      audio_script: isEn ? 'Audio → Script' : 'Ghi âm → Kịch bản',
      video_script: isEn ? 'Video → Script' : 'Video → Kịch bản',
      tts_studio: isEn ? 'New Studio AI Voice' : 'Giọng đọc AI Studio (mới)',
      dubbed_video: isEn ? 'Dubbed AI Voiceover MP4' : 'Tạo Video lồng tiếng AI',
      admin_adjust: isEn ? 'Admin credit adjustment' : 'Quản trị viên điều chỉnh Credit',
      monthly_reset: isEn ? 'Monthly credit allowance' : 'Cấp Credit định kỳ hàng tháng',
      refund_ai_error: isEn ? 'Auto-refund (AI/Render error)' : 'Hoàn Credit tự động (lỗi AI)',
      // Legacy v1 aliases for older Firestore records
      monthly_grant: isEn ? 'Monthly credit grant' : 'Cấp Credit định kỳ hàng tháng',
      'charge:text': isEn ? 'Text → Script' : 'Văn bản → Kịch bản',
      'charge:image': isEn ? 'Image → Script (OCR)' : 'Hình ảnh → Kịch bản',
      'charge:audio': isEn ? 'Audio → Script' : 'Ghi âm → Kịch bản',
      'charge:video_script': isEn ? 'Video → Script' : 'Video → Kịch bản',
      'charge:video_voiceover': isEn ? 'Dubbed AI Voiceover MP4' : 'Tạo Video lồng tiếng AI',
      'charge:tts_pro': isEn ? 'New Studio AI Voice' : 'Giọng đọc AI Studio (mới)',
      'refund:text': isEn ? 'Auto-refund (Text AI error)' : 'Hoàn Credit tự động (lỗi Văn bản)',
      'refund:image': isEn ? 'Auto-refund (Image AI error)' : 'Hoàn Credit tự động (lỗi Hình ảnh)',
      'refund:audio': isEn ? 'Auto-refund (Audio AI error)' : 'Hoàn Credit tự động (lỗi Ghi âm)',
      'refund:video_script': isEn ? 'Auto-refund (Video AI error)' : 'Hoàn Credit tự động (lỗi Video)',
      'refund:video_voiceover': isEn ? 'Auto-refund (Voiceover error)' : 'Hoàn Credit tự động (lỗi Tạo Video)',
      'refund:tts_pro': isEn ? 'Auto-refund (TTS error)' : 'Hoàn Credit tự động (lỗi TTS)',
      admin_add: isEn ? 'Admin credit top-up' : 'Quản trị viên cộng Credit',
      admin_subtract: isEn ? 'Admin credit deduction' : 'Quản trị viên trừ Credit',
      admin_set: isEn ? 'Admin set balance' : 'Quản trị viên đặt số dư Credit',
      admin_reset: isEn ? 'Admin reset balance' : 'Quản trị viên đặt lại số dư Credit'
    };
    if (map[reason]) return map[reason];
    if (String(reason || '').startsWith('plan_upgrade:')) {
      return isEn ? 'Pro plan upgrade grant' : 'Cấp Credit nâng cấp gói Pro';
    }
    return reason || '—';
  }

  function renderCreditLedger() {
    const list = $('credit-ledger-list');
    if (!list) return;
    list.replaceChildren();

    if (!state.creditLedger.length) {
      const empty = document.createElement('div');
      empty.className = 'ledger-empty';
      empty.textContent = isUnlimitedCredits()
        ? state.lang === 'en'
          ? 'UNLIMITED account — exempt from credit deductions (usage telemetry logs appear here).'
          : 'Tài khoản UNLIMITED — miễn trừ trừ credit (lịch sử telemetry sử dụng sẽ hiển thị tại đây).'
        : state.lang === 'en'
          ? 'No credit transactions recorded yet.'
          : 'Chưa có giao dịch credit nào.';
      list.appendChild(empty);
      return;
    }

    for (const entry of state.creditLedger) {
      const row = document.createElement('div');
      row.className = 'ledger-row';

      const main = document.createElement('div');
      main.className = 'ledger-row-main';
      const reasonEl = document.createElement('div');
      reasonEl.className = 'ledger-reason';
      reasonEl.textContent = formatLedgerReason(entry.reason);

      const metaEl = document.createElement('div');
      metaEl.className = 'ledger-meta';
      const dateTxt = `${formatLocalDdMmYyyy(entry.createdAt)} ${formatLocalTime(entry.createdAt)}`;
      const isUnlimitedBal = Number(entry.balanceAfter) >= 999999;
      const balStr = isUnlimitedBal ? '∞' : String(entry.balanceAfter ?? 0);
      const balLabel =
        state.lang === 'en' ? `Balance: ${balStr}` : `Số dư sau GD: ${balStr}`;
      const costTxt =
        typeof entry.estimatedCostUsd === 'number' && entry.estimatedCostUsd > 0 && Number(entry.delta || 0) === 0
          ? ` • ~$${entry.estimatedCostUsd.toFixed(4)}`
          : '';
      const noteTxt = entry.metadata?.note ? ` • ${entry.metadata.note}` : '';
      metaEl.textContent = `${dateTxt} • ${balLabel}${costTxt}${noteTxt}`;
      main.append(reasonEl, metaEl);

      const deltaVal = Number(entry.delta || 0);
      const deltaEl = document.createElement('span');
      if (deltaVal === 0) {
        deltaEl.className = 'ledger-delta';
        deltaEl.textContent = '0 cr';
      } else {
        deltaEl.className = `ledger-delta ${deltaVal > 0 ? 'is-plus' : 'is-minus'}`;
        deltaEl.textContent = deltaVal > 0 ? `+${deltaVal}` : String(deltaVal);
      }

      row.append(main, deltaEl);
      list.appendChild(row);
    }
  }

  async function loadCreditLedger() {
    if (!state.token) return;
    try {
      const data = await apiJson('/api/credits/ledger?limit=50');
      if (data?.credits) {
        state.credits = data.credits;
        renderQuotaAndHeader();
      }
      state.creditLedger = Array.isArray(data?.items) ? data.items : [];
      renderSettings();
    } catch {
      // Non-fatal background sync
    }
  }

  function renderSettings() {
    if (!state.user) return;
    const email = state.user.email || '';
    const name = state.user.displayName || email.split('@')[0] || 'Toorex';
    const plan = String(state.quota?.plan || state.user.plan || 'free').toLowerCase();
    const unlimited = isUnlimitedCredits();

    $('settings-avatar').textContent = (name[0] || 'T').toUpperCase();
    $('settings-display-name').textContent = name;
    $('settings-email').textContent = email;

    const planBadge = $('settings-plan-badge');
    planBadge.textContent = plan.toUpperCase();
    planBadge.className = `plan-pill${plan === 'pro' ? ' is-pro' : plan === 'unlimited' ? ' is-unlimited' : ''}`;

    const used = Number(state.quota?.used ?? state.quota?.usedCount ?? 0);
    const limit = Number(state.quota?.limit ?? state.quota?.monthlyLimit ?? 2);
    if (unlimited) {
      $('settings-quota-detail').textContent = t().quotaUnlimited(used);
      $('settings-quota-pill').textContent = `${used} / ∞`;
    } else if (plan === 'pro') {
      $('settings-quota-detail').textContent = t().quotaPro(used, limit);
      $('settings-quota-pill').textContent = `${used} / ${limit}`;
    } else {
      $('settings-quota-detail').textContent = t().quotaUsedFree(used, limit);
      $('settings-quota-pill').textContent = `${used} / ${limit}`;
    }

    const bal = Number(
      state.credits?.balance ?? state.quota?.creditBalance ?? state.user?.creditBalance ?? 0
    );
    const allow = Number(
      state.credits?.monthlyCreditAllowance ??
        state.credits?.monthlyAllowance ??
        state.quota?.creditMonthlyAllowance ??
        (plan === 'pro' ? 250 : 15)
    );
    const bonus = Number(state.credits?.bonusCredits ?? 0);
    const creditPill = $('settings-credit-balance-pill');
    if (creditPill) {
      creditPill.textContent = formatCreditBadgeText();
      creditPill.className = `credit-pill${
        unlimited ? ' is-unlimited' : bal <= 2 ? ' is-low' : ''
      }`;
    }
    const creditSub = $('settings-credit-sub');
    if (creditSub) {
      const bonusPart =
        bonus > 0
          ? state.lang === 'en'
            ? ` (includes ${bonus} bonus)`
            : ` (gồm ${bonus} credit nạp thêm)`
          : '';
      creditSub.textContent = unlimited
        ? state.lang === 'en'
          ? 'Exempt from credit deductions (Admin / Unlimited)'
          : 'Miễn trừ trừ credit (Tài khoản Unlimited / Admin)'
        : state.lang === 'en'
          ? `Monthly allowance: ${allow} credits${bonusPart} • Period: ${state.credits?.monthKey || '—'}`
          : `Hạn mức mặc định: ${allow} credits/tháng${bonusPart} • Kỳ: ${state.credits?.monthKey || '—'}`;
    }
    renderCreditLedger();

    const twoFaEnabled = Boolean(state.twoFactor?.enabled);
    const rem = Number(state.twoFactor?.recoveryCodesRemaining ?? 0);
    $('settings-2fa-sub').textContent = twoFaEnabled ? t().twoFaSubOn(rem) : t().twoFaSubOff;
    const twoFaBadge = $('settings-2fa-badge');
    twoFaBadge.textContent = twoFaEnabled ? t().twoFaOn : t().twoFaOff;
    twoFaBadge.className = `mini-badge${twoFaEnabled ? ' is-green' : ''}`;
  }

  function setTwoFaModalStep(step) {
    setVisible($('twofa-step-idle'), step === 'idle');
    setVisible($('twofa-step-setup'), step === 'setup');
    setVisible($('twofa-step-recovery'), step === 'recovery');
    setVisible($('twofa-step-enabled'), step === 'enabled');
    setBannerMessage($('twofa-modal-error'), '');
    setBannerMessage($('twofa-modal-success'), '');
  }

  function openTwoFaModal() {
    if (state.twoFactor?.enabled) {
      $('twofa-enabled-info').textContent = t().twoFaEnabledInfo(
        Number(state.twoFactor.recoveryCodesRemaining ?? 0)
      );
      $('twofa-disable-code').value = '';
      setTwoFaModalStep('enabled');
    } else {
      setTwoFaModalStep('idle');
    }
    setVisible($('twofa-modal'), true);
  }

  function closeTwoFaModal() {
    state.twoFaManualKey = '';
    state.twoFaRecoveryCodes = [];
    setVisible($('twofa-modal'), false);
  }

  function openDeleteModal() {
    $('delete-confirm-input').value = '';
    $('delete-confirm-btn').disabled = true;
    setBannerMessage($('delete-modal-error'), '');
    setVisible($('delete-account-modal'), true);
  }

  function closeDeleteModal() {
    setVisible($('delete-account-modal'), false);
  }

  /* ========================================================================
     Event Binding
     ======================================================================== */

  function bindDropzone(dropEl, inputEl, onFile) {
    dropEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropEl.classList.add('is-dragover');
    });
    dropEl.addEventListener('dragleave', () => {
      dropEl.classList.remove('is-dragover');
    });
    dropEl.addEventListener('drop', (e) => {
      e.preventDefault();
      dropEl.classList.remove('is-dragover');
      const file = e.dataTransfer?.files?.[0];
      if (file) onFile(file);
    });
    inputEl.addEventListener('change', () => {
      const file = inputEl.files?.[0];
      if (file) onFile(file);
      inputEl.value = '';
    });
  }

  function bindEvents() {
    // Language switcher
    document.querySelectorAll('.lang-btn[data-set-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyLanguage(btn.getAttribute('data-set-lang'));
      });
    });

    // Password toggles
    document.querySelectorAll('.pw-toggle-btn[data-toggle-pw]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = $(btn.getAttribute('data-toggle-pw'));
        if (!input) return;
        const nextType = input.type === 'password' ? 'text' : 'password';
        input.type = nextType;
        btn.textContent = nextType === 'password' ? t().showPw : t().hidePw;
      });
    });

    // Auth step switches
    $('goto-register-btn').addEventListener('click', () => setAuthStep('register'));
    $('goto-login-btn').addEventListener('click', () => setAuthStep('login'));
    $('otp-back-btn').addEventListener('click', () => {
      state.pendingOtpEmail = '';
      setAuthStep('login');
    });
    $('twofa-back-btn').addEventListener('click', () => {
      state.pending2faToken = '';
      state.pending2faEmail = '';
      setAuthStep('login');
    });

    // Auth Form 1: Login
    $('auth-login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      showAuthAlert('');
      const email = $('login-email').value.trim();
      const password = $('login-password').value;
      const btn = $('login-submit-btn');
      btn.disabled = true;

      try {
        const resp = await apiJson('/api/auth/login', {
          method: 'POST',
          token: '',
          body: { email, password }
        });

        if (resp.verificationRequired) {
          state.pendingOtpEmail = resp.email || email;
          $('otp-code-input').value = '';
          setAuthStep('email_otp');
          showOtpHint(
            t().otpSentMsg(resp.maskedEmail || state.pendingOtpEmail, resp.sandboxOtpCode)
          );
          startResendCooldown(resp.resendCooldownSeconds || 60);
          return;
        }

        if (resp.requiresTwoFactor || resp.twoFactor?.enabled) {
          state.pending2faToken = resp.token;
          state.pending2faEmail = resp.user?.email || email;
          $('twofa-code-input').value = '';
          setAuthStep('totp_2fa');
          return;
        }

        await enterWorkspace(resp.token, resp);
      } catch (err) {
        showAuthAlert(err.message || t().networkError);
      } finally {
        btn.disabled = false;
      }
    });

    // Auth Form 2: Register
    $('auth-register-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      showAuthAlert('');
      const displayName = $('register-name').value.trim();
      const email = $('register-email').value.trim();
      const password = $('register-password').value;
      const confirm = $('register-confirm').value;

      if (password.length < 8) {
        showAuthAlert(t().passwordTooShort);
        return;
      }
      if (password !== confirm) {
        showAuthAlert(t().passwordMismatch);
        return;
      }

      const btn = $('register-submit-btn');
      btn.disabled = true;
      try {
        const resp = await apiJson('/api/auth/register', {
          method: 'POST',
          token: '',
          body: {
            email,
            password,
            ...(displayName ? { displayName } : {})
          }
        });
        state.pendingOtpEmail = resp.email || email;
        $('otp-code-input').value = '';
        setAuthStep('email_otp');
        showOtpHint(
          t().otpSentMsg(resp.maskedEmail || state.pendingOtpEmail, resp.sandboxOtpCode)
        );
        startResendCooldown(resp.resendCooldownSeconds || 60);
      } catch (err) {
        showAuthAlert(err.message || t().networkError);
      } finally {
        btn.disabled = false;
      }
    });

    // Auth Form 3: Verify 6-digit Email OTP
    $('auth-otp-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      showAuthAlert('');
      const code = $('otp-code-input').value.trim();
      const btn = $('otp-submit-btn');
      btn.disabled = true;

      try {
        const resp = await apiJson('/api/auth/email/verify-otp', {
          method: 'POST',
          token: '',
          body: { email: state.pendingOtpEmail, code }
        });

        if (resp.requiresTwoFactor || resp.twoFactor?.enabled) {
          state.pending2faToken = resp.token;
          state.pending2faEmail = resp.user?.email || state.pendingOtpEmail;
          $('twofa-code-input').value = '';
          setAuthStep('totp_2fa');
          return;
        }

        await enterWorkspace(resp.token, resp);
      } catch (err) {
        showAuthAlert(err.message || t().networkError);
      } finally {
        btn.disabled = false;
      }
    });

    $('otp-resend-btn').addEventListener('click', async () => {
      if (!state.pendingOtpEmail) return;
      showAuthAlert('');
      try {
        const resp = await apiJson('/api/auth/email/send-otp', {
          method: 'POST',
          token: '',
          body: { email: state.pendingOtpEmail }
        });
        showOtpHint(
          t().otpSentMsg(resp.maskedEmail || state.pendingOtpEmail, resp.sandboxOtpCode)
        );
        startResendCooldown(resp.resendCooldownSeconds || 60);
      } catch (err) {
        showAuthAlert(err.message || t().networkError);
        if (err.retryAfterSeconds) {
          startResendCooldown(err.retryAfterSeconds);
        }
      }
    });

    // Auth Form 4: Verify 2FA TOTP / Recovery Code
    $('auth-2fa-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      showAuthAlert('');
      const code = $('twofa-code-input').value.trim();
      const btn = $('twofa-submit-btn');
      btn.disabled = true;

      try {
        await apiJson('/api/auth/2fa/challenge', {
          method: 'POST',
          token: state.pending2faToken,
          body: { code }
        });
        const tkn = state.pending2faToken;
        state.pending2faToken = '';
        await enterWorkspace(tkn);
      } catch (err) {
        showAuthAlert(err.message || t().networkError);
      } finally {
        btn.disabled = false;
      }
    });

    // Top Navigation Tabs
    document.querySelectorAll('.webapp-nav-btn[data-app-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setAppTab(btn.getAttribute('data-app-tab'));
      });
    });

    $('header-credit-badge').addEventListener('click', () => {
      setAppTab('settings');
      $('settings-credit-wallet')?.scrollIntoView({ behavior: 'smooth' });
    });
    $('settings-ledger-refresh-btn').addEventListener('click', () => {
      void loadCreditLedger();
    });
    $('header-user-btn').addEventListener('click', () => setAppTab('settings'));
    $('header-signout-btn').addEventListener('click', () => clearSession());
    $('settings-signout-btn').addEventListener('click', () => clearSession());

    // Composer Controls
    document.querySelectorAll('.mode-tab[data-input-mode]').forEach((btn) => {
      btn.addEventListener('click', () => setInputMode(btn.getAttribute('data-input-mode')));
    });
    document.querySelectorAll('.choice-pill[data-output-lang]').forEach((btn) => {
      btn.addEventListener('click', () => setOutputLanguage(btn.getAttribute('data-output-lang')));
    });
    document.querySelectorAll('.style-chip[data-writing-style]').forEach((btn) => {
      btn.addEventListener('click', () => setWritingStyle(btn.getAttribute('data-writing-style')));
    });

    // Audio mode
    $('rec-toggle-btn').addEventListener('click', () => {
      if (state.mediaRecorder && state.mediaRecorder.state === 'recording') {
        stopRecording(false);
      } else {
        void startRecording();
      }
    });
    $('audio-pick-btn').addEventListener('click', () => $('audio-file-input').click());
    $('audio-clear-btn').addEventListener('click', () => {
      setSelectedAudio(null, 0);
      $('rec-timer').textContent = '00:00';
      $('rec-status-text').textContent = t().recIdle;
    });
    bindDropzone($('audio-dropzone'), $('audio-file-input'), (f) => void handleAudioFilePicked(f));
    $('audio-generate-btn').addEventListener('click', () => void runGeneration('audio'));

    // Text mode
    $('text-source-input').addEventListener('input', (e) => {
      $('text-char-count').textContent = `${(e.target.value || '').length} / 8000`;
    });
    $('text-generate-btn').addEventListener('click', () => void runGeneration('text'));

    // Image mode
    $('image-pick-btn').addEventListener('click', () => $('image-file-input').click());
    $('image-clear-btn').addEventListener('click', () => setSelectedImage(null));
    bindDropzone($('image-dropzone'), $('image-file-input'), handleImageFilePicked);
    $('image-generate-btn').addEventListener('click', () => void runGeneration('image'));

    // Video mode
    $('video-pick-btn').addEventListener('click', () => $('video-file-input').click());
    $('video-clear-btn').addEventListener('click', () => setSelectedVideo(null, 0));
    bindDropzone($('video-dropzone'), $('video-file-input'), (f) => void handleVideoFilePicked(f));
    $('video-generate-btn').addEventListener('click', () => void runGeneration('video'));

    // Result actions
    $('res-copy-script-btn').addEventListener('click', () => {
      if (state.currentResult) {
        void copyToClipboard(state.currentResult.videoScript60s, t().copiedScript);
      }
    });
    $('res-listen-script-btn').addEventListener('click', () => {
      if (state.currentResult) {
        void handleListenAudio(state.currentResult, 'script', {
          buttonEl: $('res-listen-script-btn'),
          playerWrapEl: $('result-audio-player-wrap'),
          audioEl: $('result-audio-el'),
          captionEl: $('result-audio-caption'),
          errorHandler: showGlobalError
        });
      }
    });
    $('res-create-video-btn').addEventListener('click', () => {
      startCreateVideoFlow(state.currentResult, 'result');
    });
    $('processing-retry-btn')?.addEventListener('click', () => {
      if (state.lastFailedVideoScript) {
        void runGeneration('video', state.lastFailedVideoScript);
      } else if (state.videoFile) {
        void runGeneration('video');
      }
    });
    $('res-retry-video-btn')?.addEventListener('click', () => {
      const failed = state.lastFailedVideoDub;
      if (failed && failed.script) {
        void renderDubbedVideo(
          failed.script,
          failed.sourceFile,
          'result',
          failed.objectPath
        );
      } else if (state.currentResult) {
        startCreateVideoFlow(state.currentResult, 'result');
      }
    });
    $('detail-retry-video-btn')?.addEventListener('click', () => {
      const failed = state.lastFailedVideoDub;
      if (failed && failed.script) {
        void renderDubbedVideo(
          failed.script,
          failed.sourceFile,
          'detail',
          failed.objectPath
        );
      } else if (state.activeDetailScript) {
        startCreateVideoFlow(state.activeDetailScript, 'detail');
      }
    });
    $('res-download-audio-btn').addEventListener('click', () => {
      if (state.currentResult) {
        void handleDownloadAudio(state.currentResult, 'script', {
          buttonEl: $('res-download-audio-btn'),
          errorHandler: showGlobalError
        });
      }
    });
    $('res-copy-social-btn').addEventListener('click', () => {
      if (state.currentResult) {
        void copyToClipboard(state.currentResult.socialPost, t().copiedPost);
      }
    });
    $('res-listen-social-btn').addEventListener('click', () => {
      if (state.currentResult) {
        void handleListenAudio(state.currentResult, 'social', {
          buttonEl: $('res-listen-social-btn'),
          playerWrapEl: $('result-social-audio-wrap'),
          audioEl: $('result-social-audio-el'),
          captionEl: $('result-social-audio-caption'),
          errorHandler: showGlobalError
        });
      }
    });
    $('res-download-social-audio-btn').addEventListener('click', () => {
      if (state.currentResult) {
        void handleDownloadAudio(state.currentResult, 'social', {
          buttonEl: $('res-download-social-audio-btn'),
          errorHandler: showGlobalError
        });
      }
    });

    // Hidden re-select video file picker for dubbed MP4 voiceover
    $('reselect-video-input').addEventListener('change', () => {
      const target = state.pendingVideoRenderTarget;
      state.pendingVideoRenderTarget = null;
      const file = $('reselect-video-input').files?.[0];
      if (!target || !file) return;
      if (!isValidVideoFile(file)) {
        showGlobalError(t().videoInvalidType);
        return;
      }
      const limits = getVideoLimits();
      if (file.size > limits.maxFileBytes) {
        showGlobalError(t().videoTooLarge(limits.maxFileMb));
        return;
      }
      sourceVideoByScriptId.set(target.script.id, file);
      void renderDubbedVideo(target.script, file, target.context);
    });

    // History search & collapsible filter
    $('history-search-input').addEventListener('input', (e) => {
      state.historySearch = e.target.value || '';
      setVisible($('history-search-clear'), state.historySearch.length > 0);
      renderHistory();
    });
    $('history-search-clear').addEventListener('click', () => {
      state.historySearch = '';
      $('history-search-input').value = '';
      setVisible($('history-search-clear'), false);
      renderHistory();
    });
    $('history-filter-toggle').addEventListener('click', () => {
      state.historyFilterOpen = !state.historyFilterOpen;
      setVisible($('history-filter-panel'), state.historyFilterOpen);
      $('history-filter-toggle').setAttribute('aria-expanded', String(state.historyFilterOpen));
    });
    $('history-refresh-btn').addEventListener('click', () => void loadHistory());

    document.querySelectorAll('.filter-chip-row[data-filter-group]').forEach((row) => {
      const group = row.getAttribute('data-filter-group');
      row.querySelectorAll('.filter-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          const val = chip.getAttribute('data-filter-val') || '';
          state.historyFilters[group] = val;
          row.querySelectorAll('.filter-chip').forEach((c) => {
            c.classList.toggle('is-active', c === chip);
          });
          updateFilterToggleLabel();
          renderHistory();
        });
      });
    });

    $('history-clear-filters-btn').addEventListener('click', () => {
      state.historyFilters = { inputType: '', outputLanguage: '', writingStyle: '' };
      document.querySelectorAll('.filter-chip-row[data-filter-group]').forEach((row) => {
        row.querySelectorAll('.filter-chip').forEach((c) => {
          c.classList.toggle('is-active', (c.getAttribute('data-filter-val') || '') === '');
        });
      });
      updateFilterToggleLabel();
      renderHistory();
    });

    // History Detail Modal controls
    $('detail-close-btn').addEventListener('click', closeHistoryDetailModal);
    $('detail-done-btn').addEventListener('click', closeHistoryDetailModal);
    $('history-detail-modal').addEventListener('click', (e) => {
      if (e.target === $('history-detail-modal')) closeHistoryDetailModal();
    });
    $('detail-copy-script-btn').addEventListener('click', () => {
      if (state.activeDetailScript) {
        void copyToClipboard(state.activeDetailScript.videoScript60s, t().copiedScript);
      }
    });
    $('detail-listen-script-btn').addEventListener('click', () => {
      if (state.activeDetailScript) {
        void handleListenAudio(state.activeDetailScript, 'script', {
          buttonEl: $('detail-listen-script-btn'),
          playerWrapEl: $('detail-audio-wrap'),
          audioEl: $('detail-audio-el'),
          captionEl: $('detail-audio-caption'),
          errorHandler: (m) => setBannerMessage($('detail-error-banner'), m)
        });
      }
    });
    $('detail-create-video-btn').addEventListener('click', () => {
      startCreateVideoFlow(state.activeDetailScript, 'detail');
    });
    $('detail-download-audio-btn').addEventListener('click', () => {
      if (state.activeDetailScript) {
        void handleDownloadAudio(state.activeDetailScript, 'script', {
          buttonEl: $('detail-download-audio-btn'),
          errorHandler: (m) => setBannerMessage($('detail-error-banner'), m)
        });
      }
    });
    $('detail-copy-social-btn').addEventListener('click', () => {
      if (state.activeDetailScript) {
        void copyToClipboard(state.activeDetailScript.socialPost, t().copiedPost);
      }
    });
    $('detail-listen-social-btn').addEventListener('click', () => {
      if (state.activeDetailScript) {
        void handleListenAudio(state.activeDetailScript, 'social', {
          buttonEl: $('detail-listen-social-btn'),
          playerWrapEl: $('detail-audio-wrap'),
          audioEl: $('detail-audio-el'),
          captionEl: $('detail-audio-caption'),
          errorHandler: (m) => setBannerMessage($('detail-error-banner'), m)
        });
      }
    });
    $('detail-download-social-btn').addEventListener('click', () => {
      if (state.activeDetailScript) {
        void handleDownloadAudio(state.activeDetailScript, 'social', {
          buttonEl: $('detail-download-social-btn'),
          errorHandler: (m) => setBannerMessage($('detail-error-banner'), m)
        });
      }
    });
    $('detail-delete-btn').addEventListener('click', () => {
      if (state.activeDetailScript) {
        void handleDeleteHistoryItem(state.activeDetailScript.id);
      }
    });

    // Settings: 2FA Modal
    $('settings-2fa-btn').addEventListener('click', openTwoFaModal);
    $('twofa-modal-close').addEventListener('click', closeTwoFaModal);
    $('twofa-modal').addEventListener('click', (e) => {
      if (e.target === $('twofa-modal')) closeTwoFaModal();
    });

    $('twofa-start-setup-btn').addEventListener('click', async () => {
      const btn = $('twofa-start-setup-btn');
      btn.disabled = true;
      setBannerMessage($('twofa-modal-error'), '');
      try {
        const res = await apiJson('/api/auth/2fa/totp/setup', { method: 'POST' });
        state.twoFaManualKey = res.manualKey || '';
        $('twofa-manual-key').textContent = res.formattedManualKey || res.manualKey || '';
        $('twofa-enroll-code').value = '';
        setTwoFaModalStep('setup');
      } catch (err) {
        setBannerMessage($('twofa-modal-error'), err.message || t().networkError);
      } finally {
        btn.disabled = false;
      }
    });

    $('twofa-copy-key-btn').addEventListener('click', () => {
      if (state.twoFaManualKey) {
        void copyToClipboard(state.twoFaManualKey, t().copiedKey);
      }
    });

    $('twofa-step-setup').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('twofa-enroll-submit');
      btn.disabled = true;
      setBannerMessage($('twofa-modal-error'), '');
      try {
        const res = await apiJson('/api/auth/2fa/totp/verify-enroll', {
          method: 'POST',
          body: { code: $('twofa-enroll-code').value.trim() }
        });
        state.twoFactor = res.status || { enabled: true, recoveryCodesRemaining: 8 };
        state.twoFaRecoveryCodes = Array.isArray(res.recoveryCodes) ? res.recoveryCodes : [];
        const grid = $('twofa-recovery-grid');
        grid.replaceChildren();
        for (const code of state.twoFaRecoveryCodes) {
          const pill = document.createElement('div');
          pill.className = 'recovery-code-pill';
          pill.textContent = code;
          grid.appendChild(pill);
        }
        renderSettings();
        setTwoFaModalStep('recovery');
      } catch (err) {
        setBannerMessage($('twofa-modal-error'), err.message || t().networkError);
      } finally {
        btn.disabled = false;
      }
    });

    $('twofa-copy-recovery-btn').addEventListener('click', () => {
      if (state.twoFaRecoveryCodes.length > 0) {
        void copyToClipboard(state.twoFaRecoveryCodes.join('\n'), t().copiedRecovery);
      }
    });
    $('twofa-recovery-done-btn').addEventListener('click', closeTwoFaModal);

    $('twofa-step-enabled').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('twofa-disable-submit');
      btn.disabled = true;
      setBannerMessage($('twofa-modal-error'), '');
      try {
        const res = await apiJson('/api/auth/2fa/disable', {
          method: 'POST',
          body: { code: $('twofa-disable-code').value.trim() }
        });
        state.twoFactor = res.status || { enabled: false, recoveryCodesRemaining: 0 };
        renderSettings();
        closeTwoFaModal();
        showGlobalToast(t().twoFaDisabledMsg);
      } catch (err) {
        setBannerMessage($('twofa-modal-error'), err.message || t().networkError);
      } finally {
        btn.disabled = false;
      }
    });

    // Settings: Delete Account Modal
    $('settings-delete-btn').addEventListener('click', openDeleteModal);
    $('delete-modal-close').addEventListener('click', closeDeleteModal);
    $('delete-cancel-btn').addEventListener('click', closeDeleteModal);
    $('delete-account-modal').addEventListener('click', (e) => {
      if (e.target === $('delete-account-modal')) closeDeleteModal();
    });
    $('delete-confirm-input').addEventListener('input', (e) => {
      $('delete-confirm-btn').disabled = (e.target.value || '').trim().toUpperCase() !== 'DELETE';
    });
    $('delete-confirm-btn').addEventListener('click', async () => {
      const btn = $('delete-confirm-btn');
      btn.disabled = true;
      setBannerMessage($('delete-modal-error'), '');
      try {
        await apiJson('/api/account', { method: 'DELETE' });
        closeDeleteModal();
        clearSession();
        showAuthInfo(t().accountDeletedMsg);
      } catch (err) {
        setBannerMessage($('delete-modal-error'), err.message || t().networkError);
        btn.disabled = false;
      }
    });
  }

  /* ========================================================================
     Bootstrap
     ======================================================================== */

  async function restoreSessionIfPresent() {
    const saved = loadStoredToken();
    if (!saved) return;
    try {
      await enterWorkspace(saved);
    } catch {
      clearSession();
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    setAuthStep('login');
    setInputMode('audio');
    setVisible($('processing-box'), false);
    setVisible($('history-filter-panel'), false);

    try {
      const savedOutLang = window.localStorage.getItem(OUTPUT_LANG_STORAGE_KEY);
      if (savedOutLang === 'vi' || savedOutLang === 'en') {
        setOutputLanguage(savedOutLang);
      }
      const savedStyle = window.localStorage.getItem(STYLE_STORAGE_KEY);
      if (savedStyle && STYLE_LABELS[savedStyle]) {
        setWritingStyle(savedStyle);
      }
    } catch {
      // Ignore storage errors
    }

    bindEvents();
    applyLanguage(detectLang());
    void restoreSessionIfPresent();
  });
})();
