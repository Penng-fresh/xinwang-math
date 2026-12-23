// 答题卡上传（家长端入口）
//
// 只做「收」：把原件完整收下来，老师能看、能下载。
// 页面上不出现任何还没落地的能力描述，也不解释产品进度。
//
// 几个刻意的选择：
//   1) 名字手填，系统按「班级 + 姓名」认领。不预导名单有两层考虑：
//      老师不用每次接新班录 60 个名字；家长也看不到全班其他孩子的姓名。
//   2) 考试必选，而且只有建班时预置的四场：第一次月考、期中、第二次月考、期末。
//      不设「未指定」—— 那种答卷按考试筛永远出不来，"这场谁没交"会冤枉人。
//      也不替家长默认勾第一场：默默算成月考比不填更难发现。
//   2b) 学校必填。将来同一所学校的统一考试用同一份卷子，标准能复用；
//      少一个学校字段，每份卷子都得单独建标准。这一层不向家长解释。
//   3) 照片压到 ~50 万字符一张（2000px 长边、约 170dpi）。答题卡上的字
//      和红笔批改都要看得清，不能像作业检查那样压到 900px。
//   4) 记一台设备上次选的学生。一个家长通常只管一个孩子，
//      第二次再传不该从选学校重新点一遍。

import { useEffect, useRef, useState } from "react";
import {
  compressImageFile,
  isLikelyImageFile,
  autoOrientImageItems,
  rotateImageDataUrl,
} from "../utils/compressImage.js";

// 年级顺序固定，不按字典序（否则"初三"会排到"初一"前面）
const GRADES = ["初一", "初二", "初三"];

// 支持通过链接参数 ?grade=g7 / g8 / g9 自动锁定年级，防止家长漏选把八年级传到初一
function parseUrlGrade() {
  try {
    const raw = (new URLSearchParams(window.location.search).get("grade") || "").trim().toLowerCase();
    if (raw === "g7" || raw === "7" || raw === "初一" || raw === "七年级") return "初一";
    if (raw === "g8" || raw === "8" || raw === "初二" || raw === "八年级") return "初二";
    if (raw === "g9" || raw === "9" || raw === "初三" || raw === "九年级") return "初三";
  } catch (_) {}
  return "";
}

function gradesOf(groups) {
  const has = new Set((groups || []).map((g) => g.grade).filter(Boolean));
  return GRADES.filter((g) => has.has(g)).concat([...has].filter((g) => !GRADES.includes(g)));
}

const C = {
  dark: "#2a2218",
  card: "#fff",
  soft: "#faf6ee",
  accent: "#e8a030",
  line: "#e8d0a0",
  dim: "#a08060",
  cream: "#f0e8d0"
};

// 学校用「下拉选 + 其他学校手填」，和上一版独立上传页保持一致。
// 下拉里放这批固定校名，加这台手机记过的学校，最后一项留给名单外的学校。
// 走下拉是为了避免「宝一中 / 宝鸡市第一中学」被当成两所学校。
const OTHER_SCHOOL = "__other__";
const FIXED_SCHOOLS = [
  "宝一中", "新建路中学", "新福园中学", "高新中学", "渭滨一校",
  "金陵中学", "三迪中学", "店子街中学", "铁五处中学",
  "烽火中学"
];

// 下拉里已有的学校就选它；不在名单里的，落到「其他学校」并把手填框填上。
function pickSchool(value, list) {
  const s = String(value || "").trim();
  if (!s) return { pick: "", other: "" };
  if ((list || FIXED_SCHOOLS).indexOf(s) >= 0) return { pick: s, other: "" };
  return { pick: OTHER_SCHOOL, other: s };
}

// 这台设备上输过的孩子：[{gid, name, sid, school, at}]，最多存 10 条。
// 只存在家长自己的手机里，服务端不返回任何名单 —— 所以既要让老家长零打字，
// 又不能让任何人的名字被别人看见，只能靠这个。
// school 也记在这里：家长第二次传就不用再填一遍孩子的学校。
const PEOPLE_KEY = "xw_sheet_people";

function loadPeople() {
  try {
    const v = JSON.parse(localStorage.getItem(PEOPLE_KEY) || "[]");
    if (!Array.isArray(v)) return [];
    return v.filter((p) => p && p.gid && p.name);
  } catch (_) {
    return [];
  }
}

function savePerson(p) {
  try {
    const list = loadPeople().filter((x) => !(x.gid === p.gid && x.name === p.name));
    list.unshift({ gid: p.gid, name: p.name, sid: p.sid || "", school: p.school || "", at: Date.now() });
    localStorage.setItem(PEOPLE_KEY, JSON.stringify(list.slice(0, 10)));
  } catch (_) {}
}

// 单张图 base64 字符数上限。Vercel 函数请求体 4.5MB，三张 70 万字符约 2.1MB，
// 留足余量；同时 70 万字符（≈52 万字节）的 JPEG 存一份也不至于太贵。
const BUDGET = 700000;
// 一份答题卡六到八页是常态，一页一张才看得清，所以给到 9。
const MAX_SHOTS = 9;
// 一次请求能装的总量。服务端上限 360 万字符，这里留点余量；
// 装不下就让家长先传这些，再点一次传剩下的（服务端本来就允许同一学生多次提交）。
const TOTAL_BUDGET = 3200000;
// 整份拼成一张的长图，一页只占几百像素，体积主要浪费在宽度上，
// 所以单独给一个更高的额度，不然会被压到更看不清。
const STRIP_BUDGET = 1400000;

// 智学网 App「分享 → 微信」出来的那份 PDF，就是孩子答题卡的扫描件：
// 正、清晰、每块的红笔得分都在上面。它比家长举着手机拍强得多，
// 所以必须收。但 PDF 在浏览器里没法像照片那样重编码，只能整份塞进去，
// 所以单独给一个体积上限，超了就明确告诉家长，不要静悄悄传失败。
const PDF_MAX_BYTES = 2 * 1024 * 1024;

function readImage(file) {
  return new Promise((resolve, reject) => {
    if (!file || !String(file.type || "").startsWith("image/")) {
      return reject(new Error("选的是图片吗？点「拍照」或者从相册里选一张"));
    }
    const fr = new FileReader();
    fr.onerror = () => reject(new Error("这张图片读不出来，换一张试试"));
    fr.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error("这张图片打不开，可能不是常见格式，换一张试试"));
      img.onload = () => resolve(img);
      img.src = e.target.result;
    };
    fr.readAsDataURL(file);
  });
}

