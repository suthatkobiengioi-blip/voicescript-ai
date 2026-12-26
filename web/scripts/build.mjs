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
  'app.html',
  'admin.html',
  '404.html',
  'assets/styles.css',
  'assets/app.js',
  'assets/app-client.css',
  'assets/app-client.js',
  'assets/admin.css',
  'assets/admin.js',
  'assets/toorex-logo.png'
];

const PUBLIC_PAGES = ['index.html', 'privacy.html', 'terms.html', 'support.html'];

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

// Validate public pages: single H1, bilingual switcher, valid internal links, and ZERO /admin exposure
for (const page of PUBLIC_PAGES) {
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

  if (!html.includes('support@toorex.com.au')) {
    errors.push(`${page}: missing support@toorex.com.au contact reference`);
  }

  if (/href="\/admin\b/i.test(html)) {
    errors.push(`${page}: MUST NOT expose /admin link on public pages`);
  }

  if (html.includes('admin-alerts-card') || html.includes('/api/admin/alerts')) {
    errors.push(`${page}: MUST NOT expose admin anomaly alerts on public pages`);
  }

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

// Validate index.html exposes /app CTA
const indexHtml = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
if (!indexHtml.includes('href="/app"')) {
  errors.push('index.html: missing CTA link href="/app"');
}

// Validate app.html (Toorex Web App /app)
const appHtml = fs.readFileSync(path.join(publicDir, 'app.html'), 'utf8');
if (!appHtml.includes('/assets/app-client.css') || !appHtml.includes('/assets/app-client.js')) {
  errors.push('app.html: missing /assets/app-client.css or /assets/app-client.js');
}
if (!appHtml.includes('data-set-lang="vi"') || !appHtml.includes('data-set-lang="en"')) {
  errors.push('app.html: missing VI/EN switcher');
}
if (/href="\/admin\b/i.test(appHtml)) {
  errors.push('app.html: MUST NOT expose /admin link');
}
if (appHtml.includes('admin-alerts-card') || appHtml.includes('/api/admin/alerts')) {
  errors.push('app.html: MUST NOT expose admin anomaly alerts');
}
for (const step of ['login', 'register', 'email_otp', 'totp_2fa', 'authenticated']) {
  if (!appHtml.includes(`data-auth-step="${step}"`)) {
    errors.push(`app.html: missing data-auth-step="${step}" container`);
  }
}
const appClientCss = fs.readFileSync(path.join(publicDir, 'assets/app-client.css'), 'utf8');
if (!appClientCss.includes('[hidden]') || !appClientCss.includes('.alert-banner:empty')) {
  errors.push('app-client.css: must enforce [hidden] and .alert-banner:empty display:none guardrails');
}

// Validate admin.html: noindex meta tag, bilingual switcher, assets, and auth step markers
const adminHtml = fs.readFileSync(path.join(publicDir, 'admin.html'), 'utf8');
if (!/<meta\s+name="robots"\s+content="noindex,\s*nofollow"\s*\/?>/i.test(adminHtml)) {
  errors.push('admin.html: missing <meta name="robots" content="noindex, nofollow" />');
}
if (!adminHtml.includes('/assets/admin.css') || !adminHtml.includes('/assets/admin.js')) {
  errors.push('admin.html: missing /assets/admin.css or /assets/admin.js');
}
if (!adminHtml.includes('id="admin-alerts-card"')) {
  errors.push('admin.html: missing #admin-alerts-card Anomaly Alerts section');
}
if (!adminHtml.includes('data-set-lang="vi"') || !adminHtml.includes('data-set-lang="en"')) {
  errors.push('admin.html: missing VI/EN switcher');
}
for (const step of ['credentials', 'email_otp', 'totp_2fa', 'authenticated']) {
  if (!adminHtml.includes(`data-auth-step="${step}"`)) {
    errors.push(`admin.html: missing data-auth-step="${step}" container`);
  }
}
const adminCss = fs.readFileSync(path.join(publicDir, 'assets/admin.css'), 'utf8');
if (!adminCss.includes('[hidden]') || !adminCss.includes('.alert-banner:empty')) {
  errors.push('admin.css: must enforce [hidden] and .alert-banner:empty display:none guardrails');
}

// Validate privacy.html mandatory disclosures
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
  `Toorex web build verification PASSED (${REQUIRED_FILES.length} files, routes: /, /app, /privacy, /terms, /support, /admin [noindex]; zero /admin links on public pages; cleanUrls=true).`
);
