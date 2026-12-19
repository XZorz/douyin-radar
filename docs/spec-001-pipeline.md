# Spec 001 · 抖音点赞/关注 抓取与归类管线

## 背景

使用者做的是跨境独立站电商，主线是
**选品 → 竞品调研 → 网站建设**。抖音是日常看品、找对标、存素材的地方，
但点赞和关注散落在 App 里，没法回流到工作流。

目标：把抖音账号（uid `<your-uid>`，sec_uid `<your-sec-uid>`，见 README「配置」）
的**点赞过的视频**和**关注的账号**自动抓下来，落成一张可查询、可增量更新的目录，
并按业务口径自动打上分类。

## 已验证的环境事实（不要重新摸索，直接用）

### 1. 浏览器桥接（抓取通道）

OpenCLI 已安装，Chrome 扩展已连接，daemon 在 19825 端口。

- 入口：`C:\nvm4w\nodejs\node_modules\@jackwener\opencli\dist\src\main.js`
- **必须用 `node <entry>` 直接调用，并用 `child_process.spawnSync` 的 argv 数组传参。**
  不要走 `opencli.cmd`（cmd.exe 会把 URL 里的 `&` 当成命令分隔符，脚本会被截断）。
- 健康检查：`node <entry> doctor`，应报 `Extension: connected`。
- 浏览器会话名：`dy`（已绑定在 douyin.com 标签页上）。
- 页面执行 JS：`node <entry> browser dy eval "<js>"`，stdout 是执行结果。
  JS 里含 `&` 时用 `String.fromCharCode(38)` 拼参数，避开 shell 解析。
- 永远不要去读 Chrome 的 Cookies 数据库，也不要把 cookie 落盘。桥接已经带上了会话。

### 2. 两个已跑通的数据接口

在页面上下文里 `fetch(..., { credentials: 'include' })` **不需要 a_bogus 签名**
（页面自己的请求层会补），实测 `status_code: 0`。

**点赞（喜欢）列表**

```
GET https://www.douyin.com/aweme/v1/web/aweme/favorite/
  ?device_platform=webapp&aid=6383&channel=channel_pc_web
  &sec_user_id=<your-sec-uid>
  &count=20&max_cursor=0&min_cursor=0
```

响应：`aweme_list[]`、`has_more`、`max_cursor`、`min_cursor`。
翻页方式：把上一轮的 `max_cursor` 作为下一轮的 `max_cursor`（`min_cursor` 保持 0）。
实测第 1 页 20 条、第 2 页 20 条，`has_more` 仍为 1。

**关注列表**

```
GET https://www.douyin.com/aweme/v1/web/user/following/list/
  ?device_platform=webapp&aid=6383&channel=channel_pc_web
  &sec_user_id=<your-sec-uid>
  &count=30&max_time=0&min_time=0
```

响应：`followings[]`、`has_more`、`max_time`、`min_time`、`offset`。
翻页方式：把上一轮的 `min_time` 作为下一轮的 `max_time`。

### 3. 收藏列表走官方 CLI（和上面两个是不同的数据）

抖音官方开放平台 CLI `douyin-open-cli` v1.0.12 已装在
`%LOCALAPPDATA%\douyin-open-cli\bin\douyin-open-cli.exe`，已扫码登录，
凭证当天有效。它的 `user favorites` 走的是**收藏**接口，和上面的点赞列表不是一回事，
不要混为一谈。Skill 在 `~/.codex/skills/douyin-open-cli`。

调用方式：

```powershell
& "$env:LOCALAPPDATA\douyin-open-cli\bin\douyin-open-cli.exe" user favorites --count 30
```

返回 JSON，结构在 `data.data.Items[]`（`ItemInfo.BaseInfo.Desc` 是文案、
`StatisticsInfo` 是互动数、`ShareInfo.Url` 是链接），外层 `data.data.Cursor` / `HasMore` 供翻页。

本管线**必须**同时覆盖三个来源：`like`（点赞）、`follow`（关注）、`collect`（收藏）。

## 交付物

一个纯 Node（无第三方依赖）的小工具，跑在仓库根目录 `./douyin-radar`：

