// 화면(UI) 담당. 계산은 analyzer.js, 파일 해석은 parser.js가 맡는다.
import { CONTENT_TYPES, UNCLASSIFIED, TYPE_BY_ID, TYPE_NOUN, PERSONA_DESC, PERSONA_COMMON, HHI_LEVELS, PERIOD_OPTIONS, DEFAULT_PERIOD, STORAGE_KEYS, MIN_SAMPLE, CHARACTER_IMG } from './config.js';

// 홈 화면 '이런 유형으로 나눠서 봐요'에 보여 주는 순서
const HOME_TYPE_ORDER = ['entertain', 'vlog', 'sports', 'knowledge', 'music', 'game', 'beauty', 'news'];
import { detectAndParse, ParseError } from './parser.js';
import {
  buildChannelIndex, prepareRecords, dataRange, resolvePeriod, filterByPeriod, analyze,
  comparePrediction, toHistoryEntry, compareEntries, hasEnoughSample, buildHeadline, hasBatchim,
} from './analyzer.js';
import { storage } from './storage.js';
import { makeSampleRecords, SAMPLE_PREDICTION } from './sample.js';
import * as charts from './charts.js';
import { exploreQuery, youtubeSearchUrl } from './explore.js';
import { parseTakeoutZip } from './zip.js';
import { makeShareCard, downloadBlob } from './sharecard.js';
import { CHARACTER_DATA } from './characters-data.js';
import { GUIDE } from './guide-data.js';
import { timePattern, effectiveChannels, hourRangeText, WEEKDAY_LABELS } from './timepattern.js';

// ---------- 상태 ----------
const state = {
  db: null, index: null, dbError: null,
  upload: null,        // { fileName, isSample, parsed, prepared, range }
  uploadError: null,
  periodId: DEFAULT_PERIOD,
  custom: { start: '', end: '' },
  result: null,
  savedId: null,
  prediction: storage.getPrediction(),
};

const app = document.getElementById('app');
const ROUTES = ['home', 'predict', 'upload', 'analyzing', 'result', 'detail', 'history'];

// ---------- 유틸 ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n0 = (n) => Number(n).toLocaleString('ko-KR');
const p1 = (n) => Number(n).toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`; };
const isoDate = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const go = (route) => { if (location.hash !== '#' + route) location.hash = route; else render(); };
const activePrediction = () => (state.upload && state.upload.isSample ? SAMPLE_PREDICTION : state.prediction);

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2400);
}

function typeLabel(id) { return TYPE_BY_ID[id] ? TYPE_BY_ID[id].label : id; }
function dot(color) { return `<span class="dot" style="background:${color}"></span>`; }

function sampleBanner() {
  if (!state.upload || !state.upload.isSample) return '';
  return `<div class="notice sample" role="note"><strong>예시 데이터로 보고 있어요.</strong> 아래 수치는 가상의 시청기록으로 계산한 것이며 내 시청기록이 아니에요. 예시 결과는 저장되지 않아요. <a href="#upload">내 파일 올리기</a></div>`;
}

// ---------- 채널 DB ----------
async function loadDb() {
  try {
    const res = await fetch('data/channel-types.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.db = await res.json();
    state.index = buildChannelIndex(state.db);
    if (state.index.problems.length) console.warn('채널 DB 확인 필요:', state.index.problems);
  } catch (e) {
    // 파일을 더블클릭해 연 경우(file://)에는 fetch가 막히므로, 같은 내용의 data/channel-types.js를 사용한다.
    if (window.CHANNEL_DB) {
      state.db = window.CHANNEL_DB;
      state.index = buildChannelIndex(state.db);
      return;
    }
    state.dbError = '채널 유형 DB(data/channel-types.json)를 불러오지 못했어요. 파일을 직접 열었다면 로컬 서버나 GitHub Pages에서 실행해 주세요.';
    console.error(e);
  }
}

// ---------- 라우터 ----------
function currentRoute() {
  const h = location.hash.replace('#', '');
  return ROUTES.includes(h) ? h : 'home';
}

function render() {
  const route = currentRoute();
  closeConsent();
  charts.destroyAll();
  document.querySelectorAll('.nav a').forEach((a) => {
    const target = a.getAttribute('href').slice(1);
    const on = target === route || (target === 'result' && (route === 'detail' || route === 'analyzing'));
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const view = { home: viewHome, predict: viewPredict, upload: viewUpload, analyzing: viewAnalyzing, result: viewResult, detail: viewDetail, history: viewHistory }[route];
  view();
  window.scrollTo(0, 0);
  const h = app.querySelector('h1');
  if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
}

// ======================================================
// 1. 메인
// ======================================================
function viewHome() {
  const hist = storage.getHistory();
  app.innerHTML = `
  <section class="hero">
    <div class="stack" style="gap:16px">
      <p class="eyebrow">나의 콘텐츠 소비 패턴 분석</p>
      <h1>내가 보는 유튜브,<br><em>생각한 그대로</em>일까?</h1>
      <p class="lead">평소 많이 본다고 생각하는 유형을 먼저 고르고, 실제 시청기록과 비교해 보세요.</p>
      <div class="trust-row"><span class="pill">서버 전송 없음</span><span class="pill">로그인 없음</span><span class="pill">계산 근거 공개</span></div>
      <div class="btn-row">
        <a class="btn primary" href="#predict" id="startBtn">내 시청 취향 알아보기</a>
        <button class="btn" id="sampleBtn" type="button">예시 데이터로 둘러보기</button>
        ${hist.length ? `<a class="btn" href="#history">이전 결과 ${hist.length}개</a>` : ''}
      </div>
    </div>
    <div class="label-card" aria-label="결과 예시 미리보기">
      <div class="example-tag">결과 예시 · 가상 데이터</div>
      <div class="label-title">내가 보는 콘텐츠 구성</div>
      <div class="label-meta"><span>전체 248건 기준</span><span>전체 기간</span></div>
      <div class="label-head"><span>콘텐츠 유형</span><span>비중</span></div>
      ${[['entertain', 34.7, true], ['knowledge', 16.5], ['music', 15.7], ['vlog', 8.5], ['unclassified', 14.1]].map(([id, pct, top]) => `
        <div class="label-row ${top ? 'top' : ''}">${dot(TYPE_BY_ID[id].color)}<span class="name">${typeLabel(id)}</span><span></span><span class="pct num">${p1(pct)}%</span><span class="bar"><i style="width:${pct}%;background:${TYPE_BY_ID[id].color}"></i></span></div>`).join('')}
      <div class="label-foot">채널 집중도 점수 612 · 상위 3개 채널 시청 비중 52.0%</div>
    </div>
  </section>

  <section class="card stack">
    <h2>3단계면 끝나요</h2>
    <ol class="steps">
      <li><b>내가 생각하는 나</b><span>평소 가장 많이 본다고 생각하는 유형을 골라요.</span></li>
      <li><b>기록 가져오기</b><span>Google Takeout에서 받은 시청기록 파일을 올려요.</span></li>
      <li><b>실제 시청기록 속 나</b><span>유형별 비중, 채널 집중도, 예상과의 차이를 확인해요.</span></li>
    </ol>
  </section>

  <section class="card stack type-peek">
    <div class="stack" style="gap:4px">
      <h2>이런 유형으로 나눠서 봐요</h2>
      <p class="sub">시청기록을 ${CONTENT_TYPES.length}가지 콘텐츠 유형으로 나눠서 보여줘요.</p>
    </div>
    <ul class="type-grid">
      ${HOME_TYPE_ORDER.map((id) => TYPE_BY_ID[id]).map((t) => `<li class="type-tile" style="--tc:${t.color}"><img src="asset/characters/thumb/${t.id}.webp" alt="" width="120" height="120" loading="lazy" decoding="async"><b>${t.persona}</b><span>${t.label}</span></li>`).join('')}
    </ul>
  </section>

  ${guideCardHtml()}

  <section class="card stack">
    <h2>이 서비스가 하지 않는 것</h2>
    <p class="small">시청 습관을 좋고 나쁨으로 평가하지 않아요. 정치적 성향, 콘텐츠의 신뢰도나 정확성, 알고리즘 편향도 판정하지 않아요. 어떤 유형을 얼마나 봤는지, 시청이 몇몇 채널에 얼마나 몰려 있는지를 건수로 보여줄 뿐이에요.</p>
    <p class="small muted">모든 비중은 시청기록 <b>건수</b> 기준이에요.</p>
  </section>
