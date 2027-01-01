// Google Apps Script Web App - Exam Security / Results sync
// Deploy as Web App. Keep EXAM_API_SECRET in Script Properties, not in client code.
const CONFIG = {
  TIMEZONE: 'Asia/Ho_Chi_Minh',
  DEFAULT_SCALE: 10,
  SPREADSHEET_ID: '1jicq7uXqyqMnjRJTI9x5h1othis7roQIEJY7Rwy8tmk',
  SHEETS: {
    EXAMS: 'SYS_EXAMS',
    QUESTIONS: 'SYS_QUESTIONS',
    ANSWER_KEY: 'SYS_ANSWER_KEY',
    SOLUTIONS: 'SYS_SOLUTIONS',
    ATTEMPTS: 'SYS_ATTEMPTS',
    EXAM_KEYS: 'SYS_EXAM_KEYS'
  },
  RESULT_HEADERS: [
    'Thời gian nộp',
    'Khối',
    'Lớp',
    'Họ và tên',
    'Chủ đề / Bài kiểm tra',
    'Điểm số',
    'Tổng câu',
    'Thời gian làm bài',
    'Các câu sai'
  ]
};

function doPost(e) {
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const data = JSON.parse(raw);
    const auth = verifySecret_(data);
    if (!auth.ok) return jsonResponse_({ ok: false, error: auth.error });

    const action = String(data.action || 'legacy_submit').trim();
    switch (action) {
      case 'save_exam': return jsonResponse_(handleSaveExam_(data));
      case 'list_exams': return jsonResponse_(handleListExams_(data));
      case 'start_attempt': return jsonResponse_(handleStartAttempt_(data));
      case 'submit_attempt': return jsonResponse_(handleSubmitAttempt_(data));
      case 'set_publish_mode': return jsonResponse_(handleSetPublishMode_(data));
      case 'get_review': return jsonResponse_(handleGetReview_(data));
      case 'save_exam_key': return jsonResponse_(handleSaveExamKey_(data));
      case 'get_exam_key': return jsonResponse_(handleGetExamKey_(data));
      case 'delete_exam_key': return jsonResponse_(handleDeleteExamKey_(data));
      case 'legacy_submit':
      default:
        return jsonResponse_(handleLegacySubmit_(data));
    }
  } catch (err) {
    return jsonResponse_({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}

function doGet() {
  return jsonResponse_({
    ok: true,
    service: 'exam-security-gas',
    version: '2.3',
    timestamp: formatNow_()
  });
}

function verifySecret_(data) {
  const expected = (PropertiesService.getScriptProperties().getProperty('EXAM_API_SECRET') || '').trim();
  if (!expected) return { ok: true };
  const provided = String(data.apiSecret || data.secret || '').trim();
  return (!provided || provided !== expected)
    ? { ok: false, error: 'Xác thực máy chủ không hợp lệ' }
    : { ok: true };
}

function getTargetSpreadsheet_(grade) {
  const props = PropertiesService.getScriptProperties();
  const g = grade == null ? '' : String(grade).trim();
  const id = (g && props.getProperty('SHEET_ID_K' + g)) || props.getProperty('SPREADSHEET_ID') || CONFIG.SPREADSHEET_ID || '';
  return id ? SpreadsheetApp.openById(id.trim()) : SpreadsheetApp.getActiveSpreadsheet();
}

function ensureSystemSheets_(grade) {
  const ss = getTargetSpreadsheet_(grade);
  const defs = [
    {
      name: CONFIG.SHEETS.EXAMS,
      headers: ['examId', 'title', 'grade', 'topicTitle', 'mode', 'durationSec', 'maxAttempts', 'publishMode', 'shuffleQ', 'shuffleOpt', 'scale', 'createdAt', 'updatedAt', 'active']
    },
    {
      name: CONFIG.SHEETS.QUESTIONS,
      headers: ['examId', 'qId', 'orderIndex', 'type', 'prompt', 'optionsJson', 'tfStatementsJson', 'imageUrl', 'points']
    },
    {
      name: CONFIG.SHEETS.ANSWER_KEY,
      headers: ['examId', 'qId', 'type', 'correctAnswerJson', 'points']
    },
    {
      name: CONFIG.SHEETS.SOLUTIONS,
      headers: ['examId', 'qId', 'explanation']
    },
    {
      name: CONFIG.SHEETS.ATTEMPTS,
      headers: ['attemptId', 'examId', 'studentCode', 'studentName', 'grade', 'studentClass', 'questionOrderJson', 'optionMapsJson', 'startedAt', 'submittedAt', 'durationSec', 'status', 'score', 'correctCount', 'totalQuestions', 'wrongText']
    },
    {
      name: CONFIG.SHEETS.EXAM_KEYS,
      headers: ['examId', 'grade', 'title', 'mode', 'payload_json', 'updated_at']
    }
  ];
  const out = {};
  defs.forEach(d => {
    let sh = ss.getSheetByName(d.name);
    if (!sh) {
      sh = ss.insertSheet(d.name);
      sh.appendRow(d.headers);
      sh.setFrozenRows(1);
    } else if (sh.getLastRow() === 0) {
      sh.appendRow(d.headers);
      sh.setFrozenRows(1);
    }
    out[d.name] = sh;
  });
  return out;
}

function compactKeyAnswers_(rawAnswers) {
  if (!Array.isArray(rawAnswers)) return [];
  return rawAnswers.map((item, idx) => {
    const out = {
      id: String((item && (item.id ?? item.qId)) ?? (idx + 1))
    };
    if (item && item.type) out.type = String(item.type);
    if (item && item.correctAnswer !== undefined) out.correctAnswer = item.correctAnswer;
    if (Array.isArray(item && item.acceptedAnswers)) out.acceptedAnswers = item.acceptedAnswers;
    if (Array.isArray(item && item.statements)) {
      out.statements = item.statements.map((st, sIdx) => ({
        id: (st && st.id) ?? ['a', 'b', 'c', 'd'][sIdx] ?? String(sIdx),
        correct: Boolean(st && (st.correct ?? st.answer))
      }));
    }
    if (item && item.statementPoints && typeof item.statementPoints === 'object') {
      out.statementPoints = item.statementPoints;
    }
    const pts = Number(item && item.points);
    if (Number.isFinite(pts) && pts > 0) out.points = pts;
    return out;
  });
}

function handleSaveExamKey_(data) {
  const examId = sanitizeId_(data.examId || '');
  if (!examId) return { ok: false, error: 'Thiếu examId' };

  const grade = String(data.grade || '').trim();
  const title = String(data.title || 'Bài kiểm tra').trim();
  const mode = String(data.mode || 'exam').trim() === 'practice' ? 'practice' : 'exam';
  const rawList = Array.isArray(data.answers)
    ? data.answers
    : (Array.isArray(data.payload && data.payload.answers) ? data.payload.answers : []);
  const answers = compactKeyAnswers_(rawList);

  const payload = { examId, grade, title, mode, answers };
  const payloadJson = JSON.stringify(payload);
  if (payloadJson.length > 49500) {
    return { ok: false, error: 'payload_json vượt giới hạn ô Google Sheets (~50.000 ký tự)' };
  }

  const sheets = ensureSystemSheets_(grade);
  const sh = sheets[CONFIG.SHEETS.EXAM_KEYS];
  const now = formatNow_();
  const lastRow = sh.getLastRow();

  if (lastRow >= 2) {
    const ids = sh.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]).trim() === examId) {
        const row = i + 2;
        sh.getRange(row, 2, 1, 5).setValues([[grade, title, mode, payloadJson, now]]);
        return { ok: true, examId, updated: true, count: answers.length };
      }
    }
  }

  sh.appendRow([examId, grade, title, mode, payloadJson, now]);
  return { ok: true, examId, created: true, count: answers.length };
}

