import React, { useEffect, useState, useCallback } from 'react';
import axios from 'axios';

const API = '/api';
const TYPE_LABEL = { student: '학생', professor: '교수', staff: '교직원' };
const ST = {
  pending:  { text: '대기',   bg: '#fef3c7', color: '#92400e' },
  approved: { text: '승인됨', bg: '#d1fae5', color: '#065f46' },
  rejected: { text: '거절됨', bg: '#fee2e2', color: '#991b1b' },
  used:     { text: '변경 완료', bg: '#e0e7ff', color: '#3730a3' },
  expired:  { text: '만료',   bg: '#f3f4f6', color: '#6b7280' },
};

/* 관리자: 비밀번호 재설정 요청 승인 */
export default function PasswordResetManager({ onChange }) {
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const h = { Authorization: `Bearer ${localStorage.getItem('dju_token')}` };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await axios.get(`${API}/account/admin/password-resets`, { headers: h });
      setList(r.data.requests || []);
    } catch {} finally { setLoading(false); }
    // eslint-disable-next-line
  }, []);
  useEffect(() => { load(); }, [load]);

  const act = async (id, action) => {
    let body = {};
    if (action === 'approve' && !window.confirm('본인 확인을 마쳤습니까? 승인하면 요청자가 24시간 안에 비밀번호를 바꿀 수 있습니다.')) return;
    if (action === 'reject') {
      const note = window.prompt('거절 사유 (선택)');
      if (note === null) return;
      body = { note };
    }
    try {
      const r = await axios.put(`${API}/account/admin/password-resets/${id}/${action}`, body, { headers: h });
      alert(r.data.message);
      load(); onChange?.();
    } catch (err) {
      alert(err.response?.data?.message || '처리 실패');
    }
  };

  return (
    <div>
      <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', padding: '12px 16px', fontSize: '12px', color: '#92400e', marginBottom: '16px', lineHeight: 1.6 }}>
        <b>승인 전 반드시 본인 여부를 확인하세요.</b> (예: 계정 주인의 학교 메일·연락처로 직접 연락, 대면 확인)<br />
        요청자가 입력한 실명·학번이 실명 인증 정보와 일치하면 '일치'로 표시되지만, 그것만으로 본인이라고 단정할 수는 없습니다.
        요청 코드는 요청한 브라우저에만 있으므로 편집장도 다른 사람의 비밀번호를 대신 바꿀 수 없습니다.
      </div>

      {loading ? (
        <p style={{ textAlign: 'center', color: '#9ca3af', padding: '40px' }}><i className="fas fa-spinner fa-spin"></i></p>
      ) : list.length === 0 ? (
        <p style={{ textAlign: 'center', color: '#9ca3af', padding: '40px', background: '#fff', borderRadius: '12px' }}>최근 30일간 요청이 없습니다.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {list.map(r => {
            const expired = r.status === 'pending' && new Date(r.expires_at) < new Date();
            const st = ST[expired ? 'expired' : r.status] || ST.expired;
            return (
              <div key={r.id} style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '14px 18px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <div>
                    <span style={{ fontWeight: 800, fontSize: '14px' }}>{r.name}</span>
                    <span style={{ fontSize: '12px', color: '#6b7280', marginLeft: '6px' }}>{r.nickname} · {r.email} · {r.role}</span>
                    <span style={{ marginLeft: '8px', fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '20px', background: st.bg, color: st.color }}>{st.text}</span>
                  </div>
                  <span style={{ fontSize: '11px', color: '#9ca3af' }}>{new Date(r.created_at).toLocaleString('ko-KR')}</span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginTop: '10px', fontSize: '12px' }}>
                  <div style={{ background: '#f9fafb', borderRadius: '6px', padding: '8px 10px' }}>
                    <p style={{ color: '#9ca3af', marginBottom: '2px' }}>요청자가 입력한 정보</p>
                    <p>{r.claimed_name || '-'} / {r.claimed_id || '-'}</p>
                  </div>
                  <div style={{ background: '#f9fafb', borderRadius: '6px', padding: '8px 10px' }}>
                    <p style={{ color: '#9ca3af', marginBottom: '2px' }}>
                      실명 인증 정보
                      {r.verified_status === 'approved' && (
                        <span style={{ marginLeft: '6px', fontWeight: 700, color: r.identity_match ? '#065f46' : '#b91c1c' }}>
                          {r.identity_match ? '✔ 일치' : '✖ 불일치'}
                        </span>
                      )}
                    </p>
                    <p>
                      {r.verified_status === 'approved'
                        ? `${TYPE_LABEL[r.verified_type] || ''} ${r.verified_real_name} / ${r.verified_department} / ${r.verified_id}`
                        : '미인증 계정'}
                    </p>
                  </div>
                </div>

                {r.admin_note && <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '8px' }}>메모: {r.admin_note}</p>}

                {r.status === 'pending' && !expired && (
                  <div style={{ display: 'flex', gap: '8px', marginTop: '12px', justifyContent: 'flex-end' }}>
                    <button onClick={() => act(r.id, 'reject')} style={{ padding: '6px 14px', border: '1px solid #fecaca', color: '#b91c1c', background: '#fff', borderRadius: '6px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}>거절</button>
                    <button onClick={() => act(r.id, 'approve')} style={{ padding: '6px 14px', border: 'none', color: '#fff', background: '#003580', borderRadius: '6px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}>본인 확인 완료 · 승인</button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
