const express = require('express');
const crypto  = require('crypto');
const bcrypt  = require('bcryptjs');
const pool    = require('../config/db');
const { authenticate } = require('../middleware/auth');

let nodemailer = null;
try { nodemailer = require('nodemailer'); } catch { /* 선택 의존성 */ }

const router = express.Router();

/* ───────────────────────── 공통 유틸 ───────────────────────── */

const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

// 이메일 발송 가능 여부 (.env 에 SMTP 설정이 있어야 함)
const mailEnabled = () => !!(nodemailer && process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

let transporter = null;
function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return transporter;
}

// 아이디(이메일) 일부 마스킹: 20231234@daejin.ac.kr → 20****34@daejin.ac.kr
function maskEmail(email) {
  const [local, domain] = String(email).split('@');
  if (!domain) return email;
  if (local.length <= 2) return `${local[0]}*@${domain}`;
  if (local.length <= 4) return `${local.slice(0, 1)}${'*'.repeat(local.length - 2)}${local.slice(-1)}@${domain}`;
  return `${local.slice(0, 2)}${'*'.repeat(local.length - 4)}${local.slice(-2)}@${domain}`;
}

// 간단한 IP 기반 요청 제한 (무차별 대입·대량 조회 방지)
function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const key = `${req.ip}:${req.baseUrl}${req.path}`;
    const now = Date.now();
    const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
    if (arr.length >= max) {
      return res.status(429).json({ message: '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.' });
    }
    arr.push(now);
    hits.set(key, arr);
    if (hits.size > 5000) hits.clear();
    next();
  };
}
const lookupLimit = rateLimit({ windowMs: 10 * 60 * 1000, max: 10 });
const resetLimit  = rateLimit({ windowMs: 10 * 60 * 1000, max: 8 });

async function notify(userIds, message, link = null) {
  if (!userIds.length) return;
  await pool.query(`INSERT INTO notifications (user_id, message, link) VALUES ?`, [userIds.map(id => [id, message, link])]);
}

/* ───────────────────────── 아이디 찾기 ───────────────────────── */
// 이름 또는 닉네임으로 가입된 아이디(이메일)를 일부 가려서 안내
router.post('/find-id', lookupLimit, async (req, res) => {
  const keyword = String(req.body.keyword || '').trim();
  if (!keyword) return res.status(400).json({ message: '이름 또는 닉네임을 입력해주세요.' });
  try {
    const [rows] = await pool.query(
      `SELECT email, created_at FROM users
       WHERE (name = ? OR nickname = ?) AND is_active = 1
       ORDER BY created_at ASC LIMIT 5`,
      [keyword, keyword]
    );
    res.json({ accounts: rows.map(r => ({ email: maskEmail(r.email), created_at: r.created_at })) });
  } catch (err) {
    console.error('아이디 찾기 에러:', err);
    res.status(500).json({ message: '서버 오류가 발생했습니다.' });
  }
});

/* ───────────────────────── 비밀번호 재설정 ───────────────────────── */
// 방식 안내 (프론트에서 화면 구성에 사용)
router.get('/password-reset/mode', (req, res) => {
  res.json({ mode: mailEnabled() ? 'email' : 'admin' });
});

