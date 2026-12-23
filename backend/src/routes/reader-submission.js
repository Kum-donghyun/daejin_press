const express = require('express');
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');
const pool    = require('../config/db');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

/* ── 분량 규정 (원고지 200자 기준, 기사 작성 페이지와 동일한 계산식) ── */
const MIN_VOLUME = 6.0;
const MAX_VOLUME = 6.8;
const CORNERS    = ['칼럼', '학생한마디'];
const MAX_PENDING = 3;

function calcManuscriptVolume(text) {
  if (!text) return 0;
  let count = 0;
  for (const ch of String(text)) {
    if (/[\u3131-\uD7AF]/.test(ch)) count += 1;
    else if (/[a-zA-Z0-9]/.test(ch)) count += 0.5;
    else if (ch === ' ') count += 1;
    else if (ch === '\n') count += 0;
    else count += 1;
  }
  return Math.round((count / 200) * 10) / 10;
}

/* ── 사진 업로드 ── */
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, path.join(__dirname, '../../uploads')),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `reader_${Date.now()}_${Math.random().toString(36).slice(2, 11)}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(path.extname(file.originalname).toLowerCase())) cb(null, true);
    else cb(new Error('이미지 파일(jpg, png, gif, webp)만 업로드 가능합니다.'));
  },
}).fields([{ name: 'photo1', maxCount: 1 }, { name: 'photo2', maxCount: 1 }]);

const uploadMw = (req, res, next) =>
  upload(req, res, err => (err ? res.status(400).json({ message: err.message }) : next()));

// 반려·철회된 원고의 업로드 사진 삭제
function removePhotos(s) {
  for (const url of [s.photo1_url, s.photo2_url]) {
    if (url && url.startsWith('/uploads/')) {
      fs.unlink(path.join(__dirname, '../..', url), () => {});
    }
  }
}

/* ── 공통 ── */
async function notify(userIds, message, link = null) {
  if (!userIds.length) return;
  await pool.query(`INSERT INTO notifications (user_id, message, link) VALUES ?`, [userIds.map(id => [id, message, link])]);
}
const adminOnly = (req, res, next) =>
  req.user.role === 'admin' ? next() : res.status(403).json({ message: '권한이 없습니다.' });

async function getVerifiedReader(userId) {
  const [[u]] = await pool.query(
    `SELECT id, role, email, verified_status, verified_type, verified_real_name, verified_department, verified_id
     FROM users WHERE id = ? AND is_active = 1`,
    [userId]
  );
  return u && u.verified_status === 'approved' ? u : null;
}

// 아직 발행되지 않은(작성 중인) 가장 가까운 다음 호수
async function getNextIssue() {
  const [[np]] = await pool.query(
    `SELECT id, issue_number, title FROM newspapers
     WHERE status IN ('draft', 'in_progress')
     ORDER BY issue_number ASC LIMIT 1`
  );
  return np || null;
}

/* ───────────────────────── 독자 ───────────────────────── */

// 투고 자격 + 실명 인증 정보 (폼 기본값용)
router.get('/eligibility', authenticate, async (req, res) => {
  try {
    const u = await getVerifiedReader(req.user.id);
    if (!u) return res.json({ eligible: false });
    res.json({
      eligible: true,
      verified: {
        type: u.verified_type,
        name: u.verified_real_name,
        department: u.verified_department,
        id_number: u.verified_id,
      },
      rules: { min_volume: MIN_VOLUME, max_volume: MAX_VOLUME },
    });
  } catch (err) {
    res.status(500).json({ message: '서버 오류' });
  }
});

// 내 투고 (검토 대기 중)
router.get('/mine', authenticate, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, title, volume, created_at FROM reader_submissions WHERE user_id = ? ORDER BY created_at DESC`,
      [req.user.id]
    );
    res.json({ submissions: rows });
  } catch (err) {
    res.status(500).json({ message: '서버 오류' });
  }
});

