import { useState, useRef, useEffect, lazy, Suspense } from "react";
import { QUAD_HW_PACK_ID, QUAD_HW_DAYS, QUAD_HW_QUESTIONS, SKIP_REMINDER_LIST } from "./quadHwCatalog.js";

const LazyMathBlock = lazy(() =>
  import("../components/MathText.jsx").then((m) => ({ default: m.MathBlock }))
);

const NAME_STORAGE_KEY = "xw_quad_hw_student_name";
const PROGRESS_STORAGE_KEY = "xw_quad_hw_progress_v1";
const MAX_SELECT_QUESTIONS = 3;
const MAX_UPLOAD_IMAGES = 3;

function loadLocalProgress() {
  try {
    const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveLocalProgress(map) {
  try {
    localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(map));
  } catch (_) {}
}

// 压缩手写应用题照片：长边 1400px，一页两题也能看清公式小字与坐标轴
function compressHwImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error("图片解析失败"));
      img.onload = () => {
        const MAX = 1400;
        let w = img.width;
        let h = img.height;
        if (w > MAX || h > MAX) {
          if (w > h) {
            h = Math.round((h * MAX) / w);
            w = MAX;
          } else {
            w = Math.round((w * MAX) / h);
            h = MAX;
          }
        }
        const cv = document.createElement("canvas");
        cv.width = w;
        cv.height = h;
        cv.getContext("2d").drawImage(img, 0, 0, w, h);
        cv.toBlob(
          (blob) => {
            if (!blob) return reject(new Error("图片压缩失败"));
            const r2 = new FileReader();
            r2.onload = (e2) => {
              const full = e2.target.result;
              resolve({ data: full.split(",")[1], mediaType: "image/jpeg", preview: full });
            };
            r2.onerror = () => reject(new Error("读取失败"));
            r2.readAsDataURL(blob);
          },
          "image/jpeg",
          0.8
        );
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

const STATUS_META = {
  pass_first: { text: "一次通过", bg: "#e6f5ea", border: "#7bc48a", color: "#226b34", icon: "✓" },
  pass_fixed: { text: "订正通过", bg: "#e5f1fc", border: "#7cb0e6", color: "#1d568f", icon: "✓" },
  needs_fix: { text: "有错待订正", bg: "#fdeee8", border: "#e89878", color: "#a83818", icon: "✗" },
  blank: { text: "未动笔/未拍到", bg: "#f4efe4", border: "#cbb994", color: "#7a5e28", icon: "✎" },
};

const QUICK_ASK = [
  "没看懂错在哪，能再讲直白一点吗？",
  "我是换了坐标系/解法算的，帮我重核一下",
  "第(2)问不太会列式，再给一点提示",
];

export default function QuadHwStudent() {
  const [studentName, setStudentName] = useState("");
  // 多选题号：默认勾第 1 天的 2 道题（同在 P8）
  const [selectedQIds, setSelectedQIds] = useState(["d1_q1", "d1_q2"]);
  const [progress, setProgress] = useState({});
  const [showSkipList, setShowSkipList] = useState(false);

  // 上传前照片（最多 3 张）
  const [images, setImages] = useState([]);
  const [note, setNote] = useState("");

  // 进行中的批改与追问会话
  const [sessionId, setSessionId] = useState("");
  const [sessionToken, setSessionToken] = useState("");
  const [status, setStatus] = useState("");
  const [sessionItems, setSessionItems] = useState([]);
  const [messages, setMessages] = useState([]);
  const [remainingTurns, setRemainingTurns] = useState(8);
  const [remainingPhotos, setRemainingPhotos] = useState(4);
  const [revealedAnswer, setRevealedAnswer] = useState(false);

  // 订正补拍暂存
  const [pendingRevImg, setPendingRevImg] = useState(null);

  // 交互状态
  const [loading, setLoading] = useState(false);
  const [loadingSec, setLoadingSec] = useState(0);
  const [sending, setSending] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [confirmReveal, setConfirmReveal] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [photoExpanded, setPhotoExpanded] = useState(false);

  const fileRef = useRef(null);
  const camRef = useRef(null);
  const revFileRef = useRef(null);
  const revCamRef = useRef(null);
  const chatEndRef = useRef(null);

  useEffect(() => {
    try {
      const savedName = localStorage.getItem(NAME_STORAGE_KEY) || "";
      if (savedName) setStudentName(savedName);
    } catch (_) {}
    const prog = loadLocalProgress();
    setProgress(prog);
    // 自动帮学生定位到第一个还有未通过题目的那天
    for (const d of QUAD_HW_DAYS) {
      const dayQs = QUAD_HW_QUESTIONS.filter((q) => q.day === d.day);
      const todo = dayQs.filter((q) => prog[q.id] !== "pass_first" && prog[q.id] !== "pass_fixed");
      if (todo.length > 0) {
        setSelectedQIds(todo.map((q) => q.id));
        break;
      }
    }
    // 首屏画完后在后台悄悄预加载公式引擎，不阻塞初始打开
    const preTimer = setTimeout(() => {
      import("../components/MathText.jsx").catch(() => {});
    }, 1200);
    return () => clearTimeout(preTimer);
  }, []);

  useEffect(() => {
    if (messages.length > 0 && chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages.length, sending, revealing]);

  const selectedQuestions = QUAD_HW_QUESTIONS.filter((q) => selectedQIds.includes(q.id));
  const passedCount = QUAD_HW_QUESTIONS.filter((q) => {
    const st = progress[q.id];
    return st === "pass_first" || st === "pass_fixed";
  }).length;

  const toggleQuestion = (qId) => {
    setError("");
    setSelectedQIds((prev) => {
      if (prev.includes(qId)) {
        return prev.filter((id) => id !== qId);
      }
      if (prev.length >= MAX_SELECT_QUESTIONS) {
        setError(`一次最多勾选 ${MAX_SELECT_QUESTIONS} 道题，拍太多字太小容易看混哦`);
        return prev;
      }
      return [...prev, qId];
    });
  };

  const selectDayPair = (dayNum) => {
    setError("");
    const dayIds = QUAD_HW_QUESTIONS.filter((q) => q.day === dayNum).map((q) => q.id);
    const allSelected = dayIds.every((id) => selectedQIds.includes(id)) && selectedQIds.length === dayIds.length;
    setSelectedQIds(allSelected ? [] : dayIds);
  };

  const syncLocalProgressFromItems = (items) => {
    if (!Array.isArray(items) || items.length === 0) return;
    setProgress((prev) => {
      const next = { ...prev };
      for (const it of items) {
        if (!it?.questionId || !it?.status) continue;
        const old = next[it.questionId];
        next[it.questionId] =
          old === "pass_first" && it.status !== "pass_first" ? old : it.status;
      }
      saveLocalProgress(next);
      return next;
    });
  };

  const handleAddFiles = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => f && f.type.startsWith("image/"));
    if (files.length === 0) {
      setError("请选择图片文件");
      return;
    }
    const slots = Math.max(0, MAX_UPLOAD_IMAGES - images.length);
    if (slots === 0) {
      setError(`单次提交最多拍 ${MAX_UPLOAD_IMAGES} 张照片，如需更换请先点右上角 × 删除`);
      return;
    }
    setError("正在压缩照片...");
    try {
      const added = [];
      for (const f of files.slice(0, slots)) {
        const c = await compressHwImage(f);
        added.push(c);
      }
      setImages((prev) => [...prev, ...added].slice(0, MAX_UPLOAD_IMAGES));
      setError("");
    } catch (e) {
      setError("图片处理失败：" + e.message);
    }
  };

  const handlePickRevisionPhoto = async (file) => {
    if (!file || !file.type.startsWith("image/")) return;
    if (remainingPhotos <= 0) {
      setError("这次作业补拍次数已用完，可以直接打字追问或查看规范解答。");
      return;
    }
    setError("正在压缩订正照片...");
    try {
      const c = await compressHwImage(file);
      setPendingRevImg(c);
      setError("");
    } catch (e) {
      setError("图片处理失败：" + e.message);
    }
  };

  const handleStart = async () => {
    const cleanName = studentName.trim();
    if (!cleanName) {
      setError("请先填写你的姓名，方便彭老师课前统计作业情况");
      return;
    }
    if (selectedQuestions.length === 0) {
      setError("请先勾选至少 1 道要批改的题号（同一页 2 道题可以一起勾）");
      return;
    }
    if (images.length === 0) {
      setError("请先拍下你的手写解题过程");
      return;
    }
    try {
      localStorage.setItem(NAME_STORAGE_KEY, cleanName);
    } catch (_) {}

    setError("");
    setLoading(true);
    setLoadingSec(0);
    const timer = setInterval(() => setLoadingSec((s) => s + 1), 1000);
    try {
      const res = await fetch("/api/tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "hw_start",
          packId: QUAD_HW_PACK_ID,
          questionIds: selectedQuestions.map((q) => q.id),
          studentName: cleanName,
          images: images.map((im) => ({ data: im.data, mediaType: im.mediaType })),
          note: note.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        throw new Error(data.error || "批改服务出错：" + res.statusText);
      }
      setSessionId(data.sessionId);
      setSessionToken(data.sessionToken);
      setStatus(data.status || "needs_fix");
      const items = Array.isArray(data.items) ? data.items : [];
      setSessionItems(items);
      setMessages(Array.isArray(data.messages) ? data.messages : []);
      setRemainingTurns(typeof data.remainingTurns === "number" ? data.remainingTurns : 8);
      setRemainingPhotos(typeof data.remainingPhotos === "number" ? data.remainingPhotos : 4);
      setRevealedAnswer(Boolean(data.revealedAnswer));
      setPhotoExpanded(false);
      syncLocalProgressFromItems(items);
    } catch (e) {
      const isNet = /Load failed|Failed to fetch|NetworkError/i.test(e.message || "");
      setError(isNet ? "网络波动导致提交中断，请重试一次。" : e.message);
    } finally {
      clearInterval(timer);
      setLoading(false);
    }
  };

  const handleSend = async (customText) => {
    const text = String(customText !== undefined ? customText : input).trim();
    const revImg = customText !== undefined ? null : pendingRevImg;
    if ((!text && !revImg) || sending || revealing || !sessionId) return;
    if (remainingTurns <= 0) {
      setError("这次作业已达到追问上限，可点下方查看完整解答或留到课上问彭老师。");
      return;
    }

    setError("");
    setConfirmReveal(false);
    setSending(true);
    if (customText === undefined) {
      setInput("");
      setPendingRevImg(null);
    }

    const optimistic = {
      role: "user",
      text: text || "【补拍了订正过程，请帮我复查】",
      image: revImg ? revImg.preview : undefined,
      kind: revImg ? "revision" : "followup",
      ts: Date.now(),
      pending: true,
    };
    setMessages((prev) => [...prev, optimistic]);

    try {
      const res = await fetch("/api/tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "hw_chat",
          packId: QUAD_HW_PACK_ID,
          sessionId,
          sessionToken,
          message: text,
          image: revImg ? { data: revImg.data, mediaType: revImg.mediaType } : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        throw new Error(data.error || "回复失败：" + res.statusText);
      }
      if (Array.isArray(data.messages)) setMessages(data.messages);
      if (data.status) setStatus(data.status);
      if (Array.isArray(data.items)) {
        setSessionItems(data.items);
        syncLocalProgressFromItems(data.items);
      }
      if (typeof data.remainingTurns === "number") setRemainingTurns(data.remainingTurns);
      if (typeof data.remainingPhotos === "number") setRemainingPhotos(data.remainingPhotos);
    } catch (e) {
      setMessages((prev) => prev.filter((m) => !m.pending));
      if (customText === undefined) {
        setInput(text);
        if (revImg) setPendingRevImg(revImg);
      }
      setError(e.message || "发送失败，请重试");
    } finally {
      setSending(false);
    }
  };

  const handleReveal = async () => {
    if (!sessionId || revealing || sending) return;
    setError("");
    setConfirmReveal(false);
    setRevealing(true);
    try {
      const res = await fetch("/api/tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "hw_reveal",
          packId: QUAD_HW_PACK_ID,
          sessionId,
          sessionToken,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        throw new Error(data.error || "获取完整解答失败：" + res.statusText);
      }
      if (Array.isArray(data.messages)) setMessages(data.messages);
      setRevealedAnswer(true);
    } catch (e) {
      setError(e.message || "获取完整解答失败，请重试");
    } finally {
      setRevealing(false);
    }
  };

  const resetForNext = (nextIds) => {
    setImages([]);
    setNote("");
    setSessionId("");
    setSessionToken("");
    setStatus("");
    setSessionItems([]);
    setMessages([]);
    setRemainingTurns(8);
    setRemainingPhotos(4);
    setRevealedAnswer(false);
    setConfirmReveal(false);
    setPendingRevImg(null);
    setInput("");
    setError("");
    setPhotoExpanded(false);
    if (Array.isArray(nextIds) && nextIds.length > 0) {
      setSelectedQIds(nextIds);
    }
  };

  // 计算下一组未过关的题（优先按天给 2 道）
  const nextTodoIds = (() => {
    for (const d of QUAD_HW_DAYS) {
      const dayQs = QUAD_HW_QUESTIONS.filter((q) => q.day === d.day);
      const todo = dayQs.filter((q) => progress[q.id] !== "pass_first" && progress[q.id] !== "pass_fixed");
      if (todo.length > 0) return todo.map((q) => q.id);
    }
    return [];
  })();

  const selectedSummaryText =
    selectedQuestions.length === 0
      ? "尚未勾选题目"
      : selectedQuestions.map((q) => `${q.page}【${q.label}】`).join(" + ");

  const allSessionPassed =
    sessionItems.length > 0 &&
    sessionItems.every((it) => it.status === "pass_first" || it.status === "pass_fixed");
  const overallMeta = STATUS_META[status] || STATUS_META.needs_fix;

  return (
    <div style={{ minHeight: "100vh", background: "#f5f0e8", fontFamily: "'Noto Sans SC','PingFang SC',sans-serif", paddingBottom: 32 }}>
      {/* 顶部栏 */}
      <div style={{ background: "#2a2218", padding: "14px 18px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontSize: 10, letterSpacing: 2.5, color: "#a89470", marginBottom: 2 }}>信望数理 · 彭老师</div>
          <div style={{ fontSize: 17, fontWeight: 700, color: "#f5ebd6" }}>二次函数应用题 · 作业自查</div>
        </div>
        <div style={{ background: "rgba(255,255,255,0.1)", border: "1px solid rgba(240,232,208,0.22)", borderRadius: 16, padding: "5px 11px", fontSize: 12, color: "#f0d898", whiteSpace: "nowrap" }}>
          已过 {passedCount} / {QUAD_HW_QUESTIONS.length} 题
        </div>
      </div>

      <div style={{ padding: "14px 14px 20px", maxWidth: 680, margin: "0 auto" }}>
        {/* ════════ 阶段 1：多选题号 + 拍照交作业 ════════ */}
        {!sessionId ? (
          <>
            {/* 使用说明 */}
            <div style={{ background: "#fdf4df", border: "1px solid #e6c77a", borderRadius: 12, padding: "11px 14px", marginBottom: 14, fontSize: 12.5, color: "#6d4f1a", lineHeight: 1.75 }}>
              <div><strong>支持一页多题一起拍：</strong>如果同一页有 2 道题，直接把这 2 题都勾上，拍一整页一次上传就行（最多一次选 3 题）。AI 会逐题批改，错哪题改哪题、随时追问。</div>
              <button
                type="button"
                onClick={() => setShowSkipList((v) => !v)}
                style={{ marginTop: 6, background: "transparent", border: "none", padding: 0, color: "#a86b08", fontSize: 12, fontWeight: 600, cursor: "pointer", textDecoration: "underline" }}
              >
                {showSkipList ? "收起「本周先不做的题」▲" : "查看「本周先不做的 10 道难题」清单 ▼"}
              </button>
              {showSkipList && (
                <div style={{ marginTop: 8, paddingTop: 8, borderTop: "1px dashed #dec078", fontSize: 12, color: "#7a5c24", lineHeight: 1.7 }}>
                  以下题目难度较大或留到课上讲，<strong>本周先跳过不用做</strong>：
                  <div style={{ marginTop: 4 }}>{SKIP_REMINDER_LIST.join("；")}。</div>
                </div>
              )}
            </div>

            {/* 姓名输入 */}
            <div style={{ background: "#fff", border: "1px solid #e2d5bc", borderRadius: 12, padding: "12px 14px", marginBottom: 14 }}>
              <label style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "#4a3a20", marginBottom: 6 }}>
                1. 学生姓名 <span style={{ color: "#c04020", fontWeight: 400 }}>（必填，本机会自动记住）</span>
              </label>
              <input
                type="text"
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                placeholder="请输入你的真实姓名，如：张明"
                maxLength={20}
                style={{ width: "100%", background: "#faf6ee", border: "1px solid #d8c8a0", borderRadius: 9, padding: "10px 12px", fontSize: 15, outline: "none", fontFamily: "inherit", color: "#2a2218" }}
              />
            </div>

            {/* 按 5 天多选题号 */}
            <div style={{ background: "#fff", border: "1px solid #e2d5bc", borderRadius: 12, padding: "12px 14px", marginBottom: 14 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
                <div style={{ fontSize: 12.5, fontWeight: 600, color: "#4a3a20" }}>
                  2. 勾选本次要批改的题号 <span style={{ color: "#8a7a5a", fontWeight: 400 }}>（可多选，最多 {MAX_SELECT_QUESTIONS} 题）</span>
                </div>
                {selectedQIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedQIds([])}
                    style={{ background: "transparent", border: "none", color: "#9a7a4a", fontSize: 12, cursor: "pointer", padding: 0 }}
                  >
                    清空已选（{selectedQIds.length}）
                  </button>
                )}
              </div>

              {QUAD_HW_DAYS.map((d) => {
                const dayQs = QUAD_HW_QUESTIONS.filter((q) => q.day === d.day);
                const dayAllSelected =
                  dayQs.every((q) => selectedQIds.includes(q.id)) &&
                  selectedQIds.length === dayQs.length;
                return (
                  <div key={d.day} style={{ marginBottom: 10 }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 5 }}>
                      <div style={{ fontSize: 11.5, color: "#8a7550", fontWeight: 600 }}>{d.title}</div>
                      <button
                        type="button"
                        onClick={() => selectDayPair(d.day)}
                        style={{
                          background: dayAllSelected ? "#2a2218" : "#f5efe2",
                          color: dayAllSelected ? "#f5ebd6" : "#7a5e28",
                          border: "1px solid " + (dayAllSelected ? "#2a2218" : "#dfd0b0"),
                          borderRadius: 10,
                          padding: "2px 8px",
                          fontSize: 11,
                          fontWeight: 600,
                          cursor: "pointer",
                          fontFamily: "inherit",
                        }}
                      >
                        {dayAllSelected ? "✓ 已选这 2 题" : "选这 2 题"}
                      </button>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      {dayQs.map((q) => {
                        const active = selectedQIds.includes(q.id);
                        const st = progress[q.id];
                        const isPass = st === "pass_first" || st === "pass_fixed";
                        const isFix = st === "needs_fix";
                        return (
                          <button
                            key={q.id}
                            type="button"
                            onClick={() => toggleQuestion(q.id)}
                            style={{
                              textAlign: "left",
                              padding: "9px 10px",
                              borderRadius: 10,
                              cursor: "pointer",
                              fontFamily: "inherit",
                              border: active ? "2px solid #2a2218" : "1px solid " + (isPass ? "#9bd2a6" : "#dfd2b8"),
                              background: active ? "#2a2218" : isPass ? "#f2fbf4" : "#faf6ee",
                              color: active ? "#f5ebd6" : "#2a2218",
                              transition: "all 0.15s",
                            }}
                          >
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                              <span style={{ fontSize: 13, fontWeight: 700, display: "flex", alignItems: "center", gap: 5 }}>
                                <span
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    width: 15,
                                    height: 15,
                                    borderRadius: 4,
                                    fontSize: 10.5,
                                    background: active ? "#e0a838" : "#fff",
                                    color: active ? "#2a2218" : "transparent",
                                    border: active ? "none" : "1.5px solid #c5b494",
                                    flexShrink: 0,
                                  }}
                                >
                                  ✓
                                </span>
                                {q.page} 【{q.label}】
                              </span>
                              {isPass && (
                                <span style={{ fontSize: 10.5, fontWeight: 700, color: active ? "#9be8a8" : "#267a3b" }}>已过</span>
                              )}
                              {!isPass && isFix && (
                                <span style={{ fontSize: 10.5, fontWeight: 600, color: active ? "#ffba8a" : "#c04820" }}>待改</span>
                              )}
                            </div>
                            <div style={{ fontSize: 11.5, marginTop: 3, paddingLeft: 20, color: active ? "#d6c4a0" : "#78684e", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {q.shortTitle}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 拍照上传手写过程 */}
            <div style={{ background: "#fff", border: "1px solid #e2d5bc", borderRadius: 12, padding: "12px 14px", marginBottom: 14 }}>
              <div style={{ fontSize: 12.5, fontWeight: 600, color: "#4a3a20", marginBottom: 4 }}>
                3. 拍下已勾选题目：<span style={{ color: "#b86b08" }}>{selectedSummaryText}</span>
              </div>
              <div style={{ fontSize: 11.5, color: "#8a7a5a", marginBottom: 10 }}>
                同页 2 道题直接拍 1 张清晰整页即可；若跨页或写得长，最多可连拍 {MAX_UPLOAD_IMAGES} 张
              </div>

              {images.length > 0 && (
                <div style={{ display: "grid", gridTemplateColumns: images.length > 1 ? "1fr 1fr" : "1fr", gap: 10, marginBottom: 12 }}>
                  {images.map((im, idx) => (
                    <div key={idx} style={{ position: "relative", borderRadius: 10, overflow: "hidden", border: "1px solid #d8c8a0", background: "#faf6ee" }}>
                      <img src={im.preview} alt={`作业照片${idx + 1}`} style={{ width: "100%", maxHeight: 240, objectFit: "contain", display: "block" }} />
                      <button
                        type="button"
                        onClick={() => setImages((prev) => prev.filter((_, i) => i !== idx))}
                        style={{ position: "absolute", top: 6, right: 6, width: 26, height: 26, borderRadius: "50%", border: "none", background: "rgba(42,34,24,0.78)", color: "#fff", fontSize: 14, cursor: "pointer" }}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {images.length < MAX_UPLOAD_IMAGES && (
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
                  <button
                    type="button"
                    onClick={() => camRef.current && camRef.current.click()}
                    style={{ flex: 1, minWidth: 130, background: "#2a2218", color: "#f5ebd6", border: "none", borderRadius: 10, padding: "11px 14px", fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    📷 {images.length === 0 ? "直接拍照" : `补拍第 ${images.length + 1} 张`}
                  </button>
                  <button
                    type="button"
                    onClick={() => fileRef.current && fileRef.current.click()}
                    style={{ flex: 1, minWidth: 130, background: "#faf6ee", color: "#4a3a20", border: "1px solid #cbb994", borderRadius: 10, padding: "11px 14px", fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    📁 从相册选图
                  </button>
                </div>
              )}

              <input
                ref={camRef}
                type="file"
                accept="image/*"
                capture="environment"
                style={{ display: "none" }}
                onChange={(e) => {
                  handleAddFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                multiple
                style={{ display: "none" }}
                onChange={(e) => {
                  handleAddFiles(e.target.files);
                  e.target.value = "";
                }}
              />

              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="选填补充，如：作业2 第(2)问不太确定"
                maxLength={200}
                style={{ width: "100%", background: "#faf6ee", border: "1px solid #dfd2b8", borderRadius: 8, padding: "9px 11px", fontSize: 13, outline: "none", fontFamily: "inherit", color: "#2a2218" }}
              />
            </div>

            {error && (
              <div style={{ background: "#fde8e8", border: "1px solid #f0a0a0", borderRadius: 10, padding: "10px 14px", color: "#a03030", fontSize: 13, marginBottom: 12 }}>
                ⚠ {error}
              </div>
            )}

            <button
              type="button"
              onClick={handleStart}
              disabled={loading || selectedQuestions.length === 0}
              style={{
                width: "100%",
                background: loading || selectedQuestions.length === 0 ? "#8a7a5a" : "#b86b08",
                color: "#fff",
                border: "none",
                borderRadius: 12,
                padding: "14px 18px",
                fontSize: 15.5,
                fontWeight: 700,
                cursor: loading || selectedQuestions.length === 0 ? "default" : "pointer",
                fontFamily: "inherit",
                boxShadow: "0 3px 12px rgba(184,107,8,0.22)",
              }}
            >
              {loading
                ? `正在逐题仔细批改…（已用 ${loadingSec} 秒）`
                : selectedQuestions.length === 0
                ? "请先勾选至少 1 道题"
                : `提交批改（共 ${selectedQuestions.length} 题：${selectedQuestions.map((q) => q.label).join(" + ")}）`}
            </button>
          </>
        ) : (
          /* ════════ 阶段 2：逐题判定 + 批改流 + 追问 + 订正补拍复查 ════════ */
          <>
            {/* 顶部逐题状态总览卡 */}
            <div style={{ background: overallMeta.bg, border: "1.5px solid " + overallMeta.border, borderRadius: 12, padding: "12px 14px", marginBottom: 12 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: "#2a2218" }}>
                  本次批改（共 {sessionItems.length} 题）
                </div>
                <button
                  type="button"
                  onClick={() => resetForNext()}
                  style={{ background: "#fff", border: "1px solid #cbb994", borderRadius: 8, padding: "4px 10px", fontSize: 12, color: "#5a4a30", cursor: "pointer", fontFamily: "inherit" }}
                >
                  换其他题
                </button>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {sessionItems.map((it) => {
                  const m = STATUS_META[it.status] || STATUS_META.needs_fix;
                  return (
                    <div
                      key={it.questionId}
                      style={{
                        background: "#fff",
                        border: "1px solid " + m.border,
                        borderRadius: 9,
                        padding: "7px 10px",
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        flexWrap: "wrap",
                      }}
                    >
                      <span style={{ background: m.color, color: "#fff", borderRadius: 12, padding: "2px 8px", fontSize: 11.5, fontWeight: 700, whiteSpace: "nowrap" }}>
                        {m.icon} {m.text}
                      </span>
                      <span style={{ fontSize: 13, fontWeight: 700, color: "#2a2218" }}>
                        {it.questionPage}【{it.questionLabel}】
                      </span>
                      {it.errorTag && (
                        <span style={{ fontSize: 12, color: m.color }}>
                          {it.errorTag}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              <div style={{ marginTop: 9, display: "flex", alignItems: "center", gap: 12, fontSize: 12, color: "#7a684a" }}>
                <button
                  type="button"
                  onClick={() => setPhotoExpanded((v) => !v)}
                  style={{ background: "transparent", border: "none", padding: 0, color: "#7a5a20", cursor: "pointer", textDecoration: "underline", fontSize: 12 }}
                >
                  {photoExpanded ? "收起我提交的照片 ▲" : `查看我提交的原图（${images.length}张）▼`}
                </button>
                <span>剩余追问/复查：{remainingTurns} 轮</span>
              </div>
              {photoExpanded && (
                <div style={{ marginTop: 10, display: "grid", gridTemplateColumns: images.length > 1 ? "1fr 1fr" : "1fr", gap: 8 }}>
                  {images.map((im, i) => (
                    <img key={i} src={im.preview} alt="提交照片" style={{ width: "100%", maxHeight: 260, objectFit: "contain", borderRadius: 8, background: "#fff", border: "1px solid #ddd0b6" }} />
                  ))}
                </div>
              )}
            </div>

            {/* 对话批改流 */}
            <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 14 }}>
              {messages.map((m, idx) => {
                const isUser = m.role === "user";
                const isSolution = m.kind === "solution";
                return (
                  <div
                    key={idx}
                    style={{
                      alignSelf: isUser ? "flex-end" : "flex-start",
                      maxWidth: isUser ? "86%" : "96%",
                      background: isUser ? "#2a2218" : isSolution ? "#fffbf0" : "#fff",
                      color: isUser ? "#f5ebd6" : "#221c14",
                      border: isUser ? "none" : isSolution ? "1.5px solid #d9a036" : "1px solid #e2d5bc",
                      borderRadius: 13,
                      padding: "11px 14px",
                      fontSize: 14,
                      boxShadow: "0 1px 4px rgba(42,34,24,0.05)",
                    }}
                  >
                    {!isUser && (
                      <div style={{ fontSize: 11, fontWeight: 700, color: isSolution ? "#b06a00" : "#8a7550", marginBottom: 5 }}>
                        {isSolution
                          ? "📘 完整规范解答（一步一行）"
                          : m.kind === "regrade"
                          ? "🔍 订正复查反馈"
                          : idx === 0
                          ? "✍️ 逐题批改反馈"
                          : "💬 彭老师 AI 助教"}
                      </div>
                    )}
                    {m.image && (
                      <img
                        src={m.image}
                        alt="订正照片"
                        style={{ maxWidth: "100%", maxHeight: 220, borderRadius: 8, marginBottom: 6, display: "block", border: "1px solid rgba(255,255,255,0.2)" }}
                      />
                    )}
                    <Suspense fallback={<div style={{ whiteSpace: "pre-wrap", lineHeight: 1.8 }}>{m.text}</div>}>
                      <LazyMathBlock>{m.text}</LazyMathBlock>
                    </Suspense>
                  </div>
                );
              })}

              {(sending || revealing) && (
                <div style={{ alignSelf: "flex-start", background: "#fff", border: "1px solid #e2d5bc", borderRadius: 12, padding: "10px 14px", fontSize: 13, color: "#8a7550" }}>
                  {revealing ? "正在整理一步一行规范解答…" : "正在仔细看你的追问/订正过程…"}
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {error && (
              <div style={{ background: "#fde8e8", border: "1px solid #f0a0a0", borderRadius: 10, padding: "9px 13px", color: "#a03030", fontSize: 12.5, marginBottom: 10 }}>
                ⚠ {error}
              </div>
            )}

            {/* 全部过关后直接引导做下一组 */}
            {allSessionPassed && nextTodoIds.length > 0 && (
              <div style={{ background: "#eef8f0", border: "1px solid #9ad0a4", borderRadius: 12, padding: "11px 14px", marginBottom: 12, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <div style={{ fontSize: 13, color: "#215c2f" }}>
                  本次提交的题目已全部过关！有疑问还能继续追问，也可以去交下一组。
                </div>
                <button
                  type="button"
                  onClick={() => resetForNext(nextTodoIds)}
                  style={{ background: "#267a3b", color: "#fff", border: "none", borderRadius: 9, padding: "8px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}
                >
                  去做下一组 ›
                </button>
              </div>
            )}

            {/* 快捷追问 */}
            {remainingTurns > 0 && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                {QUICK_ASK.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={sending || revealing}
                    onClick={() => handleSend(q)}
                    style={{ background: "#fff", border: "1px solid #d6c5a3", borderRadius: 16, padding: "6px 11px", fontSize: 12, color: "#5a4626", cursor: "pointer", fontFamily: "inherit" }}
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}

            {/* 底部追问 + 补拍订正复查输入区 */}
            {remainingTurns > 0 && (
              <div style={{ background: "#fff", border: "1.5px solid #d6c5a3", borderRadius: 14, padding: 10, marginBottom: 12 }}>
                {pendingRevImg && (
                  <div style={{ display: "flex", alignItems: "center", gap: 10, background: "#faf6ee", borderRadius: 9, padding: "6px 8px", marginBottom: 8 }}>
                    <img src={pendingRevImg.preview} alt="待发送订正图" style={{ width: 52, height: 52, objectFit: "cover", borderRadius: 6, border: "1px solid #d8c8a0" }} />
                    <div style={{ flex: 1, fontSize: 12, color: "#5a4a30" }}>已选订正照片（只拍错题即可），点右侧「发送」复查</div>
                    <button
                      type="button"
                      onClick={() => setPendingRevImg(null)}
                      style={{ background: "#eee2cc", border: "none", borderRadius: 6, padding: "4px 8px", fontSize: 12, color: "#6a5a3a", cursor: "pointer" }}
                    >
                      取消
                    </button>
                  </div>
                )}

                <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
                  <button
                    type="button"
                    disabled={sending || revealing || remainingPhotos <= 0}
                    onClick={() => revCamRef.current && revCamRef.current.click()}
                    style={{ background: "#fdf3dc", border: "1px solid #e0be70", borderRadius: 8, padding: "6px 10px", fontSize: 12, fontWeight: 600, color: "#7a5210", cursor: "pointer", fontFamily: "inherit" }}
                  >
                    📷 拍订正复查
                  </button>
                  <button
                    type="button"
                    disabled={sending || revealing || remainingPhotos <= 0}
                    onClick={() => revFileRef.current && revFileRef.current.click()}
                    style={{ background: "#faf6ee", border: "1px solid #d8c8a0", borderRadius: 8, padding: "6px 10px", fontSize: 12, color: "#6a5a3a", cursor: "pointer", fontFamily: "inherit" }}
                  >
                    相册选订正图
                  </button>
                  <span style={{ fontSize: 11, color: "#9a8a6a", marginLeft: "auto" }}>可补拍 {remainingPhotos} 次</span>
                </div>

                <input
                  ref={revCamRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    if (e.target.files?.[0]) handlePickRevisionPhoto(e.target.files[0]);
                    e.target.value = "";
                  }}
                />
                <input
                  ref={revFileRef}
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    if (e.target.files?.[0]) handlePickRevisionPhoto(e.target.files[0]);
                    e.target.value = "";
                  }}
                />

                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        handleSend();
                      }
                    }}
                    placeholder={pendingRevImg ? "可补充说明（直接点发送也能复查）" : "打字追问你的疑问（如：作业2 第2问怎么算）…"}
                    style={{ flex: 1, background: "#faf6ee", border: "1px solid #dfd2b8", borderRadius: 9, padding: "10px 12px", fontSize: 14, outline: "none", fontFamily: "inherit" }}
                  />
                  <button
                    type="button"
                    disabled={sending || revealing || (!input.trim() && !pendingRevImg)}
                    onClick={() => handleSend()}
                    style={{
                      background: !input.trim() && !pendingRevImg ? "#c8b898" : "#2a2218",
                      color: "#f5ebd6",
                      border: "none",
                      borderRadius: 9,
                      padding: "0 18px",
                      fontSize: 14,
                      fontWeight: 600,
                      cursor: !input.trim() && !pendingRevImg ? "default" : "pointer",
                      fontFamily: "inherit",
                      whiteSpace: "nowrap",
                    }}
                  >
                    发送
                  </button>
                </div>
              </div>
            )}

            {/* 兜底查看完整规范解答 */}
            {!revealedAnswer && (
              <div style={{ textAlign: "center", marginTop: 8 }}>
                {!confirmReveal ? (
                  <button
                    type="button"
                    disabled={revealing || sending}
                    onClick={() => setConfirmReveal(true)}
                    style={{ background: "transparent", border: "1px dashed #c8b080", borderRadius: 9, padding: "8px 16px", fontSize: 12.5, color: "#8a6d38", cursor: "pointer", fontFamily: "inherit" }}
                  >
                    实在想不出，查看完整规范解答
                  </button>
                ) : (
                  <div style={{ background: "#fff8ea", border: "1px solid #e0be70", borderRadius: 11, padding: "11px 14px", fontSize: 12.5, color: "#6d4f1a" }}>
                    <div style={{ marginBottom: 8 }}>建议先追问 1～2 轮再看答案。点击查看后，后台会同步告知彭老师你看过解答，确认查看吗？</div>
                    <div style={{ display: "flex", justifyContent: "center", gap: 10 }}>
                      <button
                        type="button"
                        onClick={handleReveal}
                        style={{ background: "#b86b08", color: "#fff", border: "none", borderRadius: 8, padding: "7px 14px", fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}
                      >
                        确认查看完整解答
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmReveal(false)}
                        style={{ background: "#fff", color: "#6a5a3a", border: "1px solid #cbb994", borderRadius: 8, padding: "7px 14px", fontSize: 12.5, cursor: "pointer" }}
                      >
                        我再想想
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
