// 考试考情看板 + 同校集中看卡（老师端「考试」页签）
//
// 核心工作流（适配补习班「一班多校」的真实结构）：
//   1. 选「年级/班级 + 考试场次」，自动按学校分组汇总已交答题卡、分数概览与本班未交名单；
//   2. 点进任意一所学校，集中查看同校所有学生的分数和答题卡原图（并发加载 + 全屏缩放看图器）；
//   3. 可按学校按需上传/保存一套原卷照片，看同校答题卡时一键打开对照原卷；
//   4. 原有的「新建考试 / 开放结束状态」收进右上角「场次管理」，不占日常主界面。

import { useEffect, useMemo, useRef, useState } from "react";
import SheetImageViewer from "./SheetImageViewer.jsx";
import { compressImageFile, isLikelyImageFile, autoOrientImageItems } from "../utils/compressImage.js";
import { isPdfFile, inspectPdfFile, renderPdfPagesToJpegs } from "../utils/pdfToImages.js";

const C = {
  dark: "#2a2218",
  bg: "#f5f0e8",
  cream: "#fff8ee",
  card: "#fff",
  soft: "#faf6ee",
  accent: "#e8a030",
  border: "#e0d0b0",
  line: "#e8d0a0",
  muted: "#8a7a5a",
  dim: "#a08060",
  danger: "#c03030",
  dangerBg: "#fde8e8",
  good: "#3a8a3a",
  goodBg: "#e8f5e8",
};

const GRADE_ORDER = ["初一", "初二", "初三"];
const STATUS_TEXT = { draft: "未开放", open: "已开放", closed: "已结束" };
const PAPER_MAX_PAGES = 8;

// 模块级缓存：切页签回来秒开
let GROUPS_CACHE = null;
const EXAMS_CACHE = new Map();
const BOARD_CACHE = new Map();
const SHEET_IMG_CACHE = new Map();
const PAPER_IMG_CACHE = new Map();

function sortGroups(list) {
  return [...(list || [])].sort((a, b) => {
    const ia = GRADE_ORDER.indexOf(a.grade);
    const ib = GRADE_ORDER.indexOf(b.grade);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
}

function b64ToBlobUrl(b64, mediaType) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mediaType || "application/octet-stream" }));
}

function fmtShortTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function ExamBuilder({ password }) {
  const [groups, setGroups] = useState(() => GROUPS_CACHE || []);
  const [gid, setGid] = useState(() => (GROUPS_CACHE && GROUPS_CACHE[0] ? GROUPS_CACHE[0].gid : ""));
  const [exams, setExams] = useState([]);
  const [examId, setExamId] = useState("");

  // 看板数据
  const [students, setStudents] = useState([]);
  const [scores, setScores] = useState({});
  const [members, setMembers] = useState([]);
  const [schoolPapers, setSchoolPapers] = useState({});
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  // 视图控制
  const [selectedSchool, setSelectedSchool] = useState("");
  const [showMissing, setShowMissing] = useState(false);
  const [showManage, setShowManage] = useState(false);

  // 同校看卡展开状态 & 图片缓存
  const [openSid, setOpenSid] = useState("");
  const [sheetImgs, setSheetImgs] = useState(() => Object.fromEntries(SHEET_IMG_CACHE.entries()));
  const [imgBusy, setImgBusy] = useState("");
  const [paperImgs, setPaperImgs] = useState(() => Object.fromEntries(PAPER_IMG_CACHE.entries()));
  const [paperBusy, setPaperBusy] = useState(false);
  const [paperMsg, setPaperMsg] = useState("");
  const [paperNote, setPaperNote] = useState("");
  const [pdfPending, setPdfPending] = useState(null);
  const [viewer, setViewer] = useState(null);
  const paperInputRef = useRef(null);
  const pdfDocRef = useRef(null);
  // 基础题 AI 初步提示留痕（sheetId -> { loading, feedback, status, message, error }）
  const [basicFbs, setBasicFbs] = useState({});

  // 场次管理表单
  const [newName, setNewName] = useState("");
  const [newDate, setNewDate] = useState("");
  const [manageBusy, setManageBusy] = useState(false);
  const [manageMsg, setManageMsg] = useState("");

  // ── 1. 读取班级列表（并监听答题卡编辑事件清空看板缓存）──
  useEffect(() => {
    const onChanged = () => {
      BOARD_CACHE.clear();
    };
    window.addEventListener("xw-sheets-changed", onChanged);
    return () => window.removeEventListener("xw-sheets-changed", onChanged);
  }, []);

  useEffect(() => {
    if (GROUPS_CACHE && GROUPS_CACHE.length > 0) {
      const sorted = sortGroups(GROUPS_CACHE);
      setGroups(sorted);
      if (!gid && sorted[0]) setGid(sorted[0].gid);
      return;
    }
    let alive = true;
    (async () => {
      try {
        const r = await fetch("/api/roster?view=groups&password=" + encodeURIComponent(password));
        const d = await r.json().catch(() => ({}));
        if (!alive) return;
        if (Array.isArray(d.groups)) {
          const sorted = sortGroups(d.groups);
          GROUPS_CACHE = sorted;
          setGroups(sorted);
          if (sorted[0]) setGid(sorted[0].gid);
        } else {
          setErr(d?.error || "读取班级失败");
          setLoading(false);
        }
      } catch (e) {
        if (!alive) return;
        setErr("读取班级失败：" + (e.message || "网络异常"));
        setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [password]);

  // ── 2. 切班级时读取该班考试列表 ──
  const loadExamsList = async (targetGid, force = false) => {
    if (!targetGid) return;
    if (!force && EXAMS_CACHE.has(targetGid)) {
      const cached = EXAMS_CACHE.get(targetGid);
      setExams(cached);
      pickDefaultExam(cached);
      return;
    }
    try {
      const r = await fetch(
        `/api/exams?view=list&gid=${encodeURIComponent(targetGid)}&password=${encodeURIComponent(password)}`
      );
      const d = await r.json().catch(() => ({}));
      const list = d.ok && Array.isArray(d.exams) ? d.exams : [];
      EXAMS_CACHE.set(targetGid, list);
      setExams(list);
      pickDefaultExam(list);
    } catch (e) {
      setErr("读取考试列表失败：" + (e.message || "网络异常"));
      setLoading(false);
    }
  };

  function pickDefaultExam(list) {
    if (!list || list.length === 0) {
      setExamId("");
      setLoading(false);
      return;
    }
    // 优先选「第二次月考」或「期中考试」，其次选第一个开放场次
    const prefer =
      list.find((x) => /第二次月考/.test(x.name || "")) ||
      list.find((x) => /期末/.test(x.name || "")) ||
      list.find((x) => x.status === "open") ||
      list[0];
    setExamId((cur) => (cur && list.some((x) => x.id === cur) ? cur : prefer.id));
  }

  useEffect(() => {
    if (!gid) return;
    setSelectedSchool("");
    setShowMissing(false);
    setOpenSid("");
    loadExamsList(gid, false);
  }, [gid]);

  // ── 3. 并行加载本场考试看板数据（答题卡+分数 + 本班名单 + 各校原卷元数据）──
  const loadBoard = async (targetGid, targetExamId, force = false) => {
    if (!targetGid || !targetExamId) return;
    const key = `${targetGid}|${targetExamId}`;
    if (!force && BOARD_CACHE.has(key)) {
      const hit = BOARD_CACHE.get(key);
      setStudents(hit.students);
      setScores(hit.scores);
      setMembers(hit.members);
      setSchoolPapers(hit.schoolPapers);
      setLoading(false);
      return;
    }
    setLoading(true);
    setErr("");
    try {
      const [sheetRes, memberRes, paperRes] = await Promise.all([
        fetch(
          `/api/answer-sheets?view=students&gid=${encodeURIComponent(targetGid)}&examId=${encodeURIComponent(targetExamId)}&password=${encodeURIComponent(password)}`
        ).then((r) => r.json().catch(() => ({}))),
        fetch(`/api/roster?view=pick&gid=${encodeURIComponent(targetGid)}`).then((r) => r.json().catch(() => ({}))),
        fetch(
          `/api/exams?view=schoolPapers&examId=${encodeURIComponent(targetExamId)}&password=${encodeURIComponent(password)}`
        ).then((r) => r.json().catch(() => ({}))),
      ]);

      const nextStudents = Array.isArray(sheetRes.students) ? sheetRes.students : [];
      const nextScores = sheetRes.scores && typeof sheetRes.scores === "object" ? sheetRes.scores : {};
      const nextMembers = Array.isArray(memberRes.students) ? memberRes.students : [];
      const nextPapers = paperRes.ok && paperRes.papers ? paperRes.papers : {};

      BOARD_CACHE.set(key, {
        students: nextStudents,
        scores: nextScores,
        members: nextMembers,
        schoolPapers: nextPapers,
      });
      setStudents(nextStudents);
      setScores(nextScores);
      setMembers(nextMembers);
      setSchoolPapers(nextPapers);
    } catch (e) {
      setErr("读取考情数据失败：" + (e.message || "网络异常"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!gid || !examId) return;
    setSelectedSchool("");
    setShowMissing(false);
    setOpenSid("");
    loadBoard(gid, examId, false);
  }, [gid, examId]);

  // ── 按学校分组统计 ──
  const schoolGroups = useMemo(() => {
    const map = new Map();
    students.forEach((stu) => {
      const raw = String(stu.school || "").trim();
      const sc = raw && raw !== "未分学校" ? raw : "未填学校";
      if (!map.has(sc)) map.set(sc, []);
      map.get(sc).push(stu);
    });
    const arr = [...map.entries()].map(([school, list]) => {
      const scNums = list
        .map((s) => scores[s.sid + "|" + examId]?.score)
        .filter((v) => v !== undefined && v !== null && v !== "")
        .map(Number)
        .filter((n) => Number.isFinite(n));
      const totalSheets = list.reduce((acc, s) => acc + (s.sheets?.length || 0), 0);
      return {
        school,
        students: list,
        totalSheets,
        scoredCount: scNums.length,
        minScore: scNums.length ? Math.min(...scNums) : null,
        maxScore: scNums.length ? Math.max(...scNums) : null,
        paper: schoolPapers[school] || null,
      };
    });
    return arr.sort((a, b) => {
      if (a.school === "未填学校") return 1;
      if (b.school === "未填学校") return -1;
      return b.students.length - a.students.length;
    });
  }, [students, scores, examId, schoolPapers]);

  const missingMembers = useMemo(() => {
    const got = new Set(students.map((s) => s.sid));
    return members.filter((m) => !got.has(m.sid));
  }, [members, students]);

  const activeSchoolGroup = useMemo(
    () => schoolGroups.find((g) => g.school === selectedSchool) || null,
    [schoolGroups, selectedSchool]
  );

  const curGroup = groups.find((g) => g.gid === gid);
  const curExam = exams.find((e) => e.id === examId);

  // ── 并发拉取某份答题卡原图 ──
  const ensureSheetImages = async (sheet) => {
    if (!sheet || !sheet.id) return;
    if (SHEET_IMG_CACHE.has(sheet.id)) {
      setSheetImgs((cur) => ({ ...cur, [sheet.id]: SHEET_IMG_CACHE.get(sheet.id) }));
      return;
    }
    setImgBusy(sheet.id);
    try {
      const count = sheet.imageCount || 0;
      const out = await Promise.all(
        Array.from({ length: count }, async (_, n) => {
          const r = await fetch(
            `/api/answer-sheets?view=img&id=${encodeURIComponent(sheet.id)}&n=${n}&password=${encodeURIComponent(password)}`
          );
          const d = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(d?.error || "取图失败");
          if (d.mediaType === "application/pdf") {
            return { mediaType: d.mediaType, blobUrl: b64ToBlobUrl(d.data, d.mediaType) };
          }
          return { mediaType: d.mediaType, dataUrl: `data:${d.mediaType || "image/jpeg"};base64,${d.data}` };
        })
      );
      SHEET_IMG_CACHE.set(sheet.id, out);
      setSheetImgs((cur) => ({ ...cur, [sheet.id]: out }));
    } catch (e) {
      setSheetImgs((cur) => ({ ...cur, [sheet.id]: { error: e.message || "取图失败" } }));
    } finally {
      setImgBusy("");
    }
  };

  const loadBasicFb = async (sheetId) => {
    if (!sheetId || basicFbs[sheetId]?.feedback || basicFbs[sheetId]?.loading) return;
    try {
      const r = await fetch(
        `/api/analysis?view=basicFeedback&id=${encodeURIComponent(sheetId)}&password=${encodeURIComponent(password)}`
      );
      const d = await r.json().catch(() => ({}));
      if (r.ok && d.ok && d.feedback) {
        setBasicFbs((cur) => ({ ...cur, [sheetId]: { status: "done", feedback: d.feedback } }));
      }
    } catch (_) {}
  };

  const runBasicFb = async (sheetId, force = false) => {
    setBasicFbs((cur) => ({ ...cur, [sheetId]: { loading: true } }));
    try {
      const r = await fetch("/api/analysis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "basicFeedback", id: sheetId, password, force }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error || "生成失败");
      setBasicFbs((cur) => ({
        ...cur,
        [sheetId]: { loading: false, status: d.status, message: d.message || "", feedback: d.feedback || null },
      }));
    } catch (e) {
      setBasicFbs((cur) => ({ ...cur, [sheetId]: { loading: false, error: e.message || "网络异常" } }));
    }
  };

  // 点开某个学生：自动并发拉取他这场的所有答题卡图片与基础题反馈留痕
  const toggleStudent = async (stu) => {
    if (openSid === stu.sid) {
      setOpenSid("");
      return;
    }
    setOpenSid(stu.sid);
    await Promise.all([
      ...(stu.sheets || []).map((sh) => ensureSheetImages(sh)),
      ...(stu.sheets || []).map((sh) => loadBasicFb(sh.id)),
    ]);
  };

  // ── 并发拉取某学校原卷照片 ──
  const loadSchoolPaperImages = async (school, meta) => {
    if (!examId || !school || !meta || !meta.count) return null;
    const key = `${examId}|${school}`;
    if (PAPER_IMG_CACHE.has(key)) {
      const cached = PAPER_IMG_CACHE.get(key);
      setPaperImgs((cur) => ({ ...cur, [key]: cached }));
      return cached;
    }
    setPaperBusy(true);
    try {
      const out = await Promise.all(
        Array.from({ length: meta.count }, async (_, n) => {
          const r = await fetch(
            `/api/exams?view=schoolPaperImg&examId=${encodeURIComponent(examId)}&school=${encodeURIComponent(school)}&n=${n}&password=${encodeURIComponent(password)}`
          );
          const d = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(d?.error || "取原卷失败");
          return { mediaType: d.mediaType || "image/jpeg", dataUrl: `data:${d.mediaType || "image/jpeg"};base64,${d.data}` };
        })
      );
      PAPER_IMG_CACHE.set(key, out);
      setPaperImgs((cur) => ({ ...cur, [key]: out }));
      return out;
    } catch (e) {
      setPaperMsg("原卷加载失败：" + (e.message || "网络异常"));
      return null;
    } finally {
      setPaperBusy(false);
    }
  };

  const clearPdfPending = () => {
    if (pdfDocRef.current) {
      try {
        pdfDocRef.current.destroy();
      } catch (_) {}
      pdfDocRef.current = null;
    }
    setPdfPending(null);
  };

  useEffect(() => () => clearPdfPending(), []);

  // 进某所学校时，如果已挂原卷则自动静默加载缩略图
  useEffect(() => {
    if (!selectedSchool || !examId) return;
    clearPdfPending();
    setPaperMsg("");
    const meta = schoolPapers[selectedSchool];
    setPaperNote(meta?.note || "");
    if (meta && meta.count > 0) {
      loadSchoolPaperImages(selectedSchool, meta);
    }
  }, [selectedSchool, examId, schoolPapers]);

  // 按张数自适应压缩单张原卷，确保 6~8 张合计也能稳稳落在 Vercel 3.6M 字符限制以内
  const compressPaperAdaptive = async (file, totalCount) => {
    const perBudget = Math.floor(3_200_000 / Math.max(1, totalCount));
    const ladders =
      totalCount <= 2
        ? [[1800, 0.78], [1600, 0.7], [1400, 0.62]]
        : totalCount <= 4
          ? [[1500, 0.72], [1350, 0.64], [1200, 0.56]]
          : totalCount <= 6
            ? [[1350, 0.66], [1200, 0.58], [1080, 0.5]]
            : [[1280, 0.62], [1160, 0.54], [1040, 0.48], [940, 0.42]];
    let last = null;
    for (let i = 0; i < ladders.length; i++) {
      last = await compressImageFile(file, { maxSide: ladders[i][0], quality: ladders[i][1] });
      if (last.data.length <= perBudget) break;
    }
    return last;
  };

  const uploadPreparedPaperImages = async (images) => {
    setPaperMsg("正在上传原卷照片…");
    const r = await fetch("/api/exams", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "saveSchoolPaper",
        examId,
        school: selectedSchool,
        note: paperNote.trim(),
        images,
        password,
      }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) throw new Error(d?.error || "上传失败");

    const key = `${examId}|${selectedSchool}`;
    const localList = images.map((im) => ({
      mediaType: im.mediaType,
      dataUrl: `data:${im.mediaType};base64,${im.data}`,
    }));
    PAPER_IMG_CACHE.set(key, localList);
    setPaperImgs((cur) => ({ ...cur, [key]: localList }));
    setSchoolPapers((cur) => ({ ...cur, [selectedSchool]: d.paper }));
    BOARD_CACHE.delete(`${gid}|${examId}`);
    setPaperMsg(`已保存 ${images.length} 页原卷照片`);
  };

  const confirmPdfPaperUpload = async (pendingOverride) => {
    const target = pendingOverride || pdfPending;
    if (!target || !target.pdfDoc) return;
    const start = Math.max(1, Math.min(Number(target.start) || 1, target.numPages));
    const end = Math.max(start, Math.min(Number(target.end) || start, target.numPages));
    const count = end - start + 1;
    if (count > PAPER_MAX_PAGES) {
      setPaperMsg(`单校原卷最多上传 ${PAPER_MAX_PAGES} 页，请缩小页码范围（当前选了 ${count} 页）`);
      return;
    }
    setPaperBusy(true);
    setPaperMsg(`正在将 PDF 第 ${start}～${end} 页转为高清图片…`);
    try {
      const images = await renderPdfPagesToJpegs(target.pdfDoc, start, end, {
        maxTotalChars: 3_200_000,
        onProgress: (msg) => setPaperMsg(msg),
      });
      await uploadPreparedPaperImages(images);
      clearPdfPending();
    } catch (e) {
      setPaperMsg("上传失败：" + (e.message || "PDF 转换异常"));
    } finally {
      setPaperBusy(false);
    }
  };

  // 上传/替换某学校原卷（支持图片多选或单个 PDF 自动转正文高清图）
  const handleUploadSchoolPaper = async (evt) => {
    const picked = Array.from(evt.target.files || []);
    if (evt.target) evt.target.value = "";
    if (picked.length === 0) return;

    const pdfFile = picked.find(isPdfFile);
    if (pdfFile) {
      clearPdfPending();
      setPaperBusy(true);
      setPaperMsg("正在读取 PDF 页数并识别正文范围…");
      try {
        const info = await inspectPdfFile(pdfFile, PAPER_MAX_PAGES);
        pdfDocRef.current = info.pdfDoc;
        const pending = {
          pdfDoc: info.pdfDoc,
          fileName: info.fileName,
          numPages: info.numPages,
          bodyEnd: info.bodyEnd,
          hasAnswerSection: info.hasAnswerSection,
          start: info.suggestedStart,
          end: info.suggestedEnd,
        };
        if (info.numPages <= PAPER_MAX_PAGES && !info.hasAnswerSection) {
          setPdfPending(pending);
          await confirmPdfPaperUpload(pending);
        } else {
          setPdfPending(pending);
          setPaperMsg("");
          setPaperBusy(false);
        }
      } catch (e) {
        clearPdfPending();
        setPaperMsg("读取 PDF 失败：" + (e.message || "请确认文件未加密损坏"));
        setPaperBusy(false);
      }
      return;
    }

    const files = picked.filter(isLikelyImageFile);
    if (files.length === 0) {
      setPaperMsg("请选择图片（JPG/PNG）或 PDF 文件");
      return;
    }
    if (files.length > PAPER_MAX_PAGES) {
      setPaperMsg(`一次最多选择 ${PAPER_MAX_PAGES} 张原卷照片`);
      return;
    }
    clearPdfPending();
    setPaperBusy(true);
    setPaperMsg(`正在压缩 ${files.length} 张原卷照片…`);
    try {
      const rawItems = [];
      for (let i = 0; i < files.length; i++) {
        setPaperMsg(`正在压缩第 ${i + 1}/${files.length} 张原卷照片…`);
        const res = await compressPaperAdaptive(files[i], files.length);
        rawItems.push({ data: res.data, preview: res.preview || res.dataUrl, mediaType: res.mediaType || "image/jpeg" });
      }
      const oriented = await autoOrientImageItems(rawItems, {
        onProgress: (msg) => setPaperMsg(msg),
        quality: files.length <= 2 ? 0.76 : 0.64,
      });
      const images = oriented.map((im) => ({ data: im.data, mediaType: im.mediaType || "image/jpeg" }));
      await uploadPreparedPaperImages(images);
    } catch (e) {
      setPaperMsg("上传失败：" + (e.message || "网络异常"));
    } finally {
      setPaperBusy(false);
    }
  };

  const handleDeleteSchoolPaper = async () => {
    if (!confirm(`删除「${selectedSchool}」已上传的原卷照片？`)) return;
    setPaperBusy(true);
    setPaperMsg("");
    try {
      const r = await fetch("/api/exams", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "deleteSchoolPaper", examId, school: selectedSchool, password }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d?.error || "删除失败");
      const key = `${examId}|${selectedSchool}`;
      PAPER_IMG_CACHE.delete(key);
      setPaperImgs((cur) => {
        const next = { ...cur };
        delete next[key];
        return next;
      });
      setSchoolPapers((cur) => {
        const next = { ...cur };
        delete next[selectedSchool];
        return next;
      });
      BOARD_CACHE.delete(`${gid}|${examId}`);
    } catch (e) {
      setPaperMsg("删除失败：" + (e.message || "网络异常"));
    } finally {
      setPaperBusy(false);
    }
  };

  // 打开该校原卷看图器
  const openSchoolPaperViewer = async (startIndex = 0) => {
    const meta = schoolPapers[selectedSchool];
    if (!meta || !meta.count) return;
    const key = `${examId}|${selectedSchool}`;
    let list = paperImgs[key] || PAPER_IMG_CACHE.get(key);
    if (!list) list = await loadSchoolPaperImages(selectedSchool, meta);
    if (!Array.isArray(list) || list.length === 0) return;
    setViewer({
      items: list.map((im, idx) => ({
        dataUrl: im.dataUrl,
        label: `${selectedSchool} 原卷 · 第 ${idx + 1} 页`,
      })),
      index: startIndex,
      title: `${selectedSchool} · ${curExam?.name || "原卷"}`,
    });
  };

  // 老师直接补填或修改分数
  const editStudentScore = async (stu) => {
    const cur = scores[stu.sid + "|" + examId]?.score;
    const next = window.prompt(
      `${stu.name}（${curExam?.name || "本场考试"}）的分数`,
      cur !== undefined && cur !== null ? String(cur) : ""
    );
    if (next === null) return;
    const trimmed = next.trim();
    if (!/^\d{1,3}(\.\d)?$/.test(trimmed)) return alert("请填数字，比如 108 或 108.5");
    const val = Number(trimmed);
    try {
      const r = await fetch("/api/scores", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gid, sid: stu.sid, examId, score: val, source: "teacher" }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d?.error || "保存分数失败");
      setScores((prev) => ({ ...prev, [stu.sid + "|" + examId]: { score: val, source: "teacher" } }));
      BOARD_CACHE.delete(`${gid}|${examId}`);
    } catch (e) {
      alert("保存分数失败：" + (e.message || "网络异常"));
    }
  };

  // ── 场次管理操作 ──
  const createExam = async () => {
    if (!gid) return;
    if (!newName.trim()) return setManageMsg("请先填考试名称，比如「第三次月考」");
    setManageBusy(true);
    setManageMsg("");
    try {
      const r = await fetch("/api/exams", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create", gid, name: newName.trim(), date: newDate.trim(), password }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d?.error || "新建失败");
      setNewName("");
      setNewDate("");
      EXAMS_CACHE.delete(gid);
      await loadExamsList(gid, true);
      setManageMsg("已新建考试场次");
    } catch (e) {
      setManageMsg("新建失败：" + (e.message || "网络异常"));
    } finally {
      setManageBusy(false);
    }
  };

  const toggleExamClosed = async (ex) => {
    const nextStatus = ex.status === "closed" ? "draft" : "closed";
    setManageBusy(true);
    setManageMsg("");
    try {
      const r = await fetch("/api/exams", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save", id: ex.id, status: nextStatus, password }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d?.error || "操作失败");
      EXAMS_CACHE.delete(gid);
      await loadExamsList(gid, true);
    } catch (e) {
      setManageMsg("操作失败：" + (e.message || "网络异常"));
    } finally {
      setManageBusy(false);
    }
  };

  const paperKey = selectedSchool && examId ? `${examId}|${selectedSchool}` : "";
  const curPaperImgs = paperKey ? paperImgs[paperKey] : null;
  const curPaperMeta = selectedSchool ? schoolPapers[selectedSchool] : null;

  return (
    <div>
      {/* 顶部筛选条 */}
      <div style={{ background: C.card, border: "1px solid " + C.line, borderRadius: 12, padding: "12px 14px", marginBottom: 12 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select
            value={gid}
            onChange={(e) => setGid(e.target.value)}
            style={{ flex: 1, minWidth: 140, padding: "9px 10px", fontSize: 13, fontFamily: "inherit", color: C.dark, background: C.soft, border: "1px solid " + C.line, borderRadius: 9, outline: "none" }}
          >
            {groups.map((g) => (
              <option key={g.gid} value={g.gid}>
                {(g.grade ? g.grade + " · " : "") + g.name}
              </option>
            ))}
          </select>

          <select
            value={examId}
            onChange={(e) => setExamId(e.target.value)}
            style={{ flex: 1, minWidth: 140, padding: "9px 10px", fontSize: 13, fontFamily: "inherit", color: C.dark, background: C.soft, border: "1px solid " + C.line, borderRadius: 9, outline: "none" }}
          >
            {exams.length === 0 && <option value="">暂无考试</option>}
            {exams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.name}
                {ex.date ? " · " + ex.date : ""}
                {ex.status === "closed" ? "（已停）" : ""}
              </option>
            ))}
          </select>

          <button
            onClick={() => loadBoard(gid, examId, true)}
            style={{ background: C.soft, border: "1px solid " + C.line, color: "#7a6a4a", borderRadius: 9, padding: "9px 12px", fontSize: 12.5, cursor: "pointer", fontFamily: "inherit" }}
          >
            🔄 刷新
          </button>

          <button
            onClick={() => setShowManage((v) => !v)}
            style={{
              background: showManage ? C.dark : C.soft,
              border: "1px solid " + (showManage ? C.dark : C.line),
              color: showManage ? C.cream : "#7a6a4a",
              borderRadius: 9,
              padding: "9px 12px",
              fontSize: 12.5,
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            {showManage ? "返回看板" : "场次管理"}
          </button>
        </div>

        {/* 概览条 */}
        {!showManage && !loading && (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginTop: 10, fontSize: 12.5, color: C.muted }}>
            <div>
              本场已收 <b style={{ color: C.dark }}>{students.length}</b> 名学生（共 {students.reduce((n, s) => n + (s.sheets?.length || 0), 0)} 份） · 涉及 <b style={{ color: C.dark }}>{schoolGroups.length}</b> 所学校
            </div>
            {missingMembers.length > 0 && (
              <button
                onClick={() => setShowMissing((v) => !v)}
                style={{ background: "#fdf3dc", border: "1px solid #e8c870", color: "#8a5a10", borderRadius: 14, padding: "3px 10px", fontSize: 11.5, cursor: "pointer", fontFamily: "inherit" }}
              >
                本班已建档未交 {missingMembers.length} 人 {showMissing ? "▲" : "▼"}
              </button>
            )}
          </div>
        )}

        {!showManage && showMissing && missingMembers.length > 0 && (
          <div style={{ marginTop: 10, padding: "10px 12px", background: C.soft, border: "1px solid " + C.line, borderRadius: 10, fontSize: 12, color: "#6a5a3a", lineHeight: 1.9 }}>
            <div style={{ fontSize: 11.5, color: C.dim, marginBottom: 4 }}>
              以下为本班之前建过档、但「{curExam?.name || "本场"}」尚未传卡的学生：
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {missingMembers.map((m) => (
                <span key={m.sid} style={{ background: "#fff", border: "1px solid " + C.line, borderRadius: 6, padding: "2px 8px", fontSize: 12, color: C.dark }}>
                  {m.displayName || m.name}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {err && (
        <div style={{ background: C.dangerBg, border: "1px solid #f0a0a0", borderRadius: 10, padding: "10px 14px", color: C.danger, fontSize: 13, marginBottom: 12 }}>
          ⚠ {err}
        </div>
      )}

      {/* ════════ 场次管理视图 ════════ */}
      {showManage ? (
        <div style={{ background: C.card, border: "1px solid " + C.line, borderRadius: 12, padding: 16 }}>
          <div style={{ fontSize: 14.5, fontWeight: 700, color: C.dark, marginBottom: 10 }}>
            {(curGroup?.grade ? curGroup.grade + " · " : "") + (curGroup?.name || "")} 考试场次
          </div>
          {manageMsg && (
            <div style={{ background: C.soft, border: "1px solid " + C.line, borderRadius: 8, padding: "8px 12px", fontSize: 12.5, color: C.dark, marginBottom: 10 }}>
              {manageMsg}
            </div>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="新增考试名，如：第三次月考"
              style={{ flex: 2, minWidth: 160, padding: "8px 11px", border: "1px solid " + C.border, borderRadius: 8, fontSize: 13, fontFamily: "inherit", color: C.dark }}
            />
            <input
              type="date"
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
              style={{ flex: 1, minWidth: 130, padding: "8px 10px", border: "1px solid " + C.border, borderRadius: 8, fontSize: 13, fontFamily: "inherit", color: C.dark }}
            />
            <button
              onClick={createExam}
              disabled={manageBusy}
              style={{ background: C.dark, color: C.cream, border: "none", borderRadius: 8, padding: "8px 16px", fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}
            >
              + 新建场次
            </button>
          </div>

          {exams.map((ex) => (
            <div
              key={ex.id}
              style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "10px 0", borderTop: "1px solid " + C.line }}
            >
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: C.dark }}>{ex.name}</div>
                <div style={{ fontSize: 11.5, color: C.dim, marginTop: 2 }}>
                  {ex.date ? ex.date + " · " : ""}状态：{STATUS_TEXT[ex.status] || "已开放"}
                </div>
              </div>
              <button
                onClick={() => toggleExamClosed(ex)}
                disabled={manageBusy}
                style={{ background: C.soft, border: "1px solid " + C.line, color: "#6a5a3a", borderRadius: 8, padding: "6px 12px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
              >
                {ex.status === "closed" ? "恢复上传" : "停用上传"}
              </button>
            </div>
          ))}
        </div>
      ) : loading ? (
        <div style={{ textAlign: "center", padding: "36px 16px", color: C.muted, fontSize: 13 }}>正在加载考情…</div>
      ) : selectedSchool && activeSchoolGroup ? (
        /* ════════ 同校集中看卡视图 ════════ */
        <div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 12 }}>
            <button
              onClick={() => {
                setSelectedSchool("");
                setOpenSid("");
              }}
              style={{ background: C.card, border: "1px solid " + C.line, color: C.dark, borderRadius: 9, padding: "7px 13px", fontSize: 12.5, cursor: "pointer", fontFamily: "inherit", fontWeight: 600 }}
            >
              ← 返回各校总览
            </button>
            <div style={{ fontSize: 14, fontWeight: 700, color: C.dark }}>
              {selectedSchool}（{activeSchoolGroup.students.length} 人）
            </div>
          </div>

          {/* 该校原卷照片区 */}
          <div style={{ background: C.card, border: "1px solid " + C.line, borderRadius: 12, padding: "12px 14px", marginBottom: 12 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: C.dark }}>
                  📖 {selectedSchool}原卷照片
                  {curPaperMeta?.count ? (
                    <span style={{ marginLeft: 8, fontSize: 11.5, fontWeight: 500, color: C.good }}>
                      已存 {curPaperMeta.count} 页（{curPaperMeta.source === "parent" ? "家长提供" : "老师上传"}）
                    </span>
                  ) : (
                    <span style={{ marginLeft: 8, fontSize: 11.5, fontWeight: 400, color: C.dim }}>未上传（可选）</span>
                  )}
                </div>
                <div style={{ fontSize: 11.5, color: C.dim, marginTop: 2 }}>
                  支持上传图片或 PDF（最多 {PAPER_MAX_PAGES} 页；带答案的 PDF 可按页码只转正文），看同校学生答题卡时随时对照。
                </div>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  onClick={() => paperInputRef.current?.click()}
                  disabled={paperBusy}
                  style={{ background: C.accent, border: "none", color: "#3a2a10", borderRadius: 8, padding: "7px 12px", fontSize: 12, fontWeight: 600, cursor: paperBusy ? "default" : "pointer", fontFamily: "inherit" }}
                >
                  {paperBusy ? "处理中…" : curPaperMeta?.count ? "🔄 替换原卷" : "📄 上传原卷（图/PDF）"}
                </button>
                {curPaperMeta?.count > 0 && (
                  <button
                    onClick={handleDeleteSchoolPaper}
                    disabled={paperBusy}
                    style={{ background: "transparent", border: "1px solid #e0a0a0", color: C.danger, borderRadius: 8, padding: "7px 10px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    删除
                  </button>
                )}
              </div>
              <input
                ref={paperInputRef}
                type="file"
                accept="image/*,application/pdf,.pdf"
                multiple
                style={{ display: "none" }}
                onChange={handleUploadSchoolPaper}
              />
            </div>

            {pdfPending && (
              <div style={{ marginTop: 10, padding: "10px 12px", background: C.cream, border: "1px solid " + C.accent + "88", borderRadius: 10, fontSize: 12.5, color: C.dark }}>
                <div style={{ lineHeight: 1.6 }}>
                  已读取「{pdfPending.fileName}」（共 <b>{pdfPending.numPages}</b> 页）
                  {pdfPending.hasAnswerSection
                    ? `，已自动识别试卷正文为第 1～${pdfPending.bodyEnd} 页（跳过末尾参考答案）`
                    : `，单校原卷最多上传 ${PAPER_MAX_PAGES} 页，请确认要转换的页码范围`}
                  ：
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                  <span style={{ fontSize: 12, color: C.muted }}>第</span>
                  <input
                    type="number"
                    min={1}
                    max={pdfPending.numPages}
                    value={pdfPending.start}
                    disabled={paperBusy}
                    onChange={(e) => setPdfPending((p) => (p ? { ...p, start: e.target.value } : p))}
                    style={{ width: 54, padding: "4px 6px", fontSize: 12.5, textAlign: "center", border: "1px solid " + C.border, borderRadius: 6, background: "#fff", color: C.dark }}
                  />
                  <span style={{ fontSize: 12, color: C.muted }}>至</span>
                  <input
                    type="number"
                    min={1}
                    max={pdfPending.numPages}
                    value={pdfPending.end}
                    disabled={paperBusy}
                    onChange={(e) => setPdfPending((p) => (p ? { ...p, end: e.target.value } : p))}
                    style={{ width: 54, padding: "4px 6px", fontSize: 12.5, textAlign: "center", border: "1px solid " + C.border, borderRadius: 6, background: "#fff", color: C.dark }}
                  />
                  <span style={{ fontSize: 12, color: C.muted }}>
                    页（共 {Math.max(0, (Number(pdfPending.end) || 0) - (Number(pdfPending.start) || 0) + 1)} 页）
                  </span>
                  <button
                    onClick={() => confirmPdfPaperUpload()}
                    disabled={paperBusy}
                    style={{ background: C.dark, color: C.cream, border: "none", borderRadius: 7, padding: "5px 12px", fontSize: 12, fontWeight: 600, cursor: paperBusy ? "default" : "pointer", fontFamily: "inherit" }}
                  >
                    {paperBusy ? "转换中…" : "确认转图并上传"}
                  </button>
                  <button
                    onClick={clearPdfPending}
                    disabled={paperBusy}
                    style={{ background: "transparent", border: "1px solid " + C.line, color: C.muted, borderRadius: 7, padding: "5px 10px", fontSize: 12, cursor: paperBusy ? "default" : "pointer", fontFamily: "inherit" }}
                  >
                    取消
                  </button>
                </div>
              </div>
            )}

            {paperMsg && (
              <div style={{ marginTop: 8, fontSize: 12, color: paperMsg.includes("失败") ? C.danger : C.good }}>
                {paperMsg}
              </div>
            )}

            <div style={{ marginTop: 10 }}>
              <input
                value={paperNote}
                onChange={(e) => setPaperNote(e.target.value)}
                placeholder="原卷补充说明（选填，如：第15题临时改数、最后一题换题等，上传原卷时一并保存）"
                maxLength={200}
                style={{ width: "100%", boxSizing: "border-box", padding: "7px 10px", fontSize: 12, fontFamily: "inherit", color: C.dark, background: C.soft, border: "1px solid " + C.line, borderRadius: 8, outline: "none" }}
              />
            </div>

            {Array.isArray(curPaperImgs) && curPaperImgs.length > 0 && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(84px, 1fr))", gap: 8, marginTop: 10 }}>
                {curPaperImgs.map((im, idx) => (
                  <button
                    key={idx}
                    onClick={() => openSchoolPaperViewer(idx)}
                    style={{ padding: 0, border: "1px solid " + C.line, borderRadius: 8, overflow: "hidden", background: C.soft, cursor: "zoom-in", position: "relative" }}
                  >
                    <img src={im.dataUrl} alt={`原卷第${idx + 1}页`} style={{ width: "100%", height: 104, objectFit: "cover", display: "block" }} />
                    <span style={{ position: "absolute", left: 4, top: 4, background: "rgba(42,34,24,0.72)", color: C.cream, fontSize: 10, padding: "2px 5px", borderRadius: 4 }}>
                      原卷 {idx + 1}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 该校学生列表 */}
          {activeSchoolGroup.students.map((stu) => {
            const isOpen = openSid === stu.sid;
            const scEntry = scores[stu.sid + "|" + examId];
            const hasScore = scEntry && scEntry.score !== undefined && scEntry.score !== null && scEntry.score !== "";
            const pageSum = (stu.sheets || []).reduce((n, sh) => n + (sh.imageCount || 0), 0);

            return (
              <div
                key={stu.sid}
                style={{ background: C.card, border: "1px solid " + (isOpen ? C.accent : C.line), borderRadius: 12, marginBottom: 10, overflow: "hidden" }}
              >
                <div
                  onClick={() => toggleStudent(stu)}
                  style={{ padding: "12px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, cursor: "pointer", background: isOpen ? C.cream : C.card }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 14.5, fontWeight: 700, color: C.dark }}>{stu.name}</span>
                      <span
                        onClick={(e) => {
                          e.stopPropagation();
                          editStudentScore(stu);
                        }}
                        title="点击录入或修改分数"
                        style={{
                          background: hasScore ? C.goodBg : C.soft,
                          border: "1px solid " + (hasScore ? "#a8d0a8" : C.line),
                          color: hasScore ? C.good : C.dim,
                          borderRadius: 6,
                          padding: "1px 8px",
                          fontSize: 11.5,
                          fontWeight: hasScore ? 700 : 400,
                          cursor: "pointer",
                        }}
                      >
                        {hasScore ? `${scEntry.score} 分 ✎` : "+ 填分数"}
                      </span>
                    </div>
                    <div style={{ fontSize: 11.5, color: C.dim, marginTop: 3 }}>
                      共 {pageSum} 页 · {fmtShortTime(stu.lastAt)}
                    </div>
                  </div>
                  <span style={{ fontSize: 12, color: C.muted, flexShrink: 0 }}>{isOpen ? "收起 ▲" : "看答题卡 ▼"}</span>
                </div>

                {isOpen && (
                  <div style={{ padding: "10px 14px 14px", borderTop: "1px solid " + C.line, background: "#fffdf8" }}>
                    {curPaperMeta?.count > 0 && (
                      <div style={{ marginBottom: 10 }}>
                        <button
                          onClick={() => openSchoolPaperViewer(0)}
                          style={{ background: C.soft, border: "1px solid " + C.line, color: C.dark, borderRadius: 8, padding: "6px 12px", fontSize: 12, cursor: "pointer", fontFamily: "inherit", fontWeight: 600 }}
                        >
                          📖 对照{selectedSchool}原卷（{curPaperMeta.count} 页）
                        </button>
                      </div>
                    )}

                    {(stu.sheets || []).map((sh, sIdx) => {
                      const data = sheetImgs[sh.id];
                      const busy = imgBusy === sh.id && !data;
                      const isPdf = Array.isArray(data) && data.some((im) => im.mediaType === "application/pdf");
                      const fbState = basicFbs[sh.id];

                      return (
                        <div key={sh.id} style={{ marginTop: sIdx > 0 ? 12 : 0 }}>
                          {/* 基础题 AI 初步提示留痕（家长端同步） */}
                          <div style={{ marginBottom: 10, background: C.soft, border: "1px solid " + C.line, borderRadius: 9, padding: "9px 11px", fontSize: 12 }}>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                              <span style={{ fontWeight: 700, color: C.dark }}>基础题 AI 初步提示（家长端同步）</span>
                              <button
                                onClick={() => runBasicFb(sh.id, !!fbState?.feedback)}
                                disabled={!!fbState?.loading}
                                style={{ background: "#fff", border: "1px solid " + C.line, color: "#6a5a3a", borderRadius: 7, padding: "3px 9px", fontSize: 11.5, cursor: fbState?.loading ? "default" : "pointer", fontFamily: "inherit" }}
                              >
                                {fbState?.loading ? "分析中…" : fbState?.feedback ? "重新生成" : "生成预览"}
                              </button>
                            </div>
                            {fbState?.error && <div style={{ color: C.danger, marginTop: 6 }}>⚠ {fbState.error}</div>}
                            {fbState?.message && !fbState?.feedback && (
                              <div style={{ color: C.muted, marginTop: 6, lineHeight: 1.7 }}>{fbState.message}</div>
                            )}
                            {fbState?.feedback && (
                              <div style={{ marginTop: 6, lineHeight: 1.75, color: "#4a3a26" }}>
                                <div>{fbState.feedback.summary}</div>
                                {(fbState.feedback.confirmedIssues || []).map((it, k) => (
                                  <div key={k} style={{ marginTop: 5 }}>
                                    · <b style={{ color: C.dark }}>{it.question}</b>
                                    {it.category && (
                                      <span style={{ marginLeft: 6, background: "#fff", border: "1px solid " + C.line, color: "#8a5a18", borderRadius: 5, padding: "0 6px", fontSize: 11, fontWeight: 600 }}>
                                        {it.category}
                                      </span>
                                    )}
                                    ：{it.issue}
                                    {it.tip ? <div style={{ color: C.muted, fontSize: 11.5, paddingLeft: 10 }}>注意：{it.tip}</div> : null}
                                  </div>
                                ))}
                                {(fbState.feedback.uncertainItems || []).map((u, k) => (
                                  <div key={k} style={{ marginTop: 4, color: "#8a6020" }}>
                                    · [拿不准] {u.question}：{u.reason}
                                  </div>
                                ))}
                              </div>
                            )}
                            {!fbState && (
                              <div style={{ color: C.dim, marginTop: 4 }}>
                                {curPaperMeta?.count ? "尚未生成，可点右上角「生成预览」查看。" : "暂未上传该校原卷，补传后即可对照生成基础题提示。"}
                              </div>
                            )}
                          </div>
                          {stu.sheets.length > 1 && (
                            <div style={{ fontSize: 11.5, color: C.dim, marginBottom: 6 }}>
                              第 {sIdx + 1} 次提交（{fmtShortTime(sh.createdAt)}）{sh.note ? " · 备注：" + sh.note : ""}
                            </div>
                          )}
                          {busy ? (
                            <div style={{ fontSize: 12.5, color: C.dim, padding: "10px 0" }}>正在并发拉取原图…</div>
                          ) : data?.error ? (
                            <div style={{ fontSize: 12.5, color: C.danger }}>⚠ {data.error}</div>
                          ) : Array.isArray(data) && isPdf ? (
                            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                              {data.map((im, i) => (
                                <div key={i} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: C.soft, border: "1px solid " + C.line, borderRadius: 8, padding: "8px 12px" }}>
                                  <span style={{ fontSize: 12.5, color: C.dark }}>
                                    {im.mediaType === "application/pdf" ? `PDF 原卷（第 ${i + 1} 份）` : `图片第 ${i + 1} 页`}
                                  </span>
                                  <a
                                    href={im.mediaType === "application/pdf" ? im.blobUrl : im.dataUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    style={{ background: C.dark, color: C.cream, borderRadius: 7, padding: "5px 12px", fontSize: 12, textDecoration: "none" }}
                                  >
                                    打开查看
                                  </a>
                                </div>
                              ))}
                            </div>
                          ) : Array.isArray(data) ? (
                            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(100px, 1fr))", gap: 8 }}>
                              {data.map((im, i) => (
                                <button
                                  key={i}
                                  onClick={() =>
                                    setViewer({
                                      items: data.map((x, k) => ({
                                        dataUrl: x.dataUrl,
                                        label: `${stu.name} · 第 ${k + 1} 页`,
                                      })),
                                      index: i,
                                      title: `${selectedSchool} · ${stu.name}`,
                                    })
                                  }
                                  style={{ padding: 0, border: "1px solid " + C.line, borderRadius: 9, overflow: "hidden", background: C.soft, cursor: "zoom-in", position: "relative" }}
                                >
                                  <img src={im.dataUrl} alt={`第${i + 1}页`} style={{ width: "100%", height: 128, objectFit: "contain", display: "block" }} />
                                  <span style={{ position: "absolute", left: 4, top: 4, background: "rgba(42,34,24,0.72)", color: C.cream, fontSize: 10, padding: "2px 5px", borderRadius: 4 }}>
                                    第 {i + 1} 页
                                  </span>
                                </button>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : schoolGroups.length === 0 ? (
        <div style={{ textAlign: "center", padding: "40px 20px", color: C.muted, background: C.soft, borderRadius: 12, border: "1px dashed #c8b898", fontSize: 13.5 }}>
          「{curExam?.name || "本场考试"}」目前还没有收到答题卡
        </div>
      ) : (
        /* ════════ 各校考情总览卡片 ════════ */
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {schoolGroups.map((sg) => (
            <div
              key={sg.school}
              onClick={() => setSelectedSchool(sg.school)}
              style={{ background: C.card, border: "1px solid " + C.line, borderRadius: 12, padding: "14px 16px", cursor: "pointer" }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 15, fontWeight: 700, color: C.dark }}>{sg.school}</span>
                  <span style={{ background: C.dark, color: C.cream, borderRadius: 12, padding: "1px 9px", fontSize: 11.5, fontWeight: 600 }}>
                    {sg.students.length} 人
                  </span>
                  {sg.paper?.count > 0 && (
                    <span style={{ background: C.goodBg, border: "1px solid #a8d0a8", color: C.good, borderRadius: 6, padding: "1px 7px", fontSize: 11 }}>
                      已挂原卷 {sg.paper.count} 页{sg.paper.source === "parent" ? "（家长提供）" : ""}
                    </span>
                  )}
                </div>
                <span style={{ fontSize: 12, color: C.accent, fontWeight: 600, flexShrink: 0 }}>集中看卡 ›</span>
              </div>

              <div style={{ fontSize: 12, color: C.muted, marginTop: 6 }}>
                共 {sg.totalSheets} 份答题卡
                {sg.scoredCount > 0
                  ? ` · 已填分 ${sg.scoredCount} 人（${sg.minScore === sg.maxScore ? sg.minScore + " 分" : sg.minScore + " ~ " + sg.maxScore + " 分"}）`
                  : " · 暂未填分数"}
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 9 }}>
                {sg.students.map((stu) => {
                  const sc = scores[stu.sid + "|" + examId]?.score;
                  return (
                    <span
                      key={stu.sid}
                      style={{ background: C.soft, border: "1px solid " + C.line, borderRadius: 7, padding: "3px 8px", fontSize: 12, color: C.dark }}
                    >
                      {stu.name}
                      {sc !== undefined && sc !== null && sc !== "" ? (
                        <span style={{ color: C.good, fontWeight: 600, marginLeft: 4 }}>{sc}</span>
                      ) : null}
                    </span>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {viewer && (
        <SheetImageViewer
          items={viewer.items}
          index={viewer.index}
          title={viewer.title}
          onClose={() => setViewer(null)}
        />
      )}
    </div>
  );
}
