// api/review.js - Xem lai bai va quan ly che do cong bo ket qua qua GAS
import { callGas, setCors } from './_gas.js';

export default async function handler(req, res) {
  setCors(res);

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'Chỉ hỗ trợ phương thức POST' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const action = String(body.action || 'get_review').trim();

  if (action === 'set_publish_mode') {
    const teacherKey = String(process.env.TEACHER_SYNC_KEY || '').trim();
    const providedKey = String(req.headers['x-teacher-key'] || body.teacherKey || '').trim();

    // Không cho phép đổi chế độ công bố nếu chưa cấu hình khóa quản trị trên Vercel.
    if (!teacherKey) {
      return res.status(500).json({
        ok: false,
        error: 'Chưa cấu hình TEACHER_SYNC_KEY trên Vercel'
      });
    }
    if (!providedKey || providedKey !== teacherKey) {
      return res.status(401).json({ ok: false, error: 'Thiếu hoặc sai quyền quản trị giáo viên' });
    }

    if (!body.examId || !body.publishMode) {
      return res.status(400).json({ ok: false, error: 'Thiếu examId hoặc publishMode' });
    }

    const result = await callGas(
      {
        action: 'set_publish_mode',
        examId: body.examId,
        publishMode: body.publishMode
      },
      body.grade
    );
    return res.status(result.status).json(result.body);
  }

  if (action !== 'get_review') {
    return res.status(400).json({ ok: false, error: 'Action không được hỗ trợ' });
  }

  const attemptId = String(body.attemptId || body.attemptToken || '').trim();
  if (!attemptId) {
    return res.status(400).json({ ok: false, error: 'Thiếu attemptId' });
  }

  const result = await callGas(
    {
      action: 'get_review',
      attemptId
    },
    body.grade
  );

  return res.status(result.status).json(result.body);
}
