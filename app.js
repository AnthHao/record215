(function () {
  "use strict";
  const DATA = window.DATA || { types: [], events: [] };
  const BILI_DATE_OVERRIDES = {
    BV1J4R2YVESp: "2025/04/07",
    BV1kh411g7Lw: "2023/04/06",
    BV13o4y1n7nX: "2023/04/06",
    BV1eL411U7pc: "2023/04/07",
    BV1CL411U7Ep: "2023/04/06",
    BV1yX4y167xC: "2023/04/07",
    BV1oj411F7Bb: "2023/04/09",
    BV1Xv4y1n7HD: "2023/04/07",
    BV1iV4y1f7zF: "2023/04/07",
    BV1sM4y1m7Xu: "2023/04/07",
    BV1P84y1T7iT: "2023/04/07",
    BV1Fg4y137bW: "2023/04/09",
    BV19Qy9BpEqk: "2025/11/02",
    BV1bbVZ61EVy: "2026/06/01",
    BV1b7421R7Hy: "2024/06/08",
    BV19YpbepEg2: "2024/09/07",
  };
  const EVENTS = DATA.events;
  const OPS = DATA.operatorStats || [];
  const HOME_TAB = "首页";
  const OP_TAB = "干员统计";
  const PAGE_SIZE = 20;
  const TYPE_LABELS = { SS: "SideStory" };
  const typeLabel = (t) => TYPE_LABELS[t] || t;
  const byId = Object.fromEntries(EVENTS.map((e) => [e.id, e]));

  for (const e of EVENTS)
    for (const s of e.stages)
      for (const r of s.records)
        if (!r.date && r.bv && BILI_DATE_OVERRIDES[r.bv]) r.date = BILI_DATE_OVERRIDES[r.bv];

  // flat record index (for 首页 + search)
  const ALL_RECORDS = [];
  for (const e of EVENTS)
    for (const s of e.stages)
      for (const r of s.records)
        ALL_RECORDS.push({ evId: e.id, ev: e.name, type: e.type, stage: s.name, rec: r });
  const BY_DATE = ALL_RECORDS.slice().sort(
    (a, b) => (b.rec.date || "").localeCompare(a.rec.date || "")
  );

  const state = {
    type: HOME_TAB, eventId: null, query: "", homePage: 0, searchPage: 0,
    collapsed: new Set(),
  };

  const $ = (s) => document.querySelector(s);
  const tabsEl = $("#typeTabs");
  const sideEl = $("#sidebar");
  const layoutEl = $(".layout");
  const contentEl = $("#content");
  const searchEl = $("#search");
  const themeToggleEl = $("#themeToggle");
  const sidebarToggleEl = $("#sidebarToggle");

  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"]/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])
    );

  const eventsOfType = (t) => EVENTS.filter((e) => e.type === t);
  const fileSafe = (s) => String(s || "records").replace(/[\\/:*?"<>|]/g, "_");
  const opLabel = (op) =>
    op.known ? `${op.name || op.text || ""}${op.skill ? op.skill : ""}` : op.text || op.name || "";

  // ---------- Tabs ----------
  function renderTabs() {
    tabsEl.innerHTML = "";
    [HOME_TAB].concat(DATA.types, [OP_TAB]).forEach((t) => {
      const b = document.createElement("button");
      const active = t === state.type && !state.query.trim();
      b.className = "tab" + (active ? " active" : "");
      b.textContent = typeLabel(t);
      b.onclick = () => {
        state.type = t;
        state.query = "";
        searchEl.value = "";
        if (t !== OP_TAB && t !== HOME_TAB) {
          const first = eventsOfType(t)[0];
          state.eventId = first ? first.id : null;
        }
        render();
      };
      tabsEl.appendChild(b);
    });
  }

  // ---------- Sidebar (with 二级目录) ----------
  function sideItem(e, showPrefix, isChild) {
    const d = document.createElement("div");
    d.className = "side-item" + (e.id === state.eventId ? " active" : "") + (isChild ? " child" : "");
    const badge = showPrefix && e.prefix ? `<span class="badge">${esc(e.prefix)}</span>` : "";
    d.innerHTML = `<span>${esc(e.name)}</span>${badge}`;
    d.onclick = () => {
      state.eventId = e.id;
      sideEl.classList.remove("open");
      location.hash = encodeURIComponent(e.id);
      render();
    };
    return d;
  }

  function renderSidebar() {
    sideEl.innerHTML = "";
    const list = eventsOfType(state.type);
    const showPrefix = state.type === "SS" || state.type === "故事集";
    // keep the active event's parent group open
    const active = byId[state.eventId];
    if (active && active.parent) state.collapsed.delete(active.parent);

    const label = document.createElement("div");
    label.className = "side-group-label";
    label.textContent = typeLabel(state.type);
    sideEl.appendChild(label);

    for (let i = 0; i < list.length; ) {
      const e = list[i];
      if (!e.parent) {
        sideEl.appendChild(sideItem(e, showPrefix, false));
        i++;
        continue;
      }
      const parent = e.parent;
      const children = [];
      while (i < list.length && list[i].parent === parent) children.push(list[i++]);
      const collapsed = state.collapsed.has(parent);
      const head = document.createElement("div");
      head.className = "side-parent" + (collapsed ? " collapsed" : "");
      head.innerHTML = `<span class="caret">▾</span><span>${esc(parent)}</span><span class="pcount">${children.length}</span>`;
      head.onclick = () => {
        if (collapsed) state.collapsed.delete(parent);
        else state.collapsed.add(parent);
        render();
      };
      sideEl.appendChild(head);
      if (!collapsed) children.forEach((c) => sideEl.appendChild(sideItem(c, showPrefix, true)));
    }
  }

  // ---------- Operator cluster ----------
  function opHtml(op) {
    const rawLabel = opLabel(op);
    const label = rawLabel;
    const nameClass =
      label.length >= 9 ? " op-name-xs" : label.length >= 7 ? " op-name-sm" : "";
    const nameText = op.known
      ? `<b>${esc(op.name)}</b>${op.skill ? esc(op.skill) : ""}`
      : `<b>${esc(label)}</b>`;
    if (op.avatar) {
      const skill = op.skillIcon
        ? `<img class="skill" src="${esc(op.skillIcon)}" alt="" loading="lazy" onerror="this.remove()">`
        : "";
      return `<div class="op">
        <div class="op-avatar">
          <img class="face" src="${esc(op.avatar)}" alt="${esc(op.name)}" loading="lazy"
               onerror="this.style.visibility='hidden'">
          ${skill}
        </div>
        <div class="op-name${nameClass}" title="${esc(label)}">${nameText}</div>
      </div>`;
    }
    return `<div class="op">
      <div class="op-avatar unknown">${esc(op.text)}</div>
      <div class="op-name${nameClass}" title="${esc(label)}">${nameText}</div>
    </div>`;
  }

  function modeTag(mode) {
    if (mode === "普通") return `<span class="tag mode-normal">普通</span>`;
    if (mode === "突袭") return `<span class="tag mode-raid">突袭</span>`;
    return `<span class="tag mode-other">${esc(mode)}</span>`;
  }

  function rowHtml(r, stageName = "", showStage = true) {
    const stageParts = String(stageName || "").split(" / ");
    const stageLabel =
      showStage && stageName
        ? stageParts.length > 1
          ? `<strong>${esc(stageParts[0])}</strong><small>${esc(stageParts.slice(1).join(" / "))}</small>`
          : `<strong>${esc(stageName)}</strong>`
        : "";
    const pplTag =
      r.ppl === 0
        ? `<span class="tag noop">无需干员</span>`
        : `<span class="tag ppl">${r.ppl == null ? "?" : esc(r.ppl)} 人</span>`;
    const tags = [
      modeTag(r.mode),
      pplTag,
      r.variant ? `<span class="tag variant">${esc(r.variant)}</span>` : "",
    ].join("");
    const ops = r.ops.length
      ? r.ops.map(opHtml).join("")
      : `<span class="ops-note">${r.ppl === 0 ? "无需干员" : "—"}</span>`;
    const bv = r.bvUrl
      ? `<a class="bv-btn" href="${esc(r.bvUrl)}" target="_blank" rel="noopener">▶ ${esc(r.bv || "BV")}</a>`
      : r.bv ? `<span class="bv-btn disabled">${esc(r.bv)}</span>` : "";
    const remark = r.remark ? `<div class="remark">${esc(r.remark)}</div>` : "";
    return `<div class="row">
      <div class="row-stage">${stageLabel}</div>
      <div class="row-tags">${tags}</div>
      <div class="ops">${ops}</div>
      <div class="row-meta">
        <div class="author">${esc(r.author || "—")}</div>
        <div class="date">${esc(r.date || "")}</div>
        ${remark}
      </div>
      <div class="row-video">${bv}</div>
    </div>`;
  }

  function stageHtml(s) {
    if (!s.records.length) {
      return `<section class="stage">
        <div class="row empty-row">
          <div class="row-stage"><strong>${esc(s.name)}</strong></div>
          <div class="row-empty-text">暂无记录</div>
        </div>
      </section>`;
    }
    const rows = s.records.map((r, i) => rowHtml(r, s.name, i === 0)).join("");
    return `<section class="stage">
      ${rows}
    </section>`;
  }

  // ---------- Event view ----------
  function renderEvent() {
    const e = byId[state.eventId];
    if (!e) {
      contentEl.innerHTML = `<div class="empty">请选择左侧的活动 / 关卡。</div>`;
      return;
    }
    let lastSub = null, body = "";
    for (const s of e.stages) {
      if (s.sub && s.sub !== lastSub) {
        body += `<h3 class="subhead">${esc(s.sub)}</h3>`;
        lastSub = s.sub;
      }
      body += stageHtml(s);
    }
    contentEl.innerHTML =
      `<div class="event-head"><h2>${esc(e.name)}</h2>
        <span class="meta">${typeLabel(e.type)} · ${e.stages.length} 关卡 · ${e.count} 条记录</span>
        <button class="export-btn" type="button" data-export-event="${esc(e.id)}">导出记录</button></div>` +
      `<div class="records-chart">
        <div class="chart-head">
          <span>关卡</span><span>模式</span><span>编队</span><span>作者 / 日期</span><span>视频</span>
        </div>
        ${body}
      </div>`;
    window.scrollTo(0, 0);
  }

  // ---------- Feed (首页 + search): record list with context, paginated ----------
  function feedItemHtml(it) {
    return `<div class="feed-item" data-ev="${esc(it.evId)}">
      ${rowHtml(it.rec, `${it.ev} / ${it.stage}`, true)}
    </div>`;
  }

  function feedHtml(items, page, title, metaPrefix) {
    const total = items.length;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    page = Math.min(Math.max(0, page), pages - 1);
    const slice = items.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
    const pager = `<div class="pager">
      <button class="pg-btn" ${page <= 0 ? "disabled" : ""} data-pg="${page - 1}">← 上一页</button>
      <span class="pg-info">第 ${page + 1} / ${pages} 页</span>
      <button class="pg-btn" ${page >= pages - 1 ? "disabled" : ""} data-pg="${page + 1}">下一页 →</button>
    </div>`;
    return (
      `<div class="event-head"><h2>${esc(title)}</h2>
        <span class="meta">${metaPrefix} · 共 ${total} 条 · 按日期倒序</span></div>` +
      pager + `<div class="records-chart feed-chart">
        <div class="chart-head">
          <span>关卡</span><span>模式</span><span>编队</span><span>作者 / 日期</span><span>视频</span>
        </div>
        ${slice.map(feedItemHtml).join("")}
      </div>` + pager
    );
  }

  function renderHome() {
    contentEl.innerHTML = feedHtml(BY_DATE, state.homePage, "首页 · 最新记录", "全部记录");
    window.scrollTo(0, 0);
  }

  // ---------- Search (global, all records, date desc) ----------
  function matchRec(r, stage, q) {
    if (stage.toLowerCase().includes(q)) return true;
    if ((r.author || "").toLowerCase().includes(q)) return true;
    if ((r.bv || "").toLowerCase().includes(q)) return true;
    return r.ops.some(
      (o) => (o.text || "").toLowerCase().includes(q) || (o.name || "").toLowerCase().includes(q)
    );
  }

  function renderSearch() {
    const q = state.query.trim().toLowerCase();
    const hits = BY_DATE.filter((it) => matchRec(it.rec, it.stage, q));
    if (!hits.length) {
      contentEl.innerHTML = `<div class="empty">没有找到与“${esc(state.query)}”匹配的记录。</div>`;
      return;
    }
    contentEl.innerHTML = feedHtml(hits, state.searchPage, `搜索：${state.query}`, "全部记录中命中");
    window.scrollTo(0, 0);
  }

  // ---------- 干员统计 ----------
  function renderOperators() {
    const cards = OPS.map(
      (o) => `<div class="op-card" data-op="${esc(o.name)}" title="点击查看 ${esc(o.name)} 的全部记录">
        <div class="op-avatar big">
          <img class="face" src="${esc(o.avatar)}" alt="${esc(o.name)}" loading="lazy"
               onerror="this.style.visibility='hidden'">
          <span class="op-count">${o.count}</span>
        </div>
        <div class="op-name"><b>${esc(o.name)}</b></div>
      </div>`
    ).join("");
    contentEl.innerHTML =
      `<div class="event-head"><h2>干员统计</h2>
        <span class="meta">共 ${OPS.length} 名干员 · 按记录数从多到少 · 点击干员查看其全部记录</span></div>` +
      `<div class="op-grid">${cards}</div>`;
    window.scrollTo(0, 0);
  }

  function roundedRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function drawFitText(ctx, text, x, y, maxWidth, baseSize, weight = 700, color = "#10201f") {
    let size = baseSize;
    do {
      ctx.font = `${weight} ${size}px "Microsoft YaHei", "PingFang SC", sans-serif`;
      if (ctx.measureText(text).width <= maxWidth || size <= 9) break;
      size -= 1;
    } while (true);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function loadImage(src) {
    return new Promise((resolve) => {
      if (!src) return resolve(null);
      let done = false;
      const img = new Image();
      img.crossOrigin = "anonymous";
      const finish = (value) => {
        if (done) return;
        done = true;
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), 4500);
      img.onload = () => {
        clearTimeout(timer);
        finish(img);
      };
      img.onerror = () => {
        clearTimeout(timer);
        finish(null);
      };
      img.src = src;
    });
  }

  async function exportEventChart(eventId) {
    const e = byId[eventId];
    if (!e) return;

    const cols = { stage: 42, mode: 220, ops: 360, meta: 1020, video: 1304 };
    const width = 1540;
    const margin = 34;
    const rowGap = 0;
    const headerH = 150;
    const tableHeadH = 46;
    const rowBase = 116;
    const opStepX = 86;
    const opStepY = 92;
    const opPerLine = 7;
    const avatar = 58;
    const rows = [];
    for (const stage of e.stages) {
      if (!stage.records.length) {
        rows.push({ stage, record: null, showStage: true, h: 78 });
        continue;
      }
      stage.records.forEach((record, i) => {
        const lines = Math.max(1, Math.ceil((record.ops || []).length / opPerLine));
        rows.push({ stage, record, showStage: i === 0, h: Math.max(rowBase, 34 + lines * opStepY) });
      });
    }
    const height = headerH + tableHeadH + rows.reduce((sum, row) => sum + row.h + rowGap, 0) + margin;

    const canvas = document.createElement("canvas");
    const scale = 2;
    canvas.width = width * scale;
    canvas.height = height * scale;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    ctx.textBaseline = "top";

    const light = document.documentElement.dataset.theme === "light";
    const bg = light ? "#f5f8f7" : "#0c1214";
    const panel = light ? "#ffffff" : "#101719";
    const head = light ? "#eafbf7" : "#14312e";
    const border = light ? "#d6e2df" : "#243236";
    const text = light ? "#10201f" : "#edf8f5";
    const muted = light ? "#657875" : "#94aaa6";
    const chip = light ? "#e8f2f0" : "#1b272a";
    const accent = "#35e6bf";
    const raid = "#ff6585";

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = light ? "rgba(24,83,72,.08)" : "rgba(53,230,191,.08)";
    ctx.lineWidth = 1;
    for (let x = 0; x < width; x += 34) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
    }
    for (let y = 0; y < height; y += 34) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
    }

    ctx.fillStyle = text;
    ctx.font = '900 34px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText(e.name, margin, 34);
    ctx.fillStyle = muted;
    ctx.font = '700 15px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText(`${typeLabel(e.type)} · ${e.stages.length} 关卡 · ${e.count} 条记录`, margin, 84);

    const tableX = margin;
    const tableY = headerH;
    const tableW = width - margin * 2;
    roundedRect(ctx, tableX, tableY, tableW, height - tableY - margin, 12);
    ctx.fillStyle = panel;
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.stroke();

    ctx.fillStyle = head;
    ctx.fillRect(tableX, tableY, tableW, tableHeadH);
    ctx.fillStyle = muted;
    ctx.font = '800 14px "Microsoft YaHei", "PingFang SC", sans-serif';
    ["关卡", "模式", "编队", "作者 / 日期", "视频"].forEach((label, i) => {
      const x = [cols.stage, cols.mode, cols.ops, cols.meta, cols.video][i];
      ctx.fillText(label, x, tableY + 15);
    });

    const images = new Map();
    const urls = new Set();
    rows.forEach(({ record }) => {
      (record?.ops || []).forEach((op) => {
        if (op.avatar) urls.add(op.avatar);
        if (op.skillIcon) urls.add(op.skillIcon);
      });
    });
    await Promise.all([...urls].map(async (url) => images.set(url, await loadImage(url))));

    let y = tableY + tableHeadH;
    for (const row of rows) {
      ctx.strokeStyle = border;
      ctx.beginPath();
      ctx.moveTo(tableX, y);
      ctx.lineTo(tableX + tableW, y);
      ctx.stroke();

      if (row.showStage) drawFitText(ctx, row.stage.name, cols.stage, y + 36, 150, 22, 900, text);
      if (!row.record) {
        ctx.fillStyle = muted;
        ctx.font = '700 15px "Microsoft YaHei", "PingFang SC", sans-serif';
        ctx.fillText("暂无记录", cols.mode, y + 30);
        y += row.h;
        continue;
      }

      const record = row.record;
      const modeColor = record.mode === "突袭" ? raid : accent;
      roundedRect(ctx, cols.mode, y + 28, 72, 28, 8);
      ctx.fillStyle = record.mode === "突袭" ? "rgba(255,101,133,.18)" : "rgba(53,230,191,.20)";
      ctx.fill();
      ctx.fillStyle = modeColor;
      ctx.font = '900 14px "Microsoft YaHei", "PingFang SC", sans-serif';
      ctx.fillText(record.mode || "其他", cols.mode + 18, y + 34);
      roundedRect(ctx, cols.mode, y + 62, 72, 28, 8);
      ctx.fillStyle = chip;
      ctx.fill();
      ctx.fillStyle = text;
      ctx.fillText(record.ppl == null ? "? 人" : `${record.ppl} 人`, cols.mode + 20, y + 68);

      (record.ops || []).forEach((op, idx) => {
        const ox = cols.ops + (idx % opPerLine) * opStepX;
        const oy = y + 18 + Math.floor(idx / opPerLine) * opStepY;
        const img = images.get(op.avatar);
        roundedRect(ctx, ox, oy, avatar, avatar, 10);
        ctx.fillStyle = light ? "#edf3f1" : "#1c292c";
        ctx.fill();
        ctx.save();
        roundedRect(ctx, ox, oy, avatar, avatar, 10);
        ctx.clip();
        if (img) ctx.drawImage(img, ox, oy, avatar, avatar);
        else {
          ctx.fillStyle = muted;
          ctx.font = '800 13px "Microsoft YaHei", sans-serif';
          ctx.fillText(opLabel(op).slice(0, 2), ox + 15, oy + 22);
        }
        ctx.restore();
        const skill = images.get(op.skillIcon);
        if (skill) {
          roundedRect(ctx, ox - 5, oy + avatar - 24, 26, 26, 6);
          ctx.fillStyle = light ? "#fff" : "#09100f";
          ctx.fill();
          ctx.drawImage(skill, ox - 4, oy + avatar - 23, 24, 24);
        }
        drawFitText(ctx, opLabel(op), ox - 8, oy + avatar + 8, 76, 13, 800, text);
      });

      drawFitText(ctx, record.author || "—", cols.meta, y + 35, 230, 16, 900, text);
      ctx.fillStyle = muted;
      ctx.font = '700 14px "Microsoft YaHei", "PingFang SC", sans-serif';
      ctx.fillText(record.date || "", cols.meta, y + 58);
      if (record.remark) {
        ctx.font = '700 12px "Microsoft YaHei", "PingFang SC", sans-serif';
        ctx.fillText(record.remark, cols.meta, y + 80);
      }
      if (record.bv) {
        roundedRect(ctx, cols.video, y + 42, 150, 34, 8);
        ctx.fillStyle = accent;
        ctx.fill();
        drawFitText(ctx, `▶ ${record.bv}`, cols.video + 14, y + 51, 122, 13, 900, "#0b0e12");
      }
      y += row.h;
    }

    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${fileSafe(e.name)}-少人记录.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    }, "image/png");
  }

  function render() {
    renderTabs();
    const noSidebar = state.query.trim() || state.type === HOME_TAB || state.type === OP_TAB;
    layoutEl.classList.toggle("no-side", !!noSidebar);
    layoutEl.classList.toggle("has-side", !noSidebar);
    if (noSidebar) layoutEl.classList.remove("side-collapsed");
    else setSidebarCollapsed(getSavedSidebarCollapsed());
    if (state.query.trim()) {
      sideEl.innerHTML = "";
      renderSearch();
      return;
    }
    if (state.type === HOME_TAB) {
      sideEl.innerHTML = "";
      renderHome();
      return;
    }
    if (state.type === OP_TAB) {
      sideEl.innerHTML = "";
      renderOperators();
      return;
    }
    if (!state.eventId || !byId[state.eventId] || byId[state.eventId].type !== state.type) {
      const first = eventsOfType(state.type)[0];
      state.eventId = first ? first.id : null;
    }
    renderSidebar();
    renderEvent();
  }

  // ---------- Wire up ----------
  function setTheme(theme) {
    const next = theme === "light" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    if (themeToggleEl) themeToggleEl.textContent = next === "light" ? "☀" : "☾";
    try { localStorage.setItem("recordTheme", next); } catch (_) {}
  }
  let savedTheme = "dark";
  try { savedTheme = localStorage.getItem("recordTheme") || savedTheme; } catch (_) {}
  const queryTheme = new URLSearchParams(location.search).get("theme");
  if (queryTheme === "light" || queryTheme === "dark") savedTheme = queryTheme;
  setTheme(savedTheme);
  if (themeToggleEl) {
    themeToggleEl.onclick = () => {
      const current = document.documentElement.dataset.theme === "light" ? "light" : "dark";
      setTheme(current === "light" ? "dark" : "light");
    };
  }
  function getSavedSidebarCollapsed() {
    try { return localStorage.getItem("sidebarCollapsed") === "1"; } catch (_) { return false; }
  }
  function setSidebarCollapsed(collapsed) {
    const canCollapse = layoutEl.classList.contains("has-side");
    layoutEl.classList.toggle("side-collapsed", canCollapse && !!collapsed);
    if (sidebarToggleEl) sidebarToggleEl.textContent = canCollapse && collapsed ? "›" : "‹";
    try { localStorage.setItem("sidebarCollapsed", collapsed ? "1" : "0"); } catch (_) {}
  }
  setSidebarCollapsed(getSavedSidebarCollapsed());
  if (sidebarToggleEl) {
    sidebarToggleEl.onclick = () => setSidebarCollapsed(!layoutEl.classList.contains("side-collapsed"));
  }

  let t;
  searchEl.addEventListener("input", (e) => {
    clearTimeout(t);
    const v = e.target.value;
    t = setTimeout(() => {
      state.query = v;
      state.searchPage = 0;
      render();
    }, 160);
  });
  $("#menuToggle").onclick = () => sideEl.classList.toggle("open");

  // delegated clicks: pager buttons, operator cards, feed context -> event
  contentEl.addEventListener("click", (ev) => {
    const exportBtn = ev.target.closest(".export-btn");
    if (exportBtn && exportBtn.dataset.exportEvent) {
      exportEventChart(exportBtn.dataset.exportEvent);
      return;
    }
    const pg = ev.target.closest(".pg-btn");
    if (pg && !pg.hasAttribute("disabled")) {
      const p = +pg.dataset.pg;
      if (state.query.trim()) state.searchPage = p;
      else state.homePage = p;
      render();
      return;
    }
    const card = ev.target.closest(".op-card");
    if (card && card.dataset.op) {
      state.query = card.dataset.op;
      searchEl.value = card.dataset.op;
      state.searchPage = 0;
      render();
      return;
    }
    if (ev.target.closest(".bv-btn")) return;
    const ctx = ev.target.closest(".feed-item");
    if (ctx && ctx.dataset.ev && byId[ctx.dataset.ev]) {
      state.query = "";
      searchEl.value = "";
      state.eventId = ctx.dataset.ev;
      state.type = byId[ctx.dataset.ev].type;
      location.hash = encodeURIComponent(ctx.dataset.ev);
      render();
    }
  });

  function applyHash() {
    const id = decodeURIComponent((location.hash || "").slice(1));
    if (id.startsWith("q=")) {
      state.query = id.slice(2);
      searchEl.value = state.query;
      state.searchPage = 0;
      return true;
    }
    if (id === OP_TAB || id === HOME_TAB) {
      state.type = id;
      state.query = "";
      searchEl.value = "";
      return true;
    }
    if (id && byId[id]) {
      state.query = "";
      searchEl.value = "";
      state.eventId = id;
      state.type = byId[id].type;
      return true;
    }
    return false;
  }
  window.addEventListener("hashchange", () => {
    if (applyHash()) render();
  });

  applyHash(); // honor deep-link, else default 首页
  render();
})();
