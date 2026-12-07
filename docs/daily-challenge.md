# Thử thách ghép tranh: thiết kế backend

**Trạng thái:** backend đã code xong (`src/modules/puzzle`), cờ đang tắt. Nội dung mục 2 nạp bằng `pnpm content load`. Còn thiếu bộ tranh đầu tiên, admin nhập qua `/admin/puzzle-sets` (mục 6). Luật chơi và lý do nằm ở `docs/daily-challenge.md` của repo iOS ("luật N" dưới đây là mục 4 của tài liệu đó). Tên cũ là "Thử thách mỗi ngày"; tên file này giữ nguyên để không gãy link. Mọi con số là giá trị thử nghiệm.

Cứ đủ số ngày học thì mở một lượt. Lượt có ba chặng (6 cặp nối, tối đa 4 câu trọng âm, tối đa 3 câu chính tả) với 3 mạng. Qua được thì có 1 mảnh tranh, hoặc cược để lấy 2. Hết mạng thì được chơi lại một lần, từ đầu chặng đã hết mạng. Mảnh tranh ghép vào bộ tranh của năm, thường 12 bức.

## 1. Quyết định chính

| Chủ đề | Quyết định | Vì sao |
|---|---|---|
| Lượt chơi | **Suy ra khi đọc**, từ các ngày có session đã commit. Không có bảng đếm, không có cron | Commit session không phải biết tới trò chơi, và số ngày không thể lệch với Hành trình |
| Số ngày mở lượt | Env `PUZZLE_STUDY_DAYS_PER_TURN`, mặc định 2. Chốt vào lượt khi bắt đầu đếm cho lượt sau | Đổi được mà không cần cập nhật app; người đang đếm dở không bị đổi số |
| Đơn vị | Đếm và chống lặp theo **Word**. Mỗi câu dùng một Meaning đã học của từ đó | Chính tả thuộc về từ. Trọng âm thuộc về cách đọc của Meaning (*impact*: danh từ ˈim·pact, động từ im·ˈpact), nên câu trọng âm hỏi đúng nghĩa mà người học nghe audio |
| Đề | Ghép khi mở màn chính lần đầu của lượt, đóng băng đến hết lượt | Màn này nói lượt có gì, và ⓘ giải thích khi có từ lặp |
| Chấm | App chấm tại chỗ để phản hồi ngay. Server chấm lại từ events và **quyết định số mảnh** | Giống Match Madness |
| Chơi dở | Tiến độ trong lượt chỉ nằm trên máy. Đổi máy thì vẫn đúng đề đó, chơi lại từ câu đầu | Không cần gọi API sau mỗi câu. Có thể bị lợi dụng để biết trước đề; chấp nhận vì trò này không có xếp hạng |
| Mảnh tranh | Lưu từng mảnh đã ghép, không chỉ số lượng | Người chơi tự chọn mảnh, nên thứ tự mỗi người một khác |
| Quảng cáo | App báo đã xem. Không dùng xác minh phía server của AdMob (SSV) | Không tải được quảng cáo vẫn cho chơi lại, nên SSV không chặn được gì; phần thưởng chỉ là một lần chơi |
| Module | `src/modules/puzzle-challenge`, bảng `puzzle_*` | `challenge_runs` gắn với chapter, level và đồng hồ |
| Việc học | Chỉ đọc. Không ghi FSRS, tiến độ phát âm, LP, streak hay `learning_sessions`; chơi không tính là ngày học | Luật chơi |
| Gói free | Mở lượt như Premium. Chỉ khác quảng cáo khi chơi lại | Không bán lượt, mạng hay mảnh |

## 2. Nội dung pipeline cần xuất

- **Âm tiết** (cách tách chữ viết) là thuộc tính của từ, nên là cột của `words`.
- **Trọng âm** là thuộc tính của cách đọc, nên là cột của `pronunciations` (mỗi Meaning × giọng). Mọi nghĩa nhiều âm tiết đều có trọng âm: chỗ từ điển cho hai cách, dùng cách mà IPA en-US của nghĩa đó ghi.
- **Lỗi chính tả** là nội dung soạn cho trò chơi, không phải thuộc tính của từ, nên có bảng riêng.

Không dùng `practice_items` (template `surgery`) cho lỗi chính tả:

- Planner lấy mọi item đã publish làm câu thêm trong Random và Weak, nên nội dung của trò chơi sẽ lọt vào buổi học.
- Item chỉ dùng được ở ngôn ngữ có bản dịch đã duyệt. Mỗi lỗi sẽ cần một dòng cho từng ngôn ngữ dù không có gì để dịch.
- Item gắn với nghĩa hoặc phát âm, còn lỗi chính tả gắn với từ.

```sql
ALTER TABLE words
  ADD COLUMN syllables JSONB,  -- tách theo chữ viết; NULL = chưa có dữ liệu
  ADD CHECK (jsonb_typeof(syllables) = 'array' AND jsonb_array_length(syllables) >= 1);

-- 0036: âm tiết được nhấn, theo words.syllables, bắt đầu từ 0; NULL = một âm tiết
ALTER TABLE pronunciations ADD COLUMN stressed_index SMALLINT CHECK (stressed_index >= 0);

CREATE TABLE word_misspellings (
  id          UUID PRIMARY KEY,
  word_id     UUID NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  shown       TEXT NOT NULL,
  wrong_index SMALLINT NOT NULL CHECK (wrong_index >= 0 AND wrong_index < char_length(shown)),
  correct_fix VARCHAR(1) NOT NULL,     -- '' = xoá chữ đó
  decoys      JSONB NOT NULL CHECK (jsonb_typeof(decoys) = 'array' AND jsonb_array_length(decoys) = 2),
  UNIQUE (word_id, shown)
);
```

```jsonc
// words.syllables; pronunciations.stressed_index theo từng nghĩa
{ "lemma": "expensive", "syllables": ["ex", "pen", "sive"], "stressedIndex": { "adjective": 1 } }
{ "lemma": "price",     "syllables": ["price"],             "stressedIndex": { "noun": null } }
{ "lemma": "record",    "syllables": ["rec", "ord"],        "stressedIndex": { "noun /ˈrekərd/": 0, "verb /rɪˈkɔːrd/": 1 } }

// word_misspellings, 2–3 dòng mỗi từ; từ 6 chữ cái trở lên thì cố gắng có 3
{ "lemma": "salary",   "shown": "salery",    "wrongIndex": 3, "correctFix": "a", "decoys": ["i", "o"] }
{ "lemma": "profit",   "shown": "proffit",   "wrongIndex": 3, "correctFix": "",  "decoys": ["v", "b"] }
{ "lemma": "exercise", "shown": "excercise", "wrongIndex": 2, "correctFix": "",  "decoys": ["s", "k"] }
```

