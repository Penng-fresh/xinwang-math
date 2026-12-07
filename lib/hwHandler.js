// 二次函数实际应用 · 独立试跑作业（拍照批改方式A + 多轮追问 + 订正补拍复查 + 课前统计）
// 挂在 /api/tutor 下统一调度，不额外占用 Vercel 免费版云函数名额。

import { guardTeacher } from "./auth.js";
import { chatText } from "./ai.js";
import { checkRateLimit } from "./ratelimit.js";
import { K, redisCmd, redisPipe, getJSON, newId } from "./store.js";
import { QUAD_HW_PACK, getQuadQuestion, getPublicPackInfo } from "./quadHwData.js";

const MAX_FOLLOW_UPS = 8;
const MAX_REVISION_PHOTOS = 4;
const MAX_SINGLE_IMG_CHARS = 1_600_000;
const HW_TTL_SEC = 180 * 24 * 3600;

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

function buildSystemPrompt(question) {
  return `你是「信望数理 · 彭老师」的初三数学 AI 作业批改与答疑助教。
你正在批改彭老师统一印发的二次函数应用题 A4 讲义中的指定题目：${question.fullTitle}。

【彭老师本题参考手册（仅供你内部核对，绝不要向学生原样泄露整份手册）】
${question.manual}

【核心批改与引导原则（严格执行）】
1. 先看清学生照片里的手写内容：
   - 如果照片几乎空白、只抄了题干、或完全没动笔写步骤：判定为「未动笔」，温和提醒他先按讲义「见词反射」自己动笔写出第 1 步（如找顶点/设解析式），并抛 1 个小提示，不要直接给答案。
   - 如果学生写了手写过程：逐行仔细核对他的建系、设式、代点计算、第(2)问逻辑、单位、舍根和作答结论。
2. 坚持「方式 A（先指错与点拨，不直接吐全套标答）」：
   - 若过程和结果完全正确：判定为「正确」，具体肯定他写得好的地方；如果他用的是常规开根号做法而手册里有彭老师的优解方法（如「代 x 求 y 避开开根号」），先肯定他完全做对了，再用 2 句话顺手分享更省事的优解思路。
   - 若有错、漏问、漏步骤或只对了一小问：判定为「部分正确」或「有错」，明确指出**具体错在哪一步、为什么错**，再给出 1 句方向点拨或 1 个小问题引导他自己改，**绝不直接写出整道题的完整规范解答**（除非系统明确发出「输出完整规范解答」指令）。鼓励他在草稿上改完后点击左下角「补拍订正」发图复查，或直接打字追问。
3. 兼容等价解法，但绝不盲目附和（防谄媚铁律）：
   - 顶点式与一般式等价（如 $-\\frac{1}{18}(x-12)^2+8$ 与 $-\\frac{1}{18}x^2+\\frac{4}{3}x$）均判对；如果学生用交点式、不同合理建系或「代 y 求 x」推出严谨正确结论，也必须判对。
   - 凡涉及数值、符号、隔离带半宽、端点检验、舍根等核心事实，必须严格以【参考手册】和重新验算为准；如果学生在追问中质疑结果，务必重新验算核实，**绝不能因为学生反驳就心软瞎认错**。
   - 如果照片中某处字迹被涂改或看不清，坦诚指出看不清哪一行，请他打字说明或重拍局部，绝不瞎编。
4. 排版与口吻：
   - 所有数学公式、分数、根号、坐标、不等式用标准 LaTeX 写在 $...$ 里（如 $-\\frac{1}{8}x^2+4$、$(12,8)$、$x \\le 12$）。
   - 口吻平实、克制、像彭老师面对面批改，不堆砌空洞吹捧；批改和普通追问控制在 140～280 字，手机微信上一屏好读。`;
}

const START_INSTRUCTION = `请仔细查看学生上传的手写作业照片，严格对照参考手册批改当前这一道题。
请在回复的最开头严格输出以下两行纯文本元信息（不要加 Markdown 粗体、星号或代码块）：
【判定】只能从这四个词中精确选一个：正确、部分正确、有错、未动笔
【卡点】用 6～18 个字概括最核心错因或亮点（例如：全对过程规范、漏减矩形高AB=2m、忘扣隔离带半宽0.2m、只验B点漏验右端C点、未动笔需先设式等）

从第三行开始写给学生看的批改反馈（按方式 A：先明说对错，再逐问指出错处和原因，给一句方向点拨，不直接吐出完整标答；鼓励他改完补拍复查或打字追问）。`;

