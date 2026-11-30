import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';
import { invalidateCheckerCache } from '@/lib/checkerCache';
import {
  normalizeDriverCode,
  sqlAltDriverCodeForJoin,
} from '@/lib/driverCodeNormalizer';

export const dynamic = 'force-dynamic';

function detectKhuVucAndCongTy(tenBaiXe: string, maTaiXe: string): { khuVuc: string | null; tenCongTy: string | null } {
  const bx = (tenBaiXe || '').toLowerCase();
  const ma = (maTaiXe || '').toUpperCase();

  if (bx.includes('rạch giá') || bx.includes('kiên giang') || bx.includes('hà tiên') || ma.startsWith('RG')) {
    return {
      khuVuc: 'Kiên Giang',
      tenCongTy: 'CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ',
    };
  }
  if (bx.includes('phú quốc') || ma.startsWith('PQ')) {
    return {
      khuVuc: 'Phú Quốc',
      tenCongTy: 'CÔNG TY CỔ PHẦN NAM THẮNG PHÚ QUỐC',
    };
  }
  if (bx.includes('cà mau') || bx.includes('năm căn') || bx.includes('sông đốc') || ma.startsWith('CM')) {
    return {
      khuVuc: 'Cà Mau',
      tenCongTy: 'CÔNG TY CỔ PHẦN BẢO GIA CÀ MAU',
    };
  }
  if (bx.includes('bạc liêu') || ma.startsWith('BL')) {
    return {
      khuVuc: 'Bạc Liêu',
      tenCongTy: 'CÔNG TY CỔ PHẦN NAM THẮNG BẠC LIÊU',
    };
  }
  if (bx.includes('vĩnh long') || ma.startsWith('VL')) {
    return {
      khuVuc: 'Vĩnh Long',
      tenCongTy: 'CÔNG TY CỔ PHẦN NAM THẮNG VĨNH LONG',
    };
  }
  if (bx.includes('sóc trăng') || ma.startsWith('ST')) {
    return {
      khuVuc: 'Sóc Trăng',
      tenCongTy: 'CÔNG TY CỔ PHẦN NAM THẮNG BẠC LIÊU',
    };
  }
  if (bx.includes('hậu giang') || ma.startsWith('HG')) {
    return {
      khuVuc: 'Hậu Giang',
      tenCongTy: 'CÔNG TY CỔ PHẦN NAM THẮNG BẠC LIÊU',
    };
  }
  if (bx.includes('cần thơ') || ma.startsWith('CT')) {
    return {
      khuVuc: 'Cần Thơ',
      tenCongTy: 'CÔNG TY CỔ PHẦN NAM THẮNG CẦN THƠ',
    };
  }
  if (bx.includes('an giang') || ma.startsWith('AG')) {
    return {
      khuVuc: 'An Giang',
      tenCongTy: 'CHI NHÁNH CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ',
    };
  }

  return { khuVuc: null, tenCongTy: null };
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const userName = auth?.user?.hoTen || auth?.user?.tenDangNhap || 'Admin';

    const body = await request.json();
    const rawItems: any[] = Array.isArray(body?.items) ? body.items : [];

    if (rawItems.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Danh sách dữ liệu import trống' },
        { status: 400 }
      );
    }

    // Làm sạch và hợp nhất dữ liệu trùng mã trong cùng file import (lấy dòng cuối cùng)
    const itemMap = new Map<string, {
      maTaiXe: string;
      hoTenTaiXe: string;
      tenBaiXe: string;
      sdtTaiXe: string;
      khuVuc: string;
      tenCongTy: string;
      ghiChu: string;
    }>();

    for (const item of rawItems) {
      const rawMa = String(item.maTaiXe || '').trim();
      const rawBx = String(item.tenBaiXe || body.defaultTenBaiXe || '').trim();
      const rawTen = item.hoTenTaiXe ? String(item.hoTenTaiXe).trim().toUpperCase() : '';
      const rawSdt = item.sdtTaiXe ? String(item.sdtTaiXe).trim() : '';
      const rawGhiChu = item.ghiChu ? String(item.ghiChu).trim() : '';

      if (!rawMa) continue;
      const cleanMa = normalizeDriverCode(rawMa.replace(/\s+/g, ''));
      if (!cleanMa) continue;

      const detected = detectKhuVucAndCongTy(rawBx, cleanMa);

      itemMap.set(cleanMa, {
        maTaiXe: cleanMa,
        hoTenTaiXe: rawTen,
        tenBaiXe: rawBx || 'Kiên Giang Rạch Giá',
        sdtTaiXe: rawSdt,
        khuVuc: item.khuVuc || detected.khuVuc || '',
        tenCongTy: item.tenCongTy || detected.tenCongTy || '',
        ghiChu: rawGhiChu || 'Import Excel Mục 34',
      });
    }

    const items = Array.from(itemMap.values());
    if (items.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Không tìm thấy bản ghi hợp lệ nào (Cần ít nhất Mã nhân viên và Đội xe)' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();

    // Thực hiện MERGE bằng OPENJSON theo từng chunk 250 bản ghi
    const CHUNK_SIZE = 250;
    let totalProcessed = 0;

    for (let i = 0; i < items.length; i += CHUNK_SIZE) {
      const chunk = items.slice(i, i + CHUNK_SIZE);
      const req = pool.request();
      req.input('jsonPayload', sql.NVarChar(sql.MAX), JSON.stringify(chunk));
      req.input('user', sql.NVarChar(100), userName);

      await req.query(`
        MERGE [checker-namthang].[dbo].[phanCongBaiXeTaiXe] AS target
        USING (
          SELECT 
            j.maTaiXe,
            COALESCE(NULLIF(j.hoTenTaiXe, ''), nv.hoTen, nv_alt.hoTen, j.maTaiXe) AS hoTenTaiXe,
            COALESCE(NULLIF(j.sdtTaiXe, ''), nv.soDienThoai, nv_alt.soDienThoai, '') AS sdtTaiXe,
            j.tenBaiXe,
            NULLIF(j.khuVuc, '') AS khuVuc,
            NULLIF(j.tenCongTy, '') AS tenCongTy,
            j.ghiChu
          FROM OPENJSON(@jsonPayload)
          WITH (
            maTaiXe NVARCHAR(50),
            hoTenTaiXe NVARCHAR(150),
            sdtTaiXe NVARCHAR(50),
            tenBaiXe NVARCHAR(150),
            khuVuc NVARCHAR(100),
            tenCongTy NVARCHAR(255),
            ghiChu NVARCHAR(500)
          ) j
          LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv 
            ON (j.maTaiXe = nv.maNhanVien OR REPLACE(nv.maNhanVien, ' ', '') = j.maTaiXe)
            AND (nv.khoiNhanSu IS NULL OR nv.khoiNhanSu <> N'VĂN PHÒNG')
          LEFT JOIN [nhansu-namthang].[dbo].[nhanVien] nv_alt
            ON nv.id IS NULL AND nv_alt.maNhanVien = ${sqlAltDriverCodeForJoin('j.maTaiXe')}
            AND (nv_alt.khoiNhanSu IS NULL OR nv_alt.khoiNhanSu <> N'VĂN PHÒNG')
        ) AS source
        ON target.maTaiXe = source.maTaiXe
        WHEN MATCHED THEN
          UPDATE SET 
            hoTenTaiXe = CASE WHEN source.hoTenTaiXe IS NOT NULL AND source.hoTenTaiXe <> '' THEN source.hoTenTaiXe ELSE target.hoTenTaiXe END,
            sdtTaiXe = CASE WHEN source.sdtTaiXe IS NOT NULL AND source.sdtTaiXe <> '' THEN source.sdtTaiXe ELSE target.sdtTaiXe END,
            tenBaiXe = source.tenBaiXe,
            khuVuc = COALESCE(source.khuVuc, target.khuVuc),
            tenCongTy = COALESCE(source.tenCongTy, target.tenCongTy),
            ghiChu = COALESCE(source.ghiChu, target.ghiChu),
            isActive = 1,
            ngayCapNhat = GETDATE(),
            nguoiCapNhat = @user
        WHEN NOT MATCHED THEN
          INSERT (
            maTaiXe, hoTenTaiXe, sdtTaiXe, tenBaiXe, khuVuc, tenCongTy,
            ghiChu, isActive, ngayTao, nguoiTao
          ) VALUES (
            source.maTaiXe,
            source.hoTenTaiXe,
            NULLIF(source.sdtTaiXe, ''),
            source.tenBaiXe,
            source.khuVuc,
            source.tenCongTy,
            source.ghiChu,
            1,
            GETDATE(),
            @user
          );
      `);

      totalProcessed += chunk.length;
    }

    invalidateCheckerCache();
    return NextResponse.json({
      success: true,
      message: `Đã phân công thành công ${items.length} nhân viên vào danh sách Đội xe!`,
      total: items.length,
    });
  } catch (error: any) {
    console.error('Error in POST /api/checker/tai-xe-bai-xe/import:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Lỗi khi import danh sách nhân viên và đội xe' },
      { status: 500 }
    );
  }
}
