// 英文版用的行业词：类别、标签、主题和机构的英文名。键是 taxonomy.ts、topics.json 里的中文写法或 key；
// 换行业时和它们一起改。tests/industry-english.standalone.test.ts 检查都写到了。
import type { CATEGORIES } from "./taxonomy.ts";

type CategoryKey = (typeof CATEGORIES)[number]["key"];

/** 类别：筛选标签、分类 RSS 标题、日报栏目。 */
export const CATEGORY_EN: Record<CategoryKey, { label: string; feedLabel: string; section: string }> = {
  policy: { label: "Policy", feedLabel: "Massage & Wellness Policy", section: "Policy & regulation" },
  industry: { label: "Industry", feedLabel: "Industry News", section: "Business & industry news" },
  research: { label: "Research", feedLabel: "Research & Evidence", section: "Research evidence" },
  service: { label: "Services", feedLabel: "Services & Techniques", section: "Services & techniques" },
  tip: { label: "Tutorials", feedLabel: "Tutorials", section: "Tips & opinions" },
  opinion: { label: "Opinion", feedLabel: "Opinion", section: "Tips & opinions" },
};

/** 标签（含 TAG_DISPLAY 里给读者看的短词）。 */
export const TAG_EN: Record<string, string> = {
  "政策/监管": "Policy", 政策: "Policy", "行业动态": "Industry", 研究证据: "Research", 研究: "Research",
  "服务上新": "New services", 上新: "New services", "教程/实践": "Tutorials", 教程: "Tutorials",
  "观点/趋势": "Opinion", 观点: "Opinion", "评测/体验": "Reviews", 体验: "Reviews", "安全/合规": "Compliance", 合规: "Compliance", "现象/趋势": "Trends", 趋势: "Trends",
  其他: "Other",
  推拿: "Tuina", 按摩: "Massage", 足浴: "Foot bath", 中医养生: "TCM wellness", 康复理疗: "Rehab therapy",
  精油SPA: "Aromatherapy & SPA", 门店经营: "Store operations", 健康消费: "Wellness consumption",
  研究方法: "Research methods", 器具设备: "Equipment", 线上平台: "Online platforms", 职业技能: "Professional skills",
  华夏良子: "Huaxia Liangzi", 郑远元: "Zheng Yuanyuan", 彭世修脚: "Pengshi", 泰到位: "Taidaowei",
  国家中医药管理局: "National Administration of Traditional Chinese Medicine", 中国保健协会: "China Health Care Association",
};

/** 主题（topics.json 的 slug）：名字和一句话介绍。 */
export const TOPIC_EN: Record<string, { name: string; definition: string }> = {
  "huaxia-liangzi": { name: "Huaxia Liangzi", definition: "Store expansion, service updates and business moves from Huaxia Liangzi." },
  zhengyuanyuan: { name: "Zheng Yuanyuan", definition: "Foot care stores, training and supply-chain updates from Zheng Yuanyuan." },
  pengshi: { name: "Pengshi", definition: "Store network, franchise system and service updates from Pengshi foot care." },
  taidaowei: { name: "Taidaowei", definition: "Taidaowei's online-offline massage services and business model." },
  natcm: { name: "National Administration of TCM", definition: "Policies, standards and inspections related to tuina, massage and TCM wellness." },
  "china-health-association": { name: "China Health Care Association", definition: "Industry standards, training and activities from the China Health Care Association." },
  tuina: { name: "Tuina", definition: "Tuina techniques, services, practitioners and clinical practice." },
  massage: { name: "Massage", definition: "Wellness massage services, stores, techniques and consumer trends." },
  "foot-bath": { name: "Foot Bath & Foot Care", definition: "Foot bath, foot massage and foot care services, brands and regulation." },
  "tcm-wellness": { name: "TCM Wellness", definition: "Moxibustion, cupping, gua sha, herbal wellness and related policy and education." },
  rehab: { name: "Rehabilitation", definition: "Therapy services and research evidence for pain, recovery and chronic care." },
  spa: { name: "Aromatherapy & SPA", definition: "Essential oil care, SPA services and premium wellness consumption." },
  "store-ops": { name: "Store Operations", definition: "Site selection, franchising, pricing, staffing and customer acquisition." },
  consumer: { name: "Wellness Consumption", definition: "Consumer preferences, price sensitivity and industry reports." },
  "research-method": { name: "Research Methods", definition: "Study design, samples, conclusions and reproducibility in massage research." },
  equipment: { name: "Equipment", definition: "Massage chairs, therapy devices, moxibustion tools and other equipment." },
  "online-platform": { name: "Online Platforms", definition: "Group-buying, booking, on-demand massage and content platform changes." },
  skills: { name: "Professional Skills", definition: "Training, certification, exams and employment for massage therapists." },
  policy: { name: "Policy & Regulation", definition: "Laws, standards, licensing, inspections and penalties in the industry." },
  industry: { name: "Industry News", definition: "Store business, funding, mergers, listings, people and competition." },
  research: { name: "Research Evidence", definition: "Papers, clinical trials and systematic reviews, and the debates around them." },
  service: { name: "New Services", definition: "New services, programs, equipment and course updates." },
  tutorials: { name: "Tutorials", definition: "Hands-on techniques, wellness methods and store-operation case studies." },
  reviews: { name: "Reviews", definition: "First-hand reviews and comparisons of services, equipment and stores." },
  opinions: { name: "Opinion & Trends", definition: "Judgements from practitioners, researchers and investors on industry change." },
  safety: { name: "Safety & Compliance", definition: "Service risks, incidents, false advertising and consumer disputes." },
};

/** 主题分组（topics.json 的 groups）。 */
export const TOPIC_GROUP_EN: Record<string, { name: string; blurb: string }> = {
  company: { name: "Organizations & Brands", blurb: "Follow key chains, institutions and regulators" },
  field: { name: "Service Areas", blurb: "Go deep by service: tuina, foot bath, TCM wellness, store operations…" },
  genre: { name: "Content Types", blurb: "Browse by kind: policy, research, new services, tutorials, opinion…" },
};

/** 日报报头“N 个新服务”（本站没有这类计数，保留占位定义）。 */
export const RELEASE_UNIT_EN = { one: "new service", many: "new services" };
