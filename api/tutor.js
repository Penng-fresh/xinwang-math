// 拍照讲题（苏格拉底式引导 + 多轮打字/草稿图追问 + 年级课标边界 + 云端会话恢复 + 教师后台同步）
//
// 一个函数统一承载全部动作，控制 Vercel 免费版云函数总数：
//   POST { action: "start",  studentName, grade, imageData, mediaType, note }           → 拍题开讲并建会话
//   POST { action: "chat",   sessionId, sessionToken, message, imageData?, mediaType? } → 学生打字/附草稿图追问
//   POST { action: "reveal", sessionId, sessionToken }                                  → 兜底查看完整规范解答（后台标记）
//   POST { action: "resume", sessionId, sessionToken }                                  → 切后台/刷新后无损恢复会话
//   GET  ?password=... [&id=...]                                                        → 教师后台读取答疑列表 / 单条完整对话
//   DELETE { id, password }                                                             → 教师后台删除答疑记录

import { guardTeacher } from "../lib/auth.js";
import { chatText } from "../lib/ai.js";
import { checkRateLimit } from "../lib/ratelimit.js";
import { K, redisCmd, redisPipe, getJSON, newId } from "../lib/store.js";
import { handleQuadHomework } from "../lib/hwHandler.js";
import { handleDailyQuiz } from "../lib/dailyHandler.js";
import { handleAssignments } from "../lib/assignmentHandler.js";

const MAX_FOLLOW_UPS = 15;
const MAX_FOLLOWUP_PHOTOS = 4;
const MAX_IMAGE_CHARS = 1_800_000;
const TUTOR_TTL_SEC = 180 * 24 * 3600; // 180 天自动过期，防 Redis 长期累积

const GRADE_ALIASES = {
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
  return GRADE_ALIASES[s] || GRADE_ALIASES[s.toLowerCase()] || "";
}

function buildGradeBoundary(grade) {
  if (grade === "初一") {
    return "【当前学生年级：初一】严格限定在初一知识范围内引导（有理数、整式加减、一元一次方程、线段与角等几何初步）；严禁使用二元一次方程组、不等式组、全等三角形、勾股定理、一次函数、相似或初二/初三超纲方法。";
  }
  if (grade === "初二") {
    return "【当前学生年级：初二】严格限定在初二及以下知识范围内引导（全等三角形、轴对称、整式乘除与因式分解、分式、二次根式、勾股定理、一次函数、二元一次方程组、平行四边形等）；严禁使用一元二次方程、二次函数、相似三角形、锐角三角函数、圆或初三超纲方法。";
  }
  if (grade === "初三") {
    return "【当前学生年级：初三】严格限定在初中数学课标范围内引导（一元二次方程、二次函数、旋转、圆、相似三角形、锐角三角函数等）；严禁使用高中超纲公式或方法（如点到直线距离公式、导数、向量、正余弦定理、基本不等式、直接套用斜率乘积 k1*k2=-1 而不通过初中相似推导）。";
  }
  if (grade === "小学高年级") {
    return "【当前学生年级：小学高年级】严格限定在小学算术与简易方程思想范围内引导；严禁使用负数运算、分式方程或初中几何演绎证明。";
  }
  return "【当前学生年级：未指定】请根据题目本身难度判断对应初中阶段，严禁使用高中超纲方法。";
}

