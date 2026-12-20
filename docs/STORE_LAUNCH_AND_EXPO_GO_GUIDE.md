# Hướng dẫn Chạy thử bằng Expo Go & Xuất bản App Store / Google Play

## Phần A — Dùng thử ngay trên điện thoại bằng Expo Go (Quét mã QR)

1. **Cài ứng dụng Expo Go** miễn phí trên điện thoại từ App Store (iPhone) hoặc Google Play (Android).
2. **Tải thư mục `voicescript-ai` về máy tính cá nhân** (cùng mạng Wi-Fi với điện thoại) rồi mở 2 cửa sổ dòng lệnh (Terminal):
   - **Cửa sổ 1 — Chạy Backend bảo mật:**
     ```bash
     cd voicescript-ai/backend
     npm install
     npm run dev
     ```
     *(Mặc định chạy ở cổng `8080`. Muốn dùng Gemini Flash thật ngay tại máy, tạo file `.env` từ `.env.example` và điền `GEMINI_API_KEY=...`, `AI_MODE=live`.)*
   - **Cửa sổ 2 — Chạy Expo & hiện mã QR:**
     ```bash
     cd voicescript-ai/mobile
     npm install
     npx expo start
     ```
     *(Nếu dùng điện thoại ngoài mạng Wi-Fi công ty/khác mạng, chạy `npx expo start --tunnel`.)*
3. **Quét mã QR:**
   - **iPhone:** Mở ứng dụng Camera mặc định → chiếu vào mã QR hiện trên màn hình → bấm mở bằng **Expo Go**.
   - **Android:** Mở ứng dụng **Expo Go** → chọn **Scan QR code** → quét mã QR.
4. **Kết nối Backend trên điện thoại thật:**
   - Tại màn hình đăng nhập trong app, bấm mở mục **"Địa chỉ Backend API"** và nhập `http://<IP_MÁY_TÍNH_CỦA_BẠN>:8080` (ví dụ `http://192.168.1.15:8080`) hoặc nhập URL Cloud Run sau khi triển khai ở Phần B.

---

## Phần B — Triển khai Backend lên Google Cloud (`project-06e7aa23-67ed-4e16-802`)

1. Cài đặt Google Cloud CLI (`gcloud`) và đăng nhập: `gcloud auth login`.
2. Lưu khóa Gemini API vào Google Cloud Secret Manager (tuyệt đối không đưa vào app điện thoại):
   ```bash
   printf 'DÁN_GEMINI_API_KEY_CỦA_BẠN_VÀO_ĐÂY' | gcloud secrets create GEMINI_API_KEY --project=project-06e7aa23-67ed-4e16-802 --data-file=-
   ```
3. Chạy kịch bản triển khai tự động của Agent DevOps:
   ```bash
   cd voicescript-ai/devops
   chmod +x deploy-gcp.sh
   ./deploy-gcp.sh
   ```
4. **Bật Budget Alert trên Google Cloud Console** (Billing → Budgets & alerts → Create budget → đặt mốc \$30 AUD/tháng, cảnh báo ở 50%, 80%, 100%).

---

## Phần C — Đóng gói & Nộp lên Apple App Store & Google Play (EAS Build)

1. Đăng ký tài khoản **Apple Developer Program** (\$99 USD/năm) và **Google Play Console** (\$25 USD đóng 1 lần) + đăng ký **Apple Small Business Program** để giảm phí hoa hồng từ 30% xuống 15%.
2. Cập nhật URL Cloud Run thực tế và URL Chính sách bảo mật thực tế vào `mobile/eas.json` và `mobile/app.json`.
3. Chạy lệnh đóng gói trên đám mây (không cần máy Mac cho Android; EAS hỗ trợ cả iOS):
   ```bash
   cd voicescript-ai/mobile
   npx eas-cli@latest login
   npx eas-cli@latest build --platform all --profile production
   npx eas-cli@latest submit --platform ios
   npx eas-cli@latest submit --platform android
   ```
