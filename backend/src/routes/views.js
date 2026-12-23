const express = require('express');
const pool = require('../config/db');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

// ─── 조회수 기록 (비로그인 포함, 기자/관리자 제외) ───
router.post('/:id/view', async (req, res) => {
  const articleId = req.params.id;
  const token = req.headers.authorization?.split(' ')[1];
  let viewerId = null;

  // 토큰이 있으면 기자/관리자 여부 확인
  if (token) {
    try {
      const jwt = require('jsonwebtoken');
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (decoded.role === 'admin' || decoded.role === 'reporter') {
        return res.json({ counted: false });
      }
      viewerId = decoded.id;
    } catch {}
  }

  try {
    // article_type을 반드시 명시 (온라인 기사와 id가 겹쳐도 섞이지 않도록)
    const [ins] = await pool.query(
      `INSERT INTO article_views (article_id, article_type, user_id, view_type) VALUES (?, 'newspaper', ?, 'view')`,
      [articleId, viewerId]
    );
    // articles 테이블 캐시 업데이트
    await pool.query(
      `UPDATE articles SET view_count = (SELECT COUNT(*) FROM article_views WHERE article_id = ? AND article_type = 'newspaper' AND view_type = 'view') WHERE id = ?`,
      [articleId, articleId]
    );
    res.json({ counted: true, view_id: ins.insertId });
  } catch (err) {
    console.error('조회수 기록 에러:', err.message);
    res.json({ counted: false });
  }
});

// ─── 체류시간 기록 ───
router.post('/:id/read-time', async (req, res) => {
  const articleId = req.params.id;
  const { seconds } = req.body;
  if (!seconds || seconds < 3) return res.json({ ok: false });

  // sendBeacon은 Authorization 헤더를 지원하지 않으므로 쿼리스트링 토큰도 함께 확인
  const token = req.headers.authorization?.split(' ')[1] || req.query.token;
  if (token) {
    try {
      const jwt = require('jsonwebtoken');
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (decoded.role === 'admin' || decoded.role === 'reporter') {
        return res.json({ ok: false });
      }
    } catch {}
  }

  try {
    const ok = await recordReadTime(articleId, 'newspaper', req.body.view_id, seconds);
    res.json({ ok });
  } catch (err) {
    console.error('체류시간 기록 에러:', err.message);
    res.json({ ok: false });
  }
});

// ─── 기사 통계 조회 (기자/관리자용) ───
router.get('/:id/stats', authenticate, async (req, res) => {
  if (req.user.role !== 'admin' && req.user.role !== 'reporter') {
    return res.status(403).json({ message: '권한이 없습니다.' });
  }
  try {
    const [[viewRow]] = await pool.query(
      `SELECT COUNT(*) AS view_count FROM article_views WHERE article_id = ? AND article_type = 'newspaper' AND view_type = 'view'`,
      [req.params.id]
    );
    const [[timeRow]] = await pool.query(
      `SELECT COUNT(*) AS read_count, IFNULL(AVG(seconds),0) AS avg_seconds
       FROM article_read_times WHERE article_id = ? AND article_type = 'newspaper'`,
      [req.params.id]
    );
    const [[commentRow]] = await pool.query(
      `SELECT COUNT(*) AS comment_count FROM comments WHERE article_id = ? AND article_type = 'newspaper' AND parent_id IS NULL AND is_deleted = 0`,
      [req.params.id]
    );

    // ── 대진대 핫이슈 산정용 상세 데이터 (최근 7일 vs 직전 7일, 3:2:1 가중치) ──
    const hot = await computeHotStats(req.params.id, 'newspaper');
    const hasViews = Number(viewRow.view_count) > 0;

    res.json({
      view_count: viewRow.view_count,
      read_count: hasViews ? timeRow.read_count : 0,
      avg_seconds: hasViews ? Math.round(timeRow.avg_seconds) : 0,
      comment_count: commentRow.comment_count,
      hot_issue: hot,
    });
  } catch (err) {
    res.status(500).json({ message: '서버 오류' });
  }
});

