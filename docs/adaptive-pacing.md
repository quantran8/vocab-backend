# Điều tiết buổi học theo tốc độ học của từng người

Planner chia một buổi Daily (bao nhiêu từ ôn, bao nhiêu từ mới) theo số đo của chính người học, không theo con số chung. Code: `src/modules/review-load/domain/pace.ts` (ghi nhận và hồ sơ), `session-budget.ts` (chia buổi), tham số `POLICY.pace`.

## Vì sao

Trước đây planner dùng con số chung cho mọi người: một từ ôn 9,3 s, một từ mới 50,8 s, phần ôn tối đa 60% thời lượng. App không biết người học thật sự học nhanh hay chậm, nhớ tốt hay kém, học đều hay học dồn.

Số liệu 12/2026 của hai tài khoản học thật:

| | alan | quan |
| --- | --- | --- |
| Nhịp học | 6 buổi trong 5 ngày (8 từ mới mỗi buổi), rồi nghỉ 8 ngày | 3–5 buổi mỗi ngày, 5 từ mới mỗi buổi |
| Tỉ lệ nhớ khi ôn | khoảng 80% | khoảng 85% |
| Thời gian một từ mới | khoảng 20 s | khoảng 20 s |
| Hệ quả | Quay lại sau 8 ngày: buổi 5 phút gom 19 ôn + 2 mới | Buổi "5 phút" chỉ mất khoảng 2 phút; lịch ôn đang tăng dần |

alan nhớ dưới 80%, tức đang học mới nhanh hơn mức kịp nhớ. App vẫn cho thêm từ mới vì không đo điều đó.

## Nguyên tắc

1. **Không dồn bài tập.** Từ mới chỉ thêm khi năng lực ôn còn dư. Khi nợ ôn vượt sức một buổi, cả phần dư dành cho việc trả nợ, nợ trải ra các buổi sau.
2. **Lượng học đo từ chính người học.** Policy chỉ giữ mục tiêu (tỉ lệ nhớ, phần thời gian cho ôn) và giá trị khởi đầu cho người chưa có dữ liệu.
3. **Ai đặt con số thì con số đó được giữ** (`docs/word-and-meaning.md`). Chế độ Tự chọn giữ số từ mới user đặt; con số bền vững chỉ được dùng khi user bật cân bằng tự động (`autoBalanceNewWords`), và luôn hiện làm gợi ý.
4. Home và planner dùng chung một hàm và cùng đầu vào SQL, giống quy tắc R/C/B (`review-scope.sql.ts`).
5. **Tối thiểu 1 từ mới** khi scope còn từ, kể cả khi đang trả nợ ôn hoặc nhớ kém, để người học không thấy mình đứng yên.

## 1. Ghi nhận

Bảng `user_learning_pace`, mỗi user một dòng, cập nhật bằng một câu UPSERT trong transaction commit của mỗi buổi Daily.

Mỗi buổi tạo một mẫu (`paceSample`, hàm thuần):

| Mẫu | Cách tính |
| --- | --- |
| Thời gian bài | `elapsedMs` lớn nhất của mỗi bài. Bài ghi âm không tính, vì đã có ước tính riêng |
| Chuyển bài | (thời gian buổi − tổng thời gian bài) ÷ (số bài + số thẻ học × `cardTransitionUnits`). Thời gian buổi là `committed_at − issued_at`, chỉ dùng khi hợp lý (≤ `plausibleWall.factor` × tổng thời gian bài + `plausibleWall.slackSeconds`); app có thể xin plan trước khi người học bắt đầu, khi đó dùng giá trị khởi đầu |
| Một từ ôn | Thời gian bài ôn + phần chuyển bài của nó |
| Một từ mới | Thời gian các bài của nó (kể cả `known_check`) + chuyển bài + thẻ học |
| Nhớ khi ôn | Trong các nghĩa được ôn (không tính nghĩa học trong buổi): thành công là `unaided_recall` hoặc `recognition_success` |

Buổi có bài thiếu `elapsedMs` (client cũ) bỏ phần thời gian, chỉ giữ phần nhớ.

Dòng pace giữ **tổng có suy giảm**: trước khi cộng mẫu mới, mọi tổng nhân với `decay`, nên các buổi gần đây nặng ký hơn và số đo đi theo người học khi họ tiến bộ.

Trong cùng câu UPSERT tính lại **lượt ôn trên mỗi từ mới** (`reviews_per_new_word`): với các nghĩa học cách đây 30–120 ngày (không tính "Tôi biết từ này"), đếm số lần ôn trong 30 ngày đầu. Người hay quên thì số này lớn.

Không lưu mà tính lúc đọc: **nhịp học** (số buổi Daily mỗi tuần trong 28 ngày gần nhất, theo múi giờ của user), vì nó giảm dần cả khi user không học.

