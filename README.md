# douyin-radar

把抖音账号的**点赞过的视频**、**关注的账号**、**收藏的作品**抓下来，
落成一张可查询、可增量更新的目录，并按跨境独立站电商的业务口径自动打分类。

另外给**收藏**配了一套贴合真实内容的分类（`content_type`），
外加一个零依赖的本地网页管理台：**搜索、筛选、改类、加标签、标星、写笔记、
标记已处理、导出**，人工改动全部落盘。

纯 Node 实现，**零第三方依赖**，只用 Node 内置模块。

```
src/
  bridge.mjs      # 能力层：opencli 浏览器桥接 + 官方抖音 CLI 封装
  pull.mjs        # 抓取层：三个来源 -> data/raw/*.jsonl
  normalize.mjs   # 归一层：原始响应 -> 统一目录记录
  classify.mjs    # 分类层：打分类 + 抽关键词
  lexicon.mjs     # 词库：品类词 / 内容类型词 / 信号词 / 停用词
  build-index.mjs  # 索引层：catalog.jsonl / catalog.db / summary.md
  paths.mjs       # 路径、账号、限速等公共常量
  cli.mjs         # 统一入口
  collection.mjs  # 收藏库模型：目录 + 人工覆盖 -> 看板视图 / 统计 / 导出
  manual-store.mjs # 人工覆盖存储：读写 data/collection-manual.json
  serve.mjs       # 收藏管理台服务：node:http，只监听 127.0.0.1
  dashboard.mjs   # 看板页面模板（把 CSS/JS 拼成单页 HTML）
  dashboard.css   # 看板样式
  dashboard.js    # 看板前端逻辑
  selftest.mjs    # 管理台自检：起临时实例把全链路跑一遍
docs/
  spec-001-pipeline.md
  spec-002-collect-manager.md
  spec-003-content-type-fix.md
  spec-004-open-source-sanitization.md   # 开源与隐私说明
data/
  catalog.jsonl   # 统一目录，每行一条（本地生成，不进版本库）
  catalog.db      # SQLite，同一份数据的可查表（本地生成，不进版本库）
  summary.md      # 人看的统计（本地生成，不进版本库）
  collection-manual.json  # 收藏的人工改动（本地生成，不进版本库）
  sample/         # 仓库自带的合成样例数据（唯一进版本库的数据）
  raw/            # 原始响应（已 gitignore）
```

## 前置条件

抓取依赖两个独立的登录态，缺一不可对应来源：

1. **Chrome 开着**，且已经登录抖音。
2. **OpenCLI 扩展已连接**：Chrome 里装好 OpenCLI 扩展，
   `node <opencli入口> doctor` 要报 `Extension: connected`；
   抖音页面要绑到名为 `dy` 的浏览器会话（会话名可用 `OPENCLI_SESSION` 覆盖）。
3. **抖音官方开放平台 CLI 已登录**（只有「收藏」需要）：
   `%LOCALAPPDATA%\douyin-open-cli\bin\douyin-open-cli.exe`，
   用 `douyin-open-cli auth login` 扫码登录。**凭证当天有效**，隔天要重扫。

自检：

```powershell
node src/cli.mjs doctor
```

## 怎么跑

```powershell
# 1) 抓取（三个来源都抓）
node src/cli.mjs pull

# 只想抓某一个来源，或限制页数 / 调限速
node src/cli.mjs pull --source like
node src/cli.mjs pull --source follow,collect --max-pages 10
node src/cli.mjs pull --sleep-ms 1200

# 2) 归一 + 分类 -> data/catalog.jsonl / catalog.db / summary.md
node src/cli.mjs classify

# 只重建 db 和 summary（不重新分类）
node src/cli.mjs summary

# 只看收藏的内容类型统计
node src/cli.mjs collect

# 起收藏管理台（默认 http://127.0.0.1:8787）
node src/cli.mjs serve
node src/cli.mjs serve --port 9000    # 或 PORT=9000 node src/cli.mjs serve

# 没有抖音账号？用仓库自带的合成样例跑通全链路
node src/cli.mjs selftest --sample
node src/cli.mjs serve --sample

# 一步到位
node src/cli.mjs all
```

常用参数：

