# CHANGELOG

本文件记录 ClassFlow 原型自 `e2ac5f5` 基线起的全部改动。
格式参照 Keep a Changelog；版本号为本项目自定（基线记为 v1.0）。

---

## v1.8.1 — 2026-12-26（公开域名 CORS 排查、公开页降级与本机完整运行）

### Added · 新增
- `classflow-cloud.js` 新增只读 `probeCloud()`：探测 WorkBuddy 当前来源是否被 CORS 允许，标签页缓存 5 分钟，不写入业务表。
- 公开页新增顶部提示条 `#cfCloudNotice` 与本机运行说明弹窗；提供「重试检测」，并在说明中给出仓库入口。
- 新增 `启动本地站.bat`、`serve.cmd`、`serve.js`：Windows 一键启动本机完整版；自动尝试 `py -3` / `python` / `node`；只监听 `127.0.0.1:8021`。
- 公开来源探测失败后，`openLiveEntry()`、`enterLive()`、`openTool()`、`startLiveSync()` 全部拦截；`noteLiveFail()` 识别 CORS 错误后停止重试。

### Changed · 修改
- 01–08、README、CHANGELOG、issue 同步补充“公开 Pages 只保证静态教材/练习/本地工具，完整云端互动必须在本机 localhost 运行”。
- 07 文档把本地启动命令改为 `--bind 127.0.0.1`，删除“教师机 IP + `--bind 0.0.0.0`”作为云端可用路径的说法，并明确 IP 来源会被拒绝。
- v1.8 章节中“公开 Pages 可验证全部云端功能”的表述已更正为本机 localhost 验证。

### Fixed · 修复
- 公开 GitHub Pages 上反复出现 `TypeError: Failed to fetch`：不再每 2 秒重试，改为一次提示并停止轮询。
- 通过公共 CORS 代理绕过白名单的方案经测试不可行（代理需 API key、限流或不可用），未引入第三方代理。
- 明确 WorkBuddy 允许来源只放行 `localhost`，不能用老师电脑 IP 访问；本机完整运行必须用 `http://localhost:8021`。

### 测试
- 公开来源模拟 2 组通过（只提示一次、点击互动/云端工具弹本机说明）。
- 本机入口与 v1.8 工具/信号回归 37 项通过；既有 31 + 59 + 43 + 56 = 189 条断言通过。
- `serve.js` 静态服务 200 验证通过；v1.8.1 不新增生产云端写入。

### 已知限制（如实记录）
- 公开 Pages 的云端互动仍需 WorkBuddy 应用所有者把 `https://ouhuangjianglinme.github.io` 加入允许来源后才能使用；学生端无法代改。
- 老师电脑必须运行本站并使用 `http://localhost:8021`；使用 `http://电脑IP:8021` 或公开链接的云端工具仍会被 CORS 拦截。
- 本机启动需要系统 PATH 中有 Python 3 或 Node.js 之一；两者都没有时按 `.bat` 提示安装 Python 3。

---

## v1.8 — 2026-12-26（课堂互动增强：随机点名、词云、提问墙、抢答、计时、积分与表情反应）

### Added · 新增
- 悬浮条新增「工具」入口与课堂工具箱；教师/学生按角色显示，未进入课堂时云端工具置灰。
- A 随机点名 / 抽签转盘 / 随机分组：名单抽人、不重复抽取、转盘动画、随机分组。
- C 实时词云 / 关键词墙：教师发起题目，学生一词回答，教师端实时聚合；同轮每人取最后一次。
- D 弹幕点赞 / 表情反应 + 表情雨：8 种表情、逐条点赞、教师端表情雨与计数。
- E 匿名提问墙 + 点赞排队：匿名/实名提问、同学点「顶」、教师标记已答/屏蔽。
- G 小组抢答器 / 抢答榜：教师开始新一轮，学生每轮一次，教师端按写入顺序显示前三名。
- H 课堂计时器 / 倒计时：1/3/5/10 分钟，教师端本地 + 学生端同步；可停止。
- I 课堂积分榜 / 成就徽章：答题/弹幕/举手/抢答/词云/提问/最近考勤自动积分，教师手动加减分，徽章。
- 新增 `classifyDanmaku()` 与 `fetchLatestDanmaku()`；教师端弹幕列表展示反应数。
- 统一信号协议全部复用 `cf_danmaku`，不新增云端表；`fetchDanmaku` 默认 100、上限 500。

