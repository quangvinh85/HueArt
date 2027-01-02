# HueArt — NHIẾP ẢNH NGHỆ THUẬT HUẾ

## Chỉnh giá ảnh admin tải lên qua Vercel

`server/libraryPricingGateway.ts` xử lý `/api/admin/library-prices/submission-:uuid` cho ảnh có `source=admin` được backend xác nhận. Cả admin và sub-admin dùng session cũ, cần cùng Origin và đã đổi mật khẩu tạm. Tác phẩm contributor giữ đường lưu hiện có; ảnh gốc tĩnh vẫn cần cập nhật Worker như bản chuẩn bị ở PR #16.

Giá được PATCH trực tiếp vào `artwork_submissions.admin_pricing_json` trên backend cũ, nên catalogue và checkout đọc cùng giá; không phủ giá riêng ở frontend, đổi ảnh, tạo bản sao tác phẩm hay sửa đơn cũ. Bootstrap chỉ dùng CAS phiên bản 1 và ghi chú khởi tạo cố định `Thêm trực tiếp từ thư viện admin`, đúng hợp đồng upload cũ. Không thử đoán phiên bản tiếp theo hoặc ghi đè ghi chú chưa biết. Sau mỗi phản hồi đã xác nhận, phiên bản được lưu trong Blob private hiện có tại `hueart-library-pricing/<hash-backend-url>/<uuid>.json`, dùng chung cho các deployment kết nối cùng database. Vì vậy chỉnh giá trên Preview cũng sửa dữ liệu thật nếu dùng cùng backend.

Intent được lưu trước khi gửi và có nonce riêng cho từng request; chỉ chủ intent được gửi đúng một lần. Bản ghi dùng CAS/strong ETag. Biên nhận HMAC có hiệu lực 7 ngày chỉ sửa đồng bộ phiên bản đã được backend xác nhận, không gửi lại PATCH, không thay cho xác thực admin và không hạ phiên bản. Trình duyệt giữ riêng từng biên nhận theo ảnh/phiên bản/lần lưu để tránh mất biên nhận giữa các tab. Sao lưu cần gồm namespace Blob này và backend hiện có.

Nếu backend mất phản hồi hoặc bản ghi đã bị chỉnh ngoài đường lưu này, hệ thống dừng ghi thay vì suy luận thành công từ giá trùng hoặc đoán phiên bản. Khôi phục trường hợp đó cần đối chiếu bản ghi backend có thẩm quyền. Ảnh admin mới tải lên và ảnh chưa từng được sửa qua đường khác không cần khôi phục quyền triển khai Sites để dùng tính năng này.

Cửa hàng ảnh Việt / Anh / Pháp, đặt hàng trực tiếp, gửi tác phẩm và trang quản lý `/admin`. Mỗi ảnh có ba lựa chọn: file + thỏa thuận chuyển quyền tác giả, file lớn và bản in 40 × 60 cm có khung (vận chuyển báo riêng). Giá mặc định lần lượt là 10 / 5 / 7 USD; tác phẩm cộng tác dùng giá riêng do tác giả đề xuất và admin chốt khi duyệt.

## Deploy từ GitHub lên Vercel

Repo có sẵn `vercel.json` và API Node tại `api/backend.ts`. Không chỉ deploy trang tĩnh: API Vercel kết nối backend đang lưu đơn và ảnh trên Sites (Cloudflare D1/R2). Cách này giữ nguyên dữ liệu và ảnh đã duyệt. Backend Sites phải tiếp tục hoạt động.

1. Import repo vào project Vercel; dùng Node.js 24, không đặt Root Directory thành `src`.
2. Giữ các lệnh trong `vercel.json`: `npm ci`, `npm run build:vercel`, output `dist`.
3. Cấu hình ba biến **chỉ phía máy chủ**, cho cả Production và Preview:

| Biến | Nội dung |
| --- | --- |
| `HUEART_BACKEND_URL` | Origin HTTPS của backend Sites, không có đường dẫn phụ. |
| `HUEART_BACKEND_SERVICE_TOKEN` | Credential service-access do Sites cấp cho backend riêng tư. |
| `HUEART_BACKEND_BRIDGE_TOKEN` | Khóa server-to-server khớp `VERCEL_BRIDGE_TOKEN` trong backend Sites. |

Không thêm tiền tố `VITE_` cho các credential này. Không đưa credential hoặc mật khẩu vào GitHub. Không ghi đè các biến đăng nhập backend bằng giá trị mẫu.

Có thể thêm `HUEART_PUBLIC_HOSTS` để giới hạn API vào danh sách hostname được chỉ định, phân cách bằng dấu phẩy, không có `https://`. Nếu không đặt biến này, API hoạt động trên các domain được gán cho project Vercel.

4. Deploy, rồi kiểm tra:
   - `/api/health`: JSON `ok: true`, `database: true`, `uploads: true`.
   - `/admin`: form đăng nhập, không chuyển về cửa hàng.
   - Đăng nhập đúng → xem được đơn và tác phẩm. Sai mật khẩu → bị từ chối.
   - Đăng xuất → các API quản trị bị từ chối.
   - Tác phẩm “Đã chấp nhận” xuất hiện trong cửa hàng và đặt mua được.

