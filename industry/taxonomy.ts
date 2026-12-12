// 按摩养生行业的分类体系：类别、标签词表、机构名录，以及事件聚簇用的行业词表。
// 模型按这里的词表打标签，主题页（topics.json）按标签归类，筛选栏按类别分组。
// 类别 key 会出现在网址和订阅地址里，上线后不要再改；标签和名录可以随时增减。

/**
 * 网页上的类别（筛选栏、卡片角标、RSS 分类订阅）。key 是网址和接口里的身份，上线后不要改。
 * section 是日报里的分节标题；guide 告诉结构抽取模型这一类收什么、和相邻类别的边界在哪。
 * commentary 标出评论类（教程、观点）：日报写过的事又有评论类后续报道时只占一行快讯。
 */
export const CATEGORIES = [
  { key: "policy", tagColor: "red", label: "政策监管", feedLabel: "按摩养生政策", section: "政策与监管", guide: "监管部门发布的法规、标准、服务规范、许可与资质、专项整治、抽检结果和处罚。只有行业预测或营销话术不算政策。" },
  { key: "industry", tagColor: "orange", label: "行业经营", feedLabel: "行业经营动态", section: "行业经营与动向", guide: "真实发生的连锁门店扩张或关闭、融资并购、上市财报、价格与用工变化、平台合作、人事变动和诉讼纠纷。促销广告、招聘信息和转述谣言不算。" },
  { key: "research", tagColor: "violet", label: "研究证据", feedLabel: "研究与证据", section: "研究证据", guide: "按摩、推拿、理疗、养生方法相关的论文、临床试验、系统综述、研究数据集和结论。必须是可辨认的研究工作，不是商家的功效宣传。" },
  { key: "service", tagColor: "turquoise", label: "服务上新", feedLabel: "服务与技法", section: "服务与技法", guide: "可使用的服务、技法、器具、教材课程和平台工具的发布或实质更新。单纯打折办卡、门店开业宣传不算；讲怎么做的归入教程。" },
  { key: "tip", tagColor: "green", label: "教程", section: "技巧与观点", guide: "读者可以照着练习或使用的手法、养生方法、门店经营方法和真实案例复盘。重点是可复用的做法；只有态度或预测的归入观点。", commentary: true },
  { key: "opinion", tagColor: "purple", label: "观点", section: "技巧与观点", guide: "重点是作者的解释、判断、主张、预测、评论或访谈观点。讨论市场不自动归行业，作者是名人不自动归观点。", commentary: true },
] as const satisfies ReadonlyArray<{ key: string; tagColor: string; label: string; feedLabel?: string; section: string; guide: string; commentary?: true }>;

/** 行业里没有固定“N 个新模型”那样的发布计数，日报报头不显示这一项。 */
export const RELEASE: { category: string; tag: string; unit: string } | null = null;

/** 周报月报的总述可以直接写、不必在报道里找到出处的行业通用词（小写）。站名会自动算进去。 */
export const PLAIN_TERMS: readonly string[] = ["ip", "ipo", "ceo", "rss", "api", "tcm", "who", "nmpa"];

/**
 * 内容理解一步给每篇资料判的“内容类型”。枚举名沿用引擎约定，含义已换成按摩养生行业：
 * model_release = 新服务/新项目发布；tool_or_prompt = 可复用技法或方法。
 */
export const ITEM_TYPES = ["model_release", "product_launch", "tool_or_prompt", "research_paper", "industry_event", "opinion_analysis", "tutorial_explainer"] as const;

// ── 标签词表 ────────────────────────────────────────────────────────────────────────────

/** 每篇资料的第一个标签必须是这些“分类标签”之一。 */
export const CATEGORY_TAGS = [
  "政策/监管", "行业动态", "研究证据", "服务上新", "教程/实践", "观点/趋势",
  "评测/体验", "安全/合规", "现象/趋势", "其他",
] as const;

/** 可选的主题标签。 */
export const TOPIC_TAGS = [
  "推拿", "按摩", "足浴", "中医养生", "康复理疗", "精油SPA", "门店经营",
  "健康消费", "研究方法", "器具设备", "线上平台", "职业技能",
] as const;

/** 可选的实体标签（机构、连锁品牌、行业协会）。 */
export const ENTITY_TAGS = [
  "华夏良子", "郑远元", "彭世修脚", "泰到位", "国家中医药管理局", "中国保健协会",
] as const;

/** 常见写法统一成词表里的写法。 */
export const TAG_SYNONYMS: Readonly<Record<string, string>> = {
  政策: "政策/监管", 监管: "政策/监管", 法规: "政策/监管", 标准: "政策/监管", 处罚: "政策/监管", 规范: "政策/监管",
  融资: "行业动态", 收购: "行业动态", 并购: "行业动态", 投资: "行业动态", 上市: "行业动态", 财报: "行业动态",
  人事: "行业动态", 开店: "行业动态", 闭店: "行业动态", 合作: "行业动态", 公司动态: "行业动态",
  论文: "研究证据", 研究: "研究证据", 临床试验: "研究证据", 系统综述: "研究证据", "meta分析": "研究证据", paper: "研究证据", papers: "研究证据",
  新品: "服务上新", 发布: "服务上新", 上线: "服务上新", "服务发布": "服务上新", "产品更新": "服务上新",
  教程: "教程/实践", 手法: "教程/实践", 技法: "教程/实践", 指南: "教程/实践", 实操: "教程/实践", 方法: "教程/实践", 技巧: "教程/实践",
  观点: "观点/趋势", 访谈: "观点/趋势", 预测: "观点/趋势", 判断: "观点/趋势",
  评测: "评测/体验", 测评: "评测/体验", 体验: "评测/体验",
  安全: "安全/合规", 风险: "安全/合规", 违规: "安全/合规", 事故: "安全/合规",
  趋势: "现象/趋势", 现象: "现象/趋势",
  足疗: "足浴", 推拿: "推拿", 按摩: "按摩", spa: "精油SPA", "精油": "精油SPA",
  门店: "门店经营", 加盟: "门店经营", 连锁: "门店经营",
};

