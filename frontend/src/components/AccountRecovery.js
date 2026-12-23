import React, { useState, useEffect } from 'react';
import axios from 'axios';

const API = '/api';
const inputCls = 'w-full px-4 py-3 rounded-xl border border-gray-200 focus:outline-none focus:ring-2 focus:ring-[#004b93] focus:border-transparent transition';
const btnCls   = 'w-full mt-4 py-3 bg-[#004b93] text-white rounded-xl font-bold hover:bg-[#003a75] transition disabled:opacity-50';
const RESET_KEY = 'dju_pw_reset_request';

/* ── 아이디 찾기 ── */
export function FindIdForm() {
  const [keyword, setKeyword] = useState('');
  const [result, setResult]   = useState(null);
  const [error, setError]     = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError(''); setResult(null); setLoading(true);
    try {
      const res = await axios.post(`${API}/account/find-id`, { keyword: keyword.trim() });
      setResult(res.data.accounts || []);
    } catch (err) {
      setError(err.response?.data?.message || '조회에 실패했습니다.');
    } finally { setLoading(false); }
  };

  return (
    <form onSubmit={submit}>
      <label className="block text-sm font-semibold text-gray-600 mb-1">이름 또는 닉네임</label>
      <input className={inputCls} value={keyword} onChange={e => setKeyword(e.target.value)} placeholder="가입 시 입력한 이름 또는 닉네임" required />
      <button type="submit" disabled={loading} className={btnCls}>{loading ? '조회 중...' : '아이디 찾기'}</button>

      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      {result && (
        <div className="mt-4 p-4 bg-gray-50 rounded-xl">
          {result.length === 0 ? (
            <p className="text-sm text-gray-500">일치하는 계정이 없습니다.</p>
          ) : (
            <>
              <p className="text-xs text-gray-500 mb-2">가입된 아이디 (개인정보 보호를 위해 일부를 가렸습니다)</p>
              {result.map((a, i) => (
                <div key={i} className="flex justify-between text-sm py-1">
                  <span className="font-bold text-gray-800">{a.email}</span>
                  <span className="text-gray-400 text-xs">{new Date(a.created_at).toLocaleDateString('ko-KR')} 가입</span>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </form>
  );
}

/* ── 비밀번호 재설정 ── */
export function ResetPasswordForm({ onDone }) {
  const [mode, setMode]       = useState(null);     // 'email' | 'admin'
  const [step, setStep]       = useState('request'); // request | waiting | confirm
  const [email, setEmail]     = useState('');
  const [realName, setRealName] = useState('');
  const [idNumber, setIdNumber] = useState('');
  const [code, setCode]       = useState('');
  const [token, setToken]     = useState('');
  const [status, setStatus]   = useState('pending');
  const [note, setNote]       = useState('');
  const [pw, setPw]           = useState('');
  const [pw2, setPw2]         = useState('');
  const [msg, setMsg]         = useState('');
  const [error, setError]     = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    axios.get(`${API}/account/password-reset/mode`).then(r => setMode(r.data.mode)).catch(() => setMode('admin'));
    // 이전에 접수한 요청이 있으면 이어서 진행 (요청 코드는 이 브라우저에만 저장)
    const saved = localStorage.getItem(RESET_KEY);
    if (saved) {
      try {
        const s = JSON.parse(saved);
        if (s.token) { setToken(s.token); setEmail(s.email || ''); setStep('waiting'); }
      } catch {}
    }
  }, []);

  const checkStatus = async (t = token) => {
    try {
      const r = await axios.post(`${API}/account/password-reset/status`, { request_token: t });
      setStatus(r.data.status); setNote(r.data.admin_note || '');
      if (r.data.status === 'approved') setStep('confirm');
      if (['rejected', 'expired', 'used'].includes(r.data.status)) localStorage.removeItem(RESET_KEY);
    } catch {}
  };
  useEffect(() => { if (step === 'waiting' && token) checkStatus(token); /* eslint-disable-next-line */ }, [step, token]);

  const request = async (e) => {
    e.preventDefault();
    setError(''); setMsg(''); setLoading(true);
    try {
      const r = await axios.post(`${API}/account/password-reset/request`, { email: email.trim(), real_name: realName.trim(), id_number: idNumber.trim() });
      setMsg(r.data.message);
      if (r.data.mode === 'email') {
        setStep('confirm');
      } else {
        setToken(r.data.request_token);
        localStorage.setItem(RESET_KEY, JSON.stringify({ token: r.data.request_token, email: email.trim() }));
        setStatus('pending');
        setStep('waiting');
      }
    } catch (err) {
      setError(err.response?.data?.message || '요청에 실패했습니다.');
    } finally { setLoading(false); }
  };

  const confirm = async (e) => {
    e.preventDefault();
    setError('');
    if (pw.length < 6) { setError('비밀번호는 최소 6자 이상이어야 합니다.'); return; }
    if (pw !== pw2)    { setError('비밀번호가 일치하지 않습니다.'); return; }
    setLoading(true);
    try {
      const payload = mode === 'email'
        ? { email: email.trim(), code: code.trim(), new_password: pw }
        : { request_token: token, new_password: pw };
      const r = await axios.post(`${API}/account/password-reset/confirm`, payload);
      localStorage.removeItem(RESET_KEY);
      alert(r.data.message);
      onDone?.();
    } catch (err) {
      setError(err.response?.data?.message || '변경에 실패했습니다.');
    } finally { setLoading(false); }
  };

  const restart = () => {
    localStorage.removeItem(RESET_KEY);
    setToken(''); setStep('request'); setMsg(''); setError(''); setStatus('pending');
  };

  if (!mode) return <p className="text-center text-gray-400 text-sm py-6">불러오는 중...</p>;

  return (
    <div>
      {msg && <div className="mb-3 p-3 bg-blue-50 rounded-xl text-xs text-blue-700">{msg}</div>}
      {error && <div className="mb-3 p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-600">{error}</div>}

      {step === 'request' && (
        <form onSubmit={request} className="space-y-3">
          <div>
            <label className="block text-sm font-semibold text-gray-600 mb-1">가입 이메일</label>
            <input type="email" className={inputCls} value={email} onChange={e => setEmail(e.target.value)} placeholder="example@daejin.ac.kr" required />
          </div>
          {mode === 'admin' && (
            <>
              <div className="p-3 bg-amber-50 rounded-xl text-xs text-amber-800 leading-relaxed">
                타인의 계정 도용을 막기 위해 <b>편집장이 본인 여부를 확인한 뒤 승인</b>해야 재설정할 수 있습니다.
                실명 인증을 받은 계정이라면 아래 정보를 입력하면 확인이 빨라집니다.
              </div>
              <input className={inputCls} value={realName} onChange={e => setRealName(e.target.value)} placeholder="실명 (선택)" />
              <input className={inputCls} value={idNumber} onChange={e => setIdNumber(e.target.value)} placeholder="학번 / 교번 (선택)" />
            </>
          )}
          <button type="submit" disabled={loading} className={btnCls}>
            {loading ? '요청 중...' : mode === 'email' ? '인증번호 받기' : '재설정 요청하기'}
          </button>
        </form>
      )}

      {step === 'waiting' && (
        <div className="text-center">
          {status === 'pending' && (
            <>
              <i className="fas fa-hourglass-half text-3xl text-amber-500 mb-3"></i>
              <p className="text-sm font-bold text-gray-800">편집장 승인 대기 중</p>
              <p className="text-xs text-gray-500 mt-2 leading-relaxed">
                {email && <><b>{email}</b> 계정에 대한 요청입니다.<br /></>}
                승인되면 이 브라우저에서 바로 새 비밀번호를 설정할 수 있습니다.<br />
                요청은 3일간 유효하며, 다른 기기에서는 이어서 진행할 수 없습니다.
              </p>
              <button type="button" onClick={() => checkStatus()} className={btnCls}>승인 여부 확인</button>
            </>
          )}
          {status === 'rejected' && (
            <>
              <p className="text-sm font-bold text-red-600">요청이 거절되었습니다.</p>
              {note && <p className="text-xs text-gray-500 mt-1">사유: {note}</p>}
            </>
          )}
          {status === 'expired' && <p className="text-sm font-bold text-gray-600">요청이 만료되었습니다.</p>}
          {status === 'used' && <p className="text-sm font-bold text-gray-600">이미 처리된 요청입니다.</p>}
          <button type="button" onClick={restart} className="mt-3 text-xs text-gray-400 underline">새로 요청하기</button>
        </div>
      )}

      {step === 'confirm' && (
        <form onSubmit={confirm} className="space-y-3">
          {mode === 'email' ? (
            <div>
              <label className="block text-sm font-semibold text-gray-600 mb-1">인증번호 (6자리)</label>
              <input className={inputCls} value={code} onChange={e => setCode(e.target.value)} maxLength={6} inputMode="numeric" placeholder="메일로 받은 인증번호" required />
            </div>
          ) : (
            <div className="p-3 bg-green-50 rounded-xl text-xs text-green-700">
              <i className="fas fa-check-circle mr-1"></i>편집장 승인이 완료되었습니다. 24시간 안에 새 비밀번호를 설정해주세요.
            </div>
          )}
          <input type="password" className={inputCls} value={pw} onChange={e => setPw(e.target.value)} placeholder="새 비밀번호 (최소 6자)" required />
          <input type="password" className={inputCls} value={pw2} onChange={e => setPw2(e.target.value)} placeholder="새 비밀번호 확인" required />
          <button type="submit" disabled={loading} className={btnCls}>{loading ? '변경 중...' : '비밀번호 변경'}</button>
          {mode === 'email' && <button type="button" onClick={restart} className="w-full text-xs text-gray-400 underline">인증번호 다시 받기</button>}
        </form>
      )}
    </div>
  );
}
