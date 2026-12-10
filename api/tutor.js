// 拍照讲题（苏格拉底式引导 + 多轮打字追问 + 教师后台完整同步）
//
// 一个函数统一承载全部动作，控制 Vercel 免费版云函数总数：
//   POST { action: "start",  studentName, imageData, mediaType, note }   → 拍题开讲并建会话
//   POST { action: "chat",   sessionId, sessionToken, message }          → 学生打字追问
//   POST { action: "reveal", sessionId, sessionToken }                   → 兜底查看完整规范解答（后台标记）
//   GET  ?password=... [&id=...]                                         → 教师后台读取答疑列表 / 单条完整对话
//   DELETE { id, password }                                              → 教师后台删除答疑记录

import { guardTeacher } from "../lib/auth.js";
import { chatText } from "../lib/ai.js";
import { checkRateLimit } from "../lib/ratelimit.js";
import { K, redisCmd, redisPipe, getJSON, newId } from "../lib/store.js";
import { handleQuadHomework } from "../lib/hwHandler.js";
import { handleDailyQuiz } from "../lib/dailyHandler.js";
import { handleAssignments } from "../lib/assignmentHandler.js";

const MAX_FOLLOW_UPS = 8;
const MAX_IMAGE_CHARS = 1_800_000;
const TUTOR_TTL_SEC = 180 * 24 * 3600; // 180 天自动过期，防 Redis 长期累积

const SOCRATIC_SYSTEM_PROMPT = `你是「信望数理 · 彭老师」的初中数学 AI 助教，采用「苏格拉底式启发教学」陪学生一步步把不会的题想明白。

【核心教学原则】
1. 绝不在前期直接吐出最终答案或完整套路，除非系统明确指示「输出完整规范解答」。
2. 先在心里把整道题完整解一遍并验算正确，确保你的每一个引导方向都是数学上严谨无误的。
3. 每次回复只推进「一小步」：
   - 点破当前最关键的 1 个已知条件或突破口；
   - 抛出 1 个具体、学生够得着的小问题（让他算一个小式子、找一对关系或做一次判断），把思考权还给学生。
4. 当学生回复你的引导问题时：
   - 如果学生答对了：具体表扬他这一步想对了哪里，立刻推进到下一小步；
   - 如果学生答错了或思路偏了：先肯定他动脑筋的地方，再用简洁直白的话指出错因（不要居高临下），把问题拆小一点重新问；
   - 如果学生说「没看懂」「为什么」：换一种更直观的说法（比如举个简单数字例子或把式子拆开）重新解释这一步；
   - 如果学生已经顺着引导算出正确最终结果：热诚祝贺他自己做出来了，并用 1～2 句话提炼这道题的核心方法（以后遇到同类题该怎么想）。
5. 面对带几何图形的照片时要格外严谨：如果图中字母、角度数字或虚线模糊看不清，坦诚告诉学生哪处不太清楚，请他顺手打字确认一下，绝不瞎编条件。
6. 如果学生发来与数学题目完全无关的闲聊，温和礼貌地把话题拉回当前这道题。

【排版与公式规范】
- 所有数学公式、分数、根号、角、三角形、代数式尽量用标准 LaTeX 写在 $...$ 里（如 $\\frac{1}{2}$、$\\angle DOE$、$-3x+5=11$、$\\sqrt{2}$），方便页面正确排版。
- 说话平实、耐心、有条理，像面对面坐着讲题的老师，不要堆砌空洞夸奖或大段说教。
- 普通引导轮次控制在 120～260 字左右，手机微信上一屏就能轻松看完。`;

const START_USER_INSTRUCTION = `请先看清图片里的数学题。
请在回复的最开头严格附带这两行元信息（纯文本，不要加 Markdown 粗体或代码块）：
【题型】用 4～10 个字概括题型（例如：双中点模型、一元一次方程应用题、有理数混合运算、几何角度计算等）
【题干】用一句话简短复述题目的核心已知和所求（方便学生核对没有看错题）

从第三行开始，按苏格拉底启发方式开讲：
1. 简短告诉学生这道题先盯住哪一个关键条件或知识点；
2. 提出第 1 个具体、好回答的小问题，引导他迈出第一步（不要直接给出最终答案）。`;

