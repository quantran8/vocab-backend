# Nguồn nội dung từ vựng

Nguồn dữ liệu cho nội dung học (tiếng Anh), phần nào lấy từ data, phần nào do AI làm, collection nào làm trước,
và thứ tự làm curated template. App phát hành công khai nên mọi nguồn phải **dùng thương mại được**.

## 1. Nguồn dữ liệu

| Nguồn | Dùng cho | License |
|---|---|---|
| CEFR-J Wordlist (Tono Lab, TUFS) | Lemma, từ loại, CEFR A1–B2 | Free cả thương mại, phải ghi nguồn |
| Octanove Vocabulary Profile | CEFR C1–C2 | CC BY-SA 4.0 |
| NGSL 1.2, NGSL-Spoken 1.2, NAWL, TSL, BSL | Tập từ lõi, thứ hạng dạy, collection theo mục tiêu | CC BY-SA 4.0 (đã xác nhận trên trang NGSL 1.2 và NGSL-Spoken) |
| Open English WordNet 2025 | Danh sách nghĩa theo thứ tự phổ biến, lexname, cách đọc của từ đồng tự | CC BY 4.0 |
| Princeton WordNet 3.0 (`index.sense`) | Số đếm SemCor theo nghĩa, để xếp nghĩa phổ biến trước | WordNet 3.0 license (kiểu BSD) |
| CMUdict | IPA US (đổi từ ARPAbet), trọng âm | Kiểu BSD |
| Britfone | IPA UK, trọng âm | MIT |
| wordfreq | Tần suất bổ trợ cho từ ngoài NGSL, chỉ tính nội bộ | Data CC BY-SA 4.0 |

Cần đọc lại văn bản gốc trước khi phát hành: điều khoản trên cefr-j.org (hiện mới xác nhận qua README của
`openlanguageprofiles/olp-en-cefrj`). Bản tải về và license từng nguồn nằm trong `content/sources/manifest.json`.

**Không dùng:** Oxford 3000/5000, English Vocabulary Profile (Cambridge), COCA, Longman, Collins, list chính thức
của các kỳ thi riêng từng nước (Eiken, GEPT, 수능), và mọi repo scrape lại các nguồn này. Cũng không dùng, vì không thấy
giấy phép mở (soát ngày 2026-12-15): Academic Word List (Coxhead), Academic Vocabulary List (Gardner & Davies, từ COCA),
Academic Spoken Word List (Dang, Coxhead & Webb 2017, chỉ có bản bài báo "© Language Learning Research Club"), và các
danh sách TOEFL trên mạng (PrepScholar, bộ Mendeley của WordLevel, danh sách 1.023 từ dựng từ tài liệu luyện thi ETS). CEFRLex/EFLLex nghi là
license phi thương mại, chưa dùng.

**Ngoại lệ:** `content/reference/vi-VN.oxford3000.json` là bản Việt hóa Oxford 3000 của Effortless English Club
(tách từ PDF trên english4u.com.vn, không ghi license). File này chỉ được đưa vào task `tasks translate` (mục `references`)
để AI dịch `vi-VN` tham khảo. Không dùng để chọn từ, không chép nguyên văn, và không có gì trong file được gửi xuống app.
Nhiều nghĩa trong file đã cũ hoặc thuộc nghĩa khác, nên reviewer bản dịch vẫn soát như mọi bản dịch khác.

**ShareAlike:** dữ liệu CC BY-SA (OVP, NGSL, wordfreq) nếu gửi nguyên văn xuống app thì phần đó phải giữ CC BY-SA.
Lấy A1–B2 từ CEFR-J, chỉ dùng OVP cho C1–C2, và dùng thứ hạng NGSL/wordfreq để sắp xếp nội bộ.

**Wiktionary/Kaikki, Tatoeba:** chỉ dùng tham khảo khi gen. Wiktionary vướng CC BY-SA kèm GFDL; câu Tatoeba không
gắn với nghĩa cụ thể nên không khớp được `target_locator` đúng sense.

