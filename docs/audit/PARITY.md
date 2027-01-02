# Kiểm tra app mới so với app cũ (parity audit)

Quy tắc: app mới phải giống app cũ 100% (biểu đồ, bố cục, chữ, màn hình phụ). Khi lời khuyên thiết kế khác app cũ thì theo app cũ.
Ngoại lệ duy nhất: phần Hoạch định cung ứng được thiết kế lại có chủ ý, chỉ cần không mất chức năng.

Nguồn đối chiếu: `legacy/app.pretty.js` (số dòng ghi trong ngoặc). Bản mới: `web/`, `supply/`.
Trạng thái: `THIẾU` chưa có · `LỆCH` có nhưng khác · `ĐẠT` đã đối chiếu mã nguồn khớp · `ĐÓNG` đã sửa và kiểm tra lại.
Mức: **P0** sai số liệu hoặc hỏng chức năng · **P1** mất chức năng/màn hình · **P2** lệch chữ hoặc hiển thị.

Bản đối chiếu lần 1: commit `f0fc820`.

## 0. Dữ liệu dùng chung

| ID | Mức | Trạng thái | App cũ | App mới lần 1 |
|---|---|---|---|---|
| D1 | P0 | ĐÓNG | Phân loại sản phẩm lấy từ **Part Master** lần nhập hoàn tất mới nhất: ghép từng dòng bán với Part theo mã, mã chuẩn hoá, rồi tới các tên mô tả không trùng (`$2e` 72775, `Ac` 45233). Từ đó ra tên Collection, danh mục, ngành, trạng thái, nhóm mẹ (sắp theo ABC) và danh mục con (sắp theo nhóm mẹ rồi theo bậc giá) | Đọc `dashboard_shared_config.product_mappings`, bảng này **đang rỗng**. Hậu quả: Sản phẩm & SKU và Ma trận thành "Chưa phân loại" hết, tỷ trọng Foam/Nệm chỉ còn đoán theo tên, bộ lọc Ngành sai |
| D2 | P0 | ĐÓNG | Cách ghép: một `productKey` có nhiều Part thì giữ giá trị khác rỗng đầu tiên của từng trường. Mã chuẩn hoá hoặc mô tả bị trùng thì bỏ qua, không ghép | Chưa có. Phải port đúng quy tắc này |
| D3 | P1 | ĐÓNG | Lưu đệm bộ dữ liệu trong trình duyệt, chỉ tải lại khi có phiên mới (`Sde`, `gO`, `xde`) | Tải lại toàn bộ mỗi lần mở trang |
| D4 | P1 | LỆCH | Bỏ qua phiên nhập không có dòng nào, lấy phiên hoàn tất kế tiếp (`Gb`) | Lấy phiên hoàn tất đầu tiên, không kiểm tra số dòng thực có |
| D5 | P2 | ĐÓNG | Hiện số phiên bản dữ liệu `DỮ LIỆU: R{n} · CẬP NHẬT dd/mm/yyyy` ở chân thanh bên | Hiện chữ "BẢN MỚI · ĐANG CHUYỂN TỪNG MÀN" và một dòng "Dữ liệu: …" trên đầu mỗi màn mà app cũ không có |

Công thức KPI (`Ga`, `kr`, `D4`, `L2e`, `QI`, `I4`, `use`, `nbe`, `rbe`, `tbe`): **ĐẠT**, khớp từng phép tính.

## 1. Khung app

| ID | Mức | Trạng thái | App cũ (73002–73880) | App mới lần 1 |
|---|---|---|---|---|
| S1 | P1 | THIẾU | Đổi ngôn ngữ EN / VI ở thanh bên và màn đăng nhập, nhớ lựa chọn (`american-star-locale`), đổi `html lang`; mọi chữ trong app có 2 bản | Chỉ có tiếng Việt |
| S2 | P1 | ĐÓNG | Nút **In** trên thanh trên: chụp biểu đồ thành SVG, thêm class `printing`, bản in riêng trong CSS; Ctrl+P cũng chạy (`vC`, `WI` 72957) | Không có |
| S3 | P1 | ĐÓNG | Nút **Quản trị dữ liệu** trên thanh trên (người không có quyền nhập thì mở bảng tài khoản) | Không có |
| S4 | P1 | ĐÓNG | Bấm tên người dùng mở **bảng tài khoản** bên phải: tên, email, vai trò, mô tả quyền, nút Đăng xuất (`C0e` 61225) | Nút có nhưng bấm không ra gì |
| S5 | P1 | THIẾU | Nút nổi **Hỏi AI** ở mọi màn, mở bảng trợ lý: ngữ cảnh màn hình (số dòng, R, ngày), hội thoại, câu gợi ý riêng cho 18 màn (`aC` 60677), xoá hội thoại, Enter/Shift+Enter, Esc để đóng, trả lời chạy chữ dần, thông báo lỗi (`O0e` 60889, ngữ cảnh `z2e` 72851). Gửi tới dự án Supabase khác | Không có |
| S6 | P2 | THIẾU | Số lỗi dữ liệu nghiêm trọng (đỏ) cạnh menu Quản trị dữ liệu | Không có |
| S7 | P1 | ĐÓNG | Tài khoản không được xem Tổng quan thì tự chuyển sang màn đầu tiên được cấp | Hiện "Tài khoản chưa được cấp màn hình này" |
| S8 | P2 | LỆCH | Màn chờ có vòng xoay, tiêu đề và mô tả; màn lỗi có nút Chọn file dữ liệu | Chỉ có một dòng chữ |
| S9 | P2 | LỆCH | Dòng lỗi chung có nút Đóng | Không có nút Đóng |
| S10 | P1 | THIẾU | Kiểm tra lại phiên đăng nhập mỗi 30 phút và khi tab khác đăng nhập/đăng xuất | Chỉ kiểm tra lúc mở |

## 2. Đăng nhập (`$0e` 62351)

| ID | Mức | Trạng thái | App cũ | App mới lần 1 |
|---|---|---|---|---|
| L1 | P1 | THIẾU | Nút EN / VI | Không có |
| L2 | P1 | THIẾU | Mở từ liên kết mời/đặt lại mật khẩu thì ra màn **Tạo mật khẩu** (nhập 2 lần, tối thiểu 10 ký tự), xong quay về đăng nhập | Không có |
| L3 | P2 | LỆCH | Lỗi tách 2 loại: sai mật khẩu / không kết nối được | Luôn báo sai mật khẩu, kể cả khi mất mạng |
| L4 | P2 | THIẾU | Đăng xuất xong báo "Bạn đã đăng xuất an toàn." | Không có |

## 3. Phạm vi phân tích (`F2e`, `H2e`, `G2e` 73985–74425)

| ID | Mức | Trạng thái | App cũ | App mới lần 1 |
|---|---|---|---|---|
| F1 | P1 | ĐÓNG | **Biểu đồ dòng thời gian** dưới bộ lọc: cột doanh thu từng tháng, bấm cột để chọn tháng; 4 nút xu hướng (Mới phát triển, Đang tăng trưởng, Đang suy giảm, Ổn định; luôn giữ ít nhất 1) làm mờ cột khác; dòng "Kỳ chọn … · So với …"; chú giải; tooltip; trạng thái trống | Không có |
| F2 | P1 | ĐÓNG | Kỳ nhanh: 3M, 6M, 12M, Lũy kế 2026, **Năm 2025**, Toàn kỳ | 3T, 6T, 12T, Lũy kế, Tất cả; thiếu Năm 2025 |
| F3 | P2 | LỆCH | Đếm bộ lọc tính cả ô "Bao gồm dữ liệu tương lai" | Không tính |
| F4 | P2 | LỆCH | Danh sách trong các ô lọc thu theo Ngành đang chọn | Luôn hiện toàn bộ |
| F5 | P2 | LỆCH | Ô nhân viên bị khoá có chú thích "Tài khoản chỉ được xem dữ liệu của …" | Không có |

## 4. Màn bán hàng

| ID | Mức | Trạng thái | App cũ | App mới lần 1 |
|---|---|---|---|---|
| O1 | - | ĐẠT | Tổng quan điều hành: 8 KPI, dải Foam/Nệm, Nhịp doanh thu, Tóm tắt tự động, 2 bảng xếp hạng, biểu đồ tròn (`K2e`). Các biểu đồ ở màn này **không** mở màn hình phụ ở app cũ | Mã khớp; số Foam/Nệm phụ thuộc D1 |
| C1 | P1 | ĐÓNG | Hiệu suất bán hàng: bấm chấm trên đường của từng Sales mở màn hình phụ (`$2` 75709) | Không bấm được |
| C2 | P2 | ĐÓNG | Bảng chi tiết: biểu tượng mở ở mỗi dòng, phím Space cũng mở; dòng phụ chỉ ghi "N đối tượng đã xếp hạng" | Thiếu biểu tượng, thiếu Space, thêm chữ |
| C3 | P2 | ĐÓNG | Tooltip xếp hạng hiện tên đầy đủ | Kiểm tra lại khi chạy |
| M1 | P2 | LỆCH | Ma trận: câu mô tả đầy đủ "…số lượng đã giao sau khi gom." | Khác câu cuối |
| G1 | P2 | LỆCH | Khu vực: dòng phụ có "· màu đậm theo doanh thu"; mô tả "dữ liệu thiếu thông tin địa lý" | Khác chữ |

### Màn hình phụ khi bấm (`ZI` 75059)

| ID | Mức | Trạng thái | App cũ | App mới lần 1 |
|---|---|---|---|---|
| X1 | P1 | ĐÓNG | Biểu đồ dự báo: Thực tế là **vùng tô** xanh, Dự báo là đường đứt cam, có **vạch dọc** ở tháng thực tế cuối, trục `YY/MM`, cao 260. Không có dải dao động | Thực tế là đường, thêm dải dao động, thiếu vạch dọc, trục khác, cao 250 |
| X2 | P2 | ĐÓNG | Ô "So với 3 tháng trước": chú thích "Độ dao động khoảng x%" ; dấu trừ "−" | "Xu hướng …" |
| X3 | P2 | ĐÓNG | Chân biểu đồ 2 ý: tên phương pháp và "Xu hướng: tăng/giảm/đi ngang" | Một đoạn văn khác |
| X4 | P2 | ĐÓNG | Biểu đồ tháng: tooltip không có chữ "Tháng", cột rộng tối đa 32, trục phải định dạng số | Rộng 34, trục phải để thô |
| X5 | P2 | ĐÓNG | Ngày giao dịch dạng `YYYY-MM-DD` | `DD/MM/YYYY` |
| X6 | P1 | LỆCH | Bấm nhóm "(Chưa khai báo)" trong Ma trận: app cũ so tên không khớp nên ra trống | App mới đã sửa để ra đúng dữ liệu. Giữ bản mới |

## 5. Quản trị hệ thống

### 5.1 Master Data (`obe` 76807)

| ID | Mức | Trạng thái | App cũ | App mới lần 1 |
|---|---|---|---|---|
| MD1 | P1 | ĐÓNG | Nút **Xuất Excel**: file `American-Star-Part-Master-R{n}.xlsx`, đủ cột gốc, ô phân loại còn thiếu tô vàng | Không có |
| MD2 | P1 | ĐÓNG | Khối đầu trang màu (`master-data-hero`) với 4 số | Dùng khối khác |
| MD3 | P1 | ĐÓNG | Sửa Part bằng **ngăn kéo bên phải** (`master-edit-drawer`): Mô tả nhiều dòng, **UOM**, Loại Part, CF-Part Group, Lead time, Ngành, Collection, Product Model (có chú thích), Nhóm mẹ, Danh mục, Trạng thái, ô Forecast = Yes có chú thích | Sửa trong khung đầu trang, thiếu UOM |
| MD4 | P2 | ĐÓNG | Bảng 13 cột có UOM, nút bút chì cạnh mã, nhãn Forecast Yes, tối đa 1.000 dòng và câu báo giới hạn | Thiếu UOM, cột Sửa riêng, 500 dòng |
| MD5 | P2 | ĐÓNG | Dòng nguồn "tên file · R{n} · ngày giờ"; ô tìm và 2 ô lọc nằm một hàng; đếm "N dòng" | Bố cục khác |

### 5.2 Cài đặt Forecast (`C2e` 71638)

| ID | Mức | Trạng thái | App cũ | App mới lần 1 |
|---|---|---|---|---|
| FS1 | P1 | ĐÓNG | **Bảng mùa vụ 12 tháng** gồm hàng nhập hệ số và 8 hàng tham khảo: mùa vụ theo SO, Actual SO, mùa vụ theo Qty, Actual Qty của năm trước và năm nay (`z0e` 62701) | Chỉ có 12 ô nhập |
| FS2 | P1 | ĐÓNG | Nút **Sao chép năm trước** / **Sao chép năm nay** vào bản nháp | Không có |
| FS3 | P1 | ĐÓNG | Khối **Cách tính dễ hiểu**: 4 bước, công thức, ví dụ ECOFLEX 10 TWIN, ghi chú | Không có |
| FS4 | P1 | ĐÓNG | Ánh xạ lịch sử: thẻ riêng, ví dụ, ô tìm có gợi ý theo Collection từ Part Master, bắt buộc chọn từ danh sách, báo khi thiếu | Gợi ý lấy từ tên sản phẩm bán hàng chứ không phải Product Model; không kiểm tra |
| FS5 | P2 | ĐÓNG | Khối đầu trang có ngày giờ lưu Supabase; câu báo tài khoản chỉ xem | Bố cục khác |

### 5.3 Quản trị dữ liệu (`U2e` 73880)

| ID | Mức | Trạng thái | App cũ | App mới lần 1 |
|---|---|---|---|---|
| DM1 | P1 | ĐÓNG | 5 thẻ con: Nguồn dữ liệu đầu vào, Chất lượng dữ liệu, Từ điển chỉ số, Đồng bộ Supabase, Hướng dẫn sử dụng | Chỉ một trang |
| DM2 | P0 | ĐÓNG | **Nhập file ngay trên app** cho cả 5 nguồn: Part Master, Tồn kho, Purchasing, Bán hàng, BOM (`Zpe` 53067, cách đọc từng file: `X_`, `f3`, `Fpe`, `Gpe`, `Kpe`; cách ghi: `nfe`, `efe`, `Jde`, `afe`). Kiểm tra lại số dòng rồi mới kích hoạt | Chỉ nhập được file bán hàng; 3 nguồn trỏ về app cũ |
| DM3 | P1 | ĐÓNG | Mỗi nguồn một thẻ: tên, file mẫu, R{n}/CHƯA CÓ, mô tả, file hiện tại, cập nhật lúc, phạm vi, tiến độ, nút Tải file mới; nút Làm mới trạng thái; ô Quy tắc quản trị | Bảng |
| DM4 | P1 | ĐÓNG | **Chất lượng dữ liệu**: tổng cảnh báo và 8 thẻ kiểm tra có mức độ, số dòng, tỷ lệ (`R4` 40362, `cbe` 77818) | Không có |
| DM5 | P1 | ĐÓNG | **Từ điển chỉ số**: bảng 8 chỉ số × 5 cột và khối Mô-đun dữ liệu tương lai (`pbe` 78599, `hbe`) | Không có |
| DM6 | P1 | LỆCH | **Đồng bộ Supabase**: cài đặt kết nối, Kiểm tra kết nối, Lưu, trạng thái tải, nút Tải dữ liệu hiện tại, khối mô hình lưu trữ (`dbe` 77935) | Không có |
| DM7 | P1 | LỆCH | **Hướng dẫn sử dụng**: 6 bước, 4 nút đi nhanh, 4 câu hỏi thường gặp (`fbe` 78214) | Không có |

### 5.4 Quản trị tài khoản (`R0e` 61707)

| ID | Mức | Trạng thái | App cũ | App mới lần 1 |
|---|---|---|---|---|
| A1 | P1 | ĐÓNG | Sửa ngay trong bảng: họ tên, vai trò, bật/khoá, Sales Person, nút Lưu từng dòng; bấm "N màn hình" thì mở hàng chi tiết | Chọn dòng rồi sửa ở khung riêng |
| A2 | P1 | ĐÓNG | Hàng chi tiết: đặt lại mật khẩu, màn hình chia 3 nhóm, nút Chọn tất cả / Bỏ chọn, ghi chú quyền của quản trị viên | Danh sách phẳng, không có 2 nút |
| A3 | P0 | ĐÓNG | **Không cho tự đổi vai trò hoặc tự khoá** chính tài khoản đang dùng | Không chặn: quản trị viên có thể tự khoá mình |
| A4 | P2 | ĐÓNG | Mật khẩu tối thiểu 8 ký tự, hiện chữ để chuyển cho người dùng | Tối thiểu 10, che chữ |
| A5 | P2 | ĐÓNG | Khối đầu trang với tổng tài khoản, thứ tự ô, câu chữ | Bố cục khác |

## 6. Hoạch định cung ứng (được thiết kế lại; chỉ kiểm tra mất chức năng)

| ID | Mức | Trạng thái | App cũ | App mới lần 1 |
|---|---|---|---|---|
| SP1 | P1 | ĐÃ KHỚP (lần 5) | **BOM** (`H0e` 63695): 5 KPI, thẻ Cấu trúc / Nhiều tầng / Đã bỏ qua, lọc trạng thái, tìm; mở dòng xem các phương thức và từng lớp vật tư; **chọn BOM dùng cho MRP** (`ife`, bảng lựa chọn BOM) | Menu có, bấm vào báo "đang chuyển" |
| SP2 | P1 | ĐÃ KHỚP (lần 5) | **Nhu cầu vật tư** (`K0e` 64726): 4 KPI, chọn năm, lọc nhóm, tìm, bảng theo tháng gom CF-Part Group, mở dòng xem thành phẩm tạo ra nhu cầu | Menu có, bấm vào báo "đang chuyển" |
| SP3 | P1 | ĐÃ KHỚP (lần 5) | **Ongoing** (`p2e` 67195): 5 KPI, 3 thẻ trạng thái 10/20/40, lịch hàng về theo tháng, 3 ô lọc + tìm, bảng 12 cột, đánh dấu quá lịch | Menu có, bấm vào báo "đang chuyển" |
| SP4 | P1 | ĐÃ KHỚP (lần 5) | **Quản lý NCC** (`v2e` 68507): thẻ Tổng quan NCC (4 KPI, 3 biểu đồ, danh sách mở rộng, NCC theo nhóm) và So sánh giá theo CF-Part Group (ma trận giá, mở tới từng Part), ô lọc, ẩn NCC ngưng giao dịch, **Xuất Excel 2 sheet** | Chỉ có Lead time & chính sách |
| SP5 | P1 | ĐÃ KHỚP (lần 5) | **Màn hình phụ NCC** (`m2e` 67607), mở khi bấm cột biểu đồ, tên NCC hoặc ô giá: 6 KPI; thẻ Phân tích giá (giá trị theo tháng, lịch sử giá từng Part, cơ cấu nhóm, Part đổi giá mạnh), PO đã mua, Chi tiết dòng PO | Không có |
| SP6 | P1 | ĐÃ KHỚP (lần 5) | **Tồn kho** (`x2e` 69980): 4 KPI, biểu đồ theo location, cơ cấu UOM, bảng lọc/tìm, phân trang 100 dòng | Chỉ có màn nạp file |
| SP7 | P1 | THAY BẰNG MÀN MỚI (lần 8) | **Forecast** (`B0e` 63028): bảng Actual + Forecast 2026–2027 theo Part, qty và $, gộp theo Collection, tổng năm, lọc danh mục/Collection, tìm, cảnh báo dữ liệu thưa, ghi chú mượn lịch sử | Có bảng forecast số lượng theo phiên bản, tìm theo mã. Xác nhận khi đọc `vForecast`: thiếu Actual cạnh Forecast, giá trị $, tổng từng năm, gộp theo Collection, lọc danh mục/Collection |
| SP8 | P1 | THAY BẰNG MÀN MỚI (lần 8) | **MRP** (`i2e` 66105): mức dịch vụ, sai số forecast, độ lệch lead time, tồn an toàn, MOQ và lead time sửa ngay trong bảng, lọc trạng thái/nhóm, bảng "Cách ra con số", cảnh báo thiếu khẩn và lệch UOM | Đã đọc `supply/app.js` và `packages/mrp-engine`: bộ tính có hỗ trợ tồn an toàn theo mức dịch vụ nhưng **màn hình không có chỗ chỉnh** mức dịch vụ, sai số forecast, độ lệch lead time. MOQ chỉ sửa được qua file Excel mẫu (`vLt` chỉ hiển thị). Bảng MRP không có tìm, lọc trạng thái, lọc nhóm. Không thấy cảnh báo lệch UOM |
| SP9 | - | THAY BẰNG MÀN MỚI (lần 8) | Tổng quan cung ứng của app cũ chỉ là khung trống "Đang chờ format dữ liệu" | Bản mới đầy đủ hơn |

## 7. Lần 2: chạy hai app cạnh nhau (commit `b1847e6`)

Cách làm: chạy bản cũ (từ `main`) và bản mới (`web/`) trên máy kiểm tra bằng Chromium, mọi yêu cầu Supabase được trả lời bằng cùng một bộ dữ liệu bán hàng, Part Master thì dùng dữ liệu giả lập, đồng hồ cố định cùng ngày. So từng chữ, từng số trong nội dung màn hình rồi so ảnh chụp.

Kết quả **ĐẠT**:

- 6 màn bán hàng × 12 cách lọc (3M, 6M, 12M, lũy kế, năm 2025, Foam, Nệm + 12M, một nhân viên + 6M, một bang, tìm kiếm + dữ liệu tương lai, khoảng ngày tự chọn, không có kết quả): số liệu khớp hết. Chỉ lệch các chữ ghi ở V3 và V6.
- D1/D2: Foam/Nệm, danh mục, trạng thái và nhóm mẹ khớp app cũ khi lấy từ Part Master.
- F1: bấm cột chọn tháng, tô màu, 4 nút xu hướng (giữ ít nhất 1), Đặt lại: giống hệt.
- Tooltip của Nhịp doanh thu, Tỷ trọng ngành, Xếp hạng, đường theo thời gian: khớp.
- Màn hình phụ mở từ dòng bảng, cột biểu đồ, thẻ sản phẩm và nhóm ma trận, đóng bằng Esc: KPI và số dự báo khớp. Còn lệch X1–X5.
- Điện thoại 390 px (đầu màn Tổng quan): bố cục khớp, không tràn ngang.

Lệch mới tìm thấy:

| ID | Mức | Trạng thái | App cũ | App mới |
|---|---|---|---|---|
| V1 | P2 | ĐÓNG | Biểu tượng menu, nút Đặt lại, tài khoản, "Hành động" (Tóm tắt tự động), thẻ Quản trị dữ liệu | Dùng biểu tượng khác ở phần lớn mục |
| V2 | P2 | ĐÓNG | Menu Quản trị hệ thống: Cài đặt Forecast đứng trước Master Data | Thứ tự ngược |
| V3 | P2 | ĐÓNG | Không có dòng "Dữ liệu: …" trên đầu màn | Thừa dòng này, đẩy nội dung xuống (xem D5) |
| V4 | P2 | LỆCH | Tiêu đề nhóm "Hoạch định cung ứng", "Quản trị hệ thống" luôn hiện, kể cả khi tài khoản không có màn nào trong nhóm | Ẩn nhóm trống. Đề nghị giữ bản mới |
| V5 | P1 | ĐÓNG | Tài khoản chỉ được cấp Khách hàng + Ma trận: mở app ra ngay Khách hàng | Dừng ở "Tổng quan điều hành" không có nội dung (chính là S7, đã xác nhận khi chạy) |
| V6 | P2 | ĐÓNG | Ma trận: "…số lượng đã giao sau khi gom."; Khu vực: "…thiếu thông tin địa lý." | "…trong phạm vi lọc."; "…thiếu thông tin khu vực." |
| V7 | P1 | ĐÓNG | Cài đặt Forecast: bảng 12 tháng đầy đủ | Ô nhập chưa có kiểu dáng của app cũ (ô mặc định của trình duyệt), thiếu bảng tham khảo (xem FS) |
| V8 | P2 | ĐÓNG | Quản trị tài khoản: ô Vai trò có kiểu dáng, khung lỗi rộng bằng trang | Ô Vai trò là ô mặc định của trình duyệt, khung lỗi bị thụt |

Quyền truy cập phía máy chủ (chỉ đọc cấu hình, không thử bằng tài khoản thật):

- Mọi bảng đều bật RLS, không bảng nào mở cho khách chưa đăng nhập. Giới hạn theo nhân viên bán hàng được chặn ở `sales_order_rows`.
- Quyền theo màn hình chỉ là ẩn menu, giống app cũ: tài khoản đang hoạt động vẫn đọc được các bảng cung ứng qua API.

### Lần 3 (commit `5b4e8cf`)

- 72/72 lượt so (6 màn bán hàng × 12 cách lọc): không còn khác chữ hay số nào.
- So điểm ảnh 6 màn ở khổ 1440 px: chiều cao trang bằng nhau, phần nội dung chỉ còn khác nút Hỏi AI (S5) và biểu tượng nút In.
- Màn hình phụ mở từ cột, chấm đường xu hướng, dòng bảng, thẻ sản phẩm, nhóm ma trận: nội dung khớp.
- Bản in Tổng quan, bảng tài khoản, nút Quản trị dữ liệu, chuyển màn đầu tiên theo quyền, lưu đệm: khớp khi chạy.
- S6, S8, S9, S10, D4, L3, L4: đã sửa trong mã, chưa thử khi chạy.
- V1: còn biểu tượng nút In (app cũ dùng mũi tên tải xuống).

### Lần 4: màn quản trị (commit `10f60b7`)

Chạy với 3 tài khoản mẫu và file mẫu tự tạo. Mọi yêu cầu ghi bị chặn lại và so nội dung giữa hai app, không có gì ghi vào cơ sở dữ liệu thật.

- **Quản trị tài khoản**: mở quyền, Chọn tất cả, Bỏ chọn, lưu, tạo tài khoản: màn hình và nội dung gửi đi giống hệt. Không tự khoá được chính mình (A3).
- **Cài đặt Forecast**: bảng mùa vụ, Sao chép 2025, Mặc định, lưu, thêm ánh xạ: giống hệt, kể cả nội dung lưu.
- **Master Data**: danh sách, tìm, ngăn kéo sửa, nội dung lưu: giống hệt. File Excel cùng tên, cùng cột, cùng số dòng.
- **Nhập 5 loại file** (Part Master, Tồn kho, Mua hàng, Bán hàng, BOM): mọi dòng và phần tóm tắt gửi lên giống hệt app cũ.
- **Nguồn dữ liệu, Chất lượng dữ liệu, Từ điển chỉ số**: chữ và số khớp.

Còn lệch:

| ID | Mức | Trạng thái | App cũ | App mới |
|---|---|---|---|---|
| R1 | P1 | ĐÃ KHỚP (lần 5) | DM6, thẻ Đồng bộ Supabase: số "Dòng sẵn sàng" ở đầu; ô URL và khóa, ô tự động tải lên, nút Lưu cài đặt; khung "Đang sử dụng dữ liệu Supabase mới nhất" với nút Tải dữ liệu hiện tại; khối Mô hình lưu trữ và bảo mật | Chỉ có URL, nút Kiểm tra kết nối và bảng phiên nhập |
| R2 | P2 | ĐÃ KHỚP (lần 5) | DM7, Hướng dẫn: "Dùng 3M, 6M, 12M, YTD 26, FY2025 hoặc Toàn kỳ"; "Nhấn Toàn kỳ hoặc Đặt lại"; hai câu trả lời dài hơn | Vẫn ghi "3T, 6T, 12T, Lũy kế hoặc Tất cả", không còn đúng tên nút |
| R3 | P2 | ĐÃ KHỚP (lần 5) | Xuất Excel Master Data giữ nguyên khoảng trắng đôi trong mô tả | Gộp thành một khoảng trắng. Ảnh hưởng không đáng kể |

