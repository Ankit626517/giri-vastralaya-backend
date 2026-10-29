import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const srcDir = path.resolve(__dirname, '../../src');

function getAllJsFiles(dir) {
  let results = [];
  const list = fs.readdirSync(dir);
  for (const file of list) {
    const fullPath = path.join(dir, file);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      results = results.concat(getAllJsFiles(fullPath));
    } else if (file.endsWith('.js')) {
      results.push(fullPath);
    }
  }
  return results;
}

test('Guard: stock choke point integrity - no code outside product-stock-service.js writes variant stock directly', () => {
  const files = getAllJsFiles(srcDir);
  const stockWritePatterns = [
    /variants\.\$\.stock/,
    /\$set:\s*\{[^}]*variants\.\$\.stock/,
    /\$inc:\s*\{[^}]*variants\.\$\.stock/,
    /\b(variant|v|ev)\.stock\s*=(?!=)/,
  ];

  const unauthorizedWrites = [];

  for (const file of files) {
    const relativePath = path.relative(srcDir, file).replace(/\\/g, '/');

    // product-stock-service.js is the designated single stock choke point
    if (relativePath === 'services/product-stock-service.js') {
      continue;
    }

    const content = fs.readFileSync(file, 'utf8');
    const lines = content.split('\n');

    lines.forEach((line, index) => {
      // Ignore comment lines
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*')) {
        return;
      }

      for (const pattern of stockWritePatterns) {
        if (pattern.test(line)) {
          unauthorizedWrites.push({
            file: `src/${relativePath}`,
            line: index + 1,
            code: trimmed,
          });
        }
      }
    });
  }

  assert.deepEqual(
    unauthorizedWrites,
    [],
    `Direct variant stock mutations detected outside product-stock-service.js: ${JSON.stringify(
      unauthorizedWrites,
      null,
      2,
    )}`,
  );
});
