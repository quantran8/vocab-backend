# Vocab Flow: hướng dẫn tích hợp cho Frontend

Flow từ đăng nhập đến hoàn thành một session practice, và chi tiết từng template. Trạng thái: khớp code backend v0.4 (spec v0.4 chưa được duyệt, các số liệu policy là giá trị thử nghiệm).

Quy ước chung:

- Base path `/v1`. Body và response là JSON, camelCase. Id là UUID v7 dạng string, **trừ** `option/tile/pair id` bên trong task là số nguyên.
- Mọi route yêu cầu `Authorization: Bearer <accessToken>` trừ `/v1/auth/*` và `/v1/public/*` (§3.1).
- Không gửi `userId` ở bất kỳ đâu. Backend lấy user từ token. User được tạo tự động ở request đầu tiên có token hợp lệ.
- App gửi header `X-Client-Platform: ios` hoặc `android` với mọi request (không phân biệt hoa thường; giá trị khác bị bỏ qua). Hiện server chỉ dùng nó cho thuộc tính `platform` của event `session_completed` (docs/DECISIONS.md "Product analytics").
- Thời gian trả về là ISO 8601 UTC.
- Swagger: `/docs`.

## 1. Tổng quan flow

```
Onboarding trước khi đăng ký (§3.1), chưa có token:
        GET /public/placement-test + POST /public/placement-test/score → GET /public/catalog/collections
        │      (lưu lựa chọn trên máy)
        ▼
signup / login / google / apple ──► token
        │
        ▼
GET /me ──► (chưa có level/scope?) ──► gửi lựa chọn đã lưu:
        │      [PUT /me/levels, chỉ bộ theo trình độ] → PUT /me/scope → PUT /me/settings
        │      (đã có scope: tài khoản cũ, bỏ lựa chọn trên máy)
        ▼
GET /me/learn-home ──► chọn mode
        │
        ▼
POST /sessions/plan ──► steps[] (learn + practice)
        │
        ▼
Client chạy từng step, chấm ngay tại máy, ghi lại events
        │   (recording: POST /sessions/{id}/recording-assess)
        ▼
POST /sessions/{id}/commit ──► summary
```

Nguyên tắc quan trọng nhất: **client chấm đúng/sai ngay lập tức** bằng khối `evaluation` trong payload để phản hồi tức thì, nhưng backend **chấm lại toàn bộ từ danh sách events** khi commit. Kết quả học tập chỉ được tính khi commit thành công. Client không gửi "đúng/sai", chỉ gửi những gì người dùng đã làm.

## 2. Auth

Backend proxy sang Supabase Auth. Mọi route đều public.

| Endpoint                       | Body                                           | Response                              |
| ------------------------------ | ---------------------------------------------- | ------------------------------------- |
| `POST /v1/auth/signup`         | `{email, password}`                            | `201 {session, confirmationRequired}` |
| `POST /v1/auth/login`          | `{email, password}`                            | `200 session`                         |
| `POST /v1/auth/google`         | `{idToken, nonce?}`                            | `200 session`                         |
| `POST /v1/auth/apple`          | `{idToken, nonce?}`                            | `200 session`                         |
| `POST /v1/auth/apple/callback` | form Apple post (`id_token`, `state`, `error`) | `303` về app Android                  |
| `POST /v1/auth/recover`        | `{email}`                                      | `200 {sent: true}`                    |
| `POST /v1/auth/recover/verify` | `{email, code, password}`                      | `200 session`                         |
| `POST /v1/auth/refresh`        | `{refreshToken}`                               | `200 session`                         |

```jsonc
// session
{
  "accessToken": "...",
  "refreshToken": "...",
  "expiresIn": 3600,
  "user": { "id": "<supabase user id>", "email": "a@b.com" },
}
```

- Password 8–72 ký tự. Mật khẩu tạo mới (`signup`, `recover/verify`, `PUT /me/password`) còn phải có ít nhất một chữ cái và một chữ số, nếu không trả `400 VALIDATION_FAILED`. `login` chỉ kiểm tra độ dài. Email được backend trim và lowercase.
- **Signup:** nếu project bật xác nhận email, response là `{session: null, confirmationRequired: true}`. Hiện màn "kiểm tra email", sau khi xác nhận thì gọi `login`.
- **Google:** dùng Google Sign-In SDK trên iOS lấy ID token, gửi `idToken`. Nếu SDK yêu cầu nonce, gửi nonce **gốc** (chưa hash) vào `nonce`. Không có redirect OAuth.
- **Apple:** Sign in with Apple trên iOS lấy `identityToken`, gửi vào `idToken`. Gửi SHA-256 của nonce cho Apple, nonce **gốc** vào `nonce`. Supabase phải bật provider Apple với bundle ID của app làm client ID.
- **Apple trên Android (web flow):** app mở `https://appleid.apple.com/auth/authorize` trong Custom Tab với client ID là **Services ID**, `response_type=code id_token`, `response_mode=form_post`, `scope=email`, `state` ngẫu nhiên và nonce đã hash. Return URL của Services ID là `…/v1/auth/apple/callback`: Apple post form về đây, backend chỉ giữ `id_token`, `state`, `error` (bỏ `code`, `user`), không xác thực gì và trả `303` tới `intent://callback?…#Intent;package=<APPLE_ANDROID_PACKAGE>;scheme=syll-apple;end`. App kiểm tra `state` rồi gọi `POST /v1/auth/apple` như iOS. Supabase: thêm Services ID vào **Client IDs** của provider Apple.
- **Quên mật khẩu:** `recover` gửi email chứa mã (template "Reset Password" của Supabase phải có `{{ .Token }}`). Luôn trả `200` dù email có tài khoản hay không. App hỏi mã + mật khẩu mới rồi gọi `recover/verify`: đúng mã thì đặt mật khẩu mới và trả session (đăng nhập luôn). Sai hoặc hết hạn: `400 RESET_CODE_INVALID`.
- **Đổi mật khẩu:** `PUT /v1/me/password` (bearer) body `{currentPassword, newPassword}` trả `200 {changed: true, session}`. **Phải lưu `session` đè lên cặp token cũ:** đổi mật khẩu làm mọi phiên khác hết hiệu lực, kể cả phiên vừa gọi, nên giữ token cũ thì app bị đăng xuất ở lần refresh kế tiếp. Sai mật khẩu hiện tại: `403 WRONG_PASSWORD` (không dùng 401 để client không đăng xuất). Tài khoản chỉ đăng nhập bằng Google/Apple chưa có mật khẩu: dùng "Quên mật khẩu" để tạo.
- **Lưu token:** Keychain. Refresh token dùng một lần, mỗi lần refresh nhận cặp token mới và phải thay cả hai.
- **Refresh:** gọi khi `expiresIn` sắp hết, hoặc khi bất kỳ request nào nhận `401 UNAUTHORIZED`: refresh một lần rồi retry request gốc một lần. Nếu refresh cũng `401` thì đăng xuất.
- Lỗi: `401 UNAUTHORIZED` (sai thông tin/token hỏng), `409 EMAIL_ALREADY_REGISTERED`, `400 VALIDATION_FAILED`, `503 AUTH_PROVIDER_UNAVAILABLE` (retryable).
- **Giới hạn tần suất:** `signup`, `login`, `google`, `apple`, `recover`, `recover/verify` dùng chung tối đa 20 request mỗi phút cho mỗi IP. Vượt thì `429 RATE_LIMITED`, kèm header `Retry-After` và `details.retryAfterSeconds`: báo user thử lại sau, không tự retry. `refresh` và `apple/callback` không bị giới hạn.

### Xoá tài khoản

`DELETE /v1/me` (cần bearer token, không có body) trả `200 { deleted: true }`.

- Xoá vĩnh viễn dữ liệu học, từ tự thêm, nghĩa riêng tư, bản sửa riêng và cả user bên Supabase Auth. Không khôi phục được, nên phải hỏi xác nhận trước khi gọi. Sau khi thành công, xoá token và dữ liệu cục bộ.
- Thao tác là tất cả hoặc không có gì: `503 AUTH_PROVIDER_UNAVAILABLE` (retryable) nghĩa là chưa có gì bị xoá, cho user thử lại.
- Access token cũ của tài khoản đã xoá nhận `401` ở mọi request và không tạo lại user. Nếu mất response rồi gọi lại, request đó cũng nhận `401`, và refresh cũng `401` nên client đăng xuất như bình thường.
- Nội dung đã thuộc kho chung vẫn được giữ, chỉ bỏ liên kết với user: từ, phát âm, audio, nghĩa thường và nghĩa riêng đã được admin duyệt.

## 3. Onboarding và cài đặt

`GET /v1/me` trả hồ sơ:

```jsonc
{
  "id": "...", "proficiencyLevel": "B1" | null,
  "settings": { "explanationLocale": "vi-VN", "uiLocale": "vi-VN", "timeZone": "...", "dailyNewWordGoal": 5, "sessionMinutes": null, "weeklySessionGoal": 7, "...": "..." },
  "scope": {
    "collectionId": "...", "organizedBy": "level | topic",
    "topicIds": ["..."],          // bộ theo chủ đề: các chủ đề đã chọn, theo thứ tự của user; bộ theo trình độ: []
    "priorityTopicIds": ["..."],  // bộ theo trình độ: chủ đề ưu tiên; bộ theo chủ đề: []
    "sequential": false           // bộ theo chủ đề: "Học lần lượt"
  } | null
}
```

User mới: `proficiencyLevel` và `scope` là `null` thì đi onboarding. Chưa có scope thì không có Meaning nào để học, plan trả về rỗng. `settings` còn có thêm vài trường nội bộ (`learningLanguage`, `updatedAt`), client bỏ qua được.

| Bước               | Request                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chọn level         | `PUT /v1/me/levels` `{proficiencyLevel: "A1".."C2"}`; level chỉ dùng để sắp xếp từ mới (từ ≥ level trước), không loại từ nào, và **chỉ khi scope là bộ theo trình độ** (§3.2)                                                                                                                                                                                                                                                                                                                                 |
| Chưa biết level    | Làm bài test ngắn thay cho bước trên, xem bên dưới                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Danh sách nội dung | `GET /v1/catalog/collections` → `{collections:[{id,slug,title,description,color,organizedBy,totalWords,…,levels,topics:[{id,slug,title,description,iosIcon,color,totalWords,…}]}]}` (đủ trường ở §3.2), đã localize theo `uiLocale`. `color` (của Collection và của Topic) là `#RRGGBB` hoặc null; `iosIcon` là tên SF Symbol hoặc null. Màu của Topic cố định theo Topic (không theo thứ hạng), dùng ở mọi nơi vẽ Topic đó (vd. §17). Null hoặc symbol không tồn tại trên máy thì app dùng màu/icon mặc định |
| Chọn phạm vi học   | `PUT /v1/me/scope`. Bộ theo trình độ: `{collectionId, priorityTopicIds?:[0..100]}`. Bộ theo chủ đề: `{collectionId, topicIds:[1..100], sequential?}`, `topicIds` theo thứ tự học. Gửi sai loại (vd. `topicIds` cho bộ theo trình độ), topic không published hoặc không thuộc collection: `400 VALIDATION_FAILED`. Trả lại scope như `GET /me` (§3.2)                                                                                                                                                          |
| Cài đặt            | `PUT /v1/me/settings` (strict, ít nhất 1 trường): `explanationLocale`, `uiLocale` (một trong 12 ngôn ngữ có nội dung: `vi-VN`, `en-US`, `hi-IN`, `es-MX`, `ja-JP`, `pt-BR`, `ko-KR`, `zh-TW`, `zh-CN`, `th-TH`, `ar-SA`, `id-ID`), `timeZone` (IANA, ví dụ `Asia/Ho_Chi_Minh`), `sessionMinutes` (5, 10 hoặc 15: chế độ Tự động), `dailyNewWordGoal` (1–30: chế độ Tự chọn), `weeklySessionGoal` (1–7), `reviewsPerSession` (1–50 hoặc `null`; `null` theo `dailyNewWordGoal`, ít nhất 5), `dailySpeaking` (boolean), `expandKnownWords` (boolean), `shareUsageData` (boolean)                                                                                     |

- `explanationLocale` (cùng 12 giá trị với `uiLocale`; app iOS gửi hai trường bằng nhau) quyết định ngôn ngữ của nghĩa và nội dung trong task. Câu hỏi và nhãn của task ("Ghép các chữ cái…", "Từ của bạn") theo `uiLocale`; locale chưa có bản dịch thì dùng tiếng Anh. Đổi locale ảnh hưởng đến session sau đó, không ảnh hưởng session đã plan.
- **Hai chế độ cỡ buổi học**, luôn đúng một trong hai trường có giá trị, trường kia `null`:
  - **Tự động:** `sessionMinutes` (5 · 10 · 15 phút). Server chia thời lượng cho ôn, từ mới và mở rộng (§13.7). Gửi `sessionMinutes` thì chuyển sang Tự động, `dailyNewWordGoal` thành `null` và override (§13.5) bị hủy.
  - **Tự chọn:** `dailyNewWordGoal` là số từ mới **mỗi session** daily, không phải mỗi ngày: hoàn tất một session thì luôn có thể plan session tiếp theo. Gửi `dailyNewWordGoal` thì chuyển sang Tự chọn, `sessionMinutes` thành `null`.
  - Gửi cả hai trong một request: 400. Muốn chuyển chế độ thì gửi trường của chế độ mới, không gửi `null`.
  - User mới (và mọi user cũ) bắt đầu ở Tự chọn với `dailyNewWordGoal: 5`, để app cũ vẫn đọc được số. **Onboarding mới** hỏi "Mỗi buổi bạn muốn học khoảng bao lâu? 5 · 10 · 15 phút" rồi gửi `sessionMinutes`; không hỏi số từ. User cũ giữ nguyên số đã chọn, không tự chuyển sang Tự động.
  - Cài đặt: "Từ mới mỗi buổi: **Tự động** · 3 · 5 · 10 · 15 · 20". Chọn Tự động thì hiện thêm lựa chọn thời lượng. Chế độ đang dùng: `learn-home.sessionSize.mode`.
- `reviewsPerSession` là số từ ôn tối đa mỗi session daily (kể cả review-only). `null` (mặc định) nghĩa là theo `dailyNewWordGoal`, nhưng không dưới 5; ở chế độ Tự động `null` nghĩa là theo thời lượng, còn số đã chọn vẫn là giới hạn trên. `GET /me` trả lại giá trị đã chọn; số đang áp dụng là `reviewLoad.dueCap` trong `learn-home`.
- `dailySpeaking` (mặc định `false`) bật bài luyện nói (`recording`) trong Daily: mỗi từ mới có một lượt đọc to, và tối đa `5` từ ôn mỗi session có thêm một lượt (ưu tiên từ lần trước nói trượt → chưa thử → đang luyện → `fluent`, như `speaking_practice`). Hỏi ở bước onboarding và cho đổi bất cứ lúc nào trong Cài đặt; áp dụng từ session plan sau. Cần nói rõ với user: **đúng hay sai phần nói không ảnh hưởng tiến độ học của từ** (lịch ôn, nhóm kết quả, LP), chỉ giúp luyện phát âm. Thiết bị gửi `capabilities.microphone=false` thì Daily không có recording dù đã bật.
- `expandKnownWords` (mặc định `true`): "Học thêm nghĩa khác của từ đã biết". Bật thì Daily thêm tối đa 3 **nghĩa mở rộng** mỗi buổi (ngoài `dailyNewWordGoal`) cho các từ đã nhớ chắc (§5.2). Tắt thì chỉ còn nghĩa user tự chọn qua "Học nghĩa này" (§11.3). `GET /me` trả lại trong `settings`.
- `shareUsageData` (công tắc "Chia sẻ dữ liệu sử dụng"): `GET /me` trả `settings.shareUsageData` là `null` khi user chưa trả lời, sau đó `true`/`false`. App tự quyết định mặc định theo khu vực (EEA/UK/CH hỏi trước, nơi khác bật kèm thông báo) và gửi câu trả lời bằng `PUT /v1/me/settings {shareUsageData}`, cả khi user đổi trong Cài đặt. Server chỉ gửi event phân tích của mình (`session_completed`, `purchase_completed`, `subscription_renewed`, `subscription_ended`, `code_redeemed`) cho user có `shareUsageData: true`; `null` và `false` thì không gửi gì. App vẫn tự bật/tắt PostHog phía app như trước.
- `weeklySessionGoal` là số buổi học mỗi tuần user chọn (mặc định 7). Chỉ dùng để hiển thị (`checkpointSessionsRequired`, độ dài chặng Journey cũ): không còn mở challenge, và không ảnh hưởng Challenge Map. `dailyNewWordGoal` cũng không ảnh hưởng Challenge Map.

### Bài test xếp level

Dành cho user chưa biết mình ở level nào. Chỉ có câu `select`, không có audio.

`GET /v1/me/placement-test`:

```jsonc
{
  "minCorrectRatio": 0.75, // ngưỡng đạt một level
  "questions": [
    {
      "id": "<questionId>",
      "template": "select",
      "variant": "gloss",
      "prompt": { "type": "text", "text": "clarify" },
      "question": "Từ này có nghĩa là gì?",
      "level": "B2",
      "correctOptionId": "<uuid>",
      "options": [
        { "id": "<uuid>", "text": "làm rõ" },
        { "id": "<uuid>", "text": "..." },
      ], // 2 đến 4 lựa chọn
    },
  ],
}
```

- Tối đa 4 câu mỗi level, A1 đến C2 (tối đa 24 câu), dễ trước khó sau. Giữ nguyên thứ tự câu và thứ tự `options`.
- **Khác task thường:** option `id` là **UUID string**, không phải số, và không có `evaluation`. Mỗi câu chỉ chọn một lần, không hiện đúng/sai.
- **Client tự chấm và dừng sớm:** một level trượt ngay khi số câu sai khiến `(số câu của level − số câu sai) / số câu của level < minCorrectRatio` (4 câu: sai câu thứ hai). Trượt thì dừng bài, không hỏi các level cao hơn. Kết quả là level cao nhất đã đạt, chưa đạt level nào thì `A1`; `correctCount`/`totalCount` tính trên số câu đã làm. Lưu level bằng `PUT /v1/me/levels`.
- `questions` rỗng nghĩa là chưa đủ nội dung: chuyển sang cho user tự chọn level bằng `PUT /v1/me/levels`.

`POST /v1/me/placement-test` (server chấm) giữ cho bản app cũ, gửi một lần khi làm xong:

```jsonc
{
  "answers": [
    { "questionId": "...", "optionId": "..." },
    { "questionId": "...", "optionId": null },
  ],
} // null = "Không biết"
```

Response `200 {proficiencyLevel, correctCount, totalCount}`. Level được lưu luôn, không cần gọi thêm `PUT /v1/me/levels`.

- Nên có nút "Không biết": đoán bừa làm level bị cao hơn thực tế.
- Một level đạt khi đúng từ 75% số câu. Kết quả là level cao nhất mà nó và mọi level dưới nó đều đạt; không đạt level nào thì là `A1`.
- User vẫn đổi được kết quả bằng `PUT /v1/me/levels`, và làm lại test được. Bài test không tạo tiến độ học hay tiến độ phát âm.
- `400 VALIDATION_FAILED`: trùng `questionId`, hoặc không có câu nào hợp lệ.

### 3.1 Onboarding trước khi đăng ký

App chạy onboarding (level, bài test, collection, topic, lịch học) **trước** màn đăng ký và lưu lựa chọn trên máy. Ba route dưới đây không cần token, không tạo user và không ghi gì:

