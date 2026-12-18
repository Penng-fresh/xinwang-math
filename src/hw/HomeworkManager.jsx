// 教师后台「课后作业」管理页签
// 包含：1) 统一每周作业管理（建包/JSON一键导入/多班次勾选/花名册未交统计/高频错题/原图看图器）
//       2) 内嵌收编现有「初三二次函数」与「初二每日练」两个试跑后台，一个网址管全站

import { useState, useEffect, useMemo, lazy, Suspense } from "react";
import SheetImageViewer from "../exam/SheetImageViewer.jsx";

const QuadHwTeacher = lazy(() => import("./QuadHwTeacher.jsx"));
const DailyQuizTeacher = lazy(() => import("../daily/DailyQuizTeacher.jsx"));
const MathText = lazy(() => import("../components/MathText.jsx").then((m) => ({ default: m.MathText })));
const MathBlock = lazy(() => import("../components/MathText.jsx").then((m) => ({ default: m.MathBlock })));

function normName(n) {
  return String(n || "").trim().replace(/\s+/g, "");
}

function fmtTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const SAMPLE_JSON = JSON.stringify(
  {
    title: "第12周 · 一元一次方程巩固作业",
    subtitle: "预计 20 分钟，必做 2 题 + 选做 1 题",
    estMinutes: 20,
    dueDate: "",
    attachmentNote: "原题 Word 已发家长群，请打印后在题旁作答再拍照上传",
    objectiveQuestions: [
      {
        id: "o1",
        type: "choice",
        tag: "移项变号",
        stem: "方程 $2x - 3 = 5$ 的解是（　）",
        options: [
          { key: "A", text: "$x = 1$" },
          { key: "B", text: "$x = 4$" },
          { key: "C", text: "$x = -1$" },
          { key: "D", text: "$x = -4$" },
        ],
        answer: "B",
        explanation: "移项得 $2x = 5 + 3 = 8$，系数化为 1 得 $x = 4$。",
      },
    ],
    photoQuestions: [
      {
        id: "p1",
        label: "第1题",
        title: "去分母解方程",
        optional: false,
        stem: "解方程：$\\frac{2x-1}{3} - \\frac{x+2}{2} = 1$",
        manual: "去分母（两边同乘6，注意右边1也要乘6）：2(2x-1)-3(x+2)=6；去括号：4x-2-3x-6=6；合并：x-8=6；解得 x=14。常见错：右边1漏乘6，或去括号-3(x+2)漏变号。",
      },
      {
        id: "p2",
        label: "选做题",
        title: "含参同解方程",
        optional: true,
        stem: "若方程 $2x-1=3$ 与 $x+a=5$ 的解相同，求 $a$ 的值。",
        manual: "先解 $2x-1=3$ 得 $x=2$；代入 $x+a=5$ 得 $2+a=5$，解得 $a=3$。",
      },
    ],
  },
  null,
  2
);

function emptyForm() {
  return {
    id: "",
    title: "",
    subtitle: "",
    groupIds: [],
    estMinutes: 20,
    dueDate: "",
    attachmentNote: "原题 Word 已发家长群，请打印后在题旁作答再拍照上传",
    attachmentUrl: "",
    status: "published",
    objectiveQuestions: [],
    photoQuestions: [
      { id: "p1", label: "第1题", title: "", stem: "", optional: false, manual: "" },
    ],
  };
}

