import { useState, useRef, useEffect } from "react";
import { MathText, MathBlock } from "../components/MathText.jsx";
import { compressImageFile, isLikelyImageFile } from "../utils/compressImage.js";

const RECENT_NAMES_KEY = "recent_student_names";
const GRADE_KEY = "xw_tutor_grade";
const ACTIVE_SESSION_KEY = "xw_tutor_active_session";
const HISTORY_KEY = "xw_tutor_history_v1";
const HISTORY_MAX = 30;
const SESSION_RESUME_MAX_AGE_MS = 48 * 3600 * 1000;
const TUTOR_FETCH_TIMEOUT_MS = 95000;

const GRADE_OPTIONS = ["初一", "初二", "初三", "小学高年级"];
const GRADE_ALIAS = {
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
  小学高年级: "小学高年级",
  小六: "小学高年级",
  小学: "小学高年级",
};

function normalizeGrade(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  return GRADE_ALIAS[s] || GRADE_ALIAS[s.toLowerCase()] || "";
}

function getUrlLockedGrade() {
  try {
    const g = new URLSearchParams(location.search).get("grade");
    return normalizeGrade(g);
  } catch {
    return "";
  }
}

function getSavedGrade() {
  try {
    return normalizeGrade(localStorage.getItem(GRADE_KEY));
  } catch {
    return "";
  }
}

function saveGrade(g) {
  if (!g) return;
  try {
    localStorage.setItem(GRADE_KEY, g);
  } catch (_) {}
}

function saveActiveSession(meta) {
  try {
    if (!meta || !meta.sessionId || !meta.sessionToken) {
      localStorage.removeItem(ACTIVE_SESSION_KEY);
      return;
    }
    localStorage.setItem(
      ACTIVE_SESSION_KEY,
      JSON.stringify({
        sessionId: meta.sessionId,
        sessionToken: meta.sessionToken,
        studentName: meta.studentName || "",
        grade: meta.grade || "",
        ts: Date.now(),
      })
    );
  } catch (_) {}
}

function loadActiveSession() {
  try {
    const raw = localStorage.getItem(ACTIVE_SESSION_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (!obj || !obj.sessionId || !obj.sessionToken) return null;
    if (obj.ts && Date.now() - obj.ts > SESSION_RESUME_MAX_AGE_MS) {
      localStorage.removeItem(ACTIVE_SESSION_KEY);
      return null;
    }
    return obj;
  } catch {
    return null;
  }
}

function loadHistoryList() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((x) => x && x.sessionId && x.sessionToken)
      .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
      .slice(0, HISTORY_MAX);
  } catch {
    return [];
  }
}

function upsertHistoryItem(item) {
  if (!item || !item.sessionId || !item.sessionToken) return loadHistoryList();
  const prev = loadHistoryList();
  const existing = prev.find((x) => x.sessionId === item.sessionId);
  const merged = {
    sessionId: item.sessionId,
    sessionToken: item.sessionToken,
    topic: item.topic || existing?.topic || "数学讲题",
    problemSummary: item.problemSummary || existing?.problemSummary || "",
    grade: item.grade || existing?.grade || "",
    studentName: item.studentName || existing?.studentName || "",
    revealedAnswer: item.revealedAnswer !== undefined ? Boolean(item.revealedAnswer) : Boolean(existing?.revealedAnswer),
    updatedAt: item.updatedAt || Date.now(),
  };
  const next = [merged, ...prev.filter((x) => x.sessionId !== item.sessionId)].slice(0, HISTORY_MAX);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch (_) {}
  return next;
}

function removeHistoryItem(sid) {
  const next = loadHistoryList().filter((x) => x.sessionId !== sid);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch (_) {}
  return next;
}

function formatHistoryTime(ts) {
  if (!ts) return "";
  try {
    const d = new Date(Number(ts));
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return "";
  }
}

async function fetchWithTimeout(url, options, timeoutMs, abortRef) {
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
      if (state.userCanceled) {
        const ce = new Error("已取消本次请求，可直接重新点击发送。");
        ce.code = "USER_CANCELED";
        throw ce;
      }
      if (state.timedOut) {
        const te = new Error("等待超时（可能网络波动或题目较复杂），已自动中断，请直接再点一次重试。");
        te.code = "TIMEOUT";
        throw te;
      }
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (abortRef) abortRef.current = null;
  }
}

const getRecentNames = () => {
  try {
    const v = localStorage.getItem(RECENT_NAMES_KEY);
    return v ? JSON.parse(v) : [];
  } catch {
    return [];
  }
};
const addRecentName = (name) => {
  if (!name) return;
  try {
    let list = getRecentNames().filter((n) => n !== name);
    list.unshift(name);
    if (list.length > 5) list = list.slice(0, 5);
    localStorage.setItem(RECENT_NAMES_KEY, JSON.stringify(list));
  } catch (_) {}
};

// 压缩题目/草稿图片：最大边 1000px（底层含低内存解码与 HEIC 自动转换）
function compressTutorImage(file) {
  return compressImageFile(file, { maxSide: 1000, quality: 0.8 });
}

const NOTE_CHIPS = [
  "只问第(2)问",
  "只问第(3)问",
  "算到一半卡住了",
  "不知道怎么画辅助线",
  "请先看我下面写的草稿",
];

const QUICK_PROMPTS = [
  "我想不到下一步，给个方向提示",
  "这一步没看懂，能换个说法吗？",
  "刚才的复盘问题，我试着答一下",
];

