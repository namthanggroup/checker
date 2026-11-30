import { NextRequest, NextResponse } from 'next/server';
import sql from 'mssql';
import { getDbPool } from '@/lib/db';
import { getAuthenticatedUser } from '@/lib/auth';
import { buildPhieuCheckerImportPayload, buildDriverQrContext } from '@/lib/phieuCheckerPayloadService';

export const dynamic = 'force-dynamic';
export const maxDuration = 180;

let tablesEnsured = false;

async function ensureDataCheckerTables(pool: sql.ConnectionPool) {
  if (tablesEnsured) return;

  await pool.request().query(`
    IF OBJECT_ID('[data-checker].[dbo].[ShiftWorks]', 'U') IS NULL
    BEGIN
      CREATE TABLE [data-checker].[dbo].[ShiftWorks] (
        id INT IDENTITY(1,1) PRIMARY KEY,
        numberCar NVARCHAR(50) NOT NULL,
        userId NVARCHAR(255) NULL,
        revenueByMonth DECIMAL(18, 2) NOT NULL DEFAULT 0,
        revenueByDate DECIMAL(18, 2) NOT NULL DEFAULT 0,
        qrContext NVARCHAR(MAX) NULL,
        qrUrl NVARCHAR(1000) NULL,
        discountOther DECIMAL(18, 2) NOT NULL DEFAULT 0,
        arrearsOther DECIMAL(18, 2) NOT NULL DEFAULT 0,
        totalPrice DECIMAL(18, 2) NOT NULL DEFAULT 0,
        walletGSM DECIMAL(18, 2) NOT NULL DEFAULT 0,
        discountGSM DECIMAL(18, 2) NOT NULL DEFAULT 0,
        discountNT DECIMAL(18, 2) NOT NULL DEFAULT 0,
        bank_Id NVARCHAR(100) NULL,
        createdAt DATETIME NULL,
        typeCar NVARCHAR(150) NULL,
        area NVARCHAR(100) NULL,
        ranking INT NOT NULL DEFAULT 0,
        gasmoney DECIMAL(18, 2) NOT NULL DEFAULT 0,
        pre_postpaid DECIMAL(18, 2) NOT NULL DEFAULT 0,
        caDoiSoat VARCHAR(20) NULL,
        updatedAt DATETIME NOT NULL DEFAULT GETDATE()
      );
      CREATE NONCLUSTERED INDEX IX_ShiftWorks_CaDoiSoat_Car
        ON [data-checker].[dbo].[ShiftWorks](caDoiSoat, numberCar);
      CREATE NONCLUSTERED INDEX IX_ShiftWorks_CreatedAt_Car
        ON [data-checker].[dbo].[ShiftWorks](createdAt, numberCar);
    END

    IF OBJECT_ID('[data-checker].[dbo].[Contracts]', 'U') IS NULL
    BEGIN
      CREATE TABLE [data-checker].[dbo].[Contracts] (
        id INT IDENTITY(1,1) PRIMARY KEY,
        shiftWorkId INT NULL,
        numberCar NVARCHAR(50) NULL,
        ctKey NVARCHAR(500) NULL,
        ctAmount DECIMAL(18, 2) NOT NULL DEFAULT 0,
        ctDefaultDistance NVARCHAR(100) NULL,
        ctOverDistance NVARCHAR(100) NULL,
        ctSurcharge DECIMAL(18, 2) NOT NULL DEFAULT 0,
        ctPromotion DECIMAL(18, 2) NOT NULL DEFAULT 0,
        totalPrice DECIMAL(18, 2) NOT NULL DEFAULT 0,
        userId NVARCHAR(255) NULL,
        createdAt DATETIME NULL,
        caDoiSoat VARCHAR(20) NULL,
        updatedAt DATETIME NOT NULL DEFAULT GETDATE()
      );
      CREATE NONCLUSTERED INDEX IX_Contracts_ShiftWorkId
        ON [data-checker].[dbo].[Contracts](shiftWorkId);
      CREATE NONCLUSTERED INDEX IX_Contracts_CaDoiSoat_Car
        ON [data-checker].[dbo].[Contracts](caDoiSoat, numberCar);
      CREATE NONCLUSTERED INDEX IX_Contracts_CreatedAt_Car
        ON [data-checker].[dbo].[Contracts](createdAt, numberCar);
    END

    IF OBJECT_ID('[data-checker].[dbo].[Trips]', 'U') IS NULL
    BEGIN
      CREATE TABLE [data-checker].[dbo].[Trips] (
        id INT IDENTITY(1,1) PRIMARY KEY,
        shiftWorkId INT NULL,
        numberCar NVARCHAR(50) NULL,
        tpTimeStart DATETIME NULL,
        tpTimeEnd DATETIME NULL,
        tpDistance DECIMAL(18, 2) NOT NULL DEFAULT 0,
        tpPrice DECIMAL(18, 2) NOT NULL DEFAULT 0,
        tpPickUp NVARCHAR(500) NULL,
        tpDropOut NVARCHAR(500) NULL,
        tpType NVARCHAR(100) NULL,
        userId NVARCHAR(255) NULL,
        createdAt DATETIME NULL,
        area NVARCHAR(100) NULL,
        caDoiSoat VARCHAR(20) NULL,
        updatedAt DATETIME NOT NULL DEFAULT GETDATE()
      );
      CREATE NONCLUSTERED INDEX IX_Trips_ShiftWorkId
        ON [data-checker].[dbo].[Trips](shiftWorkId);
      CREATE NONCLUSTERED INDEX IX_Trips_CaDoiSoat_Car
        ON [data-checker].[dbo].[Trips](caDoiSoat, numberCar);
      CREATE NONCLUSTERED INDEX IX_Trips_CreatedAt_Car
        ON [data-checker].[dbo].[Trips](createdAt, numberCar);
    END
  `);

  tablesEnsured = true;
}