### Changed · 修改
- 悬浮条由 5 个按钮变为 6 个（新增「工具」）；教师端/学生端互动面板新增表情反应条、学生端最近弹幕。
- `rankDanmaku()` 只对普通弹幕排名，排除 `[举手]`、`[词云题]`、`[反应]` 等所有哨兵。
- `splitHands()` 兼容保留，但 `normal` 不再混入任何哨兵。
- README 的教师口令说明改为指向 `07-部署交付.md`（`isad-teacher-2026`）；在线站点改成本仓库 Pages。
- 文档 01–08、CHANGELOG、issue 同步补记 v1.8。

### Fixed · 修复
- 随机分组默认组数超过名单人数时会直接报错：改为 `min(4, 名单人数)`。
- 教师端旧弹幕列表会混入举手等哨兵：现只显示普通弹幕并附反应计数。

### 测试
- jsdom 逻辑/界面 37/37；按钮路由 16/16；真实云端双窗口 17/17；v1.7 及以前 189 条仍通过。

### 已知限制（如实记录）
- 2 秒轮询下抢答公平性有限，以云端写入顺序为准，不作严格毫秒级比赛。
- 教师信号仍是前端角色校验，不构成服务端鉴权。
- 匿名提问不自动计入个人积分；教师可手动加分。
- 积分答题分来自随堂练习；正式考勤平时分仍单独计算。
- 词云不做中文分词，按学生提交的整词统计。

---

## v1.7 — 2026-12-20（课堂考勤签到、平时分与举手回答）

### Added · 新增

- **考勤签到 / 签退**：教师端选周次（1–17）、类型、时长与地点半径后发布；
  学生端在时间窗内点「签到」即记录。会话复用 `cf_questions`（`stem` 以 `[考勤]` 开头，
  配置以 JSON 存在 `options` 列），签到记录复用 `cf_answers`（`question_id` = 会话 id），
  **云端不加表、不加接口**。
- **地点校验**：教师端可用「当前位置作为课堂位置」设圆心，学生签到时按 Haversine 球面距离判定，
  超出半径拒绝并报出实际米数。未设坐标或半径时不限地点。
- **平时分汇总**：`summarizeAttendance()` 按一学期 17 周、满分 17 分结算，
  一次课 = 签到 0.5 + 签退 0.5；同一会话内重复提交只计一次，输出按得分降序。
- **举手回答**：`raiseHand()` 以 `[举手]` 哨兵写入 `cf_danmaku`（可留空，也可附一句想说的话），
  `splitHands()` 把手举与普通弹幕拆开，教师端与学生端各有一个举手名单，随既有 2 秒轮询刷新。
- 判定逻辑抽为纯函数以便断言：`attWindowOf()` / `attStateOf()` / `attStateText()` /
  `attHasLoc()` / `distanceMeters()`；仅 `attSign()` 与 `attUseLocation()` 触碰 DOM。
- 第 4 套 Node 断言（`test_att.js`，56 条）：时间窗、地点距离、平时分结算、云端会话与签到记录、
  举手哨兵、界面入口与轮询清理。四套合计 **189 条断言全部通过**。

### Fixed · 修复

- **教师端首屏看不到考勤签到与举手回答（D-06）**：弹窗正文是可滚动定高容器，1366×768 下可视高度仅 472px，
  原先排在「发布随堂题」之后的两块落在折叠线以下（实测 +609px / +847px），使用者反映「根本没有这些按钮」。
  现调整区块顺序（教师端 `考勤签到 → 举手回答 → 发布随堂题 → …`；学生端 `当前题目 → 考勤签到 → 举手回答 → 发送弹幕`），
  并将 `.cf-modal-card` 的 `max-height` 由 `88vh` 提到 `92vh`。修复后教师端两块距顶部 79px / 317px，学生端 217px / 335px。
