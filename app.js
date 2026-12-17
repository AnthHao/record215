(function () {
  "use strict";
  if (!window.DATA?.fiveStars) {
    document.getElementById("content").textContent = "请先在项目根目录运行 python build_site.py 生成数据，然后刷新页面。";
    return;
  }
  const DATA = window.DATA;
  const EVENTS = DATA.events;
  const OPS = DATA.operatorStats || [];
  const HOME_TAB = "首页";
  const OP_TAB = "干员统计";
  const FIVE_TAB = "五星独享";
  const FIVE = DATA.fiveStars;
  const YEARS = [...new Set(FIVE.map(o => o.released.slice(0, 4)))];
  const PAGE_SIZE = 20;
  const TYPE_LABELS = { SS: "SideStory" };
  const typeLabel = (t) => TYPE_LABELS[t] || t;
  const byId = Object.fromEntries(EVENTS.map((e) => [e.id, e]));

  // flat record index (for 首页 + search)
  const ALL_RECORDS = [];
  for (const e of EVENTS)
    for (const s of e.stages)
      for (const r of s.records)
        ALL_RECORDS.push({ evId: e.id, ev: e.name, type: e.type, stage: [s.name,s.title].filter(Boolean).join(" · "), rec: r });
  const BY_DATE = ALL_RECORDS.slice().sort(
    (a, b) => b.rec.id.localeCompare(a.rec.id)
  );

  const state = {
    type: HOME_TAB, eventId: null, query: "", homePage: 0, searchPage: 0,
    collapsed: new Set(), hideOld: true, year: "", descending: false, exact: false,
  };

  const $ = (s) => document.querySelector(s);
  const tabsEl = $("#typeTabs");
  const sideEl = $("#sidebar");
  const layoutEl = $(".layout");
  const contentEl = $("#content");
  const searchEl = $("#search");

  const toggle = $("#hideOld");
  try { state.hideOld = localStorage.getItem("215.hideOld") !== "false"; } catch {}
  toggle.checked = state.hideOld;
  const visible = r => !state.hideOld || !r.old;

  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"]/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])
    );

  const eventsOfType = (t) => EVENTS.filter((e) => e.type === t);

  // ---------- Tabs ----------
  function renderTabs() {
    tabsEl.innerHTML = "";
    [HOME_TAB].concat(DATA.types, [OP_TAB, FIVE_TAB]).forEach((t) => {
      const b = document.createElement("button");
      const active = t === state.type && !state.query.trim();
      b.className = "tab" + (active ? " active" : "");
      b.textContent = typeLabel(t);
      b.onclick = () => {
        clearTimeout(tSearch);
        state.type = t;
        state.exact = false;
        state.query = "";
        searchEl.value = "";
        if (![HOME_TAB, OP_TAB, FIVE_TAB].includes(t)) {
          const first = eventsOfType(t)[0];
          state.eventId = first ? first.id : null;
        }
        const dest = [HOME_TAB, OP_TAB, FIVE_TAB].includes(t) ? t : state.eventId;
        location.hash = encodeURIComponent(dest);
        render();
      };
      tabsEl.appendChild(b);
    });
    const active = tabsEl.querySelector(".active");
    if (active) tabsEl.scrollLeft = Math.max(0, active.offsetLeft - tabsEl.clientWidth / 2);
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
    const nameText = op.known
      ? `<b>${esc(op.name)}</b>${op.skill ? esc(op.skill) : ""}`
      : esc(op.text);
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
        <div class="op-name">${nameText}</div>
      </div>`;
    }
    return `<div class="op">
      <div class="op-avatar unknown">${esc(op.text)}</div>
      <div class="op-name">${nameText}</div>
    </div>`;
  }

  function modeTag(mode) {
    if (mode === "普通") return `<span class="tag mode-normal">普通</span>`;
    if (mode === "突袭") return `<span class="tag mode-raid">突袭</span>`;
    return `<span class="tag mode-other">${esc(mode)}</span>`;
  }

  function rowHtml(r) {
    const pplTag =
      r.ppl === 0
        ? `<span class="tag noop">无需干员</span>`
        : `<span class="tag ppl">${r.ppl == null ? "?" : esc(r.ppl)} 人</span>`;
    const tags = [
      modeTag(r.mode),
      pplTag,
      r.old ? '<span class="tag obsolete">旧纪录</span>' : "",
    ].join("");
    const ops = r.ops.length
      ? r.ops.map(opHtml).join("")
      : `<span class="ops-note">${r.ppl === 0 ? "无需干员" : "—"}</span>`;
    return `<div class="row${r.old ? " is-old" : ""}">
      <div class="row-tags">${tags}</div>
      <div class="ops">${ops}</div>
      <div class="row-meta">
        <div class="author">${esc(r.author || "—")}</div>
        <div class="date">收录于 ${esc(r.date)}</div>
        <a class="source" href="${esc(r.source)}" target="_blank" rel="noopener">ArkRec 关卡 ↗</a>
      </div>
    </div>`;
  }

  function stageHtml(s) {
    const records = s.records.filter(visible);
    const heading = esc([s.name, s.title].filter(Boolean).join(" · "));
    if (!records.length) {
      return `<section class="stage">
        <div class="stage-title">${heading}</div>
        <div class="empty-row">${s.records.length ? "暂无现行纪录" : "暂无纪录"}</div>
      </section>`;
    }
    const rows = records.map(rowHtml).join("");
    return `<section class="stage">
      <div class="stage-title">${heading}</div>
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
        <span class="meta">${typeLabel(e.type)} · ${e.stages.length} 关卡 · ${e.count} 条现行纪录</span></div>` +
      body;
    window.scrollTo(0, 0);
  }

  // ---------- Feed (首页 + search): record list with context, paginated ----------
  function feedItemHtml(it) {
    return `<div class="feed-item">
      <div class="feed-ctx" data-ev="${esc(it.evId)}">
        <span class="ctx-ev">${esc(it.ev)}</span>
        <span class="ctx-stage">${esc(it.stage)}</span>
        <span class="ctx-type">${esc(typeLabel(it.type))}</span>
      </div>
      ${rowHtml(it.rec)}
    </div>`;
  }

  function feedHtml(items, page, title, metaPrefix) {
    const current = items.filter(it => !it.rec.old).length;
    items = items.filter(it => visible(it.rec));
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
        <span class="meta">${metaPrefix} · 现行 ${current} 条${state.hideOld ? "" : " · 旧纪录仅供查阅"} · 按收录时间倒序</span></div>` +
      (total ? pager + slice.map(feedItemHtml).join("") + pager : '<div class="empty">暂无现行纪录</div>')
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
    return r.ops.some(
      (o) => (o.text || "").toLowerCase().includes(q) || (o.name || "").toLowerCase().includes(q)
    );
  }

  function renderSearch() {
    const q = state.query.trim().toLowerCase();
    const hits = BY_DATE.filter((it) => state.exact ? it.rec.ops.some(o => o.name === state.query) : matchRec(it.rec, it.stage, q));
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
        <span class="meta">共 ${OPS.length} 名干员 · 仅统计现行纪录，已排除悖论模拟 · 点击干员查看其全部记录</span></div>` +
      `<div class="op-grid">${cards}</div>`;
    window.scrollTo(0, 0);
  }

  function renderFive() {
    const roster = FIVE.filter(o => o.released.startsWith(state.year));
    if (state.descending) roster.sort((a,b) => b.released.localeCompare(a.released));
    const filters = ["", ...YEARS].map(y =>
      `<button data-year="${y}" aria-pressed="${state.year === y}">${y || "全部"}</button>`).join("");
    const tiles = roster.map(o => {
      const label = esc(`${o.name} · ${o.released} 实装 · ${o.count} 条独享纪录`);
      return `<button class="portrait" data-five="${esc(o.name)}" title="${label}" aria-label="${label}">
        <img src="${esc(o.avatar)}" alt="${esc(o.name)}" loading="lazy">
        <span>${o.count}</span>
      </button>`;
    }).join("");
    contentEl.innerHTML = `<section class="five">
      <div class="event-head"><h2>五星独享纪录</h2><span class="meta">${roster.length} 名干员 · 突袭等效普通只计一次 · 不含旧纪录和悖论模拟</span></div>
      <div class="filters"><div class="years" role="group" aria-label="实装年份">${filters}</div>
        <button data-sort>实装时间 ${state.descending ? "↓ 从晚到早" : "↑ 从早到晚"}</button></div>
      <div class="portraits">${tiles}</div>
      <p class="footnote">数据来自 <a href="https://wiki.arkrec.com/exclusive-records" target="_blank" rel="noopener">ArkRec 独享纪录 ↗</a> · 更新于 ${esc(DATA.generatedAt.slice(0,10))} · 头像来自 PRTS</p>
    </section>`;
    window.scrollTo(0,0);
  }

  function showExclusive(name) {
    const o = FIVE.find(item => item.name === name);
    const dialog = $("#details");
    $("#detailName").textContent = o.name;
    $("#detailInfo").textContent = `${o.released} 实装 · ${o.count} 条独享纪录`;
    $("#detailList").innerHTML = o.hits.map(hit =>
      `<a href="${esc(hit.source)}" target="_blank" rel="noopener">
        <span>${esc(hit.episode)} · ${esc(hit.stage)} ${esc(hit.title)}</span>
        ${modeTag(hit.mode)}<span>↗</span></a>`
    ).join("") || '<div class="empty">暂无独享纪录</div>';
    dialog.showModal();
    $("#detailList").scrollTop = 0;
  }

  function render() {
    renderTabs();
    const noSidebar = state.query.trim() || [HOME_TAB, OP_TAB, FIVE_TAB].includes(state.type);
    layoutEl.classList.toggle("no-side", !!noSidebar);
    toggle.parentElement.hidden = !state.query.trim() && [OP_TAB, FIVE_TAB].includes(state.type);
    if (noSidebar) sideEl.classList.remove("open");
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
    if (state.type === FIVE_TAB) {
      sideEl.innerHTML = "";
      renderFive();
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
  toggle.onchange = () => {
    state.hideOld = toggle.checked;
    try { localStorage.setItem("215.hideOld", String(state.hideOld)); } catch {}
    state.homePage = state.searchPage = 0;
    render();
  };
  let tSearch;
  searchEl.addEventListener("input", (e) => {
    clearTimeout(tSearch);
    const v = e.target.value;
    tSearch = setTimeout(() => {
      state.exact = false;
      state.query = v;
      state.searchPage = 0;
      render();
    }, 160);
  });
  $("#menuToggle").onclick = () => sideEl.classList.toggle("open");

  // delegated clicks: pager buttons, operator cards, feed context -> event
  contentEl.addEventListener("click", (ev) => {
    const tile = ev.target.closest("[data-five]");
    if (tile) return showExclusive(tile.dataset.five);
    const filter = ev.target.closest("[data-year], [data-sort]");
    if (filter) {
      if (filter.hasAttribute("data-year")) state.year = filter.dataset.year;
      else state.descending = !state.descending;
      renderFive();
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
      state.exact = true;
      state.query = card.dataset.op;
      searchEl.value = card.dataset.op;
      state.searchPage = 0;
      render();
      return;
    }
    const ctx = ev.target.closest(".feed-ctx");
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
    state.exact = false;
    if (id.startsWith("q=")) {
      state.query = id.slice(2);
      searchEl.value = state.query;
      state.searchPage = 0;
      return true;
    }
    if ([HOME_TAB, OP_TAB, FIVE_TAB].includes(id)) {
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