### Lần 5: cung ứng (commit `e78d8f8`)

Chạy với BOM, PO và tồn kho mẫu tự tạo, nạp giống nhau vào hai app. Mọi yêu cầu ghi bị chặn lại và so nội dung.

- **8 màn cung ứng** (Tổng quan, Forecasting, BOM, Nhu cầu vật tư, Tồn kho, Ongoing, MRP, Quản lý NCC): chữ, số và chiều cao trang giống nhau, kể cả khi lọc, tìm và mở dòng (khác biệt duy nhất: R5). Ảnh chụp chỉ khác nút trợ lý AI và vài điểm ảnh ở biểu tượng.
- **MRP**: đổi mức dịch vụ, sai số forecast, độ lệch lead time, sửa lead time và MOQ: kết quả và nội dung lưu giống hệt.
- **BOM**: chọn BOM dùng cho MRP lưu cùng nội dung.
- **Màn hình phụ NCC**: mở từ cột biểu đồ, tên NCC, ô giá; cả 3 thẻ đều khớp. File Excel cùng tên, cùng nội dung ô.
- **R1, R2, R3**: đã khớp.

| ID | Mức | Trạng thái | App cũ | App mới |
|---|---|---|---|---|
| R4 | P1 | ĐÃ SỬA (lần 6) | (không có trong app cũ) | Phần cung ứng thiết kế lại ở `supply/` (Chạy MRP, Kế hoạch đặt hàng theo NCC, Lead time và chính sách NCC, lưu và duyệt forecast, nạp file mẫu MRP) vẫn được build nhưng không còn mục menu nào dẫn tới |
| R5 | P2 | KHÁC, không cần sửa | BOM: Part có khoảng trắng đôi trong mã thì không tìm thấy mô tả ở Part Master, hiện mô tả trong BOM | Tìm thấy và hiện mô tả của Part Master, đúng hơn app cũ |

Khác có chủ ý: Tồn kho và MRP chỉ đọc tồn kho từ Supabase, không dùng file Inventory.xlsx nhúng sẵn trong app cũ. Khi chưa nạp tồn kho, hai màn này trống.

Chưa chạy: hàm `sync_planning_master_from_imports` sau khi nhập file; trạng thái lỗi mạng ở các màn cung ứng.

### Lần 6: EN/VI, trợ lý AI, đặt mật khẩu, lối vào `supply/` (commit `0d1e2f1`)

Đã khớp:

- **Đặt mật khẩu**: mở từ link mời, hai lần nhập không trùng, tải lại trang giữa chừng, lưu xong quay về đăng nhập: chữ và yêu cầu gửi đi giống app cũ ở cả EN và VI. Khi link hỏng, app mới báo lỗi trên màn đăng nhập, app cũ không báo gì.
- **Trợ lý AI, giao diện**: bảng hỏi đáp, câu gợi ý ở 18 màn, trả lời dạng dòng chảy, báo hết hạn mức, báo lỗi: giống app cũ (chạy với dịch vụ AI giả lập).
- **R4**: 6 mục mới mở đúng màn trong `supply/`. Người chỉ có quyền màn bán hàng không thấy nhóm này. Phần `supply/` chỉ có tiếng Việt.
- **Đổi EN về VI**: chữ trở lại đúng như ban đầu ở 6 màn đã thử.

Còn lệch:

| ID | Mức | Trạng thái | App cũ | App mới |
|---|---|---|---|---|
| E1 | P1 | ĐÃ KHỚP (lần 7) | Số liệu gửi cho AI: đếm sản phẩm theo tên rút gọn (`Uf`); xu hướng tính riêng từng mã rồi cộng (`eR`) | Đếm theo mã khi chưa có tên gộp, nên số sản phẩm mỗi nhóm lớn hơn; xu hướng lấy từ sản phẩm đã gộp của ma trận, nên doanh thu theo xu hướng khác. AI có thể trả lời sai số |
| E2 | P2 | ĐÃ KHỚP (lần 7) | Tên lỗi dữ liệu gửi cho AI luôn là tiếng Anh | Luôn là tiếng Việt |
| E3 | P1 | ĐÃ KHỚP (lần 7) | EN: số kiểu Mỹ ở Nhu cầu vật tư và MRP (`17,069.25`) | EN: vẫn kiểu Việt (`17.069,25`), dễ đọc nhầm |
| E4 | P1 | ĐÃ KHỚP (lần 7) | EN: ngày tháng/ngày/năm | EN: ngày/tháng/năm (chân menu, BOM, Nhu cầu vật tư, Ongoing, NCC, Master Data, Quản trị dữ liệu). `04/08/2026` dễ hiểu nhầm tháng |
| E5 | P1 | ĐÃ KHỚP (lần 7) | EN: Quản trị dữ liệu dịch đủ | Còn tiếng Việt: mô tả 5 nguồn dữ liệu, toàn bộ Chất lượng dữ liệu, phần lớn Từ điển chỉ số và Hướng dẫn sử dụng |
| E6 | P1 | ĐÃ KHỚP (lần 7) | EN: các màn bán hàng dịch đủ | Còn tiếng Việt: trạng thái đơn (Báo giá, Hoàn tất, Đang xử lý), "doanh thu ·", Ma trận (số sản phẩm, nhóm mẹ, dải ASP, Tự động, chú thích), Khu vực ("KH" trên bản đồ, chú thích), màn hình phụ (tháng đầu → cuối, Độ dao động, Xu hướng) |
| E7 | P2 | ĐÃ KHỚP (lần 7) | EN: tháng Jan–Dec, MRP dùng `2026-08`, Cài đặt Forecast dịch đủ | Tháng T1–T12 (Forecasting, Nhu cầu vật tư, Cài đặt Forecast, MRP); còn tiếng Việt: Sao chép, Mùa vụ theo SO/Qty, Dữ liệu đến; "dòng" ở Ongoing |
| E8 | P2 | ĐÃ KHỚP (d03264d) | EN: Customers, Supply overview, Data administration, Quick period, Supplier overview, PO quantity, Avg price/unit, OPENING STOCK, No Master, Lifecycle, Sales user, Emergency shortage, lines, Skip to dashboard | Customer, Supply planning overview, Manage data, Quick time period, Supplier Overview, Ordered, Average price/unit, OPENING, Not in Master, Product status, Sales person, Emergency gap, rows, câu bỏ qua tới nội dung chưa dịch |
| E9 | P2 | ĐÃ KHỚP (lần 7) | Câu trả lời của AI giữ nguyên | EN: "Doanh thu" ở đầu một đoạn trả lời bị đổi thành "Revenue". Khung AI đã đánh dấu không dịch, nhưng nội dung thêm sau vẫn bị dịch từng nút chữ |
| E10 | P2 | CHỦ Ý | Lần đầu mở là tiếng Anh | Lần đầu mở là tiếng Việt |

Chưa kiểm tra được: dịch vụ AI thật có trả lời hay không (máy chủ nằm ngoài quyền truy cập), link mời thật gửi qua email.

### Lần 7: sau khi sửa tiếng Anh và trợ lý AI (commit `a2747fd`)

- **Tiếng Anh**: so lại 18 màn, 4 thẻ còn lại của Quản trị dữ liệu và các màn hình phụ. E3–E7 đã khớp: số, ngày, tháng, các đoạn chưa dịch.
- **Trợ lý AI**: số liệu gửi đi giống hệt app cũ ở cả 18 màn khi dùng tiếng Việt, và ở 6 màn bán hàng khi dùng tiếng Anh, kể cả sau khi lọc theo kỳ (E1, E2, E9).
- **Chạy lại tiếng Việt trên bản mới**: 72 so sánh màn bán hàng, màn hình phụ khi bấm, 4 nhóm màn quản trị và 8 màn cung ứng không phát sinh lệch mới. Màn MRP có thêm dòng ghi chú có chủ ý.

| ID | Mức | Trạng thái | App cũ | App mới |
|---|---|---|---|---|
| E11 | P2 | ĐÃ KHỚP (d03264d) | EN: Quản lý NCC ghi Supplier overview, "4 NCC", PO quantity, Avg price/unit, CF-Part Groups; Tồn kho ghi No Master, Missing; Nhu cầu vật tư ghi "5 Raw Goods"; MRP ghi "day 1", "Emergency gap" trong bảng chi tiết | Supplier Overview, "4 Supplier", Ordered, Average price/unit; Not in Master; "days 1"; vài nhãn chưa đổi. Nhãn cho trình đọc màn hình ở NCC còn tiếng Việt. Không ảnh hưởng số liệu |
| E12 | P1 | CẦN CẤU HÌNH | Trợ lý AI chạy từ địa chỉ của app cũ | Dịch vụ `sales-analyst` (dự án Supabase cũ `mfqptbdjkeggtykjjhgc`) chỉ nhận yêu cầu từ các địa chỉ được khai báo. Theo mã nguồn trong repo, địa chỉ app mới sẽ bị từ chối cho đến khi thêm `DASHBOARD_ALLOWED_ORIGINS=https://as-supply-chain-app.vercel.app` hoặc triển khai lại hàm từ nhánh này |

Chạy lại ở `d03264d`: E8 và E11 đã khớp trên các màn cung ứng, tiếng Việt không đổi. Còn đúng một nhãn trong màn hình phụ NCC khi dùng tiếng Anh: app cũ ghi "CF-Part Groups" (số nhiều), app mới ghi khác. Không cần sửa.

"Not declared" ở Forecasting (app cũ để "Chưa khai báo" cả khi dùng tiếng Anh) là khác có chủ ý.

### Lần 8: gộp còn một phần Hoạch định cung ứng (commit `9da942a`)

Yêu cầu mới: app chỉ có một phần Hoạch định cung ứng, theo thiết kế mới. Yêu cầu giống app cũ 100% chỉ còn áp dụng cho Phân tích bán hàng, Quản trị và 5 màn cung ứng được giữ lại (BOM, Nhu cầu vật tư, Tồn kho, Ongoing, Quản lý NCC). SP7, SP8, SP9 không còn so với app cũ.

Đã kiểm tra bằng dữ liệu mẫu:

- **6 màn hoạch định chuyển vào app chính** (Tổng quan, Kế hoạch đặt hàng NCC, Chạy MRP, Forecast & phê duyệt, Lead time, Nạp dữ liệu MRP): chữ, số và chiều cao trang giống bản `supply/` trước đó. Sửa số PO, chốt kế hoạch, chạy MRP, xem trước và duyệt forecast, sửa lead time gửi đi cùng nội dung.
- **Link cũ** `#/supplyOverview`, `#/forecasting`, `#/mrp` và `supply/` mở đúng màn mới.
- **Phân quyền**: người xem chỉ thấy màn được cấp, không sửa số được; mở thẳng link màn khác thì về màn được cấp.
- **Không phát sinh lệch**: 72 so sánh màn bán hàng, 4 nhóm màn quản trị và nội dung lưu, 5 màn cung ứng giữ lại. Màn cấp quyền đổi tên hai mục theo màn mới, có chủ ý.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U1 | P1 | ĐẠT (lần 9) | Chọn "BOM cho MRP" ở màn BOM không ảnh hưởng tới Chạy MRP cho đến lần nhập file tiếp theo: MRP mới chỉ đọc lựa chọn này khi `sync_planning_master_from_imports` chạy, mà hàm đó chỉ được gọi sau khi nhập file |
| U2 | P1 | CÒN MỘT PHẦN (lần 9) | Dữ liệu các màn hoạch định chỉ tải một lần. Nhập file ở Quản trị dữ liệu xong quay lại vẫn thấy số cũ cho tới khi tải lại trang; nút "Tải lại" trước đây đã mất, `reloadPlan` chưa được gọi ở đâu |
| U3 | P1 | ĐẠT (lần 9) | Bấm Chạy MRP rồi sang màn khác trước khi xong: chương trình báo lỗi khi hiện thông báo, kết quả mới không được tải, quay lại vẫn thấy lần chạy cũ |
| U4 | P1 | ĐẠT (lần 9) | Ô chú thích của biểu đồ chèn tên NCC dưới dạng HTML, nên tên chứa mã lệnh sẽ được chạy trong trình duyệt. Lỗi có từ bản `supply/`, nay nằm trong app chính |
| U5 | P2 | ĐẠT (lần 9) | Khi không tải được thư viện Excel từ CDN, bản dự phòng trỏ sai chỗ (`vendor/` thay vì `supply/vendor/`), nên không xuất hay nạp Excel được |
| U6 | P2 | CÒN MỘT PHẦN (lần 9) | Tiếng Anh: 5 mục menu mới và nội dung 6 màn hoạch định còn tiếng Việt, lẫn vài chữ dịch sai nghĩa ("Date 7", "FULFILLED") |
| U7 | P2 | ĐẠT (lần 9) | Số NCC quá hạn đặt PO cạnh mục Tổng quan trong menu không còn |

Chức năng của màn cũ chưa có ở màn mới:

- **MRP cũ**: đặt mức dịch vụ, sai số forecast và độ lệch lead time để tính tồn an toàn; lọc theo nhóm, trạng thái, tìm mã; bảng "Cách ra con số".
- **Forecasting cũ**: Actual cạnh Forecast 2026–2027, giá trị $, tổng năm, gộp và lọc theo Collection, danh mục.

### Lần 9: kiểm tra lại các lỗi U (commit `21f1cd8`)

- **Đã đạt**: chọn BOM cho MRP đồng bộ ngay; rời màn khi MRP đang chạy không còn lỗi và quay lại thấy kết quả mới; tên NCC không còn chạy được mã lệnh; xuất Excel khi CDN không tải được; số NCC quá hạn trên menu; nút "Tải lại".
- **Bảng Actual cạnh Forecast** (nằm dưới màn Forecast & phê duyệt): chữ, số, tìm kiếm và hai bộ lọc khớp màn Forecasting cũ.
- **Cài tồn an toàn**: lưu đúng giá trị; người xem không sửa được. Migration `20261227090000` chạy được trên cơ sở dữ liệu tạm, chạy lại lần hai không lỗi, các test SQL vẫn đạt. Mã có tồn an toàn riêng (số lượng cố định hoặc cách tính riêng) được giữ. **Chưa áp dụng trên hệ thống thật.** Khi áp dụng, mặc định bật ngay (95%, sai số 15%, lệch 7 ngày) cho mọi mã chưa có cài đặt riêng, nên lượng đề xuất của MRP sẽ tăng.
- **Không phát sinh lệch**: 54 so sánh bán hàng, màn cấp quyền, 5 màn cung ứng giữ lại, 6 màn hoạch định và nội dung ghi.
- Chưa có ở màn mới: lọc theo nhóm, trạng thái, tìm mã và bảng "Cách ra con số" của MRP cũ.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U2 | P2 | ĐẠT (lần 10) | Nhập file rồi mở lại màn hoạch định trong vòng 60 giây vẫn thấy số cũ. Cần gọi `reloadPlan` sau khi nhập file và sau khi chọn BOM |
| U6 | P2 | CÒN 4 CỤM TỪ (lần 10) | Tiếng Anh còn câu lẫn tiếng Việt ở Tổng quan ("còn 18 days", "LT 90 ngày", "hết hàng T9/2026") và Kế hoạch NCC ("with PO cho Dec 2026 và forecast 8 tháng tiếp theo", "hạn 09/08") |
| U8 | P2 | ĐẠT (lần 10) | Chú thích biểu đồ mã hoá tên NCC hai lần: "A & B" hiện thành "A &amp;amp; B" |
| U9 | P2 | ĐẠT (lần 10) | Ô cài tồn an toàn nhận sai số 250% dù giới hạn là 100; xoá trống ô thì lưu thành 0 |
| U10 | P2 | ĐẠT (lần 10) | Một dòng kế hoạch thiếu ngày về làm trắng cả app, vì lỗi khi vẽ màn hoạch định không được chặn lại |
| U11 | P2 | ĐẠT (lần 10) | Dòng "Tải lúc…" trống khi dữ liệu đã được tải trước lúc mở màn |
| U12 | P2 | ĐẠT (lần 10) | Dựng lại cơ sở dữ liệu từ repo chưa đủ: thiếu cột `dashboard_shared_config.updated_by` và quyền đọc/ghi (RLS policy) của `inventory_imports`, `inventory_import_rows`. Hệ thống thật đã có đủ quyền này |

### Lần 10: các lỗi U còn lại và nhập file CSV/Excel (commit `20e2907`)

- **Đã đạt**: U2, U8, U9, U10, U11. 6 màn hoạch định không phát sinh lệch và gửi đi cùng nội dung như trước.
- **U12**: dựng lại toàn bộ cơ sở dữ liệu từ repo trên Postgres 16 tạm thành công; 5 file test SQL chạy không lỗi.
- **Giữ lịch sử bán hàng khi nhập file mới** (`20261227100000`): trên cơ sở dữ liệu tạm, tháng không có trong file mới được giữ lại, tháng có trong file được thay bằng file mới.
- **U6 còn sót khi xem tiếng Anh**: "hết hàng" (Tổng quan), "Số trong cột PO sửa được…" (Kế hoạch NCC), "tồn an toàn" (chi tiết mã ở Chạy MRP). "FC nháp" là tên dữ liệu mẫu, không phải lỗi.

Nhập 5 loại file, so nội dung ghi với bản CSV chuẩn (dữ liệu mẫu):

| File | CSV | CSV UTF-8 có BOM | Excel .xlsx | Excel cũ .xls | CSV dấu chấm phẩy |
|---|---|---|---|---|---|
| Bán hàng | đạt, giống app cũ | đạt | đạt, cùng ngày theo giờ Việt Nam | không đọc được | báo thiếu cột |
| Part Master | giống app cũ, nhưng xem U13 | xem U13 | đạt | không đọc được | báo sai nguyên nhân |
| Tồn kho | đạt | đạt | đạt | không đọc được | báo thiếu cột |
| Mua hàng | đạt, giống app cũ | đạt | đạt | không đọc được | báo sai định dạng |
| BOM | đạt, giống app cũ | đạt | đạt | không đọc được | báo thiếu cột |

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U13 | P1 | ĐẠT (lần 11) | Part Master dạng CSV luôn được đọc theo bảng mã Macintosh. File lưu UTF-8 bị hỏng chữ tiếng Việt mà không báo: ví dụ trạng thái "Mới" bị mất. App cũ cũng vậy. Nên đọc UTF-8 trước, không hợp lệ mới dùng Macintosh |
| U14 | P2 | ĐỌC ĐƯỢC, xem U17 (lần 11) | Ô chọn file cho phép `.xls` nhưng cả 5 loại đều không đọc được; thông báo là "invalid zip data" hoặc "Thiếu các cột bắt buộc" |
| U15 | P2 | ĐỌC ĐƯỢC, xem U16 (lần 11) | CSV phân cách bằng dấu chấm phẩy (Excel cài vùng Việt Nam thường lưu kiểu này) không nhập được. Không có dữ liệu nào bị ghi sai |

### Lần 11: nhập file sau khi sửa (commit `42fc2dc`)

- **Đã đạt**: U6 (6 màn hoạch định không còn chữ tiếng Việt khi xem tiếng Anh) và U13. File Part.csv lưu kiểu Macintosh vẫn đọc giống app cũ.
- Cả 5 loại file: CSV dấu phẩy, dấu chấm phẩy và tab, khi số và ngày vẫn theo kiểu Mỹ, đều ghi đúng dữ liệu như CSV chuẩn.
- 6 màn hoạch định không phát sinh lệch và gửi đi cùng nội dung như trước.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U16 | P0 | ĐẠT (lần 12) | CSV do Excel cài vùng Việt Nam lưu ra (dấu chấm phẩy, số `5,1`, ngày `15/02/2025`) được nhận nhưng ghi sai mà không báo. Dấu phẩy thập phân bị bỏ: giá trị tồn kho 7.384,8 thành 73.848, định mức BOM 1,00 thành 100. Ngày và tháng bị đảo trong file bán hàng; ngày trong file mua hàng bị đảo hoặc mất. Trước bản này, loại file đó bị từ chối nên không ghi sai. Với bán hàng, ngày sai còn làm thay nhầm tháng khi ghép lịch sử |
| U17 | P1 | ĐẠT (lần 12) | File mua hàng `.xls` có ô kiểu ngày bị lùi một ngày khi trình duyệt ở giờ Việt Nam (1/1/2025 thành 31/12/2024). File `.xlsx` và bán hàng `.xls` đúng |

### Lần 12: CSV kiểu Việt Nam và ngày trong file .xls (commit `e3d7731`)

- **U16, U17 đã đạt**: cả 5 loại file, lưu bằng CSV kiểu Việt Nam, CSV dấu chấm phẩy hoặc tab kiểu Mỹ, và `.xls`, đều ghi đúng số và ngày như CSV chuẩn. File lẫn hai kiểu số hoặc ngày bị từ chối kèm thông báo.
- **Lần nhập bán hàng thật đầu tiên qua quy tắc giữ lịch sử**: các tháng không có trong file mới giữ nguyên số dòng và số lượng so với lần nhập trước; không có ngày trong tương lai. Chỉ đọc để kiểm tra, không sửa gì.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U18 | P2 | ĐẠT (lần 13) | CSV dấu chấm phẩy kiểu Việt Nam mà mọi số lẻ đều có đúng 3 chữ số thập phân (`0,125`) vẫn bị đọc thành 125, kể cả khi ngày đã cho biết là kiểu Việt Nam. Hiếm gặp: dữ liệu BOM thật có nhiều số 1-2 chữ số lẻ nên được nhận ra đúng |
| U19 | P2 | ĐẠT (lần 13), nhưng gây ra U20 | Việc đổi số và ngày áp dụng cho mọi cột, nên mã hàng dạng `12.000` hoặc `10-12-24` trong file kiểu Việt Nam bị đổi. Dữ liệu thật hiện không có mã nào dạng này |

### Lần 13: cách nhận cột số trong CSV kiểu Việt Nam (commit `9d76480`)

CSV kiểu Việt Nam của cả 5 loại file mẫu vẫn ghi đúng như CSV chuẩn. U18 và U19 đã sửa, nhưng cách sửa U19 gây ra lỗi mới:

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U20 | P0 | ĐẠT (lần 14) | File mua hàng CSV kiểu Việt Nam ghi sai đơn giá mà vẫn báo thành công: `2,00` thành 200. Số chỉ được đổi ở cột có từ một nửa ô là số, nhưng file mua hàng xen dòng PO và dòng hàng trong cùng một cột. Khi dòng PO có đủ thông tin liên hệ, địa chỉ và mỗi PO ít dòng hàng, cột giá và số lượng không đạt một nửa nên bị bỏ qua. File phẩy từ Fishbowl, `.xlsx` và `.xls` không bị ảnh hưởng |

### Lần 14: kiểm tra lại nhập file (commit `8ec3ce2`)

- **U20 đã đạt**: file mua hàng kiểu Việt Nam có đủ thông tin liên hệ và một dòng hàng mỗi PO ghi đúng giá và số lượng.
- Cả 5 loại file, mỗi loại 5 kiểu (CSV thường, dấu chấm phẩy, tab, CSV kiểu Việt Nam, `.xls`), ghi đúng dữ liệu. Khác biệt duy nhất: `.xls` bán hàng lưu ngày ở 7 giờ sáng thay vì 0 giờ Việt Nam (cùng ngày), và `.xls` Part Master lưu chữ `true` thay cho `TRUE` trong bản ghi gốc, cột trạng thái không đổi.
- File chỉ có số dạng `1.250` hoặc `1,234` và không có dấu hiệu nào khác bị từ chối kèm thông báo.
- Các lỗi U1-U20 đã đóng. Phần cài tồn an toàn chưa bật trên hệ thống thật.

### Lần 15: bảng hệ số mùa vụ mới ở Cài đặt Forecast (commit `bc84798`)

Bảng cũ (tỷ lệ so với tháng trước, số SO) được thay theo yêu cầu, nên không còn so với app cũ. Trên dữ liệu mẫu: 3 dòng, số thực tế 2025 và 2026, quy đổi tháng chưa đủ, chú thích khi rê chuột, sao chép và lưu đều đúng công thức đã nêu. Tiếng Anh đủ, màn hình điện thoại không bị tràn ngang.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U21 | P1 | ĐẠT (lần 16) | Hệ số thực tế tính so với tháng trung bình của năm, nhưng công thức forecast (có từ app cũ) nhân hệ số với doanh số **tháng chốt**, không phải tháng trung bình. Nếu tháng chốt có hệ số 0,80 thì mọi tháng dự báo thấp khoảng 20%; hệ số 1,05 thì cao khoảng 5%. Cách sửa: chia doanh số tháng chốt cho hệ số của chính tháng đó trước khi nhân |
| U22 | P2 | ĐẠT (lần 16) | "Sao chép 2026" lấy cả tháng chưa đủ dữ liệu, là số quy đổi nên có thể lệch lớn (dữ liệu mẫu: 2,95). Nên bỏ qua tháng có dấu * |
| U23 | P2 | ĐẠT (lần 16) | Ngưỡng tô cam bỏ sót trường hợp lệch đúng 0,2 (1,20 so với 1,00) do sai số làm tròn; tháng đã hết nhưng không bán vào ngày cuối vẫn bị coi là chưa đủ tháng |

### Lần 16: công thức forecast bỏ mùa vụ tháng chốt (commit `700c85d`)

Đã quyết định: doanh số tháng chốt chia cho hệ số của tháng đó, rồi nhân hệ số tháng dự báo. Số forecast vì vậy khác app cũ, có chủ ý.

- So với phép tính viết riêng trên dữ liệu mẫu (320 mã, 17 tháng, 5.440 ô): màn hình lệch 3 ô do làm tròn (U25), phần tính cho MRP khớp hoàn toàn khi cùng tháng chốt.
- Sản phẩm dùng lịch sử thay thế trên màn hình khớp phép tính riêng. Danh sách "Đang cài đặt" hiện đúng số lượng và trạng thái.
- Kiểm tra bổ sung ở `cff2c6c`: phần tính cho MRP đã đọc danh sách sản phẩm dùng lịch sử thay thế. Với 3 cài đặt mẫu và cùng tháng chốt, 5.440 ô chỉ lệch 3 ô do U25.
- Hàm `forecast-run` trên hệ thống thật đã lên version 2. Chỉ kiểm tra số phiên bản, chưa chạy thử trên hệ thống thật.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U24 | P1 | ĐẠT (commit `9923939`) | Màn hình lấy tháng đang chạy dở làm tháng chốt, còn phần tính cho MRP lấy tháng đủ gần nhất. Hai nơi vì vậy ra số khác nhau. Theo dữ liệu thật ngày 27/12/2026, mức nền trên màn hình thấp hơn khoảng 19%. Bảng Actual cạnh Forecast và Nhu cầu vật tư bị ảnh hưởng |
| U25 | P2 | ĐẠT (commit `9923939`) | Màn hình làm tròn lên không trừ sai số máy tính, nên thỉnh thoảng dư 1 cái (12 thành 13) |
| U26 | P2 | ĐẠT (commit `aae20d5`) | Tháng dự báo có hệ số 0: màn hình ra 0, phần tính cho MRP coi như hệ số 1 |
| U27 | P1 | ĐẠT (commit `cff2c6c`) | `forecast-run` không đọc danh sách sản phẩm dùng lịch sử thay thế, nên MRP bỏ qua cài đặt này. Hiện chưa có cài đặt nào được lưu |

