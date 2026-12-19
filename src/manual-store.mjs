// 人工覆盖存储：读写人工覆盖文件，按收藏 id 存增量改动。
import fs from 'node:fs';
import path from 'node:path';

import { manualPath, nowIso } from './paths.mjs';

const EMPTY = { updated_at: '', items: {} };

// 人工覆盖里允许出现的字段，只有这几个能落盘。
const FIELDS = ['content_type', 'tags', 'starred', 'note', 'done'];

const normalizeTags = (value) => {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const t of value) {
    const s = String(t || '').trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
};

// 读人工覆盖文件；文件不存在或坏了都退回空结构，不让服务挂掉。
export function readManual() {
  try {
    const raw = fs.readFileSync(manualPath(), 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.items) return { ...EMPTY, items: {} };
    return {
      updated_at: String(parsed.updated_at || ''),
      items: typeof parsed.items === 'object' && parsed.items ? parsed.items : {},
    };
  } catch {
    return { updated_at: '', items: {} };
  }
}

// 写人工覆盖文件：先写临时文件再改名，避免写到一半断电留下坏 JSON。
export function writeManual(manual) {
  const payload = {
    updated_at: nowIso(),
    items: manual.items || {},
  };
  fs.mkdirSync(path.dirname(manualPath()), { recursive: true });
  const tmp = `${manualPath()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, manualPath());
  return payload;
}

// 合并一条人工覆盖。
//
// 字段值为 null 表示「把这个字段改回去」——比如 content_type 传 null 就是恢复自动分类，
// 但标签、星标、备注都留着。整条覆盖传 null（下面的 patch === null）才表示全清。
export function applyOverride(manual, id, patch) {
  const key = String(id);
  if (patch === null) {
    if (!manual.items[key]) return { manual, changed: false, item: null };
    delete manual.items[key];
    return { manual, changed: true, item: null };
  }

  const prev = manual.items[key] || {};
  const next = { ...prev };
  for (const [field, value] of Object.entries(patch)) {
    if (!FIELDS.includes(field)) continue;
    if (value === null) {
      delete next[field];
      continue;
    }
    if (field === 'tags') next.tags = normalizeTags(value);
    else if (field === 'content_type') next.content_type = String(value);
    else if (field === 'note') next.note = String(value || '');
    else next[field] = Boolean(value);
  }

  // 空覆盖没有意义，直接删掉，免得前端显示成「人工归类」但其实什么都没改。
  const isEmpty = FIELDS.every((f) => next[f] === undefined);
  if (isEmpty) {
    if (!manual.items[key]) return { manual, changed: false, item: null };
    delete manual.items[key];
    return { manual, changed: true, item: null };
  }

  next.updated_at = nowIso();
  manual.items[key] = next;
  return { manual, changed: true, item: next };
}