```
src/
  bridge.mjs        # 调 opencli 的能力层：execEval(js) + 健康检查
  pull.mjs          # 抓取三类来源 -> data/raw/*.jsonl
  normalize.mjs     # 原始响应 -> 统一目录记录
  classify.mjs      # 打分类 + 抽关键词
  build-index.mjs   # 生成 data/catalog.jsonl / data/catalog.db / data/summary.md
  cli.mjs           # 统一入口：node src/cli.mjs pull|classify|summary
docs/
  spec-001-pipeline.md
README.md
data/
  catalog.jsonl     # 统一目录，每行一条
  catalog.db        # SQLite，同一份数据的可查表
  summary.md        # 人看的统计
  raw/              # 原始响应（已 gitignore）
```

## 统一目录 schema（catalog.jsonl 每行）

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
  "keywords": ["工厂", "批发"],
  "captured_at": "2026-01-01T12:00:00+08:00"
}
```

`source` ∈ `like` / `follow` / `collect`；`type` ∈ `video` / `account`。
去重键：`source + ':' + id`。重复抓不产生重复行。

## 分类口径

一级分类，四类：

| 分类 | 判据 |
| --- | --- |
| 选品候选 | 出现具体商品 + 供货/价格/销量/利润线索（工厂、批发、货源、拿货、报价、佣金、贴牌、代发、爆款、销量、利润、进货） |
| 竞品对标 | 卖货/品牌方在发自己的商品（橱窗、店铺、链接、同款、品牌名 + 商品、下单、购买） |
| 内容素材 | 可复用的钩子/脚本/教程/模板/工具（教程、教学、如何、三步、技巧、模板、剪辑、脚本、避坑、AI、工具、提示词、拆解） |
| 灵感待定 | 以上都不命中 |

二级品类（供选品候选 / 竞品对标 用）：
`家居收纳`、`户外露营`、`潮玩手办`、`宠物用品`、`美妆个护`、`3C配件`、
`厨房小物`、`服饰配件`、`母婴`、`健身器材`、`智能硬件`、`其他品类`；
非选品类统一进 `非选品`。

规则要**可解释**：每条记录写清 `category_reason`（命中了哪些词）。
关键词抽取：从文案里抽取 3–8 个业务关键词（去掉平台 hashtag 词与停用词）。

## 硬性要求

1. **必须真跑通**，并把真实数字写进 README：抓了多少条点赞、多少个关注、
   多少条收藏，各分类多少条。不要只交付代码不运行。
2. 抓取要**限速**：每页之间 sleep 800–1500ms；`--max-pages` 可限制页数；
   `has_more` 为假即停。
3. 页面里的 `fetch` 调用要放在 `try/catch` 里，单页失败重试一次，仍失败则
   记录到 `data/raw/errors.log` 并继续下一页，不能整体崩掉。
4. **不要提交任何 cookie、token、二维码、凭证**。`.gitignore` 要挡住 `data/raw/`。
5. `README.md` 写清：前置条件（Chrome 开着、OpenCLI 扩展已连、抖音已登录）、
   怎么跑、schema 含义、分类口径、已知限制（收藏靠官方 CLI，凭证当天有效需重扫）。
6. 不要引入第三方依赖，用 Node 内置模块（`node:fs`、`node:child_process`、
   `node:sqlite` 若可用，否则用 `node:sqlite`/`sql.js` 之外的纯 JSON 方案并在 README 说明）。
   SQLite 不可用时，**不要硬凑**，改成写 JSONL + 一个索引 JSON，并在 README 写明。
7. 代码风格：ESM、`.mjs`、2 空格缩进、函数式为主、每个文件顶部一句话说明用途。

## 交付方式

在仓库根目录 `./douyin-radar` 里完成开发，跑通验证，`git add` + `git commit`
（本地 git 身份已配好），最后在回复里给出：

- 实际抓到的条数（按 source 分类）
- 分类分布统计
- 产物文件清单
- 已知限制

不要 push（没有远端）。

---

## 实现记录

### 落地情况

按本 spec 全部实现并跑通，纯 Node、零第三方依赖：

| 文件 | 职责 |
| --- | --- |
| `src/bridge.mjs` | opencli 桥接（`doctor` / `execEval`）+ 官方 CLI 封装 + 页面 fetch 模板 |
| `src/pull.mjs` | 三个来源的翻页抓取，写 `data/raw/*.jsonl`，失败重试一次再记 `errors.log` |
| `src/normalize.mjs` | 三种形状的原始响应 -> 统一目录记录，按 `source:id` 去重 |
| `src/classify.mjs` | 一级分类、二级品类、命中理由、业务关键词 |
| `src/lexicon.mjs` | 12 品类词表、供货/带货/内容信号词、通用商品词、停用词 |
| `src/build-index.mjs` | `catalog.jsonl` / `catalog.db`（SQLite + 关键词倒排 + FTS5 trigram）/ `summary.md` |
| `src/paths.mjs` | 路径、目标账号、限速区间 |
| `src/cli.mjs` | `pull` / `classify` / `summary` / `all` / `doctor` |

### 在仓库自带的合成样例数据上实测

下表的数字全部来自**仓库自带的合成样例数据**（`data/sample/catalog.sample.jsonl`），
不是任何真实抓取结果：

| 来源 | 条数 | 说明 |
| --- | --- | --- |
| like | 20 | 合成样例里的点赞来源条目 |
| follow | 14 | 合成样例里的关注来源条目（账号） |
| collect | 19 | 合成样例里的收藏来源条目 |

合计 **53** 条，去重后仍是 53 条（无重复）。

分类分布：

| 分类 | 条数 | like | follow | collect |
| --- | --- | --- | --- | --- |
| 内容素材 | 24 | 9 | 5 | 10 |
| 灵感待定 | 23 | 8 | 9 | 6 |
| 竞品对标 | 1 | 0 | 0 | 1 |
| 选品候选 | 5 | 3 | 0 | 2 |

### 实现过程中踩到的坑

1. **页面 fetch 的 URL 少了 `?`**：`buildFetchJs` 拼查询串时把 `?` 漏掉，
   请求变成 `.../favorite/&device_platform=webapp`，点赞接口回
   `403 Blocked by ArgusSecurityPlugin Uifid Not Found`，关注接口回
   `404 Unsupported path(Janus)`。两个报错都跟签名无关，纯粹是路径错了。
   现在用 `__AMP__` 占位 + `String.fromCharCode(38)` 在页面里还原 `&`。
2. **`node:sqlite` 每条 insert 都 fsync**：几千条写进库要等几十秒。
   包一层 `BEGIN` / `COMMIT` 后降到 1.6 秒。
3. **关键词兜底切片 O(n²)**：长文案能切出上千个 n-gram，
   再用 `Array.some` 去重直接卡死。改成 `Set` 去重 + 候选上限 240 + 按语种分段。
4. **词库撞 AI 黑话**：初版把「整理」「模型」「智能」「宝宝」「桌面」当商品词，
   于是「整理了几百条建议」「大模型」「AI 智能体」「某儿歌类账号」全被打成选品候选。
   已删掉这些泛用词，补了通用商品词层（家具/零食/农资/试剂…），
   二级品类落到「其他品类」。
5. **`厂家电话` 撞上 `家电`**：子串误伤。`家电` 换成 `小家电` / `家用电器`。
6. **`同款` 当强带货信号会误伤 AI 内容**：「某科技类账号同款数据仪表盘」这种
   不是在卖货。现在 `同款` 只在出现具体商品词时才算数；
   品牌词路径只认 `橱窗 / 小黄车 / 下单 / 购物车 / 旗舰店 / 专卖店 / 官方店 / 直播间`。

### 已知限制

- 收藏走官方 CLI，**凭证当天有效**，隔天要重新扫码。
- 点赞 / 关注走浏览器桥接，Chrome 和扩展必须在线。
- 这两个接口没有增量游标，每次 `pull` 都从第一页重抓，靠 `source:id` 去重。
- 收藏来源没有时长字段，`duration_ms` 恒 0。
- 点赞来源的作者字段被接口裁剪，`follower_count` 恒 0、`signature` 恒空。
- 关键词是词库 + 切片启发式，没有中文分词器，长句偶尔切出生硬片段。
- 分类是规则匹配，新增品类词要往 `src/lexicon.mjs` 里补。
- FTS5 用 trigram 分词器（中文子串可查），代价是查询词至少 3 个字。
