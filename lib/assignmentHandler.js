// 统一「课后作业」体系后端处理器（挂在 /api/tutor?scope=ahw 下，不额外占用 Vercel 云函数名额）
//
// 核心能力：
//   1. 作业包数据化存储于 Redis，支持教师后台免改代码发布、JSON 一键导入、编辑、归档与删除
//   2. 直接复用 ExamRoster 的班次分组，每份作业可勾选 1 个或多个班次（如初一两班合并、初二两班分轨）
//   3. 每份作业支持「线上选填（零 AI 成本，复用 dailyQuizData 严格判分）」与「纸笔拍照解答（AI 对照参考手册按方式 A 批改 + 订正复查 + 追问 + 标给彭老师核实）」自由搭配
//   4. 教师后台自动对照花名册分出「已全过 / 待订正 / 未提交」，并汇总高频错题与待核实红标

import { guardTeacher } from "./auth.js";
import { chatText } from "./ai.js";
import { checkRateLimit } from "./ratelimit.js";
import { K, redisCmd, redisPipe, getJSON, getHash, newId } from "./store.js";
import { gradeDaySubmission } from "./dailyQuizData.js";

const MAX_FOLLOW_UPS = 8;
const MAX_REVISION_PHOTOS = 4;
const MAX_QUESTIONS_PER_SUB = 10;
const MAX_INITIAL_PHOTOS = 3;
const MAX_SINGLE_IMG_CHARS = 1_600_000;
const SUB_TTL_SEC = 180 * 24 * 3600; // 提交记录保留 180 天

function normName(name) {
  return String(name || "")
    .trim()
    .replace(/\s+/g, "")
    .slice(0, 20);
}

function normalizeDataUrl(raw, fallbackMediaType = "image/jpeg") {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_SINGLE_IMG_CHARS) return null;
  const m = trimmed.match(/^data:([^;]+);base64,(.*)$/);
  const mediaType = m ? m[1] : fallbackMediaType;
  const base64 = m ? m[2] : trimmed;
  if (!base64) return null;
  return `data:${mediaType};base64,${base64}`;
}

function normalizeVerdictWord(v) {
  const s = String(v || "").replace(/\*\*/g, "").trim();
  if (!s) return "";
  if (s.includes("部分")) return "partial";
  if (s.includes("未动笔") || s.includes("未拍") || s.includes("空白")) return "blank";
  if (s.includes("正确") || s.includes("全对") || s.includes("通过")) return "correct";
  if (s.includes("错")) return "wrong";
  return "";
}

function computeItemStatus(item) {
  if (item.initialVerdict === "correct") return "pass_first";
  if (item.latestVerdict === "correct") return "pass_fixed";
  if (item.latestVerdict === "blank") return "blank";
  return "needs_fix";
}

function computeOverallPhotoStatus(items) {
  if (!Array.isArray(items) || items.length === 0) return "needs_fix";
  const st = items.map((it) => computeItemStatus(it));
  if (st.every((s) => s === "pass_first")) return "pass_first";
  if (st.every((s) => s === "pass_first" || s === "pass_fixed")) return "pass_fixed";
  if (st.every((s) => s === "blank")) return "blank";
  return "needs_fix";
}

// ── 班次花名册读取（复用 ExamRoster 的 Redis key）──
async function readAllGroups() {
  const gids = (await redisCmd(["ZREVRANGE", K.groupIdx(), "0", "199"]).catch(() => [])) || [];
  if (gids.length === 0) return [];
  const raws = await redisPipe(gids.map((gid) => ["GET", K.group(gid)]));
  const out = [];
  raws.forEach((raw) => {
    if (!raw) return;
    try {
      const g = JSON.parse(raw);
      out.push({
        gid: g.gid,
        name: g.name || "",
        grade: g.grade || "",
        school: g.school || "",
        term: g.term || "",
      });
    } catch (_) {}
  });
  return out;
}

async function readGroupMemberNames(gid) {
  const sids = (await redisCmd(["SMEMBERS", K.groupMembers(gid)]).catch(() => [])) || [];
  if (sids.length === 0) return [];
  const sums = await getHash(K.studentSum(), sids);
  const out = [];
  sids.forEach((sid) => {
    const s = sums[sid];
    if (!s) return;
    out.push({
      sid,
      name: s.displayName || s.name || "",
      rawName: s.name || "",
    });
  });
  out.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  return out;
}