// ─── 체류시간 기록 공통 처리 (newspaper/online 공용) ───
// 반드시 실제로 집계된 조회(view_id)에 연결된 경우에만 기록하며, 조회 1건당 1회만 허용.
// → 조회수에 잡히지 않은 방문(기자/편집장, 중복 전송 등)의 체류시간이 점수에 섞이는 것을 방지
async function recordReadTime(articleId, articleType, viewId, seconds) {
  if (!viewId) return false;
  const [[view]] = await pool.query(
    `SELECT v.id FROM article_views v
     WHERE v.id = ? AND v.article_id = ? AND v.article_type = ? AND v.view_type = 'view'
       AND NOT EXISTS (SELECT 1 FROM article_read_times rt WHERE rt.view_id = v.id)`,
    [viewId, articleId, articleType]
  );
  if (!view) return false;
  await pool.query(
    `INSERT INTO article_read_times (article_id, article_type, view_id, seconds) VALUES (?, ?, ?, ?)`,
    [articleId, articleType, viewId, Math.min(Math.round(seconds), 3600)]
  );
  return true;
}

// 핫이슈 점수식 (조회수가 0이면 체류시간 점수도 0)
const HOT_SCORE_SQL = `(IFNULL(v.cnt,0)*3 + IF(IFNULL(v.cnt,0) > 0, IFNULL(rt.avg_sec,0), 0)*2 + IFNULL(cm.cnt,0))`;

