import { NextRequest, NextResponse } from 'next/server';
import { getCurrentAdmin } from '@/lib/server/auth';
import { saveDisplaySettings } from '@/lib/server/data-store';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const admin = await getCurrentAdmin();
  if (!admin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { isPublished } = await req.json();
    const updated = await saveDisplaySettings({ isPublished: Boolean(isPublished) });
    return NextResponse.json({ success: true, isPublished: updated.isPublished });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to update publication status' },
      { status: 500 }
    );
  }
}

