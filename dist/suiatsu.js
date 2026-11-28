// Verified event facts from Sony Music Japan and the official SUIATSU site.
// Member/venue demand and prize shares below are illustrative assumptions only.
const members = [
  ["bang-chan", "Bang Chan", 1.0],
  ["lee-know", "Lee Know", 1.45],
  ["changbin", "Changbin", 0.65],
  ["hyunjin", "Hyunjin", 1.6],
  ["han", "HAN", 1.15],
  ["felix", "Felix", 1.55],
  ["seungmin", "Seungmin", 1.05],
  ["in", "I.N", 0.95],
];
const units = [
  ["unit-a", "Unit A · Bang Chan / Lee Know", 1.2, ["Bang Chan", "Lee Know"]],
  ["unit-b", "Unit B · Changbin / Seungmin", 0.85, ["Changbin", "Seungmin"]],
  ["unit-c", "Unit C · Hyunjin / HAN", 1.5, ["Hyunjin", "HAN"]],
  ["unit-d", "Unit D · Felix / I.N", 1.35, ["Felix", "I.N"]],
];
const all = [["all", "全员", 1, members.map((m) => m[1])]];
const venues = [
  ["kanto", "关东 · 涩谷", "2026-12-20", 1.25, "ベルサール渋谷ガーデン B1F"],
  ["kansai", "关西 · 大阪", "2027-01-30", 1, "インテックス大阪 5号馆"],
];
const mail = [
  ["mail", "邮送 · 日本国内", null, 1, "日本国内邮送；寄送日期未公布"],
];
const prizes = [
  {
    id: "hi-touch",
    name: "个人击掌会",
    members,
    seats: 650,
    share: 0.38,
    resultTiming: "instant",
    venues,
  },
  {
    id: "sign",
    name: "个人签名会",
    members,
    seats: 100,
    share: 0.27,
    resultTiming: "instant",
    venues,
  },
  {
    id: "unit",
    name: "组合击掌会",
    members: units,
    seats: 200,
    share: 0.14,
    resultTiming: "instant",
    venues,
  },
  {
    id: "all-sign",
    name: "全员签名会",
    members: all,
    seats: 30,
    share: 0.08,
    resultTiming: "later",
    venues,
  },
  {
    id: "talk",
    name: "全员 Talk Show",
    members: all,
    seats: 500,
    share: 0.09,
    resultTiming: "instant",
    venues,
  },
  {
    id: "postcard",
    name: "全员亲签明信片",
    members: all,
    seats: 100,
    share: 0.025,
    resultTiming: "delivery",
    venues: mail,
  },
  {
    id: "cheki",
    name: "成员手作拍立得",
    members,
    seats: 1,
    share: 0.015,
    resultTiming: "delivery",
    venues: mail,
  },
];
const pools = prizes.flatMap((prize) =>
  prize.members.flatMap(([memberId, member, weight, constituents]) =>
    prize.venues.map(([venueId, venue, date, venueWeight, venueFullName]) => ({
      id: `skz-suiatsu-${prize.id}-${memberId}-${venueId}`,
      prizeId: prize.id,
      prizeName: prize.name,
      member,
      memberIds: constituents || [member],
      isGroup: Boolean(constituents),
      groupId: constituents ? memberId : "",
      venue,
      date,
      seats: prize.seats,
      demandWeight: weight * venueWeight,
      prizeShare: prize.share,
      venueFullName,
      resultTiming: prize.resultTiming,
      seatsEvidence: "official",
    })),
  ),
);
const source = (title, url, published, note) => ({
  title,
  url,
  published,
  updated: null,
  checked: "2026-11-27",
  status: "verified",
  note,
});
export default {
  id: "skz-suiatsu",
  artist: "Stray Kids",
  album: "SUIATSU",
  year: 2026,
  sales: 833268,
  salesStatus: "interim",
  salesPeriod: "2026-11-23 至 2026-11-25",
  releaseDate: "2026-11-25",
  applicationStart: "2026-11-24T10:00:00+09:00",
  applicationEnd: "2026-12-13T23:59:00+09:00",
  description: "JAPAN 4th Mini Album · 7 类奖项 · 关东 / 关西 / 邮送",
  mechanism:
    "官方为混合公布机制：个人击掌、个人签名、组合击掌、全员 Talk Show 即时显示；全员签名后日通知；邮送奖以寄送揭晓。本平台对所有奖项即时展示模拟结果，不代表官方后台。",
  assumptionsNote:
    "833,268 为 Billboard Japan 11月23日至25日销量速報，非首周最终销量，也非有效シリアル总量。各奖项応募份额、成员／组合／会场需求权重、有效码比例、使用率及名额发放率都是可调整的演示假设，不是实测热度或官方概率。官方未公开后台抽选算法。",
  sources: [
    source(
      "Sony Music · SUIATSU シリアル応募官方规则",
      "https://www.sonymusic.co.jp/artist/StrayKids/info/587926",
      "2026-10-23",
      "核验 7 类奖项、各成员和会场名额、组合构成、応募期限及结果公布方式。合计 14,768 名额；官方页面未注明更新时间。",
    ),
    source(
      "Stray Kids · SUIATSU 官方专题",
      "https://www.straykidsjapan.com/suiatsu/",
      null,
      "核验发行日期、初回仕様シリアル资格与完整活动规则；页面未注明发布时间和更新时间。",
    ),
    source(
      "Billboard Japan · SUIATSU 销量速報",
      "https://www.billboard-japan.com/d_news/detail/167820/2",
      "2026-11-26",
      "SoundScan Japan 统计 2026-11-23 至 11-25 共 833,268 张。仅为周中速報，不是首周最终结果或全部有效シリアル数量。",
    ),
  ],
  pools,
};