### Lần 17: màn hình và MRP dùng cùng tháng chốt (commit `9923939`, `aae20d5`)

- U24, U25, U26 đã đạt. Không còn mục U nào mở.
- Dữ liệu mẫu 320 mã, 17 tháng, 5.440 ô mỗi trường hợp: màn hình và phần tính cho MRP lệch 0 ô trong cả bốn trường hợp (tháng cuối chưa đủ, tháng cuối đã đủ, có sản phẩm dùng lịch sử thay thế, có tháng hệ số 0). Mỗi bên tự chọn tháng chốt và chọn giống nhau.
- So với phép tính viết riêng: lệch 0 ô trong ba trường hợp. Trường hợp có lịch sử thay thế chỉ so màn hình với phần tính cho MRP.
- Tháng chưa hết hiện doanh số tới nay, có dấu *, không cộng forecast. Đúng trên màn Forecast và Nhu cầu vật tư, tiếng Việt, tiếng Anh và điện thoại.
- 21/21 kiểm thử của phần tính đạt. `forecast-run` trên hệ thống thật là version 3, chỉ kiểm tra số phiên bản, chưa chạy thử trên hệ thống thật.
- Lưu ý: một tháng được coi là đủ khi có dòng bán vào ngày cuối tháng. Nếu ngày cuối tháng không bán gì, tháng đó chỉ thành tháng chốt sau khi nạp dữ liệu của tháng kế tiếp. Hai bên dùng chung quy tắc này.

### Lần 18: bảng forecast theo Part Number (commit `a6b560f`, `94be879`, `652799d`)

- Số trong bảng khớp số `forecast-run` sẽ lưu: lệch 0 trong 4.160 ô ở bốn trường hợp (tiếng Việt, tiếng Anh, điện thoại, có lịch sử thay thế). Riêng tháng đang chạy, bảng hiện số bán tới nay, còn bản lưu ghi forecast cả tháng. Đây là chủ ý; khi chạy MRP, tháng này chỉ tính phần ngày còn lại.
- Dòng tổng, tổng năm, tìm kiếm và bộ lọc Collection đúng.
- "Duyệt cho MRP" lưu rồi mới duyệt. Khi lưu hoặc duyệt lỗi, màn hình báo lỗi và không đổi bản đang dùng. Chỉ thử trên dữ liệu mẫu, chưa bấm trên hệ thống thật.
- Quyền: planner sửa được danh mục nhưng không có nút duyệt. Tài khoản chỉ xem thấy danh mục dạng chữ.
- Xuất Excel: 5 file đọc lại khớp bảng 100%, gồm cả dòng tổng, bản đang lọc và bản tiếng Anh. File mở được bằng LibreOffice, chưa mở bằng Excel thật.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U28 | P1 | ĐẠT (lần 19) | Đổi danh mục cho một Part làm model bị tách thành hai nhóm trên màn hình, nên forecast trên bảng đổi, còn bản lưu cho MRP không đổi. Thử đổi một Part trong model có hai Part: lệch 18 ô. Hiện dữ liệu thật chưa có model nào bị tách, nhưng sẽ xảy ra khi sửa từng Part |
| U29 | P2 | ĐẠT (lần 19) | Đổi danh mục xong, dòng nhảy sang chỗ khác vì bảng xếp theo danh mục (thử: từ vị trí 184 lên 77) |
| U30 | P2 | ĐẠT (lần 19) | Đổi danh mục ở bảng này không nạp lại các màn bán hàng như khi sửa ở Master Data, nên phân loại ở đó còn cũ đến khi tải lại trang |
| U31 | P2 | ĐẠT (lần 20) | Không đọc được Cài đặt Forecast thì bảng lặng lẽ dùng hệ số mặc định, vẫn bấm duyệt được, và bản lưu dùng hệ số khác với bảng |
| U32 | P2 | ĐẠT (lần 19) | `forecast-run` trả về danh sách mã bị bỏ qua và cảnh báo nhưng màn hình không hiện. Hiện cả 504 mã thật đều có trong danh mục hàng nên chưa mã nào bị bỏ |
| U33 | P2 | ĐẠT (lần 19) | Từ tháng 1/2027, bản lưu có 13 tháng, đến 01/2028, còn bảng dừng ở 12/2027. Tháng cuối được duyệt mà không nhìn thấy |
| U34 | P2 | ĐẠT (lần 19) | Tên Part dài tràn khỏi cột cố định, đè lên cột bên cạnh. Trên điện thoại, cột cố định chiếm khoảng 3/4 bề ngang và ô chọn Collection bị cắt |
| U35 | P2 | ĐẠT (lần 20) | Excel: dòng TỔNG là số cố định, lọc trong Excel thì tổng không đổi. Tên file lấy ngày theo giờ UTC, nên trước 7 giờ sáng ghi ngày hôm trước |

### Lần 19: màn Forecast kiểu bảng app cũ (commit `bc32b58`)

- Số trên bảng khớp số `forecast-run` sẽ lưu ở mọi tháng dự báo (4.160 ô mỗi trường hợp, lệch 0): tiếng Việt, tiếng Anh, điện thoại, có lịch sử thay thế, và chạy trong tháng 01/2027 (bảng tự thêm cột 2028).
- Dòng tổng, tổng nhóm, tổng năm đúng. Đổi danh mục của một Part: không ô số nào đổi (8.640 ô), dòng giữ nguyên chỗ, các màn bán hàng được nạp lại phân loại.
- Màn phụ khi nhấn vào Part: số bán, doanh thu, giá bình quân, số khách, tỷ trọng và mức nền khớp phép tính riêng ở 4 Part. Đóng được bằng Esc và nhấn ra ngoài, mở được bằng phím Enter.
- Excel (4 file): số lượng, tiền từng tháng, tổng nhóm và tổng năm khớp. Cột tổng các năm sai công thức, xem U36.
- Chỉ thử trên dữ liệu mẫu, chưa bấm "Duyệt cho MRP" trên hệ thống thật.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U36 | P1 | ĐẠT (lần 20) | Excel: công thức cột "TỔNG 2 NĂM" cộng cả cột "TOTAL 2026" nên năm 2026 bị tính hai lần khi Excel tính lại. Ví dụ một dòng đúng là 553, tính lại ra 815. Có từ 3 năm trở lên thì sai thêm |
| U37 | P2 | ĐẠT (lần 20) | Excel: tháng đang chạy có hai dấu sao (`T07**`) |
| U38 | P2 | ĐẠT (lần 20) | Màn phụ: khi model không bán gì trong tháng làm nền, app lấy bình quân các tháng gần nhất có bán, nhưng màn phụ vẫn ghi "≈ 4 bán trong 2026-06" dù tháng đó bán 0 |
| U39 | P2 | ĐẠT (lần 20) | Tiếng Anh: phần lưu ý sau khi duyệt còn tiếng Việt |
| U40 | P2 | ĐẠT (lần 20) | Trình bày: hở 6 px giữa hàng năm và hàng tháng ở tiêu đề bảng. Ở màn phụ, hai cột "Nền × tỷ trọng" và "Hệ số tháng" có tiêu đề căn phải nhưng số căn trái |
| U41 | P2 | ĐẠT (lần 20) | Từ tháng 1/2027, ô "ACTUAL QTY 2026" trên bảng và màn phụ sẽ cộng cả số bán 2027 |

U31 còn lỗi vì `loadForecastSettings` (`web/src/lib/supplyCommon.ts:52`) tự bỏ qua lỗi tải và trả về danh sách rỗng, nên màn hình không biết để báo và khóa nút duyệt.

### Lần 20: kiểm tra lại màn Forecast (commit `0041047`)

- U31 và U35 đến U41 đã đạt. U40 (căn cột ở màn phụ) và U41 (năm 2027) xác nhận bằng đọc mã.
- Excel: xóa kết quả lưu sẵn rồi cho LibreOffice tính lại toàn bộ công thức ở 4 file, lệch 0 ô, kể cả file có 3 năm.
- Bảng vẫn khớp số `forecast-run` sẽ lưu (4.160 ô mỗi trường hợp, lệch 0). Khi không tải được Cài đặt Forecast, bảng báo lỗi và khóa nút duyệt.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U42 | P2 | ĐẠT (commit `9c2c42f`) | Khi không tải được Cài đặt Forecast, màn Nhu cầu vật tư vẫn dùng hệ số mặc định mà không báo. Chỉ màn Forecast có thông báo |
| U43 | P2 | ĐÃ SỬA (commit `71f0391`, đọc mã) | Bản tiếng Anh: thông báo lỗi này ở màn Nhu cầu vật tư vẫn là tiếng Việt (màn Forecast đã có tiếng Anh) |

### Lần 21: forecast tính theo file Excel (commit `18362b7`, `176199f`)

Đã quyết định ngày 27/12/2026: hệ số là mức tăng/giảm so với tháng trước, nhân dồn từ tháng đủ gần nhất; tỷ trọng Part lấy 3 tháng gần nhất; không làm tròn; tháng đang chạy cũng có forecast. Quy tắc này thay cho cách bỏ mùa vụ ở Lần 15 và 16.

- So phần tính với chính file Excel gốc: đưa số bán trong file vào, lấy cùng tháng nền, 206 dòng dùng công thức chuẩn, 2.884 ô, lệch 0. 193 dòng còn lại dùng công thức khác (chỉ nhân dồn, cộng hoặc chép từ dòng khác) không nằm trong phép so này.
- Dữ liệu mẫu 320 mã, 4.160 ô mỗi trường hợp: bảng, `forecast-run` và phép tính viết riêng lệch 0, gồm cả hệ số 0, tháng đang chạy và chạy trong 01/2027. Trường hợp có lịch sử thay thế chỉ so bảng với `forecast-run`.
- Màn phụ của Part và file Xuất Excel khớp. Tính lại toàn bộ công thức của 4 file, lệch 0.
- Bảng mùa vụ thực tế đã là số bán tháng chia tháng trước.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U44 | P1 | ĐÃ SỬA (commit `64e54bd`) | File Xuất Excel tính đúng nhưng dòng 2 vẫn ghi công thức cũ "(tháng làm nền ÷ hệ số mùa vụ của tháng đó) × tỷ trọng × hệ số" |
| U45 | P2 | ĐÃ SỬA (commit `64e54bd`) | Màn Nhu cầu vật tư: tháng đang chạy giờ là forecast nhưng tiêu đề vẫn ghi "* · tới nay" |
| U46 | P2 | ĐÃ SỬA (commit `64e54bd`) | Tiếng Anh: thẻ công thức ở Cài đặt Forecast và dòng phương pháp ở màn Forecast còn tiếng Việt, có chỗ lẫn hai thứ tiếng ("Nhân dồn hệ số months") |
| U47 | P2 | ĐÃ SỬA (commit `64e54bd`) | Thẻ công thức ghi tên riêng của người dùng, nên thay bằng "file Excel gốc" |

### Lần 22: làm tròn lên từng tháng, file Xuất Excel giữ công thức (commit `d9bbca9`, `64e54bd`, bản `2596a8d`)

- Mỗi tháng làm tròn lên số nguyên, phần nhân dồn giữ số lẻ. Bảng, `forecast-run` và phép tính viết riêng lệch 0 trên 4.160 ô mỗi trường hợp (trường hợp lịch sử thay thế chỉ so bảng với `forecast-run`). Tổng dòng, tổng nhóm và tổng cuối bảng đúng.
- Màn phụ của Part: số trước khi làm tròn, hệ số và số sau khi làm tròn đúng ở 4 mã đã xem.
- File Xuất Excel, 6 file (VI, EN, có bộ lọc, lịch sử thay thế, hệ số 0, ba năm): mọi ô forecast đều là công thức. Xóa số lưu sẵn rồi tính lại bằng LibreOffice, lệch 0.
- Đổi hệ số T1 và T10 ngay trong 4 file (VI, EN, có bộ lọc, ba năm) rồi tính lại: số lượng của mọi tháng forecast khớp phép tính riêng, 0 ô lệch.
- Chưa mở file bằng Microsoft Excel thật.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U48 | P2 | ĐÃ SỬA (commit `5153cb9`) | File Xuất Excel, 3 cột số lượng đầu vào dùng định dạng `#,##0.##`: Excel hiện số nguyên có dấu chấm thừa, ví dụ "26." |

### Lần 23: cách tính chuẩn, mức nền × chỉ số mùa vụ × tỷ trọng (commit `f90d638`, `ba19ed3`, `forecast-run` v7)

Đã quyết định ngày 27/12/2026, thay cho cách nhân dồn ở Lần 21 và 22. Forecast = mức nền của model × chỉ số mùa vụ của tháng × tỷ trọng Part 12 tháng, mỗi tháng làm tròn lên. Chỉ số được quy đổi từ 12 hệ số đã cài (so với tháng trước), trung bình bằng 1.

- `forecast-run` so với phép tính viết riêng: 9 trường hợp, 4.160 ô mỗi trường hợp, lệch 0 ở số lượng, mức nền, tỷ trọng và chỉ số. Gồm hàng bán lác đác (Croston), 3 tháng không bán, lịch sử thay thế, hệ số 0, chốt ở 12/2025 và 08/2025.
- Bảng Forecast so với số lưu cho MRP: lệch 0, tổng đúng.
- Màn phụ: 6 mã, đủ ba cách lấy mức nền, đúng.
- Số thật, chỉ đọc: tự tính lại một mã mẫu từ dữ liệu bán, ra đúng mức nền, tỷ trọng và 4 tháng đã báo. Chưa so toàn bộ mã trên số thật.
- File Xuất Excel: 6 file, tính lại bằng LibreOffice, số lượng và tổng lệch 0. Doanh thu của mã dùng lịch sử thay thế lấy giá của model nguồn, chưa so bằng phép tính riêng.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U49 | P2 | ĐÃ GHI CHÚ TRONG FILE (commit `1dee242`), mức nền vẫn cố định | File Xuất Excel: sửa hệ số trong sheet "Chi so mua vu" thì chỉ số đổi nhưng mức nền (cột D) vẫn là số cố định, nên kết quả khác app khi cài cùng hệ số. Thử T10 = 1 và T1 = 0,9: 1.136/5.760 ô khác |
| U50 | P2 | ĐÃ SỬA (commit `1dee242`) | Sheet "Chi so mua vu": cột Mức, ô Tích và ô Hệ số khép vòng lưu sẵn giá trị 0, nên chế độ xem trước hoặc Protected View có thể hiện 0 |
| U51 | P2 | ĐÃ SỬA (commit `1dee242`) | Cài đặt Forecast, hàng Mùa vụ thực tế: tháng cuối chưa đủ dữ liệu vẫn được tính nếu tháng đó đã qua (dữ liệu đến 17/07, xem vào tháng 8), trong khi forecast coi tháng đó là chưa đủ |
| U52 | P2 | ĐÃ SỬA (commit `7b81633`, `4484a2f`): 0 hoặc trống tính như 1 | Hệ số 0: đặt 0 cho T1 thì không có tác dụng; đặt 0 cho tháng khác thì tháng đó đến T12 bằng 0, rồi T1 có forecast lại. Màn hình không giải thích |
| U53 | P2 | ĐÃ SỬA (commit `1dee242`) | Ví dụ ở Cài đặt Forecast còn dùng chỉ số tự tính (96,46 × 1,12), không khớp hệ số đang cài |

### Lần 24: kiểm lại U49–U53 (bản `4484a2f`)

- Dữ liệu mẫu: engine khớp phép tính riêng ở 9 trường hợp, file Xuất Excel tính lại lệch 0, sheet "Chi so mua vu" lưu sẵn đúng giá trị.
- `forecast-run` trên máy chủ còn là v7, chưa có `7b81633`. Chỉ khác khi có hệ số bằng 0; hệ số đang cài không có số 0.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U54 | P1 | ĐÃ SỬA (commit `4109bfc`) | Cài đặt Forecast: gõ 0.85 bằng bàn phím vào ô hệ số thì ra 0.0185, do ô chặn dưới 0,01 ngay ở từng phím gõ. Có từ `1dee242` |

### Lần 25: ô nhập hệ số ở Cài đặt Forecast (bản `4109bfc`)

Trình duyệt tiếng Anh: gõ 0.85, 1.05, 2.345 và lưu đều đúng, 0 thành 1 khi rời ô và khi lưu. Còn lỗi với dấu thập phân kia:

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U55 | P1 | ĐÃ SỬA (commit `08f00be`), kiểm lại trên trình duyệt tiếng Anh và tiếng Việt, 15 cách gõ | Trình duyệt tiếng Anh gõ "0,85" ra 5, gõ ".9" ra 1.059 (nối vào số cũ). Trình duyệt tiếng Việt gõ "0.85" hoặc "1.05" ra 5, gõ "0,85" thì đúng. Số trên 5 tự thành 5 mà không báo |

### Lần 26: bảng "mã có bán nhưng không được forecast" (bản `7171995`)

Dữ liệu mẫu: 106 mã phải hiện, hiện đủ 106; số lượng 3 tháng, trạng thái và ngày bán gần nhất đúng. Bật Forecast hoặc đổi vòng đời thì chỉ ghi đúng dòng đó, mã rời bảng khi đã đủ điều kiện và vào bảng forecast. Mã vừa Khai tử vừa tắt Forecast vẫn ở lại nếu mới sửa một trong hai (đúng). Admin và planner có ô sửa (đã lưu thử bằng admin), viewer chỉ xem. Tiếng Anh, điện thoại và sheet mới trong Excel đạt. Ô tìm kiếm của bảng forecast không ảnh hưởng bảng này.

Đối chiếu dữ liệu thật (chỉ đọc, tháng 9 đến 11/2026): tính ra bảng phải có 52 mã. Chưa mở màn hình thật bằng tài khoản thật.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U56 | P1 | ĐÃ SỬA (commit `1bc8850`), kiểm lại ở lần 27 | Mã có bán nhưng không có trong Part Master thì không được forecast và cũng không hiện trong bảng cảnh báo, vì bảng chỉ duyệt các dòng của Part Master. Dữ liệu thật có 63 mã nệm và foundation như vậy (60 nệm, 3 foundation), chiếm khoảng 25% số nệm bán trong 3 tháng. Cần thêm các mã này vào bảng và sheet Excel, trạng thái "Chưa có trong Part Master", không có ô sửa, kèm lời nhắc nạp Part Master mới |
| U57 | P2 | ĐÃ SỬA (commit `1bc8850`), kiểm lại ở lần 27 | Bảng bỏ qua mã không thuộc nhóm thành phẩm (foam, vỏ, thùng) nhưng màn hình không ghi điều đó. Cần một dòng ghi chú kèm số mã đã bỏ qua |

### Lần 27: mã chưa có trong Part Master và bảng "Đề xuất khai tử" (bản `43b4f2e`)

Dữ liệu mẫu, so với phép tính riêng. Mã ngoài Part Master: phải có 12, hiện đủ 12, số lượng và ngày bán đúng, không có ô sửa, có trong sheet Excel. Bảng khai tử: đủ 122 mã, 107 mã đúng mọi cột, 15 mã sai cột ngày bán (U58). Bấm Hủy thì không ghi gì. Khai tử một mã chỉ ghi đúng dòng đó. Khai tử cả collection chỉ ghi các mã không bán, mã còn bán giữ nguyên, hộp xác nhận liệt kê đủ mã. Viewer không có nút. Tiếng Anh, điện thoại, sheet Excel đạt.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U58 | P1 | ĐÃ SỬA (commit `8b60728`), kiểm lại: 107 mã đúng mọi cột, mã chưa từng bán nằm nhóm riêng không có nút cả collection | Mã không bán 3 tháng chốt nhưng đã bán lại trong tháng đang chạy vẫn bị đề xuất khai tử. Cột "Bán gần nhất" lại hiện ngày 01 của tháng bán cũ (ngày không có thật), nên người xem không biết mã vừa bán. Dữ liệu mẫu 15 mã, dữ liệu thật 6 mã. Cần bỏ các mã này khỏi đề xuất và luôn hiện ngày bán thật |
| U59 | P2 | ĐÃ SỬA (commit `8b60728`), kiểm lại: 107 mã đúng mọi cột, mã chưa từng bán nằm nhóm riêng không có nút cả collection | Mã chưa từng bán nằm chung với mã ngừng bán. Dữ liệu thật có khoảng 125 mã đề xuất, trong đó khoảng 70 mã chưa từng bán, và không mã nào được khai "Mới", nên câu "Không tính sản phẩm mới" không có tác dụng. Khai tử cả collection có thể tắt nhầm mã sắp bán. Cần tách nhóm hoặc bộ lọc "Chưa từng bán" và ghi số lượng trong hộp xác nhận |

### Lần 28: trang "Cảnh báo forecast" (bản `b20d6b7`)

Trang Forecast chỉ còn bảng forecast và nút "Cảnh báo". Trang mới, dữ liệu mẫu: 90 mã có bán không forecast, 107 mã đề xuất khai tử, 56 dòng nhóm, cảnh báo "model không bán 3 tháng" 99 mã, đều khớp phép tính riêng. Hai nhóm "Size 6 tháng" và "Dưới 3 tháng có bán" chỉ đọc code, chưa tính lại riêng. Nhóm đóng sẵn, xổ và thu gọn đúng; khai tử từng mã và cả collection ghi đúng dòng. Menu, viewer, tiếng Anh, điện thoại, file Excel đạt.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U60 | P1 | ĐÃ SỬA (commit `43df736`), kiểm lại cả 3 nút | Ba nút chuyển nhanh ở đầu trang (Có bán không forecast, Đề xuất khai tử, Cảnh báo engine) bấm vào thì nhảy về Tổng quan điều hành, vì link `#fa-...` bị bộ chuyển trang hiểu là tên trang. Cần cuộn bằng `scrollIntoView`, không đổi hash |
| U61 | P2 | ĐÃ SỬA (commit `43df736`), kiểm lại: 294 mã khác nhau, khớp | Số trên nút "Cảnh báo" cộng trùng: một mã có thể nằm ở cả đề xuất khai tử và hai nhóm cảnh báo engine nên bị đếm 3 lần. Cần đếm mã khác nhau |
| U62 | P2 | ĐÃ SỬA (commit `43df736` và bản `a4e33d7`), kiểm lại ở 1440 và điện thoại | Màn hình rộng 1440: cột Vòng đời, Forecast ở bảng 1 và nút Khai tử ở bảng 2 (khi xổ ra) nằm ngoài khung, phải cuộn ngang mới thấy. Cần thu hẹp cột tên, mô tả hoặc ghim cột thao tác bên phải |

### Lần 29: bảng cảnh báo sau khi nạp Part Master mới (dữ liệu thật, chỉ đọc)

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U63 | P1 | ĐÃ SỬA (bản `a4e33d7`), kiểm lại: 119 mã trong Part Master phải hiện, trong đó 56 mã trống Ngành, hiện đủ và đúng số lượng | Mã mới vào Part Master từ file Fishbowl chưa có Ngành và Forecast đang tắt. Bảng "có bán nhưng không forecast" chỉ nhận mã có Ngành giống các mã đang forecast, nên 58 mã nệm và foundation có bán trong 3 tháng bị bỏ khỏi bảng và bị đếm vào "nguyên vật liệu, dịch vụ". Khi Ngành trống cần xét theo tên như với mã ngoài Part Master. Đối chiếu SQL với điều kiện lọc trong `forecastPlan.ts`, chưa mở màn hình thật |
| U64 | P2 | ĐÃ SỬA (commit `e0a456c`, `f6ec34c`, `c30ce1c`), kiểm lại bằng SQL trên dữ liệu thật: CKing và Split của nệm, foundation đã chung model với các size khác, số mã bật Forecast và Khai tử không đổi | Mã mới nạp có Product Model tự tách từ tên nên khác tên đã khai cho các size cũ (còn đuôi độ dày, chữ "M", "-CKING", "-SPLIT"). Khoảng 12 mã thành một model riêng, không chung mức nền và tỷ lệ size với model gốc khi bật Forecast. Cần hiểu size CKing, Split và lấy tên model của các size đã khai |
| U65 | P2 | ĐÃ SỬA (bản `e0a456c`), kiểm lại: 74 mã trong ô chọn, không còn mã Khai tử hay ngừng hoạt động | Nút mới "Bật Forecast cả Product Model" tính cả mã đang Khai tử hoặc ngừng hoạt động: báo "Đã bật Forecast" nhưng mã đó vẫn không được forecast và vẫn nằm trong bảng. Cần bỏ qua hoặc ghi rõ trong hộp xác nhận |

Nút "Bật Forecast cả Product Model": số mã theo model khớp, bấm Hủy không ghi gì, xác nhận liệt kê đủ mã và chỉ ghi các mã đó, viewer không thấy nút.

### Lần 30: tab Forecast / Cảnh báo (bản `e0a456c`)

Mục "Cảnh báo forecast" đã rời menu, thành tab trong "Forecast & phê duyệt"; mục menu vẫn sáng khi ở tab Cảnh báo. Mở thẳng link, tải lại trang, đổi tab, nút Back của trình duyệt đều đúng. Số trên tab bằng số mã khác nhau. Tiếng Anh, viewer, điện thoại đạt; các bảng vẫn khớp phép tính riêng.

| ID | Mức | Trạng thái | Vấn đề |
|---|---|---|---|
| U66 | P2 | ĐÃ SỬA (commit `07187a9`, forecast-run v8), màn hình và engine dùng chung một quy tắc; kiểm lại với phép tính riêng, gồm cả trường hợp mượn lịch sử có CKing và Split Queen | Engine (`packages/mrp-engine/src/salesHistory.ts`, hàm `sizeOf` và `modelFromName`) chưa có quy tắc size CKing, Split như màn hình. Khi model mới mượn lịch sử model khác mà có các size này, bản forecast lưu cho MRP sẽ chia size khác với màn hình. Hiện mọi dòng Part Master đều có Product Model nên phần tách tên chưa gây lệch |
| U67 | P2 | ĐÃ SỬA (`757a1e6`, `forecast-run` v9 đang chạy; kiểm lần 32) | `forecast-run` đọc mô tả Part Master ở khóa `description`, trong khi dữ liệu lưu ở `PartDescription`, nên máy chủ không khớp được mã bán theo mô tả như màn hình. Dữ liệu thật có 5 mã khớp theo mô tả (chủ yếu Platform Base) và đều đang tắt Forecast nên chưa lệch số; bật Forecast cho các mã này thì bản lưu sẽ khác màn hình |

### Lần 31: tab Cảnh báo có 2 tab con (bản `4109e2f`)

Đã bỏ phần cảnh báo engine. Dữ liệu mẫu: 131 mã có bán không forecast và 84 mã đề xuất khai tử, khớp phép tính riêng; số trên tab là 215 mã khác nhau, khớp. Mỗi lúc chỉ hiện một tab con. Thứ tự theo Product Model rồi size từ nhỏ đến lớn đúng ở cả hai danh sách và hai sheet Excel; nhóm chưa từng bán ở cuối. Bật Forecast cả model và khai tử cả collection lưu đúng mã, số đếm cập nhật, vẫn ở đúng tab con. Tiếng Anh, viewer, điện thoại đạt. Không có lỗi mới.

### Lần 32: máy chủ khớp mã theo mô tả (`757a1e6`, `forecast-run` v9)

