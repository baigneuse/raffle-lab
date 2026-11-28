/** Display-only translations. IDs, model inputs and saved snapshots stay canonical.
 * Unknown strings (including manually imported source material) pass through.
 */
const rows = [
  ["成员关联格式无效", "メンバーの関連付け形式が無効です", "Invalid member association metadata"],
  ['全员', 'メンバー全員', 'All members'],
  ['NiziU 全员', 'NiziU メンバー全員', 'All NiziU members'],
  ['JO1 全员', 'JO1 メンバー全員', 'All JO1 members'],
  ['个人击掌会', '個別ハイタッチ会', 'Individual hi-touch'],
  ['个人签名会', '個別サイン会', 'Individual signing'],
  ['组合击掌会', 'ユニットハイタッチ会', 'Unit hi-touch'],
  ['全员签名会', '全員サイン会', 'All-member signing'],
  ['全员 Talk Show', '全員トークショー', 'All-member talk show'],
  ['全员亲签明信片', '全員直筆サイン入りポストカード', 'Postcard signed by all members'],
  ['成员手作拍立得', 'メンバー手作りチェキ', 'Member-made instant photo'],
  ['组合拍立得合影', 'ユニットチェキ撮影会', 'Unit instant-photo session'],
  ['线上个人交流', '個別オンライントーク', 'Individual online talk'],
  ['线上全员 Meet & Greet', '全員オンライン Meet & Greet', 'All-member online meet & greet'],
  ['JAM CAM 拍摄会', 'JAM CAM 撮影会', 'JAM CAM filming session'],
  ['全员线下签名会', '全員オフラインサイン会', 'All-member in-person signing'],
  ['个人线下签名会', '個別オフラインサイン会', 'Individual in-person signing'],
  ['个人线下交流', '個別オフライントーク', 'Individual in-person talk'],
  ['线上个人签名会', '個別オンラインサイン会', 'Individual online signing'],
  ['关东 · 涩谷', '関東 · 渋谷', 'Kanto · Shibuya'],
  ['关西 · 大阪', '関西 · 大阪', 'Kansai · Osaka'],
  ['邮送 · 日本国内', '郵送 · 日本国内', 'Mail · Japan only'],
  ['日本国内邮送；寄送日期未公布', '日本国内への郵送。発送日は未発表。', 'Shipping within Japan; dispatch date not announced.'],
  ['ベルサール渋谷ガーデン B1F', 'ベルサール渋谷ガーデン B1F', 'Bellesalle Shibuya Garden B1F'],
  ['インテックス大阪 5号馆', 'インテックス大阪 5号館', 'INTEX Osaka, Hall 5'],
  ['东京', '東京', 'Tokyo'],
  ['大阪', '大阪', 'Osaka'],
  ['线上', 'オンライン', 'Online'],
  ['关东', '関東', 'Kanto'],
  ['关西', '関西', 'Kansai'],
  ['2026-11-23 至 2026-11-25', '2026-11-23〜2026-11-25', '2026-11-23 to 2026-11-25'],
  ['JAPAN 4th Mini Album · 7 类奖项 · 关东 / 关西 / 邮送', 'JAPAN 4th Mini Album · 特典7種類 · 関東 / 関西 / 郵送', 'Japan 4th mini album · 7 prize types · Kanto / Kansai / Mail'],
  ['官方为混合公布机制：个人击掌、个人签名、组合击掌、全员 Talk Show 即时显示；全员签名后日通知；邮送奖以寄送揭晓。本平台对所有奖项即时展示模拟结果，不代表官方后台。', '公式の当落発表方法は特典ごとに異なります。個別ハイタッチ、個別サイン、ユニットハイタッチ、全員トークショーは即時表示。全員サインは後日通知、郵送特典は発送をもって発表となります。本ツールではすべての特典のシミュレーション結果を即時表示しますが、公式システムの再現ではありません。', 'Official result timing varies by prize: individual hi-touch, individual signing, unit hi-touch and the all-member talk show reveal results immediately; all-member signing uses later notification, and mailed prizes are announced through delivery. This tool reveals every simulated result immediately and does not reproduce the official backend.'],
  ['833,268 为 Billboard Japan 11月23日至25日销量速報，非首周最终销量，也非有效シリアル总量。各奖项応募份额、成员／组合／会场需求权重、有效码比例、使用率及名额发放率都是可调整的演示假设，不是实测热度或官方概率。官方未公开后台抽选算法。', '833,268枚は Billboard Japan の11月23〜25日分の売上速報であり、初週の最終売上や有効シリアル総数ではありません。特典別応募シェア、メンバー・ユニット・会場の需要重み、有効シリアル率、使用率、当選枠の使用率はいずれも変更可能な例示用の仮定で、実測人気や公式確率ではありません。公式の抽選アルゴリズムは非公開です。', '833,268 is Billboard Japan’s interim sales count for November 23–25, not final first-week sales or the total number of valid serial codes. Prize entry shares, member/unit/venue demand weights, valid-code ratio, use rate and prize fulfillment rate are adjustable illustrative assumptions, not measured popularity or official odds. The official drawing algorithm has not been disclosed.'],
  ['Sony Music · SUIATSU シリアル応募官方规则', 'Sony Music · SUIATSU シリアル応募公式ルール', 'Sony Music · SUIATSU official serial-entry rules'],
  ['核验 7 类奖项、各成员和会场名额、组合构成、応募期限及结果公布方式。合计 14,768 名额；官方页面未注明更新时间。', '特典7種類、メンバー・会場ごとの当選人数、ユニット構成、応募期間、当落発表方法を確認。合計14,768名。公式ページには更新日の記載がありません。', 'Verified seven prize types, member and venue allocations, unit membership, application deadlines and result timing. There are 14,768 places in total. The official page does not state an update date.'],
  ['Stray Kids · SUIATSU 官方专题', 'Stray Kids · SUIATSU 公式特設サイト', 'Stray Kids · SUIATSU official special site'],
  ['核验发行日期、初回仕様シリアル资格与完整活动规则；页面未注明发布时间和更新时间。', '発売日、初回仕様に封入されるシリアルの応募資格、イベントの全ルールを確認。ページには公開日・更新日の記載がありません。', 'Verified release date, serial eligibility for first-press editions and full event rules. The page does not state publication or update dates.'],
  ['Billboard Japan · SUIATSU 销量速報', 'Billboard Japan · SUIATSU 売上速報', 'Billboard Japan · SUIATSU interim sales'],
  ['SoundScan Japan 统计 2026-11-23 至 11-25 共 833,268 张。仅为周中速報，不是首周最终结果或全部有效シリアル数量。', 'SoundScan Japan による2026年11月23〜25日の集計は833,268枚。週中速報であり、初週の最終結果や有効シリアル総数ではありません。', 'SoundScan Japan reported 833,268 copies for November 23–25, 2026. This is an interim midweek count, not final first-week sales or the total number of valid serial codes.'],
  ['成员、组合与会场的需求权重以及各奖项応募份额仅为可调整的演示假设，并非人气调查或官方応募数据。销量为首周统计，不等于有效シリアル总量。官方未公开中奖概率及后台机制。', 'メンバー・ユニット・会場の需要重みと特典別応募シェアは、変更可能な例示用の仮定です。人気調査や公式応募データではありません。売上は初週の集計であり、有効シリアル総数とは異なります。公式の当選確率や抽選の内部方式は非公開です。', 'Demand weights for members, units and venues, and entry shares by prize are adjustable illustrative assumptions, not popularity research or official application data. Sales cover the first week and do not equal the total number of valid serial codes. Official odds and backend mechanisms have not been disclosed.'],
  ['1st Mini Album · 个人、组合与全员活动 · 东京 / 大阪 / 线上', '1st Mini Album · 個別・ユニット・全員イベント · 東京 / 大阪 / オンライン', '1st mini album · Individual, unit and all-member events · Tokyo / Osaka / Online'],
  ['官方：応募后即时显示当落；每个シリアル仅可使用一次。后台随机算法与实际応募量未公开。', '公式：応募後に当落を即時表示。シリアルは1回限り使用できます。内部の乱数アルゴリズムと実際の応募数は非公開です。', 'Official rules: results appear immediately after entry; each serial code can be used once. The backend randomization algorithm and actual entry volume have not been disclosed.'],
  ['NiziU 官方 · 応募规则与各奖池名额', 'NiziU 公式 · 応募ルールと各抽選枠の当選人数', 'NiziU official · Entry rules and prize-pool allocations'],
  ['核实名额、组合构成、可选成员及会场、活动日期、即时当落与序列码单次使用规则。', '当選人数、ユニット構成、選択可能なメンバー・会場、開催日、当落の即時表示、シリアルの1回限りの使用ルールを確認。', 'Verified allocations, unit membership, selectable members and venues, event dates, instant results and single-use serial rules.'],
  ['Sony Music · 活动初次公告', 'Sony Music · イベント初回告知', 'Sony Music · Initial event announcement'],
  ['核验活动初次公开时间及各奖项名额；与后续応募公告交叉核对。', 'イベントの初回告知日と特典ごとの当選人数を確認し、後日の応募告知と照合。', 'Verified the initial announcement date and prize allocations, cross-checked against the later entry announcement.'],
  ['Billboard JAPAN · 首周专辑销量', 'Billboard JAPAN · アルバム初週売上', 'Billboard JAPAN · First-week album sales'],
  ['2025-02-03 至 02-09 全国推定销量 241,757 张。首周销量参照，不是实际有效序列码或応募量。', '2025年2月3〜9日の全国推定売上は241,757枚。初週売上の参考値であり、実際の有効シリアル数や応募数ではありません。', 'Estimated national sales of 241,757 copies for February 3–9, 2025. This is a first-week sales reference, not the actual count of valid serial codes or entries.'],
  ['9th Single · 个人与全员活动 · 关东 / 关西 / 线上 · 2024 年历史阵容', '9th Single · 個別・全員イベント · 関東 / 関西 / オンライン · 2024年当時のメンバー構成', '9th single · Individual and all-member events · Kanto / Kansai / Online · Historical 2024 lineup'],
  ['官方：两轮応募截止后于 2024-10-11、10-18 公布结果。本平台的逐张即时揭晓是研究用交互改编，不代表原活动流程。', '公式：2回の応募締切後、2024年10月11日・18日に当落を発表。本ツールの1枚ずつの即時表示は研究用に変更した操作方式であり、元のイベントの流れを再現するものではありません。', 'Official rules: results were announced on October 11 and 18, 2024 after two application rounds closed. This tool’s immediate, one-entry-at-a-time reveal is an interactive adaptation for research, not the original event procedure.'],
  ['JO1 官方 · 応募规则与各奖池名额', 'JO1 公式 · 応募ルールと各抽選枠の当選人数', 'JO1 official · Entry rules and prize-pool allocations'],
  ['核验每成员、每会场名额；原流程为两轮截止后抽选，非即时抽选。发布日期来自原页面日期字段。', 'メンバー・会場ごとの当選人数を確認。元の方式は2回の応募締切後の抽選で、即時抽選ではありません。公開日は元ページの日付欄から取得。', 'Verified allocations per member and venue. The original process used draws after two application deadlines, rather than instant draws. Publication date comes from the original page’s date field.'],
  ['Billboard JAPAN · 首周单曲销量', 'Billboard JAPAN · シングル初週売上', 'Billboard JAPAN · First-week single sales'],
  ['2024-09-30 至 10-06 全国推定销量 732,009 张。首周销量参照，不是有效序列码或応募量。', '2024年9月30日〜10月6日の全国推定売上は732,009枚。初週売上の参考値であり、有効シリアル数や応募数ではありません。', 'Estimated national sales of 732,009 copies for September 30–October 6, 2024. This is a first-week sales reference, not the count of valid serial codes or entries.'],
  ['ORICON · 2024 年活动时期成员阵容', 'ORICON · 2024年のイベント当時のメンバー構成', 'ORICON · Member lineup at the time of the 2024 event'],
  ['核验当时 11 位成员。该历史活动配置不代表当前艺人阵容。', '当時のメンバー11名を確認。この過去のイベント設定は現在のメンバー構成を示すものではありません。', 'Verified the 11 members at that time. This historical event configuration does not represent the current artist lineup.'],
  ['预计応募量为 0，无法反推概率；估算概率记为 0。', '推定応募数が0のため、確率を逆算できません。推定確率は0として扱います。', 'Expected entries are zero, so a probability cannot be inferred; the estimated probability is recorded as zero.'],
  ['随机数小于当前概率时中奖', '乱数が現在の確率を下回ると当選', 'A win occurs when the random number is below the current probability'],
  ['由预设応募序号决定；并非固定概率独立试验', '事前設定した応募番号で決定。固定確率の独立試行ではありません', 'Determined by preset entry indices; not independent fixed-probability trials'],
  ['该代码已使用', 'このコードは使用済みです', 'This code has already been used'],
  ['由预设代码集合决定；并非固定概率独立试验', '事前設定したコード集合で決定。固定確率の独立試行ではありません', 'Determined by a preset code set; not independent fixed-probability trials'],
  ['模拟中奖名额已耗尽', 'シミュレーションの当選枠を使い切りました', 'The simulated prize allocation is exhausted'],
  ['独立随机抽选，累计中奖受名额限制', '独立したランダム抽選。当選総数には枠の上限があります', 'Independent random draws with a cap on total wins'],
  ['本时段或总中奖名额已耗尽', 'この時間枠または全体の当選枠を使い切りました', 'This time slot or the total prize allocation is exhausted'],
  ['当前模拟时段内随机抽选', '現在のシミュレーション時間枠内でランダム抽選', 'Random draw within the current simulated time slot'],
  ['概率随応募序号的对数几率变化，与此前落选次数无关', '応募番号に応じて対数オッズが変化します。過去の落選回数とは無関係です', 'Log-odds change with the entry index, independently of prior losses'],
  ['单次实验最多支持 1,000 万次応募。', '1回の実験で処理できる応募数は最大1,000万回です。', 'A single experiment supports at most 10 million entries.'],
  ['代码模型取决于输入代码流；默认 SIM 代码不代表现实代码分布。', 'コードモデルの結果は入力コード列に依存します。既定の SIM コードは実際のコード分布を表すものではありません。', 'The code model depends on the input code stream; default SIM codes do not represent the real code distribution.'],
  ['Unsupported or invalid session format', '未対応または無効なセッション形式です', 'Unsupported or invalid session format'],
  ['活动 id 已存在', 'このイベントIDは既に存在します', 'This event ID already exists'],
  ['奖池数量无效', '抽選枠の数が無効です', 'Invalid number of prize pools'],
  ['来源数量无效', '出典の数が無効です', 'Invalid number of sources'],
  ['奖池 id 重复', '抽選枠IDが重複しています', 'Duplicate prize-pool ID'],
  ['奖项、成员与会场组合重复', '特典・メンバー・会場の組み合わせが重複しています', 'Duplicate prize, member and venue combination'],
  ['来源 URL 无效', '出典URLが無効です', 'Invalid source URL'],
  ['来源 URL 协议无效', '出典URLのプロトコルが無効です', 'Invalid source URL protocol'],
  ['来源备注格式无效', '出典メモの形式が無効です', 'Invalid source-note format'],
  ['假设备注格式无效', '仮定メモの形式が無効です', 'Invalid assumptions-note format'],
  ['概率模式无效', '確率設定方式が無効です', 'Invalid probability mode'],
  ['抽选模型无效', '抽選モデルが無効です', 'Invalid draw model'],
  ['预设序号无效', '事前設定番号が無効です', 'Invalid preset indices'],
  ['预设代码无效', '事前設定コードが無効です', 'Invalid preset codes'],
  ['历史缺少概率快照', '履歴に確率のスナップショットがありません', 'History is missing a probability snapshot'],
  ['单池历史超过 50,000 条或格式无效', '1つの抽選枠の履歴が50,000件を超えているか、形式が無効です', 'Pool history exceeds 50,000 records or has an invalid format'],
  ['历史代码无效', '履歴内のコードが無効です', 'Invalid code in history'],
  ['历史时段无效', '履歴内の時間枠が無効です', 'Invalid time slot in history'],
  ['记录回放验证失败', '履歴の再現検証に失敗しました', 'History replay verification failed'],
  ['不支持的备份版本', '未対応のバックアップバージョンです', 'Unsupported backup version'],
  ['未知奖池，请先导入活动配置', '不明な抽選枠です。先にイベント設定をインポートしてください', 'Unknown pool; import its event configuration first'],
  ['不是受支持的实验备份', '対応する実験バックアップではありません', 'Not a supported experiment backup'],
  ['自定义活动格式无效', 'カスタムイベントの形式が無効です', 'Invalid custom-event format'],
  ['自定义活动超过 50 个', 'カスタムイベントが50件を超えています', 'More than 50 custom events'],
  ['备份所选活动不存在', 'バックアップで選択されているイベントが存在しません', 'The event selected in the backup does not exist'],
  ['所选奖池不属于活动', '選択した抽選枠はこのイベントに属していません', 'The selected pool does not belong to the event'],
];

