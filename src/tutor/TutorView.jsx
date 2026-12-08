import { useState, useRef, useEffect } from "react";
import { MathText, MathBlock } from "../components/MathText.jsx";

const RECENT_NAMES_KEY = "recent_student_names";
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

// 压缩题目图片：最大边 1000px（保证几何字母与数字清晰，同时控制 Redis 体积）
function compressTutorImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("读取图片失败"));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error("图片解析失败"));
      img.onload = () => {
        const MAX = 1000;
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

const QUICK_PROMPTS = [
  "思路懂了，下一步怎么算？",
  "这一步没看懂，能换个说法吗？",
  "不太会列式，再给一点提示",
];

export default function TutorView({ onSwitchGrade, onGoExam, onGoTeacher, prefill, onConsumePrefill }) {
  const [image, setImage] = useState(null);
  const [preview, setPreview] = useState(null);
  const [studentName, setStudentName] = useState("");
  const [recentNames, setRecentNames] = useState([]);
  const [note, setNote] = useState("");
  const [fromGradeTip, setFromGradeTip] = useState(false);

  // 进行中的讲题会话状态
  const [sessionId, setSessionId] = useState("");
  const [sessionToken, setSessionToken] = useState("");
  const [topic, setTopic] = useState("");
  const [problemSummary, setProblemSummary] = useState("");
  const [messages, setMessages] = useState([]);
  const [remainingTurns, setRemainingTurns] = useState(8);
  const [revealedAnswer, setRevealedAnswer] = useState(false);

  // 交互控制
  const [loading, setLoading] = useState(false);
  const [loadingSec, setLoadingSec] = useState(0);
  const [sending, setSending] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [confirmReveal, setConfirmReveal] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [photoExpanded, setPhotoExpanded] = useState(false);

  const fileRef = useRef(null);
  const camRef = useRef(null);
  const chatEndRef = useRef(null);

  useEffect(() => {
    const list = getRecentNames();
    setRecentNames(list);
    if (list[0]) setStudentName((prev) => prev || list[0]);
  }, []);

  useEffect(() => {
    if (prefill && prefill.image && prefill.preview) {
      setImage(prefill.image);
      setPreview(prefill.preview);
      if (prefill.studentName) setStudentName(prefill.studentName);
      if (prefill.note) setNote(prefill.note);
      setFromGradeTip(true);
      setError("");
      if (onConsumePrefill) onConsumePrefill();
    }
  }, [prefill]);

  useEffect(() => {
    if (messages.length > 0 && chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages.length, sending, revealing]);

  const processFile = async (file) => {
    if (!file || !file.type.startsWith("image/")) {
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

  const handleStart = async () => {
    if (!image) {
      setError("请先拍照或选择题目图片");
      return;
    }
    if (!studentName.trim()) {
      setError("请先填写学生姓名（填一次后手机会自动记住，方便彭老师查看）");
      return;
    }
    setError("");
    setFromGradeTip(false);
    setLoading(true);
    setLoadingSec(0);
    const timer = setInterval(() => setLoadingSec((s) => s + 1), 1000);
    try {
      const finalName = studentName.trim() || "未填写姓名";
      const res = await fetch("/api/tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start",
          studentName: finalName,
          imageData: image.data,
          mediaType: image.mediaType,
          note: note.trim(),
        }),
      });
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
      setMessages(Array.isArray(data.messages) ? data.messages : [{ role: "assistant", text: data.reply, kind: "guide", ts: Date.now() }]);
      setRemainingTurns(typeof data.remainingTurns === "number" ? data.remainingTurns : 8);
      setRevealedAnswer(Boolean(data.revealedAnswer));
      setPhotoExpanded(false);
    } catch (e) {
      const isNet = /Load failed|Failed to fetch|NetworkError/i.test(e.message || "");
      setError(isNet ? "网络连接中断，请检查网络后重新点击开始讲题。" : e.message);
    } finally {
      clearInterval(timer);
      setLoading(false);
    }
  };

  const handleSend = async (customText) => {
    const text = String(customText !== undefined ? customText : input).trim();
    if (!text || sending || revealing || !sessionId) return;
    if (remainingTurns <= 0) {
      setError("这道题已达到追问轮数上限，可点下方查看完整解答或问彭老师。");
      return;
    }
    setError("");
    setConfirmReveal(false);
    setSending(true);
    if (customText === undefined) setInput("");

    // 先把学生刚发的话立刻上屏，响应更跟手
    const optimisticMsg = { role: "user", text, kind: "followup", ts: Date.now(), pending: true };
    setMessages((prev) => [...prev, optimisticMsg]);

    try {
      const res = await fetch("/api/tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "chat",
          sessionId,
          sessionToken,
          message: text,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        throw new Error(data.error || "追问发送失败：" + res.statusText);
      }
      if (Array.isArray(data.messages)) {
        setMessages(data.messages);
      } else {
        setMessages((prev) => [
          ...prev.filter((m) => !m.pending),
          { role: "user", text, kind: "followup", ts: Date.now() - 1 },
          { role: "assistant", text: data.reply, kind: "guide", ts: Date.now() },
        ]);
      }
      if (typeof data.remainingTurns === "number") setRemainingTurns(data.remainingTurns);
      if (data.revealedAnswer) setRevealedAnswer(true);
    } catch (e) {
      // 发送失败时撤回乐观消息并恢复输入框文字，方便重试
      setMessages((prev) => prev.filter((m) => !m.pending));
      if (customText === undefined) setInput(text);
      const isNet = /Load failed|Failed to fetch|NetworkError/i.test(e.message || "");
      setError(isNet ? "网络波动导致发送失败，请再点一次发送。" : e.message);
    } finally {
      setSending(false);
    }
  };

  const handleReveal = async () => {
    if (!sessionId || revealing || sending || revealedAnswer) return;
    setError("");
    setConfirmReveal(false);
    setRevealing(true);
    try {
      const res = await fetch("/api/tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reveal",
          sessionId,
          sessionToken,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        throw new Error(data.error || "获取完整解答失败：" + res.statusText);
      }
      if (Array.isArray(data.messages)) {
        setMessages(data.messages);
      }
      setRevealedAnswer(true);
    } catch (e) {
      setError(e.message || "获取完整解答失败，请稍后重试");
    } finally {
      setRevealing(false);
    }
  };

  const resetAll = () => {
    setImage(null);
    setPreview(null);
    setNote("");
    setSessionId("");
    setSessionToken("");
    setTopic("");
    setProblemSummary("");
    setMessages([]);
    setRemainingTurns(8);
    setRevealedAnswer(false);
    setConfirmReveal(false);
    setInput("");
    setError("");
    setPhotoExpanded(false);
    setFromGradeTip(false);
  };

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
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, background: "#ece4d4", padding: 4, borderRadius: 12, marginBottom: 14 }}>
          <button
            onClick={onSwitchGrade}
            style={{ background: "transparent", color: "#6a5a3a", border: "none", borderRadius: 9, padding: "9px 8px", fontSize: 13.5, fontWeight: 500, cursor: "pointer", fontFamily: "inherit" }}
          >
            ✍️ 计算题查错
          </button>
          <button
            style={{ background: "#2a2218", color: "#f0e8d0", border: "none", borderRadius: 9, padding: "9px 8px", fontSize: 13.5, fontWeight: 700, cursor: "default", fontFamily: "inherit" }}
          >
            💡 拍照讲题（启发引导）
          </button>
        </div>

        {/* ── 阶段 1：拍照上传 ── */}
        {!sessionId ? (
          <>
            {fromGradeTip && (
              <div style={{ background: "#e8f5e8", border: "1px solid #90c890", borderRadius: 10, padding: "9px 14px", marginBottom: 12, fontSize: 12.5, color: "#2d6a2d", lineHeight: 1.7 }}>
                ✓ 已带入刚才的计算题照片与错因说明，直接点下方「开始讲题」就能继续追问。
              </div>
            )}

            <div style={{ background: "#fdf3dc", border: "1px solid #e8c870", borderRadius: 10, padding: "10px 14px", marginBottom: 14, fontSize: 12.5, color: "#7a5a20", lineHeight: 1.8 }}>
              💡 <b>启发式讲题说明：</b>拍下不会的题后，AI 助教不会直接扔给你答案，而是会一步一步引导你自己想出来；听不明白随时打字追问。所有提问和追问都会同步给彭老师，方便课上重点讲。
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

                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="选填：顺手说一句哪步卡住了（如：第2问不知道怎么画图）"
                  style={{ width: "100%", background: "#faf6ee", border: "1px solid #d8c8a0", borderRadius: 10, padding: "10px 14px", fontSize: 13.5, color: "#2a2218", outline: "none", boxSizing: "border-box", fontFamily: "inherit" }}
                />
              </div>
            )}

            <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => { if (e.target.files && e.target.files[0]) processFile(e.target.files[0]); }} />
            <input ref={camRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={(e) => { if (e.target.files && e.target.files[0]) processFile(e.target.files[0]); }} />

            {error && (
              <div style={{ background: "#fde8e8", border: "1px solid #f0a0a0", borderRadius: 10, padding: "10px 14px", color: "#a03030", fontSize: 13, marginBottom: 12, lineHeight: 1.6 }}>
                {error}
              </div>
            )}

            {preview && !loading && (
              <button
                onClick={handleStart}
                style={{ width: "100%", background: "linear-gradient(135deg,#2a2218,#4a3a20)", color: "#f0e8d0", border: "none", borderRadius: 12, padding: 15, fontSize: 16, fontWeight: 700, cursor: "pointer", letterSpacing: 1.5, marginBottom: 12, fontFamily: "inherit" }}
              >
                开始讲题 →
              </button>
            )}

            {loading && (
              <div style={{ background: "#2a2218", borderRadius: 14, padding: 22, textAlign: "center", marginBottom: 12 }}>
                <div style={{ color: "#f0e8d0", fontSize: 14.5, fontWeight: 600, marginBottom: 6 }}>AI 助教正在看题并理清思路…</div>
                <div style={{ color: "#a08a64", fontSize: 12 }}>已用时 {loadingSec} 秒，通常 10～25 秒出第一步引导</div>
              </div>
            )}
          </>
        ) : (
          /* ── 阶段 2：苏格拉底多轮追问对话 ── */
          <div>
            {/* 顶部原题摘要条（可展开看原图） */}
            <div style={{ background: "#fff", border: "1px solid #dfd0b4", borderRadius: 12, padding: "10px 12px", marginBottom: 12 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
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
                  <img src={preview} alt="原题照片" style={{ width: "100%", display: "block", maxHeight: 300, objectFit: "contain" }} />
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
                        {m.text}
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
                    {revealing ? "正在整理一步一行规范解答…" : "AI 助教正在思考你的回答…"}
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

            {/* 打字追问输入框 */}
            <div style={{ background: "#fff", border: "1.5px solid #d8c8a0", borderRadius: 12, padding: 8, marginBottom: 10 }}>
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
                  placeholder={remainingTurns > 0 ? "写下你的想法、算出的中间结果，或者哪里没看懂…" : "本题已达到追问轮数上限"}
                  style={{ flex: 1, border: "none", outline: "none", resize: "none", fontSize: 14, color: "#2a2218", background: "transparent", lineHeight: 1.5, padding: "4px 6px", fontFamily: "inherit" }}
                />
                <button
                  onClick={() => handleSend()}
                  disabled={sending || revealing || !input.trim() || remainingTurns <= 0}
                  style={{
                    background: sending || revealing || !input.trim() || remainingTurns <= 0 ? "#c8b898" : "#2a2218",
                    color: "#f0e8d0",
                    border: "none",
                    borderRadius: 9,
                    padding: "9px 16px",
                    fontSize: 13.5,
                    fontWeight: 700,
                    cursor: sending || revealing || !input.trim() || remainingTurns <= 0 ? "default" : "pointer",
                    fontFamily: "inherit",
                    whiteSpace: "nowrap",
                  }}
                >
                  发送
                </button>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 6, paddingTop: 6, borderTop: "1px solid #f0e8d8", fontSize: 11.5, color: "#9a8a6a" }}>
                <span>还可追问 {remainingTurns} 轮</span>
                {!revealedAnswer ? (
                  <button
                    onClick={() => setConfirmReveal((v) => !v)}
                    disabled={sending || revealing}
                    style={{ background: "transparent", border: "none", color: "#9a6a2a", fontSize: 11.5, cursor: "pointer", textDecoration: "underline", padding: 0, fontFamily: "inherit" }}
                  >
                    实在想不出，看完整规范解答
                  </button>
                ) : (
                  <span style={{ color: "#b07020" }}>已展示完整解答（仍可继续追问细节）</span>
                )}
              </div>
            </div>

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
        {onGoTeacher && (
          <div style={{ textAlign: "right", marginTop: 18 }}>
            <button
              onClick={onGoTeacher}
              style={{ background: "rgba(42,34,24,0.85)", color: "#c0b090", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 20, padding: "7px 15px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
            >
              教师后台
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