function handleGetExamKey_(data) {
  const examId = String(data.examId || '').trim();
  if (!examId) return { ok: false, error: 'Thiếu examId' };

  const grade = String(data.grade || '').trim();
  const sheets = ensureSystemSheets_(grade);
  const sh = sheets[CONFIG.SHEETS.EXAM_KEYS];
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return { ok: false, error: 'Chưa có key trong SYS_EXAM_KEYS' };

  const rows = sh.getRange(2, 1, lastRow - 1, 6).getValues();
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === examId) {
      const parsed = safeJsonParse_(String(rows[i][4] || '{}'), {});
      const answers = Array.isArray(parsed.answers) ? parsed.answers : [];
      return {
        ok: true,
        examId,
        grade: String(rows[i][1] || grade),
        title: String(rows[i][2] || ''),
        mode: String(rows[i][3] || 'exam'),
        updatedAt: String(rows[i][5] || ''),
        answers
      };
    }
  }
  return { ok: false, error: 'Không tìm thấy examId trong SYS_EXAM_KEYS' };
}

function handleDeleteExamKey_(data) {
  const examId = String(data.examId || '').trim();
  if (!examId) return { ok: false, error: 'Thiếu examId' };

  const grade = String(data.grade || '').trim();
  const sheets = ensureSystemSheets_(grade);
  const sh = sheets[CONFIG.SHEETS.EXAM_KEYS];
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return { ok: true, deleted: 0 };

  const ids = sh.getRange(2, 1, lastRow - 1, 1).getValues();
  let deleted = 0;
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]).trim() === examId) {
      sh.deleteRow(i + 2);
      deleted++;
    }
  }
  return { ok: true, examId, deleted };
}

