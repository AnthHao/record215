# 明日方舟 · 精二1级五星队

打开[线上网站](https://anthhao.github.io/record215/)或在本地构建后双击 `index.html`。点击「独享纪录」可按国服实装年份筛选一至五星干员，也可以打开「仅看五星」。支持按实装时间或纪录数升降序排列。纪录数相同（包括零条）时，实装较早者在前。同日按 ArkRec 干员编号排列。点击头像查看对应的作者和视频。

## 统计口径

- 关卡、纪录、干员和独享数据均来自 [ArkRec](https://wiki.arkrec.com/)，流派为「精二1级五星队」。排除悖论模拟。首页和搜索按发布时间倒序排列，精确到秒。使用 ArkRec 卡片的发布时间，统一按北京时间显示，保留分 P 对应时间。缺少发布时间的纪录排在末尾。
- 「隐藏旧纪录」默认开启。关闭后可在首页、搜索和关卡列表中查看旧纪录。按 ArkRec 的旧纪录分组过滤，所有计数仅含现行纪录。
- [独享纪录](https://wiki.arkrec.com/exclusive-records) 包含已关闭活动。突袭等效普通只计一次，只有该干员另有独立的现行普通纪录时才分开计算。同一关卡同一模式的多个视频列在同一条明细下。
- 视频使用 ArkRec 纪录卡片的「跳转原址」，保留分 P 和时间参数。动态或文章标为「查看原帖」。缺少可靠原址时显示「暂无原址」。
- 头像和技能图标来自 [PRTS](https://prts.wiki/)，头像优先读取本地 `avatars`。数字使用本机的无界黑（Unbounded Sans），没有安装时使用备用字体。

## 构建与更新

仓库只保留源码和说明。首次使用需先生成 data.js。使用 Python 3.10 以上版本，在项目根目录运行以下命令。

```powershell
python -m pip install requests playwright
python -m playwright install chromium
python build_site.py
```

脚本查询 ArkRec 的现行及旧纪录，校验数量和唯一 ID。公开列表缺少原址时，脚本会打开 Chromium 读取流派页面的发布时间和「跳转原址」。它按顺序核对作者、关卡、难度，用纪录 ID 保存链接。如遇网站验证，请在打开的窗口完成验证。更新中断时，已生成的页面和已保存的链接会保留。

- `python build_site.py --videos` 使用上次的纪录快照补充缺少的链接并生成页面。
- `python build_site.py --offline` 使用本地 `arkrec/snapshot.json` 和 `arkrec/videos.json` 重建，不联网。

## GitHub Pages

GitHub Actions 每天北京时间 08:00 计划运行 [Deploy record215](https://github.com/AnthHao/record215/actions/workflows/pages.yml)。GitHub 调度可能延迟。进入该工作流，点 Run workflow，勾选「从 ArkRec 同步最新纪录」即可手动更新。普通代码推送和未勾选的手动运行会直接复用最近一次数据。

云端从 `site-data` 预发布版的公开附件 `site.json` 还原已核验的历史纪录。每次更新会检查最新纪录、旧纪录分组、一页轮换的历史纪录、关卡、干员与独享统计。云端 Chrome 会按北京时间读取 ArkRec 公开卡片，核对最新页及缺失的视频链接和发布时间。数量或顺序有变化时会尝试重新核对现行列表。

数据校验通过且内容有变化时，工作流先将上一版保存为 `site-backup.json`，再更新 `site.json` 并发布 Pages。ArkRec 要求人工验证或数据不完整时会停止更新，保留线上版本。排查后可重新运行工作流。Git 仅跟踪代码、配置和说明。线上头像直接从 PRTS 加载。
