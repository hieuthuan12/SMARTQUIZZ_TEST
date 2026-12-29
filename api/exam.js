// api/exam.js - Vercel endpoint proxy cho Google Apps Script
import { callGas, setCors, stripExamAnswersForClient } from './_gas.js';

const ALLOWED_ACTIONS = new Set([
  'save_exam',
  'list_exams',
  'start_attempt',
  'set_publish_mode',
  'get_review'
]);

export default async function handler(req, res) {
  setCors(res);

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Chỉ hỗ trợ phương thức POST' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const action = String(body.action || '').trim();

  if (!ALLOWED_ACTIONS.has(action)) {
    return res.status(400).json({ ok: false, error: 'Action không hợp lệ hoặc không được hỗ trợ' });
  }

  const grade = String(body.grade || body.exam?.grade || '').trim();

  // Không chuyển secret từ trình duyệt; callGas tự bổ sung secret ở máy chủ Vercel.
  const payload = { ...body };
  delete payload.apiSecret;
  delete payload.secret;

  const result = await callGas(payload, grade);
  if (!result?.body) {
    return res.status(result.status || 502).json({ ok: false, error: 'Không nhận được phản hồi từ GAS' });
  }

  // Khi bắt đầu bài thi, lọc đáp án/giải thích ở chế độ kiểm tra.
  const safeBody = action === 'start_attempt'
    ? stripExamAnswersForClient(result.body)
    : result.body;

  return res.status(result.status || 200).json(safeBody);
}
