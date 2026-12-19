// 抓取层：把三个来源（点赞 / 关注 / 收藏）的原始响应逐页写进 data/raw/*.jsonl。
import fs from 'node:fs';
import path from 'node:path';
import { buildFetchJs, execDouyinCli, execEval } from './bridge.mjs';
import { RAW_DIR, SEC_UID, nowIso, requireSecUid, sleep } from './paths.mjs';

const LIKE_URL = 'https://www.douyin.com/aweme/v1/web/aweme/favorite/';
const FOLLOW_URL = 'https://www.douyin.com/aweme/v1/web/user/following/list/';

const BASE_PARAMS = [
  ['device_platform', 'webapp'],
  ['aid', '6383'],
  ['channel', 'channel_pc_web'],
  ['sec_user_id', SEC_UID],
];

const rawPath = (source) => path.join(RAW_DIR, `${source}.jsonl`);
const errorLogPath = () => path.join(RAW_DIR, 'errors.log');

// 把失败写进 data/raw/errors.log，然后继续下一页，不让整轮抓取崩掉。
export function logError(source, page, message) {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  fs.appendFileSync(
    errorLogPath(),
    `${nowIso()} [${source}] page ${page} ${String(message).replace(/\s+/g, ' ')}\n`,
    'utf8',
  );
}

// 单页取数：失败重试一次，仍失败就记录并返回 null。
async function fetchPageWithRetry(source, page, run) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const data = await run();
      if (data && typeof data === 'object' && data.status_code !== undefined && data.status_code !== 0) {
        throw new Error(`接口 status_code=${data.status_code}（通常是登录态失效）`);
      }
      return data;
    } catch (e) {
      if (attempt === 2) {
        logError(source, page, e.message);
        return null;
      }
      await sleep(1500);
    }
  }
  return null;
}

// 把一页原始响应追加进内存数组（真正落盘在整轮结束后统一做）。
function pushPage(pages, source, page, query, data, cursor, hasMore) {
  pages.push({
    source,
    page,
    fetched_at: nowIso(),
    query,
    cursor,
    has_more: hasMore,
    response: data,
  });
}

// 抓「点赞过的视频」。翻页：把上轮 max_cursor 作为下轮 max_cursor，min_cursor 恒为 0。
export async function pullLike({ maxPages = 100, sleepMs = 1100, onProgress = () => {} } = {}) {
  // 缺 sec_uid 就早点报错，别把空串塞进查询串再等一堆 403。
  requireSecUid();
  const pages = [];
  let cursor = 0;

  for (let page = 1; page <= maxPages; page += 1) {
    const pairs = [...BASE_PARAMS, ['count', '20'], ['max_cursor', cursor], ['min_cursor', '0']];
    const js = buildFetchJs(LIKE_URL, pairs);

    const data = await fetchPageWithRetry('like', page, async () => execEval(js));
    if (!data) break;

    const list = Array.isArray(data.aweme_list) ? data.aweme_list : [];
    const hasMore = data.has_more === 1 || data.has_more === true;
    pushPage(pages, 'like', page, { max_cursor: cursor }, data, data.max_cursor ?? cursor, hasMore);
    onProgress(`like page ${page}: ${list.length} 条, has_more=${hasMore ? 1 : 0}`);

    if (!hasMore || list.length === 0) break;
    cursor = data.max_cursor ?? cursor;
    if (!cursor) break;
    await sleep(sleepMs);
  }

  return pages;
}

// 抓「关注的账号」。翻页：把上轮 min_time 作为下轮 max_time。
export async function pullFollow({ maxPages = 100, sleepMs = 1100, onProgress = () => {} } = {}) {
  requireSecUid();
  const pages = [];
  let maxTime = 0;

  for (let page = 1; page <= maxPages; page += 1) {
    const pairs = [...BASE_PARAMS, ['count', '30'], ['max_time', maxTime], ['min_time', '0']];
    const js = buildFetchJs(FOLLOW_URL, pairs);

    const data = await fetchPageWithRetry('follow', page, async () => execEval(js));
    if (!data) break;

    const list = Array.isArray(data.followings) ? data.followings : [];
    const hasMore = data.has_more === 1 || data.has_more === true;
    pushPage(pages, 'follow', page, { max_time: maxTime }, data, data.min_time ?? maxTime, hasMore);
    onProgress(`follow page ${page}: ${list.length} 条, has_more=${hasMore ? 1 : 0}`);

    if (!hasMore || list.length === 0) break;
    const next = data.min_time ?? 0;
    if (!next || next === maxTime) break;
    maxTime = next;
    await sleep(sleepMs);
  }

  return pages;
}

// 抓「收藏」。走抖音官方开放平台 CLI（凭证当天有效），翻页：上轮 Cursor 作为下轮 --max-time。
export async function pullCollect({ maxPages = 100, sleepMs = 1100, onProgress = () => {} } = {}) {
  const pages = [];
  let cursor = 0;

  for (let page = 1; page <= maxPages; page += 1) {
    const args = ['user', 'favorites', '--count', '30'];
    if (cursor) args.push('--max-time', String(cursor));

    const data = await fetchPageWithRetry('collect', page, async () => {
      const res = execDouyinCli(args);
      const payload = res?.data?.data;
      if (!payload) throw new Error(`CLI 响应里没有 data.data: ${JSON.stringify(res).slice(0, 200)}`);
      return payload;
    });
    if (!data) break;

    const items = Array.isArray(data.Items) ? data.Items : [];
    const hasMore = data.HasMore === true || data.HasMore === 1;
    pushPage(pages, 'collect', page, { max_time: cursor }, data, data.Cursor ?? cursor, hasMore);
    onProgress(`collect page ${page}: ${items.length} 条, has_more=${hasMore ? 1 : 0}`);

    if (!hasMore || items.length === 0) break;
    const next = Number(data.Cursor ?? 0);
    if (!next || next === cursor) break;
    cursor = next;
    await sleep(sleepMs);
  }

  return pages;
}

// 落盘：每个来源一个 jsonl，一行一页原始响应。
export function writeRaw(source, pages) {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  const body = pages.map((p) => JSON.stringify(p)).join('\n');
  fs.writeFileSync(rawPath(source), body ? `${body}\n` : '', 'utf8');
  return rawPath(source);
}

export function readRaw(source) {
  const file = rawPath(source);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

export const pullers = {
  like: pullLike,
  follow: pullFollow,
  collect: pullCollect,
};
