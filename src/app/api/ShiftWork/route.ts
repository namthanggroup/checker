import { NextRequest, NextResponse } from 'next/server';
import sql from 'mssql';
import { getDbPool } from '@/lib/db';
import {
  normalizeDriverCode,
  normalizeDriverDisplayText,
  stripDriverCodeB,
} from '@/lib/driverCodeNormalizer';
import { buildDriverQrContext } from '@/lib/phieuCheckerPayloadService';

export const dynamic = 'force-dynamic';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization',
};

function jsonWithCors(body: unknown, status: number = 200) {
  return NextResponse.json(body, { status, headers: CORS_HEADERS });
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

function normalizeDateParam(raw: string | null): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (y >= 2000 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const vnMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (vnMatch) {
    const d = Number(vnMatch[1]);
    const m = Number(vnMatch[2]);
    const y = Number(vnMatch[3]);
    if (y >= 2000 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  return null;
}

function extractDriverCodeCandidates(rawUserId: string): {
  exactCandidates: string[];
  codeCandidates: string[];
} {
  const trimmed = rawUserId.trim();
  const exactSet = new Set<string>();
  const codeSet = new Set<string>();

  if (trimmed) {
    exactSet.add(trimmed);
    const normDisplay = normalizeDriverDisplayText(trimmed);
    if (normDisplay) exactSet.add(normDisplay);

    const dashIdx = trimmed.lastIndexOf('-');
    if (dashIdx >= 0) {
      const namePart = trimmed.slice(0, dashIdx).trim();
      const rawCode = trimmed.slice(dashIdx + 1).trim();
      if (rawCode) {
        const normCode = normalizeDriverCode(rawCode);
        const stripCode = stripDriverCodeB(rawCode);
        codeSet.add(rawCode.toUpperCase());
        if (normCode) {
          codeSet.add(normCode);
          if (namePart) exactSet.add(`${namePart} - ${normCode}`);
        }
        if (stripCode) {
          codeSet.add(stripCode);
          if (namePart) exactSet.add(`${namePart} - ${stripCode}`);
        }
      }
    } else if (/^[A-Za-z0-9_-]{3,20}$/.test(trimmed)) {
      const normCode = normalizeDriverCode(trimmed);
      const stripCode = stripDriverCodeB(trimmed);
      codeSet.add(trimmed.toUpperCase());
      if (normCode) codeSet.add(normCode);
      if (stripCode) codeSet.add(stripCode);
    }
  }

  return {
    exactCandidates: Array.from(exactSet),
    codeCandidates: Array.from(codeSet),
  };
}

function buildVietQrUrl(
  bank: {
    bank_NumberId?: string | null;
    bank_NumberCard?: string | null;
    bank_Type?: string | null;
    bank_AccountName?: string | null;
    bank_Url?: string | null;
  } | null,
  amount: number,
  qrContext: string,
  fallbackUrl?: string | null
): string {
  const numberId = (bank?.bank_NumberId || '').trim();
  const numberCard = (bank?.bank_NumberCard || '').trim();
  if (!numberId || !numberCard) {
    return (fallbackUrl || '').trim();
  }

  const baseUrl = ((bank?.bank_Url || 'https://img.vietqr.io/image/').trim()).replace(/\/?$/, '/');
  const bankType = (bank?.bank_Type || 'print.png').trim() || 'print.png';
  const accountName = (bank?.bank_AccountName || '').trim();
  const safeAmount = Math.max(0, Math.round(Number(amount || 0)));

  // encodeURIComponent uses %20 instead of '+' to match VietQR / taxinamthang.com format
  const queryStr = [
    `amount=${safeAmount}`,
    `addInfo=${encodeURIComponent(qrContext)}`,
    ...(accountName ? [`accountName=${encodeURIComponent(accountName)}`] : []),
  ].join('&');

  return `${baseUrl}${numberId}-${numberCard}-${bankType}?${queryStr}`;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const rawUserId = (searchParams.get('userId') || '').trim();
    const rawDate = searchParams.get('date');

    if (!rawUserId) {
      return jsonWithCors(
        { error: 'Thiếu tham số bắt buộc: userId' },
        400
      );
    }

    let normalizedDate: string | null = null;
    if (rawDate !== null && rawDate.trim() !== '') {
      normalizedDate = normalizeDateParam(rawDate);
      if (!normalizedDate) {
        return jsonWithCors(
          { error: 'Định dạng tham số date không hợp lệ (hỗ trợ YYYY-MM-DD hoặc DD/MM/YYYY)' },
          400
        );
      }
    }

    const { exactCandidates, codeCandidates } = extractDriverCodeCandidates(rawUserId);
    const pool = await getDbPool();

    // 1. Truy vấn ShiftWorks + LEFT JOIN Banks từ [data-checker]
    const swReq = pool.request();
    const userMatchClauses: string[] = [];
    const exactMatchClauses: string[] = [];

    exactCandidates.forEach((val, idx) => {
      const pName = `exactUser_${idx}`;
      swReq.input(pName, sql.NVarChar(510), val);
      exactMatchClauses.push(`LTRIM(RTRIM(ISNULL(sw.userId, N''))) = @${pName}`);
      userMatchClauses.push(`LTRIM(RTRIM(ISNULL(sw.userId, N''))) = @${pName}`);
    });

    codeCandidates.forEach((code, idx) => {
      const pSuffix = `codeSuffix_${idx}`;
      const pExactCode = `codeExact_${idx}`;
      swReq.input(pSuffix, sql.NVarChar(100), `% - ${code}`);
      swReq.input(pExactCode, sql.NVarChar(100), code);
      userMatchClauses.push(
        `LTRIM(RTRIM(ISNULL(sw.userId, N''))) LIKE @${pSuffix} OR LTRIM(RTRIM(ISNULL(sw.userId, N''))) = @${pExactCode}`
      );
    });

    const dateFilterSql = normalizedDate
      ? `AND (sw.caDoiSoat = @targetDate OR CAST(sw.createdAt AS DATE) = TRY_CAST(@targetDate AS DATE))`
      : '';
    if (normalizedDate) {
      swReq.input('targetDate', sql.VarChar(20), normalizedDate);
    }

    const prioritySql =
      exactMatchClauses.length > 0
        ? `CASE WHEN (${exactMatchClauses.join(' OR ')}) THEN 0 ELSE 1 END`
        : '0';

    const swSql = `
      SELECT TOP 1
        sw.id,
        sw.numberCar,
        sw.userId,
        ISNULL(sw.revenueByMonth, 0) AS revenueByMonth,
        ISNULL(sw.revenueByDate, 0) AS revenueByDate,
        sw.qrContext,
        sw.qrUrl,
        ISNULL(sw.discountOther, 0) AS discountOther,
        ISNULL(sw.arrearsOther, 0) AS arrearsOther,
        ISNULL(sw.totalPrice, 0) AS totalPrice,
        ISNULL(sw.walletGSM, 0) AS walletGSM,
        ISNULL(sw.discountGSM, 0) AS discountGSM,
        ISNULL(sw.discountNT, 0) AS discountNT,
        sw.bank_Id,
        CONVERT(VARCHAR(19), sw.createdAt, 126) AS createdAtStr,
        sw.caDoiSoat,
        sw.typeCar,
        sw.area,
        ISNULL(sw.ranking, 0) AS ranking,
        ISNULL(sw.gasmoney, 0) AS gasmoney,
        ISNULL(sw.pre_postpaid, 0) AS pre_postpaid,
        b.bank_NumberId,
        b.bank_Name,
        b.bank_NumberCard,
        b.bank_Type,
        b.bank_AccountName,
        b.bank_Url,
        b.bank_Status
      FROM [data-checker].[dbo].[ShiftWorks] sw WITH (NOLOCK)
      LEFT JOIN [data-checker].[dbo].[Banks] b WITH (NOLOCK)
        ON LTRIM(RTRIM(b.bank_Id)) = LTRIM(RTRIM(ISNULL(sw.bank_Id, N'')))
      WHERE (${userMatchClauses.join(' OR ')})
        ${dateFilterSql}
      ORDER BY
        ${prioritySql} ASC,
        sw.createdAt DESC,
        sw.updatedAt DESC,
        sw.id DESC;
    `;

    const swRes = await swReq.query(swSql);
    const sw = swRes.recordset?.[0];

    if (!sw) {
      return jsonWithCors(
        {
          error: 'Không tìm thấy phiếu ca làm việc phù hợp trong [data-checker]',
          userId: rawUserId,
          date: normalizedDate,
        },
        404
      );
    }

    const shiftWorkId = Number(sw.id);
    const shiftCaDoiSoat =
      (sw.caDoiSoat || '').trim() ||
      (sw.createdAtStr ? String(sw.createdAtStr).slice(0, 10) : normalizedDate || '');

    // 2. Truy vấn song song Trips & Contracts từ [data-checker]
    const tripsReq = pool.request();
    tripsReq.input('shiftWorkId', sql.Int, shiftWorkId);
    tripsReq.input('numberCar', sql.NVarChar(100), sw.numberCar || '');
    tripsReq.input('caDoiSoat', sql.VarChar(20), shiftCaDoiSoat);

    const contractsReq = pool.request();
    contractsReq.input('shiftWorkId', sql.Int, shiftWorkId);
    contractsReq.input('numberCar', sql.NVarChar(100), sw.numberCar || '');
    contractsReq.input('caDoiSoat', sql.VarChar(20), shiftCaDoiSoat);

    const [tripsRes, contractsRes] = await Promise.all([
      tripsReq.query(`
        SELECT
          t.id,
          t.numberCar,
          CONVERT(VARCHAR(19), t.tpTimeStart, 126) AS tpTimeStart,
          CONVERT(VARCHAR(19), t.tpTimeEnd, 126) AS tpTimeEnd,
          ISNULL(t.tpDistance, 0) AS tpDistance,
          ISNULL(t.tpPrice, 0) AS tpPrice,
          ISNULL(t.tpPickUp, N'') AS tpPickUp,
          ISNULL(t.tpDropOut, N'') AS tpDropOut,
          ISNULL(t.tpType, N'') AS tpType,
          ISNULL(t.userId, N'') AS userId,
          CONVERT(VARCHAR(19), t.createdAt, 126) AS createdAtStr,
          t.caDoiSoat
        FROM [data-checker].[dbo].[Trips] t WITH (NOLOCK)
        WHERE t.shiftWorkId = @shiftWorkId
           OR (
             t.shiftWorkId IS NULL
             AND @numberCar <> N''
             AND LTRIM(RTRIM(ISNULL(t.numberCar, N''))) = LTRIM(RTRIM(@numberCar))
             AND (
               (@caDoiSoat <> '' AND (t.caDoiSoat = @caDoiSoat OR CAST(t.createdAt AS DATE) = TRY_CAST(@caDoiSoat AS DATE)))
             )
           )
        ORDER BY t.tpTimeStart DESC, t.id DESC;
      `),
      contractsReq.query(`
        SELECT
          c.id,
          c.numberCar,
          ISNULL(c.ctKey, N'') AS ctKey,
          ISNULL(c.ctAmount, 0) AS ctAmount,
          ISNULL(c.ctDefaultDistance, N'') AS ctDefaultDistance,
          ISNULL(c.ctOverDistance, N'') AS ctOverDistance,
          ISNULL(c.ctSurcharge, 0) AS ctSurcharge,
          ISNULL(c.ctPromotion, 0) AS ctPromotion,
          ISNULL(c.totalPrice, 0) AS totalPrice,
          ISNULL(c.userId, N'') AS userId,
          CONVERT(VARCHAR(19), c.createdAt, 126) AS createdAtStr,
          c.caDoiSoat
        FROM [data-checker].[dbo].[Contracts] c WITH (NOLOCK)
        WHERE c.shiftWorkId = @shiftWorkId
           OR (
             c.shiftWorkId IS NULL
             AND @numberCar <> N''
             AND LTRIM(RTRIM(ISNULL(c.numberCar, N''))) = LTRIM(RTRIM(@numberCar))
             AND (
               (@caDoiSoat <> '' AND (c.caDoiSoat = @caDoiSoat OR CAST(c.createdAt AS DATE) = TRY_CAST(@caDoiSoat AS DATE)))
             )
           )
        ORDER BY c.id ASC;
      `),
    ]);

    const swCreatedAt =
      sw.createdAtStr || (shiftCaDoiSoat ? `${shiftCaDoiSoat}T00:00:00` : null);

    const qrContext =
      (sw.qrContext || '').trim() || buildDriverQrContext(sw.userId || rawUserId);

    const totalPrice = Number(sw.totalPrice || 0);
    const qrUrl = buildVietQrUrl(
      sw.bank_NumberId
        ? {
            bank_NumberId: sw.bank_NumberId,
            bank_NumberCard: sw.bank_NumberCard,
            bank_Type: sw.bank_Type,
            bank_AccountName: sw.bank_AccountName,
            bank_Url: sw.bank_Url,
          }
        : null,
      totalPrice,
      qrContext,
      sw.qrUrl
    );

    const trips = (tripsRes.recordset || []).map((t: any) => ({
      id: String(t.id),
      numberCar: t.numberCar || sw.numberCar || '',
      tpTimeStart: t.tpTimeStart || null,
      tpTimeEnd: t.tpTimeEnd || null,
      tpDistance: Number(t.tpDistance || 0),
      tpPrice: Number(t.tpPrice || 0),
      tpPickUp: t.tpPickUp || '',
      tpDropOut: t.tpDropOut || '',
      tpType: t.tpType || '',
      userId: t.userId || '',
      createdAt: t.createdAtStr || swCreatedAt,
    }));

    const contracts = (contractsRes.recordset || []).map((c: any) => ({
      ctId: String(c.id),
      numberCar: c.numberCar || sw.numberCar || '',
      ctKey: c.ctKey || '',
      ctAmount: Number(c.ctAmount || 0),
      ctDefaultDistance: c.ctDefaultDistance || '',
      ctOverDistance: c.ctOverDistance || '',
      ctSurcharge: Number(c.ctSurcharge || 0),
      ctPromotion: Number(c.ctPromotion || 0),
      totalPrice: Number(c.totalPrice || 0),
      userId: c.userId || '',
      createdAt: c.createdAtStr || swCreatedAt,
    }));

    const totalTripPrice = trips.reduce((sum: number, t: any) => sum + Number(t.tpPrice || 0), 0);
    const totalContractPrice = contracts.reduce(
      (sum: number, c: any) => sum + Number(c.totalPrice || 0),
      0
    );

    return jsonWithCors({
      id: String(sw.id),
      numberCar: sw.numberCar || '',
      userId: sw.userId || '',
      revenueByMonth: Number(sw.revenueByMonth || 0),
      revenueByDate: Number(sw.revenueByDate || 0),
      qrContext,
      qrUrl,
      discountOther: Number(sw.discountOther || 0),
      arrearsOther: Number(sw.arrearsOther || 0),
      totalPrice,
      walletGSM: Number(sw.walletGSM || 0),
      discountGSM: Number(sw.discountGSM || 0),
      discountNT: Number(sw.discountNT || 0),
      bank_Id: sw.bank_Id || '',
      createdAt: swCreatedAt,
      typeCar: sw.typeCar || '',
      area: sw.area || '',
      ranking: Number(sw.ranking || 0),
      gasmoney: Number(sw.gasmoney || 0),
      pre_postpaid: Number(sw.pre_postpaid || 0),
      trips,
      contracts,
      totalTrips: trips.length,
      totalContracts: contracts.length,
      totalTripPrice,
      totalContractPrice,
    });
  } catch (error: any) {
    console.error('Lỗi API GET /api/ShiftWork:', error);
    return jsonWithCors(
      { error: error?.message || 'Internal server error' },
      500
    );
  }
}
