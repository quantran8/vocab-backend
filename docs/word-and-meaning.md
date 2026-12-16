# Từ và nghĩa: đơn vị học, đơn vị đếm, mục tiêu buổi học

Trạng thái: **đã chốt hướng sản phẩm (2026-11-29), đã triển khai cả 4 bước** trên nhánh `feat/word-meaning`. Quyết định nằm ở `DECISIONS.md` ("Words and meanings", "Sense tier", "Learning journey history", "Session length (auto mode)"), contract ở `FRONTEND_FLOW.md`. Khi đã merge, phần còn mở ở cuối là việc tiếp theo.

## Vấn đề

App học theo **Meaning** (progress, FSRS, goal slot đều theo `(userId, meaningId)`), nhưng UI và onboarding nói "từ":

| Chỗ | Tên gọi | Thực tế |
| --- | --- | --- |
| Onboarding, `dailyNewWordGoal` | "X từ mới mỗi ngày" | X **Meaning** mỗi **session** |
| Kết quả session `newWords` | từ mới | Meaning, có thể là nghĩa mới của từ đã biết |
| Free limit `maxNewWords` / `newWordsUsed` | 150 từ | Meaning |
| R (scope còn lại) | từ mới còn lại | Meaning |
| Learning journey `newWords`, `cumulativeWords` | từ mới | **Word** |

Hệ quả: user chọn 5 từ nhưng có buổi chỉ nhận 3 từ mới; "+5 từ mới" ở kết quả chỉ cộng 2 vào Journey; free limit "150 từ" hết trước khi Journey ghi nhận 150 từ; từ nhiều nghĩa lõi (*get*, *make*) chỉ được dạy một nghĩa trong thời gian dài.

## Các app khác làm gì

- Gần như không app lớn nào hứa "đúng N từ mới mỗi ngày". Vocabulary.com đặt mục tiêu theo số câu hỏi, Drops theo phút, Duolingo theo XP, Memrise theo điểm (học và ôn đều tính).
- App có đếm "từ mới" (Anki, Lingvist, Memrise) thực chất đếm thẻ, gần với nghĩa hơn từ; đây là chỗ Lingvist và Duolingo bị chê con số mập mờ.
- Vocabulary.com học theo nghĩa, tiến độ theo từ: một từ chỉ "mastered" khi mọi nghĩa đã mastered, nghĩa mở dần từ lõi ra phụ qua nhiều buổi.
- Phân hoá theo người học: Vocabulary.com app quyết hết, Anki user quyết hết, Memrise cho chỉnh số từ mỗi buổi.

## Nguyên tắc

1. **Học theo nghĩa, tiến độ theo từ.** Meaning là đơn vị bên trong (FSRS, progress, task). Mọi con số user thấy về tiến độ đếm theo Word.
2. **Mỗi lần gặp chỉ một nghĩa mới cho một từ.** Không dạy nhiều nghĩa của một từ cùng lúc.
3. **Ai đặt con số thì con số đó được giữ.** Chế độ Tự động: user chọn thời lượng, app chia nội dung. Chế độ Tự chọn: app giữ đúng số từ mới user đặt.
4. **Học là học, ôn là ôn.** Nghĩa mới luôn đi luồng học mới, không bao giờ nằm trong phần ôn.
5. **Copy:** "từ" luôn là Word, "nghĩa" luôn là Meaning. Tên field API giữ nguyên để không phá client; docs ghi rõ field nào đếm gì.

## Khái niệm

### Mức độ của một nghĩa: `meanings.sense_tier`

| Tier | Ý nghĩa | Tự động được dạy | Tính vào thành thạo |
| --- | --- | --- | --- |
| `core` | Nghĩa lõi; một từ có thể có vài nghĩa lõi | Có | Có |
| `common` | Nghĩa thông dụng thứ cấp | Có | Có |
| `peripheral` | Nghĩa hiếm hoặc chuyên ngành | Chỉ khi nằm trong Topic đang học hoặc user bấm "Học nghĩa này" | Không, kể cả khi đã học (trừ từ không có nghĩa `core`/`common`) |

- Tier là trường sư phạm duy nhất. Các nghĩa cùng tier quan trọng ngang nhau; trong tier dùng tiêu chí hiện có (personal, độ hợp level CEFR, `curated_rank`, `meaning_id`) để chọn nghĩa hợp level và giữ plan xác định (không random).
- **`popularity` bị bỏ:** nó chỉ sắp các nghĩa trong một từ, việc tier đã làm. Admin API ngừng nhận, prompt AI bỏ nó, cột đã xoá ở `0042_data_integrity`.
- Nguồn: pipeline dữ liệu gán tier cho nội dung chung (ngoài phạm vi backend); AI gán khi tạo custom word; admin sửa qua API admin. Nghĩa chưa có tier coi là `common`.

