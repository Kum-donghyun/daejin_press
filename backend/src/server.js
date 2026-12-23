const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
require('dotenv').config();

const authRoutes = require('./routes/auth');
const newspaperRoutes = require('./routes/newspaper');
const articleRoutes = require('./routes/article');
const notificationRoutes = require('./routes/notification');
const positionRoutes = require('./routes/position');
const onlineArticleRoutes = require('./routes/online-article');
const videoNewsRoutes = require('./routes/video-news');
const tickerRoutes    = require('./routes/ticker');
const contactRoutes   = require('./routes/contact');
const viewsRoutes     = require('./routes/views');
const commentsRoutes  = require('./routes/comments');
const verifiedRoutes  = require('./routes/verified');
const accountRoutes   = require('./routes/account');
const readerSubmissionRoutes = require('./routes/reader-submission');
const pool = require('./config/db');

const app = express();
const PORT = process.env.PORT || 5000;

// uploads 폴더 생성
const uploadsDir = path.join(__dirname, '../uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// DB 마이그레이션: position / revised_at 컬럼 자동 추가
(async () => {
  const migrations = [
    {
      name: 'users.position',
      check: `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME='users' AND COLUMN_NAME='position'`,
      sql: `ALTER TABLE users ADD COLUMN position ENUM('기자','수습기자','편집장','부편집장') DEFAULT NULL`,
    },
    {
      name: 'articles.revised_at',
      check: `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME='articles' AND COLUMN_NAME='revised_at'`,
      sql: `ALTER TABLE articles ADD COLUMN revised_at TIMESTAMP NULL DEFAULT NULL COMMENT '승인 후 재수정된 시각'`,
    },
    {
      name: 'articles.confirm_target_id',
      check: `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME='articles' AND COLUMN_NAME='confirm_target_id'`,
      sql: `ALTER TABLE articles ADD COLUMN confirm_target_id INT NULL DEFAULT NULL COMMENT '컨펌 요청 대상 (편집장/부편집장) user id'`,
    },
    {
      name: 'newspapers.published_at',
      check: `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME='newspapers' AND COLUMN_NAME='published_at'`,
      sql: `ALTER TABLE newspapers ADD COLUMN published_at TIMESTAMP NULL DEFAULT NULL COMMENT '관리자가 명시적으로 발행 처리한 시각'`,
    },
    {
      name: 'newspaper_sections.category',
      check: `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME='newspaper_sections' AND COLUMN_NAME='category'`,
      sql: `ALTER TABLE newspaper_sections ADD COLUMN category VARCHAR(30) DEFAULT NULL COMMENT '지면 편집 단계에서 지정하는 기사 카테고리'`,
    },
    {
      name: 'articles.delete_requested_by',
      check: `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME='articles' AND COLUMN_NAME='delete_requested_by'`,
      sql: `ALTER TABLE articles ADD COLUMN delete_requested_by INT NULL DEFAULT NULL COMMENT '삭제 요청을 보낸 관리자 user id'`,
    },
    {
      name: 'articles.delete_request_status',
      check: `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME='articles' AND COLUMN_NAME='delete_request_status'`,
      sql: `ALTER TABLE articles ADD COLUMN delete_request_status ENUM('none','pending','rejected') NOT NULL DEFAULT 'none' COMMENT '승인된 기사 삭제 요청에 대한 작성 기자의 동의 상태'`,
    },
  ];
  for (const m of migrations) {
    try {
      const [[row]] = await pool.query(m.check);
      if (row.cnt === 0) {
        await pool.query(m.sql);
        console.log(`✅ ${m.name} 컬럼 추가 완료`);
      } else {
        console.log(`✅ ${m.name} 컬럼 이미 존재`);
      }
    } catch (e) {
      console.error(`❌ ${m.name} 마이그레이션 실패:`, e.message);
    }
  }

  // 데이터 보정: role='admin'인데 position이 비어있는 계정(초기 시딩된 최고관리자 등)은
  // '편집장' 직책으로 간주해 컨펌 요청 대상 목록에 정상적으로 노출되도록 보정
  try {
    const [result] = await pool.query(
      "UPDATE users SET position = '편집장' WHERE role = 'admin' AND position IS NULL"
    );
    if (result.affectedRows > 0) {
      console.log(`✅ 관리자 계정 ${result.affectedRows}건 position='편집장'으로 보정 완료`);
    }
  } catch (e) {
    console.error('❌ 관리자 position 보정 실패:', e.message);
  }

  // position_requests 테이블 생성
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS position_requests (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        requested_position ENUM('기자','수습기자','편집장','부편집장') NOT NULL,
        requested_role ENUM('reporter','admin') NOT NULL DEFAULT 'reporter',
        status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
        admin_note TEXT DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✅ position_requests 테이블 확인/생성 완료');
  } catch (e) {
    console.error('❌ position_requests 테이블 생성 실패:', e.message);
  }

  // online_articles 테이블 생성
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS online_articles (
        id INT AUTO_INCREMENT PRIMARY KEY,
        title TEXT DEFAULT NULL,
        subtitle TEXT DEFAULT NULL,
        body LONGTEXT DEFAULT NULL,
        photo1_url VARCHAR(500) DEFAULT NULL,
        caption1 TEXT DEFAULT NULL,
        photo2_url VARCHAR(500) DEFAULT NULL,
        caption2 TEXT DEFAULT NULL,
        reporter_id INT NOT NULL,
        reporter_name VARCHAR(100) DEFAULT NULL,
        reporter_email VARCHAR(200) DEFAULT NULL,
        status ENUM('draft','pending','approved','rejected') NOT NULL DEFAULT 'draft',
        admin_note TEXT DEFAULT NULL,
        approved_at TIMESTAMP NULL DEFAULT NULL,
        revised_at TIMESTAMP NULL DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✅ online_articles 테이블 확인/생성 완료');
  } catch (e) {
    console.error('❌ online_articles 테이블 생성 실패:', e.message);
  }

  // video_news 테이블 생성
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS video_news (
        id INT AUTO_INCREMENT PRIMARY KEY,
        youtube_url VARCHAR(500) NOT NULL,
        title VARCHAR(300) NOT NULL,
        upload_date DATE NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✅ video_news 테이블 확인/생성 완료');
  } catch (e) {
    console.error('❌ video_news 테이블 생성 실패:', e.message);
  }

  // ticker_items 테이블 생성
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ticker_items (
        id INT AUTO_INCREMENT PRIMARY KEY,
        content TEXT NOT NULL,
        sort_order INT NOT NULL DEFAULT 0,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    const [[cnt]] = await pool.query('SELECT COUNT(*) AS c FROM ticker_items');
    if (cnt.c === 0) {
      await pool.query(`
        INSERT INTO ticker_items (content, sort_order) VALUES
        ('[속보] 대진대학교 신문사 플랫폼이 오픈되었습니다.', 1),
        ('대진대 신문사 DJU Press — 온라인 기사 서비스 시작', 2)
      `);
    }
    console.log('✅ ticker_items 테이블 확인/생성 완료');
  } catch (e) {
    console.error('❌ ticker_items 테이블 생성 실패:', e.message);
  }

  // contact_submissions 테이블 생성
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS contact_submissions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        type ENUM('apply','report','advertise') NOT NULL,
        name VARCHAR(100),
        student_id VARCHAR(20),
        department VARCHAR(100),
        phone VARCHAR(30),
        email VARCHAR(200),
        subject VARCHAR(300),
        body TEXT,
        is_read TINYINT(1) NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    console.log('✅ contact_submissions 테이블 확인/생성 완료');
  } catch (e) {
    console.error('❌ contact_submissions 테이블 생성 실패:', e.message);
  }

  // users 실명인증 컬럼
  const verifiedCols = [
    { name: 'verified_type',        sql: `ALTER TABLE users ADD COLUMN verified_type ENUM('student','professor','staff') DEFAULT NULL` },
    { name: 'verified_real_name',   sql: `ALTER TABLE users ADD COLUMN verified_real_name VARCHAR(100) DEFAULT NULL` },
    { name: 'verified_department',  sql: `ALTER TABLE users ADD COLUMN verified_department VARCHAR(200) DEFAULT NULL` },
    { name: 'verified_id',          sql: `ALTER TABLE users ADD COLUMN verified_id VARCHAR(30) DEFAULT NULL` },
    { name: 'verified_status',      sql: `ALTER TABLE users ADD COLUMN verified_status ENUM('pending','approved','rejected') DEFAULT NULL` },
    { name: 'verified_at',          sql: `ALTER TABLE users ADD COLUMN verified_at TIMESTAMP NULL DEFAULT NULL` },
  ];
  for (const col of verifiedCols) {
    try {
      const [[r]] = await pool.query(`SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users' AND COLUMN_NAME=?`, [col.name]);
      if (r.cnt === 0) { await pool.query(col.sql); console.log(`✅ users.${col.name} 추가`); }
    } catch(e) { console.error(`❌ users.${col.name}:`, e.message); }
  }

  // articles.view_count 컬럼
  try {
    const [[r]] = await pool.query(`SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='articles' AND COLUMN_NAME='view_count'`);
    if (r.cnt === 0) await pool.query(`ALTER TABLE articles ADD COLUMN view_count INT NOT NULL DEFAULT 0`);
    console.log('✅ articles.view_count 확인');
  } catch(e) { console.error('❌ articles.view_count:', e.message); }

  // articles.read_time_total / read_time_count 컬럼
  const articleStatCols = [
    { name: 'read_time_total', sql: `ALTER TABLE articles ADD COLUMN read_time_total BIGINT NOT NULL DEFAULT 0 COMMENT '총 체류시간(초)'` },
    { name: 'read_time_count', sql: `ALTER TABLE articles ADD COLUMN read_time_count INT NOT NULL DEFAULT 0 COMMENT '체류시간 제출 횟수'` },
  ];
  for (const col of articleStatCols) {
    try {
      const [[r]] = await pool.query(`SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='articles' AND COLUMN_NAME=?`, [col.name]);
      if (r.cnt === 0) { await pool.query(col.sql); console.log(`✅ articles.${col.name} 추가`); }
    } catch(e) { console.error(`❌ articles.${col.name}:`, e.message); }
  }

  // article_views 테이블
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS article_views (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      article_id INT NOT NULL,
      article_type ENUM('newspaper','online') NOT NULL DEFAULT 'newspaper',
      view_type VARCHAR(20) NOT NULL DEFAULT 'view',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_article (article_id, article_type, view_type, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    console.log('✅ article_views 테이블 확인/생성 완료');
  } catch(e) { console.error('❌ article_views:', e.message); }

  // article_read_times 테이블
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS article_read_times (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      article_id INT NOT NULL,
      article_type ENUM('newspaper','online') NOT NULL DEFAULT 'newspaper',
      seconds SMALLINT NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_article (article_id, article_type, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    console.log('✅ article_read_times 테이블 확인/생성 완료');
  } catch(e) { console.error('❌ article_read_times:', e.message); }

  // article_read_times.view_id (체류시간을 실제 집계된 조회 1건에 연결)
  try {
    const [[r]] = await pool.query(`SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='article_read_times' AND COLUMN_NAME='view_id'`);
    if (r.cnt === 0) {
      await pool.query(`ALTER TABLE article_read_times ADD COLUMN view_id BIGINT NULL AFTER article_type, ADD UNIQUE KEY uq_view (view_id)`);
      console.log('✅ article_read_times.view_id 추가');
    }
  } catch(e) { console.error('❌ article_read_times.view_id:', e.message); }

  // ─── 데이터 정리: 같은 유형(신문/온라인)의 조회 기록이 없는 체류시간은 무효 데이터로 삭제 ───
  // (과거 조회수가 article_type 없이 저장되거나, 기자/편집장 방문 체류시간이 섞여 들어간 데이터)
  try {
    const [r] = await pool.query(`
      DELETE rt FROM article_read_times rt
      WHERE NOT EXISTS (
        SELECT 1 FROM article_views v
        WHERE v.article_id = rt.article_id AND v.article_type = rt.article_type AND v.view_type = 'view'
      )
    `);
    // articles 캐시 컬럼 재계산 (신문 기사 조회만)
    await pool.query(`
      UPDATE articles a SET view_count = (
        SELECT COUNT(*) FROM article_views v WHERE v.article_id = a.id AND v.article_type = 'newspaper' AND v.view_type = 'view'
      )
    `);
    await pool.query(`UPDATE articles SET read_time_total = 0, read_time_count = 0 WHERE view_count = 0`);
    if (r.affectedRows) console.log(`✅ 조회 기록 없는 체류시간 데이터 ${r.affectedRows}건 정리 완료`);
  } catch(e) { console.error('❌ 체류시간 데이터 정리 실패:', e.message); }

  // comments 테이블
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS comments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      article_id INT NOT NULL,
      article_type ENUM('newspaper','online') NOT NULL DEFAULT 'newspaper',
      user_id INT NOT NULL,
      parent_id INT DEFAULT NULL,
      body TEXT,
      is_blurred TINYINT(1) NOT NULL DEFAULT 0,
      is_deleted TINYINT(1) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      INDEX idx_article (article_id, article_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    console.log('✅ comments 테이블 확인/생성 완료');
  } catch(e) { console.error('❌ comments:', e.message); }

  // article_views.user_id (로그인 독자의 최근 본 기사 목록용)
  try {
    const [[r]] = await pool.query(`SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='article_views' AND COLUMN_NAME='user_id'`);
    if (r.cnt === 0) {
      await pool.query(`ALTER TABLE article_views ADD COLUMN user_id INT NULL AFTER article_type, ADD INDEX idx_user (user_id, created_at)`);
      console.log('✅ article_views.user_id 추가');
    }
  } catch(e) { console.error('❌ article_views.user_id:', e.message); }

  // password_resets 테이블 (비밀번호 재설정 요청)
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS password_resets (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      method ENUM('email','admin') NOT NULL,
      secret_hash CHAR(64) NOT NULL,
      status ENUM('pending','approved','rejected','used','expired') NOT NULL DEFAULT 'pending',
      attempts TINYINT NOT NULL DEFAULT 0,
      claimed_name VARCHAR(100) DEFAULT NULL,
      claimed_id VARCHAR(30) DEFAULT NULL,
      identity_match TINYINT(1) NOT NULL DEFAULT 0,
      admin_note VARCHAR(255) DEFAULT NULL,
      approved_by INT DEFAULT NULL,
      expires_at DATETIME NOT NULL,
      used_at DATETIME DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE KEY uq_secret (secret_hash),
      INDEX idx_user_status (user_id, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    console.log('✅ password_resets 테이블 확인/생성 완료');
  } catch(e) { console.error('❌ password_resets:', e.message); }

  // reader_submissions 테이블 (독자 투고 — 검토 대기 원고만 보관, 승인/반려 시 삭제)
  try {
    await pool.query(`CREATE TABLE IF NOT EXISTS reader_submissions (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      name VARCHAR(100) NOT NULL,
      department VARCHAR(200) NOT NULL,
      id_number VARCHAR(30) NOT NULL,
      verified_type ENUM('student','professor','staff') DEFAULT NULL,
      title VARCHAR(300) NOT NULL,
      subtitle VARCHAR(300) DEFAULT NULL,
      body TEXT NOT NULL,
      volume DECIMAL(4,1) NOT NULL,
      photo1_url VARCHAR(500) DEFAULT NULL,
      caption1 TEXT DEFAULT NULL,
      photo2_url VARCHAR(500) DEFAULT NULL,
      caption2 TEXT DEFAULT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      INDEX idx_user (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    console.log('✅ reader_submissions 테이블 확인/생성 완료');
  } catch(e) { console.error('❌ reader_submissions:', e.message); }

  // online_articles: 독자 투고 발행 정보 컬럼 / contact_submissions: 제보 첨부 이미지
  const extraCols = [
    { table: 'online_articles', name: 'source',           sql: `ALTER TABLE online_articles ADD COLUMN source ENUM('reporter','reader') NOT NULL DEFAULT 'reporter'` },
    { table: 'online_articles', name: 'contributor_info', sql: `ALTER TABLE online_articles ADD COLUMN contributor_info VARCHAR(200) DEFAULT NULL COMMENT '투고자 학과/부서'` },
    { table: 'online_articles', name: 'issue_label',      sql: `ALTER TABLE online_articles ADD COLUMN issue_label VARCHAR(100) DEFAULT NULL COMMENT '예: 제362호 4면 칼럼'` },
    { table: 'online_articles', name: 'newspaper_id',     sql: `ALTER TABLE online_articles ADD COLUMN newspaper_id INT DEFAULT NULL` },
    { table: 'online_articles', name: 'publish_priority', sql: `ALTER TABLE online_articles ADD COLUMN publish_priority TINYINT DEFAULT NULL` },
    { table: 'online_articles', name: 'publish_reason',   sql: `ALTER TABLE online_articles ADD COLUMN publish_reason TEXT DEFAULT NULL` },
    { table: 'contact_submissions', name: 'attachments',  sql: `ALTER TABLE contact_submissions ADD COLUMN attachments TEXT DEFAULT NULL COMMENT '첨부 이미지 URL(JSON 배열)'` },
  ];
  for (const col of extraCols) {
    try {
      const [[r]] = await pool.query(`SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?`, [col.table, col.name]);
      if (r.cnt === 0) { await pool.query(col.sql); console.log(`✅ ${col.table}.${col.name} 추가`); }
    } catch(e) { console.error(`❌ ${col.table}.${col.name}:`, e.message); }
  }
})();

// Nginx 뒷단에서 실제 접속자 IP(X-Forwarded-For)를 사용 (요청 제한용)
app.set('trust proxy', 1);

// 미들웨어
app.use(cors({
  origin: true, // 모든 출처 허용 (네트워크 접속 지원)
  credentials: true,
}));
app.use(express.json({ limit: '50mb' }));
app.use('/uploads', express.static(uploadsDir));

// 라우트
app.use('/api/auth', authRoutes);
app.use('/api/account', accountRoutes);
app.use('/api/reader-submissions', readerSubmissionRoutes);
app.use('/api/newspapers', newspaperRoutes);
app.use('/api/articles', viewsRoutes);   // view/read-time/stats/hot-issues (먼저 등록)
app.use('/api/articles', articleRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/positions', positionRoutes);
app.use('/api/online-articles', onlineArticleRoutes);
app.use('/api/video-news', videoNewsRoutes);
app.use('/api/ticker', tickerRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/comments', commentsRoutes);
app.use('/api/verified', verifiedRoutes);

// 헬스 체크
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: '대진대학교 신문사 API 서버 정상 작동 중' });
});

// 서버 시작
app.listen(PORT, () => {
  console.log(`\n🚀 대진대학교 신문사 백엔드 서버 실행 중: http://localhost:${PORT}`);
  console.log(`📡 API 헬스체크: http://localhost:${PORT}/api/health\n`);
});
