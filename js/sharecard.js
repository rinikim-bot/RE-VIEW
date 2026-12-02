// 결과 공유 이미지(JPG) 만들기.
// 결과 화면 전체가 아니라 핵심만 담은 1080×1350(인스타그램 세로 비율) 카드를 브라우저 안에서 그린다.
// 채널 이름·영상 제목은 넣지 않는다. 파일은 어디에도 전송되지 않고 내 기기에 저장만 된다.

import LOGO_SRC from '../asset/images/review-logo.png';

const W = 1080, H = 1350;
const INK = '#3A3A76', MUTED = '#6F7590', ACCENT = '#7468E8';
const FONT = '"Pretendard Variable", Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';
const f = (weight, size) => `${weight} ${size}px ${FONT}`;

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
function mix(a, b, t) { // a 비율 t
  const A = hexToRgb(a), B = hexToRgb(b);
  return `rgb(${A.map((v, i) => Math.round(v * t + B[i] * (1 - t))).join(',')})`;
}
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function fitFont(ctx, text, weight, size, maxW, min = 24) {
  let s = size;
  ctx.font = f(weight, s);
  while (s > min && ctx.measureText(text).width > maxW) { s -= 2; ctx.font = f(weight, s); }
  return s;
}
function wrap(ctx, text, maxW, maxLines) {
  const words = text.split(' '); const lines = []; let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width <= maxW || !line) line = t;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const keep = lines.slice(0, maxLines);
    let last = keep[maxLines - 1];
    while (last.length && ctx.measureText(last + '…').width > maxW) last = last.slice(0, -1);
    keep[maxLines - 1] = last + '…';
    return keep;
  }
  return lines;
}
async function loadImage(src) {
  if (!src) return null;
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    return img;
  } catch { return null; }
}

function shadowCard(ctx, x, y, w, h, r, fill, border) {
  ctx.save();
  ctx.shadowColor = 'rgba(32, 56, 120, 0.10)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
  rr(ctx, x, y, w, h, r); ctx.fillStyle = fill; ctx.fill();
  ctx.restore();
  if (border) { rr(ctx, x + 1, y + 1, w - 2, h - 2, r); ctx.lineWidth = 2; ctx.strokeStyle = border; ctx.stroke(); }
}

// 결과 화면과 같은 모양: 회색 바탕, 흰 카드, 유형 색으로 물든 대표 유형 카드
const CHIP_BG = '#ECE8FD', CHIP_FG = '#5B3FE0', ICON_BG = '#EEEBFD';

// 보라색 알약 모양 칩 (오른쪽 끝 기준으로 오른쪽→왼쪽 순서로 그린다)
function drawChips(ctx, chips, rightX, cy, maxW) {
  if (!chips || !chips.length) return;
  let size = 21; const padX = 20, gap = 14;
  const total = () => { ctx.font = f(700, size); return chips.reduce((s, c) => s + ctx.measureText(c).width + padX * 2, 0) + gap * (chips.length - 1); };
  while (size > 14 && total() > maxW) size -= 1;
  ctx.font = f(700, size);
  const h = size + 20;
  let x = rightX;
  [...chips].reverse().forEach((c) => {
    const w = ctx.measureText(c).width + padX * 2;
    x -= w;
    rr(ctx, x, cy - h / 2, w, h, h / 2); ctx.fillStyle = CHIP_BG; ctx.fill();
    ctx.fillStyle = CHIP_FG; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(c, x + w / 2, cy + 1);
    ctx.textBaseline = 'alphabetic';
    x -= gap;
  });
  ctx.textAlign = 'left';
}

// 왼쪽 동그란 아이콘 (kind: 'shuffle' | 'bars')
function drawIcon(ctx, kind, cx, cy) {
  ctx.beginPath(); ctx.arc(cx, cy, 24, 0, Math.PI * 2); ctx.fillStyle = ICON_BG; ctx.fill();
  ctx.save();
  ctx.strokeStyle = CHIP_FG; ctx.fillStyle = CHIP_FG; ctx.lineWidth = 3.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (kind === 'shuffle') {
    ctx.beginPath(); ctx.moveTo(cx - 12, cy - 8); ctx.lineTo(cx - 5, cy - 8); ctx.bezierCurveTo(cx + 2, cy - 8, cx + 2, cy + 8, cx + 9, cy + 8); ctx.lineTo(cx + 12, cy + 8); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx - 12, cy + 8); ctx.lineTo(cx - 5, cy + 8); ctx.bezierCurveTo(cx - 1, cy + 8, cx - 1, cy + 3, cx + 1, cy + 0); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(cx + 3, cy - 3); ctx.bezierCurveTo(cx + 5, cy - 6, cx + 6, cy - 8, cx + 9, cy - 8); ctx.lineTo(cx + 12, cy - 8); ctx.stroke();
    [[cx + 12, cy - 8, -1], [cx + 12, cy + 8, 1]].forEach(([x, y, d]) => {
      ctx.beginPath(); ctx.moveTo(x - 4, y + d * -4); ctx.lineTo(x + 1, y); ctx.lineTo(x - 4, y + d * 4); ctx.stroke();
    });
  } else {
    [[-10, 4, 7], [-2, -2, 13], [6, -8, 19]].forEach(([dx, dy, h]) => {
      rr(ctx, cx + dx - 3, cy + 10 - h, 7, h, 2); ctx.fill();
    });
  }
  ctx.restore();
}