function toVnIsoFromDate(d: Date): string | null {
  if (isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  const hh = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hh}:${get('minute')}:${get('second')}`;
}

function formatSqlIso(val: unknown, fallbackDateStr?: string): string | null {
  if (!val && !fallbackDateStr) return null;
  if (val instanceof Date) {
    return toVnIsoFromDate(val);
  }
  const s = String(val || fallbackDateStr || '').trim();
  if (!s) return null;

  // Placeholder ngày ca đối soát dạng YYYY-MM-DDT00:00:00.000Z (dành cho createdAt)
  if (fallbackDateStr && /^(\d{4})-(\d{2})-(\d{2})T00:00:00(?:\.0+)?Z$/i.test(s)) {
    const [, y, m, d] = s.match(/^(\d{4})-(\d{2})-(\d{2})/)!;
    return `${y}-${m}-${d}T00:00:00`;
  }

  // YYYY-MM-DD HH:mm:ss hoặc YYYY-MM-DDTHH:mm:ss KHÔNG có hậu tố múi giờ Z / +HH:mm -> giữ nguyên giờ Việt Nam
  const localIsoMatch = s.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?$/
  );
  if (localIsoMatch) {
    const [, y, m, d, hh = '00', mm = '00', ss = '00'] = localIsoMatch;
    return `${y}-${m}-${d}T${hh.padStart(2, '0')}:${mm}:${ss}`;
  }

  // DD/MM/YYYY HH:mm:ss
  const vnMatch = s.match(
    /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  );
  if (vnMatch) {
    const [, d, m, y, hh = '00', mm = '00', ss = '00'] = vnMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}T${hh.padStart(2, '0')}:${mm}:${ss.padStart(2, '0')}`;
  }

  // Chuỗi ISO có Z hoặc offset (ví dụ 2026-11-16T00:21:59.000Z) -> đổi chuẩn sang Asia/Ho_Chi_Minh (+07:00)
  const parsed = new Date(s);
  return toVnIsoFromDate(parsed);
}

function extractDayKey(val: unknown, fallback: string = ''): string {
  const s = String(val || '').trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const vn = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
  if (vn) return `${vn[3]}-${vn[2].padStart(2, '0')}-${vn[1].padStart(2, '0')}`;
  return fallback;
}

