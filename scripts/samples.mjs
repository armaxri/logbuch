// Deterministic sample log generators used by gen-samples.mjs and the live writer.

export function createGenerator(seed = 42, startMs = Date.UTC(2026, 10, 13, 9, 12, 5, 41), options = {}) {
  let a = seed;
  const rnd = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let now = startMs;
  let seq = 1000;
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const num = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
  const p = (n, w = 2) => String(n).padStart(w, '0');
  const d = () => new Date(now);
  const iso = () => d().toISOString();
  const hms = () => `${p(d().getUTCHours())}:${p(d().getUTCMinutes())}:${p(d().getUTCSeconds())}`;
  const ms = () => p(d().getUTCMilliseconds(), 3);
  const ymd = () => `${d().getUTCFullYear()}-${p(d().getUTCMonth() + 1)}-${p(d().getUTCDate())}`;
  const mon = () => ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d().getUTCMonth()];
  const day = () => p(d().getUTCDate());
  const mmdd = () => `${p(d().getUTCMonth() + 1)}${day()}`;
  const lvl = () => pick(['INFO', 'INFO', 'INFO', 'DEBUG', 'DEBUG', 'WARN', 'ERROR', 'TRACE']);

  // Measured values of the gateway samples: smooth curves over time plus a little noise, different per host.
  // They do not use rnd(), so the line sequence of every sample file stays the same.
  const noise = () => { const x = Math.sin(seq * 12.9898) * 43758.5453; return x - Math.floor(x) - 0.5; };
  const secs = () => now / 1000;
  const wave = (period, phase = 0) => Math.sin((2 * Math.PI * secs()) / period + phase);
  const hostNo = (host) => (host === 'gw-02' ? 1 : 0);
  const values = {
    temperature: (k) => {
      // gw-02 heats up for a few seconds every minute
      const bump = k ? 4.5 * Math.exp(-((((secs() % 60) - 20) / 5) ** 2)) : 0;
      return (21 + 2.5 * k + 1.4 * wave(20, k) + bump + 0.3 * noise()).toFixed(1);
    },
    humidity: (k) => Math.round(48 - 7 * k + 4 * wave(30, 2 * k) + noise()),
    took: () => Math.round((seq % 53 === 0 ? 1400 : 180) + 140 * Math.abs(wave(15)) + 60 * noise()),
    queue: () => Math.max(0, Math.round(250 + 220 * wave(45) + 30 * noise())),
  };
  // uplink of each gateway runs through a 40 s cycle; gw-02 comes back from OFFLINE without reconnecting first
  const uplink = (k) => {
    const ph = (secs() + 13 * k) % 40;
    if (ph < 25) return 'ONLINE';
    if (ph < 29) return 'DEGRADED';
    if (ph < 32) return 'RECONNECTING';
    if (ph < 36) return 'OFFLINE';
    return k ? 'ONLINE' : 'RECONNECTING';
  };

  const gen = {
    jsonl: () => [rnd() < 0.6
      ? JSON.stringify({ time: iso(), level: lvl().toLowerCase(), logger: pick(['api', 'db', 'auth']), msg: pick(['request completed', 'request failed', 'pool exhausted, retry 2/5', 'cache miss']), reqId: `r-${num(1000, 9999)}`, durationMs: num(2, 900) })
      : JSON.stringify({ level: pick([30, 30, 20, 40, 50]), time: now, pid: 4711, hostname: 'gw-01', name: 'worker', msg: pick(['job started', 'job took 85 ms', 'job timeout']) })],
    logfmt: () => [`ts=${iso()} level=${lvl().toLowerCase()} logger=${pick(['scheduler', 'store', 'http'])} msg="${pick(['tick', 'compaction done', 'request took 41 ms', 'queue depth high'])}" duration=${num(1, 500)}ms`],
    syslog5424: () => [`<${pick([30, 31, 28, 27, 86, 38])}>1 ${iso()} gw-01 ${pick(['sshd', 'systemd', 'dockerd', 'CRON'])} ${num(100, 9999)} - - ${pick(['Started Daily apt download activities.', 'container health check passed', 'pam_unix(cron:session): session opened', 'Connection closed by 10.0.0.12 port 51122'])}`],
    syslog3164: () => [`${rnd() < 0.5 ? `<${pick([38, 86, 30, 27])}>` : ''}${mon()} ${day()} ${hms()} gw-01 ${pick(['sshd', 'CRON', 'kernel', 'systemd'])}[${num(100, 9999)}]: ${pick(['Accepted publickey for deploy from 10.0.0.5 port 50122', 'Failed password for invalid user admin from 203.0.113.7 port 4411', 'usb 1-1: new high-speed USB device number 4', 'Reached target Timers.'])}`],
    clf: () => [`${pick(['10.0.0.5', '10.0.0.12', '203.0.113.7'])} - ${pick(['-', 'alice'])} [${day()}/${mon()}/${d().getUTCFullYear()}:${hms()} +0000] "${pick(['GET', 'GET', 'GET', 'POST', 'PUT', 'DELETE'])} ${pick(['/', '/api/items', '/api/items/42', '/login', '/static/app.js'])} HTTP/1.1" ${pick([200, 200, 200, 201, 304, 401, 404, 500, 503])} ${num(0, 48000)} "-" "${pick(['curl/8.4.0', 'Mozilla/5.0'])}"`],
    jvm: () => {
      const out = [rnd() < 0.75
        ? `${ymd()} ${hms()},${ms()} [${pick(['main', 'http-nio-8080-exec-3', 'scheduling-1'])}] ${lvl().padEnd(5)} ${pick(['c.e.shop.OrderService', 'c.e.shop.Repo', 'o.h.SQL'])} - ${pick(['order 4711 stored', 'slow query took 812 ms', 'retry 1/3 for payment', 'cache refreshed'])}`
        : `${iso()}  ${pick(['INFO', 'WARN'])} 4711 --- [shop] [           main] o.s.b.ShopApplication                    : ${pick(['Started ShopApplication in 3.2 seconds', 'Tomcat started on port 8080'])}`];
      if (rnd() < 0.08) out.push(`${ymd()} ${hms()},${ms()} [main] ERROR c.e.shop.OrderService - payment failed`, 'java.lang.IllegalStateException: card declined', '\tat com.example.shop.Payment.charge(Payment.java:88)', '\tat com.example.shop.OrderService.place(OrderService.java:42)', '\t... 12 more');
      return out;
    },
    python: () => {
      const out = [rnd() < 0.75
        ? `${ymd()} ${hms()},${ms()} - ${pick(['app.api', 'app.db', 'uvicorn.error'])} - ${pick(['INFO', 'INFO', 'DEBUG', 'WARNING', 'ERROR'])} - ${pick(['GET /health 200', 'connection pool size 10', 'request took 23 ms', 'worker timeout'])}`
        : `${pick(['WARNING', 'INFO'])}:${pick(['root', 'app.tasks'])}:${pick(['disk quota at 87%', 'task finished'])}`];
      if (rnd() < 0.06) out.push('Traceback (most recent call last):', '  File "app/tasks.py", line 31, in run', '    result = compute(x)', 'ZeroDivisionError: division by zero');
      return out;
    },
    rust: () => [rnd() < 0.6
      ? `${iso().replace('Z', '123Z')}  ${lvl().padStart(5)} ${pick(['logbuch::parser', 'hyper::server', 'tokio::runtime'])}: ${pick(['parsed chunk of 4096 lines', 'accepted connection', 'worker took 3 ms'])}`
      : `[${iso().slice(0, 19)}Z ${lvl().padEnd(5)} ${pick(['my_app::net', 'my_app'])}] ${pick(['listening on 0.0.0.0:3000', 'retry 2/5 after error'])}`],
    klog: () => [`${pick(['I', 'I', 'W', 'E'])}${mmdd()} ${hms()}.${ms()}${num(100, 999)} ${String(num(1, 40)).padStart(7)} ${pick(['controller.go', 'reflector.go', 'leaderelection.go'])}:${num(20, 60)}] ${pick(['Successfully synced', 'Watch close - *v1.Pod total 12 items received', 'failed to renew lease: timeout'])}`],
    logcat: () => [`${p(d().getUTCMonth() + 1)}-${day()} ${hms()}.${ms()} ${String(num(800, 2400)).padStart(5)} ${String(num(800, 2600)).padStart(5)} ${pick(['I', 'D', 'W', 'E', 'V'])} ${pick(['ActivityManager', 'WifiService', 'BluetoothAdapter', 'chromium'])}: ${pick(['Start proc 2210:com.example/u0a12', 'scan results: 7', 'getBleEnabledState() ON', 'Displayed com.example/.Main: +412ms'])}`],
    generic: () => [`${ymd()} ${hms()}.${ms()} [${pick(['INFO', 'WARN', 'ERROR'])}] ${pick(['backup finished', 'backup took 8123 ms', 'free space low'])}`],

    // custom format of the custom-format workspace: <verbosity> <level> <node> <module> <time> <thread> <file>:<line> | <msg>
    gateway: () => {
      if (rnd() < 0.04) {
        const head = `DUMP BEGIN ${iso()} ${pick(['0x10', '0x21'])}`;
        pick(['RUNNING', 'DEGRADED']); num(0, 512); // keep the random sequence of the sample files
        const queue = values.queue();
        return [head, `  state=${queue > 420 ? 'DEGRADED' : 'RUNNING'} queue=${queue}`, `  peers=${num(1, 9)} uptime=${num(100, 9999)}s`, 'DUMP END'];
      }
      const [mod, thread, file] = pick([
        ['0x10', 'io-worker', 'src/storage/cache.c'], ['0x11', 'net-io', 'src/net/socket.c'],
        ['0x20', 'poller', 'src/sensors/poll.c'], ['0x21', 'mqtt-client', 'src/mqtt/client.c'], ['0x40', 'uploader', 'src/sync/upload.c'],
      ]);
      const msg = pick({
        '0x10': ['cache warmed: 1532 entries', 'journal replay complete', 'disk quota at 87%'],
        '0x11': ['listening on 0.0.0.0:8443', 'peer reset connection, retry 1/5', 'connect to upstream timed out'],
        '0x20': ['read temperature={T}C humidity={H}%', 'i2c bus 1 addr 0x77 nack', 'sensor calibrated'],
        '0x21': ['[mqtt] connected to broker', '[mqtt] subscribe home/+/temperature', '[mqtt] outbound queue full, message dropped'],
        '0x40': ['uploaded batch of 64 records, took {MS} ms', 'upload rejected: HTTP 503, retry 2/5', 'sync complete'],
      }[mod]);
      const verb = pick(['D', 'I', 'I']), level = pick(['S', 'I', 'I', 'I', 'W', 'E', 'D']), picked = pick(['gw-01', 'gw-02']);
      const host = options.host ?? picked, k = hostNo(host);
      const up = uplink(k);
      const phaseMsg = {
        '0x11': { ONLINE: 'listening on 0.0.0.0:8443', DEGRADED: 'listening on 0.0.0.0:8443', RECONNECTING: 'peer reset connection, retry 1/5', OFFLINE: 'connect to upstream timed out' },
        '0x21': { DEGRADED: '[mqtt] subscribe home/+/temperature', RECONNECTING: '[mqtt] subscribe home/+/temperature', OFFLINE: '[mqtt] subscribe home/+/temperature' },
        '0x40': { DEGRADED: 'upload rejected: HTTP 503, retry 2/5', RECONNECTING: 'upload queued, waiting for uplink', OFFLINE: 'upload queued, waiting for uplink' },
      }[mod]?.[up];
      const text = (phaseMsg ?? (mod === '0x40' && msg.includes('HTTP 503') ? 'sync complete' : msg)).replace('{T}', values.temperature(k)).replace('{H}', values.humidity(k)).replace('{MS}', values.took());
      return [`${verb} ${level} ${host} ${mod} ${iso()} <${thread}> ${file}:${num(5, 60)} | ${text}`];
    },
  };

  return {
    formats: Object.keys(gen).filter((k) => k !== 'gateway'),
    /** Lines for one record of the given generator (advances the clock). */
    next(kind) {
      now += rnd() < 0.05 ? num(200, 1500) : num(0, 12);
      seq++;
      return gen[kind]();
    },
    nextMixed(kinds) { return this.next(pick(kinds)); },
    setNow(ms) { now = ms; },
  };
}

export const PREAMBLE = ['=== bootloader v2.4.1 ===', 'Mounting /data ............ ok', '', 'Starting services ......... ok (412 ms)', 'state: BOOT -> INIT -> RUNNING'];
