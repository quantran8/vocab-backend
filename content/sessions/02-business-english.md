# 02: Business English, sinh nốt 710 mục

Collection: `business-english`. Làm theo [_common.md](_common.md).

## Hiện trạng

- Đã chọn 1028 mục, đã sinh 318, **còn 710**. Phần đã sinh đã review, rank và dịch xong.
- `tasks/` đang trống. Bộ này không có `reuseFrom`, nên không có bước `tasks reuse`.

## Mỗi session làm một đợt khoảng 240 mục

Chạy đủ vòng lặp chuẩn trong `_common.md`, gồm generate, review, sửa, rank, dịch và review bản dịch, với `--limit 240` ở bước generate.
Dự kiến 3 đợt:

| Đợt | Mục | Commit |
|---|---|---|
| 1 | 319–558 | `Add Business entries 319-558` |
| 2 | 559–798 | `Add Business entries 559-798` |
| 3 | 799–1028 | `Add the last Business entries` |

Mở session cho đợt sau chỉ khi đợt trước đã commit xong. Mỗi session chạy `cli report --collection business-english` trước,
để xem dòng `generated` và biết đang ở đợt nào.

## Lưu ý

- Ghi chú cho task generate của bộ này nằm trong spec ở `src/content-pipeline/collections/business.ts`. Không sửa spec, không tăng `promptVersion`.
- Hai mục `intent` và `fax` đang chờ người quyết, xem 05. Không sinh lại hai mục đó ở đây.

## Xong khi

`report` hiện `0 pending`, và các mục đã sinh sạch theo tiêu chí trong `_common.md`.