// 투고 (컨펌 요청)
router.post('/', authenticate, uploadMw, async (req, res) => {
  // 검증 실패 등으로 접수되지 않으면 업로드된 사진 정리
  res.on('finish', () => {
    if (res.statusCode >= 400) {
      Object.values(req.files || {}).flat().forEach(f => fs.unlink(f.path, () => {}));
    }
  });
  try {
    const u = await getVerifiedReader(req.user.id);
    if (!u) return res.status(403).json({ message: '실명 인증을 완료한 독자만 투고할 수 있습니다.' });

    const name       = String(req.body.name || '').trim();
    const department = String(req.body.department || '').trim();
    const idNumber   = String(req.body.id_number || '').trim();
    const title      = String(req.body.title || '').trim();
    const subtitle   = String(req.body.subtitle || '').trim();
    const body       = String(req.body.body || '').replace(/\r\n/g, '\n').trim();
    const caption1   = String(req.body.caption1 || '').trim();
    const caption2   = String(req.body.caption2 || '').trim();

    if (!name || !department || !idNumber) return res.status(400).json({ message: '이름, 학과(부서), 학번(교번)은 필수입니다.' });
    if (u.verified_type === 'student' && !/^\d{8}$/.test(idNumber)) return res.status(400).json({ message: '학번은 8자리 숫자로 입력해주세요.' });
    // 타인 명의 투고 방지: 실명 인증 정보와 일치해야 함
    if (name !== u.verified_real_name || idNumber !== u.verified_id) {
      return res.status(400).json({ message: '이름과 학번(교번)이 실명 인증 정보와 일치하지 않습니다.' });
    }
    if (!title) return res.status(400).json({ message: '제목을 입력해주세요.' });

    const volume = calcManuscriptVolume(body);
    if (volume < MIN_VOLUME) return res.status(400).json({ message: `원고 분량이 부족합니다. (현재 ${volume}매 / 최소 ${MIN_VOLUME}매)` });
    if (volume > MAX_VOLUME) return res.status(400).json({ message: `원고 분량을 초과했습니다. (현재 ${volume}매 / 최대 ${MAX_VOLUME}매)` });

    const [[{ cnt }]] = await pool.query(`SELECT COUNT(*) AS cnt FROM reader_submissions WHERE user_id = ?`, [u.id]);
    if (cnt >= MAX_PENDING) return res.status(400).json({ message: `검토 대기 중인 원고는 최대 ${MAX_PENDING}건까지 투고할 수 있습니다.` });

    const f = req.files || {};
    const photo1 = f.photo1?.[0] ? `/uploads/${f.photo1[0].filename}` : null;
    const photo2 = f.photo2?.[0] ? `/uploads/${f.photo2[0].filename}` : null;

    const [r] = await pool.query(
      `INSERT INTO reader_submissions
        (user_id, name, department, id_number, verified_type, title, subtitle, body, volume,
         photo1_url, caption1, photo2_url, caption2)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [u.id, name, department, idNumber, u.verified_type, title, subtitle || null, body, volume,
       photo1, photo1 ? caption1 || null : null, photo2, photo2 ? caption2 || null : null]
    );

    const [admins] = await pool.query(`SELECT id FROM users WHERE role = 'admin' AND is_active = 1`);
    await notify(admins.map(a => a.id), `✉️ 독자 투고가 도착했습니다 — "${title}" (${name}, ${department})`, '/admin?tab=reader-submissions');

    res.status(201).json({ id: r.insertId, message: '투고가 접수되었습니다. 편집장 검토 결과는 알림으로 안내됩니다.' });
  } catch (err) {
    console.error('독자 투고 에러:', err);
    res.status(500).json({ message: '서버 오류가 발생했습니다.' });
  }
});

// 검토 전 투고 철회
router.delete('/mine/:id', authenticate, async (req, res) => {
  try {
    const [[s]] = await pool.query(`SELECT id, photo1_url, photo2_url FROM reader_submissions WHERE id = ? AND user_id = ?`, [req.params.id, req.user.id]);
    if (!s) return res.status(404).json({ message: '투고를 찾을 수 없습니다.' });
    await pool.query(`DELETE FROM reader_submissions WHERE id = ?`, [s.id]);
    removePhotos(s);
    res.json({ message: '투고를 철회했습니다.' });
  } catch (err) {
    res.status(500).json({ message: '서버 오류' });
  }
});

/* ───────────────────────── 편집장 ───────────────────────── */

router.get('/admin/list', authenticate, adminOnly, async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT rs.*, u.email AS user_email, u.nickname AS user_nickname
      FROM reader_submissions rs JOIN users u ON u.id = rs.user_id
      ORDER BY rs.created_at ASC
    `);
    const next = await getNextIssue();
    res.json({ submissions: rows, next_issue: next, corners: CORNERS });
  } catch (err) {
    res.status(500).json({ message: '서버 오류' });
  }
});

router.get('/admin/pending-count', authenticate, adminOnly, async (req, res) => {
  try {
    const [[{ count }]] = await pool.query(`SELECT COUNT(*) AS count FROM reader_submissions`);
    res.json({ count });
  } catch (err) {
    res.status(500).json({ message: '서버 오류' });
  }
});