// 1단계: 재설정 요청
//  - email 모드: 6자리 인증번호를 메일로 발송 (15분 유효, 5회 오입력 시 무효)
//  - admin 모드: 요청자에게만 일회용 요청 코드를 발급하고, 편집장이 본인 여부 확인 후 승인
router.post('/password-reset/request', resetLimit, async (req, res) => {
  const email     = String(req.body.email || '').trim().toLowerCase();
  const realName  = String(req.body.real_name || '').trim();
  const idNumber  = String(req.body.id_number || '').trim();
  if (!email) return res.status(400).json({ message: '이메일을 입력해주세요.' });

  try {
    const [[user]] = await pool.query(
      `SELECT id, name, email, verified_real_name, verified_id FROM users WHERE LOWER(email) = ? AND is_active = 1`,
      [email]
    );

    // ── 이메일 인증 방식 ──
    if (mailEnabled()) {
      if (user) {
        const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
        await pool.query(`UPDATE password_resets SET status = 'expired' WHERE user_id = ? AND status IN ('pending','approved')`, [user.id]);
        await pool.query(
          `INSERT INTO password_resets (user_id, method, secret_hash, status, expires_at)
           VALUES (?, 'email', ?, 'approved', NOW() + INTERVAL 15 MINUTE)`,
          [user.id, sha256(code)]
        );
        try {
          await getTransporter().sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to: user.email,
            subject: '[대진대학교 미디어센터] 비밀번호 재설정 인증번호',
            text: `${user.name}님, 비밀번호 재설정 인증번호는 ${code} 입니다.\n15분 안에 입력해주세요.\n본인이 요청하지 않았다면 이 메일을 무시하세요.`,
          });
        } catch (mailErr) {
          console.error('재설정 메일 발송 실패:', mailErr.message);
          return res.status(502).json({ message: '메일 발송에 실패했습니다. 잠시 후 다시 시도해주세요.' });
        }
      }
      // 가입 여부를 노출하지 않도록 항상 같은 응답
      return res.json({ mode: 'email', message: '가입된 이메일이라면 인증번호가 발송되었습니다. (15분 유효)' });
    }

    // ── 관리자 승인 방식 ──
    const requestToken = crypto.randomBytes(24).toString('hex');
    if (user) {
      const identityMatch = !!(user.verified_real_name && user.verified_id &&
        realName === user.verified_real_name && idNumber === user.verified_id);

      await pool.query(`UPDATE password_resets SET status = 'expired' WHERE user_id = ? AND status IN ('pending','approved')`, [user.id]);
      await pool.query(
        `INSERT INTO password_resets
          (user_id, method, secret_hash, status, claimed_name, claimed_id, identity_match, expires_at)
         VALUES (?, 'admin', ?, 'pending', ?, ?, ?, NOW() + INTERVAL 3 DAY)`,
        [user.id, sha256(requestToken), realName || null, idNumber || null, identityMatch ? 1 : 0]
      );

      const [admins] = await pool.query(`SELECT id FROM users WHERE role = 'admin' AND is_active = 1`);
      await notify(admins.map(a => a.id), `🔑 비밀번호 재설정 요청 — ${user.name} (${maskEmail(user.email)})`, '/admin?tab=password-resets');
      // 계정 주인에게도 알림 (도용 시도 인지용)
      await notify([user.id], '🔑 내 계정에 비밀번호 재설정 요청이 접수되었습니다. 본인이 요청하지 않았다면 편집장에게 알려주세요.');
    }

    res.json({
      mode: 'admin',
      request_token: requestToken,
      message: '재설정 요청이 접수되었습니다. 편집장이 본인 여부를 확인한 뒤 승인하면 비밀번호를 변경할 수 있습니다.',
    });
  } catch (err) {
    console.error('비밀번호 재설정 요청 에러:', err);
    res.status(500).json({ message: '서버 오류가 발생했습니다.' });
  }
});

// admin 모드: 요청 코드로 승인 여부 조회
router.post('/password-reset/status', resetLimit, async (req, res) => {
  const token = String(req.body.request_token || '');
  if (!token) return res.status(400).json({ message: '요청 코드가 필요합니다.' });
  try {
    const [[row]] = await pool.query(
      `SELECT status, expires_at, admin_note FROM password_resets WHERE secret_hash = ? AND method = 'admin'`,
      [sha256(token)]
    );
    // 존재하지 않는 계정에 대한 요청도 '대기'로 응답 (가입 여부 비노출)
    if (!row) return res.json({ status: 'pending' });
    const expired = new Date(row.expires_at) < new Date() && row.status !== 'used';
    res.json({ status: expired ? 'expired' : row.status, admin_note: row.admin_note || null });
  } catch (err) {
    res.status(500).json({ message: '서버 오류가 발생했습니다.' });
  }
});