### Kiểm tra khi nạp

Dòng không đạt thì không nạp.

**Âm tiết**
- Ghép các âm tiết lại phải đúng lemma, kể cả hoa thường.
- `stressed_index` của một nghĩa lấy từ dấu `ˈ` trong IPA en-US của chính nghĩa đó. Chỉ `null` khi từ có một âm tiết (lemma là cụm nhiều từ thì không có `syllables`).
- IPA nhiều âm tiết phải có đúng một dấu `ˈ`, và số âm tiết phải khớp `syllables`; load liệt kê nghĩa không khớp ở `wordForms.stressMismatch`.
- Từ điển cho hai cách nhấn (*address*, *detail*) thì dùng cách IPA của nghĩa ghi, không bỏ trống. IPA lấy từ CMUdict; chỗ CMUdict sai được sửa theo từ loại ở `CMUDICT_FIXES` (`src/content-pipeline/lexicon/build-lexicon.ts`).

**Chính tả**
- Mỗi cách sửa thay một chữ bằng đúng một chữ khác, hoặc xoá chữ đó (`''`). Không có lỗi thiếu chữ như *aford*: không có chữ nào sai để chạm.
- Thay chữ ở `wrongIndex` bằng `correctFix` phải ra đúng lemma. Thay bằng `decoys` thì không.
- Ba cách sửa khác nhau và không cách nào bằng chữ đang sai.
- `shown` không phải từ có thật, kể cả dạng chia và biến thể Anh–Mỹ.
- Lemma chỉ gồm chữ cái a–z. Có khoảng trắng, dấu nháy hay gạch nối thì bỏ qua.
- Lỗi có giống lỗi người học hay mắc không (chữ đôi, nguyên âm không nhấn, chữ thừa) là việc của lượt AI review, code không kiểm tra được. Không có lỗi tự nhiên thì không tạo dòng nào.

`word_misspellings.id` phải giữ nguyên khi nạp lại, để việc đổi lỗi sai giữa các lần gặp không bị mất.

**Cho câu cược và luật 11:**
- Từ từ 6 chữ cái và 2 âm tiết trở lên cần ít nhất hai lỗi nằm sau âm tiết đầu, ở hai chỗ cách nhau ít nhất một chữ, thì mới dùng được ở câu cược. Lỗi ở âm tiết đầu vẫn dùng được cho chặng chính tả.
- Không soạn toàn lỗi đổi nguyên âm. Mỗi từ nên có một lỗi kiểu khác (chữ đôi, phụ âm, chữ thừa) nếu có lỗi tự nhiên.

Từ người học tự thêm, nếu pipeline chưa có dữ liệu, chỉ xuất hiện ở chặng nối.

## 3. Dữ liệu người học

```sql
-- Một lượt đã mở. Chỉ có dòng khi người chơi mở màn chính của lượt đó.
CREATE TABLE puzzle_turns (
  id              UUID PRIMARY KEY,
  user_id         UUID NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  number          INTEGER NOT NULL CHECK (number >= 1),
  set_id          VARCHAR(16),          -- bộ tranh nhận mảnh; NULL: đã đủ mọi bộ, chỉ chơi để luyện
  opened_on       DATE NOT NULL,        -- ngày học cuối cùng đã dùng để mở lượt này
  created_at      TIMESTAMPTZ NOT NULL,
  first_ended_on  DATE,                 -- ngày lần chơi đầu kết thúc; từ đây đếm cho lượt sau
  next_turn_days  SMALLINT CHECK (next_turn_days >= 1),  -- số ngày cần cho lượt sau, chốt lúc bắt đầu đếm
  CHECK ((first_ended_on IS NULL) = (next_turn_days IS NULL)),
  UNIQUE (user_id, number),
  UNIQUE (id, user_id)
);

-- Lần chơi đầu và lần chơi lại của một lượt.
CREATE TABLE puzzle_attempts (
  id                    UUID PRIMARY KEY,
  turn_id               UUID NOT NULL,
  user_id               UUID NOT NULL,
  kind                  VARCHAR(8) NOT NULL CHECK (kind IN ('first','replay')),
  replay_grant          VARCHAR(16) CHECK (replay_grant IN ('not_required','ad','ad_unavailable')),
  status                VARCHAR(16) NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','committed')),
  policy_version        VARCHAR(40) NOT NULL,
  plan                  JSONB CHECK (jsonb_typeof(plan) = 'object'),
  issued_at             TIMESTAMPTZ NOT NULL,
  committed_at          TIMESTAMPTZ,
  events                JSONB CHECK (jsonb_typeof(events) = 'array'),
  commit_request_sha256 CHAR(64),
  commit_response       JSONB,
  outcome               VARCHAR(16) CHECK (outcome IN ('out_of_hearts','cleared','wager_won','wager_lost')),
  pieces                SMALLINT CHECK (pieces BETWEEN 0 AND 2),
  FOREIGN KEY (turn_id, user_id) REFERENCES puzzle_turns(id, user_id) ON DELETE CASCADE,
  CHECK ((kind = 'replay') = (replay_grant IS NOT NULL)),
  CHECK (status <> 'issued' OR plan IS NOT NULL),
  CHECK ((status = 'committed') = (committed_at IS NOT NULL AND commit_request_sha256 IS NOT NULL
         AND commit_response IS NOT NULL AND outcome IS NOT NULL AND pieces IS NOT NULL)),
  CHECK (kind = 'first' OR (outcome IN ('out_of_hearts','cleared') AND pieces <= 1) OR status = 'issued'),
  UNIQUE (turn_id, kind)
);
CREATE INDEX idx_puzzle_attempts_user ON puzzle_attempts(user_id);

-- Mảnh đã ghép vào tranh.
CREATE TABLE puzzle_placements (
  user_id    UUID NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  set_id     VARCHAR(16) NOT NULL,
  picture    SMALLINT NOT NULL CHECK (picture BETWEEN 1 AND 12),
  piece      SMALLINT NOT NULL CHECK (piece BETWEEN 0 AND 14),
  placed_at  TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (user_id, set_id, picture, piece)
);

-- Lần cuối một từ được hỏi ở từng kiểu chơi.
CREATE TABLE puzzle_words (
  user_id              UUID NOT NULL REFERENCES app_user(id) ON DELETE CASCADE,
  word_id              UUID NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  kind                 VARCHAR(16) NOT NULL CHECK (kind IN ('match','stress','spelling','wager')),
  last_asked_turn      INTEGER NOT NULL,      -- puzzle_turns.number
  last_misspelling_id  UUID REFERENCES word_misspellings(id) ON DELETE SET NULL,
  is_missed            BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (user_id, word_id, kind)
);
```