Trên Vercel, admin dùng username/mật khẩu đã cấu hình tại backend. Trên Sites, trang admin vẫn yêu cầu cả danh tính chủ Site và mật khẩu. Cookie phiên là HttpOnly/Secure; phiên chỉ được lưu dạng băm ở máy chủ.

Ảnh gửi mới từ Vercel giới hạn **3 MB** để phù hợp giới hạn request của Vercel Functions. Bản Sites nhận tối đa 8 MB. Ảnh đã lưu được đọc trực tiếp từ kho R2 qua API có kiểm tra trạng thái duyệt. Các API được stream, không lưu đơn hay ảnh trong filesystem tạm của Vercel.

## Phát triển và kiểm tra

```sh
npm ci
npm run check
npm test
npm run build:vercel
```

`npm test` kiểm tra backend SQLite, phiên đăng nhập, duyệt / xuất bản tác phẩm, ba lựa chọn mua, ngôn ngữ và kết nối API Vercel → backend. Test dùng dữ liệu giả cục bộ; không gửi đơn thật hoặc dùng credential production.

`npm run dev` chạy giao diện Vite. Để thử API Vercel cục bộ, dùng môi trường Vercel với các biến trên; không dùng SQLite trong `/tmp` làm cơ sở dữ liệu production.

## Backend và quản trị

- `server/worker.ts`: API chạy trên Sites / Cloudflare Workers.
- `server/vercelProxy.ts`: cầu nối API chỉ chạy phía máy chủ Vercel, kiểm tra Origin và chỉ cho phép các đường dẫn HueArt.
- `server/adminAuth.ts`: kiểm tra mật khẩu PBKDF2, phiên, giới hạn đăng nhập sai.
- `db/schema.ts`, `drizzle/`: schema và migrations D1. Không sửa migration đã áp dụng.
- `src/shop/`: cửa hàng, gửi tác phẩm và quản lý đơn.

Backend hiện có được triển khai bằng workflow Sites, không bằng `vercel deploy`. `npm run build:hosted` tạo artifact Worker riêng. Mật khẩu và credential lưu trong biến bí mật của hosting, không nằm trong mã giao diện.

Xem [chi tiết quản lý đơn](docs-order-management.md). Website chưa có cổng thanh toán tự động; quản trị viên xác nhận tiền và giao ảnh sau khi liên hệ khách.

GitHub Actions còn đóng gói API bằng builder Vercel chính thức và chạy thử function sau biên dịch để phát hiện lỗi import chỉ xuất hiện trong môi trường serverless.

## Quản lý thư viện ảnh

Trong `/admin`, tab **Thư viện ảnh** liệt kê cả ảnh có sẵn lẫn tác phẩm gửi lên đã được duyệt. Có tìm kiếm, bộ lọc và phân trang 12 ảnh. Admin sửa tên / địa điểm / câu chuyện theo ba ngôn ngữ, tác giả và bộ sưu tập; ẩn/hiện; chuyển ảnh vào thùng rác và khôi phục. Tác phẩm chưa được duyệt vẫn nằm ở tab **Tác phẩm gửi đến**. Ẩn/xóa chặn đơn mới và bỏ ảnh khỏi cửa hàng; đơn cũ giữ nguyên thông tin lúc đặt. Ảnh trong thùng rác chưa bị xóa vĩnh viễn khỏi kho.

Mỗi lần build tạo WebP 160/480/960/1440 px từ ảnh có sẵn, giữ file gốc nguyên vẹn. Admin dùng ảnh nhỏ 160 px, cửa hàng dùng `srcset` theo kích thước màn hình, chỉ tải ảnh gần màn hình và chỉ dựng thêm ảnh khi bấm “Xem thêm ảnh”. Vercel Image Optimization xử lý ảnh gửi lên đã duyệt; chỉ cho phép đường dẫn ảnh công khai của HueArt, không dùng trình tối ưu công khai cho ảnh quản trị riêng tư. Xem trước ảnh đã ẩn hoặc chưa duyệt chỉ tải khi mở chi tiết. Cache ảnh đã tối ưu trên Vercel có thể còn tối đa 60 giây sau khi ẩn; danh mục và đặt hàng kiểm tra trạng thái hiện tại trên máy chủ.

## Thanh toán và USD/VND

Vào `/admin` → **Cài đặt thanh toán** để nhập ngân hàng (BIN), số tài khoản, tên chủ tài khoản và bật chuyển khoản/VietQR. Không dùng tài khoản mẫu hoặc tài khoản cũ trong các component không còn hoạt động. Trước khi admin cấu hình, cửa hàng vẫn nhận đơn liên hệ thanh toán sau và COD cho đơn có bản in.

