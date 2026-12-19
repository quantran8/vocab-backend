# 03: Advanced English, sinh nốt 1723 mục

Collection: `advanced-english`. Làm theo [_common.md](_common.md).

## Hiện trạng

- Đã chọn 1831 mục, đã sinh 108, **còn 1723**. Phần đã sinh đã review, rank và dịch xong.
- Advanced được nạp như phần C1–C2 của Essential. IELTS, TOEIC, Academic và TOEFL dùng lại nghĩa của Advanced.
  Nghĩa mới thêm vào Advanced không làm hỏng các bộ đó.
- `tasks/` đang trống. Bộ này không có `reuseFrom`.

## Mỗi session làm một đợt khoảng 220 mục

Chạy đủ vòng lặp chuẩn trong `_common.md` với `--limit 220` ở bước generate. Dự kiến 8 đợt:

| Đợt | Mục | Commit |
|---|---|---|
| 1 | 109–328 | `Add Advanced entries 109-328` |
| 2 | 329–548 | `Add Advanced entries 329-548` |
| 3 | 549–768 | … |
| 4 | 769–988 | … |
| 5 | 989–1208 | … |
| 6 | 1209–1428 | … |
| 7 | 1429–1648 | … |
| 8 | 1649–1831 | `Add the last Advanced entries` |

Mở session cho đợt sau chỉ khi đợt trước đã commit xong. Mỗi session chạy `cli report --collection advanced-english` trước để biết đang ở đâu.
Muốn nhanh hơn thì cho một session làm 2 đợt liền nhau, nhưng commit riêng từng đợt.

## Lưu ý

- Từ C1–C2 hay có IPA và trọng âm sai. Những commit trước phải sửa IPA rất nhiều lần, xem `git log --grep IPA`.
  Nếu review báo sai IPA hay trọng âm thì sửa qua `--fixes-only`, giống như đã làm với IELTS.
- Không sửa spec `src/content-pipeline/collections/advanced.ts`, không tăng `promptVersion`.

## Xong khi

`report` hiện `0 pending`, và các mục đã sinh sạch theo tiêu chí trong `_common.md`.