App phải có trang ghi nguồn: CEFR-J, Octanove, NGSL project (NGSL, NGSL-Spoken, BSL, NAWL, TSL), Open English WordNet, Princeton WordNet 3.0, CMUdict, Britfone.

## 2. Hai lớp dữ liệu

| Lớp | Phạm vi | Nơi lưu |
|---|---|---|
| **Kho tra cứu**: lemma, từ loại, CEFR, thứ hạng NGSL, synset, IPA, trọng âm, cặp từ dễ nhầm | Toàn bộ, chỉ từ data, không AI, không dịch | Staging, **không** ghi vào `words`/`meanings` |
| **Nội dung học**: nghĩa, định nghĩa, ví dụ, bản dịch, audio | Chỉ collection đã chốt (§4) | `words` → `meanings` → `topic_meanings` |

AI gen và dịch rất tốn, vì mỗi nghĩa và mỗi câu ví dụ nhân 11 ngôn ngữ (xem `LOCALIZATION_MARKETS.md` của app iOS).
Chỗ nghẽn thật là người bản ngữ duyệt, nên chỉ gen cho collection đã chốt. Kho tra cứu thì import đủ, để mở collection
mới không phải nhập lại và để code có dữ liệu kiểm tra đầu ra AI (§5).

## 3. Phân công theo bảng

| Bảng / trường | Làm bằng | Quy tắc |
|---|---|---|
| `words.lemma`, `language` | Data | Hợp nhất CEFR-J, OVP và NGSL. Dò khóa unique `lower(btrim(lemma))` trước khi ghi |
| `words.homograph_key` | Không dùng | Từ đồng tự phân biệt bằng IPA theo meaning |
| `word_types.part_of_speech` | Data | CEFR-J/OVP. Determiner gộp vào pronoun (app không có từ loại determiner). NGSL gộp mọi từ loại nên không dùng để tách từ loại |
| Danh sách `meanings` | Data làm khung, AI chọn, AI khác review | Synset OEWN → chia như từ điển cho người học (một ý cốt lõi một nghĩa); hai nghĩa của một từ không được trùng bản dịch; tối đa 5 (từ cốt lõi) hoặc 3 nghĩa |
| `meanings.sense_tier` | AI gán, data kiểm tra | `core`/`common`/`peripheral` theo từ (gộp từ loại); mỗi từ có ít nhất một `core`; số đếm SemCor là bằng chứng và chặn việc xếp ngược rõ ràng giữa hai từ loại. `popularity` không còn được ghi |
| `meanings.cefr_level` | Data làm nền, AI chỉnh | Nghĩa phổ biến nhất lấy level của cặp (từ, từ loại). Nghĩa phụ do AI gán, **không thấp hơn level nền** |
| `meanings.core_definition` | AI | Tiếng Anh đơn giản, không chép nguyên gloss WordNet |
| `meaning_localizations` | AI | |
| `pronunciations.ipa` | Data | CMUdict (đổi sang IPA). AI chỉ chọn cách đọc nào trong CMUdict ứng với nghĩa nào ở từ đồng tự (*read*, *lead*) |
| `pronunciations.audio_asset_key` | TTS | |
| `meaning_examples.source_text` | AI | Đúng nghĩa, đúng level; không dùng lại làm bài tập (§6) |
| `meaning_examples.target_locator` | Code | Tìm vị trí từ đích trong câu, kể cả dạng chia. Không lấy offset do AI trả |
| `example_localizations` | AI | |
| `collections` | Data | §4 |
| `topics` + localizations | Người chốt danh sách, AI xếp meaning vào topic | Danh sách topic nằm trong spec của collection |
| `topic_meanings.curated_rank` | Data | Level, rồi thứ hạng NGSL, rồi `sense_tier` |
| `practice_items` (curated) | AI sinh, người duyệt | §6 |

## 4. Collection

