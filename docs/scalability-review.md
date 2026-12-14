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
| 2 | `learning-history`, journey, year-review | Vừa | Tính lại toàn bộ lịch sử mỗi request. Đo (§3, JIT tắt): journey `period=all` 74 ms, year-review 48 ms với user 3 năm; `goalWeeksCte` đếm lại `sess` cho từng tuần (158 vòng, khoảng 12 ms) | Hạ từ Cao xuống Vừa sau khi đo. Cộng dồn theo ngày hoặc cache khi lịch sử dài hơn | Chưa làm |
| 3 | `session-planner`: ôn tập | Vừa | Câu lấy từ đến hạn tính `power(...)`, `reviewableSql` và LATERAL tìm topic nguồn cho mọi dòng đến hạn rồi mới sort. Đo: LATERAL chạy 1.500 vòng (khoảng 22 ms); cả plan 73 ms với user nặng, 24 ms với user mới | Sort và `LIMIT` trước, chỉ tìm topic cho các dòng được chọn. Đã đo: câu này 40 → 10 ms (chạy song song với `newTargets`, xem mục 4) | Xong |
| 4 | `session-planner`: R/C/B, expansion | Vừa | `knownWordsSql`, `expansionPoolSql`, `backlogSql` gom toàn bộ progress của user mỗi lần lập plan. Đo: learn-home 88 ms với user nặng (14 ms user mới); `expansionPoolSql` bị tính **hai lần** (`remainingExpansionsSql` và `expansionsReadySql`), mỗi lần khoảng 20 ms | Tính pool một lần (`expansionCountsSql`) rồi đếm hai kiểu; trong `expansionPoolSql`, hai cờ `roadmap`/`topical` từ `EXISTS` theo từng dòng thành `LEFT JOIN` vào hai tập nhỏ tính một lần. Đã đo A/B với pool 1.251 ứng viên (50% từ có Meaning thứ hai): `newTargets` 65 → 36 ms, câu learn-home 72 → 51 ms, plan 80 → 62 ms | Xong |
| 5 | `session-commit` | Thấp | Khóa theo từng user (`app_user FOR UPDATE`), có `statement_timeout`; user khác nhau không chặn nhau. Chi phí thật là câu đọc lớn trong transaction giữ connection | Theo dõi thời gian commit | Chấp nhận |
| 6 | `user_meaning_progress` | Thấp | PK `(user_id, meaning_id)`, index theo user; mỗi user bị chặn bởi catalog | Không cần | Chấp nhận |
| 7 | `learning_sessions` | Vừa | `plan`/`raw_events` đã được cron dọn, nhưng câu dọn **quét cả bảng mỗi giờ** vì không có index cho các dòng chưa dọn. `result`, `commit_response`, `scope_snapshot` giữ mãi | Partial index chỉ chứa các dòng còn `plan` (nhỏ, tự co lại sau khi dọn) | Xong |
| 8 | `memory_observations` | Thấp | Tăng mãi, nhưng truy vấn đi theo PK `session_id` hoặc index `(user, meaning, observed_at)`. Vấn đề dung lượng, chưa phải tốc độ | Retention hoặc partition khi dung lượng thành vấn đề | Chấp nhận |
| 9 | `ranking` | Thấp | Partial index cho bảng xếp hạng, đếm hạng có `LIMIT`, histogram do cron tính, snapshot khi chốt tuần | Không cần | Chấp nhận |
| 10 | Worker custom words: retry | Cao | Backoff chỉ nằm trong RAM, mất khi restart; không giới hạn số lần thử, nên job lỗi vĩnh viễn gọi provider (tốn tiền) mãi. Tạo audio không có backoff | Lưu lần lỗi vào DB (`job_failures`), backoff mũ, dừng sau số lần tối đa | Xong |
| 11 | Worker custom words: throughput | Vừa | Dịch và tạo audio dùng chung một cờ `running`, nên job chậm của bên này chặn bên kia. Mỗi lần chạy xử lý một job | Tách cờ theo từng cron. Xử lý theo lô: chưa làm, chờ số đo backlog | Xong một phần |
| 12 | Worker custom words: truy vấn tìm job | Vừa | `nextUntranslated`, `nextStaleSnapshot`, `nextMissingAudio` quét và `ORDER BY random()` mỗi 10 giây/1 phút kể cả khi rỗng | Bỏ danh sách chặn gửi từ RAM (đã thay bằng mục 10). Bảng hàng đợi riêng: khi số topic cá nhân lớn | Xong một phần |
| 13 | Cron dọn dẹp mỗi giờ | Vừa | `cleanup()` chạy 8 bước nối tiếp; bước đầu lỗi thì các bước sau bị bỏ tới giờ sau | Chạy từng bước độc lập, ghi log bước lỗi | Xong |
| 14 | `reconcile` lúc 3h | Vừa | Quét toàn bộ `learning_point_awards` từ trước tới nay và `FULL JOIN` với các bảng tổng; chậm dần theo thời gian. Đo: 212 ms với ledger 400k dòng, tăng tuyến tính | Chỉ đối chiếu user có award mới, kèm một lần đối chiếu đầy đủ định kỳ | Chưa làm |
| 15 | Phân phối cron | Thấp (hiện tại) | Cron chạy trong process API, không giành quyền xử lý job; 2 instance cùng bật `ENABLE_CRON` sẽ chạy trùng và gọi provider hai lần | Hiện chỉ bật `ENABLE_CRON` trên một instance. Khi mở rộng: tách process worker, giành job bằng `FOR UPDATE SKIP LOCKED` | Quy ước vận hành |
| 16 | Connection pool | Vừa | API và cron dùng chung pool; transaction commit dài làm giảm số request song song | Theo dõi trên Supabase (`pg_stat_statements`, số connection) | Chưa làm |
| 17 | JIT của Postgres | **Cao** | Các câu gộp nhiều CTE có cost ước lượng rất cao (tới khoảng 680k) nên vượt `jit_above_cost`/`jit_optimize_above_cost`/`jit_inline_above_cost`. Postgres tốn gần 1 giây biên dịch LLVM cho một câu chạy 28 ms (journey của user nặng). Plan, learn-home và year-review cũng mất 37–122 ms cho JIT | Tắt JIT cho role hoặc database của API (`ALTER ROLE ... SET jit = off`). Khi launch sẽ chuyển sang Postgres tự host: đã đưa vào checklist ở `DEPLOYMENT.md` | Chờ launch |

