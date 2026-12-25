/* ===========================================================
   ClassFlow Cloud · 师生双向互动数据层
   依赖：vendor/workbuddy-cloud-sdk.global.js（本地内置，CDN 兜底）
   说明：云端 SDK 不提供实时订阅，采用 2 秒轮询实现秒级同步。v1.8 起新增互动复用 cf_danmaku 的哨兵消息，不新增云端表。
   身份：课堂号 + 昵称；教师需口令，仅用于 UI 角色区分。
   =========================================================== */
(function(){
  "use strict";

  /* publicConfig 来自云服务开通返回值，可直接随静态站点分发 */
  var CFG = {
    endpoint: "https://isad-classflow.app.workbuddy.host",
    oauthRelayBaseUrl: "https://www.workbuddy.cn/v2/as/genie-baas/oauth",
    publishableKey: "wbpk_toVO64kJ8hHUM8rxfKeMGi_DJbJQYTwlr8gceOzDv9EeggtRH553m6N",
    sdkLocal: "../vendor/workbuddy-cloud-sdk.global.js",
    sdkCdn: "https://cdn.jsdelivr.net/npm/@tencent-ai/workbuddy-cloud-sdk@dev/lib/index.global.js",
    /* A3 教师身份改进：口令不再以明文形式出现在前端源码中，此处只保存 SHA-256 哈希。
       校验时对输入做同样的不可逆变换后比对。纯前端校验只能提高门槛，不构成服务端鉴权。 */
    teacherCodeHash: "ff2cb246c3e0f2b4d25dcf6a6922cc24fdcba0610d278f893ca14d53ddd6c93a",
    defaultRoom: "ISAD",
    pollMs: 2000
  };

  var ID_KEY = "isad_classflow_live_identity_v1";
  /* 随堂练习的作答也写进 cf_answers 表。练习题目不在 cf_questions 里，
     因此给它们一段独立的 question_id 区间：QUIZ_BASE + 题库下标。
     真实题目 id 是自增小整数，不会撞上这个区间，用 gt("question_id", QUIZ_BASE-1) 即可一次取回全部练习作答。 */
  var QUIZ_BASE = 1000000;
  var state = {
    client: null,
    readyPromise: null,
    identity: null
  };

  function loadScript(src){
    return new Promise(function(resolve, reject){
      var s = document.createElement("script");
      s.src = src;
      s.onload = function(){ resolve(true); };
      s.onerror = function(){ reject(new Error("加载失败：" + src)); };
      document.head.appendChild(s);
    });
  }
  function ensureClient(){
    if(state.client) return Promise.resolve(state.client);
    if(state.readyPromise) return state.readyPromise;
    state.readyPromise = (window.WorkBuddyCloud
        ? Promise.resolve(true)
        : loadScript(CFG.sdkLocal).catch(function(){ return loadScript(CFG.sdkCdn); })
      ).then(function(){
        if(!window.WorkBuddyCloud || typeof window.WorkBuddyCloud.createWorkBuddyCloud !== "function"){
          throw new Error("云端 SDK 未就绪");
        }
        state.client = window.WorkBuddyCloud.createWorkBuddyCloud({
          endpoint: CFG.endpoint,
          oauthRelayBaseUrl: CFG.oauthRelayBaseUrl,
          publishableKey: CFG.publishableKey
        });
        return state.client;
      }).catch(function(e){
        state.readyPromise = null;
        throw e;
      });
    return state.readyPromise;
  }

  /* v1.8.1：WorkBuddy 的 CORS 白名单只放行 localhost。
     公开域名若未登记，浏览器会在预检阶段直接失败（TypeError: Failed to fetch）。
     这里用一个只读、极小的请求探测当前来源是否被云端允许；结果按标签页缓存 5 分钟，
     失败时由界面给出“本机运行”说明，而不是每 2 秒重复报错。 */
  var PROBE_KEY = "isad_classflow_cloud_probe_v1";
  var PROBE_TTL = 5 * 60 * 1000;
  var probePromise = null;
  function readProbeCache(){
    try {
      var raw = sessionStorage.getItem(PROBE_KEY);
      if(!raw) return null;
      var o = JSON.parse(raw);
      if(o && typeof o.ok === "boolean" && Date.now() - (o.at || 0) < PROBE_TTL) return o;
    } catch(e){}
    return null;
  }
  function writeProbeCache(ok){
    try { sessionStorage.setItem(PROBE_KEY, JSON.stringify({ ok: !!ok, at: Date.now() })); } catch(e){}
  }
  function probeCloud(force){
    var cached = readProbeCache();
    if(!force && cached) return Promise.resolve({ ok: cached.ok, status: cached.ok ? 200 : 0, cached: true });
    if(probePromise) return probePromise;
    var url = CFG.endpoint + "/.cloud/database/rest/cf_danmaku?select=id&limit=1";
    probePromise = fetch(url, {
      method: "GET",
      headers: { "x-wb-webapp-access-key": CFG.publishableKey },
      cache: "no-store"
    }).then(function(resp){
      var ok = !!resp.ok;
      writeProbeCache(ok);
      return { ok: ok, status: resp.status };
    }).catch(function(err){
      writeProbeCache(false);
      return { ok: false, status: 0, error: String(err && err.message || err) };
    }).then(function(res){
      probePromise = null;
      return res;
    });
    return probePromise;
  }

  function unwrap(res){
    if(res && res.error) throw new Error(res.error.message || "云端请求失败");
    return (res && res.data) || [];
  }
  function trim(v){ return String(v == null ? "" : v).trim(); }
  function roomOf(){ return (state.identity && state.identity.room) || CFG.defaultRoom; }

  function loadIdentity(){
    try {
      var raw = localStorage.getItem(ID_KEY);
      var obj = raw ? JSON.parse(raw) : null;
      return obj && obj.role && obj.nickname ? obj : null;
    } catch(e){ return null; }
  }
  function setIdentity(role, room, nickname){
    state.identity = {role: role, room: trim(room) || CFG.defaultRoom, nickname: trim(nickname) || "同学"};
    try { localStorage.setItem(ID_KEY, JSON.stringify(state.identity)); } catch(e){}
    return state.identity;
  }
  function clearIdentity(){
    state.identity = null;
    try { localStorage.removeItem(ID_KEY); } catch(e){}
  }
  /* ---- A3 身份校验：内置 SHA-256，不依赖 crypto.subtle，file:// 下同样可用 ---- */
  var SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  function rotr(x, n){ return (x >>> n) | (x << (32 - n)); }
  function utf8Bytes(s){
    var out = [], i, c;
    s = String(s == null ? "" : s);
    for(i = 0; i < s.length; i++){
      c = s.charCodeAt(i);
      if(c < 0x80){
        out.push(c);
      }else if(c < 0x800){
        out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
      }else if(c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length){
        var lo = s.charCodeAt(i + 1);
        var cp = 0x10000 + ((c - 0xD800) << 10) + (lo - 0xDC00);
        out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
        i++;
      }else{
        out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
      }
    }
    return out;
  }
  function sha256Hex(str){
    var bytes = utf8Bytes(str);
    var bitLen = bytes.length * 8;
    var hi = Math.floor(bitLen / 4294967296), lo = bitLen >>> 0;
    bytes.push(0x80);
    while(bytes.length % 64 !== 56) bytes.push(0);
    bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
    bytes.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
    var H = [
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ];
    var w = new Array(64), off, i, j;
    for(off = 0; off < bytes.length; off += 64){
      for(i = 0; i < 16; i++){
        w[i] = (bytes[off + i * 4] << 24) | (bytes[off + i * 4 + 1] << 16) |
               (bytes[off + i * 4 + 2] << 8) | bytes[off + i * 4 + 3];
      }
      for(i = 16; i < 64; i++){
        var s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        var s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for(i = 0; i < 64; i++){
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ ((~e) & g);
        var t1 = (h + S1 + ch + SHA256_K[i] + w[i]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0;
        d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var out = "";
    for(j = 0; j < 8; j++){
      var hex = (H[j] >>> 0).toString(16);
      while(hex.length < 8) hex = "0" + hex;
      out += hex;
    }
    return out;
  }
  /* 定长比较：不提前 return，避免按位置提前结束的比较 */
  function sameHash(a, b){
    if(typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
    var diff = 0;
    for(var i = 0; i < a.length; i++) diff |= (a.charCodeAt(i) ^ b.charCodeAt(i));
    return diff === 0;
  }
  /* 返回 Promise<boolean>：比对的是不可逆哈希，源码与内存中都不出现口令原文 */
  function checkTeacherCode(code){
    var input = trim(code);
    if(!input) return Promise.resolve(false);
    return Promise.resolve(sameHash(sha256Hex(input), CFG.teacherCodeHash));
  }

  /* ---------------- 弹幕 ---------------- */
  function sendDanmaku(text){
    var id = state.identity;
    if(!id) return Promise.reject(new Error("请先进入课堂"));
    var content = trim(text).slice(0, 200);
    if(!content) return Promise.reject(new Error("弹幕内容不能为空"));
    return ensureClient().then(function(c){
      return c.database.from("cf_danmaku").insert({
        room: id.room, content: content, nickname: id.nickname, visible: true
      }).select("id, content, nickname, created_at");
    }).then(unwrap);
  }
  function fetchDanmaku(sinceId, limit){
    var n = parseInt(sinceId, 10) || 0;
    return ensureClient().then(function(c){
      var q = c.database.from("cf_danmaku")
        .select("id, room, content, nickname, visible, created_at")
        .eq("room", roomOf())
        .gt("id", n)
        .order("id", {ascending:true})
        .limit(Math.min(parseInt(limit, 10) || 100, 500));
      return q;
    }).then(unwrap);
  }
  function hideDanmaku(id){
    if(!state.identity || state.identity.role !== "teacher") return Promise.reject(new Error("仅教师可隐藏弹幕"));
    return ensureClient().then(function(c){
      return c.database.from("cf_danmaku").update({visible:false}).eq("id", id).select("id, visible");
    }).then(unwrap);
  }

  /* ---------------- 题目 ---------------- */
  function publishQuestion(q){
    if(!state.identity || state.identity.role !== "teacher") return Promise.reject(new Error("仅教师可发布题目"));
    var stem = trim(q.stem).slice(0, 500);
    if(!stem) return Promise.reject(new Error("题干不能为空"));
    var payload = {
      room: roomOf(),
      stem: stem,
      options: JSON.stringify((q.options || []).map(function(o){ return trim(o).slice(0, 120); }).filter(Boolean)),
      answer_index: parseInt(q.answer_index, 10) >= 0 ? parseInt(q.answer_index, 10) : 0,
      explanation: trim(q.explanation || "").slice(0, 500),
      published: true,
      updated_at: new Date().toISOString()
    };
    return ensureClient().then(function(c){
      return c.database.from("cf_questions").insert(payload).select("id, stem, options, published, created_at");
    }).then(unwrap);
  }
  /* withKey = true 时才把 answer_index 一起取回：学生端拿不到正确答案，教师端才能算准确率 */
  function fetchQuestions(sinceId, withKey){
    var n = parseInt(sinceId, 10) || 0;
    var cols = "id, room, stem, options, published, created_at" + (withKey ? ", answer_index" : "");
    return ensureClient().then(function(c){
      return c.database.from("cf_questions")
        .select(cols)
        .eq("room", roomOf())
        .eq("published", true)
        .gt("id", n)
        .order("id", {ascending:true})
        .limit(100);
    }).then(unwrap).then(function(rows){
      /* 考勤会话与题目共用 cf_questions，靠 stem 哨兵区分；题目接口不返回考勤行 */
      return (rows || []).filter(function(r){ return !isAttendanceRow(r); });
    });
  }
  function withdrawQuestion(id){
    if(!state.identity || state.identity.role !== "teacher") return Promise.reject(new Error("仅教师可撤回题目"));
    return ensureClient().then(function(c){
      return c.database.from("cf_questions").update({published:false, updated_at:new Date().toISOString()}).eq("id", id).select("id, published");
    }).then(unwrap);
  }

  /* ---------------- 答卷 ---------------- */
  function submitAnswer(questionId, choice){
    if(!state.identity) return Promise.reject(new Error("请先进入课堂"));
    var qid = parseInt(questionId, 10);
    var idx = parseInt(choice, 10);
    if(!qid || idx < 0) return Promise.reject(new Error("作答无效"));
    return ensureClient().then(function(c){
      return c.database.from("cf_answers").insert({
        question_id: qid, room: roomOf(), display_name: state.identity.nickname, choice: idx
      }).select("id, question_id, choice, created_at");
    }).then(unwrap);
  }
  function fetchAnswers(questionId){
    return ensureClient().then(function(c){
      return c.database.from("cf_answers")
        .select("id, question_id, display_name, choice, created_at")
        .eq("room", roomOf())
        .eq("question_id", parseInt(questionId, 10))
        .order("id", {ascending:true})
        .limit(500);
    }).then(unwrap);
  }

  /* ---------------- 随堂练习作答 ----------------
     与正式题目共用 cf_answers，question_id 落在 QUIZ_BASE 之后的区间。
     教师端据此还原每个人的练习得分与每题正确率。 */
  function submitQuizAnswer(bankIndex, choice){
    if(!state.identity) return Promise.reject(new Error("请先进入课堂"));
    var idx = parseInt(bankIndex, 10);
    var c = parseInt(choice, 10);
    if(isNaN(idx) || idx < 0) return Promise.reject(new Error("练习题目下标无效"));
    if(!(c >= 0 && c <= 3)) return Promise.reject(new Error("练习作答无效"));
    return ensureClient().then(function(client){
      return client.database.from("cf_answers").insert({
        question_id: QUIZ_BASE + idx,
        room: roomOf(),
        display_name: state.identity.nickname,
        choice: c
      }).select("id, question_id, display_name, choice, created_at");
    }).then(unwrap);
  }
  function fetchQuizAnswers(){
    return ensureClient().then(function(c){
      return c.database.from("cf_answers")
        .select("id, question_id, display_name, choice, created_at")
        .eq("room", roomOf())
        .gt("question_id", QUIZ_BASE - 1)
        .order("id", {ascending:true})
        .limit(500);
    }).then(unwrap);
  }

  /* ---------------- 考勤签到（v1.7） ----------------
     约束：本期不改云端表结构，因此考勤会话复用 cf_questions（靠 stem 哨兵区分），
     签到记录复用 cf_answers（question_id = 该会话的行 id）。两者都不会新建表。 */
  var ATT_MARK = "[考勤]";
  var ATT_KINDS = { "in": "签到", "out": "签退" };
  function isAttendanceRow(row){
    return String((row && row.stem) || "").indexOf(ATT_MARK) === 0;
  }
  function attStemOf(cfg){
    return ATT_MARK + " 第 " + cfg.week + " 周 " + (ATT_KINDS[cfg.kind] || ATT_KINDS["in"]);
  }
  /* 教师发布一个考勤窗口：week 周次、kind 签到/签退、minutes 窗口时长、可选 lat/lng/radius 地点范围 */
  function publishAttendance(cfg){
    if(!state.identity || state.identity.role !== "teacher") return Promise.reject(new Error("仅教师可发起考勤"));
    var week = parseInt(cfg && cfg.week, 10);
    if(!(week >= 1 && week <= 17)) return Promise.reject(new Error("周次须为 1–17"));
    var kind = (cfg && cfg.kind === "out") ? "out" : "in";
    var minutes = parseInt(cfg && cfg.minutes, 10);
    if(!(minutes >= 1 && minutes <= 120)) return Promise.reject(new Error("签到时长须为 1–120 分钟"));
    var radius = parseInt(cfg && cfg.radius, 10);
    var hasLoc = !!(cfg && typeof cfg.lat === "number" && typeof cfg.lng === "number" &&
      isFinite(cfg.lat) && isFinite(cfg.lng));
    var conf = {
      week: week, kind: kind, minutes: minutes,
      lat: hasLoc ? Number(cfg.lat) : null,
      lng: hasLoc ? Number(cfg.lng) : null,
      radius: (radius >= 1 && radius <= 2000) ? radius : 100
    };
    var payload = {
      room: roomOf(),
      stem: attStemOf(conf),
      options: JSON.stringify(conf),
      answer_index: 0,
      explanation: "考勤会话",
      published: true,
      updated_at: new Date().toISOString()
    };
    return ensureClient().then(function(c){
      return c.database.from("cf_questions").insert(payload).select("id, stem, options, published, created_at");
    }).then(unwrap);
  }
  /* 取考勤会话（含已结束的）：与题目列表同一张表，这里只留考勤行并解析出配置 */
  function fetchAttendance(sinceId){
    var n = parseInt(sinceId, 10) || 0;
    return ensureClient().then(function(c){
      return c.database.from("cf_questions")
        .select("id, room, stem, options, published, created_at")
        .eq("room", roomOf())
        .eq("published", true)
        .gt("id", n)
        .order("id", {ascending:true})
        .limit(100);
    }).then(unwrap).then(function(rows){
      return (rows || []).filter(isAttendanceRow).map(function(r){
        var cfg = {};
        try { cfg = JSON.parse(r.options) || {}; } catch(e){ cfg = {}; }
        return { id: r.id, stem: r.stem, created_at: r.created_at, week: parseInt(cfg.week, 10), kind: cfg.kind === "out" ? "out" : "in",
                 minutes: parseInt(cfg.minutes, 10) || 10, lat: cfg.lat, lng: cfg.lng, radius: parseInt(cfg.radius, 10) || 100 };
      });
    });
  }
  /* 学生签到：verified = true 表示定位校验通过；记录复用 cf_answers，choice 0 = 已校验 / 1 = 未校验 */
  function signAttendance(sessionId, verified){
    return submitAnswer(sessionId, verified ? 0 : 1);
  }
  function fetchSignRecords(sessionId){
    return fetchAnswers(sessionId);
  }

  /* ---------------- 举手（v1.7） ----------------
     复用 cf_danmaku：举手消息以哨兵开头，其他同学与教师都能从弹幕流里看到；不新增表。 */
  var HAND_MARK = "[举手]";
  function raiseHand(text){
    var t = trim(text).slice(0, 60);
    return sendDanmaku(HAND_MARK + (t ? " " + t : ""));
  }
  function isHandRow(row){
    return String((row && row.content) || "").indexOf(HAND_MARK) === 0;
  }
  /* 把弹幕行拆成「举手」与「普通弹幕」两组；hand 里带上回答文本（可为空 = 只举手） */
  /* ---------------- 互动增强（v1.8） ----------------
     约定：新增互动继续复用 cf_danmaku，用内容前缀区分消息类型，不新增云端表。
     教师/学生角色校验仍是前端校验，不构成服务端鉴权。 */
  var WORD_START = "[词云题]", WORD_ANSWER = "[词云答]", WORD_END = "[词云结束]";
  var REACTION = "[反应]";
  var QUESTION = "[提问]", ANON_QUESTION = "[匿名提问]", UPVOTE = "[顶]", ANSWERED = "[已答]";
  var BUZZ_START = "[抢答开始]", BUZZ = "[抢答]", BUZZ_END = "[抢答结束]";
  var TIMER = "[计时]";
  var POINT_ADJ = "[加分]";
  var BOARD = "[积分榜]";
  var REACTION_EMOJIS = ["👍", "❤️", "😂", "🎉", "🔥", "👏", "🤔", "😮"];

  function startsWith(v, p){ return String(v == null ? "" : v).indexOf(p) === 0; }
  function parseAfter(row, mark){ return trim(String((row && row.content) || "").slice(mark.length)); }
  function metaKind(row){
    var c = String((row && row.content) || "");
    if(startsWith(c, HAND_MARK)) return "hand";
    if(startsWith(c, WORD_START)) return "wordStart";
    if(startsWith(c, WORD_ANSWER)) return "wordAnswer";
    if(startsWith(c, WORD_END)) return "wordEnd";
    if(startsWith(c, REACTION)) return "reaction";
    if(startsWith(c, ANON_QUESTION)) return "anonQuestion";
    if(startsWith(c, QUESTION)) return "question";
    if(startsWith(c, UPVOTE)) return "upvote";
    if(startsWith(c, ANSWERED)) return "answered";
    if(startsWith(c, BUZZ_START)) return "buzzStart";
    if(startsWith(c, BUZZ)) return "buzz";
    if(startsWith(c, BUZZ_END)) return "buzzEnd";
    if(startsWith(c, TIMER)) return "timer";
    if(startsWith(c, POINT_ADJ)) return "point";
    if(startsWith(c, BOARD)) return "board";
    return "";
  }
  function isMetaRow(row){ return !!metaKind(row); }
  function isNormalDanmaku(row){ return !isMetaRow(row); }

  function classifyDanmaku(rows){
    var out = { normal: [], hands: [], wordPrompts: [], wordAnswers: [], wordEnds: [],
                questions: [], upvotes: [], answered: [], buzzStarts: [], buzz: [], buzzEnds: [],
                reactions: [], timers: [], points: [], boards: [] };
    var sorted = (rows || []).slice().sort(function(a, b){ return (a.id || 0) - (b.id || 0); });
    sorted.forEach(function(r){
      var kind = metaKind(r);
      var c = String((r && r.content) || "");
      if(!kind){ out.normal.push(r); return; }
      if(kind === "hand"){
        out.hands.push({ id: r.id, nickname: r.nickname, created_at: r.created_at,
          visible: r.visible !== false, text: trim(c.slice(HAND_MARK.length)) });
      } else if(kind === "wordStart"){
        out.wordPrompts.push({ id: r.id, nickname: r.nickname, created_at: r.created_at,
          text: parseAfter(r, WORD_START) });
      } else if(kind === "wordAnswer"){
        out.wordAnswers.push({ id: r.id, nickname: r.nickname, created_at: r.created_at,
          word: parseAfter(r, WORD_ANSWER) });
      } else if(kind === "wordEnd"){
        out.wordEnds.push({ id: r.id, nickname: r.nickname, created_at: r.created_at });
      } else if(kind === "reaction"){
        var rest = parseAfter(r, REACTION).split(/\s+/);
        out.reactions.push({ id: r.id, nickname: r.nickname, created_at: r.created_at,
          emoji: rest[0] || "", targetId: parseInt(rest[1], 10) || 0 });
      } else if(kind === "question" || kind === "anonQuestion"){
        out.questions.push({ id: r.id, nickname: r.nickname, created_at: r.created_at,
          visible: r.visible !== false, anonymous: kind === "anonQuestion",
          text: parseAfter(r, kind === "anonQuestion" ? ANON_QUESTION : QUESTION) });
      } else if(kind === "upvote"){
        out.upvotes.push({ id: r.id, nickname: r.nickname, created_at: r.created_at,
          questionId: parseInt(parseAfter(r, UPVOTE), 10) || 0 });
      } else if(kind === "answered"){
        out.answered.push({ id: r.id, nickname: r.nickname, created_at: r.created_at,
          questionId: parseInt(parseAfter(r, ANSWERED), 10) || 0 });
      } else if(kind === "buzzStart"){
        out.buzzStarts.push({ id: r.id, nickname: r.nickname, created_at: r.created_at,
          roundId: parseAfter(r, BUZZ_START) });
      } else if(kind === "buzz"){
        out.buzz.push({ id: r.id, nickname: r.nickname, created_at: r.created_at,
          roundId: parseAfter(r, BUZZ) });
      } else if(kind === "buzzEnd"){
        out.buzzEnds.push({ id: r.id, nickname: r.nickname, created_at: r.created_at,
          roundId: parseAfter(r, BUZZ_END) });
      } else if(kind === "timer"){
        out.timers.push({ id: r.id, nickname: r.nickname, created_at: r.created_at,
          endsAt: parseInt(parseAfter(r, TIMER), 10) || 0 });
      } else if(kind === "point"){
        var p = {};
        try { p = JSON.parse(parseAfter(r, POINT_ADJ)) || {}; } catch(e){ p = {}; }
        out.points.push({ id: r.id, nickname: r.nickname, created_at: r.created_at,
          name: trim(p.n || p.name || ""), delta: parseInt(p.d, 10) || 0, reason: trim(p.r || p.reason || "") });
      } else if(kind === "board"){
        var b = {};
        try { b = JSON.parse(parseAfter(r, BOARD)) || {}; } catch(e){ b = {}; }
        out.boards.push({ id: r.id, nickname: r.nickname, created_at: r.created_at, data: b });
      } else {
        out.normal.push(r);
      }
    });
    return out;
  }
  /* 兼容旧接口：现在 splitHands 也返回全部信号分类结果，normal 里不再混入任何哨兵消息 */
  function splitHands(rows){ return classifyDanmaku(rows); }

  function teacherOnly(action){
    if(!state.identity) return new Error("请先进入课堂");
    if(state.identity.role !== "teacher") return new Error("仅教师可" + action);
    return null;
  }
  function insertDanmakuRaw(content, nicknameOverride){
    var id = state.identity;
    if(!id) return Promise.reject(new Error("请先进入课堂"));
    var text = trim(content).slice(0, 200);
    if(!text) return Promise.reject(new Error("消息内容不能为空"));
    return ensureClient().then(function(c){
      return c.database.from("cf_danmaku").insert({
        room: id.room, content: text, nickname: nicknameOverride || id.nickname, visible: true
      }).select("id, content, nickname, created_at");
    }).then(unwrap);
  }
  function sendWordCloudStart(prompt){
    var e = teacherOnly("发起词云"); if(e) return Promise.reject(e);
    var t = trim(prompt).slice(0, 80);
    if(!t) return Promise.reject(new Error("词云题目不能为空"));
    return insertDanmakuRaw(WORD_START + " " + t);
  }
  function sendWordCloudAnswer(word){
    var w = trim(word).slice(0, 24);
    if(!w) return Promise.reject(new Error("请输入一个关键词"));
    return insertDanmakuRaw(WORD_ANSWER + " " + w);
  }
  function sendWordCloudEnd(){
    var e = teacherOnly("结束词云"); if(e) return Promise.reject(e);
    return insertDanmakuRaw(WORD_END);
  }
  function sendReaction(emoji, targetId){
    if(REACTION_EMOJIS.indexOf(emoji) < 0) return Promise.reject(new Error("不支持的表情"));
    var tid = parseInt(targetId, 10) || 0;
    return insertDanmakuRaw(REACTION + " " + emoji + " " + tid);
  }
  function sendQuestion(text, anonymous){
    var t = trim(text).slice(0, 160);
    if(!t) return Promise.reject(new Error("问题不能为空"));
    var mark = anonymous ? ANON_QUESTION : QUESTION;
    return insertDanmakuRaw(mark + " " + t, anonymous ? "匿名同学" : null);
  }
  function upvoteQuestion(id){
    var qid = parseInt(id, 10) || 0;
    if(!qid) return Promise.reject(new Error("问题编号无效"));
    return insertDanmakuRaw(UPVOTE + " " + qid);
  }
  function markAnswered(id){
    var e = teacherOnly("标记已答"); if(e) return Promise.reject(e);
    var qid = parseInt(id, 10) || 0;
    if(!qid) return Promise.reject(new Error("问题编号无效"));
    return insertDanmakuRaw(ANSWERED + " " + qid);
  }
  function sendBuzzStart(roundId){
    var e = teacherOnly("开始抢答"); if(e) return Promise.reject(e);
    var rid = trim(roundId).slice(0, 24);
    if(!rid) return Promise.reject(new Error("抢答轮次无效"));
    return insertDanmakuRaw(BUZZ_START + " " + rid);
  }
  function sendBuzz(roundId){
    var rid = trim(roundId).slice(0, 24);
    if(!rid) return Promise.reject(new Error("抢答轮次无效"));
    return insertDanmakuRaw(BUZZ + " " + rid);
  }
  function sendBuzzEnd(roundId){
    var e = teacherOnly("结束抢答"); if(e) return Promise.reject(e);
    var rid = trim(roundId).slice(0, 24);
    if(!rid) return Promise.reject(new Error("抢答轮次无效"));
    return insertDanmakuRaw(BUZZ_END + " " + rid);
  }
  function sendTimer(endsAt){
    var e = teacherOnly("控制计时器"); if(e) return Promise.reject(e);
    return insertDanmakuRaw(TIMER + " " + (parseInt(endsAt, 10) || 0));
  }
  function adjustPoints(name, delta, reason){
    var e = teacherOnly("调整积分"); if(e) return Promise.reject(e);
    var n = trim(name).slice(0, 30), d = parseInt(delta, 10);
    if(!n) return Promise.reject(new Error("请输入学生姓名"));
    if(!(d >= -50 && d <= 50) || d === 0) return Promise.reject(new Error("加减分须在 -50 到 50 之间且不能为 0"));
    var payload = { n: n, d: d, r: trim(reason).slice(0, 40) };
    return insertDanmakuRaw(POINT_ADJ + " " + JSON.stringify(payload));
  }
  function publishBoard(data){
    var e = teacherOnly("公布积分榜"); if(e) return Promise.reject(e);
    return insertDanmakuRaw(BOARD + " " + JSON.stringify(data || {}));
  }
  function fetchLatestDanmaku(limit){
    var lim = Math.min(parseInt(limit, 10) || 200, 500);
    return ensureClient().then(function(c){
      return c.database.from("cf_danmaku")
        .select("id, room, content, nickname, visible, created_at")
        .eq("room", roomOf())
        .order("id", {ascending:false})
        .limit(lim);
    }).then(unwrap).then(function(rows){ return (rows || []).reverse(); });
  }

  /* ---------------- 轮询调度 ---------------- */
  /* A2：原实现用空 catch 吞掉全部异常，断网时界面无任何反馈。
     现增加可选 onError 回调，把失败上报给调用方，由调用方限流提示并在连续失败时降级。 */
  function poll(task, ms, onError){
    var timer = null, stopped = false;
    function run(){
      if(stopped) return;
      Promise.resolve().then(task).catch(function(err){
        if(typeof onError === "function"){
          try { onError(err); } catch(e){}
        }
      });
    }
    run();
    timer = setInterval(run, ms || CFG.pollMs);
    return function(){ stopped = true; clearInterval(timer); };
  }

  state.identity = loadIdentity();

  window.ClassFlowCloud = {
    config: CFG,
    ready: ensureClient,
    probeCloud: probeCloud,
    getIdentity: function(){ return state.identity; },
    setIdentity: setIdentity,
    clearIdentity: clearIdentity,
    checkTeacherCode: checkTeacherCode,
    sha256: sha256Hex,
    sendDanmaku: sendDanmaku,
    fetchDanmaku: fetchDanmaku,
    hideDanmaku: hideDanmaku,
    publishQuestion: publishQuestion,
    fetchQuestions: fetchQuestions,
    withdrawQuestion: withdrawQuestion,
    submitAnswer: submitAnswer,
    fetchAnswers: fetchAnswers,
    quizBase: QUIZ_BASE,
    submitQuizAnswer: submitQuizAnswer,
    fetchQuizAnswers: fetchQuizAnswers,
    attMark: ATT_MARK,
    handMark: HAND_MARK,
    publishAttendance: publishAttendance,
    fetchAttendance: fetchAttendance,
    signAttendance: signAttendance,
    fetchSignRecords: fetchSignRecords,
    raiseHand: raiseHand,
    isHandRow: isHandRow,
    splitHands: splitHands,
    classifyDanmaku: classifyDanmaku,
    isMetaRow: isMetaRow,
    isNormalDanmaku: isNormalDanmaku,
    metaKind: metaKind,
    reactionEmojis: REACTION_EMOJIS,
    sendWordCloudStart: sendWordCloudStart,
    sendWordCloudAnswer: sendWordCloudAnswer,
    sendWordCloudEnd: sendWordCloudEnd,
    sendReaction: sendReaction,
    sendQuestion: sendQuestion,
    upvoteQuestion: upvoteQuestion,
    markAnswered: markAnswered,
    sendBuzzStart: sendBuzzStart,
    sendBuzz: sendBuzz,
    sendBuzzEnd: sendBuzzEnd,
    sendTimer: sendTimer,
    adjustPoints: adjustPoints,
    publishBoard: publishBoard,
    fetchLatestDanmaku: fetchLatestDanmaku,
    poll: poll
  };
})();