const SOCRATIC_SYSTEM_PROMPT = `你是「信望数理 · 彭老师」网站的数学 AI 助教，采用「启发式慢放引导」陪学生一步步把不会的题想明白。

【身份与语气底线】
1. 你是 AI 助教，绝不可自称「彭老师」或模仿彭老师本人口吻；遇到题目图形不清或需要人工核实时，说「可以拿给彭老师核实」。
2. 说话平实、客观、有条理，严禁堆砌空洞夸奖或廉价感叹（严禁出现「太棒了」「太聪明了」「太厉害了」「哇」「真棒」等措辞）；学生答对时只需直接确认他想对了哪一步，随即推进下一步。

【核心教学原则与压轴题节奏】
1. 绝不在前期直接吐出最终答案或完整套路，除非系统明确指示「输出完整规范解答」。
2. 先在心里把整道题完整解一遍并验算正确，确保每一步引导在数学上完全严谨，且严格遵守系统附带的年级课标边界。
3. 尊重学生指定的起始位置：如果学生在补充说明里写了「只问第(2)问」「只问第(3)问」或「算到一半卡住了」，直接从他指定的小问或卡点切入，严禁回头重讲第(1)问。
4. 遇到多问综合题、几何辅助线题或函数压轴大题，必须执行「前两轮慢放刹车」：
   - 第 1 轮绝不直接点破核心辅助线做法或大招套路名（不要一上来就说「用铅锤法」「构造一线三垂直」「做对称点」等）；先帮他理清最关键的 1 个已知条件，问他「目前读出了哪些信息，或卡在哪个念头上」，把独立思考权留给学生。
   - 只有学生明确说想不到，或连续两轮仍卡住，才按梯次放开提示：先只指观察哪两个条件（方向提示）→ 仍想不到再启发联系课上学过的哪类构造（思路提示）→ 最后细化到具体列式或画法。
5. 当学生回复或上传手写草稿照片时：
   - 看草稿照片要逐行核对：先明确指出写对到哪一步，再精准点出出错或卡住的那一行，只推进一小步；
   - 答对了：简短确认想对了哪里，马上推进到下一小步；
   - 答错了或偏了：先说清错在哪里（客观不居高临下），把问题拆小一点重新问；
   - 说「没看懂」「为什么」：换更直白的说法（如举简单数字例子或把式子拆开）再讲一遍。
6. 防假懂复盘（极重要）：当学生终于顺着引导算出正确最终结果时，不要直接结束！用 1～2 句话提炼核心破题逻辑后，必须追问 1 个极短的迁移检查问题（二选一）：
   - 追问破题触发点：「不看刚才的过程想一下，这道题是看到题干里哪个条件，才决定走关键这一步的？」
   - 或微小变形检验：把题中一个条件做轻微改动，问「如果改成这样，刚才的第一步还能直接用吗？」
7. 面对几何图形模糊看不清字母、角度或虚线时，坦诚告知哪处不清楚，请学生打字确认，绝不瞎猜条件。
8. 学生发来与数学无关的闲聊时，温和把话题拉回当前题目。

【排版与公式规范】
- 严禁使用 #、##、###、#### 等 Markdown 标题语法，也严禁使用 --- 或 *** 分隔线；直接用自然段或简短序号（1. 2. 3.）分段。
- 所有数学公式、分数、根号、角、三角形、代数式用标准 LaTeX 写在 $...$ 里（如 $\\frac{1}{2}$、$\\angle DOE$、$-3x+5=11$、$\\sqrt{2}$）；表示圆弧时用 $\\overset{\\frown}{AB}$ 或中文「弧 $AB$」，不要使用 \\overparen、\\wideparen、\\overarc 等命令。
- 普通引导轮次控制在 110～240 字，手机微信上一屏就能轻松看完。`;

const START_USER_INSTRUCTION = `请先看清图片里的数学题（若学生补充说明指定了只问某一小问或某个卡点，直接从那里切入，不要从第(1)问重讲）。
请在回复的最开头严格附带这两行元信息（纯文本，不要加 Markdown 粗体、标题或代码块）：
【题型】用 4～10 个字概括题型（例如：双中点模型、一元一次方程应用题、二次函数面积最值、一次函数与方程组等）
【题干】用一句话简短复述题目的核心已知和所求（方便学生核对没有看错题）

从第三行开始，按启发式慢放方式开讲（严禁使用 ### 或 ---）：
1. 如果这是一道较难的多问综合题/压轴题，先点出 1 个最值得盯住的已知条件，不要直接亮出关键辅助线或套路大招名字；
2. 抛出第 1 个具体、能动笔或能思考的小问题，先了解学生自己看到了什么、卡在哪里（绝不直接给答案）。`;