### Mức độ của một từ

- **Đã biết:** học ít nhất một nghĩa (`learned_at` có giá trị). Journey đang đếm đúng như vậy.
- **Chín:** mọi nghĩa đã học có FSRS stability ≥ `senseUnlockStabilityDays`. Chỉ từ chín mới được mở rộng nghĩa.
- **Thành thạo:** mọi nghĩa trong mẫu số đã học và có S ≥ `masteryStabilityDays`.
  - Mẫu số = nghĩa `core` + `common` đã học hoặc user thấy được (đã publish và chung, hoặc riêng của user). Nghĩa chung chưa học có CEFR dưới level user không tính (coi như đã biết, Daily không dạy); học rồi thì tính lại. `peripheral` không tính, kể cả khi đã học: học thêm nghĩa hiếm qua "Học nghĩa này" không bao giờ làm mất thành thạo, nếu không user sẽ ngại học. Từ không có nghĩa `core`/`common` nào (thuật ngữ chuyên ngành) thì mẫu số là các nghĩa đã học.
  - FSRS không có khái niệm "mastered". Quy ước "mature" của Anki là interval ≥ 21 ngày; với `desiredRetention` 0.9 thì interval ≈ S, và S không bị chặn bởi `maxIntervalDays` nên dùng S. Không dùng retrievability vì nó giảm mỗi ngày làm trạng thái bật tắt.
  - Thành thạo có thể mất: quên làm S giảm. "Tôi biết từ này" bắt đầu ở `knownInitialDays` (7) nên chưa thành thạo ngay.

### Hai loại item học mới

| Loại | Định nghĩa | Nhãn UI |
| --- | --- | --- |
| **Từ mới** | Một nghĩa (bất kỳ tier) của Word user chưa biết | *Từ mới · resilient* |
| **Mở rộng** | Một nghĩa chưa học của Word đã biết và đã chín | *Mở rộng · get — bạn đã biết: nhận · nghĩa mới: trở nên* |

- Từ mới chọn nghĩa đầu tiên theo tier: `core` → `common` → `peripheral`. Một từ chưa biết luôn là "từ mới", kể cả khi nghĩa đầu tiên gặp là nghĩa phụ (Topic Business chỉ có *run = vận hành*); UI gắn nhãn ngữ cảnh "nghĩa trong chủ đề Business".
- Mở rộng đi **đủ luồng học mới** (thẻ học, luyện, recall bắt buộc, `learned_at`, FSRS khởi tạo, known-check). Dòng "bạn đã biết" chỉ là ngữ cảnh, không tính là một lần ôn.
- Mở rộng chọn nghĩa `core` trước `common`; `peripheral` chỉ khi nằm trong Topic đang học hoặc lộ trình riêng.
- **Level:** nghĩa chung có CEFR thấp hơn level user (`proficiency_level`) không được tự mở rộng, coi như user đã biết; vẫn dạy nếu nằm trong Topic đang học hoặc lộ trình riêng ("Học nghĩa này"). Đổi B1 → C1 thì Daily thôi dạy nghĩa B1 của từ cũ. Từ mới không bị lọc: level chỉ xếp thứ tự, vì Topic đang học có thể toàn nghĩa dưới level. Cách làm giống Vocabulary.com (người trình độ cao được dạy nghĩa nâng cao, nghĩa dễ coi như đã quen) và bài xếp lớp của Busuu (từ vựng level dưới tính là đã thuộc).
- Tối đa một nghĩa mới mỗi Word mỗi session (đã có), áp dụng cho cả hai loại.

## Buổi học

### Cấu trúc

> **Ôn** (nghĩa đến hạn) → **Học mới**: *Từ mới*, rồi *Mở rộng* (tách nhóm, từ mới trước) → **Nhớ lại**

### Hai chế độ

| | **Tự động** (mặc định) | **Tự chọn** |
| --- | --- | --- |
| User đặt | Thời lượng buổi: 5 · 10 · 15 phút | Từ mới mỗi buổi: 3 · 5 · 10 · 15 · 20 |
| App quyết | Chia thời lượng cho ôn, từ mới, mở rộng | Chỉ chọn nội dung nào; giữ đúng số từ mới |
| Từ mới | Theo ngân sách thời gian | **Đúng X** (trừ khi scope cạn hoặc free limit) |
| Mở rộng | Trong ngân sách thời gian, ≤ `maxExpansionsPerSession` | Thêm ngoài X, ≤ `maxExpansionsPerSession` |
| Hiển thị | "Khoảng 10 phút" | Ước tính thời lượng: "≈ 12 phút" |

**Toggle mở rộng**, áp dụng cho cả hai chế độ:

> **Học thêm nghĩa khác của từ đã biết** · bật (mặc định)
> *Mỗi buổi thêm vài nghĩa mới cho những từ bạn đã nhớ chắc.*

