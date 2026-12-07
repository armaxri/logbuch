import type { FormatDefinition, LogbuchConfig } from '@logbuch/core';

const R = String.raw;

/**
 * Built-in formats in matching order (after custom formats).
 * Every format maps onto the canonical fields
 * `time, level, host, app, pid, thread, file, line, msg` plus format-specific extras.
 */
export const BUILTIN_FORMATS: FormatDefinition[] = [
  {
    id: 'jsonl', name: 'JSON Lines (pino, bunyan, zap, …)', kind: 'json',
    fields: {
      time: ['time', 'ts', 'timestamp', '@timestamp'], level: ['level', 'lvl', 'severity', 'log.level'],
      msg: ['msg', 'message', 'event'], app: ['logger', 'name', 'component', 'target', 'caller'],
      thread: ['thread', 'tid', 'goroutine'], host: ['hostname', 'host'], pid: ['pid'],
    },
    transform: { level: 'levelAlias' },
    mappings: { emoji: { msg: { patterns: [
      { regex: R`^request completed`, replace: '✅ request completed' },
      { regex: R`^request failed`, replace: '❌ request failed' },
    ] } } },
    samples: [
      '{"time":"2026-11-13T09:12:05.041Z","level":"info","logger":"api","msg":"request completed","reqId":"r-1042","durationMs":12}',
      '{"level":40,"time":1794561125041,"pid":4711,"hostname":"gw-01","name":"worker","msg":"job timeout"}',
    ],
  },
  {
    id: 'logfmt', name: 'logfmt (Go, Loki, Heroku, …)', kind: 'logfmt',
    fields: { time: ['ts', 'time', 't'], level: ['level', 'lvl'], msg: ['msg', 'message'], app: ['logger', 'caller', 'component', 'module'], thread: ['thread'] },
    transform: { level: 'levelAlias' },
    samples: ['ts=2026-11-13T09:12:05.062Z level=warn logger=store msg="compaction took 812 ms" duration=812ms'],
  },
  {
    id: 'syslog5424', name: 'Syslog RFC 5424', kind: 'regex',
    patterns: [R`^<(?<pri>\d{1,3})>1 (?<time>\S+) (?<host>\S+) (?<app>\S+) (?<pid>\S+) (?<msgid>\S+) (?<sd>-|(?:\[[^\]]*\])+) ?(?<msg>.*)$`],
    derive: ['syslogPri'],
    mappings: { emoji: { app: { mode: 'replace', values: { sshd: '🔐 sshd', CRON: '⏰ CRON', cron: '⏰ cron', kernel: '🧠 kernel', systemd: '⚙️ systemd', dockerd: '🐳 dockerd' } } } },
    samples: ['<30>1 2026-11-13T09:12:05.100Z gw-01 systemd 1 - - Started Daily apt download activities.'],
  },
  {
    id: 'syslog3164', name: 'Syslog RFC 3164 / /var/log/syslog', kind: 'regex',
    patterns: [
      R`^(?:<(?<pri>\d{1,3})>)?(?<time>[A-Z][a-z]{2} [ \d]\d \d{2}:\d{2}:\d{2}) (?<host>\S+) (?<app>[^\s\[:]+)(?:\[(?<pid>\d+)\])?: (?<msg>.*)$`,
      // rsyslog high-precision RFC 3339 stamps (default of /var/log/syslog on Ubuntu 24.04)
      R`^(?:<(?<pri>\d{1,3})>)?(?<time>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})) (?!(?:TRACE|DEBUG|INFO|WARN|WARNING|ERROR|FATAL)\b)(?<host>\S+) (?<app>[^\s\[:]+)(?:\[(?<pid>\d+)\])?: (?<msg>.*)$`,
    ],
    derive: ['syslogPri'],
    mappings: { emoji: {
      app: { mode: 'replace', values: { sshd: '🔐 sshd', CRON: '⏰ CRON', kernel: '🧠 kernel', systemd: '⚙️ systemd', dockerd: '🐳 dockerd' } },
      msg: { patterns: [{ regex: R`^Failed password`, replace: '🚫 Failed password' }, { regex: R`^Accepted `, replace: '✅ Accepted ' }] },
    } },
    samples: [
      '<38>Nov 13 09:12:05 gw-01 sshd[2210]: Accepted publickey for deploy from 10.0.0.5 port 50122',
      'Nov 13 09:12:06 gw-01 kernel: usb 1-1: new high-speed USB device number 4',
    ],
  },
  {
    id: 'clf', name: 'Access log (Apache/Nginx combined)', kind: 'regex',
    patterns: [R`^(?<host>\S+) \S+ (?<user>\S+) \[(?<time>[^\]]+)\] "(?:(?<method>[A-Z]+) (?<path>\S+) (?<proto>[^"]*)|-)" (?<status>\d{3}) (?<bytes>\d+|-)(?: "(?<referer>[^"]*)" "(?<agent>[^"]*)")?$`],
    compose: { msg: '{method} {path} → {status} · {bytes} B', app: 'http' },
    derive: ['httpStatusLevel'],
    mappings: {
      plain: { msg: { patterns: [
        { regex: R`→ 200\b`, replace: '→ 200 OK' }, { regex: R`→ 201\b`, replace: '→ 201 Created' },
        { regex: R`→ 304\b`, replace: '→ 304 Not Modified' }, { regex: R`→ 401\b`, replace: '→ 401 Unauthorized' },
        { regex: R`→ 403\b`, replace: '→ 403 Forbidden' }, { regex: R`→ 404\b`, replace: '→ 404 Not Found' },
        { regex: R`→ 500\b`, replace: '→ 500 Internal Server Error' }, { regex: R`→ 502\b`, replace: '→ 502 Bad Gateway' },
        { regex: R`→ 503\b`, replace: '→ 503 Service Unavailable' },
      ] } },
      emoji: { msg: { patterns: [
        { regex: R`^GET `, replace: '📥 GET ' }, { regex: R`^POST `, replace: '📤 POST ' },
        { regex: R`^PUT `, replace: '✏️ PUT ' }, { regex: R`^DELETE `, replace: '🗑️ DELETE ' },
        { regex: R`→ (2\d\d)`, replace: '→ ✅ $1' }, { regex: R`→ (3\d\d)`, replace: '→ ↪️ $1' },
        { regex: R`→ (4\d\d)`, replace: '→ ⚠️ $1' }, { regex: R`→ (5\d\d)`, replace: '→ 🔥 $1' },
      ] } },
    },
    samples: ['10.0.0.12 - alice [13/Nov/2026:09:12:05 +0000] "GET /api/items/42 HTTP/1.1" 404 512 "-" "curl/8.4.0"'],
  },
  {
    id: 'jvm', name: 'JVM (Log4j, Logback, Spring Boot)', kind: 'regex',
    patterns: [
      R`^(?<time>(?:\d{4}-\d{2}-\d{2}[ T])?\d{2}:\d{2}:\d{2}[.,]\d{3}) \[(?<thread>[^\]]+)\] (?<level>TRACE|DEBUG|INFO|WARN|WARNING|ERROR|FATAL|SEVERE|CONFIG|FINE|FINER|FINEST)\s+(?<app>\S+) - (?<msg>.*)$`,
      // Spring Boot 3 (`T`) and 2.x (space between date and time)
      R`^(?<time>\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}\S*)\s+(?<level>TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\s+(?<pid>\d+) --- (?:\[[^\]]*\] )?\[\s*(?<thread>[^\]]+)\] (?<app>\S+)\s+: (?<msg>.*)$`,
    ],
    transform: { level: 'levelAlias' },
    continuation: R`^(\s+at |\s*\.\.\. \d+ more|Caused by: |[\w.$]+(Exception|Error)(: |$))`,
    mappings: { emoji: { msg: { patterns: [{ regex: R`^Started `, replace: '🚀 Started ' }, { regex: R`(\w+Exception)`, replace: '💥 $1' }] } } },
    samples: [
      '2026-11-13 09:12:05,131 [http-nio-8080-exec-3] WARN  c.e.shop.OrderService - retry 1/3 for payment',
      '2026-11-13T09:12:05.200Z  INFO 4711 --- [shop] [           main] o.s.b.ShopApplication                    : Started ShopApplication in 3.2 seconds',
    ],
  },
  {
    id: 'python', name: 'Python logging', kind: 'regex',
    patterns: [
      R`^(?<time>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2},\d{3}) - (?<app>\S+) - (?<level>[A-Z]+) - (?<msg>.*)$`,
      R`^(?<level>DEBUG|INFO|WARNING|ERROR|CRITICAL):(?<app>[^:\s]+):(?<msg>.*)$`,
    ],
    transform: { level: 'levelAlias' },
    continuation: R`^(Traceback |  File |    |\w+(Error|Exception)\b)`,
    mappings: { emoji: { msg: { patterns: [{ regex: R`^Traceback`, replace: '💥 Traceback' }] } } },
    samples: [
      '2026-11-13 09:12:05,144 - app.db - WARNING - connection pool exhausted',
      'WARNING:root:disk quota at 87%',
    ],
  },
  {
    id: 'rust', name: 'Rust (tracing, env_logger)', kind: 'regex',
    patterns: [
      R`^(?<time>\d{4}-\d{2}-\d{2}T\S+)\s+(?<level>TRACE|DEBUG|INFO|WARN|ERROR) (?<app>[\w:]+): (?<msg>.*)$`,
      R`^\[(?<time>\S+) (?<level>TRACE|DEBUG|INFO|WARN|ERROR)\s+(?<app>[^\]\s]+)\] (?<msg>.*)$`,
    ],
    transform: { level: 'levelAlias' },
    mappings: { emoji: { app: { patterns: [{ regex: R`^`, replace: '🦀 ' }] } } },
    samples: [
      '2026-11-13T09:12:05.160123Z  INFO hyper::server: accepted connection',
      '[2026-11-13T09:12:05Z WARN  my_app::net] retry 2/5 after error',
    ],
  },
  {
    id: 'klog', name: 'Kubernetes klog / glog', kind: 'regex',
    patterns: [R`^(?<level>[IWEF])(?<date>\d{4}) (?<time>\d{2}:\d{2}:\d{2}\.\d+)\s+(?<thread>\d+) (?<file>[^:\s]+):(?<line>\d+)\] (?<msg>.*)$`],
    transform: { level: 'levelAlias' }, compose: { app: 'k8s' },
    mappings: { emoji: { app: { mode: 'replace', values: { k8s: '☸️ k8s' } } } },
    samples: ['E1113 09:12:05.169284      38 leaderelection.go:121] failed to renew lease: timeout'],
  },
  {
    id: 'logcat', name: 'Android logcat (threadtime)', kind: 'regex',
    patterns: [R`^(?<date>\d{2}-\d{2}) (?<time>\d{2}:\d{2}:\d{2}\.\d{3})\s+(?<pid>\d+)\s+(?<thread>\d+) (?<level>[VDIWEFA]) (?<app>[^:]+?)\s*: (?<msg>.*)$`],
    transform: { level: 'levelAlias' },
    mappings: { emoji: { app: { mode: 'replace', values: { ActivityManager: '📱 ActivityManager', WifiService: '📶 WifiService', BluetoothAdapter: '🔵 BluetoothAdapter', chromium: '🌐 chromium' } } } },
    samples: ['11-13 09:12:05.119  1432  1450 W WifiService: scan results: 7'],
  },
  {
    id: 'generic', name: 'Generic (timestamp + level)', kind: 'regex',
    patterns: [R`^(?<time>\d{4}[-/]\d{2}[-/]\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+\[?(?<level>TRACE|DEBUG|INFO|NOTICE|WARN(?:ING)?|ERROR|ERR|FATAL|CRITICAL|trace|debug|info|notice|warn(?:ing)?|error|err|fatal|critical)\]?\s*[:\-]?\s*(?<msg>.*)$`],
    transform: { level: 'levelAlias' },
    samples: ['2026-11-13 09:12:05.100 [WARN] free space low'],
  },
];

