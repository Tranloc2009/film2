# TWIST FACTORY

Studio Windows để tạo phim hoạt hình ngắn dọc 9:16 từ ý tưởng hoặc kịch bản. Studio tích hợp **Google Gemini API** trực tiếp trên máy chủ để viết kịch bản có cú twist theo chuẩn storyboard JSON, cho phép xem trước, chỉnh sửa, duyệt kịch bản rồi dựng video cục bộ bằng Remotion và FFmpeg, lồng tiếng Việt/Anh (Piper / eSpeak NG), trộn nhạc và ghi phụ đề. Chế độ **Nhập kịch bản** và các phim mẫu vẫn hoạt động ngoại tuyến hoàn toàn không cần Gemini API key.

## Mở và tạo phim

1. Trên Windows x64 có Chrome hoặc Edge, chạy **Setup-Studio.cmd** nếu mới giải nén. Nếu chưa có Node.js kèm npm, trình cài đặt dùng bản Node.js 24 di động trong chính thư mục dự án.
2. Để bật AI biên kịch **Google Gemini**, sao chép `.env.example` thành `.env` trong thư mục gốc dự án và điền khóa API:

```env
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-4-hydrogen
```

*(Tệp `.env` đã được đưa vào `.gitignore` và không bao giờ lưu lên Git hoặc gửi sang trình duyệt. Trên Google AI Studio, cấu hình `GEMINI_API_KEY` trong bảng **Settings → Secrets**.)*

