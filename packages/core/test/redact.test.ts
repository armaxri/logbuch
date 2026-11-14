import { describe, expect, it } from 'vitest';
import { BUILTIN_REDACTIONS, compileRedactions, redactJson, redactRulesFromText, redactRulesToText, redactText } from '../src';

const r = (t: string) => redactText(t, BUILTIN_REDACTIONS);

describe('built-in redactions', () => {
  it('IP addresses but not times, versions or longer numbers', () => {
    expect(r('from 10.0.12.7:443 to 192.168.1.255')).toBe('from [ip]:443 to [ip]');
    expect(r('at 09:12:30.123 version 1.2.3 build 1.2.3.4.5 id 999.1.1.1')).toBe('at 09:12:30.123 version 1.2.3 build 1.2.3.4.5 id 999.1.1.1');
    expect(r('peer fe80::1ff:fe23:4567:890a and 2001:db8:0:0:0:0:2:1 and ::1')).toBe('peer [ip] and [ip] and [ip]');
    expect(r('std::vector and 12:30:45')).toBe('std::vector and 12:30:45');
  });
  it('e-mail addresses', () => {
    expect(r('mail to jane.doe+logs@example.co.uk failed')).toBe('mail to [email] failed');
  });
  it('tokens and secrets', () => {
    expect(r('Authorization: Bearer abc.def-123456789')).toBe('Authorization: Bearer [token]');
    expect(r('password=hunter2 user=bob api_key: "k-123"')).toBe('password=[redacted] user=bob api_key: "[redacted]"');
    expect(r('t=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig_part')).toBe('t=[jwt]');
    expect(r('key AKIAABCDEFGHIJKLMNOP and ghp_abcdefghijklmnopqrstuvwxyz0123')).toBe('key [key] and [key]');
  });
});

describe('rules', () => {
  it('custom rules, replacement groups, invalid rules are reported', () => {
    const c = compileRedactions([{ regex: 'user=(\\w)\\w*', replace: 'user=$1…' }, { regex: '(' }]);
    expect(c.apply('user=alice user=bob')).toBe('user=a… user=b…');
    expect(c.errors.length).toBe(1);
    expect(c.size).toBe(1);
  });
  it('keeps JSON valid', () => {
    const c = compileRedactions(BUILTIN_REDACTIONS);
    expect(redactJson({ host: '10.1.1.1', n: 3, nested: ['a@b.de'] }, c)).toEqual({ host: '[ip]', n: 3, nested: ['[email]'] });
  });
  it('text form round trip', () => {
    const rules = [{ regex: 'a+', replace: 'A' }, { regex: 'secret', replace: '***', flags: 'i' }];
    expect(redactRulesFromText(redactRulesToText(rules))).toEqual(rules);
    expect(redactRulesFromText('# comment\n\nfoo\n')).toEqual([{ regex: 'foo', replace: '[redacted]' }]);
  });
});