Chốt danh sách collection trước rồi mới gen. Mỗi user học một collection (`user_learning_scope`), nên collection là
mục tiêu học chọn theo thị trường, không suy ngược từ kho từ.

| Đợt | Collection | Nguồn | Quy mô | Thị trường chính |
|---|---|---|---|---|
| 1 | Essential English (A1→C2, theo trình độ) | A1→B2: NGSL ∩ CEFR-J; C1→C2: phần Advanced bên dưới | ~2.8k + ~930 từ | Tất cả |
| 2 | TOEIC (A2→C1, topic theo tình huống) | TSL + từ Essential sát đề + từ bổ sung | ~1.200 từ | JP, KR, TW, VN, TH, ID |
| 2 | Business English (B1→C1, `business-english`) | BSL ∩ CEFR-J/OVP | ~950 từ tới C1 | IN, MX, BR, SA, ES |
| 2 | IELTS Vocabulary (B1→C2, topic theo chủ đề) | NAWL + CEFR-J/OVP theo chủ đề + từ bổ sung | ~1.000 từ | VN, IN, SA, KR |
| 3 | Daily English | NGSL-Spoken, topic theo tình huống giao tiếp | 721 từ | Tất cả |
| 3 | Academic English | NAWL | ~960 từ | IN, VN, SA, KR |
| 3 | TOEFL (B1→C2, topic theo môn bài giảng và đời sống đại học) | NAWL + NGSL + CEFR-J/OVP theo môn + từ bổ sung, lập danh sách như IELTS | 1.460 từ | VN, IN, SA, KR |
| 3 | Phần C1→C2 của Essential (`advanced-english`) | OVP, trừ từ Essential/Business đã dạy | ~930 mục | JP, KR |

TSL, BSL, NAWL loại sẵn các từ đã có trong NGSL, nên giả định người học biết từ cơ bản. Nghĩa NGSL mang nghĩa riêng
trong ngữ cảnh chuyên đề (*bill* = hoá đơn) có thể thêm vào topic của collection đó.
Essential là bộ theo trình độ (`organizedBy: level`): người học học cả bộ, app xếp từ theo trình độ của họ. Phần C1→C2
(`advanced-english`) sinh theo luật riêng (mức trần C2, `focus` riêng) nhưng không nạp thành bộ riêng: spec có `partOf`, và
`load` của Essential ghi luôn nghĩa của phần này vào các topic của Essential, sau nghĩa của chính Essential. Quyết định ngày 2026-12-15.
OVP không có thứ hạng tần suất, nên Advanced xếp từ có hạng NGSL trước, rồi tới tổng số đếm SemCor của các nghĩa (cao trước).
Topic dùng lại danh sách của Essential, bỏ `linking-words`.
Các bộ được dạy lại nghĩa của nhau (quyết định ngày 2026-12-15). Nghĩa là đơn vị học và chỉ có một bản: bộ sau liệt kê
lại nghĩa đó (`reuseFrom`), không sinh bản sao, và tiến độ học gắn với nghĩa nên người chuyển bộ không học lại. Trong một
bộ, mỗi nghĩa nằm ở đúng một topic. Bộ có nền trùng nhau (IELTS, TOEFL, Academic cùng dùng NAWL) phải khác nhau ở topic
và ở từ riêng: TOEFL thêm bài giảng và đời sống đại học, Academic thêm viết và nghiên cứu. Câu ví dụ đi theo nghĩa, nên
nghĩa mượn từ Essential giữ câu ví dụ đời thường; ví dụ riêng theo bộ chưa làm.
Collection chuyên đề đặt `focus` trong spec: generator chỉ giữ nghĩa thuộc chuyên đề, reviewer không đòi nghĩa đời thường.

### Daily English