| 参数 | 含义 |
| --- | --- |
| `--source like\|follow\|collect\|all` | 只抓指定来源，默认 `all` |
| `--max-pages N` | 每个来源最多抓几页，默认 100 |
| `--sleep-ms N` | 页间休眠，**会被夹在 800–1500ms 之间** |
| `--rebuild` | `classify` 时丢弃历史，只保留本次抓到的数据（默认是增量合并） |
| `--sample` | `serve` / `selftest` 用仓库自带的合成样例数据，不读本机数据 |

限速规则：每页之间固定休眠 800–1500ms（默认 1100ms）；
接口返回 `has_more` 为假、或本页返回空列表时立刻停。

抓取前先配好账号（见「配置」）：

```powershell
$env:DOUYIN_SEC_UID = "<your-sec-uid>"
node src/cli.mjs pull
```

## 产物

| 文件 | 内容 |
| --- | --- |
| `data/catalog.jsonl` | 统一目录，一行一条 JSON，追加式可增量更新（本地生成） |
| `data/catalog.db` | SQLite，同一份数据的可查表 + 关键词倒排 + 全文检索（本地生成） |
| `data/summary.md` | 人看的统计：来源 / 分类 / 品类 / 高频关键词 / 互动 Top（本地生成） |
| `data/collection-manual.json` | 收藏的人工改动（改类 / 标签 / 星标 / 备注 / 已处理），**本地文件，不进版本库** |
| `data/raw/*.jsonl` | 原始响应，一行一页（已 gitignore，不入库） |
| `data/raw/errors.log` | 抓取失败的页，记了原因后继续下一页 |

除 `data/raw/` 外，这些产物都已在 `.gitignore` 里，仓库只保留 `data/sample/`。

查 SQLite：

```sql
-- 按分类看
SELECT category, COUNT(*) FROM catalog GROUP BY category;

-- 按关键词倒排找同款内容
SELECT k.keyword, c.desc, c.url
FROM keyword_index k JOIN catalog c ON c.key = k.key
WHERE k.keyword = '工厂' ORDER BY c.digg DESC;

-- 全文检索（trigram 分词器，查询词至少 3 个字；2 个字用 LIKE）
SELECT desc, url FROM catalog_fts WHERE catalog_fts MATCH '收纳箱';
SELECT desc, url FROM catalog WHERE desc LIKE '%玩具%';
```

## 样例数据

**本仓库不含任何真实抓取数据。** `data/sample/catalog.sample.jsonl` 是人工合成的
占位数据，字段结构与真实 catalog 一致，分类字段按现有规则填好，
用来让没有抖音账号的人 clone 下来就能跑通全链路。

样例共 53 条，覆盖三个来源：

| 来源 | 条数 |
| --- | --- |
| like 点赞 | 20 |
| follow 关注 | 14 |
| collect 收藏 | 19 |
| **合计** | **53** |

业务四分类分布：内容素材 24、灵感待定 23、选品候选 5、竞品对标 1。

内容类型分布（12 种全覆盖，样例刻意做得分散，便于看清各类的判定效果）：

| 内容类型 | 条数 | 占比 |
| --- | --- | --- |
| AI 与编程 | 10 | 18.9% |
| 选品与电商 | 7 | 13.2% |
| 运营与增长 | 6 | 11.3% |
| 创作与剪辑 | 6 | 11.3% |
| 设计与视觉 | 5 | 9.4% |
| 音乐与才艺 | 3 | 5.7% |
| 财经与时政 | 3 | 5.7% |
| 健康与身体 | 3 | 5.7% |
| 家庭与生活 | 3 | 5.7% |
| 待整理 | 3 | 5.7% |
| 情绪与治愈 | 2 | 3.8% |
| 认知与成长 | 2 | 3.8% |

用样例数据跑完整链路：

```powershell
node src/cli.mjs selftest --sample
node src/cli.mjs serve --sample
```

## 收藏管理台

给**收藏**准备的工作台。零依赖，`node:http` 起服务，浏览器打开即用。

```powershell
node src/cli.mjs serve          # http://127.0.0.1:8787
$env:PORT=9000; node src/cli.mjs serve   # 换端口
node src/serve.mjs              # 等价写法
```

服务**只绑 `127.0.0.1`**，不对外网暴露；写接口另外再挡一道本机来源检查。
数据从 `data/catalog.jsonl` 读，只取 `source == "collect"` 的记录。

