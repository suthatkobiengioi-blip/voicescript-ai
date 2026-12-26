/* ==========================================================================
   Toorex Commercial Website — Bilingual (VI/EN) & Interactive Controller
   ========================================================================== */

(function () {
  const STORAGE_KEY = 'toorex_web_lang';

  function detectInitialLang() {
    try {
      const params = new URLSearchParams(window.location.search);
      const qLang = params.get('lang');
      if (qLang === 'vi' || qLang === 'en') {
        return qLang;
      }
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'vi' || saved === 'en') {
        return saved;
      }
    } catch {
      // Ignore storage access errors in private browsing modes
    }
    const browserLang = (navigator.language || 'vi').toLowerCase();
    return browserLang.startsWith('en') ? 'en' : 'vi';
  }

  function applyLanguage(lang) {
    const safeLang = lang === 'en' ? 'en' : 'vi';
    document.documentElement.lang = safeLang;
    document.documentElement.dataset.activeLang = safeLang;

    try {
      window.localStorage.setItem(STORAGE_KEY, safeLang);
    } catch {
      // Ignore storage errors
    }

    // Update page <title> and meta description if bilingual attributes are present
    const titleEl = document.querySelector('title[data-vi][data-en]');
    if (titleEl) {
      document.title = titleEl.getAttribute(`data-${safeLang}`) || document.title;
    }
    const descEl = document.querySelector('meta[name="description"][data-vi][data-en]');
    if (descEl) {
      const nextDesc = descEl.getAttribute(`data-${safeLang}`);
      if (nextDesc) descEl.setAttribute('content', nextDesc);
    }

    // Inline text elements with data-vi and data-en
    document.querySelectorAll('[data-vi][data-en]').forEach((el) => {
      if (el.tagName === 'TITLE' || el.tagName === 'META') return;
      const nextText = el.getAttribute(`data-${safeLang}`);
      if (nextText !== null) {
        el.textContent = nextText;
      }
    });

    // Block elements scoped to a single language
    document.querySelectorAll('[data-lang-block]').forEach((el) => {
      const targetLang = el.getAttribute('data-lang-block');
      el.hidden = targetLang !== safeLang;
    });

    // Sync VI/EN switch buttons
    document.querySelectorAll('.lang-btn[data-set-lang]').forEach((btn) => {
      const isMatch = btn.getAttribute('data-set-lang') === safeLang;
      btn.classList.toggle('is-active', isMatch);
      btn.setAttribute('aria-pressed', String(isMatch));
    });

    // Sync interactive preview if on Home page
    if (typeof window.__toorexRefreshPreview === 'function') {
      window.__toorexRefreshPreview(safeLang);
    }
  }

  function initLangSwitch() {
    document.querySelectorAll('.lang-btn[data-set-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = btn.getAttribute('data-set-lang');
        if (next === 'vi' || next === 'en') {
          applyLanguage(next);
        }
      });
    });
  }

  function initMobileMenu() {
    const toggleBtn = document.getElementById('mobile-menu-toggle');
    const drawer = document.getElementById('mobile-drawer');
    if (!toggleBtn || !drawer) return;

    toggleBtn.addEventListener('click', () => {
      const open = drawer.classList.toggle('is-open');
      toggleBtn.setAttribute('aria-expanded', String(open));
    });

    drawer.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => {
        drawer.classList.remove('is-open');
        toggleBtn.setAttribute('aria-expanded', 'false');
      });
    });
  }

  function initStoreComingSoon() {
    const toast = document.getElementById('store-coming-soon-toast');
    if (!toast) return;
    let timer = null;

    document.querySelectorAll('[data-store-coming-soon]').forEach((btn) => {
      btn.addEventListener('click', () => {
        toast.classList.add('is-visible');
        if (timer) window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          toast.classList.remove('is-visible');
        }, 5500);
      });
    });
  }

  function initHomePreview() {
    const modeButtons = document.querySelectorAll('.preview-mode-btn[data-preview-mode]');
    if (!modeButtons.length) return;

    const badgePrimary = document.getElementById('preview-badge-primary');
    const badgeWords = document.getElementById('preview-badge-words');
    const hookTag = document.getElementById('preview-hook-tag');
    const hookText = document.getElementById('preview-hook-text');
    const bodyTag = document.getElementById('preview-body-tag');
    const bodyText = document.getElementById('preview-body-text');
    const closingTag = document.getElementById('preview-closing-tag');
    const closingText = document.getElementById('preview-closing-text');
    const createVideoBtn = document.getElementById('preview-create-video-pill');

    const SAMPLES = {
      video: {
        vi: {
          badge: 'VIDEO • 00:45',
          words: '99 từ',
          hookTag: 'HOOK 0–5s',
          hook: 'Chỉ cần tải video sẵn có, Toorex tự đo chính xác từng giây để viết lời đọc khớp nhịp.',
          bodyTag: 'NỘI DUNG CHÍNH 6–36s',
          body: 'Từng khung hình được chuyển thành câu chữ tự nhiên, không chèn chỉ dẫn sân khấu thừa và ghép thẳng giọng AI chuẩn sắc nét.',
          closingTag: 'KẾT MỞ 37–45s',
          closing: 'Video dài bao nhiêu, kịch bản vừa vặn bấy nhiêu — xuất MP4 lưu thẳng về Ảnh chỉ với một chạm.'
        },
        en: {
          badge: 'VIDEO • 00:45',
          words: '95 words',
          hookTag: 'HOOK 0–5s',
          hook: 'Upload any clip up to 25 MB and Toorex measures the exact runtime before writing your script.',
          bodyTag: 'MAIN BODY 6–36s',
          body: 'Every visual beat becomes clean spoken narration calibrated to natural TTS speed, ready to merge as AI voiceover.',
          closingTag: 'SOFT CLOSING 37–45s',
          closing: 'Built to match your clip length down to the second—export an iPhone-ready MP4 in one tap.'
        },
        showCreateVideo: true
      },
      audio: {
        vi: {
          badge: 'GHI ÂM • 00:52',
          words: 'Kể chuyện',
          hookTag: 'HOOK 0–3s',
          hook: 'Đôi khi ý tưởng hay nhất lại đến lúc bạn đang đi bộ và chỉ kịp nói nhanh vài câu.',
          bodyTag: 'NỘI DUNG CHÍNH 4–48s',
          body: 'Toorex gom gọn bản ghi âm rời rạc thành kịch bản 3 phần mạch lạc kèm bài đăng 2 đoạn thoáng mắt.',
          closingTag: 'KẾT MỞ 49–60s',
          closing: 'Không còn cảnh nhìn màn hình trống — nói tự nhiên, nội dung tự thành hình.'
        },
        en: {
          badge: 'VOICE • 00:52',
          words: 'Storytelling',
          hookTag: 'HOOK 0–3s',
          hook: 'Your clearest story often arrives mid-walk as a quick, unfiltered voice note.',
          bodyTag: 'MAIN BODY 4–48s',
          body: 'Toorex structures raw speech into a tight 3-part short script plus a clean two-paragraph social post.',
          closingTag: 'SOFT CLOSING 49–60s',
          closing: 'Speak naturally once and walk away with publish-ready words.'
        },
        showCreateVideo: false
      },
      text: {
        vi: {
          badge: 'VĂN BẢN',
          words: 'Chuyên gia',
          hookTag: 'HOOK 0–3s',
          hook: 'Ba gạch đầu dòng ghi vội trong họp cũng đủ tạo nên một video chia sẻ giàu giá trị.',
          bodyTag: 'NỘI DUNG CHÍNH 4–48s',
          body: 'Dán ghi chú thô, chọn một trong 6 phong cách viết và nhận ngay bố cục mở – thân – kết rõ ràng.',
          closingTag: 'KẾT MỞ 49–60s',
          closing: 'Giữ trọn ý cốt lõi với giọng điệu nhất quán trên mọi nền tảng.'
        },
        en: {
          badge: 'TEXT',
          words: 'Professional',
          hookTag: 'HOOK 0–3s',
          hook: 'Three rough bullet points from your notes are all you need for a crisp short video.',
          bodyTag: 'MAIN BODY 4–48s',
          body: 'Paste raw ideas, pick one of 6 writing styles, and get a clean Hook, Main Body, and Soft Closing.',
          closingTag: 'SOFT CLOSING 49–60s',
          closing: 'Clear structure that stays faithful to your own perspective.'
        },
        showCreateVideo: false
      },
      image: {
        vi: {
          badge: 'HÌNH ẢNH OCR',
          words: 'Tự nhiên',
          hookTag: 'HOOK 0–3s',
          hook: 'Chụp lại một trang sách hay bảng ghi chú — Toorex đọc chữ và chuyển ngay thành kịch bản.',
          bodyTag: 'NỘI DUNG CHÍNH 4–48s',
          body: 'Nhận diện văn bản chính xác từ ảnh chụp, sắp xếp lại thành lời kể dễ nghe và bài đăng ngắn gọn.',
          closingTag: 'KẾT MỞ 49–60s',
          closing: 'Mọi tài liệu đời thường đều có thể trở thành nội dung sắc nét trong vài giây.'
        },
        en: {
          badge: 'IMAGE OCR',
          words: 'Natural',
          hookTag: 'HOOK 0–3s',
          hook: 'Snap a book page, whiteboard, or slide—Toorex reads the text and drafts your script instantly.',
          bodyTag: 'MAIN BODY 4–48s',
          body: 'Accurate OCR extracts key points and reshapes them into natural spoken narration and a social caption.',
          closingTag: 'SOFT CLOSING 49–60s',
          closing: 'Turn everyday visual notes into studio-ready content in seconds.'
        },
        showCreateVideo: false
      }
    };

    let currentMode = 'video';

    function renderPreview(lang) {
      const safeLang = lang === 'en' ? 'en' : 'vi';
      const data = SAMPLES[currentMode][safeLang];
      if (badgePrimary) badgePrimary.textContent = data.badge;
      if (badgeWords) badgeWords.textContent = data.words;
      if (hookTag) hookTag.textContent = data.hookTag;
      if (hookText) hookText.textContent = data.hook;
      if (bodyTag) bodyTag.textContent = data.bodyTag;
      if (bodyText) bodyText.textContent = data.body;
      if (closingTag) closingTag.textContent = data.closingTag;
      if (closingText) closingText.textContent = data.closing;
      if (createVideoBtn) {
        createVideoBtn.style.display = SAMPLES[currentMode].showCreateVideo
          ? 'inline-flex'
          : 'none';
      }
    }

    modeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-preview-mode');
        if (!mode || !SAMPLES[mode]) return;
        currentMode = mode;
        modeButtons.forEach((item) => {
          const active = item === btn;
          item.classList.toggle('is-active', active);
          item.setAttribute('aria-selected', String(active));
        });
        renderPreview(document.documentElement.dataset.activeLang || 'vi');
      });
    });

    window.__toorexRefreshPreview = renderPreview;
    renderPreview(document.documentElement.dataset.activeLang || 'vi');
  }

  function initFaqAccordions() {
    document.querySelectorAll('.faq-trigger').forEach((trigger) => {
      trigger.addEventListener('click', () => {
        const item = trigger.closest('.faq-item');
        if (!item) return;
        const nextOpen = !item.classList.contains('is-open');
        item.classList.toggle('is-open', nextOpen);
        trigger.setAttribute('aria-expanded', String(nextOpen));
      });
    });
  }

  function initCopyEmail() {
    const btn = document.getElementById('copy-support-email');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText('support@toorex.com.au');
      } catch {
        // Fallback when clipboard API is blocked
      }
      const lang = document.documentElement.dataset.activeLang || 'vi';
      const original = btn.getAttribute(`data-${lang}`) || btn.textContent;
      btn.textContent = lang === 'en' ? 'Copied support@toorex.com.au' : 'Đã sao chép support@toorex.com.au';
      window.setTimeout(() => {
        btn.textContent = original;
      }, 2200);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    initLangSwitch();
    initMobileMenu();
    initStoreComingSoon();
    initHomePreview();
    initFaqAccordions();
    initCopyEmail();
    applyLanguage(detectInitialLang());
  });
})();
