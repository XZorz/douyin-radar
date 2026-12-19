// 索引层：产出 data/catalog.jsonl（统一目录）、data/catalog.db（SQLite 可查表）、data/summary.md（人看的统计）。
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { CATALOG_PATH, DB_PATH, DATA_DIR, SUMMARY_PATH, catalogPath, nowIso } from './paths.mjs';
import { dedupKey } from './normalize.mjs';
import { CATEGORIES } from './classify.mjs';

export const readCatalog = () => {
  const file = catalogPath();
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
};

let sqliteModule = null;
const loadSqlite = () => {
  if (!sqliteModule) {
    sqliteModule = createRequire(import.meta.url)('node:sqlite');
  }
  return sqliteModule;
};

// 次级指纹：同一条作品在 id 变化前后仍能对上。
// 收藏来源的 id 曾经是「被抹平的 int64」，后改成全精度 id，
// 键会变；没有这个指纹，同一个作品会在目录里出现两行。
// 优先用文案；文案为空（纯图集）时退回封面的对象 key（去掉签名参数，CDN 域名会变）。
const coverObjectKey = (url) =>
  String(url || '').replace(/^https?:\/\/[^/]+/, '').split('?')[0];

const fingerprint = (record) => {
  const desc = record.desc || '';
  const tail = desc || coverObjectKey(record.cover);
  if (!tail) return '';
  return `${record.source}|${record.create_time || 0}|${tail}`;
};

// 增量合并：同键保留旧记录的首抓时间，其余字段用新数据覆盖。
export const mergeCatalog = (existing, incoming) => {
  const map = new Map();
  for (const r of existing) map.set(dedupKey(r), r);

  const byFingerprint = new Map();
  for (const r of existing) {
    const fp = fingerprint(r);
    if (!fp) continue;
    // 指纹重复说明这键不可信，直接弃用。
    byFingerprint.set(fp, byFingerprint.has(fp) ? null : r);
  }

  for (const r of incoming) {
    const key = dedupKey(r);
    const prev = map.get(key);
    if (prev) {
      map.set(key, { ...prev, ...r, captured_at: prev.captured_at || r.captured_at });
      continue;
    }
    const fp = fingerprint(r);
    const twin = fp ? byFingerprint.get(fp) : null;
    if (twin) {
      byFingerprint.delete(fp);
      map.delete(dedupKey(twin));
      map.set(key, { ...twin, ...r, captured_at: twin.captured_at || r.captured_at });
      continue;
    }
    map.set(key, r);
  }
  return [...map.values()];
};

export function writeCatalog(records) {
  fs.mkdirSync(path.dirname(CATALOG_PATH), { recursive: true });
  const body = records.map((r) => JSON.stringify(r)).join('\n');
  fs.writeFileSync(CATALOG_PATH, body ? `${body}\n` : '', 'utf8');
  return CATALOG_PATH;
}

const INDEX_PATH = path.join(DATA_DIR, 'catalog-index.json');