### 界面能做什么

| 位置 | 功能 |
| --- | --- |
| 顶栏 | 总数、上次拉取时间、搜索框、视图切换、MD / JSON / CSV 导出 |
| 第二行 | 已整理进度条（已处理 / 总数）、星标数、人工归类数、带标签数、有备注数 |
| 第三行 | **各内容类型的数量条**（也是多选筛选器，点一下只筛这类，再点取消） |
| 第四行 | 筛选：业务分类、作者、关键词 / 标签、时间范围、只看星标、只看未整理、清除筛选 |
| 列表 | **按内容类型分组**（默认，可折叠）/ **平铺** 两种视图 |

每条记录显示：封面、作者、收藏时间、内容类型徽章、业务分类副标签、
文案前 80 字、互动数（赞 / 评论 / 转发）、时长、关键词、话题、打开抖音的链接。

行内操作（全部**乐观更新**，改完立刻变，不用刷新；失败会弹提示并还原）：

| 操作 | 行为 |
| --- | --- |
| 类型下拉 | 改成任意一种内容类型，立刻变成「人工归类」 |
| `+ 标签` 输入框回车 | 加一个自定义标签；标签上的 `×` 删掉 |
| ☆ 星标 | 标星 / 取消 |
| ✓ 勾选 | 标记已处理 / 取消 |
| ▤ 备注 | 行内展开输入框，回车保存、Esc 取消 |
| ↺ 恢复自动分类 | **只把内容类型改回自动**，标签 / 星标 / 备注都留着 |
| 🗑 清除人工改动 | 清掉这条的全部人工改动，回到纯自动状态 |
| 勾选框 | 多选后批量改类 / 批量加标签 |

**人工归类**的行有视觉标记：左侧琥珀色竖线 + 「人工归类」橙色徽章，
和自动归类的行一眼能分开。

### 人工改动存在哪

全部写在 `data/collection-manual.json`，**按收藏 id 存增量**，只存在本机，不进版本库：

```json
{
  "updated_at": "2026-01-01T12:00:00+08:00",
  "items": {
    "sample_0035": {
      "content_type": "AI 与编程",
      "tags": ["待读", "工具"],
      "starred": true,
      "note": "这期讲 MCP 接入，第二个动手",
      "done": false,
      "updated_at": "2026-01-01T12:00:00+08:00"
    }
  }
}
```

**优先级：人工覆盖 > 自动分类。** 每条记录同时带
`content_type`（生效值）、`content_type_auto`（自动分类原值）和
`content_type_source`（`manual` / `auto`），前端据此显示「人工归类」还是「自动归类」。

### 怎么恢复自动分类

三种办法，效果一样，都是把这条的人工覆盖去掉：

1. 看板行内的 **↺ 恢复自动分类**（只清内容类型，保留标签 / 星标 / 备注）。
2. 看板行内的 **🗑 清除人工改动**（这条的人工改动全清）。
3. 直接编辑 `data/collection-manual.json`，删掉对应 id 那一段。

也可以调接口：

```bash
# 只恢复内容类型（content_type 传 null 表示「改回自动」）
curl -X POST http://127.0.0.1:8787/api/overrides \
  -H "Content-Type: application/json" \
  -d '{"id":"sample_0035","content_type":null}'

# 整条人工覆盖删掉
curl -X DELETE http://127.0.0.1:8787/api/overrides/sample_0035
```

### 怎么导出

看板右上角三个按钮，或者直接调接口：

| 格式 | 接口 | 说明 |
| --- | --- | --- |
| Markdown | `/api/export?format=md` | 按内容类型分组，每条一个小节，带人工覆盖 |
| JSON | `/api/export?format=json` | `{ meta, items }`，字段和看板一致 |
| CSV | `/api/export?format=csv` | 带 BOM，Excel 打开中文不乱码 |

### 接口一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/` | 单页看板 |
| GET | `/api/collection` | 收藏记录数组 + 元信息（上次拉取时间、总数） |
| GET | `/api/stats` | 各内容类型数量、已整理 / 未整理、星标数 |
| POST | `/api/overrides` | 写一条人工覆盖 `{ id, content_type?, tags?, starred?, note?, done? }` |
| DELETE | `/api/overrides/:id` | 清掉这条的人工覆盖 |
| POST | `/api/overrides/bulk` | 批量改类 / 加标签 `{ ids, content_type?, tags?, add_tags? }` |
| GET | `/api/export?format=md\|json\|csv` | 导出整个收藏库 |