| Endpoint                                                                 | Giống                                               | Khác                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------ | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/public/placement-test?explanationLocale=`                       | `GET /v1/me/placement-test`                         | Locale lấy từ query (mặc định `vi-VN`; locale không hỗ trợ: `400`) thay vì settings                                                                                                                                                                                        |
| `POST /v1/public/placement-test/score`                                   | `POST /v1/me/placement-test`, cùng body và response | **Không lưu level.** Sau khi đăng nhập, app gửi `proficiencyLevel` bằng `PUT /v1/me/levels`                                                                                                                                                                                |
| `GET /v1/public/catalog/collections?locale=`                             | `GET /v1/catalog/collections`                       | Có số từ, số nghĩa, `levels`, `levelRange` (§3.2) nhưng không có `learned*` và `lastLearnedAt`. Locale lấy từ query, locale không hỗ trợ thì dùng `vi-VN` (giống user đã đăng nhập). Thêm `freeLimits: {maxTopics}` để bộ chọn topic chặn đúng như `plan.limits.maxTopics` |
| `GET /v1/public/catalog/collections/:id/word-count?topicIds=a,b&locale=` |                                                     | `{totalWords}`: số từ khác nhau của các chủ đề đã chọn (một từ có thể thuộc nhiều chủ đề nên cộng số trên chip có thể lớn hơn). 1–100 id; id sai: `400`                                                                                                                    |

Sau khi có token (đăng ký, đăng nhập, Google, Apple):

1. `GET /v1/me`. Nếu `scope` khác null thì đây là tài khoản đã onboard: bỏ lựa chọn trên máy, vào Home.
2. Ngược lại gửi theo thứ tự `PUT /v1/me/levels` (chỉ khi chọn bộ theo trình độ) → `PUT /v1/me/scope` → `PUT /v1/me/settings`, rồi xoá lựa chọn trên máy. `PUT /v1/me/scope` vẫn có thể trả `403 FREE_TOPIC_LIMIT` (giới hạn đổi giữa lúc chọn và lúc gửi): đưa user về bước chọn topic.
3. Đăng ký cần xác nhận email (`confirmationRequired: true`): giữ lựa chọn trên máy đến lần đăng nhập sau.

- Các route public dùng chung tối đa 60 request mỗi phút cho mỗi IP; vượt thì `429 RATE_LIMITED` như §2.
- Các route `/v1/me/placement-test` vẫn giữ cho việc làm lại bài test trong Hồ sơ và cho app chưa cập nhật.

### 3.2 Bộ theo trình độ và bộ theo chủ đề

Thiết kế: `ios_app/docs/scope-and-level-proposal.md`. Mỗi Collection có đúng một cách chia, `organizedBy`:

|          | `level` (vd. Everyday)                                                                               | `topic` (IELTS, TOEIC, Business)                                                                                   |
| -------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Scope    | Cả bộ; không chọn topic                                                                              | Các topic đã chọn (ít nhất 1)                                                                                      |
| Trình độ | Sắp thứ tự từ mới (từ ≥ level trước, gần nhất trước, rồi từ dễ hơn) và bỏ nghĩa mở rộng dễ hơn level | **Không có tác dụng**: thứ tự theo `curated_rank`, không bỏ nghĩa mở rộng nào, mẫu số "thành thạo" không xét level |
| Tuỳ chọn | `priorityTopicIds`: từ của các topic này đến trước, hết thì sang từ khác (ưu tiên, không lọc)        | `sequential`: học hết topic đầu (theo thứ tự `topicIds`) rồi mới sang topic sau, tự chuyển                         |

`PUT /v1/me/levels` vẫn lưu level ở bộ theo chủ đề (để giữ khi quay lại bộ theo trình độ), chỉ là không dùng. Từ tự thêm (lộ trình riêng) luôn đến trước ở cả hai loại.

**Catalog** (`GET /v1/catalog/collections`, bản public bỏ các trường `learned*` và `lastLearnedAt`):

```jsonc
{
  "id": "...", "title": "Everyday English", "description": "...", "color": null,
  "organizedBy": "level",
  "totalWords": 3480, "learnedWords": 120,       // đếm Word khác nhau có nghĩa đã publish theo locale giải thích
  "totalMeanings": 3900, "learnedMeanings": 130,
  "levelRange": { "from": "A1", "to": "C2" },   // chỉ bộ theo trình độ; mức có quá ít từ không kéo khoảng ra
  "unleveledWords": 0,                           // từ chưa có mức: không thuộc hàng mức nào
  "levels": [                                    // chỉ bộ theo trình độ, A1 → C2, bỏ mức không có từ; bộ theo chủ đề: []
    { "level": "B1", "totalWords": 980, "learnedWords": 312, "topicCount": 12,
      "featuredTopicIds": ["...", "...", "..."], // tối đa 3 topic đặc trưng nhất của mức (không phải nhiều từ nhất)
      "topics": [{ "topicId": "...", "totalWords": 120, "learnedWords": 40 }] }  // mọi topic có từ ở mức này, nhiều từ trước
  ],
  "topics": [{ "id": "...", "title": "Travel", "iosIcon": null, "color": null,
               "totalWords": 410, "learnedWords": 50, "totalMeanings": 450, "learnedMeanings": 52,
               "lastLearnedAt": "2026-12-09T08:00:00Z" | null }]  // lần gần nhất học một nghĩa của topic
}
```

- Mỗi Word có **một** mức trong một bộ: mức của nghĩa Daily sẽ dạy trước (tầng phổ biến cao nhất, rồi mức thấp nhất). Nên tổng các hàng mức + `unleveledWords` = `totalWords`; một Word có thể thuộc nhiều topic.
- `learnedWords`: Word đã biết (đã học ít nhất một nghĩa, ở bất kỳ bộ nào), cùng định nghĩa với `remainingNewWords`.
- "và N chủ đề khác" = `topicCount` − số tên app hiện.
- Card Đang học: ba topic đầu khi mở một mức = topic ưu tiên, rồi `lastLearnedAt` mới nhất, rồi nhiều từ nhất (app tự xếp).

**Learn-home** `scope` có thêm:

- `organizedBy`; `priorityTopicIds` (bộ theo trình độ, kể cả topic đã học hết; dòng "Ưu tiên …" chỉ tính topic còn `remainingNewWords > 0` trong `scope.topics`).
- `sequential` và `sequence: {currentTopicId, nextTopicId}` (bộ theo chủ đề khi bật học lần lượt, các topic còn từ theo thứ tự của user; khác thì `null`).
- `justCompletedTopicIds`: topic ưu tiên (hoặc topic trong thứ tự học lần lượt) mà buổi Daily gần nhất vừa học hết. Còn đến khi plan buổi Daily kế tiếp; dùng cho dòng "Đã học hết Travel…" trên card Bài học hôm nay.

## 4. Màn hình Home và tiến độ

- `GET /v1/me/learn-home` → `{dueCount, checkpointAvailable, checkpointSessionsDone, checkpointSessionsRequired, learnedTotal}`. Một request cho cả Home. Các trường `checkpoint*` là **legacy**: không còn challenge mới nên `checkpointSessionsDone` dừng ở `checkpointSessionsRequired`. Phần Challenge Map trên Home lấy từ `GET /v1/me/challenge-map` (mục 12). Hai khối `scope` và `reviewLoad`: xem §13.
- **Deprecated** `GET /v1/me/checkpoint-challenges` → `{challenges:[{id, sequence, state:"available", createdAt, meaningCount}]}`. Backend không tạo challenge mới nữa; chỉ còn các challenge đã mở trước đây, vẫn chơi được một lần bằng mode `checkpoint_challenge`.
- **Không còn khoá từ mới:** challenge đang chờ không chặn plan `daily`. Challenge Map cũng không bao giờ chặn Daily.
- **Deprecated** (thay bằng Challenge Map, xoá khi client cũ hết hỗ trợ) `GET /v1/me/journey?historyLimit=2&futureLimit=1&before=` → Journey: mỗi chặng (segment) là N session học từ mới + 1 Tổng ôn (chính là checkpoint challenge, `segmentNo` = `sequence`). Backend quyết định mọi trạng thái; client chỉ vẽ.
  ```jsonc
  {
    "currentSegmentNo": 2,
    "focusNodeId": "segment:2:learning:1",
    "completedReviewCount": 1,
    "segments": [
      // chặng tương lai trên cùng → chặng hiện tại → chặng cũ
      {
        "segmentNo": 2,
        "status": "active",
        "completedLearningCount": 0,
        "nodes": [
          {
            "id": "segment:2:learning:1",
            "segmentNo": 2,
            "type": "learning",
            "ordinal": 1,
            "state": "current",
          },
          // ... learning 2–7 "locked"
          {
            "id": "segment:2:review",
            "segmentNo": 2,
            "type": "review",
            "ordinal": 8,
            "state": "locked",
          },
        ],
      },
      {
        "segmentNo": 1,
        "status": "completed",
        "completedLearningCount": 7,
        "nodes": [
          {
            "id": "segment:1:learning:1",
            "segmentNo": 1,
            "type": "learning",
            "ordinal": 1,
            "state": "completed",
            "sessionId": "...",
          },
          // ...
          {
            "id": "segment:1:review",
            "segmentNo": 1,
            "type": "review",
            "ordinal": 8,
            "state": "completed",
            "reviewId": "<challengeId>",
            "result": {
              "reviewedCount": 7,
              "unaidedRecalledCount": 4,
              "needsReviewCount": 3,
            },
          },
        ],
      },
    ],
    "hasMoreHistory": false,
    "nextHistoryCursor": null,
  }
  ```

  - Số node mỗi chặng = số session + 1 (review luôn cuối, `ordinal` = số session + 1). Chặng đã có challenge giữ số session nó đã lấy; chặng hiện tại và tương lai theo `weeklySessionGoal` hiện tại, nên các chặng có thể dài khác nhau. `checkpointSessionsRequired` trong learn-home cũng theo giá trị này. `id` không đổi khi node đổi trạng thái. `state`: `locked | current | completed`; cả hệ thống chỉ có một node `current`.
  - `status`: `completed` (đã Tổng ôn), `active` (chặng hiện tại), `preview` (chặng sau, chưa mở).
  - Node `review` có `reviewId` (= challenge id) khi challenge đã mở: plan `checkpoint_challenge` với `challengeId` này. `result` chỉ có khi đã hoàn thành.
  - `historyLimit` 0–10, `futureLimit` 0–3. Trang lịch sử tiếp theo: `before=nextHistoryCursor`, chỉ trả các chặng cũ hơn.
  - Chỉ session `daily` có học từ mới mới chiếm một slot; ôn tập, Random/Weak practice và commit gửi lại thì không.
- `GET /v1/me/words?limit=50&offset=0&q=` (limit 1–100): từ đã học, mới học nhất trước. Trang ngắn hơn `limit` là hết.
  - `q` (tuỳ chọn, tối đa 64 ký tự) tìm trên từ tiếng Anh và nghĩa, không phân biệt hoa thường và dấu tiếng Việt.
  - Mỗi meaning có `meaningId`, `learnedAt`, `nextReviewAt` và `meaning: {partOfSpeech, cefrLevel, text, ipa?, definition, audio?, examples}` (`cefrLevel` là mức của nghĩa, null khi dữ liệu chưa có; hiện ở mọi bộ; learn card không có trường này), còn lại cùng dữ liệu với learn card (đã áp bản sửa của user). `audio` vắng khi không phát được.
  - `meaningCount`: tổng số meaning của từ mà user thấy được (cùng phạm vi với `GET /v1/words/{wordId}`), để hiện "1 / 4 nghĩa đã học". `meanings` chỉ gồm nghĩa đã học.
  - `ipaVaries`: `true` khi các meaning user thấy được (cả nghĩa chưa học, cùng phạm vi với `meaningCount`) có IPA mặc định khác nhau; meaning không có IPA tính là một cách đọc riêng. App chỉ hiện IPA ở dòng từ khi `false`. Server cũ không gửi trường này.
  - Không có `memory`, `speaking`, `needsPractice`: xem ở chi tiết từ.
- `GET /v1/me/words/stats` → `{learnedWords, needPracticeWords, fluentWords}`: số liệu toàn thư viện, không phụ thuộc trang hay `q`.
  - `needPracticeWords`: số từ có nghĩa đang yếu (định nghĩa ở `weak_words_practice`, §5).
  - `fluentWords`: số từ có nghĩa đã học mà phát âm mặc định (`en-US`) đang `fluent`.
- `GET /v1/words/{wordId}`: chi tiết một từ, gọi khi user mở từ đó. Có mọi meaning của từ, kể cả chưa học (`learnedAt = null`).
  - Mỗi meaning có thêm `memory`, `speaking` và `needsPractice`.
  - `memory: {stabilityDays, retrievability, nextReviewAt}` (null khi chưa học): độ bền trí nhớ FSRS tính bằng ngày, và xác suất còn nhớ nghĩa lúc này (0..1).
  - `speaking: {status, lastScore, bestScore, lastAssessedAt}`, null khi meaning không có phát âm `en-US`.
    - `status`: `not_tried` (chưa có lượt ghi âm nào được chấm, các field khác null) | `practicing` | `fluent`.
    - Chấm trên máy: `fluent` sau 2 buổi liên tiếp đạt ngay lần nói đầu; một lần trượt đưa về `practicing`. Chấm Azure: `fluent` khi điểm trung bình (EWMA) ≥ 85 qua ít nhất 2 buổi, về `practicing` khi dưới 75. `lastScore`/`bestScore` chỉ có khi chấm Azure.
    - Ghi âm ngay sau thẻ học từ mới không tính.
  - `needsPractice`: nghĩa đang yếu theo trí nhớ, cùng định nghĩa với Weak (§5). Tắt ngay sau một lần trả lời đúng, không chờ 12h.
  - `skills` luôn là `null` trong một bản phát hành rồi bỏ; không dùng nữa.
  - `needsPractice` ở cấp Word. Không còn `fullyVerified` và trạng thái `verified`.
  - `edited`: `true` khi meaning đang hiện bản user tự sửa (§11.5). Không hiện nút báo lỗi trên meaning đó (§18).

## 5. Plan một session

`POST /v1/sessions/plan`

```jsonc
{
  "mode": "daily" | "checkpoint_challenge" | "random_practice" | "weak_words_practice" | "speaking_practice",
  "capabilities": { "audioPlayback": true, "microphone": true },
  "challengeId": "uuid",  // chỉ cho checkpoint_challenge, tuỳ chọn, mặc định thử thách cũ nhất còn available
  // "skills" / "skill": đã bỏ. Server vẫn nhận trong một bản phát hành nhưng bỏ qua; client mới không gửi.
}
```

| Mode                   | Nội dung                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `daily`                | Ôn các Meaning đến hạn (tối đa `reviewLoad.dueCap`, xem `reviewsPerSession`): mỗi từ đúng một bài kiểm tra nghĩa, không có bài ghi âm/nghe chép, từ dễ quên nhất (retrievability thấp nhất) trước. Rồi học từ mới (tối đa `dailyNewWordGoal` mỗi session, plan lại được ngay sau khi session trước hoàn tất; mỗi session bắt đầu bằng phần ôn). Duy nhất mode này có từ mới. Mọi mode đều cập nhật lịch ôn FSRS; ôn sớm chỉ được cộng rất ít |
| `checkpoint_challenge` | **Deprecated.** Ôn lại các Meaning của một challenge cũ còn `available`, chỉ dạng nhớ lại (typing/flyReorder, không có select-recognition)                                                                                                                                                                                                                                                                                                   |
| `random_practice`      | Practice tổng hợp từ các Meaning đã học (hoặc theo `filter`), tối đa 10 từ                                                                                                                                                                                                                                                                                                                                                                   |
| `weak_words_practice`  | Nghĩa đang yếu: trong 30 ngày qua có ít nhất 3 lần thử (không tính buổi học từ đó), có lần sai/dùng hint/thử lại, và **lần gần nhất** vẫn yếu. Tỉ lệ yếu cao trước, rồi từ lâu chưa ôn. Practice tổng hợp như random, tối đa 10 từ. Trả lời đúng một lần là từ ra khỏi danh sách                                                                                                                                                             |
| `speaking_practice`    | Mỗi cách đọc (mặt chữ + IPA) của các từ đã học có phát âm `en-US` một bài `recording` kèm `meaningCue`, tối đa 10. Nhiều nghĩa cùng mặt chữ và IPA chỉ ra một bài, kết quả tính chung cho các nghĩa đó. Thứ tự: lần trước nói trượt → chưa thử → đang luyện → `fluent`, lâu chưa nói trước. Không đổi lịch ôn, không nhận `filter`. `microphone=false` trả plan rỗng                                                                         |

`capabilities` là cam kết của client: `audioPlayback=false` thì không có task nào có `prompt.type = "audio"`. `microphone=false` thì Daily không phát hành `recording`; ở các mode khác task `recording` **vẫn có thể được phát hành**, client gửi event `unavailable` (xem 7.7).

Response:

```jsonc
{
  "sessionId": "uuid", "mode": "daily", "expiresAt": "...",   // TTL 72 giờ
  "steps": [
    { "type": "learn",    "id": "uuid", "card": { ... } },
    { "type": "practice", "phase": "new_practice", "task": { "id": "uuid", "template": "...", ... } }
  ]
}
```

- **Plan rỗng** (không có gì để học/ôn): `{sessionId: null, mode, steps: []}`. Hiện empty state, không có session để commit.
- `checkpoint_challenge` mà không có thử thách nào: `404 NOT_FOUND`.
- `steps` đã sắp xếp đúng thứ tự, **render theo thứ tự này**, không sắp xếp lại.
- `phase` của practice: `due_review | new_practice | checkpoint_challenge | random_practice | weak_words_practice | speaking_practice`. Dùng để hiển thị nhãn, không ảnh hưởng gì đến gửi kết quả.
- Mỗi lần gọi plan là tạo session mới. Session cũ chưa commit bị bỏ rơi (không ghi gì). Muốn tiếp tục dở dang thì lưu `sessionId` + tiến độ cục bộ và dùng lại trong 72 giờ.

### 5.1 Learn step

```jsonc
{
  "type": "learn",
  "id": "...",
  "newItemKind": "new_word",
  "card": {
    "newItemKind": "new_word", // new_word | expansion
    "knownMeanings": ["nhận"], // chỉ có khi expansion: các nghĩa của từ này user đã học
    "wordId": "01a0...",
    "meaningId": "01a1...",
    "word": "clarify",
    "syllables": ["clar", "i", "fy"], // có thể vắng
    "partOfSpeech": "verb",
    "meaning": "làm rõ",
    "definition": "...",
    "ipa": "/ˈklærɪfaɪ/",
    "audio": { "url": "https://...", "locale": "en-US" }, // có thể vắng
    "examples": [{ "text": "...", "translation": "..." }],
  },
}
```

Hiển thị thẻ, người dùng bấm tiếp tục. Chỉ cần ghi nhớ `id` để đưa vào `learnStepsCompleted` khi commit. `ipa` và `audio` có thể vắng.

`syllables` là `words.syllables`: từ tách theo chữ viết, ghép lại đúng bằng từ; từ một âm tiết thì có một phần tử. Chỉ để làm hiệu ứng hiện từ (app ghép các âm tiết thành từ). Vắng khi từ chưa có dữ liệu (cụm từ, từ user tự thêm, plan cũ): app dùng hiệu ứng khác.

`newItemKind` (ở step và trong `card`) cho biết loại item học mới: `new_word` là nghĩa đầu tiên của một từ user chưa biết (nhãn _Từ mới_); `expansion` là một nghĩa chưa học của từ user đã biết (nhãn _Nghĩa mới của từ đã biết_). Hai loại học y hệt nhau (cùng bài, cùng luật commit, cùng "Tôi biết từ này"). `card.knownMeanings` chỉ là ngữ cảnh, app iOS không hiện. Plan cũ không có `newItemKind`: coi là `new_word`.

`wordId` dùng để gọi `GET /v1/words/{wordId}` khi cần hiện các nghĩa khác của từ (chỉ để tham khảo, không thuộc session); `meaningId` là nghĩa của thẻ này, dùng để loại nó ra khỏi danh sách đó. Plan tạo trước khi có hai field này thì không có chúng.

### 5.2 Thứ tự từ mới (mode daily)

Từ mới được chia thành nhóm tối đa 3 Meaning (`introBatchSize`); loại nào chỉ có 1 Meaning thì nhóm của nó chỉ có 1. Mỗi nhóm gồm các `learn` card liên tiếp, rồi mới đến 5 vòng practice, **xen kẽ** giữa các Meaning trong nhóm; nhóm sau bắt đầu khi nhóm trước xong. Từ mới (`new_word`) và nghĩa mới (`expansion`) không bao giờ chung nhóm: xong hết bài của từ mới mới đến `learn` card đầu tiên của nghĩa mới, để app mở mỗi phần bằng một màn riêng:

1. `select/gloss`, luôn với prompt text (sau khi cả nhóm đã có `learn` card)
2. `select/reverseGloss`
3. Recall: `typing/meaningRecall` hoặc `flyReorder/spellingRecall` (task này là "first recall", **bắt buộc có ít nhất một lần submit**). `flyReorder` chỉ dùng cho từ 4–8 grapheme (`POLICY.practice.flyReorderMinTiles`, `flyReorderMaxTiles`), kể cả khi ôn tập: từ ngắn hơn thì vài tile đã lộ đáp án, từ dài hơn thì tile quá nhỏ trên UI. Ở bước này từ ngoài khoảng đó luôn ra `typing`; từ 4–5 grapheme ra `typing` 70%, từ 6–8 ra `typing` 25% (`POLICY.newLearning.recallTypingByLength` [TRIAL])
4. `recording/scriptedPronunciation`
5. `select/gloss` lần nữa, luôn với prompt audio (nghe từ rồi chọn nghĩa); từ không có audio thì dùng prompt text

Đáp án sai của các bài `select` ở đây lấy trước từ các nghĩa **đã có `learn` card trong buổi**, thiếu mới lấy thêm từ kho chung. Nếu lấy hết từ kho chung thì chỉ đáp án đúng là thứ người học vừa thấy, nên chỉ cần nhận ra nó là chọn đúng. Không lấy nghĩa của step liền sau làm đáp án sai, vì như vậy step đó sẽ thành nhắc bài (`isPrimed`).

Task ôn tập (due review) đứng trước phần từ mới.

Phần học mới gồm **từ mới** trước, rồi **mở rộng**. Step practice (`new_practice`, `known_check`) của phần này có `newItemKind` như learn step của nghĩa đó.

- Từ mới: đúng `dailyNewWordGoal` từ (trừ khi scope cạn hoặc free limit), mỗi từ một nghĩa, ưu tiên nghĩa lõi của từ.
- Mở rộng: tối đa 3 mỗi buổi, thêm ngoài goal. Nghĩa user chọn "Học nghĩa này" đi trước và luôn được học (kể cả toggle tắt). Ngoài ra, khi `expandKnownWords` bật, chỉ từ đã nhớ chắc (mọi nghĩa đã học có độ ổn định ≥ 7 ngày) mới được mở rộng, và không mở rộng sang nghĩa có level thấp hơn level user (trừ nghĩa trong topic đang học). Scope hết từ mới thì vẫn có mở rộng.
- Mỗi buổi tối đa một nghĩa mới cho một từ, tính cả hai loại.

Từ user tự thêm (mục 11) luôn được xếp trước các từ từ topic đã chọn.

## 6. Cấu trúc chung của Task

```jsonc
{
  "id": "uuid",
  "template": "select",            // quyết định UI
  "variant": "gloss",              // quyết định ý nghĩa/nhãn, cùng template có thể khác variant
  "prompt":   { "type": "text", "text": "clarify" }
            | { "type": "audio", "audio": { "url": "https://...", "locale": "en-US" } },
  "question": "Từ này có nghĩa là gì?",   // đã localize; có thể vắng
  "...": "phần riêng theo template (xem mục 7)",
  "evaluation": { ... }            // đáp án để chấm ngay tại máy
}
```

- **Prompt** là phần "đề": text thì hiển thị chữ; audio thì hiển thị nút phát. Một task chỉ có **một** kiểu prompt. Không tự đổi audio thành text.
- **Audio mù** (nghe để chọn nghĩa, chép chính tả): URL và `question` không chứa đáp án. Không hiển thị bất kỳ thứ gì có thể lộ từ đích.
- **`evaluation` là bí mật tương đối**: dùng để phản hồi tức thì (đúng/sai, tô màu). Không log, không hiển thị đáp án cho đến khi người dùng đúng hoặc reveal.
- Task không có `wordId/meaningId`; client không cần và không được suy ra.
- **Template → UI** (UI do client quyết định theo `template`; `variant` chỉ để biết ngữ nghĩa):

| template       | variants                                            | Nguồn                      | `evaluation`                                           |
| -------------- | --------------------------------------------------- | -------------------------- | ------------------------------------------------------ |
| `select`       | `gloss`, `reverse_gloss`                            | Generated                  | `{correctOptionId}`                                    |
| `select`       | `meaning_clash`, `phonetic_choice`, `stress_choice` | Curated                    | `{correctOptionId}`                                    |
| `typing`       | `meaning_recall`, `transcription`                   | Generated (có thể Curated) | `{acceptedResponses[]}`                                |
| `fly_reorder`  | `spelling_recall` (`transcription` nếu Curated)     | Generated (có thể Curated) | `{acceptedResponses[]}`                                |
| `match`        | `meaning_pairs` (`word_pairs` nếu Curated)          | Generated (có thể Curated) | `{correctPairs[]}`                                     |
| `recording`    | `scripted_pronunciation`                            | Generated                  | `{acceptedResponses: [text cần đọc]}` (đúng 1 phần tử) |
| `cloze_select` | `single_blank`, `context_meaning`                   | Curated only               | `{correctOptionId}`                                    |
| `surgery`      | `fix_spelling`                                      | Curated only               | `{wrongGraphemeIndex, replacement}`                    |

Curated cần tác giả soạn trước, nên có thể chưa xuất hiện trong bản dev ban đầu. Client vẫn phải hỗ trợ tất cả 7 template. Gặp `template` hoặc `variant` lạ thì coi là lỗi nghiêm trọng của client (không nên bỏ qua task, vì commit yêu cầu có kết quả cho **mọi** task).

## 7. Chi tiết từng template

Mọi event có `seq` là số nguyên dương, **tăng ngặt** trong mỗi task (1, 2, 3, ...). Mỗi task cần ít nhất một event kết thúc (`submit`, `reveal`, hoặc event đặc thù của template).

Quy tắc chung của events trong một task:

- Sau một `submit` **đúng** thì không được có thêm event nào.
- Cho phép thử lại sau `submit` sai, tối đa theo `maxRetries` của task: tổng số lần thử là 1 + `maxRetries`. Hết lượt thì client tự chuyển câu, không gửi event riêng. Task kết thúc ở submit sai vẫn hợp lệ, kết quả là `incorrect`. Gửi submit vượt giới hạn làm cả commit fail với `422`. `match` tính riêng cho từng item bên trái, `recording` tính theo số receipt kể cả audio invalid. Session cũ không có field này thì không giới hạn.
- `hint`: ghi lại mỗi lần người dùng dùng gợi ý. Nội dung gợi ý do client tự định nghĩa (backend không cung cấp). Gợi ý làm giảm giá trị bằng chứng, nên bắt buộc gửi event nếu có dùng.
- `reveal`: người dùng chọn xem đáp án / bỏ cuộc. Kết quả là `revealed`.
- Kết quả suy ra: đúng ngay lần đầu và không reveal → `correct`; đúng sau khi thử lại → `corrected_after_retry`; có reveal → `revealed`; còn lại → `incorrect`.

### 7.1 `select`, `cloze_select`: chọn một đáp án

```jsonc
{ "template": "select", "variant": "gloss",
  "prompt": { "type": "text", "text": "clarify" },
  "question": "Từ này có nghĩa là gì?",
  "options": [{ "id": 1, "text": "làm rõ" }, { "id": 2, "text": "..." }, ...],   // 2 đến 4 lựa chọn
  "evaluation": { "correctOptionId": 1 } }
