// 统一入口：node src/cli.mjs pull|classify|summary|collect|serve|selftest|all|doctor
import fs from 'node:fs';
import path from 'node:path';
import { doctor } from './bridge.mjs';
import { classifyAll } from './classify.mjs';
import { buildAll, mergeCatalog, readCatalog, writeCatalog, writeDb, writeSummary } from './build-index.mjs';
import { computeStats, loadCollection } from './collection.mjs';
import { dedupe, normalizePages } from './normalize.mjs';
import { pullers, readRaw, writeRaw } from './pull.mjs';
import {
  MISSING_SEC_UID_MESSAGE,
  RAW_DIR,
  SAMPLE_CATALOG_PATH,
  SAMPLE_MANUAL_PATH,
  SEC_UID,
  clampSleep,
} from './paths.mjs';
import { startServer } from './serve.mjs';

const SOURCES = ['like', 'follow', 'collect'];

const parseArgs = (argv) => {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) args[key] = true;
      else {
        args[key] = next;
        i += 1;
      }
    } else {
      args._.push(a);
    }
  }
  return args;
};

const countErrors = () => {
  const file = path.join(RAW_DIR, 'errors.log');
  if (!fs.existsSync(file)) return 0;
  return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).length;
};

const resolveSources = (raw) => {
  if (!raw || raw === true) return [...SOURCES];
  const list = String(raw).split(',').map((s) => s.trim()).filter(Boolean);
  const bad = list.filter((s) => !SOURCES.includes(s));
  if (bad.length) throw new Error(`未知来源: ${bad.join(', ')}（可选 ${SOURCES.join('/')} 或 all）`);
  return list;
};

// --sample：把数据源切到仓库自带的合成样例。
// 用环境变量而不是模块常量，是因为读取方（build-index / manual-store）都在调用时才取路径。
const applySampleMode = () => {
  process.env.DOUYIN_CATALOG_PATH = SAMPLE_CATALOG_PATH;
  process.env.DOUYIN_MANUAL_PATH = SAMPLE_MANUAL_PATH;
};

async function cmdPull(args) {
  const sources = resolveSources(args.source);
  const maxPages = Number(args['max-pages'] || 100);
  const sleepMs = clampSleep(Number(args['sleep-ms'] || 1100));

  // 点赞 / 关注要靠 sec_user_id，没配置就早点说清楚，别等一串 403。
  if ((sources.includes('like') || sources.includes('follow')) && !SEC_UID) {
    throw new Error(MISSING_SEC_UID_MESSAGE);
  }

  const health = doctor();
  console.log(`opencli doctor: ${health.ok ? 'OK' : 'FAIL'}`);
  if (!health.ok && (sources.includes('like') || sources.includes('follow'))) {
    console.log(health.output);
    throw new Error('浏览器桥接不可用，点赞/关注抓取无法进行（收藏走官方 CLI，不受影响）');
  }

  const totals = {};
  for (const source of sources) {
    console.log(`\n=== 抓取 ${source} ===`);
    const pages = await pullers[source]({
      maxPages,
      sleepMs,
      onProgress: (m) => console.log(`  ${m}`),
    });
    const file = writeRaw(source, pages);
    const items = pages.reduce((n, p) => {
      const r = p.response || {};
      if (source === 'like') return n + (r.aweme_list?.length || 0);
      if (source === 'follow') return n + (r.followings?.length || 0);
      return n + (r.Items?.length || 0);
    }, 0);
    totals[source] = { pages: pages.length, items };
    console.log(`  -> ${pages.length} 页 / ${items} 条，原始数据写入 ${file}`);
  }

  console.log('\n抓取完成:', JSON.stringify(totals));
  return totals;
}

function cmdClassify(args) {
  const records = [];
  for (const source of SOURCES) {
    const pages = readRaw(source);
    if (!pages.length) {
      console.log(`[${source}] 没有原始数据，跳过（先跑 pull）`);
      continue;
    }
    const normalized = normalizePages(source, pages);
    console.log(`[${source}] ${pages.length} 页 -> ${normalized.length} 条原始记录`);
    records.push(...normalized);
  }

  const unique = dedupe(records);
  const classified = classifyAll(unique);

  const existing = readCatalog();
  const merged = args.rebuild
    ? classified
    : mergeCatalog(existing, classified);

  const artifacts = buildAll(merged, { errors: countErrors() });
  console.log(`\n目录共 ${merged.length} 条（本次新增/更新 ${classified.length} 条，历史 ${existing.length} 条）`);
  console.log('产物:', JSON.stringify(artifacts, null, 2));
  return merged;
}

