/**
 * QA: timestamp parsing for every documented style, zones, DST, epochs, missing years, formatting and durations.
 */
import { describe, expect, it } from 'vitest';
import {
  dayOf, formatElapsed, formatOffset, formatTimeAs, formatTimeOfDay, formatTimestamp, isValidZone, LogStore,
  parseDuration, resolveTimestamp, timeOfDay, wallToEpoch, zoneOffset,
} from '../src';
import { BUILTIN_FORMATS, withDefaults } from '../../formats/src';

const R = (time: string, extra: Record<string, string> = {}, zone = 'UTC', year = 2026) => resolveTimestamp({ time, ...extra }, { zone, year });
const T = Date.UTC(2026, 10, 13, 9, 12, 5);

describe('QA resolveTimestamp', () => {
  it('returns null without a time', () => {
    expect(resolveTimestamp({}, { zone: 'UTC', year: 2026 })).toBeNull();
    expect(R('')).toBeNull();
  });

  it('ISO variants: T or space, slash date, comma or dot fraction, Z/offset with and without colon', () => {
    expect(R('2026-11-13T09:12:05Z')).toBe(T);
    expect(R('2026-11-13 09:12:05')).toBe(T);
    expect(R('2026/11/13 09:12:05')).toBe(T);
    expect(R('2026-11-13 09:12:05,250')).toBe(T + 250);
    expect(R('2026-11-13T09:12:05.5Z')).toBe(T + 500);
    expect(R('2026-11-13T09:12:05.123456789Z')).toBe(T + 123);
    expect(R('2026-11-13T10:12:05+01:00')).toBe(T);
    expect(R('2026-11-13T10:12:05+0100')).toBe(T);
    expect(R('2026-11-13T04:12:05-05:00')).toBe(T);
    expect(R('2026-11-13T09:12:05 Z')).toBe(T);
    expect(R('2026-11-13t09:12:05z')).toBe(T);
  });

  it('half-hour and 45-minute offsets', () => {
    expect(R('2026-11-13T14:42:05+05:30')).toBe(T);
    expect(R('2026-11-13T14:57:05+05:45')).toBe(T);
    expect(R('2026-11-13T05:42:05-03:30')).toBe(T);
  });

  it('an explicit offset wins over the source zone', () => {
    expect(R('2026-11-13T09:12:05Z', {}, 'America/New_York')).toBe(T);
  });

  it('zone-less stamps are read in the source zone, also across DST', () => {
    expect(R('2026-11-13 10:12:05', {}, 'Europe/Berlin')).toBe(T); // CET +1
    expect(R('2026-07-13 11:12:05', {}, 'Europe/Berlin')).toBe(Date.UTC(2026, 6, 13, 9, 12, 5)); // CEST +2
    expect(R('2026-07-13 05:12:05', {}, 'America/New_York')).toBe(Date.UTC(2026, 6, 13, 9, 12, 5)); // EDT -4
  });

  it('epoch seconds (with fraction) and milliseconds as strings', () => {
    expect(R('1794561125')).toBe(1794561125000);
    expect(R('1794561125.041')).toBe(1794561125041);
    expect(R('1794561125041')).toBe(1794561125041);
  });

  it('epoch strings of other lengths are not guessed', () => {
    expect(R('179456112')).toBeNull(); // 9 digits
    expect(R('1794561125041123')).toBeNull(); // microseconds
  });

  it('CLF with offset and month name in any case', () => {
    expect(R('13/Nov/2026:09:12:05 +0000')).toBe(T);
    expect(R('13/nov/2026:10:12:05 +0100')).toBe(T);
    expect(R('13/NOV/2026:09:12:05')).toBe(T);
    expect(R('13/Foo/2026:09:12:05 +0000')).toBeNull();
  });

  it('syslog without year uses the configured year, fractions and padded days', () => {
    expect(R('Nov 13 09:12:05')).toBe(T);
    expect(R('Nov  3 09:12:05')).toBe(Date.UTC(2026, 10, 3, 9, 12, 5));
    expect(R('Nov 13 09:12:05.042')).toBe(T + 42);
    expect(R('Nov 13 09:12:05', {}, 'UTC', 2024)).toBe(Date.UTC(2024, 10, 13, 9, 12, 5));
    expect(R('Xyz 13 09:12:05')).toBeNull();
  });

  it('clock time plus a separate date (logcat MM-DD, klog MMDD, YYYY-MM-DD)', () => {
    expect(R('09:12:05.119', { date: '11-13' })).toBe(T + 119);
    expect(R('09:12:05.169284', { date: '1113' })).toBe(T + 169);
    expect(R('09:12:05', { date: '2025-11-13' })).toBe(Date.UTC(2025, 10, 13, 9, 12, 5));
    expect(R('09:12:05', { date: 'Nov 13' })).toBeNull();
  });

  it('a clock time without date has no epoch, but a time of day', () => {
    expect(R('09:12:05,131')).toBeNull();
    expect(timeOfDay('09:12:05,131')).toBe(((9 * 60 + 12) * 60 + 5) * 1000 + 131);
  });

  it('ISO without seconds and other unknown shapes resolve to null instead of a wrong time', () => {
    expect(R('2026-11-13T09:12Z')).toBeNull();
    expect(R('yesterday')).toBeNull();
    expect(R('13.11.2026 09:12:05')).toBeNull();
  });

  it('timeOfDay finds the clock time inside other shapes, not inside longer digit runs', () => {
    expect(timeOfDay('13/Nov/2026:09:12:05 +0000')).toBe(((9 * 60 + 12) * 60 + 5) * 1000);
    expect(timeOfDay('2026-11-13T09:12:05.5Z')).toBe(((9 * 60 + 12) * 60 + 5) * 1000 + 500);
    expect(timeOfDay('123:45:67')).toBeNull();
    expect(timeOfDay(undefined)).toBeNull();
    expect(timeOfDay('1794561125041')).toBeNull();
  });

  it('BUG QA-4: syslog/klog/logcat lines without a year that cross New Year sort before the old year', () => {
    const s = new LogStore(withDefaults({ time: { year: 2026 } }), { builtins: BUILTIN_FORMATS });
    s.load('Dec 31 23:59:59 gw-01 app: last of the year\nJan  1 00:00:01 gw-01 app: first of the next');
    const [a, b] = s.entries.map((e) => e.ts!);
    expect(b - a).toBe(2000);
  });

  it('BUG QA-5: invalid sourceTimeZone is not rejected; times are silently read as UTC', () => {
    expect(() => new LogStore({ time: { sourceTimeZone: 'Europe/Berln' } })).toThrow(/zone/i);
  });
});