- `plan` không sửa được sau khi tạo: trigger giống `challenge_runs_plan_immutable`, chỉ cho phép xoá về `NULL`. Cả bốn bảng bật RLS.
- **Mảnh chờ ghép** = tổng `pieces` trừ số dòng `puzzle_placements`. Không lưu riêng nên không lệch được.
- **Đề gần nhất** = các từ có `last_asked_turn` bằng số của lượt trước.
- Quá `eventsRetentionDays` (90) ngày sau `committed_at`: xoá `plan` và `events`, giữ `outcome` và `pieces`. Chạy trong job `maintenance`. Lần chơi chưa commit không hết hạn nên không xoá. Lần chơi đầu còn được chơi lại cũng chưa xoá, vì đề chơi lại lấy từ `plan` của nó.

## 4. Khi nào có lượt

### Từ dùng được

Là từ đã học, có publication đang hiệu lực ở `explanation_locale`, và người học còn nhìn thấy. Cùng điều kiện với `learnedContent` của Challenge Map: tách hàm đó ra dùng chung, kể cả phần nghĩa do người học tự sửa.

Cần **6 từ**, đếm bằng `pickDistinct`: không trùng từ và không trùng nghĩa hiển thị. *client* và *customer* cùng là "khách hàng" thì chỉ tính một. Vì vậy học 6 từ vẫn có thể thấy "Học thêm 1 từ để mở".

### Ngày học

**Ngày có học** là ngày, theo `user_settings.time_zone`, có ít nhất một session `committed`. Dùng đúng cách tính `activeDays` của Hành trình (`learning-history.repository.ts`): tách CTE đó ra dùng chung, không viết lại.

Với lượt gần nhất `T` đã kết thúc lần chơi đầu:

```text
ngày tính được = các ngày có học d, với d ≥ T.first_ended_on và d > T.opened_on
còn thiếu      = max(0, T.next_turn_days − số ngày tính được)
```

- `d > opened_on`: một ngày học chỉ dùng cho một lượt.
- `d ≥ first_ended_on`: ngày học trong lúc còn giữ lượt không được cộng dồn. Ngày chơi xong mà có học thì được tính, học trước hay sau khi chơi đều như nhau.
- Đủ ngày thì có lượt mới. `opened_on` của lượt mới là ngày tính được thứ `next_turn_days`.
- **Lượt đầu tiên** chỉ cần đủ từ. `opened_on` của nó là ngày có học gần nhất.
- Câu SQL chỉ đọc session có `committed_at` từ 2 ngày trước `first_ended_on` trở đi, dùng `idx_sessions_user_committed`.

Đổi múi giờ có thể làm một buổi học nhảy sang ngày bên cạnh, lệch nhiều nhất một ngày. Chấp nhận.

### Trạng thái

Xét từ trên xuống, dòng đầu tiên đúng là `state`:

| `state` | Điều kiện |
|---|---|
| `hidden` | Chưa có session nào commit; hoặc cờ `PUZZLE_CHALLENGE_ENABLED` tắt và người học chưa có lượt nào |
| `piece` | Còn mảnh chờ ghép |
| `ready` | Có lần chơi chưa commit; hoặc cờ bật, đủ từ và (chưa có lượt nào, hoặc còn thiếu 0 ngày) |
| `replay` | Cờ bật, lần chơi đầu `out_of_hearts`, chưa chơi lại, và lượt đó có mảnh để giành (`set_id` khác `NULL`) |
| `locked` | Chưa đủ 6 từ. Trả `wordsNeeded` |
| `waiting` | Còn lại. Trả `studyDaysNeeded` |

- App tự phân biệt "Có lượt mới" và "Đang chơi dở" theo tiến độ lưu trên máy.
- Không lưu cờ "đã mở". Chỉ khoá lại khi từ bị gỡ, người học xoá từ riêng, hoặc đổi sang ngôn ngữ từ chưa có bản dịch.
- Khi cờ tắt, người đã chơi vẫn chơi nốt lượt dở, ghép mảnh chờ và xem được bộ sưu tập, chỉ không mở lượt mới hay chơi lại: `state` là `waiting` với `studyDaysNeeded: null`, và app bỏ dòng số ngày.
- Cờ bật mà chưa có bộ tranh nào ra mắt thì coi như tắt, và server ghi cảnh báo lúc khởi động. Nếu không, người học sẽ tiêu ngày học vào các lượt không có mảnh.
- Chỉ bật cờ khi pipeline đã phủ phần lớn kho từ. Bật sớm hơn thì nhiều đề chỉ có chặng nối.

## 5. Ghép đề

Là hàm thuần `composeSet(pool, seed, rules)`, không phụ thuộc Nest hay Drizzle. `seed` sinh ngẫu nhiên lúc tạo đề và lưu trong `plan`.

### Đầu vào

Một câu SQL trả về tối đa `poolScanLimit` (500) từ, mỗi từ một dòng: các nghĩa đã học, IPA, audio, âm tiết, các lỗi chính tả, và lịch sử ở từng kiểu chơi. Khi phải cắt bớt, ưu tiên từ từng sai, rồi từ chưa gặp (mới học trước), rồi từ lâu chưa gặp.

| Kiểu | Từ hợp lệ |
|---|---|
| Nối | Mọi từ dùng được |
| Trọng âm | `words.syllables` khác `NULL` và có nghĩa đã học mà `pronunciations.stressed_index` khác `NULL` (của đúng IPA đã publish). Câu hỏi dùng nghĩa đó, chọn theo seed |
| Chính tả | Có ít nhất một dòng `word_misspellings` |
| Câu cược | Từ 6 chữ cái và 2 âm tiết trở lên, có nghĩa đã học hỏi trọng âm được (và có câu ví dụ, khi các nghĩa của từ nhấn khác nhau), và ghép được ít nhất hai lỗi chính tả nằm sau âm tiết đầu (mục "Câu cược") |

### So sánh hai từ (luật 7)

Từ đứng trước thắng ở tiêu chí đầu tiên có khác biệt:

1. Chưa dùng trong đề này.
2. Không có trong đề gần nhất.
3. Có `is_missed` ở bất kỳ kiểu nào, nếu chặng này chưa có từ từng sai.
4. `last_asked_turn` ở kiểu này nhỏ nhất; chưa gặp đứng đầu.
5. `learned_at` mới nhất.
6. Hash của seed và `word_id`.