/** 网页前端展示的标签名：把内部斜杠写法换成自然短词，null 表示不对读者展示。 */
export const TAG_DISPLAY: Readonly<Record<string, string | null>> = {
  "政策/监管": "政策",
  "研究证据": "研究",
  "服务上新": "上新",
  "教程/实践": "教程",
  "观点/趋势": "观点",
  "评测/体验": "体验",
  "安全/合规": "合规",
  "现象/趋势": "趋势",
};

// ── 机构与主体 ──────────────────────────────────────────────────────────────────────────

/**
 * 机构主题：id → 显示名、卡片上显示的标签、别名与组织名。
 * 只收录在行业新闻里经常作为主体出现的连锁品牌与监管机构。
 */
export const ENTITIES: Record<string, { name: string; displayTag: string | null; aliases: string[]; orgNames?: string[]; otherNames?: string[]; ownerOnly?: true }> = {
  "huaxia-liangzi": { name: "华夏良子", displayTag: "华夏良子", aliases: ["华夏良子"], orgNames: ["华夏良子"] },
  zhengyuanyuan: { name: "郑远元", displayTag: "郑远元", aliases: ["郑远元", "郑远元修脚"], orgNames: ["郑远元", "郑远元集团"] },
  pengshi: { name: "彭世修脚", displayTag: null, aliases: ["彭世", "彭世修脚"], orgNames: ["彭世修脚"] },
  taidaowei: { name: "泰到位", displayTag: null, aliases: ["泰到位"], orgNames: ["泰到位"] },
  natcm: { name: "国家中医药管理局", displayTag: null, aliases: ["国家中医药管理局", "中医药局"], orgNames: ["国家中医药管理局"], ownerOnly: true },
  "china-health-association": { name: "中国保健协会", displayTag: null, aliases: ["中国保健协会"], orgNames: ["中国保健协会"], ownerOnly: true },
};

/** 身份词典：摘要和标题里出现的机构，必须在原文里也出现过，防止模型张冠李戴。 */
export const IDENTITY_LEXICON: ReadonlyArray<{ id: string; name: string; patterns: RegExp[] }> = [
  { id: "huaxia-liangzi", name: "华夏良子", patterns: [/华夏良子/] },
  { id: "zhengyuanyuan", name: "郑远元", patterns: [/郑远元/] },
  { id: "pengshi", name: "彭世修脚", patterns: [/彭世(?:修脚)?/] },
  { id: "taidaowei", name: "泰到位", patterns: [/泰到位/] },
  { id: "natcm", name: "国家中医药管理局", patterns: [/国家中医药管理局|中医药局/] },
  { id: "china-health-association", name: "中国保健协会", patterns: [/中国保健协会/] },
];

/** 这些域名上的文章，发布方就是对应机构；目前没有需要声明的官方域名。 */
export const PUBLISHER_DOMAINS: ReadonlyArray<{ entityId: string; domains: readonly string[] }> = [];

/** 原文里的这些写法也算提到了对应机构。 */
export const IDENTITY_CONTEXT_ALIASES: ReadonlyArray<{ entityId: string; pattern: RegExp }> = [];

/**
 * 行业事件聚簇词表。行业里同名服务很多，靠主体 + 服务名 + 地域一起判断更稳。
 */
export const GROUPING_PACK = {
  entities: [
    { id: "huaxia-liangzi", pattern: /华夏良子/ },
    { id: "zhengyuanyuan", pattern: /郑远元/ },
    { id: "pengshi", pattern: /彭世(?:修脚)?/ },
    { id: "taidaowei", pattern: /泰到位/ },
    { id: "natcm", pattern: /国家中医药管理局|中医药局/ },
    { id: "china-health-association", pattern: /中国保健协会/ },
  ],
  productFamilies: [
    "推拿", "按摩", "足浴", "足疗", "修脚", "精油", "spa", "艾灸", "拔罐", "刮痧", "理疗", "康复",
  ],
  familyAliases: {},
  ambiguousBareFamilies: [],
  hostSurfaces: [],
  benchmarks: [
    { id: "clinical-trial", pattern: /临床试验|randomi[sz]ed|rct\b/i },
    { id: "systematic-review", pattern: /系统综述|meta[- ]?分析|systematic\s+review/i },
  ],
  researchOrgs: ["国家中医药管理局", "中国保健协会", "卫健委", "who", "nmpa"],
  rollingUrlPrefixes: [],
} as const satisfies {
  readonly entities: ReadonlyArray<{ readonly id: string; readonly pattern: RegExp }>;
  readonly productFamilies: readonly string[];
  readonly familyAliases?: Readonly<Record<string, string>>;
  readonly ambiguousBareFamilies?: readonly string[];
  readonly hostSurfaces: readonly RegExp[];
  readonly benchmarks: ReadonlyArray<{ readonly id: string; readonly pattern: RegExp }>;
  readonly researchOrgs: readonly string[];
  readonly rollingUrlPrefixes: readonly string[];
};
