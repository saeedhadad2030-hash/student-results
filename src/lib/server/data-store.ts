import fs from 'fs';
import path from 'path';
import {
  StudentRecord,
  UnmatchedRecord,
  MatchingStats,
  SubjectResult,
  OverallResult,
  DisplaySettings,
} from '@/types';

// Path to bundled private datasets
const DATA_DIR = path.join(process.cwd(), 'src', 'data');
const STUDENTS_FILE = path.join(DATA_DIR, 'students.json');
const UNMATCHED_FILE = path.join(DATA_DIR, 'unmatched.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

// In-memory cache for fast lookups & serverless state
let cachedStudents: StudentRecord[] | null = null;
let cachedUnmatched: UnmatchedRecord[] | null = null;
let cachedSettings: DisplaySettings | null = null;

function loadData() {
  if (!cachedStudents) {
    try {
      if (fs.existsSync(STUDENTS_FILE)) {
        const raw = fs.readFileSync(STUDENTS_FILE, 'utf-8');
        cachedStudents = JSON.parse(raw);
      } else {
        cachedStudents = [];
      }
    } catch (err) {
      console.error('Error loading students data:', err);
      cachedStudents = [];
    }
  }

  if (!cachedUnmatched) {
    try {
      if (fs.existsSync(UNMATCHED_FILE)) {
        const raw = fs.readFileSync(UNMATCHED_FILE, 'utf-8');
        cachedUnmatched = JSON.parse(raw);
      } else {
        cachedUnmatched = [];
      }
    } catch (err) {
      console.error('Error loading unmatched data:', err);
      cachedUnmatched = [];
    }
  }
}

function persistStudents(): boolean {
  if (!cachedStudents) return false;
  try {
    fs.writeFileSync(STUDENTS_FILE, JSON.stringify(cachedStudents, null, 2), 'utf-8');
    return true;
  } catch (err) {
    console.error('Failed to persist student changes to disk:', err);
    return false;
  }
}

interface SupabaseStudentRow {
  id: string;
  roll_no: number;
  year: StudentRecord['year'];
  name_en: string;
  name_ar: string;
  gender: StudentRecord['gender'];
  national_id_hash: string;
  last5: string;
  last4: string;
  birth_date: string;
  login_code: string;
  status: string;
  has_duplicate_code: boolean;
  duplicate_count: number;
  collision_ids: string[];
  subjects: SubjectResult[];
  overall: OverallResult;
  terms: StudentRecord['terms'];
  is_published: boolean;
  updated_at?: string;
}

function isMissingTableError(status: number, body: string): boolean {
  return (
    status === 404 &&
    (body.includes('PGRST205') || body.includes('Could not find the table'))
  );
}

function rowToStudent(row: SupabaseStudentRow): StudentRecord {
  const last5 = row.last5 || '';
  return {
    id: row.id,
    roll_no: Number(row.roll_no) || 0,
    year: row.year,
    name_en: row.name_en || '',
    name_ar: row.name_ar || '',
    gender: row.gender || 'ذكر',
    national_id_hash: row.national_id_hash || '',
    last5,
    last4: row.last4 || last5.slice(-4),
    birth_date: row.birth_date || '',
    login_code: row.login_code || (last5 ? `ips@${last5}` : ''),
    status: row.status || 'enrolled',
    has_duplicate_code: Boolean(row.has_duplicate_code),
    duplicate_count: Number(row.duplicate_count) || 1,
    collision_ids: Array.isArray(row.collision_ids) ? row.collision_ids : [],
    subjects: Array.isArray(row.subjects) ? row.subjects : [],
    overall: row.overall || {
      total_marks: null,
      max_total: 0,
      percentage: null,
      grade: null,
      is_absent: false,
      is_error: false,
    },
    terms: row.terms && typeof row.terms === 'object' ? row.terms : {},
    is_published: row.is_published !== false,
    updated_at: row.updated_at,
  };
}

function studentToRow(s: StudentRecord): SupabaseStudentRow {
  const last5 = (s.last5 || '').trim();
  return {
    id: s.id,
    roll_no: Number(s.roll_no) || 0,
    year: s.year,
    name_en: s.name_en || '',
    name_ar: s.name_ar || '',
    gender: s.gender || 'ذكر',
    national_id_hash: s.national_id_hash || '',
    last5,
    last4: s.last4 || last5.slice(-4),
    birth_date: s.birth_date || '',
    login_code: s.login_code || (last5 ? `ips@${last5}` : ''),
    status: s.status || 'enrolled',
    has_duplicate_code: Boolean(s.has_duplicate_code),
    duplicate_count: Number(s.duplicate_count) || 1,
    collision_ids: Array.isArray(s.collision_ids) ? s.collision_ids : [],
    subjects: Array.isArray(s.subjects) ? s.subjects : [],
    overall: s.overall,
    terms: s.terms && typeof s.terms === 'object' ? s.terms : {},
    is_published: s.is_published !== false,
    updated_at: s.updated_at || new Date().toISOString(),
  };
}

const YEAR_ORDER: Record<string, number> = {
  'Year 1': 1,
  'Year 2': 2,
  'Year 3': 3,
  'Year 4': 4,
};

function sortStudents(list: StudentRecord[]): StudentRecord[] {
  return [...list].sort((a, b) => {
    const ya = YEAR_ORDER[a.year] ?? 99;
    const yb = YEAR_ORDER[b.year] ?? 99;
    if (ya !== yb) return ya - yb;
    if ((a.roll_no || 0) !== (b.roll_no || 0)) return (a.roll_no || 0) - (b.roll_no || 0);
    return a.name_en.localeCompare(b.name_en);
  });
}

const DEFAULT_SETTINGS: DisplaySettings = {
  isPublished: true,
  showMarks: true,
  showPercentage: true,
  showGrade: true,
  showOverall: true,
  activeTerm: 'Final Examination',
  availableTerms: ['Mid-term Examination', 'Final Examination'],
};

interface SupabaseSettingsRow {
  id: number;
  is_published: boolean;
  show_marks: boolean;
  show_percentage: boolean;
  show_grade: boolean;
  show_overall: boolean;
  active_term: string;
  available_terms: string[];
  updated_at?: string;
}

function getSupabaseConfig(): { url: string; key: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '').trim();
  if (!url || !key) return null;
  return { url, key };
}