`content_type` 只能是词库里那 12 种之一（11 个类目 + 兜底的「待整理」），写错的一律 400；
收藏库里不存在的 id 也会拒（400 / 404），不会写出对不上号的孤儿记录。

### 自检

改完代码想确认管理台还通，跑一下：

```powershell
node src/cli.mjs selftest
```

它会自己起一个临时实例（默认 8899 端口，不碰你正开着的看板），
把上面这些接口连同**写入 → 回读 → 删掉**整条链路跑一遍，41 条断言全过才算通。
跑之前会备份 `data/collection-manual.json`，跑完原样还原，不会弄丢整理成果。

## 统一目录 schema

```json
{
  "id": "sample_0001",
  "source": "like",
  "type": "video",
  "desc": "视频文案",
  "create_time": 1750000000,
  "duration_ms": 45000,
  "author": { "nickname": "", "uid": "", "sec_uid": "", "follower_count": 0, "signature": "" },
  "statistics": { "digg": 0, "comment": 0, "share": 0, "collect": 0 },
  "url": "https://www.douyin.com/video/xxx",
  "cover": "https://...",
  "hashtags": ["选品", "跨境电商"],
  "category": "选品候选",
  "subcategory": "家居收纳",
  "category_reason": "命中关键词：工厂、批发",
  "content_type": "AI 与编程",
  "content_type_reason": "命中 「AI 与编程」AI、编程、代码",
  "keywords": ["工厂", "批发"],
  "captured_at": "2026-01-01T12:00:00+08:00"
}
```

| 字段 | 含义 |
| --- | --- |
| `id` | 视频 `aweme_id`；关注来源用账号 `uid` |
| `source` | `like` 点赞 / `follow` 关注 / `collect` 收藏 |
| `type` | `video` 视频或图文 / `account` 账号 |
| `create_time` | Unix 秒（关注来源是账号注册时间） |
| `duration_ms` | 毫秒。收藏来源接口不返回时长，恒为 0 |
| `author.*` | `follower_count` / `signature` 在点赞接口里被裁掉，恒为 0 / 空 |
| `statistics.*` | 点赞 / 评论 / 转发 / 收藏数；关注来源用「总获赞」填 `digg` |
| `hashtags` | 文案里的 `#话题`，与 `keywords` 分开存放 |
| `category` | 一级分类，四选一 |
| `subcategory` | 二级品类；非选品类统一 `非选品` |
| `category_reason` | 命中了哪些词，可解释 |
| `content_type` | 内容类型（12 种 = 11 类目 + 兜底的「待整理」），见上面「内容类型」一节 |
| `content_type_reason` | 命中了哪些类型词，可解释 |
| `keywords` | 3–8 个业务关键词（已剔除话题词与停用词） |
| `captured_at` | **首次**抓到这条的时间（增量更新时保持不变） |

去重键是 `source + ':' + id`。重复抓不产生重复行：
`classify` 默认把新数据合并进已有目录，同键只更新内容、保留首次抓取时间；
加 `--rebuild` 则完全重建。

## 分类口径

判定用的文本 = 视频文案 + 作者昵称 + 作者简介（工厂号发的短视频同样有选品价值）。

| 分类 | 判据 |
| --- | --- |
| **选品候选** | 具体商品词 **且** 供货/价格/销量/利润线索（工厂、批发、货源、拿货、报价、佣金、贴牌、代发、爆款、销量、利润、进货 等） |
| **竞品对标** | 带货信号（橱窗、店铺、链接、同款、品牌、下单、购买 等） **且** 具体商品词或品牌名 |
| **内容素材** | 可复用的钩子/脚本/教程/模板/工具（教程、教学、如何、三步、技巧、模板、剪辑、脚本、避坑、AI、工具、提示词、拆解 等） |
| **灵感待定** | 以上都不命中 |

判定优先级：选品候选 → 竞品对标 → 内容素材 → 灵感待定。
所以「工厂 + 收纳箱」算选品候选，「收纳箱 + 橱窗链接」算竞品对标，
「收纳箱 + 三步教程」算内容素材。

