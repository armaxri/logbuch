// @vitest-environment happy-dom
// Share links: a damaged file name in the fragment, and how a view is described to people.
import { describe, expect, it } from 'vitest';
import { describeView, sharedFileFromLocation, viewFromLocation } from '../src/share';

const go = (hash: string) => history.replaceState(null, '', `/${hash}`);

describe('reading a link', () => {
  it('a file name that is not valid percent-encoding is ignored; no file part means no file', () => {
    go('#view=e30&file=%E0%A4%A');
    expect(sharedFileFromLocation()).toBeNull();
    expect(viewFromLocation()).toEqual({});
    go('#view=e30');
    expect(sharedFileFromLocation()).toBeNull();
    go('#view=e30&file=%E6%97%A5%E5%BF%97.log');
    expect(sharedFileFromLocation()).toBe('日志.log');
  });

  it('a view that is not base64 JSON is ignored', () => {
    go('#view=bm90IGpzb24');
    expect(viewFromLocation()).toBeNull();
  });
});

describe('describeView', () => {
  it('names search, excluded and included values (at most three each), and a time range', () => {
    expect(describeView({
      query: 'timeout',
      excluded: { level: ['DEBUG', 'TRACE', 'INFO', 'NOTICE'], host: [] },
      included: { app: ['api'], module: [] },
      timeRange: { from: 1, to: 2 } as never,
    })).toBe('search “timeout” · level ≠ DEBUG, TRACE, INFO … · app = api · a time range');
    expect(describeView({ included: { host: ['a', 'b', 'c', 'd'] } })).toBe('host = a, b, c …');
  });

  it('a view without filters describes itself as columns and display settings', () => {
    expect(describeView({ excluded: { level: [] } })).toBe('its columns and display settings');
  });
});