- **发布按钮文案不随类型变化**：教师端「开始签到」按钮在类型选「签退」时仍写「开始签到」，
  现随 `#cfAttKind` 切换为「开始签到 / 开始签退」。
- **空态提示缺少操作说明**：学生端补「教师端在『考勤签到』里点『开始签到』或『开始签退』后，这里会出现对应按钮」。

### 已知限制（如实记录）

- `navigator.geolocation` 只在安全上下文（HTTPS / `localhost`）可用；
  学生机经局域网 `http://<内网IP>:8021` 访问时取不到定位。
  此时不拦签到，改写 `choice = 1`（未定位），教师端名单标为「已签到（未定位）」。
  该限制已写入 `06-测试报告.md` §5。

---

## v1.6 — 2026-12-20（教师端点「练习」直达成绩面板）

### Fixed · 修复

- **教师端点「练习」进的是学生答题页**：`openPractice()` 原本无条件调用 `renderQuizChapters()`，
  教师身份点浮条「练习」后看到的是「选择章节 → 答题」，界面上看不到任何正确率，
  容易误以为教师端没有成绩数据。现按身份分流：教师 → `openPracticeStats()`（成绩面板），学生 → 章节清单。
- **成绩刷新只写教师面板里那个容器**：`refreshQuizStats()` 原本只找 `#cfLiveQuizStats`，
  换到独立面板后不会更新；现同时写入 `cfLiveQuizStats` 与 `cfPracticeStats`，
  两处都随每 2 秒的教师端同步刷新。
- **空态提示说不清原因**：改为「学生端要先进入课堂（与教师端填同一个课堂号）再做『练习』，成绩才会传到这里」。

### Added · 新增

- **`openPracticeStats()`**：教师端点「练习」打开的独立面板，标题「随堂练习成绩」，
  内含整体正确率、按章正确率（每章「查看」）、按人汇总、可展开逐题正确率。
  面板头部显示当前课堂号，便于核对师生是否在同一课堂。
- **`#cfPracticeStats`**：该面板的挂载点；面板内 `[data-quizch]` 点击接到 `showQuizStats(ch)`。

### 已知风险（如实记录）

- 教师端能否看到成绩，取决于师生**填了同一个课堂号**（v1.3 起课堂号默认是本机私有号，两端默认不同）。
  这条是设计使然，不是缺陷；演示时教师需把面板上显示的课堂号告诉学生。

---

## v1.5 — 2026-12-20（练习改为按章节选择 + 教师端按章看练习正确率）

### Added · 新增

- **章节清单与章名**（`classflow.js`）：`QUIZ_CHAPTERS`（九章，章名取自 `textbook-cf/ch0N.html` 的标题）、
  `quizChapterName(ch)`、`quizChapterCount(ch)`。章名与教材目录一致，不另造简称。
- **章节选择页** `renderQuizChapters()`：点「练习」后先列出九章（第 N 章 · 章名 · 该章题数），
  点哪一章就只考那一章；底部「关闭」。
- **教师端按章练习统计**：`summarizeQuiz(rows)` 增加 `byCh` 按章聚合；
  `renderQuizStatsHtml(rows)` 增加「按章正确率」区（第 N 章 · 章名 · 答对/题次 · 百分比 · 「查看」按钮）。
- **按章统计弹窗** `showQuizStats(ch)`：与「答题统计」同一种弹窗，给出本章准确率、
  逐题的正确答案与「答对/题次」、以及每个人的 ✓ / ✗。
- **`style.css` 新增**：`.cf-quiz-chs`、`.cf-quiz-chcard`、`.cf-quiz-chno`、`.cf-quiz-chname`、`.cf-quiz-chnum`、
  `.cf-quiz-rate-ch`、`.cf-quiz-chstats`、`.cf-h5`。
- **`window.ClassFlow` 新增导出**：`quizChapters`、`quizChapterName`、`quizChapterCount`、`showQuizStats`。

### Changed · 修改

