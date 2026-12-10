// 教师后台本机登录凭证持久化（仅保存在当前浏览器 localStorage，各教师后台共用）
const TEACHER_PW_KEY = "xinwang_teacher_pw";

export function getSavedTeacherPassword() {
  try {
    return localStorage.getItem(TEACHER_PW_KEY) || "";
  } catch {
    return "";
  }
}

export function saveTeacherPassword(pw) {
  if (!pw) return;
  try {
    localStorage.setItem(TEACHER_PW_KEY, pw);
  } catch {}
}

export function clearSavedTeacherPassword() {
  try {
    localStorage.removeItem(TEACHER_PW_KEY);
  } catch {}
}
