// api/grade.js
import fs from 'fs';
import path from 'path';
import { callGas, setCors } from './_gas.js';

function normalizeAnswer(val) {
  return String(val ?? '').trim().toLowerCase().replace(/\s+/g, '');
}

function readLocalAnswerKey() {
  const answerPath = path.join(process.cwd(), 'private_answers', 'dap_an_server.json');
  if (!fs.existsSync(answerPath)) return null;
  const raw = fs.readFileSync(answerPath, 'utf8');
  const parsed = JSON.parse(raw);
  const items = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.answers) ? parsed.answers : []);
  return items;
}

function gradeWithLocalKey(answers = {}) {
  const keyItems = readLocalAnswerKey();
  if (!keyItems || !keyItems.length) return null;

  let totalWeight = 0;
  let earnedWeight = 0;
  const wrongQuestions = [];
  const details = {};

  keyItems.forEach((item, idx) => {
    const qId = String(item.id ?? idx + 1);
    const studentAns = answers[qId] ?? answers[idx] ?? null;

    if (Array.isArray(item.statements) && item.statements.length) {
      const stMap = studentAns && typeof studentAns === 'object' ? studentAns : {};
      let correctSub = 0;
      item.statements.forEach((st) => {
        totalWeight += 1;
        const expected = Boolean(st.correct);
        const given = Boolean(stMap[st.id]);
        if (expected === given) {
          earnedWeight += 1;
          correctSub += 1;
        }
      });
      const isFull = correctSub === item.statements.length;
      details[qId] = {
        correct: isFull,
        partial: `${correctSub}/${item.statements.length}`,
        explanation: item.explanation || ''
      };
      if (!isFull) wrongQuestions.push(qId);
      return;
    }

    totalWeight += 1;
    const isCorrect = normalizeAnswer(studentAns) !== '' &&
      normalizeAnswer(studentAns) === normalizeAnswer(item.correctAnswer);

    if (isCorrect) earnedWeight += 1;
    else wrongQuestions.push(qId);

    details[qId] = {
      correct: isCorrect,
      explanation: item.explanation || ''
    };
  });

  const totalQuestions = keyItems.length;
  const score = totalWeight > 0 ? Number(((earnedWeight / totalWeight) * 10).toFixed(2)) : 0;

  return {
    ok: true,
    source: 'local_private_answers',
    score,
    totalQuestions,
    wrongQuestions,
    details
  };
}

async function syncLocalResultToSheet(body, localResult) {
  const studentName = String(body.studentName || '').trim();
  const grade = String(body.grade || '8').trim();
  if (!studentName && !grade) {
    return { ok: false, skipped: true, error: 'Thiếu studentName và grade' };
  }

  const wrongLabels = (localResult.wrongQuestions || []).map((q) =>
    String(q).startsWith('Câu') ? String(q) : `Câu ${q}`
  );

  const topicTitle = String(
    body.topicTitle ||
      body.topicName ||
      body.sheetName ||
      body.testTitle ||
      'test-de kttx toán 8'
  ).trim() || 'test-de kttx toán 8';

  const totalQ = Number(localResult.totalQuestions || body.totalQuestions || body.totalQ || 10);
  const scoreFormatted = `${String(localResult.score ?? '').replace('.', ',')}/10`;

  try {
    const gasRes = await callGas(
      {
        action: 'legacy_submit',
        timestamp: body.timestamp,
        grade,
        studentClass: String(body.studentClass || '').trim(),
        studentName,
        topicTitle,
        score: scoreFormatted,
        totalQuestions: totalQ,
        durationSec: Number(body.durationSec ?? body.duration ?? body.timeSpent ?? 0),
        wrongQuestions: wrongLabels
      },
      grade
    );
    return {
      ok: Boolean(gasRes?.body?.ok),
      sheet: gasRes?.body?.sheet || topicTitle,
      error: gasRes?.body?.error || null,
      status: gasRes?.status || null
    };
  } catch (err) {
    return {
      ok: false,
      sheet: topicTitle,
      error: err && err.message ? err.message : String(err)
    };
  }
}

export default async function handler(req, res) {
  setCors(res);

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Chỉ hỗ trợ phương thức POST' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const normalizedBody = {
    ...body,
    grade: String(body.grade || '8').trim(),
    topicTitle:
      String(
        body.topicTitle ||
          body.topicName ||
          body.sheetName ||
          body.testTitle ||
          'test-de kttx toán 8'
      ).trim() || 'test-de kttx toán 8'
  };

  const attemptId = String(normalizedBody.attemptId || normalizedBody.attemptToken || '').trim();
  const isSecureAttempt = Boolean(attemptId);

  // Chấm trực tiếp từ private_answers/dap_an_server.json nếu yêu cầu source: 'local'
  if (isSecureAttempt && normalizedBody.source === 'local') {
    try {
      const localResult = gradeWithLocalKey(normalizedBody.answers || {});
      if (localResult) {
        const sheetSync = await syncLocalResultToSheet(normalizedBody, localResult);
        return res.status(200).json({ ...localResult, sheetSync });
      }
      return res.status(404).json({ ok: false, error: 'Không tìm thấy private_answers/dap_an_server.json' });
    } catch (err) {
      return res.status(500).json({ ok: false, error: 'Lỗi đọc đáp án server: ' + err.message });
    }
  }

  const payload = isSecureAttempt
    ? {
        action: 'submit_attempt',
        attemptId,
        answers: normalizedBody.answers && typeof normalizedBody.answers === 'object' ? normalizedBody.answers : {},
        durationSec: Number(normalizedBody.durationSec || 0),
        violations: Number(normalizedBody.violations || 0),
        grade: normalizedBody.grade,
        studentName: String(normalizedBody.studentName || '').trim(),
        studentClass: String(normalizedBody.studentClass || '').trim(),
        examId: String(normalizedBody.examId || '').trim(),
        topicTitle: normalizedBody.topicTitle,
        timestamp: normalizedBody.timestamp
      }
    : {
        action: 'legacy_submit',
        timestamp: normalizedBody.timestamp,
        grade: normalizedBody.grade,
        studentClass: normalizedBody.studentClass,
        studentName: normalizedBody.studentName,
        topicTitle: normalizedBody.topicTitle,
        score: normalizedBody.score,
        totalQuestions: normalizedBody.totalQuestions ?? normalizedBody.totalQ,
        durationSec: Number(normalizedBody.durationSec ?? normalizedBody.duration ?? normalizedBody.timeSpent ?? 0),
        wrongQuestions: normalizedBody.wrongQuestions || normalizedBody.wrongList || []
      };

  const result = await callGas(payload, normalizedBody.grade);

  // Fallback chấm bằng private_answers/dap_an_server.json nếu GAS lỗi/chưa có attempt trên server
  if (isSecureAttempt && (!result?.body?.ok || result.status >= 500)) {
    try {
      const localResult = gradeWithLocalKey(normalizedBody.answers || {});
      if (localResult) {
        const sheetSync = await syncLocalResultToSheet(normalizedBody, localResult);
        return res.status(200).json({ ...localResult, sheetSync });
      }
    } catch (_) {}
  }

  return res.status(result.status).json(result.body);
}
