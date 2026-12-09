// 初二每日基础练 · 后端接口处理器（挂在 /api/tutor?scope=daily 下，零额外云函数名额）
// 支持：
//   GET  ?scope=daily&action=pack[&packId=...&studentName=...]   → 学生端获取 5 天解锁状态与本人已完成记录
//   GET  ?scope=daily&action=day&day=1[&packId=...&studentName=] → 学生端获取当天脱敏题目（已交卷则直接返回复盘）
//   POST { scope:"daily", action:"daily_submit", packId, day, studentName, answers, durationSec } → 交卷判分并存档首次成绩
//   GET  ?scope=daily&action=teacher&password=...[&packId=...]   → 教师后台：全部学生完成矩阵 + 错题统计 + 5天完整题库预览
//   DELETE { scope:"daily", id, password[, packId] }             → 教师后台删除单条测试/历史提交

import { guardTeacher } from "./auth.js";
import { checkRateLimit } from "./ratelimit.js";
import { K, redisCmd, redisPipe, getJSON } from "./store.js";
import {
  DEFAULT_DAILY_PACK_ID,
  getDailyPack,
  getBeijingDateStr,
  sanitizeDayForStudent,
  gradeDaySubmission,
} from "./dailyQuizData.js";

const DAILY_TTL_SEC = 180 * 24 * 3600;

function normalizeStudentKey(name) {
  return String(name || "")
    .trim()
    .replace(/\s+/g, "")
    .slice(0, 20);
}

function makeSubId(day, normName) {
  return `d${day}_${encodeURIComponent(normName)}`;
}