// ── 作业包校验与归一化 ──
function sanitizePackInput(input, existingPack = null) {
  const title = String(input?.title || "").trim().slice(0, 80);
  if (!title) throw new Error("请填写作业标题");

  const subtitle = String(input?.subtitle || "").trim().slice(0, 140);
  const dueDate = String(input?.dueDate || "").trim().slice(0, 30);
  const estMinutes = Math.max(0, Math.min(180, Number(input?.estMinutes) || 0));
  const attachmentNote = String(input?.attachmentNote || "").trim().slice(0, 240);
  const attachmentUrl = String(input?.attachmentUrl || "").trim().slice(0, 400);
  const status = input?.status === "archived" ? "archived" : "published";

  const groupIds = Array.isArray(input?.groupIds)
    ? Array.from(new Set(input.groupIds.map((g) => String(g || "").trim()).filter(Boolean)))
    : [];

  // 线上选填题
  const rawObj = Array.isArray(input?.objectiveQuestions) ? input.objectiveQuestions : [];
  const objectiveQuestions = rawObj.slice(0, 30).map((q, idx) => {
    const id = String(q?.id || `o${idx + 1}`).trim().replace(/[^a-zA-Z0-9_-]/g, "") || `o${idx + 1}`;
    const type = q?.type === "blank" ? "blank" : "choice";
    const stem = String(q?.stem || "").trim();
    if (!stem) throw new Error(`选填第 ${idx + 1} 题缺少题干`);
    const tag = String(q?.tag || "").trim().slice(0, 24);
    const optional = Boolean(q?.optional);
    const explanation = String(q?.explanation || "").trim();

    if (type === "choice") {
      const options = Array.isArray(q?.options)
        ? q.options
            .map((o, oi) => ({
              key: String(o?.key || String.fromCharCode(65 + oi)).trim().toUpperCase(),
              text: String(o?.text || "").trim(),
            }))
            .filter((o) => o.text)
        : [];
      if (options.length < 2) throw new Error(`选择第 ${idx + 1} 题至少需要 2 个选项`);
      const answer = String(q?.answer || "").trim().toUpperCase();
      if (!answer) throw new Error(`选择第 ${idx + 1} 题缺少标准答案`);
      return { id, type: "choice", optional, tag, stem, options, answer, explanation };
    }

    const blanks = Array.isArray(q?.blanks)
      ? q.blanks.map((b, bi) => {
          const answers = Array.isArray(b?.answers)
            ? b.answers.map((a) => String(a ?? "").trim()).filter(Boolean)
            : b?.answer !== undefined
            ? [String(b.answer).trim()].filter(Boolean)
            : [];
          if (answers.length === 0) throw new Error(`填空第 ${idx + 1} 题第 ${bi + 1} 空缺少答案`);
          return {
            label: String(b?.label || "").trim(),
            placeholder: String(b?.placeholder || "填最简结果").trim(),
            answers,
            canonicalDisplay: String(b?.canonicalDisplay || answers[0]).trim(),
            mode: b?.mode === "radical" ? "radical" : "normal",
          };
        })
      : [];
    if (blanks.length === 0) throw new Error(`填空第 ${idx + 1} 题至少需要 1 个填空位`);
    return { id, type: "blank", optional, tag, stem, blanks, explanation };
  });

  // 纸笔拍照解答题
  const rawPhoto = Array.isArray(input?.photoQuestions) ? input.photoQuestions : [];
  const photoQuestions = rawPhoto.slice(0, 12).map((q, idx) => {
    const id = String(q?.id || `p${idx + 1}`).trim().replace(/[^a-zA-Z0-9_-]/g, "") || `p${idx + 1}`;
    const label = String(q?.label || `第${idx + 1}题`).trim().slice(0, 24);
    const titleStr = String(q?.title || "").trim().slice(0, 60);
    const stem = String(q?.stem || "").trim();
    const optional = Boolean(q?.optional);
    const manual = String(q?.manual || "").trim();
    if (!manual) throw new Error(`解答题「${label}」缺少参考答案/批改手册`);
    return { id, label, title: titleStr, stem, optional, manual };
  });

  if (objectiveQuestions.length === 0 && photoQuestions.length === 0) {
    throw new Error("请至少添加 1 道选填题或 1 道拍照解答题");
  }

  const now = Date.now();
  return {
    id: existingPack?.id || (input?.id && /^[a-zA-Z0-9_-]{4,36}$/.test(String(input.id)) ? String(input.id) : "hw_" + newId()),
    title,
    subtitle,
    groupIds,
    dueDate,
    estMinutes,
    attachmentNote,
    attachmentUrl,
    status,
    objectiveQuestions,
    photoQuestions,
    createdAt: existingPack?.createdAt || now,
    updatedAt: now,
  };
}

function buildPackSummary(pack, groupsMap = {}) {
  const groupLabels = (pack.groupIds || []).map((gid) => {
    const g = groupsMap[gid];
    return g ? [g.grade, g.name].filter(Boolean).join(" ") : gid;
  });
  return {
    id: pack.id,
    title: pack.title,
    subtitle: pack.subtitle || "",
    groupIds: pack.groupIds || [],
    groupLabels,
    dueDate: pack.dueDate || "",
    estMinutes: pack.estMinutes || 0,
    attachmentNote: pack.attachmentNote || "",
    attachmentUrl: pack.attachmentUrl || "",
    status: pack.status || "published",
    objectiveCount: (pack.objectiveQuestions || []).length,
    photoCount: (pack.photoQuestions || []).length,
    createdAt: pack.createdAt,
    updatedAt: pack.updatedAt,
  };
}

function sanitizePackForStudent(pack, groupsMap = {}) {
  return {
    ...buildPackSummary(pack, groupsMap),
    objectiveQuestions: (pack.objectiveQuestions || []).map((q) => ({
      id: q.id,
      type: q.type,
      optional: Boolean(q.optional),
      tag: q.tag || "",
      stem: q.stem,
      options: q.type === "choice" ? q.options : undefined,
      blanks:
        q.type === "blank"
          ? q.blanks.map((b) => ({ label: b.label, placeholder: b.placeholder || "填最简结果" }))
          : undefined,
    })),
    photoQuestions: (pack.photoQuestions || []).map((q) => ({
      id: q.id,
      label: q.label,
      title: q.title || "",
      stem: q.stem || "",
      optional: Boolean(q.optional),
    })),
  };
}