function getSupabaseHeaders(apiKey: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: apiKey,
    'Content-Type': 'application/json',
    ...extra,
  };
  if (!apiKey.startsWith('sb_')) {
    headers['Authorization'] = `Bearer ${apiKey}`;
  }
  return headers;
}

function rowToSettings(row: SupabaseSettingsRow): DisplaySettings {
  return {
    isPublished: Boolean(row.is_published),
    showMarks: Boolean(row.show_marks),
    showPercentage: Boolean(row.show_percentage),
    showGrade: Boolean(row.show_grade),
    showOverall: Boolean(row.show_overall),
    activeTerm: typeof row.active_term === 'string' && row.active_term ? row.active_term : DEFAULT_SETTINGS.activeTerm,
    availableTerms:
      Array.isArray(row.available_terms) && row.available_terms.length > 0
        ? row.available_terms
        : DEFAULT_SETTINGS.availableTerms,
  };
}

function settingsToRow(settings: DisplaySettings): SupabaseSettingsRow {
  return {
    id: 1,
    is_published: Boolean(settings.isPublished),
    show_marks: Boolean(settings.showMarks),
    show_percentage: Boolean(settings.showPercentage),
    show_grade: Boolean(settings.showGrade),
    show_overall: Boolean(settings.showOverall),
    active_term: settings.activeTerm || DEFAULT_SETTINGS.activeTerm,
    available_terms:
      Array.isArray(settings.availableTerms) && settings.availableTerms.length > 0
        ? settings.availableTerms
        : DEFAULT_SETTINGS.availableTerms,
    updated_at: new Date().toISOString(),
  };
}

function readLocalSettings(): DisplaySettings {
  if (!cachedSettings) {
    try {
      if (fs.existsSync(SETTINGS_FILE)) {
        cachedSettings = {
          ...DEFAULT_SETTINGS,
          ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf-8')),
        };
      }
    } catch (e) {
      console.error('Error reading settings file:', e);
    }
    if (!cachedSettings) {
      cachedSettings = { ...DEFAULT_SETTINGS };
    }
  }
  return cachedSettings;
}

export function getDisplaySettings(): DisplaySettings {
  return readLocalSettings();
}

export async function fetchDisplaySettings(): Promise<DisplaySettings> {
  const sb = getSupabaseConfig();
  if (!sb) {
    return readLocalSettings();
  }

  try {
    const res = await fetch(`${sb.url}/rest/v1/app_settings?id=eq.1&select=*`, {
      method: 'GET',
      headers: getSupabaseHeaders(sb.key),
      cache: 'no-store',
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error('Supabase fetchDisplaySettings failed:', res.status, errText);
      return readLocalSettings();
    }

    const rows = (await res.json()) as SupabaseSettingsRow[];
    if (Array.isArray(rows) && rows.length > 0) {
      const settings = rowToSettings(rows[0]);
      cachedSettings = settings;
      return settings;
    }

    // No row yet — return defaults (will be created on first save)
    return readLocalSettings();
  } catch (err) {
    console.error('Supabase fetchDisplaySettings error:', err);
    return readLocalSettings();
  }
}

export async function saveDisplaySettings(updates: Partial<DisplaySettings>): Promise<DisplaySettings> {
  const current = await fetchDisplaySettings();
  const next: DisplaySettings = {
    isPublished: updates.isPublished !== undefined ? Boolean(updates.isPublished) : current.isPublished,
    showMarks: updates.showMarks !== undefined ? Boolean(updates.showMarks) : current.showMarks,
    showPercentage: updates.showPercentage !== undefined ? Boolean(updates.showPercentage) : current.showPercentage,
    showGrade: updates.showGrade !== undefined ? Boolean(updates.showGrade) : current.showGrade,
    showOverall: updates.showOverall !== undefined ? Boolean(updates.showOverall) : current.showOverall,
    activeTerm: updates.activeTerm !== undefined ? String(updates.activeTerm) : current.activeTerm,
    availableTerms:
      Array.isArray(updates.availableTerms) && updates.availableTerms.length > 0
        ? updates.availableTerms
        : current.availableTerms,
  };

  const sb = getSupabaseConfig();
  if (sb) {
    const res = await fetch(`${sb.url}/rest/v1/app_settings?on_conflict=id`, {
      method: 'POST',
      headers: getSupabaseHeaders(sb.key, {
        Prefer: 'resolution=merge-duplicates,return=representation',
      }),
      body: JSON.stringify(settingsToRow(next)),
      cache: 'no-store',
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error('Supabase saveDisplaySettings failed:', res.status, errText);
      throw new Error(`Failed to save settings to Supabase (HTTP ${res.status}).`);
    }

    const rows = (await res.json()) as SupabaseSettingsRow[];
    const saved = Array.isArray(rows) && rows.length > 0 ? rowToSettings(rows[0]) : next;
    cachedSettings = saved;
    return saved;
  }

  // On Vercel without Supabase env vars, disk is read-only — fail loudly instead of faking success.
  if (process.env.VERCEL) {
    throw new Error('Supabase is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel.');
  }

  // Local development fallback
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2), 'utf-8');
  cachedSettings = next;
  return next;
}