## 3. Benchmark

`pnpm bench:db` dựng container riêng `vocab-bench-postgres` (Postgres 17, port 54330, volume `vocab-bench-pgdata`). `pnpm bench` xoá sạch schema của DB đó, chạy migration, seed rồi đo. Script từ chối mọi host không phải local (`bench/global-setup.ts`), và không đọc `.env`, nên không bao giờ chạm Supabase.

Dữ liệu (`bench/seed.ts`; đổi quy mô bằng biến `BENCH_*`): catalog 20k Meaning trong topic (200 từ seed qua admin service, nhân bản bằng SQL thành 100 topic), cộng một Meaning thứ hai ngoài topic cho 50% số từ (`BENCH_SIBLING_SHARE`, xen kẽ common/peripheral) để pool expansion có ứng viên, một user nặng gồm 5k Meaning đã học, 2k session trong 3 năm, 1,5k từ đến hạn và 16k memory observation, một user mới cùng scope, và ledger LP 400k dòng của 2k user khác. Mỗi kịch bản chạy khởi động 1 lần rồi đo 5 lần qua HTTP. Các câu SQL của lần cuối được chạy lại dưới `EXPLAIN ANALYZE`. Báo cáo nằm ở `bench/results/` (không commit), kèm file plan đầy đủ. `BENCH_JIT=off` tắt JIT để so sánh.

Kết quả ngày 2026-12-07, median ms, máy dev:

