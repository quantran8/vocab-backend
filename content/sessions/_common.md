# Luật chung cho mọi session data

Đọc trước: `content/README.md` (cách chạy pipeline), `docs/content-pipeline.md` (luật nội dung), `CLAUDE.md`.

## Lệnh

Không chạy `pnpm content` vì nó build lại `dist/`, làm hỏng các session khác đang chạy. Dùng thẳng:

```bash
cd /Users/quantran/Work/syll/backend
cli() { node --env-file-if-exists=.env dist/content-pipeline/cli.js "$@"; }   # zsh không tách được biến chứa lệnh, nên dùng hàm
cli report --collection <slug>
```

Nếu `dist/` chưa có hoặc code pipeline vừa đổi, hỏi người dùng trước rồi mới chạy `pnpm build`. Chỉ build khi không có session nào khác đang chạy.

## Làm task bằng subagent

- Mỗi subagent nhận 1–3 task. Nó đọc `<id>.json`, làm theo `instructions` và `outputSchema`, rồi ghi JSON thuần vào `<id>.out.json`.
  Sau đó nó chạy `cli check <id> --collection <slug>` và sửa đến khi in ra `ok`.
- Subagent **chỉ** được ghi file `.out.json`. Script phụ đặt trong thư mục scratchpad riêng của từng task (`.../scratchpad/<slug>-<id>/`).
- Chỉ phiên chính được chạy `ingest`.
- **Review phải độc lập.** Task `review` và `translate-review` phải do agent khác làm, không phải agent đã sinh hay dịch nội dung đó,
  và cũng không phải phiên chính. Không ai được sửa tay `reviews.jsonl` hay `*.reviews.jsonl`.
- Mục bị từ chối 3 lần thì để nguyên, ghi vào [05-human-decisions.md](05-human-decisions.md). Không tự sửa cho qua.

## Vòng lặp chuẩn cho một đợt sinh nội dung

```bash
cli tasks generate --collection <slug> --limit 200     # 1. sinh
#   làm task, rồi: cli ingest --collection <slug>
cli tasks review --collection <slug>                    # 2. review bằng agent khác
#   làm task, ingest
cli tasks generate --collection <slug> --fixes-only     # 3. sinh lại mục bị từ chối, rồi quay lại bước 2
#   lặp 2–3 đến khi report không còn mục bị từ chối, trừ mục đã hết 3 lần
cli tasks rank --collection <slug>                      # 4. sense tier
#   làm task, ingest
cli tasks translate --collection <slug>                 # 5. dịch ra mọi locale
#   làm task, ingest
cli tasks translate-review --collection <slug>          # 6. review bản dịch bằng agent khác
#   làm task, ingest
cli tasks translate --collection <slug>                 # 7. dịch lại bản bị từ chối, rồi quay lại bước 6
cli report --collection <slug>                          # 8. kiểm tra, rồi commit
```

Nếu `generate` hay `translate` báo trùng bản dịch tiếng Việt (`translation clashes`), lần `generate --fixes-only` tiếp theo sẽ tự xuất lại các mục đó.

Một đợt chỉ coi là xong khi `report` của collection cho thấy những mục đã sinh có:
`unreviewed 0`, `unranked 0`, `untranslated 0`, `translationUnreviewed 0`.
`rejected` chỉ còn những mục đã hết 3 lần.

## Commit

- Commit sau mỗi đợt. Chỉ `git add` thư mục `content/build/<slug>/` của mình (thư mục `tasks/` đã nằm trong gitignore).
- Không thêm dòng `Co-Authored-By`.
- Message viết tiếng Anh theo kiểu các commit trước, ví dụ:
  `Add Business entries 319-518`, `Translate TOEIC meanings 101-200`.
- Chạy `git pull --rebase` rồi mới push. Không merge vào `develop`, không mở PR vào `develop`.
- Không chạy `load`. Việc load để session 06 làm.

## Kết thúc session

Báo lại cho người dùng ba thứ: số mục đã xong, `report` hiện còn những gì, và mục nào được thêm vào 05.
