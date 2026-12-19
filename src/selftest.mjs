// 自检：起一个管理台实例，走真实 HTTP 把收藏管理台全链路跑一遍（含 UTF-8 中文写入与回读）。
import fs from 'node:fs';

import { readCatalog } from './build-index.mjs';
import { manualPath } from './paths.mjs';
import { startServer } from './serve.mjs';

// 人工覆盖文件：默认 data/collection-manual.json，--sample 模式下指向样例那份。
const MANUAL = manualPath();

// 期望的收藏条数：从当前数据源里数出来，两种模式都用同一套断言。
const EXPECTED = readCatalog().filter((r) => r.source === 'collect').length;

// 数据源为空时给出可读提示，而不是让下面的断言在 undefined 上炸出看不懂的 TypeError。
// 全新 clone 出来的仓库不含真实数据（data/ 已加入 .gitignore），最容易撞上这个情况。
if (EXPECTED === 0) {
  console.log('自检需要至少一条收藏数据，但当前数据源是空的。');
  console.log('  · 想先看效果：node src/cli.mjs selftest --sample');
  console.log('  · 想用真实数据：node src/cli.mjs pull && node src/cli.mjs classify');
  process.exit(1);
}

// 自己起一个实例跑，别去打扰用户已经开着的看板。
const PORT = Number(process.env.SELFTEST_PORT) || 8899;
const BASE = `http://127.0.0.1:${PORT}`;

const call = async (method, path, body) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json; charset=utf-8' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 非 JSON 响应 */ }
  return { status: res.status, json, text, headers: res.headers };
};

let failed = false;

