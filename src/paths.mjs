// 公共路径与时间工具：统一 data/ 目录布局、账号配置来源和限速参数。
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const ROOT_DIR = path.resolve(here, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const RAW_DIR = path.join(DATA_DIR, 'raw');
export const CATALOG_PATH = path.join(DATA_DIR, 'catalog.jsonl');
export const DB_PATH = path.join(DATA_DIR, 'catalog.db');
export const SUMMARY_PATH = path.join(DATA_DIR, 'summary.md');
export const MANUAL_PATH = path.join(DATA_DIR, 'collection-manual.json');

// 合成样例数据目录：仓库里唯一的随代码发布的数据，只含占位符。
export const SAMPLE_DIR = path.join(DATA_DIR, 'sample');
export const SAMPLE_CATALOG_PATH = path.join(SAMPLE_DIR, 'catalog.sample.jsonl');

// 样例模式下的人工覆盖文件放临时目录，避免在仓库里留下会被误提交的文件。
export const SAMPLE_MANUAL_PATH = path.join(os.tmpdir(), 'douyin-radar-sample-manual.json');

// 当前生效的数据文件路径。默认读真实产物；--sample 时指向仓库自带的合成样例。
// 做成函数而不是常量，是为了让 CLI 在进程启动后还能切换。
export const catalogPath = () => process.env.DOUYIN_CATALOG_PATH || CATALOG_PATH;
export const manualPath = () => process.env.DOUYIN_MANUAL_PATH || MANUAL_PATH;

// 抓取目标账号：全部来自环境变量，仓库里不写死任何人的账号。
//   DOUYIN_SEC_UID    必需，抓取用的 sec_user_id
//   DOUYIN_UID        可选，仅用于展示
//   DOUYIN_NICKNAME   可选，仅用于展示
export const TARGET = {
  nickname: process.env.DOUYIN_NICKNAME || '',
  uid: process.env.DOUYIN_UID || '',
};

export const SEC_UID = process.env.DOUYIN_SEC_UID || '';

// 缺 sec_uid 时给出可读报错，而不是把空串塞进请求里再报一堆 403。
export const MISSING_SEC_UID_MESSAGE =
  '未配置 DOUYIN_SEC_UID：请设置环境变量（见 README「配置」），或用抖音开放平台 CLI 获取。';

export const requireSecUid = () => {
  if (!SEC_UID) throw new Error(MISSING_SEC_UID_MESSAGE);
  return SEC_UID;
};

// 每页之间的休眠区间（毫秒），硬性要求 800–1500。
export const SLEEP_RANGE = { min: 800, max: 1500 };

// 本地时区的 ISO 串，形如 2026-12-19T13:20:00+08:00。
export const nowIso = () => {
  const d = new Date();
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const pad = (n) => String(n).padStart(2, '0');
  const hh = pad(Math.floor(Math.abs(offsetMin) / 60));
  const mm = pad(Math.abs(offsetMin) % 60);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    + `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${hh}:${mm}`;
};

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const clampSleep = (ms) => Math.min(SLEEP_RANGE.max, Math.max(SLEEP_RANGE.min, ms));
