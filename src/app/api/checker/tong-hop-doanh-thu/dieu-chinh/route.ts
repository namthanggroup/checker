import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import sql from 'mssql';
import { invalidateShiftWorksCache } from '@/lib/phieuCheckerCache';
import { normalizeDriverCode } from '@/lib/driverCodeNormalizer';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const user = await getAuthenticatedUser(request);
    const body = await request.json();
    const nguoiTao = user?.user?.hoTen || user?.user?.tenDangNhap || 'Admin';

    const pool = await getDbPool();

    // Đảm bảo cột baiXe và tienVeViTipGsmApDung tồn tại trong bảng dieuChinhTongHopDoanhThu
    await pool.request().query(`
      IF COL_LENGTH('[checker-namthang].[dbo].[dieuChinhTongHopDoanhThu]', 'baiXe') IS NULL
      BEGIN
        ALTER TABLE [checker-namthang].[dbo].[dieuChinhTongHopDoanhThu] ADD baiXe NVARCHAR(150) NULL;
      END
      IF COL_LENGTH('[checker-namthang].[dbo].[dieuChinhTongHopDoanhThu]', 'tienVeViTipGsmApDung') IS NULL
      BEGIN
        ALTER TABLE [checker-namthang].[dbo].[dieuChinhTongHopDoanhThu] ADD tienVeViTipGsmApDung DECIMAL(18, 2) NULL;
      END
    `);

    // Chế độ khai báo nhanh Mục 34. ĐỘI XE (1 dòng hoặc hàng loạt dòng) ngay trong Tổng Hợp Doanh Thu
    if (body.action === 'update_bai_xe') {
      const rawItems = Array.isArray(body.items) ? body.items : [body];
      let savedCount = 0;
      const touchedDates = new Set<string>();

      for (const item of rawItems) {
        const ngayChecker = String(item.ngayChecker || body.ngayChecker || '').trim();
        const bienSo = String(item.bienSo || '').trim();
        const soHieu = String(item.soHieu || '').trim();
        const rawMaTaiXe = String(item.maTaiXe || '').trim();
        const hoTenTaiXe = String(item.hoTenTaiXe || item.hoTenMaNhanVien || '').trim();
        const tenCongTy = String(item.tenCongTy || '').trim();
        const baiXe = String(item.baiXe ?? body.baiXe ?? '').trim();

        if (!ngayChecker || (!bienSo && !soHieu) || !baiXe) continue;
        touchedDates.add(ngayChecker);

        let extractedMaTX = rawMaTaiXe;
        if (!extractedMaTX && hoTenTaiXe) {
          const match = hoTenTaiXe.match(/\(([^)]+)\)/) || hoTenTaiXe.match(/-\s*([^-]+)$/);
          if (match) extractedMaTX = match[1].trim();
        }
        const cleanHoTen = hoTenTaiXe
          .replace(/\s*\([^)]*\)/g, '')
          .replace(/\s*-\s*[^-]+$/, '')
          .trim();

        const cleanBks = (bienSo && bienSo !== '—' ? bienSo : soHieu).replace(/[-.\s]/g, '').toUpperCase();
        const cleanMaTX = normalizeDriverCode(extractedMaTX.replace(/[-.\s]/g, ''));
        const rowKey = `${ngayChecker}_${cleanBks}_${cleanMaTX || 'ALL'}`;

        const reqItem = pool.request();
        reqItem.input('ngayChecker', sql.VarChar(20), ngayChecker);
        reqItem.input('bienSo', sql.NVarChar(50), bienSo || soHieu);
        reqItem.input('soHieu', sql.NVarChar(50), soHieu && soHieu !== '—' ? soHieu : null);
        reqItem.input('maTaiXe', sql.NVarChar(50), cleanMaTX || null);
        reqItem.input('hoTenTaiXe', sql.NVarChar(150), cleanHoTen || null);
        reqItem.input('rowKey', sql.NVarChar(150), rowKey);
        reqItem.input('baiXe', sql.NVarChar(150), baiXe);
        reqItem.input('nguoiTao', sql.NVarChar(100), nguoiTao);

        await reqItem.query(`
          MERGE [checker-namthang].[dbo].[dieuChinhTongHopDoanhThu] AS target
          USING (SELECT @rowKey AS rowKey) AS source
          ON target.rowKey = source.rowKey
          WHEN MATCHED THEN
            UPDATE SET
              baiXe = @baiXe,
              soHieu = COALESCE(@soHieu, target.soHieu),
              maTaiXe = COALESCE(@maTaiXe, target.maTaiXe),
              hoTenTaiXe = COALESCE(@hoTenTaiXe, target.hoTenTaiXe),
              nguoiTao = @nguoiTao,
              ngayCapNhat = GETDATE()
          WHEN NOT MATCHED THEN
            INSERT (ngayChecker, bienSo, soHieu, maTaiXe, hoTenTaiXe, rowKey, truKhac, truyThuKhac, tienXang, ghiChu, baiXe, nguoiTao, ngayTao, ngayCapNhat)
            VALUES (@ngayChecker, @bienSo, @soHieu, @maTaiXe, @hoTenTaiXe, @rowKey, 0, 0, 0, N'', @baiXe, @nguoiTao, GETDATE(), GETDATE());
        `);

        // Nếu có mã tài xế, đồng bộ luôn vào bảng [phanCongBaiXeTaiXe] để lưu cố định Mục 34 cho tài xế đó
        if (cleanMaTX) {
          const pcReq = pool.request();
          pcReq.input('maTaiXe', sql.NVarChar(50), cleanMaTX);
          pcReq.input('hoTenTaiXe', sql.NVarChar(150), cleanHoTen || cleanMaTX);
          pcReq.input('tenBaiXe', sql.NVarChar(150), baiXe);
          pcReq.input('tenCongTy', sql.NVarChar(150), tenCongTy || null);
          pcReq.input('user', sql.NVarChar(100), nguoiTao);

          await pcReq.query(`
            IF EXISTS (SELECT 1 FROM [checker-namthang].[dbo].[phanCongBaiXeTaiXe] WHERE maTaiXe = @maTaiXe)
            BEGIN
              UPDATE [checker-namthang].[dbo].[phanCongBaiXeTaiXe]
              SET
                hoTenTaiXe = COALESCE(NULLIF(@hoTenTaiXe, ''), hoTenTaiXe),
                tenBaiXe = @tenBaiXe,
                tenCongTy = COALESCE(NULLIF(@tenCongTy, ''), tenCongTy),
                isActive = 1,
                ngayCapNhat = GETDATE(),
                nguoiCapNhat = @user
              WHERE maTaiXe = @maTaiXe;
            END
            ELSE
            BEGIN
              INSERT INTO [checker-namthang].[dbo].[phanCongBaiXeTaiXe] (
                maTaiXe, hoTenTaiXe, tenBaiXe, tenCongTy, isActive, ngayTao, nguoiTao
              ) VALUES (
                @maTaiXe, @hoTenTaiXe, @tenBaiXe, @tenCongTy, 1, GETDATE(), @user
              );
            END
          `);
        }

        savedCount++;
      }

      touchedDates.forEach((d) => invalidateShiftWorksCache(d));

      return NextResponse.json({
        success: true,
        message: `Đã khai báo Đội xe (Mục 34) thành công cho ${savedCount} dòng!`,
        savedCount,
      });
    }

    const {
      ngayChecker,
      bienSo,
      soHieu,
      maTaiXe,
      hoTenTaiXe,
      truKhac = 0,
      truyThuKhac = 0,
      tienXang = 0,
      tienVeViTipGsmApDung,
      ghiChu = '',
      baiXe,
    } = body;

    if (!ngayChecker || !bienSo) {
      return NextResponse.json(
        { success: false, error: 'Thiếu thông tin ngày checker hoặc biển số xe' },
        { status: 400 }
      );
    }

    const truKhacNum = Math.round(Number(truKhac) || 0);
    const truyThuKhacNum = Math.round(Number(truyThuKhac) || 0);
    const tienXangNum = Math.max(0, Math.round(Number(tienXang) || 0));
    const hasCustomVeViGsm = tienVeViTipGsmApDung !== undefined && tienVeViTipGsmApDung !== null && tienVeViTipGsmApDung !== '';
    const customVeViGsmNum = hasCustomVeViGsm ? Math.max(0, Math.round(Number(tienVeViTipGsmApDung) || 0)) : null;
    const cleanGhiChu = (ghiChu || '').trim();
    const cleanBaiXe = baiXe !== undefined && baiXe !== null ? String(baiXe).trim() : null;

    // Bắt buộc nhập ghi chú khi có khoản Trừ khác, Truy thu khác hoặc sửa Tiền về ví GSM áp dụng
    if ((truKhacNum !== 0 || truyThuKhacNum !== 0 || hasCustomVeViGsm) && !cleanGhiChu) {
      return NextResponse.json(
        {
          success: false,
          error: 'Bắt buộc phải nhập ghi chú giải trình khi có khoản Trừ khác, Truy thu khác hoặc sửa Tiền về ví GSM áp dụng!',
        },
        { status: 400 }
      );
    }

    const cleanBks = bienSo.replace(/[-.\s]/g, '').toUpperCase();
    const cleanMaTX = normalizeDriverCode((maTaiXe || '').replace(/[-.\s]/g, ''));
    const rowKey = `${ngayChecker}_${cleanBks}_${cleanMaTX || 'ALL'}`;

    const req = pool.request();

    req.input('ngayChecker', sql.VarChar(20), ngayChecker);
    req.input('bienSo', sql.NVarChar(50), bienSo);
    req.input('soHieu', sql.NVarChar(50), soHieu || null);
    req.input('maTaiXe', sql.NVarChar(50), cleanMaTX || null);
    req.input('hoTenTaiXe', sql.NVarChar(150), hoTenTaiXe || null);
    req.input('rowKey', sql.NVarChar(150), rowKey);
    req.input('truKhac', sql.Decimal(18, 2), truKhacNum);
    req.input('truyThuKhac', sql.Decimal(18, 2), truyThuKhacNum);
    req.input('tienXang', sql.Decimal(18, 2), tienXangNum);
    req.input('tienVeViTipGsmApDung', sql.Decimal(18, 2), customVeViGsmNum);
    req.input('ghiChu', sql.NVarChar(sql.MAX), cleanGhiChu);
    req.input('baiXe', sql.NVarChar(150), cleanBaiXe);
    req.input('nguoiTao', sql.NVarChar(100), nguoiTao);

    const query = `
      MERGE [checker-namthang].[dbo].[dieuChinhTongHopDoanhThu] AS target
      USING (SELECT @rowKey AS rowKey) AS source
      ON target.rowKey = source.rowKey
      WHEN MATCHED THEN
        UPDATE SET 
          truKhac = @truKhac,
          truyThuKhac = @truyThuKhac,
          tienXang = @tienXang,
          tienVeViTipGsmApDung = @tienVeViTipGsmApDung,
          ghiChu = @ghiChu,
          baiXe = COALESCE(@baiXe, target.baiXe),
          soHieu = COALESCE(@soHieu, target.soHieu),
          maTaiXe = COALESCE(@maTaiXe, target.maTaiXe),
          hoTenTaiXe = COALESCE(@hoTenTaiXe, target.hoTenTaiXe),
          nguoiTao = @nguoiTao,
          ngayCapNhat = GETDATE()
      WHEN NOT MATCHED THEN
        INSERT (ngayChecker, bienSo, soHieu, maTaiXe, hoTenTaiXe, rowKey, truKhac, truyThuKhac, tienXang, tienVeViTipGsmApDung, ghiChu, baiXe, nguoiTao, ngayTao, ngayCapNhat)
        VALUES (@ngayChecker, @bienSo, @soHieu, @maTaiXe, @hoTenTaiXe, @rowKey, @truKhac, @truyThuKhac, @tienXang, @tienVeViTipGsmApDung, @ghiChu, @baiXe, @nguoiTao, GETDATE(), GETDATE());
    `;

    await req.query(query);

    if (cleanBaiXe && cleanMaTX) {
      const pcReq = pool.request();
      pcReq.input('maTaiXe', sql.NVarChar(50), cleanMaTX);
      pcReq.input('hoTenTaiXe', sql.NVarChar(150), (hoTenTaiXe || cleanMaTX).trim());
      pcReq.input('tenBaiXe', sql.NVarChar(150), cleanBaiXe);
      pcReq.input('user', sql.NVarChar(100), nguoiTao);
      await pcReq.query(`
        IF EXISTS (SELECT 1 FROM [checker-namthang].[dbo].[phanCongBaiXeTaiXe] WHERE maTaiXe = @maTaiXe)
        BEGIN
          UPDATE [checker-namthang].[dbo].[phanCongBaiXeTaiXe]
          SET
            hoTenTaiXe = COALESCE(NULLIF(@hoTenTaiXe, ''), hoTenTaiXe),
            tenBaiXe = @tenBaiXe,
            isActive = 1,
            ngayCapNhat = GETDATE(),
            nguoiCapNhat = @user
          WHERE maTaiXe = @maTaiXe;
        END
        ELSE
        BEGIN
          INSERT INTO [checker-namthang].[dbo].[phanCongBaiXeTaiXe] (
            maTaiXe, hoTenTaiXe, tenBaiXe, isActive, ngayTao, nguoiTao
          ) VALUES (
            @maTaiXe, @hoTenTaiXe, @tenBaiXe, 1, GETDATE(), @user
          );
        END
      `);
    }

    // Xóa cache của Phiếu Checker để khi sang tab Phiếu Checker hiển thị ngay
    invalidateShiftWorksCache(ngayChecker);

    return NextResponse.json({
      success: true,
      message: 'Lưu điều chỉnh thành công!',
      data: {
        rowKey,
        truKhac: truKhacNum,
        truyThuKhac: truyThuKhacNum,
        tienXang: tienXangNum,
        ghiChu: cleanGhiChu,
        baiXe: cleanBaiXe,
      },
    });
  } catch (error: any) {
    console.error('Error in POST /api/checker/tong-hop-doanh-thu/dieu-chinh:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Lỗi khi lưu điều chỉnh tổng hợp doanh thu' },
      { status: 500 }
    );
  }
}
