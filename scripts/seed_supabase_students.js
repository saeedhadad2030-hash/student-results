const fs = require('fs');
const path = require('path');

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function getHeaders(apiKey, extra = {}) {
  const headers = {
    apikey: apiKey,
    'Content-Type': 'application/json',
    ...extra,
  };
  if (!apiKey.startsWith('sb_')) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

function studentToRow(s) {
  return {
    id: s.id,
    roll_no: Number(s.roll_no) || 0,
    year: s.year,
    name_en: s.name_en || '',
    name_ar: s.name_ar || '',
    gender: s.gender || 'ذكر',
    national_id_hash: s.national_id_hash || '',
    last5: s.last5 || '',
    last4: s.last4 || (s.last5 ? s.last5.slice(-4) : ''),
    birth_date: s.birth_date || '',
    login_code: s.login_code || (s.last5 ? `ips@${s.last5}` : ''),
    status: s.status || 'enrolled',
    has_duplicate_code: Boolean(s.has_duplicate_code),
    duplicate_count: Number(s.duplicate_count) || 1,
    collision_ids: Array.isArray(s.collision_ids) ? s.collision_ids : [],
    subjects: Array.isArray(s.subjects) ? s.subjects : [],
    overall: s.overall || {},
    terms: s.terms || {},
    is_published: s.is_published !== false,
    updated_at: s.updated_at || new Date().toISOString(),
  };
}

async function main() {
  loadEnvLocal();

  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '').trim();
  const overwrite = process.argv.includes('--overwrite');

  if (!url || !key) {
    console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment / .env.local.');
    process.exit(1);
  }

  const studentsPath = path.join(process.cwd(), 'src', 'data', 'students.json');
  const students = JSON.parse(fs.readFileSync(studentsPath, 'utf-8'));
  const rows = students.map(studentToRow);

  console.log(`Seeding ${rows.length} students into ${url}/rest/v1/students (overwrite=${overwrite})...`);

  const batchSize = 50;
  for (let i = 0; i < rows.length; i += batchSize) {
    const batch = rows.slice(i, i + batchSize);
    const res = await fetch(`${url}/rest/v1/students?on_conflict=id`, {
      method: 'POST',
      headers: getHeaders(key, {
        Prefer: overwrite
          ? 'resolution=merge-duplicates,return=minimal'
          : 'resolution=ignore-duplicates,return=minimal',
      }),
      body: JSON.stringify(batch),
    });

    if (!res.ok) {
      const text = await res.text();
      console.error(`Batch ${i + 1}-${i + batch.length} failed (HTTP ${res.status}): ${text}`);
      process.exit(1);
    }
    console.log(`  Uploaded rows ${i + 1}-${i + batch.length}`);
  }

  const countRes = await fetch(`${url}/rest/v1/students?select=id`, {
    method: 'HEAD',
    headers: getHeaders(key, { Prefer: 'count=exact' }),
  });

  if (countRes.ok) {
    const range = countRes.headers.get('content-range') || '';
    console.log(`Done! Supabase students content-range: ${range}`);
  } else {
    console.log('Done! (Could not read final count header.)');
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
