/**
 * QA: redaction completeness – what the built-in rules catch and, as documented bugs, what leaks.
 */
import { describe, expect, it } from 'vitest';
import { BUILTIN_REDACTIONS, compileRedactions, redactJson, redactRulesFromText, redactRulesToText, redactText } from '../src';

const r = (t: string) => redactText(t, BUILTIN_REDACTIONS);

describe('QA redaction: IPv4', () => {
  it('redacts addresses at line start/end, with ports, in brackets and before a full stop', () => {
    expect(r('10.0.0.1 connected')).toBe('[ip] connected');
    expect(r('peer=10.0.0.1')).toBe('peer=[ip]');
    expect(r('[192.168.0.10]:8080')).toBe('[[ip]]:8080');
    expect(r('came from 8.8.8.8.')).toBe('came from [ip].');
    expect(r('0.0.0.0 and 255.255.255.255')).toBe('[ip] and [ip]');
  });
  it('leaves invalid octets and longer dotted numbers', () => {
    expect(r('256.1.1.1')).toBe('256.1.1.1');
    expect(r('1.2.3')).toBe('1.2.3');
    expect(r('oid 1.3.6.1.4.1')).toBe('oid 1.3.6.1.4.1');
  });
});

describe('QA redaction: IPv6', () => {
  it('compressed forms, loopback, link-local with zone, upper case', () => {
    expect(r('to 2001:db8::8a2e:370:7334 ok')).toBe('to [ip] ok');
    expect(r('fe80::1%eth0')).toBe('[ip]%eth0');
    expect(r('host ::1')).toBe('host [ip]');
    expect(r('2001:DB8:0:0:8:800:200C:417A')).toBe('[ip]');
    expect(r('prefix 2001:db8::')).toBe('prefix [ip]');
  });
  it('IPv4-mapped IPv6 leaves no address digits behind', () => {
    expect(r('::ffff:192.168.1.1')).not.toMatch(/192|168/);
  });
  it('bracketed IPv6 with port', () => {
    expect(r('[2001:db8::1]:443')).toBe('[[ip]]:443');
  });
  it('does not touch times, MAC-like ids or C++ scopes', () => {
    expect(r('09:12:30 12:30')).toBe('09:12:30 12:30');
    expect(r('ns::Type::method')).toBe('ns::Type::method');
  });
});

describe('QA redaction: e-mail and tokens', () => {
  it('e-mails with sub-domains, plus tags and upper case; not without a TLD', () => {
    expect(r('From: A.B+x@Mail.Example.COM')).toBe('From: [email]');
    expect(r('root@localhost')).toBe('root@localhost');
  });
  it('bearer/basic tokens of any case; short tokens are kept', () => {
    expect(r('authorization: bearer abcdef123456')).toBe('authorization: bearer [token]');
    expect(r('Basic dXNlcjpwYXNz')).toBe('Basic [token]');
    expect(r('Bearer short')).toBe('Bearer short');
  });
  it('API keys of common vendors', () => {
    expect(r('sk-abcdefghijklmnopqrstuvwxyz')).toBe('[key]');
    expect(r('glpat-abcdefghijklmnopqrst')).toBe('[key]');
    expect(r('xoxb-1234567890-abc')).toBe('[key]');
    expect(r('github_pat_abcdefghijklmnopqrstuv')).toBe('[key]');
  });
  it('secrets in key=value and JSON pairs', () => {
    expect(r('{"password":"hunter2","user":"bob"}')).toBe('{"password":"[redacted]","user":"bob"}');
    expect(r("secret: 's3cr3t'")).toBe("secret: '[redacted]'");
    expect(r('PWD=abc&next=1')).toBe('PWD=[redacted]&next=1');
    expect(r('client_secret=xyz client-secret=abc')).toBe('client_secret=[redacted] client-secret=[redacted]');
    expect(r('/login?token=abc123&x=1')).toBe('/login?token=[redacted]&x=1');
  });
  it('JWTs anywhere', () => {
    expect(r('cookie jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc_def; path=/')).toBe('cookie jwt=[jwt]; path=/');
  });

  it('BUG QA-15: prefixed secret keys leak (DB_PASSWORD=, refresh_token=, auth_token=, AWS_SECRET_ACCESS_KEY=)', () => {
    for (const t of ['DB_PASSWORD=hunter2', 'refresh_token=abc123def', 'auth_token=xyz12345', 'AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI']) {
      expect(r(t), t).toMatch(/\[redacted\]|\[key\]/);
    }
  });

  it('BUG QA-16: a quoted secret with spaces is only redacted up to the first space', () => {
    expect(r('password="correct horse battery staple"')).toBe('password="[redacted]"');
  });

  it('BUG QA-17: "Authorization: Token <secret>" redacts the word "Token" and leaks the secret', () => {
    expect(r('Authorization: Token abcdef123456')).not.toContain('abcdef123456');
  });

  it('BUG QA-18: credentials in URLs without a public TLD leak (postgres://admin:s3cret@db/app)', () => {
    expect(r('postgres://admin:s3cret@db/app')).not.toContain('s3cret');
  });
});

describe('QA redaction rules', () => {
  it('flags are deduplicated, unknown flags dropped and g always added', () => {
    const c = compileRedactions([{ regex: 'a', flags: 'iix' }]);
    expect(c.errors).toEqual([]);
    expect(c.apply('A a')).toBe('[redacted] [redacted]');
  });
  it('rules without regex are skipped silently; invalid ones are named', () => {
    const c = compileRedactions([{ regex: '' }, { regex: '(', name: 'broken' }, null as never]);
    expect(c.size).toBe(0);
    expect(c.errors[0]).toMatch(/^broken: /);
  });
  it('rules apply in order: an earlier replacement can be matched by a later rule', () => {
    expect(redactText('x', [{ regex: 'x', replace: 'yy' }, { regex: 'y', replace: 'z' }])).toBe('zz');
  });
  it('redactJson keeps keys and non-strings', () => {
    const c = compileRedactions(BUILTIN_REDACTIONS);
    expect(redactJson({ '10.0.0.1': 1, a: [true, null, 'mail me@x.io'] }, c)).toEqual({ '10.0.0.1': 1, a: [true, null, 'mail [email]'] });
  });
  it('text form: flags prefix, default replacement and the last ⇒ wins', () => {
    expect(redactRulesToText([{ regex: 'a', flags: 'gi' }])).toBe('(?i)a  ⇒  [redacted]');
    expect(redactRulesFromText('(?im)x ⇒ y')).toEqual([{ regex: 'x', replace: 'y', flags: 'im' }]);
    expect(redactRulesFromText('a⇒b ⇒ c')).toEqual([{ regex: 'a⇒b', replace: 'c' }]);
  });
  it('built-in rules survive a text round trip', () => {
    const back = redactRulesFromText(redactRulesToText(BUILTIN_REDACTIONS));
    const sample = 'password=x 10.0.0.1 me@x.io Bearer abcdefghij';
    expect(redactText(sample, back)).toBe(r(sample));
  });
});