async function encodeAt(img, maxSide, quality) {
  let w = img.width;
  let h = img.height;
  if (w > maxSide || h > maxSide) {
    if (w > h) {
      h = Math.round((h * maxSide) / w);
      w = maxSide;
    } else {
      w = Math.round((w * maxSide) / h);
      h = maxSide;
    }
  }
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext("2d");
  // 透明背景转 JPEG 会变黑，先铺白底
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  const blob = await new Promise((r) => cv.toBlob(r, "image/jpeg", quality));
  if (!blob) throw new Error("图片压缩失败，换一张试试");
  const dataUrl = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = (e) => resolve(e.target.result);
    fr.onerror = () => reject(new Error("图片压缩后读取失败"));
    fr.readAsDataURL(blob);
  });
  return { data: String(dataUrl).split(",")[1] || "", preview: dataUrl, bytes: blob.size };
}

async function compressSheet(file) {
  if (!isLikelyImageFile(file)) {
    throw new Error("选的是图片吗？点「拍照」或者从相册里选一张");
  }
  const res = await compressImageFile(file, { maxSide: 1800, quality: 0.78 });
  const w = res.width || 0;
  const h = res.height || 0;
  const strip = w > 0 && h > 0 && w / h > 2.2;
  return {
    data: res.data,
    preview: res.dataUrl,
    bytes: Math.round((res.data.length * 3) / 4),
    srcW: w,
    srcH: h,
    strip,
  };
}