- **`quizStart(ch)`**：由「30 题整体洗牌」改为**按章出题**——只取该章的题目，章内顺序洗牌。
  `quizState` 增加 `ch` 字段；章号不合法时退回上一套所在章，再退回第 1 章，避免出现空题集。
- **`openPractice()`**：由「直接开一套题」改为「先出章节清单」，学生自己选章。
- **弹窗分发器**：新增 `quizCh:<章号>`（进入该章练习）与 `quizChapters`（回到章节清单）；
  `quizRestart` 改为**重做当前章**，不再回到全部题目。
- **`renderQuiz()` / `renderQuizResult()`**：标题与头部显示「第 N 章 · 章名」；
  底部按钮改为「关闭 / 换章节 / 重做本章（/ 下一题）」，成绩页先给章名再给分数。
- **`renderQuizStatsHtml()`**：在整体正确率与按人汇总之间插入「按章正确率」，
  按人部分加小标题「按人汇总」，逐题正确率仍保留在可展开区。

### Fixed · 修复

- **练习章节不可选**：原来是 30 题整体洗牌，学生无法指定某一章，教师端也没法按章看正确率。
  改为「选章 → 只考该章 → 教师端按章汇总」，与「发布题目 → 答题统计」的路径对齐。

### Not Changed · 未改动（有意保留）

- 云端 `cf_answers` 与 `QUIZ_BASE = 1000000` 的约定不变，练习作答仍按题库下标上报，未新增表或字段。
- 每题判分仍用两端同一份 `QUIZ_BANK`，教师端不需要额外答案字段。

### 已知风险（如实记录）

- 与 v1.4 同一条：练习作答写入 `cf_answers` 时 `question_id` 取 `1000000 + 下标`，
  若该字段存在指向 `cf_questions` 的外键约束，写入会被拒绝；已做失败兜底，本地答题不受影响。

---

## v1.4 — 2026-12-19（弹幕名次配色 + 教师端看答案与准确率）

### Added · 新增

- **弹幕名次计算**（`classflow.js`）：`RANK_TOP`、`dmRoundOf(dm, qs)`、`rankDanmaku(rows, qs)`、`rankClass(rank)`、`rankLabel(rank)`。
  名次按弹幕 `id` 升序、**在同一轮次内**从 1 开始计数，只有前三名着色：
  **第 1 名紫 `#7C3AED`、第 2 名黄 `#B8860B`、第 3 名蓝 `#2563EB`**。
  轮次以「教师发布时间」为界（同一道题之下、以及首个题目之前各自独立排名），
  因此师生各端算出的名次一致，不依赖任何本地状态。
- **`cf_answers` 的练习作答区间**（`classflow-cloud.js`）：常量 `QUIZ_BASE = 1000000`，
  练习作答写入时 `question_id = QUIZ_BASE + 题库下标`；新增 `submitQuizAnswer(bankIndex, choice)`
  与 `fetchQuizAnswers()`（用 `gt("question_id", QUIZ_BASE-1)` 一次取回全部练习作答）。导出 `quizBase`。
- **教师端练习成绩面板**（`classflow.js`）：`summarizeQuiz(rows)`、`renderQuizStatsHtml(rows)`、`refreshQuizStats()`、`accClass(rate)`，
  在教师面板新增 `#cfLiveQuizStats` 区：整体正确率、按人正确率排序、可展开的逐题正确率。
- **`style.css` 新增 v1.4 样式**：`.cf-dm-rank-1/2/3`（名次色）、`.cf-dm-rank-badge` + `.cf-dm-rank-bg1/2/3`（列表徽章）、
  `.cf-acc` / `.cf-acc-bar`（准确率）、`.cf-q-key`（正确答案）、`.cf-h4-note`、`.cf-quiz-detail`。
- **`window.ClassFlow` 新增导出**：`rankDanmaku`、`dmRoundOf`、`rankClass`、`summarizeQuiz`、`renderQuizStatsHtml`。

### Changed · 修改

