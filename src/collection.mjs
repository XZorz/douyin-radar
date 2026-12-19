// 收藏库模型：把 catalog.jsonl 的收藏记录和人工覆盖合成看板要用的视图，并产出统计与导出。
import { readCatalog } from './build-index.mjs';
import { CONTENT_TYPES, DEFAULT_CONTENT_TYPE } from './lexicon.mjs';
import { readManual } from './manual-store.mjs';

// 看板用的内容类型顺序：跟词库一致，末尾兜底类型「待整理」永远排最后。
export const CONTENT_TYPE_ORDER = [
  ...CONTENT_TYPES.map((t) => t.name),
  DEFAULT_CONTENT_TYPE,
];

const orderIndex = (name) => {
  const i = CONTENT_TYPE_ORDER.indexOf(name);
  return i === -1 ? CONTENT_TYPE_ORDER.length : i;
};

// Unix 秒 -> 本地可读时间。
export const formatTime = (ts) => {
  if (!ts) return '';
  const d = new Date(ts * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// 把目录里的一条收藏，变成看板条目：自动分类 + 人工覆盖合并。
const buildItem = (record, override) => {
  const auto = record.content_type || DEFAULT_CONTENT_TYPE;
  const manual = override || {};

  const contentType = manual.content_type || auto;
  const manualType = Boolean(manual.content_type);

  return {
    id: String(record.id),
    source: record.source,
    type: record.type,
    desc: record.desc || '',
    url: record.url || '',
    cover: record.cover || '',
    create_time: record.create_time || 0,
    created_at: formatTime(record.create_time),
    duration_ms: record.duration_ms || 0,
    author: {
      nickname: record.author?.nickname || '',
      uid: record.author?.uid || '',
      sec_uid: record.author?.sec_uid || '',
      signature: record.author?.signature || '',
      follower_count: record.author?.follower_count || 0,
    },
    statistics: {
      digg: record.statistics?.digg || 0,
      comment: record.statistics?.comment || 0,
      share: record.statistics?.share || 0,
      collect: record.statistics?.collect || 0,
    },
    hashtags: record.hashtags || [],
    keywords: record.keywords || [],
    category: record.category || '',
    category_reason: record.category_reason || '',
    content_type: contentType,
    content_type_auto: auto,
    content_type_reason: record.content_type_reason || '',
    content_type_source: manualType ? 'manual' : 'auto',
    tags: manual.tags || [],
    starred: Boolean(manual.starred),
    note: manual.note || '',
    done: Boolean(manual.done),
    captured_at: record.captured_at || '',
    updated_at: manual.updated_at || '',
  };
};

// 读整个收藏库（自动分类 + 人工覆盖），以及元信息。
export function loadCollection() {
  const catalog = readCatalog();
  const manual = readManual();
  const records = catalog.filter((r) => r.source === 'collect');

  const items = records.map((r) => buildItem(r, manual.items[String(r.id)]));
  const captured = items.map((i) => i.captured_at).filter(Boolean).sort();

  return {
    items,
    meta: {
      total: items.length,
      catalog_total: catalog.length,
      last_pulled_at: captured.length ? captured[captured.length - 1] : '',
      manual_updated_at: manual.updated_at || '',
      manual_count: Object.keys(manual.items).length,
      content_types: CONTENT_TYPE_ORDER,
      categories: [...new Set(items.map((i) => i.category).filter(Boolean))],
    },
  };
}

// 看板统计：各内容类型数量、已整理进度、星标数。
export function computeStats(items) {
  const byType = {};
  for (const name of CONTENT_TYPE_ORDER) byType[name] = 0;

  let done = 0;
  let starred = 0;
  let manual = 0;
  let tagged = 0;
  let noted = 0;

  for (const item of items) {
    if (byType[item.content_type] === undefined) byType[item.content_type] = 0;
    byType[item.content_type] += 1;
    if (item.done) done += 1;
    if (item.starred) starred += 1;
    if (item.content_type_source === 'manual') manual += 1;
    if (item.tags.length) tagged += 1;
    if (item.note) noted += 1;
  }

  const total = items.length;
  return {
    total,
    done,
    undone: total - done,
    starred,
    manual,
    tagged,
    noted,
    by_type: Object.entries(byType)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || orderIndex(a.name) - orderIndex(b.name)),
    by_source: items.reduce((acc, item) => {
      acc[item.source] = (acc[item.source] || 0) + 1;
      return acc;
    }, {}),
  };
};

const csvCell = (value) => {
  const s = Array.isArray(value) ? value.join(' ') : String(value ?? '');
  return `"${s.replace(/"/g, '""')}"`;
};

const CSV_COLUMNS = [
  ['id', (i) => i.id],
  ['内容类型', (i) => i.content_type],
  ['归类方式', (i) => (i.content_type_source === 'manual' ? '人工' : '自动')],
  ['自动分类', (i) => i.content_type_auto],
  ['业务分类', (i) => i.category],
  ['作者', (i) => i.author.nickname],
  ['文案', (i) => i.desc],
  ['话题', (i) => i.hashtags],
  ['关键词', (i) => i.keywords],
  ['标签', (i) => i.tags],
  ['星标', (i) => (i.starred ? '是' : '否')],
  ['已处理', (i) => (i.done ? '是' : '否')],
  ['备注', (i) => i.note],
  ['点赞', (i) => i.statistics.digg],
  ['评论', (i) => i.statistics.comment],
  ['转发', (i) => i.statistics.share],
  ['收藏数', (i) => i.statistics.collect],
  ['时长ms', (i) => i.duration_ms],
  ['时间', (i) => i.created_at],
  ['链接', (i) => i.url],
];

// 导出成 CSV（带 BOM，Excel 打开中文不乱码）。
export function toCsv(items) {
  const head = CSV_COLUMNS.map(([title]) => csvCell(title)).join(',');
  const rows = items.map((i) => CSV_COLUMNS.map(([, get]) => csvCell(get(i))).join(','));
  return `\ufeff${[head, ...rows].join('\r\n')}\r\n`;
}

// 导出成 Markdown：按内容类型分组，每条一个小节。
export function toMarkdown(items, meta = {}) {
  const groups = new Map();
  for (const item of items) {
    if (!groups.has(item.content_type)) groups.set(item.content_type, []);
    groups.get(item.content_type).push(item);
  }

  const lines = [];
  lines.push('# 抖音收藏库');
  lines.push('');
  lines.push(`- 收藏总数：${items.length}`);
  lines.push(`- 上次拉取：${meta.last_pulled_at || '未知'}`);
  lines.push(`- 人工覆盖：${meta.manual_count || 0} 条`);
  lines.push(`- 已处理：${items.filter((i) => i.done).length} / ${items.length}`);
  lines.push(`- 星标：${items.filter((i) => i.starred).length}`);
  lines.push('');

  const ordered = [...groups.entries()].sort((a, b) => orderIndex(a[0]) - orderIndex(b[0]));
  for (const [type, list] of ordered) {
    lines.push(`## ${type}（${list.length}）`);
    lines.push('');
    for (const item of list) {
      const flags = [];
      if (item.content_type_source === 'manual') flags.push('人工归类');
      if (item.starred) flags.push('★');
      if (item.done) flags.push('已处理');
      const suffix = flags.length ? ` \`${flags.join(' ')}\`` : '';
      lines.push(`### ${item.author.nickname || '未知作者'} · ${item.created_at}${suffix}`);
      lines.push('');
      if (item.desc) lines.push(`${item.desc}`);
      if (item.note) {
        lines.push('');
        lines.push(`> 备注：${item.note}`);
      }
      const metaBits = [
        `业务分类：${item.category || '-'}`,
        `点赞：${item.statistics.digg}`,
        `评论：${item.statistics.comment}`,
        `转发：${item.statistics.share}`,
      ];
      if (item.hashtags.length) metaBits.push(`话题：${item.hashtags.join(' ')}`);
      if (item.keywords.length) metaBits.push(`关键词：${item.keywords.join(' ')}`);
      if (item.tags.length) metaBits.push(`标签：${item.tags.join(' ')}`);
      lines.push('');
      lines.push(metaBits.join(' · '));
      lines.push('');
      lines.push(`[打开抖音](${item.url})`);
      lines.push('');
    }
  }
  return `${lines.join('\n')}\n`;
}

// 导出成 JSON。
export const toJson = (items, meta = {}) =>
  `${JSON.stringify({ meta, items }, null, 2)}\n`;