Giá bán tiếp tục được tính bằng USD; giao diện có giá VND nhỏ hơn, mặc định **1 USD = 26.000 VND**. Tỷ giá và tài khoản nhận tiền được lưu theo đơn. Thay đổi cài đặt áp dụng cho đơn mới; không thay đổi số tiền và tài khoản đã chỉ định cho đơn trước đó. Với đơn cũ chưa từng có thông tin ngân hàng, thông tin hiện tại được dùng khi khách bắt đầu thanh toán.

Sau khi lưu đơn, khách có thể quét VietQR (tạo ngay trong trình duyệt, không gửi dữ liệu sang dịch vụ tạo ảnh QR), chuyển khoản hoặc chờ người bán liên hệ. QR chứa đúng số tiền VND và mã đơn. Đơn in chưa có phí vận chuyển có thể trả trước tiền ảnh; phần vận chuyển được chốt và thu sau. Đơn chuyển quyền tác giả chỉ mở hướng dẫn chuyển khoản sau khi admin xác nhận thỏa thuận bằng văn bản.

Nút **Thông báo tôi đã chuyển khoản** chỉ tạo trạng thái **Khách báo đã chuyển · Chờ xác minh**, không tự đánh dấu đã nhận tiền. Admin đối chiếu tài khoản hoặc tiền COD, nhập số tiền thực nhận và chọn **Đã nhận một phần** hoặc **Đã thanh toán**. Lịch sử giữ các lần báo chuyển và xác nhận. Website chưa kết nối webhook ngân hàng để đối soát tự động.

Biên nhận có liên kết riêng chứa khóa ngẫu nhiên trong URL fragment (không gửi trong URL HTTP). API yêu cầu khóa qua header `X-HueArt-Checkout-Key`, không trả thông tin cá nhân khách; quyền xem/sửa danh sách đơn vẫn chỉ thuộc admin. Không công khai liên kết biên nhận của khách.

## Nút chat Zalo / Messenger

Vào `/admin` → **Cài đặt chat** để nhập số Zalo và link Facebook/Messenger (hoặc ID/username trang), bật từng kênh và lưu. Hỗ trợ số Việt Nam dạng `0…` / `+84…`; link Facebook được chuyển về `https://m.me/...`. Chưa cấu hình thì kênh tương ứng không xuất hiện, không dùng tài khoản mẫu.

Nút nổi nằm ở góc phải dưới, mở trang chat hoặc ứng dụng qua liên kết HTTPS khi khách bấm. Hiệu ứng pulse tắt khi thiết bị bật giảm chuyển động. Nút tạm ẩn khi mở giỏ hàng, thanh toán hoặc hộp thoại; không tải SDK Facebook/Zalo bên ngoài. Cài đặt lưu ở khóa `contact` trong bảng `shop_settings`, độc lập với thanh toán. Phần đầu trang chỉ hiển thị USD; các vị trí giá khác vẫn hiển thị USD/VND.

## Admin thêm ảnh trực tiếp

Trong `/admin` → **Thư viện ảnh** → **Thêm ảnh**, chọn JPG/PNG/WebP, nhập tên và tác giả, chọn bộ sưu tập rồi lưu. Không cần nhập số điện thoại hay gửi qua luồng cộng tác viên. Mặc định ảnh hiển thị trên cửa hàng ngay sau khi lưu; bỏ chọn **Hiển thị trên cửa hàng sau khi lưu** để giữ ảnh ẩn. Ảnh đã thêm tiếp tục dùng các chức năng sửa, ẩn/hiện và thùng rác của thư viện.

Upload yêu cầu phiên admin và Origin hợp lệ. File gốc được lưu trong R2; trạng thái ẩn được thiết lập trước khi đưa ảnh vào danh mục để tránh xuất bản thoáng qua. Yêu cầu gửi lại cùng nội dung và khóa không tạo ảnh trùng. Gửi tác phẩm từ cửa hàng vẫn ở trạng thái chờ duyệt, không thể tự xuất bản bằng cách thêm cờ admin trong dữ liệu.

Vercel Production và Preview cần biến build **`NODEJS_HELPERS=0`** để Node adapter đọc được nguyên vẹn multipart/file bytes. Adapter tự xử lý JSON và giới hạn dung lượng. Giới hạn upload từ Vercel vẫn là 3 MB mỗi ảnh; trên Sites là 8 MB. Không commit credential; `NODEJS_HELPERS` chỉ là cấu hình không bí mật.

## Phí cộng tác viên gửi ảnh

Popup **Gửi tác phẩm** công bố **tác giả nhận 70% doanh thu, phí quản lý website 30%**, phiên bản `2026-11-29-v3`. Bỏ phân bổ 10% cho quỹ và 10% quản trị trong điều kiện mới. Người gửi xác nhận riêng với quyền gửi ảnh; API cố định tỷ lệ từ server, không tin tỷ lệ hoặc thời điểm do client gửi. Hồ sơ cũ giữ nguyên tỷ lệ đã chấp nhận.