// ─── 핫이슈 점수 산정에 사용되는 상세 수치 계산 (newspaper/online 공용) ───
// 가중치: 조회수 x3, 평균 체류시간(초) x2, 댓글수 x1 (3:2:1 비율)
async function computeHotStats(articleId, articleType) {
  const [[curr]] = await pool.query(
    `SELECT
      IFNULL((SELECT COUNT(*) FROM article_views WHERE article_id = ? AND article_type = ? AND view_type = 'view' AND created_at >= NOW() - INTERVAL 7 DAY), 0) AS view_7d,
      IFNULL((SELECT AVG(seconds) FROM article_read_times WHERE article_id = ? AND article_type = ? AND created_at >= NOW() - INTERVAL 7 DAY), 0) AS avg_sec_7d,
      IFNULL((SELECT COUNT(*) FROM comments WHERE article_id = ? AND article_type = ? AND parent_id IS NULL AND is_deleted = 0 AND created_at >= NOW() - INTERVAL 7 DAY), 0) AS comment_7d
    `,
    [articleId, articleType, articleId, articleType, articleId, articleType]
  );
  const [[prev]] = await pool.query(
    `SELECT
      IFNULL((SELECT COUNT(*) FROM article_views WHERE article_id = ? AND article_type = ? AND view_type = 'view' AND created_at >= NOW() - INTERVAL 14 DAY AND created_at < NOW() - INTERVAL 7 DAY), 0) AS view_prev_7d
    `,
    [articleId, articleType]
  );

  const view7d    = Number(curr.view_7d) || 0;
  const avgSec7d  = Number(curr.view_7d) > 0 ? Math.round(Number(curr.avg_sec_7d) || 0) : 0;
  const comment7d = Number(curr.comment_7d) || 0;
  const viewPrev7d = Number(prev.view_prev_7d) || 0;

  const viewGrowthRate = viewPrev7d > 0
    ? Math.round(((view7d - viewPrev7d) / viewPrev7d) * 1000) / 10
    : (view7d > 0 ? 100 : 0);

  const viewScore    = view7d * 3;
  const timeScore    = avgSec7d * 2;
  const commentScore = comment7d * 1;
  const hotScore     = viewScore + timeScore + commentScore;

  // 전체 승인 기사(신문+온라인) 중 현재 순위 산정
  const [[rankRow]] = await pool.query(`
    SELECT COUNT(*) AS higher_count, (
      SELECT COUNT(*) FROM (
        SELECT a.id FROM articles a WHERE a.status = 'approved'
        UNION ALL
        SELECT oa.id FROM online_articles oa WHERE oa.status = 'approved'
      ) t
    ) AS total_count
    FROM (
      SELECT
        a.id,
        ${HOT_SCORE_SQL} AS hot_score
      FROM articles a
      LEFT JOIN (SELECT article_id, COUNT(*) AS cnt FROM article_views WHERE view_type='view' AND article_type='newspaper' AND created_at >= NOW() - INTERVAL 7 DAY GROUP BY article_id) v ON v.article_id = a.id
      LEFT JOIN (SELECT article_id, AVG(seconds) AS avg_sec FROM article_read_times WHERE article_type='newspaper' AND created_at >= NOW() - INTERVAL 7 DAY GROUP BY article_id) rt ON rt.article_id = a.id
      LEFT JOIN (SELECT article_id, COUNT(*) AS cnt FROM comments WHERE article_type='newspaper' AND parent_id IS NULL AND is_deleted=0 AND created_at >= NOW() - INTERVAL 7 DAY GROUP BY article_id) cm ON cm.article_id = a.id
      WHERE a.status = 'approved'
      UNION ALL
      SELECT
        oa.id,
        ${HOT_SCORE_SQL} AS hot_score
      FROM online_articles oa
      LEFT JOIN (SELECT article_id, COUNT(*) AS cnt FROM article_views WHERE view_type='view' AND article_type='online' AND created_at >= NOW() - INTERVAL 7 DAY GROUP BY article_id) v ON v.article_id = oa.id
      LEFT JOIN (SELECT article_id, AVG(seconds) AS avg_sec FROM article_read_times WHERE article_type='online' AND created_at >= NOW() - INTERVAL 7 DAY GROUP BY article_id) rt ON rt.article_id = oa.id
      LEFT JOIN (SELECT article_id, COUNT(*) AS cnt FROM comments WHERE article_type='online' AND parent_id IS NULL AND is_deleted=0 AND created_at >= NOW() - INTERVAL 7 DAY GROUP BY article_id) cm ON cm.article_id = oa.id
      WHERE oa.status = 'approved'
    ) ranked
    WHERE ranked.hot_score > ?
  `, [hotScore]);

  return {
    view_7d: view7d,
    view_prev_7d: viewPrev7d,
    view_growth_rate: viewGrowthRate,
    avg_sec_7d: avgSec7d,
    comment_7d: comment7d,
    weights: { view: 3, time: 2, comment: 1 },
    view_score: viewScore,
    time_score: timeScore,
    comment_score: commentScore,
    hot_score: hotScore,
    rank: rankRow.higher_count + 1,
    total_candidates: rankRow.total_count,
  };
}

