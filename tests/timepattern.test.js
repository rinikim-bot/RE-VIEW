import test from 'node:test';
import assert from 'node:assert/strict';
import { timePattern, effectiveChannels, hourRangeText } from '../js/timepattern.js';

// 시간대(TZ)와 상관없이 같은 결과가 나오도록, 로컬 시각으로 만든 시간을 쓴다.
const at = (y, m, d, h) => ({ time: new Date(y, m - 1, d, h, 30).getTime() });

test('timePattern: 기록이 없으면 null', () => {
  assert.equal(timePattern([]), null);
});

test('timePattern: 시간대·요일을 센다 (월요일 시작)', () => {
  // 2026-11-23 = 월, 2026-11-29 = 일
  const tp = timePattern([at(2026, 11, 23, 22), at(2026, 11, 23, 22), at(2026, 11, 29, 9)]);
  assert.equal(tp.total, 3);
  assert.equal(tp.hours[22], 2);
  assert.equal(tp.hours[9], 1);
  assert.equal(tp.weekdays[0], 2); // 월
  assert.equal(tp.weekdays[6], 1); // 일
  assert.equal(tp.peakHour, 22);
  assert.equal(tp.peakWeekday, 0);
  assert.equal(Math.round(tp.peakHourPct), 67);
  assert.equal(tp.hours.reduce((a, b) => a + b, 0), 3);
  assert.equal(tp.weekdays.reduce((a, b) => a + b, 0), 3);
});

test('effectiveChannels: 10,000 ÷ 집중도 점수', () => {
  assert.equal(effectiveChannels(612), 16);
  assert.equal(effectiveChannels(10000), 1);
  assert.equal(effectiveChannels(0), null);
  assert.equal(effectiveChannels(NaN), null);
});

test('hourRangeText: 읽기 쉬운 시간대 표현', () => {
  assert.equal(hourRangeText(22), '밤 10시~11시');
  assert.equal(hourRangeText(23), '밤 11시~새벽 12시');
  assert.equal(hourRangeText(0), '새벽 12시~1시');
  assert.equal(hourRangeText(11), '오전 11시~오후 12시');
});