NGSL-Spoken 1.2 (Browne & Culligan, 721 từ, phủ khoảng 90% từ của văn nói tự nhiên) là danh sách từ. 685 từ đã có trong
Essential nên dùng lại nghĩa sẵn có; bộ này khác Essential ở topic theo tình huống giao tiếp. 36 từ còn lại là số đếm,
trợ động từ, động từ khuyết thiếu, *every*, *okay*. Cụm động từ, thành ngữ và mẫu câu chưa có nguồn mở và pipeline chưa nạp
được cụm từ, nên làm đợt sau, cùng phần cụm từ của IELTS.

Spec: `daily-english`, mọi từ loại A1–B2 của 683 lemma NGSL-Spoken có trong lexicon (1.012 mục), xếp theo thứ hạng văn nói.
977 mục dùng lại nghĩa của Essential qua `tasks reuse`: AI chọn nghĩa dùng khi nói chuyện, gán topic, và ghi `missing` cho cách
dùng của từ đơn mà Essential chưa dạy (*catch* "nghe ra", *pass* "từ chối"). 35 mục Essential đã bỏ qua (*fine* trạng từ, *till*) thì sinh mới.
Cụm cố định theo luật chung không phải nghĩa của từ đơn, nên chờ thẻ cụm từ. Danh sách cụm hội thoại gom được khi làm bộ này:
*go ahead, a bit, take care, cover for, no big deal, fair enough, feel like, hang on, kind of, sort of, at least, would like,
loads of, don't mention it, never mind, on purpose, would rather, make sense, be supposed to, what's up, Sorry?, deal with, no worries*.
17 topic theo tình huống; Conversation Words gom từ đệm, từ nối và đại từ dùng khi nói. 38 lemma không có trong lexicon chưa dạy được:
CEFR-J xếp số đếm, *be/do/have*, động từ khuyết thiếu, mạo từ và *every* vào từ loại pipeline chưa hỗ trợ (`number`,
`modal auxiliary`, `determiner`…), còn *okay* không có trong CEFR-J.

### Academic English

Danh sách đã duyệt (1.177 từ: core 246, extended 740, recognition 191; 596 dự phòng): `content/wordlists/academic-english.tsv`
(bản đọc nhanh: `academic-english.review.md`), cùng định dạng với IELTS/TOEIC. Lập ngày 2026-12-15. Không chọn bằng luật như
Daily, vì 211/957 từ NAWL (*adjacent, aggregate, array, cue*) không có level trong CEFR-J/OVP nên chỉ vào lexicon qua danh sách.

- **Ứng viên:** cả NAWL (957) và cả NGSL (2.809), mọi level. Từ dễ (*evidence, study, compare, however*) thường là từ học thuật
  lõi: lần lập đầu lọc NGSL từ B1 nên mất các từ này. Cộng 142 từ bổ sung ngoài hai nguồn (`supplement`: *criterion, bias, infer,
  citation, variable* là NGSL nhưng không có level), do AI đề xuất rồi lượt sau chấm.
- **Chọn:** lượt 1 chọn keep/reserve/drop, priority, topic, level cho từ loại không có level; lượt 2 độc lập chấm 1–3 (1 chỉ khi
  không có nghĩa học thuật hoặc là thuật ngữ hẹp, không vì dễ). Giữ khi lượt 1 keep hoặc reserve và lượt 2 chấm ≥ 2.
- **Lượt theo topic:** một agent mỗi topic xếp lại priority theo tần suất học thuật và độ phủ liên ngành (không theo CEFR), đưa
  phần yếu sang dự phòng, chuyển từ chỉ mức chắc chắn sang Hedging, bổ sung từ loại và họ từ còn thiếu. Bỏ hư từ, động từ khuyết
  thiếu, và từ chỉ giữ vì một cụm cố định (*accord* trong *according to*, *due to*, *play a role*).
- **Hai lượt đánh giá ngoài** áp tay: nâng/hạ priority, đưa lại vài từ dự phòng, thêm *baseline, methodological, precision…*,
  chuyển topic theo nghĩa học thuật (*population, treatment* sang Research & Methods).