- **`fetchQuestions(sinceId, withKey)`**：新增第二个参数。`withKey` 为真时才把 `answer_index` 拼进 `select`。
  **教师端调用 `fetchQuestions(0, true)`，学生端仍调用 `fetchQuestions(id)`，因此学生端拿不到正确答案。**
- **`shoot(text, rank)`**：新增 `rank` 参数，为前三名加上 `cf-dm-rank-N` 类并写入 `data-rank`；
  浮动弹幕上用 CSS 加 `No.1 / No.2 / No.3` 前缀与白色描边，保证彩色文字在浅色页面上可读。
- **`refreshTeacherList()`**：弹幕行加名次徽章；题目行用 ✓ 标出正确答案（来自 `answer_index`）；末尾调用 `refreshQuizStats()`。
- **`showStats(qid)`**：改为 `Promise.all([fetchAnswers, fetchQuestions(0, true)])`，
  显示**正确答案**、**准确率（答对人数 / 作答人数）**、各选项人数与占比，并给每条作答标 ✓ / ✗。
- **`startLiveSync()`**：新增 `state.live.qsReady`，先取全题目时间线再开始收弹幕；
  维护 `dmList` / `dmSeen` / `dmRanks`，把名次传给 `shoot`；学生本人发送成功后提示「本轮第 N 名」。
- **`quizAnswer(k)`**：判分后调用 `reportQuizAnswer(bankIndex, k)` 上报云端；未进课堂（无课堂身份）时不上报。
- **学生端面板**：补一行说明，写清名次颜色的规则。

### Fixed · 修复

- **教师端看不到学生答案的正确与否**：`fetchQuestions` 原先不取 `answer_index`，`showStats` 只能给出选项分布，
  算不出准确率，也无法告诉教师哪一项是对的。改为教师端带 `withKey` 取回后即可判定。
- **练习成绩教师端不可见**：练习是纯本地答题，学生做得再多教师端也看不到。
  改为每题作答实时上报到 `cf_answers`（`QUIZ_BASE` 区间），教师端按同一份 `QUIZ_BANK` 判对错并汇总。

### Not Changed · 未改动（有意保留）

- 学生端的 `fetchQuestions(id)` 仍不请求 `answer_index`，答案不会随接口泄露给学生。
- `cf_danmaku` / `cf_questions` / `cf_answers` 三张表的字段结构未改（不加字段、不建新表）。
- `buildDataPack()` 逐题导出时按 `cf_questions` 里的题目 id 取答案，练习作答（≥ QUIZ_BASE）不会混进数据包。

### 已知风险（如实记录）

- 练习作答写入 `cf_answers` 时 `question_id` 取 `1000000 + 下标`。**若云端该字段存在外键约束指向 `cf_questions`，
  插入会被拒绝。** 这一条无法从前端判定，也没有在真实云端验证过；已做兜底：写入失败只提示一次
  「练习成绩上报失败，本次练习仍可本地继续」，不影响本地答题。

---

## v1.3 — 2026-12-19（互动体验修正）

### Added · 新增

- **随堂练习答题面板**（`classflow.js`）
  新增 `QUIZ_BANK`（30 题，覆盖九章，每章 ≥3 题）、`quizStart()`、`quizCurrent()`、
  `quizApply(k)`、`quizAdvance()`、`quizAnswer(k)`、`quizNext()`、`renderQuiz()`、`renderQuizResult()`、`shuffleArr()`。
  题目全部取材自各章正文末尾的「核心要点回顾」，四个选项，选完立即判分并给出出处解析，答完出正确率与建议。
- **`personalRoom()` 与 `ROOM_KEY`**（`classflow.js`）
  每台设备首次进入课堂时随机生成形如 `P-XXXXXX` 的私有课堂号并写入 `localStorage`，
  之后长期复用同一个号。
- **`style.css` 新增 `.cf-quiz-*` 样式组**（`.cf-quiz-head` / `-step` / `-ch` / `-score` / `-stem` / `-opts` / `-opt` /
  `-fb` / `-tip` / `-result` / `-rate` / `-more` / `-rate-sub`），颜色全部取自既有 `:root` 变量（`--teal` / `--ok` / `--bad` / `--line`），未引入新配色。