export async function handleDailyQuiz(req, res) {
  try {
    const packId = String(req.query?.packId || req.body?.packId || DEFAULT_DAILY_PACK_ID);
    const pack = getDailyPack(packId);
    const today = getBeijingDateStr();

    // ── GET ──
    if (req.method === "GET") {
      const action = String(req.query?.action || "pack");

      // 1. 教师后台总览（密码校验）
      if (action === "teacher") {
        const password = req.query?.password;
        if (!guardTeacher(req, res, password)) return;

        const ids = await redisCmd(["ZREVRANGE", K.dailyIdx(pack.id), "0", "499"]).catch(() => []);
        const records = [];
        if (ids && ids.length > 0) {
          const rawList = await redisCmd(["HMGET", K.dailySum(pack.id), ...ids]).catch(() => []);
          (rawList || []).forEach((r) => {
            if (!r) return;
            try {
              records.push(typeof r === "string" ? JSON.parse(r) : r);
            } catch (_) {}
          });
        }

        // 顺带查单条详情（如果指定了 id）
        if (req.query?.id) {
          const detail = await getJSON(K.dailySub(pack.id, String(req.query.id)));
          if (!detail) return res.status(404).json({ error: "未找到该条练习记录" });
          return res.status(200).json({ value: detail });
        }

        return res.status(200).json({
          today,
          pack: {
            id: pack.id,
            title: pack.title,
            subtitle: pack.subtitle,
            days: pack.days, // 教师端可见全部 5 天完整题目、答案与解析
          },
          records,
        });
      }

      // 2. 学生端：拉取 5 天日程状态
      if (action === "pack") {
        const studentName = normalizeStudentKey(req.query?.studentName || "");
        const subMap = {};

        if (studentName) {
          const subIds = pack.days.map((d) => makeSubId(d.day, studentName));
          const rawSubs = await redisCmd(["HMGET", K.dailySum(pack.id), ...subIds]).catch(() => []);
          (rawSubs || []).forEach((r, idx) => {
            if (!r) return;
            try {
              const obj = typeof r === "string" ? JSON.parse(r) : r;
              subMap[pack.days[idx].day] = obj;
            } catch (_) {}
          });
        }

        const days = pack.days.map((d) => {
          const unlocked = today >= d.unlockDate;
          const isToday = today === d.unlockDate;
          const sub = subMap[d.day] || null;
          let state = "locked";
          if (sub) state = "done";
          else if (isToday) state = "today";
          else if (unlocked) state = "overdue";
          return {
            day: d.day,
            unlockDate: d.unlockDate,
            label: d.label,
            dateLabel: d.dateLabel,
            topic: d.topic,
            questionCount: d.questions.length,
            unlocked,
            isToday,
            state,
            submission: sub
              ? {
                  correctCount: sub.correctCount,
                  wrongCount: sub.wrongCount,
                  totalCount: sub.totalCount,
                  durationSec: sub.durationSec,
                  submittedAt: sub.submittedAt,
                  onTime: sub.onTime,
                }
              : null,
          };
        });

        return res.status(200).json({
          today,
          pack: {
            id: pack.id,
            title: pack.title,
            subtitle: pack.subtitle,
          },
          days,
        });
      }

      // 3. 学生端：拉取某一天题目（未解锁拦截；已交卷则直接返回完整复盘结果）
      if (action === "day") {
        const dayNum = Number(req.query?.day);
        const dayObj = pack.days.find((d) => d.day === dayNum);
        if (!dayObj) return res.status(404).json({ error: "未找到该天的练习" });
        if (today < dayObj.unlockDate) {
          return res.status(403).json({
            error: `第 ${dayObj.day} 天练习将于 ${dayObj.dateLabel} 零点自动解锁`,
            unlockDate: dayObj.unlockDate,
          });
        }

        const studentName = normalizeStudentKey(req.query?.studentName || "");
        if (studentName) {
          const subId = makeSubId(dayObj.day, studentName);
          const existing = await getJSON(K.dailySub(pack.id, subId));
          if (existing) {
            return res.status(200).json({
              today,
              mode: "review",
              day: sanitizeDayForStudent(dayObj),
              result: existing,
            });
          }
        }

        return res.status(200).json({
          today,
          mode: "quiz",
          day: sanitizeDayForStudent(dayObj),
        });
      }

      return res.status(400).json({ error: "不支持的查询动作" });
    }

    // ── POST：交卷判分（首次提交存档，重复提交仅当堂自测不覆盖首次成绩） ──
    if (req.method === "POST") {
      const rl = await checkRateLimit(req, "daily", 30, 60);
      if (!rl.allowed) {
        return res.status(429).json({ error: "提交过于频繁，请稍候片刻再试" });
      }

      const body = req.body || {};
      const action = String(body.action || "daily_submit");
      if (action !== "daily_submit") {
        return res.status(400).json({ error: "不支持的提交动作" });
      }

      const studentName = normalizeStudentKey(body.studentName);
      if (!studentName) {
        return res.status(400).json({ error: "请先填写学生姓名再交卷" });
      }

      const dayNum = Number(body.day);
      const dayObj = pack.days.find((d) => d.day === dayNum);
      if (!dayObj) {
        return res.status(404).json({ error: "未找到对应日期的练习" });
      }
      if (today < dayObj.unlockDate) {
        return res.status(403).json({ error: "该天练习尚未解锁" });
      }

      const graded = gradeDaySubmission(dayObj, body.answers || {});
      const now = Date.now();
      const durationSec = Math.max(1, Math.min(7200, Math.round(Number(body.durationSec) || 0)));
      const subId = makeSubId(dayObj.day, studentName);
      const existing = await getJSON(K.dailySub(pack.id, subId));

      // 如果已经有首次提交：保留老师后台看到的首次成绩，不覆盖，只返回本次自测结果并递增 retryCount
      if (existing) {
        const updatedExisting = {
          ...existing,
          retryCount: (Number(existing.retryCount) || 0) + 1,
          lastRetryAt: now,
        };
        const sumObj = {
          id: subId,
          packId: pack.id,
          day: dayObj.day,
          dayLabel: dayObj.label,
          dateLabel: dayObj.dateLabel,
          topic: dayObj.topic,
          studentName,
          correctCount: existing.correctCount,
          wrongCount: existing.wrongCount,
          totalCount: existing.totalCount,
          durationSec: existing.durationSec,
          onTime: existing.onTime,
          submittedAt: existing.submittedAt,
          submittedDate: existing.submittedDate,
          retryCount: updatedExisting.retryCount,
          wrongQuestionIds: (existing.details || []).filter((d) => !d.correct).map((d) => d.id),
          wrongTags: (existing.details || []).filter((d) => !d.correct).map((d) => d.tag),
        };
        await redisPipe([
          ["SET", K.dailySub(pack.id, subId), JSON.stringify(updatedExisting)],
          ["EXPIRE", K.dailySub(pack.id, subId), String(DAILY_TTL_SEC)],
          ["HSET", K.dailySum(pack.id), subId, JSON.stringify(sumObj)],
        ]).catch(() => {});

        return res.status(200).json({
          isRetry: true,
          firstSubmission: {
            correctCount: existing.correctCount,
            totalCount: existing.totalCount,
          },
          result: {
            id: subId,
            day: dayObj.day,
            studentName,
            durationSec,
            submittedAt: now,
            submittedDate: today,
            onTime: existing.onTime,
            ...graded,
          },
        });
      }

      // 首次提交：完整存档
      const onTime = today === dayObj.unlockDate;
      const fullRecord = {
        id: subId,
        packId: pack.id,
        day: dayObj.day,
        dayLabel: dayObj.label,
        dateLabel: dayObj.dateLabel,
        topic: dayObj.topic,
        studentName,
        durationSec,
        onTime,
        submittedAt: now,
        submittedDate: today,
        retryCount: 0,
        ...graded,
      };
      const summary = {
        id: subId,
        packId: pack.id,
        day: dayObj.day,
        dayLabel: dayObj.label,
        dateLabel: dayObj.dateLabel,
        topic: dayObj.topic,
        studentName,
        correctCount: graded.correctCount,
        wrongCount: graded.wrongCount,
        totalCount: graded.totalCount,
        durationSec,
        onTime,
        submittedAt: now,
        submittedDate: today,
        retryCount: 0,
        wrongQuestionIds: graded.details.filter((d) => !d.correct).map((d) => d.id),
        wrongTags: graded.details.filter((d) => !d.correct).map((d) => d.tag),
      };

      await redisPipe([
        ["SET", K.dailySub(pack.id, subId), JSON.stringify(fullRecord)],
        ["EXPIRE", K.dailySub(pack.id, subId), String(DAILY_TTL_SEC)],
        ["ZADD", K.dailyIdx(pack.id), String(now), subId],
        ["HSET", K.dailySum(pack.id), subId, JSON.stringify(summary)],
      ]);

      return res.status(200).json({
        isRetry: false,
        result: fullRecord,
      });
    }

    // ── DELETE：教师后台删除单条记录（方便清理测试记录） ──
    if (req.method === "DELETE") {
      const body = req.body || {};
      if (!guardTeacher(req, res, body.password || req.query?.password)) return;
      const id = String(body.id || req.query?.id || "").trim();
      if (!id) return res.status(400).json({ error: "缺少记录 ID" });

      await redisPipe([
        ["DEL", K.dailySub(pack.id, id)],
        ["ZREM", K.dailyIdx(pack.id), id],
        ["HDEL", K.dailySum(pack.id), id],
      ]);
      return res.status(200).json({ ok: true, id });
    }

    return res.status(405).json({ error: "Method not allowed" });
  } catch (e) {
    console.error("[daily] 接口异常:", e);
    return res.status(500).json({ error: "每日练习服务异常: " + (e?.message || "未知错误") });
  }
}