- Đọc mã của bản v9 đang chạy trên máy chủ: mô tả Part Master lấy từ `PartDescription`, mô tả dữ liệu bán lấy từ `description`, đúng với cách dữ liệu được lưu. U67 đóng.
- Chạy bộ tính trên dữ liệu mô phỏng: có đủ hai mô tả thì ra forecast; thiếu một trong hai thì bằng 0. 9 trường hợp so với cách tính độc lập và 49.920 ô mượn lịch sử đều không lệch.
- Chưa gọi trực tiếp hàm trên máy chủ, vì cần đăng nhập.
- Không còn mục P1 hay P2 cần sửa; U49 là giới hạn đã biết.

### Lần 33: thu gọn phần đầu tab Forecast (bản `055218e`)

Đúng: số ở các ô tóm tắt, bảng và bản lưu cho MRP (9 trường hợp, không lệch); tìm kiếm, hai ô lọc, trạng thái không có kết quả; Xuất Excel (mã xuất không đổi, số lượng và công thức khớp); Duyệt cho MRP và các báo lỗi; tài khoản chỉ xem không có nút duyệt; tab Cảnh báo và việc lưu ở đó. Nội dung phương pháp còn đủ trong biểu tượng (i).

| Mã | Mức | Trạng thái | Nội dung |
| --- | --- | --- | --- |
| U68 | P1 | ĐÃ SỬA (`8d9db40`, kiểm lần 34) | Sau khi Duyệt cho MRP, thông báo kèm các lưu ý của máy chủ (model không bán 3 tháng, bán lác đác, mã bị bỏ qua) hiện thành khung nổi cao hơn màn hình: phần đầu "Đã lưu và duyệt" bị cắt, che thanh công cụ, và tự mất sau 5 giây nên không đọc kịp. Trước đây thông báo nằm yên trên trang |
| U69 | P2 | ĐÃ SỬA (`8d9db40`, kiểm lần 34) | Từ 1200 px trở lên thanh công cụ không xuống dòng: ở 1280 px cả trang tràn ngang 76 px (sau khi có bản duyệt là 157 px), ở 1200 px tràn 156 px, nút Duyệt cho MRP nằm ngoài màn hình; ở 1440 px, sau khi có bản duyệt, nút lòi khỏi khung 27 px |
| U70 | P2 | ĐÃ SỬA (`8d9db40`, kiểm lần 34) | Điện thoại 390 px, tiếng Việt: ô "Actual đến…" không xuống dòng làm trang tràn ngang 67 px. Khung giải thích của (i) bị cắt bên phải ở cả hai ngôn ngữ |
| U71 | P2 | ĐÃ SỬA (`8d9db40`, kiểm lần 34) | Từ 1200 px trở lên mất chú thích số lớn là số lượng, số nhỏ là $; ở cỡ nhỏ hơn chỉ còn "Qty · $" |

### Lần 34: kiểm lại U68–U71 (bản `8d9db40`)

Đã đóng cả 4 mục. Kiểm ở 8 bề rộng từ 390 đến 1920 px, tiếng Việt và tiếng Anh, trước và sau khi duyệt: không tràn ngang, nút Duyệt cho MRP luôn nằm trong khung. Thông báo duyệt chỉ còn một câu; các lưu ý của máy chủ nằm trong khối mở ra được, còn nguyên tới khi bấm đóng. Khung giải thích (i) không bị cắt. Chú thích số lớn, số nhỏ có lại khi rê chuột. Không còn mục P1 hay P2 cần sửa; U49 là giới hạn đã biết.

### Lần 35: Khai tử = không forecast, nút Khai tử theo nhóm (bản `f851a60`)

Đúng: bảng Forecast và 4 sheet Excel không còn mã Khai tử nào; danh sách "Có bán nhưng không forecast" bỏ các mã này và ghi đúng số lượng; chọn Khai tử ở Master Data hay tab Cảnh báo đều tắt Forecast; bật lại Forecast cho mã Khai tử thì hỏi, đồng ý mới bỏ Khai tử và lưu đúng cả hai trường. Nút Khai tử theo nhóm: hủy thì không ghi gì, đồng ý thì lưu đủ các mã và nhóm rời bảng, lỗi giữa chừng thì báo số mã đã lưu; tài khoản không có quyền Master Data không thấy nút. Dữ liệu thật (chỉ đọc): không có mã nào vừa Khai tử vừa bật Forecast; chốt chặn trong cơ sở dữ liệu đang bật; nhu cầu MRP và việc lưu forecast đã bỏ mã Khai tử (đọc mã hàm, chưa chạy thử vì chưa có bản forecast nào được lưu).

| Mã | Mức | Trạng thái | Nội dung |
| --- | --- | --- | --- |
| U72 | P2 | ĐÃ SỬA (`0a6209f`, kiểm lần 36) | Hộp xác nhận Khai tử theo nhóm chỉ nhắc mã có bán trong 3 tháng đủ gần nhất, không nhắc mã chỉ mới bán lại trong tháng đang chạy (cùng dạng lỗi U58) |
| U73 | P2 | ĐÃ SỬA (`0a6209f`, kiểm lần 36) | Khi đang tìm hoặc lọc, hộp ghi "toàn bộ N mã" nhưng chỉ gồm các mã đang hiện; các mã còn lại của sản phẩm vẫn được forecast mà không có lời nhắc |
| U74 | P2 | ĐÃ SỬA (`0a6209f`, kiểm lần 36) | Khung sửa Master Data: nút Hỏi AI che gần hết nút "Lưu lên Supabase" (1440 px), bấm vào giữa nút sẽ trúng Hỏi AI |

### Lần 36: chống bấm nhầm Khai tử (bản `0a6209f`)

Đúng: mọi thao tác Khai tử ở màn hình Forecast (nhóm, collection, từng mã, ô Vòng đời ở tab Cảnh báo) đều mở hộp xác nhận mới; nút đỏ chỉ bấm được sau khi tích ô; Hủy, Esc và bấm ra ngoài đều không ghi gì. Hoàn tác trả lại đúng mọi trường và bảng forecast trở về như trước, vẫn dùng được khi chuyển tab. U72–U74 đóng. Tiếng Anh, điện thoại và tài khoản chỉ xem đều đạt.

| Mã | Mức | Trạng thái | Nội dung |
| --- | --- | --- | --- |
| U75 | P2 | ĐÃ SỬA (`0c4311e`, kiểm lần 37) | Hoàn tác bị lỗi giữa chừng (ví dụ mất mạng) thì nút Hoàn tác biến mất, các mã chưa khôi phục phải sửa tay ở Master Data |
| U76 | P2 | ĐÃ SỬA (`0c4311e`, kiểm lần 37) | Mã "Mới phát triển" không có bán 3 tháng gần nhất và tháng đang chạy vẫn bị đánh dấu "đang bán" trong hộp xác nhận nhóm |
| U77 | P2 | ĐÃ SỬA (`0c4311e`, kiểm lần 37) | Trong lúc nút Hoàn tác đang hiện, lưu một thay đổi khác thì thông báo mới nằm đè lên nút Hoàn tác khoảng 5 giây |

### Lần 37: kiểm lại U75–U77 (bản `0c4311e`)

Đã đóng cả 3 mục. Hoàn tác bị lỗi giữa chừng thì nút vẫn còn với đúng các mã chưa khôi phục, bấm lại là khôi phục đủ. Dấu "đang bán" đúng ở mọi nhóm sản phẩm trong dữ liệu mô phỏng. Hai thông báo xếp chồng, không che nhau. Không còn mục P1 hay P2 cần sửa; U49 là giới hạn đã biết.

### Lần 38: màn hình BOM chỉ tính mã có forecast (bản `34a19dc`)

Dữ liệu mô phỏng 24 BOM có đủ các trường hợp: 1 và nhiều phiên bản, đã chọn, lựa chọn cũ không còn trong file, chưa có BOM, BOM 2 đầu ra, Khai tử, tắt Forecast, ngừng hoạt động, bán thành phẩm nhiều tầng và BOM vòng. Đúng: số trên mọi nút lọc và danh sách; bán thành phẩm chỉ lấy theo BOM đã chọn; chọn phiên bản thì lưu đúng và số đếm đổi ngay; bật lại Forecast cho mã Khai tử nhiều phiên bản thì mã hiện ở "Cần chọn"; tài khoản chỉ xem không đổi được; điện thoại không tràn ngang. Tính lại độc lập trên dữ liệu thật (chỉ đọc): 395 mã forecast, 389 có BOM, 6 chưa có BOM.

| Mã | Mức | Trạng thái | Nội dung |
| --- | --- | --- | --- |
| U78 | P1 | ĐÃ SỬA (`dde2894`, kiểm lần 39) | Nạp file BOM mới xong, BOM cũ không còn trong file vẫn ở trạng thái "approved" nên MRP sẽ âm thầm dùng BOM cũ. Dữ liệu thật: 4 mã forecast (3 mã màn hình báo chưa có BOM; 1 mã màn hình báo "Tự động" theo BOM mới nhưng lựa chọn cũ giữ BOM cũ). Mã chỉ còn 1 phiên bản mà lựa chọn cũ đã hết hiệu lực thì `sync_bom_choice` không tự lấy BOM mới |
| U79 | P2 | ĐÃ SỬA (`c7de823`, kiểm lần 39) | Bản tiếng Anh: các chữ mới của màn hình BOM (nút lọc, 2 ô chỉ số, "Chưa có BOM", "BOM đã chọn không còn trong file") vẫn là tiếng Việt |
| U80 | P2 | ĐÃ SỬA (`c7de823`, kiểm lần 39) | Màn hình 1280 px: nhãn "BOM đã chọn không còn trong file" bị cắt ở mép bảng |
| U81 | P2 | ĐÃ SỬA (`c7de823`, kiểm lần 39) | Dưới cột Số phương thức vẫn ghi "cần chọn" cho mã đã chọn xong và mã Không forecast |

### Lần 39: kiểm lại màn hình BOM và BOM trong cơ sở dữ liệu (bản `c7de823`)

- U78: đọc migration `bom_choice_rules` và đối chiếu chỉ đọc trên dữ liệu thật. Tính độc lập từ file BOM mới nhất: 389 BOM được dùng (352 tự động, 37 đã chọn). BOM "approved" trong cơ sở dữ liệu khớp cả 389 về mã, phiên bản, số lượng đầu ra; 7.107 dòng vật tư khớp hết, lệch 0. Không còn BOM nào ngoài file mới.
- U79: chế độ tiếng Anh không còn chữ tiếng Việt ở cả 6 nút lọc và các chú thích.
- U80: nhãn rút gọn thành "BOM cũ đã mất", có chú thích khi rê chuột. Ở 1280 px và điện thoại, bảng rộng 1120 px nên cột Trạng thái nằm ngoài khung và phải cuộn ngang; cuộn hết thì thấy đủ nhãn.
- U81: "cần chọn" chỉ hiện ở mã thật sự còn phải chọn.
- Số đếm, lưu lựa chọn, mã Khai tử bật lại forecast và quyền chỉ xem: đúng như lần 38.
- Cảnh báo MRP `missing_bom` và `bom_needs_selection` (`3aae891`): đọc mã nguồn, định nghĩa trong migration và trạng thái dữ liệu thật; chưa chạy MRP trên dữ liệu thật. Phát hiện 3 điểm:

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U82 | P1 | ĐÃ SỬA (`68408e7`, `6366771`, kiểm lần 40) | Cảnh báo "có forecast nhưng chưa có BOM" không bao giờ hiện khi mã không có trong file BOM: `is_make` lấy từ file BOM nên mã thiếu BOM thành hàng mua, `item_bom_status` trả về trống. Dữ liệu thật: cả 6 mã forecast chưa có BOM đều bị như vậy |
| U83 | P1 | ĐÃ SỬA (`mrp-run` phiên bản 3, kiểm lần 41) | Hàm `mrp-run` đang chạy vẫn là phiên bản 1, triển khai trước khi có 2 cảnh báo này. Cần triển khai lại trước lần chạy MRP đầu tiên |
| U84 | P2 | ĐÃ SỬA (`3239d4b`, đọc mã lần 40) | Danh sách "Cảnh báo từ MRP" chưa có tên cho 2 loại mới nên hiện tiêu đề "Thiếu chính sách NCC" |

### Lần 40: kiểm lại cảnh báo BOM của MRP (bản `1985822`)

- U82: trạng thái trên dữ liệu thật (chỉ đọc) là 389 mã "ok", 6 mã "missing"; chạy bộ tính với dữ liệu mô phỏng `is_make = false` thì có cảnh báo `missing_bom`. Mã đã có chính sách NCC được coi là hàng mua nguyên chiếc, không cảnh báo.
- U84: hai loại cảnh báo đã có tên riêng, tiếng Việt và tiếng Anh. Phần nội dung còn thiếu bản tiếng Anh (U86).
- U83 còn mở: bản `mrp-run` mới chưa được triển khai.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U85 | P2 | ĐÃ SỬA (`e9c45f7`, kiểm lần 41) | Mã chưa có BOM bị báo hai lần: "Chưa có BOM" và thêm "Thiếu chính sách NCC", vì vẫn được tính như hàng mua. Chỉ nên giữ cảnh báo đầu |
| U86 | P2 | ĐÃ SỬA (`c54ba43`, kiểm lần 41) | Bản tiếng Anh: tiêu đề đã dịch nhưng nội dung hai cảnh báo BOM vẫn là tiếng Việt vì danh sách `ALERT_EN` chưa có mẫu câu của chúng |

### Lần 41: `mrp-run` phiên bản 3 và lưu forecast nhanh hơn (bản `9933e0d`)

- U83, U85: đọc mã đang chạy của `mrp-run` phiên bản 3 (bộ tính 0.5.5): có đủ hai cảnh báo BOM, và mã chưa có BOM chỉ còn một cảnh báo. Chạy lại mẫu kiểm: đúng.
- U86: ba mẫu câu tiếng Anh khớp nguyên văn thông báo của bộ tính.
- Lỗi quá thời gian khi lưu forecast (`20261227100900`): đọc mã và đo chỉ đọc trên dữ liệu thật. Bước tra mã cho 395 mã mất 0,17 giây; phần bung BOM cho 13 tháng (9.451 dòng) mất 0,32 giây; giới hạn là 8 giây. Hai số đo này chạy bằng quyền quản trị, chưa đo bước ghi và chưa đo bằng tài khoản người dùng. Lúc kiểm chưa có phiên bản forecast nào được lưu.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U87 | P2 | ĐÃ SỬA (`a554f05`, `mrp-run` phiên bản 4, kiểm lần 42) | `mrp-run` đọc nhu cầu theo từng trang 1.000 dòng (khoảng 10 trang) nhưng `mrp_forecast_demand` và các bảng đọc kèm không có thứ tự cố định, nên có nguy cơ sót hoặc lặp dòng giữa các trang mà không báo lỗi. Chưa thấy xảy ra; nên thêm thứ tự sắp xếp trước lần chạy MRP đầu tiên |

### Lần 42: lần chạy MRP thật đầu tiên (chỉ đọc)

- U87: mã đang chạy của `mrp-run` phiên bản 4 có thứ tự cố định cho mọi bảng đọc theo trang; các cột dùng để sắp xếp đều tồn tại.
- Forecast đã được duyệt và MRP đã chạy trên hệ thống thật, bằng phiên bản 3 (trước khi sửa U87). Đối chiếu độc lập: nhu cầu của 10.751 dòng mã-tháng khớp hết, nên lần chạy này không bị sót hay lặp dòng nhu cầu; hàng đang về cũng khớp; cân đối tồn, MOQ, vùng khóa: 0 lỗi.
- 5 cặp dòng PO giống hệt nhau là các dòng khác nhau trong file nguồn (khác số dòng), không phải lặp do phép nối.
- Dữ liệu đầu vào còn thiếu nên kế hoạch chưa dùng để đặt hàng được: chưa có tồn kho; cả 246 dòng PO đã quá ngày về nên đều được tính là về ngay trong tháng chạy; mới một NCC có lead time.
- 6 mã chưa có BOM đều có forecast bằng 0, nên MRP không hiện cảnh báo cho chúng. Chúng vẫn nằm trong danh sách ở màn hình BOM.

### Lần 42b: màn hình đọc kết quả MRP

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U88 | P1 | ĐÃ SỬA (`702a609`, kiểm lần 43) | `restAll` trong `planModule.js` đọc từng trang 1.000 dòng nhưng chỉ sắp theo tháng, nên dòng bị sót và lặp. Mô phỏng cùng cách đọc bằng SQL trên lần chạy thật: bảng theo mã-tháng 10.751 dòng chỉ còn 10.205 dòng khác nhau; kế hoạch đặt hàng 7.443 dòng còn 6.970, sót 62 trên 1.234 dòng có số lượng đặt, tổng một tháng lệch tới 60%. Ảnh hưởng màn hình và file gửi NCC; số lưu trong cơ sở dữ liệu vẫn đúng. Cần thêm `id` vào cuối `order` của mọi lệnh `restAll` |
| U89 | P1 | ĐÃ SỬA (`702a609`, kiểm lần 43) | Tổng quan cung ứng: ô "Mã sắp hết hàng" đếm mọi cảnh báo mức cao, gồm cả thiếu chính sách và thiếu lead time (265 thay vì 111); ô "Mã dưới tồn an toàn" đếm cả PO quá ngày về (246 thay vì 0). Danh sách cảnh báo cũng ghi PO quá ngày về là "Dưới tồn an toàn" |

### Lần 43: kiểm lại U88, U89 (bản `8419ccd`)

- U88: cả 5 lệnh `restAll` đã sắp thêm theo `id`. Mô phỏng lại bằng SQL trên lần chạy thật: 10.751/10.751 và 7.443/7.443 dòng, không sót, không lặp.
- U89: đọc mã và đối chiếu số đếm: 111 mã sắp hết hàng, 0 mã dưới tồn an toàn; cảnh báo PO có tên "PO quá ngày về".
- Chưa mở màn hình thật bằng tài khoản đăng nhập.

### Lần 44: đặt hàng theo bộ nệm cho một NCC (bản `d7b6959`, `mrp-run` phiên bản 5)

Cách kiểm: chạy bộ tính với dữ liệu mô phỏng, và mô phỏng cách quy đổi PO bằng SQL chỉ đọc trên dữ liệu thật. Chưa có lần chạy MRP thật nào ở chế độ này; chưa mở màn hình có dòng theo bộ.

Đúng: mỗi nệm một dòng, nhu cầu bằng forecast nệm, nhu cầu linh kiện không bị tính thêm lần nữa, giá một bộ cộng đúng trong bộ tính, NCC khác không đổi.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U90 | P1 | ĐÃ SỬA (`4e526b0`, kiểm lần 45), đã triển khai (`mrp-run` bản 7) | Tồn kho linh kiện của NCC đặt theo bộ bị bỏ qua. Mẫu kiểm: có sẵn 500 áo nệm và 500 foam, chế độ linh kiện không đặt gì, chế độ theo bộ vẫn đặt đủ như khi tồn bằng 0. Nạp tồn kho xong sẽ đặt dư |
| U91 | P1 | ĐÃ SỬA (`4e526b0`, kiểm lần 45), đã triển khai (`mrp-run` bản 7) | PO linh kiện được quy đổi cho nệm theo thứ tự tên, không theo nhu cầu. Linh kiện dùng chung bị dồn hết cho nệm đứng đầu bảng chữ cái: mẫu kiểm cho A 180, B 0 dù cần A 60, B 120. Dữ liệu thật: 336 trên 385 nệm chỉ dùng linh kiện dùng chung; 362 trên 2.164 bộ quy đổi vượt cả nhu cầu 13 tháng của nệm được gán |
| U92 | P1 | ĐÃ SỬA (`2f16973`, kiểm lần 45) | `save_mrp_result` lấy đơn giá và CBM từ chính sách mua của mã trên dòng; dòng theo bộ là mã nệm nên không có, giá trị PO của NCC này sẽ mất. Cần lưu giá và CBM một bộ do bộ tính đã tính |
| U93 | P2 | ĐÃ SỬA (`b21e7fd`, kiểm lần 45) | Định mức linh kiện được làm tròn khi hiện: 945 trên 1.604 định mức nhỏ hơn 0,5 sẽ thành "× 0 / bộ". Số linh kiện làm tròn lên theo từng nệm từng tháng nên tổng bị đội lên: tháng 4/2027 có 19 trên 145 linh kiện cao hơn nhu cầu trên 10%, có mã từ 6,68 thành 110. Nên hiện số lẻ và chỉ làm tròn ở tổng theo linh kiện |

### Lần 45: đặt hàng theo bộ sau khi sửa (`4e526b0`)

- U90, U91: chạy lại mẫu kiểm, tồn linh kiện đã được trừ và PO linh kiện được chia theo nhu cầu (cần A 60, B 120 thì chia 59 và 118, dư 3).
- U92: hàm lưu kết quả trên hệ thống thật đã có đơn giá và CBM theo bộ; cả 385 nệm đều tính được giá.
- U93: mở màn hình với dữ liệu mô phỏng, tiếng Việt, tiếng Anh, tài khoản chỉ xem, 1280 px và điện thoại: định mức hiện số lẻ, tổng linh kiện khớp tính độc lập, sửa số ở cột PO thì dòng linh kiện đổi theo, Excel có đủ trang "Parts detail" và "Parts total". Ô "Đặt theo bộ" có hỏi xác nhận, bấm Hủy thì không ghi.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U94 | P1 | ĐÃ SỬA (`20b298f`, kiểm lần 46), đã triển khai (`mrp-run` bản 7) | Linh kiện có định mức nhỏ hơn 1 không được kiểm khi tính bộ có sẵn. Có áo nệm mà thiếu foam khối thì bộ vẫn coi là đủ: foam không được đặt và không có cảnh báo. Dữ liệu thật: 101 nệm có nhu cầu rơi vào trường hợp này, 16 linh kiện |
| U95 | P1 | ĐÃ SỬA (`20b298f`, kiểm lần 46), đã triển khai (`mrp-run` bản 7) | PO linh kiện thật bị thay bằng dòng quy đổi. Trang "Open POs" trong file gửi NCC sẽ có số PO không có thật, và cảnh báo PO quá ngày về bị mất |

### Lần 46: MOQ theo nệm và quy đổi container (`20b298f`, chưa triển khai)

- U94, U95: chạy lại mẫu kiểm. Foam thiếu được đặt thành dòng linh kiện và có cảnh báo; PO thật còn nguyên trên kế hoạch và vẫn cảnh báo quá ngày về.
- MOQ: nệm có khai báo dùng số khai báo, nệm chưa có dùng 50. Bảng MOQ chép từ ảnh (100 dòng) đã so từng dòng với ảnh, không sai dòng nào.
- Kiện mỗi container 40HC: Twin/Twin XL 21, Full 14, Queen 12, King 10, đúng công thức (cạnh 12 m, 2 lớp, 90%).
- Đọc mã SQL `20261227101300`: chưa có trên hệ thống thật lúc kiểm. Màn hình và Excel chưa hiện số kiện, chưa kiểm được.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U96 | P2 | ĐÃ SỬA (`6715ec7`, `ae7b731`, kiểm lần 47), đã triển khai (`mrp-run` bản 7) | Nệm dòng "SPLIT HEAD" có size Twin, Full, Queen, King bình thường nhưng bị coi là không có bề rộng kiện vì tên có chữ SPLIT: 25 nệm bị bỏ khỏi ước tính container |
| U97 | P1 | ĐÃ SỬA (`6715ec7`, `ae7b731`, kiểm lần 47), đã triển khai (`mrp-run` bản 7) | Khi chưa khai báo số bộ mỗi kiện, tháng có hàng vẫn ghi 0 kiện, 0 container thay vì để trống. Khai báo thiếu một phần thì tổng thấp hơn thực tế mà chỉ có số đếm dòng thiếu đi kèm |
| U98 | P2 | ĐÃ SỬA (`6715ec7`, `ae7b731`, kiểm lần 47), đã triển khai (`mrp-run` bản 7) | Lỗi đọc bảng MOQ bị bỏ qua, MRP lặng lẽ dùng MOQ 50 cho mọi nệm. Nệm CKING (5 mã) chưa có bề rộng kiện nhưng không có trong "Dữ liệu cần bổ sung" |

### Lần 47: màn hình MOQ, kiện và container (`d9a2620`, bộ tính 0.7.1 trong mã)

- U96, U97: chạy lại mẫu kiểm, nệm SPLIT HEAD tính theo size, tháng chưa có số bộ/kiện trả về trống. U98: đọc mã, đã bỏ chỗ nuốt lỗi và thêm size chưa có bề rộng kiện vào "Dữ liệu cần bổ sung".
- Màn hình kế hoạch với dữ liệu mô phỏng: MOQ, nhãn "MOQ tạm 50", số bộ/kiện, số kiện từng tháng, dòng Kiện / Container và số dòng thiếu khớp tính độc lập. Xem được bằng tiếng Việt, tiếng Anh, tài khoản chỉ xem, 1280 px và điện thoại.
- Bảng khai báo: sửa một ô giữ nguyên ô kia, SKU không khớp được liệt kê, tài khoản chỉ xem không có ô nhập, bảng ẩn khi cơ sở dữ liệu chưa có.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U99 | P1 | ĐÃ SỬA (`20d02da`, kiểm trên hệ thống thật lần 49) | `save_mrp_result` không lưu `packing` của dòng kế hoạch và bảng dòng kế hoạch không có cột này. Trên hệ thống thật sẽ không hiện "MOQ tạm 50", số bộ/kiện và số kiện từng dòng |
| U100 | P1 | ĐÃ SỬA (`46cb533`, kiểm lần 48) | Sửa số ở cột PO thì dòng Kiện / Container và Excel vẫn giữ số cũ của bộ tính. Mẫu kiểm: tăng 120 lên 900 bộ, vẫn 5 kiện / 0,47 container (đúng là 13 / 1,13) |
| U101 | P1 | ĐÃ SỬA (`46cb533`, kiểm lần 48) | Nhập file chỉ có cột MOQ sẽ xóa số bộ/kiện đã khai báo của các SKU trong file; ô để trống cũng xóa giá trị cũ |
| U102 | P2 | ĐÃ SỬA (`46cb533`, kiểm lần 48) | File có số bộ/kiện bằng 0 bị cơ sở dữ liệu từ chối cả lô. Ô ghi chữ bị đổi thành trống mà không báo |
| U103 | P2 | ĐÃ SỬA (`46cb533`, kiểm lần 48) | Khi chưa có số bộ/kiện, Excel ghi 0 kiện và 0 container (màn hình ghi "—"), và cột "Sets per bale" lại chứa bội số đặt hàng |

### Lần 48: kiểm lại màn hình MOQ, kiện và container (`280ef17`)

- U100: tăng 120 lên 900 bộ thì dòng Kiện / Container và Excel đều thành 13 / 1,13. Nệm chưa có bề rộng kiện được đếm là dòng thiếu, giống bộ tính.
- U101, U102: file chỉ có MOQ giữ nguyên số bộ/kiện đã khai; dòng có số 0 hoặc chữ bị bỏ qua và liệt kê; file không có cột SKU thì báo lỗi, không ghi gì.
- U103: tháng chưa có số bộ/kiện ghi "chưa tính được" trên màn hình, "n/a" trong Excel.
- U99: đọc mã SQL, `packing` đã được lưu theo dòng kế hoạch. Lúc kiểm, migration và bộ tính 0.7.1 chưa có trên hệ thống thật.

### Lần 49: MOQ trên hệ thống thật (chỉ đọc, migration `20261227101300`)

