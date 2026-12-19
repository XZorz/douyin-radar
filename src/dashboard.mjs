// 看板页面模板：把 CSS / JS 拼成单页 HTML，零 CDN 依赖。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

const CSS_PATH = path.join(here, 'dashboard.css');
const JS_PATH = path.join(here, 'dashboard.js');

const css = fs.readFileSync(CSS_PATH, 'utf8');
const js = fs.readFileSync(JS_PATH, 'utf8');

// 单页骨架：CSS 和 JS 直接内联，浏览器打开即用，不需要构建步骤。
export const renderDashboard = () => `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>收藏管理台 · douyin-radar</title>
<style>
${css}
</style>
</head>
<body>

<header class="topbar">
  <div class="topbar-row">
    <div class="brand">收藏管理台<small id="meta-line">加载中…</small></div>
    <div class="grow"></div>
    <div class="search">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
           stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input id="search" type="search" placeholder="搜索文案 / 作者 / 标签 / 关键词 / 备注" autocomplete="off">
    </div>
    <div class="segmented" role="group" aria-label="视图切换">
      <button id="view-group" aria-pressed="true">按类型分组</button>
      <button id="view-flat" aria-pressed="false">平铺</button>
    </div>
    <button class="btn" id="export-md" title="导出 Markdown">MD</button>
    <button class="btn" id="export-json" title="导出 JSON">JSON</button>
    <button class="btn" id="export-csv" title="导出 CSV">CSV</button>
  </div>

  <div class="stats-bar">
    <div class="progress">
      <span class="progress-label" id="stat-progress-label">已整理</span>
      <span class="progress-track"><span class="progress-fill" id="stat-progress-fill" style="width:0%"></span></span>
      <span class="progress-label" id="stat-progress-text">0 / 0</span>
    </div>
    <span class="stat-chip" id="stat-starred">★ <b>0</b> 星标</span>
    <span class="stat-chip" id="stat-manual">人工归类 <b>0</b></span>
    <span class="stat-chip" id="stat-tagged">带标签 <b>0</b></span>
    <span class="stat-chip" id="stat-noted">有备注 <b>0</b></span>
  </div>

  <div class="type-bars" id="type-bars"></div>

  <div class="filters">
    <select id="f-category" title="按业务分类筛选"></select>
    <select id="f-author" title="按作者筛选"></select>
    <input id="f-keyword" type="text" placeholder="关键词 / 标签" title="按关键词或标签筛选">
    <label>时间 <input id="f-from" type="date" title="起始日期"> — <input id="f-to" type="date" title="结束日期"></label>
    <label><input id="f-starred" type="checkbox"> 只看星标</label>
    <label><input id="f-undone" type="checkbox"> 只看未整理</label>
    <span class="filter-sep"></span>
    <button class="btn" id="f-reset">清除筛选</button>
    <span class="result-count" id="result-count"></span>
  </div>
</header>

<main class="list" id="list"></main>

<div class="bulk-bar" id="bulk-bar" style="display:none"></div>
<div class="toast-host" id="toasts"></div>

<script>
${js}
</script>
</body>
</html>
`;

