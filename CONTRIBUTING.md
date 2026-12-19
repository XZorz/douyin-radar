# 贡献指南

感谢你愿意参与。这个项目是纯 Node 实现、零第三方依赖的小工具，
改动都很轻量，欢迎提 issue 和 PR。

## 环境要求

- **Node.js 18 或 20**（CI 在这两个版本上跑；更高版本也一般可用）。
- 想真正抓取数据的话还需要：Chrome + OpenCLI 扩展 + 抖音开放平台 CLI，
  见 README「前置条件」。**只是跑测试 / 看样例的话不需要这些。**

不需要 `npm install`——本项目零第三方依赖，clone 下来直接跑。

## 三步跑起来

```powershell
# 1) 用仓库自带的合成样例跑一遍自检（不需要任何账号）
node src/cli.mjs selftest --sample

# 2) 起管理台看样例数据
node src/cli.mjs serve --sample

# 3) 浏览器打开 http://127.0.0.1:8787
```

`selftest --sample` 会自己起一个临时实例（8899 端口），把管理台的全链路
（读数据 → 写人工覆盖 → 回读 → 删除）跑一遍，**41 条断言全过**才算通。

## 跑测试

```powershell
node src/cli.mjs selftest --sample   # 用合成样例（CI 跑的就是这个）
node src/cli.mjs selftest            # 用本机 data/catalog.jsonl（需要先 pull + classify）
```

改完代码至少跑一次 `selftest --sample`，它不需要任何外部依赖。

注意 `selftest` 会临时备份并改写 `data/collection-manual.json`
（`--sample` 模式下改写临时目录里的副本），跑完自动还原。

## 怎么贡献分类词表

分类口径全在 `src/lexicon.mjs` 一个文件里，**新增类目 / 类型只改这一个文件**。

词表分三层：

| 位置 | 内容 | 说明 |
| --- | --- | --- |
| `CATEGORY_TERMS` | 12 个二级品类词 | 选品口径用 |
| `CONTENT_TYPES` | 11 个内容类型 + `signals` 弱信号 | 看板分类用 |
| `SUPPLY_TERMS` / `SELLING_TERMS` / `CONTENT_TERMS` | 供货 / 带货 / 内容信号词 | 业务四分类用 |

加词的几条规矩（都是踩过坑总结的）：

1. **别加单字。**「画」会命中「动画」，所以词表里是「绘画 / 画画 / 手绘 / 油画 /
   素描」。「猫 / 狗 / 生活 / 日常」这种泛词只当**弱信号**，不参与抢占。
2. **描述形式的词只兜底。**「教学 / 干货分享 / 拆解 / 知识分享 / 教程 / 攻略 /
   玩法」这类词属于**弱信号**——它们只表示「这是一条教程」，不表示题材。
   放在强判据里会劫持别的类目（财经、健康、音乐都曾被「教学」抢走）。
3. **纯拉丁词按词边界匹配。**「AI」不能命中「email」，所以匹配器用
   `(?<![a-z0-9])ai(?![a-z0-9])` 这种形式。「Remotion」也不会被切出「emo」。
4. **类目顺序就是规则的一部分。** `CONTENT_TYPES` 数组的顺序 = 优先级：
   多类同时命中时取**词表顺序里第一个命中的**。具体题材排在前面，
   泛类「认知与成长」靠后，「待整理」永远兜底排最后。改动顺序会直接改变分类结果。
5. **新词先想清楚是不是泛词。** 加之前先问：这个词出现在别的题材里吗？
   会的话就该放弱信号，或者干脆别加。

加完词之后跑一遍：

```powershell
node src/cli.mjs selftest --sample
node src/cli.mjs collect        # 看一眼收藏库的分布有没有漂
```

`selftest` 里有 12 个类目都要能被统计到、`运营与增长` 可写可回读可删除等断言，
词表改坏了会直接挂。

## 提交规范

- 一个 PR 只做一件事，改动范围小一点好 review。
- 改了 `src/lexicon.mjs` 的，请在 PR 描述里贴一下改前改后的分布对比。
- 改了 `src/` 下的代码，请附上 `node src/cli.mjs selftest --sample` 的输出。
- 别提交 `data/catalog.jsonl`、`data/catalog.db`、`data/raw/` 这些本机产物，
  它们已经在 `.gitignore` 里了。
- **别在任何地方贴 cookie / token / 账号 uid / sec_uid**，包括 issue 和 PR 描述。
  账号信息通过环境变量提供（见 README「配置」）。

## 隐私红线

这个项目会碰第三方创作者的信息，贡献时请守住这几条：

- **不提交真实抓取数据。** 需要样例数据就造合成数据（占位符 + 中性文案），
  参考 `data/sample/`。
- **不提交任何凭证。** cookie / token / sessionid / msToken / a_bogus 一律不进仓库。
- **`sec_uid` 不落库。** 它是能直接定位到人的标识，归一化时已经置空，
  新增代码不要把它写回去。
- **不写死别人的账号信息。** 账号一律走 `DOUYIN_SEC_UID` / `DOUYIN_UID` /
  `DOUYIN_NICKNAME` 环境变量。