- 97 dòng MOQ đã nạp khớp với ảnh, 62 dòng là nệm đang đặt theo bộ; 3 SKU không có mã hàng tương ứng. Nệm chưa có MOQ dùng 50. Cài đặt container 12 m, 2 lớp, 90%.
- Bảng mới chỉ người đăng nhập đọc được. Cột `packing` và hàm lưu kết quả đã có (U99).
- Bộ tính 0.7.1 chưa triển khai lúc kiểm (đang chạy bản 6), nên chưa có kế hoạch thật để đối chiếu.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U104 | P1 | ĐÃ SỬA (`9de2a04`, kiểm lần 50) | 385 nệm thiếu số bộ/kiện và 5 nệm thiếu bề rộng kiện không hiện ở "Dữ liệu cần bổ sung": khung này không đọc `v_mrp_data_issues`. Danh sách trên màn hình chưa có kết quả MRP chỉ tải 200 dòng đầu, cả 200 đều là mã chưa có chính sách NCC |
| U105 | P2 | ĐÃ SỬA (`9de2a04`, kiểm lần 50) | Bảng khai báo số bộ/kiện chỉ liệt kê nệm đã có dòng khai báo hoặc có trong kế hoạch theo bộ. Trước lần chạy MRP tới chỉ thấy 97 SKU, trong đó 35 không phải nệm đang đặt, và thiếu 323 nệm |

### Lần 50: bộ tính 0.7.1 trên hệ thống thật và danh sách cần khai báo (`66fa1e0`)

- Đã đọc mã `mrp-run` bản 7 đang chạy: phần đặt theo bộ, MOQ, kiện, container và phần đọc dữ liệu giống mã nguồn. U90, U91, U94 đến U98 đã lên hệ thống thật.
- U104, U105 với 420 nệm mô phỏng: "Dữ liệu cần bổ sung" đếm đủ, bấm liên kết thì tới đúng bảng, dòng cũ xếp cuối. Xuất danh sách, điền số bộ/kiện rồi nhập lại: 420/420 dòng đúng, MOQ giữ nguyên.
- Chưa có lần chạy MRP nào bằng bản 7, nên chưa đối chiếu được kế hoạch thật.

### Lần 51: nạp tồn kho không có cột ngày, lỗi lưu kết quả MRP (`d142d35`)

- File tồn kho mẫu mới: số mã, số dòng, tổng giá trị trên màn hình và trên hệ thống thật khớp tính độc lập từ file. Chưa bấm "Ghi" thì không ghi gì, "Hủy" không ghi gì.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U106 | P1 | ĐÃ SỬA (migration `20261227101500`), một lần chạy thật đã lưu xong | Lưu kết quả MRP quá 8 giây nên lần chạy bị hủy. Giới hạn của riêng hàm lưu đã nâng lên 60 giây; cách lâu dài là lưu theo từng phần |
| U107 | P2 | ĐÃ SỬA (`7895190`, kiểm lần 52) | Nhập được ngày tồn kho ở tương lai; file có Month/Year của tháng đang chạy bị ghi là ngày cuối tháng. MRP lấy ngày lớn nhất nên các lần nạp sau bị bỏ qua |
| U108 | P2 | ĐÃ SỬA (`7895190`, kiểm lần 52) | Chọn file khác khi đang chờ chọn ngày thì ô chọn ngày của file cũ vẫn còn, bấm "Ghi" sẽ ghi file cũ |
| U109 | P2 | ĐÃ SỬA (`7895190`, `1367aea`, kiểm lần 53) | Bản tiếng Anh của ô chọn ngày còn lẫn tiếng Việt |
| U110 | P2 | ĐÃ SỬA (`7895190`, kiểm lần 52) | Màn hình lấy lần nạp gần nhất, MRP lấy ngày tồn kho lớn nhất, nên có thể dùng hai bản khác nhau. Màn Tồn kho chỉ ghi tháng/năm |

### Lần 52: mẫu file PO mới, sửa ngày tồn kho, lần chạy MRP thật đầu tiên trên bản 0.7.1 (`7895190`)

- File PO mẫu "Purchase Order Summary": cả 3.781 dòng, 710 PO đọc từ màn hình khớp từng dòng với cách đọc độc lập (mã, NCC, trạng thái, số lượng, đơn vị, ngày).
- Lần chạy MRP thật (chỉ đọc): phép tính tồn theo tháng không lệch dòng nào, nhu cầu khớp forecast, không có dòng trùng, số đặt của nệm không dưới MOQ, tiền từng dòng đúng, mọi linh kiện trong bộ đều đủ cho nhu cầu.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U111 | P2 | ĐÃ SỬA (`1367aea`, kiểm lần 53) | Cảnh báo khi đọc file PO (dòng Partial không có số đã nhận, trạng thái lạ) không hiện trên màn hình |
| U112 | P1 | ĐÃ SỬA (migration `101600`, `101800`, `101900`, `102000` đã áp dụng, kiểm lần 56), cần chạy lại MRP | Mã có từ 2 NCC trở lên và chưa chọn NCC ưu tiên: MRP lấy NCC theo thứ tự mã nội bộ, tức là ngẫu nhiên, và không cảnh báo. 53 mã có nhu cầu bị ảnh hưởng, 24 mã khác với NCC của PO gần nhất. Trong đó 28 mã có Havas là một NCC: các mã này không nằm trong bộ nệm, nên bộ thiếu linh kiện và giá bộ thấp hơn thật. App cũ lấy NCC của PO gần nhất |
| U113 | P2 | ĐÃ SỬA (migration `101600`, `101800`, `101900`, `102000` đã áp dụng, kiểm lần 56), cần chạy lại MRP | Nạp PO mới không cập nhật giá mua đã lưu của cặp NCC và mã hàng, nên kế hoạch dùng giá cũ ở một số mã |
| U114 | P2 | ĐÃ SỬA (migration `101600`, `101800`, `101900`, `102000` đã áp dụng, kiểm lần 56), cần chạy lại MRP | Dòng PO đang mở có mã không nằm trong Part Master bị bỏ qua mà không báo (3 dòng) |
| U115 | P2 | ĐÃ SỬA (migration `101600`, `101800`, `101900`, `102000` đã áp dụng, kiểm lần 56), cần chạy lại MRP | Bản sửa U112 chỉ chọn NCC một lần: mã đã có NCC do hệ thống tự gán thì PO mới của NCC khác không đổi được nữa (hiện có 3 mã) |
| U116 | P1 | ĐÃ SỬA (dữ liệu thật; `d71375c` để không chép lại), cần chạy lại MRP | Lead time khai theo mã ở app cũ bị chép cho mọi NCC của mã đó, nên 18 mã có nhu cầu dùng 90 ngày thay vì 30 ngày của NCC |

### Lần 54: tăng tốc tải dữ liệu (`423290f`)

- Tải nhiều trang cùng lúc: đủ dòng, không trùng, nội dung 4 màn hình hoạch định giống hệt bản trước (dữ liệu giả 19.760 dòng tháng, 15.200 dòng kế hoạch). Ô đang gõ không bị xóa.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U117 | P1 | ĐÃ SỬA (`38304f6`, kiểm lần 55) | Sửa số lượng PO trong lúc màn hình đang làm mới ngầm: đã lưu đúng nhưng màn hình quay về số cũ đến khi bấm "Tải lại" |
| U118 | P1 | ĐÃ SỬA (`38304f6`, kiểm lần 55) | Lần làm mới ngầm về trễ ghi đè dữ liệu mới hơn vừa tải, có thể hiện lại kế hoạch cũ |

### Lần 56: thẻ "Theo nệm: NVL thiếu / dư" (`9a02311`), quy tắc chọn NCC đã áp dụng

- Hệ thống thật sau khi áp dụng: mỗi mã có đúng 1 NCC chính, 133 mã nhiều NCC đều khớp quy tắc (NCC mặc định của nhóm, sau đó PO gần nhất). Sau migration `102000`, 56 trong 318 nệm có forecast là bộ Havas, bộ chỉ gồm vỏ áo, foam box và vỏ foundation.
- Thẻ mới: cách tính tháng đủ dùng và nhãn đúng trên dữ liệu giả, lọc, tìm và giữ thẻ khi tải lại đều chạy.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U119 | P1 | ĐÃ SỬA (`c469019`, kiểm lần 57) | Nệm không đặt theo bộ (262 mã) sẽ mất khỏi thẻ sau lần chạy MRP tới, vì kết quả MRP chỉ có dòng nệm cho bộ Havas |
| U120 | P1 | ĐÃ SỬA (`c469019`, kiểm lần 57) | Linh kiện trong bộ Havas (77 mã) hiện tồn 0, đang về 0, "Không cần" dù đang có PO |
| U121 | P1 | ĐÃ SỬA (`c469019`, kiểm lần 57) | Nệm theo bộ chỉ liệt kê linh kiện trong bộ. 45 bộ còn dùng vật tư khác đang thiếu mà thẻ không hiện |
| U122 | P2 | ĐÃ SỬA (`c469019`, kiểm lần 57) | Cột "Đang về" của bộ gồm cả tồn linh kiện quy đổi |
| U123 | P2 | ĐÃ SỬA (`c469019`, kiểm lần 57) | Nệm không có BOM vẫn ghi "Tự sản xuất" |
| U124 | P2 | ĐÃ SỬA (`c469019`, kiểm lần 57) | Số lượng mỗi nệm làm tròn 1 số lẻ nên định mức nhỏ hiện 0 |
| U125 | P2 | ĐÃ SỬA (`8a62919`, kiểm lần 58) | Mở dòng chi tiết thì trang tràn ngang |
| U126 | P2 | ĐÃ SỬA (`c469019`, kiểm lần 57) | Đọc BOM hoặc PO lỗi thì báo "Chưa có BOM" và nhớ luôn kết quả đó; nạp PO hoặc BOM mới không làm mới |

### Lần 57: kiểm lại thẻ "Theo nệm" (`b8e67be`)

- U125 chưa hết: mở dòng chi tiết thì trang vẫn tràn ngang ở 1440, 1280 px và điện thoại.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U127 | P1 | ĐÃ SỬA (`8a62919`, kiểm lần 58) | Linh kiện trong bộ tính đủ forecast của tháng chạy MRP, trong khi máy tính MRP chỉ tính số ngày còn lại, nên 33 trong 77 mã lệch tháng bắt đầu thiếu |
| U128 | P2 | ĐÃ SỬA (`8a62919`, kiểm lần 58) | Nệm có forecast nhưng chưa có BOM ghi nhãn "Không cần" |

### Lần 58: phương thức sản xuất theo collection (`40522d2`, engine 0.8.0 = `mrp-run` v8, migration 102100)

- Thẻ "Theo nệm": U125, U127, U128 đã hết (tràn ngang 0 ở 1440, 1280 px và điện thoại; tháng chạy MRP tính theo số ngày còn lại).
- Mã nguồn `mrp-run` đang chạy khớp với kho mã ở phần thay đổi của 0.8.0 (đọc mã).
- Chạy thử engine: collection đặt BTP Havas mà chưa có BOM BTP vẫn ra dòng đặt Havas theo nệm (đúng MOQ, có trừ tồn), không mua vật tư AS cho mã đó và có cảnh báo mức cao.
- Chạy thử màn hình (dữ liệu giả lập, VI, EN, người chỉ xem): ô chọn lưu đúng, màn BOM khoá BOM sai phương thức, tự lấy BOM đúng phương thức và báo mã cần bổ sung BOM.
- Lần chạy MRP thật mới nhất (engine 0.7.1, chỉ đọc): cộng dồn tháng, nhu cầu, MOQ, thành tiền không lệch; 59 bộ Havas chỉ gồm Cover, Foam Box, Foundation Cover. Lần chạy này chưa có phương thức theo collection.
- Chưa kiểm được: chọn phương thức và chạy MRP 0.8.0 trên dữ liệu thật.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U129 | P1 | ĐÃ SỬA (`eaa038f`, kiểm lần 59) | Nhóm không có collection trong Part Master (38 mã đang forecast): chọn phương thức báo thành công nhưng không có tác dụng, vì lưu theo tên nhóm mà không mã nào khớp |
| U130 | P1 | ĐÃ SỬA (`eaa038f`, `80151e5`, kiểm lần 59 và 60) | Collection đặt BTP Havas có BOM thiếu Cover hoặc Foam Box vẫn được tính là "Tự động", không nằm trong mục "Cần bổ sung BOM" và MRP không cảnh báo; chỉ có một dòng chữ nhỏ |
| U131 | P2 | ĐÃ SỬA (`eaa038f`, kiểm lần 59) | Áp dụng lại lựa chọn BOM bị lỗi thì màn hình vẫn báo thành công |
| U132 | P2 | ĐÃ SỬA (`80151e5`, kiểm lần 60) | Mã đặt BTP Havas không có BOM nào trong file thì không ra dòng đặt Havas, chỉ có cảnh báo (hiện các mã này đều có forecast 0) |
| U133 | P2 | ĐÃ SỬA (`eaa038f`, kiểm lần 59) | Thẻ "Theo nệm": nệm đặt Havas chưa có BOM BTP ghi nguồn "Tự sản xuất" (đọc mã) |
| U134 | P2 | ĐÃ SỬA (`eaa038f`, kiểm lần 59) | Hai lần chạy MRP bấm cách nhau 13 giây: lần sau hỏng vì quá thời gian lưu. Chưa rõ nguyên nhân; nên chặn chạy MRP khi đang có lần chạy khác |

### Lần 59: kiểm lại phương thức theo collection (`6e1f68a`, engine 0.8.1 trong mã)

- Chạy lại màn hình: nhóm không có collection lưu theo từng mã và bỏ chọn được (kể cả mã có dấu nháy kép, dấu phẩy, ngoặc); BOM BTP thiếu Cover nằm trong mục "Cần bổ sung BOM theo phương thức"; áp lại BOM bị lỗi thì có thông báo.
- U133, U134 kiểm bằng đọc mã. Engine 0.8.1: 35 kiểm thử đạt; mã không có BOM nào vẫn ra dòng đặt Havas.
- Migration 102200 chưa có trên cơ sở dữ liệu thật lúc kiểm (khoảng 22:55, giờ Việt Nam).

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U135 | P2 | ĐÃ SỬA (`3daaaac`, kiểm lần 59) | Cảnh báo MRP mới "BOM BTP thiếu Cover hoặc Foam Box" chưa có bản tiếng Anh |

### Lần 60: engine 0.8.1 (`mrp-run` v9) và migration 102200 đã chạy thật

- Mã nguồn `mrp-run` đang chạy có đủ thay đổi của 0.8.1 (đọc mã); chặn chạy MRP hai lần cùng lúc đã có trên cơ sở dữ liệu.
- Đọc dữ liệu thật với phương thức vừa chọn: 13 nệm được đánh dấu BOM BTP thiếu Cover hoặc Foam Box, 1 nệm thiếu BOM BTP, không mã nào chọn AS mà thiếu BOM AS.
- U130, U132 đóng. Chưa có lần chạy MRP thật nào trên 0.8.1.

### Lần 61: màn MRP gộp (`d9b89a1`)

- Chạy thử trên dữ liệu giả lập (VI, EN, 1280 px, điện thoại, người chỉ xem): link cũ về đúng thẻ, nút chạy MRP, bảng kế hoạch, xuất Excel, tiếng Anh và bề rộng trang đều đạt; MPS và nhu cầu vật tư đúng với số tính tay.
- Người không có quyền MRP không thấy màn này và được đưa về màn khác.
- Đối chiếu với lần chạy MRP thật (chỉ đọc): 151 trong 167 vật tư ngoài bộ Havas có ở cả hai bên bị lệch, xem U136.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U136 | P1 | ĐÃ SỬA (Lần 62) | Máy tính MRP không trừ tồn thành phẩm cho nệm AS tự làm, nên nhu cầu vật tư cao hơn MPS × BOM và kế hoạch đặt dư vật tư; bộ Havas thì có trừ |
| U137 | P2 | ĐÃ SỬA (Lần 62) | Thẻ Nhu cầu NVL dùng BOM, phương thức, tồn hiện tại với forecast của lần chạy cũ, không nhắc chạy lại MRP |
| U138 | P2 | ĐÃ SỬA (Lần 62) | Dòng tổng của nhóm cộng các đơn vị tính khác nhau |
| U139 | P2 | ĐÃ SỬA (Lần 62) | Quyền "Nhu cầu vật tư" còn trong màn tài khoản nhưng không mở được màn nào |
| U140 | P2 | ĐÃ SỬA (Lần 62) | Nút Quay lại của trình duyệt không về thẻ trước |
| U141 | P2 | ĐÃ SỬA (Lần 62) | Vật tư chưa có NCC không được đánh dấu ở thẻ Nhu cầu NVL, dù bước tính MRP bỏ qua các mã này |

### Lần 62: kiểm tra lại U136-U141 (`91f20f2`, `1d7394d`, mrp-run v10)

- U136: nhu cầu vật tư nay tính từ MPS. 200 tình huống ngẫu nhiên (nhiều nệm chung vật tư, có bộ Havas, tồn âm, ngày chạy bất kỳ), 6.000 ô so với số tính riêng, không lệch. Bảng BOM bung sẵn trên dữ liệu thật khớp cách bung cũ ở cả 4.303 ô. Đã đọc mã đang chạy trên máy chủ, đúng bản 0.9.0.
- U137-U141: đạt trên dữ liệu giả lập (nhắc chạy lại MRP, dòng nhóm nhiều đơn vị, nút Quay lại và Tiến, nhãn chưa có NCC, bỏ quyền thừa; VI, EN, điện thoại).
- Chưa kiểm tra: chưa có lần chạy MRP thật nào trên 0.9.0; cần đối chiếu sau lần chạy tới.

### Lần 63: MPS và Purchase Order thành mục menu riêng, bảng MPS 3 cột mỗi tháng (`902504e`, `429b1cf`)

- Đạt trên dữ liệu giả lập (VI, EN, điện thoại, người chỉ xem, người không có quyền): menu mới, 14 link kể cả link cũ, 6 bước ở đầu màn, nút Quay lại và Tiến, link từ Tổng quan cung ứng, sửa kế hoạch và xuất Excel. Forecast − tồn kho = cần SX ở từng tháng, dòng nhóm và cột Tổng.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U142 | P1 | ĐÃ SỬA (Lần 64) | Cuộn bảng MPS xuống thì dòng tên tháng bị dòng tiêu đề phụ che mất |
| U143 | P2 | ĐÃ SỬA (Lần 64) | Tiêu đề phụ "Forecast" chữ xám trên nền nâu, khó đọc |
| U144 | P2 | ĐÃ SỬA (Lần 64) | Trên điện thoại, 3 cột ghim rộng hơn bảng nên không xem được cột tháng nào (cả bảng Nhu cầu NVL) |

### Lần 64: làm tròn số nguyên và sửa U142-U144 (`294ed39`, engine 0.9.1)

- U142, U143 đạt; U144 đạt ở bảng MPS, bảng Nhu cầu NVL còn U145.
- Làm tròn lên số nguyên: 728/728 ô MPS có Forecast − tồn kho = cần SX, không còn số lẻ, dòng nhóm và cột Tổng cộng đúng (dữ liệu giả lập).
- Engine 0.9.1: 6.000 ô so với số tính riêng theo quy tắc làm tròn mới, không lệch; linh kiện lẻ của bộ Havas không còn bị tính theo tỷ lệ tháng đầu hai lần. Máy chủ đang chạy mrp-run v11; lần này chưa đọc lại mã trên máy chủ.
- Chưa có lần chạy MRP thật nào trên 0.9.x.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U145 | P2 | ĐÃ SỬA (Lần 65) | Trên điện thoại, bảng Nhu cầu NVL ghim cột Nhóm thay vì mã NVL nên không biết số thuộc mã nào |
| U146 | P2 | ĐÃ SỬA (Lần 65) | Từng tháng làm tròn lên riêng nên tổng các tháng nhìn thấy lớn hơn cột Tổng, chưa có ghi chú |

### Lần 65: kiểm tra lại U145, U146 (`57ec829`)

- Cả hai đạt trên dữ liệu giả lập (điện thoại VI và EN, máy tính). Không còn lỗi P1/P2 đang mở.
- Còn chờ: đối chiếu lần chạy MRP thật đầu tiên trên engine 0.9.x.

### Lần 66: gộp Tính toán MRP vào bảng Nhu cầu NVL (`78bf546`)

- Đạt trên dữ liệu giả lập: 13.650 ô và cột Tổng khớp số tính riêng, bật/tắt từng mục, tải thêm, bộ lọc, nút chạy MRP, chặn chạy trùng, người chỉ xem, tiếng Anh, link cũ.
- Dữ liệu thật (chỉ đọc): tồn cuối tháng trước = tồn đầu tháng sau ở cả 16.428 bước.

| Mã | Mức | Trạng thái | Nội dung |
|---|---|---|---|
| U147 | P1 | ĐÃ SỬA (Lần 67) | Từ dòng thứ 2 của mỗi mã, hai tháng đầu bị ghim nhầm: cuộn ngang thì mất tên mục và che các tháng khác, chưa cuộn thì lệch cột |
| U148 | P2 | ĐÃ SỬA (Lần 67) | Khi chưa có lần chạy MRP hoàn tất thì không có nút Chạy MRP |
| U149 | P2 | ĐÃ SỬA (Lần 67) | Mất biểu đồ tồn dự kiến theo mã, đánh dấu tháng PO kỳ này, số kỳ trước, phần cài đặt tồn an toàn |
| U150 | P2 | ĐÃ SỬA (Lần 67) | Tìm mã nệm không còn ra vật tư của nệm đó |
| U151 | P2 | ĐÃ SỬA (Lần 67) | Mỗi dòng làm tròn riêng nên cộng trừ các dòng có thể lệch 1-2 đơn vị, chưa có ghi chú |

### Lần 67: kiểm tra lại U147-U151 (`a1d2901`)

- Cả năm mục đạt trên dữ liệu giả lập: cột tháng thẳng hàng với tiêu đề ở mọi dòng, tên mục luôn hiện khi cuộn (cả điện thoại), 13.650 ô và cột Tổng vẫn khớp. Không còn lỗi P1/P2 đang mở.
- Phần cài đặt tồn an toàn không đưa sang bảng mới vì bản cập nhật cơ sở dữ liệu của phần này chưa áp dụng.
- Còn chờ: đối chiếu lần chạy MRP thật đầu tiên trên engine 0.9.x.

### Lần 68: bản `c3d1702` (2 thẻ MRP riêng, thang cỡ chữ, phần đầu màn hình gọn)

Cách kiểm tra: chạy bản cũ `a1d2901` và bản mới cạnh nhau trên 23 địa chỉ màn hình và 14 trạng thái phụ (cửa sổ chi tiết, thẻ con, mở dòng), ở 1440, 1024 và 390 px, tiếng Việt và tiếng Anh. Dữ liệu là dữ liệu giả lập; phần chia 2 thẻ có đối chiếu thêm trên dữ liệu thật (chỉ đọc).

**Đạt**
- Hai thẻ "Đặt NCC chung" và "Đặt BTP Havas" cộng lại đúng bằng danh sách cũ (dữ liệu thật: 231 + 56 = 287 bản ghi), thẻ BTP không trống. Số chi tiết trong bộ đúng. Tiếng Anh đủ trong thẻ mới.
- Các ô số trên lưới MRP và bảng MPS (728/728 ô) vẫn đúng. Không trang nào bị tràn ngang. Không ô số nào trong bảng bị cắt.
- Phần đầu gọn hơn rõ ở MPS, MRP, Purchase Order, Lead time, Master Data, Cài đặt Forecast.

**Chiều cao từ đầu nội dung đến bảng hoặc biểu đồ đầu tiên (px, cũ → mới)**

| Màn hình | 1440 | 1024 | 390 |
|---|---|---|---|
| 6 màn hình bán hàng | 362 → 370 | 421 → 468 | 643 → 665 |
| Forecast | 355 → 357 | 359 → 361 | 576 → 580 |
| MPS | 521 → 423 | 595 → 448 | 811 → 625 |
| BOM | 472 → 471 | 676 → 669 | 859 → 877 |
| MRP: Đặt NCC chung | 735 → 596 | 877 → 709 | 1222 → 1057 |
| MRP: Lead time | 914 → 834 | 1025 → 982 | 1306 → 1215 |
| Tồn kho | 510 → 545 | 540 → 595 | 945 → 1048 |
| Ongoing | 901 → 899 | 1092 → 1092 | 1592 → 1580 |
| Purchase Order | 810 → 730 | 938 → 856 | 1174 → 1050 |
| Quản lý NCC | 664 → 659 | 765 → 769 | 1258 → 1219 |
| Master Data | 407 → 382 | 441 → 382 | 872 → 807 |
| Cài đặt Forecast | 354 → 300 | 461 → 429 | 475 → 430 |

**Lỗi mới**

| Mã | Mức | Nội dung | Trạng thái |
|---|---|---|---|
| U152 | P1 | Nệm chọn "Đặt BTP Havas" nhưng chưa có BOM BTP vẫn được engine đặt theo bộ, nhưng lại nằm ở thẻ "Đặt NCC chung", vì `isSet` chỉ xét `v_mrp_bundle_components` (nệm không có BOM thì không có dòng ở đó). Dữ liệu thật đã có 1 mã nệm nằm ngoài danh sách bộ; mọi nệm được chuyển sang Havas mà chưa có BOM BTP đều sẽ rơi vào trường hợp này. Cần xét thêm phương thức `havas_btp`, và báo "Chưa có BOM BTP" khi mở dòng | ĐÃ SỬA (Lần 69) |
| U153 | P1 | Còn 49 quy tắc CSS dưới 12 px (8–11 px) trong `app.css`: cỡ chữ viết ở dạng `font:` nhiều dòng nên lần đổi hàng loạt bỏ sót. Thấy rõ ở BOM (thẻ 9, bộ lọc 8, ô chọn BOM 9), ô tìm và ô lọc của MPS, MRP, Tồn kho (9), Master Data (10), Ma trận sản phẩm (8–9), nút EN/VI (10), "Chọn kỳ nhanh" (9), Quản lý NCC (8–11) | ĐÃ SỬA (Lần 70) |
| U154 | P2 | Phần đầu cao hơn trước ở Tồn kho (+35/+55/+103) và 6 màn hình bán hàng (+8/+47/+22). Ongoing và Quản lý NCC gần như không giảm. Purchase Order có 2 nút "Tải lại" và 2 khối tiêu đề | ĐÓNG (Lần 71) |
| U155 | P2 | Chữ bị cắt "…" mà không xem được phần còn lại (không có `title`): mô tả 1 dòng của MRP, MPS, PO, BOM, Master Data, Ma trận, Tổng quan cung ứng; các bước của thanh quy trình ngay ở 1440; ở 1024 và 390, dải cảnh báo mất phần tên mã chưa có BOM | ĐÃ SỬA (Lần 70) |
| U156 | P2 | MPS: dòng tháng nay cao 28 px nhưng dòng tiêu đề con vẫn ghim ở `top: 24px`, đè 4 px khi cuộn | ĐÃ SỬA (Lần 69) |
| U157 | P2 | Thẻ BTP còn chữ của thẻ NVL: "Tìm NVL…", "Chỉ mã cần đặt"; mở một bộ thì ghi "Không có thành phẩm nào trong MPS dùng mã này" dù dòng đó chính là thành phẩm | ĐÃ SỬA (Lần 69) |
| U158 | P2 | Lặt vặt: nhãn "Bao gồm dữ liệu thực tế có ngày tương lai" xuống 3 dòng, tràn 5 px (1440, 1024); nhãn hạn đặt bị vạch đỏ/đen đè ở Tổng quan cung ứng; thanh trên cùng xuống dòng ở 1024 và 390; ô chọn Sales Person ở Quản trị tài khoản thiếu chỗ; ô "Được Forecast" ở Master Data bị che (có từ trước); "rows vật tư" ở Ongoing tiếng Anh; tiêu đề thẻ còn 12/14/15/18 px và khoảng 50 chỗ dùng 13, 15, 17, 18, 19, 21, 23, 25, 27 px ngoài thang trong `typography.md` | ĐÃ SỬA (Lần 70) |