### Các bước

1. **Trọng âm và chính tả:** chặng có ít từ hợp lệ hơn được chọn trước, để chặng kia không lấy mất từ của nó.
   - Nếu 3 câu trọng âm đầu nhấn cùng vị trí thì câu thứ 4 chọn từ nhấn vị trí khác, chưa dùng trong đề và không có trong đề gần nhất; không có thì chọn bình thường.
   - Chính tả có tối đa 2 câu đổi nguyên âm (luật 11): chữ sai và chữ đúng đều thuộc `a e i o u y`. Câu thứ ba chọn lỗi kiểu khác, của từ khác hoặc lỗi khác của chính từ đó; không có thì chọn bình thường.
2. **Câu cược tạm:** một từ chưa dùng, khác đuôi (4 chữ cuối) với từ cược gần nhất trong `puzzle_words`. Không có từ khác đuôi thì lượt này không có câu cược.
3. **Nối:** 6 từ, không trùng nghĩa hiển thị, tránh từ của câu cược.
4. **Nếu không đủ 6 cặp, hoặc có từ nằm ở hai chặng,** đề thuộc loại dùng lại từ: chọn lại chặng nối mà không tránh từ của câu cược. Từ của câu cược vì thế xuất hiện trong đề thì bỏ câu cược.
5. **Thứ tự chặng:** dùng lại từ thì cố định chính tả → trọng âm → nối. Còn lại, chọn một trong 6 cách xếp theo `number` của lượt. Chặng 0 câu bị bỏ.
6. **Trong mỗi chặng** xếp từ dễ đến khó: CEFR của nghĩa, rồi số chữ cái.
7. **Chi tiết câu:**
   - Từ nhiều nghĩa đã học: seed chọn một nghĩa. Ở chặng nối, chọn nghĩa chưa trùng với cặp khác.
   - Chính tả: tránh `last_misspelling_id` nếu từ có lỗi khác. Câu nào cũng có 4 chữ rồi `''` (xoá) ở cuối (`fixLetters`). Dữ liệu có chữ đúng và 2 chữ nhiễu (lỗi thừa chữ: 2 chữ nhiễu); phần còn thiếu là chữ trông/đọc gần giống chữ sai do server sinh, luôn sai (chỉ chữ đúng mới ra lemma ở chỗ đó; thay chữ thừa bằng chữ nào thì từ vẫn dài hơn một chữ). Nếu chỉ lỗi thừa chữ mới có "Xoá" thì thấy nó là biết đáp án; "Xoá" lại hiếm khi đúng nên riêng phần chữ phải giữ đoán mò ở 1/4. Seed trộn thứ tự 4 chữ. Câu cược không dùng các cách sửa này: app mở bàn phím a–z và Xoá cho mọi chữ.

Bước 3 khi chọn 6 từ theo thứ tự ưu tiên có thể mắc kẹt vì trùng nghĩa với từ nhiều nghĩa. Lúc đó thử lại với từng nghĩa đã học còn lại. Cách đếm ở mục 4 phải dùng chung hàm này, để `ready` luôn đồng nghĩa với ghép được 6 cặp.

### Câu cược

Một từ, hai bước: sửa hết lỗi chính tả, rồi chạm âm tiết được nhấn. Người chơi không được biết có mấy chữ sai.

- Seed chọn **1, 2 hoặc 3 lỗi** theo `wager.errorWeights` (25/50/25), không quá số lỗi ghép được của từ. Mọi từ cược đều phải ghép được ít nhất hai lỗi, nên không từ nào để lộ là chỉ có một lỗi.
- **Ghép lỗi:** mỗi dòng `word_misspellings` là một chỗ sửa so với lemma. Áp các chỗ đã chọn từ cuối từ về đầu từ, rồi tính lại `wrongIndex` trên từ đã ghép. Hai lỗi ghép được với nhau khi giữa chúng còn ít nhất một chữ đúng.
- **Giữ nguyên âm tiết đầu:** câu cược chỉ ghép các lỗi có `wrongIndex` từ độ dài `syllables[0]` trở đi (lỗi thừa chữ ở đầu âm tiết thứ hai vẫn được). Luật này được nói thẳng trên màn hình (`lockedLetters`), để người mới và người chơi lâu biết như nhau; nó giống nhau cho mọi từ nên không phải gợi ý. Không có gợi ý nào khác, nên người chơi phải tự nhận ra từ; nhận ra từ dựa chủ yếu vào phần đầu từ, nên làm méo âm tiết đầu (*cummunety*) biến câu cược thành đoán từ, độ khó khi đó theo từ chứ không theo trình độ. Giữ nó (*communety*) thì câu cược chỉ còn đo chính tả và trọng âm.
- Kiểm tra lại bằng hàm thuần: áp đủ các cách sửa đúng thì phải ra lemma, thiếu một cách thì không.
- Không có câu cược khi bộ tranh chỉ còn thiếu 1 mảnh, hoặc không còn mảnh nào để giành.

Từ ghép nhiều lỗi không được kiểm tra có trùng từ thật hay không. Từng lỗi đã được kiểm tra lúc nạp, và từ 6 chữ cái trở lên có hai chỗ sai hiếm khi là từ thật.

### Đề của lần chơi lại

`replaySetOrder(plan, seed)` nhận đề của lần đầu và trả đề mới: cùng câu, đổi thứ tự câu trong từng chặng, vị trí thẻ nối và thứ tự cách sửa (`''` vẫn đứng cuối). Không có câu cược. Thứ tự chặng giữ nguyên, vì đề dùng lại từ phải theo luật 8.

Lần chơi lại **bắt đầu từ chặng lần đầu đã hết mạng** (`plan.startStage`), với đủ mạng; các chặng trước tính là đã qua và không có event. Chặng đó lấy từ `commit_response.result.lostStage` của lần chơi đầu. Lần chơi đầu commit trước khi có trường này thì không có `startStage` và chơi lại từ chặng đầu như cũ. Không hồi mạng để chơi tiếp câu đang dở: muốn có mảnh vẫn phải qua trọn một chặng với đủ mạng.

### Kết quả mong đợi theo số từ

Giả sử đủ từ hợp trọng âm và chính tả:

| Số từ | Đề |
|---|---|
| 6 | Đủ ba chặng, dùng lại từ. Gần như không có câu cược. Lượt sau gần như cùng các từ này nếu không học từ mới |
| 14 | Có thể không dùng lại từ trong đề. Lượt sau vẫn gặp lại hầu hết |
| 28 trở lên | Hai lượt liên tiếp có thể không trùng từ |