- **`window.ClassFlow` 新增导出**：`personalRoom`、`quizBank`、`quizStart`、`quizApply`、`quizAdvance`、`quizSnapshot`，
  供自动化测试直接调用。

### Changed · 修改

- **`openLiveEntry()`**：课堂号输入框的默认值由 `cloud().config.defaultRoom`（常量 `"ISAD"`）改为 `personalRoom()`；
  占位符改为「例如 ISAD-2026」；并在表单上方补一句说明：默认是本机私有号，要让全班互通请师生填同一个课堂号。
- **`enterLive()`**：课堂号留空不再回落到 `defaultRoom`，改为 `|| personalRoom()`，避免空输入落进公共房间。
- **`openPractice()`**：由「九张跳转卡片」改为进入答题，`if(!quizState) quizStart(); renderQuiz();`。
  原卡片网格及其 `cf-practice-grid` 引用一并移除。
- **`wireFoot()` 分发器**：新增四条分支 —— `quizPick:<k>`、`quizNext`、`quizRestart`。
  选项按钮复用现有 `data-cf-modal` 委托机制，未新增事件体系。
- **`baseHref()` 保留并在成绩页继续使用**：答题结束的成绩页给出「实验体系 / 场景项目包 / 实验环境」三个延伸阅读链接，
  v1.2 修的副本相对路径逻辑仍然生效，不会因本次改动变成死代码。

### Fixed · 修复

- **D-04 两台电脑数据串台**：`defaultRoom = "ISAD"` 是常量，进入课堂表单又预填它，
  两台电脑谁都不改就会进同一个房间，弹幕与答题互相可见（同一宿舍两人同时打开即可复现）。
  云的三个表只按 `room` 过滤，没有其他隔离维度，所以从「默认值」这一层切断：每台设备默认一个私有课堂号。
- **D-05 练习名不副实**：`openPractice()` 原先只渲染九张跳教材的卡片，点进去并没有任何题目，
  课堂练习这一步实际是空的。改成本地答题面板，不联网也能用。

### Not Changed · 未改动（有意保留）

- `cloud().config.defaultRoom` 常量本身保留，仅作为空值兜底与旧数据标识，不再作为表单默认值。
- 题库、学生名单、`aron36` / 任务数据、A1–A5 与 v1.1/v1.2 的全部逻辑均未触碰。
- 旧房间里已产生的弹幕与答题数据不迁移、不删除（纯前端无法回溯清理）。

---

## v1.2 — 2026-12-18（Week 16 修正）

### Added · 新增

- **`textbook-cf/` 教材副本目录**（10 个文件，由 `html教材/` 逐字节复制）
  原件 `html教材/` 保持不动；优化后的教材放在副本里。
- **`textbook-cf/pages/appendix.html`** —— 补齐「附录」页。
  覆盖原文引用的全部锚点：`#glossary` 术语表、`#uml` UML 速查、`#assess` 考核说明、
  `#cases` 案例库、`#cert` 附录 F 职业与资格导航、`#modeling` 附录 H 经典方法论
  （含 H.1 霍尔三维与 WSR、H.7 知识库与提示词边界、H.9 记忆与知识库边界）、`#sources` 资源索引。
- **`textbook-cf/lab-redesign.html`** —— 补齐「实验体系重构」页：九章编号贯穿链 S-/R-/C-/F-/P-/M-/W-/T-/U-、抗 AI 代做四机制、评分口径。
- **`textbook-cf/课程实验环境.html`** —— 补齐「课程实验环境」页：最低配置、平台与工具、本地环境、离线可用性、常见问题。
- **`textbook-cf/project-packs.html`** —— 补齐「场景项目包」页，含 `#pack-a` / `#pack-b` / `#pack-c` 三个锚点。
- **`textbook-cf/新手搭建智能体方案.md`** —— 补齐第 8 章引用的 Markdown 文件。

### Changed · 修改