// ─── 핫이슈 (최근 7일, 점수 = 조회수*3 + 체류시간평균*2 + 댓글수*1) ───
router.get('/hot-issues', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 8;
    // page 파라미터가 있으면 전체 기사를 핫이슈 순으로 페이지 단위 반환 (핫이슈 전체보기 페이지용)
    const paged = req.query.page !== undefined;
    const page  = Math.max(1, parseInt(req.query.page) || 1);
    const limitSql = paged ? '' : 'LIMIT ?';
    const limitParams = paged ? [] : [limit];
    const [rows] = await pool.query(`
      SELECT
        a.id, a.title, a.subtitle, a.body, a.photo1_url, a.reporter_name, a.approved_at,
        ns.section_key, ns.section_name, ns.page_number, ns.category,
        n.issue_number, n.title AS newspaper_title,
        IFNULL(v.cnt, 0)              AS view_count,
        IF(IFNULL(v.cnt, 0) > 0, IFNULL(rt.avg_sec, 0), 0) AS avg_read_sec,
        IFNULL(cm.cnt, 0)             AS comment_count,
        ${HOT_SCORE_SQL} AS hot_score,
        'newspaper'                   AS article_type
      FROM articles a
      JOIN newspaper_sections ns ON a.section_id = ns.id
      JOIN newspapers n           ON a.newspaper_id = n.id
      LEFT JOIN (
        SELECT article_id, COUNT(*) AS cnt
        FROM article_views
        WHERE view_type = 'view' AND article_type = 'newspaper' AND created_at >= NOW() - INTERVAL 7 DAY
        GROUP BY article_id
      ) v  ON v.article_id = a.id
      LEFT JOIN (
        SELECT article_id, AVG(seconds) AS avg_sec
        FROM article_read_times
        WHERE article_type = 'newspaper' AND created_at >= NOW() - INTERVAL 7 DAY
        GROUP BY article_id
      ) rt ON rt.article_id = a.id
      LEFT JOIN (
        SELECT article_id, COUNT(*) AS cnt
        FROM comments
        WHERE article_type = 'newspaper' AND parent_id IS NULL AND is_deleted = 0
          AND created_at >= NOW() - INTERVAL 7 DAY
        GROUP BY article_id
      ) cm ON cm.article_id = a.id
      WHERE a.status = 'approved'
      ORDER BY hot_score DESC, a.approved_at DESC
      ${limitSql}
    `, limitParams);

    // 온라인 기사도 합산
    const [oRows] = await pool.query(`
      SELECT
        oa.id, oa.title, oa.subtitle, oa.body, oa.photo1_url, oa.reporter_name, oa.approved_at,
        NULL AS section_key, '온라인' AS section_name, NULL AS page_number, NULL AS category,
        NULL AS issue_number, NULL AS newspaper_title,
        IFNULL(v.cnt, 0)             AS view_count,
        IF(IFNULL(v.cnt, 0) > 0, IFNULL(rt.avg_sec, 0), 0) AS avg_read_sec,
        IFNULL(cm.cnt, 0)            AS comment_count,
        ${HOT_SCORE_SQL} AS hot_score,
        'online'                     AS article_type
      FROM online_articles oa
      LEFT JOIN (
        SELECT article_id, COUNT(*) AS cnt
        FROM article_views
        WHERE view_type = 'view' AND article_type = 'online' AND created_at >= NOW() - INTERVAL 7 DAY
        GROUP BY article_id
      ) v  ON v.article_id = oa.id
      LEFT JOIN (
        SELECT article_id, AVG(seconds) AS avg_sec
        FROM article_read_times
        WHERE article_type = 'online' AND created_at >= NOW() - INTERVAL 7 DAY
        GROUP BY article_id
      ) rt ON rt.article_id = oa.id
      LEFT JOIN (
        SELECT article_id, COUNT(*) AS cnt
        FROM comments
        WHERE article_type = 'online' AND parent_id IS NULL AND is_deleted = 0
          AND created_at >= NOW() - INTERVAL 7 DAY
        GROUP BY article_id
      ) cm ON cm.article_id = oa.id
      WHERE oa.status = 'approved'
      ORDER BY hot_score DESC, oa.approved_at DESC
      ${limitSql}
    `, limitParams);

    const sortedAll = [...rows, ...oRows].sort((a, b) =>
      (b.hot_score - a.hot_score) || (new Date(b.approved_at) - new Date(a.approved_at))
    );

    if (paged) {
      const total = sortedAll.length;
      const start = (page - 1) * limit;
      const articles = sortedAll.slice(start, start + limit)
        .map((a, i) => ({ ...a, hot_rank: start + i + 1 }));
      return res.json({ articles, total, page, totalPages: Math.max(1, Math.ceil(total / limit)) });
    }

    const combined = sortedAll.slice(0, limit);

    res.json({ articles: combined });
  } catch (err) {
    console.error('핫이슈 에러:', err);
    res.status(500).json({ message: '서버 오류' });
  }
});

module.exports = router;
module.exports.computeHotStats = computeHotStats;
module.exports.recordReadTime = recordReadTime;