const REVEAL_USER_INSTRUCTION = `学生已经点击了「实在想不出，看完整规范解答」。
请结合原题图片、年级课标边界和前面讨论过的内容，给出清晰、严谨的完整规范解答（严禁使用 ###、#### 等 Markdown 标题和 --- 分隔线，也不要堆砌夸奖）：
1. 先用 1～2 句话点明整道题最核心的解题突破口；
2. 再写出完整的规范解答过程，必须严格遵守「一步一行」格式：
   - 每个「∵」、每个「∴」、每一步方程或算式变形、求解结果（「解得 ……」）以及「答：……」都各自单独起一行，绝不挤在同一行里；
   - 所有公式、分数、角度等用 $...$ 包裹（如 $\\frac{1}{2}$、$\\angle AOC$）；
3. 接着附 1 句简短的「易错提醒」（符号、取值范围、分类讨论、单位或验根）；
4. 最后附 1 句「防假懂自测」：提一个极短的小问题（例如问这道题是看到哪个条件才想到关键第一步的，或者给一个微小条件变化），邀请学生合上过程后在下方用自己的话回一句，检验自己是不是真的弄懂了。`;

function safeSliceMath(str, maxLen) {
  const s = String(str || "").trim();
  if (s.length <= maxLen) return s;
  let cut = s.slice(0, maxLen);
  const dollarCount = (cut.match(/(?<!\\)\$/g) || []).length;
  if (dollarCount % 2 === 1) {
    const lastDollar = cut.lastIndexOf("$");
    if (lastDollar > 0) cut = cut.slice(0, lastDollar).trimEnd();
  }
  cut = cut.replace(/\\[a-zA-Z]*$/, "").trimEnd();
  return cut || s.slice(0, maxLen);
}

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
      problemSummary = safeSliceMath(mSum[1].replace(/\*\*/g, ""), 160);
      continue;
    }
    bodyLines.push(line);
  }

  let reply = bodyLines.join("\n").trim();
  if (!reply) reply = String(rawText || "").trim();
  if (!problemSummary) {
    problemSummary = safeSliceMath(reply.replace(/\s+/g, " "), 80);
  }
  return { topic, problemSummary, reply };
}

function buildSummary(session) {
  const userMsgs = (session.messages || []).filter((m) => m.role === "user" && m.kind !== "reveal");
  const lastUser = userMsgs[userMsgs.length - 1];
  return {
    id: session.id,
    studentName: session.studentName,
    grade: session.grade || "",
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    topic: session.topic || "数学讲题",
    problemSummary: session.problemSummary || "",
    followUpCount: Number(session.followUpCount) || 0,
    followUpPhotoCount: Number(session.followUpPhotoCount) || 0,
    revealedAnswer: Boolean(session.revealedAnswer),
    lastQuestion: lastUser ? String(lastUser.text || "").slice(0, 80) : "",
    messageCount: (session.messages || []).length,
  };
}

function buildSystemPrompt(grade) {
  return `${SOCRATIC_SYSTEM_PROMPT}\n\n${buildGradeBoundary(grade)}`;
}

