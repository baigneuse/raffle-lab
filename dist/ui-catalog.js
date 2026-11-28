/** UI translations. Chinese source messages are stable keys; event facts stay canonical. */
export const uiCatalog = {
  "比较时间机制、参与行为与可见报告，观察波段如何形成。": {
    ja: "時間の仕組み、参加行動、可視化された報告を比較し、当選の集中を検証します。",
    en: "Compare timing mechanisms, participant behavior and visible reports to explore how clusters form.",
  },
  抽选模拟器: { ja: "抽選シミュレーター", en: "Raffle simulator" },
  概率与模型: { ja: "確率とモデル", en: "Probability & models" },
  统计实验室: { ja: "統計ラボ", en: "Statistics lab" },
  数据与来源: { ja: "データと出典", en: "Data & sources" },
  固定概率随机数: {
    ja: "固定確率の乱数抽選",
    en: "Fixed-probability random draw",
  },
  预设中奖序号: {
    ja: "当選応募番号の指定",
    en: "Preset winning entry numbers",
  },
  预设中奖代码: { ja: "当選コードの指定", en: "Preset winning codes" },
  有限中奖名额: { ja: "当選枠の上限あり", en: "Limited winning slots" },
  分时配额: { ja: "時間帯別の当選枠", en: "Time-slot quotas" },
  动态概率: { ja: "変動確率", en: "Dynamic probability" },
  "每次独立抽选，中奖率不会因之前落选而上升。可以首抽中奖，也可能连续上百次落选。":
    {
      ja: "各応募は独立した抽選です。落選が続いても当選確率は上がりません。1回目で当選することも、100回以上続けて落選することもあります。",
      en: "Each draw is independent. Previous losses do not raise the odds. You could win on your first entry or lose more than 100 times in a row.",
    },
  "仅预设序号中奖，其他序号落选。这是确定性研究模型，不服从所配置的固定概率；序号不代表真实后台规则。":
    {
      ja: "指定した応募番号のみ当選します。結果があらかじめ決まる研究用モデルで、設定した基本確率は使いません。実際の運営ルールを示すものではありません。",
      en: "Only the specified entry numbers win. This deterministic research model does not use the base probability. These numbers do not describe any real platform rules.",
    },
  "只有命中预设代码且未使用过才中奖。该模型由代码集合决定，不使用基础概率；请勿输入真实序列码。":
    {
      ja: "指定された未使用コードのみ当選します。このモデルはコードの集合で判定し、基本確率を使いません。実際のシリアルコードは入力しないでください。",
      en: "Only an unused code in the winning set wins. This model uses code membership, not the base probability. Do not enter real serial codes.",
    },
  "以基础概率抽选，当前独立模拟中奖数达到名额后归零。名额可能未发满；不模拟其他用户竞争。":
    {
      ja: "基本確率で抽選し、このシミュレーションの当選数が上限に達すると確率は0になります。枠が余る場合もあります。他の応募者との競争は再現しません。",
      en: "Draws use the base probability until this session reaches its winning-slot limit, then the probability becomes zero. Slots may remain unfilled. Other applicants are not simulated.",
    },
  "每个模拟时段具有配额，同时受总名额限制。手动指定时段；实验中按每时段応募张数推进。":
    {
      ja: "各シミュレーション時間帯に当選枠を設け、総枠数も上限にします。手動応募では時間帯を指定し、実験では時間帯ごとの応募数に応じて進めます。",
      en: "Each simulated time slot has a quota, with an overall cap too. Set the slot manually; batch experiments advance slots by the configured number of entries.",
    },
  "中奖率按応募序号调整对数几率，与连续落选无关。正漂移会上升，负漂移会下降；没有人为保底。":
    {
      ja: "応募番号に応じて当選確率の対数オッズを変化させます。連続落選とは無関係です。正の変化量なら上昇、負なら下降し、当選保証はありません。",
      en: "The log-odds change with the entry number, independently of previous losses. Positive drift raises the probability; negative drift lowers it. There is no guaranteed-win threshold.",
    },
  "浏览器存储已满，请导出记录备份": {
    ja: "ブラウザーの保存容量が不足しています。記録をエクスポートしてください。",
    en: "Browser storage is full. Export your records to keep a backup.",
  },
  实验工作台: { ja: "ラボのワークスペース", en: "Lab workspace" },
  "让每一种可能，发生。": {
    ja: "可能性を、一つずつ。",
    en: "Let possibility happen.",
  },
  "这里没有保底，也没有剧本。": {
    ja: "当選保証も、決められた筋書きもありません。",
    en: "No guaranteed wins. No scripted results.",
  },
  "只有你与概率的一次相遇。": {
    ja: "あなたと確率が出会う場所です。",
    en: "Just you and a little probability.",
  },
  工作台: { ja: "ワークスペース", en: "Workspace" },
  本地自动保存: { ja: "この端末に自動保存", en: "Saved on this device" },
  "一次応募，一种可能。亲手体验随机性，不设保底。": {
    ja: "1回の応募に、一つの可能性。保証のないランダムな抽選を体験しましょう。",
    en: "One entry, one possibility. Experience randomness, with no guaranteed win.",
  },
  "把未知变成可调整的假设，让每个奖池拥有自己的概率。": {
    ja: "未知の要素を調整可能な仮定にして、抽選枠ごとの確率を設定します。",
    en: "Turn unknowns into adjustable assumptions, with a probability for every pool.",
  },
  "用重复实验验证长期行为，让偶然与统计各归其位。": {
    ja: "繰り返し実験で長期的な傾向を検証し、偶然と統計を見分けます。",
    en: "Use repeated experiments to understand long-run behavior and short-run chance.",
  },
  "每一项事实都有出处，每一种推测都有标记。": {
    ja: "事実には出典を、推定には明確な表示を。",
    en: "Every fact has a source. Every assumption is labeled.",
  },
  导出实验: { ja: "実験をエクスポート", en: "Export experiment" },
  "独立研究工具 · 所有中奖概率均为模型估计，并非官方公布概率。不代表、预测或破解任何真实平台的抽选机制；模拟不消耗真实シリアル。":
    {
      ja: "独立した研究用ツールです。当選確率はすべてモデルによる推定で、公式発表値ではありません。実際の抽選システムの再現・予測・解析を主張するものではなく、実際のシリアルコードは消費しません。",
      en: "Independent research tool. All winning probabilities are model estimates, not official rates. This does not reproduce, predict, or reverse-engineer any real platform. Simulations do not consume real serial codes.",
    },
  "真实数据 · 透明假设 · 独立随机": {
    ja: "実データ · 明確な仮定 · 独立した乱数",
    en: "Real data · Clear assumptions · Independent randomness",
  },
  选择活动: { ja: "イベントを選択", en: "Choose an event" },
  "{count} 个真实活动蓝本 · 可扩展": {
    ja: "実在イベント {count} 件 · 追加可能",
    en: "{count} real event templates · Extensible",
  },
  "{count} 个奖池": { ja: "{count} 個の抽選枠", en: "{count} pools" },
  当前选择: { ja: "選択中", en: "Selected" },
  切换活动: { ja: "切り替える", en: "Switch event" },
  奖项: { ja: "賞品・特典", en: "Prize" },
  "成员 / 组合": { ja: "メンバー / ユニット", en: "Member / unit" },
  "会场 / 场次": { ja: "会場 / 日程", en: "Venue / session" },
  选择奖池: { ja: "抽選枠を選択", en: "Choose a pool" },
  独立记录: { ja: "個別の記録", en: "Separate records" },
  官方中奖名额: { ja: "公式の当選枠数", en: "Official winning slots" },
  "{count} 名": { ja: "{count} 名", en: "{count} winners" },
  名: { ja: "名", en: "winners" },
  待核验: { ja: "未確認", en: "Unverified" },
  已核验: { ja: "確認済み", en: "Verified" },
  预计応募量: { ja: "推定応募数", en: "Estimated entries" },
  "{count} 张": { ja: "{count} 枚", en: "{count} entries" },
  张: { ja: "枚", en: "entries" },
  次: { ja: "回", en: "times" },
  官方揭晓方式: { ja: "公式の結果発表方法", en: "Official result timing" },
  即时显示: { ja: "その場で表示", en: "Instant result" },
  后日通知: { ja: "後日通知", en: "Later notification" },
  邮送揭晓: { ja: "発送をもって発表", en: "Announced by delivery" },
  活动日期: { ja: "開催日", en: "Event date" },
  官方未公布: { ja: "公式発表なし", en: "Not announced" },
  当前单次基础中奖率: {
    ja: "現在の1回あたりの基本当選確率",
    en: "Base probability per entry",
  },
  估计: { ja: "推定", en: "Estimate" },
  "此模型按预设判定，基础概率不参与抽选。": {
    ja: "このモデルは指定条件で判定し、基本確率は使いません。",
    en: "This model uses preset rules, not the base probability.",
  },
  "约每 {count} 张中 1 张，仅为长期均值。": {
    ja: "約 {count} 枚に1枚。長期的な平均にすぎません。",
    en: "About 1 in {count} entries, as a long-run average only.",
  },
  调整概率假设: { ja: "確率の仮定を調整", en: "Adjust assumptions" },
  "切换奖池不会清除记录。": {
    ja: "抽選枠を切り替えても記録は残ります。",
    en: "Switching pools preserves your records.",
  },
  "各奖池的概率与抽选进度彼此独立。": {
    ja: "各抽選枠の確率と応募履歴は独立しています。",
    en: "Each pool has its own probability and progress.",
  },
  応募实验: { ja: "応募シミュレーション", en: "Entry simulation" },
  "当选！这一刻，属于你。": {
    ja: "当選！おめでとうございます。",
    en: "You won! This moment is yours.",
  },
  "落选 · 下一张，仍是新的可能。": {
    ja: "落選 · 次の1枚にも、新たな可能性。",
    en: "Not selected · The next entry is a new possibility.",
  },
  "准备好，迎接你的下一种可能": {
    ja: "次の可能性に、応募してみましょう",
    en: "Ready for your next possibility",
  },
  "第 {count} 抽 · 本次判定概率 {probability} · {model}": {
    ja: "{count} 回目 · 今回の判定確率 {probability} · {model}",
    en: "Entry {count} · Effective probability {probability} · {model}",
  },
  "每点击一次，执行一次当前模型的模拟応募": {
    ja: "クリックするたびに、現在のモデルで1回応募します",
    en: "Each click submits one simulated entry using the current model",
  },
  "模拟応募代码（非真实シリアル）": {
    ja: "シミュレーション用コード（実際のシリアルではありません）",
    en: "Simulation code (not a real serial)",
  },
  "例如 LAB-WIN-001": { ja: "例：LAB-WIN-001", en: "e.g. LAB-WIN-001" },
  "模拟时段标识 · 相同时段共用配额": {
    ja: "時間帯ID · 同じIDで当選枠を共有",
    en: "Time-slot ID · Same slot shares a quota",
  },
  応募: { ja: "応募", en: "Enter" },
  "1 张": { ja: "1 枚", en: "1 entry" },
  "不设保底 · 不保证当选 · 仅为模拟体验": {
    ja: "確定当選なし · 当選保証なし · シミュレーション専用",
    en: "No pity threshold · No guaranteed win · Simulation only",
  },
  累计応募: { ja: "応募総数", en: "Total entries" },
  累计落选: { ja: "落選総数", en: "Total losses" },
  累计当选: { ja: "当選総数", en: "Total wins" },
  首次当选: { ja: "初当選", en: "First win" },
  未当选: { ja: "未当選", en: "No win yet" },
  重新开始: { ja: "最初から", en: "Start again" },
  抽选历史: { ja: "応募履歴", en: "Entry history" },
  "{count} 条记录": { ja: "{count} 件の記録", en: "{count} records" },
  历史回放: { ja: "履歴を再現", en: "Replay history" },
  导出: { ja: "エクスポート", en: "Export" },
  "第 {count} 抽：{outcome} · {probability}": {
    ja: "{count} 回目：{outcome} · {probability}",
    en: "Entry {count}: {outcome} · {probability}",
  },
  当选: { ja: "当選", en: "Won" },
  落选: { ja: "落選", en: "Not selected" },
  "第一张応募，从这里开始。": {
    ja: "最初の1枚は、ここから。",
    en: "Your first entry starts here.",
  },
  "展示最近 120 抽，完整记录可导出": {
    ja: "直近120回を表示。全履歴はエクスポートできます。",
    en: "Showing the latest 120 entries. Export the complete history.",
  },
  每次结果都保留当时的概率与模型快照: {
    ja: "各結果に、その時点の確率とモデルを保存します",
    en: "Each result stores its probability and model snapshot",
  },
  "原活动规则：": {
    ja: "公式イベントのルール：",
    en: "Original event rules: ",
  },
  概率配置: { ja: "確率設定", en: "Probability configuration" },
  "调整后立即重新计算全部奖池。既有记录保留原始参数，新的応募使用当前设置。": {
    ja: "変更はすべての抽選枠に即座に反映されます。過去の記録は元の設定を保持し、次の応募から新しい設定を使います。",
    en: "Changes recalculate every pool immediately. Existing records keep their original settings; new entries use the current settings.",
  },
  配置方式: { ja: "設定方法", en: "Configuration mode" },
  按预计応募量反推: {
    ja: "推定応募数から算出",
    en: "Infer from estimated entries",
  },
  全部奖池统一固定概率: {
    ja: "全抽選枠で同じ固定確率",
    en: "One fixed probability for all pools",
  },
  按奖项分别固定概率: {
    ja: "賞品・特典ごとの固定確率",
    en: "Fixed probability by prize",
  },
  按具体奖池固定概率: {
    ja: "抽選枠ごとの固定確率",
    en: "Fixed probability by pool",
  },
  "销量参照（可人工补录）": {
    ja: "参考売上枚数（手動入力可能）",
    en: "Sales reference (editable)",
  },
  "有效シリアル比例（%）": {
    ja: "有効シリアルの割合（%）",
    en: "Eligible serial ratio (%)",
  },
  "实际使用率（%）": { ja: "実際の使用率（%）", en: "Serial usage rate (%)" },
  "预计名额发放比例（%）": {
    ja: "想定当選枠消化率（%）",
    en: "Expected slot fulfillment (%)",
  },
  "统一单次概率（%）": {
    ja: "共通の1回あたり確率（%）",
    en: "Uniform per-entry probability (%)",
  },
  "预计応募量 = 销量 × 有效码比例 × 使用率 × 归一化奖项份额 × 该奖池需求权重占比。反推概率 = min(1, 官方名额 × 预计发放比例 ÷ 预计応募量)。":
    {
      ja: "推定応募数 = 売上枚数 × 有効シリアル比率 × 使用率 × 正規化した賞別シェア × 当該抽選枠の需要ウェイト比。推定確率 = min(1, 公式枠数 × 想定消化率 ÷ 推定応募数)。",
      en: "Estimated entries = sales × eligible serial ratio × usage rate × normalized prize share × pool demand-weight share. Inferred probability = min(1, official slots × fulfillment ratio ÷ estimated entries).",
    },
  "销量只是一项参照；热度、份额、使用率均为假设。": {
    ja: "売上は参考値です。人気、応募シェア、使用率はすべて仮定です。",
    en: "Sales are only a reference. Popularity, shares, and usage rates are assumptions.",
  },
  需求份额权重: { ja: "応募シェアの重み", en: "Demand-share weight" },
  "固定中奖率 %": { ja: "固定当選確率 %", en: "Fixed win probability %" },
  奖池数: { ja: "抽選枠数", en: "Pools" },
  当前奖池与后台研究模型: {
    ja: "現在の抽選枠と研究用モデル",
    en: "Current pool & research model",
  },
  "每个奖池保存独立模型。改变模型会改变实际判定逻辑，不会清除历史。": {
    ja: "各抽選枠に独立したモデルを保存します。モデルを変えると判定ロジックも変わりますが、履歴は消えません。",
    en: "Each pool stores its own model. Changing the model changes the actual outcome logic and preserves history.",
  },
  抽选逻辑: { ja: "抽選ロジック", en: "Draw logic" },
  当前奖池需求权重: {
    ja: "現在の抽選枠の需要ウェイト",
    en: "Current pool demand weight",
  },
  "当前奖池固定概率（%）": {
    ja: "現在の抽選枠の固定確率（%）",
    en: "Current pool fixed probability (%)",
  },
  "中奖序号（逗号分隔）": {
    ja: "当選応募番号（カンマ区切り）",
    en: "Winning entry numbers (comma-separated)",
  },
  "中奖代码（逗号分隔）": {
    ja: "当選コード（カンマ区切り）",
    en: "Winning codes (comma-separated)",
  },
  每模拟时段応募张数: {
    ja: "1時間帯あたりのシミュレーション応募数",
    en: "Entries per simulated time slot",
  },
  每时段最多中奖名额: {
    ja: "1時間帯あたりの当選上限",
    en: "Maximum wins per time slot",
  },
  每时段对数几率漂移: {
    ja: "1時間帯あたりの対数オッズ変化量",
    en: "Log-odds drift per time slot",
  },
  "有限名额与时段配额在此属于单个奖池、单条模拟轨迹，不是平台所有用户共享的真实库存。":
    {
      ja: "枠数や時間帯別配分は、1つの抽選枠・1つの試行内でのみ管理します。実際のプラットフォーム全利用者で共有する在庫ではありません。",
      en: "Slot limits and time quotas apply to one pool and one simulated trajectory. They are not real inventory shared by all platform users.",
    },
  可复现的随机种子: {
    ja: "再現用の乱数シード",
    en: "Reproducible random seed",
  },
  使用此种子重新开始: {
    ja: "このシードで最初から",
    en: "Restart with this seed",
  },
  原种子重跑: { ja: "同じシードで再試行", en: "Repeat original seed" },
  "全部奖池 · 实时概率": {
    ja: "全抽選枠 · 現在の確率",
    en: "All pools · Live probabilities",
  },
  "{count} 个独立参数组合。点击奖池名称即可进入逐张模拟。": {
    ja: "{count} 個の独立した条件設定。抽選枠名をクリックすると1枚ずつ応募できます。",
    en: "{count} independent parameter combinations. Select a pool to enter one ticket at a time.",
  },
  "奖项 / 成员": { ja: "賞品・特典 / メンバー", en: "Prize / member" },
  会场: { ja: "会場", en: "Venue" },
  官方名额: { ja: "公式枠数", en: "Official slots" },
  预计応募: { ja: "推定応募数", en: "Estimated entries" },
  基础概率: { ja: "基本確率", en: "Base probability" },
  "已抽 / 当选": { ja: "応募 / 当選", en: "Entries / wins" },
  固定概率下累计中奖率随応募次数的变化: {
    ja: "固定確率における応募回数ごとの累積当選確率",
    en: "Cumulative win probability by entry count under fixed probability",
  },
  "以下理论曲线仅适用于独立固定概率 {probability}；其他模型请使用下方重复实验。":
    {
      ja: "以下の理論曲線は、独立した固定確率 {probability} にのみ適用されます。他のモデルは下の繰り返し実験で確認してください。",
      en: "This theoretical curve applies only to independent draws at {probability}. Use the repeated experiments below for other models.",
    },
  "100 抽至少当选一次": {
    ja: "100回で1回以上当選",
    en: "At least one win in 100 entries",
  },
  "100 抽全灭概率": {
    ja: "100回すべて落選する確率",
    en: "No wins in 100 entries",
  },
  首次中奖期望张数: {
    ja: "初当選までの期待応募数",
    en: "Expected entries to first win",
  },
  "累计中奖概率 = 1 − (1 − p)ⁿ；全灭概率 = (1 − p)ⁿ。首次中奖服从几何分布 P(T=k)=(1−p)ᵏ⁻¹p，期望 1/p 不是中奖期限。":
    {
      ja: "1回以上当選する確率 = 1 − (1 − p)ⁿ、すべて落選する確率 = (1 − p)ⁿ。初当選は幾何分布 P(T=k)=(1−p)ᵏ⁻¹p に従います。期待値 1/p は当選が保証される回数ではありません。",
      en: "Probability of at least one win = 1 − (1 − p)ⁿ; probability of no wins = (1 − p)ⁿ. First-win entry follows the geometric distribution P(T=k)=(1−p)ᵏ⁻¹p. The mean 1/p is not a guaranteed-win deadline.",
    },
  "Monte Carlo 实验": { ja: "モンテカルロ実験", en: "Monte Carlo experiment" },
  "使用独立工作线程进行重复模拟，不影响手动応募历史。当前模型：{model}。": {
    ja: "別スレッドで繰り返しシミュレーションを行います。手動応募の履歴には影響しません。現在のモデル：{model}。",
    en: "Repeated simulations run in a separate worker and do not affect your manual entry history. Current model: {model}.",
  },
  重复实验次数: { ja: "試行の繰り返し回数", en: "Number of trials" },
  每次实验応募张数: { ja: "1試行あたりの応募数", en: "Entries per trial" },
  实验种子: { ja: "実験用シード", en: "Experiment seed" },
  "实验运行中…": { ja: "実験を実行中…", en: "Running experiment…" },
  运行实验: { ja: "実験を実行", en: "Run experiment" },
  比较六种模型: { ja: "6つのモデルを比較", en: "Compare six models" },
  "每批最多 1,000 万次応募。代码模型默认使用 SIM 序列，不含预设中奖码，无法推断现实代码中奖率。":
    {
      ja: "1バッチの上限は1,000万応募です。コードモデルは標準でSIM系列を使い、指定当選コードを含みません。実際のコードの当選率は推定できません。",
      en: "Up to 10 million entries per batch. The code model defaults to SIM codes without preset winners and cannot estimate real code win rates.",
    },
  奖池独立记录与概率比较: {
    ja: "抽選枠ごとの記録と確率比較",
    en: "Pool records & probability comparison",
  },
  "所有记录均来自你的逐张応募；批量实验与手动记录分开存储。": {
    ja: "ここには手動で1枚ずつ応募した記録を表示します。一括実験と手動応募の記録は分けて保存されます。",
    en: "These records come from your manual entries. Batch experiments are stored separately.",
  },
  "实验中奖率 · {count} 抽": {
    ja: "実験の当選率 · {count} 応募",
    en: "Observed win rate · {count} entries",
  },
  全灭实验占比: { ja: "全落選の試行割合", en: "Trials with no wins" },
  中奖实验内首次中奖均值: {
    ja: "当選した試行の初当選平均",
    en: "Mean first win among winning trials",
  },
  "配置：{model} · 基础概率 {probability} · 种子 {seed}": {
    ja: "設定：{model} · 基本確率 {probability} · シード {seed}",
    en: "Model: {model} · Base probability {probability} · Seed {seed}",
  },
  "观测中奖率标准误差约 {probability}。长期频率趋近配置概率，短期偏差正常。": {
    ja: "観測当選率の標準誤差は約 {probability}。長期的な頻度は設定確率に近づきますが、短期のばらつきは自然に生じます。",
    en: "The win-rate standard error is about {probability}. Long-run frequency approaches the configured probability; short-run variation is normal.",
  },
  "该模型不是独立同分布的伯努利试验，整体中奖率不要求趋近基础概率。": {
    ja: "このモデルは独立同分布のベルヌーイ試行ではないため、全体の当選率が基本確率に近づくとは限りません。",
    en: "This model is not a sequence of independent, identically distributed Bernoulli trials. Its overall win rate need not converge to the base probability.",
  },
  首次中奖张数分布: {
    ja: "初当選までの応募数の分布",
    en: "First-win entry distribution",
  },
  "仅包含实验期限内中奖的轨迹；未中奖实验保留在全灭占比中。": {
    ja: "試行期間内に当選したケースのみを表示します。当選しなかった試行は全落選割合に含まれます。",
    en: "Includes only trials that won within the experiment horizon. Unsuccessful trials remain included in the no-win share.",
  },
  模型: { ja: "モデル", en: "Model" },
  中奖率: { ja: "当選率", en: "Win rate" },
  全灭占比: { ja: "全落選割合", en: "No-win share" },
  "首次中奖均值（已中奖）": {
    ja: "初当選の平均（当選した試行）",
    en: "Mean first win (winning trials)",
  },
  "{start}–{end} 张：{count} 次实验": {
    ja: "{start}～{end} 枚：{count} 試行",
    en: "Entries {start}–{end}: {count} trials",
  },
  "第 1 张": { ja: "1枚目", en: "Entry 1" },
  "第 {count} 张": { ja: "{count}枚目", en: "Entry {count}" },
  "数据核验于 2026-11-27。报名状态与最新安排请以官方页面为准。": {
    ja: "データ確認日：2026-11-27。受付状況や最新の日程は公式ページでご確認ください。",
    en: "Data checked on 2026-11-27. See the official pages for application status and the latest arrangements.",
  },
  官方奖池: { ja: "公式の抽選枠", en: "Official pools" },
  官方总名额: { ja: "公式の当選総枠数", en: "Total official slots" },
  "销量参照 · 非有效码总量": {
    ja: "参考売上 · 有効シリアル総数ではありません",
    en: "Sales reference · Not eligible serial count",
  },
  已核验来源: { ja: "確認済みの出典", en: "Verified source" },
  待人工核验: { ja: "要手動確認", en: "Awaiting manual verification" },
  查看原始来源: { ja: "元の出典を見る", en: "View original source" },
  "发布：": { ja: "公開日：", en: "Published: " },
  "原文更新：": { ja: "原文の更新日：", en: "Source updated: " },
  "本次核验：": { ja: "確認日：", en: "Checked: " },
  未注明: { ja: "記載なし", en: "Not stated" },
  未核验: { ja: "未確認", en: "Not verified" },
  事实与假设分开记录: {
    ja: "事実と仮定を区別",
    en: "Facts and assumptions kept separate",
  },
  "官方事实：活动规则、成员与组合、会场、名额。销量统计：所列期间销量，未必全部附带有效码，也不代表全周期销量。模型假设：有效码比例、实际使用率、需求权重、奖项份额、发放率与后台逻辑。":
    {
      ja: "公式の事実：イベント規則、メンバー・ユニット、会場、当選枠数。売上統計：記載期間の売上であり、すべてに有効シリアルが付くとは限らず、全期間の売上でもありません。モデルの仮定：有効シリアル比率、使用率、需要ウェイト、賞別シェア、枠消化率、抽選ロジック。",
      en: "Official facts: event rules, members and units, venues, and slots. Sales statistics cover the stated period; not all copies necessarily include eligible codes, and they are not lifetime sales. Model assumptions include serial eligibility, usage, demand weights, prize shares, fulfillment, and backend logic.",
    },
  "本产品没有连接真实抽选平台，也没有已知的真实中奖序号、代码、时段配额或动态参数。":
    {
      ja: "本ツールは実際の抽選プラットフォームに接続していません。実際の当選応募番号、コード、時間帯別配分、変動パラメーターは不明です。",
      en: "This product is not connected to a real raffle platform and has no knowledge of real winning indices, codes, time quotas, or dynamic parameters.",
    },
  人工补录与活动扩展: {
    ja: "手動入力とイベント追加",
    en: "Manual data entry & event expansion",
  },
  "下载当前活动 JSON 作为模板，修改唯一 id、来源与奖池配置后导入。人工导入的数据统一标为待核验；无须依赖抓取。":
    {
      ja: "現在のイベントJSONをテンプレートとしてダウンロードし、一意のID、出典、抽選枠の設定を変更してインポートしてください。手動インポートのデータは未確認として扱います。スクレイピングは不要です。",
      en: "Download the current event JSON as a template, change its unique IDs, sources, and pool settings, then import it. Manually imported data is marked unverified; no scraping is required.",
    },
  下载活动配置模板: {
    ja: "イベント設定テンプレートを取得",
    en: "Download event template",
  },
  "导入活动 JSON": { ja: "イベントJSONをインポート", en: "Import event JSON" },
  导入实验备份: {
    ja: "実験バックアップを復元",
    en: "Import experiment backup",
  },
  请输入一个模拟応募代码: {
    ja: "シミュレーション用の応募コードを入力してください",
    en: "Enter a simulated entry code",
  },
  "当前奖池已重新开始，已生成新随机种子": {
    ja: "現在の抽選枠をリセットし、新しい乱数シードを生成しました",
    en: "This pool has restarted with a new random seed",
  },
  请输入随机种子: {
    ja: "乱数シードを入力してください",
    en: "Enter a random seed",
  },
  新实验已使用指定种子: {
    ja: "指定したシードで新しい実験を開始しました",
    en: "New experiment started with the specified seed",
  },
  "已清零；相同参数和输入将得到相同序列": {
    ja: "リセットしました。同じ設定と入力なら同じ系列を再現できます。",
    en: "Reset complete. Identical settings and inputs reproduce the same sequence.",
  },
  "尚无抽选记录，先応募一张吧": {
    ja: "応募履歴がありません。まず1枚応募してみましょう。",
    en: "No entry history yet. Submit your first entry.",
  },
  关闭: { ja: "閉じる", en: "Close" },
  "种子与每次参数快照重算一致 ✓": {
    ja: "シードと各回の設定から同じ結果を再現できました ✓",
    en: "Seed and saved settings reproduce every result ✓",
  },
  "检测到记录不一致，请检查备份": {
    ja: "記録に不一致があります。バックアップを確認してください。",
    en: "A record mismatch was detected. Check your backup.",
  },
  拖动查看每一张応募: {
    ja: "スライダーで各応募を確認",
    en: "Drag to inspect each entry",
  },
  "回放不更改当前记录，也不消耗新的随机数。": {
    ja: "再現表示は現在の記録を変更せず、新たな乱数も消費しません。",
    en: "Replay does not alter current records or consume new random numbers.",
  },
  "第 {count} 抽": { ja: "{count} 回目", en: "Entry {count}" },
  "模型：": { ja: "モデル：", en: "Model: " },
  "有效概率：": { ja: "有効確率：", en: "Effective probability: " },
  "随机数：": { ja: "乱数：", en: "Random number: " },
  "代码：": { ja: "コード：", en: "Code: " },
  "请输入正整数，每批不超过 1,000 万抽": {
    ja: "正の整数を入力してください。1バッチは1,000万応募までです。",
    en: "Enter positive integers, with no more than 10 million entries per batch.",
  },
  "实验完成，手动抽选记录保持独立": {
    ja: "実験が完了しました。手動応募の記録は変更していません。",
    en: "Experiment complete. Manual entry records remain unchanged.",
  },
  "实验执行失败，请缩小实验规模后重试": {
    ja: "実験に失敗しました。規模を小さくして再試行してください。",
    en: "The experiment failed. Reduce its size and try again.",
  },
  "文件超过 15 MB": {
    ja: "ファイルが15 MBを超えています",
    en: "The file exceeds 15 MB",
  },
  "活动已导入，来源状态为待核验": {
    ja: "イベントをインポートしました。出典は未確認として扱います。",
    en: "Event imported. Sources are marked unverified.",
  },
  "已验证并恢复 {count} 个奖池记录{suffix}": {
    ja: "{count} 個の抽選枠の記録{suffix}を検証して復元しました",
    en: "Verified and restored {count} pool records{suffix}",
  },
  及全部实验配置: {
    ja: "とすべての実験設定",
    en: " and all experiment settings",
  },
  "导入失败：{error}": {
    ja: "インポートに失敗しました：{error}",
    en: "Import failed: {error}",
  },
  界面语言: { ja: "表示言語", en: "Interface language" },
  语言: { ja: "言語", en: "Language" },
  "Raffle Lab — 互动抽选实验室": {
    ja: "Raffle Lab — インタラクティブ抽選ラボ",
    en: "Raffle Lab — Interactive raffle laboratory",
  },
  "数据驱动的互动抽选实验室。逐张応募，探索概率，不设保底。": {
    ja: "データに基づくインタラクティブ抽選ラボ。1枚ずつ応募して、当選保証のない確率を体験。",
    en: "A data-driven interactive raffle lab. Enter one ticket at a time and explore probability without guaranteed wins.",
  },
};
