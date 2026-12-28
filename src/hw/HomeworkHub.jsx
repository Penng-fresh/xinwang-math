// 前台「课后作业」统一入口（学生/家长端）
// 支持按班次筛选每周作业包、记住班次与姓名、线上选填秒判 + 纸笔拍照 AI 批改（方式 A + 订正复查 + 追问 + 标给彭老师核实）

import { useState, useEffect, useRef, lazy, Suspense } from "react";
import { compressImageFile, isLikelyImageFile } from "../utils/compressImage.js";

const LazyMathText = lazy(() =>
  import("../components/MathText.jsx").then((m) => ({ default: m.MathText }))
);
const LazyMathBlock = lazy(() =>
  import("../components/MathText.jsx").then((m) => ({ default: m.MathBlock }))
);

const GID_KEY = "xw_ahw_gid";
const NAME_KEY = "xw_ahw_student_name";
const RECENT_NAMES_KEY = "recent_student_names";
const MAX_UPLOAD_IMAGES = 3;
const MAX_SELECT_QUESTIONS = 10;
const HW_FETCH_TIMEOUT_MS = 160000;

async function fetchWithTimeout(url, options, timeoutMs = HW_FETCH_TIMEOUT_MS, abortRef = null) {
  const ctl = new AbortController();
  const state = { timedOut: false, userCanceled: false };
  if (abortRef) {
    abortRef.current = () => {
      state.userCanceled = true;
      ctl.abort();
    };
  }
  const timer = setTimeout(() => {
    state.timedOut = true;
    ctl.abort();
  }, timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctl.signal });
  } catch (err) {
    if (err?.name === "AbortError") {
      if (state.userCanceled) throw new Error("已取消本次提交，可直接重新点击批改。");
      if (state.timedOut) throw new Error("批改等待超时（可能网络波动或一次拍题过多），已自动中断，建议减少单次勾选或再试一次。");
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (abortRef) abortRef.current = null;
  }
}

const HW_GRADE_ALIAS = {
  初一: "初一",
  七年级: "初一",
  g7: "初一",
  "7": "初一",
  初二: "初二",
  八年级: "初二",
  g8: "初二",
  "8": "初二",
  初三: "初三",
  九年级: "初三",
  g9: "初三",
  "9": "初三",
};

function normalizeHwGrade(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  return HW_GRADE_ALIAS[s] || HW_GRADE_ALIAS[s.toLowerCase()] || "";
}

function getHwUrlParams() {
  try {
    const sp = new URLSearchParams(location.search);
    return {
      gid: (sp.get("gid") || "").trim(),
      pack: (sp.get("pack") || "").trim(),
      grade: normalizeHwGrade(sp.get("grade")),
    };
  } catch {
    return { gid: "", pack: "", grade: "" };
  }
}

const STATUS_META = {
  pass_first: { text: "一次通过", bg: "#e6f5ea", border: "#7bc48a", color: "#226b34" },
  pass_fixed: { text: "订正通过", bg: "#e5f1fc", border: "#7cb0e6", color: "#1d568f" },
  needs_fix: { text: "待订正", bg: "#fdeee8", border: "#e89878", color: "#a83818" },
  blank: { text: "未动笔", bg: "#f4efe4", border: "#cbb994", color: "#7a5e28" },
};

function compressPhoto(file) {
  return compressImageFile(file, { maxSide: 1150, quality: 0.78 });
}

function getSavedName() {
  try {
    const n = localStorage.getItem(NAME_KEY);
    if (n) return n;
    const recent = JSON.parse(localStorage.getItem(RECENT_NAMES_KEY) || "[]");
    return Array.isArray(recent) && recent[0] ? recent[0] : "";
  } catch {
    return "";
  }
}

function saveStudentIdentity(gid, name) {
  try {
    if (gid !== undefined) localStorage.setItem(GID_KEY, gid || "");
    if (name) {
      localStorage.setItem(NAME_KEY, name);
      const raw = JSON.parse(localStorage.getItem(RECENT_NAMES_KEY) || "[]");
      const list = Array.isArray(raw) ? raw.filter((x) => x !== name) : [];
      list.unshift(name);
      localStorage.setItem(RECENT_NAMES_KEY, JSON.stringify(list.slice(0, 5)));
    }
  } catch {}
}