- **Khác IELTS:** IELTS chia topic theo chủ đề đề thi; Academic chia theo chức năng học thuật (14 topic: chung, khối ngành, đời
  sống đại học). Câu ví dụ theo văn bài báo, bài giảng, tiểu luận, có collocation và hedging.
- **Cụm học thuật chờ thẻ cụm từ:** *in terms of, with respect to, to some extent, in contrast to, on the basis of, the extent to
  which, account for, according to, due to, play a role, systematic review, peer review, peer-reviewed, cross-sectional*.

### TOEFL

Không có danh sách TOEFL chính thức hay danh sách mở nào. Lập danh sách theo cách của IELTS (mục dưới), lấy NAWL làm nền.
Danh sách TOEFL trên mạng chỉ dùng để đối chiếu.

Spec: `toefl-vocabulary`, từ lấy từ `content/wordlists/toefl-vocabulary.tsv`, B1→C2, tối đa 2 nghĩa một mục,
dùng lại nghĩa của mọi bộ đã có (cả IELTS, TOEIC, Academic). Viết ngày 2026-12-15.

- **Đề bám theo:** TOEFL iBT từ 21/01/2026. Đọc gồm đoạn học thuật và văn bản đời sống (thông báo, e-mail); Nghe gồm bài giảng
  ngắn, hội thoại và thông báo trong trường; Nói/Viết có thảo luận trên lớp và viết e-mail. Nên bộ này có từ đời sống đại học,
  không chỉ từ học thuật.
- **Khác IELTS và Academic:** IELTS chia topic theo chủ đề đề thi (môi trường, xã hội…), Academic theo chức năng học thuật
  (lập luận, phương pháp…). TOEFL chia theo môn của bài giảng nhập môn mà đề hay ra (sinh học, địa chất, thiên văn, lịch sử và
  khảo cổ, nghệ thuật, tâm lý…) cộng đời sống đại học. Từ riêng của TOEFL nằm chủ yếu ở các môn này (*sediment, orbit, fossil,
  pigment, artifact*) và ở từ trong trường (*registrar, prerequisite, dorm, tuition*).
- **Nghĩa:** chọn nghĩa theo môn mà từ được chọn (*colony* là quần thể sinh vật, *mantle* là lớp manti), câu ví dụ theo giọng giáo
  sư giảng cho sinh viên năm nhất, đoạn sách giáo khoa, và hội thoại hay thông báo trong trường.
- **13 topic:** Campus Life & Services, Courses & Assignments, Requests, E-mails & Notices (`practical-communication`, cho phần đọc
  đời sống, viết e-mail, chọn câu đáp và phỏng vấn của đề 2026), 8 topic theo môn, Discussion & Opinion, Academic Core.
- **Danh sách đã duyệt** (lập ngày 2026-12-15): 1.460 từ (core 338, extended 968, recognition 154; 1.633 dự phòng); bản đọc
  nhanh `toefl-vocabulary.review.md`. Cột `already_in` ghi mọi bộ đã sinh hoặc liệt kê lại nghĩa của từ.
- **Ứng viên:** cả NAWL (957) và NGSL (2.809) qua lượt chọn; 5.263 từ CEFR-J/OVP còn lại thì mỗi topic một lượt quét cả danh
  sách và chỉ nhặt từ của môn mình (*fossil, orbit, registrar*), kèm tối đa 30 từ bổ sung ngoài mọi nguồn (*photosynthesis,
  erosion, plagiarism*). Một lượt rà lại các từ bị loại ở lượt chọn, từ được cứu đi lại hai lượt như từ khác.
- **Chọn:** lượt chọn keep/reserve/drop, lượt chấm độc lập 1–3. Giữ khi chấm ≥ 2. Hai lượt lệch nhau (người chọn giữ, người chấm
  cho 1) thì vào dự phòng chứ không loại: người chấm vài lô coi thuật ngữ môn nhập môn là hẹp. Lượt theo topic có chỉ tiêu số từ
  giữ cho từng topic (Academic Core 300, mỗi môn 40–130) để cả bộ khoảng 1.300 từ.
