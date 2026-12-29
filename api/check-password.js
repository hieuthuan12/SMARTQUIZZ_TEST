// api/check-password.js - xác thực mật khẩu giáo viên/trình chiếu phía server Vercel
// Khai báo ADMIN_PASSWORD và PRESENT_PASSWORD trong Vercel Environment Variables.
// Có thể dùng TEACHER_PASSWORD làm mật khẩu chung dự phòng nếu chưa đặt riêng.

import { setCors } from './_gas.js';

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''), 'utf8');
  const y = Buffer.from(String(b || ''), 'utf8');
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export default async function handler(req, res) {
  setCors(res);
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, valid: false, error: 'Chỉ hỗ trợ phương thức POST' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const password = String(body.password || '').trim();
  const role = String(body.role || body.type || 'admin').trim().toLowerCase();
  if (!password) {
    return res.status(400).json({ ok: false, valid: false, error: 'Thiếu mật khẩu' });
  }

  const common = String(process.env.TEACHER_PASSWORD || '').trim();
  const admin = String(process.env.ADMIN_PASSWORD || common).trim();
  const present = String(process.env.PRESENT_PASSWORD || common || admin).trim();

  if (!admin && !present) {
    return res.status(500).json({ ok: false, valid: false, error: 'Chưa cấu hình mật khẩu giáo viên trên Vercel' });
  }

  const expected = role === 'present' ? present : admin;
  const valid = Boolean(expected) && safeEqual(password, expected);
  return res.status(valid ? 200 : 401).json({ ok: valid, valid, authenticated: valid, role });
}
