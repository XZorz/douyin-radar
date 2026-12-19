// 收藏管理台服务：node src/serve.mjs，零依赖，只监听 127.0.0.1。
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  CONTENT_TYPE_ORDER,
  computeStats,
  loadCollection,
  toCsv,
  toJson,
  toMarkdown,
} from './collection.mjs';
import { renderDashboard } from './dashboard.mjs';
import { applyOverride, readManual, writeManual } from './manual-store.mjs';

export const DEFAULT_PORT = 8787;
export const HOST = '127.0.0.1';

const MAX_BODY = 4 * 1024 * 1024;

// 合法的内容类型只有词库里那 11 个，写错的一律拒绝，免得存进一堆对不上的值。
const VALID_TYPES = new Set(CONTENT_TYPE_ORDER);

const checkType = (value) => {
  // null 表示「恢复自动分类」，不算非法值。
  if (value === undefined || value === null) return null;
  const name = String(value);
  if (!VALID_TYPES.has(name)) {
    return `未知的内容类型「${name}」，可选：${[...VALID_TYPES].join(' / ')}`;
  }
  return null;
};

// 只接受本机请求。服务本来就只绑 127.0.0.1，这里再挡一道，防止代理转发。
const isLocal = (req) => {
  const addr = req.socket.remoteAddress || '';
  return addr === '127.0.0.1'
    || addr === '::1'
    || addr === '::ffff:127.0.0.1'
    || addr.startsWith('127.');
};

const sendJson = (res, code, payload) => {
  const body = JSON.stringify(payload);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
};

const sendText = (res, code, type, body) => {
  res.writeHead(code, {
    'Content-Type': `${type}; charset=utf-8`,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
};

const readBody = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  let size = 0;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY) {
      reject(new Error('请求体过大'));
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8');
    if (!raw.trim()) {
      resolve({});
      return;
    }
    try {
      resolve(JSON.parse(raw));
    } catch {
      reject(new Error('请求体不是合法 JSON'));
    }
  });
  req.on('error', reject);
});

// 把一条收藏记录（catalog 原始记录 + 人工覆盖）拼成 API 返回的形状。
const shapeItem = (item) => ({
  id: item.id,
  content_type: item.content_type,
  content_type_auto: item.content_type_auto,
  content_type_reason: item.content_type_reason,
  content_type_source: item.content_type_source,
  category: item.category,
  tags: item.tags,
  starred: item.starred,
  note: item.note,
  done: item.done,
});

