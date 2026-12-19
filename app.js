(function () {
  "use strict";
  if (!window.DATA?.roster) {
    document.getElementById("content").textContent = location.protocol === "file:"
      ? "请先在项目根目录运行 python build_site.py 生成数据，然后刷新页面。"
      : "纪录数据暂时无法加载，请稍后刷新页面。";
    return;
  }
  const DATA = window.DATA;
  const EVENTS = DATA.events;
  const HOME_TAB = "首页";
  const EXCLUSIVE_TAB = "独享纪录";
  const PLAYERS_TAB = "攻略者";
  const standAlone = [HOME_TAB, EXCLUSIVE_TAB, PLAYERS_TAB];
  const ROSTER = DATA.roster;
  const YEARS = [...new Set(ROSTER.map(o => o.released.slice(0, 4)))];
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
  const recordsById = new Map(ALL_RECORDS.map(it => [it.rec.id, it.rec]));
  // Fixed-width Beijing timestamps are sortable without browser time zone conversion.
  const newestFirst = (a, b) => (b.published || "").localeCompare(a.published || "");
  const BY_DATE = ALL_RECORDS.slice().sort((a, b) => newestFirst(a.rec, b.rec));
  const servers = [...new Set(BY_DATE.map(it => it.rec.server).filter(Boolean))].sort();
  const defaultPlayers = () => ({
    name: "", kind: "", start: "", end: "", servers: new Set(), sort: "most", page: 0,
  });

  const state = {
    type: HOME_TAB, eventId: null, query: "", homePage: 0, searchPage: 0,
    collapsed: new Set(), hideOld: true, year: "", fiveOnly: false, sort: "releaseAsc",
    players: defaultPlayers(), player: "", playerPage: 0,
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
    [HOME_TAB].concat(DATA.types, [EXCLUSIVE_TAB, PLAYERS_TAB]).forEach((t) => {
      const b = document.createElement("button");
      const active = t === state.type && !state.query.trim();
      b.className = "tab" + (active ? " active" : "");
      b.textContent = typeLabel(t);
      b.onclick = () => {
        clearTimeout(tSearch);
        state.type = t;
        state.query = "";
        searchEl.value = "";
        state.player = "";
        if (!standAlone.includes(t)) {
          const first = eventsOfType(t)[0];
          state.eventId = first ? first.id : null;
        }
        const dest = standAlone.includes(t) ? t : state.eventId;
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

  const isPost = r => /^https?:\/\/(t\.bilibili\.com|(?:www\.)?skland\.com)\//i.test(r.source);
  function publication(r) {
    return r.published ? `<time title="北京时间">${isPost(r) ? "发帖" : "发布"}于 ${esc(r.published)}</time>` : "发布时间未知";
  }

  function videoLink(r) {
    if (!r?.source) return '<span class="unavailable">暂无原址</span>';
    const post = isPost(r);
    return `<a class="source" href="${esc(r.source)}" target="_blank" rel="noopener noreferrer">${post ? "查看原帖" : "观看视频"} ↗</a>`;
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
        <div class="author">${authorLink(r.author)}</div>
        <div class="date">${publication(r)}</div>
        ${videoLink(r)}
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
        <span class="meta">${typeLabel(e.type)} · ${e.stages.length} 关卡 · ${e.count} 条现行纪录 · 北京时间</span></div>` +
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
      (title ? `<div class="event-head"><h2>${esc(title)}</h2>
        <span class="meta">${metaPrefix} · 现行 ${current} 条${state.hideOld ? "" : " · 旧纪录仅供查阅"} · 按发布时间倒序（北京时间）</span></div>` : "") +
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
    if (byAuthor.get(r.author)?.search.includes(q)) return true;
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

  function renderExclusive() {
    const roster = ROSTER.filter(o => o.released.startsWith(state.year) && (!state.fiveOnly || o.star === 5));
    // Stable sort retains the original release order on ties, including zero.
    const orders = {
      releaseAsc: ["实装时间 ↑ 从早到晚", (a,b) => a.released.localeCompare(b.released)],
      releaseDesc: ["实装时间 ↓ 从晚到早", (a,b) => b.released.localeCompare(a.released)],
      countDesc: ["纪录数 ↓ 从多到少", (a,b) => b.count - a.count],
      countAsc: ["纪录数 ↑ 从少到多", (a,b) => a.count - b.count],
    };
    roster.sort(orders[state.sort][1]);
    const options = Object.entries(orders).map(([id, [label]]) =>
      `<option value="${id}" ${state.sort === id ? "selected" : ""}>${label}</option>`).join("");
    const filters = ["", ...YEARS].map(y =>
      `<button data-year="${y}" aria-pressed="${state.year === y}">${y || "全部"}</button>`).join("");
    const tiles = roster.map(o => {
      const label = esc(`${o.name} · ${o.star} 星 · ${o.released} 实装 · ${o.count} 条独享纪录`);
      return `<button class="portrait" data-operator="${esc(o.name)}" title="${label}" aria-label="${label}">
        <img src="${esc(o.avatar)}" alt="${esc(o.name)}" loading="lazy">
        <span>${o.count}</span>
      </button>`;
    }).join("");
    contentEl.innerHTML = `<section class="exclusive">
      <div class="event-head"><h2>独享纪录</h2><span class="meta">${roster.length} 名干员 · 突袭等效普通只计一次 · 不含旧纪录和悖论模拟</span></div>
      <div class="filters"><div class="years" role="group" aria-label="实装年份">${filters}</div>
        <div class="roster-controls">
          <label class="toggle"><input type="checkbox" id="fiveOnly" role="switch" ${state.fiveOnly ? "checked" : ""}>仅看五星</label>
          <select id="sortOrder" aria-label="排序方式">${options}</select>
        </div>
      </div>
      <div class="portraits">${tiles}</div>
      <p class="footnote">数据来自 <a href="https://wiki.arkrec.com/exclusive-records" target="_blank" rel="noopener">ArkRec 独享纪录 ↗</a> · 更新于 ${esc(DATA.generatedAt.slice(0,10))} · 头像来自 PRTS</p>
    </section>`;
    window.scrollTo(0,0);
  }

  function showExclusive(name) {
    const o = ROSTER.find(item => item.name === name);
    const dialog = $("#details");
    $("#detailName").textContent = o.name;
    $("#detailInfo").textContent = `${o.released} 实装 · ${o.count} 条独享纪录 · 北京时间`;
    $("#detailList").innerHTML = o.hits.map(hit => {
      const records = hit.recordIds.map(id => recordsById.get(id)).filter(Boolean).sort(newestFirst);
      const links = records.map(r => `<div class="detail-source"><span>${authorLink(r.author)}<br>${publication(r)}</span>${videoLink(r)}</div>`).join("");
      return `<section class="detail-hit"><div class="detail-stage"><b>${esc(hit.episode)} · ${esc(hit.stage)} ${esc(hit.title)}</b>
        ${modeTag(hit.mode)}</div>${links || '<span class="unavailable">暂无原址</span>'}</section>`;
    }).join("") || '<div class="empty">暂无独享纪录</div>';
    dialog.showModal();
    $("#detailList").scrollTop = 0;
  }

  // Build identities before filtering, so a date range never changes the name
  // or hides the other aliases. Original ArkRec credits stay on the records.
  const byAuthor = new Map(), byUid = new Map();
  for (const {rec: {author}} of BY_DATE) {
    if (!author || byAuthor.has(author)) continue;
    const info = DATA.players?.[author] || {};
    const uid = /^[1-9]\d*$/.test(info.uid) ? String(info.uid) : "";
    const player = byUid.get(uid) || {uid, name: author, aliases: new Set()};
    if (uid) byUid.set(uid, player);
    byAuthor.set(author, player);
    player.aliases.add(author);
    for (const alias of info.aliases || []) player.aliases.add(alias);
    if (info.display) player.name = info.display;
    if (/^UC[\w-]{22}$/.test(info.channel)) player.channel = info.channel;
    if (/^https:\/\/i\d+\.hdslb\.com\/bfs\/(?:face\/(?:member\/)?|baselabs\/)[\w.@-]+$/.test(info.face))
      player.face = info.face;
    else if (/^https:\/\/yt3\.(?:googleusercontent|ggpht)\.com\/[\w./=-]+$/.test(info.face))
      player.youtubeFace = info.face;
  }
  for (const p of new Set(byAuthor.values())) {
    p.aliases.delete(p.name);
    p.search = [p.name, ...p.aliases, p.uid].join("\n").toLowerCase();
  }

  function playerHash(p) {
    const id = p ? (p.uid ? "uid/" + p.uid : p.name) : "";
    return "#" + encodeURIComponent(PLAYERS_TAB + (id ? "/" + id : ""));
  }

  function playerFace(p) {
    const url = p.face || p.youtubeFace;
    const img = url ? '<img src="' + esc(url) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">' : "";
    return '<span class="player-face" aria-hidden="true" data-initial="' + esc(Array.from(p.name)[0]) + '">' + img + '</span>';
  }

  function authorLink(name) {
    const p = byAuthor.get(name);
    if (!p) return "—";
    const label = playerFace(p) + "<span>" + esc(p.name) + "</span>";
    if (state.type === PLAYERS_TAB && state.player === p && !state.query.trim())
      return '<span class="author-link">' + label + '</span>';
    return '<a class="author-link" href="' + playerHash(p) + '">' + label + '</a>';
  }

  function filteredRecords() {
    const f = state.players;
    return BY_DATE.filter(({rec, type}) => {
      const day = rec.published?.slice(0, 10) || "";
      return visible(rec) && (!f.kind || type === f.kind) &&
        (!f.start || day >= f.start) && (!f.end || day <= f.end) &&
        (!f.servers.size || f.servers.has(rec.server));
    });
  }

  function rankPlayers(records) {
    const f = state.players, query = f.name.trim().toLowerCase();
    const grouped = new Map();
    for (const {rec} of records) {
      const player = byAuthor.get(rec.author);
      if (!player || !player.search.includes(query)) continue;
      if (!grouped.has(player)) grouped.set(player, {...player, count: 0, latest: rec.published, servers: new Set()});
      const item = grouped.get(player);
      if (!rec.old) item.count++;
      if (rec.server) item.servers.add(rec.server);
    }
    const byCount = (a,b) => b.count - a.count;
    const byDate = (a,b) => b.latest.localeCompare(a.latest);
    return [...grouped.values()].sort((a,b) =>
      (f.sort === "latest" ? byDate(a,b) || byCount(a,b) :
        (f.sort === "fewest" ? -1 : 1) * byCount(a,b) || byDate(a,b)) ||
      a.name.localeCompare(b.name, "zh-CN"));
  }

  function playerFilters(detail) {
    const f = state.players;
    const options = pairs => pairs.map(([v,label]) =>
      `<option value="${esc(v)}">${esc(label)}</option>`).join("");
    return `<div class="player-filters">
      ${detail ? "" : `<label class="player-search">攻略者名称
        <input type="search" id="playerName" placeholder="现名、曾用名或 B 站 UID" autocomplete="off" value="${esc(f.name)}"></label>`}
      <label>关卡分类<select id="playerKind">${options([["","全部关卡"], ...DATA.types.map(t=>[t,typeLabel(t)])])}</select></label>
      <div class="player-dates"><span>视频发布时间（北京时间）</span>
        <div><input type="date" aria-label="开始日期" id="playerStart" value="${esc(f.start)}">
        <span>至</span><input type="date" aria-label="结束日期" id="playerEnd" value="${esc(f.end)}"></div></div>
      ${servers.length ? `<div class="player-servers"><span>服务器</span>
        <div class="filters" role="group" aria-label="服务器">${["", ...servers].map(s =>
          `<button data-server="${esc(s)}" aria-pressed="${s ? f.servers.has(s) : !f.servers.size}">${esc(s || "全部")}</button>`
        ).join("")}</div></div>` : ""}
      <button class="player-reset" type="button">重置筛选</button>
    </div>`;
  }

  function updatePlayers() {
    const f = state.players, out = $("#playerResults");
    const summary = $("#playerSummary");
    if (f.start && f.end && f.start > f.end) {
      summary.textContent = "";
      out.innerHTML = '<div class="empty">开始日期不能晚于结束日期。</div>';
      return;
    }
    const records = filteredRecords();
    if (state.player) {
      const items = records.filter(it => byAuthor.get(it.rec.author) === state.player);
      const count = items.filter(it => !it.rec.old).length;
      summary.textContent = `${count} 条现行纪录${!state.hideOld ? " · 另有 " + (items.length-count) + " 条旧纪录" : ""} · 按发布时间倒序（北京时间）`;
      out.innerHTML = items.length ? feedHtml(items, state.playerPage, "", "") :
        '<div class="empty">没有符合条件的纪录，请调整筛选或关闭「隐藏旧纪录」。</div>';
      return;
    }
    const list = rankPlayers(records);
    const size = 40, pages = Math.max(1, Math.ceil(list.length / size));
    f.page = Math.min(f.page, pages - 1);
    const start = f.page * size;
    summary.textContent = `${list.length} 位攻略者 · ${list.reduce((sum,p)=>sum+p.count,0)} 条现行纪录${state.hideOld ? "" : " · 旧纪录不计数"}`;
    const cards = list.slice(start, start + size).map((p,i) => {
      const rank = start + i + 1;
      return `<a class="player-card" href="${playerHash(p)}" title="${esc(p.name)} · 查看 215 纪录">
        ${playerFace(p)}
        <div class="player-info">
          <strong>${esc(p.name)}</strong>
          <div class="player-count"><b>${p.count}</b> 条纪录 <span>${esc([...p.servers].sort().join(" / "))}</span></div>
          <time datetime="${p.latest.slice(0,10)}">最后活跃 ${p.latest.slice(0,10)}</time>
        </div>
        <span class="player-rank${rank <= 3 && f.sort === "most" ? " podium" : ""}">#${rank}</span>
      </a>`;
    }).join("");
    const pageButton = (i,label) =>
      `<button class="pg-btn" data-player-page="${i}" ${i<0 || i>=pages ? "disabled" : ""} ${i===f.page ? 'aria-current="page"' : ""}>${label}</button>`;
    const pager = pages === 1 ? "" : `<div class="pager player-pager">${pageButton(f.page-1,"上一页")}
      ${Array.from({length:pages},(_,i)=> pageButton(i,i+1)).join("")}${pageButton(f.page+1,"下一页")}</div>`;
    out.innerHTML = cards ? `<div class="player-grid">${cards}</div>${pager}`
      : '<div class="empty">没有找到符合条件的攻略者。</div>';
  }

  function renderPlayers() {
    const f = state.players, p = state.player;
    const {name, uid, channel, aliases} = p || {};
    const heading = name ? `<a class="back-players" href="${playerHash()}">← 全部攻略者</a>
      <div class="player-profile">${playerFace(p)}<div><h2>${esc(name)}</h2>
        ${aliases.size ? `<div class="player-aliases">曾用名　${esc([...aliases].join("、"))}</div>` : ""}
        ${uid ? `<a href="https://space.bilibili.com/${uid}" target="_blank" rel="noopener noreferrer">B 站空间 · UID ${uid} ↗</a>` : ""}
        ${channel ? `<a href="https://www.youtube.com/channel/${channel}" target="_blank" rel="noopener noreferrer">YouTube 频道 ↗</a>` : ""}
      </div></div>` :
      '<div class="event-head"><h2>攻略者</h2><span class="meta">精二1级五星队 · 仅统计现行纪录</span></div>';
    contentEl.innerHTML = `<section class="players">
      ${heading}${playerFilters(!!name)}
      <div class="player-summary"><span id="playerSummary" aria-live="polite"></span>
        ${name ? "" : `<select id="playerSort" aria-label="攻略者排序">
          <option value="most">纪录数 ↓ 从多到少</option>
          <option value="fewest">纪录数 ↑ 从少到多</option>
          <option value="latest">最后活跃 ↓ 从新到旧</option>
        </select>`}
      </div>
      <div id="playerResults"></div>
    </section>`;
    $("#playerKind").value = f.kind;
    if (!name) {
      $("#playerSort").value = f.sort;
      $("#playerSort").onchange = ev => { f.sort = ev.target.value; f.page = 0; updatePlayers(); };
      $("#playerName").oninput = ev => { f.name = ev.target.value; f.page = 0; updatePlayers(); };
    }
    for (const [id,key] of [["playerKind","kind"],["playerStart","start"],["playerEnd","end"]]) {
      $("#" + id).onchange = ev => {
        f[key] = ev.target.value;
        f.page = state.playerPage = 0;
        updatePlayers();
      };
    }
    document.querySelectorAll("[data-server]").forEach(b => {
      b.onclick = () => {
        const s = b.dataset.server;
        if (!s) f.servers.clear();
        else if (f.servers.has(s)) f.servers.delete(s);
        else f.servers.add(s);
        f.page = state.playerPage = 0;
        renderPlayers();
      };
    });
    $(".player-reset").onclick = () => {
      state.players = defaultPlayers();
      state.playerPage = 0;
      renderPlayers();
    };
    $("#playerResults").onclick = ev => {
      const pg = ev.target.closest("[data-player-page]");
      if (!pg) return;
      f.page = Number(pg.dataset.playerPage);
      updatePlayers();
      window.scrollTo(0, 0);
    };
    updatePlayers();
    window.scrollTo(0, 0);
  }

  function render() {
    renderTabs();
    const noSidebar = state.query.trim() || standAlone.includes(state.type);
    layoutEl.classList.toggle("no-side", !!noSidebar);
    toggle.parentElement.hidden = !state.query.trim() && [EXCLUSIVE_TAB].includes(state.type);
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
    if (state.type === EXCLUSIVE_TAB) {
      sideEl.innerHTML = "";
      renderExclusive();
      return;
    }
    if (state.type === PLAYERS_TAB) {
      sideEl.innerHTML = "";
      renderPlayers();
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
    state.homePage = state.searchPage = state.playerPage = state.players.page = 0;
    render();
  };
  let tSearch;
  searchEl.addEventListener("input", (e) => {
    clearTimeout(tSearch);
    const v = e.target.value;
    tSearch = setTimeout(() => {
      state.query = v;
      state.searchPage = 0;
      render();
    }, 160);
  });
  $("#menuToggle").onclick = () => sideEl.classList.toggle("open");

  contentEl.addEventListener("change", ev => {
    if (ev.target.id === "fiveOnly") state.fiveOnly = ev.target.checked;
    else if (ev.target.id === "sortOrder") state.sort = ev.target.value;
    else return;
    renderExclusive();
    document.getElementById(ev.target.id).focus({preventScroll:true});
  });

  contentEl.addEventListener("click", (ev) => {
    const tile = ev.target.closest("[data-operator]");
    if (tile) return showExclusive(tile.dataset.operator);
    const filter = ev.target.closest("[data-year]");
    if (filter) {
      state.year = filter.dataset.year;
      renderExclusive();
      return;
    }
    const pg = ev.target.closest("[data-pg]");
    if (pg && !pg.hasAttribute("disabled")) {
      const p = +pg.dataset.pg;
      if (state.query.trim()) state.searchPage = p;
      else if (state.type === PLAYERS_TAB && state.player) state.playerPage = p;
      else state.homePage = p;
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
    const hash = decodeURIComponent((location.hash || "").slice(1));
    const id = ["五星独享", "干员统计"].includes(hash) ? EXCLUSIVE_TAB : hash;
    if (id.startsWith("q=")) {
      state.query = id.slice(2);
      searchEl.value = state.query;
      state.searchPage = 0;
      return true;
    }
    if (standAlone.includes(id) || id.startsWith(PLAYERS_TAB + "/")) {
      const fromList = state.type === PLAYERS_TAB && !state.query.trim();
      const detail = id.startsWith(PLAYERS_TAB + "/");
      const key = detail ? id.slice(PLAYERS_TAB.length + 1) : "";
      state.player = byAuthor.get(key) || (key.startsWith("uid/") ? byUid.get(key.slice(4)) : null);
      if (state.player && !fromList) state.players = defaultPlayers();
      state.playerPage = 0;
      state.type = detail ? PLAYERS_TAB : id;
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
    clearTimeout(tSearch);
    if ($("#details").open) $("#details").close();
    if (applyHash()) render();
  });
  // A search may overlay the same profile URL. Clicking that author must still exit search.
  document.addEventListener("click", ev => {
    const link = ev.target.closest("a.author-link");
    if (!link || ev.ctrlKey || ev.metaKey || ev.shiftKey || link.hash !== location.hash) return;
    ev.preventDefault();
    clearTimeout(tSearch);
    if ($("#details").open) $("#details").close();
    if (applyHash()) render();
  });

  applyHash(); // honor deep-link, else default 首页
  render();
})();
