// api/_gas.js - Lớp gọi Google Apps Script bảo mật phía máy chủ Vercel

function resolveGasUrl(grade) {
  const g = String(grade || '').trim();
  const map = {
    '6': process.env.GAS_URL_K6,
    '7': process.env.GAS_URL_K7,
    '8': process.env.GAS_URL_K8,
    '9': process.env.GAS_URL_K9
  };
  return (map[g] || process.env.GAS_WEBAPP_URL || '').trim();
}

export function setCors(res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
}

export async function callGas(payload, grade) {
  const secret = (process.env.EXAM_API_SECRET || '').trim();
  const url = resolveGasUrl(grade);

  if (!url) {
    return { status: 500, body: { ok: false, error: 'Chưa cấu hình URL Google Apps Script cho khối này' } };
  }
  if (!secret) {
    return { status: 500, body: { ok: false, error: 'Chưa cấu hình EXAM_API_SECRET trên Vercel' } };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, apiSecret: secret }),
      redirect: 'follow',
      signal: controller.signal
    });

    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      return {
        status: 502,
        body: { ok: false, error: 'Phản hồi từ GAS không phải JSON hợp lệ', raw: text.slice(0, 300) }
      };
    }
    return { status: response.ok ? 200 : response.status, body: json };
  } catch (err) {
    return {
      status: 504,
      body: { ok: false, error: err && err.name === 'AbortError' ? 'GAS phản hồi quá thời gian' : String(err) }
    };
  } finally {
    clearTimeout(timeout);
  }
}

export function stripExamAnswersForClient(data) {
  if (!data || !data.ok) return data;
  const mode = data?.exam?.mode;
  if (mode === 'practice') return data;

  const safeQuestions = Array.isArray(data.questions)
    ? data.questions.map(q => {
        const { correctAnswer, answer, explanation, solution, ...rest } = q || {};
        return rest;
      })
    : [];

  return { ...data, questions: safeQuestions };
}