export function updateDisplaySettings(updates: Partial<DisplaySettings>): DisplaySettings {
  const current = readLocalSettings();
  cachedSettings = {
    ...current,
    ...updates,
  };
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(cachedSettings, null, 2), 'utf-8');
  } catch (e) {
    console.error('Failed to write settings file:', e);
  }
  return cachedSettings;
}

async function fetchAllStudentsFromSupabase(sb: { url: string; key: string }): Promise<StudentRecord[]> {
  const allRows: SupabaseStudentRow[] = [];
  const pageSize = 500;
  let offset = 0;

  while (true) {
    const res = await fetch(
      `${sb.url}/rest/v1/students?select=*&order=id.asc&limit=${pageSize}&offset=${offset}`,
      {
        method: 'GET',
        headers: getSupabaseHeaders(sb.key),
        cache: 'no-store',
      }
    );

    if (!res.ok) {
      const errText = await res.text();
      if (isMissingTableError(res.status, errText)) {
        const err = new Error('Supabase table "public.students" does not exist yet. Run supabase/students_table.sql first.');
        (err as any).code = 'MISSING_STUDENTS_TABLE';
        throw err;
      }
      throw new Error(`Failed to fetch students from Supabase (HTTP ${res.status}): ${errText}`);
    }

    const batch = (await res.json()) as SupabaseStudentRow[];
    allRows.push(...batch);
    if (batch.length < pageSize) break;
    offset += pageSize;
  }

  const students = sortStudents(allRows.map(rowToStudent));
  recomputeDuplicates(students);
  return students;
}

async function fetchStudentsByLast5FromSupabase(
  sb: { url: string; key: string },
  digits: string
): Promise<StudentRecord[]> {
  const encoded = encodeURIComponent(digits);
  const res = await fetch(`${sb.url}/rest/v1/students?last5=eq.${encoded}&select=*`, {
    method: 'GET',
    headers: getSupabaseHeaders(sb.key),
    cache: 'no-store',
  });

  if (!res.ok) {
    const errText = await res.text();
    if (isMissingTableError(res.status, errText)) {
      const err = new Error('Supabase table "public.students" does not exist yet. Run supabase/students_table.sql first.');
      (err as any).code = 'MISSING_STUDENTS_TABLE';
      throw err;
    }
    throw new Error(`Failed to query students by code (HTTP ${res.status}): ${errText}`);
  }

  const rows = (await res.json()) as SupabaseStudentRow[];
  return rows.map(rowToStudent);
}

async function syncDuplicateFlagsForLast5(sb: { url: string; key: string }, codes: string[]): Promise<void> {
  const uniqueCodes = Array.from(new Set(codes.map((c) => c.trim()).filter((c) => /^\d{5}$/.test(c))));
  for (const code of uniqueCodes) {
    const group = await fetchStudentsByLast5FromSupabase(sb, code);
    const ids = group.map((s) => s.id);
    const isDup = ids.length > 1;
    await Promise.all(
      group.map(async (s) => {
        const collisionIds = ids.filter((cid) => cid !== s.id);
        const same =
          s.has_duplicate_code === isDup &&
          s.duplicate_count === ids.length &&
          JSON.stringify(s.collision_ids || []) === JSON.stringify(collisionIds);
        if (same) return;

        const res = await fetch(`${sb.url}/rest/v1/students?id=eq.${encodeURIComponent(s.id)}`, {
          method: 'PATCH',
          headers: getSupabaseHeaders(sb.key, { Prefer: 'return=minimal' }),
          body: JSON.stringify({
            has_duplicate_code: isDup,
            duplicate_count: ids.length,
            collision_ids: collisionIds,
          }),
          cache: 'no-store',
        });
        if (!res.ok) {
          console.error(`Failed to sync duplicate metadata for ${s.id}:`, res.status, await res.text());
        }
      })
    );
  }
}