// 2단계: 새 비밀번호 설정
router.post('/password-reset/confirm', resetLimit, async (req, res) => {
  const { email, code, request_token, new_password } = req.body;
  if (!new_password || String(new_password).length < 6) {
    return res.status(400).json({ message: '새 비밀번호는 최소 6자 이상이어야 합니다.' });
  }

  try {
    let row;
    if (request_token) {
      [[row]] = await pool.query(
        `SELECT * FROM password_resets WHERE secret_hash = ? AND method = 'admin'`,
        [sha256(request_token)]
      );
      if (!row || row.status !== 'approved' || new Date(row.expires_at) < new Date()) {
        return res.status(400).json({ message: '승인되지 않았거나 만료된 요청입니다.' });
      }
    } else {
      const normEmail = String(email || '').trim().toLowerCase();
      if (!normEmail || !code) return res.status(400).json({ message: '이메일과 인증번호를 입력해주세요.' });
      [[row]] = await pool.query(
        `SELECT pr.* FROM password_resets pr JOIN users u ON u.id = pr.user_id
         WHERE LOWER(u.email) = ? AND pr.method = 'email' AND pr.status = 'approved' AND pr.expires_at > NOW()
         ORDER BY pr.id DESC LIMIT 1`,
        [normEmail]
      );
      if (!row) return res.status(400).json({ message: '인증번호가 올바르지 않거나 만료되었습니다.' });
      if (row.attempts >= 5) {
        await pool.query(`UPDATE password_resets SET status = 'expired' WHERE id = ?`, [row.id]);
        return res.status(400).json({ message: '입력 횟수를 초과했습니다. 인증번호를 다시 요청해주세요.' });
      }
      if (sha256(String(code).trim()) !== row.secret_hash) {
        await pool.query(`UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?`, [row.id]);
        return res.status(400).json({ message: '인증번호가 올바르지 않습니다.' });
      }
    }

    const hashed = await bcrypt.hash(String(new_password), 12);
    await pool.query(`UPDATE users SET password = ? WHERE id = ?`, [hashed, row.user_id]);
    await pool.query(`UPDATE password_resets SET status = 'used', used_at = NOW() WHERE id = ?`, [row.id]);
    await pool.query(`UPDATE password_resets SET status = 'expired' WHERE user_id = ? AND status IN ('pending','approved')`, [row.user_id]);
    await notify([row.user_id], '🔐 비밀번호가 재설정되었습니다. 본인이 변경하지 않았다면 즉시 편집장에게 알려주세요.');

    res.json({ message: '비밀번호가 변경되었습니다. 새 비밀번호로 로그인해주세요.' });
  } catch (err) {
    console.error('비밀번호 재설정 에러:', err);
    res.status(500).json({ message: '서버 오류가 발생했습니다.' });
  }
});

/* ───────────────────────── 관리자: 재설정 요청 관리 ───────────────────────── */
const adminOnly = (req, res, next) =>
  req.user.role === 'admin' ? next() : res.status(403).json({ message: '권한이 없습니다.' });