Trong hồ sơ **Tác phẩm gửi đến**, admin xem được tỷ lệ và thời điểm xác nhận. Hồ sơ cũ không bị tự đánh dấu đã đồng ý; ảnh admin tải trực tiếp có nguồn `admin` và không đi qua chương trình phí cộng tác viên. Phần này công bố/lưu thỏa thuận, không tự chuyển tiền hay chi trả doanh thu.

### Storefront counters and Zalo order notifications

The footer counters start at 1,000,000 visits, 1,000 photos sold and 100 contributed works. Visits count one UUID per browser tab session (no IP or personal information is stored); repeat requests with that UUID do not increment again. Sales add quantities from paid, non-cancelled orders. Contributions add accepted contributor uploads, excluding direct admin uploads. These figures include the requested starting offsets.

In **Admin → Cài đặt chat → Thông báo đơn hàng qua Zalo**, create a bot in Zalo Bot Manager, save its Bot Token, send the bot a private message from the admin’s personal Zalo and use **Nhận tài khoản Zalo** to fill the recipient ID. Save, send a test, verify the correct account received it, then enable notifications and save. A phone number configured for the public chat button cannot send automated messages by itself. The account owner must complete bot creation in Zalo; no production token or recipient is prefilled.

Bot Tokens are encrypted in D1 using AES-GCM and a purpose-specific key derived from the existing server-only `VERCEL_BRIDGE_TOKEN`. Keep that secret stable or re-enter the Bot Token after rotation. Admin API responses only expose `tokenConfigured`, never the token or ciphertext. No token is stored in localStorage or sent to storefront visitors.

Successful checkouts create a durable notification record, then send in the Worker background (`waitUntil`). Messages include the customer’s contact information, address, note, all line items, USD/VND prices, shipping, total, payment method and current payment status. Long orders are split within Zalo’s 2,000-character limit. Concurrent/repeated checkout requests do not resend successful notifications. Zalo failures do not invalidate orders; recent delivery status and manual retry are available in admin. Before retrying a failed/unknown delivery, check Zalo: an upstream timeout can occur after receipt. Retry resumes after confirmed chunks. Interrupted sending jobs can be retried after 10 minutes. Messages are not sent until the owner configures and enables the bot.

Official Bot API documentation: https://bot.zapps.me/docs/apis/sendMessage/

### Giá tác phẩm cộng tác

Biểu mẫu Gửi tác phẩm có ba ô giá USD riêng, tự hiển thị VND theo tỷ giá mới nhất trong Cài đặt thanh toán. Giá từ 0,01 đến 10.000 USD, tối đa hai chữ số thập phân. Tỷ giá phải tải thành công trước khi gửi; có nút thử lại khi mất kết nối.

Admin → Tác phẩm gửi đến → Xem hồ sơ hiển thị giá tác giả đề xuất và ba ô **Giá bán admin chốt**. Admin có thể chỉnh giá, lưu lúc đang xem xét, hoặc chọn Đã chấp nhận và lưu để công khai giá đã chốt trong cùng một cập nhật có kiểm tra phiên bản. Giá gốc tác giả đề xuất được giữ riêng trong pricing_json; admin_pricing_json lưu giá bán đã chốt.

Cửa hàng, lựa chọn mua, giỏ hàng và máy chủ đặt hàng cùng dùng giá đã chốt. Máy chủ không tin giá do khách gửi. Giá và tỷ giá của đơn đã tạo được lưu cố định. Ảnh/hồ sơ cũ không có giá riêng tiếp tục dùng giá mặc định 10 / 5 / 7 USD. Ba thẻ giới thiệu cách mua không hiển thị giá.

### Original files and browser security

Public catalogue entries and client bundles contain preview URLs only. The Vercel photo-quality adapter creates 960/1920-pixel watermarked JPEG derivatives directly from the unchanged original, using Lanczos resizing, quality 90 and 4:4:4 chroma. The static catalogue has verified-source preview-v3 assets; uploaded derivatives stay in the existing private Blob store. Each uploaded preview request rechecks publication/visibility with the legacy backend before reading that store and uses no-store caching. Legacy watermarked previews remain the fallback; public requests never fetch an original. Admin/sub-admin can rebuild previews for published uploads in Thư viện ảnh. Missing quality derivatives do not fail a successful upload. Originals remain private in R2, with paid, expiring download authorization unchanged. See [photo preview operations](docs/photo-previews.md).

After admin-confirmed full payment, the customer uses their secret checkout key to request 10-minute signed links. The file endpoint checks the signature, expiry, purchased item, current payment/cancellation state and written copyright confirmation on every request. Print-only orders grant no digital originals. Downloads use `private, no-store`, attachment disposition and no referrer. Stored previews and originals have separate keys.

Production HTML/API responses use a CSP without inline/eval JavaScript, plus `nosniff`, referrer and permissions policies. Vercel blocks framing with `frame-ancestors 'none'` and `X-Frame-Options: DENY`. The Sites preview explicitly permits only itself and ChatGPT hosts as frame ancestors so its trusted preview remains usable.

