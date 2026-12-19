# 05: Các mục cần người quyết

Đây là những mục đã sinh lại hoặc dịch lại đủ 3 lần mà vẫn bị review từ chối, nên không được nạp.
**Người dùng ghi quyết định vào cột "Quyết định"**, rồi một session làm theo [_common.md](_common.md) để áp dụng.

## Cách áp dụng (cho session)

Theo tiền lệ ở commit `3bc335c` và `e4b68e0`: ghi bản đã chốt vào file dữ liệu của collection, đặt `"model":"human"`.
Thêm một dòng review `"problems":[],"model":"human"` với `sourceHash` đúng của bản mới.
`sourceHash` lấy bằng code trong `src/content-pipeline/stages/` (`translate.ts`, `generate.ts`, `word-forms.ts`), không tự bịa.
Mỗi lần ghi xong, chạy `cli report --collection <slug>` để chắc mục đó không còn bị giữ lại.
Một commit mỗi collection, ví dụ `Settle 4 held-back Essential translations by hand`.

Không áp dụng mục nào chưa có quyết định. Collection đang có session 01, 02 hay 03 chạy thì để sau.

## Nội dung (sinh nghĩa)

| Bộ | Mục | Vấn đề theo reviewer | Quyết định |
|---|---|---|---|
| essential | `trigger` noun | Thiếu nghĩa động từ "make something happen" (B2) | |
| business | `intent` adjective | Thiếu nghĩa danh từ "intention, purpose" (letter of intent) | |
| business | `fax` noun và verb | Cả hai đều dịch tiếng Việt là "fax". Gộp thành một nghĩa, hoặc bỏ một nghĩa | |
| business | `bankrupt` verb | Thiếu tính từ "unable to pay debts" (go bankrupt). `bankrupt\|adjective` có trong lexicon nhưng spec Business không chọn; thêm thì phải sửa spec | |
| advanced | `house` verb, `occupational` adjective | IPA sai từ CMUdict: house verb /haʊs/ phải là /haʊz/; occupational thiếu trọng âm phụ (/ˌɑːkjə.../). Đã thêm vào `CMUDICT_FIXES` (build-lexicon.ts), chưa build vì session 02 đang chạy. Cần: `pnpm build`, `lexicon`, rồi `tasks generate --only "house\|verb,occupational\|adjective" --force` | |
| business | `shield` noun | Thiếu động từ "protect from harm or loss" (shield consumers from price rises). Lexicon không có `shield\|verb`; generator không thêm được từ loại mới | |

## Bản dịch