- **`baseHref()` / `isHomepage()`**（`classflow.js`）
  原先硬编码判断 `location.pathname` 是否包含 `html教材`。副本目录叫 `textbook-cf`，
  若沿用旧逻辑，副本里的练习卡片会全部指回原件。改为：
  新增 `TEXTBOOK_DIRS = ["html教材", "textbook-cf"]` 与 `currentTextbookDir()`；
  站在任一教材目录内返回空串（同目录相对链接），站在仓库根返回 `textbook-cf/`。
- **`textbook-cf/*.html`（10 个）**
  仅把 `href="../pages/appendix.html` 改写为 `href="pages/appendix.html"`，使副本自包含。
  其余内容（正文、结构、`data-page-node-id`、脚本引用）与原件逐字节一致。
- **根 `index.html`**
  跳转目标由 `html教材/index.html` 改为 `textbook-cf/index.html`；并在页面里保留一条指向原件教材的链接。

### Fixed · 修复

- **D-03（新发现）**：`classflow.js` 的「练习」面板（`openPractice()`）把卡片链到
  `lab-redesign.html` / `project-packs.html` / `课程实验环境.html`，而这三个文件在教师发放的教材副本中**从未存在**，
  点击即 404「无法找到该网页」。全量扫描教材共发现 **41 处断链**（含 `../pages/appendix.html` 的 22 处）。
  处置：在副本中补齐 5 个缺失文件，41 处断链全部归零（扫描结果 0 缺文件 / 0 缺锚点）。

### Not Changed · 未改动（有意保留）

- **`html教材/` 原件一字未改**：10 个文件既不编辑也不增删，时间戳仍为发放时的 2026/12/11 19:31。
  原件本身的断链依旧存在，这是发放副本的原貌，不在交付物里修。

---

## v1.1 — 2026-12-18（Week 15 实施）

对应需求：FR-01 ~ FR-05、FR-07 ~ FR-10
对应文档：`04-详细设计.md`、`06-测试报告.md`

### Added · 新增

- **`validateRoster(parsed, mapping)`**（`classflow.js`）
  纯函数逐行校验，返回 `{issues[], dupSid{}, lineBase}`。不触碰 DOM，可被单元测试直接调用。
  校验三类问题：学号格式非法（非 8–12 位数字）、学号重复、姓名缺失。
- **`issuesHtml(check)`**（`classflow.js`）
  把问题清单渲染为黄底提示框，最多列 30 条；无问题时返回绿底「✓ 未发现…」。
- **`maskStudentId(sid)` / `maskName(name)`**（`classflow.js`）
  学号保留前 4 后 2、中间以 `*` 代替；姓名保留姓氏。输出长度与输入一致。
- **`todayStamp()`**（`classflow.js`）——生成本地日期串 `YYYY-MM-DD`，用于导出文件名。
- **`buildDataPack()`**（`classflow.js`）
  组装 `classflow-data/1` 结构的数据包：roster / attendance / danmaku / questions / answers 五类。
  云端请求逐个 `catch`，失败不影响其他字段。
- **`answersCsv(pack)`**（`classflow.js`）
  答卷明细导出为 CSV，含 RFC 4180 转义与 CRLF 行分隔。
- **`exportClassData()`**（`classflow.js`）
  一次点击导出 JSON 数据包 +（有答卷时）CSV 明细，并 toast 条数汇总。
- **`downloadText(filename, text, mime)`**（`classflow.js`）——通用文本下载工具。
- **`sha256Hex(str)` / `sameHash(a, b)` / `sha256()`**（`classflow-cloud.js`）
  内置纯 JS SHA-256（不依赖 `crypto.subtle`，`file://` 下可用）+ 定长比较。
- **`noteLiveOk()` / `noteLiveFail(err)`**（`classflow.js`）
  同步链路状态管理：失败计数、降级、15 秒重试、10 秒提示节流。
- **`vendor/workbuddy-cloud-sdk.global.js`**
  560 行云端 SDK 本地内置（详见缺陷 D-01）。

### Changed · 修改