// 家长端基础题初步提示展示卡（提交成功页与「我的提交」共用）
function BasicFeedbackCard({ state, onRetake, onRetry }) {
  if (!state) return null;
  if (state.loading) {
    return (
      <div style={{ marginTop: 16, background: "#f4f7fc", border: "1px solid #c8d8f0", borderRadius: 12, padding: "14px 14px", textAlign: "left", fontSize: 13, color: "#34507a", lineHeight: 1.8 }}>
        <b>正在对照原卷帮您看看基础题的明显问题…</b>
        <div style={{ fontSize: 12, color: "#5a7296", marginTop: 4 }}>
          大约需要 15～25 秒（只看基础题，不碰压轴题），原件已经安全收好了。
        </div>
      </div>
    );
  }
  if (state.error) {
    return (
      <div style={{ marginTop: 16, background: "#fdf3dc", border: "1px solid #e8c870", borderRadius: 12, padding: "12px 14px", textAlign: "left", fontSize: 12.5, color: "#7a5a20", lineHeight: 1.8 }}>
        <div>基础题初筛暂时没跑出来：{state.error}</div>
        {onRetry && (
          <button
            onClick={onRetry}
            style={{ marginTop: 8, background: "#fff", border: "1px solid #e0c070", color: "#7a5a20", borderRadius: 8, padding: "5px 12px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
          >
            再试一次
          </button>
        )}
      </div>
    );
  }
  if (state.status === "waiting_paper" || state.status === "pdf_skip") {
    return (
      <div style={{ marginTop: 16, background: "#f0f7ff", border: "1px solid #b8d8f0", borderRadius: 12, padding: "13px 14px", textAlign: "left", fontSize: 12.5, color: "#2a5a80", lineHeight: 1.85 }}>
        {state.message}
      </div>
    );
  }
  const fb = state.feedback;
  if (!fb) return null;
  const confirmed = Array.isArray(fb.confirmedIssues) ? fb.confirmedIssues : [];
  const uncertain = Array.isArray(fb.uncertainItems) ? fb.uncertainItems : [];

  return (
    <div style={{ marginTop: 16, background: "#faf6ee", border: "1px solid #e0d0b0", borderRadius: 12, padding: "14px 14px", textAlign: "left" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
        <span style={{ fontSize: 13.5, fontWeight: 700, color: "#2a2218" }}>AI 基础题初步提示</span>
        <span style={{ fontSize: 11, color: "#8a7a5a" }}>仅看基础题 · 不含压轴题</span>
      </div>

      {fb.summary && (
        <div style={{ fontSize: 13, color: "#3a2e20", lineHeight: 1.8, marginBottom: 10 }}>
          {fb.summary}
        </div>
      )}

      {confirmed.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: uncertain.length > 0 ? 10 : 8 }}>
          {confirmed.map((item, idx) => {
            const cat = item.category || "";
            const catStyle = cat.includes("概念")
              ? { bg: "#fde8e8", color: "#a83030", bd: "#f0b0b0" }
              : cat.includes("熟练")
                ? { bg: "#fdf3dc", color: "#9a6010", bd: "#e8c878" }
                : cat.includes("规范") || cat.includes("跳步")
                  ? { bg: "#f3e8fc", color: "#6a309a", bd: "#d0b0e8" }
                  : { bg: "#e8f2fc", color: "#285a8a", bd: "#b0d0ec" };
            return (
              <div key={idx} style={{ background: "#fff", border: "1px solid #e8d0a0", borderRadius: 9, padding: "9px 11px", fontSize: 12.5, lineHeight: 1.75 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span style={{ fontWeight: 700, color: "#2a2218" }}>{item.question}</span>
                  {cat && (
                    <span style={{ background: catStyle.bg, color: catStyle.color, border: "1px solid " + catStyle.bd, borderRadius: 6, padding: "0 7px", fontSize: 11, fontWeight: 600 }}>
                      {cat}
                    </span>
                  )}
                </div>
                <div style={{ color: "#3a2e20", marginTop: 3 }}>{item.issue}</div>
                {item.tip && <div style={{ color: "#6a5a3a", fontSize: 12, marginTop: 3 }}>注意：{item.tip}</div>}
              </div>
            );
          })}
        </div>
      )}

      {uncertain.length > 0 && (
        <div style={{ background: "#fdf3dc", border: "1px solid #e8c870", borderRadius: 9, padding: "10px 11px", fontSize: 12, color: "#7a5a20", lineHeight: 1.75, marginBottom: 8 }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>以下地方照片不够清晰或拿不准（未强行判断）：</div>
          {uncertain.map((u, idx) => (
            <div key={idx} style={{ marginTop: idx > 0 ? 4 : 0 }}>
              · <b>{u.question}</b>：{u.reason}
            </div>
          ))}
          {onRetake && (
            <button
              onClick={onRetake}
              style={{ marginTop: 8, background: "#fff", border: "1px solid #d8b460", color: "#6a4a10", borderRadius: 8, padding: "5px 12px", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
            >
              📷 换个角度补拍清晰照片
            </button>
          )}
        </div>
      )}

      {uncertain.length === 0 && fb.needRetake && onRetake && (
        <div style={{ marginBottom: 8 }}>
          <button
            onClick={onRetake}
            style={{ background: "#fff", border: "1px solid #d8b460", color: "#6a4a10", borderRadius: 8, padding: "6px 12px", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
          >
            📷 换个角度补拍清晰照片
          </button>
        </div>
      )}

      <div style={{ fontSize: 11.5, color: "#8a7a5a", lineHeight: 1.7, marginTop: 6 }}>
        说明：受当前技术条件限制，AI 只挑卷面上老师标了错号或扣分的基础题做初步提醒，没标对错的选择题和难题暂未列出；仅供参考，彭老师会在后台看原卷，有疑问随时私信。
      </div>
    </div>
  );
}

// PDF 不压缩，原样转 base64。能不能传得上去，取决于原文件多大，
// 所以先量体积再决定，而不是压完才发现超了。
function readPdf(file) {
  return new Promise((resolve, reject) => {
    if (file.size > PDF_MAX_BYTES) {
      return reject(
        new Error(
          `这份 PDF 有 ${(file.size / 1024 / 1024).toFixed(1)}MB，超过 2MB 传不了。点开 PDF 选「打印/另存」重存一份小的，或者直接拍答题卡。`
        )
      );
    }
    const fr = new FileReader();
    fr.onerror = () => reject(new Error("这份 PDF 读不出来，换一份试试"));
    fr.onload = (e) => {
      const dataUrl = e.target.result;
      resolve({
        kind: "pdf",
        data: String(dataUrl).split(",")[1] || "",
        bytes: file.size,
        name: file.name || "答题卡.pdf"
      });
    };
    fr.readAsDataURL(file);
  });
}

const labelStyle = { fontSize: 12, color: C.dim, marginBottom: 6, letterSpacing: 1 };

const controlStyle = {
  width: "100%",
  boxSizing: "border-box",
  padding: "12px 12px",
  fontSize: 16, // 小于 16px 时 iOS 会自动放大页面
  fontFamily: "inherit",
  color: C.dark,
  background: "#fff",
  border: "1px solid " + C.line,
  borderRadius: 10,
  outline: "none"
};

function Sel({ label, value, onChange, disabled, children }) {
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={labelStyle}>{label}</div>
      <div style={{ position: "relative" }}>
        <select
          value={value}
          onChange={onChange}
          disabled={disabled}
          style={{ ...controlStyle, appearance: "none", WebkitAppearance: "none", paddingRight: 34, color: value ? C.dark : "#a09480" }}
        >
          {children}
        </select>
        <span style={{ position: "absolute", right: 13, top: "50%", transform: "translateY(-50%)", color: "#b8a888", fontSize: 10, pointerEvents: "none" }}>▼</span>
      </div>
    </div>
  );
}

export default function ExamUpload({ mode = "parent", onUploaded }) {
  const [catalog, setCatalog] = useState(null); // null = 读取中
  const [lockedGrade, setLockedGrade] = useState(""); // URL 带 ?grade=g7/g8/g9 时锁定年级
  const [grade, setGrade] = useState(""); // 家长端年级筛选（补习班班有多个年级时才出现）
  const [gid, setGid] = useState("");
  const [sid, setSid] = useState("");
  const [name, setName] = useState("");
  // 孩子读哪所学校：学生属性，不是分组。下拉选已有的，名单外的选「其他学校」手填。
  // 必填 —— 同一所学校的统一考试用同一份卷子，标准能复用。
  const [schoolPick, setSchoolPick] = useState("");
  const [schoolOther, setSchoolOther] = useState("");
  const [people, setPeople] = useState([]);
  const [exams, setExams] = useState([]);
  const [examId, setExamId] = useState("");
  const [shots, setShots] = useState([]);
  const [dragOver, setDragOver] = useState(false);
  const [note, setNote] = useState("");
  // 家长看纸质答题卡报的总分。空着也能传 —— 有的学校不让拍照带走，
  // 或者分数还没出来，不能因为填不了分就卡住原件收集。
  const [score, setScore] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [done, setDone] = useState(null);
  const [mine, setMine] = useState(null);
  const [loadErr, setLoadErr] = useState("");

  // 同校原卷众包征集状态（仅家长端）
  const [paperCheck, setPaperCheck] = useState(null); // null | { checking, hasPaper, count, source }
  const [skipPaper, setSkipPaper] = useState(false);
  const [paperShots, setPaperShots] = useState([]);
  // 基础题 AI 初步反馈（提交后自动展示，或从历史提交点开查看）
  const [basicFb, setBasicFb] = useState(null);
  const [mineFbId, setMineFbId] = useState("");
  const [mineFbState, setMineFbState] = useState(null);

  const camRef = useRef(null);
  const fileRef = useRef(null);
  const paperCamRef = useRef(null);
  const paperFileRef = useRef(null);

  // ── 读班级目录（顺带恢复上次选的学生）──
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await fetch("/api/roster?view=catalog");
        const d = await r.json().catch(() => ({}));
        if (!alive) return;
        if (!r.ok) throw new Error(d?.error || "读取班级失败");
        const schools = Array.isArray(d.schools) ? d.schools : [];
        setCatalog(schools);

        // 补习班的班不按学校拆，把目录里所有分组摊平，家长按年级 → 班级选。
        const allGroups = schools.flatMap((s) => s.groups || []);
        const list = loadPeople();
        setPeople(list);
        // 若链接带了 ?grade=g7/g8/g9，优先锁定到该年级，避免家长误传到默认的初一。
        const urlGrade = mode === "parent" ? parseUrlGrade() : "";
        const urlGroup = urlGrade ? allGroups.find((g) => g.grade === urlGrade) : null;
        if (urlGroup) {
          setLockedGrade(urlGrade);
          setGrade(urlGroup.grade);
          setGid(urlGroup.gid);
          const sameGradeLast = list.find((p) => {
            const grp = allGroups.find((g) => g.gid === p.gid);
            return grp && grp.grade === urlGrade;
          });
          if (sameGradeLast) {
            setGid(sameGradeLast.gid);
            setName(sameGradeLast.name);
            const r = pickSchool(sameGradeLast.school, [...new Set([...FIXED_SCHOOLS, ...list.map((p) => p.school).filter(Boolean)])]);
            setSchoolPick(r.pick);
            setSchoolOther(r.other);
            if (sameGradeLast.sid) setSid(sameGradeLast.sid);
          }
          return;
        }
        // 默认落到第一个年级的第一个班，别让家长一进来面对一串空下拉。
        const firstGrade = gradesOf(allGroups)[0] || "";
        const firstGroup = allGroups.find((g) => g.grade === firstGrade) || allGroups[0];
        setGrade(firstGroup?.grade || "");
        setGid(firstGroup?.gid || "");
        if (list.length === 0) return;
        // 恢复最近一次用的班级和名字。班级可能已经被删了，先确认还在目录里。
        const last = list.find((p) => allGroups.some((g) => g.gid === p.gid));
        if (!last) return;
        const lastGroup = allGroups.find((g) => g.gid === last.gid);
        setGrade(lastGroup?.grade || "");
        setGid(last.gid);
        setName(last.name);
        {
          const r = pickSchool(last.school, [...new Set([...FIXED_SCHOOLS, ...list.map((p) => p.school).filter(Boolean)])]);
          setSchoolPick(r.pick);
          setSchoolOther(r.other);
        }
        if (last.sid) setSid(last.sid);
      } catch (e) {
        if (!alive) return;
        setCatalog([]);
        setLoadErr(e.message || "读取班级失败");
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // ── 选了班级：读这个班开放中的考试（不再拉名单）──
  useEffect(() => {
    if (!gid) {
      setExams([]);
      return;
    }
    let alive = true;
    (async () => {
      try {
        const r2 = await fetch("/api/exams?view=open&gid=" + encodeURIComponent(gid));
        const d2 = await r2.json().catch(() => ({}));
        if (!alive) return;
        const openExams = Array.isArray(d2.exams) ? d2.exams : [];
        setExams(openExams);
        // 必选，不替家长默认勾第一场。默认勾上等于悄悄把月考算成期中，
        // 而且家长不会发现 —— 选错一场比没选更糟。
        setExamId((cur) => (cur && openExams.some((e) => e.id === cur) ? cur : ""));
      } catch (_) {
        if (!alive) return;
        setExams([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [gid]);

  // ── 名字变了：本机记过的（同班同名）直接用 sid，没记过就交给服务端认领 ──
  useEffect(() => {
    if (!gid || !name) {
      setSid("");
      return;
    }
    const hit = people.find((p) => p.gid === gid && p.name === name);
    setSid(hit?.sid || "");
  }, [gid, name, people]);

  // ── 这个学生之前传过几份 ──
  useEffect(() => {
    setMine(null);
    if (!sid) return;
    let alive = true;
    (async () => {
      try {
        const r = await fetch("/api/answer-sheets?view=mine&sid=" + encodeURIComponent(sid));
        const d = await r.json().catch(() => ({}));
        if (alive && r.ok) setMine(d);
      } catch (_) {}
    })();
    return () => {
      alive = false;
    };
  }, [sid, done]);

  // 订阅班是补习班的班，不按学校拆。学校只是学生身上的一个属性。
  // 所以把目录里所有分组摊平，家长直接按年级 → 班级选。
  const allGroups = (catalog || []).flatMap((s) => s.groups || []);
  const gradeOptions = gradesOf(allGroups);
  const classList = allGroups.filter((g) => !grade || g.grade === grade);
  // 学校下拉 = 固定校名 + 这台设备记过的学校（去重，固定名单在前）。
  // 不拉全班名单 —— 家长端看不到别的孩子的信息。
  const schoolOptions = [...new Set([...FIXED_SCHOOLS, ...people.map((p) => p.school).filter(Boolean)])];
  // 提交用的最终校名：选了「其他学校」就取手填框，否则取下拉值。
  const studentSchool = (schoolPick === OTHER_SCHOOL ? schoolOther : schoolPick).trim();

  // ── 选好学校和考试后，悄悄查一下后台是否已有该校原卷 ──
  useEffect(() => {
    if (mode !== "parent" || !examId || !studentSchool) {
      setPaperCheck(null);
      setSkipPaper(false);
      setPaperShots([]);
      return;
    }
    let alive = true;
    setPaperCheck({ checking: true, hasPaper: false, count: 0, source: "" });
    setSkipPaper(false);
    setPaperShots([]);
    (async () => {
      try {
        const r = await fetch(
          `/api/exams?view=hasSchoolPaper&examId=${encodeURIComponent(examId)}&school=${encodeURIComponent(studentSchool)}`
        );
        const d = await r.json().catch(() => ({}));
        if (!alive) return;
        if (r.ok && d.ok) {
          setPaperCheck({ checking: false, hasPaper: !!d.hasPaper, count: d.count || 0, source: d.source || "" });
        } else {
          setPaperCheck(null);
        }
      } catch (_) {
        if (alive) setPaperCheck(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [mode, examId, studentSchool]);

  const addPaperFiles = async (files) => {
    const arr = Array.from(files || []).filter(isLikelyImageFile);
    if (arr.length === 0) return;
    setErr("");
    if (paperShots.length >= 6) {
      setErr("原卷最多上传 6 页。");
      return;
    }
    const next = [];
    const totalWill = Math.min(6, paperShots.length + arr.length);
    const maxSide = totalWill <= 2 ? 1700 : totalWill <= 4 ? 1450 : 1280;
    const quality = totalWill <= 2 ? 0.76 : totalWill <= 4 ? 0.68 : 0.62;
    try {
      for (let i = 0; i < arr.length && paperShots.length + next.length < 6; i++) {
        setBusy(`正在压缩原卷第 ${i + 1} 页…`);
        const res = await compressImageFile(arr[i], { maxSide, quality });
        next.push({
          data: res.data,
          preview: res.preview || res.dataUrl,
          bytes: Math.round((res.data.length * 3) / 4),
        });
      }
      const oriented = await autoOrientImageItems(next, {
        onProgress: (msg) => setBusy(msg),
        quality,
      });
      setPaperShots((cur) => [...cur, ...oriented]);
    } catch (e) {
      setErr(e.message || "原卷图片处理失败");
    } finally {
      setBusy("");
    }
  };

  const triggerBasicFeedback = async (sheetId, studentSid, setter) => {
    setter({ loading: true });
    try {
      const r = await fetch("/api/analysis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "basicFeedback", id: sheetId, sid: studentSid }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error || "初筛服务繁忙");
      setter({
        loading: false,
        status: d.status,
        message: d.message || "",
        feedback: d.feedback || null,
      });
    } catch (e) {
      setter({ loading: false, error: e.message || "网络波动" });
    }
  };
  // 这台设备在这个班输过的名字。别的家长的名字永远不会出现在这里 ——
  // 数据只在本地，服务端根本不返回名单。
  const sameGid = gid ? people.filter((p) => p.gid === gid) : [];

  const addFiles = async (files) => {
    const arr = Array.from(files || []);
    if (arr.length === 0) return;
    setErr("");
    if (shots.length >= MAX_SHOTS) {
      setErr(`最多 ${MAX_SHOTS} 份。答题卡有几页就传几页，但一页一张。`);
      return;
    }
    let used = shots.reduce((n, s) => n + s.data.length, 0);
    const next = [];
    let skipped = 0;
    try {
      for (let i = 0; i < arr.length; i++) {
        if (shots.length + next.length >= MAX_SHOTS) {
          skipped += arr.length - i;
          break;
        }
        const f = arr[i];
        setBusy(`正在处理第 ${i + 1} 份（共 ${arr.length} 份）…`);
        const item =
          String(f.type || "") === "application/pdf" || /\.pdf$/i.test(f.name || "")
            ? await readPdf(f)
            : { ...(await compressSheet(f)), kind: "image" };
        if (used + item.data.length > TOTAL_BUDGET) {
          skipped += arr.length - i;
          break;
        }
        used += item.data.length;
        next.push(item);
      }
      // 仅对图片自动判向扶正，PDF 保持原样
      const imgIndices = [];
      const imgBatch = [];
      next.forEach((it, idx) => {
        if (it.kind === "image") {
          imgIndices.push(idx);
          imgBatch.push(it);
        }
      });
      if (imgBatch.length > 0) {
        const orientedImgs = await autoOrientImageItems(imgBatch, {
          onProgress: (msg) => setBusy(msg),
          quality: 0.78,
        });
        orientedImgs.forEach((im, k) => {
          next[imgIndices[k]] = im;
        });
      }
      setShots((cur) => [...cur, ...next]);
      if (skipped > 0) {
        setErr(`一次装不下 ${skipped} 份。先把这些传上去，传完再点一次传剩下的，都会挂到同一个孩子名下。`);
      }
    } catch (e) {
      setErr(e.message || "文件处理失败");
    } finally {
      setBusy("");
    }
  };

  const submit = async () => {
    setErr("");
    if (!gid) return setErr("先选班级");
    if (!name.trim()) return setErr("先填孩子的姓名");
    if (!studentSchool.trim()) return setErr("先填孩子读哪所学校");
    if (!examId) return setErr("先选这次是哪场考试");
    if (shots.length === 0) return setErr("还没选答题卡");
    if (String(score).trim() && !/^\d{1,3}(\.\d)?$/.test(String(score).trim())) {
      return setErr("分数填成数字就行，比如 108 或 108.5");
    }
    setBusy("正在上传…");
    try {
      // 如果同校首位家长顺手拍了原卷，先单独上传原卷（避免与答题卡合在同一个 4.5MB 请求体里超限）
      if (mode === "parent" && paperShots.length > 0 && !paperCheck?.hasPaper) {
        setBusy("正在上传学校原卷…");
        try {
          const pr = await fetch("/api/exams", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "uploadSchoolPaperParent",
              examId,
              gid,
              school: studentSchool.trim(),
              images: paperShots.map((s) => ({ data: s.data, mediaType: "image/jpeg" })),
            }),
          });
          if (pr.ok) {
            setPaperCheck({ checking: false, hasPaper: true, count: paperShots.length, source: "parent" });
          }
        } catch (_) {}
        setBusy("正在上传答题卡…");
      }

      const r = await fetch("/api/answer-sheets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gid,
          // 本机记过就带 sid（最快最准）；没记过只给名字，服务端按「班级+姓名」认领或新建
          sid: sid || "",
          studentName: sid ? "" : name.trim(),
          // 学校记在学生身上，将来 AI 按同一所学校的卷子分析时用。
          studentSchool: studentSchool.trim(),
          examId: examId || "",
          note,
          source: mode,
          images: shots.map((s) => ({
            data: s.data,
            mediaType: s.kind === "pdf" ? "application/pdf" : "image/jpeg"
          }))
        })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.error) throw new Error(d?.error || r.statusText);
      if (d.sid) {
        setSid(d.sid);
        savePerson({ gid, name: d.studentName || name.trim(), sid: d.sid, school: studentSchool.trim() });
        setPeople(loadPeople());
      }
      setDone(d);

      // 后台核卷（老师端用）。这一层不出现在家长页面上：
      // 服务端上传函数里 fire-and-forget 会被 Vercel 冻结，实测 90 秒都没生成记录；
      // 这里另开一个请求让它自己跑完。不 await，家长先看到回执。
      if (d.analyzing && d.id && d.sid) {
        fetch("/api/analysis", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: d.id, sid: d.sid })
        }).catch(() => {});
      }

      // 分数单独存。答题卡已经传上去了，就算这一步失败也不能让用户以为没传成 ——
      // 分数随时能补，原件补不回来。所以这里的错误只记下来，不抛给上传流程。
      let scoreSaved = false;
      if (String(score).trim()) {
        try {
          const sr = await fetch("/api/scores", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ gid, sid: d.sid, examId, score: Number(score), source: mode })
          });
          const sd = await sr.json().catch(() => ({}));
          scoreSaved = sr.ok && !!sd.ok;
        } catch (_) {}
      }

      setDone({
        ...d,
        scoreSaved,
        scoreWanted: !!String(score).trim(),
        parentScore: String(score).trim() ? Number(score) : null
      });
      setShots([]);
      setPaperShots([]);
      setNote("");
      setScore("");
      if (mode === "parent" && d.id && d.sid) {
        triggerBasicFeedback(d.id, d.sid, setBasicFb);
      } else {
        setBasicFb(null);
      }
      if (onUploaded) onUploaded();
    } catch (e) {
      const isNet = /Load failed|Failed to fetch|NetworkError|network error/i.test(e.message || "");
      setErr(
        isNet
          ? "网络断了，答题卡没传上来。换个信号好一点的地方（比如靠近路由器、或者切到流量）再点一次。"
          : e.message
      );
    } finally {
      setBusy("");
    }
  };

  // ══════════ 上传成功 ══════════
  if (done) {
    return (
      <div style={{ background: C.card, borderRadius: 14, border: "1px solid " + C.line, padding: "26px 20px", textAlign: "center" }}>
        <div style={{ width: 54, height: 54, borderRadius: 27, background: "#e8f5e0", color: "#3a8a3a", fontSize: 26, lineHeight: "54px", margin: "0 auto 14px" }}>✓</div>
        <div style={{ fontSize: 17, fontWeight: 700, color: C.dark, marginBottom: 8 }}>答题卡已提交</div>
        <div style={{ fontSize: 13.5, color: "#5a4a30", lineHeight: 1.9 }}>
          {done.studentName}
          {done.examName ? " · " + done.examName : " · 未指定考试"} · {done.imageCount} 份
        </div>
        <div style={{ fontSize: 12.5, color: C.dim, lineHeight: 1.9, marginTop: 12 }}>
          {mode === "teacher"
            ? "已经挂到这个学生名下了，在下面的列表里能看到。"
            : "原件已经收到了，我会看原卷。"}
        </div>
        {done.scoreWanted && !done.scoreSaved && (
          <div style={{ background: "#fdf3dc", border: "1px solid #e8c870", borderRadius: 8, padding: "9px 12px", marginTop: 12, fontSize: 12, color: "#7a5a20", lineHeight: 1.8 }}>
            答题卡收到了，但分数没记上。等下在群里告诉我一声，我补进去。
          </div>
        )}
        {mode === "parent" && (
          <BasicFeedbackCard
            state={basicFb}
            onRetake={() => {
              setDone(null);
              setBasicFb(null);
            }}
            onRetry={() => done.id && done.sid && triggerBasicFeedback(done.id, done.sid, setBasicFb)}
          />
        )}
        <button
          onClick={() => {
            setDone(null);
            setBasicFb(null);
          }}
          style={{ marginTop: 18, background: "transparent", border: "1px solid " + C.line, color: "#7a6a4a", borderRadius: 20, padding: "9px 22px", fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}
        >
          {mode === "teacher" ? "再补一份" : "还有一页要传"}
        </button>
      </div>
    );
  }

  // ══════════ 表单 ══════════
  const loading = catalog === null;
  const teacher = mode === "teacher";

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
      }}
      style={{ background: C.card, borderRadius: 14, border: "1px solid " + (dragOver ? C.accent : C.line), padding: "18px 16px" }}
    >
      {teacher && (
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: C.dark, marginBottom: 4 }}>替学生补传一份</div>
          <div style={{ fontSize: 12.5, color: C.dim, lineHeight: 1.9 }}>
            微信里收到的图片或 PDF 直接拖进来，选好是哪个学生就行。
          </div>
        </div>
      )}

      {loading && <div style={{ fontSize: 13, color: C.dim, padding: "10px 0" }}>正在读取班级名单…</div>}

      {!loading && catalog.length === 0 && (
        <div style={{ background: "#fdf3dc", border: "1px solid #e8c870", borderRadius: 10, padding: "12px 14px", fontSize: 13, color: "#7a5a20", lineHeight: 1.9 }}>
          {loadErr ? "班级读取失败：" + loadErr : "彭老师还没建班，现在传不了，先联系我。"}
        </div>
      )}

      {!loading && catalog.length > 0 && (
        <>
          {gradeOptions.length > 1 && !lockedGrade && (
            <Sel
              label="年级"
              value={grade}
              onChange={(e) => {
                const g = e.target.value;
                setGrade(g);
                const firstGroup = allGroups.find((x) => x.grade === g);
                setGid(firstGroup?.gid || "");
                setSid("");
                setName("");
                setSchoolPick("");
                setSchoolOther("");
              }}
            >
              {gradeOptions.map((g) => (
                <option key={g} value={g}>{g}</option>
              ))}
            </Sel>
          )}
          {lockedGrade && (
            <div style={{ marginBottom: 12, fontSize: 12.5, color: "#5a4a30", background: C.soft, border: "1px solid " + C.line, borderRadius: 10, padding: "8px 12px" }}>
              当前上传年级：<b style={{ color: C.dark }}>{lockedGrade}</b>
            </div>
          )}

          {/* 班级始终显示，哪怕只有一个：家长得知道这份卷子传到哪个班了。 */}
          <Sel
            label="班级"
            value={gid}
            onChange={(e) => {
              setGid(e.target.value);
              setSid("");
              setName("");
              setSchoolPick("");
              setSchoolOther("");
            }}
          >
            {classList.map((g) => (
              <option key={g.gid} value={g.gid}>
                {(g.grade ? g.grade + " · " : "") + (g.name || "未命名班级")}
              </option>
            ))}
          </Sel>

          <div style={{ marginBottom: 12 }}>
            <div style={labelStyle}>孩子姓名</div>
            <input
              value={name}
              onChange={(e) => setName(e.target.value.replace(/\s+/g, ""))}
              placeholder={gid ? "填孩子的名字" : "先选班级"}
              disabled={!gid}
              maxLength={20}
              style={{ ...controlStyle, background: gid ? "#fff" : C.soft }}
            />
            {sameGid.filter((p) => p.name !== name).length > 0 && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                {sameGid.filter((p) => p.name !== name).map((p) => (
                  <button
                    key={p.name}
                    onClick={() => {
                      setName(p.name);
                      const r = pickSchool(p.school, schoolOptions);
                      setSchoolPick(r.pick);
                      setSchoolOther(r.other);
                    }}
                    style={{
                      background: name === p.name ? "#2a2218" : C.soft,
                      color: name === p.name ? C.cream : "#7a6a4a",
                      border: "1px solid " + (name === p.name ? C.dark : C.line),
                      borderRadius: 16,
                      padding: "6px 14px",
                      fontSize: 13,
                      cursor: "pointer",
                      fontFamily: "inherit"
                    }}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 学校是学生属性，不是班级：一个班里有宝一中、新建路中学好几个学校。
              必填 —— 同一所学校的统一考试用同一份卷子，将来能共用一套评分标准；
              少了这个字段，每份卷子都得从头建标准。这一层不向家长解释。
              下拉选已有的，名单外的选「其他学校」手填 —— 避免同一所学校两种叫法被当成两所。 */}
          <div style={{ marginBottom: 12 }}>
            <Sel
              label="孩子学校（必填）"
              value={schoolPick}
              onChange={(e) => {
                const v = e.target.value;
                setSchoolPick(v);
                if (v !== OTHER_SCHOOL) setSchoolOther("");
              }}
            >
              <option value="">请选择学校</option>
              {schoolOptions.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
              <option value={OTHER_SCHOOL}>其他学校（手动填写）</option>
            </Sel>
            {schoolPick === OTHER_SCHOOL && (
              <input
                value={schoolOther}
                onChange={(e) => setSchoolOther(e.target.value)}
                placeholder="填学校全称，比如 宝鸡市第一中学"
                maxLength={20}
                autoFocus
                style={controlStyle}
              />
            )}
          </div>

          {gid && (
            <Sel label="哪一场考试（必选）" value={examId} onChange={(e) => setExamId(e.target.value)}>
              <option value="">请选择考试</option>
              {exams.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name + (e.date ? "（" + e.date + "）" : "")}
                </option>
              ))}
            </Sel>
          )}
          {gid && exams.length === 0 && (
            <div style={{ fontSize: 11.5, color: "#a03030", marginBottom: 12, lineHeight: 1.8 }}>
              这个班还没有考试可选。请联系彭老师先建班，或刷新页面重试。
            </div>
          )}

          {mine && mine.count > 0 && (
            <div style={{ background: "#f0f7ff", border: "1px solid #b8d8f0", borderRadius: 10, padding: "10px 14px", fontSize: 12.5, color: "#2a5a80", lineHeight: 1.85, marginBottom: 12 }}>
              <div>这个孩子已经传过 {mine.count} 份了。如果之前传的时候暂缺原卷，可以点下面按钮补看基础题提示：</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                {(mine.sheets || []).slice(0, 4).map((sh) => (
                  <button
                    key={sh.id}
                    type="button"
                    onClick={() => {
                      if (mineFbId === sh.id && mineFbState && !mineFbState.loading) {
                        setMineFbId("");
                        setMineFbState(null);
                        return;
                      }
                      setMineFbId(sh.id);
                      triggerBasicFeedback(sh.id, sid, setMineFbState);
                    }}
                    style={{ background: "#fff", border: "1px solid #98c2e6", color: "#224e76", borderRadius: 8, padding: "5px 10px", fontSize: 12, cursor: "pointer", fontFamily: "inherit", fontWeight: 600 }}
                  >
                    {mineFbId === sh.id ? "收起" : `查看「${sh.examName || "本次"}」基础题提示`}
                  </button>
                ))}
              </div>
              {mineFbId && (
                <BasicFeedbackCard
                  state={mineFbState}
                  onRetry={() => triggerBasicFeedback(mineFbId, sid, setMineFbState)}
                />
              )}
            </div>
          )}

          {/* 同校原卷状态提示（仅家长端，选好学校和考试后出现） */}
          {mode === "parent" && paperCheck && !paperCheck.checking && (
            paperCheck.hasPaper ? (
              <div style={{ background: "#e8f5e8", border: "1px solid #a8d0a8", borderRadius: 10, padding: "10px 13px", fontSize: 12.5, color: "#2d6a2d", lineHeight: 1.75, marginBottom: 14 }}>
                ✓ 后台已有「{studentSchool}」本次考试原卷，您只需上传孩子的答题卡即可。
              </div>
            ) : !skipPaper ? (
              <div style={{ background: "#fdf8ec", border: "1px solid #e6cb88", borderRadius: 12, padding: "13px 13px", marginBottom: 14 }}>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: "#5a3e10", marginBottom: 4 }}>
                  后台暂缺「{studentSchool}」本次考试原卷（可选）
                </div>
                <div style={{ fontSize: 12, color: "#7a5e28", lineHeight: 1.8, marginBottom: 10 }}>
                  如果手边刚好有试卷，麻烦顺手拍几页原卷（最多 6 页，可遮挡姓名），提交后就能立刻对照原卷帮您看基础题错因，同校后面上传的同学也不用再重复拍了。原卷仅彭老师和系统内部对照使用，不会展示给其他家长。
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    onClick={() => paperCamRef.current?.click()}
                    disabled={!!busy || paperShots.length >= 6}
                    style={{ flex: 1, minWidth: 110, background: "#fff", border: "1px solid #d8b460", color: "#5a3e10", borderRadius: 9, padding: "10px 8px", fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    📷 拍原卷
                  </button>
                  <button
                    type="button"
                    onClick={() => paperFileRef.current?.click()}
                    disabled={!!busy || paperShots.length >= 6}
                    style={{ flex: 1, minWidth: 110, background: "#fff", border: "1px solid #d8b460", color: "#5a3e10", borderRadius: 9, padding: "10px 8px", fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    🖼 选原卷照片
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSkipPaper(true);
                      setPaperShots([]);
                    }}
                    style={{ width: "100%", background: "transparent", border: "1px dashed #d4bc84", color: "#8a7040", borderRadius: 9, padding: "8px 10px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    手边暂时没有原卷，先只传答题卡 ›
                  </button>
                </div>
                <input
                  ref={paperCamRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    addPaperFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
                <input
                  ref={paperFileRef}
                  type="file"
                  accept="image/*"
                  multiple
                  style={{ display: "none" }}
                  onChange={(e) => {
                    addPaperFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
                {paperShots.length > 0 && (
                  <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                    {paperShots.map((ps, idx) => (
                      <div key={idx} style={{ position: "relative", width: 72 }}>
                        <img
                          src={ps.preview}
                          alt={`原卷第${idx + 1}页`}
                          style={{ width: 72, height: 92, objectFit: "cover", borderRadius: 7, border: "1px solid #e0c888", display: "block" }}
                        />
                        <button
                          type="button"
                          onClick={() => setPaperShots((cur) => cur.filter((_, k) => k !== idx))}
                          style={{ position: "absolute", top: -6, right: -6, width: 20, height: 20, borderRadius: 10, background: "#a04040", border: "2px solid #fff", color: "#fff", fontSize: 10, lineHeight: "16px", padding: 0, cursor: "pointer" }}
                        >
                          ✕
                        </button>
                        <button
                          type="button"
                          title="顺时针旋转 90°"
                          onClick={async () => {
                            try {
                              const rot = await rotateImageDataUrl(ps.preview, 90, 0.72);
                              setPaperShots((cur) => cur.map((x, k) => (k === idx ? { ...x, data: rot.data, preview: rot.preview, bytes: rot.bytes } : x)));
                            } catch (_) {}
                          }}
                          style={{ position: "absolute", bottom: 18, left: 3, width: 22, height: 22, borderRadius: 11, background: "rgba(42,34,24,0.75)", border: "1px solid #fff", color: "#fff", fontSize: 12, lineHeight: "18px", padding: 0, cursor: "pointer" }}
                        >
                          ↻
                        </button>
                        <div style={{ fontSize: 10, color: "#7a5e28", textAlign: "center", marginTop: 2 }}>原卷 {idx + 1}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: C.soft, border: "1px solid " + C.line, borderRadius: 10, padding: "8px 12px", fontSize: 12, color: C.dim, marginBottom: 14 }}>
                <span>已跳过原卷，直接只传答题卡（原卷补齐后可回本页看提示）</span>
                <button
                  type="button"
                  onClick={() => setSkipPaper(false)}
                  style={{ background: "transparent", border: "none", color: "#8a6020", fontSize: 12, cursor: "pointer", textDecoration: "underline", fontFamily: "inherit", flexShrink: 0 }}
                >
                  补拍原卷
                </button>
              </div>
            )
          )}

          <div style={{ marginBottom: 16, background: C.soft, border: "1px solid " + C.line, borderRadius: 12, padding: "14px 13px" }}>
            <div style={{ fontSize: 14.5, fontWeight: 700, color: C.dark, marginBottom: 5 }}>
              答题卡（照片或 PDF）
            </div>
            <div style={{ fontSize: 12.5, color: C.dim, marginBottom: 11, lineHeight: 1.8 }}>
              一页一张，请拍清楚，不要将多页拼成一张。
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                onClick={() => camRef.current?.click()}
                disabled={!!busy || shots.length >= MAX_SHOTS}
                style={{ flex: 1, background: C.accent, border: "none", color: "#3a2a10", borderRadius: 10, padding: "14px 0", fontSize: 14.5, fontWeight: 600, cursor: shots.length >= MAX_SHOTS || busy ? "not-allowed" : "pointer", opacity: shots.length >= MAX_SHOTS || busy ? 0.5 : 1, fontFamily: "inherit" }}
              >
                📷 拍照
              </button>
              <button
                onClick={() => fileRef.current?.click()}
                disabled={!!busy || shots.length >= MAX_SHOTS}
                style={{ flex: 1, background: "#fff", border: "1px solid " + C.line, color: "#5a4a30", borderRadius: 10, padding: "14px 0", fontSize: 14.5, cursor: shots.length >= MAX_SHOTS || busy ? "not-allowed" : "pointer", opacity: shots.length >= MAX_SHOTS || busy ? 0.5 : 1, fontFamily: "inherit" }}
              >
                🖼 相册 / 文件
              </button>
            </div>
            <input
              ref={camRef}
              type="file"
              accept="image/*"
              capture="environment"
              style={{ display: "none" }}
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <input
              ref={fileRef}
              type="file"
              accept="image/*,application/pdf,.pdf"
              multiple
              style={{ display: "none" }}
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = "";
              }}
            />

            {shots.length > 0 && (
              <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                {shots.map((s, i) => (
                  <div key={i} style={{ position: "relative", width: 84 }}>
                    {s.kind === "pdf" ? (
                      <div
                        title={s.name}
                        style={{ width: 84, height: 108, borderRadius: 8, border: "1px solid #e0b0a0", background: "#fff5f0", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4 }}
                      >
                        <div style={{ fontSize: 15, fontWeight: 800, color: "#b04a30", letterSpacing: 0.5 }}>PDF</div>
                        <div style={{ fontSize: 9.5, color: "#a07a6a", padding: "0 5px", textAlign: "center", lineHeight: 1.3, wordBreak: "break-all", maxHeight: 28, overflow: "hidden" }}>
                          {s.name}
                        </div>
                      </div>
                    ) : (
                      <img
                        src={s.preview}
                        alt={"答题卡第" + (i + 1) + "页"}
                        style={{ width: 84, height: 108, objectFit: "cover", borderRadius: 8, border: "1px solid " + C.line, display: "block", background: "#fff" }}
                      />
                    )}
                    <button
                      onClick={() => setShots((cur) => cur.filter((_, k) => k !== i))}
                      style={{ position: "absolute", top: -6, right: -6, width: 22, height: 22, borderRadius: 11, background: "#a04040", border: "2px solid #fff", color: "#fff", fontSize: 11, lineHeight: "18px", padding: 0, cursor: "pointer" }}
                    >
                      ✕
                    </button>
                    {s.kind !== "pdf" && (
                      <button
                        type="button"
                        title="顺时针旋转 90°"
                        onClick={async () => {
                          try {
                            const rot = await rotateImageDataUrl(s.preview, 90, 0.78);
                            setShots((cur) => cur.map((x, k) => (k === i ? { ...x, data: rot.data, preview: rot.preview, bytes: rot.bytes, strip: rot.width > 0 && rot.height > 0 && rot.width / rot.height > 2.2 } : x)));
                          } catch (_) {}
                        }}
                        style={{ position: "absolute", bottom: 20, left: 4, width: 24, height: 24, borderRadius: 12, background: "rgba(42,34,24,0.75)", border: "1px solid #fff", color: "#fff", fontSize: 13, lineHeight: "20px", padding: 0, cursor: "pointer" }}
                      >
                        ↻
                      </button>
                    )}
                    <div style={{ fontSize: 10.5, color: s.strip ? "#b04a30" : C.dim, textAlign: "center", marginTop: 3 }}>
                      {s.strip ? "多页拼图" : Math.round(s.bytes / 1024) + " KB"}
                    </div>
                  </div>
                ))}
                {shots.length < MAX_SHOTS && (
                  <div style={{ width: 84, height: 108, borderRadius: 8, border: "1px dashed #c8b898", display: "flex", alignItems: "center", justifyContent: "center", color: "#b0a080", fontSize: 11 }}>
                    还能加{MAX_SHOTS - shots.length}份
                  </div>
                )}
              </div>
            )}

            {shots.some((s) => s.strip) && (
              <div style={{ background: "#fdf3dc", border: "1px solid #e8c870", borderRadius: 10, padding: "10px 14px", marginTop: 10, fontSize: 12.5, color: "#7a5a20", lineHeight: 1.9 }}>
                这张是多页拼在一起的长图，字会糊，看不清孩子写的步骤。<b>建议一页一张分开传。</b>
              </div>
            )}
          </div>

          <div style={{ marginBottom: 14 }}>
            <div style={labelStyle}>这次考试总分（选填）</div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <input
                value={score}
                onChange={(e) => setScore(e.target.value.replace(/[^\d.]/g, ""))}
                inputMode="decimal"
                maxLength={6}
                placeholder="例如：108"
                style={{ ...controlStyle, flex: 1, marginBottom: 0 }}
              />
              <span style={{ fontSize: 12, color: C.dim, flexShrink: 0 }}>分</span>
            </div>
            <div style={{ fontSize: 11.5, color: C.dim, marginTop: 7, lineHeight: 1.8 }}>
              如果答题卡上已经标注总分，无需重复填写。
            </div>
          </div>

          {/* 补充反馈：仍然是一个自由填写框，不拆成必填问卷，也不改 note 字段。
              目的是让家长/孩子有话可说，而不是面对空白框无从下笔。 */}
          <div style={{ marginBottom: 14 }}>
            <div style={labelStyle}>补充反馈（选填）</div>
            <div style={{ fontSize: 12.5, color: C.dim, lineHeight: 1.9, marginBottom: 8 }}>
              除了答题卡上的错题，如果有其他希望老师了解或重点讲解的内容，也可以在这里告诉我。如果方便，也欢迎孩子自己来说说这次考试中遇到的困惑。
            </div>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={200}
              rows={3}
              placeholder="可以写下题号、具体困惑，或者其他想反馈给老师的情况……"
              style={{ ...controlStyle, resize: "none", lineHeight: 1.7 }}
            />
            <div style={{ fontSize: 11.5, color: C.dim, lineHeight: 1.85, marginTop: 8 }}>
              可以参考这几个方面，写其中几条就行：
              <div style={{ marginTop: 3 }}>
                · 哪些题完全没有思路，或者题型没见过
                <br />
                · 老师讲过也练过，考试时又想不起来怎么做
                <br />
                · 有思路但算错了，或者做完不确定对不对
                <br />
                · 希望课上重点讲哪几道题
                <br />
                · 时间不够用，或者审题看漏了条件
                <br />
                · 平时反复出现、一直没改掉的问题
              </div>
            </div>
          </div>

          {err && (
            <div style={{ background: "#fde8e8", border: "1px solid #f0a0a0", borderRadius: 10, padding: "10px 14px", color: "#a03030", fontSize: 12.5, lineHeight: 1.8, marginBottom: 12 }}>⚠ {err}</div>
          )}

          <button
            onClick={submit}
            disabled={!!busy || shots.length === 0 || !name.trim() || !studentSchool.trim() || !examId}
            style={{
              width: "100%",
              background: shots.length === 0 || !name.trim() || !studentSchool.trim() || !examId ? "#d8ccb4" : C.dark,
              color: shots.length === 0 || !name.trim() || !studentSchool.trim() || !examId ? "#8a7a5a" : C.cream,
              border: "none",
              borderRadius: 12,
              padding: "15px 0",
              fontSize: 15,
              fontWeight: 700,
              cursor: shots.length === 0 || !name.trim() || !studentSchool.trim() || !examId || busy ? "not-allowed" : "pointer",
              fontFamily: "inherit"
            }}
          >
            {busy || "提交答题卡"}
          </button>
        </>
      )}
    </div>
  );
}