## 2. Hồ sơ

`paceProfile` trộn mỗi số đo với giá trị khởi đầu theo số mẫu: `(khởi đầu × trọng số khởi đầu + tổng đo) ÷ (trọng số khởi đầu + số mẫu)`. Người mới dùng gần như hoàn toàn giá trị khởi đầu; sau vài buổi, số đo của chính họ chiếm phần lớn.

| Số đo | Khởi đầu |
| --- | --- |
| Giây một từ ôn | Trung bình các loại bài ôn theo `classPickWeight` (khoảng 9,3 s) |
| Giây một từ mới | Thẻ học + 4 bài (khoảng 50,8 s) |
| Tỉ lệ nhớ | `fsrs.desiredRetention` |
| Lượt ôn mỗi từ mới | `pace.prior.reviewsPerNewWord` |
| Buổi mỗi tuần | `weekly_session_goal` |
| Hệ số tải | 1 (xem mục 4) |

## 3. Chia buổi

Ký hiệu: B là số từ đến hạn hiện tại; U là số từ sẽ đến hạn trong 7 ngày tới (`upcomingDueSql`, cùng điều kiện với B).

**Sức ôn của một buổi (Cr)**
- Tự động: thời lượng × hệ số tải × `reviewShareMax`, chừa chỗ cho 1 từ mới, đổi ra số từ bằng giây một từ ôn của user. Hết nội dung mới thì cả buổi là ôn.
- Tự chọn: `reviewsPerSession` như cũ.
- `reviewsPerSession` user đặt luôn là giới hạn trên.

**Số từ ôn** = min(B, Cr). Phần nợ còn lại tự trải sang các buổi sau. Ôn trễ vẫn an toàn nhờ cơ chế ôn trễ vẫn nhớ (`DECISIONS.md`, Late recall credit).

**Số từ mới bền vững**
- Đang trả nợ (B > Cr): 1, lý do `catching_up`.
- Ngược lại:
  - Lượt ôn đến mỗi buổi A = U ÷ buổi mỗi tuần.
  - Phần dư = Cr − A.
  - Từ mới = phần dư ÷ lượt ôn mỗi từ mới × hệ số nhớ. Hệ số nhớ = 1 − (`recallTarget` − tỉ lệ nhớ) × `recallSensitivity`, kẹp trong [`minRecallFactor`, 1].
  - `recallTarget` là 80%, thấp hơn mục tiêu xếp lịch của FSRS (90%): từ đến hạn được xếp ở mức nhớ khoảng 90%, nhưng tỉ lệ đúng đo được thấp hơn (alan 81%, quan 88%). Lấy 90% làm mốc thì người học bình thường cũng bị hãm từ mới mãi.
  - Ít nhất 1. Lý do `recall_below_target` khi hệ số nhớ làm giảm số từ, còn lại là `steady`.

**Áp dụng**
- Tự động: số từ mới và mở rộng không vượt số bền vững, và không vượt thời gian còn lại (đổi bằng giây một từ mới của user). Thứ tự như cũ: 1 từ mới, rồi mở rộng, rồi thêm từ mới.
- Tự chọn: số user đặt; nếu bật `autoBalanceNewWords` thì min(số đặt, số bền vững), lý do `auto_balanced`. Thay cho công thức cũ `goal × 10 / backlog`.

## 4. Cảm nhận sau buổi

Sau buổi Daily ở Tự động, người học đánh giá "Nhẹ · Vừa · Nặng" (`POST /v1/sessions/{id}/feedback`, chỉ cho buổi Daily đã commit, mỗi buổi một lần): tự mở bằng nút "Đánh giá buổi học", hoặc app hỏi khi response commit có `loadFeedback.ask`. Server quyết định (`review-load/domain/load-ask.ts`, `POLICY.pace.loadAsk`), vì nó đo được các dấu hiệu và một luật dùng chung cho iOS và Android: buổi thứ 2 và thứ 5 ở một thời lượng (thời lượng ghi trong `scope_snapshot.sessionMinutes`), buổi dài hơn 1,3 × thời lượng (thời gian thật nếu hợp lý, không thì thời gian bài; Daily hai lượt cộng cả lượt ôn), buổi trước được cấp mà không commit, buổi đang bị rút ngắn và 5 buổi chưa hỏi. Tối đa một lần mỗi 7 ngày; 3 lần hỏi không được trả lời thì chỉ hỏi lại khi đổi thời lượng. Lần hỏi ghi ở `learning_sessions.load_asked_at`; bỏ qua được suy ra từ các buổi đã hỏi mà `perceived_load` vẫn trống. Hỏi mỗi buổi sẽ khiến người học quen tay bỏ qua. Câu trả lời nhân hệ số tải: Nặng × `loadStep.heavy` (0,7), Nhẹ × `loadStep.light`, Vừa giữ nguyên, kẹp trong [`loadFactor.min`, `loadFactor.max`]. Hệ số tải nhân vào thời lượng ở chế độ Tự động, nên người thấy nặng sẽ nhận buổi nhẹ hơn dù số đo thời gian cho thấy họ làm kịp.