Chưa có lần chạy MRP nào trên engine 0.9.x, nên kế hoạch Havas thật chưa đối chiếu lại được.

### Lần 69: bản `fd4016c` (sửa U152–U158)

Đo lại toàn bộ như Lần 68. Không tràn trang, lưới MRP và 728/728 ô MPS vẫn đúng.

| Mã | Kết quả |
|---|---|
| U152 | ĐÃ SỬA: nệm chọn Havas chưa có BOM BTP nằm ở thẻ "Đặt BTP Havas", mở dòng có cảnh báo và nút Mở BOM (dữ liệu giả lập, 3 bề rộng, tiếng Việt và tiếng Anh) |
| U153 | ĐÃ SỬA gần hết: hết quy tắc 8–11 px. Còn 6 dòng chú thích `<small>` 10 px ở Cài đặt Forecast (thẻ `small` không có cỡ riêng nên trình duyệt tự thu nhỏ) và nhãn trên bản đồ Mỹ ở 1024 px (9–11 px do hình co lại). Hạ xuống P2 |
| U154 | CÒN MỞ (P2): Purchase Order 810 → 625, Lead time 914 → 728 (1440 px), còn một tiêu đề và một nút Tải lại. Tồn kho vẫn +35/+55/+100, 6 màn hình bán hàng +12/+51/+30, Ongoing không giảm (901 → 906). So với bản cũ, BOM tăng ở 1024 (676 → 701) và 390 (859 → 908), Forecast tăng ở 1024 (359 → 391) |
| U155 | CÒN MỞ một phần (P2): các bước và dải cảnh báo đạt. Mô tả bị cắt chỉ mở khi rê chuột: màn hình cảm ứng không xem được, và khi mở thì đẩy cả trang xuống 19–39 px |
| U156, U157 | ĐÃ SỬA |
| U158 | CÒN MỞ một phần (P2): nhãn hạn đặt ở Tổng quan cung ứng, thanh trên cùng ở 1024 và 390, ô chọn ở Quản trị tài khoản, ô "Được Forecast" ở Master Data |

Không còn lỗi P1.

### Lần 70: bản `b7a23dc` (sửa các lỗi nhỏ của Lần 69)

Đo lại toàn bộ. Không tràn trang, MPS vẫn đúng 728/728 ô.

- **ĐÃ SỬA:** U153 (chỉ còn nhãn bản đồ Mỹ ở 1024 px, chấp nhận vì co theo hình); U155 (chữ đầy đủ hiện ở `title`, không đẩy trang nữa; trên màn hình cảm ứng vẫn chưa xem được); U158 (nhãn hạn đặt, thanh trên cùng, ô chọn ở Quản trị tài khoản và Ongoing).
- **U154 CÒN MỘT PHẦN (P2):** ở 1440 px đa số màn hình đã gọn hơn bản cũ (bán hàng 362 → 352, BOM 472 → 450, MPS 521 → 403, MRP 735 → 576, PO 810 → 605, Quản lý NCC 664 → 633). Còn cao hơn bản cũ: Tồn kho (510 → 525; 1024 px: 540 → 575), bán hàng ở 1024 px (421 → 450), Forecast ở 1024 px (359 → 383). Ongoing 901 → 894. Phần giảm chủ yếu nhờ thanh trên cùng thấp đi 20 px.

**Lỗi mới do bản này**

| Mã | Mức | Nội dung | Trạng thái |
|---|---|---|---|
| U159 | P1 | Màn hình Forecast: ô chọn danh mục rộng 180 px trong cột 128 px, tràn 56 px sang cột Collection ở cả 35/35 dòng. Ở 1440 px mất mũi tên chọn, ở 390 px đè lên tên collection. Nguyên nhân: quy tắc `td > select { min-width: 180px }` áp cho mọi bảng | ĐÃ SỬA (Lần 71) |
| U160 | P2 | Master Data: 4 ô số liệu xếp dọc thành 1 cột, phần đầu cao 407 → 543 px (1024 px: 441 → 618). Nguyên nhân: `auto-fit` trong khung co theo nội dung | ĐÃ SỬA ở 1440 px, còn ở 1024 px (Lần 71) |

### Lần 71: bản `267e0a2` (sửa U159, U160, U154)

Đo lại toàn bộ. Không tràn trang, MPS đúng 728/728 ô, không còn lỗi P1.

- **U159 ĐÃ SỬA:** 0/35 ô chọn tràn cột ở 1440 và 390 px; các bảng khác không bị ảnh hưởng.
- **U160 ĐÃ SỬA ở 1440 px** (407 → 378 px, đủ 4 ô). Còn P2 ở 1024 px: khung số liệu chỉ rộng 157 px nên 2 ô "Có lead time" và "Được Forecast" bị che (bản cũ ở bề rộng này cũng bị che).
- **U154 ĐÓNG:** ở 1440 px mọi màn hình đo được đều gọn hơn bản cũ (bán hàng 362 → 346, Forecast 355 → 349, BOM 472 → 442, Tồn kho 510 → 507, Ongoing 901 → 894, MPS 521 → 403, MRP 735 → 576, PO 810 → 605). Ở 1024 px, bán hàng (+23), Forecast (+24) và Tồn kho (+17) cao hơn một ít do chữ lớn hơn phải xuống dòng; chấp nhận.

### Lần 72: bản `5d09907` (giảm cỡ chữ 20%, thanh công cụ gọn cho bảng MRP)

Dữ liệu giả lập được đổi sang tên hàng và tên NCC dài như thật, vì các lần trước dùng tên ngắn nên không thấy lỗi chữ bị che. Kiểm tra mọi bảng ở 1440, 1024 và 390 px, tiếng Việt và tiếng Anh, trước và sau khi cuộn ngang.

- **Đạt:** bảng MRP (cả 2 thẻ): tên hàng xuống dòng, nhãn các mục hiện đủ, cột ghim đúng vị trí khi cuộn; số trong các ô vẫn khớp. Bảng MRP bắt đầu cao hơn hẳn: 735 → 367 px ở 1440, 877 → 434 ở 1024. Mọi màn hình đo được đều gọn hơn bản cũ. Menu "Hiện mục" mở và chọn được bằng bàn phím.
- Cỡ chữ nhỏ nhất nay là 10 px, theo yêu cầu giảm 20%.

| Mã | Mức | Nội dung | Trạng thái |
|---|---|---|---|
| U161 | P1 | Bảng MPS: tên hàng dài làm cột đầu rộng khoảng 349 px, nhưng các cột ghim sau vẫn ở vị trí cũ (khoảng 130 px), nên khi cuộn ngang thì "Phương thức" và "Tồn TP" che tên hàng | ĐÃ SỬA (89b8b9f) |
| U162 | P2 | Bảng MRP: khi cuộn ngang, tên NCC ở dòng nhóm trôi mất | ĐÃ SỬA (89b8b9f) |
| U163 | P2 | Menu "Hiện mục": ở 1024 và 390 px bị mép phải của khung cắt; phím Esc và bấm ra ngoài không đóng menu | MỞ một phần: 1024, 390 và Esc đã sửa; từ khoảng 1280 đến 1366 px menu bị cắt mép trái, xem lần 73 |
| U164 | P2 | Thanh công cụ MRP vẫn chiếm 2 dòng (87 px) ở 1440 px: ô chọn NCC nở theo tên dài nhất (328 px), nút Chạy MRP vẫn cao 40 px | ĐÃ SỬA (89b8b9f) |
| U165 | P1 | Master Data ở 390 px: cả trang bị tràn ngang 103 px (69 px tiếng Anh), do `min-width: max-content` của khung số liệu | ĐÃ SỬA (89b8b9f) |
| U166 | P2 | Lead time & chính sách: tên NCC dài lấn 24–28 px sang cột bên ở 1024 và 390 px; MPS cắt tên dài mà không có `title` | MỞ một phần: tên MPS đã có `title`; ô NCC ở Lead time vẫn lấn 24–28 px (`white-space: nowrap`) |

### Lần 73: bản `89b8b9f` (sắp xếp theo kích thước, màn Purchase Order mới) và lần chạy MRP thật đầu tiên trên engine 0.9.1

- **Lần chạy MRP thật ngày 2026-12-28 10:40 UTC (chỉ đọc):** 17.810 dòng tồn theo tháng, 0 dòng sai phép tính, 0 dòng trùng. Nhu cầu vật tư tính lại độc lập từ MPS × BOM: 331 vật tư, 267 vật tư khớp từng tháng, 64 vật tư còn lại chưa có NCC nên engine chỉ báo cảnh báo (đúng thiết kế). 12.890 dòng kế hoạch khớp kết quả MRP; đơn giá × số lượng khớp; MOQ theo bảng hoặc 50 tạm. Dữ liệu còn thiếu: phương thức của một collection, 14 BOM BTP, 64 NCC, số bộ mỗi kiện.
- **Purchase Order đạt:** ô chọn NCC, NCC mặc định, 6 chỉ số, tổng theo tháng, file Excel = màn hình = kế hoạch; tài khoản chỉ xem, kế hoạch đã chốt, tiếng Anh; 1440, 1024, 390 px không tràn trang.

| Mã | Mức | Nội dung | Trạng thái |
|---|---|---|---|
| U163 (mở lại) | P1 | Menu "Hiện mục" ở 1280–1366 px: nút nằm bên trái dòng 2 nên menu canh phải bị cắt mép trái, không thấy ô chọn | ĐÃ SỬA (cdedbab) |
| U167 | P1 | Sắp xếp theo kích thước: 10 trên 142 model có thứ tự sai (Full trước Twin, Twin XL xuống cuối), vì phần model lấy từ mô tả và mô tả khác nhau giữa các size. Lấy từ mã hàng khi mã đã có size thì còn 0 sai. Nên lưu sẵn khóa sắp xếp: 3.168 mã đang mất 337 ms | ĐÃ SỬA (cdedbab) |
| U168 | P1 | Purchase Order: sửa số PO về 0 khi mã không còn tháng nào khác thì dòng biến mất ngay, không sửa lại được trên màn hình | ĐÃ SỬA (cdedbab) |
| U169 | P2 | Mã kỳ trước có đặt, kỳ này bằng 0 bị ẩn trên màn hình và trong Excel, nên NCC không biết là đã giảm | ĐÃ SỬA (cdedbab) |

### Lần 74: bản `373e87e` (tải một lần, chỉ tải lại khi có thay đổi)

- **Đạt:** quay lại màn đã mở chỉ gọi 1 lệnh kiểm tra; tải lại trang thì dữ liệu hiện ngay; chạy MRP xong tự cập nhật; sửa số PO rồi chuyển màn vẫn giữ số mới; dữ liệu lưu theo từng tài khoản.
- Script: `cache.js`, `cache2.js`, `cache3.js`, `po.js`, `menu.js`.

| Mã | Mức | Nội dung | Trạng thái |
|---|---|---|---|
| U170 | P1 | Một lần đọc lỗi (ví dụ bảng NCC trả lỗi 500) được thay bằng danh sách rỗng rồi lưu lại, nên tên NCC trống cả sau khi mạng tốt và tải lại trang, tới khi có thay đổi dữ liệu | ĐÃ SỬA phần lưu trữ (cdedbab); phần còn lại ở U177 |
| U171 | P1 | Sửa số PO rồi tải lại trang: màn hình hiện số cũ và cho sửa, xuất Excel trong lúc đang kiểm tra (mạng chậm: hơn 7 giây) | ĐÃ SỬA (cdedbab) |
| U172 | P1 | Đổi phương thức làm đổi BOM nhưng "Theo nệm" ở Ongoing vẫn giữ số cũ: thiếu `production_route`, `production_route_item` trong danh sách theo dõi; `bom_header` cũng không có trong `planning_data_stamp` | ĐÃ SỬA (cdedbab) |
| U173 | P1 | Khóa lưu không có phiên bản app: sau khi sửa công thức hoặc đổi cấu trúc dữ liệu, người dùng vẫn thấy kết quả tính theo bản cũ tới khi dữ liệu thay đổi | ĐÃ SỬA (cdedbab) |
| U174 | P2 | Đăng xuất không xóa dữ liệu đã lưu trong trình duyệt (giá, NCC, tồn kho) | ĐÃ SỬA (cdedbab) |
| U175 | P2 | Bấm "Tải lại" khi mất mạng: không báo lỗi, người dùng tưởng đã tải xong | ĐÃ SỬA (cdedbab) |

### Lần 75: bản `cdedbab` (sửa U163, U166–U175)

- **Đạt:** menu "Hiện mục" đủ ở 1200–1440 px; 142 model đều đúng thứ tự size (sắp xếp 3.168 mã: 337 → 143 ms); dòng sửa về 0 và mã bị giảm so với kỳ trước vẫn hiện trên màn hình và trong Excel; tải lại trang hiện đúng số vừa lưu, khóa sửa và xuất Excel tới khi kiểm tra xong; một lần đọc lỗi không còn bị lưu lại; đổi BOM hoặc phương thức thì "Theo nệm" cập nhật; đăng xuất xóa hết dữ liệu trong trình duyệt; mất mạng thì có thông báo. Hàm `planning_data_stamp` trên production đã có `bom_header`.
- Script mới: `cache4.js`.

| Mã | Mức | Nội dung | Trạng thái |
|---|---|---|---|
| U166 (phần còn lại) | P2 | Bảng chính sách theo mã ở Lead time: cột NCC (không phải cột đầu) vẫn lấn 24 px khi tên dài, ở 1024 px | ĐÃ SỬA (4d852d1) |
| U176 | P2 | Tải lại trang rồi đang đứng ở ô chọn NCC khi kiểm tra xong: màn hình không vẽ lại, ô PO, Xuất Excel và Chốt vẫn bị khóa tới khi đổi màn hoặc bấm Tải lại | ĐÃ SỬA (4d852d1) |
| U177 | P2 | Kế hoạch đọc thiếu một phần vẫn giữ dấu "đã mới nhất" trong bộ nhớ, nên quay lại màn không đọc lại; chỉ tải lại trang mới hết | ĐÃ SỬA (4d852d1) |

### Lần 76: bản `4d852d1`

U166 (phần còn lại), U176, U177 đã sửa (`cache4.js`, `u16.js`). Không còn lỗi P1/P2 đang mở. Việc tiếp theo: khi có lần chạy MRP mới thì kiểm tra lại kế hoạch Havas (chỉ đọc).

### Lần 77: bản `d51e70f` (Purchase Order theo nhóm hàng, giao diện như bảng MRP)

- **Đạt:** tổng từng nhóm = cộng các dòng; xem theo nhóm = kế hoạch gốc ở cả 4 nhóm thử; Excel nhóm = màn hình, đúng thứ tự; sửa số ở chế độ nhóm lưu đúng dòng của đúng NCC và hiện đúng ở chế độ NCC; kế hoạch đã chốt không sửa được; dòng tiêu đề và cột mã hàng đứng yên khi cuộn; tiếng Anh đủ; trang không tràn ngang ở 1440, 1024, 390 px.
- Script: `po2.js` (48 mã, 4 nhóm, 2 NCC lead time khác nhau, tên dài).

| Mã | Mức | Nội dung | Trạng thái |
|---|---|---|---|
| U178 | P1 | Sửa một ô PO xong thì bảng nhảy về đầu (khung cuộn được vẽ lại), phải cuộn lại để sửa dòng tiếp theo | ĐÃ SỬA (a9256ea) |
| U179 | P1 | Dòng nhóm và dòng tổng: ô ghim gộp 3 cột rộng 360–420 px trong khi cột ghim chỉ 200–260 px, nên khi cuộn ngang che mất tổng của khoảng 2 tháng; ở 390 px không xem được tổng tháng nào | ĐÃ SỬA (a9256ea) |
| U180 | P2 | Lọc nhóm hàng ở chế độ NCC: "Mã cần đặt" theo nhóm nhưng giá trị, thể tích, tổng và Excel vẫn là cả NCC, còn ghi chú nói Excel lấy đúng số đang hiển thị | ĐÃ SỬA (a9256ea) |
| U181 | P2 | 390 px: cột ghim chiếm 200/337 px (bảng MRP dùng 110), phần đầu cao 408 px, ô "Tháng" bị cắt | ĐÃ SỬA (a9256ea), nhãn NCC xem U185 |
| U182 | P2 | Excel nhóm không phân biệt tháng nào là PO cam kết, tháng nào là forecast; tên file mất dấu thành `PO-nhom-Ch_a_c_nh_m` | ĐÃ SỬA (a9256ea), nhưng gây ra U183 |

### Lần 78: bản `a9256ea` (sửa U178–U182)

Số trên màn hình vẫn đúng ở mọi nhóm và mọi bề rộng; tên file giữ dấu tiếng Việt.

| Mã | Mức | Nội dung | Trạng thái |
|---|---|---|---|
| U183 | P1 | Excel nhóm: ô PO được ghi thành chữ (`162 *`), nên hàm SUM và PivotTable bỏ qua toàn bộ số PO, tổng bị thiếu | ĐÃ SỬA (5332b2d) |
| U184 | P2 | Đổi nhóm hàng hoặc NCC vẫn giữ vị trí cuộn cũ, nên mở nhóm mới ở giữa bảng: khóa so sánh được tính sau khi lựa chọn đã đổi | ĐÃ SỬA (5332b2d) |
| U185 | P2 | 390 px: ở dòng NCC, tên bị ép thành từng mẩu chữ và nhãn hạn đặt lấn 11–36 px ra ngoài cột ghim | ĐÃ SỬA (5332b2d) |

### Lần 79: bản `5332b2d` (sửa U183–U185)

- Excel nhóm: ô PO là số thật, dấu `*` chỉ là định dạng số; tổng từng tháng của cả 4 nhóm thử khớp kế hoạch, thứ tự dòng giống màn hình (VI và EN). Đọc lại bằng thư viện, chưa mở bằng Excel thật.
- Đổi nhóm hàng thì bảng về đầu (300 → 0); sửa số PO vẫn giữ vị trí (400 → 400).
- 390 px: tên NCC và nhãn hạn đặt nằm gọn trong cột ghim.

Không còn lỗi P1/P2 nào mở (U49 là giới hạn đã biết).

### Lần 80: bản `1d1769b` (màn Purchase Order dùng chung kiểu bảng với MRP)

Đạt: số đặt, kỳ trước, tổng dòng và tổng tháng khớp kế hoạch ở cả hai cách xem, 3 bề rộng, VI và EN; Excel NCC và Excel nhóm khớp; ô PO lưu đúng dòng kèm `updated_at`; vị trí cuộn giữ sau khi sửa; số linh kiện của bộ đúng; nút Chốt / Mở lại / Đã gửi gọi đúng hàm (dữ liệu giả lập); con trỏ ô tìm kiếm giữ đúng chỗ.

| Mã | Mức | Nội dung | Trạng thái |
|---|---|---|---|
| U186 | P1 | Mở linh kiện của bộ rồi cuộn: hàng tháng của bảng con dính lên đầu và che hàng tháng chính. Hai hàng lệch nhau 139 px (hơn 1 cột), nên số đặt bị đọc nhầm sang tháng khác | ĐÃ SỬA (31e6ff1) |
| U187 | P1 | Gõ tìm kiếm rồi bấm vào ô PO trong vòng 250 ms: bảng vẽ lại giữa lúc đang gõ, gõ 1250 nhưng lưu 1 và vẫn báo đã lưu. Hiếm gặp nhưng làm sai số PO | ĐÃ SỬA (31e6ff1) |
| U188 | P1 | Nút "Đánh dấu đã gửi NCC" nay ghi "Đã gửi NCC", đọc như nhãn trạng thái; bấm một lần là khóa kế hoạch, không hỏi lại và không mở lại được | ĐÃ SỬA (31e6ff1) |
| U189 | P2 | Ô tìm kiếm bị thay mới khi đang gõ dấu tiếng Việt (IME composition), có thể mất dấu | ĐÃ SỬA (31e6ff1) |
| U190 | P2 | Đang tìm kiếm thì dòng "Tổng" vẫn là cả NCC mà không ghi chú (lọc nhóm thì có) | ĐÃ SỬA (31e6ff1) |
| U191 | P2 | Sửa ô PO rồi nhấn Tab: mất con trỏ, không sang được ô PO kế tiếp | ĐÃ SỬA (31e6ff1) |
| U192 | P2 | 390 px: hai cột ghim chiếm 202/364 px, chỉ thấy chưa đến 2 tháng, và hở khe giữa hai cột; 1440 px VI: thanh công cụ vẫn 2 dòng | ĐÃ SỬA PHẦN LỚN (31e6ff1), còn lại xem U195 |

### Lần 81: bản `31e6ff1` (sửa U186–U192)

Số liệu, Excel, bộ linh kiện (nay thẳng cột tháng), tìm kiếm, hộp xác nhận "Đánh dấu đã gửi" đều đạt ở 3 bề rộng, VI và EN (dữ liệu giả lập).

| Mã | Mức | Nội dung | Trạng thái |
|---|---|---|---|
| U193 | P1 | Sửa liên tiếp nhiều ô PO: khi ô trước lưu xong, bảng vẽ lại giữa lúc đang gõ ô sau. Số gõ dở bị lưu, các chữ số còn lại ghi đè lên. Thử với thời gian lưu 100–450 ms: gõ 320 và 330 nhưng lưu 0 hoặc 30, app vẫn báo đã lưu. Bản trước cũng vẽ lại sau khi lưu; các lần kiểm tra trước chỉ sửa từng ô nên chưa phát hiện | ĐÃ SỬA (73ed3dd) |
| U194 | P2 | Cuộn bảng: dòng tên nhóm đè lên hàng tháng (ô tháng z-index 1, dòng nhóm 4; bên MRP ô tháng là 5) | ĐÃ SỬA (73ed3dd) |
| U195 | P2 | 390 px: tên mã bị cắt 2–4 px ở mép cột; 1440 px VI, xem theo NCC: thanh công cụ vẫn 2 dòng | 390 px ĐÃ SỬA (a440040); 1440 px VI ĐÃ SỬA (ad5707a), EN xem U203 |

### Lần 82: bản `73ed3dd` (sửa U193–U195)

- Gõ liền 3 ô PO với thời gian lưu 200, 450 và 600 ms: lưu đúng cả 3 số, mỗi ô đúng một lần ghi; tổng cập nhật khi rời ô. Đổi màn hình lúc con trỏ còn trong ô vẫn bình thường.
- Hàng tháng không còn bị dòng nhóm đè. Số liệu, Excel, chốt và gửi vẫn đạt ở 3 bề rộng, VI và EN (dữ liệu giả lập).
- U195 chưa hết: 390 px vẫn cắt 2–4 px (`.mg-itembox` rộng 98 px trong ô chỉ còn 88 px); 1440 px VI thanh công cụ vẫn 2 dòng (thừa khoảng 100 px).

| Mã | Mức | Nội dung | Trạng thái |
|---|---|---|---|
| U196 | P1 | Sửa ô PO rồi bấm Excel ngay khi chưa lưu xong: file xuất ra vẫn là số cũ | ĐÃ SỬA (a440040) |
| U197 | P1 | Lưu lỗi (máy chủ từ chối): ô vẫn hiện số mới dù chưa lưu, chỉ có thông báo ngắn rồi mất | ĐÃ SỬA (a440040) |
| U198 | P2 | Sửa ô PO rồi bấm Chốt ngay: lệnh chốt gửi đi khi số chưa lưu xong | ĐÃ SỬA (a440040) |
| U199 | P2 | Sửa ô PO rồi nhấn Enter: đã lưu nhưng các tổng vẫn là số cũ cho đến khi rời ô | ĐÃ SỬA (a440040) |

### Lần 83: bản `a440040` (sửa U195–U199)

- Sửa rồi bấm Excel, Excel nhóm hoặc Chốt ngay: app chờ lưu xong rồi mới làm, file có số mới. Khi lưu lỗi: dừng lại và báo, không xuất file, không chốt. ("Đánh dấu đã gửi" dùng cùng đoạn mã, chỉ đọc mã.)
- Lưu lỗi: ô trở về số đã lưu, viền đỏ kèm lý do; nhập lại thì lưu được và hết đỏ.
- Enter lưu và sang ô PO kế tiếp; sửa liền nhiều ô bằng Enter hoặc Tab đều đúng, tổng khớp.
- 390 px: tên mã không còn bị cắt.

Không còn lỗi P1. Còn mở P2: U195, 1440 px xem theo NCC, nút Chốt vẫn xuống dòng 2 (thiếu khoảng 7 px). U49 là giới hạn đã biết.

### Lần 84: bản `ad5707a`, engine 0.10.0 (tồn chỉ tính 4 kho, Cover/QPAD đại diện bộ Havas)

- Engine: tính độc lập 600 tình huống ngẫu nhiên. 887 nệm có phần đại diện riêng: lượng đặt từng tháng khớp hết. 129 tình huống dùng chung Cover: không cấp quá số có. 38 test của engine đạt. Chưa có lần chạy MRP thật nào trên 0.10.0.
- Nhập file tồn: số dòng tính, tổng số lượng và giá trị khớp với tính độc lập từ file; payload giữ mọi kho.
- Màn Tồn kho: chỉ cộng các kho trong danh sách cài đặt; đổi danh sách thì tổng, chip và bộ lọc đổi theo.
- Theo nệm: trạng thái theo QPAD, không có thì theo Cover; phần khác trong bộ ghi "không tính"; bộ không có Cover tính theo Foam Box. VI, EN, 390 px đạt.
- Purchase Order: thanh công cụ 1440 px tiếng Việt còn 1 dòng; số và Excel vẫn đúng (`po3.js`).

| Mã | Mức | Lỗi | Trạng thái |
|---|---|---|---|
| U200 | P2 | Tồn kho: "dòng được tính" và "DÒNG BỊ LOẠI" lấy số lưu lúc nhập file, không theo danh sách kho hiện tại (bản nhập cũ vẫn đếm theo 6 kho) | ĐÃ SỬA (c7c9b6d) |
| U201 | P2 | Nhập tồn kho: thông báo vẫn ghi "6 location", và số mã gồm cả mã chỉ có ở kho không tính; EN còn 3 câu tiếng Việt (mô tả đầu màn Tồn kho, "Qty × Cost trong N kho", mô tả thẻ Tồn kho) | ĐÃ SỬA (c7c9b6d) |
| U202 | P2 | Đổi danh sách kho (`planning_settings`) không làm mới dữ liệu MPS/MRP đã lưu (`FLOW_DEPS` thiếu bảng này) và không có nhắc chạy lại MRP; lần chạy bằng engine cũ cũng không được nhắc | ĐÃ SỬA (2460f55), phần chú thích xem U207; đổi phiên bản engine vẫn không được nhắc |
| U203 | P2 | Purchase Order 1440 px tiếng Anh, xem theo NCC: nút cuối vẫn xuống dòng 2 | ĐÃ SỬA (c7c9b6d) |

Không còn lỗi P1. U49 là giới hạn đã biết.

### Lần 85: bản `c7c9b6d` và engine 0.11.0 (`3368c18`, cách B cho bộ Havas)