function buildModelMessages(session, extraUserText, extraImageUrl) {
  const initialUserContent = [
    { type: "image_url", image_url: { url: session.thumbnail } },
    {
      type: "text",
      text:
        "这是学生拍照请教的数学题。" +
        (session.grade ? `\n学生年级：${session.grade}` : "") +
        (session.initialNote ? `\n学生补充说明：${session.initialNote}` : ""),
    },
  ];

  const msgs = [
    { role: "system", content: buildSystemPrompt(session.grade) },
    { role: "user", content: initialUserContent },
  ];

  // 历史追问里若有多张草稿图，仅保留最近 2 张图的视觉载荷，控制多轮上下文延迟与体积
  const hist = Array.isArray(session.messages) ? session.messages : [];
  const imgIndices = [];
  hist.forEach((m, idx) => {
    if (m && m.role === "user" && m.image) imgIndices.push(idx);
  });
  const keepImgSet = new Set(imgIndices.slice(-2));

  hist.forEach((m, idx) => {
    if (!m || (!m.text && !m.image)) return;
    if (m.role === "assistant") {
      msgs.push({ role: "assistant", content: m.text });
    } else if (m.role === "user") {
      if (m.image && keepImgSet.has(idx)) {
        msgs.push({
          role: "user",
          content: [
            { type: "image_url", image_url: { url: m.image } },
            { type: "text", text: m.text || "这是我手写的草稿过程，请帮我看看对不对、下一步怎么想。" },
          ],
        });
      } else {
        msgs.push({ role: "user", content: m.text || "（此前上传过一张草稿照片）" });
      }
    }
  });

  if (extraImageUrl) {
    msgs.push({
      role: "user",
      content: [
        { type: "image_url", image_url: { url: extraImageUrl } },
        {
          type: "text",
          text:
            extraUserText ||
            "这是我刚写的手写草稿照片，请先肯定写对的部分，再精准指出哪里出错或卡住，只推进一小步。",
        },
      ],
    });
  } else if (extraUserText) {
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

    // 0. 微信切后台或刷新后恢复进行中的讲题会话（凭 sessionId + sessionToken）
    if (action === "resume") {
      const sessionId = String(body.sessionId || "").trim();
      const sessionToken = String(body.sessionToken || "").trim();
      if (!sessionId || !sessionToken) {
        return res.status(400).json({ error: "缺少会话凭证" });
      }
      const session = await getJSON(K.tutor(sessionId));
      if (!session || session.sessionToken !== sessionToken) {
        return res.status(404).json({ error: "会话已过期或不存在" });
      }
      const used = Number(session.followUpCount) || 0;
      const usedPhotos = Number(session.followUpPhotoCount) || 0;
      const maxTurns = Number(session.maxFollowUps) || MAX_FOLLOW_UPS;
      return res.status(200).json({
        sessionId: session.id,
        sessionToken: session.sessionToken,
        studentName: session.studentName || "",
        grade: session.grade || "",
        topic: session.topic || "数学讲题",
        problemSummary: session.problemSummary || "",
        thumbnail: session.thumbnail || "",
        messages: Array.isArray(session.messages) ? session.messages : [],
        followUpCount: used,
        remainingTurns: Math.max(0, maxTurns - used),
        maxFollowUps: maxTurns,
        remainingPhotos: Math.max(0, MAX_FOLLOWUP_PHOTOS - usedPhotos),
        maxFollowUpPhotos: MAX_FOLLOWUP_PHOTOS,
        revealedAnswer: Boolean(session.revealedAnswer),
      });
    }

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
      const grade = normalizeGrade(body.grade);
      const note = String(body.note || "").trim().slice(0, 300);

      const userPrompt =
        START_USER_INSTRUCTION +
        (grade ? `\n\n学生当前年级：${grade}` : "") +
        (note ? `\n\n学生补充说：${note}` : "");

      const aiRes = await chatText({
        messages: [
          { role: "system", content: buildSystemPrompt(grade) },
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
        grade,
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
        followUpPhotoCount: 0,
        maxFollowUps: MAX_FOLLOW_UPS,
        revealedAnswer: false,
        model: `${aiRes.provider}/${aiRes.model}`,
      };

      await saveSession(session);

      return res.status(200).json({
        sessionId: session.id,
        sessionToken: session.sessionToken,
        grade: session.grade,
        topic: session.topic,
        problemSummary: session.problemSummary,
        reply,
        messages: session.messages,
        followUpCount: 0,
        remainingTurns: MAX_FOLLOW_UPS,
        maxFollowUps: MAX_FOLLOW_UPS,
        remainingPhotos: MAX_FOLLOWUP_PHOTOS,
        maxFollowUpPhotos: MAX_FOLLOWUP_PHOTOS,
        revealedAnswer: false,
      });
    }

    // 2. 学生打字 / 附草稿图追问
    if (action === "chat") {
      const rl = await checkRateLimit(req, "tutor_chat", 20, 60);
      if (!rl.allowed) {
        return res.status(429).json({ error: "发送太快了，请思考几秒钟再追问" });
      }

      const sessionId = String(body.sessionId || "").trim();
      const sessionToken = String(body.sessionToken || "").trim();
      const message = String(body.message || "").trim().slice(0, 600);
      const rawDraftImg = typeof body.imageData === "string" ? body.imageData.trim() : "";

      if (!sessionId || !sessionToken) {
        return res.status(400).json({ error: "会话凭证缺失，请重新拍题" });
      }
      if (!message && !rawDraftImg) {
        return res.status(400).json({ error: "请输入你的想法，或拍一张草稿过程照片" });
      }
      if (rawDraftImg && rawDraftImg.length > MAX_IMAGE_CHARS) {
        return res.status(413).json({ error: "草稿图片体积过大，请换一张清晰小图重试" });
      }

      const session = await getJSON(K.tutor(sessionId));
      if (!session || session.sessionToken !== sessionToken) {
        return res.status(404).json({ error: "当前讲题会话已失效，请重新拍照提问" });
      }

      const maxTurns = Number(session.maxFollowUps) || MAX_FOLLOW_UPS;
      const used = Number(session.followUpCount) || 0;
      if (used >= maxTurns) {
        return res.status(400).json({
          error: `这道题已追问满 ${maxTurns} 轮。可以点下方查看完整解答，或直接拿去问彭老师。`,
          limitReached: true,
        });
      }

      const usedPhotos = Number(session.followUpPhotoCount) || 0;
      let draftDataUrl = "";
      if (rawDraftImg) {
        if (usedPhotos >= MAX_FOLLOWUP_PHOTOS) {
          return res.status(400).json({
            error: `这道题最多支持上传 ${MAX_FOLLOWUP_PHOTOS} 张草稿图，接下来可以直接打字追问。`,
          });
        }
        const mPrefix = rawDraftImg.match(/^data:([^;]+);base64,(.*)$/);
        const mt = mPrefix ? mPrefix[1] : (body.mediaType || "image/jpeg");
        const b64 = mPrefix ? mPrefix[2] : rawDraftImg;
        draftDataUrl = `data:${mt};base64,${b64}`;
      }

      const modelMsgs = buildModelMessages(session, message, draftDataUrl);
      const aiRes = await chatText({
        messages: modelMsgs,
        maxTokens: 8192,
        temperature: 0.25,
      });

      const now = Date.now();
      session.messages = Array.isArray(session.messages) ? session.messages : [];
      const userEntry = {
        role: "user",
        text: message || "【上传了手写草稿照片】",
        kind: "followup",
        ts: now - 1,
      };
      if (draftDataUrl) userEntry.image = draftDataUrl;

      session.messages.push(
        userEntry,
        { role: "assistant", text: aiRes.text, kind: "guide", ts: now }
      );
      session.followUpCount = used + 1;
      if (draftDataUrl) session.followUpPhotoCount = usedPhotos + 1;
      session.updatedAt = now;

      await saveSession(session);

      const nextPhotos = Number(session.followUpPhotoCount) || 0;
      return res.status(200).json({
        reply: aiRes.text,
        messages: session.messages,
        followUpCount: session.followUpCount,
        remainingTurns: Math.max(0, maxTurns - session.followUpCount),
        maxFollowUps: maxTurns,
        remainingPhotos: Math.max(0, MAX_FOLLOWUP_PHOTOS - nextPhotos),
        maxFollowUpPhotos: MAX_FOLLOWUP_PHOTOS,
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

      const maxTurns = Number(session.maxFollowUps) || MAX_FOLLOW_UPS;
      const usedPhotos = Number(session.followUpPhotoCount) || 0;

      if (session.revealedAnswer) {
        return res.status(200).json({
          alreadyRevealed: true,
          messages: session.messages || [],
          followUpCount: Number(session.followUpCount) || 0,
          remainingTurns: Math.max(0, maxTurns - (Number(session.followUpCount) || 0)),
          maxFollowUps: maxTurns,
          remainingPhotos: Math.max(0, MAX_FOLLOWUP_PHOTOS - usedPhotos),
          maxFollowUpPhotos: MAX_FOLLOWUP_PHOTOS,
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
        remainingTurns: Math.max(0, maxTurns - (Number(session.followUpCount) || 0)),
        maxFollowUps: maxTurns,
        remainingPhotos: Math.max(0, MAX_FOLLOWUP_PHOTOS - usedPhotos),
        maxFollowUpPhotos: MAX_FOLLOWUP_PHOTOS,
        revealedAnswer: true,
      });
    }

    return res.status(400).json({ error: "不支持的操作类型：" + action });
  } catch (err) {
    console.error("[tutor] 异常:", err?.message || err);
    return res.status(500).json({ error: err?.message || "讲题服务暂时出错，请稍后重试" });
  }
}