| Bộ | Locale | Từ (nghĩa) | Bản hiện tại | Gợi ý của reviewer | Quyết định |
|---|---|---|---|---|---|
| essential | vi-VN | fancy (decorated and not plain) | cầu kỳ, kiểu cách | "cầu kỳ" hoặc "cầu kỳ, trang trí công phu" | |
| essential | hi-IN | trail (drag along behind) | घिसटना, घसीटना | Ví dụ 2: "उसने नाव के किनारे से अपना हाथ पानी में घिसटने दिया।" | |
| essential | ja-JP | react (become ill from something) | （体が）拒否反応を起こす、かぶれる | （体に）アレルギー反応や副作用が出る、かぶれる | |
| essential | th-TH | significance (special hidden meaning) | ความหมายพิเศษ, นัย | Ví dụ 2: "คุณรู้ความหมายทางศาสนาของสัญลักษณ์โบราณนี้ไหม" | |
| business | ja-JP | deputy (second in command) | 代理, 副○○（副部長・副社長など）, 次席 | Ví dụ 2: "彼は昇進する前、財務副大臣として3年間働きました。" | |
| advanced | pt-BR | vindication (proof of being right) | reabilitação, vitória moral | "reabilitação, redenção"; ví dụ 2 dùng "uma doce redenção" | |
| advanced | zh-TW | consign (put somewhere unwanted) | 丟進，打發到，使陷入（不利處境） | Ví dụ 2: "糟糕的戰績讓球隊下一季又只能待在低級別聯賽。" | |
| advanced | hi-IN | fatigue (weariness from overexposure) | ऊब, उकताहट | Ví dụ 2: "आपदाओं की लगातार खबरों से दर्शक दूसरों के दुख से ऊब जाते हैं और उदासीन हो सकते हैं।" (bỏ "(करुणा-थकान)") | |
| advanced | ko-KR | flatter (make feel honoured) | 으쓱하게 하다, 영광스럽게 하다 | "우쭐하게 하다, 기분 좋게 하다"; ví dụ 2 "기분이 우쭐해요" hoặc "어깨가 으쓱해요". Lần 1 reviewer lại chê "우쭐" là kiêu | |
| advanced | zh-CN | lapse (slip into a worse state) | 陷入，重拾（旧习） | "陷入；故态复萌，又染上（旧习）"; ví dụ 2 "许多戒了烟的人又会故态复萌" | |
| advanced | id-ID | recall (return of faulty products) | penarikan (produk) | Ví dụ 2: "Mainan itu ditarik dari toko-toko setelah ada penarikan produk karena alasan keamanan." (lần 2 reviewer chê chính câu lặp này) | |
| academic | th-TH | ostensibly (apparently but not truly) | ดูเหมือนว่า | "ตามที่อ้างว่า" hoặc "ดูเผิน ๆ ว่า", sửa ví dụ cho khớp | |
| daily | id-ID | least (to the smallest degree) | paling kurang (+ sifat) | "paling tidak (+ sifat)"; ví dụ 1 dùng "paling murah" | |
| toefl | ar-SA | frontier (edge of settled land) | منطقة الحدود، الحدود المتقدمة | "التخوم" hoặc "الحدود الاستيطانية" | |
| toeic | vi-VN | advisory (giving expert opinions) | mang tính tham vấn, tư vấn (không quyết định) | "(mang tính) cố vấn, tư vấn". Lưu ý: nghĩa khác của advisory đã dùng "cố vấn" | |
| toeic | hi-IN | tentative (not yet certain) | अस्थायी, प्रारंभिक (अभी तय नहीं) | "अनंतिम, संभावित (अभी तय नहीं)"; ví dụ 1: "यह केवल एक संभावित कार्यक्रम है, अंतिम संस्करण अगले हफ़्ते भेजा जाएगा।" | |
| toeic | ko-KR | introductory (offered cheaply at first) | 신규 가입 특가의, 출시 기념(가)의 | "신규 가입 할인의, 출시 기념 할인의" | |
| toeic | ko-KR | fleet (all of a company's vehicles) | (회사가 보유한) 차량·선박·항공기 전체 | Định nghĩa: "한 회사가 소유하거나 운영하는 차량, 선박, 항공기 전체." | |
| toeic | th-TH | subject (likely to be affected) | อาจได้รับผลกระทบจาก, เสี่ยงต่อ | Ví dụ 2: "เที่ยวบินในช่วงฤดูหนาวมักล่าช้าเนื่องจากหิมะตกหนัก" | |
| toeic | id-ID | lengthy (taking a lot of time) | panjang, berlarut-larut | Ví dụ 2: "Untuk menghindari penundaan yang lama di pemeriksaan keamanan, datanglah ke bandara tiga jam lebih awal." | |

Sau các session 01–04 có thể sẽ phát sinh thêm mục. Session nào gặp thì thêm dòng vào hai bảng trên.

## Word-forms bị từ chối

Lúc tạo file: essential 8, advanced 1, ielts 1. Muốn xem chi tiết thì chạy `cli report --collection <slug> --verbose`.
Những mục này không chặn việc load, chỉ khiến từ đó thiếu bài thử thách. Session 04 sẽ liệt kê chúng ở đây.

## Cần kiểm tra thêm: `reuseMissing`

`report` báo TOEFL có `reuseMissing: 37` và Academic có `reuseMissing: 6`.
Nghĩa là có những nghĩa được chọn dùng lại từ bộ khác nhưng hiện không tìm thấy. Có thể nghĩa gốc đã bị sinh lại, hoặc bị giữ lại vì review.
Cần một session tìm nguyên nhân trong `src/content-pipeline/stages/reuse.ts` và `load-plan.ts`, rồi báo người dùng trước khi sửa.
