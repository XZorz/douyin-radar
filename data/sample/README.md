# 合成样例数据

`catalog.sample.jsonl` 是**人工合成的假数据**，不是任何真实抓取结果，
不含任何真实用户信息：作者的 `sec_uid` 一律为空、`uid` / `nickname` 是
`sample_user_001` / `示例作者01` 这类占位符、`signature` 为空、
链接指向 `https://www.douyin.com/video/sample_0001` 这类不可解析的占位地址。

用途是让没有抖音账号的人 clone 下来就能跑通全链路：

```powershell
node src/cli.mjs selftest --sample
node src/cli.mjs serve --sample
```

`--sample` 会把数据源切到这份样例，不读你本机的 `data/catalog.jsonl`，
也不会写入你本机的人工覆盖文件。

样例共 53 条，覆盖 `like` / `follow` / `collect` 三个来源，
字段结构与真实 catalog 完全一致，并已按 `src/classify.mjs` 的规则填好
`category` / `content_type` 等分类字段。

