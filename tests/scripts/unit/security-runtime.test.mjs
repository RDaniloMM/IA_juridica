import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const manifest = (path) => JSON.parse(read(path));

test('el runtime ejecutado es Bun 1.x y mantiene Brotli funcional', () => {
  assert.ok(process.versions.bun, 'Debe ejecutarse bajo el runtime de Bun');
  const input = Buffer.from('Comprobación de compresión segura: español y quechua.');
  assert.deepEqual(brotliDecompressSync(brotliCompressSync(input)), input);
});

test('ambos proyectos declaran Bun como packageManager', () => {
  for (const path of ['package.json', 'frontend/package.json']) {
    assert.match(manifest(path).packageManager, /^bun@1\./);
  }
});

test('ambas etapas Docker del frontend usan la imagen oficial de Bun', () => {
  const stages = read('frontend/Dockerfile').match(/^FROM .+$/gm);
  assert.deepEqual(stages, [
    'FROM oven/bun:1-alpine AS builder',
    'FROM oven/bun:1-alpine AS runtime',
  ]);
});

test('Next y las transitivas de desarrollo conservan sus parches de seguridad', () => {
  const next = manifest('frontend/package.json').dependencies.next;
  assert.match(next, /^\d+\.\d+\.\d+$/, 'Next debe fijarse a una versión estable');
  const [major, minor, patch] = next.split('.').map(Number);
  assert.ok(major > 16 || (major === 16 && (minor > 4 || (minor === 4 && patch >= 3))),
    `Next ${next} está por debajo del mínimo 16.4.3`);
  const overrides = manifest('package.json').overrides;
  assert.equal(overrides['shell-quote'], '1.11.0');
  assert.equal(overrides['undici'], '7.30.1');
});
