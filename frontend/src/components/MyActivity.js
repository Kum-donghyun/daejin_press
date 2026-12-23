import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';

const API = '/api';

function stripHtml(html) {
  if (!html) return '';
  const d = document.createElement('DIV');
  d.innerHTML = html;
  return d.textContent || d.innerText || '';
}
const pathOf = (type, id) => (type === 'online' ? `/online-article/${id}` : `/article/${id}`);
const fmt = (dt) => new Date(dt).toLocaleDateString('ko-KR', { month: 'short', day: 'numeric' });

const sectionTitle = { display: 'block', fontSize: '12px', fontWeight: 700, color: '#374151', marginBottom: '10px', letterSpacing: '0.3px' };
const rowStyle = { display: 'block', width: '100%', textAlign: 'left', background: '#fff', border: '1px solid #f3f4f6', borderRadius: '8px', padding: '10px 12px', cursor: 'pointer' };

/* 실명 독자 프로필: 내가 쓴 댓글 + 최근 본 기사(최대 7개) */
export default function MyActivity({ onNavigate }) {
  const navigate = useNavigate();
  const [comments, setComments] = useState([]);
  const [recent, setRecent]     = useState([]);
  const [loading, setLoading]   = useState(true);
  const [showAll, setShowAll]   = useState(false);

  useEffect(() => {
    const h = { Authorization: `Bearer ${localStorage.getItem('dju_token')}` };
    Promise.allSettled([
      axios.get(`${API}/account/me/comments`, { headers: h }),
      axios.get(`${API}/account/me/recent-views`, { headers: h }),
    ]).then(([c, r]) => {
      if (c.status === 'fulfilled') setComments(c.value.data.comments || []);
      if (r.status === 'fulfilled') setRecent(r.value.data.articles || []);
    }).finally(() => setLoading(false));
  }, []);

  const go = (type, id) => { onNavigate?.(); navigate(pathOf(type, id)); };
  const shownComments = showAll ? comments : comments.slice(0, 5);

  if (loading) {
    return <p style={{ textAlign: 'center', fontSize: '12px', color: '#9ca3af', padding: '12px 0' }}><i className="fas fa-spinner fa-spin"></i></p>;
  }

  return (
    <>
      {/* ── 내가 쓴 댓글 ── */}
      <div style={{ borderTop: '1px solid #f3f4f6', paddingTop: '16px' }}>
        <span style={sectionTitle}>
          내가 쓴 댓글 <span style={{ fontSize: '11px', fontWeight: 400, color: '#9ca3af' }}>({comments.length}{comments.length >= 50 ? '+' : ''})</span>
        </span>
        {comments.length === 0 ? (
          <p style={{ fontSize: '12px', color: '#9ca3af' }}>아직 작성한 댓글이 없습니다.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {shownComments.map(c => (
              <button key={c.id} type="button" style={rowStyle} onClick={() => go(c.article_type, c.article_id)}
                onMouseEnter={e => e.currentTarget.style.borderColor = '#bfdbfe'} onMouseLeave={e => e.currentTarget.style.borderColor = '#f3f4f6'}>
                <p style={{ fontSize: '13px', color: '#111', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {c.parent_id && <span style={{ color: '#9ca3af', marginRight: '4px' }}>↳</span>}
                  {c.is_blurred ? <span style={{ color: '#9ca3af' }}>(블러 처리된 댓글)</span> : c.body}
                </p>
                <p style={{ fontSize: '11px', color: '#6b7280', marginTop: '3px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  <i className="far fa-newspaper" style={{ marginRight: '4px' }}></i>
                  {c.article_title ? stripHtml(c.article_title) : '(삭제된 기사)'}
                  <span style={{ color: '#9ca3af' }}> · {fmt(c.created_at)}</span>
                </p>
              </button>
            ))}
            {comments.length > 5 && (
              <button type="button" onClick={() => setShowAll(p => !p)}
                style={{ fontSize: '12px', color: '#003580', background: 'none', border: 'none', cursor: 'pointer', padding: '4px 0' }}>
                {showAll ? '접기' : `전체 보기 (${comments.length})`}
              </button>
            )}
          </div>
        )}
      </div>

      {/* ── 최근 본 기사 ── */}
      <div style={{ borderTop: '1px solid #f3f4f6', paddingTop: '16px' }}>
        <span style={sectionTitle}>최근 본 기사 <span style={{ fontSize: '11px', fontWeight: 400, color: '#9ca3af' }}>(최대 7개)</span></span>
        {recent.length === 0 ? (
          <p style={{ fontSize: '12px', color: '#9ca3af' }}>최근 본 기사가 없습니다.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {recent.map(a => (
              <button key={`${a.article_type}-${a.article_id}`} type="button" style={{ ...rowStyle, display: 'flex', alignItems: 'center', gap: '10px' }}
                onClick={() => go(a.article_type, a.article_id)}
                onMouseEnter={e => e.currentTarget.style.borderColor = '#bfdbfe'} onMouseLeave={e => e.currentTarget.style.borderColor = '#f3f4f6'}>
                {a.photo1_url ? (
                  <img src={a.photo1_url} alt="" style={{ width: '44px', height: '32px', objectFit: 'cover', borderRadius: '4px', flexShrink: 0 }} />
                ) : (
                  <div style={{ width: '44px', height: '32px', background: '#f3f4f6', borderRadius: '4px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <i className="fas fa-newspaper" style={{ color: '#d1d5db', fontSize: '12px' }}></i>
                  </div>
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <p style={{ fontSize: '13px', fontWeight: 600, color: '#111', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{stripHtml(a.title)}</p>
                  <p style={{ fontSize: '11px', color: '#9ca3af', marginTop: '2px' }}>
                    {a.article_type === 'online' ? '온라인' : '신문'} · {fmt(a.last_viewed)} 조회
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
