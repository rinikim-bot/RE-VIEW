// 언제 많이 보나요? — 시청기록이 남은 시각을 시간대(0~23시)와 요일(월~일)로 세어 준다.
// 시각은 이 기기(브라우저)의 시간대 기준이고, 시청 시간(몇 분 봤는지)이 아니라 기록 건수예요.

export const WEEKDAY_LABELS = ['월', '화', '수', '목', '금', '토', '일'];

export function timePattern(records) {
  if (!records || !records.length) return null;
  const hours = new Array(24).fill(0);
  const weekdays = new Array(7).fill(0);
  for (const r of records) {
    const d = new Date(r.time);
    hours[d.getHours()]++;
    weekdays[(d.getDay() + 6) % 7]++; // getDay: 0=일 → 월요일부터 시작하도록 맞춘다
  }
  const total = records.length;
  const peakHour = hours.indexOf(Math.max(...hours));
  const peakWeekday = weekdays.indexOf(Math.max(...weekdays));
  return {
    total, hours, weekdays,
    peakHour, peakHourCount: hours[peakHour], peakHourPct: (hours[peakHour] / total) * 100,
    peakWeekday, peakWeekdayCount: weekdays[peakWeekday], peakWeekdayPct: (weekdays[peakWeekday] / total) * 100,
  };
}

// 집중도 점수(HHI, 최대 10,000)를 "비슷한 비중으로 나눠 보는 채널이 약 몇 개인 셈인지"로 바꾼다.
export function effectiveChannels(hhi) {
  if (!Number.isFinite(hhi) || hhi <= 0) return null;
  return Math.max(1, Math.round(10000 / hhi));
}

// 0~23시를 "밤 10시", "새벽 1시"처럼 읽기 쉽게
function partOfDay(h) { return h < 6 ? '새벽' : h < 12 ? '오전' : h < 18 ? '오후' : '밤'; }
function clock12(h) { return h % 12 === 0 ? 12 : h % 12; }
export function hourRangeText(h) {
  const e = (h + 1) % 24;
  return partOfDay(h) === partOfDay(e)
    ? `${partOfDay(h)} ${clock12(h)}시~${clock12(e)}시`
    : `${partOfDay(h)} ${clock12(h)}시~${partOfDay(e)} ${clock12(e)}시`;
}