3. Chạy **Start-Studio.cmd**. Trình khởi chạy nạp `.env` an toàn và mở Studio tại [127.0.0.1:4177](http://127.0.0.1:4177).
4. Trong **Cài đặt**, kiểm tra kết nối Gemini (bấm **Kiểm tra kết nối Gemini**), chọn model mong muốn, kiểm tra bộ dựng và thư mục lưu phim.
5. Vào **Tạo phim**:
   - **Tự động (Gemini)** hoặc **Từ ý tưởng (Gemini)**: Chọn thể loại, ngôn ngữ, thời lượng (30/45/60 giây), phong cách hình ảnh và bấm **VIẾT KỊCH BẢN BẰNG GEMINI**. Xem trước cốt truyện, các cú twist, manh mối, chỉnh sửa lời kể/thoại trực tiếp rồi bấm **DUYỆT KỊCH BẢN VÀ SẢN XUẤT PHIM** (không gọi lại Gemini sau khi duyệt). Có thể bật **Tự động duyệt và dựng phim** để sản xuất một chạm hoặc chạy theo lô 3/5/7 tập.
   - **Nhập kịch bản**: Dán kịch bản văn bản hoặc JSON và bấm **Bắt đầu sản xuất** (chạy ngoại tuyến không cần API key).
6. Sang **Phim của tôi**, xem, duyệt và xuất MP4. Khi cần tắt Studio, chạy **Stop-Studio.cmd**. Studio tự khôi phục từ checkpoint khi mở lại.

## Kịch bản và tài nguyên

Đối với kịch bản văn bản, tách cảnh bằng dòng trống. Một dòng `Tên nhân vật: câu thoại` gắn lời thoại cho nhân vật đó. Ví dụ:

```text
Tiêu đề: Chiếc chìa khóa đổi màu

Cảnh 1 — Nhà kho
Một chiếc chìa khóa trên bàn vừa đổi màu.
Vy: Chiếc này lúc nãy còn bằng bạc mà.

Cảnh 2 — Văn phòng
Vy mở cửa. Trong phòng, chiếc đồng hồ đang chạy ngược.
Vy: Ai đã chỉnh lại giờ?
```

Đối với kịch bản JSON, dùng **Sao chép prompt mẫu** để lấy schema và hướng dẫn tạo phân cảnh. Storyboard mẫu đầy đủ nằm trong `src/examples.ts` và `outputs/episode-0001/storyboard.json`. Khi muốn nhập lại bản xuất, dùng object `story` bên trong `storyboard.json`.

- **Ảnh nền** nhận PNG hoặc SVG tĩnh tối đa 768 KB trong **Cài đặt nâng cao**. Ảnh được dùng làm lớp nền chung cho phim.
- **Giọng thu sẵn** nhận WAV PCM 16-bit, mono hoặc stereo, 8–96 kHz, tối đa 35 giây cho một cảnh. Dán lời kể tương ứng trong kịch bản để tạo phụ đề. Kịch bản văn bản dùng mã `scene-1`, `scene-2`…
- **Sửa phim** trong cửa sổ xem lại. Có thể đổi lời thoại, giọng kể, bối cảnh, góc máy, chuyển động và biểu cảm. Mỗi lần dựng tạo một thư mục mới.
- **Sao lưu** trong **Cài đặt**. Bản sao có phim do hàng đợi tạo, ảnh nền, WAV nhập và checkpoint. Giữ một bản của thư mục con trong `data/backups`. Chép bản đó vào cùng vị trí của Studio mới rồi chọn **Khôi phục tập còn thiếu**.

## Gemini AI biên kịch và giọng đọc cục bộ

- **AI biên kịch (Google Gemini):** Studio dùng SDK chính thức `@google/genai` trên máy chủ (`src/story.ts`), ưu tiên Interactions API với structured JSON output khớp trực tiếp `storySchema`. Không cần cài bất kỳ model ngôn ngữ cục bộ nào. Model mặc định là Flash tiết kiệm (`gemini-4-hydrogen`), có thể đổi qua `GEMINI_MODEL` hoặc trong trang **Cài đặt**. Kết quả hợp lệ được lưu cache trong `data/ai-cache` và checkpoint tại `data/checkpoints/<jobId>/story.json` nên việc duyệt kịch bản hoặc thử lại khi lỗi render không bao giờ gọi lại Gemini.
- **Giọng tiếng Việt Piper VAIS-1000:** Chạy `Setup-Voice.cmd` một lần rồi mở lại Studio. Bộ cài tải tệp model 63 MB cùng các thư viện, đọc thử một câu và dùng Piper làm giọng Việt mặc định khi cài xong. [Thẻ model VAIS-1000](https://huggingface.co/rhasspy/piper-voices/blob/main/vi/vi_VN/vais1000/medium/MODEL_CARD)
- **eSpeak NG:** Cung cấp giọng cơ bản khi chưa cài bộ Piper và cho tiếng Anh. Có thể trỏ tới Piper CLI riêng qua `TWIST_PIPER_EXE` và `TWIST_PIPER_VI_MODEL`. [eSpeak NG](https://github.com/espeak-ng/espeak-ng) · [Thông tin giấy phép giọng Piper](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/COMMERCIAL_USE.md)

## Đầu ra và kiểm tra

Bản Full HD có `final.mp4` và `preview.mp4`. Chế độ chỉ xem trước có `preview.mp4`. Cả hai có thumbnail, SRT, kịch bản, storyboard, metadata, giấy phép tài nguyên, báo cáo kỹ thuật và khung đại diện. Bản chính dùng H.264 / AAC, 1080 × 1920, 30 fps. Giữ cả thư mục tập nếu muốn lưu dự án kèm video.

Nếu lấy mã nguồn từ GitHub, dựng các tập mẫu trong **Thư viện**. Khi Piper đã sẵn sàng, chọn **Tin nhắn từ ngày mai** để dựng kịch bản đã chỉnh nhịp kể.

| Tập | Thời lượng | Bản xuất | Thời gian dựng đo được |
| --- | ---: | --- | ---: |
| Tin nhắn từ ngày mai | 49,97 giây | 1080 × 1920 | 221,1 giây |
| Phòng chờ chuyến số không | 32,07 giây | 540 × 960 | 107,7 giây |

Các số liệu đo trên máy Windows của phiên làm việc, Core i3-1115G4, RAM 8 GB, Intel UHD. Xem `quality-report.json` của từng tập và [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

## Dành cho người phát triển

Node.js 24, npm, Chrome hoặc Edge. Các lệnh dự án gồm `npm ci`, `npm run build`, `npm test`, `npm run start`, `npm run dev` (cổng 3000 cho chế độ xem trước) và `npm run studio` để mở Remotion Studio. `npm run sample -- --first --replace` và `npm run sample -- --second --replace` là lệnh dựng lại hai mẫu tại thư mục chuẩn.

Cổng sản xuất cục bộ mặc định là `4177` (loopback `127.0.0.1`). Tệp nhật ký nằm trong `data/studio.log` và `data/studio-error.log`. Dữ liệu người dùng, tệp `.env`, thông tin launcher và thư viện cài trên máy nằm ngoài Git.