router.get('/admin/password-resets', authenticate, adminOnly, async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT pr.id, pr.status, pr.claimed_name, pr.claimed_id, pr.identity_match,
             pr.admin_note, pr.created_at, pr.expires_at,
             u.id AS user_id, u.name, u.nickname, u.email, u.role,
             u.verified_status, u.verified_type, u.verified_real_name, u.verified_department, u.verified_id
      FROM password_resets pr JOIN users u ON u.id = pr.user_id
      WHERE pr.method = 'admin' AND pr.created_at >= NOW() - INTERVAL 30 DAY
      ORDER BY pr.status = 'pending' DESC, pr.created_at DESC
    `);
    res.json({ requests: rows });
  } catch (err) {
    res.status(500).json({ message: '서버 오류' });
  }
});

router.get('/admin/password-resets/pending-count', authenticate, adminOnly, async (req, res) => {
  try {
    const [[{ count }]] = await pool.query(
      `SELECT COUNT(*) AS count FROM password_resets WHERE method = 'admin' AND status = 'pending' AND expires_at > NOW()`
    );
    res.json({ count });
  } catch (err) {
    res.status(500).json({ message: '서버 오류' });
  }
});

router.put('/admin/password-resets/:id/approve', authenticate, adminOnly, async (req, res) => {
  try {
    const [r] = await pool.query(
      `UPDATE password_resets
       SET status = 'approved', approved_by = ?, expires_at = NOW() + INTERVAL 24 HOUR
       WHERE id = ? AND method = 'admin' AND status = 'pending' AND expires_at > NOW()`,
      [req.user.id, req.params.id]
    );
    if (!r.affectedRows) return res.status(400).json({ message: '승인할 수 없는 요청입니다. (만료 또는 처리됨)' });
    res.json({ message: '승인되었습니다. 요청자가 24시간 안에 새 비밀번호를 설정할 수 있습니다.' });
  } catch (err) {
    res.status(500).json({ message: '서버 오류' });
  }
});

router.put('/admin/password-resets/:id/reject', authenticate, adminOnly, async (req, res) => {
  try {
    const [r] = await pool.query(
      `UPDATE password_resets SET status = 'rejected', admin_note = ?, approved_by = ?
       WHERE id = ? AND method = 'admin' AND status = 'pending'`,
      [req.body.note || null, req.user.id, req.params.id]
    );
    if (!r.affectedRows) return res.status(400).json({ message: '거절할 수 없는 요청입니다.' });
    res.json({ message: '거절되었습니다.' });
  } catch (err) {
    res.status(500).json({ message: '서버 오류' });
  }
});

/* ───────────────────────── 내 활동 (프로필) ───────────────────────── */
// 내가 작성한 댓글 + 해당 기사
router.get('/me/comments', authenticate, async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT c.id, c.article_id, c.article_type, c.body, c.parent_id, c.is_blurred, c.created_at,
             COALESCE(a.title, oa.title) AS article_title
      FROM comments c
      LEFT JOIN articles a         ON c.article_type = 'newspaper' AND a.id = c.article_id
      LEFT JOIN online_articles oa ON c.article_type = 'online'    AND oa.id = c.article_id
      WHERE c.user_id = ? AND c.is_deleted = 0
      ORDER BY c.created_at DESC
      LIMIT 50
    `, [req.user.id]);
    res.json({ comments: rows });
  } catch (err) {
    console.error('내 댓글 조회 에러:', err);
    res.status(500).json({ message: '서버 오류' });
  }
});

// 최근 조회한 기사 (최대 7개, 기사별 마지막 조회 기준)
router.get('/me/recent-views', authenticate, async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT rv.article_id, rv.article_type, rv.last_viewed,
             COALESCE(a.title, oa.title)           AS title,
             COALESCE(a.photo1_url, oa.photo1_url) AS photo1_url
      FROM (
        SELECT article_id, article_type, MAX(created_at) AS last_viewed
        FROM article_views
        WHERE user_id = ? AND view_type = 'view'
        GROUP BY article_id, article_type
      ) rv
      LEFT JOIN articles a         ON rv.article_type = 'newspaper' AND a.id = rv.article_id  AND a.status = 'approved'
      LEFT JOIN online_articles oa ON rv.article_type = 'online'    AND oa.id = rv.article_id AND oa.status = 'approved'
      WHERE a.id IS NOT NULL OR oa.id IS NOT NULL
      ORDER BY rv.last_viewed DESC
      LIMIT 7
    `, [req.user.id]);
    res.json({ articles: rows });
  } catch (err) {
    console.error('최근 본 기사 조회 에러:', err);
    res.status(500).json({ message: '서버 오류' });
  }
});

module.exports = router;
module.exports.maskEmail = maskEmail;