```

- `gloss`: prompt là từ tiếng Anh (text) hoặc phát âm của nó (audio), chọn nghĩa. `reverse_gloss`: prompt là nghĩa, chọn từ tiếng Anh.
- `meaning_clash`, `phonetic_choice` (nghe chọn từ), `stress_choice` (chọn âm tiết nhấn): cùng payload và cùng cách chấm với `select`.
- `prompt` dạng text có thể kèm `highlight: {start, end}`, là vị trí từ cần đánh dấu trong `text` (offset UTF-16, `end` không tính). `meaning_clash` dùng field này cho từ mà câu hỏi nhắc tới; client không tự tìm từ trong câu.
- Option id là số của backend (thường 1..n), **không phải** vị trí hiển thị. Giữ nguyên thứ tự `options` như backend đã xáo.
- `cloze_select` thêm `sentenceParts: {before, after}`. Render `before` + ô trống + `after`, chọn option điền vào chỗ trống. `prompt` là tuỳ chọn và chỉ có khi có gợi ý thật (bản dịch, audio); câu nằm ở `sentenceParts`, không có ký tự ô trống nào trong dữ liệu.

Events: `{seq, action:"submit", optionId}` (optionId phải nằm trong `options`).

```jsonc
[
  { "seq": 1, "action": "submit", "optionId": 3 },
  { "seq": 2, "action": "submit", "optionId": 1 },
] // sai rồi đúng
```

### 7.2 `typing`: gõ từ

```jsonc
{
  "template": "typing",
  "variant": "meaning_recall",
  "prompt": { "type": "text", "text": "làm rõ" },
  "question": "Write the English word for this meaning:",
  "evaluation": { "acceptedResponses": ["clarify"] },
}
```

- `meaning_recall`: prompt là nghĩa, gõ từ tiếng Anh. `transcription`: prompt là audio (nghe và chép).
- So khớp: Unicode NFC, trim, gộp khoảng trắng liên tiếp thành một, **không phân biệt hoa thường**. Client phải dùng đúng quy tắc này để phản hồi khớp với backend: `value.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase()`. Có thể có nhiều đáp án chấp nhận.
- Dấu câu, dấu thanh không bị bỏ. `cafe` ≠ `café`.

Events: `{seq, action:"submit", value:"clarify"}` (`value` tối đa 200 ký tự).

### 7.3 `fly_reorder`: xếp chữ

```jsonc
{ "template": "fly_reorder", "variant": "spelling_recall",
  "prompt": { "type": "text", "text": "làm rõ" },
  "question": "Arrange the letters to form the English word:",
  "tiles": [{ "id": 1, "text": "r" }, { "id": 2, "text": "c" }, ...],   // đã xáo; mỗi tile là một grapheme
  "evaluation": { "acceptedResponses": ["clarify"] } }
```

- Các tile là kết quả cắt theo **grapheme cluster** (không phải UTF-16). Chữ lặp lại là tile khác nhau, mỗi tile có id riêng.
- Backend **phát lại** các thao tác để dựng trạng thái, nên phải gửi đủ từng bước:
  - `{action:"tap_tile", tileId}`: đưa tile từ kho vào dãy (cuối dãy). Tile chưa nằm trong dãy.
  - `{action:"remove_tile", tileId}`: bỏ tile khỏi dãy (đưa về kho). Tile phải đang trong dãy.
  - `{action:"move_tile", tileId, toIndex}`: đổi vị trí trong dãy, `toIndex` < độ dài dãy hiện tại.
  - `{action:"submit", tileIds:[...]}`: **`tileIds` phải đúng bằng thứ tự dãy hiện tại** theo replay, nếu lệch thì cả commit bị `422 INVALID_SUBMISSION`. Luôn lấy `tileIds` từ state thật của UI.
- `seq` tăng liên tục qua cả tap/remove/move/submit.

```jsonc
[
  { "seq": 1, "action": "tap_tile", "tileId": 2 },
  { "seq": 2, "action": "tap_tile", "tileId": 1 },
  { "seq": 3, "action": "remove_tile", "tileId": 1 },
  { "seq": 4, "action": "tap_tile", "tileId": 3 },
  { "seq": 5, "action": "submit", "tileIds": [2, 3] },
]
```

### 7.4 `match`: nối cặp

```jsonc
{ "template": "match", "variant": "meaning_pairs",
  "prompt": { "type": "text", "text": "Match the pairs." },
  "pairs": { "left": [{ "id": 1, "text": "clarify" }, ...], "right": [{ "id": 5, "text": "làm rõ" }, ...] },
  "evaluation": { "correctPairs": [{ "leftId": 1, "rightId": 5 }, ...] } }
```

- Id trái và phải khác nhau (không trùng). Giữ thứ tự mà backend đã xáo.
- Mỗi lần người dùng nối một cặp (đúng hay sai) gửi `{action:"pair", leftId, rightId}`. Cặp đã nối đúng không được gửi lại.
- Task chỉ kết thúc hợp lệ khi **tất cả** cặp trái đã được nối đúng, hoặc có `reveal`. Nếu người dùng thoát sớm, task vẫn phải gửi `reveal` (hoặc bạn cho phép thoát session thì không commit).
- Kết quả được tính riêng cho từng cặp (mỗi cặp ứng với một Meaning).
- `match` chỉ xuất hiện ở các mode luyện tập (random/weak), không có trong daily và checkpoint. Weak không có `match` khi đang luyện theo `issue`.

### 7.5 `surgery`: sửa lỗi chính tả (Curated)

```jsonc
{ "template": "surgery", "variant": "fix_spelling",
  "prompt": { ... }, "question": "...",
  "word": "clarrify",
  "evaluation": { "wrongGraphemeIndex": 4, "replacement": "" } }
```

- Hiển thị `word`, người dùng sửa **một hoặc nhiều** ký tự (thay hoặc xóa) rồi bấm kiểm tra. `replacement` rỗng nghĩa là xóa ký tự đó.
- `graphemeIndex` đếm theo grapheme cluster của chuỗi đã NFC, bắt đầu từ 0, trên `word` gốc (không dịch theo các ký tự đã xóa).
- Event: `{seq, action:"submit", edits: [{graphemeIndex: 4, replacement: ""}, ...]}`: 1–64 edits, mỗi `graphemeIndex` xuất hiện một lần và nhỏ hơn số grapheme của `word`, `replacement` tối đa 32 ký tự. Gửi `edits` thì không gửi kèm `graphemeIndex`/`replacement`.
- Dạng cũ `{seq, action:"submit", graphemeIndex: 4, replacement: ""}` vẫn được nhận, tương đương một edit.
- Chấm đúng khi từ sau khi áp các edit khớp với từ đúng (so khớp như typing). Vì vậy cách sửa khác nhưng ra cùng từ vẫn đúng (xóa `r` nào trong `clarrify` cũng được), còn sửa thêm ký tự không cần sửa thì sai.

### 7.6 `cloze_select`

Xem 7.1.

### 7.7 `recording`: đọc to (chấm phát âm)

```jsonc
{
  "template": "recording",
  "variant": "scripted_pronunciation",
  "prompt": { "type": "text", "text": "clarify" }, // hoặc audio: nghe mẫu rồi đọc lại
  "question": "Read this word aloud.",
  "assessment": { "kind": "azurePronunciation" },
  "ipa": "/ˈklærəfaɪ/", // không có khi meaning chưa có IPA
  "evaluation": { "acceptedResponses": ["clarify"] },
} // text cần đọc, dùng để chấm on-device
```

**`ipa`**: cách đọc cần đọc theo, hiện cạnh `prompt`. Một mặt chữ có thể có nhiều cách đọc (bass /bæs/ "cá vược" và /beɪs/ "âm trầm"), nên đây là cách user biết phải đọc theo cách nào. Chỉ hiện ở bước đọc; ở bước `meaningCue` không hiện, vì IPA lộ luôn cách đọc của từ.

**`meaningCue`** (chỉ có ở recording của từ đã học: từ ôn trong Daily, Random, Weak; recording của từ mới không có):

```jsonc
"meaningCue": { "text": "làm rõ", "question": "Từ tiếng Anh nào có nghĩa này? Hãy thử nói trước khi xem từ." }
```

Có `meaningCue` thì làm hai bước: (1) chỉ hiện `meaningCue.text` + `question`, user thử nói từ tiếng Anh, **không chấm, không gửi event**, có nút "Xem từ"; (2) hiện `prompt` (từ cần đọc) và chấm như bình thường. Chỉ bước 2 tạo event và được tính. Không có `meaningCue` thì vào thẳng bước 2.

Client chọn một trong hai cách chấm **cho mỗi task** (không trộn trong cùng một task):

- **Backend (Azure)**: flow bên dưới, commit `assessed`.
- **On-device**: client tự speech-to-text rồi so với `evaluation.acceptedResponses[0]` để phản hồi ngay, không gọi `recording-assess`. Mỗi lần đọc là một event `{seq, action:"transcribed", transcript}` (`transcript` tối đa 200 ký tự, chuỗi rỗng nếu không nhận ra gì). Tổng số event `transcribed` ≤ 1 + `maxRetries`. Khi commit, backend chấm lại **lần cuối**: chuẩn hoá (bỏ dấu, chữ thường, bỏ dấu câu), chỉ có đúng hoặc sai và không có điểm (`accuracyScore` là `null`): đúng khi khớp 100% `referenceText`, client chỉ xét kết quả nhận dạng đầu tiên; transcript rỗng là `invalid`. Kết quả được tính như bằng chứng Speaking từ Azure (cùng luật direct/supporting).

Flow chấm bằng backend:

Flow:

1. Người dùng đọc, client ghi âm.
2. `POST /v1/sessions/{sessionId}/recording-assess`, `multipart/form-data`:
   - field `taskId` (text, id của task)
   - field `audio` (file, tối đa **2 MB**). Nên dùng WAV PCM 16 kHz mono (phù hợp Azure Speech REST); `Content-Type` của phần file được chuyển nguyên cho Azure.
3. Response `200`:

```jsonc
{
  "assessmentReceiptId": "uuid",
  "validity": "valid" | "invalid",
  "passed": true | false | null,
  "accuracyScore": 87.5 | null,
  "band": "excellent" | "good" | "fair" | "poor" | null,
  "syllables": [{ "text": "ci", "ipa": "ʃi", "score": 42, "band": "good" | "poor" }]
}
```

- `band`: band của tổng điểm (≥90 excellent, ≥80 good, ≥60 fair, còn lại poor; ngưỡng trong `POLICY.speech`). `null` khi `invalid`. Client hiện tiêu đề và màu theo band này, không tự chia ngưỡng.
- `syllables`: các âm tiết theo thứ tự đọc. `text` là chữ cái của âm tiết trong từ (để tô màu), `ipa` là cách đọc, `band` good khi `score >= 80`; riêng từ 1 âm tiết thì `band` theo `passed` để màu chữ khớp vòng điểm (client không hiện phần chi tiết khi chỉ có 1 âm tiết). Mảng rỗng khi `invalid` hoặc khi Azure không trả chữ cái theo âm tiết (chỉ en-US có): khi đó không tô màu. Chỉ để hiển thị, không lưu.

- Điểm đạt: `accuracyScore >= 80` (`passed`). `validity: "invalid"` nghĩa là không đánh giá được (im lặng, nhiễu, không nhận ra giọng) và `passed = null`: cho phép đọc lại, không phải là fail.
- Nên hiển thị kết quả ngay. Được gọi assess nhiều lần (đọc lại), mỗi lần ra một receipt riêng.

4. Event kết thúc, **đúng một event** trong `events` của task này (trừ khi chấm on-device, xem trên):
   - `{seq:1, action:"assessed", assessmentReceiptId}`: dùng receipt của lần đánh giá cuối cùng người dùng chấp nhận. Receipt thuộc đúng task đó, còn hạn (72 giờ), chưa dùng.
   - `{seq:1, action:"unavailable", reason:"micPermissionDenied"}`: dùng khi không ghi âm được (không có quyền mic, `microphone=false`, thiết bị lỗi, hoặc `503 SPEECH_PROVIDER_UNAVAILABLE`). `reason` tối đa 64 ký tự. Task này không bị tính là sai kỹ năng nói.
   - Nếu `prompt.type = "audio"` phải gửi `deliveryMode` (xem mục 8).
5. Audio không được lưu ở server. `503 SPEECH_PROVIDER_UNAVAILABLE` là retryable: cho thử lại, nếu vẫn lỗi thì gửi `unavailable`.

Lỗi của assess: `422 INVALID_SUBMISSION` (thiếu audio, task không phải recording, sai body), `403 SESSION_NOT_OWNED`, `409 SESSION_STALE` (session đã commit), `410 SESSION_EXPIRED`, `404`, `413 PAYLOAD_TOO_LARGE`, `403 PREMIUM_REQUIRED`, `429 SPEECH_QUOTA_EXCEEDED` (hết phút chấm trên server, xem §16.2).

## 8. Commit

`POST /v1/sessions/{sessionId}/commit`

```jsonc
{
  "learnStepsCompleted": ["<learn step id>", ...],
  "knownLearnSteps": ["<learn step id>", ...], // tuỳ chọn, §13.6
  "taskResults": [
    { "taskId": "uuid", "deliveryMode": "audio", "events": [ { "seq": 1, "action": "submit", "optionId": 2 } ] }
  ]
}
```

Quy tắc, vi phạm là `422 INVALID_SUBMISSION` và **cả commit bị từ chối**:

- Phải có kết quả cho **mọi** task đã phát hành (mỗi `taskId` đúng một lần) và mọi learn step phải có trong `learnStepsCompleted`. Không commit từng phần, không commit session đang làm dở.
- Mỗi task có tối đa 200 events, một commit tối đa 500 task.
- Mỗi event có thể kèm `elapsedMs` (tuỳ chọn): số ms từ lúc task hiện ra, không được giảm dần trong một task, tối đa 30 phút. Server dùng thời gian của lần submit đầu để chấm mức Easy cho bài gõ/xếp chữ đúng nhanh. Không gửi thì không bao giờ được Easy, mọi thứ khác không đổi.
- `events` của mỗi task phải tuân theo quy tắc từng template ở mục 7.
- **Task "first recall"** (task recall trong vòng học từ mới) phải có ít nhất một lần `submit`.
- **`deliveryMode`**: bắt buộc khi `prompt.type = "audio"`, giá trị `audio | fallback | none`. Chỉ `audio` được tính là audio đã đến tai người dùng (bằng chứng Listening/Speaking trực tiếp). Gửi `audio` khi đã phát được; `fallback` hoặc `none` khi không phát được (thiết bị lỗi, tải thất bại). Gửi đúng sự thật, đừng luôn gửi `audio`. Với prompt text: bỏ trống hoặc `none`. Gửi `audio`/`fallback` cho prompt text là lỗi.

Response `200`:

```jsonc
{
  "sessionId": "...",
  "status": "committed",
  "committedAt": "...",
  "summary": {
    "newWordGoalSlots": 5,
    "reviewedMeanings": 8,
    "practiceTasks": 30,
  },
}
```

`summary` còn có các khối cho màn kết quả (`review`, `newWords`, `practice`, `speaking`, `needPractice`, `countedAsReview`; `skillChanges` luôn null), xem §15. Bốn số `newWordGoalSlots`, `knownMeanings`, `reviewedMeanings`, `practiceTasks` giữ thêm một release rồi gỡ; client mới không đọc.

Session `checkpoint_challenge` có thêm `summary.checkpoint: {reviewedCount, unaidedRecalledCount, needsReviewCount}`. Chỉ trả lời tự nhớ (không hint, không phải chọn đáp án) mới tính vào `unaidedRecalledCount`. Không có ngưỡng đạt: làm xong là challenge hoàn thành.

**Idempotent:** commit lại cùng một body (giống từng byte sau khi chuẩn hoá JSON) trả về đúng response cũ. Vì vậy khi mất mạng hoặc không chắc đã commit, **retry nguyên body** an toàn. Body khác cho session đã commit → `409 SESSION_PAYLOAD_CONFLICT`.

`GET /v1/sessions/{sessionId}/commit-status` → `{sessionId, status: "issued"|"committed"|"expired", committedAt, expiresAt, response}`. Gọi khi không chắc commit trước đó đã thành công.

Sau commit: gọi lại `learn-home` để làm mới Home. Kết quả chi tiết từng task không được trả về trong response commit; dùng `GET /v1/words/{wordId}` để xem trí nhớ và phát âm của từ.

Bỏ session giữa chừng: không gọi gì. Không có kết quả nào được ghi, các từ mới vẫn còn "chưa học".

## 9. Lỗi

Mọi lỗi có dạng `{code, message, retryable, requestId}`, một số lỗi có thêm `details` (xem mục 12.7). Gửi `requestId` khi báo lỗi.

| HTTP | code                                                       | Xử lý ở client                                                                                |
| ---- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 400  | `VALIDATION_FAILED`                                        | Lỗi body/input, hiển thị `message` hoặc sửa client                                            |
| 401  | `UNAUTHORIZED`                                             | Refresh token một lần; thất bại thì về màn đăng nhập                                          |
| 403  | `FORBIDDEN`                                                | Không đủ quyền                                                                                |
| 403  | `SESSION_NOT_OWNED`                                        | Session không phải của user. Bỏ session                                                       |
| 404  | `NOT_FOUND`                                                | Không có dữ liệu (ví dụ không có checkpoint challenge)                                        |
| 409  | `EMAIL_ALREADY_REGISTERED`                                 | Gợi ý đăng nhập                                                                               |
| 429  | `RATE_LIMITED`                                             | Quá nhiều request từ một IP (§2, §3.1). Báo user thử lại sau `details.retryAfterSeconds` giây |
| 409  | `SESSION_PAYLOAD_CONFLICT`                                 | Session đã commit với dữ liệu khác. Gọi `commit-status`, đồng bộ trạng thái                   |
| 409  | `SESSION_STALE`                                            | Session đã commit, hoặc một Meaning đã được học ở session khác. Bỏ session, plan lại          |
| 409  | `SESSION_NOT_COMMITTED`                                    | Gửi feedback cho session chưa commit (§13.8). Commit trước                                    |
| 410  | `SESSION_EXPIRED`                                          | Quá 72 giờ. Bỏ session, plan lại                                                              |
| 413  | `PAYLOAD_TOO_LARGE`                                        | Audio vượt 2 MB                                                                               |
| 422  | `INVALID_SUBMISSION`                                       | Events không hợp lệ hoặc thiếu kết quả, là lỗi của client. Kiểm tra mục 7 và 8                |
| 422  | `TASK_DATA_INVALID`                                        | Dữ liệu task lỗi phía server. Báo lỗi, cho bỏ session                                         |
| 503  | `SPEECH_PROVIDER_UNAVAILABLE`, `AUTH_PROVIDER_UNAVAILABLE` | `retryable: true`, retry với backoff                                                          |
| 500  | `INTERNAL_ERROR`                                           | `retryable: true`                                                                             |

Với `retryable: true`, retry có backoff. Riêng commit retry nguyên body.

## 10. Checklist triển khai

1. Auth: Keychain, refresh tự động, Google Sign-In (ID token + nonce).
2. Onboarding: levels → catalog → scope → settings; chặn plan khi chưa có scope.
3. Plan truyền đúng `capabilities` theo thực tế thiết bị (audio output, quyền mic).
4. Renderer theo `template` cho cả 7 template, đọc `prompt.type` để chọn text/audio.
5. Phản hồi tức thì bằng `evaluation`, dùng đúng quy tắc normalize (mục 7.2).
6. Ghi events: `seq` tăng ngặt theo task; flyReorder gửi đủ tap/remove/move và `submit.tileIds` khớp UI.
7. Recording: ghi âm, upload, dùng receipt cuối cùng; hoặc chấm on-device và gửi mỗi lần đọc là một `transcribed`; `unavailable` khi không ghi âm được.
8. `deliveryMode` cho mọi task có audio prompt.
9. Chỉ commit khi hoàn tất toàn bộ session, retry nguyên body khi lỗi mạng.
10. Lưu `sessionId` và tiến độ cục bộ nếu muốn tiếp tục dở dang trong 72 giờ.

## 11. Custom word: user tự thêm từ

User nhập một từ bất kỳ để đưa vào lộ trình học. Backend tìm trong toàn bộ kho từ trước. Có sẵn thì gắn vào lộ trình; chưa có thì AI tạo bản nháp, user xem trước, xác nhận thì từ vào kho chung và vào lộ trình của họ.

Điều client cần nhớ:

- Nội dung được tạo và dịch theo `explanationLocale` của user. Client không gửi locale.
- **Sửa nội dung chỉ có hiệu lực với chính user đó.** Người khác vẫn học bản gốc. Không sửa được từ gốc, IPA và CEFR.
- **Nghĩa tạo từ `context` chỉ thuộc riêng user đó**, cho tới khi admin duyệt phần nội dung AI. Sau khi duyệt, mọi người tra thấy nghĩa này. Bản sửa của user vẫn luôn là của riêng họ.
- Từ custom chạy qua đúng flow hiện có: sau khi thêm, nó tự xuất hiện trong `POST /sessions/plan`. Không có màn học riêng và không cần đổi renderer.
- Backend không yêu cầu scope để thêm từ.

### 11.1 Flow

```
User nhập từ
    │
    ▼
