// Verified historical event facts, checked 2026-11-27. Probability inputs are
// explicitly illustrative assumptions; no official probability is available.
const checked = "2026-11-27";
const source = (title, url, published, note) => ({
  title,
  url,
  published,
  updated: null,
  checked,
  status: "verified",
  note,
});
const assumptionsNote =
  "成员、组合与会场的需求权重以及各奖项応募份额仅为可调整的演示假设，并非人气调查或官方応募数据。销量为首周统计，不等于有效シリアル总量。官方未公开中奖概率及后台机制。";

const niziMembers = [
  ["mako", "MAKO", 1.1],
  ["rio", "RIO", 0.9],
  ["maya", "MAYA", 0.85],
  ["riku", "RIKU", 1.2],
  ["ayaka", "AYAKA", 1.15],
  ["mayuka", "MAYUKA", 1.25],
  ["rima", "RIMA", 1.05],
  ["miihi", "MIIHI", 1.35],
  ["nina", "NINA", 0.8],
];
const joMembers = [
  ["ohira", "大平祥生", 0.95],
  ["kawashiri", "川尻蓮", 1.3],
  ["kawanishi", "川西拓実", 1.25],
  ["kimata", "木全翔也", 1.05],
  ["kinjo", "金城碧海", 0.8],
  ["kono", "河野純喜", 1.15],
  ["sato", "佐藤景瑚", 1.1],
  ["shiroiwa", "白岩瑠姫", 1.2],
  ["tsurubo", "鶴房汐恩", 1],
  ["mamehara", "豆原一成", 0.9],
  ["yonashiro", "與那城奨", 0.85],
];
function makePools(eventId, prizes) {
  return prizes.flatMap(({ id, name, seats, share, members, venues }) =>
    members.flatMap(([memberId, member, memberWeight, constituents]) =>
      venues.map(([venueId, venue, date, venueWeight]) => ({
        id: `${eventId}-${id.toLowerCase()}-${memberId}-${venueId}`,
        prizeId: id,
        prizeName: name,
        member,
        memberIds: constituents || [member],
        isGroup: Boolean(constituents),
        groupId: constituents ? memberId : "",
        venue,
        date,
        seats,
        demandWeight: Number((memberWeight * venueWeight).toFixed(4)),
        prizeShare: share,
      })),
    ),
  );
}
const allNizi = [["all", "NiziU 全员", 1, niziMembers.map((m) => m[1])]];
const allJO1 = [["all", "JO1 全员", 1, joMembers.map((m) => m[1])]];
const niziVenues = (tokyoDate = "2025-05-11") => [
  ["tokyo", "东京", tokyoDate, 1.2],
  ["osaka", "大阪", "2025-05-05", 0.8],
];
const niziOnline = [["online", "线上", "2025-05-10", 1]];
const joVenues = [
  ["kanto", "关东", "2024-10-26", 1.25],
  ["kansai", "关西", "2024-11-04", 0.75],
];
const joOnline = [["online", "线上", "2024-12-01", 1]];

