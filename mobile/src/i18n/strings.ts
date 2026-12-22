import { UiLanguage } from '../types/models';

export const STRINGS = {
  vi: {
    appTitle: 'Toorex',
    tagline: 'Nói ra ý tưởng — Nhận ngay kịch bản 60s & bài đăng mạng xã hội',
    tabs: {
      home: 'Trang chủ',
      history: 'Lịch sử',
      settings: 'Cài đặt'
    },
    auth: {
      welcome: 'Bắt đầu với Toorex',
      subtitle: 'Đăng nhập hoặc đăng ký để lưu lịch sử kịch bản và đồng bộ hạn mức hàng tháng.',
      signInTab: 'Đăng nhập',
      signUpTab: 'Đăng ký',
      googleBtn: 'Tiếp tục với Google',
      googleFallbackNotice:
        'Đăng nhập nhanh Google (OAuth / Firebase Auth) thuộc Mốc 2 và chưa cấu hình Client ID trên Expo Go. Hãy dùng Email & Mật khẩu bên dưới (hỗ trợ mọi Gmail hoặc email bất kỳ).',
      orEmailDivider: 'Hoặc dùng Email',
      emailPlaceholder: 'Nhập email của bạn (VD: ban@gmail.com)',
      passwordPlaceholder: 'Mật khẩu (tối thiểu 8 ký tự)',
      confirmPasswordPlaceholder: 'Nhập lại mật khẩu',
      passwordMismatch: 'Mật khẩu xác nhận không khớp.',
      passwordTooShort: 'Mật khẩu phải có ít nhất 8 ký tự.',
      namePlaceholder: 'Tên hiển thị (không bắt buộc)',
      serverLabel: 'Địa chỉ Backend API (nâng cao / Expo Go LAN)',
      continueBtn: 'Tiếp tục',
      signInBtn: 'Đăng nhập',
      signUpBtn: 'Đăng ký & Xác minh email',
      verifyTitle: 'Xác minh email của bạn',
      verifySubtitle:
        'Chúng tôi đã gửi mã OTP gồm 6 chữ số tới địa chỉ email bên dưới. Nhập mã để kích hoạt tài khoản.',
      verifyCodePlaceholder: 'Nhập mã 6 chữ số',
      verifySubmitBtn: 'Xác minh & Tiếp tục',
      resendCodeBtn: 'Gửi lại mã',
      resendCountdown: (sec: number) => `Gửi lại mã (${sec}s)`,
      changeEmailBtn: 'Đổi email',
      verifyTtlHint: 'Mã có hiệu lực trong 10 phút.',
      sandboxCodeNotice:
        'Chế độ thử nghiệm Expo Go (chưa bật SMTP/Resend): mã xác minh tạm thời cho phiên này là',
      sandboxAutoFillBtn: 'Điền nhanh mã',
      legalNote: 'Khi tiếp tục, bạn đồng ý với Chính sách bảo mật và Điều khoản sử dụng.'
    },
    home: {
      modeAudio: 'Ghi âm',
      modeText: 'Văn bản',
      modeImage: 'Hình ảnh',
      outputLanguageLabel: 'Ngôn ngữ kết quả đầu ra',
      viLabel: 'Tiếng Việt',
      enLabel: 'English',
      tapToRecord: 'Nhấn để bắt đầu ghi âm',
      tapToStop: 'Đang ghi âm — Nhấn để dừng & tạo kịch bản',
      processingTitle: 'Đang tạo nội dung...',
      processingSubtitle: 'Đang xử lý kịch bản & bài đăng',
      processingTextSubtitle: 'Đang xử lý kịch bản & bài đăng',
      processingImageSubtitle: 'Đang xử lý kịch bản & bài đăng',
      maxDurationHint: (mins: number) => `Tối đa ${mins} phút / bản ghi`,
      rateLimitNotice: (sec: number) =>
        `Chống spam: vui lòng đợi ${sec}s trước khi gửi yêu cầu AI tiếp theo.`,
      quotaExhaustedCta: 'Hết lượt miễn phí — Nâng cấp Pro',
      upgradeNow: 'Nâng cấp Pro',
      textInputLabel: 'Gõ hoặc dán văn bản / ghi chú',
      textInputPlaceholder:
        'Nhập hoặc dán ghi chú, ý tưởng, đoạn bài viết của bạn vào đây...',
      textTooShort: 'Vui lòng nhập ít nhất 3 ký tự để tạo kịch bản.',
      generateBtn: 'Tạo kịch bản',
      imageCardTitle: 'Nhập hình ảnh có chữ (OCR bằng AI)',
      imageCardHint:
        'Hỗ trợ JPG, PNG, WebP (tối đa 5 MB). AI sẽ đọc chữ trong ảnh và xuất ra 2 kết quả.',
      pickImageBtn: 'Chọn từ thư viện',
      takePhotoBtn: 'Chụp ảnh',
      clearImageBtn: 'Đổi ảnh',
      generateFromImageBtn: 'Đọc ảnh & Tạo kịch bản',
      imageRequired: 'Vui lòng chọn hoặc chụp một hình ảnh có chữ trước.',
      imageTooLarge:
        'Hình ảnh vượt quá giới hạn 5 MB. Vui lòng chọn ảnh có dung lượng nhỏ hơn.',
      photoPermissionTitle: 'Chưa có quyền Thư viện ảnh',
      photoPermissionBody:
        'Vui lòng cho phép Toorex truy cập Thư viện ảnh trong Cài đặt để chọn hình ảnh.',
      cameraPermissionTitle: 'Chưa có quyền Camera',
      cameraPermissionBody:
        'Vui lòng cho phép Toorex sử dụng Camera trong Cài đặt để chụp ảnh tài liệu/ghi chú.',
      openSettingsBtn: 'Mở Cài đặt',
      cancelBtn: 'Đóng'
    },
    writingStyles: {
      label: 'Phong cách viết nội dung',
      options: {
        natural: 'Tự nhiên',
        professional: 'Chuyên gia',
        humorous: 'Hài hước',
        inspiring: 'Truyền cảm hứng',
        storytelling: 'Kể chuyện',
        soft_sell: 'Bán hàng tinh tế'
      }
    },
    micPermission: {
      title: 'Cho phép sử dụng Micro',
      body: 'Toorex cần quyền Micro để ghi âm giọng nói của bạn và chuyển thành kịch bản video ngắn cùng bài đăng mạng xã hội. Âm thanh chỉ dùng để xử lý AI tức thời và không lưu trữ lâu dài.',
      allowBtn: 'Cho phép Micro',
      cancelBtn: 'Để sau',
      deniedTitle: 'Chưa có quyền Micro',
      deniedBody: 'Bạn đã từ chối quyền Micro. Vui lòng mở Cài đặt điện thoại để bật quyền Micro cho Toorex.',
      openSettingsBtn: 'Mở Cài đặt'
    },
    result: {
      title: 'Kết quả AI đã sẵn sàng',
      back: 'Quay lại',
      videoCardTitle: '1. Kịch bản Video ngắn 60 giây (Có Hook)',
      socialCardTitle: '2. Bài đăng Mạng xã hội (3–4 câu)',
      transcriptTitle: 'Bản gỡ băng giọng nói',
      transcriptTitleText: 'Nội dung văn bản đầu vào',
      transcriptTitleImage: 'Nội dung đọc từ ảnh (OCR)',
      badgeText: 'VĂN BẢN',
      badgeImage: 'HÌNH ẢNH',
      copyBtn: 'Sao chép',
      copiedBtn: 'Đã sao chép!',
      listenBtn: 'Nghe audio',
      loadingAudioBtn: 'Đang tạo giọng AI...',
      downloadBtn: 'Lưu vào Ảnh',
      downloadShortBtn: 'Lưu Ảnh',
      downloadingBtn: 'Đang lưu...',
      savedToPhotosBtn: 'Đã lưu Ảnh!',
      savedToPhotosToast: 'Đã lưu vào Thư viện ảnh!',
      mp3SecondaryBtn: 'MP3',
      photosAddPermissionTitle: 'Chưa có quyền Lưu vào Thư viện ảnh',
      photosAddPermissionBody:
        'Vui lòng cho phép Toorex thêm tệp vào Thư viện ảnh trong Cài đặt để lưu chỉ với 1 chạm.',
      pauseBtn: 'Tạm dừng',
      resumeBtn: 'Tiếp tục',
      stopBtn: 'Dừng',
      speakingLabel: 'Đang đọc (AI)...',
      speakingFallbackLabel: 'Đang đọc (dự phòng)...',
      pausedLabel: 'Đã tạm dừng',
      fallbackNotice:
        'Giọng AI tạm bận hoặc mất mạng — đang dùng giọng đọc dự phòng trên máy.',
      shareDialogTitle: 'Lưu hoặc chia sẻ file Audio MP3',
      downloadErrorTitle: 'Không thể lưu vào Thư viện ảnh',
      downloadErrorBody:
        'Không thể chuẩn bị tệp audio lúc này (mất mạng hoặc máy chủ đang bận). Vui lòng thử lại sau.',
      downloadUnavailableBody:
        'Thiết bị này hiện không hỗ trợ bảng lưu hoặc chia sẻ tệp.',
      recordNewBtn: 'Ghi âm bản mới',
      createNewBtn: 'Tạo nội dung mới'
    },
    history: {
      title: 'Lịch sử kịch bản',
      emptyTitle: 'Chưa có bản ghi nào',
      emptySubtitle: 'Quay lại Trang chủ và tạo ý tưởng đầu tiên của bạn!',
      itemCount: (count: number) => `${count} mục`,
      detailTitle: 'Chi tiết bản ghi',
      closeDetail: 'Đóng',
      voiceToggleLabel: 'Giọng đọc AI',
      typeAudio: 'Ghi âm',
      typeText: 'Văn bản',
      typeImage: 'Hình ảnh',
      copyScript: 'Copy Kịch bản',
      copyPost: 'Copy Bài đăng',
      listenAudio: 'Nghe Audio',
      listenScript: 'Nghe Audio',
      listenPost: 'Nghe Audio',
      saveMp4Btn: 'Lưu Ảnh (MP4)',
      copied: 'Đã copy!',
      deleteConfirmTitle: 'Xóa bản ghi này?',
      deleteConfirmBody: 'Bản ghi sẽ bị xóa khỏi lịch sử của bạn.',
      cancel: 'Hủy',
      delete: 'Xóa',
      searchPlaceholder: 'Tìm từ khóa, dd/MM/yyyy',
      filterBtn: 'Lọc',
      filterAll: 'Tất cả',
      filterTypeLabel: 'Loại đầu vào',
      filterLangLabel: 'Ngôn ngữ',
      filterStyleLabel: 'Phong cách viết',
      resultsCount: (count: number) => `${count} kết quả`,
      noResultsTitle: 'Không tìm thấy nội dung phù hợp',
      noResultsSubtitle:
        'Thử đổi từ khóa (hoặc dùng dấu ngoặc kép "..." để tìm cụm từ chính xác) hay xóa bộ lọc.',
      clearFiltersBtn: 'Xóa bộ lọc',
      clearSearchLabel: 'Xóa tìm kiếm'
    },
    settings: {
      title: 'Cài đặt & Gói cước',
      searchPlaceholder: 'Tìm kiếm cài đặt...',
      clearSearchLabel: 'Xóa tìm kiếm',
      noSearchResultsTitle: 'Không tìm thấy mục cài đặt phù hợp',
      noSearchResultsSubtitle: 'Thử từ khóa khác như "bảo mật", "ngôn ngữ", "chính sách" hoặc xóa tìm kiếm.',
      clearSearchBtn: 'Xóa tìm kiếm',
      accountAndSecurityGroup: 'Tài khoản, Gói dịch vụ & Bảo mật',
      accountSection: 'Tài khoản',
      planSection: 'Gói dịch vụ hiện tại',
      freeBadge: 'GÓI MIỄN PHÍ (FREE)',
      proBadge: 'GÓI PRO',
      unlimitedBadge: 'UNLIMITED (ADMIN/TEST)',
      upgradeBtn: 'Nâng cấp lên Pro ($9.99 AUD/tháng)',
      manageProBtn: 'Quản lý gói Pro (Apple / Google Store)',
      restoreBtn: 'Khôi phục giao dịch (Restore Purchases)',
      securityRowTitle: 'Bảo mật / Xác thực hai yếu tố',
      securityRowSubtitle: 'Two-Factor Authentication (2FA)',
      securityStatusEnabled: 'Đã bật',
      securityStatusDisabled: 'Chưa bật',
      securityStatusOptional: 'Tùy chọn theo tài khoản',
      languageGroup: 'Ngôn ngữ',
      currentLanguageLabel: 'Ngôn ngữ hiện tại',
      languageFollowSystemBadge: 'Theo iPhone',
      languageInAppBadge: 'Trong ứng dụng',
      openIphoneLanguageBtn: 'Mở Cài đặt Ngôn ngữ iPhone',
      openIphoneLanguageSub: 'Tự động đồng bộ khi quay lại ứng dụng',
      quickLanguageLabel: 'Chọn nhanh (dự phòng)',
      followSystemOption: 'Theo iPhone',
      openSettingsFallbackTitle: 'Chọn nhanh trong ứng dụng',
      openSettingsFallbackBody:
        'Thiết bị hoặc Expo Go hiện không mở trực tiếp Cài đặt ngôn ngữ riêng cho ứng dụng. Bạn có thể chọn nhanh Tiếng Việt / English ngay bên dưới.',
      uiLangSection: 'Ngôn ngữ giao diện',
      legalSection: 'Pháp lý & Chính sách',
      privacyPolicy: 'Chính sách bảo mật (Privacy Policy)',
      termsOfUse: 'Điều khoản sử dụng (Terms of Use)',
      sessionDangerGroup: 'Phiên & Vùng nguy hiểm',
      signOutBtn: 'Đăng xuất',
      dangerSection: 'Vùng nguy hiểm',
      deleteAccountBtn: 'Xóa tài khoản vĩnh viễn',
      adFreeProActive: 'Trải nghiệm 100% không quảng cáo đang được bật.',
      freeAdsNotice: 'Gói Miễn phí hiển thị quảng cáo nhẹ. Nâng cấp Pro để trải nghiệm 100% không quảng cáo.',
      twoFactorModal: {
        title: 'Xác thực hai yếu tố (2FA)',
        challengeGateTitle: 'Xác minh đăng nhập 2FA',
        challengeGateSubtitle:
          'Tài khoản này đã bật 2FA. Nhập mã TOTP 6 số từ ứng dụng xác thực hoặc một Mã khôi phục (Recovery Code) để tiếp tục.',
        subtitle:
          'Bảo vệ từng tài khoản riêng biệt bằng mã TOTP 6 số (Authenticator) và 8 Mã khôi phục dùng 1 lần được mã hóa trên máy chủ.',
        envBadgeLocal:
          'Expo Go • AUTH_MODE=local • Sign in with Apple (Mốc 2 chưa bật production)',
        envBadgeFirebase: 'Firebase Auth • 2FA theo tài khoản đang hoạt động',
        accountLabel: 'Tài khoản áp dụng',
        statusLabel: 'Trạng thái 2FA',
        recoveryRemainingLabel: 'Mã khôi phục còn lại',
        startSetupBtn: 'Thiết lập TOTP (Bật 2FA)',
        regenerateSetupBtn: 'Tạo lại khóa bí mật mới',
        setupStepTitle: 'Bước 1: Thêm khóa vào ứng dụng Authenticator',
        setupStepHint:
          'Mở Google Authenticator, Apple Passwords, 1Password hoặc Authy → Thêm tài khoản → Nhập khóa thiết lập thủ công bên dưới:',
        manualKeyLabel: 'Khóa bí mật (Manual Key)',
        copyKeyBtn: 'Sao chép khóa',
        copiedKeyBtn: 'Đã chép khóa!',
        copyUriBtn: 'Sao chép otpauth://',
        copiedUriBtn: 'Đã chép URI!',
        verifyStepTitle: 'Bước 2: Nhập mã 6 số để xác nhận bật 2FA',
        totpCodePlaceholder: 'Nhập mã 6 số (VD: 123456)',
        verifyEnableBtn: 'Xác nhận & Bật 2FA',
        recoveryTitle: 'Lưu 8 Mã khôi phục dùng 1 lần',
        recoveryWarning:
          '8 mã này chỉ hiển thị DUY NHẤT 1 LẦN ngay lúc bật 2FA. Mỗi mã chỉ dùng được 1 lần nếu bạn mất ứng dụng Authenticator.',
        copyAllCodesBtn: 'Sao chép cả 8 mã khôi phục',
        copiedAllCodesBtn: 'Đã chép cả 8 mã!',
        savedCodesDoneBtn: 'Tôi đã lưu an toàn — Hoàn tất',
        testSectionTitle: 'Kiểm thử 2FA trực tiếp (Expo Go)',
        testSectionHint:
          'Nhập mã TOTP 6 số hiện tại hoặc 1 Mã khôi phục (XXXX-XXXX) để kiểm chứng xác thực thật với máy chủ.',
        challengePlaceholder: 'Mã TOTP 6 số hoặc Recovery Code (XXXX-XXXX)',
        verifyChallengeBtn: 'Kiểm tra mã 2FA',
        unlockAccountBtn: 'Xác minh & Tiếp tục',
        switchAccountBtn: 'Đăng xuất / Đổi tài khoản',
        testSuccessTotp: 'Xác minh TOTP thành công!',
        testSuccessRecovery:
          'Xác minh bằng Mã khôi phục thành công (đã đánh dấu dùng 1 lần).',
        disableSectionTitle: 'Tắt xác thực hai yếu tố (2FA)',
        disableHint:
          'Để đảm bảo an toàn, cần nhập mã TOTP 6 số hoặc 1 Mã khôi phục hợp lệ trước khi tắt 2FA.',
        disableOpenBtn: 'Tắt 2FA cho tài khoản này',
        disableConfirmBtn: 'Xác nhận tắt 2FA',
        cancelDisableBtn: 'Hủy',
        milestone2Note:
          'Lộ trình Mốc 2: Sign in with Apple / Firebase Auth production được tách riêng và không ảnh hưởng tới luồng đăng nhập hiện tại.',
        genericError: 'Không thể xử lý yêu cầu 2FA lúc này. Vui lòng thử lại.',
        closeBtn: 'Đóng'
      }
    },
    ads: {
      badge: 'Quảng cáo',
      sponsoredBadge: 'Tài trợ',
      bannerPreviewTitle: 'Không gian quảng cáo (Preview)',
      bannerPreviewSub: 'Adaptive Banner • Chỉ hiện ở gói Free',
      removeAdsCta: 'Bỏ QC',
      inlinePreviewTitle: 'Không gian quảng cáo tự nhiên (Preview)',
      inlinePreviewBody:
        'Khu vực thẻ quảng cáo hiển thị nhẹ nhàng trong Lịch sử cho tài khoản Free. Nâng cấp Pro để ẩn hoàn toàn.',
      inlineUpgradeCta: 'Không quảng cáo với Pro',
      interstitialTitle: 'Không gian quảng cáo xen kẽ (Preview)',
      interstitialBody:
        'Trên bản EAS Build chính thức, quảng cáo xen kẽ AdMob chỉ xuất hiện tối đa 1 lần mỗi 3 phút sau khi tạo nội dung (chỉ áp dụng cho gói Free).',
      interstitialContinueBtn: 'Tiếp tục xem kết quả',
      interstitialUpgradeBtn: 'Nâng cấp Pro — Bỏ quảng cáo'
    },
    voiceSelector: {
      sectionTitle: 'Giọng đọc AI cao cấp',
      proBadge: 'PRO',
      standardBadge: 'TIÊU CHUẨN',
      genderLabel: 'Giới tính',
      regionLabel: 'Giọng vùng miền (Tiếng Việt)',
      female: 'Nữ',
      male: 'Nam',
      north: 'Miền Bắc',
      south: 'Miền Nam',
      freeHint:
        'Gói Free dùng giọng đọc tiêu chuẩn. Nâng cấp Pro để mở khóa 4 giọng Nam/Nữ Miền Bắc & Miền Nam tự nhiên như người thật.',
      proHint:
        'Tự động áp dụng cho nút Nghe audio và Tải audio (MP3).',
      activeSummary: (genderLabel: string, regionLabel?: string) =>
        regionLabel
          ? `Đang chọn: ${genderLabel} • ${regionLabel}`
          : `Đang chọn: ${genderLabel}`,
      standardSummary: 'Đang dùng: Giọng tiêu chuẩn (Free)',
      unlockCta: 'Mở khóa Pro'
    },
    upgrade: {
      title: 'Nâng cấp Toorex Pro',
      price: '$9.99 AUD / tháng',
      subtitle: 'Thanh toán an toàn qua Apple App Store / Google Play (In-App Purchase). Hủy bất cứ lúc nào.',
      feature1: '100 bản ghi mỗi tháng (gấp 50 lần gói Free)',
      feature2: 'Thời lượng ghi âm 3–5 phút mỗi bản (tối đa 5 phút)',
      feature3: 'Mở khóa 4 giọng đọc AI cao cấp (Nam/Nữ Miền Bắc & Miền Nam)',
      feature4: 'Trải nghiệm 100% không quảng cáo (Ad-free experience)',
      fairUseTitle: 'Chính sách Sử dụng Hợp lý (Fair Use Policy)',
      fairUseBody:
        'Gói Pro bao gồm tối đa 100 bản ghi/tháng, thời lượng tối đa 5 phút/bản và giới hạn chống spam 1 yêu cầu/phút để đảm bảo dịch vụ ổn định cho mọi người dùng.',
      subscribeBtn: 'Đăng ký Pro qua Store',
      restoreBtn: 'Khôi phục giao dịch',
      closeBtn: 'Đóng'
    },
    deleteAccount: {
      title: 'Xóa tài khoản vĩnh viễn?',
      warning:
        'Hành động này sẽ xóa vĩnh viễn tài khoản, toàn bộ lịch sử kịch bản và dữ liệu hạn mức của bạn. Nếu bạn đang đăng ký gói Pro, hãy nhớ hủy gia hạn trong phần Cài đặt của Apple ID / Google Play.',
      inputHint: 'Nhập chính xác chữ XOA để xác nhận:',
      confirmWord: 'XOA',
      confirmBtn: 'Xác nhận xóa vĩnh viễn',
      cancelBtn: 'Hủy'
    }
  },
  en: {
    appTitle: 'Toorex',
    tagline: 'Speak your idea — Get a 60s video script & social post instantly',
    tabs: {
      home: 'Home',
      history: 'History',
      settings: 'Settings'
    },
    auth: {
      welcome: 'Welcome to Toorex',
      subtitle: 'Sign in or create an account to sync your monthly quota and saved script history.',
      signInTab: 'Sign In',
      signUpTab: 'Sign Up',
      googleBtn: 'Continue with Google',
      googleFallbackNotice:
        'Quick Google Sign-In (OAuth / Firebase Auth) is scheduled for Milestone 2 and has no Client ID configured on Expo Go yet. Use Email & Password below (supports Gmail or any email).',
      orEmailDivider: 'Or continue with Email',
      emailPlaceholder: 'Enter your email (e.g. you@gmail.com)',
      passwordPlaceholder: 'Password (at least 8 characters)',
      confirmPasswordPlaceholder: 'Confirm password',
      passwordMismatch: 'Passwords do not match.',
      passwordTooShort: 'Password must be at least 8 characters.',
      namePlaceholder: 'Display name (optional)',
      serverLabel: 'Backend API URL (advanced / Expo Go LAN)',
      continueBtn: 'Continue',
      signInBtn: 'Sign In',
      signUpBtn: 'Sign Up & Verify Email',
      verifyTitle: 'Verify Your Email',
      verifySubtitle:
        'We sent a 6-digit verification code to the email below. Enter the code to activate your account.',
      verifyCodePlaceholder: 'Enter 6-digit code',
      verifySubmitBtn: 'Verify & Continue',
      resendCodeBtn: 'Resend code',
      resendCountdown: (sec: number) => `Resend code (${sec}s)`,
      changeEmailBtn: 'Change email',
      verifyTtlHint: 'Code expires in 10 minutes.',
      sandboxCodeNotice:
        'Expo Go sandbox mode (SMTP/Resend not configured yet): temporary verification code for this session is',
      sandboxAutoFillBtn: 'Auto-fill code',
      legalNote: 'By continuing, you agree to our Privacy Policy and Terms of Use.'
    },
    home: {
      modeAudio: 'Record',
      modeText: 'Text',
      modeImage: 'Image',
      outputLanguageLabel: 'Output Language',
      viLabel: 'Tiếng Việt',
      enLabel: 'English',
      tapToRecord: 'Tap to start recording',
      tapToStop: 'Recording — Tap to stop & generate',
      processingTitle: 'Creating your content...',
      processingSubtitle: 'Please wait a moment',
      processingTextSubtitle: 'Please wait a moment',
      processingImageSubtitle: 'Please wait a moment',
      maxDurationHint: (mins: number) => `Max ${mins} mins / recording`,
      rateLimitNotice: (sec: number) =>
        `Rate limit: please wait ${sec}s before your next AI request.`,
      quotaExhaustedCta: 'Free limit reached — Upgrade to Pro',
      upgradeNow: 'Upgrade Pro',
      textInputLabel: 'Type or paste text / notes',
      textInputPlaceholder:
        'Type or paste your idea, raw notes, or draft content here...',
      textTooShort: 'Please enter at least 3 characters to generate scripts.',
      generateBtn: 'Generate Scripts',
      imageCardTitle: 'Upload Image with Text (AI OCR)',
      imageCardHint:
        'Supports JPG, PNG, WebP (up to 5 MB). AI reads the text and writes both outputs.',
      pickImageBtn: 'Photo Library',
      takePhotoBtn: 'Camera',
      clearImageBtn: 'Change Image',
      generateFromImageBtn: 'Scan Image & Generate',
      imageRequired: 'Please pick or capture an image with text first.',
      imageTooLarge:
        'Image exceeds the 5 MB limit. Please choose a smaller image.',
      photoPermissionTitle: 'Photo Library Access Denied',
      photoPermissionBody:
        'Please allow Toorex to access your Photo Library in Device Settings to select an image.',
      cameraPermissionTitle: 'Camera Access Denied',
      cameraPermissionBody:
        'Please allow Toorex to use the Camera in Device Settings to capture a photo.',
      openSettingsBtn: 'Open Settings',
      cancelBtn: 'Close'
    },
    writingStyles: {
      label: 'Writing Style',
      options: {
        natural: 'Natural',
        professional: 'Professional',
        humorous: 'Humorous',
        inspiring: 'Inspiring',
        storytelling: 'Storytelling',
        soft_sell: 'Soft-sell'
      }
    },
    micPermission: {
      title: 'Allow Microphone Access',
      body: 'Toorex needs Microphone access to record your voice and turn it into a 60-second short video script and social media post. Audio is processed immediately and not stored long-term.',
      allowBtn: 'Allow Microphone',
      cancelBtn: 'Not Now',
      deniedTitle: 'Microphone Access Denied',
      deniedBody: 'Microphone permission is turned off. Please open Device Settings to enable Microphone access for Toorex.',
      openSettingsBtn: 'Open Settings'
    },
    result: {
      title: 'AI Results Ready',
      back: 'Back',
      videoCardTitle: '1. 60-Second Short Video Script (With Hook)',
      socialCardTitle: '2. Social Media Post (3–4 Sentences)',
      transcriptTitle: 'Voice Transcript',
      transcriptTitleText: 'Source Text Input',
      transcriptTitleImage: 'Extracted Image Text (OCR)',
      badgeText: 'TEXT',
      badgeImage: 'IMAGE',
      copyBtn: 'Copy',
      copiedBtn: 'Copied!',
      listenBtn: 'Listen',
      loadingAudioBtn: 'Generating AI voice...',
      downloadBtn: 'Save to Photos',
      downloadShortBtn: 'Photos',
      downloadingBtn: 'Saving...',
      savedToPhotosBtn: 'Saved!',
      savedToPhotosToast: 'Saved to Photos!',
      mp3SecondaryBtn: 'MP3',
      photosAddPermissionTitle: 'Photo Library Save Permission Denied',
      photosAddPermissionBody:
        'Please allow Toorex to add items to Photos in Device Settings for 1-tap saving.',
      pauseBtn: 'Pause',
      resumeBtn: 'Resume',
      stopBtn: 'Stop',
      speakingLabel: 'Speaking (AI)...',
      speakingFallbackLabel: 'Speaking (device)...',
      pausedLabel: 'Paused',
      fallbackNotice:
        'AI Voice unavailable or offline — using device fallback speech.',
      shareDialogTitle: 'Save or share MP3 audio',
      downloadErrorTitle: 'Could not save to Photos',
      downloadErrorBody:
        'Unable to prepare the audio file right now (offline or server busy). Please try again shortly.',
      downloadUnavailableBody:
        'File saving and sharing is not available on this device.',
      recordNewBtn: 'Record Another',
      createNewBtn: 'Create Another'
    },
    history: {
      title: 'Script History',
      emptyTitle: 'No scripts yet',
      emptySubtitle: 'Head to Home and create your first content idea!',
      itemCount: (count: number) => (count === 1 ? '1 item' : `${count} items`),
      detailTitle: 'Record Details',
      closeDetail: 'Close',
      voiceToggleLabel: 'AI Voice',
      typeAudio: 'Audio',
      typeText: 'Text',
      typeImage: 'Image',
      copyScript: 'Copy Script',
      copyPost: 'Copy Post',
      listenAudio: 'Listen Audio',
      listenScript: 'Listen Audio',
      listenPost: 'Listen Audio',
      saveMp4Btn: 'Save MP4',
      copied: 'Copied!',
      deleteConfirmTitle: 'Delete this item?',
      deleteConfirmBody: 'This script will be permanently removed from your history.',
      cancel: 'Cancel',
      delete: 'Delete',
      searchPlaceholder: 'Search keyword, dd/mm/yyyy',
      filterBtn: 'Filter',
      filterAll: 'All',
      filterTypeLabel: 'Input Type',
      filterLangLabel: 'Language',
      filterStyleLabel: 'Writing Style',
      resultsCount: (count: number) =>
        count === 1 ? '1 result' : `${count} results`,
      noResultsTitle: 'No matching records found',
      noResultsSubtitle:
        'Try another keyword (or use quotes "..." for an exact phrase) or clear filters.',
      clearFiltersBtn: 'Clear filters',
      clearSearchLabel: 'Clear search'
    },
    settings: {
      title: 'Settings & Subscription',
      searchPlaceholder: 'Search settings...',
      clearSearchLabel: 'Clear search',
      noSearchResultsTitle: 'No matching settings found',
      noSearchResultsSubtitle: 'Try keywords like "security", "language", "privacy", or clear the search.',
      clearSearchBtn: 'Clear search',
      accountAndSecurityGroup: 'Account, Plan & Security',
      accountSection: 'Account',
      planSection: 'Current Plan',
      freeBadge: 'FREE PLAN',
      proBadge: 'PRO PLAN',
      unlimitedBadge: 'UNLIMITED (ADMIN/TEST)',
      upgradeBtn: 'Upgrade to Pro ($9.99 AUD/month)',
      manageProBtn: 'Manage Pro Plan (Apple / Google Store)',
      restoreBtn: 'Restore Purchases',
      securityRowTitle: 'Security / Two-Factor Auth',
      securityRowSubtitle: 'Two-Factor Authentication (2FA)',
      securityStatusEnabled: 'Enabled',
      securityStatusDisabled: 'Not enabled',
      securityStatusOptional: 'Account optional',
      languageGroup: 'Language',
      currentLanguageLabel: 'Current Language',
      languageFollowSystemBadge: 'iPhone System',
      languageInAppBadge: 'In-App',
      openIphoneLanguageBtn: 'Open iPhone Language Settings',
      openIphoneLanguageSub: 'Auto-syncs when returning to Toorex',
      quickLanguageLabel: 'Quick Switch (Fallback)',
      followSystemOption: 'Follow iPhone',
      openSettingsFallbackTitle: 'Use In-App Quick Switch',
      openSettingsFallbackBody:
        'This device or Expo Go could not open per-app iOS Language Settings directly. Use the quick Tiếng Việt / English selector below instead.',
      uiLangSection: 'App Interface Language',
      legalSection: 'Legal & Policies',
      privacyPolicy: 'Privacy Policy',
      termsOfUse: 'Terms of Use',
      sessionDangerGroup: 'Session & Danger Zone',
      signOutBtn: 'Sign Out',
      dangerSection: 'Danger Zone',
      deleteAccountBtn: 'Delete Account Permanently',
      adFreeProActive: '100% ad-free experience is active on your account.',
      freeAdsNotice: 'Free plan displays light ads. Upgrade to Pro for a 100% ad-free experience.',
      twoFactorModal: {
        title: 'Two-Factor Authentication (2FA)',
        challengeGateTitle: 'Verify 2FA Sign-In',
        challengeGateSubtitle:
          'This account has 2FA enabled. Enter your 6-digit authenticator TOTP code or a one-time Recovery Code to continue.',
        subtitle:
          'Protect each account independently with a 6-digit TOTP authenticator and 8 single-use Recovery Codes encrypted on the server.',
        envBadgeLocal:
          'Expo Go • AUTH_MODE=local • Sign in with Apple (Milestone 2 pending production)',
        envBadgeFirebase: 'Firebase Auth • Per-account 2FA active',
        accountLabel: 'Account',
        statusLabel: '2FA Status',
        recoveryRemainingLabel: 'Recovery codes remaining',
        startSetupBtn: 'Set Up TOTP (Enable 2FA)',
        regenerateSetupBtn: 'Generate New Secret Key',
        setupStepTitle: 'Step 1: Add key to your Authenticator app',
        setupStepHint:
          'Open Google Authenticator, Apple Passwords, 1Password, or Authy → Add account → Enter this manual setup key:',
        manualKeyLabel: 'Manual Secret Key',
        copyKeyBtn: 'Copy Key',
        copiedKeyBtn: 'Key Copied!',
        copyUriBtn: 'Copy otpauth://',
        copiedUriBtn: 'URI Copied!',
        verifyStepTitle: 'Step 2: Enter 6-digit code to enable 2FA',
        totpCodePlaceholder: 'Enter 6-digit code (e.g. 123456)',
        verifyEnableBtn: 'Verify & Enable 2FA',
        recoveryTitle: 'Save Your 8 One-Time Recovery Codes',
        recoveryWarning:
          'These 8 codes are shown ONLY ONCE right now. Each code works once if you ever lose access to your Authenticator app.',
        copyAllCodesBtn: 'Copy All 8 Recovery Codes',
        copiedAllCodesBtn: 'All 8 Codes Copied!',
        savedCodesDoneBtn: 'I Saved Them Safely — Done',
        testSectionTitle: 'Live 2FA Verification Test (Expo Go)',
        testSectionHint:
          'Enter your current 6-digit TOTP code or a Recovery Code (XXXX-XXXX) to test real server verification.',
        challengePlaceholder: '6-digit TOTP or Recovery Code (XXXX-XXXX)',
        verifyChallengeBtn: 'Verify 2FA Code',
        unlockAccountBtn: 'Verify & Continue',
        switchAccountBtn: 'Sign Out / Switch Account',
        testSuccessTotp: 'TOTP verification succeeded!',
        testSuccessRecovery:
          'Recovery Code verified (marked as used once).',
        disableSectionTitle: 'Disable Two-Factor Authentication',
        disableHint:
          'For account safety, enter a valid 6-digit TOTP code or unused Recovery Code before disabling 2FA.',
        disableOpenBtn: 'Disable 2FA for this account',
        disableConfirmBtn: 'Confirm Disable 2FA',
        cancelDisableBtn: 'Cancel',
        milestone2Note:
          'Milestone 2 roadmap: Production Sign in with Apple / Firebase Auth is kept separate so your current sign-in flow stays intact.',
        genericError: 'Could not complete 2FA request right now. Please try again.',
        closeBtn: 'Close'
      }
    },
    ads: {
      badge: 'Ad',
      sponsoredBadge: 'Sponsored',
      bannerPreviewTitle: 'Ad Space (Preview)',
      bannerPreviewSub: 'Adaptive Banner • Free tier only',
      removeAdsCta: 'No Ads',
      inlinePreviewTitle: 'Inline Ad Space (Preview)',
      inlinePreviewBody:
        'Gentle native ad slot shown inside History for Free accounts. Upgrade to Pro to remove all ads.',
      inlineUpgradeCta: 'Go Ad-Free with Pro',
      interstitialTitle: 'Interstitial Ad Space (Preview)',
      interstitialBody:
        'In EAS Builds, a Google AdMob interstitial appears at most once every 3 minutes after generating content (Free tier only).',
      interstitialContinueBtn: 'Continue to Result',
      interstitialUpgradeBtn: 'Upgrade Pro — Remove Ads'
    },
    voiceSelector: {
      sectionTitle: 'Premium AI Voices',
      proBadge: 'PRO',
      standardBadge: 'STANDARD',
      genderLabel: 'Voice Gender',
      regionLabel: 'Regional Accent (Vietnamese)',
      female: 'Female',
      male: 'Male',
      north: 'Northern',
      south: 'Southern',
      freeHint:
        'Free accounts use the standard voice. Upgrade to Pro to unlock natural studio Male/Female & North/South voices.',
      proHint:
        'Automatically applied to Listen and Download MP3.',
      activeSummary: (genderLabel: string, regionLabel?: string) =>
        regionLabel
          ? `Active: ${genderLabel} • ${regionLabel}`
          : `Active: ${genderLabel}`,
      standardSummary: 'Active: Standard Voice (Free)',
      unlockCta: 'Unlock Pro'
    },
    upgrade: {
      title: 'Upgrade to Toorex Pro',
      price: '$9.99 AUD / month',
      subtitle: 'Secure In-App Purchase billed via Apple App Store or Google Play. Cancel anytime.',
      feature1: '100 recordings per month (50x Free tier)',
      feature2: '3–5 minutes per recording (5-minute cap)',
      feature3: 'Unlock Premium Studio AI Voices (Male/Female, North/South)',
      feature4: '100% ad-free experience (no banners or interstitials)',
      fairUseTitle: 'Fair Use Policy',
      fairUseBody:
        'Pro includes up to 100 recordings/month, up to 5 minutes per recording, and a 1 request/minute anti-spam limit to guarantee reliable performance for all users.',
      subscribeBtn: 'Subscribe via Store',
      restoreBtn: 'Restore Purchases',
      closeBtn: 'Close'
    },
    deleteAccount: {
      title: 'Permanently delete account?',
      warning:
        'This permanently deletes your account, all saved scripts, and quota data. If you have an active Pro subscription, remember to cancel renewal in your Apple ID or Google Play settings.',
      inputHint: 'Type DELETE to confirm:',
      confirmWord: 'DELETE',
      confirmBtn: 'Confirm Permanent Deletion',
      cancelBtn: 'Cancel'
    }
  }
} as const;

export function getStrings(lang: UiLanguage) {
  return STRINGS[lang];
}