export async function fetchAllStudents(): Promise<StudentRecord[]> {
  const sb = getSupabaseConfig();
  if (!sb) {
    loadData();
    return sortStudents(cachedStudents || []);
  }

  try {
    return await fetchAllStudentsFromSupabase(sb);
  } catch (err: any) {
    if (err?.code === 'MISSING_STUDENTS_TABLE') {
      console.error('Supabase students table missing — falling back to bundled students.json for read:', err.message);
      loadData();
      return sortStudents(cachedStudents || []);
    }
    throw err;
  }
}

export async function fetchStudentById(id: string): Promise<StudentRecord | null> {
  const sb = getSupabaseConfig();
  if (!sb) {
    return getStudentById(id);
  }

  try {
    const res = await fetch(`${sb.url}/rest/v1/students?id=eq.${encodeURIComponent(id)}&select=*`, {
      method: 'GET',
      headers: getSupabaseHeaders(sb.key),
      cache: 'no-store',
    });

    if (!res.ok) {
      const errText = await res.text();
      if (isMissingTableError(res.status, errText)) {
        console.error('Supabase students table missing — falling back to bundled students.json for read.');
        return getStudentById(id);
      }
      throw new Error(`Failed to fetch student from Supabase (HTTP ${res.status}): ${errText}`);
    }

    const rows = (await res.json()) as SupabaseStudentRow[];
    return rows.length > 0 ? rowToStudent(rows[0]) : null;
  } catch (err) {
    console.error('Supabase fetchStudentById error:', err);
    throw err;
  }
}

export async function lookupByLoginCodeAsync(code: string): Promise<LoginLookupResult> {
  const sb = getSupabaseConfig();
  if (!sb) {
    return lookupByLoginCode(code);
  }

  const normalized = code.trim().toLowerCase();
  const digits = normalized.startsWith('ips@') ? normalized.replace('ips@', '') : normalized;
  if (!/^\d{5}$/.test(digits)) {
    return { status: 'not_found' };
  }

  let matches: StudentRecord[];
  try {
    matches = await fetchStudentsByLast5FromSupabase(sb, digits);
  } catch (err: any) {
    if (err?.code === 'MISSING_STUDENTS_TABLE') {
      console.error('Supabase students table missing — falling back to bundled students.json for login.');
      return lookupByLoginCode(code);
    }
    throw err;
  }

  if (matches.length === 0) return { status: 'not_found' };
  if (matches.length === 1) return { status: 'found', student: matches[0] };

  return {
    status: 'collision',
    count: matches.length,
    candidates: matches.map((m) => ({
      id: m.id,
      year: m.year,
      name_en_masked: maskName(m.name_en),
    })),
  };
}

export async function verifySecondaryLoginAsync(
  code: string,
  year: string,
  birthDateOrLast4: string
): Promise<StudentRecord | null> {
  const sb = getSupabaseConfig();
  if (!sb) {
    return verifySecondaryLogin(code, year, birthDateOrLast4);
  }

  const digits = code.trim().toLowerCase().replace('ips@', '');
  if (!/^\d{5}$/.test(digits)) return null;

  let candidates: StudentRecord[];
  try {
    candidates = await fetchStudentsByLast5FromSupabase(sb, digits);
  } catch (err: any) {
    if (err?.code === 'MISSING_STUDENTS_TABLE') {
      console.error('Supabase students table missing — falling back to bundled students.json for secondary login.');
      return verifySecondaryLogin(code, year, birthDateOrLast4);
    }
    throw err;
  }

  return matchSecondaryCandidate(candidates, year, birthDateOrLast4);
}