`;
  document.getElementById('sampleBtn').addEventListener('click', startSample);
  bindGuide();
}

// ---------- 시청기록 파일 받는 방법 (홈 하단 안내) ----------
let guideTab = null; // 'computer' | 'mobile' (직접 바꾸면 그 선택을 기억)
function defaultGuideTab() {
  const ua = (navigator.userAgent || '');
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ? 'mobile' : 'computer';
}
function guideFigure(f) {
  return `<figure class="guide-fig${/^mobile-/.test(f.file) ? ' phone' : ''}"><img src="asset/guide/${esc(f.file)}" alt="${esc(f.cap)}" width="${f.w}" height="${f.h}" loading="lazy" decoding="async"><figcaption>${esc(f.cap)}</figcaption></figure>`;
}
function guidePanel(id, active) {
  const g = GUIDE[id];
  return `<div class="guide-panel" role="tabpanel" id="guide-panel-${id}" aria-labelledby="guide-tab-${id}" ${active ? '' : 'hidden'}>
    <ol class="guide guide-quick">${g.quick.map((q) => `<li>${q}</li>`).join('')}</ol>
    <p class="small muted">${GUIDE.note}</p>
    <details class="guide-more">
      <summary>그림과 함께 자세히 보기</summary>
      <ol class="guide-steps">${g.steps.map((st) => `<li><b class="gs-title">${st.title}</b><span class="gs-body">${st.body}</span>${(st.imgs || []).map(guideFigure).join('')}</li>`).join('')}</ol>
    </details>
  </div>`;
}
function guideCardHtml() {
  if (!guideTab) guideTab = defaultGuideTab();
  const ids = ['computer', 'mobile'];
  return `
  <section class="card stack guide-card" id="guideCard">
    <div class="stack" style="gap:4px">
      <h2>시청기록 파일 받는 방법</h2>
      <p class="sub">${GUIDE.intro}</p>
    </div>
    <div class="guide-tabs" role="tablist" aria-label="기기 선택">
      ${ids.map((id) => `<button type="button" role="tab" id="guide-tab-${id}" data-tab="${id}" aria-selected="${guideTab === id}" aria-controls="guide-panel-${id}" tabindex="${guideTab === id ? 0 : -1}">${GUIDE[id].label}</button>`).join('')}
    </div>
    ${ids.map((id) => guidePanel(id, guideTab === id)).join('')}
    <div class="guide-faq">
      <h3>자주 묻는 질문</h3>
      ${GUIDE.faq.map((f) => `<details class="guide-q"><summary>${f.q}</summary><div class="guide-a">${f.a}${(f.imgs || []).map(guideFigure).join('')}</div></details>`).join('')}
    </div>
  </section>`;
}
function bindGuide() {
  const box = document.getElementById('guideCard');
  if (!box) return;
  const tabs = [...box.querySelectorAll('[role="tab"]')];
  const select = (id, focus) => {
    guideTab = id;
    tabs.forEach((t) => {
      const on = t.dataset.tab === id;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    });
    box.querySelectorAll('[role="tabpanel"]').forEach((p) => { p.hidden = p.id !== `guide-panel-${id}`; });
  };
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t.dataset.tab, false));
    t.addEventListener('keydown', (e) => {
      const k = e.key;
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(k)) return;
      e.preventDefault();
      const next = k === 'Home' ? 0 : k === 'End' ? tabs.length - 1 : (i + (k === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      select(tabs[next].dataset.tab, true);
    });
  });
  // 사진을 못 불러오면 그 칸만 조용히 없앤다(깨진 이미지가 보이지 않게).
  box.addEventListener('error', (e) => {
    if (e.target && e.target.tagName === 'IMG') { const f = e.target.closest('figure'); if (f) f.remove(); }
  }, true);
}

function startSample() {
  const parsed = makeSampleRecords();
  const prep = prepareRecords(parsed.records);
  state.upload = { fileName: '예시 데이터', isSample: true, parsed, prepared: prep, range: dataRange(prep.records) };
  state.periodId = DEFAULT_PERIOD;
  state.result = null; state.savedId = null;
  go('analyzing');
}

// ======================================================
// 2. 시청 유형 예상
// ======================================================
function viewPredict() {
  const pred = state.prediction || { primary: null, secondary: [] };
  const choices = (name, kind) => CONTENT_TYPES.map((t) => `
    <div class="choice" style="--tc:${t.color}">
      <input type="${kind}" name="${name}" id="${name}-${t.id}" value="${t.id}">
      <label for="${name}-${t.id}">${dot(t.color)}${TYPE_NOUN[t.id]}<span class="mark" aria-hidden="true"></span></label>
    </div>`).join('');
  app.innerHTML = `
  <header class="stack">
    <p class="eyebrow">1단계 · 내가 생각하는 나</p>
    <h1 class="page-title">평소 어떤 영상을 많이 본다고 생각하나요?</h1>
    <p class="lead">정답은 없어요. 지금 떠오르는 대로 골라 주세요. 이 선택은 나의 <b>자기 인식</b>이고, 측정값이 아니에요. 실제 시청기록과 나란히 놓고 비교할 때만 쓰여요.</p>
  </header>
  <form id="predForm" class="stack" style="gap:20px" novalidate>
    <div class="card stack">
      <h2>가장 많이 본다고 생각하는 유형 <span class="pill accent">1개 선택</span></h2>
      <div class="choice-grid" role="radiogroup" aria-label="가장 많이 보는 유형">${choices('primary', 'radio')}</div>
    </div>
    <div class="card stack">
      <h2>그다음으로 자주 본다고 생각하는 유형 <span class="pill">최대 2개 · 선택 사항</span></h2>
      <div class="choice-grid" aria-label="자주 보는 유형">${choices('secondary', 'checkbox')}</div>
      <p class="small muted" id="secHint">가장 많이 본다고 고른 유형은 여기서 선택할 수 없어요.</p>
    </div>
    <p id="predError" class="notice warn" hidden></p>
    <div class="btn-row">
      <button class="btn primary" type="submit" id="predSave">저장하고 기록 가져오기</button>
      <a class="btn" href="#upload" id="predSkip">예상 없이 건너뛰기</a>
      ${state.prediction ? '<button class="btn danger" type="button" id="predClear">저장된 예상 지우기</button>' : ''}
    </div>
    <p class="small muted">건너뛰면 결과 화면에서 ‘내가 생각하는 나’ 비교는 보이지 않아요. 선택은 이 브라우저에만 저장돼요.</p>
  </form>`;

  const form = document.getElementById('predForm');
  const prim = [...form.querySelectorAll('input[name=primary]')];
  const sec = [...form.querySelectorAll('input[name=secondary]')];
  prim.forEach((i) => { i.checked = i.value === pred.primary; });
  sec.forEach((i) => { i.checked = (pred.secondary || []).includes(i.value); });
  const sync = () => {
    const p = (prim.find((i) => i.checked) || {}).value;
    sec.forEach((i) => { if (i.value === p) i.checked = false; });
    const count = sec.filter((i) => i.checked).length;
    sec.forEach((i) => { i.disabled = i.value === p || (!i.checked && count >= 2); });
    prim.forEach((i) => { i.nextElementSibling.querySelector('.mark').textContent = i.checked ? '가장 많이' : ''; });
    sec.forEach((i) => { i.nextElementSibling.querySelector('.mark').textContent = i.checked ? '자주' : ''; });
    document.getElementById('predError').hidden = true;
  };
  form.addEventListener('change', sync);
  sync();
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const p = (prim.find((i) => i.checked) || {}).value;
    if (!p) {
      const err = document.getElementById('predError');
      err.textContent = '가장 많이 본다고 생각하는 유형을 1개 골라 주세요. 고르지 않으려면 ‘예상 없이 건너뛰기’를 눌러 주세요.';
      err.hidden = false; return;
    }
    state.prediction = { primary: p, secondary: sec.filter((i) => i.checked).map((i) => i.value) };
    if (!storage.setPrediction(state.prediction)) toast('이 브라우저에서는 저장할 수 없어 이번 방문 동안만 기억해요.');
    if (state.result && !state.upload.isSample) state.result.comparison = comparePrediction(state.prediction, state.result.types);
    go('upload');
  });
  const clr = document.getElementById('predClear');
  if (clr) clr.addEventListener('click', () => { storage.clearPrediction(); state.prediction = null; toast('저장된 예상을 지웠어요.'); render(); });
}

// ======================================================
// 3. 업로드
// ======================================================
function periodControls(idPrefix) {
  return `
  <div class="fields">
    <div class="field">
      <label for="${idPrefix}-period">분석 기간</label>
      <select id="${idPrefix}-period">${PERIOD_OPTIONS.map((o) => `<option value="${o.id}" ${o.id === state.periodId ? 'selected' : ''}>${o.label}</option>`).join('')}</select>
    </div>
    <div class="field" data-custom ${state.periodId === 'custom' ? '' : 'hidden'}>
      <label for="${idPrefix}-start">시작일</label>
      <input type="date" id="${idPrefix}-start" value="${state.custom.start}">
    </div>
    <div class="field" data-custom ${state.periodId === 'custom' ? '' : 'hidden'}>
      <label for="${idPrefix}-end">종료일</label>
      <input type="date" id="${idPrefix}-end" value="${state.custom.end}">
    </div>
  </div>`;
}

function bindPeriod(idPrefix, onChange) {
  const sel = document.getElementById(`${idPrefix}-period`);
  const s = document.getElementById(`${idPrefix}-start`);
  const e = document.getElementById(`${idPrefix}-end`);
  sel.addEventListener('change', () => {
    state.periodId = sel.value;
    if (sel.value === 'custom' && state.upload && !state.custom.start) {
      state.custom = { start: isoDate(state.upload.range.min), end: isoDate(state.upload.range.max) };
      s.value = state.custom.start; e.value = state.custom.end;
    }
    document.querySelectorAll('[data-custom]').forEach((el) => { el.hidden = sel.value !== 'custom'; });
    onChange();
  });
  [s, e].forEach((inp) => inp.addEventListener('change', () => { state.custom = { start: s.value, end: e.value }; onChange(); }));
}

function currentPeriod() {
  if (!state.upload) return null;
  return resolvePeriod(state.periodId, state.upload.range, state.custom);
}

function viewUpload() {
  const pred = state.prediction;
  app.innerHTML = `
  <header class="stack">
    <p class="eyebrow">2단계 · 내 유튜브 기록 가져오기</p>
    <h1 class="page-title">YouTube 시청기록 파일을 올려 주세요</h1>
    <p class="lead">받은 Takeout <b>zip 파일을 그대로</b> 올려 주세요. 파일은 이 브라우저 안에서만 읽고, 어디에도 보내거나 저장하지 않아요.</p>
  </header>
  ${state.dbError ? `<p class="notice warn">${esc(state.dbError)}</p>` : ''}
  <div class="notice small">${pred ? `예상 저장됨: 가장 많이 <b>${typeLabel(pred.primary)}</b>${pred.secondary.length ? `, 자주 ${pred.secondary.map(typeLabel).join(', ')}` : ''} · <a href="#predict">바꾸기</a>` : '아직 예상을 고르지 않았어요. 결과에서 비교하려면 <a href="#predict">먼저 예상을 골라 주세요</a>.'}</div>
  <label class="drop" id="drop" for="fileInput">
    <span class="drop-icon" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4"/><path d="m6 10 6-6 6 6"/><path d="M4 20h16"/></svg></span>
    <span class="big">파일을 여기로 끌어다 놓거나 눌러서 선택해 주세요</span>
    <span class="small muted">Takeout zip 그대로 · JSON · HTML 모두 가능</span>
    <input type="file" id="fileInput" accept=".zip,.json,.html,.htm,application/zip,application/x-zip-compressed,application/json,text/html" hidden>
    <span class="btn small" aria-hidden="true">파일 선택</span>
  </label>
  <div id="uploadStatus"></div>`;

  const drop = document.getElementById('drop');
  const input = document.getElementById('fileInput');
  input.addEventListener('change', () => { if (input.files[0]) handleFile(input.files[0]); });
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('drag'); }));
  drop.addEventListener('drop', (e) => { const f = e.dataTransfer.files && e.dataTransfer.files[0]; if (f) handleFile(f); });
  renderUploadStatus();
  ensureConsent();
}

// ---------- 데이터 이용 안내(동의) 모달 ----------
// 업로드 화면에 들어올 때 한 번 보여준다. 같은 탭에서는 다시 묻지 않는다(sessionStorage, 탭을 닫으면 사라짐).
const CONSENT_KEY = 'infodiet.consent.v1';
let consentMemory = false; // sessionStorage를 쓸 수 없을 때를 위한 대체

function hasConsent() {
  if (consentMemory) return true;
  try { return sessionStorage.getItem(CONSENT_KEY) === '1'; } catch (e) { return false; }
}
function saveConsent() {
  consentMemory = true;
  try { sessionStorage.setItem(CONSENT_KEY, '1'); } catch (e) { /* 저장할 수 없으면 이번 화면에서만 기억 */ }
}
function closeConsent() {
  const m = document.getElementById('consent');
  if (m) m.remove();
  document.removeEventListener('keydown', onConsentKey);
}
function onConsentKey(e) { if (e.key === 'Escape') { closeConsent(); go('home'); } }

function ensureConsent() {
  if (hasConsent() || document.getElementById('consent')) return;
  const modal = document.createElement('div');
  modal.id = 'consent';
  modal.className = 'modal-bg';
  modal.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="consentTitle">
      <h2 id="consentTitle">시작하기 전에 확인해 주세요</h2>
      <ul class="consent-list">
        <li>업로드한 시청기록 파일은 <b>이 브라우저 안에서만</b> 분석되며, 서버로 전송되거나 저장되지 않아요.</li>
        <li>분석에는 <b>시청일시와 채널명(채널 ID)</b>을 사용해요. 같은 시각의 중복 기록을 걸러내기 위해 영상 주소(없으면 제목)를 분석 중에만 임시로 쓰며, 유형 분류에는 쓰지 않고 저장하지 않아요.</li>
        <li>분석 결과는 본인에게만 보이며 팀이나 제3자에게 제공되지 않아요.</li>
        <li>‘이 결과 저장하기’를 직접 누른 경우에만 분석 기간, 유형별 비중, 채널 집중도 점수·상위 3개 채널 시청 비중 요약이 이 브라우저에 저장돼요.</li>
        <li>정치적 성향이나 채널의 호불호·신뢰성은 판단하지 않고, 시청 패턴 지표만 보여줘요.</li>
      </ul>
      <div class="btn-row modal-actions">
        <button class="btn" type="button" id="consentCancel">취소</button>
        <button class="btn primary" type="button" id="consentOk">동의하고 계속하기</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
  document.getElementById('consentCancel').addEventListener('click', () => { closeConsent(); go('home'); });
  document.getElementById('consentOk').addEventListener('click', () => { saveConsent(); closeConsent(); const d = document.getElementById('drop'); if (d) d.focus(); });
  document.addEventListener('keydown', onConsentKey);
  document.getElementById('consentOk').focus();
}

async function handleFile(file) {
  state.uploadError = null;
  state.result = null; state.savedId = null;
  const box = document.getElementById('uploadStatus');
  box.innerHTML = '<div class="card" role="status"><p>파일을 읽고 있어요…</p></div>';
  const name = file.name || '';
  try {
    if (!/\.(zip|json|html?)$/i.test(name)) throw new ParseError('지원하지 않는 파일 형식이에요.', 'Takeout zip 파일이나 watch-history.json·watch-history.html 파일을 올려 주세요.');
    if (file.size === 0) throw new ParseError('빈 파일이에요.', 'Takeout에서 다시 내보낸 파일을 올려 주세요.');
    let parsed; let innerName = null;
    if (/\.zip$/i.test(name)) {
      box.innerHTML = '<div class="card"><p>zip 안에서 시청기록 파일을 찾는 중이에요…</p></div>';
      const z = await parseTakeoutZip(file);
      parsed = z.parsed; innerName = z.innerName;
    } else {
      const text = await file.text();
      await frame();
      parsed = detectAndParse(text, name);
    }
    const prep = prepareRecords(parsed.records);
    if (!prep.records.length) throw new ParseError('광고와 중복을 빼고 나니 분석할 기록이 남지 않았어요.', '다른 기간의 시청기록 파일인지 확인해 주세요.');
    state.upload = { fileName: name, innerName, isSample: false, parsed, prepared: prep, range: dataRange(prep.records) };
    state.custom = { start: '', end: '' };
    state.periodId = DEFAULT_PERIOD;
  } catch (e) {
    state.upload = null;
    state.uploadError = e instanceof ParseError ? { message: e.message, hint: e.hint } : { message: '파일을 처리하는 중에 문제가 생겼어요.', hint: String(e.message || e) };
    if (!(e instanceof ParseError)) console.error(e);
  }
  renderUploadStatus();
  // 확인 결과(초록 체크)가 화면 밖에 있지 않도록 위치를 맞춘다.
  const status = document.getElementById('uploadStatus');
  if (status && status.firstElementChild) {
    const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    status.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
  }
}

// 파일 확인이 끝나면 큰 업로드 칸을 작게 줄여서, 아래 결과가 먼저 눈에 들어오게 한다.
function setDropDone(done) {
  const drop = document.getElementById('drop');
  if (!drop) return;
  drop.classList.toggle('compact', done);
  const big = drop.querySelector('.big');
  if (big) big.textContent = done ? '다른 파일로 바꾸기' : '파일을 여기로 끌어다 놓거나 눌러서 선택해 주세요';
}

function renderUploadStatus() {
  const box = document.getElementById('uploadStatus');
  if (!box) return;
  if (state.uploadError) {
    setDropDone(false);
    box.innerHTML = `<div class="notice warn" role="alert"><strong>${esc(state.uploadError.message)}</strong><br>${esc(state.uploadError.hint)}</div>`;
    return;
  }
  const u = state.upload;
  if (!u || u.isSample) { setDropDone(false); box.innerHTML = ''; return; }
  setDropDone(true);
  const { parsed, prepared, range } = u;
  const noChannel = prepared.records.filter((r) => !r.channel).length;
  const info = parsed.info;
  box.innerHTML = `
  <div class="notice ok" role="status">
    <span class="ok-mark" aria-hidden="true">✓</span>
    <div><strong>파일이 확인되었어요</strong><br><span class="small">${esc(u.fileName)} · 분석 가능한 기록 ${n0(prepared.records.length)}건</span></div>
  </div>
  <section class="card stack" aria-live="polite">
    <h2>파일 확인 결과 <span class="pill accent">${parsed.format.toUpperCase()}</span></h2>
    <p class="small muted">${esc(u.fileName)}${u.innerName ? ` → zip 안의 <code>${esc(u.innerName)}</code>를 찾아 읽었어요` : ''}</p>
    <ul class="checklist">
      <li><span class="ok"></span><span>파일 형식을 읽었어요 (${parsed.format === 'json' ? 'JSON' : 'HTML'})</span><span class="num">${n0(info.rawCount)}개 항목</span></li>
      <li><span class="ok"></span><span>필수 정보(시청 시각)를 읽은 시청기록</span><span class="num">${n0(parsed.records.length)}건</span></li>
      <li><span class="info"></span><span>광고로 표시된 기록 · 분석에서 제외</span><span class="num">${n0(prepared.ads)}건</span></li>
      <li><span class="${prepared.duplicates ? 'bad' : 'info'}"></span><span>같은 시각·같은 영상의 중복 기록 · 제외</span><span class="num">${n0(prepared.duplicates)}건</span></li>
      ${info.skippedNonWatch ? `<li><span class="info"></span><span>검색 등 시청이 아닌 항목 · 제외</span><span class="num">${n0(info.skippedNonWatch)}건</span></li>` : ''}
      ${info.missingTime ? `<li><span class="bad"></span><span>날짜를 읽지 못한 항목 · 제외</span><span class="num">${n0(info.missingTime)}건</span></li>` : ''}
      ${info.unknownTz ? `<li><span class="bad"></span><span>시간대를 알 수 없어 UTC로 처리한 항목</span><span class="num">${n0(info.unknownTz)}건</span></li>` : ''}
      <li><span class="info"></span><span>채널 정보가 없는 기록(삭제·비공개 영상 등) · 분야는 ‘기타’, 집중도 계산에서는 제외</span><span class="num">${n0(noChannel)}건</span></li>
      <li><span class="ok"></span><span>분석 가능한 기록 · ${ymd(range.min)} ~ ${ymd(range.max)}</span><span class="num"><b>${n0(prepared.records.length)}건</b></span></li>
    </ul>
  </section>
  <section class="card stack">
    <h2>분석 기간</h2>
    <p>전체 기간으로 분석해요. 기간은 결과 화면에서 바꿀 수 있어요.</p>
    <p id="periodCount" class="small"></p>
    <div class="btn-row"><button class="btn primary" id="analyzeBtn" type="button">분석 시작</button></div>
  </section>`;
  state.periodId = DEFAULT_PERIOD; // 업로드 화면은 항상 전체 기간으로 시작해요
  const update = () => {
    const p = currentPeriod();
    const el = document.getElementById('periodCount');
    const btn = document.getElementById('analyzeBtn');
    const cnt = filterByPeriod(u.prepared.records, p).length;
    const enough = hasEnoughSample(cnt);
    el.innerHTML = enough
      ? `전체 기간(${ymd(p.start)} ~ ${ymd(p.end)})의 시청기록 <b class="num">${n0(cnt)}건</b>을 분석해요.`
      : `<span class="notice warn" style="display:block"><strong>분석할 기록이 부족해요.</strong> 전체 기간(${ymd(p.start)} ~ ${ymd(p.end)})의 시청기록이 ${n0(cnt)}건이에요. 결과의 신뢰도를 위해 최소 ${n0(MIN_SAMPLE)}건이 필요해요. 시청기록이 더 많은 파일로 다시 시도해 주세요.</span>`;
    btn.disabled = !enough || !!state.dbError;
  };
  update();
  document.getElementById('analyzeBtn').addEventListener('click', () => { state.periodId = DEFAULT_PERIOD; state.result = null; state.savedId = null; go('analyzing'); });
}

// ======================================================
// 4. 분석 진행
// ======================================================
async function viewAnalyzing() {
  if (!state.upload) { go('upload'); return; }
  if (state.dbError) { go('upload'); return; }
  const steps = [
    ['period', '분석 기간 적용'],
    ['db', '채널 유형 DB 불러오기'],
    ['classify', '채널별 콘텐츠 유형 분류'],
    ['concentration', '채널 집중도 점수 계산'],
    ['compare', '내 예상과 비교'],
  ];
  app.innerHTML = `
  ${sampleBanner()}
  <header class="stack">
    <p class="eyebrow">3단계 · 분석 중</p>
    <h1 class="page-title">시청기록을 분석하고 있어요</h1>
    <p class="lead">모든 계산은 이 브라우저 안에서 이루어져요.</p>
  </header>
  <section class="card"><ol class="progress-list">${steps.map(([id, l]) => `<li id="st-${id}"><span class="st" aria-hidden="true"></span><span>${l}</span><span class="small muted num" data-v></span></li>`).join('')}</ol></section>
  <div class="btn-row" id="doneRow" hidden><a class="btn primary" href="#result" id="toResult">결과 보기</a></div>`;
  const set = (id, cls, v) => { const li = document.getElementById(`st-${id}`); if (!li) return; li.className = cls; if (v != null) li.querySelector('[data-v]').textContent = v; };

  const period = currentPeriod();
  set('period', 'run'); await frame();
  if (!period) { set('period', 'fail', '기간 오류'); return; }
  const inPeriod = filterByPeriod(state.upload.prepared.records, period);
  set('period', inPeriod.length ? 'done' : 'fail', `${period.label} · ${n0(inPeriod.length)}건`);
  // 결과 화면에서 고른 기간 때문에 실패했다면 전체 기간으로 다시 분석할 수 있게 하고, 아니라면 다른 파일을 올리게 한다.
  const failActions = state.periodId !== DEFAULT_PERIOD
    ? '<button class="btn" id="retryAll" type="button">전체 기간으로 다시 분석</button><a class="btn" href="#home">메인으로</a>'
    : '<a class="btn" href="#upload">다른 파일 올리기</a><a class="btn" href="#home">메인으로</a>';
  const bindRetry = () => {
    const b = document.getElementById('retryAll');
    if (b) b.addEventListener('click', () => { state.periodId = DEFAULT_PERIOD; state.result = null; go('analyzing'); });
  };
  if (!inPeriod.length) { app.insertAdjacentHTML('beforeend', `<div class="notice warn" role="alert"><strong>선택한 기간에 시청기록이 없어요.</strong><div class="btn-row" style="margin-top:10px">${failActions}</div></div>`); bindRetry(); return; }
  if (!state.upload.isSample && !hasEnoughSample(inPeriod.length)) {
    set('period', 'fail', `${period.label} · ${n0(inPeriod.length)}건`);
    app.insertAdjacentHTML('beforeend', `<div class="notice warn" role="alert"><strong>분석할 기록이 부족해요.</strong> ${period.id === 'all' ? '전체 기간' : '선택한 기간'}의 시청기록이 ${n0(inPeriod.length)}건이에요. 결과의 신뢰도를 위해 최소 ${n0(MIN_SAMPLE)}건이 필요해요.<div class="btn-row" style="margin-top:10px">${failActions}</div></div>`);
    bindRetry();
    return;
  }

  set('db', 'run'); await frame();
  set('db', 'done', `등록 채널 ${n0(state.index.size)}개`);

  set('classify', 'run'); await frame();
  const result = analyze(state.upload.prepared.records, period, state.index, activePrediction());
  set('classify', 'done', `분류 ${n0(result.types.classifiedCount)}건 · 기타 ${n0(result.types.unclassifiedCount)}건`);

  set('concentration', 'run'); await frame();
  set('concentration', 'done', `채널 ${n0(result.concentration.channelCount)}개 · 집중도 점수 ${n0(Math.round(result.concentration.hhi))}`);

  set('compare', 'run'); await frame();
  const cmp = result.comparison;
  set('compare', 'done', cmp.status === 'no-prediction' ? '예상 없음' : cmp.status === 'no-actual' ? '분류된 기록 없음' : cmp.status === 'match' ? '일치' : '다름');

  state.result = result;
  state.savedId = null;
  const row = document.getElementById('doneRow');
  if (row) { row.hidden = false; document.getElementById('toResult').focus(); }
}

// ======================================================
// 5. 결과 대시보드
// ======================================================
function emptyResult() {
  app.innerHTML = `
  <section class="card empty">
    <h1 class="page-title" style="font-size:28px">아직 분석한 결과가 없어요</h1>
    <p class="muted">시청기록 파일을 올리면 이곳에 결과가 표시돼요. 새로고침하면 결과는 사라지고, 저장한 결과는 ‘이전 결과’에서 볼 수 있어요.</p>
    <div class="btn-row" style="justify-content:center">
      <a class="btn primary" href="#upload">내 유튜브 기록 가져오기</a>
      <a class="btn" href="#history">이전 결과 보기</a>
    </div>
  </section>`;
}

function comparisonCard(cmp, pred) {
  const mine = pred && pred.primary
    ? `<div class="t">${typeLabel(pred.primary)}</div>${pred.secondary && pred.secondary.length ? `<div class="small">자주 본다고 생각한 유형: ${pred.secondary.map(typeLabel).join(', ')}</div>` : ''}<div class="small muted">분석 전에 내가 고른 자기 인식이에요.</div>`
    : `<div class="small">아직 예상을 고르지 않았어요.</div><a class="btn small" href="#predict">예상 고르기</a>`;
  const r = state.result.types.representative;
  const real = r
    ? `<div class="t">${r.label}</div><div class="small">전체 시청기록의 <b class="num">${p1(r.pct)}%</b> (${n0(r.count)}건)</div><div class="small muted">업로드한 시청기록에서 계산한 값이에요.</div>`
    : '<div class="small">분류된 기록이 없어 가장 많이 본 분야를 정할 수 없어요.</div>';
  let msg = '';
  if (cmp.status === 'match' || cmp.status === 'mismatch') {
    msg = `<p class="vs-msg">${esc(cmp.message)}</p>`;
    const rows = [
      `<li>내가 가장 많이 본다고 생각한 <b>${cmp.primary.label}</b>은 실제로 <b class="num">${p1(cmp.primary.pct)}%</b> (${n0(cmp.primary.count)}건)${cmp.primary.count ? `, 8개 유형 중 ${cmp.primary.rank}위` : ''}였어요.</li>`,
      ...cmp.secondary.map((s) => `<li>자주 본다고 생각한 <b>${s.label}</b>은 <b class="num">${p1(s.pct)}%</b>${s.count ? ` · ${s.rank}위${s.inTop3 ? ' (상위 3위 안)' : ''}` : ''}였어요.</li>`),
    ];
    if (cmp.tie) rows.push('<li>가장 높은 비중을 차지한 유형이 여러 개라 공동 1위로 판단했어요.</li>');
    msg += `<ul class="small" style="margin:0;padding-left:18px;display:grid;gap:2px">${rows.join('')}</ul>`;
  } else if (cmp.status === 'no-actual') {
    msg = '<p class="small muted">가장 많이 본 분야가 없어 비교 문구를 보여드리지 않아요.</p>';
  } else {
    msg = '<p class="small muted">예상을 고르면 실제 결과와 나란히 비교해 드려요.</p>';
  }
  return `
  <section class="card stack">
    <h2>내가 생각하는 나 vs 실제 시청기록 속 나</h2>
    <div class="vs">
      <div class="vs-side mine"><span class="tag">A · 내가 생각하는 나 (예상)</span>${mine}</div>
      <div class="vs-side real"><span class="tag">B · 실제 시청기록 속 나 (측정)</span>${real}</div>
    </div>
    <div class="stack" style="gap:8px"><span class="small muted" style="font-weight:700">C · 예상과 실제의 차이</span>${msg}</div>
    ${cmp.status === 'mismatch' ? '<p class="small muted">기억에 남는 시청과 실제 기록은 다를 수 있어요.</p>' : ''}
  </section>`;
}

// 결과 화면: 가장 많이 본 채널 5개 (작은 목록)
function topChannelsCard(top5, c) {
  if (!top5.length) return '';
  const max = Math.max(...top5.map((x) => x.count));
  return `<div class="card stack top-mini">
      <h2>가장 많이 본 채널 5개</h2>
      <ol class="top-list">${top5.map((x, i) => {
        const ty = TYPE_BY_ID[x.type] || UNCLASSIFIED;
        return `<li>
          <span class="rank num">${i + 1}</span>
          <span class="top-name"><b>${esc(x.name)}</b><span class="top-type">${dot(ty.color)}${typeLabel(x.type)}</span></span>
          <span class="top-cnt num">${n0(x.count)}건 · ${p1(x.pct)}%</span>
          <span class="bar"><i style="width:${(x.count / max) * 100}%;background:${ty.color}"></i></span>
        </li>`;
      }).join('')}</ol>
      <p class="small muted">채널 정보가 있는 ${n0(c.withChannel)}건 기준이에요.</p>
    </div>`;
}

// 결과 화면: 채널 집중도를 쉬운 말로 (계산식은 상세 분석에)
const EASY_LEVEL = {
  low: '여러 채널을 고르게 봐요',
  mid: '몇몇 채널을 자주 봐요',
  high: '일부 채널에 많이 몰려 있어요',
  veryhigh: '거의 몇 채널만 봐요',
};
function easyConcentrationCard(c, t, r) {
  const level = c.level ? (EASY_LEVEL[c.level.tone] || c.level.label) : '계산할 수 없어요';
  return `<section class="card stack">
    <h2>내 시청은 얼마나 한곳에 모여 있을까?</h2>
    <div class="easy-stats">
      <div class="easy-stat">
        <span class="easy-label">채널 집중도 ${HHI_LEVELS.provisional ? '<span class="pill warn" title="' + esc(HHI_LEVELS.note) + '">임시 기준</span>' : ''}</span>
        <span class="easy-value">${level}</span>
        <span class="small muted">채널 집중도 점수 <b class="num">${n0(Math.round(c.hhi))}</b>점 (최대 10,000점). 0에 가까울수록 여러 채널을 골고루 봤다는 뜻이에요. 채널 정보가 있는 ${n0(c.withChannel)}건 기준이에요.</span>
        ${effectiveChannels(c.hhi) ? `<span class="small">쉽게 말해, 비슷한 비중으로 나눠 보는 채널이 약 <b class="num">${n0(effectiveChannels(c.hhi))}개</b>인 셈이에요.</span>` : ''}
      </div>
      <div class="easy-stat">
        <span class="easy-label">상위 3개 채널 시청 비중</span>
        <span class="easy-value"><b class="num">${p1(c.cr3)}%</b></span>
        <span class="small muted">가장 많이 본 3개 채널이 채널 정보가 있는 ${n0(c.withChannel)}건의 ${p1(c.cr3)}%를 차지해요.</span>
        <span class="small muted">${c.cr3Channels.map((x) => esc(x.name)).join(', ') || '채널 정보 없음'}</span>
      </div>
    </div>
    <p class="small muted">이 숫자는 몇몇 채널에 얼마나 몰려 있는지만 보여줘요. 계산 방법(채널 집중도 점수·상위 3개 채널 시청 비중)은 <a href="#detail">상세 분석</a>에서 볼 수 있어요.</p>
  </section>`;
}

// 결과 화면: 언제 많이 보나요? (시간대·요일별 시청기록 건수)
function timeCard(tp) {
  if (!tp) return '';
  const bars = (arr, labelOf, showLabel, peak) => {
    const max = Math.max(...arr, 1);
    return arr.map((v, i) => `<div class="tp-col${i === peak ? ' peak' : ''}" title="${esc(labelOf(i))} · ${n0(v)}건"><span class="tp-bar" style="height:${Math.max(2, Math.round((v / max) * 100))}%"></span><span class="tp-lab">${showLabel(i) ? labelOf(i) : ''}</span></div>`).join('');
  };
  return `
  <section class="card stack">
    <h2>언제 많이 보나요?</h2>
    <p class="sub">같은 시청기록 ${n0(tp.total)}건을 시간대와 요일로 나눠 봤어요.</p>
    <ul class="small" style="margin:0;padding-left:18px;display:grid;gap:2px">
      <li>가장 많이 본 시간대는 <b>${hourRangeText(tp.peakHour)}</b>예요. <span class="num">${n0(tp.peakHourCount)}건 · ${p1(tp.peakHourPct)}%</span></li>
      <li>요일로는 <b>${WEEKDAY_LABELS[tp.peakWeekday]}요일</b>에 가장 많이 봤어요. <span class="num">${n0(tp.peakWeekdayCount)}건 · ${p1(tp.peakWeekdayPct)}%</span></li>
    </ul>
    <div class="stack" style="gap:6px">
      <span class="small muted" style="font-weight:700">시간대별</span>
      <div class="tp-chart tp-hours" role="img" aria-label="시간대별 시청기록 건수 그래프. 가장 많은 시간대는 ${esc(hourRangeText(tp.peakHour))}예요.">${bars(tp.hours, (i) => `${i}시`, (i) => i % 6 === 0, tp.peakHour)}</div>
    </div>
    <div class="stack" style="gap:6px">
      <span class="small muted" style="font-weight:700">요일별</span>
      <div class="tp-chart tp-days" role="img" aria-label="요일별 시청기록 건수 그래프. 가장 많은 요일은 ${WEEKDAY_LABELS[tp.peakWeekday]}요일이에요.">${bars(tp.weekdays, (i) => WEEKDAY_LABELS[i], () => true, tp.peakWeekday)}</div>
    </div>
    <p class="small muted">시각은 지금 쓰는 기기의 시간대 기준이에요. 몇 분 봤는지가 아니라, 시청기록이 남은 시각을 건수로 센 거예요.</p>
  </section>`;
}

// 공유 이미지에 들어갈 핵심 값만 골라낸다 (채널 이름·영상 제목 제외)
function shareCardData(r, sorted, pred) {
  const t = r.types; const c = r.concentration; const rep = t.representative;
  const nonzero = sorted.filter((x) => x.count > 0);
  const cls = nonzero.filter((x) => x.id !== UNCLASSIFIED.id);
  const unc = nonzero.find((x) => x.id === UNCLASSIFIED.id);
  const rows = [...cls.slice(0, unc ? 4 : 5), ...(unc ? [unc] : [])]
    .map((x, i) => ({ label: x.label, color: x.color, pct: x.pct, pctText: p1(x.pct), countText: n0(x.count), top: i === 0 && x.id !== UNCLASSIFIED.id }));
  const cmp = r.comparison;
  const I = (w) => (hasBatchim(w) ? '이' : '가');
  const EUL = (w) => (hasBatchim(w) ? '을' : '를');
  let vsChips = []; let vsLines = ['예상 없이 분석했어요'];
  if (cmp.status === 'match') {
    const lb = cmp.actual.label;
    vsChips = [`예상 1위 ${lb}`, `실제 1위 ${lb}`];
    vsLines = [`${lb}${EUL(lb)} 가장 많이 볼 줄 알았고,`, '실제로도 정확히 맞혔어요!'];
  } else if (cmp.status === 'mismatch') {
    const pl = cmp.primary.label; const al = cmp.actual.label;
    vsChips = [`예상 1위 ${pl}`, `실제 1위 ${al}`];
    vsLines = [`${pl}${EUL(pl)} 가장 많이 볼 줄 알았지만,`, `실제로는 ${al}${I(al)} 가장 많이 시청했어요.`];
  } else if (cmp.status === 'no-actual') {
    vsLines = ['분류된 기록이 없어 비교하지 못했어요'];
  }
  const lvl = c.level ? c.level.tone : null;
  const levelChips = c.level ? [`상위 3개 채널 ${p1(c.cr3)}%`, `집중도 ${n0(Math.round(c.hhi))}점`] : [];
  const LEVEL_LINE = {
    low: '상위 3개 채널의 시청 비중이 낮아, 전체 시청이 특정 채널에 크게 집중되지는 않았어요.',
    mid: '몇몇 채널을 자주 보는 편이에요. 상위 3개 채널이 꽤 큰 비중을 차지해요.',
    high: '일부 채널에 시청이 많이 몰려 있어요. 상위 3개 채널의 비중이 높아요.',
    veryhigh: '거의 몇 개 채널만 보고 있어요. 상위 3개 채널에 시청이 크게 몰려 있어요.',
  };
  const levelLines = [lvl ? (LEVEL_LINE[lvl] || EASY_LEVEL[lvl]) : '채널 정보가 없어 집중도를 계산하지 못했어요'];
  return {
    persona: rep ? rep.persona : UNCLASSIFIED.persona,
    color: rep ? TYPE_BY_ID[rep.id].color : '#7c8594',
    imgSrc: rep ? (CHARACTER_DATA[rep.id] || CHARACTER_IMG[rep.id]) : null,
    pctText: rep ? `${p1(rep.pct)}%` : '',
    shareText: rep ? `${rep.label} 콘텐츠 · ${n0(rep.count)}건으로 가장 많아요` : '채널 정보가 아직 없어 분야를 정하지 못한 기록이에요.',
    rows,
    totalText: n0(r.total),
    periodText: `${ymd(r.period.start)} ~ ${ymd(r.period.end)}`,
    vsChips, vsLines, levelChips, levelLines,
    isSample: !!(state.upload && state.upload.isSample),
  };
}

function headlineHtml(h) {
  if (!h) return '';
  // 아래 대표 유형 카드·유형별 비중과 겹치는 요약 문장(h.sub)은 그리지 않는다. 문장 계산(buildHeadline)은 그대로 둔다.
  return h.main ? `<p class="lead"><b>${esc(h.main)}</b></p>` : '';
}

function viewResult() {
  const r = state.result;
  if (!r) { emptyResult(); return; }
  if (r.empty) {
    app.innerHTML = `<section class="card empty"><h1 class="page-title" style="font-size:26px">이 기간에는 시청기록이 없어요</h1><p class="muted">전체 기간으로 다시 분석해 주세요.</p><a class="btn primary" href="#upload">다시 분석하기</a></section>`;
    return;
  }
  const t = r.types; const c = r.concentration; const rep = t.representative;
  const pred = activePrediction();
  const headline = buildHeadline(r.comparison, t);
  const sorted = [...t.rows].sort((a, b) => (a.id === UNCLASSIFIED.id) - (b.id === UNCLASSIFIED.id) || b.count - a.count);
  const hist = storage.getHistory().filter((e) => e.id !== state.savedId);
  const prevEntry = hist[0];
  const shown = sorted.filter((x) => x.count > 0);
  const zeroCount = sorted.filter((x) => x.count === 0 && x.id !== UNCLASSIFIED.id).length;
  const sumPct = t.rows.reduce((s, x) => s + x.pct, 0);

  app.innerHTML = `
  ${sampleBanner()}
  <header class="stack">
    <p class="eyebrow">나의 시청 기록 돌아보기 · ${esc(state.upload.isSample ? '예시 데이터' : state.upload.fileName)}</p>
    <h1 class="page-title">실제 시청기록 속 나</h1>
    <p class="lead">${ymd(r.period.start)} ~ ${ymd(r.period.end)} 동안의 시청기록 <b class="num">${n0(r.total)}건</b>을 채널 기준으로 분류했어요.</p>
    ${headlineHtml(headline)}
  </header>

  ${t.lowClassification ? `<p class="notice warn">시청기록의 <b>${p1(t.unclassifiedPct)}%</b>가 아직 채널 DB에 없는 채널이라 ‘기타’로 남았어요. 분석에 한계가 있어요. 가장 많이 본 분야는 분류된 기록만으로 정했기 때문에 실제와 차이가 클 수 있어요. 분류하지 못한 채널 목록은 <a href="#detail">상세 분석</a>에서 볼 수 있어요.</p>` : ''}

  <section class="grid-2 result-top">
    <div class="result-col">
    ${rep ? `<div class="persona-card" style="--tc:${TYPE_BY_ID[rep.id].color}">
        <div class="persona-head">
          <div class="persona-text">
            <span class="kicker">내가 가장 많이 보는 분야</span>
            <span class="persona">${rep.persona}</span>
            <p class="persona-desc">${PERSONA_DESC[rep.id] || ''} ${PERSONA_COMMON}</p>
          </div>
          ${CHARACTER_IMG[rep.id] ? `<img class="persona-char" src="${CHARACTER_IMG[rep.id]}" alt="${rep.persona} 캐릭터" width="360" height="360">` : ''}
        </div>
        <div class="share"><b>${p1(rep.pct)}%</b><span>${rep.label} 콘텐츠 · ${n0(rep.count)}건으로 가장 많아요</span></div>
        ${t.tiedTopIds.length > 1 ? `<p class="small">같은 건수로 공동 1위: ${t.tiedTopIds.map(typeLabel).join(', ')}</p>` : ''}
        <p class="fine">유형 이름은 재미를 위한 표현이에요. 성격이나 정체성을 판정하지 않아요.</p>
      </div>`
      : `<div class="persona-card" style="--tc:#7c8594">
        <div class="persona-text">
          <span class="kicker">내가 가장 많이 보는 분야</span>
          <span class="persona">${UNCLASSIFIED.persona}</span>
        </div>
        <p class="persona-desc">${PERSONA_DESC.unclassified}</p>
        <p class="fine">유형 이름은 재미를 위한 표현이에요. 성격이나 정체성을 판정하지 않아요.</p>
      </div>`}
    ${topChannelsCard(r.top5, c)}
    </div>
    <div class="label-col">
    <div class="label-card" aria-label="콘텐츠 유형별 비중">
      ${state.upload.isSample ? '<div class="example-tag">예시 데이터</div>' : ''}
      <div class="label-title">내가 보는 콘텐츠 구성</div>
      <div class="label-meta"><span>전체 <b class="num">${n0(r.total)}</b>건 기준</span><span>${esc(r.period.label)}</span></div>
      <div class="label-head"><span>콘텐츠 유형</span><span>건수 · 비중</span></div>
      ${shown.map((x) => `<div class="label-row ${rep && t.tiedTopIds.includes(x.id) ? 'top' : ''}">${dot(x.color)}<span class="name">${x.label}</span><span class="cnt num">${n0(x.count)}건</span><span class="pct num">${p1(x.pct)}%</span><span class="bar"><i style="width:${x.pct}%;background:${x.color}"></i></span></div>`).join('')}
      <div class="label-foot">비중 = 유형별 건수 ÷ 전체 ${n0(r.total)}건 × 100 · 합계 ${p1(sumPct)}% (표시값은 반올림)${zeroCount ? `<br>본 기록이 없는 유형 ${zeroCount}개` : ''}</div>
    </div>
    <img class="label-card-art" src="asset/images/characters-group.webp" alt="" width="1000" height="288" loading="lazy" decoding="async">
    </div>
  </section>

  ${comparisonCard(r.comparison, pred)}

  <section class="card stack">
    <h2>새로운 콘텐츠 유형 탐색</h2>
    ${r.suggestion ? `<p>${esc(r.suggestion.message)}</p>
      <ul class="explore-list">${r.suggestion.types.map((x) => {
        const url = youtubeSearchUrl(x.id);
        return `<li class="explore-item">
          <div class="explore-info">
            <span class="explore-name">${dot(x.color)} ${x.label} · ${TYPE_BY_ID[x.id].persona}</span>
            <span class="explore-meta">내 시청 비중 <b class="num">${p1(x.pct)}%</b> · 검색어 “${esc(exploreQuery(x.id))}”</span>
          </div>
          ${url ? `<a class="btn explore-btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer" data-explore="${x.id}" aria-label="유튜브에서 ${x.label} 탐색하기 (새 탭에서 열림)">유튜브에서 탐색하기<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"/><path d="M8 7h9v9"/></svg></a>` : ''}
        </li>`;
      }).join('')}</ul>
      <p class="small muted">버튼을 누르면 새 탭에서 유튜브 검색 결과가 열려요.</p>`
      : '<p class="muted">분류된 기록이 부족해 제안할 유형이 없어요.</p>'}
  </section>

  ${easyConcentrationCard(c, t, r)}

  <section class="grid-2">
    <div class="card stack">
      <h2>내가 자주 보는 콘텐츠는?</h2>
      <p class="sub">그래프 위에 마우스를 올리거나 눌러 정확한 건수와 비중을 확인해 보세요.</p>
      <div class="chart-box"><canvas id="typeChart" aria-label="콘텐츠 유형별 비중 도넛 차트" role="img"></canvas></div>
    </div>
    <div class="card stack">
      <h2>분석 기간과 기록</h2>
      <dl class="kv">
        <dt>분석 기간</dt><dd>${esc(r.period.label)} · ${ymd(r.period.start)} ~ ${ymd(r.period.end)}</dd>
        <dt>실제 기록 범위</dt><dd>${ymd(r.actualRange.min)} ~ ${ymd(r.actualRange.max)}</dd>
        <dt>총 시청기록</dt><dd class="num">${n0(r.total)}건</dd>
        <dt>채널 수</dt><dd class="num">${n0(c.channelCount)}개</dd>
        <dt>제외한 기록</dt><dd>광고 ${n0(state.upload.prepared.ads)}건 · 중복 ${n0(state.upload.prepared.duplicates)}건 (파일 전체 기준)</dd>
      </dl>
      ${periodControls('res')}
      <div class="btn-row"><button class="btn small" id="reanalyze" type="button">이 기간으로 다시 분석</button></div>
    </div>
  </section>

  ${timeCard(timePattern(filterByPeriod(state.upload.prepared.records, r.period)))}

  <section class="card stack">
    <h2>이 결과를 읽는 방법</h2>
    <ul class="small" style="margin:0;padding-left:18px;display:grid;gap:4px">
      <li>모든 비중은 <b>시청기록 건수</b> 기준이에요. Takeout 파일에는 시청 시간이 없어서, 1분짜리 영상과 1시간짜리 영상을 같은 1건으로 세요.</li>
      <li>콘텐츠 유형은 영상 제목이 아니라 <b>채널</b>로 정해요. 채널 DB에 등록된 채널만 분류되고, 나머지는 ‘기타’로 남아요.</li>
      <li>같은 영상을 다시 보면 각각 1건으로 세요. 같은 시각에 같은 영상이 두 번 기록된 경우만 중복으로 보고 뺐어요.</li>
    </ul>
  </section>

  ${prevEntry && !state.upload.isSample ? quickCompare(prevEntry) : ''}

  <div class="btn-row">
    <button class="btn primary" id="saveBtn" type="button">${state.savedId ? '결과 이미지 다시 저장하기' : '이 결과 저장하기'}</button>
    <a class="btn" href="#detail">상세 분석 · 계산 근거</a>
    <a class="btn" href="#history">이전 결과와 비교</a>
  </div>
  <p class="small muted">누르면 가장 많이 보는 분야와 시청 구성을 담은 공유용 이미지(JPG)가 내 기기에 저장돼요. 채널 이름과 영상 제목은 이미지에 넣지 않아요. ${state.upload.isSample ? '예시 데이터 결과는 이미지에 ‘예시 데이터’로 표시되고, 이전 결과 목록에는 남지 않아요.' : '유형별 비중, 채널 집중도 점수, 상위 3개 채널 시청 비중, 분석 기간, 내 예상은 이 브라우저의 ‘이전 결과’에도 남아요.'}</p>`;

  charts.typeDonut(document.getElementById('typeChart'), sorted);
  bindPeriod('res', () => {});
  document.getElementById('reanalyze').addEventListener('click', () => {
    const p = currentPeriod();
    if (!p) { toast('시작일이 종료일보다 늦어요.'); return; }
    state.result = null; go('analyzing');
  });
  const save = document.getElementById('saveBtn');
  save.addEventListener('click', async () => {
    save.disabled = true;
    const label = save.textContent;
    save.textContent = '이미지 만드는 중…';
    let imageOk = false;
    try {
      const blob = await makeShareCard(shareCardData(r, sorted, activePrediction()));
      const d = new Date();
      downloadBlob(blob, `review-결과-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.jpg`);
      imageOk = true;
    } catch (e) {
      console.error(e);
    }
    let historyMsg = '';
    if (!state.upload.isSample && !state.savedId) {
      const entry = toHistoryEntry(r, activePrediction());
      if (storage.addHistory(entry)) { state.savedId = entry.id; historyMsg = ' 이전 결과에도 기록했어요.'; }
    }
    toast(imageOk ? '결과 이미지를 저장했어요.' + historyMsg : '이미지를 만들지 못했어요.' + historyMsg);
    if (historyMsg) render();
    else { save.disabled = false; save.textContent = label; }
  });
}

function signed(n, digits = 1, suffix = '') {
  const v = Number(n);
  const s = v.toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  if (Math.abs(v) < Math.pow(10, -digits) / 2) return `<span class="muted">변화 없음</span>`;
  return v > 0 ? `<span class="diff-up">+${s}${suffix}</span>` : `<span class="diff-down">${s}${suffix}</span>`;
}

function quickCompare(prev) {
  const curr = toHistoryEntry(state.result, activePrediction());
  const cmp = compareEntries(prev, curr);
  return `
  <section class="card stack">
    <h2>지난 저장 결과와 비교 <span class="pill">${ymd(prev.savedAt)} 저장</span></h2>
    <dl class="kv">
      <dt>가장 많이 본 분야</dt><dd>${prev.representative ? typeLabel(prev.representative) : '없음'} → ${curr.representative ? typeLabel(curr.representative) : '없음'}${cmp.representativeChanged ? ' <span class="pill accent">바뀜</span>' : ''}</dd>
      <dt>채널 집중도 점수</dt><dd><span class="num">${n0(Math.round(prev.hhi))} → ${n0(Math.round(curr.hhi))}</span> (${signed(cmp.hhi.diff, 0)})</dd>
      <dt>상위 3개 채널 시청 비중</dt><dd><span class="num">${p1(prev.cr3)}% → ${p1(curr.cr3)}%</span> (${signed(cmp.cr3.diff, 1, '%p')})</dd>
      ${cmp.biggest ? `<dt>가장 크게 변한 유형</dt><dd>${cmp.biggest.label} ${signed(cmp.biggest.diff, 1, '%p')}</dd>` : ''}
    </dl>
    <p class="small muted">분석 기간이 다르면 직접 비교하기 어려울 수 있어요. 지난 결과: ${esc(prev.period.label)} · ${ymd(prev.period.start)} ~ ${ymd(prev.period.end)}</p>
  </section>`;
}

// ======================================================
// 6. 상세 분석
// ======================================================
function viewDetail() {
  const r = state.result;
  if (!r || r.empty) { emptyResult(); return; }
  const t = r.types; const c = r.concentration;
  const terms = c.channels.slice(0, 5).map((x) => `${p1(x.pct)}²`);
  const restSum = c.channels.slice(5).reduce((s, x) => s + x.pct * x.pct, 0);
  const ms = t.matchStats;
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const csv = ['channel_name,channel_id,watch_count,sample_titles,type', ...r.unclassifiedChannels.map((x) => `${q(x.name)},${x.channelId || ''},${x.count},${q((x.titles || []).join(' | '))},`)].join('\n');
  app.innerHTML = `
  ${sampleBanner()}
  <header class="stack">
    <p class="eyebrow">상세 분석</p>
    <h1 class="page-title">계산 근거와 전체 데이터</h1>
    <p class="lead">결과 화면의 모든 숫자가 어떻게 나왔는지 확인할 수 있어요.</p>
    <div class="btn-row"><a class="btn small" href="#result">← 결과로 돌아가기</a></div>
  </header>

  <section class="card stack">
    <h2>콘텐츠 유형별 계산</h2>
    <div class="table-wrap"><table><thead><tr><th>유형</th><th class="r">건수</th><th class="r">계산</th><th class="r">비중</th></tr></thead><tbody>
      ${t.rows.map((x) => `<tr><td>${dot(x.color)} ${x.label}</td><td class="r">${n0(x.count)}</td><td class="r">${n0(x.count)} ÷ ${n0(r.total)} × 100</td><td class="r">${p1(x.pct)}%</td></tr>`).join('')}
      <tr><td><b>합계</b></td><td class="r"><b>${n0(t.rows.reduce((s, x) => s + x.count, 0))}</b></td><td class="r"></td><td class="r"><b>${p1(t.rows.reduce((s, x) => s + x.pct, 0))}%</b></td></tr>
    </tbody></table></div>
    <p class="small muted">분류 방법: 채널 ID 일치 ${n0(ms.id)}건 · 채널명 일치 ${n0(ms.name)}건 · 자동 생성 음원 채널(“- Topic”) ${n0(ms.pattern)}건 · DB에 없는 채널 ${n0(ms.none)}건 · 채널 정보 없음 ${n0(ms['no-channel'])}건${r.musicHeaderCount ? ` · 이 중 YouTube Music 앱 기록 ${n0(r.musicHeaderCount)}건 포함` : ''}</p>
  </section>

  <section class="grid-2">
    <div class="card stack">
      <h2>채널 집중도 점수(HHI) 계산</h2>
      <p class="small">채널 정보가 있는 ${n0(c.withChannel)}건 기준으로 각 채널의 비중 sᵢ(%)를 구해 제곱한 뒤 모두 더해요.</p>
      <div class="formula">HHI = Σ sᵢ² = ${terms.join(' + ')}${c.channels.length > 5 ? ` + (나머지 ${n0(c.channels.length - 5)}개 채널 ${p1(restSum)})` : ''} = <b>${p1(c.hhi)}</b></div>
      <p class="small muted">범위 0 ~ 10,000. 현재 단계: ${c.level ? c.level.label : '-'} (${HHI_LEVELS.provisional ? '임시 기준 · js/config.js에서 조정' : '확정 기준'})</p>
      <div class="table-wrap"><table><thead><tr><th>단계</th><th class="r">점수 상한</th></tr></thead><tbody>
        ${HHI_LEVELS.levels.map((l) => `<tr><td>${l.label}</td><td class="r">${l.max === Infinity ? '10,000' : n0(l.max)}</td></tr>`).join('')}
      </tbody></table></div>
    </div>
    <div class="card stack">
      <h2>상위 3개 채널 시청 비중(CR3) 계산</h2>
      <p class="small">시청기록이 가장 많은 3개 채널의 비중을 더해요.</p>
      <div class="formula">CR3 = ${c.cr3Channels.map((x) => p1(x.pct)).join(' + ')} = <b>${p1(c.cr3)}%</b></div>
      <ul class="small" style="margin:0;padding-left:18px">${c.cr3Channels.map((x) => `<li>${esc(x.name)}: ${n0(x.count)}건 ÷ ${n0(c.withChannel)}건</li>`).join('')}</ul>
    </div>
  </section>

  <section class="card stack">
    <h2>월별 시청기록 건수</h2>
    <div class="chart-box"><canvas id="monthChart" role="img" aria-label="월별 시청기록 막대 차트"></canvas></div>
    <p class="small muted">${r.monthly.map((m) => `${m.month}: ${n0(m.count)}건`).join(' · ')}</p>
  </section>

  <section class="card stack">
    <h2>전체 채널 목록 <span class="pill">${n0(c.channelCount)}개</span></h2>
    <div class="field" style="max-width:320px"><label for="chSearch">채널 이름으로 찾기</label><input id="chSearch" type="search" placeholder="예: 뉴스"></div>
    <div class="table-wrap"><table><thead><tr><th class="r">순위</th><th>채널</th><th>유형</th><th class="r">건수</th><th class="r">비중</th></tr></thead><tbody id="chBody"></tbody></table></div>
    <p class="small muted" id="chNote"></p>
  </section>

  <section class="card stack">
    <h2>기타로 남은 채널 <span class="pill">${n0(r.unclassifiedChannels.length)}개</span></h2>