二级品类（只对选品候选 / 竞品对标生效，其余统一 `非选品`）：
`家居收纳`、`户外露营`、`潮玩手办`、`宠物用品`、`美妆个护`、`3C配件`、
`厨房小物`、`服饰配件`、`母婴`、`健身器材`、`智能硬件`、`其他品类`。

每条记录都写清命中了哪些词，例如：

```
category_reason: 命中商品词「收纳箱」；命中供货/价格线索「工厂、批发」
```

关键词抽取：先从文案里剥掉 `#话题`，再用业务词库匹配；
词库命中优先，不够 3 个时才用文案切片兜底（按中英文分词切，避免「I搭」这种碎片）。

## 内容类型（content_type）

业务四分类是给**选品**用的，拿来看收藏不合适——收藏里大量是摄影美学、音乐、
情绪文案、财经时政，硬塞进「内容素材」等于没分。
所以另加一套 `content_type`，对**所有来源**都算，词表在 `src/lexicon.mjs`，
**新增品类 / 类型只改这一个文件**。

一共 12 种（11 个类目 + 兜底的「待整理」），其中「运营与增长」是后来补上的——
私域 / 引流 / 获客 / 涨粉 / 矩阵这类内容在跨境 DTC + 私域运营这类业务里高频且高价值，
原先挤在「创作与剪辑」里，等于没分。分类口径的修正过程见
`docs/spec-003-content-type-fix.md`。

| content_type | 强判据（关键词 / 话题） | 弱信号（只兜底，不抢占） |
| --- | --- | --- |
| **AI 与编程** | AI、人工智能、openclaw、clawdbot、开源、GitHub、Claude、Codex、DeepSeek、Gemini、MCP、Skills、编程、开发、代码、程序员、提示词、大模型、Agent、智能体、网站推荐、工具推荐、软件 | 科技、黑科技、赛博、工具、算法 |
| **选品与电商** | 电商、跨境电商、爆款、货源、工厂、批发、代发、贴牌、佣金、利润、进货、带货、选品、跨境、店铺、橱窗、外贸、外贸赚钱、独立站运营 | 进货渠道、货源渠道 |
| **运营与增长** | 私域、私域运营、私域流量、做私域、引流、获客、精准获客、拓客、打粉、涨粉、起号、矩阵、矩阵IP、矩阵号、IP隔离、个人IP、从0到1做账号、抖音运营、短视频运营、新媒体运营、账号运营、直播运营、私域收款、封号、封设备、五清、违规风险、抖音风控、内容变现、粉丝增长、推流机制、运营、账号、选题、自媒体 | 流量、变现、短视频、账号定位 |
| **设计与视觉** | 摄影、风光、中式美学、视觉、视觉中国、绘画、国画、水彩、画画、手绘、油画、素描、书法、插画、色彩、设计、排版、字体、修图、出片、构图、镜头、相机、拍照 | 美学 |
| **创作与剪辑** | 剪辑、混剪、转场、特效、字幕、配音、脚本、拍摄、运镜、文案、封面、标题、影视解说、口播、剪映 | 教程、实操、手把手、保姆级、攻略、玩法、拆解、干货分享、知识分享、教学、避坑、模板、干货、合集 |
| **音乐与才艺** | 钢琴、乐器、唢呐、唱歌、翻唱、清唱、音乐、舞蹈、演奏、合唱、歌曲、英文歌、MV、吉他、二胡、古筝、鼓、声乐、才艺、说唱 | 演出 |
| **财经与时政** | 财经、经济、宏观、一号文件、十五五、大国重器、公务员、反腐、三农、政策、投资、股票、炒股、基金、理财、楼市、房价、黄金、比特币、银行、股价、股息、股市、银行股、红利股 | 钱、美国、国际 |
| **健康与身体** | 抗衰老、抗炎、胰岛素、糖尿病、减肥、减脂、健身、睡眠、营养、医生、疾病、养生、康复、体态、骨盆前倾、骨盆、体态纠正 | 健康 |
| **家庭与生活** | 育儿、带娃、亲子、夫妻、结婚、婚姻、孩子、家长、妈妈、爸爸、宝妈、家常、vlog、旅行、旅游、美食、做饭、宠物 | 日常记录、猫、狗、游戏、生活、日常 |
| **情绪与治愈** | 正能量、治愈、泪目、感动、祝愿、祝福、温柔、释怀、疗愈、emo、情绪价值、陪伴、感恩、青春、少年、童年、回忆、乡愁 | 情绪 |
| **认知与成长** | 认知、认知觉醒、成长思维、思维模型、学习、学习方法、自律、成长、个人成长、习惯、复盘、效率、目标、格局、表达、沟通、人性、天道、哲理、人生感悟、励志、激励、精神氮泵、底层逻辑 | 知识、方法、案例、经验、原则、逻辑、教育、规划、规律、思维 |
| **待整理** | 以上都不命中 | |