function toNum(val: unknown): number {
  const n = Number(val ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const clientUserIdHeader = request.headers.get('x-user-id');

    const body = await request.json();
    const clientUserId = body?.userId ?? clientUserIdHeader;
    const clientCongTyId = body?.congTyId ?? body?.meta?.congTyId ?? null;

    if (!auth && !clientUserId) {
      return NextResponse.json({ success: false, error: 'Phiên đăng nhập không hợp lệ' }, { status: 401 });
    }

    const pool = await getDbPool();
    await ensureDataCheckerTables(pool);

    let shiftWorks: any[] | null = Array.isArray(body?.shiftWorks) ? body.shiftWorks : null;
    let unmatchedContracts = Number(body?.meta?.unmatchedContracts || 0);
    let unmatchedTrips = Number(body?.meta?.unmatchedTrips || 0);

    // Chế độ tối ưu tốc độ cao: tổng hợp trực tiếp trên Server (không cần trình duyệt tải 10MB rồi gửi ngược 6MB)
    if (!shiftWorks && body?.caDoiSoat) {
      const built = await buildPhieuCheckerImportPayload(pool, {
        caDoiSoat: String(body.caDoiSoat),
        khuVuc: body.khuVuc ? String(body.khuVuc) : 'ALL',
        auth,
        clientUserId,
        clientCongTyId,
        forceRefresh: body?.forceRefresh !== false,
      });
      shiftWorks = built.shiftWorks;
      unmatchedContracts = built.unmatchedContracts;
      unmatchedTrips = built.unmatchedTrips;
    }

    if (!shiftWorks || shiftWorks.length === 0) {
      return NextResponse.json({ success: false, error: 'Không có dữ liệu ShiftWorks để nhập' }, { status: 400 });
    }
    if (shiftWorks.length > 10000) {
      return NextResponse.json({ success: false, error: 'Số lượng ShiftWorks vượt giới hạn cho phép' }, { status: 413 });
    }

    let totalContracts = 0;
    let totalTrips = 0;
    for (const item of shiftWorks) {
      if (!item?.shiftWork || typeof item.shiftWork !== 'object') {
        return NextResponse.json({ success: false, error: 'Dữ liệu ShiftWorks không đúng định dạng' }, { status: 400 });
      }
      totalContracts += Array.isArray(item.contracts) ? item.contracts.length : 0;
      totalTrips += Array.isArray(item.trips) ? item.trips.length : 0;
    }
    if (totalContracts + totalTrips > 100000) {
      return NextResponse.json({ success: false, error: 'Tổng số hợp đồng và cuốc xe vượt giới hạn' }, { status: 413 });
    }

    const metaCaDoiSoat = extractDayKey(
      body?.caDoiSoat || body?.meta?.caDoiSoat || shiftWorks[0]?.shiftWork?.createdAt || '',
      new Date().toISOString().slice(0, 10)
    );

    const swPayload: any[] = [];
    const ctPayload: any[] = [];
    const tpPayload: any[] = [];

    shiftWorks.forEach((item: any, idx: number) => {
      const sw = item.shiftWork || {};
      const rowCa = extractDayKey(sw.createdAt, metaCaDoiSoat);
      const swArea = String(sw.area || '').trim().slice(0, 100);
      const swCar = String(sw.numberCar || '').trim().slice(0, 50);
      const swUser = String(sw.userId || '').trim().slice(0, 255);

      swPayload.push({
        rowIdx: idx,
        numberCar: swCar,
        userId: swUser,
        revenueByMonth: toNum(sw.revenueByMonth),
        revenueByDate: toNum(sw.revenueByDate),
        qrContext: sw.qrContext ? String(sw.qrContext).trim() : buildDriverQrContext(null, swUser),
        qrUrl: sw.qrUrl ? String(sw.qrUrl).slice(0, 1000) : '',
        discountOther: toNum(sw.discountOther),
        arrearsOther: toNum(sw.arrearsOther),
        totalPrice: toNum(sw.totalPrice),
        walletGSM: toNum(sw.walletGSM),
        discountGSM: toNum(sw.discountGSM),
        discountNT: toNum(sw.discountNT),
        bank_Id: String(sw.bank_Id || '').trim().slice(0, 100),
        createdAt: formatSqlIso(sw.createdAt, rowCa),
        typeCar: String(sw.typeCar || '').trim().slice(0, 150),
        area: swArea,
        ranking: Math.round(toNum(sw.ranking)),
        gasmoney: toNum(sw.gasmoney),
        pre_postpaid: toNum(sw.pre_postpaid),
        caDoiSoat: rowCa,
      });

      const cts = Array.isArray(item.contracts) ? item.contracts : [];
      for (const ct of cts) {
        const ctCa = extractDayKey(ct.createdAt, rowCa);
        ctPayload.push({
          i: idx,
          c: String(ct.numberCar || swCar).trim().slice(0, 50),
          k: String(ct.ctKey || '').trim().slice(0, 500),
          am: toNum(ct.ctAmount),
          dd: String(ct.ctDefaultDistance || '').trim().slice(0, 100),
          od: String(ct.ctOverDistance || '').trim().slice(0, 100),
          su: toNum(ct.ctSurcharge),
          pr: toNum(ct.ctPromotion),
          tp: toNum(ct.totalPrice),
          us: String(ct.userId || swUser).trim().slice(0, 255),
          ca: ctCa !== metaCaDoiSoat ? ctCa : undefined,
        });
      }

      const tps = Array.isArray(item.trips) ? item.trips : [];
      for (const tp of tps) {
        const tpCa = extractDayKey(tp.createdAt, rowCa);
        tpPayload.push({
          i: idx,
          c: String(tp.numberCar || swCar).trim().slice(0, 50),
          s: formatSqlIso(tp.tpTimeStart),
          e: formatSqlIso(tp.tpTimeEnd),
          d: toNum(tp.tpDistance),
          p: toNum(tp.tpPrice),
          u: String(tp.tpPickUp || '').trim().slice(0, 500),
          o: String(tp.tpDropOut || '').trim().slice(0, 500),
          t: String(tp.tpType || '').trim().slice(0, 100),
          us: String(tp.userId || swUser).trim().slice(0, 255),
          a: String(tp.area || tp.areas || swArea).trim().slice(0, 100),
          ca: tpCa !== metaCaDoiSoat ? tpCa : undefined,
        });
      }
    });

    const req = pool.request();
    req.input('caDoiSoat', sql.VarChar(20), metaCaDoiSoat);
    req.input('swJson', sql.NVarChar(sql.MAX), JSON.stringify(swPayload));
    req.input('ctJson', sql.NVarChar(sql.MAX), JSON.stringify(ctPayload));
    req.input('tpJson', sql.NVarChar(sql.MAX), JSON.stringify(tpPayload));

    // Giải mã toàn bộ JSON ra các bảng tạm #StagedSw, #StagedCt, #StagedTp TRƯỚC KHI mở BEGIN TRAN
    // để thời gian giữ khóa ghi (Write Lock) trên database data-checker giảm xuống < 100ms!
    await req.query(`
      SET NOCOUNT ON;
      SET XACT_ABORT ON;

      CREATE TABLE #StagedSw (
        rowIdx INT NOT NULL PRIMARY KEY,
        numberCar NVARCHAR(50) NOT NULL,
        userId NVARCHAR(255) NULL,
        revenueByMonth DECIMAL(18, 2) NOT NULL,
        revenueByDate DECIMAL(18, 2) NOT NULL,
        qrContext NVARCHAR(MAX) NULL,
        qrUrl NVARCHAR(1000) NULL,
        discountOther DECIMAL(18, 2) NOT NULL,
        arrearsOther DECIMAL(18, 2) NOT NULL,
        totalPrice DECIMAL(18, 2) NOT NULL,
        walletGSM DECIMAL(18, 2) NOT NULL,
        discountGSM DECIMAL(18, 2) NOT NULL,
        discountNT DECIMAL(18, 2) NOT NULL,
        bank_Id NVARCHAR(100) NULL,
        createdAt DATETIME NULL,
        typeCar NVARCHAR(150) NULL,
        area NVARCHAR(100) NULL,
        ranking INT NOT NULL,
        gasmoney DECIMAL(18, 2) NOT NULL,
        pre_postpaid DECIMAL(18, 2) NOT NULL,
        caDoiSoat VARCHAR(20) NULL
      );

      INSERT INTO #StagedSw
      SELECT
        rowIdx, numberCar, userId, revenueByMonth, revenueByDate, qrContext, qrUrl,
        discountOther, arrearsOther, totalPrice, walletGSM, discountGSM, discountNT,
        bank_Id, TRY_CAST(createdAt AS DATETIME), typeCar, area, ranking, gasmoney, pre_postpaid, caDoiSoat
      FROM OPENJSON(@swJson)
      WITH (
        rowIdx INT '$.rowIdx',
        numberCar NVARCHAR(50) '$.numberCar',
        userId NVARCHAR(255) '$.userId',
        revenueByMonth DECIMAL(18, 2) '$.revenueByMonth',
        revenueByDate DECIMAL(18, 2) '$.revenueByDate',
        qrContext NVARCHAR(MAX) '$.qrContext',
        qrUrl NVARCHAR(1000) '$.qrUrl',
        discountOther DECIMAL(18, 2) '$.discountOther',
        arrearsOther DECIMAL(18, 2) '$.arrearsOther',
        totalPrice DECIMAL(18, 2) '$.totalPrice',
        walletGSM DECIMAL(18, 2) '$.walletGSM',
        discountGSM DECIMAL(18, 2) '$.discountGSM',
        discountNT DECIMAL(18, 2) '$.discountNT',
        bank_Id NVARCHAR(100) '$.bank_Id',
        createdAt VARCHAR(30) '$.createdAt',
        typeCar NVARCHAR(150) '$.typeCar',
        area NVARCHAR(100) '$.area',
        ranking INT '$.ranking',
        gasmoney DECIMAL(18, 2) '$.gasmoney',
        pre_postpaid DECIMAL(18, 2) '$.pre_postpaid',
        caDoiSoat VARCHAR(20) '$.caDoiSoat'
      );

      CREATE TABLE #StagedCt (
        rowIdx INT NOT NULL,
        numberCar NVARCHAR(50) NULL,
        ctKey NVARCHAR(500) NULL,
        ctAmount DECIMAL(18, 2) NOT NULL,
        ctDefaultDistance NVARCHAR(100) NULL,
        ctOverDistance NVARCHAR(100) NULL,
        ctSurcharge DECIMAL(18, 2) NOT NULL,
        ctPromotion DECIMAL(18, 2) NOT NULL,
        totalPrice DECIMAL(18, 2) NOT NULL,
        userId NVARCHAR(255) NULL,
        createdAt DATETIME NULL,
        caDoiSoat VARCHAR(20) NULL
      );

      IF LEN(@ctJson) > 2
      BEGIN
        INSERT INTO #StagedCt
        SELECT
          i, c, k, am, dd, od, su, pr, tp, us,
          COALESCE(TRY_CAST(ca AS DATETIME), TRY_CAST(@caDoiSoat AS DATETIME)),
          COALESCE(ca, @caDoiSoat)
        FROM OPENJSON(@ctJson)
        WITH (
          i INT '$.i',
          c NVARCHAR(50) '$.c',
          k NVARCHAR(500) '$.k',
          am DECIMAL(18, 2) '$.am',
          dd NVARCHAR(100) '$.dd',
          od NVARCHAR(100) '$.od',
          su DECIMAL(18, 2) '$.su',
          pr DECIMAL(18, 2) '$.pr',
          tp DECIMAL(18, 2) '$.tp',
          us NVARCHAR(255) '$.us',
          ca VARCHAR(20) '$.ca'
        );
      END

      CREATE TABLE #StagedTp (
        rowIdx INT NOT NULL,
        numberCar NVARCHAR(50) NULL,
        tpTimeStart DATETIME NULL,
        tpTimeEnd DATETIME NULL,
        tpDistance DECIMAL(18, 2) NOT NULL,
        tpPrice DECIMAL(18, 2) NOT NULL,
        tpPickUp NVARCHAR(500) NULL,
        tpDropOut NVARCHAR(500) NULL,
        tpType NVARCHAR(100) NULL,
        userId NVARCHAR(255) NULL,
        createdAt DATETIME NULL,
        area NVARCHAR(100) NULL,
        caDoiSoat VARCHAR(20) NULL
      );

      IF LEN(@tpJson) > 2
      BEGIN
        INSERT INTO #StagedTp
        SELECT
          i, c, TRY_CAST(s AS DATETIME), TRY_CAST(e AS DATETIME),
          d, p, u, o, t, us,
          COALESCE(TRY_CAST(ca AS DATETIME), TRY_CAST(@caDoiSoat AS DATETIME)),
          a, COALESCE(ca, @caDoiSoat)
        FROM OPENJSON(@tpJson)
        WITH (
          i INT '$.i',
          c NVARCHAR(50) '$.c',
          s VARCHAR(30) '$.s',
          e VARCHAR(30) '$.e',
          d DECIMAL(18, 2) '$.d',
          p DECIMAL(18, 2) '$.p',
          u NVARCHAR(500) '$.u',
          o NVARCHAR(500) '$.o',
          t NVARCHAR(100) '$.t',
          us NVARCHAR(255) '$.us',
          a NVARCHAR(100) '$.a',
          ca VARCHAR(20) '$.ca'
        );
      END

      DECLARE @caDate DATETIME = TRY_CAST(@caDoiSoat AS DATETIME);
      DECLARE @caNextDate DATETIME = CASE WHEN @caDate IS NOT NULL THEN DATEADD(DAY, 1, @caDate) ELSE NULL END;

      BEGIN TRAN;

      CREATE TABLE #OldShiftIds (id INT NOT NULL PRIMARY KEY);

      INSERT INTO #OldShiftIds(id)
      SELECT DISTINCT u.id
      FROM (
        SELECT sw.id FROM [data-checker].[dbo].[ShiftWorks] sw
        WHERE sw.caDoiSoat = @caDoiSoat
          AND (
            sw.numberCar IN (SELECT numberCar FROM #StagedSw WHERE numberCar <> '')
            OR (sw.area IS NOT NULL AND sw.area <> '' AND sw.area IN (SELECT area FROM #StagedSw WHERE area IS NOT NULL AND area <> ''))
          )
        UNION ALL
        SELECT sw.id FROM [data-checker].[dbo].[ShiftWorks] sw
        WHERE @caDate IS NOT NULL AND sw.caDoiSoat IS NULL
          AND sw.createdAt >= @caDate AND sw.createdAt < @caNextDate
          AND (
            sw.numberCar IN (SELECT numberCar FROM #StagedSw WHERE numberCar <> '')
            OR (sw.area IS NOT NULL AND sw.area <> '' AND sw.area IN (SELECT area FROM #StagedSw WHERE area IS NOT NULL AND area <> ''))
          )
      ) u;

      DELETE t FROM [data-checker].[dbo].[Trips] t WHERE t.shiftWorkId IN (SELECT id FROM #OldShiftIds);
      DELETE t FROM [data-checker].[dbo].[Trips] t WHERE t.caDoiSoat = @caDoiSoat AND t.numberCar IN (SELECT numberCar FROM #StagedSw WHERE numberCar <> '');
      IF @caDate IS NOT NULL
      BEGIN
        DELETE t FROM [data-checker].[dbo].[Trips] t WHERE t.caDoiSoat IS NULL AND t.createdAt >= @caDate AND t.createdAt < @caNextDate AND t.numberCar IN (SELECT numberCar FROM #StagedSw WHERE numberCar <> '');
      END

      DELETE c FROM [data-checker].[dbo].[Contracts] c WHERE c.shiftWorkId IN (SELECT id FROM #OldShiftIds);
      DELETE c FROM [data-checker].[dbo].[Contracts] c WHERE c.caDoiSoat = @caDoiSoat AND c.numberCar IN (SELECT numberCar FROM #StagedSw WHERE numberCar <> '');
      IF @caDate IS NOT NULL
      BEGIN
        DELETE c FROM [data-checker].[dbo].[Contracts] c WHERE c.caDoiSoat IS NULL AND c.createdAt >= @caDate AND c.createdAt < @caNextDate AND c.numberCar IN (SELECT numberCar FROM #StagedSw WHERE numberCar <> '');
      END

      DELETE sw FROM [data-checker].[dbo].[ShiftWorks] sw WHERE sw.id IN (SELECT id FROM #OldShiftIds);

      CREATE TABLE #InsertedShiftMap (rowIdx INT NOT NULL PRIMARY KEY, id INT NOT NULL);

      MERGE [data-checker].[dbo].[ShiftWorks] AS target
      USING #StagedSw AS src
      ON 1 = 0
      WHEN NOT MATCHED THEN
        INSERT (
          numberCar, userId, revenueByMonth, revenueByDate, qrContext, qrUrl,
          discountOther, arrearsOther, totalPrice, walletGSM, discountGSM, discountNT,
          bank_Id, createdAt, typeCar, area, ranking, gasmoney, pre_postpaid, caDoiSoat, updatedAt
        )
        VALUES (
          src.numberCar, src.userId, src.revenueByMonth, src.revenueByDate, src.qrContext, src.qrUrl,
          src.discountOther, src.arrearsOther, src.totalPrice, src.walletGSM, src.discountGSM, src.discountNT,
          src.bank_Id, src.createdAt, src.typeCar, src.area, src.ranking, src.gasmoney, src.pre_postpaid, src.caDoiSoat, GETDATE()
        )
        OUTPUT src.rowIdx, INSERTED.id INTO #InsertedShiftMap(rowIdx, id);

      INSERT INTO [data-checker].[dbo].[Contracts] (
        shiftWorkId, numberCar, ctKey, ctAmount, ctDefaultDistance, ctOverDistance,
        ctSurcharge, ctPromotion, totalPrice, userId, createdAt, caDoiSoat, updatedAt
      )
      SELECT
        m.id, c.numberCar, c.ctKey, c.ctAmount, c.ctDefaultDistance, c.ctOverDistance,
        c.ctSurcharge, c.ctPromotion, c.totalPrice, c.userId, c.createdAt, c.caDoiSoat, GETDATE()
      FROM #StagedCt c
      LEFT JOIN #InsertedShiftMap m ON c.rowIdx = m.rowIdx;

      INSERT INTO [data-checker].[dbo].[Trips] (
        shiftWorkId, numberCar, tpTimeStart, tpTimeEnd, tpDistance, tpPrice,
        tpPickUp, tpDropOut, tpType, userId, createdAt, area, caDoiSoat, updatedAt
      )
      SELECT
        m.id, t.numberCar, t.tpTimeStart, t.tpTimeEnd, t.tpDistance, t.tpPrice,
        t.tpPickUp, t.tpDropOut, t.tpType, t.userId, t.createdAt, t.area, t.caDoiSoat, GETDATE()
      FROM #StagedTp t
      LEFT JOIN #InsertedShiftMap m ON t.rowIdx = m.rowIdx;

      COMMIT TRAN;

      DROP TABLE IF EXISTS #InsertedShiftMap;
      DROP TABLE IF EXISTS #OldShiftIds;
      DROP TABLE IF EXISTS #StagedTp;
      DROP TABLE IF EXISTS #StagedCt;
      DROP TABLE IF EXISTS #StagedSw;
    `);

    return NextResponse.json({
      success: true,
      counts: {
        shiftWorks: shiftWorks.length,
        contracts: totalContracts,
        trips: totalTrips,
      },
      unmatched: {
        contracts: unmatchedContracts,
        trips: unmatchedTrips,
      },
      database: 'data-checker',
      tables: ['dbo.ShiftWorks', 'dbo.Contracts', 'dbo.Trips'],
    });
  } catch (error: any) {
    console.error('Lỗi nhập Phiếu Checker (v2) vào data-checker:', error);
    return NextResponse.json(
      {
        success: false,
        error: error?.message || 'Không thể lưu Phiếu Checker (v2) vào database data-checker',
      },
      { status: 500 }
    );
  }
}