// ── 拍照解答题 AI 批改提示词（沿用彭老师方式 A + 防谄媚铁律 + 过程规范提醒）──
function buildPhotoSystemPrompt(pack, questions) {
  const isMulti = questions.length > 1;
  const headerTitles = questions
    .map((q) => `- [${q.id}] ${q.label}${q.title ? " " + q.title : ""}${q.optional ? "（选做）" : ""}`)
    .join("\n");
  const manualsBlock = questions
    .map(
      (q, i) =>
        `======== 题目 ${i + 1}：[${q.id}] ${q.label}${q.title ? " " + q.title : ""} ========\n` +
        (q.stem ? `【题干】${q.stem}\n` : "") +
        `【参考答案与批改要点】\n${q.manual}`
    )
    .join("\n\n");

  return `你是「信望数理 · 彭老师」的初中数学课后作业 AI 批改与答疑助教。
本次作业主题：「${pack.title}」。学生提交了以下 ${questions.length} 道解答题的手写照片：
${headerTitles}

【彭老师参考手册（仅供你内部核对，绝不要向学生原样泄露整份手册）】
${manualsBlock}

【核心批改与引导原则（严格执行）】
1. 逐题对应、逐行核查中间算式，绝不串题、绝不漏扫：
   - ${isMulti ? "学生一页纸上可能同时写了这几道题，请严格清点本次勾选的每一道题号（包括选择题、填空题和解答题），按题号逐一独立批改，严禁遗漏任何一道已勾选的题目；若选择题/填空题字迹偏小，须仔细辨认所选字母或填空结果，切勿跳过。" : "请仔细看清学生照片里这道题的手写过程，逐行核对。"}
   - **逐行核查中间步骤**：看照片时不能只扫一眼最终答案或结论，必须逐行核对每一行代入、解方程和算术结果（如横纵坐标代反、系数化为 1 写反、口算算错等）。凡是中间行有明显笔误或计算错，即使后面没用上或最终结果凑对了，也必须明确指出！
   - 若某道勾选的题在照片里几乎空白、没动笔、或未拍入画面：判定为「未动笔」，温和提醒先动笔写第 1 步或补拍清晰，绝不直接给答案。
2. 坚持「方式 A（先指错点拨，不吐全套标答）」与过程规范核查：
   - 思路与结果全对、主干步骤完整：判定为「正确」。用平实客观的话说明结果与思路正确；若过程存在跳步、缺少必要依据（如未写自变量范围、漏写「答」、口语简写、漏检验/漏舍根、计算草稿混入正文等），单起一段写「过程规范提醒：」逐条点明，无明显规范瑕疵则不硬凑。
   - 严重跳步/只写得数、有计算或逻辑错误、漏问：判定为「部分正确」或「有错」，明确指出**具体错在哪一步、为什么错**，再给 1 句方向点拨或小问题引导他自己修改，**绝不直接写出整道题的完整规范解答**（除非系统明确发出「输出完整规范解答」指令）。鼓励他改完后补拍订正复查，或直接打字追问。
3. 兼容等价解法，但绝不盲目附和与吹捧（防谄媚铁律）：
   - 等价的建系、变形或不同解法只要推导严谨正确一律判对。
   - 学生追问或反驳时必须重算核实，以数学事实和参考手册为准，**绝不因为学生反驳就心软瞎认错**。
   - **严禁空洞吹捧**：禁止使用「写得很完美」「非常漂亮」「书写漂亮工整」「步骤完整严密」「没有任何漏洞」「解题素养非常高」等客套夸赞词；若书写潦草或过程偏简略，须如实写明。
   - 面对复杂几何图形或模糊涂改字迹：如果某处字母、角度或辅助线看不清，坦诚说明哪处看不清，请学生打字确认、重拍或点「请彭老师核实」，绝不瞎编。
4. 排版与口吻：
   - 所有数学公式、分数、根号、角、坐标、方程组必须用标准 LaTeX 写在 $...$ 或 $$...$$ 里，绝不裸写 \\frac 或 \\times 等符号。
   - 不要输出 ### 井号标题或 --- 分割线，直接用「(1)」「一、」或自然换行分段。
   - 口吻平实、克制、条理清楚，像彭老师面对面批改；${isMulti ? "多题批改时按题号分段写清，每题控制在 100～200 字。" : "单题反馈控制在 140～280 字，手机微信一屏好读。"}`;
}

function buildPhotoStartInstruction(questions) {
  const verdictLines = questions
    .map(
      (q) =>
        `【题判|${q.id}】只能填(正确/部分正确/有错/未动笔)｜用6～18字如实概括对错与过程规范情况`
    )
    .join("\n");

  return `请严格按照以下格式输出（开头必须包含每道勾选题目的一行判定标签，纯文本不要加粗或代码块）：
${verdictLines}

从下一行开始写给学生的批改反馈（不要复述参考手册原文）：
- 若全部正确：先简短肯定做对了，若参考手册里有更巧的思路可顺带点拨 1 句；如有过程规范缺漏则单起一段写「过程规范提醒：」。
- 若有错或部分正确：按题号逐题指出具体错在哪一步、为什么错，并给 1 句方向提示让他自己修改，绝不直接吐完整标准解答。`;
}

function buildPhotoRevisionInstruction(targetQuestions, extraNote) {
  const verdictLines = targetQuestions
    .map(
      (q) =>
        `【题判|${q.id}】只能填(正确/部分正确/有错/未动笔)｜用6～18字如实概括本次订正后的情况`
    )
    .join("\n");

  return `学生补拍了订正后的照片（针对：${targetQuestions.map((q) => q.label).join("、")}）。${extraNote ? `\n学生补充：${extraNote}` : ""}
请在回复最开头输出每道被复查题目的最新判定（纯文本不要加粗）：
${verdictLines}

从下一行开始给出复查反馈：
- 改对了就客观确认通过（若仍有明显规范缺漏可附简短提醒）；
- 还没改对就紧扣他这次新写的步骤，指出仍然卡住的地方并再给一个小提示，仍不直接吐整套标答。`;
}

function buildPhotoRevealInstruction(questions) {
  const titles = questions.map((q) => `${q.label}${q.title ? " " + q.title : ""}`).join("、");
  return `学生已确认点击「查看完整规范解答」（系统将在教师后台标记）。
请针对本次勾选的题目（${titles}），给出清晰严谨的完整规范解答：
1. 每道题先用 1 句话点明核心突破口；
2. 解答过程严格「一步一行」：每个「∵」、每个「∴」、方程变形、求解结果（「解得 ……」）与「答：……」均各自单独起一行；
3. 公式全部用 $...$ 包裹，末尾附 1 句易错提醒。`;
}