## 6. Bộ tranh

Mỗi năm admin nhập một bộ qua Admin API, không cần deploy. Bộ lưu ở hai bảng:

```sql
CREATE TABLE puzzle_sets (
  id          VARCHAR(16) PRIMARY KEY,   -- ví dụ '2027'; chữ thường, số, '-'
  released_on DATE,                      -- NULL: nháp; ngày tương lai: hẹn ra mắt (UTC)
  created_at, updated_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE puzzle_pictures (
  set_id      VARCHAR(16) REFERENCES puzzle_sets(id) ON DELETE CASCADE,
  picture     SMALLINT CHECK (picture >= 1),          -- số bức không cố định, thường 12
  pieces      SMALLINT CHECK (pieces IN (5, 8, 10, 15)),
  piece_order JSONB,                                  -- thứ tự đưa mảnh vào khay, chủ thể sau cùng
  image_url   TEXT,                                   -- URL trên R2
  names       JSONB,                                  -- { "vi": "Cá voi trên bến cảng", "en": "…" }
  PRIMARY KEY (set_id, picture)
);
```

`puzzle_turns.set_id` và `puzzle_placements.set_id` tham chiếu `puzzle_sets`.

**Nhập một bộ** (`@AdminOnly`, đường dẫn `/admin/puzzle-sets`):

1. `POST /admin/puzzle-sets` `{ "id": "2027" }`: tạo bộ nháp.
2. `PUT /admin/puzzle-sets/2027/pictures/{n}` `{ "pieces": 8, "order": [...], "names": { ... } }`: thêm hoặc sửa bức `n`, từ 1. Ở bản nháp, `names` có thể thiếu ngôn ngữ.
3. `POST /admin/puzzle-sets/2027/pictures/{n}/image`, multipart, field `image`: JPEG hoặc PNG vuông, ít nhất 2048 px, tối đa 15 MB. Ảnh lưu trên R2 ở `puzzle/<set>/<n>-<hash>.<ext>`; đổi ảnh thì URL đổi theo, nên app không giữ nhầm ảnh cũ trong cache.
4. `GET /admin/puzzle-sets/2027`: `problems` liệt kê những gì còn thiếu (bức đánh số không liền nhau, thiếu ảnh, thiếu tên, `order` sai). Rỗng là ra mắt được.
5. `PUT /admin/puzzle-sets/2027/release` `{ "releasedOn": "2027-01-01" }`: ra mắt, hoặc hẹn ngày. Còn `problems` thì trả `422 PUBLICATION_INVALID`.

Sau khi ra mắt chỉ được đổi tên và ảnh. Thêm hay xoá bức, đổi `pieces` hay `order` đều trả `409 CONTENT_LOCKED`. Đổi ngày ra mắt hoặc rút về nháp (`releasedOn: null`) chỉ được khi chưa người học nào chơi bộ đó. Chỉ xoá được bộ nháp. `GET /admin/puzzle-sets` liệt kê mọi bộ, kèm `inUse`, `learners` (số người học đang chơi) và `problems`.

- **Ảnh trên R2, không đóng trong app:** bộ mới ra mắt không cần cập nhật app, và app nhẹ hơn. App tải trước ảnh của bức đang ghép và lưu lại.
- **Số bức, số mảnh mỗi bức và `order` không được đổi sau khi ra mắt.** Mức 5, 8, 10, 15. Bộ 12 bức mỗi mức 3 bức thì tổng 114 mảnh. App lấy số bức từ `pictures`, không ghi cứng 12.
- **Hình bốn khuôn cắt nằm trong app,** và là hợp đồng chung: mảnh đánh số từ 0, trái sang phải, trên xuống dưới. iOS và Android dùng cùng một file đường cắt.

**Năm là tên của bộ, không phải hạn chót.** Bộ nhận mảnh của một lượt, chọn lúc tạo lượt:

1. bộ đang ghép dở;
2. nếu không có, bộ mới nhất đã ra mắt mà người học chưa xong;
3. nếu không có, `set_id = NULL`: lượt chỉ để luyện từ.

Vì vậy bộ 2028 ra mắt thì người đang ghép bộ 2027 vẫn ghép tiếp, xong mới sang. Người mới vào năm 2028 bắt đầu bằng bộ 2028, xong thì còn bộ 2027.

Lượt đang mở, đang được chơi lại hoặc còn mảnh chờ thì vẫn thuộc bộ đã chọn lúc tạo lượt, kể cả khi bộ mới ra mắt giữa chừng.

**Khay** là 3 mảnh đầu tiên trong `order` chưa được ghép của bức hiện tại. Ghép một mảnh thì mảnh kế tiếp vào khay; hai mảnh không chọn tự nhiên ở lại.

## 7. API

### `GET /v1/me/puzzle`

Chỉ đọc. Dùng cho card ở Trang chủ, màn chính và khối xem trước ở Hồ sơ. Phần đếm từ đọc tối đa `unlockScanLimit` (50) nghĩa.

```jsonc
{ "state": "waiting",
  "wordsNeeded": 0,
  "studyDaysNeeded": 1,          // null khi chưa đếm: trước lượt đầu, đang chơi lần đầu, hoặc cờ tắt
  "studyTodayCounts": true,      // hôm nay chưa học, và học hôm nay thì được tính
  "turnId": null,                // lượt đang có lần chơi chưa commit, hoặc lượt được chơi lại
  "replayRequiresAd": null,      // chỉ khác null khi state = "replay"
  "replaySegment": null,         // state = "replay": chặng lần chơi lại bắt đầu ("match" | "stress" | "spelling"); null nếu chơi lại cả lượt
  "waitingPieces": 0,
  "set": {                       // bộ đang ghép; đã đủ mọi bộ thì là bộ vừa xong gần nhất; null khi chưa bộ nào ra mắt
    "id": "2027", "isComplete": false, "completedPictures": 4,
    "pictures": [ /* mọi bức của bộ, cùng dạng với GET /v1/me/puzzle/collection */ ],
    "current": { "picture": 5, "tray": [0, 2, 1] } } }   // null khi isComplete
```

- "Học hôm nay để chơi tiếp" khi `studyDaysNeeded = 1` và `studyTodayCounts`. Còn lại là "Học thêm N ngày để chơi tiếp".
- `set.isComplete`: card và màn chính chuyển sang kiểu "Bạn đã sưu tập đủ bộ tranh năm …".
- `studyTodayCounts` là `false` khi hôm nay đã học, hoặc hôm nay đã dùng để mở lượt vừa chơi.

### `POST /v1/puzzle/turns`

