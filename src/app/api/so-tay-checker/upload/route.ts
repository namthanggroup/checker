import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';

export const dynamic = 'force-dynamic';

const UPLOAD_DIR = path.join(process.cwd(), 'uploads', 'so-tay-checker');
const MAX_FILE_SIZE = 8 * 1024 * 1024; // 8MB per image

function getMimeFromExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.jpg':
    case '.jpeg':
    default:
      return 'image/jpeg';
  }
}

function getExtFromMime(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes('png')) return '.png';
  if (m.includes('webp')) return '.webp';
  if (m.includes('gif')) return '.gif';
  return '.jpg';
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const rawFile = searchParams.get('file') || '';
    const safeFileName = path.basename(rawFile).replace(/[^a-zA-Z0-9._-]/g, '');

    if (!safeFileName) {
      return new NextResponse('Missing file parameter', { status: 400 });
    }

    const filePath = path.join(UPLOAD_DIR, safeFileName);
    const buf = await fs.readFile(filePath);
    const ext = path.extname(safeFileName);

    return new NextResponse(buf, {
      status: 200,
      headers: {
        'Content-Type': getMimeFromExt(ext),
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  } catch {
    return new NextResponse('Not Found', { status: 404 });
  }
}

export async function POST(request: NextRequest) {
  try {
    await fs.mkdir(UPLOAD_DIR, { recursive: true });

    const contentType = request.headers.get('content-type') || '';
    const savedUrls: string[] = [];

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const files = formData.getAll('files');

      for (const entry of files) {
        if (!(entry instanceof File)) continue;
        if (!entry.type.startsWith('image/')) continue;
        if (entry.size > MAX_FILE_SIZE) {
          return NextResponse.json(
            { success: false, error: 'Kích thước mỗi ảnh tối đa 8MB!' },
            { status: 400 }
          );
        }

        const ext = getExtFromMime(entry.type);
        const fileName = `${Date.now()}_${crypto.randomBytes(5).toString('hex')}${ext}`;
        const filePath = path.join(UPLOAD_DIR, fileName);
        const arrayBuf = await entry.arrayBuffer();
        await fs.writeFile(filePath, Buffer.from(arrayBuf));
        savedUrls.push(`/api/so-tay-checker/upload?file=${fileName}`);
      }
    } else {
      const body = await request.json();
      const dataUrls: string[] = Array.isArray(body.images)
        ? body.images
        : body.dataUrl
        ? [body.dataUrl]
        : [];

      for (const dataUrl of dataUrls) {
        const match = String(dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (!match) continue;
        const mime = match[1];
        const base64Data = match[2];
        const buf = Buffer.from(base64Data, 'base64');
        if (buf.length > MAX_FILE_SIZE) {
          return NextResponse.json(
            { success: false, error: 'Kích thước mỗi ảnh tối đa 8MB!' },
            { status: 400 }
          );
        }
        const ext = getExtFromMime(mime);
        const fileName = `${Date.now()}_${crypto.randomBytes(5).toString('hex')}${ext}`;
        const filePath = path.join(UPLOAD_DIR, fileName);
        await fs.writeFile(filePath, buf);
        savedUrls.push(`/api/so-tay-checker/upload?file=${fileName}`);
      }
    }

    return NextResponse.json({
      success: true,
      urls: savedUrls,
    });
  } catch (error: any) {
    console.error('Error uploading image for so-tay-checker:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Không thể tải ảnh lên' },
      { status: 500 }
    );
  }
}