POST /custom-words/lookup { text }
    │
    ├─ result = "existing" ──► hiện các nghĩa, user chọn
    │       ├─ status = "available" ──────────► POST /custom-words { meaningId }
    │       ├─ status = "translation_draft" ──► POST /custom-words { draftId }
    │       ├─ status = "unavailable" ────────► hiện mờ, không cho chọn
    │       └─ "Không có nghĩa tôi cần" ──────► lookup lại với { text, context }
    │
    ├─ result = "draft" ─────────────► hiện tối đa 3 nghĩa, user chọn và sửa
    │                                  ──► POST /custom-words { draftId, senseIndex, edits? }
    │
    ├─ result = "new_meaning_draft" ─► như "draft", nhưng nghĩa chỉ thuộc riêng user này
    │
    └─ result = "invalid" ───────────► báo không phải từ hợp lệ
```

Lưu ý: nhập dạng biến thể như "ran" có thể trả về `existing` với `lemma` là "run". Hiện `lemma` trong response, không hiện text user gõ.

### 11.2 `POST /v1/custom-words/lookup`

Body:

| Field     | Kiểu   | Ràng buộc                                                                                                                 |
| --------- | ------ | ------------------------------------------------------------------------------------------------------------------------- |
| `text`    | string | Bắt buộc, 1 đến 64 ký tự. Chỉ chữ cái, dấu cách, `-`, `'`; phải bắt đầu bằng chữ cái                                      |
| `context` | string | Tuỳ chọn, tối đa 200 ký tự. Mô tả nghĩa cần học; chỉ có tác dụng khi từ đã tồn tại. Nghĩa tạo ra chỉ thuộc riêng user này |

Trả `200`. Khi phải gọi AI, request có thể mất vài chục giây: đặt timeout client ít nhất **65 giây** và hiện trạng thái đang tải.

`result = "existing"`:

```json
{
  "result": "existing",
  "wordId": "01a1...",
  "lemma": "bank",
  "meanings": [
    {
      "meaningId": "01a1...",
      "status": "available",
      "partOfSpeech": "noun",
      "inRoadmap": false,
      "learned": false,
      "ipa": "/bæŋk/",
      "meaningText": "bờ sông",
      "definitionText": "Dải đất ven sông.",
      "examples": [
        {
          "text": "We sat on the bank.",
          "translation": "Chúng tôi ngồi trên bờ sông.",
          "targetLocator": { "start": 14, "end": 18 }
        }
      ]
    },
    {
      "meaningId": "01a2...",
      "status": "translation_draft",
      "partOfSpeech": "verb",
      "inRoadmap": false,
      "learned": false,
      "draftId": "01a3...",
      "ipa": "/bæŋk/",
      "meaningText": "nghiêng",
      "definitionText": "Nghiêng sang một bên khi rẽ.",
      "examples": [
        {
          "text": "The plane began to bank.",
          "translation": "Máy bay bắt đầu nghiêng.",
          "targetLocator": { "start": 19, "end": 23 }
        }
      ]
    },
    {
      "meaningId": "01a4...",
      "status": "unavailable",
      "partOfSpeech": "noun",
      "inRoadmap": false,
      "learned": false
    }
  ]
}
```

| `status`            | Ý nghĩa                                                                              | Cách thêm                         |
| ------------------- | ------------------------------------------------------------------------------------ | --------------------------------- |
| `available`         | Đã có bằng ngôn ngữ của user                                                         | `{ meaningId }`                   |
| `translation_draft` | Có sẵn nhưng chưa có ngôn ngữ của user; AI vừa dịch để xem trước                     | `{ draftId }` từ chính phần tử đó |
| `unavailable`       | Admin đã gỡ hoặc đang biên tập. Không có `meaningText`, `definitionText`, `examples` | Không thêm được                   |

`ipa` là phiên âm en-US, có thể vắng (luôn vắng với `unavailable`).

Nếu `inRoadmap = true`, hiện "Đã có trong lộ trình" thay cho nút thêm.

`learned = true` khi user đã học nghĩa này (có tiến độ ôn tập), dù từ lộ trình riêng hay chủ đề chung. Thêm lại nghĩa đã học không có tác dụng, nên hiện "Đã học" thay cho nút thêm.

Với `available` và `translation_draft`, user sửa được trước khi thêm: gửi kèm `edits` khi gọi `POST /custom-words` (mục 11.3).

`result = "draft"` hoặc `"new_meaning_draft"`:

```json
{
  "result": "draft",
  "draftId": "01a5...",
  "lemma": "serendipity",
  "senses": [
    {
      "partOfSpeech": "noun",
      "ipa": "/ˌserənˈdɪpəti/",
      "cefrLevel": "C1",
      "senseTier": "core",
      "meaningText": "sự tình cờ may mắn",
      "definitionText": "Việc tìm thấy điều tốt đẹp một cách tình cờ.",
      "examples": [
        {
          "text": "Meeting her was pure serendipity.",
          "translation": "Gặp cô ấy hoàn toàn là một sự tình cờ may mắn.",
          "targetLocator": { "start": 21, "end": 32 }
        }
      ]
    }
  ]
}
```

`targetLocator` là vị trí từ cần highlight trong `text` (`start` tính từ 0, `end` không bao gồm). Bản nháp chưa có audio; audio được tạo khi xác nhận.

`senseTier` là mức độ của nghĩa trong từ: `core` (nghĩa lõi, thường gặp hằng ngày), `common` (nghĩa thông dụng khác), `peripheral` (nghĩa hiếm hoặc chuyên ngành). Có thể là `null` với bản nháp tạo trước khi có tier; coi như `common`. Client có thể dùng để gắn nhãn, không bắt buộc. Field `popularity` cũ không còn trả về.

`result = "invalid"`: chỉ có `{ "result": "invalid" }`.

### 11.3 Thêm vào lộ trình: `POST /v1/custom-words`

Gửi đúng một trong hai dạng:

```json
{ "meaningId": "01a1...", "edits": { "meaningText": "bờ sông, bờ hồ" } }
```

```json
{
  "draftId": "01a5...",
  "senseIndex": 0,
  "edits": { "meaningText": "may mắn tình cờ" }
}
```

- `senseIndex` mặc định `0`, là vị trí trong `senses`. Bỏ qua với `translation_draft`.
- `edits` tuỳ chọn. Chỉ gửi khi user thật sự sửa; schema ở mục 11.5.
- Không gửi lại nội dung nháp. Backend đọc từ bản đã lưu và từ chối field lạ bằng `400`.

Trả `201`:

```json
{ "meaningId": "01a1...", "added": true }
```

`added = false` nghĩa là từ đã có trong lộ trình, vẫn coi là thành công.

**"Học nghĩa này"** (word detail, danh sách từ): gửi `{meaningId}` của một nghĩa chưa học của từ user đã biết. Daily dạy nó ở buổi sau như một item **mở rộng** (§5.2), trước các mở rộng khác, kể cả khi `expandKnownWords` tắt hoặc từ chưa nhớ chắc, và không tốn lượt free (§16.2). Gọi lại an toàn, không tạo trùng. Nếu tạo audio thất bại, từ vẫn được thêm; backend tự bổ sung sau, và khi đó learn step dùng text như trường hợp không có audio.

### 11.4 Danh sách và xoá

`GET /v1/custom-words` trả toàn bộ lộ trình riêng, mới nhất trước, không phân trang (tối đa 500 từ):

```json
{
  "words": [
    {
      "meaningId": "01a1...",
      "wordId": "01a0...",
      "lemma": "serendipity",
      "partOfSpeech": "noun",
      "meaningText": "may mắn tình cờ",
      "definitionText": "Việc tìm thấy điều tốt đẹp một cách tình cờ.",
      "examples": [
        {
          "text": "Meeting her was pure serendipity.",
          "translation": "Gặp cô ấy hoàn toàn là một sự tình cờ may mắn.",
          "targetLocator": { "start": 21, "end": 32 }
        }
      ],
      "ipa": "/ˌserənˈdipəti/",
      "audioUrl": "https://...mp3",
      "overridden": true,
      "translationPending": false,
      "recalled": false
    }
  ]
}
```

| Field                                       | Xử lý trên UI                                                                                                                              |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `meaningText`, `definitionText`, `examples` | Đã áp bản sửa của user. `null` khi `translationPending` hoặc `recalled`                                                                    |
| `ipa`                                       | `null` khi `translationPending` hoặc `recalled`                                                                                            |
| `audioUrl`                                  | Có thể `null`: ẩn nút phát                                                                                                                 |
| `overridden`                                | `true`: hiện nút "Khôi phục bản gốc"                                                                                                       |
| `translationPending`                        | `true` sau khi user đổi `explanationLocale`: hiện "Đang dịch". Từ tạm không vào session, backend tự dịch dần, có thể mất tới vài chục phút |
| `recalled`                                  | `true`: admin đã gỡ. Hiện "Không còn khả dụng", chỉ cho xoá                                                                                |

`DELETE /v1/custom-words/{meaningId}` trả `200 { meaningId, removed: true }`, hoặc `404` nếu từ không có trong lộ trình. Từ không còn được lên lịch ôn, bản sửa riêng bị xoá. Lịch sử học được giữ nguyên, và từ vẫn có thể xuất hiện trong mode `random`.

### 11.5 Sửa nội dung riêng

`PUT /v1/custom-words/{meaningId}/override` trả `200 { meaningId, overridden: true }`. Cùng schema với `edits`. Backend **gộp theo field**: field không gửi giữ nguyên bản sửa trước, nên sửa nghĩa không làm mất ví dụ đã sửa. `POST /custom-words` kèm `edits` cũng gộp như vậy.

```json
{
  "meaningText": "may mắn tình cờ",
  "definitionText": "Định nghĩa theo cách của tôi.",
  "examples": [
    {
      "text": "What a serendipity!",
      "translation": "Thật may mắn!",
      "targetLocator": { "start": 7, "end": 18 }
    }
  ]
}
```

- Cả ba field đều tuỳ chọn, nhưng phải có ít nhất một. Field chưa từng sửa dùng theo bản gốc. Muốn bỏ một field đã sửa thì không có cách riêng: `DELETE .../override` khôi phục cả ba.
- `meaningText`, `definitionText`, `text`, `translation`: 1 đến 500 ký tự.
- `examples`: 1 đến 3 phần tử, thay toàn bộ danh sách ví dụ. Khi user chỉ sửa một ví dụ, gửi cả danh sách lấy từ `GET /custom-words`.
- `targetLocator` chỉ cần nằm trong `text`, **không bắt buộc khớp đúng từ gốc**. Câu dùng dạng biến thể ("ran" với từ "run") vẫn hợp lệ: nếu client không tự tìm được vị trí, cho user chọn đoạn cần highlight trong câu, rồi gửi `start`, `end` của đoạn đó.
- `404` nếu từ không có trong lộ trình.

`DELETE /v1/custom-words/{meaningId}/override` trả `200 { meaningId, overridden: false }`. Bản sửa áp dụng cho session tạo sau đó; session đang chạy giữ nội dung cũ. Bản sửa gắn với ngôn ngữ hiện tại, nên đổi `explanationLocale` thì user sẽ thấy bản gốc của ngôn ngữ mới.

### 11.6 Lỗi

Theo định dạng ở mục 9.

| HTTP | `code`                         | Khi nào                                                                            | Client xử lý                          |
| ---- | ------------------------------ | ---------------------------------------------------------------------------------- | ------------------------------------- |
| 400  | `VALIDATION_FAILED`            | Text sai định dạng, field lạ, `targetLocator` sai                                  | Sửa lỗi nhập                          |
| 409  | `WORD_ALREADY_EXISTS`          | Bản nháp đã cũ vì từ vừa được thêm từ nguồn khác                                   | Tự gọi lại lookup                     |
| 422  | `CUSTOM_WORD_INVALID`          | `draftId` không tồn tại, thuộc ngôn ngữ khác, hoặc sai `senseIndex`                | Tự gọi lại lookup                     |
| 422  | `CUSTOM_WORD_UNAVAILABLE`      | Nghĩa đã bị gỡ hoặc chưa có ở ngôn ngữ này                                         | Gọi lại lookup để cập nhật trạng thái |
| 429  | `CUSTOM_WORD_LIMIT_REACHED`    | Hết 30 lần tạo bằng AI trong ngày (UTC), lộ trình đủ 500 từ, hoặc từ đã đủ 8 nghĩa | Hiện thông báo chung. Không tự retry  |
| 503  | `LEXICAL_PROVIDER_UNAVAILABLE` | AI lỗi hoặc chưa cấu hình; `retryable: true`                                       | Cho user thử lại                      |

Từ đã có sẵn hoặc bản nháp đã lưu không tính vào hạn mức 30 lần.

Các số trên là giá trị thử nghiệm và có thể đổi. Không hardcode ở client.

### 11.7 Checklist

1. Màn thêm từ: ô nhập, kiểm tra độ dài và ký tự ở client, trạng thái tải dài cho lookup.
2. Xử lý đủ 4 giá trị `result` và 3 giá trị `status`, kèm `inRoadmap`.
3. Nút "Không có nghĩa tôi cần" để lookup lại với `context`. Nói rõ nghĩa này chỉ dành cho riêng user.
4. Xem trước bản nháp: chọn nghĩa, sửa, highlight theo `targetLocator`. Nói rõ phần sửa chỉ áp dụng cho riêng user.
5. Nhãn cho biết nội dung do AI tạo.
6. Màn "Từ của tôi": danh sách, xoá, sửa, khôi phục bản gốc, các trạng thái `translationPending` và `recalled`.
7. `409` và `422 CUSTOM_WORD_INVALID`: tự lookup lại, không báo lỗi cho user.
8. Sau khi thêm từ, làm mới `GET /me/learn-home`.

## 12. Challenge Map (Match Madness)

Màn chơi tuỳ chọn, tách hẳn khỏi Daily. Chỉ dùng từ **đã học** trong Daily. Không bao giờ chặn từ mới, không đổi lịch ôn (SRS), không tính tiến độ phát âm: thắng hay thua đều không ảnh hưởng `dueCount` hay `nextReviewAt`. Mọi con số dưới đây là giá trị thử nghiệm (`POLICY.challenge`), đọc từ response, không hardcode.

- **Chapter** = 12 nghĩa mới ("core") + tối đa 3 nghĩa ôn lại từ các chapter trước (chapter 1 không có). Mỗi chapter có 3 level, chơi liền nhau được, không cần quay về Daily.
- Một nghĩa chỉ làm core cho đúng một chapter. Trong một chapter, không có 2 thẻ trùng chữ tiếng Anh hoặc trùng nghĩa hiển thị (so sánh không phân biệt hoa thường/khoảng trắng). Vì vậy học 12 từ nhưng có thể chỉ đủ 11 nghĩa hợp lệ.
- Chapter được tạo (đóng băng nội dung) khi user **bắt đầu run đầu tiên** của nó, theo `explanationLocale` lúc đó. Đổi ngôn ngữ sau đó không đổi chapter cũ (`explanationLocale` trong response cho biết ngôn ngữ của chapter).
- Chỉ chapter/level sớm nhất chưa qua là mở. Level đã qua chơi lại được; sao và điểm cao nhất chỉ tăng, không bao giờ giảm.

```
GET /me/challenge-map ──► currentNode
        │
POST /challenge/chapters/{c}/levels/{l}/runs ──► plan (status issued, 15 phút để start)
        │
POST /challenge/runs/{id}/start ──► startedAt (bắt đầu đếm 90 s SAU response này)
        │   client chơi, chấm tại máy, ghi events
POST /challenge/runs/{id}/commit ──► result, unlock, nextAction
```

### 12.1 `GET /v1/me/challenge-map`

Chỉ đọc, không tạo gì.

```jsonc
{ "configVersion": "match-madness-trial-v1", "gameMode": "match_madness",
  "chapters": [
    { "id": "...", "chapterNo": 1, "state": "active", "titleKey": "challenge.chapter.1", "explanationLocale": "vi-VN",
      "coreMeaningCount": 12, "reviewMeaningCount": 0, "starsEarned": 2, "maxStars": 9,
      "levels": [
        { "levelNo": 1, "state": "cleared", "bestStars": 2, "bestScore": 1020,
          "goalMatches": 8, "visiblePairs": 3, "timeLimitMs": 90000,
          "starCriteria": { "two": { "maxElapsedMs": 80000, "maxMistakes": 2 }, "three": { "maxElapsedMs": 60000, "maxMistakes": 0 } } },
        { "levelNo": 2, "state": "available", "bestStars": 0, "bestScore": 0, "goalMatches": 12, ... },
        { "levelNo": 3, "state": "locked", "bestStars": 0, "bestScore": 0, "goalMatches": 16, ... } ] } ],
  "nextChapter": { "chapterNo": 2, "state": "locked", "eligibleNewCount": 5, "requiredNewCount": 12 },
  "currentNode": { "chapterNo": 1, "levelNo": 2 } }
```