const handleOverrides = async (req, res, url) => {
  const manual = readManual();

  // POST /api/overrides/bulk
  if (req.method === 'POST' && url.pathname === '/api/overrides/bulk') {
    const body = await readBody(req);
    const requested = Array.isArray(body.ids) ? body.ids.map(String) : [];
    if (!requested.length) {
      sendJson(res, 400, { error: 'ids 不能为空' });
      return;
    }

    // 只处理收藏库里真实存在的 id，避免写出一堆对不上号的孤儿覆盖。
    const { items: allItems } = loadCollection();
    const known = new Set(allItems.map((i) => i.id));
    const ids = requested.filter((id) => known.has(id));
    const skipped = requested.filter((id) => !known.has(id));
    if (!ids.length) {
      sendJson(res, 404, { error: '这些 id 都不在收藏库里', skipped });
      return;
    }

    const patch = {};
    if (body.content_type) patch.content_type = String(body.content_type);
    if (body.starred !== undefined) patch.starred = Boolean(body.starred);
    if (body.done !== undefined) patch.done = Boolean(body.done);
    if (body.note !== undefined) patch.note = String(body.note || '');

    // add_tags 是追加（每条各自的旧标签 + 新标签），tags 是整体替换。
    const addTags = Array.isArray(body.add_tags)
      ? body.add_tags.map((t) => String(t || '').trim()).filter(Boolean)
      : [];

    if (Array.isArray(body.tags)) patch.tags = body.tags;

    if (Object.keys(patch).length === 0 && !addTags.length) {
      sendJson(res, 400, { error: '没有要改的字段' });
      return;
    }

    const typeErr = checkType(patch.content_type);
    if (typeErr) {
      sendJson(res, 400, { error: typeErr });
      return;
    }

    for (const id of ids) {
      if (Object.keys(patch).length) applyOverride(manual, id, patch);
      if (addTags.length) {
        const prev = manual.items[id]?.tags || [];
        const merged = prev.slice();
        for (const t of addTags) if (!merged.includes(t)) merged.push(t);
        applyOverride(manual, id, { tags: merged });
      }
    }

    writeManual(manual);
    const { items } = loadCollection();
    const wanted = new Set(ids);
    sendJson(res, 200, {
      ok: true,
      updated: ids.length,
      skipped,
      items: items.filter((i) => wanted.has(i.id)).map(shapeItem),
    });
    return;
  }

  // POST /api/overrides
  if (req.method === 'POST' && url.pathname === '/api/overrides') {
    const body = await readBody(req);
    const id = String(body.id || '');
    if (!id) {
      sendJson(res, 400, { error: '缺少 id' });
      return;
    }

    // 收藏库里没有这条就别写了，否则留下永远显示不出来的孤儿覆盖。
    const { items: current } = loadCollection();
    if (!current.some((i) => i.id === id)) {
      sendJson(res, 404, { error: '收藏库里没有这条记录' });
      return;
    }

    const patch = {};
    for (const key of ['content_type', 'note']) {
      if (body[key] !== undefined) patch[key] = body[key];
    }
    for (const key of ['starred', 'done']) {
      if (body[key] !== undefined) patch[key] = Boolean(body[key]);
    }
    if (body.tags !== undefined) patch.tags = body.tags;
    if (!Object.keys(patch).length) {
      sendJson(res, 400, { error: '没有要改的字段' });
      return;
    }

    const typeErr = checkType(patch.content_type);
    if (typeErr) {
      sendJson(res, 400, { error: typeErr });
      return;
    }

    applyOverride(manual, id, patch);
    writeManual(manual);

    const { items } = loadCollection();
    const found = items.find((i) => i.id === id);
    sendJson(res, 200, { ok: true, item: found ? shapeItem(found) : null });
    return;
  }

  // DELETE /api/overrides/:id
  const delMatch = url.pathname.match(/^\/api\/overrides\/([^/]+)$/);
  if (req.method === 'DELETE' && delMatch) {
    const id = decodeURIComponent(delMatch[1]);
    const { changed } = applyOverride(manual, id, null);
    writeManual(manual);
    const { items } = loadCollection();
    const found = items.find((i) => i.id === id);
    sendJson(res, 200, {
      ok: true,
      changed,
      item: found ? shapeItem(found) : null,
    });
    return;
  }

  sendJson(res, 405, { error: '方法不允许' });
};

const handleExport = (req, res, url) => {
  const format = String(url.searchParams.get('format') || 'md').toLowerCase();
  const { items, meta } = loadCollection();

  if (format === 'json') {
    sendText(res, 200, 'application/json', toJson(items, meta));
    return;
  }
  if (format === 'csv') {
    sendText(res, 200, 'text/csv', toCsv(items));
    return;
  }
  if (format === 'md') {
    sendText(res, 200, 'text/markdown', toMarkdown(items, meta));
    return;
  }
  sendJson(res, 400, { error: `不支持的格式: ${format}（可选 md/json/csv）` });
};

const createServer = () => http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}`);

  if (!isLocal(req)) {
    sendJson(res, 403, { error: '只接受本机请求' });
    return;
  }

  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      sendText(res, 200, 'text/html', renderDashboard());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/collection') {
      const { items, meta } = loadCollection();
      sendJson(res, 200, { meta, items });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/stats') {
      const { items } = loadCollection();
      sendJson(res, 200, computeStats(items));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/export') {
      handleExport(req, res, url);
      return;
    }

    if (url.pathname.startsWith('/api/overrides')) {
      await handleOverrides(req, res, url);
      return;
    }

    sendJson(res, 404, { error: '没有这个接口' });
  } catch (err) {
    sendJson(res, 500, { error: err.message || '服务器内部错误' });
  }
});

// 起服务；port 可以用 PORT 环境变量覆盖。
export function startServer(port = Number(process.env.PORT) || DEFAULT_PORT) {
  const server = createServer();
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`端口 ${port} 已被占用。换个端口：node src/cli.mjs serve --port ${port + 1}`);
    } else {
      console.error(`起服务失败：${err.message}`);
    }
    process.exitCode = 1;
  });
  server.listen(port, HOST, () => {
    console.log(`收藏管理台已启动： http://${HOST}:${port}`);
    console.log('按 Ctrl+C 停止。');
  });
  return server;
}

const isMain = process.argv[1]
  && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  startServer();
}

