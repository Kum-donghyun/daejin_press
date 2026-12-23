import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import Footer from '../components/Footer';

const API = '/api';
const MIN_VOLUME = 6.0;
const MAX_VOLUME = 6.8;

// 원고지 200자 기준 분량 (기사 작성 페이지·서버와 동일한 계산식)
export function calcManuscriptVolume(text) {
  if (!text) return 0;
  let count = 0;
  for (const ch of text) {
    if (/[\u3131-\uD7AF]/.test(ch)) count += 1;
    else if (/[a-zA-Z0-9]/.test(ch)) count += 0.5;
    else if (ch === ' ') count += 1;
    else if (ch === '\n') count += 0;
    else count += 1;
  }
  return Math.round((count / 200) * 10) / 10;
}

const input = { width: '100%', padding: '11px 14px', border: '1.5px solid #e5e7eb', borderRadius: '6px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', background: '#fff' };
const label = { display: 'block', fontSize: '13px', fontWeight: 700, color: '#374151', marginBottom: '6px' };
const req = <span style={{ color: '#d32f2f', marginLeft: '2px' }}>*</span>;

function Guide() {
  return (
    <section style={{ background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '22px 24px', marginBottom: '28px', fontSize: '13px', color: '#374151', lineHeight: 1.8 }}>
      <h2 style={{ fontSize: '15px', fontWeight: 900, color: '#003580', marginBottom: '10px' }}>
        <i className="fas fa-info-circle" style={{ marginRight: '6px' }}></i>독자 투고 안내
      </h2>
      <ul style={{ paddingLeft: '18px', listStyle: 'disc', display: 'flex', flexDirection: 'column', gap: '4px' }}>
        <li><b>실명 인증을 완료한 독자</b>만 투고할 수 있으며, 이름·학과(교원은 부서)·학번(8자리, 교원은 교번)은 실명 인증 정보와 같아야 합니다.</li>
        <li><b>제목과 원고는 필수</b>이며 부제목, 사진(최대 2장)과 캡션은 선택입니다.</li>
        <li>원고 분량은 <b>원고지(200자) 기준 {MIN_VOLUME}매 이상 {MAX_VOLUME}매 이하</b>입니다. {MIN_VOLUME}매가 되지 않으면 투고할 수 없고, {MAX_VOLUME}매를 넘는 내용은 입력되지 않습니다.</li>
        <li>투고한 원고는 편집장 검토와 필요한 수정을 거쳐 바로 발행되며, 기자 기사처럼 다시 컨펌을 요청하는 절차는 없습니다.</li>
        <li>발행 방식
          <ul style={{ paddingLeft: '18px', listStyle: 'circle' }}>
            <li><b>1순위 발행</b> — 다음 호 신문 <b>4면 칼럼 또는 학생한마디</b>에 배치되며, 온라인에 '제○호 4면 (코너명)'으로 먼저 공개됩니다.</li>
            <li><b>2순위 발행</b> — 지면에 싣지 않고 온라인 <b>외부원고</b>로만 공개됩니다.</li>
          </ul>
        </li>
        <li>발행·반려 결과와 사유는 <b>알림</b>으로 안내됩니다. 반려된 원고는 삭제되므로, 사유를 확인한 뒤 원고를 다시 작성해 투고해주세요.</li>
      </ul>
      <p style={{ marginTop: '14px', padding: '12px 14px', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '8px', color: '#9a3412', fontWeight: 600 }}>
        <i className="fas fa-exclamation-triangle" style={{ marginRight: '6px' }}></i>
        원고의 시의성과 영향성, 비속어와 혐오 표현 및 극단화된 의견을 기재할 경우 반려될 수 있으며 기사 문법과 대진대신문 편집 방향에 따라 일부 수정되어 발행될 수 있다.
      </p>
    </section>
  );
}