Trần của hệ số tải là 1: thời lượng user chọn là mức tối đa, "Nhẹ" chỉ trả lại phần "Nặng" đã giảm. Mô phỏng cho thấy nếu "Nhẹ" được vượt 1, các buổi đầu (chỉ có từ mới, bị nhịp học giới hạn nên ngắn) đẩy hệ số lên 1,5, rồi buổi đầu tiên có từ đến hạn gom 20–22 từ ôn. Muốn buổi dài hơn thì chọn thời lượng dài hơn.

Đây là tín hiệu duy nhất mà số đo không thấy được: số liệu cho thấy buổi 19 ôn + 2 mới chỉ mất 3,8 phút, nhưng người học vẫn thấy nặng.

## 5. API

- `learn-home` thêm `pace`: `reason`, `suggestedNewPerSession`, `upcomingDue`, `recallRate`, `sessionsPerWeek`, `loadFactor`.
- `POST /v1/sessions/{id}/feedback` `{ "load": "light" | "right" | "heavy" }`.
- Chi tiết: `docs/FRONTEND_FLOW.md` §13.7, §13.8.

## 6. User đã có lịch sử

`pnpm db:backfill-pace` chạy lại `paceSample` trên mọi buổi Daily đã commit, theo thứ tự thời gian, rồi ghi toàn bộ trong một câu UPSERT. Chạy lại nhiều lần cho kết quả như nhau (ghi đè), trừ hệ số tải, vốn chỉ đến từ câu trả lời của user.

## 7. Mô phỏng

`test/support/pace-simulator.ts` mô phỏng 60 ngày cho từng kiểu người học: lịch ôn chạy bằng FSRS của app, chia buổi bằng cách cũ hoặc theo pace, người học có thể trả lời "Nặng/Nhẹ" theo ngưỡng chịu tải. `test/pace-scenarios.test.ts` giữ các bất biến: không nặng hơn cách cũ, nợ ôn đỉnh không quá cách cũ 10%, không vượt thời lượng đã chọn quá 5% (ước tính đi sau người chậm hơn giá trị khởi đầu vài buổi), vài lần "Nặng" là đủ đưa buổi về mức chịu được.

Kết quả 12/2026 (`policy pace-trial-v3`), cũ → mới:

| Kiểu người học | Từ/buổi TB | Từ/buổi max | Nợ ôn max | Phút TB | Từ đã học (60 ngày) |
| --- | --- | --- | --- | --- | --- |
| Người mới, 1 buổi/ngày, 5 phút | 13,3 → 12,6 | 18 → 21 | 16 → 17 | 3,5 → 3,3 | 213 → 202 |
| C1 nhanh, 4 buổi/ngày, 5 phút | 12,9 → 11,3 | 21 → 25 | 38 → 40 | 2,8 → 2,5 | 878 → 782 |
| Học dồn rồi nghỉ 8 ngày, 5 phút | 14,3 → 13,1 | 21 → 21 | 44 → 38 | 3,0 → 2,8 | 200 → 201 |
| Hay quên, 1 buổi/ngày, 10 phút | 32,7 → 24,5 | 42 → 35 | 43 → 33 | 9,6 → 7,2 | 385 → 290 |
| Bận, 3 buổi/tuần, 5 phút | 13,2 → 11,3 | 21 → 20 | 26 → 24 | 3,5 → 3,1 | 92 → 82 |
| Chậm (A2), 1 buổi/ngày, 5 phút | 13,7 → 9,2 | 20 → 15 | 18 → 13 | 5,8 → 3,8 | 205 → 131 |
| Học dồn + thấy nặng khi > 12 từ | 14,3 → 8,4 | 21 → 18 | 44 → 30 | 3,0 → 1,7 | 200 → 116 |
| Người mới + thấy nặng khi > 10 từ | 13,3 → 7,9 | 18 → 14 | 16 → 13 | 3,5 → 2,0 | 213 → 114 |

Với `recallTarget` 80%, người nhớ bình thường học gần như trước; hệ thống chỉ hãm người hay quên, người chậm và người báo nặng. Buổi nặng nhất của người học nhanh có thể nhỉnh hơn trước vì app đo được họ làm nhanh hơn ước tính; thời lượng vẫn trong mức đã chọn. Mô phỏng không mô hình hoá việc học ít hơn giúp nhớ tốt hơn.
