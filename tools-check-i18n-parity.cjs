// tools-check-i18n-parity.cjs
//
// Verifies that the Vietnamese and English translation files contain the
// same set of keys. Run from the repo root with:
//
//   node tools-check-i18n-parity.cjs
//
// Exits with code 0 when the two files agree, non-zero otherwise.

const fs = require('fs');
const path = require('path');

const VI = path.join(__dirname, 'apps', 'mobile', 'assets', 'translations', 'vi-VN.json');
const EN = path.join(__dirname, 'apps', 'mobile', 'assets', 'translations', 'en-US.json');

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function flatten(obj, prefix = '', out = new Set()) {
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      flatten(v, next, out);
    } else {
      out.add(next);
    }
  }
  return out;
}

function main() {
  if (!fs.existsSync(VI) || !fs.existsSync(EN)) {
    console.error('Missing translation files:', VI, EN);
    process.exit(2);
  }
  const viKeys = flatten(readJson(VI));
  const enKeys = flatten(readJson(EN));

  const missingInEn = [...viKeys].filter((k) => !enKeys.has(k));
  const missingInVi = [...enKeys].filter((k) => !viKeys.has(k));

  if (missingInEn.length === 0 && missingInVi.length === 0) {
    console.log(
      `OK — vi-VN.json and en-US.json share ${viKeys.size} keys (in sync).`
    );
    process.exit(0);
  }

  if (missingInEn.length > 0) {
    console.error('Keys missing from en-US.json:');
    for (const k of missingInEn) console.error('  -', k);
  }
  if (missingInVi.length > 0) {
    console.error('Keys missing from vi-VN.json:');
    for (const k of missingInVi) console.error('  -', k);
  }
  process.exit(1);
}

main();