规则：

- 判据同时看 `desc`、`hashtags`、`keywords`，不只是文案。
- 多类命中时**按上表顺序取第一个**（更具体的优先），但所有命中词都写进
  `content_type_reason`，方便人工核对。
- 强判据词（`terms`）优先于弱信号词（`signals`）：只有强词命中才算这一类，
  弱信号只用来兜底，避免「科技 / 工具 / 算法」这类泛词乱抢。
- **上表顺序就是词表顺序**：具体题材（财经 / 健康 / 音乐…）排在前面，
  泛类「认知与成长」靠后，「待整理」永远兜底排最后。
- **通用格式词只兜底不抢占**。「教学 / 干货分享 / 拆解 / 知识分享 / 教程 /
  攻略 / 玩法」这类描述形式的话，被降级成弱信号——所以
  「最好的骨盆前倾修复教学」归「健康与身体」而不是「创作与剪辑」。
- **单字判据已收紧**。「画」会命中「动画」，所以换成「绘画 / 画画 / 手绘 / 油画 /
  素描」；「猫 / 狗 / 生活 / 日常」降级成弱信号，不再抢 meme 和泛生活文案。
- 原来的业务字段 `category` **原样保留**，它是副标签；关键词抽取逻辑也没动。

### 样例数据的分布

分类修过一次（`docs/spec-003-content-type-fix.md`）。下面是样例数据在
**修正后**口径下的分布：

| 内容类型 | 条数 | 占比 |
| --- | --- | --- |
| AI 与编程 | **10** | 18.9% |
| 选品与电商 | **7** | 13.2% |
| 运营与增长 | **6** | 11.3% |
| 创作与剪辑 | **6** | 11.3% |
| 设计与视觉 | **5** | 9.4% |
| 音乐与才艺 | **3** | 5.7% |
| 财经与时政 | **3** | 5.7% |
| 健康与身体 | **3** | 5.7% |
| 家庭与生活 | **3** | 5.7% |
| 待整理 | **3** | 5.7% |
| 情绪与治愈 | **2** | 3.8% |
| 认知与成长 | **2** | 3.8% |
| **合计** | **53** | 100% |

样例数据刻意做得分散（12 个类目全覆盖），方便看清每一类的判定效果。

修正前后的差别，反映的是**分类规则**的变化，与具体数据集无关：

| 内容类型 | 修正前 | 修正后 | 变化 |
| --- | --- | --- | --- |
| 创作与剪辑 | 大幅偏高 | 大幅回落 | **−** |
| 认知与成长 | 偏高 | 回落 | − |
| 财经与时政 | 偏低 | 上升 | **+** |
| 家庭与生活 | 偏低 | 上升 | + |
| 情绪与治愈 | 偏低 | 上升 | + |
| 运营与增长 | — | 单列一类 | **新增** |

最大的两笔变化都来自根因修复：「创作与剪辑」里有一批其实是私域 / 引流 /
涨粉这类运营内容，被通用格式词「教学 / 干货分享 / 拆解 / 教程」劫持了——
降级成弱信号之后，这批内容各归各家，「创作与剪辑」只留下真正的剪辑手艺，
运营内容单独进了「运营与增长」。

随时看最新分布：

```powershell
node src/cli.mjs collect
```

## 已知限制

- **收藏管理台只读 `data/catalog.jsonl`**。改了收藏本身（改类 / 加标签）不会回写目录，
  人工改动单独存在 `data/collection-manual.json`；要重新抓的话，
  跑完 `pull` + `classify` 后人工覆盖照样生效（按 id 匹配）。