const dictionary = new Map(rows.map(([source, ja, en]) => [source, {ja, en}]));
// Labels used by the canonical backup validator to construct error messages.
const labels = new Map([
  ['活动', ['イベント', 'Event']], ['活动 id', ['イベントID', 'Event ID']],
  ['销量', ['売上枚数', 'Sales']], ['年份', ['年', 'Year']],
  ['奖池', ['抽選枠', 'Prize pool']], ['奖池 id', ['抽選枠ID', 'Pool ID']],
  ['奖项 id', ['特典ID', 'Prize ID']], ['场次日期', ['開催日', 'Event date']],
  ['名额', ['当選枠数', 'Allocation']], ['需求权重', ['需要重み', 'Demand weight']],
  ['奖项份额', ['特典別シェア', 'Prize share']], ['来源', ['出典', 'Source']],
  ['来源标题', ['出典タイトル', 'Source title']], ['来源 URL', ['出典URL', 'Source URL']],
  ['来源发布日期', ['出典公開日', 'Source publication date']], ['来源更新日期', ['出典更新日', 'Source update date']],
  ['概率假设', ['確率の仮定', 'Probability assumptions']], ['销量假设', ['売上枚数の仮定', 'Sales assumption']],
  ['奖项概率', ['特典別確率', 'Prize probability']], ['奖池概率', ['抽選枠別確率', 'Pool probability']],
  ['需求份额', ['需要シェア', 'Demand share']], ['模型', ['モデル', 'Model']],
  ['模型概率', ['モデル確率', 'Model probability']], ['模型名额', ['モデルの当選枠数', 'Model allocation']],
  ['模拟时段大小', ['模擬時間枠のサイズ', 'Simulated time-slot size']], ['模拟时段配额', ['模擬時間枠の割当数', 'Simulated time-slot quota']],
  ['动态漂移', ['動的ドリフト', 'Dynamic drift']], ['中奖序号', ['当選番号', 'Winning index']],
  ['中奖代码', ['当選コード', 'Winning code']], ['会话', ['セッション', 'Session']],
  ['随机种子', ['乱数シード', 'Random seed']], ['历史记录', ['履歴', 'History record']],
  ['历史输入', ['履歴の入力', 'History input']], ['备份', ['バックアップ', 'Backup']],
  ['备份状态', ['バックアップ状態', 'Backup state']], ['奖池选择', ['抽選枠の選択', 'Pool selection']],
  ['活动假设', ['イベントの仮定', 'Event assumptions']], ['奖池模型', ['抽選枠のモデル', 'Pool model']],
  ['奖池记录', ['抽選枠の履歴', 'Pool history']],
  ['artist', ['アーティスト', 'Artist']], ['album', ['作品名', 'Release title']],
  ['description', ['説明', 'Description']], ['mechanism', ['抽選方式', 'Mechanism']],
  ['prizeName', ['特典名', 'Prize name']], ['member', ['メンバー', 'Member']], ['venue', ['会場', 'Venue']],
  ['validRate', ['有効シリアル率', 'Valid-code ratio']], ['useRate', ['使用率', 'Use rate']],
  ['uniformP', ['統一確率', 'Uniform probability']], ['fulfillment', ['当選枠の使用率', 'Prize fulfillment rate']],
]);
const suffixes = [
  ['格式无效', (s) => `${s}の形式が無効です`, (s) => `Invalid ${s.toLowerCase()} format`],
  ['超出范围', (s) => `${s}が範囲外です`, (s) => `${s} is out of range`],
  ['必须为整数', (s) => `${s}は整数である必要があります`, (s) => `${s} must be an integer`],
  ['含无效字符', (s) => `${s}に無効な文字が含まれています`, (s) => `${s} contains invalid characters`],
  ['须为 YYYY-MM-DD 或 null', (s) => `${s}は YYYY-MM-DD または null にしてください`, (s) => `${s} must be YYYY-MM-DD or null`],
];