| Kịch bản | Nặng, JIT bật | Nặng, JIT tắt | Nặng, JIT tắt, sau mục 3–4 | User mới, JIT tắt |
|---|---:|---:|---:|---:|
| `POST /v1/sessions/plan` (daily) | 111 | 73 | 45 | 24 |
| commit | 80 | 47 | 52 | 30 |
| `GET /v1/me/learn-home` | 174 | 88 | 37 | 14 |
| `GET /v1/me/learning-journey?period=all` | 1084 | 74 | 78 | 6 |
| `GET /v1/me/learning-journey?period=month` | 999 | 28 | 30 | 6 |
| `GET /v1/me/journey` | 10 | 9 | 8 | 4 |
| `GET /v1/me/year-review` (không cache) | 183 | 48 | 51 | 8 |
| `GET /v1/me/words/stats` | 15 | 15 | 18 | 4 |
| `distractorPool` (catalog 20k) | 5 | 5 | 6 | — |
| `reconcile` (ledger 400k) | 209 | 212 | 247 | — |
| `cleanup` | 3 | 4 | 4 | — |

Cột "sau mục 3–4" đo trước khi thêm Meaning thứ hai, nên pool expansion rỗng; với pool 1.251 ứng viên, plan khoảng 62 ms và learn-home khoảng 42 ms. Lần đo sau mục 3–4 chậm hơn chung khoảng 10% (máy nhiễu: commit và reconcile không đổi code mà cũng tăng); so sánh nên dựa vào thời gian từng câu trong báo cáo. Kết luận: nút thắt lớn nhất là JIT (mục 17), không phải truy vấn. Tắt JIT xong, request chậm nhất của user 3 năm là learn-home 88 ms; mục 2 hạ xuống mức Vừa. Trên Supabase vẫn nên bật `pg_stat_statements` để đối chiếu với tải thật.

## 4. Ghi chú thiết kế các mục đã làm

**Mục 1.** Truy vấn con chỉ đọc `active_meaning_publications` và `meaning_localizations` (bảng hẹp), sort ngẫu nhiên lấy `limit` dòng, rồi mới join `meaning_publications` để lấy `snapshot`. Từ 2026-12-14: xáo trộn `meanings` trước rồi tra hai bảng kia theo khoá chính tới khi đủ `limit`, nên không còn duyệt cả catalog của locale. Kết quả giữ nguyên nghĩa: vẫn chỉ nội dung curated của locale, vẫn ngẫu nhiên đều.

**Mục 7.** Hai partial index với điều kiện `plan IS NOT NULL`: một cho nhánh committed (`committed_at`), một cho nhánh expired (`expires_at`). Dòng nào đã dọn sẽ rời index, nên index chỉ chứa khoảng 30 ngày gần nhất (`POLICY.session.retentionHours`). `EXPLAIN` xác nhận câu dọn dùng `BitmapOr` trên cả hai index. Truy vấn con lấy session cần xoá receipt cũng lọc `plan IS NOT NULL` để dùng index; session đã dọn thì receipt đã bị xoá cùng lúc nên kết quả không đổi.

**Mục 10.** Bảng `job_failures(kind, job_key)` lưu `attempts`, `next_attempt_at`, `last_error`. Thành công thì xoá dòng. Lỗi thì tăng `attempts` và hẹn `next_attempt_at` theo backoff mũ (`POLICY.customWords.jobRetry`). Đủ `maxAttempts` thì job dừng hẳn cho tới khi có người xoá dòng; hiện chưa có màn admin, phải xoá tay trong DB (`DELETE FROM job_failures WHERE ...`), và nâng `maxAttempts` cũng mở lại các job đã dừng. Dòng của một Meaning bị xoá không tự mất; số dòng bị chặn bởi số job lỗi nên không cần dọn ngay.

**Mục 11, 13.** Mỗi cron của worker có cờ `running` riêng. `cleanup()` bọc từng bước, bước lỗi được ghi log và thử lại ở giờ sau.

**Mục 15.** Không dùng advisory lock theo session: kết nối đi qua pooler của Supabase, khoá theo session sẽ rò sang connection khác.