The one-off private-media migration has completed: 12 catalogue originals were checksum-verified in private R2 and four existing contributions received safe previews. Its temporary credentials are revoked and migration endpoints removed. Existing public Git history and previously downloaded files cannot be retroactively made secret; review repository visibility separately.

### Request limits, storage and admin 2FA

Order requests are limited to 30 attempts per 15 minutes and 10 successful creations per requester; contributions allow 20 attempts and five new works per hour. JSON bodies are limited to 32 KB; multipart uploads are streamed with a 10 MB hard limit (original file at most 8 MB). Atomic storage reservations enforce a default 2048 MB global media budget, configurable with the optional backend environment variable `MAX_MEDIA_STORAGE_MB` (32–100000). Legacy rows count conservatively at 10 MB each; failed cleanup reservations remain counted until reviewed.

Admin sessions expire after eight hours, are stored hashed, and use Secure/HttpOnly cookies (SameSite=Lax on Vercel; partitioned SameSite=None only for trusted Sites embedding). Password attempts are atomically limited to five per 15 minutes per requester. Optional TOTP 2FA is available in **Admin → Bảo mật**: the owner enrolls an authenticator, confirms its code and stores ten one-use recovery codes. Enrollment/disable require the current password; disabling also requires a fresh second factor. Secrets are AES-GCM encrypted with a purpose-derived backend key; recovery codes are hashed. Enabling/disabling invalidates other sessions. 2FA is not automatically activated for the owner.

### Sub-admin and storefront presentation

The original environment-backed owner retains the `admin` role. An optional `SUB_ADMIN_USERNAME` plus a secret PBKDF2 `SUB_ADMIN_PASSWORD_HASH` provision one fixed sub-admin account on its first login. The account is stored in `staff_accounts`; later password changes and disabled status are never overwritten by those bootstrap variables. Credentials are server-only; session cookies contain opaque random tokens. The sub-admin must change the temporary password (12–128 characters) before accessing management APIs. Password changes revoke all prior sessions for that account. Disabled accounts and changed password hashes invalidate sessions immediately.

Sub-admin cannot read or write `/api/admin/payment-settings` or `/api/admin/security/*`; navigation also hides those sections. All other current management sections remain available, including order payment reconciliation as part of order management. The sub-admin can change its own password from the header without access to owner security settings. The login 2FA input only appears when the entered owner username has 2FA enabled.

Both roles can edit **Giao diện cửa hàng**: the localized eyebrow/tagline and a background selected from currently public catalogue images. Add new photographs in **Thư viện ảnh**, then select one as the background. Public settings use a separate read-only API. Hidden/deleted images cannot be newly selected; the storefront falls back to the first public work if the chosen one is withdrawn. Optimized watermarked previews remain the only publicly displayed image files. Settings use optimistic concurrency to prevent one editor silently overwriting another.

### Transfer and VietQR after checkout

Transfer and VietQR receipts immediately show the configured bank account, server-calculated VND amount, order-number reference and scannable QR, including copyright orders awaiting a written agreement. Pending rights confirmation controls copyright-file delivery, rather than hiding payment instructions. Reporting a transfer does not mark the order paid. The bank details remain available for reference after reporting or confirmation; payable QR/forms are removed to avoid duplicate payment. Cancelled orders never expose payment instructions.

### Additional full administrator

The backend supports a separate full administrator without replacing `ADMIN_USERNAME` (vinhhuong119) or `SUB_ADMIN_USERNAME` (Thanhfab). For this installation, configure `ADDITIONAL_ADMIN_USERNAME=quangvinh111285` and a secret `ADDITIONAL_ADMIN_PASSWORD_HASH` on the **Sites Worker backend**. The hash must use the existing `pbkdf2-sha256$100000$<48 hex salt>$<64 hex digest>` format. `node scripts/prepare-additional-admin.mjs` accepts a JSON object containing `username` and `password` on stdin and writes only the hash and username to the ignored `.env.additional-admin` file. Never commit that file or pass a password in shell arguments.

Deploy the updated Sites Worker with these runtime secrets, then deploy the GitHub commit to Vercel. Setting these variables only on Vercel is insufficient: its API forwards authentication to Sites. Do not replace the existing owner/sub-admin credentials or bridge tokens. No database migration is needed. The additional account uses the admin role, including payment settings, and keeps its own 2FA/recovery settings. Enrollment or disabling 2FA revokes only sessions within that security scope. Existing owner/sub-admin security and sessions remain separate. Rotating the additional password hash invalidates that account's sessions; removing both additional variables disables it. Passwords and roles from the browser never determine privileges.

### Thư viện banner cửa hàng trên Vercel

Admin và sub-admin vào **Giao diện cửa hàng → Thư viện ảnh nền cửa hàng** để upload JPG/PNG/WebP tối đa 10 MB, tối thiểu 1600 × 900 px, không quá 40 MP; khuyến nghị ảnh ngang 1920 × 1080 px. Khung cắt cố định 16:9, có zoom/căn ngang/căn dọc và xem trước điện thoại. Trình duyệt xuất JPG 1600 × 900 px tối đa 2 MB. Máy chủ giải mã và ghi lại JPEG để loại bỏ metadata, tạo thêm thumbnail 320 × 180.

