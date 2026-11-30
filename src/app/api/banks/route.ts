import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { invalidateShiftWorksCache } from '@/lib/phieuCheckerCache';
import sql from 'mssql';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth) {
      return NextResponse.json(
        { success: false, error: 'Chưa đăng nhập hoặc phiên làm việc đã hết hạn.' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const search = (searchParams.get('search') || '').trim().toLowerCase();

    const pool = await getDbPool();
    const res = await pool.request().query(`
      SELECT
        LTRIM(RTRIM(b.bank_Id)) AS bank_Id,
        LTRIM(RTRIM(ISNULL(b.bank_NumberId, N''))) AS bank_NumberId,
        LTRIM(RTRIM(ISNULL(b.bank_Name, N''))) AS bank_Name,
        LTRIM(RTRIM(ISNULL(b.bank_NumberCard, N''))) AS bank_NumberCard,
        LTRIM(RTRIM(ISNULL(b.bank_Type, N'print.png'))) AS bank_Type,
        LTRIM(RTRIM(ISNULL(b.bank_AccountName, N''))) AS bank_AccountName,
        LTRIM(RTRIM(ISNULL(b.bank_Url, N'https://img.vietqr.io/image/'))) AS bank_Url,
        CAST(ISNULL(b.bank_Status, 1) AS BIT) AS bank_Status,
        b.createdAt,
        b.updatedAt,
        ISNULL(sw_stat.shiftCount, 0) AS shiftWorkCount
      FROM [data-checker].[dbo].[Banks] b WITH (NOLOCK)
      OUTER APPLY (
        SELECT COUNT(1) AS shiftCount
        FROM [data-checker].[dbo].[ShiftWorks] sw WITH (NOLOCK)
        WHERE LTRIM(RTRIM(ISNULL(sw.bank_Id, N''))) = LTRIM(RTRIM(b.bank_Id))
      ) sw_stat
      ORDER BY b.bank_Id ASC
    `);

    const ctRes = await pool.request().query(`
      SELECT id, maCongTy, tenCongTy, LTRIM(RTRIM(ISNULL(bankId, N''))) AS bankId, area, trangThai
      FROM [checker-namthang].[dbo].[congTy] WITH (NOLOCK)
      ORDER BY id ASC
    `);

    const companies = ctRes.recordset || [];
    const companyMap = new Map<string, Array<{ id: number; maCongTy: string; tenCongTy: string; area: string }>>();
    for (const c of companies) {
      const bid = String(c.bankId || '').trim().toUpperCase();
      if (!bid) continue;
      const arr = companyMap.get(bid) || [];
      arr.push({
        id: c.id,
        maCongTy: c.maCongTy,
        tenCongTy: c.tenCongTy,
        area: c.area || '',
      });
      companyMap.set(bid, arr);
    }

    let items = (res.recordset || []).map((row: any) => {
      const bid = String(row.bank_Id || '').trim();
      const linkedCompanies = companyMap.get(bid.toUpperCase()) || [];
      return {
        bank_Id: bid,
        bank_NumberId: String(row.bank_NumberId || '').trim(),
        bank_Name: String(row.bank_Name || '').trim(),
        bank_NumberCard: String(row.bank_NumberCard || '').trim(),
        bank_Type: String(row.bank_Type || 'print.png').trim() || 'print.png',
        bank_AccountName: String(row.bank_AccountName || '').trim(),
        bank_Url: String(row.bank_Url || 'https://img.vietqr.io/image/').trim() || 'https://img.vietqr.io/image/',
        bank_Status: Boolean(row.bank_Status),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        shiftWorkCount: Number(row.shiftWorkCount || 0),
        linkedCompanies,
      };
    });

    if (search) {
      items = items.filter((it: any) => {
        const compNames = (it.linkedCompanies || [])
          .map((c: any) => `${c.maCongTy} ${c.tenCongTy} ${c.area}`)
          .join(' ')
          .toLowerCase();
        return (
          it.bank_Id.toLowerCase().includes(search) ||
          it.bank_NumberId.toLowerCase().includes(search) ||
          it.bank_Name.toLowerCase().includes(search) ||
          it.bank_NumberCard.toLowerCase().includes(search) ||
          it.bank_AccountName.toLowerCase().includes(search) ||
          compNames.includes(search)
        );
      });
    }

    return NextResponse.json({
      success: true,
      data: items,
      companies,
    });
  } catch (error: any) {
    console.error('[GET /api/banks] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Lỗi tải danh sách tài khoản ngân hàng: ' + (error?.message || 'Không xác định') },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth || !auth.isAdmin) {
      return NextResponse.json(
        { success: false, error: 'Chỉ tài khoản Quản trị viên (Admin) mới có quyền thêm tài khoản ngân hàng.' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const bank_Id = String(body.bank_Id || '').trim().toUpperCase();
    const bank_NumberId = String(body.bank_NumberId || '').trim();
    const bank_Name = String(body.bank_Name || '').trim();
    const bank_NumberCard = String(body.bank_NumberCard || '').trim();
    const bank_Type = String(body.bank_Type || 'print.png').trim() || 'print.png';
    const bank_AccountName = String(body.bank_AccountName || '').trim().toUpperCase();
    const bank_Url = String(body.bank_Url || 'https://img.vietqr.io/image/').trim() || 'https://img.vietqr.io/image/';
    const bank_Status = body.bank_Status === undefined || body.bank_Status === null ? true : Boolean(body.bank_Status);

    if (!bank_Id || !bank_NumberId || !bank_Name || !bank_NumberCard || !bank_AccountName) {
      return NextResponse.json(
        {
          success: false,
          error: 'Vui lòng nhập đầy đủ các trường bắt buộc: Mã TK (bank_Id), Mã BIN (bank_NumberId), Tên ngân hàng (bank_Name), Số tài khoản (bank_NumberCard) và Chủ tài khoản (bank_AccountName).',
        },
        { status: 400 }
      );
    }

    const pool = await getDbPool();
    const dupCheck = await pool
      .request()
      .input('bank_Id', sql.NVarChar(450), bank_Id)
      .query(`
        SELECT TOP 1 bank_Id
        FROM [data-checker].[dbo].[Banks] WITH (NOLOCK)
        WHERE LTRIM(RTRIM(bank_Id)) = @bank_Id
      `);

    if (dupCheck.recordset.length > 0) {
      return NextResponse.json(
        { success: false, error: `Mã tài khoản ngân hàng '${bank_Id}' đã tồn tại trong bảng Banks!` },
        { status: 400 }
      );
    }

    await pool
      .request()
      .input('bank_Id', sql.NVarChar(450), bank_Id)
      .input('bank_NumberId', sql.NVarChar(sql.MAX), bank_NumberId)
      .input('bank_Name', sql.NVarChar(sql.MAX), bank_Name)
      .input('bank_NumberCard', sql.NVarChar(sql.MAX), bank_NumberCard)
      .input('bank_Type', sql.NVarChar(sql.MAX), bank_Type)
      .input('bank_AccountName', sql.NVarChar(sql.MAX), bank_AccountName)
      .input('bank_Url', sql.NVarChar(sql.MAX), bank_Url)
      .input('bank_Status', sql.Bit, bank_Status ? 1 : 0)
      .query(`
        INSERT INTO [data-checker].[dbo].[Banks] (
          bank_Id, bank_NumberId, bank_Name, bank_NumberCard,
          bank_Type, bank_AccountName, bank_Url, bank_Status,
          createdAt, updatedAt
        )
        VALUES (
          @bank_Id, @bank_NumberId, @bank_Name, @bank_NumberCard,
          @bank_Type, @bank_AccountName, @bank_Url, @bank_Status,
          SYSDATETIME(), SYSDATETIME()
        )
      `);

    invalidateShiftWorksCache();

    return NextResponse.json({
      success: true,
      message: `Đã thêm tài khoản ngân hàng ${bank_Id} (${bank_Name} - ${bank_NumberCard}) thành công!`,
    });
  } catch (error: any) {
    console.error('[POST /api/banks] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Lỗi thêm tài khoản ngân hàng: ' + (error?.message || 'Không xác định') },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth || !auth.isAdmin) {
      return NextResponse.json(
        { success: false, error: 'Chỉ tài khoản Quản trị viên (Admin) mới có quyền chỉnh sửa tài khoản ngân hàng.' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const originalBankId = String(body.originalBankId || body.bank_Id || '').trim();
    const bank_Id = String(body.bank_Id || originalBankId).trim().toUpperCase();
    const bank_NumberId = String(body.bank_NumberId || '').trim();
    const bank_Name = String(body.bank_Name || '').trim();
    const bank_NumberCard = String(body.bank_NumberCard || '').trim();
    const bank_Type = String(body.bank_Type || 'print.png').trim() || 'print.png';
    const bank_AccountName = String(body.bank_AccountName || '').trim().toUpperCase();
    const bank_Url = String(body.bank_Url || 'https://img.vietqr.io/image/').trim() || 'https://img.vietqr.io/image/';
    const bank_Status = body.bank_Status === undefined || body.bank_Status === null ? true : Boolean(body.bank_Status);

    if (!originalBankId || !bank_Id || !bank_NumberId || !bank_Name || !bank_NumberCard || !bank_AccountName) {
      return NextResponse.json(
        {
          success: false,
          error: 'Vui lòng nhập đầy đủ các trường bắt buộc: Mã TK (bank_Id), Mã BIN (bank_NumberId), Tên ngân hàng (bank_Name), Số tài khoản (bank_NumberCard) và Chủ tài khoản (bank_AccountName).',
        },
        { status: 400 }
      );
    }

    const pool = await getDbPool();

    if (bank_Id.toUpperCase() !== originalBankId.toUpperCase()) {
      const dupCheck = await pool
        .request()
        .input('bank_Id', sql.NVarChar(450), bank_Id)
        .query(`
          SELECT TOP 1 bank_Id
          FROM [data-checker].[dbo].[Banks] WITH (NOLOCK)
          WHERE LTRIM(RTRIM(bank_Id)) = @bank_Id
        `);
      if (dupCheck.recordset.length > 0) {
        return NextResponse.json(
          { success: false, error: `Mã tài khoản mới '${bank_Id}' đã tồn tại trong bảng Banks!` },
          { status: 400 }
        );
      }
    }

    const updRes = await pool
      .request()
      .input('originalBankId', sql.NVarChar(450), originalBankId)
      .input('bank_Id', sql.NVarChar(450), bank_Id)
      .input('bank_NumberId', sql.NVarChar(sql.MAX), bank_NumberId)
      .input('bank_Name', sql.NVarChar(sql.MAX), bank_Name)
      .input('bank_NumberCard', sql.NVarChar(sql.MAX), bank_NumberCard)
      .input('bank_Type', sql.NVarChar(sql.MAX), bank_Type)
      .input('bank_AccountName', sql.NVarChar(sql.MAX), bank_AccountName)
      .input('bank_Url', sql.NVarChar(sql.MAX), bank_Url)
      .input('bank_Status', sql.Bit, bank_Status ? 1 : 0)
      .query(`
        UPDATE [data-checker].[dbo].[Banks]
        SET
          bank_Id = @bank_Id,
          bank_NumberId = @bank_NumberId,
          bank_Name = @bank_Name,
          bank_NumberCard = @bank_NumberCard,
          bank_Type = @bank_Type,
          bank_AccountName = @bank_AccountName,
          bank_Url = @bank_Url,
          bank_Status = @bank_Status,
          updatedAt = SYSDATETIME()
        WHERE LTRIM(RTRIM(bank_Id)) = LTRIM(RTRIM(@originalBankId));

        IF UPPER(LTRIM(RTRIM(@bank_Id))) <> UPPER(LTRIM(RTRIM(@originalBankId)))
        BEGIN
          UPDATE [checker-namthang].[dbo].[congTy]
          SET bankId = @bank_Id
          WHERE LTRIM(RTRIM(ISNULL(bankId, N''))) = LTRIM(RTRIM(@originalBankId));
        END

        SELECT @@ROWCOUNT AS affected;
      `);

    invalidateShiftWorksCache();

    return NextResponse.json({
      success: true,
      affected: updRes.recordset?.[0]?.affected || 0,
      message: `Đã cập nhật tài khoản ngân hàng ${bank_Id} (${bank_Name} - ${bank_NumberCard}) thành công!`,
    });
  } catch (error: any) {
    console.error('[PUT /api/banks] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Lỗi cập nhật tài khoản ngân hàng: ' + (error?.message || 'Không xác định') },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth || !auth.isAdmin) {
      return NextResponse.json(
        { success: false, error: 'Chỉ tài khoản Quản trị viên (Admin) mới có quyền xóa tài khoản ngân hàng.' },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const bank_Id = (searchParams.get('bank_Id') || '').trim();

    if (!bank_Id) {
      return NextResponse.json(
        { success: false, error: 'Thiếu mã tài khoản ngân hàng (bank_Id) cần xóa.' },
        { status: 400 }
      );
    }

    const pool = await getDbPool();
    await pool
      .request()
      .input('bank_Id', sql.NVarChar(450), bank_Id)
      .query(`
        DELETE FROM [data-checker].[dbo].[Banks]
        WHERE LTRIM(RTRIM(bank_Id)) = LTRIM(RTRIM(@bank_Id))
      `);

    invalidateShiftWorksCache();

    return NextResponse.json({
      success: true,
      message: `Đã xóa tài khoản ngân hàng '${bank_Id}' khỏi bảng Banks!`,
    });
  } catch (error: any) {
    console.error('[DELETE /api/banks] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Lỗi xóa tài khoản ngân hàng: ' + (error?.message || 'Không xác định') },
      { status: 500 }
    );
  }
}
