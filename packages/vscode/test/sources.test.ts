import { describe, expect, it } from 'vitest';
import { mergeSources } from '../src/sources';

describe('mergeSources', () => {
  it('keeps the logs of archives apart and makes duplicate names distinct', () => {
    const { sources } = mergeSources([
      { file: '/w/a.zip', logs: [{ name: 'api.log', text: 'a1' }, { name: 'worker.log', text: 'w1' }] },
      { file: '/w/b.zip', logs: [{ name: 'api.log', text: 'a2' }, { name: 'logs/api.log', text: 'a3' }] },
      { file: '/w/gw.log', logs: [{ name: 'gw.log', text: 'g' }], plain: true },
    ]);
    expect(sources.map((s) => s.name)).toEqual(['gw.log', 'a.zip/api.log', 'worker.log', 'b.zip/api.log', 'logs/api.log']);
    expect(sources.find((s) => s.name === 'b.zip/api.log')!.text).toBe('a2');
  });

  it('groups rotated parts like rotated mode and maps the current file to its origin', () => {
    const { sources, originOf } = mergeSources([
      { file: '/w/app.log', logs: [{ name: 'app.log', text: 'new' }], plain: true },
      { file: '/w/app.log.1', logs: [{ name: 'app.log.1', text: 'mid' }], plain: true },
      { file: '/w/app.log.2.gz', logs: [{ name: 'app.log.2', text: 'old' }] },
      { file: '/w/other.log', logs: [{ name: 'other.log', text: 'x' }], plain: true },
    ]);
    expect(sources).toEqual([{ name: 'app.log', text: 'old\nmid\nnew' }, { name: 'other.log', text: 'x' }]);
    expect(originOf.get('/w/app.log')).toBe('app.log');
  });

  it('names files with the same name from different folders by their folder', () => {
    const { sources, originOf } = mergeSources([
      { file: '/w/a/app.log', logs: [{ name: 'app.log', text: '1' }], plain: true },
      { file: '/w/b/app.log', logs: [{ name: 'app.log', text: '2' }], plain: true },
    ]);
    expect(sources.map((s) => s.name)).toEqual(['a/app.log', 'b/app.log']);
    expect(originOf.get('/w/b/app.log')).toBe('b/app.log');
  });
});
