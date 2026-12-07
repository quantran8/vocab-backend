# Đánh giá nút thắt khi mở rộng

**Trạng thái:** đánh giá ngày 2026-12-07, đối chiếu với code. Cột "Trạng thái" cập nhật khi xử lý xong từng mục.

## 1. Nguyên tắc đánh giá

Node.js không phải nút thắt đầu tiên; Postgres mới là. Gần như mọi truy vấn lọc theo `user_id` và có index bắt đầu bằng `user_id`, nên **tổng số dòng của một bảng không làm request chậm**. Thứ làm chậm là:

1. **Dữ liệu của một người dùng tăng theo thời gian dùng**: người học 3 năm chậm hơn người mới.
2. **Truy vấn quét cả catalog hoặc cả bảng**, không lọc theo user, nhất là khi chạy trong mọi session hoặc mỗi vài giây.
3. **Thời gian giữ connection**: một Postgres và một pool chung cho API lẫn cron.

Quy tắc "không N+1" (`CLAUDE.md`) giữ số query cố định, nhưng không giữ chi phí từng câu. `test/api.test.ts` chỉ đếm query nên không bắt được câu nặng dần.

## 2. Các mục

Mức: **Cao** = cần sửa trước khi tăng tải; **Vừa** = sửa khi có số đo; **Thấp** = chấp nhận hiện tại.

| # | Thành phần | Mức | Phát hiện | Hướng xử lý | Trạng thái |
|---|---|---|---|---|---|
| 1 | `session-planner`: distractor | Cao | `distractorPool` sắp xếp ngẫu nhiên **mọi** publication curated của một locale và đọc `snapshot` từng dòng; chạy ở mọi session và placement | Chọn ngẫu nhiên trên bảng nhỏ trước, chỉ đọc `snapshot` cho các dòng được chọn | Xong |
| 2 | `learning-history`, journey, year-review | Cao | Tính lại toàn bộ lịch sử mỗi request: `tripDaysCte` chạy subquery cho từng session, `goalWeeksCte` đếm lại `sess` cho từng tuần (số tuần × số session) | Cộng dồn theo ngày (giống `user_effort_days`) hoặc cache; cần benchmark với user nặng trước | Chưa làm |
| 3 | `session-planner`: ôn tập | Vừa | Câu lấy từ đến hạn tính `power(...)` và `reviewableSql` cho mọi dòng đến hạn rồi mới sort; người quay lại sau thời gian dài có hàng nghìn dòng | Giới hạn số ứng viên trước khi sort; cần benchmark | Chưa làm |
| 4 | `session-planner`: R/C/B, expansion | Vừa | `knownWordsSql`, `expansionPoolSql`, `backlogSql` gom toàn bộ progress của user mỗi lần lập plan. Bị chặn trên bởi kích thước catalog | Theo dõi bằng benchmark | Chưa làm |
| 5 | `session-commit` | Thấp | Khóa theo từng user (`app_user FOR UPDATE`), có `statement_timeout`; user khác nhau không chặn nhau. Chi phí thật là câu đọc lớn trong transaction giữ connection | Theo dõi thời gian commit | Chấp nhận |
| 6 | `user_meaning_progress` | Thấp | PK `(user_id, meaning_id)`, index theo user; mỗi user bị chặn bởi catalog | Không cần | Chấp nhận |
| 7 | `learning_sessions` | Vừa | `plan`/`raw_events` đã được cron dọn, nhưng câu dọn **quét cả bảng mỗi giờ** vì không có index cho các dòng chưa dọn. `result`, `commit_response`, `scope_snapshot` giữ mãi | Partial index chỉ chứa các dòng còn `plan` (nhỏ, tự co lại sau khi dọn) | Xong |
| 8 | `memory_observations` | Thấp | Tăng mãi, nhưng truy vấn đi theo PK `session_id` hoặc index `(user, meaning, observed_at)`. Vấn đề dung lượng, chưa phải tốc độ | Retention hoặc partition khi dung lượng thành vấn đề | Chấp nhận |
| 9 | `ranking` | Thấp | Partial index cho bảng xếp hạng, đếm hạng có `LIMIT`, histogram do cron tính, snapshot khi chốt tuần | Không cần | Chấp nhận |
| 10 | Worker custom words: retry | Cao | Backoff chỉ nằm trong RAM, mất khi restart; không giới hạn số lần thử, nên job lỗi vĩnh viễn gọi provider (tốn tiền) mãi. Tạo audio không có backoff | Lưu lần lỗi vào DB (`job_failures`), backoff mũ, dừng sau số lần tối đa | Xong |
| 11 | Worker custom words: throughput | Vừa | Dịch và tạo audio dùng chung một cờ `running`, nên job chậm của bên này chặn bên kia. Mỗi lần chạy xử lý một job | Tách cờ theo từng cron. Xử lý theo lô: chưa làm, chờ số đo backlog | Xong một phần |
| 12 | Worker custom words: truy vấn tìm job | Vừa | `nextUntranslated`, `nextStaleSnapshot`, `nextMissingAudio` quét và `ORDER BY random()` mỗi 10 giây/1 phút kể cả khi rỗng | Bỏ danh sách chặn gửi từ RAM (đã thay bằng mục 10). Bảng hàng đợi riêng: khi số topic cá nhân lớn | Xong một phần |
| 13 | Cron dọn dẹp mỗi giờ | Vừa | `cleanup()` chạy 8 bước nối tiếp; bước đầu lỗi thì các bước sau bị bỏ tới giờ sau | Chạy từng bước độc lập, ghi log bước lỗi | Xong |
| 14 | `reconcile` lúc 3h | Vừa | Quét toàn bộ `learning_point_awards` từ trước tới nay và `FULL JOIN` với các bảng tổng; chậm dần theo thời gian | Chỉ đối chiếu user có award mới, kèm một lần đối chiếu đầy đủ định kỳ | Chưa làm |
| 15 | Phân phối cron | Thấp (hiện tại) | Cron chạy trong process API, không giành quyền xử lý job; 2 instance cùng bật `ENABLE_CRON` sẽ chạy trùng và gọi provider hai lần | Hiện chỉ bật `ENABLE_CRON` trên một instance. Khi mở rộng: tách process worker, giành job bằng `FOR UPDATE SKIP LOCKED` | Quy ước vận hành |
| 16 | Connection pool | Vừa | API và cron dùng chung pool; transaction commit dài làm giảm số request song song | Theo dõi trên Supabase (`pg_stat_statements`, số connection) | Chưa làm |