function cmdSummary() {
  const records = readCatalog();
  if (!records.length) {
    console.log('目录为空，先跑 node src/cli.mjs pull && node src/cli.mjs classify');
    return [];
  }
  const artifacts = {
    db: writeDb(records),
    summary: writeSummary(records, { errors: countErrors() }),
  };
  console.log('产物:', JSON.stringify(artifacts, null, 2));
  return records;
}

// 只看收藏：按 content_type 出统计，不碰业务四分类。
function cmdCollect() {
  const { items, meta } = loadCollection();
  if (!items.length) {
    console.log('收藏为空，先跑 node src/cli.mjs pull --source collect && node src/cli.mjs classify');
    return [];
  }

  const stats = computeStats(items);
  const total = stats.total || 1;

  console.log(`\n收藏 ${stats.total} 条（上次拉取 ${meta.last_pulled_at || '未知'}）`);
  console.log(`已处理 ${stats.done} / ${stats.total}　★ ${stats.starred}　人工归类 ${stats.manual}　带标签 ${stats.tagged}　有备注 ${stats.noted}\n`);
  console.log('内容类型分布：');
  for (const row of stats.by_type) {
    const pct = ((row.count / total) * 100).toFixed(1).padStart(5);
    const bar = '█'.repeat(Math.max(1, Math.round((row.count / total) * 40)));
    console.log(`  ${row.name.padEnd(6, '　')} ${String(row.count).padStart(4)}  ${pct}%  ${bar}`);
  }

  console.log('\n业务副分类：');
  const byCategory = [...items.reduce(
    (m, i) => m.set(i.category || '-', (m.get(i.category || '-') || 0) + 1),
    new Map(),
  )].sort((a, b) => b[1] - a[1]);
  for (const [name, count] of byCategory) {
    console.log(`  ${name}：${count}`);
  }
  return items;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0] || 'help';

  if (cmd === 'pull') return await cmdPull(args);
  if (cmd === 'classify') return cmdClassify(args);
  if (cmd === 'summary') return cmdSummary();
  if (cmd === 'collect') return cmdCollect();
  if (cmd === 'serve') {
    if (args.sample) applySampleMode();
    return startServer(args.port ? Number(args.port) : undefined);
  }
  if (cmd === 'selftest') {
    if (args.sample) applySampleMode();
    // 自检模块自己跑（顶层 await），import 完就有结果了。
    await import('./selftest.mjs');
    return null;
  }
  if (cmd === 'all') {
    await cmdPull(args);
    return cmdClassify(args);
  }
  if (cmd === 'doctor') {
    const health = doctor();
    console.log(health.output);
    console.log('');
    console.log('账号配置：');
    console.log(`  DOUYIN_SEC_UID    ${SEC_UID ? '已配置' : '未配置（抓取点赞 / 关注必需）'}`);
    console.log(`  DOUYIN_UID        ${process.env.DOUYIN_UID ? '已配置' : '未配置（可选，仅用于展示）'}`);
    console.log(`  DOUYIN_NICKNAME   ${process.env.DOUYIN_NICKNAME ? '已配置' : '未配置（可选，仅用于展示）'}`);
    if (!SEC_UID) console.log(`  → ${MISSING_SEC_UID_MESSAGE}`);
    return health;
  }

  console.log(`用法:
  node src/cli.mjs pull [--source like|follow|collect|all] [--max-pages N] [--sleep-ms N]
  node src/cli.mjs classify [--rebuild]
  node src/cli.mjs summary
  node src/cli.mjs collect          # 只看收藏的 content_type 统计
  node src/cli.mjs serve [--port N] # 起收藏管理台（默认 8787，PORT 环境变量可覆盖）
  node src/cli.mjs serve --sample  # 用仓库自带的合成样例数据起服务
  node src/cli.mjs selftest        # 自检：起临时实例把管理台全链路跑一遍
  node src/cli.mjs selftest --sample # 自检：改用合成样例数据
  node src/cli.mjs all      # pull + classify
  node src/cli.mjs doctor   # 检查浏览器桥接`);
  return null;
}

main().catch((e) => {
  console.error(`\n失败: ${e.message}`);
  process.exitCode = 1;
});

export { cmdPull, cmdClassify, cmdSummary, cmdCollect, parseArgs };