Banner độc lập với tác phẩm gửi lên. Upload chỉ thêm ảnh vào thư viện và tự cập nhật danh sách. Admin chọn một banner trong danh sách rồi bấm **Lưu giao diện cửa hàng** để áp dụng lên website; chọn banner khác và lưu để đổi ảnh nền. Các banner trước đó tiếp tục chọn lại được. Có thể quay về ảnh tác phẩm trong phần tùy chọn và mở Thư viện tác phẩm trực tiếp. Banner đã lưu là ảnh công khai, kể cả khi chưa được chọn làm ảnh nền; không tải ảnh riêng tư vào đây.

Bản triển khai này giữ nguyên backend Sites hiện có: đăng nhập, tác phẩm, ảnh gốc, đơn hàng, thanh toán và dữ liệu cũ vẫn được proxy như trước. `server/bannerGateway.ts` chỉ xử lý các API banner và cài đặt giao diện trên Vercel; mỗi yêu cầu quản trị xác minh phiên với `/api/session` của backend cũ. Không cần tài khoản admin mới, Turso hoặc migration dữ liệu cũ. Không ghi vào backend Sites trong luồng banner.

#### Cấu hình và xuất bản

1. Tạo và kết nối một **private Vercel Blob store** với project Vercel. Giữ `BLOB_READ_WRITE_TOKEN` trên máy chủ; không dùng biến `VITE_`, không commit giá trị thật.
2. Đặt `HUEART_BANNERS_ENABLED=true` cho Preview sau khi kho đã kết nối. Giữ nguyên ba biến `HUEART_BACKEND_*` và `NODEJS_HELPERS=0`. Build bằng `npm run build:vercel`; script tạo module Node riêng trước khi build frontend.
3. Kiểm tra đăng nhập admin/sub-admin, upload/crop, lưu, chọn lại và storefront trên Preview. Sau đó bật cờ cho Production và triển khai cùng commit đã kiểm tra.

Namespace được chọn từ `VERCEL_ENV`: `hueart-banners/production/` hoặc `hueart-banners/preview/`; Preview không sửa thư viện Production. Mỗi namespace có manifest riêng lưu danh sách ảnh và cài đặt giao diện. Lần đầu đọc cài đặt lấy giá trị hiện tại từ Sites; lần đầu lưu tạo bản độc lập trong Blob. Sau đó sửa Giao diện cửa hàng qua tên miền Vercel chính; trang admin trực tiếp của Sites vẫn chỉ thấy giá trị cũ.

Kho giữ tối đa 5 banner (ưu tiên ảnh mới nhất, luôn giữ ảnh đang dùng); ảnh cũ bị loại và xóa khỏi Blob sau khi manifest lưu thành công. Ảnh được nén tối đa 500 KB, giới hạn 20 banner mới/giờ cho mỗi tài khoản độc lập với việc xóa ảnh cũ. JPEG lưu trữ là ảnh đã crop, không giữ file gốc trước crop. Manifest cập nhật theo ETag để tránh mất ảnh hoặc ghi đè thay đổi đồng thời; yêu cầu xung đột trả 409 để tải lại. Tất cả thao tác ghi cần phiên quản trị hợp lệ và đúng Origin. Khi backend cũ không xác thực được phiên, không cho ghi banner. URL ảnh công khai chỉ nhận ID đã có trong manifest; không trả URL Blob riêng tư hoặc token.

Hạn mức trong ứng dụng không phải giới hạn hóa đơn Vercel: dung lượng, lượt đọc/ghi, băng thông và Function có thể bị tính phí theo gói tài khoản. Cần kiểm tra gói và chi phí trước khi tạo kho. Không tạo hoặc nâng cấp dịch vụ trả phí tự động.

Tắt cờ sẽ chuyển các route trở lại backend cũ, với giao diện cũ đã được giữ nguyên; banner trong Blob không bị xóa. Sao lưu gồm manifest và các file JPG trong namespace tương ứng. Khi chuyển dịch vụ sau này cần chuyển cả manifest/ảnh và thay lớp đọc/ghi Blob; backend Sites và dữ liệu tác phẩm/đơn hàng không bị ảnh hưởng.

### Thông báo đơn mới qua Zalo

Admin → Cài đặt chat → Thông báo đơn hàng qua Zalo: nhập Bot Token và bấm Kết nối Zalo. Sau khi kiểm tra thành công, dùng tài khoản Zalo nhận đơn nhắn mã xác nhận riêng cho bot, giữ trang admin mở để tự nhận diện, rồi bấm **Bật nhận đơn qua Zalo** khi đã thấy tên nơi nhận. Nút này lưu cấu hình ở trạng thái tắt, gửi tin kiểm tra và bật tự động khi Zalo chấp nhận. Nếu gửi thử/bật thất bại, kết nối đã lưu được giữ lại để thử bật mà không nhập token lại. Xác nhận người nhận một lần; không cần thao tác cho từng đơn.

