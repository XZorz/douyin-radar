/* 收藏管理台前端逻辑：筛选、搜索、分组视图、行内编辑、乐观更新。 */

(function () {
  'use strict';

  // ---- 状态 ---------------------------------------------------------------

  const state = {
    items: [],
    meta: {},
    stats: null,
    types: [],
    view: 'group',
    query: '',
    filters: {
      types: new Set(),
      category: '',
      author: '',
      keyword: '',
      from: '',
      to: '',
      starredOnly: false,
      undoneOnly: false,
    },
    collapsed: new Set(),
    selected: new Set(),
  };

  const TYPE_COLORS = {
    'AI 与编程': '#7aa2f7',
    '选品与电商': '#e0af68',
    '运营与增长': '#e0785f',
    '设计与视觉': '#d18cae',
    '创作与剪辑': '#56c9b0',
    '认知与成长': '#9d8ce0',
    '音乐与才艺': '#d7c05f',
    '财经与时政': '#6fb0d6',
    '健康与身体': '#86c06a',
    '家庭与生活': '#e08c6a',
    '情绪与治愈': '#c98ac9',
    '待整理': '#8b949e',
  };

  const colorOf = (type) => TYPE_COLORS[type] || '#8b949e';

  const $ = (sel) => document.querySelector(sel);
  const el = (id) => document.getElementById(id);

  const escapeHtml = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const fmtNum = (n) => {
    const v = Number(n) || 0;
    if (v >= 10000) return `${(v / 10000).toFixed(1)}w`;
    if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
    return String(v);
  };

  const fmtDuration = (ms) => {
    if (!ms) return '';
    const total = Math.round(ms / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  const fmtDate = (iso) => (iso ? iso.replace('T', ' ').slice(0, 16) : '—');

  // ---- 图标（内联 SVG，不依赖任何 CDN） -----------------------------------

  const ICONS = {
    search: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="m12 3.6 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.8l5.9-.9z"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 12.5 5 5 10-11"/></svg>',
    note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h14v16H5z"/><path d="M8.5 9h7M8.5 13h7M8.5 17h4"/></svg>',
    undo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h10a5 5 0 0 1 0 10H9"/><path d="m8 5-4 4 4 4"/></svg>',
    tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12V5h7l9 9-7 7z"/><circle cx="8.5" cy="8.5" r="1.2"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9.5 7V5h5v2M6.5 7l1 13h9l1-13"/></svg>',
  };

  // ---- 提示条 -------------------------------------------------------------

  function toast(message, kind) {
    const host = el('toasts');
    const box = document.createElement('div');
    box.className = `toast ${kind || ''}`;
    box.textContent = message;
    host.appendChild(box);
    setTimeout(() => {
      box.style.opacity = '0';
      box.style.transition = 'opacity .3s';
      setTimeout(() => box.remove(), 320);
    }, kind === 'error' ? 5200 : 2200);
  }

  // ---- API ----------------------------------------------------------------

  async function api(path, options) {
    const res = await fetch(path, options);
    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (!res.ok) {
      const msg = (body && body.error) || `HTTP ${res.status}`;
      throw new Error(msg);
    }
    return body;
  }

  const saveOverride = (payload) =>
    api('/api/overrides', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

  const deleteOverride = (id) =>
    api(`/api/overrides/${encodeURIComponent(id)}`, { method: 'DELETE' });

  // ---- 过滤 ---------------------------------------------------------------

  function matchesQuery(item, q) {
    if (!q) return true;
    const hay = [
      item.desc,
      item.author.nickname,
      item.note,
      item.tags.join(' '),
      item.keywords.join(' '),
      item.hashtags.join(' '),
      item.content_type,
      item.category,
    ].join('\n').toLowerCase();
    return hay.includes(q);
  }

  function matches(item) {
    const f = state.filters;

    if (f.types.size && !f.types.has(item.content_type)) return false;
    if (f.category && item.category !== f.category) return false;
    if (f.author && item.author.nickname !== f.author) return false;
    if (f.keyword) {
      const kw = f.keyword.toLowerCase();
      const pool = [...item.keywords, ...item.tags, ...item.hashtags]
        .join(' ').toLowerCase();
      if (!pool.includes(kw)) return false;
    }
    if (f.starredOnly && !item.starred) return false;
    if (f.undoneOnly && item.done) return false;
    if (f.from && (!item.created_at || item.created_at.slice(0, 10) < f.from)) return false;
    if (f.to && (!item.created_at || item.created_at.slice(0, 10) > f.to)) return false;
    if (!matchesQuery(item, state.query)) return false;
    return true;
  }

  const visibleItems = () => state.items.filter(matches);

  // 只重绘这一行，不动整页。
  // 整页重绘会把用户正在输入的框换掉，还会让「点按钮时先触发 blur」的顺序出问题
  // （blur 里重绘 -> 按钮被换掉 -> click 丢失），所以行内操作都走这里。
  function refreshRow(item) {
    const host = el('list');
    const rows = host.querySelectorAll('.row');
    let old = null;
    for (const r of rows) {
      if (r.dataset.id === item.id) { old = r; break; }
    }
    if (!old) return false;

    const tpl = document.createElement('template');
    tpl.innerHTML = renderRow(item).trim();
    const node = tpl.content.firstElementChild;
    if (!node) return false;
    old.replaceWith(node);
    return true;
  }

  // ---- 渲染：统计条与类型条 -----------------------------------------------

  function renderStats() {
    const s = state.stats || {};
    const total = s.total || 0;
    const done = s.done || 0;
    const pct = total ? Math.round((done / total) * 100) : 0;

    el('stat-progress-label').textContent = '已整理';
    el('stat-progress-text').textContent = `${done} / ${total}`;
    el('stat-progress-fill').style.width = `${pct}%`;
    el('stat-starred').innerHTML = `★ <b>${s.starred || 0}</b> 星标`;
    el('stat-manual').innerHTML = `人工归类 <b>${s.manual || 0}</b>`;
    el('stat-tagged').innerHTML = `带标签 <b>${s.tagged || 0}</b>`;
    el('stat-noted').innerHTML = `有备注 <b>${s.noted || 0}</b>`;
  }

  function renderTypeBars() {
    const host = el('type-bars');
    const rows = (state.stats && state.stats.by_type) || [];
    const max = rows.reduce((m, r) => Math.max(m, r.count), 0) || 1;

    host.innerHTML = rows.map((r) => {
      const on = state.filters.types.has(r.name);
      const w = Math.round((r.count / max) * 100);
      return `
        <button class="type-bar" data-type="${escapeHtml(r.name)}" aria-pressed="${on}"
                title="${escapeHtml(r.name)} · ${r.count} 条">
          <span class="type-bar-head">
            <span class="dot" style="background:${colorOf(r.name)}"></span>
            ${escapeHtml(r.name)}
            <span class="n">${r.count}</span>
          </span>
          <span class="type-bar-track">
            <span class="type-bar-fill" style="width:${w}%;background:${colorOf(r.name)}"></span>
          </span>
        </button>`;
    }).join('');
  }

  function renderFilterOptions() {
    const catSel = el('f-category');
    const catCur = catSel.value;
    catSel.innerHTML = '<option value="">全部业务分类</option>'
      + (state.meta.categories || []).map((c) =>
        `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    catSel.value = catCur;

    const authors = [...new Set(state.items.map((i) => i.author.nickname).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'zh'));
    const aSel = el('f-author');
    const aCur = aSel.value;
    aSel.innerHTML = '<option value="">全部作者</option>'
      + authors.map((a) => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join('');
    aSel.value = aCur;
  }

  // ---- 渲染：单条 ---------------------------------------------------------

  function renderRow(item) {
    const manual = item.content_type_source === 'manual';
    const dur = fmtDuration(item.duration_ms);
    const desc = item.desc.length > 80 ? `${item.desc.slice(0, 80)}…` : item.desc;
    const anyOverride = manual
      || item.tags.length > 0
      || item.starred
      || item.done
      || Boolean(item.note);

    const kwHtml = item.keywords.slice(0, 6)
      .map((k) => `<span class="kw">${escapeHtml(k)}</span>`).join('');

    const tagHtml = item.tags.map((t) =>
      `<span class="tag">${ICONS.tag.replace('viewBox', 'width="10" height="10" viewBox')} ${escapeHtml(t)}`
      + `<button data-act="del-tag" data-tag="${escapeHtml(t)}" title="删除标签">×</button></span>`).join('');

    const typeOptions = (state.types.length ? state.types : [item.content_type])
      .map((t) => `<option value="${escapeHtml(t)}"${t === item.content_type ? ' selected' : ''}>${escapeHtml(t)}</option>`)
      .join('');

    const cover = item.cover
      ? `<img class="cover" src="${escapeHtml(item.cover)}" alt="" loading="lazy"
             onerror="this.outerHTML='<div class=\\'cover-fallback\\'>无封面</div>'">`
      : '<div class="cover-fallback">无封面</div>';

    return `
      <div class="row ${manual ? 'manual' : ''} ${item.done ? 'done' : ''}" data-id="${escapeHtml(item.id)}">
        ${cover}
        <div class="row-main">
          <div class="row-line1">
            <input type="checkbox" class="row-check" data-act="select" ${state.selected.has(item.id) ? 'checked' : ''}>
            <span class="author">${escapeHtml(item.author.nickname || '未知作者')}</span>
            <span class="when">${escapeHtml(item.created_at || '时间未知')}</span>
            <span class="badge ${manual ? 'manual' : ''}">
              <span class="dot" style="background:${colorOf(item.content_type)}"></span>
              ${escapeHtml(item.content_type)}
            </span>
            ${manual ? '<span class="badge manual">人工归类</span>' : ''}
            ${item.category ? `<span class="badge sub">${escapeHtml(item.category)}</span>` : ''}
            ${item.done ? '<span class="badge sub">已处理</span>' : ''}
          </div>
          <p class="desc">${escapeHtml(desc)}</p>
          <div class="row-line3">
            <span>♥ ${fmtNum(item.statistics.digg)}</span>
            <span>💬 ${fmtNum(item.statistics.comment)}</span>
            <span>↗ ${fmtNum(item.statistics.share)}</span>
            ${dur ? `<span>⏱ ${dur}</span>` : ''}
            <span class="kws">${kwHtml}</span>
            <a href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer noopener">打开抖音 ↗</a>
          </div>
          <div class="row-line3">
            ${tagHtml}
            <input class="tag-input" data-act="tag-input" placeholder="+ 标签" title="输入后回车加标签">
            ${item.note ? `<div class="note-line">${escapeHtml(item.note)}</div>` : ''}
          </div>
        </div>
        <div class="row-actions">
          <select data-act="type" title="改内容类型">${typeOptions}</select>
          <button class="btn-icon star-btn ${item.starred ? 'on' : ''}" data-act="star" title="标星">
            ${ICONS.star}
          </button>
          <button class="btn-icon ${item.done ? 'done-on' : ''}" data-act="done" title="标记已处理">
            ${ICONS.check}
          </button>
          <button class="btn-icon" data-act="note" title="写备注">${ICONS.note}</button>
          ${manual ? `<button class="btn-icon" data-act="reset" title="恢复自动分类（保留标签和备注）">${ICONS.undo}</button>` : ''}
          ${anyOverride ? `<button class="btn-icon" data-act="clear" title="清除这条的全部人工改动">${ICONS.trash}</button>` : ''}
        </div>
      </div>`;
  }

  function renderList() {
    const host = el('list');
    const items = visibleItems();
    el('result-count').textContent = `显示 ${items.length} / ${state.items.length} 条`;

    if (!items.length) {
      host.innerHTML = '<div class="empty">没有符合条件的收藏，试试放宽筛选。</div>';
      return;
    }

    if (state.view === 'flat') {
      const sorted = [...items].sort((a, b) => (b.create_time || 0) - (a.create_time || 0));
      host.innerHTML = sorted.map(renderRow).join('');
      return;
    }

    // 按内容类型分组
    const groups = new Map();
    for (const item of items) {
      if (!groups.has(item.content_type)) groups.set(item.content_type, []);
      groups.get(item.content_type).push(item);
    }

    const order = state.types.length ? state.types : [...groups.keys()];
    const names = order.filter((n) => groups.has(n));
    for (const n of groups.keys()) if (!names.includes(n)) names.push(n);

    host.innerHTML = names.map((name) => {
      const list = groups.get(name);
      const collapsed = state.collapsed.has(name);
      return `
        <section class="group">
          <div class="group-head">
            <span class="dot" style="background:${colorOf(name)}"></span>
            <h2>${escapeHtml(name)}</h2>
            <span class="n">${list.length} 条</span>
            <span class="spacer"></span>
            <button class="link-btn" data-act="only-type" data-type="${escapeHtml(name)}">只看此类</button>
            <button class="link-btn" data-act="toggle-group" data-type="${escapeHtml(name)}">
              ${collapsed ? '展开' : '折叠'}
            </button>
          </div>
          ${collapsed ? '' : list.map(renderRow).join('')}
        </section>`;
    }).join('');
  }

  function renderAll() {
    renderStats();
    renderTypeBars();
    renderFilterOptions();
    renderList();
    renderBulkBar();
  }

  // ---- 乐观更新 -----------------------------------------------------------

  // 把本地的改动先应用上，再发请求；失败就回滚并提示。
  // rerender=true 时整页重绘（改了内容类型，行可能换组），否则只刷这一行。
  async function mutate(item, patch, revert, okMsg, rerender) {
    Object.assign(item, patch);
    const paint = () => {
      // 改动后这条可能不再符合当前筛选（比如勾了「只看未整理」又把它标了已处理），
      // 那就得整页重绘让它消失。
      if (rerender || !matches(item)) renderList();
      else if (!refreshRow(item)) renderList();
    };
    paint();
    try {
      await saveOverride({ id: item.id, ...patch });
      await refreshStats();
      if (okMsg) toast(okMsg, 'ok');
    } catch (err) {
      revert();
      paint();
      toast(`保存失败：${err.message}（已还原）`, 'error');
    }
  }

  async function refreshStats() {
    try {
      state.stats = await api('/api/stats');
      renderStats();
      renderTypeBars();
    } catch (err) {
      toast(`统计刷新失败：${err.message}`, 'error');
    }
  }

  // ---- 事件 ---------------------------------------------------------------

  function onListClick(ev) {
    const btn = ev.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const row = btn.closest('.row');
    if (!row) return;
    const item = state.items.find((i) => i.id === row.dataset.id);
    if (!item) return;

    if (act === 'star') {
      const next = !item.starred;
      mutate(item, { starred: next }, () => { item.starred = !next; },
        next ? '已标星' : '已取消星标');
      return;
    }

    if (act === 'done') {
      const next = !item.done;
      mutate(item, { done: next }, () => { item.done = !next; },
        next ? '已标记处理' : '已取消处理');
      return;
    }

    if (act === 'reset') {
      // 只把内容类型改回自动分类，标签 / 星标 / 备注都留着。
      const snapshot = { content_type: item.content_type, content_type_source: item.content_type_source };
      item.content_type = item.content_type_auto;
      item.content_type_source = 'auto';
      renderList();
      saveOverride({ id: item.id, content_type: null })
        .then(async () => {
          await refreshStats();
          toast('已恢复自动分类', 'ok');
        })
        .catch((err) => {
          Object.assign(item, snapshot);
          renderList();
          toast(`恢复失败：${err.message}（已还原）`, 'error');
        });
      return;
    }

    if (act === 'clear') {
      // 清除这条的全部人工改动（内容类型、标签、星标、备注、已处理标记）。
      const snapshot = {
        content_type: item.content_type,
        content_type_source: item.content_type_source,
        tags: item.tags.slice(),
        starred: item.starred,
        note: item.note,
        done: item.done,
      };
      item.content_type = item.content_type_auto;
      item.content_type_source = 'auto';
      item.tags = [];
      item.starred = false;
      item.note = '';
      item.done = false;
      renderList();
      deleteOverride(item.id)
        .then(async () => {
          await refreshStats();
          toast('已清除这条的人工改动', 'ok');
        })
        .catch((err) => {
          Object.assign(item, snapshot);
          renderList();
          toast(`清除失败：${err.message}（已还原）`, 'error');
        });
      return;
    }

    if (act === 'del-tag') {
      const tag = btn.dataset.tag;
      const next = item.tags.filter((t) => t !== tag);
      mutate(item, { tags: next }, () => { item.tags = item.tags.concat(tag); },
        `已删除标签「${tag}」`);
      return;
    }

    if (act === 'note') {
      openNoteEditor(row, item);
      return;
    }

    if (act === 'select') {
      if (state.selected.has(item.id)) state.selected.delete(item.id);
      else state.selected.add(item.id);
      renderBulkBar();
      return;
    }

    if (act === 'only-type') {
      state.filters.types = new Set([btn.dataset.type]);
      syncFilterControls();
      renderTypeBars();
      renderList();
      return;
    }

    if (act === 'toggle-group') {
      const name = btn.dataset.type;
      if (state.collapsed.has(name)) state.collapsed.delete(name);
      else state.collapsed.add(name);
      renderList();
    }
  }

  function openNoteEditor(row, item) {
    const main = row.querySelector('.row-main');
    const holder = main.querySelector('.row-line3:last-of-type');
    const existing = main.querySelector('.note-input');
    if (existing) {
      existing.remove();
      return;
    }
    const input = document.createElement('textarea');
    input.className = 'note-input';
    input.rows = 2;
    input.placeholder = '写点备注，回车保存，Esc 取消';
    input.value = item.note || '';
    holder.appendChild(input);
    input.focus();

    let committed = false;
    const commit = () => {
      if (committed) return;
      committed = true;
      const value = input.value.trim();
      input.remove();
      if (value === (item.note || '')) return;
      const prev = item.note;
      mutate(item, { note: value }, () => { item.note = prev; }, '备注已保存');
    };

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        committed = true;
        input.remove();
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        commit();
      }
    });
    input.addEventListener('blur', commit);
  }

  function onListChange(ev) {
    const target = ev.target;
    const act = target.dataset.act;
    const row = target.closest('.row');
    if (!row) return;
    const item = state.items.find((i) => i.id === row.dataset.id);
    if (!item) return;

    if (act === 'type') {
      const next = target.value;
      const prevType = item.content_type;
      const prevSource = item.content_type_source;
      if (next === prevType) return;
      item.content_type = next;
      item.content_type_source = 'manual';
      // 改类后行会换组，整页重绘。
      renderList();
      saveOverride({ id: item.id, content_type: next })
        .then(async () => {
          await refreshStats();
          toast('内容类型已更新', 'ok');
        })
        .catch((err) => {
          item.content_type = prevType;
          item.content_type_source = prevSource;
          renderList();
          toast(`改类失败：${err.message}（已还原）`, 'error');
        });
      return;
    }

    if (act === 'tag-input' && ev.key === 'Enter') {
      ev.preventDefault();
      const value = target.value.trim();
      if (!value) return;
      target.value = '';
      if (item.tags.includes(value)) {
        toast('标签已存在', 'error');
        return;
      }
      const next = item.tags.concat(value);
      mutate(item, { tags: next }, () => { item.tags = item.tags.filter((t) => t !== value); },
        `已加标签「${value}」`);
    }
  }

  // ---- 批量操作 -----------------------------------------------------------

  function renderBulkBar() {
    const host = el('bulk-bar');
    if (!state.selected.size) {
      host.innerHTML = '';
      host.style.display = 'none';
      return;
    }
    host.style.display = 'flex';
    const options = (state.types || []).map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
    host.innerHTML = `
      <span>已选 <b>${state.selected.size}</b> 条</span>
      <select id="bulk-type">${options}</select>
      <button class="btn" id="bulk-apply-type">改类</button>
      <input id="bulk-tag" type="text" placeholder="批量加标签">
      <button class="btn" id="bulk-add-tag">加标签</button>
      <button class="btn" id="bulk-clear">清空选择</button>`;
  }

  async function bulkApply(payload, okMsg) {
    const ids = [...state.selected];
    if (!ids.length) return;
    try {
      const res = await api('/api/overrides/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, ...payload }),
      });
      // 用服务端返回的记录覆盖本地，保证和磁盘一致。
      for (const updated of res.items || []) {
        const local = state.items.find((i) => i.id === updated.id);
        if (!local) continue;
        local.content_type = updated.content_type;
        local.content_type_source = updated.content_type_source;
        local.tags = updated.tags;
        local.starred = updated.starred;
        local.done = updated.done;
        local.note = updated.note;
      }
      state.selected.clear();
      await refreshStats();
      renderList();
      renderBulkBar();
      toast(okMsg, 'ok');
    } catch (err) {
      toast(`批量操作失败：${err.message}`, 'error');
    }
  }

  function syncFilterControls() {
    el('f-category').value = state.filters.category;
    el('f-author').value = state.filters.author;
    el('f-keyword').value = state.filters.keyword;
    el('f-from').value = state.filters.from;
    el('f-to').value = state.filters.to;
    el('f-starred').checked = state.filters.starredOnly;
    el('f-undone').checked = state.filters.undoneOnly;
  }

  function bindEvents() {
    const list = el('list');
    list.addEventListener('click', onListClick);
    list.addEventListener('change', onListChange);
    list.addEventListener('keydown', onListChange);

    el('type-bars').addEventListener('click', (ev) => {
      const btn = ev.target.closest('.type-bar');
      if (!btn) return;
      const name = btn.dataset.type;
      if (state.filters.types.has(name)) state.filters.types.delete(name);
      else state.filters.types.add(name);
      renderTypeBars();
      renderList();
    });

    let searchTimer = null;
    el('search').addEventListener('input', (ev) => {
      state.query = ev.target.value.trim().toLowerCase();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(renderList, 120);
    });

    el('f-category').addEventListener('change', (e) => {
      state.filters.category = e.target.value;
      renderList();
    });
    el('f-author').addEventListener('change', (e) => {
      state.filters.author = e.target.value;
      renderList();
    });
    el('f-keyword').addEventListener('input', (e) => {
      state.filters.keyword = e.target.value.trim().toLowerCase();
      renderList();
    });
    el('f-from').addEventListener('change', (e) => {
      state.filters.from = e.target.value;
      renderList();
    });
    el('f-to').addEventListener('change', (e) => {
      state.filters.to = e.target.value;
      renderList();
    });
    el('f-starred').addEventListener('change', (e) => {
      state.filters.starredOnly = e.target.checked;
      renderList();
    });
    el('f-undone').addEventListener('change', (e) => {
      state.filters.undoneOnly = e.target.checked;
      renderList();
    });

    el('f-reset').addEventListener('click', () => {
      state.filters.types.clear();
      state.filters.category = '';
      state.filters.author = '';
      state.filters.keyword = '';
      state.filters.from = '';
      state.filters.to = '';
      state.filters.starredOnly = false;
      state.filters.undoneOnly = false;
      state.query = '';
      el('search').value = '';
      syncFilterControls();
      renderTypeBars();
      renderList();
    });

    el('view-group').addEventListener('click', () => setView('group'));
    el('view-flat').addEventListener('click', () => setView('flat'));

    el('bulk-bar').addEventListener('click', (ev) => {
      const id = ev.target.id;
      if (id === 'bulk-apply-type') {
        bulkApply({ content_type: el('bulk-type').value }, '批量改类完成');
      } else if (id === 'bulk-add-tag') {
        const tag = el('bulk-tag').value.trim();
        if (!tag) return;
        bulkApply({ add_tags: [tag] }, `批量加标签「${tag}」完成`);
      } else if (id === 'bulk-clear') {
        state.selected.clear();
        renderList();
        renderBulkBar();
      }
    });

    el('export-md').addEventListener('click', () => { window.location.href = '/api/export?format=md'; });
    el('export-json').addEventListener('click', () => { window.location.href = '/api/export?format=json'; });
    el('export-csv').addEventListener('click', () => { window.location.href = '/api/export?format=csv'; });
  }

  function setView(view) {
    state.view = view;
    el('view-group').setAttribute('aria-pressed', String(view === 'group'));
    el('view-flat').setAttribute('aria-pressed', String(view === 'flat'));
    renderList();
  }

  // ---- 启动 ---------------------------------------------------------------

  async function boot() {
    bindEvents();
    try {
      const data = await api('/api/collection');
      state.items = data.items || [];
      state.meta = data.meta || {};
      state.types = state.meta.content_types || [];
      state.stats = await api('/api/stats');
      el('meta-line').textContent =
        `${state.meta.total || 0} 条 · 上次拉取 ${fmtDate(state.meta.last_pulled_at)}`;
      renderAll();
      setView('group');
    } catch (err) {
      el('list').innerHTML = `<div class="empty">加载失败：${escapeHtml(err.message)}</div>`;
      toast(`加载失败：${err.message}`, 'error');
    }
  }

  document.addEventListener('DOMContentLoaded', boot);
})();