// 승인(발행): priority 1 = 다음 호 4면 배치 + 온라인 공개 / priority 2 = 온라인 외부원고
router.post('/admin/:id/approve', authenticate, adminOnly, async (req, res) => {
  const priority = Number(req.body.priority);
  const corner   = String(req.body.corner || '').trim();
  const reason   = String(req.body.reason || '').trim();
  if (![1, 2].includes(priority)) return res.status(400).json({ message: '발행 순위(1순위/2순위)를 선택해주세요.' });
  if (!reason) return res.status(400).json({ message: '발행 사유를 입력해주세요.' });
  if (priority === 1 && !CORNERS.includes(corner)) return res.status(400).json({ message: '1순위 발행 시 코너(칼럼/학생한마디)를 선택해주세요.' });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[s]] = await conn.query(`SELECT * FROM reader_submissions WHERE id = ? FOR UPDATE`, [req.params.id]);
    if (!s) { await conn.rollback(); return res.status(404).json({ message: '이미 처리되었거나 존재하지 않는 투고입니다.' }); }

    // 편집장 즉시 수정 반영
    const pick = (k) => (req.body[k] !== undefined ? String(req.body[k]).trim() : s[k]);
    const title    = pick('title');
    const subtitle = pick('subtitle') || null;
    const body     = pick('body');
    const caption1 = s.photo1_url ? (pick('caption1') || null) : null;
    const caption2 = s.photo2_url ? (pick('caption2') || null) : null;
    if (!title || !body) { await conn.rollback(); return res.status(400).json({ message: '제목과 본문은 비울 수 없습니다.' }); }

    let issueLabel = '온라인 외부원고';
    let newspaperId = null;
    if (priority === 1) {
      const next = await getNextIssue();
      if (!next) {
        await conn.rollback();
        return res.status(400).json({ message: '작성 중인 다음 호수 신문이 없어 1순위로 발행할 수 없습니다. 신문 호수를 먼저 만들거나 2순위로 발행해주세요.' });
      }
      newspaperId = next.id;
      issueLabel  = `제${next.issue_number}호 4면 ${corner}`;
    }

    const [ins] = await conn.query(
      `INSERT INTO online_articles
        (title, subtitle, body, photo1_url, caption1, photo2_url, caption2,
         reporter_id, reporter_name, reporter_email, status, approved_at,
         source, contributor_info, issue_label, newspaper_id, publish_priority, publish_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'approved', NOW(), 'reader', ?, ?, ?, ?, ?)`,
      [title, subtitle, body, s.photo1_url, caption1, s.photo2_url, caption2,
       s.user_id, s.name, s.department, issueLabel, newspaperId, priority, reason]
    );
    await conn.query(`DELETE FROM reader_submissions WHERE id = ?`, [s.id]);
    await conn.commit();

    const label = priority === 1 ? `1순위 발행 (${issueLabel})` : '2순위 발행 (온라인 외부원고)';
    await notify([s.user_id], `📰 투고하신 "${title}" 원고가 ${label}되었습니다. 사유: ${reason}`, `/online-article/${ins.insertId}`);

    res.json({ message: `${label} 완료`, online_article_id: ins.insertId });
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('독자 투고 승인 에러:', err);
    res.status(500).json({ message: '서버 오류가 발생했습니다.' });
  } finally {
    conn.release();
  }
});

// 반려: 사유 안내 후 원고 삭제
router.post('/admin/:id/reject', authenticate, adminOnly, async (req, res) => {
  const reason = String(req.body.reason || '').trim();
  if (!reason) return res.status(400).json({ message: '반려 사유를 입력해주세요.' });
  try {
    const [[s]] = await pool.query(`SELECT id, user_id, title, photo1_url, photo2_url FROM reader_submissions WHERE id = ?`, [req.params.id]);
    if (!s) return res.status(404).json({ message: '이미 처리되었거나 존재하지 않는 투고입니다.' });
    await pool.query(`DELETE FROM reader_submissions WHERE id = ?`, [s.id]);
    removePhotos(s);
    await notify([s.user_id], `↩️ 투고하신 "${s.title}" 원고가 반려되었습니다. 사유: ${reason} — 내용을 보완해 다시 투고해주세요.`, '/contribute');
    res.json({ message: '반려 처리되었습니다.' });
  } catch (err) {
    console.error('독자 투고 반려 에러:', err);
    res.status(500).json({ message: '서버 오류가 발생했습니다.' });
  }
});

module.exports = router;
module.exports.calcManuscriptVolume = calcManuscriptVolume;
