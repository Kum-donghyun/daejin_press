import React, { useEffect, useState, useCallback } from 'react';
import axios from 'axios';
import { calcManuscriptVolume } from '../pages/ContributePage';

const auth = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('dju_token')}` } });
const inputS = { padding: '9px 12px', border: '1.5px solid #e5e7eb', borderRadius: '8px', fontSize: '13px', outline: 'none', width: '100%', boxSizing: 'border-box' };
const lbl = { display: 'block', fontSize: '12px', fontWeight: 700, color: '#374151', marginBottom: '4px' };

function Editor({ sub, nextIssue, corners, onDone, onCancel }) {
  const [f, setF] = useState({
    title: sub.title || '', subtitle: sub.subtitle || '', body: sub.body || '',
    caption1: sub.caption1 || '', caption2: sub.caption2 || '',
  });
  const [priority, setPriority] = useState(nextIssue ? 1 : 2);
  const [corner, setCorner]     = useState(corners[0] || '칼럼');
  const [reason, setReason]     = useState('');
  const [busy, setBusy]         = useState(false);
  const set = k => e => setF(p => ({ ...p, [k]: e.target.value }));
  const vol = calcManuscriptVolume(f.body);

  const approve = async () => {
    if (!reason.trim()) return alert(`${priority}순위 발행 사유를 입력해주세요.`);
    if (priority === 1 && !nextIssue) return alert('작성 중인 다음 호수가 없어 1순위 발행이 불가합니다.');
    const label = priority === 1 ? `제${nextIssue.issue_number}호 4면 ${corner}` : '온라인 외부원고';
    if (!window.confirm(`"${label}"(으)로 발행하시겠습니까?`)) return;
    setBusy(true);
    try {
      const r = await axios.post(`/api/reader-submissions/admin/${sub.id}/approve`, { ...f, priority, corner, reason }, auth());
      alert(r.data.message); onDone();
    } catch (err) { alert(err.response?.data?.message || '발행 실패'); }
    finally { setBusy(false); }
  };
  const reject = async () => {
    if (!reason.trim()) return alert('반려 사유를 입력해주세요.');
    if (!window.confirm('반려하면 원고가 삭제되고 투고자에게 사유가 알림으로 전송됩니다. 계속할까요?')) return;
    setBusy(true);
    try {
      const r = await axios.post(`/api/reader-submissions/admin/${sub.id}/reject`, { reason }, auth());
      alert(r.data.message); onDone();
    } catch (err) { alert(err.response?.data?.message || '반려 실패'); }
    finally { setBusy(false); }
  };

  return (
    <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: '12px', padding: '22px' }}>
      <button onClick={onCancel} style={{ fontSize: '12px', color: '#6b7280', background: 'none', border: 'none', cursor: 'pointer', marginBottom: '12px' }}>
        <i className="fas fa-arrow-left"></i> 목록으로
      </button>
      <div style={{ fontSize: '12px', color: '#6b7280', background: '#f8fafc', borderRadius: '8px', padding: '10px 14px', marginBottom: '16px', lineHeight: 1.7 }}>
        <b style={{ color: '#111' }}>{sub.name}</b> · {sub.department} · {sub.id_number} ({sub.user_email})<br />
        투고일 {new Date(sub.created_at).toLocaleString('ko-KR')}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div><label style={lbl}>제목</label><input style={inputS} value={f.title} onChange={set('title')} /></div>
        <div><label style={lbl}>부제목</label><input style={inputS} value={f.subtitle} onChange={set('subtitle')} /></div>
        <div>
          <label style={lbl}>본문 <span style={{ fontWeight: 500, color: '#9ca3af' }}>({vol}매)</span></label>
          <textarea style={{ ...inputS, minHeight: '320px', lineHeight: 1.8, resize: 'vertical' }} value={f.body} onChange={set('body')} />
        </div>
        {[1, 2].map(n => sub[`photo${n}_url`] && (
          <div key={n} style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
            <a href={sub[`photo${n}_url`]} target="_blank" rel="noreferrer">
              <img src={sub[`photo${n}_url`]} alt="" style={{ width: '140px', height: '100px', objectFit: 'cover', borderRadius: '6px' }} />
            </a>
            <div style={{ flex: 1 }}><label style={lbl}>사진 {n} 캡션</label><input style={inputS} value={f[`caption${n}`]} onChange={set(`caption${n}`)} /></div>
          </div>
        ))}
      </div>

      <div style={{ marginTop: '20px', borderTop: '1px solid #f3f4f6', paddingTop: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ display: 'flex', gap: '18px', flexWrap: 'wrap', fontSize: '13px' }}>
          <label style={{ cursor: nextIssue ? 'pointer' : 'not-allowed', opacity: nextIssue ? 1 : 0.5 }}>
            <input type="radio" checked={priority === 1} disabled={!nextIssue} onChange={() => setPriority(1)} /> 1순위 — 다음 호 4면
            {nextIssue ? ` (제${nextIssue.issue_number}호)` : ' (작성 중인 호수 없음)'}
          </label>
          <label style={{ cursor: 'pointer' }}>
            <input type="radio" checked={priority === 2} onChange={() => setPriority(2)} /> 2순위 — 온라인 외부원고
          </label>
        </div>
        {priority === 1 && (
          <div style={{ display: 'flex', gap: '8px' }}>
            {corners.map(c => (
              <button key={c} type="button" onClick={() => setCorner(c)}
                style={{ padding: '6px 14px', borderRadius: '20px', fontSize: '12px', fontWeight: 700, cursor: 'pointer', border: `1.5px solid ${corner === c ? '#003580' : '#e5e7eb'}`, background: corner === c ? '#003580' : '#fff', color: corner === c ? '#fff' : '#374151' }}>
                {c}
              </button>
            ))}
          </div>
        )}
        <div>
          <label style={lbl}>사유 (발행·반려 공통, 투고자에게 알림으로 전달)</label>
          <textarea style={{ ...inputS, minHeight: '70px' }} value={reason} onChange={e => setReason(e.target.value)} />
        </div>
        <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
          <button disabled={busy} onClick={reject} style={{ padding: '10px 18px', border: '1px solid #fecaca', background: '#fff', color: '#d32f2f', borderRadius: '8px', fontWeight: 700, cursor: 'pointer' }}>반려 (삭제)</button>
          <button disabled={busy} onClick={approve} style={{ padding: '10px 18px', border: 'none', background: '#003580', color: '#fff', borderRadius: '8px', fontWeight: 700, cursor: 'pointer' }}>{priority}순위 발행</button>
        </div>
      </div>
    </div>
  );
}

export default function ReaderSubmissionManager({ onChange }) {
  const [data, setData] = useState({ submissions: [], next_issue: null, corners: ['칼럼', '학생한마디'] });
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    axios.get('/api/reader-submissions/admin/list', auth())
      .then(r => setData(r.data)).catch(() => {}).finally(() => setLoading(false));
    onChange?.();
    // eslint-disable-next-line
  }, []);
  useEffect(() => { load(); }, [load]);

  if (selected) {
    return <Editor sub={selected} nextIssue={data.next_issue} corners={data.corners}
      onCancel={() => setSelected(null)} onDone={() => { setSelected(null); load(); }} />;
  }

  return (
    <div>
      <p style={{ fontSize: '13px', color: '#6b7280', marginBottom: '14px' }}>
        다음 발행 예정 호수: <b style={{ color: '#003580' }}>{data.next_issue ? `제${data.next_issue.issue_number}호` : '없음 (1순위 발행 불가)'}</b>
      </p>
      {loading ? <p style={{ color: '#9ca3af' }}>불러오는 중...</p>
        : data.submissions.length === 0 ? (
          <p style={{ textAlign: 'center', padding: '50px', color: '#9ca3af', background: '#fff', borderRadius: '12px' }}>대기 중인 독자 투고가 없습니다.</p>
        ) : (
          <div style={{ background: '#fff', borderRadius: '12px', border: '1px solid #e5e7eb' }}>
            {data.submissions.map(s => (
              <div key={s.id} onClick={() => setSelected(s)}
                style={{ padding: '14px 18px', borderBottom: '1px solid #f3f4f6', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                <div style={{ minWidth: 0 }}>
                  <p style={{ fontSize: '14px', fontWeight: 700, color: '#111' }}>{s.title}</p>
                  <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '3px' }}>{s.name} · {s.department} · {Number(s.volume)}매{(s.photo1_url || s.photo2_url) ? ' · 📷' : ''}</p>
                </div>
                <span style={{ fontSize: '11px', color: '#9ca3af', flexShrink: 0 }}>{new Date(s.created_at).toLocaleDateString('ko-KR')}</span>
              </div>
            ))}
          </div>
        )}
    </div>
  );
}