function handleSaveExam_(data) {
  const exam = data.exam || {};
  const grade = String(data.grade || exam.grade || '').trim();
  const sheets = ensureSystemSheets_(grade);
  const questions = Array.isArray(data.questions) ? data.questions : [];
  if (!questions.length) return { ok: false, error: 'Danh sách câu hỏi trống' };

  const examId = sanitizeId_(exam.examId || ('EXAM_' + Date.now()));
  const title = String(exam.title || 'Bài kiểm tra').trim();
  const topicTitle = String(exam.topicTitle || title).trim();
  const mode = exam.mode === 'practice' ? 'practice' : 'exam';
  const durationSec = Math.max(0, Number(exam.durationSec || 0));
  const maxAttempts = Math.max(1, Number(exam.maxAttempts || 1));
  const publishMode = ['none', 'score', 'full'].includes(exam.publishMode) ? exam.publishMode : 'none';
  const shuffleQ = exam.shuffleQ !== false;
  const shuffleOpt = exam.shuffleOpt !== false;
  const scale = Number(exam.scale || CONFIG.DEFAULT_SCALE) || CONFIG.DEFAULT_SCALE;
  const now = formatNow_();

  [CONFIG.SHEETS.EXAMS, CONFIG.SHEETS.QUESTIONS, CONFIG.SHEETS.ANSWER_KEY, CONFIG.SHEETS.SOLUTIONS]
    .forEach(k => deleteRowsByExamId_(sheets[k], examId, 1));

  sheets[CONFIG.SHEETS.EXAMS].appendRow([
    examId, title, grade, topicTitle, mode, durationSec, maxAttempts,
    publishMode, shuffleQ, shuffleOpt, scale, exam.createdAt || now, now, true
  ]);

  const qRows = [], keyRows = [], solRows = [];
  questions.forEach((q, i) => {
    const qId = String(q.id || q.qId || ('Q' + (i + 1))).trim();
    const type = normalizeQuestionType_(q.type);
    const points = Number(q.points || 1) || 1;
    const options = Array.isArray(q.options) ? q.options : [];
    const tf = Array.isArray(q.statements) ? q.statements : (Array.isArray(q.tfStatements) ? q.tfStatements : []);
    const correct = q.correctAnswer !== undefined
      ? q.correctAnswer
      : (type === 'tf' ? tf.map(s => Boolean(s && s.answer)) : (q.answer || ''));

    qRows.push([
      examId, qId, i + 1, type, String(q.question || q.prompt || '').trim(),
      JSON.stringify(options),
      JSON.stringify(tf.map(s => typeof s === 'string' ? s : (s && s.text ? s.text : ''))),
      String(q.imageUrl || q.image || '').trim(),
      points
    ]);
    keyRows.push([examId, qId, type, JSON.stringify(correct), points]);
    solRows.push([examId, qId, String(q.explanation || q.solution || '').trim()]);
  });

  sheets[CONFIG.SHEETS.QUESTIONS].getRange(sheets[CONFIG.SHEETS.QUESTIONS].getLastRow() + 1, 1, qRows.length, 9).setValues(qRows);
  sheets[CONFIG.SHEETS.ANSWER_KEY].getRange(sheets[CONFIG.SHEETS.ANSWER_KEY].getLastRow() + 1, 1, keyRows.length, 5).setValues(keyRows);
  sheets[CONFIG.SHEETS.SOLUTIONS].getRange(sheets[CONFIG.SHEETS.SOLUTIONS].getLastRow() + 1, 1, solRows.length, 3).setValues(solRows);

  return { ok: true, examId, questionCount: questions.length, mode, publishMode };
}