- U200–U203: thử lại VI, EN, 390 px đạt. Banner "cần chạy lại MRP" hiện khi cài đặt đổi sau lần chạy.
- Engine 0.11.0, tính độc lập 3.000 tình huống: bội số MOQ, tháng về kho (ETA + 5 ngày, từ ngày 20 sang tháng sau), quy tắc 3,5 tháng và tồn tối đa đúng như mô tả. Tồn an toàn đúng khi sai lệch trung bình (bias) bằng 0. 39 test của engine đạt.
- Chưa có lần chạy MRP thật trên 0.11.0.

| Mã | Mức | Lỗi | Trạng thái |
|---|---|---|---|
| U204 | P1 | Tồn an toàn của bộ cộng bias hai lần: `error_std_dev` đã là RMSE (`forecast.ts`, `backtestForecast`), `mrp.ts` lại tính √(error_std_dev² + bias²). Dữ liệu thật: 2 trên 59 bộ có số quá cao | ĐÃ SỬA, đang chạy (`mrp-run` v15, engine 0.11.3) |
| U205 | P1 | PO Cover vượt nhu cầu không vào tồn của bộ: `applyBundles` chỉ đưa hàng về đúng bằng nhu cầu từng tháng. Tồn cuối kỳ và tháng về bị sai, bộ đang dư bị báo "Dưới tồn an toàn" (ví dụ tự tạo: có 150 bộ, bán 10 bộ/tháng, không báo Dư) | ĐÃ SỬA, đang chạy (`mrp-run` v15, engine 0.11.3) |
| U206 | P1 | Tồn an toàn không bao giờ kích hoạt đơn: lead time 90 ngày thì tháng đặt đến tháng về là 4 tháng, nên hễ tồn dự kiến ≥ 0 là "đủ hơn 3,5 tháng" và bị chặn. 10.971 tháng dưới tồn an toàn, 0 tháng có đơn. Tồn an toàn chỉ làm tăng số lượng khi đã thiếu. Hai quy tắc trái nhau, cần người dùng chọn | ĐÃ SỬA, đang chạy (`mrp-run` v15, engine 0.11.3) |
| U207 | P2 | Nhãn "Cần chạy lại" trên bảng MRP thiếu tên "cài đặt MRP" trong chú thích (`MrpGrid.tsx`) | ĐÃ SỬA (dfe4940) |
| U208 | P2 | EN: các câu cảnh báo mới của bộ Havas chưa có trong `ALERT_EN` | ĐÃ SỬA (dfe4940), trừ một câu, xem U211 |

### Lần 86: bản `5d76383` (màn Đặt BTP Havas theo cách B) và engine 0.11.1 (`5e98303`)

Thử bằng `packing.plan` tự tạo, đủ 6 mức cảnh báo; VI, EN, 1280 px, 390 px. Chưa có lần chạy MRP thật.

- 10 dòng của mỗi bộ, tên đầy đủ, đúng với dữ liệu; "Số cần đặt" nằm đúng tháng phải đặt, viền cam đúng ô PO kỳ này; ô chọn dòng lưu riêng. Khung bên trái đủ mức cảnh báo, số tháng bán hết, MOQ, số cần đặt, tháng hàng về. Không tràn trang, chữ nhỏ nhất 10 px.
- Engine 0.11.1: chạy lại 3.000 tình huống của lần 85, kết quả không đổi (U204–U206 vẫn mở).

| Mã | Mức | Lỗi | Trạng thái |
|---|---|---|---|
| U209 | P1 | QPAD và Cover được gộp chỉ khi cả hai nằm trong cùng BOM. Dữ liệu thật: 0 bộ có cả hai, nên quy tắc không có tác dụng. ARIA PLUSH 12" KING chỉ có QPAD trong BOM, tồn và PO của Cover cùng tên vẫn không được tính | ĐÃ SỬA, đang chạy (`mrp-run` v15, engine 0.11.3) |
| U210 | P1 | "Bán thực tế" tháng đang chạy luôn là 0 và "Chênh lệch" luôn bằng âm forecast: `v_mrp_sales_monthly` chỉ có các tháng đã trọn. Forecast tháng đó lại chỉ là phần còn lại của tháng, nên hai số không so được | ĐÃ SỬA (dfe4940): tháng đang chạy để trống; phần còn lại xem U215 |
| U211 | P2 | EN: câu cảnh báo của bộ vẫn là tiếng Việt (cùng nguồn với U208) | ĐÃ SỬA (691248b, ec11f07) |
| U212 | P2 | 1440 px VI: thanh công cụ của tab Đặt BTP Havas xuống 2 dòng khi có nhãn "Cần chạy lại"; 390 px: nhãn "Đặt hàng - cần duyệt" 2 dòng bị tràn khỏi khung | ĐÃ SỬA (5725c38) |

### Lần 87: bản `dfe4940` và engine 0.11.2 (`43629f4`)

- Engine 0.11.2, tính độc lập 2 × 3.000 tình huống (có và không có bias, một nửa có QPAD trong BOM nhưng tồn và PO nằm ở Cover cùng tên): số đặt, tồn an toàn và tồn cuối kỳ khớp hết. 40 test của engine đạt.
- Khi kiểm tra, `mrp-run` đang chạy vẫn là v14, cập nhật trước commit 0.11.2.

| Mã | Mức | Lỗi | Trạng thái |
|---|---|---|---|
| U213 | P1 | Vỏ hoặc Foam Box dùng chung cho nhiều bộ: PO về chỉ được chia theo nhu cầu bán từng tháng, phần dư không nằm trong tồn nên tồn dự kiến về 0, dưới tồn an toàn, và app đặt sớm. Ví dụ tự tạo: cùng số tồn, PO và nhu cầu, bộ riêng đặt lần đầu cho tháng 08/2027, bộ dùng chung đặt ngay cho 04/2027. Dữ liệu thật: ARIA MEDIUM 12" QUEEN (chung Cover với TWIN XL) và các bộ PRESIDENTIAL 2.0 chung Foam Box | ĐÃ SỬA (c86b015), đang chạy (v15) |
| U214 | P2 | Mức "Dưới tồn an toàn nhưng còn đủ bán" vẫn hiện "chưa đặt" với lý do 3,5 tháng khi tháng về đầu tiên chưa tới kỳ đặt, dù quy tắc đó không còn chặn đơn | ĐÃ SỬA (c86b015, ec11f07) |
| U215 | P2 | Khi tháng chạy MRP đã kết thúc: "Chênh lệch" lấy bán cả tháng trừ forecast chỉ của những ngày còn lại sau ngày chạy | ĐÃ SỬA trong mã (691248b): tháng chạy để trống; xem U219 |

### Lần 88: bản `ec11f07` và engine 0.11.3 (`c86b015`)

- `mrp-run` v15 đang chạy trùng hoàn toàn với mã nguồn 0.11.3 (so nội dung sau khi bỏ chú thích và khoảng trắng).
- Bộ có vỏ riêng, tính độc lập 2 × 3.000 tình huống ngẫu nhiên: số đặt, tồn an toàn, tồn cuối kỳ, tồn tối đa khớp hết. 41 test của engine đạt.
- Bộ dùng chung vỏ hoặc Foam Box, 3.000 tình huống: không lần nào chia quá số hàng có, không có số lẻ. 9 tình huống có bộ bán rất ít vẫn đặt ở cuối kỳ dù cả nhóm còn hàng; đó là hệ quả của cách chia cố định theo forecast, không tính là lỗi.
- Tab Đặt BTP Havas (dữ liệu tự tạo, VI, EN, 1440, 1280, 390 px): thứ tự khẩn cấp, 6 nút lọc và số đếm, màu tồn cuối kỳ, bản EN đều đúng; chữ nhỏ nhất 10 px, không tràn trang.
- Theo nệm: đọc mã phần gộp QPAD/Cover cùng tên (`ec11f07`). Chưa có tình huống thử riêng cho trường hợp BOM chỉ có một trong hai mã.
- Chưa có lần chạy MRP thật nào hoàn tất trên engine 0.10 trở lên.

| Mã | Mức | Lỗi | Trạng thái |
|---|---|---|---|
| U216 | P1 | Tab Đặt BTP Havas: tên nệm chỉ còn nằm trên thanh tiêu đề, mà thanh này không ghim khi cuộn ngang. Cuộn 400 px là mất tên (390 px mất cả mức cảnh báo và câu cần làm), không biết số liệu của nệm nào. `position: sticky; left` của `.mg-stick` chỉ áp dụng cho `tr.demand-group-row` | ĐÃ SỬA (5725c38) |
| U217 | P2 | Phần dùng chung còn dư không được chia khi mọi bộ trong nhóm đã đủ tồn thành phẩm cho cả kỳ: `splitShared` lấy trọng số là nhu cầu sau khi trừ tồn riêng, bằng 0 thì bỏ qua. Không ảnh hưởng số đặt, nhưng tồn của bộ và mức "Dư" bị thấp | ĐÃ SỬA (c657901), đang chạy (`mrp-run` v16) |
| U218 | P1 | Chạy MRP bị lỗi trên hệ thống thật: lần chạy 2026-12-29 15:14 UTC dừng với "v_mrp_sales_monthly: canceling statement due to statement timeout" (giới hạn 8 giây của người dùng đăng nhập). View đọc lại toàn bộ dòng bán hàng dạng JSON ở mỗi trang và chạy cùng lúc với 11 truy vấn khác; chạy riêng bằng quyền quản trị mất khoảng 1,5 giây. v15 vẫn dùng cách đọc này | ĐÃ SỬA (d73578d, c657901), đang chạy; chờ lần chạy MRP thật đầu tiên để xác nhận |
| U219 | P2 | "Bán thực tế" và "Chênh lệch" luôn trống ngay sau khi chạy MRP, vì bảng bắt đầu từ tháng chạy và tháng đó để trống. Hai dòng chỉ có số khi sang tháng mà chưa chạy lại | ĐÃ SỬA (5725c38): khung của bộ có số bán bình quân 4 tháng gần nhất |

### Lần 89: bản `97e56dd` và engine 0.11.4 (`c657901`)

- `mrp-run` v16 đang chạy trùng hoàn toàn với mã nguồn 0.11.4. 42 test của engine đạt; 2 × 3.000 tình huống bộ có vỏ riêng và 3.000 tình huống dùng chung: không sai lệch, không còn phần dùng chung bị bỏ sót.
- `v_mrp_sales_monthly` trên hệ thống thật: 9 ms (quyền quản trị), trước đây khoảng 1.500 ms. Trước khi đổi, cách tính mới cho đúng 1.630 dòng, 0 sai lệch so với view cũ. Quyền đọc theo nhân viên bán hàng giữ như bảng gốc. Chưa đo bằng tài khoản đăng nhập thật và chưa có lần chạy MRP thật nào sau khi sửa.
- Tab Đặt BTP Havas: tên nệm luôn thấy khi cuộn ngang ở 1440, 1280 và 390 px; thanh công cụ một dòng ở 1440 và 1280 px.

| Mã | Mức | Lỗi | Trạng thái |
|---|---|---|---|
| U220 | P2 | Bảng `mrp_sales_monthly` chỉ khớp mã hàng lúc nạp file bán hàng. Mã được thêm vào danh mục sau đó sẽ không có số bán (tồn tối đa, bán thực tế) cho tới lần nạp bán hàng kế tiếp; view cũ khớp lại mỗi lần đọc | Đã sửa, đã áp dụng (lần 103) |
| U221 | P2 | Bước tổng hợp chạy ngay trong lệnh hoàn tất nạp bán hàng, cùng giới hạn 8 giây với bước gộp lịch sử. Riêng phép tính tổng hợp mất khoảng 2,2 giây (đo bằng lệnh đọc). Nếu quá giờ thì cả lần nạp bị lỗi. Chưa thấy xảy ra | Đã sửa, đã áp dụng (lần 103) |
| U222 | P2 | Khi không đọc được số bán, MRP vẫn chạy tiếp không có tồn tối đa, nhưng màn hình không báo (`salesHistoryError` không được dùng ở web), nên người dùng không biết thiếu cảnh báo vượt tồn tối đa | ĐÃ SỬA (6c65d37) |
| U223 | P2 | "Forecast TB/tháng (4 tháng tới)" bỏ các tháng bằng 0 khỏi bình quân, còn "Bán thực tế TB/tháng" thì tính cả tháng 0, nên chênh lệch bị lệch với mã bán không đều | ĐÃ SỬA trong mã (6c65d37) |

### Lần 90: bản `6c65d37` và migration `20261229173000` (`096336a`)

- U222: giả lập lần chạy MRP không đọc được số bán, màn hình hiện cảnh báo đỏ đủ câu ở VI, EN, 1440, 1280 và 390 px; lần chạy bình thường vẫn báo như cũ.
- U223: đọc mã, bình quân forecast chia đủ 4 tháng. Dữ liệu thử có forecast đều nên không thử riêng tháng 0.
- U220, U221: đọc mã, cách sửa hợp lý (lỗi tổng hợp không làm hỏng lần nạp; mỗi lần chạy MRP làm mới bảng nếu danh mục có mã mới hơn). Khi kiểm tra, migration chưa có trên hệ thống thật.
- Không có lỗi mới.

### Lần 91: bản `a777a41`, engine 0.12.0, và lần chạy MRP ngày 31/12/2026

Quy tắc mới: hệ số mùa vụ áp đúng số đã cài, nhân nối tiếp từ tháng nền, không chia phần lệch của năm.

- Engine: tự tính độc lập 9 tình huống x 4.160 ô và 49.920 ô có mượn lịch sử, 0 sai lệch. 43 bài test của engine đạt. Bản đang chạy thật (forecast-run v10) có mã mới.
- Màn Forecast: các tình huống đã thử (quyền admin, planner, sản phẩm thay thế, hệ số 0, tháng đang chạy, sang năm sau) có số lưu bằng số tự tính, 0 sai lệch; tổng trên bảng đúng. Khung chi tiết mã đúng số.
- Excel: 7 file, tính lại bằng LibreOffice, 0 sai lệch số lượng giữa file và màn hình; đổi hệ số ngay trong file thì chỉ còn khác app do mức nền không tính lại (U49, giới hạn đã biết). Chưa mở bằng Excel thật.
- Lần chạy MRP thật 14:36 UTC (engine 0.11.4), chỉ đọc: 60 bộ x 13 tháng, 0 sai lệch về tồn, nhu cầu, tồn an toàn, số đặt. Lần chạy này dùng forecast cách cũ nên phải chạy lại.

| Mã | Mức | Lỗi | Trạng thái |
| --- | --- | --- | --- |
| U224 | P2 | Cài đặt Forecast: ô màu cam vẫn so với chỉ số cũ (đã chia phần lệch), chỉ số này không còn trên màn hình, trong khi chú thích ghi "so với chỉ số đang dùng" | Đóng (Lần 92) |
| U225 | P2 | Chữ còn mô tả cách cũ: chú thích (i) ở màn Forecast và dòng phụ mục 02 của khung chi tiết ghi "chỉ số mùa vụ"; cột Excel ghi "đã bỏ mùa vụ" (VI, EN) | Đóng (Lần 92) |
| U226 | P2 | Bộ có phương thức Havas nhưng chưa có BOM đặt BTP: vỏ áo cùng tên đang trên đơn mua không được trừ, chỉ được trừ khi bổ sung BOM | Đóng (Lần 93) |

### Lần 92: bản `26089bf`, engine 0.12.1 trong mã

