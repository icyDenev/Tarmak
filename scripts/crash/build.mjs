// Compiles crash.c, with drive.h in it, to WebAssembly and stores it as text in src/vehicles/crashCode.ts, so that the game needs
// neither a compiler to be built nor another file to be fetched. Run it after every change to either:
//   npm run crash:build        (needs clang and wasm-ld, version 16 or newer: apt install clang lld)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('crash.c', import.meta.url));
const target = fileURLToPath(new URL('../../src/vehicles/crashCode.ts', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'crash-'));
const build = (simd) => {
  const out = join(dir, 'crash.wasm');
  execFileSync('clang', ['--target=wasm32', '-O3', '-ffast-math', '-fno-finite-math-only', '-nostdlib', '-ffreestanding', '-fno-builtin-memset', '-fno-builtin-memcpy', '-Wall', '-Wextra', '-Werror', ...(simd ? ['-msimd128'] : []),
    '-Wl,--no-entry', '-Wl,--strip-all', '-Wl,-z,stack-size=8192', '-o', out, source], { stdio: 'inherit' });
  const code = readFileSync(out);
  console.log(simd ? 'with SIMD' : 'without  ', code.length, 'bytes');
  return code.toString('base64');
};
const hash = createHash('sha256').update(readFileSync(source)).update(readFileSync(new URL('drive.h', import.meta.url))).digest('hex');
writeFileSync(target, `// Made by scripts/crash/build.mjs from scripts/crash/crash.c and drive.h. Do not edit.
export const SOURCE = '${hash}';
export const SIMD = '${build(true)}';
export const PLAIN = '${build(false)}';
`);
rmSync(dir, { recursive: true });