describe('QA wallToEpoch and zones', () => {
  it('UTC, utc and empty zone are UTC', () => {
    expect(wallToEpoch(2026, 10, 13, 9, 12, 5, 0, 'UTC')).toBe(T);
    expect(wallToEpoch(2026, 10, 13, 9, 12, 5, 0, 'utc')).toBe(T);
    expect(wallToEpoch(2026, 10, 13, 9, 12, 5, 0, '')).toBe(T);
  });

  it('spring-forward gap: a non-existent wall time maps to the instant after the jump', () => {
    // 2026-03-29 02:30 does not exist in Europe/Berlin
    expect(wallToEpoch(2026, 2, 29, 2, 30, 0, 0, 'Europe/Berlin')).toBe(Date.UTC(2026, 2, 29, 1, 30));
  });

  it('wall times right before and after the switch are exact', () => {
    expect(wallToEpoch(2026, 2, 29, 1, 59, 59, 0, 'Europe/Berlin')).toBe(Date.UTC(2026, 2, 29, 0, 59, 59));
    expect(wallToEpoch(2026, 2, 29, 3, 0, 0, 0, 'Europe/Berlin')).toBe(Date.UTC(2026, 2, 29, 1, 0, 0));
    expect(wallToEpoch(2026, 2, 8, 1, 30, 0, 0, 'America/New_York')).toBe(Date.UTC(2026, 2, 8, 6, 30));
    expect(wallToEpoch(2026, 2, 8, 3, 30, 0, 0, 'America/New_York')).toBe(Date.UTC(2026, 2, 8, 7, 30));
  });

  it('fall-back overlap: an ambiguous wall time picks one of the two real instants', () => {
    const t = wallToEpoch(2026, 9, 25, 2, 30, 0, 0, 'Europe/Berlin');
    expect([Date.UTC(2026, 9, 25, 0, 30), Date.UTC(2026, 9, 25, 1, 30)]).toContain(t);
  });

  it('round-trips with formatTimestamp in several zones', () => {
    for (const zone of ['Europe/Berlin', 'America/New_York', 'Asia/Kolkata', 'Australia/Lord_Howe', 'Pacific/Chatham']) {
      const e = wallToEpoch(2026, 0, 15, 13, 45, 30, 123, zone);
      expect(formatTimestamp(e, zone), zone).toBe('2026-01-15 13:45:30.123');
    }
  });

  it('zoneOffset is positive east of UTC and follows DST', () => {
    expect(zoneOffset('Asia/Kolkata', T)).toBe(5.5 * 3600000);
    expect(zoneOffset('America/New_York', Date.UTC(2026, 0, 1))).toBe(-5 * 3600000);
    expect(zoneOffset('America/New_York', Date.UTC(2026, 6, 1))).toBe(-4 * 3600000);
  });

  it('isValidZone accepts the keywords and IANA zones, rejects junk', () => {
    expect(['source', 'UTC', 'Local', 'Europe/Berlin'].map(isValidZone)).toEqual([true, true, true, true]);
    expect(['Mars/Phobos', '', 'Europe/Berln'].map(isValidZone)).toEqual([false, false, false]);
  });
});