Gọi khi mở màn chính lúc `state = ready`, body `{}`. `201` khi tạo mới. `200` với đúng đề cũ khi đang có lần chơi chưa commit, kể cả lần chơi lại. Khoá dòng `app_user` trước khi tạo, nên hai máy bấm cùng lúc vẫn nhận cùng một đề.

```jsonc
{ "turnId": "...", "attemptId": "...", "kind": "first", "policyVersion": "puzzle-trial-v1", "explanationLocale": "vi-VN",
  "rules": { "hearts": 3, "visiblePairs": 4 },
  "reward": { "pieces": 1, "wagerPieces": 2 },   // { 0, 0 } khi không còn mảnh để giành
  "order": ["spelling", "stress", "match"],
  "match":    [{ "id": "q1", "word": "salary", "meaning": "lương", "audioUrl": null }],
  "stress":   [{ "id": "q7", "word": "record", "meaning": "thu âm", "partOfSpeech": "verb", "ipa": "/rɪˈkɔːrd/", "audioUrl": null,
                 "syllables": ["rec", "ord"], "stressedIndex": 1 },
               { "id": "q8", "word": "expensive", "meaning": null, "partOfSpeech": null, "ipa": "/ɪkˈspensɪv/", "audioUrl": null,   // mọi nghĩa nhấn như nhau
                 "syllables": ["ex", "pen", "sive"], "stressedIndex": 1 }],
  "spelling": [{ "id": "q11", "word": "salary", "meaning": "lương", "audioUrl": null,
                 "shown": "salery", "wrongIndex": 3, "fixes": ["i", "a", "o"], "correctFix": "a" }],
  "wager": { "id": "q14", "word": "prescription", "ipa": "/prɪˈskrɪpʃn/", "audioUrl": null,   // null: không có câu cược
             "context": null,   // { "text", "start", "end" } khi các nghĩa của từ nhấn khác nhau
             "shown": "preskripsion", "lockedLetters": 3,
             "errors": [{ "wrongIndex": 4, "fixes": ["s", "c", "g", "q", ""], "correctFix": "c" },
                        { "wrongIndex": 8, "fixes": ["c", "t", "z", "x", ""], "correctFix": "t" }],
             "syllables": ["pre", "scrip", "tion"], "stressedIndex": 1 },
  "notice": { "repeatsWords": true, "isShort": true } }
```

Trọng âm theo từng nghĩa (*record*: danh từ ˈrec·ord, động từ re·ˈcord). Khi các nghĩa của từ nhấn khác nhau (tính trên mọi nghĩa người học thấy được, kể cả nghĩa chưa học, IPA en-US), câu trọng âm ghi rõ nghĩa đang hỏi: `meaning` (gloss theo ngôn ngữ giải thích) và `partOfSpeech`. Mọi nghĩa nhấn cùng một chỗ thì hai trường này là `null` và app không hiện gì, vì nêu nghĩa không giúp gì. Câu cược thì không ghi thẳng ra mà đưa `context` (cũng `null` khi trọng âm không đổi theo nghĩa), một câu ví dụ của đúng nghĩa đó, để người học tự đoán. App chỉ hiện câu này ở bước trọng âm, khi từ đã viết đúng, và tô đoạn `text[start, end)` (offset UTF-16). Bước sửa chính tả không hiện nó: chính tả không phụ thuộc nghĩa, và câu ví dụ sẽ gợi ra từ. Khi cần `context`, câu cược chỉ chọn nghĩa nào có ví dụ.

`wordId`, `meaningId` và id lỗi chính tả chỉ nằm trong `plan` lưu ở server. `audioUrl` là `null` thì app dùng giọng của máy. App không được hiện số phần tử của `errors`, kể cả qua VoiceOver. `wrongIndex` luôn tính trên `shown` ban đầu, không đổi khi một chữ khác bị xoá. `lockedLetters` chữ đầu (âm tiết đầu) luôn đúng: app hiện chúng ở dạng khoá, không sửa được, và lần cược đầu tiên nói rõ "Âm tiết đầu luôn đúng". Đề đóng băng trước luật này không có trường đó, coi là 0.

**`notice`** là dữ liệu cho popover ⓘ. App viết câu chữ bằng ngôn ngữ giao diện:

- `repeatsWords`: có từ dùng hai lần trong đề, hoặc có từ của đề gần nhất.
- `isShort`: dưới 4 câu trọng âm, dưới 3 câu chính tả, hoặc không có câu cược vì thiếu từ phù hợp. Không có câu cược vì gần đủ bộ thì không tính.

### `POST /v1/puzzle/turns/{turnId}/replay`

Body `{ "grant": "ad" | "ad_unavailable" }`, hoặc `{}` khi `replayRequiresAd = false`. Trả cùng dạng với trên, `kind: "replay"`, `wager: null`, thêm `startSegment` (chặng bắt đầu, bằng `replaySegment`; không có thì chơi từ chặng đầu). App bắt đầu ở chặng đó, các chặng trước tính là đã xong trên thanh tiến độ. Gọi lại thì nhận đúng đề đã tạo.

- Chỉ được khi `state = replay`. Lượt mới đã mở thì lần chơi lại hết hạn.
- Đã tạo lần chơi lại thì nó không hết hạn; lượt mới chờ đến khi commit xong.
- **Cần quảng cáo** khi người học có `plan.limits` và `AD_EVERY_SESSIONS > 0`. Tắt quảng cáo toàn app thì chơi lại cũng không cần quảng cáo, nên không có thêm công tắc.
- `replay_grant` lưu lại để biết bao nhiêu lần quảng cáo không tải được. Không cần quảng cáo thì lưu `not_required`, dù app gửi gì.

### `POST /v1/puzzle/attempts/{attemptId}/commit`

Chỉ gửi khi lần chơi đã kết thúc.

```jsonc
{ "endedAt": "2026-12-04T13:20:11.000Z",
  "segmentSeconds": { "spelling": 31, "stress": 40, "match": 28, "wager": 22 },
  "events": [
    { "seq": 1, "type": "spelling", "questionId": "q11", "letterIndex": 3, "fix": "a" },
    { "seq": 2, "type": "spelling", "questionId": "q12", "letterIndex": 0 },     // chạm nhầm chữ, không có fix
    { "seq": 3, "type": "stress", "questionId": "q7", "syllableIndex": 1 },
    { "seq": 4, "type": "match", "wordQuestionId": "q1", "meaningQuestionId": "q1" },
    // …
    { "seq": 14, "type": "wager", "accepted": true },
    { "seq": 15, "type": "wager_letter", "letterIndex": 2, "fix": "e" },
    { "seq": 16, "type": "wager_letter", "letterIndex": 7, "fix": "p" },
    { "seq": 17, "type": "wager_word_done" },                                    // "Từ này đúng rồi"
    { "seq": 18, "type": "wager_stress", "syllableIndex": 1 } ] }
```

