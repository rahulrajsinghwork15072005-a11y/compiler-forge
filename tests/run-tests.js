#!/usr/bin/env node
'use strict';
const { execSync } = require('child_process');
const path = require('path');

console.log('='.repeat(60));
console.log(' Compiler Forge — Node Unit Tests (browser+Worker+Node via UMD) ');
console.log('='.repeat(60));

let failed = false;
for (const file of ['engine.test.js', 'backend.test.js']) {
  console.log(`\n${'='.repeat(60)}`);
  console.log(` Running ${file}`);
  console.log('='.repeat(60));
  try {
    execSync(`node "${path.join(__dirname, file)}"`, { stdio: 'inherit', shell: true });
  } catch (e) {
    console.error(`✗ ${file} FAILED`);
    failed = true;
  }
}

console.log('\n' + '='.repeat(60));
if (failed) {
  console.error(' Some tests FAILED ✗');
  process.exit(1);
} else {
  console.log(' All tests PASSED ✔ — engine + backend verified');
  console.log('='.repeat(60));
}
