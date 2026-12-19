# 06: Merge develop vào data-pipeline, rồi load

Chạy **sau cùng, một mình**. Làm theo [_common.md](_common.md).
Bước load ghi vào DB, nên **hỏi người dùng trước khi chạy `load` không có `--dry-run`**, và hỏi DB nào (`DIRECT_URL` / `DATABASE_URL` trong `.env`).

## 1. Merge `origin/develop` vào `data-pipeline`

Lý do: DB chạy theo migration của develop, nên `data-pipeline` cũ sẽ lỗi khi load.
Chiều merge là develop → data-pipeline. Không merge ngược lại, không mở PR vào develop.

Lúc tạo file, develop có 10 commit app mà data-pipeline chưa có: pace, ask session, avatars, word milestone, …
Có **một conflict migration đã biết**:

| data-pipeline | develop |
|---|---|
| `drizzle/0044_share_usage_data.sql` | `drizzle/0044_learning_pace.sql`, `0045_load_ask.sql`, `0046_share_usage_data.sql` |

Commit PostHog `a5f1745` trên data-pipeline và bản của nó trên develop là cùng một thay đổi, nhưng hai bên đánh số migration khác nhau.
Khi giải conflict, giữ cách đánh số của develop (0044, 0045, 0046), xoá `0044_share_usage_data.sql` của data-pipeline,
và giữ `drizzle/meta/_journal.json` của develop. Mọi chỗ khác trong `src/` mà conflict thì ưu tiên develop,
trừ `src/content-pipeline/` và `content/`: hai chỗ này giữ phần của data-pipeline, vì có thêm TOEFL, Academic và Daily.

Sau khi merge: `pnpm build && pnpm typecheck && pnpm lint && pnpm test`. Test lỗi thì báo người dùng, không tự bỏ qua.

## 2. Load

Theo thứ tự: bộ nguồn trước, rồi đến các bộ dùng lại nghĩa của chúng (`reuseFrom`).

1. `essential-english`
2. `business-english`
3. `advanced-english`
4. `ielts-vocabulary`
5. `toeic-vocabulary`
6. `academic-english`
7. `toefl-vocabulary`
8. `daily-english`

Với mỗi bộ:

```bash
cli load --collection <slug> --dry-run     # đưa số liệu cho người dùng xem
cli load --collection <slug> --publish     # chỉ chạy khi người dùng đã đồng ý
```

`--prune` chỉ dùng khi người dùng yêu cầu.

## 3. Báo lại

Với mỗi bộ: số `entries` và `meanings` đã nạp, `missingRequiredLocale`, `reuseMissing`.
Lấy từ `content/build/<slug>/load-report.json`.