- Bật: mọi từ đã biết được xếp hàng mở rộng tới khi hết nghĩa `core`/`common` từ level user trở lên, mỗi buổi một nghĩa cho một từ, chỉ khi từ đã chín. Bật toggle thì từ nào rồi cũng đi tới thành thạo.
- Tắt: Daily không có item mở rộng, trừ nghĩa user tự chọn qua "Học nghĩa này".
- Mặc định bật để nghĩa lõi của *get*, *make* không bị bỏ sót với user không bao giờ mở Cài đặt.

**"Học nghĩa này"** (word detail, danh sách từ trong Journey), cả hai chế độ:
- Thêm một nghĩa chưa học vào lộ trình riêng bằng flow sẵn có `POST /custom-words {meaningId}`.
- Planner đã ưu tiên lộ trình riêng (`personal DESC`), nên nghĩa này được mở rộng trước, kể cả khi toggle tắt, trong giới hạn `maxExpansionsPerSession`. Nghĩa `peripheral` vào học được bằng đường này.
- Không yêu cầu từ đã chín: user đã chủ động chọn.

### Ưu tiên trong một buổi

1. **Ôn đến hạn** trước: ôn đúng hạn mới giữ được trí nhớ. Ở Tự động, ôn chiếm tối đa `reviewShareMax` ngân sách thời gian khi scope còn từ mới; `reviewsPerSession` (nếu user đặt) vẫn là giới hạn trên.
2. **Từ mới:** Tự chọn đúng X; Tự động lấy phần còn lại trong giới hạn nhịp học của user (`docs/adaptive-pacing.md`), tối thiểu `minNewItems` khi scope còn.
3. **Mở rộng:** nghĩa user chọn ("Học nghĩa này") trước, rồi theo toggle; ≤ `maxExpansionsPerSession`.
4. **Scope hết từ mới:** mở rộng là toàn bộ phần học mới (vẫn theo toggle và giới hạn). `scope_exhausted` chỉ khi cả hai đều hết.

`autoBalanceNewWords`, `new-word-override` và Review Load Choice giữ nguyên ở chế độ Tự chọn. Ở Tự động, ngân sách thời gian đã cân bằng ôn và mới, nên các cơ chế này không áp dụng.

### Ngân sách thời gian (chế độ Tự động)

- Planner vẫn lập theo số item. Thời lượng quy ra item bằng thời gian ước tính mỗi loại bài (thẻ học, `select`, `typing`, `recording`...), lưu trong `policy.ts` [TRIAL]; `dailySpeaking` bật thì phần ghi âm được tính.
- Sau khi có dữ liệu: hiệu chỉnh theo thời lượng thật từng user (`issued_at` → `committed_at` của các session gần nhất).
- Thời lượng là ước lượng ("khoảng"), không phải giới hạn cứng.

### Không giới hạn theo ngày

Mục tiêu là mỗi buổi. Học xong một buổi luôn plan được buổi tiếp; màn kết quả có nút "Học thêm". Tần suất là `weeklySessionGoal` (số ngày mỗi tuần).

## Free limit

- Đếm theo **Word**: `newWordsUsed` = số Word có ít nhất một nghĩa đã có progress (gồm custom word và "Tôi biết từ này").
- Một từ đã mở thì mọi nghĩa của nó học tự do: mở rộng và "Học nghĩa này" cho từ đã biết không tốn lượt.
- Phần từ mới = min(ngân sách, free còn lại). `withheldReason = free_limit` chỉ khi thật sự có từ mới bị giữ lại.
- User free hiện tại sẽ có `newWordsUsed` giảm (nhiều nghĩa gộp thành một từ), tức được thêm lượt. Chấp nhận.

## Hiển thị

- **Kết quả session:** "Học mới: 5 từ mới · 2 từ mở rộng nghĩa · Ôn: 8 từ". Số từ mới khớp với Journey.
- **Learning journey:** con số chính là số từ đã biết (như hiện tại). Thêm `newMeanings` (nghĩa học lần đầu trong kỳ) và `masteredWords`. Danh sách từ thêm `meaningsLearned` / `meaningsTotal` (mẫu số thành thạo) cho thanh "get ●○○".
- **Scope:** R (nghĩa chưa học trong scope) giữ nguyên làm định nghĩa "còn nội dung". Thêm `remainingNewWords` và `remainingExpansions` để hiển thị: "Còn 12 từ mới · 3 nghĩa mở rộng", theo từng Topic cũng tách như vậy. `sessionsLeftEstimate` = `remainingNewWords` / số từ mới mỗi buổi (Tự chọn: X; Tự động: trung bình các buổi gần nhất).
- Tất cả số scope nằm trong `review-scope.sql.ts` để planner, learn-home, commit, journey và challenge map dùng chung.