function handleListExams_(data) {
  const g = String(data.grade || '').trim();
  const sh = ensureSystemSheets_(g);
  const exams = getSheetObjects_(sh[CONFIG.SHEETS.EXAMS])
    .filter(r => String(r.active) !== 'false' && (!g || String(r.grade).trim() === g))
    .map(r => ({
      examId: r.examId,
      title: r.title,
      grade: r.grade,
      topicTitle: r.topicTitle,
      mode: r.mode,
      durationSec: Number(r.durationSec || 0),
      maxAttempts: Number(r.maxAttempts || 1),
      publishMode: r.publishMode || 'none'
    }));
  return { ok: true, exams };
}

function handleStartAttempt_(data) {
  const grade = String(data.grade || '').trim();
  const sheets = ensureSystemSheets_(grade);
  const examId = String(data.examId || '').trim();
  const studentName = String(data.studentName || '').trim();
  const studentClass = String(data.studentClass || '').trim();
  const studentCode = String(data.studentCode || '').trim();
  if (!examId || !studentName) return { ok: false, error: 'Thiếu mã đề hoặc họ tên học sinh' };

  const exam = getSheetObjects_(sheets[CONFIG.SHEETS.EXAMS])
    .find(e => String(e.examId) === examId && String(e.active) !== 'false');
  if (!exam) return { ok: false, error: 'Không tìm thấy đề kiểm tra' };

  const max = Math.max(1, Number(exam.maxAttempts || 1));
  const key = (studentCode || (studentName + '|' + studentClass)).toLowerCase();
  const prior = getSheetObjects_(sheets[CONFIG.SHEETS.ATTEMPTS]).filter(a => {
    if (String(a.examId) !== examId || String(a.status) !== 'submitted') return false;
    const prev = (String(a.studentCode || '') || (String(a.studentName || '') + '|' + String(a.studentClass || ''))).toLowerCase();
    return prev === key;
  });
  if (exam.mode === 'exam' && prior.length >= max) {
    return { ok: false, error: 'Bạn đã hết lượt làm bài kiểm tra này (' + max + ' lần).' };
  }

  let ordered = getSheetObjects_(sheets[CONFIG.SHEETS.QUESTIONS])
    .filter(q => String(q.examId) === examId)
    .sort((a, b) => Number(a.orderIndex) - Number(b.orderIndex));
  if (!ordered.length) return { ok: false, error: 'Đề chưa có câu hỏi' };
  if (String(exam.shuffleQ) !== 'false') ordered = shuffleArray_(ordered);

  const maps = {};
  const client = ordered.map((q, i) => {
    const id = String(q.qId);
    const type = normalizeQuestionType_(q.type);
    const raw = safeJsonParse_(q.optionsJson, []);
    let opts = raw.slice();
    if (type === 'mcq' && raw.length) {
      const ix = raw.map((_, j) => j);
      const sh = String(exam.shuffleOpt) !== 'false' ? shuffleArray_(ix) : ix;
      opts = sh.map(j => raw[j]);
      maps[id] = sh;
    }
    const item = {
      id,
      order: i + 1,
      type,
      question: q.prompt,
      options: opts,
      statements: safeJsonParse_(q.tfStatementsJson, []),
      imageUrl: q.imageUrl || '',
      points: Number(q.points || 1) || 1
    };
    if (exam.mode === 'practice') {
      const k = getSheetObjects_(sheets[CONFIG.SHEETS.ANSWER_KEY]).find(x => String(x.examId) === examId && String(x.qId) === id);
      const s = getSheetObjects_(sheets[CONFIG.SHEETS.SOLUTIONS]).find(x => String(x.examId) === examId && String(x.qId) === id);
      item.correctAnswer = k ? safeJsonParse_(k.correctAnswerJson, null) : null;
      item.explanation = s ? s.explanation : '';
    }
    return item;
  });

  const attemptId = 'ATT_' + Utilities.getUuid().slice(0, 8).toUpperCase();
  const started = formatNow_();
  sheets[CONFIG.SHEETS.ATTEMPTS].appendRow([
    attemptId, examId, studentCode, studentName, grade || exam.grade, studentClass,
    JSON.stringify(ordered.map(q => q.qId)), JSON.stringify(maps),
    started, '', 0, 'in_progress', '', 0, ordered.length, ''
  ]);

  return {
    ok: true,
    attemptId,
    exam: {
      examId: exam.examId,
      title: exam.title,
      topicTitle: exam.topicTitle,
      grade: grade || exam.grade,
      mode: exam.mode,
      durationSec: Number(exam.durationSec || 0),
      publishMode: exam.publishMode || 'none',
      startedAt: started
    },
    questions: client
  };
}

