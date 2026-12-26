/* ==========================================================================
   Toorex Admin Control Panel — Client Controller (Zero Secrets, Safe DOM)
   ========================================================================== */

(function () {
  const DEFAULT_API_BASE = 'https://voicescript-ai.cloud.run';
  const LANG_STORAGE_KEY = 'toorex_web_lang';
  const TOKEN_SESSION_KEY = 'toorex_admin_session_token';
  const EMAIL_SESSION_KEY = 'toorex_admin_session_email';

  function resolveApiBaseUrl() {
    try {
      const params = new URLSearchParams(window.location.search);
      const override = params.get('api');
      if (
        override &&
        /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/i.test(override)
      ) {
        return override.replace(/\/+$/, '');
      }
    } catch {
      // Ignore query parse failures
    }
    return DEFAULT_API_BASE;
  }

  const API_BASE = resolveApiBaseUrl();

  const AUTH_STEPS = new Set([
    'credentials',
    'email_otp',
    'totp_2fa',
    'authenticated'
  ]);

  const state = {
    lang: 'vi',
    step: 'credentials',
    token: null,
    adminEmail: '',
    pendingOtpEmail: '',
    pending2faToken: '',
    pending2faEmail: '',
    planFilter: '',
    searchQuery: '',
    activeTab: 'users',
    users: [],
    selectedUids: new Set(),
    deleteModalTargets: [],
    alertsReport: null,
    auditLogs: [],
    modalAction: null,
    aiOpen: false,
    aiBusy: false,
    aiMessages: []
  };

  const COPY = {
    vi: {
      verified: 'Đã xác minh',
      unverified: 'Chưa xác minh',
      verifiedShort: 'Đã XM',
      unverifiedShort: 'Chưa XM',
      twoFaOn: '2FA Bật',
      twoFaOff: '2FA Tắt',
      active: 'Hoạt động',
      disabled: 'Đã khóa',
      activePill: '● Hoạt động',
      disabledPill: '● Đã khóa',
      legacyQuotaLabel: (used, limit) => `Quota cũ: ${used}/${limit}`,
      legacyQuotaTitle:
        'Trường hạn mức cũ (legacy) — giữ tương thích ngược với ứng dụng di động',
      alertsNominalTitle: 'Hệ thống bình thường',
      alertsActiveTitle: 'Cảnh báo bất thường',
      alertsUpdatedAt: (time) => `Cập nhật ${time}`,
      alertsAskAiPrompt:
        'Kiểm tra và phân tích chi tiết các cảnh báo bất thường hiện tại bằng get_anomaly_alerts, nêu nguyên nhân khả dĩ và đề xuất hướng xử lý an toàn (không tự động khóa tài khoản).',
      changePlan: 'Đổi gói',
      adjustCredit: 'Credit',
      resetQuota: 'Quota',
      lock: 'Khóa',
      unlock: 'Mở khóa',
      deleteUser: 'Xóa tài khoản',
      selfCheckboxTitle: 'Không thể chọn tài khoản quản trị đang đăng nhập',
      bulkSelectedCount: (n) => `Đã chọn ${n} tài khoản`,
      bulkDeleteBtn: (n) => `Xóa đã chọn (${n})`,
      deleteModalTitleSingle: 'Xóa tài khoản vĩnh viễn',
      deleteModalTitleBulk: (n) => `Xóa vĩnh viễn ${n} tài khoản`,
      deleteModalDescSingle:
        'Tài khoản sau cùng toàn bộ lịch sử kịch bản, 2FA và sổ cái Credit sẽ bị xóa vĩnh viễn và không thể khôi phục:',
      deleteModalDescBulk: (n) =>
        `${n} tài khoản sau cùng toàn bộ lịch sử kịch bản, 2FA và sổ cái Credit sẽ bị xóa vĩnh viễn và không thể khôi phục:`,
      deleteProtectedWarn: (emails) =>
        `Cảnh báo bảo vệ: Danh sách có tài khoản thuộc ADMIN_TEST_EMAILS (${emails}). Backend luôn chặn xóa các tài khoản quản trị được bảo vệ (HTTP 403).`,
      removeProtectedBtn: 'Loại tài khoản bảo vệ khỏi danh sách',
      protectedBadge: 'ADMIN_TEST_EMAILS',
      deleteSuccessSingle: (email) => `Đã xóa vĩnh viễn tài khoản ${email}.`,
      deleteSuccessBulk: (count) => `Đã xóa vĩnh viễn ${count} tài khoản thành công.`,
      selfTag: '(Bạn)',
      noUsers: 'Không tìm thấy người dùng phù hợp.',
      noLogs: 'Chưa có nhật ký thao tác quản trị nào.',
      loadingUsers: 'Đang tải danh sách người dùng...',
      loadingLogs: 'Đang tải nhật ký kiểm soát...',
      notAdminError:
        'Tài khoản này không nằm trong danh sách quản trị viên (ADMIN_TEST_EMAILS).',
      networkError: 'Không thể kết nối máy chủ Backend. Vui lòng thử lại.',
      modalPlanTitle: 'Đổi gói dịch vụ',
      modalPlanDesc: (email) =>
        `Chọn gói mới cho tài khoản ${email}. Thao tác sẽ được ghi vào Nhật ký kiểm soát.`,
      modalCreditTitle: 'Điều chỉnh Ví Credit',
      modalCreditDesc: (email, bal, unlimited) =>
        unlimited
          ? `Tài khoản ${email} đang thuộc gói UNLIMITED (miễn trừ trừ credit). Bạn vẫn có thể điều chỉnh số dư lưu trữ nếu cần.`
          : `Tài khoản ${email} hiện còn ${bal} credits. Mọi thay đổi sẽ ghi đồng thời vào credit_ledger và admin_audit_logs.`,
      modalQuotaTitle: 'Cập nhật / Reset Quota tháng',
      modalQuotaDesc: (email, current) =>
        `Tài khoản ${email} hiện đã dùng ${current} lượt trong tháng này. Nhập 0 để reset về 0 hoặc nhập số mới.`,
      modalLockTitle: 'Khóa tài khoản người dùng',
      modalLockDesc: (email) =>
        `Bạn có chắc muốn KHÓA tài khoản ${email}? Người dùng sẽ bị chặn đăng nhập và gọi API ngay lập tức.`,
      modalUnlockTitle: 'Mở khóa tài khoản người dùng',
      modalUnlockDesc: (email) =>
        `Bạn có chắc muốn MỞ KHÓA tài khoản ${email} để người dùng hoạt động bình thường trở lại?`,
      updateSuccess: (email) => `Đã cập nhật thành công tài khoản ${email}.`,
      otpSentMsg: (masked, sandboxCode) =>
        sandboxCode
          ? `Đã gửi mã OTP 6 số tới ${masked} (Sandbox OTP: ${sandboxCode}).`
          : `Đã gửi mã xác minh 6 số tới ${masked}. Vui lòng kiểm tra hộp thư.`,
      showPw: 'Hiện',
      hidePw: 'Ẩn',
      monthSubtitle: (monthKey) =>
        `Kỳ hạn mức hiện tại: ${monthKey} • Kết nối trực tiếp Cloud Run & Firestore`
    },
    en: {
      verified: 'Email verified',
      unverified: 'Email unverified',
      verifiedShort: 'Verified',
      unverifiedShort: 'Unverified',
      twoFaOn: '2FA On',
      twoFaOff: '2FA Off',
      active: 'Active',
      disabled: 'Disabled',
      activePill: '● Active',
      disabledPill: '● Disabled',
      legacyQuotaLabel: (used, limit) => `Legacy quota: ${used}/${limit}`,
      legacyQuotaTitle:
        'Legacy monthly quota field — kept for mobile app backward compatibility',
      alertsNominalTitle: 'All systems normal',
      alertsActiveTitle: 'Anomaly Alerts',
      alertsUpdatedAt: (time) => `Updated ${time}`,
      alertsAskAiPrompt:
        'Inspect and analyze all current anomaly alerts using get_anomaly_alerts, summarize root causes, and suggest safe next steps (do not auto-lock any accounts).',
      changePlan: 'Change Plan',
      adjustCredit: 'Credits',
      resetQuota: 'Quota',
      lock: 'Lock',
      unlock: 'Unlock',
      deleteUser: 'Delete Account',
      selfCheckboxTitle: 'Cannot select your own signed-in admin account',
      bulkSelectedCount: (n) => `${n} account(s) selected`,
      bulkDeleteBtn: (n) => `Delete selected (${n})`,
      deleteModalTitleSingle: 'Permanently Delete Account',
      deleteModalTitleBulk: (n) => `Permanently Delete ${n} Accounts`,
      deleteModalDescSingle:
        'The following account and all its scripts, 2FA records, and credit ledger will be permanently erased:',
      deleteModalDescBulk: (n) =>
        `The following ${n} accounts and all their scripts, 2FA records, and credit ledger will be permanently erased:`,
      deleteProtectedWarn: (emails) =>
        `Protection Warning: Selection includes ADMIN_TEST_EMAILS account(s) (${emails}). The backend strictly blocks deleting protected admin accounts (HTTP 403).`,
      removeProtectedBtn: 'Remove protected admins from list',
      protectedBadge: 'ADMIN_TEST_EMAILS',
      deleteSuccessSingle: (email) => `Permanently deleted account ${email}.`,
      deleteSuccessBulk: (count) => `Permanently deleted ${count} accounts.`,
      selfTag: '(You)',
      noUsers: 'No matching users found.',
      noLogs: 'No admin audit logs recorded yet.',
      loadingUsers: 'Loading users...',
      loadingLogs: 'Loading audit logs...',
      notAdminError:
        'This account is not authorized as a Toorex administrator.',
      networkError: 'Unable to reach backend server. Please try again.',
      modalPlanTitle: 'Change User Plan',
      modalPlanDesc: (email) =>
        `Select a new plan for ${email}. This action will be logged in Audit Logs.`,
      modalCreditTitle: 'Adjust Credit Wallet',
      modalCreditDesc: (email, bal, unlimited) =>
        unlimited
          ? `${email} is on UNLIMITED (exempt from credit deduction). You can still adjust stored balance if needed.`
          : `${email} currently has ${bal} credits. Every change is written to both credit_ledger and admin_audit_logs.`,
      modalQuotaTitle: 'Reset / Update Monthly Quota',
      modalQuotaDesc: (email, current) =>
        `${email} currently has ${current} uses this month. Enter 0 to reset or enter a custom count.`,
      modalLockTitle: 'Disable User Account',
      modalLockDesc: (email) =>
        `Are you sure you want to DISABLE ${email}? The user will be blocked from signing in and calling APIs immediately.`,
      modalUnlockTitle: 'Unlock User Account',
      modalUnlockDesc: (email) =>
        `Are you sure you want to RE-ENABLE ${email} so they can access Toorex again?`,
      updateSuccess: (email) => `Updated ${email} successfully.`,
      otpSentMsg: (masked, sandboxCode) =>
        sandboxCode
          ? `6-digit OTP dispatched to ${masked} (Sandbox OTP: ${sandboxCode}).`
          : `A 6-digit verification code was sent to ${masked}.`,
      showPw: 'Show',
      hidePw: 'Hide',
      monthSubtitle: (monthKey) =>
        `Active quota period: ${monthKey} • Live Cloud Run & Firestore`
    }
  };

  const $ = (id) => document.getElementById(id);

  function t() {
    return COPY[state.lang] || COPY.vi;
  }

  function detectLang() {
    try {
      const q = new URLSearchParams(window.location.search).get('lang');
      if (q === 'vi' || q === 'en') return q;
      const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
      if (saved === 'vi' || saved === 'en') return saved;
    } catch {
      // Ignore storage errors
    }
    return (navigator.language || 'vi').toLowerCase().startsWith('en')
      ? 'en'
      : 'vi';
  }

  function applyLanguage(lang) {
    state.lang = lang === 'en' ? 'en' : 'vi';
    document.documentElement.lang = state.lang;
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, state.lang);
    } catch {
      // Ignore storage errors
    }

    const titleEl = document.querySelector('title[data-vi][data-en]');
    if (titleEl) {
      document.title = titleEl.getAttribute(`data-${state.lang}`) || document.title;
    }

    document.querySelectorAll('[data-vi][data-en]').forEach((el) => {
      if (el.tagName === 'TITLE') return;
      const val = el.getAttribute(`data-${state.lang}`);
      if (val !== null) el.textContent = val;
    });

    const searchInput = $('users-search-input');
    if (searchInput) {
      const ph = searchInput.getAttribute(`data-placeholder-${state.lang}`);
      if (ph) searchInput.placeholder = ph;
    }

    const aiInput = $('admin-ai-input');
    if (aiInput) {
      const ph = aiInput.getAttribute(`data-placeholder-${state.lang}`);
      if (ph) aiInput.placeholder = ph;
    }

    document.querySelectorAll('.lang-btn[data-set-lang]').forEach((btn) => {
      const active = btn.getAttribute('data-set-lang') === state.lang;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const pwInput = $('admin-password-input');
    const pwToggle = $('toggle-password-btn');
    if (pwInput && pwToggle) {
      pwToggle.textContent =
        pwInput.type === 'password' ? t().showPw : t().hidePw;
    }

    if (state.token) {
      renderUsersTable();
      renderAuditTable();
      renderAlertsPanel();
      renderAiMessages();
    }
  }

  function setVisible(el, visible) {
    if (!el) return;
    const isVisible = Boolean(visible);
    el.hidden = !isVisible;
    el.style.display = isVisible ? '' : 'none';
    el.setAttribute('aria-hidden', String(!isVisible));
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

  function showOtpHint(msg) {
    setBannerMessage($('otp-hint-banner'), msg);
  }

  function showDashError(msg) {
    setBannerMessage($('dash-error'), msg);
  }

  let toastTimer = null;
  function showDashToast(msg) {
    const el = $('dash-toast');
    if (!el) return;
    if (toastTimer) {
      window.clearTimeout(toastTimer);
      toastTimer = null;
    }
    const text = typeof msg === 'string' ? msg.trim() : '';
    setBannerMessage(el, text);
    if (!text) return;
    toastTimer = window.setTimeout(() => {
      setBannerMessage(el, '');
      toastTimer = null;
    }, 4000);
  }

  async function apiRequest(path, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    };
    const authToken = options.token ?? state.token;
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }

    let res;
    try {
      res = await fetch(`${API_BASE}${path}`, {
        method: options.method || 'GET',
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined
      });
    } catch {
      const err = new Error(t().networkError);
      err.status = 0;
      throw err;
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg =
        state.lang === 'en' && data?.error?.messageEn
          ? data.error.messageEn
          : data?.error?.message || `HTTP ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      err.code = data?.error?.code || 'API_ERROR';
      throw err;
    }
    return data;
  }

  function clearAlertsPanel() {
    state.alertsReport = null;
    const card = $('admin-alerts-card');
    const badges = $('alerts-badges');
    const updatedAt = $('alerts-updated-at');
    const list = $('admin-alerts-list');
    if (badges) badges.replaceChildren();
    if (updatedAt) updatedAt.textContent = '';
    if (list) {
      list.replaceChildren();
      setVisible(list, false);
    }
    setVisible(card, false);
  }

  function setAuthStep(nextStep) {
    const step = AUTH_STEPS.has(nextStep) ? nextStep : 'credentials';
    state.step = step;
    if (document.body) {
      document.body.dataset.authStep = step;
    }

    const isAuthenticated = step === 'authenticated';
    setVisible($('admin-auth-view'), !isAuthenticated);
    setVisible($('admin-dashboard-view'), isAuthenticated);
    setVisible($('admin-user-pill'), isAuthenticated);
    setVisible($('admin-signout-btn'), isAuthenticated);

    setVisible($('admin-login-form'), step === 'credentials');
    setVisible($('admin-otp-form'), step === 'email_otp');
    setVisible($('admin-2fa-form'), step === 'totp_2fa');

    showAuthAlert('');
    if (step !== 'email_otp') {
      showOtpHint('');
    }
    if (!isAuthenticated) {
      showDashError('');
      showDashToast('');
      setAiDrawerOpen(false);
      clearAlertsPanel();
    }
  }

  function clearSession() {
    state.token = null;
    state.adminEmail = '';
    state.pendingOtpEmail = '';
    state.pending2faToken = '';
    state.pending2faEmail = '';
    state.selectedUids.clear();
    state.deleteModalTargets = [];
    state.aiMessages = [];
    clearAlertsPanel();
    setAiDrawerOpen(false);
    setVisible($('admin-delete-backdrop'), false);
    setVisible($('users-bulk-bar'), false);
    try {
      window.sessionStorage.removeItem(TOKEN_SESSION_KEY);
      window.sessionStorage.removeItem(EMAIL_SESSION_KEY);
    } catch {
      // Ignore storage errors
    }
    const emailEl = $('admin-user-email');
    if (emailEl) emailEl.textContent = '';
    setAuthStep('credentials');
  }

  async function enterAdminDashboard(token, email) {
    // Verify caller truly has admin permissions before showing dashboard
    const overview = await apiRequest('/api/admin/overview', { token });

    state.token = token;
    state.adminEmail = (email || '').trim().toLowerCase();
    try {
      window.sessionStorage.setItem(TOKEN_SESSION_KEY, token);
      window.sessionStorage.setItem(EMAIL_SESSION_KEY, state.adminEmail);
    } catch {
      // Ignore storage errors
    }

    $('admin-user-email').textContent = state.adminEmail;
    setAuthStep('authenticated');

    renderOverview(overview);
    await Promise.all([loadUsers(), loadAuditLogs(), loadAlerts()]);
  }

  function renderOverview(data) {
    $('kpi-total-users').textContent = String(data.totalUsers ?? 0);
    $('kpi-plan-free').textContent = `FREE: ${data.usersByPlan?.free ?? 0}`;
    $('kpi-plan-pro').textContent = `PRO: ${data.usersByPlan?.pro ?? 0}`;
    $('kpi-plan-unlimited').textContent = `UNLIMITED: ${data.usersByPlan?.unlimited ?? 0}`;

    const audio = data.usageByInputType?.audio ?? 0;
    const text = data.usageByInputType?.text ?? 0;
    const image = data.usageByInputType?.image ?? 0;
    const video = data.usageByInputType?.video ?? 0;

    $('kpi-total-gens').textContent = String(data.totalGenerations ?? audio + text + image + video);
    $('kpi-in-audio').textContent = `Audio: ${audio}`;
    $('kpi-in-text').textContent = `Text: ${text}`;
    $('kpi-media-gens').textContent = String(image + video);
    $('kpi-in-image').textContent = `Image: ${image}`;
    $('kpi-in-video').textContent = `Video: ${video}`;

    $('kpi-disabled-users').textContent = String(data.disabledUsers ?? 0);
    $('kpi-month-key').textContent = data.monthKey || '—';
    if (data.monthKey) {
      $('admin-month-subtitle').textContent = t().monthSubtitle(data.monthKey);
    }
  }

  function formatShortTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function renderAlertsPanel() {
    const card = $('admin-alerts-card');
    const titleEl = $('alerts-title');
    const badgesEl = $('alerts-badges');
    const updatedEl = $('alerts-updated-at');
    const listEl = $('admin-alerts-list');
    if (!card || !titleEl || !badgesEl || !updatedEl || !listEl) return;

    if (state.step !== 'authenticated' || !state.token || !state.alertsReport) {
      setVisible(card, false);
      return;
    }

    const report = state.alertsReport;
    const summary = report.summary || { critical: 0, warning: 0, info: 0 };
    const critical = Number(summary.critical || 0);
    const warning = Number(summary.warning || 0);
    const info = Number(summary.info || 0);
    const alerts = Array.isArray(report.alerts) ? report.alerts : [];
    const isEn = state.lang === 'en';
    const hasCriticalOrWarning = critical > 0 || warning > 0;

    card.classList.remove('is-nominal', 'is-warning', 'is-critical');
    badgesEl.replaceChildren();
    listEl.replaceChildren();

    const shortTime = formatShortTime(report.generatedAt);
    updatedEl.textContent = shortTime ? t().alertsUpdatedAt(shortTime) : '';

    if (!hasCriticalOrWarning) {
      card.classList.add('is-nominal');
      titleEl.textContent = t().alertsNominalTitle;
      if (info > 0) {
        badgesEl.appendChild(makePill(`Info: ${info}`, 'is-blue'));
      }
      setVisible(listEl, false);
      setVisible(card, true);
      return;
    }

    card.classList.add(critical > 0 ? 'is-critical' : 'is-warning');
    titleEl.textContent = t().alertsActiveTitle;

    if (critical > 0) {
      badgesEl.appendChild(makePill(`Critical: ${critical}`, 'is-red'));
    }
    if (warning > 0) {
      badgesEl.appendChild(makePill(`Warning: ${warning}`, 'is-amber'));
    }
    if (info > 0) {
      badgesEl.appendChild(makePill(`Info: ${info}`, 'is-blue'));
    }

    for (const alert of alerts.slice(0, 6)) {
      const row = document.createElement('div');
      row.className = 'alert-row';

      const main = document.createElement('div');
      main.className = 'alert-row-main';

      const sev = String(alert.severity || 'info').toLowerCase();
      const sevTone =
        sev === 'critical' ? 'is-red' : sev === 'warning' ? 'is-amber' : 'is-blue';
      main.appendChild(makePill(sev.toUpperCase(), sevTone));

      const body = document.createElement('div');
      body.className = 'alert-row-body';

      const rowTitle = document.createElement('div');
      rowTitle.className = 'alert-row-title';
      rowTitle.textContent = isEn
        ? alert.titleEn || alert.titleVi || alert.code
        : alert.titleVi || alert.titleEn || alert.code;

      const rowMsg = document.createElement('div');
      rowMsg.className = 'alert-row-msg';
      rowMsg.textContent = isEn
        ? alert.messageEn || alert.messageVi || ''
        : alert.messageVi || alert.messageEn || '';

      body.append(rowTitle, rowMsg);
      main.appendChild(body);
      row.appendChild(main);

      if (alert.windowLabel) {
        row.appendChild(makePill(String(alert.windowLabel), ''));
      }

      listEl.appendChild(row);
    }

    setVisible(listEl, alerts.length > 0);
    setVisible(card, true);
  }

  async function loadAlerts() {
    if (!state.token) return;
    try {
      const data = await apiRequest('/api/admin/alerts');
      state.alertsReport = data;
      renderAlertsPanel();
    } catch {
      // Keep dashboard operational even if alerts endpoint encounters transient failure
      if (!state.alertsReport) {
        clearAlertsPanel();
      }
    }
  }

  async function loadOverview() {
    const data = await apiRequest('/api/admin/overview');
    renderOverview(data);
  }

  async function loadUsers() {
    showDashError('');
    const params = new URLSearchParams();
    if (state.searchQuery.trim()) params.set('q', state.searchQuery.trim());
    if (state.planFilter) params.set('plan', state.planFilter);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const data = await apiRequest(`/api/admin/users${qs}`);
    state.users = Array.isArray(data.users) ? data.users : [];
    renderUsersTable();
  }

  async function loadAuditLogs() {
    const data = await apiRequest('/api/admin/audit-logs?limit=50');
    state.auditLogs = Array.isArray(data.items) ? data.items : [];
    renderAuditTable();
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(state.lang === 'en' ? 'en-AU' : 'vi-VN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function formatCompactDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} • ${hh}:${min}`;
  }

  function makePill(text, toneClass, titleText) {
    const span = document.createElement('span');
    span.className = `mini-pill${toneClass ? ` ${toneClass}` : ''}`;
    span.textContent = text;
    if (titleText) {
      span.title = titleText;
    }
    return span;
  }

  function formatUsd(val) {
    const num = Number(val || 0);
    if (!Number.isFinite(num) || num <= 0) return '$0.00';
    return `$${num < 0.01 ? num.toFixed(4) : num.toFixed(2)}`;
  }

  function buildBudgetSummaryText(user) {
    const isEn = state.lang === 'en';
    const spend = Number(user.periodSpendUsd ?? 0);
    const isUnlimited = Boolean(user.isUnlimited || user.plan === 'unlimited');
    const hasCap =
      user.periodCostCapUsd !== null && user.periodCostCapUsd !== undefined;
    if (!hasCap) {
      if (isUnlimited) {
        return {
          tone: '',
          text: isEn
            ? `Current cycle spend: ${formatUsd(spend)} USD • Hard cap: Unlimited (exempt)`
            : `Chi phí chu kỳ hiện tại: ${formatUsd(spend)} USD • Trần chi phí: Không giới hạn (miễn trừ)`
        };
      }
      return {
        tone: '',
        text: isEn
          ? `Current cycle spend: ${formatUsd(spend)} USD • Hard cap: — (controlled by FREE credit balance)`
          : `Chi phí chu kỳ hiện tại: ${formatUsd(spend)} USD • Trần chi phí: — (kiểm soát theo số dư Credit FREE)`
      };
    }
    const cap = Number(user.periodCostCapUsd);
    const pct =
      user.periodCostUsagePercent !== null &&
      user.periodCostUsagePercent !== undefined
        ? Number(user.periodCostUsagePercent)
        : cap > 0
          ? Math.round((spend / cap) * 1000) / 10
          : 100;
    const tone = pct >= 100 ? 'is-danger' : pct >= 80 ? 'is-warn' : '';
    const warnSuffix =
      pct >= 100
        ? isEn
          ? ' — HARD CAP REACHED (402 blocked)'
          : ' — ĐÃ CHẠM TRẦN CỨNG (đang chặn 402)'
        : pct >= 80
          ? isEn
            ? ' — Warning: ≥80% of monthly cap used'
            : ' — Cảnh báo: Đã dùng ≥80% ngân sách kỳ'
          : '';
    return {
      tone,
      text: isEn
        ? `Cycle budget: ${formatUsd(spend)} / ${formatUsd(cap)} USD (${pct.toFixed(1)}%)${warnSuffix}`
        : `Ngân sách chu kỳ: ${formatUsd(spend)} / ${formatUsd(cap)} USD (${pct.toFixed(1)}%)${warnSuffix}`
    };
  }

  function isSelfUser(user) {
    return (
      Boolean(user?.email) &&
      user.email.toLowerCase() === state.adminEmail.toLowerCase()
    );
  }

  function syncSelectionUi() {
    const visibleUids = new Set(
      state.users.filter((u) => !isSelfUser(u)).map((u) => u.uid)
    );
    for (const uid of Array.from(state.selectedUids)) {
      if (!visibleUids.has(uid)) {
        state.selectedUids.delete(uid);
      }
    }

    const selectableUsers = state.users.filter((u) => !isSelfUser(u));
    const selectedCount = state.selectedUids.size;

    const selectAllEl = $('users-select-all');
    if (selectAllEl) {
      selectAllEl.disabled = selectableUsers.length === 0;
      selectAllEl.checked =
        selectableUsers.length > 0 && selectedCount === selectableUsers.length;
      selectAllEl.indeterminate =
        selectedCount > 0 && selectedCount < selectableUsers.length;
    }

    const bulkBar = $('users-bulk-bar');
    const bulkCount = $('users-bulk-count');
    const bulkDeleteBtn = $('users-bulk-delete-btn');
    if (bulkCount) {
      bulkCount.textContent = t().bulkSelectedCount(selectedCount);
    }
    if (bulkDeleteBtn) {
      bulkDeleteBtn.textContent = t().bulkDeleteBtn(selectedCount);
      bulkDeleteBtn.disabled = selectedCount === 0;
    }
    setVisible(bulkBar, selectedCount >= 1);
  }

  function clearSelectedUsers() {
    state.selectedUids.clear();
    renderUsersTable();
  }

  function updateDeleteConfirmButtonState() {
    const input = $('delete-confirm-input');
    const confirmBtn = $('delete-modal-confirm-btn');
    if (!input || !confirmBtn) return;
    const hasProtected = state.deleteModalTargets.some((u) =>
      Boolean(u.isProtectedAdmin || isSelfUser(u))
    );
    const typedDelete = input.value.trim() === 'DELETE';
    confirmBtn.disabled =
      state.deleteModalTargets.length === 0 || hasProtected || !typedDelete;
  }

  function renderDeleteModalContent() {
    const targets = state.deleteModalTargets;
    const titleEl = $('delete-modal-title');
    const descEl = $('delete-modal-desc');
    const listEl = $('delete-modal-list');
    const warnEl = $('delete-modal-protected-warn');
    if (!titleEl || !descEl || !listEl || !warnEl) return;

    titleEl.textContent =
      targets.length <= 1
        ? t().deleteModalTitleSingle
        : t().deleteModalTitleBulk(targets.length);
    descEl.textContent =
      targets.length <= 1
        ? t().deleteModalDescSingle
        : t().deleteModalDescBulk(targets.length);

    listEl.replaceChildren();
    const protectedUsers = [];
    for (const u of targets) {
      const isProtected = Boolean(u.isProtectedAdmin || isSelfUser(u));
      if (isProtected) protectedUsers.push(u);

      const item = document.createElement('div');
      item.className = `delete-target-item${isProtected ? ' is-protected' : ''}`;

      const info = document.createElement('div');
      info.className = 'delete-target-info';
      const emailEl = document.createElement('div');
      emailEl.className = 'delete-target-email';
      emailEl.textContent = u.email;
      const uidEl = document.createElement('div');
      uidEl.className = 'delete-target-uid';
      uidEl.textContent = u.uid;
      info.append(emailEl, uidEl);
      item.appendChild(info);

      if (isProtected) {
        item.appendChild(makePill(t().protectedBadge, 'is-amber'));
      }
      listEl.appendChild(item);
    }

    warnEl.replaceChildren();
    if (protectedUsers.length > 0) {
      const warnText = document.createElement('div');
      warnText.textContent = t().deleteProtectedWarn(
        protectedUsers.map((u) => u.email).join(', ')
      );
      warnEl.appendChild(warnText);

      const remaining = targets.filter(
        (u) => !(u.isProtectedAdmin || isSelfUser(u))
      );
      if (remaining.length > 0) {
        const excludeBtn = document.createElement('button');
        excludeBtn.type = 'button';
        excludeBtn.className = 'btn-outline btn-sm';
        excludeBtn.textContent = t().removeProtectedBtn;
        excludeBtn.addEventListener('click', () => {
          for (const pu of protectedUsers) {
            state.selectedUids.delete(pu.uid);
          }
          state.deleteModalTargets = remaining;
          syncSelectionUi();
          renderDeleteModalContent();
        });
        warnEl.appendChild(excludeBtn);
      }
      setVisible(warnEl, true);
    } else {
      setVisible(warnEl, false);
    }

    updateDeleteConfirmButtonState();
  }

  function openDeleteModal(users) {
    const clean = Array.isArray(users) ? users.filter(Boolean) : [];
    if (!clean.length) return;
    state.deleteModalTargets = clean;
    const input = $('delete-confirm-input');
    if (input) input.value = '';
    renderDeleteModalContent();
    setVisible($('admin-delete-backdrop'), true);
    if (input) input.focus();
  }

  function closeDeleteModal() {
    state.deleteModalTargets = [];
    const input = $('delete-confirm-input');
    if (input) input.value = '';
    setVisible($('admin-delete-backdrop'), false);
  }

  async function submitDeleteModal() {
    const targets = state.deleteModalTargets.slice();
    if (!targets.length) return;
    const confirmInput = $('delete-confirm-input');
    if (!confirmInput || confirmInput.value.trim() !== 'DELETE') return;

    const confirmBtn = $('delete-modal-confirm-btn');
    confirmBtn.disabled = true;
    showDashError('');

    try {
      if (targets.length === 1) {
        const target = targets[0];
        await apiRequest(`/api/admin/users/${encodeURIComponent(target.uid)}`, {
          method: 'DELETE'
        });
        state.selectedUids.delete(target.uid);
        closeDeleteModal();
        showDashToast(t().deleteSuccessSingle(target.email));
      } else {
        const uids = targets.map((u) => u.uid);
        const resp = await apiRequest('/api/admin/users/bulk-delete', {
          method: 'POST',
          body: { uids, confirmText: 'DELETE' }
        });
        for (const uid of uids) {
          state.selectedUids.delete(uid);
        }
        closeDeleteModal();
        showDashToast(t().deleteSuccessBulk(resp.deletedCount ?? uids.length));
      }
      await Promise.all([loadOverview(), loadUsers(), loadAuditLogs(), loadAlerts()]);
    } catch (err) {
      closeDeleteModal();
      showDashError(err.message || t().networkError);
    } finally {
      updateDeleteConfirmButtonState();
    }
  }

  function renderUsersTable() {
    const tbody = $('users-table-body');
    if (!tbody) return;
    tbody.replaceChildren();

    if (!state.users.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.className = 'empty-state';
      td.textContent = t().noUsers;
      tr.appendChild(td);
      tbody.appendChild(tr);
      syncSelectionUi();
      return;
    }

    for (const user of state.users) {
      const tr = document.createElement('tr');
      const isSelf = isSelfUser(user);
      const isUnlimited = Boolean(user.isUnlimited || user.plan === 'unlimited');

      // 1. User col: Selection checkbox + Email (bold) + UID (muted) + Created date (dd/MM/yyyy • HH:mm)
      const tdUser = document.createElement('td');
      const userRow = document.createElement('div');
      userRow.className = 'user-cell-row';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'row-select-checkbox';
      checkbox.setAttribute('aria-label', user.email);
      if (isSelf) {
        checkbox.disabled = true;
        checkbox.checked = false;
        checkbox.title = t().selfCheckboxTitle;
      } else {
        checkbox.checked = state.selectedUids.has(user.uid);
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) {
            state.selectedUids.add(user.uid);
          } else {
            state.selectedUids.delete(user.uid);
          }
          syncSelectionUi();
        });
      }

      const userWrap = document.createElement('div');
      userWrap.className = 'user-cell';

      const emailDiv = document.createElement('div');
      emailDiv.className = 'user-email-cell';
      emailDiv.textContent = isSelf ? `${user.email} ${t().selfTag}` : user.email;

      const uidDiv = document.createElement('div');
      uidDiv.className = 'user-uid-cell';
      uidDiv.textContent = user.uid;

      const createdDiv = document.createElement('div');
      createdDiv.className = 'user-created-cell';
      createdDiv.textContent = formatCompactDate(user.createdAt);

      userWrap.append(emailDiv, uidDiv, createdDiv);
      userRow.append(checkbox, userWrap);
      tdUser.appendChild(userRow);

      // 2. Plan & Status col: Plan pill + Status pill (● Hoạt động / ● Đã khóa)
      const tdPlanStatus = document.createElement('td');
      const planStatusWrap = document.createElement('div');
      planStatusWrap.className = 'plan-status-cell';

      const planTone =
        user.plan === 'unlimited'
          ? 'is-amber'
          : user.plan === 'pro'
            ? 'is-blue'
            : '';
      planStatusWrap.appendChild(
        makePill(String(user.plan || 'free').toUpperCase(), planTone)
      );
      planStatusWrap.appendChild(
        makePill(
          user.disabled ? t().disabledPill : t().activePill,
          user.disabled ? 'is-red' : 'is-green'
        )
      );
      tdPlanStatus.appendChild(planStatusWrap);

      // 3. Credits & Period Cost col:
      //    Line 1: Credit balance (15 / 15 or ∞)
      //    Line 2: Period spend / cap ($0.00 / — for FREE, $spend / $cap for PRO with ≥80% amber & 100% red)
      //    Line 3: Legacy mobile quota (Quota cũ: 0/2)
      const tdCreditCost = document.createElement('td');
      const creditCostWrap = document.createElement('div');
      creditCostWrap.className = 'credit-cost-cell';

      const creditLine = document.createElement('div');
      creditLine.className = 'credit-balance-line';
      if (isUnlimited) {
        creditLine.appendChild(makePill('∞', 'is-amber'));
      } else {
        const bal = Number(user.creditBalance ?? 0);
        const allow = Number(
          user.monthlyCreditAllowance ??
            user.creditMonthlyAllowance ??
            (user.plan === 'pro' ? 250 : 15)
        );
        const tone = bal <= 0 ? 'is-red' : bal <= 3 ? 'is-amber' : 'is-blue';
        creditLine.appendChild(makePill(`${bal} / ${allow}`, tone));
      }

      const costLine = document.createElement('div');
      costLine.className = 'period-cost-line';
      const spend = Number(user.periodSpendUsd ?? 0);
      const hasCap =
        user.periodCostCapUsd !== null && user.periodCostCapUsd !== undefined;
      if (hasCap) {
        const cap = Number(user.periodCostCapUsd);
        const pct =
          user.periodCostUsagePercent !== null &&
          user.periodCostUsagePercent !== undefined
            ? Number(user.periodCostUsagePercent)
            : cap > 0
              ? Math.round((spend / cap) * 1000) / 10
              : 100;
        const pctStr = `${Math.round(pct)}%`;
        if (pct >= 100) {
          costLine.classList.add('is-danger');
          costLine.textContent = `${formatUsd(spend)} / ${formatUsd(cap)} • ${pctStr}`;
          costLine.title =
            state.lang === 'en'
              ? 'Hard cost cap reached (402 blocked)'
              : 'Đã chạm trần chi phí cứng (chặn 402)';
        } else if (pct >= 80) {
          costLine.classList.add('is-warn');
          costLine.textContent = `${formatUsd(spend)} / ${formatUsd(cap)} • ${pctStr}`;
          costLine.title =
            state.lang === 'en'
              ? 'Warning: ≥80% of monthly cost cap used'
              : 'Cảnh báo: Đã dùng ≥80% trần chi phí kỳ';
        } else {
          costLine.textContent = `${formatUsd(spend)} / ${formatUsd(cap)} (${pctStr})`;
        }
      } else if (isUnlimited) {
        costLine.textContent = `${formatUsd(spend)} / ∞`;
      } else {
        costLine.textContent = `${formatUsd(spend)} / —`;
      }

      const legacyQuotaLine = document.createElement('div');
      legacyQuotaLine.className = 'legacy-quota-line';
      const limitLabel =
        user.plan === 'unlimited' ? '∞' : String(user.quotaLimit ?? '—');
      legacyQuotaLine.textContent = t().legacyQuotaLabel(
        user.usageCount ?? 0,
        limitLabel
      );
      legacyQuotaLine.title = t().legacyQuotaTitle;

      creditCostWrap.append(creditLine, costLine, legacyQuotaLine);
      tdCreditCost.appendChild(creditCostWrap);

      // 4. Security col: 2 short nowrap pills (Chưa XM / Đã XM with full hover + 2FA Tắt / 2FA Bật)
      const tdSec = document.createElement('td');
      const secWrap = document.createElement('div');
      secWrap.className = 'security-pills-cell';
      secWrap.appendChild(
        makePill(
          user.verified ? t().verifiedShort : t().unverifiedShort,
          user.verified ? 'is-green' : '',
          user.verified ? t().verified : t().unverified
        )
      );
      secWrap.appendChild(
        makePill(
          user.twoFactorEnabled ? t().twoFaOn : t().twoFaOff,
          user.twoFactorEnabled ? 'is-blue' : ''
        )
      );
      tdSec.appendChild(secWrap);

      // 5. Actions col: compact 2x2 grid (Đổi gói | Credit, Quota | Khóa/Mở) + Delete button (hidden for self)
      const tdActions = document.createElement('td');
      tdActions.className = 'col-actions';
      const actWrap = document.createElement('div');
      actWrap.className = 'row-actions';

      const planBtn = document.createElement('button');
      planBtn.type = 'button';
      planBtn.className = 'btn-primary-soft';
      planBtn.textContent = t().changePlan;
      planBtn.addEventListener('click', () => openActionModal('plan', user));

      const creditBtn = document.createElement('button');
      creditBtn.type = 'button';
      creditBtn.className = 'btn-amber-soft';
      creditBtn.textContent = t().adjustCredit;
      creditBtn.addEventListener('click', () => openActionModal('credit', user));

      const quotaBtn = document.createElement('button');
      quotaBtn.type = 'button';
      quotaBtn.className = 'btn-primary-soft';
      quotaBtn.textContent = t().resetQuota;
      quotaBtn.addEventListener('click', () => openActionModal('quota', user));

      const lockBtn = document.createElement('button');
      lockBtn.type = 'button';
      lockBtn.className = user.disabled ? 'btn-success-soft' : 'btn-danger-soft';
      lockBtn.textContent = user.disabled ? t().unlock : t().lock;
      if (isSelf && !user.disabled) {
        lockBtn.disabled = true;
      } else {
        lockBtn.addEventListener('click', () =>
          openActionModal(user.disabled ? 'unlock' : 'lock', user)
        );
      }

      actWrap.append(planBtn, creditBtn, quotaBtn, lockBtn);

      if (!isSelf) {
        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'btn-danger-soft row-delete-btn';
        deleteBtn.textContent = t().deleteUser;
        deleteBtn.addEventListener('click', () => openDeleteModal([user]));
        actWrap.appendChild(deleteBtn);
      }

      tdActions.appendChild(actWrap);

      tr.append(tdUser, tdPlanStatus, tdCreditCost, tdSec, tdActions);
      tbody.appendChild(tr);
    }

    syncSelectionUi();
  }

  function renderAuditTable() {
    const tbody = $('audit-table-body');
    if (!tbody) return;
    tbody.replaceChildren();

    if (!state.auditLogs.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 4;
      td.className = 'empty-state';
      td.textContent = t().noLogs;
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (const log of state.auditLogs) {
      const tr = document.createElement('tr');

      const tdTime = document.createElement('td');
      tdTime.textContent = formatDate(log.createdAt);

      const tdAdmin = document.createElement('td');
      const adminDiv = document.createElement('div');
      adminDiv.textContent = log.adminEmail || '—';
      tdAdmin.appendChild(adminDiv);
      if (log.source === 'admin_ai_assistant') {
        tdAdmin.appendChild(makePill('Admin AI', 'is-amber'));
      }

      const tdTarget = document.createElement('td');
      const targetEmail = document.createElement('div');
      targetEmail.className = 'user-email-cell';
      targetEmail.textContent = log.targetEmail || '—';
      const targetUid = document.createElement('div');
      targetUid.className = 'user-uid-cell';
      targetUid.textContent = log.targetUid || '';
      tdTarget.append(targetEmail, targetUid);

      const tdChanges = document.createElement('td');
      const code = document.createElement('code');
      code.className = 'audit-changes-code';
      code.textContent = JSON.stringify(log.changes || {});
      tdChanges.appendChild(code);

      tr.append(tdTime, tdAdmin, tdTarget, tdChanges);
      tbody.appendChild(tr);
    }
  }

  function syncCreditModalAmountVisibility() {
    const action = $('modal-credit-action')?.value || 'add';
    setVisible($('modal-credit-amount-wrap'), action !== 'reset');
  }

  function openActionModal(kind, user) {
    state.modalAction = { kind, user };
    setVisible($('modal-plan-wrap'), kind === 'plan');
    setVisible($('modal-quota-wrap'), kind === 'quota');
    setVisible($('modal-credit-wrap'), kind === 'credit');

    const budgetBox = $('modal-budget-box');
    const showBudget = kind === 'credit' || kind === 'quota';
    if (budgetBox) {
      if (showBudget) {
        const info = buildBudgetSummaryText(user);
        budgetBox.textContent = info.text;
        budgetBox.className = `modal-budget-box${info.tone ? ` ${info.tone}` : ''}`;
        setVisible(budgetBox, true);
      } else {
        budgetBox.textContent = '';
        setVisible(budgetBox, false);
      }
    }

    if (kind === 'plan') {
      $('modal-title').textContent = t().modalPlanTitle;
      $('modal-desc').textContent = t().modalPlanDesc(user.email);
      $('modal-plan-select').value = user.storedPlan || user.plan || 'free';
    } else if (kind === 'credit') {
      $('modal-title').textContent = t().modalCreditTitle;
      $('modal-desc').textContent = t().modalCreditDesc(
        user.email,
        Number(user.creditBalance ?? 0),
        Boolean(user.isUnlimited || user.plan === 'unlimited')
      );
      $('modal-credit-action').value = 'add';
      $('modal-credit-amount').value = '15';
      $('modal-credit-note').value = '';
      syncCreditModalAmountVisibility();
    } else if (kind === 'quota') {
      $('modal-title').textContent = t().modalQuotaTitle;
      $('modal-desc').textContent = t().modalQuotaDesc(
        user.email,
        user.usageCount ?? 0
      );
      $('modal-quota-input').value = '0';
    } else if (kind === 'lock') {
      $('modal-title').textContent = t().modalLockTitle;
      $('modal-desc').textContent = t().modalLockDesc(user.email);
    } else if (kind === 'unlock') {
      $('modal-title').textContent = t().modalUnlockTitle;
      $('modal-desc').textContent = t().modalUnlockDesc(user.email);
    }

    setVisible($('admin-modal-backdrop'), true);
  }

  function closeActionModal() {
    state.modalAction = null;
    setVisible($('admin-modal-backdrop'), false);
  }

  async function submitActionModal() {
    if (!state.modalAction) return;
    const { kind, user } = state.modalAction;
    const confirmBtn = $('modal-confirm-btn');
    confirmBtn.disabled = true;
    showDashError('');

    try {
      let payload = {};
      if (kind === 'plan') {
        payload = { plan: $('modal-plan-select').value };
      } else if (kind === 'credit') {
        const creditAction = $('modal-credit-action').value;
        const creditAmount = Math.max(
          0,
          Math.floor(Number($('modal-credit-amount').value) || 0)
        );
        const creditNote = ($('modal-credit-note').value || '').trim();
        payload = {
          creditAction,
          ...(creditAction !== 'reset' ? { creditAmount } : {}),
          ...(creditNote ? { creditNote } : {})
        };
      } else if (kind === 'quota') {
        const val = Math.max(0, Math.floor(Number($('modal-quota-input').value) || 0));
        payload = val === 0 ? { resetQuota: true, quotaUsedCount: 0 } : { quotaUsedCount: val };
      } else if (kind === 'lock') {
        payload = { disabled: true };
      } else if (kind === 'unlock') {
        payload = { disabled: false };
      }

      await apiRequest(`/api/admin/users/${encodeURIComponent(user.uid)}`, {
        method: 'PATCH',
        body: payload
      });

      closeActionModal();
      showDashToast(t().updateSuccess(user.email));
      await Promise.all([loadOverview(), loadUsers(), loadAuditLogs(), loadAlerts()]);
    } catch (err) {
      closeActionModal();
      showDashError(err.message || t().networkError);
    } finally {
      confirmBtn.disabled = false;
    }
  }

  function bindEvents() {
    document.querySelectorAll('.lang-btn[data-set-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyLanguage(btn.getAttribute('data-set-lang'));
      });
    });

    $('toggle-password-btn').addEventListener('click', () => {
      const pw = $('admin-password-input');
      const nextType = pw.type === 'password' ? 'text' : 'password';
      pw.type = nextType;
      $('toggle-password-btn').textContent =
        nextType === 'password' ? t().showPw : t().hidePw;
    });

    // Step 1 (credentials): Email + Password
    $('admin-login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      showAuthAlert('');
      const email = $('admin-email-input').value.trim();
      const password = $('admin-password-input').value;
      const btn = $('admin-login-submit');
      btn.disabled = true;

      try {
        const resp = await apiRequest('/api/auth/login', {
          method: 'POST',
          token: '',
          body: { email, password }
        });

        if (resp.verificationRequired) {
          state.pendingOtpEmail = resp.email || email;
          $('admin-otp-input').value = '';
          setAuthStep('email_otp');
          showOtpHint(
            t().otpSentMsg(
              resp.maskedEmail || state.pendingOtpEmail,
              resp.sandboxOtpCode
            )
          );
          return;
        }

        if (resp.requiresTwoFactor || resp.twoFactor?.enabled) {
          state.pending2faToken = resp.token;
          state.pending2faEmail = resp.user?.email || email;
          $('admin-2fa-input').value = '';
          setAuthStep('totp_2fa');
          return;
        }

        await enterAdminDashboard(resp.token, resp.user?.email || email);
      } catch (err) {
        if (err.status === 403 && err.code === 'FORBIDDEN') {
          showAuthAlert(t().notAdminError);
        } else {
          showAuthAlert(err.message || t().networkError);
        }
      } finally {
        btn.disabled = false;
      }
    });

    // Step 2a (email_otp): Verify email OTP
    $('admin-otp-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      showAuthAlert('');
      const code = $('admin-otp-input').value.trim();
      const btn = $('admin-otp-submit');
      btn.disabled = true;

      try {
        const resp = await apiRequest('/api/auth/email/verify-otp', {
          method: 'POST',
          token: '',
          body: { email: state.pendingOtpEmail, code }
        });

        if (resp.requiresTwoFactor || resp.twoFactor?.enabled) {
          state.pending2faToken = resp.token;
          state.pending2faEmail = resp.user?.email || state.pendingOtpEmail;
          $('admin-2fa-input').value = '';
          setAuthStep('totp_2fa');
          return;
        }

        await enterAdminDashboard(
          resp.token,
          resp.user?.email || state.pendingOtpEmail
        );
      } catch (err) {
        if (err.status === 403 && err.code === 'FORBIDDEN') {
          showAuthAlert(t().notAdminError);
        } else {
          showAuthAlert(err.message || t().networkError);
        }
      } finally {
        btn.disabled = false;
      }
    });

    $('admin-otp-back').addEventListener('click', () => {
      state.pendingOtpEmail = '';
      setAuthStep('credentials');
    });

    // Step 2b (totp_2fa): Verify 2FA TOTP / Recovery Code
    $('admin-2fa-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      showAuthAlert('');
      const code = $('admin-2fa-input').value.trim();
      const btn = $('admin-2fa-submit');
      btn.disabled = true;

      try {
        await apiRequest('/api/auth/2fa/challenge', {
          method: 'POST',
          token: state.pending2faToken,
          body: { code }
        });
        await enterAdminDashboard(state.pending2faToken, state.pending2faEmail);
      } catch (err) {
        if (err.status === 403 && err.code === 'FORBIDDEN') {
          showAuthAlert(t().notAdminError);
          state.pending2faToken = '';
        } else {
          showAuthAlert(err.message || t().networkError);
        }
      } finally {
        btn.disabled = false;
      }
    });

    $('admin-2fa-back').addEventListener('click', () => {
      state.pending2faToken = '';
      state.pending2faEmail = '';
      setAuthStep('credentials');
    });

    // Sign out
    $('admin-signout-btn').addEventListener('click', clearSession);

    // Refresh all
    $('admin-refresh-btn').addEventListener('click', async () => {
      showDashError('');
      try {
        await Promise.all([loadOverview(), loadUsers(), loadAuditLogs(), loadAlerts()]);
      } catch (err) {
        if (err.status === 401 || err.status === 403) {
          clearSession();
          showAuthAlert(err.message);
        } else {
          showDashError(err.message || t().networkError);
        }
      }
    });

    $('audit-refresh-btn').addEventListener('click', async () => {
      showDashError('');
      try {
        await loadAuditLogs();
      } catch (err) {
        showDashError(err.message || t().networkError);
      }
    });

    // Anomaly Alerts controls
    $('alerts-refresh-btn').addEventListener('click', async () => {
      const btn = $('alerts-refresh-btn');
      if (btn) btn.disabled = true;
      try {
        await loadAlerts();
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    $('alerts-ask-ai-btn').addEventListener('click', () => {
      if (!state.token || state.step !== 'authenticated') return;
      setAiDrawerOpen(true);
      if (!state.aiBusy) {
        void sendAiMessage(t().alertsAskAiPrompt);
      }
    });

    // Tabs
    document.querySelectorAll('.admin-tab-btn[data-admin-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.getAttribute('data-admin-tab');
        state.activeTab = nextTab;
        document
          .querySelectorAll('.admin-tab-btn[data-admin-tab]')
          .forEach((b) => {
            const active = b === btn;
            b.classList.toggle('is-active', active);
            b.setAttribute('aria-selected', String(active));
          });
        setVisible($('tab-users-panel'), nextTab === 'users');
        setVisible($('tab-audit-panel'), nextTab === 'audit');
        if (nextTab === 'audit') {
          void loadAuditLogs().catch((err) => showDashError(err.message));
        }
      });
    });

    // Search debounce
    let searchTimer = null;
    $('users-search-input').addEventListener('input', (e) => {
      state.searchQuery = e.target.value || '';
      if (searchTimer) window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(() => {
        void loadUsers().catch((err) => showDashError(err.message));
      }, 220);
    });

    // Plan filter pills
    document.querySelectorAll('.filter-pill[data-plan-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.planFilter = btn.getAttribute('data-plan-filter') || '';
        document
          .querySelectorAll('.filter-pill[data-plan-filter]')
          .forEach((b) => b.classList.toggle('is-active', b === btn));
        void loadUsers().catch((err) => showDashError(err.message));
      });
    });

    // Modal controls
    $('modal-credit-action').addEventListener('change', syncCreditModalAmountVisibility);
    $('modal-cancel-btn').addEventListener('click', closeActionModal);
    $('admin-modal-backdrop').addEventListener('click', (e) => {
      if (e.target === $('admin-modal-backdrop')) {
        closeActionModal();
      }
    });
    $('modal-confirm-btn').addEventListener('click', () => {
      void submitActionModal();
    });

    // Selection & Bulk Delete controls
    $('users-select-all').addEventListener('change', (e) => {
      const checked = Boolean(e.target.checked);
      state.selectedUids.clear();
      if (checked) {
        for (const u of state.users) {
          if (!isSelfUser(u)) {
            state.selectedUids.add(u.uid);
          }
        }
      }
      renderUsersTable();
    });
    $('users-bulk-clear-btn').addEventListener('click', clearSelectedUsers);
    $('users-bulk-delete-btn').addEventListener('click', () => {
      const selected = state.users.filter(
        (u) => !isSelfUser(u) && state.selectedUids.has(u.uid)
      );
      if (selected.length > 0) {
        openDeleteModal(selected);
      }
    });

    // Delete Confirmation Modal controls
    $('delete-confirm-input').addEventListener('input', updateDeleteConfirmButtonState);
    $('delete-modal-cancel-btn').addEventListener('click', closeDeleteModal);
    $('admin-delete-backdrop').addEventListener('click', (e) => {
      if (e.target === $('admin-delete-backdrop')) {
        closeDeleteModal();
      }
    });
    $('delete-modal-confirm-btn').addEventListener('click', () => {
      void submitDeleteModal();
    });

    // Admin AI Assistant Drawer controls
    $('admin-ai-toggle-btn').addEventListener('click', () => {
      setAiDrawerOpen(true);
    });
    $('admin-ai-close-btn').addEventListener('click', () => {
      setAiDrawerOpen(false);
    });
    $('admin-ai-drawer').addEventListener('click', (e) => {
      if (e.target === $('admin-ai-drawer')) {
        setAiDrawerOpen(false);
      }
    });
    $('admin-ai-clear-btn').addEventListener('click', () => {
      state.aiMessages = [];
      renderAiMessages();
    });
    document.querySelectorAll('.ai-chip-btn').forEach((chip) => {
      chip.addEventListener('click', () => {
        const sendPrompt = chip.getAttribute(`data-ai-prompt-${state.lang}`);
        const prefill = chip.getAttribute(`data-ai-prefill-${state.lang}`);
        if (sendPrompt) {
          void sendAiMessage(sendPrompt);
        } else if (prefill) {
          const input = $('admin-ai-input');
          if (input) {
            input.value = prefill;
            input.focus();
          }
        }
      });
    });
    $('admin-ai-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $('admin-ai-input');
      const text = (input?.value || '').trim();
      if (!text || state.aiBusy) return;
      input.value = '';
      void sendAiMessage(text);
    });
  }

  /* ==========================================================================
     Admin AI Assistant (Vertex AI Function Calling + Human-in-the-Loop)
     ========================================================================== */

  function setAiDrawerOpen(open) {
    const canOpen = Boolean(open) && state.step === 'authenticated' && Boolean(state.token);
    state.aiOpen = canOpen;
    setVisible($('admin-ai-drawer'), canOpen);
    if (canOpen) {
      renderAiMessages();
      const input = $('admin-ai-input');
      if (input) input.focus();
    }
  }

  function renderAiMessages() {
    const feed = $('admin-ai-messages');
    if (!feed) return;
    feed.replaceChildren();

    const isEn = state.lang === 'en';
    if (!state.aiMessages.length) {
      const welcome = document.createElement('div');
      welcome.className = 'ai-msg is-assistant';
      const bubble = document.createElement('div');
      bubble.className = 'ai-bubble';
      bubble.textContent = isEn
        ? 'Hello Admin! Ask me for live platform stats, user credit ledgers, PRO accounts ≥80% of their hard cost cap, or recent audit logs.\n\nFor any write action (changing plan, adding/subtracting credits, locking accounts, adjusting cost caps), I will always show an Approval Card for you to confirm first.'
        : 'Xin chào Quản trị viên! Bạn có thể hỏi thống kê tổng quan, tra cứu số dư credit / sổ cái, liệt kê tài khoản PRO chạm ≥80% trần chi phí, hoặc xem nhật ký kiểm soát.\n\nMọi lệnh Ghi (đổi gói, cộng/trừ credit, khóa tài khoản, đổi trần chi phí) sẽ luôn hiển thị thẻ Xác nhận để bạn duyệt trước khi thực thi.';
      welcome.appendChild(bubble);
      feed.appendChild(welcome);
      return;
    }

    for (const msg of state.aiMessages) {
      const wrap = document.createElement('div');
      wrap.className = `ai-msg ${msg.role === 'user' ? 'is-user' : 'is-assistant'}`;

      const bubble = document.createElement('div');
      bubble.className = 'ai-bubble';
      bubble.textContent = msg.content;
      wrap.appendChild(bubble);

      if (Array.isArray(msg.toolsUsed) && msg.toolsUsed.length > 0) {
        const toolsRow = document.createElement('div');
        toolsRow.className = 'ai-tools-row';
        for (const toolName of msg.toolsUsed) {
          toolsRow.appendChild(makePill(toolName, 'is-blue'));
        }
        wrap.appendChild(toolsRow);
      }

      if (msg.pendingAction) {
        const act = msg.pendingAction;
        const card = document.createElement('div');
        card.className = `ai-confirm-card${act.riskLevel === 'high' ? ' is-high' : ''}`;

        const head = document.createElement('div');
        head.className = 'ai-confirm-head';
        const title = document.createElement('span');
        title.className = 'ai-confirm-title';
        title.textContent = isEn
          ? 'Pending Write Confirmation'
          : 'Xác nhận thực thi lệnh Ghi';
        const riskTone =
          act.riskLevel === 'high'
            ? 'is-red'
            : act.riskLevel === 'medium'
              ? 'is-amber'
              : 'is-blue';
        head.append(
          title,
          makePill(
            `${act.targetEmail} • ${String(act.riskLevel || 'medium').toUpperCase()}`,
            riskTone
          )
        );

        const summary = document.createElement('div');
        summary.className = 'ai-confirm-summary';
        summary.textContent = isEn ? act.impactSummaryEn : act.impactSummaryVi;

        card.append(head, summary);

        const warnings = isEn ? act.riskWarningsEn || [] : act.riskWarningsVi || [];
        for (const w of warnings) {
          const warnEl = document.createElement('div');
          warnEl.className = 'ai-confirm-warn';
          warnEl.textContent = `⚠ ${w}`;
          card.appendChild(warnEl);
        }

        const actionsRow = document.createElement('div');
        actionsRow.className = 'ai-confirm-actions';

        if (msg.actionStatus === 'executed') {
          actionsRow.appendChild(
            makePill(
              isEn
                ? `✓ Executed (${msg.auditId || 'logged'})`
                : `✓ Đã thực thi (${msg.auditId || 'đã ghi log'})`,
              'is-green'
            )
          );
        } else if (msg.actionStatus === 'cancelled') {
          actionsRow.appendChild(
            makePill(isEn ? 'Cancelled' : 'Đã hủy', '')
          );
        } else {
          const confirmBtn = document.createElement('button');
          confirmBtn.type = 'button';
          confirmBtn.className =
            act.riskLevel === 'high' ? 'btn-danger-soft' : 'btn-primary btn-sm';
          confirmBtn.disabled = Boolean(msg.actionStatus === 'executing' || state.aiBusy);
          confirmBtn.textContent =
            msg.actionStatus === 'executing'
              ? isEn
                ? 'Executing...'
                : 'Đang thực thi...'
              : isEn
                ? 'Confirm & Execute'
                : 'Xác nhận thực thi';
          confirmBtn.addEventListener('click', () => {
            void confirmPendingAiAction(msg);
          });

          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'btn-outline btn-sm';
          cancelBtn.disabled = Boolean(msg.actionStatus === 'executing');
          cancelBtn.textContent = isEn ? 'Cancel' : 'Hủy';
          cancelBtn.addEventListener('click', () => {
            msg.actionStatus = 'cancelled';
            renderAiMessages();
          });

          actionsRow.append(confirmBtn, cancelBtn);
        }

        card.appendChild(actionsRow);
        wrap.appendChild(card);
      }

      feed.appendChild(wrap);
    }

    feed.scrollTop = feed.scrollHeight;
  }

  async function sendAiMessage(text) {
    if (!state.token || state.aiBusy) return;
    const isEn = state.lang === 'en';
    const history = state.aiMessages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-8)
      .map((m) => ({ role: m.role, content: String(m.content || '').slice(0, 1000) }));

    state.aiMessages.push({ role: 'user', content: text });
    const thinkingMsg = {
      role: 'assistant',
      content: isEn ? 'Analyzing with Vertex AI...' : 'Đang tra cứu với Vertex AI...'
    };
    state.aiMessages.push(thinkingMsg);
    state.aiBusy = true;
    const sendBtn = $('admin-ai-send-btn');
    if (sendBtn) sendBtn.disabled = true;
    renderAiMessages();

    try {
      const resp = await apiRequest('/api/admin/assistant', {
        method: 'POST',
        body: {
          mode: 'plan',
          message: text,
          lang: state.lang,
          history
        }
      });

      thinkingMsg.content = resp.reply || (isEn ? 'Done.' : 'Đã hoàn tất.');
      thinkingMsg.toolsUsed = Array.isArray(resp.toolsUsed) ? resp.toolsUsed : [];
      if (resp.pendingAction) {
        thinkingMsg.pendingAction = resp.pendingAction;
        thinkingMsg.actionStatus = 'pending';
      }
    } catch (err) {
      thinkingMsg.content =
        err.message || (isEn ? 'Assistant request failed.' : 'Không thể gọi Trợ lý Admin AI.');
    } finally {
      state.aiBusy = false;
      if (sendBtn) sendBtn.disabled = false;
      renderAiMessages();
    }
  }

  async function confirmPendingAiAction(msg) {
    if (!msg?.pendingAction || state.aiBusy) return;
    const isEn = state.lang === 'en';
    msg.actionStatus = 'executing';
    state.aiBusy = true;
    renderAiMessages();

    try {
      const resp = await apiRequest('/api/admin/assistant', {
        method: 'POST',
        body: {
          mode: 'execute',
          actionId: msg.pendingAction.actionId,
          confirm: true,
          lang: state.lang
        }
      });
      msg.actionStatus = 'executed';
      msg.auditId = resp.auditLog?.id || '';
      state.aiMessages.push({
        role: 'assistant',
        content:
          resp.reply ||
          (isEn ? 'Action executed and logged.' : 'Đã thực thi và ghi nhật ký kiểm soát.')
      });
      showDashToast(
        isEn
          ? `Admin AI executed action (${msg.auditId || resp.actionId}).`
          : `Trợ lý Admin AI đã thực thi thành công (${msg.auditId || resp.actionId}).`
      );
      await Promise.all([loadOverview(), loadUsers(), loadAuditLogs(), loadAlerts()]);
    } catch (err) {
      msg.actionStatus = 'pending';
      state.aiMessages.push({
        role: 'assistant',
        content: err.message || t().networkError
      });
      showDashError(err.message || t().networkError);
    } finally {
      state.aiBusy = false;
      renderAiMessages();
    }
  }

  async function restoreSessionIfPresent() {
    let savedToken = null;
    let savedEmail = '';
    try {
      savedToken = window.sessionStorage.getItem(TOKEN_SESSION_KEY);
      savedEmail = window.sessionStorage.getItem(EMAIL_SESSION_KEY) || '';
    } catch {
      return;
    }
    if (!savedToken) return;
    try {
      await enterAdminDashboard(savedToken, savedEmail);
    } catch {
      clearSession();
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    setAuthStep('credentials');
    clearAlertsPanel();
    setVisible($('admin-modal-backdrop'), false);
    setVisible($('admin-delete-backdrop'), false);
    setVisible($('users-bulk-bar'), false);
    setVisible($('tab-users-panel'), true);
    setVisible($('tab-audit-panel'), false);
    bindEvents();
    applyLanguage(detectLang());
    void restoreSessionIfPresent();
  });
})();
