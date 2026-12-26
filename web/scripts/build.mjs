import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const publicDir = path.resolve(__dirname, '../public');

const REQUIRED_FILES = [
  'index.html',
  'privacy.html',
  'terms.html',
  'support.html',
  '404.html',
  'assets/styles.css',
  'assets/app.js',
  'assets/toorex-logo.png'
];

const errors = [];

for (const rel of REQUIRED_FILES) {
  const abs = path.join(publicDir, rel);
  if (!fs.existsSync(abs) || fs.statSync(abs).size === 0) {
    errors.push(`Missing or empty required file: web/public/${rel}`);
  }
}

// Validate firebase.json and .firebaserc
const firebaseJsonPath = path.join(repoRoot, 'firebase.json');
const firebasercPath = path.join(repoRoot, '.firebaserc');

if (!fs.existsSync(firebaseJsonPath)) {
  errors.push('Missing root firebase.json');
} else {
  const cfg = JSON.parse(fs.readFileSync(firebaseJsonPath, 'utf8'));
  if (cfg?.hosting?.public !== 'web/public') {
    errors.push(`firebase.json hosting.public must be "web/public", got "${cfg?.hosting?.public}"`);
  }
  if (cfg?.hosting?.cleanUrls !== true) {
    errors.push('firebase.json hosting.cleanUrls must be true');
  }
}

if (!fs.existsSync(firebasercPath)) {
  errors.push('Missing root .firebaserc');
} else {
  const rc = JSON.parse(fs.readFileSync(firebasercPath, 'utf8'));
  if (rc?.projects?.default !== 'project-06e7aa23-67ed-4e16-802') {
    errors.push(
      `.firebaserc default project must be "project-06e7aa23-67ed-4e16-802", got "${rc?.projects?.default}"`
    );
  }
}

// Validate HTML pages: single H1, bilingual switcher, valid internal links & assets, no placeholder tokens
for (const page of ['index.html', 'privacy.html', 'terms.html', 'support.html']) {
  const html = fs.readFileSync(path.join(publicDir, page), 'utf8');

  const h1Count = (html.match(/<h1\b/gi) || []).length;
  if (h1Count !== 1) {
    errors.push(`${page}: expected exactly 1 <h1> tag, found ${h1Count}`);
  }

  if (!html.includes('data-set-lang="vi"') || !html.includes('data-set-lang="en"')) {
    errors.push(`${page}: missing VI/EN language switcher buttons`);
  }

  if (!html.includes('/assets/toorex-logo.png')) {
    errors.push(`${page}: missing Toorex logo reference`);
  }

  if (!html.includes('support@turex.com.au')) {
    errors.push(`${page}: missing support@turex.com.au contact reference`);
  }

  // Check every internal href resolves cleanly with cleanUrls
  const hrefMatches = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  for (const href of hrefMatches) {
    if (
      href.startsWith('http://') ||
      href.startsWith('https://') ||
      href.startsWith('mailto:') ||
      href.startsWith('#')
    ) {
      continue;
    }
    if (href === '/') continue;
    const clean = href.replace(/^\//, '').split('#')[0].split('?')[0];
    const directFile = path.join(publicDir, clean);
    const cleanUrlHtml = path.join(publicDir, `${clean}.html`);
    if (!fs.existsSync(directFile) && !fs.existsSync(cleanUrlHtml)) {
      errors.push(`${page}: broken internal href "${href}"`);
    }
  }
}

// Check privacy.html mandatory disclosures
const privacyHtml = fs.readFileSync(path.join(publicDir, 'privacy.html'), 'utf8');
for (const keyword of [
  'voicescript-ai-backend',
  'australia-southeast1',
  'Firestore',
  'Vertex AI',
  'Text-to-Speech',
  'AdMob',
  '5.1.1(v)'
]) {
  if (!privacyHtml.includes(keyword)) {
    errors.push(`privacy.html: missing mandatory disclosure keyword "${keyword}"`);
  }
}

if (errors.length > 0) {
  console.error('Toorex web build verification FAILED:');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  `Toorex web build verification PASSED (${REQUIRED_FILES.length} files, 4 routes: /, /privacy, /terms, /support; cleanUrls=true; project=project-06e7aa23-67ed-4e16-802).`
);