export default function HomeworkHub({ onSwitchGrade, onSwitchTutor, onGoExam, onOpenLegacy }) {
  const urlParamsRef = useRef(getHwUrlParams());
  const urlGid = urlParamsRef.current.gid;
  const urlPack = urlParamsRef.current.pack;
  const urlGrade = urlParamsRef.current.grade;
  const autoOpenedPackRef = useRef(false);

  const [groups, setGroups] = useState([]);
  const [packs, setPacks] = useState([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogErr, setCatalogErr] = useState("");
  const [packLockedGid, setPackLockedGid] = useState("");

  const [selectedGid, setSelectedGid] = useState(() => {
    if (urlGid) return urlGid;
    try {
      return localStorage.getItem(GID_KEY) || "";
    } catch {
      return "";
    }
  });
  const [studentName, setStudentName] = useState(getSavedName);

  // 当前打开的单期作业
  const [activePackId, setActivePackId] = useState("");
  const [packDetail, setPackDetail] = useState(null);
  const [packLoading, setPackLoading] = useState(false);
  const [packErr, setPackErr] = useState("");

  // 选填部分状态
  const [objAnswers, setObjAnswers] = useState({});
  const [objResult, setObjResult] = useState(null);
  const [objSubmitting, setObjSubmitting] = useState(false);
  const [objStartTs, setObjStartTs] = useState(0);

  // 拍照解答部分状态
  const [photoProgress, setPhotoProgress] = useState({});
  const [selectedQIds, setSelectedQIds] = useState([]);
  const [images, setImages] = useState([]);
  const [note, setNote] = useState("");
  const [grading, setGrading] = useState(false);
  const [gradingSec, setGradingSec] = useState(0);

  // 批改对话会话
  const [sessionId, setSessionId] = useState("");
  const [sessionToken, setSessionToken] = useState("");
  const [sessionItems, setSessionItems] = useState([]);
  const [messages, setMessages] = useState([]);
  const [remainingTurns, setRemainingTurns] = useState(8);
  const [remainingPhotos, setRemainingPhotos] = useState(4);
  const [revealedAnswer, setRevealedAnswer] = useState(false);
  const [confirmReveal, setConfirmReveal] = useState(false);
  const [needsTeacherCheck, setNeedsTeacherCheck] = useState(false);
  const [flagging, setFlagging] = useState(false);
  const [pendingRevImg, setPendingRevImg] = useState(null);
  const [chatInput, setChatInput] = useState("");
  const [sending, setSending] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [actionErr, setActionErr] = useState("");
  const [showStems, setShowStems] = useState(false);

  const fileRef = useRef(null);
  const camRef = useRef(null);
  const revFileRef = useRef(null);
  const revCamRef = useRef(null);
  const chatEndRef = useRef(null);

  const loadCatalog = async () => {
    setCatalogLoading(true);
    setCatalogErr("");
    try {
      const res = await fetch("/api/tutor?scope=ahw&action=catalog");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "加载作业列表失败");
      const loadedGroups = Array.isArray(data.groups) ? data.groups : [];
      const loadedPacks = Array.isArray(data.packs) ? data.packs : [];
      setGroups(loadedGroups);
      setPacks(loadedPacks);

      // 按 URL 专属参数自动锁定班次/年级并直达指定作业包
      let resolvedGid = urlGid || "";
      const targetPack = urlPack ? loadedPacks.find((p) => p.id === urlPack) : null;
      if (!resolvedGid && targetPack && Array.isArray(targetPack.groupIds) && targetPack.groupIds.length === 1) {
        resolvedGid = targetPack.groupIds[0];
        setPackLockedGid(resolvedGid);
      }
      if (!resolvedGid && urlGrade) {
        const gradeGroups = loadedGroups.filter((g) => g.grade === urlGrade);
        if (gradeGroups.length === 1) {
          resolvedGid = gradeGroups[0].gid;
        } else if (gradeGroups.length > 1) {
          setSelectedGid((prev) => (gradeGroups.some((g) => g.gid === prev) ? prev : gradeGroups[0].gid));
        }
      }
      if (resolvedGid) {
        setSelectedGid(resolvedGid);
        saveStudentIdentity(resolvedGid, studentName.trim());
      }
      if (targetPack && !autoOpenedPackRef.current) {
        autoOpenedPackRef.current = true;
        openPack(targetPack.id, resolvedGid);
      }
    } catch (e) {
      setCatalogErr(e.message || "网络异常，请刷新重试");
    } finally {
      setCatalogLoading(false);
    }
  };

  useEffect(() => {
    loadCatalog();
  }, []);

  useEffect(() => {
    if (messages.length > 0 && chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages.length, sending, revealing]);

  const resetPhotoSession = () => {
    setImages([]);
    setNote("");
    setSessionId("");
    setSessionToken("");
    setSessionItems([]);
    setMessages([]);
    setRemainingTurns(8);
    setRemainingPhotos(4);
    setRevealedAnswer(false);
    setConfirmReveal(false);
    setNeedsTeacherCheck(false);
    setPendingRevImg(null);
    setChatInput("");
    setActionErr("");
  };

  const openPack = async (packId, overrideGid) => {
    setActivePackId(packId);
    setPackDetail(null);
    setPackLoading(true);
    setPackErr("");
    setObjAnswers({});
    setObjResult(null);
    setPhotoProgress({});
    setSelectedQIds([]);
    resetPhotoSession();

    const effectiveGid = overrideGid !== undefined ? overrideGid : selectedGid;
    const cleanName = studentName.trim();
    saveStudentIdentity(effectiveGid, cleanName);

    try {
      const qs = new URLSearchParams({ scope: "ahw", action: "pack", packId });
      if (cleanName) qs.set("studentName", cleanName);
      if (effectiveGid) qs.set("gid", effectiveGid);
      const res = await fetch(`/api/tutor?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "加载作业失败");
      const p = data.pack;
      setPackDetail(p);
      setObjResult(data.myObjective || null);
      setObjStartTs(Date.now());
      const prog = data.myPhotoProgress || {};
      setPhotoProgress(prog);
      // 默认勾选全部未通过的必做解答题（单次上限 10 题，家长正反两页拍 2 张即可一次传完）
      const pqs = p.photoQuestions || [];
      const todoReq = pqs.filter(
        (q) => !q.optional && prog[q.id] !== "pass_first" && prog[q.id] !== "pass_fixed"
      );
      const defaultPick = (todoReq.length > 0 ? todoReq : pqs.filter((q) => !q.optional)).slice(0, MAX_SELECT_QUESTIONS);
      setSelectedQIds((defaultPick.length > 0 ? defaultPick : pqs.slice(0, MAX_SELECT_QUESTIONS)).map((q) => q.id));
    } catch (e) {
      setPackErr(e.message || "加载作业失败");
    } finally {
      setPackLoading(false);
    }
  };

  const handleSelectGid = (gid) => {
    setSelectedGid(gid);
    saveStudentIdentity(gid, studentName.trim());
  };

  // URL 专属入口隔离：带 gid/grade/单班 pack 时仅展示本班/本年级，杜绝家长点错年级
  const lockedGid = urlGid || packLockedGid;
  const visibleGroups = lockedGid
    ? groups.filter((g) => g.gid === lockedGid)
    : urlGrade
    ? groups.filter((g) => g.grade === urlGrade)
    : groups;
  const isScopeLocked = Boolean(lockedGid || urlGrade);
  const currentGroupObj = groups.find((g) => g.gid === selectedGid) || visibleGroups[0] || null;
  const inferredGrade = urlGrade || (currentGroupObj && currentGroupObj.grade) || "";

  const filteredPacks = packs.filter((p) => {
    if (selectedGid) {
      if (!Array.isArray(p.groupIds) || p.groupIds.length === 0) return !isScopeLocked;
      return p.groupIds.includes(selectedGid);
    }
    if (urlGrade) {
      const allowedIds = new Set(visibleGroups.map((g) => g.gid));
      if (!Array.isArray(p.groupIds) || p.groupIds.length === 0) return false;
      return p.groupIds.some((id) => allowedIds.has(id));
    }
    return true;
  });

  // ── 提交选填部分 ──
  const handleSubmitObjective = async () => {
    const cleanName = studentName.trim();
    if (!cleanName) {
      setActionErr("请先在上方填写学生姓名");
      return;
    }
    saveStudentIdentity(selectedGid, cleanName);
    setObjSubmitting(true);
    setActionErr("");
    try {
      const durationSec = Math.max(1, Math.round((Date.now() - objStartTs) / 1000));
      const res = await fetch("/api/tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "ahw",
          action: "ahw_submit_obj",
          packId: packDetail.id,
          gid: selectedGid,
          studentName: cleanName,
          answers: objAnswers,
          durationSec,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "提交失败");
      setObjResult(data.result);
    } catch (e) {
      setActionErr(e.message || "提交失败，请重试");
    } finally {
      setObjSubmitting(false);
    }
  };

  // ── 选图/拍照 ──
  const handlePickPhotos = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => isLikelyImageFile(f));
    if (files.length === 0) return;
    setActionErr("");
    const room = Math.max(0, MAX_UPLOAD_IMAGES - images.length);
    const chosen = files.slice(0, room);
    if (chosen.length === 0) {
      setActionErr(`单次最多上传 ${MAX_UPLOAD_IMAGES} 张照片`);
      return;
    }
    try {
      const compressed = [];
      for (const f of chosen) {
        compressed.push(await compressPhoto(f));
      }
      setImages((prev) => [...prev, ...compressed].slice(0, MAX_UPLOAD_IMAGES));
    } catch (e) {
      setActionErr(e.message || "图片处理失败");
    }
  };

  const handleStartPhotoGrade = async () => {
    const cleanName = studentName.trim();
    if (!cleanName) {
      setActionErr("请先填写学生姓名");
      return;
    }
    if (selectedQIds.length === 0) {
      setActionErr("请至少勾选 1 道本次提交的题号");
      return;
    }
    if (images.length === 0) {
      setActionErr("请先拍照或选择作业照片");
      return;
    }
    saveStudentIdentity(selectedGid, cleanName);
    setGrading(true);
    setGradingSec(0);
    setActionErr("");
    const timer = setInterval(() => setGradingSec((s) => s + 1), 1000);
    try {
      const res = await fetchWithTimeout(
        "/api/tutor",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            scope: "ahw",
            action: "ahw_photo_start",
            packId: packDetail.id,
            gid: selectedGid,
            studentName: cleanName,
            questionIds: selectedQIds,
            images: images.map((im) => ({ data: im.data, mediaType: im.mediaType })),
            note: note.trim(),
          }),
        },
        HW_FETCH_TIMEOUT_MS
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "批改失败，请稍后重试");
      setSessionId(data.sessionId);
      setSessionToken(data.sessionToken);
      setSessionItems(data.items || []);
      setMessages(data.messages || []);
      setRemainingTurns(data.remainingTurns ?? 8);
      setRemainingPhotos(data.remainingPhotos ?? 4);
      setNeedsTeacherCheck(Boolean(data.needsTeacherCheck));
      // 同步本地进度展示
      setPhotoProgress((prev) => {
        const next = { ...prev };
        (data.items || []).forEach((it) => {
          next[it.questionId] = it.status;
        });
        return next;
      });
    } catch (e) {
      setActionErr(e.message || "网络异常，请重试");
    } finally {
      clearInterval(timer);
      setGrading(false);
    }
  };

  const handlePickRevision = async (fileList) => {
    const f = fileList && fileList[0];
    if (!f) return;
    setActionErr("");
    try {
      const comp = await compressPhoto(f);
      setPendingRevImg(comp);
    } catch (e) {
      setActionErr(e.message || "图片处理失败");
    }
  };

  const handleSendChat = async () => {
    if (!chatInput.trim() && !pendingRevImg) return;
    setSending(true);
    setActionErr("");
    try {
      const res = await fetchWithTimeout(
        "/api/tutor",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            scope: "ahw",
            action: "ahw_photo_chat",
            packId: packDetail.id,
            sessionId,
            sessionToken,
            message: chatInput.trim(),
            imageData: pendingRevImg ? pendingRevImg.data : undefined,
            mediaType: pendingRevImg ? pendingRevImg.mediaType : undefined,
          }),
        },
        100000
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "发送失败");
      setSessionItems(data.items || sessionItems);
      setMessages(data.messages || []);
      setRemainingTurns(data.remainingTurns ?? remainingTurns);
      setRemainingPhotos(data.remainingPhotos ?? remainingPhotos);
      setChatInput("");
      setPendingRevImg(null);
      setPhotoProgress((prev) => {
        const next = { ...prev };
        (data.items || []).forEach((it) => {
          next[it.questionId] = it.status;
        });
        return next;
      });
    } catch (e) {
      setActionErr(e.message || "发送失败，请重试");
    } finally {
      setSending(false);
    }
  };

  const handleReveal = async () => {
    setConfirmReveal(false);
    setRevealing(true);
    setActionErr("");
    try {
      const res = await fetchWithTimeout(
        "/api/tutor",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            scope: "ahw",
            action: "ahw_photo_reveal",
            packId: packDetail.id,
            sessionId,
            sessionToken,
          }),
        },
        100000
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "获取解答失败");
      setMessages(data.messages || []);
      setRevealedAnswer(true);
    } catch (e) {
      setActionErr(e.message || "获取解答失败");
    } finally {
      setRevealing(false);
    }
  };

  const handleFlagTeacher = async () => {
    if (needsTeacherCheck || flagging) return;
    setFlagging(true);
    setActionErr("");
    try {
      const res = await fetch("/api/tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "ahw",
          action: "ahw_flag_teacher",
          packId: packDetail.id,
          sessionId,
          sessionToken,
          flagNote: "怀疑 AI 看错图或有疑问，请彭老师核实",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "标记失败");
      setNeedsTeacherCheck(true);
    } catch (e) {
      setActionErr(e.message || "标记失败");
    } finally {
      setFlagging(false);
    }
  };

  const toggleQId = (qid) => {
    setSelectedQIds((prev) =>
      prev.includes(qid) ? prev.filter((x) => x !== qid) : prev.length < MAX_SELECT_QUESTIONS ? [...prev, qid] : prev
    );
  };

  return (
    <div style={{ minHeight: "100vh", background: "#f5f0e8", fontFamily: "'Noto Sans SC','PingFang SC',sans-serif", paddingBottom: 60 }}>
      {/* 顶栏 */}
      <div style={{ background: "#2a2218", padding: "14px 20px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 10, letterSpacing: 3, color: "#6a5a3a", marginBottom: 2 }}>信望数理 · 彭老师</div>
          <div style={{ fontSize: 18, fontWeight: 700, color: "#f0e8d0" }}>课后作业</div>
        </div>
        {onGoExam && (
          <button
            onClick={onGoExam}
            style={{ background: "transparent", border: "1px solid rgba(240,232,208,0.25)", color: "#d0c0a0", borderRadius: 16, padding: "6px 14px", fontSize: 12, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}
          >
            考试答题卡上传 ›
          </button>
        )}
      </div>

      <div style={{ padding: "16px 16px 24px", maxWidth: 680, margin: "0 auto" }}>
        {/* 三格并列切换栏 */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, background: "#ece4d4", padding: 4, borderRadius: 12, marginBottom: 14 }}>
          <button style={{ background: "#2a2218", color: "#f0e8d0", border: "none", borderRadius: 9, padding: "9px 4px", fontSize: 13, fontWeight: 700, cursor: "default", fontFamily: "inherit", whiteSpace: "nowrap" }}>
            📝 课后作业
          </button>
          <button
            onClick={() => onSwitchTutor && onSwitchTutor(inferredGrade)}
            style={{ background: "transparent", color: "#6a5a3a", border: "none", borderRadius: 9, padding: "9px 4px", fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}
          >
            💡 拍照讲题
          </button>
          <button
            onClick={onSwitchGrade}
            style={{ background: "transparent", color: "#6a5a3a", border: "none", borderRadius: 9, padding: "9px 4px", fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}
          >
            ✍️ 计算查错
          </button>
        </div>

        {/* 班次与姓名栏（记住在本机；专属链接自动锁班次，不露其他年级） */}
        <div style={{ background: "#fff", border: "1px solid #e0d0b0", borderRadius: 12, padding: "12px 14px", marginBottom: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: visibleGroups.length > 0 ? "1fr 1fr" : "1fr", gap: 8 }}>
            {visibleGroups.length > 0 && (
              <div>
                <div style={{ fontSize: 11, color: "#8a7a5a", marginBottom: 4 }}>
                  {isScopeLocked && visibleGroups.length === 1 ? "当前班次（专属链接已锁定）" : "选择班次"}
                </div>
                {isScopeLocked && visibleGroups.length === 1 ? (
                  <div style={{ width: "100%", background: "#f5ebd6", border: "1px solid #dfd0b0", borderRadius: 8, padding: "8px 10px", fontSize: 13.5, fontWeight: 700, color: "#5a4218" }}>
                    {[visibleGroups[0].grade, visibleGroups[0].name].filter(Boolean).join(" ")}
                  </div>
                ) : (
                  <select
                    value={selectedGid}
                    onChange={(e) => handleSelectGid(e.target.value)}
                    style={{ width: "100%", background: "#faf6ee", border: "1px solid #d8c8a0", borderRadius: 8, padding: "8px 10px", fontSize: 13.5, color: "#2a2218", outline: "none", fontFamily: "inherit" }}
                  >
                    {!isScopeLocked && <option value="">全部班次</option>}
                    {visibleGroups.map((g) => (
                      <option key={g.gid} value={g.gid}>
                        {[g.grade, g.name].filter(Boolean).join(" ")}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
            <div>
              <div style={{ fontSize: 11, color: "#8a7a5a", marginBottom: 4 }}>学生姓名（填一次自动记住）</div>
              <input
                value={studentName}
                onChange={(e) => {
                  setStudentName(e.target.value);
                  saveStudentIdentity(selectedGid, e.target.value.trim());
                }}
                placeholder="请输入姓名"
                style={{ width: "100%", background: "#faf6ee", border: "1px solid " + (studentName.trim() ? "#d8c8a0" : "#e8a030"), borderRadius: 8, padding: "8px 10px", fontSize: 13.5, color: "#2a2218", outline: "none", fontFamily: "inherit" }}
              />
            </div>
          </div>
        </div>

        {/* 视图 1：作业列表 */}
        {!activePackId && (
          <>
            {catalogErr && (
              <div style={{ background: "#fde8e8", border: "1px solid #f0a0a0", borderRadius: 10, padding: "10px 14px", color: "#a03030", fontSize: 13, marginBottom: 12 }}>
                ⚠ {catalogErr}
              </div>
            )}
            {catalogLoading ? (
              <div style={{ textAlign: "center", padding: "36px 20px", color: "#8a7a5a", fontSize: 13.5 }}>正在加载本班作业…</div>
            ) : filteredPacks.length === 0 ? (
              <div style={{ textAlign: "center", padding: "36px 20px", background: "#faf6ee", border: "1px dashed #c8b898", borderRadius: 14, color: "#7a6a4a" }}>
                <div style={{ fontSize: 28, marginBottom: 8 }}>📚</div>
                <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>当前班次暂未发布新作业</div>
                <div style={{ fontSize: 12.5, color: "#9a8a6a" }}>彭老师在后台发布每周巩固作业后，这里会自动显示。</div>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {filteredPacks.map((p) => (
                  <div
                    key={p.id}
                    onClick={() => openPack(p.id)}
                    style={{ background: "#fff", border: "1px solid #e0d0b0", borderRadius: 14, padding: "14px 16px", cursor: "pointer", boxShadow: "0 2px 8px rgba(42,34,24,0.04)" }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 15.5, fontWeight: 700, color: "#2a2218", marginBottom: 4 }}>{p.title}</div>
                        {p.subtitle && <div style={{ fontSize: 12.5, color: "#7a6a4a", marginBottom: 8, lineHeight: 1.6 }}>{p.subtitle}</div>}
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                          {(p.groupLabels || []).map((gl) => (
                            <span key={gl} style={{ background: "#f5ebd6", color: "#7a5a20", fontSize: 11, padding: "2px 8px", borderRadius: 10 }}>
                              {gl}
                            </span>
                          ))}
                          {p.objectiveCount > 0 && (
                            <span style={{ background: "#e8f2fc", color: "#285a94", fontSize: 11, padding: "2px 8px", borderRadius: 10 }}>
                              线上选填 {p.objectiveCount} 题
                            </span>
                          )}
                          {p.photoCount > 0 && (
                            <span style={{ background: "#f3ecfc", color: "#5e3898", fontSize: 11, padding: "2px 8px", borderRadius: 10 }}>
                              拍照解答 {p.photoCount} 题
                            </span>
                          )}
                          {p.estMinutes > 0 && (
                            <span style={{ fontSize: 11, color: "#9a8a6a" }}>约 {p.estMinutes} 分钟</span>
                          )}
                          {p.dueDate && (
                            <span style={{ fontSize: 11, color: "#9a8a6a" }}>建议 {p.dueDate} 前完成</span>
                          )}
                        </div>
                      </div>
                      <span style={{ background: "#2a2218", color: "#f0e8d0", borderRadius: 8, padding: "7px 12px", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap" }}>
                        去完成 →
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* 兼容现有两套正在试跑的专项作业入口（专属链接按对应年级隔离，不跨年级露出） */}
            {onOpenLegacy && (!isScopeLocked || inferredGrade === "初三" || inferredGrade === "初二") && (
              <div style={{ marginTop: 18, background: "#faf6ee", border: "1px solid #e4d6bc", borderRadius: 12, padding: "12px 14px" }}>
                <div style={{ fontSize: 11.5, color: "#8a7a5a", marginBottom: 8 }}>专项练习直达入口</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {(!isScopeLocked || inferredGrade === "初三") && (
                    <button
                      onClick={() => onOpenLegacy("quad-hw")}
                      style={{ background: "#fff", border: "1px solid #d8c8a0", borderRadius: 8, padding: "7px 12px", fontSize: 12.5, color: "#4a3a20", cursor: "pointer", fontFamily: "inherit" }}
                    >
                      初三 · 二次函数应用题巩固 ›
                    </button>
                  )}
                  {(!isScopeLocked || inferredGrade === "初二") && (
                    <button
                      onClick={() => onOpenLegacy("g8-daily")}
                      style={{ background: "#fff", border: "1px solid #d8c8a0", borderRadius: 8, padding: "7px 12px", fontSize: 12.5, color: "#4a3a20", cursor: "pointer", fontFamily: "inherit" }}
                    >
                      初二 · 二元一次方程组每日练 ›
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {/* 视图 2：单期作业详情 */}
        {activePackId && (
          <div>
            <button
              onClick={() => {
                setActivePackId("");
                setPackDetail(null);
                resetPhotoSession();
              }}
              style={{ background: "transparent", border: "1px solid #d8c8a0", color: "#6a5a3a", borderRadius: 8, padding: "6px 12px", fontSize: 12.5, cursor: "pointer", marginBottom: 12, fontFamily: "inherit" }}
            >
              ‹ 返回课后作业列表
            </button>

            {packLoading && <div style={{ textAlign: "center", padding: 30, color: "#8a7a5a" }}>正在加载作业内容…</div>}
            {packErr && <div style={{ background: "#fde8e8", border: "1px solid #f0a0a0", borderRadius: 10, padding: "10px 14px", color: "#a03030", fontSize: 13 }}>{packErr}</div>}

            {packDetail && (
              <Suspense fallback={<div style={{ padding: 20, textAlign: "center", color: "#8a7a5a" }}>正在加载公式排版…</div>}>
                <div style={{ background: "#fff", border: "1px solid #e0d0b0", borderRadius: 14, padding: "14px 16px", marginBottom: 14 }}>
                  <div style={{ fontSize: 16.5, fontWeight: 700, color: "#2a2218", marginBottom: 4 }}>{packDetail.title}</div>
                  {packDetail.subtitle && <div style={{ fontSize: 13, color: "#6a5a3a", lineHeight: 1.6 }}>{packDetail.subtitle}</div>}
                  {packDetail.attachmentNote && (
                    <div style={{ marginTop: 10, background: "#fdf6e4", border: "1px solid #ebd498", borderRadius: 8, padding: "8px 12px", fontSize: 12.5, color: "#7a5a20", lineHeight: 1.6 }}>
                      📄 {packDetail.attachmentNote}
                      {packDetail.attachmentUrl && (
                        <a
                          href={packDetail.attachmentUrl}
                          target="_blank"
                          rel="noreferrer"
                          style={{ marginLeft: 8, color: "#b86b08", fontWeight: 600, textDecoration: "underline" }}
                        >
                          查看/下载原题 ›
                        </a>
                      )}
                    </div>
                  )}
                </div>

                {actionErr && (
                  <div style={{ background: "#fde8e8", border: "1px solid #f0a0a0", borderRadius: 10, padding: "10px 14px", color: "#a03030", fontSize: 13, marginBottom: 12 }}>
                    ⚠ {actionErr}
                  </div>
                )}

                {/* ── 部分 A：线上选填 ── */}
                {packDetail.objectiveQuestions && packDetail.objectiveQuestions.length > 0 && (
                  <div style={{ background: "#fff", border: "1px solid #e0d0b0", borderRadius: 14, padding: "16px", marginBottom: 16 }}>
                    <div style={{ fontSize: 15, fontWeight: 700, color: "#2a2218", marginBottom: 12 }}>
                      一、线上选填（共 {packDetail.objectiveQuestions.length} 题，提交立即出解析）
                    </div>

                    {objResult ? (
                      <div>
                        <div style={{ background: objResult.wrongCount === 0 ? "#e6f5ea" : "#fdf3dc", border: "1px solid " + (objResult.wrongCount === 0 ? "#84cc97" : "#e8c870"), borderRadius: 10, padding: "10px 14px", marginBottom: 12, fontSize: 13.5, color: "#2a2218", fontWeight: 600 }}>
                          已完成选填：答对 {objResult.correctCount} / {objResult.totalCount} 题
                        </div>
                        {(objResult.details || []).map((d, idx) => (
                          <div key={d.id || idx} style={{ borderBottom: "1px solid #f0e6d2", paddingBottom: 12, marginBottom: 12 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
                              <span style={{ background: d.correct ? "#2a8a3a" : "#c03828", color: "#fff", borderRadius: 6, padding: "1px 7px", fontSize: 11.5, fontWeight: 700 }}>
                                {d.correct ? "✓ 正确" : "✗ 有误"}
                              </span>
                              <span style={{ fontSize: 13, fontWeight: 600, color: "#2a2218" }}>第 {idx + 1} 题</span>
                            </div>
                            <div style={{ fontSize: 13.5, color: "#2a2218", lineHeight: 1.7, marginBottom: 6 }}>
                              <LazyMathText>{d.stem}</LazyMathText>
                            </div>
                            <div style={{ fontSize: 12.5, color: "#6a5a3a", marginBottom: 4 }}>
                              你的作答：{d.userAnswer || "(未填)"}　｜　参考答案：<LazyMathText>{d.correctAnswer}</LazyMathText>
                              {!d.correct && d.reason ? `（${d.reason}）` : ""}
                            </div>
                            {d.explanation && (
                              <div style={{ background: "#faf6ee", borderRadius: 8, padding: "8px 10px", fontSize: 12.5, color: "#4a3a20", lineHeight: 1.7 }}>
                                解析：<LazyMathText>{d.explanation}</LazyMathText>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div>
                        {packDetail.objectiveQuestions.map((q, idx) => (
                          <div key={q.id} style={{ borderBottom: "1px solid #f0e6d2", paddingBottom: 14, marginBottom: 14 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
                              <span style={{ fontSize: 13.5, fontWeight: 700, color: "#2a2218" }}>{idx + 1}.</span>
                              {q.optional && (
                                <span style={{ background: "#f3ecfc", color: "#6a3ea8", fontSize: 11, padding: "1px 7px", borderRadius: 8 }}>选做拔高</span>
                              )}
                              {q.tag && <span style={{ fontSize: 11, color: "#9a8a6a" }}>{q.tag}</span>}
                            </div>
                            <div style={{ fontSize: 14, color: "#2a2218", lineHeight: 1.75, marginBottom: 10 }}>
                              <LazyMathText>{q.stem}</LazyMathText>
                            </div>
                            {q.type === "choice" ? (
                              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                {(q.options || []).map((opt) => {
                                  const active = objAnswers[q.id] === opt.key;
                                  return (
                                    <button
                                      key={opt.key}
                                      type="button"
                                      onClick={() => setObjAnswers((prev) => ({ ...prev, [q.id]: opt.key }))}
                                      style={{ textAlign: "left", background: active ? "#2a2218" : "#faf6ee", color: active ? "#f5ebd6" : "#2a2218", border: "1px solid " + (active ? "#2a2218" : "#dfd2b8"), borderRadius: 9, padding: "9px 12px", fontSize: 13.5, cursor: "pointer", fontFamily: "inherit" }}
                                    >
                                      <b>{opt.key}.</b> <LazyMathText>{opt.text}</LazyMathText>
                                    </button>
                                  );
                                })}
                              </div>
                            ) : (
                              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                                {(q.blanks || []).map((b, bi) => {
                                  const arr = Array.isArray(objAnswers[q.id]) ? objAnswers[q.id] : [];
                                  return (
                                    <div key={bi} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                      {b.label && <span style={{ fontSize: 13.5, color: "#4a3a20", whiteSpace: "nowrap" }}>{b.label}</span>}
                                      <input
                                        value={arr[bi] || ""}
                                        onChange={(e) => {
                                          const next = [...arr];
                                          next[bi] = e.target.value;
                                          setObjAnswers((prev) => ({ ...prev, [q.id]: next }));
                                        }}
                                        placeholder={b.placeholder || "填写最简结果"}
                                        style={{ flex: 1, background: "#faf6ee", border: "1px solid #d8c8a0", borderRadius: 8, padding: "8px 10px", fontSize: 14, outline: "none", fontFamily: "inherit" }}
                                      />
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={handleSubmitObjective}
                          disabled={objSubmitting}
                          style={{ width: "100%", background: "#2a2218", color: "#f5ebd6", border: "none", borderRadius: 10, padding: "12px", fontSize: 14.5, fontWeight: 700, cursor: objSubmitting ? "default" : "pointer", opacity: objSubmitting ? 0.6 : 1, fontFamily: "inherit" }}
                        >
                          {objSubmitting ? "正在判分…" : "提交选填部分 →"}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* ── 部分 B：纸笔拍照解答 ── */}
                {packDetail.photoQuestions && packDetail.photoQuestions.length > 0 && (
                  <div style={{ background: "#fff", border: "1px solid #e0d0b0", borderRadius: 14, padding: "16px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                      <div style={{ fontSize: 15, fontWeight: 700, color: "#2a2218" }}>
                        {packDetail.objectiveQuestions?.length > 0 ? "二、" : ""}纸笔拍照解答（在原题旁写完后拍照）
                      </div>
                      {packDetail.photoQuestions.some((q) => q.stem) && (
                        <button
                          type="button"
                          onClick={() => setShowStems((s) => !s)}
                          style={{ background: "transparent", border: "1px solid #d8c8a0", borderRadius: 8, padding: "4px 9px", fontSize: 11.5, color: "#6a5a3a", cursor: "pointer", fontFamily: "inherit" }}
                        >
                          {showStems ? "收起题干" : "查看题干"}
                        </button>
                      )}
                    </div>

                    {!sessionId ? (
                      <>
                        {/* 勾选本次提交题号 */}
                        <div style={{ fontSize: 12, color: "#8a7a5a", marginBottom: 8 }}>已自动勾选全部必做题（如还做了选做题可顺手点选，单次最多 {MAX_SELECT_QUESTIONS} 题）：</div>
                        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 14 }}>
                          {packDetail.photoQuestions.map((q) => {
                            const checked = selectedQIds.includes(q.id);
                            const st = photoProgress[q.id];
                            const meta = st ? STATUS_META[st] : null;
                            return (
                              <div
                                key={q.id}
                                onClick={() => toggleQId(q.id)}
                                style={{ background: checked ? "#fdf6e4" : "#faf6ee", border: "1px solid " + (checked ? "#e8a030" : "#e0d0b0"), borderRadius: 10, padding: "10px 12px", cursor: "pointer" }}
                              >
                                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                    <span style={{ width: 18, height: 18, borderRadius: 5, border: "1.5px solid " + (checked ? "#e8a030" : "#b8a888"), background: checked ? "#e8a030" : "#fff", color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, flexShrink: 0 }}>
                                      {checked ? "✓" : ""}
                                    </span>
                                    <span style={{ fontSize: 13.5, fontWeight: 600, color: "#2a2218" }}>
                                      {q.label}
                                      {q.title ? ` · ${q.title}` : ""}
                                    </span>
                                    {q.optional && (
                                      <span style={{ background: "#f3ecfc", color: "#6a3ea8", fontSize: 11, padding: "1px 6px", borderRadius: 8 }}>选做</span>
                                    )}
                                  </div>
                                  {meta && (
                                    <span style={{ background: meta.bg, color: meta.color, border: "1px solid " + meta.border, borderRadius: 8, padding: "1px 7px", fontSize: 11, fontWeight: 600 }}>
                                      {meta.text}
                                    </span>
                                  )}
                                </div>
                                {showStems && q.stem && (
                                  <div style={{ marginTop: 8, paddingTop: 8, borderTop: "1px dashed #e0d0b0", fontSize: 12.5, color: "#4a3a20", lineHeight: 1.7 }}>
                                    <LazyMathText>{q.stem}</LazyMathText>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {/* 照片上传区 */}
                        <div style={{ background: "#faf6ee", border: "2px dashed #c8b898", borderRadius: 12, padding: "18px 14px", textAlign: "center", marginBottom: 12 }}>
                          {images.length > 0 && (
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center", marginBottom: 12 }}>
                              {images.map((im, idx) => (
                                <div key={idx} style={{ position: "relative", width: 92, height: 92, borderRadius: 8, overflow: "hidden", border: "1px solid #d8c8a0" }}>
                                  <img src={im.preview} alt={`照片${idx + 1}`} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                                  <button
                                    type="button"
                                    onClick={() => setImages((prev) => prev.filter((_, i) => i !== idx))}
                                    style={{ position: "absolute", top: 2, right: 2, background: "rgba(0,0,0,0.65)", color: "#fff", border: "none", borderRadius: "50%", width: 20, height: 20, fontSize: 11, cursor: "pointer" }}
                                  >
                                    ×
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                          <div style={{ fontSize: 12.5, color: "#7a6a4a", marginBottom: 10, lineHeight: 1.6 }}>
                            手机竖直拍清楚，<b>正反两页可连续点 2 次「直接拍照」一次传完</b>（最多 {MAX_UPLOAD_IMAGES} 张，已选 {images.length} 张）
                          </div>
                          <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
                            <button
                              type="button"
                              onClick={() => fileRef.current && fileRef.current.click()}
                              style={{ background: "#2a2218", color: "#f0e8d0", border: "none", borderRadius: 8, padding: "9px 16px", fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
                            >
                              📁 相册选图
                            </button>
                            <button
                              type="button"
                              onClick={() => camRef.current && camRef.current.click()}
                              style={{ background: "#e8a030", color: "#fff", border: "none", borderRadius: 8, padding: "9px 16px", fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
                            >
                              📸 直接拍照
                            </button>
                          </div>
                          <input ref={fileRef} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={(e) => { handlePickPhotos(e.target.files); e.target.value = ""; }} />
                          <input ref={camRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={(e) => { handlePickPhotos(e.target.files); e.target.value = ""; }} />
                        </div>

                        <input
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                          placeholder="可选：补充说明（例如：第2题卡在列方程，或者换了另一种解法）"
                          style={{ width: "100%", background: "#faf6ee", border: "1px solid #d8c8a0", borderRadius: 8, padding: "9px 12px", fontSize: 13, outline: "none", marginBottom: 12, fontFamily: "inherit" }}
                        />

                        {grading ? (
                          <div style={{ background: "#2a2218", color: "#f0e8d0", borderRadius: 10, padding: "16px", textAlign: "center", fontSize: 13.5, lineHeight: 1.7 }}>
                            <div style={{ fontWeight: 600 }}>
                              {gradingSec < 10
                                ? "正在识别手写步骤与题号…"
                                : gradingSec < 25
                                ? "AI 正在对照彭老师批改要点逐行验算…"
                                : "多题逐行核对通常需要 35～80 秒，请耐心停留不要刷新…"}
                            </div>
                            <div style={{ fontSize: 12, color: "#c8b288", marginTop: 4 }}>已用时 {gradingSec} 秒</div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={handleStartPhotoGrade}
                            style={{ width: "100%", background: "linear-gradient(135deg,#2a2218,#4a3a20)", color: "#f0e8d0", border: "none", borderRadius: 10, padding: "13px", fontSize: 15, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}
                          >
                            提交 AI 批改 →
                          </button>
                        )}
                      </>
                    ) : (
                      /* ── 批改反馈与订正复查会话 ── */
                      <div>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
                          {sessionItems.map((it) => {
                            const meta = STATUS_META[it.status] || STATUS_META.needs_fix;
                            return (
                              <span key={it.questionId} style={{ background: meta.bg, color: meta.color, border: "1px solid " + meta.border, borderRadius: 8, padding: "4px 9px", fontSize: 12, fontWeight: 600 }}>
                                {it.label}：{meta.text}
                                {it.errorTag ? `（${it.errorTag}）` : ""}
                              </span>
                            );
                          })}
                        </div>

                        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 14 }}>
                          {messages.map((m, idx) => (
                            <div
                              key={idx}
                              style={{
                                background: m.role === "user" ? "#f5ebd6" : "#faf6ee",
                                border: "1px solid " + (m.role === "user" ? "#e4cfa0" : "#e6dcc8"),
                                borderRadius: 12,
                                padding: "12px 14px",
                                fontSize: 13.5,
                                color: "#2a2218",
                                lineHeight: 1.8,
                              }}
                            >
                              <div style={{ fontSize: 11, color: "#8a7a5a", marginBottom: 4, fontWeight: 600 }}>
                                {m.role === "user" ? "我的补充/订正" : m.kind === "reveal" ? "完整规范解答" : "AI 助教批改反馈"}
                              </div>
                              {m.image && (
                                <img src={m.image} alt="订正照片" style={{ maxWidth: "100%", maxHeight: 200, borderRadius: 8, marginBottom: 8, display: "block" }} />
                              )}
                              <LazyMathBlock>{m.text}</LazyMathBlock>
                            </div>
                          ))}
                          <div ref={chatEndRef} />
                        </div>

                        {/* 补拍订正 + 追问区 */}
                        {remainingTurns > 0 && (
                          <div style={{ background: "#faf6ee", border: "1px solid #e0d0b0", borderRadius: 12, padding: 12, marginBottom: 10 }}>
                            {pendingRevImg && (
                              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                                <img src={pendingRevImg.preview} alt="待发送订正图" style={{ width: 54, height: 54, objectFit: "cover", borderRadius: 6, border: "1px solid #d8c8a0" }} />
                                <span style={{ fontSize: 12, color: "#6a5a3a", flex: 1 }}>已选订正照片，点「发送」复查</span>
                                <button type="button" onClick={() => setPendingRevImg(null)} style={{ background: "transparent", border: "none", color: "#c03030", fontSize: 12, cursor: "pointer" }}>
                                  移除
                                </button>
                              </div>
                            )}
                            <div style={{ display: "flex", gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
                              {remainingPhotos > 0 && (
                                <>
                                  <button type="button" onClick={() => revCamRef.current && revCamRef.current.click()} style={{ background: "#e8a030", color: "#fff", border: "none", borderRadius: 8, padding: "6px 11px", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}>
                                    📸 拍订正复查
                                  </button>
                                  <button type="button" onClick={() => revFileRef.current && revFileRef.current.click()} style={{ background: "#fff", color: "#4a3a20", border: "1px solid #d8c8a0", borderRadius: 8, padding: "6px 11px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>
                                    📁 选订正图
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={handleFlagTeacher}
                                disabled={needsTeacherCheck || flagging}
                                style={{ background: needsTeacherCheck ? "#fde8e8" : "#fff", color: needsTeacherCheck ? "#b03030" : "#6a5a3a", border: "1px solid " + (needsTeacherCheck ? "#eb9898" : "#d8c8a0"), borderRadius: 8, padding: "6px 11px", fontSize: 12, cursor: needsTeacherCheck ? "default" : "pointer", fontFamily: "inherit" }}
                              >
                                {needsTeacherCheck ? "✓ 已标记请彭老师核实" : "🚩 AI看错图？请彭老师核实"}
                              </button>
                              {!revealedAnswer && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmReveal(true)}
                                  disabled={revealing}
                                  style={{ background: "#fff", color: "#8a6a30", border: "1px solid #d8c8a0", borderRadius: 8, padding: "6px 11px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                                >
                                  看完整解答
                                </button>
                              )}
                            </div>
                            <input ref={revFileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { handlePickRevision(e.target.files); e.target.value = ""; }} />
                            <input ref={revCamRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={(e) => { handlePickRevision(e.target.files); e.target.value = ""; }} />

                            {confirmReveal && (
                              <div style={{ background: "#fff8e8", border: "1px solid #e8c870", borderRadius: 8, padding: 10, marginBottom: 8, fontSize: 12.5, color: "#6a4a10" }}>
                                <div style={{ marginBottom: 6 }}>建议先自己按提示改一遍。查看完整解答会在彭老师后台标记，确认查看吗？</div>
                                <div style={{ display: "flex", gap: 8 }}>
                                  <button type="button" onClick={handleReveal} style={{ background: "#2a2218", color: "#f0e8d0", border: "none", borderRadius: 6, padding: "5px 12px", fontSize: 12, cursor: "pointer" }}>
                                    确认查看
                                  </button>
                                  <button type="button" onClick={() => setConfirmReveal(false)} style={{ background: "transparent", border: "1px solid #c8b898", color: "#6a5a3a", borderRadius: 6, padding: "5px 12px", fontSize: 12, cursor: "pointer" }}>
                                    再想想
                                  </button>
                                </div>
                              </div>
                            )}

                            <div style={{ display: "flex", gap: 6 }}>
                              <input
                                value={chatInput}
                                onChange={(e) => setChatInput(e.target.value)}
                                onKeyDown={(e) => e.key === "Enter" && !sending && handleSendChat()}
                                placeholder="没看懂可以继续打字追问…"
                                style={{ flex: 1, background: "#fff", border: "1px solid #d8c8a0", borderRadius: 8, padding: "9px 10px", fontSize: 13.5, outline: "none", fontFamily: "inherit" }}
                              />
                              <button
                                type="button"
                                onClick={handleSendChat}
                                disabled={sending || (!chatInput.trim() && !pendingRevImg)}
                                style={{ background: "#2a2218", color: "#f0e8d0", border: "none", borderRadius: 8, padding: "0 16px", fontSize: 13, fontWeight: 600, cursor: sending ? "default" : "pointer", opacity: sending ? 0.6 : 1, fontFamily: "inherit" }}
                              >
                                {sending ? "发送中…" : "发送"}
                              </button>
                            </div>
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={resetPhotoSession}
                          style={{ width: "100%", background: "transparent", border: "1px solid #c8b898", color: "#6a5a3a", borderRadius: 10, padding: "10px", fontSize: 13.5, cursor: "pointer", fontFamily: "inherit" }}
                        >
                          继续拍本期其他题
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </Suspense>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
