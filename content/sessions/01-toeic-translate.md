# 01: TOEIC, dịch phần còn lại

> **Xong ngày 19/12.** 528 nghĩa nạp được; 6 bản dịch hết 3 lần đã ghi vào [05-human-decisions.md](05-human-decisions.md). Không cần mở session cho file này nữa.

Collection: `toeic-vocabulary`. Làm theo [_common.md](_common.md).

## Hiện trạng

- Sinh nội dung, review và rank đã xong cho cả 507 mục. Catalog (tên collection và topic) đã dịch xong.
- Mỗi locale còn **434 nghĩa chưa dịch**. Có 8 nghĩa đã dịch nhưng chưa review, và 6 bản dịch bị từ chối nhưng chưa hết 3 lần.
- `content/build/toeic-vocabulary/tasks/` đang có sẵn 16 task, từ `tr-0001` đến `tr-0016`, chưa làm.
  Gồm 100 nghĩa, trong đó 5 nghĩa là dịch lại theo ghi chú của reviewer. Làm luôn 16 task này, không xuất lại.

## Mỗi đợt (khoảng 100 nghĩa)

1. Làm các task `tr-*` đang có. Mỗi task gồm 8 nghĩa × 11 locale; mỗi subagent làm 2 task. Xong thì `cli ingest --collection toeic-vocabulary`.
2. `cli tasks translate-review --collection toeic-vocabulary`. Mỗi task là một locale. Giao cho agent **khác** với agent đã dịch. Xong thì ingest.
3. `cli tasks translate --collection toeic-vocabulary --limit 100`. Lệnh này xuất bản dịch bị từ chối (kèm ghi chú) cùng các nghĩa chưa dịch tiếp theo.
4. Commit sau mỗi đợt, ví dụ `Translate TOEIC meanings 101-200`.

Lặp đến khi `report` cho thấy `untranslated` bằng 0 và `translationUnreviewed` bằng 0 ở mọi locale.

## Xong khi

- `cli report --collection toeic-vocabulary`: `missingRequiredLocale` chỉ còn những nghĩa bị từ chối đã hết 3 lần.
- Các nghĩa đó được ghi vào [05-human-decisions.md](05-human-decisions.md).
- Word-forms của TOEIC (đang thiếu 66 từ) không làm ở đây. Việc đó thuộc [04-word-forms.md](04-word-forms.md).