- `chapters[].state`: `active` (đang chơi), `completed` (level 3 có ≥ 1 sao), `content_unavailable` (một số từ đã bị gỡ và không còn từ đã học nào thay thế được: hướng user về Daily).
- `levels[].state`: `locked | available | cleared` (cleared = có ≥ 1 sao).
- `levels[]` có sẵn mục tiêu của level (`goalMatches`, `visiblePairs`, `timeLimitMs`, `starCriteria`) theo policy hiện tại, để sheet của level hiện trước khi tạo run. Run đã tạo thì dùng số trong plan (12.2).
- `nextChapter.state`: `locked` (chapter hiện tại chưa qua), `needs_vocabulary` (hiện `eligibleNewCount / requiredNewCount`, CTA về Daily), `ready` (bấm vào là tạo chapter khi start run).
- Chưa có chapter nào: `chapters: []`, `nextChapter.chapterNo = 1`.
- `currentNode`: node cần focus, `null` khi không có gì chơi được.

### 12.2 Tạo run: `POST /v1/challenge/chapters/{chapterNo}/levels/{levelNo}/runs`

Body `{}` hoặc `{ "boardRefills": ["together", "staggered"] }`: các luật nạp ô (12.3 mục 1) client replay được. Server chỉ phát `staggered` khi client liệt kê nó và level có `visiblePairs >= 3`; còn lại là `together`. Response `201`:

```jsonc
{
  "runId": "...",
  "status": "issued",
  "gameMode": "match_madness",
  "chapterNo": 1,
  "levelNo": 2,
  "policyVersion": "match-madness-trial-v2",
  "contentVersion": 1,
  "explanationLocale": "vi-VN",
  "goalMatches": 12,
  "visiblePairs": 4,
  "timeLimitMs": 90000,
  "minMatchesBetweenRepeats": 3,
  "starCriteria": {
    "two": { "maxElapsedMs": 80000, "maxMistakes": 3 },
    "three": { "maxElapsedMs": 60000, "maxMistakes": 1 },
  },
  "score": {
    "match": 100,
    "streakStep": 10,
    "maxStreakSteps": 5,
    "mistake": 20,
    "perSecondLeft": 5,
  },
  "refill": "staggered",
  "boardSeed": "9f2c...",
  "expiresAt": "2026-11-10T14:45:00.000Z",
  "pairs": [
    {
      "pairId": "...",
      "wordTileId": "...",
      "meaningTileId": "...",
      "word": "reimburse",
      "meaning": "hoàn trả chi phí",
    },
  ],
}
```

- `pairs` có đúng `goalMatches` phần tử, theo **thứ tự hàng đợi**. Level 3 có 16 lượt từ 12–15 nghĩa: một nghĩa có thể xuất hiện 2 lần, mỗi lần một `pairId`/tile id riêng, cùng `word`/`meaning`.
- Mỗi user chỉ có **một** run đang mở (issued hoặc started). Tạo run khi đã có run mở → `409 CHALLENGE_RUN_ACTIVE` với `details.runId`: cho user tiếp tục (`status`) hoặc bỏ (`quit`).
- Run `issued` hết hạn sau 15 phút nếu chưa start.
- 1 sao = qua màn trong 90 s. 2 và 3 sao cần cả điều kiện thời gian và số lần sai của `starCriteria`. Không hardcode ngưỡng.

### 12.3 Luật bàn chơi (client phải làm giống hệt server)

Server chấm lại bằng đúng các luật này, nên client lệch luật sẽ bị `422`.

1. **Thẻ đang hiện.** Cột từ và cột nghĩa được giữ riêng, mỗi cột tối đa `visiblePairs` thẻ. Một cặp **ghép được** khi cả hai thẻ của nó đang hiện. Cặp **hợp lệ** là cặp trong hàng đợi thoả cả hai điều kiện: (a) nghĩa của nó không đang hiện ở cột nào, (b) nghĩa đó chưa được nối đúng trong `minMatchesBetweenRepeats` lần nối đúng gần nhất. "Cùng nghĩa" = cùng `word` (một chapter không có 2 nghĩa trùng `word`). Cặp không hợp lệ thì giữ nguyên vị trí trong hàng đợi. Luật nạp ô theo `refill` của plan (thiếu = `together`, cho plan cũ):
   - **Bàn đầu** (cả hai luật): lần lượt lấy cặp hợp lệ đầu tiên, đặt cả hai thẻ, đến khi đủ `visiblePairs` cặp. Không cặp nào hợp lệ mà bàn trống thì lấy cặp đầu hàng đợi.
   - **`together`:** sau mỗi cặp **đúng**, bỏ cặp đó khỏi bàn rồi nạp như bàn đầu.
   - **`staggered`:** sau mỗi cặp **đúng**, bỏ hai thẻ của cặp đó, rồi:
     1. Cặp nào chỉ có một thẻ trên bàn thì đặt nốt thẻ kia (luôn còn chỗ: mỗi cột vừa trống một ô). Sau bước này mọi thẻ đều ghép được.
     2. Nếu bàn trống: nạp như bàn đầu, rồi dừng.
     3. Cột từ còn chỗ thì lấy cặp hợp lệ đầu tiên, chỉ đặt **thẻ từ**. Sau đó cột nghĩa còn chỗ thì lấy cặp hợp lệ đầu tiên (đã tính thẻ vừa đặt), chỉ đặt **thẻ nghĩa**. Không có cặp hợp lệ thì để trống ô đó.

     Vì thế hai thẻ vừa hiện không bao giờ là một cặp (trừ bàn đầu và bàn trống), luôn có ít nhất một cặp ghép được, và mỗi cột có tối đa một thẻ chưa có cặp trên bàn. Chọn thẻ đó vẫn được; nối nó với bất kỳ thẻ nào là **sai** (`false`, không phải tile lạ). Ví dụ `visiblePairs` 4, hàng đợi A B C D E F: bàn đầu A B C D | A B C D; nối B → từ A C D E, nghĩa A C D F; nối A → từ C D E F, nghĩa C D F E.

   `test/fixtures/match-madness-replay.json` có một run `together` và một run `staggered` (thứ tự cột sau mỗi cặp đúng, events, kết quả) sinh từ code server: client phải tái tạo đúng từng bước.

2. **Thứ tự cột** (tính lại lúc đầu và sau mỗi cặp đúng; sai thì không đổi): với mỗi tile đang hiện, `h = lowercase hex SHA256(UTF8(boardSeed + "|" + correctCount + "|" + side + "|" + tileId))`, `side` là `word` hoặc `meaning`; xếp tăng dần theo `h` (trùng thì theo `tileId`). Hai cột xếp độc lập. Test vector (seed `00112233445566778899aabbccddeeff`, tileId `018f0000-0000-7000-8000-000000000001`, count 0, side `word`) → `a1eedcdd4a2b5f8ffd4f2133437cc340a0fcb76214ccc2dd789dbc2aac1a8158`. Có thể animate ≤ 200 ms; reduce-motion thì đổi ngay.
3. **Nối:** chạm một thẻ word + một thẻ meaning, thứ tự nào cũng được; chạm thẻ khác cùng cột thì đổi lựa chọn. Đúng khi cả hai thẻ cùng `pairId`. Sai: hai thẻ vẫn ở lại, combo về 0. Không có hint, check hay reveal.
4. **Điểm** (chỉ để vui, không dùng mở khoá), theo `score` của plan: mỗi cặp đúng `match + streakStep × min(combo, maxStreakSteps)` với combo tính cả cặp vừa nối; mỗi lần sai `−mistake`; qua màn cộng `perSecondLeft × floor((timeLimitMs − elapsedMs) / 1000)`; tổng không âm (chỉ kẹp ở cuối, không kẹp từng bước). Luật điểm đóng băng trong plan lúc tạo run. Client hiện điểm tạm thời; điểm chính thức là `result.score` sau commit.

### 12.4 Start, commit, quit, status

- `POST /v1/challenge/runs/{runId}/start` body `{}` → `200 {runId, status: "started", startedAt, timeLimitMs}`. Gọi lại trả đúng `startedAt` cũ. Chỉ bắt đầu đếm giờ **sau** khi có response. Từ lúc start có 15 phút để commit (kể cả retry).
- `POST /v1/challenge/runs/{runId}/commit`:
  ```jsonc
  {
    "events": [
      {
        "seq": 1,
        "type": "match",
        "elapsedMs": 1840,
        "wordTileId": "...",
        "meaningTileId": "...",
      },
      {
        "seq": 2,
        "type": "match",
        "elapsedMs": 3020,
        "wordTileId": "...",
        "meaningTileId": "...",
      },
    ],
    "endedReason": "quit",
    "endedElapsedMs": 3020,
  }
  ```

  - Mỗi lần nối (đúng hoặc sai) là một event. `seq` liên tiếp từ 1. `elapsedMs` = thời gian monotonic từ lúc nhận response start, số nguyên, tăng ngặt, ≤ 90000. Tối đa 200 events.
  - `goal_reached`: event cuối là cặp đúng thứ `goalMatches`, `endedElapsedMs` = `elapsedMs` của event đó. `time_up`: chưa đủ, `endedElapsedMs = 90000`. `quit`: chưa đủ, `lastEvent.elapsedMs ≤ endedElapsedMs < 90000`.
  - Đồng hồ không dừng khi app vào background: quay lại mà quá hạn thì commit `time_up`.
  - Response `200`:
    ```jsonc
    {
      "runId": "...",
      "status": "committed",
      "result": {
        "outcome": "cleared",
        "starsThisRun": 2,
        "bestStars": 2,
        "correctMatches": 12,
        "mistakes": 1,
        "longestCombo": 8,
        "elapsedMs": 68600,
        "score": 1685,
        "bestScore": 1685,
      },
      "unlock": { "kind": "level", "chapterNo": 1, "levelNo": 3 },
      "nextAction": "play_next_level",
    }
    ```
  - `outcome`: `cleared | failed | quit`. `failed`/`quit` luôn 0 sao.
  - `unlock.kind`: `level` (qua level lần đầu, mở level sau), `chapter_ready` (qua level 3 lần đầu và đã đủ từ cho chapter sau), `needs_vocabulary` (qua level 3 nhưng thiếu từ; có `eligibleNewCount`, `requiredNewCount`), `none` (chơi lại, thua hoặc bỏ).
  - `nextAction`: `play_next_level | open_map | learn_more | retry`.
  - **Idempotent:** retry nguyên body trả đúng response cũ. Body khác → `409 CHALLENGE_COMMIT_CONFLICT`.
- `POST /v1/challenge/runs/{runId}/quit` body `{}`: dùng khi **mất events** (crash, đổi máy). Run `issued` → `{runId, status: "abandoned"}`, không tính lượt chơi. Run `started` → kết thúc với 0 sao, trả `{runId, status: "committed", response}` (cùng dạng response commit). Còn events thì nên commit với `endedReason: "quit"`. Gọi lại trả trạng thái cuối.
- `GET /v1/challenge/runs/{runId}/status` → `{runId, status, chapterNo, levelNo, startedAt, expiresAt, response, run}`. `status`: `issued | started | committed | abandoned | expired`. `response` là response commit khi đã commit. `run` là plan (cùng dạng 12.2) khi run còn mở, để khôi phục sau khi app bị tắt.

### 12.5 Nội dung thay đổi

- Từ bị admin gỡ, hoặc từ riêng bị user xoá khỏi danh sách, không xuất hiện trong run tạo sau đó. Lần tạo run tiếp theo, backend thay đúng các ô đó bằng từ đã học sớm nhất còn hợp lệ, tăng `contentVersion`; sao và mở khoá giữ nguyên. Run đang chơi vẫn chơi hết được.
- Không đủ từ thay thế: map hiện `content_unavailable`, tạo run trả `409 CHALLENGE_CONTENT_UNAVAILABLE`. Học thêm trong Daily là mở lại.

### 12.6 Home

`learn-home` chưa có tóm tắt Challenge Map: gọi `GET /v1/me/challenge-map` (một request) và hiện `currentNode`, `starsEarned` hoặc tiến độ `nextChapter`.

### 12.7 Lỗi

| HTTP | `code`                            | Client xử lý                                                                                              |
| ---- | --------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 403  | `CHALLENGE_LEVEL_LOCKED`          | Level/chapter chưa mở. Về map                                                                             |
| 404  | `CHALLENGE_RUN_NOT_FOUND`         | Run không tồn tại hoặc của user khác. Về map                                                              |
| 409  | `CHALLENGE_RUN_ACTIVE`            | Còn run đang mở, `details.runId`. Tiếp tục hoặc `quit`                                                    |
| 409  | `CHALLENGE_RUN_NOT_STARTED`       | Commit khi chưa start. Gọi start                                                                          |
| 409  | `CHALLENGE_COMMIT_CONFLICT`       | Run đã kết thúc với body khác. Gọi `status`, không tạo lại body                                           |
| 409  | `CHALLENGE_NOT_ENOUGH_VOCABULARY` | `details: {eligibleNewCount, requiredNewCount}`. CTA về Daily                                             |
| 409  | `CHALLENGE_CONTENT_UNAVAILABLE`   | Học thêm từ rồi thử lại                                                                                   |
| 410  | `CHALLENGE_RUN_EXPIRED`           | Run hết hạn hoặc đã bỏ. Tạo run mới                                                                       |
| 422  | `CHALLENGE_INVALID_EVENTS`        | Events không khớp luật 12.3 hoặc `elapsedMs` dài hơn thời gian thực từ lúc start. Bỏ run, log `requestId` |

## 13. Hết từ mới, nợ ôn và "Tôi biết từ này"

Theo spec "Scope Completion & Review Load" v1.0. Mọi ngưỡng nằm trong `POLICY.reviewLoad` và đang là giá trị thử nghiệm.

### 13.1 Nguồn từ

- Scope (Collection + các Topic đã chọn) chỉ quyết định **từ mới**. Phần ôn của daily, Random "Tất cả" và Weak lấy mọi nghĩa đã học, trừ nghĩa chỉ thuộc Collection đang tạm dừng (§13.5).
- Đổi scope không đổi tiến trình. Nghĩa đã học ở chỗ khác không bị dạy lại.

### 13.2 `GET /v1/me/learn-home`: thêm bốn khối

```jsonc
"scope": { "status": "ok | low | exhausted", "remainingNewMeanings": 14, "pendingCustomMeanings": 0, "sessionsLeftEstimate": 3,
           "remainingNewWords": 12, "pendingCustomWords": 0, "remainingExpansions": 3,
           "topics": [{ "topicId": "...", "remainingNewMeanings": 0, "remainingNewWords": 0, "remainingExpansions": 0, "totalMeanings": 120 }],
           "organizedBy": "level | topic", "priorityTopicIds": ["..."], "sequential": false,
           "sequence": { "currentTopicId": "...", "nextTopicId": "..." } | null, "justCompletedTopicIds": ["..."] },
"reviewLoad": { "backlog": 34, "dueCap": 10, "effectiveNewPerSession": 2,
                "newWordReason": "goal | user_override | auto_balanced | checkpoint_gate | scope_limited | scope_exhausted",
                "override": { "value": 2, "mode": "until_date", "until": "2026-11-15T16:59:59.000Z" } /* hoặc null */,
                "autoBalance": false, "promptChoice": true },
"sessionSize": { "mode": "auto | fixed", "sessionMinutes": 10 /* null ở Tự chọn */, "estimatedMinutes": 9,
                 "content": { "reviews": 10, "newWords": 2, "expansions": 2 } },
"pace": { "reason": "steady | catching_up | recall_below_target", "suggestedNewPerSession": 3, "upcomingDue": 24,
          "recallRate": 0.85, "sessionsPerWeek": 4.5, "loadFactor": 0.7 }
```

- `sessionSize.content` là nội dung buổi daily kế tiếp đúng như planner sẽ chọn. Thẻ "Bài học hôm nay" hiển thị `newWords` và `expansions` từ đây ("2 từ mới · 2 nghĩa mới"). `expansions` chỉ đếm từ đã biết có thể mở rộng ngay (lộ trình riêng, hoặc từ đã nhớ chắc), mỗi từ một nghĩa. Ở Tự động, chỗ mở rộng không dùng hết được chuyển sang từ mới, nên `content.newWords` có thể lớn hơn `effectiveNewPerSession`.
- `sessionSize.estimatedMinutes` là thời lượng ước tính của buổi daily kế tiếp (theo `content` và `dailySpeaking`). Tự chọn: hiện "≈ 12 phút". Tự động: hiện "Khoảng 10 phút" theo `sessionMinutes`; `estimatedMinutes` có thể nhỏ hơn khi không còn đủ nội dung. 0 khi không có gì để học.
- Ở Tự động, `dueCap` và `effectiveNewPerSession` là phần chia của thời lượng (§13.7), `newWordReason: "goal"` nghĩa là theo thời lượng, `override` luôn `null`, `autoBalance` và `promptChoice` luôn `false`.
- `pace` là nhịp học đo từ chính người học (§13.8). `suggestedNewPerSession` là số từ mới mỗi buổi mà nhịp đó gánh được, kèm `reason`. Ở Tự chọn, khi `dailyNewWordGoal` lớn hơn con số này, Home có thể gợi ý giảm ("Bạn đang nhớ 85%, nên học 3 từ mới mỗi buổi"). `null` khi chưa có số liệu daily. `upcomingDue`: số từ đến hạn trong 7 ngày tới. `loadFactor` < 1 nghĩa là user từng báo buổi học nặng.
- `dueCount` bằng `reviewLoad.backlog`: chỉ đếm nghĩa thuộc diện ôn.
- Đếm theo **từ** (dùng để hiển thị "Còn 12 từ mới · 3 nghĩa mở rộng"): `remainingNewWords` = số từ chưa biết còn nghĩa trong scope; `pendingCustomWords` = số từ chưa biết trong lộ trình riêng; `remainingExpansions` = số nghĩa chưa học của từ đã biết mà Daily có thể mở rộng (lộ trình riêng luôn tính; khi `expandKnownWords` bật thêm nghĩa lõi/thông dụng từ level user trở lên và nghĩa trong topic đang học), chưa xét từ đã nhớ chắc hay chưa. Theo từng topic: mở rộng là nghĩa chưa học của từ đã biết trong topic, bằng 0 khi toggle tắt. `remainingNewMeanings` / `pendingCustomMeanings` vẫn đếm theo nghĩa như cũ.
- Bộ theo trình độ: `topics` là mọi topic của bộ (scope là cả bộ). `organizedBy`, `priorityTopicIds`, `sequential`, `sequence`, `justCompletedTopicIds`: xem §3.2.
- `status = exhausted` khi scope không còn nghĩa nào chưa học (`remainingNewMeanings = 0`). `low` và `sessionsLeftEstimate` tính theo `remainingNewWords`. `effectiveNewPerSession` / `newWordReason` chỉ nói về từ mới; mở rộng không tính vào.
- `low` nghĩa là còn ít hơn một chặng (`weeklySessionGoal` buổi). `sessionsLeftEstimate` chỉ là ước lượng, null khi không có từ mới mỗi buổi.
- `promptChoice: true` thì hiện màn Review Load Choice, nhưng **không** hiện giữa session và tối đa một lần mỗi lần mở app. Chọn bất kỳ lựa chọn nào thì gọi `POST /v1/me/review-load/ack {backlog}` (trả `{backlog}`), sau đó `promptChoice` thành false trên mọi thiết bị.
- `checkpoint_gate` được giữ chỗ và hiện không bao giờ xuất hiện.

### 13.3 Plan daily

- Body nhận thêm:
  - `reviewOnly: true`: chỉ ôn, không từ mới, không chiếm slot Journey;
  - `knownCheck: true` (§13.6).

  Gửi các trường này với mode khác daily thì trả 400.

- Response daily có thêm `newWords: {requested, issued, expansions, withheldReason}`, kể cả khi plan rỗng (`sessionId: null`). `issued` chỉ đếm từ mới; `expansions` là số nghĩa mở rộng đã phát hành (không tính vào `requested`/`issued`).
  - `withheldReason` là `null | review_only | user_override | auto_balanced | scope_limited | scope_exhausted | checkpoint_gate | free_limit` (`free_limit`: §16).
  - **Client chỉ tự plan tiếp daily khi `withheldReason == null`.** Mọi lý do khác thì đi thẳng tới màn kết quả.
- Step ôn (`phase: "due_review"`) có thêm `sourceTopic: {id, name}`, tên đã localize. Từ tự thêm có tên "Từ của bạn" / "Your words".
- Plan daily có thêm `reviewWords: [{wordId, meaningId, lemma, sourceTopic}]`, gồm đúng các từ plan này ôn, dùng cho màn "Ôn từ bạn đã học".
  - Màn này chỉ hiện **số từ** (`reviewWords.length`) và **các chủ đề** (`sourceTopic.name` không trùng). **Không hiện `lemma`**: bài ôn ngay sau có thể là gõ từ hoặc ghép chữ, nên hiện chữ trước sẽ thành chép lại, mà server vẫn chấm là tự nhớ.

### 13.4 Commit

- Response có thêm `scopeEvents: {completedTopicIds, scopeExhausted, collectionCompleted}`. Trường này chỉ có giá trị ở commit làm số từ mới về 0. Retry trả đúng sự kiện cũ.
- `summary.knownMeanings` là số từ qua "Tôi biết từ này" (sắp gỡ; dùng `summary.newWords.groups.known`, §15).