function PhotoSlot({ idx, photo, caption, onPick, onRemove, onCaption }) {
  return (
    <div style={{ border: '1px solid #e5e7eb', borderRadius: '8px', padding: '12px', background: '#fff' }}>
      <p style={{ fontSize: '12px', fontWeight: 700, color: '#6b7280', marginBottom: '8px' }}>사진 {idx} (선택)</p>
      {photo ? (
        <div style={{ position: 'relative' }}>
          <img src={photo.url} alt={`사진 ${idx}`} style={{ width: '100%', height: '160px', objectFit: 'cover', borderRadius: '6px' }} />
          <button type="button" onClick={onRemove}
            style={{ position: 'absolute', top: '6px', right: '6px', border: 'none', background: 'rgba(0,0,0,0.6)', color: '#fff', borderRadius: '50%', width: '26px', height: '26px', cursor: 'pointer' }}>✕</button>
        </div>
      ) : (
        <label style={{ height: '160px', border: '1.5px dashed #d1d5db', borderRadius: '6px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '6px', color: '#9ca3af', fontSize: '12px', cursor: 'pointer' }}>
          <i className="fas fa-camera" style={{ fontSize: '20px' }}></i>사진 선택 (10MB 이하)
          <input type="file" accept="image/*" style={{ display: 'none' }} onChange={onPick} />
        </label>
      )}
      <input style={{ ...input, marginTop: '8px', fontSize: '13px', padding: '8px 12px' }} value={caption} onChange={onCaption}
        placeholder="사진 설명(캡션)" disabled={!photo} />
    </div>
  );
}

export default function ContributePage() {
  const navigate = useNavigate();
  const { user, isLoggedIn, showToast } = useAuth();

  const [elig, setElig]       = useState(null);   // null=로딩, {eligible, verified}
  const [mine, setMine]       = useState([]);
  const [form, setForm]       = useState({ name: '', department: '', id_number: '', title: '', subtitle: '', body: '', caption1: '', caption2: '' });
  const [photos, setPhotos]   = useState({ 1: null, 2: null });
  const [error, setError]     = useState('');
  const [submitting, setSubmitting] = useState(false);

  const headers = { Authorization: `Bearer ${localStorage.getItem('dju_token')}` };

  const loadMine = useCallback(() => {
    axios.get(`${API}/reader-submissions/mine`, { headers }).then(r => setMine(r.data.submissions || [])).catch(() => {});
    // eslint-disable-next-line
  }, []);

  useEffect(() => {
    if (!isLoggedIn) { setElig({ eligible: false }); return; }
    axios.get(`${API}/reader-submissions/eligibility`, { headers })
      .then(r => {
        setElig(r.data);
        if (r.data.eligible) {
          const v = r.data.verified;
          setForm(f => ({ ...f, name: v.name || '', department: v.department || '', id_number: v.id_number || '' }));
          loadMine();
        }
      })
      .catch(() => setElig({ eligible: false }));
    // eslint-disable-next-line
  }, [isLoggedIn, user?.verified_status]);

  const volume = calcManuscriptVolume(form.body);
  const isStudent = elig?.verified?.type === 'student';

  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }));

  // 최대 분량을 넘는 입력은 받지 않음 (붙여넣기 포함)
  const onBodyChange = e => {
    const next = e.target.value;
    if (calcManuscriptVolume(next) > MAX_VOLUME && next.length > form.body.length) {
      setError(`원고는 최대 ${MAX_VOLUME}매까지만 입력할 수 있습니다.`);
      return;
    }
    if (error.startsWith('원고는 최대')) setError('');
    setForm(f => ({ ...f, body: next }));
  };

  const pickPhoto = slot => e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { setError('사진은 10MB 이하만 첨부할 수 있습니다.'); return; }
    setPhotos(p => ({ ...p, [slot]: { file, url: URL.createObjectURL(file) } }));
  };
  const removePhoto = slot => () => {
    setPhotos(p => { if (p[slot]) URL.revokeObjectURL(p[slot].url); return { ...p, [slot]: null }; });
    setForm(f => ({ ...f, [`caption${slot}`]: '' }));
  };

  const submit = async e => {
    e.preventDefault();
    setError('');
    if (!form.name.trim() || !form.department.trim() || !form.id_number.trim()) { setError('이름, 학과(부서), 학번(교번)을 입력해주세요.'); return; }
    if (isStudent && !/^\d{8}$/.test(form.id_number.trim())) { setError('학번은 8자리 숫자로 입력해주세요.'); return; }
    if (!form.title.trim()) { setError('제목을 입력해주세요.'); return; }
    if (volume < MIN_VOLUME) { setError(`원고 분량이 부족합니다. (현재 ${volume}매 / 최소 ${MIN_VOLUME}매)`); return; }
    if (!window.confirm('원고를 투고하시겠습니까? 편집장 검토 후 결과가 알림으로 안내됩니다.')) return;

    setSubmitting(true);
    try {
      const fd = new FormData();
      Object.entries(form).forEach(([k, v]) => fd.append(k, v));
      if (photos[1]) fd.append('photo1', photos[1].file);
      if (photos[2]) fd.append('photo2', photos[2].file);
      const r = await axios.post(`${API}/reader-submissions`, fd, { headers });
      showToast?.(r.data.message, 'success');
      setForm(f => ({ ...f, title: '', subtitle: '', body: '', caption1: '', caption2: '' }));
      setPhotos({ 1: null, 2: null });
      loadMine();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(err.response?.data?.message || '투고에 실패했습니다.');
    } finally { setSubmitting(false); }
  };

  const withdraw = async id => {
    if (!window.confirm('이 투고를 철회하시겠습니까?')) return;
    try {
      await axios.delete(`${API}/reader-submissions/mine/${id}`, { headers });
      loadMine();
    } catch (err) { alert(err.response?.data?.message || '철회 실패'); }
  };

  const volColor = volume > MAX_VOLUME ? '#d32f2f' : volume >= MIN_VOLUME ? '#16a34a' : '#d97706';

  return (
    <>
      <div style={{ background: '#003580', color: '#fff', padding: '28px 0 24px' }}>
        <div style={{ maxWidth: '860px', margin: '0 auto', padding: '0 24px' }}>
          <h1 style={{ fontSize: '28px', fontWeight: 900, margin: 0 }}><i className="fas fa-feather-alt" style={{ marginRight: '10px', opacity: 0.85 }}></i>독자 투고</h1>
          <p style={{ fontSize: '14px', opacity: 0.8, marginTop: '8px' }}>대진대신문에 여러분의 목소리를 실어주세요.</p>
        </div>
      </div>

      <main style={{ maxWidth: '860px', margin: '0 auto', padding: '32px 24px 80px' }}>
        <Guide />

        {elig === null ? (
          <p style={{ textAlign: 'center', color: '#9ca3af', padding: '40px' }}><i className="fas fa-spinner fa-spin"></i></p>
        ) : !elig.eligible ? (
          <div style={{ textAlign: 'center', padding: '48px 24px', background: '#fff', border: '1px solid #e5e7eb', borderRadius: '10px' }}>
            <i className="fas fa-id-card" style={{ fontSize: '40px', color: '#cbd5e1', marginBottom: '14px' }}></i>
            <p style={{ fontSize: '16px', fontWeight: 800, color: '#111' }}>실명 인증을 완료한 독자만 투고할 수 있습니다.</p>
            <p style={{ fontSize: '13px', color: '#6b7280', marginTop: '8px' }}>
              {!isLoggedIn
                ? '로그인 후 프로필에서 실명 인증을 신청해주세요.'
                : user?.verified_status === 'pending'
                    ? '실명 인증 심사 중입니다. 승인되면 투고할 수 있습니다.'
                    : '우측 상단 메뉴 > 프로필에서 실명 인증을 신청해주세요.'}
            </p>
            <button onClick={() => navigate('/')} style={{ marginTop: '18px', padding: '10px 22px', background: '#003580', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 700, cursor: 'pointer' }}>홈으로</button>
          </div>
        ) : (
          <>
            {mine.length > 0 && (
              <section style={{ marginBottom: '24px', background: '#fff', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '16px 20px' }}>
                <h3 style={{ fontSize: '13px', fontWeight: 800, color: '#374151', marginBottom: '10px' }}>검토 대기 중인 내 원고</h3>
                {mine.map(s => (
                  <div key={s.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '8px 0', borderTop: '1px solid #f3f4f6' }}>
                    <div style={{ minWidth: 0 }}>
                      <p style={{ fontSize: '14px', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.title}</p>
                      <p style={{ fontSize: '11px', color: '#9ca3af' }}>{Number(s.volume)}매 · {new Date(s.created_at).toLocaleString('ko-KR')} 투고</p>
                    </div>
                    <button onClick={() => withdraw(s.id)} style={{ flexShrink: 0, fontSize: '12px', color: '#d32f2f', border: '1px solid #fecaca', background: '#fff', borderRadius: '6px', padding: '4px 10px', cursor: 'pointer' }}>철회</button>
                  </div>
                ))}
              </section>
            )}

            <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
                <div><label style={label}>이름{req}</label><input style={input} value={form.name} onChange={set('name')} required /></div>
                <div><label style={label}>{isStudent ? '학과' : '부서'}{req}</label><input style={input} value={form.department} onChange={set('department')} required /></div>
                <div>
                  <label style={label}>{isStudent ? '학번 (8자리)' : '교번'}{req}</label>
                  <input style={input} value={form.id_number} onChange={set('id_number')} maxLength={isStudent ? 8 : 30} inputMode={isStudent ? 'numeric' : undefined} required />
                </div>
              </div>

              <div><label style={label}>제목{req}</label><input style={input} value={form.title} onChange={set('title')} maxLength={100} placeholder="원고 제목" required /></div>
              <div><label style={label}>부제목 (선택)</label><input style={input} value={form.subtitle} onChange={set('subtitle')} maxLength={150} placeholder="부제목" /></div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: '6px' }}>
                  <label style={{ ...label, marginBottom: 0 }}>원고{req}</label>
                  <span style={{ fontSize: '13px', fontWeight: 800, color: volColor }}>
                    {volume.toFixed(1)}매 <span style={{ fontWeight: 500, color: '#9ca3af' }}>/ {MIN_VOLUME}~{MAX_VOLUME}매</span>
                  </span>
                </div>
                <textarea style={{ ...input, minHeight: '420px', lineHeight: 1.85, resize: 'vertical' }} value={form.body} onChange={onBodyChange}
                  placeholder="원고 본문을 입력하세요. 문단 구분은 줄바꿈으로 해주세요." />
                <div style={{ height: '6px', background: '#f3f4f6', borderRadius: '3px', marginTop: '6px', overflow: 'hidden' }}>
                  <div style={{ width: `${Math.min(100, (volume / MAX_VOLUME) * 100)}%`, height: '100%', background: volColor, transition: 'width 0.2s' }} />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px' }}>
                {[1, 2].map(n => (
                  <PhotoSlot key={n} idx={n} photo={photos[n]} caption={form[`caption${n}`]}
                    onPick={pickPhoto(n)} onRemove={removePhoto(n)} onCaption={set(`caption${n}`)} />
                ))}
              </div>

              {error && <p style={{ color: '#d32f2f', fontSize: '13px' }}>{error}</p>}

              <button type="submit" disabled={submitting || volume < MIN_VOLUME}
                style={{ padding: '14px', background: submitting || volume < MIN_VOLUME ? '#9ca3af' : '#003580', color: '#fff', border: 'none', borderRadius: '8px', fontSize: '15px', fontWeight: 800, cursor: submitting || volume < MIN_VOLUME ? 'not-allowed' : 'pointer' }}>
                {submitting ? '투고 중...' : volume < MIN_VOLUME ? `원고 분량 ${MIN_VOLUME}매 이상 작성 시 투고 가능` : '투고하기 (편집장 컨펌 요청)'}
              </button>
            </form>
          </>
        )}
      </main>
      <Footer />
    </>
  );
}