function handleSubmitAttempt_(data) {
  const hint = String(data.grade || '').trim();
  const sheets = ensureSystemSheets_(hint);
  const id = String(data.attemptId || '').trim();
  const answers = data.answers && typeof data.answers === 'object' ? data.answers : {};
  if (!id) return { ok: false, error: 'Thiếu mã lượt làm bài (attemptId)' };

  const sh = sheets[CONFIG.SHEETS.ATTEMPTS];
  const last = sh.getLastRow();
  if (last < 2) return { ok: false, error: 'Không tìm thấy lượt làm bài' };

  const vals = sh.getRange(2, 1, last - 1, 16).getValues();
  let row = -1, att = null;
  for (let i = 0; i < vals.length; i++) {
    if (String(vals[i][0]) === id) {
      row = i + 2;
      att = {
        examId: vals[i][1],
        grade: vals[i][4],
        studentClass: vals[i][5],
        studentName: vals[i][3],
        questionOrder: safeJsonParse_(vals[i][6], []),
        optionMaps: safeJsonParse_(vals[i][7], {}),
        status: vals[i][11]
      };
      break;
    }
  }
  if (!att) return { ok: false, error: 'Mã lượt làm bài không hợp lệ' };
  if (att.status === 'submitted') return { ok: false, error: 'Lượt làm bài này đã được nộp trước đó' };

  const exam = getSheetObjects_(sheets[CONFIG.SHEETS.EXAMS]).find(e => String(e.examId) === String(att.examId));
  if (!exam) return { ok: false, error: 'Không tìm thấy đề tương ứng' };

  const keys = {};
  getSheetObjects_(sheets[CONFIG.SHEETS.ANSWER_KEY])
    .filter(k => String(k.examId) === String(att.examId))
    .forEach(k => {
      keys[String(k.qId)] = {
        type: normalizeQuestionType_(k.type),
        correctAnswer: safeJsonParse_(k.correctAnswerJson, null),
        points: Number(k.points || 1) || 1
      };
    });

  const sols = {};
  getSheetObjects_(sheets[CONFIG.SHEETS.SOLUTIONS])
    .filter(s => String(s.examId) === String(att.examId))
    .forEach(s => { sols[String(s.qId)] = String(s.explanation || ''); });

  let total = 0, earned = 0, correct = 0;
  const wrong = [], details = [];
  const qids = att.questionOrder.length ? att.questionOrder : Object.keys(keys);

  qids.forEach((qid, i) => {
    const k = keys[String(qid)];
    if (!k) return;
    total += k.points;
    const ev = evaluateQuestion_(k, answers[String(qid)], att.optionMaps[String(qid)]);
    earned += ev.earnedRatio * k.points;
    if (ev.isCorrect) correct++;
    else wrong.push('Câu ' + (i + 1));
    details.push({
      qId: String(qid),
      order: i + 1,
      isCorrect: ev.isCorrect,
      earnedPoints: round2_(ev.earnedRatio * k.points),
      maxPoints: k.points
    });
  });

  const scale = Number(exam.scale || CONFIG.DEFAULT_SCALE) || CONFIG.DEFAULT_SCALE;
  const score = round2_(total ? (earned / total) * scale : 0);
  const duration = Math.max(0, Number(data.durationSec || 0));
  const submitted = formatNow_();
  const wrongText = wrong.length ? wrong.join(', ') : 'Không có';
  const scoreText = String(score).replace('.', ',') + '/' + scale;
  const targetGrade = String(att.grade || exam.grade || hint || '').trim();
  const sheetName = exam.topicTitle || exam.title;

  sh.getRange(row, 10, 1, 7).setValues([[submitted, duration, 'submitted', score, correct, qids.length, wrongText]]);

  const resultTab = appendLegacyResultRow_({
    timestamp: submitted,
    grade: targetGrade,
    studentClass: att.studentClass,
    studentName: att.studentName,
    topicTitle: sheetName,
    score: scoreText,
    totalQuestions: qids.length,
    durationSec: duration,
    wrongQuestions: wrong
  });

  const mode = String(exam.publishMode || 'none');
  const res = {
    ok: true,
    attemptId: id,
    submitted: true,
    publishMode: mode,
    sheet: resultTab,
    totalQuestions: qids.length,
    correctCount: correct,
    wrongCount: qids.length - correct,
    wrongQuestions: wrong
  };
  if (mode === 'score' || mode === 'full' || exam.mode === 'practice') {
    res.score = score;
    res.details = details;
  }
  if (mode === 'full' || exam.mode === 'practice') {
    res.solutions = details.map(d => ({
      qId: d.qId,
      order: d.order,
      correctAnswer: keys[d.qId] ? keys[d.qId].correctAnswer : null,
      explanation: sols[d.qId] || ''
    }));
  }
  return res;
}