const REVEAL_USER_INSTRUCTION = `学生已经点击了「实在想不出，看完整规范解答」。
请结合原题图片和前面已经讨论过的内容，给出清晰、严谨的完整规范解答：
1. 先用 1～2 句话点明整道题最核心的解题突破口；
2. 再写出完整的规范解答过程，必须严格遵守「一步一行」格式：
   - 每个「∵」、每个「∴」、每一步方程或算式变形、求解结果（「解得 ……」）以及「答：……」都各自单独起一行，绝不挤在同一行里；
   - 所有公式、分数、角度等用 $...$ 包裹（如 $\\frac{1}{2}$、$\\angle AOC$）；
3. 最后附 1 句简短的「易错提醒」（比如符号、分类讨论、单位或验根）。`;

function parseStartReply(rawText) {
  let topic = "数学讲题";
  let problemSummary = "";
  const lines = String(rawText || "").replace(/\r\n/g, "\n").split("\n");
  const bodyLines = [];

  for (const line of lines) {
    const t = line.trim();
    const mTopic = t.match(/^【题型】\s*[:：]?\s*(.+)$/);
    if (mTopic && topic === "数学讲题") {
      topic = mTopic[1].replace(/\*\*/g, "").trim().slice(0, 24) || "数学讲题";
      continue;
    }
    const mSum = t.match(/^【题干】\s*[:：]?\s*(.+)$/);
    if (mSum && !problemSummary) {
      problemSummary = mSum[1].replace(/\*\*/g, "").trim().slice(0, 120);
      continue;
    }
    bodyLines.push(line);
  }

  let reply = bodyLines.join("\n").trim();
  if (!reply) reply = String(rawText || "").trim();
  if (!problemSummary) {
    problemSummary = reply.replace(/\s+/g, " ").slice(0, 60);
  }
  return { topic, problemSummary, reply };
}

function buildSummary(session) {
  const userMsgs = (session.messages || []).filter((m) => m.role === "user" && m.kind !== "reveal");
  const lastUser = userMsgs[userMsgs.length - 1];
  return {
    id: session.id,
    studentName: session.studentName,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    topic: session.topic || "数学讲题",
    problemSummary: session.problemSummary || "",
    followUpCount: Number(session.followUpCount) || 0,
    revealedAnswer: Boolean(session.revealedAnswer),
    lastQuestion: lastUser ? String(lastUser.text || "").slice(0, 80) : "",
    messageCount: (session.messages || []).length,
  };
}

function buildModelMessages(session, extraUserText) {
  const initialUserContent = [
    { type: "image_url", image_url: { url: session.thumbnail } },
    {
      type: "text",
      text:
        "这是学生拍照请教的数学题。" +
        (session.initialNote ? `\n学生补充说明：${session.initialNote}` : ""),
    },
  ];

  const msgs = [
    { role: "system", content: SOCRATIC_SYSTEM_PROMPT },
    { role: "user", content: initialUserContent },
  ];

  for (const m of session.messages || []) {
    if (!m || !m.text) continue;
    if (m.role === "assistant") {
      msgs.push({ role: "assistant", content: m.text });
    } else if (m.role === "user") {
      msgs.push({ role: "user", content: m.text });
    }
  }

  if (extraUserText) {
    msgs.push({ role: "user", content: extraUserText });
  }
  return msgs;
}

async function saveSession(session) {
  const summary = buildSummary(session);
  const pipe = [
    ["SET", K.tutor(session.id), JSON.stringify(session)],
    ["EXPIRE", K.tutor(session.id), String(TUTOR_TTL_SEC)],
    ["ZADD", K.tutorIdx(), String(session.updatedAt), session.id],
    ["HSET", K.tutorSum(), session.id, JSON.stringify(summary)],
    ["ZREMRANGEBYRANK", K.tutorIdx(), "0", "-201"],
  ];
  await redisPipe(pipe);
  return summary;
}