## 3. Cách kiểm chứng

Trước khi làm các mục 2, 3, 4 và 14: seed một user nặng (khoảng 5k Meaning đã học, 2k session, 3 năm) cùng một catalog vài chục nghìn Meaning, chạy `EXPLAIN (ANALYZE, BUFFERS)` cho planner, commit, history và year-review. Trên Supabase, bật `pg_stat_statements` để xếp hạng câu tốn thời gian nhất.

## 4. Ghi chú thiết kế các mục đã làm

**Mục 1.** Truy vấn con chỉ đọc `active_meaning_publications` và `meaning_localizations` (bảng hẹp), sort ngẫu nhiên lấy `limit` dòng, rồi mới join `meaning_publications` để lấy `snapshot`. Kết quả giữ nguyên nghĩa: vẫn chỉ nội dung curated của locale, vẫn ngẫu nhiên đều.

**Mục 7.** Hai partial index với điều kiện `plan IS NOT NULL`: một cho nhánh committed (`committed_at`), một cho nhánh expired (`expires_at`). Dòng nào đã dọn sẽ rời index, nên index chỉ chứa khoảng 30 ngày gần nhất (`POLICY.session.retentionHours`). `EXPLAIN` xác nhận câu dọn dùng `BitmapOr` trên cả hai index. Truy vấn con lấy session cần xoá receipt cũng lọc `plan IS NOT NULL` để dùng index; session đã dọn thì receipt đã bị xoá cùng lúc nên kết quả không đổi.

**Mục 10.** Bảng `job_failures(kind, job_key)` lưu `attempts`, `next_attempt_at`, `last_error`. Thành công thì xoá dòng. Lỗi thì tăng `attempts` và hẹn `next_attempt_at` theo backoff mũ (`POLICY.customWords.jobRetry`). Đủ `maxAttempts` thì job dừng hẳn cho tới khi có người xoá dòng; hiện chưa có màn admin, phải xoá tay trong DB (`DELETE FROM job_failures WHERE ...`), và nâng `maxAttempts` cũng mở lại các job đã dừng. Dòng của một Meaning bị xoá không tự mất; số dòng bị chặn bởi số job lỗi nên không cần dọn ngay.

**Mục 11, 13.** Mỗi cron của worker có cờ `running` riêng. `cleanup()` bọc từng bước, bước lỗi được ghi log và thử lại ở giờ sau.

**Mục 15.** Không dùng advisory lock theo session: kết nối đi qua pooler của Supabase, khoá theo session sẽ rò sang connection khác.
