const { copyFileSync, mkdirSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');

const root = resolve(__dirname, '..');
const output = join(root, 'dist', 'vercel');
const assets = [
  'index.html',
  'style.css',
  'app.js',
  'admin.css',
  'admin.js',
  'sw.js',
  'manifest.webmanifest',
  'firebase-config.js',
  'push-functions/schedule.js',
  'push-functions/study.js',
  'icons/favicon-16.png',
  'icons/favicon-32.png',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/kakao-login.svg',
  'icons/kakao-mark.svg',
  'icons/google-g.png',
  'fonts/noto-sans-kr-titles.woff2',
  'fonts/OFL.txt',
];

for (const asset of assets) {
  const target = join(output, asset);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(join(root, asset), target);
}

if (process.env.VERCEL_ENV === 'production') {
  const { verifyProductionAccess } = require('../server/management.cjs');
  verifyProductionAccess(process.env.VERCEL_OIDC_TOKEN).then(() => {
    process.stdout.write('Haru management connection verified.\n');
  }).catch(error => {
    process.stderr.write('Haru management connection failed: ' + (error.code || error.name) + '\n');
    process.exitCode = 1;
  });
}