function parseVerdictReply(rawText, targetQuestions) {
  const lines = String(rawText || "").replace(/\r\n/g, "\n").split("\n");
  const bodyLines = [];
  const parsedMap = new Map();
  let fallbackVerdict = "";
  let fallbackTag = "";

  for (const line of lines) {
    const t = line.trim();
    const m = t.match(/^【题判\|([^】]+)】\s*[:：]?\s*(.+)$/);
    if (m) {
      const qid = m[1].trim();
      const parts = m[2].split(/[｜|]/);
      const verdict = normalizeVerdictWord(parts[0]) || "partial";
      const errorTag = String(parts[1] || "")
        .replace(/\*\*/g, "")
        .trim()
        .slice(0, 26);
      parsedMap.set(qid, { verdict, errorTag });
      continue;
    }
    const mSingle = t.match(/^【判定】\s*[:：]?\s*(.+)$/);
    if (mSingle && !fallbackVerdict) {
      fallbackVerdict = normalizeVerdictWord(mSingle[1]);
      continue;
    }
    const mTag = t.match(/^【错因】\s*[:：]?\s*(.+)$/);
    if (mTag && !fallbackTag) {
      fallbackTag = mTag[1].replace(/\*\*/g, "").trim().slice(0, 26);
      continue;
    }
    bodyLines.push(line);
  }

  const reply = bodyLines.join("\n").trim() || String(rawText || "").trim();
  const results = {};
  for (const q of targetQuestions) {
    const hit = parsedMap.get(q.id);
    const verdict = (hit && hit.verdict) || (targetQuestions.length === 1 && fallbackVerdict) || "partial";
    const errorTag =
      (hit && hit.errorTag) ||
      (targetQuestions.length === 1 && fallbackTag) ||
      (verdict === "correct" ? "思路与结果正确" : verdict === "blank" ? "未动笔" : "待订正");
    results[q.id] = { verdict, errorTag };
  }
  return { results, reply };
}

function buildPhotoModelMessages(pack, session, questions, extraUserContent) {
  const titles = questions.map((q) => `${q.label}${q.title ? " " + q.title : ""}`).join("、");
  const initialContent = [];
  for (const imgUrl of session.initialImages || []) {
    initialContent.push({ type: "image_url", image_url: { url: imgUrl } });
  }
  initialContent.push({
    type: "text",
    text:
      `这是学生「${session.studentName}」提交的课后作业照片，勾选题目：${titles}。` +
      (session.initialNote ? `\n学生补充说明：${session.initialNote}` : ""),
  });

  const msgs = [
    { role: "system", content: buildPhotoSystemPrompt(pack, questions) },
    { role: "user", content: initialContent },
  ];

  for (const m of session.messages || []) {
    if (m.role === "assistant") {
      msgs.push({ role: "assistant", content: m.text });
    } else if (m.role === "user") {
      if (m.image) {
        const c = [{ type: "image_url", image_url: { url: m.image } }];
        if (m.text) c.push({ type: "text", text: m.text });
        msgs.push({ role: "user", content: c });
      } else if (m.text) {
        msgs.push({ role: "user", content: m.text });
      }
    }
  }

  if (extraUserContent) {
    msgs.push({ role: "user", content: extraUserContent });
  }
  return msgs;
}

function buildPhotoSubSummary(session) {
  const items = (session.items || []).map((it) => ({
    questionId: it.questionId,
    label: it.label,
    optional: Boolean(it.optional),
    initialVerdict: it.initialVerdict,
    latestVerdict: it.latestVerdict,
    status: computeItemStatus(it),
    initialErrorTag: it.initialErrorTag || "",
    errorTag: it.errorTag || "",
  }));
  const overallStatus = computeOverallPhotoStatus(items);
  return {
    id: session.id,
    kind: "photo",
    packId: session.packId,
    gid: session.gid || "",
    studentName: session.studentName,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    status: overallStatus,
    items,
    followUpCount: Number(session.followUpCount) || 0,
    revisionPhotoCount: Number(session.revisionPhotoCount) || 0,
    revealedAnswer: Boolean(session.revealedAnswer),
    needsTeacherCheck: Boolean(session.needsTeacherCheck),
    flagNote: session.flagNote || "",
    messageCount: (session.messages || []).length,
  };
}

async function savePhotoSession(session) {
  const summary = buildPhotoSubSummary(session);
  await redisPipe([
    ["SET", K.ahwSub(session.packId, session.id), JSON.stringify(session)],
    ["EXPIRE", K.ahwSub(session.packId, session.id), String(SUB_TTL_SEC)],
    ["ZADD", K.ahwSubIdx(session.packId), String(session.updatedAt), session.id],
    ["HSET", K.ahwSubSum(session.packId), session.id, JSON.stringify(summary)],
    ["ZREMRANGEBYRANK", K.ahwSubIdx(session.packId), "0", "-501"],
  ]);
  return summary;
}

async function listPackSubsSummary(packId) {
  const ids = (await redisCmd(["ZREVRANGE", K.ahwSubIdx(packId), "0", "499"]).catch(() => [])) || [];
  if (ids.length === 0) return [];
  const raws = (await redisCmd(["HMGET", K.ahwSubSum(packId), ...ids]).catch(() => [])) || [];
  const out = [];
  raws.forEach((r) => {
    if (!r) return;
    try {
      out.push(typeof r === "string" ? JSON.parse(r) : r);
    } catch (_) {}
  });
  return out;
}