export default function TutorView({ onSwitchGrade, onSwitchDemos, onGoExam, prefill, onConsumePrefill, lockedGrade: propLockedGrade }) {
  const lockedGrade = normalizeGrade(propLockedGrade) || getUrlLockedGrade();

  const [image, setImage] = useState(null);
  const [preview, setPreview] = useState(null);
  const [studentName, setStudentName] = useState("");
  const [grade, setGrade] = useState(() => lockedGrade || getSavedGrade());
  const [recentNames, setRecentNames] = useState([]);
  const [note, setNote] = useState("");
  const [fromGradeTip, setFromGradeTip] = useState("");

  // 进行中的讲题会话状态
  const [sessionId, setSessionId] = useState("");
  const [sessionToken, setSessionToken] = useState("");
  const [topic, setTopic] = useState("");
  const [problemSummary, setProblemSummary] = useState("");
  const [messages, setMessages] = useState([]);
  const [remainingTurns, setRemainingTurns] = useState(15);
  const [remainingPhotos, setRemainingPhotos] = useState(4);
  const [revealedAnswer, setRevealedAnswer] = useState(false);
  const [resumedBanner, setResumedBanner] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [historyList, setHistoryList] = useState(() => loadHistoryList());
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [openingHistoryId, setOpeningHistoryId] = useState("");

  // 追问草稿图与放大看图
  const [pendingDraftImg, setPendingDraftImg] = useState(null);
  const [zoomImg, setZoomImg] = useState("");

  // 交互控制
  const [loading, setLoading] = useState(false);
  const [loadingSec, setLoadingSec] = useState(0);
  const [sending, setSending] = useState(false);
  const [sendingSec, setSendingSec] = useState(0);
  const [revealing, setRevealing] = useState(false);
  const [confirmReveal, setConfirmReveal] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [photoExpanded, setPhotoExpanded] = useState(false);

  const fileRef = useRef(null);
  const camRef = useRef(null);
  const draftFileRef = useRef(null);
  const draftCamRef = useRef(null);
  const chatEndRef = useRef(null);
  const startLockRef = useRef(false);
  const sendLockRef = useRef(false);
  const startAbortRef = useRef(null);
  const sendAbortRef = useRef(null);
  const revealAbortRef = useRef(null);

  useEffect(() => {
    const list = getRecentNames();
    setRecentNames(list);
    if (list[0]) setStudentName((prev) => prev || list[0]);
  }, []);

  useEffect(() => {
    if (lockedGrade) {
      setGrade(lockedGrade);
      saveGrade(lockedGrade);
    }
  }, [lockedGrade]);

  // 微信切后台或刷新回来时，自动从云端无损恢复未完成的讲题会话
  useEffect(() => {
    if (prefill && prefill.image) return;
    const cached = loadActiveSession();
    if (!cached) return;
    let cancelled = false;
    setResuming(true);
    fetch("/api/tutor", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "resume",
        sessionId: cached.sessionId,
        sessionToken: cached.sessionToken,
      }),
    })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return;
        if (!ok || !d || !d.sessionId) {
          saveActiveSession(null);
          return;
        }
        setSessionId(d.sessionId);
        setSessionToken(d.sessionToken);
        if (d.studentName) setStudentName(d.studentName);
        if (d.grade && !lockedGrade) setGrade(d.grade);
        setTopic(d.topic || "数学讲题");
        setProblemSummary(d.problemSummary || "");
        if (d.thumbnail) setPreview(d.thumbnail);
        setMessages(Array.isArray(d.messages) ? d.messages : []);
        setRemainingTurns(typeof d.remainingTurns === "number" ? d.remainingTurns : 15);
        setRemainingPhotos(typeof d.remainingPhotos === "number" ? d.remainingPhotos : 4);
        setRevealedAnswer(Boolean(d.revealedAnswer));
        setResumedBanner(true);
        setHistoryList(
          upsertHistoryItem({
            sessionId: d.sessionId,
            sessionToken: d.sessionToken,
            topic: d.topic || "数学讲题",
            problemSummary: d.problemSummary || "",
            grade: d.grade || lockedGrade || "",
            studentName: d.studentName || "",
            revealedAnswer: Boolean(d.revealedAnswer),
            updatedAt: Date.now(),
          })
        );
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setResuming(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (prefill && prefill.image && prefill.preview) {
      saveActiveSession(null);
      setSessionId("");
      setSessionToken("");
      setResumedBanner(false);
      setImage(prefill.image);
      setPreview(prefill.preview);
      if (prefill.studentName) setStudentName(prefill.studentName);
      setNote(prefill.note || "");
      setFromGradeTip(prefill.fromRedirect ? "redirect" : "grade");
      setError("");
      if (onConsumePrefill) onConsumePrefill();
    }
  }, [prefill]);

  useEffect(() => {
    if (messages.length > 0 && chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages.length, sending, revealing]);

  const toggleNoteChip = (chip) => {
    setNote((prev) => {
      const cur = prev.trim();
      if (!cur) return chip;
      if (cur.includes(chip)) {
        return cur
          .split(/[；;，,]+/)
          .map((s) => s.trim())
          .filter((s) => s && s !== chip)
          .join("；");
      }
      return cur + "；" + chip;
    });
  };

  const processFile = async (file) => {
    if (!isLikelyImageFile(file)) {
      setError("请上传图片文件");
      return;
    }
    setError("正在压缩图片...");
    try {
      const c = await compressTutorImage(file);
      setImage({ data: c.data, mediaType: c.mediaType });
      setPreview(c.preview);
      setError("");
    } catch (e) {
      setError("图片处理失败：" + e.message);
    }
  };

  const processDraftFile = async (file) => {
    if (!isLikelyImageFile(file)) {
      setError("请上传图片文件");
      return;
    }
    if (remainingPhotos <= 0) {
      setError("本题草稿图已达上限，请直接打字追问。");
      return;
    }
    setError("正在压缩草稿照片...");
    try {
      const c = await compressTutorImage(file);
      setPendingDraftImg({ data: c.data, mediaType: c.mediaType, preview: c.preview });
      setError("");
    } catch (e) {
      setError("草稿图处理失败：" + e.message);
    }
  };

  const handleStart = async () => {
    if (startLockRef.current || loading) return;
    if (!image) {
      setError("请先拍照或选择题目图片");
      return;
    }
    if (!studentName.trim()) {
      setError("请先填写学生姓名（填一次后手机会自动记住，方便彭老师查看）");
      return;
    }
    const finalGrade = lockedGrade || grade;
    if (!finalGrade) {
      setError("请先选择年级（AI 会按对应年级课标来引导，不超纲）");
      return;
    }
    startLockRef.current = true;
    setError("");
    setFromGradeTip(false);
    setResumedBanner(false);
    setLoading(true);
    setLoadingSec(0);
    const timer = setInterval(() => setLoadingSec((s) => s + 1), 1000);
    try {
      const finalName = studentName.trim() || "未填写姓名";
      saveGrade(finalGrade);
      const res = await fetchWithTimeout(
        "/api/tutor",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "start",
            studentName: finalName,
            grade: finalGrade,
            imageData: image.data,
            mediaType: image.mediaType,
            note: note.trim(),
          }),
        },
        TUTOR_FETCH_TIMEOUT_MS,
        startAbortRef
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        throw new Error(data.error || "讲题服务出错：" + res.statusText);
      }
      if (studentName.trim()) {
        addRecentName(studentName.trim());
        setRecentNames(getRecentNames());
      }
      setSessionId(data.sessionId);
      setSessionToken(data.sessionToken);
      setTopic(data.topic || "数学讲题");
      setProblemSummary(data.problemSummary || "");
      setMessages(
        Array.isArray(data.messages)
          ? data.messages
          : [{ role: "assistant", text: data.reply, kind: "guide", ts: Date.now() }]
      );
      setRemainingTurns(typeof data.remainingTurns === "number" ? data.remainingTurns : 15);
      setRemainingPhotos(typeof data.remainingPhotos === "number" ? data.remainingPhotos : 4);
      setRevealedAnswer(Boolean(data.revealedAnswer));
      setPhotoExpanded(false);
      saveActiveSession({
        sessionId: data.sessionId,
        sessionToken: data.sessionToken,
        studentName: finalName,
        grade: finalGrade,
      });
      setHistoryList(
        upsertHistoryItem({
          sessionId: data.sessionId,
          sessionToken: data.sessionToken,
          topic: data.topic || "数学讲题",
          problemSummary: data.problemSummary || "",
          grade: finalGrade,
          studentName: finalName,
          revealedAnswer: Boolean(data.revealedAnswer),
          updatedAt: Date.now(),
        })
      );
    } catch (e) {
      const isNet = /Load failed|Failed to fetch|NetworkError/i.test(e.message || "");
      setError(isNet ? "网络连接中断，请检查网络后重新点击开始讲题。" : e.message);
    } finally {
      clearInterval(timer);
      setLoading(false);
      startLockRef.current = false;
    }
  };

  const handleSend = async (customText) => {
    const text = String(customText !== undefined ? customText : input).trim();
    const draftToSend = customText !== undefined ? null : pendingDraftImg;
    if ((!text && !draftToSend) || sendLockRef.current || sending || revealing || !sessionId) return;
    if (remainingTurns <= 0) {
      setError("这道题已达到追问轮数上限，可点下方查看完整解答或问彭老师。");
      return;
    }
    sendLockRef.current = true;
    setError("");
    setConfirmReveal(false);
    setResumedBanner(false);
    setSending(true);
    setSendingSec(0);
    const sTimer = setInterval(() => setSendingSec((s) => s + 1), 1000);
    if (customText === undefined) {
      setInput("");
      setPendingDraftImg(null);
    }

    // 先把学生刚发的话（和草稿图）立刻上屏，响应更跟手
    const optimisticMsg = {
      role: "user",
      text: text || "【上传了手写草稿照片】",
      image: draftToSend ? draftToSend.preview : undefined,
      kind: "followup",
      ts: Date.now(),
      pending: true,
    };
    setMessages((prev) => [...prev, optimisticMsg]);

    try {
      const payload = {
        action: "chat",
        sessionId,
        sessionToken,
        message: text,
      };
      if (draftToSend) {
        payload.imageData = draftToSend.data;
        payload.mediaType = draftToSend.mediaType;
      }
      const res = await fetchWithTimeout(
        "/api/tutor",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
        TUTOR_FETCH_TIMEOUT_MS,
        sendAbortRef
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        throw new Error(data.error || "追问发送失败：" + res.statusText);
      }
      if (Array.isArray(data.messages)) {
        setMessages(data.messages);
      } else {
        setMessages((prev) => [
          ...prev.filter((m) => !m.pending),
          {
            role: "user",
            text: text || "【上传了手写草稿照片】",
            image: draftToSend ? draftToSend.preview : undefined,
            kind: "followup",
            ts: Date.now() - 1,
          },
          { role: "assistant", text: data.reply, kind: "guide", ts: Date.now() },
        ]);
      }
      if (typeof data.remainingTurns === "number") setRemainingTurns(data.remainingTurns);
      if (typeof data.remainingPhotos === "number") setRemainingPhotos(data.remainingPhotos);
      if (data.revealedAnswer) setRevealedAnswer(true);
      saveActiveSession({ sessionId, sessionToken, studentName: studentName.trim(), grade: lockedGrade || grade });
      setHistoryList(
        upsertHistoryItem({
          sessionId,
          sessionToken,
          topic,
          problemSummary,
          grade: lockedGrade || grade,
          studentName: studentName.trim(),
          revealedAnswer: Boolean(data.revealedAnswer || revealedAnswer),
          updatedAt: Date.now(),
        })
      );
    } catch (e) {
      // 发送失败时撤回乐观消息并恢复输入框与草稿图，方便重试
      setMessages((prev) => prev.filter((m) => !m.pending));
      if (customText === undefined) {
        setInput(text);
        if (draftToSend) setPendingDraftImg(draftToSend);
      }
      const isNet = /Load failed|Failed to fetch|NetworkError/i.test(e.message || "");
      setError(isNet ? "网络波动导致发送失败，请再点一次发送。" : e.message);
    } finally {
      clearInterval(sTimer);
      setSending(false);
      sendLockRef.current = false;
    }
  };

  const handleReveal = async () => {
    if (!sessionId || revealing || sending || revealedAnswer) return;
    setError("");
    setConfirmReveal(false);
    setRevealing(true);
    try {
      const res = await fetchWithTimeout(
        "/api/tutor",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "reveal",
            sessionId,
            sessionToken,
          }),
        },
        TUTOR_FETCH_TIMEOUT_MS,
        revealAbortRef
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        throw new Error(data.error || "获取完整解答失败：" + res.statusText);
      }
      if (Array.isArray(data.messages)) {
        setMessages(data.messages);
      }
      if (typeof data.remainingTurns === "number") setRemainingTurns(data.remainingTurns);
      if (typeof data.remainingPhotos === "number") setRemainingPhotos(data.remainingPhotos);
      setRevealedAnswer(true);
      setHistoryList(
        upsertHistoryItem({
          sessionId,
          sessionToken,
          topic,
          problemSummary,
          grade: lockedGrade || grade,
          studentName: studentName.trim(),
          revealedAnswer: true,
          updatedAt: Date.now(),
        })
      );
    } catch (e) {
      setError(e.message || "获取完整解答失败，请稍后重试");
    } finally {
      setRevealing(false);
    }
  };

  const handleOpenHistory = async (item) => {
    if (!item || !item.sessionId || !item.sessionToken || openingHistoryId || loading) return;
    setError("");
    setOpeningHistoryId(item.sessionId);
    try {
      const res = await fetchWithTimeout(
        "/api/tutor",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "resume",
            sessionId: item.sessionId,
            sessionToken: item.sessionToken,
          }),
        },
        20000,
        null
      );
      const d = await res.json().catch(() => ({}));
      if (res.status === 404) {
        setHistoryList(removeHistoryItem(item.sessionId));
        setError("这条历史记录已超过保存期限或已被清理，已自动从本机列表中移除。");
        return;
      }
      if (!res.ok || !d || !d.sessionId) {
        throw new Error(d.error || "读取历史记录失败，请稍后重试");
      }
      setSessionId(d.sessionId);
      setSessionToken(d.sessionToken);
      if (d.studentName) setStudentName(d.studentName);
      if (d.grade && !lockedGrade) setGrade(d.grade);
      setTopic(d.topic || "数学讲题");
      setProblemSummary(d.problemSummary || "");
      if (d.thumbnail) setPreview(d.thumbnail);
      setMessages(Array.isArray(d.messages) ? d.messages : []);
      setRemainingTurns(typeof d.remainingTurns === "number" ? d.remainingTurns : 15);
      setRemainingPhotos(typeof d.remainingPhotos === "number" ? d.remainingPhotos : 4);
      setRevealedAnswer(Boolean(d.revealedAnswer));
      setPhotoExpanded(false);
      setResumedBanner(false);
      setHistoryExpanded(false);
      saveActiveSession({
        sessionId: d.sessionId,
        sessionToken: d.sessionToken,
        studentName: d.studentName || studentName.trim(),
        grade: d.grade || lockedGrade || grade,
      });
      setHistoryList(
        upsertHistoryItem({
          sessionId: d.sessionId,
          sessionToken: d.sessionToken,
          topic: d.topic || item.topic || "数学讲题",
          problemSummary: d.problemSummary || item.problemSummary || "",
          grade: d.grade || item.grade || "",
          studentName: d.studentName || item.studentName || "",
          revealedAnswer: Boolean(d.revealedAnswer),
          updatedAt: Date.now(),
        })
      );
    } catch (e) {
      setError(e.message || "读取历史记录失败，请检查网络后重试");
    } finally {
      setOpeningHistoryId("");
    }
  };

  const resetAll = () => {
    saveActiveSession(null);
    setImage(null);
    setPreview(null);
    setNote("");
    setSessionId("");
    setSessionToken("");
    setTopic("");
    setProblemSummary("");
    setMessages([]);
    setRemainingTurns(15);
    setRemainingPhotos(4);
    setRevealedAnswer(false);
    setConfirmReveal(false);
    setPendingDraftImg(null);
    setResumedBanner(false);
    setInput("");
    setError("");
    setPhotoExpanded(false);
    setFromGradeTip(false);
  };

  const loadingStageText =
    loadingSec < 8
      ? "正在识别题目文字与几何图形…"
      : loadingSec < 18
      ? "正在独立验算并整理第 1 步启发引导…"
      : "综合题验算稍慢，通常 15～35 秒出结果，请耐心停留不要重复拍题…";

  return (
    <div style={{ minHeight: "100vh", background: "#f5f0e8", fontFamily: "'Noto Sans SC','PingFang SC',sans-serif", paddingBottom: 70 }}>
      {/* 顶部栏 */}
      <div style={{ background: "#2a2218", padding: "14px 20px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 10, letterSpacing: 3, color: "#6a5a3a", marginBottom: 2 }}>信望数理 · 彭老师</div>
          <div style={{ fontSize: 18, fontWeight: 700, color: "#f0e8d0" }}>AI 拍照讲题</div>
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
        {/* 并列模式切换条 */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 6, background: "#ece4d4", padding: 4, borderRadius: 12, marginBottom: 14 }}>
          <button
            style={{ background: "#2a2218", color: "#f0e8d0", border: "none", borderRadius: 9, padding: "9px 4px", fontSize: 13, fontWeight: 700, cursor: "default", fontFamily: "inherit", whiteSpace: "nowrap" }}
          >
            💡 拍照讲题
          </button>
          <button
            onClick={onSwitchGrade}
            style={{ background: "transparent", color: "#6a5a3a", border: "none", borderRadius: 9, padding: "9px 4px", fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}
          >
            ✍️ 计算查错
          </button>
          <button
            onClick={() => onSwitchDemos && onSwitchDemos()}
            style={{ background: "transparent", color: "#6a5a3a", border: "none", borderRadius: 9, padding: "9px 4px", fontSize: 13, fontWeight: 500, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}
          >
            🎬 动态课件
          </button>
        </div>

        {/* ── 阶段 1：拍照上传 ── */}
        {!sessionId ? (
          <>
            {resuming && (
              <div style={{ background: "#faf6ee", border: "1px solid #d8c8a0", borderRadius: 10, padding: "9px 14px", marginBottom: 12, fontSize: 12.5, color: "#7a5a20", textAlign: "center" }}>
                正在恢复刚才未完成的讲题记录…
              </div>
            )}

            {fromGradeTip && (
              <div style={{ background: "#e8f5e8", border: "1px solid #90c890", borderRadius: 10, padding: "9px 14px", marginBottom: 12, fontSize: 12.5, color: "#2d6a2d", lineHeight: 1.7 }}>
                {fromGradeTip === "redirect"
                  ? "✓ 已带入刚才的照片，确认年级后点下方「开始讲题」即可（如果拍了一整页，建议先点图片右上角重拍单道卡壳的题）。"
                  : "✓ 已带入刚才的计算题照片与错因说明，直接点下方「开始讲题」就能继续追问。"}
              </div>
            )}

            <div style={{ background: "#fdf3dc", border: "1px solid #e8c870", borderRadius: 10, padding: "11px 14px", marginBottom: 14, fontSize: 12.5, color: "#4a3a20", lineHeight: 1.85 }}>
              <div>卡顿和迟疑，本就是把题想明白的必经过程。AI 可以轻易帮你跨过去，但直接拿到结果，丢掉的恰恰是最核心的思考过程。</div>
              <div style={{ marginTop: 4 }}>知识可以被压缩，思考的过程不能被压缩，也无人能代劳。拍照前先自己想几分钟，别只问「这题不会」，试着说出你已想到的思路和具体卡点，让 AI 顺着你的思考往下提示。</div>
              <div style={{ marginTop: 6, paddingTop: 6, borderTop: "1px dashed #e2c57a", fontSize: 12, color: "#8a4a12", lineHeight: 1.7 }}>
                📌 <b>说明：</b>本页用于拍<b>单道卡壳的题</b>问思路（可随手拍草稿追问，记录同步彭老师）；<b>交本周课后作业</b>请点家长群专属作业链接，不要拍在这里。
              </div>
            </div>

            {historyList.length > 0 && (
              <div style={{ background: "#fff", border: "1px solid #dfd0b4", borderRadius: 12, marginBottom: 14, overflow: "hidden" }}>
                <button
                  type="button"
                  onClick={() => setHistoryExpanded((v) => !v)}
                  style={{ width: "100%", background: "#faf6ee", border: "none", padding: "10px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, cursor: "pointer", fontFamily: "inherit" }}
                >
                  <span style={{ fontSize: 13, fontWeight: 700, color: "#4a3a20" }}>
                    📚 讲题记录（{historyList.length} 题 · 点击直接回看，不用重拍）
                  </span>
                  <span style={{ fontSize: 12, color: "#8a7a5a", whiteSpace: "nowrap" }}>
                    {historyExpanded ? "收起 ▲" : "展开 ▼"}
                  </span>
                </button>
                {historyExpanded && (
                  <div style={{ padding: "8px 10px 10px", display: "flex", flexDirection: "column", gap: 8, maxHeight: 340, overflowY: "auto" }}>
                    {historyList.map((item) => {
                      const isOpening = openingHistoryId === item.sessionId;
                      return (
                        <div
                          key={item.sessionId}
                          style={{ border: "1px solid #ece2cf", borderRadius: 10, padding: "9px 11px", background: "#fffdf9", display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}
                        >
                          <div
                            onClick={() => handleOpenHistory(item)}
                            style={{ flex: 1, minWidth: 0, cursor: isOpening ? "wait" : "pointer" }}
                          >
                            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 4 }}>
                              {item.grade && (
                                <span style={{ background: "#f5ebd6", color: "#7a5a20", fontSize: 10.5, fontWeight: 700, padding: "1px 6px", borderRadius: 8 }}>{item.grade}</span>
                              )}
                              <span style={{ background: "#2a2218", color: "#f0e8d0", fontSize: 11, fontWeight: 600, padding: "1px 7px", borderRadius: 8 }}>{item.topic || "数学讲题"}</span>
                              {item.revealedAnswer && (
                                <span style={{ background: "#fff0d4", color: "#a86010", fontSize: 10.5, padding: "1px 6px", borderRadius: 8 }}>已含完整解答</span>
                              )}
                              <span style={{ fontSize: 11, color: "#9a8a6a" }}>{formatHistoryTime(item.updatedAt)}</span>
                            </div>
                            <div style={{ fontSize: 12.5, color: "#4a3a20", lineHeight: 1.5, overflow: "hidden", textOverflow: "ellipsis", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>
                              {isOpening ? "正在从云端加载原题与对话记录…" : item.problemSummary ? <MathText>{item.problemSummary}</MathText> : "点击回看原题与完整讲题记录"}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={Boolean(openingHistoryId)}
                            onClick={(e) => {
                              e.stopPropagation();
                              setHistoryList(removeHistoryItem(item.sessionId));
                            }}
                            style={{ background: "transparent", border: "1px solid #e0d0b8", borderRadius: 6, padding: "3px 7px", fontSize: 11, color: "#9a8a6a", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}
                          >
                            删除
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* 年级选择（若链接已锁定年级，则直接展示专属标签，防止串年级） */}
            <div style={{ background: "#fff", border: "1px solid #e0d0b0", borderRadius: 12, padding: "10px 12px", marginBottom: 14 }}>
              {lockedGrade ? (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span style={{ fontSize: 12.5, color: "#6a5a3a" }}>当前年级（已按本班链接自动锁定）</span>
                  <span style={{ background: "#2a2218", color: "#f0e8d0", borderRadius: 14, padding: "3px 12px", fontSize: 12, fontWeight: 700 }}>
                    {lockedGrade}
                  </span>
                </div>
              ) : (
                <div>
                  <div style={{ fontSize: 11.5, color: "#8a7a5a", marginBottom: 7 }}>选择年级（AI 将按对应课标引导，不超纲）：</div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {GRADE_OPTIONS.map((g) => {
                      const active = grade === g;
                      return (
                        <button
                          key={g}
                          type="button"
                          onClick={() => {
                            setGrade(g);
                            saveGrade(g);
                            setError("");
                          }}
                          style={{
                            background: active ? "#2a2218" : "#faf6ee",
                            color: active ? "#f0e8d0" : "#5a4a30",
                            border: "1px solid " + (active ? "#2a2218" : "#d8c8a0"),
                            borderRadius: 16,
                            padding: "5px 14px",
                            fontSize: 12.5,
                            fontWeight: active ? 700 : 500,
                            cursor: "pointer",
                            fontFamily: "inherit",
                          }}
                        >
                          {g}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {!preview ? (
              <div
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  if (e.dataTransfer.files[0]) processFile(e.dataTransfer.files[0]);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onClick={() => fileRef.current && fileRef.current.click()}
                style={{
                  border: "2px dashed " + (dragOver ? "#e8a030" : "#c8b898"),
                  borderRadius: 16,
                  background: dragOver ? "#fdf5e0" : "#faf6ee",
                  padding: "36px 20px",
                  textAlign: "center",
                  cursor: "pointer",
                  marginBottom: 16,
                }}
              >
                <div style={{ fontSize: 44, marginBottom: 10 }}>📷</div>
                <div style={{ fontSize: 17, fontWeight: 600, color: "#4a3a20", marginBottom: 6 }}>拍下不会的数学题</div>
                <div style={{ fontSize: 12.5, color: "#8a7a5a", marginBottom: 20 }}>建议一次只拍 1 道题，文字和图形尽量拍正、拍清晰</div>
                <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      fileRef.current && fileRef.current.click();
                    }}
                    style={{ background: "#2a2218", color: "#f0e8d0", border: "none", borderRadius: 10, padding: "11px 22px", fontSize: 14, cursor: "pointer", fontWeight: 600 }}
                  >
                    📁 选择图片
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      camRef.current && camRef.current.click();
                    }}
                    style={{ background: "#e8a030", color: "#fff", border: "none", borderRadius: 10, padding: "11px 22px", fontSize: 14, cursor: "pointer", fontWeight: 600 }}
                  >
                    📸 直接拍照
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ marginBottom: 14 }}>
                <div style={{ borderRadius: 14, overflow: "hidden", border: "2px solid #d8c8a0", position: "relative", background: "#2a2218", marginBottom: 10 }}>
                  <img src={preview} alt="题目" style={{ width: "100%", display: "block", maxHeight: 320, objectFit: "contain" }} />
                  <button
                    onClick={() => {
                      setPreview(null);
                      setImage(null);
                      setError("");
                    }}
                    style={{ position: "absolute", top: 10, right: 10, background: "rgba(0,0,0,0.65)", color: "#fff", border: "none", borderRadius: 20, padding: "5px 12px", fontSize: 12, cursor: "pointer" }}
                  >
                    重新拍照
                  </button>
                </div>

                {recentNames.length > 0 && (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                    {recentNames.map((n) => (
                      <button
                        key={n}
                        onClick={() => setStudentName(n)}
                        style={{
                          background: studentName === n ? "#e8a030" : "#faf6ee",
                          color: studentName === n ? "#fff" : "#6a5a3a",
                          border: "1px solid " + (studentName === n ? "#e8a030" : "#d8c8a0"),
                          borderRadius: 16,
                          padding: "5px 12px",
                          fontSize: 12.5,
                          cursor: "pointer",
                          fontWeight: studentName === n ? 600 : 400,
                        }}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                )}

                <input
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  placeholder="请输入学生姓名（必填，填一次后下次会自动记住）"
                  style={{ width: "100%", background: "#faf6ee", border: "1px solid " + (studentName.trim() ? "#d8c8a0" : "#e0a060"), borderRadius: 10, padding: "10px 14px", fontSize: 14, color: "#2a2218", outline: "none", boxSizing: "border-box", marginBottom: 8, fontFamily: "inherit" }}
                />

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                  {NOTE_CHIPS.map((chip) => {
                    const active = note.includes(chip);
                    return (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => toggleNoteChip(chip)}
                        style={{
                          background: active ? "#2a2218" : "#faf6ee",
                          color: active ? "#f0e8d0" : "#6a5a3a",
                          border: "1px solid " + (active ? "#2a2218" : "#d8c8a0"),
                          borderRadius: 14,
                          padding: "4px 10px",
                          fontSize: 11.5,
                          cursor: "pointer",
                          fontFamily: "inherit",
                        }}
                      >
                        {active ? "✓ " : "+ "}
                        {chip}
                      </button>
                    );
                  })}
                </div>

                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="选填：写下你已想到的思路或具体卡在哪一步（比只写「不会」更有效）"
                  style={{ width: "100%", background: "#faf6ee", border: "1px solid #d8c8a0", borderRadius: 10, padding: "10px 14px", fontSize: 13.5, color: "#2a2218", outline: "none", boxSizing: "border-box", fontFamily: "inherit" }}
                />
              </div>
            )}

            <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { if (e.target.files && e.target.files[0]) processFile(e.target.files[0]); e.target.value = ""; }} />
            <input ref={camRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={(e) => { if (e.target.files && e.target.files[0]) processFile(e.target.files[0]); e.target.value = ""; }} />

            {error && (
              <div style={{ background: "#fde8e8", border: "1px solid #f0a0a0", borderRadius: 10, padding: "10px 14px", color: "#a03030", fontSize: 13, marginBottom: 12, lineHeight: 1.6 }}>
                {error}
              </div>
            )}

            {preview && !loading && (
              <button
                onClick={handleStart}
                disabled={loading}
                style={{ width: "100%", background: "linear-gradient(135deg,#2a2218,#4a3a20)", color: "#f0e8d0", border: "none", borderRadius: 12, padding: 15, fontSize: 16, fontWeight: 700, cursor: "pointer", letterSpacing: 1.5, marginBottom: 12, fontFamily: "inherit" }}
              >
                开始讲题 →
              </button>
            )}

            {loading && (
              <div style={{ background: "#2a2218", borderRadius: 14, padding: 22, textAlign: "center", marginBottom: 12 }}>
                <div style={{ color: "#f0e8d0", fontSize: 14.5, fontWeight: 600, marginBottom: 6 }}>{loadingStageText}</div>
                <div style={{ color: "#c8b288", fontSize: 12 }}>已用时 {loadingSec} 秒 · 切后台也不会丢进度，无需重复上传</div>
                {loadingSec >= 35 && (
                  <button
                    type="button"
                    onClick={() => startAbortRef.current && startAbortRef.current()}
                    style={{ marginTop: 12, background: "transparent", border: "1px solid rgba(240,232,208,0.45)", color: "#f0e8d0", borderRadius: 16, padding: "5px 14px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    等待较久？取消并重试
                  </button>
                )}
              </div>
            )}
          </>
        ) : (
          /* ── 阶段 2：苏格拉底多轮追问对话 ── */
          <div>
            {resumedBanner && (
              <div style={{ background: "#e8f5e8", border: "1px solid #90c890", borderRadius: 10, padding: "8px 12px", marginBottom: 10, fontSize: 12, color: "#2d6a2d", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span>✓ 已自动恢复刚才的讲题进度，可直接继续追问</span>
                <button
                  type="button"
                  onClick={resetAll}
                  style={{ background: "transparent", border: "1px solid #6aaa6a", borderRadius: 6, padding: "2px 8px", fontSize: 11.5, color: "#2d6a2d", cursor: "pointer", whiteSpace: "nowrap", fontFamily: "inherit" }}
                >
                  换新题
                </button>
              </div>
            )}

            {/* 顶部原题摘要条（可展开看原图） */}
            <div style={{ background: "#fff", border: "1px solid #dfd0b4", borderRadius: 12, padding: "10px 12px", marginBottom: 12 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  {(lockedGrade || grade) && (
                    <span style={{ background: "#f5ebd6", color: "#7a5a20", fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 10 }}>{lockedGrade || grade}</span>
                  )}
                  <span style={{ background: "#2a2218", color: "#f0e8d0", fontSize: 11, fontWeight: 700, padding: "2px 9px", borderRadius: 10 }}>{topic}</span>
                  <span style={{ background: "#e8f0ff", color: "#3a5aa0", fontSize: 11, padding: "2px 8px", borderRadius: 10 }}>✓ 已同步教师后台</span>
                </div>
                <button
                  onClick={() => setPhotoExpanded((v) => !v)}
                  style={{ background: "#faf6ee", border: "1px solid #d8c8a0", borderRadius: 8, padding: "3px 9px", fontSize: 11.5, color: "#6a5a3a", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}
                >
                  {photoExpanded ? "收起原图 ▲" : "看原题图 ▼"}
                </button>
              </div>
              {problemSummary && (
                <div style={{ fontSize: 12.5, color: "#5a4a30", lineHeight: 1.6 }}>
                  <b>题目确认：</b>
                  <MathText>{problemSummary}</MathText>
                </div>
              )}
              {photoExpanded && preview && (
                <div style={{ marginTop: 10, borderRadius: 8, overflow: "hidden", border: "1px solid #e0d0b0", background: "#2a2218" }}>
                  <img
                    src={preview}
                    alt="原题照片"
                    onClick={() => setZoomImg(preview)}
                    style={{ width: "100%", display: "block", maxHeight: 300, objectFit: "contain", cursor: "zoom-in" }}
                  />
                </div>
              )}
            </div>

            {/* 对话消息流 */}
            <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 14 }}>
              {messages.map((m, idx) => {
                if (m.role === "user") {
                  if (m.kind === "reveal") {
                    return (
                      <div key={idx} style={{ textAlign: "center", fontSize: 11.5, color: "#9a7a50", background: "#f0e6d2", borderRadius: 16, padding: "4px 12px", alignSelf: "center" }}>
                        已申请查看完整规范解答（已记录至教师后台）
                      </div>
                    );
                  }
                  return (
                    <div key={idx} style={{ display: "flex", justifyContent: "flex-end" }}>
                      <div style={{ maxWidth: "85%", background: "#2a2218", color: "#f8f2e4", borderRadius: "14px 14px 4px 14px", padding: "10px 14px", fontSize: 14, lineHeight: 1.7, wordBreak: "break-word", opacity: m.pending ? 0.7 : 1 }}>
                        {m.image && (
                          <img
                            src={m.image}
                            alt="手写草稿"
                            onClick={() => setZoomImg(m.image)}
                            style={{ maxWidth: "100%", maxHeight: 180, borderRadius: 8, display: "block", marginBottom: m.text && m.text !== "【上传了手写草稿照片】" ? 6 : 0, cursor: "zoom-in", border: "1px solid rgba(255,255,255,0.2)" }}
                          />
                        )}
                        {(!m.image || m.text !== "【上传了手写草稿照片】") && m.text}
                      </div>
                    </div>
                  );
                }

                const isSolution = m.kind === "solution";
                return (
                  <div key={idx} style={{ display: "flex", justifyContent: "flex-start" }}>
                    <div
                      style={{
                        maxWidth: "94%",
                        background: isSolution ? "#fffdf5" : "#fff",
                        border: isSolution ? "1.5px solid #e8a030" : "1px solid #dfd0b4",
                        borderLeft: isSolution ? "4px solid #e8a030" : "4px solid #2a2218",
                        borderRadius: "4px 14px 14px 14px",
                        padding: "12px 15px",
                        fontSize: 14,
                        color: "#2a2218",
                        boxShadow: "0 2px 6px rgba(42,34,24,0.04)",
                      }}
                    >
                      <div style={{ fontSize: 11, fontWeight: 700, color: isSolution ? "#c07010" : "#8a7a5a", marginBottom: 6 }}>
                        {isSolution ? "📘 完整规范解答（一步一行）" : idx === 0 ? "💡 AI 助教 · 第 1 步引导" : "💡 AI 助教"}
                      </div>
                      <MathBlock>{m.text}</MathBlock>
                    </div>
                  </div>
                );
              })}

              {(sending || revealing) && (
                <div style={{ display: "flex", justifyContent: "flex-start" }}>
                  <div style={{ background: "#fff", border: "1px solid #dfd0b4", borderRadius: 12, padding: "10px 14px", fontSize: 13, color: "#8a7a5a" }}>
                    <div>
                      {revealing
                        ? "正在整理一步一行规范解答…"
                        : `AI 助教正在核对你的思路…（已用时 ${sendingSec} 秒）`}
                    </div>
                    {((sending && sendingSec >= 35) || revealing) && (
                      <button
                        type="button"
                        onClick={() => {
                          if (sending && sendAbortRef.current) sendAbortRef.current();
                          if (revealing && revealAbortRef.current) revealAbortRef.current();
                        }}
                        style={{ marginTop: 6, background: "#faf6ee", border: "1px solid #d8c8a0", color: "#7a5a20", borderRadius: 10, padding: "3px 10px", fontSize: 11.5, cursor: "pointer", fontFamily: "inherit" }}
                      >
                        取消并重试
                      </button>
                    )}
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {error && (
              <div style={{ background: "#fde8e8", border: "1px solid #f0a0a0", borderRadius: 10, padding: "9px 12px", color: "#a03030", fontSize: 12.5, marginBottom: 10, lineHeight: 1.6 }}>
                {error}
              </div>
            )}

            {/* 快捷追问按钮 */}
            {remainingTurns > 0 && !sending && !revealing && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    onClick={() => handleSend(q)}
                    style={{ background: "#faf6ee", border: "1px solid #d8c8a0", borderRadius: 16, padding: "5px 11px", fontSize: 12, color: "#6a5a3a", cursor: "pointer", fontFamily: "inherit" }}
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}

            {/* 打字 + 拍草稿图追问输入框 */}
            <div style={{ background: "#fff", border: "1.5px solid #d8c8a0", borderRadius: 12, padding: 8, marginBottom: 10 }}>
              {pendingDraftImg && (
                <div style={{ display: "flex", alignItems: "center", gap: 10, background: "#faf6ee", border: "1px solid #e0d0b0", borderRadius: 8, padding: "6px 8px", marginBottom: 8 }}>
                  <img
                    src={pendingDraftImg.preview}
                    alt="待发送草稿"
                    onClick={() => setZoomImg(pendingDraftImg.preview)}
                    style={{ width: 52, height: 52, borderRadius: 6, objectFit: "cover", border: "1px solid #d8c8a0", cursor: "zoom-in" }}
                  />
                  <div style={{ flex: 1, fontSize: 12, color: "#5a4a30", lineHeight: 1.5 }}>
                    已附手写草稿照片（可补充一句说明，或直接点发送）
                  </div>
                  <button
                    type="button"
                    onClick={() => setPendingDraftImg(null)}
                    style={{ background: "#fde8e8", color: "#a03030", border: "none", borderRadius: 6, padding: "4px 8px", fontSize: 11.5, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    移除
                  </button>
                </div>
              )}

              <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
                <textarea
                  rows={2}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  disabled={sending || revealing || remainingTurns <= 0}
                  placeholder={remainingTurns > 0 ? "写下你的想法、算出的式子，或点下方拍草稿纸发给 AI 看…" : "本题已达到追问轮数上限"}
                  style={{ flex: 1, border: "none", outline: "none", resize: "none", fontSize: 14, color: "#2a2218", background: "transparent", lineHeight: 1.5, padding: "4px 6px", fontFamily: "inherit" }}
                />
                <button
                  onClick={() => handleSend()}
                  disabled={sending || revealing || (!input.trim() && !pendingDraftImg) || remainingTurns <= 0}
                  style={{
                    background: sending || revealing || (!input.trim() && !pendingDraftImg) || remainingTurns <= 0 ? "#c8b898" : "#2a2218",
                    color: "#f0e8d0",
                    border: "none",
                    borderRadius: 9,
                    padding: "9px 16px",
                    fontSize: 13.5,
                    fontWeight: 700,
                    cursor: sending || revealing || (!input.trim() && !pendingDraftImg) || remainingTurns <= 0 ? "default" : "pointer",
                    fontFamily: "inherit",
                    whiteSpace: "nowrap",
                  }}
                >
                  发送
                </button>
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 6, paddingTop: 6, borderTop: "1px solid #f0e8d8", fontSize: 11.5, color: "#9a8a6a" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span>还可追问 {remainingTurns} 轮</span>
                  {remainingTurns > 0 && remainingPhotos > 0 && (
                    <>
                      <button
                        type="button"
                        disabled={sending || revealing}
                        onClick={() => draftCamRef.current && draftCamRef.current.click()}
                        style={{ background: "#fdf3dc", border: "1px solid #e8c870", borderRadius: 12, padding: "2px 9px", fontSize: 11.5, color: "#7a5a20", cursor: "pointer", fontFamily: "inherit" }}
                      >
                        📸 拍草稿
                      </button>
                      <button
                        type="button"
                        disabled={sending || revealing}
                        onClick={() => draftFileRef.current && draftFileRef.current.click()}
                        style={{ background: "#faf6ee", border: "1px solid #d8c8a0", borderRadius: 12, padding: "2px 9px", fontSize: 11.5, color: "#6a5a3a", cursor: "pointer", fontFamily: "inherit" }}
                      >
                        🖼 选草稿图({remainingPhotos})
                      </button>
                    </>
                  )}
                </div>
                {!revealedAnswer ? (
                  <button
                    onClick={() => setConfirmReveal((v) => !v)}
                    disabled={sending || revealing}
                    style={{ background: "transparent", border: "none", color: "#9a6a2a", fontSize: 11.5, cursor: "pointer", textDecoration: "underline", padding: 0, fontFamily: "inherit" }}
                  >
                    实在想不出，看完整规范解答
                  </button>
                ) : (
                  <span style={{ color: "#b07020" }}>已展示完整解答（仍可回答复盘或追问）</span>
                )}
              </div>

              <input ref={draftFileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { if (e.target.files && e.target.files[0]) processDraftFile(e.target.files[0]); e.target.value = ""; }} />
              <input ref={draftCamRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={(e) => { if (e.target.files && e.target.files[0]) processDraftFile(e.target.files[0]); e.target.value = ""; }} />
            </div>

            {/* 图片轻放大查看遮罩 */}
            {zoomImg && (
              <div
                onClick={() => setZoomImg("")}
                style={{ position: "fixed", inset: 0, zIndex: 9999, background: "rgba(0,0,0,0.86)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
              >
                <img src={zoomImg} alt="放大查看" style={{ maxWidth: "100%", maxHeight: "90vh", objectFit: "contain", borderRadius: 8 }} />
              </div>
            )}

            {/* 克制的二次确认：防止学生随手误点直接看答案 */}
            {confirmReveal && !revealedAnswer && (
              <div style={{ background: "#fff8e8", border: "1px solid #e8c070", borderRadius: 10, padding: "10px 14px", marginBottom: 12, fontSize: 12.5, color: "#7a5218", lineHeight: 1.7 }}>
                <div style={{ marginBottom: 8 }}>建议先自己试着回答一步。点击查看完整解答后，系统会在教师后台标记「已查看答案」，确认现在查看吗？</div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    onClick={handleReveal}
                    style={{ background: "#c87818", color: "#fff", border: "none", borderRadius: 8, padding: "6px 14px", fontSize: 12.5, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    确认看完整解答
                  </button>
                  <button
                    onClick={() => setConfirmReveal(false)}
                    style={{ background: "#fff", color: "#6a5a3a", border: "1px solid #d8c8a0", borderRadius: 8, padding: "6px 14px", fontSize: 12.5, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    我再想想
                  </button>
                </div>
              </div>
            )}

            <div style={{ fontSize: 11, color: "#a08a6a", lineHeight: 1.6, marginBottom: 12, padding: "0 2px" }}>
              ⚠️ 复杂几何图形偶尔可能出现认错字母或角度的情况，如发现 AI 看错图，请直接在输入框纠正它或发给彭老师核实。
            </div>

            <button
              onClick={resetAll}
              style={{ width: "100%", background: "transparent", color: "#6a5a40", border: "1px solid #c8b898", borderRadius: 10, padding: 11, fontSize: 14, cursor: "pointer", fontFamily: "inherit" }}
            >
              换一道新题
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
