// Example decoder for a custom binary storage format (".lrec", "LREC" record files).
//
// Use it in the browser:   import lrec from './lrec-decoder.mjs'; Logbuch.registerDecoder(lrec);
// Use it in VS Code:       "decoders": ["decoders/lrec-decoder.mjs"] in logbuch.config.json (trusted workspaces)
//
// File layout (little endian):
//   "LREC"  u8 version (1)  u8 hostLength  host (UTF-8)
//   records: u32 seconds  u16 milliseconds  u8 level  u8 sensor  f32 value  u16 messageLength  message (UTF-8)
//
// The decoder turns every record into a JSON line, which the built-in "JSON Lines" format parses
// (time, level, hostname, logger, msg – plus "value", which logbuch.config.json charts).

const LEVELS = ['debug', 'info', 'warn', 'error', 'fatal'];

/** @type {import('@logbuch/core').InputDecoder} */
export default {
  id: 'lrec',
  name: 'LREC sensor records (.lrec)',
  test: (name, head) => head[0] === 0x4c && head[1] === 0x52 && head[2] === 0x45 && head[3] === 0x43, // "LREC"
  decode(name, data) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const utf8 = new TextDecoder();
    if (data[4] !== 1) throw new Error(`${name}: LREC version ${data[4]} is not supported`);
    const hostLength = data[5];
    const host = utf8.decode(data.subarray(6, 6 + hostLength));
    const lines = [];
    let p = 6 + hostLength;
    while (p + 14 <= data.length) {
      const ms = view.getUint32(p, true) * 1000 + view.getUint16(p + 4, true);
      const level = LEVELS[data[p + 6]] ?? 'info';
      const sensor = data[p + 7];
      const value = Math.round(view.getFloat32(p + 8, true) * 100) / 100;
      const length = view.getUint16(p + 12, true);
      const msg = utf8.decode(data.subarray(p + 14, p + 14 + length));
      p += 14 + length;
      lines.push(JSON.stringify({ time: new Date(ms).toISOString(), level, hostname: host, logger: `sensor-${sensor}`, msg, value }));
    }
    return [{ name: name.replace(/\.lrec$/i, '.log'), text: lines.join('\n') + '\n' }];
  },
};