- U224: ô màu cam nay so với chỉ số tự tính từ số bán, đúng các ô lệch từ 0,2; chú thích khớp (VI, EN). U225: chữ mới đúng ở chú thích (i), khung chi tiết, cột Excel và ví dụ.
- U226: đọc mã và test (44 bài đạt). Quy tắc tìm vỏ áo theo tên khớp đủ 15/15 nệm MIDNIGHT 2.0 trên dữ liệu thật. Khi kiểm tra, mrp-run đang chạy vẫn là v16 (0.11.4).
- Đề nghị thêm: BOM đặt BTP có Foam Box nhưng thiếu vỏ áo (3 nệm PRESIDENTIAL 2.0 LUX 14") cũng cần tìm vỏ áo theo tên.

### Lần 93: mrp-run v18, engine 0.12.2 (`9749bf2`)

- Mã đang chạy trên hệ thống giống hệt mã nguồn; 45 bài test đạt.
- U226 đóng: bộ không có BOM BTP, hoặc BOM chỉ có Foam Box, nay cho cùng kế hoạch với bộ có Cover trong BOM (thử bằng dữ liệu giả lập). Không có vỏ áo trùng tên thì tính như cũ.
- Chưa có lần chạy MRP thật nào trên 0.12.2.

### Lần 94: bản `58cc061` (BTP Havas xếp theo model, dòng tồn đầu kỳ, Ongoing "Theo PO")

- BTP Havas: các size của một model nằm liền nhau, từ nhỏ đến lớn; dòng "Tồn đầu kỳ" màu tím, không đè màu cảnh báo.
- Ongoing "Theo PO": gộp dòng, tổng, mở dòng, chỉ số quá lịch, "về trong 30 ngày", lịch tháng, thứ tự PO, lưu, xoá, hoàn lại khi lưu lỗi đều đúng trên dữ liệu thử; số PO có ký tự đặc biệt lưu đúng. Ngày đã chọn được view `v_mrp_open_purchases` dùng cho MRP (đọc mã).
- Dữ liệu thật (chỉ đọc): 35 PO trên màn hình, 32 PO vào MRP; 3 PO còn lại là mã không có trong danh mục vật tư. 5 PO có nhiều ngày về. Lúc kiểm tra chưa có PO nào được đặt ngày.
- Chưa thử: tài khoản chỉ xem (mới đọc mã và quyền trên hệ thống).

| Mã | Mức | Lỗi | Trạng thái |
| --- | --- | --- | --- |
| U227 | P1 | Gõ ngày ETA bằng bàn phím: ô lưu ngay khi ngày vừa hợp lệ rồi khoá lại, nên lưu sai ngày (gõ 10/25/2026 thành 05/01/2026 hoặc năm 0002). Chọn trên lịch thì đúng | Đóng (Lần 95) |
| U228 | P1 | Khi không đọc được dữ liệu theo dõi PO, vẫn sửa được; lưu trạng thái lúc đó xoá mất ETA đã chọn trước | Đóng (Lần 95) |
| U229 | P2 | Tab "Theo nệm" không tải lại khi đổi ETA vì bộ nhớ đệm không theo dõi `po_tracking` | Đóng (Lần 95) |
| U230 | P2 | PO có nhiều ngày về: chọn đúng ngày đầu tiên thì không lưu, các dòng sau vẫn theo ngày cũ | Đóng (Lần 96) |
| U231 | P2 | Tài khoản không có quyền vẫn thấy ô sửa; lệnh xoá bị hệ thống bỏ qua mà không báo lỗi | Đóng (Lần 95) |
| U232 | P2 | Bảng rộng 1.350 px, ở màn 1440 phải cuộn ngang mới tới ô ETA, lúc đó không còn thấy số PO và NCC; nút Hỏi AI che ô ETA; nhãn "Quá Date Scheduled", "theo Date Scheduled" không còn đúng | Đóng (Lần 95) |

### Lần 95: bản `dacc7c9`

- U227: gõ 10/25/2026 rồi Enter lưu đúng ngày, không lưu giữa chừng; năm 0202 bị bỏ, không lưu. U228: đọc lỗi thì khoá sửa và có nút Tải lại. U229: đọc mã. U231: viewer và sales_admin không sửa được, planner và supply_admin sửa được. U232: 1440 px không còn cuộn ngang, cột PO và NCC ghim khi cuộn ở 1280 và 390 px.
- U230 còn lại: PO nhiều ngày, ô đang hiện sẵn ngày đầu tiên nên chọn chính ngày đó không lưu được gì.

| Mã | Mức | Lỗi | Trạng thái |
| --- | --- | --- | --- |
| U233 | P2 | Xoá một phần ngày (ví dụ chỉ xoá tháng) rồi bấm ra ngoài thì ETA đã xác nhận bị xoá mà không báo | Đóng (Lần 96) |

### Lần 96: bản `b48f360` (tab "Phân tích PO Havas", Ongoing thu gọn)

- U230, U233 đóng: xoá dở ngày thì giữ ETA cũ; PO nhiều ngày để trống ô ETA và lưu được ngày đầu tiên.
- Tab "Phân tích PO Havas": thẻ số, theo nhóm hàng, lọc, đổi trạng thái đúng trên dữ liệu thử; VI, EN đủ chữ. Dữ liệu thật: 8 PO Havas, 233 dòng, bằng số PO Havas trong MRP.
- Ongoing thu gọn: đủ các số của bản trước; bảng bắt đầu ở khoảng 300 px từ đầu trang (1440 và 1280 px).

| Mã | Mức | Lỗi | Trạng thái |
| --- | --- | --- | --- |
| U234 | P1 | Dải "Giá trị PO Havas theo tháng ETA" tính cả PO vào tháng của dòng đầu tiên. Trên dữ liệu thật, 5/8 PO có nhiều ngày và 39 dòng nằm sai tháng; khác với dải tháng của Ongoing và với MRP (tính theo dòng) | Đóng (Lần 97) |
| U235 | P2 | Chưa có file PO thì tab Havas quay "Đang tải" mãi (đọc mã) | Đóng (Lần 97) |
| U236 | P2 | Tab Havas: phần đầu chiếm gần hết màn hình, bảng chi tiết bắt đầu ở khoảng 965 px tại 1440x1000 | Đóng (Lần 97) |
| U237 | P2 | Bộ lọc trạng thái đè lên bộ lọc bên cạnh (1440, 1280 px); nhãn thẻ bị cắt ở 1280 px ("PO ĐANG THỰC ...") | Đóng (Lần 97) |

### Lần 97: bản `84e5a2f`

- U234: PO thử có 2 dòng khác tháng, dải tháng, quá ETA và về trong 30 ngày đều tính theo từng dòng. U235: không có file PO thì báo "Chưa có file PO". U236: bảng ở tab Havas lên khoảng 600 px (trước 965 px). U237: bộ lọc không còn đè nhau, nhãn không bị cắt ở 1440, 1280, 390 px.
- Không có lỗi mới. Còn mở: U220, U221 (chờ migration) và U49 (giới hạn đã biết).

### Lần 98: bản `7df0285` (bảng MRP theo tháng phải đặt, bắt đầu từ tháng hiện tại) và forecast thật ngày 01/01/2027

- Bảng NCC chung: "Số cần đặt" và "Hàng về theo đơn mới" bằng số tự tính ở cả 4 tình huống (đã sang tháng mới, cùng tháng, EN, danh sách dòng đã lưu từ bản cũ); đơn của tháng đã ẩn được cộng vào tháng hiện tại.
- Tab "Phân tích PO Havas" đã chuyển sang màn Ongoing; liên kết cũ tự chuyển hướng.
- Forecast thật duyệt 09:13 UTC (engine 0.12.0, chỉ đọc): hệ số nối tiếp đúng ở 395/395 mã; mức nền và tỷ trọng khớp ở 303/318 mã có forecast, 15 mã còn lại đều thuộc 6 model bán lác đác (Croston), cách tính này đã kiểm tra riêng ở Lần 91.

| Mã | Mức | Lỗi | Trạng thái |
| --- | --- | --- | --- |
| U238 | P1 | Khi ẩn tháng đã qua, các dòng "Chưa có NCC" ở cuối bảng vẫn giữ tháng cũ: số bị lệch một tháng so với tiêu đề và thừa một cột. Xảy ra ngay với lần chạy MRP thật hiện tại (64 mã) | Đóng (Lần 99) |
| U239 | P2 | BTP Havas: dòng "Bán thực tế" và "Chênh lệch" luôn trống vì bảng chỉ còn tháng hiện tại trở đi (đọc mã) | Đóng (Lần 99) |
| U240 | P2 | Chú thích "tháng đầu = tồn hiện tại" không còn đúng khi đã ẩn tháng; số "cần đặt" ở dòng tên NCC không tính đơn của tháng đã ẩn (đọc mã) | Đóng (Lần 99) |

### Lần 99: bản `afd3664`

- U238: dòng "Chưa có NCC" đúng tháng và đủ cột ở VI, EN, khi đã sang tháng mới và khi cùng tháng. U239: hai dòng trống đã ẩn; khung bộ nệm liệt kê số bán 4 tháng gần nhất. U240: chú thích đã sửa, số "cần đặt" theo NCC (đọc mã) tính cả tháng đã ẩn.
- Không có lỗi mới. Chưa có lần chạy MRP thật mới.

## Lần 100 (2027-01-01, web d2d7146 + b6d39fe, đã chạy trên production; engine 0.12.2)

Phạm vi: khung bộ nệm thiết kế lại ở `#/mrp/btp`, tab mới `#/mrp/havas` (Tổng quan Havas), nút Chạy MRP có vòng quay, và lần chạy MRP thật mới (chỉ đọc).

**Đạt**
- Khung bộ nệm: cần đặt, tháng về, số tháng bán hết, bán thực tế 4 tháng, trung bình, chênh lệch với forecast, MOQ và số bộ/kiện đều đúng (VI, EN).
- Tổng quan Havas: tồn đầu kỳ, tổng đang về, forecast trung bình, cần đặt, kiện, container, dòng tổng, ô KPI, sắp xếp, lọc và tìm đều đúng. Chia trên biển / đang sản xuất đúng khi BOM có vỏ áo, kể cả cặp QPAD/Cover.
- Nút Chạy MRP: quay đến khi tải xong kết quả mới; khi lỗi thì hiện lỗi và mở lại nút.
- Lần chạy MRP thật (96 bộ Havas): cân đối tồn từng tháng 0 lệch, nhu cầu = forecast 0 lệch, tồn an toàn 0 lệch, số đặt luôn là bội của MOQ, "cần đặt" = đơn phải đặt trong tháng. Tồn đầu kỳ và hàng đang về khớp cách tính độc lập ở 87/96 bộ. 9 bộ còn lại: 1 bộ dùng chung vỏ (chia theo forecast, đúng quy tắc), 8 bộ là U246.

| Mã | Mức | Phát hiện | Người sửa | Trạng thái |
|---|---|---|---|---|
| U241 | P1 | Lần chạy MRP bị ngắt giữa chừng (đóng hoặc tải lại trang) nằm mãi ở trạng thái "running". Màn hình khóa nút Chạy MRP 15 phút, trong khi server chỉ chặn 3 phút. Hết 15 phút, hoặc khi lần chạy đó thất bại, màn hình lại báo "Lần chạy MRP đã xong, đã tải lại". Đã xảy ra trên production lúc 09:31 UTC. Cần: đọc trạng thái cuối của đúng lần chạy đó, báo thất bại / bị ngắt, hạ ngưỡng chờ, và đánh dấu lần chạy treo là failed. | Giao diện, DB | Đã sửa, đã áp dụng (lần 103) |
| U242 | P1 | Tổng quan Havas chỉ tìm vỏ áo trong BOM. Bộ không có vỏ áo trong BOM (engine tìm theo tên, U226) luôn hiện "trên biển = 0", dù PO đã chọn Đang trên biển. Dữ liệu thật: 20 trong 45 bộ có hàng đang về. | Giao diện | Đã sửa (lần 102) |
| U243 | P2 | Không đọc được trạng thái PO hoặc dòng PO thì toàn bộ hàng hiện "đang sản xuất", không có cảnh báo. | Giao diện | Đã sửa (lần 101) |
| U244 | P2 | Dòng Tổng của cột Kiện và Cont bỏ qua các mã "?" mà không ghi chú (ô KPI có ghi). Mã có số bộ/kiện nhưng thiếu số kiện/cont vẫn bị ghi là "chưa có số bộ/kiện". | Giao diện | Đã sửa (lần 101) |
| U245 | P2 | Bố cục: điện thoại 390 px xếp 7 ô KPI một hàng nên chữ bị cắt, trang tràn 9 px; ở 1440 px cột Cont và Hàng về nằm ngoài khung, nhãn tình trạng xuống 3-4 dòng. | Giao diện | Đã sửa (lần 102) |
| U246 | P1 | 8 bộ PRESIDENTIAL 2.0 (ULTRA 13", FIRM 14", SPLIT HEAD ULTRA 13") có BOM chỉ gồm Foam Box, nên engine lấy Foam Box đại diện. Kho và PO có vỏ áo tên "PRESIDENTIAL ULTRA 13\"" (không có "2.0") nhưng không được tính. Cần xác nhận vỏ áo đó có dùng cho dòng 2.0 không, rồi bổ sung BOM. | Dữ liệu BOM | Chờ xác nhận |

Script: `hv100.js` (tham số `vi`, `en`, `m`, `bad`).

## Lần 101 (2027-01-01, web 3e2b8a2, đã chạy trên production)

**Đạt**
- U241 (giao diện): theo đúng lần chạy đang dở. Chạy xong thì tải kết quả mới; thất bại thì báo không thành công; quá 4 phút thì báo bị ngắt giữa chừng và mở lại nút.
- U243: có cảnh báo đỏ khi không tải được trạng thái PO. U244: dòng Tổng và ô KPI ghi số mã chưa tính.
- U245: điện thoại xếp KPI 2 cột, trang không tràn; nhãn tình trạng nằm trên một dòng.

**Còn lại**
- U241 (DB): migration 20270101100000 đã đọc và thấy đúng, chưa áp dụng trên production lúc kiểm tra (khoảng 09:58 UTC). Không chặn người dùng, vì giao diện tự mở lại nút sau 4 phút.
- U242, hạ xuống P2: 12 trong 20 bộ đã tìm được vỏ áo theo tên. 8 bộ PRESIDENTIAL 2.0 (trùng U246) có BOM chỉ gồm Foam Box; engine lấy PO Foam Box làm hàng đang về, còn tab Tổng quan vẫn hiện "trên biển = 0".
- U245, P2: ở 1440 px bảng còn tràn 242 px (trước là 107 px), nên cột Kiện, Cont, Hàng về nằm ngoài khung; ở 1280 px tràn 402 px.

Script: `hv101.js` (tham số `vi`, `w1280`, `en`, `m`, `bad`).

## Lần 102 (2027-01-01, web c0f739e, đã chạy trên production)

- U242 đóng: bộ chỉ có Foam Box trong BOM lấy trạng thái theo PO Foam Box, giống engine.
- U245 đóng: bảng Tổng quan Havas vừa khung ở 1280 và 1440 px (VI, EN); điện thoại cuộn ngang trong bảng, trang không tràn.
- Không có phát hiện mới. Còn mở: U246 (P1, chờ xác nhận vỏ áo), U220, U221 và phần DB của U241 (P2, chờ migration; U220, U221 kiểm tra lần cuối ngày 2026-12-31).

## Lần 103 (2027-01-01, migration mrp_sales_guard_and_stale_run_fail trên production)

- U220, U221 và phần DB của U241 đóng: 4 hàm trên production giống hệt mã nguồn (so mã băm), trigger đang bật, quyền gọi đúng.
- Bảng `mrp_sales_monthly` được tạo sau mã hàng mới nhất trong danh mục, nên việc đặt `refreshed_at` theo giờ migration không che mất mã nào.
- Chưa thấy chạy thật: lần bấm Chạy MRP kế tiếp phải chuyển lần chạy treo lúc 09:31 UTC sang "failed". Sẽ xem khi có lần chạy mới.
- Còn mở: U246 (P1, chờ xác nhận vỏ áo) và U49 (giới hạn đã biết).

## Lần 104 (2027-01-01, rà soát toàn diện trải nghiệm + dữ liệu, web c0f739e)

24 màn hình ở 1440, 1280 và 390 px trên dữ liệu giả; tải lỗi, tải chậm, lưu; dữ liệu thật chỉ đọc.

| ID | Mức | Phát hiện | Trạng thái | Người sửa |
|---|---|---|---|---|
| U247 | P1 | MRP cộng trừ số lượng khác đơn vị tính: `uom_conversions` trống và không hàm nào đọc. BOM ghi yd còn tồn ghi m (FOA000003/4, MTR000171/177/182), BOM ghi m còn tồn ghi yd (MTR000633); PO ghi yd còn tồn ghi m (MTR000171/182), PO ghi kg còn tồn ghi lbs (MTR000517, NLH023/032/035). Sai khoảng 9% với m/yd và 2,2 lần với kg/lbs. Cặp roll/unit là 1:1 nên đúng. | Đóng (lần 105) | DB (Agent 2), engine |
| U248 | P1 | Cài đặt Forecast: khi cấu hình chưa tải xong hoặc tải lỗi, màn hình hiện hệ số mặc định mà nút Lưu vẫn bấm được; lưu là ghi đè hệ số thật và xoá ánh xạ. | Đóng (lần 105) | UI |
| U249 | P1 | Tải bán hàng lỗi thì Tổng quan điều hành báo "đang chuyển sang bản mới"; các màn khác báo lỗi tiếng Anh thô, không có nút thử lại. | Đóng (lần 105) | UI |
| U250 | P1 | Hai kiểu viết số lẫn nhau (1.480 và 1,288), có màn lẫn cả hai. Chọn một kiểu 1,234.5 như Fishbowl và Excel. | Đóng (lần 105) | UI |
| U251 | P1 | Menu cao 1.004 px trong khung 590 px (màn 900 px) hoặc 410 px (màn 720 px): các mục sau MRP bị khuất, mục đang mở không tự cuộn vào. | Đóng (lần 105) | UI |
| U252 | P1 | Khối bộ lọc màn bán hàng chiếm khoảng 465/900 px trên máy tính và 740/844 px trên điện thoại. | Đóng (lần 105) | UI |
| U253 | P2 | Tab Chính sách và Nạp dữ liệu của MRP: đầu trang lớn, bảng bắt đầu ở 658 px. | Đóng (lần 105) | UI |
| U254 | P2 | Ô chọn ngày hiện mm/dd/yyyy theo trình duyệt cạnh chữ dd/mm/yyyy (ETA, ngày chạy MRP). | Đóng (lần 105) | UI |
| U255 | P2 | Nút "Hỏi AI" nổi che cột cuối, dòng cuối và thông báo. | Đóng (lần 105) | UI |
| U256 | P2 | Thanh công cụ Purchase Order chật ở 1440 px (tiêu đề, NCC, ô tìm bị cắt); ô tìm của MRP cũng cắt chữ gợi ý. | Đóng (lần 106) | UI |
| U257 | P2 | Nội dung bị cắt: cột trạng thái BOM, cột thao tác Quản trị tài khoản ở 1440 px, KPI ở 1280 px, mô tả đầu trang không có tooltip. | Đóng (lần 106) | UI |
| U258 | P2 | Câu chữ gọi riêng một người ("do anh khai báo", "số anh đã sửa", "hệ số anh cài"), kể cả trong Excel. | Đóng (lần 105) | UI |
| U259 | P2 | Thông báo trống sai: BTP không có bộ nào lại báo "Không có NVL khớp bộ lọc"; Tổng quan Havas trống không có câu nào. | Đóng (lần 105) | UI |
| U260 | P2 | Chữ dưới 10 px: trục biểu đồ Quản lý NCC 8,2 px, nhãn bản đồ 9,4 px trên điện thoại; tab Quản trị dữ liệu rớt dòng 4+1. | Đóng (lần 105) | UI |
| U261 | P2 | "Bán hàng đến" lấy ngày nhập file vì `dashboard_imports.data_through_date` để trống trên production, nên ghi muộn hơn ngày bán cuối; cần lưu ngày bán cuối khi nhập và điền cho bản hiện tại. | Đóng (lần 105) | UI + DB |
| U262 | P1 | Bản cũ đã khai tử vẫn bán song song với bản 2.0 (MIDNIGHT, PRESIDENTIAL); nhu cầu này không nằm trong forecast nào. Ánh xạ thay thế hiện tại thay lịch sử chứ không cộng. | Đóng: giữ forecast như hiện tại | người dùng đã chọn |
| U263 | P1 | Toàn bộ 35 PO đang mở (265 dòng) đã quá ETA; MRP tính tất cả về ngay tháng này. | Mở | dữ liệu, chờ người dùng |

Dữ liệu còn thiếu, đếm trên production: 12 mã có bán chưa có trong Part Master; 38 mã forecast không có ngành và collection; 60 cảnh báo thiếu NCC; 48 cảnh báo thiếu BOM; bán hàng tháng 12/2026 chưa đủ tháng.

Đạt: không tràn ngang ở cả ba bề rộng; không có tồn âm, số bán âm hay ngày bán tương lai; NCC nào cũng có lead time. Chưa làm: vai trò chỉ xem, tiếng Anh, bản in.

## Lần 105 (2027-01-01, web 0a36798; migration uom_conversion trên production)

- Đóng U248 đến U255 và U258 đến U261: quét lại 24 màn hình ở 1440, 1280, 390 px và bản tiếng Anh; tải lỗi có nút Thử lại; Cài đặt Forecast khoá khi chưa tải xong; bộ lọc thu gọn lọc, gỡ và đặt lại đúng số. Nhãn 8,2 px ở Quản lý NCC là đo nhầm (chữ xoay nghiêng).
- Đóng U247 và U265 (giá theo đơn vị PO chưa quy về đơn vị tồn): trên production không còn dòng BOM nào khác đơn vị tồn, tỷ lệ yd/m là 0,9144 ở cả 530 dòng, kg/lbs là 2,2046, không mất dòng PO nào (262/262). Kết quả MRP đang lưu vẫn là số cũ, phải chạy lại MRP.
- U264 (engine chế độ cộng nhu cầu bản cũ, đọc tồn kho thiếu trang) đã sửa; chế độ này không dùng theo lựa chọn ở U262.
- Vai trò chỉ xem không có nút sửa nào; vai trò lập kế hoạch có đúng các nút được phép.
- Còn mở: U256 (P1, thanh "Tải lúc… Tải lại" đè lên thanh công cụ Purchase Order), U257 (P2, nhãn "Chưa chọn" ở BOM bị cắt tại 1440 px), U246 và U263 (chờ người dùng). Còn 3 mã có đơn vị giá chưa có hệ số quy đổi.

## Lần 106 (2027-01-01, web 7e6a06b đã chạy trên production)

- Đóng U256, U257: thanh tải lại không còn đè lên Purchase Order, tiêu đề và nhãn trạng thái BOM hiện đủ ở 1440 và 390 px.
- Lần chạy MRP thật ba6bcca8 (15:14 UTC, sau khi quy đổi đơn vị có hiệu lực): nhu cầu chỉ đổi ở đúng 6 vật tư có BOM khác đơn vị, 1.352 mã còn lại giữ nguyên; PO ghi kg và yd đã quy về lbs và m; số cần đặt khớp nhu cầu trừ tồn trừ hàng đang về ở MTR000171 và MTR000633.
- Lần chạy treo 440cf097 đã chuyển thành "failed" (phần còn lại của U241).
- Còn mở: U246, U263 (chờ người dùng), U49 (giới hạn đã biết). Chưa thử: đăng nhập thật, bản in.

## Lần 107 (2027-01-01, web 8dc5217)

- U246 đóng: nệm 2.0 dùng vỏ riêng, không dùng vỏ của bản cũ; MRP đang tính đúng như vậy. Part Master chưa có mã vỏ cho hai model 2.0, chờ bổ sung.
- U267 đóng: nạp tồn kho luôn qua bước xem trước; liệt kê dòng không đọc được, dòng thiếu giá vốn (vẫn giữ số lượng) và các mã có tồn ở file trước nhưng mất trong file mới.
- U268 đóng: ETA đã qua hoặc xa hơn 6 tháng có dấu cảnh báo, không chặn lưu. U269 đóng: MPS ghi ngày của file tồn kho.
- U270 (câu báo khi chưa có file tồn trước) và U271 (kiểu nút "Ghi tồn kho") đóng ở web 9ccf3bd.

## Lần 108 (2027-01-02, web 13b3c94: hiện đủ Part Description)

Kiểm tra với mô tả dài, cuộn ngang, ở 1440, 1280 và 390 px. MRP (NCC chung, BTP), MPS, Ongoing, Tổng quan Havas, Forecast: mô tả hiện đủ, cột ghim đúng ở máy tính, chiều cao dòng hợp lý.

- U272 | P1 | Đóng (web f4c8798): Purchase Order, cột mã hàng thực tế rộng 220 px (điện thoại 150) nhưng cột "Mục" ghim ở 199 (điện thoại 119), nên che mất chữ cuối mỗi dòng mô tả khi cuộn ngang; cả hai cách xem.
- U273 | P2 | Đóng (web f4c8798): MRP trên điện thoại, tiêu đề cột đầu vẫn rộng 220 px (luật 150 px bị luật viết sau ghi đè), cột kế ghim ở 150.
- U274 | P2 | Đóng (web f4c8798): tab Cảnh báo forecast, cột mô tả (`missed-desc`) vẫn cắt bằng "…".

## Lần 109 (2027-01-02, web 9a3c49f: bấm mã ở Forecast có thêm mục "Tồn kho và kế hoạch đặt hàng")

Thử trên dữ liệu mẫu bộ Havas, nệm AS tự làm, mã không có trong MRP; VI, EN, 390 px, và khi MRP chạy từ tháng trước. Số của bộ Havas khớp MRP → Đặt BTP Havas từng tháng; phép tính MPS của nệm AS đúng. Dữ liệu thật (chỉ đọc): 318 mã có forecast đều rơi đúng nhóm (80 bộ Havas, 238 tự làm).

- U275 | P1 | Đóng (web 9197ef9): "Đủ bán" và "Bán hết vào" cộng dồn mọi PO đang về bất kể tháng về; hết hàng trước khi PO tới vẫn báo "Hơn 13 tháng".
- U276 | P1 | Đóng (web 9197ef9): PO lấy ETA mới nhất, bảng tháng lấy từ lần chạy MRP cũ; không báo cần chạy lại MRP khi ETA, PO, tồn kho hoặc BOM đổi sau lần chạy.
- U277 | P1 | Đóng (web 9197ef9): danh sách vật tư cần đặt bỏ qua vật tư chưa có NCC mà không báo (60 vật tư, có trong BOM của đa số nệm tự làm).
- U278 | P2 | Đóng (web 9197ef9): mã chưa có BOM hiện "Tự sản xuất tại AS" và "Chưa có vật tư nào cần đặt".
- U279 | P2 | Đóng (web 9197ef9): sang tháng mới mà chưa chạy lại MRP, "Tồn hiện tại" là tồn lúc chạy nhưng "Đủ bán" tính từ tháng hiện tại; với nệm tự làm "Bán hết vào" lệch với tháng bắt đầu cần sản xuất.
- U280 | P2 | Đóng (web 9197ef9): câu của bộ tính MRP còn tiếng Việt khi xem EN.
- U281 | P2 | Đóng (web 9197ef9): số ở hai cột tháng đầu căn trái, tiêu đề căn phải.

## Lần 110 (2027-01-02, web 9197ef9: một forecast dùng chung, thanh nhắc dữ liệu cũ)

- U275 đến U281 kiểm tra lại đạt (`psp.js`), gồm vật tư chưa có NCC được liệt kê với đúng nhu cầu.
- Thanh trạng thái hiện đúng ở Forecast, MPS, MRP (mọi tab), Purchase Order, Ongoing; VI, EN, 390 px. Nút gọi forecast-run rồi mrp-run đúng thứ tự; khi MRP lỗi thì báo lỗi và còn nút "Chạy lại MRP". Thử bằng dữ liệu giả, không bấm trên dữ liệu thật.
- Dữ liệu thật (chỉ đọc): trạng thái đúng. Forecast duyệt ngày 02/01/2027, chốt tháng 12/2026; lần chạy MRP gần nhất vẫn dùng bản forecast trước đó và chạy trước khi nhập ETA.
- U282 | P1 | Đóng (web 0b09d5c, migration 20270102080000 đang chạy, không báo nhầm trên dữ liệu thật): thanh nhắc không biết khi MOQ, nhà cung cấp, lead time, BOM, phương thức sản xuất hoặc cài đặt đổi sau lần chạy MRP.
- U283 | P2 | Đóng (web 0b09d5c): trong cửa sổ của mã, câu nhắc luôn bảo "Duyệt cho MRP" kể cả khi bản mới đã duyệt và chỉ cần chạy lại MRP.
- U284 | P2 | Đóng (web 0b09d5c): nút cập nhật tải lại trang ngay, làm mất cảnh báo "không đọc được số bán thực tế" của lần chạy.
- U285 | P2 | Đóng (web 0b09d5c): viền cam của ô khác bản duyệt đè lên dòng tiền trong ô.
- U286 | P2 | Đóng (web 79cf251): hai lý do mới của forecast (`forecast_settings`, `part_master_edit`) hiện bằng mã thô, và câu chính vẫn ghi "Có số bán mới" dù không có file bán hàng mới.

### Lần 111 (2027-01-02): rà luồng dữ liệu từ nạp file đến Purchase Order, và tốc độ tải
Mã nguồn b39f8c2; dữ liệu thật chỉ đọc. Chưa thử trên app đang chạy với đăng nhập thật.
- Đạt: tồn kho trong MRP = file tồn mới nhất (0 mã lệch); kế hoạch của kỳ hiện tại đều thuộc lần chạy MRP mới nhất; `start_mrp_run` đang chạy đã lấy forecast duyệt mới nhất; số bán theo tháng có đủ đến 12/2026.
- Hai lần chạy MRP ngày 02/01 vẫn dùng forecast cũ (chạy trước khi sửa), cần chạy lại.
- U287 | P1 | Mở: đồng bộ danh mục lỗi sau khi nạp Part/PO/BOM hoặc chọn BOM bị bỏ qua, màn hình vẫn báo thành công (đọc mã).
- U288 | P1 | Mở: chạy lại MRP xoá số PO gõ tay ở kế hoạch nháp mà hộp xác nhận không nói (hiện không có dòng nào đã sửa tay).
- U289 | P2 | Mở: thanh trạng thái không kiểm tra lại khi dữ liệu đổi; đọc lỗi thì hiện "chưa có bản duyệt".
- U290 | P2 | Mở: 3 dòng PO đang mở có mã không nằm trong Part Master, hiện ở Ongoing nhưng MRP bỏ qua, không đánh dấu.
- U291 | P2 | Mở: thanh trạng thái không ghi ngày file tồn kho và file PO mà MRP dùng.
- U292 | P1 | Mở: mở lại app sau khi chạy MRP mất 19-22 giây (log thật); tải toàn bộ 17.654 + 14.142 dòng kết quả trong khi chỉ 4.069 + 1.786 dòng thuộc mã có phát sinh, và bảng tháng bị tải hai lần.
- U293 | P2 | Mở: gói JS chính 589 KB (gzip), chưa tách theo màn hình.
- U294 | P1 | Mở: bước ghi kết quả MRP mất trung bình 18 giây, hai lần gần nhất 27 giây, giới hạn 60 giây.

### Lần 112 (2027-01-02): lần chạy MRP 37a6e408 và bản web a918ff2
- Lần chạy MRP (chỉ đọc): dùng đúng forecast đang duyệt; cân đối tồn từng tháng 0 lệch; forecast thành phẩm 1.152 dòng 0 lệch; nhu cầu 166 vật tư ngoài bộ Havas tính lại độc lập, 2.158 dòng 0 lệch; 59 mã vật tư có nhu cầu nhưng chưa có NCC chỉ có cảnh báo.
- Havas: 150 dòng đặt đều là bội số MOQ và khớp MOQ đã khai; PO kỳ này 30 bộ, trong đó 14 bộ đang dùng MOQ tạm 50. 68 dòng PO quá ngày về (39 dòng Havas thuộc một PO) được tính là về trong tháng chạy.
- Web: 12 màn hình mở được trên dữ liệu mẫu. U293 | P2 | Một phần: 589 còn 451 KB (gzip).
- U295 | P1 | Mở: tab mở từ trước khi có bản mới, vào màn hình tải theo yêu cầu thì trắng cả trang (tệp cũ không còn, không có vùng chặn lỗi). Script lazy111.js.

### Lần 113 (2027-01-02): kiểm tra lại bản web 22ebda0
Script r113.js (run | imp <file PO>), r113b.js chart, lazy111.js; dữ liệu mẫu.
- Đóng (web 22ebda0): U287, U288, U289, U291, U295. U290 đóng theo mã nguồn, chưa thử trên màn hình.
- U292 | P1 | Một phần: màn kế hoạch chỉ đọc dòng có hàng về; còn chờ hai view chỉ gồm mã có phát sinh (migration 20270102100000, chưa chạy). Trước khi sửa: 154 lượt đọc trong 30 giây sau lần chạy MRP 37a6e408; chưa có số đo thật sau khi sửa.
- U294 | P1 | Mở: đã đọc migration 20270102100000, không thấy sai khác kết quả; chưa chạy trên dữ liệu thật.
- U296 | P1 | Mở: biểu đồ Tổng quan cung ứng chỉ còn các tháng có hàng đang về (4 trên 13 tháng ở lần chạy thật), do thay đổi của U292.
- U297 | P2 | Mở: không đếm được số PO gõ tay thì MRP vẫn chạy mà không hỏi.

### Lần 114 (2027-01-02): kiểm tra lại bản web 2a1a117
Script r114.js chart, v114.js, r113.js run; dữ liệu mẫu.
- Đóng (web 2a1a117): U296, U297. Ở lần chạy MRP thật, tháng có hàng về cộng tháng của kế hoạch là đủ 13 tháng.
- U292 | P1 | Một phần: web đã đọc hai view gọn; MPS, MRP, Purchase Order và Tổng quan cho chữ giống hệt khi có view và khi chưa có. Migration 20270102100000 chưa chạy nên tốc độ thật chưa đổi nhiều.
- U294 | P1 | Mở: chờ cùng migration.

### Lần 115 (2027-01-02, 14:30 UTC): migration 20270102100000 đã chạy
- Hai view gọn đúng trên lần chạy 37a6e408 (chỉ đọc): không mất dòng nào có số đặt, nhu cầu hay hàng về; anon không đọc được. Số dòng còn 4.056 trên 17.654 và 2.050 trên 14.142.
- U292, U294 | P1 | Chờ đo: chưa ai mở màn hình hoạch định và chưa có lần chạy MRP nào sau migration, nên chưa có số đo thật.

### Lần 116 (2027-01-02, web bb7e6de): báo cáo mới "Tổng quan cung ứng"
Đạt: tiền PO kỳ này theo từng NCC bằng màn Purchase Order; trạng thái tính lại trên lần chạy 37a6e408 (chỉ đọc) khớp quy tắc MRP: 59 mã "thiếu" đúng bằng 59 mã hết hàng trong lead time; bấm lọc từ 4 biểu đồ, chip, link cũ `#/mrp/havas`, tiếng Anh, 390/1280/1440 px, không lỗi trang, mô tả không bị cắt.
- U298 | P1 | Mở: ô KPI ghi "N mã cần đặt kỳ này" chỉ đếm mã có trạng thái "Cần đặt" (17), trong khi 75 dòng có PO kỳ này, vì mã "Thiếu" cũng có PO. Hai ô KPI cạnh nhau nói hai số khác nhau.
- U299 | P1 | Mở: tiền hàng bộ nệm Havas thiếu nhiều. Trong 30 bộ của PO kỳ này, 21 bộ không có giá (1.060 trên 1.608 bộ), 2 bộ chỉ có giá một phần linh kiện, 6 bộ BOM chưa đủ vỏ và foam box. Màn hình chỉ ghi chú nhỏ số dòng chưa có giá ở một ô; tiêu đề, tiền 6 tháng, biểu đồ, hạn đặt PO và bảng chi tiết (hiện "–") không cảnh báo, còn bộ có giá một phần thì không được đếm.
- U300 | P1 | Mở: mã có nhu cầu nhưng chưa có NCC (59 mã) không nằm trong báo cáo và không có ghi chú.
- U301 | P2 | Mở: biểu đồ theo NCC/nhóm cắt còn 12 mà không nói (dữ liệu thật: 13 NCC, 19 nhóm trong 6 tháng); cần cột "Khác".
- U302 | P2 | Mở: KPI và tiêu đề không theo bộ lọc; lọc theo trạng thái, số tháng đủ bán, tháng hết hàng không tác động lên biểu đồ tiền, trong khi ghi "lọc toàn bộ báo cáo".
- U303 | P2 | Mở (đọc code): `snapErr` không được xoá nên cảnh báo lỗi vẫn còn sau khi tải lại được; "Tải lại" không tải lại kế hoạch NCC; lỗi này không có nút thử lại.
- U304 | P2 | Mở: ở 1440 px cột "Ngày phải đặt" bị cắt, phải kéo ngang; biểu đồ tháng hết hàng bỏ nhãn đúng tháng có cột (T10/26).
- U305 | P2 | Mở: "Dư / không có nhu cầu" chỉ gồm mã có trong MRP; 440 mã có tồn nhưng không có nhu cầu, hàng về hay đơn đặt không được tính, cần ghi chú phạm vi.
- U292, U294 | P1 | Vẫn chờ đo: từ 14:25 UTC chưa có lượt đọc nào vào hai view gọn trên production.

### Lần 117 (2027-01-02, web 58ffd4e): kiểm lại báo cáo Tổng quan cung ứng
- Đóng (web 58ffd4e): U298, U302, U303, U304 (chạy thử, cả trường hợp kế hoạch NCC tải lỗi rồi thử lại); U300, U301, U305 (đọc code).
- U299 | P1 | Đóng phần cảnh báo: tiêu đề, KPI, hạn đặt PO, biểu đồ và bảng đều báo chưa có giá, kể cả bộ chỉ có giá một phần. Giá thật vẫn phải chờ nhập.
- U306 | P1 | Mở: mã Havas đặt lẻ (không phải bộ nệm, `components` rỗng kiểu null) bị đếm là "bộ thiếu Cover hoặc Foam Box". Dữ liệu thật: 33 mã lẻ trong 4 tháng đầu có đơn sẽ bị đếm nhầm. Chỉ xét dòng có `components` là danh sách.
- U307 | P2 | Mở: khi kế hoạch NCC đang tải hoặc tải lỗi, tiêu đề ghi "Cần đặt $0 kỳ này cho 0 nhà cung cấp".

### Lần 118 (2027-01-02, web f3719ce): kiểm lại U306, U307
- Đóng (web f3719ce): U306, U307.
- U308 | P2 | Mở: khi kế hoạch NCC chưa tải xong hoặc tải lỗi, ô "Hạn đặt PO" ghi "Không còn PO chờ gửi", dù thật ra chưa biết.

### Lần 119 (2027-01-02, web 87a94b5)
- Đóng (web 87a94b5): U308, chạy thử lúc kế hoạch tải lỗi và sau khi thử lại.

## 8. Chưa kiểm tra được

- Đăng nhập thật và nhập file Fishbowl thật: cần tài khoản, không ghi thử vào dữ liệu đang chạy. Mới thử bằng file mẫu tự tạo đúng cấu trúc.
- Trợ lý AI của app cũ trả lời được hay không: app cũ gọi sang dự án Supabase khác, nằm ngoài quyền truy cập của phiên kiểm tra. Hàm `sales-analyst` chưa có trên dự án Supabase chính.
- Lần 2 chưa phủ: bản in, bản tiếng Anh, chấm trên đường xu hướng (C1). Các màn cung ứng có dữ liệu đã chạy ở lần 5.