export const events = [
  {
    id: "niziu-awake",
    artist: "NiziU",
    album: "AWAKE",
    year: 2025,
    sales: 241757,
    description: "1st Mini Album · 个人、组合与全员活动 · 东京 / 大阪 / 线上",
    mechanism:
      "官方：応募后即时显示当落；每个シリアル仅可使用一次。后台随机算法与实际応募量未公开。",
    assumptionsNote,
    sources: [
      source(
        "NiziU 官方 · 応募规则与各奖池名额",
        "https://niziu.com/s/n123/news/detail/11605",
        "2025-02-04",
        "核实名额、组合构成、可选成员及会场、活动日期、即时当落与序列码单次使用规则。",
      ),
      source(
        "Sony Music · 活动初次公告",
        "https://www.sonymusic.co.jp/artist/niziu/info/569691",
        "2024-12-16",
        "核验活动初次公开时间及各奖项名额；与后续応募公告交叉核对。",
      ),
      source(
        "Billboard JAPAN · 首周专辑销量",
        "https://www.billboard-japan.com/charts/detail?a=top_albums&day=17&month=02&year=2025",
        "2025-02-12",
        "2025-02-03 至 02-09 全国推定销量 241,757 张。首周销量参照，不是实际有效序列码或応募量。",
      ),
    ],
    pools: makePools("niziu-awake", [
      {
        id: "A",
        name: "全员签名会",
        seats: 100,
        share: 0.16,
        members: allNizi,
        venues: niziVenues("2025-05-10"),
      },
      {
        id: "B",
        name: "组合拍立得合影",
        seats: 30,
        share: 0.12,
        members: [
          [
            "unit1",
            "Unit 1 · MAKO / MAYA / RIKU / MAYUKA / NINA",
            1.1,
            ["MAKO", "MAYA", "RIKU", "MAYUKA", "NINA"],
          ],
          [
            "unit2",
            "Unit 2 · RIO / AYAKA / RIMA / MIIHI",
            0.9,
            ["RIO", "AYAKA", "RIMA", "MIIHI"],
          ],
        ],
        venues: niziVenues(),
      },
      {
        id: "C",
        name: "个人签名会",
        seats: 50,
        share: 0.24,
        members: niziMembers,
        venues: niziVenues(),
      },
      {
        id: "D",
        name: "个人击掌会",
        seats: 100,
        share: 0.27,
        members: niziMembers,
        venues: niziVenues(),
      },
      {
        id: "E",
        name: "线上个人交流",
        seats: 50,
        share: 0.13,
        members: niziMembers,
        venues: niziOnline,
      },
      {
        id: "F",
        name: "线上全员 Meet & Greet",
        seats: 200,
        share: 0.08,
        members: allNizi,
        venues: niziOnline,
      },
    ]),
  },
  {
    id: "jo1-where-do-we-go",
    artist: "JO1",
    album: "WHERE DO WE GO",
    year: 2024,
    sales: 732009,
    description:
      "9th Single · 个人与全员活动 · 关东 / 关西 / 线上 · 2024 年历史阵容",
    mechanism:
      "官方：两轮応募截止后于 2024-10-11、10-18 公布结果。本平台的逐张即时揭晓是研究用交互改编，不代表原活动流程。",
    assumptionsNote,
    sources: [
      source(
        "JO1 官方 · 応募规则与各奖池名额",
        "https://jo1.jp/news/detail/4444",
        "2024-09-06",
        "核验每成员、每会场名额；原流程为两轮截止后抽选，非即时抽选。发布日期来自原页面日期字段。",
      ),
      source(
        "Billboard JAPAN · 首周单曲销量",
        "https://www.billboard-japan.com/charts/detail?a=sales&day=14&month=10&year=2024",
        "2024-10-09",
        "2024-09-30 至 10-06 全国推定销量 732,009 张。首周销量参照，不是有效序列码或応募量。",
      ),
      source(
        "ORICON · 2024 年活动时期成员阵容",
        "https://www.oricon.co.jp/news/2344095/full/",
        "2024-09-09",
        "核验当时 11 位成员。该历史活动配置不代表当前艺人阵容。",
      ),
    ],
    pools: makePools("jo1-where-do-we-go", [
      {
        id: "CAM",
        name: "JAM CAM 拍摄会",
        seats: 20,
        share: 0.12,
        members: joMembers,
        venues: joVenues,
      },
      {
        id: "S",
        name: "全员线下签名会",
        seats: 50,
        share: 0.1,
        members: allJO1,
        venues: joVenues,
      },
      {
        id: "A",
        name: "个人线下签名会",
        seats: 30,
        share: 0.21,
        members: joMembers,
        venues: joVenues,
      },
      {
        id: "B",
        name: "个人线下交流",
        seats: 300,
        share: 0.3,
        members: joMembers,
        venues: joVenues,
      },
      {
        id: "C",
        name: "线上个人签名会",
        seats: 40,
        share: 0.12,
        members: joMembers,
        venues: joOnline,
      },
      {
        id: "D",
        name: "线上个人交流",
        seats: 400,
        share: 0.15,
        members: joMembers,
        venues: joOnline,
      },
    ]),
  },
];