function matchSecondaryCandidate(
  candidates: StudentRecord[],
  year: string,
  birthDateOrLast4: string
): StudentRecord | null {
  const cleanInput = birthDateOrLast4.trim().replace(/\//g, '-');

  for (const c of candidates) {
    if (c.year.toLowerCase() === year.trim().toLowerCase()) {
      if (c.birth_date === cleanInput) {
        return c;
      }
      const parts = (c.birth_date || '').split('-');
      if (parts.length === 3) {
        const ddmmyyyy = `${parts[2]}-${parts[1]}-${parts[0]}`;
        if (ddmmyyyy === cleanInput) {
          return c;
        }
      }
      const candidatesInSameYear = candidates.filter(
        (cand) => cand.year.toLowerCase() === year.trim().toLowerCase()
      );
      if (candidatesInSameYear.length === 1) {
        return c;
      }
    }
  }

  return null;
}

export async function createStudent(newStudent: {
  name_en: string;
  name_ar?: string;
  year: 'Year 1' | 'Year 2' | 'Year 3' | 'Year 4';
  last5: string;
  gender?: 'ذكر' | 'أنثى' | 'Male' | 'Female';
  birth_date?: string;
  roll_no?: number;
  subjects?: SubjectResult[];
  overall?: OverallResult;
}): Promise<{ success: boolean; student?: StudentRecord; error?: string; status?: number }> {
  const sb = getSupabaseConfig();
  if (!sb) {
    if (process.env.VERCEL) {
      return {
        success: false,
        status: 500,
        error: 'Supabase is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel.',
      };
    }
    const res = addStudent(newStudent);
    return res.success ? res : { ...res, status: 400 };
  }

  const last5 = (newStudent.last5 || '').trim();
  if (!/^\d{5}$/.test(last5)) {
    return {
      success: false,
      status: 400,
      error: 'Student login code must be exactly 5 digits (e.g. 12345)',
    };
  }
  if (!newStudent.name_en?.trim()) {
    return { success: false, status: 400, error: 'English name is required.' };
  }

  const existingAll = await fetchAllStudentsFromSupabase(sb);
  const yearNum = newStudent.year.replace('Year ', '');
  const id = `Year${yearNum}_${Date.now()}`;
  const roll_no = newStudent.roll_no || existingAll.filter((s) => s.year === newStudent.year).length + 1;
  const built = buildDefaultSubjectsAndOverall(newStudent.year, newStudent.subjects, newStudent.overall);

  const record: StudentRecord = {
    id,
    roll_no,
    year: newStudent.year,
    name_en: newStudent.name_en.trim(),
    name_ar: newStudent.name_ar?.trim() || '',
    gender: newStudent.gender || 'ذكر',
    national_id_hash: '',
    last5,
    last4: last5.slice(-4),
    birth_date: newStudent.birth_date || '',
    login_code: `ips@${last5}`,
    status: 'enrolled',
    has_duplicate_code: false,
    duplicate_count: 1,
    collision_ids: [],
    subjects: built.subjects,
    overall: built.overall,
    terms: {
      'Mid-term Examination': { subjects: built.subjects, overall: built.overall },
      'Final Examination': { subjects: built.subjects, overall: built.overall },
    },
    is_published: true,
    updated_at: new Date().toISOString(),
  };

  const res = await fetch(`${sb.url}/rest/v1/students`, {
    method: 'POST',
    headers: getSupabaseHeaders(sb.key, { Prefer: 'return=representation' }),
    body: JSON.stringify(studentToRow(record)),
    cache: 'no-store',
  });

  if (!res.ok) {
    const errText = await res.text();
    if (isMissingTableError(res.status, errText)) {
      throw new Error('Supabase table "public.students" does not exist yet. Run supabase/students_table.sql first.');
    }
    throw new Error(`Failed to add student in Supabase (HTTP ${res.status}): ${errText}`);
  }

  await syncDuplicateFlagsForLast5(sb, [last5]);
  const created = await fetchStudentById(id);
  return { success: true, student: created || record };
}

export async function saveStudentUpdates(
  id: string,
  updates: Partial<StudentRecord>
): Promise<{ success: boolean; student?: StudentRecord; error?: string; status?: number }> {
  const sb = getSupabaseConfig();
  if (!sb) {
    if (process.env.VERCEL) {
      return {
        success: false,
        status: 500,
        error: 'Supabase is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel.',
      };
    }
    const ok = updateStudent(id, updates);
    if (!ok) {
      return { success: false, status: 404, error: 'Student not found' };
    }
    return { success: true, student: getStudentById(id) || undefined };
  }

  const getRes = await fetch(`${sb.url}/rest/v1/students?id=eq.${encodeURIComponent(id)}&select=*`, {
    method: 'GET',
    headers: getSupabaseHeaders(sb.key),
    cache: 'no-store',
  });

  if (!getRes.ok) {
    const errText = await getRes.text();
    if (isMissingTableError(getRes.status, errText)) {
      throw new Error('Supabase table "public.students" does not exist yet. Run supabase/students_table.sql first.');
    }
    throw new Error(`Failed to load student from Supabase (HTTP ${getRes.status}): ${errText}`);
  }

  const existingRows = (await getRes.json()) as SupabaseStudentRow[];
  if (!Array.isArray(existingRows) || existingRows.length === 0) {
    return { success: false, status: 404, error: 'Student not found' };
  }

  const current = rowToStudent(existingRows[0]);
  const nextLast5 = updates.last5 !== undefined ? String(updates.last5).trim() : current.last5;
  if (!/^\d{5}$/.test(nextLast5)) {
    return {
      success: false,
      status: 400,
      error: 'Student login code must be exactly 5 digits (e.g. 12345)',
    };
  }

  const merged: StudentRecord = {
    ...current,
    ...updates,
    id: current.id,
    last5: nextLast5,
    last4: nextLast5.slice(-4),
    login_code: `ips@${nextLast5}`,
    updated_at: new Date().toISOString(),
  };

  const patchRes = await fetch(`${sb.url}/rest/v1/students?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: getSupabaseHeaders(sb.key, { Prefer: 'return=representation' }),
    body: JSON.stringify(studentToRow(merged)),
    cache: 'no-store',
  });

  if (!patchRes.ok) {
    const errText = await patchRes.text();
    throw new Error(`Failed to save student changes to Supabase (HTTP ${patchRes.status}): ${errText}`);
  }

  const savedRows = (await patchRes.json()) as SupabaseStudentRow[];
  let savedStudent = savedRows.length > 0 ? rowToStudent(savedRows[0]) : merged;

  if (nextLast5 !== current.last5) {
    await syncDuplicateFlagsForLast5(sb, [current.last5, nextLast5]);
    const refreshed = await fetchStudentById(id);
    if (refreshed) savedStudent = refreshed;
  }

  return { success: true, student: savedStudent };
}

export async function removeStudent(
  id: string
): Promise<{ success: boolean; error?: string; status?: number }> {
  const sb = getSupabaseConfig();
  if (!sb) {
    if (process.env.VERCEL) {
      return {
        success: false,
        status: 500,
        error: 'Supabase is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Vercel.',
      };
    }
    const res = deleteStudent(id);
    return res.success ? res : { ...res, status: 404 };
  }

  const existing = await fetchStudentById(id);
  if (!existing) {
    return { success: false, status: 404, error: 'Student not found' };
  }

  const res = await fetch(`${sb.url}/rest/v1/students?id=eq.${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getSupabaseHeaders(sb.key, { Prefer: 'return=minimal' }),
    cache: 'no-store',
  });

  if (!res.ok) {
    const errText = await res.text();
    if (isMissingTableError(res.status, errText)) {
      throw new Error('Supabase table "public.students" does not exist yet. Run supabase/students_table.sql first.');
    }
    throw new Error(`Failed to delete student from Supabase (HTTP ${res.status}): ${errText}`);
  }

  await syncDuplicateFlagsForLast5(sb, [existing.last5]);
  return { success: true };
}

function buildDefaultSubjectsAndOverall(
  year: StudentRecord['year'],
  subjects?: SubjectResult[],
  overall?: OverallResult
): { subjects: SubjectResult[]; overall: OverallResult } {
  if (subjects && subjects.length > 0 && overall) {
    return { subjects, overall };
  }

  const yearDefaults: Record<string, { maxTotal: number; subs: { name: string; max: number }[] }> = {
    'Year 1': { maxTotal: 120, subs: [{ name: 'English', max: 30 }, { name: 'Maths', max: 50 }, { name: 'Science', max: 25 }, { name: 'Arabic', max: 15 }] },
    'Year 2': { maxTotal: 125, subs: [{ name: 'English', max: 35 }, { name: 'Maths', max: 40 }, { name: 'Science', max: 35 }, { name: 'Arabic', max: 15 }] },
    'Year 3': { maxTotal: 165, subs: [{ name: 'English', max: 40 }, { name: 'Maths', max: 60 }, { name: 'Science', max: 40 }, { name: 'Arabic', max: 25 }] },
    'Year 4': { maxTotal: 230, subs: [{ name: 'English', max: 40 }, { name: 'Maths', max: 60 }, { name: 'Science', max: 40 }, { name: 'Second L', max: 30 }, { name: 'Social', max: 30 }, { name: 'Arabic', max: 30 }] },
  };

  const config = yearDefaults[year] || yearDefaults['Year 1'];
  return {
    subjects: config.subs.map((s) => ({
      subject: s.name,
      max_marks: s.max,
      mark: null,
      percentage: null,
      grade: null,
      is_absent: false,
    })),
    overall: {
      total_marks: null,
      max_total: config.maxTotal,
      percentage: null,
      grade: null,
      is_absent: false,
      is_error: false,
    },
  };
}

export function buildMatchingStats(
  all: StudentRecord[],
  displaySettings: DisplaySettings
): MatchingStats {
  loadData();
  const unmatched = cachedUnmatched || [];

  const years: Record<string, { total: number; matched: number; absent: number }> = {
    'Year 1': { total: 0, matched: 0, absent: 0 },
    'Year 2': { total: 0, matched: 0, absent: 0 },
    'Year 3': { total: 0, matched: 0, absent: 0 },
    'Year 4': { total: 0, matched: 0, absent: 0 },
  };

  let absentCount = 0;
  for (const s of all) {
    if (years[s.year]) {
      years[s.year].total += 1;
      years[s.year].matched += 1;
      const ov = (s.terms && s.terms[displaySettings.activeTerm]?.overall) || s.overall;
      if (ov.is_absent || ov.total_marks === 'Absent') {
        years[s.year].absent += 1;
        absentCount += 1;
      }
    }
  }

  const codeCounts: Record<string, number> = {};
  for (const s of all) {
    codeCounts[s.login_code] = (codeCounts[s.login_code] || 0) + 1;
  }
  const duplicateCodeCount = Object.values(codeCounts).filter((c) => c > 1).length;

  return {
    totalStudents: all.length + unmatched.filter((u) => u.type === 'excel_only').length,
    totalResults: all.length + unmatched.filter((u) => u.type === 'pdf_only').length,
    matchedCount: all.length,
    unmatchedCount: unmatched.length,
    duplicateCodeCount,
    absentCount,
    isPublished: displaySettings.isPublished,
    years,
  };
}

export function getAllStudents(): StudentRecord[] {
  loadData();
  return cachedStudents || [];
}

export function getUnmatchedRecords(): UnmatchedRecord[] {
  loadData();
  return cachedUnmatched || [];
}

export function isResultsPublished(): boolean {
  return getDisplaySettings().isPublished;
}

export function setResultsPublished(published: boolean): void {
  updateDisplaySettings({ isPublished: published });
}

export type LoginLookupResult =
  | { status: 'found'; student: StudentRecord }
  | { status: 'collision'; count: number; candidates: { id: string; year: string; name_en_masked: string }[] }
  | { status: 'not_found' };

/**
 * Look up student strictly by 5-digit login code: "ips@12345" or "12345"
 * Last 4 digits are rejected per user instruction.
 */
export function lookupByLoginCode(code: string): LoginLookupResult {
  loadData();
  const normalized = code.trim().toLowerCase();

  // Extract the digits: either "ips@12345" or "12345"
  let digits = normalized;
  if (normalized.startsWith('ips@')) {
    digits = normalized.replace('ips@', '');
  }

  // Strict 5 digits only
  if (!/^\d{5}$/.test(digits)) {
    return { status: 'not_found' };
  }

  const all = cachedStudents || [];
  // Match by exact last 5 digits or full code
  const matches = all.filter((s) => {
    return s.last5 === digits || s.login_code.toLowerCase() === `ips@${digits}`;
  });

  if (matches.length === 0) {
    return { status: 'not_found' };
  }

  if (matches.length === 1) {
    return { status: 'found', student: matches[0] };
  }

  // Duplicate collision detected!
  return {
    status: 'collision',
    count: matches.length,
    candidates: matches.map((m) => ({
      id: m.id,
      year: m.year,
      name_en_masked: maskName(m.name_en),
    })),
  };
}

/**
 * Secondary verification for students who share duplicate codes
 * Allows specifying Academic Year and Birth Date (YYYY-MM-DD or DD/MM/YYYY)
 */
export function verifySecondaryLogin(
  code: string,
  year: string,
  birthDateOrLast4: string
): StudentRecord | null {
  loadData();
  const normalizedCode = code.trim().toLowerCase();
  let digits = normalizedCode.replace('ips@', '');

  // Strict 5 digits
  if (!/^\d{5}$/.test(digits)) {
    return null;
  }

  const all = cachedStudents || [];
  const candidates = all.filter(
    (s) => s.last5 === digits || s.login_code.toLowerCase() === `ips@${digits}`
  );

  const cleanInput = birthDateOrLast4.trim().replace(/\//g, '-');

  for (const c of candidates) {
    if (c.year.toLowerCase() === year.trim().toLowerCase()) {
      // Check birth date match
      if (c.birth_date === cleanInput) {
        return c;
      }
      // Or birth date in DD-MM-YYYY format
      const parts = c.birth_date.split('-'); // [YYYY, MM, DD]
      if (parts.length === 3) {
        const ddmmyyyy = `${parts[2]}-${parts[1]}-${parts[0]}`;
        if (ddmmyyyy === cleanInput) {
          return c;
        }
      }
      // If candidate matched year and there are only candidates in different years
      const candidatesInSameYear = candidates.filter(
        (cand) => cand.year.toLowerCase() === year.trim().toLowerCase()
      );
      if (candidatesInSameYear.length === 1) {
        return c;
      }
    }
  }

  return null;
}

export function getStudentById(id: string): StudentRecord | null {
  loadData();
  const all = cachedStudents || [];
  return all.find((s) => s.id === id) || null;
}

function recomputeDuplicates(all: StudentRecord[]) {
  const counts: Record<string, string[]> = {};
  for (const s of all) {
    if (!s.last5) continue;
    if (!counts[s.last5]) counts[s.last5] = [];
    counts[s.last5].push(s.id);
  }

  for (const s of all) {
    const matchingIds = (s.last5 && counts[s.last5]) || [];
    s.duplicate_count = matchingIds.length;
    s.has_duplicate_code = matchingIds.length > 1;
    s.collision_ids = matchingIds.filter((cid) => cid !== s.id);
  }
}

export function addStudent(newStudent: {
  name_en: string;
  name_ar?: string;
  year: 'Year 1' | 'Year 2' | 'Year 3' | 'Year 4';
  last5: string;
  gender?: 'ذكر' | 'أنثى' | 'Male' | 'Female';
  birth_date?: string;
  roll_no?: number;
  subjects?: SubjectResult[];
  overall?: OverallResult;
}): { success: boolean; student?: StudentRecord; error?: string } {
  loadData();
  if (!cachedStudents) cachedStudents = [];

  const last5 = newStudent.last5.trim();
  if (!/^\d{5}$/.test(last5)) {
    return { success: false, error: 'Student login code must be exactly 5 digits (e.g. 12345)' };
  }

  if (!newStudent.name_en?.trim()) {
    return { success: false, error: 'English name is required.' };
  }

  const yearNum = newStudent.year.replace('Year ', '');
  const id = `Year${yearNum}_${Date.now()}`;
  const roll_no = newStudent.roll_no || (cachedStudents.filter((s) => s.year === newStudent.year).length + 1);

  let subjects = newStudent.subjects;
  let overall = newStudent.overall;

  if (!subjects || subjects.length === 0) {
    const yearDefaults: Record<string, { maxTotal: number; subs: { name: string; max: number }[] }> = {
      'Year 1': { maxTotal: 120, subs: [{ name: 'English', max: 30 }, { name: 'Maths', max: 50 }, { name: 'Science', max: 25 }, { name: 'Arabic', max: 15 }] },
      'Year 2': { maxTotal: 125, subs: [{ name: 'English', max: 35 }, { name: 'Maths', max: 40 }, { name: 'Science', max: 35 }, { name: 'Arabic', max: 15 }] },
      'Year 3': { maxTotal: 165, subs: [{ name: 'English', max: 40 }, { name: 'Maths', max: 60 }, { name: 'Science', max: 40 }, { name: 'Arabic', max: 25 }] },
      'Year 4': { maxTotal: 230, subs: [{ name: 'English', max: 40 }, { name: 'Maths', max: 60 }, { name: 'Science', max: 40 }, { name: 'Second L', max: 30 }, { name: 'Social', max: 30 }, { name: 'Arabic', max: 30 }] },
    };

    const config = yearDefaults[newStudent.year] || yearDefaults['Year 1'];
    subjects = config.subs.map((s) => ({
      subject: s.name,
      max_marks: s.max,
      mark: null,
      percentage: null,
      grade: null,
      is_absent: false,
    }));
    overall = {
      total_marks: null,
      max_total: config.maxTotal,
      percentage: null,
      grade: null,
      is_absent: false,
      is_error: false,
    };
  }

  const record: StudentRecord = {
    id,
    roll_no,
    year: newStudent.year,
    name_en: newStudent.name_en.trim(),
    name_ar: newStudent.name_ar?.trim() || '',
    gender: newStudent.gender || 'ذكر',
    national_id_hash: '',
    last5,
    last4: last5.slice(-4),
    birth_date: newStudent.birth_date || '',
    login_code: `ips@${last5}`,
    status: 'enrolled',
    has_duplicate_code: false,
    subjects,
    overall: overall!,
    is_published: true,
    updated_at: new Date().toISOString(),
  };

  cachedStudents.push(record);
  recomputeDuplicates(cachedStudents);
  if (!persistStudents()) {
    cachedStudents.pop();
    recomputeDuplicates(cachedStudents);
    return { success: false, error: 'Failed to save student record to disk.' };
  }

  return { success: true, student: record };
}

export function deleteStudent(id: string): { success: boolean; error?: string } {
  loadData();
  if (!cachedStudents) return { success: false, error: 'Database not loaded' };

  const idx = cachedStudents.findIndex((s) => s.id === id);
  if (idx === -1) {
    return { success: false, error: 'Student not found' };
  }

  const [removed] = cachedStudents.splice(idx, 1);
  recomputeDuplicates(cachedStudents);
  if (!persistStudents()) {
    cachedStudents.splice(idx, 0, removed);
    recomputeDuplicates(cachedStudents);
    return { success: false, error: 'Failed to save student deletion to disk.' };
  }

  return { success: true };
}

export function updateStudent(id: string, updates: Partial<StudentRecord>): boolean {
  loadData();
  if (!cachedStudents) return false;
  const idx = cachedStudents.findIndex((s) => s.id === id);
  if (idx === -1) return false;

  const previous = cachedStudents[idx];
  const last5 = updates.last5 !== undefined ? String(updates.last5).trim() : previous.last5;
  const login_code = updates.last5 !== undefined ? `ips@${last5}` : (updates.login_code || previous.login_code);
  const last4 = last5 ? last5.slice(-4) : previous.last4;

  cachedStudents[idx] = {
    ...previous,
    ...updates,
    id: previous.id,
    last5,
    last4,
    login_code,
    updated_at: new Date().toISOString(),
  };

  recomputeDuplicates(cachedStudents);
  if (!persistStudents()) {
    cachedStudents[idx] = previous;
    recomputeDuplicates(cachedStudents);
    return false;
  }
  return true;
}

export function getMatchingStats(): MatchingStats {
  loadData();
  const all = cachedStudents || [];
  const unmatched = cachedUnmatched || [];
  const settings = getDisplaySettings();

  const years: Record<string, { total: number; matched: number; absent: number }> = {
    'Year 1': { total: 0, matched: 0, absent: 0 },
    'Year 2': { total: 0, matched: 0, absent: 0 },
    'Year 3': { total: 0, matched: 0, absent: 0 },
    'Year 4': { total: 0, matched: 0, absent: 0 },
  };

  let absentCount = 0;
  for (const s of all) {
    if (years[s.year]) {
      years[s.year].total += 1;
      years[s.year].matched += 1;
      if (s.overall.is_absent || s.overall.total_marks === 'Absent') {
        years[s.year].absent += 1;
        absentCount += 1;
      }
    }
  }

  // Count duplicates
  const codeCounts: Record<string, number> = {};
  for (const s of all) {
    codeCounts[s.login_code] = (codeCounts[s.login_code] || 0) + 1;
  }
  const duplicateCodeCount = Object.values(codeCounts).filter((c) => c > 1).length;

  return {
    totalStudents: all.length + unmatched.filter((u) => u.type === 'excel_only').length,
    totalResults: all.length + unmatched.filter((u) => u.type === 'pdf_only').length,
    matchedCount: all.length,
    unmatchedCount: unmatched.length,
    duplicateCodeCount,
    absentCount,
    isPublished: settings.isPublished,
    years,
  };
}

function maskName(name: string): string {
  const parts = name.split(' ');
  if (parts.length <= 1) return name;
  return parts[0] + ' ' + parts.slice(1).map((p) => p[0] + '***').join(' ');
}