const ok = (label, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? `  ${extra}` : ''}`);
  if (!cond) {
    failed = true;
    process.exitCode = 1;
  }
};

// 0. 清场：先备份现有的人工覆盖，跑完再还原，别把主人的整理成果弄丢。
const backup = fs.existsSync(MANUAL) ? fs.readFileSync(MANUAL, 'utf8') : null;
if (backup !== null) fs.unlinkSync(MANUAL);

const server = startServer(PORT);
await new Promise((resolve) => server.once('listening', resolve));

// 1. GET /
const home = await call('GET', '/');
ok('GET / 返回 HTML', home.status === 200 && home.text.includes('<title>收藏管理台'));
ok('GET / 无 CDN 引用', !/https?:\/\/(?!127\.0\.0\.1)/.test(home.text.replace(/http:\/\/www\.w3\.org[^"']*/g, '')),
  `html ${home.text.length} 字节`);

// 2. GET /api/collection
const coll = await call('GET', '/api/collection');
ok('GET /api/collection', coll.status === 200 && Array.isArray(coll.json.items),
  `items=${coll.json.items.length} meta.total=${coll.json.meta.total}`);
ok(`收藏条数 = ${EXPECTED}`, coll.json.items.length === EXPECTED, `实际 ${coll.json.items.length}`);

const first = coll.json.items[0];
ok('条目含自动分类 + 人工覆盖字段',
  'content_type' in first && 'content_type_auto' in first && 'content_type_source' in first
  && Array.isArray(first.tags) && 'starred' in first && 'done' in first && 'note' in first);

// 3. GET /api/stats
const stats = await call('GET', '/api/stats');
const sum = stats.json.by_type.reduce((n, r) => n + r.count, 0);
ok('GET /api/stats', stats.status === 200 && stats.json.total === EXPECTED);
ok('各类型计数之和 = 总数', sum === EXPECTED, `和=${sum}`);

// 4. GET /api/export 三种格式
const md = await call('GET', '/api/export?format=md');
ok('export md', md.status === 200 && md.text.includes('# 抖音收藏库')
  && md.text.includes(md.text.match(/##\s(.+?)（\d+）/)[1]), `字节 ${Buffer.byteLength(md.text)}`);

const csv = await call('GET', '/api/export?format=csv');
const csvLines = csv.text.split('\r\n');
// fetch 的 text() 会把 BOM 吃掉，所以字节层面单独验一遍。
const csvBytes = Buffer.from(await (await fetch(`${BASE}/api/export?format=csv`)).arrayBuffer());
ok('export csv 带 BOM（Excel 中文不乱码）',
  csvBytes[0] === 0xef && csvBytes[1] === 0xbb && csvBytes[2] === 0xbf);
ok(`export csv 行数 = 表头 + ${EXPECTED}`,
  csv.status === 200 && csvLines[0].startsWith('"id"') && csvLines.length === EXPECTED + 2,
  `行数 ${csvLines.length}`);

const json = await call('GET', '/api/export?format=json');
ok('export json', json.status === 200 && json.json.items.length === EXPECTED);

// 5. POST /api/overrides —— 中文写入
const id = first.id;
const write = await call('POST', '/api/overrides', {
  id,
  content_type: '设计与视觉',
  tags: ['待读', '工具'],
  starred: true,
  note: '这期讲 MCP 接入，第二个动手',
  done: false,
});
ok('POST /api/overrides', write.status === 200 && write.json.item.content_type === '设计与视觉',
 `source=${write.json.item.content_type_source}`);
ok('中文标签写入正确', JSON.stringify(write.json.item.tags) === JSON.stringify(['待读', '工具']),
  JSON.stringify(write.json.item.tags));
ok('中文备注写入正确', write.json.item.note === '这期讲 MCP 接入，第二个动手', write.json.item.note);
ok('人工覆盖优先级 > 自动分类',
  write.json.item.content_type === '设计与视觉' && write.json.item.content_type_auto !== '设计与视觉',
  `auto=${write.json.item.content_type_auto}`);

// 6. 回读
const back = await call('GET', '/api/collection');
const hit = back.json.items.find((i) => i.id === id);
ok('GET 回读到人工覆盖', hit.content_type === '设计与视觉'
  && hit.content_type_source === 'manual' && hit.starred === true
  && hit.note === '这期讲 MCP 接入，第二个动手'
  && JSON.stringify(hit.tags) === JSON.stringify(['待读', '工具']));

// 7. 落盘检查
const disk = JSON.parse(fs.readFileSync(MANUAL, 'utf8'));
ok('落盘文件结构正确', disk.items && disk.items[id]
  && disk.items[id].content_type === '设计与视觉'
  && disk.items[id].tags.length === 2
  && typeof disk.updated_at === 'string', `updated_at=${disk.updated_at}`);

// 8. 非法内容类型要拒绝
const bad = await call('POST', '/api/overrides', { id, content_type: '不存在的类型' });
ok('非法内容类型被拒绝', bad.status === 400, `HTTP ${bad.status}`);

// 9. 不存在的 id 要拒绝
const missing = await call('POST', '/api/overrides', { id: '9999999999999999999', starred: true });
ok('未知 id 被拒绝', missing.status === 404, `HTTP ${missing.status}`);

// 10. bulk
const ids = back.json.items.slice(1, 4).map((i) => i.id);
const bulk = await call('POST', '/api/overrides/bulk', { ids, content_type: '情绪与治愈', add_tags: ['批量'] });
ok('POST /api/overrides/bulk', bulk.status === 200 && bulk.json.updated === 3
  && bulk.json.items.every((i) => i.content_type === '情绪与治愈'), `updated=${bulk.json.updated}`);

const bulkSkip = await call('POST', '/api/overrides/bulk', { ids: [...ids, '8888888888888888888'], content_type: '待整理' });
ok('bulk 跳过未知 id', bulkSkip.status === 200 && bulkSkip.json.skipped.length === 1,
  `skipped=${bulkSkip.json.skipped.join(',')}`);

// 11. DELETE 恢复自动分类
const del = await call('DELETE', `/api/overrides/${id}`);
ok('DELETE /api/overrides/:id 恢复自动分类',
  del.status === 200 && del.json.item.content_type === del.json.item.content_type_auto
  && del.json.item.content_type_source === 'auto',
  `content_type=${del.json.item.content_type}`);

const after = await call('GET', '/api/collection');
const afterHit = after.json.items.find((i) => i.id === id);
ok('删除后回读已是自动分类', afterHit.content_type_source === 'auto' && !afterHit.starred);

// 11b. 只恢复内容类型，标签 / 星标 / 备注要留着
await call('POST', '/api/overrides', {
  id, content_type: '音乐与才艺', tags: ['保留'], starred: true, note: '别丢',
});
const unset = await call('POST', '/api/overrides', { id, content_type: null });
ok('content_type=null 只恢复类型',
  unset.status === 200
  && unset.json.item.content_type === unset.json.item.content_type_auto
  && unset.json.item.content_type_source === 'auto',
  `type=${unset.json.item.content_type}`);
ok('恢复类型后标签 / 星标 / 备注仍在',
  JSON.stringify(unset.json.item.tags) === JSON.stringify(['保留'])
  && unset.json.item.starred === true
  && unset.json.item.note === '别丢',
  JSON.stringify(unset.json.item.tags));
await call('DELETE', `/api/overrides/${id}`);

// 12. 未知接口
const nf = await call('GET', '/api/nope');
ok('未知接口返回 404', nf.status === 404, `HTTP ${nf.status}`);

// 13. spec 003：12 个类目（含「运营与增长」和兜底「待整理」）都能被统计到
const typeNames = coll.json.meta.content_types;
ok('类目共 12 个（11 类目 + 待整理）', typeNames.length === 12, `实际 ${typeNames.length}`);
ok('含新类目「运营与增长」', typeNames.includes('运营与增长'));
ok('兜底类目「待整理」排最后', typeNames[typeNames.length - 1] === '待整理',
  `最后是 ${typeNames[typeNames.length - 1]}`);
ok('「待整理」在词表里是兜底项，不参与类目顺序',
  typeNames.slice(0, 11).includes('认知与成长') && !typeNames.slice(0, 11).includes('待整理'));

const byName = Object.fromEntries(stats.json.by_type.map((r) => [r.name, r.count]));
ok('stats 里 12 个类目都有条目',
  stats.json.by_type.length === 12 && typeNames.every((n) => n in byName),
  `by_type=${stats.json.by_type.length}`);
ok('「运营与增长」被统计到且条数 > 0',
  (byName['运营与增长'] || 0) > 0, `运营与增长=${byName['运营与增长']}`);

// 14. 看板下拉含新类目（下拉由 meta.content_types 渲染）
ok('看板下拉的类目来源含「运营与增长」', typeNames.includes('运营与增长'));
ok('看板给「运营与增长」配了颜色', home.text.includes('运营与增长'));

// 15. 「运营与增长」可写、可回读、可删
const opsId = coll.json.items.find((i) => i.content_type === '运营与增长')?.id
  || coll.json.items[0].id;
const opsWrite = await call('POST', '/api/overrides', {
  id: opsId, content_type: '运营与增长', tags: ['私域'], starred: true,
});
ok('「运营与增长」可写入', opsWrite.status === 200
  && opsWrite.json.item.content_type === '运营与增长'
  && opsWrite.json.item.content_type_source === 'manual',
  `id=${opsId}`);

const opsBack = await call('GET', '/api/collection');
const opsHit = opsBack.json.items.find((i) => i.id === opsId);
ok('「运营与增长」可回读', opsHit.content_type === '运营与增长'
  && opsHit.content_type_source === 'manual' && opsHit.starred === true
  && JSON.stringify(opsHit.tags) === JSON.stringify(['私域']));

const opsDel = await call('DELETE', `/api/overrides/${opsId}`);
ok('「运营与增长」可删除（恢复自动分类）', opsDel.status === 200
  && opsDel.json.item.content_type_source === 'auto',
  `回到 ${opsDel.json.item.content_type}`);

// 16. 人工覆盖兼容性：旧文件里已失效的类目值不能让接口崩
const staleType = '已删除的旧类目';
const stale = await call('POST', '/api/overrides', { id: opsId, content_type: staleType });
ok('失效类目值返回 400 而不是 500',
  stale.status === 400 && JSON.stringify(stale.json).includes('未知的内容类型'),
  `HTTP ${stale.status}`);

// 看板读回：即使磁盘里有失效的类目值，GET /api/collection 也不能抛异常
const manualNow = JSON.parse(fs.readFileSync(MANUAL, 'utf8'));
manualNow.items[opsId] = { content_type: staleType, updated_at: new Date().toISOString() };
fs.writeFileSync(MANUAL, `${JSON.stringify(manualNow, null, 2)}\n`, 'utf8');
const staleRead = await call('GET', '/api/collection');
ok('磁盘上有失效类目值时看板读回不报错', staleRead.status === 200
  && Array.isArray(staleRead.json.items) && staleRead.json.items.length === EXPECTED,
  `HTTP ${staleRead.status}`);
const staleStats = await call('GET', '/api/stats');
ok('磁盘上有失效类目值时 stats 也不报错', staleStats.status === 200
  && staleStats.json.by_type.reduce((n, r) => n + r.count, 0) === EXPECTED,
  `HTTP ${staleStats.status}`);
const staleExport = await call('GET', '/api/export?format=md');
ok('磁盘上有失效类目值时导出也不报错', staleExport.status === 200);
await call('DELETE', `/api/overrides/${opsId}`);

// 收尾：关服务、还原人工覆盖文件。
server.close();
if (backup !== null) fs.writeFileSync(MANUAL, backup, 'utf8');
else if (fs.existsSync(MANUAL)) fs.unlinkSync(MANUAL);

console.log(failed ? '\n有断言没过。' : '\n全部断言通过。');