### 13.5 Settings, giảm tạm thời, tạm dừng ôn

- `PUT /v1/me/settings` nhận thêm `autoBalanceNewWords`. Đổi `dailyNewWordGoal` hoặc chuyển sang Tự động thì override bị hủy. `autoBalanceNewWords`, override và Review Load Choice chỉ áp dụng ở chế độ Tự chọn: ở Tự động giá trị `autoBalanceNewWords` đã lưu được giữ nhưng bị bỏ qua. `GET /v1/me` trả các cột mới trong `settings` và `reviewPauses: [{collectionId, pausedAt}]`.
- `PUT /v1/me/new-word-override {value, mode, until?}` trả `{override}`:
  - `value` từ 1 đến goal − 1, ngoài khoảng thì trả 400;
  - `mode` là `until_date` hoặc `until_backlog_clear`;
  - với `until_date`, thiếu `until` thì server đặt đến hết Chủ Nhật tuần này theo `timeZone`; `until` ở quá khứ thì trả 400;
  - ở chế độ Tự động: `409 NEW_WORD_OVERRIDE_AUTO_MODE` (ẩn nút "giảm tạm thời").

  `DELETE /v1/me/new-word-override` để hủy. `until_backlog_clear` tự hết ở commit đầu tiên còn ≤ 10 từ chờ ôn.

- `PUT|DELETE /v1/me/review-pauses/{collectionId}`:
  - collection không tồn tại hoặc chưa publish: 404;
  - là active collection: `422 REVIEW_PAUSE_ACTIVE_COLLECTION`.

  Nghĩa thuộc cả Collection tạm dừng và active collection vẫn được ôn. Từ tự thêm không bao giờ bị tạm dừng.

- Random practice nhận `filter`: `{collectionId}`, `{topicIds: [...]}` (1–100) hoặc `{customOnly: true}`.
  - Collection hoặc Topic không tồn tại: 404. Mảng rỗng: 400.
  - Không có nghĩa nào khớp thì trả plan rỗng.
  - Lọc theo đúng Collection đang tạm dừng vẫn lấy được từ của nó.
- `GET /v1/catalog/collections`: mỗi Collection và Topic có thêm `learnedMeanings`/`totalMeanings` và `learnedWords`/`totalWords` (§3.2).
- `GET /v1/me/journey` và `GET /v1/me/challenge-map` có thêm `newWordsBlockedReason`: `scope_exhausted` hoặc null.

### 13.7 Chế độ Tự động: chia thời lượng

- Mỗi lần plan daily (và mỗi lần mở learn-home), server quy `sessionMinutes` ra số item bằng **tốc độ thật của user** (§13.8): số giây một từ ôn, một từ mới. User mới dùng giá trị khởi đầu (`POLICY.sessionBudget.secondsPerStep`). `dailySpeaking` bật (và `capabilities.microphone`) thì tính thêm phần ghi âm. Thời lượng nhân với `pace.loadFactor`.
- Thứ tự: **ôn đến hạn** trước, tối đa 60% thời lượng khi còn nội dung mới; rồi **từ mới và mở rộng**, không quá số mà nhịp học gánh được (`pace.suggestedNewPerSession`) và thời gian còn lại, ít nhất 1 khi scope còn. Phần thời gian nhịp học giữ lại không dồn sang ôn, nên buổi có thể ngắn hơn `sessionMinutes`. Hết nội dung mới thì phần ôn lấy cả buổi. `reviewsPerSession` đã chọn vẫn là giới hạn trên của phần ôn.
- Plan daily: `newWords.requested` là số từ mới theo thời lượng. Scope hết từ mới: `requested` là 1, `issued: 0`, `withheldReason: "scope_exhausted"`. Free limit vẫn cắt phần từ mới như Tự chọn (`free_limit`).
- Thời lượng chỉ là ước lượng ("khoảng"), không phải giới hạn cứng: client không đếm giờ, không cắt buổi.

### 13.8 Nhịp học và câu hỏi sau buổi

Chi tiết: `docs/adaptive-pacing.md`.

- Mỗi lần commit daily, server ghi nhận thời gian từng bài (từ `elapsedMs`), tỉ lệ nhớ khi ôn và số buổi mỗi tuần. **Gửi `elapsedMs` cho mọi event**: thiếu ở bài nào thì phần thời gian của cả buổi bị bỏ qua.
- Từ mới mỗi buổi (Tự động, hoặc Tự chọn có `autoBalanceNewWords`) không vượt số mà nhịp học gánh được: còn nợ ôn hơn sức một buổi thì chỉ 1 từ mới (`catching_up`), nhớ dưới 80% thì giảm (`recall_below_target`).
- Màn kết quả daily (chỉ ở Tự động: ở Tự chọn câu trả lời không đổi gì) cho người học đánh giá **"Nhẹ · Vừa · Nặng"**, theo hai cách:
  - Người học tự mở: nút "Đánh giá buổi học" dưới "Xong", có ở mọi buổi Daily Tự động.
  - App chủ động hỏi (hàng chip trên "Xong") **chỉ khi server bảo**: response commit của Daily có `loadFeedback`:
    ```jsonc
    "loadFeedback": { "ask": true, "reason": "calibration | overrun | abandoned | shortened" } // hoặc null
    ```
    Server quyết định theo dấu hiệu nó đo được: buổi Daily thứ 2 và thứ 5 ở một thời lượng (`calibration`), buổi dài hơn 1,3 × thời lượng đã chọn (`overrun`), buổi Daily trước được cấp mà không commit (`abandoned`), buổi đang bị rút ngắn và 5 buổi chưa hỏi (`shortened`); tối đa một lần mỗi 7 ngày (một câu trả lời tự mở cũng tính); hỏi 3 lần không được trả lời thì chỉ hỏi lại khi đổi thời lượng. Số liệu: `POLICY.pace.loadAsk`. `null` ở Tự chọn và ở lượt ôn có `chainsToNewWords` (màn kết quả của nó không hiện); không có khoá này ở các mode khác. Retry trả lại đúng giá trị cũ. `reason` chỉ để thống kê, app không cần hiện.
  - Daily hai lượt (ôn rồi từ mới): gửi cho session của lần commit cuối.
- Gửi `POST /v1/sessions/{sessionId}/feedback` `{"load": "light" | "right" | "heavy"}` → `200 {sessionId, load}`. Chỉ lần trả lời đầu được tính; gửi lại trả về câu trả lời đã lưu. Mỗi lần "Nặng" làm các buổi Tự động sau ngắn đi khoảng 30% (tối đa còn một nửa); "Nhẹ" chỉ trả lại phần đã giảm, không vượt thời lượng đã chọn.
  - Lỗi: `409 SESSION_NOT_COMMITTED` (chưa commit), `422 INVALID_SUBMISSION` (không phải daily), `403 SESSION_NOT_OWNED`, `404`, `400` (sai `load`).
  - Không bắt buộc: bỏ qua câu hỏi thì không gửi gì.

### 13.6 "Tôi biết từ này" (thử nghiệm, bật bằng `knownCheck: true`)

- Ngay trước mỗi Learn card có một task `typing` với `phase: "known_check"`. Learn step có thêm `knownCheckTaskId` và `skippableTaskIds`.
- Hỏi người dùng trước khi hiện card:
  - **Chọn "Học":** bỏ qua task check (không gửi kết quả), học như bình thường.
  - **Chọn "Tôi biết từ này":** hiện task check.
    - Đúng ngay lần đầu, không gợi ý: bỏ qua card và các task trong `skippableTaskIds`. Không cần gửi chúng, cũng không cần đưa learn step vào `learnStepsCompleted`. Từ được tính là đã học, lần ôn đầu sau 7 ngày.
    - Sai: hiện card và học như bình thường. Lần sai này không bị tính là quên.
- **Đánh dấu "Tôi biết từ này", không làm check:** gửi id learn step trong `knownLearnSteps` (commit body). Bỏ qua task check, card và các task trong `skippableTaskIds`; không đưa learn step vào `learnStepsCompleted`. Từ được tính là đã học, lần ôn đầu sau 7 ngày, trừ khi làm sai một task nối cặp có từ đó trong cùng session (khi đó tính như học bình thường). Không được LP cho từ này.
  - Chỉ learn step có `knownCheckTaskId` mới được đánh dấu; learn step vừa nằm trong `knownLearnSteps` vừa trong `learnStepsCompleted`, hoặc trùng id, trả `422 INVALID_SUBMISSION`.
  - App VocabFlow dùng cách này: nút "Tôi biết từ này" nằm dưới "Tiếp tục" trên card, bấm là bỏ qua luôn.
- Task nối cặp (match) có cả từ khác vẫn phải làm. Server tự kiểm: check sai mà bỏ task thì trả `422 INVALID_SUBMISSION`.

## 14. LP, Tier và bảng xếp hạng

Theo "Syll — Ranking & Tier" v1.2. Mọi con số là thử nghiệm và lấy từ `GET /v1/ranking/meta`, đừng hard-code.

- **LP** chỉ backend tính, từ commit session. Client không bao giờ gửi điểm.
- **Tier** là thành tích trọn đời, không reset theo tuần và không bao giờ giảm. Tier không phải trình độ hay số từ đã thuộc.
- **Ranking** là LP trong tuần ISO, reset **Thứ Hai 00:00 UTC** (07:00 giờ Việt Nam). Người học phải tự bật mới xuất hiện trên bảng.
- Bảng xếp hạng có cờ launch. Khi `rankingEnabled = false`, `leaderboard` và `reports` trả `403 RANKING_DISABLED`; LP, Tier, lịch sử và hồ sơ vẫn chạy.

### 14.1 Cách tính LP (để hiển thị, không để client tự tính)

| Loại                       | LP  | Khi nào                                                                                                                                                                                                                                                                           |
| -------------------------- | --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new_meaning_completed`    | +5  | Học xong một Meaning mới trong `daily`. Mỗi Meaning chỉ một lần trọn đời. Từ tự tạo: tối đa 5 Meaning/ngày UTC                                                                                                                                                                    |
| `due_review_completed`     | +4  | Ôn một Meaning đã đến hạn từ lúc plan. Cách lần trước ≥ 20 giờ, tối đa 3 lần/7 ngày                                                                                                                                                                                               |
| `extra_practice_completed` | +1  | Luyện thêm trong `random_practice`, `weak_words_practice`, `checkpoint_challenge`. Mỗi Meaning 1 lần/ngày, tối đa 10 LP/ngày, không áp dụng cho từ vừa học hôm đó. `speaking_practice` chưa có LP (ghi âm nhắm phát âm, không nhắm Meaning; xem DECISIONS "Skill system removed") |
| Known check đúng           | 0   |                                                                                                                                                                                                                                                                                   |

- Đúng hay sai không đổi LP; chỉ cần đã thật sự trả lời (có submit). Chỉ reveal hoặc `unavailable` thì không được LP.
- Một ngày UTC là **ngày học hợp lệ** khi tổng LP ≥ 5 (`minQualifiedDayLP`).

### 14.2 Commit trả thêm

```jsonc
{
  "...": "các field cũ",
  "lp": {
    "earned": 18,
    "breakdown": { "newMeaningLP": 10, "dueReviewLP": 8, "extraPracticeLP": 0 },
    "lpPolicyVersion": "lp_effort_trial_v1",
    "weeklyLP": 330,
    "lifetimeLP": 12468,
  },
  "tier": {
    "level": 6,
    "key": "dedicated",
    "lifetimeActiveDays": 300,
    "tierUps": [{ "level": 6, "key": "dedicated", "unlockedAt": "..." }],
    "nextTier": {
      "level": 7,
      "key": "lasting_mark",
      "minLifetimeLP": 20000,
      "minLifetimeActiveDays": 365,
    },
  },
  "ranking": { "weeklyLP": 330, "listed": true },
  "wordMilestone": { "words": 100 }, // hoặc null
  "loadFeedback": { "ask": true, "reason": "calibration" }, // chỉ Daily; hoặc null (§13.8)
}
```

- `wordMilestone`: commit này đưa tổng số **từ khác nhau** đã học vượt một mốc: 50, 100, 250, 500, 1.000, sau đó mỗi 1.000. Tính khi vượt (96 → 104 là mốc 100); vượt nhiều mốc thì trả mốc cao nhất. Mỗi mốc chỉ đến một lần; retry trả lại đúng giá trị cũ. Tính cả từ tự thêm và từ bấm "Tôi biết từ này"; nghĩa mới của từ đã học không tính. `null` khi không vượt mốc. Daily có hai commit: giữ giá trị của commit có mốc.
- `tier.level = 0`, `key = null` nghĩa là chưa mở Tier nào. Đừng hiển thị "Tier 0".
- `tierUps` có thể có nhiều mốc trong một commit. Ăn mừng mốc cao nhất.
- `nextTier = null` khi đã ở Tier cao nhất.
- Retry commit trả đúng response cũ và không cộng thêm LP.
- Màn kết quả session **không** hiển thị thứ hạng.

### 14.3 Hồ sơ và quyền riêng tư

- `GET /v1/me` thêm `username`, `avatarKey`, `usernameChangeAvailableAt`, `rankingIntroSeen`, `settings.leaderboardVisible` và `tierSummary: {level, key, lifetimeLP, lifetimeActiveDays}`.
  - `usernameChangeAvailableAt = null` nghĩa là đổi tên được ngay.
  - Tên tự sinh (`adjective_animal_NNNN`) đổi lần đầu được ngay; sau đó 30 ngày một lần.
- `PUT /v1/me/profile {username?, avatarKey?}` trả `{username, avatarKey, usernameChangeAvailableAt}`.
  - `avatarKey` là nền hoạ tiết phía sau chữ đầu của tên, app tự vẽ. Chỉ nhận key trong `avatarKeys` của `/ranking/meta`: 12 key `syllie_*` và 12 key `pattern_*`. Key lạ: hiện chữ trên nền trơn.
  - Username được lưu chữ thường. Hợp lệ khi dài 3–20 ký tự, gồm `a–z 0–9 _ .`, bắt đầu bằng chữ cái và không có `..`.
  - Lỗi: `409 USERNAME_TAKEN`, `422 USERNAME_INVALID`, `422 USERNAME_NOT_ALLOWED`, `422 AVATAR_INVALID`, `429 USERNAME_CHANGE_TOO_SOON` (`details.availableAt`).
- `PUT /v1/me/settings {leaderboardVisible: true|false}`.
  - Chỉ gọi khi người dùng bấm **Tham gia**, hoặc bật/tắt trong Settings. Có hiệu lực ngay trên bảng.
  - Mặc định là `false`.
- `POST /v1/me/ranking/intro-seen` chỉ đánh dấu đã xem sheet, **không** bật tham gia.

### 14.4 Tier

`GET /v1/me/tier`:

```jsonc
{
  "level": 3,
  "key": "building_up",
  "lifetimeLP": 1250,
  "lifetimeActiveDays": 86,
  "nextTier": {
    "level": 4,
    "key": "steady_effort",
    "minLifetimeLP": 1500,
    "minLifetimeActiveDays": 0,
    "remainingLP": 250,
    "remainingActiveDays": 0,
  },
  "minQualifiedDayLP": 5,
  "milestones": [
    { "level": 1, "key": "first_steps", "unlockedAt": "...", "source": "live" },
  ],
  "tierPolicyVersion": "tier_lifetime_lp_v2",
}
```

- Tier chỉ tính theo LP tích lũy (`tier_lifetime_lp_v2`). `lifetimeActiveDays` vẫn được đếm và gửi, nhưng `minLifetimeActiveDays` luôn là 0, không chặn Tier nào. Client chỉ hiện một thanh tiến độ LP.
- Chỉ nói phần còn thiếu, không đếm ngược.
- Tên, câu chuyện và hình Syllie của mỗi `key` nằm ở client, có bản en/vi.

### 14.5 Bảng xếp hạng

`GET /v1/ranking/meta` trả về:

```jsonc
{ "weekStart": "2026-11-09", "weekEndsAt": "2026-11-16T00:00:00.000Z", "rankingEnabled": true,
  "rankingPolicyVersion": "...", "tierPolicyVersion": "...", "lpPolicyVersion": "...",
  "tiers": [ { "level": 1, "key": "first_steps", "minLifetimeLP": 40, "minLifetimeActiveDays": 1 } ],
  "minQualifiedDayLP": 5, "avatarKeys": [...], "reportReasons": [...], "usernameChangeDays": 30 }