/** Exact translations first; tightly scoped validator patterns second. */
export function translateData(value, lang = 'zh') {
  if (typeof value !== 'string' || !['ja', 'en'].includes(lang)) return value;
  const direct = dictionary.get(value)?.[lang];
  if (direct !== undefined) return direct;
  const index = lang === 'ja' ? 0 : 1;
  for (const [suffix, ja, en] of suffixes) {
    if (!value.endsWith(suffix)) continue;
    const label = labels.get(value.slice(0, -suffix.length));
    if (label) return (lang === 'ja' ? ja : en)(label[index]);
  }
  const unknownKey = value.match(/^(.+)包含未知键 (.+)$/);
  if (unknownKey && labels.has(unknownKey[1])) {
    const label = labels.get(unknownKey[1])[index];
    return lang === 'ja' ? `${label}に不明なキーがあります: ${unknownKey[2]}` : `${label} contains an unknown key: ${unknownKey[2]}`;
  }
  const entryMismatch = value.match(/^第 (\d+) 抽 (index|outcome|effectiveP|random|slot) 不一致$/);
  if (entryMismatch) return lang === 'ja' ? `${entryMismatch[1]}回目の ${entryMismatch[2]} が一致しません` : `Entry ${entryMismatch[1]}: ${entryMismatch[2]} does not match`;
  const stateMismatch = value.match(/^(state|count|wins|losses|firstWin|usedCodes|slotWins) 不一致$/);
  if (stateMismatch) return lang === 'ja' ? `${stateMismatch[1]} が一致しません` : `${stateMismatch[1]} does not match`;
  const failedReplay = value.match(/^第 (\d+) 抽无法回放: (.*)$/);
  if (failedReplay) return lang === 'ja' ? `${failedReplay[1]}回目を再現できません: ${translateData(failedReplay[2], lang)}` : `Cannot replay entry ${failedReplay[1]}: ${translateData(failedReplay[2], lang)}`;
  const unknownMode = value.match(/^Unknown (probability mode|lottery model): (.*)$/);
  if (unknownMode && lang === 'ja') return `${unknownMode[1] === 'probability mode' ? '不明な確率設定方式' : '不明な抽選モデル'}: ${unknownMode[2]}`;
  return value;
}
