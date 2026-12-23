# X Flow 消息源接入进展与待办

## 当前进展

截至 2026-12-23 12:51（北京时间），本机已启用 **3 家来源、6 路定时采集**，全部最近一次刷新成功。另有 **16 个公开订阅**已试读、尚未启用。X 趋势、账号和原帖尚未接入。

| 自动来源 | 采集方式 | 间隔 | 最近成功（北京时间） | 累计入库条数 |
| --- | --- | ---: | ---: | ---: |
| [Hacker News](https://hnrss.org/frontpage) | RSS 首页热帖 | 30 分钟 | 12:38 | 53 |
| [Anthropic News](https://www.anthropic.com/news) | 固定网页 HTML | 60 分钟 | 12:37 | 24 |
| 同花顺 · 美股 | 快讯 API `21107` | 10 分钟 | 12:49 | 114 |
| 同花顺 · 港股 | 快讯 API `21105` | 10 分钟 | 12:49 | 168 |
| 同花顺 · A 股 | 快讯 API `21103` | 10 分钟 | 12:49 | 270 |
| 同花顺 · 异动 | 快讯 API `21111` | 10 分钟 | 12:49 | 58 |

以上为本机后台和 SQLite 的快照，最近成功时间指刷新成功，可能没有新增。共入库 687 条，其中同花顺 610 条栏目记录按快讯 ID 合并为 336 条，时间线合计 413 条。跨栏目快讯共用收藏和研究记录，各栏目仍可单独筛选。

### 同花顺已接入能力与预算

- [快讯列表](https://fuyao.aicubes.cn/docs/api-reference/news-flash/)已支持分栏增量刷新。[资讯全文](https://fuyao.aicubes.cn/docs/api-reference/news-article-detail/)在详情页按需读取，成功后缓存。「本地重点」按标题关键词筛选，单纯涨跌幅不触发重点。
- 四栏全天每 10 分钟一轮，预计 576 次/天。本机上限 600 次/天，按北京时间零点重置。试读、手动刷新、全文和失败请求共用剩余预算。请求串行，间隔至少 1.1 秒。实际账户额度与费用以[管理页](https://fuyao.aicubes.cn/admin/)为准，详见[运行说明](../README.md#同花顺快讯)。

### 按需获取，不计入定时采集

| 入口 | 当前能力 | 边界 |
| --- | --- | --- |
| 手动收录 | 添加链接、预览公开网页或保存摘录 | 仅保存选中的消息 |
| Agent Reach | 网页、GitHub 匿名搜索，可将结果保存到时间线 | 暂无定时订阅，不使用登录态 |
| Codex CLI | 按需联网搜索，验证、拓展和研究可联网取证 | 每次最多核对 6 个外部网址，任务消耗 AI 额度 |

2026-12-23 已用同一条美联储快讯实测。拓展、验证、研究分别排除 1、1、2 个读取失败的出处，三项任务均完成。验证把缺少原始快照的 5 项概率标为「无法确认」，研究报告在正文标明未核实的引用。研究中引用过的站点不会自动加入订阅。

以下待办按接入难度排序，综合考虑需要准备的材料、后台改动和后续维护。

## 1. 直接配置公开订阅

以下 16 个地址于 2026-12-22 用项目现有的采集函数做过只读试读，无需账号、API Key 或模型调用。点击来源可获取订阅地址。数量是单次返回的条目数，不代表每日更新量或独立事件数。试读只验证了列表解析，部分链接可能仅能看到摘要。尚未写入试用库。

| 建议批次 | 订阅地址 | 适合发现的选题 | 条目 |
| --- | --- | --- | ---: |
| 第一批 | [CNBC Finance](https://www.cnbc.com/id/10000664/device/rss/rss.html) | 银行、资本市场、金融机构 | 30 |
| 第一批 | [MarketWatch Top Stories](https://www.marketwatch.com/rss/topstories) | 美股、公司与市场热点 | 10 |
| 第一批 | [美联储新闻稿](https://www.federalreserve.gov/feeds/press_all.xml) | 美国货币政策与监管原文 | 20 |
| 第一批 | [美国 SEC 新闻稿](https://www.sec.gov/news/pressreleases.rss) | 证券监管、执法与规则更新 | 25 |
| 第一批 | [Google DeepMind](https://deepmind.google/blog/rss.xml) | 模型和研究发布，重试后读通 | 100 |
| 第一批 | [NVIDIA Blog](https://blogs.nvidia.com/feed/) | 芯片、算力、AI 基础设施 | 18 |
| 第一批 | [The Verge](https://www.theverge.com/rss/index.xml) | 消费科技和平台变化 | 10 |
| 第二批 | [欧洲央行](https://www.ecb.europa.eu/rss/press.html) | 欧元区利率与货币政策 | 15 |
| 第二批 | [国际清算银行 BIS](https://www.bis.org/doclist/all_pressrels.rss) | 全球金融稳定和银行监管 | 7 |
| 第二批 | [CNBC 美国要闻](https://www.cnbc.com/id/100003114/device/rss/rss.html) | 美国综合要闻，与 Finance 可能重叠 | 30 |
| 第二批 | [CNBC Business News](https://www.cnbc.com/id/10001147/device/rss/rss.html) | 公司经营、并购、财报 | 30 |
| 第二批 | [Google AI](https://blog.google/technology/ai/rss/) | 产品更新，与 DeepMind 可能重叠 | 20 |
| 第二批 | [Ars Technica](https://feeds.arstechnica.com/arstechnica/index) | 深度科技报道、硬件和科研 | 20 |
| 按需 | [Codex Releases](https://github.com/openai/codex/releases.atom) | 版本更新，含预发布版。追踪其他项目只需仓库链接 | 10 |
| 先限制导入 | [OpenAI News](https://openai.com/news/rss.xml) | 模型发布、产品和政策 | 1,487 |
| 先限制导入 | [arXiv cs.AI](https://rss.arxiv.org/rss/cs.AI) | AI 预印本，需结合关键词筛选 | 910 |

第一批共 7 个来源。按本次试读合计返回 213 条。当前预览最多显示 10 条，正式采集会处理整批。建议先给大订阅增加首次只导入最近 20 条、后续按新条目增量保存的选项，再启用 OpenAI 和 arXiv。关键词主题只影响匹配和筛选，不能限制入库量。

**仍需排查的公开源**　[Google Trends](https://support.google.com/trends/answer/3076011?hl=en) 支持按地区导出 RSS，本机美国榜两次未读通。适合跟踪搜索热度，无法据此判断 X 平台热度。Hugging Face Blog、BBC Business 连接失败，TechCrunch 和美国劳工统计局本次返回 403，尝试的美国经济分析局订阅地址返回 404。这些来源需复核官方地址或网络情况，再决定是否启用。

## 2. 需要提供关注对象或凭据

| 顺序 | 来源 | 你需要准备 | 应用侧工作 |
| --- | --- | --- | --- |
| 2 | 公开静态网站、公司投资者关系页 | 新闻列表网址、想看的栏目，最好另给一条示例文章 | 现有后台可配标题、链接、时间等 CSS 选择器。逐站试读，页面改版后维护。仅支持无需登录且首屏 HTML 含列表的站点 |
| 3 | 同花顺快讯新增栏目 | 确认是否关注公告、期货，核对接口权限和剩余额度 | 设置中已支持公告（`34843`）、期货（`33775`），均未启用。每增加一路 10 分钟采集，全天约增加 144 次请求，需先调整间隔或预算 |
| 4 | [同花顺热门专题、公告解读](https://github.com/Hithink-Tech-Org/Financial-API/blob/main/docs/api/news/README.md) | 核对同一 Key 是否覆盖这些接口，指定关注市场、公司或股票代码 | 快讯全文已接入并按需读取，热门专题和公告解读待开发 |
| 5 | [美国 SEC EDGAR](https://www.sec.gov/about/developer-resources) 公司申报 | 公司代码或 CIK、关注的 8-K、10-Q、10-K 等表单类型、请求标识所需的联系信息 | 按公司核对可用的订阅或数据接口，处理请求标识、限速和文件链接。与上面的 SEC 新闻稿用途不同 |

## 3. 需要扩展采集能力

| 顺序 | 来源 | 你需要准备 | 依赖和限制 |
| --- | --- | --- | --- |
| 6 | [Agent Reach 本地公开渠道](https://github.com/Panniantong/Agent-Reach) | 关键词、GitHub 仓库、YouTube 频道、V2EX 节点或 B 站账号 | 现有接入只开放网页和 GitHub 的按需搜索。定时跟踪需要新增调度和去重。视频搜索先不做语音转写，避免额外服务费用 |
| 7 | X 官方全球或地区趋势 | [开发者账号和应用](https://console.x.com/)、只读 Bearer Token、地区、频率、月预算 | 新接[趋势接口](https://docs.x.com/x-api/trends/trends-by-woeid/introduction)。全球地区编号为 1。只拉榜单，不自动搜索每个词 |
| 8 | X 指定账号、列表、关键词和原帖 | 上述开发者配置，另给公开账号、列表链接、关键词、语言和每次读取上限 | 新接[原帖搜索](https://docs.x.com/x-api/posts/search/introduction)及相应时间线接口，做去重、增量和成本限制。无需发帖权限 |
| 9 | [Agent Reach 登录渠道](https://github.com/Panniantong/Agent-Reach) | 确认要用的渠道并在本机完成登录，提供关注的 Reddit 社区、雪球热股或 X 账号 | 当前后台隔离了用户登录态。需要增加单独授权与凭据隔离。X 渠道标为实验，未承诺提供趋势榜，不建议作为无人值守的主要来源 |

按 2026-12-22 记录的 [X 官方计价页](https://docs.x.com/x-api/getting-started/pricing)价格，趋势为 0.01 美元/请求，普通帖子读取为 0.005 美元/条。全球榜每小时一次、每天 24 小时、30 天约 7.20 美元。每 30 分钟一次约 14.40 美元。每增加一个同频地区再增加一份榜单费用。若每天另读 100 条计费帖子，30 天约再增加 15 美元。以上未计其他资源、优惠与税费，以实际控制台为准。Codex 的订阅额度不抵扣 X API 费用。