- **`content_type` 是规则匹配，不是模型判断**。新题材要往 `src/lexicon.mjs` 的
  `CONTENT_TYPES` 里加词；每加一个类型，看板的下拉和统计会自动跟上。
- **通用格式词只兜底，不参与抢占**。「教学 / 干货分享 / 拆解 / 知识分享 / 教程 /
  攻略 / 玩法」这类描述形式的话已经降级成弱信号——所以
  「银行股能当养老股吗（拆解银行业商业模式）」归财经而不是创作剪辑。
  代价是：只命中弱信号的记录会落到表序靠前的那一类，少量旅行 / 生活类内容
  仍会经「封面 / 攻略」落到 `创作与剪辑`，人工复核时留意一下。
- **词表是人写的，加词就有副作用**。单字判据会误伤（「画」命中「动画」，
  所以换成了「绘画 / 画画 / 手绘 / 油画 / 素描」；「猫 / 狗 / 生活 / 日常」
  降级成弱信号）。改完词表最好重跑一遍 `node src/cli.mjs collect`，
  看一眼收藏库的分布有没有漂。
- **类目顺序本身就是规则的一部分**。改动 `CONTENT_TYPES` 的顺序会直接改变
  分类结果；具体题材排在前面，「认知与成长」这种泛类靠后，
  「待整理」永远兜底排最后。
- **封面是会过期的 CDN 签名链接**，看板里的封面图可能裂图（裂了会显示「无封面」）；
  点「打开抖音」进原页面看是准的。
- **看板是单机单进程**，没有账号体系、没有并发写锁。别同时开两个窗口狂点。
- **收藏依赖官方开放平台 CLI，凭证当天有效**。
  隔天再跑 `pull --source collect` 会失败，需要 `douyin-open-cli auth login` 重新扫码。
  收藏和点赞是两套不同的数据，不能互相替代。
- **点赞 / 关注依赖浏览器桥接**。Chrome 关掉、扩展没连、抖音登录态过期，
  这两个来源就抓不了（错误会记进 `data/raw/errors.log`，不会崩掉整轮）。
- **翻页从头开始**。抖音这两个接口没有增量游标可续，
  每次 `pull` 都从第一页重抓，靠 `source:id` 去重。
- **`duration_ms` 在收藏来源恒为 0**，官方 CLI 的收藏接口不返回时长。
- **点赞来源的作者信息被接口裁剪**：`follower_count` 恒 0、`signature` 恒空。
  关注来源这两个字段是全的。
- **`cover` 是带签名的 CDN 临时链接**，会过期。`url`（`douyin.com/video/...`）才是永久的，
  要看图就重新抓一次，或者直接从 `url` 进页面看。
- **关键词是词库 + 切片启发式**，没有中文分词器。
  长句切出来的片段偶尔会有点生硬（`种颠覆认`），业务词命中优先，所以常用词基本准。
- **分类是规则匹配，不是模型判断**。新词（比如某个小众品类）需要往
  `src/lexicon.mjs` 里补。
- **`node:sqlite` 在 Node 22 上还是实验特性**，运行时会打一行 ExperimentalWarning，
  功能正常。当前环境 Node v22.23.2 可用。
- **`node:sqlite` 装不上时会自动退路**：`data/catalog.db` 改成写
  `data/catalog-index.json`（同样带来源/分类/品类/关键词倒排），
  不会硬凑一个坏掉的 SQLite 文件。

## 安全

- 从不读取 Chrome 的 Cookies 数据库，也从不把 cookie / token 落盘。
- 浏览器桥接自带会话，请求在页面上下文里用 `credentials: 'include'` 发出。
- `.gitignore` 挡住了 `data/raw/`，原始响应和错误日志都不会进仓库。
- 收藏管理台**只监听 `127.0.0.1`**，写接口只接受本机来源，不对外网暴露。
- `data/collection-manual.json` 只在本机，里面只有分类、标签、备注这类笔记，
  **没有** cookie / token。
- 仓库里没有任何凭证、二维码或 token。

## 隐私

这个工具会碰到两类个人信息，这里说清楚它怎么处理：

- **不落盘任何凭证。** cookie / token / sessionid / msToken / a_bogus 一律不写盘、
  不进日志、不进版本库。浏览器桥接在页面上下文里发请求，会话由桥接自己带。