```jsonc
{ "attemptId": "...", "status": "committed",
  "result": { "outcome": "wager_won", "heartsLeft": 1, "pieces": 2, "waitingPieces": 2, "canReplay": false } }
```

Khi `outcome = out_of_hearts`, `result` có thêm `lostStage`: chặng đã hết mạng.

**Server chấm lại** bằng hàm thuần `replayEvents(plan, events)`:

- Câu phải đúng thứ tự trong `plan`, mỗi câu trọng âm và chính tả đúng một event. Nối sai thì được nối lại; cặp đã nối đúng không xuất hiện nữa. Server không kiểm tra thẻ nào đang hiện trên bàn.
- Lỗi thừa một chữ đôi thì chạm chữ nào trong cặp cũng đúng, ở cả chính tả và câu cược.
- Sai trừ một mạng. Hết mạng là `out_of_hearts`, và event sau đó không hợp lệ.
- Đề có `startStage` (lần chơi lại) thì chấm từ chặng đó; event của chặng trước nó là không hợp lệ.
- Qua ba chặng: không có câu cược hoặc `accepted: false` là `cleared`.
- **Câu cược:** `wager_letter` thay một chữ bất kỳ, kể cả chữ đúng, bằng một chữ a–z hoặc `''`; thay lại về chữ gốc là được. Không có event nào thua ngay ở bước này: `wager_word_done` mới chấm, từ sau các lần thay phải đúng lemma. Sau đó chạm sai âm tiết là thua. Chữ đã xoá vẫn nhận `wager_letter`: nút "Hoàn tác" của app gửi lại chữ trước đó, ở chữ đã xoá cũng vậy. Sửa chữ trong `lockedLetters` là không hợp lệ. Thắng khi cả hai bước đúng.
- Cách thay cho chữ đúng do app tự sinh (chữ trông hoặc đọc gần giống, cố định theo vị trí), nên server không kiểm tra chữ được chọn có nằm trong 3 lựa chọn đã hiện hay không.
- Từ bị tính là sai: trọng âm, chính tả và câu cược là từ của câu đó; nối là từ của thẻ tiếng Anh.

| `outcome` | Mảnh |
|---|---|
| `cleared` | `reward.pieces` |
| `wager_won` | `reward.wagerPieces` |
| `wager_lost`, `out_of_hearts` | 0 |

`canReplay` chỉ đúng khi lần chơi đầu `out_of_hearts`, lượt có mảnh để giành và chưa có lượt mới. Thua cược không được chơi lại.

**Ghi trong cùng transaction,** sau khi khoá dòng `app_user`:

1. Cập nhật `puzzle_attempts`.
2. Lần chơi đầu: ghi `first_ended_on` và `next_turn_days = PUZZLE_STUDY_DAYS_PER_TURN`. `first_ended_on` là ngày của `endedAt` theo múi giờ người học, sau khi ép `endedAt` vào khoảng từ `issued_at` đến hiện tại. Nhờ vậy chơi lúc mất mạng rồi commit muộn không mất ngày học nào.
3. Upsert `puzzle_words` cho các câu **đã trả lời**, bằng một câu `INSERT ... ON CONFLICT`. Câu chưa tới không tính là đã gặp.
4. Từ có lần sai thì `is_missed = true` ở kiểu đã sai. Lần chơi **đầu** không sai lần nào thì xoá `is_missed` của từ đó ở mọi kiểu. Lần chơi lại không xoá, vì người chơi vừa được xem đáp án.

**Idempotent:** gửi lại đúng body cũ thì nhận lại response cũ. Body khác thì `409`. App mã hoá body một lần rồi dùng lại. Commit không có thời hạn, và vẫn chạy khi cờ đã tắt.

### `POST /v1/puzzle/placements`

Gọi sau mỗi mảnh ghép đúng. Lần ghép sai không gửi.

```jsonc
// Request
{ "setId": "2027", "picture": 5, "piece": 2 }
// Response
{ "waitingPieces": 1, "pictureCompleted": false, "setCompleted": false,
  "current": { "picture": 5, "tray": [0, 1] } }       // null khi đủ bộ
```

- Khoá dòng `app_user`. Phải còn mảnh chờ, đúng bức hiện tại của bộ đang ghép, và mảnh nằm trong khay. Mảnh đã ghép rồi thì trả `200` với trạng thái hiện tại, không trừ thêm.
- Hai mảnh thì gọi hai lần, theo thứ tự. Mất mạng thì app giữ hàng đợi và gửi trước khi mở lượt mới.
- Còn mảnh chờ thì không tạo được lượt mới. Nhờ vậy lúc tạo lượt, số mảnh còn thiếu của bộ luôn chính xác, và không bao giờ kiếm thừa mảnh.

### `GET /v1/me/puzzle/collection`

Màn Bộ sưu tập, mở từ màn chính hoặc Hồ sơ. Trả các bộ người học đã bắt đầu và bộ hiện tại, mới nhất trước.

```jsonc
{ "sets": [{ "id": "2027", "isComplete": false, "completedPictures": 4,
    "pictures": [
      { "picture": 1, "pieces": 5, "placed": [0, 1, 2, 3, 4], "imageUrl": "https://…/01.jpg", "names": { "vi": "…", "en": "…" } },
      { "picture": 5, "pieces": 8, "placed": [3, 5, 6], "imageUrl": "https://…/05.jpg", "names": null },
      { "picture": 6, "pieces": 8, "placed": [], "imageUrl": null, "names": null } ] }] }
```

`names` chỉ có khi bức đã xong. `imageUrl` chỉ có ở bức đã xong và bức hiện tại.

### Lỗi

