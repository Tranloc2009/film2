# Kiến trúc TWIST FACTORY

Ứng dụng dùng React, TypeScript và Vite cho giao diện. Node.js phục vụ giao diện và API cục bộ trên `127.0.0.1:4177` (và hỗ trợ `--dev` trên cổng `3000` cho môi trường xem trước). Hàng đợi chạy tuần tự từng tác vụ; trạng thái lưu trong JSON qua tệp tạm và đổi tên nguyên tử. Trình dựng dùng Chrome hoặc Edge, Remotion và FFmpeg đi kèm.

```text
Tự động / Từ ý tưởng → Google Gemini (@google/genai, JSON Schema, tối đa 1 lần tự sửa)
                       → Bước A: Xem trước & chỉnh sửa trong Studio
                       → Bước B: Duyệt kịch bản (hoặc tự động duyệt) ┐
Nhập văn bản / JSON / Kịch bản mẫu (ngoại tuyến)                     ├→ Kiểm tra Story
                                                                     └→ Kế hoạch cảnh
  → TTS cục bộ (Piper / eSpeak NG) hoặc WAV nhập → Đo timeline → Trộn âm → Cue phụ đề
  → Remotion SVG → FFmpeg H.264/AAC → Đọc và lấy mẫu QA → Gói phim
```

- `src/schema.ts` định nghĩa schema chuẩn (`storySchema`) kiểm tra danh tính nhân vật, bối cảnh, góc máy, đạo cụ, ánh sáng, âm thanh, nhịp truyện, thứ tự cú twist và tham chiếu manh mối.
- `src/story.ts` tích hợp Google Gemini Developer API qua SDK chính thức `@google/genai` trên máy chủ, ưu tiên Interactions API (`ai.interactions.create` với `response_format` sinh từ `storySchema`, `store: false`) và fallback có kiểm soát sang `ai.models.generateContent` khi model tùy chỉnh yêu cầu. Giới hạn tối đa 1 lần tự sửa khi lỗi JSON/schema, xử lý HTTP 429/403/404/timeout/hủy an toàn, ghi nhận token thực tế từ SDK và cache kịch bản hợp lệ theo phiên bản prompt + model + tham số trong `data/ai-cache`. Giữ nguyên luồng `importStory()` ngoại tuyến.
- `launch/env.mjs` và `launch/studio.mjs` nạp tệp `.env` cục bộ trên Windows trước khi khởi chạy `src/server.ts` mà không ghi đè biến môi trường sẵn có (như Secrets trên Google AI Studio) và không ghi log khóa API.
- `src/assets.ts`, `src/art.tsx`, `src/remotion.tsx` lưu rig 2D, phối màu, môi trường nhiều lớp và chuyển động theo khung. Hai phim mẫu là dữ liệu trong `src/examples.ts`.
- `src/voice.ts` dùng hợp đồng provider trả WAV. `src/piper-local.ts` kết nối Piper chạy cục bộ và tái sử dụng tiến trình qua các câu. `src/audio.ts` đo WAV, ghép nhạc và hiệu ứng, giảm nền khi thoại, đồng bộ các khoảng dừng và sinh SRT ở 30 fps.
- `src/queue.ts` giữ checkpoint trong `data/checkpoints/<jobId>/story.json`, WAV cache trong `data/audio-cache`, cache biên kịch trong `data/ai-cache`. Kịch bản đã duyệt hoặc đã lưu checkpoint không bao giờ gọi lại Gemini khi thử lại render.
- `src/render.ts` mã hóa, đo luồng và trích khung đại diện. Báo cáo chia kiểm tra đo được với các mục cần người xem.
- `src/server.ts` bảo mật khóa `GEMINI_API_KEY` hoàn toàn trên máy chủ (không trả về qua `/api/state`, không lưu vào `data/state.json`), cung cấp `POST /api/gemini-check` (chỉ chạy khi người dùng bấm kiểm tra), `POST /api/story/generate`, `POST /api/jobs` và phát MP4 theo byte-range.
- Bản sao lưu cục bộ giữ phim do hàng đợi tạo, checkpoint và WAV nhập. Khôi phục chỉ bổ sung những tập chưa có, giữ cài đặt của studio hiện tại.