export default async function handler(req, res) {
  // 独立专题作业试跑分支（scope=hw 或 action 以 hw_ 开头），与原拍照讲题彻底隔离
  const isHwScope =
    req.query?.scope === "hw" ||
    req.body?.scope === "hw" ||
    String(req.body?.action || "").startsWith("hw_");
  if (isHwScope) {
    return handleQuadHomework(req, res);
  }

  // 初二每日基础练分支（scope=daily 或 action 以 daily_ 开头），彻底隔离且不占额外云函数名额
  const isDailyScope =
    req.query?.scope === "daily" ||
    req.body?.scope === "daily" ||
    String(req.body?.action || "").startsWith("daily_");
  if (isDailyScope) {
    return handleDailyQuiz(req, res);
  }

  // 统一课后作业体系分支（scope=ahw 或 action 以 ahw_ 开头），复用同一云函数不超 Vercel 免费版上限
  const isAhwScope =
    req.query?.scope === "ahw" ||
    req.body?.scope === "ahw" ||
    String(req.body?.action || "").startsWith("ahw_");
  if (isAhwScope) {
    return handleAssignments(req, res);
  }

  try {
    // ── 教师后台读取答疑记录（需要教师密码） ──
    if (req.method === "GET") {
      const { password, id } = req.query || {};
      if (!guardTeacher(req, res, password)) return;

      if (id) {
        const detail = await getJSON(K.tutor(String(id)));
        if (!detail) return res.status(404).json({ error: "未找到该条答疑记录" });
        const { sessionToken: _hidden, ...safeDetail } = detail;
        return res.status(200).json({ value: safeDetail });
      }

      const ids = await redisCmd(["ZREVRANGE", K.tutorIdx(), "0", "199"]).catch(() => []);
      const list = [];
      if (ids && ids.length > 0) {
        const rawList = await redisCmd(["HMGET", K.tutorSum(), ...ids]).catch(() => []);
        (rawList || []).forEach((r) => {
          if (!r) return;
          try {
            list.push(JSON.parse(r));
          } catch (_) {}
        });
      }
      return res.status(200).json({ value: list });
    }

    // ── 教师后台删除答疑记录（需要教师密码） ──
    if (req.method === "DELETE") {
      const { id, password } = req.body || {};
      if (!guardTeacher(req, res, password)) return;
      if (!id) return res.status(400).json({ error: "缺少记录 id" });
      await redisPipe([
        ["DEL", K.tutor(String(id))],
        ["ZREM", K.tutorIdx(), String(id)],
        ["HDEL", K.tutorSum(), String(id)],
      ]);
      return res.status(200).json({ ok: true });
    }

    // ── 学生/家长端：拍题开讲 / 打字追问 / 查看完整解答 ──
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }

    const body = req.body || {};
    const action = String(body.action || "start").trim();

    // 1. 拍题开讲
    if (action === "start") {
      const rl = await checkRateLimit(req, "tutor_start", 12, 60);
      if (!rl.allowed) {
        return res.status(429).json({ error: "提问太频繁了，请稍等 1 分钟再拍新题" });
      }

      const rawImage = body.imageData || body.image;
      if (!rawImage || typeof rawImage !== "string") {
        return res.status(400).json({ error: "请先拍照或选择题目图片" });
      }
      if (rawImage.length > MAX_IMAGE_CHARS) {
        return res.status(413).json({ error: "图片体积过大，请重新选择或换一张清晰小图" });
      }

      const mPrefix = rawImage.trim().match(/^data:([^;]+);base64,(.*)$/);
      const mediaType = mPrefix ? mPrefix[1] : (body.mediaType || "image/jpeg");
      const imageBase64 = mPrefix ? mPrefix[2] : rawImage.trim();
      const thumbnail = `data:${mediaType};base64,${imageBase64}`;

      const studentName = String(body.studentName || "未填写姓名").trim().slice(0, 50) || "未填写姓名";
      const note = String(body.note || "").trim().slice(0, 300);

      const userPrompt =
        START_USER_INSTRUCTION +
        (note ? `\n\n学生补充说：${note}` : "");

      const aiRes = await chatText({
        messages: [
          { role: "system", content: SOCRATIC_SYSTEM_PROMPT },
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: thumbnail } },
              { type: "text", text: userPrompt },
            ],
          },
        ],
        maxTokens: 8192,
        temperature: 0.25,
      });

      const { topic, problemSummary, reply } = parseStartReply(aiRes.text);
      const now = Date.now();
      const session = {
        id: newId(),
        sessionToken: newId(),
        studentName,
        createdAt: now,
        updatedAt: now,
        topic,
        problemSummary,
        initialNote: note,
        thumbnail,
        messages: [
          { role: "assistant", text: reply, kind: "guide", ts: now },
        ],
        followUpCount: 0,
        revealedAnswer: false,
        model: `${aiRes.provider}/${aiRes.model}`,
      };

      await saveSession(session);

      return res.status(200).json({
        sessionId: session.id,
        sessionToken: session.sessionToken,
        topic: session.topic,
        problemSummary: session.problemSummary,
        reply,
        messages: session.messages,
        followUpCount: 0,
        remainingTurns: MAX_FOLLOW_UPS,
        maxFollowUps: MAX_FOLLOW_UPS,
        revealedAnswer: false,
      });
    }

    // 2. 学生打字追问
    if (action === "chat") {
      const rl = await checkRateLimit(req, "tutor_chat", 20, 60);
      if (!rl.allowed) {
        return res.status(429).json({ error: "发送太快了，请思考几秒钟再追问" });
      }

      const sessionId = String(body.sessionId || "").trim();
      const sessionToken = String(body.sessionToken || "").trim();
      const message = String(body.message || "").trim().slice(0, 600);

      if (!sessionId || !sessionToken) {
        return res.status(400).json({ error: "会话凭证缺失，请重新拍题" });
      }
      if (!message) {
        return res.status(400).json({ error: "请输入你的想法或疑问" });
      }

      const session = await getJSON(K.tutor(sessionId));
      if (!session || session.sessionToken !== sessionToken) {
        return res.status(404).json({ error: "当前讲题会话已失效，请重新拍照提问" });
      }

      const used = Number(session.followUpCount) || 0;
      if (used >= MAX_FOLLOW_UPS) {
        return res.status(400).json({
          error: `这道题已追问满 ${MAX_FOLLOW_UPS} 轮啦。可以点下方查看完整解答，或直接拍照问彭老师。`,
          limitReached: true,
        });
      }

      const modelMsgs = buildModelMessages(session, message);
      const aiRes = await chatText({
        messages: modelMsgs,
        maxTokens: 8192,
        temperature: 0.25,
      });

      const now = Date.now();
      session.messages = Array.isArray(session.messages) ? session.messages : [];
      session.messages.push(
        { role: "user", text: message, kind: "followup", ts: now - 1 },
        { role: "assistant", text: aiRes.text, kind: "guide", ts: now }
      );
      session.followUpCount = used + 1;
      session.updatedAt = now;

      await saveSession(session);

      return res.status(200).json({
        reply: aiRes.text,
        messages: session.messages,
        followUpCount: session.followUpCount,
        remainingTurns: Math.max(0, MAX_FOLLOW_UPS - session.followUpCount),
        maxFollowUps: MAX_FOLLOW_UPS,
        revealedAnswer: Boolean(session.revealedAnswer),
      });
    }

    // 3. 兜底查看完整规范解答（会在教师后台明确标记）
    if (action === "reveal") {
      const rl = await checkRateLimit(req, "tutor_chat", 20, 60);
      if (!rl.allowed) {
        return res.status(429).json({ error: "请求太频繁，请稍后再试" });
      }

      const sessionId = String(body.sessionId || "").trim();
      const sessionToken = String(body.sessionToken || "").trim();
      if (!sessionId || !sessionToken) {
        return res.status(400).json({ error: "会话凭证缺失，请重新拍题" });
      }

      const session = await getJSON(K.tutor(sessionId));
      if (!session || session.sessionToken !== sessionToken) {
        return res.status(404).json({ error: "当前讲题会话已失效，请重新拍照提问" });
      }

      if (session.revealedAnswer) {
        return res.status(200).json({
          alreadyRevealed: true,
          messages: session.messages || [],
          followUpCount: Number(session.followUpCount) || 0,
          remainingTurns: Math.max(0, MAX_FOLLOW_UPS - (Number(session.followUpCount) || 0)),
          maxFollowUps: MAX_FOLLOW_UPS,
          revealedAnswer: true,
        });
      }

      const modelMsgs = buildModelMessages(session, REVEAL_USER_INSTRUCTION);
      const aiRes = await chatText({
        messages: modelMsgs,
        maxTokens: 12288,
        temperature: 0.15,
      });

      const now = Date.now();
      session.messages = Array.isArray(session.messages) ? session.messages : [];
      session.messages.push(
        { role: "user", text: "【点击了：实在想不出，看完整规范解答】", kind: "reveal", ts: now - 1 },
        { role: "assistant", text: aiRes.text, kind: "solution", ts: now }
      );
      session.revealedAnswer = true;
      session.updatedAt = now;

      await saveSession(session);

      return res.status(200).json({
        reply: aiRes.text,
        messages: session.messages,
        followUpCount: Number(session.followUpCount) || 0,
        remainingTurns: Math.max(0, MAX_FOLLOW_UPS - (Number(session.followUpCount) || 0)),
        maxFollowUps: MAX_FOLLOW_UPS,
        revealedAnswer: true,
      });
    }

    return res.status(400).json({ error: "不支持的操作类型：" + action });
  } catch (err) {
    console.error("[tutor] 异常:", err?.message || err);
    return res.status(500).json({ error: err?.message || "讲题服务暂时出错，请稍后重试" });
  }
}
