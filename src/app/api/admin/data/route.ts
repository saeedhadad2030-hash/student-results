import { NextResponse } from 'next/server';
import { getCurrentAdmin } from '@/lib/server/auth';
import {
  fetchAllStudents,
  getUnmatchedRecords,
  buildMatchingStats,
  fetchDisplaySettings,
} from '@/lib/server/data-store';

export const dynamic = 'force-dynamic';

export async function GET() {
  const admin = await getCurrentAdmin();
  if (!admin) {
    return NextResponse.json({ error: 'Unauthorized admin access' }, { status: 401 });
  }

  try {
    const [students, displaySettings] = await Promise.all([
      fetchAllStudents(),
      fetchDisplaySettings(),
    ]);
    const unmatched = getUnmatchedRecords();
    const stats = buildMatchingStats(students, displaySettings);

    return NextResponse.json({
      stats,
      students,
      unmatched,
      isPublished: displaySettings.isPublished,
      displaySettings,
    });
  } catch (error: any) {
    console.error('Admin data fetch error:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to load admin data' },
      { status: 500 }
    );
  }
}