export default function HomeworkManager({ password }) {
  const [section, setSection] = useState("weekly"); // weekly | quad | daily

  // 作业列表
  const [groups, setGroups] = useState([]);
  const [packs, setPacks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState("");
  const [copiedKey, setCopiedKey] = useState("");

  const copyExclusiveLink = async (key, url, label) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedKey(key);
      setNotice(`已复制「${label}」专属链接：${url}`);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? "" : cur)), 2500);
    } catch {
      window.prompt(`请复制「${label}」专属链接：`, url);
    }
  };

  const buildPackLink = (p) => {
    const qs = new URLSearchParams({ page: "hw" });
    if (Array.isArray(p.groupIds) && p.groupIds.length === 1) {
      qs.set("gid", p.groupIds[0]);
    } else if (Array.isArray(p.groupIds) && p.groupIds.length > 1) {
      const matched = groups.filter((g) => p.groupIds.includes(g.gid));
      const grades = Array.from(new Set(matched.map((g) => g.grade).filter(Boolean)));
      if (grades.length === 1) qs.set("grade", grades[0]);
    }
    qs.set("pack", p.id);
    return `${window.location.origin}/?${qs.toString()}`;
  };

  // 子页面：list | editor | stats
  const [mode, setMode] = useState("list");
  const [form, setForm] = useState(emptyForm);
  const [jsonBoxOpen, setJsonBoxOpen] = useState(false);
  const [jsonText, setJsonText] = useState("");
  const [saving, setSaving] = useState(false);

  // 单期统计
  const [statsPack, setStatsPack] = useState(null);
  const [statsSubs, setStatsSubs] = useState([]);
  const [rosterGroups, setRosterGroups] = useState([]);
  const [filterGid, setFilterGid] = useState("all");
  const [statsTab, setStatsTab] = useState("roster"); // roster | wrongs | subs
  const [selectedSubId, setSelectedSubId] = useState("");
  const [subDetail, setSubDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [viewer, setViewer] = useState(null);

  const loadPacks = async () => {
    setLoading(true);
    setErr("");
    try {
      const qs = new URLSearchParams({ scope: "ahw", action: "teacher_packs", password });
      const res = await fetch(`/api/tutor?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "加载作业列表失败");
      setGroups(Array.isArray(data.groups) ? data.groups : []);
      setPacks(Array.isArray(data.packs) ? data.packs : []);
    } catch (e) {
      setErr(e.message || "网络异常");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (section === "weekly" && password) {
      loadPacks();
    }
  }, [section, password]);

  const openStats = async (packId) => {
    setMode("stats");
    setStatsPack(null);
    setStatsSubs([]);
    setRosterGroups([]);
    setFilterGid("all");
    setSelectedSubId("");
    setSubDetail(null);
    setErr("");
    setLoading(true);
    try {
      const qs = new URLSearchParams({ scope: "ahw", action: "teacher_pack_detail", packId, password });
      const res = await fetch(`/api/tutor?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "读取统计失败");
      setStatsPack(data.pack);
      setStatsSubs(Array.isArray(data.submissions) ? data.submissions : []);
      setRosterGroups(Array.isArray(data.rosterGroups) ? data.rosterGroups : []);
    } catch (e) {
      setErr(e.message || "读取失败");
    } finally {
      setLoading(false);
    }
  };

  const openEditPack = async (packId) => {
    setErr("");
    setNotice("");
    setLoading(true);
    try {
      const qs = new URLSearchParams({ scope: "ahw", action: "teacher_pack_detail", packId, password });
      const res = await fetch(`/api/tutor?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "读取作业失败");
      const p = data.pack;
      setForm({
        id: p.id || "",
        title: p.title || "",
        subtitle: p.subtitle || "",
        groupIds: Array.isArray(p.groupIds) ? p.groupIds : [],
        estMinutes: p.estMinutes || 20,
        dueDate: p.dueDate || "",
        attachmentNote: p.attachmentNote || "",
        attachmentUrl: p.attachmentUrl || "",
        status: p.status || "published",
        objectiveQuestions: Array.isArray(p.objectiveQuestions) ? p.objectiveQuestions : [],
        photoQuestions: Array.isArray(p.photoQuestions) ? p.photoQuestions : [],
      });
      setJsonBoxOpen(false);
      setMode("editor");
    } catch (e) {
      setErr(e.message || "读取失败");
    } finally {
      setLoading(false);
    }
  };

  const handleApplyJson = () => {
    setErr("");
    try {
      const parsed = JSON.parse(jsonText);
      setForm((prev) => ({
        ...prev,
        title: parsed.title ?? prev.title,
        subtitle: parsed.subtitle ?? prev.subtitle,
        estMinutes: parsed.estMinutes ?? prev.estMinutes,
        dueDate: parsed.dueDate ?? prev.dueDate,
        attachmentNote: parsed.attachmentNote ?? prev.attachmentNote,
        attachmentUrl: parsed.attachmentUrl ?? prev.attachmentUrl,
        groupIds: Array.isArray(parsed.groupIds) ? parsed.groupIds : prev.groupIds,
        objectiveQuestions: Array.isArray(parsed.objectiveQuestions) ? parsed.objectiveQuestions : [],
        photoQuestions: Array.isArray(parsed.photoQuestions) ? parsed.photoQuestions : [],
      }));
      setJsonBoxOpen(false);
      setNotice("已解析 JSON 并填入下方表单，请勾选适用班次后点「保存并发布」。");
    } catch (e) {
      setErr("JSON 格式有误：" + e.message);
    }
  };

  const handleSavePack = async () => {
    setSaving(true);
    setErr("");
    setNotice("");
    try {
      const res = await fetch("/api/tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "ahw",
          action: "ahw_save_pack",
          password,
          pack: form,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "保存失败");
      setNotice("作业已保存并发布上线！");
      setMode("list");
      await loadPacks();
    } catch (e) {
      setErr(e.message || "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (pack) => {
    const nextStatus = pack.status === "archived" ? "published" : "archived";
    try {
      const res = await fetch("/api/tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "ahw",
          action: "ahw_set_pack_status",
          password,
          packId: pack.id,
          status: nextStatus,
        }),
      });
      if (res.ok) loadPacks();
    } catch {}
  };

  const handleDeletePack = async (pack) => {
    if (!window.confirm(`确认删除作业「${pack.title}」？删除后学生端将不再可见。`)) return;
    try {
      const res = await fetch("/api/tutor", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "ahw", target: "pack", packId: pack.id, password }),
      });
      if (res.ok) loadPacks();
    } catch {}
  };

  const openSubDetail = async (subId) => {
    if (selectedSubId === subId) {
      setSelectedSubId("");
      setSubDetail(null);
      return;
    }
    setSelectedSubId(subId);
    setSubDetail(null);
    setLoadingDetail(true);
    try {
      const qs = new URLSearchParams({
        scope: "ahw",
        action: "teacher_sub_detail",
        packId: statsPack.id,
        subId,
        password,
      });
      const res = await fetch(`/api/tutor?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.value) setSubDetail(data.value);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleDeleteSub = async (subId) => {
    if (!window.confirm("确认删除这条提交记录？（常用于清理测试数据）")) return;
    try {
      const res = await fetch("/api/tutor", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "ahw", target: "sub", packId: statsPack.id, subId, password }),
      });
      if (res.ok) {
        if (selectedSubId === subId) {
          setSelectedSubId("");
          setSubDetail(null);
        }
        openStats(statsPack.id);
      }
    } catch {}
  };

  // ── 汇总花名册未交 & 高频错题 ──
  const statsComputed = useMemo(() => {
    if (!statsPack) return null;

    // 按规范化姓名聚合每名学生的提交状态
    const byStudent = new Map();
    for (const s of statsSubs) {
      const k = normName(s.studentName);
      if (!k) continue;
      if (!byStudent.has(k)) {
        byStudent.set(k, {
          name: s.studentName,
          gid: s.gid || "",
          objSub: null,
          photoSubs: [],
          flagged: false,
          flagNote: "",
          photoItemStatus: {},
        });
      }
      const st = byStudent.get(k);
      if (s.gid && !st.gid) st.gid = s.gid;
      if (s.kind === "objective") {
        st.objSub = s;
      } else {
        st.photoSubs.push(s);
        if (s.needsTeacherCheck) {
          st.flagged = true;
          st.flagNote = s.flagNote || "学生标记待核实";
        }
        for (const it of s.items || []) {
          const prev = st.photoItemStatus[it.questionId];
          if (prev === "pass_first" || prev === "pass_fixed") continue;
          st.photoItemStatus[it.questionId] = it.status;
        }
      }
    }

    const reqPhotoIds = (statsPack.photoQuestions || []).filter((q) => !q.optional).map((q) => q.id);
    const hasObj = (statsPack.objectiveQuestions || []).length > 0;

    const judgeStudent = (st) => {
      if (!st) return "missing";
      const objDone = !hasObj || Boolean(st.objSub);
      const objAllOk = !hasObj || (st.objSub && st.objSub.wrongCount === 0);
      const photoAllPass =
        reqPhotoIds.length === 0 ||
        reqPhotoIds.every((qid) => {
          const v = st.photoItemStatus[qid];
          return v === "pass_first" || v === "pass_fixed";
        });
      const anyPhotoSubmitted = st.photoSubs.length > 0;
      if (!objDone && !anyPhotoSubmitted) return "missing";
      if (objAllOk && photoAllPass) return "passed";
      return "needs_fix";
    };

    const activeRosterGroups =
      filterGid === "all" ? rosterGroups : rosterGroups.filter((rg) => rg.gid === filterGid);

    const rosterNameSet = new Set();
    const passedList = [];
    const needsFixList = [];
    const missingList = [];
    const flaggedList = [];

    for (const rg of activeRosterGroups) {
      for (const m of rg.members || []) {
        const key = normName(m.name);
        rosterNameSet.add(key);
        const st = byStudent.get(key) || byStudent.get(normName(m.rawName));
        const verdict = judgeStudent(st);
        const row = {
          name: m.name,
          groupLabel: rg.label,
          state: verdict,
          flagged: Boolean(st?.flagged),
          flagNote: st?.flagNote || "",
          objSummary: st?.objSub ? `选填 ${st.objSub.correctCount}/${st.objSub.totalCount}` : "",
          photoCount: st ? Object.keys(st.photoItemStatus).length : 0,
        };
        if (row.flagged) flaggedList.push(row);
        if (verdict === "passed") passedList.push(row);
        else if (verdict === "needs_fix") needsFixList.push(row);
        else missingList.push(row);
      }
    }

    // 不在当前勾选班次花名册里的额外提交（防止漏看写错名字的学生）
    const extraStudents = [];
    for (const [key, st] of byStudent.entries()) {
      if (rosterNameSet.has(key)) continue;
      if (filterGid !== "all" && st.gid && st.gid !== filterGid) continue;
      const verdict = judgeStudent(st);
      const row = {
        name: st.name,
        groupLabel: "名单外/未选班",
        state: verdict,
        flagged: Boolean(st.flagged),
        flagNote: st.flagNote || "",
        objSummary: st.objSub ? `选填 ${st.objSub.correctCount}/${st.objSub.totalCount}` : "",
        photoCount: Object.keys(st.photoItemStatus).length,
      };
      if (row.flagged) flaggedList.push(row);
      extraStudents.push(row);
    }

    // 高频错题统计
    const wrongRank = [];
    for (const q of statsPack.objectiveQuestions || []) {
      let wrongCount = 0;
      let total = 0;
      for (const s of statsSubs) {
        if (s.kind !== "objective") continue;
        total += 1;
        if (Array.isArray(s.wrongQuestionIds) && s.wrongQuestionIds.includes(q.id)) wrongCount += 1;
      }
      wrongRank.push({
        id: q.id,
        label: `选填·${q.tag || q.id}`,
        stem: q.stem,
        wrongCount,
        total,
      });
    }
    for (const q of statsPack.photoQuestions || []) {
      let stuckCount = 0;
      let fixedCount = 0;
      let total = 0;
      for (const st of byStudent.values()) {
        const v = st.photoItemStatus[q.id];
        if (!v) continue;
        total += 1;
        if (v === "needs_fix" || v === "blank") stuckCount += 1;
        else if (v === "pass_fixed") fixedCount += 1;
      }
      wrongRank.push({
        id: q.id,
        label: `解答·${q.label}${q.title ? " " + q.title : ""}`,
        stem: q.stem || "",
        wrongCount: stuckCount + fixedCount,
        stuckCount,
        fixedCount,
        total,
      });
    }
    wrongRank.sort((a, b) => (b.stuckCount || b.wrongCount) - (a.stuckCount || a.wrongCount) || b.wrongCount - a.wrongCount);

    return { passedList, needsFixList, missingList, flaggedList, extraStudents, wrongRank };
  }, [statsPack, statsSubs, rosterGroups, filterGid]);

  const toggleFormGroup = (gid) => {
    setForm((prev) => {
      const has = prev.groupIds.includes(gid);
      return { ...prev, groupIds: has ? prev.groupIds.filter((x) => x !== gid) : [...prev.groupIds, gid] };
    });
  };

  const addPhotoQ = () => {
    setForm((prev) => {
      const n = prev.photoQuestions.length + 1;
      return {
        ...prev,
        photoQuestions: [
          ...prev.photoQuestions,
          { id: `p${n}_${Date.now().toString(36).slice(-3)}`, label: `第${n}题`, title: "", stem: "", optional: false, manual: "" },
        ],
      };
    });
  };

  const updatePhotoQ = (idx, patch) => {
    setForm((prev) => ({
      ...prev,
      photoQuestions: prev.photoQuestions.map((q, i) => (i === idx ? { ...q, ...patch } : q)),
    }));
  };

  const removePhotoQ = (idx) => {
    setForm((prev) => ({
      ...prev,
      photoQuestions: prev.photoQuestions.filter((_, i) => i !== idx),
    }));
  };

  return (
    <div>
      {/* 顶部三子模块切换：统一每周作业 + 收编两套旧试跑后台 */}
      <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
        {[
          ["weekly", "📚 每周作业管理"],
          ["quad", "初三二次函数（试跑）"],
          ["daily", "初二每日练（试跑）"],
        ].map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setSection(k)}
            style={{
              background: section === k ? "#e8a030" : "#fff",
              color: section === k ? "#fff" : "#6a5a3a",
              border: "1px solid " + (section === k ? "#e8a030" : "#e0d0b0"),
              borderRadius: 8,
              padding: "7px 12px",
              fontSize: 12,
              fontWeight: section === k ? 700 : 500,
              cursor: "pointer",
              fontFamily: "inherit",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {section === "quad" && (
        <Suspense fallback={<div style={{ padding: 24, textAlign: "center", color: "#8a7a5a" }}>加载初三二次函数后台…</div>}>
          <QuadHwTeacher initialPassword={password} />
        </Suspense>
      )}

      {section === "daily" && (
        <Suspense fallback={<div style={{ padding: 24, textAlign: "center", color: "#8a7a5a" }}>加载初二每日练后台…</div>}>
          <DailyQuizTeacher initialPassword={password} />
        </Suspense>
      )}

      {section === "weekly" && (
        <div>
          {err && (
            <div style={{ background: "#fde8e8", border: "1px solid #f0a0a0", borderRadius: 10, padding: "10px 14px", color: "#a03030", fontSize: 13, marginBottom: 12 }}>
              ⚠ {err}
            </div>
          )}
          {notice && (
            <div style={{ background: "#e8f5e8", border: "1px solid #94cc94", borderRadius: 10, padding: "10px 14px", color: "#226b34", fontSize: 13, marginBottom: 12 }}>
              ✓ {notice}
            </div>
          )}

          {/* ── 列表视图 ── */}
          {mode === "list" && (
            <div>
              <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => {
                    setForm(emptyForm());
                    setJsonBoxOpen(false);
                    setErr("");
                    setNotice("");
                    setMode("editor");
                  }}
                  style={{ background: "#2a2218", color: "#f0e8d0", border: "none", borderRadius: 8, padding: "9px 14px", fontSize: 13, fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}
                >
                  + 发布新作业
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setForm(emptyForm());
                    setJsonText("");
                    setJsonBoxOpen(true);
                    setErr("");
                    setNotice("");
                    setMode("editor");
                  }}
                  style={{ background: "#fff", color: "#4a3a20", border: "1px solid #d8c8a0", borderRadius: 8, padding: "9px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
                >
                  📋 粘贴 JSON 快速导入
                </button>
                <button
                  type="button"
                  onClick={loadPacks}
                  style={{ background: "transparent", color: "#8a7a5a", border: "1px solid #e0d0b0", borderRadius: 8, padding: "9px 12px", fontSize: 12.5, cursor: "pointer", fontFamily: "inherit" }}
                >
                  刷新
                </button>
              </div>

              {/* 分班专属作业入口链接快捷复制（家长点开只看本班，不串年级） */}
              {groups.length > 0 && (
                <div style={{ background: "#fdf6e4", border: "1px solid #e8c870", borderRadius: 10, padding: "8px 12px", marginBottom: 12, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 12, color: "#7a5a20", fontWeight: 600 }}>📋 发群专属作业链接（自动锁班次）：</span>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {groups.map((g) => {
                      const label = [g.grade, g.name].filter(Boolean).join(" ");
                      const url = `${window.location.origin}/?page=hw&gid=${encodeURIComponent(g.gid)}`;
                      const k = `gid_${g.gid}`;
                      return (
                        <button
                          key={g.gid}
                          type="button"
                          onClick={() => copyExclusiveLink(k, url, label)}
                          style={{
                            background: copiedKey === k ? "#226b34" : "#fff",
                            color: copiedKey === k ? "#fff" : "#5a4218",
                            border: "1px solid " + (copiedKey === k ? "#226b34" : "#d8c088"),
                            borderRadius: 14,
                            padding: "3px 10px",
                            fontSize: 11.5,
                            fontWeight: 600,
                            cursor: "pointer",
                            fontFamily: "inherit",
                          }}
                        >
                          {copiedKey === k ? "✓ 已复制" : label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {loading ? (
                <div style={{ textAlign: "center", padding: 30, color: "#8a7a5a" }}>加载中…</div>
              ) : packs.length === 0 ? (
                <div style={{ textAlign: "center", padding: "36px 20px", background: "#faf6ee", border: "1px dashed #c8b898", borderRadius: 14, color: "#7a6a4a" }}>
                  <div style={{ fontSize: 14.5, fontWeight: 600, marginBottom: 6 }}>还没有发布每周作业</div>
                  <div style={{ fontSize: 12.5, color: "#9a8a6a", lineHeight: 1.7 }}>
                    点上方「+ 发布新作业」或「粘贴 JSON 快速导入」，勾选适用班次即可秒上线。
                  </div>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {packs.map((p) => (
                    <div key={p.id} style={{ background: "#fff", border: "1px solid #e0d0b0", borderRadius: 12, padding: "14px 16px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, marginBottom: 8 }}>
                        <div>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            <span style={{ fontSize: 15, fontWeight: 700, color: "#2a2218" }}>{p.title}</span>
                            {p.status === "archived" && (
                              <span style={{ background: "#eee", color: "#666", fontSize: 11, padding: "1px 7px", borderRadius: 8 }}>已下架</span>
                            )}
                          </div>
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                            {(p.groupLabels || []).length > 0 ? (
                              p.groupLabels.map((gl) => (
                                <span key={gl} style={{ background: "#f5ebd6", color: "#7a5a20", fontSize: 11, padding: "2px 8px", borderRadius: 8 }}>
                                  {gl}
                                </span>
                              ))
                            ) : (
                              <span style={{ background: "#f0f0f0", color: "#666", fontSize: 11, padding: "2px 8px", borderRadius: 8 }}>全部班次可见</span>
                            )}
                            {p.objectiveCount > 0 && <span style={{ fontSize: 11, color: "#285a94" }}>选填 {p.objectiveCount} 题</span>}
                            {p.photoCount > 0 && <span style={{ fontSize: 11, color: "#5e3898" }}>拍照解答 {p.photoCount} 题</span>}
                            {p.dueDate && <span style={{ fontSize: 11, color: "#9a8a6a" }}>建议 {p.dueDate}</span>}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          onClick={() => openStats(p.id)}
                          style={{ background: "#2a2218", color: "#f0e8d0", border: "none", borderRadius: 7, padding: "6px 12px", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
                        >
                          查看完成与未交 →
                        </button>
                        <button
                          type="button"
                          onClick={() => copyExclusiveLink(`pack_${p.id}`, buildPackLink(p), p.title)}
                          style={{
                            background: copiedKey === `pack_${p.id}` ? "#226b34" : "#fdf6e4",
                            color: copiedKey === `pack_${p.id}` ? "#fff" : "#7a5a20",
                            border: "1px solid " + (copiedKey === `pack_${p.id}` ? "#226b34" : "#e8c870"),
                            borderRadius: 7,
                            padding: "6px 11px",
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: "pointer",
                            fontFamily: "inherit",
                          }}
                        >
                          {copiedKey === `pack_${p.id}` ? "✓ 已复制链接" : "📋 复制直达链接"}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditPack(p.id)}
                          style={{ background: "#faf6ee", color: "#4a3a20", border: "1px solid #d8c8a0", borderRadius: 7, padding: "6px 11px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleStatus(p)}
                          style={{ background: "#fff", color: "#6a5a3a", border: "1px solid #e0d0b0", borderRadius: 7, padding: "6px 11px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                        >
                          {p.status === "archived" ? "重新发布" : "下架"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePack(p)}
                          style={{ background: "#fde8e8", color: "#b03030", border: "none", borderRadius: 7, padding: "6px 10px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                        >
                          删除
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ── 新建 / 编辑作业视图 ── */}
          {mode === "editor" && (
            <div style={{ background: "#fff", border: "1px solid #e0d0b0", borderRadius: 14, padding: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                <div style={{ fontSize: 16, fontWeight: 700, color: "#2a2218" }}>{form.id ? "编辑作业" : "发布新作业"}</div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => setJsonBoxOpen((v) => !v)}
                    style={{ background: "#fdf6e4", border: "1px solid #e8c870", color: "#7a5a20", borderRadius: 7, padding: "5px 10px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    {jsonBoxOpen ? "收起 JSON 导入" : "📋 JSON 导入"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode("list")}
                    style={{ background: "transparent", border: "1px solid #d8c8a0", color: "#6a5a3a", borderRadius: 7, padding: "5px 10px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    返回列表
                  </button>
                </div>
              </div>

              {jsonBoxOpen && (
                <div style={{ background: "#faf6ee", border: "1px solid #e0d0b0", borderRadius: 10, padding: 12, marginBottom: 14 }}>
                  <div style={{ fontSize: 12, color: "#6a5a3a", marginBottom: 6 }}>
                    把出题时生成的 JSON 导入包粘贴到这里，点「解析填入表单」即可自动填好所有题目与批改手册：
                  </div>
                  <textarea
                    rows={8}
                    value={jsonText}
                    onChange={(e) => setJsonText(e.target.value)}
                    placeholder="粘贴 JSON 内容…"
                    style={{ width: "100%", fontFamily: "monospace", fontSize: 12, padding: 10, borderRadius: 8, border: "1px solid #d8c8a0", background: "#fff", marginBottom: 8 }}
                  />
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      type="button"
                      onClick={handleApplyJson}
                      style={{ background: "#2a2218", color: "#f0e8d0", border: "none", borderRadius: 7, padding: "6px 14px", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
                    >
                      解析填入表单
                    </button>
                    <button
                      type="button"
                      onClick={() => setJsonText(SAMPLE_JSON)}
                      style={{ background: "#fff", color: "#6a5a3a", border: "1px solid #d8c8a0", borderRadius: 7, padding: "6px 12px", fontSize: 12, cursor: "pointer" }}
                    >
                      填入示例模板
                    </button>
                  </div>
                </div>
              )}

              {/* 基本信息 */}
              <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 16 }}>
                <div>
                  <div style={{ fontSize: 12, color: "#6a5a3a", marginBottom: 4 }}>作业标题（必填）</div>
                  <input
                    value={form.title}
                    onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                    placeholder="例如：第12周 · 一元一次方程应用题巩固"
                    style={{ width: "100%", padding: "9px 12px", borderRadius: 8, border: "1px solid #d8c8a0", fontSize: 14, fontFamily: "inherit" }}
                  />
                </div>
                <div>
                  <div style={{ fontSize: 12, color: "#6a5a3a", marginBottom: 4 }}>简短说明（可选）</div>
                  <input
                    value={form.subtitle}
                    onChange={(e) => setForm((p) => ({ ...p, subtitle: e.target.value }))}
                    placeholder="例如：必做 2 题 + 选做 1 题，预计 20 分钟"
                    style={{ width: "100%", padding: "9px 12px", borderRadius: 8, border: "1px solid #d8c8a0", fontSize: 13.5, fontFamily: "inherit" }}
                  />
                </div>

                {/* 多选适用班次 */}
                <div>
                  <div style={{ fontSize: 12, color: "#6a5a3a", marginBottom: 6 }}>
                    适用班次（可多选合班，如同时勾初一两个班；不勾则所有班次可见）
                  </div>
                  {groups.length === 0 ? (
                    <div style={{ fontSize: 12, color: "#9a8a6a", background: "#faf6ee", padding: "8px 10px", borderRadius: 8 }}>
                      请先在「学生名单」页签里建好班次，建好后这里就能直接勾选并自动核对未交名单。
                    </div>
                  ) : (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {groups.map((g) => {
                        const checked = form.groupIds.includes(g.gid);
                        return (
                          <button
                            key={g.gid}
                            type="button"
                            onClick={() => toggleFormGroup(g.gid)}
                            style={{
                              background: checked ? "#2a2218" : "#faf6ee",
                              color: checked ? "#f0e8d0" : "#4a3a20",
                              border: "1px solid " + (checked ? "#2a2218" : "#d8c8a0"),
                              borderRadius: 16,
                              padding: "5px 12px",
                              fontSize: 12.5,
                              cursor: "pointer",
                              fontFamily: "inherit",
                            }}
                          >
                            {checked ? "✓ " : ""}
                            {[g.grade, g.name].filter(Boolean).join(" ")}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <div>
                    <div style={{ fontSize: 12, color: "#6a5a3a", marginBottom: 4 }}>预计用时（分钟）</div>
                    <input
                      type="number"
                      value={form.estMinutes}
                      onChange={(e) => setForm((p) => ({ ...p, estMinutes: Number(e.target.value) || 0 }))}
                      style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #d8c8a0", fontSize: 13.5 }}
                    />
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: "#6a5a3a", marginBottom: 4 }}>建议完成时间（选填，不锁补交）</div>
                    <input
                      value={form.dueDate}
                      onChange={(e) => setForm((p) => ({ ...p, dueDate: e.target.value }))}
                      placeholder="例如：本周五晚"
                      style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #d8c8a0", fontSize: 13.5, fontFamily: "inherit" }}
                    />
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: 12, color: "#6a5a3a", marginBottom: 4 }}>原题打印提示（显示在学生页顶部）</div>
                  <input
                    value={form.attachmentNote}
                    onChange={(e) => setForm((p) => ({ ...p, attachmentNote: e.target.value }))}
                    style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #d8c8a0", fontSize: 13, fontFamily: "inherit" }}
                  />
                </div>
              </div>

              {/* 线上选填摘要提示 */}
              {form.objectiveQuestions.length > 0 && (
                <div style={{ background: "#eef5fc", border: "1px solid #b8d4f0", borderRadius: 10, padding: "10px 12px", marginBottom: 14, fontSize: 12.5, color: "#285a94", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span>已导入线上选填题 {form.objectiveQuestions.length} 道（支持通过 JSON 编辑明细）</span>
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, objectiveQuestions: [] }))}
                    style={{ background: "transparent", border: "none", color: "#b03030", fontSize: 12, cursor: "pointer" }}
                  >
                    清空选填
                  </button>
                </div>
              )}

              {/* 拍照解答题编辑区 */}
              <div style={{ marginBottom: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: "#2a2218" }}>
                    纸笔拍照解答题（共 {form.photoQuestions.length} 题）
                  </div>
                  <button
                    type="button"
                    onClick={addPhotoQ}
                    style={{ background: "#faf6ee", border: "1px solid #d8c8a0", color: "#4a3a20", borderRadius: 7, padding: "5px 10px", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    + 加一道解答题
                  </button>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {form.photoQuestions.map((q, idx) => (
                    <div key={q.id || idx} style={{ background: "#faf6ee", border: "1px solid #e0d0b0", borderRadius: 10, padding: 12 }}>
                      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
                        <input
                          value={q.label}
                          onChange={(e) => updatePhotoQ(idx, { label: e.target.value })}
                          placeholder="题号，如 第1题"
                          style={{ width: 96, padding: "6px 8px", borderRadius: 6, border: "1px solid #d8c8a0", fontSize: 13 }}
                        />
                        <input
                          value={q.title}
                          onChange={(e) => updatePhotoQ(idx, { title: e.target.value })}
                          placeholder="简短考点名（如 行程问题）"
                          style={{ flex: 1, minWidth: 120, padding: "6px 8px", borderRadius: 6, border: "1px solid #d8c8a0", fontSize: 13 }}
                        />
                        <label style={{ fontSize: 12, color: "#6a5a3a", display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={Boolean(q.optional)}
                            onChange={(e) => updatePhotoQ(idx, { optional: e.target.checked })}
                          />
                          选做拔高
                        </label>
                        <button
                          type="button"
                          onClick={() => removePhotoQ(idx)}
                          style={{ background: "#fde8e8", color: "#b03030", border: "none", borderRadius: 6, padding: "4px 8px", fontSize: 11.5, cursor: "pointer" }}
                        >
                          删
                        </button>
                      </div>
                      <input
                        value={q.stem}
                        onChange={(e) => updatePhotoQ(idx, { stem: e.target.value })}
                        placeholder="可选：简短题干（方便没打印机的学生看题）"
                        style={{ width: "100%", padding: "6px 8px", borderRadius: 6, border: "1px solid #d8c8a0", fontSize: 12.5, marginBottom: 8 }}
                      />
                      <textarea
                        rows={3}
                        value={q.manual}
                        onChange={(e) => updatePhotoQ(idx, { manual: e.target.value })}
                        placeholder="必填：参考答案、关键步骤、常见易错点（仅供 AI 批改核对，不会原样发给学生）"
                        style={{ width: "100%", padding: "8px", borderRadius: 6, border: "1px solid #d8c8a0", fontSize: 12.5, fontFamily: "inherit" }}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={handleSavePack}
                disabled={saving}
                style={{ width: "100%", background: "#2a2218", color: "#f0e8d0", border: "none", borderRadius: 10, padding: "13px", fontSize: 15, fontWeight: 700, cursor: saving ? "default" : "pointer", opacity: saving ? 0.6 : 1, fontFamily: "inherit" }}
              >
                {saving ? "保存发布中…" : "保存并发布上线"}
              </button>
            </div>
          )}

          {/* ── 单期完成统计与花名册未交核对视图 ── */}
          {mode === "stats" && (
            <div>
              <button
                type="button"
                onClick={() => {
                  setMode("list");
                  setStatsPack(null);
                }}
                style={{ background: "transparent", border: "1px solid #d8c8a0", color: "#6a5a3a", borderRadius: 8, padding: "6px 12px", fontSize: 12.5, cursor: "pointer", marginBottom: 12, fontFamily: "inherit" }}
              >
                ‹ 返回作业列表
              </button>

              {loading && <div style={{ textAlign: "center", padding: 30, color: "#8a7a5a" }}>加载统计数据…</div>}

              {statsPack && statsComputed && (
                <div>
                  <div style={{ background: "#fff", border: "1px solid #e0d0b0", borderRadius: 12, padding: "14px 16px", marginBottom: 12 }}>
                    <div style={{ fontSize: 16, fontWeight: 700, color: "#2a2218", marginBottom: 8 }}>{statsPack.title}</div>

                    {/* 合班筛选条 */}
                    {rosterGroups.length > 1 && (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                        <button
                          type="button"
                          onClick={() => setFilterGid("all")}
                          style={{ background: filterGid === "all" ? "#2a2218" : "#faf6ee", color: filterGid === "all" ? "#f0e8d0" : "#6a5a3a", border: "1px solid #d8c8a0", borderRadius: 14, padding: "4px 10px", fontSize: 12, cursor: "pointer" }}
                        >
                          全部合班
                        </button>
                        {rosterGroups.map((rg) => (
                          <button
                            key={rg.gid}
                            type="button"
                            onClick={() => setFilterGid(rg.gid)}
                            style={{ background: filterGid === rg.gid ? "#2a2218" : "#faf6ee", color: filterGid === rg.gid ? "#f0e8d0" : "#6a5a3a", border: "1px solid #d8c8a0", borderRadius: 14, padding: "4px 10px", fontSize: 12, cursor: "pointer" }}
                          >
                            {rg.label}（{rg.members.length}人）
                          </button>
                        ))}
                      </div>
                    )}

                    {/* 四格关键数字 */}
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 6 }}>
                      {[
                        ["已全过", statsComputed.passedList.length, "#226b34", "#e6f5ea"],
                        ["待订正", statsComputed.needsFixList.length, "#a83818", "#fdeee8"],
                        ["未提交", statsComputed.missingList.length, "#6a5a3a", "#f4efe4"],
                        ["待核实🚩", statsComputed.flaggedList.length, "#b03030", "#fde8e8"],
                      ].map(([label, val, color, bg]) => (
                        <div key={label} style={{ background: bg, borderRadius: 9, padding: "8px 6px", textAlign: "center" }}>
                          <div style={{ fontSize: 18, fontWeight: 800, color }}>{val}</div>
                          <div style={{ fontSize: 11, color }}>{label}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* 子切换：花名册对照 / 高频错题 / 全部提交记录 */}
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, marginBottom: 12 }}>
                    {[
                      ["roster", "花名册未交核对"],
                      ["wrongs", "高频错题排行"],
                      ["subs", `提交记录 (${statsSubs.length})`],
                    ].map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setStatsTab(k)}
                        style={{ background: statsTab === k ? "#2a2218" : "#fff", color: statsTab === k ? "#f0e8d0" : "#6a5a3a", border: "1px solid #e0d0b0", borderRadius: 8, padding: "8px 4px", fontSize: 12, fontWeight: statsTab === k ? 700 : 500, cursor: "pointer", fontFamily: "inherit" }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {/* 视图 A：花名册三栏核对 */}
                  {statsTab === "roster" && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      {statsComputed.flaggedList.length > 0 && (
                        <div style={{ background: "#fde8e8", border: "1px solid #f0a0a0", borderRadius: 12, padding: 12 }}>
                          <div style={{ fontSize: 13, fontWeight: 700, color: "#a02020", marginBottom: 6 }}>
                            🚩 学生标记「请彭老师核实」（{statsComputed.flaggedList.length} 人）
                          </div>
                          {statsComputed.flaggedList.map((r, i) => (
                            <div key={i} style={{ fontSize: 12.5, color: "#7a2020", marginBottom: 3 }}>
                              {r.name}（{r.groupLabel}）：{r.flagNote}
                            </div>
                          ))}
                        </div>
                      )}

                      {rosterGroups.length === 0 && (
                        <div style={{ background: "#faf6ee", border: "1px dashed #c8b898", borderRadius: 10, padding: 12, fontSize: 12.5, color: "#7a6a4a" }}>
                          本期作业未绑定班次（或班次里还没导入学生名单），因此暂无法自动列出未交名单；下方「名单外提交」仍会显示所有已交学生。
                        </div>
                      )}

                      <div style={{ background: "#fff", border: "1px solid #e0d0b0", borderRadius: 12, padding: 12 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: "#6a5a3a", marginBottom: 8 }}>
                          未提交（{statsComputed.missingList.length} 人）
                        </div>
                        {statsComputed.missingList.length === 0 ? (
                          <div style={{ fontSize: 12.5, color: "#226b34" }}>✓ 名单内全部学生均已提交</div>
                        ) : (
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            {statsComputed.missingList.map((r, i) => (
                              <span key={i} style={{ background: "#f4efe4", color: "#5a4a30", borderRadius: 8, padding: "4px 9px", fontSize: 12.5 }}>
                                {r.name}
                                {rosterGroups.length > 1 ? `(${r.groupLabel})` : ""}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div style={{ background: "#fff", border: "1px solid #e0d0b0", borderRadius: 12, padding: 12 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: "#a83818", marginBottom: 8 }}>
                          有错待订正 / 未全部过关（{statsComputed.needsFixList.length} 人）
                        </div>
                        {statsComputed.needsFixList.length === 0 ? (
                          <div style={{ fontSize: 12.5, color: "#9a8a6a" }}>暂无</div>
                        ) : (
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            {statsComputed.needsFixList.map((r, i) => (
                              <span key={i} style={{ background: "#fdeee8", color: "#a83818", borderRadius: 8, padding: "4px 9px", fontSize: 12.5 }}>
                                {r.name}
                                {r.objSummary ? ` · ${r.objSummary}` : ""}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div style={{ background: "#fff", border: "1px solid #e0d0b0", borderRadius: 12, padding: 12 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: "#226b34", marginBottom: 8 }}>
                          已全过（{statsComputed.passedList.length} 人）
                        </div>
                        {statsComputed.passedList.length === 0 ? (
                          <div style={{ fontSize: 12.5, color: "#9a8a6a" }}>暂无</div>
                        ) : (
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            {statsComputed.passedList.map((r, i) => (
                              <span key={i} style={{ background: "#e6f5ea", color: "#226b34", borderRadius: 8, padding: "4px 9px", fontSize: 12.5 }}>
                                {r.name}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {statsComputed.extraStudents.length > 0 && (
                        <div style={{ background: "#fff", border: "1px solid #e0d0b0", borderRadius: 12, padding: 12 }}>
                          <div style={{ fontSize: 13, fontWeight: 700, color: "#7a5a20", marginBottom: 8 }}>
                            花名册外提交（{statsComputed.extraStudents.length} 人，请核对是否写错姓名）
                          </div>
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            {statsComputed.extraStudents.map((r, i) => (
                              <span key={i} style={{ background: "#fdf3dc", color: "#7a5a20", borderRadius: 8, padding: "4px 9px", fontSize: 12.5 }}>
                                {r.name}（{r.state === "passed" ? "已全过" : "待订正"}）
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* 视图 B：高频错题排行 */}
                  {statsTab === "wrongs" && (
                    <Suspense fallback={null}>
                      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        {statsComputed.wrongRank.map((w) => (
                          <div key={w.id} style={{ background: "#fff", border: "1px solid #e0d0b0", borderRadius: 10, padding: "12px 14px" }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                              <span style={{ fontSize: 13.5, fontWeight: 700, color: "#2a2218" }}>{w.label}</span>
                              <span style={{ fontSize: 12, color: w.wrongCount > 0 ? "#b03030" : "#226b34", fontWeight: 600 }}>
                                {w.stuckCount !== undefined
                                  ? `仍卡壳 ${w.stuckCount} 人 / 曾出错改对 ${w.fixedCount} 人（共交 ${w.total} 人）`
                                  : `答错 ${w.wrongCount} / ${w.total} 人`}
                              </span>
                            </div>
                            {w.stem && (
                              <div style={{ fontSize: 12.5, color: "#6a5a3a", marginTop: 6, lineHeight: 1.75, wordBreak: "break-word" }}>
                                <MathText>{w.stem}</MathText>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </Suspense>
                  )}

                  {/* 视图 C：提交记录明细 */}
                  {statsTab === "subs" && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {statsSubs.length === 0 ? (
                        <div style={{ textAlign: "center", padding: 30, color: "#8a7a5a", background: "#faf6ee", borderRadius: 12 }}>暂无提交记录</div>
                      ) : (
                        statsSubs.map((s) => (
                          <div key={s.id} style={{ background: "#fff", border: "1px solid " + (s.needsTeacherCheck ? "#e88888" : "#e0d0b0"), borderRadius: 12, overflow: "hidden" }}>
                            <div
                              onClick={() => openSubDetail(s.id)}
                              style={{ padding: "12px 14px", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}
                            >
                              <div>
                                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                  <span style={{ fontWeight: 700, fontSize: 14, color: "#2a2218" }}>{s.studentName}</span>
                                  <span style={{ background: s.kind === "objective" ? "#e8f2fc" : "#f3ecfc", color: s.kind === "objective" ? "#285a94" : "#5e3898", fontSize: 11, padding: "1px 7px", borderRadius: 8 }}>
                                    {s.kind === "objective" ? `选填 ${s.correctCount}/${s.totalCount}` : "拍照解答"}
                                  </span>
                                  {s.needsTeacherCheck && (
                                    <span style={{ background: "#fde8e8", color: "#b03030", fontSize: 11, padding: "1px 7px", borderRadius: 8, fontWeight: 700 }}>
                                      🚩 待核实
                                    </span>
                                  )}
                                  {s.revealedAnswer && (
                                    <span style={{ background: "#fdf3dc", color: "#8a6a20", fontSize: 11, padding: "1px 7px", borderRadius: 8 }}>
                                      已看标答
                                    </span>
                                  )}
                                </div>
                                <div style={{ fontSize: 11.5, color: "#9a8a6a", marginTop: 3 }}>
                                  {fmtTime(s.updatedAt || s.createdAt)}
                                  {s.items?.length > 0 && ` · ${s.items.map((it) => `${it.label}:${it.errorTag || it.status}`).join("；")}`}
                                </div>
                              </div>
                              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteSub(s.id);
                                  }}
                                  style={{ background: "#fde8e8", color: "#b03030", border: "none", borderRadius: 6, padding: "4px 8px", fontSize: 11, cursor: "pointer" }}
                                >
                                  删
                                </button>
                                <span style={{ color: "#b8a888" }}>{selectedSubId === s.id ? "▲" : "▼"}</span>
                              </div>
                            </div>

                            {selectedSubId === s.id && (
                              <div style={{ borderTop: "1px solid #f0e6d2", background: "#fffdf8", padding: 14 }}>
                                {loadingDetail && <div style={{ color: "#8a7a5a", fontSize: 12.5 }}>加载详情中…</div>}
                                {subDetail && subDetail.kind === "objective" && (
                                  <Suspense fallback={null}>
                                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                                      {(subDetail.details || []).map((d, idx) => (
                                        <div key={idx} style={{ fontSize: 12.5, color: d.correct ? "#226b34" : "#b03030", lineHeight: 1.7 }}>
                                          第 {idx + 1} 题：{d.correct ? "✓" : "✗"} 作答 {d.userAnswer || "(空)"}（标答 <MathText>{d.correctAnswer}</MathText>）
                                        </div>
                                      ))}
                                    </div>
                                  </Suspense>
                                )}
                                {subDetail && subDetail.kind === "photo" && (
                                  <div>
                                    {Array.isArray(subDetail.initialImages) && subDetail.initialImages.length > 0 && (
                                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
                                        {subDetail.initialImages.map((src, idx) => (
                                          <img
                                            key={idx}
                                            src={src}
                                            alt={`作业图${idx + 1}`}
                                            onClick={() =>
                                              setViewer({
                                                items: subDetail.initialImages.map((url, k) => ({ dataUrl: url, label: `${subDetail.studentName} · 第${k + 1}张` })),
                                                index: idx,
                                                title: `${subDetail.studentName} 的作业照片`,
                                              })
                                            }
                                            style={{ width: 96, height: 96, objectFit: "cover", borderRadius: 8, border: "1px solid #d8c8a0", cursor: "zoom-in" }}
                                          />
                                        ))}
                                      </div>
                                    )}
                                    <Suspense fallback={null}>
                                      {(subDetail.messages || []).map((m, idx) => (
                                        <div key={idx} style={{ background: m.role === "user" ? "#f5ebd6" : "#faf6ee", borderRadius: 8, padding: "8px 10px", marginBottom: 6, fontSize: 12.5, lineHeight: 1.7 }}>
                                          <div style={{ fontSize: 11, color: "#8a7a5a", fontWeight: 600 }}>{m.role === "user" ? "学生" : "AI 批改"}</div>
                                          {m.image && (
                                            <img
                                              src={m.image}
                                              alt="订正图"
                                              onClick={() => setViewer({ items: [{ dataUrl: m.image, label: "订正照片" }], index: 0, title: "订正照片" })}
                                              style={{ maxHeight: 120, borderRadius: 6, margin: "4px 0", cursor: "zoom-in", display: "block" }}
                                            />
                                          )}
                                          <MathBlock>{m.text}</MathBlock>
                                        </div>
                                      ))}
                                    </Suspense>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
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
