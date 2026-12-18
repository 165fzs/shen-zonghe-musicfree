
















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


var LX_PACK = { raw: "26681:zXzZjuNYltj7fEUWurskldQd3C6XjIrulihFKEL7EmKEwjkNkpeUFBJF7VtWzstg3gyMn2wYfjD8ZsCGMUDbMGAM3D8z1Yaf/Au+C3m5hJSZXd1egEpUkOfcc89+zl2oq++++6t337377dz0nHc//uG//PiHv/2f//b3f/xv/4K8hc7aXk0Wm4k/f0df//Hf/Oc//st/+F//+M9//Lvf//H3//7H//6f/ukP/+7Hv/uP//SP/+rHv/+v7wMSP/7D3/+P//CvCYmds1rj4fyvuF8J5I253Yz91VtMz5zM3n2Z4Nj3nIU5cr4CdbuA5sb53XY1ezfebBbr91dXo8nGcX5l+97VfGLOD5P54cRfOZ7/S2+7nthXK3N/5ZnrjbO62m8thPGr17U/R8Su/srdzm2iiN9xB56HfBb9XxJFyxIL6C9R5B1Nyn1kL2/YX79E+Ipwbfvz9QYPFoAq8/xN8Fc2dz1zyHtguZZs3zCMF0bhw/XEzQbTvmReBxVrtsl8uLm52c6h407mDsx93JkrTETkLYuXb0Jm8SggCJKEWGMMYDKCeJMxLRsNH40nr9OZN/cXy9V6s93tD8dTsaSXK7d31fuHWr3RbLU73V7/cWA8PQ85NFICsqJq+aubTMi6JECBk24yGawKXnE1R0MP166/ygYYvCo7snnDHTiMIpmSoEgEWbQFR8Z/AcDJooQxrtn7G8b+S8Yem6siEjvLcPP53PXfMNxvv80yyjdsxl+gV79h779Df3B5NuR9ggE6IJ/HQ3K/YVLlb3qb1WQ+esm4K9/TERe6Dx3EB3dw3W8Z6V//OosMLXzHCH3LHeRc7j2Sh3hFJBBV/0tmgox3aLlUIgrOXX+K6UxwBNUETGe2IDvwhvH1kpk589FmnPlwzXC/Z3jRO6Slj8wq+ZvMLzL5bIbjMvkYJTuQKtQvHZl7yWx8KjwRl+dy6NV6NrGx+FhaxO/K2WxX83fQsdH4x+697nsLf+7MN1k2KcKKeb9qIfdOOKgMoOMIxAScq3BC7mOgABFpBRnz5QPxD0F1HSvUhqDJQLTJX6opuwJ2N0bqhgVCRJ6FmQBM17WIb7Kn0Ovo0/eYkdhzoEHKzQt7/eEmovbpTycXyJNlf+bPzZFnWjljJYLyixhG6BG53C/IpJGmbs4RL1ySKnpJWUthBi9vGPXrTwnZk+aKpwHJlYDDhfqhT98zGyVdmkIDbQXEI7HzSMCYlF+nzf/Laonc82ISicmeNi+VP/fX0RzZSx7yhodA0A9RgDJWUDCyUmIuJqfRLENZJoFZYLB6e6OPdgj28VPhbe355puXD9efWFTLAop0LVa7kIWJdnhgqhKMimGeIWOoIrsqZ928mfOFjfxwTfn/hmH/JqqEpUO5czKSlZCWgRQcc5srJGpsUgFZBosV88Ln+LphI3LvE4Qpl9FkMS0BxwSmGc5OvMNxTF4LaV1n42lREjVZMknqdy1bFOMVXHMFoMUJAUmUHCUkREhzoqVxN4wQajT248nMyRJlfNysjh9jLYkiSsLNwlytnXuauinBLKaj5HJXaKb8ebAiE7BwHsybkIDF77Ln4ZpF4FIu/8s4ApUQI6DinHkc3S4yBA98l72Ap9mFzK0x+GuKJ6foRfzKDkFQLhESZFDICFqpSgmpuQuCuSqBa5f4hmYh0zzeSZSMGbRwgaZvbiKzWivHnF47s7XzjpntJbPYrsdBmg/erMcTF6eGHApq29zYY9oJOYoEaIr8qpGfPmWDKC1gBAnY6C11hI+VQaXZ/12z2Kj0CitnuXXWm4I/L6ydOfx0M5r5ljnrjydrlKYPmQ8F/bHbxfiDSrd332reMHfG0qturhAAfqdXK3rtd4/degpFpRHG2QIQUJa5jnfYtDWOPBRADrjqzUumKN62m8qi9ngyM4WMN/QED65OJa4+PB226M223rWrqr8bef52p09L7h16qYuraqmxquqNJXoylKbd8aaV26cjegId3wTtfB20HznQLhqguH6SZ+u6jweuBAgfdR9PZXSv7Edv6hpSCdYwmZH1gF74pzFGrLgnSx9J6K+yWO7oew7P6vkLx4WwaeDh7e3UaHVhv4GRNs3ysYI4nPb8ugGadl/3G3jsqFovYXKL3tQ05Coagh7mDz3L6LqYCWelwLru+wtCEpFrVb2mvSSaqG9Lu1OnzEkEpF0ZUs2bEM5b3IMhve4N6QDbhk7ebOxupaH3/LUywCi7w8nfN7D+SofdsLj30F+H3rRrgJ5ttFQ8RHqAzWGvbrTxbMXxitNhazAT+AfdBo/FvftYGdUfK+PW41HQ+jNx3joeXuszYV7XhWp7Jq6kWdNq6VBrnyBWTmW3mxWbNfTXvjd9KtYe7A4W3JDNkSFd2VV9+oQeTyNQL3LYTMct/1rmMIdQ92eG0n4wuvhpuVF956FrNzzfMzoTTKKzq8gnYQ1m91OsmNXBvlu2ZCzbSBvqwlNdFz1i+JEI2gIyeqcN2usTOFZM+VRx15XioF3Zy21/P3vM7+sDf++1vOntTxFb4JtJsbc7bWh0ao9EozN4bx0nRofot3MLe54vTbZN+77nu8v7rt1Sp6PXETZYUXRnRR4r6LW5Avpoq5UO5hAryN0JegMDyuO6caLurQrlnm8b3QNsoWho9vwKer3m2yd9jxGQwBPQrmjguJ+AYt5aNrELVBxw2O1rxFVnsOFNOeScWGsGuIVoIdg12hu7gTGh6uc9z8d8IR9ejWpXsIr90VanK0M6joyOpRit/tMSswVK+SI4NiRQqkxBu4E0/QyRtm0gNaoo7J6n+WK/87hXav7+tZHfN++Qtgk/hnxr93Qfea4I65i83tg9lfe7YRlD9/qUK3p+Zf5AQD2/Y7QXcLBvkUg9XhkAa9sedu22UdsRrSzsQW96r1tNGr6GgkKbs3pGewDv9OnQQWG+6Pk7Q3l9oELyO88vWkMFdnvTEtHLEDb1aXOGGdAF7fEkIJ3ih1tv2qzwM7tLI/3B7urTtgFE2MdQ33iwaeJp19WKOh37+hQaHQANsLHb+vSKOvWT0R3Ahu6LxJjWdEXGlBu7Z12oD0haeG081dGL3oJQa43tdqNpN92hXTMhRFnPN7oe8aXjUHe7sEf02B7YrcdYrBvtsV2tHnnkJzjD6dONoUgWShJEdQPYRxzNdf+KGE/YIOPNkfGeQft+gIxnkhwpNZAHPfdmfrHfyu+lR38/aVb2zfv83quTMFbGsK1O10aXRKSiwGZ9p8+aW/KEkg/K0NiwLczQeAntqqlqOFhVFNudB2yQ02j7NENuJln6VJs3jyhsgHDs+bORcwX73hSNf3o0Osvl2noaGzJYGkp1jGay2/zOMVozWO35ZaPzZBuKiO2h7O9oLlQMgJClg92vl/tGp4eVMCobW5JmDLDLVyC3RwTses9flGnqV+dGF8KGgO3rbSZSkXjdXptsOI+8Oj77UB/627m3b7Qn2zviFL4P6yX4wKPI7k0x9WXPf/ZGXdghfiJLrbLqT4wWjqS12J6tqWOiNN00mvBhRCyilOyG6uuG/ACrRFtwYD8iU0NCQxrad7rfMpRbWMWDS/XXdZnHBOfQk4q1dmvrznEU64c6v6phYQ/P280YIs9D3o15Etyt0e5pNCTsmjrlLc/fEKnueO9hKe5qq1Z5/Eqy9vBuNtnoxC/br8caqTWdro1q0l2lN30lGm7fyae8AmYdyv9cnPR8uKzqntHFAmz48hPqLtBfk950sjau7IY7gF11qnn6FCCtEJoL2Fmr1ZnqSwa4snvEdh0OYmM2e1MPlfddcX8MmO6gUlXBKJst3y9vsV9vxvV5uYE53TtH02gp9j11/mPbUMq7V6y905NZsx8wl6WxVdSJNCvu1NrVSRqUuZIhH+wHGrpI0aT6X8EeHjutDmHX8zs+dXfFfvCmm/U9zZ/HgdFpD3Yk/x2FJZCeBZTzUPPYuEc5TyvmG5W7/H1jkC+e+vniob7utqoTsdFUmvVeZ1B7lIe1QetQv5806+3pov4wa+MwOjWeqkdidaVt7dfVpgHmJaNLUp5yhXqI6XTskfRRFE+g4uDpd83doMxvaaq+d5oipDmqZVQMwM9IU1EeP8Raqlv7TnFWDpHDFVC6Oryq04XR4emrtma0tRkuyA2tVsGqGevTccmghdczwGQ46k11r3HCxpk8X8G27o/nFD6EvfF8cKLpHdqoqlYt3e8mKyuP0t3DrAGk4h5IlXvwUBK4wVGcg5lYBslqWj5YteNhVd8dXrFn7+rtrb7v0f7nsPGmKiS26y69GVGGwMv77ZG0VDo335+809Zd7zDOuj7vrwT8135XdoskqlGCmZeqYI77MQ8VInlVM0jknkR3tCXIWKSO7vOoKbTvqWnMysHz74wO1nlx5A6LRNpOuY8KzAa1N5iPXa9ttBWbxDNq0wRkSFQ5CePy3QyqU1Q/D7A6LrcMuWsPVB/3C549szuqv7bwqGKz3j8e5tzpgD3j2KxzgeDy5GTIot1AMbIkHIIZbG8kB2VKOqx+apzqR5FmGu0VNcOwj5VT5KudinMk7L0elnXsVpVD+3iqY9QTPwf6mFbX1qvRPd0TtdmoVhxqSlD4uiUbtTBHo9NyjO7QJtWmNNo9nsQVGdmxZNRMDia0SpqS0QbdW0xmN3oFO4F06tsyKJE0ZSh3EIcfirr5yvOnBNGQm7B3v71/7U3vDGmMG4Q6Dnan7FZIpz+5U+CD6vdc6mNjWN+C0qSp2I940oOOEilK5B3zFj7cH92lPvV39fkBV4NBzz/gQvWg+7UpahSm3vSIUnge9/tV3dcMYHKrnt+aqtOydS8ZRkex654/O+m+VawpsDHk7rEpDqt+ifSXRlt9MuS6P7sLmlJb918NoEDk9v78vjY2d9tGwOX9M6p5ohmkM9QToGbAwnEhT/MiW5mcbB/MhCsA1lidS34D61VSX+VXR3/maY+C8hPnNla0bkG7j6rwWPWbZeRUqFWWPREcjS7Oi6dDtVXclzGptdCF7WXgwsfGuN2UH2qPtC9tOY2Dg/SI1V+p9XtLkcjTXm5wy/pIHUneomUMKlT6NI9DSJxvKz1fwYEmWs52vLrfU36Mkd/zUa+BpFWn3G59Czv3ZBbl1m7p06XRBdLUbnEHsvhy50LpcKSLp8FY90d08bHfr7qnMQ2rkt0yzLohY4FK+8TS8OEOoJpsrLZoacg9NcgaaWKQyr0/vPo6h3O1ZS7gve4L5h0pnu3uunkki7hmjJTRMftTz0fdDM38aIVptoZBD1lDWg5L9dhu5Rt6zV/LVZoMDhAF72FDo0OfI0JkUbMbHsXXtj5etUsCLTraU8nFprwd1V5JY9fzeYuMuz0oMXPMh96TtzEFb1RfrbZlYWmQGpNfAUk24q3ZZIzlOAwl3d2g/oesjlpBqeoL9WZZn/ZxR9/zpgMd3nXGtMq5XR85iwHwXMd9/6ni4Ak2h3pte6C5FML6wdLKNLa1JrH+AD6snIZBV3DdIaytjZlD+5MubKIg2qOuguSYVXFJqpE8rTyAtrwM2QWzfBW0RoPE6rs4qj+fDjiWivpUQImyRPvb/citL7dU5bU2ClIH5+Fuo8fWr/Od3qB17gEHr4CjqiG4JUSD5EQJuesCaWWKrbhuXsE7vFKgAm5t7yctcYW+mKxOeAFwNzwOSGWS+kZLtGvEzQTe1mmFAXgFLylBtRDi/lvau8PyaPeMGXSbqPc72I866SJH6nRrSPXBRJ1SjpG/2FzI8tiTZ89as4jK4mlNi2epUa+WmtU2+id7a61e2qv9YJ0/0BuuiESs6uKqrt9rYnn/2j6ijr7YnNM1xwG138Xa0L5f0tWCsEdrPotk7dprfUO89nUzwMuP8oI6wNI3WuC2gqVYNk6djYCj01tLxuyB+LiOmrrWGPZ47JAoIWyNjoijcEBi0OqXm2Fw392tIDGzUTOk+eZ1dTLNTY1qxyCB83o47TD5ndjuHDlMfrl350a7Bcg47mgo2pMB7oJjMqDGDkdzH6PNcbrBdP3pOrZfTo9nP7FNqhe2h0s2JiFSDvytlMnRzeAQIKhqIfOdsdhnYvtbyaG2W8g0hmhRmRrKQw0BrFzu8lBoFzI5/un5zawcojnRjz9PD41tuEl0TOLNBWQB2G8mkFG9r35jZHLRaR7goChxePOOPSTndOU0GYErZJ4azy7lMxoTiWgijLuqw39BO2eGCjzC+G7z7TKTltRyL07nuonpojEKuDhGBYVM/9vaMHNBo2fFQmNGB2yg5Bis6tj5qGtBFwQapQ9JEQUkouuihXN6ag2SqaMx0QyKkp5TllPIEZ8K0sdvl6XyJR2emQCrKmUrG4Z+eokpSU0zJamXkaX0BIqJKpQL13F3FE1HAW6gPPqQVJ6ElCcKo/Wb6AFy6DiFxNCv0OE5ZN59Ez04bm0/ET28KHMyH7BLH85Hzxsjn0FmDMbiBYRpJjnmK7KJgHKYvvr2Ic6uZEGb09I79fi86f/BXRiM8ZJ5dPr79frr78LQQ874uQK5XfKXvAsT3q4hd2HYxZjEXRh6QSY4KKe3Rc7dimHH5OxOC2U/eReG4oZ3YShucAhK79ywGcO7MPQ9uwtDh7xPMkBvi0R3YahUX7wLQ0nH78IQQqm7MJFA4eWexF0YCk7ehYluBxWimzGxyzTxiwMU93uGdx2/MfQxdrEncRcmpJQ+hqcj//y7MHTSHD1+p95b8cebwyLzIbqvUmCwpTMYQo8dv6fc/S99/J6c84vH71F4JgWJYLnC56j+CYfnLO+8ZKYjqirarhRikM2BQmjZjUP2x+B2A6kpcch0HyiepO84xAvnIQkzSFbLrTmbbI7rG4ZYMBeT9c1HzNb7jxlyf/BxNcuQyHNsnqe50DIFW4glHIEHNs2INNmSiTmRgzBK9PSdZZsOIj9ve7tF5n3iRh+yJaBx6nBQMBN9LIFlI9j1J9Rje6W1nqQh8rIqmpSGYztqnAaF0UNqCsVE6qdqy8u8Z/ySEmjmCplZv7d/TAJ4i0eAfX+3W6WmVSzboTGMyIowMS2BZSPY9adP7NaWCtFkOJEyTSKzqTJ3w9T9kuBMdHKh877DQ/yZk0RQEUKWWajACNIWhE7H7EWKMY+WHRL3lMnlGXI+IbQDCIhSzCcHC2HXVpg7+3dtlD4nawfPr1mKZd78Ona5w7ZkwEVzEzdyTIEn99robNfMQ14YlLSfPBUqglFqpP9EvU9N28qo1hfOowgc6ryHP8uJCIXegDwzhSbkwrrDORotFhJqbnPvL8yronmH/h3S2wcmb6RjZGRsZ7zH8CaM0IwqT64kaZBzOTceRqopCCAZRqiWcKqSDCPAabIioDCyXnf37aQv8pKoUssDR1ZNK+6LFJaNYHFftDRbA0lf1FxgBjbDPL8wdkiXBc/6IpWBOKuElpLFaS1UEZG2wOhSl6SzJghb1OEoVj4BCnyRksonZgMKWymmfBFAE6LOJOaMkoJIizds/DXT6QuDkuZTC2/ffIgIRWwzK6N8nLYy4BTbDjKR6DpmzMoW54qpvCjaJrDRijNzaBqPk6RBBUEWBZUaFAq2HDcohWUjWNygIpRtmDCoxCmS4tww9l5Cbj5jzxDOUguVp8DIUTvSyeL4IpfLM6R8fKbAipRQAoIkSFtPsl3VUeLWE03Iqxyb65rp74UBCS07yBqEQMQksxqqlWmryZzpClQ2SzVRto3FpqMpWio2Rde2JDNlSssCMlpPZAbD/nJKCghFI5KjFiLTu2883qVqn2OhEoeHy6IiOaQKCiYQTClRBQlW9hwWLmXPcAoXZELKKzEaWiypQBlncOHavy69FEOWgAB3JcMxUgBFQ4Da8HkJkxR5TSxkisrzAVOcd7v71EC8YEMUb8eD5xQrPM/2OTIPPe8OpgYKyPaZCmxtH9IULQQ4NM3FbYoVCyV21dEmmKJ/t6kd0wMBAhR3y9thKqKgqWkKrUCaKWiJiCKwb0iXQKFYteXeztul5BGkcOcDcWcMnJRJUangaDsjoAwDlUQeJrBsBEvkYVXkpUTYAgBs6N4w/3xJaEHBi9qftzqZ8+k44tcqZLIH9ZsgmVEHLzDyQTomkyfGATTuviI5tEOgyPmkV9N4phSToDMBDVzLUa14QANe4SwiHx1Ic53DiyDi5JqF1guDkhYEsL2PbBKFECVuwNPe4NxwRUZVAz71SG+ACaioSZRAkkDUVL0lLqLGIXeJumuyzTHav0CFrkQFybbDXZwAWZDYZs2HwseMv3DmZWfX9/3ZOvMeLYwKmbW/XdnOGict2p3jz5uoy5+TWkR0Mpvj4g0KY8+0WHkrZEziuYj6ywVsKId+8AGhhyuHi/gCQImiseF2mYvaF2SFbTheQkFLooy+aczwrKyf+qzgovJFwaEbJo6vEVxFaSb78+XPv1JwXhHCq7YXpRL4cNf5omeiHi7I3ERw2mKcEzwypx12QBfkD1XEo4LxFYILihNeUv46i/NyeESQlooZh/tMLJpoulID1QUqMS3Pn5NYUGzWYX7e4oKMt9DX5f5XWVxAS8hM8Xa4+oLgTJ+2+Rkft6OwvqAUXqUSe6Mv2hhLHEbMF3wclQX+27v1ZyVmEmjyTxf1c8ZNyfjpUy53yUSSm6hPtExERYm1bd7ozJLKVUQt2KWFMP5ZoKxA3rFSSyrFFbVUB86L6A/cgTcf54adWt6LpkzaBUsBmsAnVvcYlI1AsULO2xDAZP8NVMsMWn/C8Qtj5nMLqhAhqkNEyAIjSDfC6XQJijZPazbByidA4aqekMozRRFfQI3Nz77RD29XUrwGNFWIl25BhoJGtrrp+GumyhcGJRFlh+caHyJCEduBcT8VbN9bmCtnQL+vXZNPn3hT1ejimpehw6m5OAMuZ3Oyk1oeK7IrqqlWXVFlCS+ZK2bPmyftK4kCp5EPTkTImRDEDUxh2QiG20G9e7BmSRquZbk22QKy0eRCYtlNYd8zGCbxZDrFRpoNpHq6i8Sh1aWcZAPD6OYVhWIicO5MaVNMRSYF0w2TNiq/R9jZpCYxJVt1qDI5SXITkxDYrxkMT7E2Fs/pHQYOeROk7sdBmIgHCvuewXDE4gdNc4JPoogxX+Is85bEzuaymV9lci/MrsQdAXrd3HqWs6L7rzKHlj83zB1+Kq344QXyE1lSw6MJ6itJuqqd3AogAwoNczNO4ikwselBBU8wIYAgTVJBksNth7Gfy12zifAWPz0hiniLpMJnZJdglhbk5DMyuRZbOeRiKVN0VZ5uQUbcUzY+/PBD+N2u6Joq3fCNpIjhXF/kVlCDdTmdJiKWywVuhDh7Mzzyb41jXc7nqOAzuetP4fdH5wgBGKY5SkhwoELXQzZahrjRyQcWB2WmsWNPH8m39zfm+ji337HzwmzuXSwjQt6yU8UFtR+AHljEEhLnmjbeCreOG7xPkEpIrkIzAeCBYqYSEoJlIxiO0qVfbaW2woHEacE+oMm7kEtsJBAYXeRSKCYyKDn1Ll3kEn6JsVAnpP726OFs8rxqru+TcN5Swm3QQmbVLD8FS3SiAxJwLt5KXwxXzRR3NhQEshmoObya2DCnIJrqCJDs9c/uK2ZqbuwJdEGCMt6hBR9SaQolTLrK59FaXUykUwr7nsHwFKPlbQ+m7CBZFt0O4l2H5x3qZijGhYRFCFb2HBam6y683TClFkVCPPetozFO7UzIvELPy5Az27aT2JkgsGwEw8RbxrJcTnUrnCbSkzBRsp0ECQrKMhCmcD88uW8KkWXJLq3OqiImhSUw6joUiomMd8V9NSmjoOBTlMHWD05RIoCIt2WMw8BJ+4TjqJB+XuzyLm0PJBfaINgi5SyUOhLbYRg/+3l8zN3xsfZ6TDmPw4XtMbscFW92MFXT0mQrOLzUZCHZdwAoyBLdnyA06UaPKwJS5aiwNPRNTcVh/tg1Sql9KNFUOJX+SgMnCXiLKMoiguRo7KPa67gJcdp4YSikc+bZ5ZmzZLEOGg1v20qZ2TJt16GOgg8f4yXAlFRFZV/wnpueopDpQbijlKJH+ocm3KQC05RczqKnlkhNqhybVzNNx/zstASDFK+g6L2hhmetHAZPKe8SBZXTpGCNAHgYV7aCDC19dlqKEp/3DT2i5XofzumSLGYn7BWkh7DwWgw+7lbjSziComKc46hYbqVwqMeRABLDaywIdfIwqaYyAEDhQFkDggAShtVsRRXoaRKZ8ryOCRJZtSnhYixFkRyd3lUOT5eYRHk72v7JvC67o9Rxr6Q4jku2vAEUNbwJGx1TCGhish9IyZ1lkiKRZSfb4/5wljDmtX+aN1IMCIqCxKJtrGTSEwJelhw+flYjWpzqwi/oiyIRy1iUh8/QJuny4blnXDSvjDRX1sZjormS+9oapTxZVZzgZxgclGXjn9BLquPa6hfYpUikBZICX05TxExOXkeLVF/icBzuvwi3miXx8Y/3VRF8UVEUidgM0pnfUMQL6KD5O6MaXmJbcRdQeMdkO7qFCzEmiLjhvTBeUyNvCj8Xf/PNd+FjxnM2Yx9ejHVLJjs0E8/xt2gJxh0sS/1UILHEc1Clv8igaTYUk2XFdAUtZkC6WaxpvB2FA72eJ5oaXs6umn18dpNofARTBcESTwRC3D+AagHROZPpaJl6YShE2eGZeJpeZCMqyw8/JChQfokSRGaLLJM3iWIqkbOj9bGaCxc6Z+gJohbesv1wCQVvvoZbgkm5iGbJGkth651wi4UNV3mWtS7MwNsiW6IVkio4I5+AFBc00PSY4BzPPExMGvQd8+1slgtMFFvJEMMnOXIh26fN0oNzSyL1X3JcDarIXvh3MS6rVVKiNfMFFJzNO8bRuKxWfAMxsYyUoGS7pNREeomwBTMXXno8Nx9a0mW6G9P+jB0cl13ryKa2jdK/4lBg7KSMw7HL7rkCvscXZ190bBBeWaYPSTdygsu7Zwmb4SEpvZXydrgg8heH87bGFubJ4TEFuczPk1SiGVQUvz/8QK9snjOYZCX8jU2Ui7zt3LAwLSTc9MyISBzFYlvgZKuUN4GlhgPZj36InCOobiIuY7I4l32Tt8OD5SDjEzqXoj+klGT/U478VslH9otOGpTkxN4tWmMoUKRbWDIH5GRh4iR29BHLqoqGlpd8sviE82v4d464AqOcK0TzJisJ3amlWPkEKNjEFYCI2uJ8ooxBPky9ZBMXMyMCmTPpTTtVM5142XFMCVDhgo4roTwKJVS5xIEmJRQxHmzj4uugqBTFfngleQEc4uOn7Ed6nvme1hzFkgr0lILcuEILS40vTOauTx5tx3KkT4lKKcmCHexSsT0VlPjQf6m9F1MUoBB+ekAeXhgqCcTgxj4lSDRuh8aMXZ0RTSDQ/obQuF7vJ4HjUmaR45o0BCjq20nexzw7ghB/wJcuX5giPiQw8FWM4CIL1sJLnFVBifJkITy8SRGKhkUkbXwakyswxLDOvDvDSKQXV0seZ5/hR7DZGd6X+YmG4SPW4Mj0A/Gg+HZbNpd0H1MNt/7QejNxrwu4KKWLqSunjqZwqXs7AK1cLRV1T6enpp7a8xFlU4UES1ZF1Uls5FNYNoKRfaPecXFKLcB4ICsi7adF6Ca2nigs2MknUEzEOL3aJXrblPBL8poZXW+Z9oc63UehMpKcI2LA0+vhNtX/ubJMjzOA4lhKYnONwvIMhue+ay1n3ZQSUApVgxMRVVaTSiCwPIOR9fbt8OAk2edtK9xhKWRqp9pDepFqAYcLLuGIGm2IUX/JoUwY1xbByp7DIuvtp/rqjdqc0JfQunPsuik4DwX2qVZms3i4hUm1ojUKAhxPT24/BSB3pcqjRe82NaPKViWFzPLuOK+lBrr4ZlPbun2tplhRlYgVs3G/r6QszOPdU2O1G85TM8pqdK2rvu09jlNwzgp3CAqZgXG/SnOkkRvOD8uVleLIgmH8smUYibKwK6eR85LgUgrWcmdgvKYEXfIZmCImG0YBaHjZ/zFTXljHQ2q3AMrApPt6gMebJLFCoNmiSgKcihGrv9GsFIlkYsh6q7OEYye4EgdNN9kFoFUqH3zCo0quayclip/gkt9LBLIpJZXFGhnJVIOfiCUkafmnEya15NAzXIKVTxjLdMN9P4LBOVAy88lY4NgHYEEXAFD1UgC9K685opu4WOlyFm/FNMmM8sKgxOAi+7YwIhTxT7sA0k5FpAVTc6SbpCoUegRNHCypSNxb5zP/7MCZmXw2gRNJ7/BsF+w3lzzTvOiZAgrzFCxSmwCji1HnOSTNNYohwmLufSYwAQPLfGBQxZbYIoI8JGeK3ZG+YWoqJJAjouGS4Zw2XERoqN2PMpfjzcUHb/hn7wqpzixiR0K5cST+zGG36TETqBjHWvI3nnxGgbzlRJdPohzCFrN0tRD/gCHKzkriVO6cdWSLXfnL/XRZeceJ1mh/4n27czM6yft257SCD9OCD6RTV3LOiiCeuZJz1lvdxGWyczObfHTh7cJ0lnn2ht25CTk1uud1TuJYANp/CVEjemhxeklGQXASWxSfkzF1me4cNT5+N/KnyxgRBNG3BH+2qKqb3II652sCQzlzme4cUXxzgV0Y+//FqryjRBf3LqC47Cjv3C26s+EgsAL2hZBF64WMWFwt/sIhK7psV/CiOyuJy5Rn4xAx13/87ptMcLUO1d3kh+GyxEKCLtc5jUt8SmFCwba51ILZFQXgpr7lUyzOVFBrdgefGnf0KJWgkUafi24cle96u2L6NNmEwWUGDvEe3NACnJa8e0SwsuewcKN/GBQXtAmmLLNGfbqsTZ9SANKoD5qjcT8FIB81mNPloZ4CkA5993pvNZMA+jVD/djYjZJCC7IQXsREVaR8PO1SSnHUaPE2MJ46hzRh/FGDP++74xRh/EMFdEWPhNsdD9X0QJCjPzwflM4IEhZkaqyXBDtQZJulBeYJucJ5bEGKbjyfLaIRXVWOPr/7E4toNHFkBzNZRM+h2OBNKJ4T2HWYwG8i8gxZgZzNXoBx2mUYL54tm+dYciz2swRnZYwwLTW6M/xlUaHDPkX8PyBq5BU8YK3ZmSJ6jjMt+lWPz0ssyCI72fkKiR0t/BXqz0kc44N95HpJON6y2JXvL5k6VUvPTuhEW9KfN7Ups2b2y4ILQswEXyE4/t2DUFF/jnN7X4xcQRD+UpHrCMxYXyWj5CS+M/lpMtLqef2/AQ==", exec: null };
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
  me: {label:"猫耳FM", aliases:["猫耳fm","猫耳","missevan","me"]},
  hw: {label:"华为音乐", aliases:["华为音乐","华为","huawei","hw"]},
  joox: {label:"JOOX", aliases:["joox","joox音乐"]},
  sv: {label:"街声", aliases:["街声","streetvoice","sv"]},
  lz: {label:"荔枝FM", aliases:["荔枝fm","荔枝","lizhi","lz"]},
  cctv: {label:"CCTV听音", aliases:["cctv听音","cctv","央视"]},
  fq: {label:"番茄畅听", aliases:["番茄畅听","番茄","fanqie","fq"]}
};
function __normSourceToken(s){
  return String(s||"").toLowerCase().replace(/\s+/g,"").replace(/[（(].*?[）)]/g,"");
}
var __SOURCE_ORDER = ["kw","tx","wy","kg","mg","gb","5s","bl","qs","me","hw","joox","sv","lz","cctv","fq"];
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
      for (var nn = Math.max(1, a); nn <= Math.min(__SOURCE_ORDER.length, b); nn++) { set[__SOURCE_ORDER[nn - 1]] = true; any = true; }
      return;
    }
    if (/^\d+$/.test(tok)) {
      var num = parseInt(tok, 10);
      if (num >= 1 && num <= __SOURCE_ORDER.length) { set[__SOURCE_ORDER[num - 1]] = true; any = true; }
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
    hint: "留空=全部16源；填编号：1酷我 2QQ音乐 3网易云 4酷狗 5咪咕 6歌曲宝 7 5sing 8哔哩哔哩 9开心汽水 10猫耳FM 11华为音乐 12JOOX音乐 13街声 14荔枝FM 15CCTV听音 16番茄畅听；多个用逗号(如 1,3，也支持 1-3)；填 0 或 关闭 = 全部停用不联网"
  }
];
module.exports.version = "2.2.1";
module.exports.description = "神·超级综合音源（10源聚合 v2.2.0）\n\n聚合 酷我·QQ音乐·网易云·酷狗·咪咕·歌曲宝·5sing·哔哩哔哩·开心汽水·猫耳FM。\n每条结果的专辑列最前面会显示「神·来源」，如 神·酷我、神·网易云、神·哔哩哔哩，全开时也能一眼分清。\n\n来源开关：插件变量「启用音源开关（数字编号）」留空=全部；填 1-10 只搜对应源：1酷我 2QQ音乐 3网易云 4酷狗 5咪咕 6歌曲宝 7 5sing 8哔哩哔哩 9开心汽水 10猫耳FM；多个用逗号(如 1,3)或范围(如 1-3)；填 0 或 关闭=全部停用不联网。\n\n说明：只抓公开可访问的搜索结果，不能保证 100% 所有歌都能播；VIP/版权下架或无公开音源的曲目仍可能失败。";



/* ===== 神·超级综合音源 v2.2.1：追加 6 个新音源（11 华为音乐 / 12 JOOX音乐 / 13 街声 / 14 荔枝FM / 15 CCTV听音 / 16 番茄畅听） ===== */


var __EX_HW = (function(){
  var module = { exports: {} };
  var exports = module.exports;
(function(_0x312d4b,_0x2f6ea9){function _0x33c207(_0x3de58e,_0x2fda0f){return _0x394d(_0x3de58e-0x1ca,_0x2fda0f);}var _0x7a03=_0x312d4b();function _0x104800(_0x237653,_0x3f2d66){return _0x394d(_0x237653- -0x79,_0x3f2d66);}while(!![]){try{var _0x28d275=parseInt(_0x104800(0x408,0x26b))/0x1*(parseInt(_0x104800(0x257,0x178))/0x2)+parseInt(_0x33c207(0x3f0,0x428))/0x3+-parseInt(_0x33c207(0x532,0x5c3))/0x4*(-parseInt(_0x104800(0x2b2,0x214))/0x5)+-parseInt(_0x104800(0x2ce,0x281))/0x6*(parseInt(_0x33c207(0x476,0x4b3))/0x7)+-parseInt(_0x33c207(0x63d,0x7cf))/0x8+-parseInt(_0x104800(0x306,0x363))/0x9*(-parseInt(_0x33c207(0x520,0x4d6))/0xa)+-parseInt(_0x104800(0x2c1,0x443))/0xb*(parseInt(_0x33c207(0x38e,0x539))/0xc);if(_0x28d275===_0x2f6ea9)break;else _0x7a03['push'](_0x7a03['shift']());}catch(_0x13fcc5){_0x7a03['push'](_0x7a03['shift']());}}})(_0x5447,0x5bfeb);var axios=require(_0xee8139(0xbf,0x2e)),HW_API_BASE=_0xee8139(-0x102,-0x49)+_0x302b75(0x29e,0x41f)+_0xee8139(0x209,0xdb)+_0xee8139(0x14d,0x48)+_0xee8139(0xab,0x89),HW_H5_BASE=_0xee8139(-0xe8,-0x49)+_0x302b75(0x38d,0x4e7)+_0xee8139(0xda,0x75)+_0x302b75(0x5ac,0x552)+_0xee8139(0x4e,0x147),HW_SEARCH_PATH=_0xee8139(-0x148,-0x15)+_0xee8139(0x58,0x202)+_0x302b75(0x510,0x44b)+_0x302b75(0x5a2,0x4b7)+_0x302b75(0x539,0x48d)+_0xee8139(0xf0,-0x2d),HW_PLAY_PATH=_0xee8139(0x252,0xe2)+_0xee8139(0xd9,-0x6a)+_0x302b75(0x57b,0x70b)+_0x302b75(0x705,0x5f8)+_0x302b75(0x410,0x419)+_0xee8139(0x265,0x1e2)+'e',HW_SEARCH_PAGE_SIZE=0x14,HW_UA=_0x302b75(0x6ea,0x730)+_0x302b75(0x6ab,0x67d)+_0xee8139(-0x159,-0x7e)+_0xee8139(-0x15d,-0x4b)+_0xee8139(0x3,0x150)+_0x302b75(0x6b3,0x525)+_0xee8139(-0x10,-0x9b)+_0x302b75(0x52d,0x48c)+_0x302b75(0x574,0x429)+_0x302b75(0x589,0x55a)+_0xee8139(0x50,0x23)+_0xee8139(-0xc2,-0x70)+_0x302b75(0x4d1,0x4fc)+_0x302b75(0x795,0x657)+_0xee8139(0xe9,0x158)+_0x302b75(0x500,0x5b9)+_0x302b75(0x52f,0x51d)+_0xee8139(-0x1b4,-0x42)+_0x302b75(0x6ca,0x5f4)+_0x302b75(0x831,0x6bc)+_0x302b75(0x848,0x6f3)+_0xee8139(0x117,0x243)+_0x302b75(0x4a1,0x602)+_0x302b75(0x4db,0x524),SOURCE_TIMEOUT=0x1194,HUAWEI_TRY_TIMEOUT=0x9c4,RESOLVE_BUDGET_MS=0x1f40,RACE_BUDGET_MS=0xaf0,HOST_KEY_HW_QUALITY={'128k':'1','320k':'2'},HOST_KEY_INTERNAL={'128k':_0x302b75(0x4a2,0x47f),'192k':_0xee8139(-0x19c,-0xae),'320k':_0xee8139(0x5c,-0xae),'flac':_0xee8139(0x145,0x8e)},INTERNAL_TO_HOST_QUALITY={'standard':_0xee8139(0x1f7,0x25f),'high':_0xee8139(-0x265,-0xf5),'super':_0x302b75(0x49b,0x5a7)};function str(_0x3721ac){return null==_0x3721ac?'':String(_0x3721ac);}function u32(_0x424441){function _0x4236eb(_0x58b01a,_0x3077c5){return _0xee8139(_0x58b01a,_0x3077c5-0x22);}var _0x10cf6a={'jCehO':function(_0x4bba06,_0x5ec530){return _0x4bba06|_0x5ec530;}};return _0x10cf6a[_0x4236eb(-0x164,-0x33)](0x0,_0x424441);}var FEAT_TAIL_RE=/\s*(?:\bfeaturing\b|\bfeat\.?|\bft\.?).*$/i;function utf8Bytes(_0x218fe){function _0x3846e9(_0x2e5a8e,_0x42ec11){return _0x302b75(_0x2e5a8e,_0x42ec11- -0x50);}var _0x5baa87={'lsFuo':function(_0x5bae3a,_0x560aac){return _0x5bae3a<_0x560aac;},'Uyljr':function(_0x377823,_0x15dbff){return _0x377823>>_0x15dbff;},'aLyjt':function(_0xf1d02b,_0x278d82){return _0xf1d02b|_0x278d82;},'ExjSc':function(_0x56c60f,_0x23c6c8){return _0x56c60f&_0x23c6c8;},'uzXjK':function(_0x32b2f6,_0x1ea139){return _0x32b2f6>=_0x1ea139;},'Hvhwa':function(_0x3abb5a,_0x5f4a0f){return _0x3abb5a+_0x5f4a0f;},'KsgOz':function(_0x21ffc9,_0x53bc31){return _0x21ffc9-_0x53bc31;},'cDAbg':function(_0x44f769,_0x45088d){return _0x44f769&_0x45088d;},'HtVzR':function(_0x1c7bc8,_0x1f61b0){return _0x1c7bc8|_0x1f61b0;},'MLhId':function(_0x2ed2b9,_0x2a7d9e){return _0x2ed2b9>>_0x2a7d9e;},'hwIlN':function(_0x3a22a4,_0x5616cd){return _0x3a22a4|_0x5616cd;},'UhOTK':function(_0x502353,_0x4867b1){return _0x502353&_0x4867b1;},'kBBTG':function(_0x300fe4,_0x447221){return _0x300fe4&_0x447221;}};for(var _0x40d1f8=[],_0xcb1ac0=0x0;_0x5baa87[_0x596a9e(0x4da,0x551)](_0xcb1ac0,_0x218fe[_0x596a9e(0x5c1,0x513)]);_0xcb1ac0++){var _0x3b4917=_0x218fe[_0x596a9e(0x4a4,0x645)+'At'](_0xcb1ac0);if(_0x5baa87[_0x3846e9(0x694,0x51d)](_0x3b4917,0x80))_0x40d1f8[_0x596a9e(0x7d8,0x6ba)](_0x3b4917);else{if(_0x3b4917<0x800)_0x40d1f8[_0x3846e9(0x67a,0x686)](0xc0|_0x5baa87[_0x3846e9(0x496,0x475)](_0x3b4917,0x6),_0x5baa87[_0x3846e9(0x5d7,0x4b6)](0x80,_0x5baa87[_0x596a9e(0x5eb,0x688)](0x3f,_0x3b4917)));else{if(_0x5baa87[_0x3846e9(0x3de,0x425)](_0x3b4917,0xd800)&&_0x3b4917<=0xdbff&&_0x5baa87[_0x3846e9(0x2d1,0x440)](_0xcb1ac0,0x1)<_0x218fe[_0x3846e9(0x45a,0x4df)]){var _0x4ba0d4=_0x5baa87[_0x596a9e(0x520,0x474)](0x10000+(_0x3b4917-0xd800<<0xa),_0x5baa87[_0x596a9e(0x71c,0x5f7)](_0x218fe[_0x3846e9(0x69d,0x611)+'At'](_0xcb1ac0+0x1),0xdc00));_0xcb1ac0++,_0x40d1f8[_0x3846e9(0x769,0x686)](0xf0|_0x4ba0d4>>0x12,0x80|_0x5baa87[_0x3846e9(0x379,0x53b)](_0x4ba0d4>>0xc,0x3f),_0x5baa87[_0x596a9e(0x53a,0x4b0)](0x80,_0x5baa87[_0x596a9e(0x632,0x4b1)](_0x4ba0d4,0x6)&0x3f),_0x5baa87[_0x596a9e(0x3e3,0x42e)](0x80,0x3f&_0x4ba0d4));}else _0x40d1f8[_0x3846e9(0x5a5,0x686)](_0x5baa87[_0x3846e9(0x2ab,0x3fa)](0xe0,_0x3b4917>>0xc),0x80|_0x5baa87[_0x596a9e(0x49a,0x5f4)](_0x5baa87[_0x596a9e(0x4f4,0x4a9)](_0x3b4917,0x6),0x3f),0x80|_0x5baa87[_0x596a9e(0x72d,0x611)](0x3f,_0x3b4917));}}}function _0x596a9e(_0x97478e,_0x8faf7a){return _0x302b75(_0x97478e,_0x8faf7a- -0x1c);}return _0x40d1f8;}function normalizeQuality(_0x5a2892){function _0x5c85ee(_0x459e76,_0x3a5862){return _0xee8139(_0x3a5862,_0x459e76-0x41a);}function _0x22875e(_0x4e28f5,_0x4450a6){return _0xee8139(_0x4e28f5,_0x4450a6-0x3cf);}var _0x5cb7da={'mWmeR':function(_0x30dc31,_0x5d2c00){return _0x30dc31===_0x5d2c00;},'ucFHr':_0x22875e(0x300,0x48b),'caaCg':_0x5c85ee(0x4a8,0x3a8),'URQhm':function(_0x1f50e6,_0x203808){return _0x1f50e6===_0x203808;},'QGAJy':_0x5c85ee(0x46a,0x4fd)},_0x24a85c=str(_0x5a2892)[_0x22875e(0x298,0x442)+_0x22875e(0x52f,0x45a)]();return _0x5c85ee(0x4a8,0x353)===_0x24a85c||_0x5cb7da[_0x5c85ee(0x4ef,0x627)](_0x5cb7da[_0x5c85ee(0x587,0x5d6)],_0x24a85c)?_0x5cb7da[_0x22875e(0x4c2,0x33d)]:_0x5cb7da[_0x5c85ee(0x4ef,0x4ce)](_0x22875e(0x2e0,0x321),_0x24a85c)||_0x5cb7da[_0x5c85ee(0x53e,0x696)](_0x5c85ee(0x325,0x2a9),_0x24a85c)||_0x5cb7da[_0x5c85ee(0x52d,0x3f3)]===_0x24a85c?_0x5c85ee(0x36c,0x509):_0x5c85ee(0x3ae,0x4a9);}function internalToHostQuality(_0x359fb8){function _0x2a174f(_0x199dc4,_0x910d2d){return _0x302b75(_0x910d2d,_0x199dc4- -0xd);}var _0x1d0189={'YgrxN':_0x30f18a(0x38c,0x3e6)};function _0x30f18a(_0x91d9f4,_0x146a2f){return _0x302b75(_0x146a2f,_0x91d9f4- -0x3be);}return INTERNAL_TO_HOST_QUALITY[_0x359fb8]||_0x1d0189[_0x30f18a(0x184,-0x17)];}function _0xee8139(_0x49a5fb,_0x32ed91){return _0x394d(_0x32ed91- -0x2c0,_0x49a5fb);}var HW_META_CACHE={},HW_META_CACHE_TTL=0x927c0,HW_META_CACHE_MAX=0x100;function hwMetaCacheGet(_0x56f31c){function _0x2f7209(_0x171b2c,_0x19a3ee){return _0xee8139(_0x19a3ee,_0x171b2c- -0x13);}var _0x4e0f32={'xUNCY':function(_0x4111fe,_0x330351){return _0x4111fe<_0x330351;}};function _0xc44524(_0x1696d9,_0x219dbe){return _0xee8139(_0x1696d9,_0x219dbe-0x506);}var _0x1a8f42=HW_META_CACHE[_0x56f31c];return _0x1a8f42&&_0x4e0f32[_0xc44524(0x418,0x578)](Date[_0x2f7209(-0xd0,-0x18a)]()-_0x1a8f42['ts'],HW_META_CACHE_TTL)?_0x1a8f42[_0x2f7209(0x119,0x273)]:(_0x1a8f42&&delete HW_META_CACHE[_0x56f31c],null);}function hwMetaCachePut(_0x209f3b,_0x336512){function _0x5a61cf(_0xd54fb,_0x8e6301){return _0xee8139(_0xd54fb,_0x8e6301-0x7b);}if(!HW_META_CACHE[_0x209f3b]){var _0x4b7e0c=Object[_0x5a61cf(-0xd,0x145)](HW_META_CACHE);_0x4b7e0c[_0x5a61cf(0x1c9,0xbf)]>=HW_META_CACHE_MAX&&delete HW_META_CACHE[_0x4b7e0c[0x0]];}function _0x13e3ee(_0x11e386,_0x51fd85){return _0xee8139(_0x51fd85,_0x11e386- -0xdc);}HW_META_CACHE[_0x209f3b]={'meta':_0x336512,'ts':Date[_0x13e3ee(-0x199,-0x358)]()};}function parseContentExInfo(_0x38540d){var _0x5b64d4={'SnYTj':function(_0x3388a5,_0x559814){return _0x3388a5==_0x559814;},'liWOT':_0x5d80ed(-0x16f,0x44),'MoDoE':function(_0x455410,_0x46f646){return _0x455410<_0x46f646;},'qBYqX':function(_0x3128aa,_0x266a50){return _0x3128aa(_0x266a50);},'EJQZx':function(_0x230c36,_0x241964,_0x3e5e5b){return _0x230c36(_0x241964,_0x3e5e5b);},'hPRNA':function(_0x5f1c55,_0x4b912d){return _0x5f1c55>_0x4b912d;},'TaKiE':function(_0x11f059,_0x3926a5){return _0x11f059(_0x3926a5);},'ivyDL':function(_0x43b0ab,_0x412728){return _0x43b0ab(_0x412728);}};if(!_0x38540d)return null;var _0x4e834b=_0x38540d;if(_0x5b64d4[_0x36bc18(0x511,0x404)](_0x5d80ed(-0x12b,-0x152),typeof _0x38540d))try{_0x4e834b=JSON[_0x36bc18(0x44b,0x370)](_0x38540d);}catch(_0x20811b){return null;}function _0x36bc18(_0x4b5ee4,_0xac20e1){return _0xee8139(_0x4b5ee4,_0xac20e1-0x386);}if(!_0x4e834b||_0x5b64d4[_0x5d80ed(0xf7,0x17c)]!=typeof _0x4e834b)return null;for(var _0x35249d={},_0x56f726={},_0x2dd7b2=_0x4e834b[_0x5d80ed(-0x24,0x69)+_0x5d80ed(-0x217,-0x31e)+'s']||{},_0x33e5bc=Object[_0x36bc18(0x44a,0x450)](_0x2dd7b2),_0x1e20d9=0x0;_0x5b64d4[_0x36bc18(0x476,0x46c)](_0x1e20d9,_0x33e5bc[_0x5d80ed(-0xcb,-0x16f)]);_0x1e20d9++){var _0x149690=_0x5b64d4[_0x36bc18(0x3e5,0x37b)](String,_0x33e5bc[_0x1e20d9]),_0x48478d=_0x2dd7b2[_0x149690]||{};_0x35249d[_0x149690]=parseInt(_0x48478d[_0x36bc18(0x582,0x4d1)],0xa)||0x0,_0x56f726[_0x149690]=_0x5b64d4[_0x36bc18(0x2e4,0x37b)](str,_0x48478d[_0x36bc18(0x1e2,0x312)+_0x5d80ed(-0xf5,-0xbe)])[_0x5d80ed(0x57,0x218)+_0x5d80ed(-0x84,0x36)]();}function _0x5d80ed(_0x17e5f2,_0x1a092c){return _0xee8139(_0x1a092c,_0x17e5f2- -0x10f);}for(var _0x59f268=_0x4e834b[_0x5d80ed(0xa0,0xf7)+_0x36bc18(0x563,0x43d)]||{},_0x5c3e62=0x0,_0x534be6=_0x33e5bc[_0x36bc18(0x410,0x3ca)]?_0x33e5bc:Object[_0x36bc18(0x449,0x450)](_0x2dd7b2),_0x24bb5a=0x0;_0x24bb5a<_0x534be6[_0x36bc18(0x3df,0x3ca)];_0x24bb5a++){var _0xafc241=_0x2dd7b2[_0x534be6[_0x24bb5a]]||{},_0x304dce=_0x5b64d4[_0x36bc18(0x18c,0x2b8)](parseInt,_0xafc241[_0x5d80ed(0xd2,0x1f)],0xa)||0x0;if(_0x5b64d4[_0x5d80ed(-0x1b6,-0x246)](_0x304dce,0x0)){_0x5c3e62=_0x304dce;break;}}return{'fileSizeByQ':_0x35249d,'mediaTypeByQ':_0x56f726,'maxQuality':_0x5b64d4[_0x36bc18(0x677,0x51a)](str,_0x4e834b[_0x5d80ed(-0x13d,-0x18c)+'ty']),'vip':str(_0x4e834b[_0x5d80ed(-0x118,-0xf1)]),'minStreaming':_0x5b64d4[_0x5d80ed(0x56,0x1b)](str,_0x59f268[_0x5d80ed(-0x63,-0x1aa)+'g']),'minDownload':str(_0x59f268[_0x5d80ed(-0x1c4,-0x14d)]),'duration':_0x5c3e62};}function huaweiSearchOnce(_0x2398b8,_0x272c85){function _0x1dfc16(_0x2226ee,_0x2962aa){return _0x302b75(_0x2962aa,_0x2226ee- -0x455);}var _0x133631={'bcXdU':function(_0x261547,_0x5b2984){return _0x261547+_0x5b2984;},'WSuxo':function(_0x21a88d,_0x1d6b6f){return _0x21a88d(_0x1d6b6f);},'YQLLu':function(_0x5dc19f,_0xdb5aa){return _0x5dc19f(_0xdb5aa);},'oZzSH':_0x464172(0x32b,0x4e3)+_0x1dfc16(0x2e4,0x2e7)};function _0x464172(_0x1a9d73,_0x2ac125){return _0x302b75(_0x2ac125,_0x1a9d73- -0x372);}return axios[_0x1dfc16(0x197,0x2c)](HW_API_BASE+HW_SEARCH_PATH,{'contentType':'1','correct':'1','limit':String(HW_SEARCH_PAGE_SIZE),'queryWord':_0x133631[_0x1dfc16(0x15b,0x255)](str,_0x2398b8),'start':_0x133631[_0x1dfc16(-0x6e,-0xf3)](String,_0x272c85)},{'timeout':SOURCE_TIMEOUT,'headers':{'Content-Type':_0x133631[_0x464172(0x21d,0x31f)],'User-Agent':HW_UA}})[_0x464172(0x326,0x191)](function(_0x1d3abe){function _0x5745e0(_0x1ff2c2,_0x274095){return _0x1dfc16(_0x1ff2c2-0x155,_0x274095);}function _0x354447(_0x3d0b7e,_0x14f297){return _0x1dfc16(_0x14f297- -0x156,_0x3d0b7e);}var _0x12a503=_0x1d3abe[_0x5745e0(0x25b,0x11f)]||{},_0x32a16f=_0x12a503[_0x5745e0(0x24e,0x3c5)]||{};if(_0x32a16f[_0x354447(-0x47,-0x9f)+'de']&&_0x5745e0(0x1f2,0xfa)!==_0x32a16f[_0x354447(-0x23e,-0x9f)+'de'])throw new Error(_0x133631[_0x5745e0(0x145,0x1e4)](_0x5745e0(0x2c2,0x1dd)+_0x354447(-0xbe,0xb0)+_0x5745e0(0x437,0x324)+'=',_0x32a16f[_0x354447(-0x1f4,-0x9f)+'de']));return{'songs':_0x12a503[_0x5745e0(0x2eb,0x286)+_0x5745e0(0x183,0x10b)]||[],'hasNextPage':'1'===_0x133631[_0x354447(-0x7e,0x5)](str,_0x12a503[_0x5745e0(0x3dc,0x4d4)+_0x5745e0(0x330,0x1ed)])};});}function mapHuaweiSongItem(_0x288b39){var _0xcb0168={'xQBBg':function(_0x400f1c,_0x30321a){return _0x400f1c(_0x30321a);},'zhxBG':function(_0x53b3bd,_0x57d13d){return _0x53b3bd(_0x57d13d);},'ykDNW':function(_0x43bc58,_0x5dfd31){return _0x43bc58===_0x5dfd31;},'VWiqN':_0x34d29a(0x5da,0x45a)+_0x34d29a(0x7c4,0x7a0),'IRPmw':function(_0x2c982f,_0x14a72a){return _0x2c982f(_0x14a72a);},'PlSid':_0x1679a5(0x613,0x635),'JiHqV':_0x34d29a(0x497,0x47f),'ChNKu':function(_0x50db7b,_0x3b6555){return _0x50db7b(_0x3b6555);},'QfQmq':function(_0x115bcc,_0x37a275){return _0x115bcc(_0x37a275);}};if(!_0x288b39)return null;function _0x34d29a(_0x568613,_0x2dd3bf){return _0x302b75(_0x2dd3bf,_0x568613-0xa1);}var _0x2a6f0d=_0xcb0168[_0x34d29a(0x589,0x6ef)](str,_0x288b39[_0x34d29a(0x5c2,0x753)+'D']),_0x38d0e9=str(_0x288b39[_0x1679a5(0x4a0,0x2f2)+_0x1679a5(0x299,0x398)]);if(!_0x2a6f0d||!_0x38d0e9)return null;var _0x3d863e=[];_0x288b39[_0x34d29a(0x6bf,0x72b)+'me']&&_0x3d863e[_0x34d29a(0x777,0x859)](_0xcb0168[_0x34d29a(0x728,0x760)](str,_0x288b39[_0x34d29a(0x6bf,0x541)+'me']));var _0x3a60c6=_0x288b39[_0x1679a5(0x5c4,0x509)+_0x1679a5(0x533,0x55c)];if(!_0x3d863e[_0x34d29a(0x5d0,0x6e4)]&&_0xcb0168[_0x34d29a(0x56b,0x5fa)](_0xcb0168[_0x1679a5(0x53a,0x501)],Object[_0x1679a5(0x2df,0x2ee)+'e'][_0x34d29a(0x748,0x84d)][_0x34d29a(0x7d3,0x8f9)](_0x3a60c6)))for(var _0x1beaef=0x0;_0x1beaef<_0x3a60c6[_0x34d29a(0x5d0,0x6a1)];_0x1beaef++){var _0x1c2883=_0x3a60c6[_0x1beaef]&&(_0x3a60c6[_0x1beaef][_0x1679a5(0x4a0,0x535)]||_0x3a60c6[_0x1beaef][_0x34d29a(0x4cd,0x478)]);_0x1c2883&&_0x3d863e[_0x1679a5(0x510,0x41c)](str(_0x1c2883))<0x0&&_0x3d863e[_0x34d29a(0x777,0x847)](str(_0x1c2883));}function _0x1679a5(_0xcc4bc5,_0x4f1eba){return _0x302b75(_0xcc4bc5,_0x4f1eba- -0x115);}var _0x532780=_0xcb0168[_0x34d29a(0x7a9,0x7cc)](str,_0x288b39[_0x1679a5(0x4e0,0x435)+'e'])||_0x288b39[_0x34d29a(0x5eb,0x5bb)+_0x1679a5(0x58a,0x45c)]&&_0x288b39[_0x1679a5(0x4c5,0x435)+_0x34d29a(0x612,0x55f)][_0x1679a5(0x36f,0x535)]||'',_0xaf5104=_0x288b39[_0x1679a5(0x54f,0x567)]&&(_0x288b39[_0x1679a5(0x461,0x567)][_0x34d29a(0x6f5,0x6dc)+'L']||_0x288b39[_0x34d29a(0x71d,0x7fd)][_0x34d29a(0x669,0x822)+_0x34d29a(0x5e7,0x48d)]||_0x288b39[_0x34d29a(0x71d,0x572)][_0x34d29a(0x7e8,0x96d)+_0x1679a5(0x2e4,0x3e1)])||'',_0x59ed86=_0xcb0168[_0x1679a5(0x5aa,0x5f3)](parseContentExInfo,_0x288b39[_0x1679a5(0x5b0,0x488)+_0x1679a5(0x248,0x3ab)])||{'fileSizeByQ':{},'mediaTypeByQ':{},'vip':'','minStreaming':'','maxQuality':'','duration':0x0},_0x1ab7d3={};_0x59ed86[_0x1679a5(0x45c,0x521)+_0x34d29a(0x7af,0x81c)][0x1]?_0x1ab7d3[_0x1679a5(0x71a,0x635)]={'size':_0x59ed86[_0x34d29a(0x6d7,0x652)+_0x34d29a(0x7af,0x813)][0x1]}:_0x1ab7d3[_0xcb0168[_0x1679a5(0x171,0x2bc)]]={},_0x59ed86[_0x1679a5(0x44c,0x521)+_0x1679a5(0x6e2,0x5f9)][0x2]?_0x1ab7d3[_0xcb0168[_0x34d29a(0x7c8,0x670)]]={'size':_0x59ed86[_0x1679a5(0x6dc,0x521)+_0x34d29a(0x7af,0x8ae)][0x2]}:_0x1ab7d3[_0xcb0168[_0x34d29a(0x7c8,0x686)]]={};var _0x41e4f0=_0x59ed86[_0x34d29a(0x6d7,0x529)+_0x1679a5(0x5a6,0x5f9)][0x3]||_0x59ed86[_0x34d29a(0x6d7,0x5f5)+_0x1679a5(0x503,0x5f9)][0x7]||0x0;return _0x1ab7d3[_0x34d29a(0x648,0x7f0)]=_0x41e4f0?{'size':_0x41e4f0}:{},{'id':_0x2a6f0d,'title':_0x38d0e9,'artist':_0x3d863e[_0x1679a5(0x514,0x608)](',\x20')||_0x34d29a(0x763,0x7fc),'album':_0xcb0168[_0x34d29a(0x512,0x65f)](str,_0x532780),'duration':_0x59ed86[_0x1679a5(0x736,0x5b7)]||0x0,'artwork':_0xcb0168[_0x34d29a(0x503,0x3c5)](httpsifyUrl,_0xaf5104),'qualities':_0x1ab7d3,'_src':{'huawei':{'id':_0x2a6f0d,'meta':_0x59ed86}}};}function httpsifyUrl(_0x16a7c7){var _0x4805cb={'VyCGs':function(_0x2057e6,_0x47c37f){return _0x2057e6(_0x47c37f);},'wYRgy':_0x20a47d(0x462,0x558)},_0x5d9b3d=_0x4805cb[_0x36fc36(0x4c7,0x3cb)](str,_0x16a7c7)[_0x36fc36(0x508,0x4f5)]();function _0x20a47d(_0x1a0c14,_0x4bfe15){return _0xee8139(_0x1a0c14,_0x4bfe15-0x5a1);}function _0x36fc36(_0x3eb56b,_0x2bea85){return _0xee8139(_0x3eb56b,_0x2bea85-0x36a);}return _0x5d9b3d?_0x5d9b3d[_0x20a47d(0x710,0x659)](/^http:\/\//i,_0x4805cb[_0x20a47d(0x539,0x68a)]):_0x5d9b3d;}function searchHuawei(_0xcad8e,_0x1f5360,_0x36902b){function _0x5f31c6(_0x3447ab,_0x13e40c){return _0x302b75(_0x3447ab,_0x13e40c- -0x2a1);}var _0x22a8f4={'fwOhU':function(_0x1deb9a,_0x1133c4){return _0x1deb9a(_0x1133c4);},'KZhRX':function(_0x35da27,_0x367c5d){return _0x35da27!==_0x367c5d;},'amiVQ':_0x5f31c6(0x632,0x484),'PNUbF':function(_0x4fffba,_0x994ab9){return _0x4fffba(_0x994ab9);},'QmiWM':function(_0x358a54,_0x261f6b){return _0x358a54||_0x261f6b;}};function _0x11174e(_0x1c901f,_0x459734){return _0x302b75(_0x459734,_0x1c901f- -0x6a);}return _0x22a8f4[_0x5f31c6(0xc5,0x277)](_0x22a8f4[_0x11174e(0x5ab,0x754)],_0x22a8f4[_0x5f31c6(0x26d,0x2c0)](str,_0x36902b||_0x11174e(0x6bb,0x85f)))?Promise[_0x11174e(0x6ab,0x684)]({'isEnd':!0x0,'data':[]}):huaweiSearchOnce(_0xcad8e,(Math[_0x5f31c6(0x563,0x4a3)](0x1,_0x22a8f4[_0x5f31c6(0x115,0x240)](_0x1f5360,0x1))-0x1)*HW_SEARCH_PAGE_SIZE)[_0x11174e(0x62e,0x598)](function(_0x16a718){function _0x3a3dd0(_0x494006,_0x169a47){return _0x11174e(_0x494006- -0x258,_0x169a47);}function _0x343465(_0x2953f5,_0xedafb6){return _0x11174e(_0x2953f5-0x210,_0xedafb6);}for(var _0x4f681b=[],_0x4bb3fa=0x0;_0x4bb3fa<_0x16a718[_0x343465(0x6f5,0x64a)][_0x343465(0x6d5,0x646)];_0x4bb3fa++){var _0x47e6da=_0x22a8f4[_0x343465(0x861,0x724)](mapHuaweiSongItem,_0x16a718[_0x343465(0x6f5,0x74b)][_0x4bb3fa]);_0x47e6da&&_0x4f681b[_0x343465(0x87c,0x7a1)](_0x47e6da);}return{'isEnd':!_0x16a718[_0x3a3dd0(0x41a,0x2fb)+_0x343465(0x7d6,0x8da)],'data':_0x4f681b};});}function audioMagicOf(_0x783463){function _0x9860aa(_0x2965a1,_0x46d567){return _0x302b75(_0x2965a1,_0x46d567- -0x37);}var _0x48a77d={'oIQsH':function(_0x577556,_0x26e99f){return _0x577556>=_0x26e99f;},'YkHte':function(_0x2ea0fa,_0x2b92ab){return _0x2ea0fa===_0x2b92ab;},'MWube':_0x437763(0xcc,0xf2),'MJoZO':function(_0x287b43,_0x200971){return _0x287b43>=_0x200971;},'jtxpZ':function(_0x590220,_0xf9095b){return _0x590220&_0xf9095b;},'SbsgR':_0x437763(0x8b,0x158),'eTjuS':function(_0x5caf78,_0x41b6c9){return _0x5caf78===_0x41b6c9;},'BfmYg':function(_0x1cabff,_0x2b49ab){return _0x1cabff===_0x2b49ab;}};function _0x437763(_0x59bdf8,_0x217583){return _0x302b75(_0x59bdf8,_0x217583- -0x4b5);}var _0x32b679=_0x783463[_0x437763(-0x12d,0x7a)];return _0x48a77d[_0x9860aa(0x298,0x3ed)](_0x32b679,0x4)&&0x66===_0x783463[0x0]&&0x4c===_0x783463[0x1]&&_0x48a77d[_0x437763(-0x3,-0x1)](0x61,_0x783463[0x2])&&_0x48a77d[_0x437763(-0x9d,-0x1)](0x43,_0x783463[0x3])?_0x48a77d[_0x437763(0x191,0x224)]:_0x32b679>=0x3&&0x49===_0x783463[0x0]&&0x44===_0x783463[0x1]&&0x33===_0x783463[0x2]?_0x9860aa(0x647,0x6c4):_0x48a77d[_0x9860aa(0x7e7,0x6a1)](_0x32b679,0x2)&&_0x48a77d[_0x9860aa(0x53c,0x47d)](0xff,_0x783463[0x0])&&!_0x48a77d[_0x9860aa(0x657,0x668)](0xe0,~_0x783463[0x1])?_0x48a77d[_0x9860aa(0x558,0x6a6)]:_0x48a77d[_0x437763(-0x1f,-0x91)](_0x32b679,0x4)&&_0x48a77d[_0x437763(0x2b8,0x13d)](0x4f,_0x783463[0x0])&&_0x48a77d[_0x437763(-0xc,0x13d)](0x67,_0x783463[0x1])&&0x67===_0x783463[0x2]&&0x53===_0x783463[0x3]?_0x437763(0x18f,0x179):_0x48a77d[_0x9860aa(0x844,0x6a1)](_0x32b679,0x8)&&0x66===_0x783463[0x4]&&0x74===_0x783463[0x5]&&0x79===_0x783463[0x6]&&_0x48a77d[_0x437763(0x167,0xff)](0x70,_0x783463[0x7])?_0x9860aa(0x58d,0x5a8):'';}function probeAudioHead(_0x34c8d5,_0x53110e){var _0x1845a1={'IeDgE':function(_0x4b49d4,_0x52ca7c){return _0x4b49d4>=_0x52ca7c;},'cXZMT':_0x1fd350(0x824,0x929)+_0x1fd350(0x5c5,0x688),'sQUDX':function(_0x5925ac,_0x157e47){return _0x5925ac!==_0x157e47;},'GUmAr':_0x1fd350(0x824,0x808)+_0x32bdef(-0x11,0x7a),'hmOXA':_0x32bdef(0xd2,0x25f)+_0x1fd350(0x71d,0x65d),'CZMxT':function(_0x173164,_0x26b2f7,_0x2a1f0e){return _0x173164(_0x26b2f7,_0x2a1f0e);},'bPKbL':function(_0xc7fe47,_0x55ced8){return _0xc7fe47(_0x55ced8);},'VmSpg':_0x1fd350(0x824,0x914)+_0x1fd350(0x732,0x679),'naEAL':_0x1fd350(0x81d,0x81b)+_0x32bdef(0x37,0x1fb),'ALNdQ':function(_0x562934,_0xeeb13c){return _0x562934(_0xeeb13c);},'zQHGM':_0x1fd350(0x6ba,0x569)+_0x1fd350(0x54f,0x609)},_0x5c2ca7=_0x1845a1[_0x1fd350(0x80f,0x9ce)](Number,_0x53110e)>0x0?Number(_0x53110e):0x9c4;function _0x32bdef(_0x1c44dd,_0x2c0ee6){return _0x302b75(_0x1c44dd,_0x2c0ee6- -0x4b5);}function _0x1fd350(_0x5e380b,_0x4b28fc){return _0x302b75(_0x4b28fc,_0x5e380b-0x109);}return axios[_0x32bdef(-0x16f,-0x27)](_0x34c8d5,{'timeout':_0x5c2ca7,'headers':{'Range':_0x1fd350(0x4ee,0x474)+_0x1fd350(0x5d9,0x472)},'responseType':_0x1845a1[_0x32bdef(0x2f8,0x188)],'validateStatus':function(_0x260bd3){function _0x415698(_0x2033e4,_0x6e69a2){return _0x32bdef(_0x6e69a2,_0x2033e4-0x233);}return _0x1845a1[_0x415698(0x33b,0x4fc)](_0x260bd3,0xc8)&&_0x260bd3<0x190;}})[_0x32bdef(0x11c,0x1e3)](function(_0x292681){function _0x2dec12(_0x2c05a9,_0xaaa5f){return _0x32bdef(_0x2c05a9,_0xaaa5f-0x501);}var _0xba80c=_0x292681[_0x3bfea7(0xae,0x198)]||{},_0x39abf4=new Uint8Array(_0x292681[_0x2dec12(0x5f8,0x5a7)]||[]),_0x481141=0x0,_0x3d56a6=_0xba80c[_0x1845a1[_0x3bfea7(0x341,0x313)]]||_0xba80c[_0x3bfea7(0x47a,0x434)+_0x3bfea7(0x2f,0xf4)],_0x47334e=_0x3d56a6&&String(_0x3d56a6)[_0x2dec12(0x81d,0x66d)](/\/(\d+)\s*$/);if(_0x47334e&&(_0x481141=parseInt(_0x47334e[0x1],0xa)||0x0),!_0x481141&&_0x1845a1[_0x2dec12(0x3aa,0x44d)](0xce,_0x292681[_0x3bfea7(0xa0,0x16c)])){var _0x4cdb1b=_0xba80c[_0x1845a1[_0x3bfea7(0x422,0x386)]]||_0xba80c[_0x1845a1[_0x3bfea7(0x56e,0x454)]];_0x481141=_0x1845a1[_0x2dec12(0x65b,0x5c3)](parseInt,_0x4cdb1b,0xa)||0x0;}var _0x4e2698=_0x1845a1[_0x2dec12(0x904,0x752)](String,_0xba80c[_0x1845a1[_0x2dec12(0x5f8,0x6d7)]]||_0xba80c[_0x1845a1[_0x2dec12(0x468,0x47f)]]||'');function _0x3bfea7(_0x3401c1,_0x4f8ba8){return _0x32bdef(_0x3401c1,_0x4f8ba8-0x1d5);}return{'magic':_0x1845a1[_0x3bfea7(0x25c,0x384)](audioMagicOf,_0x39abf4),'total':_0x481141,'contentType':_0x4e2698};});}function sizeMatches(_0x36c190,_0x2db72d){var _0x4344b4={'PyaAw':function(_0x334590,_0x8c74f,_0x13042f){return _0x334590(_0x8c74f,_0x13042f);},'AiBsX':function(_0x1420a7,_0x1297fa){return _0x1420a7<=_0x1297fa;},'qLvIp':function(_0x761953,_0xe61970){return _0x761953/_0xe61970;},'bOEsu':function(_0x33735b,_0x447b8f){return _0x33735b-_0x447b8f;}};function _0x21bc3f(_0x5874be,_0x4bc617){return _0xee8139(_0x5874be,_0x4bc617- -0x4d);}function _0x49ebd9(_0xcb956,_0x750ed0){return _0xee8139(_0xcb956,_0x750ed0-0x496);}var _0x42ed49=parseInt(_0x36c190,0xa)||0x0,_0x35ced7=_0x4344b4[_0x21bc3f(-0x10f,-0x107)](parseInt,_0x2db72d,0xa)||0x0;return _0x4344b4[_0x21bc3f(0x173,0x1d8)](_0x42ed49,0x0)||_0x4344b4[_0x49ebd9(0x64f,0x6bb)](_0x35ced7,0x0)||_0x4344b4[_0x49ebd9(0x685,0x6bb)](_0x4344b4[_0x49ebd9(0x1d6,0x383)](Math[_0x21bc3f(-0x165,-0x24)](_0x4344b4[_0x21bc3f(-0x9e,-0x101)](_0x42ed49,_0x35ced7)),_0x35ced7),0.05);}function resolveHuaweiOfficial(_0x5dbc07,_0x1bd8d0){function _0x3eb81c(_0x2feb9c,_0x3e115c){return _0xee8139(_0x2feb9c,_0x3e115c-0x654);}function _0x1bb592(_0x161071,_0x4c8132){return _0xee8139(_0x4c8132,_0x161071-0x4b5);}var _0x244461={'VdCkq':_0x1bb592(0x538,0x473)+_0x1bb592(0x3c3,0x388),'xbLqO':_0x3eb81c(0x5d5,0x621)+_0x3eb81c(0x6bc,0x7e7)+_0x1bb592(0x3a0,0x2bf)+_0x1bb592(0x3ae,0x32a)+_0x1bb592(0x432,0x4f4)+_0x1bb592(0x4bb,0x556),'sTcIp':function(_0x3c40f2,_0x1e4ce2){return _0x3c40f2+_0x1e4ce2;},'QhcyK':function(_0x1da0d3,_0x5f3501){return _0x1da0d3<_0x5f3501;},'VpAwa':function(_0x14d587,_0x1d5243){return _0x14d587(_0x1d5243);},'HzvKt':function(_0x43de9a,_0x2b2bf6){return _0x43de9a(_0x2b2bf6);}},_0x2664ad=_0x244461[_0x3eb81c(0x5a3,0x669)][_0x1bb592(0x616,0x5f4)]('|'),_0xfaee7b=0x0;while(!![]){switch(_0x2664ad[_0xfaee7b++]){case'0':var _0x1656ba={'QIkuf':function(_0x53cf4f,_0x38be00){return _0x53cf4f>=_0x38be00;},'WwhCJ':function(_0x1669c6,_0x3f0e0c){return _0x1669c6(_0x3f0e0c);},'DKkwM':_0x1bb592(0x585,0x5fc)+_0x3eb81c(0x799,0x5f3)+_0x1bb592(0x4b0,0x30e)+_0x3eb81c(0x8c3,0x765),'YocGU':function(_0x5e1de3,_0x4e4d89,_0x18e5c8){return _0x5e1de3(_0x4e4d89,_0x18e5c8);},'pjEkr':function(_0x5f0aff,_0x15f049){return _0x5f0aff+_0x15f049;},'UwmdX':_0x244461[_0x3eb81c(0x4b7,0x63a)],'OJUvJ':function(_0x24a9b5,_0x2f54ea){function _0x3ccaa4(_0x8be9a8,_0x2fbde2){return _0x1bb592(_0x2fbde2-0x191,_0x8be9a8);}return _0x244461[_0x3ccaa4(0x679,0x664)](_0x24a9b5,_0x2f54ea);},'XysJV':function(_0x75bccf,_0x1dc8a9){function _0x4c1d34(_0x1ea974,_0x2c1fb5){return _0x3eb81c(_0x2c1fb5,_0x1ea974- -0x5b);}return _0x244461[_0x4c1d34(0x733,0x5a2)](_0x75bccf,_0x1dc8a9);},'EmzPA':_0x3eb81c(0x95b,0x806)+_0x3eb81c(0x790,0x8a2)};continue;case'1':var _0x925234=HOST_KEY_HW_QUALITY[_0x1bd8d0];continue;case'2':var _0x191f58=_0x5dbc07&&_0x5dbc07['id']?str(_0x5dbc07['id']):'';continue;case'3':if(!_0x191f58)return Promise[_0x1bb592(0x5f9,0x4d9)](new Error(_0x3eb81c(0x711,0x6e3)+_0x3eb81c(0x60a,0x58b)+_0x3eb81c(0x913,0x7c3)+_0x3eb81c(0x746,0x6fa)));continue;case'4':var _0x53db3c=_0x5dbc07[_0x1bb592(0x695,0x725)]&&_0x5dbc07[_0x1bb592(0x695,0x6b4)][_0x3eb81c(0x600,0x696)]&&_0x5dbc07[_0x3eb81c(0x95a,0x834)][_0x1bb592(0x4f7,0x5c5)][_0x3eb81c(0x783,0x780)];continue;case'5':if(!_0x925234)return Promise[_0x1bb592(0x5f9,0x4a6)](new Error(_0x3eb81c(0x867,0x6e3)+_0x1bb592(0x3ec,0x582)+_0x3eb81c(0x773,0x5cf)+_0x3eb81c(0x6fc,0x847)+_0x1bb592(0x54f,0x52b)+_0x1bd8d0));continue;case'6':return _0x53db3c||(_0x53db3c=_0x244461[_0x1bb592(0x5d1,0x758)](hwMetaCacheGet,_0x191f58)),(_0x53db3c?Promise[_0x3eb81c(0x8d6,0x87e)](_0x53db3c):_0x244461[_0x1bb592(0x66d,0x53f)](findHuaweiMetaById,_0x5dbc07))[_0x1bb592(0x662,0x4c5)](function(_0x2d4b13){function _0x57fbc9(_0x4719a9,_0x345d67){return _0x3eb81c(_0x4719a9,_0x345d67- -0x401);}var _0x5d3c99={'SbhQS':function(_0x38b8c0,_0x31037a){function _0x2e8e48(_0x1587c8,_0x166cb8){return _0x394d(_0x166cb8- -0x194,_0x1587c8);}return _0x1656ba[_0x2e8e48(0x30b,0x26d)](_0x38b8c0,_0x31037a);},'yYumS':_0x1656ba[_0x2c46bb(0x15b,0x3f)],'lYkPz':_0x2c46bb(0x15,0x67)+_0x2c46bb(0x7c,-0xbc),'ocPSm':_0x57fbc9(0x1d7,0x1ec)+_0x2c46bb(0x20b,0x39e)+_0x57fbc9(0x39c,0x442)+_0x2c46bb(0x150,0x30b)+_0x2c46bb(0xb7,0x2)+_0x57fbc9(0x159,0x1c3),'Rfkix':_0x2c46bb(0x35f,0x2c8)+_0x57fbc9(0x413,0x4a8)+_0x57fbc9(0x2fd,0x24c)+_0x2c46bb(0x87,0xc7),'nqeVm':function(_0x302ca7,_0x1a6f59,_0x2893c9){function _0x332efc(_0x39fc3d,_0x56b63f){return _0x57fbc9(_0x56b63f,_0x39fc3d-0x18d);}return _0x1656ba[_0x332efc(0x32e,0x405)](_0x302ca7,_0x1a6f59,_0x2893c9);}};if(!_0x2d4b13)throw new Error(_0x2c46bb(0x1b3,0x23e)+_0x57fbc9(0x1bd,0x18a)+_0x2c46bb(0x280,0x243));hwMetaCachePut(_0x191f58,_0x2d4b13);var _0x29b631=_0x2d4b13[_0x2c46bb(0x26f,0x1ba)+_0x57fbc9(0x2cc,0x476)][_0x925234]||0x0;if(!_0x29b631)throw new Error(_0x1656ba[_0x2c46bb(0x217,0x1f1)](_0x1656ba[_0x2c46bb(0x36a,0x281)],_0x925234));var _0x1cefd5=_0x2d4b13[_0x57fbc9(0x50a,0x44a)+_0x57fbc9(0x51e,0x468)][_0x925234]||'';function _0x2c46bb(_0x2d6c13,_0x5dc497){return _0x3eb81c(_0x5dc497,_0x2d6c13- -0x530);}if(_0x1cefd5&&/QY[23]/i[_0x2c46bb(0x144,0x1a8)](_0x1cefd5))throw new Error(_0x1656ba[_0x57fbc9(0x202,0x308)](_0x2c46bb(0xe1,-0x40)+_0x2c46bb(0x21c,0x3cc)+_0x57fbc9(0x15a,0x1c8)+'\x20',_0x1cefd5));if(_0x1cefd5&&_0x1cefd5[_0x2c46bb(0x16a,0xb1)](_0x57fbc9(0x33d,0x3fa))<0x0&&_0x1656ba[_0x57fbc9(0x39e,0x1dc)](_0x1cefd5[_0x2c46bb(0x16a,0x99)](_0x2c46bb(0x2d2,0x396)),0x0)&&''!==_0x1cefd5)throw new Error(_0x57fbc9(0x3b8,0x2d3)+_0x57fbc9(0x1cc,0x2bc)+_0x57fbc9(0x2f2,0x369)+_0x2c46bb(0x10d,0xd9)+'\x20'+_0x1cefd5);return axios[_0x57fbc9(0x4c6,0x354)](HW_API_BASE+HW_PLAY_PATH,{'algType':'1','contentCode':_0x191f58,'contentType':'1','publicKey':'','qualityType':_0x925234},{'timeout':HUAWEI_TRY_TIMEOUT,'headers':{'Content-Type':_0x1656ba[_0x57fbc9(0x3e9,0x33d)],'User-Agent':HW_UA},'validateStatus':function(_0x2323d9){function _0x586047(_0x2af940,_0x5c59b3){return _0x57fbc9(_0x5c59b3,_0x2af940- -0x10);}return _0x1656ba[_0x586047(0x153,0x1c3)](_0x2323d9,0xc8)&&_0x2323d9<0x190;}})[_0x2c46bb(0x2d1,0x2cf)](function(_0x3f36cc){var _0x1d61d6=(_0x47e976(0x770,0x5cf)+_0x21f938(0x158,0x29b)+_0x47e976(0x53c,0x521))[_0x47e976(0x447,0x5a2)]('|'),_0x217a84=0x0;function _0x47e976(_0x4719a3,_0x4b0320){return _0x2c46bb(_0x4b0320-0x31d,_0x4719a3);}function _0x21f938(_0x52eb21,_0x10bf01){return _0x2c46bb(_0x52eb21- -0x151,_0x10bf01);}while(!![]){switch(_0x1d61d6[_0x217a84++]){case'0':if(/QY[23]/i[_0x21f938(-0xd,0x176)](_0x12f995))throw new Error(_0x21f938(-0x70,-0x1fb)+_0x47e976(0x4f9,0x539)+_0x21f938(-0x3a,-0xdf)+_0x21f938(-0x112,-0x1e4)+_0x12f995);continue;case'1':var _0x12f995=_0x5d3c99[_0x21f938(-0xde,-0x180)](str,_0x3f10a2[_0x47e976(0x5be,0x57f)])[_0x21f938(0x139,0x90)+_0x21f938(0x5e,0x1e6)]();continue;case'2':var _0x3f10a2=_0x3f36cc[_0x47e976(0x50f,0x4b1)]||{},_0x552494=_0x3f10a2[_0x47e976(0x5d3,0x4a4)]||{};continue;case'3':if(!/^https?:\/\//i[_0x21f938(-0xd,0xe5)](_0x3b8e12))throw new Error(_0x47e976(0x4eb,0x511)+_0x47e976(0x75a,0x5bf)+_0x47e976(0x675,0x68e));continue;case'4':var _0x18c97d={'nsaas':_0x5d3c99[_0x47e976(0x366,0x33c)],'CYPep':_0x5d3c99[_0x47e976(0x593,0x57d)]};continue;case'5':if(_0x552494[_0x21f938(-0xc,-0xd2)+'de']&&_0x47e976(0x2bc,0x448)!==_0x552494[_0x21f938(-0xc,-0xd5)+'de'])throw new Error(_0x47e976(0x462,0x511)+_0x47e976(0x40e,0x4c5)+_0x21f938(-0x13e,-0x37)+_0x552494[_0x47e976(0x530,0x462)+'de']);continue;case'6':if(_0x3f10a2[_0x47e976(0x53b,0x43f)+'y']||_0x3f10a2['iv'])throw new Error(_0x5d3c99[_0x21f938(0x97,0x36)]);continue;case'7':var _0x3b8e12=_0x5d3c99[_0x47e976(0x4d9,0x390)](str,_0x3f10a2[_0x21f938(0xb1,-0xec)]);continue;case'8':if(!_0x5d3c99[_0x21f938(-0xde,-0x27a)](isAllowedMediaUrl,_0x3b8e12))throw new Error(_0x5d3c99[_0x47e976(0x3d4,0x4bc)]);continue;case'9':return _0x5d3c99[_0x21f938(0x172,0x2c2)](probeAudioHead,_0x3b8e12,HUAWEI_TRY_TIMEOUT)[_0x21f938(0x180,0x32f)](function(_0x5ec9e5){if(!_0x5ec9e5[_0x534480(0x52b,0x67a)])throw new Error(_0x18c97d[_0x24ec9d(0x620,0x549)]);if(!sizeMatches(_0x5ec9e5[_0x24ec9d(0x5f0,0x7ab)],_0x29b631))throw new Error(_0x534480(0x424,0x512)+_0x24ec9d(0x67d,0x56c)+_0x534480(0x2d5,0x170)+_0x24ec9d(0x463,0x590)+_0x5ec9e5[_0x534480(0x4b1,0x2f8)]+(_0x534480(0x2fc,0x2d5)+'\x20')+_0x29b631);function _0x24ec9d(_0x4dc077,_0x280a91){return _0x21f938(_0x280a91-0x674,_0x4dc077);}function _0x534480(_0x5c25c1,_0x7970f5){return _0x21f938(_0x5c25c1-0x37a,_0x7970f5);}return{'url':_0x3b8e12,'actualQuality':_0x1bd8d0,'channel':_0x18c97d[_0x24ec9d(0x898,0x774)],'magic':_0x5ec9e5[_0x24ec9d(0x66b,0x825)],'size':_0x5ec9e5[_0x534480(0x4b1,0x34b)]};});}break;}});});}break;}}function findHuaweiMetaById(_0x115b65){var _0x512196={'hiaAr':function(_0x284c30,_0x5205ee){return _0x284c30(_0x5205ee);},'LqMpp':function(_0x4655bf,_0x4c83a9){return _0x4655bf(_0x4c83a9);},'VxOXF':function(_0x46edaf,_0x5835f2){return _0x46edaf<_0x5835f2;},'RaDYx':function(_0x1fffc7,_0x53d64f,_0x233be1){return _0x1fffc7(_0x53d64f,_0x233be1);},'cHBGG':function(_0x73bf75,_0x47e9b6){return _0x73bf75+_0x47e9b6;},'sKBzK':function(_0x34c6ca,_0x2723e4){return _0x34c6ca+_0x2723e4;}},_0x162a87=(_0x3fe936(0x76d,0x681)+'4')[_0x3fe936(0x701,0x554)]('|');function _0x3fe936(_0x1b4c62,_0x53e9a2){return _0xee8139(_0x53e9a2,_0x1b4c62-0x5a0);}var _0x20c80b=0x0;function _0x4fab39(_0x34b34c,_0x15b79f){return _0xee8139(_0x15b79f,_0x34b34c-0x26e);}while(!![]){switch(_0x162a87[_0x20c80b++]){case'0':var _0x2cf287=_0x115b65&&_0x115b65[_0x3fe936(0x4fc,0x3b4)]?str(_0x115b65[_0x3fe936(0x4fc,0x433)]):'';continue;case'1':var _0x1e8c47=_0x115b65&&(_0x115b65[_0x4fab39(0x26d,0xa7)]||_0x115b65[_0x4fab39(0x3cd,0x298)])?str(_0x115b65[_0x3fe936(0x59f,0x548)]||_0x115b65[_0x3fe936(0x6ff,0x843)]):'';continue;case'2':var _0x5302be={'FXtUg':function(_0xf0a44f,_0x108c9f){return _0xf0a44f===_0x108c9f;},'RorAq':function(_0x1580e5,_0x473a47){function _0x4d1003(_0x545517,_0x3c03e8){return _0x3fe936(_0x3c03e8- -0x1fc,_0x545517);}return _0x512196[_0x4d1003(0x2a0,0x2bd)](_0x1580e5,_0x473a47);},'atoMb':function(_0x5e7d6e,_0x4269c1){function _0x5738bb(_0x734ead,_0x2ed0ca){return _0x4fab39(_0x734ead-0x384,_0x2ed0ca);}return _0x512196[_0x5738bb(0x827,0x7b5)](_0x5e7d6e,_0x4269c1);},'nwODB':function(_0x5cfcdc,_0x1fa032){function _0x9c14a1(_0x3b9512,_0x11a14b){return _0x3fe936(_0x11a14b- -0x110,_0x3b9512);}return _0x512196[_0x9c14a1(0x49c,0x59c)](_0x5cfcdc,_0x1fa032);}};continue;case'3':if(!_0x1e8c47)return Promise[_0x3fe936(0x7ca,0x6ab)](null);continue;case'4':return _0x512196[_0x3fe936(0x52e,0x5ec)](huaweiSearchOnce,_0x2cf287?_0x512196[_0x3fe936(0x805,0x6b0)](_0x512196[_0x4fab39(0x2ea,0x230)](_0x1e8c47,'\x20'),_0x2cf287):_0x1e8c47,0x0)[_0x3fe936(0x74d,0x830)](function(_0x57202b){function _0x501afd(_0x4c04f9,_0x5eb0b9){return _0x4fab39(_0x5eb0b9- -0x1ed,_0x4c04f9);}for(var _0x40e85c=0x0;_0x40e85c<_0x57202b[_0x501afd(0x1a,0xe5)][_0x501afd(0x12e,0xc5)];_0x40e85c++){var _0x4d93f0=_0x57202b[_0x501afd(0x1b9,0xe5)][_0x40e85c]||{};if(_0x5302be[_0x5e20ac(0x651,0x6c6)](_0x5302be[_0x5e20ac(0x5d6,0x6f8)](str,_0x4d93f0[_0x501afd(-0x13,0xb7)+'D']),str(_0x115b65['id']))){var _0x159b0b=_0x5302be[_0x501afd(0xee,0x202)](parseContentExInfo,_0x4d93f0[_0x501afd(0x53,0x133)+_0x5e20ac(0x577,0x4e5)]);return _0x159b0b&&(_0x159b0b[_0x501afd(0xe7,0x128)+_0x5e20ac(0x4e6,0x490)]=str(_0x4d93f0[_0x5e20ac(0x649,0x4b1)+_0x5e20ac(0x4e6,0x3c4)])),_0x159b0b;}}for(var _0x1489bd=0x0;_0x5302be[_0x5e20ac(0x7a1,0x80c)](_0x1489bd,_0x57202b[_0x501afd(0x250,0xe5)][_0x5e20ac(0x5e6,0x446)]);_0x1489bd++){var _0x46a9d4=mapHuaweiSongItem(_0x57202b[_0x5e20ac(0x606,0x474)][_0x1489bd]);if(_0x46a9d4){if(kuwoSameSongCheck({'title':_0x115b65[_0x501afd(0x1ec,0x80)]||_0x115b65[_0x5e20ac(0x701,0x5d0)],'artist':_0x115b65[_0x501afd(0x6,-0x23)],'duration':_0x115b65[_0x5e20ac(0x783,0x825)]},{'name':_0x46a9d4[_0x5e20ac(0x5a1,0x6bd)],'artist':_0x46a9d4[_0x501afd(0x5f,-0x23)],'duration':_0x46a9d4[_0x5e20ac(0x783,0x7ad)]})[_0x501afd(0x388,0x219)]){var _0x11afff=_0x57202b[_0x501afd(0x223,0xe5)][_0x1489bd],_0x5cdae7=parseContentExInfo(_0x11afff[_0x501afd(0x182,0x133)+_0x501afd(0x4c,0x56)]);return _0x5cdae7&&(_0x5cdae7[_0x5e20ac(0x649,0x4d1)+_0x501afd(-0xea,-0x3b)]=str(_0x11afff[_0x501afd(0x272,0x128)+_0x5e20ac(0x4e6,0x58f)])),_0x5cdae7;}}}function _0x5e20ac(_0x27a892,_0x16c24f){return _0x4fab39(_0x27a892-0x334,_0x16c24f);}return null;})[_0x3fe936(0x66d,0x7a1)](function(){return null;});}break;}}var MEDIA_URL_HTTPS_HOST_ALLOWLIST=[/(^|\.)kuwo\.cn$/i,/(^|\.)dbankcloud\.cn$/i,/(^|\.)dbankcdn\.cn$/i,/(^|\.)tingmall\.com$/i,/(^|\.)hicloud\.com$/i,/(^|\.)huawei\.com$/i],MEDIA_URL_HTTP_HOST_ALLOWLIST=[/(^|\.)kuwo\.cn$/i];function isAllowedMediaUrl(_0x227725){var _0x539807={'PjePA':function(_0x41146b,_0x507124){return _0x41146b(_0x507124);},'TNuvb':function(_0x1fc38d,_0x4797bf){return _0x1fc38d<_0x4797bf;}},_0x34f70f=(_0x23d784(0x340,0x315)+_0x23d784(0x4b0,0x632))[_0x28459b(0x5ad,0x616)]('|');function _0x28459b(_0x5f3c5f,_0xed17fd){return _0xee8139(_0x5f3c5f,_0xed17fd-0x4b5);}function _0x23d784(_0xfa9b36,_0x29b2b5){return _0xee8139(_0x29b2b5,_0xfa9b36-0x33d);}var _0x107e59=0x0;while(!![]){switch(_0x34f70f[_0x107e59++]){case'0':var _0x292922=/^https?:\/\/([^\/?#@\s]+)/i[_0x28459b(0x783,0x71c)](_0x539d12);continue;case'1':return!0x1;case'2':if(!/^https?:\/\//i[_0x28459b(0x574,0x4d5)](_0x539d12))return!0x1;continue;case'3':var _0x539d12=_0x539807[_0x28459b(0x5ef,0x66f)](String,_0x227725||'')[_0x23d784(0x4c8,0x34a)]();continue;case'4':if(!_0x292922)return!0x1;continue;case'5':for(var _0x3d9cb7=_0x292922[0x1][_0x28459b(0x557,0x528)+_0x23d784(0x3c8,0x38d)]()[_0x28459b(0x5be,0x616)](':')[0x0][_0x28459b(0x4f4,0x616)]('@')[_0x23d784(0x32d,0x1fc)](),_0x2114d2=/^https:\/\//i[_0x28459b(0x501,0x4d5)](_0x539d12)?MEDIA_URL_HTTPS_HOST_ALLOWLIST:MEDIA_URL_HTTP_HOST_ALLOWLIST,_0x440a2b=0x0;_0x539807[_0x23d784(0x42a,0x2da)](_0x440a2b,_0x2114d2[_0x23d784(0x381,0x2cf)]);_0x440a2b++)if(_0x2114d2[_0x440a2b][_0x28459b(0x46c,0x4d5)](_0x3d9cb7))return!0x0;continue;}break;}}function bt64(_0x516903,_0x129d3a,_0x1672c2){var _0x3bf9f0={'QeSmf':function(_0xd6f6cf,_0x5326f4){return _0xd6f6cf>=_0x5326f4;},'LAUoB':function(_0x5d93b0,_0x8049e3){return _0x5d93b0<_0x8049e3;},'InMEK':function(_0x45a4b4,_0x42a204){return _0x45a4b4&_0x42a204;},'kKEiJ':function(_0x1414dc,_0x3d6a7f){return _0x1414dc-_0x3d6a7f;},'JUeGZ':function(_0x19c1e2,_0x407c46){return _0x19c1e2<_0x407c46;},'rrtyX':function(_0x24a9d4,_0xe6f404){return _0x24a9d4|_0xe6f404;}};for(var _0x13a2e4=0x0,_0x59115c=0x0,_0x43a923=0x0;_0x43a923<_0x516903[_0x4fd70b(0x1e6,0x182)];_0x43a923++){var _0x13f91d=_0x516903[_0x43a923];if(_0x3bf9f0[_0x446454(0x1c,0xfe)](_0x13f91d,0x0))(_0x3bf9f0[_0x446454(-0x1d8,-0xa1)](_0x13f91d,0x20)?_0x129d3a>>>_0x13f91d&0x1:_0x3bf9f0[_0x4fd70b(0x29c,0x159)](_0x1672c2>>>_0x3bf9f0[_0x446454(-0x1a,-0x1e)](_0x13f91d,0x20),0x1))&&(_0x3bf9f0[_0x446454(0x180,0x265)](_0x43a923,0x20)?_0x13a2e4|=0x1<<_0x43a923:_0x59115c|=0x1<<_0x3bf9f0[_0x4fd70b(0x263,0x40a)](_0x43a923,0x20));}function _0x446454(_0x480d46,_0x1c4098){return _0xee8139(_0x1c4098,_0x480d46- -0xdb);}function _0x4fd70b(_0x2336e1,_0x44be84){return _0xee8139(_0x44be84,_0x2336e1-0x1a2);}return[_0x3bf9f0[_0x4fd70b(0x260,0x171)](0x0,_0x13a2e4),0x0|_0x59115c];}var KW_ARRAYLS=[0x1,0x1,0x2,0x2,0x2,0x2,0x2,0x2,0x1,0x2,0x2,0x2,0x2,0x2,0x2,0x1],KW_ARRAYLSMASK=[0x0,0x100001,0x300003],KW_ARRAYE=[0x1f,0x0,0x1,0x2,0x3,0x4,-0x1,-0x1,0x3,0x4,0x5,0x6,0x7,0x8,-0x1,-0x1,0x7,0x8,0x9,0xa,0xb,0xc,-0x1,-0x1,0xb,0xc,0xd,0xe,0xf,0x10,-0x1,-0x1,0xf,0x10,0x11,0x12,0x13,0x14,-0x1,-0x1,0x13,0x14,0x15,0x16,0x17,0x18,-0x1,-0x1,0x17,0x18,0x19,0x1a,0x1b,0x1c,-0x1,-0x1,0x1b,0x1c,0x1d,0x1e,0x1f,0x1e,-0x1,-0x1],KW_ARRAYIP1=[0x27,0x7,0x2f,0xf,0x37,0x17,0x3f,0x1f,0x26,0x6,0x2e,0xe,0x36,0x16,0x3e,0x1e,0x25,0x5,0x2d,0xd,0x35,0x15,0x3d,0x1d,0x24,0x4,0x2c,0xc,0x34,0x14,0x3c,0x1c,0x23,0x3,0x2b,0xb,0x33,0x13,0x3b,0x1b,0x22,0x2,0x2a,0xa,0x32,0x12,0x3a,0x1a,0x21,0x1,0x29,0x9,0x31,0x11,0x39,0x19,0x20,0x0,0x28,0x8,0x30,0x10,0x38,0x18],KW_ARRAYIP2=[0x39,0x31,0x29,0x21,0x19,0x11,0x9,0x1,0x3b,0x33,0x2b,0x23,0x1b,0x13,0xb,0x3,0x3d,0x35,0x2d,0x25,0x1d,0x15,0xd,0x5,0x3f,0x37,0x2f,0x27,0x1f,0x17,0xf,0x7,0x38,0x30,0x28,0x20,0x18,0x10,0x8,0x0,0x3a,0x32,0x2a,0x22,0x1a,0x12,0xa,0x2,0x3c,0x34,0x2c,0x24,0x1c,0x14,0xc,0x4,0x3e,0x36,0x2e,0x26,0x1e,0x16,0xe,0x6],KW_ARRAYP=[0xf,0x6,0x13,0x14,0x1c,0xb,0x1b,0x10,0x0,0xe,0x16,0x19,0x4,0x11,0x1e,0x9,0x1,0x7,0x17,0xd,0x1f,0x1a,0x2,0x8,0x12,0xc,0x1d,0x5,0x15,0xa,0x3,0x18],KW_ARRAYPC1=[0x38,0x30,0x28,0x20,0x18,0x10,0x8,0x0,0x39,0x31,0x29,0x21,0x19,0x11,0x9,0x1,0x3a,0x32,0x2a,0x22,0x1a,0x12,0xa,0x2,0x3b,0x33,0x2b,0x23,0x3e,0x36,0x2e,0x26,0x1e,0x16,0xe,0x6,0x3d,0x35,0x2d,0x25,0x1d,0x15,0xd,0x5,0x3c,0x34,0x2c,0x24,0x1c,0x14,0xc,0x4,0x1b,0x13,0xb,0x3],KW_ARRAYPC2=[0xd,0x10,0xa,0x17,0x0,0x4,-0x1,-0x1,0x2,0x1b,0xe,0x5,0x14,0x9,-0x1,-0x1,0x16,0x12,0xb,0x3,0x19,0x7,-0x1,-0x1,0xf,0x6,0x1a,0x13,0xc,0x1,-0x1,-0x1,0x28,0x33,0x1e,0x24,0x2e,0x36,-0x1,-0x1,0x1d,0x27,0x32,0x2c,0x20,0x2f,-0x1,-0x1,0x2b,0x30,0x26,0x37,0x21,0x34,-0x1,-0x1,0x2d,0x29,0x31,0x23,0x1c,0x1f,-0x1,-0x1],KW_SBOX=[[0xe,0x4,0x3,0xf,0x2,0xd,0x5,0x3,0xd,0xe,0x6,0x9,0xb,0x2,0x0,0x5,0x4,0x1,0xa,0xc,0xf,0x6,0x9,0xa,0x1,0x8,0xc,0x7,0x8,0xb,0x7,0x0,0x0,0xf,0xa,0x5,0xe,0x4,0x9,0xa,0x7,0x8,0xc,0x3,0xd,0x1,0x3,0x6,0xf,0xc,0x6,0xb,0x2,0x9,0x5,0x0,0x4,0x2,0xb,0xe,0x1,0x7,0x8,0xd],[0xf,0x0,0x9,0x5,0x6,0xa,0xc,0x9,0x8,0x7,0x2,0xc,0x3,0xd,0x5,0x2,0x1,0xe,0x7,0x8,0xb,0x4,0x0,0x3,0xe,0xb,0xd,0x6,0x4,0x1,0xa,0xf,0x3,0xd,0xc,0xb,0xf,0x3,0x6,0x0,0x4,0xa,0x1,0x7,0x8,0x4,0xb,0xe,0xd,0x8,0x0,0x6,0x2,0xf,0x9,0x5,0x7,0x1,0xa,0xc,0xe,0x2,0x5,0x9],[0xa,0xd,0x1,0xb,0x6,0x8,0xb,0x5,0x9,0x4,0xc,0x2,0xf,0x3,0x2,0xe,0x0,0x6,0xd,0x1,0x3,0xf,0x4,0xa,0xe,0x9,0x7,0xc,0x5,0x0,0x8,0x7,0xd,0x1,0x2,0x4,0x3,0x6,0xc,0xb,0x0,0xd,0x5,0xe,0x6,0x8,0xf,0x2,0x7,0xa,0x8,0xf,0x4,0x9,0xb,0x5,0x9,0x0,0xe,0x3,0xa,0x7,0x1,0xc],[0x7,0xa,0x1,0xf,0x0,0xc,0xb,0x5,0xe,0x9,0x8,0x3,0x9,0x7,0x4,0x8,0xd,0x6,0x2,0x1,0x6,0xb,0xc,0x2,0x3,0x0,0x5,0xe,0xa,0xd,0xf,0x4,0xd,0x3,0x4,0x9,0x6,0xa,0x1,0xc,0xb,0x0,0x2,0x5,0x0,0xd,0xe,0x2,0x8,0xf,0x7,0x4,0xf,0x1,0xa,0x7,0x5,0x6,0xc,0xb,0x3,0x8,0x9,0xe],[0x2,0x4,0x8,0xf,0x7,0xa,0xd,0x6,0x4,0x1,0x3,0xc,0xb,0x7,0xe,0x0,0xc,0x2,0x5,0x9,0xa,0xd,0x0,0x3,0x1,0xb,0xf,0x5,0x6,0x8,0x9,0xe,0xe,0xb,0x5,0x6,0x4,0x1,0x3,0xa,0x2,0xc,0xf,0x0,0xd,0x2,0x8,0x5,0xb,0x8,0x0,0xf,0x7,0xe,0x9,0x4,0xc,0x7,0xa,0x9,0x1,0xd,0x6,0x3],[0xc,0x9,0x0,0x7,0x9,0x2,0xe,0x1,0xa,0xf,0x3,0x4,0x6,0xc,0x5,0xb,0x1,0xe,0xd,0x0,0x2,0x8,0x7,0xd,0xf,0x5,0x4,0xa,0x8,0x3,0xb,0x6,0xa,0x4,0x6,0xb,0x7,0x9,0x0,0x6,0x4,0x2,0xd,0x1,0x9,0xf,0x3,0x8,0xf,0x3,0x1,0xe,0xc,0x5,0xb,0x0,0x2,0xc,0xe,0x7,0x5,0xa,0x8,0xd],[0x4,0x1,0x3,0xa,0xf,0xc,0x5,0x0,0x2,0xb,0x9,0x6,0x8,0x7,0x6,0x9,0xb,0x4,0xc,0xf,0x0,0x3,0xa,0x5,0xe,0xd,0x7,0x8,0xd,0xe,0x1,0x2,0xd,0x6,0xe,0x9,0x4,0x1,0x2,0xe,0xb,0xd,0x5,0x0,0x1,0xa,0x8,0x3,0x0,0xb,0x3,0x5,0x9,0x4,0xf,0x2,0x7,0x8,0xc,0xf,0xa,0x7,0x6,0xc],[0xd,0x7,0xa,0x0,0x6,0x9,0x5,0xf,0x8,0x4,0x3,0xa,0xb,0xe,0xc,0x5,0x2,0xb,0x9,0x6,0xf,0xc,0x0,0x3,0x4,0x1,0xe,0xd,0x1,0x2,0x7,0x8,0x1,0x2,0xc,0xf,0xa,0x4,0x0,0x3,0xd,0xe,0x6,0x9,0x7,0x8,0x9,0x6,0xf,0x1,0x5,0xc,0x3,0xa,0xe,0x5,0x8,0x7,0xb,0x0,0x4,0xd,0x2,0xb]];function kwDesBlock(_0x54d88a,_0x405ada,_0x4c3da5){var _0x494fbd={'CXghT':function(_0x154660,_0x1fc610,_0x2a06bd,_0x27c890){return _0x154660(_0x1fc610,_0x2a06bd,_0x27c890);},'oAGqk':function(_0x3cda7a,_0x4651a4){return _0x3cda7a<_0x4651a4;},'wepax':function(_0x484e8b,_0x4a4215){return _0x484e8b^_0x4a4215;},'xiidU':function(_0xd6de59,_0xe75597){return _0xd6de59^_0xe75597;},'YMYxC':function(_0x118ef1,_0x15c08a){return _0x118ef1>=_0x15c08a;},'MAwdy':function(_0x5cc59e,_0x1a5f8e){return _0x5cc59e<_0x1a5f8e;},'sJAhu':function(_0x41abe5,_0x46360c){return _0x41abe5>>>_0x46360c;},'VtCRE':function(_0x215846,_0x38c6c6){return _0x215846<<_0x38c6c6;},'eWJzk':function(_0x14da1d,_0x4ce09f){return _0x14da1d(_0x4ce09f);}};function _0x1d84b0(_0x18be5c,_0x20afa2){return _0xee8139(_0x18be5c,_0x20afa2-0x375);}function _0x4c7893(_0x51cdde,_0x2617f8){return _0xee8139(_0x2617f8,_0x51cdde-0x20b);}for(var _0x238f1e=_0x494fbd[_0x4c7893(0x17a,0x2bf)](bt64,KW_ARRAYIP2,_0x405ada,_0x4c3da5),_0x254763=_0x238f1e[0x0],_0x4dd9de=_0x238f1e[0x1],_0xe0fa35=0x0;_0x494fbd[_0x4c7893(0x35c,0x503)](_0xe0fa35,0x10);_0xe0fa35++){for(var _0x1cb1b0=_0x494fbd[_0x4c7893(0x17a,0x228)](bt64,KW_ARRAYE,_0x4dd9de,0x0),_0x2182c2=_0x494fbd[_0x4c7893(0x3a2,0x2be)](_0x1cb1b0[0x0],_0x54d88a[_0xe0fa35][0x0]),_0x4c6e69=_0x494fbd[_0x1d84b0(0x3c2,0x534)](_0x1cb1b0[0x1],_0x54d88a[_0xe0fa35][0x1]),_0x46495e=0x0,_0x534f0d=0x7;_0x494fbd[_0x1d84b0(0x50e,0x538)](_0x534f0d,0x0);_0x534f0d--){var _0x1c8cdc;_0x1c8cdc=_0x494fbd[_0x1d84b0(0x539,0x544)](_0x534f0d,0x4)?_0x2182c2>>>0x8*_0x534f0d&0xff:_0x494fbd[_0x4c7893(0x28a,0x440)](_0x4c6e69,0x8*(_0x534f0d-0x4))&0xff,_0x46495e=(_0x494fbd[_0x1d84b0(0x1fe,0x37a)](_0x46495e,0x4)|KW_SBOX[_0x534f0d][_0x1c8cdc])>>>0x0;}var _0x7d1188=_0x494fbd[_0x1d84b0(0x507,0x4d5)](u32,_0x254763^bt64(KW_ARRAYP,_0x46495e,0x0)[0x0]);_0x254763=_0x4dd9de,_0x4dd9de=_0x7d1188;}var _0xd550bc=_0x254763;return bt64(KW_ARRAYIP1,_0x254763=_0x4dd9de,_0x4dd9de=_0xd550bc);}var KW_SUBKEY_CACHE={};function kwSubkeys(_0x5bb8f6){var _0x3dd29e={'GJUSj':function(_0x3e3841,_0x57eb52){return _0x3e3841<_0x57eb52;},'vKLdC':function(_0x1a4d6f,_0x5e9b04){return _0x1a4d6f<<_0x5e9b04;},'tgIfL':function(_0x470e46,_0x1f2edc){return _0x470e46-_0x1f2edc;},'iRLTI':function(_0x2f3315,_0x170fc6){return _0x2f3315|_0x170fc6;},'fkNPo':function(_0x4558f7,_0x2a2183){return _0x4558f7&_0x2a2183;},'dTftn':function(_0xcc5ca4,_0xacf043){return _0xcc5ca4-_0xacf043;},'PUKla':function(_0x2d1c68,_0x91f7da){return _0x2d1c68|_0x91f7da;},'xzlQg':function(_0x18bf3d,_0x31c5df){return _0x18bf3d-_0x31c5df;}};if(KW_SUBKEY_CACHE[_0x5bb8f6])return KW_SUBKEY_CACHE[_0x5bb8f6];for(var _0x12f56c=0x0,_0x16b5d2=0x0,_0x85b76e=0x0;_0x85b76e<0x8;_0x85b76e++){var _0x34a2f0=0xff&_0x5bb8f6[_0x4f5930(0x594,0x3db)+'At'](_0x85b76e);_0x3dd29e[_0x5caa27(0x34,0x19c)](_0x85b76e,0x4)?_0x12f56c|=_0x3dd29e[_0x5caa27(0x78,0x227)](_0x34a2f0,0x8*_0x85b76e):_0x16b5d2|=_0x3dd29e[_0x5caa27(0x78,0x78)](_0x34a2f0,0x8*_0x3dd29e[_0x5caa27(-0x9,0x9b)](_0x85b76e,0x4));}for(var _0x42ea2f=bt64(KW_ARRAYPC1,_0x12f56c,_0x16b5d2),_0x53ebac=[],_0x1fdae7=0x0;_0x3dd29e[_0x4f5930(0x2a2,0x2fa)](_0x1fdae7,0x10);_0x1fdae7++){var _0x5d6487=KW_ARRAYLS[_0x1fdae7],_0x29fcd0=KW_ARRAYLSMASK[_0x5d6487],_0x5c86aa=_0x42ea2f[0x0]&_0x29fcd0,_0x7b5bed=_0x3dd29e[_0x4f5930(0x41a,0x37d)](_0x3dd29e[_0x4f5930(0x3cc,0x3e4)](_0x42ea2f[0x0],~_0x29fcd0),0x0),_0x52bbd3=_0x42ea2f[0x1],_0x183339=_0x3dd29e[_0x4f5930(0x303,0x33f)](0x1c,_0x5d6487),_0x26bf21=_0x3dd29e[_0x5caa27(0x15d,0xbf)](_0x3dd29e[_0x5caa27(0x78,0x189)](_0x5c86aa,_0x183339),_0x3dd29e[_0x4f5930(0x287,0x423)](_0x7b5bed>>>_0x5d6487,_0x52bbd3<<0x20-_0x5d6487))|0x0,_0x2fb8a9=_0x3dd29e[_0x4f5930(0x4e4,0x423)](_0x3dd29e[_0x5caa27(0x15d,-0x42)](_0x5c86aa>>>_0x3dd29e[_0x5caa27(-0x1,0x13)](0x20,_0x183339),_0x52bbd3>>>_0x5d6487),0x0);_0x53ebac[_0x5caa27(0x18a,-0x30)](bt64(KW_ARRAYPC2,_0x26bf21,_0x2fb8a9)),_0x42ea2f=[_0x26bf21,_0x2fb8a9];}function _0x4f5930(_0x5685b5,_0x550f1f){return _0x302b75(_0x5685b5,_0x550f1f- -0x286);}function _0x5caa27(_0x232f7f,_0x180e26){return _0x302b75(_0x180e26,_0x232f7f- -0x54c);}return KW_SUBKEY_CACHE[_0x5bb8f6]=_0x53ebac,_0x53ebac;}function kwDesEncryptBytes(_0x33d86a,_0x46704e){var _0x58a943={'yjbKY':function(_0x44252c,_0xfbbbef){return _0x44252c/_0xfbbbef;},'NoSeN':function(_0x296666,_0x9bfece){return _0x296666<_0x9bfece;},'hqPui':function(_0xef8066,_0xc04641){return _0xef8066*_0xc04641;},'FyWpj':function(_0x2a4403,_0x54003c){return _0x2a4403<_0x54003c;},'dXMhQ':function(_0x54b749,_0x3851fe){return _0x54b749&_0x3851fe;},'yadRb':function(_0x3f2f4d,_0x328db7){return _0x3f2f4d*_0x328db7;},'jHQYF':function(_0xa2931,_0x3aa2cc){return _0xa2931<<_0x3aa2cc;},'JxMtd':function(_0x21e3b2,_0x42388d){return _0x21e3b2*_0x42388d;},'oukJB':function(_0x36c7a4,_0x71b109){return _0x36c7a4-_0x71b109;},'PxjNA':function(_0x2b1fd9,_0xe1b9a0,_0xc84700,_0x2e726b){return _0x2b1fd9(_0xe1b9a0,_0xc84700,_0x2e726b);},'bWaLn':function(_0x4effc0,_0x4003fd){return _0x4effc0|_0x4003fd;},'ldKXF':function(_0x39a125,_0xc145fa){return _0x39a125&_0xc145fa;},'OQQwE':function(_0x1b910e,_0x6abd48){return _0x1b910e>>>_0x6abd48;},'kCLOy':function(_0x54837a,_0x11eab6){return _0x54837a&_0x11eab6;},'nNUHj':function(_0x42bedf,_0x1286aa){return _0x42bedf>>>_0x1286aa;},'cwFcE':function(_0x5065ac,_0x36ea2c){return _0x5065ac>>>_0x36ea2c;}};for(var _0x105ab7=kwSubkeys(_0x46704e),_0x219d4d=Math[_0x589d20(0x476,0x3d5)](_0x58a943[_0x589d20(0x2f9,0x25d)](_0x33d86a[_0x5d5b7d(0x675,0x7c3)],0x8)),_0x6a53e7=[],_0x2ecd9d=[],_0x34a79f=0x0;_0x58a943[_0x5d5b7d(0x734,0x8ef)](_0x34a79f,_0x219d4d);_0x34a79f++){for(var _0x55016f=0x0,_0x43218a=0x0,_0x13b156=0x0;_0x58a943[_0x5d5b7d(0x734,0x8ef)](_0x13b156,0x8);_0x13b156++){var _0x6e0f28=0xff&_0x33d86a[0x8*_0x34a79f+_0x13b156];_0x13b156<0x4?_0x55016f|=_0x6e0f28<<_0x58a943[_0x589d20(0x5c9,0x411)](0x8,_0x13b156):_0x43218a|=_0x6e0f28<<_0x58a943[_0x589d20(0x5c9,0x5a2)](0x8,_0x13b156-0x4);}_0x2ecd9d[_0x5d5b7d(0x81c,0x896)](kwDesBlock(_0x105ab7,0x0|_0x55016f,0x0|_0x43218a));}for(var _0xa3489d=_0x33d86a[_0x589d20(0x417,0x5ce)]%0x8,_0x1e3293=0x0,_0x1f4ebb=0x0,_0x3db389=0x0;_0x58a943[_0x589d20(0x309,0x224)](_0x3db389,_0xa3489d);_0x3db389++){var _0x3f1dce=_0x58a943[_0x589d20(0x467,0x400)](0xff,_0x33d86a[_0x58a943[_0x589d20(0x33a,0x493)](0x8,_0x219d4d)+_0x3db389]);_0x3db389<0x4?_0x1e3293|=_0x58a943[_0x5d5b7d(0x737,0x775)](_0x3f1dce,_0x58a943[_0x589d20(0x5bd,0x5a1)](0x8,_0x3db389)):_0x1f4ebb|=_0x3f1dce<<_0x58a943[_0x5d5b7d(0x81b,0x93d)](0x8,_0x58a943[_0x5d5b7d(0x658,0x7d6)](_0x3db389,0x4));}function _0x5d5b7d(_0x25d9c7,_0x286f84){return _0xee8139(_0x286f84,_0x25d9c7-0x631);}_0x2ecd9d[_0x589d20(0x5be,0x4c4)](_0x58a943[_0x5d5b7d(0x887,0x9c9)](kwDesBlock,_0x105ab7,_0x58a943[_0x589d20(0x2f2,0x439)](0x0,_0x1e3293),_0x58a943[_0x589d20(0x2f2,0x35c)](0x0,_0x1f4ebb)));for(var _0x45fd96=0x0;_0x45fd96<_0x2ecd9d[_0x589d20(0x417,0x268)];_0x45fd96++)_0x6a53e7[_0x5d5b7d(0x81c,0x89e)](0xff&_0x2ecd9d[_0x45fd96][0x0],_0x2ecd9d[_0x45fd96][0x0]>>>0x8&0xff,_0x58a943[_0x5d5b7d(0x6d6,0x811)](_0x2ecd9d[_0x45fd96][0x0]>>>0x10,0xff),_0x58a943[_0x589d20(0x5e2,0x4ad)](_0x2ecd9d[_0x45fd96][0x0],0x18)&0xff),_0x6a53e7[_0x5d5b7d(0x81c,0x85e)](0xff&_0x2ecd9d[_0x45fd96][0x1],_0x58a943[_0x589d20(0x2ea,0x377)](_0x58a943[_0x5d5b7d(0x816,0x765)](_0x2ecd9d[_0x45fd96][0x1],0x8),0xff),_0x2ecd9d[_0x45fd96][0x1]>>>0x10&0xff,_0x58a943[_0x589d20(0x5a6,0x740)](_0x2ecd9d[_0x45fd96][0x1],0x18)&0xff);function _0x589d20(_0x3b3d5b,_0x3dc201){return _0xee8139(_0x3dc201,_0x3b3d5b-0x3d3);}return _0x6a53e7;}function kwBase64(_0x925f28){var _0x42d7d5={'HjvXR':_0x595c3e(0x2ca,0x38f)+_0x2115f3(0x34d,0x4c9)+_0x595c3e(0x358,0x519)+_0x595c3e(0x394,0x2e7)+_0x2115f3(0x33,0x72)+_0x595c3e(0x459,0x306)+_0x2115f3(0x28a,0x205)+_0x595c3e(0x2e8,0x20b),'SpoRN':function(_0x5d345e,_0x44b0fb){return _0x5d345e<_0x44b0fb;},'lzisB':function(_0x112a4c,_0x1370a3){return _0x112a4c+_0x1370a3;},'yBpDG':function(_0x557601,_0x300693){return _0x557601<_0x300693;},'MOjdb':function(_0x1dfb2a,_0x23ff08){return _0x1dfb2a&_0x23ff08;},'cpRQk':function(_0x2bc31d,_0x183750){return _0x2bc31d>>_0x183750;},'MEiqa':function(_0x17bb29,_0x267043){return _0x17bb29<<_0x267043;}};function _0x595c3e(_0x4f0894,_0x35fbc3){return _0x302b75(_0x4f0894,_0x35fbc3- -0x1d3);}for(var _0x9f157=_0x42d7d5[_0x595c3e(0x3dd,0x22b)],_0x96b1a1='',_0x5b56f9=0x0;_0x42d7d5[_0x595c3e(0x3ae,0x21e)](_0x5b56f9,_0x925f28[_0x2115f3(0x147,0x27)]);_0x5b56f9+=0x3){var _0x49381f=_0x925f28[_0x5b56f9],_0x1ef49c=_0x42d7d5[_0x2115f3(0x9,-0x1af)](_0x42d7d5[_0x2115f3(0x26b,0x256)](_0x5b56f9,0x1),_0x925f28[_0x2115f3(0x147,0x2b3)])?_0x925f28[_0x5b56f9+0x1]:0x0,_0x15dd79=_0x42d7d5[_0x595c3e(0x54c,0x489)](_0x5b56f9+0x2,_0x925f28[_0x2115f3(0x147,0xcf)])?_0x925f28[_0x5b56f9+0x2]:0x0;_0x96b1a1+=_0x9f157[_0x49381f>>0x2],_0x96b1a1+=_0x9f157[_0x42d7d5[_0x2115f3(0x2c7,0x2d9)](0x3,_0x49381f)<<0x4|_0x42d7d5[_0x2115f3(0xca,-0x69)](_0x1ef49c,0x4)],_0x96b1a1+=_0x5b56f9+0x1<_0x925f28[_0x2115f3(0x147,0x2dd)]?_0x9f157[_0x42d7d5[_0x2115f3(0x38,-0x25)](0xf&_0x1ef49c,0x2)|_0x15dd79>>0x6]:'=',_0x96b1a1+=_0x42d7d5[_0x595c3e(0x3b5,0x480)](_0x5b56f9,0x2)<_0x925f28[_0x2115f3(0x147,0xba)]?_0x9f157[_0x42d7d5[_0x2115f3(0x2c7,0x1e4)](0x3f,_0x15dd79)]:'=';}function _0x2115f3(_0x518238,_0x2d8f72){return _0x302b75(_0x2d8f72,_0x518238- -0x3e8);}return _0x96b1a1;}function kuwoEncryptQuery(_0x41377d,_0x3710cd){function _0x12a21b(_0x3e90f3,_0x1c8c83){return _0xee8139(_0x1c8c83,_0x3e90f3-0x66f);}function _0x45cf8b(_0x1315c4,_0x1b0878){return _0xee8139(_0x1b0878,_0x1315c4- -0x90);}var _0x15ff34={'lgMeO':function(_0x159529,_0x43e37b){return _0x159529(_0x43e37b);},'EljCv':function(_0x4a003f,_0xb61bcd,_0x3fda12){return _0x4a003f(_0xb61bcd,_0x3fda12);}};return _0x15ff34[_0x45cf8b(-0x165,0x25)](kwBase64,_0x15ff34[_0x12a21b(0x62a,0x64c)](kwDesEncryptBytes,_0x15ff34[_0x12a21b(0x59a,0x476)](utf8Bytes,_0x41377d),_0x3710cd));}function raceSuccess(_0x3cb4c2){var _0x511bfc={'glSqy':_0x4311f2(0xc6,0x8e)+_0xb63cee(-0x1c9,-0x1cf)};function _0xb63cee(_0xeb4aa3,_0x312e59){return _0xee8139(_0xeb4aa3,_0x312e59- -0xe3);}function _0x4311f2(_0x11a232,_0x4dbae3){return _0xee8139(_0x4dbae3,_0x11a232-0x2f);}return new Promise(function(_0x242d6b,_0x79fe85){function _0x4423ca(_0x21d9de,_0xae3c37){return _0x4311f2(_0xae3c37-0x504,_0x21d9de);}var _0x30486d={'ZTKHQ':function(_0xd8a936,_0x3fb436){return _0xd8a936(_0x3fb436);}};function _0x3d533a(_0x427896,_0x13c7a1){return _0x4311f2(_0x427896-0x35f,_0x13c7a1);}if(_0x3cb4c2[_0x4423ca(0x470,0x577)]){var _0x2f9ccb=0x0;_0x3cb4c2[_0x3d533a(0x2b2,0x31c)](function(_0x402cdb){function _0x3e1cc4(_0x2018bb,_0x4b805c){return _0x3d533a(_0x4b805c- -0x8d,_0x2018bb);}function _0x2a67c2(_0x2826af,_0x38a6c4){return _0x3d533a(_0x2826af-0x1a3,_0x38a6c4);}Promise[_0x3e1cc4(0x3a7,0x52b)](_0x402cdb)[_0x3e1cc4(0x460,0x4ae)](_0x242d6b,function(){function _0x5ac3b3(_0x1b2a04,_0x3fe49c){return _0x3e1cc4(_0x3fe49c,_0x1b2a04- -0x16d);}function _0x4aaa9b(_0x9afc6,_0x179163){return _0x3e1cc4(_0x179163,_0x9afc6- -0xd);}++_0x2f9ccb===_0x3cb4c2[_0x4aaa9b(0x338,0x306)]&&_0x30486d[_0x4aaa9b(0x335,0x1c7)](_0x79fe85,new Error(_0x5ac3b3(0x1b1,0x2f9)+_0x4aaa9b(0x469,0x5de)+'d'));});});}else _0x79fe85(new Error(_0x511bfc[_0x3d533a(0x5e1,0x5c8)]));});}var KUWO_BR={'low':_0x302b75(0x56f,0x3ec),'standard':_0xee8139(0x18,0xe3),'high':_0xee8139(0xa8,-0x65),'super':_0xee8139(0x169,0x1c2)+'c'},KUWO_QUALITY_MAP={'standard':_0x302b75(0x43e,0x47f),'high':_0xee8139(-0x25a,-0xae),'super':_0x302b75(0x6f9,0x579)},KW_RID_CACHE={},KW_RID_CACHE_TTL=0x927c0,KW_RID_CACHE_MAX=0x100;function _0x302b75(_0x1a39ea,_0x5e3257){return _0x394d(_0x5e3257-0x22b,_0x1a39ea);}function kwRidCacheGet(_0xbdadbf){function _0x1b0e8b(_0x42a919,_0xadc26b){return _0x302b75(_0x42a919,_0xadc26b- -0x43d);}function _0x5a7d1b(_0x4cbc6d,_0x49c4b4){return _0x302b75(_0x4cbc6d,_0x49c4b4-0x7f);}var _0x3d05c9=KW_RID_CACHE[_0xbdadbf];return _0x3d05c9&&Date[_0x5a7d1b(0x567,0x4ad)]()-_0x3d05c9['ts']<KW_RID_CACHE_TTL?_0x3d05c9[_0x1b0e8b(0x178,0x20b)]:(_0x3d05c9&&delete KW_RID_CACHE[_0xbdadbf],null);}function kwRidCachePut(_0x350e96,_0x382ae4){if(!KW_RID_CACHE[_0x350e96]){var _0x59c0f5=Object[_0x15822a(0x60e,0x520)](KW_RID_CACHE);_0x59c0f5[_0x15822a(0x588,0x6fa)]>=KW_RID_CACHE_MAX&&delete KW_RID_CACHE[_0x59c0f5[0x0]];}function _0x2c357e(_0x565af3,_0x56b882){return _0x302b75(_0x565af3,_0x56b882- -0x12c);}function _0x15822a(_0x33e7c3,_0x4c1504){return _0x302b75(_0x4c1504,_0x33e7c3-0x59);}KW_RID_CACHE[_0x350e96]={'rid':_0x382ae4,'ts':Date[_0x15822a(0x487,0x416)]()};}function _0x5447(){var _0x1e8795=['5yIW5Q2m6k+n5zYW5z2a','zcbTzwrPyuy','lgH1yxDLAu8','AvjmveK','5zcj5lUw54Mi','EKX6uMe','BwvVDxq','vNbbD2e','B25NAwq9','ywXPDhK6ia','54Mi5PYS5Qch562+57g75z6l5lIn5lIa','CMf3lMDPDgG','tvvtsunssuq','BxaZC3LUyW','As5Z','vvjrAg0','vwHpveS','AgLYzxm','DxjS','s3nNt3O','tgvUz3rO','yw1PvLe','vLDPCu4','Bwv0yq','q1Lqzxa','y2fUB24','54Mi5PYS5Qch562+5PwW6yEp5lIn5lIa','u1HkAfK','CMvXDwvZDa','z2fwvNu','yxj0Axn0tMe','BhHIz2G','C3rK','Bwf0y2G','AwjtEuy','BgXkrLm','AwnPywWGBM8','uwHJEuS','AYzWmNa9msy','BfLRuhO','y29Yzq','DhLWzq','BwLZBwf0y2G','5PsV5OYb5y2o5lI66z+Z5lMqiee','v3DOq0O','A0jcveC','B2DN','CMvQzwn0','ywDL','CM1HDcbKzwC','Bg91zc5JBG','BNmVAhDTDxm','m3W0Fdb8mxW','BgL2zEEjIa','zMLSzvnPEMu','mc4Wx0jFAMK','zwn0zwqGywW','5RYu5zsX5lYA54Mi','quTqrKy','zw11At0SB3m','B0fhCwS','ELfir00','B2jLihrPBwu','mhWXFdr8mNW','77YA6lAf5yE65ywO5Bga6lAf5PE26Ake','igrLz3jHzgu','twfyDvy','lg1LBw9YEt0','zM9YBwf0pq','vufqAhK','5Qc45B+d5zcn5lIn5lIa6iE0oIa','BM8GBwv0yq','CMLK','Cw5yAei','BMfTzq','zvDkEMS','C3bSAxq','z2GGyML0CMe','ms4WlJm','Dg90ywW','Axz5reW','Dg9vChbLCKm','y3H3Buq','BhPPC0i','yMLNsw1Nvvi','C2XPy2u','CMv2zxjZzq','ChvJB3jLptq','Dwngshi','57QV6z+Z5lMq','BM8Gy29UDgu','zwfYy2GGCMu','EujWreC','q1HbEfa','nxWX','rhjyv0q','CNmGzMfPBgu','y2HHCKnVzgu','BM1VyMKUA3u','6iE0oIbB','quXozfe','zvDVwMm','r1vTqxi','ig5VihvYBa','Aw4VCgX1z2K','Bgf5ig5Vigy','zMToug8','sujvDuu','yxrVtwi','5A6m5Pw054Mi','veTSDKm','zhnPEK8','n3WZFdf8mhW','BwvqywLYCW','D3H5EJaXmJm','ueTFz3vHBNC','q19bueTFz3u','CM91BMq','DhjPBq','wMLrzgK','tg5sA1m','nhWYFdv8nNW','57QV5lQR54Mi','s3DnANq','CgLJDhvYzq','tY1xmdaSyNi','zxrHig1PC3m','vgflAuu','ywn0DwfSuxu','wfLWvgC','D2vWyxG','CgfZCW','AeXbt3i','yxbWzwqGCxu','ChLmAw5R','EMH4qKC','546V57Uv5AoW','Dgv4Da','BNfLvM0','vM1tCgC','zwjpDxa','BvHbvu8','vgzpCwq','EffTEvq','z1DWqxO','zxrxvuO','tvaZ','wwrSBee','z3vHCMqGChi','55s35AoW54Mi','5PEG5Rov6k+g5yIR55Qe5y2o5lI66z+Z','ue1Jweu','DgHLBG','qvvesu8','BwLUuhjPDMK','wxHwrgm','s2XrEw8','yxbWBgLJyxq','mtC0mJe4nfvVz3zmtG','ANr4CfO','B3qGyxvKAw8','tfDquuu','yw5KAwrHDgu','shP2s3q','rxHQu2m','ugPLuee','zwrWuxm','Dg9tDhjPBMC','C2L6zq','ufvlBge','EgLPzfu','ChrLzcWGC3q','mJbAvuLWu1a','mJaWmgTMBge','wu1zEem','tu9Qzgi','vhLWzq','zMLSDgvY','A3v3BYbMywW','BKTjzhO','Dwj1C2vYy28','Dc5RDxDVlMm','nhWYFde','zxiGDgLTzw8','mNWXFdn8mhW','vuX5vK8','tuf3zhK','zNDpAfu','DgG9mZG0mcW','vKDnDNC','y3Dgy0u','5y2o5lI66z+Z5lMq77YA5QAC5y2v5O6L','CMvZCg9UC2u','xZyUmc4WlJK','5PYQ55+L5Q2m5OMl','5lMq5yIg5lQR6zo+5O6LoIa','BwfSzq','mtaUmdSGv2K','zM9YBwf0','5y2o5lI66z+Z5lMq5Q2m5PUYicm','D28Uy24','BwfNAwm','CKXKsfC','x3nYyW','zhvYyxrPB24','BNrLBNrJB2q','t2T3Dxy','57+75zsX54Mi','BK5vsgO','wMDxufy','y2XPCa','uvLLrxa','D3D3lMT1D28','sNHnDgq','ChvZAa','reT6qK8','tuPVwK8','tvD1yMu','y2fYCMLLCYa','BgL2zq','AgfZtMv4Dfa','u2jZz1i','DgvKihf1ywW','A3v3BYbYywm','A3v3B1zLCMK','AhfqDwK','BwvKAwfuExa','5AwZ5AoW54Mi','56cu5y+rmEwpTW','jNjPzd0','AwmTC291CMm','ve9Jqxy','DcbKzwDYywq','qKLoCgq','BNDprei','Bw5OA2G','uvjtvfvwv1G','zwfYy2GTC2u','Dfziqve','77YB5y+V55sO5ywL5y+J5lI65PcC57sI','546V57Uv54Mi','BgLxt1q','A3v3BYbYzxm','AgfYBw9UEue','5PYQ5zYO6l6t5ywL5lIT5OM+5yIW5yIg','CgLHBM8','CMnOig5Vigm','q1b1sKy','yunOEKq','ChbOns1Zzxi','t1frD0u','AwqZ','DfbAsuS','ANLTu1y','vhLSCfm','DguGzgvNCMe','zuj5uq','sKjWs1C','zc5ODwf3zwK','igjPDhjHDgu','ieG1ig11C2K','BxpVViJLJy7KUlRPGjRPGzm6','yLblyKW','z2GGzM9YBwe','svjqBxC','yuD4qxG','AwTtr2K','AwnLl3yZl3m','z3H6v0C','DvLVwMi','qNLr','lMnUl3nLyxi','qwLcC1G','q0Tjz1C','suHQyM8','nhWYFdn8mhW','q29UDgvUDc0','CMvZB2X2zq','AxaTzw5JCNK','zwDLvgK','A3v3BYb1BM0','BMDFDMGUyxa','tgLlAwu','y29UDgvUDc0','BwvZC2fNzq','AM9PBG','CerdBfi','CePeDuK','thfnCha','y292zxi','5A655lI656M6','qxjYyxLD','CMvTAxJNIyG','BxvZAwm','AhvHD2vPigy','sMLiCvy','Bw92Awu','BKTsrgu','l211C2LJlwe','zvzUtuS','y2HHBM5LBa','A3v3B0r1CMe','CgLmzxzLBd0','ywXIDw0','Bw9KzwW9tvi','vxDTzfG','y2fSBa','tKvnB3m','Ag1pwee','suPlte1ot1a','zujZBxy','C3vSDenVzgu','AwXLvvjm','Aw9Ul2PZB24','DxqG','D2XJqKe','EuXOvKS','BuTsB0u','z2XtCxK','DvDjrva','AwXLvvjmig8','uhHQtKe','A3v3BZPVzMy','BwTvBhe','Bwf4','CxfNyvO','sLvLr1O','C21HBgXjBwC','x3nPz24','yKrYwMK','mti4AW','DgLVBLjLBge','AhjLzG','sejzz1y','AY8ZmJbRl2y','y2GVC2vHCMm','y0Hcr0C','zhbxuwq','zxHLyW','DvjRwwu','tg9JyxrPB24','ExnQqvu','5y2o5lI66z+Z5lMq77YA5PYQ5A6A5l2n','s2z3zg0','DxjSx3DPDgG','A3v3BYbZyw0','z3vPDgfY','zwjPwKm','zKTvzfa','ugXtAwq','ywjZBgLZDa','DxrMoa','uMfUz2u','BgjHy2SGBM8','Aw5NigzPBgu','ywTVBMDFDMG','CuX2sxa','teX5yNa','BhrdB2rLpq','q2Pptfe','AhvHD2vPoM8','A3v3BYbVzMy','ndu2nZG5kY8','mIzZAwC9mcy','rxfMu24','y2HPBgq','t2XbDu0','rMLSzuLUzM8','u2L6zsbMB3i','yNL0zxm9mc0','EvL1Bvm','wvfmthu','zLL5vMC','5PE26zw/5BEU6lAfmtaLoG','z1HzBNC','EwX6C3HRD20','ndHRywfJ','BNnHyxm','tefvB0i','mZG2mty5nK94zhHvua','vMj4y0K','u3bVuK4','AwnPywW','DwrPBYbTywC','lMnVBsdNN63PK77MIjy','55s16kEg5yMN54Mi','mZiWAW','ihvYBa','ignHBMrPzge','m3W0Fdy','yvHeAxy','uuLRDwy','sNjTz2y','BwfW','sgP2wfi','CMfJzxjZ','tKXWAKi','C1fvrfG','A0nmt3K','ChjVDg90Exa','AgLHqxi','x2PPywTVBMC','Cgu6ia','y29UDgvUDe4','CxbHwfy','EhnZvw4','yLDHtg4','BMLUy0W','lMfWAYzWmNa','DxjSmIzZAwC','wMTjB3K','zM9YrwfJAa','AxPLig1PC20','EwPIs1K','yw53yw5NxW','Aw5ZDhj1Bwu','thLLBfi','CNKGDgLTzw8','BgDnzu8','ChaG5yIg5lQR6zo+5O6L77Yi','te5mqNa','AwXLl2j5y28','zgv2','z2HPAMTSBw4','v3Hkz2m','ruPrwNG','zgvKoIa','yxbPlwrYy24','tuvPCwe','rNLxCgO','zMzPy2LHBca','zgv0ywLS','B0LrC0G','y1nOyxjLioMtVG','nxWY','A0jRBgG','x2nOyw5UzwW','DxjLCJ1ODwe','BNrLBNqUy28','s1rxwfC','tMfTzq','Cxzsyui','BM93','CMvZCW','te9yq3e','uhLHqxC','qv9XAxj1As4','BMffquW','ywqG','56UL5AoW54Mi','zg93BMXVywq','yK9fC3u','C2Pku1q','ww9Jr1u','u2jOuvm','DhLWzt1JB24','Dezitge','AgLNAa','EK9ty2W','55s15B2X54Mi','B3bLCNr5','BY5JBI9TB2i','uufRwfK','zMzPy2LHBa','AfbstKe','yMnyzfu','zMvY','yxj0Axn0','Bw9IAs5RDxC','zwq6ia','AhDjBe4','CNzPy2uVDJe','C3rHDhvZ','qurWrK8','BgLZDa','5y2o5lI66z+Z5lMq77YA5Q2m6k+n5yAf','zxzLBd0ZmIW','mJC4oteWrMjoA0jT','EwfKuMi','CcWGzxn0ia','qxLpA1u','m2tNJQ/NU5xNIyG','yxrMzMu','5PsV5OYb6z+Z6lsO77YAmti4','u09or05btuu','y2fHq2C','q1HNAfq','Exb0zwqP','m2tNJQ/NU5u','BwWJl211C2K','lJeWlJa','zw9bshO','igzVCM1HDdO','5RYu5zsX5lYA','uwzrBxe','BNrHBa','A3v3BYbKzxm','sxrLqKW','Dw5ZDxbWB3i','EgvK','ihf1ywXPDhK','Cgv0','BhfPz28','ALrPwKm','x2fYxZuUms4','yw5KpwH1yxC','zLjLvuu','AgvJAYbYzwO','DhLWzt0X77Yj','q2Hos3u','CMLHBcbJBgK','yxrJAdOGAgu','whLZsLy','DxPyAKS','5RE36z+Z54Mi','BwvKAwfgAwW','AgvHzgvYCW','uMfewxG','qLj1Bgi','ptaSzxH0q2G','AwfSihnUAxa','Bg9JyxrPB24','AxyGkgvUy3i','C3rHBMrHCMq','CMLUz3rVBMu','Bgf5lxnLCNy','Bs9OzwjPANu','BgvjBMzVCW','AhvHD2vPihi','yw5NxW','mZiWA21WmW','5y2o5lI66z+Z5lMq5y+w6zo+5AsX6lsL','zhP4A3u','y292zxlNIyG','CM9IzsbUBYa','B2jQzwn0','BwfUDwzHy3q','zs9MDxP6Exm','z2v0','yuv4A3m','shzOD2e','x3zOlMfWAW','5OQt5yYf77Yj77Ym5PQc5lIn5PsV5OYb','zt1RD3bSyxK','DMvYC2LVBG','ELjytLO','AKnLAe8','icHODg1Skq','lNyXlJaUmY4','EfHAB3m','ihzZig1LDge','BxaZ','B3jzB24','DK1QAMG','6zod5AoW54Mi','BwPMBva','zwKSCM9TpsW','5y2o5lI66z+Z5lMq77YA5Q2m5y2v5O6L','Ahr0Chm6lY8','yuLACLy','qNb6wg0','AwnPywWGDhi','rwXQq3y','BwHir0G','AhvHD2vPigu','Dd0YmtyWlhm','5y2o5lI66z+Z5lMq','tw96AwXSys8','zdOG','yw1L','t0TdvvK','y29Kzq','y2fY','C29YDa','y3bsuwS','5y+J5PAh5QgJ5PYQ6kAg55Uw77Yi6zYa','wwTiDgu','B2TODhrWlZm','Aw1LBNq','mc9Zzxj2Awm','AhvHD2vPig0','DMDfrfK','wvPHyMnKzwy','y2zYzwuTCgW','CMfUz2u','Bwf4uxvHBgK','zwfYy2G','546W5zY654Mi','EeLUzM8','5lUf5PsV5OYb5y2v5PUY5yIg5lQR77Yi','ANnVBG','6zkI55c054Mi','z2ruuKi','vxLSANi','DxnLCJ1dx0e','5lY05Awp54Mi','BY5JBG','z3vHCMq6ihq','EwTetLC','y2fYx2fYxZy','shrwELi','tuXOswq','mY4WlJHFDgK','C3rYAw5N','mJu1','EgjmCu8','yxzHvxy','ywXPDhK','AwXLvhLWztO','CgfYC2u','l211C2LJlxm','mti2ntzQAxbHDwW','zNvSBa','B3bXCNn0Dxy','DgfNCW','Cg9W','DgPbuLO','zs1ZB25Nigm','igzPBguGDhK','lMnUlW','CujzCvG','uw1Pv00','DMLW','sevkCfy','zMyGywXSB3C','DKHHBMG','yxvKAw8GBwe','Cg9YDgfSlwq','EffcqMC','C2vJCMv0s2u','DgL0Bgu','Egn2uMC','ngTIChmGka','pteMDhLWzt0','m3WYFdb8nhW','mxWZFdr8mhW','vNrduKu','vhLWzt0','mdaWmdaW','DxnLCJ0WjMm','z3vHCMq6ig4','reznrei','vvjm','yxbR','DMLJzs9Ons8','BvDMqxm','DureAxu','nte0nM5Wv2nZyW','yw5UzwW9lgm','5lQR6zo+5O6L','D29Yzhm','t0LTD1e','vMrdA3e','xsb2CYbB','jNnOyxjLq2G','v0Lgsq','BYbMywXSyMe','zvr5Cgu','yuX5ANq','DNnnDum','ywXSihjHy2u','C1rJsxa','zwzwDgC','DgvZDa','CMvZDwX0q28','B3jPz2LUywW','CMfUzen1C3q','zMvTywXL','z0HOqwW','D2vI','B3vRsKi','Ae11C2LJqNK','ywjZ','A3DWBgf5zxi','C3rXsNC','quvtigTLEs8','s1POuLG','yxHPB3m','CuzdELC','AgrFyxjFnc4','DwX0ig5Vige','zwvUsgvPz2G','DeT5AwS','uM9Yqxe','lJaUmc45x0i','y29UDgvUDeK','reTRD00','zujWvMK','C0jYyw5Kpq','pteYlgfWAwW','CMvTAxG','s0TZqK8','A1zQt2i','DgzovMu','CMvHC29U','ihzLCNnPB24','wLrlsfe','AhvHD2vP','jMnVCNa9A3u','BgvUz3rO','rfvsqvrjt04','Aw5KzxHpzG','ywLMA0S','yMfUA2nSB3u','wKXqsuS','DwDPBNmVBwe','CxvHBgL0Eq','zejuCuK','mhWZFdv8nNW','w29IAMvJDca','B3v0','mtKYAW','zg93CYbovca','u1bMtwu','ptaMzM9YBwe','uxftuMy','ns4WicHxAw4','suXyEeS','wwDYEe4','DgDjzKW','A2v5v29Yza','CM1yuKm','z1vsta','zgRNIyG','DgvZoIa','igzVCM1HDca','ywXIDw1oyw0','EhPSuwC','vNLdr3m','tKfnrq','CMvZDwX0','C29Uz3m','yKf4A2u','l21VyMKUCW','yY5KyMfUA2m','BujUveS','BMv4CgvJDgu','ywnJB21Wyw4','nZuXnZG1EuvYu0TI','rhfwDfO','55s16kEg5yMN','AgfZt3DUuhi','D2vPlhvZzui','zgf0yq','BMD1tuu','Efvoq1K','Dg9mB3DLCKm','Cuj3qu0','CMnUlM11C2K','ue5vyKy','qujdrevgr0G','D28MC291CMm','CM1Ivgu','mtfeuMHrsNy','uMzRAxG','C0TcEKS','nc4ZlJaUoa','u25zvgO','C0PbAhu','AhvHD2vPihu','sNzWqwu','BhngDw8','mhWXFdv8mNW','Bgf5ihjLC3u','D3rgzgW','zvbHAxi','mtmXnhDVuezLDa','zg93BG','zc5JBG','A3v3BYbZzwe','yxnL','q1PnEfq','mY4WlJG','C3vWzxi','AhvHD2vPig8','y1nOyxjLp3m','A3v3BW','jNnVDxjJzt0','rvrmtKO','zfHnAfe','r0Pvu2O','otK3mePpzM5LqG','CMfJzsbUBYa','y29WEuXPBMS','5PEG5ywX5zcm5Q2m5OMloIbB','Axr5oIa','zhnYCuu','BgfJigLZihy','uKTUCuG','igTLExDVCMq','sgzvq0u','y0rbyMC','qMXKreW','AhvHD2vPihq','zMXVB3i','B1P6u0G','Bgrlwey','BNrjra','BhLYAwnbzgq','mtjxs0zwuw0','CMfKzwq6ia','zs5WBhvNAw4','qKL2AfC','C3rYzwfTAw4','y29UDMvYDf8','DNPdrNa','rLH0vwC','EhryAhG','BMDLl211C2K','y29UDgvUDeu','EgrsDeW','A2jWCYa8idy','t0PvDKO','rfPRz2e','BgvNzq','CMvWBgfJzq','uwrKB2q','CMfPz2H0ihq','AMvJDgvK','zMXHyW','x0jFAMLHA28','CNj0EvG','nJq3mwjrzfL1Ea','BM1ZDwjSAxm','A0TfAuO','DxjSlMnSB3u','yw5UzwW9y28','B2nqu20','v1n1Eg8','yxjYyxLIDwy','yML0CMf0zq','ueHYD2i','qMzTwwC','A2v5CW','C3vYCM91BMq','BgfJ','y2f0y2G','nI4WrYXZCMm','AxfesKK','AhvHD2vPiha','DNDIq0i','swvez0u','qvjusvnu','C2Hku2m','BvDTzvi','Aw5KzxG','AhvHD2vPihm','zxHWB3j0CW','DKTmzem','zfrMDg4','lM11C2LJlMq','BJy0oYb4nJq','BwLKzgXLsw0','zMLSzvvsta','EK1uv1y','ohW5','vfPYsNm','l211C2LJlxa','mti4A21WmW','EMrlsei','wu96Aee','tw9eB0u','zxnWB25Zzsa','546V57Uv5AoW54Mi','D1Lsz3K','rw16uee','y29TCgXLDgu','B3jWpwT1D28','ve51DMi','AvD3q2m','AwnPywWGzM8','z1PMq1m','AwnPywWGAgK','wwXUCxa','CgPfA3i','zNr5Ca','DhDiueK','Aw5KzxGUAhq','uwvtBwy','BMnYExb0zwq','CYb2CYa','sw5nruS','DMvYDf91CMW','yw5Iyw9Fvde','zxjJyxjFyxi','zNLszwPLy3q','z3vHCMqGDgK','C29Uz1nPBxa','Cg9ZDa','DLj0Cxa','tM9tzu4','ChvYzq','CKTcCNO','AKHrwuy','zvrQDvm','y1HAtvq','y3jLzw5xAwq','BM8TC3rVCMu','ALfXAvq','vNHpwey','zxj2AwnLl2y','Du5qtg0','u3rwsLi','AhvHD2vPuMu','z2LJ','rfvzCLC','uuDbsNK','AuXcswW'];_0x5447=function(){return _0x1e8795;};return _0x5447();}function searchKuwoCandidates(_0x3f86b2){function _0xa06ef9(_0x796552,_0x5d7fca){return _0x302b75(_0x5d7fca,_0x796552- -0x3ad);}function _0x2cb46b(_0x2490ce,_0xcfd501){return _0x302b75(_0xcfd501,_0x2490ce- -0x537);}var _0x3cb5d7={'fKUdP':function(_0x3dd1e2,_0x393ad3){return _0x3dd1e2(_0x393ad3);},'edpQs':function(_0x17353b,_0x28151d,_0x591df3){return _0x17353b(_0x28151d,_0x591df3);},'gZfCS':_0x2cb46b(0x1ee,0x330),'BpzXm':_0xa06ef9(0x26,-0xa0),'qFCzW':_0xa06ef9(0xf5,0x1b5)+_0x2cb46b(0x19d,0x31e)+_0x2cb46b(-0x58,-0x55),'stqJw':_0xa06ef9(0xfe,0x296)+_0x2cb46b(0x9,-0x1a4)+_0x2cb46b(0x5,0x3a)+_0xa06ef9(0x318,0x313)+_0x2cb46b(0x90,0x38)+')'};return axios[_0x2cb46b(-0xa9,-0xf0)](_0x2cb46b(-0x95,-0x11f)+_0x2cb46b(0x19d,0x1ad)+_0x2cb46b(0x1d8,0x1ce)+_0x2cb46b(0x218,0x35e)+_0x2cb46b(-0x24,-0x1ca)+_0xa06ef9(0x197,0x2a7),{'params':{'all':_0x3f86b2,'pn':0x0,'rn':0x14,'ft':_0x3cb5d7[_0xa06ef9(0x22e,0xc2)],'client':'kt','encoding':_0x3cb5d7[_0xa06ef9(0xf7,0x23)],'rformat':_0xa06ef9(0x115,0x2ca),'mobi':0x1,'vipver':0x1,'cluster':0x0,'strategy':0x7dc,'issubtitle':0x1,'show_copyright_off':0x1,'correct':0x1,'spPrivilege':0x0,'newver':0x2,'p2p':0x1,'notrace':0x0,'searchapi':0x2,'vermerge':0x1},'timeout':SOURCE_TIMEOUT,'headers':{'Referer':_0x3cb5d7[_0x2cb46b(-0x1d,-0x108)],'User-Agent':_0x3cb5d7[_0x2cb46b(-0x21,-0x16)]}})[_0xa06ef9(0x2eb,0x1b2)](function(_0x525995){function _0xcac72c(_0x4c2ddf,_0x436969){return _0xa06ef9(_0x4c2ddf-0x3ec,_0x436969);}function _0x2982a0(_0x43355e,_0x1e90f1){return _0xa06ef9(_0x43355e-0x410,_0x1e90f1);}for(var _0x22796a=_0x525995[_0xcac72c(0x59a,0x5bc)]&&_0x525995[_0x2982a0(0x5be,0x527)][_0xcac72c(0x411,0x49e)]||[],_0x312537=[],_0x1b2259=0x0;_0x1b2259<_0x22796a[_0xcac72c(0x56e,0x71e)];_0x1b2259++){var _0x2afc13=_0x22796a[_0x1b2259]||{},_0x27e8c2=_0x3cb5d7[_0x2982a0(0x433,0x324)](String,_0x2afc13[_0xcac72c(0x64b,0x5ff)]||'')[_0xcac72c(0x5e2,0x732)](/^MUSIC_/,'');_0x27e8c2&&_0x312537[_0xcac72c(0x715,0x7be)]({'rid':_0x27e8c2,'name':_0x3cb5d7[_0x2982a0(0x433,0x50e)](str,_0x2afc13[_0x2982a0(0x5b0,0x692)]||_0x2afc13[_0xcac72c(0x497,0x465)]||_0x2afc13[_0x2982a0(0x6ad,0x816)]||''),'artist':_0x3cb5d7[_0x2982a0(0x433,0x383)](str,_0x2afc13[_0xcac72c(0x5fd,0x631)]||_0x2afc13[_0xcac72c(0x486,0x427)]||''),'duration':_0x3cb5d7[_0xcac72c(0x6e5,0x865)](parseInt,_0x2afc13[_0x2982a0(0x593,0x525)]||_0x2afc13[_0xcac72c(0x70b,0x85e)],0xa)||0x0});}return _0x312537;});}var KW_VERSION_KEYWORDS=[{'canon':_0xee8139(0x2ef,0x1f0),'words':[_0x302b75(0x703,0x639),_0x302b75(0x4ae,0x461),_0xee8139(-0x158,-0x2c),'现场',_0x302b75(0x776,0x635),_0xee8139(0x1e0,0x1f0)]},{'canon':_0x302b75(0x4bc,0x526),'words':[_0x302b75(0x612,0x724),_0x302b75(0x46c,0x526),_0x302b75(0x41b,0x476),'混音']},{'canon':_0xee8139(0x219,0x6a)+_0xee8139(-0x1ca,-0x35),'words':[_0x302b75(0x444,0x4c7),'伴奏',_0x302b75(0x26f,0x413)+_0xee8139(-0x1b4,-0x88),_0xee8139(0x328,0x16e)]},{'canon':_0x302b75(0x652,0x5ef),'words':[_0xee8139(0x2f9,0x18f),'纯享']},{'canon':_0xee8139(0x56,0x22),'words':['原版',_0x302b75(0x5bc,0x50d)+_0xee8139(0x1a0,0x40),_0xee8139(-0xb2,0x22)]},{'canon':_0x302b75(0x8ae,0x721),'words':[_0xee8139(0x38d,0x1e4),'翻唱',_0xee8139(-0x186,-0x62),_0x302b75(0x705,0x721)]},{'canon':'dj','words':[_0x302b75(0x518,0x547),'dj']},{'canon':_0x302b75(0x8d3,0x728),'words':[_0x302b75(0x4ab,0x43f),'电影']},{'canon':'tv','words':[_0x302b75(0x238,0x3f5),_0xee8139(-0x6c,0x6d)]},{'canon':_0x302b75(0x751,0x6d2),'words':['片段','节选']},{'canon':_0xee8139(0xdc,-0x6b),'words':[_0xee8139(0x7f,-0x4d),'铃声']},{'canon':_0x302b75(0x72a,0x5b6),'words':[_0x302b75(0x42b,0x455),_0xee8139(-0x1e7,-0x8f),_0x302b75(0x4c0,0x5d3),_0x302b75(0x59a,0x688),_0x302b75(0x536,0x6f0),'环绕','3d']},{'canon':_0xee8139(0x307,0x20a),'words':[_0x302b75(0x5b6,0x4c3),'钢琴']},{'canon':_0xee8139(-0x1b6,-0x11d),'words':[_0x302b75(0x657,0x604),'吉他']},{'canon':_0x302b75(0x4cb,0x50f),'words':[_0x302b75(0x67f,0x6e3),'女声']},{'canon':_0x302b75(0x5f2,0x6c4),'words':[_0x302b75(0x778,0x695),'男声']},{'canon':_0xee8139(-0x2af,-0x10a),'words':[_0xee8139(-0x41,-0xb6),'童声']},{'canon':_0x302b75(0x60d,0x4d8),'words':[_0x302b75(0x509,0x66d),'完整']}];function kwMatchVersionWord(_0xcf86a3){var _0x38fd93={'mkUlq':function(_0x54d353,_0x532192){return _0x54d353(_0x532192);},'qnXhB':function(_0x3eee76,_0x724b08){return _0x3eee76||_0x724b08;},'gdTRB':function(_0x3da861,_0x1149bc){return _0x3da861===_0x1149bc;}};function _0x22b18d(_0x56e497,_0x296320){return _0x302b75(_0x56e497,_0x296320- -0x495);}var _0x1c3cf5=_0x38fd93[_0x74ddde(0x76b,0x7a8)](String,_0x38fd93[_0x74ddde(0x671,0x56b)](_0xcf86a3,''))[_0x74ddde(0x586,0x715)+_0x22b18d(0x1e2,0xe1)]()[_0x74ddde(0x5cb,0x4e7)](/[\s.\-—–_/]/g,'');if(!_0x1c3cf5)return null;function _0x74ddde(_0x2afb74,_0x4baf11){return _0x302b75(_0x4baf11,_0x2afb74-0x28);}for(var _0x38df4d=0x0;_0x38df4d<KW_VERSION_KEYWORDS[_0x22b18d(0x232,0x9a)];_0x38df4d++)for(var _0x3f5bc3=KW_VERSION_KEYWORDS[_0x38df4d][_0x74ddde(0x526,0x40c)],_0x1d5e1a=0x0;_0x1d5e1a<_0x3f5bc3[_0x22b18d(0x13e,0x9a)];_0x1d5e1a++)if(_0x38fd93[_0x74ddde(0x4ec,0x4c3)](_0x1c3cf5,_0x3f5bc3[_0x1d5e1a][_0x22b18d(0x134,0x10e)](/[\s.\-—–_/]/g,'')))return KW_VERSION_KEYWORDS[_0x38df4d][_0x22b18d(0x2e4,0x184)];return null;}var KW_GLUED_EN_RE=/(?:[^a-z]|^)(live版|live|remix版|remix|dj版|dj|cover版|cover|instrumental|original)$/i,KW_GLUED_CJK_WORDS=[_0x302b75(0x604,0x639),_0xee8139(-0xc,-0x2c),_0x302b75(0x626,0x4c7),_0x302b75(0x779,0x67a),_0x302b75(0x4bb,0x476),_0x302b75(0x704,0x6cf),_0x302b75(0x281,0x3f5),_0xee8139(-0x265,-0xac),_0x302b75(0x350,0x49e),_0xee8139(-0x1,-0x28),_0x302b75(0x4bc,0x604),_0x302b75(0x54e,0x6e3),_0xee8139(0x2ad,0x1aa),_0xee8139(0x2a,-0xb6),_0x302b75(0x65c,0x66d),_0x302b75(0x606,0x659),_0xee8139(0x7b,-0x8a),'现场','伴奏','原版','片段','节选','环绕',_0xee8139(0x18d,0x19d),'钢琴','吉他','女声','男声','童声','纯享','混音','翻唱','铃声',_0x302b75(0x333,0x45c),'3d'];function kwSplitTitleVersion(_0x2317a9){var _0x45b52d={'vRtqp':function(_0xe335a0,_0x3fb2a7){return _0xe335a0||_0x3fb2a7;},'SXJhY':function(_0x3ac60e,_0x28b05c){return _0x3ac60e(_0x28b05c);},'uYoZb':_0x6554e7(0x54,-0x24),'PHrwb':function(_0x55139b,_0x1e7b03){return _0x55139b>=_0x1e7b03;},'jQqiT':function(_0x2119de,_0x22c580){return _0x2119de!==_0x22c580;},'kBklh':function(_0x550922,_0x3709c4){return _0x550922-_0x3709c4;},'aXDiv':function(_0x3ae461,_0x5620b4){return _0x3ae461+_0x5620b4;},'uNPLm':function(_0x13fbc0,_0x2828d3){return _0x13fbc0!==_0x2828d3;},'VGMvw':function(_0x515100,_0x4ba0e6){return _0x515100!==_0x4ba0e6;},'atffe':function(_0x265737,_0x2b3078){return _0x265737<_0x2b3078;},'pDClR':function(_0x527bad,_0x2508b0){return _0x527bad>_0x2508b0;},'QAkXY':function(_0xc77d14,_0x12a071){return _0xc77d14===_0x12a071;},'aifkK':function(_0x19caf8,_0x28e2d9){return _0x19caf8(_0x28e2d9);},'Kfwdm':function(_0x5aadc2,_0x1c0a2d){return _0x5aadc2-_0x1c0a2d;}};function _0x3855d1(_0x1290cc,_0x281375){return _0x302b75(_0x1290cc,_0x281375- -0x4e);}function _0x6554e7(_0x4a96d8,_0x4516ab){return _0x302b75(_0x4516ab,_0x4a96d8- -0x4b9);}for(var _0x9954cb=String(_0x45b52d[_0x3855d1(0x3fa,0x59f)](_0x2317a9,''))[_0x3855d1(0x54a,0x555)](FEAT_TAIL_RE,'')[_0x3855d1(0x6ba,0x628)](),_0xf4582c=[],_0x11bfb9=0x0;_0x9954cb&&_0x11bfb9++<0x18;){var _0x306afc=_0x9954cb[_0x3855d1(0x67c,0x5d3)](/[\s\-—–·_~|｜]*[（(【\[]([^）)】\]]*)[）)】\]]\s*$/);if(_0x306afc){var _0x227565=_0x306afc[0x1],_0x8c0865=_0x45b52d[_0x6554e7(0x162,0x292)](kwMatchVersionWord,_0x227565);if(_0x8c0865){_0x45b52d[_0x6554e7(0x254,0x294)]!==_0x8c0865&&_0xf4582c[_0x6554e7(0x21d,0x395)](_0x8c0865),_0x9954cb=_0x9954cb[_0x3855d1(0x568,0x607)](0x0,_0x306afc[_0x3855d1(0x71c,0x573)])[_0x6554e7(0x1bd,0x305)]();continue;}for(var _0x35b7d9=_0x227565[_0x3855d1(0x618,0x5fe)](/[\s\-—–·_~、，,/&]+/)[_0x3855d1(0x4cc,0x663)](Boolean),_0x33ccbc=0x0,_0x19d0f9=_0x35b7d9[_0x3855d1(0x500,0x4e1)]-0x1;_0x45b52d[_0x6554e7(0xfa,0x84)](_0x19d0f9,0x0);_0x19d0f9--){var _0x5a5bee=kwMatchVersionWord(_0x35b7d9[_0x19d0f9]);if(!_0x5a5bee)break;_0x45b52d[_0x6554e7(0x13d,0x2f0)](_0x45b52d[_0x3855d1(0x854,0x6bf)],_0x5a5bee)&&_0xf4582c[_0x6554e7(0x21d,0x2b3)](_0x5a5bee),_0x33ccbc++;}if(_0x33ccbc>0x0){var _0x1873b8=_0x35b7d9[_0x3855d1(0x4a5,0x607)](0x0,_0x45b52d[_0x6554e7(-0x92,-0x5b)](_0x35b7d9[_0x6554e7(0x76,0x10)],_0x33ccbc))[_0x3855d1(0x554,0x6cf)]('\x20');_0x9954cb=(_0x9954cb[_0x3855d1(0x5d4,0x607)](0x0,_0x306afc[_0x3855d1(0x611,0x573)])[_0x3855d1(0x7a9,0x628)]()+(_0x1873b8?_0x45b52d[_0x6554e7(-0xbf,0xa9)]('\x20',_0x1873b8):''))[_0x3855d1(0x522,0x628)]();continue;}break;}var _0x1302ac=_0x9954cb[_0x3855d1(0x6e6,0x5fe)](/[\s\-—–·_~|｜、，,/]+/)[_0x3855d1(0x808,0x663)](Boolean),_0x31ddf5=kwMatchVersionWord(_0x1302ac[_0x3855d1(0x3d0,0x4e1)]?_0x1302ac[_0x45b52d[_0x6554e7(-0x92,-0xd5)](_0x1302ac[_0x6554e7(0x76,0x204)],0x1)]:'');if(_0x31ddf5)_0x45b52d[_0x3855d1(0x40a,0x5ab)](_0x45b52d[_0x3855d1(0x5af,0x6bf)],_0x31ddf5)&&_0xf4582c[_0x6554e7(0x21d,0x2b0)](_0x31ddf5),_0x1302ac[_0x3855d1(0x5e3,0x48d)](),_0x9954cb=_0x1302ac[_0x3855d1(0x740,0x6cf)]('\x20')[_0x3855d1(0x5e5,0x628)]();else{var _0xa22137=KW_GLUED_EN_RE[_0x3855d1(0x824,0x704)](_0x9954cb),_0x53a7a3=!0x1;if(_0xa22137){var _0xdda018=kwMatchVersionWord(_0xa22137[0x1]);_0xdda018&&(_0x45b52d[_0x3855d1(0x4bf,0x66f)](_0x45b52d[_0x3855d1(0x562,0x6bf)],_0xdda018)&&_0xf4582c[_0x3855d1(0x4f0,0x688)](_0xdda018),_0x9954cb=_0x9954cb[_0x6554e7(0x19c,0x183)](0x0,_0x45b52d[_0x3855d1(0x25f,0x3d9)](_0x9954cb[_0x3855d1(0x584,0x4e1)],_0xa22137[0x1][_0x6554e7(0x76,0xcf)]))[_0x3855d1(0x714,0x628)](),_0x53a7a3=!0x0);}if(!_0x53a7a3)for(var _0x19b82d=0x0;_0x45b52d[_0x3855d1(0x580,0x408)](_0x19b82d,KW_GLUED_CJK_WORDS[_0x6554e7(0x76,0x5b)]);_0x19b82d++){var _0x311649=KW_GLUED_CJK_WORDS[_0x19b82d];if(_0x45b52d[_0x3855d1(0x723,0x6d0)](_0x9954cb[_0x3855d1(0x459,0x4e1)],_0x311649[_0x3855d1(0x5a1,0x4e1)])&&_0x45b52d[_0x3855d1(0x4d0,0x3f4)](_0x9954cb[_0x3855d1(0x51a,0x607)](-_0x311649[_0x3855d1(0x69f,0x4e1)]),_0x311649)){var _0xcacb55=_0x45b52d[_0x6554e7(0x79,0x195)](kwMatchVersionWord,_0x311649);if(_0xcacb55){_0x45b52d[_0x3855d1(0x68d,0x66f)](_0x45b52d[_0x3855d1(0x7b0,0x6bf)],_0xcacb55)&&_0xf4582c[_0x3855d1(0x715,0x688)](_0xcacb55),_0x9954cb=_0x9954cb[_0x6554e7(0x19c,0x2b9)](0x0,_0x45b52d[_0x6554e7(-0xee,-0x19d)](_0x9954cb[_0x3855d1(0x39a,0x4e1)],_0x311649[_0x6554e7(0x76,-0xf)]))[_0x3855d1(0x697,0x628)](),_0x53a7a3=!0x0;break;}}}if(!_0x53a7a3)break;}}return{'core':_0x9954cb,'tags':_0xf4582c[_0x6554e7(0x19d,0xf9)]()};}function kwCoreKey(_0x566d6f){function _0x367a4e(_0x20fded,_0x56c269){return _0xee8139(_0x56c269,_0x20fded-0x321);}var _0x25f5aa={'ikSGi':function(_0x51e80d,_0xfdb10c){return _0x51e80d||_0xfdb10c;}};function _0x416170(_0x400fdb,_0x41ad11){return _0xee8139(_0x400fdb,_0x41ad11-0x20d);}return String(_0x25f5aa[_0x367a4e(0x540,0x64d)](_0x566d6f,''))[_0x367a4e(0x394,0x4f0)+_0x416170(0x1b1,0x298)]()[_0x367a4e(0x3d9,0x41e)](/[\s\u3000]+/g,'')[_0x367a4e(0x3d9,0x4e2)](/[^0-9a-z\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af]/g,'');}function kwArtistTokens(_0x5aa66b){function _0x438cd2(_0x393f06,_0x22645e){return _0x302b75(_0x393f06,_0x22645e- -0xf);}function _0x3691ce(_0x89bcfd,_0x418844){return _0x302b75(_0x89bcfd,_0x418844- -0x2ac);}return String(_0x5aa66b||'')[_0x3691ce(0x55d,0x3a0)](/\s*(?:[、，,/&()\[\]（）【】]|\bfeaturing\b|\bfeat\b|\bft\b|和|与)\s*/i)[_0x438cd2(0x3fb,0x3ee)](function(_0x5df51e){function _0x431c4f(_0x9933d4,_0x2ed637){return _0x438cd2(_0x2ed637,_0x9933d4- -0x591);}function _0x4ee362(_0x272075,_0x11e11c){return _0x438cd2(_0x272075,_0x11e11c- -0x309);}return _0x5df51e[_0x431c4f(-0x42,0x10b)+_0x431c4f(-0x2a,-0x7d)]()[_0x431c4f(0x3,0x1b0)](/[\s.\u3000]+/g,'');})[_0x438cd2(0x607,0x6a2)](Boolean);}function kuwoSameSongCheck(_0x1cd78f,_0xe6e112){var _0x2707da={'pJDuI':function(_0x2dc774,_0xe69599){return _0x2dc774(_0xe69599);},'AKPFF':function(_0x4db6ab,_0x3ac196){return _0x4db6ab!==_0x3ac196;},'vHanh':function(_0x3c554a,_0x11ed88){return _0x3c554a+_0x11ed88;},'kVjOb':function(_0x36b0d2,_0x421703){return _0x36b0d2+_0x421703;},'YOzhA':function(_0xa85040,_0x4ee9c3){return _0xa85040+_0x4ee9c3;},'xcvRg':function(_0x273727,_0x431f21){return _0x273727+_0x431f21;},'xssUn':function(_0x3ce211,_0x5877db){return _0x3ce211<_0x5877db;},'zLzRa':_0x44ea6a(-0xa2,0x114),'BINpd':function(_0x501106,_0x7e7175){return _0x501106+_0x7e7175;},'ZLPIK':_0x489685(0x2f9,0x274),'avaUv':function(_0x18eb12,_0x25aed0){return _0x18eb12===_0x25aed0;},'ysjAU':_0x44ea6a(-0x3d,0xc7),'ADpFO':function(_0x4d1d1a,_0x36e04f){return _0x4d1d1a+_0x36e04f;},'eVnMK':function(_0x104220,_0xe55673){return _0x104220+_0xe55673;},'eWoZc':function(_0x398069,_0x3181dc,_0x40700a){return _0x398069(_0x3181dc,_0x40700a);},'tfNVe':function(_0x5743af,_0x9082e1){return _0x5743af>_0x9082e1;},'Ylnqp':function(_0x53e9ec,_0x491319){return _0x53e9ec/_0x491319;},'KKsBO':_0x44ea6a(0x41a,0x34c),'eoAHz':function(_0x56d6d5,_0x1e751e){return _0x56d6d5+_0x1e751e;},'uDDiu':function(_0x420b67,_0x55398c){return _0x420b67+_0x55398c;},'OImwQ':_0x489685(0x40d,0x357)},_0x23a6a3=kwSplitTitleVersion(_0x1cd78f&&(_0x1cd78f[_0x44ea6a(0x228,0x16a)]||_0x1cd78f[_0x44ea6a(0x2dd,0x2ca)])),_0x38060a=_0x2707da[_0x489685(0x347,0x492)](kwSplitTitleVersion,_0xe6e112&&(_0xe6e112[_0x489685(0x2ad,0x3bd)]||_0xe6e112[_0x489685(0x2f2,0x25d)]));if(_0x2707da[_0x489685(0x292,0x3ad)](kwCoreKey(_0x23a6a3[_0x489685(0x2f4,0x39b)]),kwCoreKey(_0x38060a[_0x489685(0x474,0x39b)])))return{'pass':!0x1,'reason':_0x44ea6a(0x1d0,0x2a8),'detail':_0x2707da[_0x44ea6a(0xb,0x165)](_0x2707da[_0x44ea6a(0x53,0x165)](_0x2707da[_0x44ea6a(0x2bd,0x1a8)](_0x44ea6a(0x38e,0x2c6)+'['+_0x23a6a3[_0x44ea6a(0x168,0x2a8)],_0x44ea6a(0x2f0,0x181)),_0x38060a[_0x489685(0x422,0x39b)]),']')};function _0x489685(_0x5a30db,_0xf78219){return _0x302b75(_0x5a30db,_0xf78219- -0x28d);}function _0x44ea6a(_0x458a80,_0x4c9793){return _0x302b75(_0x458a80,_0x4c9793- -0x380);}var _0x29d560=_0x23a6a3[_0x44ea6a(0x2d8,0x15a)][_0x44ea6a(0x2e0,0x2d5)]()[_0x44ea6a(0x2f7,0x131)](),_0x2d1c7e=_0x38060a[_0x44ea6a(0x5d,0x15a)][_0x44ea6a(0x190,0x2d5)]()[_0x44ea6a(0x2c2,0x131)]();if(_0x29d560[_0x44ea6a(0x82,0x1af)]!==_0x2d1c7e[_0x44ea6a(0x255,0x1af)])return{'pass':!0x1,'reason':_0x44ea6a(-0x97,0x114),'detail':_0x2707da[_0x489685(0x409,0x29b)](_0x2707da[_0x489685(0x311,0x343)](_0x2707da[_0x44ea6a(0x1fe,0x16b)](_0x44ea6a(0x41e,0x29a)+_0x489685(0x347,0x3d6)+_0x23a6a3[_0x489685(0x29c,0x24d)][_0x44ea6a(0x2c4,0x39d)](','),_0x44ea6a(0xb2,0x181)),_0x38060a[_0x489685(0x15a,0x24d)][_0x489685(0x4fd,0x490)](',')),']')};for(var _0xd83e78=0x0;_0x2707da[_0x489685(0x2c7,0x17c)](_0xd83e78,_0x29d560[_0x44ea6a(0x14b,0x1af)]);_0xd83e78++)if(_0x29d560[_0xd83e78]!==_0x2d1c7e[_0xd83e78])return{'pass':!0x1,'reason':_0x2707da[_0x44ea6a(0x260,0x285)],'detail':_0x2707da[_0x489685(0x487,0x45c)](_0x2707da[_0x489685(0xd9,0x25e)](_0x2707da[_0x44ea6a(0x1ce,0x1a8)](_0x489685(0x3f8,0x37d)+_0x44ea6a(0x2b3,0x2e3),_0x23a6a3[_0x44ea6a(0x18c,0x15a)][_0x489685(0x652,0x490)](','))+_0x2707da[_0x44ea6a(0x1bb,0x1b4)],_0x38060a[_0x44ea6a(0x1ca,0x15a)][_0x44ea6a(0x2ba,0x39d)](',')),']')};for(var _0x38b217=kwArtistTokens(_0x1cd78f&&_0x1cd78f[_0x44ea6a(-0x85,0xc7)]),_0x50c393=kwArtistTokens(_0xe6e112&&_0xe6e112[_0x489685(0x362,0x1ba)]),_0x18f002=!0x1,_0x26b756=0x0;_0x2707da[_0x44ea6a(0x1b4,0x89)](_0x26b756,_0x38b217[_0x44ea6a(0x2ce,0x1af)])&&!_0x18f002;_0x26b756++)for(var _0x220420=0x0;_0x220420<_0x50c393[_0x489685(0x34c,0x2a2)];_0x220420++)if(_0x38b217[_0x26b756]&&_0x2707da[_0x489685(0x3d2,0x245)](_0x38b217[_0x26b756],_0x50c393[_0x220420])){_0x18f002=!0x0;break;}if(!_0x18f002)return{'pass':!0x1,'reason':_0x2707da[_0x489685(0x28,0x13c)],'detail':_0x2707da[_0x44ea6a(-0xd2,0xcd)](_0x2707da[_0x44ea6a(0x2e7,0x250)](_0x2707da[_0x489685(0x2fc,0x49e)](_0x489685(0x2f0,0x2f7),_0x1cd78f&&_0x1cd78f[_0x44ea6a(-0xb4,0xc7)]),_0x489685(0x1da,0x274))+(_0xe6e112&&_0xe6e112[_0x489685(0x248,0x1ba)]),']')};var _0x54c382=parseInt(_0x1cd78f&&_0x1cd78f[_0x489685(0x549,0x43f)],0xa)||0x0,_0x2b130c=_0x2707da[_0x489685(0x542,0x3d8)](parseInt,_0xe6e112&&_0xe6e112[_0x44ea6a(0x326,0x34c)],0xa)||0x0;return _0x54c382>0x0&&_0x2707da[_0x489685(0x31e,0x29c)](_0x2b130c,0x0)&&_0x2707da[_0x489685(0x198,0x350)](Math[_0x44ea6a(0x1c7,0x194)](_0x2b130c-_0x54c382),_0x54c382)>0.1?{'pass':!0x1,'reason':_0x2707da[_0x489685(0x10b,0x29a)],'detail':_0x2707da[_0x489685(0x2eb,0x1d2)](_0x2707da[_0x489685(0x2e1,0x49e)](_0x2707da[_0x44ea6a(0x0,0x17a)](_0x489685(0x13f,0x15c)+'\x20'+_0x54c382,_0x2707da[_0x44ea6a(0x18a,0x17f)]),_0x2b130c),'s')}:{'pass':!0x0,'reason':'ok'};}function pickKuwoVerifiedRid(_0x10f6c2,_0x51e0c0){var _0x97b6b5={'fReUE':_0x1d594a(0x523,0x42b)+'1','VbxcI':function(_0x35163e,_0x1f0357){return _0x35163e!==_0x1f0357;},'bAxke':_0x1d594a(0x208,0x343)+_0x1d594a(0x358,0x2c4),'IBUuE':function(_0x3e7283,_0x42058c){return _0x3e7283>_0x42058c;},'lxbgh':function(_0x4a7918,_0x1c8d3f){return _0x4a7918===_0x1c8d3f;},'YdllA':_0x142f85(0x1ad,0x179),'mWfAs':function(_0x5b01ef,_0x5ddec8){return _0x5b01ef+_0x5ddec8;},'jymSV':function(_0x20734f,_0x1a8832){return _0x20734f+_0x1a8832;},'gxzWG':function(_0x58c7ae,_0x53e556){return _0x58c7ae+_0x53e556;},'aExks':function(_0x5f321a,_0x439fdc){return _0x5f321a+_0x439fdc;},'qvRaB':function(_0x35075c,_0x56c63a){return _0x35075c+_0x56c63a;},'rKBrz':function(_0x3d0c20,_0x477ec0){return _0x3d0c20/_0x477ec0;},'SPfMe':function(_0x5bd430,_0x415d45){return _0x5bd430-_0x415d45;},'CXAxP':function(_0x285505,_0x4b64dd){return _0x285505-_0x4b64dd;}},_0x2312da=_0x97b6b5[_0x1d594a(0x27e,0x316)][_0x142f85(-0x31,0xf9)]('|');function _0x142f85(_0x255b6f,_0x2611d8){return _0xee8139(_0x255b6f,_0x2611d8- -0x68);}var _0x5744f1=0x0;function _0x1d594a(_0x59e02e,_0x26f5c5){return _0xee8139(_0x26f5c5,_0x59e02e-0x2fb);}while(!![]){switch(_0x2312da[_0x5744f1++]){case'0':if(_0x97b6b5[_0x142f85(-0x176,-0x163)](null,_0x162815))return _0x162815;continue;case'1':throw RESOLVE_STATS[_0x142f85(0x14,0x18d)+_0x1d594a(0x3f9,0x3ab)+'ed']=(RESOLVE_STATS[_0x142f85(0x343,0x18d)+_0x1d594a(0x3f9,0x4a1)+'ed']||0x0)+0x1,new Error(_0x1d594a(0x1dd,0x275)+_0x142f85(-0x234,-0x76)+_0x1d594a(0x27f,0x358)+_0x142f85(0x78,0xe5)+'l\x20'+_0x10f6c2[_0x1d594a(0x33f,0x2cd)]+_0x97b6b5[_0x142f85(-0x30,-0x3)]+_0x13e73b[_0x142f85(0x91,0x1ca)](';\x20'));continue;case'2':for(var _0x23ad16={'title':_0x51e0c0&&(_0x51e0c0[_0x142f85(-0x1e4,-0x69)]||_0x51e0c0[_0x142f85(-0x2c,0xf7)])||'','artist':_0x51e0c0&&_0x51e0c0[_0x142f85(-0x193,-0x10c)]||'','duration':_0x51e0c0&&_0x51e0c0[_0x1d594a(0x4dc,0x341)]||0x0},_0x41b2bb=parseInt(_0x23ad16[_0x142f85(0x272,0x179)],0xa)||0x0,_0x13e73b=[],_0x1fd6bd=[],_0x162815=null,_0x4610e6=0x0;_0x4610e6<_0x10f6c2[_0x1d594a(0x33f,0x3bc)];_0x4610e6++){var _0x30393f=kuwoSameSongCheck(_0x23ad16,_0x10f6c2[_0x4610e6]),_0x418e5a=parseInt(_0x10f6c2[_0x4610e6][_0x1d594a(0x4dc,0x49a)],0xa)||0x0;if(_0x30393f[_0x1d594a(0x493,0x5cd)]){if(_0x41b2bb>0x0&&_0x97b6b5[_0x142f85(0x274,0x118)](_0x418e5a,0x0))return _0x10f6c2[_0x4610e6][_0x1d594a(0x458,0x486)];_0x97b6b5[_0x142f85(0x1d2,0xcc)](null,_0x162815)&&(_0x162815=_0x10f6c2[_0x4610e6][_0x142f85(-0x76,0xf5)]);}else _0x97b6b5[_0x142f85(-0x169,-0x163)](_0x97b6b5[_0x142f85(-0x1a,0x140)],_0x30393f[_0x142f85(-0x13f,-0x29)])?_0x13e73b[_0x142f85(0x62,0x183)](_0x97b6b5[_0x142f85(-0x118,-0x5a)](_0x97b6b5[_0x142f85(0x19,0x1aa)](_0x97b6b5[_0x1d594a(0x309,0x432)](_0x97b6b5[_0x142f85(0xc2,0x1b9)](_0x97b6b5[_0x142f85(-0x36,-0xc4)](_0x97b6b5[_0x142f85(-0x1be,-0x126)](_0x97b6b5[_0x1d594a(0x50d,0x699)]('#'+_0x4610e6,'[')+_0x10f6c2[_0x4610e6][_0x1d594a(0x45a,0x543)],'|'),_0x10f6c2[_0x4610e6][_0x142f85(0x4e,-0x10c)]),']\x20'),_0x30393f[_0x1d594a(0x33a,0x3d3)])+'(',_0x30393f[_0x1d594a(0x233,0x3da)]),')')):_0x1fd6bd[_0x142f85(0x156,0x183)]({'rid':_0x10f6c2[_0x4610e6][_0x1d594a(0x458,0x384)],'dev':_0x97b6b5[_0x1d594a(0x47b,0x517)](_0x41b2bb,0x0)?_0x97b6b5[_0x142f85(0x11d,0x9d)](Math[_0x1d594a(0x324,0x49a)](_0x97b6b5[_0x142f85(0xfc,-0x16)](_0x418e5a,_0x41b2bb)),_0x41b2bb):0x0});}continue;case'3':if(_0x1fd6bd[_0x142f85(0x19b,-0x24)])return _0x1fd6bd[_0x1d594a(0x2c1,0x203)](function(_0x196977,_0x1ca880){function _0x398072(_0x1457b2,_0xb3a191){return _0x1d594a(_0xb3a191-0x37c,_0x1457b2);}function _0x3263e6(_0xf57c87,_0x16cd1b){return _0x1d594a(_0xf57c87-0xe6,_0x16cd1b);}return _0x4392fe[_0x398072(0x7fe,0x716)](_0x196977[_0x398072(0x497,0x5a6)],_0x1ca880[_0x3263e6(0x310,0x234)]);}),RESOLVE_STATS[_0x142f85(0x323,0x1da)+_0x142f85(0xfb,0x1f8)+_0x142f85(-0x25f,-0xec)]=(RESOLVE_STATS[_0x142f85(0x2c3,0x1da)+_0x142f85(0x5c,0x1f8)+_0x142f85(-0x276,-0xec)]||0x0)+0x1,_0x1fd6bd[0x0][_0x142f85(-0x32,0xf5)];continue;case'4':var _0x4392fe={'HfUCE':function(_0x418b55,_0x47b1d3){function _0x321e8f(_0x58080c,_0x3691d3){return _0x1d594a(_0x3691d3-0x6d,_0x58080c);}return _0x97b6b5[_0x321e8f(0x49f,0x4da)](_0x418b55,_0x47b1d3);}};continue;}break;}}function searchKuwoVerifiedRid(_0x25f084,_0xc7f9c2){function _0x695d1a(_0x32cf1c,_0x45ed1c){return _0x302b75(_0x45ed1c,_0x32cf1c- -0x409);}var _0x4c3265={'nguME':_0x1e4b37(0x28,-0x3d)+_0x1e4b37(-0x52,0x144)+_0x1e4b37(0x1f4,0xf0),'KTWXW':function(_0x2ef2c8,_0x5b9ac9,_0x2cebed){return _0x2ef2c8(_0x5b9ac9,_0x2cebed);}};function _0x1e4b37(_0x12aec0,_0x521fd1){return _0x302b75(_0x12aec0,_0x521fd1- -0x5b2);}return searchKuwoCandidates(_0xc7f9c2)[_0x695d1a(0x28f,0x26d)](function(_0x200ff0){function _0x49dde0(_0x31b2a2,_0x3c78af){return _0x695d1a(_0x3c78af-0x5ad,_0x31b2a2);}if(!_0x200ff0[_0x15d2f0(0x688,0x74f)])throw new Error(_0x4c3265[_0x49dde0(0x7af,0x700)]);function _0x15d2f0(_0x482517,_0x4e8541){return _0x695d1a(_0x482517-0x562,_0x4e8541);}return _0x4c3265[_0x15d2f0(0x584,0x437)](pickKuwoVerifiedRid,_0x200ff0,_0x25f084);});}function searchKuwoVerifiedRidCached(_0x3db25,_0x4153f4){function _0x595001(_0x3df157,_0x2a51c2){return _0x302b75(_0x3df157,_0x2a51c2-0xda);}var _0x46a1be={'qBwAM':function(_0x47bb55,_0x17ab38,_0xa964fc){return _0x47bb55(_0x17ab38,_0xa964fc);},'mhHGH':function(_0x13ed82,_0x9e4a23){return _0x13ed82+_0x9e4a23;}};function _0x13d3b6(_0x3fa47a,_0x3006c5){return _0x302b75(_0x3006c5,_0x3fa47a- -0x99);}var _0x11b03c=_0x46a1be[_0x595001(0x654,0x581)](_0x46a1be[_0x595001(0x692,0x581)](_0x4153f4,'|'),parseInt(_0x3db25&&_0x3db25[_0x595001(0x615,0x7a6)],0xa)||0x0),_0x1d8f98=kwRidCacheGet(_0x11b03c);return _0x1d8f98?Promise[_0x13d3b6(0x67c,0x70c)](_0x1d8f98):searchKuwoVerifiedRid(_0x3db25,_0x4153f4)[_0x13d3b6(0x5ff,0x61e)](function(_0x4141a5){function _0x24b127(_0x364933,_0x15d532){return _0x595001(_0x15d532,_0x364933-0x3b);}return _0x46a1be[_0x24b127(0x674,0x51f)](kwRidCachePut,_0x11b03c,_0x4141a5),_0x4141a5;});}function kuwoOfficialResolve(_0x5eed99,_0x1cbecc,_0x3a5c38,_0xc1403c){var _0x51be14={'orYon':function(_0x8a721d,_0x5c9344){return _0x8a721d!==_0x5c9344;},'MaXuV':_0x29aba1(0x18b,0x110)+_0x70324b(0x1fc,0xf3)+_0x29aba1(0x1d7,0x12a),'eBsmv':function(_0x4c67ab,_0x2818a5){return _0x4c67ab===_0x2818a5;},'ZgWPV':_0x29aba1(0xae,0x170),'tPZIK':function(_0x16e2cc,_0x46397a){return _0x16e2cc>_0x46397a;},'jTiZC':function(_0x23ac90,_0x250892){return _0x23ac90<_0x250892;},'wtFdl':function(_0x35c36d,_0x1b7fae){return _0x35c36d+_0x1b7fae;},'OKCUY':_0x29aba1(0x1ff,0x129),'ULyVO':function(_0xf79c19,_0x4dbb27){return _0xf79c19>=_0x4dbb27;},'LNLBp':_0x29aba1(0x21d,0x1d5),'DZkga':function(_0x46ee9d,_0x2415d4){return _0x46ee9d===_0x2415d4;},'JBpKW':function(_0x51c34e,_0x4cd993){return _0x51c34e+_0x4cd993;},'BIvhW':_0x29aba1(0x251,0x3a7)+_0x29aba1(0x1a0,0x145),'QqSRf':_0x29aba1(0x139,0x248)+_0x70324b(-0x164,-0x66)+_0x70324b(0x109,-0x11)+_0x70324b(-0x4,-0x12c)+_0x29aba1(0xf6,0x1c4),'Jrmgf':_0x70324b(0x1f,-0x20),'mnhkh':_0x29aba1(0x1d2,0x2af),'RKnqH':_0x70324b(-0x5e,0x81),'vwbCB':function(_0x5181f1,_0x8bd3ba){return _0x5181f1+_0x8bd3ba;},'LyelR':function(_0x178fe4,_0x33e675){return _0x178fe4+_0x33e675;},'vzCFp':_0x29aba1(0x2a2,0x1de)+_0x29aba1(0x205,0x273)+_0x70324b(-0x10f,0xb)+_0x70324b(0x338,0x194)+_0x70324b(0x22,0x96)+')'};function _0x29aba1(_0x5de4e9,_0x3dc75c){return _0xee8139(_0x5de4e9,_0x3dc75c-0x21e);}var _0x3e2fbe,_0x4e3cfb=KUWO_BR[_0x3a5c38]||KUWO_BR[_0x70324b(-0x1a2,-0xb2)];function _0x70324b(_0x5b3066,_0x47c078){return _0xee8139(_0x5b3066,_0x47c078- -0x46);}return _0x3e2fbe=_0x51be14[_0x70324b(0x234,0x70)](_0x70324b(-0x29,-0x81),_0xc1403c)?{'f':_0x29aba1(0x277,0x244),'type':_0x70324b(-0x14d,0x67)+_0x29aba1(0x242,0xff)+_0x29aba1(0x4cc,0x47b),'br':_0x4e3cfb,'rid':_0x1cbecc,'user':_0x51be14[_0x29aba1(0x48b,0x434)](_0x51be14[_0x29aba1(0x342,0x2c9)],Date[_0x29aba1(0xd6,0x161)]()),'source':_0x51be14[_0x70324b(0x15e,0xe)],'from':'PC'}:{'f':_0x51be14[_0x29aba1(0x4f,0x12f)],'type':_0x70324b(0x11f,0x67)+_0x70324b(-0x54,-0x165)+_0x70324b(0x254,0x217),'br':_0x4e3cfb,'rid':_0x1cbecc,'user':0x0,'android_id':0x0,'prod':_0x29aba1(0x1fc,0x248)+_0x70324b(0x13c,-0x16)+_0x29aba1(0x447,0x2ab),'corp':_0x51be14[_0x29aba1(0x32e,0x41e)],'vipver':_0x29aba1(0x139,0x29b),'source':_0x29aba1(0x2ba,0x248)+_0x29aba1(0x2d3,0x24e)+_0x70324b(0x32,-0x63)+_0x70324b(0x6,0xb6)+_0x29aba1(0x22c,0x165)+_0x29aba1(0x1a3,0x22a),'notrace':0x0,'sig':0x0,'priority':_0x51be14[_0x29aba1(0x404,0x2bb)],'loginUid':0x0,'network':_0x29aba1(0x7b,0x236),'loginSid':0x0,'mode':_0x29aba1(0x443,0x2a6)},axios[_0x29aba1(0x22a,0x1c1)](_0x51be14[_0x70324b(-0xc8,0x8b)](_0x51be14[_0x29aba1(0x2fc,0x147)](_0x51be14[_0x29aba1(0x1f7,0x14b)],_0x5eed99),_0x70324b(0x161,0x20)),{'params':_0x3e2fbe,'timeout':SOURCE_TIMEOUT,'headers':{'User-Agent':_0x51be14[_0x70324b(-0xd4,0x68)]}})[_0x29aba1(0x526,0x3cb)](function(_0x42ee87){var _0x42fad7=_0x42ee87[_0x49f1c8(0x1f1,0x2e8)]&&_0x42ee87[_0x49f1c8(0x1f1,0xee)][_0x812e29(-0x12b,-0x14)];function _0x49f1c8(_0x2ab189,_0x243a11){return _0x70324b(_0x243a11,_0x2ab189-0x1c7);}if(!_0x42ee87[_0x812e29(0x175,-0x14)]||_0x51be14[_0x49f1c8(0x132,0x13)](0xc8,_0x42ee87[_0x49f1c8(0x1f1,0x11b)][_0x812e29(-0x127,-0xc0)])||!_0x42fad7||!_0x42fad7[_0x812e29(-0x100,0xa3)])throw new Error(_0x51be14[_0x812e29(0x8d,0xd3)]);function _0x812e29(_0x57a36a,_0x34f41b){return _0x70324b(_0x57a36a,_0x34f41b- -0x3e);}if((_0x812e29(0x80,0xa)===_0x3a5c38||_0x49f1c8(0x2a7,0x35b)===_0x3a5c38)&&_0x42fad7[_0x49f1c8(0x35c,0x2c9)]&&_0x49f1c8(0x23d,0x16d)!==_0x42fad7[_0x49f1c8(0x35c,0x1bb)])throw new Error(_0x812e29(-0xb5,-0x192)+_0x812e29(-0xb9,0x6b)+_0x49f1c8(0x2c7,0x134)+_0x812e29(-0xa3,0x25)+_0x42fad7[_0x812e29(0x1ec,0x157)]);if(_0x51be14[_0x49f1c8(0x3cc,0x309)](_0x51be14[_0x49f1c8(0x367,0x2dc)],_0x3a5c38)&&_0x42fad7[_0x49f1c8(0x35c,0x203)]&&_0x812e29(0x74,-0xd4)!==_0x42fad7[_0x49f1c8(0x35c,0x520)])throw new Error(_0x812e29(0x2,-0x192)+_0x812e29(0x1ce,0x6d)+_0x812e29(0xec,0x198)+_0x49f1c8(0x37e,0x2e3)+_0x49f1c8(0xdf,0x23d)+_0x42fad7[_0x812e29(0x139,0x157)]);if(_0x812e29(-0x161,-0x132)===_0x3a5c38&&_0x51be14[_0x49f1c8(0x392,0x262)](_0x42fad7[_0x49f1c8(0x248,0x3ee)],0x0)&&_0x51be14[_0x812e29(-0x178,-0x104)](_0x42fad7[_0x812e29(-0x138,0x43)],0x140))throw new Error(_0x51be14[_0x812e29(-0xd,0x1)](_0x49f1c8(0x73,-0x16)+_0x812e29(0xcc,0x6d)+_0x49f1c8(0x2e3,0x207)+_0x49f1c8(0x395,0x52d)+_0x49f1c8(0xb4,0xc),_0x42fad7[_0x49f1c8(0x248,0x331)]));if(_0x42fad7[_0x812e29(0x312,0x15d)]&&_0x42fad7[_0x812e29(0xf1,0x15d)]>0x0&&_0x51be14[_0x49f1c8(0x101,-0x7a)](_0x42fad7[_0x49f1c8(0x362,0x1e4)],0x3c))throw new Error(_0x812e29(-0x1ff,-0x192)+_0x812e29(-0x141,-0xca)+_0x49f1c8(0x112,0x1a2)+_0x812e29(-0x26b,-0x106));var _0x37d80c=_0x812e29(-0x3c,0x38)===_0x42fad7[_0x49f1c8(0x35c,0x398)]?_0x812e29(-0x145,0x38):_0x42fad7[_0x49f1c8(0x248,0x1e3)]>=0x140?_0x51be14[_0x49f1c8(0x144,0x229)]:_0x51be14[_0x49f1c8(0x34f,0x3eb)](_0x42fad7[_0x812e29(0x14,0x43)],0xc0)?_0x812e29(0x8a,-0x34):_0x49f1c8(0x3e0,0x51e);return{'url':String(_0x42fad7[_0x49f1c8(0x2a8,0x163)])[_0x49f1c8(0x239,0x395)](/^http:\/\//i,_0x51be14[_0x812e29(-0x1da,-0x157)]),'actualQuality':_0x37d80c};});}function kuwoDesResolve(_0xe38b65,_0x29630e,_0xe3787a){function _0x422c1a(_0x425f8f,_0x1110fc){return _0x302b75(_0x425f8f,_0x1110fc- -0x2cd);}function _0x194d02(_0x136630,_0x3b8745){return _0x302b75(_0x3b8745,_0x136630- -0x2d1);}var _0x3cbf6d={'dBTqI':_0x422c1a(0x1fe,0x202),'zOScl':function(_0x391815,_0x29281f){return _0x391815===_0x29281f;},'dpWQd':_0x194d02(0x2d6,0x474),'StVJR':function(_0x535d99,_0x339f3a){return _0x535d99>=_0x339f3a;},'ETLNJ':_0x422c1a(0x2ed,0x129),'aGxAx':_0x422c1a(0x202,0x26e),'llJFS':_0x422c1a(0x346,0x47d),'Okwuv':function(_0x4e988d,_0x1d80d4){return _0x4e988d(_0x1d80d4);},'DFMDB':function(_0x364c7c,_0x2e9622){return _0x364c7c+_0x2e9622;},'nKRDe':_0x194d02(0x193,0x217)+_0x422c1a(0x4ea,0x436)+_0x422c1a(0x46a,0x374)+_0x422c1a(0x32a,0x1df),'xtXhx':_0x194d02(0x193,0x7e)+_0x194d02(0x396,0x4a0),'ZiQdi':function(_0x129e8d,_0x42533b,_0x21f8c7){return _0x129e8d(_0x42533b,_0x21f8c7);},'efVtg':function(_0x4471d2,_0x2871b5){return _0x4471d2(_0x2871b5);},'LWPQE':function(_0x5b4a2b,_0x13e80b){return _0x5b4a2b===_0x13e80b;},'YxVDc':_0x194d02(0x2a8,0x267),'KwMjt':_0x422c1a(0x190,0x344),'TOcAv':_0x422c1a(0x206,0x1ce),'zMTWV':function(_0x5db273,_0x95a5c1){return _0x5db273+_0x95a5c1;},'aIZrV':function(_0x2211d3,_0x3a3aee){return _0x2211d3+_0x3a3aee;},'rmbTe':_0x194d02(0x414,0x5d7),'ibSyF':function(_0x4863c9,_0x205ed3){return _0x4863c9+_0x205ed3;},'mKRoE':_0x422c1a(0x25b,0x226)+_0x194d02(0x306,0x30b)+_0x194d02(0x2ac,0x287)+_0x422c1a(0x3c1,0x248)+_0x194d02(0x19b,0x2c6)+_0x194d02(0x366,0x393)+_0x422c1a(0x2c7,0x10a)+_0x194d02(0x13b,0x3e)+_0x422c1a(0x7f,0x220)+_0x422c1a(0x386,0x2cb)+_0x194d02(0x13c,0x2f8)+_0x422c1a(0x21b,0x271)+'t=','tKyik':_0x422c1a(-0x26,0x11e)},_0x3b841a,_0x5f44bd=_0x3cbf6d[_0x422c1a(0x42b,0x3ce)]===_0x29630e||_0x3cbf6d[_0x422c1a(0x339,0x3d4)](_0x422c1a(0x3e5,0x344),_0x29630e)?_0x194d02(0x2d6,0x455):_0x3cbf6d[_0x194d02(0x416,0x4d9)];return _0x3b841a=_0x194d02(0x1df,0x396)===_0xe3787a?_0x3cbf6d[_0x422c1a(0x2ac,0x2fd)](_0x3cbf6d[_0x194d02(0x1d2,0x1ee)](_0x422c1a(0x48,0x1f9)+_0x194d02(0x3a2,0x4e6)+_0x194d02(0x1b4,0x19b)+Date[_0x422c1a(0x22b,0x161)]()+(_0x422c1a(0x1a0,0x261)+_0x422c1a(0x391,0x296)+_0x422c1a(0x2fd,0x1c6)+_0x422c1a(0x3a3,0x31b)+_0x194d02(0x3f0,0x481)+_0x194d02(0x2d7,0x3f9)+_0x422c1a(0x5c3,0x44c)+_0x194d02(0x355,0x2c2)+_0x422c1a(0x2e,0x16e)+_0x422c1a(0x327,0x319)+_0x194d02(0x10e,-0x6)+_0x194d02(0x373,0x2df)),_0x5f44bd)+_0x3cbf6d[_0x194d02(0x293,0x39a)],_0xe38b65):_0x3cbf6d[_0x422c1a(0x37a,0x355)](_0x3cbf6d[_0x422c1a(0x617,0x470)]+_0x5f44bd,_0x422c1a(0x549,0x418))+_0xe38b65,axios[_0x422c1a(0x25b,0x1c1)](_0x194d02(0x1d1,0x308)+_0x194d02(0x177,0x68)+_0x194d02(0x170,0x28a)+_0x422c1a(0x2d7,0x341),{'params':{'f':_0x422c1a(0x257,0x2af),'q':kuwoEncryptQuery(_0x3b841a,_0x3cbf6d[_0x422c1a(0x158,0x251)])},'timeout':SOURCE_TIMEOUT,'headers':{'User-Agent':_0x194d02(0x1e4,0x94)+_0x422c1a(0x95,0x191)}})[_0x194d02(0x3c7,0x279)](function(_0x540154){var _0x129baa=(_0x2b8cf4(0x365,0x3b2)+_0x18b43e(0x849,0x6d9))[_0x18b43e(0x7df,0x888)]('|'),_0x2b37c2=0x0;function _0x2b8cf4(_0x46a596,_0x546db0){return _0x422c1a(_0x46a596,_0x546db0-0x147);}function _0x18b43e(_0x14e5a3,_0x279e2d){return _0x422c1a(_0x279e2d,_0x14e5a3-0x460);}while(!![]){switch(_0x129baa[_0x2b37c2++]){case'0':var _0x439c66=_0x3cbf6d[_0x2b8cf4(0x208,0x3b1)]==typeof _0x540154[_0x2b8cf4(0x34d,0x3d5)]?_0x540154[_0x2b8cf4(0x321,0x3d5)]:String(_0x540154[_0x2b8cf4(0x367,0x3d5)]||''),_0x3dcd30=_0x439c66[_0x2b8cf4(0x2f7,0x49b)](/(?:^|\n)url=([^\r\n]+)/),_0xdd49c=_0x439c66[_0x18b43e(0x7b4,0x808)](/(?:^|\n)format=([^\r\n]+)/),_0x503ea1=_0x439c66[_0x2b8cf4(0x470,0x49b)](/(?:^|\n)bitrate=([^\r\n]+)/),_0x32a5aa=_0x3dcd30?String(_0x3dcd30[0x1])[_0x18b43e(0x809,0x695)]():'';continue;case'1':return _0x29932f=_0x3cbf6d[_0x18b43e(0x5d1,0x718)](_0x2b8cf4(0x590,0x421),_0x5f44bd)?_0x3cbf6d[_0x18b43e(0x8e4,0xaa8)]:_0x3cbf6d[_0x2b8cf4(0x5ea,0x474)](_0x4e4031,0x140)?_0x3cbf6d[_0x2b8cf4(0x42a,0x3f8)]:_0x4e4031>=0xc0?_0x3cbf6d[_0x18b43e(0x89c,0x787)]:_0x3cbf6d[_0x18b43e(0x7b6,0x7d1)],{'url':_0x3cbf6d[_0x18b43e(0x861,0x7cd)](String,_0x32a5aa)[_0x18b43e(0x736,0x891)](/^http:\/\//i,_0x18b43e(0x635,0x4bf)),'actualQuality':_0x29932f};case'2':if(_0x3cbf6d[_0x2b8cf4(0x248,0x2b8)](_0x2b8cf4(0x1ef,0x2b7),_0x29630e)&&_0x4e4031>0x0&&_0x4e4031<0x140)throw new Error(_0x3cbf6d[_0x2b8cf4(0x2be,0x36f)](_0x3cbf6d[_0x2b8cf4(0x49c,0x5a3)],_0x4e4031));continue;case'3':if(!_0x32a5aa||!/^http/i[_0x2b8cf4(0x298,0x385)](_0x32a5aa))throw new Error(_0x3cbf6d[_0x18b43e(0x72e,0x6f4)]);continue;case'4':var _0x29932f,_0x4e4031=_0x3cbf6d[_0x2b8cf4(0x393,0x4f1)](parseInt,_0x503ea1?_0x503ea1[0x1]:'0',0xa)||0x0;continue;case'5':var _0x56513c=_0xdd49c?_0x3cbf6d[_0x2b8cf4(0x2bd,0x384)](String,_0xdd49c[0x1])[_0x2b8cf4(0x59b,0x4f0)]():'';continue;case'6':if((_0x3cbf6d[_0x18b43e(0x834,0x740)](_0x3cbf6d[_0x2b8cf4(0x37d,0x515)],_0x29630e)||_0x3cbf6d[_0x2b8cf4(0x68f,0x51b)](_0x3cbf6d[_0x18b43e(0x80e,0x87a)],_0x29630e))&&_0x2b8cf4(0x2d4,0x421)!==_0x56513c)throw new Error(_0x3cbf6d[_0x2b8cf4(0x382,0x36f)](_0x18b43e(0x5f7,0x5db)+_0x18b43e(0x6dc,0x527)+_0x2b8cf4(0x3d1,0x4a4)+':\x20',_0x56513c));continue;}break;}});}function resolveKuwoFallback(_0x2bc7cf,_0x4636d2){function _0x43094f(_0x11261a,_0xf0e0b2){return _0x302b75(_0xf0e0b2,_0x11261a- -0xc0);}function _0x38fa82(_0x15696e,_0x293be7){return _0x302b75(_0x293be7,_0x15696e- -0x193);}var _0xcdcd61={'tVHAQ':function(_0x5b7e41,_0x24fa25){return _0x5b7e41+_0x24fa25;},'HEJpV':function(_0x5123fc,_0x20ca73){return _0x5123fc(_0x20ca73);},'xQmyT':function(_0x28d21e,_0x336be3,_0x4d4bf3){return _0x28d21e(_0x336be3,_0x4d4bf3);},'gaVVu':function(_0x1c495e,_0x249b32){return _0x1c495e+_0x249b32;},'IteBL':function(_0xb3008a,_0x441445,_0x50ecf2,_0x1ac76d){return _0xb3008a(_0x441445,_0x50ecf2,_0x1ac76d);},'OlAuM':_0x38fa82(0x54c,0x4e9)+_0x43094f(0x5f7,0x701)+'ut','iLBIl':_0x38fa82(0x418,0x53f)+_0x38fa82(0x522,0x6c6)+'n'},_0x4c107e=(_0x38fa82(0x4a1,0x63b)+'2')[_0x43094f(0x58c,0x649)]('|'),_0x35e0b8=0x0;while(!![]){switch(_0x4c107e[_0x35e0b8++]){case'0':if(!_0x4b60a3)return Promise[_0x38fa82(0x49c,0x3f8)](new Error(_0xcdcd61[_0x38fa82(0x55b,0x580)](_0x38fa82(0x585,0x616)+_0x43094f(0x5c5,0x401)+_0x38fa82(0x476,0x43c),_0x4636d2)));continue;case'1':var _0x375a6f=_0x2bc7cf&&(_0x2bc7cf[_0x38fa82(0x357,0x4f0)]||_0x2bc7cf[_0x38fa82(0x4b7,0x544)])?_0xcdcd61[_0x43094f(0x423,0x3d6)](String,_0x2bc7cf[_0x43094f(0x42a,0x40d)]||_0x2bc7cf[_0x38fa82(0x4b7,0x312)]):'',_0x300cd6=_0x2bc7cf&&_0x2bc7cf[_0x43094f(0x387,0x221)]?_0xcdcd61[_0x43094f(0x423,0x29c)](String,_0x2bc7cf[_0x43094f(0x387,0x1cb)]):'';continue;case'2':return _0x375a6f?_0xcdcd61[_0x43094f(0x5cf,0x544)](searchKuwoVerifiedRidCached,_0x2bc7cf,_0x300cd6?_0xcdcd61[_0x38fa82(0x48a,0x318)](_0x375a6f+'\x20',_0x300cd6):_0x375a6f)[_0x43094f(0x5d8,0x44c)](function(_0x1ceff4){function _0x4e0999(_0x390741,_0x648355){return _0x38fa82(_0x390741- -0x445,_0x648355);}function _0x1c162b(_0x548c60,_0xd518bf){return _0x38fa82(_0x548c60-0x33c,_0xd518bf);}return _0x44ca4b[_0x1c162b(0x8e4,0x8d9)](raceSuccess,(_0x1c162b(0x722,0x6f0)===_0x4b60a3?[_0x44ca4b[_0x4e0999(0xc4,-0x2f)](kuwoDesResolve,_0x1ceff4,_0x4e0999(-0x5f,0x53),_0x1c162b(0x7c9,0x6c6)),kuwoDesResolve(_0x1ceff4,_0x1c162b(0x722,0x7ae),_0x4e0999(-0x128,-0x58)),_0x44ca4b[_0x4e0999(-0x93,0x60)](kuwoOfficialResolve,_0x1c162b(0x80b,0x80b)+_0x1c162b(0x871,0x8a5),_0x1ceff4,_0x4e0999(-0x5f,-0x88)),kuwoOfficialResolve(_0x44ca4b[_0x1c162b(0x8a1,0x94a)],_0x1ceff4,_0x44ca4b[_0x4e0999(0x7a,0x6d)]),_0x44ca4b[_0x1c162b(0x6b9,0x698)](kuwoOfficialResolve,_0x1c162b(0x5f1,0x68f)+_0x4e0999(-0x110,-0x22d),_0x1ceff4,_0x1c162b(0x722,0x6d4),_0x1c162b(0x659,0x562))]:[kuwoOfficialResolve(_0x4e0999(0x8a,0x168)+_0x1c162b(0x871,0x75c),_0x1ceff4,_0x4b60a3),_0x44ca4b[_0x4e0999(-0x93,-0xb3)](kuwoOfficialResolve,_0x4e0999(-0x2d,0x129)+_0x4e0999(0xdd,0x271)+'n',_0x1ceff4,_0x4b60a3),kuwoOfficialResolve(_0x44ca4b[_0x1c162b(0x642,0x52c)],_0x1ceff4,_0x4b60a3,_0x4e0999(-0x128,-0x12e))])[_0x4e0999(-0x1db,-0xca)](function(_0x56f687){function _0x39cd3b(_0x32d7b0,_0x286f56){return _0x4e0999(_0x32d7b0-0x92,_0x286f56);}function _0x54c5af(_0x5c246e,_0x5a38ba){return _0x4e0999(_0x5a38ba-0x2d3,_0x5c246e);}return _0x44ca4b[_0x39cd3b(0x156,0x27)](withTimeout,_0x56f687,RACE_BUDGET_MS,_0x44ca4b[_0x54c5af(0x147,0x14f)]);}));})[_0x38fa82(0x505,0x4a8)](function(_0x4da770){function _0x55556b(_0x2baf59,_0x1dee32){return _0x38fa82(_0x1dee32- -0x31d,_0x2baf59);}function _0x4be9e0(_0x199305,_0x38cea4){return _0x38fa82(_0x199305- -0x3b0,_0x38cea4);}return{'url':_0x4da770[_0x4be9e0(0xcf,0x271)],'actualQuality':_0x4da770[_0x4be9e0(0x13d,0x242)+_0x4be9e0(-0x70,-0x172)],'channel':_0x4be9e0(0x1ff,0x6a)+_0x4be9e0(-0x151,-0x77)};}):Promise[_0x43094f(0x56f,0x471)](new Error(_0x43094f(0x5f2,0x5d9)+_0x38fa82(0x242,0x15e)+_0x38fa82(0x3f6,0x3a2)));case'3':var _0x44ca4b={'KlQyo':function(_0x1673e5,_0x4b9e27,_0x43a432,_0xffa9e9){function _0x1d905e(_0x51d0ea,_0x36084e){return _0x43094f(_0x36084e- -0x35b,_0x51d0ea);}return _0xcdcd61[_0x1d905e(0xc4,0x4a)](_0x1673e5,_0x4b9e27,_0x43a432,_0xffa9e9);},'AyOkU':_0xcdcd61[_0x38fa82(0x24f,0x25a)],'wlcBA':function(_0x47ef44,_0x386c44){function _0x41c620(_0x42a4e9,_0x1e3dd5){return _0x43094f(_0x42a4e9- -0x35d,_0x1e3dd5);}return _0xcdcd61[_0x41c620(0xc6,0x224)](_0x47ef44,_0x386c44);},'rmXRC':function(_0x4ff399,_0x112183,_0x5462b6,_0x2e415d){return _0x4ff399(_0x112183,_0x5462b6,_0x2e415d);},'aChzD':_0xcdcd61[_0x43094f(0x53f,0x6fc)],'cxwmD':_0x38fa82(0x3e6,0x291),'gHhAl':function(_0x42476a,_0x52395b,_0x43edbc,_0x5e5a81,_0x5144e0){return _0x42476a(_0x52395b,_0x43edbc,_0x5e5a81,_0x5144e0);},'xXZos':_0x43094f(0x388,0x510)+_0x43094f(0x408,0x289)};continue;case'4':var _0x4b60a3=KUWO_QUALITY_MAP[_0x4636d2];continue;}break;}}var RESOLVE_STATS={'total':0x0,'huawei':0x0,'kuwo':0x0,'kuwoVerifyRejected':0x0,'huaweiRejected':0x0};function resolveWithFallback(_0x95898a,_0x116f62){var _0x27ef8d={'vgEDY':_0x3994c2(0x758,0x826)+_0x3994c2(0x408,0x257),'gXYnw':function(_0x93b563,_0x2ea732){return _0x93b563-_0x2ea732;},'qqgaZ':_0x12d03d(0x68d,0x51b),'fYyVg':_0x3994c2(0x73c,0x65e)+_0x3994c2(0x59d,0x64e)+_0x3994c2(0x72c,0x5ef)+_0x12d03d(0x6d4,0x64d)+_0x12d03d(0x4d0,0x547)+_0x3994c2(0x51a,0x510)+'ck','ebiZC':function(_0x47c96a,_0x34ba2a){return _0x47c96a<_0x34ba2a;},'gWpAz':function(_0x4f0dbd,_0x302e2c,_0x383f30,_0x115b09){return _0x4f0dbd(_0x302e2c,_0x383f30,_0x115b09);},'UAPhy':function(_0xbe4eb7,_0x2f4b3b,_0x301263){return _0xbe4eb7(_0x2f4b3b,_0x301263);},'rLdHW':function(_0x189945,_0x5896df){return _0x189945+_0x5896df;},'dzxku':_0x12d03d(0x3b1,0x52f)+_0x12d03d(0x351,0x3b7)+_0x3994c2(0x750,0x8b3),'CPuJF':function(_0x516d28,_0x3dfab5){return _0x516d28(_0x3dfab5);}};function _0x12d03d(_0x373304,_0xf96ae5){return _0xee8139(_0x373304,_0xf96ae5-0x48d);}var _0x5cf152=(_0x12d03d(0x6e6,0x5e1)+'3')[_0x12d03d(0x7aa,0x5ee)]('|'),_0x3303d5=0x0;function _0x3994c2(_0x1010ad,_0x5b7644){return _0xee8139(_0x5b7644,_0x1010ad-0x501);}while(!![]){switch(_0x5cf152[_0x3303d5++]){case'0':var _0x231a97={'LnRkS':_0x27ef8d[_0x12d03d(0x29d,0x45b)],'BldDL':_0x3994c2(0x600,0x70d)+_0x3994c2(0x61c,0x706),'DqVtZ':function(_0x382262,_0x2e6617){function _0x1c9a8b(_0x570f31,_0x26f1d4){return _0x12d03d(_0x570f31,_0x26f1d4-0xa4);}return _0x27ef8d[_0x1c9a8b(0x29b,0x430)](_0x382262,_0x2e6617);},'TZrJs':function(_0x5023c7,_0x27d638){return _0x5023c7>_0x27d638;},'JvpAe':_0x3994c2(0x6aa,0x61d)+_0x12d03d(0x78d,0x5e0)+_0x12d03d(0x4e3,0x4dc),'xdRtL':function(_0x24439c,_0x17415c){return _0x24439c-_0x17415c;},'dsizO':function(_0x4d9f4c,_0x1e7fdd){return _0x4d9f4c+_0x1e7fdd;},'ebOup':_0x12d03d(0x50d,0x6a7)+'\x20','nKIdz':function(_0x1f2fcd,_0x4d0785,_0x35fdf1){return _0x1f2fcd(_0x4d0785,_0x35fdf1);}};continue;case'1':RESOLVE_STATS[_0x3994c2(0x665,0x523)]++;continue;case'2':if(_0x27ef8d[_0x3994c2(0x75b,0x90d)]===_0x17a0bb)_0xc23c04=Promise[_0x3994c2(0x645,0x71d)](new Error(_0x27ef8d[_0x12d03d(0x453,0x38a)]));else{var _0x20562e=_0x3043ed-Date[_0x3994c2(0x444,0x587)](),_0x488e97=_0x27ef8d[_0x12d03d(0x303,0x371)](_0x20562e,HUAWEI_TRY_TIMEOUT)?_0x20562e:HUAWEI_TRY_TIMEOUT;_0xc23c04=_0x27ef8d[_0x3994c2(0x6a6,0x534)](withTimeout,_0x27ef8d[_0x12d03d(0x705,0x5e7)](resolveHuaweiOfficial,_0x95898a,_0x116f62),_0x488e97,_0x27ef8d[_0x3994c2(0x6e0,0x798)](_0x27ef8d[_0x3994c2(0x6e0,0x77a)](_0x27ef8d[_0x12d03d(0x2d8,0x42a)],_0x488e97),'ms'));}continue;case'3':return _0xc23c04[_0x3994c2(0x6ae,0x812)](function(_0x30a1ef){function _0x23addf(_0xe374e0,_0xff93b9){return _0x12d03d(_0xff93b9,_0xe374e0-0x136);}return RESOLVE_STATS[_0x23addf(0x605,0x744)]++,_0x30a1ef;})[_0x12d03d(0x550,0x55a)](function(_0x2ff155){function _0x450455(_0x3074e1,_0x139421){return _0x12d03d(_0x139421,_0x3074e1- -0x322);}function _0x3d1ab8(_0x5cfb07,_0x36217d){return _0x12d03d(_0x36217d,_0x5cfb07-0xe7);}return RESOLVE_STATS[_0x450455(0x27b,0x169)+_0x3d1ab8(0x62f,0x4ea)]++,_0x231a97[_0x3d1ab8(0x627,0x546)](_0x3043ed,Date[_0x3d1ab8(0x4b7,0x4e8)]())<=0x1f4?Promise[_0x450455(0x2af,0x219)](new Error(_0x231a97[_0x3d1ab8(0x6f8,0x7ff)](_0x3d1ab8(0x510,0x49f)+_0x450455(0x2c0,0x31b)+'算\x20'+RESOLVE_BUDGET_MS+_0x231a97[_0x3d1ab8(0x715,0x78e)]+(_0x2ff155&&_0x2ff155[_0x3d1ab8(0x7a5,0x6fc)]),'）'))):_0x231a97[_0x450455(0x333,0x47a)](resolveKuwoFallback,_0x95898a,_0x17a0bb)[_0x3d1ab8(0x721,0x5e7)](function(_0x19d3c4){var _0x544d8a={'shJSc':_0x231a97[_0x35c99b(0x4dc,0x36d)],'ILXxK':function(_0x4e017c,_0x59d5ba,_0x2c0a3e,_0x4b8faa){return _0x4e017c(_0x59d5ba,_0x2c0a3e,_0x4b8faa);},'NEMos':function(_0x1f0b6f,_0x5f764b){return _0x1f0b6f-_0x5f764b;},'LLybp':_0x231a97[_0xfea089(-0x67,0x11a)]},_0x341044=_0x231a97[_0xfea089(-0x9c,0x20)](_0x3043ed,Date[_0x35c99b(0x292,0x109)]());function _0xfea089(_0x6d0d92,_0x11818e){return _0x3d1ab8(_0x6d0d92- -0x67c,_0x11818e);}function _0x35c99b(_0x6888b9,_0xe7a1c2){return _0x3d1ab8(_0x6888b9- -0x225,_0xe7a1c2);}return _0x231a97[_0xfea089(-0x27,0x2f)](_0x341044,SOURCE_TIMEOUT)&&(_0x341044=SOURCE_TIMEOUT),withTimeout(probeAudioHead(_0x19d3c4[_0xfea089(0x1f,-0x42)],_0x341044),_0x341044,_0x231a97[_0xfea089(-0x87,-0x177)])[_0x35c99b(0x4fc,0x550)](function(_0x3310dc){function _0xba13c0(_0x14047a,_0x1402c1){return _0xfea089(_0x14047a-0x5c6,_0x1402c1);}function _0x891aff(_0x583106,_0x2679c5){return _0xfea089(_0x2679c5-0xa0,_0x583106);}var _0x4634d9={'uWIEP':_0x544d8a[_0xba13c0(0x592,0x752)]};if(!_0x3310dc[_0xba13c0(0x69c,0x5a0)])throw new Error(_0x891aff(0x27a,0x19f)+_0x891aff(-0xf1,-0x37)+_0x891aff(-0xa5,-0x160)+'ic');return _0x544d8a[_0x891aff(0x15d,-0x12)](withTimeout,guardFullAudio(_0x19d3c4[_0x891aff(-0xd2,0xbf)],_0x95898a),_0x544d8a[_0xba13c0(0x706,0x79e)](_0x3043ed,Date[_0x891aff(0xa0,-0x125)]()),_0x544d8a[_0x891aff(-0x173,-0x17a)])[_0xba13c0(0x66b,0x546)](function(){function _0x13aa05(_0x39fd3d,_0x2a99e5){return _0x891aff(_0x2a99e5,_0x39fd3d- -0xaf);}function _0x54a883(_0x5bf539,_0xcefdf2){return _0x891aff(_0x5bf539,_0xcefdf2-0x33a);}return RESOLVE_STATS[_0x54a883(0x39e,0x363)]++,{'url':_0x19d3c4[_0x54a883(0x37a,0x3f9)],'actualQuality':_0x19d3c4[_0x54a883(0x3d8,0x467)+_0x13aa05(-0x12f,-0x29e)],'channel':_0x4634d9[_0x54a883(0x539,0x526)],'magic':_0x3310dc[_0x54a883(0x458,0x4b0)],'size':_0x3310dc[_0x13aa05(0x4d,0x20f)]};});});});});case'4':var _0xc23c04,_0x17a0bb=_0x27ef8d[_0x3994c2(0x70d,0x677)](normalizeQuality,_0x116f62),_0x3043ed=_0x27ef8d[_0x3994c2(0x6e0,0x537)](Date[_0x3994c2(0x444,0x428)](),RESOLVE_BUDGET_MS);continue;}break;}}function withTimeout(_0x57ae50,_0x2253f7,_0x3c6c17){return new Promise(function(_0x5af181,_0x2d4e9d){function _0xa55601(_0x2c19c5,_0xe61faa){return _0x394d(_0xe61faa- -0xd6,_0x2c19c5);}var _0x33453a={'NLpjB':function(_0x55cfb1,_0x358a71){return _0x55cfb1(_0x358a71);}},_0x5369ef=!0x1,_0x3f94d7=setTimeout(function(){function _0x4dd7b9(_0x5416ee,_0xbfca5e){return _0x394d(_0xbfca5e-0x9,_0x5416ee);}_0x5369ef||(_0x5369ef=!0x0,_0x33453a[_0x4dd7b9(0x338,0x1de)](_0x2d4e9d,new Error(_0x3c6c17)));},_0x2253f7);_0x57ae50[_0xa55601(0x464,0x397)](function(_0x22ce1a){_0x5369ef||(_0x5369ef=!0x0,clearTimeout(_0x3f94d7),_0x5af181(_0x22ce1a));},function(_0x1e8e56){_0x5369ef||(_0x5369ef=!0x0,clearTimeout(_0x3f94d7),_0x2d4e9d(_0x1e8e56||new Error(_0x3c6c17)));});});}function guardFullAudio(_0x3875ab,_0x57be35){var _0xf8f2ae={'lqigo':_0x15c2fe(0x780,0x605)+_0x15c2fe(0x75f,0x5a1),'yLhVK':_0x546fd8(0x6ea,0x579)+_0x546fd8(0x37f,0x31a),'iqDJI':_0x546fd8(0x51a,0x572)+_0x546fd8(0x1b2,0x232),'EqfSn':function(_0x490608,_0x42bef3){return _0x490608(_0x42bef3);},'Qddod':function(_0x62936a,_0x328894,_0x360dc1){return _0x62936a(_0x328894,_0x360dc1);},'TfOqd':function(_0x582a6f,_0x5a8c08){return _0x582a6f!==_0x5a8c08;},'vsMuC':_0x15c2fe(0x61f,0x60c)+_0x15c2fe(0x312,0x420),'tFHLa':function(_0xdf03ed,_0x5ba66d){return _0xdf03ed/_0x5ba66d;},'eBpVi':function(_0x260077,_0x49ad8f){return _0x260077<_0x49ad8f;},'XYpTg':function(_0x89edd7,_0x15898a){return _0x89edd7+_0x15898a;},'DKzBO':function(_0x247461,_0x3013ee){return _0x247461+_0x3013ee;},'bDrZi':function(_0x100d7f,_0x260a38){return _0x100d7f+_0x260a38;},'WxJgc':_0x15c2fe(0x225,0x2d6)+'0','mBnTK':_0x15c2fe(0x48e,0x4a2)+_0x15c2fe(0x29c,0x337)};function _0x546fd8(_0x156805,_0x13a525){return _0xee8139(_0x156805,_0x13a525-0x349);}function _0x15c2fe(_0x5543dd,_0x2f1b7c){return _0xee8139(_0x5543dd,_0x2f1b7c-0x3dc);}return axios[_0x546fd8(0x381,0x2ec)](_0x3875ab,{'timeout':SOURCE_TIMEOUT,'headers':{'Range':_0xf8f2ae[_0x15c2fe(0x40b,0x30d)]},'responseType':_0xf8f2ae[_0x15c2fe(0x36f,0x444)]})[_0x15c2fe(0x512,0x589)](function(_0x566781){function _0x2adb7c(_0x10d48a,_0x5694d4){return _0x15c2fe(_0x5694d4,_0x10d48a-0xd9);}function _0x1622a1(_0x476097,_0x415231){return _0x15c2fe(_0x476097,_0x415231- -0x138);}var _0x2698f6=_0x566781[_0x2adb7c(0x442,0x3ee)]||{},_0x4766c6=String(_0x2698f6[_0x1622a1(0x4fb,0x4d4)+_0x2adb7c(0x5f3,0x57c)]||_0x2698f6[_0xf8f2ae[_0x1622a1(0x349,0x223)]]||'');if(/text\/html/i[_0x2adb7c(0x4d5,0x3ba)](_0x4766c6))throw new Error(_0x2adb7c(0x4be,0x4f9)+_0x1622a1(0x429,0x459)+_0x2adb7c(0x461,0x3af));var _0x17167f=0x0,_0x27e807=_0x2698f6[_0xf8f2ae[_0x1622a1(0x56d,0x4f5)]]||_0x2698f6[_0xf8f2ae[_0x1622a1(0x21e,0x373)]],_0x3630de=_0x27e807&&_0xf8f2ae[_0x1622a1(0x8b,0x199)](String,_0x27e807)[_0x1622a1(0x4e0,0x3da)](/\/(\d+)\s*$/);if(_0x3630de)_0x17167f=_0xf8f2ae[_0x1622a1(0x2f5,0x35d)](parseInt,_0x3630de[0x1],0xa)||0x0;else{if(_0xf8f2ae[_0x2adb7c(0x658,0x50b)](0xce,_0x566781[_0x2adb7c(0x416,0x51d)])){var _0x5ec426=_0x2698f6[_0xf8f2ae[_0x2adb7c(0x4d1,0x381)]]||_0x2698f6[_0x1622a1(0x66a,0x4cd)+_0x1622a1(0x220,0x3cd)];_0x17167f=_0xf8f2ae[_0x1622a1(0x417,0x35d)](parseInt,_0x5ec426,0xa)||0x0;}}var _0x237dac=_0x57be35&&parseInt(_0x57be35[_0x2adb7c(0x696,0x5b8)],0xa)||0x0;if(_0x17167f>0x0&&_0x237dac>=0x3c){var _0x431283=Math[_0x1622a1(0x408,0x42e)](_0xf8f2ae[_0x1622a1(0x196,0x1f5)](0x8*_0x17167f/_0x237dac,0x3e8));if(_0xf8f2ae[_0x2adb7c(0x4ed,0x600)](_0x431283,0x40))throw new Error(_0xf8f2ae[_0x1622a1(0x5ce,0x43a)](_0xf8f2ae[_0x2adb7c(0x64b,0x582)](_0xf8f2ae[_0x2adb7c(0x6a1,0x78f)](_0xf8f2ae[_0x2adb7c(0x713,0x577)](_0x2adb7c(0x493,0x44c)+_0x2adb7c(0x43c,0x3c0)+_0x2adb7c(0x41d,0x4a5),_0x431283),_0x2adb7c(0x569,0x5ef)+_0x2adb7c(0x4b6,0x400)),Math[_0x1622a1(0x295,0x42e)](_0x17167f/0x3e80))+'s/'+_0x237dac,'s)'));}})[_0x15c2fe(0x611,0x4a9)](function(_0x7f3aab){function _0x3f828b(_0x4b5306,_0x1a2b6d){return _0x15c2fe(_0x1a2b6d,_0x4b5306-0x168);}function _0x14e86f(_0x587782,_0x236b18){return _0x15c2fe(_0x587782,_0x236b18- -0x425);}if(_0x7f3aab&&/^guard:/[_0x3f828b(0x564,0x3b6)](String(_0x7f3aab&&_0x7f3aab[_0x3f828b(0x775,0x866)])))throw _0x7f3aab;});}function hwLyricAddressOf(_0x311df2){var _0x316ed1={'zRXNZ':function(_0x24c548,_0x43a87a){return _0x24c548(_0x43a87a);}};function _0x2460db(_0x501e23,_0x70192e){return _0x302b75(_0x70192e,_0x501e23- -0xab);}function _0x4060af(_0x5a06c3,_0x1337ba){return _0x302b75(_0x1337ba,_0x5a06c3- -0x33);}var _0x16a297=_0x311df2&&_0x311df2['id']?str(_0x311df2['id']):'';if(!_0x16a297)return Promise[_0x2460db(0x66a,0x80a)]('');var _0x52575a=_0x311df2[_0x4060af(0x698,0x6b1)]&&_0x311df2[_0x2460db(0x620,0x46f)][_0x2460db(0x482,0x42b)]&&_0x311df2[_0x4060af(0x698,0x5db)][_0x2460db(0x482,0x2ce)][_0x2460db(0x56c,0x527)]||_0x316ed1[_0x4060af(0x462,0x53d)](hwMetaCacheGet,_0x16a297);return _0x52575a&&_0x52575a[_0x2460db(0x4e7,0x3a2)+_0x4060af(0x3fc,0x4b1)]?Promise[_0x4060af(0x6e2,0x871)](_0x52575a[_0x2460db(0x4e7,0x59f)+_0x2460db(0x384,0x2b3)]):findHuaweiMetaById(_0x311df2)[_0x4060af(0x665,0x705)](function(_0x4f3639){function _0x187aa2(_0x1ce079,_0x44583e){return _0x4060af(_0x1ce079-0x153,_0x44583e);}function _0x3f82df(_0x1bab31,_0x29a92d){return _0x4060af(_0x29a92d- -0x315,_0x1bab31);}return _0x4f3639?(hwMetaCachePut(_0x16a297,_0x4f3639),_0x4f3639[_0x3f82df(0x258,0x24a)+_0x3f82df(0x170,0xe7)]||''):'';});}function getLyricImpl(_0x2450b8){function _0x28505d(_0x3222f6,_0x104d0e){return _0xee8139(_0x3222f6,_0x104d0e-0x609);}var _0x245166={'HBYgV':_0x28505d(0x584,0x4e8)+_0x5d18f3(0x38c,0x53b),'mjfmP':function(_0x304cb5,_0x35ecd3){return _0x304cb5==_0x35ecd3;},'LiKie':function(_0x368ab7,_0x1b8417){return _0x368ab7(_0x1b8417);}};function _0x5d18f3(_0x58a87a,_0x56f480){return _0xee8139(_0x56f480,_0x58a87a-0x277);}return _0x245166[_0x28505d(0x6ff,0x838)](hwLyricAddressOf,_0x2450b8)[_0x28505d(0x8e9,0x7b6)](function(_0x2a1b1b){function _0x4b5ac4(_0x438e45,_0x51d8fe){return _0x28505d(_0x438e45,_0x51d8fe- -0x564);}function _0x543915(_0x5d4e78,_0x37db13){return _0x28505d(_0x37db13,_0x5d4e78- -0x48f);}if(!_0x2a1b1b)throw new Error(_0x245166[_0x4b5ac4(0x352,0x307)]);return axios[_0x4b5ac4(-0x165,0x48)](_0x2a1b1b,{'timeout':SOURCE_TIMEOUT,'headers':{'User-Agent':HW_UA},'responseType':_0x4b5ac4(0x266,0x243)});})[_0x5d18f3(0x424,0x2cf)](function(_0x40de31){var _0x3a276e=_0x245166[_0x1c1742(-0x16d,-0x268)](_0x1c1742(-0x13d,-0x2ff),typeof _0x40de31[_0x1c1742(-0xb1,0x55)])?_0x40de31[_0x3405ff(0x306,0x467)]:_0x245166[_0x1c1742(0x10e,0x8d)](String,_0x40de31[_0x3405ff(0x387,0x467)]||'');function _0x3405ff(_0x3799fc,_0x1b99ab){return _0x28505d(_0x3799fc,_0x1b99ab- -0x212);}if(!_0x3a276e[_0x3405ff(0x53e,0x582)]())throw new Error(_0x3405ff(0x1bf,0x35b)+_0x3405ff(0x5e0,0x62e));function _0x1c1742(_0x4015a3,_0x524ad6){return _0x28505d(_0x524ad6,_0x4015a3- -0x72a);}return{'rawLrc':_0x3a276e};});}function getMusicInfoImpl(_0x59fc57){var _0x28ded9={'QYeEp':function(_0x3f051c,_0x490e45){return _0x3f051c<_0x490e45;},'uRkYe':function(_0x294586,_0x249495){return _0x294586(_0x249495);},'CjOLQ':function(_0x3830ce,_0x16881e){return _0x3830ce(_0x16881e);},'twHPI':_0xe6eb5f(-0xeb,-0xb4)+_0xe6eb5f(-0xaf,-0x17d),'iWwCc':function(_0x4bc602,_0x20ea53,_0x5873b9){return _0x4bc602(_0x20ea53,_0x5873b9);}};function _0xe6eb5f(_0xc5fe29,_0x64c2ed){return _0x302b75(_0xc5fe29,_0x64c2ed- -0x5a3);}function _0x413995(_0x151a29,_0x34e2f0){return _0x302b75(_0x34e2f0,_0x151a29- -0x292);}var _0x12523a=_0x59fc57&&_0x59fc57['id']?_0x28ded9[_0xe6eb5f(0x58,0x1b0)](str,_0x59fc57['id']):'';return _0x12523a?_0x28ded9[_0xe6eb5f(0x248,0x1b0)](hwMetaCacheGet,_0x12523a)&&_0x59fc57[_0xe6eb5f(0x32f,0x18c)]?Promise[_0xe6eb5f(0xee,0x172)](_0x59fc57):huaweiSearchOnce(_0x28ded9[_0xe6eb5f(0x291,0x1b0)](str,_0x59fc57[_0x413995(0x258,0x1a2)]||_0x59fc57[_0x413995(0x3b8,0x554)]||'')+(_0x59fc57[_0xe6eb5f(0x1,-0x15c)]?'\x20'+_0x59fc57[_0x413995(0x1b5,0xb4)]:''),0x0)[_0x413995(0x406,0x4b7)](function(_0x5249f1){function _0x282c2f(_0x2aadb3,_0x4f830f){return _0xe6eb5f(_0x4f830f,_0x2aadb3-0xe4);}for(var _0x31b4aa=0x0;_0x28ded9[_0x505e21(0x4f9,0x48e)](_0x31b4aa,_0x5249f1[_0x505e21(0x375,0x2d2)][_0x505e21(0x355,0x1df)]);_0x31b4aa++){var _0x439c6d=_0x5249f1[_0x505e21(0x375,0x51a)][_0x31b4aa]||{};if(_0x28ded9[_0x282c2f(0x294,0x39f)](str,_0x439c6d[_0x282c2f(0x62,0xbb)+'D'])===_0x12523a){var _0x68eb3e=_0x28ded9[_0x282c2f(-0xe4,-0x4b)](mapHuaweiSongItem,_0x439c6d);if(_0x68eb3e){var _0x5cca6d=_0x28ded9[_0x505e21(0x406,0x3ca)][_0x282c2f(0x18d,0x268)]('|'),_0x323987=0x0;while(!![]){switch(_0x5cca6d[_0x323987++]){case'0':for(_0x6ae1a in _0x59fc57)Object[_0x282c2f(-0xbc,-0x131)+'e'][_0x505e21(0x37f,0x545)+_0x282c2f(-0x7f,0x8a)][_0x505e21(0x558,0x3c9)](_0x59fc57,_0x6ae1a)&&(_0x549240[_0x6ae1a]=_0x59fc57[_0x6ae1a]);continue;case'1':var _0x2b1b16=parseContentExInfo(_0x439c6d[_0x282c2f(0xde,-0x5d)+_0x282c2f(0x1,-0x197)]);continue;case'2':return _0x549240['id']=_0x12523a,_0x549240;case'3':_0x2b1b16&&(_0x2b1b16[_0x282c2f(0xd3,-0xc4)+_0x505e21(0x255,0x238)]=str(_0x439c6d[_0x282c2f(0xd3,-0x92)+_0x282c2f(-0x90,-0x142)]),_0x28ded9[_0x505e21(0x3ff,0x2b0)](hwMetaCachePut,_0x12523a,_0x2b1b16));continue;case'4':var _0x6ae1a,_0x549240={};continue;case'5':for(_0x6ae1a in _0x68eb3e)Object[_0x505e21(0x229,0x1df)+'e'][_0x505e21(0x37f,0x513)+_0x282c2f(-0x7f,-0x23e)][_0x505e21(0x558,0x586)](_0x68eb3e,_0x6ae1a)&&_0x505e21(0x4f1,0x58a)!==_0x6ae1a&&(_0x549240[_0x6ae1a]=_0x68eb3e[_0x6ae1a]);continue;}break;}}}}function _0x505e21(_0x27dbfc,_0x5befa8){return _0xe6eb5f(_0x5befa8,_0x27dbfc-0x3c9);}return _0x59fc57;})[_0x413995(0x326,0x34b)](function(){return _0x59fc57;}):Promise[_0xe6eb5f(0xfb,0x172)](_0x59fc57||{});}function extractShareUrl(_0x5ff0c6){var _0x5e5fbb=str(_0x5ff0c6)[_0x2adf18(0x6ce,0x554)](),_0x4fb546=/(https?:\/\/[^\s"'<>]+)/i[_0x5952f7(0x481,0x5a8)](_0x5e5fbb);function _0x2adf18(_0x1e5231,_0x4978a4){return _0xee8139(_0x4978a4,_0x1e5231-0x543);}function _0x5952f7(_0x4de5f0,_0x32a1ff){return _0xee8139(_0x4de5f0,_0x32a1ff-0x341);}return _0x4fb546?_0x4fb546[0x1]:'';}function followRedirects(_0x519fba,_0x215618){var _0x3ff490={'mXAUO':function(_0x1c4bbe,_0x5537f3){return _0x1c4bbe>=_0x5537f3;},'etWUJ':function(_0x5312bd,_0x29f95e,_0x40e892){return _0x5312bd(_0x29f95e,_0x40e892);},'TylpS':function(_0x1f23d0,_0x43f12e){return _0x1f23d0+_0x43f12e;},'egeTi':function(_0x480aec,_0x474a18){return _0x480aec+_0x474a18;}};function _0x541f6a(_0x2770ef,_0x301a21){return _0xee8139(_0x301a21,_0x2770ef-0x54c);}function _0x6e58fb(_0x5a2cbe,_0x2d8df0){return _0xee8139(_0x5a2cbe,_0x2d8df0-0x69e);}return _0x215618>0x4?Promise[_0x541f6a(0x776,0x5ba)](_0x519fba):axios[_0x541f6a(0x4ef,0x5cd)](_0x519fba,{'timeout':SOURCE_TIMEOUT,'maxRedirects':0x0,'validateStatus':function(_0x11da16){function _0x27ceb6(_0x36776a,_0x333bd4){return _0x6e58fb(_0x36776a,_0x333bd4- -0x5b);}return _0x3ff490[_0x27ceb6(0x856,0x7e5)](_0x11da16,0xc8)&&_0x11da16<0x190;}})[_0x541f6a(0x6f9,0x604)](function(_0x30fa49){if(_0x3ff490[_0x580173(0x496,0x3c5)](_0x30fa49[_0x205a74(0x1ef,0x220)],0x12c)&&_0x30fa49[_0x205a74(0x1ef,0x26c)]<0x190){var _0x260395=_0x30fa49[_0x580173(0x281,0x1b4)]&&(_0x30fa49[_0x205a74(0x21b,0xc6)][_0x205a74(0x220,0x137)]||_0x30fa49[_0x580173(0x281,0x186)][_0x580173(0x55d,0x5d2)]);if(_0x260395)return _0x3ff490[_0x580173(0x49a,0x533)](followRedirects,/^https?:\/\//i[_0x580173(0x314,0x191)](_0x260395)?_0x260395:new URL(_0x260395,_0x519fba)[_0x580173(0x555,0x439)],_0x3ff490[_0x580173(0x507,0x472)](_0x215618,0x1));}function _0x205a74(_0x24c5fd,_0xd200ab){return _0x6e58fb(_0xd200ab,_0x24c5fd- -0x410);}function _0x580173(_0x11d2c7,_0x398827){return _0x6e58fb(_0x398827,_0x11d2c7- -0x3aa);}return str(_0x30fa49[_0x580173(0x425,0x47e)]&&_0x30fa49[_0x580173(0x425,0x42c)][_0x205a74(0x463,0x51f)+_0x580173(0x2ff,0x3a7)]||'')||_0x519fba;})[_0x541f6a(0x619,0x788)](function(_0x32ba3c){function _0x1d30f6(_0x40af71,_0x3a7561){return _0x541f6a(_0x40af71- -0x2de,_0x3a7561);}var _0x31e7ec=_0x32ba3c&&_0x32ba3c[_0x27d5ee(0x21c,0x3ac)];if(_0x31e7ec&&_0x31e7ec[_0x1d30f6(0x1cf,0x2f0)]>=0x12c&&_0x31e7ec[_0x1d30f6(0x1cf,0x4a)]<0x190){var _0x22a574=_0x31e7ec[_0x1d30f6(0x1fb,0x26c)]&&(_0x31e7ec[_0x1d30f6(0x1fb,0x35c)][_0x1d30f6(0x200,0x28c)]||_0x31e7ec[_0x27d5ee(0xe2,0x164)][_0x27d5ee(0x511,0x440)]);if(_0x22a574)return followRedirects(/^https?:\/\//i[_0x1d30f6(0x28e,0x3ba)](_0x22a574)?_0x22a574:new URL(_0x22a574,_0x519fba)[_0x27d5ee(0x495,0x438)],_0x3ff490[_0x1d30f6(0x49a,0x4d3)](_0x215618,0x1));}function _0x27d5ee(_0xdf8022,_0x1f4a8c){return _0x541f6a(_0x1f4a8c- -0x375,_0xdf8022);}throw _0x32ba3c;});}function resolveShareLink(_0x12b2fc){function _0x3b760a(_0x29b061,_0x13f279){return _0xee8139(_0x13f279,_0x29b061- -0x48);}var _0x57aa74={'zdKHB':function(_0x436ad0,_0x2c8fba){return _0x436ad0||_0x2c8fba;},'tjARZ':_0x3b760a(0x163,0x9b)+_0x2e25f8(0x1a9,0xe5),'sjJST':function(_0x1f3ee2,_0x2828c7,_0xcdf62d){return _0x1f3ee2(_0x2828c7,_0xcdf62d);}};function _0x2e25f8(_0x262c02,_0x4fd420){return _0xee8139(_0x262c02,_0x4fd420- -0xf3);}return _0x57aa74[_0x3b760a(-0xfb,0xc1)](followRedirects,_0x12b2fc,0x0)[_0x2e25f8(0x4d,0xba)](function(_0x34f4f1){function _0x172b04(_0x5e0c03,_0x30332b){return _0x2e25f8(_0x5e0c03,_0x30332b-0x6bb);}var _0x7ad806=String(_0x57aa74[_0x237ed5(0x3c9,0x3b8)](_0x34f4f1,'')),_0x33b531=/[?&](?:id|songid)=(\d+)/[_0x172b04(0x6e8,0x82f)](_0x7ad806);if(/musicshare/i[_0x172b04(0x464,0x5e8)](_0x7ad806)&&_0x33b531)return{'type':'1','id':_0x33b531[0x1]};function _0x237ed5(_0x5aa398,_0xea4d86){return _0x2e25f8(_0xea4d86,_0x5aa398-0x3d8);}throw new Error(_0x57aa74[_0x237ed5(0x2d6,0x2c4)]+_0x7ad806[_0x172b04(0x70e,0x732)](0x0,0x78));});}function importMusicItemImpl(_0x3a0eb4){function _0x434aca(_0x95c8ff,_0x11a9ee){return _0x302b75(_0x11a9ee,_0x95c8ff- -0xc8);}function _0x45bbcf(_0x1dd5aa,_0x3f36eb){return _0x302b75(_0x1dd5aa,_0x3f36eb- -0x34e);}var _0x204e61={'DUYrW':function(_0x4b5f2b,_0x5282fb){return _0x4b5f2b(_0x5282fb);},'DrXWD':function(_0x208615,_0x136274){return _0x208615+_0x136274;},'ZkIoy':_0x434aca(0x662,0x68a)+_0x434aca(0x631,0x67a)+_0x45bbcf(0x10e,0x1aa)+_0x434aca(0x519,0x648)+'ml','CKIgW':_0x45bbcf(0x211,0x235),'hLAOr':_0x434aca(0x62c,0x7e2)+_0x434aca(0x435,0x568)},_0x542fab=extractShareUrl(_0x3a0eb4);return _0x542fab?resolveShareLink(_0x542fab)[_0x434aca(0x5d0,0x5a0)](function(_0x303048){function _0x19cd0e(_0x2d0743,_0xb65693){return _0x45bbcf(_0xb65693,_0x2d0743- -0x6f);}function _0x32399f(_0x106532,_0x191957){return _0x45bbcf(_0x191957,_0x106532-0x426);}return'1'!==_0x303048[_0x19cd0e(0x26c,0x402)]?Promise[_0x19cd0e(0x272,0x1e2)](new Error(_0x19cd0e(0x104,-0x2f)+_0x32399f(0x548,0x46d))):axios[_0x19cd0e(0xd1,0x99)](HW_H5_BASE+_0x204e61[_0x19cd0e(0x51,-0x32)],{'params':{'#/musicShare':'','songid':_0x303048['id'],'shareChannel':_0x204e61[_0x19cd0e(0x354,0x219)]},'timeout':SOURCE_TIMEOUT,'headers':{'User-Agent':HW_UA}})[_0x19cd0e(0x1fb,0x135)](function(){return{'data':''};})[_0x32399f(0x770,0x607)](function(_0xfb4859){function _0x5a2ac0(_0x36b853,_0x4afbf3){return _0x19cd0e(_0x36b853-0x2a,_0x4afbf3);}var _0xcc525f=_0x298401(0x3e2,0x25f)==typeof _0xfb4859[_0x5a2ac0(0x1c8,0x324)]?_0xfb4859[_0x298401(0x46e,0x414)]:_0x204e61[_0x5a2ac0(0x26a,0x14e)](String,_0xfb4859[_0x5a2ac0(0x1c8,0x185)]||''),_0x31b9d5=/"contentName"\s*:\s*"([^"]+)"/[_0x298401(0x665,0x801)](_0xcc525f),_0x4f62e6=/"artistNames"\s*:\s*"([^"]+)"/[_0x298401(0x665,0x4f2)](_0xcc525f);function _0x298401(_0x58387d,_0x3f1de6){return _0x19cd0e(_0x58387d-0x2d0,_0x3f1de6);}return{'id':_0x303048['id'],'title':_0x31b9d5?_0x31b9d5[0x1]:_0x204e61[_0x298401(0x572,0x5fd)](_0x5a2ac0(0x334,0x23d),_0x303048['id']),'artist':_0x4f62e6?_0x4f62e6[0x1]:_0x298401(0x5d5,0x4a7),'album':'','artwork':void 0x0,'_src':{'huawei':{'id':_0x303048['id']}}};});}):Promise[_0x45bbcf(0x19c,0x2e1)](new Error(_0x204e61[_0x434aca(0x5bc,0x4c4)]));}function getMusicDetailPageUrlImpl(_0x5064d9){var _0x340f90={'vMjjh':function(_0x595740,_0x13f3bc){return _0x595740(_0x13f3bc);},'dsrqE':function(_0x1688bb,_0x363f89){return _0x1688bb+_0x363f89;},'PMcXE':_0x2cabce(0x7af,0x804)+_0x9223c5(0x234,0x2ef)+_0x2cabce(0x4d4,0x5d2)+_0x2cabce(0x816,0x6bb)+_0x9223c5(-0x68,0xdc)+_0x2cabce(0x5fd,0x655)+_0x9223c5(0x143,0x69),'TKlvC':_0x2cabce(0x785,0x5dc)+_0x9223c5(0xe9,0xaf)+_0x2cabce(0x75d,0x760)},_0xbafa2f=_0x5064d9&&_0x5064d9['id']?_0x340f90[_0x2cabce(0x48f,0x577)](str,_0x5064d9['id']):'';function _0x2cabce(_0x269a81,_0xfb6e60){return _0x302b75(_0x269a81,_0xfb6e60-0xda);}function _0x9223c5(_0x81bebc,_0x5bc581){return _0x302b75(_0x5bc581,_0x81bebc- -0x4c5);}return _0xbafa2f?_0x340f90[_0x2cabce(0x4bd,0x660)](HW_H5_BASE+_0x340f90[_0x2cabce(0x655,0x771)],encodeURIComponent(_0xbafa2f))+_0x340f90[_0x2cabce(0x8e0,0x748)]:'';}function getTopListsImpl(){function _0x10ce1e(_0x448914,_0xaac5db){return _0xee8139(_0xaac5db,_0x448914-0x292);}function _0x1d0ee5(_0x1fb0d6,_0x320e95){return _0xee8139(_0x1fb0d6,_0x320e95-0x5ee);}var _0x5b9b60={'BRulb':_0x1d0ee5(0x820,0x7c2)+_0x10ce1e(0x25a,0xd0)+_0x10ce1e(0x239,0x267)+_0x1d0ee5(0x70c,0x7f2)};return Promise[_0x10ce1e(0x3d6,0x23f)](new Error(_0x5b9b60[_0x1d0ee5(0x45b,0x57d)]));}function getTopListDetailImpl(){function _0x3885b0(_0x511e8f,_0x2520f0){return _0xee8139(_0x511e8f,_0x2520f0-0x548);}function _0x43ac79(_0x4edfb2,_0x2b25ce){return _0xee8139(_0x2b25ce,_0x4edfb2-0x2de);}var _0x1d0861={'qpaXV':_0x43ac79(0x4b2,0x5c8)+_0x3885b0(0x4d4,0x510)+_0x43ac79(0x285,0x3da)};return Promise[_0x3885b0(0x652,0x68c)](new Error(_0x1d0861[_0x43ac79(0x1fb,0x8a)]));}function getSheetInfoImpl(){function _0x4841ab(_0x19e2d1,_0xbd146c){return _0x302b75(_0x19e2d1,_0xbd146c- -0x45b);}var _0x33fbbb={'IHjbo':_0x78f0c6(0x542,0x41a)+_0x78f0c6(0x554,0x421)+_0x4841ab(-0x33,0x37)};function _0x78f0c6(_0x39d226,_0x46cf47){return _0x302b75(_0x46cf47,_0x39d226-0xa1);}return Promise[_0x4841ab(0x225,0x1d4)](new Error(_0x33fbbb[_0x4841ab(0x2f3,0x2b7)]));}function _0x394d(_0xd433b0,_0x2a3aec){_0xd433b0=_0xd433b0-0x19e;var _0x5447bc=_0x5447();var _0x394d34=_0x5447bc[_0xd433b0];if(_0x394d['YWuaEE']===undefined){var _0xdce7f6=function(_0x4b3ae3){var _0x28f070='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';var _0x279cbd='',_0x2ca8bb='';for(var _0x20d1c3=0x0,_0x42742a,_0x2224a3,_0x3d7a85=0x0;_0x2224a3=_0x4b3ae3['charAt'](_0x3d7a85++);~_0x2224a3&&(_0x42742a=_0x20d1c3%0x4?_0x42742a*0x40+_0x2224a3:_0x2224a3,_0x20d1c3++%0x4)?_0x279cbd+=String['fromCharCode'](0xff&_0x42742a>>(-0x2*_0x20d1c3&0x6)):0x0){_0x2224a3=_0x28f070['indexOf'](_0x2224a3);}for(var _0x550f71=0x0,_0x13b2fa=_0x279cbd['length'];_0x550f71<_0x13b2fa;_0x550f71++){_0x2ca8bb+='%'+('00'+_0x279cbd['charCodeAt'](_0x550f71)['toString'](0x10))['slice'](-0x2);}return decodeURIComponent(_0x2ca8bb);};_0x394d['olLKZH']=_0xdce7f6,_0x394d['VGDZns']={},_0x394d['YWuaEE']=!![];}var _0x50c03b=_0x5447bc[0x0];_0x394d['cHOMeG']!==_0x50c03b&&(_0x394d['VGDZns']={},_0x394d['cHOMeG']=_0x50c03b);var _0x4517c4=_0x394d['VGDZns'][_0xd433b0];return _0x4517c4===undefined?(_0x394d34=_0x394d['olLKZH'](_0x394d34),_0x394d['VGDZns'][_0xd433b0]=_0x394d34):_0x394d34=_0x4517c4,_0x394d34;}const plugin={'srcUrl':_0xee8139(-0x30,-0x49)+_0x302b75(0x7be,0x60b)+_0xee8139(0x1f3,0x1c9)+_0x302b75(0x4bd,0x42a)+_0x302b75(0x603,0x482)+_0x302b75(0x6d5,0x59c)+_0xee8139(0x18d,-0x30)+_0xee8139(-0x9a,0x4a)+_0x302b75(0x78f,0x668)+_0xee8139(0x83,0x148)+_0x302b75(0x615,0x6e6)+_0x302b75(0x50a,0x595)+_0x302b75(0x557,0x498)+'js','name':_0x302b75(0x413,0x4aa),'platform':_0x302b75(0x607,0x4aa),'version':_0x302b75(0x76c,0x64e),'author':_0x302b75(0x5b6,0x6e4),'description':_0x302b75(0x4db,0x457)+_0xee8139(0x3b5,0x263)+_0xee8139(0x1d2,0xcc),'primaryKey':['id'],'supportedSearchType':[_0x302b75(0x68f,0x725)],'supportedQualities':[_0xee8139(0x32c,0x25f),_0x302b75(0x564,0x3f6),_0xee8139(0x222,0xbc)],'cacheControl':_0x302b75(0x510,0x5f5),'hints':{'importMusicItem':_0xee8139(0x53,0x140)+_0xee8139(-0x250,-0xd4)+_0x302b75(0x4df,0x5ad)+_0xee8139(0x13c,0x217)+_0x302b75(0x3d9,0x3f4)+_0x302b75(0x6d5,0x704)+_0x302b75(0x507,0x425)+'接）'},'search':async function(_0x9a8612,_0x40d235,_0x1910b5){return searchHuawei(_0x9a8612,_0x40d235,_0x1910b5);},async'getMediaSource'(_0x3c4f5e,_0x195a0d){var _0x3b06f8={'LOXCq':function(_0x46c9db,_0x1268de,_0xe26064){return _0x46c9db(_0x1268de,_0xe26064);},'nincL':function(_0xf043c2,_0x2a3f2c){return _0xf043c2(_0x2a3f2c);}};function _0x11bde4(_0xf9bfba,_0x436b7f){return _0xee8139(_0x436b7f,_0xf9bfba-0x250);}function _0x328316(_0xa25ad4,_0x2de098){return _0xee8139(_0xa25ad4,_0x2de098-0x398);}var _0x391ef7=await _0x3b06f8[_0x328316(0x198,0x2dd)](resolveWithFallback,_0x3c4f5e,_0x195a0d),_0x4a7a6e={'url':_0x391ef7[_0x11bde4(0x377,0x3b9)]};return _0x391ef7[_0x11bde4(0x3e5,0x398)+_0x11bde4(0x238,0x28f)]?_0x4a7a6e[_0x11bde4(0x29b,0x2a3)]=_0x391ef7[_0x11bde4(0x3e5,0x239)+_0x328316(0x24b,0x380)]:_0x4a7a6e[_0x11bde4(0x29b,0x44b)]=internalToHostQuality(_0x3b06f8[_0x11bde4(0x170,0x28b)](normalizeQuality,_0x195a0d)),_0x391ef7[_0x328316(0x717,0x555)]&&(_0x4a7a6e[_0x328316(0x4b9,0x555)]=_0x391ef7[_0x11bde4(0x40d,0x518)]),_0x391ef7[_0x328316(0x428,0x5d9)]&&(_0x4a7a6e[_0x328316(0x225,0x2d5)]=_0x391ef7[_0x11bde4(0x491,0x415)]),_0x4a7a6e;},'getLyric':async function(_0x28ac7f){return getLyricImpl(_0x28ac7f);},'getMusicInfo':async function(_0x347ba5){return getMusicInfoImpl(_0x347ba5);},'getMusicDetailPageUrl':async function(_0x3893d2){return getMusicDetailPageUrlImpl(_0x3893d2);},'importMusicItem':async function(_0x25bfa0){return importMusicItemImpl(_0x25bfa0);},'getTopLists':async function(){return getTopListsImpl();},'getTopListDetail':async function(_0x3b23c9){return getTopListDetailImpl(_0x3b23c9);},'getSheetInfo':async function(_0x4f6161){return getSheetInfoImpl(_0x4f6161);},'_internal':{'normalizeQuality':normalizeQuality,'internalToHostQuality':internalToHostQuality,'HOST_KEY_HW_QUALITY':HOST_KEY_HW_QUALITY,'HOST_KEY_INTERNAL':HOST_KEY_INTERNAL,'parseContentExInfo':parseContentExInfo,'huaweiSearchOnce':huaweiSearchOnce,'searchHuawei':searchHuawei,'mapHuaweiSongItem':mapHuaweiSongItem,'audioMagicOf':audioMagicOf,'probeAudioHead':probeAudioHead,'sizeMatches':sizeMatches,'resolveHuaweiOfficial':resolveHuaweiOfficial,'resolveKuwoFallback':resolveKuwoFallback,'resolveWithFallback':resolveWithFallback,'kuwoSameSongCheck':kuwoSameSongCheck,'kwSplitTitleVersion':kwSplitTitleVersion,'searchKuwoCandidates':searchKuwoCandidates,'kuwoEncryptQuery':kuwoEncryptQuery,'guardFullAudio':guardFullAudio,'isAllowedMediaUrl':isAllowedMediaUrl,'httpsifyUrl':httpsifyUrl,'getLyricImpl':getLyricImpl,'getMusicInfoImpl':getMusicInfoImpl,'importMusicItemImpl':importMusicItemImpl,'resolveShareLink':resolveShareLink,'getMusicDetailPageUrlImpl':getMusicDetailPageUrlImpl,'RESOLVE_STATS':RESOLVE_STATS,'hwMetaCacheGet':hwMetaCacheGet,'hwMetaCachePut':hwMetaCachePut,'constants':{'HW_API_BASE':HW_API_BASE,'HW_H5_BASE':HW_H5_BASE,'HW_SEARCH_PATH':HW_SEARCH_PATH,'HW_PLAY_PATH':HW_PLAY_PATH,'HW_UA':HW_UA,'HUAWEI_TRY_TIMEOUT':HUAWEI_TRY_TIMEOUT,'RESOLVE_BUDGET_MS':RESOLVE_BUDGET_MS,'RACE_BUDGET_MS':RACE_BUDGET_MS}}};module[_0x302b75(0x576,0x5c3)]=plugin;
;
  return module.exports;
})();


var __EX_JOOX = (function(){
  var module = { exports: {} };
  var exports = module.exports;
function _0x46f0(_0x440092,_0x2b953d){_0x440092=_0x440092-0x1e1;var _0x18d3fe=_0x18d3();var _0x46f0eb=_0x18d3fe[_0x440092];if(_0x46f0['leVfDP']===undefined){var _0x5a2296=function(_0x321cab){var _0x9ecac5='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';var _0x237b91='',_0x3044e8='';for(var _0xb0197=0x0,_0x356924,_0x5d6178,_0x1a92f1=0x0;_0x5d6178=_0x321cab['charAt'](_0x1a92f1++);~_0x5d6178&&(_0x356924=_0xb0197%0x4?_0x356924*0x40+_0x5d6178:_0x5d6178,_0xb0197++%0x4)?_0x237b91+=String['fromCharCode'](0xff&_0x356924>>(-0x2*_0xb0197&0x6)):0x0){_0x5d6178=_0x9ecac5['indexOf'](_0x5d6178);}for(var _0x5041b9=0x0,_0x26b3c2=_0x237b91['length'];_0x5041b9<_0x26b3c2;_0x5041b9++){_0x3044e8+='%'+('00'+_0x237b91['charCodeAt'](_0x5041b9)['toString'](0x10))['slice'](-0x2);}return decodeURIComponent(_0x3044e8);};_0x46f0['BjkbKM']=_0x5a2296,_0x46f0['eRnrAO']={},_0x46f0['leVfDP']=!![];}var _0xd3b164=_0x18d3fe[0x0];_0x46f0['uTPmso']!==_0xd3b164&&(_0x46f0['eRnrAO']={},_0x46f0['uTPmso']=_0xd3b164);var _0x49bcff=_0x46f0['eRnrAO'][_0x440092];return _0x49bcff===undefined?(_0x46f0eb=_0x46f0['BjkbKM'](_0x46f0eb),_0x46f0['eRnrAO'][_0x440092]=_0x46f0eb):_0x46f0eb=_0x49bcff,_0x46f0eb;}function _0x18d3(){var _0x5b37d6=['tvaZidmYma','CMLJp211C2K','ioABSUEBRIaZmhmG','CgXHEv91CMW','l2f0Bw9Z','y3G6ioAxOowpLUMtVUw8Lq','mcdNP5lLUBBMJQxLIPVLRPJMLRK','C2XPy2u','AvH2EMe','Cu1zzgW','AxnFCgXHEwe','44cn5QgJ6zo+5O6L77Yinda0','B2HZsxO','5PcC57sI5ywC5BQv77Yi5A6y5PA56zMq','CxvHBgL0Eq','AM9PBG','ywn0DwfSuxu','uwjivem','DxnLCL90Exa','wg5hA0q','DgHLBG','EeTwBwW','AgLNAa','AM9VEcbNzhm','vNPJAMS','CMHOuw8','AM9VEdOG6k+L5P2H','y3GGBM8GBhK','Aw1Hz2vZ','rgf0yq','BgfJl2HPCMu','A2jWCYdKVy7KUO4G','AMvpDeO','B294x211C2K','5PYQ55+L5Q2m5OMl','uMzNvxFVViNVVjVLPle','AM9VEfrVA2u','CM91BMq','igfWAwn4ios4UW','yvjJtfa','Dgv4Dc9ODg0','s1bvDeK','AYdKUiVPMzdVViZNLPhKVlZPMy0','ugTXC28','zwjlAxqVntm','ve1mlcbSAwS','zKXHqW','5lI76ycA6ygtigfWAwm','nJe4mdu4me1HCNb3wG','CYdMOApKUi3LJ6/NLkJVViJLPOi','rvHux0rbvee','vNjAt0i','tvaZideYoa','yxj0Axn0','5PwW77Ym5OUs5Ps2','AND1vvi','zNvUy3rPB24','ChHXuhm','DhvKAw8Gy28','zgf0yq','mxWYFdb8nNW','BMDLl211C2K','otzR','rL9Xn2H1C0i','me0W77Yj','zgvSzxrL','zxHWB3j0CW','t1GGqvbjifq','yMXLCW','y3G6igvTChq','ndiWnJu2oYa','twfHuMC','v3zNAui','5A6y5PA56k+v5zcS54Mh5Q61idm','lvjLCYbgtee','D3CUAM9VEc4','C29UzW','BLPSrfq','yMLUyxj5','zg5zvuy','DKnPAeu','DguGBgLTAxq','tND0Cwe','y2LKpq','B05PANG','q++8IfjtmdhVViNVVjS','zMLSDgvY','qKXZA2y','mde4ngvHzJm','txvZAwnkC28','mcbtywzHCMK','mti4A++8IowUMoAwUEwUJa','r0rjD2W','5Q+n5BIM5PEG5O2F','DKrfsK4','BNrYEt1PzdS','lMnVBs9OAY8','BhLYAwnjza','C2v0','ms4WiowfREAHO++8IE+8MG','ioAkMoEULYa','C3bSAxq','qwTnAeu','y3GGBgLUAZO','BKP4vxi','Bg9ZC2XLC3m','Dw5KzwzPBMu','EgHds2C','y3GGy29Kzsa','C29Uz19PBMy','CMvWBgfJzq','5lIn5lIa77Ymnda0ioAxTG','As5Nzhn0Dwq','uvLXy1G','lMnVBs93zwi','y2f0y2G','5Q+n5BIM5PEG5O2Fiezmqq','C2LUz2XLlW','yNL0zxm9mc0','Dg1VCZ1bDg0','AgLYzxm9sgK','sgKTuMvZ5PEG5O2F','yxnL','zdK3zda1zgm','sKvhwg0','CgLJx2LK','x3e3AhvZqLC','55U06l+E77YA5ywn6ls55Q2m5A6m5Pw0','y3G6ioIVPEABSUAxOooaJa','BNqTtgvUz3q','z2v0','ihrVA2vU77YizG','zhnTvMe','CJ3ML6dMJz8GrKXb','zg93CYbovca','CgfZC2LUz0e','mZyUnZmUmZq','AM9VEdOG5P2H55UU','CY9Tyxn0zxi','uwDzEwe','yxbPy3G','CuvvDum','B1frqMy','CgXHEv9KDxi','y3GGy29VBgK','BJy0oYb4nJq','x2XPC3q','nxW0Fdm','6ycFiduWioASOs81','BhvNAw4UDJe','Ew9eufi','wvvrEuS','CvLSyva','BwvICuG','u3nqqwu','5PEG5O2FiezmqupVViG','tw96AwXSys8','DvnYD2m','uejrq3G','AuPPsfO','6z+Z6lsO6k+05PIo77YiDJeU','lvjLCY/MR43LUkyV','CgfNzsaOCMe','ihvYBa','B0THreq','Dhbxvfm','A2v5CW','BMfTzq','ns4WicHxAw4','ihnLC3nPB24','lJiG6lw35y6FigDK','suXgvKK','56cu5A6E5RwlihrVA2u','AwnPywWGBM8','B3mG5ywO5PMV5AoW77Yiuq','pxnNjMXHBMC','BI93zwjFBhK','qxrTB3mG5ywO5PMV','77YiyxbPy3GG5lIn','yxjYyxLIDwy','s3ftsvO','ChjVChm','rLHztNe','q1LitMm','77YittGWmo+8Iq','z2L6t04','C3jQAuq','77YiDg9Rzw4G5y+V','igX5CMLJ','A2neDxm','DhLWzq','BM93','whrhEuC','6z2EiePpt1GG5y2v','ywXSzw5Nzsa','6k+35Rgc5QgJ5l2n57k+56gU5y+w6zsU','zgLVioEoSos7HEEuQos6JG','yxbPy3GGsK8','zsbhzwnRBYK','nti2mty3mLvLugDdyG','44cb5lIn5y2h6zMn5QgJ77YBsgK','C3rHBMrHCMq','5y+V55sO77Ym5A6y5PA555U06l+E5Ash','r1fAzwS','Ce5ZEeq','iowMGUwUNUAkPEMuME+8Jos4JEMzJq','C2vJDgLVBL8','y29Kzq','D21Pzd0Xndi','sw1nELG','5Pwi5PE25PU/5O2I5lI65PYa5PAWia','D1jWtLO','AweG56YS5lIj5PA55O6L5y+J','BNr4y2O','C291CMnLlNa','Agz1CM0','BM8Ty2fJAgu','mcdNP5lVViNJGii','igvTChr5iha','B2zM','r1vIC2u','zuPYCMq','As5QB294lMm','AM9VEa','C2vHCMnO','DMfSDwu','zwqP','BwfW','ywXPDhK','Aw8UEhL6l2e','CMf3lMDPDgG','Aw4VCgX1z2K','ntaZiowgT+wnTca2','m++8Ie01mddVViNVVjS','DMTqBgO','DhvKAw8GBM8','sgKTuMvZiey','qKjku3i','5PkT5Ps+6zo+5O6L','CM9Izq','lJeUmY5QCW','svvlC1y','wMrJAw8','zJG0yw85Be0','CgfYC2u','5AAc5A6E5OQL6zsz5lIn6zMn57QN44cc','5A6E5Qch5RoO77Ym5lIn5ygA5lUy6ls5','A1rktei','C0zHB0G','6ycA6ygt77Yi5y+Q5zUE6jc95A6y5PA5','5Q2m6k+n5yAf5A65','sKfWBvm','wKfXweW','CMD1BwvUDhm','lMnVBs8','77YittuWmo+8Iq','zMvY','vxHtz0C','Dwj1C2vYy28','odrHBZLStuy','CMvZCg9UC2u','y3PJyM0','y2XptKq','svaG5ywO5PUY5PYQ6kEJ6zsb','Cw9pDvm','ywXIDw0','mNWZFdf8nxW','AgDKvfy','BhLYAwm','mtm5lJaUmc4','Ewn1sMe','5ywO5PMV5AoW6ycq5PUY5y+V55sO5OcN','Dg9Rzw7JGilORR7KUlO','AM9VEcbVzMy','nY4ZnIaOs0G','EMHFy24','CgKUCgHW','uxnqugK','AxnbCNjHEq','ufLitgW','CKXvDNe','zNzWwge','rg1guey','ig9MzIdLJ6/LGzZNLkG','Dg9mB3DLCKm','uKjeuxa','57QN5OUs5Ps2','ChvZAa','mJGZmtu4mgL5sKHArG','Bgf0Aw4X','jMnVDw50CNK','CMvQzwn0','mtaUmdSGv2K','zxjYB3jFy28','BxvZAwmTyxa','DwLfwuW','C3vWzxi','77YiquLnmo+8IE+8M2e','v3b3qM8','ExfxvhC','5Q2m5PUYsuq','DevxsLu','zxj1veC','swPszMW','nhWW','56cu5y+rmEwpTW','rvbItNq','5PEG6z+Z5RQq5l+H5OgV','C2XWu1y','ywzKAMS','mJbIzvnzCu8','lZuZnY4ZnG','6k+v5zcS77YB5PEG5O2Fl0HP','zNjVBq','DxrMltG','B1nPuLq','qxL6seO','B20VB3bLBMO','x2r1CG','AYbnudpVViHnoa','wg1hv2G','BgLZDa','tuLkCLq','yxbPy3GUyxm','txbyzu0','C3rHDhvZia','BhjJ','EufMB0e','Aw5KzxHpzG','shn2y0K','x2LUDgvYBMe','mhpVViHnnehVViXw','AwnPywWGBhK','CMfUz2u','D2LKDgG','yxj0Axn0x2W','qwvgswu','5O6L5A2x5Q61','5A6E5OQL6zsz77Ym5lIn6zMn57QN77Yj','s1ryCuC','mddVViNVVjTZDxbL','6jc95A6y5PA555U06l+E77YivKK','Ew1swK4','x2TLEt0Yytu','BxvZAwm','y29TlYOVC2K','ms4XlJm','wLvIEgu','57Uv6l+h77Yj77YBDJeUmq','ihvYBcaOyNi','A0rOqxG','qwD1Cgq','yxrTB3m','B1ngthK','sK9pwoMFS+s5Ka','DhjHy2Tjza','6A2u5PwW77Yi','C2L6zq','C0XZELO','uwj3D2i','BMv4Da','yMXL','DMLWx2zSywC','rvnqCgG','AM9VEcbFx04','zhzyBxi','5BIM5PEG5O2Fiezmqum','BK1WALi','5ywO5PMV5AoW5QgJ5Bcg5lIn5y+V55sO','C29Uz3m','BKf3tgK','yMfZzty0','rvHvwgC','C2vYvMfYAwe','mti4AYbnudm','CgzuB2e','mtq1otKXmvrJDgnjtW','AgvHzgvYCW','twvTtuG','ucdMM7lNM67KUlOGmZa','CYdLRPJMLRNOR5xLKkZVViZLPOi','zt0XoYbJB3u','B29IBwy','uuPruxG','x3nYyW','yuXfyM8','rwXewwe','AxrLBv9SAxm','zuX4Ehq','DgL0Bgu','vgjTyuG','y3GGzgLZywi','BgLUA3m','5lUK54Mm77Ym6BUy6k6K5AgRidi','ioMDNIbnudmG6A2u','rvvRz2O','otK5','sM5kuw0','B1P6q0u','DhvKAw8Gy2G','BNrLBNqUy28','5AoWiezmqupVViHr','yxHPB3m','iowUNUA1I+AbKUEPUU+8Jos4JEwgJq','C3rHDhvZ','ywXPDhLuzxG','ioAxOcbdB250zq','zwfYy2G','mti4AW','iowiHUMsN++8JdqYos8','mdi2lta5lti','y3GGBgLUAYa','CgfNzvbYB3a','wNzHrMm','B3vUza','rxzeyvy','mZiWAW','C3r1zgLViowpLG','z2L1yuS','BMDSzs97Awq','tKPkvNq','BNmVAM9VEc0','AKXmD2i','BhLYAwnFAwq','Ae9MEMq','v1jMz1v3','zMXHyW','Bs9OzwjPANu','y2fJAguUyxa','55UU5PEGigfWAwn4','BgvKigj5ihu','A3zLuhy','wufmq1q','iowpLUMtVUw8LEEuQo+8IowVVowfPq','B053C3q','DwDPBNmVBwe','Dg9tDhjPBMC','yxnZAwDU','DgvZDa','Cfbduha','A3bOAgC','ksbbChbSzvC','6zo+5ywC5BQv5BEY5lIl57Q/77YiDa','pteYogSGtva','D0zfrgq','rfDvzNa','55M9562j5lIa6l2U77Yj44cc','Ahr0Chm6lY8','AgLNAd0ZmJa','BgvUz3rO','odm1nZmXCvHvz0Hx','CMvMCMfPBL8','C29Uz21Pza','5Q2m6k+n54Q25Ocb','ienOCM9Tzs8','nIdOSipNOjtLRP7MTyVLJ6/NLkG','AgLYzxm','EsbRzxL3B3i','tefd77YiuLmWmq','B294l3yZl3m','zhvYyxrPB24','nhbwvfH5wa','s1rbCfq','qLzsD0i','whLRzLK','me0W77Yj44cc5lI76ycA6ygt','ioMDNIbgtefdia','y3G6ios4JEAuR+AmGEEAHa','lwzJz2KTyMK','y29UDgvUDc0','yxjPywjSzxm','rvr0D3i','igfWAwn4ioAmIq','6z+Z6lsO5QgJia','5zYO5O+s5lU26k6+572U5PU05O2I77Yj','B2TLBU+8IoM7MoIUPoIWGW','mJa0nW','AurLqKm','DxjS','zxHLyW','5lI76ycA6ygt5lIn5y+V55sO5PE255U0','BMCGzg93BG','B2zMAwnPywW','5PYQ55+L5PUY55UU','6ycA6ygt77YBz2rZDhu','zeTUDfy','y2zYzwuTCgW','AweVyxbPl2O','z2v0vxnLCLy','D1nHBeO','ie1qm+oaGvzjua','BwfZDgvY','ugLMvvy','5Q2m5PUY5zcn56EW','nZu0mJiWBwHjtvLP','DhjPBq','rJaWmo+8Iq','y3G6ioAxOoAsREAuVUMtVG','AxjLCY9Tyxm','mti4','ExbLCZ11CMW','77Yi5A6y5PA555U06l+E77Yj','CMvZB2X2zq','BwfZDgvYpEAVJq','sfjRAMK','BxnN','x18GBM90igy','ogzLmJm4mtu','DNHHz2G','AY8ZmJbRl2y','5PUY6zo+5O6L77Yi5PsV5OYbihC','ze50DwW','mtqYmtaXnLzwqLjVrW','DuPqwe4','yxbPlMPVB3G','EMzkEgS','tKThDha','AM9VEcbHCgK','77Yj77Ym55Ar5lY86zMn57QN5OUs5Ps2','Bvb5DNm','lJeWoq','AuzUAuW','twzVAei','Axn0','uejiAei','5PEG5O2FrKXbqW','v1LQvxO','yxrPB24','zLbiqum','77Ym572r57UClZv4Eca','ywXIDw1FBMe','pxPOx2nU','BKnHBgXIywm','5PsV5OYb6z+Z6lsO77YAmti4','yvz1BhO','EcdKUlRNRkZKUiNMLRNMJQxLJ6m','CMLJigvTChq','zw52','DgvYl2f0Bw8','5AsX6lsL6iEQ5yQO5yA35y20idy','B2XPBMCGzg8','nte5ywq7','q++8IefjttdVViK','qxrTB3pLHAJMMA/LO7a','AxncDwzMzxi','mZiWAYbnudm','CMLJ','l+woHUwpSUADOEEBRU+8IE+8JgG','5Pw0ie1qm++8Iq','D3D3lMPVB3G','v0XJvey','whncuvK','AKHoAge','sKrhAgC','q++8IeyWmddVViNVVjS'];_0x18d3=function(){return _0x5b37d6;};return _0x18d3();}(function(_0x4f0d1e,_0x45c850){function _0x906642(_0x4cfb9f,_0x445500){return _0x46f0(_0x4cfb9f-0x324,_0x445500);}function _0xd6335a(_0x55714b,_0x2c2b9f){return _0x46f0(_0x55714b- -0x307,_0x2c2b9f);}var _0x29d0c6=_0x4f0d1e();while(!![]){try{var _0x1c67c0=parseInt(_0xd6335a(0xff,0x1f))/0x1+parseInt(_0xd6335a(0x31,0x10d))/0x2+parseInt(_0xd6335a(0x89,0x12a))/0x3*(-parseInt(_0xd6335a(0xde,-0x2e))/0x4)+parseInt(_0xd6335a(0x47,-0x65))/0x5*(parseInt(_0xd6335a(-0x11a,-0x19a))/0x6)+-parseInt(_0xd6335a(-0xbf,-0x78))/0x7+-parseInt(_0xd6335a(-0x28,-0xa7))/0x8+-parseInt(_0x906642(0x6fe,0x692))/0x9;if(_0x1c67c0===_0x45c850)break;else _0x29d0c6['push'](_0x29d0c6['shift']());}catch(_0x334914){_0x29d0c6['push'](_0x29d0c6['shift']());}}}(_0x18d3,0xf3759),!(function(){var _0x590605={'YUQyK':function(_0x2737d5,_0x4a29af){return _0x2737d5(_0x4a29af);},'vxagh':function(_0x4f94d3,_0x5811c1){return _0x4f94d3==_0x5811c1;},'sFaoH':_0x182a60(-0x16c,-0xbe),'kphhg':function(_0x242a4c,_0x526e0b){return _0x242a4c!=_0x526e0b;},'dnYUF':_0x330653(0x1fb,0x12c)+'d','oKaDD':function(_0x1acd03,_0x4616f4){return _0x1acd03==_0x4616f4;},'jeOtJ':_0x330653(0x1c9,0xe3),'kvePv':function(_0x202ef,_0x5d45eb){return _0x202ef!==_0x5d45eb;},'uSrwc':_0x330653(0x26c,0x36b),'WpwBo':function(_0x3495fe,_0x4548cb){return _0x3495fe(_0x4548cb);},'xhCKg':function(_0x236dd8){return _0x236dd8();},'oobmf':function(_0x5af075,_0x5065df){return _0x5af075(_0x5065df);},'aRcLP':function(_0x51cb5b,_0xdf4b51){return _0x51cb5b+_0xdf4b51;},'pNsxD':function(_0x5cdb22,_0x3c6387){return _0x5cdb22*_0x3c6387;},'iDeBC':function(_0x2303e9,_0x2b94c8){return _0x2303e9(_0x2b94c8);},'ZvaFc':function(_0x5a95a2,_0x326b58){return _0x5a95a2(_0x326b58);},'pPCPp':function(_0x149a89,_0x1cb0af){return _0x149a89+_0x1cb0af;},'qYlaP':_0x182a60(-0xbb,-0x1ad)+_0x330653(0x1fd,0x16d),'yAfoA':_0x330653(0x16b,0xac)+_0x330653(0x318,0x27f)+_0x330653(0x33f,0x3d7)+_0x182a60(0x7b,-0x12)+_0x330653(0x1d5,0x13a),'QYqcX':function(_0x2c689d,_0x59fecb){return _0x2c689d(_0x59fecb);},'uJPXN':_0x182a60(0x33,-0x7d)+_0x330653(0x2c1,0x362),'pfToa':_0x330653(0x16b,0x24a)+_0x182a60(-0xec,-0x142)+_0x182a60(0x1f,0x42)+'d','jHNha':function(_0x9df413,_0x3efcbb){return _0x9df413(_0x3efcbb);},'rhhQo':function(_0x545551,_0x360124){return _0x545551(_0x360124);},'ETtwr':function(_0x6200,_0x48ae6b){return _0x6200!==_0x48ae6b;},'fPHAC':function(_0xba887,_0x59efd6){return _0xba887!==_0x59efd6;},'tEWJU':_0x330653(0x16b,0x26c)+_0x182a60(0x10,0x14)+_0x182a60(-0xd0,-0x42),'jwuUR':function(_0x5d3df7,_0x158f43){return _0x5d3df7 instanceof _0x158f43;},'GDIwl':function(_0x1c9e04,_0x2e95a2){return _0x1c9e04(_0x2e95a2);},'uiEYL':_0x182a60(-0x8e,-0x139),'iJiHZ':_0x182a60(-0x1ec,-0x1ad)+_0x182a60(-0x123,-0x120)+_0x330653(0x26b,0x2d8)+_0x330653(0x280,0x328),'EvDaV':_0x330653(0x2b9,0x358),'dsmVa':function(_0x2d13a6,_0x4fbd75){return _0x2d13a6===_0x4fbd75;},'aLEbo':_0x330653(0x359,0x2b4),'dKntV':_0x330653(0x37c,0x2af),'XykfY':function(_0x869ad2,_0x4a8fcd){return _0x869ad2===_0x4a8fcd;},'kTJLB':_0x330653(0x2f1,0x33c),'hgdTV':function(_0x24d7af,_0x56e566){return _0x24d7af+_0x56e566;},'ohsIz':_0x330653(0x16b,0x15b)+_0x182a60(-0x10c,-0x120)+_0x330653(0x363,0x38b)+_0x182a60(-0xf3,-0x23),'eLxxt':_0x182a60(-0xe7,-0x1ac),'XnGkD':function(_0x3da3db,_0x106b93){return _0x3da3db===_0x106b93;},'HsvcI':function(_0x13a38d,_0x417804){return _0x13a38d===_0x417804;},'QJQQx':function(_0x310222,_0x169f8c){return _0x310222===_0x169f8c;},'jLLwb':_0x330653(0x16b,0x196)+_0x182a60(-0xa9,-0x120)+_0x182a60(-0x8b,0x3)+_0x330653(0x1c7,0x1c7),'CYHNc':function(_0x41d7f5,_0x1e6fdf){return _0x41d7f5(_0x1e6fdf);},'tpWTS':function(_0x4b72e4,_0xe79e25){return _0x4b72e4<=_0xe79e25;},'PBQCx':_0x330653(0x16b,0x194)+_0x182a60(-0x159,-0x120)+_0x182a60(0x1,0xf)+_0x330653(0x212,0x117)+'h','HRkji':function(_0xd8f821,_0x12df0a){return _0xd8f821>_0x12df0a;},'EUkgj':function(_0x5e5118,_0x264acb){return _0x5e5118*_0x264acb;},'RBDQp':function(_0x4298b5,_0x183af9){return _0x4298b5<_0x183af9;},'fvpXa':function(_0x27265d,_0x1a4d9d){return _0x27265d+_0x1a4d9d;},'WLcTF':_0x330653(0x16b,0xf2)+_0x330653(0x1f8,0x1ee)+_0x330653(0x1f5,0x1b6),'FXYNq':_0x330653(0x1bb,0x172)+_0x330653(0x2af,0x35a),'czcbm':_0x182a60(-0x9d,-0xd4)+_0x330653(0x291,0x24e),'VrZOB':_0x330653(0x207,0x19d)+_0x330653(0x36d,0x306),'ntxcj':_0x182a60(-0x122,-0x17c)+_0x330653(0x25e,0x154)+'级）','eJrrd':function(_0x4c2373,_0x568c0f,_0x488e76){return _0x4c2373(_0x568c0f,_0x488e76);},'vCihE':function(_0x44c476,_0x2f8193){return _0x44c476+_0x2f8193;},'nAwLi':_0x330653(0x16b,0xe3)+_0x182a60(0xa2,0x4c)+_0x330653(0x36a,0x452),'iFniL':function(_0x580f33,_0x4b8424){return _0x580f33>=_0x4b8424;},'aVulz':_0x330653(0x366,0x369)+_0x330653(0x24f,0x24f),'NKGtp':_0x330653(0x1b9,0x286)+'l','oSFLy':function(_0x22b215,_0x28dde8){return _0x22b215+_0x28dde8;},'Agupd':function(_0x19f7ca,_0x2e10f4){return _0x19f7ca!==_0x2e10f4;},'nZlDT':function(_0x9fd8aa,_0x265f0){return _0x9fd8aa!==_0x265f0;},'vDEJN':_0x182a60(0x129,0x38)+_0x330653(0x2b7,0x1cb)+_0x182a60(-0x153,-0x117)+_0x330653(0x276,0x279)+_0x182a60(-0x137,-0x73),'DmFPF':function(_0x19ddcb,_0x104023){return _0x19ddcb(_0x104023);},'GUbse':_0x330653(0x271,0x17d),'mebqH':function(_0x25fa8f,_0x2e8e92){return _0x25fa8f||_0x2e8e92;},'ILFVI':_0x182a60(0x59,0x38)+_0x330653(0x18b,0xee)+_0x182a60(-0x168,-0x89),'oQQBf':_0x182a60(0x63,0x38)+_0x330653(0x33d,0x2f5)+_0x330653(0x26f,0x1ae)+_0x182a60(0xd,-0x4a)+_0x182a60(-0x11,0x44)+_0x330653(0x328,0x391),'WvgiB':function(_0x10631d){return _0x10631d();},'PifUV':function(_0x7ca658,_0x2fa445){return _0x7ca658(_0x2fa445);},'hfurm':function(_0x517343,_0x5d664b){return _0x517343(_0x5d664b);},'MpXeM':function(_0x3404da,_0x40df9a){return _0x3404da(_0x40df9a);},'oZzCE':function(_0x2674c6,_0x24b01e){return _0x2674c6===_0x24b01e;},'Vzcjk':function(_0x827f7f,_0x197d79){return _0x827f7f(_0x197d79);},'EPbNt':_0x182a60(-0x112,-0x1b)+_0x330653(0x1c3,0x260)+_0x330653(0x160,0x20a)+_0x182a60(-0x57,0x17),'ElDYa':function(_0x429354,_0x239347){return _0x429354(_0x239347);},'kDhAx':_0x330653(0x2a2,0x278)+_0x182a60(-0x1ae,-0xda)+_0x330653(0x234,0x2eb),'WYjUz':_0x330653(0x1cf,0x20e),'pxqPs':_0x182a60(-0x13b,-0x12c)+_0x182a60(-0x137,-0x18e),'YALCT':_0x182a60(-0x153,-0x14b)+_0x182a60(-0xa9,-0xf4),'PBHhB':_0x330653(0x2b3,0x2b6)+_0x330653(0x240,0x207)+_0x330653(0x179,0xaa),'MfohB':function(_0x59dfe6,_0xf95661){return _0x59dfe6(_0xf95661);},'afdjk':function(_0x417927,_0x39b3e5){return _0x417927(_0x39b3e5);},'qoOuS':function(_0x594938,_0x1cbc37,_0x2c2189){return _0x594938(_0x1cbc37,_0x2c2189);},'KTXqG':function(_0x172bed,_0x6602){return _0x172bed===_0x6602;},'TbmaH':_0x330653(0x2e9,0x2a5),'JApmS':function(_0x309d2b,_0x36b0e6){return _0x309d2b!==_0x36b0e6;},'vkPlj':_0x182a60(-0x74,-0xfe)+_0x330653(0x2c4,0x3ce),'qMYdl':function(_0x56aa41,_0x4ca85d){return _0x56aa41!==_0x4ca85d;},'zfJxk':function(_0x1cd14a,_0x3ae4ac){return _0x1cd14a===_0x3ae4ac;},'clOND':function(_0x1cbcb5,_0x956048){return _0x1cbcb5(_0x956048);},'xKVml':_0x182a60(-0x26f,-0x1ad)+_0x182a60(-0x12a,-0x16c)+_0x330653(0x188,0x268),'ESPph':function(_0x454f26,_0x8bb0e3){return _0x454f26!==_0x8bb0e3;},'wRpNZ':_0x330653(0x16b,0x1e2)+_0x330653(0x196,0x15b)+'用','ZUbxe':_0x330653(0x374,0x2c3),'nMpjR':_0x182a60(-0x111,-0x165),'KTApT':function(_0x1944c6,_0x475515){return _0x1944c6(_0x475515);},'QgYya':function(_0x438888,_0x115232){return _0x438888(_0x115232);},'GQZek':function(_0xd3d218,_0x40095){return _0xd3d218+_0x40095;},'sLszZ':_0x330653(0x1a8,0xe8)+_0x330653(0x27c,0x238)+_0x330653(0x2ee,0x330)+':','dvXmr':function(_0x46c232,_0x5e4398){return _0x46c232(_0x5e4398);},'JEGXm':_0x182a60(-0x12,0x5),'wSalJ':_0x182a60(-0x34,0x6c),'SsPAe':_0x330653(0x329,0x22c),'ycuJa':function(_0x3239fc,_0x254c7e){return _0x3239fc(_0x254c7e);},'AkMhE':function(_0x39aa19,_0x3643ce){return _0x39aa19(_0x3643ce);},'NJJVt':_0x182a60(-0xbd,-0x7b),'MaaRg':function(_0xb337aa,_0x4d5458){return _0xb337aa(_0x4d5458);},'Pkqso':_0x330653(0x284,0x371)+_0x330653(0x1d0,0xe3)+_0x182a60(-0x6a,0x22),'Zdcio':_0x330653(0x1c5,0x2a2),'BLskf':_0x182a60(-0xf0,-0x1a5),'EXUXg':_0x182a60(-0x1ae,-0x10e),'ymRZN':_0x182a60(-0xa0,-0xec)+_0x182a60(-0x30,0x69),'ZAqXL':_0x182a60(-0x6f,-0x113)+_0x330653(0x184,0x13e),'qEUuC':_0x182a60(-0x16,-0xd6)+_0x330653(0x322,0x2bc)+_0x330653(0x1d1,0x108),'gizON':_0x330653(0x1a7,0x19c),'rLUvq':_0x182a60(-0x67,0x19),'yoDPR':_0x330653(0x33b,0x430),'ImMzX':_0x330653(0x350,0x3cb)+_0x182a60(-0xb6,-0xa1)+_0x330653(0x293,0x381)+_0x182a60(0xad,0x9)+_0x182a60(-0x81,0x24)+_0x330653(0x1ce,0x179)+_0x330653(0x377,0x46a)+_0x182a60(-0xcf,0x2c)+_0x182a60(0x68,-0xa0)+_0x330653(0x336,0x338)+_0x330653(0x267,0x28e)+_0x330653(0x226,0x120)+_0x330653(0x281,0x1a2),'giuaK':_0x330653(0x2f3,0x3af),'AyzHJ':_0x182a60(0x2,-0xa8),'dNtul':_0x330653(0x2eb,0x2a7),'slpSV':_0x182a60(-0x2d,-0x56),'BVRwB':_0x330653(0x17b,0x18e)+_0x182a60(-0x182,-0x1b5)+_0x182a60(-0x91,-0x169)+_0x182a60(-0x124,-0xfd)+_0x182a60(-0x103,-0x183),'QsPPi':_0x330653(0x269,0x214),'PYHLl':_0x182a60(0x36,-0xc2)+_0x182a60(-0x1ac,-0x144)+_0x182a60(-0x5d,0x54)+_0x182a60(-0x3,-0xdb)+'n）','JnJQm':_0x330653(0x1c0,0xcd)+_0x182a60(-0x19e,-0x19b)+_0x330653(0x24c,0x359)+_0x182a60(-0x4f,0x53)+_0x182a60(-0x281,-0x1a1)+_0x330653(0x181,0x281)+_0x182a60(-0x27f,-0x181)+_0x182a60(0x103,0x5d)+_0x182a60(-0x10,-0xc3)+_0x330653(0x19e,0xc0)+_0x330653(0x225,0x150)+_0x330653(0x32a,0x327)+_0x182a60(-0x161,-0x9f)+_0x330653(0x26a,0x23a)},_0x1845d7=_0x590605[_0x182a60(-0x14d,-0x140)](require,_0x330653(0x323,0x3c9)),_0x27654a=_0x590605[_0x330653(0x1bc,0xdd)],_0x5083f6=0x1f40,_0x513322=_0x330653(0x22d,0x1cc)+_0x182a60(-0x74,-0xdf)+_0x182a60(-0x15c,-0x101)+_0x330653(0x2b5,0x1fe)+_0x330653(0x222,0x20b)+_0x182a60(0xd8,0x32)+_0x182a60(-0x168,-0x15b)+_0x330653(0x2a3,0x33f)+_0x182a60(-0x151,-0x15a)+_0x182a60(-0x6f,-0xc1)+_0x330653(0x357,0x302)+_0x182a60(-0x171,-0x7a)+_0x330653(0x1eb,0x1c7)+_0x330653(0x2c8,0x2f7),_0x466a45=0x0,_0x510310=0x0,_0x459e1d={'standard':_0x182a60(-0x2f,0x6c),'high':_0x330653(0x31d,0x2ac),'super':_0x182a60(0xa4,0x5)},_0x2b3f1d={'standard':_0x590605[_0x330653(0x283,0x2ac)],'high':_0x330653(0x191,0x1c2),'super':_0x590605[_0x182a60(-0xe7,-0x130)],'hires':_0x590605[_0x330653(0x305,0x3e9)],'master':_0x330653(0x1ee,0x177),'atmos':_0x330653(0x185,0xd8)},_0x1466e3={'standard':_0x182a60(0x34,-0x11)+_0x330653(0x290,0x25b),'high':_0x330653(0x187,0x1e3)+_0x182a60(-0xd4,-0xcf),'super':_0x590605[_0x330653(0x2e7,0x3c0)],'hires':_0x182a60(-0x176,-0x9b)+_0x330653(0x35b,0x46e)+'）','master':_0x590605[_0x330653(0x28d,0x289)],'atmos':_0x590605[_0x182a60(-0x176,-0xfa)]},_0x5c8178={'standard':0x60,'high':0x100},_0x191e41={'64k':_0x590605[_0x330653(0x289,0x2fa)],'96k':_0x590605[_0x330653(0x289,0x271)],'128k':_0x182a60(0x29,-0xbe),'low':_0x590605[_0x182a60(-0x8b,-0x8f)],'standard':_0x330653(0x25a,0x1e7),'original':_0x590605[_0x182a60(-0x154,-0x8f)],'192k':_0x590605[_0x182a60(-0x146,-0xce)],'320k':_0x590605[_0x330653(0x24a,0x2b8)],'high':_0x590605[_0x182a60(-0x119,-0xce)],'exhigh':_0x590605[_0x330653(0x24a,0x2de)],'hq':_0x182a60(-0xe9,-0x171),'flac':_0x182a60(-0x10e,-0x5f),'sq':_0x330653(0x2b9,0x2e1),'lossless':_0x590605[_0x330653(0x330,0x3f8)],'super':_0x182a60(-0x18,-0x5f),'zq':_0x182a60(-0x43,-0x5f),'flac24bit':_0x330653(0x359,0x3b8),'hires':_0x182a60(-0x94,0x41),'higher':_0x590605[_0x182a60(-0xc5,-0x6)],'master':_0x590605[_0x182a60(0x13,0x5e)],'vinyl':_0x330653(0x37c,0x3ff),'atmos':_0x330653(0x2f1,0x33b),'dolby':_0x182a60(0xa2,-0x27),'atmos_plus':_0x590605[_0x330653(0x288,0x271)]},_0x38e7a0={'standard':_0x590605[_0x182a60(-0x1b6,-0xed)],'high':_0x590605[_0x330653(0x2a9,0x20d)],'super':_0x330653(0x33b,0x33d),'hires':_0x590605[_0x182a60(0xc,-0x6)],'master':_0x182a60(0x6b,0x64),'atmos':_0x330653(0x2f1,0x250)},_0x49cd7c={'128k':_0x590605[_0x182a60(-0x3e,-0xed)],'320k':_0x330653(0x331,0x2a6),'96k':_0x182a60(-0xa3,-0x149),'lossless':_0x330653(0x33b,0x23a),'999k':_0x590605[_0x182a60(-0x1c0,-0xf1)]};function _0x7db2fe(_0x3bd85d){var _0x52c173=_0x590605[_0x360052(0x636,0x6d9)](String,_0x590605[_0x360052(0x570,0x4b6)](null,_0x3bd85d)||''===_0x3bd85d?_0x1f785(-0x61,0x5c):_0x3bd85d);function _0x360052(_0x45e7b8,_0x92e74e){return _0x330653(_0x45e7b8-0x40e,_0x92e74e);}function _0x1f785(_0x14f3a8,_0x469e55){return _0x330653(_0x469e55- -0x1fe,_0x14f3a8);}return _0x191e41[_0x52c173]||_0x590605[_0x360052(0x697,0x77f)];}function _0x34c54e(_0x2ac58f,_0x26ac50){var _0x5009c5=String(null==_0x2ac58f?'':_0x2ac58f);return _0x49cd7c[_0x5009c5]?_0x49cd7c[_0x5009c5]:_0x38e7a0[_0x5009c5]?_0x38e7a0[_0x5009c5]:_0x191e41[_0x5009c5]?_0x38e7a0[_0x191e41[_0x5009c5]]:_0x26ac50||_0x5009c5;}function _0x10786e(_0x5759b3){function _0x5b3ecc(_0x5c5fee,_0x16fdf5){return _0x330653(_0x16fdf5-0x146,_0x5c5fee);}return _0x590605[_0x5b3ecc(0x279,0x2a8)](null,_0x5759b3)?'':String(_0x5759b3);}function _0x3d0cb1(_0x51a676,_0x48cd77){var _0x2a2534={'IjRfl':function(_0x1aa296,_0x140fb1){return _0x1aa296>_0x140fb1;}},_0x54343c=new Map();return{'get':function(_0x474d04){function _0x4731e7(_0x187415,_0x2bb615){return _0x46f0(_0x187415-0x123,_0x2bb615);}function _0x1c651a(_0x34ece1,_0xf5b562){return _0x46f0(_0xf5b562-0x16e,_0x34ece1);}var _0x31f669=_0x54343c[_0x1c651a(0x3bb,0x408)](_0x474d04);if(_0x31f669){if(!_0x2a2534[_0x1c651a(0x511,0x4b5)](Date[_0x4731e7(0x3fa,0x308)]()-_0x31f669['t'],_0x48cd77))return _0x54343c[_0x1c651a(0x2c7,0x3c7)](_0x474d04),_0x54343c[_0x1c651a(0x35d,0x3e8)](_0x474d04,_0x31f669),_0x31f669['v'];_0x54343c[_0x4731e7(0x37c,0x2ec)](_0x474d04);}},'set':function(_0x1ba55c,_0x470c5d){function _0x58404f(_0x30ba45,_0x259677){return _0x46f0(_0x30ba45- -0x25c,_0x259677);}function _0x2f02e6(_0x8ca7bd,_0x5f220a){return _0x46f0(_0x8ca7bd- -0x20f,_0x5f220a);}for(_0x54343c[_0x2f02e6(0x4a,0xd)](_0x1ba55c),_0x54343c[_0x58404f(0x1e,0x7d)](_0x1ba55c,{'v':_0x470c5d,'t':Date[_0x2f02e6(0xc8,0xf0)]()});_0x2a2534[_0x58404f(0xeb,0x128)](_0x54343c[_0x2f02e6(0x16e,0x252)],_0x51a676);)_0x54343c[_0x2f02e6(0x4a,-0x40)](_0x54343c[_0x2f02e6(0xaf,0xc2)]()[_0x2f02e6(0x171,0x22a)]()[_0x58404f(0x9d,-0x4e)]);}};}var _0x5356d7=_0x3d0cb1(0x32,0x927c0),_0x3eae55=_0x3d0cb1(0x1e,0x493e0),_0x1d293c=_0x3d0cb1(0x32,0x36ee80);function _0x14024e(){function _0x127b43(_0x1dd523,_0x1b29c6){return _0x182a60(_0x1dd523,_0x1b29c6-0x431);}function _0x4cd153(_0x153eae,_0x2ebbc7){return _0x182a60(_0x2ebbc7,_0x153eae-0x6dd);}try{var _0x373c86=_0x590605[_0x127b43(0x473,0x462)](_0x590605[_0x127b43(0x3fb,0x2f9)],typeof global)&&global[_0x4cd153(0x544,0x440)]?global[_0x4cd153(0x544,0x502)]:null;return _0x373c86&&_0x590605[_0x127b43(0x32b,0x34e)](_0x590605[_0x4cd153(0x576,0x49b)],typeof _0x373c86[_0x127b43(0x496,0x492)+_0x4cd153(0x72c,0x63b)])&&_0x373c86[_0x127b43(0x3dc,0x492)+_0x4cd153(0x72c,0x685)]()||{};}catch(_0x104077){return{};}}function _0x579834(){function _0x4404ec(_0x168cb9,_0x104b66){return _0x330653(_0x104b66- -0x2b6,_0x168cb9);}function _0x4465ee(_0x3b4214,_0x4cfb1c){return _0x330653(_0x3b4214- -0x209,_0x4cfb1c);}return _0x590605[_0x4465ee(0x137,0x10a)](_0x590605[_0x4404ec(-0x183,-0x88)],_0x590605[_0x4465ee(0xb2,0x15f)](_0x10786e,_0x590605[_0x4465ee(-0xd,0x16)](_0x14024e)[_0x4404ec(-0xa7,-0x101)+'n'])[_0x4465ee(0x177,0x100)]()[_0x4465ee(0xa4,0x19c)+_0x4465ee(0x2,0x10e)]());}function _0x5aabae(_0x7e2b53){var _0x3af0ca=_0x590605[_0x4d29ed(0x4ec,0x51b)](_0x10786e,_0x7e2b53)[_0x3d8c3f(0x46c,0x480)]();function _0x4d29ed(_0x1c382c,_0x261d9b){return _0x182a60(_0x261d9b,_0x1c382c-0x5dc);}if(_0x3af0ca[_0x4d29ed(0x59d,0x652)]('%')>=0x0)try{_0x3af0ca=decodeURIComponent(_0x3af0ca);}catch(_0xecb257){}function _0x3d8c3f(_0x1587e3,_0x103f40){return _0x182a60(_0x103f40,_0x1587e3-0x404);}return _0x3af0ca;}function _0x226ff4(_0x439892){function _0x1b4f3b(_0x13a479,_0xd98ca4){return _0x330653(_0xd98ca4-0x3ab,_0x13a479);}function _0x101649(_0x1bdab3,_0x1617ac){return _0x330653(_0x1617ac-0x2ef,_0x1bdab3);}var _0x2d728f=/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/[_0x101649(0x6b3,0x65f)](_0x590605[_0x101649(0x6f4,0x5fe)](_0x10786e,_0x439892)[_0x101649(0x5a5,0x66f)]());return _0x2d728f?void 0x0!==_0x2d728f[0x3]?0xe10*Number(_0x2d728f[0x1])+0x3c*Number(_0x2d728f[0x2])+Number(_0x2d728f[0x3]):_0x590605[_0x1b4f3b(0x555,0x563)](_0x590605[_0x1b4f3b(0x59f,0x608)](0x3c,_0x590605[_0x1b4f3b(0x6f8,0x719)](Number,_0x2d728f[0x1])),_0x590605[_0x1b4f3b(0x676,0x6ba)](Number,_0x2d728f[0x2])):0x0;}function _0x138322(_0x90698f,_0x417925){if(!_0x579834())return Promise[_0x1b8c13(-0x35,0xc3)](new Error(_0x590605[_0x1b8c13(-0x11,-0x6a)]));if(Date[_0x11d381(0x18f,0x181)]()<_0x510310)return Promise[_0x1b8c13(-0x35,-0x106)](new Error(_0x1b8c13(-0x17e,-0x19a)+_0x1b8c13(-0xc8,-0x49)+_0x11d381(0x2b1,0x30f)));function _0x1b8c13(_0x461c69,_0x2c4bf6){return _0x182a60(_0x2c4bf6,_0x461c69-0x2f);}function _0x11d381(_0x10bdf7,_0x270d51){return _0x182a60(_0x270d51,_0x10bdf7-0x257);}var _0x708182=Object[_0x11d381(0x285,0x1d3)]({},_0x90698f,{'token':_0x590605[_0x11d381(0x167,0x252)](_0x10786e,_0x14024e()[_0x1b8c13(-0x134,-0x1c9)+'n'])[_0x11d381(0x2bf,0x2dc)]()||_0x27654a});return _0x1845d7[_0x1b8c13(-0xd6,-0x3a)](_0x11d381(0x28f,0x2a3)+_0x11d381(0x213,0x2b0)+_0x11d381(0x2b7,0x2f0)+_0x1b8c13(-0x137,-0x221)+'c',{'params':_0x708182,'timeout':_0x417925||_0x5083f6,'headers':{'User-Agent':_0x513322}})[_0x1b8c13(-0x144,-0x7a)](function(_0x343b3b){var _0x7e5f22=_0x343b3b[_0xf14575(-0xb6,-0x45)];function _0x9728ae(_0x519cea,_0x49beca){return _0x11d381(_0x49beca- -0x149,_0x519cea);}function _0xf14575(_0x39fb8f,_0x471727){return _0x11d381(_0x471727- -0x150,_0x39fb8f);}if(!_0x7e5f22||_0x590605[_0xf14575(0x10d,0x12f)](0xc8,_0x590605[_0x9728ae(0x1b7,0x124)](Number,_0x7e5f22[_0xf14575(-0x97,0x4f)])))throw new Error(_0x590605[_0x9728ae(0x156,0x13e)](_0x590605[_0x9728ae(-0xbe,-0x52)](_0x590605[_0xf14575(0x115,0x18)],_0x7e5f22&&_0x7e5f22[_0x9728ae(-0x46,0x56)])+'\x20',_0x10786e(_0x7e5f22&&_0x7e5f22[_0x9728ae(-0x1b5,-0xab)])));return _0x7e5f22;})[_0x1b8c13(-0xe5,-0x14c)](function(_0x6dbb30){function _0x3f379d(_0x45511b,_0x73b76e){return _0x1b8c13(_0x45511b-0x289,_0x73b76e);}var _0x14c07d=_0x6dbb30&&_0x6dbb30[_0x3f379d(0x235,0x16b)]&&_0x6dbb30[_0x1d7965(0x390,0x34e)][_0x1d7965(0x420,0x31a)];function _0x1d7965(_0xc673cb,_0x96936a){return _0x1b8c13(_0xc673cb-0x3e4,_0x96936a);}throw(!_0x14c07d||_0x14c07d>=0x1f4)&&(_0x510310=Date[_0x3f379d(0x1f0,0x2cd)]()+0xea60),_0x6dbb30;});}function _0x757cdb(_0x1af59f,_0x169141){var _0x2e1c63=_0x590605[_0x2ed6b0(-0x132,-0x1cf)][_0x2ed6b0(-0x248,-0x140)]('|'),_0x2b0ac7=0x0;function _0x3fd471(_0x1f4c9d,_0x294780){return _0x182a60(_0x1f4c9d,_0x294780-0x2d5);}function _0x2ed6b0(_0x132b70,_0x29de6f){return _0x182a60(_0x132b70,_0x29de6f- -0x1e);}while(!![]){switch(_0x2e1c63[_0x2b0ac7++]){case'0':return _0x656d71?Promise[_0x3fd471(0x1cf,0x119)](_0x656d71):_0x590605[_0x3fd471(0x2da,0x2cc)](_0x138322,{'msg':_0x151a43,'br':0x4,'country':'hk'})[_0x3fd471(0x207,0x162)](function(_0x21ed5b){function _0x258e43(_0x3fa6e4,_0x7d3481){return _0x2ed6b0(_0x7d3481,_0x3fa6e4-0x109);}var _0x4a0d5b={'Qbwwb':function(_0x42a680,_0x8c874c){return _0x42a680(_0x8c874c);},'XsBQY':function(_0x3c3705,_0x5b0cc6){function _0x4eb1a2(_0x612b87,_0x21e8ae){return _0x46f0(_0x21e8ae- -0x2a7,_0x612b87);}return _0x590605[_0x4eb1a2(-0xf3,-0x1e)](_0x3c3705,_0x5b0cc6);},'JDGhg':_0x258e43(0x151,0x1d1),'KqSIZ':_0x258e43(-0x7a,-0x141)};function _0x19198f(_0x3226d5,_0x301a29){return _0x2ed6b0(_0x3226d5,_0x301a29-0x118);}var _0x31b2a6=(_0x21ed5b[_0x258e43(-0x61,-0x123)]&&_0x21ed5b[_0x258e43(-0x61,-0x97)][_0x258e43(0xd5,0x174)]||[])[_0x258e43(0x47,0x119)](function(_0x1a38b8){var _0x363640=_0x4a0d5b[_0x6a15e6(0xf4,0x1f2)](_0x5aabae,_0x1a38b8[_0x6a15e6(0x289,0x1b7)]),_0x2181bc=_0x10786e(_0x1a38b8[_0x46ad61(0x630,0x528)]),_0x42d14c=_0x4a0d5b[_0x46ad61(0x5d3,0x5d3)](Number,_0x1a38b8['序号']);function _0x6a15e6(_0x29a9f6,_0x1ad7b8){return _0x258e43(_0x1ad7b8-0x127,_0x29a9f6);}function _0x46ad61(_0x2a2f3c,_0x12a9fc){return _0x258e43(_0x2a2f3c-0x508,_0x12a9fc);}return _0x2181bc||_0x363640?{'id':_0x2181bc||_0x363640,'title':_0x4a0d5b[_0x46ad61(0x468,0x35a)](_0x10786e,_0x1a38b8[_0x4a0d5b[_0x6a15e6(-0x33,0x89)]]),'artist':_0x4a0d5b[_0x6a15e6(0x24b,0x1f2)](_0x10786e,_0x1a38b8['歌手'])||_0x4a0d5b[_0x6a15e6(0x77,0x13f)],'album':_0x10786e(_0x1a38b8['专辑']),'duration':_0x226ff4(_0x1a38b8['时长']),'cover':'','_src':{'joox':{'kw':_0x151a43,'n':_0x42d14c,'trackId':_0x363640,'songmid':_0x2181bc,'lyricId':_0x363640}}}:null;})[_0x258e43(-0x46,0x98)](function(_0x275d85){function _0x45402b(_0x4ec59e,_0x39cef6){return _0x19198f(_0x39cef6,_0x4ec59e-0x430);}return _0x275d85&&_0x275d85[_0x45402b(0x528,0x48d)];});return _0x5356d7[_0x19198f(0xda,-0x2b)](_0x5e50ed,_0x31b2a6),_0x31b2a6;});case'1':if((_0x169141||0x1)>0x1)return Promise[_0x2ed6b0(-0x251,-0x1da)]([]);continue;case'2':var _0x151a43=_0x590605[_0x2ed6b0(-0x1b8,-0x134)](_0x10786e,_0x1af59f)[_0x2ed6b0(0x45,0x4a)]();continue;case'3':if(!_0x151a43)return Promise[_0x3fd471(0x20f,0x271)](new Error(_0x590605[_0x3fd471(0x256,0x2c5)]));continue;case'4':var _0x5e50ed=_0x590605[_0x3fd471(0x263,0x175)](_0x151a43+'|',_0x169141||0x1),_0x656d71=_0x5356d7[_0x2ed6b0(-0x194,-0x123)](_0x5e50ed);continue;case'5':if(!_0x579834())return Promise[_0x3fd471(0x1c6,0x271)](new Error(_0x590605[_0x3fd471(0x209,0x295)]));continue;}break;}}function _0x145679(_0xdd0228,_0x1f5963){var _0x321cf9={'MemMH':function(_0x482369,_0x1f9614){function _0x5b6379(_0x532d40,_0x332ee5){return _0x46f0(_0x332ee5-0x2ad,_0x532d40);}return _0x590605[_0x5b6379(0x5cb,0x643)](_0x482369,_0x1f9614);},'kcDus':_0x42f119(0x32a,0x3f0)};function _0x4b48aa(_0xe53a9f,_0x4922d9){return _0x182a60(_0x4922d9,_0xe53a9f-0xf);}if(!_0x579834())return Promise[_0x42f119(0x260,0x35a)](new Error(_0x42f119(0x117,0x7e)+_0x4b48aa(0xf,-0x6)+_0x42f119(0x2eb,0x312)+_0x4b48aa(-0x3,-0x96)+_0x42f119(0x181,0x1de)));var _0x2d6a4f=_0x590605[_0x42f119(0x2f4,0x1e1)](_0x590605[_0x4b48aa(0x65,0xf1)](_0x10786e,_0xdd0228),'|')+_0x590605[_0x42f119(0x13a,0x67)](_0x10786e,_0x1f5963),_0x42bd7d=_0x3eae55[_0x4b48aa(-0xf6,-0x9a)](_0x2d6a4f);function _0x42f119(_0x5d30a4,_0x1bdde3){return _0x182a60(_0x1bdde3,_0x5d30a4-0x2c4);}return _0x42bd7d?Promise[_0x4b48aa(-0x1ad,-0xc5)](_0x42bd7d):_0x138322({'msg':_0x590605[_0x4b48aa(-0x15f,-0x4f)](_0x10786e,_0xdd0228),'br':0x4,'country':'hk','n':_0x1f5963})[_0x4b48aa(-0x164,-0x160)](function(_0x43a386){function _0x3957b8(_0x5b689f,_0x331a5){return _0x4b48aa(_0x5b689f-0x73e,_0x331a5);}function _0x165050(_0x1a2229,_0x11aea0){return _0x4b48aa(_0x11aea0-0x5b9,_0x1a2229);}var _0x3eaf09=_0x43a386[_0x165050(0x44e,0x47c)]||{};if(!_0x3eaf09[_0x165050(0x498,0x52f)])throw new Error(_0x3957b8(0x5a0,0x50a)+_0x3957b8(0x7b7,0x755)+_0x3957b8(0x717,0x7d0));var _0x513f09={'links':_0x3eaf09[_0x165050(0x4d1,0x52f)],'lyric':_0x321cf9[_0x165050(0x5a6,0x5bb)](_0x10786e,_0x3eaf09[_0x165050(0x573,0x53b)]),'lyricState':_0x321cf9[_0x3957b8(0x740,0x798)](_0x10786e,_0x3eaf09[_0x165050(0x618,0x606)]),'duration':_0x226ff4(_0x3eaf09['时长']),'title':_0x321cf9[_0x165050(0x5f1,0x5bb)](_0x10786e,_0x3eaf09[_0x321cf9[_0x3957b8(0x683,0x77b)]])};return _0x513f09[_0x165050(0x47f,0x54d)][_0x3957b8(0x787,0x7e7)]>0xa&&_0x1d293c[_0x165050(0x41a,0x4a3)](_0x2d6a4f,_0x513f09[_0x3957b8(0x6d2,0x7e8)]),_0x3eae55[_0x165050(0x57b,0x4a3)](_0x2d6a4f,_0x513f09),_0x513f09;});}function _0x7693f5(_0x3a4f6d,_0x23aa86,_0xcc656e){function _0x572618(_0x159145,_0x338c0b){return _0x182a60(_0x159145,_0x338c0b-0x675);}function _0x2321e9(_0x577270,_0x178f1a){return _0x182a60(_0x178f1a,_0x577270-0x288);}return _0x1845d7[_0x572618(0x4f5,0x570)](_0x3a4f6d,{'responseType':_0x590605[_0x2321e9(0x206,0x2ec)],'headers':{'Range':_0x590605[_0x572618(0x427,0x521)],'User-Agent':_0x513322},'timeout':_0x5083f6})[_0x572618(0x59f,0x502)](function(_0x276d15){var _0x512e31=_0x276d15[_0x4241f4(0x485,0x3a0)];function _0x4241f4(_0x2fa52c,_0x408cb9){return _0x2321e9(_0x408cb9-0x10b,_0x2fa52c);}function _0x489af5(_0x45356e,_0x4e2ede){return _0x2321e9(_0x4e2ede- -0x255,_0x45356e);}if(_0x590605[_0x489af5(0x51,0x83)](0xc8,_0x512e31)&&_0x590605[_0x489af5(-0x12f,-0x16f)](0xce,_0x512e31))throw new Error(_0x590605[_0x489af5(-0x51,0x63)](_0x590605[_0x489af5(0x1f,-0x27)],_0x512e31));var _0xbf77d8=_0x276d15[_0x489af5(-0x7,-0x119)],_0x2f5e07=Buffer[_0x489af5(-0x1fa,-0x15f)](_0xbf77d8)?_0xbf77d8:_0x590605[_0x489af5(-0xfc,-0x11d)](_0xbf77d8,ArrayBuffer)?Buffer[_0x4241f4(0x2a6,0x345)](new Uint8Array(_0xbf77d8)):Buffer[_0x489af5(-0x10b,-0x1b)](_0x590605[_0x489af5(-0x1fb,-0xf8)](String,_0xbf77d8),_0x590605[_0x489af5(0xc8,-0x2d)]);if(!_0x2f5e07||_0x2f5e07[_0x489af5(0x29,0x6d)]<0x8)throw new Error(_0x590605[_0x489af5(-0x12,-0xb5)]);var _0x2cee39=_0x2f5e07[_0x489af5(-0xe7,-0x14d)](0x0,0x4)[_0x489af5(0x13d,0x60)](_0x4241f4(0x2c8,0x32d)),_0x4876e7=_0x590605[_0x489af5(-0x6f,0x4b)]===_0x23aa86||_0x590605[_0x4241f4(0x2b2,0x290)](_0x590605[_0x4241f4(0x2fd,0x38d)],_0x23aa86)||_0x590605[_0x489af5(0xee,0x91)]===_0x23aa86||_0x590605[_0x489af5(0x12f,0x7c)](_0x590605[_0x489af5(-0x9f,-0x5d)],_0x23aa86);if(_0x4876e7&&_0x590605[_0x4241f4(0x329,0x3e3)](_0x4241f4(0x197,0x23a),_0x2cee39))throw new Error(_0x590605[_0x489af5(0xa,-0x49)](_0x590605[_0x4241f4(0x2b4,0x218)]+_0x2cee39[_0x489af5(-0x150,-0x14d)](0x0,0x4),_0x590605[_0x4241f4(0x327,0x390)]));if(!_0x4876e7){var _0x242746=_0x2f5e07[0x0],_0x5b2222=_0x2f5e07[0x1];if(!(_0x590605[_0x4241f4(0x377,0x3dc)](0x49,_0x242746)&&_0x590605[_0x489af5(-0x132,-0x141)](0x44,_0x5b2222)&&_0x590605[_0x489af5(0x93,-0xb)](0x33,_0x2f5e07[0x2]))&&!(_0x590605[_0x489af5(0x94,0x2b)](0xff,_0x242746)&&!(0xe0&~_0x5b2222)))throw new Error(_0x590605[_0x489af5(-0x65,0x52)]);}var _0x328583=_0x590605[_0x489af5(-0x9a,-0x9d)](_0x10786e,_0x276d15[_0x4241f4(0x272,0x385)]&&_0x276d15[_0x4241f4(0x3a6,0x385)][_0x489af5(0x182,0x81)+_0x4241f4(0x2df,0x359)]),_0x5c0930=_0x590605[_0x489af5(0x152,0x89)](_0x10786e,_0x276d15[_0x4241f4(0x371,0x385)]&&_0x276d15[_0x489af5(-0x9f,0x25)][_0x4241f4(0x461,0x3e1)+_0x4241f4(0x489,0x3cd)]),_0x128643=0x0;if(_0x328583[_0x4241f4(0x2f8,0x354)]('/')>=0x0&&'*'!==_0x328583[_0x4241f4(0x2fc,0x271)]('/')[0x1]?_0x128643=Number(_0x328583[_0x4241f4(0x26b,0x271)]('/')[0x1])||0x0:0xc8===_0x512e31&&(_0x128643=Number(_0x5c0930)||_0x2f5e07[_0x4241f4(0x440,0x3cd)]),_0x590605[_0x4241f4(0x263,0x2b1)](_0x128643,0x0)&&(_0x128643=Number(_0x5c0930)||0x0),_0x128643<=0x0)throw new Error(_0x590605[_0x4241f4(0x3a8,0x2aa)]);var _0x25a92b=_0x5c8178[_0x23aa86];if(_0x25a92b&&_0x590605[_0x4241f4(0x279,0x1d9)](_0xcc656e,0x0)){var _0x2bc309=Math[_0x489af5(-0x1ce,-0x12f)](_0x590605[_0x4241f4(0x3cf,0x397)](0x8,_0x128643)/0x3e8/_0xcc656e);if(_0x590605[_0x489af5(0x96,-0x37)](_0x2bc309,_0x25a92b))throw new Error(_0x590605[_0x4241f4(0x416,0x317)](_0x590605[_0x489af5(0x19,0x63)](_0x590605[_0x4241f4(0x26b,0x325)](_0x590605[_0x489af5(-0x211,-0x159)],_0x2bc309)+_0x4241f4(0x15d,0x22b),_0x25a92b),_0x590605[_0x489af5(-0xa1,-0x9e)]));}return{'url':_0x3a4f6d,'size':_0x128643};});}function _0x26c4a9(_0x519330,_0x379e3a){function _0x3a37fe(_0x11e39c,_0x1d5194){return _0x182a60(_0x1d5194,_0x11e39c-0x30c);}function _0x3feb1c(_0x4eb0a6,_0x1ae109){return _0x182a60(_0x4eb0a6,_0x1ae109-0x504);}var _0x3dfb9f={'oSiRT':function(_0x91c9c0,_0x2082ce){return _0x91c9c0+_0x2082ce;},'eruTG':_0x590605[_0x3a37fe(0x25a,0x14a)]},_0x22c4cd=_0x2b3f1d[_0x379e3a];return _0x22c4cd?_0x590605[_0x3feb1c(0x3e9,0x45a)](_0x145679,_0x519330['kw'],_0x519330['n'])[_0x3feb1c(0x3ce,0x391)](function(_0x38ce2f){function _0x49425c(_0x4f7fd5,_0x494b9b){return _0x3feb1c(_0x494b9b,_0x4f7fd5-0x1c2);}var _0x1d54d2=_0x38ce2f[_0x49425c(0x6c7,0x6aa)][_0x22c4cd];function _0x1c1662(_0x44d2e,_0x248b30){return _0x3feb1c(_0x248b30,_0x44d2e- -0x279);}if(!_0x1d54d2)throw new Error(_0x3dfb9f[_0x1c1662(0x23f,0x334)](_0x1c1662(0xde,0x1cf)+_0x49425c(0x5bf,0x5d6),_0x22c4cd)+_0x3dfb9f[_0x1c1662(0x232,0x19f)]);return _0x7693f5(_0x1d54d2,_0x379e3a,_0x38ce2f[_0x49425c(0x70b,0x782)]||_0x519330[_0x1c1662(0x242,0x1b6)]||0x0)[_0x49425c(0x553,0x53c)](function(_0xb77fd4){function _0x248a24(_0x2d9f40,_0x1ffcef){return _0x49425c(_0x1ffcef- -0x4c6,_0x2d9f40);}function _0x2e1066(_0x2cf650,_0x5af2f8){return _0x49425c(_0x2cf650- -0xd2,_0x5af2f8);}return{'url':_0xb77fd4[_0x2e1066(0x64b,0x554)],'quality':_0x379e3a,'actualQuality':_0x1466e3[_0x379e3a],'size':_0xb77fd4[_0x248a24(0x146,0x1de)],'channel':_0x248a24(0x34,0x105)};});}):Promise[_0x3feb1c(0x4cb,0x4a0)](new Error(_0x590605[_0x3feb1c(0x3d1,0x3cd)](_0x590605[_0x3a37fe(0x2f7,0x396)],_0x10786e(_0x379e3a))));}function _0x259e27(_0xf910da,_0x5bc967){function _0x106b0e(_0x25bdf0,_0x1a5f50){return _0x330653(_0x1a5f50-0x36d,_0x25bdf0);}function _0x124d90(_0x2e0e99,_0x589db4){return _0x330653(_0x2e0e99-0x28b,_0x589db4);}return Date[_0x106b0e(0x4c4,0x5bd)]()<_0x466a45?Promise[_0x124d90(0x53f,0x4c0)](new Error(_0x124d90(0x433,0x457)+_0x106b0e(0x64b,0x538)+_0x106b0e(0x445,0x4ef)+'wn')):_0x1845d7[_0x124d90(0x49e,0x416)](_0x590605[_0x106b0e(0x450,0x55c)],{'params':_0xf910da,'timeout':_0x5bc967||_0x5083f6,'headers':{'User-Agent':_0x513322}})[_0x124d90(0x430,0x340)](function(_0x4d82dd){function _0x2138b9(_0x2f4494,_0x4b17bd){return _0x124d90(_0x2f4494- -0xeb,_0x4b17bd);}if(_0x590605[_0x4f2b1d(0x1e7,0x24c)](_0x10786e(_0x4d82dd[_0x2138b9(0x4aa,0x4db)]&&_0x4d82dd[_0x4f2b1d(0x382,0x270)][_0x590605[_0x2138b9(0x31c,0x351)]])[_0x2138b9(0x479,0x538)](_0x590605[_0x2138b9(0x30a,0x1fc)]),0x0))throw _0x466a45=_0x590605[_0x4f2b1d(0x36a,0x2c1)](Date[_0x4f2b1d(0x2c8,0x248)](),0xea60),new Error(_0x4f2b1d(0x220,0x125)+_0x4f2b1d(0x398,0x4ad)+_0x2138b9(0x3f3,0x41f)+_0x2138b9(0x3d3,0x441)+_0x4f2b1d(0x25a,0x32b)+_0x2138b9(0x413,0x44c));function _0x4f2b1d(_0xfad715,_0x29846e){return _0x124d90(_0xfad715- -0x213,_0x29846e);}return _0x4d82dd[_0x2138b9(0x36c,0x2e5)];})[_0x106b0e(0x64e,0x571)](function(_0x3b3c91){function _0x8988a4(_0xdb8118,_0x21302e){return _0x124d90(_0x21302e- -0x5c5,_0xdb8118);}var _0x22f75e=_0x3b3c91&&_0x3b3c91[_0x8988a4(-0xb4,-0xa5)]&&_0x3b3c91[_0x44211b(0x2a,-0x72)][_0x8988a4(-0xa3,-0x15)];function _0x44211b(_0x26a7f6,_0x164488){return _0x124d90(_0x26a7f6- -0x4f6,_0x164488);}throw _0x590605[_0x8988a4(-0x109,-0x4a)](0x1ad,_0x22f75e)&&_0x590605[_0x8988a4(-0x12f,-0x15c)](0x1f7,_0x22f75e)||(_0x466a45=_0x590605[_0x8988a4(-0x16b,-0x182)](Date[_0x44211b(-0x1b,-0xef)](),0xea60)),_0x3b3c91;});}function _0x1b533f(_0x50724f,_0x54cfee){function _0x2bbe39(_0x510ac4,_0x291b97){return _0x182a60(_0x510ac4,_0x291b97-0x41a);}function _0x54275f(_0x1ed6de,_0x45f89d){return _0x182a60(_0x1ed6de,_0x45f89d-0x36f);}var _0x61cd05={'UxSgG':function(_0x53c863,_0x2a61a8){function _0x202c0b(_0x41e0ed,_0x1f6f77){return _0x46f0(_0x41e0ed- -0xc8,_0x1f6f77);}return _0x590605[_0x202c0b(0x26a,0x29e)](_0x53c863,_0x2a61a8);},'mPyvs':function(_0x2d4e63,_0xc18371){return _0x2d4e63(_0xc18371);}};return _0x590605[_0x54275f(0x2a2,0x201)](_0x259e27,{'types':_0x590605[_0x2bbe39(0x2a6,0x36f)],'source':_0x54275f(0x364,0x2c7),'name':_0x10786e(_0x50724f),'count':0x1e,'pages':_0x590605[_0x2bbe39(0x368,0x32c)](_0x54cfee,0x1)})[_0x54275f(0x10d,0x1fc)](function(_0x5a0a26){function _0x45e507(_0x512611,_0x4ebd40){return _0x54275f(_0x512611,_0x4ebd40- -0x114);}function _0x498cbb(_0x3c6447,_0x53aaaf){return _0x54275f(_0x53aaaf,_0x3c6447- -0x2c9);}return(Array[_0x45e507(0x299,0x1ea)](_0x5a0a26)?_0x5a0a26:_0x5a0a26&&_0x5a0a26[_0x498cbb(-0xa6,-0x147)]||[])[_0x498cbb(0x2,0xea)](function(_0xf4ffcd){function _0x138b68(_0x16f756,_0x402dc6){return _0x498cbb(_0x16f756-0x38d,_0x402dc6);}var _0x1359c0=Array[_0x3f8c64(0x35e,0x3f4)](_0xf4ffcd[_0x138b68(0x2e1,0x278)])?_0xf4ffcd[_0x3f8c64(0x27d,0x262)][_0x138b68(0x2bb,0x277)]('/'):_0x61cd05[_0x3f8c64(0x349,0x3b1)](_0x10786e,_0xf4ffcd[_0x138b68(0x2e1,0x3ca)]);function _0x3f8c64(_0x17fd97,_0x5ccc42){return _0x498cbb(_0x17fd97-0x329,_0x5ccc42);}return{'id':_0x61cd05[_0x138b68(0x288,0x279)](_0x5aabae,_0xf4ffcd['id']),'title':_0x10786e(_0xf4ffcd[_0x3f8c64(0x2ef,0x1e2)]),'artist':_0x1359c0||_0x138b68(0x2ce,0x39b),'album':_0x61cd05[_0x3f8c64(0x224,0x164)](_0x10786e,_0xf4ffcd[_0x138b68(0x3b5,0x2ac)]),'duration':0x0,'cover':'','_src':{'joox':{'trackId':_0x5aabae(_0xf4ffcd['id']),'picId':_0x10786e(_0xf4ffcd[_0x3f8c64(0x2c5,0x32f)]),'lyricId':_0x5aabae(_0xf4ffcd[_0x138b68(0x453,0x428)]||_0xf4ffcd['id'])}}};})[_0x45e507(0x111,0x12a)](function(_0x24694a){function _0x29d9ba(_0x1e6492,_0x54443b){return _0x45e507(_0x1e6492,_0x54443b- -0x205);}return _0x24694a['id']&&_0x24694a[_0x29d9ba(0x15c,0x54)];});});}function _0x586d7f(){function _0x209cd7(_0x4ff457,_0x1ab07f){return _0x182a60(_0x1ab07f,_0x4ff457-0x626);}function _0x2253fe(_0xe284,_0x42207d){return _0x182a60(_0xe284,_0x42207d-0x3d2);}return{'User-Agent':_0x513322,'Cookie':_0x2253fe(0x272,0x31b)+_0x209cd7(0x4e5,0x508)+_0x2253fe(0x2cf,0x25d)+_0x2253fe(0x472,0x3c8)+_0x2253fe(0x2ac,0x2aa)+_0x209cd7(0x548,0x535)+_0x2253fe(0x32f,0x3a2)+_0x2253fe(0x208,0x2c6)+_0x209cd7(0x46f,0x448)+_0x209cd7(0x4f7,0x58c)+_0x209cd7(0x491,0x3a3),'X-Forwarded-For':_0x2253fe(0x226,0x2d3)+_0x209cd7(0x47c,0x57e),'Referer':_0x590605[_0x2253fe(0x37e,0x2f6)]};}function _0x2fab9d(_0x350e9d,_0x55f899){var _0x402d4a={'MIJrT':function(_0x125986,_0x14e030){return _0x125986<_0x14e030;},'wFEDd':function(_0x854b18,_0x5839af){function _0x2c7a21(_0x1cc5ef,_0x1bb988){return _0x46f0(_0x1bb988- -0x2ac,_0x1cc5ef);}return _0x590605[_0x2c7a21(-0x1a9,-0xc7)](_0x854b18,_0x5839af);},'QbHTC':function(_0x513d76,_0x476931){return _0x513d76||_0x476931;}};function _0x67e845(_0x53b010,_0x54127b){return _0x182a60(_0x53b010,_0x54127b-0x1ac);}function _0x3fad55(_0x801da3,_0x1c5262){return _0x182a60(_0x1c5262,_0x801da3-0x521);}return _0x1845d7[_0x3fad55(0x41c,0x353)](_0x590605[_0x67e845(0x36,0xb3)],{'params':{'country':'sg','lang':_0x3fad55(0x4ad,0x3f0),'keyword':_0x10786e(_0x350e9d)},'timeout':_0x5083f6,'headers':_0x590605[_0x3fad55(0x3e2,0x484)](_0x586d7f)})[_0x67e845(-0xcf,0x39)](function(_0x4763d2){for(var _0xa8d415=[],_0x44842e=_0x4763d2[_0x4a5e29(0x120,0x13)]&&_0x4763d2[_0x186993(0x1dc,0x1a9)][_0x4a5e29(0x1b3,0x233)+_0x4a5e29(0x226,0x1ce)]||[],_0x1542d0=0x0;_0x1542d0<_0x44842e[_0x186993(0x362,0x364)];_0x1542d0++)for(var _0x5bb64e=_0x44842e[_0x1542d0][_0x186993(0x324,0x316)+'t']||[],_0x121ecc=0x0;_0x121ecc<_0x5bb64e[_0x186993(0x362,0x35f)];_0x121ecc++)for(var _0x484763=_0x5bb64e[_0x121ecc][_0x186993(0x1ed,0x118)]||[],_0x55c5f1=0x0;_0x402d4a[_0x4a5e29(0x227,0x233)](_0x55c5f1,_0x484763[_0x186993(0x362,0x2e8)]);_0x55c5f1++){var _0x16787d=_0x484763[_0x55c5f1][_0x4a5e29(0x152,0x6b)+'o']||{};_0x16787d['id']&&_0xa8d415[_0x4a5e29(0x204,0x1a6)](_0xe6bd0(_0x16787d));}function _0x186993(_0x306919,_0xa12cab){return _0x3fad55(_0x306919- -0x1f9,_0xa12cab);}function _0x4a5e29(_0x4a8506,_0x5a99ad){return _0x3fad55(_0x4a8506- -0x2b5,_0x5a99ad);}return _0x402d4a[_0x4a5e29(0x2a1,0x26c)](_0x402d4a[_0x186993(0x1b2,0xd6)](_0x55f899,0x1),0x1)?[]:_0xa8d415;});}function _0xe6bd0(_0x34362f){var _0x37ed1b={'IUKsV':function(_0x117c56,_0x564efd){return _0x117c56(_0x564efd);}};function _0x18a601(_0x3e8a61,_0x114ba8){return _0x182a60(_0x114ba8,_0x3e8a61-0x151);}var _0x28c9c1=(_0x34362f[_0xbac944(0x4f5,0x523)+_0x18a601(-0x56,-0x14f)]||[])[_0x18a601(0xad,0x24)](function(_0x1ba05c){function _0x3ee92d(_0x463bf1,_0xe230ad){return _0xbac944(_0xe230ad,_0x463bf1- -0x99);}function _0x53aa94(_0x4471b4,_0x42550a){return _0xbac944(_0x42550a,_0x4471b4- -0x4e2);}return _0x37ed1b[_0x53aa94(-0x1d,-0x72)](_0x10786e,_0x1ba05c[_0x3ee92d(0x3e2,0x3c9)]);})[_0xbac944(0x44f,0x42a)](Boolean)[_0xbac944(0x479,0x3e3)]('/'),_0x1ccd4b=_0x5aabae(_0x34362f['id']);function _0xbac944(_0x7b0f6e,_0x3a7c57){return _0x182a60(_0x7b0f6e,_0x3a7c57-0x55b);}return{'id':_0x1ccd4b,'title':_0x590605[_0xbac944(0x680,0x5c0)](_0x10786e,_0x34362f[_0x18a601(0x71,0xe6)]),'artist':_0x28c9c1||_0x18a601(-0x14,0x3a),'album':_0x590605[_0x18a601(0xa1,0x198)](_0x10786e,_0x34362f[_0xbac944(0x441,0x3bb)+'me']),'duration':_0x590605[_0x18a601(0x10e,0x15d)](Number,_0x34362f[_0xbac944(0x4f2,0x463)+_0x18a601(-0x52,-0x19)])||0x0,'cover':_0x1fe572(_0x34362f[_0xbac944(0x30c,0x3f0)]),'_src':{'joox':{'trackId':_0x1ccd4b,'vipFlag':Number(_0x34362f[_0xbac944(0x637,0x53e)])||0x0}}};}function _0x330653(_0x355eb6,_0x38adc3){return _0x46f0(_0x355eb6- -0x87,_0x38adc3);}function _0x182a60(_0x25651d,_0x4f9397){return _0x46f0(_0x4f9397- -0x39f,_0x25651d);}function _0x1fe572(_0x5c23dc){function _0x5c38ba(_0x484126,_0x4e718d){return _0x182a60(_0x484126,_0x4e718d-0x573);}for(var _0x1aaf23=_0x5c23dc||[],_0x4d8482=[0x12c,0x3e8,0x64],_0x1071ae=0x0;_0x590605[_0x4bcd07(0x496,0x3eb)](_0x1071ae,_0x4d8482[_0x4bcd07(0x458,0x48f)]);_0x1071ae++)for(var _0xfb1308=0x0;_0xfb1308<_0x1aaf23[_0x4bcd07(0x4db,0x48f)];_0xfb1308++)if(_0x590605[_0x5c38ba(0x569,0x57a)](_0x1aaf23[_0xfb1308][_0x4bcd07(0x4e1,0x41c)],_0x4d8482[_0x1071ae])&&_0x10786e(_0x1aaf23[_0xfb1308][_0x4bcd07(0x487,0x4ac)]))return _0x1aaf23[_0xfb1308][_0x4bcd07(0x581,0x4ac)];for(var _0x3d2e3e=0x0;_0x590605[_0x5c38ba(0x606,0x509)](_0x3d2e3e,_0x1aaf23[_0x4bcd07(0x40f,0x48f)]);_0x3d2e3e++)if(_0x590605[_0x5c38ba(0x5c2,0x506)](_0x10786e,_0x1aaf23[_0x3d2e3e][_0x5c38ba(0x665,0x5ca)]))return _0x1aaf23[_0x3d2e3e][_0x5c38ba(0x571,0x5ca)];function _0x4bcd07(_0x5cd728,_0x91b68a){return _0x182a60(_0x5cd728,_0x91b68a-0x455);}return'';}function _0x5c223e(_0x50e58e){function _0x402c8c(_0x532a90,_0x139d2e){return _0x182a60(_0x532a90,_0x139d2e-0x269);}var _0x58a516=_0x298cc9(0x499,0x3e8)+_0x402c8c(0x5f,0xdc)+_0x298cc9(0x33a,0x2ec)+_0x402c8c(0x25d,0x157)+_0x590605[_0x402c8c(0x219,0x264)](encodeURIComponent,_0x50e58e);function _0x298cc9(_0x2e999f,_0x54bb3d){return _0x182a60(_0x54bb3d,_0x2e999f-0x461);}return _0x1845d7[_0x298cc9(0x35c,0x459)](_0x58a516,{'timeout':0x2ee0,'headers':_0x590605[_0x298cc9(0x345,0x3f4)](_0x586d7f)})[_0x298cc9(0x2ee,0x2bb)](function(_0x1900a8){function _0x191610(_0x5174f6,_0x466b24){return _0x402c8c(_0x5174f6,_0x466b24- -0x1ea);}function _0x43e8b1(_0x2be914,_0x34dcdb){return _0x402c8c(_0x34dcdb,_0x2be914-0x1);}var _0x23f30f=_0x590605[_0x191610(-0x2f,-0xf0)](_0x10786e,_0x1900a8[_0x191610(-0x11d,-0xcd)]),_0x471b1b=/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/[_0x43e8b1(0x2c2,0x3d7)](_0x23f30f);if(!_0x471b1b)throw new Error(_0x590605[_0x191610(-0xa1,0x2a)]);var _0x2f5eae=JSON[_0x191610(0xd8,-0x14)](_0x471b1b[0x1]);return(_0x2f5eae[_0x43e8b1(0x198,0x129)]&&_0x2f5eae[_0x43e8b1(0x198,0x28a)][_0x191610(0x4c,0x94)+'s']||{})[_0x191610(-0x97,-0x81)+_0x43e8b1(0x1e0,0x1cf)+_0x191610(0x8,-0xeb)]||{};});}function _0x4abe53(_0x154f23){function _0xb2b2bd(_0x28a85b,_0x19fe87){return _0x330653(_0x19fe87-0x419,_0x28a85b);}function _0x28419f(_0x7e5451,_0x40323a){return _0x330653(_0x40323a-0x1e,_0x7e5451);}var _0x27ef01=Array[_0xb2b2bd(0x7d3,0x6c0)](_0x154f23[_0xb2b2bd(0x5b5,0x5ad)+_0x28419f(0x351,0x241)])?_0x154f23[_0xb2b2bd(0x667,0x5ad)+_0x28419f(0x227,0x241)]:[],_0x12a1dc=_0x590605[_0x28419f(0x342,0x2f3)](_0x10786e,_0x154f23[_0xb2b2bd(0x75d,0x76d)+_0x28419f(0x446,0x38d)])[_0xb2b2bd(0x6ec,0x618)](/&amp;/g,'&'),_0xdcafd=0x89776a===_0x154f23[_0xb2b2bd(0x779,0x6cf)+'de']||0x1===Number(_0x154f23[_0x28419f(0x3ef,0x319)])&&_0x590605[_0x28419f(0x283,0x1c2)](!0x1,_0x154f23[_0xb2b2bd(0x5c2,0x5b4)+_0xb2b2bd(0x765,0x713)]),_0x2d03f6=_0x27ef01[0x0]||_0x12a1dc;if(!_0x2d03f6)throw new Error(_0x590605[_0x28419f(0x341,0x30d)]);return{'url':_0x2d03f6,'quality':_0xdcafd?_0x590605[_0x28419f(0x162,0x192)]:_0x28419f(0x25c,0x347),'actualQuality':_0xdcafd?_0xb2b2bd(0x6b1,0x5f3)+_0xb2b2bd(0x6ed,0x6f5)+_0xb2b2bd(0x6b5,0x6b1)+'）':_0x590605[_0xb2b2bd(0x50b,0x5e3)],'isVipTrial':_0xdcafd,'duration':Number(_0x154f23[_0x28419f(0x2b2,0x23e)+_0x28419f(0x19d,0x193)])||void 0x0};}function _0x2b2888(_0x225820){var _0x64988c={'BBJSr':_0x590605[_0xecb90(0x5f8,0x4ee)],'XtGyG':_0x3f8124(0x37a,0x43f)+_0x3f8124(0x4ca,0x3cf)+'k(','oNijx':_0xecb90(0x5bb,0x65c),'srjiD':_0x3f8124(0x56a,0x520)};function _0xecb90(_0x42ab7d,_0x698a87){return _0x330653(_0x42ab7d-0x2b7,_0x698a87);}var _0x3b2ebf=_0x590605[_0xecb90(0x553,0x5e2)](_0x3f8124(0x6bb,0x5a5)+_0xecb90(0x41f,0x412)+_0x3f8124(0x512,0x458)+_0xecb90(0x61c,0x5a1)+_0x3f8124(0x560,0x496)+_0x3f8124(0x324,0x3e7)+_0x3f8124(0x375,0x439),_0x590605[_0xecb90(0x4a4,0x41c)](encodeURIComponent,_0x225820))+_0x590605[_0xecb90(0x429,0x35f)];function _0x3f8124(_0x2071b0,_0x284595){return _0x330653(_0x284595-0x255,_0x2071b0);}return _0x1845d7[_0xecb90(0x4ca,0x426)](_0x3b2ebf,{'timeout':_0x5083f6,'headers':_0x590605[_0x3f8124(0x381,0x42e)](_0x586d7f)})[_0x3f8124(0x4ec,0x3fa)](function(_0x522f72){function _0x340297(_0x5d8f1c,_0x58cd07){return _0x3f8124(_0x58cd07,_0x5d8f1c-0x141);}var _0x55a90b=_0x64988c[_0x537b96(0x141,0x118)][_0x537b96(0xb9,0x143)]('|'),_0x5e0fda=0x0;function _0x537b96(_0x2f33dc,_0x46a0a8){return _0x3f8124(_0x46a0a8,_0x2f33dc- -0x392);}while(!![]){switch(_0x55a90b[_0x5e0fda++]){case'0':var _0x220f77=JSON[_0x537b96(0x148,0x149)](_0x56dcec);continue;case'1':var _0x2c056f=_0x10786e(_0x522f72[_0x537b96(0x8f,0x107)]),_0x2ed917=_0x2c056f[_0x340297(0x66f,0x77f)](_0x64988c[_0x340297(0x5e7,0x6c7)]),_0x56dcec=_0x2ed917>=0x0?_0x2c056f[_0x340297(0x52e,0x5d0)](_0x2ed917+0x12):_0x2c056f;continue;case'2':_0x56dcec=_0x56dcec[_0x537b96(0x243,0x210)]()[_0x340297(0x595,0x66c)](/\)\s*;?\s*$/,'');continue;case'3':return _0x4f1e28;case'4':if(_0x4f1e28[_0x537b96(0x215,0x249)]<0xa)throw new Error(_0x340297(0x638,0x592)+_0x537b96(0x1a0,0x211)+_0x537b96(0x41,0x61)+'y');continue;case'5':var _0x4f1e28=Buffer[_0x537b96(0x18d,0x127)](_0x10786e(_0x220f77[_0x537b96(0x160,0x130)]),_0x64988c[_0x340297(0x57b,0x49c)])[_0x537b96(0x208,0x1e3)](_0x64988c[_0x340297(0x5e1,0x625)]);continue;case'6':if(!_0x220f77[_0x537b96(0x160,0x189)])throw new Error(_0x537b96(0x165,0x12d)+_0x537b96(0x101,0x39)+_0x537b96(0x110,0x17c));continue;}break;}});}function _0x2a5448(_0x16eaf7,_0x360a1c){function _0xb888ed(_0x3335d8,_0x24b369){return _0x182a60(_0x24b369,_0x3335d8-0x342);}function _0x15f229(_0x53f987,_0x5e4527){return _0x182a60(_0x53f987,_0x5e4527-0x1fe);}return _0x1b533f(_0x16eaf7,_0x360a1c)[_0xb888ed(0x1cf,0x148)](function(_0x2cab94){function _0x21af98(_0x5a3c5a,_0x20bc6d){return _0xb888ed(_0x5a3c5a-0x2ae,_0x20bc6d);}function _0x278d8c(_0x2e29f8,_0xf8edfc){return _0xb888ed(_0xf8edfc- -0x232,_0x2e29f8);}return _0x2cab94[_0x278d8c(0x25a,0x14a)]?{'isEnd':_0x590605[_0x278d8c(-0x1b,0xa6)](_0x2cab94[_0x278d8c(0x14b,0x14a)],0x1e),'data':_0x2cab94}:_0x590605[_0x278d8c(-0x52,0x66)](_0x2fab9d,_0x16eaf7,_0x360a1c)[_0x21af98(0x47d,0x370)](function(_0x1bd463){return{'isEnd':!0x0,'data':_0x1bd463};});})[_0xb888ed(0x22e,0x1bc)](function(){function _0x4c09d4(_0x2fb938,_0x5437b3){return _0xb888ed(_0x2fb938- -0x17b,_0x5437b3);}function _0x2e08ac(_0x1442e0,_0x36cae1){return _0xb888ed(_0x1442e0- -0x31,_0x36cae1);}return _0x590605[_0x4c09d4(0x11d,0x17b)](_0x2fab9d,_0x16eaf7,_0x360a1c)[_0x4c09d4(0x54,-0xf)](function(_0x53c79d){return{'isEnd':!0x0,'data':_0x53c79d};});});}function _0x3406f9(_0x3b8bdd,_0x181f65){function _0x5da5a5(_0x4a13e2,_0x4b16ed){return _0x182a60(_0x4a13e2,_0x4b16ed-0xe7);}function _0x36483b(_0x1c0bb8,_0x5d54f3){return _0x182a60(_0x1c0bb8,_0x5d54f3-0x553);}return _0x5c223e(_0x3b8bdd[_0x5da5a5(0x75,0xc3)])[_0x5da5a5(-0x3b,-0x8c)](function(_0x2d7cbd){function _0x495c5a(_0x5ce7ce,_0x5ce116){return _0x5da5a5(_0x5ce116,_0x5ce7ce-0xe3);}function _0x8ab73c(_0x4f09ee,_0x443635){return _0x5da5a5(_0x443635,_0x4f09ee-0x40c);}var _0x4aeb0b=_0x590605[_0x495c5a(0x22,0x38)](_0x4abe53,_0x2d7cbd);return{'url':_0x4aeb0b[_0x495c5a(0x221,0x1cc)],'quality':_0x4aeb0b[_0x8ab73c(0x37a,0x3d3)],'actualQuality':_0x590605[_0x495c5a(0x1fa,0x150)](_0x4aeb0b[_0x8ab73c(0x37c,0x33f)+_0x495c5a(0x127,0x119)],_0x181f65),'duration':_0x4aeb0b[_0x8ab73c(0x538,0x563)],'channel':_0x495c5a(0x225,0x1d7)};});}var _0x15c787={'joox':function(_0x13c61e){if(!/^https?:\/\/([a-z0-9-]+\.)*(joox)\.com(?:[:\/?#]|$)/i[_0x534180(-0x1,0x114)](_0x590605[_0x7e1cad(0x67c,0x6f0)](_0x10786e,_0x13c61e)))return null;var _0x15c45f=/\/single\/([^\/?#]+)/i[_0x7e1cad(0x726,0x692)](_0x10786e(_0x13c61e));function _0x7e1cad(_0xddb92b,_0x3719cd){return _0x182a60(_0x3719cd,_0xddb92b-0x6ce);}function _0x534180(_0x4dda3b,_0x8f62f6){return _0x182a60(_0x8f62f6,_0x4dda3b- -0x30);}return _0x15c45f?_0x5aabae(_0x15c45f[0x1]):null;}},_0x13ff54={'srcUrl':_0x590605[_0x330653(0x262,0x249)],'name':_0x590605[_0x330653(0x333,0x33d)],'platform':_0x590605[_0x330653(0x2cd,0x1bb)],'version':_0x590605[_0x330653(0x165,0xf5)],'author':_0x590605[_0x182a60(-0x99,-0x53)],'description':_0x590605[_0x182a60(0x134,0x48)],'supportedSearchType':[_0x590605[_0x182a60(0xc6,-0x1)]],'defaultSearchType':_0x330653(0x2e9,0x203),'primaryKey':['id'],'supportedQualities':[_0x590605[_0x182a60(-0x138,-0xed)],_0x590605[_0x182a60(-0x12,-0x6f)],_0x330653(0x33b,0x2d8),_0x590605[_0x330653(0x312,0x2e8)],_0x330653(0x37c,0x3dc),_0x330653(0x2f1,0x2ef)],'cacheControl':_0x590605[_0x182a60(-0x54,-0x72)],'userVariables':[{'key':_0x182a60(-0x1f5,-0x163)+'n','name':_0x590605[_0x182a60(-0x134,-0x70)],'hint':_0x182a60(-0xba,-0x44)+_0x182a60(-0xa4,-0xb3)+_0x182a60(-0x62,0x2)+_0x330653(0x32b,0x2ee)+_0x330653(0x358,0x2c3)+_0x182a60(-0xb4,-0x104)+_0x182a60(-0x176,-0x84)+_0x330653(0x20f,0x2ef)+_0x182a60(-0x211,-0x164)+_0x182a60(-0x64,-0xb5)+_0x182a60(-0x165,-0x77)+_0x182a60(-0xe4,-0x6c)+_0x182a60(-0xb6,-0x161)+_0x330653(0x28a,0x223)+_0x182a60(0x9,-0x108)+_0x182a60(0x119,0x63)+_0x182a60(-0x1db,-0x185)+_0x182a60(-0x123,-0x4f)+_0x330653(0x232,0x30c)+_0x330653(0x301,0x2ad)+'）'}],'hints':{'quality':_0x330653(0x231,0x22a)+_0x182a60(-0x134,-0x124)+_0x330653(0x25a,0x345)+_0x330653(0x34c,0x37f)+_0x182a60(-0x1c,-0x9e)+_0x182a60(0x108,0x39)+_0x330653(0x2d0,0x3a0)+_0x182a60(-0x82,-0x33)+_0x330653(0x216,0x2b8)+_0x182a60(-0x29b,-0x188)+_0x330653(0x209,0x31a)+_0x330653(0x1db,0x21b)+_0x182a60(-0xc8,-0x132)+_0x182a60(-0x14d,-0x1bb)+_0x182a60(0x73,-0x19)+_0x182a60(-0xe,-0x5e)+_0x330653(0x208,0x1e3)+_0x330653(0x23f,0x317)+_0x330653(0x362,0x321)+_0x182a60(-0xc4,0x51)+_0x182a60(-0x18c,-0xc4)+_0x330653(0x259,0x1b8)+_0x182a60(-0x1b0,-0xe6)+_0x182a60(-0x27,-0x78)+_0x330653(0x200,0x19a)+_0x330653(0x286,0x25c)+_0x182a60(-0x4b,0x59)+_0x182a60(-0xa3,-0x32)+_0x330653(0x30c,0x2b3)+_0x330653(0x30d,0x1fd)+_0x330653(0x287,0x320)+_0x182a60(0x7c,-0x2b)+_0x330653(0x23b,0x2a7)+_0x330653(0x332,0x232)+_0x330653(0x34b,0x3fc)+_0x182a60(-0x281,-0x1be)+_0x330653(0x324,0x245)+_0x182a60(-0x2d,0x37),'rateLimit':_0x590605[_0x330653(0x31e,0x3ff)]},'search':function(_0xb1b41e,_0x5d69d9,_0x55275c){function _0x298e75(_0x49363d,_0x13e598){return _0x182a60(_0x49363d,_0x13e598-0x5b3);}var _0x4e6096=_0x5d69d9||0x1;function _0x215fc2(_0x5028ad,_0x268996){return _0x182a60(_0x5028ad,_0x268996-0x422);}return _0x590605[_0x298e75(0x5d2,0x57f)](void 0x0,_0x55275c)&&(_0x55275c=_0x590605[_0x215fc2(0x351,0x421)]),_0x590605[_0x298e75(0x4ca,0x527)](_0x590605[_0x215fc2(0x466,0x421)],_0x55275c)?Promise[_0x215fc2(0x24b,0x266)]({'isEnd':!0x0,'data':[]}):_0x757cdb(_0xb1b41e,_0x4e6096)[_0x298e75(0x4cb,0x440)](function(_0x446b6e){function _0x475ad3(_0x24bea4,_0x261c5b){return _0x215fc2(_0x24bea4,_0x261c5b- -0x407);}return _0x446b6e[_0x475ad3(0xb6,0x55)]?{'isEnd':!0x0,'data':_0x446b6e}:_0x2a5448(_0xb1b41e,_0x4e6096);})[_0x298e75(0x46c,0x49f)](function(){function _0x56af4c(_0x409d76,_0x35f3d9){return _0x215fc2(_0x35f3d9,_0x409d76-0x2d5);}return _0x590605[_0x56af4c(0x678,0x56e)](_0x2a5448,_0xb1b41e,_0x4e6096);});},'getMediaSource':function(_0x44d170,_0x83027b){function _0x22c990(_0x3364de,_0xb9fadf){return _0x182a60(_0xb9fadf,_0x3364de-0x82);}var _0x16af95={'Nwtqa':function(_0x15d2ac,_0x4d0241,_0x253609){return _0x15d2ac(_0x4d0241,_0x253609);},'hOfzd':_0x590605[_0x2909e4(-0x42,-0x139)],'iXvza':function(_0x51f4aa,_0x563cdc){function _0x126afc(_0x136247,_0x20116b){return _0x2909e4(_0x20116b-0x161,_0x136247);}return _0x590605[_0x126afc(0xa8,0x188)](_0x51f4aa,_0x563cdc);},'yqWTw':_0x2909e4(0x9c,-0x6d),'XmGWh':function(_0x28b0f9,_0x4ad88a){return _0x28b0f9===_0x4ad88a;},'KPUtI':_0x22c990(0x5b,0x10c),'nJxUr':function(_0x49d5f1,_0xb5744d){function _0x174719(_0xcda6b8,_0x15cd6c){return _0x2909e4(_0x15cd6c- -0x29,_0xcda6b8);}return _0x590605[_0x174719(-0x15f,-0x14c)](_0x49d5f1,_0xb5744d);},'oNwst':function(_0x9bebf0,_0x3b01bf){return _0x9bebf0!==_0x3b01bf;},'DWUfp':function(_0x5e54b8,_0x15f2a3,_0x3a662d){return _0x5e54b8(_0x15f2a3,_0x3a662d);},'AeFIe':function(_0x13c239,_0x1a25a6){function _0x331951(_0x3ea703,_0x146435){return _0x22c990(_0x3ea703- -0x4c,_0x146435);}return _0x590605[_0x331951(-0x179,-0x1e0)](_0x13c239,_0x1a25a6);}};function _0x2909e4(_0x2a6104,_0x1905b5){return _0x182a60(_0x1905b5,_0x2a6104-0x5b);}var _0x5dfeef=_0x34c54e(_0x590605[_0x2909e4(-0x26,0x2)](_0x7db2fe,_0x83027b));return Promise[_0x22c990(-0x13a,-0x75)](function(_0x29ced5,_0x312e0b){if(!(_0x29ced5&&_0x29ced5[_0xad2f68(0x20,0x10b)]&&_0x29ced5[_0xad2f68(0x20,0xfe)][_0x20a0de(0x477,0x46c)]&&_0x29ced5[_0xad2f68(0x20,-0xab)][_0xad2f68(-0x81,-0x13f)][_0xad2f68(0x3,-0x54)]))return Promise[_0xad2f68(-0x3d,-0x110)](new Error(_0x16af95[_0x20a0de(0x560,0x535)]));function _0xad2f68(_0x47dab0,_0x42b571){return _0x22c990(_0x47dab0- -0x5b,_0x42b571);}var _0x599764=_0x29ced5[_0x20a0de(0x58f,0x50d)][_0x20a0de(0x373,0x46c)],_0x3299cb=_0x7db2fe(_0x312e0b),_0x12d13c=_0x16af95[_0xad2f68(-0x158,-0x53)](_0x16af95[_0x20a0de(0x3cf,0x4b8)],_0x3299cb)||_0x16af95[_0xad2f68(-0x158,-0x20f)](_0x20a0de(0x66f,0x578),_0x3299cb)||_0x16af95[_0xad2f68(-0x20,-0xce)](_0x16af95[_0xad2f68(-0x137,-0x6c)],_0x3299cb);function _0x20a0de(_0x55490e,_0x38d59f){return _0x22c990(_0x38d59f-0x492,_0x55490e);}return void 0x0!==_0x599764['kw']&&_0x16af95[_0xad2f68(-0xf8,-0x80)](void 0x0,_0x599764['n'])?_0x26c4a9(_0x599764,_0x3299cb)[_0x20a0de(0x397,0x400)](function(_0xdd4573){function _0x2a1a60(_0x24bcde,_0x4b2290){return _0x20a0de(_0x24bcde,_0x4b2290- -0x15a);}function _0x24cae8(_0x6eee83,_0xace056){return _0x20a0de(_0x6eee83,_0xace056- -0x2fc);}if(_0x12d13c)throw _0xdd4573;return _0x16af95[_0x24cae8(0x1bf,0xe3)](_0x3406f9,_0x599764,_0x24cae8(0xbe,0x143)+_0x24cae8(0x20d,0x15b)+'源）');}):_0x12d13c?Promise[_0x20a0de(0x4b4,0x4b0)](new Error(_0xad2f68(-0x146,-0x1ec)+_0xad2f68(0x4d,0x20)+_0x20a0de(0x5bb,0x53e)+_0xad2f68(-0x168,-0x258)+_0xad2f68(0x92,0xe4)+_0x20a0de(0x42a,0x37c)+_0xad2f68(-0x12f,-0x48)+_0xad2f68(-0xe,0x19))):_0x16af95[_0xad2f68(-0x10e,-0x14d)](_0x3406f9,_0x599764,_0x20a0de(0x31c,0x357));}(_0x44d170,_0x83027b))[_0x2909e4(-0x118,-0xfa)](function(_0x57d0f4){function _0x2e8510(_0x5eea12,_0x4b190b){return _0x22c990(_0x4b190b-0x152,_0x5eea12);}function _0x2fface(_0xe98254,_0x30184a){return _0x22c990(_0x30184a-0x57a,_0xe98254);}return _0x57d0f4?(_0x16af95[_0x2e8510(0x185,0x1ff)](void 0x0,_0x57d0f4[_0x2fface(0x487,0x485)+_0x2e8510(0x25,0x131)])&&(_0x57d0f4[_0x2fface(0x4ea,0x485)+_0x2fface(0x60c,0x60a)+'t']=_0x57d0f4[_0x2e8510(0x84,0x5d)+_0x2e8510(0x1e1,0x131)]),_0x57d0f4[_0x2e8510(-0x94,0x5b)]=_0x16af95[_0x2e8510(0x31d,0x20a)](_0x34c54e,_0x57d0f4[_0x2fface(0x37e,0x483)],_0x5dfeef),_0x57d0f4[_0x2e8510(0x92,0x5d)+_0x2e8510(0x91,0x131)]=_0x34c54e(_0x16af95[_0x2fface(0x5a4,0x5c5)](void 0x0,_0x57d0f4[_0x2e8510(-0xa5,0x5d)+_0x2fface(0x4ca,0x559)])?_0x57d0f4[_0x2e8510(0xa9,0x5b)]:_0x57d0f4[_0x2e8510(0x59,0x5d)+_0x2e8510(0x62,0x131)],_0x57d0f4[_0x2fface(0x493,0x483)]),_0x57d0f4):_0x57d0f4;});},'getLyric':function(_0x344815){if(!_0x344815||!_0x344815[_0x428d09(0x205,0x2ad)]||!_0x344815[_0x428d09(0x348,0x2ad)][_0x428d09(0x2e7,0x20c)])return Promise[_0x428d09(0xf4,0xf8)](null);function _0x428d09(_0x40bee7,_0x40d69b){return _0x182a60(_0x40bee7,_0x40d69b-0x2b4);}var _0x4aeed4=_0x344815[_0x428d09(0x35c,0x2ad)][_0x428d09(0x2dd,0x20c)],_0x2d7660=void 0x0!==_0x4aeed4['kw']&&_0x590605[_0x428d09(0x362,0x298)](void 0x0,_0x4aeed4['n']),_0x106ddd=_0x2d7660?_0x4aeed4['kw']+'|'+_0x4aeed4['n']:_0x10786e(_0x4aeed4[_0x428d09(0x1c4,0x18e)]||_0x4aeed4[_0x19545b(0x343,0x3e8)]),_0x33f93b=_0x1d293c[_0x428d09(0x22c,0x1af)](_0x106ddd);function _0x19545b(_0x4dd7c6,_0x16205f){return _0x182a60(_0x16205f,_0x4dd7c6-0x367);}return _0x33f93b?Promise[_0x19545b(0x1ab,0x19d)]({'rawLrc':_0x33f93b}):(_0x2d7660?_0x590605[_0x428d09(0x248,0x235)](_0x145679,_0x4aeed4['kw'],_0x4aeed4['n'])[_0x19545b(0x1f4,0x2a1)](function(_0x68d0f5){function _0x24741c(_0x1aa9c6,_0x3ff37b){return _0x19545b(_0x1aa9c6- -0x6e,_0x3ff37b);}function _0xd939c0(_0xe54801,_0x26374c){return _0x19545b(_0x26374c- -0x2f0,_0xe54801);}if(!_0x68d0f5[_0x24741c(0x27e,0x233)]||_0x590605[_0x24741c(0x28f,0x2a9)](_0x68d0f5[_0x24741c(0x27e,0x218)][_0x24741c(0x333,0x311)],0xa))throw new Error(_0x590605[_0x24741c(0x187,0x24e)]);return _0x68d0f5[_0xd939c0(0xc5,-0x4)];}):Promise[_0x19545b(0x303,0x216)](new Error(_0x590605[_0x428d09(0x1e5,0x200)])))[_0x19545b(0x1f4,0x254)](function(_0x2357de){function _0x20b020(_0x26a520,_0x591205){return _0x428d09(_0x26a520,_0x591205-0x1a6);}return _0x1d293c[_0x20b020(0x2ac,0x335)](_0x106ddd,_0x2357de),{'rawLrc':_0x2357de};})[_0x428d09(0x16b,0x1a0)](function(){function _0xbfa06d(_0x28e1fa,_0x547ec8){return _0x19545b(_0x28e1fa-0x2a6,_0x547ec8);}function _0x2fc23b(_0x34f0d4,_0x3fe265){return _0x19545b(_0x3fe265-0x3c8,_0x34f0d4);}return _0x2b2888(_0x4aeed4[_0x2fc23b(0x81c,0x70b)])[_0xbfa06d(0x49a,0x46f)](function(_0x2585fa){function _0x2f1ac2(_0x48fe55,_0x53415d){return _0xbfa06d(_0x48fe55-0x2e,_0x53415d);}return _0x1d293c[_0x2f1ac2(0x516,0x438)](_0x106ddd,_0x2585fa),{'rawLrc':_0x2585fa};})[_0x2fc23b(0x573,0x61b)](function(){return null;});});},'importMusicItem':function(_0x2a4063){function _0x5f1336(_0x3bbc85,_0x3332cb){return _0x330653(_0x3bbc85-0x2c3,_0x3332cb);}var _0x431e14=_0x15c787[_0x3190d7(-0x159,-0xba)](_0x590605[_0x5f1336(0x4df,0x4d6)](_0x10786e,_0x2a4063));function _0x3190d7(_0x418175,_0x4fcf21){return _0x330653(_0x4fcf21- -0x32a,_0x418175);}return _0x431e14?_0x5c223e(_0x431e14)[_0x3190d7(-0x116,-0x185)](function(_0x306af0){function _0xc9d69c(_0x3e640f,_0x161e30){return _0x3190d7(_0x161e30,_0x3e640f-0x424);}function _0x17c343(_0x189958,_0x4ac4ad){return _0x3190d7(_0x4ac4ad,_0x189958-0x43e);}return{'id':_0x431e14,'title':_0x10786e(_0x306af0[_0x17c343(0x34c,0x2bd)])||_0x590605[_0x17c343(0x400,0x418)],'artist':(_0x306af0[_0xc9d69c(0x3da,0x45f)+_0x17c343(0x285,0x34c)]||[])[_0xc9d69c(0x36e,0x30d)](function(_0x30332f){function _0x347751(_0x453552,_0x219f34){return _0xc9d69c(_0x453552-0x20f,_0x219f34);}return _0x10786e(_0x30332f[_0x347751(0x541,0x5e1)]);})[_0x17c343(0x2fb,0x2c6)](Boolean)[_0x17c343(0x2b4,0x399)]('/')||_0x590605[_0xc9d69c(0x3fa,0x4e7)],'album':_0x10786e(_0x306af0[_0x17c343(0x28c,0x267)+'me']),'cover':_0x590605[_0xc9d69c(0x459,0x560)](_0x1fe572,_0x306af0[_0x17c343(0x2c1,0x236)]),'platform':_0x17c343(0x384,0x335),'_src':{'joox':{'trackId':_0x431e14,'lyricId':_0x431e14,'picId':_0x10786e(_0x306af0[_0x17c343(0x322,0x2ce)]||'')}}};}):Promise[_0x5f1336(0x577,0x588)](new Error(_0x3190d7(-0x111,-0xd8)+_0x5f1336(0x427,0x355)+_0x5f1336(0x49f,0x4c4)+_0x3190d7(-0x8a,-0x40)+_0x5f1336(0x5f7,0x59e)+'}）'));}};_0x590605[_0x182a60(-0x109,-0x138)]!=typeof module&&module[_0x182a60(-0x1a1,-0x145)]&&(_0x13ff54[_0x182a60(-0x127,-0x3d)+'l']={'gdSearch':_0x1b533f,'gdUrl':function(_0x144d9c,_0x2cb972){function _0x458152(_0x97e3d3,_0x4bfd0c){return _0x330653(_0x4bfd0c-0xa1,_0x97e3d3);}function _0x190d0e(_0x2fa21a,_0x5ea02e){return _0x330653(_0x5ea02e-0xa8,_0x2fa21a);}return _0x259e27({'types':_0x190d0e(0x391,0x417),'source':_0x458152(0x2bc,0x311),'id':_0x144d9c,'br':_0x459e1d[_0x2cb972]||_0x458152(0x526,0x425)})[_0x458152(0x2f4,0x246)](function(_0x63bbad){if(!_0x63bbad||!_0x63bbad[_0x505743(0x46d,0x560)])throw new Error(_0x590605[_0x505743(0x39a,0x330)](_0x590605[_0x1eeed1(0x3f5,0x2f1)](_0x590605[_0x505743(0x3f5,0x34c)],_0x63bbad&&_0x63bbad['br']),')'));function _0x1eeed1(_0x9da98c,_0x5e7d5c){return _0x190d0e(_0x9da98c,_0x5e7d5c- -0x13);}function _0x505743(_0xa23087,_0x49bcde){return _0x190d0e(_0x49bcde,_0xa23087-0x56);}return{'url':_0x590605[_0x1eeed1(0x295,0x393)](_0x10786e,_0x63bbad[_0x505743(0x46d,0x484)]),'quality':0x3e7===_0x63bbad['br']||_0x590605[_0x505743(0x30b,0x30a)]===_0x63bbad['br']?_0x1eeed1(0x22a,0x28f):0x80===_0x63bbad['br']||_0x590605[_0x505743(0x478,0x4b6)]===_0x63bbad['br']?_0x590605[_0x505743(0x329,0x3ac)]:_0x590605[_0x505743(0x39d,0x4a2)](_0x10786e,_0x63bbad['br'])+'k','size':Number(_0x63bbad[_0x505743(0x3f4,0x4ff)])||void 0x0};});},'gdLyric':function(_0x1266e5){function _0x3622a1(_0x32aeac,_0x411424){return _0x330653(_0x32aeac-0x335,_0x411424);}function _0x5deb7b(_0x5265c9,_0x2cfb6d){return _0x330653(_0x2cfb6d-0x2ad,_0x5265c9);}return _0x590605[_0x3622a1(0x52c,0x437)](_0x259e27,{'types':_0x590605[_0x5deb7b(0x654,0x5e2)],'source':_0x5deb7b(0x4ca,0x51d),'id':_0x1266e5})[_0x3622a1(0x4da,0x51c)](function(_0x30d872){function _0x5aad7c(_0x1f6aa1,_0x31db6f){return _0x5deb7b(_0x1f6aa1,_0x31db6f- -0x1aa);}function _0x18d913(_0x44b829,_0x41165d){return _0x5deb7b(_0x44b829,_0x41165d- -0x18b);}var _0x1c1066=_0x30d872&&(_0x30d872[_0x5aad7c(0x3b1,0x3a0)]||_0x30d872[_0x18d913(0x2e9,0x3f9)]);if(!_0x1c1066||_0x590605[_0x18d913(0x35b,0x3d0)](_0x10786e(_0x1c1066)[_0x18d913(0x3a5,0x474)],0xa))throw new Error(_0x18d913(0x1e6,0x2ca)+_0x18d913(0x3c9,0x39e)+_0x5aad7c(0x2dc,0x350));return _0x10786e(_0x1c1066);});},'jxSearch':_0x2fab9d,'jxFetchSinglePage':_0x5c223e,'jxResolve':_0x4abe53,'jxLyricApi':_0x2b2888,'jxPickImage':_0x1fe572,'normalizeJooxId':_0x5aabae,'SHEET_URL_RESOLVERS':_0x15c787,'apicxSearch':_0x757cdb,'apicxDetail':_0x145679,'apicxResolve':_0x26c4a9,'verifyApicxLink':_0x7693f5,'parseDur':_0x226ff4,'APICX_KEY_MAP':_0x2b3f1d,'APICX_DEFAULT_TOKEN':_0x27654a},module[_0x330653(0x1d3,0xd6)]=_0x13ff54);}()));
;
  return module.exports;
})();


var __EX_SV = (function(){
  var module = { exports: {} };
  var exports = module.exports;
(function(_0x11cab5,_0x5dd113){function _0x474cef(_0x1d02bf,_0x19ed55){return _0xeb76(_0x19ed55-0x2c4,_0x1d02bf);}var _0x14ea29=_0x11cab5();function _0x477d51(_0x4fd3c7,_0x5211b8){return _0xeb76(_0x5211b8-0x49,_0x4fd3c7);}while(!![]){try{var _0x5afdee=-parseInt(_0x477d51(0x2a6,0x2bd))/0x1+parseInt(_0x477d51(0x30e,0x2d5))/0x2+-parseInt(_0x477d51(0x301,0x339))/0x3*(parseInt(_0x474cef(0x4ba,0x4e1))/0x4)+parseInt(_0x477d51(0x3c7,0x35e))/0x5+parseInt(_0x474cef(0x524,0x580))/0x6+parseInt(_0x477d51(0x27b,0x237))/0x7+-parseInt(_0x477d51(0x30a,0x2e6))/0x8*(parseInt(_0x474cef(0x4ae,0x4d8))/0x9);if(_0x5afdee===_0x5dd113)break;else _0x14ea29['push'](_0x14ea29['shift']());}catch(_0x1d0eac){_0x14ea29['push'](_0x14ea29['shift']());}}})(_0x335b,0xb3186);const axios=require(_0x55e8d3(0x482,0x458));var SOURCE_TIMEOUT=0xbb8,M3U8_TIMEOUT=0xbb8,SEGMENT_TIMEOUT=0xbb8,RESOLVE_BUDGET_MS=0x2328,SEARCH_LIMIT=0x14,LATEST_PAGE_SIZE=0x1e,EDITOR_LIMIT=0x3c,DURATION_TOLERANCE_SEC=0xf,API_BASE=_0x55e8d3(0x556,0x512)+_0x31a5d7(0x39c,0x339)+_0x31a5d7(0x2b7,0x2b0)+'cn',UA=_0x31a5d7(0x314,0x2c1)+_0x55e8d3(0x45c,0x4bc)+_0x31a5d7(0x397,0x347)+_0x55e8d3(0x434,0x438)+_0x55e8d3(0x519,0x509)+_0x31a5d7(0x33b,0x2d9)+_0x31a5d7(0x3bd,0x3ad)+_0x55e8d3(0x535,0x4c7)+_0x55e8d3(0x40d,0x434)+_0x55e8d3(0x3ed,0x446)+_0x31a5d7(0x2d0,0x2c2)+_0x31a5d7(0x2f3,0x25c)+_0x31a5d7(0x31b,0x324)+_0x31a5d7(0x2ea,0x2b8)+_0x31a5d7(0x2f7,0x35b)+_0x55e8d3(0x550,0x4f7),BASE_HEADERS={'User-Agent':UA,'Accept':_0x31a5d7(0x2e4,0x2e8)+_0x31a5d7(0x326,0x310)+_0x55e8d3(0x496,0x4ec)+_0x55e8d3(0x52b,0x495)+'*','Referer':_0x31a5d7(0x3c5,0x385)+_0x31a5d7(0x39c,0x432)+_0x55e8d3(0x478,0x404)+_0x31a5d7(0x395,0x3ef),'x-requested-with':_0x55e8d3(0x461,0x4d9)+_0x55e8d3(0x44a,0x433)},HLS_HEADERS={'User-Agent':UA,'Accept':_0x55e8d3(0x446,0x431)+_0x55e8d3(0x4f5,0x473)+_0x31a5d7(0x39f,0x3e1)+_0x31a5d7(0x348,0x362)+'*','Referer':_0x55e8d3(0x59b,0x512)+_0x31a5d7(0x39c,0x413)+_0x31a5d7(0x2b7,0x23e)+_0x31a5d7(0x395,0x34f),'Origin':_0x31a5d7(0x3c5,0x40d)+_0x31a5d7(0x39c,0x392)+_0x55e8d3(0x458,0x404)+'cn','x-requested-with':_0x55e8d3(0x47c,0x4d9)+_0x55e8d3(0x421,0x433),'Content-Type':_0x31a5d7(0x2e4,0x34a)+_0x55e8d3(0x48a,0x473)};function str(_0x75ffa0){var _0x574601={'pLbKY':function(_0x2fc2ff,_0x333dc9){return _0x2fc2ff==_0x333dc9;},'JOqdt':function(_0x641fe0,_0x5b385f){return _0x641fe0(_0x5b385f);}};function _0x228cb5(_0x63d6f0,_0x5a7c15){return _0x55e8d3(_0x63d6f0,_0x5a7c15- -0x573);}function _0x2e92b7(_0xcfd29b,_0x533b87){return _0x55e8d3(_0x533b87,_0xcfd29b- -0xe2);}return _0x574601[_0x228cb5(-0x6e,-0xd9)](null,_0x75ffa0)?'':_0x574601[_0x2e92b7(0x3d4,0x3df)](String,_0x75ffa0);}function toInt(_0xd9779a,_0x20de23){function _0x148d18(_0x4f3723,_0xbb5201){return _0x31a5d7(_0x4f3723- -0xc1,_0xbb5201);}var _0xda1a28={'nKGov':function(_0x4859aa,_0x438cce,_0x4ab1e6){return _0x4859aa(_0x438cce,_0x4ab1e6);}},_0xe87206=_0xda1a28[_0x148d18(0x2e0,0x2ae)](parseInt,_0xd9779a,0xa);return isNaN(_0xe87206)?_0x20de23||0x0:_0xe87206;}function wrapErr(_0x45a009){function _0x9038bb(_0x14848f,_0x73bf7c){return _0x55e8d3(_0x14848f,_0x73bf7c- -0xdc);}var _0x4f8a0d={'Ignwy':function(_0x4baf42,_0x584df8){return _0x4baf42(_0x584df8);},'NvKHo':function(_0x468018,_0x4c8338){return _0x468018+_0x4c8338;},'zBsNw':function(_0x256e13,_0x335497){return _0x256e13+_0x335497;},'DnPyO':function(_0x2551cd,_0x9d8e25){return _0x2551cd+_0x9d8e25;},'rGHpA':function(_0x196b19,_0x3713eb){return _0x196b19+_0x3713eb;},'JQuAS':_0x9038bb(0x397,0x39f),'RoiDU':function(_0x245faa,_0xd93fc5){return _0x245faa+_0xd93fc5;},'qfZrc':function(_0x3fbf0b,_0x25dff3){return _0x3fbf0b+_0x25dff3;},'sOXJZ':function(_0x3b5fc3,_0x1d8b0e){return _0x3b5fc3(_0x1d8b0e);}};return function(_0x141c77){function _0x474b70(_0x37bfee,_0xdc59b){return _0x9038bb(_0x37bfee,_0xdc59b-0x1f6);}var _0x25b9a1;if(_0x141c77&&_0x141c77[_0x1c1ca6(0xc6,0x38)]){var _0x172f9a=_0x141c77[_0x474b70(0x54d,0x5c9)][_0x1c1ca6(0xa1,0xbf)],_0x5c4c6c=_0x141c77[_0x1c1ca6(0xc6,0xcf)][_0x1c1ca6(0x2b,0x1)]&&_0x141c77[_0x1c1ca6(0xc6,0x150)][_0x1c1ca6(0x2b,0xa9)][_0x1c1ca6(0xbb,0x137)]&&_0x141c77[_0x474b70(0x5df,0x5c9)][_0x474b70(0x505,0x52e)][_0x474b70(0x616,0x5be)][_0x474b70(0x626,0x63e)]?_0x4f8a0d[_0x1c1ca6(0x16,-0x5e)](str,_0x141c77[_0x1c1ca6(0xc6,0xc8)][_0x1c1ca6(0x2b,-0x5a)][_0x1c1ca6(0xbb,0x13f)][_0x1c1ca6(0x13b,0x145)]):'';_0x25b9a1=0x193===_0x172f9a?_0x4f8a0d[_0x474b70(0x5d0,0x59a)](_0x4f8a0d[_0x1c1ca6(0x15,-0x36)](_0x45a009,_0x1c1ca6(0xf5,0xde)+_0x1c1ca6(0x5a,-0x6)+_0x1c1ca6(0x11f,0x17c))+(_0x5c4c6c?_0x4f8a0d[_0x474b70(0x60f,0x5f1)]('，',_0x5c4c6c):''),')'):_0x4f8a0d[_0x1c1ca6(0xee,0x166)](_0x4f8a0d[_0x1c1ca6(0xd1,0x58)](_0x45a009,_0x4f8a0d[_0x474b70(0x5a7,0x533)])+_0x172f9a,_0x5c4c6c?'，'+_0x5c4c6c:'');}else _0x25b9a1=_0x4f8a0d[_0x474b70(0x557,0x545)](_0x4f8a0d[_0x1c1ca6(0xb5,0x73)](_0x45a009,'：'),_0x4f8a0d[_0x1c1ca6(0xe6,0x118)](String,_0x141c77&&_0x141c77[_0x1c1ca6(0x13b,0x14d)]||_0x141c77));function _0x1c1ca6(_0x5c9deb,_0xe6ccf){return _0x9038bb(_0xe6ccf,_0x5c9deb- -0x30d);}throw new Error(_0x25b9a1);};}function buildMusicItem(_0x8553d1){function _0x20f5a6(_0x5b7006,_0xbdbbe4){return _0x31a5d7(_0x5b7006-0x95,_0xbdbbe4);}function _0x143e9a(_0x230b85,_0x369be1){return _0x31a5d7(_0x230b85-0x1eb,_0x369be1);}var _0x52d1b6={'JWoCU':function(_0x42d7eb,_0x336a62){return _0x42d7eb!==_0x336a62;},'Jrhxn':function(_0x5be483,_0x57bd08){return _0x5be483(_0x57bd08);}};if(!_0x8553d1||_0x52d1b6[_0x20f5a6(0x39c,0x326)](_0x143e9a(0x549,0x596),_0x52d1b6[_0x20f5a6(0x3af,0x3e7)](str,_0x8553d1[_0x143e9a(0x5bb,0x62e)])))return null;var _0x3b8645=_0x8553d1[_0x143e9a(0x4e0,0x4b4)]||{},_0x33ce39=_0x3b8645[_0x20f5a6(0x38d,0x387)]||{},_0x4c9b4e=_0x8553d1[_0x143e9a(0x5be,0x587)]||null,_0x5ad2c1={'id':toInt(_0x8553d1['id']),'title':str(_0x8553d1[_0x20f5a6(0x3ba,0x44c)]),'artist':str(_0x33ce39[_0x143e9a(0x567,0x5c4)])||_0x52d1b6[_0x20f5a6(0x3af,0x3c7)](str,_0x3b8645[_0x143e9a(0x4d4,0x53f)])||_0x20f5a6(0x3bc,0x3c3),'duration':toInt(_0x8553d1[_0x20f5a6(0x39a,0x310)]),'platform':_0x143e9a(0x4c0,0x45e)+_0x143e9a(0x539,0x513)};return _0x8553d1[_0x20f5a6(0x348,0x2ef)]&&(_0x5ad2c1[_0x143e9a(0x4a9,0x4bc)]=_0x52d1b6[_0x20f5a6(0x3af,0x31b)](str,_0x8553d1[_0x143e9a(0x49e,0x41f)])),_0x4c9b4e&&_0x4c9b4e[_0x20f5a6(0x3ba,0x3c0)]&&(_0x5ad2c1[_0x20f5a6(0x468,0x46b)]=str(_0x4c9b4e[_0x143e9a(0x510,0x583)])),_0x5ad2c1['id']&&_0x5ad2c1[_0x20f5a6(0x425,0x3f5)]?_0x5ad2c1:null;}function fetchSearchSongs(_0x89fda,_0x71fbd4){var _0x3cf70f={'mWypo':function(_0x48d5fd,_0x373c93){return _0x48d5fd<_0x373c93;},'QxCNX':function(_0x5ea356,_0x38ed5d){return _0x5ea356*_0x38ed5d;},'pLYuh':function(_0x4cf87f,_0x13b233){return _0x4cf87f-_0x13b233;},'aaPJF':function(_0xca375c,_0x411409){return _0xca375c||_0x411409;},'LmWzH':function(_0x5b1f4a,_0x493c12){return _0x5b1f4a+_0x493c12;},'ePgAo':_0x485252(-0x170,-0xf2)+_0xac0b96(-0x9a,-0x6),'xRoCr':_0x485252(-0xaf,-0x11a),'UdrIT':_0xac0b96(-0x1a,-0x8e)},_0x5cca39=_0x3cf70f[_0xac0b96(-0x36,-0x3)](_0x3cf70f[_0xac0b96(-0xd9,-0xba)](Math[_0xac0b96(-0x7e,-0x6f)](0x1,_0x3cf70f[_0xac0b96(-0x13,-0x78)](_0x71fbd4,0x1)),0x1),SEARCH_LIMIT);function _0xac0b96(_0x52625e,_0x5364e){return _0x31a5d7(_0x52625e- -0x38e,_0x5364e);}function _0x485252(_0x192a93,_0x4a7b2b){return _0x31a5d7(_0x4a7b2b- -0x478,_0x192a93);}return axios[_0x485252(-0x14e,-0x135)](_0x3cf70f[_0xac0b96(-0x71,-0x2d)](API_BASE,_0x3cf70f[_0x485252(-0x228,-0x19f)]),{'params':{'q':_0x89fda,'type':_0x3cf70f[_0xac0b96(0x21,-0x6c)],'limit':SEARCH_LIMIT,'offset':_0x5cca39},'timeout':SOURCE_TIMEOUT,'headers':BASE_HEADERS})[_0xac0b96(-0x61,-0xab)](function(_0x5c6c37){function _0x26811e(_0x2f01ea,_0x2da412){return _0x485252(_0x2da412,_0x2f01ea-0x49f);}function _0x5e27c2(_0x111f23,_0x36742a){return _0x485252(_0x36742a,_0x111f23-0x1ac);}var _0x260384=_0x5c6c37[_0x5e27c2(-0x5,0xf)]||{},_0x18c1cb=_0x260384[_0x5e27c2(0x6e,0x27)]||[];return{'isEnd':_0x3cf70f[_0x5e27c2(0x26,-0x20)](_0x18c1cb[_0x5e27c2(0x39,0x86)],SEARCH_LIMIT)||!_0x260384[_0x26811e(0x329,0x3b5)],'data':_0x18c1cb[_0x26811e(0x3c9,0x364)](buildMusicItem)[_0x5e27c2(0x9a,0x12)](function(_0x12ed7a){return _0x12ed7a;})};})[_0xac0b96(-0xc9,-0xcb)](wrapErr(_0x3cf70f[_0xac0b96(0x4,0x41)]));}function fetchSongDetail(_0x19d939){function _0x3a7cd6(_0x8752dc,_0xa663fd){return _0x31a5d7(_0xa663fd-0x10d,_0x8752dc);}var _0x586a30={'qIGwf':function(_0x143794,_0x4f58e4){return _0x143794!==_0x4f58e4;},'PXMPo':_0x3a7cd6(0x47c,0x46b),'txoAT':function(_0x3a425d,_0x1ece3a){return _0x3a425d+_0x1ece3a;},'TBJwq':function(_0x5d3316,_0x1739c9){return _0x5d3316(_0x1739c9);},'JxyFY':_0x3a7cd6(0x4ca,0x4cb)};function _0x3dc067(_0x459a81,_0x338080){return _0x31a5d7(_0x459a81- -0x162,_0x338080);}return axios[_0x3dc067(0x1e1,0x1fb)](_0x586a30[_0x3dc067(0x226,0x296)](API_BASE,_0x3a7cd6(0x49a,0x493)+_0x3a7cd6(0x4a3,0x410))+toInt(_0x19d939)+'/',{'timeout':SOURCE_TIMEOUT,'headers':BASE_HEADERS})[_0x3dc067(0x1cb,0x1f1)](function(_0x2c9074){var _0x16a69a=_0x2c9074[_0x3cd8b4(0x2a9,0x273)]||{};function _0x3cd8b4(_0x2d1b5f,_0xde85c){return _0x3dc067(_0x2d1b5f-0x144,_0xde85c);}function _0x444f03(_0x552f60,_0x847edf){return _0x3dc067(_0x552f60-0x339,_0x847edf);}if(_0x586a30[_0x3cd8b4(0x2ee,0x28f)](_0x586a30[_0x3cd8b4(0x34a,0x2c3)],str(_0x16a69a[_0x444f03(0x5a7,0x599)]))||!_0x16a69a['id'])throw new Error(_0x586a30[_0x444f03(0x55f,0x5ab)](_0x444f03(0x595,0x565)+_0x444f03(0x4df,0x50f)+'='+_0x19d939,')'));return _0x16a69a;})[_0x3a7cd6(0x360,0x3d2)](_0x586a30[_0x3dc067(0x201,0x1df)](wrapErr,_0x586a30[_0x3dc067(0x17b,0x1ef)]));}function _0x55e8d3(_0x27cc35,_0x147000){return _0xeb76(_0x147000-0x215,_0x27cc35);}function fetchSodToday(){function _0x33ea97(_0xf2b805,_0x2e536b){return _0x31a5d7(_0x2e536b- -0x1b1,_0xf2b805);}var _0x595055={'SUDAS':function(_0x2350dd,_0x39ddd6){return _0x2350dd===_0x39ddd6;},'uSlZF':_0x33ea97(0x1e7,0x1ad),'iHMlj':_0x33ea97(0x147,0x10b)+_0x48c0b0(0x5e0,0x63e)+'y/'};function _0x48c0b0(_0x325fd8,_0x25eec6){return _0x31a5d7(_0x25eec6-0x28e,_0x325fd8);}return axios[_0x48c0b0(0x5f0,0x5d1)](API_BASE+_0x595055[_0x33ea97(0x14a,0x140)],{'timeout':SOURCE_TIMEOUT,'headers':BASE_HEADERS})[_0x33ea97(0x141,0x17c)](function(_0x37d6a6){function _0x2c83c2(_0x418fac,_0xe1eb95){return _0x48c0b0(_0x418fac,_0xe1eb95- -0x21);}function _0x296fb4(_0x1ba417,_0x10981e){return _0x48c0b0(_0x1ba417,_0x10981e- -0x45c);}var _0x206f1c=_0x37d6a6[_0x296fb4(0xbf,0xf9)]||{};return _0x206f1c[_0x296fb4(0x116,0x190)]&&_0x595055[_0x2c83c2(0x62a,0x61a)](_0x595055[_0x2c83c2(0x5c8,0x53e)],str(_0x206f1c[_0x296fb4(0x14a,0x190)][_0x2c83c2(0x699,0x63d)]))?_0x206f1c[_0x296fb4(0x134,0x190)]:null;})[_0x33ea97(0x113,0x114)](function(){return null;});}function fetchEditorChoice(_0x342e60){var _0x400ed5={'fFfce':function(_0x5d11ba,_0x1851c5){return _0x5d11ba<_0x1851c5;},'BUxsW':function(_0x14a559,_0xae3082){return _0x14a559===_0xae3082;},'jVfdL':function(_0x35d3ea,_0x2c75c8){return _0x35d3ea(_0x2c75c8);},'DFBmH':function(_0x2dfff2,_0x236df0){return _0x2dfff2===_0x236df0;},'RSAzB':_0x27709d(0x83,0xf5),'TdwRy':function(_0x442d74,_0x417096){return _0x442d74(_0x417096);},'emLrN':function(_0xd4577f,_0x443e34){return _0xd4577f(_0x443e34);},'URxnT':function(_0x2a6d54,_0x1edc01){return _0x2a6d54+_0x1edc01;}};function _0x27709d(_0x3a8da1,_0x5cad7a){return _0x31a5d7(_0x3a8da1- -0x2db,_0x5cad7a);}function _0x144c05(_0x3b9932,_0x2b662e){return _0x31a5d7(_0x2b662e- -0x136,_0x3b9932);}return axios[_0x27709d(0x68,-0x1c)](_0x400ed5[_0x27709d(0xc9,0xad)](API_BASE,_0x144c05(0x131,0x186)+_0x144c05(0x2a6,0x263)+_0x144c05(0x26e,0x299)+_0x144c05(0x261,0x273)),{'params':{'limit':_0x342e60||EDITOR_LIMIT},'timeout':SOURCE_TIMEOUT,'headers':BASE_HEADERS})[_0x144c05(0x27d,0x1f7)](function(_0x3b2825){function _0x561d35(_0x4a4678,_0x20d6f6){return _0x27709d(_0x20d6f6-0x50a,_0x4a4678);}function _0x4ebb2f(_0x34acd2,_0x555ef4){return _0x27709d(_0x555ef4-0x66,_0x34acd2);}for(var _0x3a7cbf=Array[_0x561d35(0x563,0x55a)](_0x3b2825[_0x561d35(0x563,0x4f6)])?_0x3b2825[_0x4ebb2f(0x23,0x52)]:_0x3b2825[_0x561d35(0x50d,0x4f6)]&&_0x3b2825[_0x4ebb2f(0xac,0x52)][_0x561d35(0x5ff,0x569)]||[],_0x246b34={},_0xb4cb22=[],_0x26e201=0x0;_0x400ed5[_0x561d35(0x563,0x512)](_0x26e201,_0x3a7cbf[_0x4ebb2f(0x16,0x90)]);_0x26e201++){var _0x228f36=_0x3a7cbf[_0x26e201]||{},_0x479b60=_0x400ed5[_0x4ebb2f(0x9f,0x91)](_0x4ebb2f(0x129,0xe9),_0x400ed5[_0x561d35(0x4fd,0x54b)](str,_0x228f36[_0x561d35(0x62e,0x5ff)]))?_0x228f36:_0x228f36[_0x4ebb2f(0xd6,0x154)+_0x561d35(0x5b8,0x5a1)]&&_0x400ed5[_0x561d35(0x5de,0x5c7)](_0x400ed5[_0x4ebb2f(0x2c,0x55)],_0x400ed5[_0x4ebb2f(0x8,0x48)](str,_0x228f36[_0x561d35(0x597,0x5f8)+_0x4ebb2f(0xef,0xfd)][_0x561d35(0x664,0x5ff)]))?_0x228f36[_0x561d35(0x614,0x5f8)+_0x4ebb2f(0xec,0xfd)]:null;if(_0x479b60){var _0x18926b=_0x400ed5[_0x561d35(0x5dd,0x609)](buildMusicItem,_0x479b60);_0x18926b&&!_0x246b34[_0x18926b['id']]&&(_0x246b34[_0x18926b['id']]=0x1,_0xb4cb22[_0x561d35(0x620,0x607)](_0x18926b));}}return _0xb4cb22;})[_0x27709d(-0x16,0x1d)](function(){return[];});}function fetchLatestSongs(_0x204162){var _0x2c6fdb={'XtmYM':function(_0xa6686c,_0x1b276f){return _0xa6686c<_0x1b276f;},'xEEXn':function(_0x584662,_0x53a76b){return _0x584662*_0x53a76b;}},_0x3cd0fd=_0x2c6fdb[_0x5bc449(0x4c8,0x53e)](Math[_0x11efa4(-0x64,-0xd6)](0x1,_0x204162||0x1)-0x1,LATEST_PAGE_SIZE);function _0x11efa4(_0x47ffa2,_0xcf350e){return _0x31a5d7(_0xcf350e- -0x3e6,_0x47ffa2);}function _0x5bc449(_0x468e08,_0x3a4601){return _0x31a5d7(_0x3a4601-0x268,_0x468e08);}return axios[_0x5bc449(0x539,0x5ab)](API_BASE+(_0x11efa4(-0x15f,-0x12a)+_0x5bc449(0x5ed,0x56b)),{'params':{'limit':LATEST_PAGE_SIZE,'offset':_0x3cd0fd},'timeout':SOURCE_TIMEOUT,'headers':BASE_HEADERS})[_0x11efa4(-0x137,-0xb9)](function(_0x505656){function _0x1678aa(_0x4314b4,_0x851aff){return _0x5bc449(_0x4314b4,_0x851aff- -0x29d);}var _0x58c459=_0x505656[_0xa7bf30(0x97,0xa6)]||{},_0x116ce1=_0x58c459[_0xa7bf30(0x10a,0x178)]||[];function _0xa7bf30(_0x39dcf1,_0x5a4e56){return _0x5bc449(_0x5a4e56,_0x39dcf1- -0x498);}return{'isEnd':_0x2c6fdb[_0xa7bf30(0x1a2,0x1bc)](_0x116ce1[_0x1678aa(0x364,0x2d0)],LATEST_PAGE_SIZE)||!_0x58c459[_0xa7bf30(0xd2,0x5d)],'data':_0x116ce1[_0xa7bf30(0x172,0x125)](buildMusicItem)[_0x1678aa(0x2b2,0x331)](function(_0x301550){return _0x301550;})};})[_0x11efa4(-0x123,-0x121)](wrapErr(_0x5bc449(0x5ed,0x60d)));}function parseM3u8(_0x4811d6){function _0x174253(_0x38ae0b,_0x1ce57b){return _0x55e8d3(_0x1ce57b,_0x38ae0b- -0xf8);}var _0x57ad4d={'SOHwJ':function(_0x5621e5,_0x487eac){return _0x5621e5===_0x487eac;},'WXqVc':_0x174253(0x36e,0x3fb),'KwEWK':_0x174253(0x3d6,0x3f9)+_0x174253(0x366,0x2ec)+_0x490dfc(0x36b,0x355),'bwEeQ':function(_0x5d148e,_0x513389){return _0x5d148e!==_0x513389;},'lolHS':_0x174253(0x38d,0x36d)};if(!_0x4811d6||_0x57ad4d[_0x490dfc(0x2e5,0x2a7)](-0x1,_0x4811d6[_0x490dfc(0x354,0x30f)](_0x57ad4d[_0x174253(0x350,0x31a)])))throw new Error(_0x57ad4d[_0x174253(0x31d,0x319)]);for(var _0x31acde=_0x4811d6[_0x490dfc(0x369,0x3d6)](/\r?\n/),_0x1d272e=[],_0x13613c=0x0,_0x1f2b96=-0x1,_0x9a92f0=0x0;_0x9a92f0<_0x31acde[_0x174253(0x35a,0x3a1)];_0x9a92f0++){var _0x59be4c=_0x31acde[_0x9a92f0][_0x174253(0x39f,0x38b)]();if(_0x59be4c){if(0x0!==_0x59be4c[_0x490dfc(0x354,0x30c)](_0x490dfc(0x2c0,0x26b)))_0x57ad4d[_0x174253(0x3d4,0x466)]('#',_0x59be4c[_0x490dfc(0x276,0x2bd)](0x0))&&(_0x1d272e[_0x490dfc(0x376,0x338)](_0x59be4c),_0x1f2b96>=0x0&&(_0x13613c+=_0x1f2b96,_0x1f2b96=-0x1));else{var _0x13255e=parseFloat(_0x59be4c[_0x174253(0x314,0x36e)](0x8));_0x1f2b96=isNaN(_0x13255e)?-0x1:_0x13255e;}}}if(0x0===_0x1d272e[_0x490dfc(0x2a3,0x251)])throw new Error(_0x57ad4d[_0x490dfc(0x332,0x358)]);function _0x490dfc(_0x3e428c,_0xfe1d62){return _0x55e8d3(_0xfe1d62,_0x3e428c- -0x1af);}return{'segments':_0x1d272e,'duration':_0x13613c};}function _0x335b(){var _0x229d1d=['77YA5zon5BQu5BYc5BI4kgLK','AxnfBMq','6kgx5AoW5Q2m5PUY6k+M5Oof77YA57Y6','yxHPB3m','CuLhD2y','mNW1Fdf8m3W','qK1pEKO','6kgx5AoW5y+w6zo+5AsX6lsL77YA57Y6','Bwf4','5BI477Yi6z2EieHmuYa','Cg9ZDa','AKHiBvy','tw96AwXSys8','yxnL','Dg9tDhjPBMC','qMrps00','mc4XlMPZ','i0vyve0Zvq','sNjOEg4','mcbtywzHCMK','ALzMzeW','tg1xEKG','B3PeAg0','5y+w6zo+5zcRig0ZDtG','zMLSzq','Bg93','i0vyveLorJO','ywjZ','BxvZAwnjDgu','BMfTzq','Aw9Ul2PZB24','5PYQ55+L6z+Z5lMq5lQ6','zw1WDhK','57Yw6l6r57k+6ycj','ve9fufK','AxnbCNjHEq','v296DeO','DgHLBG','77YAsfruuca','5lUf5PsV5OYb5Q2m5PUY5PcC57sI77YB','uhrWBxq','BM93','t056s3C','tNzlsg8','D2j1tKS','C3z+Bgf0zxm','54Mh5Oc75PE26zw/ka','zwv0vM9Py2u','Btn1ocdML6dLIiBNIyC','BwLU','CMvZDwX0CW','ksbbChbSzvC','mtaZnJiZn2TKwhfyrq','C3rHDhvZ','t0vzwem','BNrLBNqUy28','z0Lqz2u','EKLxtMu','Dwj1C2vYy28','z2v0','CuP4D3K','mJa0nW','sezMAKC','u09iD0O','BgfPBIWGkI8','6kgx5AoW5y+w6zo+5AsX6lsL','DhjPBq','mtFKUiCR6AAw5y6F5yIB5l2C','5PUY5BQt5Rwp6kEi','CeXIs1K','AwnL','EML6zgO','uur1y1C','CwzACMm','yxj0Axn0','zLPvqKi','mJC1mJiWoeLSy2LczW','otzR','Awvos3y','zxjYB3i','uxHdtLG','yxjYyxLIDwy','BNmVC3rYzwu','C3z+C29K','DwDPBNmVBwe','vwzXrKy','C29UzW','zuPkseG','BgfZDeLUzgu','6kgx5AoW5Q+p5PEL5O6O6i2q77YA5O6L','CMvZCg9UC2u','vejkD3e','B1HsEhG','ogfcEw1wwa','zMLSDgvY','5ywn55M75B2v5lUfidK2AW','ufHnug8','sK9Xzhq','Dhz6wge','sLn1svm','Ee9M','CKDiCee','5PcC57sI5lIn5PsV5OYb','ns4WicHxAw4','6kgx5AoW5Q2m6k+n77YA57Y65Bcr5Q2m','6kgx5AoW5y+w6zo+5AsX6lsL77YAsa','B2jQzwn0','AguGrgf5','6kgx5AoW5PcC57sI5AsX6lsL','DxLysgq','twXlzMm','Bs9OzwjPANu','yxrzteq','5PUYigLK','nY4ZnIaOs0G','ywfqsKy','BMLJA25HBwu','tKLnDe8','y1jluwC','yNDfzve','s3HJve4','Btn1ocdLK43LUPtLVii','C09ysLO','6kgx5AoW5y+w6zo+5AsX6lsL77YA5yIg','mte1mJmZmhP4B01YtW','C2vNBwvUDhm','l2fWAs92ns8','Dg9mB3DLCKm','DhHVqvq','t2D0BMW','rg5qEu8','y2zYzwuTCgW','we1mshr0Cfi','zfDorgC','A2v5D29Yza','BhLYAwnZ','DgL0Bgu','77YA5PEG5PkT5Ps+5P2d6zMqkeG','vwrYsvq','uffUt0q','Bg9Ssfm','y24V','B2TyyMS','zg93CYbovca','rezcBuG','zwrPDg9Yx2m','6kgx5AoW5y+w6zo+5AsX6lsL77YA','CM91BMq','D3D3lNn0CMu','vfLwzei','l+AxTUMvVY/PRztMLBdKUiNPH40','lcb0zxH0l3a','ms4WlJe','BKThB3y','BwfW','ruDQrwu','vvj4BLq','6kgx5AoW5PYa5PAW5y+r5BId5AsX6lsL','yNL0zxm9mc0','rMLqz24','zxHWB3j0CW','BMrVBs8','mc4WlJa','6kgx5AoW5PEG5ywS5BYa5Q2m5y2v5O6L','ieHmuYdPN7pOTkJVViW','u1veqvm','suqZ','EfjVq3i','C29Kl3rVzge','rfrlvKK','CMf3lMDPDgG','Aw4VCgX1z2K','Agv4','uuTgzKO','Aw5KzxHpzG','nJrR','mJC3ndDquerQrhm','vfmOmhG0nYK','D0XjywO','5l2C6icf5OIw5BMZ5y+W6zMq5yI2','BJy0oYb4nJq','zwjlAxqVntm','6kgx5AoW5Q2m5PUY6k+M5Oof5AsX6lsL','vuTfq0K','BxvZAwm','5y+J5PEG5lUk5PEL5Q2m5PUY','kEElRoERI+MFS+s5KoABSUw6K++8Ia','57Yw6l6r5O6O6i2q','DwDRANy','Ahr0Chm6lY8','BM8TC3rVCMu','v1bIqxK','zNjVBq','y29UDgvUDf8','5yIg54Mh6A2u5PwW5QcH6AQm5PYQ6ycA','C3bSAxq','wgzhBuW','5PkT5Ps+5yIx6kgO77Yj','DgvZDa','Ag9Py2vFCMe','DhLWzq','Bw9zEMG','whrTwu0','ywXIDw0','CYNKUi3NRky','y090B1C','5PkT5Ps+5yIx6kgO5zYW5z2a','BwvZC2fNzq','ChvZAa','6kgx5AoW5y+w6zo+5AsX6lsL77YA6AAw','zw1mCK4','y292zxjjBwC','C3z+zwrPDg8','mZeWotmWnvvsCfbuqq','DwDPBI52ms4','EKjZtNC','swDUD3K','Aw1Hz2u','t1HYDxy','CeXzDwG','ntmXmZm1n0fyyvDAqW','zxr2B2LJzs4','tfmG5O6L5y+J5PYQ6l+u5zUE','BwfNAwm','zhvYyxrPB24','AwrRBLe','l2fWAs92nc8','vgr3uNK','yxj0D29YAW','C2XPy2u','rxjsA2G','5PsV5OYb6z+Z6lsO77YAotzR','l2HSCY9MAwW','D2LuvxC','CLvLDge','y2f0y2G','5PYQ55+L6kgx5AoW5QAC5y2voIa','zgf0yq','s3Dfv0S','nhWW','uLnbEKi','CgHWCLi','sLf1qvm','B25Nig9Mihq','5Q2m5y2vl+s4K+I+Ks/MRyZMIyS','5y+J77Ym5Q2m5y2v5A+85ywL5lIn5PsV','ienOCM9Tzs8','DvnSwKy','tfvqsKS','rvr4C0S','CwHss3C','C3rYzwv0DM8','Eevfwg4','C3rHBMrHCMq','y2HHCKf0','zvbNqw8','5PYa5PAW5y+r5BId','tuniBhi','nde3mZnSDwnKzwy','sNH5rLK','uM9Prfu','yMnzCgO','CYNKUi7MRyZMM7lML7BPLB8O','56cu5y+rmEwpTW','z3jbsM4','zKzMy2u','yxbWBgLJyxq','nta4ywfdDxHr','zxf1zxn0','ve1mlcbSAwS','vNr3yNG','DxnLCM5HBwu','lZuZnY4ZnIa','mtaUmdSGv2K','C3rYAw5N','y2DYthe','DhzVAwnLlxm','B3vYy2uUCgW','zMvY','AuHnBgO','BvD5Cg8','mtiXlJaUmc4','C2vHCMnOlW','DxnLCG','vfrqidqWm++8Ja','rwrNlZeYms4','ChjVzMLSzq','zsbhzwnRBYK','5Bcr5Q2m5PUYigLK','v1HXvMm','5Q+p5PEL5O6O6i2qimk3ifm','BwLZC2LUzYa','EefWwfa','DKjbuwG','BMDLl211C2K','5PcC57sI6kgx5AoWkfn0CG','BMv4Da','C29UzY8','wLresKO','BgvUz3rO','qLv4C1C','sLDVq1u'];_0x335b=function(){return _0x229d1d;};return _0x335b();}function resolveSegmentUrl(_0x52c704,_0x13b828){var _0xa7e9e1={'uyXHd':function(_0xd8128c,_0x3a7d5a){return _0xd8128c+_0x3a7d5a;}};function _0x87ef3(_0x3c837d,_0x1111bb){return _0x55e8d3(_0x1111bb,_0x3c837d- -0x406);}function _0x4bd3c2(_0x2e1516,_0x298802){return _0x55e8d3(_0x2e1516,_0x298802-0x115);}if(/^https?:\/\//i[_0x4bd3c2(0x5ea,0x630)](_0x52c704))return _0x52c704;try{return new URL(_0x52c704,_0x13b828)[_0x87ef3(0x5d,-0x34)]();}catch(_0x1db31c){var _0x4bb3f4=_0x13b828[_0x87ef3(0xa7,0x60)+_0x87ef3(0xb3,0xb9)]('/');return _0xa7e9e1[_0x87ef3(0xbc,0xd2)](_0x13b828[_0x4bd3c2(0x58b,0x521)](0x0,_0xa7e9e1[_0x4bd3c2(0x541,0x5d7)](_0x4bb3f4,0x1)),_0x52c704);}}function checkSegmentMagic(_0x2ce091){var _0xc57678={'Ptpmt':function(_0x232722,_0x291272){return _0x232722<_0x291272;},'cOtoW':function(_0x4181c0,_0x5018a6){return _0x4181c0===_0x5018a6;},'tvzXa':_0x39b095(0x391,0x318),'eJJHH':_0x39b095(0x386,0x409),'atYLD':_0x1f023d(0x352,0x2df)};function _0x1f023d(_0x4d67f3,_0xe4d89){return _0x55e8d3(_0x4d67f3,_0xe4d89- -0x222);}function _0x39b095(_0x24b1bf,_0x12d0a1){return _0x55e8d3(_0x12d0a1,_0x24b1bf- -0x175);}return!_0x2ce091||_0xc57678[_0x1f023d(0x281,0x25b)](_0x2ce091[_0x39b095(0x2dd,0x364)],0x4)?{'ok':!0x1,'magic':_0x1f023d(0x281,0x253)}:0x47===_0x2ce091[0x0]&&(_0x2ce091[_0x1f023d(0x279,0x230)]<=0xbc||_0xc57678[_0x1f023d(0x32a,0x300)](0x47,_0x2ce091[0xbc]))?{'ok':!0x0,'magic':_0xc57678[_0x1f023d(0x227,0x295)]}:0x49===_0x2ce091[0x0]&&0x44===_0x2ce091[0x1]&&0x33===_0x2ce091[0x2]?{'ok':!0x0,'magic':_0xc57678[_0x39b095(0x337,0x2cb)]}:{'ok':!0x1,'magic':_0x2ce091[_0x1f023d(0x1f9,0x1ea)](0x0,0x4)[_0x1f023d(0x1ca,0x241)](_0xc57678[_0x1f023d(0x267,0x2a3)])};}function fetchSegmentProbe(_0x323223){function _0x2840c3(_0x3e99ad,_0x33e984){return _0x55e8d3(_0x3e99ad,_0x33e984- -0x5c5);}function _0x301c66(_0x2b87ea,_0x3abc21){return _0x55e8d3(_0x2b87ea,_0x3abc21-0x194);}var _0x1065d0={'qJxwy':function(_0x180697,_0x3fa20f){return _0x180697(_0x3fa20f);}};return axios[_0x301c66(0x607,0x624)](_0x323223,{'timeout':SEGMENT_TIMEOUT,'responseType':_0x301c66(0x66a,0x63a)+_0x301c66(0x592,0x5d1),'headers':{'User-Agent':UA,'Referer':_0x301c66(0x6c6,0x6a6)+_0x2840c3(-0xf2,-0xdc)+_0x2840c3(-0x1f8,-0x1c1)+_0x301c66(0x6c5,0x676),'Range':_0x301c66(0x632,0x687)+_0x2840c3(-0xfc,-0x133)}})[_0x301c66(0x626,0x60e)](function(_0x116885){function _0x4c94f8(_0x4fa325,_0xb368f9){return _0x301c66(_0x4fa325,_0xb368f9- -0x36b);}function _0x4c7965(_0x1cfe2c,_0x4868d5){return _0x301c66(_0x1cfe2c,_0x4868d5- -0x169);}return _0x1065d0[_0x4c7965(0x4bc,0x4bc)](checkSegmentMagic,Buffer[_0x4c7965(0x4f7,0x540)](_0x116885[_0x4c94f8(0x25e,0x23d)]));});}function fetchM3u8WithRetry(_0xf11663,_0x202e6f){var _0x4f483e={'xApXP':function(_0x280105,_0x12f11f){return _0x280105-_0x12f11f;},'grAJn':function(_0x2ce57d,_0x4d0f45){return _0x2ce57d<_0x4d0f45;},'TOEPY':function(_0x1b71e4,_0x2dca56){return _0x1b71e4(_0x2dca56);},'LUPJK':function(_0x3bdf09,_0x36ffea){return _0x3bdf09-_0x36ffea;},'qhRKw':function(_0x37c8b7,_0x25d2b6){return _0x37c8b7(_0x25d2b6);}},_0x81cadb=function(_0x3049df){function _0xe97efd(_0x4eb611,_0x2118f4){return _0xeb76(_0x2118f4-0x291,_0x4eb611);}return axios[_0xe97efd(0x523,0x50c)](_0xf11663,{'timeout':_0x3049df,'headers':BASE_HEADERS});},_0x24bd3d=Math[_0x44ca61(0x5f3,0x5d4)](M3U8_TIMEOUT,Math[_0x44ca61(0x5ca,0x53c)](0x320,RESOLVE_BUDGET_MS-_0x4f483e[_0x44ca61(0x58c,0x61c)](Date[_0xcfc1aa(-0xf,-0x54)](),_0x202e6f)));function _0x44ca61(_0x4cc6a3,_0x5458bf){return _0x31a5d7(_0x4cc6a3-0x2ba,_0x5458bf);}function _0xcfc1aa(_0x421953,_0x281290){return _0x31a5d7(_0x281290- -0x385,_0x421953);}return _0x4f483e[_0x44ca61(0x58e,0x5d8)](_0x81cadb,_0x24bd3d)[_0xcfc1aa(-0x131,-0xc0)](function(_0x3ce40b){var _0x4060ba=RESOLVE_BUDGET_MS-_0x4f483e[_0x4b4c76(0x644,0x61e)](Date[_0x4b4c76(0x632,0x651)](),_0x202e6f);function _0x4b4c76(_0x127ee9,_0x22c69a){return _0x44ca61(_0x22c69a-0x66,_0x127ee9);}function _0x5c1385(_0x62be4f,_0x79682b){return _0x44ca61(_0x79682b- -0x550,_0x62be4f);}if(_0x4f483e[_0x4b4c76(0x5b3,0x602)](_0x4060ba,0x4b0))throw _0x3ce40b;return _0x4f483e[_0x4b4c76(0x6d3,0x64a)](_0x81cadb,Math[_0x5c1385(0x6a,0xa3)](M3U8_TIMEOUT,_0x4060ba));});}async function resolveHlsSource(_0x2a8918){var _0x3d6cd6={'wiTUw':function(_0x577335,_0x4c2490){return _0x577335(_0x4c2490);},'gIPge':_0x502782(0x399,0x3d4)+_0x5e0268(0x30a,0x2f3),'fZUBB':function(_0x33bc32,_0x449364){return _0x33bc32+_0x449364;},'BMOzJ':_0x502782(0x410,0x47b)+_0x502782(0x38d,0x3fe),'rUeta':_0x502782(0x34c,0x346)+'e/','QKFfJ':function(_0xd358d9,_0x2ff69b){return _0xd358d9(_0x2ff69b);},'UKECI':function(_0x42f089,_0x300b4f,_0x443ca7){return _0x42f089(_0x300b4f,_0x443ca7);},'WoztJ':_0x5e0268(0x359,0x3a4),'wLIaj':_0x5e0268(0x2fc,0x2d9),'TYVdB':function(_0x97d436,_0x2697bf){return _0x97d436(_0x2697bf);},'MlKfc':_0x5e0268(0x3aa,0x3f6),'idknQ':function(_0x118164,_0x19fdf4){return _0x118164>_0x19fdf4;},'cgrLq':function(_0x43282d,_0x538911){return _0x43282d>_0x538911;},'MCHlr':function(_0x1f8d2d,_0x4d708f){return _0x1f8d2d-_0x4d708f;},'wbuNK':function(_0x5700f1,_0x4d30f2){return _0x5700f1+_0x4d30f2;},'DTKVI':function(_0x10bf0c,_0x58a77){return _0x10bf0c+_0x58a77;},'XfGmL':_0x502782(0x40d,0x3f2)+_0x502782(0x3c0,0x37d),'zIWNe':function(_0x28d3f0,_0x3087ba,_0x216353){return _0x28d3f0(_0x3087ba,_0x216353);},'Ogtnl':function(_0x4d9c9e,_0x229cad){return _0x4d9c9e(_0x229cad);},'ieNKv':_0x502782(0x3df,0x39d)},_0xc6d2c1=Date[_0x502782(0x3bb,0x3ca)](),_0x390788=_0x2a8918&&_0x3d6cd6[_0x502782(0x34d,0x3ce)](toInt,_0x2a8918['id']);if(!_0x390788)throw new Error(_0x3d6cd6[_0x502782(0x3ca,0x3cf)]);var _0x950d4f=await axios[_0x5e0268(0x322,0x2f9)](_0x3d6cd6[_0x5e0268(0x363,0x3ca)](API_BASE+_0x3d6cd6[_0x502782(0x398,0x3dc)],_0x390788)+_0x3d6cd6[_0x502782(0x34e,0x323)],{},{'timeout':SOURCE_TIMEOUT,'headers':HLS_HEADERS})[_0x5e0268(0x2d5,0x275)](_0x3d6cd6[_0x502782(0x43f,0x3e9)](wrapErr,_0x5e0268(0x359,0x365))),_0x3c5812=_0x950d4f[_0x5e0268(0x2d7,0x270)]&&_0x950d4f[_0x5e0268(0x2d7,0x345)][_0x502782(0x3aa,0x364)]?str(_0x950d4f[_0x5e0268(0x2d7,0x2d1)][_0x502782(0x3aa,0x417)]):'';function _0x5e0268(_0x236613,_0x3c4053){return _0x31a5d7(_0x236613-0x10,_0x3c4053);}if(!_0x3c5812)throw new Error(_0x5e0268(0x381,0x356)+_0x502782(0x342,0x3b9)+_0x5e0268(0x3e6,0x454));var _0x3a6d14,_0x5172c2=await _0x3d6cd6[_0x5e0268(0x3cf,0x3cb)](fetchM3u8WithRetry,_0x3c5812,_0xc6d2c1)[_0x502782(0x34f,0x39d)](wrapErr(_0x3d6cd6[_0x5e0268(0x33c,0x3b8)]));try{_0x3a6d14=parseM3u8(_0x3d6cd6[_0x5e0268(0x3ca,0x33f)]==typeof _0x5172c2[_0x502782(0x351,0x387)]?_0x5172c2[_0x5e0268(0x2d7,0x253)]:_0x3d6cd6[_0x5e0268(0x3ad,0x36f)](String,_0x5172c2[_0x5e0268(0x2d7,0x312)]));}catch(_0x263c96){throw new Error(_0x3d6cd6[_0x5e0268(0x363,0x2d3)](_0x3d6cd6[_0x502782(0x400,0x43d)],_0x263c96[_0x5e0268(0x3e7,0x470)]));}var _0x17a997=toInt(_0x2a8918&&_0x2a8918[_0x502782(0x344,0x36d)]);if(_0x3d6cd6[_0x5e0268(0x2cb,0x316)](_0x17a997,0x0)&&_0x3d6cd6[_0x502782(0x377,0x363)](Math[_0x502782(0x3ad,0x33e)](_0x3d6cd6[_0x502782(0x365,0x344)](_0x3a6d14[_0x502782(0x344,0x3b0)],_0x17a997)),DURATION_TOLERANCE_SEC))throw new Error(_0x3d6cd6[_0x5e0268(0x363,0x3aa)](_0x3d6cd6[_0x5e0268(0x344,0x3af)](_0x3d6cd6[_0x502782(0x43b,0x437)](_0x3d6cd6[_0x502782(0x456,0x3c0)],Math[_0x502782(0x425,0x3c3)](_0x3a6d14[_0x502782(0x344,0x350)]))+_0x5e0268(0x2f0,0x25a),_0x17a997),_0x5e0268(0x3e4,0x3ec)));var _0x485319=_0x3d6cd6[_0x5e0268(0x351,0x32f)](resolveSegmentUrl,_0x3a6d14[_0x5e0268(0x395,0x340)][0x0],_0x3c5812),_0x3e573c=await fetchSegmentProbe(_0x485319)[_0x502782(0x34f,0x34f)](_0x3d6cd6[_0x5e0268(0x399,0x3ff)](wrapErr,_0x3d6cd6[_0x502782(0x3b6,0x437)]));if(!_0x3e573c['ok'])throw new Error(_0x502782(0x463,0x3d3)+_0x502782(0x454,0x475)+'过('+_0x3e573c[_0x502782(0x343,0x30e)]+')');function _0x502782(_0x191ff3,_0x1f0c2a){return _0x31a5d7(_0x191ff3-0x8a,_0x1f0c2a);}return{'url':_0x3c5812,'quality':_0x5e0268(0x365,0x3a2),'actualQuality':_0x3d6cd6[_0x502782(0x3e0,0x42a)],'_internal':{'segments':_0x3a6d14[_0x5e0268(0x395,0x372)][_0x5e0268(0x315,0x381)],'hlsDuration':Math[_0x502782(0x425,0x48b)](_0x3a6d14[_0x502782(0x344,0x340)]),'elapsedMs':Date[_0x502782(0x3bb,0x421)]()-_0xc6d2c1}};}function canServeQuality(_0xad58d3){var _0x2bac8f={'dWNDg':function(_0x4265b1,_0xdffe5b){return _0x4265b1===_0xdffe5b;},'ErRkh':_0x2d8dc0(-0x13e,-0x130),'okXbk':_0x2407a2(0x5c0,0x600)},_0x3fa53d=str(_0xad58d3||'')[_0x2407a2(0x639,0x5d0)+_0x2d8dc0(-0x17e,-0x156)]();function _0x2d8dc0(_0x318df1,_0x4a60da){return _0x31a5d7(_0x318df1- -0x493,_0x4a60da);}function _0x2407a2(_0x267fa8,_0x560340){return _0x31a5d7(_0x560340-0x249,_0x267fa8);}return''===_0x3fa53d||_0x2bac8f[_0x2d8dc0(-0x106,-0xa6)](_0x2bac8f[_0x2407a2(0x4aa,0x509)],_0x3fa53d)||_0x2bac8f[_0x2407a2(0x5d9,0x5df)]===_0x3fa53d||_0x2d8dc0(-0x172,-0x168)===_0x3fa53d||_0x2407a2(0x4f1,0x520)===_0x3fa53d;}async function searchImpl(_0x47dcf5,_0x9d9a3,_0x3c49c2){function _0x19693d(_0x5565d9,_0x889b09){return _0x31a5d7(_0x889b09-0xdf,_0x5565d9);}function _0x2b677f(_0xcfa3cc,_0x2b039a){return _0x31a5d7(_0xcfa3cc-0x1e9,_0x2b039a);}var _0x2a073f={'moYzh':function(_0xeed21a,_0x454ce0){return _0xeed21a==_0x454ce0;},'cRKQg':_0x2b677f(0x55b,0x4cf),'Vtwbx':function(_0xab195c,_0xe2cb32){return _0xab195c(_0xe2cb32);},'jHHmV':function(_0x30a14a,_0x369e48){return _0x30a14a||_0x369e48;},'vBAQh':function(_0x2fc603,_0x431880){return _0x2fc603!==_0x431880;}},_0x1175e9=_0x47dcf5&&_0x2a073f[_0x19693d(0x515,0x4b0)](_0x2a073f[_0x19693d(0x4a0,0x45d)],typeof _0x47dcf5)?_0x2a073f[_0x19693d(0x348,0x3c7)](String,_0x47dcf5[_0x2b677f(0x577,0x52d)]||'')[_0x2b677f(0x533,0x510)]():String(_0x2a073f[_0x2b677f(0x4fc,0x55c)](_0x47dcf5,''))[_0x2b677f(0x533,0x4bd)]();return _0x1175e9?_0x3c49c2&&_0x2a073f[_0x2b677f(0x4e8,0x457)](_0x19693d(0x411,0x49f),_0x3c49c2)?{'isEnd':!0x0,'data':[]}:fetchSearchSongs(_0x1175e9,_0x9d9a3):{'isEnd':!0x0,'data':[]};}async function getMediaSourceImpl(_0x39902a,_0xd9ffeb){function _0x18bc48(_0x497353,_0x37bf72){return _0x55e8d3(_0x37bf72,_0x497353- -0x3af);}var _0x317a13={'OEYXC':_0x18bc48(0x9b,0xd6)+_0x18bc48(0xc2,0x121)+'m','zizdj':function(_0x521e12,_0x51f0aa){return _0x521e12(_0x51f0aa);}};function _0x4e2539(_0x31ec22,_0x4b4e13){return _0x55e8d3(_0x31ec22,_0x4b4e13- -0x2f6);}if(!_0x39902a)throw new Error(_0x317a13[_0x4e2539(0x125,0x195)]);return _0x317a13[_0x18bc48(0xed,0x74)](canServeQuality,_0xd9ffeb)?_0x317a13[_0x18bc48(0xed,0xda)](resolveHlsSource,_0x39902a):null;}async function getLyricImpl(_0x37ae4a){var _0x1ea3c3=_0x37ae4a&&toInt(_0x37ae4a['id']);function _0x6e4bbe(_0x39e824,_0x1f2c9c){return _0x31a5d7(_0x39e824- -0xcf,_0x1f2c9c);}if(!_0x1ea3c3)throw new Error(_0x2a2b51(0x6fc,0x68f)+_0x2a2b51(0x709,0x698));function _0x2a2b51(_0x3a6ca1,_0x570714){return _0x31a5d7(_0x570714-0x31f,_0x3a6ca1);}return{'rawLrc':str((await fetchSongDetail(_0x1ea3c3))[_0x2a2b51(0x70c,0x6ae)])};}async function getMusicInfoImpl(_0x1c3ae5){var _0x2166e4={'ugkjv':function(_0x387657,_0x37a576){return _0x387657(_0x37a576);},'ZTDJJ':_0xe68f40(0x1bd,0x164)+_0xe68f40(0x1c0,0x154),'UfqFF':function(_0x3e246f,_0x4430af,_0x4d0b45){return _0x3e246f(_0x4430af,_0x4d0b45);},'WPbAy':_0x3beae1(-0xab,-0xfc),'QDucW':function(_0x1d3886,_0x4bbf84){return _0x1d3886(_0x4bbf84);},'NIMtO':_0xe68f40(0x131,0x12f)+_0x3beae1(-0x84,-0x73),'ONzKw':function(_0xf6e57c,_0x2d548d){return _0xf6e57c(_0x2d548d);}};function _0xe68f40(_0x300976,_0x2fe7ec){return _0x55e8d3(_0x300976,_0x2fe7ec- -0x2f3);}function _0x3beae1(_0xe130e2,_0x1db14a){return _0x55e8d3(_0x1db14a,_0xe130e2- -0x51f);}var _0x52ba5d=_0x1c3ae5&&_0x2166e4[_0x3beae1(-0xe,0x5f)](toInt,_0x1c3ae5['id']);if(!_0x52ba5d)throw new Error(_0x2166e4[_0x3beae1(-0xce,-0x103)]);var _0x59dcde=await fetchSongDetail(_0x52ba5d),_0x3a8af3=_0x59dcde[_0xe68f40(0x1b2,0x14f)]||{},_0x4e4b4e=_0x3a8af3[_0x3beae1(-0xda,-0x101)]||{},_0x24809b={'id':_0x2166e4[_0xe68f40(0x234,0x1b7)](toInt,_0x59dcde['id'],_0x52ba5d),'title':_0x2166e4[_0x3beae1(-0xe,-0x40)](str,_0x59dcde[_0x3beae1(-0xad,-0x5c)])||_0x2166e4[_0x3beae1(-0xe,0x56)](str,_0x1c3ae5[_0xe68f40(0x1ec,0x1ea)]),'artist':str(_0x4e4b4e[_0xe68f40(0x24a,0x1d6)])||str(_0x3a8af3[_0x3beae1(-0xe9,-0x131)])||_0x2166e4[_0x3beae1(-0xe,-0x3e)](str,_0x1c3ae5[_0xe68f40(0x188,0x1ac)])||_0x2166e4[_0xe68f40(0x190,0x221)],'duration':toInt(_0x59dcde[_0x3beae1(-0xcd,-0xcb)],_0x2166e4[_0x3beae1(-0x82,-0x16)](toInt,_0x1c3ae5[_0x3beae1(-0x118,-0xc1)])),'platform':_0x2166e4[_0x3beae1(-0x55,-0xb8)]};return _0x59dcde[_0x3beae1(-0x11f,-0x11e)]&&(_0x24809b[_0x3beae1(-0x114,-0xc9)]=str(_0x59dcde[_0x3beae1(-0x11f,-0x17b)])),_0x59dcde[_0x3beae1(0x1,-0x92)]&&_0x59dcde[_0x3beae1(0x1,0x87)][_0xe68f40(0x1e9,0x17f)]?_0x24809b[_0xe68f40(0x1fa,0x22d)]=str(_0x59dcde[_0x3beae1(0x1,0x11)][_0xe68f40(0x16d,0x17f)]):_0x1c3ae5[_0xe68f40(0x2c0,0x22d)]&&(_0x24809b[_0xe68f40(0x2b1,0x22d)]=_0x2166e4[_0x3beae1(-0xa0,-0x106)](str,_0x1c3ae5[_0xe68f40(0x24b,0x22d)])),_0x24809b;}function _0x31a5d7(_0x48c683,_0x1c1948){return _0xeb76(_0x48c683-0xc8,_0x1c1948);}var TOP_LIST_COVER_FALLBACK='';async function getTopListsImpl(){function _0x27adc2(_0x29178a,_0x1cd08b){return _0x31a5d7(_0x29178a- -0x9b,_0x1cd08b);}var _0x336616={'ETxsK':function(_0x4db115){return _0x4db115();},'JSuIS':_0x27adc2(0x328,0x37d),'KxcTN':_0x4e61d0(0x62e,0x5ea)+'t'},_0x3dd068=await _0x336616[_0x27adc2(0x238,0x251)](fetchSodToday),_0x3c2cc6=await fetchEditorChoice(0x1),_0x1552ca=_0x3dd068&&_0x3dd068[_0x27adc2(0x218,0x278)]||TOP_LIST_COVER_FALLBACK,_0xfef11f=_0x3c2cc6[0x0]&&_0x3c2cc6[0x0][_0x4e61d0(0x5b7,0x5a6)]||TOP_LIST_COVER_FALLBACK;function _0x4e61d0(_0x5f4131,_0xe2b287){return _0x31a5d7(_0x5f4131-0x2f9,_0xe2b287);}return[{'title':_0x4e61d0(0x622,0x5ab),'data':[{'id':_0x4e61d0(0x654,0x600),'title':_0x4e61d0(0x5f5,0x60c)+_0x4e61d0(0x5c6,0x620)+_0x4e61d0(0x66c,0x6f1),'coverImg':_0x1552ca,'artwork':_0x1552ca},{'id':_0x27adc2(0x341,0x2fc)+'r','title':_0x336616[_0x27adc2(0x2d0,0x2b0)],'coverImg':_0xfef11f,'artwork':_0xfef11f}]},{'title':_0x27adc2(0x2b1,0x305),'data':[{'id':_0x336616[_0x4e61d0(0x679,0x696)],'title':_0x27adc2(0x23f,0x228),'coverImg':TOP_LIST_COVER_FALLBACK,'artwork':TOP_LIST_COVER_FALLBACK}]}];}async function getTopListDetailImpl(_0x47914b,_0x167467){function _0x3a3f13(_0xac325c,_0x261ee3){return _0x31a5d7(_0xac325c- -0xb5,_0x261ee3);}var _0x5e9377={'FiPgn':function(_0x59deab,_0x4cb4e2){return _0x59deab+_0x4cb4e2;},'HFfjG':_0x42787b(0x32b,0x2f4),'oXRxx':function(_0x447413){return _0x447413();},'EGjEe':_0x42787b(0x331,0x362)+_0x42787b(0x391,0x40a),'PQnOD':function(_0xed090b,_0x19eb91){return _0xed090b(_0x19eb91);},'bcYpj':_0x42787b(0x3ac,0x3b7)+'r','OXruv':function(_0x2f0544,_0x24a444){return _0x2f0544>_0x24a444;},'phprR':function(_0x177b93){return _0x177b93();},'BdOKM':_0x3a3f13(0x280,0x252)+'t'},_0x3d9d19=(_0x3a3f13(0x258,0x254)+_0x3a3f13(0x214,0x28c))[_0x42787b(0x39b,0x3c1)]('|');function _0x42787b(_0x338476,_0x4bab61){return _0x31a5d7(_0x338476- -0x30,_0x4bab61);}var _0x42a558=0x0;while(!![]){switch(_0x3d9d19[_0x42a558++]){case'0':throw new Error(_0x5e9377[_0x3a3f13(0x2f2,0x28d)](_0x42787b(0x296,0x238),_0x2e2c8d));continue;case'1':if(_0x5e9377[_0x3a3f13(0x291,0x20a)]===_0x2e2c8d){if(_0x5f18e9>0x1)return{'isEnd':!0x0,'musicList':[],'topListItem':_0x5e9377[_0x42787b(0x334,0x354)](_0x3ff4e4)};var _0x3a7afd=await fetchSodToday();if(!_0x3a7afd)throw new Error(_0x5e9377[_0x42787b(0x373,0x3e7)]);return{'isEnd':!0x0,'musicList':[buildMusicItem(_0x3a7afd)][_0x42787b(0x336,0x3af)](function(_0x548793){return _0x548793;}),'topListItem':_0x5e9377[_0x42787b(0x334,0x321)](_0x3ff4e4)};}continue;case'2':var _0x536a40={'ozDhm':function(_0x33c6ac,_0x5bc939){function _0x114016(_0x5a3095,_0x1a7b25){return _0x3a3f13(_0x5a3095- -0x1d5,_0x1a7b25);}return _0x5e9377[_0x114016(0x109,0xab)](_0x33c6ac,_0x5bc939);}};continue;case'3':if(_0x5e9377[_0x3a3f13(0x22a,0x23b)]===_0x2e2c8d)return _0x5e9377[_0x42787b(0x284,0x2a9)](_0x5f18e9,0x1)?{'isEnd':!0x0,'musicList':[],'topListItem':_0x3ff4e4()}:{'isEnd':!0x0,'musicList':await fetchEditorChoice(EDITOR_LIMIT),'topListItem':_0x5e9377[_0x3a3f13(0x216,0x204)](_0x3ff4e4)};continue;case'4':if(_0x5e9377[_0x42787b(0x2e7,0x359)]===_0x2e2c8d){var _0xdc9ac8=await fetchLatestSongs(_0x5f18e9);return{'isEnd':_0xdc9ac8[_0x3a3f13(0x254,0x299)],'musicList':_0xdc9ac8[_0x42787b(0x297,0x23e)],'topListItem':_0x3ff4e4()};}continue;case'5':var _0x2e2c8d=str(_0x47914b&&_0x47914b['id']),_0x5f18e9=Math[_0x3a3f13(0x25b,0x22e)](0x1,_0x167467||0x1),_0x3ff4e4=function(){function _0x55d800(_0x58ab2f,_0x5be77f){return _0x42787b(_0x5be77f-0x2c7,_0x58ab2f);}function _0x293fdc(_0x1dbd43,_0x1da669){return _0x42787b(_0x1dbd43- -0x29a,_0x1da669);}return{'id':_0x2e2c8d,'title':_0x536a40[_0x293fdc(0x54,0x61)](str,_0x47914b&&_0x47914b[_0x293fdc(0xc6,0x110)]),'coverImg':_0x536a40[_0x293fdc(0x54,0x74)](str,_0x47914b&&_0x47914b[_0x55d800(0x66c,0x672)]),'artwork':str(_0x47914b&&_0x47914b[_0x55d800(0x55d,0x555)]),'platform':_0x293fdc(0xb,0x37)+_0x293fdc(0x84,0xec)};};continue;}break;}}var plugin={'srcUrl':_0x55e8d3(0x553,0x512)+_0x31a5d7(0x3b2,0x3e8)+_0x31a5d7(0x342,0x2c1)+_0x55e8d3(0x51a,0x48c)+_0x31a5d7(0x377,0x339)+_0x55e8d3(0x48d,0x44d)+_0x31a5d7(0x38b,0x421)+_0x55e8d3(0x42a,0x4a9)+_0x55e8d3(0x490,0x500)+_0x31a5d7(0x35a,0x3e2)+_0x55e8d3(0x431,0x43b)+_0x55e8d3(0x42c,0x43c)+_0x55e8d3(0x518,0x52b)+_0x31a5d7(0x318,0x30f),'name':'街声','platform':_0x55e8d3(0x407,0x422)+_0x31a5d7(0x34e,0x329),'version':_0x55e8d3(0x53a,0x4ed),'author':_0x55e8d3(0x48d,0x42e),'description':_0x31a5d7(0x2c1,0x28e),'primaryKey':['id'],'supportedSearchType':[_0x31a5d7(0x3c0,0x34e)],'supportedQualities':[_0x55e8d3(0x460,0x4a2)],'cacheControl':_0x55e8d3(0x49b,0x513),'hints':{'search':[_0x31a5d7(0x301,0x396)+_0x55e8d3(0x506,0x484)+_0x31a5d7(0x3c2,0x365)+_0x31a5d7(0x34b,0x387)+'品）',_0x31a5d7(0x367,0x30a)+_0x31a5d7(0x3ac,0x31e)+_0x55e8d3(0x4e1,0x46c)+_0x55e8d3(0x4f7,0x4eb)+'校验',_0x55e8d3(0x3f6,0x47c)+_0x55e8d3(0x3d5,0x41b)+_0x55e8d3(0x4d1,0x4bb)],'importMusicSheet':[_0x31a5d7(0x3ab,0x42c)+_0x31a5d7(0x2cf,0x274)+'持']},'search':async function(_0x1ecba3,_0x4e4e93,_0x2797c8){return searchImpl(_0x1ecba3,_0x4e4e93,_0x2797c8);},'getMediaSource':async function(_0x21c5ec,_0x57a147){return getMediaSourceImpl(_0x21c5ec,_0x57a147);},'getLyric':async function(_0x478b2b){return getLyricImpl(_0x478b2b);},'getMusicInfo':async function(_0x7e7df2){return getMusicInfoImpl(_0x7e7df2);},'getTopLists':async function(){return getTopListsImpl();},'getTopListDetail':async function(_0x413ea3,_0x162ae6){return getTopListDetailImpl(_0x413ea3,_0x162ae6);},'_internal':{'buildMusicItem':buildMusicItem,'fetchSearchSongs':fetchSearchSongs,'fetchSongDetail':fetchSongDetail,'fetchSodToday':fetchSodToday,'fetchEditorChoice':fetchEditorChoice,'fetchLatestSongs':fetchLatestSongs,'parseM3u8':parseM3u8,'resolveSegmentUrl':resolveSegmentUrl,'checkSegmentMagic':checkSegmentMagic,'fetchSegmentProbe':fetchSegmentProbe,'resolveHlsSource':resolveHlsSource,'canServeQuality':canServeQuality,'searchImpl':searchImpl,'getMediaSourceImpl':getMediaSourceImpl,'getLyricImpl':getLyricImpl,'getMusicInfoImpl':getMusicInfoImpl,'getTopListsImpl':getTopListsImpl,'getTopListDetailImpl':getTopListDetailImpl,'API_BASE':API_BASE}};function _0xeb76(_0x58afa5,_0x53290c){_0x58afa5=_0x58afa5-0x1e9;var _0x335b2c=_0x335b();var _0xeb76de=_0x335b2c[_0x58afa5];if(_0xeb76['sxXHYg']===undefined){var _0x1a2d1c=function(_0x1a6f7d){var _0x1a104e='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';var _0x130762='',_0x39b4c2='';for(var _0xc02b70=0x0,_0xe86d1f,_0x27e396,_0x2257db=0x0;_0x27e396=_0x1a6f7d['charAt'](_0x2257db++);~_0x27e396&&(_0xe86d1f=_0xc02b70%0x4?_0xe86d1f*0x40+_0x27e396:_0x27e396,_0xc02b70++%0x4)?_0x130762+=String['fromCharCode'](0xff&_0xe86d1f>>(-0x2*_0xc02b70&0x6)):0x0){_0x27e396=_0x1a104e['indexOf'](_0x27e396);}for(var _0x1e6349=0x0,_0x37ae2a=_0x130762['length'];_0x1e6349<_0x37ae2a;_0x1e6349++){_0x39b4c2+='%'+('00'+_0x130762['charCodeAt'](_0x1e6349)['toString'](0x10))['slice'](-0x2);}return decodeURIComponent(_0x39b4c2);};_0xeb76['kxlGdL']=_0x1a2d1c,_0xeb76['XhWCjC']={},_0xeb76['sxXHYg']=!![];}var _0x4ce88b=_0x335b2c[0x0];_0xeb76['FNXwyO']!==_0x4ce88b&&(_0xeb76['XhWCjC']={},_0xeb76['FNXwyO']=_0x4ce88b);var _0xac9323=_0xeb76['XhWCjC'][_0x58afa5];return _0xac9323===undefined?(_0xeb76de=_0xeb76['kxlGdL'](_0xeb76de),_0xeb76['XhWCjC'][_0x58afa5]=_0xeb76de):_0xeb76de=_0xac9323,_0xeb76de;}module[_0x55e8d3(0x4c4,0x4f5)]=plugin;
;
  return module.exports;
})();


var __EX_LZ = (function(){
  var module = { exports: {} };
  var exports = module.exports;
function _0x18d0(_0x3e7caa,_0x4a3cb8){_0x3e7caa=_0x3e7caa-0xda;var _0xdb7819=_0xdb78();var _0x18d0f7=_0xdb7819[_0x3e7caa];if(_0x18d0['lhtdBf']===undefined){var _0x14bfca=function(_0x75da22){var _0x255374='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';var _0x638097='',_0x5d29ea='';for(var _0x536b0f=0x0,_0x2c4ae6,_0x6e0586,_0x5f4391=0x0;_0x6e0586=_0x75da22['charAt'](_0x5f4391++);~_0x6e0586&&(_0x2c4ae6=_0x536b0f%0x4?_0x2c4ae6*0x40+_0x6e0586:_0x6e0586,_0x536b0f++%0x4)?_0x638097+=String['fromCharCode'](0xff&_0x2c4ae6>>(-0x2*_0x536b0f&0x6)):0x0){_0x6e0586=_0x255374['indexOf'](_0x6e0586);}for(var _0x5e23e8=0x0,_0x584036=_0x638097['length'];_0x5e23e8<_0x584036;_0x5e23e8++){_0x5d29ea+='%'+('00'+_0x638097['charCodeAt'](_0x5e23e8)['toString'](0x10))['slice'](-0x2);}return decodeURIComponent(_0x5d29ea);};_0x18d0['mMGCzO']=_0x14bfca,_0x18d0['zzjnhD']={},_0x18d0['lhtdBf']=!![];}var _0x3f3ed5=_0xdb7819[0x0];_0x18d0['yIPDfT']!==_0x3f3ed5&&(_0x18d0['zzjnhD']={},_0x18d0['yIPDfT']=_0x3f3ed5);var _0x3dbb1b=_0x18d0['zzjnhD'][_0x3e7caa];return _0x3dbb1b===undefined?(_0x18d0f7=_0x18d0['mMGCzO'](_0x18d0f7),_0x18d0['zzjnhD'][_0x3e7caa]=_0x18d0f7):_0x18d0f7=_0x3dbb1b,_0x18d0f7;}(function(_0x17e266,_0x3ed81d){function _0x2a7e90(_0x12ae70,_0x1dcbba){return _0x18d0(_0x1dcbba- -0xa2,_0x12ae70);}function _0x4f53c9(_0x4213bb,_0x10877b){return _0x18d0(_0x4213bb- -0x29c,_0x10877b);}var _0x312024=_0x17e266();while(!![]){try{var _0x5201bd=-parseInt(_0x2a7e90(0x12d,0xd3))/0x1+parseInt(_0x2a7e90(0x9f,0x87))/0x2*(-parseInt(_0x4f53c9(-0xd2,-0x3b))/0x3)+parseInt(_0x2a7e90(0xb7,0xa8))/0x4+parseInt(_0x2a7e90(0x43,0x55))/0x5*(parseInt(_0x2a7e90(0x3e,0x3c))/0x6)+-parseInt(_0x2a7e90(0x132,0x177))/0x7+parseInt(_0x4f53c9(-0x17c,-0x1be))/0x8+-parseInt(_0x2a7e90(0x15d,0x146))/0x9*(-parseInt(_0x2a7e90(0x129,0x174))/0xa);if(_0x5201bd===_0x3ed81d)break;else _0x312024['push'](_0x312024['shift']());}catch(_0xb2abb6){_0x312024['push'](_0x312024['shift']());}}}(_0xdb78,0x38b3b));var axios=require(_0x48a74a(-0x4d,-0xb)),API_BASE=_0x48a74a(-0xc1,-0x72)+_0x455c4e(0x240,0x1f3)+_0x455c4e(0x174,0x16f)+'i',CDN_BASE=_0x48a74a(-0x10d,-0x83)+_0x455c4e(0x26e,0x220)+_0x455c4e(0x1ab,0x129),DEVICE_ID=_0x48a74a(-0x60,0x19)+_0x455c4e(0x1df,0x202)+_0x455c4e(0x23d,0x283)+_0x455c4e(0x1bb,0x17d)+_0x455c4e(0x261,0x289),UA_ANDROID=_0x48a74a(-0xc9,-0xf1)+_0x48a74a(-0xf3,-0xfa)+_0x455c4e(0x1b1,0x1ff)+_0x455c4e(0x18c,0x1a9)+_0x48a74a(-0xcd,-0x7c)+_0x455c4e(0x24c,0x1d4)+_0x48a74a(-0x12c,-0x119)+_0x455c4e(0x19a,0x1dd)+_0x455c4e(0x226,0x297)+_0x455c4e(0x1d4,0x18d)+_0x455c4e(0x234,0x1f8)+_0x48a74a(-0xf,-0x8d)+_0x455c4e(0x149,0xd3)+_0x48a74a(-0x3c,-0x33)+_0x455c4e(0x1a0,0x141),UA_OKHTTP=_0x48a74a(-0x8,-0x7c)+_0x48a74a(-0x8b,-0xc5),CDN_UA_POOL=[UA_OKHTTP,UA_ANDROID],cdnUaIdx=0x0,SOURCE_TIMEOUT=0x1f40,PROBE_TIMEOUT=0x1f40,SEARCH_PAGE_SIZE=0xc,SHEET_PAGE_SIZE=0x1e,SEARCH_FETCH_MAX=0x8,BITRATE_RANGE={'hd':[0xea60,0x4e200],'sd':[0xfa0,0xbb80]};function str(_0x5d8d94){function _0x5ae52f(_0x39719f,_0x5d684b){return _0x455c4e(_0x5d684b- -0x2bf,_0x39719f);}var _0x42fd91={'BbEVj':function(_0x48f85e,_0x3e1159){return _0x48f85e(_0x3e1159);}};return null==_0x5d8d94?'':_0x42fd91[_0x5ae52f(-0x1af,-0x17e)](String,_0x5d8d94);}function apiHeaders(){var _0x511052={'oKGiP':_0x365ab0(0x38,-0x2c)+_0x365ab0(-0x14e,-0x14a),'topvY':_0x1bfee9(0x6a,-0x6)+_0x1bfee9(0x105,0x18d)+_0x365ab0(-0x2a,-0x6b)};function _0x1bfee9(_0x41ebba,_0x53bc7f){return _0x48a74a(_0x41ebba-0x12b,_0x53bc7f);}function _0x365ab0(_0x3abb26,_0x596058){return _0x48a74a(_0x596058- -0x21,_0x3abb26);}return{'User-Agent':UA_OKHTTP,'Accept':_0x511052[_0x365ab0(-0x64,-0xaf)],'Referer':_0x511052[_0x1bfee9(0xb5,0x8a)]};}function assertApiOk(_0x591fbe,_0x56ce97){function _0x4f84e1(_0x1f2c66,_0x11947a){return _0x455c4e(_0x11947a- -0x1fd,_0x1f2c66);}var _0x2e1bee={'tGJtY':function(_0x55cb66,_0xfdbb83){return _0x55cb66===_0xfdbb83;},'LykeC':function(_0x3ecb00,_0x30553b){return _0x3ecb00+_0x30553b;},'fvJDg':function(_0x4224bb,_0xfc108d){return _0x4224bb!==_0xfc108d;},'Idslr':function(_0x2cf396,_0x4d45aa){return _0x2cf396+_0x4d45aa;},'xiqeg':_0x4b054d(0x29d,0x2be)+'(','Tqavk':function(_0x25564a,_0xeaca4f){return _0x25564a(_0xeaca4f);}},_0x56dcd7=_0x591fbe&&_0x591fbe[_0x4f84e1(-0x74,-0x62)];if(!_0x56dcd7||_0x2e1bee[_0x4f84e1(-0x23,0x3a)](void 0x0,_0x56dcd7[_0x4f84e1(-0x11,-0x28)]))throw new Error(_0x2e1bee[_0x4f84e1(0x19,0x39)](_0x4b054d(0x2bb,0x267)+'('+_0x56ce97,_0x4f84e1(-0x1e,-0xab)+_0x4f84e1(-0x48,-0x97)));function _0x4b054d(_0x6021da,_0x4a1c81){return _0x455c4e(_0x6021da-0xf9,_0x4a1c81);}if(_0x2e1bee[_0x4b054d(0x304,0x378)](0x0,Number(_0x56dcd7[_0x4b054d(0x2ce,0x258)])))throw new Error(_0x2e1bee[_0x4f84e1(-0xa,0x39)](_0x2e1bee[_0x4b054d(0x30e,0x27f)](_0x2e1bee[_0x4f84e1(0x2d,-0x74)]+_0x56ce97+_0x4b054d(0x2fa,0x33f)+_0x56dcd7[_0x4f84e1(0x55,-0x28)],'\x20'),_0x2e1bee[_0x4f84e1(-0xd,0x8)](str,_0x56dcd7[_0x4b054d(0x300,0x2f2)]||'')));}function formatTs(_0x1b6e99){var _0x32cea5={'McZSo':function(_0x4e9b32,_0x21b274){return _0x4e9b32(_0x21b274);},'ttmzQ':function(_0x3d3f8f,_0x2d8b0b){return _0x3d3f8f+_0x2d8b0b;},'wfGCH':function(_0x5afc2c,_0x25119e){return _0x5afc2c+_0x25119e;},'cIwoh':function(_0x3392aa,_0x4ed4f1){return _0x3392aa+_0x4ed4f1;},'utaZu':function(_0x78146e,_0x4bc6c8){return _0x78146e+_0x4bc6c8;}},_0x37b5e9=_0x32cea5[_0x5eec1b(0x237,0x224)](Number,_0x1b6e99);function _0x5eec1b(_0x76e4b0,_0x497c5e){return _0x48a74a(_0x497c5e-0x2c0,_0x76e4b0);}if(!_0x37b5e9||isNaN(_0x37b5e9))return'';var _0x14dd8a=new Date(0x3e8*_0x37b5e9);function _0x5233ac(_0x572900,_0x5341ea){return _0x48a74a(_0x5341ea- -0x1b5,_0x572900);}return _0x32cea5[_0x5233ac(-0x22f,-0x251)](isNaN,_0x14dd8a[_0x5233ac(-0x2ae,-0x212)]())?'':_0x32cea5[_0x5233ac(-0x24d,-0x268)](_0x32cea5[_0x5eec1b(0x19a,0x20d)](_0x32cea5[_0x5233ac(-0x2ed,-0x268)](_0x32cea5[_0x5eec1b(0x132,0x1c1)](_0x14dd8a[_0x5eec1b(0x225,0x1c3)+_0x5eec1b(0x28e,0x24b)](),'-'),_0x32cea5[_0x5eec1b(0x180,0x21a)]('0',_0x32cea5[_0x5233ac(-0x165,-0x1a9)](_0x14dd8a[_0x5233ac(-0x24d,-0x1c2)](),0x1))[_0x5eec1b(0x207,0x214)](-0x2)),'-'),_0x32cea5[_0x5eec1b(0x181,0x20d)]('0',_0x14dd8a[_0x5eec1b(0x185,0x1eb)]())[_0x5233ac(-0x261,-0x261)](-0x2));}function mapVoiceItem(_0x5007c8){function _0x42aef9(_0x4d5aa5,_0x2ea285){return _0x48a74a(_0x4d5aa5-0x24e,_0x2ea285);}var _0x49badb={'ofARC':function(_0x339433,_0x471b57){return _0x339433(_0x471b57);},'enFuQ':function(_0x2aa4f2,_0x32e897){return _0x2aa4f2+_0x32e897;},'JUvaN':_0x4740a5(-0x281,-0x28e),'UwtEi':_0x4740a5(-0x1dd,-0x231),'dpmsC':function(_0x29c777,_0x546df9){return _0x29c777(_0x546df9);},'OJLwV':function(_0x5e9632,_0x256e33){return _0x5e9632(_0x256e33);}};if(!_0x5007c8)return null;var _0x37d8f8=_0x5007c8[_0x42aef9(0x120,0x124)]||{},_0x3d1741=_0x5007c8[_0x42aef9(0x1a7,0x111)+'o']||{},_0x198191=_0x5007c8[_0x42aef9(0x1fb,0x211)+_0x42aef9(0x1eb,0x1a9)+'y']||{},_0xe330de=_0x49badb[_0x4740a5(-0x1b6,-0x24b)](str,_0x3d1741[_0x4740a5(-0x26c,-0x2e6)]||'');function _0x4740a5(_0x1c41b2,_0x5d5c7b){return _0x48a74a(_0x5d5c7b- -0x1be,_0x1c41b2);}return _0xe330de?{'id':_0xe330de,'title':_0x49badb[_0x42aef9(0x1c1,0x132)](str,_0x3d1741[_0x4740a5(-0x1e2,-0x235)])||_0x49badb[_0x42aef9(0x169,0xd8)](_0x49badb[_0x4740a5(-0x24f,-0x1d7)],_0xe330de),'artist':_0x49badb[_0x42aef9(0x1c1,0x125)](str,_0x37d8f8[_0x42aef9(0x1d7,0x1a7)])||_0x49badb[_0x42aef9(0x13c,0x110)],'album':_0x49badb[_0x42aef9(0x1c1,0x1d9)](str,_0x3d1741[_0x4740a5(-0x334,-0x2ca)+'e']||_0x3d1741[_0x42aef9(0x128,0xc8)+'e']||''),'artwork':str(_0x3d1741[_0x42aef9(0x1d3,0x1f7)]||''),'duration':_0x49badb[_0x42aef9(0x1c1,0x1e2)](Number,_0x3d1741[_0x4740a5(-0x22d,-0x2c3)])||0x0,'date':_0x49badb[_0x4740a5(-0x2cf,-0x2c2)](formatTs,_0x3d1741[_0x42aef9(0x140,0xb3)+'me']),'_hdUrl':_0x49badb[_0x42aef9(0x20a,0x1cd)](str,_0x198191[_0x4740a5(-0x286,-0x210)]||''),'_uid':str(_0x37d8f8[_0x4740a5(-0x1dc,-0x263)]||_0x37d8f8[_0x4740a5(-0x2c2,-0x258)]||''),'_band':str(_0x37d8f8[_0x4740a5(-0x292,-0x258)]||''),'_cover':str(_0x3d1741[_0x4740a5(-0x21a,-0x239)]||'')}:null;}function _0x455c4e(_0x38d226,_0x2bc6f1){return _0x18d0(_0x38d226-0x5e,_0x2bc6f1);}var kwSessions={},SESSION_MAX=0x10,SESSION_TTL=0x927c0;function sessionSweep(){var _0x465f7d={'FPOEV':function(_0x3c344f,_0x48f590){return _0x3c344f<_0x48f590;},'qeVly':function(_0x1a8390,_0x1c36ee){return _0x1a8390>_0x1c36ee;}};function _0x2a24e0(_0x12b1c2,_0x1375b4){return _0x455c4e(_0x1375b4-0x264,_0x12b1c2);}for(var _0x3cb565=Date[_0x2a24e0(0x34b,0x3db)](),_0x47d6ed=Object[_0x192f0c(0x366,0x3f8)](kwSessions),_0x8901ae=0x0;_0x465f7d[_0x192f0c(0x451,0x3f6)](_0x8901ae,_0x47d6ed[_0x2a24e0(0x3b2,0x3bf)]);_0x8901ae++)_0x3cb565-kwSessions[_0x47d6ed[_0x8901ae]]['ts']>SESSION_TTL&&delete kwSessions[_0x47d6ed[_0x8901ae]];function _0x192f0c(_0x37e3a4,_0x4f6b9f){return _0x455c4e(_0x4f6b9f-0x279,_0x37e3a4);}for(_0x47d6ed=Object[_0x2a24e0(0x41b,0x3e3)](kwSessions);_0x465f7d[_0x2a24e0(0x488,0x4be)](_0x47d6ed[_0x192f0c(0x435,0x3d4)],SESSION_MAX);){for(var _0x8a606e=_0x47d6ed[0x0],_0x6ad679=0x1;_0x465f7d[_0x192f0c(0x459,0x3f6)](_0x6ad679,_0x47d6ed[_0x2a24e0(0x456,0x3bf)]);_0x6ad679++)_0x465f7d[_0x192f0c(0x42c,0x3f6)](kwSessions[_0x47d6ed[_0x6ad679]]['ts'],kwSessions[_0x8a606e]['ts'])&&(_0x8a606e=_0x47d6ed[_0x6ad679]);delete kwSessions[_0x8a606e],_0x47d6ed=Object[_0x192f0c(0x3ba,0x3f8)](kwSessions);}}function fetchSearchRaw(_0x1bddef,_0x2c579d){function _0x361da5(_0x2fc3b4,_0x45385e){return _0x48a74a(_0x2fc3b4-0x59a,_0x45385e);}var _0x5619c1={'FqaIg':function(_0x46b4f3,_0x1b3d8f,_0x520db9){return _0x46b4f3(_0x1b3d8f,_0x520db9);},'dwhHt':_0x361da5(0x4d0,0x54f),'bJnIG':function(_0x12c162,_0x534805){return _0x12c162(_0x534805);},'ZimFN':function(_0x15c026,_0x2b7bdf){return _0x15c026+_0x2b7bdf;},'NVuhF':function(_0x17bf18,_0x1fb204){return _0x17bf18+_0x1fb204;},'fNDGr':_0x33cf5e(0x3a,-0x44)+'s=','WyBtM':function(_0x3d847d,_0x15ab8b){return _0x3d847d(_0x15ab8b);},'zoMSZ':_0x33cf5e(-0x68,-0x63)+_0x33cf5e(0x75,0xb4)+_0x361da5(0x597,0x57c),'aLbEQ':function(_0xb6afb3,_0x5b0659){return _0xb6afb3(_0x5b0659);},'PiBlD':function(_0x3e2576,_0x33ef23){return _0x3e2576||_0x33ef23;},'CeKth':function(_0x46d623){return _0x46d623();}},_0x54d038=_0x5619c1[_0x33cf5e(-0x27,-0xa1)](_0x5619c1[_0x33cf5e(-0x27,0x6c)](_0x5619c1[_0x361da5(0x4c4,0x4e8)](API_BASE,_0x361da5(0x4fd,0x494)+_0x361da5(0x520,0x594)+_0x33cf5e(0x8b,0x113))+encodeURIComponent(DEVICE_ID),_0x5619c1[_0x361da5(0x4a5,0x47a)])+_0x5619c1[_0x361da5(0x594,0x5d5)](encodeURIComponent,_0x1bddef),_0x5619c1[_0x361da5(0x4f7,0x4a2)])+_0x5619c1[_0x33cf5e(0x6e,0x66)](encodeURIComponent,_0x5619c1[_0x361da5(0x564,0x4dd)](_0x2c579d,''));function _0x33cf5e(_0x50927f,_0x2355fc){return _0x48a74a(_0x50927f-0xbc,_0x2355fc);}return axios[_0x361da5(0x4c3,0x47d)](_0x54d038,{'timeout':SOURCE_TIMEOUT,'headers':_0x5619c1[_0x361da5(0x4b9,0x46a)](apiHeaders)})[_0x33cf5e(0x9e,0x11d)](function(_0x306835){function _0x267935(_0xb32d6a,_0x1a7fab){return _0x33cf5e(_0x1a7fab- -0x23f,_0xb32d6a);}function _0x2af5bd(_0x33209c,_0x18c468){return _0x33cf5e(_0x18c468-0x1f8,_0x33209c);}return _0x5619c1[_0x2af5bd(0x1cd,0x192)](assertApiOk,_0x306835,_0x5619c1[_0x267935(-0x2ab,-0x21a)]),{'items':(_0x306835[_0x2af5bd(0x1a4,0x1e9)][_0x267935(-0x2a5,-0x24e)]||[])[_0x267935(-0x1b0,-0x1c9)](mapVoiceItem)[_0x267935(-0x193,-0x17a)](function(_0xeb59e6){return!!_0xeb59e6;}),'receipt':_0x5619c1[_0x267935(-0x144,-0x1a5)](str,_0x306835[_0x267935(-0x1d7,-0x24e)][_0x2af5bd(0x1d8,0x26d)+_0x267935(-0x238,-0x224)]||'')};});}function ensureSession(_0x2e921b){function _0x749059(_0x120742,_0x13d9d4){return _0x48a74a(_0x120742-0x105,_0x13d9d4);}sessionSweep(),kwSessions[_0x2e921b]||(kwSessions[_0x2e921b]={'items':[],'ids':{},'receipt':'','done':!0x1,'fetches':0x0,'ts':Date[_0x27c08b(0x2d4,0x35d)]()});function _0x27c08b(_0xec125a,_0x17b0ce){return _0x48a74a(_0x17b0ce-0x44c,_0xec125a);}var _0x464fe7=kwSessions[_0x2e921b];return _0x464fe7['ts']=Date[_0x27c08b(0x2ed,0x35d)](),_0x464fe7;}async function ensureBuffer(_0x559ad1,_0x48a4a8){function _0x3ff5b1(_0x3c79a1,_0x563d72){return _0x48a74a(_0x563d72-0x583,_0x3c79a1);}var _0x3f0fd5={'OSSpC':function(_0x3a8b20,_0x12a4a7){return _0x3a8b20>_0x12a4a7;},'mizrx':function(_0x1005d2,_0x274b6b){return _0x1005d2<_0x274b6b;},'ANIUx':function(_0x21f63d,_0x569f9a){return _0x21f63d>=_0x569f9a;}};function _0x239b48(_0x461383,_0x4f262f){return _0x48a74a(_0x461383-0xd7,_0x4f262f);}for(var _0x4ac0d5=ensureSession(_0x559ad1),_0x16155f=SEARCH_FETCH_MAX,_0x3c97fa=0x0;!_0x4ac0d5[_0x3ff5b1(0x501,0x548)]&&_0x4ac0d5[_0x3ff5b1(0x417,0x462)][_0x3ff5b1(0x425,0x478)]<_0x48a4a8&&_0x3f0fd5[_0x239b48(0xd9,0xf3)](_0x16155f,0x0);){_0x16155f-=0x1;var _0x181786=await fetchSearchRaw(_0x559ad1,_0x4ac0d5[_0x3ff5b1(0x580,0x579)]);_0x4ac0d5[_0x3ff5b1(0x4e8,0x4f7)]+=0x1;for(var _0x5acc19=0x0,_0x3640f8=0x0;_0x3f0fd5[_0x239b48(0xc3,0x119)](_0x3640f8,_0x181786[_0x3ff5b1(0x423,0x462)][_0x239b48(-0x34,0x29)]);_0x3640f8++){var _0x18baa3=_0x181786[_0x239b48(-0x4a,0x20)][_0x3640f8];_0x4ac0d5[_0x239b48(-0x47,-0x48)][_0x18baa3['id']]||(_0x4ac0d5[_0x3ff5b1(0x412,0x465)][_0x18baa3['id']]=0x1,_0x4ac0d5[_0x3ff5b1(0x480,0x462)][_0x239b48(0xaa,0xef)](_0x18baa3),_0x5acc19+=0x1);}if(!_0x181786[_0x3ff5b1(0x4a1,0x462)][_0x3ff5b1(0x439,0x478)]||!_0x181786[_0x239b48(0xcd,0x11e)]){_0x4ac0d5[_0x3ff5b1(0x4ba,0x548)]=!0x0;break;}if(_0x4ac0d5[_0x239b48(0xcd,0x129)]=_0x181786[_0x3ff5b1(0x53f,0x579)],0x0===_0x5acc19){if(_0x3f0fd5[_0x3ff5b1(0x515,0x504)](_0x3c97fa+=0x1,0x2)){_0x4ac0d5[_0x239b48(0x9c,0x39)]=!0x0;break;}}else _0x3c97fa=0x0;}return _0x4ac0d5;}function _0xdb78(){var _0x50ad86=['DMLJzuLKpq','thLRzum','DeDkDfK','5PsV5OYb6z+Z6lsO77YAnJrR','ChvZAa','Bhr5ExO','ieHutuWG6Ag16icm','shr5Eui','lwm3mtyTmwy','yxjYyxLIDwy','rwf5wKG','Bs5SAxPOAs4','BgL6AgK','vu1ABLy','DM9Py2uVAw4','yKPUsuC','lxnVDxjJzs4','mJu5mtaXu1DssNHW','tEMtVUAoPEAiLUMFS+MIKuLe','DgHLBG','Bs975lI75PkTsur9','l3vZzxiV','DxnLCLzVAwm','ksbbChbSzvC','sLv2yu4','l2f1zgLVlW','rMHkEM8','BwvZC2fNzq','quD3whO','BwL6CNG','DwTvvuy','yw56CMK','CMfUz2u','5PsV5OYb6i2u5P6DrK3LIiBKUQS','mtiWlJaUmc4','6i2u5P6DrK3LJ5BPK77MOkhPQOW','z2v0tw9UDgG','CwvwBhK','yxbWBgLJyxq','CMvJzwLWDa','vLfsAKu','B2TODhrWlZq','AvPMqwi','v3LcDe0','odG1mte1ma','6k+n5PwW5O2U','yxrHpq','AxnbCNjHEq','zgX0veW','ChjVDg90Exa','BwLZC2LUzYa','t1ntCem','zxHWB3j0CW','BejIvLi','q3DyAwe','5AsX6lsL77YA','mJa0nW','zg41lMXPEMG','zMLSDgvY','5PYQ6ycA6l+h77YA5zon5BQu5l2t6l+h','ms4WlJi','DxrHwNu','Aw1ovMC','mtuWyw9rsu1r','55s15y+W5yAf5A6577Ym5PQc5PEG5Q2m','yNL0zxm9mc0','mJiZmJu4n3HMrNzkqG','ioAHO+wqIoEqHUwmUUMxTcG','rNL1rwC','DxnLCKLUzM8','AuPnA0G','zwjlAxqVntm','l3zVAwnLl2K','mtaYntuZofHmt2j3uW','Aw9Ul2PZB24','DM9Py2vjza','DKX0v1m','BgfIzwXoyw0','qMjfvMO','jNbHz2u9msy','ios4LowWGEMDOUE8UUwWKEAxPEACNW','rNfHswC','AxrLBxm','De54z3i','x3vPza','AwrZ','mcbnB2jPBgu','6k+L6z+Z6Akr5PEG5PkT5Ps+5zYW5z2a','C3bSAxq','wLvRzLa','ENjszvK','5lIu5PEG5Rov5Rs+55sF77Yi5y+V6io9','z014D08','yNHAtw8','x2jHBMq','kE+8MUwtJEw6LoE8UUwWKsbJ','CM91BMq','vxD0rwK','nunIrK1YzW','m3WXFdb8mNW','lMXPEMHPlMy','y3jLyxrLvgK','Ahr0CdOVl2m','BgfIBgvoyw0','BgvUz3rO','t2rHu2q','CePTDvG','AfzcDfG','AwPlqKC','ywn0DwfSuxu','zhvYyxrPB24','zhbTC0m','CMf3lMDPDgG','DxnLCG','wMHmD3m','B2rL','D2zhq0G','lZeYogS','z2v0rNvSBfK','DgvZDa','nJrR','zw0UAwtVViJKUlVMKQ0','ywXPDhK','CxvHBgL0Eq','l3VPN7pPOPfjrh0','q2reCM4','zK5er3i','m3WWFdr8mNW','ns4WicHmAw4','zM0VDM9Kyxa','5PYQ6ycA6l+h77YA5PEG5Rov6i635B6x','zxHLyW','BM93','uMfUz2u','zwH2yva','v1v4AKm','y2zYzwuTCgW','sfLKEuO','rLbprvy','mteWmJq4CuvPqK5k','A2v5CW','mti4AW','zw5gDve','r1jmu0q','wMLTrK4','Bwf4','q2vlDgG','l+EuTEwpSc/MNiNLO7dKUABPN7m','mZK0nK5drhrRzG','s2nlBMC','EgLXzwC','uvvAqNi','s1jmC1q','B2LKideWoYa','r0jRz24','zMvY','z2v0','tLz1Aey','z2v0rgf0zq','vev0Dwe','6i2u5P6DrK3VVjRML6dMS5xNOA4','s094sMm','txPcwwS','6i2u5P6D6z+Z6Akria','ywDkzMi','ve9swwS','u00TrZK3mey','nY4ZnIaOs0G','zgf0yq','C2vHCMnO','tw96AwXSys8','m3WXFdr8mNW','DwDPBNmVBwe','ntm3lJm2','zw50BuS','mNWWFdz8nxW','C0Tgz20','6i2u5P6DrK3MJQxLJ6pPLjNOR68','Ahr0Chm6lY8','5PYQ6ycA6l+h77YA6l+u5zUE6Aoo5O6N','Bg93','ntu5mJi4Du1ADMDR','uMHTCve','Aw4VCgX1z2K','As5MBq','q2vrwwO','6i2u5P6DrK0','yxj0Axn0sxq','y3zfr0q','6zo+5O6L77Ym5AAcigH0Da','DxG7iefUzhi','uhnJC3O','DhrTELe','s1vuBu0','sLDtBNC','AM9PBG','EMLstwO','wfjIEuu','DefyCNu','C2XPy2u','zgqTndnIyta','EgPAqw0','CMvWBgfJzq','6z2E6z+Z6Akr','DM9Py2vjBMy','y0L3B2G','DxnLCKLK','6i2u5P6DrK3MJQxLJ6pLVilLUlG','EM9nu1O','wMTcBue','yxrH','B2jQzwn0','yxjqEKW','yxj0D29YAW','l3nLyxjJAc8','twnAu28','5PsV5OYb57QV6z+Z6AkrsutVViG','yMfUza','sfruuca0mdm','A2jWCYdOTOxLH7OG','zhDOshq','ze9TBNK','Dg9tDhjPBMC','t1Huvgm','mta2nta0yvnkqwH4','zsbhzwnRBYK','y29Kzq','CgX1z2LUlNy','5PYQ6ycA6l+h77YA56cb546hia','B0ThAva','B2zbuKm','zMv0y2HLCW','lJeWlJa','x2HKlM1WmW','Du9KtfG','Dwj1C2vYy28','mwe5ltnKyMi','DhjPBq','tgvUz3rO','5PcC57sI6i2u5P6DrK3MKQ3LRQi','rMrWCeq','jMTLExDVCMq','5PYQ6ycA6l+h77YA6A2u5PwW5lIn56YM','As5MBs8','qu5jvxG','q29UDgvUDc0','z2fAwgq','D3D3lMXPEMG','Aw1Hz2vvCMW','DM9Py2u/zgu','EfjlrMm','CgXcuM0','BMfTzq','Dg9WDLK','zwfY','C3rHBMrHCMq','5PYQ55+L5lI75PkT','BMzVlW','y29UDgvUDc0','5AsX6lsL77YAsfruuca','6zsz6k+V5PAh5lU2','Bs9OzwjPANu','77Yivue9','zKvdENO','zgPlzKu','A2jWCYNVViZNLPhKVlW','BMDLl211C2K','BxvZAwnjDgu','56cu5y+rmUwpTW','5A6A5PkT5Ps+5zYW5z2a77Yi5PEGia','kE+8MMnVzgu9','yLbdA3i','EvbYB3bLCNq','5BEY5lIl5P6277Yj','vhfHDMS','AduTyJzLzJK','BxnN','BxvZAwm','z2v0vgLTzq','mxWZFdq','zNzkrgC','x2nVDMvY','A0DxvKu','ms4WlJiUANm','C3rHDhvZ','DerZDeW','6zw/5PwW5A2x77Yj','BM8TC3rVCMu','DM9Py2vqBge','DhjHy2TvCMW','swrZBhi','AgvHzgvYCW','r1L4tu4','yuXIrve','yxHPB3m','sutVViK','wwXoqva','zM0V','x3nKlM00yq','5PEG5Rov6k+g5yIR55Qe6i2u5P6DrG','CMvJzwLWDeq','BwfW','A2v5D29Yza','t0PmD1y','rLjivxm','Chm6lY93D3C','6i2u5P6DrK3KUlRMKQ3LRQiV','ve1mlcbSAwS','x2HKvxjS','mtuWrvn3C2fy','y2fSBa','ifnHzMfYAs8','zg9Uzq','A3jmAxa','6i2u5P6DrK3LJ5BPK77MJQlMTyS','BNmVBgL6AgK','BNrLBNqUy28','ugLcBeq','r1DmEfe','5PAh5lU25Oc76zw/','zuPdshq','ienOCM9Tzs8'];_0xdb78=function(){return _0x50ad86;};return _0xdb78();}function normalizeQuality(_0x255987){function _0x2748ba(_0x5d5464,_0x411369){return _0x455c4e(_0x5d5464- -0x154,_0x411369);}function _0x57e39b(_0x112508,_0x12252a){return _0x455c4e(_0x12252a- -0x146,_0x112508);}var _0x492b44={'ZkBmA':function(_0x39e4a2,_0x4df6b7){return _0x39e4a2(_0x4df6b7);},'GWLxQ':function(_0x2b6d11,_0x222898){return _0x2b6d11===_0x222898;},'WUxjC':_0x2748ba(0x9e,0xb2),'AGwXz':_0x57e39b(-0x49,0x25)},_0x544a11=_0x492b44[_0x2748ba(0x70,-0x2a)](String,_0x255987||'');return _0x492b44[_0x57e39b(0x7c,0xeb)](_0x492b44[_0x2748ba(0x26,0x78)],_0x544a11)||_0x57e39b(0xfd,0x61)===_0x544a11||_0x492b44[_0x2748ba(0xfd,0x63)]===_0x544a11?'sd':'hd';}function deriveUrls(_0x1692cb,_0x3b83af,_0xf4ffa){var _0x399046={'HtyyB':function(_0x15219a,_0x579a89){return _0x15219a(_0x579a89);},'YlNAP':function(_0xd46141,_0x244e7d){return _0xd46141+_0x244e7d;},'CeQYj':function(_0x4b50e2,_0x5ebf00){return _0x4b50e2+_0x5ebf00;},'ehvaP':function(_0x2c41ef,_0x4dc948){return _0x2c41ef+_0x4dc948;},'HYdyJ':function(_0xfbb409,_0x347382){return _0xfbb409+_0x347382;},'entmK':_0x20f532(0x7d,0xd9),'FyuEg':_0x4ae4b4(0x284,0x26e),'vLtWS':_0x4ae4b4(0x2c5,0x239)};function _0x4ae4b4(_0x5d865e,_0x2a2cd7){return _0x48a74a(_0x5d865e-0x30e,_0x2a2cd7);}function _0x20f532(_0x11fbb0,_0x18114a){return _0x48a74a(_0x18114a-0xf1,_0x11fbb0);}var _0x240f4d='',_0x187b1a=/_hd\.mp3$/[_0x4ae4b4(0x21e,0x293)](_0x399046[_0x20f532(0x13a,0xc7)](str,_0x3b83af));if(_0x3b83af&&_0x187b1a&&(_0x240f4d=_0x3b83af),!_0x240f4d){var _0x2b4570=/\/(\d{4})\/(\d{2})\/(\d{2})\//[_0x4ae4b4(0x21e,0x26c)](str(_0xf4ffa));if(!_0x2b4570)return null;_0x240f4d=_0x399046[_0x4ae4b4(0x2c3,0x2eb)](_0x399046[_0x4ae4b4(0x254,0x24c)](_0x399046[_0x4ae4b4(0x221,0x2a6)](_0x399046[_0x20f532(0x10b,0xa6)](_0x399046[_0x20f532(0x6,0x4)](_0x399046[_0x4ae4b4(0x224,0x20a)](CDN_BASE+_0x399046[_0x4ae4b4(0x249,0x2c2)],_0x2b4570[0x1]),'/')+_0x2b4570[0x2],'/'),_0x2b4570[0x3])+'/',_0x1692cb),_0x399046[_0x20f532(0xcb,0x104)]);}var _0x2be722=_0x240f4d[_0x20f532(0x5b,0x48)](_0x399046[_0x4ae4b4(0x321,0x32f)],_0x399046[_0x20f532(-0x4a,-0x36)]);return{'hd':_0x240f4d,'sd':_0x2be722};}async function probeMedia(_0x636347,_0x26a7d1,_0x106ada){var _0x4ef4f1={'tNxgr':function(_0x13b84f,_0x3eca1e){return _0x13b84f<_0x3eca1e;},'kGWVE':function(_0x1bec20,_0x241745){return _0x1bec20+_0x241745;},'KcKng':_0x1e6bb3(0x4f5,0x569)+_0x1e6bb3(0x54b,0x560),'KUTmM':_0x1e6bb3(0x543,0x531)+_0x5c0a25(-0x262,-0x241),'ZUkfP':function(_0xb75480,_0x2e6e6c){return _0xb75480===_0x2e6e6c;},'VQRjE':function(_0x26929c,_0x45d789){return _0x26929c-_0x45d789;},'ltyyz':function(_0x487621,_0x568332){return _0x487621<_0x568332;},'dltTL':function(_0x1f37b1,_0x29ff0b){return _0x1f37b1+_0x29ff0b;},'pJmuX':_0x1e6bb3(0x58f,0x54b)+_0x5c0a25(-0x180,-0x21f)+'短(','agJfb':_0x5c0a25(-0x198,-0x190)+_0x5c0a25(-0x24a,-0x2cc)+_0x5c0a25(-0x1b5,-0x187)+_0x1e6bb3(0x419,0x4b1),'ijKBG':function(_0x5cd937,_0x2bf816){return _0x5cd937===_0x2bf816;},'KRLsT':function(_0x292fd7,_0x54742b){return _0x292fd7&_0x54742b;},'krLip':function(_0x296bab,_0x24a5fa){return _0x296bab===_0x24a5fa;},'fECzz':function(_0xd3083a,_0x4f6ca6){return _0xd3083a+_0x4f6ca6;},'gMxwO':function(_0x29551a,_0x31917e){return _0x29551a+_0x31917e;},'TORYk':_0x1e6bb3(0x581,0x4e8)+_0x1e6bb3(0x584,0x548),'anzri':function(_0x541575,_0x2c48b6,_0x2c233d){return _0x541575(_0x2c48b6,_0x2c233d);},'tDstL':_0x1e6bb3(0x54b,0x4e8)+_0x1e6bb3(0x4eb,0x44e),'xRKFc':_0x5c0a25(-0x198,-0x203)+_0x5c0a25(-0x27b,-0x20f)+_0x1e6bb3(0x4da,0x525),'KOxJc':function(_0x177bf2,_0x1d7a7a){return _0x177bf2(_0x1d7a7a);},'JWSnw':function(_0x15f9b9,_0x5298a0){return _0x15f9b9>_0x5298a0;},'QUZBr':function(_0x3e894c,_0x401b11){return _0x3e894c/_0x401b11;},'sKFgm':function(_0x56bef7,_0x5c9276){return _0x56bef7*_0x5c9276;},'GRLSD':_0x5c0a25(-0x198,-0x12d)+_0x5c0a25(-0x219,-0x18b),'FhJzo':_0x5c0a25(-0x222,-0x290),'CdDrn':_0x1e6bb3(0x562,0x56b),'ukUUF':function(_0x155595,_0x4f3ff9){return _0x155595/_0x4f3ff9;},'cvEGD':_0x1e6bb3(0x573,0x4ef)+_0x1e6bb3(0x482,0x4ea)};for(var _0x5cd9bc=null,_0x51f018='',_0x1c9a54='',_0x3d15ad=0x0;_0x4ef4f1[_0x1e6bb3(0x4b2,0x439)](_0x3d15ad,CDN_UA_POOL[_0x1e6bb3(0x4a1,0x44e)]);_0x3d15ad++){var _0x95bd68=_0x4ef4f1[_0x1e6bb3(0x5a1,0x500)](cdnUaIdx,_0x3d15ad)%CDN_UA_POOL[_0x1e6bb3(0x473,0x44e)],_0x32eeac=CDN_UA_POOL[_0x95bd68];try{_0x5cd9bc=await axios[_0x5c0a25(-0x261,-0x292)](_0x636347,{'timeout':PROBE_TIMEOUT,'headers':{'User-Agent':_0x32eeac,'Range':_0x4ef4f1[_0x5c0a25(-0x268,-0x253)]},'responseType':_0x4ef4f1[_0x5c0a25(-0x23c,-0x241)],'validateStatus':function(){return!0x0;}});}catch(_0x271ab5){_0x1c9a54=str(_0x271ab5&&_0x271ab5[_0x5c0a25(-0x1a0,-0x140)]||_0x271ab5),_0x5cd9bc=null;continue;}if(!(_0x4ef4f1[_0x1e6bb3(0x43b,0x43f)](0x193,_0x5cd9bc[_0x5c0a25(-0x1e1,-0x1d4)])&&_0x3d15ad<_0x4ef4f1[_0x1e6bb3(0x54b,0x550)](CDN_UA_POOL[_0x1e6bb3(0x474,0x44e)],0x1))){_0x51f018=_0x32eeac,cdnUaIdx=_0x95bd68;break;}_0x1c9a54=_0x5c0a25(-0x223,-0x2bf)+_0x5c0a25(-0x1f7,-0x212)+_0x32eeac+'）';}if(!_0x5cd9bc)throw new Error(_0x1e6bb3(0x556,0x520)+_0x5c0a25(-0x184,-0x1d4)+_0x1c9a54[_0x1e6bb3(0x50e,0x4ad)](0x0,0x78));var _0x18de21=_0x5cd9bc[_0x1e6bb3(0x596,0x502)];if(0xc8!==_0x18de21&&0xce!==_0x18de21)throw new Error(_0x5c0a25(-0x1c3,-0x182)+_0x5c0a25(-0x1fa,-0x1c2)+_0x18de21+(_0x1c9a54?'（曾'+_0x1c9a54[_0x1e6bb3(0x47b,0x4ad)](0x0,0x3c)+'）':''));_0x51f018||(_0x51f018=UA_OKHTTP);var _0x5852df=_0x5cd9bc[_0x1e6bb3(0x59b,0x509)]||{},_0x183136=new Uint8Array(_0x5cd9bc[_0x5c0a25(-0x255,-0x22a)]||[]);if(_0x4ef4f1[_0x5c0a25(-0x1b6,-0x1cb)](_0x183136[_0x5c0a25(-0x295,-0x31a)],0x8))throw new Error(_0x4ef4f1[_0x5c0a25(-0x18b,-0x125)](_0x4ef4f1[_0x5c0a25(-0x18b,-0xf4)](_0x4ef4f1[_0x1e6bb3(0x3ee,0x450)],_0x183136[_0x1e6bb3(0x40a,0x44e)]),'B)'));if(0x3c===_0x183136[0x0]&&0x68===_0x183136[0x1])throw new Error(_0x4ef4f1[_0x5c0a25(-0x259,-0x1f9)]);if(!('hd'===_0x26a7d1?0x49===_0x183136[0x0]&&0x44===_0x183136[0x1]&&0x33===_0x183136[0x2]||_0x4ef4f1[_0x5c0a25(-0x291,-0x29a)](0xff,_0x183136[0x0])&&!_0x4ef4f1[_0x5c0a25(-0x265,-0x1f6)](0xe0,~_0x183136[0x1]):_0x4ef4f1[_0x5c0a25(-0x1c4,-0x156)](0x66,_0x183136[0x4])&&_0x4ef4f1[_0x1e6bb3(0x4d8,0x43f)](0x74,_0x183136[0x5])&&0x79===_0x183136[0x6]&&0x70===_0x183136[0x7]))throw new Error(_0x4ef4f1[_0x5c0a25(-0x1f6,-0x1ed)](_0x4ef4f1[_0x1e6bb3(0x3ca,0x442)](_0x5c0a25(-0x198,-0x1ae)+_0x5c0a25(-0x20b,-0x202)+'('+_0x26a7d1,'\x20'),Array[_0x5c0a25(-0x18a,-0x205)+'e'][_0x5c0a25(-0x236,-0x1a9)][_0x1e6bb3(0x516,0x51c)](_0x183136,0x0,0x8)[_0x5c0a25(-0x1d0,-0x20f)](function(_0x4e9675){function _0x2f41aa(_0x5df7bb,_0x4ce323){return _0x1e6bb3(_0x5df7bb,_0x4ce323- -0x5fc);}function _0x58384d(_0x396ee9,_0x22f9eb){return _0x1e6bb3(_0x22f9eb,_0x396ee9- -0x3);}return('0'+_0x4e9675[_0x2f41aa(-0x19b,-0x138)](0x10))[_0x58384d(0x4aa,0x519)](-0x2);})[_0x1e6bb3(0x4f8,0x4a9)]('\x20'))+')');var _0x54a63c=0x0,_0x318543=str(_0x5852df[_0x4ef4f1[_0x5c0a25(-0x258,-0x28b)]]||_0x5852df[_0x5c0a25(-0x208,-0x215)+_0x1e6bb3(0x40a,0x46b)]||''),_0x363312=/\/(\d+)\s*$/[_0x1e6bb3(0x421,0x469)](_0x318543);function _0x1e6bb3(_0x5c013c,_0x5cf391){return _0x48a74a(_0x5cf391-0x559,_0x5c013c);}if(_0x363312&&(_0x54a63c=_0x4ef4f1[_0x1e6bb3(0x4b0,0x547)](parseInt,_0x363312[0x1],0xa)||0x0),_0x54a63c||(_0x54a63c=_0x4ef4f1[_0x5c0a25(-0x19c,-0x11d)](parseInt,str(_0x5852df[_0x4ef4f1[_0x1e6bb3(0x543,0x503)]]||_0x5852df[_0x5c0a25(-0x208,-0x298)+_0x5c0a25(-0x20f,-0x17a)]||''),0xa)||0x0),!_0x54a63c)throw new Error(_0x4ef4f1[_0x5c0a25(-0x203,-0x2a1)]);var _0x313017=_0x4ef4f1[_0x1e6bb3(0x49b,0x487)](Number,_0x106ada)||0x0;if(_0x4ef4f1[_0x1e6bb3(0x49a,0x4a8)](_0x313017,0x0)){var _0x31453f=_0x4ef4f1[_0x5c0a25(-0x266,-0x292)](_0x4ef4f1[_0x1e6bb3(0x46f,0x496)](0x8,_0x54a63c),_0x313017),_0x14cdd3=BITRATE_RANGE[_0x26a7d1];if(_0x4ef4f1[_0x5c0a25(-0x1b6,-0x1e0)](_0x31453f,_0x14cdd3[0x0])||_0x31453f>_0x14cdd3[0x1])throw new Error(_0x4ef4f1[_0x1e6bb3(0x4b8,0x558)](_0x4ef4f1[_0x5c0a25(-0x1e3,-0x25a)](_0x4ef4f1[_0x1e6bb3(0x4c1,0x500)](_0x4ef4f1[_0x5c0a25(-0x26e,-0x2f9)]+Math[_0x5c0a25(-0x29d,-0x1fc)](_0x31453f/0x3e8)+_0x4ef4f1[_0x5c0a25(-0x1a1,-0x1f8)]+_0x26a7d1,_0x4ef4f1[_0x5c0a25(-0x280,-0x26e)]),Math[_0x1e6bb3(0x4ca,0x446)](_0x4ef4f1[_0x1e6bb3(0x5df,0x546)](_0x14cdd3[0x0],0x3e8)))+'~'+Math[_0x5c0a25(-0x29d,-0x262)](_0x14cdd3[0x1]/0x3e8),_0x4ef4f1[_0x1e6bb3(0x493,0x4a2)]));}function _0x5c0a25(_0x162381,_0x32429b){return _0x48a74a(_0x162381- -0x18a,_0x32429b);}return{'total':_0x54a63c,'ua':_0x51f018};}async function resolveSource(_0x33fca2,_0x2c2c1f){function _0x29a9f2(_0x2cc982,_0x42581e){return _0x455c4e(_0x42581e-0x386,_0x2cc982);}function _0x1b6623(_0x9e6be3,_0x1f42d6){return _0x455c4e(_0x9e6be3-0x204,_0x1f42d6);}var _0x1af528={'MzBYk':_0x1b6623(0x3a6,0x372)+_0x29a9f2(0x622,0x590),'OdaSd':function(_0x3bc1c1,_0x21549f){return _0x3bc1c1(_0x21549f);},'hVBtX':function(_0x410eac,_0x19fb53){return _0x410eac(_0x19fb53);},'dOmny':function(_0x5c68b6,_0x5dd244){return _0x5c68b6===_0x5dd244;},'eJCHt':_0x1b6623(0x36f,0x3c9),'bxZMo':_0x29a9f2(0x49a,0x506),'GYxMN':function(_0x56cc5f,_0x412390,_0x1fb36d,_0x3bf816){return _0x56cc5f(_0x412390,_0x1fb36d,_0x3bf816);},'ziRMj':function(_0x54086a,_0x22a53a){return _0x54086a+_0x22a53a;},'lBbVR':function(_0x21c9cc){return _0x21c9cc();},'EayZH':function(_0x3493ab,_0x227a72,_0x1e12f5){return _0x3493ab(_0x227a72,_0x1e12f5);},'CwXia':function(_0x3dfeec,_0x341d23){return _0x3dfeec(_0x341d23);}},_0x4491e9=_0x1af528[_0x1b6623(0x399,0x3bf)][_0x29a9f2(0x4cb,0x4d1)]('|'),_0x31ee44=0x0;while(!![]){switch(_0x4491e9[_0x31ee44++]){case'0':var _0x1ed762=_0x1af528[_0x29a9f2(0x4a7,0x4e2)](normalizeQuality,_0x2c2c1f),_0x10c9a5=_0x1af528[_0x1b6623(0x362,0x3ce)](str,_0x33fca2['id']),_0x52675c=str(_0x33fca2[_0x1b6623(0x42b,0x472)]||''),_0x4a1522=str(_0x33fca2[_0x29a9f2(0x51d,0x592)]||_0x33fca2[_0x1b6623(0x3cc,0x43f)]||'');continue;case'1':if(!_0x2d1f68)throw new Error(_0x1b6623(0x397,0x316)+_0x29a9f2(0x5d3,0x586)+_0x29a9f2(0x506,0x59a)+_0x29a9f2(0x4c4,0x4c9)+'段）');continue;case'2':if(!_0x33fca2||!_0x33fca2['id'])throw new Error(_0x1b6623(0x46b,0x40f)+_0x29a9f2(0x50c,0x584)+'m');continue;case'3':var _0x5eac95='sd'===_0x1ed762?_0x2d1f68['sd']:_0x2d1f68['hd'];continue;case'4':return{'url':_0x5eac95,'headers':{'User-Agent':(await probeMedia(_0x5eac95,_0x1ed762,_0x33fca2[_0x29a9f2(0x4e5,0x4e7)]))['ua']||UA_OKHTTP},'actualQuality':_0x1af528[_0x1b6623(0x3d4,0x3d4)]('sd',_0x1ed762)?_0x1af528[_0x29a9f2(0x587,0x5b9)]:_0x1af528[_0x29a9f2(0x552,0x4d6)]};case'5':var _0x2d1f68=_0x1af528[_0x29a9f2(0x5e6,0x59d)](deriveUrls,_0x10c9a5,_0x52675c,_0x4a1522);continue;case'6':if(!_0x52675c){var _0x1def70=await axios[_0x1b6623(0x393,0x406)](_0x1af528[_0x1b6623(0x3bb,0x3b3)](API_BASE+(_0x29a9f2(0x4a9,0x4c1)+_0x1b6623(0x3f8,0x412)),encodeURIComponent(_0x10c9a5)),{'timeout':SOURCE_TIMEOUT,'headers':_0x1af528[_0x29a9f2(0x642,0x5f0)](apiHeaders)});_0x1af528[_0x1b6623(0x443,0x491)](assertApiOk,_0x1def70,_0x29a9f2(0x583,0x5c9)+'fo');var _0x197082=_0x1def70[_0x29a9f2(0x5a9,0x521)][_0x1b6623(0x39f,0x405)]&&_0x1def70[_0x29a9f2(0x55b,0x521)][_0x29a9f2(0x52c,0x521)][_0x29a9f2(0x55e,0x5d1)+'e']||{},_0x50c71b=_0x197082[_0x29a9f2(0x5e0,0x545)+'o']||{};_0x52675c=_0x1af528[_0x1b6623(0x46f,0x49a)](str,(_0x197082[_0x1b6623(0x417,0x3e0)+_0x1b6623(0x407,0x42a)+'y']||{})[_0x1b6623(0x418,0x398)]||''),_0x4a1522=_0x1af528[_0x1b6623(0x362,0x3e7)](str,_0x50c71b[_0x1b6623(0x3ef,0x404)]||'')||_0x4a1522;}continue;}break;}}async function fetchVoiceInfo(_0x344c97){function _0x35b23b(_0x1c087f,_0x65862f){return _0x48a74a(_0x65862f- -0x49,_0x1c087f);}function _0x1aaf77(_0x2710a2,_0x4da94d){return _0x48a74a(_0x2710a2- -0xd5,_0x4da94d);}var _0x1b49e7={'arPzL':_0x35b23b(-0xec,-0x174)+_0x35b23b(-0xf3,-0xbb),'Pscsz':function(_0x44546a,_0x23242e){return _0x44546a(_0x23242e);},'GBkgn':function(_0x368a9e){return _0x368a9e();},'ZhLws':_0x1aaf77(-0xf8,-0xa3)+'fo'},_0x27716c=await axios[_0x35b23b(-0xee,-0x120)](API_BASE+_0x1b49e7[_0x35b23b(-0xea,-0xe8)]+_0x1b49e7[_0x35b23b(-0x124,-0xfd)](encodeURIComponent,_0x344c97),{'timeout':SOURCE_TIMEOUT,'headers':_0x1b49e7[_0x35b23b(-0x16e,-0x122)](apiHeaders)});assertApiOk(_0x27716c,_0x1b49e7[_0x35b23b(-0x151,-0x14a)]);var _0x493997=_0x27716c[_0x35b23b(-0xb0,-0x114)][_0x1aaf77(-0x1a0,-0x214)]&&_0x27716c[_0x1aaf77(-0x1a0,-0x134)][_0x35b23b(-0x1ab,-0x114)][_0x35b23b(-0x15,-0x64)+'e']||{},_0x48181d=_0x493997[_0x1aaf77(-0x17c,-0xfc)+'o']||{},_0x2be235=_0x493997[_0x1aaf77(-0x203,-0x1d6)]||{},_0x18f178=_0x493997[_0x1aaf77(-0x128,-0xd8)+_0x35b23b(-0xa4,-0xac)+'y']||{};return{'id':str(_0x48181d[_0x1aaf77(-0x1fd,-0x281)]||_0x344c97),'title':_0x1b49e7[_0x1aaf77(-0x189,-0x1fe)](str,_0x48181d[_0x1aaf77(-0x14c,-0x197)])||_0x1aaf77(-0x1a5,-0x14e)+_0x344c97,'artist':str(_0x2be235[_0x35b23b(-0xcd,-0xc0)])||_0x35b23b(-0xad,-0xbc),'album':str(_0x48181d[_0x1aaf77(-0x1e1,-0x278)+'e']||_0x48181d[_0x1aaf77(-0x1fb,-0x286)+'e']||''),'artwork':_0x1b49e7[_0x35b23b(-0x14e,-0xfd)](str,_0x48181d[_0x35b23b(-0xed,-0xc4)]||''),'duration':Number(_0x48181d[_0x35b23b(-0x1ee,-0x14e)])||0x0,'date':_0x1b49e7[_0x1aaf77(-0x189,-0x1af)](formatTs,_0x48181d[_0x1aaf77(-0x1e3,-0x260)+'me']),'_hdUrl':str(_0x18f178[_0x35b23b(-0xa,-0x9b)]||''),'_uid':_0x1b49e7[_0x35b23b(-0x5c,-0xfd)](str,_0x2be235[_0x1aaf77(-0x17a,-0x12f)]||_0x2be235[_0x1aaf77(-0x16f,-0x1fd)]||''),'_band':str(_0x2be235[_0x1aaf77(-0x16f,-0x1ae)]||''),'_cover':_0x1b49e7[_0x35b23b(-0x117,-0xfd)](str,_0x48181d[_0x1aaf77(-0x150,-0x1cd)]||'')};}function extractVoiceId(_0x8f4450){function _0x3e4c8b(_0x2b70a5,_0x4da27b){return _0x455c4e(_0x2b70a5- -0x292,_0x4da27b);}var _0x29f681=str(_0x8f4450)[_0x3e4c8b(-0xb2,-0xc1)]();if(!_0x29f681)return'';var _0x5a4290=/lizhi\.fm\/(?:[\w.\-]+\/)?(\d{10,})(?:[/?#]|\s|$)/[_0x20d6f4(0x14a,0x116)](_0x29f681);function _0x20d6f4(_0x856f15,_0x250321){return _0x455c4e(_0x856f15- -0x2c,_0x250321);}return _0x5a4290?_0x5a4290[0x1]:/^\d{10,}$/[_0x3e4c8b(-0x128,-0xa3)](_0x29f681)?_0x29f681:'';}function _0x48a74a(_0x1cd99f,_0x190df0){return _0x18d0(_0x1cd99f- -0x208,_0x190df0);}var plugin={'srcUrl':_0x455c4e(0x1a5,0x15e)+_0x48a74a(-0x103,-0x17d)+_0x455c4e(0x1de,0x15e)+_0x455c4e(0x22f,0x207)+_0x48a74a(-0x6e,-0xa2)+_0x48a74a(-0x69,-0x109)+_0x455c4e(0x17b,0x1b8)+_0x455c4e(0x19f,0x1c9)+_0x455c4e(0x1aa,0x1ab)+_0x455c4e(0x22e,0x24b)+_0x455c4e(0x245,0x1c2)+_0x48a74a(-0x90,-0xfc)+_0x48a74a(-0x58,-0x3d),'name':_0x48a74a(-0xb9,-0xfd),'platform':_0x455c4e(0x241,0x26e),'version':_0x48a74a(0xb,0x4c),'author':_0x48a74a(-0x67,-0x5c),'description':_0x455c4e(0x238,0x23c)+_0x48a74a(-0xfe,-0x17d),'primaryKey':['id'],'supportedSearchType':[_0x455c4e(0x208,0x1f8)],'supportedQualities':[_0x48a74a(-0xfb,-0x13f),_0x48a74a(-0xe6,-0xc1)],'cacheControl':_0x455c4e(0x212,0x291),'hints':{'search':[_0x455c4e(0x1e2,0x211)+_0x48a74a(-0xe0,-0xdb)+'频'],'importMusicItem':[_0x48a74a(-0x10,0x21)+_0x48a74a(-0xb6,-0xb5)+_0x48a74a(-0x42,0x24)+_0x48a74a(-0x10f,-0x182)+_0x48a74a(-0x1d,-0x90)+_0x48a74a(-0xf7,-0x94),_0x48a74a(-0x9b,-0xe6)+_0x455c4e(0x211,0x174)]},async 'search'(_0x407b4f,_0x79773f,_0x230c5a){function _0x44872b(_0x537419,_0xb17d37){return _0x455c4e(_0xb17d37-0x2,_0x537419);}function _0x1d7d4e(_0x49b5ec,_0x1bfefa){return _0x455c4e(_0x1bfefa-0x247,_0x49b5ec);}var _0xff1ac0={'bPCkr':_0x1d7d4e(0x47b,0x3e5)+'0','tAXru':_0x1d7d4e(0x41c,0x40d),'imNVg':function(_0x28300f,_0x3e3ec7){return _0x28300f(_0x3e3ec7);},'UMZnV':function(_0x282c43,_0x10baaa){return _0x282c43(_0x10baaa);},'FRHUs':function(_0x3b7e11,_0x2d4eec){return _0x3b7e11*_0x2d4eec;},'iZfAb':function(_0x17dff4,_0x5482eb){return _0x17dff4!==_0x5482eb;},'gaZXd':_0x44872b(0x190,0x20a)},_0x2ed280=_0xff1ac0[_0x44872b(0x24d,0x204)][_0x1d7d4e(0x416,0x392)]('|'),_0x41121e=0x0;while(!![]){switch(_0x2ed280[_0x41121e++]){case'0':return{'isEnd':0x0===_0xa48b1c[_0x1d7d4e(0x37a,0x3a2)]||_0x195d8c[_0x1d7d4e(0x40a,0x472)]&&_0x18687e+_0xa48b1c[_0x44872b(0x13b,0x15d)]>=_0x195d8c[_0x1d7d4e(0x3d3,0x38c)][_0x44872b(0x117,0x15d)],'data':_0xa48b1c};case'1':var _0x2bcf81=_0x407b4f&&_0xff1ac0[_0x44872b(0x238,0x1bb)]==typeof _0x407b4f?String(_0x407b4f[_0x1d7d4e(0x47c,0x468)]||'')[_0x44872b(0x22c,0x1e2)]():_0xff1ac0[_0x1d7d4e(0x42b,0x4ba)](String,_0x407b4f||'')[_0x1d7d4e(0x3a1,0x427)]();continue;case'2':var _0x276a38=Math[_0x1d7d4e(0x467,0x3cb)](0x1,_0xff1ac0[_0x44872b(0x271,0x244)](Number,_0x79773f)||0x1),_0x195d8c=await ensureBuffer(_0x2bcf81,_0xff1ac0[_0x1d7d4e(0x472,0x46a)](_0x276a38,SEARCH_PAGE_SIZE)),_0x18687e=_0xff1ac0[_0x44872b(0x224,0x225)](_0x276a38-0x1,SEARCH_PAGE_SIZE),_0xa48b1c=_0x195d8c[_0x44872b(0xbb,0x147)][_0x44872b(0x1bf,0x1bc)](_0x18687e,_0x18687e+SEARCH_PAGE_SIZE);continue;case'3':if(_0xff1ac0[_0x1d7d4e(0x470,0x4a6)](_0xff1ac0[_0x44872b(0x1ac,0x1eb)],_0x230c5a))return{'isEnd':!0x0,'data':[]};continue;case'4':if(!_0x2bcf81)return{'isEnd':!0x0,'data':[]};continue;}break;}},async 'getMediaSource'(_0x14041a,_0x497291){var _0x419a98={'plBRm':function(_0x31d9b7,_0x2d2c76,_0x38da7e){return _0x31d9b7(_0x2d2c76,_0x38da7e);}};function _0x5e60ef(_0x4dae4f,_0x2f0665){return _0x48a74a(_0x2f0665-0x109,_0x4dae4f);}function _0x1c00d3(_0x44866e,_0x297b8f){return _0x48a74a(_0x44866e-0x404,_0x297b8f);}var _0x2e6eb8=await _0x419a98[_0x5e60ef(0x8f,0x91)](resolveSource,_0x14041a,_0x497291);return _0x2e6eb8[_0x5e60ef(-0x4b,0x11)]=_0x2e6eb8[_0x1c00d3(0x2fe,0x2b6)+_0x5e60ef(0x7c,0x10)],_0x2e6eb8;},async 'getMusicInfo'(_0x164d48){function _0xa73cf6(_0x2480ee,_0x5e15e9){return _0x455c4e(_0x5e15e9-0x231,_0x2480ee);}var _0x46c120={'xjZAm':_0x55406d(0x41f,0x4b9)+_0x55406d(0x42e,0x450)+'m'};function _0x55406d(_0x50dfc6,_0xeca743){return _0x455c4e(_0xeca743-0x252,_0x50dfc6);}if(!_0x164d48||!_0x164d48['id'])throw new Error(_0x46c120[_0x55406d(0x42a,0x40e)]);return fetchVoiceInfo(_0x164d48['id']);},async 'getLyric'(_0x7ed297){function _0x3d1466(_0x1e1626,_0x76e42b){return _0x455c4e(_0x76e42b-0x156,_0x1e1626);}function _0x16b301(_0x537511,_0x4901ef){return _0x455c4e(_0x537511- -0x42f,_0x4901ef);}throw new Error(_0x3d1466(0x3e8,0x37b)+_0x16b301(-0x1ba,-0x156)+_0x16b301(-0x1cd,-0x1ce));},async 'getArtistWorks'(_0x1f109e,_0x10b4d2,_0x4c0d1e){function _0x26dc1e(_0x247312,_0x4cf38e){return _0x455c4e(_0x4cf38e- -0x1a0,_0x247312);}function _0x180a2e(_0xb00d94,_0x124fa0){return _0x455c4e(_0x124fa0- -0x235,_0xb00d94);}var _0x12777c={'TEtua':function(_0x32b971,_0x3e1b8d){return _0x32b971+_0x3e1b8d;},'zrReY':function(_0x4c00dd,_0x267329){return _0x4c00dd(_0x267329);},'djKfE':function(_0x914035){return _0x914035();},'uOdLX':function(_0x509ded,_0x580084,_0x27c458){return _0x509ded(_0x580084,_0x27c458);},'RhmqQ':_0x26dc1e(0x31,-0x3c)},_0x5552ad=(_0x26dc1e(-0xa7,-0x2e)+'1')[_0x180a2e(-0x153,-0xea)]('|'),_0x3744e2=0x0;while(!![]){switch(_0x5552ad[_0x3744e2++]){case'0':var _0x5f39ca=str(_0x1f109e[_0x26dc1e(0x2e,-0x59)]||_0x1f109e['id']),_0x105467=Math[_0x180a2e(-0xe9,-0xb1)](0x1,Number(_0x10b4d2)||0x1),_0x4a4d4d=await axios[_0x26dc1e(-0x58,-0x11)](_0x12777c[_0x26dc1e(0x36,-0xe)](API_BASE+_0x180a2e(-0x2a,0x15),_0x12777c[_0x180a2e(-0x81,-0xe8)](encodeURIComponent,_0x5f39ca)),{'params':{'pageNo':_0x105467,'pageSize':SHEET_PAGE_SIZE},'timeout':SOURCE_TIMEOUT,'headers':_0x12777c[_0x180a2e(-0x21,-0x3a)](apiHeaders)});continue;case'1':return{'isEnd':_0x3a6c09[_0x26dc1e(-0x57,-0x45)]<SHEET_PAGE_SIZE,'data':_0x30192f};case'2':var _0x3a6c09=Array[_0x26dc1e(0xc2,0xc4)](_0x4a4d4d[_0x180a2e(-0x117,-0x9a)][_0x180a2e(-0x12c,-0x9a)])?_0x4a4d4d[_0x26dc1e(-0x4c,-0x5)][_0x180a2e(-0x6d,-0x9a)]:[],_0x30192f=_0x3a6c09[_0x26dc1e(0x51,0x80)](mapVoiceItem)[_0x26dc1e(0x2e,0xcf)](function(_0x43befc){return!!_0x43befc;});continue;case'3':if(!_0x1f109e||!_0x1f109e[_0x180a2e(-0x9a,-0xee)]&&!_0x1f109e['id'])throw new Error(_0x26dc1e(0x8b,0xc7)+_0x180a2e(-0x122,-0x87)+_0x26dc1e(0x12,-0x34)+_0x180a2e(-0x5a,-0x1b));continue;case'4':_0x12777c[_0x26dc1e(-0x37,0x3d)](assertApiOk,_0x4a4d4d,_0x12777c[_0x180a2e(-0x9e,-0x8c)]);continue;}break;}},async 'importMusicItem'(_0x179d7a){var _0x3614bc={'FdppD':_0x5073b7(-0x13,0x3b)+'4','XRbyE':_0x5073b7(0x11a,0x103)+_0x590b0b(0x1f9,0x293)};function _0x590b0b(_0x2d3433,_0xd28280){return _0x455c4e(_0xd28280-0x4c,_0x2d3433);}var _0x1fb75a=_0x3614bc[_0x5073b7(0x6f,0xc8)][_0x5073b7(0x2,0x30)]('|');function _0x5073b7(_0x9a7c1d,_0x1ed833){return _0x455c4e(_0x1ed833- -0x11b,_0x9a7c1d);}var _0x2159e3=0x0;while(!![]){switch(_0x1fb75a[_0x2159e3++]){case'0':var _0x541102=await fetchVoiceInfo(_0x40c644);continue;case'1':if(!_0x40c644)throw new Error(_0x3614bc[_0x5073b7(0x48,0x9d)]);continue;case'2':if(!_0x541102[_0x5073b7(0xe4,0x10c)]&&!_0x541102[_0x590b0b(0x26f,0x258)])throw new Error(_0x590b0b(0x195,0x196)+_0x5073b7(0x5c,0x33)+_0x5073b7(0x175,0xe9));continue;case'3':var _0x40c644=extractVoiceId(_0x179d7a);continue;case'4':return _0x541102;}break;}},async 'getMusicDetailPageUrl'(_0x31a826){var _0x2d9cf6={'iJMkH':function(_0x32d3cb,_0x271ced){return _0x32d3cb(_0x271ced);},'OXTTc':function(_0x5049c1,_0x4d1c67){return _0x5049c1+_0x4d1c67;}};if(!_0x31a826||!_0x31a826['id'])return null;var _0x385fb5=_0x2d9cf6[_0x449649(0xed,0x9c)](str,_0x31a826[_0x449649(0x69,0xb4)]||'');function _0x449649(_0x423e8a,_0x7c315f){return _0x455c4e(_0x7c315f- -0x9d,_0x423e8a);}function _0x1ab949(_0x506519,_0x42ad60){return _0x455c4e(_0x42ad60-0x1ed,_0x506519);}if(!_0x385fb5)try{_0x385fb5=(await fetchVoiceInfo(_0x31a826['id']))[_0x449649(0x98,0xb4)];}catch(_0x4c94d5){_0x385fb5='';}return _0x385fb5?_0x2d9cf6[_0x1ab949(0x388,0x3bf)](_0x449649(0x10c,0x108)+_0x449649(0x1ca,0x14d)+_0x1ab949(0x3d3,0x3d3),_0x385fb5)+'/'+_0x31a826['id']:null;},'_internal':{'normalizeQuality':normalizeQuality,'deriveUrls':deriveUrls,'probeMedia':probeMedia,'extractVoiceId':extractVoiceId,'mapVoiceItem':mapVoiceItem,'fetchVoiceInfo':fetchVoiceInfo,'fetchSearchRaw':fetchSearchRaw,'ensureBuffer':ensureBuffer,'kwSessions':kwSessions,'consts':{'API_BASE':API_BASE,'CDN_BASE':CDN_BASE,'DEVICE_ID':DEVICE_ID,'SEARCH_PAGE_SIZE':SEARCH_PAGE_SIZE,'SHEET_PAGE_SIZE':SHEET_PAGE_SIZE,'UA_ANDROID':UA_ANDROID,'BITRATE_RANGE':BITRATE_RANGE}}};module[_0x455c4e(0x269,0x2cb)]=plugin;
;
  return module.exports;
})();


var __EX_CCTV = (function(){
  var module = { exports: {} };
  var exports = module.exports;
function _0x61ae9(_0x1b35ea,_0x3711f6){return _0x508a(_0x3711f6- -0x1d3,_0x1b35ea);}(function(_0x414ab6,_0x3942d8){function _0x3f260c(_0x22d830,_0x2fdd0f){return _0x508a(_0x22d830- -0x1e7,_0x2fdd0f);}var _0x4eafc9=_0x414ab6();function _0x153c19(_0x59a7a0,_0x35f2f1){return _0x508a(_0x35f2f1- -0x151,_0x59a7a0);}while(!![]){try{var _0x371c6e=-parseInt(_0x3f260c(-0x90,-0xa8))/0x1+parseInt(_0x3f260c(-0x68,-0x9d))/0x2+-parseInt(_0x3f260c(-0x1d,0x1a))/0x3*(parseInt(_0x3f260c(0x1,0xf))/0x4)+parseInt(_0x153c19(0x60,0x2f))/0x5+-parseInt(_0x153c19(0x11a,0xa0))/0x6*(parseInt(_0x3f260c(-0x79,-0xec))/0x7)+parseInt(_0x3f260c(-0xbe,-0x7a))/0x8+parseInt(_0x153c19(0x6,-0x20))/0x9*(-parseInt(_0x153c19(-0x32,0x1))/0xa);if(_0x371c6e===_0x3942d8)break;else _0x4eafc9['push'](_0x4eafc9['shift']());}catch(_0x2a2f61){_0x4eafc9['push'](_0x4eafc9['shift']());}}})(_0x4307,0x6995e);var axios=require(_0x61ae9(-0x62,-0x95)),PAGE_SIZE_SHEET=0x14,PAGE_SIZE_EPISODE=0x14,PAGE_SIZE_SEARCH=0x14,UA_MOBILE=_0x61ae9(-0x6e,-0x94)+_0x61ae9(-0x5f,-0x12)+_0x23345c(0x226,0x27e)+_0x23345c(0x235,0x226)+_0x23345c(0x1e9,0x19d)+_0x23345c(0x22d,0x1fc)+_0x23345c(0x28a,0x2e4)+_0x23345c(0x269,0x247)+_0x23345c(0x28e,0x2dd)+_0x61ae9(-0xaa,-0xa6)+_0x23345c(0x242,0x234)+_0x23345c(0x25f,0x25f)+_0x23345c(0x22c,0x292)+_0x23345c(0x26c,0x253)+_0x61ae9(0x3c,0x34)+_0x23345c(0x290,0x265)+_0x23345c(0x236,0x1ee),API_HEADERS={'User-Agent':UA_MOBILE,'Accept':_0x61ae9(-0xa1,-0x40)+_0x61ae9(-0xba,-0x50)+_0x23345c(0x29e,0x224)+_0x23345c(0x28c,0x29a)+_0x23345c(0x202,0x204)+_0x23345c(0x224,0x252),'X-Requested-With':_0x23345c(0x29a,0x2d7)+_0x61ae9(-0x62,-0x75)},CCTV_AUDIO_TIERS={'64k':{'minBw':0x0,'maxBw':0x10c8e0,'bytesPerSec':0x23fc},'128k':{'minBw':0x10c8e0,'maxBw':0x1/0x0,'bytesPerSec':0x54ec}},CCTV_KEY_TO_LABEL={'64k':_0x61ae9(-0x8c,-0x9e),'96k':_0x23345c(0x271,0x25f),'128k':_0x61ae9(-0x50,-0x1b),'192k':_0x23345c(0x271,0x2e5),'320k':_0x61ae9(0x0,-0x1b),'low':_0x23345c(0x271,0x27c),'standard':_0x61ae9(-0x7,-0x1b),'high':_0x61ae9(-0x6b,-0x1b),'exhigh':_0x61ae9(-0x6,-0x1b),'higher':_0x23345c(0x271,0x296),'hq':_0x61ae9(0x13,-0x1b),'original':_0x23345c(0x271,0x206)},CCTV_LOSSLESS_KEYS={'flac':0x1,'flac24bit':0x1,'hires':0x1,'master':0x1,'atmos':0x1,'atmos_plus':0x1,'dolby':0x1,'vinyl':0x1,'super':0x1,'sq':0x1,'zq':0x1,'lossless':0x1};function cctvLabelFor(_0x2adf12){var _0x4c47c8={'kxPWA':function(_0x1c9454,_0xf28772){return _0x1c9454==_0xf28772;},'mYNvX':_0x2e60ed(-0x2e3,-0x281),'Arcbb':function(_0x59cfc,_0x5b73d7){return _0x59cfc+_0x5b73d7;}};function _0x501dc(_0x435247,_0x374ba3){return _0x61ae9(_0x374ba3,_0x435247-0x40d);}var _0xcffb35=String(_0x4c47c8[_0x501dc(0x3c4,0x39b)](null,_0x2adf12)||''===_0x2adf12?_0x4c47c8[_0x2e60ed(-0x201,-0x1a9)]:_0x2adf12);if(CCTV_LOSSLESS_KEYS[_0xcffb35])throw new Error(_0x4c47c8[_0x501dc(0x408,0x412)](_0x501dc(0x3f7,0x3ab)+_0x2e60ed(-0x1f6,-0x1bd)+_0x2e60ed(-0x1cf,-0x222)+_0x501dc(0x3d9,0x3e3)+_0x501dc(0x37b,0x359)+_0xcffb35,_0x501dc(0x3e7,0x38a)+_0x501dc(0x361,0x3c4)));function _0x2e60ed(_0x18edc2,_0x517d75){return _0x61ae9(_0x18edc2,_0x517d75- -0x1e3);}return CCTV_KEY_TO_LABEL[_0xcffb35]||_0x4c47c8[_0x501dc(0x447,0x44f)];}function _0x23345c(_0x439a9c,_0x4d0ddd){return _0x508a(_0x439a9c-0xb9,_0x4d0ddd);}function cctvPickVariant(_0x5a40af,_0x42da95,_0x35dab8){var _0x2a0997={'CPZWo':_0x514a7c(0x2ef,0x362)+_0xbecd4(-0x1c9,-0x206)+'7','NCSZC':function(_0x5dd63d,_0x41e3b8){return _0x5dd63d===_0x41e3b8;},'AFoAM':_0x514a7c(0x2d2,0x347),'RchZh':function(_0x9852d4,_0x449c8b){return _0x9852d4>=_0x449c8b;},'nrASv':function(_0x45eb24,_0x5f0ad9){return _0x45eb24<_0x5f0ad9;},'bVNPv':function(_0x134f6b,_0x1f549b){return _0x134f6b+_0x1f549b;},'JyRpr':function(_0x37ba4a,_0x2c659b){return _0x37ba4a!==_0x2c659b;},'KZfBP':function(_0x1a9072,_0x4b7838){return _0x1a9072(_0x4b7838);}},_0x1d6509=_0x2a0997[_0xbecd4(-0x240,-0x234)][_0x514a7c(0x311,0x36e)]('|');function _0x514a7c(_0x10c145,_0x417fa0){return _0x23345c(_0x10c145-0xd1,_0x417fa0);}function _0xbecd4(_0x4f2ede,_0x385f43){return _0x23345c(_0x4f2ede- -0x419,_0x385f43);}var _0x19c0b5=0x0;while(!![]){switch(_0x1d6509[_0x19c0b5++]){case'0':if(!_0x3cda34[_0xbecd4(-0x1c3,-0x237)])throw new Error(_0x514a7c(0x2e6,0x296)+_0xbecd4(-0x1cf,-0x17d));continue;case'1':if(_0x2a0997[_0xbecd4(-0x19e,-0x207)](0x0,_0x7eba72[_0x514a7c(0x30c,0x355)](_0x2a0997[_0xbecd4(-0x1cb,-0x213)])))return _0x7eba72;continue;case'2':var _0x4212e7=/^(https?:\/\/[^/]+)/[_0xbecd4(-0x1eb,-0x186)](String(_0x42da95));continue;case'3':_0x3b4c92[_0xbecd4(-0x1c3,-0x1f1)]||(_0x3b4c92=_0x3cda34),_0x3b4c92[_0xbecd4(-0x1f7,-0x26e)](function(_0xab9d5,_0x22696b){function _0x4acf30(_0xdb81a0,_0x398eae){return _0xbecd4(_0xdb81a0-0x413,_0x398eae);}return _0x283336[_0x4acf30(0x20d,0x27d)](_0xab9d5['bw'],_0x22696b['bw']);});continue;case'4':var _0x283336={'rpgFj':function(_0x471c1e,_0x148d71){function _0x46ece3(_0x7d8af1,_0x37012b){return _0xbecd4(_0x7d8af1-0x4f0,_0x37012b);}return _0x2a0997[_0x46ece3(0x2f8,0x2e1)](_0x471c1e,_0x148d71);},'hXDPs':function(_0x2a5133,_0xd0b3ad){function _0x5d8a98(_0x3a3d1d,_0x32ed9c){return _0xbecd4(_0x32ed9c-0x133,_0x3a3d1d);}return _0x2a0997[_0x5d8a98(-0x129,-0xb5)](_0x2a5133,_0xd0b3ad);},'PLIkC':function(_0xe8ab70,_0x56585b){return _0xe8ab70-_0x56585b;}};continue;case'5':var _0x7eba72=_0x3b4c92[0x0][_0x514a7c(0x2e5,0x2fc)];continue;case'6':var _0x3b4c92=_0x3cda34[_0x514a7c(0x310,0x2a6)](function(_0x567019){function _0x42299c(_0x593c6f,_0x436dbb){return _0xbecd4(_0x436dbb-0xf0,_0x593c6f);}function _0x129cdb(_0x46be6e,_0x79b7fb){return _0xbecd4(_0x79b7fb-0x122,_0x46be6e);}return _0x283336[_0x129cdb(-0xfa,-0xcd)](_0x567019['bw'],_0x1b7fb7[_0x129cdb(-0x91,-0x79)])&&_0x283336[_0x129cdb(-0xc4,-0x7b)](_0x567019['bw'],_0x1b7fb7[_0x42299c(-0x56,-0xc1)]);});continue;case'7':return _0x2a0997[_0x514a7c(0x32d,0x377)](_0x4212e7?_0x4212e7[0x1]:'',_0x2a0997[_0x514a7c(0x34c,0x37a)](0x0,_0x7eba72[_0xbecd4(-0x1de,-0x1ec)]('/'))?_0x7eba72:'/'+_0x7eba72);case'8':for(var _0x4d2f4c,_0x1b7fb7=CCTV_AUDIO_TIERS[_0x35dab8]||CCTV_AUDIO_TIERS[_0x514a7c(0x2bf,0x272)],_0x3cda34=[],_0x2bb3f0=/#EXT-X-STREAM-INF:[^\n]*BANDWIDTH=(\d+)[^\n]*\n([^\s#][^\n]*)/g;_0x2a0997[_0x514a7c(0x375,0x3d4)](null,_0x4d2f4c=_0x2bb3f0[_0xbecd4(-0x1eb,-0x1c7)](_0x5a40af));)_0x3cda34[_0x514a7c(0x37f,0x3d9)]({'bw':_0x2a0997[_0xbecd4(-0x220,-0x226)](Number,_0x4d2f4c[0x1]),'uri':String(_0x4d2f4c[0x2])[_0xbecd4(-0x1f6,-0x205)]()});continue;}break;}}function cctvPlaylistSeconds(_0x418a5c){function _0x1213fe(_0x136776,_0x4d9b3b){return _0x61ae9(_0x136776,_0x4d9b3b-0x2b2);}var _0x3961e9={'CLEdt':function(_0x197ae7,_0x117b64){return _0x197ae7(_0x117b64);}};for(var _0x42e96d,_0x190e6e=/#EXTINF:([\d.]+)/g,_0x28a77a=0x0;null!==(_0x42e96d=_0x190e6e[_0x598f06(-0x1c2,-0x21a)](_0x418a5c));)_0x28a77a+=_0x3961e9[_0x598f06(-0x1c8,-0x1ea)](Number,_0x42e96d[0x1]);function _0x598f06(_0x317640,_0x404ae6){return _0x61ae9(_0x317640,_0x404ae6- -0x1bc);}return _0x28a77a;}async function fetchCategoryGroups(){var _0x37dd3f={'UMoGR':_0x2291a9(-0x22,0x5),'XISbv':_0x5d744d(0x311,0x2d5)+_0x2291a9(-0xb8,-0x12b)};function _0x5d744d(_0x4d83b6,_0x2dc1b3){return _0x61ae9(_0x4d83b6,_0x2dc1b3-0x2b5);}var _0x437861=await axios[_0x5d744d(0x2d3,0x2e3)](_0x2291a9(-0x46,-0xb7)+_0x5d744d(0x318,0x2a1)+_0x5d744d(0x290,0x2ed)+_0x2291a9(-0x3e,0x3b)+_0x2291a9(-0x60,-0x58),{'params':{'cb':_0x37dd3f[_0x5d744d(0x2b6,0x26e)]},'headers':{'User-Agent':UA_MOBILE},'timeout':0x1f40}),_0x421bbd=String(_0x437861[_0x2291a9(-0x77,-0xee)])[_0x5d744d(0x2f9,0x2df)](/fenlei\(([\s\S]*?)\)\s*$/);function _0x2291a9(_0x4d7462,_0x14d84c){return _0x61ae9(_0x14d84c,_0x4d7462- -0x31);}if(!_0x421bbd)throw new Error(_0x37dd3f[_0x5d744d(0x228,0x243)]);var _0x14c845=JSON[_0x5d744d(0x2b9,0x28d)](_0x421bbd[0x1])[_0x5d744d(0x21f,0x26f)][_0x2291a9(-0x5b,-0x15)]||[],_0x57a741={},_0x2924b4=[];return _0x14c845[_0x2291a9(-0xe,-0x65)](function(_0x29726d){function _0x160012(_0x3ef03d,_0x602b34){return _0x2291a9(_0x602b34-0x171,_0x3ef03d);}var _0x3a1c74=_0x29726d['fc']||'其他';function _0xfef9eb(_0x2d6ea3,_0x1b131a){return _0x2291a9(_0x1b131a-0x3eb,_0x2d6ea3);}_0x57a741[_0x3a1c74]||(_0x57a741[_0x3a1c74]=[],_0x2924b4[_0xfef9eb(0x3a3,0x3dc)](_0x3a1c74)),_0x57a741[_0x3a1c74][_0xfef9eb(0x362,0x3dc)]({'id':_0x29726d['sc'],'title':_0x29726d['sc']});}),_0x2924b4[_0x5d744d(0x2bd,0x2b1)](function(_0x5c1703){return{'title':_0x5c1703,'data':_0x57a741[_0x5c1703]};});}function _0x508a(_0x5b51de,_0x15ea86){_0x5b51de=_0x5b51de-0x11b;var _0x43075d=_0x4307();var _0x508a15=_0x43075d[_0x5b51de];if(_0x508a['WyWYsq']===undefined){var _0x392fbe=function(_0x218790){var _0x258416='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';var _0x1dfbca='',_0x10150f='';for(var _0x527cad=0x0,_0x3df2af,_0x5cb8cf,_0x329dcc=0x0;_0x5cb8cf=_0x218790['charAt'](_0x329dcc++);~_0x5cb8cf&&(_0x3df2af=_0x527cad%0x4?_0x3df2af*0x40+_0x5cb8cf:_0x5cb8cf,_0x527cad++%0x4)?_0x1dfbca+=String['fromCharCode'](0xff&_0x3df2af>>(-0x2*_0x527cad&0x6)):0x0){_0x5cb8cf=_0x258416['indexOf'](_0x5cb8cf);}for(var _0x1080f7=0x0,_0x599b64=_0x1dfbca['length'];_0x1080f7<_0x599b64;_0x1080f7++){_0x10150f+='%'+('00'+_0x1dfbca['charCodeAt'](_0x1080f7)['toString'](0x10))['slice'](-0x2);}return decodeURIComponent(_0x10150f);};_0x508a['doHHVz']=_0x392fbe,_0x508a['wiLDTx']={},_0x508a['WyWYsq']=!![];}var _0x27026a=_0x43075d[0x0];_0x508a['opuNYw']!==_0x27026a&&(_0x508a['wiLDTx']={},_0x508a['opuNYw']=_0x27026a);var _0x53c6a5=_0x508a['wiLDTx'][_0x5b51de];return _0x53c6a5===undefined?(_0x508a15=_0x508a['doHHVz'](_0x508a15),_0x508a['wiLDTx'][_0x5b51de]=_0x508a15):_0x508a15=_0x53c6a5,_0x508a15;}async function fetchAlbumsByCategory(_0x28c086,_0x217016){var _0x416bde={'MxcKy':function(_0x35534a,_0x18ef05){return _0x35534a(_0x18ef05);},'LSXSm':_0x1fbeb9(0x24c,0x2b1)+_0x5b3ca9(0x3e4,0x453)+_0x5b3ca9(0x4af,0x4d0)+_0x1fbeb9(0x222,0x242)+_0x1fbeb9(0x267,0x21b)+_0x5b3ca9(0x3e7,0x400)+_0x1fbeb9(0x333,0x2dc)+_0x1fbeb9(0x2c4,0x24c)},_0x3da124=await axios[_0x5b3ca9(0x4b9,0x47f)](_0x416bde[_0x5b3ca9(0x451,0x49f)],{'params':{'sc':_0x28c086,'p':_0x217016,'id':'','n':PAGE_SIZE_SHEET,'serviceId':_0x1fbeb9(0x2cc,0x259)},'headers':API_HEADERS,'timeout':0x1f40}),_0x3d8c74=_0x3da124[_0x5b3ca9(0x445,0x4ae)]&&_0x3da124[_0x5b3ca9(0x445,0x47f)][_0x1fbeb9(0x28e,0x280)]||{},_0x51d07e=_0x416bde[_0x1fbeb9(0x33e,0x2ce)](Number,_0x3d8c74[_0x1fbeb9(0x286,0x2ae)])||0x0,_0x2409b1=_0x3d8c74[_0x1fbeb9(0x24c,0x29c)]||[];function _0x5b3ca9(_0x2ada52,_0x4f5d49){return _0x23345c(_0x2ada52-0x1ff,_0x4f5d49);}function _0x1fbeb9(_0x37ffad,_0x21700f){return _0x23345c(_0x21700f-0x3a,_0x37ffad);}return{'isEnd':_0x51d07e<=_0x217016*PAGE_SIZE_SHEET,'list':_0x2409b1[_0x5b3ca9(0x487,0x46e)](function(_0xbe1be4){function _0x17c4df(_0x152414,_0x5167f5){return _0x1fbeb9(_0x152414,_0x5167f5-0x1be);}function _0x1c9695(_0x5dadd4,_0x347d32){return _0x1fbeb9(_0x5dadd4,_0x347d32-0x217);}return{'id':_0xbe1be4[_0x1c9695(0x47e,0x443)],'title':_0x416bde[_0x1c9695(0x50a,0x4e5)](stripHtml,_0xbe1be4[_0x17c4df(0x44b,0x4b4)]),'artwork':_0xbe1be4[_0x17c4df(0x3ed,0x410)],'description':stripHtml(_0xbe1be4[_0x17c4df(0x4c6,0x4bb)]||''),'artist':_0xbe1be4[_0x17c4df(0x3c5,0x42b)+'me']||void 0x0};})};}function stripHtml(_0x2a5422){var _0x555ed5={'QAkHj':function(_0x500a8a,_0x4030dc){return _0x500a8a(_0x4030dc);},'CukXU':function(_0x4f8570,_0x437f92){return _0x4f8570||_0x437f92;}};function _0x5533a5(_0x4985f7,_0x2782d7){return _0x61ae9(_0x2782d7,_0x4985f7-0x207);}function _0x50bd61(_0x74b5a0,_0x273bb0){return _0x61ae9(_0x273bb0,_0x74b5a0-0x27);}return _0x555ed5[_0x5533a5(0x22e,0x258)](String,_0x555ed5[_0x5533a5(0x15e,0x104)](_0x2a5422,''))[_0x5533a5(0x1f0,0x23d)](/<[^>]*>/g,'')[_0x50bd61(0x10,0x52)](/&nbsp;/g,'\x20')[_0x50bd61(-0x42,0x14)]();}function albumTokenOf(_0x370a03){var _0x1fc8d6={'XUPxi':function(_0x3b6058,_0x2d0205){return _0x3b6058||_0x2d0205;}};function _0x4a4243(_0x15cfea,_0x3c11fb){return _0x23345c(_0x15cfea-0x2db,_0x3c11fb);}var _0x166959=String(_0x1fc8d6[_0x4a4243(0x53c,0x545)](_0x370a03,''))[_0x5712ff(-0x1fd,-0x19a)](/([A-Za-z0-9]+)\.shtml/);function _0x5712ff(_0x323df5,_0x361512){return _0x23345c(_0x361512- -0x450,_0x323df5);}return _0x166959?_0x166959[0x1]:null;}async function resolveGuid(_0x3a34fb){var _0x1fb13b={'mEdtH':function(_0xb61c8d,_0x12d03d,_0x107f22){return _0xb61c8d(_0x12d03d,_0x107f22);},'WzFpz':_0x4cda44(0x13a,0xc2)+_0x5608d5(0x516,0x511),'BBxoq':function(_0x3cee0b,_0x49732e){return _0x3cee0b(_0x49732e);},'Fepra':function(_0x243557,_0x31ed86){return _0x243557+_0x31ed86;}},_0x508fac=(_0x5608d5(0x468,0x448)+_0x4cda44(0x15d,0xea))[_0x4cda44(0x168,0x127)]('|');function _0x4cda44(_0x5edcd4,_0x566119){return _0x23345c(_0x566119- -0x119,_0x5edcd4);}function _0x5608d5(_0x5b3c25,_0x1f6882){return _0x23345c(_0x1f6882-0x24c,_0x5b3c25);}var _0x4138d3=0x0;while(!![]){switch(_0x508fac[_0x4138d3++]){case'0':if(_0x405f14)return _0x405f14[0x1];continue;case'1':if(_0x4ae03c)return _0x4ae03c[0x1];continue;case'2':if(_0x3a34fb[_0x5608d5(0x41e,0x46c)]){var _0x2a2c61=await _0x1fb13b[_0x5608d5(0x40a,0x429)](fetchEpisodes,_0x3a34fb[_0x4cda44(0xd4,0x107)],0x1);if(_0x2a2c61[_0x5608d5(0x4d4,0x47c)+'t'][_0x5608d5(0x42e,0x4a2)]&&_0x2a2c61[_0x5608d5(0x49c,0x47c)+'t'][0x0][_0x4cda44(0x1fe,0x19b)])return _0x2a2c61[_0x5608d5(0x468,0x47c)+'t'][0x0][_0x5608d5(0x4f8,0x500)];throw new Error(_0x1fb13b[_0x4cda44(0x17b,0x10c)]+_0x3a34fb[_0x5608d5(0x425,0x46c)]);}continue;case'3':var _0x1753ec=await axios[_0x5608d5(0x493,0x506)](_0x3a34fb['id'],{'headers':{'User-Agent':UA_MOBILE},'timeout':0x1f40}),_0x374d80=_0x1fb13b[_0x5608d5(0x4bb,0x4a1)](String,_0x1753ec[_0x4cda44(0x17b,0x12d)]),_0x405f14=_0x374d80[_0x4cda44(0x155,0x19d)](/var\s+guid\s*=\s*"([0-9a-f]{32})"/)||_0x374d80[_0x4cda44(0x1f2,0x19d)](/var\s+parentGuid\s*=\s*"([0-9a-f]{32})"/);continue;case'4':var _0x4ae03c=_0x1fb13b[_0x4cda44(0xdb,0x13c)](String,_0x3a34fb['id']||'')[_0x5608d5(0x532,0x502)](/[?&]guid=([0-9a-f]{32})/);continue;case'5':if(_0x3a34fb[_0x5608d5(0x499,0x500)])return _0x3a34fb[_0x5608d5(0x56f,0x500)];continue;case'6':throw new Error(_0x1fb13b[_0x4cda44(0x169,0xf4)](_0x5608d5(0x4ce,0x452)+_0x5608d5(0x4e0,0x4d2),_0x3a34fb['id']));continue;}break;}}async function resolveHlsUrl(_0x3c5e1c){var _0x50f145={'ZkVKD':_0x2eba5e(0x289,0x20d)+_0x577029(0x4dd,0x4f8)+_0x577029(0x5d6,0x577)+_0x577029(0x561,0x556)+_0x577029(0x55a,0x4fa)+_0x2eba5e(0x1f1,0x260),'UBoVP':function(_0x3af89e,_0x51d99a){return _0x3af89e!==_0x51d99a;},'qElNV':function(_0x209ae3,_0x1ea635){return _0x209ae3+_0x1ea635;},'GziHy':_0x577029(0x456,0x4ca)+_0x2eba5e(0x1f8,0x1a4)+'s='},_0x503491=await axios[_0x2eba5e(0x29e,0x250)](_0x50f145[_0x577029(0x4af,0x4a5)],{'params':{'pid':_0x3c5e1c},'headers':API_HEADERS,'timeout':0x1f40}),_0x17676c=String(_0x503491[_0x577029(0x4b5,0x4f5)]||'')[_0x2eba5e(0x2c6,0x24c)](/var\s+html5VideoData\s*=\s*'(.*?)';\s*getHtml5VideoData/);if(!_0x17676c)throw new Error(_0x577029(0x465,0x48e)+_0x2eba5e(0x172,0x1a5)+_0x577029(0x4b1,0x485)+_0x577029(0x4e4,0x521)+_0x3c5e1c+'）');var _0x14eba6=JSON[_0x577029(0x53d,0x513)](_0x17676c[0x1]);if(_0x50f145[_0x2eba5e(0x13e,0x1a2)](_0x577029(0x569,0x4f6),_0x14eba6[_0x577029(0x56c,0x552)]))throw new Error(_0x50f145[_0x2eba5e(0x24d,0x205)](_0x50f145[_0x577029(0x563,0x509)],_0x14eba6[_0x2eba5e(0x1c0,0x239)])+'）');function _0x577029(_0x148980,_0x526b89){return _0x61ae9(_0x148980,_0x526b89-0x53b);}function _0x2eba5e(_0x4ad0fb,_0x3904b8){return _0x61ae9(_0x4ad0fb,_0x3904b8-0x222);}var _0x36a13d=_0x14eba6[_0x2eba5e(0x16d,0x1c1)]||{},_0x91a76e=_0x36a13d[_0x2eba5e(0x1e3,0x227)+_0x577029(0x508,0x4a3)]||_0x36a13d[_0x2eba5e(0x2b6,0x24d)+'3']||_0x14eba6[_0x577029(0x492,0x48b)];if(!_0x91a76e)throw new Error(_0x50f145[_0x2eba5e(0x1ec,0x205)](_0x50f145[_0x577029(0x57b,0x51e)](_0x2eba5e(0x229,0x201)+_0x2eba5e(0x12b,0x16e)+_0x2eba5e(0x176,0x185),_0x3c5e1c),'）'));return _0x91a76e;}async function fetchEpisodes(_0x290f59,_0x4a730e){function _0x277eed(_0x4c58ed,_0x5b12f1){return _0x23345c(_0x5b12f1-0x21e,_0x4c58ed);}var _0x47d54e={'ixTpK':function(_0x4bfea6,_0x3a11a9){return _0x4bfea6(_0x3a11a9);},'qkkjm':function(_0x2a632e,_0x926987){return _0x2a632e+_0x926987;},'YWXLi':_0x13228c(-0x184,-0x165)+_0x13228c(-0x9a,-0x102)+'\x20','VegJB':_0x277eed(0x4a7,0x495)+_0x277eed(0x3fc,0x403)+_0x277eed(0x49a,0x477)+_0x277eed(0x3c5,0x41c)+_0x277eed(0x44f,0x471)+_0x277eed(0x425,0x491)+_0x13228c(-0xca,-0x10c),'qqbmy':function(_0x2ce92f,_0xb25fd5){return _0x2ce92f<=_0xb25fd5;},'gYjgK':function(_0x230253,_0x862104){return _0x230253*_0x862104;}},_0x344aa7=albumTokenOf(_0x290f59);if(!_0x344aa7)throw new Error(_0x47d54e[_0x13228c(-0x58,-0xba)](_0x47d54e[_0x13228c(-0x6d,-0xc6)],_0x290f59));function _0x13228c(_0x31ad6a,_0x16486e){return _0x23345c(_0x16486e- -0x36f,_0x31ad6a);}var _0x2ba085=await axios[_0x13228c(-0x7e,-0xb5)](_0x47d54e[_0x277eed(0x489,0x4b5)],{'params':{'id':_0x344aa7,'serviceId':_0x277eed(0x4a0,0x43d),'pub':0x2,'mode':0x2,'p':_0x4a730e,'n':PAGE_SIZE_EPISODE,'sort':_0x277eed(0x48b,0x40f)},'headers':API_HEADERS,'timeout':0x1f40}),_0x358294=_0x2ba085[_0x277eed(0x4a5,0x464)]&&_0x2ba085[_0x13228c(-0x1a2,-0x129)][_0x13228c(-0xcb,-0x129)]||{},_0x2151d0=Number(_0x358294[_0x277eed(0x486,0x492)])||0x0,_0x5a3558=_0x358294[_0x13228c(-0xf5,-0x10d)]||[];return{'isEnd':_0x47d54e[_0x13228c(-0xf8,-0x166)](_0x2151d0,_0x47d54e[_0x277eed(0x428,0x41d)](_0x4a730e,PAGE_SIZE_EPISODE)),'musicList':_0x5a3558[_0x13228c(-0x12f,-0xe7)](function(_0x1b31b1){function _0x57826d(_0x261429,_0x4297db){return _0x13228c(_0x4297db,_0x261429-0x1ae);}function _0x280046(_0xfa507d,_0x5ab2ef){return _0x13228c(_0x5ab2ef,_0xfa507d-0xa1);}return{'id':_0x1b31b1['id'],'title':stripHtml(_0x1b31b1[_0x57826d(0xfb,0xea)]),'album':void 0x0,'artwork':_0x1b31b1[_0x280046(-0xb6,-0x121)],'guid':_0x1b31b1[_0x57826d(0xf3,0xf1)],'brief':_0x1b31b1[_0x280046(-0xb,-0x5f)]?_0x47d54e[_0x57826d(0x2f,0x80)](stripHtml,_0x1b31b1[_0x280046(-0xb,-0x23)])[_0x57826d(0x90,0x1e)](0x0,0x78):void 0x0};})};}function _0x4307(){var _0x5b4e58=['ms4WlJi','CuvStLy','txzvtei','mti4AW','DghVViHWAwq9','Dej5qwXIDw0','Dg90ywW','CMvWBgfJzq','q0nuvIdLKkZPN7pPN7m','Ahr0Chm6lY8','DhyUy2n0DI4','DMLKzw8','ns4WicHPugG','tKntwKm','AfHeuhm','sw1Pn2vSzZi','BwLUqNC','l3n4Es9Kyxq','5PYQ55+L5QAC5y2v57g75z6l','y29Uy2f0','Aw9U','m3bStwL2BW','DxbSB2fKDgK','zxHWB3j0CW','55UUihbPzdOG','qxjJyMi','BwfW','AwzZzwfYy2G','ie9tifGPiee','5lUf5PsV5OYbihr2lMm','yxzHC2nYAxa','lNbOCa','AxqVnJa1lJe','lZeYogS','ndGGu2fMyxi','AgXZx2f1zgK','Bs9OzwjPANu','y2n0DG','txHJs3K','Bwf4','yxnZAwDU','vMvNsKi','yLrHvM8','CMTrsKu','we1mshr0Cfi','zMvUBgvP','5lIt6l6r6Ag16zo+5O6L','5PYj5AoW6iQc55UU77Ym5PEG5Q2m6k+n','lcb0zxH0l2O','lZa5lZiXl1y','Dg90ywXWywC','mJGYotmXnMnMvvDfDa','Dej5ugfNzuK','C3rHDhvZ','sNLsChi','nJa5mJeUC2G','A2LUza','l2fWAs9Nzxq','rgvqyvy','wvDytgK','nda4AgTiDLHl','BNrLBNqUy28','q0nuvIdLIiBNSBVMJQu','r0fRvvC','ChvZAa','zM9YrwfJAa','lMnUl25LD1y','BMDLl211C2K','6Akr5A6E5Rwl5PYa6AUyide3','uufRsgO','z3vPza','CwTRAM0','Bwf0y2G','yxvKAw9FBxa','77Ym5l6l5AAc77YA','CMf3lMDPDgG','z2v0','q0nuvIdLKkZPN7pKUlO','DgL0Bgu','surbDwnZAfK','C291CMnLlNa','t2DyvhO','AwXLlZe1rte','5lIt6l6rl+AGJ+EBRUMHTEMtVUAoPq','DxjSBgLUAW','yNjPzwy','y29Tl3r5l20','5y+V55sO5yIg6zUgoIa','BvLoDLG','q0nuvUwqRoMFSW','lMnUDhyUy24','Aw1NBgLUAW','B0LUzM8Uzg8','DwDPBNmVBwe','Aw4VCgX1z2K','56cu5y+rmUwpTW','nvzPzgvVrge','y3r2lMnVBs8','5y+V55sO6z+Z6AkrieHmuW','q1bAv28','yxj0D29YAW','q0nuvIdKUjpOVPhML6a','AgXZx3vYBa','BuvKDeG','q0nuvG','q0nuvIdLJ5BPK77LK40','57QN6jMA5Qch','z2v0vMLKzw8','ndGZndC2mejKDg90zW','q3vRwfu','BNmVy2n0DI0','yxbPlMnUDhy','lJe1icHlsfq','5PsV5OYbiendvfyG','qwXIDw1mAxm','t1mGmtzFnIa','nZC0mJDVs0DbDui','C29bzey','u2vJ','C2vHCMnOlMm','nJrR','iowCSowDGo+8IhbPzd0','AxHuCeS','yxnJ','DxjS','y29TlZiWmJy','B191CMW','q1bJqvy','wMTws0q','yxHPB3m','tw96AwXSys8','s1PMqLa','tfpVViNVViZML6aGwW','seLuv3C','nxW0Fdf8mNW','B3vQs3y','AwrLBY9Nzxq','z1LQz0S','BwPrueG','Ahr0Ca','DcWGkI8QoYa','m3WWFdy','y2zYzwuTCgW','5y+J5zon5BQu5BYc5BI4','5PEG5Rov5lUo6Ag16z2I6kEJ5P6q6iQc','y3r2lMnVBsa','AwrLB3nLDc8','CxfIBxK','5PEG5Rov6kEJ5P6qiendva','mZbQwu96whi','vujVvLa','rMvWCMe','5y+V5PkT77YiC3rHDhu','5BQu5lIn5zcRigH0BwW','mZy5nZa2AM92B0Tf','wfb3sui','zfr2DhK','ueXjA0m','DxjP','q0nuvIdMKQ3MLl7LIjC','y2HHBM5LBa','zxf1zxn0','Aw1Hz2u','CKHdANG','weLtyNy','q0nuvIdOIOlNM67KUi0','ywXSx3rPDgW','y1jZCNbbmti','nhW4Fdb8nNW','Dhz0Eq','ywXIDw1vCMW','uMnOwMG','C29YDa','DhjPBq','Ct0WlJaX','v3PgChO','B25LoYbdufu','mti0odfvs0XdBfm','BM8TC3rVCMu','Dwj1C2vYy28','CNbNrMO','BwfUAwzLC3q','vMvYC2LVBI8','BgLRzsbnywm','zxHLyW','y2f0zwDVCNK','BxvZAwnmAxm','BNjbu3y','Dg1S','y29SDw1FBMe','CM91BMq','igLqAg9Uzsa','As82mdqUmq','BhvNAw4UDJe','nte1mJK0DgTxuuDk','mZK3mJG3mgjRANzqzq','C2L6zq','Aw5KzxHpzG','Aw9Ul2PZB24','zgvZy3jPChq','y2f0xW','zMLSDgvY','C3bSAxq','rvr2ywe','tuWSigXPA2u','A3Hqv0e','rgjzz2e','vu1Vr1i','zgf0yq','mdaX','yNL0zxnqzxi','DMrUlMfWChm','6kgO5PEG5y+V55sO5y+y5l2t','sxbHzfzPzgu','yxbWBgLJyxq','ngTIChpVViHbqq','quzVqu0','5PsV5OYb6z+Z6lsO77YAnJrR','m3W1Fdf8mNW','C2XPy2u','tfnyu20','vMLKzw9mAxm','CMrLBM8','qKj4B3e','BgvUz3rO','BxvZAwm','qYbVDMvYieG','lMnUl05LD1y','r3PPshK','uhfnDeG','yLzouhy','ys5QC29UCa','q0Xfzhq','ieDLy2TVksa','CMvSzxzHBMm','wfvqEgK','BgLZDa','swrozxC','CgfYC2u','AxnfBMq','xsdML6dMJz/MOApVViZKUi3PMy0','lJaUmI5QCW','Bwf4qNC','ChbSzvDLyKS','zhvYyxrPB24','q0nuvIdLK43LUPtML6a','mtyUnIbnB2i','vIdKUjpOVPeGAwq6'];_0x4307=function(){return _0x5b4e58;};return _0x4307();}module[_0x23345c(0x285,0x25a)]={'srcUrl':_0x23345c(0x277,0x268)+_0x61ae9(0x70,0x2d)+_0x61ae9(-0x76,-0x63)+_0x61ae9(0x48,0x1f)+_0x61ae9(-0x21,0x6)+_0x23345c(0x2b1,0x25e)+_0x23345c(0x204,0x26d)+_0x23345c(0x2cb,0x278)+_0x23345c(0x1d4,0x187)+_0x23345c(0x1e4,0x234)+_0x23345c(0x2be,0x318)+_0x61ae9(-0xb4,-0x55)+_0x61ae9(-0x29,-0x25),'name':_0x61ae9(-0x38,0x3b),'platform':_0x61ae9(0x2d,0x7),'version':_0x61ae9(-0x73,-0x1e),'author':_0x23345c(0x1d5,0x1d2),'description':_0x23345c(0x24f,0x22b)+_0x61ae9(0x3d,0x3),'supportedSearchType':[_0x23345c(0x257,0x21d)],'supportedQualities':[_0x61ae9(-0x29,-0x9e),_0x23345c(0x271,0x2d4)],'cacheControl':_0x23345c(0x228,0x29b),'hints':{'importMusicSheet':[_0x23345c(0x1e7,0x243)+_0x23345c(0x2c1,0x31b)+_0x23345c(0x2b8,0x30a),_0x23345c(0x277,0x210)+_0x23345c(0x278,0x226)+_0x23345c(0x1f3,0x179)+_0x23345c(0x29f,0x2c5)+_0x61ae9(0xd,0x31)+_0x23345c(0x27d,0x20a)+_0x23345c(0x21d,0x253)+_0x61ae9(0x8c,0x19)+_0x61ae9(-0x26,-0x5a)]},async'search'(_0x498261,_0xc2e38,_0x412666){function _0x239271(_0x440703,_0xfe4776){return _0x61ae9(_0xfe4776,_0x440703- -0x1f1);}function _0x3c30cb(_0x3574cb,_0x8ba064){return _0x61ae9(_0x3574cb,_0x8ba064-0x1ab);}var _0x18b07d={'mjQPH':function(_0x83be8c,_0x39aae9){return _0x83be8c(_0x39aae9);},'OgXTz':function(_0x3b20f1,_0x1e0a2e){return _0x3b20f1!==_0x1e0a2e;},'oujKv':function(_0x47d44f,_0x1f7be1){return _0x47d44f>_0x1f7be1;},'bTaVo':function(_0x4e6c93,_0x4a67b3){return _0x4e6c93>_0x4a67b3;}};if(_0x18b07d[_0x239271(-0x1be,-0x19d)](_0x3c30cb(0x106,0x176),_0x412666))return{'isEnd':!0x0,'data':[]};var _0x1d775e=(await axios[_0x3c30cb(0x24a,0x1d9)](_0x239271(-0x206,-0x254)+_0x3c30cb(0xca,0x10c)+_0x239271(-0x2a6,-0x248)+_0x3c30cb(0x1e2,0x1a8)+_0x3c30cb(0x1d9,0x1ac),{'params':{'page':_0xc2e38,'qtext':_0x498261,'sort':_0x239271(-0x21d,-0x22d)+'e','pageSize':PAGE_SIZE_SEARCH,'type':_0x239271(-0x204,-0x21b)},'headers':{'User-Agent':UA_MOBILE},'timeout':0x1f40}))[_0x239271(-0x237,-0x1f7)]||{},_0x18af2c=Number(_0x1d775e[_0x3c30cb(0x199,0x1bf)+'e'])||0x0;return _0x18af2c>0x0&&_0x18b07d[_0x3c30cb(0xfd,0x11c)](_0xc2e38,_0x18af2c)?{'isEnd':!0x0,'data':[]}:{'isEnd':!_0x18b07d[_0x239271(-0x1e5,-0x22e)](_0x18af2c,0x0)||_0xc2e38>=_0x18af2c,'data':(_0x1d775e[_0x3c30cb(0x187,0x181)]||[])[_0x239271(-0x1f5,-0x185)](function(_0x31a50c){function _0xe4104a(_0x217145,_0x36d85e){return _0x3c30cb(_0x217145,_0x36d85e- -0x2cb);}function _0x5bdaca(_0xae32e6,_0x35d0c6){return _0x3c30cb(_0x35d0c6,_0xae32e6- -0x32b);}return{'id':_0x31a50c[_0x5bdaca(-0x14a,-0xe6)],'title':_0x18b07d[_0xe4104a(-0x1fa,-0x1ac)](stripHtml,_0x31a50c[_0x5bdaca(-0x1f0,-0x253)+'e']||_0x31a50c[_0x5bdaca(-0x150,-0x108)]),'artist':_0x31a50c[_0x5bdaca(-0x1f6,-0x213)]||_0x31a50c['TV']||_0x5bdaca(-0x22e,-0x24e),'artwork':_0x31a50c[_0xe4104a(-0x153,-0xe3)],'duration':_0x18b07d[_0x5bdaca(-0x20c,-0x1d3)](Number,_0x31a50c[_0xe4104a(-0x154,-0x142)+'s'])||void 0x0,'playtime':_0x31a50c[_0x5bdaca(-0x188,-0x1cf)+'me']};})};},async'getMediaSource'(_0x47410c,_0x472cff){var _0x1fac53={'rkQJE':_0x3b5851(0x4db,0x4ea)},_0x2a6cc3=cctvLabelFor(_0x472cff),_0x53c322=await resolveGuid(_0x47410c),_0x499e8d=await resolveHlsUrl(_0x53c322),_0xcd86a=await axios[_0x4fcdc2(-0xe1,-0xa9)](_0x499e8d,{'headers':API_HEADERS,'timeout':0x1f40}),_0x3338a3=cctvPickVariant(String(_0xcd86a[_0x3b5851(0x588,0x542)]),_0x499e8d,_0x2a6cc3),_0x5aff85={'url':_0x3338a3,'quality':_0x2a6cc3,'actualQuality':_0x2a6cc3},_0x37ad62=0x0;try{var _0x5409b8=await axios[_0x4fcdc2(-0x113,-0xa9)](_0x3338a3,{'headers':API_HEADERS,'timeout':0x1f40});_0x37ad62=cctvPlaylistSeconds(String(_0x5409b8[_0x3b5851(0x597,0x542)]));}catch(_0xdd59cc){_0x37ad62=0x0;}function _0x4fcdc2(_0x32864d,_0x31bdac){return _0x23345c(_0x31bdac- -0x363,_0x32864d);}function _0x3b5851(_0x1f58e4,_0x2df4c8){return _0x23345c(_0x2df4c8-0x2fc,_0x1f58e4);}if(_0x37ad62){var _0x374b5e=CCTV_AUDIO_TIERS[_0x2a6cc3]||CCTV_AUDIO_TIERS[_0x1fac53[_0x3b5851(0x5b6,0x595)]];_0x5aff85[_0x4fcdc2(-0xf3,-0x129)]=Math[_0x4fcdc2(-0xf8,-0x12f)](_0x37ad62*_0x374b5e[_0x3b5851(0x5b8,0x544)+_0x3b5851(0x4b7,0x4e8)]);}return _0x5aff85;},'getTopLists':async function(){return(await fetchCategoryGroups())[_0x23345c(0x288,0x225)](function(_0x52c847){function _0x14a574(_0x4b44b9,_0x5191c6){return _0x23345c(_0x5191c6-0x96,_0x4b44b9);}function _0x594ad9(_0x5662d3,_0x5acc20){return _0x23345c(_0x5acc20-0x1a3,_0x5662d3);}var _0x203afa={'MvULB':function(_0x19338b,_0x387542){return _0x19338b+_0x387542;},'XPwIB':_0x594ad9(0x434,0x3e1)};return{'title':_0x52c847[_0x594ad9(0x4aa,0x45f)],'data':_0x52c847[_0x14a574(0x2e6,0x2dc)][_0x14a574(0x34b,0x31e)](function(_0x34282f){function _0xbcf467(_0x2b9ce2,_0x48e143){return _0x14a574(_0x48e143,_0x2b9ce2- -0x467);}function _0x2dfbc8(_0x5b7e1b,_0x10c57a){return _0x14a574(_0x10c57a,_0x5b7e1b- -0x187);}return{'id':_0x203afa[_0xbcf467(-0x161,-0x1c4)](_0x203afa[_0x2dfbc8(0x120,0x19a)],_0x34282f['id']),'title':_0x34282f[_0xbcf467(-0x115,-0x142)],'kind':_0x2dfbc8(0x13e,0x170),'sc':_0x34282f['id']};})};});},async'getTopListDetail'(_0x4e089b,_0x443b07){function _0x33dd49(_0x12d696,_0x1f0c6f){return _0x23345c(_0x1f0c6f-0x16c,_0x12d696);}var _0x7cdfa={'GAkUW':_0x33dd49(0x395,0x39b)};if(!_0x4e089b||_0x7cdfa[_0x33dd49(0x3b7,0x419)]!==_0x4e089b[_0x5c2515(0x499,0x43e)])throw new Error(_0x5c2515(0x473,0x448));function _0x5c2515(_0x217ce6,_0xba3bd1){return _0x23345c(_0x217ce6-0x1f3,_0xba3bd1);}var _0x56f05c=Math[_0x5c2515(0x488,0x4aa)](0x1,Number(_0x443b07)||0x1),_0x2405d3=await fetchAlbumsByCategory(_0x4e089b['sc'],_0x56f05c);return{'isEnd':_0x2405d3[_0x33dd49(0x35f,0x3d1)],'musicList':_0x2405d3[_0x33dd49(0x38d,0x3ce)][_0x33dd49(0x3ab,0x3f4)](function(_0x2fe4bb){function _0xfebcec(_0x294f88,_0x216d78){return _0x33dd49(_0x294f88,_0x216d78- -0x564);}return Object[_0xfebcec(-0x101,-0x162)]({},_0x2fe4bb,{'albumUrl':_0x2fe4bb['id']});})};},async'getLyric'(){function _0x3d4902(_0x207714,_0xd9ac78){return _0x61ae9(_0x207714,_0xd9ac78-0x1e4);}function _0x43e404(_0x3a4463,_0x217167){return _0x61ae9(_0x3a4463,_0x217167-0x31e);}throw new Error(_0x43e404(0x370,0x34d)+_0x3d4902(0x1bb,0x1f5));},'getRecommendSheetTags':async function(){return{'data':await fetchCategoryGroups()};},async'getRecommendSheetsByTag'(_0x4b2d90,_0x1a556e){function _0x51fe5e(_0x40fca9,_0x2357ed){return _0x23345c(_0x40fca9- -0x17a,_0x2357ed);}function _0x297f45(_0x59a286,_0x5df581){return _0x23345c(_0x5df581- -0x10f,_0x59a286);}var _0xe57a25={'ETvaa':function(_0x5474f2,_0x3a44a7){return _0x5474f2(_0x3a44a7);},'rdeno':_0x297f45(0x1b7,0x168)+_0x297f45(0xf6,0xd6)+_0x51fe5e(0x136,0xd9)+_0x297f45(0x157,0xf9)+_0x297f45(0x117,0xd2)+_0x51fe5e(0x6e,0xb1)+_0x297f45(0x1ad,0x193)+_0x297f45(0x15a,0x103),'PqMtH':function(_0x5cd135,_0x10969a){return _0x5cd135(_0x10969a);}},_0x5c87ca=await axios[_0x297f45(0x1ce,0x1ab)](_0xe57a25[_0x297f45(0x14c,0x145)],{'params':{'sc':_0x4b2d90['id'],'p':_0x1a556e,'id':'','n':PAGE_SIZE_SHEET,'serviceId':_0x297f45(0xe9,0x110)},'headers':API_HEADERS,'timeout':0x1f40}),_0x1cdf35=_0x5c87ca[_0x297f45(0xcd,0x137)]&&_0x5c87ca[_0x297f45(0x164,0x137)][_0x51fe5e(0xcc,0xfc)]||{},_0x5aca03=_0xe57a25[_0x51fe5e(0xe1,0x8d)](Number,_0x1cdf35[_0x51fe5e(0xfa,0x13b)])||0x0,_0x345b69=_0x1cdf35[_0x297f45(0xe0,0x153)]||[];return{'isEnd':_0x5aca03<=_0x1a556e*PAGE_SIZE_SHEET,'data':_0x345b69[_0x51fe5e(0x10e,0xe8)](function(_0x18ebea){function _0x4f8162(_0x3497bd,_0x588862){return _0x51fe5e(_0x588862-0x45e,_0x3497bd);}function _0x374d06(_0x1a55d2,_0x1ad9b6){return _0x51fe5e(_0x1a55d2-0xba,_0x1ad9b6);}return{'id':_0x18ebea[_0x374d06(0x132,0x1ab)],'title':stripHtml(_0x18ebea[_0x374d06(0x1fc,0x198)]),'artwork':_0x18ebea[_0x4f8162(0x519,0x4fc)],'description':_0xe57a25[_0x4f8162(0x593,0x525)](stripHtml,_0x18ebea[_0x4f8162(0x5e7,0x5a7)]||''),'artist':_0x18ebea[_0x374d06(0x173,0x194)+'me']||void 0x0};})};},async'getMusicSheetInfo'(_0x1df560,_0x3ac71d){function _0x7a8a11(_0x4c5c60,_0x5d306f){return _0x61ae9(_0x5d306f,_0x4c5c60-0xb9);}var _0x14cfd5={'HITWw':function(_0x5c4aff,_0x42d8d8,_0x2a5d00){return _0x5c4aff(_0x42d8d8,_0x2a5d00);}};function _0x1c32dd(_0x3c6bea,_0x49ad2e){return _0x61ae9(_0x49ad2e,_0x3c6bea-0x3b2);}var _0xfaa469=await _0x14cfd5[_0x7a8a11(0x28,-0x44)](fetchEpisodes,_0x1df560['id'],_0x3ac71d);return{'isEnd':_0xfaa469[_0x7a8a11(0x92,0xee)],'musicList':_0xfaa469[_0x7a8a11(0x5d,-0x1a)+'t'],'sheetItem':{'title':_0x1df560[_0x1c32dd(0x3e2,0x37e)],'artwork':_0x1df560[_0x7a8a11(0x7,-0x4)],'description':_0x1df560[_0x7a8a11(0x6a,0x79)+_0x7a8a11(0xaf,0x4f)]}};},async'getAlbumInfo'(_0x1beec6,_0x508dbf){function _0x49bc64(_0x39ccaa,_0x439caf){return _0x61ae9(_0x439caf,_0x39ccaa-0x1b7);}function _0x54a0d6(_0x659059,_0x5a43ea){return _0x61ae9(_0x5a43ea,_0x659059- -0x213);}var _0x14ce75=await fetchEpisodes(_0x1beec6['id'],_0x508dbf);return{'isEnd':_0x14ce75[_0x54a0d6(-0x23a,-0x245)],'musicList':_0x14ce75[_0x54a0d6(-0x26f,-0x22c)+'t'],'albumItem':{'title':_0x1beec6[_0x54a0d6(-0x1e3,-0x20a)],'artwork':_0x1beec6[_0x54a0d6(-0x2c5,-0x265)],'description':_0x1beec6[_0x49bc64(0x168,0x177)+_0x54a0d6(-0x21d,-0x1ef)]}};},async'importMusicSheet'(_0x2a4e8e){var _0x3ab984={'rHCjx':function(_0x160d02,_0x2d12c9){return _0x160d02(_0x2d12c9);},'DePaV':function(_0x34edf3,_0x435633){return _0x34edf3||_0x435633;},'CPcAV':_0x445fcc(0x57,0xbd)+_0x445fcc(-0x2d,0x43)+_0x431805(0x1c9,0x19b),'soAdF':function(_0x40dd84,_0x1b4bbe){return _0x40dd84<=_0x1b4bbe;},'DbYga':function(_0x193cde,_0x1a2b25,_0x2ff8f1){return _0x193cde(_0x1a2b25,_0x2ff8f1);}},_0x3e169c=_0x3ab984[_0x445fcc(-0x1b,0x50)](String,_0x3ab984[_0x445fcc(0x74,0xa4)](_0x2a4e8e,''))[_0x431805(0x1e3,0x218)](/tv\.cctv\.com\/[^\s]*\.shtml/);if(!_0x3e169c)throw new Error(_0x3ab984[_0x431805(0x122,0x145)]);function _0x445fcc(_0x284238,_0x354ee5){return _0x61ae9(_0x354ee5,_0x284238-0x58);}function _0x431805(_0xfac173,_0x242c96){return _0x61ae9(_0x242c96,_0xfac173-0x1b9);}for(var _0xa2c038=[],_0x32a3fe=0x1,_0x35c1f5=!0x1;!_0x35c1f5&&_0x3ab984[_0x431805(0x118,0x12c)](_0x32a3fe,0x32);){var _0x13db4c=await _0x3ab984[_0x431805(0x171,0x112)](fetchEpisodes,_0x3e169c[0x0],_0x32a3fe);_0xa2c038=_0xa2c038[_0x431805(0x1ae,0x201)](_0x13db4c[_0x445fcc(-0x4,0x68)+'t']),_0x35c1f5=_0x13db4c[_0x431805(0x192,0x1db)],_0x32a3fe+=0x1;}return _0xa2c038;}};
;
  return module.exports;
})();


var __EX_FQ = (function(){
  var module = { exports: {} };
  var exports = module.exports;
(function(_0x3542fb,_0x452233){function _0x2ab39b(_0x4c842d,_0x1c8848){return _0x1d0a(_0x4c842d- -0x272,_0x1c8848);}var _0x278b47=_0x3542fb();function _0x39b6f2(_0x3d78ad,_0x2aa073){return _0x1d0a(_0x3d78ad- -0x1c3,_0x2aa073);}while(!![]){try{var _0x12ee05=-parseInt(_0x2ab39b(0x328,'fQER'))/0x1+-parseInt(_0x39b6f2(0x68,'K%bV'))/0x2+-parseInt(_0x39b6f2(0xd6,'7d(1'))/0x3*(parseInt(_0x2ab39b(0x342,'bN@9'))/0x4)+parseInt(_0x2ab39b(0xc,'Jrjc'))/0x5*(-parseInt(_0x2ab39b(0x431,'VCC1'))/0x6)+-parseInt(_0x2ab39b(0x4c9,'Jrjc'))/0x7*(-parseInt(_0x39b6f2(0x5b,'TwcV'))/0x8)+-parseInt(_0x2ab39b(0x28c,'&(EQ'))/0x9+parseInt(_0x39b6f2(0x361,'9]k$'))/0xa;if(_0x12ee05===_0x452233)break;else _0x278b47['push'](_0x278b47['shift']());}catch(_0x3e9302){_0x278b47['push'](_0x278b47['shift']());}}})(_0x1902,0x6afc0);var axios=require(_0x210ec9('TwcV',0x93e)),FQ=function(){var _0x4b794b={'mwCDu':function(_0x5c3eff,_0x32dc94){return _0x5c3eff==_0x32dc94;},'nROyT':function(_0x4b55b0,_0x179861){return _0x4b55b0<_0x179861;},'FGRZc':function(_0x4ec564,_0x5ab938){return _0x4ec564|_0x5ab938;},'RjKIv':function(_0x52654c,_0x457f63){return _0x52654c+_0x457f63;},'NlMAu':function(_0x299a78,_0x56997b){return _0x299a78+_0x56997b;},'MqxXc':function(_0x204654,_0xbb4399){return _0x204654-_0xbb4399;},'GPiUk':function(_0x26edf4,_0x31756a){return _0x26edf4|_0x31756a;},'DeIjw':function(_0x31c4c9,_0x9d996e){return _0x31c4c9>>_0x9d996e;},'habDj':function(_0x36f633,_0x4caa91){return _0x36f633&_0x4caa91;},'sdfrt':function(_0x5f12c0,_0x3ba071){return _0x5f12c0&_0x3ba071;},'bXUyQ':function(_0x125639,_0x1468f4){return _0x125639>>_0x1468f4;},'wFEFd':function(_0x1b40b0,_0x37d57b){return _0x1b40b0|_0x37d57b;},'vcqMS':function(_0x461f75,_0x3a69c5){return _0x461f75*_0x3a69c5;},'lROyb':function(_0x486a04,_0x757cee){return _0x486a04<_0x757cee;},'BCRcB':function(_0x307fb0,_0x39e4a7){return _0x307fb0+_0x39e4a7;},'tgGGT':function(_0x42f605,_0x1f3e3e){return _0x42f605>>_0x1f3e3e;},'PhBpz':function(_0x2409b1,_0x564df1){return _0x2409b1===_0x564df1;},'TUVDe':function(_0x2a6aa1,_0x5a69b3){return _0x2a6aa1<<_0x5a69b3;},'CFmzA':function(_0x4695e3,_0x5abe44){return _0x4695e3&_0x5abe44;},'pzgAA':function(_0x3fe565,_0x5b38){return _0x3fe565<_0x5b38;},'GTRiu':function(_0x40c0ad,_0x1f4a09){return _0x40c0ad-_0x1f4a09;},'imktO':function(_0x456aac,_0x21d994){return _0x456aac*_0x21d994;},'oMrNm':function(_0x24d74b,_0x55b0f1){return _0x24d74b<_0x55b0f1;},'EcEIR':function(_0x5b0899,_0x214fdc){return _0x5b0899+_0x214fdc;},'XxtiP':function(_0x4b2bcd,_0x24eb43){return _0x4b2bcd^_0x24eb43;},'sanac':function(_0x4b4c4c,_0x3c626f){return _0x4b4c4c^_0x3c626f;},'GTzFq':function(_0x589540,_0x2ad225){return _0x589540>>>_0x2ad225;},'HUjcP':function(_0x7d5240,_0x3211e2){return _0x7d5240>>>_0x3211e2;},'fkDQD':function(_0x9cc255,_0x531a9f){return _0x9cc255<<_0x531a9f;},'XZWoa':function(_0x2d0639,_0x132a60){return _0x2d0639>>>_0x132a60;},'ASHRX':function(_0x75177e,_0x29e7a4){return _0x75177e-_0x29e7a4;},'Mlqun':function(_0x4b2c90,_0x28c655){return _0x4b2c90>>>_0x28c655;},'eLtpb':function(_0x125c4a,_0x2d1805){return _0x125c4a/_0x2d1805;},'CZHhj':function(_0x57ee68,_0x45bc21){return _0x57ee68+_0x45bc21;},'DDBgA':function(_0x2cf964,_0x43f840){return _0x2cf964%_0x43f840;},'fOBzw':function(_0x5bd450,_0x4cd32b){return _0x5bd450===_0x4cd32b;},'choXU':function(_0x542d83,_0x2a19cb){return _0x542d83>>>_0x2a19cb;},'hTnMU':function(_0x12f628,_0x1eea5d){return _0x12f628<<_0x1eea5d;},'liTmd':function(_0x44a9cc,_0x584097){return _0x44a9cc<_0x584097;},'nNWgi':function(_0x392b3e,_0x40c724){return _0x392b3e%_0x40c724;},'lOiGZ':function(_0x134968,_0xa8c3c){return _0x134968<_0xa8c3c;},'gQGxW':function(_0x330ff4,_0x2d6bfe){return _0x330ff4<_0x2d6bfe;},'PmYSN':function(_0x292a33,_0x17b63a){return _0x292a33^_0x17b63a;},'Ratjs':function(_0x1ab711,_0x485d31){return _0x1ab711^_0x485d31;},'nqYUH':function(_0x1a881d,_0x337558,_0x57a9d3){return _0x1a881d(_0x337558,_0x57a9d3);},'haelo':function(_0x2f5a1c,_0x240ceb){return _0x2f5a1c+_0x240ceb;},'bPyfb':function(_0x3f209e,_0x3fa171,_0x11fea7){return _0x3f209e(_0x3fa171,_0x11fea7);},'vMchX':function(_0x2c5dc6,_0x1b7c10){return _0x2c5dc6<_0x1b7c10;},'BFAbN':function(_0x58c27c,_0x1ad4fd){return _0x58c27c|_0x1ad4fd;},'FlZMx':function(_0x3885e2,_0x2cf9ef){return _0x3885e2&_0x2cf9ef;},'puvzI':function(_0x1cae2f,_0x45f610){return _0x1cae2f>>>_0x45f610;},'lGDzY':function(_0x4ee0f0,_0x2f5d62){return _0x4ee0f0+_0x2f5d62;},'daAbT':function(_0x2ff925,_0x4b5639){return _0x2ff925&_0x4b5639;},'Qqiwv':function(_0x5e6f78,_0x520053){return _0x5e6f78>>>_0x520053;},'AmaFZ':function(_0x2e0a21,_0x3e3411){return _0x2e0a21+_0x3e3411;},'Sdwiv':function(_0x3262b4,_0x1f1bbe){return _0x3262b4-_0x1f1bbe;},'yFXrs':_0x5b7051('9]k$',0x3c0)+_0x5b7051('yGdk',0x27),'mmKJW':function(_0xbc7ba,_0x39fc18){return _0xbc7ba<_0x39fc18;},'knvcL':function(_0x977929,_0x540fb4){return _0x977929^_0x540fb4;},'tLGPl':function(_0x157efb,_0x5c29e9){return _0x157efb^_0x5c29e9;},'htpvI':function(_0x53014b,_0x30b703){return _0x53014b&_0x30b703;},'rODaR':function(_0x195432,_0x9a5104){return _0x195432^_0x9a5104;},'DzwxW':function(_0x29df36,_0x4d3695,_0x490bac){return _0x29df36(_0x4d3695,_0x490bac);},'rhhpT':function(_0x36b2f3,_0x4eb7b6,_0x3f46e2){return _0x36b2f3(_0x4eb7b6,_0x3f46e2);},'tIGSf':function(_0x4808bb,_0x4b95db){return _0x4808bb!==_0x4b95db;},'yvoMK':function(_0x2f5db1,_0x407c6b){return _0x2f5db1^_0x407c6b;},'NVQLc':function(_0x570791,_0x5b0726){return _0x570791<_0x5b0726;},'EMyVL':function(_0x51ffb2,_0x4ebd69){return _0x51ffb2<=_0x4ebd69;},'DaFBD':function(_0x48045e,_0xbbd8d4){return _0x48045e<_0xbbd8d4;},'SmbXR':function(_0x56a3d7,_0x562816){return _0x56a3d7*_0x562816;},'eNuZw':function(_0x11e037,_0x1fadad){return _0x11e037*_0x1fadad;},'XCOPF':function(_0x2f80b7,_0x5aaac9){return _0x2f80b7(_0x5aaac9);},'EVBNh':function(_0x467acd,_0x4d2951){return _0x467acd*_0x4d2951;},'sQxox':function(_0x12a332,_0x27bbed){return _0x12a332*_0x27bbed;},'BFyRh':function(_0x328710,_0x2cf49a){return _0x328710^_0x2cf49a;},'SHnTq':function(_0x1b3cbe,_0x173d1a){return _0x1b3cbe+_0x173d1a;},'jdQRO':function(_0x4532b0,_0x485755){return _0x4532b0+_0x485755;},'SVpin':function(_0x38dee6,_0x256842){return _0x38dee6-_0x256842;},'NBgHu':function(_0x9296f2,_0x3dce45){return _0x9296f2-_0x3dce45;},'OeGKd':function(_0x34e419,_0x4851f8){return _0x34e419==_0x4851f8;},'fIuHX':function(_0x1b3c63,_0x40d11d){return _0x1b3c63^_0x40d11d;},'TPsnd':function(_0x5801e6,_0x20cbdb){return _0x5801e6^_0x20cbdb;},'ewRuV':function(_0x57b97f,_0xe07daa){return _0x57b97f^_0xe07daa;},'ZcBoI':_0x5b7051('Jrjc',0x1c2)+'4','uEzuo':function(_0x53b304,_0x45aabc){return _0x53b304<_0x45aabc;},'GFJNw':function(_0x3d770d,_0x53e253){return _0x3d770d+_0x53e253;},'zGFeb':function(_0x20b778,_0x2976bf){return _0x20b778|_0x2976bf;},'mZBkO':function(_0x151852,_0x44c86a){return _0x151852<<_0x44c86a;},'JJLaB':function(_0x4afd0a,_0x371453){return _0x4afd0a-_0x371453;},'NjgqH':function(_0x56ec61,_0x56cad7){return _0x56ec61|_0x56cad7;},'FNHxj':function(_0x3ea448,_0x3933a1){return _0x3ea448>>>_0x3933a1;},'DqBkg':function(_0x46b760,_0x2b576b){return _0x46b760-_0x2b576b;},'wvHGP':function(_0x3c0129,_0x477c12){return _0x3c0129<<_0x477c12;},'gSmZC':function(_0xc9a66c,_0x4e0cee){return _0xc9a66c>>>_0x4e0cee;},'sWHPl':function(_0x14502e,_0x486fc2){return _0x14502e>>>_0x486fc2;},'YgAKS':function(_0x12595c,_0x3d47e0){return _0x12595c^_0x3d47e0;},'gHyij':function(_0x2f72da,_0x3c632f){return _0x2f72da>>>_0x3c632f;},'QNGCJ':function(_0x4e55e7,_0x1b7e1b){return _0x4e55e7>>>_0x1b7e1b;},'XkjRM':function(_0x34db04,_0x5b9808){return _0x34db04+_0x5b9808;},'MTpmS':function(_0x13394c,_0x41878){return _0x13394c|_0x41878;},'puRZZ':function(_0x229262,_0x2913bd){return _0x229262+_0x2913bd;},'dmAEV':function(_0x2f074b,_0x49eb45){return _0x2f074b<<_0x49eb45;},'qneSx':function(_0x495a1b,_0x1af624){return _0x495a1b>>>_0x1af624;},'DoRdg':function(_0x3a7341,_0x5007b2){return _0x3a7341&_0x5007b2;},'mKzow':function(_0x3106ef,_0x1d3c47){return _0x3106ef+_0x1d3c47;},'GfOCr':function(_0x3e2687,_0x519d12){return _0x3e2687&_0x519d12;},'BLrYx':function(_0x175acf,_0xe15946){return _0x175acf&_0xe15946;},'GiwUw':function(_0x2d52e3,_0xbf7670){return _0x2d52e3&_0xbf7670;},'AmdLM':function(_0x592cee,_0x24e08c){return _0x592cee+_0x24e08c;},'PGCAi':function(_0x17310f,_0x484d75){return _0x17310f(_0x484d75);},'cLDXM':function(_0x1ab012,_0x34cd95){return _0x1ab012-_0x34cd95;},'aUGkW':function(_0x471cbf,_0xbe2291){return _0x471cbf(_0xbe2291);},'EfyBC':function(_0x1d6aec,_0x5d0526,_0x2b007b){return _0x1d6aec(_0x5d0526,_0x2b007b);},'cbZcy':function(_0x18baba,_0x1578d6,_0x2e24e5){return _0x18baba(_0x1578d6,_0x2e24e5);},'AbJQi':function(_0x11d56a,_0xc655b3){return _0x11d56a(_0xc655b3);},'vdfhL':function(_0x6e5fb7,_0x129c33){return _0x6e5fb7(_0x129c33);},'qPDCR':function(_0x44d1be,_0x2ac2aa){return _0x44d1be(_0x2ac2aa);},'WXbes':function(_0x1c0ed1,_0x1586bb,_0x593ff6){return _0x1c0ed1(_0x1586bb,_0x593ff6);},'UAaaO':function(_0x66fc70,_0x12a549,_0x21e1c9){return _0x66fc70(_0x12a549,_0x21e1c9);},'zzNdS':function(_0x1f9f90,_0x957539){return _0x1f9f90+_0x957539;},'llMEs':function(_0xdf4d92,_0x4e4335){return _0xdf4d92+_0x4e4335;},'AbtEh':function(_0x30320e,_0x1c7bd1,_0x12cbfa){return _0x30320e(_0x1c7bd1,_0x12cbfa);},'Llvkh':function(_0x2cb789,_0x3501e0){return _0x2cb789>>>_0x3501e0;},'IGUki':function(_0x426280,_0x42508a){return _0x426280|_0x42508a;},'yuvRx':function(_0x1963df,_0x1e2e67){return _0x1963df(_0x1e2e67);},'UdLun':function(_0x3477ea,_0x50c8fa){return _0x3477ea(_0x50c8fa);},'tEjTn':function(_0x205751,_0x1e5e9c){return _0x205751(_0x1e5e9c);},'aXOhg':function(_0x318425,_0x35f7ce){return _0x318425===_0x35f7ce;},'jsjVJ':function(_0x48775e,_0x3ca8e5,_0x5e0c62){return _0x48775e(_0x3ca8e5,_0x5e0c62);},'MEevt':_0x5d3d33('VCC1',0x295)+'d','yUfqj':function(_0x339f94,_0x2d4f67){return _0x339f94(_0x2d4f67);},'niVRj':_0x5d3d33('K%bV',0x1d3)+_0x5b7051('Wo[k',0x2d1),'LZMrd':function(_0x193324,_0xe138b5){return _0x193324*_0xe138b5;},'Jwlvl':_0x5d3d33('E)B1',0x2e1),'tLpVr':function(_0x3b0d1e,_0x20e439){return _0x3b0d1e<_0x20e439;},'oWgsa':function(_0x228aca,_0x3e25e6){return _0x228aca<_0x3e25e6;},'Rtyrk':function(_0x25fc3f,_0x41d376){return _0x25fc3f(_0x41d376);},'qlbCK':_0x5d3d33('#LOp',0x321)+'3','ukXIB':function(_0x1063db,_0x20c84c){return _0x1063db(_0x20c84c);},'OVNqS':function(_0x239d65,_0xe77d49,_0x421dc0,_0x19cbad,_0x4cb28a){return _0x239d65(_0xe77d49,_0x421dc0,_0x19cbad,_0x4cb28a);},'tAeqH':function(_0x58eb2c,_0x4df601){return _0x58eb2c(_0x4df601);},'FrZAL':function(_0x433c95,_0x2361dd){return _0x433c95(_0x2361dd);},'mJfwJ':_0x5d3d33('Wo[k',0x52c)+'b','pYPNZ':function(_0x5ef086,_0xf54a65){return _0x5ef086(_0xf54a65);},'OWDiD':function(_0x4f8ba7,_0x1eceed){return _0x4f8ba7(_0x1eceed);},'vZqFm':function(_0x5a03df,_0x369ff4){return _0x5a03df/_0x369ff4;},'SUjSL':function(_0x174c69,_0x5c8c56){return _0x174c69<_0x5c8c56;},'WELgE':_0x5d3d33('bN@9',0x65)+_0x5b7051('Mfaf',0x331),'RpvBS':function(_0xf742c5,_0x2a69b2){return _0xf742c5-_0x2a69b2;},'yVJgS':function(_0x2fb81c,_0x4b69ac){return _0x2fb81c|_0x4b69ac;},'mmySK':function(_0x523594,_0xfbae4c){return _0x523594!==_0xfbae4c;},'FHZIP':_0x5b7051('Wo[k',0x174)+_0x5d3d33('#LOp',0x185),'SXVks':function(_0xeb32c8,_0x3efbdf){return _0xeb32c8-_0x3efbdf;},'xCtaD':function(_0x354f68,_0x4f7c5b){return _0x354f68<_0x4f7c5b;},'WHXTy':function(_0x30b634,_0x487b81){return _0x30b634^_0x487b81;},'AzzJK':_0x5d3d33('TwcV',0x46)+_0x5b7051('^HDL',0x17a)+_0x5d3d33('Dvj7',0x1b5)+_0x5b7051('Mfaf',0x143)+_0x5d3d33('yGdk',0xfd)+_0x5b7051('Re3l',0x2b2)+_0x5d3d33('Jrjc',0x331)+_0x5d3d33('Mfaf',0x121),'aIYOw':_0x5d3d33('GGTR',0x1f5)+_0x5b7051('C*[7',-0x3c)+_0x5d3d33('#0MP',0xb2)+_0x5d3d33('7d(1',0x3c4)+_0x5d3d33('srkF',0x4be)+_0x5b7051('fck7',0x318)+_0x5d3d33('C*[7',0x52b)+_0x5d3d33('Fgn7',0x10d)};function _0x4a9347(_0x784045){for(var _0x411b94=String(_0x4b794b[_0x2db02f(0x34d,'chim')](null,_0x784045)?'':_0x784045),_0x377f0d=[],_0xd0284d=0x0;_0xd0284d<_0x411b94[_0x2db02f(0x3ca,'chim')];_0xd0284d++){var _0x28e369=_0x411b94[_0x2db02f(0x2d3,'Z$VX')+'At'](_0xd0284d);if(_0x4b794b[_0x2db02f(0x326,'Os^F')](_0x28e369,0x80))_0x377f0d[_0x2db02f(0x137,'^#s#')](_0x28e369);else{if(_0x4b794b[_0x2db02f(0x306,'C*[7')](_0x28e369,0x800))_0x377f0d[_0xb99a86('&F*#',0x6b2)](_0x4b794b[_0xb99a86('#LOp',0x6c4)](0xc0,_0x28e369>>0x6),0x80|0x3f&_0x28e369);else{if(_0x28e369>=0xd800&&_0x28e369<=0xdbff&&_0x4b794b[_0x2db02f(0x3c0,'4p2R')](_0xd0284d,0x1)<_0x411b94[_0xb99a86('^HDL',0x892)]){var _0x2c82b2=_0x411b94[_0xb99a86('Fgn7',0x7f7)+'At'](_0x4b794b[_0xb99a86('kFo!',0x56d)](_0xd0284d,0x1));if(_0x2c82b2>=0xdc00&&_0x2c82b2<=0xdfff){var _0x3c487f=0x10000+(_0x4b794b[_0x2db02f(0x13b,'9]k$')](_0x28e369,0xd800)<<0xa)+_0x4b794b[_0x2db02f(0x62c,'K%bV')](_0x2c82b2,0xdc00);_0x377f0d[_0x2db02f(0x37e,'kFo!')](_0x4b794b[_0x2db02f(0x5a2,'gp9v')](0xf0,_0x3c487f>>0x12),_0x4b794b[_0xb99a86('#LOp',0x976)](0x80,_0x4b794b[_0x2db02f(0x1b3,'E)B1')](_0x3c487f,0xc)&0x3f),0x80|_0x4b794b[_0x2db02f(0x29d,'Dvj7')](_0x4b794b[_0xb99a86('VIC2',0x922)](_0x3c487f,0x6),0x3f),_0x4b794b[_0xb99a86('q^S&',0x6a0)](0x80,_0x4b794b[_0x2db02f(0x4de,'Mfaf')](0x3f,_0x3c487f))),_0xd0284d++;}else _0x377f0d[_0xb99a86('VIC2',0x660)](0xe0|_0x4b794b[_0xb99a86('VCC1',0x90c)](_0x28e369,0xc),_0x4b794b[_0x2db02f(0x3f1,'H43F')](0x80,_0x4b794b[_0x2db02f(0x16a,'^#s#')](_0x28e369>>0x6,0x3f)),_0x4b794b[_0x2db02f(0x5c6,'!3ke')](0x80,0x3f&_0x28e369));}else _0x377f0d[_0xb99a86('gp9v',0x5d6)](_0x4b794b[_0xb99a86('fck7',0x89b)](0xe0,_0x4b794b[_0xb99a86('!3ke',0x65d)](_0x28e369,0xc)),0x80|_0x28e369>>0x6&0x3f,0x80|0x3f&_0x28e369);}}}function _0xb99a86(_0x3a4306,_0x3d4f6b){return _0x5d3d33(_0x3a4306,_0x3d4f6b-0x475);}function _0x2db02f(_0x4d5831,_0x308265){return _0x5d3d33(_0x308265,_0x4d5831-0x114);}return new Uint8Array(_0x377f0d);}function _0x217cce(_0x40abc0){var _0xc50746,_0x2e75a7=0x0;for(_0xc50746=0x0;_0xc50746<_0x40abc0[_0x51dd26('E)B1',0x5e7)];_0xc50746++)_0x2e75a7+=_0x40abc0[_0xc50746][_0x4715bb(0x882,'&(EQ')];function _0x51dd26(_0x364569,_0x23a711){return _0x5b7051(_0x364569,_0x23a711-0x664);}var _0x36c13f=new Uint8Array(_0x2e75a7),_0x26b873=0x0;for(_0xc50746=0x0;_0x4b794b[_0x51dd26('57[W',0xa01)](_0xc50746,_0x40abc0[_0x4715bb(0x60d,'(s9N')]);_0xc50746++)_0x36c13f[_0x4715bb(0x5fd,'&F*#')](_0x40abc0[_0xc50746],_0x26b873),_0x26b873+=_0x40abc0[_0xc50746][_0x51dd26('xkxB',0x572)];function _0x4715bb(_0x19b3e5,_0x391324){return _0x5b7051(_0x391324,_0x19b3e5-0x473);}return _0x36c13f;}function _0x392121(_0x1b0d2b){for(var _0x4ad7dc=_0x1b0d2b[_0x2d061a('GGTR',0x8c1)]>>0x1,_0x3bde70=new Uint8Array(_0x4ad7dc),_0x42c17b=0x0;_0x42c17b<_0x4ad7dc;_0x42c17b++)_0x3bde70[_0x42c17b]=parseInt(_0x1b0d2b[_0x2d061a('u&yy',0x7a6)](_0x4b794b[_0x2d061a('#0MP',0x608)](0x2,_0x42c17b),0x2),0x10);function _0x2d061a(_0x22333c,_0x482e1a){return _0x5d3d33(_0x22333c,_0x482e1a-0x4df);}function _0x349773(_0x437158,_0x355c11){return _0x5d3d33(_0x355c11,_0x437158-0x3c);}return _0x3bde70;}function _0x5d3d33(_0x4f4d6e,_0x56daac){return _0x210ec9(_0x4f4d6e,_0x56daac- -0x5ab);}function _0x24ef56(_0x247a67){var _0x5f0f7c,_0x93aced='';function _0x282cc0(_0xd35d1f,_0x470513){return _0x5d3d33(_0xd35d1f,_0x470513- -0x1e8);}function _0x1e8d7b(_0x516486,_0x337a8e){return _0x5d3d33(_0x337a8e,_0x516486-0x4b1);}for(_0x5f0f7c=0x0;_0x4b794b[_0x282cc0('Mfaf',-0x15b)](_0x5f0f7c,_0x247a67[_0x282cc0('gp9v',0x1b)]);_0x5f0f7c++)_0x93aced+=_0x4b794b[_0x282cc0('GGTR',0x87)](_0x247a67[_0x5f0f7c]<0x10?'0':'',_0x247a67[_0x5f0f7c][_0x282cc0('WYGB',0x12d)](0x10));return _0x93aced;}var _0x84455=_0x4b794b[_0x5b7051('Wo[k',0x173)];function _0x5f1bcc(_0x389668){function _0x2972dc(_0x1a20cb,_0x1db1c2){return _0x5d3d33(_0x1db1c2,_0x1a20cb-0x25b);}var _0x1eb022,_0x8d439e='';for(_0x1eb022=0x0;_0x1eb022<_0x389668[_0x2972dc(0x781,'&(EQ')];_0x1eb022+=0x3){var _0x594ba9=_0x389668[_0x1eb022],_0x50ee03=_0x389668[_0x1eb022+0x1],_0x19f34c=_0x389668[_0x4b794b[_0x2972dc(0x609,'bN@9')](_0x1eb022,0x2)];_0x8d439e+=_0x84455[_0x4ca892(0x6b0,'H43F')](_0x4b794b[_0x4ca892(0x821,'srkF')](_0x594ba9,0x2)),_0x8d439e+=_0x84455[_0x2972dc(0x62e,'H43F')](_0x4b794b[_0x4ca892(0x60c,'chim')]((0x3&_0x594ba9)<<0x4,(_0x4b794b[_0x4ca892(0x3c7,'7d(1')](void 0x0,_0x50ee03)?0x0:_0x50ee03)>>0x4)),_0x8d439e+=void 0x0===_0x50ee03?'=':_0x84455[_0x2972dc(0x564,'bU[4')](_0x4b794b[_0x2972dc(0x6d2,'u&yy')](_0x4b794b[_0x2972dc(0x7ad,'!3ke')](_0x4b794b[_0x2972dc(0x4ac,'57[W')](0xf,_0x50ee03),0x2),(_0x4b794b[_0x4ca892(0x5d9,'9]k$')](void 0x0,_0x19f34c)?0x0:_0x19f34c)>>0x6)),_0x8d439e+=void 0x0===_0x19f34c?'=':_0x84455[_0x4ca892(0x4f6,'VIC2')](_0x4b794b[_0x4ca892(0x7aa,'Wo[k')](0x3f,_0x19f34c));}function _0x4ca892(_0x51055a,_0x2eba1f){return _0x5d3d33(_0x2eba1f,_0x51055a-0x2dd);}return _0x8d439e;}var _0x402727=function(){function _0x28a3c4(_0x1f8f98,_0x380a28){return _0x5b7051(_0x380a28,_0x1f8f98-0x5fd);}function _0xf06417(_0x4746a6,_0x41a25a){return _0x5b7051(_0x4746a6,_0x41a25a-0x4d7);}var _0x521d34,_0x194a12=[];for(_0x521d34=0x0;_0x4b794b[_0x28a3c4(0x9f4,'H43F')](_0x521d34,0x100);_0x521d34++)_0x194a12[_0xf06417('1vwM',0x464)](-0x1);for(_0x521d34=0x0;_0x521d34<0x40;_0x521d34++)_0x194a12[_0x84455[_0xf06417('WYGB',0x4ed)+'At'](_0x521d34)]=_0x521d34;return _0x194a12[0x3d]=0x0,_0x194a12;}(),_0x4a1d12=[0x7,0xc,0x11,0x16,0x7,0xc,0x11,0x16,0x7,0xc,0x11,0x16,0x7,0xc,0x11,0x16,0x5,0x9,0xe,0x14,0x5,0x9,0xe,0x14,0x5,0x9,0xe,0x14,0x5,0x9,0xe,0x14,0x4,0xb,0x10,0x17,0x4,0xb,0x10,0x17,0x4,0xb,0x10,0x17,0x4,0xb,0x10,0x17,0x6,0xa,0xf,0x15,0x6,0xa,0xf,0x15,0x6,0xa,0xf,0x15,0x6,0xa,0xf,0x15],_0x5d0ab4=[0xd76aa478,0xe8c7b756,0x242070db,0xc1bdceee,0xf57c0faf,0x4787c62a,0xa8304613,0xfd469501,0x698098d8,0x8b44f7af,0xffff5bb1,0x895cd7be,0x6b901122,0xfd987193,0xa679438e,0x49b40821,0xf61e2562,0xc040b340,0x265e5a51,0xe9b6c7aa,0xd62f105d,0x2441453,0xd8a1e681,0xe7d3fbc8,0x21e1cde6,0xc33707d6,0xf4d50d87,0x455a14ed,0xa9e3e905,0xfcefa3f8,0x676f02d9,0x8d2a4c8a,0xfffa3942,0x8771f681,0x6d9d6122,0xfde5380c,0xa4beea44,0x4bdecfa9,0xf6bb4b60,0xbebfbc70,0x289b7ec6,0xeaa127fa,0xd4ef3085,0x4881d05,0xd9d4d039,0xe6db99e5,0x1fa27cf8,0xc4ac5665,0xf4292244,0x432aff97,0xab9423a7,0xfc93a039,0x655b59c3,0x8f0ccc92,0xffeff47d,0x85845dd1,0x6fa87e4f,0xfe2ce6e0,0xa3014314,0x4e0811a1,0xf7537e82,0xbd3af235,0x2ad7d2bb,0xeb86d391];function _0x77ea09(_0xa83141){var _0xfbadaf=(_0x2d6aac('fck7',0x28)+_0x324616(0x16e,'^#s#'))[_0x2d6aac('kFo!',0x78)]('|');function _0x324616(_0x10f0cd,_0x2892e6){return _0x5b7051(_0x2892e6,_0x10f0cd-0x251);}var _0x2ef569=0x0;function _0x2d6aac(_0x4f03ba,_0x35e2e9){return _0x5b7051(_0x4f03ba,_0x35e2e9-0xdb);}while(!![]){switch(_0xfbadaf[_0x2ef569++]){case'0':_0x33fa5e[_0x324616(0x29a,'RIA6')+'2'](_0xe7c7de[_0x2d6aac('VIC2',0x199)]-0x8,_0x5f4188,!0x0),_0x33fa5e[_0x2d6aac('gp9v',0x3d)+'2'](_0x4b794b[_0x2d6aac('VCC1',0x494)](_0xe7c7de[_0x324616(0x5fe,'4p2R')],0x4),_0x81cd4e,!0x0);continue;case'1':return _0x202b7c[_0x324616(0x2b6,'bN@9')+'2'](0x0,_0x111b6d,!0x0),_0x202b7c[_0x2d6aac('bU[4',0x3a7)+'2'](0x4,_0x194ee8,!0x0),_0x202b7c[_0x2d6aac('Ri#$',0x3a1)+'2'](0x8,_0x373ce4,!0x0),_0x202b7c[_0x324616(0x4e3,'srkF')+'2'](0xc,_0x412e85,!0x0),_0x181a24;case'2':var _0x33fa5e=new DataView(_0xe7c7de[_0x2d6aac('&(EQ',-0x22)]);continue;case'3':var _0x181a24=new Uint8Array(0x10),_0x202b7c=new DataView(_0x181a24[_0x2d6aac('4p2R',0x334)]);continue;case'4':for(var _0x111b6d=0x67452301,_0x194ee8=0xefcdab89,_0x373ce4=0x98badcfe,_0x412e85=0x10325476,_0x554113=new Array(0x10),_0x54fe18=0x0;_0x54fe18<_0xe7c7de[_0x2d6aac('&Q3X',0x37e)];_0x54fe18+=0x40){for(var _0x36a0b7=0x0;_0x36a0b7<0x10;_0x36a0b7++)_0x554113[_0x36a0b7]=_0x33fa5e[_0x324616(0x186,')pR5')+'2'](_0x54fe18+_0x4b794b[_0x324616(0x1a4,'Re3l')](0x4,_0x36a0b7),!0x0);for(var _0x56af05=_0x111b6d,_0x597596=_0x194ee8,_0x4c0fd8=_0x373ce4,_0x2c1b0d=_0x412e85,_0x207fba=0x0;_0x4b794b[_0x324616(0x2bc,'H43F')](_0x207fba,0x40);_0x207fba++){var _0xd4ef40,_0x5660f0;_0x207fba<0x10?(_0xd4ef40=_0x597596&_0x4c0fd8|~_0x597596&_0x2c1b0d,_0x5660f0=_0x207fba):_0x4b794b[_0x2d6aac('#0MP',0x3ef)](_0x207fba,0x20)?(_0xd4ef40=_0x2c1b0d&_0x597596|_0x4b794b[_0x2d6aac('bN@9',0xec)](~_0x2c1b0d,_0x4c0fd8),_0x5660f0=_0x4b794b[_0x324616(0x55c,'kFo!')](_0x4b794b[_0x2d6aac('(s9N',0x371)](0x5*_0x207fba,0x1),0xf)):_0x207fba<0x30?(_0xd4ef40=_0x4b794b[_0x324616(0x45e,'Wo[k')](_0x4b794b[_0x2d6aac('GGTR',0x18)](_0x597596,_0x4c0fd8),_0x2c1b0d),_0x5660f0=0x3*_0x207fba+0x5&0xf):(_0xd4ef40=_0x4b794b[_0x324616(0x5dd,'^HDL')](_0x4c0fd8,_0x4b794b[_0x2d6aac('7d(1',0x274)](_0x597596,~_0x2c1b0d)),_0x5660f0=_0x4b794b[_0x324616(0x47a,'VCC1')](0x7,_0x207fba)&0xf),_0xd4ef40=_0x4b794b[_0x324616(0x4d3,'Fgn7')](_0x4b794b[_0x324616(0x479,'Dvj7')](_0xd4ef40,_0x56af05)+_0x5d0ab4[_0x207fba],_0x554113[_0x5660f0])>>>0x0,_0x56af05=_0x2c1b0d,_0x2c1b0d=_0x4c0fd8,_0x4c0fd8=_0x597596,_0x597596=_0x4b794b[_0x324616(0x17c,'&(EQ')](_0x4b794b[_0x324616(0x2fd,'Re3l')](_0x597596,_0x4b794b[_0x324616(0x4cf,'W&K^')](_0x4b794b[_0x2d6aac('gp9v',0x423)](_0x4b794b[_0x2d6aac('9]k$',0x136)](_0xd4ef40,_0x4a1d12[_0x207fba]),_0x4b794b[_0x324616(0x375,'E)B1')](_0xd4ef40,_0x4b794b[_0x324616(0x432,'chim')](0x20,_0x4a1d12[_0x207fba]))),0x0)),0x0);}_0x111b6d=_0x111b6d+_0x56af05>>>0x0,_0x194ee8=_0x194ee8+_0x597596>>>0x0,_0x373ce4=_0x4b794b[_0x2d6aac('yGdk',0x20d)](_0x373ce4+_0x4c0fd8,0x0),_0x412e85=_0x412e85+_0x2c1b0d>>>0x0;}continue;case'5':var _0x5de7cd=_0xa83141[_0x324616(0x295,'!3ke')],_0x5f4188=_0x4b794b[_0x2d6aac('3Az@',-0x2)](_0x5de7cd<<0x3,0x0),_0x81cd4e=_0x4b794b[_0x324616(0x345,'E)B1')](Math[_0x324616(0x217,'Mfaf')](_0x4b794b[_0x2d6aac('fQER',0x29e)](_0x5de7cd,0x20000000)),0x0),_0xe7c7de=new Uint8Array(_0x4b794b[_0x324616(0x5ab,'H43F')](_0x5de7cd,(_0x4b794b[_0x324616(0x19c,'u&yy')](_0x5de7cd,0x40)<0x38?0x38:0x78)-_0x5de7cd%0x40)+0x8);continue;case'6':_0xe7c7de[_0x2d6aac('9]k$',0x15e)](_0xa83141,0x0),_0xe7c7de[_0x5de7cd]=0x80;continue;}break;}}for(var _0x5273e9=[],_0x42fa59=0x0;_0x42fa59<0x40;_0x42fa59++)_0x5273e9[_0x5d3d33('Ri#$',0x413)](_0x4b794b[_0x5d3d33('^#s#',0x1e4)](_0x42fa59,0x10)?0x79cc4519:0x7a879d8a);function _0x42903d(_0x47480c,_0x489458){function _0x2c188c(_0x17561e,_0x41d1d1){return _0x5d3d33(_0x17561e,_0x41d1d1-0x31b);}function _0x14bf95(_0xfb004c,_0xd81715){return _0x5d3d33(_0xfb004c,_0xd81715-0x56e);}return _0x4b794b[_0x2c188c('Os^F',0x651)](0x0,_0x489458&=0x1f)?_0x4b794b[_0x14bf95('chim',0xa0d)](_0x47480c,0x0):(_0x4b794b[_0x14bf95('Wg9$',0x8f1)](_0x47480c,_0x489458)|_0x47480c>>>0x20-_0x489458)>>>0x0;}function _0x37e7d9(_0x4c7872){function _0xf8a5db(_0x1d14ad,_0x5b5706){return _0x5d3d33(_0x1d14ad,_0x5b5706-0x30a);}var _0x38f0ef=(_0x319483(0x632,'K%bV')+_0x319483(0x97f,'Ri#$'))[_0xf8a5db('VIC2',0x84d)]('|'),_0x86ffb1=0x0;function _0x319483(_0x54cbc0,_0x397df5){return _0x5d3d33(_0x397df5,_0x54cbc0-0x5ba);}while(!![]){switch(_0x38f0ef[_0x86ffb1++]){case'0':var _0x467d61=function(_0x2edfb5){return(_0x2edfb5^_0x42903d(_0x2edfb5,0x9)^_0x42903d(_0x2edfb5,0x11))>>>0x0;},_0xdf9f04=function(_0x1e509f){return(_0x1e509f^_0x42903d(_0x1e509f,0xf)^_0x42903d(_0x1e509f,0x17))>>>0x0;},_0x15c1f7=_0x4c7872[_0x319483(0x726,'3Az@')],_0x493121=_0x15c1f7<<0x3>>>0x0,_0x99b75a=_0x4b794b[_0xf8a5db('1vwM',0x75d)](Math[_0xf8a5db('fck7',0x7a7)](_0x15c1f7/0x20000000),0x0),_0x3dec69=new Uint8Array(_0x15c1f7+_0x4b794b[_0xf8a5db('VCC1',0x538)](_0x4b794b[_0x319483(0x990,'7d(1')](_0x15c1f7%0x40,0x38)?0x38:0x78,_0x4b794b[_0xf8a5db('57[W',0x751)](_0x15c1f7,0x40))+0x8);continue;case'1':for(var _0x22ca3f=[0x7380166f,0x4914b2b9,0x172442d7,0xda8a0600,0xa96f30bc,0x163138aa,0xe38dee4d,0xb0fb0e4e],_0x283639=new Array(0x44),_0x245fc3=new Array(0x40),_0xc55aa2=0x0;_0x4b794b[_0x319483(0x7c8,'#0MP')](_0xc55aa2,_0x3dec69[_0x319483(0x903,'u&yy')]);_0xc55aa2+=0x40){var _0x30f014=(_0xf8a5db('VCC1',0x7ff)+_0x319483(0x667,'Dvj7'))[_0x319483(0x9f7,'!3ke')]('|'),_0x309e71=0x0;while(!![]){switch(_0x30f014[_0x309e71++]){case'0':var _0x29a9fe;continue;case'1':for(_0x29a9fe=0x0;_0x4b794b[_0x319483(0x689,'!3ke')](_0x29a9fe,0x40);_0x29a9fe++)_0x245fc3[_0x29a9fe]=_0x4b794b[_0xf8a5db('Dvj7',0x570)](_0x283639[_0x29a9fe],_0x283639[_0x29a9fe+0x4])>>>0x0;continue;case'2':for(_0x29a9fe=0x10;_0x4b794b[_0xf8a5db('kFo!',0x57d)](_0x29a9fe,0x44);_0x29a9fe++)_0x283639[_0x29a9fe]=_0x4b794b[_0x319483(0x611,'^HDL')](_0x4b794b[_0xf8a5db('xkxB',0x862)](_0x4b794b[_0xf8a5db('&Q3X',0x709)](_0xdf9f04(_0x283639[_0x4b794b[_0x319483(0xad2,'K%bV')](_0x29a9fe,0x10)]^_0x283639[_0x29a9fe-0x9]^_0x4b794b[_0x319483(0x922,'TwcV')](_0x42903d,_0x283639[_0x29a9fe-0x3],0xf)),_0x42903d(_0x283639[_0x4b794b[_0xf8a5db('^#s#',0x776)](_0x29a9fe,0xd)],0x7)),_0x283639[_0x29a9fe-0x6]),0x0);continue;case'3':_0x22ca3f[0x0]^=_0x3cc27b,_0x22ca3f[0x1]^=_0x1552eb,_0x22ca3f[0x2]^=_0x4b79c4,_0x22ca3f[0x3]^=_0x45434e,_0x22ca3f[0x4]^=_0x478df6,_0x22ca3f[0x5]^=_0x441981,_0x22ca3f[0x6]^=_0x2debb6,_0x22ca3f[0x7]^=_0x1398e4;continue;case'4':for(_0x29a9fe=0x0;_0x4b794b[_0x319483(0x856,'VCC1')](_0x29a9fe,0x10);_0x29a9fe++)_0x283639[_0x29a9fe]=_0x14fef1[_0xf8a5db('^#s#',0x4bb)+'2'](_0xc55aa2+0x4*_0x29a9fe,!0x1);continue;case'5':for(var _0x3cc27b=_0x22ca3f[0x0],_0x1552eb=_0x22ca3f[0x1],_0x4b79c4=_0x22ca3f[0x2],_0x45434e=_0x22ca3f[0x3],_0x478df6=_0x22ca3f[0x4],_0x441981=_0x22ca3f[0x5],_0x2debb6=_0x22ca3f[0x6],_0x1398e4=_0x22ca3f[0x7],_0x3eb1ef=0x0;_0x3eb1ef<0x40;_0x3eb1ef++){var _0x273b5b=_0x42903d(_0x4b794b[_0xf8a5db('H43F',0x625)](_0x4b794b[_0x319483(0x8f4,')pR5')](_0x42903d,_0x3cc27b,0xc)+_0x478df6,_0x42903d(_0x5273e9[_0x3eb1ef],_0x3eb1ef))>>>0x0,0x7),_0x502697=_0x4b794b[_0x319483(0x9fe,'TwcV')](_0x3eb1ef,0x10)?(_0x478df6^_0x441981^_0x2debb6)>>>0x0:_0x4b794b[_0xf8a5db('yGdk',0x3ff)](_0x4b794b[_0xf8a5db('k[CW',0x5fa)](_0x478df6,_0x441981),~_0x478df6&_0x2debb6)>>>0x0,_0x5af7bb=_0x4b794b[_0x319483(0x879,'#0MP')](_0x4b794b[_0x319483(0x822,'(s9N')](_0x4b794b[_0xf8a5db('gp9v',0x63e)](_0x4b794b[_0x319483(0x99a,'Ri#$')](_0x3eb1ef<0x10?_0x4b794b[_0x319483(0x905,'#LOp')](_0x4b794b[_0x319483(0x6a0,'&(EQ')](_0x3cc27b,_0x1552eb)^_0x4b79c4,0x0):_0x4b794b[_0x319483(0x690,'Re3l')](_0x3cc27b&_0x1552eb|_0x4b794b[_0xf8a5db('yGdk',0x77d)](_0x3cc27b,_0x4b79c4),_0x4b794b[_0xf8a5db('Dvj7',0x761)](_0x1552eb,_0x4b79c4))>>>0x0,_0x45434e),_0x4b794b[_0x319483(0xafb,'Z$VX')](_0x273b5b^_0x42903d(_0x3cc27b,0xc),0x0)),_0x245fc3[_0x3eb1ef]),0x0),_0x4eb03c=_0x4b794b[_0xf8a5db('W&K^',0x6da)](_0x4b794b[_0xf8a5db('Mfaf',0x73a)](_0x502697+_0x1398e4+_0x273b5b,_0x283639[_0x3eb1ef]),0x0);_0x45434e=_0x4b79c4,_0x4b79c4=_0x42903d(_0x1552eb,0x9),_0x1552eb=_0x3cc27b,_0x3cc27b=_0x5af7bb,_0x1398e4=_0x2debb6,_0x2debb6=_0x42903d(_0x441981,0x13),_0x441981=_0x478df6,_0x478df6=_0x467d61(_0x4eb03c);}continue;}break;}}continue;case'2':var _0x14fef1=new DataView(_0x3dec69[_0xf8a5db('Ri#$',0x4e3)]);continue;case'3':_0x14fef1[_0xf8a5db('Ri#$',0x6e7)+'2'](_0x4b794b[_0xf8a5db('VIC2',0x6b9)](_0x3dec69[_0x319483(0xafa,'Os^F')],0x8),_0x99b75a,!0x1),_0x14fef1[_0xf8a5db('xkxB',0x596)+'2'](_0x4b794b[_0x319483(0x6ee,'gp9v')](_0x3dec69[_0x319483(0x8af,'#0MP')],0x4),_0x493121,!0x1);continue;case'4':_0x3dec69[_0x319483(0x754,'9]k$')](_0x4c7872,0x0),_0x3dec69[_0x15c1f7]=0x80;continue;case'5':return _0x4a0fd9;case'6':for(var _0x4a0fd9=new Uint8Array(0x20),_0x4eb73a=new DataView(_0x4a0fd9[_0x319483(0x656,'chim')]),_0x24cf6b=0x0;_0x24cf6b<0x8;_0x24cf6b++)_0x4eb73a[_0xf8a5db('k[CW',0x4a2)+'2'](0x4*_0x24cf6b,_0x22ca3f[_0x24cf6b],!0x1);continue;}break;}}var _0x559be1=function(){var _0x437dff=_0x4b794b[_0x48960a(0x711,'^#s#')][_0x48960a(0x76d,'^HDL')]('|'),_0x3d3009=0x0;function _0x5d8c5e(_0xb62cc7,_0x4e01a6){return _0x5b7051(_0x4e01a6,_0xb62cc7-0x440);}function _0x48960a(_0x142822,_0x3ad305){return _0x5b7051(_0x3ad305,_0x142822-0x6e0);}while(!![]){switch(_0x437dff[_0x3d3009++]){case'0':return _0x4a7cb2[0x0]=0x63,_0x4a7cb2;case'1':var _0x39591c={'ypJmv':function(_0x170456,_0xfed017){return _0x170456&_0xfed017;},'HHPMf':function(_0x4afecd,_0x49dab6){return _0x4afecd<<_0x49dab6;}};continue;case'2':for(_0x24d2cb=0x0;_0x4b794b[_0x5d8c5e(0x859,'bU[4')](_0x24d2cb,0x100);_0x24d2cb++)_0x4a7cb2[_0x48960a(0x9e5,'Dvj7')](0x0);continue;case'3':var _0x24d2cb,_0x4a7cb2=[];continue;case'4':var _0x17579e=function(_0x4a8ee4,_0x1acc62){function _0x52491e(_0x2fd981,_0x4ea6be){return _0x5d8c5e(_0x2fd981-0x227,_0x4ea6be);}function _0x2b5498(_0x2d3d4b,_0xf9b757){return _0x5d8c5e(_0xf9b757-0x62,_0x2d3d4b);}return _0x39591c[_0x52491e(0x889,'#0MP')](0xff,_0x39591c[_0x2b5498('Wg9$',0x44d)](_0x4a8ee4,_0x1acc62)|_0x4a8ee4>>>0x8-_0x1acc62);},_0x5bb639=0x1,_0x2c7fb4=0x1;continue;case'5':do{_0x2c7fb4^=_0x4b794b[_0x48960a(0x6e5,'1vwM')](_0x4b794b[_0x48960a(0xa6a,'E)B1')](_0x2c7fb4,0x1),0xff),_0x2c7fb4^=_0x2c7fb4<<0x2&0xff,0x80&(_0x2c7fb4^=_0x4b794b[_0x48960a(0x7b2,'Jrjc')](_0x2c7fb4<<0x4,0xff))&&(_0x2c7fb4^=0x9),_0x2c7fb4&=0xff,_0x4a7cb2[_0x5bb639=0xff&_0x4b794b[_0x5d8c5e(0x805,'Fgn7')](_0x4b794b[_0x5d8c5e(0x819,'9]k$')](_0x5bb639,_0x4b794b[_0x48960a(0x942,'TwcV')](_0x5bb639<<0x1,0xff)),0x80&_0x5bb639?0x1b:0x0)]=_0x4b794b[_0x5d8c5e(0x5fc,'#LOp')](0xff,_0x4b794b[_0x5d8c5e(0x85f,'Fgn7')](_0x4b794b[_0x48960a(0x7b5,'srkF')](_0x4b794b[_0x5d8c5e(0x4dd,'&(EQ')](_0x2c7fb4,_0x4b794b[_0x5d8c5e(0x820,'W&K^')](_0x17579e,_0x2c7fb4,0x1))^_0x17579e(_0x2c7fb4,0x2),_0x4b794b[_0x48960a(0x782,'yGdk')](_0x17579e,_0x2c7fb4,0x3)),_0x17579e(_0x2c7fb4,0x4))^0x63);}while(_0x4b794b[_0x48960a(0xa2a,'Mfaf')](0x1,_0x5bb639));continue;}break;}}(),_0x2841ca=[0x1,0x2,0x4,0x8,0x10,0x20,0x40,0x80,0x1b,0x36];function _0x495b67(_0x54d94a){function _0x3cb39f(_0x5e350a,_0x3b9eac){return _0x5b7051(_0x3b9eac,_0x5e350a- -0xc8);}function _0x419d9c(_0x37f9bd,_0x104761){return _0x5b7051(_0x37f9bd,_0x104761- -0xab);}return 0xff&_0x4b794b[_0x3cb39f(0x244,'Mfaf')](_0x54d94a<<0x1,_0x4b794b[_0x3cb39f(-0xc0,'VIC2')](0x80,_0x54d94a)?0x1b:0x0);}function _0xc1908d(_0x1d5e75,_0x8b451d){var _0x2b1919,_0x18888b=new Uint8Array(0x10);function _0xfd8da7(_0x14c45d,_0x54b2b8){return _0x5b7051(_0x14c45d,_0x54b2b8-0x6d5);}for(_0x2b1919=0x0;_0x4b794b[_0xfd8da7('Fgn7',0xa63)](_0x2b1919,0x10);_0x2b1919++)_0x18888b[_0x2b1919]=_0x8b451d[_0x2b1919]^_0x1d5e75[_0x2b1919];for(var _0x360c44=0x1;_0x4b794b[_0xfd8da7('^#s#',0x6ce)](_0x360c44,0xa);_0x360c44++){for(var _0x4d8b5e=new Uint8Array(0x10),_0x475dca=0x0;_0x4b794b[_0x403699('Mfaf',0x5ca)](_0x475dca,0x4);_0x475dca++)for(var _0x1dfb8f=0x0;_0x4b794b[_0xfd8da7('bU[4',0x7c4)](_0x1dfb8f,0x4);_0x1dfb8f++)_0x4d8b5e[_0x1dfb8f+0x4*_0x475dca]=_0x559be1[_0x18888b[_0x4b794b[_0x403699('VCC1',0x977)](_0x1dfb8f,_0x4b794b[_0x403699('yGdk',0x833)](0x4,_0x4b794b[_0x403699('Os^F',0xa98)](_0x475dca,_0x1dfb8f)&0x3))]];if(0xa!==_0x360c44)for(var _0x1c6dff=0x0;_0x4b794b[_0x403699('Jrjc',0x70c)](_0x1c6dff,0x4);_0x1c6dff++){var _0x1debea=_0x4d8b5e[_0x4b794b[_0x403699('&(EQ',0x735)](0x4,_0x1c6dff)],_0x5ef873=_0x4d8b5e[_0x4b794b[_0xfd8da7('Mfaf',0x979)](0x4,_0x1c6dff)+0x1],_0x4517cd=_0x4d8b5e[_0x4b794b[_0xfd8da7('^HDL',0x97e)](_0x4b794b[_0xfd8da7('&F*#',0xa03)](0x4,_0x1c6dff),0x2)],_0x453f1e=_0x4d8b5e[_0x4b794b[_0xfd8da7('!3ke',0x9ea)](0x4*_0x1c6dff,0x3)],_0x240521=_0x1debea^_0x5ef873^_0x4517cd^_0x453f1e;_0x18888b[_0x4b794b[_0x403699(')pR5',0x90b)](0x4,_0x1c6dff)]=_0x4b794b[_0xfd8da7('E)B1',0x8ca)](_0x1debea,_0x240521)^_0x4b794b[_0x403699('Wg9$',0x6d9)](_0x495b67,_0x4b794b[_0xfd8da7('q^S&',0xa2b)](_0x1debea,_0x5ef873)),_0x18888b[_0x4b794b[_0xfd8da7('yGdk',0xaeb)](_0x4b794b[_0xfd8da7('yGdk',0x70d)](0x4,_0x1c6dff),0x1)]=_0x5ef873^_0x240521^_0x4b794b[_0x403699('(s9N',0x659)](_0x495b67,_0x5ef873^_0x4517cd),_0x18888b[_0x4b794b[_0x403699('xkxB',0x939)](_0x4b794b[_0x403699('srkF',0x9df)](0x4,_0x1c6dff),0x2)]=_0x4b794b[_0xfd8da7('fck7',0x64d)](_0x4517cd^_0x240521,_0x4b794b[_0x403699('^HDL',0x5de)](_0x495b67,_0x4b794b[_0xfd8da7('Wo[k',0x77b)](_0x4517cd,_0x453f1e))),_0x18888b[_0x4b794b[_0xfd8da7('bU[4',0x6e1)](0x4*_0x1c6dff,0x3)]=_0x4b794b[_0x403699('kFo!',0x7f3)](_0x453f1e,_0x240521)^_0x4b794b[_0xfd8da7('E)B1',0x6e4)](_0x495b67,_0x4b794b[_0xfd8da7('chim',0x8b1)](_0x453f1e,_0x1debea));}else _0x18888b[_0x403699('&(EQ',0x7a4)](_0x4d8b5e);for(_0x2b1919=0x0;_0x2b1919<0x10;_0x2b1919++)_0x18888b[_0x2b1919]^=_0x1d5e75[_0x4b794b[_0xfd8da7(')pR5',0x939)](_0x4b794b[_0x403699('Fgn7',0x853)](0x10,_0x360c44),_0x2b1919)];}function _0x403699(_0x2d51dd,_0x572637){return _0x5b7051(_0x2d51dd,_0x572637-0x681);}return _0x8b451d[_0x403699('H43F',0x84d)](_0x18888b),_0x8b451d;}function _0x5b7051(_0x480098,_0x5b49eb){return _0x210ec9(_0x480098,_0x5b49eb- -0x6c2);}function _0x3265c6(_0x42c27d,_0x21d13e,_0x55684c){function _0xeda7d(_0x7606d2,_0x229793){return _0x5b7051(_0x7606d2,_0x229793-0xf5);}function _0x361ffa(_0x4bdb83,_0x20e6d5){return _0x5b7051(_0x4bdb83,_0x20e6d5-0x55b);}var _0x3aa332=_0x4b794b[_0x361ffa('9]k$',0x807)][_0x361ffa('yGdk',0x47b)]('|'),_0x5b2998=0x0;while(!![]){switch(_0x3aa332[_0x5b2998++]){case'0':for(var _0x4c80a6=new Uint8Array(_0x21d13e),_0x6afd15=new Uint8Array(_0x4372ee[_0x361ffa('WYGB',0x5b2)]),_0x42a04a=0x0;_0x42a04a<_0x4372ee[_0x361ffa('Dvj7',0x5c4)];_0x42a04a+=0x10){for(var _0x52a387=new Uint8Array(0x10),_0xd77653=0x0;_0xd77653<0x10;_0xd77653++)_0x52a387[_0xd77653]=_0x4372ee[_0x4b794b[_0x361ffa('Z$VX',0x6dc)](_0x42a04a,_0xd77653)]^_0x4c80a6[_0xd77653];_0xc1908d(_0x19deb0,_0x52a387),_0x6afd15[_0xeda7d('#0MP',0x46d)](_0x52a387,_0x42a04a),_0x4c80a6=_0x52a387;}continue;case'1':for(var _0x1a5f1c=_0x55684c[_0xeda7d('Os^F',0x51e)];_0x4b794b[_0x361ffa('^#s#',0x910)](_0x1a5f1c,_0x4372ee[_0xeda7d('!3ke',0x139)]);_0x1a5f1c++)_0x4372ee[_0x1a5f1c]=_0x163311;continue;case'2':var _0x19deb0=function(_0x194ab5){var _0x31261c=new Uint8Array(0xb0);_0x31261c[_0x2e26cd(0x752,'k[CW')](_0x194ab5,0x0);function _0x19e6a4(_0x234218,_0x37d8b2){return _0x361ffa(_0x234218,_0x37d8b2-0xd6);}function _0x2e26cd(_0x3cecd3,_0x9ee3fd){return _0x361ffa(_0x9ee3fd,_0x3cecd3-0xa2);}for(var _0x2a20bd=0x10,_0x55fd67=0x0;_0x2a20bd<0xb0;_0x2a20bd+=0x4){var _0x399cae=_0x31261c[_0x2a20bd-0x4],_0x440451=_0x31261c[_0x4b794b[_0x2e26cd(0x970,'kFo!')](_0x2a20bd,0x3)],_0x3163a8=_0x31261c[_0x4b794b[_0x19e6a4('#LOp',0x723)](_0x2a20bd,0x2)],_0x4cc63c=_0x31261c[_0x4b794b[_0x19e6a4('#0MP',0x875)](_0x2a20bd,0x1)];if(_0x4b794b[_0x2e26cd(0x59f,'Dvj7')](_0x2a20bd%0x10,0x0)){var _0x52649d=_0x399cae;_0x399cae=_0x559be1[_0x440451]^_0x2841ca[_0x55fd67++],_0x440451=_0x559be1[_0x3163a8],_0x3163a8=_0x559be1[_0x4cc63c],_0x4cc63c=_0x559be1[_0x52649d];}_0x31261c[_0x2a20bd]=_0x4b794b[_0x19e6a4('&Q3X',0x9e2)](_0x31261c[_0x4b794b[_0x2e26cd(0x8ae,'Os^F')](_0x2a20bd,0x10)],_0x399cae),_0x31261c[_0x2a20bd+0x1]=_0x4b794b[_0x2e26cd(0x56f,')pR5')](_0x31261c[_0x2a20bd-0xf],_0x440451),_0x31261c[_0x2a20bd+0x2]=_0x4b794b[_0x2e26cd(0x86b,'kFo!')](_0x31261c[_0x2a20bd-0xe],_0x3163a8),_0x31261c[_0x4b794b[_0x19e6a4('gp9v',0x84e)](_0x2a20bd,0x3)]=_0x31261c[_0x2a20bd-0xd]^_0x4cc63c;}return _0x31261c;}(_0x42c27d),_0x163311=0x10-_0x55684c[_0xeda7d('GGTR',0x3c0)]%0x10,_0x4372ee=new Uint8Array(_0x4b794b[_0xeda7d('VCC1',0x506)](_0x55684c[_0xeda7d('kFo!',0x292)],_0x163311));continue;case'3':_0x4372ee[_0x361ffa('E)B1',0x91e)](_0x55684c,0x0);continue;case'4':return _0x6afd15;}break;}}function _0x331d84(_0x44d3c7,_0x365d93){var _0x542547=_0x44d3c7[0x0],_0x52a862=_0x44d3c7[0x1];function _0x337a5e(_0x46d259,_0x2f8743){return _0x5d3d33(_0x46d259,_0x2f8743-0x248);}if(0x0===(_0x365d93&=0x3f))return[_0x542547,_0x52a862];if(0x20===_0x365d93)return[_0x52a862,_0x542547];function _0x192719(_0xe6060e,_0x292528){return _0x5d3d33(_0x292528,_0xe6060e-0x110);}if(_0x365d93<0x20)return[_0x4b794b[_0x337a5e('bN@9',0x5bb)](_0x4b794b[_0x192719(0x1cd,'&F*#')](_0x4b794b[_0x192719(0x1c0,'^#s#')](_0x542547,_0x365d93),_0x52a862>>>_0x4b794b[_0x337a5e('Jrjc',0x54a)](0x20,_0x365d93)),0x0),_0x4b794b[_0x192719(0x1ea,'3Az@')](_0x4b794b[_0x192719(0x5b7,'Jrjc')](_0x52a862,_0x365d93),_0x4b794b[_0x337a5e('Os^F',0x6f9)](_0x542547,0x20-_0x365d93))>>>0x0];var _0x34ed09=_0x4b794b[_0x192719(0x632,'&Q3X')](_0x365d93,0x20);return[(_0x4b794b[_0x192719(0x3b3,'9]k$')](_0x52a862,_0x34ed09)|_0x4b794b[_0x337a5e('bN@9',0x512)](_0x542547,_0x4b794b[_0x192719(0x40d,'Fgn7')](0x20,_0x34ed09)))>>>0x0,(_0x542547<<_0x34ed09|_0x52a862>>>0x20-_0x34ed09)>>>0x0];}function _0x4d00ef(_0x320fa4,_0x129462){function _0x3a3e2b(_0x4acdce,_0xdbab99){return _0x5b7051(_0x4acdce,_0xdbab99-0x5c2);}return _0x4b794b[_0x3a3e2b('Ri#$',0x81f)](_0x331d84,_0x320fa4,0x40-(0x3f&_0x129462)&0x3f);}function _0x2895d1(_0x158ebc,_0x3be3c1){function _0x3f1ce3(_0x326743,_0x2bbe58){return _0x5d3d33(_0x326743,_0x2bbe58-0x281);}function _0x2fea5b(_0x59845b,_0xd0df62){return _0x5d3d33(_0xd0df62,_0x59845b- -0x46);}return[_0x4b794b[_0x3f1ce3('4p2R',0x4f9)](_0x158ebc[0x0]^_0x3be3c1[0x0],0x0),_0x4b794b[_0x2fea5b(0x127,'Jrjc')](_0x158ebc[0x1],_0x3be3c1[0x1])>>>0x0];}function _0x31837d(_0x118c85,_0x48d0b0){function _0x4d3bcb(_0x98755d,_0xc20a2b){return _0x5b7051(_0xc20a2b,_0x98755d- -0xcc);}function _0x1e04bd(_0x30df8b,_0x2a6463){return _0x5b7051(_0x2a6463,_0x30df8b-0x286);}return[_0x4b794b[_0x1e04bd(0x64c,'4p2R')](_0x4b794b[_0x1e04bd(0x28a,'H43F')](_0x118c85[0x0],_0x48d0b0[0x0]),0x0),_0x4b794b[_0x1e04bd(0x5c2,'1vwM')](_0x4b794b[_0x1e04bd(0x461,'bN@9')](_0x118c85[0x1],_0x48d0b0[0x1]),0x0)];}function _0x48c7ff(_0x2be4a4){return[~_0x2be4a4[0x0]>>>0x0,~_0x2be4a4[0x1]>>>0x0];}function _0x1cf4c5(_0x53471a,_0x49cc78){var _0x923642=_0x53471a[0x1]+_0x49cc78[0x1];function _0x142fe7(_0x4f551d,_0x123439){return _0x5b7051(_0x4f551d,_0x123439-0xff);}return[_0x53471a[0x0]+_0x49cc78[0x0]+(_0x923642>=0x100000000?0x1:0x0)>>>0x0,_0x4b794b[_0x142fe7('q^S&',0x1bf)](_0x923642,0x0)];}function _0x337a97(_0x18e470){function _0xc2fd1f(_0x14cb22,_0x57133b){return _0x5d3d33(_0x14cb22,_0x57133b-0x548);}for(var _0x57e740=[],_0xab8729=0x0;_0x4b794b[_0x7ee938(0x8c9,'VCC1')](_0x4b794b[_0x7ee938(0x98b,'Fgn7')](_0xab8729,0x8),_0x18e470[_0xc2fd1f('bU[4',0x71a)]);_0xab8729+=0x8){var _0x18b186=_0x4b794b[_0xc2fd1f('H43F',0x9fe)](_0x18e470[_0xab8729]|_0x18e470[_0x4b794b[_0x7ee938(0x4d9,'^HDL')](_0xab8729,0x1)]<<0x8|_0x18e470[_0xab8729+0x2]<<0x10,_0x4b794b[_0x7ee938(0x465,'Ri#$')](_0x18e470[_0x4b794b[_0xc2fd1f('Re3l',0xa5e)](_0xab8729,0x3)],0x18)),_0xfdc601=_0x18e470[_0xab8729+0x4]|_0x18e470[_0xab8729+0x5]<<0x8|_0x4b794b[_0x7ee938(0x750,'Fgn7')](_0x18e470[_0xab8729+0x6],0x10)|_0x4b794b[_0x7ee938(0x9a8,'E)B1')](_0x18e470[_0xab8729+0x7],0x18);_0x57e740[_0xc2fd1f('7d(1',0x83f)]([_0x4b794b[_0xc2fd1f('kFo!',0xa1a)](_0xfdc601,0x0),_0x4b794b[_0x7ee938(0x58a,'#0MP')](_0x18b186,0x0)]);}function _0x7ee938(_0x9a0610,_0x4ad4f1){return _0x5d3d33(_0x4ad4f1,_0x9a0610-0x45a);}return _0x57e740;}function _0x8d8223(_0x1d7d8c){for(var _0x86dc62=new Uint8Array(_0x4b794b[_0x9ae21(0x3ac,'^HDL')](0x8,_0x1d7d8c[_0x9ae21(0x4e9,'3Az@')])),_0xf48927=0x0;_0xf48927<_0x1d7d8c[_0x9ae21(0x479,'Mfaf')];_0xf48927++){var _0x206c5d=_0x1d7d8c[_0xf48927],_0x23dc68=0x8*_0xf48927;_0x86dc62[_0x23dc68]=_0x4b794b[_0x2f92f0(0x44c,'&Q3X')](0xff,_0x206c5d[0x1]),_0x86dc62[_0x4b794b[_0x9ae21(0x5b1,'K%bV')](_0x23dc68,0x1)]=_0x4b794b[_0x9ae21(0x5b9,'fQER')](_0x206c5d[0x1],0x8)&0xff,_0x86dc62[_0x4b794b[_0x2f92f0(0x2a1,'Dvj7')](_0x23dc68,0x2)]=_0x4b794b[_0x2f92f0(0x302,'fck7')](_0x206c5d[0x1]>>>0x10,0xff),_0x86dc62[_0x4b794b[_0x9ae21(0x585,'gp9v')](_0x23dc68,0x3)]=_0x4b794b[_0x2f92f0(0x372,'^HDL')](_0x4b794b[_0x2f92f0(0x71e,'Z$VX')](_0x206c5d[0x1],0x18),0xff),_0x86dc62[_0x23dc68+0x4]=0xff&_0x206c5d[0x0],_0x86dc62[_0x4b794b[_0x9ae21(0x8b0,'C*[7')](_0x23dc68,0x5)]=_0x4b794b[_0x2f92f0(0x2b6,'&Q3X')](_0x206c5d[0x0]>>>0x8,0xff),_0x86dc62[_0x4b794b[_0x2f92f0(0x644,'fck7')](_0x23dc68,0x6)]=_0x206c5d[0x0]>>>0x10&0xff,_0x86dc62[_0x23dc68+0x7]=_0x4b794b[_0x9ae21(0x663,'!3ke')](_0x4b794b[_0x2f92f0(0x38e,'Z$VX')](_0x206c5d[0x0],0x18),0xff);}function _0x2f92f0(_0x110a7c,_0x40ea19){return _0x5d3d33(_0x40ea19,_0x110a7c-0x286);}function _0x9ae21(_0x3900e2,_0x5054f7){return _0x5d3d33(_0x5054f7,_0x3900e2-0x37d);}return _0x86dc62;}function _0xa4e7e6(_0xe457cf){function _0xb383b(_0x444d7a,_0x549718){return _0x5d3d33(_0x444d7a,_0x549718-0x17d);}function _0x3ed74e(_0xf6afa4,_0x529e6b){return _0x5d3d33(_0x529e6b,_0xf6afa4-0x287);}var _0x4ec607=0x10-_0x4b794b[_0x3ed74e(0x59d,'&Q3X')](_0xe457cf[_0x3ed74e(0x649,'H43F')],0x10),_0x3fae70=new Uint8Array(_0x4b794b[_0x3ed74e(0x43f,'7d(1')](_0xe457cf[_0x3ed74e(0x367,'RIA6')],_0x4ec607));_0x3fae70[_0xb383b('^HDL',0x56f)](_0xe457cf,0x0);for(var _0x487714=_0xe457cf[_0xb383b('xkxB',0x1a2)];_0x4b794b[_0xb383b('xkxB',0x66b)](_0x487714,_0x3fae70[_0xb383b('Ri#$',0x2d7)]);_0x487714++)_0x3fae70[_0x487714]=_0x4ec607;return _0x3fae70;}function _0x2b9e0f(_0xcd00ec,_0x2846e7){function _0x24358f(_0x270479,_0x73ad9b){return _0x5b7051(_0x270479,_0x73ad9b-0x2a9);}function _0x25be2d(_0x2fc24d,_0x1f04f5){return _0x5b7051(_0x1f04f5,_0x2fc24d-0x636);}for(var _0x2c6e24=function(_0x5c44de){for(var _0x5e0f3c=_0x4b794b[_0xf8013('k[CW',0x362)](_0x337a97,_0x5c44de);_0x5e0f3c[_0xf8013('yGdk',0x405)]<0x48;){var _0xa7109d=_0x5e0f3c[_0xf8013('RIA6',0x194)],_0x57431f=_0x2895d1(_0x4d00ef(_0x5e0f3c[_0xa7109d-0x1],0x3),_0x5e0f3c[_0x4b794b[_0xf8013('&Q3X',0x237)](_0xa7109d,0x3)]),_0xcf7087=(_0xa7109d-0x4)%0x3e,_0x3feb82=_0xcf7087<0x20?_0x4b794b[_0x1b8d2e('9]k$',0x66)](0x46d678b,_0xcf7087)&0x1:_0x4b794b[_0x1b8d2e('#0MP',0x337)](0x3dc94c3a,_0x4b794b[_0x1b8d2e('bU[4',0x43e)](_0xcf7087,0x20))&0x1,_0x4042af=_0x4b794b[_0xf8013('!3ke',0x1f4)](_0x2895d1,_0x4b794b[_0x1b8d2e('Ri#$',0x2ea)](_0x2895d1,_0x4b794b[_0x1b8d2e('^#s#',0x228)](_0x48c7ff,_0x5e0f3c[_0xa7109d-0x4]),_0x57431f),_0x2895d1(_0x4d00ef(_0x57431f,0x1),[0x0,_0x3feb82]));_0x5e0f3c[_0xf8013('yGdk',0x241)](_0x4b794b[_0x1b8d2e('57[W',0x269)](_0x2895d1,_0x4042af,[0x0,0x3]));}function _0xf8013(_0x47698b,_0x46204b){return _0x1d0a(_0x46204b- -0x132,_0x47698b);}function _0x1b8d2e(_0xda65f0,_0x1b829f){return _0x1d0a(_0x1b829f- -0x1d2,_0xda65f0);}return _0x5e0f3c;}(_0x2846e7),_0x4ae19c=new Uint8Array(_0xcd00ec[_0x24358f('Ri#$',0x2ec)]),_0x56bc7c=0x0;_0x56bc7c<_0xcd00ec[_0x25be2d(0x8d9,'&Q3X')];_0x56bc7c+=0x10){for(var _0x11e6aa=_0x4b794b[_0x25be2d(0x93d,'q^S&')](_0x337a97,_0xcd00ec[_0x25be2d(0x84f,'^HDL')](_0x56bc7c,_0x56bc7c+0x10)),_0x190f1a=_0x11e6aa[0x0],_0x2032cd=_0x11e6aa[0x1],_0x1aca9e=0x0;_0x4b794b[_0x24358f('#0MP',0x1c0)](_0x1aca9e,_0x2c6e24[_0x24358f('fQER',0x62b)]);_0x1aca9e++){var _0x5c5db6=_0x2895d1(_0x4b794b[_0x24358f('Ri#$',0x506)](_0x31837d,_0x331d84(_0x2032cd,0x1),_0x4b794b[_0x24358f('E)B1',0x1b2)](_0x331d84,_0x2032cd,0x8)),_0x331d84(_0x2032cd,0x2)),_0x588fc8=_0x2895d1(_0x4b794b[_0x25be2d(0x856,'9]k$')](_0x2895d1,_0x190f1a,_0x5c5db6),_0x2c6e24[_0x1aca9e]);_0x190f1a=_0x2032cd,_0x2032cd=_0x588fc8;}_0x4ae19c[_0x24358f('#0MP',0x621)](_0x8d8223([_0x190f1a,_0x2032cd]),_0x56bc7c);}return _0x4ae19c;}function _0x1a450c(_0x1a2e8f,_0x5b065f,_0xd3025,_0x83b5f6){function _0x5679c4(_0x45499e,_0x490082){return _0x5d3d33(_0x490082,_0x45499e-0x501);}for(var _0x4bd9c4=_0x4b794b[_0xda69(0x4e2,'xkxB')](_0x337a97,_0x4a9347(_0x4b794b[_0xda69(0x9ef,'57[W')](_0x24ef56,_0x77ea09(_0x217cce([_0x5b065f,_0x4b794b[_0x5679c4(0x77f,'#LOp')](_0x4a9347,_0x4b794b[_0x5679c4(0x8f1,'WYGB')](String,_0xd3025))]))))),_0x3ba471=_0x4bd9c4[_0xda69(0x580,'C*[7')](0x1),_0x517902=[_0x4bd9c4[0x0]],_0x968821=0x0;_0x968821<0x21;_0x968821++){var _0x23e2e1=_0x2895d1(_0x4b794b[_0xda69(0x859,'yGdk')](_0x1cf4c5,_0x4b794b[_0xda69(0x5df,'^#s#')](_0x4d00ef,_0x3ba471[_0x968821],0x8),_0x517902[_0x968821]),[0x0,_0x968821]);_0x3ba471[_0x5679c4(0x73e,'&F*#')](_0x23e2e1),_0x517902[_0x5679c4(0x794,'W&K^')](_0x2895d1(_0x23e2e1,_0x4b794b[_0x5679c4(0x793,'Dvj7')](_0x331d84,_0x517902[_0x968821],0x3)));}function _0xda69(_0x5f01c9,_0x547a2f){return _0x5d3d33(_0x547a2f,_0x5f01c9-0x4ba);}for(var _0x36f2a5=_0xa4e7e6(_0x4a9347(_0x4b794b[_0x5679c4(0x996,'Fgn7')](_0x4b794b[_0xda69(0x4e0,'#LOp')](_0x4b794b[_0xda69(0x4f5,'RIA6')](_0x1a2e8f,'-')+_0x83b5f6,'-'),_0xd3025))),_0x4d0739=[],_0xf6e236=0x0;_0x4b794b[_0xda69(0x663,'bN@9')](_0xf6e236,_0x36f2a5[_0xda69(0x554,'E)B1')]);_0xf6e236+=0x10){for(var _0x48511c=_0x337a97(_0x36f2a5[_0x5679c4(0x7eb,'chim')](_0xf6e236,_0xf6e236+0x10)),_0x7f05fd=_0x48511c[0x0],_0x5bc235=_0x48511c[0x1],_0x43a793=0x0;_0x43a793<_0x517902[_0x5679c4(0x9c5,'4p2R')];_0x43a793++)_0x5bc235=_0x2895d1(_0x1cf4c5(_0x4b794b[_0x5679c4(0x9ab,'Jrjc')](_0x4d00ef,_0x5bc235,0x8),_0x7f05fd),_0x517902[_0x43a793]),_0x7f05fd=_0x2895d1(_0x4b794b[_0xda69(0x750,'&(EQ')](_0x331d84,_0x7f05fd,0x3),_0x5bc235);_0x4d0739[_0xda69(0x67e,'3Az@')](_0x8d8223([_0x7f05fd,_0x5bc235]));}return _0x5f1bcc(_0x217cce([_0x5b065f][_0xda69(0x8a1,'Dvj7')](_0x4d0739)));}function _0x30618a(_0x2058bb){var _0x44a6b7=_0x4b794b[_0x4acfc0(0x46a,'Wo[k')](Number(_0x2058bb),0x0),_0x4671d1=[];function _0x4acfc0(_0x1369d4,_0x3d6b18){return _0x5d3d33(_0x3d6b18,_0x1369d4-0x427);}do{var _0x2b5284=_0x4b794b[_0x4acfc0(0x57f,')pR5')](0x7f,_0x44a6b7);_0x44a6b7>>>=0x7,_0x4671d1[_0x4acfc0(0x5eb,'3Az@')](_0x4b794b[_0x4acfc0(0x667,'E)B1')](_0x2b5284,_0x44a6b7?0x80:0x0));}while(_0x44a6b7);function _0x419d48(_0x3ae80c,_0x26773d){return _0x5d3d33(_0x26773d,_0x3ae80c-0xa9);}return new Uint8Array(_0x4671d1);}function _0x12dcce(_0x4ed1d9){for(var _0x1f862e=[],_0x439166=Object[_0x543ae0('k[CW',0xa00)](_0x4ed1d9),_0x2cbe1d=0x0;_0x2cbe1d<_0x439166[_0x543ae0('VIC2',0x6f5)];_0x2cbe1d++){var _0xe4ed51=Number(_0x439166[_0x2cbe1d]),_0x16bc1f=_0x4ed1d9[_0x439166[_0x2cbe1d]];if(_0x51f181(-0x4d,'#0MP')==typeof _0x16bc1f)_0x1f862e[_0x543ae0('&F*#',0x75d)](_0x30618a(0x8*_0xe4ed51),_0x4b794b[_0x51f181(0x2a3,'chim')](_0x30618a,_0x16bc1f));else{var _0x563af4=_0x4b794b[_0x543ae0('xkxB',0x5d7)](_0x543ae0('^#s#',0x84b),typeof _0x16bc1f)?_0x4a9347(_0x16bc1f):_0x16bc1f instanceof Uint8Array?_0x16bc1f:_0x4b794b[_0x51f181(0xdc,'&Q3X')](_0x12dcce,_0x16bc1f);_0x1f862e[_0x543ae0('57[W',0x95f)](_0x4b794b[_0x51f181(0x29a,'(s9N')](_0x30618a,0x8*_0xe4ed51+0x2),_0x4b794b[_0x543ae0('u&yy',0x881)](_0x30618a,_0x563af4[_0x543ae0('RIA6',0x600)]),_0x563af4);}}function _0x51f181(_0x229170,_0x32e877){return _0x5d3d33(_0x32e877,_0x229170- -0x60);}function _0x543ae0(_0x198f30,_0x2a70b4){return _0x5d3d33(_0x198f30,_0x2a70b4-0x520);}return _0x4b794b[_0x51f181(0x17e,'bU[4')](_0x217cce,_0x1f862e);}function _0x30ba1d(_0x19cc88,_0xe7684e){function _0x234d6f(_0x4492c8,_0x578c97){return _0x5d3d33(_0x4492c8,_0x578c97- -0x19);}function _0x38ed69(_0x87c524,_0x239ad2){return _0x5d3d33(_0x239ad2,_0x87c524- -0x5f);}for(var _0x55f91a=_0x4b794b[_0x234d6f('#0MP',0x100)](String,_0x19cc88||'')[_0x234d6f('VCC1',-0x12)]('&'),_0x344737=0x0;_0x344737<_0x55f91a[_0x234d6f('9]k$',0x2f6)];_0x344737++){var _0x37d2aa=_0x55f91a[_0x344737][_0x234d6f('H43F',0x421)]('=');if(_0x4b794b[_0x234d6f(')pR5',0x345)](_0x37d2aa,0x0)){if(_0x4b794b[_0x38ed69(0x199,'^HDL')](_0x55f91a[_0x344737],_0xe7684e))return'';}else{if(_0x55f91a[_0x344737][_0x234d6f('kFo!',0x239)](0x0,_0x37d2aa)===_0xe7684e)return decodeURIComponent(_0x55f91a[_0x344737][_0x234d6f('!3ke',0x2b)](_0x37d2aa+0x1));}}return'';}var _0x268b4b=_0x4b794b[_0x5d3d33('kFo!',0x44a)](_0x392121,_0x4b794b[_0x5b7051('^#s#',0x192)]),_0x500748=null;function _0x4fad02(_0x4b2026,_0x3c393c,_0x1e4d99,_0x6b22cc,_0x2c830f,_0x11dc57){function _0x4ac6c(_0x45a231,_0x482fb7){return _0x5b7051(_0x482fb7,_0x45a231-0x46e);}for(var _0x113776=_0x3c393c[_0x4ac6c(0x4b2,'!3ke')]?_0x77ea09(_0x3c393c):new Uint8Array(0x10),_0x497099=_0x4b2026?_0x4b794b[_0x5f4b34('Wo[k',0x7d3)](_0x4a9347,_0x4b2026):new Uint8Array(0x10),_0x2bc056=_0x4b794b[_0x4ac6c(0x4cd,'Wo[k')](_0x12dcce,{0x1:0x40401252,0x2:0x2,0x3:_0x6b22cc>>>0x0,0x4:String(_0x2c830f),0x5:_0x4b794b[_0x5f4b34('Dvj7',0x758)](_0x30ba1d,_0x4b2026,_0x4b794b[_0x4ac6c(0x598,'57[W')]),0x6:_0x4b794b[_0x5f4b34('7d(1',0x460)](String,_0x11dc57),0x7:_0x30ba1d(_0x4b2026,_0x4b794b[_0x4ac6c(0x4d0,'&F*#')]),0x8:_0x5f4b34('GGTR',0x456)+_0x4ac6c(0x5b0,'H43F')+_0x4ac6c(0x4b6,'VCC1'),0x9:0x8080a40,0xa:new Uint8Array(0x8),0xb:0x0,0xc:_0x4b794b[_0x4ac6c(0x4fd,'fck7')](0x2,_0x1e4d99),0xd:_0x37e7d9(_0x113776)[_0x5f4b34('E)B1',0x363)](0x0,0x6),0xe:_0x37e7d9(_0x497099)[_0x4ac6c(0x3e7,'3Az@')](0x0,0x6),0xf:{0x1:0x1,0x2:0x1,0x3:0x1,0x7:0xc792eccc},0x10:'',0x14:_0x4b794b[_0x4ac6c(0x84a,'TwcV')],0x15:0x2e2,0x17:{0x1:_0x4ac6c(0x8aa,'C*[7'),0x2:0x2004,0x4:0x80e0d800},0x19:0x2}),_0x2a71d0=(_0x500748||(_0x500748=_0x37e7d9(_0x217cce([_0x268b4b,_0x392121(_0x4ac6c(0x595,'9]k$')),_0x268b4b]))),_0x500748),_0x14081c=_0x4b794b[_0x5f4b34('Dvj7',0x331)](_0x217cce,[_0x4b794b[_0x4ac6c(0x3de,'^HDL')](_0x392121,_0x5f4b34('VCC1',0x837)+_0x5f4b34('fck7',0x727)),_0x2b9e0f(_0xa4e7e6(_0x2bc056),_0x2a71d0)]),_0x160bdb=0x8;_0x4b794b[_0x5f4b34('Mfaf',0x828)](_0x160bdb,_0x14081c[_0x5f4b34('WYGB',0x493)]);_0x160bdb++)_0x14081c[_0x160bdb]^=_0x14081c[_0x4b794b[_0x4ac6c(0x3dc,'1vwM')](_0x160bdb,0x8)];for(var _0x36aa8c=new Uint8Array(_0x14081c[_0x5f4b34('Fgn7',0x478)]),_0x2ef71e=0x0;_0x4b794b[_0x5f4b34('#LOp',0x447)](_0x2ef71e,_0x14081c[_0x5f4b34('q^S&',0x5fd)]);_0x2ef71e++)_0x36aa8c[_0x2ef71e]=_0x14081c[_0x4b794b[_0x4ac6c(0x853,'C*[7')](_0x4b794b[_0x5f4b34('Ri#$',0x423)](_0x14081c[_0x4ac6c(0x774,'^HDL')],0x1),_0x2ef71e)];var _0x12e4b7=_0x217cce([_0x392121(_0x4ac6c(0x5bc,'&(EQ')+_0x4ac6c(0x49a,'GGTR')+'18'),_0x36aa8c,_0x4a9347('ao')]),_0xd49119=_0x3265c6(_0x4b794b[_0x5f4b34('&Q3X',0x5eb)](_0x77ea09,_0x268b4b[_0x5f4b34('57[W',0x36e)](0x0,0x10)),_0x77ea09(_0x268b4b[_0x4ac6c(0x3e7,'3Az@')](0x10)),_0x12e4b7);function _0x5f4b34(_0xca7b1,_0x2e4f33){return _0x5b7051(_0xca7b1,_0x2e4f33-0x43c);}return _0x5f1bcc(_0x217cce([_0x392121(_0x5f4b34('bU[4',0x737)),_0xd49119]));}var _0x39ccb9=0x6013f964;function _0x1ca671(_0x2bba34){var _0x5cc806=0x0;for(_0x2bba34>>>=0x0;_0x2bba34;)_0x5cc806+=_0x4b794b[_0x5be36b(0x4b3,'K%bV')](0x1,_0x2bba34),_0x2bba34>>>=0x1;function _0x5be36b(_0x41d732,_0x249784){return _0x5b7051(_0x249784,_0x41d732-0x30c);}return _0x5cc806;}return{'sign':function(_0x2a1d3a,_0x43a679){var _0xd04add=_0x4b794b[_0x215790('xkxB',0x8dc)][_0x215790('4p2R',0x935)]('|');function _0x215790(_0x5c10d6,_0x701e23){return _0x5d3d33(_0x5c10d6,_0x701e23-0x41b);}var _0x489a01=0x0;function _0x191423(_0x5f4443,_0x578796){return _0x5d3d33(_0x5f4443,_0x578796- -0x2);}while(!![]){switch(_0xd04add[_0x489a01++]){case'0':var _0x1d98a=Math[_0x215790('C*[7',0x5fb)](_0x4b794b[_0x215790('Fgn7',0x4f7)](0x7fffffff,Math[_0x191423('u&yy',0x185)]())),_0x29fff3=_0x43a679?_0x4a9347(_0x43a679):new Uint8Array(0x0),_0x420bbd=String(_0x2a1d3a)[_0x215790('Re3l',0x590)]('?'),_0x2c619c=_0x4b794b[_0x215790('C*[7',0x61b)](_0x420bbd,0x0)?'':_0x4b794b[_0x191423('Re3l',0x33b)](String,_0x2a1d3a)[_0x215790('^#s#',0x763)](_0x420bbd+0x1),_0x4cac34=_0x2c619c[_0x215790('K%bV',0x672)]('#');continue;case'1':_0x4cac34>=0x0&&(_0x2c619c=_0x2c619c[_0x191423('fQER',0x44f)](0x0,_0x4cac34));continue;case'2':var _0x258a41={'x-argus':_0x4fad02(_0x2c619c,_0x29fff3,_0xc3ceca,_0x1d98a,0xbe0,_0x39ccb9),'x-ladon':_0x4b794b[_0x191423('yGdk',0x2c2)](_0x1a450c,_0xc3ceca,_0x3bf310,0xbe0,_0x39ccb9),'x-khronos':_0x4b794b[_0x215790('^HDL',0x82b)](String,_0xc3ceca),'x-ss-req-ticket':_0x4b794b[_0x215790('Jrjc',0x61f)](String,_0x1f7aa2)};continue;case'3':return _0x29fff3[_0x191423('&F*#',0x25a)]&&(_0x258a41[_0x4b794b[_0x191423('&F*#',0x303)]]=_0x4b794b[_0x215790('Wo[k',0x5c7)](_0x24ef56,_0x4b794b[_0x215790('Dvj7',0x425)](_0x77ea09,_0x29fff3))),_0x258a41;case'4':for(var _0x1f7aa2=Date[_0x191423('4p2R',0x30c)](),_0xc3ceca=Math[_0x191423('4p2R',0x559)](_0x4b794b[_0x215790('(s9N',0x68f)](_0x1f7aa2,0x3e8)),_0x3bf310=new Uint8Array(0x4),_0x300947=0x0;_0x4b794b[_0x215790('gp9v',0x86f)](_0x300947,0x4);_0x300947++)_0x3bf310[_0x300947]=_0x4b794b[_0x215790('!3ke',0x462)](0xff,Math[_0x191423('57[W',0x506)](0x100*Math[_0x215790('Wg9$',0x8c7)]()));continue;}break;}},'deriveKey':function(_0x1b7920){function _0x578443(_0x52b7a7,_0x54c590){return _0x5d3d33(_0x54c590,_0x52b7a7-0x16e);}var _0x232732={'nnJSg':_0x4b794b[_0x578443(0x4f7,'Mfaf')],'MQusH':function(_0x51ced1,_0xf38400){function _0x5c2b72(_0x45bdbc,_0x648d55){return _0x578443(_0x648d55-0x235,_0x45bdbc);}return _0x4b794b[_0x5c2b72('Wo[k',0x4b6)](_0x51ced1,_0xf38400);},'UeVmE':function(_0x1a1651,_0x4898a7){function _0x435be4(_0x31990a,_0x2d5003){return _0x578443(_0x2d5003-0x33a,_0x31990a);}return _0x4b794b[_0x435be4('Ri#$',0x987)](_0x1a1651,_0x4898a7);},'SddfI':function(_0x1aec76,_0x3e9f7e){function _0xd363b4(_0x2be7e4,_0x426cbe){return _0x578443(_0x2be7e4- -0x357,_0x426cbe);}return _0x4b794b[_0xd363b4(0x250,'Ri#$')](_0x1aec76,_0x3e9f7e);},'cCRfe':function(_0x33bd07,_0x17f3a1){return _0x33bd07&_0x17f3a1;},'HTsLU':function(_0x38af04,_0x376b3c){function _0x3f8e33(_0x565b44,_0x10bb8b){return _0x578443(_0x10bb8b- -0x359,_0x565b44);}return _0x4b794b[_0x3f8e33('&(EQ',-0x140)](_0x38af04,_0x376b3c);},'hjgyO':function(_0x5d4ab6,_0x1fe029){function _0x5e3174(_0x814ef9,_0x3af1ff){return _0x578443(_0x3af1ff-0x1fb,_0x814ef9);}return _0x4b794b[_0x5e3174('TwcV',0x532)](_0x5d4ab6,_0x1fe029);},'sTWrp':function(_0x5019db,_0x281ac2){function _0x36989c(_0x326cf8,_0x47518a){return _0x578443(_0x47518a- -0x14d,_0x326cf8);}return _0x4b794b[_0x36989c('(s9N',0x226)](_0x5019db,_0x281ac2);},'VsWES':function(_0x12c647,_0x1b35dc){function _0x48d044(_0x5ea67e,_0x24bef9){return _0x578443(_0x24bef9-0xed,_0x5ea67e);}return _0x4b794b[_0x48d044('q^S&',0x323)](_0x12c647,_0x1b35dc);},'infwu':function(_0xe3a9c1,_0x355366){return _0xe3a9c1<<_0x355366;},'DXUCx':function(_0xcbe923,_0x569c66){function _0x5264e7(_0xb6fc2d,_0x4b5ba4){return _0x578443(_0x4b5ba4- -0x13f,_0xb6fc2d);}return _0x4b794b[_0x5264e7('xkxB',0x92)](_0xcbe923,_0x569c66);}};function _0xe4241e(_0x1fb10b,_0x104558){return _0x5d3d33(_0x104558,_0x1fb10b-0x314);}if(!_0x1b7920)return'';try{var _0x45541d=_0x4b794b[_0x578443(0x28b,'TwcV')][_0xe4241e(0x5a8,'7d(1')]('|'),_0x34d7a9=0x0;while(!![]){switch(_0x45541d[_0x34d7a9++]){case'0':var _0x5e7593=function(_0x381081){var _0x595f30=_0x232732[_0x423dff(0x4e3,'7d(1')][_0x423dff(0x217,'xkxB')]('|');function _0x5849a9(_0x2b3aca,_0x408837){return _0x578443(_0x408837-0xf,_0x2b3aca);}function _0x423dff(_0x97c7aa,_0x57b56d){return _0x578443(_0x97c7aa- -0x35,_0x57b56d);}var _0x8a9cbf=0x0;while(!![]){switch(_0x595f30[_0x8a9cbf++]){case'0':var _0x4ed929,_0x284cae=_0x232732[_0x5849a9('#LOp',0x1eb)](_0x232732[_0x5849a9('Re3l',0x1db)](0x4,_0x1af6ab[_0x5849a9('Fgn7',0x2d0)]%0x4),0x4);continue;case'1':return new Uint8Array(_0x3a8c9f);case'2':for(var _0x3a8c9f=[],_0xc1a179=0x0;_0x232732[_0x5849a9('&F*#',0x468)](_0xc1a179,_0x1af6ab[_0x5849a9('GGTR',0x55f)]);_0xc1a179+=0x4){var _0x26073a=0x3f&_0x402727[_0x1af6ab[_0x423dff(0x5c2,'E)B1')+'At'](_0xc1a179)],_0x49db93=_0x232732[_0x5849a9('fQER',0x579)](0x3f,_0x402727[_0x1af6ab[_0x5849a9('E)B1',0x606)+'At'](_0xc1a179+0x1)]),_0x51b952=_0x232732[_0x5849a9('4p2R',0x525)](0x3f,_0x402727[_0x1af6ab[_0x5849a9('!3ke',0x24d)+'At'](_0x232732[_0x423dff(0x3aa,'VIC2')](_0xc1a179,0x2))]),_0x2b4c46=0x3f&_0x402727[_0x1af6ab[_0x5849a9('Z$VX',0x33c)+'At'](_0xc1a179+0x3)];_0x3a8c9f[_0x5849a9('&Q3X',0x301)](_0x26073a<<0x2|_0x49db93>>0x4),'='!==_0x1af6ab[_0x423dff(0x612,'Ri#$')](_0x232732[_0x423dff(0x539,'&Q3X')](_0xc1a179,0x2))&&_0x3a8c9f[_0x5849a9('Re3l',0x557)](_0x232732[_0x423dff(0x4f2,'WYGB')]((0xf&_0x49db93)<<0x4,_0x232732[_0x423dff(0x44a,'srkF')](_0x51b952,0x2))),_0x232732[_0x423dff(0x607,'gp9v')]('=',_0x1af6ab[_0x423dff(0x689,'GGTR')](_0xc1a179+0x3))&&_0x3a8c9f[_0x5849a9('gp9v',0x2de)](_0x232732[_0x423dff(0x439,'u&yy')](0x3&_0x51b952,0x6)|_0x2b4c46);}continue;case'3':var _0x1af6ab=String(_0x381081||'')[_0x423dff(0x3f9,'Wo[k')](/[\r\n\s]/g,'');continue;case'4':if(!_0x1af6ab)return new Uint8Array(0x0);continue;case'5':for(_0x4ed929=0x0;_0x232732[_0x423dff(0x552,'u&yy')](_0x4ed929,_0x284cae);_0x4ed929++)_0x1af6ab+='=';continue;}break;}}(_0x1b7920);continue;case'1':for(var _0x5d068d=_0x5e7593[_0xe4241e(0x5c7,'1vwM')](0x1,0x1+_0x4c81b5)[_0x578443(0x577,'Dvj7')](0x0),_0x4d0abe=_0x5d068d[_0x578443(0x4fd,'57[W')](0x0),_0x426710=0x55,_0x1c5037=0xf6,_0x1616b9=0x0;_0x4b794b[_0x578443(0x247,'H43F')](_0x1616b9,_0x4d0abe[_0x578443(0x18f,'Wo[k')]);_0x1616b9++){var _0x47d0e7,_0x1101ce=_0x4d0abe[_0x1616b9];0x1&_0x1616b9?_0x47d0e7=_0x1101ce:(_0x47d0e7=_0x426710,_0x426710=_0x1c5037,_0x1c5037=_0x1101ce),_0x5d068d[_0x1616b9]=_0x4b794b[_0x578443(0x429,'Ri#$')](_0x4b794b[_0xe4241e(0x495,'Z$VX')](_0x426710,_0x1101ce)-_0x1ca671(_0x1616b9),0x15)&0xff,_0x426710=_0x47d0e7;}continue;case'2':if(_0x4b794b[_0xe4241e(0x560,'Os^F')](_0x4c81b5,0x21)||_0x4c81b5+0x1>_0x5e7593[_0x578443(0x340,'bU[4')])return'';continue;case'3':for(var _0x453277='',_0x3c7079=0x1;_0x4b794b[_0xe4241e(0x520,'WYGB')](_0x3c7079,0x21);_0x3c7079++)_0x453277+=String[_0x578443(0x6c7,'GGTR')+_0xe4241e(0x531,'Dvj7')](_0x5d068d[_0x3c7079]);continue;case'4':return /^[0-9a-fA-F]{32}$/[_0x578443(0x6c8,'VCC1')](_0x453277)?_0x453277[_0x578443(0x49c,'TwcV')+_0xe4241e(0x4f3,'!3ke')]():'';case'5':if(_0x5e7593[_0x578443(0x5d2,'7d(1')]<0x3)return'';continue;case'6':var _0x4c81b5=_0x4b794b[_0x578443(0x5d7,')pR5')](_0x5e7593[_0xe4241e(0x38a,'TwcV')]-(_0x4b794b[_0xe4241e(0x556,'^#s#')](_0x5e7593[0x0],_0x5e7593[0x1])^_0x5e7593[0x2]),0x2f);continue;}break;}}catch(_0x42bbb1){return'';}}};}(),PLUGIN_VERSION=_0x2fa38d(0x130,'bU[4'),UA=_0x210ec9('yGdk',0xa3c)+_0x2fa38d(0x3c5,'Fgn7')+_0x210ec9('VIC2',0x87a)+_0x210ec9('9]k$',0x8d3)+_0x2fa38d(0x47d,'yGdk')+_0x2fa38d(0x415,'9]k$')+_0x2fa38d(0x2be,'bU[4')+_0x2fa38d(0x83,'WYGB')+_0x2fa38d(0x4d6,'WYGB')+_0x210ec9('&Q3X',0x74e)+_0x2fa38d(0x49,'Jrjc')+_0x2fa38d(0x1a7,'VCC1')+_0x210ec9('C*[7',0xb01)+_0x210ec9('Wo[k',0xa76)+_0x2fa38d(0x18f,')pR5')+_0x210ec9('fQER',0x9c3)+_0x2fa38d(0x362,'fck7')+_0x210ec9('yGdk',0x6f1)+'6',HOST_API_A=_0x210ec9('chim',0x9a8)+_0x2fa38d(0x10f,'1vwM')+_0x210ec9('#0MP',0x912)+_0x210ec9('Mfaf',0x94b)+_0x2fa38d(0x94,'Wg9$'),HOST_API_B=_0x2fa38d(0x2c6,'57[W')+_0x2fa38d(0x23f,'#0MP')+_0x2fa38d(0x3,'fQER')+_0x210ec9('57[W',0x972)+_0x2fa38d(-0x9,'RIA6'),HOST_LITE_B=_0x2fa38d(0x8,'W&K^')+_0x2fa38d(0x111,'Ri#$')+_0x2fa38d(0x18c,')pR5')+_0x210ec9('Jrjc',0x5bc)+_0x2fa38d(0x77,'&(EQ')+'m',HOST_SITE=_0x210ec9('1vwM',0x628)+_0x2fa38d(0x2b9,'WYGB')+_0x2fa38d(0x4e0,'#LOp'),HOST_M_SITE=_0x210ec9('Ri#$',0x822)+_0x2fa38d(0x1c5,')pR5')+_0x2fa38d(0x2ab,'bU[4'),MEDIA_URL_ALLOW_RE=/^https:\/\/v\d+(?:-[a-z0-9]+)*-novelfm\.novelfmvod\.com\//,SEARCH_PAGE_SIZE=0x14,TOP_LIST_PAGE_SIZE=0x32,SOURCE_TIMEOUT=0x1770,RACE_TIMEOUT=0xbb8,SSR_TIMEOUT=0x1770,RESOLVE_BUDGET_MS=0x1f40,FORCE_PLAIN=!0x1,resolveDeadlineAt=0x0;function RESOLVE_DEADLINE(){return resolveDeadlineAt;}var TOP_CACHE_TTL=0x1499700,SSR_PAGE_CACHE_TTL=0x927c0;function stdParams(){function _0x614edf(_0x34453c,_0x88b5f1){return _0x2fa38d(_0x34453c-0x371,_0x88b5f1);}var _0xb352a9={'rfXxT':function(_0x2c6811,_0x495e83){return _0x2c6811+_0x495e83;},'ErVoZ':_0x614edf(0x63e,'bN@9')+_0x614edf(0x49b,'Re3l')+_0x614edf(0x75a,'C*[7')+_0x614edf(0x3c8,'WYGB')+_0x45a7b3(0x231,'Mfaf')+_0x45a7b3(0x19a,'(s9N')+_0x45a7b3(0x302,'Wo[k')+_0x614edf(0x42f,'9]k$')+_0x45a7b3(0x1fe,'yGdk')+_0x45a7b3(0x151,'#LOp')+_0x45a7b3(0x2b5,'K%bV')+_0x45a7b3(0x414,'VIC2')+_0x614edf(0x608,'VCC1')+_0x614edf(0x5a1,'9]k$')+_0x614edf(0x80b,'K%bV')+_0x614edf(0x8aa,'4p2R')+_0x614edf(0x5cd,'fck7')+_0x614edf(0x650,'Wg9$')+_0x614edf(0x840,'chim')+_0x614edf(0x36b,'H43F')+_0x614edf(0x790,'VCC1')+_0x45a7b3(0x1f2,'4p2R')+_0x45a7b3(0x2cb,'3Az@')+_0x614edf(0x755,'&Q3X')+_0x614edf(0x3f5,'&F*#')+_0x614edf(0x798,'7d(1')+_0x45a7b3(0x547,'&F*#')+_0x45a7b3(0x211,'K%bV')+_0x614edf(0x40c,'#0MP')+_0x614edf(0x37a,'H43F')+_0x614edf(0x444,'GGTR')+_0x614edf(0x7bc,'k[CW')+_0x614edf(0x7ca,'Dvj7')+_0x614edf(0x4f5,'(s9N')+_0x45a7b3(0x5f2,'srkF')+_0x614edf(0x68c,'3Az@')+_0x614edf(0x580,'q^S&')+_0x614edf(0x848,'&Q3X')+_0x45a7b3(0x527,'#0MP')+_0x45a7b3(0x1d8,'&Q3X')+_0x45a7b3(0x190,'9]k$')+_0x614edf(0x779,'3Az@')+_0x614edf(0x4b9,'chim')+_0x614edf(0x38b,'GGTR')+_0x614edf(0x560,')pR5')+_0x45a7b3(0x5a3,'u&yy')+_0x614edf(0x46c,'TwcV')+_0x45a7b3(0x167,'GGTR')+_0x614edf(0x53d,'xkxB')+_0x614edf(0x7be,'#0MP')+_0x614edf(0x5a5,'Ri#$')+_0x45a7b3(0x3bf,'srkF')};function _0x45a7b3(_0x67f267,_0x2b3d3){return _0x2fa38d(_0x67f267-0x14c,_0x2b3d3);}return _0xb352a9[_0x45a7b3(0x58b,'Wg9$')](_0x45a7b3(0x421,'&F*#')+_0x45a7b3(0x331,'Dvj7')+_0x45a7b3(0x14a,'VCC1')+_0x45a7b3(0x282,'(s9N')+_0x45a7b3(0x3c4,'VCC1')+_0x45a7b3(0x358,'K%bV')+_0x614edf(0x38d,'Ri#$')+Date[_0x614edf(0x533,'^#s#')](),_0xb352a9[_0x614edf(0x758,'WYGB')]);}function liteParams(){function _0xcc9aaa(_0x2f1dca,_0x51412b){return _0x210ec9(_0x51412b,_0x2f1dca- -0x66a);}function _0x87a32e(_0x454c79,_0x490bf7){return _0x210ec9(_0x454c79,_0x490bf7- -0x592);}return _0xcc9aaa(0x47e,'7d(1')+_0x87a32e('bN@9',0x11f)+_0x87a32e('VIC2',0x38e)+_0x87a32e(')pR5',0x218)+_0xcc9aaa(0x393,'#LOp')+_0xcc9aaa(0x336,'kFo!')+Date[_0x87a32e('gp9v',0x128)]()+(_0xcc9aaa(0x372,'srkF')+_0x87a32e('7d(1',0x2dc)+_0xcc9aaa(0x122,'&F*#')+_0x87a32e('yGdk',0x99)+_0xcc9aaa(0x2d9,'Z$VX')+_0x87a32e('Wo[k',0x4d2)+_0x87a32e('Dvj7',0x164)+_0x87a32e('W&K^',0x4c1)+_0xcc9aaa(0x65,'fQER')+_0xcc9aaa(0x23f,'srkF')+_0xcc9aaa(0x82,'RIA6')+_0x87a32e('VIC2',0x198)+_0xcc9aaa(-0x1f,'3Az@')+_0x87a32e('srkF',0x21b)+_0x87a32e('C*[7',0xd8)+_0xcc9aaa(0x154,'3Az@')+_0xcc9aaa(0x2a5,'VIC2')+_0xcc9aaa(0x34c,'q^S&')+_0x87a32e('VIC2',0xeb)+_0xcc9aaa(0x6d,'E)B1')+_0x87a32e('bU[4',0x11b)+_0xcc9aaa(0x11b,'Wo[k')+_0x87a32e('C*[7',0x28e)+_0xcc9aaa(0x387,'Fgn7')+_0xcc9aaa(0x3b9,'C*[7')+_0x87a32e('Re3l',0x3ff)+_0x87a32e('RIA6',0x231)+_0x87a32e('fck7',0x4f)+_0x87a32e('Wo[k',0xc1)+_0x87a32e('VCC1',0x560)+_0x87a32e('yGdk',0x52a)+_0x87a32e('&(EQ',0x433)+_0x87a32e('Dvj7',0x131)+_0xcc9aaa(0xc9,'fck7')+_0x87a32e('TwcV',0x7a)+_0xcc9aaa(0x39e,'TwcV')+_0xcc9aaa(0x48a,'Mfaf')+_0x87a32e('Mfaf',0xa7)+_0x87a32e('H43F',0x118));}function _0x1902(){var _0x12cacd=['5BIa77++W7hdQX3MNjOs6AkE','WRerlSoCWQFcOmoqWP4','WP/cO2FdVrtcRa4','W6ZcHCktvKukFry','DgddLCo/W7ypjq','vfbEWRev','dejGWRRcHI9jW6K','WOK+ceFcReGqya','fCoyvmouW7e','W6ldQGddTIC','WR7dQZFdUJjhpuO','A2RdK8oIW7m','WOBcIhPOqG','W4RcNCkKWRf4','ndldH0C','WPiWWP8Z','oCoyqmox','55Qu5zgk5y6r5Qkt6AQQ','55EE6i+C54oR5Q+D5QwT','fSoQCepdMSoaW7v3','aNhcJeHinNL5','W6BcHSkBW4ddOG','WQlcO8ojWPZcMmoUWPu7','A2ddLSoGW7yljq','v0LeWRO','WP7cRhf+FH0','WO4opfJcPa','CSo/nhm','xrWLWQZcMILuW5u','6zMw5PEN5O+S5OcZ5yEn5zUc6jgE772m','WP8sW5CAfa','BSkCWQhdO10','WR8sFWRcPmkHW6nu','WRNcLe8V','pWbkW79Z','WQjDomoI5OQe6kk5WPa7','u8kYW4VdMHKL','ptrJW6zYWOC2WRy','avBcJX/dVa','WQr0DmkmW78','uSkLWOZcSci','vHxcRSkZyJVdOmos','W5FdOJ7dHHJcQKRcHq','E388WOGJWPXYW68','vSkhWQ/dQeW','WOVcQxHmW78ovIG','zCkfWQpcNde','tu9DWOq6','zvbQWRddKCkVuSk5','xaPWWP1UWOBdPq','hYhdNL9vh8oVFq','yxRdQ08X','WRWCmWNcLW','WO4SWRG2W4q','oCoFlsBdGmkdW6O','WOfWW7RcVSk3','WQpcP8odWPlcMmoI','ymk4WOhcNWW','W4/cPxnoW4rAuq','mwNdTey','rmk5WPZcJUEdU+ASLEALJUAuVa','rHNcOCoHW4edW5fF','p3JcSYxdHG','W4ldUdiGjuFcJq','i8oYWRBdLCor','ur8TWQRcRa','WPj5W6VcPmk2WRHaWQS','l1ldKeK7','jCkwW78','aCoQDG','WOCQW6uqja','772b772g6k6p56IG5zoj6ywX6k2c','thlcJfO','WO00ffJcRfauFW','W544eSkvpG','WOrPW6RcQSkUWQrBWQW','ldn9W5HJWPyPWRe','xY3dIXSn','W6HuWQRdOCoIWP0FW7y','qmkYWRVdHSky','nWtcM8o7W5m','W48Xj8kabrFcOSka','dZJcLq','q112WRaK','WOK3ffZcGq','W4aXoCkEbHZcJSkr','trRcL8kQW4GwW5Dx','D2pdICo/','WQPny8o/WQjNW5m4','AmkoW6FcM8oOW5G/wa','WQ3cRCokWPBcGSoHWQ08','eXFcTmoUW7S','jYLKW6z+WPeGWRa','y8kJWONdVxa','W53cPgPQyXyEW6a','jSofmdpdNq','rhBcLLXrhG','tCkVWONdN8km','WPddP8o8WRpcQuTZW7a','p8o4cYNdGq','uL1qWRDnW6hdRGS','WQODWOZdMKW','pdGrqa','dSoQy1tdKmoCW6C','EIFcJ8kpzq','WPSxpgpcNW','W49XW63cUmkZWQ4B','W6BdIHJdPJe','ualcSmo/W6y','e8oRasVdKG','uSkiW4ldKHWxpCoQ','WOqjbSo4WRe','WQ7dScJdVJno','W57cM2rkW6m','lhxdQq','W6xcJSkNW5BdSq','DMVcM8k5WQnyASow','WQ9cW5BcIXW0','mCoficZdLSoJW7qQ','WPC1m0xcKG','pSoEpG','DCo6kW','W4ZcGmoYfmk9','E8k1WQpdJ2ygWQr+','umkXW4ddGa','W4XLna','exBdHeiA','m8oElsBdM8ktW7G7','jSowWQ/dMa','WPqhhCo/WRG','WPdcSgT8rrnxWQ8','W43cICoP','5BwZ5Psj54Ue7763','W5FcSgFdO8kYW5NdS1u','WQqLW4u3ea','cmoGDq','W7bqBCkfW7VcLCoYWRO','WOn6W6RcRSk/W6beWQ4','iHBcO8oYW7W','WRHCCG','W7JdHXaH','WO8kjSoCWQxcQ8oyW5C','W4ZdQdq7j2FcKuq','sLveWQezW7xdOq0','b+MMQHDLuoAoKUAqQ+AuKW','WPPMW5BcR8kj','WPZcV3FdPHRcHW/cPa','W4hdNZtdIsW','W6dcPCklWOTr','qctdJb8CeW','F2ZdISoPW58jm8kh','jCogWQFdLmoUW5n2','xI7dLXym','lIPGW5zL','bSoSWOFcNEwhLEw4RUs6PoAxJW','W60pW7pcQaq','WPbZW7WXWObPamkIw8o+W6ddTbBdPa','W6dcJvddLCku','bmo2DLxdHSktWQq2','WOhcQhf4Aq','cqhcOmoUW5i','WQ5kW4NcH8k5','W58NsK/dH0jgBG','ASkcW7NdTWK','W6GqWONcJ1KHW6hcOW','WQRcJSkyFuOcFfW','xCk1W7xdKbu','edNcHmofW70qr0W','W54/jmkjbrq','tuXrWRpdHq','WOJcL2iBW5S','D2tdI8oP','m3NdRuSXWRy','W6ZcOSova8kL','vCkpWR/cRbS','emo+zuJdPG','l07dIfCg','WP7dRhnwW4rfugm','hCoLos7dQW','oCoqv8ocW7jpWOzv','emodsSoHW6O','WQRcLW4PW5PKW4ZdTa','sb3cVCk4','WP/cOgXlrG','WOqSWOa+W78WWQmE','WPlcTLlcGutdOqNcOcpcSaWoW70','WP3dUIKvW7Psbxa','FN9pfmoXWORcPCki','DhddLCoLW7qHnmkk','Cmo6lfxdSa','WQ86oaBcQa','6z+D5Pkk5PAc5zQg5Pwq5O2bWQJcHa','W40UWQrMW4C4','wbVcO8k4','W5ZcT2VdTmk1W5FdO1e','u8o4W6/cMLS5jZ4','WRVdJs/dNWu','omolWRZdKSoC','WRldPJddSJ5D','WQlcMGfQW7fTW5ddTq','tJhcVCkOuG','WRRcKu44W4y','mIlcPSoTW4W','oID4WPDWWPyYWRC','W6tdKZpdMqG','g8o7WPFdUmo8','WOyDW5anbG','igxcNHRdJsqXW6m','W69FW7S','uSkcW53dQXy','W7TBW7xdHmoH','W4STBdtdO8k0WRTm','W6iiW73cLdqmyYW','WOeTWO0PW6eS','W4FcVxi','W48XlSki','WOTYW67cQmkw','W4ydWRnOW5K','W6ejW4pcKZ4AqNa','WRa1WPOzW7m','qHlcH8o/','5A295ywv5AA96lAB776k6AkC6zYu5Pw1','x19sWPKk','FSkTWONcNW1X','c0b2WRu','WO7dKhv7zhlcMeq','WRNdOsZdVJ5mpue','5PEs5O+lm8oIw8k2bmkN','w8k5W4ZdGru4pW','W4BcQ8k8W6ldRHaQWQ4','WPVcUMNdVSkAW5FdP1K','W5W/lCki','WQRcKem','WOW0h1y','rCo3cftdVW','W61wW6hcKmoZWOyB','WO4DgbJcVq','kmosgtBdJq','5Psg5O226zYn6lAK776+qCknwW','h8oiWRNdI8oL','WQ9mDmkJW6yOW583','WPpdU1xdJe/cPaJcKa','WP1/vmk7W7G','WPLDW4VcLIG','WOvKW73cQa','WPyGWP8V','WQnqyCkQW7CYW4q','WPNdNSkTea','sLpdLSoLW7K','kYLIW5r4WPezWR0','qabHWRvIWOFdOSoe','trlcKG','WPiKWP4OW4u','W4zGW6xdQ8o7','w8kVW4RdKa','y8kMWR7dUgq','W4hcV2/dV8kcWPNdULe','WPLyAmkLW7C','W6aogSkvga','zKTYWRZdKCks','j3ddQeeG','5PYr556r5Q6l5OQw','WOu0eL0','F8kNWOZcKH1UjYe','WRajWR7dLq','WQ/cJSkfuuGgyKO','imollGldUq','CCkNWOlcNtfYbs8','W43cVY82','WQWbyCo6WPNcL8o2W54','W4xcTqFcHXVcU1/cIG','wSoWW6hdHKeMpG','WQ/cSmotWPlcNSo7','r2lcJLXF','oSoeAmoOW4q','6ywo5O6I5BId','WO7cKmkoEKC','iILMW5C','W5i7WQzOW4C','mCobos/dKCkVW602','W7lcO3jrW75bw3a','lwxdTuCXWOVcLCkB','W7jzW7BdMW','WPqhh8osWQu','dCoMzG','iSoEtSoTW7jdWQDa','WPNdTrJdVdO','5l2Q5PoS5PAC5y6V5BIB5y6l6zMg5yIT','W5WNe8kJeG','W7SvW7a','WQlcP8ojWPZcMCoN','W4hcR3jcW69B','W6tdGsVdVGO','jmokWRtdKCoGW49RsG','6kYO5Och5AAw6lEEW43dRmkDoG','ldFcNSoVW7yni8ow','WRhdMfS5WP92W5BdRW','WOmipCoZWPm','W6JcR8opgmkn','5lMm5PEN5O+S55Ic5O+D57ke6lwx57UV','p23cTdZdHq','WRH3W7lcMCkx','6k+j5yEe5AYB5lMc54IG5PY45PUK55U1','wL/dRSoKW70','DdJcPmkytG','ieNdGeuf','WRj9W6ZcOCkP','WPadWQSrW7q','5y6w6ykv6ygr5Ros5yIDWO7dT3q','W4dcSCkHW6JdHrCKWQ0','W5WSjCkzbq3cHmks','W5hdGsBdUIK','6z2h6lEW5QgLWRe','thBcJLjge8knoq','WR3cH0eN','W5NcRxxdUmks','W4BcICoZhmk7W70','W57cNSkYWQ5t','WOa2WR0RW6O','ELL0WRddHG','W5NcRvTIW48','WPNcRgzgyHbj','wfBdSSoMW5G','W5xdRGldLslcUKVcJq','WPX+W6q0WP1MhSkH','FSkmWQFcIh42WQe4','WPybW4ePesXe','yuzSWOBdNSkpt8kR','WRddTdBdSGjBa1W','sSoSW64','W5dcTuFdLmkN','WOCXgmoKWOm','xmo2W6pdHNKI','i8oymYy','r8kDWRVcSH0','v13cK8k5WQyI','WQxdHH/dSsG','cSoUWPVcI1v7hSkQFCoBW7ek','DwZdJCoPWRCVjCkm','WRBcGuv0zW','uCo7f0xdTq','wCoSW63dMxS+k2m','W5FdOHldHa','W4CNWQvUW4e','iSo5W57dH0eLuWZcMNjgWRldHa','FSowW77cMSkQgtJdUW','gGX+WPq','W5ddTW3dMqK','WQaqoSotWQZcTq','zCkeF2xdJCk8W6GJ','AgTZWRS0','WPuZWQqCW7a','D3T0WPmz','W4ldQqxdGHlcSv3dIG','pMhcJrhdTXKSW78','vb0NWRRcHITKW6S','BxH0WRtdUa','uSk+W4hdLG5MjCk3','sI7dJbqbfxn5','WQvmA8kGW7CZ','WQDrW7ZdJSopWOCxW7G','6zYt6ls05Qo75l6g5O+t5ywi5A6n5A2C','eSo9W7BdHG','WRvtW4JcNGX6WQFdQa','DSovldxdKCkVW6KD','W6NcMvP/W7y','WQZcT8obWP3cImo9','sNDnWR0h','WQ0uWOldQeS','WRGYbJ3cKG','wxtcSfjS','W5RcJCo6hSklW7rGW4K','W7hcVN/dK8kY','WQxcKeyTW4zT','putcKIddQa','sWhcTmk1','nSoqWRhdMa','BCoZihhdJ0C','W5j4W6ldQSoH','WRCGjXdcSG','qmo0beFdKG','uCo6WR/cHr4/i3u','s8obW7BdLv8jksW','WOKGWPHM','sHxcUSo6W44','W4BdScSHm0zKWQ4zymocWRS','WO9yqmkaW5y','WOhcMgD2CG','WPRdRs3dGIO','u1LAW7WzW78','wXJcI8oIW4a','aadcNCofW5u','dWJdTmkHda','W7S2W5NcTGq','lrL7W4bNWPP7WO8','WRevmmoCWR0','BCoYWQxdUmoAW5XH','xSoRW7BdNfCK','k8oJC0xdMW','wanCWRX4','5PEH5O+d5Pwr6kYm55EfWQ/dHgO','EeRdISohW6e','W4FcRwtdSmkdW4tdTKK','WPuZns3cSSk8','W6riW7ZdKCoIWP0f','WONcOMBdOHFcHX7cOW','WONcLSoDWR3cNa','WOxcMv4HW5O','ymkKWOtcLr0','W7ldLSocfXWrxL/cICodpW','fmo9WPBdUComW71fzW','vCkKWRFcUWa','cN/cH8kzWRf8ha8','mMNdPu8GWRdcMSke','WQtdTd/cQG','xaz2WPfUWOFdOG','WO4IWRddP0/cKMXm','WRfEW47cHXWFW7ZcVG','WQyQbSogWOm','rcFcR8okW6K','WQFcLmkeq1akFLC','nghcKqFdUYm','WRiensVcGq','W4jHEsBcTmkTW6TV','z8oMW7BdNwG','vSk2W5ZdVbSMg8kQ','uXxcPCkzvW','WPhcOxbbxW','eCoIWPZcHej7FCo4','oZjUW41IWOW','ubSHWRBcHIPu','xCoXW63dN2C/lG','jCo7DeJdHq','W4VdVJxdRb3cUqxcVW','h8ouBmoFW5S','W4FcSCkrW67dTr0GWQW','EmkNWRZdOhS','cSojWRddJ8o6W5jTqq','W6BcMSkmW6tdMW','uSodjexdTW','FtO5W4uLWOn2WQm','EZzmuCo3W4dcOSog','WO3cQx9HFr7dMGW','W5KSjG','AgZdG8kHW6qhnCkD','CL3dLmoPW70','i8oCuCogW5e','W5WZW7hcPbC','W5qMWQHEW4yIwq','y8o5ix3dPehcGeG','W4XHW7NdJCoy','56gC5y6BsUwpMG','y8kPWORcKW','WPxcONjJFaddKqi','tmo3W6ZdK1e4lu4','54MW5PYX5PQ055IW77+R5AEB5zgi5P+6','WQRcILbjta','WPj5W7lcRSk5WRK','oCoAWRVdMSo9W5m','W4FcQgRdUmkf','W7pcNCocxHyFiKu','fZtcHCo9W7yHrG0','rsFcMq','WQLwACkPW40OW5q','dYbaW7PL','ymktWQxdLCk7thJcVW','W499W5NdJmoN','WPJcRu5lrq','W68hzCowWQVdQSklW4W','kmkHWP7dT8klmWJdGa','5zgH5OY05y6L772A5BI35y+d5P+c5O+K','55wd6i2Z6zYn5lUC5Pwe5QY75OUY5l2S','W5xcTgtdPmkCW6NdO1K','zSkPWOBdGSkH','WRJcP8olWP3cGmkHWPeX','WQFcRvnSza','W4VcMCo5eSkGW4PGW4a','WR0xWRFdNei','bspcHCoFW7a9wq','W44XjCkgnrdcMq','cCoMWPNcHL4dg8k/ACoFW7i','E8k4WOhdL3q','smklWQZdHYS4WQaH','ed57W5bh','fCo6yfhdH8oCW7vI','5OMd5Bwn5lUE5PYl776f5BUi5y+Y6zM/','WPdcP3zNAGpdMWu','bun2W6BdK3msWRG','WR5iW5JcIW','xr0zWRlcIIPuWQO','W7OomSo3WQOZW78/t2NcUG','ktn7W5f4WO0zWRy','c8kMW7xdOsaYda','5PYn55+z5PUf55I8','W5JcVwJdTSkfW54','W6VcVw3cPwKzwHK','W6WsW7RcLJqm','v8kwW4NdUbW','5RAi77+55O+65lQ85Bwa5lIo5y2ZWRO','W7dcVu/dU8kg','fCoMBv7dQSonW7T/','EdBcICopW6G','W4xcISkSW4/dTW','WOi9jCka','EmksWQldJq','W5ddQWJdKXG','gM/dIeCwcSoJnq','vMFdLmoIW5a','WO7cTgv7WOiJW4BdVW','WPVcQ33dVHZcVq','W7Kjn8oWW5LWWOaA','WPBcQConWQNcOa','WPnSW7tcOSkU','eKae','W5WmaSkVkW','AfTSWQ7dNCkuvW','vI7cHCk2CG','5PcI57E155Ef6i636z6F5lIy772dWPy','WQOmn8oZWQyGW5jQ','ectcGM1vhCk5mW','WOqdW5K3cG','W44LWPvIW5W0vCkV','WPq1madcKG','BmoHdvldJG','zvbQWRddKCkYrCkV','AfLWWPKu','wqysWR3cKG','ANhdH8o4W6iB','maNcN8orW6G','qJuaWRVcGq','W4yPWQVdHepcKh4s','A3BdJ8oJW7K3lSko','is4qBmkr','WQmmomkiW7RdT8knW4G','W6qwgSkGda','wCoYW6pdLW','5ywT5O2c5yYY776T5BQ75y6g5P295O2a','W4NcPCkAWPbK','AMNdJ8oVW7i','WOaThL/cTxpVVBZMM6a','WOi2aMdcUa','iN3dS006','ymooWO/dR8ofW4ff','W68sW7JcMt4HqZG','tLjrWR0','W4LHA3JcJSo+WRSw','B2/dS08MWRFcImoa','F8khWOtcSsi','CmkGWOZcHdTZbYu','WPxcSWO','EKb3WRFdRCkfu8k7','lmofEMddPq','WQBcVSkcw1qglhq','W7xcK8kTWQPuhG','cmo3E8oqW5a','W47cJCoPgG','n3xdO0S9WP3cLSks','hSoNga/dMW','kmoLzuhdVq','idddH8k7W7yoECoB','WOLXW7pcV8kv','CCkgWQhdGwq','CSoMiN/dJW','jM7dQfSIWRe','waP/WP5/WPW','WP89osxdV8kRW6bD','xCoSW6pdMLXRghq','WQVcImkrsKer','xItdIb0ldW','zCkpWR7dGNC6WRC','WP7cR8o+WQJcOW','WP/dP3z9','p8oEiHZdKCkO','WOi+h1RcHLm','EhVcUKTF','W4K/WR5XW4bQh8k9','WRdcHw1aCG','WRnpW4RdQ+EyRUMqS+ACNUMdMa','W7/dOtq3kfZcIva','WQxcIvZdNZm','W7WgW6JcLq','A8kiWRZdImkNgaJdSG','WOOQWPGeW4WXWRez','6kYh5PQ355Ic5PA76ykW5AYp5Q6o6k6G','i8ozW7FdII9OW6eP','WOaJhCoxWOC','odn8W5e','WPdcOgTRAWfu','WRKFW7GFcW','W7lcH8kNWRjsjfNcNG','z8o3igFdKKRcOKO','i8oygqxdKW','E8kpWQddIwiX','WQunnCoFWQlcQ8ouWPy','WQurWR4YW5u','zSkfzdxcGmkT','WPOXWQ4SW60','W6XfW7/dL8oZ','nMhcIXpdJta9W6u','us3dGG','WQhcRmo4WPBcImo7WPOX','W4JdUce6iudcNa','jcSms8kOW47dUSkh','A8kiWRxdGa','W7tcUSk6WRjx','tafzWO9Q','zmkzWRBdKSoKW5zNqq','5OQ95P+d5y+f6zgX6ygV6ykl5zYS5lUC','WR0OWOmPW4u','W5uUWQ3dVCk5W78mWQe','5BAZ5PsL54Up77YN','cJ7cHG','FJNcVSklCq','WRNcLfO5W5C','WP8+acxcVSkSW6PC','WO3cSwOTW7m','n+s7KowjRUwTQoA1L++9LEw0OoAnHq','W60gW7dcNa','kmoytSoaW79EWRe','zYHGW49YWPmGWRi','gKzFW7qFW6JdMuW','WR98BmkwW7W','WRKAW6iTdq','omofotxdSq','E8kdWRFdL8k8','e8o3WO/dTmoz','ACkxWRJcKmoLbt7dVG','yv1OWQ/dUW','WOm1WOvUWO00WQSz','i8oFW7JcMs5GW7LJ','W65NW6VdJCoX','auJcKsldOW','exNcLe5zxxDR','BJxcPSk8CG','W6ZcM0NdGCk3','Bmo7W6VdH3u','icSAACkT','WR1AD8kpW4e','WO8JmW','jc8wsSkZW5q','W5hdPtdcO8ofWPddOKa','W4pdUsCGb1ZcJfe','ptKRx8kd','qKrsWRe','WPP3qCkbW5G','sCkUWRBcMGHIzce','imoeoIS','FwtdKSoT','iWxcO8obW6O','W69xW6NcKCo9WPWfW7W','WQu8mcZcTmkKWQbD','WR1qySkNW70EW508','tCk+W4hdLauMlmkh','ESkaxmoxW71pW7Lr','5O2N57Yt5AsP77+r5AYQ57635y+t6icI','uuBcNKPp','WO3dGXNdLJq','lSoOCKFdPq','W7CzBa','yY7dJ1JcOG','yCkGWOxcHIW','wXL0WPvuWPldU8os','hxpcMHm','cmkPWRlcHvXMENi','W68xW6ZcNdGDrJK','WPlcUs7dRHVcVbNcVG','WRamC8kaW7RdSmkxW4S','scZdSqOW','qJlcN8kVtG','qdJdKbeljh91','WPOOkehcTW','qLakW6DdWQlcTrW','W6JdRqNdOYO','WRxcImksr0SQF18','x8kVWRldSSkc','WOCZhSo7WQe','CCoebLtdUG','54cc5QYx5QEN5Pwd5O6D5lIe56Ip','jmozpc7dMSktW7KW','WOX5W7BcRmkUWQu','5P+K55YN5PMv55Iv','WP01WQ3dNW','W4/cQbldLrZcQLRcHa','W5evW7NcKZ4tsIG','WQObWQNdIgC','me3cLspdNG','WO4GWOi8W5qW','F8kTWOpcKqX0','B8o/W5FdKKi','zCklWRRdH3K3','55w56i+m5A215Pwp5QEK','W5hdQaJdLa','rWPLWQXIWPRdOSk+','fctcGSoa','5PsI5y6k55w06z2g6lEH5QkK','5Ogw5O2x5yYG77+t5BMo5y6l5PYx5OY7','ASkEgSkdWQWsWR8u','bmoMDKldLmoAW7e','ub0YWOhcJZbtW74','fJtcM8onW7W7','W73cK8kUWR4','WOCRh8kv6ksQ5AYb776I5lU1','5Pcv57sl5AsP6lE8WPlcHvpcUW','WPmIW5KZna','cSoQBfFdGCog','z8kWW67dUd8','W4ZdTcG1mfS','W7qDbCk9la','W4VcSCkGWQZdSaOQWQ4','kCoExSoxW70','WPW6gXNcLq','WRzqW6BcPIevtdC','5P+355+c5Q+W5OQL','i8oFxSoxW6zLWRi','WR/cKu4IW74','W5pdPGBdLtNcUu3cJq','WQBdNmkytvigFwy','vHSqWOZcIq','WOXLW6RcOSk5WOrAWQq','WOGYWQddM0NcO3Wk','oY8mEmkUW5ldO8kj','W4ddRYVdHHS','WQLpW4NcGX0FW73cTq','zubSWRZcLmkqwCkT','s1LzWRueW7m','W4hcK8k3WRfo','pSoJbJRdRa','WR7dIb7dJXa','WQ3dSsNdVW','WRbmWR/dGSkK','W5dcV8k6W6RdTrC','W5dcV8kGW6FdTrq','oc8YWOOLW5KPWQW','t11vWPyA','eSoQCuq','jd99W5b0WQS/WQ8','oM/cIYNdVI8RW6m','WRiql8oD','u8k6napcH8kiW6z+','WPy+ldVcVCkTW7Xd','W4mQWQLQW6WLqSo+','77YjW7O3zmostmk+uq','W5tdOY8/','WPlcUuZdRGxcSvBdOG','rrlcKmoRW5aF','cfdcVxvMvUwjSUwUJW','5y+Q77YH5BMR5yYP5P6y5OY25l6N77+w','WQZdStVdUZrDgW','wHlcISozW40zW40d','lmoExSo9W5i','WOK0kW','WOXQWRFdM0JcMNCr','WPpdSmo9WQ3cQW','kJmmsmk0WOhcP8kx','WOqIW6VcGXldJdzp','wGBcS8k0tJO','WOJcQgBdVbdcQGJcVG','W5NcPNK','ESk2W6NdSsG','WRhdOq3dSJ9Ic1W','WOhcUxnWFG','6zYU6lAS5Qc5WRC','bbXcW4TZ','W4a+WR5PW5WIB8o7','FSoBoG','bHWPyCkK','WPeKWOeRW4W9WPam','WQVdRt7dSJj2d0C','WRNcRhGeW6G','WPBcQgT4','W4VcNmo0jmkTW7P7W4m','WPtcQhfOyXbYWRm','5P+P55Ye5PIe55Um','xbhcS8kivcddPSkn','WOVdHqZdLJG','WRbVW7RcICkt','WRZcJCoJWPRcVW','DM5KWOyLW43dKxu','WOVdJcNdPddcLbxdJa','oZzJW5bJ','Ax7cNhDO','WRannmofWP0','puJcRc7dMG','5AA5vmkVWQLjpSoHWOq','W5RcG8oUdW','WOVcS1eyW5O','xatcRCo+W6a','W7dcMSkIWQL+ffNcJG','5zoZ5lMk5Qo/','W4mXiCkYaXFcM8kn','DMFdJmoPW7qC','d8osF8o7W4W','fSo6CvG','WQZcMru8W5TZW43dHq','WPNdQWJdSZO','WO0Dbmo+WQm','wmoVi37dVq','lmoPWP/dMSoA','smkGW4RdQqy','WP3cR8ofWQpcVW','W5hdJSoPaSk/W7a2WPi','j3ddPK0','iqFcN8o6W6C','uWdcKCkjra','WOG0lYtcSmkRW6O','vrVcSa','pMxcKrhdPI4','WRxcHmkeuu0mF2y','WOrPWQRdNvdcMxqz','zuX2WR7dHSko','WQVdKHZdPa8','WR4vphdcUq','WPhcQhq5','WOaWWOO9W4uQ','WRRcNeCKW61MW43dVG','nmkWoh/dI3dcKLe','WPNcQ2FdRG','tr3cO8k4uHhdU8oq','b2tcSWpdVa','CSk7WOG','F2NdICoJW6u','wKnZW7pdL2fcW6G','xb3cQCkUeIJdS8oq','W5tdVsm','qZFcS8k8Eq','W5FcPCknWRL5','W4m8imkicq0','55U86zcz5P+76yk/6lYp5A+U5PEUWRa','v8kTWQtcNa8','tCkZW4NdGrG','vqnZWOXMWQVdOSoK','EvXRWRe','W73cP0v2W5u','W6zvW7G','hcxcS8oFW5i','rLbvWQCDW4tdSKq','z8kWW5RdHqm','wSkHWQBdHhK','D1FdQCo1W4m','wbVcQCkPwcddPSkt','s11dWRqFW6NdQXa','xSo9WRpdLvW3k3q','WRdcLCkes0Oe','vr1LWO5KWOBdVq','WPpcKvbXBq','6k+Y5PIy55IG5Pwo5Q2A6k6u77+Aia','W7/cNCkWWQHrhK7cMa','qfLd','WOCYhfVcLKW','ubPJWPH/WP3dUCoJ','W5r0W7hcHbxdHs1j','WOy0W7NdK0JcMgOq','BeddNmo5W7G','yCk+W4VcJG','W4JdTYOxWQ8vq3q','cdtcN8opW6SN','EmkLW7xdSIa','WONcRvtdIce','iNRcMdFdKW','WQ/cSmovWPRcLmoTWOC4','jWVcUCoaW7u','W5jMW7ZdL8o+','55AP6i+L6zYf5lMY5PEe5lMW6l6a6k+F','W7ZcJwZdSSkH','W5BdNcu6ha','W4hdUY9Y','WQvRsCk7W4y','WQ/cMmkes0C8EfC','WQ5oW4BcIW','WRVdPttdPJrm','W4tcVSosaSkB','c8oQpWBcM8kCWROV','AZpcHmkCva','WQKajCog','5l+j772s5y6u5PcV57Er5BgR56wp77YE','W5BcUwxdUSkeW4BdIeu','af83WP1UWOldV8oU','AKf5WQVdS8ks','WOvRWQxdGLBcKheC','W77cGmoqFvyxEfO','W4utWQbMW6a','zfntWRC','WO44rKtcMLGCna','W7jxW53cIrPVW77dTG','5Pkk5Psc5zMF5Qov5Rky5lQH5AYy6zMO','W7nxzmoEW6BdTSkaW4O','W47dScS3','W43dPGZdLq','addcHCoj','zmoSoxtdNG','WQRcO8otWPO','kYLRW5W','DCktWRRdI1O8WRWR','b8oJyexdMmoXW6bY','W73cLmkSWQG','WQKCkwNcKa','W4qLWQLZW4OGrmon','WPWWmtNcUmkTW4Xy','W67dTHNdQb4','W41QWOf1W443WRqi','ymkpW63cHCk/WOSYyr/cKmk7zY8','rt3cKv8','FSkoWRxdGmkNktVdUq','sCo/BLhdJmolW6z6','WQNcHCkNCgS','WOGLWPVdM0ldNIjm','WRZdQdJdOJb2fKe','cmoUB1u','55AP6i+L6zYf5lMY5PEe6k6N6k6R5O6C','W6mqW5/cTcq','WR3cP8ot','W6ZcGLhdVSkq','zbtdIbS4','saC1WRy','WPXJz3NdP8o5WRLw','W49KAw7cP8kTW71d','W73cN1pdUSky','dfNdOLGM','BdZcN8kjra','WPyGWOS0W5iHWP0E','5PAn5A6Dm8oTgSk3amko','WQ/cHmkyrval','W6WDW73cGsa','WQFcHmkAFuaczvG','WP0QWQJcMv7cKxq','WOOWnSowWPK','WOmBW4aZhafAW5W','pCowWRldLCoSW4K','W5lcR8oPgSkl','W7ikWQvRW4q','WQPjB8o3WR8YW5K3','W4D3W57dPmoZ','WPVcRsW','aLRdQLqt','WOqFW5W9gW','oISmrmkOW5i','wCkdW43dVWe','l23dNNSA','rblcMSoLW5eA','WQRcJ8ksr1WSDW','x8k7W43dHGe','zCkCjJxcLCkTW6iM','tSkWWQ/dJhu9WRCQ','WRPmz8kUW7S1W5K8','vbCOWRNcLZe','WPWVhW','W5lcQhZdOb7cTqRcVq','W4hcPx1bW75bCxa','ocL8W40','l3pdSa','rNZcJW','W4RcR2GkW60cgI4','WQrjy8kWW6y4','WQ/dTmkrWP7cJmoRW4S4','F0rdWRSG','m8ooW7JdICoMW4SV','WPhcJvFdTsW','W7WgW6JcMt4q','WOCgW4y2','EMbIW5H5WPyGWRO','wHlcIG','W5ddTWddLbJcMq','WQekW6NcGZGDca','FCoDW5ddL3O','tLbUWRddLa','qx1RWPxdPW','WPnOW73cUCo1WR1yWRC','WPaIW7iMkq','WOVcKgldIrG','FdJcKmk+WQnBCSoj','WOWKWOe+','WOOXWPGRW5nIW61c','W5iCWOjrW58','5y+E6zcz5AEG6lAa77+sad7dTa','W5pdRK7dHHtcVfZcGW','CXpcT8kQBq','WQVcIwtdUYy','W4xcU8k6','W7DuW6RdLSoC','qY7dIsCbfxb0','j0xdKwKw','WPuAW4eShYPk','W5NcS3baWQyc','xCo3W7BdHLKIlW','WRyjoq','aSoUDLe','W6XDW6RdImoI','W4RdO0FdGW7cTvdcLa','W4FcQCoshmkR','WO4fW5Otnq','WOJcJ1iaW7K','W7NcIr02WOr5WPddPG','CSoZoKpdKKhcLry','WRCwd8ohWO0','nmowWQldUmoI','WR9iW5pcHsaUW6NcQG','nMhcIXC','WRVcG1rvrZT+WOW','yLPoWPaZ','WQ1sW4/cHG','w2pcLfjr','W4FdOHFdMr7cVwBcHq','WO/cOmotWR7cHq','WRTlW5pcGq0','W53cNSkoWPPi','WPq3mdS','5OYi57615AsZ77Y46Aoa6z+m5y276ioM','s8k6W43dRbK6iG','W5pdVqBdStW','W4lcPxD6W7jDu34','6l6J5A+j5PwiWOJdNaT8hG','c8o6CvNdLSoNW6b+','ubSHWRBcHIS','sXCY','6yk85AYj5QYg6kYG6lYg5OYB57IU5P2+','WO0NfW/cGq','WOeUWQpdMKpcJG','WQ4elSosWQZcMmonWPa','W4ZdQt7dKXlcVfZdKq','WOtcMmkas0i','ESkjWOVcVqG','wJ3cNSkssG','WQWkkW','zCkcWQldLSkPeti','W7mHWOfiW4u','EXDjWRjH','EtdcVConW40','gMFcJWhdGG','BLtcQMfg','WPhcR33dQahcSa','W6mcW7JcMsqt','E8ksWRpdHmk6bdBdQq','WPSwW5S5cJy','B0v5WRO','W6icW7lcLYuw','jsmlxSkUW5ldSmkA','WOeGW4iRW4WTWQue','EX0OWQRcHJDuWQC','pY7cNbNdVW','WReDWROWW5m','WQ7cLmkfs0CQzvW','wmoTW5pdP34','WOhcRCkeE1W','WRTmCmk4W5S','WRVcKfGMW5nMW4C','ymo3W6ZdGf0Kjha','sXxcOmk4Es/dPSoF','hcpcMG8vqSo/EW','WO0ZeSoeWPO','WR5uzmkDW6CZW5W','WO/dScpdPty','W5hcQ8kSW7ddRGS','W5FdPJf8kLZcNLe','WQSin8obWOy','lXKvD8ke','jSoismoBW71JWRPs','wH7cHmoP','FulcR0tdK2HQWQi','5yM+5PoN5Pwg77YL5O2I5y2FWRFdMq','FfeJW7NdS8kiwmkT','WQ5xW53cIHOFW6K','FSkcWQpdLSkHgtNdJW','z8kFWR3dHG','W6LrW67dUSo6','WORcLSk+BMW','kwJdS14HW7JdLmos','WQy/WPSJW7C','B0q+WQ/dL8kut8k2','WOm+fvtcH1y','dmkRWPZdJ100E8kK','sq3dLGGk','WQPmySkRW70EW4qX','BIKCrmkJWOhdTCkp','j8o3daxdNa','5PUH55IM5lYm5Okz','iHdcQmo4W7a','WQHwySkN','W5RcT2JdTa','E8kNWOdcKZX9fYe','i8oupq','xbCWWRFcGdX/W7O','y8oiWRFdICkPfxFKUQO','ymkSWOVcHaW','rSkSWORcMby','xmkBWOhdJuW','WPnnW6dcPmkI','W70sW77cKsmmrJq','AXyIWRJcQG','icuvsmkdW53dO8oB','W7nrW6ldMCo1','W58QfCkBdWVcJSkl','WQBdNmog77YR','BXVcPmobW5W','WQ17W5xcS8ko','id4iw8ko','W6ujW6RcKX0','5Ocg5O2e5yYv77YQ5BMx5y6t5PY75O+P','WQDCAmkLW6yP','WOz3W5ZcMSkE','wgBcI1m','W480W5tcOGK','W5P75QY35PUb6Akg6zoa5O+q77YE','WOVcRNxdPZK','55Af6i2F6z6i5lMJ5Pst5Q2Y5yYG6k+0','WQO5htJcQW','WQ5EW7/cG8kV','W53cLxjeW7zwch8','5OMS5P2i6z2r6lwq5Qcl5zY85lIB5y+0','W4VcSmkOW7tdRW','crrwW616','DmkDW6pdKI4','W7CsW6RcOIK','5QAWyrvy5yszwW','vtGGWQNcQq','eK/dLq7MRj7MMldPOO7MLO0','zGVdMIG4','5Qwx5y2S5lIl5A6A5z665OMx5Bwc5lMs','mwJcNGtdKZi','WO4LWQv3W5y8vSo/','WOmwW40QutzBW4m','W4BcL0ldSmkJ','5P2I556V5QY05OMM','W48KWR0','WPy0ms/cPCkG','g8ogw8oZW7e','W57cNKTxW6S','WRRcJ3ZdGGy','WPO2gwZcHKWz','WQxcJfOJW5fmW4ZdVa','W5tdVHuMnLRcHLm','WRpdIG3dSdq','WOfPW7ZcOSk1WPjqWRC','W7VdSSkFW4pdM8k/W4iqpCoMqwuT','DCo+o3VdMxdcLfC','omoukcFdNCk+W78','omoqlc/dLW','jSoEw8owW7TyWPbv','W40RpSkfbqVcOSkl','xYJdMb0','s8o/W6ddQ1y3j3q','WOr5W6RcOSkSWQH/WQC','WRvmWRZdGSkHWPveW6K','bSkAW5/dTJ8Vka','WPnJuCkTW7m','WPhcJvWJW6i','W5uNWQ8','W5ZcSwhdUCkuW4q','W5G2p8kaccBcImkq','WPu4o2JdOmo+WRqq','vXhcQCk6ssy','fCoMBv7cImkFWQC9','sadcTCk0uYK','WRbsW4/cHXXVWR/dSG','W4RcTSkPWQfE','iCoqWPNdKSo+W55WBa','W4GGW47cQJi','WOhcVh14EaDqWQu','sCkVW5BdIvX5ECoR','omoEWRZdK8owW45WqW','dZbHW411','dddcLmoeW7a','iY8bwSkOW47dSW','W4ZcO8oFaCk4','WPKZbsVcQa','cWtcQCoKW60','WRjjtmkVW6q','WOSxWR3dLeq','qhZcJgrjh8kHpq','lNldMem3WRBcK8ks','p8oAySo7W5W','W4TPAxJdOSoXWR8aWQVcRaiqwmo3','Dvz8WPSg','W5xdPbddVs4','W7ZcLSkMW6yisW3dMW','WR0/W54PeG','zmkYWRJdVfq','W7ddNdughG','b8o7yW','jmoCCLhdVG','W6vrW7JdNW','sbJcRSk+wa','W47cU8kGW6tdRHe','W7jvW63dJmoZWOePW7e','W4zKW7BdUmoH','5y+b6zcu5AE/6lAlnI/cUYG','WRboW4/cNryUW6/dPW','u8oNW7ddNvScm2e','W4hcSCkQW6y','l8oftgldSa','WQ4amSosWR3cRW','l8ojx8or','jtn8W5b0','W5eoW7lcHdqmssW','yfldVmoIW6a','kgVcHGZdOW','55E56i+26zYW5lQl5PED5QY35y2O5AYx','W4BcO3G','rxBcJfnkeG','WQ5tW47cHXeNW6hcOq','WOv7yCkkW6C','zdtcLa','W5dcU8k+W6/dUXOG','WOykWRBdVeS','W6FdHbxdStS','W6OEWQjWW7C','W7lcMCknW4ldSW','5PEZ5RcD6kYR5yUD55U86zoI5O+g772m','W6WvWOtcHq','jXOQW7/dN8khuSk2','W7rrnW','W4hdRHxdGHZcRfW','WQ1wAmkUW7SVW5u4','o8ooWOZdQmob','gexdHSoN','WOdLIlhLROdKVjtLROlPKPBMT5BNLkS','oZxcKmoCW748eUs4Ha','WQDXz8kVW6O','55sI6i2c55wk5zkv','DSkeWQddI3O','ua5LWPG','W4m+WQXNW5yI','isPQWPLeWP4GWR4','WPflDSkrW6y','gtSrwSkX','WPaTWOqRW7q','AeD8WQVdNCkpwmo5','5y+U6zkm5Aw36lE7W4m6t8oU','5y6g6zgp5PUl5lMo5y2x55EK776e5BIX','W4/dSCkMW6BdUbaVWRu','pColWQxdI8oa','55Aq6i2v6z6S5lIy5A2j5PwX54gI5Q28','WOmJWPxdOgK','WPqSWOG+W48rWQWl','W69FWQhdJCoKWOyeW7a','W5pdVHpdMrRcSe0','xmkIW4NdLqK6','sb3cOmkZ','j0NcMdxdUG','WOn0W7NcUCkzWQjqWQC','W4qkjmkGpW','wSoWW6hdHKeMpNG','WPieW6CRka','wWqeWRZcQa','uwhcKvH6aSkRoq','WQ7cLmkfs0C8CLy','qmkVWOldIvm','W4ZcV3HmW7rSrNa','6z2z6lEe5Qo+wW','cuxdT8oRdh7dUmoCW4BcIf4m','W4lcVxtdOSkyW5NdUw8','E8kfWQ/dINmRWPyT','mNddRK03','WPfMW7xcOf/OTRpOVy8','W6PtW5RdJCoC','W7hcNCkSWRbo','nmohWRZdKSo6','cZ7cMSo3W7yHvfe','WPvYW5BcJs8','W6VPRA3MLBBMO6pPQj7MNAVPGQROVP4','A8kcWR/dHSoLfZldOW','WQRdGSo0WRHytqVcJG','WRj2W5pcGSkS','WOOWoc0','oCoFlYW','fCowsmoDW6TAWQC','aqjEW4b+','mK/dVKaN','WPu9pSoqWRO','oCkeWQhdMhm1WRqH','WOWjWRhdQfe','WPC4ldVcUmkMW6Gq','zmkAWQldH2i','WPBcR2RdKb3cVrpVV50','wqGqWO/cSW','WOHRW4lcImkX','WQ/cMuKP','W4iiWPHNW5y','W57cR2HWW7jDqsi','rN3cSMHc','lxNdQuKMWQO','WPS5W5SmgG','WRJcQvBdHIC','cGKQtSkf','wK1VWRddHa','WP7cPN59BWD1WR0','W6vvWRe','ngxcJq','W6SjW7/cGIGouYq','hNdcKK5zs3X5W5CHtJm','W5dcTSknW7VNMydLKBBLJAJMO4O','zSk4WQtdQee','suHsWRWeWRxdPui','WQ8aomoCWRZcQG','W4JdUYeRcW','WRhdOttdScLb','yCkjWR/dO0u','WPlcOSo/W7/cRGv3WRW','W6lcM3hdPCkI','gW5HW61M','WP02W7SkjW','WRFcQLPqwa','W4RcNvjdW6m','pmoujYtdJmkK','WQaYhsFcMa','sIdcMqiseSk2Cq','W5m5W5ONWPu','5y+O6zcP5AAE6lAw7722pIlcVa','B3ldQfG3WQ7cNCkq','W7NcUSoTeSkH','jCobs8oaW61EWQfc','zmkoWQJdNgi','WQKmoa','i8ofoYRdLSkR','umkJW4BdNrKNpSkR','F3Togmo1W7FdH8oDWQVdVf4','u8o8bv/dJq','WOXwW5xcMqK','WOaQWOmWW78XWQy','imo4C0ldVa','m8ozkdhdUCk4','W5uYWQJdQ8oYWOfDWQW','WRCtp3RcVW','rhRcRfzb','W7BcISkMWRG','ECkqW7/dOaC','W6pcJmkxW5FdTW','oSoesCoA','W5G7WQ8JWOLMhmkW','WQmxlSouWRdcPComWP4','WPeGWPGoW4K2WRzE','w3BcMuLghSknpq','W7VcM8kKWRnycq','WRaVWQCsW5y','WPKCW4i','u8o7W6ZdK0W+','iwxcIYpdUYGSWQq','tCo/W7BdNvC4','WRLgW4JcJW','FmkbhmowW65dW6Kg','rfnzWRerW68','WQFcLeuV','fHavWQyrW7NdMvK','WQ8emSoZWQf0WODR','BN5wWR/dIG','5PET5O2K55s26i6X6zY65lQxWPNcSa','ddJcLSoaW7O9','WPm+mwFcU8k7W6bE','sSk/W4RdNq','W5hdGqirfG','lmousa','WOhcRgS','WQ7dQZBdOILaduy','pmoOW5ZdJ0P3q28','WPWwW4fJ','W6xdOXa9hG','wSk2W5VdKG','FttdG8kHWQmoCmoD','W5H+W7BdMq','qb7dJXKyjgaP','mCoepsVdL8k+','tWldSb4n','W6ytW6JcGcjecgi','uc3cN8k+Bq','WO/dPs7dVs4','WPxdKcNdMWG','y8k9WP7cNG','lNrPWO5XWPWGWRK','qSkpWRVdOCkE'];_0x1902=function(){return _0x12cacd;};return _0x1902();}var HOST_TO_INTERNAL={'64k':[_0x210ec9('Jrjc',0x9d3),_0x210ec9('E)B1',0x8d1),_0x2fa38d(0x4eb,'#0MP')],'128k':[_0x2fa38d(0xd4,'K%bV'),_0x2fa38d(0x247,'k[CW')],'192k':[_0x2fa38d(0x3c,'RIA6'),_0x2fa38d(0x1ed,'q^S&'),_0x210ec9('q^S&',0x694)],'320k':[_0x2fa38d(0xf6,'WYGB'),_0x210ec9(')pR5',0x84f),_0x2fa38d(0x4d4,'!3ke')],'flac':[_0x210ec9('Wg9$',0xa04),_0x2fa38d(0x4b,'&F*#'),_0x210ec9('Z$VX',0x98a)]},INTERNAL_STATIC_HOST={'lossless':_0x210ec9('Wo[k',0x952),'highest':_0x210ec9('#LOp',0xab7),'higher':_0x2fa38d(0x481,'Wo[k'),'medium':_0x2fa38d(0xc2,'VCC1')};function apiHeaders(_0x204b6f){var _0x1f152d={'User-Agent':UA};if(_0x204b6f){for(var _0x850a1b in _0x204b6f)_0x1f152d[_0x850a1b]=_0x204b6f[_0x850a1b];}return _0x1f152d;}function apiHeadersSigned(_0x14597c,_0x5561d8,_0x3b40a6){var _0x439326={'lHamx':function(_0x28fd31,_0xe2fbc5){return _0x28fd31(_0xe2fbc5);}};function _0x1a8b38(_0x2d100d,_0x3a01da){return _0x210ec9(_0x2d100d,_0x3a01da- -0x393);}var _0x232286=_0x439326[_0x15b714('#0MP',0x5e8)](apiHeaders,_0x3b40a6);function _0x15b714(_0xee4c82,_0x660d01){return _0x210ec9(_0xee4c82,_0x660d01- -0x32f);}try{var _0x2b18ff=FQ[_0x1a8b38('^#s#',0x598)](_0x14597c,_0x5561d8||'');for(var _0x59ef89 in _0x2b18ff)_0x232286[_0x59ef89]=_0x2b18ff[_0x59ef89];}catch(_0x4b7f21){}return _0x232286;}function cloneItem(_0x1ce0b3){var _0x5ded05={};if(_0x1ce0b3){for(var _0x42593a in _0x1ce0b3)_0x5ded05[_0x42593a]=_0x1ce0b3[_0x42593a];}return _0x5ded05;}function normalizeQuality(_0x367460){function _0x1de068(_0x46a860,_0x3c86da){return _0x2fa38d(_0x3c86da-0x225,_0x46a860);}var _0x464c96={'dXjgS':_0x1de068('&F*#',0x6fa)};function _0x37bba4(_0x8a1f2,_0x4fe2de){return _0x2fa38d(_0x4fe2de-0x40c,_0x8a1f2);}var _0x433317=String(_0x367460||'');return HOST_TO_INTERNAL[_0x433317]?_0x433317:_0x464c96[_0x37bba4('4p2R',0x619)];}var QUALITY_SNAP=[[_0x2fa38d(0x4ec,'Os^F'),0x12c],[_0x210ec9('WYGB',0x783),0xb4],[_0x2fa38d(0x35a,'k[CW'),0x6e],[_0x210ec9('yGdk',0x910),0x0]];function honestQuality(_0x4bf044,_0x235e03,_0x1030ab){var _0x167356={'NMUrw':function(_0x14420a,_0x3714a1){return _0x14420a===_0x3714a1;},'IwHLH':_0x1030b6('9]k$',0x3c),'VFRyj':_0x1030b6('GGTR',-0x90),'VbAJq':function(_0x5b3864,_0x13e200){return _0x5b3864>_0x13e200;},'OLcEs':_0x4690fc('Wo[k',0xa33)};if(_0x167356[_0x1030b6('#LOp',-0xd5)](_0x167356[_0x4690fc('K%bV',0x877)],_0x4bf044))return _0x167356[_0x1030b6('#0MP',0x3a3)];if(!(_0x167356[_0x1030b6('yGdk',0x332)](_0x235e03,0x0)&&_0x1030ab>0x0))return INTERNAL_STATIC_HOST[_0x4bf044]||_0x167356[_0x1030b6('^#s#',0x3e1)];for(var _0x3a2f4f=0x8*_0x235e03/_0x1030ab/0x3e8,_0x430356=0x0;_0x430356<QUALITY_SNAP[_0x4690fc('E)B1',0x63d)];_0x430356++)if(_0x3a2f4f>=QUALITY_SNAP[_0x430356][0x1])return QUALITY_SNAP[_0x430356][0x0];function _0x4690fc(_0x209cd6,_0x14e331){return _0x2fa38d(_0x14e331-0x5b2,_0x209cd6);}function _0x1030b6(_0x52a7e1,_0x551399){return _0x2fa38d(_0x551399- -0x144,_0x52a7e1);}return _0x1030b6('9]k$',0x32e);}function probeMediaMagic(_0x518291){function _0x5f34c3(_0x504422,_0x14d266){return _0x210ec9(_0x14d266,_0x504422- -0x2e7);}var _0x1db741={'VCwtS':function(_0x4a27f0,_0x7e9074){return _0x4a27f0 instanceof _0x7e9074;},'JLkwl':function(_0x5e9b9c,_0x7e2c4a){return _0x5e9b9c<_0x7e2c4a;},'usSrD':function(_0x28ea4b,_0x21fa8f){return _0x28ea4b===_0x21fa8f;},'FMlAF':function(_0x224d1a,_0x4c4a8c){return _0x224d1a(_0x4c4a8c);},'bMjUL':_0x5b32a3(0x30e,'bN@9')+'15','oUXLr':_0x5f34c3(0x4cb,'&(EQ')+_0x5b32a3(0x523,'bU[4')};function _0x5b32a3(_0x40f8fb,_0x659e47){return _0x210ec9(_0x659e47,_0x40f8fb- -0x43a);}return axios[_0x5f34c3(0x4b1,'#LOp')](_0x518291,{'timeout':RACE_TIMEOUT,'headers':_0x1db741[_0x5b32a3(0x5a9,'9]k$')](apiHeaders,{'Range':_0x1db741[_0x5f34c3(0x41d,'bU[4')]}),'responseType':_0x1db741[_0x5f34c3(0x5fc,'gp9v')]})[_0x5f34c3(0x6b3,'Jrjc')](function(_0x20ba0a){var _0x302af7,_0x4c57cf=_0x20ba0a[_0x2066a6('gp9v',0x65e)];function _0x349b3e(_0x545994,_0x24b0ab){return _0x5b32a3(_0x24b0ab- -0x225,_0x545994);}if(_0x1db741[_0x2066a6('(s9N',0x6b6)](_0x4c57cf,Uint8Array))_0x302af7=_0x4c57cf;else{if(_0x4c57cf instanceof ArrayBuffer)_0x302af7=new Uint8Array(_0x4c57cf);else{if(!(_0x4c57cf&&_0x1db741[_0x2066a6('E)B1',0x7f7)](_0x4c57cf[_0x349b3e('yGdk',-0xac)],ArrayBuffer)))return'';_0x302af7=new Uint8Array(_0x4c57cf[_0x2066a6('Jrjc',0x7b9)],_0x4c57cf[_0x2066a6('^HDL',0x8c0)+'et']||0x0,_0x4c57cf[_0x349b3e('Mfaf',0x174)+'th']||_0x4c57cf[_0x2066a6('bN@9',0x565)]);}}function _0x2066a6(_0x560aba,_0x111270){return _0x5b32a3(_0x111270-0x2c9,_0x560aba);}return!_0x302af7||_0x1db741[_0x2066a6('kFo!',0x77c)](_0x302af7[_0x349b3e('GGTR',0x32e)],0x8)?'':0x66===_0x302af7[0x4]&&_0x1db741[_0x349b3e('yGdk',0x1d9)](0x74,_0x302af7[0x5])&&0x79===_0x302af7[0x6]&&_0x1db741[_0x2066a6('bN@9',0x568)](0x70,_0x302af7[0x7])?_0x2066a6('7d(1',0x4b4):0x49===_0x302af7[0x0]&&_0x1db741[_0x349b3e('q^S&',0x96)](0x44,_0x302af7[0x1])&&_0x1db741[_0x2066a6('k[CW',0x5f8)](0x33,_0x302af7[0x2])?_0x349b3e('^HDL',0x19c):'';})[_0x5f34c3(0x38d,'57[W')](function(){return'';});}function contentLengthOf(_0x1ec713){var _0x1aadf1={'WHcWJ':_0x433f65('^#s#',0x359)+_0x34fb96(0x38c,'#LOp'),'ETDQJ':function(_0xeeb9d7,_0x47e8ae,_0x31afde){return _0xeeb9d7(_0x47e8ae,_0x31afde);}};function _0x34fb96(_0x6ea410,_0x51fe7b){return _0x210ec9(_0x51fe7b,_0x6ea410- -0x50c);}try{var _0x30cf07=_0x1ec713[_0x34fb96(0x3b9,'H43F')]&&(_0x1ec713[_0x433f65('RIA6',0x59b)][_0x1aadf1[_0x34fb96(0x1ed,'1vwM')]]||_0x1ec713[_0x433f65('3Az@',0x5d1)][_0x433f65('&F*#',0x41f)+_0x34fb96(0x5a4,'#0MP')]);if(_0x30cf07){var _0x18f882=/\/(\d+)\s*$/[_0x34fb96(0x1ce,'Dvj7')](String(_0x30cf07));if(_0x18f882)return _0x1aadf1[_0x433f65('yGdk',0x6b5)](parseInt,_0x18f882[0x1],0xa)||0x0;}}catch(_0x1751c0){}function _0x433f65(_0x5b5c6d,_0x2faad4){return _0x210ec9(_0x5b5c6d,_0x2faad4- -0x445);}return 0x0;}function stripEm(_0x237c16){var _0x3bcd0d={'jENTY':function(_0x2a4a1a,_0x1a51c3){return _0x2a4a1a==_0x1a51c3;}};function _0x29313b(_0x13820d,_0x2130fd){return _0x210ec9(_0x2130fd,_0x13820d- -0x666);}function _0x19093b(_0x2e78af,_0x3c1ef0){return _0x210ec9(_0x2e78af,_0x3c1ef0- -0x778);}return String(_0x3bcd0d[_0x19093b('kFo!',0x1f2)](null,_0x237c16)?'':_0x237c16)[_0x19093b('9]k$',0x3)](/<\/?em>/g,'');}function _0x1d0a(_0x35364a,_0x4888ea){_0x35364a=_0x35364a-0x1eb;var _0x1902a1=_0x1902();var _0x1d0a4b=_0x1902a1[_0x35364a];if(_0x1d0a['uMGCaa']===undefined){var _0xeddaaf=function(_0x3be938){var _0x41de3f='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';var _0x3beea3='',_0x29e2bf='';for(var _0x109780=0x0,_0x18577a,_0x29994f,_0x39cf3d=0x0;_0x29994f=_0x3be938['charAt'](_0x39cf3d++);~_0x29994f&&(_0x18577a=_0x109780%0x4?_0x18577a*0x40+_0x29994f:_0x29994f,_0x109780++%0x4)?_0x3beea3+=String['fromCharCode'](0xff&_0x18577a>>(-0x2*_0x109780&0x6)):0x0){_0x29994f=_0x41de3f['indexOf'](_0x29994f);}for(var _0x5be917=0x0,_0x4a0d69=_0x3beea3['length'];_0x5be917<_0x4a0d69;_0x5be917++){_0x29e2bf+='%'+('00'+_0x3beea3['charCodeAt'](_0x5be917)['toString'](0x10))['slice'](-0x2);}return decodeURIComponent(_0x29e2bf);};var _0x2aea60=function(_0x5aaea7,_0x1b3614){var _0xf066eb=[],_0x427412=0x0,_0x10ae65,_0x21782a='';_0x5aaea7=_0xeddaaf(_0x5aaea7);var _0x160ee5;for(_0x160ee5=0x0;_0x160ee5<0x100;_0x160ee5++){_0xf066eb[_0x160ee5]=_0x160ee5;}for(_0x160ee5=0x0;_0x160ee5<0x100;_0x160ee5++){_0x427412=(_0x427412+_0xf066eb[_0x160ee5]+_0x1b3614['charCodeAt'](_0x160ee5%_0x1b3614['length']))%0x100,_0x10ae65=_0xf066eb[_0x160ee5],_0xf066eb[_0x160ee5]=_0xf066eb[_0x427412],_0xf066eb[_0x427412]=_0x10ae65;}_0x160ee5=0x0,_0x427412=0x0;for(var _0x296cfb=0x0;_0x296cfb<_0x5aaea7['length'];_0x296cfb++){_0x160ee5=(_0x160ee5+0x1)%0x100,_0x427412=(_0x427412+_0xf066eb[_0x160ee5])%0x100,_0x10ae65=_0xf066eb[_0x160ee5],_0xf066eb[_0x160ee5]=_0xf066eb[_0x427412],_0xf066eb[_0x427412]=_0x10ae65,_0x21782a+=String['fromCharCode'](_0x5aaea7['charCodeAt'](_0x296cfb)^_0xf066eb[(_0xf066eb[_0x160ee5]+_0xf066eb[_0x427412])%0x100]);}return _0x21782a;};_0x1d0a['YMFIJR']=_0x2aea60,_0x1d0a['Nclpxk']={},_0x1d0a['uMGCaa']=!![];}var _0x42756d=_0x1902a1[0x0];_0x1d0a['uiSQiT']!==_0x42756d&&(_0x1d0a['Nclpxk']={},_0x1d0a['uiSQiT']=_0x42756d);var _0x155d70=_0x1d0a['Nclpxk'][_0x35364a];return _0x155d70===undefined?(_0x1d0a['QjphBg']===undefined&&(_0x1d0a['QjphBg']=!![]),_0x1d0a4b=_0x1d0a['YMFIJR'](_0x1d0a4b,_0x4888ea),_0x1d0a['Nclpxk'][_0x35364a]=_0x1d0a4b):_0x1d0a4b=_0x155d70,_0x1d0a4b;}function extractRouterData(_0x421104){function _0x281590(_0x24b3f7,_0x57e6ff){return _0x210ec9(_0x24b3f7,_0x57e6ff- -0x1cf);}var _0x273497=/window\._ROUTER_DATA\s*=\s*(\{[\s\S]*?\});?\s*<\/script>/[_0x281590('Fgn7',0x8d4)](_0x421104);function _0x1433c5(_0x5c648e,_0x551784){return _0x210ec9(_0x5c648e,_0x551784- -0x240);}if(!_0x273497)return null;try{return JSON[_0x1433c5('Ri#$',0x86b)](_0x273497[0x1]);}catch(_0x2dce3f){return null;}}async function apiSearch(_0x5e6285,_0x1b15ca){var _0x15f037={'lJnRd':function(_0x32747b,_0xd5513a){return _0x32747b*_0xd5513a;},'LPPxr':function(_0x332652,_0x4079db){return _0x332652+_0x4079db;},'vweZj':function(_0x298d90,_0x4f6048){return _0x298d90+_0x4f6048;},'vqgxS':function(_0x1d5660,_0x3c74e0){return _0x1d5660+_0x3c74e0;},'YDjzc':_0x31b3e1(0xab,'VIC2')+'e=','oIBjy':function(_0x574ae9,_0x4224bd){return _0x574ae9+_0x4224bd;},'OxXKj':function(_0x1c98bf,_0x5c71f4){return _0x1c98bf<_0x5c71f4;},'XHDIL':function(_0x5cad73,_0x397ad2){return _0x5cad73<_0x397ad2;},'YymhF':function(_0x1c7b4c,_0x2cab66){return _0x1c7b4c(_0x2cab66);},'pyYNx':_0x31b3e1(-0x16,'(s9N'),'mxLST':function(_0x575b86,_0x13a084){return _0x575b86(_0x13a084);},'sXvRB':function(_0x35234c,_0x2e6f0a){return _0x35234c>_0x2e6f0a;}},_0x239314={'limit':SEARCH_PAGE_SIZE,'offset':_0x15f037[_0x1a4be7('kFo!',0x557)](_0x1b15ca-0x1,SEARCH_PAGE_SIZE),'query':_0x5e6285,'search_ctx_info':'','search_entrance':_0x31b3e1(0x10d,'Os^F')+_0x1a4be7('Dvj7',0x594)+_0x31b3e1(0x31c,'4p2R')+_0x1a4be7('7d(1',0x589)+_0x1a4be7(')pR5',0x3e0)+'}','search_id':'','sub_tab_type':0x20,'tab_type':0x3},_0x52f3ff=_0x15f037[_0x1a4be7('Wg9$',0x6b1)](HOST_API_A+(_0x1a4be7('fck7',0x2c2)+_0x31b3e1(0x19f,'(s9N')+_0x31b3e1(0x97,'VCC1')+_0x1a4be7('W&K^',0x3ca)+'/?'),stdParams()),_0x188946=JSON[_0x31b3e1(0x346,'yGdk')+'y'](_0x239314),_0x3dc40b=(await axios[_0x1a4be7('fck7',0x40b)](_0x52f3ff,_0x188946,{'timeout':SOURCE_TIMEOUT,'headers':apiHeadersSigned(_0x52f3ff,_0x188946,{'Content-Type':_0x1a4be7('H43F',0x6c6)+_0x1a4be7('9]k$',0x599)})}))[_0x31b3e1(0x11d,'(s9N')];if(!_0x3dc40b||0x0!==_0x3dc40b[_0x31b3e1(0x42e,'q^S&')])throw new Error(_0x15f037[_0x31b3e1(0x10b,'Jrjc')](_0x15f037[_0x31b3e1(0x3f4,'3Az@')](_0x15f037[_0x1a4be7('Z$VX',0x4d8)],_0x3dc40b&&_0x3dc40b[_0x1a4be7('#0MP',0x48b)]),_0x3dc40b&&_0x3dc40b[_0x31b3e1(0x1ec,'1vwM')]?_0x15f037[_0x31b3e1(0x3a8,'H43F')]('\x20('+_0x3dc40b[_0x31b3e1(0x349,'C*[7')],')'):''));function _0x31b3e1(_0x5400dd,_0x12ba78){return _0x210ec9(_0x12ba78,_0x5400dd- -0x66a);}for(var _0x426785=_0x3dc40b[_0x31b3e1(0x38d,'7d(1')]&&_0x3dc40b[_0x1a4be7('Os^F',0x282)][_0x1a4be7('#LOp',0x4f5)+_0x31b3e1(0x286,'3Az@')]||[],_0x385b47=[],_0x5bdd16=0x0;_0x15f037[_0x1a4be7('RIA6',0x458)](_0x5bdd16,_0x426785[_0x1a4be7('k[CW',0x33f)]);_0x5bdd16++)for(var _0x1532d0=_0x426785[_0x5bdd16][_0x1a4be7('Z$VX',0x53d)]||[],_0x1fd997=0x0;_0x15f037[_0x31b3e1(0x316,'q^S&')](_0x1fd997,_0x1532d0[_0x1a4be7('57[W',0x556)]);_0x1fd997++){var _0x55f6a1=_0x1532d0[_0x1fd997];if(_0x55f6a1&&_0x55f6a1[_0x1a4be7('GGTR',0x206)]){for(var _0x1426e3=[],_0x1ca172=_0x55f6a1[_0x31b3e1(-0x28,'fck7')+_0x1a4be7('C*[7',0x606)]||[],_0x2fa9e4=0x0;_0x15f037[_0x1a4be7('yGdk',0x372)](_0x2fa9e4,_0x1ca172[_0x31b3e1(0xaf,'WYGB')]);_0x2fa9e4++)_0x1ca172[_0x2fa9e4]&&_0x1ca172[_0x2fa9e4][_0x31b3e1(0x178,'3Az@')]&&_0x1426e3[_0x1a4be7('Mfaf',0x47d)](_0x1ca172[_0x2fa9e4][_0x1a4be7('C*[7',0x65a)]);var _0x30383e=Number(_0x55f6a1[_0x31b3e1(0x258,'Fgn7')+_0x31b3e1(0x325,'GGTR')])||0x0;_0x385b47[_0x1a4be7('!3ke',0x5ac)]({'id':_0x15f037[_0x1a4be7('xkxB',0x373)](String,_0x55f6a1[_0x31b3e1(0x312,'Ri#$')]),'platform':_0x15f037[_0x1a4be7('Wg9$',0x6cf)],'title':_0x15f037[_0x1a4be7('bU[4',0x5ed)](stripEm,_0x55f6a1[_0x1a4be7('q^S&',0x5f8)+'e'])||_0x31b3e1(0xf1,'K%bV'),'artist':_0x1426e3[_0x1a4be7('fck7',0x6c4)]('/')||_0x1a4be7('^#s#',0x6b4),'album':_0x55f6a1[_0x1a4be7('fck7',0x6a8)+_0x31b3e1(0x102,'Wg9$')]&&_0x55f6a1[_0x1a4be7('1vwM',0x29c)+_0x31b3e1(0x2d5,'gp9v')][_0x1a4be7('RIA6',0x395)+_0x31b3e1(0x1c5,'yGdk')]||void 0x0,'artwork':_0x55f6a1[_0x1a4be7('kFo!',0x3f5)+'l']||void 0x0,'duration':_0x15f037[_0x31b3e1(0x284,'Mfaf')](_0x30383e,0x0)?Math[_0x31b3e1(-0x8d,'k[CW')](_0x30383e):void 0x0,'version':_0x55f6a1[_0x1a4be7('Jrjc',0x2e3)+_0x31b3e1(0x212,'1vwM')+_0x31b3e1(0x1b7,'Ri#$')]||void 0x0,'fee':0x0,'alias':void 0x0});}}function _0x1a4be7(_0x2f155c,_0x50ef34){return _0x210ec9(_0x2f155c,_0x50ef34- -0x400);}return _0x385b47;}async function apiDetail(_0x5257bb){var _0x3605a0={'DSFZm':function(_0x369b7a,_0xa4520b){return _0x369b7a+_0xa4520b;},'EHXzD':function(_0x115b6d){return _0x115b6d();},'PjClH':function(_0x1d81a9,_0x5aded2,_0x42f27e){return _0x1d81a9(_0x5aded2,_0x42f27e);}};function _0x34028b(_0x437cd2,_0x1e46a6){return _0x2fa38d(_0x437cd2-0x437,_0x1e46a6);}function _0x564c39(_0x1f858a,_0x17eb05){return _0x2fa38d(_0x1f858a-0x551,_0x17eb05);}var _0x49b9d1=_0x3605a0[_0x564c39(0x55b,'srkF')](_0x3605a0[_0x34028b(0x444,')pR5')](HOST_API_A,_0x564c39(0x600,')pR5')+_0x34028b(0x912,'E)B1')+_0x564c39(0x949,'K%bV')+_0x34028b(0x42d,'1vwM')+_0x564c39(0x743,'Jrjc')),encodeURIComponent(String(_0x5257bb)))+'&'+_0x3605a0[_0x564c39(0x9a7,'1vwM')](stdParams),_0x1a3825=(await axios[_0x34028b(0x8af,'Os^F')](_0x49b9d1,{'timeout':SOURCE_TIMEOUT,'headers':_0x3605a0[_0x564c39(0x9c4,'57[W')](apiHeadersSigned,_0x49b9d1,'')}))[_0x564c39(0x927,'W&K^')];if(!_0x1a3825||0x0!==_0x1a3825[_0x34028b(0x52f,'1vwM')])throw new Error(_0x34028b(0x952,'&(EQ')+'e='+(_0x1a3825&&_0x1a3825[_0x34028b(0x915,'q^S&')]));return _0x1a3825[_0x564c39(0x889,'#LOp')]||{};}async function apiVideoModel(_0x417bea,_0x3b6b48,_0x4b7698,_0x244161){var _0x3f42dc={'iAfKp':function(_0x24cc83,_0x5547c1){return _0x24cc83(_0x5547c1);},'vVFsR':function(_0x1d3918){return _0x1d3918();},'MKhjo':function(_0x40d943,_0xb5c997){return _0x40d943!==_0xb5c997;},'PMsTZ':function(_0x42e129,_0x5d7870){return _0x42e129===_0x5d7870;},'mEOgd':_0x3362d8(0x7d5,'&F*#')+'e=','DCtAF':_0x350ae8(0x608,'Mfaf')+_0x3362d8(0x571,'9]k$')+_0x3362d8(0x52d,'57[W'),'lUrXz':function(_0x122e19,_0x390060){return _0x122e19<_0x390060;},'Gyvif':function(_0x1c56f8,_0xc8a8e6){return _0x1c56f8(_0xc8a8e6);},'pRHBA':function(_0x484581,_0x411e62){return _0x484581(_0x411e62);},'YogjE':_0x350ae8(0x535,'1vwM')+_0x350ae8(0x351,'&F*#')+_0x350ae8(0x41e,'yGdk')};function _0x350ae8(_0xaaaaab,_0x410b99){return _0x210ec9(_0x410b99,_0xaaaaab- -0x2ef);}function _0x3362d8(_0x2ba069,_0x5f5d66){return _0x210ec9(_0x5f5d66,_0x2ba069- -0x14c);}var _0x30ad99={'audio_type':0x0,'bgm_used':0x0,'book_id':String(_0x3b6b48),'device_score':0x0,'item_ids':[_0x3f42dc[_0x350ae8(0x564,'!3ke')](String,_0x3b6b48)],'multi_shift':!0x0,'source':_0x350ae8(0x644,'K%bV')+_0x350ae8(0x689,'Jrjc')+_0x350ae8(0x3aa,'WYGB')+_0x3362d8(0x56b,'Ri#$'),'tone_id':0x0,'user_select_start_para':0x0,'user_select_start_para_off':0x0},_0x3c6882=JSON[_0x350ae8(0x616,'W&K^')+'y'](_0x30ad99),_0x4514ff=_0x417bea+(_0x350ae8(0x5c6,'4p2R')+_0x350ae8(0x4ef,'3Az@')+_0x350ae8(0x536,'VCC1')+_0x3362d8(0x595,'9]k$')+_0x350ae8(0x51f,'srkF'))+_0x3f42dc[_0x3362d8(0x635,'&Q3X')](_0x4b7698),_0xbbe297=(await axios[_0x350ae8(0x478,'Os^F')](_0x4514ff,_0x3c6882,{'timeout':RACE_TIMEOUT,'headers':apiHeadersSigned(_0x4514ff,_0x3c6882,{'Content-Type':_0x350ae8(0x400,'chim')+_0x3362d8(0x5cf,'u&yy')})}))[_0x350ae8(0x541,'3Az@')];if(!_0xbbe297||_0x3f42dc[_0x3362d8(0x650,'Mfaf')](0x0,_0xbbe297[_0x350ae8(0x350,'W&K^')])){var _0x2e0bf8=new Error(_0xbbe297&&_0x3f42dc[_0x3362d8(0x7a3,'WYGB')](0x1388,_0xbbe297[_0x3362d8(0x93a,'Wg9$')])?_0x350ae8(0x7ee,'fQER')+_0x350ae8(0x34d,'TwcV')+_0x3362d8(0x72d,'bN@9')+_0x350ae8(0x5fd,'Z$VX')+'）':_0x3f42dc[_0x350ae8(0x544,'Os^F')]+(_0xbbe297&&_0xbbe297[_0x350ae8(0x60b,'u&yy')]));throw _0x2e0bf8[_0x3362d8(0x686,'fck7')]=_0xbbe297&&_0xbbe297[_0x350ae8(0x2e0,'TwcV')],_0x2e0bf8[_0x350ae8(0x4e9,'9]k$')+_0x3362d8(0x7cd,'Mfaf')]=_0x244161,_0x2e0bf8;}var _0x42aa26=_0xbbe297[_0x350ae8(0x469,'^HDL')]&&_0xbbe297[_0x350ae8(0x541,'3Az@')][_0x3362d8(0x60a,'&Q3X')+_0x350ae8(0x503,'K%bV')+'s']||[];if(!_0x42aa26[_0x3362d8(0x713,'kFo!')])throw new Error(_0x3362d8(0x825,'Jrjc')+_0x350ae8(0x31b,'u&yy')+_0x350ae8(0x627,'gp9v')+'空');var _0x585360=_0x42aa26[0x0][_0x3362d8(0x537,'57[W')+_0x350ae8(0x7bb,'k[CW')],_0x4a5e4d=_0x3362d8(0x8d3,'&Q3X')==typeof _0x585360?JSON[_0x350ae8(0x3cd,'Wo[k')](_0x585360):_0x585360;if(!_0x4a5e4d||0xa!==_0x4a5e4d[_0x3362d8(0x4b8,'fck7')])throw new Error(_0x3f42dc[_0x350ae8(0x61b,'VCC1')]+(_0x4a5e4d&&_0x4a5e4d[_0x3362d8(0x51a,'C*[7')]));for(var _0x14c49b=_0x4a5e4d[_0x350ae8(0x4ee,'1vwM')+'st']||[],_0x15d2b2={},_0x17053b=0x0;_0x3f42dc[_0x350ae8(0x791,'Jrjc')](_0x17053b,_0x14c49b[_0x350ae8(0x42a,'WYGB')]);_0x17053b++){var _0x15760a=_0x14c49b[_0x17053b],_0x2abf39=_0x15760a&&_0x15760a[_0x3362d8(0x596,'#0MP')+'ta']||{},_0x2dd31b=_0x2abf39[_0x3362d8(0x5f6,'&Q3X')],_0x55f057=_0x15760a[_0x3362d8(0x88c,'^#s#')]||_0x15760a[_0x3362d8(0x984,'chim')];if(_0x2dd31b&&_0x55f057){var _0x25fa51=_0x15760a&&_0x15760a[_0x350ae8(0x6dc,'&F*#')+_0x350ae8(0x388,'Dvj7')]||{};_0x15d2b2[_0x2dd31b]={'size':Number(_0x2abf39[_0x350ae8(0x7da,'#LOp')])||0x0,'bitrate':_0x3f42dc[_0x350ae8(0x563,'K%bV')](Number,_0x2abf39[_0x350ae8(0x78f,'bU[4')+_0x350ae8(0x3ac,'chim')]||_0x2abf39[_0x3362d8(0x8a2,'WYGB')])||0x0,'sampleRate':_0x3f42dc[_0x350ae8(0x52c,'VIC2')](Number,_0x2abf39[_0x350ae8(0x646,'srkF')+_0x3362d8(0x9ab,'&Q3X')+'e'])||0x0,'codec':_0x3f42dc[_0x3362d8(0x5af,'xkxB')](String,_0x2abf39[_0x3362d8(0x8e2,'H43F')+'pe']||''),'vtype':String(_0x2abf39[_0x3362d8(0x8c2,'H43F')]||''),'fileHash':_0x3f42dc[_0x3362d8(0x4fc,'Jrjc')](String,_0x2abf39[_0x3362d8(0x91b,'Ri#$')+'h']||''),'url':String(_0x55f057),'urlExpire':_0x15760a[_0x3362d8(0x888,'fck7')+'re'],'backupUrl':_0x3f42dc[_0x350ae8(0x36a,'Wg9$')](String,_0x15760a[_0x3362d8(0x676,'E)B1')+'rl']||''),'encrypt':!!_0x25fa51[_0x3362d8(0x947,'Jrjc')],'kid':_0x25fa51[_0x350ae8(0x7dc,'3Az@')]||'','spadeA':_0x25fa51[_0x3362d8(0x72f,'W&K^')]||'','method':_0x25fa51[_0x350ae8(0x640,'GGTR')+_0x350ae8(0x5f8,'57[W')+'d']||''};}}if(!Object[_0x350ae8(0x4d1,'yGdk')](_0x15d2b2)[_0x350ae8(0x416,'Ri#$')])throw new Error(_0x3f42dc[_0x3362d8(0x870,'Z$VX')]);return _0x15d2b2;}var ssrPageCache={};async function fetchMSSRPage(_0x9c01a1){function _0xfb3da2(_0x5d0eb0,_0x12c029){return _0x210ec9(_0x5d0eb0,_0x12c029- -0x4b2);}var _0x9056b6={'xnHva':function(_0x1b248f,_0x2b4795){return _0x1b248f(_0x2b4795);},'azVQP':function(_0x5e64d6,_0x1da961){return _0x5e64d6<_0x1da961;},'gWNfx':function(_0x4e3d0f,_0x159775){return _0x4e3d0f+_0x159775;},'aiwEk':_0xfb3da2('kFo!',0x404)+_0xfb3da2(')pR5',0x313)+_0xfb3da2('H43F',0x573)+_0xfb3da2(')pR5',0x341),'siPFk':function(_0x32fe1b,_0x3fb11a){return _0x32fe1b(_0x3fb11a);},'zkyzq':_0x5687bb('K%bV',0x5ee),'mtioU':function(_0x2487a,_0x33d311){return _0x2487a==_0x33d311;},'xceKz':_0x5687bb('&Q3X',0x8c2),'GEoMs':_0xfb3da2('57[W',0x3ff)+_0xfb3da2('3Az@',0x393)+_0x5687bb('#LOp',0x880)},_0x3b4fe6=_0x9056b6[_0xfb3da2('RIA6',0x202)](String,_0x9c01a1),_0x2f65a1=ssrPageCache[_0x3b4fe6];if(_0x2f65a1&&_0x9056b6[_0x5687bb('&F*#',0x79d)](Date[_0x5687bb('57[W',0x659)]()-_0x2f65a1['at'],SSR_PAGE_CACHE_TTL))return _0x2f65a1[_0x5687bb('bU[4',0x688)];function _0x5687bb(_0x39750f,_0x3e7436){return _0x210ec9(_0x39750f,_0x3e7436- -0x1b3);}var _0x1812fd=await axios[_0xfb3da2('3Az@',0x542)](_0x9056b6[_0x5687bb('VIC2',0x7e3)](_0x9056b6[_0xfb3da2('srkF',0x4ba)](HOST_M_SITE,_0x5687bb('Fgn7',0x866)),_0x3b4fe6),{'timeout':SSR_TIMEOUT,'headers':apiHeaders({'Accept':_0x9056b6[_0xfb3da2('TwcV',0x387)]})}),_0x180100=_0x9056b6[_0x5687bb('H43F',0x4f3)](extractRouterData,_0x9056b6[_0x5687bb('#LOp',0x8ce)]==typeof _0x1812fd[_0x5687bb('Jrjc',0x7ef)]?_0x1812fd[_0xfb3da2('7d(1',0x545)]:String(_0x1812fd[_0xfb3da2('C*[7',0x22c)])),_0x1f3267=null;if(_0x180100&&_0x180100[_0x5687bb('Re3l',0x714)+'ta'])for(var _0x45a1c0 in _0x180100[_0xfb3da2('srkF',0x358)+'ta']){var _0x4c6c4a=_0x180100[_0xfb3da2('^HDL',0x4a9)+'ta'][_0x45a1c0];if(_0x4c6c4a&&_0x9056b6[_0x5687bb('TwcV',0x8c1)](_0x5687bb('Wg9$',0x5de),typeof _0x4c6c4a)&&_0x4c6c4a[_0xfb3da2('Os^F',0x118)]&&_0x9056b6[_0x5687bb('Dvj7',0x8da)]==typeof _0x4c6c4a[_0xfb3da2('^#s#',0x3bb)]){_0x1f3267=_0x4c6c4a[_0x5687bb('VCC1',0x56f)];break;}}if(!_0x1f3267)throw new Error(_0x9056b6[_0xfb3da2('(s9N',0x40b)]);var _0x3fd4e9={'lyricType':_0x9056b6[_0xfb3da2('q^S&',0x574)](Number,_0x1f3267[_0x5687bb('W&K^',0x445)+'pe'])||0x0,'lyricInfo':_0x9056b6[_0x5687bb('bU[4',0x74e)]==typeof _0x1f3267[_0x5687bb('fQER',0x541)+'fo']?_0x1f3267[_0x5687bb('K%bV',0x607)+'fo']:'','bookInfo':_0x1f3267[_0xfb3da2('Os^F',0x2a7)+_0x5687bb('Re3l',0x804)]||{},'videoInfo':_0x1f3267[_0xfb3da2('^#s#',0x2d6)+'fo']||{}};return ssrPageCache[_0x3b4fe6]={'at':Date[_0xfb3da2('3Az@',0x584)](),'data':_0x3fd4e9},_0x3fd4e9;}function _0x2fa38d(_0x59f0aa,_0x7080e6){return _0x1d0a(_0x59f0aa- -0x1f5,_0x7080e6);}var topCache=null;async function fetchTopGroups(){var _0x2b0870={'FwqrI':function(_0x4a31b5,_0x55f74b){return _0x4a31b5-_0x55f74b;},'bsQpJ':_0x45c567('Mfaf',0x336)+_0x2dfa35('VIC2',0x677)+_0x45c567('57[W',0x4)};function _0x2dfa35(_0x584a28,_0xd8f48c){return _0x2fa38d(_0xd8f48c-0x54c,_0x584a28);}function _0x45c567(_0x48f735,_0x33d4d9){return _0x2fa38d(_0x33d4d9- -0xfb,_0x48f735);}if(topCache&&_0x2b0870[_0x45c567('3Az@',0x2c8)](Date[_0x45c567('yGdk',0x1a0)](),topCache['at'])<TOP_CACHE_TTL)return topCache[_0x2dfa35('57[W',0x61c)];var _0x5581e4=await axios[_0x45c567('Dvj7',0xf1)](HOST_SITE+'/',{'timeout':SSR_TIMEOUT,'headers':apiHeaders()}),_0x19f8c1=extractRouterData(_0x2dfa35('H43F',0x909)==typeof _0x5581e4[_0x2dfa35('#LOp',0x884)]?_0x5581e4[_0x45c567('W&K^',0x2db)]:String(_0x5581e4[_0x45c567('3Az@',0x17b)])),_0x18a099=_0x19f8c1&&_0x19f8c1[_0x45c567('chim',0x3ce)+'ta']&&_0x19f8c1[_0x45c567('Mfaf',0x284)+'ta'][_0x45c567('Wo[k',0x31b)]&&_0x19f8c1[_0x45c567('&F*#',-0xfb)+'ta'][_0x2dfa35('!3ke',0x5ad)][_0x45c567('!3ke',0x1d8)]&&_0x19f8c1[_0x45c567('^HDL',0x2a6)+'ta'][_0x45c567('9]k$',0x290)][_0x45c567('E)B1',0x3bc)][_0x2dfa35('&(EQ',0x763)]&&_0x19f8c1[_0x2dfa35('!3ke',0xa48)+'ta'][_0x45c567('Wg9$',0x3e1)][_0x45c567('bN@9',0x1e2)][_0x2dfa35('RIA6',0x8ac)][_0x2dfa35('Re3l',0xa5e)+_0x45c567('Re3l',0x292)]||null;if(!_0x18a099||!_0x18a099[_0x2dfa35('VIC2',0x712)])throw new Error(_0x2b0870[_0x45c567('Ri#$',0x438)]);return topCache={'at':Date[_0x45c567('7d(1',0x158)](),'groups':_0x18a099},_0x18a099;}async function searchImpl(_0x50f7f5,_0x4f3d03,_0x4afee8){var _0x43785f={'dmSrX':_0x52137e(0x62a,'VIC2'),'HgpwP':function(_0x1cf864,_0x533d6b){return _0x1cf864(_0x533d6b);},'IJNRE':function(_0x470820,_0x30fcdd){return _0x470820!==_0x30fcdd;},'qRjFW':function(_0x3134ff,_0x3fe12b){return _0x3134ff>_0x3fe12b;}},_0x4e76ca=_0x50f7f5&&_0x43785f[_0x6fc715('fQER',0x60b)]==typeof _0x50f7f5?_0x43785f[_0x6fc715('3Az@',0x601)](String,_0x50f7f5[_0x6fc715('bN@9',0x7f9)]||'')[_0x52137e(0x278,')pR5')]():String(_0x50f7f5||'')[_0x52137e(0x661,'Wo[k')]();if(!_0x4e76ca)return{'isEnd':!0x0,'data':[]};if(_0x43785f[_0x52137e(0x473,'3Az@')](_0x52137e(0x224,'#LOp'),_0x4afee8))return{'isEnd':!0x0,'data':[]};function _0x52137e(_0x3c26e3,_0x35c5cd){return _0x210ec9(_0x35c5cd,_0x3c26e3- -0x488);}function _0x6fc715(_0x9012dc,_0x4c9422){return _0x210ec9(_0x9012dc,_0x4c9422- -0xe7);}var _0x4e3584=_0x43785f[_0x52137e(0x4d9,'Mfaf')](_0x43785f[_0x6fc715('^#s#',0x73f)](Number,_0x4f3d03),0x0)?Math[_0x52137e(0x3ba,'W&K^')](_0x43785f[_0x52137e(0x3d2,'bU[4')](Number,_0x4f3d03)):0x1,_0x732a1e=await apiSearch(_0x4e76ca,_0x4e3584);return{'isEnd':_0x732a1e[_0x6fc715('&Q3X',0x87e)]<SEARCH_PAGE_SIZE,'data':_0x732a1e};}function pickTier(_0x9fca44,_0x87f93a){return _0x9fca44[_0x87f93a]||null;}function fillItemQualitySizes(_0x24b672,_0x139a39){function _0x1b26e5(_0x241a8b,_0x3ecebe){return _0x2fa38d(_0x241a8b-0x49a,_0x3ecebe);}var _0x7815db={'KjhSW':function(_0x57c66d,_0x4f1bb1){return _0x57c66d==_0x4f1bb1;},'yWZnw':function(_0x36740a,_0x253e30){return _0x36740a>_0x253e30;},'SAojw':function(_0x735dac,_0x248f30){return _0x735dac>_0x248f30;},'QwaAo':function(_0x22ab0c,_0x4a47e8){return _0x22ab0c/_0x4a47e8;},'PaUfz':function(_0x19e4fc,_0x23fd89){return _0x19e4fc*_0x23fd89;}};function _0x262c38(_0x5181e2,_0x218dff){return _0x2fa38d(_0x5181e2-0x4a8,_0x218dff);}if(_0x24b672&&_0x139a39){var _0x107add=_0x24b672[_0x1b26e5(0x6e6,'#0MP')+'s'];for(var _0x59ed64 in _0x107add&&_0x7815db[_0x1b26e5(0x5d7,'VCC1')](_0x262c38(0x65b,'C*[7'),typeof _0x107add)||(_0x107add={},_0x24b672[_0x1b26e5(0x9b4,'TwcV')+'s']=_0x107add),_0x139a39)if(Object[_0x262c38(0x9d3,'Wg9$')+'e'][_0x1b26e5(0x4e0,'Jrjc')+_0x1b26e5(0x6ef,'#0MP')][_0x262c38(0x5ae,'chim')](_0x139a39,_0x59ed64)){var _0x11b155=INTERNAL_STATIC_HOST[_0x59ed64],_0x418072=_0x139a39[_0x59ed64];if(_0x11b155&&_0x418072){var _0x1d6d05=_0x107add[_0x11b155];_0x1d6d05&&_0x1b26e5(0x4ca,'9]k$')==typeof _0x1d6d05||(_0x1d6d05={},_0x107add[_0x11b155]=_0x1d6d05),_0x7815db[_0x262c38(0x7ee,'C*[7')](_0x418072[_0x262c38(0x765,'k[CW')],0x0)&&(_0x1d6d05[_0x1b26e5(0x89f,'Re3l')]=_0x418072[_0x262c38(0x7b7,'fQER')]),_0x418072[_0x262c38(0x71a,'kFo!')]>0x0&&(_0x1d6d05[_0x1b26e5(0x5a1,'Re3l')]=_0x418072[_0x1b26e5(0x582,'^HDL')]);}}if(!_0x24b672[_0x1b26e5(0x688,'RIA6')]&&_0x139a39[_0x1b26e5(0x685,'Z$VX')]&&_0x139a39[_0x262c38(0x9a6,'K%bV')][_0x262c38(0x9ea,'H43F')]){var _0x1e824f=_0x139a39[_0x262c38(0x6e4,'TwcV')]&&_0x139a39[_0x1b26e5(0x878,'gp9v')][_0x262c38(0x89f,'(s9N')]||_0x139a39[_0x1b26e5(0x843,'yGdk')]&&_0x139a39[_0x1b26e5(0x73d,'chim')][_0x262c38(0x5fe,'3Az@')]||0x0;if(_0x7815db[_0x1b26e5(0x6d8,'4p2R')](_0x1e824f,0x0)){var _0x6a0da7=Math[_0x1b26e5(0x927,'fQER')](_0x7815db[_0x262c38(0x7a9,'Re3l')](_0x7815db[_0x262c38(0x5f5,'GGTR')](0x8,_0x139a39[_0x1b26e5(0x72b,'&F*#')][_0x1b26e5(0x945,'^#s#')]),_0x1e824f));_0x6a0da7>0x0&&_0x6a0da7<0x1c20&&(_0x24b672[_0x1b26e5(0x974,'u&yy')]=_0x6a0da7);}}}}function _0x210ec9(_0x511608,_0x28393f){return _0x1d0a(_0x28393f-0x3c5,_0x511608);}async function getMediaSourceImpl(_0x4760a5,_0x6f305){function _0x5f0710(_0x2b5074,_0x259cf0){return _0x2fa38d(_0x2b5074-0x419,_0x259cf0);}var _0x2885d2={'rFGJT':function(_0x7a9cbb,_0x27f35d,_0x30b016){return _0x7a9cbb(_0x27f35d,_0x30b016);},'JhjDV':_0x4844b5('Dvj7',0x420)+_0x5f0710(0x8ca,'C*[7')+_0x5f0710(0x4f1,'^HDL'),'ezwbe':function(_0x2c8cda,_0x15f4e4){return _0x2c8cda(_0x15f4e4);},'dOZsJ':function(_0x281a92,_0x5e451d){return _0x281a92<_0x5e451d;},'oHSXH':function(_0x314a4,_0x34e38e,_0x2d8227,_0xda97cc,_0x542dba){return _0x314a4(_0x34e38e,_0x2d8227,_0xda97cc,_0x542dba);},'idhAV':function(_0x586e7f,_0x49d249){return _0x586e7f+_0x49d249;},'xcPuu':function(_0x1f88b9,_0x4457f2){return _0x1f88b9<_0x4457f2;},'ZrpSt':function(_0x20abe4,_0x46dd04){return _0x20abe4>_0x46dd04;},'xtBwM':function(_0x53071c,_0x385339){return _0x53071c+_0x385339;},'SeisM':_0x4844b5('Os^F',0x318),'ZWYKY':_0x4844b5('WYGB',0x2f7)+'失败','BcYuC':_0x4844b5('#0MP',0x323),'kYXcP':_0x5f0710(0x709,'fQER')+'用'};if(!_0x4760a5||!_0x4760a5['id'])throw new Error(_0x2885d2[_0x4844b5('1vwM',0x390)]);var _0x5622fc=String(_0x4760a5['id']),_0x55cc6a=_0x2885d2[_0x5f0710(0x62f,'xkxB')](Number,_0x4760a5[_0x4844b5('Fgn7',0x3dc)])||0x0,_0x288eb7=normalizeQuality(_0x6f305),_0x4b4443=HOST_TO_INTERNAL[_0x288eb7][_0x5f0710(0x4af,'VCC1')](),_0x562cfc=Date[_0x4844b5('kFo!',0x36e)]()+RESOLVE_BUDGET_MS;resolveDeadlineAt=_0x562cfc;for(var _0x3c9337=null,_0x20414a=null,_0x38228f=null,_0x214cbb=0x0;_0x2885d2[_0x4844b5('yGdk',-0x25)](_0x214cbb,0x2)&&!_0x3c9337;_0x214cbb++)try{_0x3c9337=await _0x2885d2[_0x5f0710(0x5c4,'bU[4')](apiVideoModel,HOST_API_B,_0x5622fc,stdParams,_0x5f0710(0x667,'q^S&'));}catch(_0xe0e54f){if(0x1388===(_0x20414a=_0xe0e54f&&_0xe0e54f[_0x5f0710(0x8cf,'^#s#')])){_0x38228f=_0xe0e54f;break;}0x0===_0x214cbb&&(await new Promise(function(_0x5be4a6){function _0x172fb2(_0x4420e2,_0x53b6d2){return _0x5f0710(_0x53b6d2- -0x412,_0x4420e2);}_0x2885d2[_0x172fb2('Ri#$',0x52f)](setTimeout,_0x5be4a6,0x78);}));}function _0x4844b5(_0x578378,_0x36bbbc){return _0x2fa38d(_0x36bbbc- -0x64,_0x578378);}if(!_0x3c9337){if(_0x38228f)throw _0x38228f[_0x5f0710(0x5b9,'^HDL')+_0x5f0710(0x788,'VCC1')]=!0x0,_0x38228f;throw new Error(_0x2885d2[_0x4844b5('bN@9',0x4d)](_0x4844b5('H43F',0x304)+_0x4844b5('3Az@',0x4c5)+_0x4844b5('#LOp',0x33e),_0x20414a)+_0x5f0710(0x855,'bN@9'));}fillItemQualitySizes(_0x4760a5,_0x3c9337);for(var _0x3c23d=null,_0x33f3ef=0x0;_0x2885d2[_0x5f0710(0x8fb,'H43F')](_0x33f3ef,_0x4b4443[_0x4844b5('Wo[k',-0x52)])&&!_0x2885d2[_0x5f0710(0x8c2,'Re3l')](Date[_0x5f0710(0x886,'H43F')](),_0x562cfc);_0x33f3ef++){var _0xdb192e=_0x2885d2[_0x5f0710(0x945,'VCC1')](pickTier,_0x3c9337,_0x4b4443[_0x33f3ef]);if(_0xdb192e){if(MEDIA_URL_ALLOW_RE[_0x4844b5('3Az@',0x117)](_0xdb192e[_0x5f0710(0x534,'9]k$')])){var _0x4ae8f2='';if(_0xdb192e[_0x4844b5('GGTR',0x4a0)]){if(FORCE_PLAIN){_0x3c23d=new Error(_0x2885d2[_0x4844b5('Ri#$',0x8d)](_0x5f0710(0x946,'E)B1'),_0x4b4443[_0x33f3ef])+(_0x4844b5('Mfaf',0xa1)+_0x5f0710(0x48b,'1vwM')+_0x5f0710(0x79a,'W&K^')));continue;}if(!(_0x4ae8f2=FQ[_0x4844b5('Fgn7',0x2ad)+'y'](_0xdb192e[_0x4844b5('VCC1',0x1fa)]))){_0x3c23d=new Error(_0x2885d2[_0x4844b5('GGTR',0xb4)]+_0x4b4443[_0x33f3ef]+_0x2885d2[_0x4844b5('Z$VX',0x52)]);continue;}}if(await probeMediaMagic(_0xdb192e[_0x5f0710(0x957,'GGTR')])){var _0x4828a7=honestQuality(_0x4b4443[_0x33f3ef],_0xdb192e[_0x4844b5('xkxB',0x3ac)],_0x55cc6a),_0x18df8a={'url':_0xdb192e[_0x5f0710(0x471,'Wg9$')],'quality':_0x4828a7,'headers':{'User-Agent':UA},'actualQuality':_0x4828a7,'size':_0xdb192e[_0x4844b5('W&K^',0x19d)]>0x0?_0xdb192e[_0x4844b5('TwcV',0x411)]:void 0x0,'bitrate':_0x2885d2[_0x5f0710(0x77c,'#0MP')](_0xdb192e[_0x4844b5('GGTR',0x210)],0x0)?_0xdb192e[_0x5f0710(0x770,'VCC1')]:void 0x0,'sampleRate':_0xdb192e[_0x4844b5('Ri#$',0x137)+'te']>0x0?_0xdb192e[_0x4844b5('Re3l',0x444)+'te']:void 0x0,'codec':_0xdb192e[_0x4844b5('Re3l',0xfe)]||void 0x0,'duration':_0x55cc6a>0x0?_0x55cc6a:void 0x0,'fileHash':_0xdb192e[_0x5f0710(0x8a4,'C*[7')]||void 0x0};return _0x4ae8f2&&(_0x18df8a[_0x5f0710(0x94f,'^HDL')]=_0x4ae8f2,_0x18df8a[_0x5f0710(0x8f6,'Wo[k')]=_0x4ae8f2,_0x18df8a[_0x5f0710(0x860,'gp9v')]=_0xdb192e[_0x5f0710(0x7d5,'yGdk')],_0x18df8a[_0x5f0710(0x7bd,'chim')+_0x5f0710(0x50e,'&(EQ')+'d']=_0xdb192e[_0x4844b5('7d(1',0x2e6)]||_0x4844b5('1vwM',0x324)+_0x4844b5('GGTR',-0x5d),_0x18df8a[_0x4844b5('4p2R',0x1b9)+_0x4844b5('H43F',0x328)]={'encrypt':!0x0,'key_hex':_0x4ae8f2,'cek':_0x4ae8f2,'kid':_0xdb192e[_0x5f0710(0x762,'srkF')],'encryption_method':_0x18df8a[_0x4844b5('chim',0x340)+_0x5f0710(0x84b,'k[CW')+'d']}),_0x18df8a;}_0x3c23d=new Error(_0x2885d2[_0x5f0710(0x5f8,'gp9v')](_0x5f0710(0x5af,'&Q3X')+_0x4b4443[_0x33f3ef],_0x2885d2[_0x4844b5('9]k$',-0x56)]));}else _0x3c23d=new Error(_0x5f0710(0x5f1,'1vwM')+_0x4844b5('Z$VX',0x342)+'验');}}throw _0x3c23d||new Error(_0x2885d2[_0x4844b5('^#s#',0x38b)]);}async function ssrMediaFallback(_0x1aeca5,_0x2918bd){var _0x4ce3d6={'KUhqD':_0x2779ec('TwcV',0x871)+'直链','Gvntb':_0x2779ec('Fgn7',0x4c0)+_0x2779ec('gp9v',0x671)+_0x2779ec(')pR5',0x7e8),'Ctvxp':function(_0x596fab,_0x5337e7){return _0x596fab(_0x5337e7);},'VAVAe':_0x2779ec('&(EQ',0x80f),'cvBbK':function(_0x26102e,_0x5db48c){return _0x26102e>_0x5db48c;}},_0xbf3b10=await fetchMSSRPage(_0x1aeca5),_0xa3b1f4=_0xbf3b10[_0x2072a9('K%bV',0x546)+'o'][_0x2072a9('TwcV',0x72b)]||_0xbf3b10[_0x2779ec('Ri#$',0x74f)+'o'][_0x2072a9('4p2R',0x589)];if(!_0xa3b1f4)throw new Error(_0x4ce3d6[_0x2779ec('4p2R',0x733)]);if(!MEDIA_URL_ALLOW_RE[_0x2779ec('Ri#$',0x8cc)](_0xa3b1f4))throw new Error(_0x4ce3d6[_0x2072a9('fck7',0x72c)]);function _0x2072a9(_0x24ed1e,_0x188406){return _0x2fa38d(_0x188406-0x408,_0x24ed1e);}function _0x2779ec(_0x37c5db,_0x35803e){return _0x2fa38d(_0x35803e-0x3e2,_0x37c5db);}var _0x21ce59=_0x4ce3d6[_0x2779ec('3Az@',0x42f)](contentLengthOf,await axios[_0x2779ec('u&yy',0x650)](_0xa3b1f4,{'timeout':RACE_TIMEOUT,'headers':apiHeaders({'Range':_0x2779ec('3Az@',0x875)+'15'}),'responseType':_0x2072a9('yGdk',0x7d5)+_0x2779ec('Re3l',0x7c4)})),_0x1f84fd=honestQuality(_0x4ce3d6[_0x2072a9('&Q3X',0x5ab)],_0x21ce59,_0x2918bd);return{'url':_0xa3b1f4,'quality':_0x1f84fd,'headers':{'User-Agent':UA},'actualQuality':_0x1f84fd,'size':_0x4ce3d6[_0x2779ec('&F*#',0x759)](_0x21ce59,0x0)?_0x21ce59:void 0x0};}function wordLineToLrcLine(_0x210cd3){var _0x3dbb26={'yuNsB':function(_0x557c78,_0x422329,_0x501991){return _0x557c78(_0x422329,_0x501991);},'VbCgl':function(_0x579960,_0x476918){return _0x579960/_0x476918;},'TXnyw':function(_0x1565d1,_0x720551){return _0x1565d1%_0x720551;},'dQlmJ':function(_0x345a55,_0x1edbce){return _0x345a55+_0x1edbce;},'vMNjI':function(_0x4fcf00,_0x14607d){return _0x4fcf00+_0x14607d;},'BSpaK':function(_0x27a244,_0x363eda){return _0x27a244<_0x363eda;}},_0x2697d7=/^\[(\d+),\d+\]/[_0x2f2a2c('Re3l',0x523)](_0x210cd3);if(!_0x2697d7)return'';var _0x324f7e=_0x210cd3[_0x4ce664(0x6b4,'u&yy')](/^\[\d+,\d+\]/,'')[_0x2f2a2c('C*[7',0x5ec)](/<\d+,\d+(?:,[^>]*)?>/g,'')[_0x2f2a2c('WYGB',0x363)]();if(!_0x324f7e)return'';function _0x4ce664(_0x2b9fdb,_0x47b609){return _0x2fa38d(_0x2b9fdb-0x366,_0x47b609);}var _0x16e7ea=_0x3dbb26[_0x4ce664(0x7c7,'k[CW')](parseInt,_0x2697d7[0x1],0xa)||0x0,_0x1b90ad=Math[_0x2f2a2c('Os^F',0x64f)](_0x16e7ea/0xea60),_0x1dcb0f=Math[_0x4ce664(0x7af,'q^S&')](_0x3dbb26[_0x2f2a2c('yGdk',0x6f0)](_0x3dbb26[_0x4ce664(0x413,'gp9v')](_0x16e7ea,0xea60),0x3e8)),_0x12fbdf=_0x16e7ea%0x3e8;function _0x2f2a2c(_0x4ba9a5,_0x516da3){return _0x2fa38d(_0x516da3-0x1e0,_0x4ba9a5);}return _0x3dbb26[_0x4ce664(0x4c2,'kFo!')](_0x3dbb26[_0x2f2a2c('gp9v',0x204)](_0x3dbb26[_0x4ce664(0x367,'VIC2')](_0x3dbb26[_0x2f2a2c('!3ke',0x603)]('[',_0x1b90ad),':')+(_0x1dcb0f<0xa?'0':'')+_0x1dcb0f,'.'),_0x12fbdf<0xa?'00':_0x3dbb26[_0x2f2a2c('3Az@',0x517)](_0x12fbdf,0x64)?'0':'')+_0x12fbdf+']'+_0x324f7e;}async function getLyricImpl(_0x420842){function _0x50cdcf(_0x39c91b,_0x28f46a){return _0x210ec9(_0x39c91b,_0x28f46a- -0x538);}var _0xa1b9af={'KqOcZ':_0x2fcece('7d(1',0x3b4)+'4','QAwCL':function(_0x39e653,_0x5689b9){return _0x39e653(_0x5689b9);},'IDQyi':function(_0x550b7a,_0x5e437b){return _0x550b7a<_0x5e437b;},'fodOL':_0x50cdcf('Wg9$',0x315)+'为空','aOlKv':_0x50cdcf('9]k$',0x415)+_0x2fcece('K%bV',0x5ca)+_0x50cdcf('7d(1',0x2a4)},_0x3dafb9=_0xa1b9af[_0x50cdcf('Mfaf',0x35b)][_0x2fcece('fck7',0x4c5)]('|');function _0x2fcece(_0x3212a9,_0x37a431){return _0x210ec9(_0x3212a9,_0x37a431- -0x29d);}var _0x144438=0x0;while(!![]){switch(_0x3dafb9[_0x144438++]){case'0':var _0x20e612=await _0xa1b9af[_0x50cdcf('k[CW',0x114)](fetchMSSRPage,_0x420842['id']);continue;case'1':if(0x2===_0x20e612[_0x2fcece('VIC2',0x3c6)+'e']&&_0x20e612[_0x50cdcf('VIC2',0x4a7)+'o']){for(var _0x15b3fa=_0x20e612[_0x2fcece('Re3l',0x5d9)+'o'][_0x2fcece('Fgn7',0x3ba)]('\x0a'),_0x2237ec=[],_0x101036=0x0;_0xa1b9af[_0x2fcece('fck7',0x6ab)](_0x101036,_0x15b3fa[_0x50cdcf('E)B1',0x10d)]);_0x101036++){var _0x3b5f40=wordLineToLrcLine(_0x15b3fa[_0x101036]);_0x3b5f40&&_0x2237ec[_0x2fcece('H43F',0x440)](_0x3b5f40);}if(!_0x2237ec[_0x2fcece('k[CW',0x4a2)])throw new Error(_0xa1b9af[_0x2fcece('Re3l',0x4a7)]);return{'rawLrc':_0x2237ec[_0x50cdcf('q^S&',0x57d)]('\x0a')};}continue;case'2':if(!_0x420842||!_0x420842['id'])throw new Error(_0xa1b9af[_0x2fcece('C*[7',0x34b)]);continue;case'3':if(0x1===_0x20e612[_0x2fcece('GGTR',0x65c)+'e']&&_0x20e612[_0x50cdcf('Wo[k',0x387)+'o'])return{'rawLrc':_0x20e612[_0x50cdcf('Fgn7',0x1ed)+'o']};continue;case'4':throw new Error(_0x50cdcf('Mfaf',0x26c)+_0x50cdcf('7d(1',0x3fa)+_0x2fcece('K%bV',0x5fd));continue;}break;}}async function getWordByWordLyricImpl(_0x4de737){function _0x162d77(_0x164ac9,_0x16a80b){return _0x2fa38d(_0x164ac9-0x5c6,_0x16a80b);}var _0x9019c7={'PsbBI':_0x162d77(0x86e,'bN@9')+_0x162d77(0x856,'3Az@')+_0x1cee31(0x5c7,'WYGB'),'kcVsL':function(_0x3af3e2,_0x47ac84){return _0x3af3e2(_0x47ac84);},'ObrnG':function(_0x4e8be3,_0x500256){return _0x4e8be3+_0x500256;},'gsQSF':_0x1cee31(0x1aa,'Ri#$')+_0x1cee31(0x248,'xkxB')+_0x162d77(0x601,'&Q3X')};if(!_0x4de737||!_0x4de737['id'])throw new Error(_0x9019c7[_0x1cee31(0x26a,'Fgn7')]);var _0x39abb4=await _0x9019c7[_0x1cee31(0x448,'#LOp')](fetchMSSRPage,_0x4de737['id']);function _0x1cee31(_0xe2fa6e,_0x8dac2f){return _0x2fa38d(_0xe2fa6e-0xc6,_0x8dac2f);}if(0x2===_0x39abb4[_0x162d77(0xa49,'WYGB')+'e']&&_0x39abb4[_0x1cee31(0x5d4,'57[W')+'o'])return _0x39abb4[_0x162d77(0x731,'Fgn7')+'o'];throw new Error(_0x9019c7[_0x162d77(0x65e,'C*[7')](_0x9019c7[_0x1cee31(0x374,'GGTR')]+_0x39abb4[_0x162d77(0x742,'fck7')+'e'],'）'));}function topListItemOf(_0x23ea91){var _0x2ed629={'DHZmm':function(_0x18df28,_0x3e0e45){return _0x18df28+_0x3e0e45;},'NiWss':_0x3203b1('9]k$',0x808)+_0x3203b1('fQER',0x792),'sSynu':_0x118ff1(0x325,'Dvj7')+_0x3203b1('#LOp',0x9a5)};function _0x3203b1(_0x1f1d28,_0x2e7ddb){return _0x210ec9(_0x1f1d28,_0x2e7ddb- -0x11d);}var _0x541e8c=(_0x23ea91[_0x118ff1(-0x9,'&F*#')]&&_0x23ea91[_0x3203b1('7d(1',0x7c9)][0x0]||{})[_0x3203b1('#0MP',0x769)+_0x118ff1(0x12c,'Jrjc')]||'';function _0x118ff1(_0x2b155d,_0x6ce86){return _0x210ec9(_0x6ce86,_0x2b155d- -0x71a);}return{'id':_0x118ff1(0xf8,'TwcV')+_0x23ea91['id'],'title':_0x23ea91[_0x118ff1(0x1b0,'GGTR')]||_0x118ff1(0x2a7,'E)B1'),'description':_0x2ed629[_0x118ff1(0x3e8,'^HDL')](_0x2ed629[_0x3203b1('kFo!',0x5a8)],_0x23ea91[_0x3203b1('Ri#$',0x580)]?_0x23ea91[_0x118ff1(-0x9,'&F*#')][_0x3203b1('Dvj7',0x60e)]:0x0)+_0x2ed629[_0x3203b1('57[W',0x82c)],'artwork':_0x541e8c,'coverImg':_0x541e8c};}function topMusicItemOf(_0x2b00d2){function _0x18a954(_0x48bffc,_0x339f88){return _0x210ec9(_0x48bffc,_0x339f88- -0x317);}function _0x3d8f48(_0x3bffed,_0x3c2b20){return _0x210ec9(_0x3c2b20,_0x3bffed- -0x3c2);}var _0x4575a8={'ARYTm':function(_0x3363e2,_0x566667){return _0x3363e2(_0x566667);},'mmfvr':_0x3d8f48(0x35d,'W&K^')};return{'id':_0x4575a8[_0x18a954('u&yy',0x66d)](String,_0x2b00d2[_0x18a954('srkF',0x6d2)]),'platform':_0x3d8f48(0x2be,'Z$VX'),'title':_0x4575a8[_0x3d8f48(0x4ea,'fck7')](stripEm,_0x2b00d2[_0x18a954('xkxB',0x301)+'e'])||_0x18a954('Dvj7',0x32d),'artist':_0x2b00d2[_0x18a954('H43F',0x68f)]||_0x4575a8[_0x18a954('#LOp',0x51a)],'album':_0x2b00d2[_0x3d8f48(0x3d8,'Dvj7')+_0x18a954('4p2R',0x5b9)]||void 0x0,'artwork':_0x2b00d2[_0x3d8f48(0x271,'Os^F')+_0x3d8f48(0x255,'4p2R')]||void 0x0,'version':_0x2b00d2[_0x3d8f48(0x25b,'GGTR')+_0x18a954('E)B1',0x621)+_0x3d8f48(0x40c,'VCC1')]||void 0x0,'fee':0x0,'alias':void 0x0};}async function getTopListsImpl(){function _0x2a5304(_0x1f661e,_0x3a65c9){return _0x2fa38d(_0x1f661e-0x51b,_0x3a65c9);}var _0x395bf7={'bzaqq':function(_0x526be6){return _0x526be6();},'kXrej':function(_0xe8d719,_0x3ff485){return _0xe8d719<_0x3ff485;},'fYVGD':_0xdb382a(0x155,'!3ke'),'misRL':function(_0x4b713a,_0x908b26){return _0x4b713a(_0x908b26);}};function _0xdb382a(_0x81a5dd,_0x5e74ed){return _0x2fa38d(_0x81a5dd-0x6,_0x5e74ed);}for(var _0x242119=await _0x395bf7[_0xdb382a(0x23d,'chim')](fetchTopGroups),_0x3a4e20=[],_0x284475=0x0;_0x395bf7[_0xdb382a(0x60,'C*[7')](_0x284475,_0x242119[_0x2a5304(0x9d0,'4p2R')]);_0x284475++){var _0x2e0985=_0x242119[_0x284475];_0x2e0985&&_0x2e0985[_0xdb382a(0x542,'VIC2')]&&_0x2e0985[_0x2a5304(0x698,'bU[4')][_0x2a5304(0x81b,'9]k$')]&&_0x3a4e20[_0x2a5304(0x5b0,'1vwM')]({'title':_0x395bf7[_0x2a5304(0x78c,'57[W')],'data':[_0x395bf7[_0x2a5304(0x9c7,'^HDL')](topListItemOf,_0x2e0985)]});}if(!_0x3a4e20[_0xdb382a(0x1c,'xkxB')])throw new Error(_0x2a5304(0x65d,'q^S&'));return _0x3a4e20;}async function getTopListDetailImpl(_0x3569a0,_0x6880f2){function _0x4a4aa4(_0x54912,_0xf1455b){return _0x2fa38d(_0x54912-0x573,_0xf1455b);}var _0x1d7274={'oqvgz':_0x71eca(0x5fa,'W&K^')+_0x71eca(0x7ab,'RIA6')+_0x4a4aa4(0x595,'Dvj7'),'ASTjO':function(_0x132276,_0x341a1c){return _0x132276>_0x341a1c;},'hwZCk':function(_0xa09c11,_0x4809d4){return _0xa09c11(_0x4809d4);},'chJvf':function(_0x40b724,_0x40d4a7){return _0x40b724===_0x40d4a7;},'GGPSk':_0x4a4aa4(0x86c,'#0MP')+'线','DWNbD':function(_0x517bcc,_0x4a9a56){return _0x517bcc*_0x4a9a56;},'Udgnn':function(_0x58ed3b,_0x3fcef8){return _0x58ed3b<_0x3fcef8;},'EVnRx':function(_0x3bcf9a,_0x46a37e){return _0x3bcf9a(_0x46a37e);},'NDBEu':function(_0x2a4493,_0x147439){return _0x2a4493>=_0x147439;},'atTcq':function(_0x242abe,_0x2dd8cd){return _0x242abe+_0x2dd8cd;}};if(!_0x3569a0||!_0x3569a0['id'])throw new Error(_0x1d7274[_0x71eca(0x7c2,'7d(1')]);for(var _0xc416e5=_0x1d7274[_0x71eca(0x7f3,'C*[7')](Number(_0x6880f2),0x0)?Math[_0x71eca(0x48d,'C*[7')](_0x1d7274[_0x4a4aa4(0x90a,'Fgn7')](Number,_0x6880f2)):0x1,_0x3523dd=await fetchTopGroups(),_0x32617f=String(_0x3569a0['id'])[_0x71eca(0x392,'Mfaf')](/^fq-top-/,''),_0x2a903d=null,_0xf6ab89=0x0;_0xf6ab89<_0x3523dd[_0x71eca(0x7d4,'srkF')];_0xf6ab89++)if(_0x1d7274[_0x4a4aa4(0x6e1,'VCC1')](String(_0x3523dd[_0xf6ab89]&&_0x3523dd[_0xf6ab89]['id']),_0x32617f)){_0x2a903d=_0x3523dd[_0xf6ab89];break;}if(!_0x2a903d)throw new Error(_0x1d7274[_0x4a4aa4(0x93c,'Jrjc')]);for(var _0x39f219=_0x2a903d[_0x4a4aa4(0x656,'Ri#$')]||[],_0x4793a4=_0x1d7274[_0x71eca(0x492,'Z$VX')](_0xc416e5-0x1,TOP_LIST_PAGE_SIZE),_0x6883b1=[],_0x238830=_0x4793a4;_0x1d7274[_0x4a4aa4(0x84b,'!3ke')](_0x238830,Math[_0x71eca(0x723,'57[W')](_0x4793a4+TOP_LIST_PAGE_SIZE,_0x39f219[_0x71eca(0x4f2,'K%bV')]));_0x238830++)_0x6883b1[_0x4a4aa4(0x65a,'fck7')](_0x1d7274[_0x4a4aa4(0x732,'gp9v')](topMusicItemOf,_0x39f219[_0x238830]));function _0x71eca(_0x3acbd,_0x50ad5e){return _0x2fa38d(_0x3acbd-0x2bc,_0x50ad5e);}return{'isEnd':_0x1d7274[_0x4a4aa4(0xa35,'TwcV')](_0x1d7274[_0x4a4aa4(0x61e,'&F*#')](_0x4793a4,TOP_LIST_PAGE_SIZE),_0x39f219[_0x71eca(0x5d6,'^#s#')]),'topListItem':topListItemOf(_0x2a903d),'musicList':_0x6883b1};}async function getMusicInfoImpl(_0x36b37e){var _0x4a0b3e={'MgMxT':function(_0x1e2efd,_0x29d43b){return _0x1e2efd>_0x29d43b;}};if(!_0x36b37e||!_0x36b37e['id'])return _0x36b37e;var _0x20b855=cloneItem(_0x36b37e);function _0x2b2f06(_0x285c93,_0x4091ab){return _0x2fa38d(_0x285c93-0xa5,_0x4091ab);}function _0x3dcd02(_0x2d5d35,_0x4556c9){return _0x2fa38d(_0x4556c9- -0x1cb,_0x2d5d35);}try{var _0xc97bbc=await apiDetail(_0x20b855['id']);if(!_0x20b855[_0x3dcd02('Jrjc',0x7e)]&&_0xc97bbc[_0x2b2f06(0x4eb,'Wg9$')+_0x3dcd02('fck7',0x286)]&&_0xc97bbc[_0x2b2f06(0x4f4,'&(EQ')+_0x3dcd02('srkF',0xc3)][_0x3dcd02('E)B1',-0x156)+_0x2b2f06(0x237,'srkF')]&&(_0x20b855[_0x3dcd02('Fgn7',0x261)]=_0xc97bbc[_0x2b2f06(0x4a4,'&Q3X')+_0x3dcd02('fQER',0xa5)][_0x2b2f06(0x2bf,'3Az@')+_0x2b2f06(0x513,'xkxB')]),!_0x20b855[_0x2b2f06(0x28d,'RIA6')]&&_0xc97bbc[_0x2b2f06(0x3bd,'Wg9$')+'l']&&(_0x20b855[_0x2b2f06(0x145,'VIC2')]=_0xc97bbc[_0x3dcd02('xkxB',0x13f)+'l']),!_0x20b855[_0x3dcd02('gp9v',-0x150)]&&_0xc97bbc[_0x3dcd02('(s9N',-0x199)+_0x3dcd02('Jrjc',0x298)]&&_0xc97bbc[_0x3dcd02('gp9v',0x2d1)+_0x2b2f06(0x490,'fQER')][_0x3dcd02('yGdk',0xcb)+_0x2b2f06(0x35b,'#0MP')]&&(_0x20b855[_0x3dcd02('kFo!',0x370)]=_0xc97bbc[_0x3dcd02('H43F',-0x88)+_0x2b2f06(0x515,'Mfaf')][_0x2b2f06(0xa4,'bU[4')+_0x2b2f06(0x3a9,'q^S&')]),!_0x20b855[_0x3dcd02('K%bV',-0x18a)]&&_0xc97bbc[_0x2b2f06(0x211,')pR5')+_0x3dcd02('bN@9',0x79)]){var _0x5029ec=Number(_0xc97bbc[_0x2b2f06(0x161,'chim')+_0x3dcd02('u&yy',-0x54)]);_0x4a0b3e[_0x2b2f06(0x387,'Fgn7')](_0x5029ec,0x0)&&(_0x20b855[_0x2b2f06(0x4e6,'fck7')]=Math[_0x2b2f06(0x4a5,'C*[7')](_0x5029ec));}!_0x20b855[_0x3dcd02('^#s#',-0x3b)]&&_0xc97bbc[_0x3dcd02('fck7',-0x143)+_0x3dcd02('9]k$',0xbf)]&&_0xc97bbc[_0x2b2f06(0x12d,'fck7')+_0x3dcd02('9]k$',0xbf)][_0x2b2f06(0x3a5,'9]k$')]&&_0xc97bbc[_0x3dcd02('4p2R',-0x33)+_0x2b2f06(0x516,'Jrjc')][0x0][_0x3dcd02('WYGB',0x48)]&&(_0x20b855[_0x2b2f06(0x5aa,'&(EQ')]=_0xc97bbc[_0x3dcd02('Wg9$',0x143)+_0x2b2f06(0x2c0,'Z$VX')][0x0][_0x3dcd02('Z$VX',-0x72)]);}catch(_0x4d4a77){}return _0x20b855;}function getMusicDetailPageUrlImpl(_0x2f5669){var _0x456a77={'JJxPP':function(_0x47ba56,_0x3fa92c){return _0x47ba56+_0x3fa92c;}};function _0x5d6449(_0x31404e,_0x517bdc){return _0x210ec9(_0x517bdc,_0x31404e- -0x165);}function _0x2f78cc(_0x53aa25,_0x30d365){return _0x210ec9(_0x30d365,_0x53aa25- -0x302);}return _0x2f5669&&_0x2f5669['id']?_0x456a77[_0x2f78cc(0x5b0,'fQER')](_0x456a77[_0x5d6449(0x519,'3Az@')](HOST_M_SITE,_0x5d6449(0x6b4,'chim')),String(_0x2f5669['id'])):'';}async function importMusicItemImpl(_0x3def71){var _0x349450={'gTbLm':function(_0x3e0e30,_0x3b171c){return _0x3e0e30(_0x3b171c);},'FAYPo':function(_0x4a5130,_0x18319e){return _0x4a5130||_0x18319e;},'ndoHC':_0xfac4da(0x76b,'!3ke')+_0xfac4da(0x8f0,'(s9N')+_0xfac4da(0x4ea,'9]k$')+_0x2affd8(0x8eb,'^HDL')+_0xfac4da(0x830,'#0MP')+_0xfac4da(0x4f1,'H43F'),'UkgNy':_0xfac4da(0x716,'bN@9'),'RTmTF':function(_0x86d3a,_0x4bf703){return _0x86d3a>_0x4bf703;},'cbDvj':_0xfac4da(0x54b,'fQER'),'uQEFU':_0x2affd8(0x656,'57[W')},_0x5e7f19=(_0xfac4da(0x8af,'q^S&')+'2')[_0xfac4da(0x480,'E)B1')]('|'),_0x41ba97=0x0;function _0x2affd8(_0x4cdd42,_0x30faac){return _0x2fa38d(_0x4cdd42-0x498,_0x30faac);}function _0xfac4da(_0x1fb772,_0x2b2574){return _0x2fa38d(_0x1fb772-0x418,_0x2b2574);}while(!![]){switch(_0x5e7f19[_0x41ba97++]){case'0':var _0x24ab24=_0x349450[_0x2affd8(0x52b,'u&yy')](String,_0x349450[_0xfac4da(0x6e8,'gp9v')](_0x3def71,''))[_0xfac4da(0x873,'bN@9')](),_0x53a31d=/music\/(\d+)/[_0xfac4da(0x90b,'Jrjc')](_0x24ab24);continue;case'1':if(_0x53a31d||(_0x53a31d=/^(\d{15,25})$/[_0x2affd8(0x860,'Z$VX')](_0x24ab24)),!_0x53a31d)throw new Error(_0x349450[_0xfac4da(0x4bf,'9]k$')]);continue;case'2':return{'id':_0x349450[_0x2affd8(0x6dd,'Jrjc')](String,_0x21e984[_0xfac4da(0x494,'Wg9$')]||_0x51998b),'platform':_0x2affd8(0x69a,'&Q3X'),'title':_0x21e984[_0xfac4da(0x942,'u&yy')+'e']||_0xfac4da(0x55d,'&(EQ'),'artist':_0x21e984[_0xfac4da(0x442,'GGTR')]||_0x349450[_0xfac4da(0x8cb,'9]k$')],'album':_0x21e984[_0x2affd8(0x6bf,'&Q3X')+_0x2affd8(0x66c,'WYGB')]||void 0x0,'artwork':_0x21e984[_0xfac4da(0x587,'W&K^')+'l']||void 0x0,'duration':_0x349450[_0x2affd8(0x4f4,'chim')](Number(_0x21e984[_0xfac4da(0x502,'Z$VX')+_0x2affd8(0x5e6,'Mfaf')]),0x0)?Math[_0xfac4da(0x818,'C*[7')](Number(_0x21e984[_0xfac4da(0x89f,'(s9N')+_0x2affd8(0x6f2,'chim')])):void 0x0,'qualities':[_0x349450[_0xfac4da(0x435,'k[CW')],_0x2affd8(0x696,'^HDL'),_0x349450[_0xfac4da(0x43e,'chim')]],'fee':0x0,'alias':void 0x0};case'3':if(!_0x21e984[_0x2affd8(0x504,'#0MP')]&&!_0x21e984[_0x2affd8(0x718,'W&K^')+'e'])throw new Error(_0xfac4da(0x8ea,'#LOp')+_0x2affd8(0x767,'!3ke'));continue;case'4':var _0x51998b=_0x53a31d[0x1],_0x21e984=(await fetchMSSRPage(_0x51998b))[_0xfac4da(0x918,'!3ke')]||{};continue;}break;}}function getAlbumInfoImpl(_0x4e53f9){function _0x25a9eb(_0x38e1a9,_0x4cf568){return _0x2fa38d(_0x38e1a9- -0x178,_0x4cf568);}function _0x93fd94(_0xf55dc7,_0x504124){return _0x2fa38d(_0xf55dc7-0x3cd,_0x504124);}var _0xa725db={'Yguvo':_0x25a9eb(0x83,'K%bV')+_0x25a9eb(-0x24,'Z$VX')+'供）'};return Promise[_0x93fd94(0x433,'Fgn7')](new Error(_0xa725db[_0x93fd94(0x5ae,'Jrjc')]));}function getMusicSheetInfoImpl(_0x1decb7,_0x2a515c){function _0x4a3c66(_0xba428,_0x4a36e3){return _0x210ec9(_0xba428,_0x4a36e3- -0x75);}function _0x4b8240(_0x1a8ee0,_0xb770bc){return _0x210ec9(_0x1a8ee0,_0xb770bc- -0x5d3);}return Promise[_0x4a3c66('fQER',0x61a)](new Error(_0x4a3c66('q^S&',0x831)+_0x4a3c66('K%bV',0x82a)+'供）'));}function getArtistWorksImpl(_0x39369a,_0xb357a9){function _0x1d4caa(_0x181cf6,_0x143e86){return _0x210ec9(_0x181cf6,_0x143e86- -0x6e4);}function _0x4ba048(_0x472b38,_0x4114bd){return _0x210ec9(_0x472b38,_0x4114bd-0x1e);}return Promise[_0x1d4caa('W&K^',0x340)](new Error(_0x4ba048('k[CW',0x64c)+_0x4ba048('WYGB',0x64b)+'供）'));}function importMusicSheetImpl(_0x4b415f){function _0x31ee9c(_0x3098cb,_0x4f9e5e){return _0x210ec9(_0x4f9e5e,_0x3098cb- -0x22f);}function _0x941eca(_0x3276a6,_0xd92b05){return _0x210ec9(_0xd92b05,_0x3276a6- -0x585);}return Promise[_0x31ee9c(0x4e3,'gp9v')](new Error(_0x941eca(0x37d,'Z$VX')+_0x941eca(0xea,'1vwM')+'供）'));}function getMusicCommentsImpl(_0x3ec560,_0xfd7c37){function _0x318ce2(_0x3c4d0a,_0x3c93ad){return _0x2fa38d(_0x3c4d0a-0x23d,_0x3c93ad);}function _0xe87974(_0x2e0e83,_0x13c083){return _0x2fa38d(_0x13c083-0x13c,_0x2e0e83);}return Promise[_0x318ce2(0x6de,'57[W')](new Error(_0xe87974('K%bV',0x365)+_0xe87974('VIC2',0x2c3)));}var plugin={'srcUrl':_0x210ec9('4p2R',0x696)+_0x210ec9('fck7',0xa7a)+_0x2fa38d(0x191,'(s9N')+_0x210ec9('Dvj7',0x962)+_0x210ec9('u&yy',0x923)+_0x210ec9('#LOp',0x6e0)+_0x210ec9('Fgn7',0xa38)+_0x210ec9('E)B1',0xaaf)+_0x2fa38d(0x263,'Fgn7')+_0x210ec9('^#s#',0x78d)+_0x2fa38d(0x59,'C*[7')+_0x210ec9('Ri#$',0x863)+_0x210ec9('gp9v',0x5f3)+_0x210ec9('H43F',0x753),'name':_0x2fa38d(0x35e,'fck7'),'platform':_0x210ec9('bU[4',0x5fc),'version':_0x210ec9('u&yy',0x747),'author':_0x2fa38d(0x60,'bN@9'),'description':_0x2fa38d(0x4e3,'k[CW')+_0x210ec9('Re3l',0x70f)+_0x210ec9('!3ke',0x99f)+_0x210ec9('57[W',0x9e2),'supportedSearchType':[_0x2fa38d(0x530,'E)B1')],'defaultSearchType':_0x2fa38d(0x344,'fck7'),'primaryKey':['id'],'supportedQualities':[_0x210ec9('bU[4',0x907),_0x210ec9('W&K^',0x90e),_0x2fa38d(0x3ea,')pR5'),_0x2fa38d(0x2a6,'VIC2')],'supportedVideoQualities':[],'cacheControl':_0x2fa38d(0x36e,'#LOp'),'userVariables':[],'hints':{'search':[_0x2fa38d(0xa2,'Jrjc')+_0x2fa38d(0xb8,'q^S&')+_0x210ec9('Z$VX',0x9af),_0x210ec9('&F*#',0x61e)+_0x210ec9('q^S&',0x7c1)+_0x210ec9('fQER',0xace),_0x210ec9('Fgn7',0x5c0)+_0x2fa38d(0x412,'!3ke')+_0x2fa38d(0x211,'Dvj7')+_0x2fa38d(0x1b1,'chim'),_0x2fa38d(0x212,'yGdk')+_0x2fa38d(0x2d6,'1vwM')+_0x210ec9('7d(1',0x740)+_0x2fa38d(0x8f,'Wo[k')+_0x2fa38d(0x395,'(s9N')+_0x2fa38d(0x4b4,'W&K^')+_0x210ec9('yGdk',0x714)+_0x2fa38d(0x2d,'&(EQ')+'k'],'importMusicItem':[_0x210ec9('yGdk',0x997)+_0x210ec9('q^S&',0x8a4)+_0x210ec9('^#s#',0x766)+_0x210ec9('Ri#$',0x7da)+_0x210ec9('GGTR',0xa72)+_0x2fa38d(0x31d,'W&K^')+_0x210ec9('bN@9',0xa6a)+_0x210ec9('WYGB',0x61c)+'1',_0x2fa38d(0x520,'!3ke')+_0x210ec9('(s9N',0x7ef)+'id']},'search':async function(_0x9ef978,_0xe61c3f,_0x3018d3){return searchImpl(_0x9ef978,_0xe61c3f,_0x3018d3);},async'getMediaSource'(_0x4a287e,_0x38ae70){var _0x29af4a={'mPQFM':function(_0x9cc58f,_0x38831e,_0x164928){return _0x9cc58f(_0x38831e,_0x164928);},'oDmVz':_0x10abf6('(s9N',0x69f)+'可用','htVTy':function(_0x231095,_0x1702f9){return _0x231095<_0x1702f9;},'uIgCh':function(_0x2b0a32){return _0x2b0a32();},'qgHiI':function(_0x32bd48,_0x4d9bca){return _0x32bd48(_0x4d9bca);},'xBEfu':function(_0x5d7320,_0x5f5261){return _0x5d7320(_0x5f5261);}};function _0x4a748d(_0x24bfa0,_0x3312e5){return _0x2fa38d(_0x24bfa0-0x385,_0x3312e5);}function _0x10abf6(_0x40b8c7,_0x565416){return _0x2fa38d(_0x565416-0x5a3,_0x40b8c7);}var _0x575264=(_0x10abf6('u&yy',0x950)+_0x4a748d(0x479,'gp9v'))[_0x10abf6('Mfaf',0x937)]('|'),_0x4726f3=0x0;while(!![]){switch(_0x575264[_0x4726f3++]){case'0':var _0x4d295b=null,_0x2f05af=null;continue;case'1':try{_0x4d295b=await _0x29af4a[_0x10abf6('gp9v',0xa38)](getMediaSourceImpl,_0x4a287e,_0x38ae70);}catch(_0x4ba960){_0x2f05af=_0x4ba960;}continue;case'2':if(_0x2f05af&&_0x2f05af[_0x4a748d(0x470,'xkxB')+_0x4a748d(0x811,'TwcV')])throw _0x2f05af;continue;case'3':throw _0x2f05af||new Error(_0x29af4a[_0x4a748d(0x398,'bU[4')]);continue;case'4':if(_0x4d295b)return _0x4d295b;continue;case'5':if(_0x4a287e&&_0x4a287e['id']&&_0x29af4a[_0x4a748d(0x545,'^#s#')](Date[_0x10abf6('#LOp',0xa68)](),_0x29af4a[_0x10abf6('bU[4',0x915)](RESOLVE_DEADLINE)))try{return await _0x29af4a[_0x4a748d(0x3c5,'k[CW')](ssrMediaFallback,_0x29af4a[_0x10abf6('7d(1',0x5b2)](String,_0x4a287e['id']),_0x29af4a[_0x10abf6('&Q3X',0xae8)](Number,_0x4a287e[_0x10abf6('#0MP',0xa88)])||0x0);}catch(_0x35908c){}continue;}break;}},'getLyric':async function(_0x330170){return getLyricImpl(_0x330170);},'getWordByWordLyric':async function(_0x2ba290){return getWordByWordLyricImpl(_0x2ba290);},'getTopLists':async function(){return getTopListsImpl();},'getTopListDetail':async function(_0x3491f0,_0x35cf88){return getTopListDetailImpl(_0x3491f0,_0x35cf88);},'getMusicInfo':async function(_0x4e0bd4){return getMusicInfoImpl(_0x4e0bd4);},'getMusicDetailPageUrl':function(_0x40dd22){return getMusicDetailPageUrlImpl(_0x40dd22);},'importMusicItem':async function(_0xdc1277){return importMusicItemImpl(_0xdc1277);},'getAlbumInfo':getAlbumInfoImpl,'getMusicSheetInfo':getMusicSheetInfoImpl,'getArtistWorks':getArtistWorksImpl,'importMusicSheet':importMusicSheetImpl,'getMusicComments':getMusicCommentsImpl},_internal={'FQ':FQ,'stdParams':stdParams,'liteParams':liteParams,'normalizeQuality':normalizeQuality,'honestQuality':honestQuality,'probeMediaMagic':probeMediaMagic,'apiSearch':apiSearch,'apiDetail':apiDetail,'apiVideoModel':apiVideoModel,'fetchMSSRPage':fetchMSSRPage,'fetchTopGroups':fetchTopGroups,'searchImpl':searchImpl,'getMediaSourceImpl':getMediaSourceImpl,'ssrMediaFallback':ssrMediaFallback,'getLyricImpl':getLyricImpl,'getWordByWordLyricImpl':getWordByWordLyricImpl,'getTopListsImpl':getTopListsImpl,'getTopListDetailImpl':getTopListDetailImpl,'getMusicInfoImpl':getMusicInfoImpl,'getMusicDetailPageUrlImpl':getMusicDetailPageUrlImpl,'importMusicItemImpl':importMusicItemImpl,'wordLineToLrcLine':wordLineToLrcLine,'extractRouterData':extractRouterData,'MEDIA_URL_ALLOW_RE':MEDIA_URL_ALLOW_RE};for(var k2 in _internal)plugin[_0x210ec9('GGTR',0x86c)+'l']=plugin[_0x210ec9('chim',0x8ff)+'l']||{},plugin[_0x2fa38d(0x50d,'srkF')+'l'][k2]=_internal[k2];module[_0x210ec9('#LOp',0x5eb)]=plugin;
;
  return module.exports;
})();


var __EX_PLUGINS = [
  { key: "hw", label: "华为音乐", mod: __EX_HW, platform: "华为音乐" },
  { key: "joox", label: "JOOX音乐", mod: __EX_JOOX, platform: "joox" },
  { key: "sv", label: "街声", mod: __EX_SV, platform: "streetvoice" },
  { key: "lz", label: "荔枝FM", mod: __EX_LZ, platform: "lizhi" },
  { key: "cctv", label: "CCTV听音", mod: __EX_CCTV, platform: "cctv" },
  { key: "fq", label: "番茄畅听", mod: __EX_FQ, platform: "fanqie" }
];
(function(){
  var PLAT = module.exports.platform;
  var prevSearch = module.exports.search;
  var prevMedia = module.exports.getMediaSource;
  var prevLyric = module.exports.getLyric;
  var OLD_KEYS = ["kw","tx","wy","kg","mg","gb","5s","bl","qs","me"];
  function exNorm(s){
    return String(s||"").toLowerCase()
      .replace(/[（(【\[].*?[）)】\]]/g,"")
      .replace(/[\s·•\-_/\\、,，。.!！?？"'“”‘’]+/g,"");
  }
  function exScore(c, target){
    var ct = exNorm(c && c.title), tt = exNorm(target && target.title);
    if (!ct || !tt) return -1;
    var s = 0;
    if (ct === tt) s += 100;
    else if (ct.indexOf(tt) >= 0 || tt.indexOf(ct) >= 0) s += 60;
    else return -1;
    var ca = exNorm(c.artist), ta = exNorm(target.artist);
    if (ca && ta && (ca.indexOf(ta) >= 0 || ta.indexOf(ca) >= 0)) s += 40;
    else if (ca && ta) s -= 10;
    if (c.duration && target.duration && Math.abs(Number(c.duration)-Number(target.duration)) <= 8) s += 15;
    return s;
  }
  function exPick(list, target){
    var best=null, bs=0;
    (list||[]).forEach(function(c){ var sc=exScore(c,target); if(sc>bs){bs=sc;best=c;} });
    return bs>=80?best:null;
  }
  function exQuery(item){ return [item.title, item.artist].filter(Boolean).join(" "); }
  function exDef(key){
    for (var i=0;i<__EX_PLUGINS.length;i++) if (__EX_PLUGINS[i].key === key) return __EX_PLUGINS[i];
    return null;
  }
  async function exSearchOne(def, query, page){
    var r = await def.mod.search(query, page||1, "music");
    var arr = (r && r.data) || [];
    var out = arr.map(function(x){
      var rawId = String(x.id != null ? x.id : "");
      return Object.assign({}, x, {
        id: def.key + "|" + rawId,
        lxId: rawId,
        source: def.key, lxSource: def.key, sourceId: rawId,
        platform: PLAT
      });
    });
    return { isEnd: r ? (r.isEnd !== false) : true, data: out };
  }
  async function exResolveOne(def, item, quality){
    var rawId = String(item.sourceId || item.lxId || item.id || "").replace(new RegExp("^" + def.key + "\\|"), "");
    var clone = Object.assign({}, item, { id: rawId, platform: def.platform });
    var r = await def.mod.getMediaSource(clone, quality);
    if (!r || !r.url) throw new Error(def.label + "没有返回播放地址");
    r.from = def.label;
    return r;
  }
  module.exports.search = async function(query, page, type){
    if (type && type !== "music") return prevSearch(query, page, type);
    var enabled = __getEnabledSourceKeys();
    if (enabled && enabled.length === 0) return { isEnd: true, data: [] };
    var tasks = [];
    var wantPrev = !enabled || enabled.some(function(k){ return OLD_KEYS.indexOf(k) >= 0; });
    if (wantPrev) tasks.push(prevSearch(query, page, type).catch(function(e){ console.warn("ex prev search", e && e.message); return { isEnd: true, data: [] }; }));
    for (var i=0;i<__EX_PLUGINS.length;i++){
      (function(def){
        if (!enabled || enabled.indexOf(def.key) >= 0) {
          tasks.push(exSearchOne(def, query, page||1).catch(function(e){ console.warn("ex " + def.key + " search", e && e.message); return { isEnd: true, data: [] }; }));
        }
      })(__EX_PLUGINS[i]);
    }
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
      var k = exNorm(it.title) + "|" + exNorm(it.artist);
      if (!seen[k]) { seen[k] = 1; out.push(it); }
    });
    return { isEnd: ended, data: out.slice(0, 220) };
  };
  module.exports.getMediaSource = async function(item, quality){
    item = item || {};
    var src = String(item.source || item.lxSource || "").toLowerCase();
    var enabled = __getEnabledSourceKeys();
    var def = exDef(src);
    if (def) {
      try { return await exResolveOne(def, item, quality); }
      catch(e) {
        if (!enabled || enabled.some(function(k){ return OLD_KEYS.indexOf(k) >= 0; })) {
          try { return await prevMedia(item, quality); } catch(_) {}
        }
        var q0 = exQuery(item);
        for (var j=0;j<__EX_PLUGINS.length;j++){
          var d2 = __EX_PLUGINS[j]; if (d2.key === src) continue;
          if (enabled && enabled.indexOf(d2.key) < 0) continue;
          try {
            var r2 = await d2.mod.search(q0, 1, "music");
            var c2 = exPick((r2 && r2.data) || [], item);
            if (c2) return await exResolveOne(d2, Object.assign({}, c2, { source: d2.key, lxSource: d2.key }), quality);
          } catch(_) {}
        }
        throw e;
      }
    }
    try { return await prevMedia(item, quality); }
    catch(e) {
      var q1 = exQuery(item);
      for (var j2=0;j2<__EX_PLUGINS.length;j2++){
        var d3 = __EX_PLUGINS[j2];
        if (enabled && enabled.indexOf(d3.key) < 0) continue;
        try {
          var r3 = await d3.mod.search(q1, 1, "music");
          var c3 = exPick((r3 && r3.data) || [], item);
          if (c3) return await exResolveOne(d3, Object.assign({}, c3, { source: d3.key, lxSource: d3.key }), quality);
        } catch(_) {}
      }
      throw e;
    }
  };
  module.exports.getLyric = async function(item){
    item = item || {};
    var src = String(item.source || item.lxSource || "").toLowerCase();
    var def = exDef(src);
    if (def && typeof def.mod.getLyric === "function") {
      try {
        var rawId = String(item.sourceId || item.lxId || item.id || "").replace(new RegExp("^" + def.key + "\\|"), "");
        var clone = Object.assign({}, item, { id: rawId, platform: def.platform });
        var r = await def.mod.getLyric(clone);
        if (r) return r;
      } catch(e) {}
    }
    return await prevLyric(item);
  };
  module.exports.version = "2.2.1";
  module.exports.description = "神·超级综合音源（16源聚合 v2.2.1）\n\n聚合 酷我·QQ音乐·网易云·酷狗·咪咕·歌曲宝·5sing·哔哩哔哩·开心汽水·猫耳FM·华为音乐·JOOX音乐·街声·荔枝FM·CCTV听音·番茄畅听，共 16 个源。\n每条结果的专辑列最前面会显示「神·来源」，如 神·酷我、神·网易云、神·华为音乐、神·JOOX。\n\n来源开关：插件变量「启用音源开关（数字编号）」留空=全部；填 1-16 只搜对应源：1酷我 2QQ音乐 3网易云 4酷狗 5咪咕 6歌曲宝 7 5sing 8哔哩哔哩 9开心汽水 10猫耳FM 11华为音乐 12JOOX音乐 13街声 14荔枝FM 15CCTV听音 16番茄畅听；多个用逗号(如 1,3)或范围(如 1-3)；填 0 或 关闭=全部停用不联网。\n\n说明：只抓公开可访问的搜索结果，不能保证 100% 所有歌都能播；VIP/版权下架或无公开音源的曲目仍可能失败。";
})();


/* ===== 神·超级综合音源 v2.2.2：追加 2 个实测可用音源（17 元力QQ / 18 元力WY） ===== */

var __EX2_YLQQ = (function(){
  var module = { exports: {} };
  var exports = module.exports;
/**
 * @name 长青SVIP音源
 * @description 音源更新，关注微信公众号: 元力菌
 * @version 1.0.0
 * @author 元力菌
 * @mail 微信公众号: 元力菌
 * @homepage 微信公众号: 元力菌
 * @update_url https://
 */
'use strict';const _0x10913d=_0x4a03,_0x506d53=_0x2637;(function(_0x1414e8,_0x13ffd6){const _0x3358ea=_0x2637,_0x21b1a5=_0x4a03,_0x563fbf=_0x1414e8();while(!![]){try{const _0x45455a=-parseInt(_0x21b1a5(0x177))/0x1+-parseInt(_0x21b1a5(0x1d2))/0x2*(parseInt(_0x21b1a5(0x205))/0x3)+parseInt(_0x3358ea(0x2e3,'aMqQ'))/0x4*(parseInt(_0x3358ea(0xdc,'0lK1'))/0x5)+-parseInt(_0x3358ea(0x2da,'0lK1'))/0x6*(parseInt(_0x3358ea(0x11e,'7DaZ'))/0x7)+-parseInt(_0x21b1a5(0x26a))/0x8+-parseInt(_0x3358ea(0x273,'hCGH'))/0x9+parseInt(_0x21b1a5(0x241))/0xa;if(_0x45455a===_0x13ffd6)break;else _0x563fbf['push'](_0x563fbf['shift']());}catch(_0x4d15a6){_0x563fbf['push'](_0x563fbf['shift']());}}}(_0x5e5c,0x9256c));function _0x4a03(_0x1afcdd,_0x1eaf3c){_0x1afcdd=_0x1afcdd-0xd2;const _0x5e5cb3=_0x5e5c();let _0x4a0353=_0x5e5cb3[_0x1afcdd];if(_0x4a03['cqyRRE']===undefined){var _0x11dd05=function(_0x1e154a){const _0x5b5c31='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';let _0x2637ad='',_0x1b3009='';for(let _0x331e18=0x0,_0x2aa333,_0xca3e25,_0x596915=0x0;_0xca3e25=_0x1e154a['charAt'](_0x596915++);~_0xca3e25&&(_0x2aa333=_0x331e18%0x4?_0x2aa333*0x40+_0xca3e25:_0xca3e25,_0x331e18++%0x4)?_0x2637ad+=String['fromCharCode'](0xff&_0x2aa333>>(-0x2*_0x331e18&0x6)):0x0){_0xca3e25=_0x5b5c31['indexOf'](_0xca3e25);}for(let _0x1726f6=0x0,_0x27e4ad=_0x2637ad['length'];_0x1726f6<_0x27e4ad;_0x1726f6++){_0x1b3009+='%'+('00'+_0x2637ad['charCodeAt'](_0x1726f6)['toString'](0x10))['slice'](-0x2);}return decodeURIComponent(_0x1b3009);};_0x4a03['TIrMrN']=_0x11dd05,_0x4a03['QmsRst']={},_0x4a03['cqyRRE']=!![];}const _0x1c55aa=_0x5e5cb3[0x0],_0x447646=_0x1afcdd+_0x1c55aa,_0x52995f=_0x4a03['QmsRst'][_0x447646];return!_0x52995f?(_0x4a0353=_0x4a03['TIrMrN'](_0x4a0353),_0x4a03['QmsRst'][_0x447646]=_0x4a0353):_0x4a0353=_0x52995f,_0x4a0353;}const _0x3ffb65={};_0x3ffb65[_0x506d53(0xf2,'Ulzz')]=!![],Object[_0x506d53(0x2d7,'KM9&')](exports,_0x506d53(0x17d,'Q92i'),_0x3ffb65);const axios_1=require(_0x10913d(0x1e4)),CryptoJs=require(_0x10913d(0x26d)),he=require('he'),pageSize=0x14;function formatMusicItem(_0x5f2e89){const _0x4b4b02=_0x10913d,_0x2ec5a2=_0x506d53,_0x107bb8={};_0x107bb8[_0x2ec5a2(0x2a0,'0lK1')]=function(_0x1ac3eb,_0x5d035f){return _0x1ac3eb===_0x5d035f;},_0x107bb8[_0x2ec5a2(0x2ac,'aMqQ')]=function(_0x560ba6,_0x31901c){return _0x560ba6===_0x31901c;},_0x107bb8[_0x2ec5a2(0x2f3,'U7$d')]=function(_0x333734,_0x3f5f16){return _0x333734===_0x3f5f16;},_0x107bb8[_0x2ec5a2(0x2f0,'9J$t')]=function(_0x59f186,_0x27f953){return _0x59f186===_0x27f953;};const _0x4b12e5=_0x107bb8;var _0x53e863,_0x45ff62,_0x1fe427;const _0xdb928f=_0x5f2e89[_0x2ec5a2(0x21c,'0%1E')]||(_0x4b12e5[_0x2ec5a2(0xf0,'oCNp')](_0x53e863=_0x5f2e89[_0x2ec5a2(0x217,'OCg1')],null)||_0x4b12e5[_0x4b4b02(0x2fc)](_0x53e863,void 0x0)?void 0x0:_0x53e863['id']),_0x4475be=_0x5f2e89[_0x4b4b02(0x264)]||(_0x4b12e5[_0x2ec5a2(0x22d,'Y893')](_0x45ff62=_0x5f2e89[_0x4b4b02(0x139)],null)||_0x4b12e5[_0x4b4b02(0x2eb)](_0x45ff62,void 0x0)?void 0x0:_0x45ff62[_0x2ec5a2(0x210,'hCGH')]),_0x1cad1e=_0x5f2e89[_0x2ec5a2(0x197,'uhV7')]||(_0x4b12e5[_0x2ec5a2(0x1f7,'([ts')](_0x1fe427=_0x5f2e89[_0x2ec5a2(0x26b,'DGqN')],null)||_0x4b12e5[_0x4b4b02(0x201)](_0x1fe427,void 0x0)?void 0x0:_0x1fe427[_0x4b4b02(0x276)]);return{'id':_0x5f2e89['id']||_0x5f2e89[_0x2ec5a2(0x1c1,'oJ@G')],'songmid':_0x5f2e89[_0x4b4b02(0x13b)]||_0x5f2e89[_0x2ec5a2(0x223,']jWJ')],'title':_0x5f2e89[_0x4b4b02(0x276)]||_0x5f2e89[_0x4b4b02(0x240)],'artist':_0x5f2e89[_0x2ec5a2(0x2e6,'l711')][_0x2ec5a2(0x169,'1uZ^')](_0x26c53d=>_0x26c53d[_0x2ec5a2(0x301,'sC[3')])[_0x4b4b02(0x29f)](',\x20'),'artwork':_0x4475be?_0x4b4b02(0x193)+_0x4475be+_0x2ec5a2(0x1ea,'cPlD'):undefined,'album':_0x1cad1e,'lrc':_0x5f2e89[_0x2ec5a2(0xfa,'9J$t')]||undefined,'albumid':_0xdb928f,'albummid':_0x4475be};}function formatAlbumItem(_0x1c6435){const _0x1d37f0=_0x506d53,_0x57ba77=_0x10913d,_0x20337b={};return _0x20337b['id']=_0x1c6435[_0x57ba77(0x2fe)]||_0x1c6435[_0x57ba77(0x2c2)],_0x20337b[_0x57ba77(0x102)]=_0x1c6435[_0x1d37f0(0x28a,'RFA6')]||_0x1c6435[_0x1d37f0(0x2df,'hCGH')],_0x20337b[_0x57ba77(0x276)]=_0x1c6435[_0x1d37f0(0x13c,'0%1E')]||_0x1c6435[_0x57ba77(0x1b7)],_0x20337b[_0x1d37f0(0x11d,'DToU')]=_0x1c6435[_0x57ba77(0x16e)]||_0x57ba77(0x193)+(_0x1c6435[_0x57ba77(0x102)]||_0x1c6435[_0x1d37f0(0x1a1,'b)^D')])+_0x57ba77(0x127),_0x20337b[_0x57ba77(0x1c7)]=_0x1c6435[_0x57ba77(0x186)]||_0x1c6435[_0x57ba77(0x296)],_0x20337b[_0x57ba77(0x1a3)]=_0x1c6435[_0x1d37f0(0x138,'aMqQ')]||_0x1c6435[_0x1d37f0(0x172,'S&PZ')],_0x20337b[_0x1d37f0(0x165,'b)^D')]=_0x1c6435[_0x1d37f0(0xf1,'sC[3')]||_0x1c6435[_0x1d37f0(0x180,'%15w')],_0x20337b[_0x57ba77(0x215)]=_0x1c6435[_0x57ba77(0x215)]||_0x1c6435[_0x57ba77(0x265)],_0x20337b[_0x1d37f0(0x24c,'cPlD')]=_0x1c6435[_0x1d37f0(0x1cf,'oCNp')],_0x20337b;}function formatArtistItem(_0x363f91){const _0x3df71f=_0x506d53,_0x4e29c5=_0x10913d,_0x66001={};return _0x66001[_0x4e29c5(0x295)]=_0x363f91[_0x3df71f(0x16c,'7DaZ')],_0x66001['id']=_0x363f91[_0x3df71f(0x158,'Ulzz')],_0x66001[_0x4e29c5(0x215)]=_0x363f91[_0x4e29c5(0x215)],_0x66001[_0x4e29c5(0x162)]=_0x363f91[_0x4e29c5(0x253)],_0x66001[_0x3df71f(0x134,'DGqN')]=_0x363f91[_0x3df71f(0xda,'Ghy(')],_0x66001;}const _0x21bcf7={};_0x21bcf7['0']=_0x10913d(0x1be),_0x21bcf7['2']=_0x506d53(0x20d,'0%1E'),_0x21bcf7['1']=_0x10913d(0x1e1),_0x21bcf7['3']=_0x506d53(0x26c,'Ghy('),_0x21bcf7['7']=_0x506d53(0xdb,'S&PZ'),_0x21bcf7['12']='mv';const searchTypeMap=_0x21bcf7,_0x181ea4={};_0x181ea4[_0x10913d(0x182)]=_0x506d53(0x25d,'%15w'),_0x181ea4[_0x506d53(0x248,'oJ@G')]=_0x506d53(0x243,'OCg1'),_0x181ea4[_0x506d53(0x16b,'[C#K')]=_0x506d53(0x2a2,']jWJ');const headers=_0x181ea4;async function searchBase(_0x58af4c,_0x18e6a9,_0x4010d9){const _0x5e9f58=_0x506d53,_0x3e6985=_0x10913d,_0x43ecb6={};_0x43ecb6[_0x3e6985(0x18c)]=_0x5e9f58(0x129,'YOa2'),_0x43ecb6[_0x5e9f58(0x212,'1uZ^')]=_0x5e9f58(0xd5,'XKz8'),_0x43ecb6[_0x3e6985(0x179)]=_0x3e6985(0x2ab),_0x43ecb6[_0x5e9f58(0xea,'XpN)')]=_0x3e6985(0x198),_0x43ecb6[_0x3e6985(0x247)]=_0x3e6985(0xd4),_0x43ecb6[_0x5e9f58(0xde,'DGqN')]=function(_0x20ba13,_0x29e0a4){return _0x20ba13<=_0x29e0a4;},_0x43ecb6[_0x3e6985(0x12a)]=function(_0x552c39,_0x335c88){return _0x552c39*_0x335c88;};const _0x2bc390=_0x43ecb6,_0x5a7860={};_0x5a7860[_0x5e9f58(0x297,'BTUm')]=pageSize,_0x5a7860[_0x3e6985(0x1f8)]=_0x18e6a9,_0x5a7860[_0x5e9f58(0x166,'ge*q')]=_0x58af4c,_0x5a7860[_0x3e6985(0x2c4)]=_0x4010d9;const _0x33404a={};_0x33404a[_0x3e6985(0x1c3)]=_0x2bc390[_0x5e9f58(0x108,'kxy!')],_0x33404a[_0x3e6985(0x15f)]=_0x2bc390[_0x3e6985(0x192)],_0x33404a[_0x3e6985(0x289)]={},_0x33404a[_0x5e9f58(0x2ae,'OCg1')]=headers,_0x33404a[_0x3e6985(0x1b4)]=_0x2bc390[_0x5e9f58(0x15e,'xzW0')],_0x33404a[_0x5e9f58(0x22c,'kxy!')]=!![],_0x33404a[_0x3e6985(0x289)][_0x5e9f58(0x2ef,'XpN)')]={},_0x33404a[_0x3e6985(0x289)][_0x5e9f58(0x2ef,'XpN)')][_0x5e9f58(0x1c5,'DGqN')]=_0x2bc390[_0x5e9f58(0x279,'Ghy(')],_0x33404a[_0x3e6985(0x289)][_0x5e9f58(0x2ef,'XpN)')][_0x5e9f58(0x2c1,'7DaZ')]=_0x2bc390[_0x5e9f58(0x14c,'Zgtp')],_0x33404a[_0x3e6985(0x289)][_0x5e9f58(0x2ef,'XpN)')][_0x5e9f58(0x228,'l711')]=_0x5a7860;const _0x2f403c=(await(0x0,axios_1[_0x3e6985(0x2f1)])(_0x33404a))[_0x5e9f58(0x2b4,'Zgtp')];return{'isEnd':_0x2bc390[_0x3e6985(0x1b2)](_0x2f403c[_0x5e9f58(0xe0,'W7Xs')][_0x3e6985(0x289)][_0x3e6985(0x2c9)][_0x5e9f58(0x2a9,'Zgtp')],_0x2bc390[_0x5e9f58(0x184,'Zgtp')](_0x18e6a9,pageSize)),'data':_0x2f403c[_0x5e9f58(0x2b9,'[C#K')][_0x5e9f58(0x285,'bdt7')][_0x3e6985(0x1c9)][searchTypeMap[_0x4010d9]][_0x5e9f58(0x280,'XTbB')]};}async function searchMusic(_0x11ed68,_0x53b8a){const _0xd3f862=_0x506d53,_0x9402b8=_0x10913d,_0x2de54e={'qTgLS':function(_0xfb7ee,_0x2c495e,_0x3c213c,_0x79b996){return _0xfb7ee(_0x2c495e,_0x3c213c,_0x79b996);}},_0x350adf=await _0x2de54e[_0x9402b8(0x19f)](searchBase,_0x11ed68,_0x53b8a,0x0);return{'isEnd':_0x350adf[_0xd3f862(0x15c,'b)^D')],'data':_0x350adf[_0xd3f862(0x187,'BTUm')][_0xd3f862(0x2b6,'([ts')](formatMusicItem)};}async function searchAlbum(_0x2daf32,_0x3efc1a){const _0xb4f25c=_0x506d53,_0x5d31a9=_0x10913d,_0x5c1055={'YsbGH':function(_0xbbad1d,_0x6ee463,_0x8e9e85,_0xac3bbc){return _0xbbad1d(_0x6ee463,_0x8e9e85,_0xac3bbc);}},_0x1dca8f=await _0x5c1055[_0x5d31a9(0x176)](searchBase,_0x2daf32,_0x3efc1a,0x2);return{'isEnd':_0x1dca8f[_0xb4f25c(0x2a5,'IWyc')],'data':_0x1dca8f[_0xb4f25c(0xff,'([ts')][_0x5d31a9(0xf5)](formatAlbumItem)};}async function searchArtist(_0xa8449e,_0x2f9553){const _0xa8f76f=_0x10913d,_0x2cda67=_0x506d53,_0x3bf3b1={'mCtkI':function(_0x459c71,_0x2fbcd4,_0x1d6a7c,_0x577108){return _0x459c71(_0x2fbcd4,_0x1d6a7c,_0x577108);}},_0x350175=await _0x3bf3b1[_0x2cda67(0x2c8,'IWyc')](searchBase,_0xa8449e,_0x2f9553,0x1);return{'isEnd':_0x350175[_0xa8f76f(0x298)],'data':_0x350175[_0x2cda67(0xd7,'0lK1')][_0x2cda67(0x286,'b)^D')](formatArtistItem)};}async function searchMusicSheet(_0x383733,_0x17336b){const _0xec48c3=_0x10913d,_0x445557=_0x506d53,_0x528b21={'dHCvz':function(_0x31161a,_0xd85dba,_0xd6973b,_0xa21578){return _0x31161a(_0xd85dba,_0xd6973b,_0xa21578);}},_0x1e0ba2=await _0x528b21[_0x445557(0x28e,'Y893')](searchBase,_0x383733,_0x17336b,0x3);return{'isEnd':_0x1e0ba2[_0xec48c3(0x298)],'data':_0x1e0ba2[_0x445557(0x11f,'B[wV')][_0xec48c3(0xf5)](_0x268b33=>({'title':_0x268b33[_0x445557(0x211,'[C#K')],'createAt':_0x268b33[_0xec48c3(0x2de)],'description':_0x268b33[_0x445557(0x171,'S&PZ')],'playCount':_0x268b33[_0xec48c3(0x156)],'worksNums':_0x268b33[_0x445557(0x143,'BTUm')],'artwork':_0x268b33[_0xec48c3(0x1a5)],'id':_0x268b33[_0x445557(0x195,'DToU')],'artist':_0x268b33[_0xec48c3(0x275)][_0xec48c3(0x295)]}))};}async function searchLyric(_0x400434,_0x4d0217){const _0x3637ef=_0x10913d,_0x31e81d=_0x506d53,_0x3602d5={'zkVnx':function(_0x4a4686,_0x4e921e,_0x395ad9,_0x5e35dd){return _0x4a4686(_0x4e921e,_0x395ad9,_0x5e35dd);}},_0x369cf2=await _0x3602d5[_0x31e81d(0x231,']jWJ')](searchBase,_0x400434,_0x4d0217,0x7);return{'isEnd':_0x369cf2[_0x3637ef(0x298)],'data':_0x369cf2[_0x31e81d(0x232,'OCg1')][_0x3637ef(0xf5)](_0x1c4836=>Object[_0x3637ef(0x13d)](Object[_0x3637ef(0x13d)]({},formatMusicItem(_0x1c4836)),{'rawLrcTxt':_0x1c4836[_0x3637ef(0x1de)]}))};}function getQueryFromUrl(_0x9e6384,_0x656958){const _0x47300b=_0x506d53,_0x24895b=_0x10913d,_0x140505={'VAQRK':function(_0x362249,_0x19f077){return _0x362249(_0x19f077);},'sPpTd':function(_0x20a567,_0x4d5217){return _0x20a567>_0x4d5217;},'khEyI':function(_0x34ff4d,_0x25c168){return _0x34ff4d!==_0x25c168;},'OMZgq':_0x24895b(0x252),'yhFjX':_0x24895b(0x258)};try{const _0x47519a=_0x656958[_0x47300b(0x21d,'%15w')]('?');let _0x512634='';if(_0x140505[_0x24895b(0x2ea)](_0x47519a[_0x47300b(0x1a2,'IWyc')],0x1)){if(_0x140505[_0x47300b(0x161,'Zgtp')](_0x140505[_0x47300b(0x149,'oCNp')],_0x140505[_0x47300b(0x270,'oJ@G')]))_0x512634=_0x47519a[0x1];else return _0x78d901?'':{};}else return _0x9e6384?undefined:{};const _0x5cad6e=_0x512634[_0x24895b(0x1f0)]('&'),_0x4e439c={};return _0x5cad6e[_0x24895b(0x1fb)](_0x1e90df=>{const _0x44a674=_0x24895b,_0x174722=_0x47300b,_0x395ca5=_0x1e90df[_0x174722(0x136,'1uZ^')]('=');_0x4e439c[_0x395ca5[0x0]]=_0x140505[_0x44a674(0x15b)](decodeURIComponent,_0x395ca5[0x1]);}),_0x9e6384?_0x4e439c[_0x9e6384]:_0x4e439c;}catch(_0x81d85f){return _0x9e6384?'':{};}}function changeUrlQuery(_0x4b20ea,_0x1c987f){const _0x314a89=_0x506d53,_0x331340=_0x10913d,_0x28af67={'uVYpM':function(_0x1c7f16,_0x109101){return _0x1c7f16!==_0x109101;},'IHuck':function(_0x58ca0a,_0x3db40a){return _0x58ca0a===_0x3db40a;},'CqLRr':function(_0x4b7855,_0x4fde88){return _0x4b7855===_0x4fde88;},'Xtavo':function(_0x6b8c53,_0x2b727b){return _0x6b8c53!==_0x2b727b;},'weyzh':_0x331340(0x299),'WkORp':function(_0x4c594f,_0x2f0e31){return _0x4c594f(_0x2f0e31);},'PMMxH':function(_0x449690,_0x133472,_0x2dfcfb){return _0x449690(_0x133472,_0x2dfcfb);}},_0x2cdc89=_0x28af67[_0x331340(0x1b5)](getQueryFromUrl,null,_0x1c987f);let _0xfaded7=_0x1c987f[_0x314a89(0x178,']t(n')]('?')[0x0];const _0x373642=Object[_0x314a89(0x242,'YOa2')](Object[_0x331340(0x13d)]({},_0x2cdc89),_0x4b20ea);let _0x22fa70=[];return Object[_0x314a89(0x19d,'sC[3')](_0x373642)[_0x331340(0x1fb)](_0x40887d=>{const _0x4997b3=_0x331340,_0x356376=_0x314a89,_0x1c3ec0={'ZPxJB':function(_0x4c2bfd,_0x2154de){const _0x2c6263=_0x2637;return _0x28af67[_0x2c6263(0x221,'oCNp')](_0x4c2bfd,_0x2154de);},'bOSsZ':function(_0x3feb1c,_0x3ee90b){const _0x3ab3cc=_0x2637;return _0x28af67[_0x3ab3cc(0x1b1,'7DaZ')](_0x3feb1c,_0x3ee90b);},'xvBqa':function(_0xdded,_0x51041b){const _0x4125f0=_0x2637;return _0x28af67[_0x4125f0(0x1d3,'Ghy(')](_0xdded,_0x51041b);},'NHiNp':function(_0x50a6f8,_0x4e83de){const _0x51177e=_0x2637;return _0x28af67[_0x51177e(0x116,'([ts')](_0x50a6f8,_0x4e83de);}};if(_0x28af67[_0x356376(0x173,'U7$d')](_0x373642[_0x40887d],undefined)&&_0x28af67[_0x4997b3(0x1fe)](_0x373642[_0x40887d],'')){if(_0x28af67[_0x4997b3(0x1b0)](_0x28af67[_0x356376(0x2dd,'Q92i')],_0x28af67[_0x4997b3(0x27c)])){var _0x41a0da,_0x3b2521;return{'id':_0x3d0072[_0x356376(0x1ac,'CMC9')],'createTime':_0xa28a4d[_0x4997b3(0x29d)],'title':_0x387ae3[_0x356376(0x2f2,'XTbB')],'artwork':_0x5ea2ae[_0x356376(0x233,'W7Xs')],'description':_0x1867b0[_0x4997b3(0x2e4)],'playCount':_0x150968[_0x356376(0x124,'Y893')],'artist':_0x1c3ec0[_0x4997b3(0x1ab)](_0x3b2521=_0x1c3ec0[_0x4997b3(0xd8)](_0x41a0da=_0x4380f0[_0x4997b3(0x275)],null)||_0x1c3ec0[_0x4997b3(0x20f)](_0x41a0da,void 0x0)?void 0x0:_0x41a0da[_0x4997b3(0x295)],null)&&_0x1c3ec0[_0x4997b3(0xfc)](_0x3b2521,void 0x0)?_0x3b2521:''};}else _0x22fa70[_0x4997b3(0x204)](_0x40887d+'='+_0x28af67[_0x356376(0x219,'kxy!')](encodeURIComponent,_0x373642[_0x40887d]));}}),(_0xfaded7+'?'+_0x22fa70[_0x331340(0x29f)]('&'))[_0x331340(0x1a8)](/\?$/,'');}const _0x8ee849={};_0x8ee849['s']=_0x506d53(0x157,'xJY4'),_0x8ee849['e']=_0x10913d(0x159);const _0x4d1eca={};_0x4d1eca['s']=_0x10913d(0x29a),_0x4d1eca['e']=_0x506d53(0x2ca,'ge*q');const _0x4f37ca={};_0x4f37ca['s']=_0x10913d(0x10c),_0x4f37ca['e']=_0x506d53(0x237,'B[wV');const _0x20bfb1={};_0x20bfb1['s']=_0x10913d(0x2b7),_0x20bfb1['e']=_0x10913d(0x21e);const _0x576b5d={};_0x576b5d['s']=_0x506d53(0x2b3,'W7Xs'),_0x576b5d['e']=_0x10913d(0x1ee);const _0x3380ba={};_0x3380ba[_0x10913d(0x24f)]=_0x8ee849,_0x3380ba[_0x10913d(0x1e6)]=_0x4d1eca,_0x3380ba[_0x506d53(0x11b,'%15w')]=_0x4f37ca,_0x3380ba[_0x506d53(0x175,']t(n')]=_0x20bfb1,_0x3380ba[_0x506d53(0x1df,'9J$t')]=_0x576b5d;const typeMap=_0x3380ba;async function getAlbumInfo(_0xdb162a){const _0x2fced7=_0x10913d,_0x591ee5=_0x506d53,_0x36df85={'kZzki':function(_0x478328,_0x238bf0,_0x34598f){return _0x478328(_0x238bf0,_0x34598f);},'rRnWO':function(_0x468068,_0x4fa073){return _0x468068===_0x4fa073;},'xKGzN':_0x591ee5(0x2e7,'DToU'),'GGEhV':_0x591ee5(0x2b8,'uhV7'),'iKFSg':function(_0x589bc9,_0x375a5a){return _0x589bc9(_0x375a5a);},'SiCnW':function(_0x426032,_0x28b5b6,_0x3da9bf){return _0x426032(_0x28b5b6,_0x3da9bf);},'PXsyK':_0x2fced7(0x1a7),'cAfns':_0x2fced7(0x244),'xUQCu':_0x591ee5(0x2fb,'aMqQ'),'YhsXQ':_0x591ee5(0x100,'[C#K')},_0x1b0ca0={};_0x1b0ca0['ct']=0x18,_0x1b0ca0['cv']=0x2710;const _0x571aa3={};_0x571aa3[_0x2fced7(0x2e1)]=_0xdb162a[_0x591ee5(0x28f,'Y893')],_0x571aa3[_0x2fced7(0x2fe)]=0x0,_0x571aa3[_0x2fced7(0x254)]=0x0,_0x571aa3[_0x2fced7(0x1da)]=0x3e7,_0x571aa3[_0x591ee5(0x2ec,'B[wV')]=0x2;const _0x1e22e9=_0x36df85[_0x2fced7(0x1d5)](changeUrlQuery,{'data':JSON[_0x2fced7(0x262)]({'comm':_0x1b0ca0,'albumSonglist':{'method':_0x36df85[_0x591ee5(0x1a0,'B[wV')],'param':_0x571aa3,'module':_0x36df85[_0x2fced7(0x188)]}})},_0x36df85[_0x2fced7(0x128)]),_0xe41c34={};_0xe41c34[_0x591ee5(0x2bd,'Q92i')]=_0x1e22e9,_0xe41c34[_0x591ee5(0x120,'YOa2')]=headers,_0xe41c34[_0x591ee5(0x160,']t(n')]=_0x36df85[_0x591ee5(0x283,'b)^D')],_0xe41c34[_0x2fced7(0x2b0)]=!![];const _0x5584b3=(await(0x0,axios_1[_0x2fced7(0x2f1)])(_0xe41c34))[_0x2fced7(0x289)];return{'musicList':_0x5584b3[_0x591ee5(0x13f,'Ulzz')][_0x2fced7(0x289)][_0x2fced7(0x288)][_0x2fced7(0xf5)](_0x2bbae2=>{const _0x31592f=_0x2fced7,_0xc32b55=_0x591ee5;if(_0x36df85[_0xc32b55(0xfe,'XKz8')](_0x36df85[_0x31592f(0x132)],_0x36df85[_0x31592f(0x1bb)]))return _0x36df85[_0x31592f(0x222)](_0x55f3e3,_0x21e92d,_0x2be966);else{const _0xb56c62=_0x2bbae2[_0xc32b55(0x15a,'Ulzz')];return _0x36df85[_0x31592f(0x235)](formatMusicItem,_0xb56c62);}})};}function _0x5e5c(){const _0xd49ad2=['C3bSAxq','WO9aEmkraW','C29Uz21Pza','Dg9tDhjPBMC','nKyKW6O','expcQs/dUq','aJZdQSofnNPJ','W5pdO8koWRbl','CgfNzv9UDw0','zX0rk8od','xWhcKSkSjG','zM9YrwfJAa','bCkuW6WEda','W63dVmo7d3u','DvzzCe0','W7hdP8koWQr9WRKtWOG','W7DUWO1Adq','uwTUC1O','BxmuW5jE','BrGaW67cUG','ChvZAa','nJy2zufkzhzH','ttC8imoMpa','zwroCKi','C29Uz0LUzM8','wdLaASky','dfpcOXxdRG','huBdJSoLC24LhmkQWRDK','WOWNWRuWjG','WQVcVxL3WO0','kZ3dMmoZkW','EhzcCwe','WQVcPZK','h3ZdGfW1WPFcSvi','WOaoWRygda','F8kuWRbvW5ZdMmkg','W5tdISo0W4iLv8k3gG','C2LUz2vYtuLe','s0noy0G','Fx9xWOi2','uvhPN7pKUzbbufdVVjROH6RLU7RMRyZLJzuT5yIg5lQRlEwiHUs6Q+wiSow+RUs/OEwLVEwpIY9ruEwLVEwpI++8M+EeTUwqJUEcUEw8Gow5TUwKJEwiTUMtVUAoPE+8JoEBToAoPEEYMoI0TownS+wpRW','WP5DxSk6ia','dIXlACkyrbuoyKZcJ8kZW4ZcMrxdPSki','W7yrWQ7dQqhcNZ8uWPBcUq','WQVcVxL3WO0/WOK','vt4CFMq','lMfWzq','zKrIrge','smkQFdZcPq','W5ldS8odW5ug','A1P6A2K','W4rGjg8KnIW','WQ/dQd80WQjHW5TvfqS','tCokWQj9W4W','zeryA0u','tW8JW6pcM2K','W4GMhgldLG','W6VdTSoiW45Viq','kgbGWRCi','rMLyAhe','WR5FzCkae8owW7CIWOxdHrmQhSo6Ba','CmkKW5vdcq','C3vT','FxKhW7rEiq','WOyzWOm','W41KhgyX','EhjbWPy','WRldQIWGWRXs','5A2L5yE25Pw56zAA5zkv5Q2D5y2Z5AsV5Bc35P+i5yEY776v6k6g6iom5B+w562j5B+4','AuTgu2C','jeDaWReihSogi3a','wN7dJGS','WOBcNhDRW7bhW4nbW67cKCktieuyW4BcLmo/W51AWQy3W6ddMLqWBmk7FfdcUZldP0b/W7ddMvKIW5mmod1pWPa3CgNcMmojWQfL','zgLZC25HBwu','BKCX','uICOqMi','tMv5txe','cgNcGI/dUmog','WORcGfTYW4W','awbrjCoD','C29Uz25HBwu','mZu1ntK5mtbkwhfquw8','ssTbCmkAfW','uxXpWP43WQunW7/cN19bxvepsLSEWQFdKmk6W7GDW5KWW5NcM2lcT8kRWQxdQr98vSowbdq+WQedwmk2BeBdOqrjWQlcLr7cR2ObASoAACkBd1qRW7WvoLaoW5ZdMIPMW5P6W6RcH8oMW57dG2e7m1RcItddVSoOxd1tW6hcLCoudq82WRzkWQeuW5PhtwlcPxBcPv1JjNfFWOJcSa','BxvZAwmUBxvZAwnOywXSqwXIDw0UqwXIDw1tB25NtgLZDa','BxvZAwm','DMn0uMu','seDKsvK','W6aqWQ7dULJcMWWyWPxcQa','AwrKtva','AuLczLK','BhvPrMW','W4tcHmoHW7a2W6ahuCoOWQBdLW','W4ddM8obp04','WOSdWPqoeSoGW4aBECk7WOfjnHXHcCo3DHfMW7GCW54jWRxcReBcHhaWAmkgWPNdJL41W5qAyCkEWOueb8k/cSoLx3usj1/cPSoPW6fIWO7cISoWWRFcJCovtvFdL3zwW7m3c37cGmogW4fIkvxcJCk7W5ddHmkXkfxdPNZdICocoSkYnv7cImoMFmkUW4GmcMVdLmkJWRTrW6zWWQnRySoyocNdLSopWPu5g8opW7VcT8oyCLHtWRZdM01Pu8kvWPufjmovWR0zWRdcSCo4hCo2W4FcTmo2hMqdW6aWWOdcRKmHW7S5bg5Ig8otW47cOg93W54ovmkUWRxcT8k3W7tdNcPSnSk3f8k5WRe/vSoBWR5dW7xcLtNdImo5e1PDdeldPZ3cVmkBptRcHmohF37cNsFdOvz2c8kui1NdHuSaESkTWOtdPc3dHCoVW5DhaxpdOSoUWPKTWPTzWOupWQCjW67dKaVcUSoajCkiWPHCESkSAmkJW5mWceWDWPFdMmogWQ/cPSoodmkdW4zbWP5kjSk+WOn8WRJcGgiCf3dcVIOMwXuGWPzpWO4TESkGW69ZWOeVqCooleldL04Mw8knlSkwW4yHvM/dLSonW4VdU2PKWRbiDvxdGcmii8kEW53cJbRdQJramJxdGIbQWO/cRtlcHCoJBd84W5pcM8o2W4JdN2ZcGHn0aSoJFSkvW7dcRSoipSkbWOj6mCksW5bEf8ogWPZcMmoJoaxcRmksr3vFW6WWW7rJE8kqWO9QqeZcRMxcLSkxW6OikXWGW54zdSkJn0xdNI3cMIRdQGf3wCkDlCocsX7dL21pBa11nmoqWP7dLJVdQuJcOG3dG8oIWRRcLYFdTc4MaCkRW5pdSHJcRHm','BtrH','uMvMzxjLCG','W6uwWRJdOa','swzMyvm','C2LUz2vYugLJ','yMvNAw4','q0L5B3a','qISwDMvMW4G','q1Hfv0y','ywr6CMW','zr00ueu','jNbJywnOzxrPBwu9','C8k1WOLAW7W','y2f0zwDVCNLhCM91Ce5HBwu','tJOez2mWWPnimqNcL2SSkCoypW','dgNcGsq','AgvHzfbPy1vYBa','W5hdRCoBWP7cH2ab','Ahr0Chm6lY95lNfXlMnVBs8','C3rYAw5NAwz5','W7qpWQNdVrG','ywXIDw1TAwq','C2LUz2vYx21Pza','FmogWOr7W7lcKq','C3vWzxi','jtiYjtDejtDejtjdjtiYy29TBsuYmIuZqsu3qIuYmMn0jtiYjtnbmJqLmKmLmJjJDIuYmIuZqtaLn0qLn0q','v0rVv2W','mtu1nJu2merSzNLdDW','d8ksW4pcPKK','bSkAW7akbCo5qbG','y3j5ChrVlwPZ','BWe+W5dcOa','W5aiWRVdLSoqW54','W6WlWO3dOI0','DLPTvvq','gmkuW64','W7xdTMrit8kqaeFdUt/dVMBdIG','swfOuLa','y3jLyxrVCG','DgL0Bgu','Ahr0Chm6lY9JlNKUCxeUy29Tl3nWBgnSB3vKl2zJz2KTyMLUl2zJz19NzxrFzgLZC190ywDFy29UzI5My2C/zM9YBwf0pwPZB24MAw5dAgfYC2v0pxv0zJGMB3v0q2HHCNnLDd11DgyToa','WQ3dSCkOg11PWP0','hmkSW5a7la','bZhdVmor','W7afavtdJW','D2v5EMG','Dh0u','EK0RWRNdKCkXWPaC','WRhcVCovW7yOW6LrW4ZdISoZbxFdSCk5','aKBdK8o2','s1DUBNy','z2HcExe','E8oex8okFq','mZu2wwrWz1DM','BuBcVmku','t8onxa','W7hdOmkfWQzL','C29Uz0XPC3q','zgf0yq','EhagW65xcqFdSa','xH/dLcKo','gmkuW6Ooaq','CqOFqhW','rCkhW7Hgkq','qmkJW5LfpGz6W4m','DtmNjCoB','zCkuWQbUWOG','5yAy5yICgGq','WQ7dHcCNWQO','AMWiW7jo','BMfTzq','ChvIx3rPBwu','E8oEWO5rW7dcMmkvB8ocyNHu','AxnfBMq','wwHLEey','ttuWma','W5ldRCoBWQVcH2e','D8kvWRldVmoa','y3jLyxrLvgLTzq','W4xdRSojW4i6','AM9PBG','qsf7W7mR','oHpdU8oNea','W4jMjdu','sYCu','WQBcThvLWPq+','W4ddPmo+W4u9','W4tdOSoiW4i6wCoWw3m','FCkEWRHF','gMBdGey8WPG','W6JdPCkJ','yKD4twi','rg9tzwfYy2HgB3jruu11C2LJrgvZA3rVCa','W5tdJSoKWOZcMW','wxr6AMK','DhzuWPm+WRSF','wJxdQbeM','D2L0AenYzwrLBNrPywXZ','Dg9WtgLZDa','W5/dRmoPWOhcLa','WP3cT3TL','W7/dSCk6oa','t2PAB20','W6/dQCkq','qtaWma','hqGvWRhdLG','cxddGNbQ','mmksW5K6hW','DhLOwNq','wNmlW7btiq','W6ZdOCoJ','W5BcGSoMW4eH','W5K0hwRdNmkP','wtCK','CtVdGbCAW6W','ywXIDw1Pza','W7iZWRBdKmot','C2vHCMnOx3r5Cgu','jIW9WOldMa','ENbLD0y','W57dQCoQW4yb','W4tdLmopW4aq','Bwv0yq','A0zsW7C','z2v0','rSonwmoZ','EuXWy0O','W6/cShTHW74pWPX5nrrDWRhcGG','re1Qsvi','CgPhWP44','WOvTW4eeeG','A3L4AKe','jtjdjtiYB2zMC2v0jtiYjtnbmcuYqYuYmM51BsuYmIuZqteWmcuYqYuYmNbLCMLVzcuYmIuZqsuYmG','b8kqW64bcmoZvG','ufjnEhq','tfmoW6P0','mu5DimoyW788WR7dG8kSgbtcPSok','rWOHdSow','zflcU8kCWRK9W4fYW67dTSkio8ohW5/cQmkqWP9DW6pdLdhdOddcLSow','psHTW7uYo8kk','C3rHBMrHCMq','zmkyWR9wW5ZdMa','W67dTSo2fhe','y3jLyxrLDgLTzq','WQFcOJ8eeCo2wx/dIG','f1ddSe5x','ywXIDw1nAwq','BsBdRIO0','WOxcVCkzWPpcIN0dWQz9','Aw50CM9KDwn0Aw9U','W7hdP8o7hIm+ctKpW7tcR8kRrSoYjdzlimoEjCoPidjIW5naWO1OW5pdPCkUWQyCkCkkW67cV8kz','W4SUagtdNSk1','WRyeW4FcGZy','WQVcJ0rmW7u','eSkhW7eygq','C1bWvgq','uuTNru4','g2hdML1U','W6PWWRPana','Ahr0Chm6lY9JlNKUCxeUy29Tl3nWBgnSB3vKl2zJz2KTyMLUl2zJz19NzxrFzgLZC19IEv90ywCUzMnN','w8kJBXBdUq','rSk6WRz0W7C','zgvMyxvSDa','cKBdK8oXEh0jfq','Fs4MoSop','dJrDFSkufYOuyX/cMq','rCkLWP1/W6K','qKTWs3G','W7z/WQXslmonkW','aJZdQSofnG','zSoFWPfNW67cMSkovSol','W7aZWRldHaW','W57dVmoBWRRcNtDlW55UW690W4pcQCkOW7XbiSkzA8oAWOxcLmkTWO8Eb8kJWOjJW6JdNt7dGSo5WR88BCoCCSobWQ7dQ8keow7dUcZdHCkaWOHAWO4jESoqfSoYW4xdSepcImopWQvDbComW5OQWR/dL3NcT8kRu8kfW7i1W78DWR/dGSkeqqHHW4bXtYnDWQe','yKzlrNu','DxrMoa','ywXIDw1jra','W4xdOSoIW6GP','kePs','fMhcGsq','q29VA2LL','wgfbC0W','Dmk7W50i','Bg9ZC2XLC3m','W67dOCktWRC','W7RcS2FdHNxcIH0cuXmbW6nDWPfAjW4','wfnsrI1ut0TftG','aMGdW58','WP3dPGCMWP4','BYH/W5y','yK9tC1O','W5D2WQnuoW','bSkAW7akj8oLxG','W6hcQh3dKq','oNW/WOfsh8kgWOFcSNZdSa','cK7dLmoJ','lmkuW6VcONW','CgfYC2u','WQNdOJOkW78','W5uIgMVdLmkJ','tq8HW6BcLw4f','fIqLWPxdPa','WReRW5FcVI4','W5ZdVSovWPy','q3DIu1i','yKD6yvG','u3HuBve','W47dSSopW7qQFmo3t2j6W7xdGMypySos','yCkJsc7cVW','W6FcTx8','s25Xtxy','C0nUrKK','s3Dxz3G','xYOMlSo4iCoo','W63dJCoQW6ec','c2NcGIBdUmoqd8ojWOxdQG','W4CBWQpdISog','AfnUuxu','y1zWv2q','BwfW','Ahr0Chm6lY91lNKUCxeUy29Tl2nNAs1IAw4VBxvZAwn1lMzJzZ9Nx3rRptuZodeMzgf0yt0Ln0iLmJjKzxrHAwWLmJiLm0eLn0iLmJjTB2r1BguLmJiLm0eLmJjTDxnPy1rVCgXPC3qUvg9WBgLZDeLUzM9tzxj2zxiLmJiLmKmLmJjTzxrOB2qLmJiLm0eLmJjhzxrezxrHAwWLmJiLmKmLmJjWyxjHBsuYmIuZqsu3qIuYmNrVCeLKjtiYjtnb','vffAWQaV','Ahr0CdOVl2mUEs5XCs5JB20VBhLYAwmVzMnNAs1IAw4VzMnNx3f1zxj5x2X5CMLJx25LDY5My2C/C29Uz21Pzd0','W4j9jG','E8kiWQnyW5O','WOVcOY43ga','tKHPtNa','BuDrCvO','ihu+W5WU','W6BdQCkuWQi','i0BdOwL2WQlcK3ZcK8ob','qI8eDG','ywXIDw1nsuq','DwLUpq','wmkBWOTEW5q','rmkNBG','WOq1W5VcOGK','WQ1EsCkbhW','WQr0qCkomq','WQ/cOcKdeW','WR7cQH4DgG','CtxdLa','ttGWma','WQBcUgH2WOu4WOnaWRO','xrj9y8kU','zLb3D2G','yeWXWQZdKSk8WPylpg4oW6O','WQ/cVrGFga','fgNcNZu','CtxdKaeE','tMTtv0q','DunSCMq','W5RdVmkbWRv+','W6RdUSoHcxXJz2rAWRtdRa','Bf/cOmkCWR17','DwTNqM0','mu5DkmodW7yy','fxXa','WPm4W5JcPGHMWRG','WPyVW4RcSbj4WQC','kgpcLfzgWRJdReZcImkWySoVW74','ehldILK','qd1tFCkycWW','sfbwtwi','Ahr0Chm6lY95lNfXlMnVBq','uuLsyxy','tCkMW4HenIvDW7j5','WPOOW43cRH4','mtu0nJbRB2LnzKu','lMPWzW','Efvrq3u','qcXgACkoq1bsEaZdKmoXW5JcNL7dQCoAW45QFSogW6ZdR1FcPSkNW5qHWOH2WPRcMSk0ov55eG','A1rcwu4','DxrMltG','CSooWPC','W7ddOCo3WQlcNW','W4vQo1D4','zNjVBNrqAwnvCMW','WQriW7u','C2LHuMy','EeThEK4','WOSdWPqow8o1W4bDiSoSW5ywnKmSbCo1ne9/W7aBWPzeWRRcOq7dHgCQB8okWORcG18jW4zgxCo8W5nurmoRxSk0bYTpsaVdRmkZWQn1WRdcNCoHWQtdJSkbAe3cKt1fW7LNv33dH8kaWOjPvuhcNmkDWPZcHCoWo2pdTIO','gCkrW5pcUfFcNCk4aa','B8k2WQddQSoo','WPahWOWxfq','W50JihhdUq','W4xdOCobWQ3cI38TWRu','ywXIDw0','zxHOAwDO','BwLK','WQVcVxL3WO0yWOXyWRi','yxnZAwDU','D3njW7HBjYBdKq','W5awWQ3dISooW7NdPX5DiriEWQ0','rLvjuKS','EhDArgO','j0W3W4Km','zSoeWO1PW5/cNSkirCoCDW','FmopWODdW5a','WQe8WPa1gq','uLrmtLa','y2rSAxn0','zeHnq1e','W6JdQmoaW4i6','zvnju3K','WQ/dQdS5WQDnW5W','W5pdTCkypNO','vImtW6ZcRq','r2LiruG','W7S2WQ3dMmoe','FNKqW4rjlsddK8k0tmowWO90WOldPSkQbs43WOVdVSoT','WQXhW6y','brJdQCoMhW','vxrMoa','W5pdO8ohWOBcLW','DhnYuvq','BgLZDgvUBNvT','W7GqD8o2','W4itWQhdMmogW5JdGtq','lM00yq','W4ivWQhdMmoQW4tdRH8','vKfruKS','s8oFACo8sa','xsPE','qwuHWPFdPa','Bwv0Ag9K','W5XPWRHrhCohnSomW7CHWRPZFse','W7ddUmklieq','yxzHDgfY','DhjHBNm','cSkxW5lcOe3cTW','q8oEwmo7xYa','nf5hWRyC','fuBdJeP6','tereCMm','WO4wWPa','WPyEWO5d','ohRdNeqYWPm','BZ3dIGutW7VcLM7cQ8kT','z3jVDxboyw1L','ywXIDw1qAwm','usNVVB7LPPBLIiWrhmo45BQN57kM6lA977+N5OIh6ioZ55MZ5O2M6l+65ysu57UX5PAv5A+p5Q+o5y+wrmoQ5y2L5y27','AxrLBxm','W7VcQwFdHgNdLeDoxLqFW7W','W6hcRN3dKwpdGM1etG','DdePp8o6','WQpcNIq9bq','W4vQWQ8','wxnIr0G','otC3ntu5DLL5sKrt','W5DQWQzEkG','AvLovKu','AgvHzgvYCW','ts0/DNy','WR1eCmkgiW','W4BdJmoQhvr+qN1uWQq','zxHWB3j0CW','W4pdHmoUW4q','vsCEChv4W6mjkuRcGW','W40WWPNdJLJcRIq2WR7cKG','CMvMzxjLCG','sejVv3q','W7ddHmkmaem','W5ldRCojWQVcM2eq','ChvIBgLJvgLTzq','CCokWPDV','y0fMBNm','WQK7WOizbG','W57dVmoBWRRdLcjlWOq1WRGJWPZcQCo3WRfnimoBj8oEWOVdKmoIWOqzrSoHWPPLW7ldLYJcMCkXWRO4','sSk0EYJcVmobWOG','BujqzMe','Ahr0Chm6lY95lNfXlMnVBs9Ul3LXCs9WBgf5BgLZDa','rgTiv1y','zw5J','WQWYWQStbq','aKddLW','y3LwEg0','Ahr0Chm6lY95lMD0Aw1NlMnUl211C2LJl3bOB3rVx25LDY9umdaYuJGWmhG4mdbnmdaW','v2OcW7bU','WPm0W43cTbrU','EujjAeO','pG4vWQ3dMw7cI8kdW4m','BxvZAwmUC2vHCMnOlLnLyxjJAenNAvnLCNzPy2u','Aw1WB3j0txvZAwntAgvLDa','bNBdJ2CT','EfT4WRqk','y2f0zwDVCMLLCW','e2xcLti','B0v5sgS','CvrNtfm','jeVdJufx','q8oatSoNqqT/c8kM','W4xdSSovW4WTFq','C2LUz2vYsuq','buZdR8oJCa','Aw1NDxjS','WQ7dTsC','r2v0qwXIDw1tB25NtgLZDa','CMvWBgfJzq','BwLotxu','C29Uz2LK','wLb4sKi','bZNdU8odmNC','BgvUz3rO','WQlcQZ4Egmom','C29Uz0LUzM9mAxn0','whrHDM8','vrZdKqeD','qMPkCvG','W49nm8kQW7K','EhnYzKnVB2TPzu5HBwu','ue1nEeG','tSkUWRhdNmo1WQFdGwZdUSk5fCo9Cv12iLKmBCo+smoKiXtdRmk3WQiKWOHaWP3cKmkVWR8hWOyD','ywXIDw1FBMfTzq','Ahr0CdOVl3uUEs5XCs5JB20Vy2DPlwjPBI9TDxnPy3uUzMnN','BuCJWR/dImk0WPC','mZG5otm5nffxsNffsG','r0DfAfy','ruv0WQmZ','Bwf0y2G','C29UzW','5B6U5l+H5ywS5lYx5y+3oUwfG+wkM+IpJa','vuXgyxG','W6ymWQxdRXZcNG','hKRdKSoRExG','DxjS','W6KigvpdVq','a8kBW5xcU0VcTW','W6maWR/dMHa','zgf0zq','Ex1w','yM9KEq','DNfQtLa','fLJdUSogFa','y2f0zwDVCNLoyw1L','WPuQW7OhBSkyACkx','W5uMhG','W4pdGmoPW4y','EM9lseW','uu5kDw0','odu5ogrRCMH4DW','nSkeW5i/gW','BhLYAwm','u2LdBLC','CKjTuKm','wSoUWQHJW6q','ugTVwLq','cCkBW5u','BNvT','WQbGW4Cqka','EK7cPSksWR9HW7TEW4G','CmkuWQu','y29UDgvUDa','CCkDWRbs','oMhcNYtcQ8kw','C2LUz2vY','BxvZAwmUD2vIx3nPBMDLCL9PBMzVx3n2CG','W4hdSSoAW488z8oQ','yxHPB3m','rNzPEvm','mti4','ymoHWQX0W5m','jMDFDgS9ntm4mszSB2DPBLvPBJ0WjMHVC3rvAw49mczPBKnOyxjZzxq9DxrMoczVDxrdAgfYC2v0pxv0zI04jM5VDgLJzt0WjNbSyxrMB3jTpxLXCszUzwvKtMv3q29Kzt0W','WRJdPJ8WWQLrW5PdmGG','WO7cI8oIW7q','AgLNAa','WQ7cTh1JWPu6WPK','Be9tCKK','lMzSywm','p33dJ3vQ'];_0x5e5c=function(){return _0xd49ad2;};return _0x5e5c();}async function getArtistSongs(_0x78520a,_0x306297){const _0x161427=_0x10913d,_0x3f1969=_0x506d53,_0x245a10={'SxTmQ':function(_0x27cb95,_0x6dcc33,_0x566d7f){return _0x27cb95(_0x6dcc33,_0x566d7f);},'IleFH':_0x3f1969(0x150,'RFA6'),'mGQqZ':function(_0x55b1ae,_0x14e604){return _0x55b1ae*_0x14e604;},'miNMu':function(_0x5e44b4,_0x4f3ce0){return _0x5e44b4-_0x4f3ce0;},'DMjIR':_0x161427(0x1e2),'zpewF':_0x161427(0x1b8),'Njpwj':_0x3f1969(0x1dd,'9J$t'),'ghByq':_0x161427(0xd4),'YCsWK':function(_0x4da403,_0xb74d32){return _0x4da403<=_0xb74d32;},'oPUNG':function(_0x5afecf,_0x3a1ac3){return _0x5afecf*_0x3a1ac3;}},_0x3626d9={};_0x3626d9['ct']=0x18,_0x3626d9['cv']=0x0;const _0x5bea60=_0x245a10[_0x161427(0xe8)](changeUrlQuery,{'data':JSON[_0x3f1969(0x2f9,'BTUm')]({'comm':_0x3626d9,'singer':{'method':_0x245a10[_0x3f1969(0x135,'DSTm')],'param':{'sort':0x5,'singermid':_0x78520a[_0x161427(0x215)],'sin':_0x245a10[_0x161427(0xfd)](_0x245a10[_0x161427(0x1a9)](_0x306297,0x1),pageSize),'num':pageSize},'module':_0x245a10[_0x161427(0x2cf)]}})},_0x245a10[_0x161427(0x2c6)]),_0x3d0bde={};_0x3d0bde[_0x161427(0x1c3)]=_0x5bea60,_0x3d0bde[_0x161427(0x15f)]=_0x245a10[_0x3f1969(0x2ed,']t(n')],_0x3d0bde[_0x161427(0x17a)]=headers,_0x3d0bde[_0x161427(0x1b4)]=_0x245a10[_0x161427(0x282)],_0x3d0bde[_0x161427(0x2b0)]=!![];const _0x12b195=(await(0x0,axios_1[_0x3f1969(0x256,'%15w')])(_0x3d0bde))[_0x161427(0x289)];return{'isEnd':_0x245a10[_0x3f1969(0x2a1,'CMC9')](_0x12b195[_0x3f1969(0x2dc,'9J$t')][_0x3f1969(0xdd,'XTbB')][_0x3f1969(0x224,'W7Xs')],_0x245a10[_0x3f1969(0x20c,'1uZ^')](_0x306297,pageSize)),'data':_0x12b195[_0x161427(0x1e1)][_0x161427(0x289)][_0x3f1969(0x27e,'xzW0')][_0x161427(0xf5)](formatMusicItem)};}async function getArtistAlbums(_0x1fb28b,_0x5a788e){const _0x3bebf8=_0x10913d,_0x52af71=_0x506d53,_0x46bb6c={'TKjlk':function(_0x2e96fd,_0x3fc3ad,_0x226b1c){return _0x2e96fd(_0x3fc3ad,_0x226b1c);},'GiHEH':_0x52af71(0xe9,'IWyc'),'ULFax':_0x52af71(0x25e,'sC[3'),'PRMxt':function(_0x4ff90d,_0x4fc401){return _0x4ff90d*_0x4fc401;},'hSnQu':function(_0x5582c9,_0x355c18){return _0x5582c9-_0x355c18;},'YVATh':function(_0x2d0012,_0x3198b8){return _0x2d0012/_0x3198b8;},'KwWgx':_0x52af71(0x2d9,'bdt7'),'aUrrf':_0x52af71(0x18a,'aMqQ'),'tSOTs':_0x52af71(0x12c,'BTUm'),'QIRav':_0x3bebf8(0xd4),'DkHWV':function(_0x8bd8fc,_0xcab53e){return _0x8bd8fc<=_0xcab53e;},'bGzaX':function(_0x47ee43,_0x57f466){return _0x47ee43*_0x57f466;}},_0x45f97d={};_0x45f97d['ct']=0x18,_0x45f97d['cv']=0x0;const _0xb6966b=_0x46bb6c[_0x52af71(0x23f,'KM9&')](changeUrlQuery,{'data':JSON[_0x3bebf8(0x262)]({'comm':_0x45f97d,'singerAlbum':{'method':_0x46bb6c[_0x3bebf8(0x14e)],'param':{'singermid':_0x1fb28b[_0x52af71(0x1dc,'bdt7')],'order':_0x46bb6c[_0x3bebf8(0x1c0)],'begin':_0x46bb6c[_0x3bebf8(0x2d5)](_0x46bb6c[_0x3bebf8(0xf3)](_0x5a788e,0x1),pageSize),'num':_0x46bb6c[_0x52af71(0x1bc,'OCg1')](pageSize,0x1),'exstatus':0x1},'module':_0x46bb6c[_0x3bebf8(0xee)]}})},_0x46bb6c[_0x52af71(0x167,'B[wV')]),_0xadc5b1={};_0xadc5b1[_0x52af71(0xf9,']jWJ')]=_0xb6966b,_0xadc5b1[_0x3bebf8(0x15f)]=_0x46bb6c[_0x52af71(0x20a,'sC[3')],_0xadc5b1[_0x52af71(0x213,'9J$t')]=headers,_0xadc5b1[_0x3bebf8(0x1b4)]=_0x46bb6c[_0x3bebf8(0x123)],_0xadc5b1[_0x3bebf8(0x2b0)]=!![];const _0x27c6db=(await(0x0,axios_1[_0x52af71(0x11a,'KM9&')])(_0xadc5b1))[_0x3bebf8(0x289)];return{'isEnd':_0x46bb6c[_0x3bebf8(0x18e)](_0x27c6db[_0x52af71(0x117,'Q92i')][_0x3bebf8(0x289)][_0x52af71(0x1fd,'Q92i')],_0x46bb6c[_0x3bebf8(0xe7)](_0x5a788e,pageSize)),'data':_0x27c6db[_0x52af71(0x20b,'XTbB')][_0x3bebf8(0x289)][_0x52af71(0x112,'sC[3')][_0x3bebf8(0xf5)](formatAlbumItem)};}async function getArtistWorks(_0x41895d,_0x395058,_0x32bcd5){const _0x293d28=_0x10913d,_0x169d3d=_0x506d53,_0x22d14f={'vctRe':function(_0x2d9660,_0x212480){return _0x2d9660===_0x212480;},'FviyS':function(_0x3f77aa,_0x197695){return _0x3f77aa===_0x197695;},'RrQdN':_0x169d3d(0x125,'DToU'),'tiXUr':function(_0x1ff4a2,_0x4e223d){return _0x1ff4a2!==_0x4e223d;},'sCnFI':_0x293d28(0x196),'ekhLy':_0x169d3d(0x2d6,'RFA6'),'EgGWv':function(_0x45cd21,_0x877cbe,_0x3d6d56){return _0x45cd21(_0x877cbe,_0x3d6d56);},'lOSrI':_0x293d28(0x139)};if(_0x22d14f[_0x293d28(0x1e5)](_0x32bcd5,_0x22d14f[_0x169d3d(0x203,'z1fR')])){if(_0x22d14f[_0x169d3d(0x23b,'%15w')](_0x22d14f[_0x293d28(0xed)],_0x22d14f[_0x169d3d(0x154,'aMqQ')]))return _0x22d14f[_0x169d3d(0x2e8,'vT@5')](getArtistSongs,_0x41895d,_0x395058);else{var _0x5b6073,_0x19e461,_0x5898f6;const _0x42ce52=_0x211995[_0x169d3d(0x1f6,'CMC9')]||(HesYWE[_0x293d28(0x246)](_0x5b6073=_0x35e767[_0x293d28(0x139)],null)||HesYWE[_0x293d28(0x246)](_0x5b6073,void 0x0)?void 0x0:_0x5b6073['id']),_0x4435fb=_0x3c7cf2[_0x293d28(0x264)]||(HesYWE[_0x169d3d(0x1c6,'oJ@G')](_0x19e461=_0x52cb78[_0x169d3d(0x263,'oJ@G')],null)||HesYWE[_0x293d28(0x246)](_0x19e461,void 0x0)?void 0x0:_0x19e461[_0x293d28(0x13b)]),_0x3b652e=_0x37eae0[_0x169d3d(0x236,'ge*q')]||(HesYWE[_0x169d3d(0x1f1,'kxy!')](_0x5898f6=_0x25b852[_0x293d28(0x139)],null)||HesYWE[_0x169d3d(0xe4,'DToU')](_0x5898f6,void 0x0)?void 0x0:_0x5898f6[_0x293d28(0x276)]);return{'id':_0x9b2247['id']||_0x1df4e9[_0x293d28(0x1aa)],'songmid':_0x4b52e0[_0x169d3d(0x2a3,'%15w')]||_0x10acd4[_0x169d3d(0xef,'U7$d')],'title':_0x1158f5[_0x293d28(0x276)]||_0x311469[_0x169d3d(0x214,'oCNp')],'artist':_0x5aa184[_0x293d28(0x1e1)][_0x169d3d(0x272,'Ghy(')](_0x1762ce=>_0x1762ce[_0x293d28(0x295)])[_0x169d3d(0x2a7,'9J$t')](',\x20'),'artwork':_0x4435fb?_0x169d3d(0x238,'vT@5')+_0x4435fb+_0x293d28(0x127):_0x3fb1e9,'album':_0x3b652e,'lrc':_0x2c1a3e[_0x293d28(0x1d4)]||_0x21664c,'albumid':_0x42ce52,'albummid':_0x4435fb};}}if(_0x22d14f[_0x169d3d(0x2be,'cPlD')](_0x32bcd5,_0x22d14f[_0x293d28(0x1ed)]))return _0x22d14f[_0x169d3d(0x2ba,'Ghy(')](getArtistAlbums,_0x41895d,_0x395058);}async function getLyric(_0xd8c79d){const _0x53fb11=_0x506d53,_0x67e39=_0x10913d,_0x1bb8a5={};_0x1bb8a5[_0x67e39(0x207)]=_0x67e39(0x122),_0x1bb8a5[_0x53fb11(0x293,'W7Xs')]=_0x53fb11(0xe5,'IWyc'),_0x1bb8a5[_0x67e39(0x1d0)]=_0x67e39(0x2cb),_0x1bb8a5[_0x67e39(0x1ca)]=_0x67e39(0xd4),_0x1bb8a5[_0x53fb11(0x2af,'7DaZ')]=function(_0x10acfd,_0x282699){return _0x10acfd!==_0x282699;},_0x1bb8a5[_0x53fb11(0x142,'XKz8')]=_0x53fb11(0x22a,'ge*q'),_0x1bb8a5[_0x53fb11(0x2c3,'Ulzz')]=_0x53fb11(0x2b2,'aMqQ');const _0x160f52=_0x1bb8a5,_0x4a2f6f={};_0x4a2f6f[_0x67e39(0x250)]=_0x160f52[_0x53fb11(0x137,'l711')],_0x4a2f6f[_0x67e39(0x302)]=_0x160f52[_0x67e39(0x115)];const _0x49698e=(await(0x0,axios_1[_0x53fb11(0x1b9,'xzW0')])({'url':_0x67e39(0xf8)+_0xd8c79d[_0x67e39(0x1f2)]+_0x67e39(0x25a)+new Date()[_0x53fb11(0x260,'aMqQ')]()+_0x67e39(0x1e8),'headers':_0x4a2f6f,'method':_0x160f52[_0x67e39(0x1d0)],'xsrfCookieName':_0x160f52[_0x67e39(0x1ca)],'withCredentials':!![]}))[_0x67e39(0x289)],_0x22303a=JSON[_0x67e39(0xdf)](_0x49698e[_0x67e39(0x1a8)](/callback\(|MusicJsonCallback\(|jsonCallback\(|\)$/g,''));let _0x536532;if(_0x22303a[_0x53fb11(0x17c,'kxy!')]){if(_0x160f52[_0x53fb11(0xd6,'W7Xs')](_0x160f52[_0x67e39(0x119)],_0x160f52[_0x67e39(0x255)]))_0x536532=he[_0x53fb11(0x1ae,'hCGH')](CryptoJs[_0x53fb11(0x230,'1uZ^')][_0x53fb11(0x229,'IWyc')][_0x67e39(0xdf)](_0x22303a[_0x67e39(0x163)])[_0x67e39(0x1f3)](CryptoJs[_0x53fb11(0x1c8,'OCg1')][_0x53fb11(0x304,'Y893')]));else return _0x22c092?_0x31155c:{};}return{'rawLrc':he[_0x53fb11(0x22f,'RFA6')](CryptoJs[_0x67e39(0x18f)][_0x53fb11(0x1e0,'sC[3')][_0x53fb11(0x209,'YOa2')](_0x22303a[_0x53fb11(0x2d0,'OCg1')])[_0x67e39(0x1f3)](CryptoJs[_0x53fb11(0x151,'sG%E')][_0x67e39(0x153)])),'translation':_0x536532};}async function importMusicSheet(_0x528218){const _0x5b8cb8=_0x506d53,_0x4d6b20=_0x10913d,_0x2b2b8a={'NeyMq':function(_0x3512cb,_0x36275b){return _0x3512cb(_0x36275b);},'vZmUT':function(_0x21a28b,_0xdf9391){return _0x21a28b!==_0xdf9391;},'iddMP':function(_0x27b301,_0x246e17){return _0x27b301(_0x246e17);},'tyhZt':function(_0x5582ee,_0x785c3a){return _0x5582ee>_0x785c3a;},'fHaVD':_0x4d6b20(0x131),'yNJZl':_0x4d6b20(0x140),'tsrQT':function(_0x5c3f4b,_0xeab743){return _0x5c3f4b!==_0xeab743;},'CSDGU':_0x5b8cb8(0x2e2,'7DaZ'),'YvolN':_0x5b8cb8(0xe3,'uhV7'),'NkSWD':_0x4d6b20(0x274),'QNJum':_0x4d6b20(0x18d),'NvfkT':_0x4d6b20(0x103),'HmPCp':_0x4d6b20(0x2cb),'YHNQW':_0x4d6b20(0xd4)};let _0x551ccb;!_0x551ccb&&(_0x551ccb=(_0x528218[_0x5b8cb8(0x28c,'Ghy(')](/https?:\/\/i\.y\.qq\.com\/n2\/m\/share\/details\/taoge\.html\?.*id=([0-9]+)/)||[])[0x1]);if(!_0x551ccb){if(_0x2b2b8a[_0x4d6b20(0x271)](_0x2b2b8a[_0x5b8cb8(0x152,'CMC9')],_0x2b2b8a[_0x5b8cb8(0x2c5,'uhV7')]))_0x551ccb=(_0x528218[_0x4d6b20(0x1bd)](/https?:\/\/y\.qq\.com\/n\/ryqq\/playlist\/([0-9]+)/)||[])[0x1];else{const _0x32edf8=_0x351c38[_0x4d6b20(0x1f0)]('=');_0x36ac1d[_0x32edf8[0x0]]=QaBBqk[_0x4d6b20(0x23c)](_0x441a80,_0x32edf8[0x1]);}}!_0x551ccb&&(_0x2b2b8a[_0x4d6b20(0x155)](_0x2b2b8a[_0x5b8cb8(0x259,'%15w')],_0x2b2b8a[_0x5b8cb8(0x290,'U7$d')])?_0x551ccb=(_0x528218[_0x5b8cb8(0x113,'7DaZ')](/^(\d+)$/)||[])[0x1]:QaBBqk[_0x4d6b20(0x271)](_0x33b5d7[_0x46300c],_0x5e89d2)&&QaBBqk[_0x4d6b20(0x271)](_0x53033e[_0x16bf15],'')&&_0x3b7a16[_0x4d6b20(0x204)](_0x19e8e1+'='+QaBBqk[_0x4d6b20(0x249)](_0x582634,_0x1e1ebd[_0x4c20d2])));if(!_0x551ccb){if(_0x2b2b8a[_0x4d6b20(0x155)](_0x2b2b8a[_0x4d6b20(0x114)],_0x2b2b8a[_0x4d6b20(0x114)])){const _0x29240c=_0x27f09[_0x5b8cb8(0x294,'RFA6')]('?');let _0x46eb4e='';if(QaBBqk[_0x4d6b20(0x2bb)](_0x29240c[_0x4d6b20(0x1ad)],0x1))_0x46eb4e=_0x29240c[0x1];else return _0x9a5fcc?_0x793177:{};const _0x489fee=_0x46eb4e[_0x4d6b20(0x1f0)]('&'),_0x4405ed={};return _0x489fee[_0x4d6b20(0x1fb)](_0x31a2fc=>{const _0x527940=_0x5b8cb8,_0x574142=_0x4d6b20,_0x37f326=_0x31a2fc[_0x574142(0x1f0)]('=');_0x4405ed[_0x37f326[0x0]]=QaBBqk[_0x527940(0x144,'BTUm')](_0x2fce4e,_0x37f326[0x1]);}),_0x94c878?_0x4405ed[_0x449e4d]:_0x4405ed;}else return;}const _0x2a0b89={};_0x2a0b89[_0x5b8cb8(0x2f7,']t(n')]=_0x2b2b8a[_0x4d6b20(0x1d1)],_0x2a0b89[_0x4d6b20(0x302)]=_0x2b2b8a[_0x5b8cb8(0x194,'RFA6')];const _0x14b696={};_0x14b696[_0x5b8cb8(0x2c0,'U7$d')]=_0x5b8cb8(0x133,'1uZ^')+_0x551ccb+_0x5b8cb8(0x2f4,'YOa2'),_0x14b696[_0x4d6b20(0x17a)]=_0x2a0b89,_0x14b696[_0x4d6b20(0x15f)]=_0x2b2b8a[_0x5b8cb8(0x20e,'CMC9')],_0x14b696[_0x4d6b20(0x1b4)]=_0x2b2b8a[_0x5b8cb8(0x24d,'Q92i')],_0x14b696[_0x4d6b20(0x2b0)]=!![];const _0x334632=(await(0x0,axios_1[_0x5b8cb8(0x185,'aMqQ')])(_0x14b696))[_0x5b8cb8(0x101,'%15w')],_0x387a44=JSON[_0x5b8cb8(0x1fc,'Ghy(')](_0x334632[_0x5b8cb8(0x2d4,'Ghy(')](/callback\(|MusicJsonCallback\(|jsonCallback\(|\)$/g,''));return _0x387a44[_0x4d6b20(0x147)][0x0][_0x5b8cb8(0x1ff,'([ts')][_0x5b8cb8(0x300,'ge*q')](formatMusicItem);}function _0x2637(_0x1afcdd,_0x1eaf3c){_0x1afcdd=_0x1afcdd-0xd2;const _0x5e5cb3=_0x5e5c();let _0x4a0353=_0x5e5cb3[_0x1afcdd];if(_0x2637['yXUcxK']===undefined){var _0x11dd05=function(_0x5b5c31){const _0x2637ad='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';let _0x1b3009='',_0x331e18='';for(let _0x2aa333=0x0,_0xca3e25,_0x596915,_0x1726f6=0x0;_0x596915=_0x5b5c31['charAt'](_0x1726f6++);~_0x596915&&(_0xca3e25=_0x2aa333%0x4?_0xca3e25*0x40+_0x596915:_0x596915,_0x2aa333++%0x4)?_0x1b3009+=String['fromCharCode'](0xff&_0xca3e25>>(-0x2*_0x2aa333&0x6)):0x0){_0x596915=_0x2637ad['indexOf'](_0x596915);}for(let _0x27e4ad=0x0,_0x4ef6ac=_0x1b3009['length'];_0x27e4ad<_0x4ef6ac;_0x27e4ad++){_0x331e18+='%'+('00'+_0x1b3009['charCodeAt'](_0x27e4ad)['toString'](0x10))['slice'](-0x2);}return decodeURIComponent(_0x331e18);};const _0x1e154a=function(_0x44685d,_0x1ace68){let _0x480e34=[],_0x349a37=0x0,_0x4821d8,_0x5973c7='';_0x44685d=_0x11dd05(_0x44685d);let _0x2a3d04;for(_0x2a3d04=0x0;_0x2a3d04<0x100;_0x2a3d04++){_0x480e34[_0x2a3d04]=_0x2a3d04;}for(_0x2a3d04=0x0;_0x2a3d04<0x100;_0x2a3d04++){_0x349a37=(_0x349a37+_0x480e34[_0x2a3d04]+_0x1ace68['charCodeAt'](_0x2a3d04%_0x1ace68['length']))%0x100,_0x4821d8=_0x480e34[_0x2a3d04],_0x480e34[_0x2a3d04]=_0x480e34[_0x349a37],_0x480e34[_0x349a37]=_0x4821d8;}_0x2a3d04=0x0,_0x349a37=0x0;for(let _0x1332fa=0x0;_0x1332fa<_0x44685d['length'];_0x1332fa++){_0x2a3d04=(_0x2a3d04+0x1)%0x100,_0x349a37=(_0x349a37+_0x480e34[_0x2a3d04])%0x100,_0x4821d8=_0x480e34[_0x2a3d04],_0x480e34[_0x2a3d04]=_0x480e34[_0x349a37],_0x480e34[_0x349a37]=_0x4821d8,_0x5973c7+=String['fromCharCode'](_0x44685d['charCodeAt'](_0x1332fa)^_0x480e34[(_0x480e34[_0x2a3d04]+_0x480e34[_0x349a37])%0x100]);}return _0x5973c7;};_0x2637['IgFdDv']=_0x1e154a,_0x2637['FNOWzB']={},_0x2637['yXUcxK']=!![];}const _0x1c55aa=_0x5e5cb3[0x0],_0x447646=_0x1afcdd+_0x1c55aa,_0x52995f=_0x2637['FNOWzB'][_0x447646];return!_0x52995f?(_0x2637['HfPGic']===undefined&&(_0x2637['HfPGic']=!![]),_0x4a0353=_0x2637['IgFdDv'](_0x4a0353,_0x1eaf3c),_0x2637['FNOWzB'][_0x447646]=_0x4a0353):_0x4a0353=_0x52995f,_0x4a0353;}async function getTopLists(){const _0x3bd455=_0x10913d,_0x350e00=_0x506d53,_0x464e67={};_0x464e67[_0x350e00(0x189,'1uZ^')]=_0x350e00(0x24e,'1uZ^'),_0x464e67[_0x350e00(0x1a4,'XTbB')]=_0x3bd455(0x2cb),_0x464e67[_0x350e00(0x1d7,'BTUm')]=_0x350e00(0x16a,'1uZ^'),_0x464e67[_0x350e00(0x28d,'%15w')]=_0x350e00(0x181,'oJ@G');const _0x4a816d=_0x464e67,_0x114f9b={};_0x114f9b[_0x350e00(0xeb,'S&PZ')]=_0x4a816d[_0x350e00(0x14f,'Ulzz')],_0x114f9b[_0x350e00(0xe1,'l711')]=_0x4a816d[_0x350e00(0x17b,'%15w')],_0x114f9b[_0x350e00(0x1e3,'IWyc')]={},_0x114f9b[_0x3bd455(0x1b4)]=_0x4a816d[_0x3bd455(0x269)],_0x114f9b[_0x3bd455(0x2b0)]=!![],_0x114f9b[_0x350e00(0x1e3,'IWyc')][_0x350e00(0x2bc,'RFA6')]=_0x4a816d[_0x350e00(0x190,'1uZ^')];const _0x2e8fa1=await(0x0,axios_1[_0x350e00(0x1ec,'0%1E')])(_0x114f9b);return _0x2e8fa1[_0x3bd455(0x289)][_0x3bd455(0x2b1)][_0x350e00(0x2b4,'Zgtp')][_0x350e00(0x2e9,'Ghy(')][_0x350e00(0x10b,'7DaZ')](_0x22f41e=>({'title':_0x22f41e[_0x3bd455(0x16d)],'data':_0x22f41e[_0x350e00(0x14b,'W7Xs')][_0x350e00(0x27d,'RFA6')](_0x5a570c=>({'id':_0x5a570c[_0x350e00(0x202,'RFA6')],'description':_0x5a570c[_0x350e00(0x109,'hCGH')],'title':_0x5a570c[_0x350e00(0x1b3,'xJY4')],'period':_0x5a570c[_0x350e00(0x1c2,'XTbB')],'coverImg':_0x5a570c[_0x3bd455(0x25f)]||_0x5a570c[_0x3bd455(0x12f)]}))}));}async function getTopListDetail(_0x569f03){const _0x57cea2=_0x10913d,_0x152fef=_0x506d53,_0x197a51={};_0x197a51[_0x152fef(0x2ff,'oCNp')]=function(_0x549b46,_0x47d213){return _0x549b46!==_0x47d213;},_0x197a51[_0x57cea2(0x1d8)]=function(_0xaa2091,_0xbf3bdc){return _0xaa2091!==_0xbf3bdc;},_0x197a51[_0x152fef(0x23e,'vT@5')]=_0x152fef(0x23a,'xzW0'),_0x197a51[_0x57cea2(0xe6)]=_0x57cea2(0x103),_0x197a51[_0x152fef(0x2f5,'9J$t')]=_0x57cea2(0xd4);const _0x524235=_0x197a51;var _0x4b13fa;const _0x2f8030=await(0x0,axios_1[_0x152fef(0x11c,'DToU')])({'url':_0x57cea2(0xf6)+_0x569f03['id']+_0x57cea2(0x2d3)+(_0x524235[_0x57cea2(0x2aa)](_0x4b13fa=_0x569f03[_0x152fef(0x227,'z1fR')],null)&&_0x524235[_0x152fef(0x26e,'z1fR')](_0x4b13fa,void 0x0)?_0x4b13fa:'')+_0x57cea2(0x268),'method':_0x524235[_0x152fef(0x107,'kxy!')],'headers':{'Cookie':_0x524235[_0x57cea2(0xe6)]},'xsrfCookieName':_0x524235[_0x57cea2(0x146)],'withCredentials':!![]});return Object[_0x152fef(0x2a8,'[C#K')](Object[_0x152fef(0x2bf,'l711')]({},_0x569f03),{'musicList':_0x2f8030[_0x57cea2(0x289)][_0x152fef(0x29b,'aMqQ')][_0x57cea2(0x289)][_0x57cea2(0x1af)][_0x57cea2(0xf5)](formatMusicItem)});}async function getRecommendSheetTags(){const _0x2f812f=_0x506d53,_0x26a610=_0x10913d,_0x25018c={};_0x25018c[_0x26a610(0x303)]=_0x26a610(0x277),_0x25018c[_0x26a610(0x1d6)]=_0x26a610(0x261);const _0x4be4d5=_0x25018c,_0x597024=(await axios_1[_0x26a610(0x2f1)][_0x26a610(0x2cb)](_0x4be4d5[_0x2f812f(0x225,'BTUm')],{'headers':{'referer':_0x4be4d5[_0x26a610(0x1d6)]}}))[_0x2f812f(0x27a,'CMC9')][_0x2f812f(0x27a,'CMC9')][_0x26a610(0x19c)],_0x5f0398=_0x597024[_0x2f812f(0xd9,']t(n')](0x1)[_0x2f812f(0x1ce,'l711')](_0x189687=>({'title':_0x189687[_0x26a610(0x25c)],'data':_0x189687[_0x26a610(0x170)][_0x2f812f(0x105,'XpN)')](_0x54ae5e=>({'id':_0x54ae5e[_0x2f812f(0x1e9,'W7Xs')],'title':_0x54ae5e[_0x26a610(0x1cc)]}))})),_0x390c21=[];for(let _0x978804 of _0x5f0398){_0x978804[_0x26a610(0x289)][_0x2f812f(0x2a4,'0%1E')]&&_0x390c21[_0x2f812f(0x251,'oJ@G')](_0x978804[_0x26a610(0x289)][0x0]);}const _0x5621bb={};return _0x5621bb[_0x2f812f(0x23d,'sC[3')]=_0x390c21,_0x5621bb[_0x2f812f(0x2b4,'Zgtp')]=_0x5f0398,_0x5621bb;}async function getRecommendSheetsByTag(_0x3d9aec,_0x175f4c){const _0x26e0aa=_0x506d53,_0x2eb7c7=_0x10913d,_0x2b5657={};_0x2b5657[_0x2eb7c7(0x148)]=function(_0x55d331,_0x59d19a){return _0x55d331!==_0x59d19a;},_0x2b5657[_0x26e0aa(0x104,'9J$t')]=_0x2eb7c7(0x257),_0x2b5657[_0x26e0aa(0x25b,'9J$t')]=_0x2eb7c7(0x121),_0x2b5657[_0x26e0aa(0x1c4,'l711')]=function(_0x5ce0fb,_0x188a81){return _0x5ce0fb!==_0x188a81;},_0x2b5657[_0x26e0aa(0x27b,'l711')]=function(_0xb59718,_0x378389){return _0xb59718===_0x378389;},_0x2b5657[_0x26e0aa(0x1ef,'B[wV')]=_0x2eb7c7(0x2ee),_0x2b5657[_0x2eb7c7(0x22b)]=_0x26e0aa(0xd3,'S&PZ'),_0x2b5657[_0x26e0aa(0x2fa,'oJ@G')]=_0x2eb7c7(0x2fd),_0x2b5657[_0x2eb7c7(0x141)]=_0x2eb7c7(0x12b),_0x2b5657[_0x26e0aa(0x1e7,'BTUm')]=_0x26e0aa(0x1cd,']t(n'),_0x2b5657[_0x2eb7c7(0x216)]=function(_0xe8a88b,_0x2d2356){return _0xe8a88b*_0x2d2356;},_0x2b5657[_0x2eb7c7(0x24b)]=function(_0x4d717b,_0x39d52e){return _0x4d717b-_0x39d52e;},_0x2b5657[_0x26e0aa(0x2c7,'oCNp')]=function(_0x2b0f5b,_0x27ec3b){return _0x2b0f5b-_0x27ec3b;},_0x2b5657[_0x2eb7c7(0xf4)]=function(_0x4dcd46,_0x531eaf){return _0x4dcd46*_0x531eaf;},_0x2b5657[_0x2eb7c7(0x168)]=function(_0x175c12,_0x1c3e3d){return _0x175c12<=_0x1c3e3d;},_0x2b5657[_0x2eb7c7(0x2d2)]=function(_0x4b1412,_0x4b1ed7){return _0x4b1412*_0x4b1ed7;};const _0x2f7e46=_0x2b5657,_0x49c83b=0x14,_0x361e86=(await axios_1[_0x2eb7c7(0x2f1)][_0x26e0aa(0x1d9,'DGqN')](_0x2f7e46[_0x2eb7c7(0xec)],{'headers':{'referer':_0x2f7e46[_0x26e0aa(0x12d,'aMqQ')]},'params':{'inCharset':_0x2f7e46[_0x26e0aa(0x174,'hCGH')],'outCharset':_0x2f7e46[_0x26e0aa(0x1cb,'XTbB')],'sortId':0x5,'categoryId':(_0x2f7e46[_0x26e0aa(0xf7,'OCg1')](_0x3d9aec,null)||_0x2f7e46[_0x2eb7c7(0x183)](_0x3d9aec,void 0x0)?void 0x0:_0x3d9aec['id'])||_0x2f7e46[_0x26e0aa(0x10e,'YOa2')],'sin':_0x2f7e46[_0x2eb7c7(0x216)](_0x49c83b,_0x2f7e46[_0x2eb7c7(0x24b)](_0x175f4c,0x1)),'ein':_0x2f7e46[_0x2eb7c7(0x2cd)](_0x2f7e46[_0x2eb7c7(0xf4)](_0x175f4c,_0x49c83b),0x1)}}))[_0x26e0aa(0x1f4,'XKz8')],_0x580b88=JSON[_0x2eb7c7(0xdf)](_0x361e86[_0x26e0aa(0xe2,'z1fR')](/callback\(|MusicJsonCallback\(|jsonCallback\(|\)$/g,''))[_0x2eb7c7(0x289)],_0xbfa9fa=_0x2f7e46[_0x26e0aa(0x2d1,'sG%E')](_0x580b88[_0x2eb7c7(0x22e)],_0x2f7e46[_0x2eb7c7(0x2d2)](_0x175f4c,_0x49c83b)),_0x401b60=_0x580b88[_0x26e0aa(0xd2,'([ts')][_0x26e0aa(0x130,'sG%E')](_0x2f8b50=>{const _0x3a9887=_0x2eb7c7,_0x15a19b=_0x26e0aa;if(_0x2f7e46[_0x15a19b(0x19b,'OCg1')](_0x2f7e46[_0x3a9887(0x2b5)],_0x2f7e46[_0x3a9887(0x226)])){var _0x5145c1,_0x1a05fb;return{'id':_0x2f8b50[_0x15a19b(0x164,'DGqN')],'createTime':_0x2f8b50[_0x15a19b(0x21b,'oJ@G')],'title':_0x2f8b50[_0x3a9887(0x239)],'artwork':_0x2f8b50[_0x15a19b(0x266,'BTUm')],'description':_0x2f8b50[_0x15a19b(0x110,'xzW0')],'playCount':_0x2f8b50[_0x15a19b(0x10d,'0%1E')],'artist':_0x2f7e46[_0x15a19b(0x29c,'DSTm')](_0x1a05fb=_0x2f7e46[_0x3a9887(0x183)](_0x5145c1=_0x2f8b50[_0x15a19b(0x18b,'XpN)')],null)||_0x2f7e46[_0x3a9887(0x183)](_0x5145c1,void 0x0)?void 0x0:_0x5145c1[_0x3a9887(0x295)],null)&&_0x2f7e46[_0x3a9887(0x148)](_0x1a05fb,void 0x0)?_0x1a05fb:''};}else return;}),_0x2d04dd={};return _0x2d04dd[_0x26e0aa(0x111,'hCGH')]=_0xbfa9fa,_0x2d04dd[_0x2eb7c7(0x289)]=_0x401b60,_0x2d04dd;}async function getMusicSheetInfo(_0x4be33b,_0x4a54e7){const _0x32026d=_0x506d53,_0x57421d={'KXYbV':function(_0x129e26,_0x59496e){return _0x129e26(_0x59496e);}},_0x3e3c4f=await _0x57421d[_0x32026d(0x1f9,'U7$d')](importMusicSheet,_0x4be33b['id']),_0x3743da={};return _0x3743da[_0x32026d(0x1f5,'sC[3')]=!![],_0x3743da[_0x32026d(0x2a6,'IWyc')]=_0x3e3c4f,_0x3743da;}const _0x107183={};_0x107183[_0x506d53(0x191,'XTbB')]=_0x506d53(0x118,'bdt7'),_0x107183[_0x10913d(0x2db)]=_0x10913d(0x13a),_0x107183[_0x10913d(0x1eb)]=_0x10913d(0x13a),_0x107183[_0x10913d(0x267)]=_0x10913d(0x305);const qualityLevels=_0x107183;async function getMediaSource(_0x4fa79c,_0x3e6796){const _0x2f1c90=_0x506d53,_0x265bb1=_0x10913d,_0x1ce0d4=(await axios_1[_0x265bb1(0x2f1)][_0x265bb1(0x2cb)](_0x2f1c90(0x2e5,'Q92i')+_0x4fa79c[_0x265bb1(0x1f2)]+_0x2f1c90(0x21a,'YOa2')+qualityLevels[_0x3e6796]))[_0x2f1c90(0x2cc,'b)^D')],_0x2ef808={};return _0x2ef808[_0x2f1c90(0x15d,'YOa2')]=_0x1ce0d4[_0x265bb1(0x289)][_0x2f1c90(0x1a6,'W7Xs')],_0x2ef808;}const _0x324b6f={};_0x324b6f[_0x10913d(0x199)]=[_0x10913d(0x218),_0x506d53(0x16f,'RFA6'),_0x506d53(0x234,'Q92i')],module[_0x10913d(0x17e)]={'platform':_0x506d53(0x292,'W7Xs'),'author':_0x10913d(0x1bf),'version':_0x506d53(0x1fa,'XTbB'),'srcUrl':_0x506d53(0x1b6,'DSTm'),'cacheControl':_0x506d53(0x13e,'RFA6'),'hints':_0x324b6f,'primaryKey':['id',_0x10913d(0x1f2)],'supportedSearchType':[_0x10913d(0x245),_0x506d53(0x2f8,'CMC9'),_0x506d53(0x287,'([ts'),_0x506d53(0x206,'U7$d'),_0x506d53(0x29e,'IWyc')],async 'search'(_0x25d734,_0x4172d9,_0x670f7f){const _0x4afe92=_0x506d53,_0x3e7f37=_0x10913d,_0x43c152={'MmsFd':function(_0x5058f2,_0x1ec2b6){return _0x5058f2(_0x1ec2b6);},'iIBfY':function(_0x2dcf95,_0x2435b8){return _0x2dcf95===_0x2435b8;},'StGmS':_0x3e7f37(0x245),'BKpKx':function(_0x4c8aac,_0x508460,_0x3828dc){return _0x4c8aac(_0x508460,_0x3828dc);},'xdClf':_0x4afe92(0x220,'XpN)'),'cCNvK':function(_0x1c3b56,_0x2b11d8){return _0x1c3b56!==_0x2b11d8;},'eSISy':_0x3e7f37(0x10f),'KWnnv':_0x3e7f37(0x21f),'Ytzji':_0x4afe92(0x26f,'Ulzz'),'oEyHk':_0x4afe92(0x106,'DToU'),'kOiGC':_0x3e7f37(0x1d4)};if(_0x43c152[_0x3e7f37(0x24a)](_0x670f7f,_0x43c152[_0x4afe92(0x200,']t(n')]))return await _0x43c152[_0x3e7f37(0x2f6)](searchMusic,_0x25d734,_0x4172d9);if(_0x43c152[_0x4afe92(0x14d,'z1fR')](_0x670f7f,_0x43c152[_0x4afe92(0x10a,'hCGH')])){if(_0x43c152[_0x4afe92(0x2e0,'B[wV')](_0x43c152[_0x3e7f37(0x14a)],_0x43c152[_0x3e7f37(0x281)]))return await _0x43c152[_0x3e7f37(0x2f6)](searchAlbum,_0x25d734,_0x4172d9);else{const _0x5c31b7=_0x2a7f84[_0x3e7f37(0x208)];return xzIwVf[_0x4afe92(0xfb,'hCGH')](_0x4bc5c4,_0x5c31b7);}}if(_0x43c152[_0x3e7f37(0x24a)](_0x670f7f,_0x43c152[_0x3e7f37(0x2ad)]))return await _0x43c152[_0x4afe92(0x28b,'7DaZ')](searchArtist,_0x25d734,_0x4172d9);if(_0x43c152[_0x3e7f37(0x24a)](_0x670f7f,_0x43c152[_0x3e7f37(0x19e)]))return await _0x43c152[_0x4afe92(0x145,'1uZ^')](searchMusicSheet,_0x25d734,_0x4172d9);if(_0x43c152[_0x4afe92(0x1db,'sG%E')](_0x670f7f,_0x43c152[_0x4afe92(0x2d8,'U7$d')]))return await _0x43c152[_0x3e7f37(0x2f6)](searchLyric,_0x25d734,_0x4172d9);},'getMediaSource':getMediaSource,'getLyric':getLyric,'getAlbumInfo':getAlbumInfo,'getArtistWorks':getArtistWorks,'importMusicSheet':importMusicSheet,'getTopLists':getTopLists,'getTopListDetail':getTopListDetail,'getRecommendSheetTags':getRecommendSheetTags,'getRecommendSheetsByTag':getRecommendSheetsByTag,'getMusicSheetInfo':getMusicSheetInfo};
;
  return module.exports;
})();

var __EX2_YLWY = (function(){
  var module = { exports: {} };
  var exports = module.exports;
/**
 * @name 长青SVIP音源
 * @description 音源更新，关注微信公众号: 元力菌
 * @version 1.2.0
 * @author 微信公众号: 元力菌
 * @mail 微信公众号: 元力菌
 * @homepage 微信公众号: 元力菌
 * @update_url https://
 */
'use strict';const _0x2e0d24=_0x359d,_0x587634=_0x2ea2;(function(_0x194548,_0x159d84){const _0x23803a=_0x359d,_0x579ecf=_0x2ea2,_0x276714=_0x194548();while(!![]){try{const _0x362d47=-parseInt(_0x579ecf(0x2b5))/0x1+parseInt(_0x579ecf(0x10f))/0x2+-parseInt(_0x23803a(0x113,'%I9I'))/0x3+parseInt(_0x579ecf(0x1be))/0x4+parseInt(_0x23803a(0x349,'Kz7a'))/0x5+-parseInt(_0x23803a(0x26c,'*zgO'))/0x6+parseInt(_0x23803a(0x1c2,'Dhc7'))/0x7*(parseInt(_0x23803a(0xde,'qC4@'))/0x8);if(_0x362d47===_0x159d84)break;else _0x276714['push'](_0x276714['shift']());}catch(_0x3d77f9){_0x276714['push'](_0x276714['shift']());}}}(_0x2b86,0xd3d63));function _0x2b86(){const _0x336be6=['sJ/dKHFcU8owga','hqxcGNBdRa','W7zpWONdTqe','WOtcIbe6','zNtdNNNdNei+W5nt','efhdOLBdL8oSW58WW6zCW5qGWRffra','WRpcMudcTSkwmW','WQVcJvpcQdBdUq','WOddPSoAjZibWPFdUX8','WPRcLbG2lq','W6KjF8olxa','Du9pDw8','DgfNtMfTzq','mdeWmdaX','FfzWvtum','Aw1NmxyXvxjS','W75HcNJdHa','WQxdMSkZW6OhvX9lW6OgxmkTW5nYzJGlW7DLWRW8WQhdPvPfWRvzWOBdO8oOWPFcMc5ScfuDWOpcVe3cSmoOESowW6JcJmo0W5hcVmo9kYFcV8kpe0eUWOZdQCoNW4FcKKZdHmkgks/cNmkIn8kjWOfaWOddQ17cTCkuWQWdDuKltSkvW5ldGCo+W5tdO2hcP0v8faHwkuGhWPjYWRSPW73cICoVnJH7BCo9jJ3cKa','W6tcGmkojCoh','AxL0r0S','W4pcMmk3vmkN','vwPqDxG','W5RdPCoAW7S','ELi8bmoW','vN0m','qMzvzei','lMPWzZ9WyxjHBt04mdb5odaW','C2vJlwzLDgnOlxnPDgu','aWhdHwtcUG','s25jAMC','qNDrt3i','ufjcC3a','Ahr0CdOVl211C2LJlJe2mY5JB20VyxbPl3nVBMCVzgv0ywLS','CMzivfm','W6f/WO3dICoD','C2vJlwzLDgnOlwrLC3q','W4tdQCouW7BcLCkH','y2HHCKnVzgvbDa','rg7dHgxdLL4JWOP+ySkcWRW','W6tcMCkJESkd','ubCrWO3cKq','Bw9Yzq','DxnLCI1Hz2vUDa','shfuEgi','zM9YrwfJAa','W5aIiav9','WR7cQsG3aG','y0DNwsi','W5NcKCkpiCoHW4a','WO7dV8kCW4eX','DgL0Bgu','vNDOzhu','vqqLW54','WQjYamkv','iSofDCkZhZ3cHH7cQa','W7lcGCkhrSkG','lM4TBwLUzwXZDa','W5LXWPVdS8ot','waO6W4G','W4aQlqnR','ywnJzxb0lwXHBMD1ywDL','Eebbtba','BeX5rhK','mty0mtCWDe93te5q','BM8TC3rVCMu','W7PrWQNdV8o9neb8WPKHlSk5agWxWOBdSu8vWOVdUMRcQMCfkSkOBbyFWO5AwSk+C8kfESkZuGGoW47dL8osW5q8dxVdHSk0jCkeFwtdS8kLumknWPVdJ2lcMa','wwXpu3C','qutcHSoRCG','AwTSC2q','e8o8mNKa','WO0XnCkBla','W5b7WOxdOGzxW5u','W6tcI8k6eSoP','mdeWmJaZmdqWnta2mdCWoa','W5ZcOCklxa','r0PVv3e','W55lWORdLa','zSoUW6TLWQGJ','cCovdfqY','W6BdQ8opW5BcLq','W6zdptBcVSkjW7FdIYBcHSk7WPPKFKe9j8ouiSo1a2JdUCk5r8oWccewWQCJvmkZevVcGmoru8ksWPj1gmk4we9ABq','qhLwudu','WO7cHglcPCkD','aqhdQflcLW','W7XsoJpcOCoh','W6D8bGZcJa','v23cRSog','DxnLCKLK','s2HpDw8','ze5kzhO','wevJs0i','zSo1W7HXWRyJFmo9f3e','EKXhuKu','rq3cUSoW','sSklu8oa','shPkqLC','ENDSzwq','ueXNtMe','dSo6WRpcNq','y8oZreC','vgrqAu8','hZtcJa/dRCkdxc1ZDYVdQmkuAW','Ahr0Chm6lY9TDxnPyY4XnJmUy29Tl3DLyxbPl3bSyxLSAxn0l2XPC3q','W5NdPCodW4VcImkP','qxHmA1y','WOD0aSknl05REIBdM2pdGa','ywnJzxb0','u2LhAxi','dmoqWQpcHGK','WOtcMfpcQdJdOqVcOSkB','rxbmBfO','t3ddVMNdKq','zgnYz3i','W7zgWRNdSSo7hK5NWOq','CCkgqeSEkmkZzh8','DsGBWPJcTq','WPi+fG','WRfdoCkwoa','F8olW69XWOC','W5f6WPKpya','WQZcNum','BMOgiv/dUq','y3nYzL90B2TLBG','WRNcR2ldGCo0WPCHi8kKWPpdH8kmDK4','W7tcQmk3vSkN','zfHnC3q','WQRcMhVcGCky','CgXHEwXPC3rZ','WO4We8kQvW','yxj0Axn0q291BNq','eqNdQf8','CgXHEunVDw50','hfpdSq','zMLUza','WRlcLfBcPSko','y1iPjCoI','x2aBifBdO8kqWQpdO8kRW5FcLG','v8kru8oDmGX1zmobcHtdTue','WODZd8kSkq','q0jd','W54LW7ne','W5xcVCkqvmk6WPhdTa15yq','reLquKS','DY/dHhddNLu','C29Uz3m','WR3dNYRdMZa','WPhcJqqWpa','nColB8k1','Bufdrve','dZ7cGuhdQSks','WP8HeCk1w8k3WOtdNSkzqCkAWRBdIwO6gCkiq8kZtmotuKqLs8kNir9TW5ddIWr6','qu83emoG','nSoVWORcQYC','BMLJA25HBwu','yvvbreO','W5K+W6HcaZvqW7e','W5rphalcLW','WQ/cNv7cPG','zwT2vee','BwfW','WP/cUsmUiq','W4BdVSonW63cQG','W7BdUmosW7/cMCkUbSkQW5O','CMf3thjJ','qfZdUSk8lSoBAghcMCoardjeWO3cPKq','nSopBW','WPyQl8kmlhFdVv3cS8oWe0u/vNOWWPZcV0rpWR/cJMRdIG','W5VcMCkcemo8W4e','WQrqWRNdQCo+dvn7WPSUk8oO','zMLSBa','WQO8xd3cMmkKc03dH2dcSa1z','D1LguLK','x1HHtbW','W5qTxCoCBf8taCoqWQhdGZTdW5pcJCoGAHHohYpcU1FdRMxcS8o6DhWDcCkaW74woHWf','WQNcIMNcNqG','uG4XW4ZdRH0P','fh7dOCkx','W4uJBSoEFa','WO1ZlCkWpa','FK5Vwq','B8ktqG','eCoYWRFcKrC','W70blH9Q','CgLUBMvK','BhjJ','C3bSAxq','W5lcR8kwuW','zxHOAwDO','C3rYAw5NAwz5','WO4KeSkX','fmoYk2GYW6TCiZH4W5PMF8oIz8k7W5JcNaddGGxdSrLUfrexW40cW7xdTXWmWQaYx8oAiSocvCkPWQPLCgy8o8o8','W79sWR7dUG','WQD0gSkCogLYma','W7VcOCkyw8kjWONdUKKPiCkmWOtdIbPharRcGa9kiWtcN08vmghcRYZcMmk1WRZdUKDtW5STESoshmoBAmkfl0ZdHsWpqCoxW45MW7mtW7LKrwxdJ8kIhfhdUmkhhZxcKu/dIIFcVmoSpSkJW7NcV8ocWQj5vHOCd1DbWQP6gmkpWPHstCkXW4TjkSksW4T9W7KXoMhcSMvUp8knoSoLk8kth8o2gW','shpdG3BdML4','F0WRbmoMdmoDW4xdTumDW75otSkgAmoIWQtdVuDqWRmQbmoPW4z4amoheHVcIevjWONdICoWWO3cVMrdbIpdPYWBt8k3','5B6U5l+H5ywS5lYx5y+3oUwfG+wkM+IpJa','WRjGW5PjW6W','W6qjW4XgaG','CMfUzg9T','AuTpsKe','y29WExjPz2H0swq','rNLWswq','D8kXEgWE','WQy8DxzrWRG','vK1rqxC','ywzcqNu','WQyTyNPsWRG','WRlcIehcQSkuidPdW6C','agRdPSkE','fNpdUSkzcq','ffxdPmkJW4ZdKJlcNI/dSmoyW5W','W4ZdLSolW7NcSq','yxnZAwDU','Dvntthm','BKvXrwO','ACoVW6D+WP0','mSofACkN','wWON','vgVdNgBdGG','uYi9W7FdVG','WO5XW6mMWRK','W57cUSkwqSkwW5/cTeLVz8oDW5BcHwnkgH/cGqaxyctdPbPwBgddQg7cLW','zgf0yq','WQVdRZZdHcy','zw1WDhK','ACoZxum','Ahr0Chm6lY9TDxnPyY4XnJmUy29TlW','BuT5wu8','yxj0D29YAW','zSkQF1ee','zgDYC0K','C0jmuLa','swdcOSoAvLtdNuW','xH8JW53dQeTYuuBcRMhdUZNcSmowW7iAWQxdPgFdTg3cLmk8as/cNhxdGW','WOVcTHVdUSoy','zgvMAw5LuhjVCgvYDhK','vJalWPVcK8kWgSoH','Cg1Hsg0','umklsCoA','WR3dGCkVWRS','W7rbWQpdVmoXpa','fSk+W6HyWOy','WQnEWRVdL8ocf1i','AuXoz3i','rGi0W7JdQr0','zfLIs0e','WOTYW4DnW60','BhrSt1m','Bxf4BNi','jMXLDMvSpq','WQlcTtVdQ8ojW48O','Dw5PEa','CMvZB3vYy2vjza','CgjMwNe','yxv0Ag9YAxr5','W7XsWQ3dRqzbr3iW','B09dDgu','WQdcJKFcQSkjmW','rWmrW4hdRG','zSktrKnDpCk/CsVcICkl','BhLYAwm','xCkbva','W5RdUCoqW7VcIa','zLpcPSoqD1ldIK0PzG','BMfTzq','W5yUjWzTDeDyg0tdMrS','FCo+sfSjoW7cNG','y3jLyxrVCG','s2joEfm','W7q1W5HZba','DwtdMwtdN0q','eLpdTvBdGmo3WOa1W6jb','Ch7dItZdGG','q27dI2xdUa','W4KQja','W5HQWP/dImo8','uNjdvfK','eCoZlheIW79coMyJW4PGCq','W4W2wSoy','gCoeACkAcW','uNPjzvu','uKr1uMq','rGOLW4ZdTGi','y292zxjjBwDvCMW','zwP0rvm','WO9kW4WmWPy','W6BcVmkOamoF','WOOXcmkilstcVbu','WPrUW7znW48','yxbWBgLJyxrPB24VEc13D3CTzM9YBs11CMXLBMnVzgvK','tHhcP8o9WP/dJeFdJf3cISo/W6nz','mtq0mZK3nezguxPjyq','W7qQxmojEHe','WQ4AlCkrgW','odu2oty3ngfMtKvTDG','omkJhrjuyKZcQCkDFHmcqG','FqmyW5JdTa','mSoUfMio','y29Uy2f0','W59CWQVdR8ot','dt3cJvFdPG','Dg9tDhjPBMC','zw5J','uMrLzMq','zSktrKm','AgvHzgvYCW','WOddGCk9W7myavflWRjDh8oKWPGlpMbCWRzXWQbX','wvLzws1nts1era','W4lcP8kwxSka','W71hjs/cUq','WRKBdSkoqW','mteZntq1odflALbqz0m','ChvZAa','iCk6W4hdRCoZ','CmkxqvCCoW','ehbs','C2XPy2u','WRruW4eMWP3cJXZcTSoKW77cGIDSw1mEW7uMecngW4jGtW','uGOJW4W','WQ7cJsqmoq','A8kUDSoCmW','F2afluhdPmkdW6BdG8kBW4m','WOBdOwddSd/cNCocq8kJWR3dOqdcLue','Bw9Kug93','vgTgAge','CgPsrxG','WO3dOqVdNWq','W5TgWPZdGmkd','oCkjpqriWP8','xJOEWONcISk5hq','Ahr0Chm6lY9TDxnPyY4XnJmUy29Tl2rPC2nVDMvYl3rVCgXPC3q','vwivm8o5','q1jfD3q','B0XJDxa','zCoMxviwAfldHCkQireFwmozWQHKW6ldRKBdU8o3W57cVIe','og1XtfPfDq','zurMt2u','sK/dRI7dPW','AvPlwgW','B2OwEvxdQmkqW63dN8o/W5tcMM8p','sfP0sNK','WPO/l8kD','wuP6DNi','gb3dR1FcKq','WOG3aSkMfW','fmo6WQNcHW','o8ofCSk6','CwHgBhu','W5X/WPddPW','WORdS8oXbs0','dSkbW4rwWQLvlIbrzbtcPCoVW4ZdMCkUWO8eaSoEW4hdUNddKZOGu8ojlCkAWQi9W7X1gcjHzfRcTCkvzLJdHW5QW7mOWQq2omkPWPxcVxPtWRpdLSo3W7JdHKxdLMtdJJBdIJjCD2xcL39wWR0HWQOEAxddLNldUCkBemolW7hcG8oBW7xcMdtdOSoYeSoLW7vPW5uQtN4lq8koWOebWP4tWPSpq8kvgLW','rGRcT8ohWPNcGt3cNXC','sM9QCu8','aCkiW5vDWRe','CgfYC2u','t0reDeW','Ahr0Chm6lY9TDxnPyY4XnJmUy29Tl3DLyxbPl2fYDgLZDc9HBgj1BxmV','yKOZ','Ahr0Chm6lY95lM11C2LJlJe2mY5JB20V','WONdMCkRW7ygAbCEWRO','zgvMyxvSDa','z2v0','vxrMoa','zw50CMLLCW','ze5Zywy','W5zlkLZdMa','W4P3WQuU','WQmIy31t','W4WUnq19DfC','6BM86k+V5QYy5yY85PE45Rot5A+y5ywy772d5yw15Psz5BQe5lQr5lUE56Mx55Q45Q+t5y6C5Ask5yU+6l6t5y6i5yse5A+U5yEX5PAH5Q6Q5y2p5yYM5y6g','tCkOBtzX','uWu0','Ahr0Chm6lY9TDxnPyY4XnJmUy29T','C3vI','tCo3W55VWOS','a2VdP8kFfCorn1BcMq','WPFdS8oClW','uSooW5bLWP0','zgvZy3jPChrPB24','WRv7W594W5m','Ahr0Chm6lY9TDxnPyY4XnJmUy29Tl3nLyxjJAc8','uJdcUCoaWPS','sxndvhe','zf08wCoZu8kgWONdSbSDW75zbq','WRDVhSkqjeD2mqS','WR7cNNBcRtm','zv0Vgmo0vCkx','W7D5hh3dMSkUfshdPgtcRaXtW4i2W6xcUmkxWRTEW4T0WRiUW4BcI2vYt8k/rCkTW4mHWRSAnt8','tu5sywC','pNBdHuFdQW','FxWgpvtdOW','sLj1uMO','W4P5WRe','WQ7cNK0','WQ4QCG','Ahr0Chm6lY9TDxnPyY4XnJmUy29Tl3DLyxbPl3bSyxLSAxn0l2nHDgfSB2D1zq','AfHiCw8','EvKYeq','kI8Q','C29Uz0nVDw50','W43cV3NcGKBcGComzmoVWOdcKMa','a3BdR8kt','WOFdT8kWW407','y2f0zwDVCNK','qvDAu0i','wdyFW4xcLSk7hCo3wNb0','zMpdIxxdLLyWW49dCCkzWRvyW7uqWRGhDmkZWRhdM8oAWQxdJCoxW4tdNNZdLdpdGSkdEmoNWPOOWOrAF8ovg8oVD8oEAmkhW5VcMmk2F3KhWQ7cOMJcNCk9pd7dVWZdRa','q29UDgvUDc1uExbL','zKHXtM8','W75bWRJdTmoQ','v3rSvem','r25UEuy','q01xqMq','i8klpXLZ','fSkDW5TnW6H4kgOkpG','WQPXW594W5r6','WPO7pCkDkIhcPG','j8kyoWvjWPWgdce','DxjS','W4JdUCouW7BcLCk3jSk6W5a','q2ftExa','tw96AwXSys81lJaGkfDPBMrVD3mGtLqGmtaUmdSGv2LUnJq7ihG2ncKGqxbWBgvxzwjlAxqVntm3lJm2icHlsfrntcWGBgLRzsbhzwnRBYKGq2HYB21LlZeWoc4WlJaUmcbtywzHCMKVntm3lJm2ievKzY8XmdGUmc4XndyYlJu0','gKJdLgpdOG','cCo1oMPSWRauAtT5','tw96AwXSys81lJaGkfDPBMrVD3mGtLqGmtaUmdSGv2LUnJq7ihG2ncKGqxbWBgvxzwjlAxqVntm3lJm2icHlsfrntcWGBgLRzsbhzwnRBYKGq2HYB21LlZG0lJaUnde0nY4XmZuGu2fMyxjPlZuZnY4ZnG','txLisfy','BrtcN8oGWPK','C2fTzs1VCMLNAw4','W78jyCobAa','zw5Ju2vJs2v5','WRtdSWFdSsy','ywXIDw1dB3vUDa','CgXHEwXPC3rdB3vUDa','sJmzWPhcVmk6hmo8sq','W7ZdV8ofW6ZdL8kekmkRW4FcQG','ywXIDw1Z','menVsLvTnLf5DZHxogP1za','WOFdT8oqoG','ld8qzfhcUmouWRFdKCoKWPxdHIioW6buW7TSrWtcKCkLCH1xW7GJW5NdSmkNWQK/W4FdMmkJaSotlelcIx4LiCoUWRKYW5RdPSkWW4hdISohWOyeW7/dHColzCkWWOeFl8k7Ce7cM8o0WPH0m8k1WQ/dPLtcGMjjw8oMW5/cTCodW4KRymkratRdU8osWQVcR2FcU8orW6FdHxtcTLpdTtr1uvbyF8o3d24WtcZcQmktE2RcOmkTWQVcQmo4cmowAwzeWOtcI23dLCkbW4jmrY5eWPRdLCk1W7NdQhNcKshdVbtcOcSRW4GUnmopW4tcPmklp8kFAXmCpCoOjMWSqSk4CxLsWPD3sXegW5ddTw92W6uoDCo/jSkChmkYWPivdmkVb8oqnmo6dfLyW5JcImkWqCk9WPtcOmkRW7JcLmomWPhcKNfnWR/cNmkcW4rDsezCW5m3y8ojyItcLZ3cUXFdSvNdMCosW7NcGqldJ1y9WRJcLG5VWPtcJ8oJo8krtSo9bCkWwwu','CgLJvxjS','EwD2ue0','s2rLsKG','W6Lspq','zM9YBwf0','B3jPz2LU','auFdSLS','W5qTxCoCBf8taCkiW7ZcG28cWPVcH8oWE1Lrd37cPf3cShVdVmk8o3eEdCkaW74kDqyFWQDgC8kkW44GbCoICSkQnSorsmkbaSo7WQ7cIfbJWRyNW5m','W4K2smoJDW','BCojDHm','Ahr0Chm6lY9ZAgfYzs5KDwfUEc5JBI91CMWVD3KV','WQlcTNVcUSkm','bGFdSLNcGq','CMv2zxjZzq','AM9PBG','lZeYogS','rLzvyxO','Ahr0Chm6lY9TDxnPyY4XnJmUy29Tl2fWAs9ZB25Nl2rLDgfPBc8/AwrZpvS','WRHfW4y1WPZdNepdRCo0WR/cGq','re9LDeu','WP3dUZNdMGldHq','Bwf0y2G','DeT3Dq4','W4aFW4nqpW','y29UDgvUDc10ExbL','eL3dR1ddHSoS','WQf9W6DxW4e','nJC0ote1nLPpy3nstq','r3bjA1C','BgvUz3rO','cmoakvmg','WPv6z1WSmXWmbfFdUs7dTSk3','qwPpr20','AxDxtgi','WRJcLhJcK8k8','Bg9ZC2XLC3m','tNblDgu','C2L6zq','WRBcJve','svH2uMm','W751awldMG','bmozFSkMCrpcLbxcSJ0','W5VcOCkgySkkWPi','y2HHCKf0','ra4KW5JdTWu','5ywd5yQBv1K','DM/dPd7dLLC','txDmsLa','nZeWnZaWrgrbverq','yxr0CG','W7bsWQRdRaODhZb6WOdcO8o8ba','DgpcUCokvLhdJXDWlCkZox81eCkDvYhcPMLjW5y8EfO+x8kjg1RdVbvQW6/cJmoWC8kHemo0W4ddL8kZe8oRW7pdJCksW6TohmofWQT+a8kJW48SW7VcTCo8WQFcKdPUpCkEvW7cN0ZdLCktmNbSbZFcS1WbWPJdOYtdSWxcNCk4lmoue3Puu0qoW4vJWQm5vNX8fSomWQCWWRGRW4XUhq3dTmoZ','ct/cJfddSSkwxa','W5LFWRFdPSku','oSoAWQxcNtu','WRtcI1BcStW','EfHYzva','ywXIDw0','dCkCW4FdOSoY','W75+g2tdJSo6','CMvZDwX0','WPldOc7dMb/dKmovtG','WPlcMrSWpmoyWOK','uMvMzxjLCG','WQ9fW5z7WOJdKeFdUSo1W73cGJ17vW','W5jpWP/dKCklW4ZcVq','y3vju3O','oSk5psjx','DM54ALa','WQX+dCkDl1jS','wLrmCuG','tfrjuK8','W49zWPVdH8odW5/cQCoWW4ZcPa','W61FkdtcJSoCWRZcGq7cNa','W78PW69egHLg','txrPB0C','WRmXiCkvmYhcS13dV8oWtHbKAhbWW4NdPGasW7ZcR1pdHtPlW5JcSSkuW47cUCoEWQZcIJddVmkAWRPDz8kfrmoRWRvYWRVdMcxdU8oRpLVcHSoorSoGWRNdQa5TdaadW5RcT2iHecTTm8onWR0mW6FdKJdcNmoAWQxdMSkTcSoIWPpdRmkWsSotWRdcNSoXtXbNWQlcPmkPsCkfgHqDiNVcP8kvWRhcL8oHWPnBexpdHq','pmkyprXuW4fartucW43dVCojnKqrW7FdGmklmmoH','D0TIDha','kmocumkegG','WRlcKfRcOmkF','y29YCW','WOPEomkZbG','Dgv4Da','W4JcImkCgmo6W48nfqH1naRcNJJcPCk/E3CVjCkrWP4BWOO+nSotW4NdOSoPW5jSrq','C8ojschdQW','oCoEB8kKl2JdNf/cPwFdIG7dM31mWP/dUhxcOSoODchdImoo','zxvkrhm','uSkaAKmQ','W5mAqSoCxG','W69Ig3K','udarWOy','ExPhCMm','C3rHBMrHCMq','W43cMCkyfq','W4b8WQKbEG','Cc5ZlwzJna','W7jXWQNdLdW','gSo0WRtcIa','p8o/B8kAla','ChvIBgLZAfrPBwu','y0rzzgC','W5pcKmobn8oDWOawcvPRzXxdIcW','W5FcVSksxSkmWOBdUHj1ymosWOVcMgbzgaNdGH5wCsFdPHPwBcRdSxtdL8kgWRddSa','W5DBWOBdM8kC','t3jPz2LU','emo0WQ3cJa','zJ0dW4hdUa','t1fMt1u','tw1dD2e','WRlcMvddRSkCiIDgW7yFW5ZcGg0c','uSkqvmoeiHHRFCkFuqtdS09llgpcQG19WQ3cNSoRWPBdImkvB2FcJ8oJxCokjmoRWR5pWQpcHqu','W5fZWOm','Ag90','f8o8dg4x','W4H0WR3dQrO','gmkJW5ldT8oD','g8oIWRlcVIe','572r5PIt5lQr77YAqvbq54k55yE75yIg5lQR77Ym54s25zco5Asn5yI26zo+5O6L','W7LTdIFcIa','W5JcR8kpvW','s2jZzeG','W61FicRcQCobWR3cIG','DvzyreC','WOBdLmkKW6y','Bwv0Ag9K','uWJcTCoTWPdcIWxcJH0','CgPzB3K','BCkcwMWj','WQdcN1dcPSkkmW','WRbPdCkAiwL7ja','W4tdRCoq','WPS8eCkTsW','xwJcTSoQyG','WRtdO8ojaXC','lSkBW41wWQy','wtawWPZcMSk7hCk/swX2W4m','z2r3wvu','xSkfvmov','smk6wgef','zMldIxtdG0r6W4TlDCkvWQXuW7WA','qM1JuLG','shDMuw4','Dg9bCNjHEq','DMfSDwu','W6zIdeBdQG','sdOlWP3cK8kH','WQOVCq','vgLfuLq','A2Lzsum','servrgu','jCoyESk3nXhcNaxcSJ0','vvfIBMy','C2ddJv/dKL0Y','W6S5pq5XAa','yxj0Axn0CW','CMvMzxjLCG','zxjxzgG','WRmvemkPwa','dSo0WRlcMHu','FSoBthCR','WOW7kmkjmZK','W69SgMZdHmoN','Eeb2BZKrW7JdVG','vCo0W5j2WRm','WPX4WR0suuSaW4rqDmkGD8kb','mmknpq0','CunfrxC','WQ5qW78NWOe','EuTpzg8','WQegE37cPG','BxvZAwmUmtyZlMnVBq','W5jQWQ0','zSoiDb7dKCkUWQO','uMf2yw4','y2HPBgrYzw4','AgFdQG4','mdbLmgi1mdLMnJi1owrMody0mMrIyZm1nJyYotaXndC3zgyYmJy3n2vJmtuYyJvMzJy4ywnLnJe1yMi3yJCYnte1mMiZywiXn2e4nZzHzwe4ytvHytC2zdjLnde3nJi5zwm0zwuZndfMntyXmZvMy2nMnJK1mJGWmta0ztaZmtjLy2jKytKYntu3yZKZodCWmte0ywy2yZLKmdvJngy3zJbJmZy4nwi3ytq2yMvLmJu1otmYntC1y2nLmtbIndi0zdGXm2nMztq4nZvKm2u4mJa0n2i5n2rKzwy1mJC0mwq1ndzIoguYodLKyZy5mZvIm2vJzta0nJjKyJbHmJjIogu3','FLiQaCoS','WPZdNmk9W68o','WPRdV8oyis4sWRpdQbxdIXaiW7xdJMyA','p2nZCMzFDg9Rzw49','uKHeugu','vxnLCI1bz2vUDa','ubBcTW','Ag90qwXIDw1Z','B0nRCee','WQDPcCkypKvlpH/dHW','mgxdM2ddPq','wLDjuhC','W69VdLFdMa','hYxcJKZdR8khwIO','ANhdLtVdQG','swzLze0','bmoEFCoS','CfjireK','z3pdSWpdI0KTD8k6','WPXeW4pcGmoEWO7dVG','Cg9ZDa','y3j5ChrVlwPZ','z2Lwsge','WOaRW5lcV1usWPjQEsrAWPVcHa','W7vtWQ3dTvmCatD+WPVdRSkHxLvxW6hcUedcMmksW50NAedcRmovW785W4pcUu7dUK/dRCojW4a','A27dI3u','qSkxBSovcW','WPBdVmol','WP8Uk8kqnI7cSWBcO8kXeb80eM5PW5RcPbeoWQ7cJcRcKhKxWPpdRmomWOhcISosWQy','W5hcUCkNrmkw','z8oAqeCl','C2vJlwzLDgnOlw1Vzgu','Fq0WW6NdVa'];_0x2b86=function(){return _0x336be6;};return _0x2b86();}const _0x5bd22b={};_0x5bd22b[_0x587634(0x233)]=!![],Object[_0x587634(0xd7)](exports,_0x2e0d24(0xf3,'f&3W'),_0x5bd22b);const axios_1=require(_0x2e0d24(0x1cb,'R7qC')),CryptoJs=require(_0x587634(0x26a)),qs=require('qs'),bigInt=require(_0x2e0d24(0x181,'88Py')),dayjs=require(_0x2e0d24(0x2b1,'Dhc7')),cheerio=require(_0x2e0d24(0x250,'SsEo'));function create_key(){const _0x5365a8=_0x587634,_0x4e40d0=_0x2e0d24,_0x3b63f1={};_0x3b63f1[_0x4e40d0(0x298,'qC4@')]=_0x4e40d0(0x182,'!bZd'),_0x3b63f1[_0x5365a8(0x180)]=function(_0x128844,_0x172504){return _0x128844>_0x172504;},_0x3b63f1[_0x5365a8(0x297)]=function(_0x211b04,_0x42fcce){return _0x211b04*_0x42fcce;};const _0x1d4b84=_0x3b63f1;var _0x565b3e,_0x4d5994,_0x4dc802=_0x1d4b84[_0x5365a8(0x2d2)],_0x2cb1cc='';for(_0x565b3e=0x0;_0x1d4b84[_0x4e40d0(0x25f,'Z7bV')](0x10,_0x565b3e);_0x565b3e+=0x1)_0x4d5994=_0x1d4b84[_0x4e40d0(0x324,'xuWR')](Math[_0x5365a8(0x33d)](),_0x4dc802[_0x5365a8(0x1c0)]),_0x4d5994=Math[_0x4e40d0(0x308,'@PW6')](_0x4d5994),_0x2cb1cc+=_0x4dc802[_0x4e40d0(0x2c3,'YJ9J')](_0x4d5994);return _0x2cb1cc;}function AES(_0x1f5493,_0x3c4c42){const _0x180aef=_0x587634,_0x5e6082=_0x2e0d24,_0x232249={};_0x232249[_0x5e6082(0x228,'f&3W')]=_0x180aef(0x2bf);const _0x3310bd=_0x232249;var _0x39bc46=CryptoJs[_0x180aef(0x11a)][_0x180aef(0x156)][_0x5e6082(0x2f6,'K1oE')](_0x3c4c42),_0x3c9c79=CryptoJs[_0x5e6082(0x15f,'G]cO')][_0x5e6082(0x265,'!I^6')][_0x180aef(0x14e)](_0x3310bd[_0x5e6082(0x1b9,'zcbi')]),_0x416193=CryptoJs[_0x5e6082(0x270,'irD$')][_0x5e6082(0xdb,'nKHy')][_0x5e6082(0x242,'JXG0')](_0x1f5493),_0x23841a=CryptoJs[_0x5e6082(0x28e,'n0rH')][_0x5e6082(0x1d7,'lz7s')](_0x416193,_0x39bc46,{'iv':_0x3c9c79,'mode':CryptoJs[_0x5e6082(0x15a,'cLJp')][_0x180aef(0x301)]});return _0x23841a[_0x180aef(0x119)]();}function Rsa(_0x1216e3){const _0x44138b=_0x587634,_0x23d9a1=_0x2e0d24,_0x414519={'ophNy':_0x23d9a1(0x110,'%tuy'),'PLgNa':_0x23d9a1(0x1a2,'GJRn'),'HwfQn':function(_0xe76580,_0x3dec7c,_0x1a4e7f){return _0xe76580(_0x3dec7c,_0x1a4e7f);},'rpJqo':function(_0x259f1d,_0x3f175f,_0x2f73dd){return _0x259f1d(_0x3f175f,_0x2f73dd);},'CYUSd':function(_0x5e3b0d,_0x43e521,_0x7b80e3){return _0x5e3b0d(_0x43e521,_0x7b80e3);},'kzUPE':function(_0x34474c,_0x12e3e5){return _0x34474c(_0x12e3e5);},'CaSyp':function(_0x2ee3d1,_0x9877fa){return _0x2ee3d1-_0x9877fa;}};_0x1216e3=_0x1216e3[_0x23d9a1(0x121,'^[bq')]('')[_0x44138b(0x1b0)]()[_0x23d9a1(0x145,'JXG0')]('');const _0x1c9720=_0x414519[_0x23d9a1(0x223,'miO*')],_0x3fff44=_0x414519[_0x44138b(0x2d7)],_0x288894=_0x1216e3[_0x44138b(0x32f)]('')[_0x23d9a1(0x2ee,'^As!')](_0x60262b=>_0x60262b[_0x44138b(0x29b)](0x0)[_0x44138b(0x119)](0x10))[_0x44138b(0x1b1)](''),_0x450bac=_0x414519[_0x44138b(0x231)](bigInt,_0x288894,0x10)[_0x23d9a1(0x1cd,'O[XO')](_0x414519[_0x23d9a1(0x24b,'f[KR')](bigInt,_0x1c9720,0x10),_0x414519[_0x23d9a1(0xff,'qC4@')](bigInt,_0x3fff44,0x10))[_0x44138b(0x119)](0x10);return _0x414519[_0x23d9a1(0x192,'Z7bV')](Array,_0x414519[_0x44138b(0x190)](0x100,_0x450bac[_0x44138b(0x1c0)]))[_0x23d9a1(0x2ab,'%tuy')]('0')[_0x44138b(0x1b1)]('')[_0x23d9a1(0x1bc,'Z7bV')](_0x450bac);}function getParamsAndEnc(_0x21bd4d){const _0x34f0fa=_0x2e0d24,_0x55f125=_0x587634,_0x9ce982={'mSJqW':function(_0x3c2964,_0x3494c2,_0x2c7278){return _0x3c2964(_0x3494c2,_0x2c7278);},'FypId':_0x55f125(0x1a0),'tjvQw':function(_0x52ec94){return _0x52ec94();},'ozmaA':function(_0x34ea16,_0x5644fd,_0x537bb9){return _0x34ea16(_0x5644fd,_0x537bb9);},'sBLRP':function(_0x47df2d,_0x3cb976){return _0x47df2d(_0x3cb976);}},_0x59c45d=_0x9ce982[_0x34f0fa(0x1ba,'6d*m')](AES,_0x21bd4d,_0x9ce982[_0x55f125(0x340)]),_0x3aa5d7=_0x9ce982[_0x34f0fa(0x2fd,'n0rH')](create_key),_0x115dd2=_0x9ce982[_0x34f0fa(0x2bb,'R(@*')](AES,_0x59c45d,_0x3aa5d7),_0x3eb78c=_0x9ce982[_0x55f125(0xd3)](Rsa,_0x3aa5d7),_0x1fd7e5={};return _0x1fd7e5[_0x34f0fa(0x245,'R7qC')]=_0x115dd2,_0x1fd7e5[_0x34f0fa(0x14b,'Kz7a')]=_0x3eb78c,_0x1fd7e5;}function formatMusicItem(_0x31e5cc){const _0x3bd460=_0x587634,_0x36f5d2=_0x2e0d24,_0x43924e={};_0x43924e[_0x36f5d2(0x1bd,'GhSS')]=function(_0x175a08,_0x49f10b){return _0x175a08===_0x49f10b;},_0x43924e[_0x3bd460(0x1fa)]=function(_0x4c86ba,_0x18e75a){return _0x4c86ba===_0x18e75a;},_0x43924e[_0x36f5d2(0xee,'G]cO')]=function(_0x27643c,_0x278261){return _0x27643c===_0x278261;},_0x43924e[_0x36f5d2(0xd1,'miO*')]=function(_0x5d025a,_0x52bbf9){return _0x5d025a===_0x52bbf9;},_0x43924e[_0x36f5d2(0x292,'54WQ')]=function(_0x9ae349,_0x38af0d){return _0x9ae349===_0x38af0d;},_0x43924e[_0x36f5d2(0x16d,'xuWR')]=function(_0xa3db27,_0x3f1732){return _0xa3db27===_0x3f1732;},_0x43924e[_0x36f5d2(0x169,'Kz7a')]=function(_0x1929dc,_0xe965e1){return _0x1929dc===_0xe965e1;},_0x43924e[_0x3bd460(0x1a5)]=function(_0x19b8bc,_0x159f97){return _0x19b8bc===_0x159f97;},_0x43924e[_0x36f5d2(0x117,'qC4@')]=function(_0x3293b5,_0x507d7e){return _0x3293b5===_0x507d7e;};const _0x4704e8=_0x43924e;var _0xd4b289,_0x250437,_0x53c15a,_0x340859;const _0x2886ac=_0x31e5cc['al']||_0x31e5cc[_0x3bd460(0x1dc)];return{'id':_0x31e5cc['id'],'artwork':_0x4704e8[_0x3bd460(0x26b)](_0x2886ac,null)||_0x4704e8[_0x3bd460(0x1fa)](_0x2886ac,void 0x0)?void 0x0:_0x2886ac[_0x36f5d2(0x1d1,'w2#F')],'title':_0x31e5cc[_0x3bd460(0xf4)],'artist':(_0x31e5cc['ar']||_0x31e5cc[_0x36f5d2(0xe6,'Abz%')])[0x0][_0x36f5d2(0x313,'^As!')],'album':_0x4704e8[_0x36f5d2(0x132,'UyYY')](_0x2886ac,null)||_0x4704e8[_0x3bd460(0x2f3)](_0x2886ac,void 0x0)?void 0x0:_0x2886ac[_0x36f5d2(0x253,'w2#F')],'url':_0x3bd460(0x1ad)+_0x31e5cc['id']+_0x36f5d2(0x24d,'^[bq'),'qualities':{'low':{'size':_0x4704e8[_0x36f5d2(0x144,'%%tl')](_0xd4b289=_0x31e5cc['l']||{},null)||_0x4704e8[_0x36f5d2(0x1f8,'SsEo')](_0xd4b289,void 0x0)?void 0x0:_0xd4b289[_0x36f5d2(0x279,'@PW6')]},'standard':{'size':_0x4704e8[_0x3bd460(0x240)](_0x250437=_0x31e5cc['m']||{},null)||_0x4704e8[_0x3bd460(0x240)](_0x250437,void 0x0)?void 0x0:_0x250437[_0x36f5d2(0x17d,'bzWh')]},'high':{'size':_0x4704e8[_0x3bd460(0x1fa)](_0x53c15a=_0x31e5cc['h']||{},null)||_0x4704e8[_0x3bd460(0x147)](_0x53c15a,void 0x0)?void 0x0:_0x53c15a[_0x3bd460(0x1c8)]},'super':{'size':_0x4704e8[_0x3bd460(0x26b)](_0x340859=_0x31e5cc['sq']||{},null)||_0x4704e8[_0x36f5d2(0x277,'lz7s')](_0x340859,void 0x0)?void 0x0:_0x340859[_0x36f5d2(0x28c,'Zqi!')]}},'copyrightId':_0x4704e8[_0x3bd460(0x1a5)](_0x31e5cc,null)||_0x4704e8[_0x36f5d2(0xfd,'!bZd')](_0x31e5cc,void 0x0)?void 0x0:_0x31e5cc[_0x3bd460(0x33f)]};}function formatAlbumItem(_0x372869){const _0x36d715=_0x2e0d24,_0xb5d8d5=_0x587634,_0x21aa00={};_0x21aa00[_0xb5d8d5(0x28f)]=function(_0x435c91,_0x402d05){return _0x435c91/_0x402d05;},_0x21aa00[_0xb5d8d5(0x2c1)]=_0xb5d8d5(0x11f);const _0x185847=_0x21aa00;return{'id':_0x372869['id'],'artist':_0x372869[_0x36d715(0xed,'^As!')][_0xb5d8d5(0xf4)],'title':_0x372869[_0x36d715(0x21b,'O[XO')],'artwork':_0x372869[_0x36d715(0x2dd,'Zqi!')],'description':'','date':dayjs[_0xb5d8d5(0xe7)](_0x185847[_0x36d715(0x2f2,'O[XO')](_0x372869[_0xb5d8d5(0x207)],0x3e8))[_0xb5d8d5(0x1a7)](_0x185847[_0x36d715(0x122,'K1oE')])};}const pageSize=0x1e;async function searchBase(_0x1d26f0,_0x4d741f,_0x182a58){const _0x5e7e49=_0x2e0d24,_0x3c4dad=_0x587634,_0x1005a6={'JHjCu':function(_0x43aeae,_0x474f8d){return _0x43aeae*_0x474f8d;},'IfedM':function(_0x52c348,_0x307c28){return _0x52c348-_0x307c28;},'kdHBb':function(_0x3c3716,_0x45a991){return _0x3c3716(_0x45a991);},'CPHmw':_0x3c4dad(0x24e),'mKyYO':_0x5e7e49(0x1d6,'f&3W'),'eZkgK':_0x5e7e49(0x271,'%%tl'),'RDuRd':_0x3c4dad(0x17a),'MsVfz':_0x5e7e49(0x11e,'nKHy'),'KnIjg':_0x3c4dad(0x197),'uOOuo':_0x3c4dad(0x1f4),'uXUor':_0x3c4dad(0xcc),'Sjvwq':_0x5e7e49(0xd5,'G]cO'),'lwRPN':_0x5e7e49(0x2f1,'Abz%'),'eDfOe':_0x5e7e49(0x2d4,'GJLX'),'HnrNW':_0x5e7e49(0x212,'GJLX')},_0x31b97f={'s':_0x1d26f0,'limit':pageSize,'type':_0x182a58,'offset':_0x1005a6[_0x5e7e49(0x22e,'miO*')](_0x1005a6[_0x3c4dad(0x264)](_0x4d741f,0x1),pageSize),'csrf_token':''},_0xcfee35=_0x1005a6[_0x5e7e49(0x2f4,'^As!')](getParamsAndEnc,JSON[_0x3c4dad(0x332)](_0x31b97f)),_0x9a8da9=qs[_0x5e7e49(0x27e,'irD$')](_0xcfee35),_0xaa2e15={};_0xaa2e15[_0x5e7e49(0x18f,'Zqi!')]=_0x1005a6[_0x5e7e49(0x198,'0M2*')],_0xaa2e15[_0x3c4dad(0x2a0)]=_0x1005a6[_0x3c4dad(0xcf)],_0xaa2e15[_0x5e7e49(0x22b,'88Py')]=_0x1005a6[_0x5e7e49(0x34a,'Zqi!')],_0xaa2e15[_0x3c4dad(0x2e0)]=_0x1005a6[_0x3c4dad(0x105)],_0xaa2e15[_0x3c4dad(0x1a8)]=_0x1005a6[_0x5e7e49(0x2be,'wwg(')],_0xaa2e15[_0x5e7e49(0x16b,'n0rH')]=_0x1005a6[_0x3c4dad(0x293)],_0xaa2e15[_0x3c4dad(0x274)]=_0x1005a6[_0x3c4dad(0x281)],_0xaa2e15[_0x5e7e49(0x211,'^As!')]=_0x1005a6[_0x5e7e49(0x2eb,'%tuy')],_0xaa2e15[_0x3c4dad(0x23f)]=_0x1005a6[_0x5e7e49(0xc6,'!bZd')],_0xaa2e15[_0x5e7e49(0x27b,'Z7bV')]=_0x1005a6[_0x5e7e49(0x263,'w2#F')];const _0x2a1d90=_0xaa2e15,_0x2b9472={};_0x2b9472[_0x5e7e49(0x29a,'Zqi!')]=_0x1005a6[_0x3c4dad(0x13c)],_0x2b9472[_0x3c4dad(0x18e)]=_0x1005a6[_0x5e7e49(0x103,'!I^6')],_0x2b9472[_0x3c4dad(0x11d)]=_0x2a1d90,_0x2b9472[_0x5e7e49(0x164,'irD$')]=_0x9a8da9;const _0x4c7758=(await(0x0,axios_1[_0x5e7e49(0x135,'88Py')])(_0x2b9472))[_0x3c4dad(0xca)];return _0x4c7758;}async function searchMusic(_0x90c78c,_0x34caa8){const _0x22c885=_0x2e0d24,_0x1748a8=_0x587634,_0x346e02={'RrCTY':function(_0x3728ef,_0x4a0b7d,_0x68cb90,_0x3ed134){return _0x3728ef(_0x4a0b7d,_0x68cb90,_0x3ed134);},'oOCte':function(_0x337f5a,_0x1febfb){return _0x337f5a<=_0x1febfb;},'rEcoy':function(_0x2fca1b,_0x35188b){return _0x2fca1b*_0x35188b;}},_0x45b33d=await _0x346e02[_0x1748a8(0x100)](searchBase,_0x90c78c,_0x34caa8,0x1),_0x9c01ae=_0x45b33d[_0x22c885(0xfa,'!bZd')][_0x1748a8(0x306)][_0x1748a8(0x315)](formatMusicItem);return{'isEnd':_0x346e02[_0x1748a8(0xec)](_0x45b33d[_0x22c885(0x126,'miO*')][_0x1748a8(0x17b)],_0x346e02[_0x22c885(0x2e2,'JXG0')](_0x34caa8,pageSize)),'data':_0x9c01ae};}async function searchAlbum(_0x42040b,_0x42cdb8){const _0x535a0b=_0x587634,_0x593543=_0x2e0d24,_0x1476b5={'WHZrt':function(_0x229924,_0x5e4f97,_0x2540f0,_0x42b958){return _0x229924(_0x5e4f97,_0x2540f0,_0x42b958);},'afBBu':function(_0xba57df,_0x5842de){return _0xba57df<=_0x5842de;},'MmCwa':function(_0xb90ee2,_0x5ee5bf){return _0xb90ee2*_0x5ee5bf;}},_0x1a02fe=await _0x1476b5[_0x593543(0x165,'YJ9J')](searchBase,_0x42040b,_0x42cdb8,0xa),_0x509079=_0x1a02fe[_0x535a0b(0x1df)][_0x535a0b(0x19f)][_0x593543(0xfe,'Dhc7')](formatAlbumItem);return{'isEnd':_0x1476b5[_0x535a0b(0x344)](_0x1a02fe[_0x593543(0x1cf,'G]cO')][_0x535a0b(0x19b)],_0x1476b5[_0x535a0b(0x210)](_0x42cdb8,pageSize)),'data':_0x509079};}async function searchArtist(_0x53a75b,_0x2d2e95){const _0x7faa1d=_0x2e0d24,_0x484577=_0x587634,_0x1343f3={'AjOGm':function(_0x1036d1,_0x2333ee,_0x2fa00f,_0xdb99c7){return _0x1036d1(_0x2333ee,_0x2fa00f,_0xdb99c7);},'vbXDr':function(_0x2425de,_0x164c75){return _0x2425de<=_0x164c75;},'Bfkbt':function(_0x434b6d,_0x32d9ad){return _0x434b6d*_0x32d9ad;}},_0x405e8d=await _0x1343f3[_0x484577(0x1c3)](searchBase,_0x53a75b,_0x2d2e95,0x64),_0x4e504a=_0x405e8d[_0x7faa1d(0x2ca,'^[bq')][_0x484577(0x23e)][_0x484577(0x315)](_0x38f9a8=>({'name':_0x38f9a8[_0x484577(0xf4)],'id':_0x38f9a8['id'],'avatar':_0x38f9a8[_0x484577(0x285)],'worksNum':_0x38f9a8[_0x7faa1d(0x153,'nKHy')]}));return{'isEnd':_0x1343f3[_0x7faa1d(0x2ed,'cLJp')](_0x405e8d[_0x484577(0x1df)][_0x484577(0x2f7)],_0x1343f3[_0x7faa1d(0x14d,'FolK')](_0x2d2e95,pageSize)),'data':_0x4e504a};}async function searchMusicSheet(_0x549143,_0x464b1d){const _0x4670fb=_0x2e0d24,_0x2850cf=_0x587634,_0x5079a6={'aUADJ':function(_0x3c6f42,_0x3d5aea){return _0x3c6f42===_0x3d5aea;},'OQfOU':function(_0x5a363f,_0x9c366c){return _0x5a363f===_0x9c366c;},'nEqEj':function(_0x50e414,_0x1e0413,_0x4a98f3,_0x374847){return _0x50e414(_0x1e0413,_0x4a98f3,_0x374847);},'XEcKB':function(_0x184372,_0x17903d){return _0x184372<=_0x17903d;},'SiGir':function(_0x489d13,_0x28e2a4){return _0x489d13*_0x28e2a4;}},_0xce83a6=await _0x5079a6[_0x2850cf(0xc2)](searchBase,_0x549143,_0x464b1d,0x3e8),_0x587441=_0xce83a6[_0x4670fb(0x244,'%%tl')][_0x2850cf(0x2f5)][_0x4670fb(0x174,'cLJp')](_0x112658=>{const _0x2dc5d2=_0x4670fb,_0x126198=_0x2850cf;var _0x433a2a;return{'title':_0x112658[_0x126198(0xf4)],'id':_0x112658['id'],'coverImg':_0x112658[_0x126198(0x107)],'artist':_0x5079a6[_0x126198(0x310)](_0x433a2a=_0x112658[_0x126198(0xf7)],null)||_0x5079a6[_0x126198(0x20f)](_0x433a2a,void 0x0)?void 0x0:_0x433a2a[_0x2dc5d2(0x1e0,'UyYY')],'playCount':_0x112658[_0x126198(0x2f9)],'worksNum':_0x112658[_0x2dc5d2(0x23a,'!I^6')]};});return{'isEnd':_0x5079a6[_0x2850cf(0x2d0)](_0xce83a6[_0x4670fb(0x27c,'^As!')][_0x2850cf(0x19c)],_0x5079a6[_0x2850cf(0x2e1)](_0x464b1d,pageSize)),'data':_0x587441};}async function searchLyric(_0x4c4ca4,_0x2f5ff2){const _0x45f83f=_0x2e0d24,_0x4c40b9=_0x587634,_0x4e816f={'pjYoy':function(_0x40a06e,_0x5e57ba){return _0x40a06e===_0x5e57ba;},'mqxnr':function(_0x91ecf6,_0x46c6ba){return _0x91ecf6===_0x46c6ba;},'Vwhdu':function(_0xb36fa5,_0x2ae0d5){return _0xb36fa5===_0x2ae0d5;},'lLyDy':function(_0x2749b2,_0x111426,_0x5312b2,_0x4b3aca){return _0x2749b2(_0x111426,_0x5312b2,_0x4b3aca);},'uVUfB':function(_0x3fcfdc,_0x439165){return _0x3fcfdc!==_0x439165;},'uCJNn':function(_0xe5e2a3,_0x4e6279){return _0xe5e2a3===_0x4e6279;},'WfqwW':function(_0x106cf3,_0x3f902a){return _0x106cf3===_0x3f902a;},'MxbQT':function(_0x3294a6,_0x19fb04){return _0x3294a6!==_0x19fb04;},'TdPiO':function(_0x8787ce,_0x2b517d){return _0x8787ce<=_0x2b517d;},'wgvuT':function(_0x1f6f6d,_0x116f8f){return _0x1f6f6d*_0x116f8f;}};var _0x1cd3ac,_0x3fc451;const _0x5c76e1=await _0x4e816f[_0x4c40b9(0x2b4)](searchBase,_0x4c4ca4,_0x2f5ff2,0x3ee),_0xd6738d=_0x4e816f[_0x45f83f(0x28a,'O[XO')](_0x3fc451=_0x4e816f[_0x45f83f(0x341,'miO*')](_0x1cd3ac=_0x5c76e1[_0x45f83f(0x235,'88Py')][_0x45f83f(0x2bc,'%%tl')],null)||_0x4e816f[_0x45f83f(0xcb,'UyYY')](_0x1cd3ac,void 0x0)?void 0x0:_0x1cd3ac[_0x4c40b9(0x315)](_0xd3d10e=>{const _0x4d076f=_0x4c40b9,_0x26e6d8=_0x45f83f;var _0x270450,_0x4eab8f,_0x3f4b4b,_0x48fc1a;return{'title':_0xd3d10e[_0x26e6d8(0x20d,'JXG0')],'artist':_0x4e816f[_0x4d076f(0x222)](_0x270450=_0xd3d10e['ar'],null)||_0x4e816f[_0x4d076f(0xe4)](_0x270450,void 0x0)?void 0x0:_0x270450[_0x26e6d8(0x2fa,'Z7bV')](_0x326aff=>_0x326aff[_0x26e6d8(0x2cc,'f&3W')])[_0x26e6d8(0x146,'!I^6')](',\x20'),'id':_0xd3d10e['id'],'artwork':_0x4e816f[_0x4d076f(0xe4)](_0x4eab8f=_0xd3d10e['al'],null)||_0x4e816f[_0x26e6d8(0x216,'*zgO')](_0x4eab8f,void 0x0)?void 0x0:_0x4eab8f[_0x26e6d8(0xe0,'G]cO')],'album':_0x4e816f[_0x26e6d8(0x20b,'XchG')](_0x3f4b4b=_0xd3d10e['al'],null)||_0x4e816f[_0x4d076f(0x2a9)](_0x3f4b4b,void 0x0)?void 0x0:_0x3f4b4b[_0x26e6d8(0x21f,'nKHy')],'rawLrcTxt':_0x4e816f[_0x26e6d8(0x30d,'n0rH')](_0x48fc1a=_0xd3d10e[_0x26e6d8(0x284,'zcbi')],null)||_0x4e816f[_0x4d076f(0xe4)](_0x48fc1a,void 0x0)?void 0x0:_0x48fc1a[_0x26e6d8(0x1fe,'88Py')]('\x0a')};}),null)&&_0x4e816f[_0x45f83f(0x288,'wwg(')](_0x3fc451,void 0x0)?_0x3fc451:[];return{'isEnd':_0x4e816f[_0x4c40b9(0x2da)](_0x5c76e1[_0x45f83f(0x2ef,'GJRn')][_0x45f83f(0x2ac,'!I^6')],_0x4e816f[_0x45f83f(0x189,'%bPi')](_0x2f5ff2,pageSize)),'data':_0xd6738d};}async function getArtistWorks(_0x8cd47d,_0x28bb37,_0x4a0089){const _0x55fd00=_0x2e0d24,_0x11be4f=_0x587634,_0x33d2d0={'cJHyv':_0x11be4f(0x283),'LTIRO':_0x11be4f(0x254),'oCkpA':function(_0x1a3750,_0x51fa20,_0x140766){return _0x1a3750(_0x51fa20,_0x140766);},'ejtES':function(_0x3dfcba,_0x41d1c8,_0x17a963){return _0x3dfcba(_0x41d1c8,_0x17a963);},'CREwt':function(_0x3e35e7,_0x191511){return _0x3e35e7(_0x191511);},'Rdefd':function(_0x988b17,_0x207366){return _0x988b17-_0x207366;},'uoaOh':function(_0x25edbe,_0x5ae82c){return _0x25edbe(_0x5ae82c);},'IHChL':_0x11be4f(0x24e),'IsCTq':_0x11be4f(0x194),'mjcpe':_0x11be4f(0x10d),'iklsd':_0x55fd00(0x127,'88Py'),'MfvRM':_0x55fd00(0x1f0,'%bPi'),'FVUaz':_0x11be4f(0x197),'dNsaf':_0x55fd00(0x2aa,'G]cO'),'oVpQU':_0x11be4f(0xcc),'OgoHo':_0x11be4f(0x168),'xSdvL':_0x55fd00(0x209,'wwg('),'NhIzO':function(_0x18f557,_0x274778){return _0x18f557===_0x274778;},'SjyZx':_0x55fd00(0x27f,'@PW6'),'BBQhK':function(_0x408ce6,_0x253ab9){return _0x408ce6!==_0x253ab9;},'KbNxS':_0x11be4f(0x131),'JojqO':_0x11be4f(0x2d6),'YJzvr':_0x55fd00(0x2d8,'JXG0'),'iLNgr':function(_0x2588de,_0x31fb20){return _0x2588de===_0x31fb20;},'MDqpj':_0x11be4f(0x1dc)},_0x593629={};_0x593629[_0x11be4f(0x2f0)]='';const _0x679b3d=_0x593629,_0x1196eb=_0x33d2d0[_0x55fd00(0x1ab,'0M2*')](getParamsAndEnc,JSON[_0x55fd00(0x346,'^As!')](_0x679b3d)),_0x3d55ef=qs[_0x55fd00(0x163,'bzWh')](_0x1196eb),_0xa98a4e={};_0xa98a4e[_0x11be4f(0xea)]=_0x33d2d0[_0x55fd00(0x2a4,'@PW6')],_0xa98a4e[_0x55fd00(0x193,'R(@*')]=_0x33d2d0[_0x11be4f(0x16a)],_0xa98a4e[_0x11be4f(0x1bb)]=_0x33d2d0[_0x55fd00(0x28d,'n0rH')],_0xa98a4e[_0x55fd00(0x345,'0zHf')]=_0x33d2d0[_0x11be4f(0x2ba)],_0xa98a4e[_0x11be4f(0x1a8)]=_0x33d2d0[_0x55fd00(0xe2,'GhSS')],_0xa98a4e[_0x55fd00(0x13f,'GJRn')]=_0x33d2d0[_0x11be4f(0x1b3)],_0xa98a4e[_0x55fd00(0x1e3,'f[KR')]=_0x33d2d0[_0x11be4f(0x158)],_0xa98a4e[_0x11be4f(0x299)]=_0x33d2d0[_0x55fd00(0x204,'^mlU')],_0xa98a4e[_0x11be4f(0x23f)]=_0x33d2d0[_0x55fd00(0x2c5,'Zqi!')],_0xa98a4e[_0x11be4f(0x2b2)]=_0x33d2d0[_0x55fd00(0x125,'VLsL')];const _0x201cce=_0xa98a4e;if(_0x33d2d0[_0x55fd00(0x115,'R(@*')](_0x4a0089,_0x33d2d0[_0x55fd00(0x109,'f[KR')])){if(_0x33d2d0[_0x55fd00(0x2af,'qC4@')](_0x33d2d0[_0x11be4f(0xf8)],_0x33d2d0[_0x11be4f(0x14c)])){const _0x5eb3eb={};_0x5eb3eb[_0x11be4f(0x220)]=_0x33d2d0[_0x11be4f(0x142)],_0x5eb3eb[_0x11be4f(0x18e)]=_0x55fd00(0x16f,'R7qC')+_0x8cd47d['id']+_0x11be4f(0x258),_0x5eb3eb[_0x11be4f(0x11d)]=_0x201cce,_0x5eb3eb[_0x55fd00(0x335,'qC4@')]=_0x3d55ef;const _0x3fdc9f=(await(0x0,axios_1[_0x55fd00(0x325,'G]cO')])(_0x5eb3eb))[_0x55fd00(0x326,'bzWh')];return{'isEnd':!![],'data':_0x3fdc9f[_0x55fd00(0x246,'zcbi')][_0x11be4f(0x315)](formatMusicItem)};}else{_0x36a25c=_0x44bf75[_0x11be4f(0x32f)]('')[_0x11be4f(0x1b0)]()[_0x11be4f(0x1b1)]('');const _0x2fb782=cyMHBM[_0x55fd00(0x1ae,'^As!')],_0x4d2c8c=cyMHBM[_0x11be4f(0x1ea)],_0x3c38f0=_0x58026a[_0x11be4f(0x32f)]('')[_0x11be4f(0x315)](_0x9459dc=>_0x9459dc[_0x55fd00(0x1ec,'^[bq')](0x0)[_0x11be4f(0x119)](0x10))[_0x55fd00(0xda,'GJLX')](''),_0x5c4d0b=cyMHBM[_0x55fd00(0x1fc,'0M2*')](_0x4e13c1,_0x3c38f0,0x10)[_0x11be4f(0x12f)](cyMHBM[_0x11be4f(0x25d)](_0x2ab342,_0x2fb782,0x10),cyMHBM[_0x11be4f(0x108)](_0x2c155c,_0x4d2c8c,0x10))[_0x55fd00(0x10b,'%%tl')](0x10);return cyMHBM[_0x11be4f(0x138)](_0x53aa7f,cyMHBM[_0x11be4f(0x11b)](0x100,_0x5c4d0b[_0x11be4f(0x1c0)]))[_0x11be4f(0x31f)]('0')[_0x55fd00(0x2c0,'O[XO')]('')[_0x55fd00(0x30b,'lz7s')](_0x5c4d0b);}}else{if(_0x33d2d0[_0x11be4f(0xdf)](_0x4a0089,_0x33d2d0[_0x55fd00(0x241,'K1oE')])){const _0xadf391={};_0xadf391[_0x55fd00(0x134,'%bPi')]=_0x33d2d0[_0x55fd00(0x32c,'Dhc7')],_0xadf391[_0x55fd00(0x151,'n0rH')]=_0x11be4f(0x150)+_0x8cd47d['id']+_0x11be4f(0x258),_0xadf391[_0x55fd00(0x15c,'Dhc7')]=_0x201cce,_0xadf391[_0x11be4f(0xca)]=_0x3d55ef;const _0x5609dc=(await(0x0,axios_1[_0x11be4f(0x154)])(_0xadf391))[_0x55fd00(0x148,'*zgO')];return{'isEnd':!![],'data':_0x5609dc[_0x11be4f(0x25c)][_0x55fd00(0xc5,'G]cO')](formatAlbumItem)};}}}async function getTopListDetail(_0x23a1dc){const _0x4b26b4=_0x587634,_0x304ac9=_0x2e0d24,_0x7af92d={'dlbbq':function(_0x35ddfe,_0xfca829){return _0x35ddfe(_0xfca829);}},_0x1620c4=await _0x7af92d[_0x304ac9(0x15b,'0zHf')](getSheetMusicById,_0x23a1dc['id']),_0x36f0af={};return _0x36f0af[_0x304ac9(0x2e7,'qC4@')]=_0x1620c4,Object[_0x4b26b4(0x34b)](Object[_0x304ac9(0x1de,'R7qC')]({},_0x23a1dc),_0x36f0af);}async function getLyric(_0x27ae9d){const _0x38e30b=_0x587634,_0x4d7444=_0x2e0d24,_0x5c8d1d={'nUtNp':_0x4d7444(0x13a,'%I9I'),'RHDPe':_0x38e30b(0x24e),'dYbKA':_0x38e30b(0x194),'xXreP':_0x38e30b(0x10d),'gwEvs':function(_0x5afd12,_0x1ebafe){return _0x5afd12(_0x1ebafe);},'dcrgr':_0x38e30b(0x269)},_0x356477={};_0x356477[_0x4d7444(0x1ed,'6d*m')]=_0x5c8d1d[_0x4d7444(0x1e6,'%bPi')],_0x356477[_0x4d7444(0x23d,'Dhc7')]=_0x5c8d1d[_0x4d7444(0x206,'!I^6')],_0x356477[_0x38e30b(0xea)]=_0x5c8d1d[_0x38e30b(0x259)],_0x356477[_0x38e30b(0x25a)]=_0x5c8d1d[_0x38e30b(0xe1)],_0x356477[_0x38e30b(0x183)]=_0x5c8d1d[_0x38e30b(0x1db)];const _0x190dab=_0x356477,_0x266072={};_0x266072['id']=_0x27ae9d['id'],_0x266072['lv']=-0x1,_0x266072['tv']=-0x1,_0x266072[_0x4d7444(0x303,'O[XO')]='';const _0x45db07=_0x266072,_0x2d18f0=_0x5c8d1d[_0x4d7444(0x272,'O[XO')](getParamsAndEnc,JSON[_0x4d7444(0x2e8,'miO*')](_0x45db07)),_0x1cb0ed=qs[_0x38e30b(0x332)](_0x2d18f0),_0x533e13={};_0x533e13[_0x38e30b(0x220)]=_0x5c8d1d[_0x38e30b(0x2e6)],_0x533e13[_0x38e30b(0x18e)]=_0x4d7444(0x1aa,'0M2*'),_0x533e13[_0x38e30b(0x11d)]=_0x190dab,_0x533e13[_0x38e30b(0xca)]=_0x1cb0ed;const _0x285b06=(await(0x0,axios_1[_0x38e30b(0x154)])(_0x533e13))[_0x38e30b(0xca)],_0x4bad1f={};return _0x4bad1f[_0x38e30b(0x319)]=_0x285b06[_0x38e30b(0x32e)][_0x38e30b(0xf0)],_0x4bad1f;}async function getMusicInfo(_0x298c62){const _0x234807=_0x587634,_0x360cea=_0x2e0d24,_0x3d09a6={};_0x3d09a6[_0x360cea(0x171,'Z7bV')]=_0x360cea(0x1f9,'!I^6'),_0x3d09a6[_0x234807(0x140)]=_0x360cea(0x2ff,'GJLX'),_0x3d09a6[_0x360cea(0x1c5,'^As!')]=_0x234807(0x194),_0x3d09a6[_0x360cea(0x316,'@PW6')]=_0x360cea(0x20a,'O[XO'),_0x3d09a6[_0x234807(0x2ce)]=_0x234807(0x296);const _0x1cf835=_0x3d09a6,_0x47b645={};_0x47b645[_0x234807(0x1e2)]=_0x1cf835[_0x234807(0x14f)],_0x47b645[_0x234807(0x20c)]=_0x1cf835[_0x360cea(0x10a,'wwg(')],_0x47b645[_0x360cea(0x27a,'!bZd')]=_0x1cf835[_0x234807(0x140)],_0x47b645[_0x234807(0x25a)]=_0x1cf835[_0x360cea(0x1f2,'!I^6')],_0x47b645[_0x360cea(0x2df,'%tuy')]=_0x1cf835[_0x234807(0x178)];const _0x28efa3=_0x47b645,_0x37be44={};_0x37be44['id']=_0x298c62['id'],_0x37be44[_0x360cea(0x176,'0zHf')]='['+_0x298c62['id']+']';const _0x3f4588=_0x37be44,_0x8415b5={};_0x8415b5[_0x234807(0x11d)]=_0x28efa3,_0x8415b5[_0x360cea(0x106,'G]cO')]=_0x3f4588;const _0x53efaa=(await axios_1[_0x360cea(0xf1,'GJLX')](_0x1cf835[_0x360cea(0x114,'G]cO')],_0x8415b5))[_0x360cea(0x164,'irD$')],_0x2e63f7={};return _0x2e63f7[_0x234807(0xd0)]=_0x53efaa[_0x234807(0x306)][0x0][_0x360cea(0x133,'XchG')][_0x234807(0x1a3)],_0x2e63f7;}async function getAlbumInfo(_0x38d99e){const _0x3ac882=_0x2e0d24,_0x4feac4=_0x587634,_0x272992={'PVTlc':_0x4feac4(0x152),'IXvRc':_0x3ac882(0x1d5,'^mlU'),'OxQfg':_0x4feac4(0x194),'kzSvV':_0x3ac882(0x1f7,'wwg('),'Ravan':function(_0x14b1e7,_0x38a729){return _0x14b1e7(_0x38a729);},'oLcup':_0x3ac882(0x1fd,'R7qC')},_0x5e5236={};_0x5e5236[_0x4feac4(0x1e2)]=_0x272992[_0x3ac882(0x2c7,'zcbi')],_0x5e5236[_0x3ac882(0x338,'!bZd')]=_0x272992[_0x3ac882(0x20e,'G]cO')],_0x5e5236[_0x4feac4(0xea)]=_0x272992[_0x4feac4(0x1ca)],_0x5e5236[_0x3ac882(0x1cc,'!I^6')]=_0x272992[_0x3ac882(0x2c8,'^As!')],_0x5e5236[_0x3ac882(0x29c,'!bZd')]=_0x272992[_0x3ac882(0x215,'R(@*')];const _0x2e6ab7=_0x5e5236,_0x48489e={};_0x48489e[_0x3ac882(0xf5,'Dhc7')]=0x3,_0x48489e[_0x4feac4(0xe8)]=_0x38d99e['id'],_0x48489e[_0x3ac882(0xc3,'YJ9J')]=0xf,_0x48489e[_0x3ac882(0x2d1,'YJ9J')]='';const _0xb5df41=_0x48489e,_0x5648d5=_0x272992[_0x4feac4(0x251)](getParamsAndEnc,JSON[_0x3ac882(0x16c,'%tuy')](_0xb5df41)),_0x1aa4d6=qs[_0x4feac4(0x332)](_0x5648d5),_0xd5ec5f={};_0xd5ec5f[_0x4feac4(0x220)]=_0x272992[_0x4feac4(0x139)],_0xd5ec5f[_0x3ac882(0x24f,'cLJp')]=_0x3ac882(0x2c6,'^[bq')+_0x38d99e['id']+_0x3ac882(0x31e,'qC4@'),_0xd5ec5f[_0x3ac882(0x2bd,'*zgO')]=_0x2e6ab7,_0xd5ec5f[_0x3ac882(0x205,'JXG0')]=_0x1aa4d6;const _0x1bde2f=(await(0x0,axios_1[_0x4feac4(0x154)])(_0xd5ec5f))[_0x4feac4(0xca)],_0x53e419={};return _0x53e419[_0x4feac4(0x166)]=_0x1bde2f[_0x4feac4(0x1dc)][_0x4feac4(0x166)],{'albumItem':_0x53e419,'musicList':(_0x1bde2f[_0x3ac882(0x1af,'54WQ')]||[])[_0x4feac4(0x315)](formatMusicItem)};}async function getValidMusicItems(_0x290c99){const _0xadcf3c=_0x2e0d24,_0x15a507=_0x587634,_0x3c2b4a={};_0x3c2b4a[_0x15a507(0x33e)]=_0xadcf3c(0x31c,'%%tl'),_0x3c2b4a[_0xadcf3c(0x1da,'xuWR')]=_0xadcf3c(0x101,'R(@*'),_0x3c2b4a[_0x15a507(0x1c4)]=_0xadcf3c(0x14a,'FolK'),_0x3c2b4a[_0xadcf3c(0x280,'0M2*')]=_0xadcf3c(0x30c,'K1oE');const _0x1a5ec4=_0x3c2b4a,_0x3768cc={};_0x3768cc[_0x15a507(0x1e2)]=_0x1a5ec4[_0xadcf3c(0x2cb,'^[bq')],_0x3768cc[_0x15a507(0x20c)]=_0x1a5ec4[_0x15a507(0x33e)],_0x3768cc[_0xadcf3c(0x267,'w2#F')]=_0x1a5ec4[_0xadcf3c(0x32b,'JXG0')],_0x3768cc[_0x15a507(0x25a)]=_0x1a5ec4[_0x15a507(0x1c4)],_0x3768cc[_0xadcf3c(0x2fe,'GJRn')]=_0x1a5ec4[_0xadcf3c(0xdd,'FolK')];const _0x90bdaf=_0x3768cc;try{const _0x28d8dd={};_0x28d8dd[_0x15a507(0x11d)]=_0x90bdaf;const _0x1891de=(await axios_1[_0x15a507(0x154)][_0xadcf3c(0x1a6,'^[bq')](_0x15a507(0x1b4)+_0x290c99[_0x15a507(0x1b1)](',')+']',_0x28d8dd))[_0xadcf3c(0x201,'wwg(')],_0x16a8f7=_0x1891de[_0xadcf3c(0x167,'GhSS')][_0xadcf3c(0x236,'0zHf')](formatMusicItem);return _0x16a8f7;}catch(_0x5576c6){return console[_0xadcf3c(0x185,'qC4@')](_0x5576c6),[];}}async function getSheetMusicById(_0x203084){const _0x318c0a=_0x587634,_0x1f9547=_0x2e0d24,_0x4d7da3={'CMWBd':_0x1f9547(0x2b7,'qC4@'),'kiYIC':function(_0x50c061,_0x350d78){return _0x50c061>_0x350d78;},'HzJBW':function(_0xf8abc2,_0x237c98){return _0xf8abc2*_0x237c98;},'YlOSw':_0x318c0a(0x152),'fHqNo':_0x318c0a(0x24e),'RQVpW':_0x1f9547(0x1ef,'%%tl'),'vnxjP':function(_0x54c831,_0x43f012){return _0x54c831<_0x43f012;},'cDYdg':function(_0x12a2b9,_0x3cfe7a){return _0x12a2b9===_0x3cfe7a;},'jHien':_0x1f9547(0x1f5,'%tuy'),'fJUBZ':function(_0x1bbc5d,_0xa13bdc){return _0x1bbc5d(_0xa13bdc);},'pRHDI':function(_0x3532bf,_0x5c6370){return _0x3532bf*_0x5c6370;},'EpLlZ':function(_0x1ff76d,_0x5e1761){return _0x1ff76d+_0x5e1761;}},_0xb0923e={};_0xb0923e[_0x318c0a(0x1e2)]=_0x4d7da3[_0x318c0a(0x2b8)],_0xb0923e[_0x318c0a(0x20c)]=_0x4d7da3[_0x1f9547(0x12b,'@PW6')],_0xb0923e[_0x318c0a(0xea)]=_0x4d7da3[_0x318c0a(0x184)],_0xb0923e[_0x1f9547(0x18a,'FolK')]=_0x4d7da3[_0x1f9547(0xc8,'f[KR')];const _0x93a015=_0xb0923e,_0x406642={};_0x406642[_0x318c0a(0x11d)]=_0x93a015;const _0x21a2b3=(await axios_1[_0x318c0a(0x154)][_0x318c0a(0x155)](_0x1f9547(0x334,'R(@*')+_0x203084+_0x1f9547(0x276,'lz7s'),_0x406642))[_0x1f9547(0x12a,'G]cO')],_0x497268=_0x21a2b3[_0x1f9547(0xd4,'f&3W')][_0x1f9547(0x225,'%tuy')][_0x1f9547(0x32a,'miO*')](_0x4a0511=>_0x4a0511['id']);let _0x141791=[],_0x27c19f=0x0;while(_0x4d7da3[_0x318c0a(0x1e7)](_0x4d7da3[_0x1f9547(0x30e,'JXG0')](_0x27c19f,0xc8),_0x497268[_0x318c0a(0x1c0)])){if(_0x4d7da3[_0x318c0a(0x208)](_0x4d7da3[_0x1f9547(0x273,'%I9I')],_0x4d7da3[_0x1f9547(0x29e,'88Py')])){const _0x52dbd6=await _0x4d7da3[_0x1f9547(0x2a7,'nKHy')](getValidMusicItems,_0x497268[_0x318c0a(0x128)](_0x4d7da3[_0x1f9547(0x19a,'UyYY')](_0x27c19f,0xc8),_0x4d7da3[_0x318c0a(0x266)](_0x4d7da3[_0x318c0a(0x2e4)](_0x27c19f,0x1),0xc8)));_0x141791=_0x141791[_0x318c0a(0x116)](_0x52dbd6),++_0x27c19f;}else{var _0x456cb4,_0x26b4b6,_0x2b4b3e=OYrPya[_0x318c0a(0x188)],_0x20a648='';for(_0x456cb4=0x0;OYrPya[_0x318c0a(0x238)](0x10,_0x456cb4);_0x456cb4+=0x1)_0x26b4b6=OYrPya[_0x318c0a(0x2d5)](_0x9cc777[_0x1f9547(0x31d,'wwg(')](),_0x2b4b3e[_0x318c0a(0x1c0)]),_0x26b4b6=_0x4dbd78[_0x1f9547(0x348,'bzWh')](_0x26b4b6),_0x20a648+=_0x2b4b3e[_0x318c0a(0x1ce)](_0x26b4b6);return _0x20a648;}}return _0x141791;}function _0x359d(_0x5f2f80,_0x453267){_0x5f2f80=_0x5f2f80-0xc2;const _0x2b863a=_0x2b86();let _0x2ea2b1=_0x2b863a[_0x5f2f80];if(_0x359d['irvglO']===undefined){var _0xc16d42=function(_0x39b7b7){const _0x359d10='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';let _0x5df577='',_0x3888e6='';for(let _0x55fc48=0x0,_0x690ce8,_0x32c04d,_0x39e922=0x0;_0x32c04d=_0x39b7b7['charAt'](_0x39e922++);~_0x32c04d&&(_0x690ce8=_0x55fc48%0x4?_0x690ce8*0x40+_0x32c04d:_0x32c04d,_0x55fc48++%0x4)?_0x5df577+=String['fromCharCode'](0xff&_0x690ce8>>(-0x2*_0x55fc48&0x6)):0x0){_0x32c04d=_0x359d10['indexOf'](_0x32c04d);}for(let _0x4e67fa=0x0,_0x57d107=_0x5df577['length'];_0x4e67fa<_0x57d107;_0x4e67fa++){_0x3888e6+='%'+('00'+_0x5df577['charCodeAt'](_0x4e67fa)['toString'](0x10))['slice'](-0x2);}return decodeURIComponent(_0x3888e6);};const _0x2e4e14=function(_0x9cc777,_0x4dbd78){let _0x3d3561=[],_0x355429=0x0,_0xe42f73,_0x3105d2='';_0x9cc777=_0xc16d42(_0x9cc777);let _0x4283d3;for(_0x4283d3=0x0;_0x4283d3<0x100;_0x4283d3++){_0x3d3561[_0x4283d3]=_0x4283d3;}for(_0x4283d3=0x0;_0x4283d3<0x100;_0x4283d3++){_0x355429=(_0x355429+_0x3d3561[_0x4283d3]+_0x4dbd78['charCodeAt'](_0x4283d3%_0x4dbd78['length']))%0x100,_0xe42f73=_0x3d3561[_0x4283d3],_0x3d3561[_0x4283d3]=_0x3d3561[_0x355429],_0x3d3561[_0x355429]=_0xe42f73;}_0x4283d3=0x0,_0x355429=0x0;for(let _0x1982fc=0x0;_0x1982fc<_0x9cc777['length'];_0x1982fc++){_0x4283d3=(_0x4283d3+0x1)%0x100,_0x355429=(_0x355429+_0x3d3561[_0x4283d3])%0x100,_0xe42f73=_0x3d3561[_0x4283d3],_0x3d3561[_0x4283d3]=_0x3d3561[_0x355429],_0x3d3561[_0x355429]=_0xe42f73,_0x3105d2+=String['fromCharCode'](_0x9cc777['charCodeAt'](_0x1982fc)^_0x3d3561[(_0x3d3561[_0x4283d3]+_0x3d3561[_0x355429])%0x100]);}return _0x3105d2;};_0x359d['tHjaJZ']=_0x2e4e14,_0x359d['yIlzfS']={},_0x359d['irvglO']=!![];}const _0x1000ca=_0x2b863a[0x0],_0x2eaba8=_0x5f2f80+_0x1000ca,_0x568a71=_0x359d['yIlzfS'][_0x2eaba8];return!_0x568a71?(_0x359d['mdCvNd']===undefined&&(_0x359d['mdCvNd']=!![]),_0x2ea2b1=_0x359d['tHjaJZ'](_0x2ea2b1,_0x453267),_0x359d['yIlzfS'][_0x2eaba8]=_0x2ea2b1):_0x2ea2b1=_0x568a71,_0x2ea2b1;}function _0x2ea2(_0x5f2f80,_0x453267){_0x5f2f80=_0x5f2f80-0xc2;const _0x2b863a=_0x2b86();let _0x2ea2b1=_0x2b863a[_0x5f2f80];if(_0x2ea2['eTHsyw']===undefined){var _0xc16d42=function(_0x2e4e14){const _0x39b7b7='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';let _0x359d10='',_0x5df577='';for(let _0x3888e6=0x0,_0x55fc48,_0x690ce8,_0x32c04d=0x0;_0x690ce8=_0x2e4e14['charAt'](_0x32c04d++);~_0x690ce8&&(_0x55fc48=_0x3888e6%0x4?_0x55fc48*0x40+_0x690ce8:_0x690ce8,_0x3888e6++%0x4)?_0x359d10+=String['fromCharCode'](0xff&_0x55fc48>>(-0x2*_0x3888e6&0x6)):0x0){_0x690ce8=_0x39b7b7['indexOf'](_0x690ce8);}for(let _0x39e922=0x0,_0x4e67fa=_0x359d10['length'];_0x39e922<_0x4e67fa;_0x39e922++){_0x5df577+='%'+('00'+_0x359d10['charCodeAt'](_0x39e922)['toString'](0x10))['slice'](-0x2);}return decodeURIComponent(_0x5df577);};_0x2ea2['ulBoAa']=_0xc16d42,_0x2ea2['nAPhAI']={},_0x2ea2['eTHsyw']=!![];}const _0x1000ca=_0x2b863a[0x0],_0x2eaba8=_0x5f2f80+_0x1000ca,_0x568a71=_0x2ea2['nAPhAI'][_0x2eaba8];return!_0x568a71?(_0x2ea2b1=_0x2ea2['ulBoAa'](_0x2ea2b1),_0x2ea2['nAPhAI'][_0x2eaba8]=_0x2ea2b1):_0x2ea2b1=_0x568a71,_0x2ea2b1;}async function importMusicSheet(_0x396829){const _0x3d5a5a=_0x587634,_0x50baa7={'pmaHm':function(_0x101e40,_0x3e4edd){return _0x101e40(_0x3e4edd);}},_0x51fe4e=_0x396829[_0x3d5a5a(0x1b8)](/(?:https:\/\/y\.music\.163.com\/m\/playlist\?id=([0-9]+))|(?:https?:\/\/music\.163\.com\/playlist\/([0-9]+)\/.*)|(?:https?:\/\/music.163.com(?:\/#)?\/playlist\?id=(\d+))|(?:^\s*(\d+)\s*$)/),_0x55bbc0=_0x51fe4e[0x1]||_0x51fe4e[0x2]||_0x51fe4e[0x3]||_0x51fe4e[0x4];return _0x50baa7[_0x3d5a5a(0xd9)](getSheetMusicById,_0x55bbc0);}async function getTopLists(){const _0x2a752e=_0x587634,_0xa35ead=_0x2e0d24,_0x243aae={'cuISz':function(_0x1d8f9d,_0x4b19f2){return _0x1d8f9d(_0x4b19f2);},'dgrsI':_0xa35ead(0xef,'miO*'),'xsNaZ':_0xa35ead(0x213,'*zgO'),'TiERT':_0xa35ead(0x25b,'Kz7a'),'HDUDe':_0x2a752e(0x290),'KfgDg':_0xa35ead(0x305,'!bZd'),'eIjZe':_0x2a752e(0x203),'KbsdH':function(_0x31c3f7,_0x5aeaff){return _0x31c3f7(_0x5aeaff);},'AVghA':_0x2a752e(0x136),'MtioG':_0x2a752e(0xce),'IEEgj':_0x2a752e(0x191),'ZxUDZ':_0x2a752e(0x2ae),'RWAHf':function(_0x337f78,_0x3c300c){return _0x337f78==_0x3c300c;},'oByNP':function(_0x397858,_0x1b1849){return _0x397858===_0x1b1849;},'yzGrc':_0x2a752e(0x1d2),'wYFRY':function(_0x534e01,_0x30c17b){return _0x534e01(_0x30c17b);},'NpKte':function(_0x56c7e4,_0x52ef51){return _0x56c7e4===_0x52ef51;},'PDvmD':function(_0x167ace,_0x3b84fa){return _0x167ace(_0x3b84fa);},'vxNWf':_0xa35ead(0x218,'JXG0'),'ekvTA':_0xa35ead(0x2b3,'zcbi')},_0x3b40b2=await axios_1[_0x2a752e(0x154)][_0x2a752e(0x155)](_0x243aae[_0xa35ead(0x307,'UyYY')],{'headers':{'referer':_0x243aae[_0x2a752e(0x1ee)],'user-agent':_0x243aae[_0xa35ead(0x33c,'6d*m')]}}),_0x53ad16=cheerio[_0xa35ead(0x26e,'!bZd')](_0x3b40b2[_0xa35ead(0x2f8,'54WQ')]),_0x174dbf=_0x243aae[_0xa35ead(0x1d8,'XchG')](_0x53ad16,_0x243aae[_0xa35ead(0x312,'^[bq')])[_0x2a752e(0x252)](),_0x602899=[];let _0x37680c={};for(let _0x1d6980 of _0x174dbf){if(_0x243aae[_0xa35ead(0x29d,'O[XO')](_0x1d6980[_0xa35ead(0x23c,'!bZd')],'h2'))_0x37680c[_0xa35ead(0x2a3,'Dhc7')]&&(_0x243aae[_0xa35ead(0x17e,'nKHy')](_0x243aae[_0x2a752e(0x1ff)],_0x243aae[_0xa35ead(0x327,'0M2*')])?_0x602899[_0x2a752e(0x124)](_0x37680c):_0x2d0e26[_0x2a752e(0x124)](_0x3b015a)),_0x37680c={},_0x37680c[_0xa35ead(0x120,'O[XO')]=_0x243aae[_0x2a752e(0x321)](_0x53ad16,_0x1d6980)[_0x2a752e(0x1f6)](),_0x37680c[_0x2a752e(0xca)]=[];else{if(_0x243aae[_0x2a752e(0x1c7)](_0x1d6980[_0x2a752e(0x282)],'ul')){let _0x3cc200=_0x243aae[_0xa35ead(0x111,'%%tl')](_0x53ad16,_0x1d6980)[_0xa35ead(0x21d,'^[bq')]();_0x37680c[_0xa35ead(0x11c,'miO*')]=_0x3cc200[_0xa35ead(0x226,'Zqi!')]((_0x55fd5a,_0x39bb7e)=>{const _0x28a461=_0xa35ead,_0x5defb2=_0x2a752e,_0x3d62fe=_0x243aae[_0x5defb2(0x1e5)](_0x53ad16,_0x39bb7e),_0x52ca22=_0x3d62fe[_0x5defb2(0x1d4)](_0x243aae[_0x5defb2(0xd2)]),_0x98e118=_0x3d62fe[_0x28a461(0x2d3,'Kz7a')](_0x243aae[_0x28a461(0x26f,'GJLX')])[_0x5defb2(0x1d4)](_0x243aae[_0x5defb2(0x237)])[_0x28a461(0x16e,'n0rH')](/(\.jpg\?).*/,_0x243aae[_0x5defb2(0x239)]),_0xdba8af=_0x3d62fe[_0x5defb2(0x2fb)](_0x243aae[_0x28a461(0x275,'G]cO')])[_0x5defb2(0x1f6)](),_0x2e3144=_0x3d62fe[_0x5defb2(0x2fb)](_0x243aae[_0x28a461(0xc7,'G]cO')])[_0x5defb2(0x1f6)](),_0x3d9bb5={};return _0x3d9bb5['id']=_0x52ca22,_0x3d9bb5[_0x28a461(0x336,'%tuy')]=_0x98e118,_0x3d9bb5[_0x28a461(0x256,'nKHy')]=_0xdba8af,_0x3d9bb5[_0x5defb2(0x166)]=_0x2e3144,_0x3d9bb5;})[_0x2a752e(0x232)]();}}}return _0x37680c[_0xa35ead(0x2c9,'54WQ')]&&(_0x243aae[_0xa35ead(0x196,'Kz7a')](_0x243aae[_0xa35ead(0xfc,'w2#F')],_0x243aae[_0x2a752e(0x314)])?(_0x144e83[_0x2a752e(0x2a8)]&&_0x1e8441[_0xa35ead(0x1a9,'Z7bV')](_0x2cc156),_0x18b949={},_0x3e3310[_0x2a752e(0x2a8)]=_0x243aae[_0x2a752e(0x21c)](_0x5a3f6c,_0xc45cce)[_0xa35ead(0x1a1,'irD$')](),_0x49cf05[_0x2a752e(0xca)]=[]):_0x602899[_0x2a752e(0x124)](_0x37680c)),_0x602899;}const _0x383e55={};_0x383e55[_0x2e0d24(0x2ea,'K1oE')]=_0x2e0d24(0x262,'lz7s'),_0x383e55[_0x587634(0x200)]=_0x587634(0x331),_0x383e55[_0x2e0d24(0x1ac,'SsEo')]=_0x587634(0x1c6),_0x383e55[_0x2e0d24(0xf2,'Zqi!')]=_0x2e0d24(0xd8,'88Py');const qualityLevels=_0x383e55;async function getMediaSource(_0x1897d0,_0x3f92d7){const _0x530d5e=_0x2e0d24,_0x28d714=_0x587634,_0x2cdd7b=(await axios_1[_0x28d714(0x154)][_0x530d5e(0x31b,'!I^6')](_0x530d5e(0x26d,'^mlU')+_0x1897d0['id']+_0x28d714(0xe5)+qualityLevels[_0x3f92d7]))[_0x530d5e(0x249,'%bPi')],_0x1a6d51={};return _0x1a6d51[_0x530d5e(0x175,'xuWR')]=_0x2cdd7b[_0x530d5e(0x141,'%%tl')][_0x28d714(0x18e)],_0x1a6d51;}const _0x1d5beb={};_0x1d5beb[_0x587634(0xea)]=_0x587634(0x24e),_0x1d5beb[_0x2e0d24(0x1eb,'XchG')]=_0x2e0d24(0x337,'O[XO'),_0x1d5beb[_0x587634(0x1bb)]=_0x587634(0x10d),_0x1d5beb[_0x2e0d24(0x224,'^As!')]=_0x587634(0x17a),_0x1d5beb[_0x2e0d24(0xdc,'qC4@')]=_0x587634(0x160),_0x1d5beb[_0x587634(0x291)]=_0x587634(0x197),_0x1d5beb[_0x587634(0x274)]=_0x2e0d24(0xc4,'!I^6'),_0x1d5beb[_0x2e0d24(0x2db,'lz7s')]=_0x2e0d24(0x227,'K1oE'),_0x1d5beb[_0x587634(0x23f)]=_0x587634(0xce),_0x1d5beb[_0x2e0d24(0x22f,'!bZd')]=_0x2e0d24(0x12e,'UyYY');const headers=_0x1d5beb;async function getRecommendSheetTags(){const _0x2bc9bd=_0x587634,_0x1c80f5=_0x2e0d24,_0x14a1a7={'gdwYU':function(_0x4b4d18,_0x44768d){return _0x4b4d18(_0x44768d);},'TubyM':_0x1c80f5(0x102,'0M2*'),'iytGK':_0x2bc9bd(0x177)},_0xc3ccfa={};_0xc3ccfa[_0x2bc9bd(0x2f0)]='';const _0x276f30=_0xc3ccfa,_0x38d33d=_0x14a1a7[_0x2bc9bd(0x22c)](getParamsAndEnc,JSON[_0x2bc9bd(0x332)](_0x276f30)),_0xcaa474=qs[_0x1c80f5(0x18d,'%bPi')](_0x38d33d),_0x289a15={};_0x289a15[_0x1c80f5(0x29a,'Zqi!')]=_0x14a1a7[_0x1c80f5(0x1dd,'VLsL')],_0x289a15[_0x2bc9bd(0x18e)]=_0x14a1a7[_0x2bc9bd(0x289)],_0x289a15[_0x2bc9bd(0x11d)]=headers,_0x289a15[_0x1c80f5(0x22d,'GJLX')]=_0xcaa474;const _0x310b37=(await(0x0,axios_1[_0x1c80f5(0x18c,'%%tl')])(_0x289a15))[_0x1c80f5(0x249,'%bPi')],_0xc06de2=_0x310b37[_0x1c80f5(0xfb,'Z7bV')],_0x24fe23={},_0x5a0a81=Object[_0x2bc9bd(0x157)](_0xc06de2)[_0x2bc9bd(0x315)](_0x3f901f=>{const _0x2029d9=_0x1c80f5,_0x2726aa=_0x2bc9bd,_0x5130fb={};_0x5130fb[_0x2726aa(0x2a8)]=_0x3f901f[0x1],_0x5130fb[_0x2029d9(0x22d,'GJLX')]=[];const _0x2911ab=_0x5130fb;return _0x24fe23[_0x3f901f[0x0]]=_0x2911ab,_0x2911ab;}),_0x5ccac0=[];_0x310b37[_0x2bc9bd(0x161)][_0x2bc9bd(0x2a2)](_0x58eb5c=>{const _0x572d36=_0x2bc9bd,_0x6215a8=_0x1c80f5,_0x38780c={};_0x38780c['id']=_0x58eb5c[_0x6215a8(0x2b0,'G]cO')],_0x38780c[_0x572d36(0x2a8)]=_0x58eb5c[_0x6215a8(0x2d9,'%I9I')];const _0x17049f=_0x38780c;_0x58eb5c[_0x572d36(0x214)]&&_0x5ccac0[_0x572d36(0x124)](_0x17049f),_0x24fe23[_0x58eb5c[_0x572d36(0x17f)]][_0x6215a8(0x330,'O[XO')][_0x6215a8(0x347,'bzWh')](_0x17049f);});const _0x1cc552={};return _0x1cc552[_0x2bc9bd(0x32d)]=_0x5ccac0,_0x1cc552[_0x1c80f5(0x2c2,'XchG')]=_0x5a0a81,_0x1cc552;}async function getRecommendSheetsByTag(_0x37c187,_0x46a615){const _0x540b18=_0x2e0d24,_0x1e34e6=_0x587634,_0x360a60={'MNRag':_0x1e34e6(0x214),'yKOdo':function(_0x4c5809,_0x3e3d37){return _0x4c5809*_0x3e3d37;},'QJVhb':function(_0x570c36,_0x51ead1){return _0x570c36-_0x51ead1;},'yodKC':function(_0x10dd59,_0x371548){return _0x10dd59(_0x371548);},'WtlTC':_0x1e34e6(0x269),'yaYKq':_0x1e34e6(0x2dc),'uVXDG':function(_0x3eafb0,_0x306e62){return _0x3eafb0===_0x306e62;}},_0x35e18c=0x14,_0x332443={'cat':_0x37c187['id']||'全部','order':_0x360a60[_0x1e34e6(0x170)],'limit':_0x35e18c,'offset':_0x360a60[_0x1e34e6(0x24c)](_0x360a60[_0x540b18(0x12c,'GJLX')](_0x46a615,0x1),_0x35e18c),'total':!![],'csrf_token':''},_0x2c3f65=_0x360a60[_0x540b18(0x234,'R7qC')](getParamsAndEnc,JSON[_0x1e34e6(0x332)](_0x332443)),_0x256a71=qs[_0x1e34e6(0x332)](_0x2c3f65),_0x1fcb82={};_0x1fcb82[_0x1e34e6(0x220)]=_0x360a60[_0x1e34e6(0x186)],_0x1fcb82[_0x1e34e6(0x18e)]=_0x360a60[_0x540b18(0x149,'irD$')],_0x1fcb82[_0x540b18(0x1e4,'XchG')]=headers,_0x1fcb82[_0x540b18(0x309,'!I^6')]=_0x256a71;const _0x2e6354=(await(0x0,axios_1[_0x1e34e6(0x154)])(_0x1fcb82))[_0x1e34e6(0xca)],_0x2ab730=_0x2e6354[_0x540b18(0x221,'Kz7a')][_0x540b18(0x1c9,'xuWR')](_0x250ec5=>({'id':_0x250ec5['id'],'artist':_0x250ec5[_0x1e34e6(0xf7)][_0x1e34e6(0x30f)],'title':_0x250ec5[_0x1e34e6(0xf4)],'artwork':_0x250ec5[_0x1e34e6(0x107)],'playCount':_0x250ec5[_0x540b18(0x19d,'88Py')],'createUserId':_0x250ec5[_0x1e34e6(0x2cd)],'createTime':_0x250ec5[_0x540b18(0x25e,'%tuy')],'description':_0x250ec5[_0x540b18(0x1b5,'f[KR')]}));return{'isEnd':!_0x360a60[_0x1e34e6(0x21e)](_0x2e6354[_0x1e34e6(0x29f)],!![]),'data':_0x2ab730};}async function getMusicSheetInfo(_0x4da224,_0x890dd4){const _0x2073fe=_0x587634,_0x538793=_0x2e0d24,_0x535a27={'MyHHV':function(_0x572acb,_0x1f3ea6){return _0x572acb!==_0x1f3ea6;},'PrXaZ':_0x538793(0x2ec,'YJ9J'),'mACEQ':_0x538793(0x129,'f[KR'),'khPph':_0x538793(0x10e,'Kz7a'),'RzIeU':_0x538793(0x287,'nKHy'),'AJwlb':function(_0x21f4fc,_0x22f5cc){return _0x21f4fc*_0x22f5cc;},'IhAIv':function(_0x160bb4,_0x8dbc97){return _0x160bb4-_0x8dbc97;},'xHEHH':function(_0x46b9aa,_0x74c0e){return _0x46b9aa*_0x74c0e;},'RzGRo':function(_0x122ba4,_0x782f0b){return _0x122ba4(_0x782f0b);},'GpIkW':function(_0x2d3f86,_0x4d0e6f){return _0x2d3f86<=_0x4d0e6f;},'UQbnf':function(_0x1af53e,_0x14e38a){return _0x1af53e<=_0x14e38a;},'BmcRX':function(_0xd35f5a,_0x243824){return _0xd35f5a*_0x243824;}};let _0x2ff430=_0x4da224[_0x538793(0x318,'Zqi!')];if(!_0x2ff430){if(_0x535a27[_0x2073fe(0x195)](_0x535a27[_0x538793(0x247,'YJ9J')],_0x535a27[_0x538793(0x1fb,'miO*')]))_0x379c5a[_0x538793(0x333,'K1oE')](_0x35d0c2);else{const _0x386267=_0x4da224['id'],_0x5b81db={};_0x5b81db[_0x2073fe(0x1e2)]=_0x535a27[_0x2073fe(0x30a)],_0x5b81db[_0x2073fe(0x20c)]=_0x535a27[_0x2073fe(0x30a)],_0x5b81db[_0x538793(0xeb,'^mlU')]=_0x535a27[_0x538793(0x278,'^mlU')],_0x5b81db[_0x538793(0x19e,'Zqi!')]=_0x535a27[_0x2073fe(0x104)];const _0x1a63fe=_0x5b81db,_0x507940={};_0x507940[_0x538793(0x1e8,'%tuy')]=_0x1a63fe;const _0x395d70=(await axios_1[_0x2073fe(0x154)][_0x2073fe(0x155)](_0x538793(0x339,'n0rH')+_0x386267+_0x538793(0x268,'XchG'),_0x507940))[_0x538793(0xcd,'%I9I')];_0x2ff430=_0x395d70[_0x538793(0xf6,'%I9I')][_0x538793(0x311,'6d*m')][_0x2073fe(0x315)](_0x49575e=>_0x49575e['id']);}}const _0x11969a=0x28,_0x2c7a1c=_0x2ff430[_0x538793(0x1f3,'^As!')](_0x535a27[_0x538793(0x217,'VLsL')](_0x535a27[_0x538793(0x328,'%tuy')](_0x890dd4,0x1),_0x11969a),_0x535a27[_0x538793(0x2b9,'f&3W')](_0x890dd4,_0x11969a)),_0x462b5d=await _0x535a27[_0x538793(0x10c,'GhSS')](getValidMusicItems,_0x2c7a1c);let _0x30e45a={};if(_0x535a27[_0x2073fe(0x1bf)](_0x890dd4,0x1)){const _0x5eb92b={};_0x5eb92b[_0x538793(0x2e3,'xuWR')]=_0x2ff430,_0x30e45a=_0x5eb92b;}return Object[_0x538793(0x172,'GJRn')]({'isEnd':_0x535a27[_0x2073fe(0x23b)](_0x2ff430[_0x538793(0x18b,'GhSS')],_0x535a27[_0x2073fe(0x230)](_0x890dd4,_0x11969a)),'musicList':_0x462b5d},_0x30e45a);}const _0x3f5f3d={};_0x3f5f3d[_0x2e0d24(0x257,'irD$')]=[_0x587634(0x219),_0x2e0d24(0x15d,'Dhc7')],module[_0x2e0d24(0x1e1,'@PW6')]={'platform':_0x587634(0x1d0),'author':_0x587634(0x33a),'version':_0x2e0d24(0x15e,'R(@*'),'srcUrl':_0x2e0d24(0x323,'0M2*'),'cacheControl':_0x587634(0x2b6),'hints':_0x3f5f3d,'supportedSearchType':[_0x2e0d24(0x143,'54WQ'),_0x2e0d24(0x286,'R7qC'),_0x2e0d24(0x2fc,'^As!'),_0x2e0d24(0x1b7,'UyYY'),_0x587634(0xf0)],async 'search'(_0x3c54c0,_0x45ce83,_0x463e2a){const _0x220275=_0x587634,_0x1e1298=_0x2e0d24,_0x2d06e4={'DOetE':function(_0x3f36a8,_0x56e8c2,_0x32059e){return _0x3f36a8(_0x56e8c2,_0x32059e);},'UjPux':_0x1e1298(0x31a,'bzWh'),'ChcUc':function(_0x3a9457){return _0x3a9457();},'pbfZq':function(_0x325336,_0x4a213e,_0x56e5c1){return _0x325336(_0x4a213e,_0x56e5c1);},'GqaMK':function(_0x5de48a,_0x91ca1b){return _0x5de48a(_0x91ca1b);},'wKbtp':function(_0x3425d7,_0x2e3b6a){return _0x3425d7===_0x2e3b6a;},'ltlOS':function(_0x4cef23,_0x22fe64){return _0x4cef23===_0x22fe64;},'HqTxb':function(_0x2e5c06,_0x5150c3){return _0x2e5c06===_0x5150c3;},'uSSLs':function(_0x34c463,_0xd88529){return _0x34c463===_0xd88529;},'GnnyF':function(_0x3d09d3,_0x5b564d){return _0x3d09d3===_0x5b564d;},'wZGaE':function(_0x44ac19,_0x383671){return _0x44ac19===_0x383671;},'OwcpJ':function(_0x25ccdc,_0x2fc24c){return _0x25ccdc===_0x2fc24c;},'IFBQq':function(_0x1e98ca,_0x1ae3b8){return _0x1e98ca===_0x1ae3b8;},'LIiEC':function(_0x1d77e5,_0x13e929){return _0x1d77e5===_0x13e929;},'ygvPM':function(_0x56d89e,_0x557327){return _0x56d89e===_0x557327;},'VMQAw':_0x1e1298(0x22a,'FolK'),'BwQOr':function(_0x5c9890,_0x2f7861){return _0x5c9890===_0x2f7861;},'ijuuy':_0x220275(0x13e),'AxLkV':_0x1e1298(0x243,'%I9I'),'qCEEw':function(_0x24dfa8,_0x249839){return _0x24dfa8===_0x249839;},'ttkVL':_0x1e1298(0x118,'lz7s'),'YyQRl':function(_0x25b218,_0x30dcf5){return _0x25b218===_0x30dcf5;},'ormsP':_0x1e1298(0x342,'0zHf'),'ZTLqH':function(_0x4826fb,_0x5f48c4,_0x359d46){return _0x4826fb(_0x5f48c4,_0x359d46);},'DIPRK':_0x1e1298(0x2a5,'zcbi'),'dNJdz':function(_0x3356b8,_0x14f69a){return _0x3356b8!==_0x14f69a;},'TkFha':_0x220275(0x260),'PRBsp':_0x1e1298(0x137,'n0rH'),'JRuRj':function(_0xce6874,_0x514b4d){return _0xce6874===_0x514b4d;},'gdhJh':_0x220275(0xf0),'tFvKG':function(_0x33a5c0,_0x3bca9b,_0x504d9e){return _0x33a5c0(_0x3bca9b,_0x504d9e);}};if(_0x2d06e4[_0x220275(0x1a4)](_0x463e2a,_0x2d06e4[_0x220275(0x343)])){if(_0x2d06e4[_0x220275(0x294)](_0x2d06e4[_0x1e1298(0x255,'n0rH')],_0x2d06e4[_0x220275(0x2de)])){const _0x26c233=XvbWwA[_0x1e1298(0x2ad,'O[XO')](_0xc3a28b,_0x48bc64,XvbWwA[_0x220275(0x28b)]),_0xa8bc04=XvbWwA[_0x1e1298(0x300,'%tuy')](_0x5339f7),_0xec2d3d=XvbWwA[_0x220275(0xe9)](_0x17bf3e,_0x26c233,_0xa8bc04),_0x8358eb=XvbWwA[_0x1e1298(0x229,'irD$')](_0x4ba3d1,_0xa8bc04),_0x1a88f4={};return _0x1a88f4[_0x1e1298(0x27d,'xuWR')]=_0xec2d3d,_0x1a88f4[_0x220275(0x199)]=_0x8358eb,_0x1a88f4;}else return await _0x2d06e4[_0x1e1298(0x1d9,'JXG0')](searchMusic,_0x3c54c0,_0x45ce83);}if(_0x2d06e4[_0x220275(0x24a)](_0x463e2a,_0x2d06e4[_0x1e1298(0x33b,'GhSS')]))return await _0x2d06e4[_0x220275(0x1b6)](searchAlbum,_0x3c54c0,_0x45ce83);if(_0x2d06e4[_0x1e1298(0xf9,'6d*m')](_0x463e2a,_0x2d06e4[_0x1e1298(0x317,'Zqi!')]))return await _0x2d06e4[_0x220275(0x1e9)](searchArtist,_0x3c54c0,_0x45ce83);if(_0x2d06e4[_0x220275(0x2a1)](_0x463e2a,_0x2d06e4[_0x220275(0x304)])){if(_0x2d06e4[_0x220275(0x2cf)](_0x2d06e4[_0x220275(0x130)],_0x2d06e4[_0x220275(0x295)]))return await _0x2d06e4[_0x1e1298(0x261,'R7qC')](searchMusicSheet,_0x3c54c0,_0x45ce83);else{var _0x2987f3,_0x16d19f,_0x337f84,_0x14ab17;const _0x496f3c=_0x8635aa['al']||_0x398266[_0x220275(0x1dc)];return{'id':_0x17a0aa['id'],'artwork':XvbWwA[_0x220275(0x1f1)](_0x496f3c,null)||XvbWwA[_0x220275(0x1f1)](_0x496f3c,void 0x0)?void 0x0:_0x496f3c[_0x1e1298(0x2a6,'wwg(')],'title':_0x597073[_0x1e1298(0x329,'zcbi')],'artist':(_0x1bced9['ar']||_0x93b227[_0x220275(0x23e)])[0x0][_0x1e1298(0x179,'n0rH')],'album':XvbWwA[_0x220275(0xe3)](_0x496f3c,null)||XvbWwA[_0x1e1298(0x162,'YJ9J')](_0x496f3c,void 0x0)?void 0x0:_0x496f3c[_0x220275(0xf4)],'url':_0x1e1298(0xc9,'O[XO')+_0x5b6eb3['id']+_0x220275(0x1b2),'qualities':{'low':{'size':XvbWwA[_0x220275(0x34c)](_0x2987f3=_0x1b6014['l']||{},null)||XvbWwA[_0x1e1298(0xd6,'Abz%')](_0x2987f3,void 0x0)?void 0x0:_0x2987f3[_0x1e1298(0x279,'@PW6')]},'standard':{'size':XvbWwA[_0x220275(0x187)](_0x16d19f=_0x25fca9['m']||{},null)||XvbWwA[_0x1e1298(0x21a,'^[bq')](_0x16d19f,void 0x0)?void 0x0:_0x16d19f[_0x220275(0x1c8)]},'high':{'size':XvbWwA[_0x1e1298(0x2e5,'!bZd')](_0x337f84=_0x7c601f['h']||{},null)||XvbWwA[_0x1e1298(0x2c4,'R(@*')](_0x337f84,void 0x0)?void 0x0:_0x337f84[_0x1e1298(0x302,'6d*m')]},'super':{'size':XvbWwA[_0x1e1298(0x2e9,'88Py')](_0x14ab17=_0x12c5a8['sq']||{},null)||XvbWwA[_0x1e1298(0x159,'R7qC')](_0x14ab17,void 0x0)?void 0x0:_0x14ab17[_0x220275(0x1c8)]}},'copyrightId':XvbWwA[_0x1e1298(0x322,'zcbi')](_0x12f433,null)||XvbWwA[_0x1e1298(0x13d,'w2#F')](_0x591498,void 0x0)?void 0x0:_0x45191e[_0x1e1298(0x12d,'GJRn')]};}}if(_0x2d06e4[_0x220275(0x173)](_0x463e2a,_0x2d06e4[_0x1e1298(0x202,'cLJp')]))return await _0x2d06e4[_0x1e1298(0x1c1,'R(@*')](searchLyric,_0x3c54c0,_0x45ce83);},'getMediaSource':getMediaSource,'getMusicInfo':getMusicInfo,'getAlbumInfo':getAlbumInfo,'getLyric':getLyric,'getArtistWorks':getArtistWorks,'importMusicSheet':importMusicSheet,'getTopLists':getTopLists,'getTopListDetail':getTopListDetail,'getRecommendSheetTags':getRecommendSheetTags,'getMusicSheetInfo':getMusicSheetInfo,'getRecommendSheetsByTag':getRecommendSheetsByTag};
;
  return module.exports;
})();

try {
  __SOURCE_DEFS.ylqq = {label:"元力QQ", aliases:["元力qq","元力qq音乐","ylqq"]};
  __SOURCE_DEFS.ylwy = {label:"元力WY", aliases:["元力wy","元力网易云","ylwy"]};
  if (__SOURCE_ORDER.indexOf("ylqq") < 0) __SOURCE_ORDER.push("ylqq");
  if (__SOURCE_ORDER.indexOf("ylwy") < 0) __SOURCE_ORDER.push("ylwy");
} catch(e) {}
(function(){
  var PLAT = module.exports.platform;
  var prevSearch = module.exports.search;
  var prevMedia = module.exports.getMediaSource;
  var prevLyric = module.exports.getLyric;
  var NEW_PLUGINS = [
    { key: "ylqq", label: "元力QQ", mod: (typeof window !== "undefined" && window.__EX2_YLQQ_TMP) || __EX2_YLQQ, platform: "元力QQ" },
    { key: "ylwy", label: "元力WY", mod: (typeof window !== "undefined" && window.__EX2_YLWY_TMP) || __EX2_YLWY, platform: "元力WY" }
  ];
  var NEW_KEYS = ["ylqq","ylwy"];
  function ex2Norm(s){
    return String(s||"").toLowerCase()
      .replace(/[（(【\[].*?[）)】\]]/g,"")
      .replace(/[\s·•\-_/\\、,，。.!！?？"'“”‘’]+/g,"");
  }
  function ex2Score(c, target){
    var ct = ex2Norm(c && c.title), tt = ex2Norm(target && target.title);
    if (!ct || !tt) return -1;
    var sc = 0;
    if (ct === tt) sc += 100;
    else if (ct.indexOf(tt) >= 0 || tt.indexOf(ct) >= 0) sc += 60;
    else return -1;
    var ca = ex2Norm(c.artist), ta = ex2Norm(target.artist);
    if (ca && ta && (ca.indexOf(ta) >= 0 || ta.indexOf(ca) >= 0)) sc += 40;
    else if (ca && ta) sc -= 10;
    if (c.duration && target.duration && Math.abs(Number(c.duration)-Number(target.duration)) <= 8) sc += 15;
    return sc;
  }
  function ex2Pick(list, target){
    var best=null, bs=0;
    (list||[]).forEach(function(c){ var sc=ex2Score(c,target); if(sc>bs){bs=sc;best=c;} });
    return bs>=80?best:null;
  }
  function ex2Def(key){
    for (var i=0;i<NEW_PLUGINS.length;i++) if (NEW_PLUGINS[i].key === key) return NEW_PLUGINS[i];
    return null;
  }
  async function ex2SearchOne(def, query, page){
    var r = await def.mod.search(query, page||1, "music");
    var arr = (r && r.data) || [];
    var out = arr.map(function(x){
      var rawId = String(x.id != null ? x.id : "");
      return Object.assign({}, x, {
        id: def.key + "|" + rawId,
        lxId: rawId,
        source: def.key, lxSource: def.key, sourceId: rawId,
        platform: PLAT
      });
    });
    return { isEnd: r ? (r.isEnd !== false) : true, data: out };
  }
  async function ex2ResolveOne(def, item, quality){
    var rawId = String(item.sourceId || item.lxId || item.id || "").replace(new RegExp("^" + def.key + "\\|"), "");
    var clone = Object.assign({}, item, { id: rawId, platform: def.platform });
    var r = await def.mod.getMediaSource(clone, quality);
    if (!r || !r.url) throw new Error(def.label + "没有返回播放地址");
    r.from = def.label;
    return r;
  }
  function ex2Query(item){ return [item.title, item.artist].filter(Boolean).join(" "); }
  async function ex2FallbackNew(item, quality, skipKey){
    var enabled = __getEnabledSourceKeys();
    var q = ex2Query(item);
    for (var i=0;i<NEW_PLUGINS.length;i++){
      var d = NEW_PLUGINS[i];
      if (skipKey && d.key === skipKey) continue;
      if (enabled && enabled.indexOf(d.key) < 0) continue;
      try {
        var r = await d.mod.search(q, 1, "music");
        var c = ex2Pick((r && r.data) || [], item);
        if (c) return await ex2ResolveOne(d, Object.assign({}, c, { source: d.key, lxSource: d.key }), quality);
      } catch(_) {}
      try {
        var r2 = await d.mod.search(item.title || q, 1, "music");
        var c2 = ex2Pick((r2 && r2.data) || [], item);
        if (c2) return await ex2ResolveOne(d, Object.assign({}, c2, { source: d.key, lxSource: d.key }), quality);
      } catch(_) {}
    }
    return null;
  }
  module.exports.search = async function(query, page, type){
    if (type && type !== "music") return prevSearch(query, page, type);
    var enabled = __getEnabledSourceKeys();
    if (enabled && enabled.length === 0) return { isEnd: true, data: [] };
    var tasks = [];
    var wantPrev = !enabled || enabled.some(function(k){ return NEW_KEYS.indexOf(k) < 0; });
    if (wantPrev) tasks.push(prevSearch(query, page, type).catch(function(e){ console.warn("ex2 prev search", e && e.message); return { isEnd: true, data: [] }; }));
    for (var i=0;i<NEW_PLUGINS.length;i++){
      (function(def){
        if (!enabled || enabled.indexOf(def.key) >= 0) {
          tasks.push(ex2SearchOne(def, query, page||1).catch(function(e){ console.warn("ex2 " + def.key + " search", e && e.message); return { isEnd: true, data: [] }; }));
        }
      })(NEW_PLUGINS[i]);
    }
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
      try { if (typeof __tagItem === "function") __tagItem(it); } catch(e) {}
      var k = ex2Norm(it.title) + "|" + ex2Norm(it.artist);
      if (!seen[k]) { seen[k] = 1; out.push(it); }
    });
    return { isEnd: ended, data: out.slice(0, 260) };
  };
  module.exports.getMediaSource = async function(item, quality){
    item = item || {};
    var src = String(item.source || item.lxSource || "").toLowerCase();
    var enabled = __getEnabledSourceKeys();
    var def = ex2Def(src);
    if (def) {
      try { return await ex2ResolveOne(def, item, quality); }
      catch(e) {
        try { var fb = await ex2FallbackNew(item, quality, def.key); if (fb) return fb; } catch(_) {}
        if (!enabled || enabled.some(function(k){ return NEW_KEYS.indexOf(k) < 0; })) {
          try { return await prevMedia(item, quality); } catch(_) {}
        }
        throw e;
      }
    }
    try { return await prevMedia(item, quality); }
    catch(e) {
      try { var fb2 = await ex2FallbackNew(item, quality, null); if (fb2) return fb2; } catch(_) {}
      throw e;
    }
  };
  module.exports.getLyric = async function(item){
    item = item || {};
    var src = String(item.source || item.lxSource || "").toLowerCase();
    var def = ex2Def(src);
    if (def && typeof def.mod.getLyric === "function") {
      try {
        var rawId = String(item.sourceId || item.lxId || item.id || "").replace(new RegExp("^" + def.key + "\\|"), "");
        var clone = Object.assign({}, item, { id: rawId, platform: def.platform });
        var r = await def.mod.getLyric(clone);
        if (r) return r;
      } catch(e) {}
    }
    return await prevLyric(item);
  };
  module.exports.userVariables = [
    {
      key: "enabled_sources",
      name: "启用音源开关（数字编号）",
      hint: "留空=全部18源；填编号：1酷我 2QQ音乐 3网易云 4酷狗 5咪咕 6歌曲宝 7 5sing 8哔哩哔哩 9开心汽水 10猫耳FM 11华为音乐 12JOOX音乐 13街声 14荔枝FM 15CCTV听音 16番茄畅听 17元力QQ 18元力WY；多个用逗号(如 1,3，也支持 1-3)；填 0 或 关闭 = 全部停用不联网"
    }
  ];
  module.exports.version = "2.2.2";
  module.exports.description = "神·超级综合音源（18源聚合 v2.2.2）\n\n聚合 酷我·QQ音乐·网易云·酷狗·咪咕·歌曲宝·5sing·哔哩哔哩·开心汽水·猫耳FM·华为音乐·JOOX音乐·街声·荔枝FM·CCTV听音·番茄畅听·元力QQ·元力WY，共 18 个源。\n每条结果的专辑列最前面会显示「神·来源」，如 神·酷我、神·网易云、神·元力QQ。\n\n来源开关：插件变量「启用音源开关（数字编号）」留空=全部；填 1-18 只搜对应源：1酷我 2QQ音乐 3网易云 4酷狗 5咪咕 6歌曲宝 7 5sing 8哔哩哔哩 9开心汽水 10猫耳FM 11华为音乐 12JOOX音乐 13街声 14荔枝FM 15CCTV听音 16番茄畅听 17元力QQ 18元力WY；多个用逗号(如 1,3)或范围(如 1-3)；填 0 或 关闭=全部停用不联网。\n\n说明：只抓公开可访问的搜索结果，不能保证 100% 所有歌都能播；VIP/版权下架或无公开音源的曲目仍可能失败。";
})();