function evaluateQuestion_(k, user, optMap) {
  const expected = k.correctAnswer;
  if (k.type === 'mcq') {
    const mapped = Array.isArray(optMap) && typeof user === 'number' ? optMap[user] : user;
    const u = normalizeText_(user), m = normalizeText_(mapped), e = normalizeText_(expected);
    const ok = e !== '' && ((m !== '' && m === e) || (u !== '' && u === e));
    return { isCorrect: ok, earnedRatio: ok ? 1 : 0 };
  }
  if (k.type === 'tf') {
    if (!Array.isArray(expected) || !expected.length) return { isCorrect: false, earnedRatio: 0 };
    const arr = Array.isArray(user) ? user : [];
    let matched = 0;
    expected.forEach((v, i) => { if (Boolean(arr[i]) === Boolean(v)) matched++; });
    const ratios = { 0: 0, 1: 0.1, 2: 0.25, 3: 0.5, 4: 1 };
    const ratio = expected.length === 4 && ratios[matched] !== undefined ? ratios[matched] : matched / expected.length;
    return { isCorrect: matched === expected.length, earnedRatio: ratio };
  }
  const accepted = Array.isArray(expected) ? expected : [expected];
  const u = normalizeText_(user);
  const ok = u !== '' && accepted.some(a => normalizeText_(a) === u);
  return { isCorrect: ok, earnedRatio: ok ? 1 : 0 };
}

function handleSetPublishMode_(data) {
  const sheets = ensureSystemSheets_(data.grade);
  const id = String(data.examId || '').trim();
  const mode = String(data.publishMode || 'none').trim();
  if (!['none', 'score', 'full'].includes(mode)) return { ok: false, error: 'publishMode không hợp lệ' };

  const sh = sheets[CONFIG.SHEETS.EXAMS];
  const last = sh.getLastRow();
  if (last < 2) return { ok: false, error: 'Không có đề nào' };

  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === id) {
      sh.getRange(i + 2, 8).setValue(mode);
      sh.getRange(i + 2, 13).setValue(formatNow_());
      return { ok: true, examId: id, publishMode: mode };
    }
  }
  return { ok: false, error: 'Không tìm thấy examId' };
}

function handleGetReview_(data) {
  const sheets = ensureSystemSheets_(data.grade);
  const att = getSheetObjects_(sheets[CONFIG.SHEETS.ATTEMPTS])
    .find(a => String(a.attemptId) === String(data.attemptId || '').trim());
  if (!att || String(att.status) !== 'submitted') return { ok: false, error: 'Chưa có bài làm đã nộp' };

  const exam = getSheetObjects_(sheets[CONFIG.SHEETS.EXAMS])
    .find(e => String(e.examId) === String(att.examId));
  if (!exam) return { ok: false, error: 'Không tìm thấy đề' };

  const mode = String(exam.publishMode || 'none');
  if (mode === 'none' && exam.mode !== 'practice') return { ok: false, error: 'Giáo viên chưa mở công bố' };

  const res = {
    ok: true,
    publishMode: mode,
    score: Number(att.score || 0),
    correctCount: Number(att.correctCount || 0),
    totalQuestions: Number(att.totalQuestions || 0),
    wrongText: att.wrongText || ''
  };
  if (mode === 'full' || exam.mode === 'practice') {
    const keys = {}, sols = {};
    getSheetObjects_(sheets[CONFIG.SHEETS.ANSWER_KEY])
      .filter(k => String(k.examId) === String(att.examId))
      .forEach(k => { keys[String(k.qId)] = safeJsonParse_(k.correctAnswerJson, null); });
    getSheetObjects_(sheets[CONFIG.SHEETS.SOLUTIONS])
      .filter(s => String(s.examId) === String(att.examId))
      .forEach(s => { sols[String(s.qId)] = String(s.explanation || ''); });
    res.solutions = safeJsonParse_(att.questionOrderJson, []).map((qid, i) => ({
      qId: String(qid),
      order: i + 1,
      correctAnswer: keys[String(qid)] ?? null,
      explanation: sols[String(qid)] || ''
    }));
  }
  return res;
}