- **第三方 `sec_uid` 不入库。** `sec_uid` 是抖音用来直接定位到某个人的标识，
  归一化落库时一律置空（见 `src/normalize.mjs`）。关注来源的账号主页链接
  也不再带 `sec_uid`。
- **公开简介默认保留。** `author.signature` 是创作者自己公开发布的内容，
  默认保留在目录里；如果不想留，设 `DOUYIN_STRIP_SIGNATURE=1` 置空。
- **本仓库不含任何真实抓取数据。** `data/sample/` 下是人工合成的占位数据，
  作者字段全是 `sample_user_001` / `示例作者01` 这类占位符。
- **账号信息靠环境变量提供，不写死在代码里。** 仓库里没有任何人的
  uid / sec_uid / 昵称。

抓下来的内容归你，但**发布之前请自己确认**：抓取与使用要遵守平台条款，
  二次分发他人内容也有版权与肖像权问题。默认只在 `127.0.0.1` 本机使用，
  不对外提供服务。

## 配置

账号信息**全部走环境变量**，仓库里不写死任何人的账号。

| 变量 | 必需 | 用途 |
| --- | --- | --- |
| `DOUYIN_SEC_UID` | 是 | 抓取用的 `sec_user_id`（点赞 / 关注来源） |
| `DOUYIN_UID` | 否 | 仅用于展示 |
| `DOUYIN_NICKNAME` | 否 | 仅用于展示 |
| `DOUYIN_STRIP_SIGNATURE` | 否 | 设为 `1` 时落库置空作者简介 |

PowerShell 里配一次，当前会话有效：

```powershell
$env:DOUYIN_SEC_UID = "<your-sec-uid>"
$env:DOUYIN_UID = "<your-uid>"
$env:DOUYIN_NICKNAME = "<your-nickname>"
```

想长期生效就写进用户级环境变量（`[Environment]::SetEnvironmentVariable(...)`）
或你的 shell 配置文件。`sec_uid` 可以在抖音网页版的个人主页 URL 里拿到，
或者用抖音开放平台 CLI 获取。

没配 `DOUYIN_SEC_UID` 时，`pull`（点赞 / 关注）和 `doctor` 会给出明确提示：

```
未配置 DOUYIN_SEC_UID：请设置环境变量（见 README「配置」），或用抖音开放平台 CLI 获取。
```

其余可选变量：

| 变量 | 默认值 |
| --- | --- |
| `OPENCLI_ENTRY` | `C:/nvm4w/nodejs/node_modules/@jackwener/opencli/dist/src/main.js` |
| `OPENCLI_SESSION` | `dy` |
| `DOUYIN_OPEN_CLI` | `%LOCALAPPDATA%\douyin-open-cli\bin\douyin-open-cli.exe` |
| `PORT` | `8787`（收藏管理台端口，`--port` 也能覆盖） |

## 数据说明

**这个仓库不含任何真实抓取数据，也没有任何凭证。**

| 文件 | 内容 | 是否进版本库 |
| --- | --- | --- |
| `data/sample/catalog.sample.jsonl` | 人工合成的样例数据（53 条，覆盖 like / follow / collect） | ✅ 是 |
| `data/sample/README.md` | 样例数据说明 | ✅ 是 |
| `data/catalog.jsonl` | 你本机抓的统一目录，一行一条 JSON | ❌ 否（`.gitignore`） |
| `data/catalog.db` | SQLite 可查表 + 关键词倒排 + 全文检索 | ❌ 否 |
| `data/summary.md` | 人看的统计 | ❌ 否 |
| `data/collection-manual.json` | 收藏的人工改动（改类 / 标签 / 星标 / 备注） | ❌ 否 |
| `data/raw/*.jsonl` | 原始响应，一行一页 | ❌ 否 |

样例数据由人工构造，用来让没有抖音账号的人 clone 下来就能跑通全链路：

```powershell
node src/cli.mjs selftest --sample
node src/cli.mjs serve --sample
```

`--sample` 只切换数据源，不改变其他行为；不带这个参数时仍然读本机的
`data/catalog.jsonl`，和之前的用法完全一致。

想真正抓到自己的数据，需要自己准备账号和登录态（见「前置条件」），
并自行遵守平台条款与相关法律法规。
