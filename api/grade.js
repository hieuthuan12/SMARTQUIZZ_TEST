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
  const grade = String(body.grade || '').trim();
  if (!studentName && !grade) return { ok: false, skipped: true };

  const wrongLabels = (localResult.wrongQuestions || []).map((q) =>
    String(q).startsWith('Câu') ? String(q) : `Câu ${q}`
  );

  try {
    const gasRes = await callGas(
      {
        action: 'legacy_submit',
        timestamp: body.timestamp,
        grade,
        studentClass: String(body.studentClass || '').trim(),
        studentName,
        topicTitle:
          body.topicTitle ||
          body.topicName ||
          body.sheetName ||
          body.testTitle ||
          'Bai_kiem_tra_local',
        score: localResult.score,
        totalQuestions: localResult.totalQuestions,
        durationSec: Number(body.durationSec ?? body.duration ?? body.timeSpent ?? 0),
        wrongQuestions: wrongLabels
      },
      grade
    );
    return { ok: Boolean(gasRes?.body?.ok), sheet: gasRes?.body?.sheet || null };
  } catch (_) {
    return { ok: false };
  }
}

export default async function handler(req, res) {
  setCors(res);

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Chỉ hỗ trợ phương thức POST' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const attemptId = String(body.attemptId || body.attemptToken || '').trim();
  const isSecureAttempt = Boolean(attemptId);

  // Chấm trực tiếp từ private_answers/dap_an_server.json nếu yêu cầu source: 'local'
  if (isSecureAttempt && body.source === 'local') {
    try {
      const localResult = gradeWithLocalKey(body.answers || {});
      if (localResult) {
        const sheetSync = await syncLocalResultToSheet(body, localResult);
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
        answers: body.answers && typeof body.answers === 'object' ? body.answers : {},
        durationSec: Number(body.durationSec || 0),
        violations: Number(body.violations || 0),
        grade: body.grade,
        studentName: String(body.studentName || '').trim(),
        studentClass: String(body.studentClass || '').trim(),
        examId: String(body.examId || '').trim(),
        topicTitle: String(body.topicTitle || body.topicName || body.sheetName || body.testTitle || '').trim(),
        timestamp: body.timestamp
      }
    : {
        action: 'legacy_submit',
        timestamp: body.timestamp,
        grade: body.grade,
        studentClass: body.studentClass,
        studentName: body.studentName,
        topicTitle: body.topicTitle || body.topicName || body.sheetName || body.testTitle,
        score: body.score,
        totalQuestions: body.totalQuestions ?? body.totalQ,
        durationSec: Number(body.durationSec ?? body.duration ?? body.timeSpent ?? 0),
        wrongQuestions: body.wrongQuestions || body.wrongList || []
      };

  const result = await callGas(payload, body.grade);

  // Fallback chấm bằng private_answers/dap_an_server.json nếu GAS lỗi/chưa có attempt trên server
  if (isSecureAttempt && (!result?.body?.ok || result.status >= 500)) {
    try {
      const localResult = gradeWithLocalKey(body.answers || {});
      if (localResult) {
        const sheetSync = await syncLocalResultToSheet(body, localResult);
        return res.status(200).json({ ...localResult, sheetSync });
      }
    } catch (_) {}
  }

  return res.status(result.status).json(result.body);
}
