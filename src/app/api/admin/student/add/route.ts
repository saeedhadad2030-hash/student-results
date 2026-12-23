import { NextRequest, NextResponse } from 'next/server';
import { getCurrentAdmin } from '@/lib/server/auth';
import { createStudent } from '@/lib/server/data-store';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const admin = await getCurrentAdmin();
  if (!admin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await req.json();
    const result = await createStudent(body);
    if (!result.success) {
      return NextResponse.json(
        { error: result.error || 'Failed to add student' },
        { status: result.status || 400 }
      );
    }
    return NextResponse.json({ success: true, student: result.student });
  } catch (error: any) {
    console.error('Add student error:', error);
    return NextResponse.json(
      { error: error?.message || 'Server error adding student' },
      { status: 500 }
    );
  }
}