Kết nối đã có token và người nhận được giữ nguyên (kể cả nhóm đã cấu hình); có thể bật hoặc tạm dừng bằng một nút. Đổi token cần xác nhận lại người nhận. Không tự suy ra người nhận từ số điện thoại hoặc chọn người nhắn bất kỳ. Thông tin khách hàng chỉ gửi tới cuộc trò chuyện đã xác nhận. Lịch sử và nút gửi lại từng đơn nằm trong mục thu gọn; không tự gửi lại đơn cũ.

API Vercel /api/admin/zalo-connect xác minh phiên admin/sub-admin qua backend Sites trước khi gọi Zalo. Token không được ghi log hoặc lưu thêm ở Vercel/Blob. Backend Sites tiếp tục mã hóa/lưu cấu hình, giữ dữ liệu cũ và gửi chi tiết đơn hàng mới bằng hàng đợi hiện có. Không migration dữ liệu hoặc đăng ký dịch vụ trả phí.

Nhận diện cần sự kiện có đúng mã, loại PRIVATE, người gửi không phải bot và thời điểm trong 10 phút. Việc lấy sự kiện chỉ chạy khi admin bấm xác nhận trong lúc thiết lập; không polling xử lý đơn hàng. Bot đang có webhook được giữ nguyên và bị chặn thiết lập để tránh làm hỏng kết nối khác. Giới hạn bốn lần đọc mỗi lượt xác nhận. Bot cần quyền gửi tin và hạn mức tin nhắn phù hợp.

Tài liệu chính thức: https://bot.zapps.me/docs/apis/sendMessage/ ; https://bot.zapps.me/docs/apis/getUpdates/ .

Khi token hợp lệ, trang admin chủ động chờ mã xác nhận trước lúc người dùng nhắn bot: mỗi lần đọc tối đa 5 giây, nghỉ 1 giây, tối đa 24 lượt hoặc khoảng 2 phút rồi dừng. Không lưu token trong trình duyệt; hủy chờ khi đổi bot, đóng thiết lập hoặc rời trang. Mã 408 từ Zalo nghĩa là chưa có sự kiện mới, được trả thành trạng thái pending (202), không phải lỗi kết nối. Lỗi thật chỉ trả mã/diễn giải an toàn, không phản chiếu description hoặc URL chứa token. Polling chỉ dùng trong thiết lập, không dùng để gửi đơn hàng.

### Gửi Zalo trực tiếp trên Vercel

Vercel chặn riêng /api/admin/zalo-notifications và checkout /api/orders qua zaloGateway. Phiên admin/sub-admin vẫn được xác minh với backend Sites. Gửi thử và gửi thông báo dùng API Zalo trực tiếp từ Vercel với timeout 12 giây; không proxy qua đường gửi Sites đang lỗi. Không chuyển ảnh, tài khoản hay đơn hàng khỏi D1/R2 cũ.

Nếu chỉ có kết nối Sites cũ, UI giữ chatId đã xác nhận và yêu cầu nhập lại token một lần (API cũ không xuất token). Token mới và nội dung tin chưa gửi được mã hóa AES-GCM bằng khóa dẫn xuất riêng từ bridge token, lưu trong Blob private hiện có. Không tạo dịch vụ hoặc tài khoản mới. Mỗi môi trường có một file hueart-zalo/preview/notifications.json hoặc hueart-zalo/production/notifications.json; Preview không sửa cấu hình gửi của Production. Sau khi promote Production phải cập nhật kết nối ở môi trường Production.

Bật gửi cần tin thử thành công cho đúng connectionId và đường gửi Sites đã tắt để tránh trùng. Không tự thay đổi cấu hình Sites. Checkout vẫn xác nhận/lưu ở Sites trước; receipt hợp lệ, đơn mới tạo sau lúc bật, trong 15 phút mới được xét gửi. Đơn cũ không tự phát lại. Lấy nhãn sản phẩm từ catalogue; số tiền dùng receipt backend, không tin giá phía trình duyệt. Một tin tóm tắt tối đa 2000 ký tự gồm tối đa 6 lựa chọn và link admin để xem đầy đủ.

Ghi trạng thái sending bằng ETag/CAS trước khi gọi Zalo. Checkout trùng/concurrent không tự gửi thêm; lỗi gửi không làm thất bại hoặc xóa đơn. Lỗi mạng có thể đã được Zalo nhận, nên chỉ retry từng đơn do admin bấm sau khi kiểm tra. Tin thành công xóa payload khách hàng khỏi Blob; lịch sử thành công giữ 30 ngày, lịch sử UI 30 dòng mới nhất; tối đa 100 bản ghi chưa dọn, báo lỗi an toàn nếu đầy. Token, chatId và thông tin khách không được ghi log. Kho Blob không đọc được thì checkout vẫn đi qua backend cũ; cần xem đơn trong admin để đối chiếu các lần không có bản ghi thông báo. Giao dịch gửi bên ngoài không hỗ trợ exactly-once: mất phản hồi hoặc tiến trình dừng sau gửi cần admin đối chiếu.