describe('QA formatting', () => {
  const t = Date.UTC(2026, 10, 13, 9, 14, 2, 72);
  it('formatTimestamp in UTC adds Z, IANA zones do not', () => {
    expect(formatTimestamp(t, 'UTC')).toBe('2026-11-13 09:14:02.072Z');
    expect(formatTimestamp(t, 'utc')).toBe('2026-11-13 09:14:02.072Z');
    expect(formatTimestamp(t, 'Asia/Tokyo')).toBe('2026-11-13 18:14:02.072');
  });

  it('dayOf respects the zone across midnight', () => {
    const late = Date.UTC(2026, 10, 13, 23, 30);
    expect(dayOf(late, 'UTC')).toBe('2026-11-13');
    expect(dayOf(late, 'Europe/Berlin')).toBe('2026-11-14');
    expect(dayOf(late, 'America/Los_Angeles')).toBe('2026-11-13');
  });

  it('formatTimeAs matches the documented examples', () => {
    expect(formatTimeAs(t, 'UTC', 'iso')).toBe('2026-11-13T09:14:02.072Z');
    expect(formatTimeAs(t, 'UTC', 'datetime')).toBe('2026-11-13 09:14:02.072');
    expect(formatTimeAs(t, 'UTC', 'time')).toBe('09:14:02.072');
    expect(formatTimeAs(t, 'UTC', 'time-s')).toBe('09:14:02');
    expect(formatTimeAs(t, 'UTC', 'eu')).toBe('13.11.2026 09:14:02.072');
    expect(formatTimeAs(t, 'UTC', 'uk')).toBe('13/11/2026 09:14:02.072');
    expect(formatTimeAs(t, 'UTC', 'us')).toBe('11/13/2026 9:14:02.072 AM');
    expect(formatTimeAs(t, 'UTC', 'syslog')).toBe('Nov 13 09:14:02.072');
    expect(formatTimeAs(t, 'UTC', 'clf')).toBe('13/Nov/2026:09:14:02 +0000');
    expect(formatTimeAs(t, 'UTC', 'epoch')).toBe('1794561242.072');
    expect(formatTimeAs(t, 'UTC', 'epoch-ms')).toBe('1794561242072');
  });

  it('US format: midnight is 12 AM, noon is 12 PM', () => {
    expect(formatTimeAs(Date.UTC(2026, 10, 13, 0, 5), 'UTC', 'us')).toBe('11/13/2026 12:05:00.000 AM');
    expect(formatTimeAs(Date.UTC(2026, 10, 13, 12, 5), 'UTC', 'us')).toBe('11/13/2026 12:05:00.000 PM');
    expect(formatTimeAs(Date.UTC(2026, 10, 13, 23, 5), 'UTC', 'us')).toBe('11/13/2026 11:05:00.000 PM');
  });

  it('offsets in ISO and CLF for negative and fractional zones', () => {
    expect(formatTimeAs(t, 'America/St_Johns', 'iso')).toBe('2026-11-13T05:44:02.072-03:30');
    expect(formatTimeAs(t, 'America/St_Johns', 'clf')).toBe('13/Nov/2026:05:44:02 -0330');
    expect(formatTimeAs(t, 'Asia/Kathmandu', 'iso')).toBe('2026-11-13T14:59:02.072+05:45');
  });

  it('epoch formats ignore the zone', () => {
    expect(formatTimeAs(t, 'Asia/Tokyo', 'epoch-ms')).toBe('1794561242072');
  });

  it('formatTimeOfDay wraps negative and >24h values', () => {
    expect(formatTimeOfDay(-1000)).toBe('23:59:59.000');
    expect(formatTimeOfDay(86400000 + 1)).toBe('00:00:00.001');
    expect(formatTimeOfDay(12.6)).toBe('00:00:00.013');
  });

  it('formatElapsed: seconds, minutes, hours and the sign', () => {
    expect(formatElapsed(0)).toBe('+0.000s');
    expect(formatElapsed(-12)).toBe('-0.012s');
    expect(formatElapsed(59999.6)).toBe('+1:00.000');
    expect(formatElapsed(3723456)).toBe('+1:02:03.456');
  });

  it('formatOffset uses a real minus and minutes over a minute', () => {
    expect(formatOffset(-250)).toBe('−250 ms');
    expect(formatOffset(1800)).toBe('+1.8 s');
    expect(formatOffset(125000)).toBe('+2 min 5 s');
    expect(formatOffset(0)).toBe('+0 ms');
  });
});

