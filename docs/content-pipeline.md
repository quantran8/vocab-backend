# Content pipeline

Pipeline nạp nội dung học (từ, nghĩa, ví dụ, IPA, bản dịch, topic) vào DB. Dùng chung cho mọi collection.
Nguồn dữ liệu và phân công data/AI: `docs/content-sources.md`. Code: `src/content-pipeline/`.

Cách chạy từng bước: [`content/README.md`](../content/README.md).

**Phần AI do Claude Code làm**, không gọi API: `tasks` xuất việc ra file, Claude Code ghi `<id>.out.json`,
`ingest` kiểm tra theo schema và luật rồi mới lưu. Prompt và schema nằm trong `stages/generate.ts` và `stages/translate.ts`,
dùng chung cho `check` và `ingest`.

## Stage và file

| Stage | Đọc | Ghi | Commit? |
|---|---|---|---|
| `fetch` | URL trong `sources.ts` | `content/sources/*` + `manifest.json` (sha256, license) | Có: bản lưu nguồn, phòng URL gốc mất |
| `lexicon` | `content/sources` | `content/build/lexicon.json`, `spellings.json` | Không: dựng lại được |
| `tasks generate` / `review` / `rank` / `translate` / `translate-review` | lexicon / generated | `content/build/<slug>/tasks/*.json` | Không |
| `ingest` | `tasks/*.out.json` | `generated.jsonl`, `reviews.jsonl`, `ranks.jsonl`, `translations/<locale>.jsonl`, `<locale>.reviews.jsonl`, `<locale>.catalog.json` | **Có**: kết quả AI |
| `tasks word-forms` / `word-forms-review` rồi `ingest` | lexicon / generated | `content/build/word-forms.jsonl`, `word-forms.reviews.jsonl` | **Có** |
| `load` | tất cả | DB, `load-report.json` | Không |

## Quy tắc

- **Cache và chạy tiếp:** `tasks generate` bỏ qua mục đã có cùng `promptVersion` hoặc đang nằm trong task chưa xong. Đổi prompt hoặc luật thì tăng
  `promptVersion` trong spec của collection. `--retry-issues` chỉ chạy lại các mục có lỗi luật, `--only key,key` chạy
  đúng các mục chỉ định, `--force` chạy lại tất cả.
- **Id ổn định:** id của meaning và ví dụ được tạo khi generate và lưu trong `generated.jsonl`. Khi chạy lại một mục,
  id được giữ theo WordNet sense đầu tiên, nên tiến độ học của user gắn với meaning vẫn đúng nghĩa.
- **Bản dịch gắn với nguồn:** mỗi bản dịch lưu `sourceHash` của phần tiếng Anh. Sửa tiếng Anh thì bản dịch cũ hết hiệu lực,
  và `tasks translate` chỉ xuất lại những meaning đó.