/** Sensible defaults for columns, facets and global emoji mappings. */
export const DEFAULT_CONFIG: LogbuchConfig = {
  defaultVariant: 'emoji',
  maxLines: 200_000,
  builtins: { generic: 'plain' },
  time: { display: 'source', sourceTimeZone: 'UTC', gapMs: 2000 },
  mappings: {
    '*': { duration: { decode: 'durationMs', mode: 'replace' } },
    emoji: { msg: { patterns: [
      { regex: R`\btook (\d+(?:\.\d+)?) ?ms\b`, replace: 'took ⏱️ $1 ms' },
      { regex: R`\bretry (\d+)\/(\d+)`, replace: '🔁 retry $1/$2' },
      { regex: R`\b(timed out|timeout)\b`, flags: 'i', replace: '⏳ $1' },
    ] } },
  },
  facets: [
    { field: 'fmt', label: 'Format' },
    { field: 'level', label: 'Level' },
    { field: 'app', label: 'Source', search: true },
    { field: 'host', label: 'Host', search: true },
    { field: 'thread', label: 'Thread', search: true },
    { field: 'file', label: 'File', search: true },
    { field: 'origin', label: 'Origin' },
    { field: 'span', label: 'Span' },
    { field: 'pattern', label: 'Message patterns', search: true },
  ],
  columns: [
    { field: 'time', label: 'Time', width: 190, render: 'time' },
    { field: 'level', label: 'Level', width: 56, render: 'badge' },
    { field: 'origin', label: 'Origin', width: 100, render: 'tag', visible: false },
    { field: 'fmt', label: 'Format', width: 92, render: 'tag' },
    { field: 'app', label: 'Source', width: 170, color: '#c39bff' },
    { field: 'thread', label: 'Thread', width: 110, color: '#8fb3d9' },
    { label: 'Location', template: '{file}:{line}', width: 170, render: 'location', color: '#7fc8c2' },
    { field: 'duration', label: 'Duration', width: 90, align: 'right', visible: false },
    { field: 'msg', label: 'Message', width: '1fr' },
  ],
  highlights: [{ field: 'level', regex: '^(ERROR|FATAL)$', background: 'rgba(255,107,107,.08)' }],
};

