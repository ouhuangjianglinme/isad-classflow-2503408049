/* ===========================================================
   ClassFlow · 《信息系统分析与设计》课堂悬浮条
   功能：名单导入 / 考勤状态标记 / 选课名单.json 生成 · 弹幕 · 练习入口
   依赖：无（原生 JS）；样式见 style.css 末尾 ClassFlow 段
   =========================================================== */
(function(){
  "use strict";

  var STORE_KEY  = "isad_classflow_roster_v1";
  var SESSION_KEY = "isad_classflow_prompted_v1";
  var ROSTER_URL = "../%E9%80%89%E8%AF%BE%E5%90%8D%E5%8D%95.json";
  var REPO_FILE = "选课名单.json";
  var XLSX_LIB = "../vendor/xlsx.full.min.js";
  var DB_NAME = "isad-classflow";
  var GH_API = "https://api.github.com/repos/DSDH-Python/ISAD";
  var GH_BRANCH = "main";
  var GH_TOKEN_KEY = "isad_classflow_github_token_v1";
  var STATUS = ["正常", "请假", "缺勤", "迟到", "早退", "其他"];
  var STATUS_CODE = {"正常":"normal", "请假":"leave", "缺勤":"absent", "迟到":"late", "早退":"early", "其他":"other"};
  var SEEDS = [
    "欢迎来到《信息系统分析与设计》课堂",
    "ClassFlow 弹幕已开启，请文明发言",
    "有疑问可以课后在课程仓库提 Issue",
    "第 1—9 章实验共用同一项目主线",
    "记得保存学习进度与练习证据"
  ];

  var state = {
    roster: {课程:"信息系统分析与设计", 更新时间:"", 学生:[]},
    modal: null,
    lastFocus: null,
    toastTimer: null,
    danmakuOn: false,
    danmakuTimer: null,
    rosterView: {filter:"全部", keyword:""},
    xlsxPromise: null,
    githubToken: "",
    live: {dmStop:null, qStop:null, lastDm:0, lastQ:0, currentQ:0, dmList:[],
           failCount:0, degraded:false, failToastAt:0, retryTimer:null,
           /* qs: 题目时间线（只留 id 与 created_at），用来划分弹幕名次的轮次
              dmRanks: 弹幕 id -> 本轮名次；qsReady: 题目时间线就绪的 Promise */
           qs:[], qsReady:null, dmRanks:{}, dmSeen:{}, quizWarned:false}
  };

  function cloud(){ return window.ClassFlowCloud || null; }

  /* ---------------- 通用工具 ---------------- */
  function esc(v){
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function trim(v){ return String(v == null ? "" : v).trim(); }
  function byId(id){ return document.getElementById(id); }
  /* 教材目录可能有多份：原件 html教材/ 与优化版 textbook-cf/。
     站在教材目录内时相对链接直接可用（返回 ""）；站在仓库根时优先指向优化版。 */
  var TEXTBOOK_DIRS = ["html教材", "textbook-cf"];
  function currentTextbookDir(){
    var p = decodeURIComponentSafe(location.pathname);
    for(var i = 0; i < TEXTBOOK_DIRS.length; i++){
      if(p.indexOf("/" + TEXTBOOK_DIRS[i] + "/") > -1) return TEXTBOOK_DIRS[i];
    }
    return null;
  }
  function baseHref(){
    try { return currentTextbookDir() ? "" : TEXTBOOK_DIRS[1] + "/"; }
    catch(e){ return ""; }
  }
  function isHomepage(){
    return !!currentTextbookDir() && /index\.html$/.test(decodeURIComponentSafe(location.pathname));
  }
  function decodeURIComponentSafe(s){
    try { return decodeURIComponent(s); } catch(e){ return s; }
  }
  function toast(msg, type){
    var t = byId("cfToast");
    if(!t){
      t = document.createElement("div");
      t.id = "cfToast";
      t.className = "cf-toast";
      t.setAttribute("role", "status");
      t.setAttribute("aria-live", "polite");
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.className = "cf-toast show" + (type ? " " + type : "");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function(){ t.className = "cf-toast"; }, 3200);
  }

  /* ---------------- 名单解析 ---------------- */
  function detectDelimiter(line){
    var s = String(line || "");
    var tabs = (s.match(/\t/g) || []).length;
    var commas = (s.match(/,/g) || []).length;
    var cn = (s.match(/，/g) || []).length;
    var semi = (s.match(/;/g) || []).length;
    var best = null, max = 0;
    if(tabs > max){ best = "\t"; max = tabs; }
    if(commas > max){ best = ","; max = commas; }
    if(cn > max){ best = "，"; max = cn; }
    if(semi > max){ best = ";"; max = semi; }
    return best;
  }
  function parseCsvLine(line){
    var out = [], cur = "", quoted = false;
    for(var i = 0; i < line.length; i++){
      var c = line.charAt(i);
      if(c === '"'){
        if(quoted && line.charAt(i + 1) === '"'){ cur += '"'; i++; }
        else quoted = !quoted;
      }else if(c === "," && !quoted){
        out.push(cur.trim()); cur = "";
      }else cur += c;
    }
    out.push(cur.trim());
    return out;
  }
  function splitLine(line, delim){
    if(delim === null) return line.trim().split(/\s{2,}/).map(trim);
    if(delim === ",") return parseCsvLine(line);
    return line.split(delim).map(trim);
  }
  function pick(o, keys){
    for(var i = 0; i < keys.length; i++){
      var v = o[keys[i]];
      if(v !== undefined && v !== null && v !== "") return v;
    }
    return "";
  }
  function normalizeData(data){
    var arr = Array.isArray(data) ? data : ((data && (data.学生 || data.students || data.data)) || []);
    if(!Array.isArray(arr)) return [];
    return arr.map(function(o){
      return {
        序号: pick(o, ["序号", "no", "NO", "index", "order"]),
        学号: pick(o, ["学号", "studentId", "student_id", "sid", "id", "ID"]),
        姓名: pick(o, ["姓名", "name", "Name"]),
        专业: pick(o, ["专业", "major", "Major", "院系"]),
        状态: pick(o, ["状态", "status", "statusText"]),
        备注: pick(o, ["备注", "note", "remark"])
      };
    });
  }
  function parseRosterText(text){
    var t = String(text || "").trim();
    if(!t) return {header:[], rows:[], hasHeader:false};
    if(t.charAt(0) === "[" || t.charAt(0) === "{"){
      var data;
      try { data = JSON.parse(t); }
      catch(e){ throw new Error("JSON 解析失败：" + e.message); }
      var arr = normalizeData(data);
      if(!arr.length) throw new Error("JSON 中没有读到学生记录");
      var keys = ["序号", "学号", "姓名", "专业", "状态", "备注"];
      return {
        header: keys,
        rows: arr.map(function(s){ return keys.map(function(k){ return s[k] || ""; }); }),
        hasHeader: true,
        json: true
      };
    }
    var lines = t.split(/\r?\n/).filter(function(l){ return l.trim(); });
    var delim = detectDelimiter(lines[0]);
    var matrix = lines.map(function(l){ return splitLine(l, delim); });
    var width = 0;
    matrix.forEach(function(r){ if(r.length > width) width = r.length; });
    if(width > 12) width = 12;
    matrix.forEach(function(r){ while(r.length < width) r.push(""); });
    var hasHeader = matrix[0].some(function(c){
      return /学号|姓名|专业|序号|student|name|major|^id$|^no\.?$/i.test(trim(c));
    });
    var header = hasHeader ? matrix[0].slice(0, width) : [];
    if(!hasHeader){ for(var i = 0; i < width; i++) header.push("第" + (i + 1) + "列"); }
    var rows = hasHeader ? matrix.slice(1) : matrix;
    return {header:header, rows:rows, hasHeader:hasHeader, delimiter:delim};
  }
  function guessMapping(parsed){
    var g = {};
    var patterns = {
      学号: /学号|student\s*id|^id$|^sno$|^no\./i,
      姓名: /姓名|名字|^name$/i,
      专业: /专业|major|院系/i,
      状态: /状态|考勤|status/i,
      备注: /备注|说明|note|remark/i,
      序号: /序号|^no\.?$|编号|index|序/i
    };
    ["学号", "姓名", "专业", "状态", "备注", "序号"].forEach(function(k){
      for(var i = 0; i < parsed.header.length; i++){
        if(g[k] === undefined && patterns[k].test(trim(parsed.header[i]))) g[k] = i;
      }
    });
    if(!parsed.hasHeader){
      if(parsed.header.length >= 4){ g.序号 = 0; g.学号 = 1; g.姓名 = 2; g.专业 = 3; }
      else if(parsed.header.length === 3){ g.学号 = 0; g.姓名 = 1; g.专业 = 2; }
      else if(parsed.header.length === 2){ g.学号 = 0; g.姓名 = 1; }
    }
    return g;
  }

  /* ---------------- 存取与 JSON ---------------- */
  function loadLocal(){
    try {
      var raw = localStorage.getItem(STORE_KEY);
      var data = raw ? JSON.parse(raw) : null;
      return data && Array.isArray(data.学生) ? data : null;
    } catch(e){ return null; }
  }
  function saveLocal(){
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state.roster));
      return true;
    } catch(e){
      toast("本机存储不可用，状态可能无法保留", "warn");
      return false;
    }
  }
  function hasRoster(){ return state.roster.学生.length > 0; }
  function rosterJson(){
    return JSON.stringify({
      课程: state.roster.课程 || "信息系统分析与设计",
      更新时间: state.roster.更新时间 || "",
      学生: state.roster.学生.map(function(s){
        return {
          序号: Number(s.序号) || 0,
          学号: String(s.学号 || ""),
          姓名: String(s.姓名 || ""),
          专业: String(s.专业 || ""),
          状态: STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常",
          备注: String(s.备注 || "")
        };
      })
    }, null, 2);
  }
  function downloadJson(text){
    try {
      var blob = new Blob([text], {type:"application/json;charset=utf-8"});
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "选课名单.json";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function(){ URL.revokeObjectURL(url); }, 1500);
      return true;
    } catch(e){ return false; }
  }
  /* ---- A5 课堂数据入仓：导出为可版本化的文本文件 ---- */
  function downloadText(filename, text, mime){
    try {
      var blob = new Blob([text], {type:(mime || "text/plain") + ";charset=utf-8"});
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function(){ URL.revokeObjectURL(url); }, 1500);
      return true;
    } catch(e){ return false; }
  }
  /* 脱敏规则：学号保留前 4 位与后 2 位，中间以 * 代替；姓名保留姓氏，其余以 * 代替 */
  function maskStudentId(sid){
    var s = trim(sid);
    if(!s) return "";
    if(s.length <= 6) return s.charAt(0) + new Array(s.length).join("*");
    return s.slice(0, 4) + new Array(s.length - 5).join("*") + s.slice(-2);
  }
  function maskName(name){
    var s = trim(name);
    if(!s) return "";
    if(s.length === 1) return s;
    return s.charAt(0) + new Array(s.length).join("*");
  }
  function todayStamp(){
    var d = new Date();
    function p(n){ return n < 10 ? "0" + n : String(n); }
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }
  /* 组装数据包：名单 / 考勤 来自本机，弹幕 / 题目 / 答卷 来自云端（仅教师且已进入课堂时） */
  function buildDataPack(){
    var students = state.roster.学生 || [];
    var pack = {
      schema: "classflow-data/1",
      course: state.roster.课程 || "信息系统分析与设计",
      generatedAt: new Date().toISOString(),
      maskRule: {
        学号: "保留前 4 位与后 2 位，中间以 * 代替",
        姓名: "保留姓氏，其余以 * 代替"
      },
      roster: students.map(function(s, i){
        return {序号: i + 1, 学号: maskStudentId(s.学号), 姓名: maskName(s.姓名), 专业: s.专业 || "未填写"};
      }),
      attendance: students.map(function(s, i){
        return {
          序号: i + 1,
          学号: maskStudentId(s.学号),
          姓名: maskName(s.姓名),
          状态: STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常",
          备注: s.备注 || ""
        };
      }),
      danmaku: [],
      questions: [],
      answers: []
    };
    var cloudOk = hasCloud() && liveIdentity();
    if(!cloudOk) return Promise.resolve(pack);
    var jobs = [
      cloud().fetchDanmaku(0, 100).then(function(rows){
        pack.danmaku = rows.map(function(r){
          return {
            id: r.id, 昵称: maskName(r.nickname), 内容: r.content,
            可见: r.visible !== false, 时间: r.created_at
          };
        });
      }).catch(function(){}),
      cloud().fetchQuestions(0).then(function(rows){
        pack.questions = rows.map(function(r){
          return {id: r.id, 题干: r.stem, 选项: parseOptions(r.options), 已发布: r.published, 时间: r.created_at};
        });
      }).catch(function(){})
    ];
    return Promise.all(jobs).then(function(){
      var qids = pack.questions.map(function(q){ return q.id; });
      if(!qids.length) return pack;
      return Promise.all(qids.map(function(qid){
        return cloud().fetchAnswers(qid).then(function(rows){
          rows.forEach(function(r){
            pack.answers.push({
              题目ID: r.question_id, 昵称: maskName(r.display_name),
              选项: "ABCD".charAt(r.choice) || String(r.choice), 时间: r.created_at
            });
          });
        }).catch(function(){});
      })).then(function(){ return pack; });
    }).then(function(){ return pack; });
  }
  function answersCsv(pack){
    var head = "题目ID,昵称,选项,时间";
    var lines = (pack.answers || []).map(function(a){
      return [a.题目ID, a.昵称, a.选项, a.时间].map(function(v){
        var s = String(v == null ? "" : v);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(",");
    });
    return [head].concat(lines).join("\r\n");
  }
  function exportClassData(){
    if(!hasRoster()){ toast("本机还没有名单，请先导入", "warn"); return; }
    buildDataPack().then(function(pack){
      var stamp = todayStamp();
      downloadText("classflow-data-" + stamp + ".json", JSON.stringify(pack, null, 2), "application/json");
      if(pack.answers && pack.answers.length){
        setTimeout(function(){
          downloadText("answers-" + stamp + ".csv", answersCsv(pack), "text/csv");
        }, 300);
      }
      toast("已导出数据包：名单 " + pack.roster.length + " 条 / 弹幕 " + pack.danmaku.length +
            " 条 / 题目 " + pack.questions.length + " 道 / 答卷 " + pack.answers.length + " 份");
    }).catch(function(e){
      toast("导出失败：" + (e && e.message ? e.message : "未知错误"), "warn");
    });
  }

  /* ---- 导出到仓库：绑定目录后可一键写入 ---- */
  function openDb(){
    return new Promise(function(resolve, reject){
      if(!window.indexedDB){ reject(new Error("浏览器不支持目录记忆")); return; }
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function(){ req.result.createObjectStore("settings"); };
      req.onsuccess = function(){ resolve(req.result); };
      req.onerror = function(){ reject(req.error || new Error("数据库打开失败")); };
    });
  }
  function getRepoHandle(){
    return openDb().then(function(db){
      return new Promise(function(resolve, reject){
        var req = db.transaction("settings", "readonly").objectStore("settings").get("repoDir");
        req.onsuccess = function(){ resolve(req.result || null); };
        req.onerror = function(){ reject(req.error); };
      });
    }).catch(function(){ return null; });
  }
  function setRepoHandle(handle){
    return openDb().then(function(db){
      return new Promise(function(resolve, reject){
        var tx = db.transaction("settings", "readwrite");
        tx.objectStore("settings").put(handle, "repoDir");
        tx.oncomplete = function(){ resolve(true); };
        tx.onerror = function(){ reject(tx.error); };
      });
    }).catch(function(){ return false; });
  }
  function canWrite(handle){
    if(!handle || !handle.queryPermission) return Promise.resolve(false);
    return handle.queryPermission({mode:"readwrite"}).then(function(p){ return p === "granted"; }).catch(function(){ return false; });
  }
  function askWrite(handle){
    if(!handle || !handle.requestPermission) return Promise.resolve(false);
    return handle.requestPermission({mode:"readwrite"}).then(function(p){ return p === "granted"; }).catch(function(){ return false; });
  }
  function writeToDir(handle, text){
    return handle.getFileHandle(REPO_FILE, {create:true})
      .then(function(fh){ return fh.createWritable(); })
      .then(function(w){ return w.write(text).then(function(){ return w.close(); }); });
  }
  function updateRepoState(){
    var el = byId("cfRepoState");
    if(!el) return;
    if(!window.showDirectoryPicker){ el.textContent = "本地目录：当前浏览器不支持直接写入，可使用下载方式。"; return; }
    getRepoHandle().then(function(h){
      if(!h){ el.textContent = "本地目录：尚未绑定，点「写入本地目录」时选择 ISAD 仓库根目录。"; return; }
      canWrite(h).then(function(ok){
        el.textContent = ok ? "本地目录：已绑定，可一键写入 " + REPO_FILE + "。" : "本地目录：已绑定，写入时会请求重新授权。";
      });
    });
  }
  function saveToRepo(forcePick){
    var text = rosterJson();
    if(!hasRoster()){ openImport(); return; }
    if(!window.showDirectoryPicker){
      downloadJson(text);
      toast("当前浏览器不支持直接写入目录，已下载 " + REPO_FILE);
      return;
    }
    getRepoHandle().then(function(handle){
      if(forcePick || !handle) return null;
      return canWrite(handle).then(function(ok){
        if(ok) return handle;
        return askWrite(handle).then(function(ok2){ return ok2 ? handle : null; });
      });
    }).then(function(handle){
      if(handle) return handle;
      return window.showDirectoryPicker({id:"isad-repo", mode:"readwrite"}).then(function(picked){
        return setRepoHandle(picked).then(function(){ return picked; });
      });
    }).then(function(handle){
      if(!handle) return;
      return writeToDir(handle, text).then(function(){
        toast("已写入仓库目录：" + REPO_FILE);
        updateRepoState();
      });
    }).catch(function(e){
      if(e && e.name === "AbortError"){ toast("已取消导出", "warn"); return; }
      downloadJson(text);
      toast("直接写入失败，已改为下载 JSON", "warn");
    });
  }
  function loadXlsxLib(){
    if(window.XLSX) return Promise.resolve(window.XLSX);
    if(state.xlsxPromise) return state.xlsxPromise;
    state.xlsxPromise = new Promise(function(resolve, reject){
      var s = document.createElement("script");
      s.src = XLSX_LIB;
      s.onload = function(){ window.XLSX ? resolve(window.XLSX) : reject(new Error("解析库未就绪")); };
      s.onerror = function(){ state.xlsxPromise = null; reject(new Error("解析库加载失败")); };
      document.head.appendChild(s);
    });
    return state.xlsxPromise;
  }
  function loadFromRepo(silent){
    return fetch(ROSTER_URL + "?t=" + Date.now(), {cache:"no-store"})
      .then(function(r){ if(!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function(data){
        var arr = normalizeData(data);
        if(!arr.length) throw new Error("仓库名单为空");
        state.roster.学生 = arr.map(function(s, i){
          return {
            序号: s.序号 || (i + 1),
            学号: trim(s.学号),
            姓名: trim(s.姓名),
            专业: trim(s.专业),
            状态: STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常",
            备注: trim(s.备注)
          };
        });
        state.roster.更新时间 = (data && data.更新时间) || new Date().toLocaleString("zh-CN");
        saveLocal();
        refreshRosterRows();
        if(!silent) toast("已从仓库载入 " + arr.length + " 人");
        return arr.length;
      })
      .catch(function(e){
        if(!silent) toast("读取仓库名单失败：" + e.message, "warn");
        throw e;
      });
  }

  /* ---------------- 上传到线上仓库（GitHub Contents API） ---------------- */
  function toBase64(str){
    if(window.TextEncoder){
      var bytes = new TextEncoder().encode(str), bin = "";
      for(var i = 0; i < bytes.length; i += 0x8000){
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      }
      return btoa(bin);
    }
    return btoa(unescape(encodeURIComponent(str)));
  }
  function ghHeaders(token){
    return {
      "Authorization": "Bearer " + token,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json"
    };
  }
  function ghPath(){ return encodeURIComponent(REPO_FILE); }
  function getOnlineSha(token){
    return fetch(GH_API + "/contents/" + ghPath() + "?ref=" + GH_BRANCH, {headers:ghHeaders(token)})
      .then(function(r){
        if(r.status === 200) return r.json().then(function(j){ return j.sha || null; });
        if(r.status === 404) return null;
        if(r.status === 401) throw new Error("令牌无效或已过期");
        if(r.status === 403) throw new Error("没有访问权限或请求过于频繁");
        throw new Error("HTTP " + r.status);
      });
  }
  function putOnline(token, text, sha){
    var payload = {message:"ClassFlow: 更新选课名单", content:toBase64(text), branch:GH_BRANCH};
    if(sha) payload.sha = sha;
    return fetch(GH_API + "/contents/" + ghPath(), {
      method:"PUT", headers:ghHeaders(token), body:JSON.stringify(payload)
    }).then(function(r){
      return r.json().then(function(j){
        var failed = (typeof r.status === "number") ? (r.status >= 400) : !r.ok;
        if(failed) throw new Error(j.message || ("HTTP " + (r.status || "")));
        return j;
      });
    });
  }
  function getToken(){
    if(state.githubToken) return state.githubToken;
    try { return sessionStorage.getItem(GH_TOKEN_KEY) || ""; } catch(e){ return ""; }
  }
  function openUploadModal(){
    var token = getToken();
    var body =
      '<p class="cf-sub">将当前名单直接提交到线上仓库 <code>DSDH-Python/ISAD</code> → <code>' + REPO_FILE + '</code>（<code>' + GH_BRANCH + '</code> 分支）。</p>' +
      '<label class="cf-field"><span>GitHub Personal Access Token</span>' +
        '<input type="password" id="cfToken" autocomplete="off" spellcheck="false" placeholder="ghp_… 或 github_pat_…" value="' + esc(token) + '">' +
      '</label>' +
      '<label class="cf-check"><input type="checkbox" id="cfRememberToken"' + (token ? " checked" : "") + '> 本次会话记住令牌（只存于浏览器会话，不写入本地文件）</label>' +
      '<p class="cf-sub">令牌需对该仓库有 Contents 写权限：经典 token 勾选 <code>repo</code>；fine-grained token 授予该仓库 <code>Contents: write</code>。' +
        '<a href="https://github.com/settings/tokens/new?scopes=repo&description=ISAD%20ClassFlow" target="_blank" rel="noopener noreferrer">创建令牌 →</a></p>' +
      '<p class="cf-sub" id="cfUploadStatus">令牌只用于调用 GitHub API，不会随名单内容上传。</p>';
    var foot =
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" data-cf-modal="doUpload">上传并提交</button>';
    openModal("上传到线上仓库", body, foot);
  }
  function performUpload(){
    var input = byId("cfToken");
    var token = input ? input.value.trim() : "";
    if(!token){ toast("请输入 GitHub 令牌", "warn"); return; }
    state.githubToken = token;
    try {
      if(byId("cfRememberToken").checked) sessionStorage.setItem(GH_TOKEN_KEY, token);
      else sessionStorage.removeItem(GH_TOKEN_KEY);
    } catch(e){}
    var status = byId("cfUploadStatus");
    status.textContent = "正在检查线上文件…";
    var text = rosterJson();
    getOnlineSha(token).then(function(sha){
      status.textContent = "正在提交到 GitHub…";
      return putOnline(token, text, sha);
    }).then(function(res){
      var url = res.html_url || ("https://github.com/DSDH-Python/ISAD/blob/" + GH_BRANCH + "/" + ghPath());
      status.innerHTML = '✓ 已上传并提交 · <a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">查看线上文件 →</a>';
      status.className = "cf-sub cf-ok-inline";
      toast("已上传到线上仓库");
    }).catch(function(e){
      var msg = (e && e.message) || "未知错误";
      if(msg.indexOf("fetch") > -1 || msg.indexOf("Failed") > -1) msg = "网络请求失败，请检查网络后重试";
      status.textContent = "上传失败：" + msg;
      status.className = "cf-sub";
      toast("上传失败：" + msg, "warn");
    });
  }

  /* ---------------- 悬浮条 ---------------- */
  function initDock(){
    if(byId("cfDock")) return;
    var dock = document.createElement("aside");
    dock.id = "cfDock";
    dock.className = "cf-dock";
    dock.setAttribute("aria-label", "ClassFlow 课堂工具");
    dock.innerHTML =
      '<div class="cf-tools" id="cfTools" hidden>' +
        '<button type="button" class="cf-tool" data-cf="roster"><span class="cf-ico">名</span><span>名单</span></button>' +
        '<button type="button" class="cf-tool" data-cf="live"><span class="cf-ico">互</span><span>互动</span></button>' +
        '<button type="button" class="cf-tool" data-cf="danmaku" aria-pressed="false"><span class="cf-ico">弹</span><span>弹幕</span></button>' +
        '<button type="button" class="cf-tool" data-cf="practice"><span class="cf-ico">练</span><span>练习</span></button>' +
        '<button type="button" class="cf-tool" data-cf="export" title="上传到线上仓库（GitHub）"><span class="cf-ico">云</span><span>上传</span></button>' +
      '</div>' +
      '<button type="button" class="cf-toggle" id="cfToggle" aria-expanded="false" aria-controls="cfTools" aria-label="展开 ClassFlow 课堂工具">' +
        '<span class="cf-mark">CF</span><span class="cf-name">ClassFlow</span><span class="cf-arrow" aria-hidden="true">›</span>' +
      '</button>';
    document.body.appendChild(dock);

    byId("cfToggle").addEventListener("click", function(){
      var tools = byId("cfTools");
      var open = tools.hidden;
      tools.hidden = !open;
      dock.classList.toggle("open", open);
      this.setAttribute("aria-expanded", String(open));
      this.setAttribute("aria-label", (open ? "收起" : "展开") + " ClassFlow 课堂工具");
      if(open && !hasRoster() && isHomepage()){
        var prompted = false;
        try { prompted = sessionStorage.getItem(SESSION_KEY) === "1"; } catch(e){}
        if(!prompted){
          try { sessionStorage.setItem(SESSION_KEY, "1"); } catch(e){}
          openImport();
        }
      }
    });

    dock.addEventListener("click", function(e){
      var btn = e.target.closest ? e.target.closest(".cf-tool") : null;
      if(!btn) return;
      var action = btn.getAttribute("data-cf");
      if(action === "roster"){ hasRoster() ? openRoster() : openImport(); }
      else if(action === "live") openLiveEntry();
      else if(action === "danmaku") toggleDanmaku(btn);
      else if(action === "practice") openPractice();
      else if(action === "export") openUploadModal();
    });
  }

  /* ---------------- 弹窗 ---------------- */
  function ensureModal(){
    if(state.modal) return state.modal;
    var m = document.createElement("div");
    m.className = "cf-modal";
    m.id = "cfModal";
    m.hidden = true;
    m.setAttribute("role", "dialog");
    m.setAttribute("aria-modal", "true");
    m.setAttribute("aria-labelledby", "cfModalTitle");
    m.innerHTML =
      '<div class="cf-modal-card">' +
        '<header class="cf-modal-head"><h3 class="cf-modal-title" id="cfModalTitle"></h3>' +
        '<button type="button" class="cf-modal-close" data-cf-modal="close" aria-label="关闭弹窗">×</button></header>' +
        '<div class="cf-modal-body"></div><footer class="cf-modal-foot"></footer>' +
      '</div>';
    document.body.appendChild(m);
    state.modal = m;
    m.addEventListener("click", function(e){
      if(e.target === m) closeModal();
    });
    m.querySelector(".cf-modal-close").addEventListener("click", closeModal);
    document.addEventListener("keydown", function(e){
      if(!state.modal || state.modal.hidden) return;
      if(e.key === "Escape"){ closeModal(); return; }
      if(e.key !== "Tab") return;
      var f = state.modal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]');
      if(!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if(e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
      else if(!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
    });
    return m;
  }
  function wireFoot(){
    var foot = state.modal.querySelector(".cf-modal-foot");
    function handle(e){
      var b = e.target.closest ? e.target.closest("[data-cf-modal]") : null;
      if(!b) return;
      var a = b.getAttribute("data-cf-modal");
      if(a === "close") closeModal();
      else if(a === "liveEnter") enterLive();
      else if(a === "liveSwitch"){ cloud().clearIdentity(); stopLiveSync(); closeModal(); openLiveEntry(); }
      else if(a === "livePublish"){
        var stem = byId("cfQStem"), opts = byId("cfQOpts"), ans = byId("cfQAnswer");
        if(!stem || !stem.value.trim()){ toast("请输入题干", "warn"); return; }
        var list = opts.value.split(/\r?\n/).map(function(x){ return x.trim(); }).filter(Boolean);
        if(list.length < 2){ toast("至少填写两个选项", "warn"); return; }
        cloud().publishQuestion({stem:stem.value, options:list, answer_index:ans.value}).then(function(){
          toast("题目已发布给学生端"); stem.value = ""; opts.value = ""; refreshTeacherList();
        }).catch(function(err){ toast(err.message, "warn"); });
      }
      else if(a.indexOf("quizPick:") === 0){ quizAnswer(parseInt(a.slice(9), 10)); }
      else if(a === "quizNext"){ quizNext(); }
      else if(a.indexOf("quizCh:") === 0){ quizStart(parseInt(a.slice(7), 10)); renderQuiz(); }
      else if(a === "quizChapters"){ renderQuizChapters(); }
      else if(a === "quizRestart"){ quizStart(quizState ? quizState.ch : 1); renderQuiz(); }
      else if(a === "liveSend") sendLive();
      else if(a === "attPublish") attPublish();
      else if(a === "attLoc") attUseLocation();
      else if(a === "attScore") openAttScore();
      else if(a === "attSign") attSign();
      else if(a === "handUp") handUp();
      else if(a === "liveBack") openTeacherPanel(liveIdentity());
      else if(a === "save") openUploadModal();
      else if(a === "doUpload") performUpload();
      else if(a === "localSave") saveToRepo();
      else if(a === "download"){ downloadJson(rosterJson()); toast("已下载 选课名单.json"); }
      else if(a === "roster") openRoster();
      else if(a === "pack") exportClassData();
      else if(a === "import") openImport();
      else if(a === "reload") loadFromRepo(false).catch(function(){});
      else if(a === "rebind") saveToRepo(true);  /* 本地目录备用路径 */
      else if(a === "send"){
        var input = byId("cfDanmakuText");
        if(input && input.value.trim()){ shoot(input.value.trim()); input.value = ""; input.focus(); }
        else toast("请输入弹幕内容", "warn");
      }
      else if(a === "stop"){
        var dockBtn = document.querySelector('#cfDock [data-cf="danmaku"]');
        closeModal();
        toggleDanmaku(dockBtn);
      }
      else if(a === "clear"){
        if(confirm("确定清空本机名单吗？仓库中的 JSON 文件不会被删除。")){
          state.roster.学生 = [];
          state.roster.更新时间 = "";
          saveLocal();
          closeModal();
          toast("名单已清空");
        }
      }
    }
    foot.onclick = handle;
    var mb = state.modal.querySelector(".cf-modal-body");
    if(mb) mb.addEventListener("click", handle);
  }
  function openModal(title, bodyHtml, footHtml){
    var m = ensureModal();
    state.lastFocus = document.activeElement;
    m.querySelector(".cf-modal-title").textContent = title;
    var oldBody = m.querySelector(".cf-modal-body");
    var freshBody = oldBody.cloneNode(false);
    oldBody.parentNode.replaceChild(freshBody, oldBody);
    freshBody.innerHTML = bodyHtml;
    m.querySelector(".cf-modal-foot").innerHTML = footHtml || "";
    m.hidden = false;
    document.body.classList.add("cf-lock");
    wireFoot();
    var f = m.querySelector(".cf-modal-body button, .cf-modal-body input, .cf-modal-body textarea, .cf-modal-body select");
    if(f) f.focus();
    return m;
  }
  function closeModal(){
    if(!state.modal || state.modal.hidden) return;
    state.modal.hidden = true;
    document.body.classList.remove("cf-lock");
    if(state.lastFocus && typeof state.lastFocus.focus === "function") state.lastFocus.focus();
    state.lastFocus = null;
  }

  /* ---------------- 导入名单 ---------------- */
  function openImport(){
    var body =
      '<p class="cf-sub">支持 Excel 复制粘贴（制表符分隔）、<b>.xls / .xlsx</b> 工作簿、CSV / TSV / TXT / JSON 文件；首行可以是表头。导入后生成 <code>选课名单.json</code>。</p>' +
      '<label class="cf-field"><span>粘贴名单</span><textarea id="cfInput" rows="8" spellcheck="false" placeholder="序号,学号,姓名,专业&#10;1,2503408001,张三,信息资源管理&#10;2,2503408002,李四,图书馆学"></textarea></label>' +
      '<label class="cf-field"><span>或选择文件（.xls / .xlsx / .csv / .tsv / .txt / .json）</span><input type="file" id="cfFile" accept=".xls,.xlsx,.csv,.tsv,.txt,.json,text/csv,application/json,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>' +
      '<p class="cf-sub" id="cfRepoState"></p>' +
      '<div id="cfPreview" class="cf-preview" hidden></div>';
    var foot =
      '<label class="cf-check"><input type="radio" name="cfMode" value="replace" checked> 替换现有名单</label>' +
      '<label class="cf-check"><input type="radio" name="cfMode" value="append"' + (hasRoster() ? "" : " disabled") + '> 追加到现有名单</label>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" id="cfParse">解析并预览</button>';
    var m = openModal("导入选课名单", body, foot);
    updateRepoState();

    byId("cfFile").addEventListener("change", function(e){
      var file = e.target.files && e.target.files[0];
      if(!file) return;
      var name = file.name.toLowerCase();
      var reader = new FileReader();
      if(/\.(xls|xlsx)$/.test(name)){
        reader.onload = function(){
          loadXlsxLib().then(function(XLSX){
            var wb = XLSX.read(new Uint8Array(reader.result), {type:"array"});
            var sheet = wb.SheetNames[0];
            if(!sheet) throw new Error("工作簿中没有工作表");
            var csv = XLSX.utils.sheet_to_csv(wb.Sheets[sheet], {blankrows:false});
            byId("cfInput").value = csv;
            toast("已读取工作表“" + sheet + "”，请点击“解析并预览”");
          }).catch(function(err){
            toast("Excel 读取失败：" + err.message + "；可另存为 CSV 后导入", "warn");
          });
        };
        reader.onerror = function(){ toast("文件读取失败", "warn"); };
        reader.readAsArrayBuffer(file);
        return;
      }
      reader.onload = function(){ byId("cfInput").value = String(reader.result || ""); toast("文件已读入，请点击“解析并预览”"); };
      reader.onerror = function(){ toast("文件读取失败", "warn"); };
      reader.readAsText(file, "UTF-8");
    });
    byId("cfParse").addEventListener("click", function(){
      var text = byId("cfInput").value;
      if(!text.trim()){ toast("请先粘贴名单或选择文件", "warn"); return; }
      var parsed;
      try { parsed = parseRosterText(text); }
      catch(err){ toast(err.message, "warn"); return; }
      if(!parsed.rows.length){ toast("没有读到数据行", "warn"); return; }
      renderPreview(parsed);
    });
  }
  /* ---------------- A1 名单校验 ---------------- */
  var ROSTER_FIELD_KEYS = ["序号", "学号", "姓名", "专业", "状态", "备注"];
  /* 逐行校验。纯函数：只吃 parsed/映射、只吐问题清单，不触碰 DOM，便于单元测试。
     行号口径与原文件一致：有表头时数据行从第 2 行起算。 */
  function validateRoster(parsed, mapping){
    var issues = [];
    var sidCount = {}, firstLine = {};
    var lineBase = parsed.json ? 0 : (parsed.hasHeader ? 1 : 0);
    function lineOf(idx){ return idx + 1 + lineBase; }
    function sidOf(row){ return mapping.学号 !== undefined ? trim(row[mapping.学号]) : ""; }
    function nameOf(row){ return mapping.姓名 !== undefined ? trim(row[mapping.姓名]) : ""; }

    parsed.rows.forEach(function(row, idx){
      var sid = sidOf(row), name = nameOf(row);
      if(!sid && !name) return;                       /* 整行为空，不计入异常 */
      if(sid){
        if(!/^\d{8,12}$/.test(sid)){
          issues.push({行号: lineOf(idx), 类型:"格式非法", 字段:"学号", 值: sid, 说明:"学号应为 8–12 位数字"});
        }
        sidCount[sid] = (sidCount[sid] || 0) + 1;
        if(firstLine[sid] === undefined) firstLine[sid] = lineOf(idx);
      }
      if(!name){
        issues.push({行号: lineOf(idx), 类型:"缺姓名", 字段:"姓名", 值: sid, 说明:"该行没有姓名"});
      }
    });

    var dup = {};
    Object.keys(sidCount).forEach(function(sid){
      if(sidCount[sid] > 1) dup[sid] = {次数: sidCount[sid], 首行: firstLine[sid]};
    });
    Object.keys(dup).forEach(function(sid){
      parsed.rows.forEach(function(row, idx){
        if(sidOf(row) === sid){
          issues.push({
            行号: lineOf(idx), 类型:"重复学号", 字段:"学号", 值: sid,
            说明:"与第 " + dup[sid].首行 + " 行重复，共出现 " + dup[sid].次数 + " 次"
          });
        }
      });
    });
    issues.sort(function(a, b){ return a.行号 - b.行号; });
    return {issues: issues, dupSid: dup, lineBase: lineBase};
  }
  function issuesHtml(check){
    if(!check.issues.length){
      return '<div class="cf-issues cf-issues-ok"><b>✓ 未发现重复学号、学号格式异常或缺失姓名</b></div>';
    }
    var shown = check.issues.slice(0, 30);
    return '<div class="cf-issues"><b>发现 ' + check.issues.length +
      " 处数据问题（重复学号在导入时跳过，其余为提示）</b><ul>" +
      shown.map(function(it){
        return "<li>" + esc(it.类型) + "｜第 " + it.行号 + " 行｜" + esc(it.字段) + "：" +
               esc(it.值 || "（空）") + " — " + esc(it.说明) + "</li>";
      }).join("") +
      (check.issues.length > shown.length ? "<li>… 其余 " + (check.issues.length - shown.length) + " 处未列出</li>" : "") +
      "</ul></div>";
  }
  function renderPreview(parsed, mappingOverride){
    var box = byId("cfPreview");
    if(!box) return;
    var guess = mappingOverride || guessMapping(parsed);
    var selects = parsed.header.map(function(h, i){
      return '<select data-col="' + i + '" aria-label="第' + (i + 1) + '列映射">' +
        '<option value="">不使用</option>' +
        ROSTER_FIELD_KEYS.map(function(k){ return '<option value="' + k + '"' + (guess[k] === i ? " selected" : "") + '>' + k + "</option>"; }).join("") +
        "</select>";
    }).join("");
    var head = "<tr><th></th>" + selects + "</tr><tr><th>行号</th>" +
      parsed.header.map(function(h){ return "<th>" + esc(h) + "</th>"; }).join("") + "</tr>";

    var check = validateRoster(parsed, guess);
    var badLines = {};
    check.issues.forEach(function(it){ badLines[it.行号] = true; });

    var body = parsed.rows.slice(0, 8).map(function(row, idx){
      var lineNo = idx + 1 + check.lineBase;
      var cells = row.map(function(c, ci){
        var isMissing = guess.专业 === ci && !trim(c);
        return '<td' + (isMissing ? ' class="cf-cell-missing" title="专业为空，导入时填入「未填写」"' : "") + ">" +
               esc(isMissing ? "未填写" : c) + "</td>";
      }).join("");
      return "<tr" + (badLines[lineNo] ? ' class="cf-row-bad"' : "") + ">" +
             '<td class="cf-line-no">' + lineNo + "</td>" + cells + "</tr>";
    }).join("");

    box.innerHTML =
      '<div class="cf-preview-head">识别到 ' + parsed.rows.length + " 行 · 请在第一行下拉框确认列对应关系（下方预览前 8 行）</div>" +
      issuesHtml(check) +
      '<div class="cf-table-scroll"><table class="cf-table cf-preview-table"><thead>' + head + "</thead><tbody>" + body + "</tbody></table></div>" +
      '<button type="button" class="cf-btn" id="cfConfirm">确认导入</button>';
    box.hidden = false;
    byId("cfConfirm").addEventListener("click", function(){ confirmImport(parsed); });
    /* 改动列映射后重新校验，保证提示与当前映射一致 */
    Array.prototype.forEach.call(box.querySelectorAll("select[data-col]"), function(sel){
      sel.addEventListener("change", function(){
        var m = {};
        Array.prototype.forEach.call(box.querySelectorAll("select[data-col]"), function(x){
          if(x.value) m[x.value] = parseInt(x.getAttribute("data-col"), 10);
        });
        renderPreview(parsed, m);
      });
    });
    box.scrollIntoView({behavior:"smooth", block:"nearest"});
  }
  function confirmImport(parsed){
    var mapping = {};
    var sels = byId("cfPreview").querySelectorAll("select[data-col]");
    Array.prototype.forEach.call(sels, function(s){
      if(s.value) mapping[s.value] = parseInt(s.getAttribute("data-col"), 10);
    });
    if(mapping.学号 === undefined && mapping.姓名 === undefined){
      toast("请至少指定“学号”或“姓名”列", "warn"); return;
    }
    var mode = "replace";
    var checked = document.querySelector('input[name="cfMode"]:checked');
    if(checked) mode = checked.value;
    if(mode === "append" && !hasRoster()) mode = "replace";

    var list = mode === "append" ? state.roster.学生.slice() : [];
    var seen = {};
    list.forEach(function(s){ if(s.学号) seen[String(s.学号)] = true; });
    /* A1：把原先「静默 return」的三种跳过原因分别计数并回报给教师 */
    var added = 0, skipDup = 0, skipEmpty = 0, missingMajor = 0, missingName = 0;
    var badFormat = [];
    var lineBase = parsed.json ? 0 : (parsed.hasHeader ? 1 : 0);

    parsed.rows.forEach(function(row, idx){
      var lineNo = idx + 1 + lineBase;
      var sid = mapping.学号 !== undefined ? trim(row[mapping.学号]) : "";
      var name = mapping.姓名 !== undefined ? trim(row[mapping.姓名]) : "";
      if(!sid && !name){ skipEmpty++; return; }
      if(sid && seen[sid]){ skipDup++; return; }
      var rawStatus = mapping.状态 !== undefined ? trim(row[mapping.状态]) : "";
      var major = mapping.专业 !== undefined ? trim(row[mapping.专业]) : "";
      var remark = mapping.备注 !== undefined ? trim(row[mapping.备注]) : "";
      var no = mapping.序号 !== undefined ? trim(row[mapping.序号]) : "";
      if(sid && !/^\d{8,12}$/.test(sid)) badFormat.push(lineNo);
      if(!major) missingMajor++;
      if(!name) missingName++;
      list.push({
        序号: no || (list.length + 1),
        学号: sid || ("—" + (list.length + 1)),
        姓名: name || "（未填）",
        专业: major || "未填写",
        状态: STATUS.indexOf(rawStatus) > -1 ? rawStatus : "正常",
        备注: remark
      });
      if(sid) seen[sid] = true;
      added++;
    });
    if(!added){ toast("没有可导入的有效行，请检查列映射", "warn"); return; }
    list.forEach(function(s, i){ s.序号 = i + 1; });
    state.roster.学生 = list;
    state.roster.更新时间 = new Date().toLocaleString("zh-CN");
    saveLocal();
    var json = rosterJson();
    downloadJson(json);
    showImportSuccess({
      行数: parsed.rows.length, 成功: added, 跳过重复学号: skipDup, 跳过空行: skipEmpty,
      学号格式异常: badFormat, 专业缺失: missingMajor, 缺失姓名: missingName, 模式: mode
    }, json);
  }
  function showImportSuccess(summary, json){
    var m = state.modal;
    var skipped = summary.跳过重复学号 + summary.跳过空行;
    var detail = [];
    if(summary.跳过重复学号) detail.push("重复学号 " + summary.跳过重复学号 + " 行");
    if(summary.跳过空行) detail.push("空行 " + summary.跳过空行 + " 行");
    var warn = [];
    if(summary.学号格式异常.length){
      warn.push("学号格式异常 " + summary.学号格式异常.length + " 行（第 " +
        summary.学号格式异常.slice(0, 12).join("、") +
        (summary.学号格式异常.length > 12 ? "…" : "") + " 行，已照常导入，请核对）");
    }
    if(summary.专业缺失) warn.push("专业为空 " + summary.专业缺失 + " 行（已填「未填写」）");
    if(summary.缺失姓名) warn.push("缺姓名 " + summary.缺失姓名 + " 行（已填「（未填）」）");

    m.querySelector(".cf-modal-title").textContent = "导入完成";
    m.querySelector(".cf-modal-body").innerHTML =
      '<div class="cf-ok"><b>✓ 成功 ' + summary.成功 + " 行" +
        (skipped ? " / 跳过 " + skipped + " 行" + (detail.length ? "（" + detail.join("，") + "）" : "") : " / 无跳过行") +
        "</b>" +
      '<p>共读取 ' + summary.行数 + " 行数据，" + (summary.模式 === "append" ? "以追加方式" : "以覆盖方式") +
        "写入本机名单。</p>" +
      (warn.length ? '<p class="cf-sub cf-warn-note">提示：' + warn.join("；") + "</p>" : "") +
      "<p>已生成 <code>选课名单.json</code>，包含序号、学号、姓名、专业（另含状态、备注），并自动下载了一份。</p>" +
      '<p class="cf-sub">点击下方「上传到线上仓库」，用有写权限的 GitHub 令牌即可把 <code>选课名单.json</code> 直接提交到线上仓库；也可写入本地目录或下载后手动提交。</p></div>' +
      '<pre class="cf-json-preview">' + esc(json.slice(0, 1200)) + (json.length > 1200 ? "\n…" : "") + "</pre>";
    m.querySelector(".cf-modal-foot").innerHTML =
      '<button type="button" class="cf-btn" data-cf-modal="save">上传到线上仓库</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="localSave">写入本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="download">重新下载 JSON</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="roster">查看全班名单</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>';
    wireFoot();
  }

  /* ---------------- 全班名单与考勤状态 ---------------- */
  function statsHtml(){
    var c = {全部:state.roster.学生.length};
    STATUS.forEach(function(s){ c[s] = 0; });
    state.roster.学生.forEach(function(s){
      var k = STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常";
      c[k]++;
    });
    var keys = ["全部"].concat(STATUS);
    return '<div class="cf-stats">' + keys.map(function(k){
      return '<span class="cf-stat">' + k + " <b>" + c[k] + "</b></span>";
    }).join("") + "</div>";
  }
  function rowsHtml(){
    var kw = state.rosterView.keyword.toLowerCase();
    var filter = state.rosterView.filter;
    var rows = [];
    state.roster.学生.forEach(function(s, i){
      if(filter !== "全部" && (STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常") !== filter) return;
      var hay = [s.序号, s.学号, s.姓名, s.专业, s.备注].join(" ").toLowerCase();
      if(kw && hay.indexOf(kw) < 0) return;
      rows.push({i:i, s:s});
    });
    if(!rows.length) return '<tr><td colspan="6" class="cf-empty">没有符合条件的学生</td></tr>';
    return rows.map(function(r){
      var s = r.s, st = STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常";
      return "<tr>" +
        "<td>" + esc(s.序号) + "</td>" +
        "<td>" + esc(s.学号) + "</td>" +
        "<td><b>" + esc(s.姓名) + "</b></td>" +
        "<td>" + esc(s.专业) + "</td>" +
        '<td><select class="cf-status cf-s-' + STATUS_CODE[st] + '" data-status="' + r.i + '" aria-label="' + esc(s.姓名) + '的考勤状态">' +
          STATUS.map(function(k){ return '<option value="' + k + '"' + (k === st ? " selected" : "") + ">" + k + "</option>"; }).join("") +
        "</select></td>" +
        '<td><input class="cf-remark" data-remark="' + r.i + '" value="' + esc(s.备注) + '" placeholder="备注" aria-label="' + esc(s.姓名) + '的备注"></td>' +
      "</tr>";
    }).join("");
  }
  function refreshRosterRows(){
    var m = state.modal;
    if(!m || m.hidden) return;
    var body = m.querySelector(".cf-modal-body");
    var tbody = byId("cfRosterRows");
    if(!body || !tbody) return;
    tbody.innerHTML = rowsHtml();
    var stats = byId("cfStats");
    if(stats) stats.innerHTML = statsHtml();
    Array.prototype.forEach.call(body.querySelectorAll(".cf-chip"), function(chip){
      chip.classList.toggle("on", chip.getAttribute("data-filter") === state.rosterView.filter);
    });
  }
  function openRoster(){
    state.rosterView = {filter:"全部", keyword:""};
    var body =
      '<div id="cfStats">' + statsHtml() + "</div>" +
      '<div class="cf-toolbar"><input id="cfSearch" class="cf-search" type="search" placeholder="搜索学号 / 姓名 / 专业" aria-label="搜索名单">' +
      '<div class="cf-chips">' + ["全部"].concat(STATUS).map(function(k){
        return '<button type="button" class="cf-chip' + (k === "全部" ? " on" : "") + '" data-filter="' + k + '">' + k + "</button>";
      }).join("") + "</div></div>" +
      '<div class="cf-table-scroll"><table class="cf-table"><thead><tr>' +
        "<th>序号</th><th>学号</th><th>姓名</th><th>专业</th><th>状态</th><th>备注</th>" +
      "</tr></thead><tbody id=\"cfRosterRows\">" + rowsHtml() + "</tbody></table></div>" +
      '<p class="cf-sub" id="cfRepoState"></p>' +
      '<p class="cf-sub">状态与备注保存在本机浏览器；上传到线上仓库后全班可见。更新时间：' + esc(state.roster.更新时间 || "—") + "</p>";
    var foot =
      '<button type="button" class="cf-btn" data-cf-modal="save">上传到线上仓库</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="localSave">写入本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="download">下载 JSON</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="rebind">换本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="reload">从仓库载入</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="pack">导出数据包</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="import">重新导入</button>' +
      '<button type="button" class="cf-btn danger" data-cf-modal="clear">清空名单</button>';
    var m = openModal("全班名单 · 考勤标记", body, foot);
    updateRepoState();
    var mb = m.querySelector(".cf-modal-body");
    mb.addEventListener("input", function(e){
      if(e.target.id === "cfSearch"){
        state.rosterView.keyword = e.target.value.trim();
        refreshRosterRows();
      }
      if(e.target.matches && e.target.matches("[data-remark]")){
        var i = parseInt(e.target.getAttribute("data-remark"), 10);
        if(state.roster.学生[i]){
          state.roster.学生[i].备注 = e.target.value;
          state.roster.更新时间 = new Date().toLocaleString("zh-CN");
          saveLocal();
        }
      }
    });
    mb.addEventListener("change", function(e){
      if(!e.target.matches || !e.target.matches("[data-status]")) return;
      var i = parseInt(e.target.getAttribute("data-status"), 10);
      var s = state.roster.学生[i];
      if(!s) return;
      s.状态 = e.target.value;
      s.备注 = s.备注 || "";
      state.roster.更新时间 = new Date().toLocaleString("zh-CN");
      saveLocal();
      e.target.className = "cf-status cf-s-" + (STATUS_CODE[s.状态] || "other");
      refreshRosterRows();
      toast(s.姓名 + " 已标记为“" + s.状态 + "”");
    });
    mb.addEventListener("click", function(e){
      var chip = e.target.closest ? e.target.closest("[data-filter]") : null;
      if(!chip) return;
      state.rosterView.filter = chip.getAttribute("data-filter");
      refreshRosterRows();
    });
  }

  /* ---------------- 云端师生互动 ---------------- */
  function hasCloud(){ return !!cloud(); }
  function liveIdentity(){ return hasCloud() ? cloud().getIdentity() : null; }

  /* ---------------- 本机私有课堂号 ----------------
     以前课堂号默认填 defaultRoom（全平台同一个 "ISAD"），两台电脑谁都不改就会进同一个房间，
     互相看到对方的弹幕与答题。现在每台设备默认拿到一个自己的私有课堂号；
     需要全班互通时，教师和学生手动填同一个课堂号即可。 */
  var ROOM_KEY = "isad_classflow_room_v1";
  function personalRoom(){
    var r = "";
    try {
      r = localStorage.getItem(ROOM_KEY) || "";
      if(!r){
        var abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789", s = "";
        for(var i = 0; i < 6; i++){ s += abc.charAt(Math.floor(Math.random() * abc.length)); }
        r = "P-" + s;
        localStorage.setItem(ROOM_KEY, r);
      }
    } catch(e){ r = "P-LOCAL"; }
    return r;
  }

  function openLiveEntry(){
    if(!hasCloud()){ toast("互动模块未加载", "warn"); return; }
    var id = liveIdentity();
    if(id){ openLivePanel(); return; }
    var body =
      '<p class="cf-sub">输入课堂号与昵称即可进入；同一课堂号内学生弹幕与答题实时汇聚到教师端（约 2 秒同步）。</p>' +
      '<p class="cf-sub">课堂号默认是本机私有号，只有这台电脑能看到，别人进不来。要让全班互通，教师和学生请填<b>同一个</b>课堂号。</p>' +
      '<label class="cf-field"><span>身份</span><select id="cfLiveRole">' +
        '<option value="student">学生（发弹幕 / 答题）</option>' +
        '<option value="teacher">教师（发布题目 / 管理弹幕）</option>' +
      '</select></label>' +
      '<label class="cf-field"><span>课堂号</span><input id="cfLiveRoom" type="text" maxlength="24" value="' + esc(personalRoom()) + '" placeholder="例如 ISAD-2026"></label>' +
      '<label class="cf-field"><span>昵称 / 姓名</span><input id="cfLiveName" type="text" maxlength="40" placeholder="例如：张三"></label>' +
      '<div id="cfTeacherGate" hidden><label class="cf-field"><span>教师口令</span><input id="cfTeacherCode" type="password" autocomplete="off" placeholder="教师演示口令"></label>' +
      '<p class="cf-sub">教师口令仅用于本机切换演示角色，不写入云端。校验方式为 SHA-256 哈希比对，前端源码中不含口令明文；但纯前端校验只能提高门槛，<b>不构成服务端鉴权</b>。</p></div>';
    var foot =
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" data-cf-modal="liveEnter">进入课堂</button>';
    openModal("进入课堂互动", body, foot);
    var role = byId("cfLiveRole");
    role.addEventListener("change", function(){ byId("cfTeacherGate").hidden = role.value !== "teacher"; });
  }
  function enterLive(){
    var role = byId("cfLiveRole").value;
    var room = byId("cfLiveRoom").value.trim() || personalRoom();
    var name = byId("cfLiveName").value.trim();
    if(!name){ toast("请输入昵称", "warn"); return; }
    var codeEl = byId("cfTeacherCode");
    /* A3：checkTeacherCode 比对的是 SHA-256 哈希，返回 Promise，因此登录流程改为异步 */
    Promise.resolve(role === "teacher" ? cloud().checkTeacherCode(codeEl ? codeEl.value : "") : true)
      .then(function(ok){
        if(!ok){ toast("教师口令不正确", "warn"); return; }
        cloud().setIdentity(role, room, name);
        startLiveSync(true);
        openLivePanel();
        toast("已进入课堂：" + (room || cloud().config.defaultRoom));
      })
      .catch(function(err){
        toast("身份校验失败：" + (err && err.message ? err.message : "未知错误"), "warn");
      });
  }
  var LIVE_FAIL_LIMIT = 3;
  var LIVE_RETRY_MS = 15000;
  function stopLiveSync(){
    if(state.live.dmStop){ state.live.dmStop(); state.live.dmStop = null; }
    if(state.live.qStop){ state.live.qStop(); state.live.qStop = null; }
    if(state.live.attStop){ state.live.attStop(); state.live.attStop = null; }
    if(state.live.retryTimer){ clearTimeout(state.live.retryTimer); state.live.retryTimer = null; }
  }
  /* A2：任何一次成功都视为链路恢复，清空失败计数并撤销降级态 */
  function noteLiveOk(){
    var s = state.live;
    if(s.degraded){ toast("同步已恢复"); }
    s.failCount = 0;
    s.degraded = false;
  }
  /* A2：连续失败达到阈值后降级——停止轮询（不再空转），15 秒后单次重试；
     页面重新可见时也会立刻补拉一次。提示受 10 秒节流，避免刷屏。 */
  function noteLiveFail(err){
    var s = state.live;
    s.failCount = (s.failCount || 0) + 1;
    if(s.failCount < LIVE_FAIL_LIMIT || s.degraded) return;
    s.degraded = true;
    stopLiveSync();
    s.retryTimer = setTimeout(function(){
      s.retryTimer = null;
      if(document.hidden) return;
      startLiveSync(false);
    }, LIVE_RETRY_MS);
    var now = Date.now();
    if(!s.failToastAt || now - s.failToastAt > 10000){
      s.failToastAt = now;
      toast("同步中断：连续 " + LIVE_FAIL_LIMIT + " 次请求失败，已暂停轮询，" + (LIVE_RETRY_MS / 1000) + " 秒后自动重试", "warn");
    }
  }
  function startLiveSync(resetCursor){
    stopLiveSync();
    var id = liveIdentity();
    if(!id || !hasCloud()) return;
    if(resetCursor !== false){
      state.live.lastDm = 0;
      state.live.lastQ = 0;
      state.live.failCount = 0;
      state.live.degraded = false;
      state.live.dmList = [];
      state.live.dmSeen = {};
      state.live.dmRanks = {};
    }
    /* 名次的轮次划分依赖题目时间线，先把题目取全，再开始收弹幕 */
    state.live.qsReady = cloud().fetchQuestions(0).then(function(rows){
      state.live.qs = rows.map(function(q){ return {id:q.id, created_at:q.created_at}; });
      return state.live.qs;
    }).catch(function(){ return state.live.qs; });

    state.live.dmStop = cloud().poll(function(){
      return state.live.qsReady.then(function(){
        return cloud().fetchDanmaku(state.live.lastDm);
      }).then(function(rows){
        noteLiveOk();
        if(!rows.length) return;
        rows.forEach(function(r){
          state.live.lastDm = Math.max(state.live.lastDm, r.id);
          if(!state.live.dmSeen[r.id]){ state.live.dmSeen[r.id] = true; state.live.dmList.push(r); }
        });
        if(state.live.dmList.length > 500) state.live.dmList = state.live.dmList.slice(-500);
        state.live.dmRanks = rankDanmaku(state.live.dmList, state.live.qs);
        var ownRanks = [];
        rows.forEach(function(r){
          if(r.visible === false) return;
          if(id.role === "student" && r.nickname === id.nickname){ ownRanks.push(state.live.dmRanks[r.id]); return; }
          shoot(r.content, state.live.dmRanks[r.id]);
        });
        if(ownRanks.length){
          ownRanks.sort(function(a, b){ return a - b; });
          var best = ownRanks[0];
          toast(best >= 1 && best <= RANK_TOP ? "弹幕已送达 · 本轮第 " + best + " 名" : "弹幕已送达");
        }
        if(id.role === "teacher") refreshTeacherList();
        renderHands();
      });
    }, null, noteLiveFail);
    state.live.qStop = cloud().poll(function(){
      return cloud().fetchQuestions(state.live.lastQ).then(function(rows){
        noteLiveOk();
        if(!rows.length) return;
        rows.forEach(function(r){
          state.live.lastQ = Math.max(state.live.lastQ, r.id);
          var known = false;
          for(var i = 0; i < state.live.qs.length; i++){ if(state.live.qs[i].id === r.id){ known = true; break; } }
          if(!known) state.live.qs.push({id:r.id, created_at:r.created_at});
        });
        if(id.role === "student") showIncomingQuestion(rows[rows.length - 1]);
        else refreshTeacherList();
      });
    }, null, noteLiveFail);
    /* 考勤窗口单独轮询：教师看已签名单，学生看当前窗口与签到按钮 */
    state.live.attStop = cloud().poll(function(){
      if(liveIdentity() && liveIdentity().role === "teacher") refreshTeacherAtt();
      else refreshStudentAtt();
    }, null, noteLiveFail);
  }
  function refreshTeacherList(){
    var m = state.modal;
    if(!m || m.hidden) return;
    var box = byId("cfLiveDmList");
    if(box){
      Promise.resolve(state.live.qsReady).then(function(){ return cloud().fetchDanmaku(0, 100); }).then(function(rows){
        var ranks = rankDanmaku(rows, state.live.qs);
        box.innerHTML = rows.length ? rows.slice().reverse().map(function(r){
          var rank = ranks[r.id];
          var badge = (rank >= 1 && rank <= RANK_TOP)
            ? '<span class="cf-dm-rank-badge cf-dm-rank-bg' + rank + '" title="本轮第 ' + rank + ' 名">' + rank + "</span>" : "";
          return '<div class="cf-dm-row">' + badge + '<span class="cf-dm-nick">' + esc(r.nickname) + "</span>" +
            '<span class="cf-dm-text' + rankClass(rank) + '">' + esc(r.content) + "</span>" +
            (r.visible !== false ? '<button type="button" class="cf-dm-hide" data-hide="' + r.id + '">隐藏</button>' : '<span class="cf-dm-hidden">已隐藏</span>') +
            "</div>";
        }).join("") : '<div class="cf-empty">暂无弹幕</div>';
      }).catch(function(){});
    }
    var qbox = byId("cfLiveQuestionList");
    if(qbox){
      cloud().fetchQuestions(0, true).then(function(rows){
        qbox.innerHTML = rows.length ? rows.slice().reverse().map(function(r){
          var opts = parseOptions(r.options);
          var ans = parseInt(r.answer_index, 10);
          return '<div class="cf-q-row"><b>#' + r.id + " " + esc(r.stem) + "</b>" +
            '<span class="cf-sub">' + opts.map(function(o, i){
              var isKey = (i === ans);
              return (isKey ? '<b class="cf-q-key">' : "") + "ABCD"[i] + ". " + esc(o) + (isKey ? " ✓</b>" : "");
            }).join(" · ") + "</span>" +
            '<button type="button" class="cf-btn ghost" data-stats="' + r.id + '">答题统计</button>' +
            '<button type="button" class="cf-btn ghost" data-withdraw="' + r.id + '">撤回</button></div>';
        }).join("") : '<div class="cf-empty">暂无已发布题目</div>';
      }).catch(function(){});
    }
    refreshQuizStats();
  }

  /* ---------------- 随堂练习成绩（教师端） ----------------
     练习作答与正式题目共用 cf_answers，question_id = QUIZ_BASE + 题库下标。
     还原时用两端同一份 QUIZ_BANK 判对错，因此教师端无需额外答案字段。 */
  function summarizeQuiz(rows){
    var base = (cloud() && cloud().quizBase) || 1000000;
    var byStu = {}, byQ = {}, byCh = {}, totalAns = 0, totalRight = 0;
    (rows || []).forEach(function(r){
      var idx = r.question_id - base;
      var item = QUIZ_BANK[idx];
      if(!item) return;
      var ok = parseInt(r.choice, 10) === item.ans;
      var name = r.display_name || "（未署名）";
      if(!byStu[name]) byStu[name] = {right:0, total:0};
      byStu[name].total++;
      if(ok) byStu[name].right++;
      if(!byQ[idx]) byQ[idx] = {idx:idx, right:0, total:0};
      byQ[idx].total++;
      if(ok) byQ[idx].right++;
      if(!byCh[item.ch]) byCh[item.ch] = {ch:item.ch, right:0, total:0};
      byCh[item.ch].total++;
      if(ok) byCh[item.ch].right++;
      totalAns++;
      if(ok) totalRight++;
    });
    return {byStu:byStu, byQ:byQ, byCh:byCh, totalAns:totalAns, totalRight:totalRight};
  }
  function accClass(rate){ return rate >= 80 ? " hi" : (rate < 60 ? " lo" : ""); }
  function renderQuizStatsHtml(rows){
    var s = summarizeQuiz(rows);
    if(!s.totalAns) return '<div class="cf-empty">暂无练习作答：学生端要先进入课堂（与教师端填同一个课堂号）再做「练习」，成绩才会传到这里</div>';
    var rate = Math.round(s.totalRight * 100 / s.totalAns);
    var stu = Object.keys(s.byStu).map(function(k){
      var v = s.byStu[k];
      return {name:k, right:v.right, total:v.total, rate:Math.round(v.right * 100 / v.total)};
    }).sort(function(a, b){ return b.rate - a.rate || b.total - a.total; });
    var chs = Object.keys(s.byCh).map(function(k){
      var v = s.byCh[k];
      return {ch:v.ch, right:v.right, total:v.total, rate:Math.round(v.right * 100 / v.total)};
    }).sort(function(a, b){ return a.ch - b.ch; });
    var qs = Object.keys(s.byQ).map(function(k){
      var v = s.byQ[k];
      return {idx:v.idx, right:v.right, total:v.total, rate:Math.round(v.right * 100 / v.total)};
    }).sort(function(a, b){ return a.rate - b.rate; });
    return '<div class="cf-acc-bar">整体正确率 <b>' + rate + "%</b>　共 " + s.totalRight + " / " + s.totalAns + " 题次、" + stu.length + " 人</div>" +
      '<div class="cf-quiz-chstats">' + chs.map(function(x){
        var nm = quizChapterName(x.ch);
        return '<div class="cf-dm-row"><span class="cf-dm-nick">第 ' + x.ch + " 章" + (nm ? " · " + esc(nm) : "") + "</span>" +
          '<span class="cf-dm-text">' + x.right + " / " + x.total + " 题次</span>" +
          '<span class="cf-acc' + accClass(x.rate) + '">' + x.rate + "%</span>" +
          '<button type="button" class="cf-btn ghost" data-quizch="' + x.ch + '">查看</button></div>';
      }).join("") + "</div>" +
      '<h5 class="cf-h5">按人汇总</h5>' +
      '<div class="cf-live-list">' + stu.map(function(x){
        return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(x.name) + "</span>" +
          '<span class="cf-dm-text">' + x.right + " / " + x.total + " 题</span>" +
          '<span class="cf-acc' + accClass(x.rate) + '">' + x.rate + "%</span></div>";
      }).join("") + "</div>" +
      '<details class="cf-quiz-detail"><summary>逐题正确率（' + qs.length + " 题）</summary>" +
      qs.map(function(x){
        return '<div class="cf-dm-row"><span class="cf-dm-nick">练习 ' + (x.idx + 1) + "（第 " + QUIZ_BANK[x.idx].ch + " 章）</span>" +
          '<span class="cf-dm-text">' + x.right + " / " + x.total + "</span>" +
          '<span class="cf-acc' + accClass(x.rate) + '">' + x.rate + "%</span></div>";
      }).join("") + "</details>";
  }
  /* 按章看练习准确率：与「答题统计」同一种弹窗，逐题给出正确率与逐人 ✓/✗ */
  function showQuizStats(ch){
    var n = parseInt(ch, 10);
    cloud().fetchQuizAnswers().then(function(rows){
      var base = cloud().quizBase;
      var mine = (rows || []).filter(function(r){
        var item = QUIZ_BANK[r.question_id - base];
        return item && item.ch === n;
      });
      var byQ = {}, names = {};
      mine.forEach(function(r){
        var idx = r.question_id - base;
        var item = QUIZ_BANK[idx];
        var ok = parseInt(r.choice, 10) === item.ans;
        var who = r.display_name || "（未署名）";
        if(!byQ[idx]) byQ[idx] = {right:0, total:0, who:{}};
        byQ[idx].total++;
        if(ok) byQ[idx].right++;
        byQ[idx].who[who] = ok;
        names[who] = true;
      });
      var idxs = QUIZ_BANK.map(function(q, i){ return i; }).filter(function(i){ return QUIZ_BANK[i].ch === n; });
      var totalAns = 0, totalRight = 0;
      Object.keys(byQ).forEach(function(k){ totalAns += byQ[k].total; totalRight += byQ[k].right; });
      var acc = totalAns ? Math.round(totalRight * 100 / totalAns) : null;
      var nm = quizChapterName(n);
      var body =
        '<p class="cf-sub">第 ' + n + " 章" + (nm ? " · " + esc(nm) : "") + "　共 " + totalAns + " 题次、" +
          Object.keys(names).length + " 人作答</p>" +
        (acc === null
          ? '<div class="cf-acc-bar">本章暂无练习作答</div>'
          : '<div class="cf-acc-bar">本章准确率 <b>' + acc + "%</b>（" + totalRight + " / " + totalAns + " 题次答对）</div>") +
        '<div class="cf-live-list">' + idxs.map(function(idx){
          var item = QUIZ_BANK[idx];
          var v = byQ[idx] || {right:0, total:0, who:{}};
          var r = v.total ? Math.round(v.right * 100 / v.total) : null;
          var detail = Object.keys(v.who).map(function(w){
            return esc(w) + (v.who[w] ? " ✓" : " ✗");
          }).join("　");
          return '<div class="cf-dm-row"><span class="cf-dm-nick">练习 ' + (idx + 1) + "</span>" +
            '<span class="cf-dm-text">正确答案 <b class="cf-q-key">' + "ABCD".charAt(item.ans) + "</b>　" +
            (v.total ? v.right + " / " + v.total : "无人作答") + (v.total ? "　" + detail : "") + "</span>" +
            (r === null ? "" : '<span class="cf-acc' + accClass(r) + '">' + r + "%</span>") + "</div>";
        }).join("") + "</div>";
      var foot = '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>';
      openModal("练习统计 · 第 " + n + " 章", body, foot);
    }).catch(function(err){ toast(err.message, "warn"); });
  }
  function refreshQuizStats(){
    var boxes = [byId("cfLiveQuizStats"), byId("cfPracticeStats")].filter(function(x){ return !!x; });
    if(!boxes.length || !hasCloud()) return;
    cloud().fetchQuizAnswers().then(function(rows){
      var html = renderQuizStatsHtml(rows);
      boxes.forEach(function(b){ b.innerHTML = html; });
    }).catch(function(){});
  }
  /* ---------------- 考勤签到与平时分（v1.7） ----------------
     规则：一学期 17 周、每周 1 分，一次课 = 1 分 = 签到 0.5 + 签退 0.5，满分 17 分。
     会话（窗口）由教师发布，学生在窗口内签到；地点范围可选，默认按时间窗。 */
  var ATT_WEEKS = 17, ATT_IN_SCORE = 0.5, ATT_OUT_SCORE = 0.5;
  var attLoc = null;   /* 教师端本次设定的课堂位置 {lat, lng}，未设为 null */

  function attWindowOf(s){
    var start = Date.parse(s && s.created_at);
    if(isNaN(start)) start = 0;
    return { start: start, end: start + ((s && s.minutes) || 10) * 60000 };
  }
  function attStateOf(s, now){
    var w = attWindowOf(s), t = now || Date.now();
    if(t < w.start) return "early";
    if(t > w.end) return "closed";
    return "open";
  }
  function attMmSs(ms){
    var sec = Math.max(0, Math.round(ms / 1000));
    var m = Math.floor(sec / 60), r = sec % 60;
    return m + " 分 " + (r < 10 ? "0" : "") + r + " 秒";
  }
  function attStateText(s, now){
    var st = attStateOf(s, now);
    if(st === "early") return "未开始";
    if(st === "closed") return "已结束";
    return "进行中 · 剩余 " + attMmSs(attWindowOf(s).end - (now || Date.now()));
  }
  function attHasLoc(s){
    return !!(s && typeof s.lat === "number" && typeof s.lng === "number" &&
      isFinite(s.lat) && isFinite(s.lng) && s.radius >= 1);
  }
  function distanceMeters(lat1, lng1, lat2, lng2){
    var R = 6371000, rad = Math.PI / 180;
    var dLat = (lat2 - lat1) * rad, dLng = (lng2 - lng1) * rad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  }
  /* 平时分汇总：sessions = [{id, week, kind}]，recordsBySession = { 会话 id: [答题行] } */
  function summarizeAttendance(sessions, recordsBySession){
    var byStu = {}, weeks = {};
    (sessions || []).forEach(function(s){
      weeks[s.week] = true;
      var rows = (recordsBySession && recordsBySession[s.id]) || [];
      rows.forEach(function(r){
        var name = r.display_name || "";
        if(!name) return;
        var st = byStu[name] || (byStu[name] = { name: name, in: 0, out: 0, weeks: {} });
        var w = st.weeks[s.week] || (st.weeks[s.week] = { in: false, out: false, unverified: false });
        if(parseInt(r.choice, 10) === 1) w.unverified = true;
        if(s.kind === "out"){ if(!w.out){ w.out = true; st.out++; } }
        else { if(!w.in){ w.in = true; st.in++; } }
      });
    });
    var list = Object.keys(byStu).map(function(k){
      var st = byStu[k], score = 0;
      Object.keys(st.weeks).forEach(function(wk){
        var w = st.weeks[wk];
        if(w.in) score += ATT_IN_SCORE;
        if(w.out) score += ATT_OUT_SCORE;
      });
      st.score = Math.round(score * 10) / 10;
      return st;
    }).sort(function(a, b){ return b.score - a.score || a.name.localeCompare(b.name); });
    return { list: list, weeks: Object.keys(weeks).map(Number).sort(function(a, b){ return a - b; }),
             max: ATT_WEEKS, full: ATT_WEEKS * (ATT_IN_SCORE + ATT_OUT_SCORE) };
  }
  function refreshTeacherAtt(){
    var box = byId("cfLiveAttList");
    if(!box || !hasCloud()) return;
    cloud().fetchAttendance(0).then(function(sessions){
      var s = sessions.length ? sessions[sessions.length - 1] : null;
      state.live.att = s;
      if(!s){ box.innerHTML = '<div class="cf-empty">暂无考勤会话</div>'; return; }
      var label = s.kind === "out" ? "签退" : "签到";
      return cloud().fetchSignRecords(s.id).then(function(rows){
        box.innerHTML = '<div class="cf-att-bar">第 ' + s.week + " 周 · " + label + " · " + esc(attStateText(s)) +
          " · 已" + label + " " + rows.length + " 人" + (attHasLoc(s) ? " · 限 " + s.radius + " 米内" : "") + "</div>" +
          (rows.length ? rows.slice().reverse().map(function(r){
            return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(r.display_name) + "</span>" +
              '<span class="cf-dm-text">' + (parseInt(r.choice, 10) === 0 ? "✓ 已" + label : "✓ 已" + label + "（未定位）") + "</span></div>";
          }).join("") : '<div class="cf-empty">还没有人' + label + "</div>");
      });
    }).catch(function(){});
  }
  function refreshStudentAtt(){
    var box = byId("cfLiveAtt");
    if(!box || !hasCloud()) return;
    var me = liveIdentity();
    cloud().fetchAttendance(0).then(function(sessions){
      var s = sessions.length ? sessions[sessions.length - 1] : null;
      state.live.att = s;
      if(!s){ box.innerHTML = '<div class="cf-empty">等待教师发起考勤…（教师端在「考勤签到」里点『开始签到』或『开始签退』后，这里会出现对应按钮）</div>'; return; }
      var label = s.kind === "out" ? "签退" : "签到";
      return cloud().fetchSignRecords(s.id).then(function(rows){
        var signed = rows.some(function(r){ return r.display_name === (me && me.nickname); });
        var st = attStateOf(s);
        var ctrl = signed
          ? '<span class="cf-acc hi">已' + label + "</span>"
          : (st === "open"
              ? '<button type="button" class="cf-btn" data-cf-modal="attSign">' + label + "</button>"
              : '<span class="cf-sub">' + (st === "early" ? "未到开始时间" : "窗口已结束") + "</span>");
        box.innerHTML = '<div class="cf-att-bar">第 ' + s.week + " 周 · " + label + " · " + esc(attStateText(s)) +
          (attHasLoc(s) ? " · 限 " + s.radius + " 米内" : "") + "</div>" + ctrl;
      });
    }).catch(function(){});
  }
  function attSign(){
    var s = state.live.att;
    if(!s){ toast("暂无考勤会话", "warn"); return; }
    var st = attStateOf(s);
    if(st !== "open"){ toast(st === "early" ? "还没到开始时间" : "签到窗口已结束", "warn"); return; }
    var label = s.kind === "out" ? "签退" : "签到";
    function go(verified){
      cloud().signAttendance(s.id, verified).then(function(){
        toast(label + "成功");
        refreshStudentAtt();
      }).catch(function(err){ toast(err.message, "warn"); });
    }
    if(!attHasLoc(s)){ go(true); return; }
    if(!navigator.geolocation){
      toast("本机无法定位（需 HTTPS 或 localhost），已按时间段记" + label, "warn");
      go(false);
      return;
    }
    navigator.geolocation.getCurrentPosition(function(pos){
      var d = distanceMeters(pos.coords.latitude, pos.coords.longitude, s.lat, s.lng);
      if(d > s.radius){ toast("距离 " + d + " 米，超出 " + s.radius + " 米范围，无法" + label, "warn"); return; }
      go(true);
    }, function(){
      toast("定位失败（需 HTTPS 或 localhost），已按时间段记" + label, "warn");
      go(false);
    }, { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 });
  }
  function attUseLocation(){
    if(!navigator.geolocation){ toast("当前浏览器不支持定位", "warn"); return; }
    navigator.geolocation.getCurrentPosition(function(pos){
      attLoc = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      var info = byId("cfAttLocInfo");
      if(info) info.textContent = "课堂位置已设定：" + attLoc.lat.toFixed(5) + ", " + attLoc.lng.toFixed(5);
      toast("已用当前位置作为课堂位置");
    }, function(err){
      toast("定位失败" + (err && err.message ? "：" + err.message : "") + "（需 HTTPS 或 localhost）", "warn");
    }, { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 });
  }
  function attPublish(){
    var w = byId("cfAttWeek"), k = byId("cfAttKind"), m = byId("cfAttMin"), r = byId("cfAttRadius");
    var cfg = {
      week: parseInt(w && w.value, 10),
      kind: (k && k.value === "out") ? "out" : "in",
      minutes: parseInt(m && m.value, 10),
      radius: parseInt(r && r.value, 10)
    };
    if(attLoc){ cfg.lat = attLoc.lat; cfg.lng = attLoc.lng; }
    cloud().publishAttendance(cfg).then(function(){
      toast((cfg.kind === "out" ? "签退" : "签到") + "已开始（第 " + cfg.week + " 周，" + cfg.minutes + " 分钟）");
      refreshTeacherAtt();
    }).catch(function(err){ toast(err.message, "warn"); });
  }
  /* 平时分汇总面板：取全部考勤会话与各自签到记录，按「签到 0.5 + 签退 0.5 = 每周 1 分」算 */
  function openAttScore(){
    cloud().fetchAttendance(0).then(function(sessions){
      if(!sessions.length){ toast("暂无考勤会话", "warn"); return; }
      return Promise.all(sessions.map(function(s){
        return cloud().fetchSignRecords(s.id).then(function(rows){ return rows; }).catch(function(){ return []; });
      })).then(function(all){
        var map = {};
        sessions.forEach(function(s, i){ map[s.id] = all[i]; });
        var sum = summarizeAttendance(sessions, map);
        var body = '<p class="cf-sub">共 ' + sessions.length + " 次考勤会话，覆盖第 " +
          (sum.weeks.length ? sum.weeks.join("、") : "—") + " 周。每周 1 分 = 签到 0.5 + 签退 0.5，满分 " + sum.full + " 分。</p>" +
          (sum.list.length ? '<div class="cf-live-list">' + sum.list.map(function(st){
            return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(st.name) + "</span>" +
              '<span class="cf-dm-text">签到 ' + st.in + " 次 · 签退 " + st.out + " 次</span>" +
              '<span class="cf-acc' + accClass(Math.round(st.score * 100 / sum.full)) + '">' + st.score + " / " + sum.full + " 分</span></div>";
          }).join("") + "</div>" : '<div class="cf-empty">暂无签到记录</div>');
        openModal("平时分汇总", body, '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>');
      });
    }).catch(function(err){ toast(err.message, "warn"); });
  }
  /* 举手：复用弹幕流，举手行以哨兵开头；其他同学与教师都能看到 */
  function renderHands(){
    var box = byId("cfLiveHandList");
    if(!box || !hasCloud() || !cloud().splitHands) return;
    var sp = cloud().splitHands(state.live.dmList);
    var hands = (sp.hands || []).filter(function(h){ return h.visible; });
    box.innerHTML = hands.length ? hands.slice().reverse().map(function(h){
      return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(h.nickname) + "</span>" +
        '<span class="cf-dm-text">举手</span>' + (h.text ? '<span class="cf-sub">' + esc(h.text) + "</span>" : "") + "</div>";
    }).join("") : '<div class="cf-empty">暂无同学举手</div>';
  }
  function handUp(){
    var el = byId("cfHandText");
    var text = el ? el.value.trim() : "";
    cloud().raiseHand(text).then(function(){
      if(el) el.value = "";
      toast(text ? "已举手并提交回答" : "已举手");
    }).catch(function(err){ toast(err.message, "warn"); });
  }
  function parseOptions(raw){
    if(Array.isArray(raw)) return raw;
    try { var a = JSON.parse(raw || "[]"); return Array.isArray(a) ? a : []; } catch(e){ return []; }
  }
  function openLivePanel(){
    var id = liveIdentity();
    if(!id) return openLiveEntry();
    if(id.role === "teacher") openTeacherPanel(id);
    else openStudentPanel(id);
  }
  function openTeacherPanel(id){
    var body =
      '<div class="cf-live-head"><span class="cf-badge teacher">教师端</span> 课堂 ' + esc(id.room || cloud().config.defaultRoom) + ' · ' + esc(id.nickname) +
      ' <button type="button" class="cf-btn ghost" data-cf-modal="liveSwitch">切换身份</button></div>' +
      '<h4 class="cf-h4">考勤签到<span class="cf-h4-note">教师设定时间段；本周 1 分 = 签到 0.5 + 签退 0.5，17 周满分 17 分</span></h4>' +
      '<div class="cf-att-form">' +
      '<label class="cf-field"><span>周次</span><select id="cfAttWeek">' +
      (function(){ var o = ""; for(var i = 1; i <= ATT_WEEKS; i++) o += '<option value="' + i + '">第 ' + i + " 周</option>"; return o; })() +
      "</select></label>" +
      '<label class="cf-field"><span>类型</span><select id="cfAttKind"><option value="in">签到</option><option value="out">签退</option></select></label>' +
      '<label class="cf-field"><span>时长（分钟）</span><input id="cfAttMin" type="number" min="1" max="120" value="10"></label>' +
      '<label class="cf-field"><span>地点半径（米，0 = 不限地点）</span><input id="cfAttRadius" type="number" min="0" max="2000" value="100"></label>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="attLoc">用当前位置作为课堂位置</button>' +
      '<span id="cfAttLocInfo" class="cf-sub">未设置课堂位置（不设定则只按时间段签到）</span>' +
      '<button type="button" class="cf-btn" id="cfAttPublish" data-cf-modal="attPublish">开始签到</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="attScore">平时分汇总</button>' +
      "</div>" +
      '<div id="cfLiveAttList" class="cf-live-list"><div class="cf-empty">加载中…</div></div>' +
      '<h4 class="cf-h4">举手回答<span class="cf-h4-note">学生在互动里举手，举手名单全班可见</span></h4>' +
      '<div id="cfLiveHandList" class="cf-live-list"><div class="cf-empty">暂无同学举手</div></div>' +
      '<h4 class="cf-h4">发布随堂题</h4>' +
      '<label class="cf-field"><span>题干</span><textarea id="cfQStem" rows="2" maxlength="500" placeholder="例如：需求分析阶段的核心产出是什么？"></textarea></label>' +
      '<label class="cf-field"><span>选项（每行一个，A/B/C/D）</span><textarea id="cfQOpts" rows="4" placeholder="需求规格说明书&#10;项目计划&#10;测试报告&#10;用户手册"></textarea></label>' +
      '<label class="cf-field"><span>正确答案</span><select id="cfQAnswer"><option value="0">A</option><option value="1">B</option><option value="2">C</option><option value="3">D</option></select></label>' +
      '<button type="button" class="cf-btn" data-cf-modal="livePublish">发布题目</button>' +
      '<h4 class="cf-h4">弹幕管理<span class="cf-h4-note">每轮（同一道题之内）前三名依次为紫 / 黄 / 蓝</span></h4>' +
      '<div id="cfLiveDmList" class="cf-live-list"><div class="cf-empty">加载中…</div></div>' +
      '<h4 class="cf-h4">已发布题目<span class="cf-h4-note">✓ 标记正确答案，点「答题统计」看准确率</span></h4>' +
      '<div id="cfLiveQuestionList" class="cf-live-list"><div class="cf-empty">加载中…</div></div>' +
      '<h4 class="cf-h4">随堂练习成绩<span class="cf-h4-note">学生端按章练习自动上报，按章看准确率，点「查看」看逐题</span></h4>' +
      '<div id="cfLiveQuizStats" class="cf-live-list"><div class="cf-empty">加载中…</div></div>';
    var foot = '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>';
    openModal("课堂互动 · 教师端", body, foot);
    refreshTeacherList();
    refreshTeacherAtt();
    renderHands();
    /* 按钮文案跟着类型走，否则选了「签退」还写着「开始签到」，教师找不到该点哪个 */
    var kindSel = byId("cfAttKind"), pubBtn = byId("cfAttPublish");
    if(kindSel && pubBtn){
      kindSel.addEventListener("change", function(){
        pubBtn.textContent = kindSel.value === "out" ? "开始签退" : "开始签到";
      });
    }
    var mb = state.modal.querySelector(".cf-modal-body");
    mb.addEventListener("click", function(e){
      var t = e.target;
      if(t.matches && t.matches("[data-hide]")){
        cloud().hideDanmaku(t.getAttribute("data-hide")).then(function(){ toast("已隐藏该弹幕"); refreshTeacherList(); }).catch(function(err){ toast(err.message, "warn"); });
      }
      if(t.matches && t.matches("[data-withdraw]")){
        cloud().withdrawQuestion(t.getAttribute("data-withdraw")).then(function(){ toast("题目已撤回"); refreshTeacherList(); }).catch(function(err){ toast(err.message, "warn"); });
      }
      if(t.matches && t.matches("[data-stats]")) showStats(t.getAttribute("data-stats"));
      if(t.matches && t.matches("[data-quizch]")) showQuizStats(t.getAttribute("data-quizch"));
    });
  }
  function showStats(qid){
    Promise.all([cloud().fetchAnswers(qid), cloud().fetchQuestions(0, true)]).then(function(res){
      var rows = res[0], qs = res[1];
      var q = null;
      qs.forEach(function(x){ if(String(x.id) === String(qid)) q = x; });
      var ans = q ? parseInt(q.answer_index, 10) : NaN;
      var hasKey = (ans === 0 || ans === 1 || ans === 2 || ans === 3);
      var counts = [0, 0, 0, 0];
      rows.forEach(function(r){ if(r.choice >= 0 && r.choice < 4) counts[r.choice]++; });
      var total = rows.length;
      var right = hasKey ? (counts[ans] || 0) : 0;
      var acc = (hasKey && total) ? Math.round(right * 100 / total) : null;
      var body =
        '<p class="cf-sub">题目 #' + esc(qid) + " · 共 " + total + " 份作答" +
          (hasKey ? "　正确答案：<b class=\"cf-q-key\">" + "ABCD"[ans] + "</b>" : "") + "</p>" +
        (acc === null
          ? '<div class="cf-acc-bar">未记录正确答案，无法计算准确率</div>'
          : '<div class="cf-acc-bar">准确率 <b>' + acc + "%</b>（" + right + " / " + total + " 人答对）</div>") +
        '<div class="cf-stats">' +
        ["A", "B", "C", "D"].map(function(k, i){
          return '<span class="cf-stat">' + k + " <b>" + counts[i] + "</b> 人" +
            (total ? "（" + Math.round(counts[i] * 100 / total) + "%）" : "") +
            (hasKey && i === ans ? " ✓" : "") + "</span>";
        }).join("") + "</div>" +
        '<div class="cf-live-list">' + rows.slice(-40).map(function(r){
          var ok = hasKey && parseInt(r.choice, 10) === ans;
          return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(r.display_name) + "</span>" +
            '<span class="cf-dm-text">' + "ABCD"[r.choice] + "</span>" +
            (hasKey ? '<span class="cf-acc' + (ok ? " hi" : " lo") + '">' + (ok ? "✓ 正确" : "✗ 错误") + "</span>" : "") +
            "</div>";
        }).join("") + "</div>";
      openModal("答题统计", body, '<button type="button" class="cf-btn ghost" data-cf-modal="liveBack">返回教师端</button>');
    }).catch(function(err){ toast(err.message, "warn"); });
  }
  function openStudentPanel(id){
    var body =
      '<div class="cf-live-head"><span class="cf-badge">学生端</span> 课堂 ' + esc(id.room || cloud().config.defaultRoom) + ' · ' + esc(id.nickname) +
      ' <button type="button" class="cf-btn ghost" data-cf-modal="liveSwitch">切换身份</button></div>' +
      '<h4 class="cf-h4">当前题目</h4><div id="cfLiveQuestion" class="cf-q-card"><div class="cf-empty">等待教师发布题目…</div></div>' +
      '<h4 class="cf-h4">考勤签到<span class="cf-h4-note">教师设定时间段后，在窗口内点签到 / 签退</span></h4>' +
      '<div id="cfLiveAtt" class="cf-live-list"><div class="cf-empty">等待教师发起考勤…</div></div>' +
      '<h4 class="cf-h4">举手回答<span class="cf-h4-note">举手后全班可见；可留空只举手，也可同时填写回答</span></h4>' +
      '<label class="cf-field"><span>举手回答（可留空）</span><input id="cfHandText" type="text" maxlength="60" placeholder="例如：我认为核心产出是需求规格说明书"></label>' +
      '<button type="button" class="cf-btn" data-cf-modal="handUp">举手</button>' +
      '<div id="cfLiveHandList" class="cf-live-list"><div class="cf-empty">暂无同学举手</div></div>' +
      '<label class="cf-field"><span>发送弹幕到教师端</span><input id="cfLiveDmText" type="text" maxlength="200" placeholder="输入弹幕，回车发送"></label>' +
      '<button type="button" class="cf-btn" data-cf-modal="liveSend">发送弹幕</button>' +
      '<p class="cf-sub">弹幕与题目每 2 秒自动同步；无需刷新页面。' +
      '同一道题之内（以及首个题目之前）前三位发送者依次显示为 <b class="cf-dm-rank-1">第 1 名 紫</b>、' +
      '<b class="cf-dm-rank-2">第 2 名 黄</b>、<b class="cf-dm-rank-3">第 3 名 蓝</b>。</p>';
    openModal("课堂互动 · 学生端", body, '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>');
    refreshStudentAtt();
    renderHands();
    var f = byId("cfLiveDmText");
    f.addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); sendLive(); } });
  }
  function sendLive(){
    var f = byId("cfLiveDmText");
    if(!f || !f.value.trim()){ toast("请输入弹幕内容", "warn"); return; }
    var text = f.value.trim();
    cloud().sendDanmaku(text).then(function(){ f.value = ""; shoot(text); f.focus(); }).catch(function(err){ toast(err.message, "warn"); });
  }
  function showIncomingQuestion(q){
    var box = byId("cfLiveQuestion");
    if(!box) return;
    if(state.live.currentQ === q.id) return;
    state.live.currentQ = q.id;
    var opts = parseOptions(q.options);
    box.innerHTML = '<div class="cf-q-stem">#' + q.id + " " + esc(q.stem) + "</div>" +
      opts.map(function(o, i){
        return '<button type="button" class="cf-q-opt" data-answer="' + q.id + ":" + i + '">' + "ABCD"[i] + ". " + esc(o) + "</button>";
      }).join("");
    var mb = state.modal && state.modal.querySelector(".cf-modal-body");
    if(!mb) return;
    mb.onclick = function(e){
      var b = e.target.closest ? e.target.closest("[data-answer]") : null;
      if(!b) return;
      var parts = b.getAttribute("data-answer").split(":");
      cloud().submitAnswer(parts[0], parts[1]).then(function(){
        toast("已提交答案 " + "ABCD"[parseInt(parts[1], 10)]);
        Array.prototype.forEach.call(box.querySelectorAll(".cf-q-opt"), function(x){ x.classList.remove("picked"); });
        b.classList.add("picked");
      }).catch(function(err){ toast(err.message, "warn"); });
    };
  }

  /* ---------------- 弹幕名次（前三名着色） ----------------
     轮次以「教师发布题目的时间点」为界：同一道题之下（以及首个题目之前）各自独立排名。
     名次只取决于云端返回的 id 与 created_at，师生各端算出来一致，不依赖本地状态。 */
  var RANK_TOP = 3;
  function dmRoundOf(dm, qs){
    var key = 0;
    (qs || []).forEach(function(q){
      if(q && q.created_at && dm.created_at && q.created_at <= dm.created_at) key = q.id;
    });
    return key;
  }
  /* 返回 { 弹幕id: 本轮名次 }，名次从 1 开始按 id 升序 */
  function rankDanmaku(rows, qs){
    var sorted = (rows || []).slice().sort(function(a, b){ return a.id - b.id; });
    var count = {}, out = {};
    sorted.forEach(function(r){
      var k = dmRoundOf(r, qs);
      count[k] = (count[k] || 0) + 1;
      out[r.id] = count[k];
    });
    return out;
  }
  function rankClass(rank){ return (rank >= 1 && rank <= RANK_TOP) ? " cf-dm-rank-" + rank : ""; }
  function rankLabel(rank){ return (rank >= 1 && rank <= RANK_TOP) ? "第 " + rank + " 名" : ""; }

  /* ---------------- 弹幕 ---------------- */
  function shoot(text, rank){
    var layer = byId("cfDanmaku");
    if(!layer || layer.hidden || !text) return;
    var item = document.createElement("span");
    item.className = "cf-danmaku-item" + rankClass(rank);
    item.textContent = text;
    if(rank >= 1 && rank <= RANK_TOP) item.setAttribute("data-rank", String(rank));
    item.style.top = (6 + Math.random() * 76) + "%";
    item.style.animationDuration = (10 + Math.random() * 5) + "s";
    layer.appendChild(item);
    item.addEventListener("animationend", function(){ item.remove(); });
  }
  function toggleDanmaku(btn){
    state.danmakuOn = !state.danmakuOn;
    var layer = byId("cfDanmaku");
    if(!layer){
      layer = document.createElement("div");
      layer.id = "cfDanmaku";
      layer.className = "cf-danmaku";
      layer.hidden = true;
      layer.setAttribute("aria-hidden", "true");
      document.body.appendChild(layer);
    }
    layer.hidden = !state.danmakuOn;
    if(btn){
      btn.classList.toggle("on", state.danmakuOn);
      btn.setAttribute("aria-pressed", String(state.danmakuOn));
    }
    if(state.danmakuOn){
      shoot("ClassFlow 弹幕已开启");
      state.danmakuTimer = setInterval(function(){
        shoot(SEEDS[Math.floor(Math.random() * SEEDS.length)]);
      }, 2800);
      openDanmakuInput();
    }else{
      clearInterval(state.danmakuTimer);
      state.danmakuTimer = null;
      layer.innerHTML = "";
      toast("弹幕已关闭");
    }
  }
  function openDanmakuInput(){
    var body =
      '<p class="cf-sub">弹幕仅在本机显示，不上传、不共享。输入内容后点击发送。</p>' +
      '<label class="cf-field"><span>弹幕内容</span><input id="cfDanmakuText" type="text" maxlength="60" placeholder="例如：这道题我选 B，对吗？"></label>';
    var foot =
      '<button type="button" class="cf-btn" data-cf-modal="send">发送弹幕</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="stop">关闭弹幕</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭面板</button>';
    openModal("课堂弹幕", body, foot);
    var f = byId("cfDanmakuText");
    f.addEventListener("keydown", function(e){
      if(e.key === "Enter"){
        e.preventDefault();
        if(f.value.trim()){ shoot(f.value.trim()); f.value = ""; f.focus(); }
        else toast("请输入弹幕内容", "warn");
      }
    });
  }

  /* ---------------- 练习：随堂答题 ----------------
     原来这里只是九张跳转卡片，点进去并没有真正的答题交互。
     现在改成由各章「核心要点回顾」驱动的前端自测：选完立即判分并给出出处解析。 */
  var QUIZ_BANK = [
    /* 第 1 章 信息系统与智能体概述 */
    { ch:1, q:"智能体在 LLM 这个「大脑」之外，还具备哪四种能力？",
      opts:["感知、认知、行动、记忆", "输入、输出、存储、计算", "检索、排序、召回、生成", "规划、执行、反馈、优化"], ans:0,
      tip:"第 1 章核心要点：智能体 = LLM 为脑 + 感知 / 认知 / 行动 / 记忆四能力。" },
    { ch:1, q:"教材用哪个说法概括智能体的运行方式？",
      opts:["瀑布式单向流程", "「感知—决策—行动」反馈闭环", "定时批处理作业", "单轮问答"], ans:1,
      tip:"反馈闭环正是它区别于瀑布式单向开发的地方。" },
    { ch:1, q:"智能体的四能力与信息系统的四项基本职能是同构的，这四项职能是？",
      opts:["采集—处理—输出—存储", "立项—开发—测试—上线", "规划—需求—设计—实施", "输入—校验—汇总—归档"], ans:0,
      tip:"四能力对应「采集—处理—输出—存储」；开发流程则与 SDLC 同构。" },

    /* 第 2 章 规划与可行性 */
    { ch:2, q:"系统生命周期的正确顺序是？",
      opts:["需求→规划→设计→实施→维护", "规划→需求→设计→实施→维护", "规划→设计→需求→实施→维护", "需求→设计→规划→实施→维护"], ans:1,
      tip:"规划定方向，其后才是需求、设计、实施、维护。" },
    { ch:2, q:"下列哪一项不属于教材列的立项书六要素？",
      opts:["背景与用户", "功能与选型", "数据、合规与成本", "服务器型号与机房位置"], ans:3,
      tip:"六要素：背景、用户、功能、选型、数据、合规与成本。" },
    { ch:2, q:"可行性论证通常从哪四个维度展开？",
      opts:["技术、经济、操作、法律", "技术、成本、进度、质量", "市场、竞争、渠道、品牌", "需求、设计、实现、验证"], ans:0,
      tip:"四维可行性回答的是「这个项目能不能做」。" },
    { ch:2, q:"相比传统信息系统，智能体项目还要特别关注哪两点？",
      opts:["界面美观与动画效果", "数据合规与调用成本", "服务器数量与网络带宽", "开发语言与框架版本"], ans:1,
      tip:"第 2 章要点：智能体项目须特别关注数据合规与调用成本。" },

    /* 第 3 章 需求分析 */
    { ch:3, q:"下列哪一项不是教材提到的需求获取方法？",
      opts:["访谈", "现场观察", "原型", "不等分析直接开始编码"], ans:3,
      tip:"需求获取手段：访谈、观察、原型、对话式探索。" },
    { ch:3, q:"功能需求与非功能需求的区别是什么？",
      opts:["功能需求定「做什么」，非功能需求定「做多好」", "功能需求定「做多好」，非功能需求定「做什么」", "两者完全等同，只是叫法不同", "非功能需求只包含界面配色"], ans:0,
      tip:"功能需求=做什么；非功能需求=多好（性能、安全、易用性等）。" },
    { ch:3, q:"教材认为，把需求落实成「可运行、可验证」的规格，靠的是哪三样共同作用？",
      opts:["提示词、工具权限、流程规则", "会议、邮件、纸质文档", "预算、工期、人力投入", "数据库、服务器、域名"], ans:0,
      tip:"第 3 章要点：提示词、工具权限与流程规则共同落实需求规格。" },

    /* 第 4 章 总体设计与架构 */
    { ch:4, q:"教材给出的总体设计原则是哪三条？",
      opts:["模块化、高内聚低耦合、可复用", "快速、便宜、界面好看", "集中式、批处理、单线程", "各模块独立、互不往来"], ans:0,
      tip:"这三条原则决定了系统的可维护性与扩展性。" },
    { ch:4, q:"教材把智能体看作哪三部分的有机组合？",
      opts:["人设 + 技能 + 记忆", "前端 + 后端 + 数据库", "需求 + 设计 + 测试", "提示词 + 模型 + 算力"], ans:0,
      tip:"智能体 = 人设 + 技能 + 记忆。" },
    { ch:4, q:"「防御性设计提示词」的作用是什么？",
      opts:["让回答更长更详细", "提前埋设恢复机制，出错时能兜底", "加快模型的响应速度", "自动生成全部测试用例"], ans:1,
      tip:"第 4 章要点：防御性设计帮助提前埋设恢复机制。" },

    /* 第 5 章 知识库与提示词 */
    { ch:5, q:"提示词的四要素是什么？",
      opts:["角色 + 技能 + 限制 + 格式", "主语 + 谓语 + 宾语 + 状语", "标题 + 正文 + 图表 + 结论", "输入 + 输出 + 参数 + 返回值"], ans:0,
      tip:"提示词 = 角色 + 技能 + 限制 + 格式，并且需要持续迭代。" },
    { ch:5, q:"RAG 的三步流程是？",
      opts:["检索→增强→生成", "生成→检索→排序", "上传→解析→存储", "提问→缓存→返回"], ans:0,
      tip:"RAG 靠检索外部知识来抑制幻觉、提升专业度。" },
    { ch:5, q:"在 RAG 中，「召回」与「排序」分别侧重什么？",
      opts:["召回查全、排序查准", "召回查准、排序查全", "两者都只求查准", "两者都只求查全"], ans:0,
      tip:"召回负责不遗漏（查全），排序负责把最相关的排到前面（查准）。" },
    { ch:5, q:"教材提到知识库的三类内容载体是？",
      opts:["文本、表格、图片", "网页、App、小程序", "日志、监控、告警", "问答、问卷、访谈"], ans:0,
      tip:"三类载体各适合不同场景。" },

    /* 第 6 章 记忆与多模态 */
    { ch:6, q:"教材给出的记忆三工具是什么？",
      opts:["变量、数据库、记忆库", "文件、缓存、日志", "模型、算力、参数", "索引、分区、备份"], ans:0,
      tip:"变量像记事簿，数据库像共享表，记忆库负责长期记忆。" },
    { ch:6, q:"要让每轮对话各自独立、上下文互不串扰的「短期记事」，最合适用哪一样？",
      opts:["变量", "记忆库", "图片插件", "知识库"], ans:0,
      tip:"变量像记事簿，适合在流程内记录当轮的临时信息。" },
    { ch:6, q:"「记忆」与「知识」的区别，教材是怎么说的？",
      opts:["记忆是静态专业内容，知识是动态个性化内容", "记忆是动态个性化内容，知识是静态专业内容", "两者完全相同", "记忆只能存图片，知识只能存文字"], ans:1,
      tip:"记忆=动态个性化，知识=静态专业，二者互补。" },

    /* 第 7 章 工作流与多智能体 */
    { ch:7, q:"教材列出的业务逻辑节点是哪几类？",
      opts:["选择器、批处理、循环、代码、变量聚合", "按钮、输入框、下拉框、表格", "增加、删除、修改、查询", "灰度、回滚、扩容、缩容"], ans:0,
      tip:"选择器 / 批处理 / 循环 / 代码 / 变量聚合共同支撑业务逻辑。" },
    { ch:7, q:"「批处理」与「循环」的执行方式分别是？",
      opts:["批处理并行、循环串行", "批处理串行、循环并行", "两者都是串行执行", "两者都是并行执行"], ans:0,
      tip:"按节点之间的依赖关系来选批处理还是循环。" },
    { ch:7, q:"关于工作流嵌套（用子流实现复用），教材特别提醒了什么？",
      opts:["子流必须先发布才能被调用", "子流最多只能嵌套两层", "子流只能在当前页面复用", "子流不需要命名"], ans:0,
      tip:"子流须先发布，才能实现模块化与复用。" },

    /* 第 8 章 低代码与 AI 编程 */
    { ch:8, q:"低代码智能体应用的开发流程是？",
      opts:["创建→编排→界面→测试→发布", "调研→立项→评审→签订→验收", "选题→写作→查重→答辩", "输入→校验→汇总→归档"], ans:0,
      tip:"低代码应用是智能体的产品化完整形态，流程为创建→编排→界面→测试→发布。" },
    { ch:8, q:"「事件绑定」在低代码应用里连接的是哪两端？",
      opts:["前端界面与后端工作流", "数据库与缓存", "模型与算力", "用户与客服"], ans:0,
      tip:"事件绑定负责把界面交互接到后端工作流上。" },
    { ch:8, q:"「技能(Skill)」与「集成服务」的关系是？",
      opts:["技能是可见工具，集成服务是底层实现", "技能是底层实现，集成服务是可见工具", "两者是同一个概念的不同叫法", "集成服务由技能在云端自动生成"], ans:0,
      tip:"面向用户看到的是技能，底层实现是集成服务。" },

    /* 第 9 章 实施测试与项目管理 */
    { ch:9, q:"教材列出的测试四种类型是？",
      opts:["功能、边界、一致性、合规幻觉", "单元、集成、系统、验收", "白盒、黑盒、灰盒、回归", "压力、并发、稳定、兼容"], ans:0,
      tip:"智能体测试新增了「合规幻觉」这一特有类型。" },
    { ch:9, q:"智能体应用可选的发布形态，教材列了哪几种？",
      opts:["商店、API、Web、小程序、私有化", "邮件、短信、传真、电话", "文档、表格、幻灯片、PDF", "单机、局域网、广域网"], ans:0,
      tip:"实施发布支持多端：商店 / API / Web / 小程序 / 私有化。" },
    { ch:9, q:"「数据隔离」与「热更新」在运维上的主要价值是？",
      opts:["提高模型准确率", "降低运维成本", "缩短编码时间", "提高并发上限"], ans:1,
      tip:"第 9 章要点：数据隔离与热更新降低运维成本。" },
    { ch:9, q:"教材提到的项目管理做法是？",
      opts:["敏捷迭代 + 测试报告 + 答辩复盘", "一次性做完再统一验收", "只写文档不做测试", "只靠口头沟通不落文档"], ans:0,
      tip:"敏捷迭代、测试报告、答辩复盘三者结合。" }
  ];

  /* 章节清单：章名取自教材各章标题（textbook-cf/ch0N.html） */
  var QUIZ_CHAPTERS = [
    { ch:1, name:"信息系统与智能体概述" },
    { ch:2, name:"信息系统规划与可行性分析" },
    { ch:3, name:"系统需求分析" },
    { ch:4, name:"系统总体设计与智能体架构" },
    { ch:5, name:"知识库设计与提示词工程" },
    { ch:6, name:"智能体记忆与多模态设计" },
    { ch:7, name:"复杂工作流与多智能体系统" },
    { ch:8, name:"低代码应用开发与AI编程" },
    { ch:9, name:"系统实施测试与项目管理" }
  ];
  function quizChapterName(ch){
    for(var i = 0; i < QUIZ_CHAPTERS.length; i++) if(QUIZ_CHAPTERS[i].ch === ch) return QUIZ_CHAPTERS[i].name;
    return "";
  }
  function quizChapterCount(ch){
    return QUIZ_BANK.filter(function(x){ return x.ch === ch; }).length;
  }

  var quizState = null;

  function shuffleArr(a){
    for(var i = a.length - 1; i > 0; i--){
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  /* 按章节出一套题：只取该章的题目，章内顺序洗牌。
     章号不合法时退回上一套的章，再退回第 1 章，避免出现空题循环。 */
  function quizStart(ch){
    var n = parseInt(ch, 10);
    if(!(n >= 1 && n <= QUIZ_CHAPTERS.length)) n = (quizState && quizState.ch) || 1;
    var order = QUIZ_BANK.map(function(_, i){ return i; })
      .filter(function(i){ return QUIZ_BANK[i].ch === n; });
    shuffleArr(order);
    quizState = { ch: n, order: order, i: 0, picked: null, correct: 0, answered: 0 };
  }
  function quizCurrent(){ return QUIZ_BANK[quizState.order[quizState.i]]; }

  /* 选了一个选项：判分后立即出对错与解析。状态转移与渲染分开，便于单测。 */
  function quizApply(k){
    if(!quizState || quizState.picked !== null) return false;
    if(isNaN(k) || k < 0 || k > 3) return false;
    var item = quizCurrent();
    quizState.picked = k;
    quizState.answered++;
    if(k === item.ans) quizState.correct++;
    return true;
  }
  function quizAdvance(){
    if(!quizState || quizState.picked === null) return false;
    quizState.i++;
    quizState.picked = null;
    return true;
  }
  /* 作答同时上报教师端：不在课堂里（没有课堂身份）时只做本地练习 */
  function reportQuizAnswer(bankIndex, choice){
    if(!hasCloud() || !liveIdentity()) return;
    cloud().submitQuizAnswer(bankIndex, choice).catch(function(){
      if(state.live.quizWarned) return;
      state.live.quizWarned = true;
      toast("练习成绩上报失败，本次练习仍可本地继续", "warn");
    });
  }
  function quizAnswer(k){
    if(!quizApply(k)) return;
    reportQuizAnswer(quizState.order[quizState.i], k);
    renderQuiz();
  }
  function quizNext(){ if(quizAdvance()) renderQuiz(); }

  function renderQuiz(){
    if(!quizState) quizStart(1);
    var total = quizState.order.length;
    if(!total){ renderQuizChapters(); return; }
    if(quizState.i >= total){ renderQuizResult(total); return; }
    var item = quizCurrent();
    var picked = quizState.picked;
    var chName = quizChapterName(quizState.ch);
    var head =
      '<div class="cf-quiz-head"><span class="cf-quiz-step">第 ' + (quizState.i + 1) + " / " + total + " 题</span>" +
        '<span class="cf-quiz-ch">第 ' + quizState.ch + " 章" + (chName ? " · " + esc(chName) : "") + "</span>" +
        '<span class="cf-quiz-score">答对 ' + quizState.correct + " / " + quizState.answered + "</span></div>";
    var opts = item.opts.map(function(o, k){
      var cls = "cf-quiz-opt";
      if(picked !== null){
        if(k === item.ans) cls += " right";
        else if(k === picked) cls += " wrong";
      }
      return '<button type="button" class="' + cls + '"' + (picked !== null ? " disabled" : "") +
        ' data-cf-modal="quizPick:' + k + '"><b>' + "ABCD".charAt(k) + "</b>" + esc(o) + "</button>";
    }).join("");
    var fb = "";
    if(picked !== null){
      var ok = picked === item.ans;
      fb = '<div class="cf-quiz-fb ' + (ok ? "ok" : "no") + '">' +
        "<b>" + (ok ? "回答正确" : "正确答案是 " + "ABCD".charAt(item.ans)) + "</b>" +
        '<span class="cf-quiz-tip">' + esc(item.tip) + "</span></div>";
    }
    var body = head + '<p class="cf-quiz-stem">' + esc(item.q) + "</p>" +
      '<div class="cf-quiz-opts">' + opts + "</div>" + fb;
    var foot = '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="quizChapters">换章节</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="quizRestart">重做本章</button>' +
      (picked !== null
        ? '<button type="button" class="cf-btn" data-cf-modal="quizNext">' +
          (quizState.i + 1 >= total ? "查看成绩" : "下一题") + "</button>"
        : "");
    openModal("随堂练习 · 第 " + quizState.ch + " 章", body, foot);
  }

  function renderQuizResult(total){
    var rate = total ? Math.round(quizState.correct * 100 / total) : 0;
    var chName = quizChapterName(quizState.ch);
    var advice = rate >= 90 ? "教材要点掌握得牢，可以直接进入实验与项目环节。"
      : rate >= 70 ? "主干已经清楚，把本章错题对应的「核心要点回顾」再读一遍。"
      : "建议回到本章「核心要点回顾」过一遍，再来重做一次。";
    var body =
      '<div class="cf-quiz-result">' +
        '<p class="cf-quiz-rate-ch">第 ' + quizState.ch + " 章" + (chName ? " · " + esc(chName) : "") + "</p>" +
        '<div class="cf-quiz-rate">' + quizState.correct + "<span>/" + total + "</span></div>" +
        '<p class="cf-quiz-rate-sub">正确率 ' + rate + "%</p>" +
        '<p class="cf-sub">' + advice + "</p>" +
        '<div class="cf-quiz-more"><span>看完成绩，继续读：</span>' +
          '<a href="' + baseHref() + 'lab-redesign.html">实验体系</a>' +
          '<a href="' + baseHref() + 'project-packs.html">场景项目包</a>' +
          '<a href="' + baseHref() + '课程实验环境.html">实验环境</a>' +
        "</div></div>";
    var foot = '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="quizChapters">换章节</button>' +
      '<button type="button" class="cf-btn" data-cf-modal="quizRestart">重做本章</button>';
    openModal("随堂练习 · 成绩", body, foot);
  }

  /* 章节选择：点「练习」先出九章清单，选章后只考该章的题 */
  function renderQuizChapters(){
    var body =
      '<p class="cf-sub">选择要练习的章节，每章只考该章的「核心要点回顾」，答完立刻判分并给出解析。</p>' +
      '<div class="cf-quiz-chs">' +
      QUIZ_CHAPTERS.map(function(c){
        var n = quizChapterCount(c.ch);
        return '<button type="button" class="cf-quiz-chcard" data-cf-modal="quizCh:' + c.ch + '">' +
          '<span class="cf-quiz-chno">第 ' + c.ch + " 章</span>" +
          '<span class="cf-quiz-chname">' + esc(c.name) + "</span>" +
          '<span class="cf-quiz-chnum">' + n + " 题</span></button>";
      }).join("") +
      "</div>";
    var foot = '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>';
    openModal("随堂练习 · 选择章节", body, foot);
  }

  /* 教师端在浮条点「练习」时不该进答题界面（那是学生端的），直接给成绩视图 */
  function openPracticeStats(){
    if(!hasCloud()){ toast("互动模块未加载", "warn"); return; }
    var id = liveIdentity();
    if(!id){ toast("请先进入课堂，再查看练习成绩", "warn"); openLiveEntry(); return; }
    var body =
      '<div class="cf-live-head"><span class="cf-badge teacher">教师端</span> 课堂 ' + esc(id.room || cloud().config.defaultRoom) + " · " + esc(id.nickname) + "</div>" +
      '<p class="cf-sub">学生端做完「练习」后逐题上报，这里看整体与按章正确率；点「查看」看该章逐题正确答案与每人 ✓/✗。</p>' +
      '<div id="cfPracticeStats" class="cf-live-list"><div class="cf-empty">加载中…</div></div>';
    var foot = '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>';
    openModal("随堂练习成绩", body, foot);
    refreshQuizStats();
    var mb = state.modal.querySelector(".cf-modal-body");
    mb.addEventListener("click", function(e){
      var t = e.target;
      if(t.matches && t.matches("[data-quizch]")) showQuizStats(t.getAttribute("data-quizch"));
    });
  }
  function openPractice(){
    var id = liveIdentity();
    if(id && id.role === "teacher"){ openPracticeStats(); return; }
    renderQuizChapters();
  }

  /* ---------------- 启动 ---------------- */
  document.addEventListener("DOMContentLoaded", function(){
    var local = loadLocal();
    if(local) state.roster = local;
    else loadFromRepo(true).catch(function(){});
    initDock();
    if(cloud() && cloud().getIdentity()){
      cloud().ready().then(function(){ startLiveSync(true); }).catch(function(){});
    }
    /* A2：后台标签页停止轮询省流量；切回前台时保留游标补拉一次断线期间的消息 */
    document.addEventListener("visibilitychange", function(){
      if(document.hidden){ stopLiveSync(); return; }
      if(!liveIdentity()) return;
      startLiveSync(false);
    });
  });

  /* 供自动化检查使用 */
  window.ClassFlow = {
    parseText: parseRosterText,
    guessMapping: guessMapping,
    rosterJson: rosterJson,
    getRoster: function(){ return state.roster; },
    validateRoster: validateRoster,
    maskStudentId: maskStudentId,
    maskName: maskName,
    buildDataPack: buildDataPack,
    answersCsv: answersCsv,
    personalRoom: personalRoom,
    rankDanmaku: rankDanmaku,
    dmRoundOf: dmRoundOf,
    rankClass: rankClass,
    summarizeQuiz: summarizeQuiz,
    renderQuizStatsHtml: renderQuizStatsHtml,
    quizBank: QUIZ_BANK,
    quizChapters: QUIZ_CHAPTERS,
    quizChapterName: quizChapterName,
    quizChapterCount: quizChapterCount,
    showQuizStats: showQuizStats,
    quizStart: quizStart,
    quizApply: quizApply,
    quizAdvance: quizAdvance,
    quizSnapshot: function(){ return quizState ? JSON.parse(JSON.stringify(quizState)) : null; },
    attWeeks: ATT_WEEKS,
    attWindowOf: attWindowOf,
    attStateOf: attStateOf,
    attStateText: attStateText,
    attHasLoc: attHasLoc,
    attMmSs: attMmSs,
    distanceMeters: distanceMeters,
    summarizeAttendance: summarizeAttendance
  };
})();