- **Chia nghĩa như từ điển cho người học** (Cambridge/Oxford Learner's): một nghĩa là một ý cốt lõi. Cùng ý cốt lõi thì gộp
  dù đối tượng khác nhau (take "cầm, nắm" gồm cầm tay, lấy sách; take "đem đi" gồm mang vật, dẫn người), bản dịch được ghi vài từ
  gần nghĩa. Tách khi ý cốt lõi khác nhau (get "nhận" / "mua"; year "năm" / "tuổi"). Mỗi meaning là một thẻ học, nên hai thẻ
  của cùng một từ phải phân biệt được. Gloss chứa ";" hoặc "/" bị `check` từ chối. Giữ mọi nghĩa mà người học tới `maxLevel` hay gặp và từ điển cho người học liệt kê (get "hiểu", take "uống thuốc"), kể cả khi không nằm trong vài sense đầu; nghĩa gặp muộn được xếp level cao hơn thay vì bị bỏ. Nghĩa hiếm (take "trừ đi") thì bỏ. `maxMeanings` chỉ là trần an toàn:
  8 cho 500 từ đầu NGSL, 4 cho phần còn lại.
- **Cụm từ không phải nghĩa của từ đơn:** phrasal verb và cụm cố định (look for, take off, used to, as well) để dành cho mục cụm từ
  riêng (`phrasal_verb`) ở đợt sau.
- **Trùng bản dịch** (`stages/clashes.ts`): hai nghĩa của cùng một từ có chung một từ tương đương tiếng Việt (bỏ phần trong ngoặc)
  thì người học không phân biệt được. Các nghĩa đó không được nạp, và mục được đưa về sinh lại kèm ghi chú để gộp hoặc bỏ.
- **Review độc lập** (`stages/review.ts`): một lượt AI khác soát từng từ (gộp mọi từ loại). Mục bị từ chối được sinh lại kèm
  ghi chú, tối đa `MAX_ATTEMPTS` lần; mục chưa review hoặc bị từ chối không được nạp.
- **Determiner:** app không có từ loại này; mục determiner của CEFR-J gộp vào pronoun của cùng từ ("more water", "some more").
  Từ chỉ là determiner (the, a, every) thì không dạy, trừ các từ trong `TAUGHT_DETERMINERS` (`no`: "I have no time").
- **Dạng từ theo từ loại** (`lexicon/inflect.ts`, `posForms`): NGSL gộp cả họ từ (time: timing; I: me, my), nên mỗi mục chỉ nhận
  dạng chia đúng từ loại của nó. Đại từ, giới từ, liên từ chỉ nhận chính từ đó: "me", "my", "whose" là mục riêng. Đầu vào có
  `alsoTaughtAs` để AI không viết nghĩa thuộc từ loại khác của cùng từ.
  Dạng đoán theo quy tắc bị bỏ khi họ từ NGSL cho thấy nó sai: động từ có dạng -ing trong NGSL thì -ed/-ing theo NGSL (caught,
  occurred, entered), danh từ có số nhiều bất quy tắc thì không thêm -s (wives), tính từ có trong NGSL chỉ so sánh hơn khi NGSL
  liệt kê cả -er lẫn -est. Danh từ đuôi -sis/-xis có số nhiều -ses/-xes (analyses, axes). Sửa `inflect.ts` thì chạy lại `pnpm content lexicon`.
- **Sense WordNet:** nghĩa nên map về sense WordNet, nhưng nghĩa phổ biến mà WordNet thiếu ("there is", look "tìm", take "quan điểm")
  được thêm với `senses: []`. Reviewer chịu trách nhiệm bắt nghĩa bịa.
- **Sense tier** (`stages/rank.ts`): mỗi nghĩa nhận `core`, `common` hoặc `peripheral` (`docs/word-and-meaning.md`), xét theo từ
  (gộp mọi từ loại), không theo cặp (từ, từ loại). AI gán tier khi thấy mọi nghĩa của từ cùng số đếm SemCor; mỗi từ phải có ít
  nhất một nghĩa `core`, từ chỉ có một nghĩa thì nghĩa đó là `core`. Code chặn việc đặt một nghĩa ở tier cao hơn nghĩa của từ
  loại khác có bằng chứng mạnh hơn (gấp ≥5 lần và ≥50 lần xuất hiện; SemCor nhỏ nên dưới 50 là bằng chứng yếu); trong cùng từ
  loại, SemCor không đủ tin (gộp sense, "used to" đếm 0) nên không ép. Pipeline không ghi `popularity` nữa. Thứ hạng NGSL chỉ
  dùng để sắp thứ tự trong topic.
- **Kiểm tra bằng code** (`rules.ts`): target của ví dụ phải là một dạng của từ, từ trong ví dụ không vượt level (cho
  lệch 2 từ), level không thấp hơn level nền và không vượt `maxLevel`, IPA hợp lệ và lấy từ CMUdict, sense có thật.
  Meaning lỗi luật **không được nạp**; xem bằng `report --verbose`, sửa bằng `tasks generate --retry-issues`.
- **Chữ lạc hệ chữ** (`stages/translation-rules.ts`): bản dịch có chữ cái của ngôn ngữ khác (chữ phồn thể trong `zh-CN`, chữ Việt "sẽ" trong câu tiếng Thái,
  Hiragana trong tiếng Hàn) thì `check` từ chối và không được nạp. Chữ Latin thường vẫn được phép (tên riêng, "can", "Bluetooth"),
  nên một từ tiếng Anh sót lại vẫn phải do reviewer bắt.
- **Review bản dịch** (`stages/translation-review.ts`): một lượt AI khác soát bản dịch theo từng từ, mỗi task một locale.
  Kết quả lưu ở `translations/<locale>.reviews.jsonl`, gắn với hash của bản dịch. Bản bị từ chối được dịch lại kèm ghi chú
  (`tasks translate`), tối đa `MAX_ATTEMPTS` lần. Bản chưa review hoặc bị từ chối không được nạp.
- **Âm tiết và lỗi chính tả** (`stages/word-forms.ts`, cho `docs/daily-challenge.md`): một dòng mỗi từ, dùng chung mọi collection. Trọng âm
  do code tính lúc nạp **theo từng nghĩa**, từ dấu `ˈ` trong IPA en-US của nghĩa đó (impact: danh từ 0, động từ 1), và ghi vào
  `pronunciations.stressed_index`. Không bỏ trống chỗ từ điển cho hai cách: IPA của nghĩa là đáp án. CMUdict ghi hai dấu nhấn chính cho từ ghép
  (`G UH1 D W IH1 L`); lexicon giữ dấu cuối, ngoại lệ và lỗi của CMUdict sửa theo `lemma|pos` ở `CMUDICT_FIXES`. Lỗi chính tả phải lệch đúng một chữ (sai hoặc thừa). Danh sách từ có thật (`spellings.json`) lấy từ OEWN, Britfone và các dạng chia,
  không lấy CMUdict vì ở đó có cả họ người và từ viết sai (*proffit*, *goverment*). Id của lỗi giữ theo chữ hiển thị khi sinh lại. Từ trong DB viết hoa
  khác (custom word "Bank") không nhận phần này.
- **Đủ mọi ngôn ngữ app hỗ trợ:** `APP_LOCALES` (constants) là danh sách duy nhất. Một task dịch trả về mọi locale còn
  thiếu của các meaning trong task; meaning thiếu bất kỳ locale nào thì không được nạp. Topic không còn meaning nào được chuyển về `draft`.
- **Dùng lại nghĩa của bộ khác** (`stages/reuse.ts`, `reuseFrom` trong spec): từ mà bộ khác đã dạy thì `tasks reuse` để AI chọn nghĩa nào
  cũng thuộc bộ này và topic nào; kết quả ở `reuse.jsonl`. Nghĩa được chọn chỉ thêm vào topic, không sinh, dịch hay ghi lại, nên người học
  không gặp hai thẻ cho một nghĩa và tiến độ dùng chung. Không nghĩa nào hợp thì từ được sinh mới. Dùng lại được nhưng còn thiếu một nghĩa bộ này cần
  (*report* "báo cáo cho cấp trên") thì ghi nghĩa đó vào `missing`: mục được sinh thêm đúng nghĩa ấy, tier tối đa là `common`; bước sinh, review và dịch
  được xem các thẻ đã có (`alreadyTaught`, `otherCards`). `report` liệt kê nghĩa trùng bản dịch tiếng Việt với thẻ của bộ khác, không chặn nạp. `tasks generate` từ chối chạy khi
  còn mục chưa quyết định. Phải `load` bộ gốc trước; nghĩa bộ gốc không còn nạp được đếm ở `reuseMissing`.
- **Danh sách từ** (`content/wordlists/<slug>.tsv`, `word-list.ts`): bộ không chọn từ bằng luật trên nguồn thì đọc danh sách đã duyệt.
  Level do AI gán (`cefrSource = ai`) chỉ dùng cho bộ có danh sách, không làm đổi phạm vi các bộ khác. Sửa danh sách thì chạy lại `pnpm content lexicon`.
- **Nạp:** một transaction, ghi theo lô. Gắn vào từ đã có cùng lemma (seed hoặc custom word) thay vì tạo trùng. Meaning
  có `origin = curated`, nên không lọt vào hàng chờ duyệt AI hay worker tự sinh audio. Pronunciation chỉ ghi IPA, không
  đụng audio. Thứ tự trong topic: `priority` của spec nếu có, rồi level, rồi thứ hạng NGSL, rồi tier; `topic_meanings` của collection được ghi lại toàn bộ.
  `--prune` xoá trong cùng transaction các meaning curated không còn topic nào chứa, kèm word/type rỗng; meaning còn được
  tham chiếu (progress, override, practice item, challenge, draft, speaking) thì giữ.
- **Publish:** `--publish` duyệt bản dịch và publish qua cùng hàm `toMeaningSnapshot` mà API admin dùng. Chạy lại
  không tạo revision nếu snapshot không đổi. Không có `--publish` thì bản dịch ở trạng thái `draft` để admin duyệt.
- **Từ đồng tự:** không dùng `homograph_key`; IPA gắn theo meaning (lead /liːd/ và /led/), AI chọn trong các cách đọc
  của CMUdict, có cách đọc theo homograph của OEWN làm gợi ý. Ngoại lệ `row|noun` thêm /ɹaʊ/ vì CMUdict chỉ có /roʊ/, không phân biệt được nghĩa “cuộc cãi vã” với “hàng”.

## Chưa làm

- IPA UK (Britfone) mới có trong lexicon, chưa nạp: cần chuẩn hoá ký hiệu (ɹ, ɛ, vị trí dấu trọng âm) và app chưa chọn giọng.
- Audio: bạn tự sinh; pipeline không ghi `audio_asset_key`.
- Item curated (`cloze_select`, `meaning_clash`): đợt 1.5, từ câu luyện tập riêng, không dùng lại câu ví dụ (`docs/content-sources.md` §6).