function buildSwScopeFilterSql(
  congTyId: number | null,
  khuVuc: string,
  alias: string = 'sw'
): { sqlCond: string; scopeLabel: string } {
  const kv = (khuVuc || 'ALL').trim();
  const kvLower = kv.toLowerCase();

  if (kv && kv !== 'ALL') {
    if (kvLower.includes('cà mau') || kvLower.includes('ca mau')) {
      return {
        sqlCond: `AND (${alias}.area IN ('CAMAU', 'BAOGIA') OR ${alias}.numberCar LIKE 'CM%')`,
        scopeLabel: `Khu vực: ${kv}`,
      };
    }
    if (kvLower.includes('bạc liêu') || kvLower.includes('bac lieu')) {
      return {
        sqlCond: `AND (${alias}.area = 'BACLIEU' OR ${alias}.numberCar LIKE 'BL%' OR ${alias}.numberCar LIKE 'PLFBL%')`,
        scopeLabel: `Khu vực: ${kv}`,
      };
    }
    if (kvLower.includes('sóc trăng') || kvLower.includes('soc trang')) {
      return {
        sqlCond: `AND (${alias}.area = 'SOCTRANG' OR ${alias}.numberCar LIKE 'ST%' OR ${alias}.numberCar LIKE 'PLFST%')`,
        scopeLabel: `Khu vực: ${kv}`,
      };
    }
    if (kvLower.includes('hậu giang') || kvLower.includes('hau giang')) {
      return {
        sqlCond: `AND (${alias}.area = 'HAUGIANG' OR ${alias}.numberCar LIKE 'HG%')`,
        scopeLabel: `Khu vực: ${kv}`,
      };
    }
    if (kvLower.includes('vĩnh long') || kvLower.includes('vinh long')) {
      return {
        sqlCond: `AND (${alias}.area IN ('VINHLONG', 'TRAVINH') OR ${alias}.numberCar LIKE 'VL%')`,
        scopeLabel: `Khu vực: ${kv}`,
      };
    }
    if (kvLower.includes('cần thơ') || kvLower.includes('can tho')) {
      return {
        sqlCond: `AND (${alias}.area = 'CANTHO' OR ${alias}.numberCar LIKE 'CT%')`,
        scopeLabel: `Khu vực: ${kv}`,
      };
    }
    if (kvLower.includes('an giang')) {
      return {
        sqlCond: `AND (${alias}.area IN ('ANGIANG', 'LONGXUYEN', 'CHAUDOC') OR ${alias}.numberCar LIKE 'AG%')`,
        scopeLabel: `Khu vực: ${kv}`,
      };
    }
    if (kvLower.includes('phú quốc') || kvLower.includes('phu quoc')) {
      return {
        sqlCond: `AND (${alias}.area = 'PHUQUOC' OR ${alias}.numberCar LIKE 'PQ%')`,
        scopeLabel: `Khu vực: ${kv}`,
      };
    }
    if (kvLower.includes('rạch giá') || kvLower.includes('rach gia') || kvLower.includes('kiên giang')) {
      return {
        sqlCond: `AND (${alias}.area IN ('RACHGIA', 'KIENGIANG') OR ${alias}.numberCar LIKE 'RG%' OR ${alias}.numberCar LIKE 'KG%' OR ${alias}.numberCar LIKE 'TH%')`,
        scopeLabel: `Khu vực: ${kv}`,
      };
    }
  }

  if (congTyId === 1) {
    return {
      sqlCond: `AND (${alias}.area IN ('ANGIANG', 'LONGXUYEN', 'CHAUDOC') OR ${alias}.numberCar LIKE 'AG%')`,
      scopeLabel: 'CHI NHÁNH CÔNG TY CP NAM THẮNG RẠCH GIÁ (AN GIANG)',
    };
  }
  if (congTyId === 2) {
    return {
      sqlCond: `AND (${alias}.area IN ('RACHGIA', 'KIENGIANG') OR ${alias}.numberCar LIKE 'RG%' OR ${alias}.numberCar LIKE 'KG%' OR ${alias}.numberCar LIKE 'TH%')`,
      scopeLabel: 'CÔNG TY CỔ PHẦN NAM THẮNG RẠCH GIÁ',
    };
  }
  if (congTyId === 3) {
    return {
      sqlCond: `AND (${alias}.area IN ('VINHLONG', 'CANTHO', 'TRAVINH') OR ${alias}.numberCar LIKE 'VL%' OR ${alias}.numberCar LIKE 'CT%')`,
      scopeLabel: 'CÔNG TY CỔ PHẦN NAM THẮNG VĨNH LONG',
    };
  }
  if (congTyId === 4) {
    return {
      sqlCond: `AND (${alias}.area IN ('BACLIEU', 'SOCTRANG', 'HAUGIANG') OR ${alias}.numberCar LIKE 'BL%' OR ${alias}.numberCar LIKE 'ST%' OR ${alias}.numberCar LIKE 'HG%' OR ${alias}.numberCar LIKE 'PLFBL%' OR ${alias}.numberCar LIKE 'PLFST%')`,
      scopeLabel: 'CÔNG TY CỔ PHẦN NAM THẮNG BẠC LIÊU',
    };
  }
  if (congTyId === 5) {
    return {
      sqlCond: `AND (${alias}.area IN ('CAMAU', 'BAOGIA') OR ${alias}.numberCar LIKE 'CM%')`,
      scopeLabel: 'CÔNG TY CỔ PHẦN BẢO GIA CÀ MAU',
    };
  }
  if (congTyId === 6) {
    return {
      sqlCond: `AND (${alias}.area = 'PHUQUOC' OR ${alias}.numberCar LIKE 'PQ%')`,
      scopeLabel: 'CÔNG TY CỔ PHẦN NAM THẮNG PHÚ QUỐC',
    };
  }

  return {
    sqlCond: '',
    scopeLabel: 'Toàn hệ thống Nam Thắng Group',
  };
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    const clientUserIdHeader = request.headers.get('x-user-id');
    const body = await request.json().catch(() => ({}));
    const { searchParams } = new URL(request.url);

    const clientUserId = body?.userId ?? searchParams.get('userId') ?? clientUserIdHeader;
    const rawShiftWorkId = body?.shiftWorkId ?? searchParams.get('shiftWorkId');

    const pool = await getDbPool();
    await ensureDataCheckerTables(pool);

    // Chế độ 1: Xóa 1 phiếu Checker (v2) đơn lẻ theo shiftWorkId
    if (rawShiftWorkId && Number(rawShiftWorkId) > 0) {
      const swId = Number(rawShiftWorkId);
      const delSingleReq = pool.request();
      delSingleReq.input('swId', sql.Int, swId);
      const resSingle = await delSingleReq.query(`
        SET NOCOUNT ON;
        SET XACT_ABORT ON;

        DECLARE @delTp INT = 0, @delCt INT = 0, @delSw INT = 0;

        BEGIN TRAN;
          DELETE FROM [data-checker].[dbo].[Trips] WHERE shiftWorkId = @swId;
          SET @delTp = @@ROWCOUNT;

          DELETE FROM [data-checker].[dbo].[Contracts] WHERE shiftWorkId = @swId;
          SET @delCt = @@ROWCOUNT;

          DELETE FROM [data-checker].[dbo].[ShiftWorks] WHERE id = @swId;
          SET @delSw = @@ROWCOUNT;
        COMMIT TRAN;

        SELECT @delSw AS shiftWorks, @delCt AS contracts, @delTp AS trips;
      `);
      const counts = resSingle.recordset?.[0] || { shiftWorks: 0, contracts: 0, trips: 0 };
      return NextResponse.json({
        success: true,
        mode: 'single',
        shiftWorkId: swId,
        counts,
      });
    }

    // Chế độ 2: Xóa toàn bộ Phiếu Checker (v2) theo Ca đối soát & Phạm vi Công ty / Khu vực
    if (!auth && !clientUserId) {
      return NextResponse.json({ success: false, error: 'Phiên đăng nhập không hợp lệ' }, { status: 401 });
    }

    const rawCa = String(body?.caDoiSoat || searchParams.get('caDoiSoat') || '').trim();
    const caDoiSoat = extractDayKey(rawCa);
    if (!caDoiSoat) {
      return NextResponse.json({ success: false, error: 'Vui lòng chọn ngày ca đối soát cần xóa Phiếu Checker (v2)' }, { status: 400 });
    }

    let isAdmin = auth?.isAdmin ?? false;
    let effectiveCongTyId: number | null = auth?.congTyId ?? (body?.congTyId ? Number(body.congTyId) : null);

    if (!auth && clientUserId && /^\d+$/.test(String(clientUserId))) {
      const uRes = await pool
        .request()
        .input('uid', sql.Int, Number(clientUserId))
        .query(`SELECT vaiTro, congTyId FROM [checker-namthang].[dbo].[taiKhoan] WITH (NOLOCK) WHERE id = @uid`);
      if (uRes.recordset.length > 0) {
        const uRow = uRes.recordset[0];
        isAdmin = String(uRow.vaiTro || '').toUpperCase() === 'ADMIN';
        effectiveCongTyId = uRow.congTyId ?? effectiveCongTyId;
      }
    }

    const khuVuc = String(body?.khuVuc || searchParams.get('khuVuc') || 'ALL').trim();
    const { sqlCond, scopeLabel } = buildSwScopeFilterSql(
      isAdmin ? (body?.congTyId ? Number(body.congTyId) : null) : effectiveCongTyId,
      khuVuc,
      'sw'
    );

    const delReq = pool.request();
    delReq.input('caDoiSoat', sql.VarChar(20), caDoiSoat);
    const delRes = await delReq.query(`
      SET NOCOUNT ON;
      SET XACT_ABORT ON;

      DECLARE @caDate DATETIME = TRY_CAST(@caDoiSoat AS DATETIME);
      DECLARE @caNextDate DATETIME = CASE WHEN @caDate IS NOT NULL THEN DATEADD(DAY, 1, @caDate) ELSE NULL END;

      CREATE TABLE #DelShiftIds (id INT NOT NULL PRIMARY KEY);

      INSERT INTO #DelShiftIds (id)
      SELECT DISTINCT sw.id
      FROM [data-checker].[dbo].[ShiftWorks] sw WITH (NOLOCK)
      WHERE (
        sw.caDoiSoat = @caDoiSoat
        OR (@caDate IS NOT NULL AND sw.createdAt >= @caDate AND sw.createdAt < @caNextDate)
      )
      ${sqlCond};

      DECLARE @delTp INT = 0, @delCt INT = 0, @delSw INT = 0;

      BEGIN TRAN;
        DELETE t
        FROM [data-checker].[dbo].[Trips] t
        INNER JOIN #DelShiftIds d ON t.shiftWorkId = d.id;
        SET @delTp = @@ROWCOUNT;

        DELETE c
        FROM [data-checker].[dbo].[Contracts] c
        INNER JOIN #DelShiftIds d ON c.shiftWorkId = d.id;
        SET @delCt = @@ROWCOUNT;

        DELETE sw
        FROM [data-checker].[dbo].[ShiftWorks] sw
        INNER JOIN #DelShiftIds d ON sw.id = d.id;
        SET @delSw = @@ROWCOUNT;
      COMMIT TRAN;

      DROP TABLE IF EXISTS #DelShiftIds;

      SELECT @delSw AS shiftWorks, @delCt AS contracts, @delTp AS trips;
    `);

    const counts = delRes.recordset?.[0] || { shiftWorks: 0, contracts: 0, trips: 0 };

    return NextResponse.json({
      success: true,
      mode: 'shift',
      caDoiSoat,
      scopeLabel,
      counts,
    });
  } catch (error: any) {
    console.error('Lỗi xóa Phiếu Checker (v2) khỏi data-checker:', error);
    return NextResponse.json(
      {
        success: false,
        error: error?.message || 'Không thể xóa Phiếu Checker (v2) khỏi database data-checker',
      },
      { status: 500 }
    );
  }
}
