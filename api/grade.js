// api/grade.js
import fs from 'fs';
import path from 'path';
import { callGas, setCors } from './_gas.js';

function normalizeAnswer(val) {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/,/g, '.')
    .replace(/\s+/g, '');
}

function slugExamId(val) {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function readLocalAnswerKey(body = {}) {
  const dir = path.join(process.cwd(), 'private_answers');
  const requestedId = slugExamId(body.examId);
  const fallbackNames = [
    requestedId ? `dap_an_server_${requestedId}.json` : '',
    body.topicTitle ? `dap_an_server_${slugExamId(body.topicTitle)}.json` : '',
    body.sheetName ? `dap_an_server_${slugExamId(body.sheetName)}.json` : '',
    'dap_an_server.json'
  ].filter(Boolean);

  for (const name of fallbackNames) {
    const fullPath = path.join(dir, name);
    if (!fs.existsSync(fullPath)) continue;
    const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    if (requestedId && parsed && !Array.isArray(parsed) && parsed.examId) {
      if (slugExamId(parsed.examId) !== requestedId) continue;
    }
    const items = Array.isArray(parsed)
      ? parsed
      : (Array.isArray(parsed?.answers) ? parsed.answers : (Array.isArray(parsed?.questions) ? parsed.questions : []));
    if (items.length) return { items, file: name, examId: parsed?.examId || requestedId || '' };
  }
  return { items: null, file: null, examId: requestedId };
}

function isExamMode(body = {}) {
  const mode = String(body?.mode || '').trim().toLowerCase();
  if (mode === 'exam') return true;
  if (mode === 'practice') return false;
  const title = String(body?.topicTitle || body?.topicName || body?.sheetName || body?.testTitle || '').trim();
  return /^kttx\b/i.test(title);
}

function gradeWithLocalKey(answers = {}, examMode = true, body = {}) {
  const keyData = readLocalAnswerKey(body);
  const keyItems = keyData?.items;
  if (!keyItems || !keyItems.length) return null;

  let totalWeight = 0;
  let earnedWeight = 0;
  let correctCount = 0;
  const wrongQuestions = [];
  const details = {};

  keyItems.forEach((item, idx) => {
    const qId = String(item.id ?? idx + 1);
    const studentAns = answers[qId] ?? answers[idx] ?? null;
    const rawPts = Number(item.points);
    const qPoints = examMode && Number.isFinite(rawPts) && rawPts > 0 ? rawPts : 1;

    if (Array.isArray(item.statements) && item.statements.length) {
      const isObj = studentAns && typeof studentAns === 'object' && !Array.isArray(studentAns);
      const isArr = Array.isArray(studentAns);
      let correctSub = 0;
      let qEarned = 0;
      const stPtsMap = item.statementPoints && typeof item.statementPoints === 'object' ? item.statementPoints : null;
      const defaultSubPt = qPoints / item.statements.length;

      item.statements.forEach((st, sIdx) => {
        const subId = st.id ?? ['a', 'b', 'c', 'd'][sIdx] ?? String(sIdx);
        const rawSubPt = stPtsMap ? Number(stPtsMap[subId] ?? stPtsMap[sIdx]) : NaN;
        const subPt = examMode && Number.isFinite(rawSubPt) && rawSubPt > 0 ? rawSubPt : defaultSubPt;

        totalWeight += subPt;

        const expected = Boolean(st.correct ?? st.answer);
        const givenRaw = isObj ? studentAns[subId] : (isArr ? studentAns[sIdx] : undefined);
        const hasGiven = givenRaw !== undefined && givenRaw !== null && givenRaw !== '';
        const given = Boolean(givenRaw);

        if (hasGiven && expected === given) {
          earnedWeight += subPt;
          qEarned += subPt;
          correctSub += 1;
        }
      });

      const isFull = correctSub === item.statements.length;
      if (isFull) correctCount += 1;
      else wrongQuestions.push(qId);

      details[qId] = {
        correct: isFull,
        partial: `${correctSub}/${item.statements.length}`,
        earnedPoints: Number(qEarned.toFixed(2)),
        maxPoints: Number(qPoints.toFixed(2)),
        explanation: examMode ? '' : (item.explanation || '')
      };
      return;
    }

    totalWeight += qPoints;
    const normStudent = normalizeAnswer(studentAns);
    const accepted = Array.isArray(item.acceptedAnswers) && item.acceptedAnswers.length
      ? item.acceptedAnswers
      : [item.correctAnswer];

    const isCorrect = normStudent !== '' &&
      accepted.some((ans) => normalizeAnswer(ans) === normStudent);

    if (isCorrect) {
      earnedWeight += qPoints;
      correctCount += 1;
    } else {
      wrongQuestions.push(qId);
    }

    details[qId] = {
      correct: isCorrect,
      earnedPoints: isCorrect ? Number(qPoints.toFixed(2)) : 0,
      maxPoints: Number(qPoints.toFixed(2)),
      explanation: examMode ? '' : (item.explanation || '')
    };
  });

  const totalQuestions = keyItems.length;
  const score = totalWeight > 0 ? Number(((earnedWeight / totalWeight) * 10).toFixed(2)) : 0;

  return {
    ok: true,
    source: 'local_private_answers',
    keyFile: keyData.file,
    examId: keyData.examId || body.examId || '',
    mode: examMode ? 'exam' : 'practice',
    score,
    earnedPoints: Number(earnedWeight.toFixed(2)),
    maxPoints: Number(totalWeight.toFixed(2)),
    correctCount,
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

  const examMode = isExamMode(normalizedBody);
  const attemptId = String(normalizedBody.attemptId || normalizedBody.attemptToken || '').trim();
  const isSecureAttempt = Boolean(attemptId);

  if (isSecureAttempt && normalizedBody.source === 'local') {
    try {
      const localResult = gradeWithLocalKey(normalizedBody.answers || {}, examMode, normalizedBody);
      if (localResult) {
        const sheetSync = await syncLocalResultToSheet(normalizedBody, localResult);
        return res.status(200).json({ ...localResult, sheetSync });
      }
      return res.status(404).json({ ok: false, error: 'Không tìm thấy file đáp án phù hợp trong private_answers/' });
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

  if (isSecureAttempt && (!result?.body?.ok || result.status >= 500)) {
    try {
      const localResult = gradeWithLocalKey(normalizedBody.answers || {}, examMode, normalizedBody);
      if (localResult) {
        const sheetSync = await syncLocalResultToSheet(normalizedBody, localResult);
        return res.status(200).json({ ...localResult, sheetSync });
      }
    } catch (_) {}
  }

  return res.status(result.status).json(result.body);
}