/**
 * Merge a user configuration over the defaults. Arrays (formats, columns, facets, …)
 * replace the defaults; objects (builtins, mappings, time) are merged one level deep.
 */
export function withDefaults(config: LogbuchConfig = {}, defaults: LogbuchConfig = DEFAULT_CONFIG): LogbuchConfig {
  const out: LogbuchConfig = { ...structuredClone(defaults), ...config };
  out.builtins = { ...defaults.builtins, ...config.builtins };
  out.time = { ...defaults.time, ...config.time };
  // facets/columns given by the user replace the defaults, but keep the generic extras available
  // (`{ field: 'pattern', hidden: true }` switches one of them off; hidden entries are removed)
  if (config.facets) for (const f of defaults.facets ?? []) if (['origin', 'span', 'pattern'].includes(f.field) && !config.facets.some((x) => x.field === f.field)) out.facets = [...out.facets!, f];
  if (out.facets?.some((f) => f.hidden)) out.facets = out.facets.filter((f) => !f.hidden);
  if (config.columns) {
    const extra = (defaults.columns ?? []).filter((c) => ['origin', 'duration'].includes(c.field ?? '') && !config.columns!.some((x) => x.field === c.field));
    if (extra.length) {
      const cols = [...out.columns!];
      const mi = cols.findIndex((c) => c.field === 'msg');
      cols.splice(mi < 0 ? cols.length : mi, 0, ...extra);
      out.columns = cols;
    }
  }
  if (config.mappings) {
    const m = structuredClone(defaults.mappings ?? {});
    for (const k of ['*', 'plain', 'emoji'] as const) {
      if (config.mappings[k]) m[k] = { ...(m[k] ?? {}), ...config.mappings[k] };
    }
    out.mappings = m;
  }
  return out;
}