// node:sqlite 用不了时的退路：不硬凑 SQLite，改写一份 JSON 索引。
export const writeJsonIndex = (records) => {
  const group = (pick) => {
    const map = new Map();
    for (const r of records) {
      const k = pick(r) || '（空）';
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(dedupKey(r));
    }
    return Object.fromEntries([...map.entries()].sort((a, b) => b[1].length - a[1].length));
  };

  // 关键词倒排：一个关键词一个桶，方便「找所有提到工厂的内容」。
  const keywordBuckets = new Map();
  for (const r of records) {
    for (const kw of r.keywords || []) {
      if (!keywordBuckets.has(kw)) keywordBuckets.set(kw, []);
      keywordBuckets.get(kw).push(dedupKey(r));
    }
  }

  const index = {
    generated_at: nowIso(),
    total: records.length,
    note: 'node:sqlite 不可用，这是纯 JSON 退路索引；catalog.jsonl 仍是完整数据。',
    by_source: group((r) => r.source),
    by_category: group((r) => r.category),
    by_subcategory: group((r) => r.subcategory),
    by_content_type: group((r) => r.content_type),
    by_keyword: Object.fromEntries(
      [...keywordBuckets.entries()].sort((a, b) => b[1].length - a[1].length),
    ),
  };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(INDEX_PATH, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
  return INDEX_PATH;
};

const SCHEMA = `
CREATE TABLE catalog (
  key                TEXT PRIMARY KEY,
  id                 TEXT NOT NULL,
  source             TEXT NOT NULL,
  type               TEXT NOT NULL,
  desc               TEXT,
  create_time        INTEGER,
  duration_ms        INTEGER,
  author_nickname    TEXT,
  author_uid         TEXT,
  author_sec_uid     TEXT,
  author_followers   INTEGER,
  author_signature   TEXT,
  digg               INTEGER,
  comment            INTEGER,
  share              INTEGER,
  collect            INTEGER,
  url                TEXT,
  cover              TEXT,
  hashtags           TEXT,
  category           TEXT,
  subcategory        TEXT,
  category_reason    TEXT,
  content_type       TEXT,
  content_type_reason TEXT,
  keywords           TEXT,
  captured_at        TEXT
);
CREATE INDEX idx_catalog_source ON catalog(source);
CREATE INDEX idx_catalog_category ON catalog(category);
CREATE INDEX idx_catalog_subcategory ON catalog(subcategory);
CREATE INDEX idx_catalog_content_type ON catalog(content_type);
CREATE INDEX idx_catalog_author ON catalog(author_uid);

CREATE TABLE keyword_index (
  keyword     TEXT NOT NULL,
  key         TEXT NOT NULL,
  source      TEXT,
  category    TEXT,
  subcategory TEXT,
  PRIMARY KEY (keyword, key)
);
CREATE INDEX idx_keyword ON keyword_index(keyword);

CREATE TABLE meta (
  name  TEXT PRIMARY KEY,
  value TEXT
);
`;

const insertCatalog = `
INSERT INTO catalog (
  key, id, source, type, desc, create_time, duration_ms,
  author_nickname, author_uid, author_sec_uid, author_followers, author_signature,
  digg, comment, share, collect, url, cover, hashtags,
  category, subcategory, category_reason, content_type, content_type_reason,
  keywords, captured_at
) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(key) DO UPDATE SET
  desc=excluded.desc, create_time=excluded.create_time, duration_ms=excluded.duration_ms,
  author_nickname=excluded.author_nickname, author_uid=excluded.author_uid,
  author_sec_uid=excluded.author_sec_uid, author_followers=excluded.author_followers,
  author_signature=excluded.author_signature, digg=excluded.digg, comment=excluded.comment,
  share=excluded.share, collect=excluded.collect, url=excluded.url, cover=excluded.cover,
  hashtags=excluded.hashtags, category=excluded.category, subcategory=excluded.subcategory,
  category_reason=excluded.category_reason, content_type=excluded.content_type,
  content_type_reason=excluded.content_type_reason, keywords=excluded.keywords,
  captured_at=excluded.captured_at`;

export function writeDb(records) {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = loadSqlite());
  } catch (e) {
    console.warn(`node:sqlite 不可用（${e.message}），改写 JSON 索引而不是硬凑 SQLite。`);
    return writeJsonIndex(records);
  }

  fs.rmSync(DB_PATH, { force: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec(SCHEMA);

  const putCatalog = db.prepare(insertCatalog);
  const putKeyword = db.prepare(
    'INSERT OR REPLACE INTO keyword_index (keyword, key, source, category, subcategory) VALUES (?,?,?,?,?)',
  );
  const putMeta = db.prepare('INSERT OR REPLACE INTO meta (name, value) VALUES (?,?)');

  // 单事务写入：不加事务的话每条 insert 都要 fsync，几百条就要等上半分钟。
  db.exec('BEGIN');
  for (const r of records) {
    putCatalog.run(
      dedupKey(r),
      r.id,
      r.source,
      r.type,
      r.desc || '',
      r.create_time || 0,
      r.duration_ms || 0,
      r.author?.nickname || '',
      r.author?.uid || '',
      r.author?.sec_uid || '',
      r.author?.follower_count || 0,
      r.author?.signature || '',
      r.statistics?.digg || 0,
      r.statistics?.comment || 0,
      r.statistics?.share || 0,
      r.statistics?.collect || 0,
      r.url || '',
      r.cover || '',
      (r.hashtags || []).join(' '),
      r.category || '',
      r.subcategory || '',
      r.category_reason || '',
      r.content_type || '',
      r.content_type_reason || '',
      (r.keywords || []).join(' '),
      r.captured_at || '',
    );
    for (const kw of r.keywords || []) {
      putKeyword.run(kw, dedupKey(r), r.source, r.category, r.subcategory);
    }
  }

  const counts = {
    built_at: nowIso(),
    total: String(records.length),
    node_version: process.version,
    generator: 'douyin-radar build-index',
  };
  for (const [name, value] of Object.entries(counts)) putMeta.run(name, value);

  // 全文检索是加分项，不支持就跳过，不影响主表。
  try {
    // 用 trigram 分词器：中文默认分词器会把整句当一个 token，查不了子串。
    // 代价是 MATCH 查询至少要 3 个字。
    db.exec(
      "CREATE VIRTUAL TABLE catalog_fts USING fts5(desc, keywords, author_nickname, url UNINDEXED, key UNINDEXED, tokenize='trigram')",
    );
    const putFts = db.prepare(
      'INSERT INTO catalog_fts (desc, keywords, author_nickname, url, key) VALUES (?,?,?,?,?)',
    );
    for (const r of records) {
      putFts.run(
        r.desc || '',
        (r.keywords || []).join(' '),
        r.author?.nickname || '',
        r.url || '',
        dedupKey(r),
      );
    }
  } catch {
    /* FTS5 不可用时忽略 */
  }

  db.exec('COMMIT');
  db.close();
  return DB_PATH;
}

const countBy = (records, pick) => {
  const map = new Map();
  for (const r of records) {
    const k = pick(r) || '（空）';
    map.set(k, (map.get(k) || 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1]);
};

const table = (rows, headers) => {
  const head = `| ${headers.join(' | ')} |`;
  const sep = `| ${headers.map(() => '---').join(' | ')} |`;
  const body = rows.map((r) => `| ${r.join(' | ')} |`);
  return [head, sep, ...body].join('\n');
};

const topKeywords = (records, n = 30) => {
  const map = new Map();
  for (const r of records) {
    for (const kw of r.keywords || []) map.set(kw, (map.get(kw) || 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
};

export function writeSummary(records, extra = {}) {
  const bySource = countBy(records, (r) => r.source);
  const byCategory = countBy(records, (r) => r.category);
  const bySub = countBy(records, (r) => r.subcategory);
  const byType = countBy(records, (r) => r.type);
  const byContentType = countBy(records, (r) => r.content_type);

  const lines = [];
  lines.push('# 抖音雷达 · 目录统计');
  lines.push('');
  lines.push(`生成时间：${nowIso()}`);
  lines.push('');
  lines.push(`目录总量：**${records.length}** 条（去重键 source:id）`);
  lines.push('');

  lines.push('## 按来源');
  lines.push('');
  lines.push(table(bySource.map(([k, v]) => [k, v]), ['来源', '条数']));
  lines.push('');

  lines.push('## 按一级分类');
  lines.push('');
  lines.push(table(byCategory.map(([k, v]) => [k, v]), ['分类', '条数']));
  lines.push('');

  lines.push('## 按二级品类');
  lines.push('');
  lines.push(table(bySub.map(([k, v]) => [k, v]), ['品类', '条数']));
  lines.push('');

  lines.push('## 按内容类型');
  lines.push('');
  lines.push(table(byContentType.map(([k, v]) => [k, v]), ['内容类型', '条数']));
  lines.push('');

  lines.push('## 按类型');
  lines.push('');
  lines.push(table(byType.map(([k, v]) => [k, v]), ['类型', '条数']));
  lines.push('');

  lines.push('## 内容类型 × 来源');
  lines.push('');
  const ctSources = bySource.map(([s]) => s);
  const ctRows = byContentType.map(([ct]) => [
    ct,
    ...ctSources.map((s) => records.filter((r) => r.source === s && r.content_type === ct).length),
  ]);
  ctRows.push([
    '合计',
    ...ctSources.map((s) => records.filter((r) => r.source === s).length),
  ]);
  lines.push(table(ctRows, ['内容类型', ...ctSources]));
  lines.push('');

  lines.push('## 来源 × 分类');
  lines.push('');
  const sources = bySource.map(([s]) => s);
  const rows = CATEGORIES.map((c) => [
    c,
    ...sources.map((s) => records.filter((r) => r.source === s && r.category === c).length),
  ]);
  rows.push([
    '合计',
    ...sources.map((s) => records.filter((r) => r.source === s).length),
  ]);
  lines.push(table(rows, ['分类', ...sources]));
  lines.push('');

  const kws = topKeywords(records);
  lines.push('## 高频业务关键词');
  lines.push('');
  if (kws.length) {
    lines.push(kws.map(([k, v]) => `${k} (${v})`).join(' · '));
  } else {
    lines.push('（无）');
  }
  lines.push('');

  // 只排视频：账号的 digg 是「累计获赞」，和单条视频的点赞不是一个量纲。
  const hot = records
    .filter((r) => r.type === 'video')
    .sort((a, b) => (b.statistics?.digg || 0) - (a.statistics?.digg || 0))
    .slice(0, 15);
  lines.push('## 互动量 Top 15');
  lines.push('');
  lines.push('> 只统计视频（点赞 = 单条视频的点赞数）。');
  lines.push('');
  lines.push(table(hot.map((r) => [
    String(r.statistics?.digg || 0),
    r.source,
    r.category,
    (r.desc || '').replace(/\s+/g, ' ').slice(0, 60),
  ]), ['点赞', '来源', '分类', '文案']));
  lines.push('');

  const bigAccounts = records
    .filter((r) => r.type === 'account')
    .sort((a, b) => (b.author?.follower_count || 0) - (a.author?.follower_count || 0))
    .slice(0, 10);
  if (bigAccounts.length) {
    lines.push('## 关注的账号 · 粉丝 Top 10');
    lines.push('');
    lines.push(table(bigAccounts.map((r) => [
      String(r.author?.follower_count || 0),
      r.author?.nickname || '',
      r.category,
      (r.author?.signature || '').replace(/\s+/g, ' ').slice(0, 40),
    ]), ['粉丝', '昵称', '分类', '简介']));
    lines.push('');
  }

  if (extra.errors) {
    lines.push('## 抓取错误');
    lines.push('');
    lines.push(`共 ${extra.errors} 条，详见 \`data/raw/errors.log\`。`);
    lines.push('');
  }

  fs.mkdirSync(path.dirname(SUMMARY_PATH), { recursive: true });
  fs.writeFileSync(SUMMARY_PATH, `${lines.join('\n')}\n`, 'utf8');
  return SUMMARY_PATH;
}

export function buildAll(records, extra = {}) {
  writeCatalog(records);
  writeDb(records);
  writeSummary(records, extra);
  return {
    catalog: CATALOG_PATH,
    db: DB_PATH,
    summary: SUMMARY_PATH,
  };
}