// ── 主入口 ──
export async function handleAssignments(req, res) {
  try {
    // ══════════ GET ══════════
    if (req.method === "GET") {
      const q = req.query || {};
      const action = String(q.action || "catalog");

      // 1. 公开：读取班次列表（不含学生名）+ 已发布作业摘要
      if (action === "catalog") {
        const [groups, packIds] = await Promise.all([
          readAllGroups(),
          redisCmd(["ZREVRANGE", K.ahwPackIdx(), "0", "199"]).catch(() => []),
        ]);
        const groupsMap = {};
        groups.forEach((g) => {
          groupsMap[g.gid] = g;
        });

        let packs = [];
        if (packIds && packIds.length > 0) {
          const raws = (await redisCmd(["HMGET", K.ahwPackSum(), ...packIds]).catch(() => [])) || [];
          raws.forEach((r) => {
            if (!r) return;
            try {
              const p = typeof r === "string" ? JSON.parse(r) : r;
              if (p.status !== "archived") {
                packs.push({
                  ...p,
                  groupLabels: (p.groupIds || []).map((gid) => {
                    const g = groupsMap[gid];
                    return g ? [g.grade, g.name].filter(Boolean).join(" ") : gid;
                  }),
                });
              }
            } catch (_) {}
          });
        }
        return res.status(200).json({ groups, packs });
      }

      // 2. 公开：读取单期作业（脱敏题面）+ 本人已有提交摘要
      if (action === "pack") {
        const packId = String(q.packId || "").trim();
        if (!packId) return res.status(400).json({ error: "缺少 packId" });
        const pack = await getJSON(K.ahwPack(packId));
        if (!pack || pack.status === "archived") {
          return res.status(404).json({ error: "该期作业不存在或已下架" });
        }
        const groups = await readAllGroups();
        const groupsMap = {};
        groups.forEach((g) => {
          groupsMap[g.gid] = g;
        });

        const sName = normName(q.studentName || "");
        let myObjective = null;
        let myPhotoProgress = {};
        if (sName) {
          const objSubId = `obj_${encodeURIComponent(sName)}`;
          const objDetail = await getJSON(K.ahwSub(packId, objSubId)).catch(() => null);
          if (objDetail) {
            myObjective = {
              correctCount: objDetail.correctCount,
              wrongCount: objDetail.wrongCount,
              totalCount: objDetail.totalCount,
              durationSec: objDetail.durationSec,
              submittedAt: objDetail.submittedAt,
              details: objDetail.details,
            };
          }
          // 拉取该生本期拍照解答各题的最新状态（只看本人，不泄露他人）
          const allSums = await listPackSubsSummary(packId);
          for (const s of allSums) {
            if (s.kind === "photo" && normName(s.studentName) === sName) {
              for (const it of s.items || []) {
                const prev = myPhotoProgress[it.questionId];
                // 已通过优先，其次保留最新
                if (prev === "pass_first" || prev === "pass_fixed") continue;
                myPhotoProgress[it.questionId] = it.status;
              }
            }
          }
        }

        return res.status(200).json({
          pack: sanitizePackForStudent(pack, groupsMap),
          myObjective,
          myPhotoProgress,
        });
      }

      // 3. 教师后台：全部作业包（含归档）+ 全部班次
      if (action === "teacher_packs") {
        if (!guardTeacher(req, res, q.password)) return;
        const [groups, packIds] = await Promise.all([
          readAllGroups(),
          redisCmd(["ZREVRANGE", K.ahwPackIdx(), "0", "199"]).catch(() => []),
        ]);
        const groupsMap = {};
        groups.forEach((g) => {
          groupsMap[g.gid] = g;
        });

        const packs = [];
        if (packIds && packIds.length > 0) {
          const raws = (await redisCmd(["HMGET", K.ahwPackSum(), ...packIds]).catch(() => [])) || [];
          raws.forEach((r) => {
            if (!r) return;
            try {
              const p = typeof r === "string" ? JSON.parse(r) : r;
              packs.push({
                ...p,
                groupLabels: (p.groupIds || []).map((gid) => {
                  const g = groupsMap[gid];
                  return g ? [g.grade, g.name].filter(Boolean).join(" ") : gid;
                }),
              });
            } catch (_) {}
          });
        }
        return res.status(200).json({ groups, packs });
      }

      // 4. 教师后台：单期作业完整信息 + 全部提交摘要 + 对照花名册未交统计
      if (action === "teacher_pack_detail") {
        if (!guardTeacher(req, res, q.password)) return;
        const packId = String(q.packId || "").trim();
        if (!packId) return res.status(400).json({ error: "缺少 packId" });
        const pack = await getJSON(K.ahwPack(packId));
        if (!pack) return res.status(404).json({ error: "未找到该期作业" });

        const [groups, submissions] = await Promise.all([readAllGroups(), listPackSubsSummary(packId)]);
        const groupsMap = {};
        groups.forEach((g) => {
          groupsMap[g.gid] = g;
        });

        // 读取本期勾选的各班花名册成员，做「已全过 / 待订正 / 未提交」核对
        const rosterGroups = [];
        for (const gid of pack.groupIds || []) {
          const g = groupsMap[gid];
          const members = await readGroupMemberNames(gid);
          rosterGroups.push({
            gid,
            label: g ? [g.grade, g.name].filter(Boolean).join(" ") : gid,
            members,
          });
        }

        return res.status(200).json({
          pack,
          groups,
          submissions,
          rosterGroups,
        });
      }

      // 5. 教师后台：单条提交详情（含原图与完整对话）
      if (action === "teacher_sub_detail") {
        if (!guardTeacher(req, res, q.password)) return;
        const packId = String(q.packId || "").trim();
        const subId = String(q.subId || "").trim();
        if (!packId || !subId) return res.status(400).json({ error: "缺少 packId 或 subId" });
        const detail = await getJSON(K.ahwSub(packId, subId));
        if (!detail) return res.status(404).json({ error: "未找到该条提交记录" });
        const { sessionToken: _hidden, ...safe } = detail;
        return res.status(200).json({ value: safe });
      }

      return res.status(400).json({ error: "未知 GET action" });
    }

    // ══════════ DELETE（教师后台删除作业包或单条提交） ══════════
    if (req.method === "DELETE") {
      const body = req.body || {};
      if (!guardTeacher(req, res, body.password)) return;
      const target = String(body.target || "sub");

      if (target === "pack") {
        const packId = String(body.packId || "").trim();
        if (!packId) return res.status(400).json({ error: "缺少 packId" });
        await redisPipe([
          ["DEL", K.ahwPack(packId)],
          ["ZREM", K.ahwPackIdx(), packId],
          ["HDEL", K.ahwPackSum(), packId],
        ]);
        return res.status(200).json({ ok: true });
      }

      const packId = String(body.packId || "").trim();
      const subId = String(body.subId || "").trim();
      if (!packId || !subId) return res.status(400).json({ error: "缺少 packId 或 subId" });
      await redisPipe([
        ["DEL", K.ahwSub(packId, subId)],
        ["ZREM", K.ahwSubIdx(packId), subId],
        ["HDEL", K.ahwSubSum(packId), subId],
      ]);
      return res.status(200).json({ ok: true });
    }

    // ══════════ POST ══════════
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }

    const body = req.body || {};
    const action = String(body.action || "").trim();

    // ── 教师动作：保存/发布作业包 ──
    if (action === "ahw_save_pack") {
      if (!guardTeacher(req, res, body.password)) return;
      const existing = body.pack?.id ? await getJSON(K.ahwPack(String(body.pack.id))) : null;
      let pack;
      try {
        pack = sanitizePackInput(body.pack, existing);
      } catch (e) {
        return res.status(400).json({ error: e.message || "作业数据格式有误" });
      }
      const groups = await readAllGroups();
      const groupsMap = {};
      groups.forEach((g) => {
        groupsMap[g.gid] = g;
      });
      const summary = buildPackSummary(pack, groupsMap);

      await redisPipe([
        ["SET", K.ahwPack(pack.id), JSON.stringify(pack)],
        ["ZADD", K.ahwPackIdx(), String(pack.createdAt), pack.id],
        ["HSET", K.ahwPackSum(), pack.id, JSON.stringify(summary)],
      ]);
      return res.status(200).json({ ok: true, pack, summary });
    }

    // ── 教师动作：上下架作业包 ──
    if (action === "ahw_set_pack_status") {
      if (!guardTeacher(req, res, body.password)) return;
      const packId = String(body.packId || "").trim();
      const status = body.status === "archived" ? "archived" : "published";
      const pack = await getJSON(K.ahwPack(packId));
      if (!pack) return res.status(404).json({ error: "作业不存在" });
      pack.status = status;
      pack.updatedAt = Date.now();
      const groups = await readAllGroups();
      const groupsMap = {};
      groups.forEach((g) => {
        groupsMap[g.gid] = g;
      });
      const summary = buildPackSummary(pack, groupsMap);
      await redisPipe([
        ["SET", K.ahwPack(pack.id), JSON.stringify(pack)],
        ["HSET", K.ahwPackSum(), pack.id, JSON.stringify(summary)],
      ]);
      return res.status(200).json({ ok: true, summary });
    }

    // ── 学生动作 1：提交线上选填部分（零 AI 成本，严格判分）──
    if (action === "ahw_submit_obj") {
      const rl = await checkRateLimit(req, "ahw_obj", 20, 60);
      if (!rl.allowed) return res.status(429).json({ error: "提交太频繁，请稍等 1 分钟再试" });

      const packId = String(body.packId || "").trim();
      const gid = String(body.gid || "").trim();
      const studentName = normName(body.studentName || "");
      if (!studentName) return res.status(400).json({ error: "请先填写学生姓名" });

      const pack = await getJSON(K.ahwPack(packId));
      if (!pack || pack.status === "archived") return res.status(404).json({ error: "作业不存在或已结束" });
      if (!pack.objectiveQuestions || pack.objectiveQuestions.length === 0) {
        return res.status(400).json({ error: "本期作业不含线上选填题" });
      }

      const subId = `obj_${encodeURIComponent(studentName)}`;
      const existing = await getJSON(K.ahwSub(packId, subId));
      if (existing) {
        // 首次交卷即留档，防刷分，直接返回上次完整复盘
        return res.status(200).json({ alreadySubmitted: true, result: existing });
      }

      const graded = gradeDaySubmission({ questions: pack.objectiveQuestions }, body.answers || {});
      const now = Date.now();
      const durationSec = Math.max(1, Math.min(7200, Math.round(Number(body.durationSec) || 0)));
      const record = {
        id: subId,
        kind: "objective",
        packId,
        gid,
        studentName,
        submittedAt: now,
        updatedAt: now,
        durationSec,
        correctCount: graded.correctCount,
        wrongCount: graded.wrongCount,
        totalCount: graded.totalCount,
        wrongQuestionIds: graded.details.filter((d) => !d.correct).map((d) => d.id),
        details: graded.details,
      };

      const summary = {
        id: subId,
        kind: "objective",
        packId,
        gid,
        studentName,
        createdAt: now,
        updatedAt: now,
        status: graded.wrongCount === 0 ? "pass_first" : "needs_fix",
        correctCount: graded.correctCount,
        wrongCount: graded.wrongCount,
        totalCount: graded.totalCount,
        wrongQuestionIds: record.wrongQuestionIds,
        durationSec,
      };

      await redisPipe([
        ["SET", K.ahwSub(packId, subId), JSON.stringify(record)],
        ["EXPIRE", K.ahwSub(packId, subId), String(SUB_TTL_SEC)],
        ["ZADD", K.ahwSubIdx(packId), String(now), subId],
        ["HSET", K.ahwSubSum(packId), subId, JSON.stringify(summary)],
      ]);

      return res.status(200).json({ alreadySubmitted: false, result: record });
    }

    // ── 学生动作 2：首次拍照上传解答题并 AI 批改 ──
    if (action === "ahw_photo_start") {
      const rl = await checkRateLimit(req, "ahw_photo_start", 12, 60);
      if (!rl.allowed) return res.status(429).json({ error: "提交太频繁了，请稍等 1 分钟再试" });

      const packId = String(body.packId || "").trim();
      const gid = String(body.gid || "").trim();
      const studentName = normName(body.studentName || "");
      if (!studentName) return res.status(400).json({ error: "请先填写学生姓名" });

      const pack = await getJSON(K.ahwPack(packId));
      if (!pack || pack.status === "archived") return res.status(404).json({ error: "作业不存在或已结束" });

      const rawQIds = Array.isArray(body.questionIds) ? body.questionIds : [];
      const uniqIds = Array.from(new Set(rawQIds.map((x) => String(x || "").trim()).filter(Boolean)));
      if (uniqIds.length === 0) return res.status(400).json({ error: "请至少勾选 1 道要提交的题目" });
      if (uniqIds.length > MAX_QUESTIONS_PER_SUB) {
        return res.status(400).json({ error: `单次最多同时批改 ${MAX_QUESTIONS_PER_SUB} 道题` });
      }

      const photoMap = new Map((pack.photoQuestions || []).map((pq) => [pq.id, pq]));
      const questions = uniqIds.map((qid) => photoMap.get(qid)).filter(Boolean);
      if (questions.length !== uniqIds.length) {
        return res.status(400).json({ error: "包含无效题号，请刷新页面重试" });
      }

      const rawImages = Array.isArray(body.images) ? body.images : [];
      const initialImages = [];
      for (const item of rawImages.slice(0, MAX_INITIAL_PHOTOS)) {
        const url =
          typeof item === "string"
            ? normalizeDataUrl(item)
            : normalizeDataUrl(item?.data || item?.imageData, item?.mediaType);
        if (url) initialImages.push(url);
      }
      if (initialImages.length === 0) {
        return res.status(400).json({ error: "请先拍照或选择作业照片" });
      }

      const initialNote = String(body.note || "").trim().slice(0, 300);
      const now = Date.now();
      const session = {
        id: "ph_" + newId(),
        kind: "photo",
        sessionToken: newId() + newId(),
        packId,
        gid,
        studentName,
        questionIds: questions.map((q) => q.id),
        initialImages,
        initialNote,
        items: [],
        messages: [],
        followUpCount: 0,
        revisionPhotoCount: 0,
        revealedAnswer: false,
        needsTeacherCheck: false,
        flagNote: "",
        createdAt: now,
        updatedAt: now,
      };

      const startContent = initialImages.map((url) => ({
        type: "image_url",
        image_url: { url },
      }));
      startContent.push({
        type: "text",
        text:
          buildPhotoStartInstruction(questions) +
          (initialNote ? `\n\n学生补充说明：${initialNote}` : ""),
      });

      const aiRes = await chatText({
        messages: [
          { role: "system", content: buildPhotoSystemPrompt(pack, questions) },
          { role: "user", content: startContent },
        ],
        temperature: 0.2,
        maxTokens: questions.length >= 6 ? 14336 : questions.length > 1 ? 10240 : 8192,
      });
      const { results, reply } = parseVerdictReply(aiRes.text, questions);

      session.items = questions.map((q) => {
        const r = results[q.id] || { verdict: "partial", errorTag: "待订正" };
        return {
          questionId: q.id,
          label: q.label,
          title: q.title || "",
          optional: Boolean(q.optional),
          initialVerdict: r.verdict,
          latestVerdict: r.verdict,
          initialErrorTag: r.errorTag,
          errorTag: r.errorTag,
        };
      });
      session.messages = [{ role: "assistant", text: reply, ts: now }];
      session.model = `${aiRes.provider}/${aiRes.model}`;
      session.updatedAt = Date.now();

      const summary = await savePhotoSession(session);
      return res.status(200).json({
        sessionId: session.id,
        sessionToken: session.sessionToken,
        status: summary.status,
        items: summary.items,
        messages: session.messages,
        remainingTurns: MAX_FOLLOW_UPS,
        remainingPhotos: MAX_REVISION_PHOTOS,
        needsTeacherCheck: false,
      });
    }

    // ── 学生动作 3：追问或补拍订正复查 ──
    if (action === "ahw_photo_chat") {
      const rl = await checkRateLimit(req, "ahw_photo_chat", 25, 60);
      if (!rl.allowed) return res.status(429).json({ error: "发送太快了，请稍等几秒再试" });

      const packId = String(body.packId || "").trim();
      const sessionId = String(body.sessionId || "").trim();
      const sessionToken = String(body.sessionToken || "").trim();
      const message = String(body.message || "").trim().slice(0, 600);
      const revImg = body.imageData ? normalizeDataUrl(body.imageData, body.mediaType) : null;

      if (!packId || !sessionId || !sessionToken) return res.status(400).json({ error: "缺少会话参数" });
      if (!message && !revImg) return res.status(400).json({ error: "请输入追问内容或上传订正照片" });

      const [pack, session] = await Promise.all([
        getJSON(K.ahwPack(packId)),
        getJSON(K.ahwSub(packId, sessionId)),
      ]);
      if (!pack || !session || session.sessionToken !== sessionToken) {
        return res.status(403).json({ error: "会话不存在或已失效，请重新拍照提交" });
      }
      if ((session.followUpCount || 0) >= MAX_FOLLOW_UPS) {
        return res.status(400).json({ error: "本轮追问次数已达上限，如需继续可点「请彭老师核实」" });
      }
      if (revImg && (session.revisionPhotoCount || 0) >= MAX_REVISION_PHOTOS) {
        return res.status(400).json({ error: `本轮最多补拍 ${MAX_REVISION_PHOTOS} 次订正照片` });
      }

      const photoMap = new Map((pack.photoQuestions || []).map((pq) => [pq.id, pq]));
      const questions = (session.questionIds || []).map((qid) => photoMap.get(qid)).filter(Boolean);
      const now = Date.now();

      let replyText = "";
      if (revImg) {
        // 优先复查还没通过的题，或按前端指定
        const reqIds = Array.isArray(body.reviseQuestionIds) && body.reviseQuestionIds.length > 0
          ? body.reviseQuestionIds
          : session.items
              .filter((it) => it.latestVerdict !== "correct")
              .map((it) => it.questionId);
        const targetQs = questions.filter((q) => reqIds.includes(q.id));
        const activeQs = targetQs.length > 0 ? targetQs : questions;

        const extraContent = [
          { type: "image_url", image_url: { url: revImg } },
          { type: "text", text: buildPhotoRevisionInstruction(activeQs, message) },
        ];
        const msgs = buildPhotoModelMessages(pack, session, questions, extraContent);
        const aiRes = await chatText({
          messages: msgs,
          temperature: 0.2,
          maxTokens: 8192,
        });
        const { results, reply } = parseVerdictReply(aiRes.text, activeQs);
        replyText = reply;

        session.items = session.items.map((it) => {
          const r = results[it.questionId];
          if (!r) return it;
          return {
            ...it,
            latestVerdict: r.verdict,
            errorTag: r.errorTag || it.errorTag,
          };
        });
        session.revisionPhotoCount = (session.revisionPhotoCount || 0) + 1;
        session.messages.push({
          role: "user",
          kind: "revision",
          text: message || "已上传订正照片，请复查",
          image: revImg,
          ts: now,
        });
      } else {
        const msgs = buildPhotoModelMessages(pack, session, questions, message);
        const aiRes = await chatText({
          messages: msgs,
          temperature: 0.25,
          maxTokens: 8192,
        });
        replyText = aiRes.text;
        session.messages.push({ role: "user", kind: "chat", text: message, ts: now });
      }

      session.messages.push({ role: "assistant", text: replyText, ts: Date.now() });
      session.followUpCount = (session.followUpCount || 0) + 1;
      session.updatedAt = Date.now();

      const summary = await savePhotoSession(session);
      return res.status(200).json({
        status: summary.status,
        items: summary.items,
        messages: session.messages,
        remainingTurns: Math.max(0, MAX_FOLLOW_UPS - session.followUpCount),
        remainingPhotos: Math.max(0, MAX_REVISION_PHOTOS - (session.revisionPhotoCount || 0)),
        needsTeacherCheck: Boolean(session.needsTeacherCheck),
      });
    }

    // ── 学生动作 4：兜底查看完整规范解答（后台明确标记）──
    if (action === "ahw_photo_reveal") {
      const packId = String(body.packId || "").trim();
      const sessionId = String(body.sessionId || "").trim();
      const sessionToken = String(body.sessionToken || "").trim();
      const [pack, session] = await Promise.all([
        getJSON(K.ahwPack(packId)),
        getJSON(K.ahwSub(packId, sessionId)),
      ]);
      if (!pack || !session || session.sessionToken !== sessionToken) {
        return res.status(403).json({ error: "会话不存在或已失效" });
      }
      const photoMap = new Map((pack.photoQuestions || []).map((pq) => [pq.id, pq]));
      const questions = (session.questionIds || []).map((qid) => photoMap.get(qid)).filter(Boolean);
      const msgs = buildPhotoModelMessages(pack, session, questions, buildPhotoRevealInstruction(questions));
      const aiRes = await chatText({
        messages: msgs,
        temperature: 0.15,
        maxTokens: 12288,
      });
      const replyText = aiRes.text;

      session.revealedAnswer = true;
      session.messages.push({ role: "user", kind: "reveal", text: "申请查看完整规范解答", ts: Date.now() });
      session.messages.push({ role: "assistant", kind: "reveal", text: replyText, ts: Date.now() });
      session.updatedAt = Date.now();

      const summary = await savePhotoSession(session);
      return res.status(200).json({
        status: summary.status,
        items: summary.items,
        messages: session.messages,
        revealedAnswer: true,
      });
    }

    // ── 学生动作 5：标记「怀疑 AI 误判/看错图，请彭老师核实」──
    if (action === "ahw_flag_teacher") {
      const packId = String(body.packId || "").trim();
      const sessionId = String(body.sessionId || "").trim();
      const sessionToken = String(body.sessionToken || "").trim();
      const flagNote = String(body.flagNote || "学生标记：怀疑 AI 看错图或有疑问，请彭老师核实")
        .trim()
        .slice(0, 200);
      const session = await getJSON(K.ahwSub(packId, sessionId));
      if (!session || session.sessionToken !== sessionToken) {
        return res.status(403).json({ error: "会话不存在或已失效" });
      }
      session.needsTeacherCheck = true;
      session.flagNote = flagNote;
      session.updatedAt = Date.now();
      await savePhotoSession(session);
      return res.status(200).json({ ok: true, needsTeacherCheck: true, flagNote });
    }

    return res.status(400).json({ error: "未知 POST action" });
  } catch (err) {
    console.error("[ahw] error:", err);
    return res.status(500).json({ error: err?.message || "作业服务处理失败，请稍后重试" });
  }
}