```

Countdown reset tính từ `weekEndsAt` theo giờ thiết bị.

`GET /v1/me/ranking` trả `{weekStart, weekEndsAt, weeklyLP, listed, position, tier, rankingPolicyVersion, tierPolicyVersion}`.

- `position = null` khi chưa tham gia, bị ẩn hoặc tuần này chưa có LP.
- `position.kind = "rank"`: hạng chính xác (`rank`) trong top 1.000.
- `position.kind = "percentile"`: ước lượng "top `percentile`%", luôn kèm `estimated: true`. Ghi rõ là ước lượng.
- `position.kind = "unranked"`: ở nửa dưới. Chỉ hiện LP tuần, không gắn nhãn thua kém.

`GET /v1/ranking/leaderboard?view=top|around` trả `{weekStart, weekEndsAt, view, rows}`, mỗi dòng gồm `{rank, username, avatarKey, weeklyLP, lifetimeTier: {level, key}, isMe}`.

- `top`: tối đa 100 dòng.
- `around`: tối đa 5 dòng trên và 5 dòng dưới mình. Mảng rỗng nếu mình chưa có trên bảng.
- Cùng điểm thì cùng `rank` (1, 2, 2, 4).
- `rank = null` ở `around` khi ngoài top 1.000.

`GET /v1/me/ranking/history?weeks=8` trả về:

```jsonc
{
  "currentWeek": { "weekStart": "...", "weeklyLP": 120 },
  "weeks": [{ "weekStart": "...", "weeklyLP": 300, "rank": 42 }],
}
```

- `weeks` gồm các tuần đã chốt, mới nhất trước.
- Tuần không có LP vẫn có mặt, với `weeklyLP: 0`.
- `rank = null` khi tuần đó không tham gia.

### 14.6 Báo cáo

`POST /v1/ranking/reports {username, reason}` → `202 {received: true}`.

- `reason` là một trong `offensive_name | impersonation | suspicious_activity | other`.
- Gọi từ thao tác nhấn giữ một dòng trên bảng. Chỉ báo cáo được người đang có trên bảng tuần này hoặc tuần trước; người khác trả `404`.
- Tối đa 10 báo cáo mỗi ngày UTC (`429 REPORT_LIMIT_REACHED`). Báo cáo lặp lại cùng người trong cùng tuần được bỏ qua.

### 14.7 Không làm

- Không có push về Ranking hay Tier.
- Không có countdown ranking trên Home.
- Không đưa thay đổi thứ hạng vào kết quả session.

## 15. Thống kê màn kết quả

Spec: "Session Result Statistics v1" (repo iOS). Mọi nhóm do server suy ra từ đúng quyết định SRS / tiến độ phát âm của commit, client không tính lại. Mọi field mới đều có thể vắng ở session commit trước bản này: client decode optional.

### 15.1 Item

`{meaningId, wordId, lemma, gloss, nextReviewAt}`. `gloss` là `meaningText` theo `explanationLocale` của user **lúc commit** (có áp sửa riêng của user). `learnedAt` chỉ có ở `review`.

Từ ở nhóm yếu hơn (`review.shaky` / `relearn`, `newWords.retried` / `revealed`) có thêm `cause`: câu trả lời đã quyết định nhóm, lấy cái nặng nhất, hoà thì task sớm hơn. `struggledAt` (`spelling|listening|speaking`) là kỹ năng của task đó, khi task có luyện kỹ năng; task chỉ kiểm tra nghĩa (select chữ, match) không có `struggledAt`. Giá trị `cause` (client phải chịu được giá trị lạ):

| `cause`        | Nghĩa                                                               |
| -------------- | ------------------------------------------------------------------- |
| `revealed`     | Xem đáp án                                                          |
| `out_of_tries` | Gõ/nhớ sai hết lượt                                                 |
| `wrong_choice` | Chọn nhầm đáp án (kể cả đúng ở lần sau)                             |
| `not_passed`   | Ghi âm chấm chưa đạt                                                |
| `retried`      | Phải thử lại mới đúng                                               |
| `hinted`       | Dùng gợi ý                                                          |
| `primed`       | Vừa thấy từ ngay bước trước, nên lần đúng không được tính là tự nhớ |

Mảng trong `groups` luôn có mặt (rỗng khi không có), thứ tự theo plan. Nhóm lạ phải bỏ qua.

### 15.2 Daily (gồm `reviewOnly`)

```jsonc
"summary": {
  "review":   { "total": 9, "groups": { "solid": [Item], "shaky": [Item], "relearn": [Item] } },
  "newWords": { "total": 4, "expansions": 1, "groups": { "smooth": [Item], "retried": [Item], "revealed": [Item], "known": [Item] } },
  "speaking": Speaking | null,
  "practice": null, "skillChanges": null, "needPractice": null, "countedAsReview": null
}
```

- `review`: theo đúng/sai, không theo trọng số bằng chứng. `solid` = mọi câu đúng ngay, không trợ giúp, kể cả chỉ có bài chọn đáp án. `shaky` = đúng nhưng có hint, thử lại, bị "primed", hoặc chọn sai trước khi tự nhớ ra đúng. `relearn` = có câu sai (FSRS Again, lapse +1). Lịch ôn mới vẫn theo trọng số của từng dạng bài (gõ > xếp chữ > chọn trong câu > chọn), nên `nextReviewAt` của các từ `solid` có thể khác nhau. Từ đến hạn mà không có task tạo tín hiệu nhớ thì không đếm. `total = solid + shaky + relearn`.
- `newWords`: nhóm tệ nhất qua các task học mới của từ (không tính `known_check` và task đã bỏ qua). `smooth` = mọi task đúng ngay, không hint. `retried` = có hint hoặc đúng sau khi thử lại, hoặc ghi âm chấm chưa đạt. `revealed` = xem đáp án hoặc hết lượt. Ghi âm `unavailable` / không hợp lệ không hạ nhóm. `known` = qua known check hoặc bấm "Tôi biết từ này". `total = smooth + retried + revealed` (không gồm `known`).
- `newWords.expansions`: trong `total`, số nghĩa mở rộng (không gồm `known`); số từ mới = `total − expansions`. Mỗi item trong `newWords.groups` có thêm `newItemKind` (`new_word | expansion`), để màn kết quả ghi "Học mới: 3 từ mới · 1 từ mở rộng nghĩa". Commit trước bản này không có hai field: coi như `expansions = 0`, mọi item là `new_word`.
- `reviewOnly`: `newWords` là `{total: 0, expansions: 0, groups: {…rỗng}}`, không null.
- Daily hai commit (ôn → từ mới): client giữ `review` của commit đầu và ghép với `newWords` của commit sau.

### 15.3 Random và Weak

```jsonc
"summary": {
  "review": null, "newWords": null,
  "practice": {
    "total": 8,
    "excluded": { "count": 2, "reasons": ["invalid_recording", "unavailable"] },
    "groups": { "clean": [PItem], "helped": [PItem], "missed": [PItem] }
  },
  "speaking": Speaking | null,
  "skillChanges": null,
  "needPractice": { "before": 11, "after": 8 },
  "countedAsReview": [Item]
}
```

- `PItem` = Item (không có `nextReviewAt`) + `skill` (`spelling|listening|speaking`, null với task chỉ kiểm tra nghĩa; chỉ là nhãn dạng bài). Mỗi đích của task là một lượt. `clean` = đúng ngay lần đầu, không hint, không primed; ghi âm đạt. `helped` = đúng nhờ hint / thử lại / primed. `missed` = sai, xem đáp án, hoặc ghi âm chưa đạt. Không còn `hadIssue`.
- `excluded`: lượt không nói gì về người học: `invalid_recording` (ghi âm không hợp lệ), `unavailable` (không ghi âm được). `total` không gồm chúng.
- `needPractice`: cùng định nghĩa với `needPracticeWords` của `GET /v1/me/words/stats`, trước và sau commit. Một câu đúng ở Weak làm số này giảm ngay.
- `countedAsReview`: từ đến hạn nhớ không trợ giúp, được tính là buổi ôn (lịch dời theo SRS).
- `skillChanges` luôn null trong một bản phát hành rồi bỏ.

### 15.3b Speaking (mọi mode)

`speaking` có mặt khi buổi có ít nhất một bài ghi âm được chấm (ngoài ghi âm của từ mới và ghi âm `invalid`/`unavailable`), ngược lại là null. Ở Daily nó nằm cạnh `review` và `newWords`; ở `speaking_practice` các khối khác đều null.

```jsonc
"speaking": {
  "total": 3, "passed": 2,
  "groups": { "passed": [SItem], "notPassed": [SItem] },
  "becameFluent": [SItem], "slipped": [SItem]
}
```

- Mỗi phát âm tính một kết quả mỗi buổi: bài ghi âm đầu tiên theo thứ tự plan. Chấm trên máy chỉ đạt khi lần nói **đầu tiên** đạt; chấm Azure lấy điểm của receipt hợp lệ **đầu tiên**, không phải receipt người học giữ lại.
- `SItem` = Item (không có `nextReviewAt`) + `status` (`practicing|fluent`, sau buổi này) + `score` (null khi chấm trên máy) + `band` (`excellent|good|fair|poor`, null khi chấm trên máy). `score` và `band` lấy từ đúng receipt đã tính kết quả; `band` tính từ `score` bằng cùng ngưỡng với `band` của `recording-assess` (POLICY.speech.bandFloors).
- `groups`: luôn có khi `speaking` khác null (mảng có thể rỗng). Liệt kê **mọi** phát âm được tính trong `total`, theo thứ tự plan: `passed` là các kết quả đạt, `notPassed` là các kết quả không đạt. `groups.passed.length == passed`, `groups.passed.length + groups.notPassed.length == total`. Client hiển thị nguyên nhóm server gửi, không tự chia lại.
- `becameFluent`: từ vừa lên `fluent`. `slipped`: từ đang `fluent` bị tụt về `practicing`.

### 15.4 Lưu trữ

`learning_sessions.result.summary` giữ vài số nguyên để so sánh các buổi sau khi `raw_events` bị xoá: daily `{reviewTotal, reviewSolid, newTotal, newSmooth}`, Random/Weak `{practiceTotal, practiceClean, leveledUp, needPracticeAfter}`. Chưa có API đọc.

## 16. Premium và giới hạn free

Server quyết định ai là Premium. Client chỉ đọc `plan` trong `GET /v1/me` và gửi giao dịch StoreKit (iOS) hoặc purchase Play Billing (Android) lên. Gói free luôn áp dụng, không có cờ tắt: `plan.limits` chỉ `null` khi user là Premium, `features.freemiumEnabled` luôn `true`.

### 16.1 `GET /v1/me` trả thêm

```jsonc
"plan": {
  "tier": "free",              // free | premium
  "premiumUntil": null,        // ISO, khi premium; gói trọn đời: 9999-12-31
  "lifetime": false,           // true: Premium trọn đời (không hiện premiumUntil)
  "source": null,              // appstore | playstore | redeem
  "productId": null,           // vd. syll.premium.yearly
  "autoRenew": null,           // chỉ với appstore / playstore, khi đã biết
  "limits": { "maxTopics": 3, "maxNewWords": 150, "newWordsUsed": 42 }  // null khi không bị giới hạn
},
"limitOffer": null,            // hoặc { "productId": "syll.premium.yearly.welcome", "expiresAt": "2026-12-10T14:30:00.000Z" }
"speechAllowance": { "usedSeconds": 754, "limitSeconds": 3600, "remainingSeconds": 2846, "resetsAt": "2026-12-01T00:00:00.000Z" },  // null với user free
"features": {
  "freemiumEnabled": true, "redeemEnabled": false, "adEverySessions": 3,  // 0: no ads
  "appStorePaywall": ["syll.premium.yearly", "syll.premium.halfyear", "syll.premium.monthly", "syll.premium.lifetime"],
  "playStorePaywall": ["syll.premium.yearly", "syll.premium.halfyear", "syll.premium.monthly", "syll.premium.lifetime"]
}
```

- `features.appStorePaywall`: các gói paywall iOS hiện, theo thứ tự này (`APPSTORE_PAYWALL_PRODUCT_IDS`). App chỉ hiện gói vừa có trong danh sách vừa tải được từ StoreKit. Thiếu (backend cũ): năm và tháng.
- `features.playStorePaywall`: như trên cho paywall Android (`PLAYSTORE_PAYWALL_PRODUCT_IDS`, lọc theo `PLAYSTORE_PRODUCT_IDS` và `PLAYSTORE_LIFETIME_PRODUCT_IDS`). App chỉ hiện gói vừa có trong danh sách vừa tải được từ Play. Thiếu (backend cũ): năm, 6 tháng, tháng.
- `limitOffer` (ưu đãi khi chạm giới hạn, chung cho iOS và Android; Play có subscription cùng id với offer "trả một lần cho năm đầu"): lần đầu `/me` thấy user free đã dùng hết `maxNewWords` và **chưa từng có Premium** (không có dòng entitlement nào), server mở ưu đãi `LIMIT_OFFER_HOURS` giờ (mặc định 48) và trả `productId` + `expiresAt` tới khi hết hạn; sau đó `null`, không mở lại. `productId` là một gói năm riêng có introductory offer "trả trước năm đầu" (App Store Connect), gia hạn theo giá năm thường; không dùng promotional offer vì Apple chỉ cho nó tới người đã/đang đăng ký. App hiện ưu đãi thay bước so sánh của paywall khi user đủ điều kiện intro offer (`isEligibleForIntroOffer`).

- `adEverySessions`: user đang bị giới hạn free (`limits != null`) thấy một quảng cáo interstitial sau mỗi N session hoàn thành (commit thành công), không bao giờ giữa session. `0` hoặc thiếu: không quảng cáo.
- Client coi `limits != null` là đang bị giới hạn free. Thiếu `plan` (backend cũ) thì coi như không giới hạn.
- `newWordsUsed` đếm **từ** (Word) có ít nhất một nghĩa đã có tiến trình, gồm custom word và từ đánh dấu "Tôi biết từ này". Học thêm nghĩa của từ đã biết không làm tăng số này.

### 16.2 Giới hạn

- **Scope:** user free chỉ giữ collection chọn đầu tiên: `PUT /v1/me/scope` với collection khác trả `403 FREE_COLLECTION_LOCKED` (`details.collectionId` là collection đang giữ); vẫn đổi topic trong collection đó được. Với số topic lớn hơn `limits.maxTopics` trả `403 FREE_TOPIC_LIMIT` (`details.maxTopics`); bộ theo trình độ không tính topic (chủ đề ưu tiên không bị giới hạn). Scope đã lưu lúc còn Premium được giữ nguyên khi hết hạn; giới hạn áp dụng từ lần lưu sau.
- **Từ mới:** daily chỉ phát hành tối đa `maxNewWords − newWordsUsed` từ mới. Nghĩa mở rộng (gồm "Học nghĩa này") không bị giới hạn này: hết lượt free vẫn có mở rộng. Khi free là giới hạn chặt nhất và thật sự giữ lại từ mới, `newWords.withheldReason` là `free_limit` (§13.3: client không tự plan tiếp). `GET /v1/me/learn-home` có `reviewLoad.newWordReason = "free_limit"` và `freeAllowance: {used, max, remaining}` (null khi không bị giới hạn). Ôn tập không bị giới hạn.
- **Phát âm:** `POST /sessions/{id}/recording-assess` trả `403 PREMIUM_REQUIRED` cho user free. Client chấm trên máy (event `transcribed`) hoặc gửi `unavailable`. Plan vẫn phát hành task `recording` như cũ.
- **Phút phát âm (Premium):** chấm trên server không còn vô hạn. Gói năm (`productId` trong `SPEECH_YEARLY_PRODUCT_IDS`) có một tổng số phút cho cả năm đăng ký, tính lại khi gia hạn (`resetsAt` = `premiumUntil`); mọi trường hợp còn lại (gói tháng, redeem code) có số phút theo tháng dương lịch UTC (`resetsAt` = 00:00 UTC ngày 1 tháng sau). Mỗi lần assess trừ độ dài audio gửi lên, làm tròn lên giây, tối thiểu 1 giây, kể cả khi kết quả `invalid`. Hết phút thì assess trả `429 SPEECH_QUOTA_EXCEEDED` (`details` có dạng như `speechAllowance`): client chuyển sang chấm trên máy (`transcribed`) như user free. Đọc `speechAllowance` trong `GET /v1/me` để hiện số phút còn lại; số này chỉ cập nhật khi gọi lại `/me`.

### 16.3 App Store

| Endpoint                             | Body                                                          | Response        |
| ------------------------------------ | ------------------------------------------------------------- | --------------- |
| `POST /v1/me/subscriptions/appstore` | `{signedTransaction}` (`Transaction.jwsRepresentation`)       | `200 plan`      |
| `POST /v1/appstore/notifications`    | `{signedPayload}` (App Store Server Notifications V2, public) | `200 {applied}` |

- App gắn `appAccountToken = user id` (UUID trong `GET /me`) khi mua.
- Gửi mỗi giao dịch xác minh được từ `Transaction.updates`, `Transaction.currentEntitlements` và sau khi mua. Chỉ `finish()` giao dịch sau khi server trả 200.
- Lỗi: `422 APPSTORE_TRANSACTION_INVALID` (chữ ký, bundle, product sai), `409 APPSTORE_TRANSACTION_OWNED` (gói đang thuộc tài khoản khác). Với 409, app hiện thông báo và vẫn `finish()`.
- Notification URL (production và sandbox) trỏ về `/v1/appstore/notifications`. Gia hạn, grace period, hết hạn, hoàn tiền và thu hồi đều cập nhật `plan`.
- Gói trọn đời (`syll.premium.lifetime`) là non-consumable: giao dịch không có `expiresDate`, server lưu hạn `9999-12-31` và trả `plan.lifetime = true`. Gửi lên như mọi giao dịch khác (`Transaction.currentEntitlements` có cả non-consumable). Hoàn tiền (`REFUND`) thu lại Premium. Phút phát âm của gói trọn đời và gói 6 tháng tính theo tháng như gói tháng; gói năm ưu đãi (`syll.premium.yearly.welcome`) tính như gói năm.

### 16.4 Google Play

| Endpoint                              | Body                                                                                              | Response        |
| ------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------- |
| `POST /v1/me/subscriptions/playstore` | `{purchaseToken, productId}` (`Purchase.purchaseToken`, `Purchase.products[0]`)                   | `200 plan`      |
| `POST /v1/playstore/notifications`    | Pub/Sub push của Real-time Developer Notifications (public, xác thực bằng OIDC token của Pub/Sub) | `200 {applied}` |

- App gắn `obfuscatedAccountId = user id` (UUID trong `GET /me`) khi mở billing flow (`BillingFlowParams.setObfuscatedAccountId`).
- Sau khi profile đã tải, gửi mỗi purchase `PURCHASED` từ `PurchasesUpdatedListener` và từ `queryPurchasesAsync` với cả `SUBS` và `INAPP` (khôi phục, gia hạn thấy trên máy). Purchase `PENDING` chưa gửi; nếu có gửi, server trả `200 plan` không cấp gì.
- Server tự hỏi Google Play Developer API, không acknowledge. App chỉ `acknowledgePurchase` sau khi server trả 200 (Play hoàn tiền purchase không được acknowledge trong 3 ngày).
- Lỗi: `422 PLAYSTORE_PURCHASE_INVALID` (token không tồn tại, package hoặc product sai): token đó không bao giờ hợp lệ, app bỏ nó và không acknowledge. `409 PLAYSTORE_PURCHASE_OWNED` (gói đang thuộc tài khoản khác): app hiện thông báo và vẫn acknowledge, như `finish()` trên iOS. `503 PLAYSTORE_UNAVAILABLE` (`retryable`): thử lại sau, chưa acknowledge.
- Gói trọn đời (`syll.premium.lifetime`, `PLAYSTORE_LIFETIME_PRODUCT_IDS`) là sản phẩm mua một lần (`INAPP`, không consume): server đọc `purchases.products`, lưu hạn `9999-12-31` và trả `plan.lifetime = true`, như App Store. App gửi lên và acknowledge như subscription. Đang chờ thanh toán (`purchaseState` 2) thì chưa cấp gì; bị huỷ hoặc hoàn tiền (`purchaseState` 1, hay RTDN `voidedPurchaseNotification` với `productType` 2) thì thu lại Premium.
- Nâng/hạ gói hoặc đăng ký lại: purchase mới có `linkedPurchaseToken`, server cho gói cũ hết hạn khi nhận purchase mới.
- RTDN: topic Pub/Sub trong Play Console, subscription kiểu push trỏ về `https://<api>/v1/playstore/notifications`, bật authentication với audience = `PLAYSTORE_PUSH_AUDIENCE`. Gia hạn, grace period, on hold, huỷ, hết hạn và thu hồi (`revoked`) đều cập nhật `plan`. `oneTimeProductNotification` (mua gói trọn đời) đọc lại purchase từ Google; `voidedPurchaseNotification` của sản phẩm mua một lần thu lại Premium ngay. Để nhận thông báo hoàn tiền, bật "Voided purchases" cho topic trong Play Console.

### 16.5 Redeem code

`POST /v1/me/redeem {code}` → `200 plan`. Chỉ khi `features.redeemEnabled`; tắt thì `404`. Code không phân biệt hoa thường, bỏ khoảng trắng.

| Lỗi                       | Khi                                   |
| ------------------------- | ------------------------------------- |
| `422 REDEEM_INVALID`      | Không có code, hoặc đã bị vô hiệu hoá |
| `422 REDEEM_EXPIRED`      | Code đã hết hạn dùng                  |
| `422 REDEEM_EXHAUSTED`    | Hết lượt                              |
| `409 REDEEM_ALREADY_USED` | Tài khoản này đã dùng code            |

Admin: `GET /admin/redeem-codes`, `POST /admin/redeem-codes {code, durationDays, maxUses?, expiresAt?, note?}`, `POST /admin/redeem-codes/{code}/disable`.

## 17. Hành trình học tập (lịch sử)

`GET /v1/me/learning-journey?period=week|month|all` (mặc định `week`). Home gọi `week`; màn chi tiết mặc định `month`. Chỉ đọc lịch sử, không ảnh hưởng plan hay commit. Không liên quan `GET /v1/me/journey` (deprecated, §4).

```jsonc
{
  "asOf": "2026-11-26T04:00:00.000Z",
  "timezone": "Asia/Ho_Chi_Minh", // = user_settings.timeZone
  "historyAvailableFrom": "2026-08-01", // ngày local đầu tiên có học; null khi chưa học bao giờ
  "historyComplete": true, // luôn true: lịch sử có đủ từ ngày đầu
  "week": {
    // luôn là tuần hiện tại, T2–CN, không theo period
    "startDate": "2026-11-23",
    "endDateExclusive": "2026-11-30",
    "newWords": 24,
    "newMeanings": 27,
    "completedSessions": 5,
    "activeDays": 4,
    "weeklySessionGoal": 3,
    "recentWords": [{ "wordId": "...", "lemma": "resilient" }], // tối đa 3, mới nhất trước
    "days": [
      {
        "date": "2026-11-23",
        "completed": true,
        "completedSessions": 2,
        "newWords": 5,
        "newMeanings": 6,
      },
      // ... ngày tương lai: completed/completedSessions/newWords/newMeanings đều null
    ],
  },
  "period": {
    "kind": "month",
    "startDate": "2026-11-01",
    "endDateExclusive": "2026-12-01",
    "bucketGranularity": "day", // day | month | quarter | year
    "wordsAtStart": 120,
    "wordsAtEnd": 248,
    "newWords": 128,
    "newMeanings": 141, // nghĩa học lần đầu trong kỳ
    "masteredWords": 37, // số từ thành thạo hiện tại, không theo kỳ
    "activeDays": 18,
    "completedSessions": 26,
    "reviewedMeanings": 312,
    "reviewedWords": 140,
    "studySessions": 24,
    "peakDay": { "date": "2026-11-14", "sessions": 3 }, // null khi kỳ chưa có buổi nào
    "typicalDaySessions": 1, // null khi kỳ chưa có ngày học
    "goalWeeks": { "reached": 3, "total": 4 }, // null khi chưa có lịch sử
    "points": [
      { "date": "2026-11-01", "cumulativeWords": 124 } /* ... đến hôm nay */,
    ],
    "newWordsByTopic": [
      // count giảm dần, rồi title tăng dần; nhóm topicId null luôn cuối
      {
        "topicId": "...",
        "title": "Du lịch",
        "iosIcon": "airplane",
        "color": "#2F9BF4",
        "count": 40,
        "recentLemmas": ["itinerary", "layover", "customs"],
        "finishedInPeriod": true,
      },
      {
        "topicId": null,
        "title": null,
        "iosIcon": null,
        "color": null,
        "count": 3,
        "recentLemmas": ["serendipity"],
        "finishedInPeriod": false,
      },
    ],
  },
}
```

- **Mục tiêu tuần tính theo ngày học:** Home hiện `week.activeDays / weeklySessionGoal` (app đặt goal = số ngày học người học chọn) bằng thẻ tem: số ô = goal, mỗi ngày có học (`days[].completed`) một tem ghi thứ của ngày đó. Không vẽ 7 ngày, không đánh dấu ngày bỏ lỡ. Vượt mục tiêu thì hiện số thật. `completedSessions` chỉ dùng ở Hoạt động.
- **`recentWords`:** tối đa 3 từ học lần đầu tuần này, mới nhất trước, cho dòng "resilient, meticulous, ambiguous và 21 từ khác" (21 = `newWords` − số từ đã nêu).
- **Ngày** là ngày lịch theo `timeZone` trong settings, không theo request. Client cập nhật `PUT /v1/me/settings {timeZone}` khi múi giờ máy đổi rồi tải lại. Đổi múi giờ có thể dời ngày của các buổi cũ, tổng không đổi.
- **Từ mới / `cumulativeWords`:** số Word (không phải Meaning) học lần đầu. Hai nghĩa của một từ tính một. Không giảm khi đổi scope, tạm dừng ôn hay quên; chỉ xoá tài khoản mới xoá.
- **`newMeanings`:** số Meaning học lần đầu (`learned_at`) trong kỳ, cùng quy tắc ngày local với `newWords`. Nghĩa mới của từ đã biết tính vào đây nhưng không tính vào `newWords`, nên `newMeanings` ≥ `newWords`. Có cả trong `week` và từng `week.days[]`.
- **`masteredWords`:** số Word đang thành thạo **tại thời điểm `asOf`**, giống nhau với mọi `period` (không có giá trị cuối kỳ vì backend không lưu lịch sử stability). Một Word thành thạo khi mọi nghĩa trong mẫu số đã học và có FSRS stability ≥ 21 ngày (`POLICY.wordProgress.masteryStabilityDays`).
  - Mẫu số: các nghĩa `core`/`common` (chưa có tier coi là `common`) đã học hoặc người học thấy được (nghĩa chung có bản publish đang hiệu lực theo `explanationLocale`, hoặc nghĩa riêng của chính người học). Nghĩa `peripheral` không bao giờ tính, kể cả khi đã học, nên học thêm nghĩa hiếm không làm mất thành thạo. Từ không có nghĩa `core`/`common` nào thì mẫu số là các nghĩa đã học. Nghĩa riêng của người khác không bao giờ tính.
  - Thành thạo có thể mất: quên làm stability giảm dưới ngưỡng. Nghĩa mới học (kể cả "Tôi biết từ này") chưa thành thạo ngay.