- **`CFG.teacherCode` → `CFG.teacherCodeHash`**（`classflow-cloud.js`）
  删除明文口令常量 `isad-teacher-2026`，改为保存 SHA-256 哈希
  `ff2cb246c3e0f2b4d25dcf6a6922cc24fdcba0610d278f893ca14d53ddd6c93a`。
- **`checkTeacherCode(code)`**（`classflow-cloud.js`）
  由同步布尔比较改为返回 `Promise<boolean>`，比对对象由明文改为哈希。
- **`enterLive()`**（`classflow.js`）
  因校验变为异步，登录流程改为 `Promise.resolve(...).then(...)`，成功分支才写身份并启动同步。
- **`poll(task, ms, onError)`**（`classflow-cloud.js`）
  新增可选 `onError` 回调；原空 `catch` 保留为「未传 onError 时的兜底」，保持向后兼容。
- **`startLiveSync(resetCursor)`**（`classflow.js`）
  增加 `resetCursor` 参数：`true` 重置游标从头拉；`false` 保留游标只补增量。调用点同步改为显式传参。
- **`stopLiveSync()`**（`classflow.js`）
  额外清除 `retryTimer`，避免降级重试定时器泄漏。
- **`renderPreview(parsed, mappingOverride)`**（`classflow.js`）
  增加可选映射覆盖参数；新增行号列、标红行、专业空值标注、问题清单框；
  监听 `select[data-col]` 的 `change` 事件，改映射后重新校验。
- **`confirmImport(parsed)`**（`classflow.js`）
  原「静默 `return`」改为分类计数：成功 / 跳过重复学号 / 跳过空行 / 学号格式异常行号 / 专业缺失 / 缺姓名。
  专业为空时写入「未填写」而非空串。
- **`showImportSuccess(summary, json)`**（`classflow.js`）
  参数由 `(added, json)` 改为 `(summary, json)`，标题行改为
  「✓ 成功 N 行 / 跳过 M 行（原因）」，并追加格式异常与缺省字段的提示行。
- **`openRoster()` 底部按钮**（`classflow.js`）
  新增 `<button data-cf-modal="pack">导出数据包</button>`。
- **`wireFoot()`**（`classflow.js`）
  新增 `else if(a === "pack") exportClassData();` 分支。
- **教师口令说明文案**（`classflow.js`）
  改为「校验方式为 SHA-256 哈希比对，前端源码中不含口令明文；但纯前端校验只能提高门槛，不构成服务端鉴权。」
- **`window.ClassFlow` 导出**（`classflow.js`）
  追加 `validateRoster` / `maskStudentId` / `maskName` / `buildDataPack` / `answersCsv`，供自动化测试调用。

### Fixed · 修复

- **D-01**：`vendor/` 缺少 `workbuddy-cloud-sdk.global.js`，导致 `sdkLocal` 请求 404、每次进入课堂都先失败一次再回退 CDN。已补入本地文件。
- **D-02**：原 `confirmImport()` 对重复学号执行 `return` 时不留任何痕迹，教师无从得知名单少了几个人。已改为分类计数并在导入完成弹窗中呈现。

### Security · 安全

- 前端源码中不再出现任何明文口令（`findstr` 检索 `isad-teacher-2026` 命中数为 0）。
- 导出文件默认脱敏，完整学号不落盘。
- 云端三张表的 DDL 与写入行为**未做任何改动**，遵守「禁止写入线上生产数据」约束。

### Not Changed · 未改动（有意保留）

- `fetchQuestions()` 的字段清单仍不含 `answer_index`——避免泄题，正确率统计（FR-12）继续延后。
- `GH_API` 仍指向 `DSDH-Python/ISAD`，教师若要推送到自己的仓库需改此常量（见 `07-部署交付.md`）。
- 云端表结构与 RLS 策略未动。

---

## v1.0 — 基线（教师发放副本 @ `e2ac5f5`）

- `classflow.js` 1143 行 / `classflow-cloud.js` 208 行 / `style.css` 520 行。
- 名单导入、考勤标记、云端弹幕与题目、答题统计。
- 已知问题：无导入校验、明文口令、轮询异常被吞、统计无正确率。
