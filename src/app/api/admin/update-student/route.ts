import { NextRequest, NextResponse } from 'next/server';
import { getCurrentAdmin } from '@/lib/server/auth';
import { saveStudentUpdates } from '@/lib/server/data-store';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const admin = await getCurrentAdmin();
  if (!admin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id, updates } = await req.json();
    if (!id || !updates) {
      return NextResponse.json({ error: 'Missing student ID or updates' }, { status: 400 });
    }

    const result = await saveStudentUpdates(id, updates);
    if (!result.success) {
      return NextResponse.json(
        { error: result.error || 'Failed to update student' },
        { status: result.status || 400 }
      );
    }

    return NextResponse.json({ success: true, student: result.student });
  } catch (error: any) {
    console.error('Update student error:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to update student' },
      { status: 500 }
    );
  }
}

