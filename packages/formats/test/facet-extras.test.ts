// Host feedback B4: the generic facet extras (origin, span, pattern) added to a custom facets list can be switched off.
import { describe, expect, it } from 'vitest';
import type { FacetDefinition, LogbuchConfig } from '@logbuch/core';
import { withDefaults, DEFAULT_CONFIG } from '../src';

describe('B4 – the generic facet extras can be switched off', () => {
  it('origin, span and pattern are added to a custom list unless hidden', () => {
    const fields = (c: LogbuchConfig) => withDefaults(c).facets!.map((f: FacetDefinition) => f.field);
    expect(fields({ facets: [{ field: 'level' }] })).toEqual(['level', ...DEFAULT_CONFIG.facets!.filter((f: FacetDefinition) => ['origin', 'span', 'pattern'].includes(f.field)).map((f: FacetDefinition) => f.field)]);
    const off = fields({ facets: [{ field: 'level' }, { field: 'pattern', hidden: true }] });
    expect(off).toContain('origin');
    expect(off).not.toContain('pattern');
    expect(fields({ facets: [{ field: 'level' }, { field: 'origin', hidden: true }, { field: 'span', hidden: true }, { field: 'pattern', hidden: true }] })).toEqual(['level']);
  });
});

