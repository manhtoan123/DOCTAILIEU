# Nhập chương và tuyển tập EPUB theo mục lục

## Phạm vi

Mọi EPUB có thể lấy ranh giới chương từ mục lục: mục lục phẳng nhập thành một truyện với chương theo liên kết/fragment; nếu không có mục lục thì dùng các spine item làm chương. Với mục lục có nhiều nhóm cấp cao chứa chương con, mặc định nội dung vẫn có thể nhập thành một truyện theo mọi mốc chương; người dùng có thể chọn tách các nhóm thành nhiều truyện trong Album đích. Nếu không đọc được anchor TOC, planner báo lý do và lùi về spine để không chặn nhập thường.

Một số EPUB cũng đánh số cấu trúc HTML theo `page_<nhóm>_<chương>.html`. Khi toàn spine khớp các nhóm liên tục, mỗi nhóm có chương bắt đầu từ 1 và TOC/spine không có mục dư, planner dùng số nhóm làm ranh giới truyện và dùng TOC làm tên. `titlepage_<nhóm>.xhtml/html` được ghép trước nội dung chương 1, nên không tăng số chương. Nếu cấu trúc không khớp hoàn toàn, dùng kế hoạch TOC/spine thông thường. Cách này không quét Regex trong nội dung chương.

Mỗi phần giữ thứ tự spine, địa chỉ fragment và bố cục EPUB. Nếu một chương tiếp tục qua nhiều tệp HTML, mỗi đoạn tệp trở thành chương con tiếp diễn để giữ đúng tài nguyên và kiểu trình bày. Các truyện được chuẩn bị ở trạng thái staging và công bố cùng giao dịch Album.

## Truyện đánh số và nguồn EPUB dùng chung