- **`completedSessions`:** session commit thành công, mọi mode trừ `checkpoint_challenge`. Match Madness và placement không phải session. Daily tách phần ôn và phần từ mới thành hai session nên tính hai buổi.
- **`reviewedMeanings`:** lượt ôn: mỗi Meaning đã học từ trước và có bằng chứng trong một session tính một lần cho session đó. Từ học mới, known-check trượt và task bỏ qua không tính.
- **`reviewedWords`:** số Word (không phải Meaning) có ít nhất một Meaning được ôn trong kỳ, cùng quy tắc với `reviewedMeanings`, nhưng mỗi Word tính một lần cho cả kỳ dù ôn nhiều nghĩa hay nhiều buổi.
- **`studySessions`:** số buổi người học thấy, mỗi lần tới màn kết quả là một buổi. Cùng quy tắc mode với `completedSessions`, trừ một điều: khi app tự đi tiếp từ một daily toàn ôn sang daily từ mới (§13.3), hai session đó tính một buổi, vào ngày của session từ mới. Backend nhận ra chuỗi này chính xác: lúc plan, daily (không `reviewOnly`) không có từ mới và `withheldReason == null` (đúng điều kiện app đi tiếp) được đánh dấu `scope_snapshot.chainsToNewWords`; session đầu tiên được plan sau lúc commit nó, nếu là daily (không `reviewOnly`) đã commit và được plan trong vòng 10 phút (`POLICY.learningHistory.dailyChainMinutes`), là phần tiếp theo. Với planner hiện tại (goal từ mới ≥ 1) daily toàn ôn luôn có `withheldReason`, nên trên thực tế `studySessions` = `completedSessions`.
- **`peakDay`:** ngày local trong kỳ có nhiều `studySessions` nhất (hoà thì ngày muộn nhất), kèm số buổi. null khi kỳ chưa có buổi nào. App chỉ hiện khi `peakDay.sessions > typicalDaySessions`.
- **`typicalDaySessions`:** số `studySessions` gặp nhiều nhất trong các ngày học của kỳ (hoà thì số nhỏ hơn). null khi kỳ chưa có ngày học.
- **`goalWeeks`:** các tuần T2–CN (theo `timeZone`, như `week`) chạm vào kỳ, tính từ tuần chứa max(`startDate`, `historyAvailableFrom`) tới tuần hiện tại. Mỗi tuần đếm cả tuần (kể cả ngày nằm ngoài kỳ): `activeDays` ≥ goal thì đạt. `reached` = số tuần đạt; `total` = mọi tuần đã kết thúc, cộng tuần hiện tại chỉ khi đã đạt (tuần chưa hết chưa phải trượt). Mỗi tuần so với goal của chính tuần đó: goal đặt lần cuối trước khi tuần kết thúc (đổi giữa tuần thì áp cho cả tuần đó), nên tăng goal hôm nay không làm các tuần cũ thành trượt. null khi chưa có lịch sử. `period=week` cũng trả (0/0 hoặc 1/1); app bỏ qua.
- **`points`:** mỗi bucket một điểm, `date` là ngày cuối bucket (bucket hiện tại kết thúc hôm nay), không có điểm tương lai. Client tự thêm điểm đầu kỳ `wordsAtStart` tại `startDate`. `all` bắt đầu từ `historyAvailableFrom`, gộp theo tháng tới 24 tháng, theo quý tới 10 năm, sau đó theo năm.
- **`newWordsByTopic`:** từ mới của kỳ theo Topic. Mỗi Word thuộc đúng một Topic: Topic mà nghĩa đầu tiên của từ được học qua (`learned_via_topic_id` của Meaning có `learned_at` sớm nhất, hoà thì theo meaning id). Vì vậy tổng `count` = `period.newWords`. Mảng rỗng khi kỳ không có từ mới.
  - `topicId: null`: từ không học qua Topic nào (từ tự thêm, dữ liệu cũ). `title`, `iosIcon`, `color` đều null; app tự localize nhãn (vd. "Từ của bạn").
  - `title`: tên Topic theo `uiLocale`, giống `GET /catalog/collections`. `iosIcon`, `color`: như catalog (§3).
  - `color`: app vẽ đoạn của Topic (thanh tỷ lệ) và chấm trước tên bằng màu này; null thì dùng xám trung tính.
  - `recentLemmas`: tối đa 3 từ của nhóm, mới nhất trước (cùng thứ tự với `recentWords` và danh sách từ).
  - `finishedInPeriod`: Topic đã học hết (`learnedMeanings` = `totalMeanings` như catalog) **và** lần học cuối cùng trong Topic đó rơi vào kỳ (ngày local). Luôn false cho nhóm null.
  - App hiện mỗi nhóm một dòng, 4 dòng đầu rồi "Xem thêm"; chạm một dòng mở sheet danh sách từ của Topic đó bằng `words?topicId=`.
- Lỗi endpoint này không được chặn Home; không hiển thị 0 khi request lỗi.

`GET /v1/me/learning-journey/words?period=week|month|all&limit=20&offset=0[&topicId=]` (limit 1–50): các từ học lần đầu trong kỳ, mới nhất trước, cùng cách đếm và múi giờ với `newWords` (nên `total` = `period.newWords`).

- Bỏ `topicId` để lấy các từ mới nhất của kỳ (vd. `limit=11` cho màn hành trình).
- `topicId` (tuỳ chọn): một uuid → chỉ các từ được gán cho Topic đó theo quy tắc của `newWordsByTopic`; `none` → chỉ nhóm `topicId: null`. Khi lọc, `total` = `count` của nhóm đó. Giá trị khác → 400. Bỏ trống → mọi từ của kỳ.

```jsonc
{
  "total": 128,
  "items": [
    {
      "wordId": "...",
      "lemma": "resilient",
      "meaningTexts": ["kiên cường", "đàn hồi"],
      "learnedOn": "2026-11-26",
      "meaningsLearned": 2,
      "meaningsTotal": 3,
      "mastered": false,
    },
  ],
}
```

- `meaningTexts`: các nghĩa của từ đó học trong kỳ, theo thứ tự học, đúng chữ người học thấy (gồm bản tự sửa). App nối bằng "; ".
- `meaningsLearned` / `meaningsTotal`: số nghĩa đã học (đến nay, không chỉ trong kỳ) trên mẫu số thành thạo, như `masteredWords`; app vẽ thanh "get ●●○". `meaningsTotal` ≥ 1; nghĩa chưa học dưới level user không tính vào mẫu số, nên đổi level có thể làm `meaningsTotal` thay đổi; học một nghĩa `peripheral` không đổi hai số này (trừ từ không có nghĩa `core`/`common`).
- `mastered`: Word đang thành thạo, cùng quy tắc với `masteredWords`.
- `learnedOn`: ngày local học từ đó lần đầu. App gom các từ theo ngày này thành dòng thời gian; "Xem thêm" tải trang tiếp và nối vào ngày đang dở.

## 18. Báo lỗi nội dung

`POST /v1/me/content-reports`. Quy tắc đầy đủ: `docs/content-reports.md`. Báo cáo không ảnh hưởng task, attempt, commit, SRS hay LP; gửi trước hoặc sau commit đều được.

```jsonc
{
  "clientReportId": "988269d9-0505-4a77-bf2d-4fc4478e033a", // UUID tạo một lần cho mỗi lần gửi, giữ nguyên khi retry
  "source": "practice_task", // learn_card | practice_task | word_detail
  "reason": "answer_should_be_accepted",
  "context": {
    "sessionId": "...",
    "taskId": "...", // learn_card: sessionId + learnStepId; word_detail: meaningId
    "attemptExcerpt": { "submittedText": "resilient" }, // chỉ practice_task; submittedText | optionId | tileIds | receiptId
  },
  "note": "Tôi nghĩ câu này cũng đúng", // tuỳ chọn, ≤ 500 ký tự; bắt buộc với other
}
```

- Trả `{reportId, duplicate, status: "received"}`. `201`: báo cáo mới. `200`: retry của cùng `clientReportId`, hoặc user đã có báo cáo đang mở cho đúng nội dung và lý do này (`duplicate: true`). Cả hai đều hiện toast thành công.
- Không gửi nội dung, wordId, revision hay locale: server tự lấy. `learnStepId` và `taskId` là `id` của step/task trong plan.
- Lý do theo nguồn: `incorrect_question` và `answer_should_be_accepted` chỉ cho `practice_task`, và `answer_should_be_accepted` cần `attemptExcerpt` (chỉ hiện sau khi user đã nộp). `incorrect_meaning`, `incorrect_definition`, `incorrect_example`, `audio_issue`, `other` dùng cho mọi nguồn.
- Custom word dùng `word_detail` với `meaningId` của nó. Không có nút báo lỗi trên meaning user đã tự sửa: server trả `422 REPORT_TARGET_OVERRIDDEN`.
- Không có nút trong Checkpoint challenge, Match Madness, placement.
- Lỗi:
  - `400 VALIDATION_FAILED`: sai lý do hoặc thiếu note; giữ nháp.
  - `404 REPORT_CONTEXT_UNAVAILABLE`: không tìm thấy nội dung; đóng sheet.
  - `409 REPORT_IDEMPOTENCY_CONFLICT`: cùng `clientReportId` nhưng nội dung khác; không retry, tạo id mới nếu user sửa.
  - `422 REPORT_TARGET_OVERRIDDEN`.
  - `429 REPORT_LIMIT_REACHED`: quá 20 báo cáo mới trong 24 giờ.
  - `5xx`/mạng: retry với đúng body và `clientReportId` cũ.

## 19. Thử thách ghép tranh

Luật chơi, dạng đầy đủ của từng request/response và bảng lỗi: `docs/daily-challenge.md` §4 và §7. Không ảnh hưởng SRS, LP, tiến độ phát âm hay ngày học.

```
GET /me/puzzle ──► state
   ├─ ready  ──► POST /puzzle/turns (201 mới, 200 đề đang dở) ──► chơi, chấm tại máy, ghi events
   │                  └─► POST /puzzle/attempts/{id}/commit ──► outcome, pieces, waitingPieces, canReplay
   ├─ piece  ──► POST /puzzle/placements, mỗi mảnh một request, theo thứ tự
   ├─ replay ──► POST /puzzle/turns/{turnId}/replay (grant khi replayRequiresAd) ──► chơi từ startSegment và commit như trên
   └─ hidden | locked (wordsNeeded) | waiting (studyDaysNeeded, studyTodayCounts)
GET /me/puzzle/collection ──► màn Bộ sưu tập
```

- Gọi `POST /puzzle/turns` khi mở **màn chính** lúc `ready`, không gọi từ card Trang chủ. Đề đóng băng từ lúc đó.
- Số mạng, số thẻ, phần thưởng và số ngày đọc từ response, không hardcode.
- Chơi lại bắt đầu từ chặng đã hết mạng: `GET /me/puzzle` gửi `replaySegment` khi `state = replay` (để ghi "chơi lại chặng …"), đề chơi lại gửi `startSegment`. App bắt đầu ở chặng đó với đủ mạng, các chặng trước tính là đã xong. Không có hai trường này (lần đầu commit trước khi có luật) thì chơi lại cả lượt. Fixture có thêm `replay.plan`/`replay.cases` cho luật này.
- Server chấm lại và quyết định số mảnh. App phải theo đúng luật ở §7 "Server chấm lại"; kiểm tra bằng `test/fixtures/puzzle-replay.json` (mỗi case có `events` và `result`; `result: null` là events không hợp lệ).
- Commit chỉ khi lần chơi đã kết thúc, kể cả quyết định cược: đề có `wager` mà qua ba chặng thì bắt buộc có event `wager`. Mã hoá body một lần và gửi lại đúng body đó khi retry. Commit không có hạn.
- `endedAt` là lúc chơi xong, không phải lúc gửi: ngày học tính từ đó.
- `set` là `null` và `state` là `hidden` khi chưa có bộ tranh nào ra mắt.
- Số bức mỗi bộ không cố định: vẽ theo độ dài `pictures`, không ghi cứng 12.

## 20. Năm học của bạn (Year in Review)

`GET /v1/me/year-review[?year=2027]`. Chỉ đọc lịch sử, không đổi tiến độ, SRS hay LP. Cách đếm giống hệt §17 (cùng múi giờ, cùng định nghĩa từ mới, buổi học, lượt ôn, tuần đạt mục tiêu). Số liệu cache theo người học tới nửa đêm local: trong một ngày gọi lại trả cùng kết quả.

- **Kỳ:** năm Y đếm từ 1/12 năm Y−1 đến hết 30/11 năm Y (ngày local), giống nhau cho mọi người học, trả trong `review.period`. Các kỳ nối liền nhau: tháng 12 vào năm sau. Kỳ đóng ngay trước khi mùa mở, nên số liệu của một năm không bao giờ đổi. App in kỳ dưới năm (bìa, ảnh chia sẻ, Album tem).
- **Mùa:** từ 1/12 tới 31/1 năm sau (ngày local). Trong mùa, bỏ `year` thì lấy năm của mùa; ngoài mùa bỏ `year` thì `review` null.
- **Năm mở được:** mọi năm trước năm nay, và năm nay từ 1/12. Năm có ít nhất một ngày học trong kỳ mới có `review`. Năm khác (tương lai, năm nay trước 1/12, năm không học) trả `review: null`, không phải lỗi.
- **Home:** hiện card khi `season` khác null và `years` có `season.year`. Lỗi request thì bỏ card, không hiện 0.
- **Album tem:** `years`, mới nhất trước, mỗi năm một dòng; mở một năm bằng `?year=`.

```jsonc
{
  "asOf": "2027-12-05T04:00:00.000Z",
  "timezone": "Asia/Ho_Chi_Minh",
  "today": "2027-12-05",
  "season": { "year": 2027 }, // null ngoài mùa
  "years": [
    { "year": 2027, "edition": "2027", "activeDays": 120, "newWords": 812 },
  ], // theo kỳ của từng năm
  "review": {
    // null khi năm không mở hoặc không có ngày học
    "year": 2027,
    "edition": "2027", // edition: khoá đợt phát hành, app chọn diện mạo theo nó
    "period": { "start": "2026-12-01", "end": "2027-11-30" }, // cả hai ngày đều tính
    "complete": true, // luôn true (kỳ đã đóng khi năm mở); giữ cho app cũ
    "pages": {
      "opening": { "firstStudyDay": "2027-01-03" },
      "vocabulary": {
        // null khi năm không có từ mới
        "newWords": 812,
        "newMeanings": 901,
        "newMeaningsOfKnownWords": 89,
        "months": [
          {
            "month": "2026-12",
            "newWords": 64,
          } /* đủ 12 tháng của kỳ, từ 2026-12 đến 2027-11 */,
        ],
        "peakMonth": { "month": "2027-03", "newWords": 120 }, // hoà thì tháng muộn hơn
      },
      "firstAndLatestWord": {
        // null khi năm không có từ mới
        "first": {
          "wordId": "...",
          "lemma": "apple",
          "meaningText": "quả táo",
          "learnedOn": "2027-01-03",
        },
        "latest": {
          "wordId": "...",
          "lemma": "resilient",
          "meaningText": "kiên cường",
          "learnedOn": "2027-11-28",
        }, // null khi chỉ có 1 từ
        "wordsBetween": 810,
      },
      "topics": {
        // null khi không có từ nào học qua Topic
        "topicCount": 14,
        "top": [
          {
            "topicId": "...",
            "title": "Du lịch",
            "iosIcon": "airplane",
            "color": "#2F9BF4",
            "count": 120,
          },
        ], // tối đa 6
        "others": { "topics": 8, "words": 140 }, // null khi không quá 6 Topic
        "wordsWithoutTopic": 12, // từ tự thêm, không thuộc Topic nào
        "finished": [
          {
            "topicId": "...",
            "title": "...",
            "iosIcon": "...",
            "color": "...",
            "finishedOn": "2027-05-02",
          },
        ],
      },
      "comeback": {
        // null khi không có
        "wordId": "...",
        "lemma": "ambiguous",
        "meaningText": "mơ hồ",
        "forgottenOn": ["2027-02-03", "2027-04-10"],
        "rememberedOn": "2027-06-01",
      },
      "reviews": {
        "reviewedWords": 640,
        "reviewedMeanings": 3100,
        "masteredWordsNow": 210,
      }, // null khi không có lượt ôn
      "rhythm": {
        "activeDays": 120,
        "studySessions": 150,
        "peakDay": { "date": "2027-03-14", "sessions": 4 },
        "goalWeeks": { "reached": 30, "total": 48 },
        "studiedWeeks": 41,
        "weeks": [
          {
            "weekStart": "2027-01-04",
            "activeDays": 3,
            "goal": 3,
            "reached": true,
          },
        ], // chỉ tuần có học
      },
      "studyHours": {
        // null khi dưới 5 buổi
        "sessions": 160,
        "startHours": [0, 0 /* 24 số: số buổi bắt đầu ở từng giờ local */],
        "dayParts": {
          "morning": 20,
          "afternoon": 30,
          "evening": 100,
          "night": 10,
        },
        "topDayPart": { "dayPart": "evening", "sessions": 100, "percent": 63 },
        "peakStartHour": 21,
      },
      "speaking": {
        // null khi không luyện nói trong năm
        "practicedWords": 80,
        "fluentWords": 25,
        "bestEver": { "wordId": "...", "lemma": "through", "score": 98.5 }, // mọi thời gian, ghi rõ trên màn
      },
      "effort": {
        // null khi LP của năm = 0
        "earnedLp": 9200,
        "bestWeek": { "weekStart": "2027-03-08", "lp": 640 },
        "highestTierUnlocked": {
          "level": 4,
          "key": "...",
          "unlockedOn": "2027-09-01",
        }, // null khi không mở Tier nào trong năm
        "bestRank": { "weekStart": "2027-05-10", "rank": 3, "listedCount": 41 }, // null khi chưa được xếp hạng tuần nào
      },
      "puzzle": {
        // null khi không đặt mảnh nào trong năm
        "piecesPlaced": 60,
        "completedPictures": 7,
        "pictures": [
          {
            "setId": "2027",
            "picture": 3,
            "imageUrl": "https://...",
            "names": { "vi": "..." },
            "completedOn": "2027-06-01",
          },
        ], // mọi bức hoàn thành trong năm, cũ trước
      },
    },
  },
}
```

- Trang null thì bỏ. Bộ ngắn nhất: `opening`, `vocabulary`, `firstAndLatestWord`, `topics`, `rhythm`, rồi trang chia sẻ (app tự dựng).
- **`newMeaningsOfKnownWords`** = `newMeanings − newWords`: nghĩa mới của từ đã biết từ trước.
- **`comeback`:** Meaning bị quên (`failed_recall`, `failed_recognition`) ít nhất 2 lần trong năm, mà lần quan sát cuối cùng trong năm là nhớ (`unaided_recall`, `assisted_recall`, `recognition_success`). Nhiều lần quên nhất; hoà thì lần nhớ muộn hơn. `rememberedOn` là ngày lần nhớ đó.
- **`masteredWordsNow`:** như `masteredWords` của §17, giá trị hôm nay, không phải cuối năm.
- **`weeks`:** tuần T2–CN có học, như `goalWeeks`. Tuần chạm vào kỳ đều tính, kể cả tuần bắc qua 1/12 (đếm cả tuần). `goal` là mục tiêu của tuần đó.
- **`studyHours`:** theo giờ bắt đầu (`issued_at`) local. Sáng 5–12, chiều 12–18, tối 18–23, khuya 23–5. Hoà giữa hai khung thì theo thứ tự sáng, chiều, tối, khuya; `peakStartHour` hoà thì giờ sớm hơn.
- **`speaking`:** `practicedWords` = số từ có lần đọc cuối trong năm (xem trong mùa có thể thiếu vài từ đã đọc lại sau 30/11), `fluentWords` = số từ đạt fluent trong năm, `bestEver` là điểm cao nhất mọi thời gian. Không đổi tiến độ.
- **`effort`:** LP cộng theo ngày UTC như cách tính LP. `bestRank`: hạng nhỏ nhất trong các tuần của năm mà người học đang hiện trên bảng lúc chốt, hoà thì tuần muộn hơn; luôn hiện kèm `listedCount`.
- **`puzzle`:** mảnh đặt trong năm; bức hoàn thành trong năm là bức có mảnh cuối đặt trong năm. `names` theo ngôn ngữ app như bộ sưu tập tranh.
- Xoá tài khoản rồi tạo lại: chỉ tính từ tài khoản mới.

