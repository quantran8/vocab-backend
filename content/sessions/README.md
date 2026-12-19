# Việc data còn dở: chia theo session

Trạng thái ngày 19/12/2026, branch `data-pipeline` ở `a5f1745`. Mỗi file dưới đây là việc của một session. Mở session mới và bảo nó: "làm theo `content/sessions/<file>.md`".

| File | Việc | Khối lượng | Chạy song song được? |
|---|---|---|---|
| [01-toeic-translate.md](01-toeic-translate.md) | Dịch và review bản dịch cho phần còn lại của TOEIC | 434 nghĩa × 11 locale | Có |
| [02-business-english.md](02-business-english.md) | Sinh nội dung đến hết 710 mục còn lại của Business | khoảng 3 đợt | Có |
| [03-advanced-english.md](03-advanced-english.md) | Sinh nội dung đến hết 1723 mục còn lại của Advanced | khoảng 8 đợt | Có |
| [04-word-forms.md](04-word-forms.md) | Âm tiết và lỗi chính tả cho mọi bộ | chạy sau 01–03 | **Không** |
| [05-human-decisions.md](05-human-decisions.md) | Các mục bị review từ chối 3 lần, cần người quyết | 12 mục | Có |
| [06-merge-develop-and-load.md](06-merge-develop-and-load.md) | Merge develop, sửa conflict migration, load vào DB | làm cuối cùng | **Không** |

Mọi session phải làm theo [_common.md](_common.md).

## Luật chạy song song

- **Mỗi collection chỉ một session tại một thời điểm.** Hai session cùng một collection sẽ cùng ghi `generated.jsonl` và `tasks/`.
  Muốn làm nhiều đợt của 02 hay 03 thì mở session nối tiếp nhau, không mở cùng lúc.
- 01, 02, 03 và 05 có thể chạy cùng lúc vì mỗi file là một collection riêng.
  Riêng 05 có đụng đến Essential, Business, Advanced, TOEIC, TOEFL, Academic và Daily, nên chỉ làm phần của collection không có session nào khác đang chạy.
- **Không session nào được chạy `pnpm content`, `pnpm build` hay `nest build` khi có session khác đang chạy**, vì lệnh build ghi đè `dist/`.
  Build một lần trước khi mở các session, sau đó mọi session gọi thẳng `node dist/...` (xem `_common.md`).
- 04 ghi vào file dùng chung `content/build/word-forms.jsonl`, nên chạy một mình sau khi 01–03 xong.
- 06 chạy sau cùng, khi không còn session nào khác.
- Git: mỗi session chỉ `git add` các đường dẫn của collection mình làm. Không dùng `git add -A`, không `git commit -a`.
  Session nào commit thì phải `git pull --rebase` trước khi push.

## Hiện trạng từng bộ

| Bộ | Sinh + review | Dịch | Ghi chú |
|---|---|---|---|
| Essential | Xong 3484/3484 | Xong | Còn 5 mục cần người quyết |
| IELTS | Xong 853/853 | Xong | Sạch |
| TOEIC | Xong 507/507 | **434 nghĩa chưa dịch**, 8 nghĩa chưa review | 16 task dịch đã xuất sẵn trong `tasks/` |
| TOEFL | Xong 165/165 | Xong | 1 mục cần người quyết, `reuseMissing` 37 |
| Academic | Xong 92/92 | Xong | 1 mục cần người quyết, `reuseMissing` 6 |
| Daily | Xong 128/128 | Xong | 1 mục cần người quyết |
| Business | **318/1028** | Xong phần đã sinh | 3 mục cần người quyết |
| Advanced | **108/1831** | Xong phần đã sinh | 2 mục cần người quyết |