- **Lượt sửa sau đánh giá ngoài:** lượt chọn đầu loại nhầm từ dễ (A1–A2) chỉ vì dễ (*paper, study, result, however, apologize*):
  từ dễ không tốn gì vì dùng lại nghĩa, và nhiều từ dễ là từ lõi của đề. Một lượt rà lại toàn bộ từ bị loại theo tiêu chí đã sửa,
  rồi mỗi topic một agent xét lại từ dự phòng và từ được cứu, với số từ được thêm giới hạn (Academic Core 35, Discussion 12, Campus
  và Courses 8, mỗi môn 5; hạ một từ yếu thì được thêm một từ), và chỉnh priority. Practical Communication do một agent lập
  (78 từ: chuyển từ topic khác, lấy từ dự phòng/bị loại, và từ mới như *reschedule, inconvenience, notify*).
- **Bỏ tay:** cụm nhiều chữ (*carbon dioxide, exchange rate*), cặp số ít/số nhiều (giữ *criterion, bacteria, alumni*), chính
  tả Anh (*enrolment*), và 13 từ không có IPA Mỹ trong CMUdict, Britfone hay WordNet (*omnivore, permafrost, coursework,
  hunter-gatherer, exoplanet, bursar…*). Các từ này chờ nguồn IPA khác.
- **Từ loại chỉnh tay:** *hatch* là động từ (không phải danh từ), thêm động từ cho *orbit, major, worship*, danh từ cho *elective*;
  bỏ danh từ của *durable, extracurricular*, chỉ giữ danh từ của *light*. *dormitory* vào dự phòng vì trùng nghĩa với *dorm*.
- **Cụm chờ thẻ cụm từ:** *office hours, financial aid, drop a course, sign up for, turn in, make up an exam, meet a deadline,
  get back to someone, be eligible for, I was wondering if…, I would appreciate it if…*. Từ đồng nghĩa để nhận diện cách diễn
  đạt khác (*abundant/plentiful, postpone/put off*) đưa vào câu ví dụ, không làm thẻ riêng.

### IELTS Vocabulary

Không tìm thấy danh sách từ IELTS chính thức nào, nên danh sách được chọn từ các nguồn ở §1 và lưu ở
`content/wordlists/ielts-vocabulary.tsv` (bản đọc nhanh: `ielts-vocabulary.review.md`). Mỗi dòng là một từ, gồm cả từ bị loại và lý do.

- **Nguồn (`source`):** `nawl`, `cefrj`, `ovp`, `essential` (dùng lại nghĩa đã có, không sinh lại), `supplement` (không có trong nguồn
  nào, tối đa 100 từ; 99 từ đã được duyệt ngày 2026-12-14). AI chỉ chọn và xếp topic; từ ngoài nguồn phải vào `supplement`.
- **Chọn từ:** một lượt AI chọn, một lượt AI khác chấm 1–3. Điểm 1 bị loại (`drop`); điểm 2 yếu nhất để dự phòng (`reserve`).
- **Không loại từ vì dễ:** từ sát IELTS mà Essential đã dạy (*rise, proportion, climate*) vẫn được giữ và dùng lại nghĩa có sẵn.
- **Ưu tiên (`priority`):** `core` dạy trước, rồi `extended`, rồi `recognition` (từ chuyên ngành, chủ yếu để nhận ra khi đọc). Tách khỏi CEFR.
  `zipf` là tần suất từ wordfreq, chỉ dùng nội bộ để soát từ hiếm; không có dữ liệu tần suất từ đề IELTS.