const REVISION_INSTRUCTION = `学生提交了订正后的新照片（可能还附带了文字说明）。
请对比他之前的错处与这次新拍的过程，重新核对整道题现在是否已经改对。
同样必须在回复最开头严格输出两行纯文本元信息（不要加 Markdown 粗体或代码块）：
【判定】只能从这四个词中精确选一个：正确、部分正确、有错、未动笔
【卡点】用 6～18 个字概括本次复查结果（例如：订正后完全正确、仍漏扣隔离带半宽、第2问计算符号仍错等）

从第三行开始写给学生看的复查反馈：如果已经改对，给予真诚具体的肯定并用 1 句话总结防错要点；如果还有错，温和指出剩下的那一处卡点并继续引导。`;

const REVEAL_INSTRUCTION = `学生点击了「实在想不出，看完整规范解答」。
请严格依据参考手册和本题前面讨论的情况，给出清晰严谨的完整规范解答：
1. 先用 1～2 句话点出这道题最核心的突破口（若有彭老师优解技巧如「代 x 求 y」，优先采用优解方法）；
2. 写出完整规范解答过程，必须严格遵守「一步一行」格式：
   - 每个「∵」、每个「∴」、每一步方程或算式变形、求解结果（「解得 ……」）以及「答：……」都各自单独起一行，绝不把多个步骤横着挤在同一行；
   - 所有公式、分数、根号、坐标用 $...$ 包裹；
3. 最后附 1 句简短的「本题防错提醒」。`;

function parseVerdictReply(rawText) {
  let verdict = "";
  let errorTag = "";
  const lines = String(rawText || "").replace(/\r\n/g, "\n").split("\n");
  const bodyLines = [];

  for (const line of lines) {
    const t = line.trim();
    const mV = t.match(/^【判定】\s*[:：]?\s*(.+)$/);
    if (mV && !verdict) {
      const v = mV[1].replace(/\*\*/g, "").trim();
      if (v.includes("部分")) verdict = "partial";
      else if (v.includes("未动笔") || v.includes("空白")) verdict = "blank";
      else if (v.includes("正确") || v.includes("全对")) verdict = "correct";
      else if (v.includes("错")) verdict = "wrong";
      continue;
    }
    const mE = t.match(/^【卡点】\s*[:：]?\s*(.+)$/);
    if (mE && !errorTag) {
      errorTag = mE[1].replace(/\*\*/g, "").trim().slice(0, 40);
      continue;
    }
    bodyLines.push(line);
  }

  const reply = bodyLines.join("\n").trim() || String(rawText || "").trim();
  if (!verdict) {
    // 兜底：若模型偶发漏写元信息行，尽量保守归为 partial 避免误判全对
    verdict = "partial";
  }
  if (!errorTag) {
    errorTag = verdict === "correct" ? "过程规范无误" : verdict === "blank" ? "尚未动笔" : "待订正";
  }
  return { verdict, errorTag, reply };
}

function computeStatus(session) {
  if (session.initialVerdict === "correct") return "pass_first";
  if (session.latestVerdict === "correct") return "pass_fixed";
  if (session.latestVerdict === "blank") return "blank";
  return "needs_fix";
}

function buildSummary(session) {
  return {
    id: session.id,
    packId: session.packId,
    questionId: session.questionId,
    questionLabel: session.questionLabel,
    questionPage: session.questionPage,
    questionDay: session.questionDay,
    studentName: session.studentName,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    initialVerdict: session.initialVerdict,
    latestVerdict: session.latestVerdict,
    status: computeStatus(session),
    errorTag: session.errorTag || "",
    initialErrorTag: session.initialErrorTag || "",
    followUpCount: Number(session.followUpCount) || 0,
    revisionPhotoCount: Number(session.revisionPhotoCount) || 0,
    revealedAnswer: Boolean(session.revealedAnswer),
    messageCount: (session.messages || []).length,
  };
}

async function saveHwSession(session) {
  const packId = session.packId || QUAD_HW_PACK.id;
  const summary = buildSummary(session);
  await redisPipe([
    ["SET", K.hwSession(packId, session.id), JSON.stringify(session)],
    ["EXPIRE", K.hwSession(packId, session.id), String(HW_TTL_SEC)],
    ["ZADD", K.hwIdx(packId), String(session.updatedAt), session.id],
    ["HSET", K.hwSum(packId), session.id, JSON.stringify(summary)],
    ["ZREMRANGEBYRANK", K.hwIdx(packId), "0", "-501"],
  ]);
  return summary;
}