### Hai tài khoản Zalo nhận đơn

Danh sách tối đa 2 cuộc trò chuyện đã xác nhận, giữ tương thích chatId cũ. HUEART_ZALO_RECIPIENT_PHONES là danh sách nhãn số điện thoại chỉ đọc ở server và trả cho admin đã xác thực; không đặt trong biến VITE_ hoặc bundle công khai. Số điện thoại là nhãn do admin chọn, không phải số được Zalo xác minh qua API. Từng tài khoản dùng mã ngẫu nhiên trong chat riêng để ghép nối. Bot Token đã lưu được giải mã server-side trong endpoint connect để thêm nơi nhận mà không yêu cầu nhập lại token.

Thêm nơi nhận sẽ gửi thử tới tài khoản mới trước khi lưu; nếu thất bại, nơi nhận cũ và trạng thái đang bật vẫn được giữ. Đơn mới gửi tới cả hai, ghi kết quả riêng sau từng tài khoản. Retry bỏ qua tài khoản đã nhận thành công. Giới hạn 2 tài khoản, mỗi tin theo hạn mức Zalo hiện có; không tự nâng cấp gói. Website không kiểm tra trạng thái online của tài khoản nhận; không cần giữ trang admin mở sau khi bật.

### Ghi nhận điều kiện mới trên backend cũ

Vercel revenueGateway xác thực đồng ý phiên bản v3 rồi chuyển ảnh nguyên vẹn tới backend Sites hiện có. Worker Sites đang triển khai vẫn dùng giao thức v2, nên gateway chỉ đổi trường phiên bản giao thức khi chuyển tiếp (`HUEART_BACKEND_REVENUE_VERSION`, mặc định 2026-11-07-v2). Snapshot v2 trong D1 của những lần gửi qua adapter là dữ liệu vận chuyển cũ, **không phải bản ghi tài chính có thẩm quyền** cho điều kiện mới. Không dùng snapshot đó để đối soát/chi trả hồ sơ mới.

Bản ghi có thẩm quyền cho hồ sơ v3 là receipt 70/30, phiên bản và thời điểm đồng ý do server tạo, lưu bất biến trong Blob private hiện có theo reference và hash submissionKey. Không lưu ảnh hoặc thông tin liên hệ vào receipt. Namespace gắn với backendUrl, dùng chung cho Preview/Production vì hai môi trường gửi tới cùng D1; khi chuyển backend sẽ có namespace riêng. Không tạo tài khoản, dịch vụ trả phí, đổi ảnh hay sửa các snapshot lịch sử.

Lần đầu tiếp nhận phiên bản mới ghi mốc kích hoạt trước khi upload; bản ghi tỷ lệ được xác nhận sau khi backend đã lưu ảnh thành công. Nếu lưu receipt lỗi, UI báo chưa hoàn tất và giữ biểu mẫu để gửi lại cùng submissionKey. Các yêu cầu lặp giữ timestamp receipt đầu tiên. Admin Vercel đối chiếu receipt khi đọc/duyệt; hồ sơ mới sau mốc kích hoạt thiếu receipt bị chặn duyệt để tránh dùng nhầm tỷ lệ v2. Trạng thái cũ trước mốc kích hoạt giữ nguyên. Admin nên quản lý hồ sơ mới qua tên miền Vercel chính, vì giao diện Sites trực tiếp chưa đọc các receipt này.

Sao lưu/chuyển dữ liệu phải gồm D1/R2 và namespace hueart-consents tương ứng. Khi nâng cấp Worker Sites lên chính sách v3 cần đặt HUEART_BACKEND_REVENUE_VERSION=2026-11-29-v3 và nhập các receipt có thẩm quyền trước khi dùng riêng D1 để đối soát. Đây là lưu xác nhận thỏa thuận, không tự chuyển tiền hoặc tính hoa hồng thanh toán.


### Revoked staff access

`Thanhfab` is revoked in `server/revokedStaff.ts`. `staffAccess` runs before every Vercel API gateway: new logins are denied; a verified legacy session for this username is refused, its presented token is logged out at the legacy backend, and its cookie is cleared. Identity comes only from the authenticated server-to-server session lookup. An unavailable identity check fails closed. The native Worker applies the same revocation if it is redeployed later.

The legacy Sites database is currently inaccessible to its owner. Its account row and historical login/session records cannot be edited or read through the current connection. Do not report a last-login timestamp without an authoritative record. Vercel WAF must deny `/api/` on obsolete deployment hosts, with only the current guarded production domains and explicitly verified guarded previews permitted. This prevents older deploys from bypassing the revocation. Add a new preview hostname to that rule only after verifying its source contains the revocation. Do not remove the rule or roll back production to a build without the guard.