## Onboarding, cài đặt, user cũ

- **Onboarding:** "Mỗi buổi bạn muốn học khoảng bao lâu? 5 · 10 · 15 phút" → chế độ Tự động. Không hỏi số từ, không hỏi toggle.
- **Cài đặt:**
  - Từ mới mỗi buổi: **Tự động** · 3 · 5 · 10 · 15 · 20 (Tự động thì hiện thêm thời lượng).
  - Học thêm nghĩa khác của từ đã biết: bật/tắt.
- **User cũ:** đã chủ động chọn X ở onboarding cũ, nên chuyển sang **Tự chọn với đúng X đó** và toggle bật. Không tự đổi sang Tự động.
- **Backlog lớn ở Tự chọn:** chỉ cảnh báo ("Bạn có 80 từ đến hạn ôn, nên giảm từ mới"), không tự giảm.

## Tham số [TRIAL] (`src/config/policy.ts`)

| Tham số | Giá trị đề xuất |
| --- | --- |
| `masteryStabilityDays` | 21 |
| `senseUnlockStabilityDays` | 7 |
| `maxExpansionsPerSession` | 3 |
| `minNewItems` | 1, kể cả khi đang trả nợ ôn hoặc nhớ kém |
| `reviewShareMax` | 0.6 |
| Thời gian ước tính mỗi loại bài | giá trị khởi đầu: thẻ học 20 s, `select` 6, `cloze_select` 9, `typing` 14, `fly_reorder` 11, `recording` 12 (`POLICY.sessionBudget`); sau vài buổi được thay bằng tốc độ đo của từng user (`docs/adaptive-pacing.md`) |
| `maxNewWordsAuto` | 20 |
| Lựa chọn thời lượng | 5 · 10 · 15 phút |

## Thay đổi

### Backend

| Phần | Thay đổi |
| --- | --- |
| Schema | `meanings.sense_tier` (CHECK `core/common/peripheral`, NULL = `common`) trong migration SQL tay. `user_settings`: `session_minutes` (Tự động), `daily_new_word_goal` nullable (NULL = Tự động), `expand_known_words` boolean mặc định true; migration giữ X cho user cũ |
| Free limit | `learnedCount` đếm distinct `word_id`; free chỉ chặn phần từ mới |
| Planner | `newTargets` trả từ mới và mở rộng trong một câu SQL (tier, độ chín, toggle, lộ trình riêng trước, giới hạn); ngân sách thời gian ở chế độ Tự động; cờ loại item trên learn step; `newWords` trong response plan tách từ mới và mở rộng |
| Commit | Không thêm loại step: mở rộng là learn step bình thường mang cờ. `scopeEvents`, `evaluateBatch`, `knownLearnSteps` giữ nguyên luật |
| Bài tập | Distractor không được là nghĩa anh em đã học của cùng từ, nếu không bài `select` của mở rộng có hai đáp án đúng |
| Kết quả session | `newWords` tách thành từ mới và mở rộng |
| Scope | `remainingNewWords`, `remainingExpansions` trong `review-scope.sql.ts`; R, C, B không đổi |
| Journey | `newMeanings`, `masteredWords`, `meaningsLearned/meaningsTotal` |
| Admin, custom word | Nhận và trả `senseTier`; prompt AI gán tier thay cho popularity; ngừng nhận `popularity`, xoá cột sau. Kiểm tra `POST /custom-words {meaningId}` nhận nghĩa của từ đã biết |
| Docs | `FRONTEND_FLOW.md` (settings, onboarding, §11, §13, §15, freemium, journey), `DECISIONS.md` |

### iOS

- Onboarding hỏi thời lượng; Cài đặt có chế độ và toggle.
- Thẻ học mở rộng có dòng "bạn đã biết"; nhãn *Từ mới* / *Mở rộng* trong session.
- Màn kết quả tách học mới và ôn; nút "Học thêm".
- Word detail: thanh tiến độ nghĩa và nút "Học nghĩa này".

### Thứ tự triển khai

1. Free limit theo Word (độc lập, dính paywall). **Đã triển khai.**
2. `sense_tier`, item mở rộng, toggle, "Học nghĩa này", tách kết quả session, scope. **Đã triển khai** (planner, learn-home, commit; admin/AI gán tier ở phần nội dung).
3. Journey: `newMeanings`, `masteredWords`, tiến độ nghĩa. **Đã triển khai** (`learning-history`, xem `DECISIONS.md` "Learning journey history"); `masteredWords` là trạng thái hiện tại, không theo kỳ, vì không lưu lịch sử stability.
4. Chế độ Tự động: ngân sách thời gian, onboarding mới, migration user cũ. **Đã triển khai** (`session-budget.ts`, migration `0031_session_minutes`).

## Còn mở