<p class="small">팀에서 채널 DB(<code>data/channel-types.json</code>)를 채울 수 있도록 CSV로 정리했어요. 복사한 내용을 팀의 <b>분류하지 못한 채널 분류 도구</b>(<code>tools/classify.html</code>)에 붙여 넣으면 한 번에 분류하고 검수할 수 있어요. <code>sample_titles</code>에는 판단을 돕기 위해 그 채널에서 내가 본 영상 제목이 최대 3개 들어가요. 이 내용은 버튼을 눌러 복사할 때만 쓰이고, 사이트가 어디로 보내지 않아요.</p>
    <textarea class="copybox" id="csvBox" readonly aria-label="분류하지 못한 채널 CSV">${esc(csv)}</textarea>
    <div class="btn-row"><button class="btn small" id="copyCsv" type="button">CSV 복사</button></div>
  </section>`;

  charts.vBar(document.getElementById('monthChart'), r.monthly.map((m) => ({ name: m.month, count: m.count })));
  const body = document.getElementById('chBody');
  const note = document.getElementById('chNote');
  const draw = (q) => {
    const list = c.channels.map((x, i) => ({ ...x, rank: i + 1 })).filter((x) => !q || x.name.toLowerCase().includes(q.toLowerCase()));
    const shown = list.slice(0, 200);
    body.innerHTML = shown.map((x) => `<tr><td class="r">${x.rank}</td><td>${esc(x.name)}</td><td>${typeLabel(x.type)}</td><td class="r">${n0(x.count)}</td><td class="r">${p1(x.pct)}%</td></tr>`).join('') || '<tr><td colspan="5" class="muted">일치하는 채널이 없어요.</td></tr>';
    note.textContent = list.length > shown.length ? `${n0(list.length)}개 중 상위 200개만 표시했어요.` : '';
  };
  draw('');
  document.getElementById('chSearch').addEventListener('input', (e) => draw(e.target.value.trim()));
  document.getElementById('copyCsv').addEventListener('click', async () => {
    const box = document.getElementById('csvBox');
    try { await navigator.clipboard.writeText(box.value); toast('CSV를 복사했어요.'); }
    catch { box.focus(); box.select(); toast('자동 복사가 막혀 있어요. 선택된 내용을 직접 복사해 주세요.'); }
  });
}

// ======================================================
// 7. 이전 결과 및 비교
// ======================================================
function viewHistory() {
  const hist = storage.getHistory();
  const canStore = storage.available();
  const current = state.result && !state.result.empty && !state.upload.isSample && !state.savedId
    ? { ...toHistoryEntry(state.result, activePrediction()), id: '__current__', current: true }
    : null;
  const entries = current ? [current, ...hist] : hist;

  const item = (e, i) => `
    <div class="history-item">
      <input type="checkbox" id="sel-${esc(e.id)}" value="${esc(e.id)}" ${i < 2 ? 'checked' : ''} aria-label="비교에 사용">
      <label for="sel-${esc(e.id)}" style="min-width:0">
        <div><b>${e.current ? '지금 결과 (저장 안 함)' : ymd(e.savedAt) + ' 저장'}</b> · ${e.representative ? typeLabel(e.representative) : '가장 많이 본 분야 없음'}</div>
        <div class="meta">${esc(e.period.label)} ${ymd(e.period.start)} ~ ${ymd(e.period.end)} · ${n0(e.total)}건 · 집중도 점수 ${n0(Math.round(e.hhi))} · 상위 3개 비중 ${p1(e.cr3)}%${e.prediction ? ` · 예상: ${typeLabel(e.prediction.primary)}` : ''}</div>
      </label>
      ${e.current ? '' : `<span class="btn-row"><button class="btn small danger" type="button" data-del="${esc(e.id)}">삭제</button></span>`}
    </div>`;

  app.innerHTML = `
  <header class="stack">
    <p class="eyebrow">이전 분석 결과</p>
    <h1 class="page-title">지난 결과와 비교하기</h1>
    <p class="lead">저장한 결과를 두 개 골라 유형별 비중과 집중도가 어떻게 달라졌는지 볼 수 있어요.</p>
  </header>
  ${!canStore ? '<p class="notice warn">이 브라우저는 저장소 사용을 막고 있어서 결과를 저장하거나 불러올 수 없어요.</p>' : ''}
  ${entries.length ? `
  <section class="stack" id="histList">${entries.map(item).join('')}</section>
  <p class="small muted" id="selNote">비교할 결과를 2개 골라 주세요.</p>
  <section id="cmpBox"></section>` : `
  <section class="card empty"><p>아직 저장한 결과가 없어요.</p><p class="small muted">결과 화면에서 ‘이 결과 저장하기’를 누르면 여기에 쌓여요.</p><a class="btn primary" href="#upload">내 유튜브 기록 가져오기</a></section>`}

  <section class="card stack">
    <h2>저장되는 데이터와 위치</h2>
    <p class="small">이 서비스에는 로그인과 서버가 없어요. 아래 정보만 <b>지금 쓰고 있는 브라우저의 LocalStorage</b>에 저장돼요.</p>
    <ul class="small" style="margin:0;padding-left:18px;display:grid;gap:2px">
      <li><code>${STORAGE_KEYS.prediction}</code>: 내가 고른 예상 유형</li>
      <li><code>${STORAGE_KEYS.history}</code>: 저장한 결과(분석 날짜, 기간, 유형별 건수·비중, 채널 집중도 점수, 상위 3개 채널 시청 비중, 가장 많이 본 분야, 그때의 예상) · 최대 20개</li>
    </ul>
    <p class="small">원본 시청기록 파일, 영상 제목, 채널명은 저장하지 않아요. 브라우저 데이터를 지우거나 다른 기기·브라우저를 쓰면 저장한 결과를 되살릴 수 없어요.</p>
    <div class="btn-row">
      <button class="btn danger" type="button" id="wipe">저장한 결과와 예상 모두 지우기</button>
    </div>
  </section>`;

  const selected = () => [...app.querySelectorAll('#histList input[type=checkbox]:checked')].map((i) => i.value);
  const drawCmp = () => {
    const ids = selected();
    const box = document.getElementById('cmpBox');
    const note = document.getElementById('selNote');
    if (!box) return;
    if (ids.length !== 2) { box.innerHTML = ''; note.textContent = ids.length > 2 ? '2개만 골라 주세요.' : '비교할 결과를 2개 골라 주세요.'; return; }
    note.textContent = '';
    const [a, b] = ids.map((id) => entries.find((e) => e.id === id)).sort((x, y) => x.savedAt - y.savedAt);
    const cmp = compareEntries(a, b);
    const la = a.current ? '지금' : ymd(a.savedAt); const lb = b.current ? '지금' : ymd(b.savedAt);
    box.innerHTML = `
    <div class="card stack">
      <h2>${la} → ${lb}</h2>
      <dl class="kv">
        <dt>가장 많이 본 분야</dt><dd>${a.representative ? typeLabel(a.representative) : '없음'} → ${b.representative ? typeLabel(b.representative) : '없음'}${cmp.representativeChanged ? ' <span class="pill accent">바뀜</span>' : ''}</dd>
        <dt>채널 집중도 점수</dt><dd><span class="num">${n0(Math.round(a.hhi))} → ${n0(Math.round(b.hhi))}</span> (${signed(cmp.hhi.diff, 0)})</dd>
        <dt>상위 3개 채널 시청 비중</dt><dd><span class="num">${p1(a.cr3)}% → ${p1(b.cr3)}%</span> (${signed(cmp.cr3.diff, 1, '%p')})</dd>
        <dt>분석 기간</dt><dd>${ymd(a.period.start)}~${ymd(a.period.end)} / ${ymd(b.period.start)}~${ymd(b.period.end)}</dd>
      </dl>
      <div class="chart-box tall"><canvas id="cmpChart" role="img" aria-label="유형별 비중 비교 막대 차트"></canvas></div>
      <div class="table-wrap"><table><thead><tr><th>유형</th><th class="r">${la}</th><th class="r">${lb}</th><th class="r">변화</th></tr></thead><tbody>
        ${cmp.types.map((x) => `<tr><td>${dot(x.color)} ${x.label}</td><td class="r">${p1(x.prev)}%</td><td class="r">${p1(x.curr)}%</td><td class="r">${signed(x.diff, 1, '%p')}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="small muted">%p(퍼센트포인트)는 두 비중의 차이예요. 두 결과의 분석 기간이나 채널 DB가 다르면 차이의 일부는 그 때문일 수 있어요.</p>
    </div>`;
    charts.compareBars(document.getElementById('cmpChart'), cmp.types, [la, lb]);
  };
  app.querySelectorAll('#histList input[type=checkbox]').forEach((i) => i.addEventListener('change', drawCmp));
  drawCmp();

  // 삭제: 한 번 더 눌러 확인
  app.querySelectorAll('[data-del]').forEach((btn) => btn.addEventListener('click', () => {
    if (btn.dataset.armed) { storage.deleteHistory(btn.dataset.del); toast('저장한 결과를 지웠어요.'); render(); return; }
    btn.dataset.armed = '1'; btn.textContent = '정말 삭제';
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = '삭제'; } }, 4000);
  }));
  const wipe = document.getElementById('wipe');
  wipe.addEventListener('click', () => {
    if (wipe.dataset.armed) { storage.clearAll(); state.prediction = null; state.savedId = null; toast('저장한 결과와 예상을 모두 지웠어요.'); render(); return; }
    wipe.dataset.armed = '1'; wipe.textContent = '한 번 더 누르면 모두 지워져요';
    setTimeout(() => { if (wipe.isConnected) { delete wipe.dataset.armed; wipe.textContent = '저장한 결과와 예상 모두 지우기'; } }, 4000);
  });
}

// ---------- 시작 ----------
window.addEventListener('hashchange', render);
loadDb().then(render);
