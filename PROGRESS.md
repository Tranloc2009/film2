# Tiến độ triển khai

**Giai đoạn hiện tại** — Đã nâng cấp hoàn toàn hệ thống biên kịch sang **Google Gemini Developer API (`@google/genai`)** với quy trình 2 bước (viết & xem trước kịch bản → chỉnh sửa & duyệt → dựng phim), gỡ bỏ hoàn toàn phụ thuộc vào mô hình ngôn ngữ cục bộ. Các hạng mục phụ thuộc khóa API thật hoặc đánh giá nghệ thuật được liệt kê trong `KNOWN_ISSUES.md`.

| Giai đoạn | Kết quả |
| --- | --- |
| A — Nền tảng | Remotion dựng MP4 từ SVG theo khung. Build React/Vite chạy. |
| B — Chuyển động | 6 kiểu nhân vật, 12 bối cảnh, động tác theo dữ liệu, máy quay, hiệu ứng và đạo cụ dùng chung. |
| C — Phim hoàn chỉnh | Hai gói phim H.264/AAC, TTS tiếng Việt, SRT, thumbnail, nguồn tài nguyên và báo cáo. |
| D — Gemini AI & Tự động hóa | Tích hợp `@google/genai` (Interactions API + JSON Schema từ `storySchema`), quy trình duyệt kịch bản 2 bước trong Studio, tự động duyệt & chạy lô có xác nhận, cache theo model/tham số, giới hạn 1 lần tự sửa, kiểm thử tự động toàn bộ lỗi API/schema/cache/checkpoint. |
| E — Studio | Giao diện tiếng Việt, màn xem trước & chỉnh sửa kịch bản Gemini (cú twist, manh mối, kiểm tra chất lượng), trang cài đặt Gemini an toàn, màn xem phim, thư viện, launcher Windows hỗ trợ `.env`. |
| F — QA | Kiểm tra khung đại diện, phụ đề và luồng âm. Thử đóng rồi mở lại khi đang render, phát byte-range, duyệt, sao lưu và phục hồi. |

**Quyết định kỹ thuật** — SVG có rig 2D chạy theo khung. Lưu trạng thái trong JSON ghi theo cơ chế tệp tạm. TTS tiếng Việt cục bộ bằng Piper VAIS-1000 / eSpeak NG. Biên kịch AI dùng Google Gemini API hoàn toàn trên máy chủ (`process.env.GEMINI_API_KEY`, mặc định model Flash `gemini-4-hydrogen`, hỗ trợ đổi model trong Cài đặt). Không lưu API key vào `data/state.json` hay mã nguồn trình duyệt.

**Lỗi đã sửa** — Bộ FFmpeg đi kèm thiếu một số bộ lọc, vì vậy QA lấy mẫu bằng scale, tốc độ đầu ra và image2pipe. Góc cận ban đầu cắt chữ trên điện thoại. Máy quay hiện căn theo vùng chứa nhân vật và đạo cụ có chữ.

**Đo trên máy thử** — Tập 1: 49,966667 giây, thời gian dựng 221,131 giây, 6 cảnh, 17 đoạn WAV, 18 cue phụ đề. Tập 2: 32,066667 giây, thời gian dựng 107,726 giây, 5 cảnh, 11 đoạn WAV, 11 cue phụ đề. Không phát hiện mẫu đen trong 201 và 130 mẫu kiểm tra tương ứng.

**Còn kiểm thử khi có môi trường** — Chạy một kịch bản trực tiếp với `GEMINI_API_KEY` thật rồi dựng MP4 trọn gói trên Windows có Chrome/Edge, đo hiệu năng trên cấu hình i5-12400F / RTX 3050.

**Kiểm tra tích hợp** — Tạo tập từ JSON với ảnh SVG được nạp, dừng máy chủ khi đang dựng, mở lại và hoàn tất phim 5,2 giây mà không tạo lại WAV. Thử HTTP Range 206, duyệt, sửa phiên bản, hủy batch ba tác vụ và khôi phục phim sang kho trống. Đã xác minh bộ kiểm thử Gemini mocked gồm JSON lỗi, thiếu trường, enum sai, thiếu twist, sai thứ tự manh mối, trùng ID cảnh, lệch thời lượng, thiếu API key, 429, 403, timeout, hủy yêu cầu, tái sử dụng cache và không gọi lại Gemini sau khi duyệt kịch bản.

**Cập nhật giọng kể** — Đã xác minh bộ cài Piper đọc tiếng Việt trên Windows. Cảnh mở đọc gọn, cảnh tiết lộ có khoảng dừng dài hơn và câu kết giảm nhẹ âm lượng. Bản dựng mới của *Tin nhắn từ ngày mai* dài 49,50 giây, 1080 × 1920, 30 fps. Qua kiểm tra kỹ thuật với 20 lời đọc, 20 đoạn phụ đề và đỉnh âm sau mã hóa −3,56 dBFS. Gói phim lưu model đã dùng để lồng tiếng.