- **Topic:** 14 topic. Data & Trends (mô tả số liệu), Argument & Opinion (lập luận) và Academic Core (từ học thuật chung) tách riêng.
- **Cụm từ** (`ielts-phrases.tsv`): làm đợt sau. Pipeline chưa nạp được cụm từ vì CMUdict chỉ có IPA của từ đơn. Mẫu câu
  (*play a crucial role, pose a threat*) không làm thẻ riêng mà đưa vào câu ví dụ của *role*, *threat*.
- **Level:** lấy từ CEFR-J/OVP. Từ không có level thì hai lượt AI gán độc lập (`level_source = ai`); lệch nhau (`level_agreed = no`)
  thì lấy mức thấp hơn, vì level nền chỉ là mức sàn cho các nghĩa.
- **Danh sách trên mạng** (IDP, ELSA, Smartcom, "33 chủ đề") chỉ dùng để đối chiếu từ nào sát chủ đề: không nêu cách chọn từ,
  không thấy giấy phép dùng lại, và có lỗi dịch. Không chép từ, nghĩa hay phiên âm từ đó.
- **Chưa xong trước khi phát hành:** xác nhận nghĩa vụ CC BY-SA của NAWL/OVP; cách dùng tên "IELTS" (nhãn hiệu đã đăng ký).

### TOEIC

Danh sách đã duyệt (1.236 từ): `content/wordlists/toeic-vocabulary.tsv` (bản đọc nhanh: `toeic-vocabulary.review.md`), cùng định dạng với IELTS.
Slug là `toeic-vocabulary` vì seed đã có collection mẫu `toeic`.

- **Nguồn:** TSL 1.2 (CC BY-SA 4.0). TSL bỏ sẵn từ của NGSL, nên từ sát đề mà Essential đã dạy (*schedule, order, available*) được thêm vào và dùng lại nghĩa.
- **Chọn từ:** như IELTS, hai lượt AI độc lập; lượt sau chấm 1–3 mà không thấy lựa chọn của lượt trước. Từ bị chấm 1 vẫn có thể giữ ở `extended`
  nếu sát tình huống TOEIC. Từ cả hai lượt không chọn (quá dễ, lạc đề, từ của sách luyện thi như *distractor*) bị loại.
- **Level:** như IELTS; từ do lượt hai thêm vào mà không nguồn nào có level thì chỉ một lượt gán (`level_agreed = no`).
- **Topic:** 16 topic. Từ chung chia hai: `linking-time` (từ nối, thời gian, tần suất) và `degree-description` (mức độ, tính từ mô tả).
- **Ưu tiên:** `priority` là mức cần dạy sớm, `score` là điểm của lượt chấm thứ hai; hai cột được phép lệch nhau.
- **Cụm từ** (*on behalf of, subject to, tentative schedule*): chưa làm thẻ riêng, đưa vào câu ví dụ của từ chính khi sinh nghĩa.
- **Chưa xong trước khi phát hành:** cách dùng tên "TOEIC" (nhãn hiệu của ETS).

## 5. Kiểm tra đầu ra AI bằng code

- Câu ví dụ chứa lemma hoặc dạng chia của nó và tìm được `target_locator`.
- Các từ còn lại trong câu ví dụ nằm trong CEFR-J ở level ≤ level của nghĩa (cho lệch 1–2 từ).
- `cefr_level` của nghĩa phụ không thấp hơn level nền.
- IPA chỉ chứa ký tự IPA hợp lệ, và khớp CMUdict/Britfone khi từ có trong nguồn.
- Mỗi nghĩa AI giữ lại map được về một synset gốc.

Bản ghi không qua kiểm tra giữ ở `editorial_state = draft` để người duyệt.

## 6. Curated template

App vẫn chạy đủ với template generated; curated chỉ xuất hiện khi có item đã duyệt (`DECISIONS.md`, "Generated vs curated").
Vì vậy curated **làm sau** nội dung đợt 1. `practice_item_targets` trỏ tới meaning, nên soạn khi nghĩa còn đổi sẽ phải tạo
bản thay thế (`supersedes_item_id`).