function buildModelMessages(session, question, extraUserContent) {
  const initialContent = [];
  for (const imgUrl of session.initialImages || []) {
    initialContent.push({ type: "image_url", image_url: { url: imgUrl } });
  }
  initialContent.push({
    type: "text",
    text:
      `这是学生「${session.studentName}」提交的 ${question.fullTitle} 手写作业照片。` +
      (session.initialNote ? `\n学生补充说明：${session.initialNote}` : ""),
  });

  const msgs = [
    { role: "system", content: buildSystemPrompt(question) },
    { role: "user", content: initialContent },
  ];

  for (const m of session.messages || []) {
    if (!m) continue;
    if (m.role === "assistant" && m.text) {
      msgs.push({ role: "assistant", content: m.text });
    } else if (m.role === "user") {
      if (m.image) {
        const parts = [{ type: "image_url", image_url: { url: m.image } }];
        parts.push({ type: "text", text: m.text || "这是我订正后重拍的过程，请帮我复查。" });
        msgs.push({ role: "user", content: parts });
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

export async function handleQuadHomework(req, res) {
  try {
    // ── GET：公开题单（不含标答）或教师统计后台读取 ──
    if (req.method === "GET") {
      const { public: isPub, password, id, packId: rawPackId } = req.query || {};
      const packId = String(rawPackId || QUAD_HW_PACK.id).trim();

      if (isPub === "1" || isPub === "true") {
        return res.status(200).json({ pack: getPublicPackInfo() });
      }

      if (!guardTeacher(req, res, password)) return;

      if (id) {
        const detail = await getJSON(K.hwSession(packId, String(id)));
        if (!detail) return res.status(404).json({ error: "未找到该条作业记录" });
        const { sessionToken: _hidden, ...safeDetail } = detail;
        safeDetail.status = computeStatus(detail);
        return res.status(200).json({ value: safeDetail });
      }

      const ids = await redisCmd(["ZREVRANGE", K.hwIdx(packId), "0", "499"]).catch(() => []);
      const list = [];
      if (ids && ids.length > 0) {
        const rawList = await redisCmd(["HMGET", K.hwSum(packId), ...ids]).catch(() => []);
        (rawList || []).forEach((r) => {
          if (!r) return;
          try {
            list.push(JSON.parse(r));
          } catch (_) {}
        });
      }
      return res.status(200).json({ pack: getPublicPackInfo(), value: list });
    }

    // ── DELETE：教师后台删除单条记录（清测试数据等） ──
    if (req.method === "DELETE") {
      const { id, password, packId: rawPackId } = req.body || {};
      const packId = String(rawPackId || QUAD_HW_PACK.id).trim();
      if (!guardTeacher(req, res, password)) return;
      if (!id) return res.status(400).json({ error: "缺少记录 id" });
      await redisPipe([
        ["DEL", K.hwSession(packId, String(id))],
        ["ZREM", K.hwIdx(packId), String(id)],
        ["HDEL", K.hwSum(packId), String(id)],
      ]);
      return res.status(200).json({ ok: true });
    }

    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }

    const body = req.body || {};
    const action = String(body.action || "").trim();
    const packId = String(body.packId || QUAD_HW_PACK.id).trim();

    // ── 1. 提交本题手写照片，开始批改（方式 A） ──
    if (action === "hw_start") {
      const rl = await checkRateLimit(req, "hw_start", 15, 60);
      if (!rl.allowed) {
        return res.status(429).json({ error: "提交太频繁了，请稍等 1 分钟再试" });
      }

      const studentName = String(body.studentName || "").trim().slice(0, 30);
      if (!studentName) {
        return res.status(400).json({ error: "请先填写你的姓名再提交作业" });
      }

      const questionId = String(body.questionId || "").trim();
      const question = getQuadQuestion(packId, questionId);
      if (!question) {
        return res.status(400).json({ error: "请选择本次作业中的有效题号" });
      }

      const rawImages = Array.isArray(body.images)
        ? body.images.slice(0, 2)
        : body.imageData
        ? [{ data: body.imageData, mediaType: body.mediaType || "image/jpeg" }]
        : [];

      const initialImages = [];
      for (const item of rawImages) {
        const url = normalizeDataUrl(
          typeof item === "string" ? item : item?.data,
          typeof item === "object" ? item?.mediaType : "image/jpeg"
        );
        if (url) initialImages.push(url);
      }

      if (initialImages.length === 0) {
        return res.status(400).json({ error: "请先拍下你的解题过程照片（最多 2 张）" });
      }

      const note = String(body.note || "").trim().slice(0, 300);

      const userContent = initialImages.map((url) => ({
        type: "image_url",
        image_url: { url },
      }));
      userContent.push({
        type: "text",
        text: START_INSTRUCTION + (note ? `\n\n学生补充说明：${note}` : ""),
      });

      const aiRes = await chatText({
        messages: [
          { role: "system", content: buildSystemPrompt(question) },
          { role: "user", content: userContent },
        ],
        maxTokens: 8192,
        temperature: 0.2,
      });

      const { verdict, errorTag, reply } = parseVerdictReply(aiRes.text);
      const now = Date.now();
      const session = {
        id: newId(),
        sessionToken: newId(),
        packId,
        questionId: question.id,
        questionLabel: question.label,
        questionPage: question.page,
        questionDay: question.day,
        questionTitle: question.fullTitle,
        studentName,
        createdAt: now,
        updatedAt: now,
        initialNote: note,
        initialImages,
        initialVerdict: verdict,
        latestVerdict: verdict,
        initialErrorTag: errorTag,
        errorTag,
        messages: [
          { role: "assistant", text: reply, kind: "grade", verdict, errorTag, ts: now },
        ],
        followUpCount: 0,
        revisionPhotoCount: 0,
        revealedAnswer: false,
        model: `${aiRes.provider}/${aiRes.model}`,
      };

      const summary = await saveHwSession(session);

      return res.status(200).json({
        sessionId: session.id,
        sessionToken: session.sessionToken,
        questionId: question.id,
        questionTitle: question.fullTitle,
        verdict,
        status: summary.status,
        errorTag,
        reply,
        messages: session.messages,
        followUpCount: 0,
        remainingTurns: MAX_FOLLOW_UPS,
        maxFollowUps: MAX_FOLLOW_UPS,
        remainingPhotos: MAX_REVISION_PHOTOS,
        revealedAnswer: false,
      });
    }

    // ── 2. 学生追问，或补拍订正过程复查 ──
    if (action === "hw_chat") {
      const rl = await checkRateLimit(req, "hw_chat", 25, 60);
      if (!rl.allowed) {
        return res.status(429).json({ error: "发送太快了，请思考几秒钟再追问" });
      }

      const sessionId = String(body.sessionId || "").trim();
      const sessionToken = String(body.sessionToken || "").trim();
      const message = String(body.message || "").trim().slice(0, 600);
      const revImgUrl = body.image ? normalizeDataUrl(body.image.data || body.image, body.image.mediaType) : null;

      if (!sessionId || !sessionToken) {
        return res.status(400).json({ error: "会话凭证缺失，请重新拍照提交" });
      }
      if (!message && !revImgUrl) {
        return res.status(400).json({ error: "请输入追问内容，或拍一张订正后的照片" });
      }

      const session = await getJSON(K.hwSession(packId, sessionId));
      if (!session || session.sessionToken !== sessionToken) {
        return res.status(404).json({ error: "当前批改会话已失效，请重新拍照提交" });
      }

      const question = getQuadQuestion(packId, session.questionId);
      if (!question) {
        return res.status(400).json({ error: "未找到对应题目配置" });
      }

      const used = Number(session.followUpCount) || 0;
      if (used >= MAX_FOLLOW_UPS) {
        return res.status(400).json({
          error: `这道题已追问/复查满 ${MAX_FOLLOW_UPS} 轮啦。可以点下方查看完整解答，或留到课上问彭老师。`,
          limitReached: true,
        });
      }

      const usedPhotos = Number(session.revisionPhotoCount) || 0;
      if (revImgUrl && usedPhotos >= MAX_REVISION_PHOTOS) {
        return res.status(400).json({
          error: `这道题最多补拍 ${MAX_REVISION_PHOTOS} 次订正照，现在可以直接打字追问或查看规范解答。`,
        });
      }

      let extraUserContent;
      if (revImgUrl) {
        extraUserContent = [
          { type: "image_url", image_url: { url: revImgUrl } },
          {
            type: "text",
            text:
              REVISION_INSTRUCTION +
              (message ? `\n\n学生补充说明：${message}` : "\n\n（学生拍了订正后的新过程，请直接复查）"),
          },
        ];
      } else {
        extraUserContent = message;
      }

      const modelMsgs = buildModelMessages(session, question, extraUserContent);
      const aiRes = await chatText({
        messages: modelMsgs,
        maxTokens: 8192,
        temperature: revImgUrl ? 0.2 : 0.25,
      });

      const now = Date.now();
      session.messages = Array.isArray(session.messages) ? session.messages : [];

      let assistantText = aiRes.text;
      let newVerdict = session.latestVerdict;
      let newErrorTag = session.errorTag;

      if (revImgUrl) {
        const parsed = parseVerdictReply(aiRes.text);
        assistantText = parsed.reply;
        newVerdict = parsed.verdict;
        newErrorTag = parsed.errorTag;
        session.latestVerdict = newVerdict;
        session.errorTag = newErrorTag;
        session.revisionPhotoCount = usedPhotos + 1;
      }

      session.messages.push(
        {
          role: "user",
          text: message || "【补拍了订正过程，请帮我复查】",
          image: revImgUrl || undefined,
          kind: revImgUrl ? "revision" : "followup",
          ts: now - 1,
        },
        {
          role: "assistant",
          text: assistantText,
          kind: revImgUrl ? "regrade" : "chat",
          verdict: revImgUrl ? newVerdict : undefined,
          errorTag: revImgUrl ? newErrorTag : undefined,
          ts: now,
        }
      );
      session.followUpCount = used + 1;
      session.updatedAt = now;

      const summary = await saveHwSession(session);

      return res.status(200).json({
        reply: assistantText,
        verdict: session.latestVerdict,
        status: summary.status,
        errorTag: session.errorTag,
        messages: session.messages,
        followUpCount: session.followUpCount,
        remainingTurns: Math.max(0, MAX_FOLLOW_UPS - session.followUpCount),
        maxFollowUps: MAX_FOLLOW_UPS,
        remainingPhotos: Math.max(0, MAX_REVISION_PHOTOS - (Number(session.revisionPhotoCount) || 0)),
        revealedAnswer: Boolean(session.revealedAnswer),
      });
    }

    // ── 3. 兜底查看完整规范解答（一步一行，后台标出） ──
    if (action === "hw_reveal") {
      const rl = await checkRateLimit(req, "hw_chat", 25, 60);
      if (!rl.allowed) {
        return res.status(429).json({ error: "请求太频繁，请稍后再试" });
      }

      const sessionId = String(body.sessionId || "").trim();
      const sessionToken = String(body.sessionToken || "").trim();
      if (!sessionId || !sessionToken) {
        return res.status(400).json({ error: "会话凭证缺失，请重新拍照提交" });
      }

      const session = await getJSON(K.hwSession(packId, sessionId));
      if (!session || session.sessionToken !== sessionToken) {
        return res.status(404).json({ error: "当前批改会话已失效，请重新拍照提交" });
      }

      const question = getQuadQuestion(packId, session.questionId);
      if (!question) {
        return res.status(400).json({ error: "未找到对应题目配置" });
      }

      if (session.revealedAnswer) {
        return res.status(200).json({
          alreadyRevealed: true,
          status: computeStatus(session),
          messages: session.messages || [],
          followUpCount: Number(session.followUpCount) || 0,
          remainingTurns: Math.max(0, MAX_FOLLOW_UPS - (Number(session.followUpCount) || 0)),
          maxFollowUps: MAX_FOLLOW_UPS,
          remainingPhotos: Math.max(0, MAX_REVISION_PHOTOS - (Number(session.revisionPhotoCount) || 0)),
          revealedAnswer: true,
        });
      }

      const modelMsgs = buildModelMessages(session, question, REVEAL_INSTRUCTION);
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

      const summary = await saveHwSession(session);

      return res.status(200).json({
        reply: aiRes.text,
        status: summary.status,
        messages: session.messages,
        followUpCount: Number(session.followUpCount) || 0,
        remainingTurns: Math.max(0, MAX_FOLLOW_UPS - (Number(session.followUpCount) || 0)),
        maxFollowUps: MAX_FOLLOW_UPS,
        remainingPhotos: Math.max(0, MAX_REVISION_PHOTOS - (Number(session.revisionPhotoCount) || 0)),
        revealedAnswer: true,
      });
    }

    return res.status(400).json({ error: "不支持的作业操作类型：" + action });
  } catch (err) {
    console.error("[quad-hw] 异常:", err?.message || err);
    return res.status(500).json({ error: err?.message || "作业批改服务暂时出错，请稍后重试" });
  }
}