function handleLegacySubmit_(data) {
  const sec = Number(data.durationSec ?? data.duration ?? data.timeSpent ?? 0) || 0;
  const wrong = Array.isArray(data.wrongQuestions)
    ? data.wrongQuestions
    : (Array.isArray(data.wrongList) ? data.wrongList : []);
  return {
    ok: true,
    sheet: appendLegacyResultRow_({
      timestamp: data.timestamp || formatNow_(),
      grade: data.grade || '',
      studentClass: data.studentClass || '',
      studentName: data.studentName || '',
      topicTitle: data.topicTitle || data.topicName || data.sheetName || data.testTitle || 'Bai_kiem_tra',
      score: data.score ?? '',
      totalQuestions: data.totalQuestions ?? data.totalQ ?? '',
      durationSec: sec,
      wrongQuestions: wrong
    })
  };
}

function appendLegacyResultRow_(p) {
  const ss = getTargetSpreadsheet_(p.grade);
  const name = String(p.topicTitle || 'Bai_kiem_tra').trim().replace(/[\\/?*\[\]:]/g, '').slice(0, 95) || 'Bai_kiem_tra';
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(CONFIG.RESULT_HEADERS);
    sh.setFrozenRows(1);
  } else if (sh.getLastRow() === 0) {
    sh.appendRow(CONFIG.RESULT_HEADERS);
    sh.setFrozenRows(1);
  }
  const sec = Number(p.durationSec || 0) || 0;
  const mins = Math.floor(sec / 60);
  const duration = mins > 0 ? `${mins} phút ${sec % 60} giây` : `${sec} giây`;
  const wrong = Array.isArray(p.wrongQuestions) && p.wrongQuestions.length ? p.wrongQuestions.join(', ') : 'Không có';
  sh.appendRow([p.timestamp || formatNow_(), p.grade || '', p.studentClass || '', p.studentName || '', name, p.score ?? '', p.totalQuestions ?? '', duration, wrong]);
  return name;
}

function getSheetObjects_(sh) {
  const lr = sh.getLastRow(), lc = sh.getLastColumn();
  if (lr < 2 || lc < 1) return [];
  const headers = sh.getRange(1, 1, 1, lc).getValues()[0];
  return sh.getRange(2, 1, lr - 1, lc).getValues().map(r => {
    const o = {};
    headers.forEach((h, i) => { o[String(h).trim()] = r[i]; });
    return o;
  });
}

function deleteRowsByExamId_(sh, id, col) {
  const lr = sh.getLastRow();
  if (lr < 2) return;
  const vals = sh.getRange(2, col, lr - 1, 1).getValues();
  for (let i = vals.length - 1; i >= 0; i--) {
    if (String(vals[i][0]) === String(id)) sh.deleteRow(i + 2);
  }
}

function normalizeQuestionType_(t) {
  const s = String(t || 'mcq').toLowerCase().trim();
  if (['tf', 'true_false', 'dung_sai'].includes(s)) return 'tf';
  if (['short', 'short_answer', 'tra_loi_ngan'].includes(s)) return 'short';
  return 'mcq';
}

function normalizeText_(v) {
  return v === null || v === undefined ? '' : String(v).trim().toLowerCase().replace(/\s+/g, ' ').replace(/,/g, '.');
}

function shuffleArray_(arr) {
  const c = arr.slice();
  for (let i = c.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [c[i], c[j]] = [c[j], c[i]];
  }
  return c;
}

function safeJsonParse_(s, fb) {
  if (typeof s !== 'string' || !s.trim()) return fb;
  try { return JSON.parse(s); } catch (e) { return fb; }
}

function sanitizeId_(s) {
  return String(s || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 50) || ('EXAM_' + Date.now());
}

function round2_(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function formatNow_() {
  return Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm:ss');
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