**Pipeline sinh hai loại**, dùng chung một stage sinh câu luyện tập:

| Loại | Trọng số FSRS | AI sinh | Code ghép khi `load` |
|---|---|---|---|
| `cloze_select` / `single_blank` | 0.4 | Câu + 3 từ nhiễu | Tách câu quanh chỗ trống |
| `select` / `meaning_clash` | 0.3 | Câu | Vị trí từ cần đánh dấu; đáp án nhiễu là bản dịch các nghĩa khác của cùng từ, thiếu thì bù bằng nghĩa của từ khác |

**Không sinh cho session học:** `surgery`, `phonetic_choice`, `stress_choice`. Chúng không hỏi nghĩa nên không có trọng số
FSRS. Giữ template để dùng cho game sau này (kiểu Match Madness); khi làm game mới sinh dữ liệu.

**Câu luyện tập:**

- 2–3 câu mỗi nghĩa, **tách khỏi `meaning_examples`**. Thẻ học và word detail hiện mọi câu ví dụ, nên dùng lại thì người học
  nhận ra câu quen thay vì hiểu từ. Câu luyện tập chỉ nằm trong `practice_items`.
- Khác hẳn câu ví dụ: đổi tình huống và từ đi kèm, không chỉ thay tên hay chủ ngữ.
- Đủ rõ: `cloze_select` chỉ một đáp án điền vừa, `meaning_clash` chỉ hợp một nghĩa. Một lượt AI khác soát lại. Nghĩa không viết
  được câu đạt yêu cầu (hay gặp ở từ chức năng: and, of) thì bỏ qua.
- Mỗi câu chỉ dùng cho một loại bài, để bài này không lộ đáp án bài kia.
- Có `context_cefr_level`; planner chỉ phát item có level không cao hơn trình độ người học.
- Không dịch câu: cloze không cần gợi ý, còn bản dịch làm lộ đáp án `meaning_clash`. Item vẫn cần một bản ghi
  `practice_item_localizations` đã duyệt cho mỗi locale trong `APP_LOCALES`.
- Sửa bản dịch của một nghĩa thì phải tạo bản thay thế cho mọi item `meaning_clash` dùng nghĩa đó, kể cả làm đáp án nhiễu.

Kho tra cứu giữ sẵn trọng âm (dấu 0/1/2 của CMUdict, Britfone) và cặp từ dễ nhầm (`confusables`): cặp từ dễ nhầm để gợi ý
từ nhiễu cho cloze, cả hai để dành cho game.

Thứ tự:

1. Đợt 1: kho tra cứu → Essential với template generated → chạy thử ở một thị trường.
2. Đợt 1.5, khi nghĩa của Essential đã publish ổn định: stage câu luyện tập, người duyệt.
3. Đợt 2 trở đi: sinh nghĩa và câu luyện tập trong cùng một đợt cho mỗi collection mới.

## 7. Locale nội dung

Backend lưu nội dung theo đúng `uiLocale` (`vi-VN`, `hi-IN`…), không theo mã ngôn ngữ. Danh sách là `APP_LOCALES`
trong `src/common/constants/domain.ts`, gồm 11 ngôn ngữ của app iOS và `zh-CN`
(tiếng Trung giản thể cho Trung Quốc; `zh-TW` là phồn thể cho Đài Loan). **Nội dung phải có đủ mọi locale**: meaning thiếu
một locale thì không được nạp. Tiếng Anh (`en-US`) lấy thẳng từ nguồn. Mexico và Tây Ban Nha dùng chung `es-MX` (tiếng Tây Ban Nha
trung tính).

Chưa xong ở backend: `practice-resolver/locale-copy.ts` mới có text hệ thống cho `vi-VN`, `en-US` và `zh-CN`, nên
`PUT /v1/me/settings` từ chối các `uiLocale` khác. Cần thêm file text cho 9 locale còn lại thì user ở các thị trường đó mới dùng được.

Cách chạy pipeline: `content/README.md`.