| HTTP | `code` | App xử lý |
|---|---|---|
| 403 | `PUZZLE_DISABLED` | Chỉ chặn tạo lượt mới và chơi lại. Tải lại |
| 404 | `PUZZLE_NOT_FOUND` | Xoá tiến độ trên máy, tải lại |
| 409 | `PUZZLE_LOCKED` | `details.wordsNeeded`. Tải lại |
| 409 | `PUZZLE_TURN_NOT_READY` | `details.studyDaysNeeded`. Tải lại |
| 409 | `PUZZLE_PIECES_WAITING` | Ghép mảnh chờ trước |
| 409 | `PUZZLE_REPLAY_UNAVAILABLE` | Đã chơi lại, đã có lượt mới, hoặc lượt không hết mạng. Tải lại |
| 409 | `PUZZLE_COMMIT_CONFLICT` | Đã commit từ máy khác. Tải lại, bỏ tiến độ trên máy |
| 409 | `PUZZLE_PLACEMENT_INVALID` | Không còn mảnh chờ, sai bức hoặc mảnh không ở trong khay. Tải lại |
| 422 | `PUZZLE_AD_REQUIRED` | Thiếu `grant`. Tải lại, gói của người học có thể vừa đổi |
| 422 | `PUZZLE_INVALID_EVENTS` | App và server lệch luật. Bỏ lần chơi, log `requestId` |

Sau `PUZZLE_INVALID_EVENTS`, lần chơi vẫn chưa commit, nên mở lại nhận đúng đề cũ và chơi từ câu đầu.

## 8. Cấu hình

Env, đổi không cần sửa code:

```ts
PUZZLE_CHALLENGE_ENABLED: z.stringbool().default(false),
PUZZLE_STUDY_DAYS_PER_TURN: z.coerce.number().int().min(1).default(2),
```

`POLICY`:

```ts
puzzle: {
  version: 'puzzle-trial-v1',
  minWords: 6,
  questions: { match: 6, stress: 4, spelling: 3, maxVowelSwaps: 2 },
  hearts: 3, visiblePairs: 4,
  reward: { pieces: 1, wagerPieces: 2 },
  wager: { minSyllables: 2, minLetters: 6, errorWeights: { 1: 25, 2: 50, 3: 25 } },
  traySize: 3, maxEvents: 60,
  poolScanLimit: 500, unlockScanLimit: 50, eventsRetentionDays: 90,
}
```

Số mạng và phần thưởng được đóng băng trong `plan`, nên đổi cấu hình không ảnh hưởng lượt đang mở.

## 9. Số liệu cần theo dõi

Đều lấy được từ `puzzle_attempts` và `puzzle_turns`, không cần bảng thống kê:

| Số liệu | Mục tiêu | Lệch thì chỉnh |
|---|---|---|
| Lần chơi đầu `out_of_hearts` | 15–20% | Độ khó của câu. Không chỉnh theo doanh thu quảng cáo |
| Thắng khi đã nhận cược | 50–60% | `wager.errorWeights` |
| Tỷ lệ nhận cược | Có cả người cược và người dừng | `wager` |
| Mảnh trung bình mỗi lượt | Khoảng 1 | Số mảnh mỗi bức, chỉ trước khi ra mắt; sau đó là `PUZZLE_STUDY_DAYS_PER_TURN` |
| `ad_unavailable` trên tổng lần chơi lại của gói free | Thấp | Cấu hình AdMob |

Thắng cược theo từng số lỗi đọc từ `plan`, nên phải tính trong 90 ngày.

## 10. Test cần có

**`composeSet`**
- 6, 7, 9, 13, 14, 28 và 500 từ: luôn có 6 cặp, không lặp từ trong một chặng, không trùng nghĩa trên bàn nối.
- Đề dùng lại từ: thứ tự là chính tả → trọng âm → nối, và từ cược không có trong đề.
- 6 từ đều một âm tiết: không có chặng trọng âm và câu cược.
- Ít từ hợp chính tả và đều hợp trọng âm: chặng trọng âm không lấy mất.
- Có lỗi kiểu khác thì không quá 2 câu đổi nguyên âm.
- Câu cược: 1, 2, 3 lỗi, gồm cả lỗi xoá chữ đứng trước lỗi thay chữ; áp đủ cách sửa ra đúng lemma. Hai lượt liền nhau khác đuôi.
- Cùng seed và pool thì ra cùng đề.

**`replayEvents`**
- Mọi đường tới từng `outcome`, gồm bấm "Từ này đúng rồi" khi còn lỗi, khi chưa sửa chữ nào, khi đã thay một chữ đúng, và khi thay rồi đổi về chữ gốc.
- Fixture sinh từ code server (`test/fixtures/puzzle-replay.json`), dùng chung cho test của iOS và Android, như `MatchMadnessBackendParityTests`. Đổi luật thì chạy `pnpm test:unit -u` rồi chép lại sang app.

**Ngày học**
- Học khi đang giữ lượt không được cộng. Ngày đã dùng để mở lượt không tính lại.
- Học rồi chơi và chơi rồi học trong cùng một ngày cho cùng kết quả.
- Nhiều buổi trong một ngày tính là một. Các ngày không liền nhau vẫn cộng.
- Đổi `PUZZLE_STUDY_DAYS_PER_TURN` giữa lúc đang đếm: lượt đó giữ số cũ.
- Commit muộn vẫn tính các ngày đã học từ `endedAt`.
- Số ngày khớp `activeDays` của Hành trình với cùng dữ liệu.

**API**
- Hai request tạo lượt, chơi lại hoặc ghép mảnh cùng lúc.
- Chơi lại: free có và không có `grant`, Premium, quảng cáo tắt, sau khi thua cược, sau khi lượt mới đã mở.
- Ghép: mảnh ngoài khay, ghép lại mảnh cũ, hai mảnh bắc qua hai bức.
- Bộ còn thiếu 1 mảnh: không có câu cược. Đủ bộ: lượt sau không có mảnh và không chơi lại.
- Ra mắt bộ mới khi đang ghép dở bộ cũ, khi đã xong bộ cũ, và với người mới.
- Tắt cờ: vẫn commit, ghép và xem được bộ sưu tập.
- Số query không tăng theo số từ đã học.
- Commit không đổi `user_meaning_progress`, LP, tiến độ phát âm hay số ngày học.

## 11. Thứ tự làm

1. Nội dung: `0034_word_forms.sql` (xong), kiểm tra và bước nạp (`pnpm content load`, xong). Pipeline chạy song song từ đây.
2. Migration cho bốn bảng `puzzle_*`: `0035_puzzle.sql` (xong).
3. `composeSet`, `replaySetOrder`, `replayEvents`, cách tính ngày học, và test (xong).
4. API, job dọn dữ liệu, `FRONTEND_FLOW.md`, `DECISIONS.md` (xong).
5. App nối API, màn ghép tranh, bộ sưu tập, quảng cáo có thưởng, card ở Trang chủ và khối ở Hồ sơ.
6. Admin nhập và ra mắt bộ tranh đầu tiên (mục 6), đủ tên tranh ở mọi ngôn ngữ và nội dung của kho từ thì bật `PUZZLE_CHALLENGE_ENABLED`.
