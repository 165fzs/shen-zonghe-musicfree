
















var axios = require("axios");
var PLUGIN = { platform: "神·综合音源", version: "1.0.1" };
var AGG_KEYS = ["kw","tx","wy","kg","mg"];
var AGG_DEDUP = true;
var MF2LX = {"low":"128k","standard":"320k","high":"flac","super":"flac24bit"};
var LX2MF = {"128k":"low","320k":"standard","flac":"high","flac24bit":"super"};



function errText(e, dft) {
  var m = e && (e.message || e.msg) || (typeof e === "string" ? e : "");
  if (m) { m = String(m).replace(/^\[[^\]]*\]\s*/, "").replace(/^(公共接口|原音源|原生)[^:]{0,12}:\s*/, ""); }
  return m || dft || "失败";
}



var URL_CACHE = {}, URL_ORDER = [], URL_INFLIGHT = {}, URL_FAIL = {};
var URL_TTL = 10 * 60 * 1000, URL_MAX = 400, URL_FAIL_TTL = 45 * 1000;


function urlFailTTL(msg) { return /VIP|付费|会员|无版权|下架|不存在|没有版权/.test(String(msg || "")) ? 300000 : URL_FAIL_TTL; }
function urlKey(src, item, quality) {
  item = item || {};
  var id = item.lxId || item.id || item.musicId || "";
  return String(src || "") + "|" + String(id) + "|" + String(quality || "standard");
}
function urlCacheGet(k) {
  var e = URL_CACHE[k];
  if (!e) return null;
  if (Date.now() - e.at > URL_TTL) { delete URL_CACHE[k]; return null; }
  var o = { url: e.url, quality: e.quality };
  if (e.headers) o.headers = e.headers;
  if (e.from) o.from = e.from;
  if (e.xSrc) o.xSrc = e.xSrc;
  return o;
}
function urlCacheSet(k, v) {
  if (!v || !v.url) return;
  if (!URL_CACHE[k]) URL_ORDER.push(k);
  URL_CACHE[k] = { url: v.url, quality: v.quality || "standard", headers: v.headers, from: v.from, xSrc: v.xSrc, at: Date.now() };
  while (URL_ORDER.length > URL_MAX) { var old = URL_ORDER.shift(); if (old && old !== k) delete URL_CACHE[old]; }
}


function capMs(p, ms, msg) {
  var t = null;
  return Promise.race([Promise.resolve(p), new Promise(function (_, rej) { t = setTimeout(function () { rej(new Error(msg)); }, ms); })]).then(function (v) { if (t) { clearTimeout(t); t = null; } return v; }, function (e) { if (t) { clearTimeout(t); t = null; } throw e; });
}
function capRes(p, ms, val) {
  var t = null;
  return Promise.race([Promise.resolve(p), new Promise(function (res) { t = setTimeout(function () { res(val); }, ms); })]).then(function (v) { if (t) { clearTimeout(t); t = null; } return v; }, function (e) { if (t) { clearTimeout(t); t = null; } throw e; });
}


var URL_BAD = {};
var U_UA = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
function hdrFor(src) {
  var h = { "User-Agent": U_UA };
  if (src === "wy") h.Referer = "https://music.163.com/";
  else if (src === "tx") h.Referer = "https://y.qq.com/";
  else if (src === "kw") h.Referer = "http://www.kuwo.cn/";
  else if (src === "kg") h.Referer = "https://www.kugou.com/";
  else if (src === "mg") h.Referer = "https://music.migu.cn/";
  return h;
}


function sizeOf(len) {
  var m = /([0-9]{3,})\s*$/.exec(String(len || ""));
  return m ? parseInt(m[1], 10) : 0;
}
function ctOk(ct, len) {
  ct = String(ct || "").toLowerCase().split(";")[0].replace(/^\s+|\s+$/g, "");
  var n = sizeOf(len);
  if (!ct) return n > 0;
  if (/json|xml|javascript/.test(ct)) return false;
  if (/audio|video|octet-stream|mpegurl|mpeg|mp3|mp4|flac|aac|ogg/.test(ct)) return true;
  if (/html|text/.test(ct)) return n > 300000;
  return true;
}


function finalUrlOf(r, cur) {
  var q = r && r.request;
  var u = (q && (q.responseURL || (q.res && (q.res.responseUrl || q.res.responseURL)))) || "";
  if (!u && r && r.headers) u = r.headers.location || r.headers.Location || "";
  u = String(u || "");
  if (u.charAt(0) === "/") { var m = /^(https?:)\/\/([^\/]+)/.exec(cur); if (m) u = m[1] + "//" + m[2] + u; }
  if (/^https?:\/\//i.test(u) && u !== cur) return u;
  return cur;
}
function markBad(u, why) {
  if (Object.keys(URL_BAD).length > 300) URL_BAD = {};
  URL_BAD[u] = why;
  URL_BAD["#" + u] = Date.now();
}


function clipLen(len, wantDur) {
  len = Number(len) || 0; wantDur = Number(wantDur) || 0;
  if (!len || wantDur < 45) return 0;
  

  var est = Math.round(len * 8 / 48000);
  return est < wantDur * 0.8 ? est : 0;
}
async function verifyUrl(u, hd, wantDur) {
  if (URL_BAD[u] && Date.now() - (URL_BAD["#" + u] || 0) < 600000) return { why: URL_BAD[u] };
  var r = null;
  try { r = await axios.head(u, { headers: hd, timeout: 5000, validateStatus: function () { return true; } }); } catch (e) { r = null; }
  var st = r ? (r.status || 0) : 0;
  var hs = (r && r.headers) || {};
  var ct = hs["content-type"] || hs["Content-Type"] || "";
  var len = hs["content-length"] || hs["Content-Length"] || "";
  if (st >= 200 && st < 300 && ctOk(ct, len)) {
    var cl0 = clipLen(len, wantDur);
    if (cl0) return { why: "只有试听片段(约" + cl0 + "s)" };
    return { ok: true, url: finalUrlOf(r, u) };
  }
  

  var g = null;
  try {
    var h2 = {}; for (var k in hd) h2[k] = hd[k];
    h2.Range = "bytes=0-1";
    g = await axios.get(u, { headers: h2, timeout: 6000, responseType: "arraybuffer", maxContentLength: 262144, validateStatus: function () { return true; } });
  } catch (e) {
    if (e && /maxContentLength|maxBodyLength/i.test(String(e.message || ""))) return { ok: true, url: u };
    if (st >= 400) { markBad(u, /403|401/.test(String(st)) ? "被拒绝(HTTP " + st + ")，需要授权" : "HTTP " + st); return { why: URL_BAD[u] }; }
    return { soft: true };
  }
  if (g) {
    var gs = g.status || 0, gh = (g.headers) || {};
    var gc = gh["content-type"] || gh["Content-Type"] || "";
    var gl = gh["content-range"] || gh["content-length"] || gh["Content-Range"] || gh["Content-Length"] || "";
    if (gs >= 200 && gs < 300 && ctOk(gc, gl)) {
      var totM = /\/\s*(\d+)\s*$/.exec(String(gl));
      var cl1 = clipLen(totM ? totM[1] : gl, wantDur);
      if (cl1) return { why: "只有试听片段(约" + cl1 + "s)" };
      return { ok: true, url: finalUrlOf(g, u) };
    }
    if (gs === 0) return { soft: true };
    if (gs >= 400) markBad(u, /403|401/.test(String(gs)) ? "被拒绝(HTTP " + gs + ")，需要授权" : "HTTP " + gs);
    else markBad(u, gc ? "返回的不是音频(" + String(gc).split(";")[0] + ")" : "返回的不是音频");
    return { why: URL_BAD[u] };
  }
  if (st >= 400) { markBad(u, /403|401/.test(String(st)) ? "被拒绝(HTTP " + st + ")，需要授权" : "HTTP " + st); return { why: URL_BAD[u] }; }
  return { soft: true };
}


var HTTPS_HOST = /(^|\.)(kuwo\.cn|kugou\.com|kglink\.com|migu\.cn|music\.126\.net|126\.net|qqmusic\.qq\.com|qq\.com)$/i;
function httpsTwin(u) {
  if (!/^http:\/\//i.test(u)) return "";
  var m = /^http:\/\/([^\/:?#]+)/i.exec(u);
  if (!m) return "";
  return HTTPS_HOST.test(m[1]) ? "https://" + u.slice(7) : "";
}
function probeUrl(u, hd, wantDur) {
  
  var ht = httpsTwin(u);
  if (ht) {
    return capRes(verifyUrl(ht, hd, wantDur), 3500, { soft: true }).then(function (v) {
      if (v && v.ok) return v;
      return capRes(verifyUrl(u, hd, wantDur), 4000, { soft: true });
    });
  }
  return capRes(verifyUrl(u, hd, wantDur), 4000, { soft: true }).then(function (v) {
    

    if (!v || v.ok || !v.soft || !/^http:\/\//i.test(u)) return v;
    return capRes(verifyUrl(u.replace(/^http:/i, "https:"), hd, wantDur), 3000, v).then(function (v2) {
      return v2 && v2.ok ? v2 : v;
    });
  });
}




function urlOk(u) {
  u = String(u || "");
  if (u.length < 16 || !/^https?:\/\//i.test(u)) return false;
  if (/undefined|null|NaN|None|\[object/i.test(u)) return false;
  if (/\/404(\?|$)/.test(u)) return false;
  

  if (/music\.163\.com\/song\/media\/outer\/url/i.test(u)) return false;
  return true;
}


function raceTrial(r, item) {
  if (!r || typeof r !== "object") return null;
  var u = String(r.url || "");
  var want = Number(item && item.duration) || 0;
  var got = Number(r.timelength || r.realDur || r.duration || 0) || 0;
  if (got > 3000) got = Math.round(got / 1000);
  if (r.trial === true) return { why: "平台标记为试听", len: got || (Number(r.tryLen) || 0) };
  

  if (got && got < 45 && want >= 90) return { why: "只给到 " + got + "s 片段", len: got };
  if (/(?:^|[?&_\/.\-])(?:try|trial|preview|audition)(?:[=&_\/.\-]|$)/i.test(u)) return { why: "地址带试听标记", len: got };
  return null;
}
function raceUrl(tasks, ms, item, src) {
  return new Promise(function (resolve, reject) {
    var left = tasks.length, reasons = [], done = false, timer = null, trialHit = null, softOut = null, softTimer = null;
    var wantDur = Number(item && item.duration) || 0;
    function finish(ok, v) {
      if (done) return;
      done = true;
      if (timer) { clearTimeout(timer); timer = null; }
      if (softTimer) { clearTimeout(softTimer); softTimer = null; }
      if (ok) resolve(v); else reject(v);
    }
    

    function softFinish() {
      if (done || !softOut) return;
      done = true;
      if (timer) { clearTimeout(timer); timer = null; }
      if (softTimer) { clearTimeout(softTimer); softTimer = null; }
      resolve(softOut);
    }
    

    function exhaust() {
      if (left > 0) return;
      if (softOut) return softFinish();
      if (trialHit) return finish(false, new Error("只有试听片段（" + trialHit.why + "）：完整版需要会员或已下架" + (reasons.length ? "｜" + reasons.join(" / ") : "")));
      finish(false, new Error(reasons.length ? reasons.join(" / ") : "取链失败"));
    }
    if (!left) { finish(false, new Error("没有可用的取链实现")); return; }
    timer = setTimeout(function () {
      if (softOut) return softFinish();
      if (trialHit) return finish(false, new Error("只有试听片段（" + trialHit.why + "）：完整版需要会员或已下架" + (reasons.length ? "｜" + reasons.join(" / ") : "")));
      finish(false, new Error("取链超时" + (reasons.length ? "：" + reasons.join(" / ") : "")));
    }, ms || 15000);
    tasks.forEach(function (t) {
      setTimeout(function () {
        if (done) return;
        var p;
        try { p = t.run(); } catch (e) { p = Promise.reject(e); }
        

        if (t.ms) p = capMs(p, t.ms, "超时 " + Math.round(t.ms / 1000) + "s");
        Promise.resolve(p).then(function (r) {
          if (done) return;
          var u = r && (typeof r === "string" ? r : r.url);
          if (!u) { reasons.push(t.name + "：没返回地址"); left--; return exhaust(); }
          u = String(u);
          if (u.indexOf("//") === 0) u = "https:" + u;
          if (!urlOk(u)) { reasons.push(t.name + "：返回的地址无效"); left--; return exhaust(); }
          var tr = raceTrial(r, item);
          if (tr) {
            

            if (!(wantDur > 0 && wantDur < 45)) {
              if (!trialHit) trialHit = { why: tr.why, from: t.name };
              reasons.push(t.name + "：" + tr.why);
              left--; return exhaust();
            }
          }
          

          var hd = (r && r.headers) || hdrFor(src);
          var out = { url: u, quality: (r && r.quality) || "standard", from: t.name, headers: hd };
          if (r && r.realBr) out.realBr = r.realBr;
          probeUrl(u, hd, wantDur).then(function (v) {
            if (done) return;
            if (v && v.ok) {
              if (v.url && v.url !== u) out.url = v.url;
              return finish(true, out);
            }
            if (v && v.soft) {
              

              if (!softOut) {
                softOut = out;
                softTimer = setTimeout(softFinish, 1200);
              }
              left--; return exhaust();
            }
            reasons.push(t.name + "：" + ((v && v.why) || "地址不可播"));
            left--; exhaust();
          });
        }, function (e) {
          if (done) return;
          reasons.push(t.name + "：" + errText(e, "失败"));
          left--; exhaust();
        });
      }, t.delay || 0);
    });
  });
}


async function fastUrl(src, item, quality, tasks, ms) {
  var k = urlKey(src, item, quality);
  var hit = urlCacheGet(k);
  if (hit) return hit;
  

  var f = URL_FAIL[k];
  if (f && Date.now() - f.at < (f.ttl || URL_FAIL_TTL)) throw new Error(f.msg);
  if (f) delete URL_FAIL[k];
  if (URL_INFLIGHT[k]) return URL_INFLIGHT[k];
  var p = raceUrl(tasks, ms, item, src).then(function (r) {
    delete URL_INFLIGHT[k];
    

    var out = { url: r.url, quality: r.quality || "standard" };
    if (r.from) out.from = r.from;
    if (r.xSrc) out.xSrc = r.xSrc;
    if (r.headers) { out.headers = r.headers; out.userAgent = r.headers["User-Agent"] || U_UA; }
    urlCacheSet(k, out);
    return out;
  }, function (e) {
    delete URL_INFLIGHT[k];
    if (Object.keys(URL_FAIL).length > 200) URL_FAIL = {};
    var __msg = (e && e.message) || "取链失败";
    
    URL_FAIL[k] = { msg: __msg, at: Date.now(), ttl: /VIP|付费|会员|无版权|下架|不存在|没有版权/.test(__msg) ? 60000 : 8000 };
    throw e;
  });
  URL_INFLIGHT[k] = p;
  return p;
}





var SEARCH_CACHE = {}, SEARCH_ORDER = [], SEARCH_INFLIGHT = {};
var SEARCH_TTL = 60 * 1000, SEARCH_MAX = 60, SEARCH_PAGE = 30;
function searchKey(type, query, page) {
  return String(type || "music") + "|" + String(query == null ? "" : query).trim().toLowerCase() + "|" + (parseInt(page, 10) || 1);
}


var JUNK_MARK = /翻唱|cover|伴奏|片段|铃声|童声|钢琴版|吉他版|dj版|3d环绕|加快|降速|慢速|试听|原唱|翻自|致敬|女生版|男声版|女声|男声|升调|降调|清唱|模仿|网红|抖音|网络歌手|remix|混音|电音|纯音乐|instrumental|karaoke|0\.9x|1\.1x|1\.2x|1\.3x/i;


var RK_T2S = (function () {
  var m = {};
  String("陳陈 傑杰 倫伦 華华 語语 張张 學学 劉刘 愛爱 樂乐 麗丽 夢梦 憶忆 記记 願愿 約约 時时 間间 開开 關关 門门 問问 風风 雲云 電电 話话 說说 讀读 寫写 聽听 見见 覺觉 讓让 這这 麼么 嗎吗 與与 個个 們们 來来 對对 錯错 過过 還还 進进 遠远 邊边 裡里 頭头 長长 東东 國国 漢汉 詩诗 詞词 聲声 圖图 報报 紙纸 筆笔 燈灯 樹树 葉叶 鳥鸟 魚鱼 蟲虫 馬马 車车 飛飞 機机 場场 樓楼 牆墙 錢钱 買买 賣卖 貴贵 價价 銀银 鐵铁 團团 歲岁 萬万 億亿 單单 雙双 會会 傳传 傷伤 體体 兒儿 蘭兰 興兴 軍军 農农 決决 淨净 鳳凤 創创 別别 動动 務务 勢势 醫医 歷历 壓压 縣县 參参 發发 變变 號号 響响 啟启 園园 圍围 圓圆 聖圣 壞坏 塊块 處处 備备 夠够 夾夹 奪夺 奮奋 婦妇 媽妈 娛娱 孫孙 寧宁 寶宝 實实 審审 宮宫 寬宽 賓宾 尋寻 導导 壽寿 將将 爾尔 塵尘 嘗尝 盡尽 層层 屬属 島岛 嶺岭 幣币 帥帅 師师 帶带 幫帮 莊庄 慶庆 廣广 廠厂 廳厅 彈弹 歸归 徹彻 懷怀 應应 戲戏 擴扩 敗败 數数 斷断 於于 曆历 曉晓 暢畅 極极 構构 槍枪 樣样 橋桥 檢检 櫃柜 權权 歡欢 殘残 殺杀 毀毁 氣气 溝沟 滅灭 淚泪 澤泽 潔洁 淺浅 測测 滿满 漸渐 漁渔 漲涨 潛潜 潤润 濱滨 灘滩 灣湾 災灾 煉炼 燦灿 爛烂 爭争 獨独 獎奖 瑪玛 環环 現现 產产 畫画 異异 當当 療疗 瘋疯 盜盗 盤盘 礦矿 碼码 礎础 禮礼 禍祸 積积 稱称 穩稳 窮穷 競竞 節节 範范 築筑 簡简 籃篮 糧粮 紀纪 紅红 級级 純纯 紗纱 紐纽 綁绑 結结 絕绝 統统 絲丝 經经 綠绿 維维 網网 綿绵 緣缘 編编 緩缓 練练 縫缝 縮缩 績绩 織织 繪绘 繼继 續续 罷罢 聞闻 聯联 肅肃 脅胁 脈脉 膽胆 臉脸 臨临 舉举 舊旧 艦舰 藝艺 蘇苏 虛虚 蠻蛮 術术 補补 裝装 製制 觀观 規规 視视 覽览 訂订 討讨 訓训 訪访 設设 許许 訴诉 評评 試试 詳详 誌志 認认 誠诚 誤误 誰谁 課课 調调 談谈 請请 論论 證证 識识 譜谱 議议 護护 豐丰 貝贝 財财 負负 貨货 責责 費费 資资 賜赐 賞赏 質质 賴赖 購购 賽赛 贈赠 贏赢 趕赶 蹤踪 躍跃 軌轨 軟软 軸轴 較较 載载 輕轻 輛辆 輝辉 輩辈 輪轮 輯辑 輸输 轉转 辭辞 遊游 運运 達达 違违 適适 選选 遺遗 遼辽 邁迈 郵邮 鄉乡 戀恋 臺台 週周 靈灵 韻韵 濤涛 鋒锋 亞亚 儀仪 瀟潇 灑洒 牽牵 掛挂 猶犹 貓猫 豬猪 雞鸡 鴨鸭 蝦虾 鬧闹 鬥斗 鯨鲸 鶴鹤 鷹鹰 後后 隻只 溫温 點点 煙烟 霧雾 濃浓 濕湿 飄飘 蕩荡 搖摇 擺摆 擔担 擊击 擋挡 擠挤 攝摄 擇择 頂顶 項项 順顺 須须 預预 領领 顆颗 題题 顏颜 類类 顧顾 顯显 飯饭 餓饿 館馆 駕驾 騎骑 驗验 驚惊 髮发 閃闪 離离 親亲 擁拥 堅坚 強强 諾诺 陽阳 謝谢 醜丑 熱热 靜静 簾帘 蠟蜡 燭烛 覓觅 纏缠 瀰弥 迴回 顫颤 繞绕 謊谎 謎谜 龐庞 棄弃 掙挣 潰溃 癒愈 憊惫 懶懒 蹣蹒 躊踌 慄栗 鎮镇 從从 優优 偽伪 恆恒 執执 煩烦 惱恼 悶闷 鬱郁 憐怜 憫悯 慘惨 懼惧 癡痴 瞇眯 睜睁 睏困 確确 磚砖 穀谷 稅税 竊窃 籌筹 紮扎 紛纷 終终 組组 絆绊 綜综 緊紧 緒绪 線线 縱纵 繩绳 纖纤 罰罚 罵骂 羅罗 羈羁 羨羡 習习 翹翘 聳耸 職职 聰聪 腳脚 脫脱 膩腻 臟脏 艱艰 蓋盖 蓮莲 蔭荫 蕭萧 薑姜 薦荐 薩萨 藍蓝 藥药 蘋苹 褲裤 襪袜 計计 講讲 訣诀 詐诈 診诊 譯译 該该 誇夸 誕诞 諒谅 諮咨 諸诸 謀谋 謠谣 謹谨 譴谴 讚赞 貞贞 貢贡 販贩 貪贪 貫贯 貯贮 貳贰 貶贬 貽贻 賄贿 賈贾 賊贼 賑赈 賒赊 賚赉 賡赓 賤贱 賦赋 賧赕 賺赚 贅赘 贍赡 贓赃 贖赎 贗赝 贛赣 趨趋 跡迹 踐践 躋跻 蹌跄 躑踯 躥蹿 軀躯 軋轧 軔轫 軛轭 軫轸 軻轲 軼轶 軾轼 輅辂 輊轾 輒辄 輔辅 輜辎 輟辍 輥辊 輦辇 轄辖 轅辕 轆辘 轍辙 轎轿 轟轰 轡辔 辦办 辯辩 逕迳 連连 遜逊 遞递 邏逻 鄭郑 鄰邻 醞酝 醬酱 釀酿 釋释 釐厘 針针 釘钉 釣钓 鈔钞 鈍钝 鈕钮 鈞钧 鈴铃 鉤钩 鉸铰 銜衔 銷销 鋪铺 鋤锄 鋸锯 錘锤 錠锭 錦锦 錳锰 鍊链 鍋锅 鍛锻 鍵键 鎊镑 鎖锁 鏈链 鏡镜 鐘钟 鐮镰 鐲镯 鑄铸 鑒鉴 鑰钥 鑲镶 鑼锣 鑽钻 閘闸 閨闺 閩闽 閱阅 閻阎 闊阔 闌阑 闖闯 闡阐 陣阵 陰阴 陸陆 隊队 階阶 際际 隨随 險险 隱隐 隴陇 隸隶 雖虽 雜杂 雛雏 難难 霽霁 靂雳 靄霭 靚靓 靦腼 韌韧 韓韩 韜韬 頸颈 頒颁 頌颂 頹颓 額额 顛颠 顱颅 颱台 颳刮 颶飓 颼飕 飆飙 餅饼 養养 餌饵 餒馁 餞饯 餡馅 饅馒 饋馈 饑饥 饒饶 饞馋 馭驭 馮冯 馱驮 馳驰 馴驯 駁驳 駐驻 駒驹 駝驼 駭骇 駱骆 駿骏 騁骋 騙骗 騰腾 騷骚 騾骡 驅驱 驕骄 驟骤 驢驴 驥骥 髒脏 鬍胡 鬚须 鬢鬓 魷鱿 魯鲁 鮑鲍 鮮鲜 鯉鲤 鯊鲨 鯽鲫 鰻鳗 鱈鳕 鱗鳞 鱷鳄 鱸鲈 鳩鸠 鳴鸣 鴉鸦 鴛鸳 鴦鸯 鴿鸽 鵝鹅 鵬鹏 鵲鹊 鶯莺 鸚鹦 鸛鹳 鸞鸾 鹹咸 鹼碱 鹽盐 麥麦 麵面 黃黄 齊齐 齒齿 齡龄 龍龙 龜龟").split(" ").forEach(function (p) {
    if (p.length === 2 && p.charAt(0) !== p.charAt(1)) m[p.charAt(0)] = p.charAt(1);
  });
  return m;
})();
function rkNorm(s) {
  s = String(s == null ? "" : s).toLowerCase();
  var o = "";
  for (var i = 0; i < s.length; i++) { var c = s.charAt(i); o += (RK_T2S[c] || c); }
  return o
    .replace(/[（(\[【][^）)\]】]{0,30}[）)\]】]/g, "")
    .replace(/[\s\-_,，。·、!！?？'"“”‘’:：;；]/g, "");
}
function rkShared(a, b) {
  if (!a || !b) return 0;
  var hit = 0;
  for (var i = 0; i < b.length; i++) if (a.indexOf(b.charAt(i)) >= 0) hit++;
  return hit;
}
function rkScoreOne(it, t, a, al, qn) {
  if (!qn) return 0;
  if (t && t === qn) return 1000;
  if (t && t.indexOf(qn) === 0) return 840;
  if (t && t.indexOf(qn) > 0) return 720;
  if (a && a.indexOf(qn) >= 0) return 520;
  if (al && al.indexOf(qn) >= 0) return 280;
  if (qn.length >= 2 && rkShared(t + a + al, qn) >= Math.min(2, qn.length)) return 100;
  return 0;
}


function rkScore(it, qs, rawQ, type) {
  if (!it) return -1;
  var t = rkNorm(it.title || it.name), a = rkNorm(it.artist), al = rkNorm(it.album);
  var s = 0;
  for (var qi = 0; qi < qs.length; qi++) {
    var cur = rkScoreOne(it, t, a, al, qs[qi]);
    if (cur > s) s = cur;
  }
  

  if (type === "artist") {
    var nm = rkNorm(it.name || it.title), best = 0;
    for (var qa = 0; qa < qs.length; qa++) {
      if (!nm || !qs[qa]) continue;
      if (nm === qs[qa]) best = Math.max(best, 1050);
      else if (nm.indexOf(qs[qa]) === 0) best = Math.max(best, 900);
      else if (nm.indexOf(qs[qa]) >= 0) best = Math.max(best, 700);
    }
    if (best > s) s = best;
    var wn = Number(it.worksNum) || 0;
    if (wn > 0) s += Math.min(40, Math.round(Math.log(wn + 1) * 8));
    
    if (best >= 700) {
      var qn0 = qs[0] || "";
      var extra = qn0 && nm.indexOf(qn0) === 0 ? nm.length - qn0.length : 0;
      if (extra > 0) s -= Math.min(180, extra * 25);
      if (FAKE_ARTIST.test(nm.split(qn0).join(""))) s -= 220;
    }
    return s;
  }
  

  if (s >= 500) {
    for (var ai = 0; ai < qs.length; ai++) {
      if (!a || !qs[ai]) continue;
      if (a === qs[ai]) { s += 220; break; }
      if (a.indexOf(qs[ai]) >= 0) { s += 140; break; }
    }
  }
  

  var dur = Number(it.duration) || 0;
  if (s && dur > 0 && dur < 60 && !/铃声|彩铃|片段|试听|伴奏/.test(rawQ)) s -= 180;
  if (s && JUNK_MARK.test(String(it.title || it.name || "")) && !JUNK_MARK.test(rawQ)) s -= 120;
  if (s && /live/i.test(String(it.title || "")) && !/live/i.test(rawQ)) s -= 40;
  return s;
}


function rkDedup(list, type) {
  var seen = {}, out = [], rep = {}, i, it, ta, d;
  if (type === "artist") {
    for (i = 0; i < list.length; i++) {
      it = list[i];
      if (!it) continue;
      var kn = "A:" + rkNorm(it.name || it.title);
      if (seen[kn]) continue;
      seen[kn] = 1; out.push(it);
    }
    return out;
  }
  for (i = 0; i < list.length; i++) {
    it = list[i];
    if (!it) continue;
    ta = rkNorm(it.title || it.name) + "|" + rkNorm(it.artist);
    d = Number(it.duration) || 0;
    if (!rep[ta] || (!rep[ta].d && d)) rep[ta] = { i: i, d: d };
  }
  for (i = 0; i < list.length; i++) {
    it = list[i];
    if (!it) continue;
    ta = rkNorm(it.title || it.name) + "|" + rkNorm(it.artist);
    d = Number(it.duration) || 0;
    if (ta !== "|") {
      var r0 = rep[ta];
      if (r0 && r0.i !== i) {
        if (!r0.d || !d) continue;
        if (Math.abs(r0.d - d) < 30) continue;
      }
      var k = ta + "|" + (d ? Math.round(d / 5) : "");
      if (seen[k]) continue;
      seen[k] = 1;
    } else {
      var kb = "#" + String(it.lxId || it.id || "");
      if (seen[kb]) continue;
      seen[kb] = 1;
    }
    out.push(it);
  }
  return out;
}
function rkSort(list, query, type) {
  var rawQ = String(query == null ? "" : query).trim();
  if (!list || list.length < 2) return list;
  var qn = rkNorm(rawQ);
  if (!qn) return list;
  var qs = [qn];
  if (/[\s,，、\/|]+/.test(rawQ)) {
    rawQ.split(/[\s,，、\/|]+/).forEach(function (tk) { var n2 = rkNorm(tk); if (n2.length >= 2 && qs.indexOf(n2) < 0) qs.push(n2); });
  }
  var scored = [], scoredN = 0;
  for (var i = 0; i < list.length; i++) {
    var s = rkScore(list[i], qs, rawQ, type);
    if (s > 0) scoredN++;
    scored.push({ i: i, s: s });
  }
  

  var maxS = 0;
  for (var mi = 0; mi < scored.length; mi++) if (scored[mi].s > maxS) maxS = scored[mi].s;
  if (!scoredN || maxS < 500) return list;
  scored.sort(function (x, y) { return y.s - x.s || x.i - y.i; });
  

  if (maxS >= 700 && scoredN >= 3) return scored.filter(function (x) { return x.s > 0; }).map(function (x) { return list[x.i]; });
  return scored.map(function (x) { return list[x.i]; });
}
function cachedSearch(type, query, page, run) {
  var k = searchKey(type, query, page), e = SEARCH_CACHE[k];
  if (e && Date.now() - e.at < SEARCH_TTL) return Promise.resolve(e.v);
  if (SEARCH_INFLIGHT[k]) return SEARCH_INFLIGHT[k];
  var p = Promise.resolve().then(run).then(function (v) {
    delete SEARCH_INFLIGHT[k];
    if (v && v.data && v.data.length) {
      try {
        

        var raw0 = v.data.filter(function (it) {
          var t = String((it && (it.title || it.name)) || "");
          return !!t && !/^(null|undefined|nan|\[object)/i.test(t) && !!String(it.lxId || it.id || "");
        });
        var d0 = rkSort(rkDedup(raw0, type), query, type);
        

        if (d0.length > SEARCH_PAGE) d0 = d0.slice(0, SEARCH_PAGE);
        v = Object.assign({}, v, { data: d0 });
      } catch (e0) { }
    }
    if (v && v.data && v.data.length) {
      if (!SEARCH_CACHE[k]) SEARCH_ORDER.push(k);
      SEARCH_CACHE[k] = { v: v, at: Date.now() };
      while (SEARCH_ORDER.length > SEARCH_MAX) { var old = SEARCH_ORDER.shift(); if (old !== k) delete SEARCH_CACHE[old]; }
    }
    return v;
  }, function (err) { delete SEARCH_INFLIGHT[k]; throw err; });
  SEARCH_INFLIGHT[k] = p;
  return p;
}





function altTimeout(p, ms, label) {
  return Promise.race([Promise.resolve(p), new Promise(function (_, rej) { setTimeout(function () { rej(new Error((label || "请求") + "超时")); }, ms); })]);
}
async function wyOuterUrl(id) {
  var u = "https://music.163.com/song/media/outer/url?id=" + encodeURIComponent(id) + ".mp3";
  var r = await axios.head(u, { timeout: 6000, headers: { Referer: "https://music.163.com/" }, validateStatus: function () { return true; } });
  var loc = String((r.headers && (r.headers.location || r.headers.Location)) || "");
  if (/\/404/.test(loc)) throw new Error("网易外链: 这首歌要会员/已下架");
  if (r.status >= 400) throw new Error("网易外链: HTTP " + r.status);
  return loc ? loc.replace(/^http:/, "https:") : u;
}
async function altResolve(item, quality, excludeSrc) {
  var reasons = [];
  var wid = "";
  try { if (typeof cmWyIdByKeyword === "function") wid = await altTimeout(cmWyIdByKeyword(item.title, item.artist, item.duration), 5000, "网易搜索"); } catch (e) { reasons.push("网易搜索 " + (e && e.message)); }
  if (wid) {
    try {
      var u = await altTimeout(wyOuterUrl(wid), 6500, "网易外链");
      if (u) return { url: u, quality: quality === "low" ? "low" : "standard", from: "换源·网易" };
    } catch (e2) { reasons.push("网易外链 " + (e2 && e2.message)); }
  }
  

  if (typeof publicResolve === "function" && excludeSrc !== "tx" && typeof cmQQIdByKeyword === "function") {
    try {
      var qq = await altTimeout(cmQQIdByKeyword(item.title, item.artist, item.duration), 5000, "QQ搜索");
      if (qq && qq.mid) {
        var pr = await altTimeout(publicResolve("tx", qq.mid, MF2LX[quality] || "320k"), 4000, "公共接口");
        if (pr && pr.url) return { url: pr.url, quality: LX2MF[pr.quality] || "standard", from: "换源·QQ" };
      }
    } catch (e3) { reasons.push("QQ " + (e3 && e3.message)); }
  }
  throw new Error("本平台取不到, 换源也没找到可播地址" + (reasons.length ? "（" + reasons.join(" / ") + "）" : ""));
}



var NATIVE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
function hdr(x) { var o = { "User-Agent": NATIVE_UA, "accept-encoding": "identity" }; if (x) { for (var k in x) o[k] = x[k]; } return o; }
function jsonOf(d) {
  if (d && typeof d === "object") return d;
  var s = String(d == null ? "" : d).trim();
  if (!s) return null;
  var m = s.match(/^[A-Za-z0-9_$.]+\(([\s\S]*)\)\s*;?\s*$/);
  if (m) s = m[1];
  try { return JSON.parse(s); } catch (e) { return null; }
}
function txt(s) {
  return String(s == null ? "" : s)
    .replace(/<em>|<\/em>|<br\/>|<br>/g, "")
    .replace(/&#(\d+);/g, function (m2, d) { return String.fromCharCode(+d); })
    .replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}
function secs(v) {
  v = Number(v) || 0;
  return v > 3000 ? Math.round(v / 1000) : Math.round(v);
}
function decMusic(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title); o.artist = txt(o.artist); o.album = txt(o.album);
  o.duration = secs(o.duration || 0);
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId;
  o.lxIdType = SRC_ID_TYPE;
  return o;
}


function tidyList(list, artistName) {
  var seen = {}, out = [];
  (list || []).forEach(function (it) {
    if (!it) return;
    var id = String(it.lxId || it.id || it.songmid || it.hash || it.copyrightId || "");
    var tt = String(it.title || it.name || "");
    if (!id || !tt) return;
    var d = Number(it.duration) || 0;
    if (d > 0 && d < 20 && /铃声|彩铃|片段|试听|demo/i.test(tt)) return;
    if (seen[id]) return;
    seen[id] = 1;
    out.push(it);
  });
  var an = String(artistName || "").trim();
  if (an && out.length >= 5) {
    var hit = 0;
    out.forEach(function (x) { if (String(x.artist || "").indexOf(an) >= 0) hit++; });
    

    if (hit / out.length >= 0.6) {
      var kept = out.filter(function (x) { return String(x.artist || "").indexOf(an) >= 0; });
      if (kept.length >= 3) out = kept;
    }
  }
  return out;
}
function decSheet(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title); o.artist = txt(o.artist); o.description = txt(o.description);
  o.coverImg = o.coverImg || o.artwork || "";
  o.artwork = o.artwork || o.coverImg || "";
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId;
  return o;
}


function decArtist(o) {
  o.platform = PLUGIN.platform;
  o.name = txt(o.name || o.title);
  o.avatar = o.avatar || o.artwork || "";
  o.description = txt(o.description || "");
  if (o.fans === undefined) o.fans = 0;
  if (o.worksNum === undefined) o.worksNum = 0;
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId; o.lxIdType = SRC_ID_TYPE;
  return o;
}


function decAlbum(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title || o.name);
  o.artist = txt(o.artist);
  o.description = txt(o.description || "");
  o.artwork = o.artwork || o.coverImg || "";
  o.coverImg = o.coverImg || o.artwork || "";
  if (o.worksNum === undefined) o.worksNum = 0;
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId; o.lxIdType = SRC_ID_TYPE;
  return o;
}


function sameName(a, b) {
  function n(s) {
    return String(s == null ? "" : s).toLowerCase()
      .replace(/[\[(\u3010][^\])\u3011]*[\])\u3011]/g, "")
      .replace(/[\s\u3000]+/g, "").replace(/[·・.,，、'"]/g, "");
  }
  var x = n(a), y = n(b);
  if (!x || !y) return false;
  return x === y || x.indexOf(y) >= 0 || y.indexOf(x) >= 0;
}


var SHEET_CACHE = {};
function cacheGet(k) { var c = SHEET_CACHE[k]; return (c && Date.now() - c.t < 300000) ? c.d : null; }
function cacheSet(k, d) { SHEET_CACHE[k] = { t: Date.now(), d: d }; return d; }
function slicePage(all, page, limit) {
  all = all || [];
  page = Math.max(1, page || 1); limit = limit || 30;
  var start = (page - 1) * limit;
  return { data: all.slice(start, start + limit), isEnd: start + limit >= all.length };
}
function numId(s, min) {
  var m = String(s || "").replace(/[^\d]/g, " ").match(new RegExp("\\d{" + (min || 6) + ",}"));
  return m ? m[0] : null;
}



function b64Bytes(str) {
  var K = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var bytes = [], v = 0, bits = 0, s = String(str || "");
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i); if (ch === "=") break;
    var idx = K.indexOf(ch); if (idx < 0) continue;
    v = (v << 6) | idx; bits += 6;
    if (bits >= 8) { bits -= 8; bytes.push((v >> bits) & 255); }
  }
  return bytes;
}
function bytesToUtf8(b) {
  var out = "", i = 0;
  while (i < b.length) { var c = b[i++];
    if (c < 0x80) out += String.fromCharCode(c);
    else if (c < 0xe0) out += String.fromCharCode(((c & 31) << 6) | (b[i++] & 63));
    else if (c < 0xf0) out += String.fromCharCode(((c & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63));
    else { var cp = ((b[i++] & 7) << 18) | ((b[i++] & 63) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63); cp -= 0x10000; out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023)); } }
  return out;
}
function b64ToText(str, charset) {
  var by = b64Bytes(str);
  if (charset && String(charset).toLowerCase().indexOf("unicode") >= 0) {
    var o = ""; for (var i = 0; i + 1 < by.length; i += 2) o += String.fromCharCode(by[i] | (by[i + 1] << 8));
    return o;
  }
  return bytesToUtf8(by);
}
function isLrc(s) { return !!s && /\[\d{1,2}:\d{2}/.test(s) && s.length >= 20; }
function normTitle(s) { return String(s || "").toLowerCase().replace(/[^\u4e00-\u9fa5a-z0-9]/g, ""); }
async function kugouLyric(title, artist, durationSec, hash) {
  var kw = [title, artist].filter(Boolean).join(" ").trim();
  if (!kw) return null;
  var r = await axios.get("http://lyrics.kugou.com/search", { params: { ver: 1, man: "yes", client: "pc", keyword: kw, duration: Math.round((Number(durationSec) || 0) * 1000), hash: hash || "" }, timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
  var body = typeof r.data === "string" ? JSON.parse(r.data) : r.data;
  var cands = (body && body.candidates) || [];
  if (!cands.length) return null;
  var want = normTitle(title);
  var pick = cands.filter(function (c) { var s = normTitle(c.song); return s && want && (s.indexOf(want) >= 0 || want.indexOf(s) >= 0); })[0] || cands[0];
  var d = await axios.get("http://lyrics.kugou.com/download", { params: { ver: 1, client: "pc", id: pick.id, accesskey: pick.accesskey, fmt: "lrc" }, timeout: 20000, responseType: "text", transformResponse: [function (x) { return x; }] });
  var db = typeof d.data === "string" ? JSON.parse(d.data) : d.data;
  if (!db || !db.content) return null;
  return b64ToText(db.content, db.charset);
}


async function wyLyricByKeyword(title, artist, durationSec) {
  var kw = [title, artist].filter(Boolean).join(" ").trim();
  if (!kw) return null;
  var wantT = normTitle(title), wantA = normTitle(artist);
  var r = await axios.get("http://music.163.com/api/search/get/web", {
    params: { s: kw, type: 1, offset: 0, limit: 8 }, timeout: 20000,
    headers: { Referer: "https://music.163.com/" }, responseType: "text", transformResponse: [function (d) { return d; }] });
  var body = typeof r.data === "string" ? JSON.parse(r.data) : r.data;
  var songs = (body && body.result && body.result.songs) || [];
  if (!songs.length) return null;
  var want = Number(durationSec) || 0, best = null, bestScore = -1;
  songs.forEach(function (s) {
    var an = (s.artists || []).map(function (x) { return x.name; }).join(",");
    var sc = (normTitle(s.name).indexOf(wantT) >= 0 ? 2 : 0) + (normTitle(an).indexOf(wantA) >= 0 ? 2 : 0) +
      (want && s.duration && Math.abs(s.duration / 1000 - want) <= 10 ? 3 : 0);
    if (sc > bestScore) { bestScore = sc; best = s; }
  });
  if (!best || bestScore < 2) return null;
  var d = await axios.get("https://music.163.com/api/song/lyric", {
    params: { id: String(best.id), lv: 1, kv: 1, tv: -1, csrf_token: "" }, timeout: 20000,
    headers: { Referer: "https://music.163.com/" }, responseType: "text", transformResponse: [function (x) { return x; }] });
  var db = typeof d.data === "string" ? JSON.parse(d.data) : d.data;
  var lrc = ((db || {}).lrc || {}).lyric || "";
  if (!isLrc(lrc)) return null;
  var trans = ((db || {}).trans || {}).lyric || "";
  return { rawLrc: lrc, translation: trans || undefined };
}




function raceLyric(tasks, ms) {
  return new Promise(function (resolve) {
    var left = tasks.length, done = false, reasons = [];
    function ok(r) {
      if (done || !r) return false;
      var l = typeof r === "string" ? r : (r.rawLrc || r.lrc || r.lyric || r.text || "");
      if (!isLrc(l)) return false;
      done = true;
      if (typeof r === "string") resolve({ rawLrc: r, lyric: r });
      else resolve({ rawLrc: l, lyric: l, translation: r.translation || r.trans || undefined });
      return true;
    }
    function fail(name, e) {
      reasons.push(name + ": " + ((e && e.message) || "没词"));
      if (--left <= 0 && !done) { done = true; console.warn("[convert] 歌词都没取到: " + reasons.join(" / ")); resolve(null); }
    }
    if (!tasks.length) { resolve(null); return; }
    tasks.forEach(function (t) {
      setTimeout(function () {
        if (done) return;
        var p;
        try { p = t.run(); } catch (e) { fail(t.name, e); return; }
        Promise.resolve(p).then(function (r) { if (!ok(r)) fail(t.name, new Error("没词")); }, function (e) { fail(t.name, e); });
      }, t.delay || 0);
    });
    setTimeout(function () { if (!done) { done = true; console.warn("[convert] 歌词超时: " + reasons.join(" / ")); resolve(null); } }, ms || 12000);
  });
}



var LXAPI = "https://lxmusicapi.onrender.com";
var LXAPI_HEADERS = { "X-Request-Key": "share-v3" };
async function publicResolve(lxSource, lxId, lxQuality) {
  if (!lxId) return null;
  var r = await axios.get(LXAPI + "/url/" + lxSource + "/" + lxId + "/" + (lxQuality || "128k"),
    { headers: LXAPI_HEADERS, timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
  var body = typeof r.data === "string" ? JSON.parse(r.data) : r.data;
  

  var msg = body && body.msg;
  var code = body && body.code;
  var CODE_MSG = { 1: "禁止批量下载，请规范使用！(临时限流, 稍后再试)", 2: "该歌曲没取到链接", 4: "接口服务器内部错误", 5: "请求过于频繁, 稍后再试", 6: "参数错误" };
  if (body && code !== undefined && Number(code) !== 0) {
    throw new Error("公共接口: " + (msg || CODE_MSG[Number(code)] || ("code " + code)) + " (" + lxSource + ")");
  }
  var ok = !!body && !!body.url && (msg === "success" ||
    !!(body.extra && body.extra.quality && body.extra.quality.result));
  if (!ok) throw new Error("公共接口: " + (msg || "无返回") + " (" + lxSource + ")");
  var q = body.extra && body.extra.quality && body.extra.quality.result;
  return { url: body.url, quality: q };
}
function publicIdOf(musicItem, lxSource) {
  if (lxSource === "kg") return String(musicItem.lxHash || musicItem.id || "");
  if (lxSource === "mg") return String(musicItem.lxCopyrightId || musicItem.lxId || musicItem.id || "");
  return String(musicItem.lxId || musicItem.id || "");
}



if (typeof jsonOf !== "function") { var jsonOf = function (d) { if (typeof d === "string") { try { return JSON.parse(d); } catch (e) { return null; } } return d && typeof d === "object" ? d : null; }; }
function cmHttps(u) { u = String(u || ""); return u.indexOf("http://") === 0 ? "https://" + u.slice(7) : u; }
function cmMapWy(c) {
  var user = c.user || {};
  var item = { id: String(c.commentId || ""), nickName: String(user.nickname || "匿名用户"), avatar: cmHttps(user.avatarUrl), comment: String(c.content || ""), like: Number(c.likedCount || 0), createAt: Number(c.time || 0), location: String((c.ipLocation || {}).location || "") };
  var rs = [];
  (c.beReplied || []).forEach(function (r) { var ru = r.user || {}; rs.push({ id: String(r.beRepliedCommentId || ""), nickName: String(ru.nickname || ""), avatar: cmHttps(ru.avatarUrl), comment: String(r.content || ""), like: Number(r.likedCount || 0), createAt: Number(r.time || 0) }); });
  if (rs.length) item.replies = rs;
  return item;
}
function cmMapQQ(c) {
  var text = String(c.rootcommentcontent || c.commentcontent || "").replace(/\[em\][^[]*\[\/em\]/g, "").trim();
  return { id: String(c.commentid || ""), nickName: String(c.nick || "匿名用户"), avatar: cmHttps(c.avatarurl), comment: text, like: Number(c.praisenum || 0), createAt: Number(c.time || 0), location: "" };
}
async function cmWyComments(id, page, size) {
  var offset = (page - 1) * size;
  var r = await axios.get("https://music.163.com/api/v1/resource/comments/R_SO_4_" + encodeURIComponent(id), { params: { limit: size, offset: offset }, headers: { Referer: "https://music.163.com/" }, timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
  var d = jsonOf(r.data) || {};
  var data = [];
  if (page === 1) (d.hotComments || []).forEach(function (c) { var x = cmMapWy(c); if (x.comment) data.push(x); });
  (d.comments || []).forEach(function (c) { var x = cmMapWy(c); if (x.comment) data.push(x); });
  var total = Number(d.total || 0);
  return { isEnd: !d.more || offset + size >= total, data: data, total: total };
}
async function cmQQSongId(item) {
  if (item && item.txSongIdNum) return Number(item.txSongIdNum);
  var mid = String((item && (item.id || item.lxId)) || "");
  if (!mid) return 0;
  var r = await axios.get("https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg", { params: { songmid: mid, format: "json" }, headers: { Referer: "https://y.qq.com/" }, timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
  var d = jsonOf(r.data) || {};
  var s = (d.data || [])[0] || {};
  return Number(s.id || 0);
}
async function cmQQComments(item, page, size) {
  var sid = await cmQQSongId(item);
  if (!sid) return { isEnd: true, data: [], total: 0 };
  var r = await axios.get("https://c.y.qq.com/base/fcgi-bin/fcg_global_comment_h5.fcg", { params: { g_tk: 5381, format: "json", hostuin: 0, biztype: 1, topid: sid, cmd: 8, pagenum: page - 1, pagesize: size, reqtype: 2 }, headers: { Referer: "https://y.qq.com/" }, timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
  var d = jsonOf(r.data) || {};
  var data = [];
  if (page === 1) (((d.hot_comment || {}).commentlist) || []).forEach(function (c) { var x = cmMapQQ(c); if (x.comment) data.push(x); });
  (((d.comment || {}).commentlist) || []).forEach(function (c) { var x = cmMapQQ(c); if (x.comment) data.push(x); });
  var total = Number((d.comment || {}).commenttotal || 0);
  return { isEnd: total ? page * size >= total : data.length < size, data: data, total: total };
}
async function cmWyIdByKeyword(title, artist, duration) {
  var kw = [title, artist].filter(Boolean).join(" ").trim();
  if (!kw) return "";
  var wantT = normTitle(title), wantA = normTitle(artist);
  var r = await axios.get("https://music.163.com/api/v1/search/get", { params: { s: kw, type: 1, offset: 0, limit: 8 }, headers: { Referer: "https://music.163.com/" }, timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
  var d = jsonOf(r.data) || {};
  var songs = (((d.result || {}).songs) || []);
  if (!songs.length) return "";
  var want = Number(duration) || 0, best = null, bestScore = -1;
  songs.forEach(function (s) {
    var an = (s.artists || []).map(function (x) { return x.name; }).join(",");
    var gt = normTitle(s.name), ga = normTitle(an);
    

    var tOK = gt === wantT, aOK = !!wantA && (ga.indexOf(wantA) >= 0 || wantA.indexOf(ga) >= 0),
      dOK = !!want && !!s.duration && Math.abs(s.duration / 1000 - want) <= 6;
    if (!tOK || (!aOK && !dOK)) return;
    var sc = (tOK ? 4 : 0) + (aOK ? 3 : 0) + (dOK ? 2 : 0);
    if (sc > bestScore) { bestScore = sc; best = s; }
  });
  return best && bestScore >= 6 ? String(best.id) : "";
}


async function cmQQIdByKeyword(title, artist, duration) {
  var kw = [title, artist].filter(Boolean).join(" ").trim();
  if (!kw) return null;
  var wantT = normTitle(title), wantA = normTitle(artist);
  var r = await axios.get("https://c.y.qq.com/soso/fcgi-bin/search_cp", { params: { format: "json", p: 1, n: 10, w: kw, remoteplace: "txt.yqq.song" }, headers: { Referer: "https://y.qq.com/" }, timeout: 15000, responseType: "text", transformResponse: [function (d) { return d; }] });
  var d = jsonOf(r.data) || {};
  var list = ((((d.data || {}).song || {}).list) || []);
  if (!list.length) return null;
  var want = Number(duration) || 0, best = null, bestScore = -1;
  list.forEach(function (s) {
    var an = (s.singer || []).map(function (x) { return x.name; }).join(",");
    var gt = normTitle(s.songname), ga = normTitle(an);
    

    var tOK = gt === wantT, aOK = !!wantA && (ga.indexOf(wantA) >= 0 || wantA.indexOf(ga) >= 0),
      dOK = !!want && !!s.interval && Math.abs(Number(s.interval) - want) <= 6;
    if (!tOK || (!aOK && !dOK)) return;
    var sc = (tOK ? 4 : 0) + (aOK ? 3 : 0) + (dOK ? 2 : 0);
    if (sc > bestScore) { bestScore = sc; best = s; }
  });
  if (!best || bestScore < 6) return null;
  var mid = String(best.songmid || best.mid || "");
  if (!mid) return null;
  return { mid: mid, num: Number(best.songid || 0) };
}
async function commentsOf(src, item, page) {
  var p = Math.max(1, parseInt(page, 10) || 1), size = 20;
  var empty = { isEnd: true, data: [], total: 0 };
  item = item || {};
  if (src === "tx") { try { return await cmQQComments(item, p, size); } catch (e) { console.warn("[convert] QQ 评论失败:", e && e.message); return empty; } }
  var id = "";
  if (src === "wy") id = String(item.id || item.lxId || "");
  if (!id) { try { id = await cmWyIdByKeyword(item.title, item.artist, item.duration); } catch (e) { id = ""; } }
  if (id) {
    try { var wy = await cmWyComments(id, p, size); if (wy && wy.data && wy.data.length) return wy; } catch (e) { console.warn("[convert] 网易云评论失败:", e && e.message); }
  }
  

  try {
    var qq = await cmQQIdByKeyword(item.title, item.artist, item.duration);
    if (qq) return await cmQQComments({ id: qq.mid, txSongIdNum: qq.num }, p, size);
  } catch (e) { console.warn("[convert] QQ 评论兜底失败:", e && e.message); }
  return empty;
}



function imFirstUrl(text) { var m = /https?:\/\/[^\s"<>]+/i.exec(String(text || "")); return m ? m[0] : ""; }
function imSrcLabel(s) { return ({ wy: "网易云", tx: "QQ音乐", kw: "酷我", kg: "酷狗", mg: "咪咕" })[s] || s || "未知平台"; }
function imCleanUrl(s) { return String(s || "").trim().replace(/&amp;/g, "&").replace(/[),，。；;]+$/, ""); }
function imParseSongLink(input) {
  var s = imCleanUrl(input);
  var m;
  if ((m = /^(wy|tx|kw|kg|mg)\|(.+)$/.exec(s))) return { source: m[1], id: m[2] };
  

  if (/^\d{4,12}$/.test(s)) return { source: "wy", id: s };
  if (/163cn\.tv|music\.163\.com|y\.music\.163/i.test(s)) {
    m = /song(?:Detail)?[^\d]{0,16}(\d+)/i.exec(s) || /[?&#](?:id|songid)=(\d+)/i.exec(s);
    if (m) return { source: "wy", id: m[1] };
  }
  if (/y\.qq\.com|qqmusic\.com|i\.y\.qq\.com/i.test(s)) {
    m = /songDetail\/([0-9A-Za-z]{6,24})/i.exec(s) || /[?&]songmid=([0-9A-Za-z]{6,24})/i.exec(s) || /\/song\/([0-9A-Za-z]{6,24})/i.exec(s);
    if (m) return { source: "tx", id: m[1] };
  }
  if (/kuwo\.cn/i.test(s)) {
    m = /(?:play_detail|yinyue|play)\/(\d{4,})/i.exec(s) || /[?&#](?:musicId|rid|mid|id)=(\d{4,})/i.exec(s);
    if (m) return { source: "kw", id: m[1] };
  }
  if (/kugou\.com|kglink/i.test(s)) {
    m = /[?&#]hash=([0-9A-Fa-f]{32})/i.exec(s) || /\/song\/([0-9A-Fa-f]{32})/i.exec(s);
    if (m) return { source: "kg", id: m[1] };
  }
  if (/migu\.cn|music\.migu/i.test(s)) { m = /(\d{5,})/.exec(s); if (m) return { source: "mg", id: m[1] }; }
  return null;
}
function imParseSheetLink(input) {
  var s = imCleanUrl(input);
  var m;
  

  if (/^\d{5,14}$/.test(s)) return { source: "", id: s };
  if (/163cn\.tv|163\.com|y\.music\.163/i.test(s)) {
    m = /playlist[^\d]{0,16}(\d{5,})/i.exec(s) || /[?&#](?:id|playlistid)=([0-9]{5,})/i.exec(s);
    if (m) return { source: "wy", id: m[1] };
  }
  if (/qq\.com|qqmusic/i.test(s)) {
    m = /playlist\/(\d{5,})/i.exec(s) || /playlist\.html[^"\s]*[?&]id=(\d{5,})/i.exec(s) || /(?:disstid|dissid|songlistid)=([0-9]{5,})/i.exec(s) || /taoge[^\d]{0,16}(\d{5,})/i.exec(s);
    if (m) return { source: "tx", id: m[1] };
  }
  if (/kugou\.com/i.test(s)) {
    m = /special\/single\/(\d{5,})/i.exec(s) || /[?&#](?:specialid|playlistid|plid)=(\d{5,})/i.exec(s);
    if (m) return { source: "kg", id: m[1] };
  }
  if (/kuwo\.cn/i.test(s)) {
    m = /playlist_detail\/(\d{5,})/i.exec(s) || /\/playlist\/(\d{5,})/i.exec(s) || /[?&#](?:id|pid|playlistid)=([0-9]{5,})/i.exec(s);
    if (m) return { source: "kw", id: m[1] };
  }
  if (/migu\.cn/i.test(s)) {
    m = /\/playlist\/(\d{5,})/i.exec(s) || /[?&#](?:playlistid|id)=([0-9]{5,})/i.exec(s);
    if (m) return { source: "mg", id: m[1] };
  }
  return null;
}


async function imExpandShare(u, kind) {
  u = imFirstUrl(u) || imCleanUrl(u);
  if (!/^https?:\/\//i.test(u)) return null;
  try {
    var r = await axios.get(u, {
      headers: { Referer: u.split("#")[0], "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.0 Mobile/15E148 Safari/604.1" },
      timeout: 12000, maxRedirects: 6, responseType: "text", transformResponse: [function (d) { return d; }], validateStatus: function () { return true; }
    });
    var finalUrl = String((r && r.request && r.request.responseURL) || (r && r.config && r.config.url) || u);
    var html = typeof (r && r.data) === "string" ? r.data.slice(0, 400000) : "";
    var p = kind === "sheet" ? imParseSheetLink(finalUrl) : imParseSongLink(finalUrl);
    if (p && p.id) return p;
    var m;
    if (/kugou/i.test(finalUrl) || /kugou/i.test(u)) {
      if (kind === "sheet") { m = /specialid[^0-9]{1,16}(\d{5,})/i.exec(html) || /special\/single\/(\d{5,})/i.exec(html); if (m) return { source: "kg", id: m[1] }; }
      m = /[?&#]hash=([0-9A-Fa-f]{32})/i.exec(finalUrl) || /(?:hash|FileHash)[^0-9A-Fa-f]{1,12}([0-9A-Fa-f]{32})/i.exec(html);
      if (m) return { source: "kg", id: m[1] };
    }
    if (/qq\.com|qqmusic/i.test(finalUrl) || /qq\.com/i.test(u)) {
      if (kind === "sheet") { m = /(?:disstid|dissid)[^0-9]{1,16}(\d{5,})/i.exec(html) || /playlist\/(\d{5,})/i.exec(html); if (m) return { source: "tx", id: m[1] }; }
      m = /songmid[^0-9A-Za-z]{1,16}([0-9A-Za-z]{8,24})/i.exec(html); if (m) return { source: "tx", id: m[1] };
    }
    if (/kuwo/i.test(finalUrl) || /kuwo/i.test(u)) {
      if (kind === "sheet") { m = /playlistId[^0-9]{1,16}(\d{5,})/i.exec(html) || /playlist_detail\/(\d{5,})/i.exec(html); if (m) return { source: "kw", id: m[1] }; }
      m = /musicId[^0-9]{1,16}(\d{4,})/i.exec(html) || /rid[^0-9]{1,12}(\d{5,})/i.exec(html); if (m) return { source: "kw", id: m[1] };
    }
    if (/163\.com|163cn/i.test(finalUrl) || /163/i.test(u)) {
      if (kind === "sheet") { m = /playlist[^0-9]{0,16}(\d{5,})/i.exec(html); if (m) return { source: "wy", id: m[1] }; }
      m = /songs?[^0-9]{0,16}(\d{4,})/i.exec(html); if (m) return { source: "wy", id: m[1] };
    }
    var urls = html.match(/https?:\/\/[^\s"<>]+/g) || [];
    for (var i = 0; i < urls.length && i < 20; i++) {
      var q = kind === "sheet" ? imParseSheetLink(urls[i]) : imParseSongLink(urls[i]);
      if (q && q.id) return q;
    }
  } catch (e) { console.warn("[convert] 短链展开失败:", e && e.message); }
  return null;
}
async function imResolveLink(input, kind) {
  var p = kind === "sheet" ? imParseSheetLink(input) : imParseSongLink(input);
  if (p && p.id) return p;
  return imExpandShare(input, kind);
}
async function imDetailWy(id) {
  var r = await axios.get("https://music.163.com/api/v1/song/detail", { params: { ids: "[" + id + "]" }, headers: { Referer: "https://music.163.com/" }, timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
  var s = ((jsonOf(r.data) || {}).songs || [])[0];
  if (!s) throw new Error("网易云没有这首歌");
  var ar = s.artists || s.ar || [], al = s.album || s.al || {};
  return { id: String(s.id), lxId: String(s.id), title: s.name || "", artist: ar.map(function (a) { return a.name; }).join(" / "), album: al.name || "", artwork: al.picUrl || al.picStr || "", duration: Math.round((s.duration || s.dt || 0) / 1000) };
}
async function imDetailTx(id) {
  var r = await axios.get("https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg", { params: { songmid: id, format: "json" }, headers: { Referer: "https://y.qq.com/" }, timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
  var s = ((jsonOf(r.data) || {}).data || [])[0];
  if (!s) throw new Error("QQ 没有这首歌");
  var am = (s.album || {}).mid || "";
  return { id: String(s.mid || s.songmid || id), lxId: String(s.mid || s.songmid || id), title: s.name || s.title || "", artist: (s.singer || []).map(function (a) { return a.name; }).join(" / "), album: (s.album || {}).name || "", artwork: am ? "https://y.gtimg.cn/music/photo_new/T002R300x300M000" + am + ".jpg" : "", duration: Number(s.interval || 0), txSongIdNum: Number(s.id || 0), txAlbumMid: am };
}
async function imDetailKw(id) {
  

  var s = null;
  for (var attempt = 0; attempt < 6 && !s; attempt++) {
    var r = await axios.get("http://m.kuwo.cn/newh5/singles/songinfoandlrc", { params: { musicId: id }, headers: { Referer: "http://m.kuwo.cn/", "User-Agent": "Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36" }, timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
    var dd = (jsonOf(r.data) || {}).data || {};
    if (dd.songinfo && dd.songinfo.songName) s = dd.songinfo;
    else if (dd.simpl && dd.simpl.musiclist && dd.simpl.musiclist[0] && dd.simpl.musiclist[0].name) s = dd.simpl.musiclist[0];
    if (!s) await new Promise(function (ok) { setTimeout(ok, 260); });
  }
  if (!s) {
    

    var pr = await axios.get("http://m.kuwo.cn/newh5app/play_detail/" + encodeURIComponent(id), { headers: { Referer: "http://m.kuwo.cn/", "User-Agent": "Mozilla/5.0 (Linux; Android 11) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36" }, timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
    var h = String(pr.data || "");
    var kws = /name="keywords"\s+content="([^"]+)"/i.exec(h);
    var nm = /itemprop="name"\s+content="([^"]+)"/i.exec(h);
    var im = /itemprop="image"\s+content="([^"]+)"/i.exec(h);
    var title = "", artist = "";
    if (kws) { var ps = kws[1].split(","); title = (ps[0] || "").trim(); artist = (ps[1] || "").trim(); }
    if (!title && nm) { var t2 = nm[1].replace(/高音质.*$/, ""); var di = t2.indexOf("-"); if (di > 0) { artist = t2.slice(0, di); title = t2.slice(di + 1); } else title = t2; }
    if (title) s = { songName: title, artist: artist, albumpic: im ? im[1] : "", duration: 0 };
  }
  if (!s) throw new Error("酷我没有这首歌(接口临时抽风, 稍后再试)");
  return { id: String(id), lxId: String(id), title: s.songName || s.name || "", artist: s.artist || "", album: s.album || "", artwork: s.albumpic || s.pic || "", duration: Number(s.duration || 0) };
}
async function imDetailKg(id) {
  var r = await axios.get("http://m.kugou.com/app/i/getSongInfo.php", { params: { cmd: "playInfo", hash: id }, headers: { Referer: "http://m.kugou.com/" }, timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
  var s = jsonOf(r.data) || {};
  if (!s.songName) throw new Error("酷狗没有这首歌");
  return { id: String(id), lxId: String(id), lxHash: String(id), title: s.songName || "", artist: s.author_name || "", album: s.album_name || "", artwork: s.img || "", duration: Math.round(Number(s.timeLength) || 0) };
}
async function importItemShared(urlLike, fallbackSrc, expectSrc) {
  var raw = String(urlLike || "").trim();
  

  var p = (expectSrc && /^\d{4,}$/.test(raw)) ? { source: expectSrc, id: raw } : await imResolveLink(urlLike, "song");
  if (!p && fallbackSrc && raw && !/^https?:/i.test(raw)) p = { source: fallbackSrc, id: raw };
  if (!p || !p.id) throw new Error("识别不出歌曲链接：请粘贴网易云 / QQ音乐 / 酷狗 / 酷我的单曲分享链接，或直接粘贴 平台|歌曲ID");
  

  if (expectSrc && p.source !== expectSrc) throw new Error("这是" + imSrcLabel(p.source) + "的单曲链接，请改用「" + imSrcLabel(expectSrc) + "」插件导入");
  var src = p.source, id = p.id, it;
  if (src === "wy") it = await imDetailWy(id);
  else if (src === "tx") it = await imDetailTx(id);
  else if (src === "kw") it = await imDetailKw(id);
  else if (src === "kg") it = await imDetailKg(id);
  else throw new Error("暂不支持导入 " + imSrcLabel(src) + " 单曲链接");
  it.source = src; it.lxSource = src;
  return it;
}



var NP = {};
NP["kw"] = (function () {
var SRC = "kw";
var SRC_ID_TYPE = "songmid";
var PLUGIN = {"platform":"神·综合音源","version":"1.0.0"};


var NATIVE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
function hdr(x) { var o = { "User-Agent": NATIVE_UA, "accept-encoding": "identity" }; if (x) { for (var k in x) o[k] = x[k]; } return o; }
function jsonOf(d) {
  if (d && typeof d === "object") return d;
  var s = String(d == null ? "" : d).trim();
  if (!s) return null;
  var m = s.match(/^[A-Za-z0-9_$.]+\(([\s\S]*)\)\s*;?\s*$/);
  if (m) s = m[1];
  try { return JSON.parse(s); } catch (e) { return null; }
}
function txt(s) {
  return String(s == null ? "" : s)
    .replace(/<em>|<\/em>|<br\/>|<br>/g, "")
    .replace(/&#(\d+);/g, function (m2, d) { return String.fromCharCode(+d); })
    .replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}
function secs(v) {
  v = Number(v) || 0;
  return v > 3000 ? Math.round(v / 1000) : Math.round(v);
}
function decMusic(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title); o.artist = txt(o.artist); o.album = txt(o.album);
  o.duration = secs(o.duration || 0);
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId;
  o.lxIdType = SRC_ID_TYPE;
  return o;
}


function tidyList(list, artistName) {
  var seen = {}, out = [];
  (list || []).forEach(function (it) {
    if (!it) return;
    var id = String(it.lxId || it.id || it.songmid || it.hash || it.copyrightId || "");
    var tt = String(it.title || it.name || "");
    if (!id || !tt) return;
    var d = Number(it.duration) || 0;
    if (d > 0 && d < 20 && /铃声|彩铃|片段|试听|demo/i.test(tt)) return;
    if (seen[id]) return;
    seen[id] = 1;
    out.push(it);
  });
  var an = String(artistName || "").trim();
  if (an && out.length >= 5) {
    var hit = 0;
    out.forEach(function (x) { if (String(x.artist || "").indexOf(an) >= 0) hit++; });
    

    if (hit / out.length >= 0.6) {
      var kept = out.filter(function (x) { return String(x.artist || "").indexOf(an) >= 0; });
      if (kept.length >= 3) out = kept;
    }
  }
  return out;
}
function decSheet(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title); o.artist = txt(o.artist); o.description = txt(o.description);
  o.coverImg = o.coverImg || o.artwork || "";
  o.artwork = o.artwork || o.coverImg || "";
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId;
  return o;
}


function decArtist(o) {
  o.platform = PLUGIN.platform;
  o.name = txt(o.name || o.title);
  o.avatar = o.avatar || o.artwork || "";
  o.description = txt(o.description || "");
  if (o.fans === undefined) o.fans = 0;
  if (o.worksNum === undefined) o.worksNum = 0;
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId; o.lxIdType = SRC_ID_TYPE;
  return o;
}


function decAlbum(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title || o.name);
  o.artist = txt(o.artist);
  o.description = txt(o.description || "");
  o.artwork = o.artwork || o.coverImg || "";
  o.coverImg = o.coverImg || o.artwork || "";
  if (o.worksNum === undefined) o.worksNum = 0;
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId; o.lxIdType = SRC_ID_TYPE;
  return o;
}


function sameName(a, b) {
  function n(s) {
    return String(s == null ? "" : s).toLowerCase()
      .replace(/[\[(\u3010][^\])\u3011]*[\])\u3011]/g, "")
      .replace(/[\s\u3000]+/g, "").replace(/[·・.,，、'"]/g, "");
  }
  var x = n(a), y = n(b);
  if (!x || !y) return false;
  return x === y || x.indexOf(y) >= 0 || y.indexOf(x) >= 0;
}


var SHEET_CACHE = {};
function cacheGet(k) { var c = SHEET_CACHE[k]; return (c && Date.now() - c.t < 300000) ? c.d : null; }
function cacheSet(k, d) { SHEET_CACHE[k] = { t: Date.now(), d: d }; return d; }
function slicePage(all, page, limit) {
  all = all || [];
  page = Math.max(1, page || 1); limit = limit || 30;
  var start = (page - 1) * limit;
  return { data: all.slice(start, start + limit), isEnd: start + limit >= all.length };
}
function numId(s, min) {
  var m = String(s || "").replace(/[^\d]/g, " ").match(new RegExp("\\d{" + (min || 6) + ",}"));
  return m ? m[0] : null;
}


function kwArt(x) {
  var p = x.albumpic || x.pic || x.cover;
  if (typeof p === "string" && /^https?:/.test(p)) return p.replace(/(albumcover|starheads|artist_head_pic|mp3headphone|artist)\/\d+\//, "$1/500/");
  var sh = x.web_albumpic_short;
  if (typeof sh === "string" && sh.indexOf("/") > 0) return "https://img4.kuwo.cn/star/albumcover/500" + sh.slice(sh.indexOf("/"));
  return undefined;
}
async function kwGet(url, params) {
  var r = await axios.get(url, { params: params, headers: hdr({ Referer: "http://www.kuwo.cn/" }), timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
  var b = jsonOf(r.data);
  return Array.isArray(b) ? (b[0] || {}) : (b || {});
}
async function kwSheetPage(pid, page, rn) {
  return await kwGet("http://nplserver.kuwo.cn/pl.svc", { op: "getlistinfo", pid: pid, pn: (page || 1) - 1, rn: rn, encode: "utf8", keyset: "pl2012", vipver: "MUSIC_9.1.1.2_BCS2", newver: 1 });
}
async function nativeSearch(query, page, limit) {
  var body = await kwGet("http://search.kuwo.cn/r.s", { client: "kt", all: query, pn: page - 1, rn: limit, uid: "794762570", ver: "kwplayer_ar_9.2.2.1", vipver: "1", show_copyright_off: "1", newver: "1", ft: "music", cluster: "0", strategy: "2012", encoding: "utf8", rformat: "json", vermerge: "1", mobi: "1", issubtitle: "1" });
  var data = [];
  (body.abslist || []).forEach(function (it) {
    var id = String(it.DC_TARGETID || String(it.MUSICRID || "").replace(/^MUSIC_/, ""));
    if (!/^\d+$/.test(id)) return;
    data.push(decMusic({
      id: id, lxId: id,
      title: txt(it.SONGNAME || it.NAME),
      artist: String(it.ARTIST || "").replace(/&$/, "").split("&&").join(" / "),
      album: it.ALBUM || "",
      artwork: kwArt(it),
      duration: parseInt(it.DURATION, 10) || 0
    }));
  });
  if (!data.length) return { isEnd: true, data: [] };
  var total = parseInt(body.TOTAL, 10) || 0;
  return { isEnd: total ? page * limit >= total : data.length < limit, data: data };
}
async function nativeSheetSearch(query, page, limit) {
  var body = await kwGet("http://search.kuwo.cn/r.s", { client: "kt", all: query, pn: page - 1, rn: limit, ft: "playlist", cluster: "0", strategy: "2012", encoding: "utf8", rformat: "json", vermerge: "1", mobi: "1", newver: "1" });
  var data = [];
  (body.abslist || []).forEach(function (it) {
    var pid = String(it.playlistid || it.DC_TARGETID || "");
    if (!/^\d+$/.test(pid)) return;
    var cover = String(it.hts_pic || it.pic || "");
    data.push(decSheet({
      id: pid, lxId: pid, title: txt(it.name), artist: txt(it.nickname),
      description: txt(it.intro), worksNum: parseInt(it.songnum, 10) || 0,
      coverImg: cover, artwork: cover
    }));
  });
  return { isEnd: data.length === 0 || page * limit >= (parseInt(body.TOTAL, 10) || 0), data: data };
}
async function nativeArtistSearch(query, page, limit) {
  var body = await kwGet("http://search.kuwo.cn/r.s", { client: "kt", all: query, pn: page - 1, rn: limit, ft: "artist", encoding: "utf8", rformat: "json", vermerge: "1", mobi: "1", vipver: "1", newver: "1" });
  var data = [];
  (body.abslist || []).forEach(function (it) {
    var id = String(it.ARTISTID || it.DC_TARGETID || "");
    if (!/^\d+$/.test(id)) return;
    var pic = String(it.PICPATH || "");
    data.push(decArtist({
      id: id, lxId: id, name: it.ARTIST,
      avatar: pic ? "http://img1.kuwo.cn/star/starheads/500" + pic.replace(/^\d+\//, "/") : "",
      worksNum: parseInt(it.SONGNUM, 10) || 0,
      albumSize: parseInt(it.ALBUMNUM, 10) || 0,
      description: it.desc
    }));
  });
  if (!data.length) return { isEnd: true, data: [] };
  var total = parseInt(body.TOTAL, 10) || 0;
  return { isEnd: total ? page * limit >= total : data.length < limit, data: data };
}
async function nativeArtistWorks(artist, page, limit) {
  var name = String((artist && (artist.name || artist.title)) || "").trim();
  if (!name) throw new Error("酷我: 缺少歌手名, 无法列出作品");
  var uid = String((artist && (artist.lxId || artist.id)) || "");
  var body = await kwGet("http://search.kuwo.cn/r.s", { client: "kt", all: name, artist: name, ft: "music", pn: page - 1, rn: limit, uid: "794762570", ver: "kwplayer_ar_9.2.2.1", vipver: "1", show_copyright_off: "1", newver: "1", cluster: "0", strategy: "2012", encoding: "utf8", rformat: "json", vermerge: "1", mobi: "1", issubtitle: "1" });
  var data = [];
  (body.abslist || []).forEach(function (it) {
    

    if (uid && it.ARTISTID && String(it.ARTISTID) !== uid) return;
    if (uid && !it.ARTISTID && name) {
      var arts = String(it.ARTIST || "").replace(/&$/, "").split("&&");
      if (arts.indexOf(name) < 0) return;
    }
    var id = String(it.DC_TARGETID || String(it.MUSICRID || "").replace(/^MUSIC_/, ""));
    if (!/^\d+$/.test(id)) return;
    data.push(decMusic({
      id: id, lxId: id, title: it.SONGNAME || it.NAME,
      artist: String(it.ARTIST || "").replace(/&$/, "").split("&&").join(" / "),
      album: it.ALBUM || "", albumId: it.ALBUMID ? String(it.ALBUMID) : "",
      artwork: kwArt(it), duration: parseInt(it.DURATION, 10) || 0
    }));
  });
  if (!data.length) return { isEnd: true, data: [] };
  var total = parseInt(body.TOTAL, 10) || 0;
  return { isEnd: total ? page * limit >= total : data.length < limit, data: data };
}
async function nativeArtistAlbums(artist, page, limit) {
  

  var uid = String((artist && (artist.lxId || artist.id)) || "");
  var name = String((artist && (artist.name || artist.title)) || "").trim();
  if (!uid && !name) throw new Error("酷我: 缺少歌手 id/名字");
  var rn = limit || 30; page = page || 1;
  var body = await kwGet("http://search.kuwo.cn/r.s", { all: name, ft: "album", client: "kt", cluster: "0", strategy: "2012", encoding: "utf8", rformat: "json", vermerge: "0", mobi: "1", pn: page - 1, rn: rn, vipver: "1" });
  var data = [];
  (body.albumlist || []).forEach(function (it) {
    var aid = String(it.artistid || "");
    

    if (uid && aid && aid !== uid) return;
    if (!uid && name && String(it.artist || "").indexOf(name) < 0) return;
    var id = String(it.albumid || it.id || "");
    if (!id) return;
    var pic = it.hts_img || (it.pic ? "https://img2.kuwo.cn/star/albumcover/500" + String(it.pic).replace(/^\d+\//, "/") : "");
    data.push(decAlbum({ id: id, lxId: id, title: it.name || it.title, artist: it.artist, artwork: pic, description: it.info, worksNum: parseInt(it.musiccnt, 10) || 0, date: it.pub || "" }));
  });
  return { isEnd: data.length < rn, data: data };
}
async function nativeAlbumSearch(query, page, limit) {
  

  var body = await kwGet("http://search.kuwo.cn/r.s", { all: query, ft: "album", client: "kt", cluster: "0", strategy: "2012", encoding: "utf8", rformat: "json", vermerge: "0", mobi: "1", vipver: "1", pn: page - 1, rn: limit });
  var data = [];
  (body.albumlist || []).forEach(function (it) {
    var id = String(it.albumid || it.id || "");
    if (!id) return;
    var pic = it.hts_img || (it.pic ? "https://img2.kuwo.cn/star/albumcover/500" + String(it.pic).replace(/^\d+\//, "/") : "");
    data.push(decAlbum({
      id: id, lxId: id, title: it.name, artist: it.artist,
      artwork: pic, description: it.info, worksNum: parseInt(it.musiccnt, 10) || 0, date: it.pub || ""
    }));
  });
  if (!data.length) return { isEnd: true, data: [] };
  return { isEnd: data.length < limit, data: data };
}
async function nativeAlbumInfo(album, page, limit) {
  

  var sid = String((album && (album.lxId || album.id)) || "");
  var title = String((album && (album.title || album.name)) || "").trim();
  var artist = String((album && album.artist) || "").trim();
  if (!sid || sid === "0") {
    

    var sb = await kwGet("http://search.kuwo.cn/r.s", { all: title, ft: "album", client: "kt", cluster: "0", strategy: "2012", encoding: "utf8", rformat: "json", vermerge: "0", mobi: "1", pn: 0, rn: 30, vipver: "1" });
    var picked = (sb.albumlist || []).filter(function (x) {
      return !artist || String(x.artist || "").indexOf(artist) >= 0 || String(x.fartist || "").indexOf(artist) >= 0;
    })[0];
    if (picked) sid = String(picked.albumid || picked.id || "");
  }
  if (!sid || sid === "0") throw new Error("酷我: 找不到这张专辑的真实 id, 无法列出曲目");
  var all = cacheGet("kwa" + sid);
  if (!all) {
    all = [];
    var seen = {};
    for (var p = 1; p <= 4; p++) {
      var body = await kwGet("http://search.kuwo.cn/r.s", { client: "kt", all: title, ft: "music", pn: p - 1, rn: 100, uid: "794762570", vipver: "1", show_copyright_off: "1", newver: "1", cluster: "0", strategy: "2012", encoding: "utf8", rformat: "json", vermerge: "1", mobi: "1" });
      var list = body.abslist || [];
      var got = 0;
      list.forEach(function (it) {
        var aid = String(it.ALBUMID || "");
        if (aid !== sid) return; 

        var id = String(it.DC_TARGETID || String(it.MUSICRID || "").replace(/^MUSIC_/, ""));
        if (!/^\d+$/.test(id) || seen[id]) return;
        seen[id] = 1; got++;
        all.push(decMusic({
          id: id, lxId: id, title: it.SONGNAME || it.NAME,
          artist: String(it.ARTIST || "").replace(/&$/, "").split("&&").join(" / "),
          album: it.ALBUM || title, albumId: sid,
          artwork: kwArt(it), duration: parseInt(it.DURATION, 10) || 0
        }));
      });
      if (!got || list.length < 100) break;
    }
    if (!all.length) throw new Error("酷我: 没取到这张专辑的曲目(专辑 id=" + sid + " 下没有可播放条目)");
    cacheSet("kwa" + sid, all);
  }
  var pg = slicePage(all, page, limit || 50);
  return { musicList: pg.data, isEnd: pg.isEnd, albumItem: Object.assign({}, album, { worksNum: all.length }) };
}
async function nativeLyric(musicItem) {
  var pid = String(musicItem.lxId || musicItem.id);
  var urls = ["http://kuwo.cn/openapi/v1/www/lyric/getlyric", "http://m.kuwo.cn/newh5/singles/songinfoandlrc"];
  for (var i = 0; i < urls.length; i++) {
    try {
      var b = await kwGet(urls[i], { musicId: pid, httpsStatus: 1, httpStatus: 1 });
      var kl = (b.data && b.data.lrclist) || (b.musicDto && b.musicDto.lrcList) || [];
      var lrc = kl.map(function (l) {
        var t = parseFloat(l.time) || 0, m = Math.floor(t / 60), s = t - m * 60;
        return "[" + (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s.toFixed(2) + "]" + (l.lineLyric || "");
      }).join("\n");
      if (isLrc(lrc)) return lrc;
    } catch (e) { console.warn("[convert] 酷我歌词:", e && e.message); }
  }
  return null;
}
async function nativeResolve(musicItem, quality) {
  var rid = String(musicItem.lxId || musicItem.id);
  var ladder = quality === "low" ? ["128k"] : ["320k", "128k"];
  var lastErr = null;
  for (var i = 0; i < ladder.length; i++) {
    try {
      var b = await kwGet("http://mobi.kuwo.cn/mobi.s", { f: "web", type: "convert_url_with_sign", rid: rid, bitrate: ladder[i], format: "mp3", prod: "kwplayer_ar_9.2.6.0", corp: "kuwo", source: "kwplayer_ar_9.2.6.0", vipver: "9.2.6.0" });
      var u = b.data && b.data.url;
      if (u) {
        
        var gotDur = Math.round(Number(b.data && b.data.duration) || 0);
        var wantDur = Number(musicItem.duration) || 0;
        var isClip = (Number(b.data && b.data.bitrate) <= 1) || (gotDur > 0 && wantDur >= 45 && gotDur < wantDur * 0.8);
        if (!isClip) return { url: u, quality: ladder[i] === "128k" ? "low" : "standard", duration: gotDur || undefined };
        lastErr = new Error("酷我: 只返回 " + (gotDur || 11) + "s 试听片段(会员曲)");
      } else {
        lastErr = new Error("酷我: " + (txt(b.MSG || b.msg) || "无返回地址") + (b.code !== undefined ? " (code " + b.code + ")" : ""));
      }
      if (ladder[i] === "128k") break;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("酷我取链失败");
}
async function nativeBoardList() {
  var body = await kwGet("http://wapi.kuwo.cn/api/pc/bang/list", {});
  var groups = (body.child || []).map(function (g) {
    return {
      title: txt(g.name || g.disname || "榜单"),
      data: (g.child || []).map(function (x) {
        var pic = x.pic2 || x.pic5 || x.pic;
        return { id: String(x.sourceid), platform: PLUGIN.platform, source: SRC, title: txt(x.name || x.disname || ""), artwork: pic, coverImg: pic, description: txt(x.intro || ""), playCount: parseInt(x.listen, 10) || undefined };
      })
    };
  }).filter(function (g) { return g.data.length; });
  if (!groups.length) throw new Error("酷我榜单列表为空");
  return groups;
}
async function nativeBoardSongs(board, page, limit) {
  var rn = limit || 80; page = page || 1;
  var body = await kwGet("http://kbangserver.kuwo.cn/ksong.s", { from: "pc", fmt: "json", pn: page - 1, rn: rn, type: "bang", data: "content", id: board.id, show_copyright_off: 0, pcmp4: 1, isbang: 1, userid: 0, httpStatus: 1 });
  var list = (body.musiclist || []).map(function (x) {
    return decMusic({ id: String(x.id), lxId: String(x.id), title: x.name, artist: String(x.artist || "").split("&&").join(" / "), album: x.album, artwork: kwArt(x), duration: parseInt(x.duration !== undefined ? x.duration : x.RP2, 10) || 0 });
  });
  return { musicList: list, isEnd: list.length === 0 || page * rn >= (parseInt(body.num, 10) || list.length) };
}
async function nativeTagList() {
  var pinned = [{ id: "1848", digest: "10000", title: "翻唱" }, { id: "621", digest: "10000", title: "网络" }, { id: "146", digest: "10000", title: "伤感" }, { id: "35", digest: "10000", title: "欧美" }]
    .map(function (x) { x.platform = PLUGIN.platform; return x; });
  var data = [];
  try {
    var body = await kwGet("http://wapi.kuwo.cn/api/pc/classify/playlist/getTagList", { cmd: "rcm_keyword_playlist", user: 0, prod: "kwplayer_pc_9.0.5.0", vipver: "9.0.5.0", source: "kwplayer_pc_9.0.5.0", loginUid: 0, loginSid: 0, appUid: 76039576 });
    data = (body.data || []).map(function (g) {
      return { title: txt(g.name || ""), data: (g.data || []).map(function (x) { return { id: String(x.id), digest: String(x.digest || g.mdigest || "10000"), title: txt(x.name || ""), platform: PLUGIN.platform }; }) };
    }).filter(function (g) { return g.data.length; });
  } catch (e) { console.warn("[convert] 歌单分类拉取失败:", e && e.message); }
  return { pinned: pinned, data: data };
}
async function nativeTagSheets(tag, page, limit) {
  var rn = limit || 20; page = page || 1; tag = tag || {};
  if (!tag.id || tag.id === "recommend") {
    var b0 = (await kwGet("https://wapi.kuwo.cn/api/pc/classify/playlist/getRcmPlayList", { loginUid: 0, loginSid: 0, appUid: 76039576, pn: page - 1, rn: rn, order: "hot" })).data || {};
    return { isEnd: page * rn >= (+b0.total || 0), data: (b0.data || []).map(kwSheetOf) };
  }
  if (String(tag.digest) === "10000") {
    var b1 = (await kwGet("http://wapi.kuwo.cn/api/pc/classify/playlist/getTagPlayList", { loginUid: 0, loginSid: 0, appUid: 76039576, pn: page - 1, id: tag.id, rn: rn })).data || {};
    return { isEnd: page * rn >= (+b1.total || 0), data: (b1.data || []).map(kwSheetOf) };
  }
  var arr = jsonOf((await axios.get("http://mobileinterfaces.kuwo.cn/er.s", { params: { type: "get_pc_qz_data", f: "web", id: tag.id, prod: "pc" }, headers: hdr({}), timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] })).data);
  var flat = [];
  if (Array.isArray(arr)) arr.forEach(function (g) { (g.list || []).forEach(function (x) { flat.push(x); }); });
  

  var word = String(tag.title || tag.name || "").replace(/专区$/, "").trim();
  if (word && typeof nativeSheetSearch === "function") {
    try {
      var sr = await nativeSheetSearch(word, page, limit);
      if (sr && sr.data && sr.data.length) return sr;
    } catch (e) {}
  }
  return { isEnd: true, data: flat.map(kwSheetOf) };
}
function kwSheetOf(x) {
  var img = x.img || x.cover || x.pic;
  return decSheet({
    id: String(x.id), lxId: String(x.id), title: x.name || "", artist: x.uname || x.artist || "",
    description: x.intro || x.desc || x.description || "", worksNum: parseInt(x.total || x.music_count || 0, 10) || undefined,
    playCount: parseInt(x.listencnt || x.playcount || 0, 10) || undefined, createUserId: x.uid, coverImg: img, artwork: img
  });
}
async function nativeSheetDetail(sheet, page, limit) {
  var rn = limit || 30; page = page || 1;
  var body = await kwSheetPage((sheet || {}).id, page, rn);
  var list = (body.musiclist || []).map(function (x) {
    return decMusic({ id: String(x.id), lxId: String(x.id), title: x.name, artist: String(x.artist || "").split("&&").join(" / "), album: x.album, artwork: kwArt(x), duration: parseInt(x.duration !== undefined ? x.duration : x.RP2, 10) || 0 });
  });
  var total = parseInt(body.total, 10) || 0;
  

  if (page === 1 && !list.length && !total) throw new Error("酷我: 这个歌单匿名取不到内容(ispub=false, 多为专区/官方运营单), 换一个歌单试试");
  return {
    musicList: list, isEnd: !list.length || (total ? page * rn >= total : list.length < rn),
    sheetItem: Object.assign({}, sheet, { title: txt(body.title || (sheet || {}).title || ""), artist: txt(body.uname || ""), artwork: body.pic, coverImg: body.pic, description: txt(body.info || ""), worksNum: total || (list.length < rn ? list.length : undefined) })
  };
}
function nativeSheetId(urlLike) {
  var s = String(urlLike || "").trim();
  if (/^\d{5,}$/.test(s)) return s;
  var t = s.replace(/&amp;/g, "&");
  try { t = decodeURIComponent(t); } catch (e) {}
  var m = /playlist_detail\/([0-9]{5,})/i.exec(t) || /h5app\/playlist\/([0-9]{5,})/i.exec(t)
    || /\/playlist\/([0-9]{5,})/i.exec(t) || /[?&#](?:id|pid|playlistid|specialid)=([0-9]{5,})/i.exec(t);
  if (m) return m[1];
  if (!/kuwo\.cn/i.test(t)) return null;
  m = /([0-9]{6,})/.exec(t);
  return m ? m[1] : null;
}


async function nativeGetSheetInfo(sheetItem, page) {
  var r = await nativeSheetDetail(sheetItem || {}, page || 1, 30);
  return { isEnd: r.isEnd, musicList: r.musicList, sheetItem: r.sheetItem };
}


async function nativeSheetIdFromUrl(urlLike) {
  var s = String(urlLike || "").trim();
  

  if (/songDetail|[?&#]hash=[0-9A-Fa-f]{32}|play_detail\/|musicId=\d+/i.test(s) && !/playlist|special|taoge|disstid/i.test(s)) {
    throw new Error("这是单曲链接，请点「导入单曲」；歌单请粘贴歌单分享链接");
  }
  var p = imParseSheetLink(s);
  if (p && p.id) {
    if (p.source && p.source !== SRC) throw new Error("这是" + imSrcLabel(p.source) + "的歌单链接，请用「" + imSrcLabel(p.source) + "」插件导入");
    return p.id;
  }
  if (/^https?:\/\//i.test(s)) {
    var q = await imExpandShare(s, "sheet");
    if (q && q.id) {
      if (q.source && q.source !== SRC) throw new Error("这是" + imSrcLabel(q.source) + "的歌单链接，请用「" + imSrcLabel(q.source) + "」插件导入");
      return q.id;
    }
  }
  return nativeSheetId(s);
}
async function nativeImportSheet(urlLike) {
  var sid = await nativeSheetIdFromUrl(urlLike);
  if (!sid) throw new Error("识别不出 酷我音乐 歌单ID: 请粘贴 酷我音乐 的歌单分享链接或纯数字ID");
  var limit = 200, MAX_TRACKS = 2000, deadline = Date.now() + 60000;
  var first = await nativeSheetDetail({ id: sid }, 1, limit);
  var all = ((first && first.musicList) || []).slice();
  if (first && !first.isEnd) {
    var total = parseInt((first.sheetItem || {}).worksNum, 10) || 0;
    var eff = Math.min(limit, ((first.musicList || []).length) || limit);
    if (total > eff) {
      

      var pages = Math.min(60, Math.ceil(total / eff), Math.ceil((MAX_TRACKS - all.length) / eff) + 1);
      var pageResults = new Array(pages + 1);
      var nextPage = 2;
      async function worker() {
        while (true) {
          var p = nextPage++;
          if (p > pages || Date.now() > deadline) break;
          try { pageResults[p] = await nativeSheetDetail({ id: sid }, p, eff); }
          catch (e) { console.warn("[convert] 歌单第 " + p + " 页失败:", e && e.message); pageResults[p] = null; }
        }
      }
      var workers = [];
      for (var w = 0; w < Math.min(4, pages - 1); w++) workers.push(worker());
      await Promise.all(workers);
      for (var p2 = 2; p2 <= pages; p2++) {
        var pr = pageResults[p2];
        if (pr && pr.musicList && pr.musicList.length) all = all.concat(pr.musicList);
      }
    } else {
      

      var page = 2, guard = 0;
      while (guard++ < 60 && all.length < MAX_TRACKS && Date.now() < deadline) {
        var r = await nativeSheetDetail({ id: sid }, page, eff);
        var got = (r && r.musicList) || [];
        if (!got.length) break;
        all = all.concat(got);
        if (r.isEnd) break;
        page++;
      }
    }
  }
  all = all.slice(0, MAX_TRACKS);
  var seen = {}, out = [];
  all.forEach(function (m) {
    var k = String(m.id || m.lxId || "") + "|" + String(m.lxSource || "");
    if (!k || seen[k]) return;
    seen[k] = 1; out.push(m);
  });
  if (!out.length) throw new Error("歌单里没有取到歌曲(可能已删除、私密或需要登录)");
  return out;
}
return { key: "kw", full: "酷我",
  search: typeof nativeSearch === "function" ? nativeSearch : null,
  sheetSearch: typeof nativeSheetSearch === "function" ? nativeSheetSearch : null,
  artistSearch: typeof nativeArtistSearch === "function" ? nativeArtistSearch : null,
  artistWorks: typeof nativeArtistWorks === "function" ? nativeArtistWorks : null,
  artistAlbums: typeof nativeArtistAlbums === "function" ? nativeArtistAlbums : null,
  albumSearch: typeof nativeAlbumSearch === "function" ? nativeAlbumSearch : null,
  albumInfo: typeof nativeAlbumInfo === "function" ? nativeAlbumInfo : null,
  lyric: typeof nativeLyric === "function" ? nativeLyric : null,
  resolve: typeof nativeResolve === "function" ? nativeResolve : null,
  boardList: typeof nativeBoardList === "function" ? nativeBoardList : null,
  boardSongs: typeof nativeBoardSongs === "function" ? nativeBoardSongs : null,
  tagList: typeof nativeTagList === "function" ? nativeTagList : null,
  tagSheets: typeof nativeTagSheets === "function" ? nativeTagSheets : null,
  sheetDetail: typeof nativeSheetDetail === "function" ? nativeSheetDetail : null,
  sheetId: typeof nativeSheetId === "function" ? nativeSheetId : null,
  importSheet: typeof nativeImportSheet === "function" ? nativeImportSheet : null };
})();

NP["tx"] = (function () {
var SRC = "tx";
var SRC_ID_TYPE = "songmid";
var PLUGIN = {"platform":"神·综合音源","version":"1.0.0"};


var NATIVE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
function hdr(x) { var o = { "User-Agent": NATIVE_UA, "accept-encoding": "identity" }; if (x) { for (var k in x) o[k] = x[k]; } return o; }
function jsonOf(d) {
  if (d && typeof d === "object") return d;
  var s = String(d == null ? "" : d).trim();
  if (!s) return null;
  var m = s.match(/^[A-Za-z0-9_$.]+\(([\s\S]*)\)\s*;?\s*$/);
  if (m) s = m[1];
  try { return JSON.parse(s); } catch (e) { return null; }
}
function txt(s) {
  return String(s == null ? "" : s)
    .replace(/<em>|<\/em>|<br\/>|<br>/g, "")
    .replace(/&#(\d+);/g, function (m2, d) { return String.fromCharCode(+d); })
    .replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}
function secs(v) {
  v = Number(v) || 0;
  return v > 3000 ? Math.round(v / 1000) : Math.round(v);
}
function decMusic(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title); o.artist = txt(o.artist); o.album = txt(o.album);
  o.duration = secs(o.duration || 0);
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId;
  o.lxIdType = SRC_ID_TYPE;
  return o;
}


function tidyList(list, artistName) {
  var seen = {}, out = [];
  (list || []).forEach(function (it) {
    if (!it) return;
    var id = String(it.lxId || it.id || it.songmid || it.hash || it.copyrightId || "");
    var tt = String(it.title || it.name || "");
    if (!id || !tt) return;
    var d = Number(it.duration) || 0;
    if (d > 0 && d < 20 && /铃声|彩铃|片段|试听|demo/i.test(tt)) return;
    if (seen[id]) return;
    seen[id] = 1;
    out.push(it);
  });
  var an = String(artistName || "").trim();
  if (an && out.length >= 5) {
    var hit = 0;
    out.forEach(function (x) { if (String(x.artist || "").indexOf(an) >= 0) hit++; });
    

    if (hit / out.length >= 0.6) {
      var kept = out.filter(function (x) { return String(x.artist || "").indexOf(an) >= 0; });
      if (kept.length >= 3) out = kept;
    }
  }
  return out;
}
function decSheet(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title); o.artist = txt(o.artist); o.description = txt(o.description);
  o.coverImg = o.coverImg || o.artwork || "";
  o.artwork = o.artwork || o.coverImg || "";
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId;
  return o;
}


function decArtist(o) {
  o.platform = PLUGIN.platform;
  o.name = txt(o.name || o.title);
  o.avatar = o.avatar || o.artwork || "";
  o.description = txt(o.description || "");
  if (o.fans === undefined) o.fans = 0;
  if (o.worksNum === undefined) o.worksNum = 0;
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId; o.lxIdType = SRC_ID_TYPE;
  return o;
}


function decAlbum(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title || o.name);
  o.artist = txt(o.artist);
  o.description = txt(o.description || "");
  o.artwork = o.artwork || o.coverImg || "";
  o.coverImg = o.coverImg || o.artwork || "";
  if (o.worksNum === undefined) o.worksNum = 0;
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId; o.lxIdType = SRC_ID_TYPE;
  return o;
}


function sameName(a, b) {
  function n(s) {
    return String(s == null ? "" : s).toLowerCase()
      .replace(/[\[(\u3010][^\])\u3011]*[\])\u3011]/g, "")
      .replace(/[\s\u3000]+/g, "").replace(/[·・.,，、'"]/g, "");
  }
  var x = n(a), y = n(b);
  if (!x || !y) return false;
  return x === y || x.indexOf(y) >= 0 || y.indexOf(x) >= 0;
}


var SHEET_CACHE = {};
function cacheGet(k) { var c = SHEET_CACHE[k]; return (c && Date.now() - c.t < 300000) ? c.d : null; }
function cacheSet(k, d) { SHEET_CACHE[k] = { t: Date.now(), d: d }; return d; }
function slicePage(all, page, limit) {
  all = all || [];
  page = Math.max(1, page || 1); limit = limit || 30;
  var start = (page - 1) * limit;
  return { data: all.slice(start, start + limit), isEnd: start + limit >= all.length };
}
function numId(s, min) {
  var m = String(s || "").replace(/[^\d]/g, " ").match(new RegExp("\\d{" + (min || 6) + ",}"));
  return m ? m[0] : null;
}


var TX_GUID = "38262758618262758610";
async function txGet(url, params, referer) {
  var r = await axios.get(url, { params: params, headers: hdr({ Referer: referer || "https://y.qq.com/", Cookie: "uin=0;" }), timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
  return jsonOf(r.data) || {};
}
async function txMusicu(inner) {
  var r = await axios.post("https://u.y.qq.com/cgi-bin/musicu.fcg?format=json&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0", JSON.stringify(inner), {
    headers: hdr({ "Content-Type": "application/json", Referer: "https://y.qq.com/", Origin: "https://y.qq.com" }),
    timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }]
  });
  return jsonOf(r.data) || {};
}
function txCover(albumMid) { return albumMid ? "https://y.gtimg.cn/music/photo_new/T002R300x300M000" + albumMid + ".jpg" : undefined; }
function txArt(a) { return (a || []).map(function (x) { return x.name || x.title; }).filter(Boolean).join(" / "); }


async function txSongsByIds(ids) {
  var out = [];
  for (var i = 0; i < ids.length; i += 30) {
    var b = await txGet("https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg", { format: "json", utf8: 1, g_tk: 5381, loginUin: 0, notice: 0, platform: "yqq.json", needNewCode: 0, songid: ids.slice(i, i + 30).join(",") }, "https://y.qq.com/n/ryqq/playlist");
    (b.data || []).forEach(function (it) {
      var mid = String(it.mid || "");
      if (!mid) return;
      var pay = it.pay || {};
      out.push(decMusic({ id: mid, lxId: mid, title: it.title || it.name, artist: txArt(it.singer), album: (it.album || {}).name, artwork: txCover((it.album || {}).mid), duration: parseInt(it.interval, 10) || 0, txAlbumMid: (it.album || {}).mid, txFee: pay.payplay != null ? pay.payplay : (pay.pay_play || 0) }));
    });
  }
  return out;
}


async function txSearchCp(w, page, n) {
  var r = await axios.get("https://c.y.qq.com/soso/fcgi-bin/search_cp", {
    params: { format: "json", p: page || 1, n: n || 30, w: w, remoteplace: "txt.yqq.song" },
    headers: hdr({ Referer: "https://y.qq.com/" }), timeout: 15000, responseType: "text", transformResponse: [function (d) { return d; }]
  });
  return jsonOf(r.data) || {};
}
async function txSearchMusicu(w, page, n) {
  var b = await txMusicu({
    comm: { ct: 19, cv: 1859, uin: "0" },
    req: { module: "music.search.SearchCgiService", method: "DoSearchForQQMusicDesktop", param: { num_per_page: n || 30, page_num: page || 1, query: w, search_type: 0 } }
  });
  var d = ((b.req || {}).data) || {};
  var list = (((d.body || {}).song || {}).list) || [];
  return { list: list, total: parseInt((d.meta || {}).sum, 10) || 0 };
}
async function txSmartbox(w) {
  var r = await axios.get("https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg", {
    params: { key: w, format: "json", inCharset: "utf8", outCharset: "utf-8" },
    headers: hdr({ Referer: "https://y.qq.com/" }), timeout: 12000, responseType: "text", transformResponse: [function (d) { return d; }]
  });
  return (jsonOf(r.data) || {}).data || {};
}
async function txSongList(w, page, n) {
  var lastErr = null;
  try {
    var b = await txSearchCp(w, page, n);
    var sg = (b.data && b.data.song) || {};
    if (sg.list && sg.list.length) return { list: sg.list, total: parseInt(sg.totalnum, 10) || 0 };
  } catch (e) { lastErr = e; }
  try {
    var m = await txSearchMusicu(w, page, n);
    if (m.list.length) return { list: m.list, total: m.total };
  } catch (e) { lastErr = lastErr || e; }
  var sb = await txSmartbox(w);
  var items = ((sb.song || {}).itemlist) || [];
  if (!items.length && lastErr) throw lastErr;
  return { list: items.map(function (x) { return { songmid: x.mid, songname: x.name, singer: [{ name: x.singer }] }; }), total: parseInt((sb.song || {}).count, 10) || 0 };
}


function txMapSong(it) {
  var mid = String(it.songmid || it.mid || "");
  if (!mid) return null;
  var al = it.album || {};
  var pay = it.pay || {};
  return decMusic({
    id: mid, lxId: mid, title: it.songname || it.name || it.title,
    artist: txArt(it.singer), album: it.albumname || al.name,
    artwork: txCover(it.albummid || al.mid), duration: parseInt(it.interval, 10) || 0,
    txAlbumMid: it.albummid || al.mid,
    txFee: pay.payplay != null ? pay.payplay : (pay.pay_play || 0),
    txSize128: it.size128 || 0, txSize320: it.size320 || 0
  });
}
async function nativeSearch(query, page, limit) {
  page = page || 1; limit = limit || 30;
  var r = await txSongList(query, page, limit);
  var data = (r.list || []).map(txMapSong).filter(Boolean);
  if (!data.length) return { isEnd: true, data: [] };
  return { isEnd: data.length < limit || page * limit >= (r.total || 0), data: data };
}
async function nativeSheetSearch(query, page, limit) {
  page = page || 1; limit = limit || 20;
  var r = await axios.get("https://c.y.qq.com/soso/fcgi-bin/client_music_search_songlist", {
    params: { page_no: page - 1, num_per_page: limit, format: "json", query: query, remoteplace: "txt.yqq.playlist", inCharset: "utf8", outCharset: "utf-8" },
    headers: hdr({ Referer: "http://y.qq.com/portal/search.html", "User-Agent": "Mozilla/5.0 (compatible; MSIE 9.0; Windows NT 6.1; WOW64; Trident/5.0)" }),
    timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }]
  });
  var body = jsonOf(String(r.data == null ? "" : r.data).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd]/g, ""));
  if (!body) throw new Error("QQ音乐: 歌单搜索返回的不是合法 JSON");
  if (body.code !== 0) throw new Error("QQ音乐: 歌单搜索 code=" + body.code + (body.message ? " " + body.message : ""));
  var d = body.data || {};
  var data = (d.list || []).map(function (it) {
    var sid = String(it.dissid || "");
    if (!sid) return null;
    var pic = String(it.imgurl || "").replace(/^http:/, "https:");
    return decSheet({ id: sid, lxId: sid, title: it.dissname, artist: (it.creator || {}).name || "",
      description: txt(txt(it.introduction || "")), worksNum: parseInt(it.song_count, 10) || 0,
      playCount: parseInt(it.listennum, 10) || undefined, createTime: txt(it.createtime || ""),
      coverImg: pic, artwork: pic });
  }).filter(Boolean);
  return { isEnd: data.length === 0 || page * limit >= (parseInt(d.sum, 10) || 0), data: data };
}
async function nativeArtistSearch(query, page, limit) {
  

  if ((page || 1) > 1) return { isEnd: true, data: [] };
  var sb = await txSmartbox(query);
  var items = ((sb.singer || {}).itemlist) || [];
  var data = items.map(function (it) {
    var mid = String(it.mid || "");
    if (!mid) return null;
    return decArtist({
      id: mid, lxId: mid, name: it.name,
      avatar: String(it.pic || "").replace(/T001R\d+x\d+M000/, "T001R500x500M000").replace(/^http:/, "https:")
    });
  }).filter(Boolean);
  return { isEnd: true, data: data };
}
async function nativeArtistWorks(artist, page, limit) {
  

  var name = String((artist && (artist.name || artist.title)) || "").trim();
  var mid = String((artist && (artist.lxId || artist.id)) || "");
  if (!name) throw new Error("QQ音乐: 缺少歌手名, 无法列出作品");
  page = page || 1; limit = limit || 30;
  var r = await txSongList(name, page, Math.max(limit, 30));
  var data = (r.list || []).filter(function (it) {
    if (!mid) return true;
    return (it.singer || []).some(function (s) { return String(s.mid || "") === mid; });
  }).map(txMapSong).filter(Boolean);
  if (!data.length) return { isEnd: true, data: [] };
  return { isEnd: data.length < limit || page * limit >= (r.total || 0), data: data };
}
async function nativeArtistAlbums(artist, page, limit) {
  

  var mid = String((artist && (artist.lxId || artist.id)) || "");
  if (!mid) throw new Error("QQ音乐: 缺少歌手 mid");
  var num = limit || 30, begin = ((page || 1) - 1) * num;
  var body = await txGet("https://c.y.qq.com/v8/fcg-bin/fcg_v8_singer_album.fcg", {
    singermid: mid, begin: begin, num: num, order: "time", format: "json", inCharset: "utf8", outCharset: "utf-8"
  });
  var d = body.data || {}, list = d.list || [];
  var data = list.map(function (it) {
    var am = String(it.albumMID || "");
    if (!am) return null;
    return decAlbum({
      id: am, lxId: am, title: it.albumName, artist: it.singerName || ((it.singers || [])[0] || {}).singer_name || "",
      artwork: txCover(am), description: it.desc, worksNum: parseInt((it.latest_song || {}).song_count, 10) || 0,
      date: String(it.pubTime || "").slice(0, 10)
    });
  }).filter(Boolean);
  return { isEnd: !data.length || list.length < num || begin + num >= (parseInt(d.total, 10) || 0), data: data };
}
async function nativeAlbumSearch(query, page, limit) {
  

  if ((page || 1) > 1) return { isEnd: true, data: [] };
  var sb = await txSmartbox(query);
  var items = ((sb.album || {}).itemlist) || [];
  var data = items.map(function (it) {
    var mid = String(it.mid || "");
    if (!mid) return null;
    return decAlbum({
      id: mid, lxId: mid, title: it.name, artist: it.singer,
      artwork: String(it.pic || "").replace(/T002R\d+x\d+M000/, "T002R500x500M000").replace(/^http:/, "https:"),
      worksNum: 0
    });
  }).filter(Boolean);
  return { isEnd: true, data: data };
}
async function nativeAlbumInfo(album, page, limit) {
  var mid = String((album && (album.lxId || album.id)) || "");
  if (!mid) throw new Error("QQ音乐: 缺少专辑 mid");
  var b = await txGet("https://c.y.qq.com/v8/fcg-bin/fcg_v8_album_info_cp.fcg", { albummid: mid, g_tk: 5381, format: "json", platform: "yqq", hostUin: 0, loginUin: 0, needNewCode: 0 }, "https://y.qq.com/n/ryqq/albumDetail/" + mid);
  var d = b.data || {};
  var all = (d.list || []).map(function (it) {
    var smid = String(it.songmid || it.mid || "");
    if (!smid) return null;
    return decMusic({ id: smid, lxId: smid, title: it.songname || it.name, artist: txArt(it.singer), album: it.albumname || d.name, artwork: txCover(it.albummid || mid), duration: parseInt(it.interval, 10) || 0, txAlbumMid: it.albummid || mid, txFee: (it.pay && it.pay.payplay) || 0 });
  }).filter(Boolean);
  if (!all.length) throw new Error("QQ音乐: 专辑曲目为空(专辑可能已下架)");
  var pg = slicePage(all, page, limit || 50);
  return {
    musicList: pg.data, isEnd: pg.isEnd,
    albumItem: Object.assign({}, album, { title: txt(d.name || ""), artist: txt(d.singername || ""), description: txt(d.desc || ""), worksNum: parseInt(d.total_song_num, 10) || all.length, date: txt(d.aDate || ""), artwork: txCover(mid) })
  };
}
async function nativeLyric(musicItem) {
  var b = await txGet("http://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg", { songmid: String(musicItem.lxId || musicItem.id), loginUin: 0, hostUin: 0, format: "json", inCharset: "utf8", outCharset: "utf-8", notice: 0, platform: "yqq.json", needNewCode: 0, g_tk: 5381, pcachetime: Date.now() });
  if (!b.lyric) return null;
  var lrc = b64ToText(b.lyric);
  var trans = b.trans ? b64ToText(b.trans) : undefined;
  return isLrc(lrc) ? (trans ? { lrc: lrc, trans: trans } : lrc) : null;
}
async function nativeResolve(musicItem, quality) {
  var mid = String(musicItem.lxId || musicItem.id);
  var b = await txMusicu({
    req: { module: "CDN.SrfCdnDispatchServer", method: "GetCdnDispatch", param: { guid: TX_GUID, calltype: 0, userip: "" } },
    req_0: { module: "vkey.GetVkeyServer", method: "CgiGetVkey", param: { guid: TX_GUID, songmid: [mid], songtype: [0], uin: "0", loginflag: 1, platform: "20" } },
    comm: { uin: 0, format: "json", ct: 24, cv: 0 }
  });
  var d0 = (b.req_0 && b.req_0.data) || {};
  var info = (d0.midurlinfo || [])[0] || {};
  var purl = String(info.purl || "");
  if (!purl) throw new Error("QQ音乐: 匿名取不到播放地址(该曲多为 VIP/付费, purl 为空)");
  var host = null;
  (d0.sip || []).forEach(function (h) { if (!host && /stream\.qqmusic\.qq\.com/.test(String(h))) host = String(h); });
  if (!host) host = "http://sjy6.stream.qqmusic.qq.com/";
  var head = purl.slice(0, 4);
  return { url: host.replace(/\/+$/, "") + "/" + purl, quality: head === "F000" || head === "A000" ? "high" : head === "M800" || head === "S000" ? "standard" : head === "M500" || head === "C400" ? "low" : "low" };
}
async function nativeBoardList() {
  var b = await txMusicu({ comm: { g_tk: 5381, uin: 0, format: "json", inCharset: "utf-8", outCharset: "utf-8", notice: 0, platform: "h5", needNewCode: 1, ct: 23, cv: 0 }, topList: { module: "musicToplist.ToplistInfoServer", method: "GetAll", param: {} } });
  var groups = ((((b.topList || {}).data || {}).group) || []).map(function (g) {
    return {
      title: txt(g.groupName || "QQ音乐榜"),
      data: (g.toplist || []).map(function (t) {
        return { id: String(t.topId), platform: PLUGIN.platform, source: SRC, title: txt(t.title), description: txt(t.intro || ""), period: t.period, worksNum: t.totalNum, coverImg: t.frontPicUrl || t.headPicUrl || "", artwork: t.frontPicUrl || t.headPicUrl || "" };
      })
    };
  }).filter(function (g) { return g.data.length; });
  if (!groups.length) throw new Error("QQ音乐榜单列表为空");
  return groups;
}
async function nativeBoardSongs(board, page, limit) {
  var num = limit || 30; page = page || 1;
  var b = await txMusicu({ detail: { module: "musicToplist.ToplistInfoServer", method: "GetDetail", param: { topId: Number(board.id), offset: (page - 1) * num, num: num, period: "" } }, comm: { ct: 24, cv: 0 } });
  var dd = ((b.detail || {}).data) || {};
  var meta = dd.data || {};
  var list = (dd.songInfoList || []).map(function (it) {
    var mid = String(it.mid || "");
    return decMusic({ id: mid, lxId: mid, title: it.name, artist: txArt(it.singer), album: (it.album || {}).name, artwork: txCover((it.album || {}).mid), duration: parseInt(it.interval, 10) || 0, txAlbumMid: (it.album || {}).mid });
  });
  var total = parseInt(meta.totalNum, 10) || 0;
  return { musicList: list, isEnd: list.length === 0 || page * num >= total };
}
async function nativeTagList() {
  var body = await txGet("https://c.y.qq.com/splcloud/fcgi-bin/fcg_get_diss_tag_conf.fcg", { format: "json", inCharset: "utf8", outCharset: "utf-8" });
  var cats = (body.data && body.data.categories) || [];
  var pinned = [], data = [];
  cats.forEach(function (c, ci) {
    var items = (c.items || []).filter(function (t) { return t.categoryId; });
    if (!items.length) return;
    if (ci === 0) pinned = items.slice(0, 6);
    data.push({ title: txt(c.categoryGroupName || "分类"), data: items.map(function (t) { return { id: String(t.categoryId), title: txt(t.categoryName), platform: PLUGIN.platform }; }) });
  });
  pinned = pinned.map(function (t) { return { id: String(t.categoryId), title: txt(t.categoryName), platform: PLUGIN.platform }; });
  if (!pinned.length) pinned = [{ id: "10000000", title: "推荐", platform: PLUGIN.platform }];
  return { pinned: pinned, data: data };
}
async function nativeTagSheets(tag, page, limit) {
  var ein = limit || 20; page = page || 1; tag = tag || {};
  var body = await txGet("https://c.y.qq.com/splcloud/fcgi-bin/fcg_get_diss_by_tag.fcg", { inCharset: "utf8", outCharset: "utf-8", sortId: 5, categoryId: tag.id || "10000000", sin: (page - 1) * ein, ein: page * ein - 1, format: "json", g_tk: 5381, loginUin: 0, hostUin: 0, notice: 0, platform: "yqq.json", needNewCode: 0 });
  var d = body.data || {};
  var data = (d.list || []).map(function (it) {
    return decSheet({ id: String(it.dissid), lxId: String(it.dissid), title: it.dissname, artist: (it.creator || {}).name || "", description: it.introduction, worksNum: it.songnum || 0, playCount: it.listennum, createTime: it.createtime, coverImg: it.imgurl, artwork: it.imgurl });
  });
  return { isEnd: data.length === 0 || page * ein >= (d.sum || 0), data: data };
}
async function nativeSheetDetail(sheet, page, limit) {
  var sid = String((sheet || {}).id);
  page = page || 1; limit = limit || 30;
  var all = cacheGet("tx" + sid);
  if (!all) {
    var r = await axios.get("http://i.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg", { params: { type: 1, json: 1, utf8: 1, onlysong: 0, disstid: sid, loginUin: 0, g_tk: 5381, format: "json", inCharset: "utf8", outCharset: "utf-8", notice: 0, platform: "yqq.json", needNewCode: 0 }, headers: hdr({ Referer: "https://y.qq.com/n/yqq/playlist" }), timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
    var cd = ((jsonOf(r.data) || {}).cdlist || [])[0] || {};
    if (cd.disstid) {
      all = {
        sheetItem: { title: txt(cd.dissname), artist: txt(cd.nickname || ""), description: txt(cd.desc || ""), worksNum: parseInt(cd.total_song_num || cd.songnum, 10) || 0, coverImg: cd.logo, artwork: cd.logo },
        list: (cd.songlist || []).map(function (it) {
          var mid = String(it.songmid || "");
          return decMusic({ id: mid, lxId: mid, title: it.songname, artist: txArt(it.singer), album: it.albumname, artwork: txCover(it.albummid), duration: parseInt(it.interval, 10) || 0, txAlbumMid: it.albummid });
        })
      };
    } else {
      

      var meta = await txGet("http://i.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg", { type: 1, json: 1, onlysong: 1, utf8: 1, disstid: sid, loginUin: 0, g_tk: 5381, format: "json", inCharset: "utf8", outCharset: "utf-8", notice: 0, platform: "yqq.json", needNewCode: 0 }, "https://y.qq.com/n/yqq/playlist");
      var ids = String(meta.songids || "").split(",").filter(function (x) { return x; });
      if (!ids.length) throw new Error("QQ音乐: 这个歌单在 QQ 那边已经删掉或彻底私密化了(推荐列表里还挂着), 换一个");
      all = { ids: ids, worksNum: parseInt(meta.total_song_num, 10) || ids.length };
    }
    cacheSet("tx" + sid, all);
  }
  if (all.list) {
    var p = slicePage(all.list, page, limit);
    return { sheetItem: Object.assign({}, sheet, all.sheetItem), musicList: p.data, isEnd: p.isEnd };
  }
  var start = (page - 1) * limit;
  var list = await txSongsByIds(all.ids.slice(start, start + limit));
  return { sheetItem: Object.assign({}, sheet, { worksNum: all.worksNum }), musicList: list, isEnd: start + limit >= all.ids.length || !list.length };
}
function nativeSheetId(urlLike) {
  var s = String(urlLike || "").trim();
  if (/^\d{5,}$/.test(s)) return s;
  var t = s.replace(/&amp;/g, "&");
  try { t = decodeURIComponent(t); } catch (e) {}
  

  var m = /[?&#](?:disstid|dissid|songlistid|id)=([0-9]{5,})/i.exec(t)
    || /\/playlist\/([0-9]{5,})/i.exec(t) || /\/taoge\/([0-9]{5,})/i.exec(t);
  if (m) return m[1];
  if (!/qq\.com/i.test(t)) return null;
  m = /([0-9]{5,})/.exec(t);
  return m ? m[1] : null;
}


async function nativeGetSheetInfo(sheetItem, page) {
  var r = await nativeSheetDetail(sheetItem || {}, page || 1, 30);
  return { isEnd: r.isEnd, musicList: r.musicList, sheetItem: r.sheetItem };
}


async function nativeSheetIdFromUrl(urlLike) {
  var s = String(urlLike || "").trim();
  

  if (/songDetail|[?&#]hash=[0-9A-Fa-f]{32}|play_detail\/|musicId=\d+/i.test(s) && !/playlist|special|taoge|disstid/i.test(s)) {
    throw new Error("这是单曲链接，请点「导入单曲」；歌单请粘贴歌单分享链接");
  }
  var p = imParseSheetLink(s);
  if (p && p.id) {
    if (p.source && p.source !== SRC) throw new Error("这是" + imSrcLabel(p.source) + "的歌单链接，请用「" + imSrcLabel(p.source) + "」插件导入");
    return p.id;
  }
  if (/^https?:\/\//i.test(s)) {
    var q = await imExpandShare(s, "sheet");
    if (q && q.id) {
      if (q.source && q.source !== SRC) throw new Error("这是" + imSrcLabel(q.source) + "的歌单链接，请用「" + imSrcLabel(q.source) + "」插件导入");
      return q.id;
    }
  }
  return nativeSheetId(s);
}
async function nativeImportSheet(urlLike) {
  var sid = await nativeSheetIdFromUrl(urlLike);
  if (!sid) throw new Error("识别不出 QQ音乐 歌单ID: 请粘贴 QQ音乐 的歌单分享链接或纯数字ID");
  var limit = 200, MAX_TRACKS = 2000, deadline = Date.now() + 60000;
  var first = await nativeSheetDetail({ id: sid }, 1, limit);
  var all = ((first && first.musicList) || []).slice();
  if (first && !first.isEnd) {
    var total = parseInt((first.sheetItem || {}).worksNum, 10) || 0;
    var eff = Math.min(limit, ((first.musicList || []).length) || limit);
    if (total > eff) {
      

      var pages = Math.min(60, Math.ceil(total / eff), Math.ceil((MAX_TRACKS - all.length) / eff) + 1);
      var pageResults = new Array(pages + 1);
      var nextPage = 2;
      async function worker() {
        while (true) {
          var p = nextPage++;
          if (p > pages || Date.now() > deadline) break;
          try { pageResults[p] = await nativeSheetDetail({ id: sid }, p, eff); }
          catch (e) { console.warn("[convert] 歌单第 " + p + " 页失败:", e && e.message); pageResults[p] = null; }
        }
      }
      var workers = [];
      for (var w = 0; w < Math.min(4, pages - 1); w++) workers.push(worker());
      await Promise.all(workers);
      for (var p2 = 2; p2 <= pages; p2++) {
        var pr = pageResults[p2];
        if (pr && pr.musicList && pr.musicList.length) all = all.concat(pr.musicList);
      }
    } else {
      

      var page = 2, guard = 0;
      while (guard++ < 60 && all.length < MAX_TRACKS && Date.now() < deadline) {
        var r = await nativeSheetDetail({ id: sid }, page, eff);
        var got = (r && r.musicList) || [];
        if (!got.length) break;
        all = all.concat(got);
        if (r.isEnd) break;
        page++;
      }
    }
  }
  all = all.slice(0, MAX_TRACKS);
  var seen = {}, out = [];
  all.forEach(function (m) {
    var k = String(m.id || m.lxId || "") + "|" + String(m.lxSource || "");
    if (!k || seen[k]) return;
    seen[k] = 1; out.push(m);
  });
  if (!out.length) throw new Error("歌单里没有取到歌曲(可能已删除、私密或需要登录)");
  return out;
}
return { key: "tx", full: "QQ",
  search: typeof nativeSearch === "function" ? nativeSearch : null,
  sheetSearch: typeof nativeSheetSearch === "function" ? nativeSheetSearch : null,
  artistSearch: typeof nativeArtistSearch === "function" ? nativeArtistSearch : null,
  artistWorks: typeof nativeArtistWorks === "function" ? nativeArtistWorks : null,
  artistAlbums: typeof nativeArtistAlbums === "function" ? nativeArtistAlbums : null,
  albumSearch: typeof nativeAlbumSearch === "function" ? nativeAlbumSearch : null,
  albumInfo: typeof nativeAlbumInfo === "function" ? nativeAlbumInfo : null,
  lyric: typeof nativeLyric === "function" ? nativeLyric : null,
  resolve: typeof nativeResolve === "function" ? nativeResolve : null,
  boardList: typeof nativeBoardList === "function" ? nativeBoardList : null,
  boardSongs: typeof nativeBoardSongs === "function" ? nativeBoardSongs : null,
  tagList: typeof nativeTagList === "function" ? nativeTagList : null,
  tagSheets: typeof nativeTagSheets === "function" ? nativeTagSheets : null,
  sheetDetail: typeof nativeSheetDetail === "function" ? nativeSheetDetail : null,
  sheetId: typeof nativeSheetId === "function" ? nativeSheetId : null,
  importSheet: typeof nativeImportSheet === "function" ? nativeImportSheet : null };
})();

NP["wy"] = (function () {
var SRC = "wy";
var SRC_ID_TYPE = "songid";
var PLUGIN = {"platform":"神·综合音源","version":"1.0.0"};


var NATIVE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
function hdr(x) { var o = { "User-Agent": NATIVE_UA, "accept-encoding": "identity" }; if (x) { for (var k in x) o[k] = x[k]; } return o; }
function jsonOf(d) {
  if (d && typeof d === "object") return d;
  var s = String(d == null ? "" : d).trim();
  if (!s) return null;
  var m = s.match(/^[A-Za-z0-9_$.]+\(([\s\S]*)\)\s*;?\s*$/);
  if (m) s = m[1];
  try { return JSON.parse(s); } catch (e) { return null; }
}
function txt(s) {
  return String(s == null ? "" : s)
    .replace(/<em>|<\/em>|<br\/>|<br>/g, "")
    .replace(/&#(\d+);/g, function (m2, d) { return String.fromCharCode(+d); })
    .replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}
function secs(v) {
  v = Number(v) || 0;
  return v > 3000 ? Math.round(v / 1000) : Math.round(v);
}
function decMusic(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title); o.artist = txt(o.artist); o.album = txt(o.album);
  o.duration = secs(o.duration || 0);
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId;
  o.lxIdType = SRC_ID_TYPE;
  return o;
}


function tidyList(list, artistName) {
  var seen = {}, out = [];
  (list || []).forEach(function (it) {
    if (!it) return;
    var id = String(it.lxId || it.id || it.songmid || it.hash || it.copyrightId || "");
    var tt = String(it.title || it.name || "");
    if (!id || !tt) return;
    var d = Number(it.duration) || 0;
    if (d > 0 && d < 20 && /铃声|彩铃|片段|试听|demo/i.test(tt)) return;
    if (seen[id]) return;
    seen[id] = 1;
    out.push(it);
  });
  var an = String(artistName || "").trim();
  if (an && out.length >= 5) {
    var hit = 0;
    out.forEach(function (x) { if (String(x.artist || "").indexOf(an) >= 0) hit++; });
    

    if (hit / out.length >= 0.6) {
      var kept = out.filter(function (x) { return String(x.artist || "").indexOf(an) >= 0; });
      if (kept.length >= 3) out = kept;
    }
  }
  return out;
}
function decSheet(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title); o.artist = txt(o.artist); o.description = txt(o.description);
  o.coverImg = o.coverImg || o.artwork || "";
  o.artwork = o.artwork || o.coverImg || "";
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId;
  return o;
}


function decArtist(o) {
  o.platform = PLUGIN.platform;
  o.name = txt(o.name || o.title);
  o.avatar = o.avatar || o.artwork || "";
  o.description = txt(o.description || "");
  if (o.fans === undefined) o.fans = 0;
  if (o.worksNum === undefined) o.worksNum = 0;
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId; o.lxIdType = SRC_ID_TYPE;
  return o;
}


function decAlbum(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title || o.name);
  o.artist = txt(o.artist);
  o.description = txt(o.description || "");
  o.artwork = o.artwork || o.coverImg || "";
  o.coverImg = o.coverImg || o.artwork || "";
  if (o.worksNum === undefined) o.worksNum = 0;
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId; o.lxIdType = SRC_ID_TYPE;
  return o;
}


function sameName(a, b) {
  function n(s) {
    return String(s == null ? "" : s).toLowerCase()
      .replace(/[\[(\u3010][^\])\u3011]*[\])\u3011]/g, "")
      .replace(/[\s\u3000]+/g, "").replace(/[·・.,，、'"]/g, "");
  }
  var x = n(a), y = n(b);
  if (!x || !y) return false;
  return x === y || x.indexOf(y) >= 0 || y.indexOf(x) >= 0;
}


var SHEET_CACHE = {};
function cacheGet(k) { var c = SHEET_CACHE[k]; return (c && Date.now() - c.t < 300000) ? c.d : null; }
function cacheSet(k, d) { SHEET_CACHE[k] = { t: Date.now(), d: d }; return d; }
function slicePage(all, page, limit) {
  all = all || [];
  page = Math.max(1, page || 1); limit = limit || 30;
  var start = (page - 1) * limit;
  return { data: all.slice(start, start + limit), isEnd: start + limit >= all.length };
}
function numId(s, min) {
  var m = String(s || "").replace(/[^\d]/g, " ").match(new RegExp("\\d{" + (min || 6) + ",}"));
  return m ? m[0] : null;
}




var WY_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.0 Mobile/15E148 Safari/604.1";
function wyHdr(referer) { return { "User-Agent": WY_UA, Referer: referer || "https://music.163.com/", Cookie: "os=pc; appver=8.9.70;", "accept-encoding": "identity" }; }
async function wyGet(url, params, referer) {
  

  var urls = [url];
  var alt = String(url)
    .replace("/api/search/get/web", "/api/v1/search/get")
    .replace("/api/v3/playlist/detail", "/api/v1/playlist/detail")
    .replace("/api/song/detail", "/api/v1/song/detail")
    .replace("/api/album/", "/api/v1/album/")
    .replace("/api/artist/", "/api/v1/artist/");
  if (alt !== url) urls.push(alt);
  var last = null;
  for (var ui = 0; ui < urls.length; ui++) {
    for (var attempt = 0; attempt < 2; attempt++) {
      var r = await axios.get(urls[ui], { params: params, headers: wyHdr(referer), timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
      var b = jsonOf(r.data) || {};
      

      if (b && (b.code === -462 || b.code === 400 && /blockText|verify/i.test(String(r.data)) || (b.code && b.code !== 200 && b.code !== 0))) {
        last = new Error("网易云: 触发风控(需人机验证/临时限流), 换网络或稍后再试");
        if (attempt === 0) { await new Promise(function (ok) { setTimeout(ok, 400); }); continue; }
        break;
      }
      

      if (b && b.result && b.result.playlist && !b.playlist) b.playlist = b.result.playlist;
      return b;
    }
  }
  throw last || new Error("网易云: 请求失败");
}
function wyMusic(it) {
  var ar = (it.ar || it.artists || []).map(function (x) { return x.name; }).filter(Boolean).join(" / ");
  var al = it.al || it.album || {};
  return decMusic({ id: String(it.id), lxId: String(it.id), title: it.name, artist: ar, album: al.name, artwork: al.picUrl || al.picStr || undefined, duration: secs(it.dt || it.duration || 0), wyFee: it.fee || 0 });
}
async function nativeSearch(query, page, limit) {
  var body = await wyGet("https://music.163.com/api/search/get/web", { s: query, type: 1, offset: (page - 1) * limit, limit: limit, csrf_token: "" });
  var res = body.result || {};
  var data = (res.songs || []).map(function (it) {
    var al = it.album || {};
    return decMusic({ id: String(it.id), lxId: String(it.id), title: it.name, artist: (it.artists || []).map(function (x) { return x.name; }).join(" / "), album: al.name, artwork: al.picUrl || undefined, duration: secs(it.duration), txSize128: 0, wyFee: it.fee || 0 });
  });
  if (!data.length) return { isEnd: true, data: [] };
  return { isEnd: data.length < limit, data: data };
}
async function nativeSheetSearch(query, page, limit) {
  

  var b = await wyGet("https://music.163.com/api/search/get/web", { s: query, type: 1000, offset: (page - 1) * limit, limit: limit });
  var res = (b && b.result) || {};
  var data = (res.playlists || []).map(function (p) {
    return decSheet({ id: String(p.id), lxId: String(p.id), title: p.name, artist: (p.creator || {}).nickname || "", description: p.description || "", worksNum: p.trackCount || 0, playCount: p.playCount, coverImg: p.coverImgUrl, artwork: p.coverImgUrl });
  });
  return { isEnd: data.length === 0 || page * limit >= (res.playlistCount || 0), data: data };
}
async function nativeArtistSearch(query, page, limit) {
  var body = await wyGet("https://music.163.com/api/search/get/web", { s: query, type: 100, offset: (page - 1) * limit, limit: limit, csrf_token: "" });
  var arr = (((body || {}).result || {}).artists) || [];
  var data = arr.map(function (a) {
    if (a.id == null) return null;
    return decArtist({
      id: String(a.id), lxId: String(a.id), name: a.name,
      avatar: a.picUrl || a.img1v1Url, description: a.briefDesc,
      fans: parseInt(a.fansSize || a.fans, 10) || 0,
      worksNum: parseInt(a.musicSize, 10) || 0, albumSize: parseInt(a.albumSize, 10) || 0
    });
  }).filter(Boolean);
  if (!data.length) return { isEnd: true, data: [] };
  return { isEnd: data.length < limit || page * limit >= (parseInt(((body || {}).result || {}).artistCount, 10) || 0), data: data };
}
async function nativeArtistWorks(artist, page, limit) {
  var id = String((artist && (artist.lxId || artist.id)) || "");
  if (!id) throw new Error("网易云: 缺少歌手 id");
  var body = await wyGet("https://music.163.com/api/v1/artist/songs", { id: id, limit: limit, offset: (page - 1) * limit });
  var data = (body.songs || []).map(wyMusic).filter(Boolean);
  if (!data.length) return { isEnd: true, data: [] };
  

  return { isEnd: body.more === false || data.length < limit, data: data };
}
async function nativeArtistAlbums(artist, page, limit) {
  

  var id = String((artist && (artist.lxId || artist.id)) || "");
  if (!id) throw new Error("网易云: 缺少歌手 id");
  var rn = limit || 30, offset = ((page || 1) - 1) * rn;
  var body = await wyGet("https://music.163.com/api/artist/albums/" + id, { limit: rn, offset: offset });
  var list = body.hotAlbums || [];
  var data = list.map(function (al) {
    if (al.id == null) return null;
    return decAlbum({
      id: String(al.id), lxId: String(al.id), title: al.name,
      artist: txt(al.artistName || ((al.artist && al.artist.name) || (Array.isArray(al.artists) ? al.artists.map(function (a0) { return a0.name; }).join(" / ") : ""))),
      artwork: al.picUrl || al.blurPicUrl, description: al.description, worksNum: parseInt(al.size, 10) || 0,
      date: al.publishTime ? new Date(Number(al.publishTime)).toISOString().slice(0, 10) : ""
    });
  }).filter(Boolean);
  return { isEnd: data.length < rn || body.more === false, data: data };
}
async function nativeAlbumSearch(query, page, limit) {
  var body = await wyGet("https://music.163.com/api/search/get/web", { s: query, type: 10, offset: (page - 1) * limit, limit: limit, csrf_token: "" });
  var res = (body || {}).result || {};
  var data = (res.albums || []).map(function (al) {
    if (al.id == null) return null;
    var artist = al.artist ? al.artist.name : (Array.isArray(al.artists) ? al.artists.map(function (a0) { return a0.name; }).join(" / ") : "");
    return decAlbum({
      id: String(al.id), lxId: String(al.id), title: al.name, artist: artist,
      artwork: al.picUrl || al.blurPicUrl, description: al.description,
      worksNum: parseInt(al.size, 10) || 0,
      date: al.publishTime ? new Date(Number(al.publishTime)).toISOString().slice(0, 10) : ""
    });
  }).filter(Boolean);
  

  var q0 = String(query || "").trim();
  data.sort(function (x, y) {
    function sc(v) { return (v.artist ? 4 : 0) + (txt(v.title) === q0 ? 3 : 0) + Math.min(parseInt(v.worksNum, 10) || 0, 20) / 20; }
    return sc(y) - sc(x);
  });
  if (!data.length) return { isEnd: true, data: [] };
  return { isEnd: data.length < limit || page * limit >= (parseInt(res.albumCount, 10) || 0), data: data };
}
async function nativeAlbumInfo(album, page, limit) {
  var id = String((album && (album.lxId || album.id)) || "");
  if (!id) throw new Error("网易云: 缺少专辑 id");
  var body = await wyGet("https://music.163.com/api/album/" + id, {});
  var al = body.album || {};
  

  var songs = ((al.songs && al.songs.length ? al.songs : body.songs) || []).map(wyMusic).filter(Boolean);
  if (!songs.length) throw new Error("网易云: 专辑曲目为空(可能已下架或需要登录)");
  var pg = slicePage(songs, page, limit || 50);
  var artist = (al.artist || {}).name || ((al.artists || [])[0] || {}).name || "";
  return {
    musicList: pg.data, isEnd: pg.isEnd,
    albumItem: Object.assign({}, album, { title: txt(al.name || ""), artist: txt(artist), description: txt(al.description || ""), worksNum: songs.length, artwork: al.picUrl || al.blurPicUrl, date: al.publishTime ? new Date(Number(al.publishTime)).toISOString().slice(0, 10) : "" })
  };
}
async function nativeLyric(musicItem) {
  var b = await wyGet("https://music.163.com/api/song/lyric", { id: String(musicItem.lxId || musicItem.id), lv: 1, kv: 1, tv: -1, csrf_token: "" });
  var lrc = ((b.lrc || {}).lyric) || "";
  var trans = ((b.trans || {}).lyric) || "";
  if (!isLrc(lrc)) return null;
  return trans ? { lrc: lrc, trans: trans } : lrc;
}
async function nativeResolve(musicItem, quality) {
  var id = String(musicItem.lxId || musicItem.id);
  var ladder = quality === "low" ? [128000] : (quality === "standard" ? [320000, 192000, 128000] : [999000, 320000, 128000]);
  var lastErr = null;
  for (var i = 0; i < ladder.length; i++) {
    var br = ladder[i];
    var b = await wyGet("https://music.163.com/api/song/enhance/player/url", { ids: "[" + id + "]", br: br });
    var it0 = ((b.data || [])[0]) || {};
    if (it0.url) {
      

      var lv = String(it0.level || "");
      var mq = /hires|jymaster|flac24bit/i.test(lv) ? "super"
        : (/flac|lossless|exhigh/i.test(lv) || br >= 999000) ? "high"
          : br >= 320000 ? "standard" : "low";
      

      return { url: it0.url, quality: mq, realBr: it0.br || br, level: it0.level, duration: Math.round((Number(it0.time) || 0) / 1000), trial: !!(it0.freeTrialInfo) };
    }
    if (it0.code === -110 || +it0.fee === 1) throw new Error("网易云: 该曲目需要 VIP/付费(fee=" + it0.fee + ", code=" + it0.code + ")");
    lastErr = new Error("网易云: 无播放地址(url=null, code=" + it0.code + ", fee=" + it0.fee + ")");
    if (br === 128000) break;
  }
  throw lastErr || new Error("网易云取链失败");
}
var WY_HOT_BOARD = { "19723756": 1, "3779629": 1, "2884035": 1, "3778678": 1 };
async function nativeBoardList() {
  var body = await wyGet("https://music.163.com/api/toplist", {}, "https://y.music.163.com/");
  var list = body.list || [];
  if (!list.length) throw new Error("网易云榜单列表为空");
  var g1 = [], g2 = [], g3 = [];
  list.forEach(function (t) {
    var it = { id: String(t.id), platform: PLUGIN.platform, source: SRC, title: txt(t.name), description: txt((t.description || "") + (t.updateFrequency ? " (" + t.updateFrequency + ")" : "")), coverImg: t.coverImgUrl, artwork: t.coverImgUrl, worksNum: t.trackCount };
    if (WY_HOT_BOARD[String(t.id)]) g1.push(it);
    else if (/^网易云/.test(String(t.name || ""))) g2.push(it);
    else g3.push(it);
  });
  return [{ title: "云音乐榜", data: g1 }, { title: "特色榜", data: g2 }, { title: "全球榜", data: g3 }].filter(function (g) { return g.data.length; });
}
async function nativeBoardSongs(board, page, limit) {
  var all = cacheGet("wyb" + board.id);
  if (!all) {
    var body = await wyGet("https://music.163.com/api/v3/playlist/detail", { id: board.id, n: 200, s: 0 }, "https://y.music.163.com/");
    var pl = body.playlist || {};
    if (!pl.id) throw new Error("网易云: 榜单详情为空(id=" + board.id + ")");
    all = (pl.tracks || []).map(wyMusic);
    cacheSet("wyb" + board.id, all);
  }
  var p = slicePage(all, page, limit || 30);
  return { musicList: p.data, isEnd: p.isEnd };
}
async function nativeTagList() {
  var body = await wyGet("https://music.163.com/api/playlist/catalogue", {});
  var cats = body.categories || {};
  var sub = body.sub || [];
  var data = Object.keys(cats).map(function (k) {
    return { title: txt(cats[k]), data: sub.filter(function (t) { return String(t.category) === k; }).map(function (t) { return { id: String(t.name), title: txt(t.name), platform: PLUGIN.platform }; }) };
  }).filter(function (g) { return g.data.length; });
  var pinned = sub.filter(function (t) { return t.hot; }).slice(0, 6).map(function (t) { return { id: String(t.name), title: txt(t.name), platform: PLUGIN.platform }; });
  if (!pinned.length) pinned = [{ id: "全部", title: "全部", platform: PLUGIN.platform }];
  return { pinned: pinned, data: data };
}
async function nativeTagSheets(tag, page, limit) {
  var rn = limit || 20; page = page || 1; tag = tag || {};
  var body = await wyGet("https://music.163.com/api/playlist/list", { cat: tag.id || "全部", order: "hot", offset: (page - 1) * rn, limit: rn, total: "true", csrf_token: "" });
  var data = (body.playlists || []).map(function (p) {
    return decSheet({ id: String(p.id), lxId: String(p.id), title: p.name, artist: (p.creator || {}).nickname || "", description: p.description || "", worksNum: p.trackCount || 0, playCount: p.playCount, createTime: p.createTime, createUserId: p.userId, coverImg: p.coverImgUrl, artwork: p.coverImgUrl });
  });
  return { isEnd: data.length === 0 || body.more === false || page * rn >= (+body.total || 0), data: data };
}
async function nativeSheetDetail(sheet, page, limit) {
  var sid = String((sheet || {}).id);
  page = page || 1; limit = Math.min(limit || 30, 200);
  var all = cacheGet("wys" + sid);
  if (!all) {
    

    var body = await wyGet("https://music.163.com/api/v3/playlist/detail", { id: sid, n: 200, s: 0 });
    var pl = body.playlist || body;
    if (!pl.id && !(pl.tracks || []).length) throw new Error("网易云: 没取到歌单(可能已删除或 id 不对)");
    var first = (pl.tracks || []).map(wyMusic);
    var tids = (pl.trackIds || []).map(function (x) { return String(x.id || x); }).filter(Boolean);
    all = {
      sheetItem: { title: txt(pl.name || ""), artist: txt((pl.creator || {}).nickname || ""), description: txt(pl.description || ""), worksNum: pl.trackCount || tids.length || first.length, playCount: pl.playCount, coverImg: pl.coverImgUrl, artwork: pl.coverImgUrl },
      first: first, trackIds: tids
    };
    cacheSet("wys" + sid, all);
  }
  var start = (page - 1) * limit, end = start + limit;
  var total = all.trackIds.length || all.first.length;
  var list;
  if (end <= all.first.length) {
    list = all.first.slice(start, end);
  } else if (all.trackIds.length) {
    var want = all.trackIds.slice(start, end), got = [];
    for (var i = 0; i < want.length; i += 200) {
      var chunk = want.slice(i, i + 200);
      var b2 = await wyGet("https://music.163.com/api/song/detail/", { ids: "[" + chunk.join(",") + "]", csrf_token: "" });
      

      got = got.concat(b2.songs || b2.result || []);
    }
    var map = {};
    got.forEach(function (x) { map[String(x.id)] = x; });
    list = want.map(function (id) { return map[id] ? wyMusic(map[id]) : null; }).filter(Boolean);
  } else {
    list = all.first.slice(start, end);
  }
  return { sheetItem: Object.assign({}, sheet, all.sheetItem), musicList: list, isEnd: end >= total || !list.length };
}
function nativeSheetId(urlLike) {
  var s = String(urlLike || "").trim();
  if (/^\d{5,}$/.test(s)) return s;
  var t = s.replace(/&amp;/g, "&");
  try { t = decodeURIComponent(t); } catch (e) {}
  

  var m = /[?&#](?:id|playlistid|pid)=([0-9]{5,})/i.exec(t) || /\/playlist\/([0-9]{5,})/i.exec(t);
  if (m) return m[1];
  if (!/163\.com/i.test(t)) return null;
  m = /([0-9]{5,})/.exec(t);
  return m ? m[1] : null;
}


async function nativeGetSheetInfo(sheetItem, page) {
  var r = await nativeSheetDetail(sheetItem || {}, page || 1, 30);
  return { isEnd: r.isEnd, musicList: r.musicList, sheetItem: r.sheetItem };
}


async function nativeSheetIdFromUrl(urlLike) {
  var s = String(urlLike || "").trim();
  

  if (/songDetail|[?&#]hash=[0-9A-Fa-f]{32}|play_detail\/|musicId=\d+/i.test(s) && !/playlist|special|taoge|disstid/i.test(s)) {
    throw new Error("这是单曲链接，请点「导入单曲」；歌单请粘贴歌单分享链接");
  }
  var p = imParseSheetLink(s);
  if (p && p.id) {
    if (p.source && p.source !== SRC) throw new Error("这是" + imSrcLabel(p.source) + "的歌单链接，请用「" + imSrcLabel(p.source) + "」插件导入");
    return p.id;
  }
  if (/^https?:\/\//i.test(s)) {
    var q = await imExpandShare(s, "sheet");
    if (q && q.id) {
      if (q.source && q.source !== SRC) throw new Error("这是" + imSrcLabel(q.source) + "的歌单链接，请用「" + imSrcLabel(q.source) + "」插件导入");
      return q.id;
    }
  }
  return nativeSheetId(s);
}
async function nativeImportSheet(urlLike) {
  var sid = await nativeSheetIdFromUrl(urlLike);
  if (!sid) throw new Error("识别不出 网易云音乐 歌单ID: 请粘贴 网易云音乐 的歌单分享链接或纯数字ID");
  var limit = 200, MAX_TRACKS = 2000, deadline = Date.now() + 60000;
  var first = await nativeSheetDetail({ id: sid }, 1, limit);
  var all = ((first && first.musicList) || []).slice();
  if (first && !first.isEnd) {
    var total = parseInt((first.sheetItem || {}).worksNum, 10) || 0;
    var eff = Math.min(limit, ((first.musicList || []).length) || limit);
    if (total > eff) {
      

      var pages = Math.min(60, Math.ceil(total / eff), Math.ceil((MAX_TRACKS - all.length) / eff) + 1);
      var pageResults = new Array(pages + 1);
      var nextPage = 2;
      async function worker() {
        while (true) {
          var p = nextPage++;
          if (p > pages || Date.now() > deadline) break;
          try { pageResults[p] = await nativeSheetDetail({ id: sid }, p, eff); }
          catch (e) { console.warn("[convert] 歌单第 " + p + " 页失败:", e && e.message); pageResults[p] = null; }
        }
      }
      var workers = [];
      for (var w = 0; w < Math.min(4, pages - 1); w++) workers.push(worker());
      await Promise.all(workers);
      for (var p2 = 2; p2 <= pages; p2++) {
        var pr = pageResults[p2];
        if (pr && pr.musicList && pr.musicList.length) all = all.concat(pr.musicList);
      }
    } else {
      

      var page = 2, guard = 0;
      while (guard++ < 60 && all.length < MAX_TRACKS && Date.now() < deadline) {
        var r = await nativeSheetDetail({ id: sid }, page, eff);
        var got = (r && r.musicList) || [];
        if (!got.length) break;
        all = all.concat(got);
        if (r.isEnd) break;
        page++;
      }
    }
  }
  all = all.slice(0, MAX_TRACKS);
  var seen = {}, out = [];
  all.forEach(function (m) {
    var k = String(m.id || m.lxId || "") + "|" + String(m.lxSource || "");
    if (!k || seen[k]) return;
    seen[k] = 1; out.push(m);
  });
  if (!out.length) throw new Error("歌单里没有取到歌曲(可能已删除、私密或需要登录)");
  return out;
}
return { key: "wy", full: "网易云",
  search: typeof nativeSearch === "function" ? nativeSearch : null,
  sheetSearch: typeof nativeSheetSearch === "function" ? nativeSheetSearch : null,
  artistSearch: typeof nativeArtistSearch === "function" ? nativeArtistSearch : null,
  artistWorks: typeof nativeArtistWorks === "function" ? nativeArtistWorks : null,
  artistAlbums: typeof nativeArtistAlbums === "function" ? nativeArtistAlbums : null,
  albumSearch: typeof nativeAlbumSearch === "function" ? nativeAlbumSearch : null,
  albumInfo: typeof nativeAlbumInfo === "function" ? nativeAlbumInfo : null,
  lyric: typeof nativeLyric === "function" ? nativeLyric : null,
  resolve: typeof nativeResolve === "function" ? nativeResolve : null,
  boardList: typeof nativeBoardList === "function" ? nativeBoardList : null,
  boardSongs: typeof nativeBoardSongs === "function" ? nativeBoardSongs : null,
  tagList: typeof nativeTagList === "function" ? nativeTagList : null,
  tagSheets: typeof nativeTagSheets === "function" ? nativeTagSheets : null,
  sheetDetail: typeof nativeSheetDetail === "function" ? nativeSheetDetail : null,
  sheetId: typeof nativeSheetId === "function" ? nativeSheetId : null,
  importSheet: typeof nativeImportSheet === "function" ? nativeImportSheet : null };
})();

NP["kg"] = (function () {
var SRC = "kg";
var SRC_ID_TYPE = "hash";
var PLUGIN = {"platform":"神·综合音源","version":"1.0.0"};


var NATIVE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
function hdr(x) { var o = { "User-Agent": NATIVE_UA, "accept-encoding": "identity" }; if (x) { for (var k in x) o[k] = x[k]; } return o; }
function jsonOf(d) {
  if (d && typeof d === "object") return d;
  var s = String(d == null ? "" : d).trim();
  if (!s) return null;
  var m = s.match(/^[A-Za-z0-9_$.]+\(([\s\S]*)\)\s*;?\s*$/);
  if (m) s = m[1];
  try { return JSON.parse(s); } catch (e) { return null; }
}
function txt(s) {
  return String(s == null ? "" : s)
    .replace(/<em>|<\/em>|<br\/>|<br>/g, "")
    .replace(/&#(\d+);/g, function (m2, d) { return String.fromCharCode(+d); })
    .replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}
function secs(v) {
  v = Number(v) || 0;
  return v > 3000 ? Math.round(v / 1000) : Math.round(v);
}
function decMusic(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title); o.artist = txt(o.artist); o.album = txt(o.album);
  o.duration = secs(o.duration || 0);
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId;
  o.lxIdType = SRC_ID_TYPE;
  return o;
}


function tidyList(list, artistName) {
  var seen = {}, out = [];
  (list || []).forEach(function (it) {
    if (!it) return;
    var id = String(it.lxId || it.id || it.songmid || it.hash || it.copyrightId || "");
    var tt = String(it.title || it.name || "");
    if (!id || !tt) return;
    var d = Number(it.duration) || 0;
    if (d > 0 && d < 20 && /铃声|彩铃|片段|试听|demo/i.test(tt)) return;
    if (seen[id]) return;
    seen[id] = 1;
    out.push(it);
  });
  var an = String(artistName || "").trim();
  if (an && out.length >= 5) {
    var hit = 0;
    out.forEach(function (x) { if (String(x.artist || "").indexOf(an) >= 0) hit++; });
    

    if (hit / out.length >= 0.6) {
      var kept = out.filter(function (x) { return String(x.artist || "").indexOf(an) >= 0; });
      if (kept.length >= 3) out = kept;
    }
  }
  return out;
}
function decSheet(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title); o.artist = txt(o.artist); o.description = txt(o.description);
  o.coverImg = o.coverImg || o.artwork || "";
  o.artwork = o.artwork || o.coverImg || "";
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId;
  return o;
}


function decArtist(o) {
  o.platform = PLUGIN.platform;
  o.name = txt(o.name || o.title);
  o.avatar = o.avatar || o.artwork || "";
  o.description = txt(o.description || "");
  if (o.fans === undefined) o.fans = 0;
  if (o.worksNum === undefined) o.worksNum = 0;
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId; o.lxIdType = SRC_ID_TYPE;
  return o;
}


function decAlbum(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title || o.name);
  o.artist = txt(o.artist);
  o.description = txt(o.description || "");
  o.artwork = o.artwork || o.coverImg || "";
  o.coverImg = o.coverImg || o.artwork || "";
  if (o.worksNum === undefined) o.worksNum = 0;
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId; o.lxIdType = SRC_ID_TYPE;
  return o;
}


function sameName(a, b) {
  function n(s) {
    return String(s == null ? "" : s).toLowerCase()
      .replace(/[\[(\u3010][^\])\u3011]*[\])\u3011]/g, "")
      .replace(/[\s\u3000]+/g, "").replace(/[·・.,，、'"]/g, "");
  }
  var x = n(a), y = n(b);
  if (!x || !y) return false;
  return x === y || x.indexOf(y) >= 0 || y.indexOf(x) >= 0;
}


var SHEET_CACHE = {};
function cacheGet(k) { var c = SHEET_CACHE[k]; return (c && Date.now() - c.t < 300000) ? c.d : null; }
function cacheSet(k, d) { SHEET_CACHE[k] = { t: Date.now(), d: d }; return d; }
function slicePage(all, page, limit) {
  all = all || [];
  page = Math.max(1, page || 1); limit = limit || 30;
  var start = (page - 1) * limit;
  return { data: all.slice(start, start + limit), isEnd: start + limit >= all.length };
}
function numId(s, min) {
  var m = String(s || "").replace(/[^\d]/g, " ").match(new RegExp("\\d{" + (min || 6) + ",}"));
  return m ? m[0] : null;
}


function kgHdr(extra) { return hdr(Object.assign({ Referer: "https://www.kugou.com/", "KG-RC": "1", "KG-THash": "expand_search_manager.cpp:852736169:451", "User-Agent": "KuGou2012-9020-ExpandSearchManager" }, extra || {})); }
async function kgGet(url, params, extra) {
  var r = await axios.get(url, { params: params, headers: kgHdr(extra), timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
  var b = jsonOf(r.data);
  if (!b) throw new Error("酷狗接口返回非 JSON: " + String(r.data).slice(0, 40));
  return b;
}
function kgPic(u) { return u ? String(u).replace(/\{size\}/g, "480") : undefined; }
async function nativeSearch(query, page, limit) {
  

  var body = null;
  for (var attempt = 0; attempt < 2; attempt++) {
    body = await kgGet("https://songsearch.kugou.com/song_search_v2", { keyword: query, page: page, pagesize: limit, platform: "WebFilter", clientver: "9108", userid: 0, area_code: 1, filter: 2 });
    if ((((body || {}).data || {}).lists || []).length) break;
    if (attempt === 0) await new Promise(function (ok) { setTimeout(ok, 300); });
  }
  var d = body.data || {};
  var data = (d.lists || []).map(function (it) {
    var hash = String(it.FileHash || "");
    if (!hash) return null;
    return decMusic({
      id: hash, lxId: hash, lxHash: hash, kgHQHash: it.HQFileHash || "", kgSQHash: it.SQFileHash || "", kgSongID: it.SongID,
      title: it.OriSongName || it.SongName, artist: it.SingerName || (it.Singers || []).map(function (x) { return x.name || x.SingerName; }).join(" / "),
      album: it.AlbumName, artwork: kgPic(it.Image), duration: parseInt(it.Duration, 10) || 0
    });
  }).filter(Boolean);
  if (!data.length) return { isEnd: true, data: [] };
  return { isEnd: data.length < limit || page * limit >= (d.total || 0), data: data };
}
async function nativeSheetSearch(query, page, limit) {
  var body = await kgGet("http://mobilecdn.kugou.com/api/v3/search/special", { format: "json", keyword: query, page: page, pagesize: limit, showtype: 1 });
  var d = body.data || {};
  var data = (d.info || []).map(function (it) {
    return decSheet({ id: String(it.specialid), lxId: String(it.specialid), title: it.specialname, artist: it.nickname, description: it.intro, worksNum: parseInt(it.songcount, 10) || 0, playCount: it.playcount, coverImg: kgPic(it.imgurl), artwork: kgPic(it.imgurl) });
  });
  return { isEnd: data.length === 0 || page * limit >= (d.total || 0), data: data };
}
async function nativeArtistSearch(query, page, limit) {
  var body = await kgGet("http://mobilecdn.kugou.com/api/v3/search/singer", { format: "json", keyword: query, page: 1, pagesize: 20, showtype: 1 });
  

  var arr = Array.isArray(body.data) ? body.data : ((body.data || {}).info || []);
  var all = arr.map(function (it) {
    var id = String(it.singerid || "");
    if (!id) return null;
    return decArtist({ id: id, lxId: id, name: it.singername, avatar: kgPic(it.imgurl || it.singer_img) });
  }).filter(Boolean);
  var start = (page - 1) * limit;
  var data = all.slice(start, start + limit);
  

  await Promise.all(data.map(function (it) {
    return kgGet("http://mobilecdn.kugou.com/api/v3/singer/info", { singerid: it.id }).then(function (b) {
      var d2 = b.data || {};
      if (!it.avatar) it.avatar = kgPic(d2.imgurl) || "";
      it.worksNum = parseInt(d2.songcount, 10) || it.worksNum;
      it.albumSize = parseInt(d2.albumcount, 10) || it.albumSize || 0;
    }).catch(function () { });
  }));
  if (!data.length) return { isEnd: true, data: [] };
  return { isEnd: start + limit >= all.length, data: data };
}
async function nativeArtistWorks(artist, page, limit) {
  var id = String((artist && (artist.lxId || artist.id)) || "");
  if (!id) throw new Error("酷狗: 缺少歌手 id");
  var body = await kgGet("http://mobilecdn.kugou.com/api/v3/singer/song", { singerid: id, page: page, pagesize: limit, sort: 1, version: "9108", plat: 0, area_code: 1 });
  var d = body.data || {};
  var data = (d.info || []).map(function (it) {
    var hash = String(it.hash || "");
    if (!hash) return null;
    var parts = String(it.filename || "").split(" - ");
    return decMusic({
      id: hash, lxId: hash, lxHash: hash, kgHQHash: it["320hash"] || it.hqhash || "", kgSQHash: it.sqhash || "",
      title: parts.length > 1 ? parts.slice(1).join(" - ") : it.songname,
      artist: (it.authors || []).map(function (a) { return a.author_name; }).join(" / ") || parts[0] || txt((artist && artist.name) || ""),
      album: it.album_name || "", artwork: kgPic(it.album_sizable_cover || it.imgurl), duration: parseInt(it.duration, 10) || 0
    });
  }).filter(Boolean);
  if (!data.length) return { isEnd: true, data: [] };
  return { isEnd: data.length < limit || page * limit >= (parseInt(d.total, 10) || 0), data: data };
}
async function nativeArtistAlbums(artist, page, limit) {
  var id = String((artist && (artist.lxId || artist.id)) || "");
  if (!id) throw new Error("酷狗: 缺少歌手 id");
  var ps = limit || 30;
  var body = await kgGet("http://mobilecdn.kugou.com/api/v3/singer/album", {
    singerid: id, page: page || 1, pagesize: ps, version: "9108", plat: 0, area_code: 1
  });
  var d = body.data || {};
  var data = (d.info || []).map(function (it) {
    var aid = String(it.albumid || "");
    if (!aid) return null;
    return decAlbum({
      id: aid, lxId: aid, title: it.albumname, artist: it.singername || txt((artist && artist.name) || ""),
      artwork: kgPic(it.imgurl), description: it.intro, worksNum: parseInt(it.songcount, 10) || 0,
      date: String(it.publishtime || "").slice(0, 10)
    });
  }).filter(Boolean);
  var total = parseInt(d.total, 10) || 0;
  return { isEnd: !data.length || data.length < ps || (page || 1) * ps >= total, data: data };
}
async function nativeAlbumSearch(query, page, limit) {
  var body = await kgGet("http://mobilecdn.kugou.com/api/v3/search/album", { format: "json", keyword: query, page: page, pagesize: limit });
  var d = body.data || {};
  var data = (d.info || []).map(function (it) {
    var id = String(it.albumid || "");
    if (!id) return null;
    return decAlbum({
      id: id, lxId: id, title: it.albumname, artist: it.singername,
      artwork: kgPic(it.imgurl), description: it.intro,
      worksNum: parseInt(it.songcount, 10) || 0, date: String(it.publishtime || "").slice(0, 10)
    });
  }).filter(Boolean);
  if (!data.length) return { isEnd: true, data: [] };
  return { isEnd: data.length < limit || page * limit >= (parseInt(d.total, 10) || 0), data: data };
}
async function nativeAlbumInfo(album, page, limit) {
  var id = String((album && (album.lxId || album.id)) || "");
  if (!id) throw new Error("酷狗: 缺少专辑 id");
  var pair = await Promise.all([
    kgGet("http://mobilecdn.kugou.com/api/v3/album/song", { albumid: id, page: page, pagesize: limit, version: "9108", plat: 0, area_code: 1, with_res_tag: 0 }),
    kgGet("http://mobilecdn.kugou.com/api/v3/album/info", { albumid: id }).catch(function () { return {}; })
  ]);
  var d = (pair[0] && pair[0].data) || {};
  var meta = (pair[1] && pair[1].data) || {};
  var data = (d.info || []).map(function (it) {
    var hash = String(it.hash || "");
    if (!hash) return null;
    var parts = String(it.filename || "").split(" - ");
    return decMusic({
      id: hash, lxId: hash, lxHash: hash, kgHQHash: it["320hash"] || "", kgSQHash: it.sqhash || "",
      title: parts.length > 1 ? parts.slice(1).join(" - ") : it.songname,
      artist: (it.authors || []).map(function (a) { return a.author_name; }).join(" / ") || parts[0] || "",
      album: it.album_name || meta.albumname || "", artwork: kgPic(it.album_sizable_cover || meta.imgurl), duration: parseInt(it.duration, 10) || 0
    });
  }).filter(Boolean);
  var total = parseInt(d.total, 10) || parseInt(meta.songcount, 10) || 0;
  return {
    musicList: data, isEnd: !data.length || (total ? page * limit >= total : data.length < limit),
    albumItem: Object.assign({}, album, { title: txt(meta.albumname || ""), artist: txt(meta.singername || ""), description: txt(meta.intro || ""), artwork: kgPic(meta.imgurl), worksNum: total || (album && album.worksNum) || 0, date: String(meta.publishtime || "").slice(0, 10) })
  };
}
async function nativeLyric(musicItem) {
  var hash = String(musicItem.lxHash || musicItem.lxId || musicItem.id || "");
  var b = await kgGet("http://lyrics.kugou.com/search", { ver: 1, man: "yes", client: "pc", keyword: [musicItem.title, musicItem.artist].filter(Boolean).join(" "), hash: hash, timelength: Math.round((Number(musicItem.duration) || 0) * 1000), utf8: "utf8" }, { Referer: "http://www.kugou.com/" });
  var cands = (b && b.candidates) || [];
  if (!cands.length) return null;
  var want = normTitle(musicItem.title);
  var pick = cands.filter(function (c) { var s = normTitle(c.song); return s && want && (s.indexOf(want) >= 0 || want.indexOf(s) >= 0); })[0] || cands[0];
  var db = await kgGet("http://lyrics.kugou.com/download", { ver: 1, client: "pc", id: pick.id, accesskey: pick.accesskey, fmt: "lrc", charset: "utf8" }, { Referer: "http://www.kugou.com/" });
  if (!db.content) return null;
  var lrc = b64ToText(db.content, db.charset);
  return isLrc(lrc) ? lrc : null;
}
async function nativeResolve(musicItem, quality) {
  var base = String(musicItem.lxHash || musicItem.lxId || musicItem.id || "");
  var hq = String(musicItem.kgHQHash || "");
  var ladder = (quality === "low" || !hq) ? [base] : [hq, base];
  var lastErr = null;
  for (var i = 0; i < ladder.length; i++) {
    var b = await kgGet("http://m.kugou.com/app/i/getSongInfo.php", { cmd: "playInfo", hash: ladder[i] }, { Referer: "https://www.kugou.com/" });
    

    var kgSec = Math.round((Number(b.timelength) || 0) / 1000);
    var kgWant = Number(musicItem.duration) || 0;
    if (b.url && !(kgSec > 0 && kgWant >= 45 && kgSec < kgWant * 0.8)) return { url: b.url, quality: ladder[i] === hq ? "standard" : "low", backup: (b.backup_url || [])[0] || null, duration: kgSec || undefined };
    if (b.url) { lastErr = new Error("酷狗: 只返回 " + kgSec + "s 试听片段(会员曲)"); continue; }
    lastErr = new Error("酷狗: 无播放地址(" + (b.errcode !== undefined ? "errcode " + b.errcode : "空返回") + ", 多为 VIP)");
    if (b.errcode === 20010 || b.errcode === 30020) break;
  }
  throw lastErr || new Error("酷狗取链失败");
}
async function nativeBoardList() {
  var body = await kgGet("http://mobilecdnbj.kugou.com/api/v3/rank/list", { version: "9108", plat: 0, showtype: 2, parentid: 0, apiver: 6, area_code: 1, withsong: 0, with_res_tag: 0 });
  var info = ((body.data || {}).info) || [];
  if (!info.length) throw new Error("酷狗榜单列表为空");
  var bucket = { hot: [], feature: [], global: [] };
  info.forEach(function (x) {
    var c = +x.classify;
    var it = { id: String(x.rankid), platform: PLUGIN.platform, source: SRC, title: txt(x.rankname), description: txt(x.intro || ""), coverImg: kgPic(x.imgurl), artwork: kgPic(x.imgurl) };
    if (c === 1 || c === 2) bucket.hot.push(it); else if (c === 4) bucket.global.push(it); else bucket.feature.push(it);
  });
  return [{ title: "热门榜单", data: bucket.hot }, { title: "特色音乐榜", data: bucket.feature }, { title: "全球榜", data: bucket.global }].filter(function (g) { return g.data.length; });
}
async function nativeBoardSongs(board, page, limit) {
  var rn = limit || 30; page = page || 1;
  var body = await kgGet("http://mobilecdnbj.kugou.com/api/v3/rank/song", { version: "9108", ranktype: 0, plat: 0, pagesize: rn, area_code: 1, page: page, volid: 35050, rankid: board.id, with_res_tag: 0 });
  var d = body.data || {};
  var list = (d.info || []).map(function (it) {
    var hash = String(it.hash || "");
    return decMusic({
      id: hash, lxId: hash, lxHash: hash, kgHQHash: it["320hash"] || it.hqhash || "", kgSQHash: it.sqhash || "",
      title: String(it.filename || "").split(" - ").slice(1).join(" - ") || it.songname,
      artist: (it.authors || []).map(function (a) { return a.author_name; }).join(" / ") || String(it.filename || "").split(" - ")[0],
      

      album: it.album_name || it.remark || "", artwork: kgPic(typeof it.album_sizable_cover === "string" ? it.album_sizable_cover : "") || (it.album_id ? "http://imge.kugou.com/stdmusic/480/" + it.album_id + ".jpg" : ""), duration: parseInt(it.duration, 10) || 0
    });
  });
  return { musicList: list, isEnd: list.length === 0 || page * rn >= (parseInt(d.total, 10) || 0) };
}
var KG_TAGS = ["华语", "欧美", "日语", "韩语", "古风", "流行", "说唱", "民谣", "电子", "摇滚", "网络", "影视原声", "情歌", "深夜", "学习"];
async function nativeTagList() {
  return {
    pinned: KG_TAGS.slice(0, 4).map(function (t) { return { id: t, title: t, platform: PLUGIN.platform }; }),
    data: [{ title: "酷狗歌单(按关键词)", data: KG_TAGS.map(function (t) { return { id: t, title: t, platform: PLUGIN.platform }; }) }]
  };
}
async function nativeTagSheets(tag, page, limit) {
  var rn = limit || 20; page = page || 1;
  var kw = (tag && tag.id) || "华语";
  var body = await kgGet("http://mobilecdn.kugou.com/api/v3/search/special", { format: "json", keyword: kw, page: page, pagesize: rn, showtype: 1 });
  var d = body.data || {};
  var data = (d.info || []).map(function (it) {
    return decSheet({ id: String(it.specialid), lxId: String(it.specialid), title: it.specialname, artist: it.nickname, description: it.intro, worksNum: parseInt(it.songcount, 10) || 0, playCount: it.playcount, coverImg: kgPic(it.imgurl), artwork: kgPic(it.imgurl) });
  });
  return { isEnd: data.length === 0 || page * rn >= (d.total || 0), data: data };
}
async function nativeSheetDetail(sheet, page, limit) {
  var rn = limit || 30; page = page || 1;
  var sid = String((sheet || {}).id);
  var meta = cacheGet("kgm" + sid) || {};
  

  var metaP = meta.title ? Promise.resolve(meta) : kgGet("http://mobilecdn.kugou.com/api/v3/search/special", { format: "json", keyword: txt(sheet && sheet.title) || sid, page: 1, pagesize: 5, showtype: 1 }).then(function (b2) {
    var hit = ((b2.data || {}).info || []).filter(function (x) { return String(x.specialid) === sid; })[0];
    return hit ? { title: txt(hit.specialname), artist: txt(hit.nickname || ""), description: txt(hit.intro || ""), worksNum: parseInt(hit.songcount, 10) || 0, coverImg: kgPic(hit.imgurl), artwork: kgPic(hit.imgurl) } : {};
  }).catch(function (e) { console.warn("[convert] 酷狗歌单元信息:", e && e.message); return {}; });
  var pair = await Promise.all([
    kgGet("http://mobilecdn.kugou.com/api/v3/special/song", { specialid: sid, version: "9108", plat: 0, pagesize: rn, page: page, area_code: 1, with_res_tag: 0 }),
    metaP
  ]);
  var d = (pair[0] && pair[0].data) || {};
  var list = (d.info || []).map(function (it) {
    var hash = String(it.hash || "");
    var parts = String(it.filename || "").split(" - ");
    return decMusic({ id: hash, lxId: hash, lxHash: hash, kgHQHash: it["320hash"] || "", kgSQHash: it.sqhash || "", title: parts.slice(1).join(" - ") || it.filename, artist: parts[0] || "", album: it.remark || "", duration: parseInt(it.duration, 10) || 0 });
  });
  meta = pair[1] || meta;
  if (meta.title) cacheSet("kgm" + sid, meta);
  var total = parseInt(d.total, 10) || meta.worksNum || 0;
  return { musicList: list, isEnd: !list.length || (total ? page * rn >= total : list.length < rn), sheetItem: Object.assign({}, sheet, meta, { worksNum: total || (list.length < rn ? list.length : undefined) }) };
}
function nativeSheetId(urlLike) {
  var s = String(urlLike || "").trim();
  if (/^\d{5,}$/.test(s)) return s;
  var t = s.replace(/&amp;/g, "&");
  try { t = decodeURIComponent(t); } catch (e) {}
  var m = /special\/single\/([0-9]{5,})/i.exec(t) || /[?&#](?:specialid|playlistid|plid)=([0-9]{5,})/i.exec(t)
    || /\/playlist\/([0-9]{5,})/i.exec(t);
  if (m) return m[1];
  if (!/kugou\.com/i.test(t)) return null;
  m = /([0-9]{6,})/.exec(t);
  return m ? m[1] : null;
}


async function nativeGetSheetInfo(sheetItem, page) {
  var r = await nativeSheetDetail(sheetItem || {}, page || 1, 30);
  return { isEnd: r.isEnd, musicList: r.musicList, sheetItem: r.sheetItem };
}


async function nativeSheetIdFromUrl(urlLike) {
  var s = String(urlLike || "").trim();
  

  if (/songDetail|[?&#]hash=[0-9A-Fa-f]{32}|play_detail\/|musicId=\d+/i.test(s) && !/playlist|special|taoge|disstid/i.test(s)) {
    throw new Error("这是单曲链接，请点「导入单曲」；歌单请粘贴歌单分享链接");
  }
  var p = imParseSheetLink(s);
  if (p && p.id) {
    if (p.source && p.source !== SRC) throw new Error("这是" + imSrcLabel(p.source) + "的歌单链接，请用「" + imSrcLabel(p.source) + "」插件导入");
    return p.id;
  }
  if (/^https?:\/\//i.test(s)) {
    var q = await imExpandShare(s, "sheet");
    if (q && q.id) {
      if (q.source && q.source !== SRC) throw new Error("这是" + imSrcLabel(q.source) + "的歌单链接，请用「" + imSrcLabel(q.source) + "」插件导入");
      return q.id;
    }
  }
  return nativeSheetId(s);
}
async function nativeImportSheet(urlLike) {
  var sid = await nativeSheetIdFromUrl(urlLike);
  if (!sid) throw new Error("识别不出 酷狗音乐 歌单ID: 请粘贴 酷狗音乐 的歌单分享链接或纯数字ID");
  var limit = 200, MAX_TRACKS = 2000, deadline = Date.now() + 60000;
  var first = await nativeSheetDetail({ id: sid }, 1, limit);
  var all = ((first && first.musicList) || []).slice();
  if (first && !first.isEnd) {
    var total = parseInt((first.sheetItem || {}).worksNum, 10) || 0;
    var eff = Math.min(limit, ((first.musicList || []).length) || limit);
    if (total > eff) {
      

      var pages = Math.min(60, Math.ceil(total / eff), Math.ceil((MAX_TRACKS - all.length) / eff) + 1);
      var pageResults = new Array(pages + 1);
      var nextPage = 2;
      async function worker() {
        while (true) {
          var p = nextPage++;
          if (p > pages || Date.now() > deadline) break;
          try { pageResults[p] = await nativeSheetDetail({ id: sid }, p, eff); }
          catch (e) { console.warn("[convert] 歌单第 " + p + " 页失败:", e && e.message); pageResults[p] = null; }
        }
      }
      var workers = [];
      for (var w = 0; w < Math.min(4, pages - 1); w++) workers.push(worker());
      await Promise.all(workers);
      for (var p2 = 2; p2 <= pages; p2++) {
        var pr = pageResults[p2];
        if (pr && pr.musicList && pr.musicList.length) all = all.concat(pr.musicList);
      }
    } else {
      

      var page = 2, guard = 0;
      while (guard++ < 60 && all.length < MAX_TRACKS && Date.now() < deadline) {
        var r = await nativeSheetDetail({ id: sid }, page, eff);
        var got = (r && r.musicList) || [];
        if (!got.length) break;
        all = all.concat(got);
        if (r.isEnd) break;
        page++;
      }
    }
  }
  all = all.slice(0, MAX_TRACKS);
  var seen = {}, out = [];
  all.forEach(function (m) {
    var k = String(m.id || m.lxId || "") + "|" + String(m.lxSource || "");
    if (!k || seen[k]) return;
    seen[k] = 1; out.push(m);
  });
  if (!out.length) throw new Error("歌单里没有取到歌曲(可能已删除、私密或需要登录)");
  return out;
}
return { key: "kg", full: "酷狗",
  search: typeof nativeSearch === "function" ? nativeSearch : null,
  sheetSearch: typeof nativeSheetSearch === "function" ? nativeSheetSearch : null,
  artistSearch: typeof nativeArtistSearch === "function" ? nativeArtistSearch : null,
  artistWorks: typeof nativeArtistWorks === "function" ? nativeArtistWorks : null,
  artistAlbums: typeof nativeArtistAlbums === "function" ? nativeArtistAlbums : null,
  albumSearch: typeof nativeAlbumSearch === "function" ? nativeAlbumSearch : null,
  albumInfo: typeof nativeAlbumInfo === "function" ? nativeAlbumInfo : null,
  lyric: typeof nativeLyric === "function" ? nativeLyric : null,
  resolve: typeof nativeResolve === "function" ? nativeResolve : null,
  boardList: typeof nativeBoardList === "function" ? nativeBoardList : null,
  boardSongs: typeof nativeBoardSongs === "function" ? nativeBoardSongs : null,
  tagList: typeof nativeTagList === "function" ? nativeTagList : null,
  tagSheets: typeof nativeTagSheets === "function" ? nativeTagSheets : null,
  sheetDetail: typeof nativeSheetDetail === "function" ? nativeSheetDetail : null,
  sheetId: typeof nativeSheetId === "function" ? nativeSheetId : null,
  importSheet: typeof nativeImportSheet === "function" ? nativeImportSheet : null };
})();

NP["mg"] = (function () {
var SRC = "mg";
var SRC_ID_TYPE = "copyrightId";
var PLUGIN = {"platform":"神·综合音源","version":"1.0.0"};


var NATIVE_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
function hdr(x) { var o = { "User-Agent": NATIVE_UA, "accept-encoding": "identity" }; if (x) { for (var k in x) o[k] = x[k]; } return o; }
function jsonOf(d) {
  if (d && typeof d === "object") return d;
  var s = String(d == null ? "" : d).trim();
  if (!s) return null;
  var m = s.match(/^[A-Za-z0-9_$.]+\(([\s\S]*)\)\s*;?\s*$/);
  if (m) s = m[1];
  try { return JSON.parse(s); } catch (e) { return null; }
}
function txt(s) {
  return String(s == null ? "" : s)
    .replace(/<em>|<\/em>|<br\/>|<br>/g, "")
    .replace(/&#(\d+);/g, function (m2, d) { return String.fromCharCode(+d); })
    .replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}
function secs(v) {
  v = Number(v) || 0;
  return v > 3000 ? Math.round(v / 1000) : Math.round(v);
}
function decMusic(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title); o.artist = txt(o.artist); o.album = txt(o.album);
  o.duration = secs(o.duration || 0);
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId;
  o.lxIdType = SRC_ID_TYPE;
  return o;
}


function tidyList(list, artistName) {
  var seen = {}, out = [];
  (list || []).forEach(function (it) {
    if (!it) return;
    var id = String(it.lxId || it.id || it.songmid || it.hash || it.copyrightId || "");
    var tt = String(it.title || it.name || "");
    if (!id || !tt) return;
    var d = Number(it.duration) || 0;
    if (d > 0 && d < 20 && /铃声|彩铃|片段|试听|demo/i.test(tt)) return;
    if (seen[id]) return;
    seen[id] = 1;
    out.push(it);
  });
  var an = String(artistName || "").trim();
  if (an && out.length >= 5) {
    var hit = 0;
    out.forEach(function (x) { if (String(x.artist || "").indexOf(an) >= 0) hit++; });
    

    if (hit / out.length >= 0.6) {
      var kept = out.filter(function (x) { return String(x.artist || "").indexOf(an) >= 0; });
      if (kept.length >= 3) out = kept;
    }
  }
  return out;
}
function decSheet(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title); o.artist = txt(o.artist); o.description = txt(o.description);
  o.coverImg = o.coverImg || o.artwork || "";
  o.artwork = o.artwork || o.coverImg || "";
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId;
  return o;
}


function decArtist(o) {
  o.platform = PLUGIN.platform;
  o.name = txt(o.name || o.title);
  o.avatar = o.avatar || o.artwork || "";
  o.description = txt(o.description || "");
  if (o.fans === undefined) o.fans = 0;
  if (o.worksNum === undefined) o.worksNum = 0;
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId; o.lxIdType = SRC_ID_TYPE;
  return o;
}


function decAlbum(o) {
  o.platform = PLUGIN.platform;
  o.title = txt(o.title || o.name);
  o.artist = txt(o.artist);
  o.description = txt(o.description || "");
  o.artwork = o.artwork || o.coverImg || "";
  o.coverImg = o.coverImg || o.artwork || "";
  if (o.worksNum === undefined) o.worksNum = 0;
  o.lxSource = SRC; o.lxId = String(o.lxId || o.id || "");
  o.id = o.lxId; o.lxIdType = SRC_ID_TYPE;
  return o;
}


function sameName(a, b) {
  function n(s) {
    return String(s == null ? "" : s).toLowerCase()
      .replace(/[\[(\u3010][^\])\u3011]*[\])\u3011]/g, "")
      .replace(/[\s\u3000]+/g, "").replace(/[·・.,，、'"]/g, "");
  }
  var x = n(a), y = n(b);
  if (!x || !y) return false;
  return x === y || x.indexOf(y) >= 0 || y.indexOf(x) >= 0;
}


var SHEET_CACHE = {};
function cacheGet(k) { var c = SHEET_CACHE[k]; return (c && Date.now() - c.t < 300000) ? c.d : null; }
function cacheSet(k, d) { SHEET_CACHE[k] = { t: Date.now(), d: d }; return d; }
function slicePage(all, page, limit) {
  all = all || [];
  page = Math.max(1, page || 1); limit = limit || 30;
  var start = (page - 1) * limit;
  return { data: all.slice(start, start + limit), isEnd: start + limit >= all.length };
}
function numId(s, min) {
  var m = String(s || "").replace(/[^\d]/g, " ").match(new RegExp("\\d{" + (min || 6) + ",}"));
  return m ? m[0] : null;
}




function mgHdr() {
  return hdr({
    channel: "014X031", subchannel: "014X031", platform: "H5", appId: "h5",
    deviceId: "p9f3a2b1c0d", ua: "Android_migu", version: "6.8.8", IMEI: "h5page", IMSI: "h5page", test: "00",
    Referer: "https://m.music.migu.cn/v5/", Origin: "https://m.music.migu.cn"
  });
}
async function mgGet(url, params) {
  var r = await axios.get(url, { params: params, headers: mgHdr(), timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
  var b = jsonOf(r.data);
  if (!b) throw new Error("咪咕接口返回非 JSON: " + String(r.data).slice(0, 40));
  if (b.code !== "000000") throw new Error("咪咕: " + (b.info || "code " + b.code));
  return b;
}
var MG_PC_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1";
var MG_ANDROID_UA = "Mozilla/5.0 (Linux; U; Android 11.0.0; zh-cn; MI 11 Build/OPR1.170623.032) AppleWebKit/534.30 (KHTML, like Gecko) Version/4.0 Mobile Safari/534.30";
var MG_DEVICE_ID = "963B7AA0D21511ED807EE5846EC87D20";
var MG_SIGN_SALT = "6cdc72a439cef99a3418d2a78aa28c73";
var MG_APP_SECRET = "yyapp2d16148780a1dcc7408e06336b98cfd50";
function mgPcHdr(x) {
  var o = { "User-Agent": MG_PC_UA, Referer: "https://m.music.migu.cn/", "accept-encoding": "identity" };
  if (x) { for (var k in x) o[k] = x[k]; }
  return o;
}
async function mgPcGet(url, params, headers) {
  var r = await axios.get(url, { params: params, headers: headers || mgPcHdr(), timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
  var b = jsonOf(r.data);
  if (!b) throw new Error("咪咕接口返回非 JSON: " + String(r.data).slice(0, 40));
  if (b.code !== "000000") throw new Error("咪咕: " + (b.info || "code " + b.code));
  return b;
}


function mgSignHdr(text) {
  var ts = Date.now().toString();
  return mgPcHdr({
    uiVersion: "A_music_3.6.1", deviceId: MG_DEVICE_ID, timestamp: ts,
    sign: mgMD5(String(text) + MG_SIGN_SALT + MG_APP_SECRET + MG_DEVICE_ID + ts),
    "User-Agent": MG_ANDROID_UA
  });
}
function mgUtf8(str) {
  var out = [];
  for (var i = 0; i < str.length; i++) {
    var c = str.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0xd800 || c >= 0xe000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else { i++; c = 0x10000 + (((c & 0x3ff) << 10) | (str.charCodeAt(i) & 0x3ff)); out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)); }
  }
  return out;
}


function mgMD5(str) {
  var S = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]], K = [];
  for (var i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
  var b = mgUtf8(String(str)), bitLen = b.length * 8;
  b.push(0x80);
  while (b.length % 64 !== 56) b.push(0);
  for (i = 0; i < 8; i++) b.push(Math.floor(bitLen / Math.pow(2, 8 * i)) & 0xff);
  function add(x, y) { var l = (x & 0xffff) + (y & 0xffff), m = (x >> 16) + (y >> 16) + (l >> 16); return ((m << 16) | (l & 0xffff)) | 0; }
  function rotl(x, c) { return ((x << c) | (x >>> (32 - c))) | 0; }
  var a0 = 0x67452301 | 0, a1 = 0xefcdab89 | 0, a2 = 0x98badcfe | 0, a3 = 0x10325476 | 0;
  for (var off = 0; off < b.length; off += 64) {
    var M = [];
    for (i = 0; i < 16; i++) M[i] = (b[off + i * 4]) | (b[off + i * 4 + 1] << 8) | (b[off + i * 4 + 2] << 16) | (b[off + i * 4 + 3] << 24);
    var A = a0, B = a1, C = a2, D = a3;
    for (i = 0; i < 64; i++) {
      var F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      var tmp = D; D = C; C = B;
      B = add(B, rotl(add(add(A, F), add(K[i], M[g])), S[i >> 4][i & 3]));
      A = tmp;
    }
    a0 = add(a0, A); a1 = add(a1, B); a2 = add(a2, C); a3 = add(a3, D);
  }
  var w = [a0, a1, a2, a3], out = "";
  for (i = 0; i < 4; i++) for (var j = 0; j < 4; j++) { var by = (w[i] >>> (8 * j)) & 0xff; out += (by < 16 ? "0" : "") + by.toString(16); }
  return out;
}
function mgArt(v) {
  var s = String(v || "");
  if (!s) return "";
  return /^https?:/.test(s) ? s : "https://d.musicapp.migu.cn" + s;
}
function mgSinger(list) {
  return (list || []).map(function (s) { return s && s.name; }).filter(Boolean).join(" / ");
}


function mgMusic(it) {
  var cid = String(it.copyrightId || "");
  if (!cid) return null;
  var pic = mgArt(it.img3 || it.img2 || it.img1);
  return decMusic({
    id: cid, lxId: cid, lxCopyrightId: cid,
    mgResId: String(it.contentId || cid), mgSongId: String(it.songId || ""),
    title: it.name || it.songName, artist: mgSinger(it.singerList), album: it.album,
    artwork: pic, coverImg: pic, duration: parseInt(it.duration, 10) || 0,
    mgLrcUrl: String(it.lrcUrl || "")
  });
}


function mgBoardMusic(it) {
  if (!it) return null;
  var cid = String(it.copyrightId || "");
  if (!cid) return null;
  var imgs = it.albumImgs || [], pic = "";
  var want = ["03", "02", "01"];
  for (var w = 0; w < want.length && !pic; w++) {
    for (var i = 0; i < imgs.length; i++) {
      if (imgs[i] && imgs[i].imgSizeType === want[w] && imgs[i].img) { pic = mgArt(imgs[i].img); break; }
    }
  }
  if (!pic) for (var k = imgs.length - 1; k >= 0; k--) if (imgs[k] && imgs[k].img) { pic = mgArt(imgs[k].img); break; }
  var seg = String(it.length || "").split(":").map(function (x) { return parseInt(x, 10) || 0; });
  var dur = seg.length === 3 ? seg[0] * 3600 + seg[1] * 60 + seg[2] : (seg.length === 2 ? seg[0] * 60 + seg[1] : 0);
  return decMusic({
    id: cid, lxId: cid, lxCopyrightId: cid,
    mgResId: String(it.contentId || cid), mgSongId: String(it.songId || ""),
    title: it.songName, artist: it.singer || mgSinger(it.singerList), album: it.album,
    artwork: pic, coverImg: pic, duration: dur,
    mgLrcUrl: String(it.lrcUrl || ""), mgVip: String(it.vipFlag || "") === "1"
  });
}
async function nativeSearch(query, page, limit) {
  var rn = limit || 20; page = page || 1;
  var b = await mgPcGet("https://jadeite.migu.cn/music_search/v3/search/searchAll", {
    isCorrect: 0, isCopyright: 1,
    searchSwitch: '{"song":1,"album":0,"singer":0,"tagSong":1,"mvSong":0,"bestShow":1,"songlist":0,"lyricSong":0}',
    pageSize: rn, text: query, pageNo: page, sort: 0, sid: "USS"
  }, mgSignHdr(query));
  

  var data = [], seen = {};
  var groups = (b.songResultData || {}).resultList || [];
  for (var gi = 0; gi < groups.length && data.length < rn; gi++) {
    var arr = Array.isArray(groups[gi]) ? groups[gi] : [groups[gi]];
    for (var ii = 0; ii < arr.length && data.length < rn; ii++) {
      var it = arr[ii] || {};
      var cid = String(it.copyrightId || "");
      if (!cid || seen[cid]) continue;
      seen[cid] = 1;
      var m = mgMusic(it);
      if (m) data.push(m);
    }
  }
  if (!data.length) return { isEnd: true, data: [] };
  return { isEnd: page * rn >= (parseInt((b.songResultData || {}).totalCount, 10) || 0), data: data };
}
async function nativeSheetSearch(query, page, limit) {
  var rn = limit || 20; page = page || 1;
  var b = await mgPcGet("https://jadeite.migu.cn/music_search/v3/search/searchAll", {
    isCorrect: 1, isCopyright: 1,
    searchSwitch: '{"song":0,"album":0,"singer":0,"tagSong":0,"mvSong":0,"bestShow":0,"songlist":1,"lyricSong":0}',
    pageSize: rn, text: query, pageNo: page, sort: 0, sid: "USS"
  }, mgSignHdr(query));
  var sd = b.songListResultData;
  if (!sd) throw new Error("咪咕: 歌单搜索没有返回 songListResultData");
  var data = (sd.result || []).map(function (it) {
    var sid = String(it.id || "");
    if (!sid) return null;
    var pic = mgArt(it.musicListPicUrl);
    return decSheet({ id: sid, lxId: sid, title: it.name, artist: it.userName || "",
      description: it.intro || "", worksNum: parseInt(it.musicNum, 10) || 0,
      playCount: parseInt(it.playNum, 10) || undefined, coverImg: pic, artwork: pic });
  }).filter(Boolean);
  return { isEnd: data.length === 0 || page * rn >= (parseInt(sd.totalCount, 10) || 0), data: data };
}
async function nativeArtistSearch(query, page, limit) {
  var b = await mgPcGet("https://jadeite.migu.cn/music_search/v3/search/searchAll", {
    isCorrect: 1, isCopyright: 1,
    searchSwitch: '{"song":0,"album":0,"singer":1,"tagSong":0,"mvSong":0,"bestShow":0,"songlist":0,"lyricSong":0}',
    pageSize: limit, text: query, pageNo: page, sort: 0, sid: "USS"
  }, mgSignHdr(query));
  var sd = b.singerResultData || {};
  var data = (sd.result || []).map(function (it) {
    var id = String(it.id || "");
    if (!id) return null;
    var imgs = it.singerPicUrl || [], pic = "";
    for (var i = 0; i < imgs.length && !pic; i++) if (imgs[i] && imgs[i].imgSizeType === "03") pic = mgArt(imgs[i].img);
    return decArtist({ id: id, lxId: id, name: it.name, avatar: pic || (imgs[0] ? mgArt(imgs[0].img) : ""), worksNum: parseInt(it.songCount, 10) || 0, albumSize: parseInt(it.albumCount, 10) || 0 });
  }).filter(Boolean);
  if (!data.length) return { isEnd: true, data: [] };
  return { isEnd: data.length < limit || page * limit >= (parseInt(sd.totalCount, 10) || 0), data: data };
}
async function nativeArtistWorks(artist, page, limit) {
  

  var name = String((artist && (artist.name || artist.title)) || "").trim();
  if (!name) throw new Error("咪咕: 缺少歌手名, 无法列出作品");
  var b = await mgPcGet("https://jadeite.migu.cn/music_search/v3/search/searchAll", {
    isCorrect: 1, isCopyright: 1,
    searchSwitch: '{"song":1,"album":0,"singer":0,"tagSong":0,"mvSong":0,"bestShow":0,"songlist":0,"lyricSong":0}',
    pageSize: limit, text: name, pageNo: page, sort: 0, sid: "USS"
  }, mgSignHdr(name));
  var rn = limit || 30, data = [], seen = {}, rawN = 0;
  var groups = (b.songResultData || {}).resultList || [];
  for (var gi = 0; gi < groups.length; gi++) {
    var arr = Array.isArray(groups[gi]) ? groups[gi] : [groups[gi]];
    for (var ii = 0; ii < arr.length; ii++) {
      var it = arr[ii] || {};
      var cid = String(it.copyrightId || "");
      if (!cid || seen[cid]) continue;
      

      if (mgSinger(it.singerList).indexOf(name) < 0) continue;
      seen[cid] = 1;
      rawN++;
      if (data.length >= rn) continue;
      var m = mgMusic(it);
      if (m) data.push(m);
    }
  }
  if (!data.length) return { isEnd: true, data: [] };
  var totalW = parseInt((b.songResultData || {}).totalCount, 10) || 0;
  return { isEnd: totalW ? page * rn >= totalW : rawN < rn, data: data };
}
async function nativeArtistAlbums(artist, page, limit) {
  

  var name = String((artist && (artist.name || artist.title)) || "").trim();
  if (!name) throw new Error("咪咕: 缺少歌手名");
  var rn = limit || 30;
  var b = await mgPcGet("https://jadeite.migu.cn/music_search/v3/search/searchAll", {
    isCorrect: 1, isCopyright: 1,
    searchSwitch: '{"song":0,"album":1,"singer":0,"tagSong":0,"mvSong":0,"bestShow":0,"songlist":0,"lyricSong":0}',
    pageSize: rn, text: name, pageNo: page || 1, sort: 0, sid: "USS"
  }, mgSignHdr(name));
  var ad = b.albumResultData || {};
  var data = (ad.result || []).slice(0, rn).map(function (it) {
    if (mgSinger([{ name: it.singer }]).indexOf(name) < 0 && String(it.singer || "").indexOf(name) < 0) return null;
    var id = String(it.id || "");
    if (!id) return null;
    var imgs = it.imgItems || [], pic = "";
    for (var i = 0; i < imgs.length && !pic; i++) if (imgs[i] && imgs[i].imgSizeType === "03") pic = mgArt(imgs[i].img);
    return decAlbum({ id: id, lxId: id, title: it.name, artist: it.singer, artwork: pic || (imgs[0] ? mgArt(imgs[0].img) : ""), description: it.desc, worksNum: parseInt(it.songCount, 10) || 0, date: String(it.publishDate || "").slice(0, 10) });
  }).filter(Boolean);
  return { isEnd: data.length < rn || page * rn >= (parseInt(ad.totalCount, 10) || 0), data: data };
}
async function nativeAlbumSearch(query, page, limit) {
  var rn = limit || 30;
  var b = await mgPcGet("https://jadeite.migu.cn/music_search/v3/search/searchAll", {
    isCorrect: 1, isCopyright: 1,
    searchSwitch: '{"song":0,"album":1,"singer":0,"tagSong":0,"mvSong":0,"bestShow":0,"songlist":0,"lyricSong":0}',
    pageSize: limit, text: query, pageNo: page, sort: 0, sid: "USS"
  }, mgSignHdr(query));
  var ad = b.albumResultData || {};
  var data = (ad.result || []).slice(0, rn).map(function (it) {
    var id = String(it.id || "");
    if (!id) return null;
    var imgs = it.imgItems || [], pic = "";
    for (var i = 0; i < imgs.length && !pic; i++) if (imgs[i] && imgs[i].imgSizeType === "03") pic = mgArt(imgs[i].img);
    return decAlbum({ id: id, lxId: id, title: it.name, artist: it.singer, artwork: pic || (imgs[0] ? mgArt(imgs[0].img) : ""), description: it.desc, worksNum: parseInt(it.songCount, 10) || 0, date: String(it.publishDate || "").slice(0, 10) });
  }).filter(Boolean);
  if (!data.length) return { isEnd: true, data: [] };
  return { isEnd: data.length < limit || page * limit >= (parseInt(ad.totalCount, 10) || 0), data: data };
}
async function nativeAlbumInfo(album, page, limit) {
  var id = String((album && (album.lxId || album.id)) || "");
  if (!id) throw new Error("咪咕: 缺少专辑 id");
  var pair = await Promise.all([
    mgPcGet("https://c.musicapp.migu.cn/MIGUM3.0/resource/album/song/v2.0", { albumId: id, pageNo: page, pageSize: limit || 50 }),
    mgPcGet("https://c.musicapp.migu.cn/MIGUM3.0/resource/album/v2.0", { albumId: id }).catch(function () { return {}; })
  ]);
  var d = (pair[0] && pair[0].data) || {};
  var meta = (pair[1] && pair[1].data) || {};
  var data = (d.songList || []).map(function (it) { return mgMusic(it); }).filter(Boolean);
  var total = parseInt(d.totalCount || meta.totalCount, 10) || 0;
  

  if (!data.length) {
    var at = txt(meta.title || (album && (album.title || album.name)) || "");
    var as = txt(meta.singer || (album && album.artist) || "");
    if (at) {
      

      try {
        var arr = [], seenA = {};
        for (var ap = 1; ap <= 3; ap++) {
          

          var sb = await nativeSearch(at, ap, 60);
          var a0 = String(as || "").split(/[/、,&]/)[0].trim();
          var part = (sb.data || []).filter(function (x) {
            if (!x) return false;
            var al = String(x.album || "");
            if (!al || (al.indexOf(at) < 0 && at.indexOf(al) < 0)) return false;
            

            if (a0 && String(x.artist || "").indexOf(a0) < 0) return false;
            return true;
          });
          part.forEach(function (x) { var kk = String(x.lxId || x.id); if (kk && !seenA[kk]) { seenA[kk] = 1; arr.push(x); } });
          if (!part.length || (sb.isEnd && ap >= 1 && !(sb.data || []).length)) break;
          if (arr.length >= 40) break;
        }
        if (arr.length) { data = arr; total = arr.length; }
      } catch (e) { }
    }
  }
  var imgs = meta.imgItems || [], pic = "";
  for (var i = 0; i < imgs.length && !pic; i++) if (imgs[i] && imgs[i].imgSizeType === "03") pic = mgArt(imgs[i].img);
  return {
    musicList: data, isEnd: !data.length || (total ? page * (limit || 50) >= total : data.length < (limit || 50)),
    albumItem: Object.assign({}, album, { title: txt(meta.title || ""), artist: txt(meta.singer || ""), description: txt(meta.summary || ""), artwork: pic, worksNum: total || (album && album.worksNum) || 0, date: String(meta.publishDate || "").slice(0, 10) })
  };
}
async function nativeLyric(musicItem) {
  var url = String(musicItem.mgLrcUrl || "");
  if (!url) {
    

    var sid = String(musicItem.mgSongId || "");
    if (!/^\d{5,}$/.test(sid)) return null;
    

    try {
      var rp = await axios.post("https://c.musicapp.migu.cn/MIGUM2.0/v1.0/content/resourceinfo.do?resourceType=2", "resourceId=" + sid, {
        headers: mgPcHdr({ "Content-Type": "application/x-www-form-urlencoded" }),
        timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }]
      });
      url = String((((jsonOf(rp.data) || {}).resource || [])[0] || {}).lrcUrl || "");
    } catch (e) { console.warn("[convert] 咪咕歌词地址:", e && e.message); return null; }
  }
  if (!url) return null;
  var r = await axios.get(mgArt(url), { headers: mgPcHdr(), timeout: 20000, responseType: "text", transformResponse: [function (d) { return d; }] });
  var lrc = String(r.data || "");
  return isLrc(lrc) ? lrc : null;
}
async function nativeResolve(musicItem, quality) {
  var cid = String(musicItem.lxCopyrightId || musicItem.lxId || musicItem.id || "");
  var rid = String(musicItem.mgResId || cid);
  var b = await mgGet("https://app.c.nf.migu.cn/MIGUM2.0/v2.0/content/listen-url", {
    contentId: rid, resourceType: 2, toneFlag: "PQ", netType: "01", copyrightId: cid, format: "mp3", isTryType: 1
  });
  var d = b.data || {};
  if (!d.url) throw new Error("咪咕: 无播放地址" + (d.freeListenType === "1" ? "" : " (会员内容)"));
  var mgTry = Number(d.auditionsLength) || 0, mgWant = Number(musicItem.duration) || 0;
  if (mgTry > 0 && mgTry < (mgWant || 9999) * 0.8) throw new Error("咪咕: 只返回 " + mgTry + "s 试听片段(会员曲)");
  

  return { url: d.url, quality: "low", tryLen: Number(d.auditionsLength) || 0, trial: Number(d.auditionsLength) > 0 && Number(d.auditionsLength) < 300 };
}
async function nativeBoardList() {
  

  var MG_BOARD_SEED = [["27553319", "新歌榜"], ["27186466", "热歌榜"], ["27553408", "原创榜"],
    ["75959118", "音乐风向榜"], ["76557036", "彩铃分贝榜"], ["76557745", "会员臻爱榜"],
    ["23189800", "港台榜"], ["23189399", "内地榜"], ["83176390", "国风金曲榜"]];
  var out = [], seen = {};
  function pushBoard(id, name, pic) {
    id = String(id || ""); name = txt(name || "");
    if (!id || !name || seen[id]) return;
    seen[id] = 1;
    out.push({ id: id, platform: PLUGIN.platform, source: SRC, title: name, artwork: pic, coverImg: pic, description: "咪咕榜单" });
  }
  try {
    var b = await mgPcGet("https://app.c.nf.migu.cn/pc/bmw/rank/rank-index/v1.0");
    (function walk(list) {
      (list || []).forEach(function (it) {
        if (!it) return;
        if (it.rankId && it.rankName) pushBoard(it.rankId, it.rankName, mgArt(it.imageUrl));
        if (it.contents) walk(it.contents);
      });
    })((b.data || {}).contents);
  } catch (e) { console.warn("[convert] 咪咕榜单目录:", e && e.message); }
  MG_BOARD_SEED.forEach(function (x) { pushBoard(x[0], x[1], ""); });
  if (!out.length) throw new Error("咪咕: 榜单列表为空");
  return [{ title: "咪咕榜单", data: out }];
}
async function nativeBoardSongs(board, page, limit) {
  page = page || 1; limit = limit || 30;
  var bid = String((board || {}).id || "");
  

  var key = "mg-board-" + bid;
  var list = cacheGet(key);
  if (!list) {
    var rb = await mgPcGet("https://app.c.nf.migu.cn/MIGUM2.0/v1.0/content/querycontentbyId.do", { columnId: bid, needAll: 0 });
    list = ((((rb || {}).columnInfo || {}).contents) || []).map(function (c) { return mgBoardMusic(c && c.objectInfo); }).filter(Boolean);
    if (!list.length) throw new Error("咪咕: 榜单 " + bid + " 没有可用歌曲(code=" + rb.code + ", 可能已下线)");
    cacheSet(key, list);
  }
  var sp = slicePage(list, page, limit);
  return { musicList: sp.data, isEnd: sp.isEnd };
}
async function nativeTagList() {
  var b = await mgPcGet("https://app.c.nf.migu.cn/pc/v1.0/template/musiclistplaza-taglist/release");
  var raw = b.data || [];
  var pinned = [], data = [];
  raw.forEach(function (g, gi) {
    

    var items = (g.content || []).map(function (c) {
      var t = c.texts || [];
      return (t[0] && t[1]) ? { id: String(t[1]), title: txt(t[0]), platform: PLUGIN.platform } : null;
    }).filter(Boolean);
    if (!items.length) return;
    if (gi === 0) { pinned = items.slice(0, 12); return; }
    data.push({ title: txt((g.header || {}).title || "分类"), data: items });
  });
  

  pinned.unshift({ id: "", title: "推荐", platform: PLUGIN.platform });
  if (!data.length) throw new Error("咪咕: 歌单分类列表为空");
  return { pinned: pinned, data: data };
}
async function nativeTagSheets(tag, page, limit) {
  page = page || 1; tag = tag || {};
  var tid = String(tag.id || "");
  var out = [], seen = {};
  if (!tid) {
    var b = await mgPcGet("https://app.c.nf.migu.cn/pc/bmw/page-data/playlist-square-recommend/v1.0", { templateVersion: 2, pageNo: page });
    (function walk(list) {
      (list || []).forEach(function (it) {
        if (it.contents) { walk(it.contents); return; }
        var sid = String(it.resId || "");
        if (String(it.resType) !== "2021" || !sid || seen[sid]) return;
        seen[sid] = 1;
        var pic = mgArt(it.img);
        out.push(decSheet({ id: sid, lxId: sid, title: it.txt, artist: "", description: it.txt2 || "", coverImg: pic, artwork: pic }));
      });
    })(b.data && b.data.contents);
    return { isEnd: out.length === 0 || page >= 20, data: out };
  }
  var bb = await mgPcGet("https://app.c.nf.migu.cn/pc/v1.0/template/musiclistplaza-listbytag/release", { pageNumber: page, templateVersion: 2, tagId: tid });
  var items = [];
  (((bb.data || {}).contentItemList) || []).forEach(function (seg) {
    if (!items.length && (seg.itemList || []).length) items = seg.itemList;
  });
  items.forEach(function (it) {
    var sid = String(((it.logEvent || {}).contentId) || "");
    if (!sid || seen[sid]) return;
    seen[sid] = 1;
    var pic = mgArt(it.imageUrl);
    var play = ((it.barList || [])[0] || {}).title || "";
    out.push(decSheet({ id: sid, lxId: sid, title: it.title, artist: "", description: play, coverImg: pic, artwork: pic }));
  });
  return { isEnd: out.length === 0 || items.length < 30, data: out };
}
async function nativeSheetDetail(sheet, page, limit) {
  var sid = String((sheet || {}).id || "").replace(/[^0-9]/g, "");
  if (!sid) throw new Error("咪咕: 这个歌单没有可用的数字 id");
  page = page || 1;
  

  var pageSize = 50;
  var pageKey = "mgp" + sid + "_" + page;
  var cached = cacheGet(pageKey);
  var meta = cacheGet("mgm" + sid);
  var pageP = cached ? Promise.resolve(null) : mgPcGet("https://app.c.nf.migu.cn/MIGUM3.0/resource/playlist/song/v2.0", { pageNo: page, pageSize: pageSize, playlistId: sid });
  var metaP = meta ? Promise.resolve(meta) : mgPcGet("https://c.musicapp.migu.cn/MIGUM3.0/resource/playlist/v2.0", { playlistId: sid }).then(function (r) {
    var info = (r && r.data) || {}, out = {};
    var pic = mgArt((info.imgItem || {}).img);
    if (info.title) out.title = txt(info.title);
    if (info.ownerName) out.artist = txt(info.ownerName);
    if (info.summary) out.description = txt(info.summary);
    if (pic) { out.coverImg = pic; out.artwork = pic; }
    return out;
  }).catch(function (e) { console.warn("[convert] 咪咕歌单信息:", e && e.message); return {}; });
  var pair = await Promise.all([pageP, metaP]);
  var list, total;
  if (pair[0]) {
    var d = pair[0].data || {};
    total = parseInt(d.totalCount, 10) || 0;
    var seen = {};
    list = [];
    (d.songList || []).forEach(function (it) {
      var cid = String(it.copyrightId || "");
      if (!cid || seen[cid]) return;
      seen[cid] = 1;
      var m = mgMusic(it);
      if (m) list.push(m);
    });
    cacheSet(pageKey, { list: list, total: total });
  } else {
    list = cached.list || [];
    total = parseInt(cached.total, 10) || 0;
  }
  meta = pair[1] || meta || {};
  if (!meta.worksNum) meta.worksNum = total;
  if (Object.keys(meta).length) cacheSet("mgm" + sid, meta);
  var sheetItem = Object.assign({}, sheet, meta);
  var known = total || sheetItem.worksNum || 0;
  return { sheetItem: sheetItem, musicList: list, isEnd: !list.length || (known ? page * pageSize >= known : list.length < pageSize) };
}
function nativeSheetId(urlLike) {
  var s = String(urlLike || "").trim();
  if (/^\d{5,}$/.test(s)) return s;
  var t = s.replace(/&amp;/g, "&");
  try { t = decodeURIComponent(t); } catch (e) {}
  

  var m = /\/playlist\/([0-9]{5,})/i.exec(t) || /[?&#](?:playlistid|id)=([0-9]{5,})/i.exec(t);
  if (m) return m[1];
  if (!/migu\.cn/i.test(t)) return null;
  m = /([0-9]{5,})/.exec(t);
  return m ? m[1] : null;
}


async function nativeGetSheetInfo(sheetItem, page) {
  var r = await nativeSheetDetail(sheetItem || {}, page || 1, 30);
  return { isEnd: r.isEnd, musicList: r.musicList, sheetItem: r.sheetItem };
}


async function nativeSheetIdFromUrl(urlLike) {
  var s = String(urlLike || "").trim();
  

  if (/songDetail|[?&#]hash=[0-9A-Fa-f]{32}|play_detail\/|musicId=\d+/i.test(s) && !/playlist|special|taoge|disstid/i.test(s)) {
    throw new Error("这是单曲链接，请点「导入单曲」；歌单请粘贴歌单分享链接");
  }
  var p = imParseSheetLink(s);
  if (p && p.id) {
    if (p.source && p.source !== SRC) throw new Error("这是" + imSrcLabel(p.source) + "的歌单链接，请用「" + imSrcLabel(p.source) + "」插件导入");
    return p.id;
  }
  if (/^https?:\/\//i.test(s)) {
    var q = await imExpandShare(s, "sheet");
    if (q && q.id) {
      if (q.source && q.source !== SRC) throw new Error("这是" + imSrcLabel(q.source) + "的歌单链接，请用「" + imSrcLabel(q.source) + "」插件导入");
      return q.id;
    }
  }
  return nativeSheetId(s);
}
async function nativeImportSheet(urlLike) {
  var sid = await nativeSheetIdFromUrl(urlLike);
  if (!sid) throw new Error("识别不出 咪咕音乐 歌单ID: 请粘贴 咪咕音乐 的歌单分享链接或纯数字ID");
  var limit = 200, MAX_TRACKS = 2000, deadline = Date.now() + 60000;
  var first = await nativeSheetDetail({ id: sid }, 1, limit);
  var all = ((first && first.musicList) || []).slice();
  if (first && !first.isEnd) {
    var total = parseInt((first.sheetItem || {}).worksNum, 10) || 0;
    var eff = Math.min(limit, ((first.musicList || []).length) || limit);
    if (total > eff) {
      

      var pages = Math.min(60, Math.ceil(total / eff), Math.ceil((MAX_TRACKS - all.length) / eff) + 1);
      var pageResults = new Array(pages + 1);
      var nextPage = 2;
      async function worker() {
        while (true) {
          var p = nextPage++;
          if (p > pages || Date.now() > deadline) break;
          try { pageResults[p] = await nativeSheetDetail({ id: sid }, p, eff); }
          catch (e) { console.warn("[convert] 歌单第 " + p + " 页失败:", e && e.message); pageResults[p] = null; }
        }
      }
      var workers = [];
      for (var w = 0; w < Math.min(4, pages - 1); w++) workers.push(worker());
      await Promise.all(workers);
      for (var p2 = 2; p2 <= pages; p2++) {
        var pr = pageResults[p2];
        if (pr && pr.musicList && pr.musicList.length) all = all.concat(pr.musicList);
      }
    } else {
      

      var page = 2, guard = 0;
      while (guard++ < 60 && all.length < MAX_TRACKS && Date.now() < deadline) {
        var r = await nativeSheetDetail({ id: sid }, page, eff);
        var got = (r && r.musicList) || [];
        if (!got.length) break;
        all = all.concat(got);
        if (r.isEnd) break;
        page++;
      }
    }
  }
  all = all.slice(0, MAX_TRACKS);
  var seen = {}, out = [];
  all.forEach(function (m) {
    var k = String(m.id || m.lxId || "") + "|" + String(m.lxSource || "");
    if (!k || seen[k]) return;
    seen[k] = 1; out.push(m);
  });
  if (!out.length) throw new Error("歌单里没有取到歌曲(可能已删除、私密或需要登录)");
  return out;
}
return { key: "mg", full: "咪咕",
  search: typeof nativeSearch === "function" ? nativeSearch : null,
  sheetSearch: typeof nativeSheetSearch === "function" ? nativeSheetSearch : null,
  artistSearch: typeof nativeArtistSearch === "function" ? nativeArtistSearch : null,
  artistWorks: typeof nativeArtistWorks === "function" ? nativeArtistWorks : null,
  artistAlbums: typeof nativeArtistAlbums === "function" ? nativeArtistAlbums : null,
  albumSearch: typeof nativeAlbumSearch === "function" ? nativeAlbumSearch : null,
  albumInfo: typeof nativeAlbumInfo === "function" ? nativeAlbumInfo : null,
  lyric: typeof nativeLyric === "function" ? nativeLyric : null,
  resolve: typeof nativeResolve === "function" ? nativeResolve : null,
  boardList: typeof nativeBoardList === "function" ? nativeBoardList : null,
  boardSongs: typeof nativeBoardSongs === "function" ? nativeBoardSongs : null,
  tagList: typeof nativeTagList === "function" ? nativeTagList : null,
  tagSheets: typeof nativeTagSheets === "function" ? nativeTagSheets : null,
  sheetDetail: typeof nativeSheetDetail === "function" ? nativeSheetDetail : null,
  sheetId: typeof nativeSheetId === "function" ? nativeSheetId : null,
  importSheet: typeof nativeImportSheet === "function" ? nativeImportSheet : null };
})();





var __B64C = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function __b64(s) {
  var out = [], buf = 0, bits = 0, i, v;
  for (i = 0; i < s.length; i++) {
    v = __B64C.indexOf(s.charAt(i));
    if (v < 0) continue;
    buf = (buf << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); }
  }
  return new Uint8Array(out);
}
function __inflate(data) {
  var pos = 0, bitBuf = 0, bitCnt = 0, out = new Uint8Array(data.length * 5 + 1024), outLen = 0;
  function need(n) {
    while (bitCnt < n) { if (pos >= data.length) throw new Error("解包: 数据截断"); bitBuf |= data[pos++] << bitCnt; bitCnt += 8; }
  }
  function bits(n) { if (!n) return 0; need(n); var v = bitBuf & ((1 << n) - 1); bitBuf >>>= n; bitCnt -= n; return v; }
  function grow(k) {
    if (outLen + k <= out.length) return;
    var sz = out.length; while (sz < outLen + k) sz *= 2;
    var nb = new Uint8Array(sz); nb.set(out.subarray(0, outLen)); out = nb;
  }
  var LB = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
  var LE = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
  var DB = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
  var DE = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
  var CO = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
  function build(lens, n) {
    var bl = new Uint16Array(16), offs = new Uint16Array(16), sym = new Uint16Array(n), i;
    for (i = 0; i < n; i++) bl[lens[i]]++;
    bl[0] = 0;
    for (i = 1; i < 16; i++) offs[i] = offs[i - 1] + bl[i - 1];
    for (i = 0; i < n; i++) if (lens[i]) sym[offs[lens[i]]++] = i;
    return { bl: bl, sym: sym };
  }
  function dec(t) {
    var code = 0, first = 0, index = 0, len, cnt;
    for (len = 1; len < 16; len++) {
      code |= bits(1);
      cnt = t.bl[len];
      if (code - first < cnt) return t.sym[index + (code - first)];
      index += cnt; first = (first + cnt) << 1; code <<= 1;
    }
    throw new Error("解包: 非法 Huffman 码");
  }
  function codes(lt, dt) {
    for (;;) {
      var sym = dec(lt);
      if (sym < 256) { grow(1); out[outLen++] = sym; }
      else if (sym === 256) return;
      else {
        sym -= 257;
        if (sym >= 29) throw new Error("解包: 非法长度码");
        var L = LB[sym] + bits(LE[sym]);
        var ds = dec(dt);
        if (ds >= 30) throw new Error("解包: 非法距离码");
        var D = DB[ds] + bits(DE[ds]);
        if (D > outLen) throw new Error("解包: 距离越界");
        grow(L);
        for (var m = 0; m < L; m++) { out[outLen] = out[outLen - D]; outLen++; }
      }
    }
  }
  var final = 0;
  while (!final) {
    final = bits(1);
    var type = bits(2);
    if (type === 0) {
      bitBuf = 0; bitCnt = 0;
      var len = data[pos] | (data[pos + 1] << 8); pos += 4;
      grow(len); out.set(data.subarray(pos, pos + len), outLen); outLen += len; pos += len;
    } else if (type === 1) {
      var fl = new Uint8Array(288), fd = new Uint8Array(32), k;
      for (k = 0; k < 144; k++) fl[k] = 8;
      for (; k < 256; k++) fl[k] = 9;
      for (; k < 280; k++) fl[k] = 7;
      for (; k < 288; k++) fl[k] = 8;
      for (k = 0; k < 32; k++) fd[k] = 5;
      codes(build(fl, 288), build(fd, 32));
    } else if (type === 2) {
      var hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
      var cl = new Uint8Array(19), i2;
      for (i2 = 0; i2 < hclen; i2++) cl[CO[i2]] = bits(3);
      var clt = build(cl, 19);
      var lens = new Uint8Array(hlit + hdist), n2 = 0;
      while (n2 < hlit + hdist) {
        var s2 = dec(clt);
        if (s2 < 16) { lens[n2++] = s2; }
        else {
          var rep, val = 0;
          if (s2 === 16) { if (!n2) throw new Error("解包: 重复码无前值"); val = lens[n2 - 1]; rep = 3 + bits(2); }
          else if (s2 === 17) rep = 3 + bits(3);
          else rep = 11 + bits(7);
          while (rep--) lens[n2++] = val;
        }
      }
      codes(build(lens.subarray(0, hlit), hlit), build(lens.subarray(hlit), hdist));
    } else throw new Error("解包: 非法块类型");
  }
  return out.subarray(0, outLen);
}
function __utf8(b) {
  

  if (typeof TextDecoder !== "undefined") {
    try { return new TextDecoder("utf-8").decode(b); } catch (e) {}
  }
  var out = [], i = 0, n = b.length, start = 0;
  function flush(end) {
    var p = start;
    while (p < end) { var q = Math.min(p + 4096, end); out.push(String.fromCharCode.apply(null, b.subarray(p, q))); p = q; }
  }
  while (i < n) {
    if (b[i] < 128) { i++; continue; }
    flush(i);
    var c = b[i++];
    if (c < 224) out.push(String.fromCharCode(((c & 31) << 6) | (b[i++] & 63)));
    else if (c < 240) { var c2 = b[i++], c3 = b[i++]; out.push(String.fromCharCode(((c & 15) << 12) | ((c2 & 63) << 6) | (c3 & 63))); }
    else { var d2 = b[i++], d3 = b[i++], d4 = b[i++]; var cp = (((c & 7) << 18) | ((d2 & 63) << 12) | ((d3 & 63) << 6) | (d4 & 63)) - 65536; out.push(String.fromCharCode(55296 + (cp >> 10), 56320 + (cp & 1023))); }
    start = i;
  }
  flush(n);
  return out.join("");
}
function lxUnpack(pack) {
  var i = pack.indexOf(":");
  var want = parseInt(pack.slice(0, i), 10);
  var bytes = __inflate(__b64(pack.slice(i + 1)));
  if (bytes.length !== want) throw new Error("内置脚本解包失败: 长度 " + bytes.length + " / " + want);
  return __utf8(bytes);
}

var ORIG_LIST = [];
ORIG_LIST.push((function () {
var LX_META = {"name":"念心音源v1.0.2","version":"1.0.2","author":"念心小站","homepage":"微信公众号:"};


var LX_PACK = { raw: "26681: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", exec: null };
var __lxTextCache = {};
function lxText(kind) {
  if (__lxTextCache[kind] === undefined) __lxTextCache[kind] = lxUnpack(kind === "exec" && LX_PACK.exec ? LX_PACK.exec : LX_PACK.raw);
  return __lxTextCache[kind];
}


function utf8Bytes(str) { var out = []; for (var ch of str) { var cp = ch.codePointAt(0); if (cp < 0x80) out.push(cp); else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63)); else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63)); else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63)); } return out; }
function md5Hex(str) {var S=[[7,12,17,22],[5,9,14,20],[4,11,16,23],[6,10,15,21]],K=[];for(var i=0;i<64;i++)K[i]=Math.floor(Math.abs(Math.sin(i+1))*4294967296)|0;var b=utf8Bytes(str),bitLen=b.length*8;b.push(0x80);while(b.length%64!==56)b.push(0);for(i=0;i<8;i++)b.push(Math.floor(bitLen/Math.pow(2,8*i))&0xff);function add(a,c){var l=(a&0xffff)+(c&0xffff),m=(a>>16)+(c>>16)+(l>>16);return((m<<16)|(l&0xffff))|0}function rotl(x,c){return((x<<c)|(x>>>(32-c)))|0}var a0=0x67452301|0,a1=0xefcdab89|0,a2=0x98badcfe|0,a3=0x10325476|0;for(var off=0;off<b.length;off+=64){var M=[];for(i=0;i<16;i++)M[i]=(b[off+i*4])|(b[off+i*4+1]<<8)|(b[off+i*4+2]<<16)|(b[off+i*4+3]<<24);var A=a0,B=a1,C=a2,D=a3;for(i=0;i<64;i++){var F,g;if(i<16){F=(B&C)|(~B&D);g=i}else if(i<32){F=(D&B)|(~D&C);g=(5*i+1)%16}else if(i<48){F=B^C^D;g=(3*i+5)%16}else{F=C^(B|~D);g=(7*i)%16}var tmp=D;D=C;C=B;B=add(B,rotl(add(add(A,F),add(K[i],M[g])),S[i>>4][i&3]));A=tmp}a0=add(a0,A);a1=add(a1,B);a2=add(a2,C);a3=add(a3,D)}var w=[a0,a1,a2,a3],out="";for(i=0;i<4;i++)for(var j=0;j<4;j++){var by=(w[i]>>>(8*j))&0xff;out+=(by<16?"0":"")+by.toString(16)}return out;}



var MF2LX = {"low":"128k","standard":"320k","high":"flac","super":"flac24bit"};
var LX2MF = {"128k":"low","320k":"standard","flac":"high","flac24bit":"super"};
var EVENT_NAMES = { init: "init", inited: "inited", request: "request", updateAlert: "updateAlert", updateInfo: "updateInfo", musicUrl: "musicUrl", search: "search", lyric: "lyric", musicInfo: "musicInfo", albumInfo: "albumInfo", artistMusicList: "artistMusicList", songlistInfo: "songlistInfo", leaderboard: "leaderboard", fileSize: "fileSize" };
var lxHandlers = {}, lxSent = {};
function tryJson(text) { if (typeof text !== "string") return text; try { return JSON.parse(text); } catch (e) { return text; } }
function lxRequest(url, options, callback) {
  options = options || {};
  var conf = { url: url, method: (options.method || "get"), headers: options.headers || {}, timeout: options.timeout || 20000, responseType: "text", transformResponse: [function (d) { return d; }], validateStatus: function () { return true; } };
  if (options.data !== undefined) conf.data = options.data; else if (options.body !== undefined) conf.data = options.body;
  if (options.params) conf.params = options.params;
  if (options.followRedirects === false) conf.maxRedirects = 0;
  axios.request(conf).then(function (res) {
    var body = tryJson(res.data);
    if (callback) callback(null, { statusCode: res.status, statusMessage: res.statusText, body: body, rawBody: res.data, headers: res.headers }, res.headers);
  }).catch(function (err) { if (callback) callback(err && (err.message || err), null); });
  if (!callback) return new Promise(function (resolve, reject) { callback = function (e, r) { e ? reject(e) : resolve(r); }; });
}
var lxUtils = {
  crypto: { md5: function (s) { return md5Hex(String(s)); }, stringify: function (o) { return JSON.stringify(o); } },
  buffer: {
    from: function (input, enc) { var bytes = typeof input === "string" ? utf8Bytes(input) : Array.prototype.slice.call(input || []); bytes._enc = enc || "utf8"; return bytes; },
    bufToString: function (bytes, enc) { if (!bytes) return ""; if (enc === "hex") { var s = ""; for (var i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16); return s; } var arr = []; for (var j = 0; j < bytes.length; j++) arr.push(bytes[j]); return Buffer2String(arr); }
  },
  stringSimilarity: function () { return 0; },
  other: {}
};
function Buffer2String(b) { var out = "", i = 0; while (i < b.length) { var c = b[i++]; if (c < 0x80) out += String.fromCharCode(c); else if (c < 0xe0) out += String.fromCharCode(((c & 31) << 6) | (b[i++] & 63)); else if (c < 0xf0) out += String.fromCharCode(((c & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63)); else { var cp = ((b[i++] & 7) << 18) | ((b[i++] & 63) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63); cp -= 0x10000; out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023)); } } return out; }
var lx = {
  EVENT_NAMES: EVENT_NAMES,
  request: lxRequest,
  on: function (name, handler) { lxHandlers[String(name)] = handler; return true; },
  off: function (name) { delete lxHandlers[String(name)]; return true; },
  send: function (name, payload) { lxSent[String(name)] = payload; return true; },
  env: "mobile",
  version: "2.12.0",
  currentScriptInfo: { name: LX_META.name, version: LX_META.version, author: LX_META.author, homepage: LX_META.homepage, description: "converted", get rawScript() { return lxText("raw"); } },
  utils: lxUtils
};
globalThis.lx = lx;


globalThis.registerMethod = function (name, handler) { lxHandlers[String(name)] = handler; };







var LX_CONSOLE = (function () {
  var c = (typeof console === "object" && console) || {};
  var out = {};
  var names = ["log", "warn", "info", "error", "debug", "trace", "group", "groupCollapsed", "groupEnd", "time", "timeEnd", "table", "dir", "assert"];
  for (var i = 0; i < names.length; i++) {
    out[names[i]] = (function (n) { return function () { try { if (typeof c[n] === "function") c[n].apply(c, arguments); } catch (e) {} }; })(names[i]);
  }
  return out;
})();
var __lx_boot_fn__ = null, __lx_boot_error__ = null, __lx_boot_done__ = false;
function __lx_source_boot__() {
  if (__lx_boot_done__) return true;
  if (__lx_boot_error__) return false;
  if (!__lx_boot_fn__) {
    try {
      

      __lx_boot_fn__ = new Function("__lx_console__", "var console = __lx_console__;\n" + lxText("exec"));
    } catch (e) { __lx_boot_error__ = e; LX_CONSOLE.warn("[convert] 原音源脚本在本机编译失败, 取链退回原生/公共接口:", e && e.message); return false; }
  }
  try {
    

    globalThis.lx = lx;
    __lx_boot_fn__(LX_CONSOLE); __lx_boot_done__ = true; return true; }
  catch (e) { __lx_boot_error__ = e; LX_CONSOLE.warn("[convert] 原音源脚本执行失败:", e && e.message); return false; }
}




function declaredQualitys(srcName) { var d = ((lxSent[EVENT_NAMES.inited] || {}).sources || {})[srcName]; return (d && d.qualitys) || []; }





function hybrid(primitive, props) {
  var o = new Object(primitive);
  for (var k in props) { try { o[k] = props[k]; } catch (e) {} }
  o.valueOf = function () { return primitive; };
  o.toJSON = function () { return primitive; };
  return o;
}
function __lx_find_handler__(names) { for (var i = 0; i < names.length; i++) if (lxHandlers[names[i]]) return lxHandlers[names[i]]; return null; }


function __lx_wait_handler__(names, ms) {
  var fn = __lx_find_handler__(names);
  if (fn) return Promise.resolve(fn);
  if (lxSent[EVENT_NAMES.inited]) return Promise.reject(new Error("原音源没有注册 " + names.join("/") + " 处理函数"));
  return new Promise(function (resolve, reject) {
    var t0 = Date.now();
    var tick = function () {
      var f = __lx_find_handler__(names);
      if (f) { resolve(f); return; }
      if (Date.now() - t0 >= (ms || 4500)) { reject(new Error("原音源没有注册 " + names.join("/") + " 处理函数")); return; }
      setTimeout(tick, 60);
    };
    tick();
  });
}
function __lx_invoke__(fn, names, payload) {
  var a0 = hybrid(String(payload.query || payload.str || payload.id || ""), payload);
  var a1 = hybrid(Number(payload.page) || 1, { quality: payload.type, source: payload.source, options: payload.options || {} });
  var a2 = hybrid(String(payload.type || payload.limit || "music"), {});
  return new Promise(function (resolve, reject) {
    var done = false;
    var cb = function (err, res) { if (done) return; done = true; if (err) reject(err instanceof Error ? err : new Error(String(err && err.message || err))); else resolve(res); };
    var ret;
    try { ret = fn(a0, a1, a2, cb, cb, cb); }
    catch (e) { if (!done) { done = true; reject(e); } return; }
    if (ret && typeof ret.then === "function") ret.then(function (r) { if (!done) { done = true; resolve(r); } }, function (e) { if (!done) { done = true; reject(e); } });
    else if (ret !== undefined) { done = true; resolve(ret); }
  }).then(normalizeResult);
}
function callLx(names, payload) {
  if (!__lx_source_boot__()) return Promise.reject(__lx_boot_error__ || new Error("原音源初始化失败"));
  return __lx_wait_handler__(names, 4500).then(function (fn) {
    return __lx_invoke__(fn, names, payload).catch(function (e) {
      

      if (lxSent[EVENT_NAMES.inited]) throw e;
      return new Promise(function (r) { setTimeout(r, 1200); }).then(function () { return __lx_wait_handler__(names, 2500); }).then(function (fn2) { return __lx_invoke__(fn2, names, payload); });
    });
  });
}
function normalizeResult(r) {
  if (r && typeof r === "object" && r.status) {
    if (r.status !== "success") throw new Error(r.errorMessage || r.msg || r.status);
    return r.data !== undefined ? r.data : r.result;
  }
  return r;
}
function buildLxMusicInfo(m) {
  return {
    name: m.title, singer: m.artist, albumName: m.album, interval: String(m.duration || 0),
    songmid: m.lxId || m.id, hash: m.lxHash || m.lxId || m.id, copyrightId: m.lxCopyrightId || m.lxId || m.id,
    str: [m.title, m.artist].filter(Boolean).join(" "), source: (m.lxSource || "kw"),
    types: [], _types: {}, typeUrl: {}
  };
}
function origResolve(musicItem, quality) {
  var lxSource = musicItem.lxSource || "";
  var OG_Q = {"kw":{"128k":"128k","320k":"320k","flac":"flac","flac24bit":"flac"},"tx":{"128k":"128k","320k":"320k","flac":"flac","flac24bit":"flac"},"wy":{"128k":"128k","320k":"320k","flac":"flac","flac24bit":"flac"},"kg":{"128k":"128k","320k":"320k","flac":"flac","flac24bit":"flac"},"mg":{"128k":"128k","320k":"320k","flac":"flac","flac24bit":"flac"},"bd":{"128k":"128k","320k":"320k","flac":"flac","flac24bit":"flac24bit"}};
  var wantRaw = MF2LX[quality] || "128k";
  var want = (OG_Q[lxSource] && OG_Q[lxSource][wantRaw]) || wantRaw;
  var mi = buildLxMusicInfo(musicItem);
  var payload = { source: lxSource, action: "musicUrl", info: { musicInfo: mi, type: want }, musicInfo: mi, type: want, quality: want };
  return callLx(["request", "musicUrl"], payload).then(function (r) {
    var u = typeof r === "string" ? r : (r && (r.url || r.httpUrl || r.data)) || null;
    if (!u) throw new Error("没返回地址");
    if (/undefined/i.test(String(u))) throw new Error("原音源这一档返回占位地址");
    return { url: u, quality: LX2MF[want] || quality, from: "原音源" };
  });
}
return { label: "念心音源v1.0.2", keys: ["kw","tx","wy","kg","mg"], resolve: origResolve };
})());



function aggParse(item) {
  item = item || {};
  var raw = String(item.id || "");
  var i = raw.indexOf("|");
  var src = String(item.lxSource || item.source || "").toLowerCase();
  var id = raw;
  if (i > 0) { src = raw.slice(0, i); id = raw.slice(i + 1); }
  else if (item.sourceId) id = String(item.sourceId);
  return { src: src, id: id };
}
function aggCopy(item) {
  var o = {};
  for (var k in item) if (Object.prototype.hasOwnProperty.call(item, k)) o[k] = item[k];
  return o;
}
function aggStrip(item) {
  var p = aggParse(item), o = aggCopy(item || {});
  o.id = p.id; o.lxId = p.id; o.source = p.src; o.lxSource = p.src;
  return o;
}
function aggPrefix(item, src, kind) {
  if (!item) return item;
  var raw = String(item.id || item.lxId || "");
  if (raw && raw.indexOf("|") < 0) item.id = src + "|" + raw;
  item.platform = PLUGIN.platform;
  item.lxSource = src;
  if (kind === "sheet") return item;
  item.source = src; item.sourceId = raw;
  return item;
}
function aggGroups(r) { return Array.isArray(r) ? r : ((r && r.data) || []); }


function aggTimeout(p, ms, label) {
  return new Promise(function (resolve, reject) {
    var done = false;
    var t = setTimeout(function () { if (!done) { done = true; reject(new Error(label + " 超时")); } }, ms);
    p.then(function (v) { if (!done) { done = true; clearTimeout(t); resolve(v); } }, function (e) { if (!done) { done = true; clearTimeout(t); reject(e); } });
  });
}
async function aggSearch(query, page, type) {
  var isSheet = type === "sheet";
  var keys = AGG_KEYS.filter(function (k) { var m = NP[k]; return m && (isSheet ? m.sheetSearch : m.search); });
  if (!keys.length) return { isEnd: true, data: [] };
  var r = await aggFetch(query, keys, page, isSheet);
  var out = aggMix(r.buckets);
  

  if (!out.length && page === 1 && r.failed >= r.total) {
    await new Promise(function (res) { setTimeout(res, 220); });
    var r2 = await aggFetch(query, keys, page, isSheet);
    if (r2.buckets.length) { r = r2; out = aggMix(r2.buckets); }
  }
  if (!isSheet && AGG_DEDUP) out = aggDedupList(out);
  if (!isSheet && page === 1) out = aggExactFirst(out, query);
  

  out = rkSort(out, query);
  return { isEnd: r.ended, data: out };
}


async function aggFetch(query, keys, page, isSheet) {
  var res = await Promise.all(keys.map(function (k) {
    var fn = isSheet ? NP[k].sheetSearch : NP[k].search;
    return aggTimeout(fn(query, page, 30), 9000, k).then(function (r) { return { k: k, r: r }; }).catch(function (e) { console.warn("[convert] " + k + " 搜索失败:", e && e.message); return null; });
  }));
  var buckets = [], ended = true, failed = 0;
  res.forEach(function (x) {
    if (!x) { failed++; return; }
    var arr = ((x.r && x.r.data) || []).filter(Boolean);
    arr.forEach(function (it) { aggPrefix(it, x.k, isSheet ? "sheet" : "music"); });
    buckets.push(arr);
    if (!(x.r && x.r.isEnd)) ended = false;
  });
  return { buckets: buckets, ended: ended, failed: failed, total: keys.length };
}


function aggMix(buckets) {
  var out = [], i = 0, added = true;
  while (added) { added = false; for (var b = 0; b < buckets.length; b++) { if (buckets[b][i]) { out.push(buckets[b][i]); added = true; } } i++; }
  return out;
}


function aggNormText(s) {
  return String(s == null ? "" : s).toLowerCase()
    .replace(/[（(\[【][^）)\]】]{0,30}[）)\]】]/g, "")
    .replace(/[\s\-_,，。·、!！?？'"“”‘’:：;；]/g, "");
}


function aggTitleKey(s) {
  return String(s == null ? "" : s).toLowerCase().replace(/[\s\-_,，。·、!！?？'"“”‘’:：;；]/g, "");
}
function aggExactFirst(list, query) {
  var q = aggTitleKey(query);
  if (!q) return list;
  var hit = [], rest = [];
  for (var i = 0; i < list.length; i++) {
    if (aggTitleKey(list[i].title || list[i].name) === q) hit.push(list[i]); else rest.push(list[i]);
  }
  return hit.length ? hit.concat(rest) : list;
}
function aggDedupList(list) {
  var seen = {}, out = [], i, it, k;
  for (i = 0; i < list.length; i++) {
    it = list[i];
    if (!it) continue;
    

    if (!String(it.lxId || it.id || "") || !String(it.title || it.name || "")) continue;
    k = aggNormText(it.title || it.name) + "|" + aggNormText(it.artist);
    if (k !== "|") { if (seen[k]) continue; seen[k] = 1; }
    out.push(it);
  }
  return out;
}


function aggTidy(list, artistName) {
  var seen = {}, out = [];
  (list || []).forEach(function (it) {
    if (!it) return;
    var id = String(it.lxId || it.id || "");
    var tt = String(it.title || it.name || "");
    if (!id || !tt) return;
    var d = Number(it.duration) || 0;
    if (d > 0 && d < 20 && /铃声|彩铃|片段|试听|demo/i.test(tt)) return;
    if (seen[id]) return;
    seen[id] = 1; out.push(it);
  });
  var an = String(artistName || "").trim();
  if (an && out.length >= 5) {
    var hit = 0;
    out.forEach(function (x) { if (String(x.artist || "").indexOf(an) >= 0) hit++; });
    if (hit / out.length >= 0.6) {
      var kept = out.filter(function (x) { return String(x.artist || "").indexOf(an) >= 0; });
      if (kept.length >= 3) out = kept;
    }
  }
  return out;
}
async function aggKindSearch(query, page, type) {
  var isArtist = type === "artist";
  var keys = AGG_KEYS.filter(function (k) { var m = NP[k]; return m && (isArtist ? (m.artistSearch && m.artistWorks) : (m.albumSearch && m.albumInfo)); });
  if (!keys.length) return { isEnd: true, data: [] };
  var res = await Promise.all(keys.map(function (k) {
    var fn = isArtist ? NP[k].artistSearch : NP[k].albumSearch;
    return aggTimeout(fn(query, page, 20), 12000, k).then(function (r) { return { k: k, r: r }; }).catch(function (e) { console.warn("[convert] " + k + " " + type + " 搜索失败:", e && e.message); return null; });
  }));
  var buckets = [], ended = true;
  res.forEach(function (x) {
    if (!x) return;
    var arr = ((x.r && x.r.data) || []).filter(Boolean);
    arr.forEach(function (it) { aggPrefix(it, x.k, type); });
    buckets.push(arr);
    if (!(x.r && x.r.isEnd)) ended = false;
  });
  var out = [], i = 0, added = true;
  while (added) { added = false; for (var b = 0; b < buckets.length; b++) { if (buckets[b][i]) { out.push(buckets[b][i]); added = true; } } i++; }
  if (isArtist) out = aggRankArtists(out, query);
  return { isEnd: ended, data: out };
}
var FAKE_ARTIST = /(fm|电台|微博|超话|战队|粉丝|铁粉|小圈|资讯|后援|部落|歌友|影迷|翻唱|cover|tribute|karaoke|伴奏|dj|铃声|彩铃|听歌|歌单|资源站|音乐台|直播|合集)/i;
function aggScoreArtist(x, q) {
  var n = aggNormText(x.name || x.title);
  var w = aggNormText(q);
  if (!n) return -999;
  var s = 0;
  if (n === w) s += 120;
  else if (n.indexOf(w) === 0) s += 45;
  else if (n.indexOf(w) >= 0) s += 20;
  else if (w && w.indexOf(n) >= 0) s += 6;
  else s -= 40;
  var wn = Number(x.worksNum) || 0;
  if (wn >= 100) s += 30; else if (wn >= 20) s += 18; else if (wn >= 5) s += 8; else if (wn <= 0) s -= 25;
  var tail = w ? n.split(w).join("") : n;
  if (FAKE_ARTIST.test(tail)) s -= 50;
  
  if (/^\d+$/.test(n)) s -= 40;
  return s;
}
function aggRankArtists(list, query) {
  var arr = (list || []).map(function (x, i) { return { x: x, s: aggScoreArtist(x, query), i: i }; });
  arr.sort(function (a, b) { return b.s - a.s || a.i - b.i; });
  var seen = {}, out = [];
  arr.forEach(function (o) {
    var k = aggNormText(o.x.name || o.x.title);
    if (!k) return;
    
    seen[k] = (seen[k] || 0) + 1;
    if (seen[k] > 2) return;
    out.push(o.x);
  });
  return out;
}
async function xArtistSongs(name, page, limit, excludeSrc) {
  var nm = String(name || "").trim();
  if (!nm) return [];
  page = page || 1; limit = limit || 30;
  var wantN = aggNormText(nm), want = xArtist(nm);
  var keys = AGG_KEYS.filter(function (k) { return k !== excludeSrc && NP[k] && NP[k].search; });
  var res = await Promise.all(keys.map(function (k) {
    return aggTimeout(NP[k].search(nm, page, Math.max(limit, 30)), 12000, k)
      .then(function (r) { return { k: k, list: (r && r.data) || [] }; })
      .catch(function () { return null; });
  }));
  var buckets = [];
  res.forEach(function (o) {
    if (!o) return;
    var arr = [];
    (o.list || []).forEach(function (it) {
      if (!it) return;
      var an = aggNormText(it.artist || "");
      var ax = xArtist(it.artist);
      var hit = an.indexOf(wantN) >= 0 || (want && (ax === want || ax.indexOf(want) >= 0 || want.indexOf(ax) >= 0));
      if (!hit) return;
      it.__x = o.k;
      arr.push(it);
    });
    buckets.push(arr);
  });
  
  var merged = [], i = 0, added = true;
  while (added) {
    added = false;
    for (var b = 0; b < buckets.length; b++) { if (buckets[b][i]) { merged.push(buckets[b][i]); added = true; } }
    i++;
  }
  var seen = {}, out = [];
  merged.forEach(function (it) {
    var k = xNorm(it.title || it.name);
    if (!k || seen[k]) return;
    seen[k] = 1;
    aggPrefix(it, it.__x, "music");
    delete it.__x;
    out.push(it);
  });
  return out.slice(0, limit);
}
var ARTIST_PAGES = {};
async function aggArtistWorks(artistItem, page, kind) {
  var p = aggParse(artistItem);
  

  if (!NP[p.src] || !NP[p.src].artistWorks || !p.id) {
    var nm = String((artistItem && (artistItem.name || artistItem.title)) || "");
    if (nm) {
      try {
        var s0 = await aggKindSearch(nm, 1, "artist");
        

        var ok0 = (s0.data || []).filter(function (x) { var q0 = aggParse(x); return q0.src && NP[q0.src] && NP[q0.src].artistWorks; });
        var hit0 = ok0.filter(function (x) { return aggNormText(x.name || x.title) === aggNormText(nm); })[0] || ok0[0];
        if (hit0) { artistItem = hit0; p = aggParse(hit0); }
      } catch (e0) { }
    }
  }
  if (!NP[p.src] || !NP[p.src].artistWorks) throw new Error("这个歌手来自 " + (p.src || "未知平台") + ", 该平台没有歌手作品接口");
  var a = aggStrip(artistItem);
  if (kind === "album") {
    

    if (NP[p.src].artistAlbums) {
      var al0 = [], endA = true;
      try {
        var ar0 = await NP[p.src].artistAlbums(a, page || 1, 30);
        al0 = ar0.data || ar0.musicList || [];
        endA = !!ar0.isEnd;
      } catch (eA) { }
      if (!al0.length && NP[p.src].albumSearch) {
        try {
          var as0 = await NP[p.src].albumSearch(String(a.name || a.title || ""), page || 1, 20);
          al0 = as0.data || as0.musicList || [];
          endA = !!as0.isEnd;
        } catch (eA2) { }
      }
      al0.forEach(function (it) { aggPrefix(it, p.src, "album"); });
      return { isEnd: endA, musicList: al0, artistItem: artistItem };
    }
    if (!NP[p.src].albumSearch) throw new Error("该平台没有专辑列表接口");
    var ar = await NP[p.src].albumSearch(a.name || a.title || "", page || 1, 20);
    var alist = ar.data || ar.musicList || [];
    alist.forEach(function (it) { aggPrefix(it, p.src, "album"); });
    return { isEnd: !!ar.isEnd, musicList: alist, artistItem: artistItem };
  }
  var pg = page || 1;
  var nmA = String(a.name || a.title || "").trim();
  var list = [], end = true, tried = {};
  try {
    var r = await aggTimeout(NP[p.src].artistWorks(a, pg, 30), 12000, p.src + " 歌手作品");
    list = aggTidy(r.data || r.musicList || [], nmA);
    end = !!r.isEnd;
  } catch (e) { tried[p.src] = 1; }
  

  if (!list.length && (a.lxId || a.id)) {
    try {
      var a2 = aggCopy(a); delete a2.id; delete a2.lxId;
      var r2 = await aggTimeout(NP[p.src].artistWorks(a2, pg, 30), 12000, p.src + " 歌手作品");
      list = aggTidy(r2.data || r2.musicList || [], nmA);
      end = !!r2.isEnd;
    } catch (e2) { }
  }
  

  var extra = [];
  if (nmA) {
    try { extra = await xArtistSongs(nmA, pg, 30, p.src); } catch (e3) { }
  }
  if (!list.length) { list = extra; extra = []; end = list.length < 30; }
  list.forEach(function (it) { aggPrefix(it, it.lxSource || p.src, "music"); });
  

  var seenT = {}, pool = [], i2 = 0;
  while (pool.length < 60 && (list[i2] || extra[i2])) {
    if (list[i2]) {
      var t1 = xNorm(list[i2].title);
      if (!t1 || !seenT[t1]) { if (t1) seenT[t1] = 1; pool.push(list[i2]); }
    }
    if (extra[i2] && pool.length < 60) {
      var t2 = xNorm(extra[i2].title);
      if (!t2 || !seenT[t2]) { if (t2) seenT[t2] = 1; pool.push(extra[i2]); }
    }
    i2++;
  }
  if (!list[i2] && !extra[i2]) end = true;
  
  var out = pool;
  if (nmA && out.length) {
    var akey = aggNormText(nmA) + "@" + p.src;
    var h = ARTIST_PAGES[akey];
    if (!h || Date.now() - h.at > 600000) h = ARTIST_PAGES[akey] = { at: Date.now(), pages: {} };
    h.at = Date.now();
    var prev = {};
    for (var pk in h.pages) {
      if (Number(pk) < pg) (h.pages[pk] || []).forEach(function (t) { if (t) prev[t] = 1; });
    }
    var prevN = Object.keys(prev).length;
    if (prevN) out = out.filter(function (it) { var tt = xNorm(it.title); return !tt || !prev[tt]; });
    if (Object.keys(ARTIST_PAGES).length > 200) ARTIST_PAGES = {};
  }
  out = out.slice(0, 30);
  if (nmA) {
    var h2 = ARTIST_PAGES[aggNormText(nmA) + "@" + p.src];
    if (h2) h2.pages[pg] = out.map(function (it) { return xNorm(it.title); });
  }
  var ai = aggCopy(artistItem);
  if (nmA && !ai.name) ai.name = nmA;
  if (!Number(ai.worksNum)) ai.worksNum = out.length;
  return { isEnd: end, musicList: out, artistItem: ai };
}
async function aggAlbumInfo(albumItem, page) {
  var p = aggParse(albumItem);
  if (!NP[p.src] || !NP[p.src].albumInfo || !p.id) {
    var an = String((albumItem && (albumItem.title || albumItem.name)) || "");
    if (an) {
      try {
        var s1 = await aggKindSearch(an, 1, "album");
        var ok1 = (s1.data || []).filter(function (x) { var q1 = aggParse(x); return q1.src && NP[q1.src] && NP[q1.src].albumInfo; });
        

        var hit1 = ok1.filter(function (x) { return aggNormText(x.title || x.name) === aggNormText(an); })[0] || ok1[0];
        if (hit1) { albumItem = hit1; p = aggParse(hit1); }
      } catch (e1) { }
    }
  }
  if (!NP[p.src] || !NP[p.src].albumInfo) throw new Error("这个专辑来自 " + (p.src || "未知平台") + ", 该平台没有专辑接口");
  var al = aggStrip(albumItem);
  var r = await NP[p.src].albumInfo(al, page || 1, 50);
  var __ml = aggTidy(r.musicList || []);
  __ml.forEach(function (it) { aggPrefix(it, p.src, "music"); });
  var ai = aggCopy(albumItem); ai.id = p.src + "|" + p.id;
  return { isEnd: r.isEnd, musicList: __ml, albumItem: r.albumItem || ai };
}
var X_KEYS = ["kw", "tx", "kg", "mg", "wy"];
function xNorm(s) {
  return String(s == null ? "" : s).toLowerCase()
    .replace(/[（(\[【][^）)\]】]{0,36}[）)\]】]/g, "")
    .replace(/\s*[\(（]?(?:feat|ft)\.?\s[^\)）]*/gi, "")
    .replace(/[\s\-_,，。·、!！?？'"“”‘’:：;；&\/|+~]/g, "");
}
function xArtist(s) {
  var raw = String(s == null ? "" : s);
  var first = raw.split(/\s*[\/、,&;]+\s*|\s+(?:feat|ft)\.?\s+/i)[0];
  return xNorm(first || raw);
}
function xPick(list, item) {
  var wantT = xNorm(item.title || item.name);
  if (!wantT) return null;
  var wantA = xArtist(item.artist), wantD = Number(item.duration) || 0;
  var best = null, bestS = 0;
  (list || []).forEach(function (x) {
    if (!x) return;
    var raw = xNorm(x.title || x.name), s = 0;
    if (!raw) return;
    var a = xArtist(x.artist);
    

    var t = raw;
    if (wantA && raw.length > wantA.length) {
      if (raw.indexOf(wantA) === 0) t = raw.slice(wantA.length);
      else if (raw.lastIndexOf(wantA) === raw.length - wantA.length) t = raw.slice(0, raw.length - wantA.length);
    }
    if (t === wantT) s += 100;
    else if (t.indexOf(wantT) === 0 || wantT.indexOf(t) === 0) s += 65;
    else if (t.indexOf(wantT) > 0 || wantT.indexOf(t) > 0) s += 40;
    else if (raw === wantT) s += 100;
    else if (raw.indexOf(wantT) >= 0) s += 45;
    else return;
    if (wantA && a) {
      if (a === wantA) s += 55;
      else if (a.indexOf(wantA) >= 0 || wantA.indexOf(a) >= 0) s += 30;
      else s -= 10;
    }
    var d = Number(x.duration) || 0;
    if (wantD && d) {
      var diff = Math.abs(d - wantD);
      if (diff <= 3) s += 30;
      else if (diff <= 8) s += 12;
      else if (diff <= 15) s += 0;
      else if (diff < 25) s -= 20;
      else s -= 40;
    }
    if (JUNK_MARK.test(String(x.title || "")) && !JUNK_MARK.test(String(item.title || ""))) s -= 45;
    

    var liveRe = /live|现场|演唱会|concert/i;
    if (liveRe.test(String(x.title || "")) !== liveRe.test(String(item.title || ""))) s -= 30;
    if (s > bestS) { bestS = s; best = x; }
  });
  return bestS >= 100 ? best : null;
}
function xPickLoose(list, item) {
  var wantT = xNorm(item.title || item.name);
  var wantD = Number(item.duration) || 0;
  var wantA = xArtist(item.artist);
  if (!wantT) return null;
  var best = null, bestS = 0;
  (list || []).forEach(function (x) {
    if (!x) return;
    var t = xNorm(x.title || x.name);
    if (!t) return;
    var hit = t.indexOf(wantT) >= 0 || wantT.indexOf(t) >= 0;
    if (!hit) return;
    var s = 50;
    var a = xArtist(x.artist);
    if (wantA && a && (a === wantA || a.indexOf(wantA) >= 0 || wantA.indexOf(a) >= 0)) s += 30;
    var d = Number(x.duration) || 0;
    if (wantD && d) {
      var diff = Math.abs(d - wantD);
      if (diff <= 3) s += 30; else if (diff <= 6) s += 15; else return;
    }
    if (s > bestS) { bestS = s; best = x; }
  });
  return bestS >= 70 ? best : null;
}
async function xOneSrc(src, item, quality) {
  var mod = NP[src];
  if (!mod || typeof mod.search !== "function" || typeof mod.resolve !== "function") throw new Error("该平台不支持换源");
  var a0 = String(item.artist || "").split(/\s*[\/、,&;]+\s*/)[0].trim();
  var q = [String(item.title || "").trim(), a0].filter(Boolean).join(" ");
  if (!q) throw new Error("缺少歌名");
  var r = await mod.search(q, 1, 15);
  var cands = (r && r.data) || [];
  var pick = xPick(cands, item);
  if (!pick && cands.length === 1) pick = cands[0];
  if (!pick) {
    
    var seg = String(item.title || "").split(/\s*[+＋]\s*/)[0].trim();
    if (seg && seg !== String(item.title || "").trim()) {
      var r2 = await mod.search([seg, a0].filter(Boolean).join(" "), 1, 15);
      var p2 = xPick((r2 && r2.data) || [], Object.assign({}, item, { title: seg }));
      if (p2) { pick = p2; }
    }
  }
  if (!pick) pick = xPickLoose(cands, item);
  if (!pick) throw new Error("没搜到同一首歌");
  var got = await mod.resolve(pick, quality);
  if (!got || !got.url) throw new Error("换源后仍无地址");
  got.from = "换源·" + mod.full;
  got.xSrc = src;
  return got;
}
function xTasks(item, quality, skipSrc) {
  var out = [], n = 0;
  X_KEYS.forEach(function (k) {
    if (k === skipSrc) return;
    var mod = NP[k];
    if (!mod || typeof mod.search !== "function" || typeof mod.resolve !== "function") return;
    out.push({
      name: "换源·" + mod.full, delay: 500 + (n++) * 90, ms: 6500,
      run: function () { return xOneSrc(k, item, quality); }
    });
  });
  return out;
}
async function wyFreeResolve(item, quality) {
  var id = String(item.lxId || item.id || "");
  if (!/^\d+$/.test(id)) {
    try { id = await altTimeout(cmWyIdByKeyword(item.title, item.artist, item.duration), 4500, "网易搜索"); }
    catch (e) { id = ""; }
  }
  if (!id) throw new Error("没匹配到网易云曲目");
  var u = await altTimeout(wyOuterUrl(id), 6000, "网易外链");
  if (!u) throw new Error("网易外链为空");
  return { url: u, quality: quality === "low" ? "low" : "standard", from: "网易外链" };
}
async function aggMedia(musicItem, quality) {
  var p = aggParse(musicItem), it = aggStrip(musicItem);
  var want = MF2LX[quality] || "320k";
  var tasks = [];
  var own = NP[p.src];
  
  if (own && typeof own.resolve === "function") {
    tasks.push({ name: own.full, delay: 0, ms: 7000, run: function () { return own.resolve(it, quality); } });
    if (quality === "super") tasks.push({ name: own.full + "·降档 high", delay: 700, ms: 6000, run: function () { return own.resolve(it, "high"); } });
    if (quality === "high" || quality === "super") tasks.push({ name: own.full + "·降档 standard", delay: 900, ms: 6000, run: function () { return own.resolve(it, "standard"); } });
    if (quality !== "low") tasks.push({ name: own.full + "·降档 low", delay: 1300, ms: 6000, run: function () { return own.resolve(it, "low"); } });
  }
  
  if (p.src === "wy") {
    tasks.push({ name: "网易外链", delay: 0, ms: 6000, run: function () { return wyFreeResolve(it, quality); } });
  }
  
  tasks = tasks.concat(xTasks(it, quality, p.src));
  
  if (typeof publicResolve === "function") {
    tasks.push({ name: "公共接口", delay: 1500, ms: 2500, run: function () {
      return publicResolve(p.src, it.lxId || it.id, want).then(function (pu) {
        if (!pu || !pu.url) throw new Error("未返回地址");
        return { url: pu.url, quality: LX2MF[pu.quality] || quality };
      });
    } });
  }
  

  if (typeof ORIG_LIST !== "undefined") {
    ORIG_LIST.forEach(function (og) {
      if (og.keys && og.keys.length && og.keys.indexOf(p.src) < 0) return;
      tasks.push({ name: "原音源·" + og.label, delay: 1200, ms: 6000, run: function () { return og.resolve(it, quality); } });
      tasks.push({ name: "原音源·重试", delay: 3400, ms: 5000, run: function () { return og.resolve(it, quality); } });
    });
  }
  
  if (p.src !== "mg" && NP.mg && NP.mg.search && NP.mg.resolve) {
    tasks.push({ name: "兜底·咪咕", delay: 2400, ms: 6000, run: function () { return xOneSrc("mg", it, quality); } });
  }
  if (!tasks.length) throw new Error("未知平台 " + p.src);
  

  return fastUrl(p.src, it, quality, tasks, 11000);
}
async function aggLyric(musicItem) {
  var p = aggParse(musicItem), it = aggStrip(musicItem);
  var tasks = [];
  if (NP[p.src] && NP[p.src].lyric) {
    tasks.push({ name: NP[p.src].full, delay: 0, run: function () { return NP[p.src].lyric(it); } });
  }
  tasks.push({ name: "酷狗", delay: 350, run: function () { return kugouLyric(it.title, it.artist, it.duration, p.src === "kg" ? String(it.id) : ""); } });
  tasks.push({ name: "网易", delay: 650, run: function () { return wyLyricByKeyword(it.title, it.artist, it.duration); } });
  return raceLyric(tasks, 9000);
}
async function aggTopLists() {
  

  var keys = AGG_KEYS.filter(function (k) { return NP[k] && NP[k].boardList; });
  var res = await Promise.all(keys.map(function (k) {
    return aggTimeout(Promise.resolve().then(function () { return NP[k].boardList(); }), 9000, k).then(function (r) { return { k: k, r: r }; }).catch(function (e) { console.warn("[convert] " + k + " 榜单失败:", e && e.message); return null; });
  }));
  var groups = [];
  res.forEach(function (x) {
    if (!x) return;
    var m = NP[x.k];
    aggGroups(x.r).forEach(function (g) { if (!g || !g.data || !g.data.length) return; groups.push({ title: m.full + " · " + (g.title || "榜单"), data: g.data.map(function (b) { var y = aggCopy(b); return aggPrefix(y, x.k, "board"); }) }); });
  });
  return { data: groups };
}
async function aggTopDetail(topItem, page) {
  var p = aggParse(topItem);
  if (!NP[p.src] || !NP[p.src].boardSongs) throw new Error("榜单不可用");
  var r = await NP[p.src].boardSongs(aggStrip(topItem), page || 1, 30);
  var bl = aggTidy(r.musicList || []);
  bl.forEach(function (it) { aggPrefix(it, p.src, "music"); });
  return { isEnd: r.isEnd, musicList: bl, topListItem: Object.assign({}, topItem, { musicList: bl }) };
}
async function aggTagList() {
  var keys = AGG_KEYS.filter(function (k) { return NP[k] && NP[k].tagList; });
  var res = await Promise.all(keys.map(function (k) {
    return aggTimeout(Promise.resolve().then(function () { return NP[k].tagList(); }), 9000, k).then(function (r) { return { k: k, r: r }; }).catch(function (e) { console.warn("[convert] " + k + " 歌单分类失败:", e && e.message); return null; });
  }));
  var groups = [];
  res.forEach(function (x) {
    if (!x) return;
    var m = NP[x.k];
    aggGroups(x.r).forEach(function (g) { if (!g || !g.data || !g.data.length) return; groups.push({ title: m.full + " · " + (g.title || "分类"), data: g.data.map(function (t) { var y = aggCopy(t); y.id = x.k + "|" + y.id; y.platform = x.k; return y; }) }); });
  });
  

  var pinned = [];
  groups.forEach(function (g) { if (g.data && g.data[0]) pinned.push(g.data[0]); });
  return { data: groups, pinned: pinned };
}
async function aggSheetsByTag(tag, page) {
  var p = aggParse(tag);
  if (!NP[p.src] || !NP[p.src].tagSheets) return { isEnd: true, data: [] };
  var t = aggStrip(tag); t.id = p.id;
  var r = await NP[p.src].tagSheets(t, page || 1, 20);
  (r.data || []).forEach(function (it) { aggPrefix(it, p.src, "sheet"); });
  return r;
}
async function aggSheetInfo(sheetItem, page) {
  var p = aggParse(sheetItem);
  if (!NP[p.src] || !NP[p.src].sheetDetail) throw new Error("歌单详情不可用");
  var s = aggStrip(sheetItem); s.id = p.id;
  var first = null;
  try {
    first = await NP[p.src].sheetDetail(s, page || 1, 30);
  } catch (e0) {
    

    if ((page || 1) > 1) throw e0;
    var wants = aggNormText(sheetItem && (sheetItem.title || sheetItem.name));
    if (!wants) throw e0;
    var cands = [];
    try {
      var ss = await aggKindSearch(String(sheetItem.title || sheetItem.name), 1, "sheet");
      cands = (ss.data || []).filter(function (x) {
        var q2 = aggParse(x);
        return q2.src && q2.src !== p.src && q2.id && NP[q2.src] && NP[q2.src].sheetDetail &&
          aggNormText(x.title || x.name) === wants;
      }).slice(0, 2);
    } catch (e1) { }
    for (var ci = 0; ci < cands.length && !first; ci++) {
      try {
        var q3 = aggParse(cands[ci]);
        var alt = aggStrip(cands[ci]); alt.id = q3.id;
        first = await aggTimeout(NP[q3.src].sheetDetail(alt, 1, 30), 9000, q3.src);
        p = q3; sheetItem = cands[ci];
      } catch (e2) { }
    }
    if (!first) throw e0;
  }
  (first.musicList || []).forEach(function (it) { aggPrefix(it, p.src, "music"); });
  var si = aggCopy(sheetItem); si.id = p.src + "|" + p.id;
  return { isEnd: first.isEnd, musicList: first.musicList || [], sheetItem: si };
}
async function aggImportSheet(urlLike) {
  var text = String(urlLike || "").trim();
  var reasons = [];
  function take(list, k) {
    var out = (list || []).filter(Boolean);
    if (!out.length) throw new Error("空歌单");
    out.forEach(function (it) { aggPrefix(it, k, "music"); });
    return out;
  }
  

  var p = imParseSheetLink(text);
  if (!p) p = await imExpandShare(text, "sheet");
  if (!p && imParseSongLink(text)) throw new Error("这是单曲链接，请点「导入单曲」；歌单请粘贴歌单分享链接");
  if (p && p.source) {
    var m = NP[p.source];
    if (!m || !m.importSheet) throw new Error("「" + imSrcLabel(p.source) + "」没有歌单导入接口");
    return take(await m.importSheet(p.id), p.source);
  }
  

  if (p && p.id) {
    var order = ["wy", "tx", "kg", "kw", "mg"];
    for (var oi = 0; oi < order.length; oi++) {
      var ok = order[oi], om = NP[ok];
      if (!om || !om.importSheet) continue;
      try { return take(await om.importSheet(p.id), ok); }
      catch (e) { reasons.push(imSrcLabel(ok) + " " + errText(e, "失败")); }
    }
  } else {
    

    for (var i = 0; i < AGG_KEYS.length; i++) {
      var k = AGG_KEYS[i], nm = NP[k];
      if (!nm || !nm.importSheet) continue;
      try { return take(await nm.importSheet(text), k); }
      catch (e) { reasons.push(imSrcLabel(k) + " " + errText(e, "失败")); }
    }
  }
  throw new Error("导入失败: " + (reasons.slice(0, 4).join(" / ") || "没有可用的歌单导入接口"));
}
async function aggImportItem(urlLike) {
  var it = await importItemShared(urlLike, "");
  return aggPrefix(it, it.lxSource || it.source || "wy", "music");
}
async function aggComments(musicItem, page) {
  var p = aggParse(musicItem);
  return commentsOf(p.src, aggStrip(musicItem), page);
}

module.exports = {
  platform: PLUGIN.platform,
  version: PLUGIN.version,
  appVersion: ">0.1.0-alpha.0",
  cacheControl: "no-cache",
  defaultSearchType: "music",
  author: "阿巴阿巴",
  description: "5 平台聚合：酷我 · QQ · 网易云 · 酷狗 · 咪咕\n\n歌手页 v1.3\n· 歌手作品不再只取单一平台，按歌手名聚合 5 平台歌曲\n· 某平台返回空/报错时自动换源兜底，歌手页不再空白\n· 歌手搜索结果先排真实歌手，粉丝号/电台/翻唱号降权\n\n播放 v1.2\n· 三重校验拦截 15s 试听片段（接口时长 / bitrate / 文件体积）\n· 本平台取不到完整版就自动换源，尽最大可能给到整首\n· 换源按 歌名 / 首歌手 / 时长 / Live-伴奏版本 打分，避免串版本\n· 地址落地探测，确认是音频且长度对得上才返回\n· 优先 https，避免安卓明文 http 被拦\n· 失败短缓存，点重试立刻重新取链\n\n搜索：5 平台混排，同名去重\n歌词：原文 + 翻译，缺词自动兜底\n评论 / 歌手 / 专辑 / 歌单 / 榜单 / 导入 全支持\n\n来源：\n①念心音源v1.0.2（全平台）\n②回避聚合v0.0.1（全平台）\n③ Hello World v261107（全平台）",
  supportedSearchType: ["music","lyric","sheet","artist","album"],
  primaryKey: ["lxSource", "lxId"],
  async search(query, page, type) {
    return cachedSearch(type, query, page, function () {
      if (type === "sheet") return aggSearch(query, page, "sheet");
      if (type === "artist" || type === "album") return aggKindSearch(query, page, type);
      if (!type || type === "music" || type === "lyric") return aggSearch(query, page, "music");
      return { isEnd: true, data: [] };
    });
  },
  async getMediaSource(musicItem, quality) {
    try { return await aggMedia(musicItem, quality); }
    catch (e) {
      var m = errText(e, "这首歌暂时取不到可播地址");
      if (/VIP|付费|会员|试听|无版权|下架/.test(m)) m = "该曲目需要会员/已下架，其他平台也没找到可播版本（" + m.slice(0, 60) + "）";
      throw new Error(m.length > 120 ? m.slice(0, 118) + "…" : m);
    }
  },
  async getLyric(musicItem) { return aggLyric(musicItem); },
  async getMusicInfo(musicItem) { return musicItem; },
  async getMusicComments(musicItem, page) { return aggComments(musicItem, page); },
  async getArtistWorks(artistItem, page, type) { return aggArtistWorks(artistItem, page, type); },
  async getAlbumInfo(albumItem, page) { return aggAlbumInfo(albumItem, page); },
  async getTopLists() { return aggTopLists(); },
  async getTopListDetail(topListItem, page) { return aggTopDetail(topListItem, page); },
  async getRecommendSheetTags() { return aggTagList(); },
  async getRecommendPlaylistTags() { return aggTagList(); },
  async getRecommendSheetsByTag(tag, page) { return aggSheetsByTag(tag, page); },
  async getRecommendPlaylistsByTag(tag, page) { return aggSheetsByTag(tag, page); },
  async getMusicSheetInfo(sheetItem, page) { return aggSheetInfo(sheetItem, page); },
  async getPlaylistInfo(sheetItem, page) { return aggSheetInfo(sheetItem, page); },
  async importMusicSheet(urlLike) { return aggImportSheet(urlLike); },
  async importPlaylist(urlLike) { return aggImportSheet(urlLike); },
  async importMusicItem(urlLike) { return aggImportItem(urlLike); }
};

/* ===== 神·综合音源扩展：歌曲宝 + 5sing + 跨源兜底 ===== */
(function(){
  var ax = require("axios");
  var cheerio = require("cheerio");
  var CryptoJS = require("crypto-js");
  var PLAT = module.exports.platform;
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
  var baseSearch = module.exports.search.bind(module.exports);
  var baseMedia = module.exports.getMediaSource.bind(module.exports);
  var baseLyric = module.exports.getLyric.bind(module.exports);

  function norm(s){
    return String(s||"").toLowerCase()
      .replace(/[（(【\[].*?[）)】\]]/g,"")
      .replace(/[\s·•\-_/\\、,，。.!！?？"'“”‘’]+/g,"");
  }
  function shortText(s){
    try { return cheerio.load(String(s||"")).text(); } catch(e){ return String(s||""); }
  }

  /* ---------- 歌曲宝 ---------- */
  async function gbSearch(query, page){
    if ((page||1) > 1) return { isEnd: true, data: [] };
    var res = await ax.get("https://www.gequbao.com/s/" + encodeURIComponent(query), {
      headers: { "User-Agent": UA, "Referer": "https://www.gequbao.com/" },
      timeout: 15000
    });
    var $ = cheerio.load(res.data || "");
    var rows = $(".card-text").find(".row.no-gutters");
    var out = [];
    for (var i=0; i<rows.length; i++){
      var a = $(rows[i]).find("a.hover-zoom").eq(0);
      var href = a.attr("href") || "";
      var m = href.match(/\/music\/(\d+)/);
      if (!m) continue;
      var ta = (a.attr("title") || "").trim();
      var parts = ta.split(" - ");
      var title = (parts[0] || "").trim();
      var artist = (parts.length > 1 ? parts.slice(1).join(" - ") : "").trim();
      if (!title) continue;
      out.push({ id: "gb|" + m[1], lxId: m[1], source: "gb", lxSource: "gb", sourceId: m[1], title: title, artist: artist, platform: PLAT });
    }
    return { isEnd: true, data: out };
  }

  async function gbResolve(item, quality){
    var id = String(item.sourceId || item.lxId || item.id || "").replace(/^gb\|/, "");
    var tempUrl = "https://www.gequbao.com/music/" + id;
    var pageRes = await ax.get(tempUrl, {
      headers: { "User-Agent": UA, "Referer": "https://www.gequbao.com/" },
      timeout: 18000
    });
    var html = typeof pageRes.data === "string" ? pageRes.data : "";
    var pid = "";
    var mNew = html.match(/play_id\\u0022:\\u0022([A-Za-z0-9+/=]+)/);
    if (mNew) pid = mNew[1];
    if (!pid) {
      try {
        var sm = html.match(/<script[^>]*>[\s\S]*?window\.appData\s*=\s*({.*?});[\s\S]*?<\/script>/i);
        if (sm && sm[1]) pid = JSON.parse(sm[1]).play_id || "";
      } catch(e) {}
    }
    if (!pid) throw new Error("歌曲宝没有找到播放ID");
    var cookie = "";
    try {
      var sc = pageRes.headers["set-cookie"] || pageRes.headers["Set-Cookie"] || [];
      var arr = Array.isArray(sc) ? sc : [sc];
      cookie = arr.map(function(c){ return String(c).split(";")[0]; }).join("; ");
    } catch(e) {}
    var headers = {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Requested-With": "XMLHttpRequest",
      "Referer": tempUrl,
      "User-Agent": UA
    };
    if (cookie) headers["Cookie"] = cookie;
    var r = await ax.post("https://www.gequbao.com/member/common-play-url", "id=" + encodeURIComponent(pid) + "&purpose=play", { headers: headers, timeout: 18000 });
    var d = r.data || {};
    if (d.code === 1 && d.data && d.data.url) return { url: d.data.url, quality: quality === "low" ? "low" : "standard", from: "歌曲宝" };
    throw new Error("歌曲宝没有返回播放地址");
  }

  async function gbLyric(item){
    var id = String(item.sourceId || item.lxId || item.id || "").replace(/^gb\|/, "");
    var res = await ax.get("https://www.gequbao.com/music/" + id, {
      headers: { "User-Agent": UA, "Referer": "https://www.gequbao.com/" },
      timeout: 15000
    });
    var $ = cheerio.load(res.data || "");
    return { rawLrc: $("#content-lrc").text().toString() };
  }

  /* ---------- 5sing ---------- */
  async function s5Search(query, page){
    var headers = {
      "User-Agent": UA,
      "Host": "search.5sing.kugou.com",
      "Accept": "application/json, text/javascript, */*; q=0.01",
      "Accept-Language": "zh-CN,zh;q=0.9",
      "Referer": "http://search.5sing.kugou.com/home/index"
    };
    var res = await ax.get("http://search.5sing.kugou.com/home/json", {
      headers: headers,
      params: { keyword: query, sort: 1, page: page || 1, filter: 0, type: 0 },
      timeout: 10000
    });
    var d = res.data || {};
    var list = d.list || [];
    var out = list.map(function(x){
      return {
        id: "5s|" + x.songId, lxId: String(x.songId), source: "5s", lxSource: "5s", sourceId: String(x.songId),
        title: shortText(x.songName), artist: x.singer, singerId: x.singerId,
        album: x.typeName, type: x.type, typeName: x.typeName, typeEname: x.typeEname, platform: PLAT
      };
    });
    var pi = d.pageInfo || {};
    return { isEnd: Number(pi.cur || (page||1)) >= Number(pi.totalPages || 0), data: out };
  }

  async function s5Resolve(item, quality){
    if (quality === "super") quality = "high";
    var songId = String(item.sourceId || item.lxId || item.id || "").replace(/^5s\|/, "");
    var songtype = item.typeEname || (item.type == 1 ? "yc" : item.type == 2 ? "fc" : item.type == 3 ? "bz" : "yc");
    var t = Date.now();
    var sign = "5uytoxQewcvIc1gn1PlNF0T2jbbOzRl5appid=2918clienttime=" + t + "clientver=1000dfid=08wYMS3ob9Yw3UWPbz08PRQVmid=63037fee343fbae9aa4054b2ed6607b5songid=" + songId + "songtype=" + songtype + "uuid=63037fee343fbae9aa4054b2ed6607b5version=6.6.725uytoxQewcvIc1gn1PlNF0T2jbbOzRl5";
    var sig = CryptoJS.MD5(sign).toString();
    var url = "https://5sservice.kugou.com/song/getsongurl?appid=2918&clientver=1000&mid=63037fee343fbae9aa4054b2ed6607b5&uuid=63037fee343fbae9aa4054b2ed6607b5&dfid=08wYMS3ob9Yw3UWPbz08PRQV&songid=" + songId + "&songtype=" + songtype + "&version=6.6.72&clienttime=" + t + "&signature=" + sig;
    var res = await ax.get(url, { headers: { "User-Agent": UA }, timeout: 10000 });
    var data = (res.data || {}).data || {};
    var u;
    if (quality === "standard") u = data.squrl ?? data.lqurl;
    else if (quality === "high") u = data.hqurl ?? data.hqurl_backup;
    else u = data.lqurl ?? data.lqurl_backup;
    if (!u) throw new Error("5sing没有返回播放地址");
    return { url: u, quality: quality, from: "5sing" };
  }

  async function s5Lyric(item){
    var songId = String(item.sourceId || item.lxId || item.id || "").replace(/^5s\|/, "");
    var type = item.typeEname || (item.type == 1 ? "yc" : item.type == 2 ? "fc" : item.type == 3 ? "bz" : "yc");
    var res = await ax.get("http://5sing.kugou.com/fm/m/json/lrc", { params: { songId: songId, songType: type }, timeout: 10000 });
    return { rawLrc: (res.data || {}).txt || "" };
  }

  function scoreCand(c, target){
    var ct = norm(c.title), tt = norm(target.title || "");
    if (!ct || !tt) return -1;
    var s = 0;
    if (ct === tt) s += 100;
    else if (ct.indexOf(tt) >= 0 || tt.indexOf(ct) >= 0) s += 60;
    else return -1;
    var ca = norm(c.artist), ta = norm(target.artist || "");
    if (ca && ta && (ca.indexOf(ta) >= 0 || ta.indexOf(ca) >= 0)) s += 40;
    else if (ca && ta) s -= 10;
    if (c.duration && target.duration && Math.abs(Number(c.duration) - Number(target.duration)) <= 8) s += 15;
    return s;
  }
  function pickCand(list, target){
    var best = null, bs = 0;
    (list || []).forEach(function(c){ var s = scoreCand(c, target); if (s > bs) { bs = s; best = c; } });
    return bs >= 80 ? best : null;
  }
  function queryOf(item){ return [item.title, item.artist].filter(Boolean).join(" "); }

  async function baseSearchFiltered(query, page, keys){
    var tasks = keys.map(function(k){
      var mod = (typeof NP !== "undefined") ? NP[k] : null;
      if (!mod || typeof mod.search !== "function") return Promise.resolve({ isEnd: true, data: [] });
      return Promise.resolve(mod.search(query, page || 1, 30)).then(function(r){
        var arr = ((r && r.data) || []).filter(Boolean);
        arr.forEach(function(it){
          var raw = String(it.id || it.lxId || "");
          if (raw && raw.indexOf("|") < 0) it.id = k + "|" + raw;
          it.platform = PLAT; it.lxSource = k; it.source = k; it.sourceId = raw;
        });
        return { isEnd: r ? !!r.isEnd : true, data: arr };
      }).catch(function(){ return { isEnd: true, data: [] }; });
    });
    var rs = await Promise.all(tasks);
    var all = [], ended = true;
    rs.forEach(function(r){ if (!r.isEnd) ended = false; all = all.concat(r.data || []); });
    try {
      if (typeof aggDedupList === "function") all = aggDedupList(all);
      if (typeof aggExactFirst === "function") all = aggExactFirst(all, query);
      if (typeof rkSort === "function") all = rkSort(all, query);
    } catch(e) {}
    return { isEnd: ended, data: all };
  }

  async function baseFallback(item, quality){
    var enabled = __getEnabledSourceKeys();
    var bk = __baseKeysAllowed(enabled);
    if (enabled && !bk.length) throw new Error("基础源已关闭");
    var r = enabled === null ? await baseSearch(queryOf(item), 1, "music") : await baseSearchFiltered(queryOf(item), 1, bk);
    var cand = pickCand(r && r.data, item);
    if (!cand) throw new Error("其他平台没匹配到");
    return await baseMedia(cand, quality);
  }

  module.exports.search = async function(query, page, type){
    if (type && type !== "music" && type !== "lyric") return baseSearch(query, page, type);
    if (type === "lyric") return baseSearch(query, page, type);
    var enabled = __getEnabledSourceKeys();
    if (enabled && enabled.length === 0) return { isEnd: true, data: [] };
    var bk = __baseKeysAllowed(enabled);
    var tasks = [];
    if (enabled === null) tasks.push(baseSearch(query, page, "music"));
    else if (bk.length > 0) tasks.push(baseSearchFiltered(query, page, bk));
    if (!enabled || enabled.indexOf("gb") >= 0) tasks.push(gbSearch(query, page || 1));
    if (!enabled || enabled.indexOf("5s") >= 0) tasks.push(s5Search(query, page || 1));
    if (!tasks.length) return { isEnd: true, data: [] };
    var rs = await Promise.allSettled(tasks);
    var all = [], ended = true;
    rs.forEach(function(r){
      if (r.status === "fulfilled" && r.value) {
        if (!r.value.isEnd) ended = false;
        (r.value.data || []).forEach(function(x){ if (x) all.push(x); });
      }
    });
    var seen = {}, out = [];
    all.forEach(function(it){
      if (!it) return;
      it.platform = PLAT;
      __tagItem(it);
      var k = norm(it.title) + "|" + norm(it.artist);
      if (!seen[k]) { seen[k] = 1; out.push(it); }
    });
    return { isEnd: ended, data: out.slice(0, 80) };
  };

  module.exports.getMediaSource = async function(item, quality){
    item = item || {};
    var src = String(item.source || item.lxSource || "").toLowerCase();
    var enabled = __getEnabledSourceKeys();
    var bk = __baseKeysAllowed(enabled);
    if (src === "gb") {
      try { return await gbResolve(item, quality); }
      catch(e) {
        if (!enabled || bk.length) { try { return await baseFallback(item, quality); } catch(_) {} }
        if (!enabled || enabled.indexOf("5s") >= 0) {
          try { var r5 = await s5Search(queryOf(item), 1); var c5 = pickCand(r5.data, item); if (c5) return await s5Resolve(c5, quality); } catch(_) {}
        }
        throw e;
      }
    }
    if (src === "5s") {
      try { return await s5Resolve(item, quality); }
      catch(e) {
        if (!enabled || bk.length) { try { return await baseFallback(item, quality); } catch(_) {} }
        if (!enabled || enabled.indexOf("gb") >= 0) {
          try { var r2 = await gbSearch(queryOf(item), 1); var c2 = pickCand(r2.data, item); if (c2) return await gbResolve(c2, quality); } catch(_) {}
        }
        throw e;
      }
    }
    try { return await __withBaseKeys(bk, function(){ return baseMedia(item, quality); }); }
    catch(e) {
      var q = queryOf(item);
      if (!enabled || enabled.indexOf("gb") >= 0) {
        try { var rg = await gbSearch(q, 1); var cg = pickCand(rg.data, item); if (cg) return await gbResolve(cg, quality); } catch(_) {}
      }
      if (!enabled || enabled.indexOf("5s") >= 0) {
        try { var r5b = await s5Search(q, 1); var c5b = pickCand(r5b.data, item); if (c5b) return await s5Resolve(c5b, quality); } catch(_) {}
      }
      throw e;
    }
  };

  module.exports.getLyric = async function(item){
    item = item || {};
    var src = String(item.source || item.lxSource || "").toLowerCase();
    if (src === "gb") return await gbLyric(item);
    if (src === "5s") return await s5Lyric(item);
    try { return await baseLyric(item); } catch(e) {
      try { var rg = await gbSearch(queryOf(item), 1); var cg = pickCand(rg.data, item); if (cg) return await gbLyric(cg); } catch(_) {}
      throw e;
    }
  };

  module.exports.description = "神·超级综合音源（10源聚合 v2.2.0）\n\n聚合 酷我·QQ音乐·网易云·酷狗·咪咕·歌曲宝·5sing·哔哩哔哩·开心汽水·猫耳FM。\n每条结果的专辑列最前面会写「神·来源」，如 神·酷我、神·网易云、神·哔哩哔哩。\n\n来源开关：在插件变量「启用音源开关（数字编号）」里留空=全部；填数字 1-10 只搜对应源（1酷我 2QQ音乐 3网易云 4酷狗 5咪咕 6歌曲宝 7 5sing 8哔哩哔哩 9开心汽水 10猫耳FM）；多个用逗号；填 0 或 关闭=全部停用不联网。\n\n说明：只抓公开可访问的搜索结果，不能保证 100% 所有歌都能播；VIP/版权下架或无公开音源的曲目仍可能失败。";
  module.exports.author = "豆包为神定制";
})();

module.exports.version = "1.0.1";
module.exports.srcUrl = "https://raw.githubusercontent.com/165fzs/shen-zonghe-musicfree/main/shen_zonghe.js";


var __QS_EXPORTS = (function(){
  var module = { exports: {} };
  var exports = module.exports;
var _0xod8='jsjiami.com.v7';'use strict';const _0x448874=_0x42e4;(function(_0x32c1b8,_0x5638a7,_0x18da4d,_0x3a62d1,_0xf90665,_0x45722a,_0x2953da){return _0x32c1b8=_0x32c1b8>>0x4,_0x45722a='hs',_0x2953da='hs',function(_0x5a85c7,_0x51b5c7,_0x53a834,_0xfa5ca4,_0x26fed9){const _0x3e9730=_0x42e4;_0xfa5ca4='tfi',_0x45722a=_0xfa5ca4+_0x45722a,_0x26fed9='up',_0x2953da+=_0x26fed9,_0x45722a=_0x53a834(_0x45722a),_0x2953da=_0x53a834(_0x2953da),_0x53a834=0x0;const _0x510342=_0x5a85c7();while(!![]&&--_0x3a62d1+_0x51b5c7){try{_0xfa5ca4=parseInt(_0x3e9730(0xd8,'4O%y'))/0x1*(-parseInt(_0x3e9730(0x1ed,'i83l'))/0x2)+-parseInt(_0x3e9730(0xe8,'wZ2s'))/0x3*(parseInt(_0x3e9730(0x1c7,'s$2&'))/0x4)+-parseInt(_0x3e9730(0xf9,'!8#1'))/0x5+-parseInt(_0x3e9730(0x148,'^8lF'))/0x6+-parseInt(_0x3e9730(0x197,'^8lF'))/0x7*(-parseInt(_0x3e9730(0x1f0,'BuJS'))/0x8)+-parseInt(_0x3e9730(0xb3,'aB9k'))/0x9+parseInt(_0x3e9730(0x1bb,'POC9'))/0xa;}catch(_0x4d4396){_0xfa5ca4=_0x53a834;}finally{_0x26fed9=_0x510342[_0x45722a]();if(_0x32c1b8<=_0x3a62d1)_0x53a834?_0xf90665?_0xfa5ca4=_0x26fed9:_0xf90665=_0x26fed9:_0x53a834=_0x26fed9;else{if(_0x53a834==_0xf90665['replace'](/[OpFnBwKQHJIWPrEYlSDL=]/g,'')){if(_0xfa5ca4===_0x51b5c7){_0x510342['un'+_0x45722a](_0x26fed9);break;}_0x510342[_0x2953da](_0x26fed9);}}}}}(_0x18da4d,_0x5638a7,function(_0x570dbd,_0x45c771,_0xd4f987,_0x3403a0,_0x1377e4,_0x2e92cd,_0x406833){return _0x45c771='\x73\x70\x6c\x69\x74',_0x570dbd=arguments[0x0],_0x570dbd=_0x570dbd[_0x45c771](''),_0xd4f987=`\x72\x65\x76\x65\x72\x73\x65`,_0x570dbd=_0x570dbd[_0xd4f987]('\x76'),_0x3403a0=`\x6a\x6f\x69\x6e`,(0x1b8619,_0x570dbd[_0x3403a0](''));});}(0xca0,0x29405,_0x1301,0xcc),_0x1301)&&(_0xod8=0xcc);Object[_0x448874(0x10c,'yvre')](exports,_0x448874(0xda,'9xJx'),{'value':!![]});const _0x763ec9=require(_0x448874(0x130,'BuJS')),_0x24bc63=0x14,_0x19430d=new Date(_0x448874(0x159,'k$DW'));function _0x42e4(_0x545acf,_0x1a1ee7){const _0x130178=_0x1301();return _0x42e4=function(_0x42e468,_0x2ef307){_0x42e468=_0x42e468-0x81;let _0x16b198=_0x130178[_0x42e468];if(_0x42e4['wRNWQQ']===undefined){var _0x471c12=function(_0x15c313){const _0x3b2651='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';let _0x49417b='',_0x4e4e42='';for(let _0x21bfa1=0x0,_0x2d57a1,_0x3b185f,_0x5e482d=0x0;_0x3b185f=_0x15c313['charAt'](_0x5e482d++);~_0x3b185f&&(_0x2d57a1=_0x21bfa1%0x4?_0x2d57a1*0x40+_0x3b185f:_0x3b185f,_0x21bfa1++%0x4)?_0x49417b+=String['fromCharCode'](0xff&_0x2d57a1>>(-0x2*_0x21bfa1&0x6)):0x0){_0x3b185f=_0x3b2651['indexOf'](_0x3b185f);}for(let _0x19273f=0x0,_0x26daef=_0x49417b['length'];_0x19273f<_0x26daef;_0x19273f++){_0x4e4e42+='%'+('00'+_0x49417b['charCodeAt'](_0x19273f)['toString'](0x10))['slice'](-0x2);}return decodeURIComponent(_0x4e4e42);};const _0x1977ef=function(_0x19c9ae,_0x50413a){let _0x56eee1=[],_0xc41770=0x0,_0x201a8f,_0x2db128='';_0x19c9ae=_0x471c12(_0x19c9ae);let _0xca7b6d;for(_0xca7b6d=0x0;_0xca7b6d<0x100;_0xca7b6d++){_0x56eee1[_0xca7b6d]=_0xca7b6d;}for(_0xca7b6d=0x0;_0xca7b6d<0x100;_0xca7b6d++){_0xc41770=(_0xc41770+_0x56eee1[_0xca7b6d]+_0x50413a['charCodeAt'](_0xca7b6d%_0x50413a['length']))%0x100,_0x201a8f=_0x56eee1[_0xca7b6d],_0x56eee1[_0xca7b6d]=_0x56eee1[_0xc41770],_0x56eee1[_0xc41770]=_0x201a8f;}_0xca7b6d=0x0,_0xc41770=0x0;for(let _0x28ce67=0x0;_0x28ce67<_0x19c9ae['length'];_0x28ce67++){_0xca7b6d=(_0xca7b6d+0x1)%0x100,_0xc41770=(_0xc41770+_0x56eee1[_0xca7b6d])%0x100,_0x201a8f=_0x56eee1[_0xca7b6d],_0x56eee1[_0xca7b6d]=_0x56eee1[_0xc41770],_0x56eee1[_0xc41770]=_0x201a8f,_0x2db128+=String['fromCharCode'](_0x19c9ae['charCodeAt'](_0x28ce67)^_0x56eee1[(_0x56eee1[_0xca7b6d]+_0x56eee1[_0xc41770])%0x100]);}return _0x2db128;};_0x42e4['qGgcde']=_0x1977ef,_0x545acf=arguments,_0x42e4['wRNWQQ']=!![];}const _0x2436af=_0x130178[0x0],_0x38b388=_0x42e468+_0x2436af,_0x292928=_0x545acf[_0x38b388];return!_0x292928?(_0x42e4['BIgaGP']===undefined&&(_0x42e4['BIgaGP']=!![]),_0x16b198=_0x42e4['qGgcde'](_0x16b198,_0x2ef307),_0x545acf[_0x38b388]=_0x16b198):_0x16b198=_0x292928,_0x16b198;},_0x42e4(_0x545acf,_0x1a1ee7);}function _0x47e8fc(){const _0x1a6e1b=_0x448874,_0x4bc602={'Muayx':function(_0x6f6fad,_0x41be4f){return _0x6f6fad>_0x41be4f;}},_0x1af29c=new Date();return _0x4bc602[_0x1a6e1b(0x12b,'9xJx')](_0x1af29c,_0x19430d);}function _0x3f73ef(_0x167e16){const _0x845d18=_0x448874,_0x475f16={'WKyto':function(_0x24a055,_0x18a757){return _0x24a055===_0x18a757;},'kNrel':_0x845d18(0xfd,'U1EQ'),'lWtUP':function(_0x4e07c7,_0x5c1719){return _0x4e07c7+_0x5c1719;}},_0x388879=_0x475f16[_0x845d18(0x177,'5Y3q')](_0x167e16?.[_0x845d18(0x9e,'oS2s')]?.[_0x845d18(0x15c,'5Y3q')],!![])?_0x475f16[_0x845d18(0xc8,'8R5*')]:'';return{'id':_0x167e16[_0x845d18(0x17a,'Tb@y')],'title':_0x475f16[_0x845d18(0x204,'4O%y')](_0x167e16[_0x845d18(0xb2,'aB9k')],_0x388879),'artist':_0x167e16[_0x845d18(0x1d2,'d1v9')][_0x845d18(0x1a5,'8R5*')],'artwork':_0x167e16[_0x845d18(0xe3,'H8IA')]};}function _0x16a38d(_0x5d9c67){const _0x1d0f1c=_0x448874,_0x70e28={'QsIPV':function(_0xbcbf27,_0x6b165e){return _0xbcbf27===_0x6b165e;},'SRrcG':_0x1d0f1c(0x12a,'FJQ1'),'vknaX':function(_0xdd415e,_0x10b058){return _0xdd415e+_0x10b058;}},_0xbcae89=_0x70e28[_0x1d0f1c(0x1d5,'U^CT')](_0x5d9c67?.[_0x1d0f1c(0xd3,'8e*R')]?.[_0x1d0f1c(0xcb,'aB9k')]?.[_0x1d0f1c(0x178,'p$fv')],!![])?_0x70e28[_0x1d0f1c(0xa7,'2WbF')]:'',_0x2853ad=_0x5d9c67[_0x1d0f1c(0xe0,'FJQ1')][_0x1d0f1c(0x179,'CENQ')][_0x1d0f1c(0x18f,'5Y3q')][_0x1d0f1c(0x135,'Hchf')],_0xc3e6f1=_0x5d9c67[_0x1d0f1c(0xc4,'xj9v')][_0x1d0f1c(0xd5,'j*D#')][_0x1d0f1c(0x1ee,'TH25')][_0x1d0f1c(0x110,'Y]80')];return{'id':_0x5d9c67[_0x1d0f1c(0xb8,'k$DW')]['id'],'title':_0x70e28[_0x1d0f1c(0x127,'8R5*')](_0x5d9c67[_0x1d0f1c(0x189,'RlAI')][_0x1d0f1c(0xa2,'XT^P')],_0xbcae89),'artist':_0x5d9c67[_0x1d0f1c(0x167,'Tb@y')][_0x1d0f1c(0xc6,'H8IA')][0x0][_0x1d0f1c(0x1e6,'[V1Y')],'artistId':_0x5d9c67[_0x1d0f1c(0x111,'j*D#')][_0x1d0f1c(0xfe,']jT]')][0x0]['id'],'album':_0x5d9c67[_0x1d0f1c(0x176,'O8Qj')][_0x1d0f1c(0xe2,'FJQ1')][_0x1d0f1c(0x9b,'Tb@y')],'albumId':_0x5d9c67[_0x1d0f1c(0x205,']jT]')][_0x1d0f1c(0x1ba,'^8lF')]['id'],'artwork':_0x1d0f1c(0x17c,'d1v9')+_0x2853ad+'~'+_0xc3e6f1+_0x1d0f1c(0x9c,'H8IA')};}function _0x49565e(_0x5b7816){const _0x4d00ae=_0x448874,_0x561de1={'BLnyt':function(_0x5c88bc,_0x50d60f){return _0x5c88bc===_0x50d60f;},'tKctf':_0x4d00ae(0x161,'8e*R'),'lkYdP':function(_0x3ed275,_0x19cd5f){return _0x3ed275+_0x19cd5f;}},_0xfe24c4=_0x561de1[_0x4d00ae(0x1d8,'Q@tZ')](_0x5b7816?.[_0x4d00ae(0x184,'8R5*')]?.[_0x4d00ae(0x103,'iap]')],!![])?_0x561de1[_0x4d00ae(0x1b0,'Y]80')]:'',_0x1f70b4=_0x5b7816[_0x4d00ae(0x1a9,'1g0v')][_0x4d00ae(0x14e,')^K7')][_0x4d00ae(0x13e,'Y]80')],_0x19277a=_0x5b7816[_0x4d00ae(0x1f8,'8e*R')][_0x4d00ae(0xd9,'U^CT')][_0x4d00ae(0x1f3,'POC9')];return{'id':_0x5b7816['id'],'title':_0x561de1[_0x4d00ae(0xee,']jT]')](_0x5b7816[_0x4d00ae(0xdd,'NAtL')],_0xfe24c4),'artist':_0x5b7816[_0x4d00ae(0x1e7,'Hchf')][0x0][_0x4d00ae(0x131,'xj9v')],'artistId':_0x5b7816[_0x4d00ae(0x1bc,'k$DW')][0x0]['id'],'album':_0x5b7816[_0x4d00ae(0xb9,'2WbF')][_0x4d00ae(0x11e,'d1v9')],'albumId':_0x5b7816[_0x4d00ae(0x203,'iap]')]['id'],'artwork':_0x4d00ae(0xff,'[V1Y')+_0x1f70b4+'~'+_0x19277a+_0x4d00ae(0x151,'s$2&')};}function _0x16803b(_0x1f38af){const _0x3fbc8a=_0x448874,_0x32d4db={'xjMpy':function(_0x5472e3,_0x21dbec){return _0x5472e3===_0x21dbec;},'PubIb':_0x3fbc8a(0x121,'c(ux'),'HArAy':function(_0x3c0647,_0x332143){return _0x3c0647+_0x332143;}},_0x57c539=_0x32d4db[_0x3fbc8a(0x145,'c(ux')](_0x1f38af?.[_0x3fbc8a(0xa0,'wZ2s')]?.[_0x3fbc8a(0x140,'[V1Y')]?.[_0x3fbc8a(0x9f,'Hchf')]?.[_0x3fbc8a(0x1b4,'[V1Y')]?.[_0x3fbc8a(0x206,'s$2&')],!![])?_0x32d4db[_0x3fbc8a(0xcc,'oS2s')]:'',_0x4f925b=_0x1f38af[_0x3fbc8a(0x10e,'NAtL')][_0x3fbc8a(0x19d,'aB9k')][_0x3fbc8a(0x189,'RlAI')][_0x3fbc8a(0x188,'9xJx')][_0x3fbc8a(0xab,'1g0v')][_0x3fbc8a(0xec,'5Y3q')],_0x412208=_0x1f38af[_0x3fbc8a(0xae,'CENQ')][_0x3fbc8a(0xf3,'NAtL')][_0x3fbc8a(0xd2,'5Y3q')][_0x3fbc8a(0x1f8,'8e*R')][_0x3fbc8a(0x18c,'Q@tZ')][_0x3fbc8a(0x85,'d1v9')];return{'id':_0x1f38af[_0x3fbc8a(0xe5,'2WbF')][_0x3fbc8a(0x1dd,'U1EQ')][_0x3fbc8a(0x1ce,'yvre')]['id'],'title':_0x32d4db[_0x3fbc8a(0xa5,'FJQ1')](_0x1f38af[_0x3fbc8a(0x8a,'e$xy')][_0x3fbc8a(0x156,'BuJS')][_0x3fbc8a(0xf1,'s$2&')][_0x3fbc8a(0x131,'xj9v')],_0x57c539),'artist':_0x1f38af[_0x3fbc8a(0x1d9,'d1v9')][_0x3fbc8a(0x19d,'aB9k')][_0x3fbc8a(0x111,'j*D#')][_0x3fbc8a(0x12d,'RlAI')][0x0][_0x3fbc8a(0xc7,']jT]')],'artistId':_0x1f38af[_0x3fbc8a(0x142,'Y]80')][_0x3fbc8a(0x87,'8R5*')][_0x3fbc8a(0x122,'4O%y')][_0x3fbc8a(0x15a,'iap]')][0x0]['id'],'album':_0x1f38af[_0x3fbc8a(0xa8,'FJQ1')][_0x3fbc8a(0x140,'[V1Y')][_0x3fbc8a(0x16a,'CENQ')][_0x3fbc8a(0x1c9,'aB9k')][_0x3fbc8a(0x182,'m$n7')],'albumId':_0x1f38af[_0x3fbc8a(0x1e9,'(r#s')][_0x3fbc8a(0x87,'8R5*')][_0x3fbc8a(0x1fd,'NAtL')][_0x3fbc8a(0x1a9,'1g0v')]['id'],'artwork':_0x3fbc8a(0x1e2,'1g0v')+_0x4f925b+'~'+_0x412208+_0x3fbc8a(0xa6,'Hchf')};}function _0x28e674(_0x3784fa){const _0xfe89de=_0x448874,_0x540d39={'ZpVPg':function(_0x5bf265,_0x16a3da){return _0x5bf265===_0x16a3da;},'ZqNCY':_0xfe89de(0x1de,'s$2&'),'QonmJ':function(_0x269844,_0x4c3c9d){return _0x269844+_0x4c3c9d;}},_0x21a73c=_0x540d39[_0xfe89de(0x1f5,'yvre')](_0x3784fa?.[_0xfe89de(0x101,'U1EQ')][0x0]?.[_0xfe89de(0x142,'Y]80')]?.[_0xfe89de(0x1c8,'U1EQ')]?.[_0xfe89de(0x1fc,'XT^P')]?.[_0xfe89de(0x103,'iap]')],!![])?_0x540d39[_0xfe89de(0x118,'yvre')]:'',_0x17ddc0=_0x3784fa[_0xfe89de(0xd6,'XT^P')][0x0][_0xfe89de(0x19e,'5Y3q')][_0xfe89de(0xfb,'wZ2s')][_0xfe89de(0xb4,'BuJS')][_0xfe89de(0x128,'Yj*B')],_0x24755f=_0x3784fa[_0xfe89de(0x89,'4O%y')][0x0][_0xfe89de(0x1ae,'Hchf')][_0xfe89de(0x15b,'2WbF')][_0xfe89de(0x13d,'NAtL')][_0xfe89de(0x168,'FJQ1')];return{'id':_0x3784fa[_0xfe89de(0x19f,'d1v9')][0x0][_0xfe89de(0xbf,'8e*R')][_0xfe89de(0x193,'d1v9')]['id'],'title':_0x540d39[_0xfe89de(0x201,'s$2&')](_0x3784fa[_0xfe89de(0x1c4,'[V1Y')][0x0][_0xfe89de(0x1cb,'TH25')][_0xfe89de(0x1c6,'c(ux')][_0xfe89de(0x191,')^K7')],_0x21a73c),'artist':_0x3784fa[_0xfe89de(0x16e,'!8#1')][0x0][_0xfe89de(0xbc,'j*D#')][_0xfe89de(0x19a,'NAtL')][_0xfe89de(0x1d3,'CENQ')][_0xfe89de(0x162,'2WbF')],'createUserId':_0x3784fa[_0xfe89de(0x101,'U1EQ')][0x0][_0xfe89de(0xae,'CENQ')][_0xfe89de(0x90,'iap]')][_0xfe89de(0x138,'H8IA')]['id'],'description':_0x3784fa[_0xfe89de(0x17b,'Yj*B')][0x0][_0xfe89de(0x15f,'O8Qj')][_0xfe89de(0x154,'tQP5')][_0xfe89de(0x147,'yvre')],'artwork':_0xfe89de(0xd0,'i83l')+_0x17ddc0+'~'+_0x24755f+_0xfe89de(0x183,'Tb@y'),'createTime':_0x3784fa[_0xfe89de(0x164,')^K7')][0x0][_0xfe89de(0x1a1,'8R5*')][_0xfe89de(0x17f,'oS2s')][_0xfe89de(0x1af,'4O%y')]};}function _0x5f5bca(_0x499aea){const _0x138f3d=_0x448874,_0x485fc5=new Date(_0x499aea[_0x138f3d(0x1ad,'XT^P')]);return{'id':_0x499aea['id'],'nickName':_0x499aea[_0x138f3d(0xe9,'oS2s')][_0x138f3d(0xb5,'9xJx')],'avatar':_0x499aea[_0x138f3d(0x8b,'BuJS')][_0x138f3d(0x86,'iap]')]&&_0x499aea[_0x138f3d(0x141,'kMZ$')][_0x138f3d(0x11f,'xj9v')][_0x138f3d(0x170,'!8#1')][0x0],'comment':_0x499aea[_0x138f3d(0x129,'m$n7')],'like':_0x499aea[_0x138f3d(0x200,'FJQ1')],'createAt':_0x485fc5[_0x138f3d(0x19b,'BuJS')]()};}const _0x457aa7={'Accept':_0x448874(0x195,'U^CT'),'Content-Type':_0x448874(0x158,'8R5*'),'User-Agent':_0x448874(0x94,'BuJS'),'X-Argus':'=','x-common-params-v2':_0x448874(0xca,'j*D#')};async function _0x58e6db(_0x2884b3,_0x38f01c){const _0x3c258e=_0x448874,_0x4aba47={'cpOuf':function(_0x2a35ee){return _0x2a35ee();},'BnGSC':function(_0x392e52,_0x35f97c){return _0x392e52!==_0x35f97c;},'YeJgU':_0x3c258e(0x163,'iap]'),'tobnz':_0x3c258e(0x119,'Q@tZ'),'aiZTQ':function(_0x38e75e,_0x53930f){return _0x38e75e*_0x53930f;},'JxTvS':function(_0x51ab03,_0x318a2c){return _0x51ab03-_0x318a2c;},'laFPb':_0x3c258e(0x10b,'XT^P'),'ijjJl':_0x3c258e(0x8f,'xj9v'),'kDEDH':_0x3c258e(0x187,'(r#s'),'UsNtd':function(_0x51c8de,_0x18694a){return _0x51c8de===_0x18694a;},'RxQfg':function(_0x28b817,_0x2a059b){return _0x28b817<_0x2a059b;}};if(_0x4aba47[_0x3c258e(0x190,'(r#s')](_0x47e8fc)){if(_0x4aba47[_0x3c258e(0x16d,'tQP5')](_0x4aba47[_0x3c258e(0x117,'U1EQ')],_0x4aba47[_0x3c258e(0x181,'POC9')]))return;else return;}const _0x16bb25=_0x4aba47[_0x3c258e(0x9a,'Tb@y')](_0x4aba47[_0x3c258e(0x171,'i83l')](_0x38f01c,0x1),_0x24bc63),_0xb1c311=(await _0x763ec9[_0x3c258e(0x1be,'O8Qj')][_0x3c258e(0x10f,'(NQ5')](_0x4aba47[_0x3c258e(0xc2,'5Y3q')],{'params':{'keyword':_0x2884b3,'search_type':_0x4aba47[_0x3c258e(0x82,'c(ux')],'limit':_0x24bc63,'real_offset':_0x16bb25,'search_source':_0x4aba47[_0x3c258e(0xc5,'Hchf')]}}))[_0x3c258e(0xa1,'[V1Y')],_0x573f97=_0xb1c311[_0x3c258e(0xce,'p$fv')][_0x3c258e(0x173,'xj9v')][_0x3c258e(0x150,'[V1Y')](_0x3f73ef);return{'isEnd':_0x4aba47[_0x3c258e(0x1b7,'3sU9')](_0xb1c311[_0x3c258e(0x93,'9xJx')][_0x3c258e(0x174,'U^CT')][_0x3c258e(0x1a4,'oS2s')],0x0)||_0x4aba47[_0x3c258e(0x136,'d1v9')](_0xb1c311[_0x3c258e(0x1f4,'NAtL')][_0x3c258e(0x105,'i83l')][_0x3c258e(0x1ea,'!8#1')],_0x24bc63)?!![]:![],'data':_0x573f97};}async function _0x86473c(_0x43dca9){const _0x4af19a=_0x448874,_0x1f9e8a={'eGqzN':function(_0x319f81){return _0x319f81();},'Vvoph':_0x4af19a(0xf5,')^K7'),'dzXCU':_0x4af19a(0xf6,'U^CT')};if(_0x1f9e8a[_0x4af19a(0x84,'FJQ1')](_0x47e8fc))return;const _0x2acb4a=(await _0x763ec9[_0x4af19a(0x1ca,'TH25')][_0x4af19a(0x172,'tQP5')](_0x1f9e8a[_0x4af19a(0x14f,'oS2s')],{'params':{'sources':_0x1f9e8a[_0x4af19a(0x1c3,'TH25')],'need_author':!![],'need_album':!![],'need_ugc':!![],'need_stat':!![],'item_ids':_0x43dca9['id']}}))[_0x4af19a(0x13f,'(r#s')];return{'artwork':_0x2acb4a[_0x4af19a(0x1da,']jT]')][_0x4af19a(0xe4,'!8#1')][0x0][_0x4af19a(0x1db,'8e*R')],'rawLrc':_0x2acb4a[_0x4af19a(0x1fa,'Hchf')][_0x4af19a(0xe4,'!8#1')][0x0][_0x4af19a(0x1a7,'H8IA')][_0x4af19a(0x1c1,'Q@tZ')]};}async function _0x49e305(_0x1214a0,_0x3e5938){const _0xb686fe=_0x448874,_0x14d17b={'WMzoS':function(_0x2e51e9,_0x5c242a){return _0x2e51e9-_0x5c242a;},'wRgvp':_0xb686fe(0x152,'BuJS'),'IQDTv':_0xb686fe(0xe6,'aB9k'),'cFTTH':_0xb686fe(0x1fb,'1g0v'),'sPkLF':_0xb686fe(0x1a2,'Hchf'),'VnlCk':_0xb686fe(0x146,'BuJS'),'JGntl':_0xb686fe(0x18a,'9xJx'),'bLhXu':_0xb686fe(0xed,'d1v9'),'lWqLp':_0xb686fe(0xf8,'FJQ1'),'SzAia':_0xb686fe(0x198,'H8IA')},_0x49f1a6=_0xb686fe(0xb1,'Yj*B')+_0x1214a0['id']+_0xb686fe(0x1d4,'Yj*B'),_0x2d6a1c=(await _0x763ec9[_0xb686fe(0x16f,'H8IA')][_0xb686fe(0x1a8,'Hchf')](_0x49f1a6))[_0xb686fe(0x8e,'kMZ$')];try{const _0x1e69ff=(await _0x763ec9[_0xb686fe(0x1eb,'c(ux')][_0xb686fe(0xa3,'8R5*')](_0x2d6a1c[_0xb686fe(0xba,'9xJx')][_0xb686fe(0x11d,'CENQ')]))[_0xb686fe(0x97,'yvre')],_0x22ec68=_0x1e69ff[_0xb686fe(0x1e3,']jT]')][_0xb686fe(0x12e,'!8#1')][_0xb686fe(0x1b1,'8t6q')],_0x247e36=_0x22ec68[_0x14d17b[_0xb686fe(0xbb,'d1v9')](_0x22ec68[_0xb686fe(0x1ea,'!8#1')],0x1)],_0x58af55=_0x247e36[_0xb686fe(0x1c5,'5Y3q')];return{'url':_0x58af55[_0xb686fe(0x14d,'U^CT')](_0x14d17b[_0xb686fe(0x157,'iap]')],_0x14d17b[_0xb686fe(0x207,'kMZ$')]),'headers':{'Accept':_0x14d17b[_0xb686fe(0x98,'(r#s')],'Accept-Language':_0x14d17b[_0xb686fe(0x113,'aB9k')],'Cache-Control':_0x14d17b[_0xb686fe(0x13a,'(r#s')],'Pragma':_0x14d17b[_0xb686fe(0x1f7,'s$2&')],'Range':_0x14d17b[_0xb686fe(0x1fe,'NAtL')],'Referer':_0x14d17b[_0xb686fe(0x1c0,'8e*R')],'User-Agent':_0x14d17b[_0xb686fe(0x14c,'p$fv')]}};}catch(_0x353baf){return console[_0xb686fe(0x13b,'s$2&')](_0x14d17b[_0xb686fe(0x1cf,'Hchf')],_0x353baf),{'url':''};}}async function _0x5d79f5(){const _0x140f48=_0x448874,_0x4679b2={'UtiBr':_0x140f48(0x139,'tQP5'),'cpSiy':_0x140f48(0xd4,'^8lF'),'knxIo':_0x140f48(0x120,'8R5*'),'GhoXQ':_0x140f48(0x116,'i83l'),'IKoBk':_0x140f48(0x1f2,'Tb@y'),'lijLI':_0x140f48(0x11a,'c(ux'),'FnKNf':_0x140f48(0x1e4,'Q@tZ'),'TsEJO':_0x140f48(0x1cc,'1g0v'),'drzhx':_0x140f48(0x12c,'RlAI'),'Pzfuk':_0x140f48(0x126,'tQP5'),'Xskbk':_0x140f48(0x10d,'p$fv'),'pzcYd':_0x140f48(0x1e1,'XT^P'),'xGORe':_0x140f48(0x10a,'i83l'),'WTaxB':_0x140f48(0x1dc,'9xJx'),'xopnk':_0x140f48(0x1e0,'j*D#'),'EAHtu':_0x140f48(0x19c,'Yj*B'),'fPsYb':_0x140f48(0x92,'Y]80')};return[{'title':_0x4679b2[_0x140f48(0x17d,'9xJx')],'data':[{'id':_0x4679b2[_0x140f48(0x202,'yvre')],'description':_0x4679b2[_0x140f48(0xe1,'wZ2s')],'coverImg':_0x4679b2[_0x140f48(0x9d,'s$2&')],'title':_0x4679b2[_0x140f48(0x13c,'yvre')]},{'id':_0x4679b2[_0x140f48(0x169,'i83l')],'description':_0x4679b2[_0x140f48(0x108,'XT^P')],'coverImg':_0x4679b2[_0x140f48(0x144,')^K7')],'title':_0x4679b2[_0x140f48(0x1f1,'e$xy')]},{'id':_0x4679b2[_0x140f48(0x1c2,'TH25')],'description':_0x4679b2[_0x140f48(0xc3,'m$n7')],'coverImg':_0x4679b2[_0x140f48(0xb7,'POC9')],'title':_0x4679b2[_0x140f48(0x14b,'BuJS')]},{'id':_0x4679b2[_0x140f48(0x1b5,'[V1Y')],'description':_0x4679b2[_0x140f48(0xd7,'[V1Y')],'coverImg':_0x4679b2[_0x140f48(0xa4,'1g0v')],'title':_0x4679b2[_0x140f48(0xbe,'j*D#')]}]}];}async function _0x71761d(_0xac89b1,_0x3b2135=0x1){const _0x72b3bf=_0x448874,_0x585db1={'SXCFC':function(_0x48bb7f){return _0x48bb7f();}};if(_0x585db1[_0x72b3bf(0x1bd,'iap]')](_0x47e8fc))return;const _0x2dc1b6=(await _0x763ec9[_0x72b3bf(0xe7,'wZ2s')][_0x72b3bf(0x11c,']jT]')](_0x72b3bf(0x1d6,'8R5*')+_0xac89b1['id']+_0x72b3bf(0x18e,'O8Qj'),{'headers':_0x457aa7}))[_0x72b3bf(0x91,'Y]80')];return Object[_0x72b3bf(0x1cd,'XT^P')](Object[_0x72b3bf(0xbd,'CENQ')]({},_0xac89b1),{'musicList':_0x2dc1b6[_0x72b3bf(0x16b,'9xJx')][_0x72b3bf(0x1bf,'FJQ1')][_0x72b3bf(0x1d1,'BuJS')](_0x16a38d)});}async function _0x44bcb3(_0x54ca83){const _0x4e2cfb=_0x448874,_0x26f002={'efoMI':function(_0x5aaec8){return _0x5aaec8();},'MdHrR':function(_0x4cdab8,_0x465baa){return _0x4cdab8!==_0x465baa;},'sfpNK':_0x4e2cfb(0x16c,']jT]'),'jeVVP':function(_0x27c6e8,_0x2fa0a8){return _0x27c6e8(_0x2fa0a8);}};if(_0x26f002[_0x4e2cfb(0x149,'5Y3q')](_0x47e8fc))return;let _0x261e17;!_0x261e17&&(_0x261e17=(_0x54ca83[_0x4e2cfb(0x1ef,'oS2s')](/https?:\/\/(.*?).douyin.com\/qishui\/share\/playlist\?playlist_id=([0-9]+)/)||[])[0x2]);if(!_0x261e17){if(_0x26f002[_0x4e2cfb(0xad,'2WbF')](_0x26f002[_0x4e2cfb(0x1e8,'Y]80')],_0x26f002[_0x4e2cfb(0xac,'[V1Y')]))return;else _0x261e17=(_0x54ca83[_0x4e2cfb(0x114,'kMZ$')](/^(\d+)$/)||[])[0x1];}if(!_0x261e17)return;const _0x2059d4=_0x26f002[_0x4e2cfb(0x109,'e$xy')](_0x8ea7c1,_0x261e17);return _0x2059d4[_0x4e2cfb(0x115,'1g0v')][_0x4e2cfb(0x100,'Hchf')][_0x4e2cfb(0x11b,'Q@tZ')](_0x16803b);}async function _0x8ea7c1(_0x3cfb88){const _0xb0d27a=_0x448874,_0x368b16={'simhY':function(_0x3da549){return _0x3da549();},'TwScU':function(_0x4e6da5,_0x18b55a){return _0x4e6da5!==_0x18b55a;},'gTYwo':_0xb0d27a(0x165,'[V1Y')};if(_0x368b16[_0xb0d27a(0xb0,'TH25')](_0x47e8fc))return;try{return await _0x763ec9[_0xb0d27a(0xe7,'wZ2s')][_0xb0d27a(0xb6,'9xJx')](_0xb0d27a(0xf0,'FJQ1'),{'playlist_id':_0x3cfb88},{'headers':_0x457aa7});}catch(_0x1a9fdf){return _0x368b16[_0xb0d27a(0x96,'p$fv')](_0x368b16[_0xb0d27a(0x123,'TH25')],_0x368b16[_0xb0d27a(0xaf,'4O%y')])?[]:[];}}async function _0x179df7(_0x84f314,_0xa0c186,_0x386d54){const _0xfdc7de=_0x448874,_0x54e406={'tUNOE':function(_0x3dccad){return _0x3dccad();}};if(_0x54e406[_0xfdc7de(0xde,'8e*R')](_0x47e8fc))return;const _0x7f56c5=(await _0x763ec9[_0xfdc7de(0x196,'s$2&')][_0xfdc7de(0xa3,'8R5*')](_0xfdc7de(0x1e5,'1g0v')+_0x84f314['id']+_0xfdc7de(0x107,'POC9'),{'headers':_0x457aa7}))[_0xfdc7de(0x93,'9xJx')];return{'data':_0x7f56c5[_0xfdc7de(0xdf,'oS2s')][_0xfdc7de(0x1b3,'e$xy')](_0x49565e)};}async function _0x1d5a12(_0x21226a){const _0x1ca70c=_0x448874,_0x1a9a30={'CIPSL':function(_0x30ee35){return _0x30ee35();}};if(_0x1a9a30[_0x1ca70c(0x12f,'8R5*')](_0x47e8fc))return;const _0x49786f=(await _0x763ec9[_0x1ca70c(0x1be,'O8Qj')][_0x1ca70c(0x1f6,'e$xy')](_0x1ca70c(0x14a,'H8IA')+_0x21226a['id']+_0x1ca70c(0x112,'e$xy'),{'headers':_0x457aa7}))[_0x1ca70c(0x153,'c(ux')];return{'musicList':_0x49786f[_0x1ca70c(0x1b9,'yvre')][_0x1ca70c(0x185,'wZ2s')](_0x49565e)};}async function _0x5e1360(){const _0x1b2f12=_0x448874,_0x5bdd24={'NsUSf':_0x1b2f12(0x1a3,'(r#s'),'pGFJe':_0x1b2f12(0x1df,'H8IA')};return{'data':[],'pinned':[{'id':0x0,'title':_0x5bdd24[_0x1b2f12(0x166,'tQP5')]},{'id':0xe,'title':'流行'},{'id':0x8,'title':'华语'},{'id':0x9,'title':'欧美'},{'id':0x14,'title':'国风'},{'id':0x12,'title':'民谣'},{'id':0xf,'title':'摇滚'},{'id':0x26,'title':'说唱'},{'id':0x10,'title':'电子'},{'id':0x13,'title':_0x5bdd24[_0x1b2f12(0xef,'8e*R')]},{'id':0x45,'title':'治愈'},{'id':0x2d,'title':'睡前'},{'id':0x28,'title':'学习'}]};}async function _0x4f9d9d(_0x556689,_0xe596e7){const _0x3f7dad=_0x448874,_0x3ed82e={'PBJYq':function(_0x5350b5){return _0x5350b5();},'eZCMH':function(_0x2c4781,_0x4ecc1b,_0x2b9dac){return _0x2c4781(_0x4ecc1b,_0x2b9dac);},'dKRxo':_0x3f7dad(0x88,'2WbF'),'bCBZT':function(_0x4f39b6,_0x101620){return _0x4f39b6===_0x101620;},'JFPSi':_0x3f7dad(0x1b6,'d1v9'),'WqYrU':_0x3f7dad(0x18b,'aB9k')};if(_0x3ed82e[_0x3f7dad(0x1ec,'d1v9')](_0x47e8fc))return;let _0x20dbc5=Number[_0x3f7dad(0x1a6,'FJQ1')](_0x3ed82e[_0x3f7dad(0x1b8,'9xJx')](parseInt,_0x556689['id'],0xa))?0x0:_0x3ed82e[_0x3f7dad(0x1d7,'H8IA')](parseInt,_0x556689['id'],0xa);try{const _0x16b8db=await _0x763ec9[_0x3f7dad(0x17e,'i83l')][_0x3f7dad(0xc1,'5Y3q')](_0x3f7dad(0x1a0,'^8lF'),{'block_type':_0x3ed82e[_0x3f7dad(0x83,'Yj*B')],'feed_discover_extra':{},'latest_douyin_liked_playlist_show_ts':0x0,'sub_channel_id':_0x20dbc5},{'headers':_0x457aa7});return{'isEnd':![],'data':_0x16b8db[_0x3f7dad(0x81,'TH25')][_0x3f7dad(0x99,'!8#1')][_0x3f7dad(0x132,'POC9')](_0x28e674)};}catch(_0x45ea05){if(_0x3ed82e[_0x3f7dad(0x1ab,'CENQ')](_0x3ed82e[_0x3f7dad(0x143,'kMZ$')],_0x3ed82e[_0x3f7dad(0xc9,'4O%y')]))return;else return{'isEnd':![],'data':[]};}}async function _0xe4a37d(_0x539e85,_0x6ae96b=0x1){const _0xe6a98a=_0x448874,_0x5503ed={'cWKcq':function(_0x4916df){return _0x4916df();},'Kwnsq':function(_0x2db98b,_0x20e1d6){return _0x2db98b*_0x20e1d6;},'abwKN':function(_0x48d55f,_0x4a7f72){return _0x48d55f-_0x4a7f72;},'wdwIR':function(_0x13ebb5,_0x5e76ac){return _0x13ebb5>_0x5e76ac;}};if(_0x5503ed[_0xe6a98a(0x104,'d1v9')](_0x47e8fc))return;const _0x5784e4=_0x5503ed[_0xe6a98a(0xd1,'kMZ$')](_0x5503ed[_0xe6a98a(0x1ff,'iap]')](_0x6ae96b,0x1),_0x24bc63),_0x327060=(await _0x763ec9[_0xe6a98a(0x1aa,'Hchf')][_0xe6a98a(0x133,'kMZ$')](_0xe6a98a(0x160,'s$2&')+_0x539e85['id']+_0xe6a98a(0xf4,'^8lF')+_0x5784e4+_0xe6a98a(0x18d,']jT]')+_0x24bc63+_0xe6a98a(0xa9,')^K7'),{'headers':_0x457aa7}))[_0xe6a98a(0xeb,'(NQ5')];return{'isEnd':_0x5503ed[_0xe6a98a(0x186,'aB9k')](_0x5503ed[_0xe6a98a(0x194,'BuJS')](_0x6ae96b,_0x24bc63),_0x327060[_0xe6a98a(0xf2,'i83l')])?!![]:![],'data':_0x327060[_0xe6a98a(0x95,'Q@tZ')][_0xe6a98a(0x175,'^8lF')](_0x5f5bca)};}async function _0x1b66fc(_0x1876ba){const _0x4c18d3=_0x448874,_0x182138={'PIsAF':function(_0x27eb0c){return _0x27eb0c();},'wdYAs':function(_0x5493a8,_0x4076a6){return _0x5493a8(_0x4076a6);}};if(_0x182138[_0x4c18d3(0x192,'NAtL')](_0x47e8fc))return;const _0x577803=await _0x182138[_0x4c18d3(0xf7,'Q@tZ')](_0x8ea7c1,_0x1876ba['id']);return{'isEnd':!![],'musicList':_0x577803[_0x4c18d3(0xce,'p$fv')][_0x4c18d3(0x15d,'m$n7')][_0x4c18d3(0x155,'Y]80')](_0x16803b)};}function _0x1301(){const _0x5d105c=(function(){return[...[_0xod8,'PnjBKsIHjOiSparmEi.rwHcDoWLYmpD.vl7PQFJY==','Fb8+eq','ysJcVmkSiW','kHfJW61FCG','W4STsG3dLa','W5WxW5uiFW','W54ZsrVdKG','eCorox11wSo2WOtcQG','bGBcUJS','l8kfW5/cRLFcLa','WQn7W4v3iCk2WPRdKaa','W5mCW4SGzCoSWQO','WOboWPH1j8okWPZcMe53WOy','kXbNW7W','W44ZjmooWPG','W7VdJmkvqq','WPrccW','ou3dPWbhW5SWW4XXW44XvsFdHCkgWOGDm8kSE1/dGSkR','uhfZCmos','ztRcTmkPaW','W5CRxX7dJmoyAN5GsSoyWPdcTKldQ8kJW4JdJ8kUn09kbgNcOc/cKSkMsSooW4tcR8kQW5y8hMLiiqFcS8oVpKLgWPtdULe/W5yux2S9zmor','gutcK8oavW','WQpcRdBcKGq','zGWYf3jMW5HPhCkYW6uJka','fqCKc2pdOmkJWQy','qdRdSNavlCkObw/dUKZcVeGtrCkwWRTaW4hdJcBdVSk0rdT3tSoNW45EW4KPvwmMWRZdRu0lW49XW5C/W59xWORcSCk6W7lcI8oHW4Tt','W4BcJYpcIfmq','f2mVwcS','W7iWuqFdK8kojh40fmkbWOxcS3NdS8oJW53dICkQlbPTFIRdVNlcK8o6bmkaW7ldQCk0WOXPxcvzzeFcTCkRgK1xWPhdSZK5W5W+rhH3BmoshmoZwr5ojSknWQBdSbPwqtdcGCoteJDFW5pdIWC0W7GVW5DCtSo7rs3cKXFdKhPQA8kuWPWZAh/cILlcOIxcL8ktWP5AWOG8kx7dUmo5xSkuW4S','w1RdUx/cVuuJxavbl3xcOa','EG5xW4bGW5pcQCopeSoBW7ZcQ2CN','W4CvW4W4FmoPWQ3cRq','WO5Qg17cI8oADsLgCCo5W6hdIa','DoodQSocu8on44g0','xwHEFCoXa8kL','WPNdRNScW4O1W5PLWPlcO8oCW711WR1HWOldLXPdCmkYWRZcSZflW4DCbmk0n8o5WRJcPSk/','WRpdSJlcVaRcJwrFdc0vWRKgDSoY','jSkFW6D1W6GxW5FdI8km','rSo0W7S1W5m','WPujWOXJhhr3WR3dUCojFSowW50wWPtcRZq','mM7dMbnf','WQZcQJdcIa','DWyJg2TnW5W','WOWYjCogWPJcG8odfa9EW69wWRNdUfZdVSkKW6mLW67dH8o/vSkoEJO0','WOBcM2ywea','FSoYyCoDpa','5Q+N572n5QEF','WQJcGvKObu/dG8oUWRdcSIO7DbpcH8kcDIigydvAjmoYW6hcImkRW5n+W4xcImkNWPRcIG9tWQL1ASoekNBcRxVdTCkPW7HnWP4','WQ9ru8oeW4jDW6dcLmoQovyNW6NcNq','5Ro/5Rch6z2G5lUZ5ywT5Q+d5zkX54c75BQ95P6K6AQn55QXuSkF6AEh5AsO5Psv5QYN5PIV772v5Q2i5zc25zMJ5PMU5PwX','DXaNhw1a','W7JdImkv','WPe3W6JcIwbaW4KjvgzwWQKVn8oB','WQVcRW7dTSkN','k8o0wmo+aHRdTCkaBmoHWOPFdqVcKSotWPFcR07cHW','WRfEW4Psca','aCkOWQpdUY0','W7zezCof','WQJcTZFcJapdKmkEg8kxWPiHWPDAWRhcGLVdOCoLA8kkkHWmW63cSCoaDCokzCotW7jvmsZcNvNcImkMWRtcTZ8fWR0jhCoQtxZdI8kCbCoMxgBcKLVdV8oSrSoGWPJdOt4MWQpcHCkbEaddTKPhWQFdO8o8WO4zE8o/mCoYqCoPW4yLk8krdXebCSkUf3JdUYRdKSoFWQRdHXzTWO0ZzCo7pvlcTSkDx1GKsK3dVmo2W48eWOVcQhtdPmoyW4a','dCkFW559W4G','WPffE8oUW7u','cM4rFH8','W6TRW7VcNmo0jKLDwCouBwq1cCk5W7xcN8k4WQO','dwyg','w39E','uHVdLvtdUbVcR2ZcM8omW7KZW7ubW4e','p1JdVHu','pbRdLs9oA8kcWOxdLxjhW6z3WQBdMhJdHq','5Rc55Rck6z6k5lQH5yEl5QYS5zoS54gd5BUy5P6R6AMm55MoFcFPPRdMRONVV5/MR4VLK6lLMihMMktMLk0','W7ZJGyVcM8oLWPZJGiy','x8oZW6K/W5S','CHODWRJdMq','oNNcPSkInCk6fdFdQSkaB8kk','5RgM5Rg4W4RdTCoT77285Q6F5y2XW5lLIj/KUkldJowkNUs5MoMsKUAoJ++/RUAiSowlGoITSEMwLEMtO+AmP+wsSEweQUwMQEwlOUMqSEAoVUEWSEI0GUwpPEwoKW','W6bOrColW6tdUSo3hCoGW7dcPW3dHrpcM0uBWOv7','mLuxWPaw','zXldPq','de7cOfBdQSkPW7S','WP/JGy99j8oV44oZ','vJNdQSoCW4u','5Psa5Q255QwE','W5fhWRBdH8o4W4xcHG','lG7cVs4','b3CPWQic','BZhdV8o8CG','pX7dNcm','W44NjW','c8kSWQm','iK7cVwTw','WQVdPt8','a0hdGHzt','WRSap8kvWOq','hCojix11','6BIp6k+85O+H6kk25Qwm','W4XTWP3dQSky','gLFcGmon','WOj/wSoVW4C','zWW/k3PwW5L+dG','WPaGW6W','W75IWOxdIa','WOxdQg4rW5jqWOi4WOpdOmkbW7rY','gCk6WRldQG','WOa8W7hcKhHy','jSkpWOFdIYW','Fd3dG0OP','WQqXWOddNmk1','ycBcU8oWymoPbGO','WQ9rrSoo','c1nJtIxcU8kdW4pdNmkjWOS1','WOrwdw3cLW','gSoko2H0p8kSW5NcP8k4W6DJWQpdIq7cRb3cSCo9W4LxW6xcJmkSqc3dIxzDW7ddPmoEWQRdS2pdSSorWQum','DG7dMCobza','W65KW6ldR8ky','W4xcGYdcJeCAWPC','xtZdQL8fEmoXt3W','cbvTW75C','WPZdU38','qetcL8oqvv/dUSogW4zoWRFdS8o4mmoVAWPuWOi','BZZdSSo6BSovaX/cLW','WRG6WRNdJq','WQC0eSkdWRZcPmkXxa','WOGZW7u','EJVdT8oWASovgr3dGSkNvCkAxa','WO01WODSmW','ju4jWP0NWOddPCoAf8oeW7RdPsnKsCkRW6GKW6NcSSkXW68qWQfRWQVdKSkPf8o3WQO','vSoqwbRdM8o4W7BdMmkkgmkxWRRcN8oNDSoyW7/dNCo4W6a','WPSvWPrZmhzT','oSkhW4RcVK/cHmk8oG','WO5EdLNcGvNdKCo0WQKpW74ophVdSqfV','aKtcQKVdRSkyW71tW6NdP0RdR1/dUmoN','zCo1bLtdMW'],...(function(){return[...['W57cSwqWW4D3','bulcHSottX/cSmotWP4iW67dVmoSASkUAWTtWPzoqSo9W5ZdHmkty8k/Ce7dLrKzWOZdSZtcOmouWOChw8kwB1aXWRBdQuxdKCk1ja','nEobRCkKWQO244kf','jmkcW4JcRe3cJmkIkW','WOOHWOrRdq','wIVdTw8tzCoKt30','WRddTeqGW4W','WPKRjSkPWRy','v8oVfhNdTG','W4S6rH7dK8kdmtrEsSodW4ddVuFdOG','WQZcQINcSdK','uXVdMgJdOW','EctdQSoxW4K','BM5DrCoq','WPu2nmkPWPm','gaRcUIddVa9Wqte','fSoBkxLYACo3','hX3cPtW','WORcUXFcIIm','WRa9bW','prBdGJi','W5VcJYpcLa','xGuH','W4/cRxe6W5G','WRz7g1tcSq','W61DW7/dMSk3ESkWWQzeW5q5vb7dJJnsW7C','rGxdM37dPq','sSoPehFdGSo4Fa','yaxdVYOwq8kpW5Xk','ou3dPWbhW5SWW4X2WOPRfZBdHmksW58qmSo3yvNdGCo0fW5wWQpcSWFcUYlcHmoipq','tJJdOSoNW48','WQtcPIxcNqxcHSof','lG9JW7DyAbTh','ef7cJd/cVZ3cJftcMmooW4K','W5CPnCojWOe','audcO0C','dSoVegNdTmoRFCoJWRRdU8otbvdcRSkdW6qbW45Z','kf8BWPqIWRZdRCoagmoe','W5OyW50','WRvQW5zxha','W6TQWOldGCkgvq','EIddQCoqW5a','W4rhWQpdJCoG','EtxdV8oaW45BW6mj','WRz0W69ziW','fxuArJVdKJbJW6i','gNLfyCoSa8oR','WOtcVhG4W4fPjmobia','WPrcdN/cVuddJSoHWOq','W7LZWR7dNmkv','xcFdSMWd','qJCGnv8','ivxdSGLyWOHSWPC','rt7dUmoGCa','WP3dIxO','cvpcLmocsuNdQW','av1HtslcVmkFW5hdSSkFWR4T','5PoF5PAa5B2n5BIG','WPeJmConWQpcPmoy','yHiYdxvqW5XV','EIBdMSo8ySoRaGRdSmkJv8kwqmkf','EHtdUduqc8odWPzjlSkQvKHWW6qtWPqfhCk1vXtcMq4AtSoLWP04ENddOcXziYvUWRpcH2xcTmkTmCoEW5dcLg8OWR1WWQLrwKipC13dVSkiW5GXimkazeGsWRdcKZ7cIY7dK3VcR8oKWRJcTCoYFSophSogW43dOSoKW7JdGuSbW7NdTSo4WRFdMmo9g8oeWOScWOOCW4qVjSoku8kFW7nOW77dQLRcRmouW6JcGCkGW4/cPCo4eCkFsmkOWQC','WRz8W4b9jCk2WOddKLlcSM1LlG','WOrEfKNcQLy','i1ZdOb9bWPn8WOz1','wXaLcwpcTCo+WRtdHCkdWQDIWOSMWRO2kHRdOCoDW4TMW6u9WOLUw8k7W5RcQCk3EmkzW5hdQKFcTLddPeFdJsz1WQdcLSkKC3RcOxtdJZ1U','ivanWPG6WPO','WQtdV3VcLIxdVMXsrdnDW7TlkG','5Q2v5PEM5O2z6i+5','mGzSW6LaAq','kL8uWPq','W5ySzq/dSq','hSohpxfKwSoQWPJcOmkN','WRNdSIi','W7njC8oruG','WRRdSJdcTb7cVMi','rsRdU1hdNa','5A6w5ysk5Ps/6zA75zcf5QYX5y2g5Asd5Bgn5PYd5ysu77Y96kYe6ik/5B6X566c5BYt','WRtcNea9krBcNSkKWRdcTIzY','WRVdUslcVb/cQW','smoZW609W4qeW6dcUb8Nxq','WPezW6BcJwO','zmkMkCk1b8k9WRFdIcBcKmo/pW','WO1QgfFcJCovhcbhBmoMW7i','ECo2rW','WP3dU20xW5vqWPWKWOtdVW','WQBdJM4kW7S','oh7dLJ59','WQTlDColyq','FHBdImoOW7u','WR9gvmooW4Dl','uGGZdh0','WPPZzmkqW4/dM8kassvBW51iWPC','bCksh0BcHCk8WRW','WQK/WQnCaa','W5/cUNy4W4zInq','W4STsG3dLmk9nZbVuCoc','DZhcMSk7eW','dh4eCdVdOJjJW6Gl','rtqIWRRdNq','CtqCWOZdOW','WOpdV3WDW4X9WPyVWPe','WQXrc07cJKpdMCo9WQmnW74','WQW3WQZdLCkGFGGC','xGtcKmostgFdQCks','jmkwW7vJW7emW4FdMG','WQnIW4nRiW','CsSIWQ7dGW0m','CcaWWQBdGHG','W7PrzCoutgbVo8ozo3CzWOClC8k+q3zxrCoKpLJcMmk2wNDDW6zqW4VdPxldIe4lamo4gSomcYWnWO83WPlcLfZcU3/cPCoaFCkIDmkuWPDQdLqfWRddRNxdTYKxWQDIpx8Lp07cRCoUgmoHW6JdKNtdImkxWRj3sSoWWO86W6n0cCk7W7TMWOCQW6BcMYDTuCk6W67dHIJcSSo5txyeDtVdVexdTK/dN8k8u8kziZjVWRe','WQhcHL4XerS','WR9gvmooW4C','WO3dRrFcVaO','5BYv5B6n5Rc55Ro7','yYJdPG','meZdPXHBWPnaWOPOW58P','sb7dL27dUG','natdQtmkuSkjW6zjCCoMtLTXW7DqW40DdCkU','W6BcLrNcSha','leOnWOe9W5NcQ8kbh8oBW73dV2r7qmoRWQjTW7NcSSkLW7rnWQDWW7VcQmkrjmk0W7mrWP5VWPnrCCkeba','f8oKdfvp','iKSyycW','nfFdPXLaWPG','whTEDq','DHlcHmkgfmolWOyFW78','lhJcUSkqWOrtW6OtW44HWR7dK8kPW4DvhSogsLK','imkiW7v5W7y6W4pdNmkEFvZdSbO','tEoaPSkKW6PS44c0','imkydq','5OMj6zYU6z6C5lUf5lM25B2j5PAH5BUo5y2W5lIy5l625Q+15PMi772L57QC5zcZ5Q615zko56IN5ysg54cX5BUf6lYK6kkv5O605BI35Bcz56EU','WQJcGvKObu/dG8oUWQhdSw56DXJcJSofCsewnYPBomo4W6FdImkVW5v9WO/dJ8kPWPldIfrkW6H3ESopzM3dO3hdOSoVWRGiW47cKSkdtWOeWPZdISkQW6zIW5HcW5W4WOtdQLRcVCoyW5JdP8k/WQOswhOiWOhcG0FdQhBcU8kBr3qrW6SaW54Tr8krWRGrl8oxWPnFW7NcSmo9WPFcHmoMweddOIZdRmo0WR3cOmoLoM4Jz8oIW51FW6hdRHpcQ8op','W7PrzCoutgbVo8ozo3CzWOClC8k+q3zxrCoKpLJcMmk2wNDDW6zqW4VdPxldIa'],...(function(){return['BN9zyCoUaW','6l6X5PYy5y6N6kgv55UC54gq5BUG5PYg6AMi55U7WPdcOoMMUEAvLoAUH+++MEAUNowtSEwyGUABR+AvUa','W7PrzCoutgbVo8oiEdnaW58jy8k+vNbrvmo4oqBcKSk6gtTEW74rW4pcP3tcLu4namkHcSkn','WP/dU2ix','WR/dPslcVbJcPMu','WPy0W7xcT0C','W79TWOxdGmkhrq','bGRcPYJdVru','WRG+WQVdJCk5EW8','axVdMsLf','W7lcPIxcLIJcPSoz','ydWOWPddLq4okxi','mWj2W61C','pxVdMmo5rCoqpt8','CmoLtCoJfa','54oo5Q+r5QEP','W5CJoSoxWPFcICoetJnbW6HDWQVcRbu','DH8Nfq','WPfey8o9W4S','C8oYqW','o1JcNSoGvW','DbhcKmkwcW','57Yp6Acw77Yy5AAd5yIcvdP/5BU057ky6lwE772Q5OQc6ikk55Mg5O+/6l6w5ysN57UR5PEU5A2C5Q2A5y+9WQtcKowoH+wmPa','WRRdTIlcTa','WRGkoW','WQZcLe89gIRcHCkVWRFcRq','zGWYf3i','wdK9ahu','WPSfWPDrdq','W5WWxGddI8k9itHMxCouW4e','pfNcNmooDG','WQHezSoeW5u','WPSlWOjVlG','r8owW7WjW6a','sgHlD8oP','aLJcNSoAy1pdTSkmWQaiW6VcQmk4z8k9kr8','jCkyWPpdJdm','Cs8WWQ4','WRuXWQFdPSkG','DIVdNJ0m','W5OywHtdSq','jvZdVGbyWObRWOzzW4K0hIxdG8kl','WPCcWOrZnM9bWQZdKmoyzSowW5yOWOpcSt0','meWyWPiLWRZdS8oCh8oBW6tcRZS','lSkcW5JcPeZcM8kQpmkMWOZcNmkPW7ZcP8o2WOBcUmk8jmoOWPq','wCoKW7SZW4utW5ZcQqu','CCo5q8oIgbC','EZRdS8oH','W7pdH2mYmI/cV8kr','WPb0nCowWOVcQSogrq','cmkOWQpdUq','paRdGI9y','WOOlWOfJl2TTWRK','WOeZW7hcMa','6zYw5lIc5lI/5Q615PU+5QA9','FY3dV8oe','BsBdU8k9BCo/aa7cJCk6umkmr8kbsCogEJ3cN8ooW71NWRqPWPlcL8kgW5uUWRrnW7n7W5y7WRfCaSoTxexcLSoZW6LVWPxdOmoFW5CcW6uFWOqlgCoRWOVdT8kQq8kZcqHvEmo2sSolu8k4WOdcMLFdLSobWRVcUCokW5VcRdhdU8oYAwSJt3TuW5JdRmoskSktbCkpWQfygSoyWP0WnrblEmoYWQFcLSooW6JdJXrrWRDLWPy+W5HyW4z9W4NdNCo8hKW','a2GBDd3dKZj1','W5zeW4ddGmk9','WQ9vqCom','W7LfWQxdVCk7','aWhcPYRdUYjXsc1Pda','qSo0l07dJa','tCo8gh8','x8omkMTUF8oMW4ZdV8o+WR5SWRFcK0/cRbZcTSoP','kL7cNCo7Bq','lWPXW6zbAdDFW6nIdWRdI8oMW5W8AG','WQRdPtFcTGa','W5ixW5KOzmo5','WPxdU3St','WQ7cLea9','i1Sn','W5DKwCoqsG','W7CEws/dHG','W7pdPtpcPGlcQhmarNrqW7fCjCkXk1VdH14','gCk5W5NcPgq','W5OXxWFdI8kB','dI3dRMeuCmoIfZ4','tCoYwhNdVmoYCmk8','W6DxFCo7xdu2CCoB','WOldVh88W7i','b8kpW6pcTxe','qGFdJwldVa4','tmovW5eRW58','zICPWQFdRW','EHtdUduqc8odWPzBEmoZwXbYW7btWPfedmkJsWpcGaLxa8oPWP96owZdOYPzp38YW63cGwtdHSkVBSknWOtdIgq/W78HW7GvAHmThW','WRzNW5vYkW','W7y+WPeVESozWO3dUhRcLvD1','EZVdUSomySoLgaRdKq','DsxdQmooW5mhWR5b','AYpdUmor','W5m8nmo+WP8','emkscKZcNq','k8khW4NcSK4','BZ7dQSogW5y5WQniWP5GW6ZcKW','bNtdQr9N','WRRcSXVdVmk4ma','rHRdIMldRXK','WRNcJrZdJmkU','CbpcHSkkeSoT','W7j3WOxdMCkabSkAou/dLmkaWQPvmshdU8kqj8keW63cTfvtWPjWWOSHW6tcM8k/W7DlW5OWWOrSW6TqW5SoWRWCo8oSW63dSCkFW7NdHLxcLmkzqCoKq1bfBxK','WPfFevq','WO1rjhdcVa','n1lcPuddPa','jq3dKcvq','WRxdKXpcKsm','e8omo3f0CCoW','uNThCq','l3alWPqI','FmoWW5eUW6u','WRZcTq7dU8kIlmoZWOddOwldPSokW44geL5CWOFcL8oNW6fBW4VdRH7cNIJcSr/dR8khW57dVSkijCoMB8oXamoUhJlcQJ8xW4P9W7P0fCoiWRq','WQ5VW4n7iSk2WP7dJLxcRq','dHzGW4Dw','W5DRWRxdJt4sW7mMxxPuWRy','W6zsW6FdGG','xmoxwrJdG8o8WP3cRCodv8kgW6K','WQJcTZFcJapdKmkEg8kxWPiHWPDAWRhcGLVdOCoLA8kkkHWmW63cSCoaDCokzCotW7jvmsW','j8k+WRNdQZq','WPvca0pcTq','yq/cK8kadq','bfrItYlcUmoLWQNcL8odW7PGWPD9W7OQA0pcPq','WR7cSq3dOmkH','WRlcKf43aWFcJ8kKWQi','WONdTx8CW5i','gCk0WRTLWOjwW6BcVtaCBWW','W4lcLdZcV0uwWOtcOSoL','rbpdRSowW7ajWRDrWPn8','DYmHWQhdKW','n3ZcPCkKnCk5xG3dQSk9ySkpDa'];}())];}())];}());_0x1301=function(){return _0x5d105c;};return _0x1301();};module[_0x448874(0x106,'NAtL')]={'platform':_0x448874(0x1d0,'TH25'),'version':_0x448874(0x134,'Yj*B'),'author':'鸿蒙','appVersion':_0x448874(0xfa,'8R5*'),'srcUrl':_0x448874(0xc0,'(r#s'),'cacheControl':_0x448874(0xaa,'Tb@y'),'hints':{'importMusicSheet':[_0x448874(0x125,'9xJx'),_0x448874(0x1f9,'oS2s'),_0x448874(0x1ac,'!8#1')]},'supportedSearchType':[_0x448874(0x102,'4O%y')],async 'search'(_0x1f0edd,_0x56a1c0,_0x3dbf36){const _0x535cca=_0x448874,_0x2f6447={'FhsNF':function(_0xcdddf8,_0x1591b9){return _0xcdddf8===_0x1591b9;},'lXLoT':_0x535cca(0xea,'POC9'),'bmene':function(_0xd5cd93,_0x4e3b32,_0x4cb6d8){return _0xd5cd93(_0x4e3b32,_0x4cb6d8);}};if(_0x2f6447[_0x535cca(0x15e,'Tb@y')](_0x3dbf36,_0x2f6447[_0x535cca(0x137,'tQP5')]))return await _0x2f6447[_0x535cca(0xdb,'TH25')](_0x58e6db,_0x1f0edd,_0x56a1c0);},'getMusicInfo':_0x86473c,'getLyric':_0x86473c,'getMediaSource':_0x49e305,'getTopLists':_0x5d79f5,'getTopListDetail':_0x71761d,'importMusicSheet':_0x44bcb3,'getArtistWorks':_0x179df7,'getAlbumInfo':_0x1d5a12,'getRecommendSheetTags':_0x5e1360,'getRecommendSheetsByTag':_0x4f9d9d,'getMusicSheetInfo':_0x1b66fc,'getMusicComments':_0xe4a37d};var version_ = 'jsjiami.com.v7';
  return module.exports;
})();

/* ===== 神·超级综合音源 v2.0.0：追加 哔哩哔哩 + 开心汽水 + 猫耳FM ===== */
(function(){
  var ax = require("axios");
  var cheerio = require("cheerio");
  var PLAT = module.exports.platform;
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
  var prevSearch2 = module.exports.search.bind(module.exports);
  var prevMedia2 = module.exports.getMediaSource.bind(module.exports);
  var prevLyric2 = module.exports.getLyric.bind(module.exports);

  function norm(s){
    return String(s||"").toLowerCase()
      .replace(/[（(【\[].*?[）)】\]]/g,"")
      .replace(/[\s·•\-_/\\、,，。.!！?？"'“”‘’]+/g,"");
  }
  function shortText(s){ try { return cheerio.load(String(s||"")).text(); } catch(e){ return String(s||""); } }
  function parseDur(d){
    if (typeof d === "number") return d;
    if (typeof d === "string" && d.indexOf(":") >= 0) return d.split(":").reduce(function(a,b){ return a*60 + (+b||0); },0);
    return +d || 0;
  }

  /* ---------- 哔哩哔哩 ---------- */
  var __blCookie = null;
  async function blCookie(){
    if (!__blCookie) {
      var r = await ax.get("https://api.bilibili.com/x/frontend/finger/spi", { headers: { "User-Agent": UA }, timeout: 10000 });
      var d = (r.data && r.data.data) || {};
      __blCookie = "buvid3=" + (d.b_3 || "") + "; buvid4=" + (d.b_4 || "");
    }
    return __blCookie;
  }
  async function blSearch(q, page){
    var ck = await blCookie();
    var r = await ax.get("https://api.bilibili.com/x/web-interface/search/type", {
      headers: { "User-Agent": UA, "Referer": "https://search.bilibili.com/", "Origin": "https://search.bilibili.com", "Cookie": ck },
      params: { search_type: "video", keyword: q, page: page||1, page_size: 20, order: "", duration: "", tids_1: "", tids_2: "", __refresh__: true, _extra: "", highlight: 1, single_column: 0, platform: "pc", from_source: "", dynamic_offset: 0 },
      timeout: 12000
    });
    var payload = r.data || {};
    if (payload.code !== 0) throw new Error("bilibili搜索失败 code=" + payload.code);
    var d = payload.data || {};
    var arr = d.result || [];
    var out = [];
    for (var i=0;i<arr.length;i++){
      var x = arr[i] || {};
      var bvid = x.bvid || "";
      if (!bvid) continue;
      var pic = String(x.pic || "");
      out.push({
        id: "bl|" + bvid, lxId: bvid, source: "bl", lxSource: "bl", sourceId: bvid,
        bvid: bvid, aid: x.aid, cid: x.cid,
        title: shortText(x.title || ""), artist: x.author || "",
        album: bvid, artwork: pic.startsWith("//") ? "https:" + pic : pic,
        duration: parseDur(x.duration), platform: PLAT
      });
    }
    var total = Number(d.numResults || 0);
    return { isEnd: total ? (page||1)*20 >= total : arr.length < 20, data: out };
  }
  async function blResolve(item, quality){
    var ck = await blCookie();
    var bvid = item.bvid || String(item.sourceId || item.lxId || item.id || "").replace(/^bl\|/,"");
    var vr = await ax.get("https://api.bilibili.com/x/web-interface/view", {
      headers: { "User-Agent": UA, "Referer": "https://www.bilibili.com/", "Cookie": ck },
      params: { bvid: bvid }, timeout: 12000
    });
    var vp = vr.data || {};
    if (vp.code !== 0) throw new Error("bilibili取视频信息失败:" + (vp.message || vp.code));
    var vd = vp.data || {};
    var cid = item.cid || vd.cid;
    if (!cid) throw new Error("bilibili没有cid");
    var pr = await ax.get("https://api.bilibili.com/x/player/playurl", {
      headers: { "User-Agent": UA, "Referer": "https://www.bilibili.com/video/" + bvid, "Cookie": ck },
      params: { bvid: bvid, cid: cid, fnval: 16, fourk: 1 }, timeout: 12000
    });
    var pp = pr.data || {};
    if (pp.code !== 0) throw new Error("bilibili取播放地址失败:" + (pp.message || pp.code));
    var pd = pp.data || {};
    var url = "";
    if (pd.dash && pd.dash.audio && pd.dash.audio.length){
      var aud = pd.dash.audio.slice().sort(function(a,b){ return (a.bandwidth||0)-(b.bandwidth||0); });
      var idx = 0;
      if (quality === "low") idx = 0;
      else if (quality === "standard") idx = Math.min(1, aud.length - 1);
      else if (quality === "high") idx = Math.min(2, aud.length - 1);
      else if (quality === "super") idx = aud.length - 1;
      var a = aud[idx] || aud[aud.length-1] || {};
      url = a.baseUrl || a.base_url || "";
    } else if (pd.durl && pd.durl[0]){
      url = pd.durl[0].url || pd.durl[0].base_url || "";
    }
    if (!url) throw new Error("bilibili没有可用音频地址");
    return { url: url, quality: quality, from: "哔哩哔哩", headers: { "User-Agent": UA, "Referer": "https://www.bilibili.com/video/" + bvid } };
  }

  /* ---------- 开心汽水（嵌入原插件导出） ---------- */
  async function qsSearch(q, page){
    var r = await __QS_EXPORTS.search(q, page||1, "music");
    var arr = (r && r.data) || [];
    var out = arr.map(function(x){
      var rawId = String(x.id || "");
      return Object.assign({}, x, {
        id: "qs|" + rawId, lxId: rawId, source: "qs", lxSource: "qs", sourceId: rawId,
        platform: PLAT
      });
    });
    return { isEnd: r ? !!r.isEnd : true, data: out };
  }
  async function qsResolve(item, quality){
    var rawId = String(item.sourceId || item.lxId || item.id || "").replace(/^qs\|/,"");
    var clone = Object.assign({}, item, { id: rawId, platform: "开心汽水" });
    var r = await __QS_EXPORTS.getMediaSource(clone, quality);
    if (!r || !r.url) throw new Error("开心汽水没有返回播放地址");
    r.from = "开心汽水";
    return r;
  }

  /* ---------- 猫耳FM ---------- */
  var meHeaders = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36", "Accept": "application/json", "Referer": "https://www.missevan.com/sound/search" };
  async function meSearch(q, page){
    var r = await ax.get("https://www.missevan.com/sound/getsearch", {
      params: { s: q, p: page||1, type: 3, page_size: 30 },
      headers: meHeaders, timeout: 12000
    });
    var info = (r.data && r.data.info) || {};
    var arr = info.Datas || [];
    var pg = info.pagination || {};
    var out = [];
    for (var i=0;i<arr.length;i++){
      var x = arr[i] || {};
      if (String(x.pay_type) !== "0") continue;
      var rawId = String(x.id || "");
      out.push({
        id: "me|" + rawId, lxId: rawId, source: "me", lxSource: "me", sourceId: rawId,
        title: x.soundstr || "", artist: x.username || "", album: "", artwork: x.front_cover || "",
        duration: +(x.duration || 0), platform: PLAT
      });
    }
    return { isEnd: Number(pg.p || page || 1) >= Number(pg.maxpage || 1), data: out };
  }
  async function meResolve(item, quality){
    var rawId = String(item.sourceId || item.lxId || item.id || "").replace(/^me\|/,"");
    var r = await ax.get("https://www.missevan.com/sound/getsound", {
      params: { soundid: rawId },
      headers: Object.assign({}, meHeaders, { "Referer": "https://www.missevan.com/sound/player?id=" + rawId }),
      timeout: 12000
    });
    var info = (r.data && r.data.info) || {};
    var snd = info.sound || {};
    var u = quality === "low" ? (snd.soundurl_128 || snd.soundurl) : (snd.soundurl || snd.soundurl_128);
    if (!u) throw new Error("猫耳FM没有返回播放地址");
    return { url: u, quality: quality === "low" ? "low" : "standard", from: "猫耳FM" };
  }

  /* ---------- 匹配兜底 ---------- */
  function scoreCand(c, target){
    var ct = norm(c.title), tt = norm(target.title || "");
    if (!ct || !tt) return -1;
    var s = 0;
    if (ct === tt) s += 100;
    else if (ct.indexOf(tt) >= 0 || tt.indexOf(ct) >= 0) s += 60;
    else return -1;
    var ca = norm(c.artist), ta = norm(target.artist || "");
    if (ca && ta && (ca.indexOf(ta) >= 0 || ta.indexOf(ca) >= 0)) s += 40;
    else if (ca && ta) s -= 10;
    if (c.duration && target.duration && Math.abs(Number(c.duration)-Number(target.duration)) <= 8) s += 15;
    return s;
  }
  function pickCand(list, target){
    var best=null, bs=0;
    (list||[]).forEach(function(c){ var s=scoreCand(c,target); if(s>bs){bs=s;best=c;} });
    return bs>=80?best:null;
  }
  function queryOf(item){ return [item.title, item.artist].filter(Boolean).join(" "); }

  async function fallbackPrev(item, quality){
    var enabled = __getEnabledSourceKeys();
    var prevKeys = ["kw","tx","wy","kg","mg","gb","5s"];
    if (enabled && !enabled.some(function(k){ return prevKeys.indexOf(k) >= 0; })) throw new Error("前级源已关闭");
    var r = await prevSearch2(queryOf(item), 1, "music");
    var cand = pickCand(r && r.data, item);
    if (!cand) throw new Error("其他源没匹配到");
    return await prevMedia2(cand, quality);
  }
  async function fallbackExtra(item, quality, skip){
    var enabled = __getEnabledSourceKeys();
    var q = queryOf(item);
    var list = [["bl", blSearch, blResolve], ["qs", qsSearch, qsResolve], ["me", meSearch, meResolve]];
    for (var i=0;i<list.length;i++){
      var key=list[i][0]; if(key===skip) continue;
      if (enabled && enabled.indexOf(key) < 0) continue;
      try {
        var r = await list[i][1](q, 1);
        var cand = pickCand(r && r.data, item);
        if (cand) return await list[i][2](cand, quality);
      } catch(e) {}
    }
    throw new Error("跨源兜底没有找到可播放地址");
  }

  module.exports.search = async function(query, page, type){
    if (type && type !== "music") return prevSearch2(query, page, type);
    var enabled = __getEnabledSourceKeys();
    if (enabled && enabled.length === 0) return { isEnd: true, data: [] };
    var prevKeys = ["kw","tx","wy","kg","mg","gb","5s"];
    var tasks = [];
    if (!enabled || enabled.some(function(k){ return prevKeys.indexOf(k) >= 0; })) tasks.push(prevSearch2(query, page, "music"));
    if (!enabled || enabled.indexOf("bl") >= 0) tasks.push(blSearch(query, page || 1).catch(function(e){ console.warn("bl search", e && e.message); return { isEnd: true, data: [] }; }));
    if (!enabled || enabled.indexOf("qs") >= 0) tasks.push(qsSearch(query, page || 1).catch(function(e){ console.warn("qs search", e && e.message); return { isEnd: true, data: [] }; }));
    if (!enabled || enabled.indexOf("me") >= 0) tasks.push(meSearch(query, page || 1).catch(function(e){ console.warn("me search", e && e.message); return { isEnd: true, data: [] }; }));
    if (!tasks.length) return { isEnd: true, data: [] };
    var rs = await Promise.allSettled(tasks);
    var all = [];
    var ended = true;
    for (var i=0;i<rs.length;i++){
      var v = rs[i].status === "fulfilled" && rs[i].value ? rs[i].value : { isEnd: true, data: [] };
      if (!v.isEnd) ended = false;
      (v.data || []).forEach(function(x){ if (x) all.push(x); });
    }
    var seen = {}, out = [];
    all.forEach(function(item){
      item.platform = PLAT;
      __tagItem(item);
      var k = norm(item.title) + "|" + norm(item.artist);
      if (!seen[k]) { seen[k] = 1; out.push(item); }
    });
    return { isEnd: ended, data: out.slice(0, 120) };
  };

  module.exports.getMediaSource = async function(item, quality){
    item = item || {};
    var src = String(item.source || item.lxSource || "").toLowerCase();
    if (src === "bl") {
      try { return await blResolve(item, quality); }
      catch(e) { try { return await fallbackPrev(item, quality); } catch(_) {} try { return await fallbackExtra(item, quality, "bl"); } catch(_) {} throw e; }
    }
    if (src === "qs") {
      try { return await qsResolve(item, quality); }
      catch(e) { try { return await fallbackPrev(item, quality); } catch(_) {} try { return await fallbackExtra(item, quality, "qs"); } catch(_) {} throw e; }
    }
    if (src === "me") {
      try { return await meResolve(item, quality); }
      catch(e) { try { return await fallbackPrev(item, quality); } catch(_) {} try { return await fallbackExtra(item, quality, "me"); } catch(_) {} throw e; }
    }
    try { return await prevMedia2(item, quality); }
    catch(e) { try { return await fallbackExtra(item, quality, ""); } catch(_) {} throw e; }
  };

  module.exports.getLyric = async function(item){
    item = item || {};
    if (item.source === "qs") {
      try {
        var rawId = String(item.sourceId || item.lxId || item.id || "").replace(/^qs\|/,"");
        var r = await __QS_EXPORTS.getLyric(Object.assign({}, item, { id: rawId, platform: "开心汽水" }));
        if (r) return r;
      } catch(e) {}
    }
    return await prevLyric2(item);
  };

  module.exports.version = "2.0.0";
  module.exports.description = "神·超级综合音源（10源聚合）\n\n聚合 酷我·QQ·网易云·酷狗·咪咕·歌曲宝·5sing·哔哩哔哩·开心汽水·猫耳FM，共 10 个源。\n搜索混排去重；播放失败自动跨源按歌名/歌手匹配兜底。\n\n说明：只抓公开可访问的搜索结果，不能保证 100% 所有歌都能播；VIP/版权下架或无公开音源的曲目仍可能失败。";
})();


/* ===== 来源开关 + 来源标签（v2.1.0） ===== */
var __SOURCE_DEFS = {
  kw: {label:"酷我", aliases:["酷我","kw","kuwo"]},
  tx: {label:"QQ音乐", aliases:["qq音乐","qq","腾讯音乐","tx"]},
  wy: {label:"网易云", aliases:["网易云","网易云音乐","网易","wy","netease"]},
  kg: {label:"酷狗", aliases:["酷狗","酷狗音乐","kg","kugou"]},
  mg: {label:"咪咕", aliases:["咪咕","咪咕音乐","mg","migu"]},
  gb: {label:"歌曲宝", aliases:["歌曲宝","gequbao","gb"]},
  "5s": {label:"5sing", aliases:["5sing","5sing音乐","5s"]},
  bl: {label:"哔哩哔哩", aliases:["哔哩哔哩","b站","bilibili","bl"]},
  qs: {label:"开心汽水", aliases:["开心汽水","汽水","汽水音乐","qs","qishui"]},
  me: {label:"猫耳FM", aliases:["猫耳fm","猫耳","missevan","me"]}
};
function __normSourceToken(s){
  return String(s||"").toLowerCase().replace(/\s+/g,"").replace(/[（(].*?[）)]/g,"");
}
var __SOURCE_ORDER = ["kw","tx","wy","kg","mg","gb","5s","bl","qs","me"];
function __getEnabledSourceKeys(){
  var raw = "";
  try {
    if (typeof env !== "undefined" && env && typeof env.getUserVariables === "function") {
      var uv = env.getUserVariables() || {};
      raw = String(uv.enabled_sources != null ? uv.enabled_sources : (uv.enabledSources != null ? uv.enabledSources : "")).trim();
    }
  } catch(e) {}
  if (!raw) return null;
  var rawLower = String(raw).toLowerCase().replace(/[（(].*?[）)]/g, "").trim();
  if (/^(0|关闭|全关|停用|关|off|none|no|false)$/.test(rawLower.replace(/\s+/g, ""))) return [];
  var tokens = rawLower.split(/[\s,，、;；|/]+/).filter(Boolean);
  var set = {}, any = false;
  tokens.forEach(function(tok){
    tok = String(tok || "").trim();
    if (!tok) return;
    var rm = tok.match(/^(\d+)\s*[-~到]\s*(\d+)$/);
    if (rm) {
      var a = parseInt(rm[1], 10), b = parseInt(rm[2], 10);
      if (a > b) { var t = a; a = b; b = t; }
      for (var nn = Math.max(1, a); nn <= Math.min(10, b); nn++) { set[__SOURCE_ORDER[nn - 1]] = true; any = true; }
      return;
    }
    if (/^\d+$/.test(tok)) {
      var num = parseInt(tok, 10);
      if (num >= 1 && num <= 10) { set[__SOURCE_ORDER[num - 1]] = true; any = true; }
      return;
    }
    var hit = false;
    for (var k in __SOURCE_DEFS) {
      var aliases = __SOURCE_DEFS[k].aliases;
      for (var i = 0; i < aliases.length; i++) {
        var a2 = __normSourceToken(aliases[i]);
        if (a2 && (tok === a2 || tok.indexOf(a2) >= 0 || (a2.indexOf(tok) >= 0 && tok.length >= 2))) { set[k] = true; hit = true; any = true; break; }
      }
      if (hit) break;
    }
  });
  if (!any) return null;
  return Object.keys(set);
}
function __baseKeysAllowed(enabled){
  if (enabled === null) return null;
  var base = ["kw","tx","wy","kg","mg"];
  return enabled.filter(function(k){ return base.indexOf(k) >= 0; });
}
var __lastBaseFilterSig = "__init__";
function __withBaseKeys(keys, fn){
  var sig = keys === null ? "all" : keys.slice().sort().join(",");
  try {
    if (typeof SEARCH_CACHE !== "undefined" && __lastBaseFilterSig !== sig) {
      SEARCH_CACHE = {};
      if (typeof SEARCH_ORDER !== "undefined") SEARCH_ORDER.length = 0;
      if (typeof SEARCH_INFLIGHT !== "undefined") SEARCH_INFLIGHT = {};
      __lastBaseFilterSig = sig;
    }
  } catch(e) {}
  if (keys === null || typeof AGG_KEYS === "undefined") return fn();
  var oldA = AGG_KEYS.slice();
  var oldX = (typeof X_KEYS !== "undefined") ? X_KEYS.slice() : null;
  var next = keys.slice();
  try {
    AGG_KEYS.length = 0; next.forEach(function(k){ AGG_KEYS.push(k); });
    if (oldX) { X_KEYS.length = 0; next.forEach(function(k){ X_KEYS.push(k); }); }
    return fn();
  } finally {
    AGG_KEYS.length = 0; oldA.forEach(function(k){ AGG_KEYS.push(k); });
    if (oldX) { X_KEYS.length = 0; oldX.forEach(function(k){ X_KEYS.push(k); }); }
  }
}
function __tagItem(item){
  if (!item) return item;
  var src = String(item.source || item.lxSource || "").toLowerCase();
  var def = __SOURCE_DEFS[src];
  if (!def) return item;
  var tag = "神·" + def.label;
  var alb = String(item.album || "").replace(/^\[[^\]]+\]\s*/, "").replace(/^神·[^·]+?\s*·\s*/, "");
  if (alb.indexOf(tag) !== 0) item.album = tag + (alb ? " · " + alb : "");
  item.sourceLabel = tag;
  return item;
}
module.exports.userVariables = [
  {
    key: "enabled_sources",
    name: "启用音源开关（数字编号）",
    hint: "留空=全部10源；填编号：1酷我 2QQ音乐 3网易云 4酷狗 5咪咕 6歌曲宝 7 5sing 8哔哩哔哩 9开心汽水 10猫耳FM；多个用逗号(如 1,3，也支持 1-3)；填 0 或 关闭 = 全部停用不联网"
  }
];
module.exports.version = "2.2.0";
module.exports.description = "神·超级综合音源（10源聚合 v2.2.0）\n\n聚合 酷我·QQ音乐·网易云·酷狗·咪咕·歌曲宝·5sing·哔哩哔哩·开心汽水·猫耳FM。\n每条结果的专辑列最前面会显示「神·来源」，如 神·酷我、神·网易云、神·哔哩哔哩，全开时也能一眼分清。\n\n来源开关：插件变量「启用音源开关（数字编号）」留空=全部；填 1-10 只搜对应源：1酷我 2QQ音乐 3网易云 4酷狗 5咪咕 6歌曲宝 7 5sing 8哔哩哔哩 9开心汽水 10猫耳FM；多个用逗号(如 1,3)或范围(如 1-3)；填 0 或 关闭=全部停用不联网。\n\n说明：只抓公开可访问的搜索结果，不能保证 100% 所有歌都能播；VIP/版权下架或无公开音源的曲目仍可能失败。";

