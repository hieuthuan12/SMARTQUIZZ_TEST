BO FILE CAP NHAT WEB KIEM TRA TOAN BAO MAT

CẤU TRÚC
- index.html: giao diện thi và quản trị.
- api/exam.js: tải đề, lưu đề, danh sách đề, bắt đầu lượt thi.
- api/grade.js: nộp bài và chấm điểm.
- api/review.js: xem lại bài, công bố kết quả.
- api/check-password.js: xác thực mật khẩu giáo viên/trình chiếu; HTML gọi endpoint này.
- api/_gas.js: kết nối Vercel đến Google Apps Script theo khối.
- gas/Code.gs: mã Google Apps Script.
- package.json: cấu hình ES module.

QUAN TRỌNG KHI ĐƯA LÊN GITHUB
1. Giải nén ZIP.
2. Mở thư mục secure_exam_updated bên trong ZIP.
3. Đưa các file và thư mục BÊN TRONG secure_exam_updated lên thư mục gốc (root) của repository GitHub; không để nguyên một lớp thư mục lồng nếu Vercel Root Directory đang đặt ở root.
4. Cấu trúc GitHub sau khi upload phải có index.html, package.json, api/ và gas/ ở cùng cấp.
5. Không đưa mật khẩu, EXAM_API_SECRET hoặc file đáp án riêng vào GitHub public.

VERCEL ENVIRONMENT VARIABLES
- EXAM_API_SECRET: chuỗi bí mật dùng giữa Vercel và GAS; đặt cùng giá trị trong GAS Script Properties.
- TEACHER_SYNC_KEY: khóa riêng cho thao tác giáo viên công bố bài qua api/review.js.
- ADMIN_PASSWORD: mật khẩu quản trị HTML khi mở website Vercel.
- PRESENT_PASSWORD: mật khẩu cho chế độ trình chiếu; nếu muốn dùng chung thì đặt cùng ADMIN_PASSWORD.
- GAS_URL_K6: URL Web App GAS của khối 6.
- GAS_URL_K7: URL Web App GAS của khối 7.
- GAS_URL_K8: URL Web App GAS của khối 8.
- GAS_URL_K9: URL Web App GAS của khối 9.
- GAS_WEBAPP_URL: URL chung dự phòng nếu các GAS_URL_Kx không đặt riêng.

Mỗi biến URL GAS phải là URL Web App kết thúc bằng /exec, không phải URL trang chỉnh sửa Apps Script.
Vercel: Project > Settings > Environment Variables. Chọn Production, Preview, Development tùy nhu cầu; sau khi thay đổi biến cần Redeploy.

GOOGLE APPS SCRIPT
1. Mở Apps Script tương ứng với từng Google Sheets.
2. Dán code gas/Code.gs, lưu.
3. Project Settings > Script Properties, thêm EXAM_API_SECRET với giá trị giống Vercel.
4. Nếu mỗi khối dùng Spreadsheet riêng, đặt SHEET_ID_K6, SHEET_ID_K7, SHEET_ID_K8, SHEET_ID_K9. Nếu GAS project chỉ phục vụ một khối, có thể đặt SPREADSHEET_ID.
5. Deploy > New deployment > Web app; Execute as Me; Who has access Anyone (GAS vẫn kiểm tra secret trong request).
6. Sao chép URL /exec vào biến GAS_URL_Kx tương ứng ở Vercel.

FILE ĐỀ VÀ ĐÁP ÁN
Trong giao diện quản trị > Google Sheets & Xuất File > chọn đề > bấm “Tách Đề HS & Đáp án Server (.json)”.
HTML tải 2 file theo mẫu:
- exam_student_<testId>.json: đề không chứa đáp án, có thể dùng cho dữ liệu phía học sinh.
- answer_key_server_<testId>.json: đáp án và lời giải; phải giữ riêng tư, KHÔNG đưa vào public/ hoặc GitHub public.

Ví dụ tên đề KTTX Toán 8 Chương 5: Dữ liệu và biểu đồ:
- exam_student_K8_KTTX_C5_DULIEU_BIEUDO.json
- answer_key_server_K8_KTTX_C5_DULIEU_BIEUDO.json
Tên file thực tế được tạo dựa trên testId của đề đang chọn trong ứng dụng.

LƯU Ý VỀ JSON
Các file export của HTML có schema riêng: đề gồm testId, title, grade, schoolYear, questions; đáp án gồm testId, title, questions. Không tự đổi tên trường hoặc tự đưa correctAnswer vào file đề học sinh.
Bản API hiện tại lưu đề và đáp án bảo mật vào Google Sheets thông qua action save_exam; file export tách đề là gói dữ liệu để lưu/trao đổi, không tự động được đọc từ Vercel chỉ vì upload vào GitHub. Nếu muốn endpoint tự tải trực tiếp 2 file JSON theo testId, cần bổ sung luồng đọc file vào API riêng.

KIỂM TRA SAU DEPLOY
- Truy cập website Vercel, thử đăng nhập quản trị bằng ADMIN_PASSWORD.
- Mở chế độ trình chiếu và thử PRESENT_PASSWORD.
- Bật chế độ bảo mật, tải đề, bắt đầu làm và nộp bài.
- Kiểm tra SYS_EXAMS, SYS_QUESTIONS, SYS_ANSWER_KEY, SYS_ATTEMPTS và tab kết quả trong Google Sheets.
- Nếu đổi Environment Variables, Redeploy Vercel.