describe('QA parseDuration', () => {
  it('accepts units, signs, spaces, fractions and plain numbers', () => {
    expect(parseDuration('30s')).toBe(30000);
    expect(parseDuration('+1.8s')).toBe(1800);
    expect(parseDuration('- 250 ms')).toBe(-250);
    expect(parseDuration('2m')).toBe(120000);
    expect(parseDuration('2 min')).toBe(120000);
    expect(parseDuration('1h')).toBe(3600000);
    expect(parseDuration('.5s')).toBe(500);
    expect(parseDuration('10 SEC')).toBe(10000);
    expect(parseDuration('-250')).toBe(-250);
    expect(parseDuration(42)).toBe(42);
  });

  it('rejects junk, empty, non-finite and unknown units', () => {
    for (const v of ['', ' ', 'abc', '1d', '1e3', '5 parsecs', '1.2.3s']) expect(parseDuration(v), v).toBeNull();
    expect(parseDuration(NaN)).toBeNull();
    expect(parseDuration(Infinity)).toBeNull();
    expect(parseDuration(null)).toBeNull();
    expect(parseDuration(undefined)).toBeNull();
  });

  it('BUG QA-6: the text formatOffset shows (“−1.8 s”, U+2212 minus) is not accepted back by parseDuration', () => {
    expect(parseDuration(formatOffset(-1800))).toBe(-1800);
  });
});
