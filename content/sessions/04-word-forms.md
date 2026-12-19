# 04: Word-forms (âm tiết, lỗi chính tả) cho mọi bộ

Làm theo [_common.md](_common.md). **Chạy một mình, sau khi 01, 02 và 03 đã xong.**
Lý do: mọi collection ghi chung vào `content/build/word-forms.jsonl` và `content/build/word-forms.reviews.jsonl`.

## Việc

Làm lần lượt từng collection: `essential-english`, `business-english`, `advanced-english`, `ielts-vocabulary`, `toeic-vocabulary`, `toefl-vocabulary`, `academic-english`, `daily-english`.

```bash
cli tasks word-forms --collection <slug>          # mỗi task 50 từ; từ đã có sẽ không xuất lại
#   làm task, rồi cli ingest --collection <slug>
cli tasks word-forms-review --collection <slug>   # agent khác soát
#   làm task, ingest
cli tasks word-forms --collection <slug>          # xuất lại từ bị từ chối, kèm ghi chú; lặp lại với review
```

Trước khi bắt đầu, xem `report` của từng bộ ở dòng `wordForms`, lấy các số `missing`, `unreviewed` và `rejected`.
Lúc tạo file này TOEIC thiếu 66 từ. Sau khi 02 và 03 chạy xong, Business và Advanced sẽ thiếu nhiều hơn thế.

Essential đang có `stressMismatch: separate /ˈseprət/ sep·a·rate`. Cách chia âm tiết không khớp IPA: cần sửa một trong hai qua task. Không sửa tay.

## Commit

Một commit mỗi collection, chỉ add `content/build/word-forms.jsonl` và `content/build/word-forms.reviews.jsonl`.
Ví dụ: `Add syllables and misspellings for Advanced words`.

## Xong khi

Ở mọi bộ, `wordForms` có `missing` 0, `unreviewed` 0, và `rejected` chỉ còn những từ đã hết 3 lần.