// 아이콘 + 제목 + 설명 + 칩 + 본문(줄 배열)이 있는 가로로 긴 카드
function drawInfoCard(ctx, X, y, CW, h, o) {
  shadowCard(ctx, X, y, CW, h, 36, '#FFFFFF');
  drawIcon(ctx, o.icon, X + 46, y + 46);
  const tx = X + 88;
  ctx.textAlign = 'left'; ctx.fillStyle = INK; ctx.font = f(800, 28);
  ctx.fillText(o.title, tx, y + 42);
  const titleW = ctx.measureText(o.title).width;
  ctx.fillStyle = MUTED; ctx.font = f(500, 19);
  ctx.fillText(o.sub, tx, y + 74);
  drawChips(ctx, o.chips, X + CW - 20, y + 31, CW - 20 - 20 - (88 + titleW + 24));
  ctx.fillStyle = INK;
  o.lines.forEach((l, i) => {
    fitFont(ctx, l, 600, 26, CW - 88 - 36, 18);
    ctx.fillText(l, tx, y + 113 + i * 33);
  });
}

function draw(ctx, d, img, logo) {
  const BG = '#F6F7FB', SURFACE = '#FFFFFF', SURFACE2 = '#EEF0F8';
  const tc = d.color;
  const [r0, g0, b0] = hexToRgb(tc);
  const light = (0.299 * r0 + 0.587 * g0 + 0.114 * b0) > 150; // 밝은 색(미분류 회색 등)은 글자를 더 진하게
  const deep = mix(tc, INK, light ? 0.5 : 0.85);
  const X = 54, CW = W - X * 2;

  ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic';

  // 상단: 로고 + 예시 표시
  const logoH = 58;
  if (logo && logo.naturalWidth) {
    ctx.drawImage(logo, X, 26, logoH * logo.naturalWidth / logo.naturalHeight, logoH);
  } else {
    ctx.textAlign = 'left'; ctx.fillStyle = INK; ctx.font = f(800, 40);
    ctx.fillText('RE:VIEW', X, 72);
  }
  if (d.isSample) {
    ctx.font = f(800, 22);
    const tw = ctx.measureText('예시 데이터').width + 36;
    rr(ctx, W - X - tw, 40, tw, 42, 21); ctx.fillStyle = '#E5F8F4'; ctx.fill();
    ctx.fillStyle = '#1F9D87'; ctx.textAlign = 'center'; ctx.fillText('예시 데이터', W - X - tw / 2, 69);
  }

  // 머리말 (결과 화면의 eyebrow · 제목)
  ctx.textAlign = 'left';
  ctx.fillStyle = ACCENT; ctx.font = f(700, 23);
  ctx.fillText(`나의 시청 기록 돌아보기 · ${d.periodText}`, X + 4, 134);
  ctx.fillStyle = '#17142F'; ctx.font = f(800, 44);
  ctx.fillText('실제 시청기록 속 나', X + 4, 190);

  // 대표 유형 카드 (persona-card)
  const py = 224, ph = 275;
  shadowCard(ctx, X, py, CW, ph, 44, mix(tc, '#FFFFFF', 0.16), mix(tc, '#FFFFFF', 0.24));
  const imgBox = 330;
  const textW = CW - 96 - (img ? imgBox - 40 : 0);
  ctx.fillStyle = mix(tc, INK, light ? 0.5 : 0.8); ctx.font = f(700, 25);
  ctx.fillText('내가 가장 많이 보는 분야', X + 48, py + 52);
  ctx.fillStyle = deep;
  fitFont(ctx, d.persona, 850, 100, textW, 52);
  ctx.fillText(d.persona, X + 48, py + 150);
  if (img) {
    const s = Math.min(imgBox / img.naturalWidth, imgBox / img.naturalHeight);
    const iw = img.naturalWidth * s, ih = img.naturalHeight * s;
    ctx.drawImage(img, X + CW - 24 - iw, py + (ph - ih) / 2 + 4, iw, ih);
  }
  if (d.pctText) {
    ctx.fillStyle = INK; ctx.font = f(850, 64);
    ctx.fillText(d.pctText, X + 48, py + 232);
    const pw = ctx.measureText(d.pctText).width;
    ctx.fillStyle = MUTED; ctx.font = f(500, 24);
    // "엔터테인먼트형 콘텐츠 · / 15,615건으로 가장 많아요"처럼 ' · ' 뒤에서 줄을 바꾼다
    const parts = d.shareText.split(' · ');
    const lines = parts.length === 2 ? [`${parts[0]} ·`, parts[1]] : wrap(ctx, d.shareText, textW - pw - 20, 2);
    lines.forEach((l, i) => ctx.fillText(l, X + 48 + pw + 20, py + 232 - (lines.length - 1) * 34 + i * 34 - 4));
  } else {
    ctx.fillStyle = MUTED; ctx.font = f(500, 24);
    wrap(ctx, d.shareText, textW, 2).forEach((l, i) => ctx.fillText(l, X + 48, py + 210 + i * 34));
  }

  // 내 시청 구성 카드 (label-card)
  const ly = py + ph + 22, lh = 401;
  shadowCard(ctx, X, ly, CW, lh, 44, SURFACE);
  ctx.textAlign = 'left'; ctx.fillStyle = INK; ctx.font = f(800, 34);
  ctx.fillText('내가 보는 콘텐츠 구성', X + 48, ly + 62);
  ctx.textAlign = 'right'; ctx.fillStyle = MUTED; ctx.font = f(500, 22);
  ctx.fillText(`전체 ${d.totalText}건 기준`, X + CW - 48, ly + 60);
  const rows = d.rows.slice(0, 5);
  rows.forEach((r, i) => {
    const y = ly + 124 + i * 58;
    ctx.textAlign = 'left';
    ctx.beginPath(); ctx.arc(X + 54, y - 9, 8, 0, Math.PI * 2); ctx.fillStyle = r.color; ctx.fill();
    ctx.fillStyle = INK; ctx.font = f(i === 0 && r.top ? 800 : 600, 27);
    ctx.fillText(r.label, X + 76, y);
    ctx.textAlign = 'right'; ctx.font = f(800, 30);
    ctx.fillText(`${r.pctText}%`, X + CW - 48, y);
    const pctW = ctx.measureText(`${r.pctText}%`).width;
    ctx.fillStyle = MUTED; ctx.font = f(500, 22);
    ctx.fillText(`${r.countText}건`, X + CW - 48 - pctW - 16, y);
    const bx = X + 48, bwFull = CW - 96;
    rr(ctx, bx, y + 16, bwFull, 10, 5); ctx.fillStyle = SURFACE2; ctx.fill();
    const bw = Math.max(r.pct > 0 ? 6 : 0, bwFull * Math.min(1, r.pct / 100));
    if (bw) { rr(ctx, bx, y + 16, bw, 10, 5); ctx.fillStyle = r.color; ctx.fill(); }
  });

  // 아래 두 카드: 예상 vs 실제 · 채널 집중도 (세로로 쌓기)
  const vy = ly + lh + 11, vh = 171;
  drawInfoCard(ctx, X, vy, CW, vh, {
    icon: 'shuffle', title: '내가 생각한 나 vs 실제',
    sub: '내가 예상한 시청 취향과 실제 기록, 얼마나 달랐을까요?',
    chips: d.vsChips, lines: d.vsLines,
  });
  const cy = vy + vh + 11, chh = 136;
  drawInfoCard(ctx, X, cy, CW, chh, {
    icon: 'bars', title: '채널 집중도',
    sub: '특정 채널에 얼마나 집중해서 시청했는지',
    chips: d.levelChips, lines: d.levelLines,
  });

  // 바닥글
  ctx.textAlign = 'center'; ctx.fillStyle = MUTED; ctx.font = f(500, 21);
  ctx.fillText('RE:VIEW · 시청기록은 내 브라우저 안에서만 분석했어요 · 재미로 보는 결과예요', W / 2, H - 45);
}

// d: { persona, color, imgSrc, pctText, shareText, rows:[{label,color,pct,pctText,countText,top}], totalText, periodText,
//       vsChips:[문자열], vsLines:[문자열], levelChips:[문자열], levelLines:[문자열], isSample }
export async function makeShareCard(d) {
  try { await Promise.all([document.fonts.load(f(850, 40)), document.fonts.load(f(600, 40))]); } catch { /* 글꼴이 없으면 기본 글꼴 */ }
  const img = await loadImage(d.imgSrc);
  const logo = await loadImage(LOGO_SRC); // 데이터 주소로 묶여 있어 file://에서도 캔버스가 막히지 않는다
  const render = (withImg) => new Promise((res, rej) => {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    draw(canvas.getContext('2d'), d, withImg, logo);
    try { canvas.toBlob((b) => (b ? res(b) : rej(new Error('blob'))), 'image/jpeg', 0.92); } catch (e) { rej(e); }
  });
  try { return await render(img); }
  catch {
    // 파일을 더블클릭해 연 경우(file://)에는 캐릭터 그림 때문에 저장이 막힐 수 있어, 새 캔버스에 그림 없이 다시 그린다.
    return render(null);
  }
}

export function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = fileName;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