Nhập EPUB nguyên cuốn dùng ảnh đầu tiên trong nội dung theo thứ tự đọc làm bìa. Nếu ảnh đó thiếu hoặc không tạo được ảnh thu nhỏ, app thử bìa khai báo trong OPF. EPUB thiếu cả hai dùng ô tên truyện trên kệ. [Khai báo bìa EPUB](https://www.w3.org/TR/epub-33/#sec-item-property-values).

- Trong tuyển tập có cấu trúc Series → `第…篇` → chương, tên `第…篇` bắt đầu một truyện dù số mục nhảy cóc. Mục `图包` hoặc `圖包` có cùng số và nằm ngay sau truyện được giữ bên trong truyện đó. Mục mở đầu của tuyển tập và tiêu đề Series được giữ khi chọn **Nhập nguyên cuốn**. Khi tách, Series trở thành Album con của Album đích. Planner giữ nguyên các khoảng cắt theo fragment của mục lục và trật tự spine.
- Hộp nhập có nút **Tách EPUB thành nhiều truyện** dưới khung xem trước, cùng vị trí với nút tách TXT. Trong màn hình tách, chọn tự nhận diện hoặc một cấp mục lục hợp lệ. Mỗi mục tại cấp được chọn bắt đầu một truyện, và phần nội dung dẫn đầu được giữ trong truyện đầu. Có thể đổi kế hoạch rồi xem từng truyện, chương và bìa trước khi nhập. Bìa là ảnh đầu tiên trong khoảng nội dung của truyện. Bản xem trước và bản nhập dùng cùng cách tìm và kiểm ảnh. Nếu ảnh không đọc được theo giới hạn ảnh bìa thì để trống.
- Tệp gốc lưu một Blob theo SHA-256 trên thiết bị. Mỗi truyện có ID nguồn riêng để giữ hợp đồng sao lưu, tải file và ảnh. Việc đăng ký Blob và tham chiếu đầu tiên xảy ra trong cùng giao dịch IndexedDB. Hủy lô xóa các truyện tạm và giải phóng Blob nếu đã hết tham chiếu. Khôi phục gọn vẫn có thể gắn lại đúng EPUB qua kích thước và SHA.
- Migration 0025 thêm tham chiếu nguồn EPUB ở Kho chung. Truyện đầu đăng ký, tải lên và kiểm SHA theo giao thức nguồn gốc hiện có. Truyện tiếp theo chỉ tạo tham chiếu khi nguồn vật lý đã sẵn sàng. Trình đọc và File gốc vẫn truy cập theo ID truyện và ID nguồn riêng. Tombstone có hiệu lực trước khi dọn R2. Đối tượng R2 tồn tại khi còn truyện tham chiếu, kể cả khi truyện đăng ký đầu tiên đã xóa. Sổ hạn mức giữ nguyên nguyên tắc bảo lưu phần đã cấp. Các nguồn EPUB cũ tiếp tục dùng bản ghi gốc hiện có.

Tham khảo cây mục lục của [epub.js](https://github.com/futurepress/epub.js/blob/master/src/navigation.js), giao dịch batch của [D1](https://developers.cloudflare.com/d1/worker-api/d1-database/) và kiểm checksum của [R2 Workers API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/).

18/11/2026. Xem trước EPUB người dùng chỉ định ở chế độ chỉ đọc, nhận 150 truyện từ 161 mục sau khi gắn 11 gói ảnh. Mục 1, 7, 8 có bìa riêng. Build đạt, 92/92 kiểm tra cuối về nguồn và xóa, E2E preview 7/7 ca chạy và 3/3 trọng tâm sau thay đổi cuối. Workerd với D1/R2 tổng hợp kiểm tranh chấp đăng ký, một lần tính dung lượng, tải đúng SHA qua tham chiếu và xóa nguồn vật lý sau truyện cuối. Full suite trước bản vá tương thích giao dịch xóa có 2.852 đạt, 46 lỗi, 7 bỏ qua. Ca xóa và ba ca mới khác so với log trước chạy lại trong nhóm 61/61 đạt.

Migration D1 0025 và Pages `5cccfe60` đã phát hành ngày 18/11. JS/CSS canonical khớp bản dựng, sổ giữ nguyên sau migration, smoke online 2/2 với dữ liệu tổng hợp và API cô lập.

19/11/2026. Pages `2bc7b4dc` có nút tách dưới khung xem trước và chọn cấp mục lục. Đã kiểm lại tệp được chỉ định trong chế độ chỉ xem trước, ra 150 truyện và có bìa ở mục 1, 7, 8. Kiểm tra tổng hợp production 5/5 với Kho chung cô lập, gồm cả lỗi cầu nối bố cục Reader. [Nguồn 1,03 GiB đã xác minh và phục hồi trên Kho chung](EPUB-LARGE-UPLOAD-OPTIONS.md#1-ưu-tiên-cứu-lượt-đã-gửi-dở).

Tham khảo cách epub.js giữ URL đầy đủ và cây mục con. [epub.js navigation](https://github.com/futurepress/epub.js/blob/master/src/navigation.js) và [tài liệu API về bộ phân tích Navigation](https://github.com/futurepress/epub.js/blob/master/documentation/md/API.md#navigation). Áp dụng vào code hiện có bằng cách hỗ trợ ranh giới fragment cho cả mục lục phẳng; không thêm dependency hay thay parser EPUB.

## Kiểm tra

### EPUB gốc lớn hơn 256 MiB

- Bỏ trần 256 MiB và tổng kích thước giải nén cho đường đọc EPUB theo từng mục. Vẫn giới hạn mỗi tài nguyên, số mục, kích thước thư mục ZIP và dạng ZIP 32 bit dưới 4 GiB. DOCX giữ nguyên giới hạn ZIP và giải nén. Giới hạn đọc OPF là 2 MiB để nhận danh sách tài nguyên dài. Tham khảo cách [yauzl đọc bằng truy cập ngẫu nhiên](https://github.com/thejoshwolfe/yauzl#fromrandomaccessreaderreader-totalsize-options-callback).
- Kho chung tiếp tục nhận từng phần 16 MiB, giữ các biên phần cũ khi gửi lại và kiểm SHA cả tệp ở bước ghép trong R2. Migration 0019 mở rộng số phần, bỏ trần cũ cho bản ghi EPUB và giữ nguyên sổ dung lượng 9 GB. Sổ lưu tạm cho phép tối đa dưới 4 GiB, với trần dung lượng gộp giữ nguyên 9 GB + 256 MiB cho cả hai sổ. Số phần tối đa của ZIP 32 bit là 256, nằm trong [giới hạn truy cập dịch vụ nội bộ của Workers](https://developers.cloudflare.com/workers/platform/limits/#subrequests). Tệp hoàn chỉnh nằm dưới [giới hạn một đối tượng tải bằng R2 put](https://developers.cloudflare.com/r2/objects/upload-objects/).
- Tại thời điểm phát hành này, giới hạn tổng lô 4 GiB áp dụng vì mỗi truyện giữ một nguồn riêng. Phiên bản nguồn dùng chung bên trên chỉ tính một file gốc cho lô. Tải file gốc từ Kho chung về vẫn lắp Blob trên thiết bị và phụ thuộc bộ nhớ của trình duyệt.
- Đọc tại chỗ tệp 1.106.776.670 byte bằng code đã sửa. Có 7.773 mục ZIP, OPF 654.592 byte và NCX 213.408 byte. Cả hai mục metadata qua CRC. Migration chạy thử với dữ liệu tổng hợp trong SQLite, giữ số liệu sổ dung lượng và khóa ngoại, nhận đủ 66 phần theo kích thước của tệp và giải phóng chính xác số byte lưu tạm sau khi xóa phần.
- Build đạt, 165 kiểm tra trọng tâm, 18 ca migration/HTTP D1/R2 cục bộ và 2 Edge E2E đạt. Đã kiểm phần 17 của EPUB 256 MiB + 1 byte qua HTTP và ghép đủ một nguồn 65 MiB với SHA đúng trên workerd cục bộ. Chưa đẩy toàn bộ EPUB 1,03 GiB lên Kho chung. Full suite trước khi cập nhật ca kỳ vọng trần cũ có 44 lỗi, gồm một ca OCI Convert lỗi ngoài phạm vi vẫn lỗi khi chạy riêng.
- D1 production đã áp dụng 0019 và giữ nguyên 1.678 bản ghi gốc, 4.482.657.873 byte đặt chỗ và không có lỗi khóa ngoại. Pages `8f7d2320` đã phát hành từ toàn bộ `dist` của checkout. HTML/asset canonical khớp build. Edge smoke production đạt 1/1 với Kho chung giả lập. Không quay lại Pages cũ cho danh sách có file gốc lớn hơn 256 MiB, vì client và server cũ không đọc được descriptor của file đó.

### Giảm tải trước khi xem trước và nhập

- ZIP đọc danh sách mục trước, rồi chỉ giải nén metadata và XHTML cần dùng. Chấp nhận font nhúng đến 24 MiB mỗi mục, vẫn kiểm CRC khi đọc và giữ trần 16 MiB cho các mục khác. Renderer giữ trần 32 MiB tổng tài nguyên.
- Xem trước chỉ đọc ảnh của chương đang chọn, tối đa 8 MiB mỗi ảnh và 16 MiB tổng byte ảnh. Tái dùng ảnh trùng đường dẫn. Ảnh thiếu, lỗi hoặc vượt giới hạn được báo riêng và phần chữ vẫn xem được.
- Khi mục lục đã đọc được và toàn bộ phần còn lại khớp đúng thứ tự nhóm/chương, cho phép một trang `toc.xhtml` đứng trước nhóm đầu tiên. Trang tiêu đề của từng truyện vẫn nhập vào chương 1. Tệp nguồn giữ nguyên byte và SHA.
- Đối chiếu cách [Foliate JS tải tài nguyên khi cần và lưu URL tạm](https://github.com/johnfactotum/foliate-js/blob/main/epub.js) với cách [yauzl kiểm kích thước thực khi đọc từng mục](https://github.com/thejoshwolfe/yauzl#openpath-options-callback). Giảm dung lượng gửi lên là bước riêng nếu cần thêm bản nhẹ. Có thể tham khảo [FontTools để subset font và xuất WOFF2](https://fonttools.readthedocs.io/en/latest/subset/) và [Squoosh để đổi kích cỡ và nén ảnh](https://github.com/GoogleChromeLabs/squoosh). Chưa tạo bản nhẹ tự động hoặc đo tỷ lệ nén ảnh.
- Đọc tại chỗ tệp người dùng chỉ định. Bộ đọc ZIP mở được 80 mục và kiểm CRC thành công cho font 21.996.848 byte. Dữ liệu nén của font là 12.003.128 byte. Đây là kiểm tra đọc ZIP, chưa phải nhập EPUB thật.
- Build cuối đạt. ZIP unit 11/11, Edge E2E tổng hợp 2/2. Ca mới xác nhận nhận diện nhóm có trang TOC đầu, giữ chữ khi thiếu ảnh, ghép trang tiêu đề vào chương đầu và giữ SHA nguồn. Rà soát độc lập bằng Sol. Unit toàn repo 2.809 đạt, 44 lỗi, 7 bỏ qua. So với log `reuse-full.log`, có một ca đồng bộ nguồn qua Edge mới timeout, chạy riêng đạt sau 16 giây.
- Pages `609e2209`, thay `4be12cdf`. HTML và hai asset canonical khớp bản build. Edge production tổng hợp 1/1 với API Kho chung được giả lập. Bản phát hành dùng toàn bộ `dist` của checkout hiện tại.

- Tệp mẫu tổng hợp trước đó xác nhận cắt theo fragment, giữ nội dung giữa các chương, giữ CSS, hai truyện trong Album và SHA nguồn chính xác. Thay đổi hiện tại bổ sung lập kế hoạch cho EPUB mục lục phẳng và dự phòng spine khi không có mục lục.
- EPUB được người dùng chỉ định được mở chỉ để xem trước. App nhận diện 38 truyện và 173 mục chương trong NCX. Có 8 mục chương đi qua ranh giới tệp HTML, nên bản nhập có 181 chương bố cục để giữ đủ thứ tự spine và tài nguyên. Tổng quan xem trước tính theo số chương bố cục.
- Bản gốc: build đạt; E2E anthology tổng hợp và xem trước EPUB thật đạt 2/2 trên build; production E2E tổng hợp đạt 1/1 với API giả lập. Pages production `53d634fa`, rollback `9527e82b`. Chưa nhập 38 truyện thật vào thư viện người dùng.
- Mở rộng hiện tại: nhận diện tên file `page_N_M`, dùng TOC đặt tên, ghép `titlepage_N` vào chương đầu; fallback spine nếu TOC/anchor không đọc được. Build đạt. Pages production `4be12cdf`, thay `e3ea6198`; HTML canonical cùng JS/CSS HTTP 200 và khớp `dist` theo SHA-256. Chưa chạy nhập EPUB thực với cấu trúc này. Deploy dùng toàn bộ `dist` từ working tree có nhiều thay đổi, không chỉ riêng EPUB.
