// Read-only: finds the protobuf FileDescriptorProto blobs for sc/game/telemetry/v1 embedded in StarCitizen.exe
// and prints their messages, fields, enums and services. Nothing is written to the game folder.
// Usage: node scripts/extract-telemetry-schema.mjs <StarCitizen.exe> [--out <dir>]
// Without --out it only prints; with --out the dump and the raw descriptors go to <dir>/docs/design/flight-hud/.
import fs from 'node:fs';
import path from 'node:path';
import descriptor from 'protobufjs/ext/descriptor/index.js';
const args = process.argv.slice(2);
const outAt = args.indexOf('--out');
const outDir = outAt === -1 ? null : args[outAt + 1];
if (outAt !== -1 && !outDir) { console.error('--out needs a directory'); process.exit(1); }
const exe = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
if (!exe) { console.error('usage: extract-telemetry-schema.mjs <StarCitizen.exe> [--out <dir>]'); process.exit(1); }
const buf = fs.readFileSync(exe);
const needle = Buffer.from('sc/game/telemetry/v1/');
function varint(b, p) { let r = 0, s = 0, c; do { if (p >= b.length || s > 35) return null; c = b[p++]; r += (c & 0x7f) * Math.pow(2, s); s += 7; } while (c & 0x80); return [r, p]; }
// walk top-level fields of a FileDescriptorProto; stop at the first thing that cannot be one
function blobEnd(b, start) {
  let p = start, last = start, seen = 0;
  while (p < b.length) {
    const t = varint(b, p); if (!t) break; const field = Math.floor(t[0] / 8), wt = t[0] % 8;
    if (field < 1 || field > 14) break;
    if (wt === 2) { const l = varint(b, t[1]); if (!l || l[0] > 4e6 || l[1] + l[0] > b.length) break; p = l[1] + l[0]; }
    else if (wt === 0) { const v = varint(b, t[1]); if (!v) break; p = v[1]; }
    else break;
    last = p; seen++;
    if (seen > 5000) break;
  }
  return last;
}
const designDir = outDir ? path.join(path.resolve(outDir), 'docs', 'design', 'flight-hud') : null;
if (designDir) fs.mkdirSync(designDir, { recursive: true });
const found = new Map();
let at = 0;
while ((at = buf.indexOf(needle, at)) !== -1) {
  // a descriptor starts 0x0A <len> <name>; name ends with .proto
  const start = at - 2;
  if (start >= 0 && buf[start] === 0x0a) {
    const len = buf[start + 1], name = buf.toString('latin1', at, at + len);
    if (name.endsWith('.proto') && /^[\w\/.]+$/.test(name)) {
      const end = blobEnd(buf, start);
      if (end - start > len + 20) {
        try {
          const fd = descriptor.FileDescriptorProto.decode(buf.subarray(start, end));
          if (!found.has(name) || (end - start) > found.get(name).size) found.set(name, { fd, size: end - start, start });
        } catch (e) { /* not a descriptor */ }
      }
    }
  }
  at += needle.length;
}
const T = { 1: 'double', 2: 'float', 3: 'int64', 4: 'uint64', 5: 'int32', 8: 'bool', 9: 'string', 11: 'message', 12: 'bytes', 13: 'uint32', 14: 'enum' };
const out = [];
function msg(m, ind) {
  out.push(ind + 'message ' + m.name);
  for (const f of m.field || []) out.push(ind + '  ' + (f.label === 3 ? 'repeated ' : f.proto3Optional ? 'optional ' : '') + (f.typeName ? f.typeName.replace(/^\.sc\.game\.telemetry\.v1\./, '') : T[f.type] || 't' + f.type) + ' ' + f.name + ' = ' + f.number);
  for (const e of m.enumType || []) out.push(ind + '  enum ' + e.name + ' { ' + e.value.map(v => v.name.replace(/^[A-Z_]*?_(?=[A-Z]+(_[A-Z]+)*$)/, '') + '=' + v.number).join(', ') + ' }');
  for (const n of m.nestedType || []) msg(n, ind + '  ');
}
for (const [name, { fd, size, start }] of found) {
  out.push('', '=== ' + name + '  (' + size + ' bytes at 0x' + start.toString(16) + ', package ' + fd.package + ')');
  for (const e of fd.enumType || []) out.push('enum ' + e.name + ' { ' + e.value.map(v => v.name + '=' + v.number).join(', ') + ' }');
  for (const m of fd.messageType || []) msg(m, '');
  for (const s of fd.service || []) { out.push('service ' + s.name); for (const m of s.method || []) out.push('  rpc ' + m.name + '(' + m.inputType + ') returns (' + (m.serverStreaming ? 'stream ' : '') + m.outputType + ')'); }
  if (outDir) fs.writeFileSync(path.join(designDir, name.replace(/\//g, '_') + '.desc.bin'), buf.subarray(start, start + size));
}
if (outDir) fs.writeFileSync(path.join(designDir, 'schema-' + path.basename(path.dirname(path.dirname(exe))) + '.txt'), out.join('\n'));
console.log('descriptors found:', [...found.keys()].join(', ') || 'none');
console.log(out.join('\n'));
