import sql from 'mssql';

const config: sql.config = {
  user: process.env.DB_USER || 'sa',
  password: process.env.DB_PASSWORD || '123',
  server: process.env.DB_SERVER || '100.92.125.84',
  port: parseInt(process.env.DB_PORT || '1433', 10),
  database: process.env.DB_NAME || 'checker-namthang',
  options: {
    encrypt: false, // For local or internal network SQL Server
    trustServerCertificate: true,
    enableArithAbort: true,
    connectTimeout: 30000,
    requestTimeout: 180000, // 3 phút để hỗ trợ chốt dữ liệu và đối soát khối lượng lớn
    useUTC: false, // Ngăn tedious chuyển đổi datetime SQL thành UTC gây lệch 7 tiếng so với giờ địa phương
  },
  pool: {
    max: 50,
    min: 5,
    idleTimeoutMillis: 60000,
  },
};

let poolPromise: Promise<sql.ConnectionPool> | null = null;

export async function getDbPool(): Promise<sql.ConnectionPool> {
  if (!poolPromise) {
    poolPromise = sql.connect(config).then(pool => {
      console.log('Connected to MS SQL Server successfully:', config.server, config.database);
      return pool;
    }).catch(err => {
      console.error('Database connection failed:', err);
      poolPromise = null;
      throw err;
    });
  }
  return poolPromise;
}

export async function checkServerHealth() {
  const start = Date.now();
  try {
    const pool = await getDbPool();
    const result = await pool.request().query('SELECT DB_NAME() AS currentDb, @@VERSION AS version, GETDATE() AS serverTime');
    const latency = Date.now() - start;
    return {
      online: true,
      server: config.server,
      database: result.recordset[0]?.currentDb || config.database,
      latencyMs: latency,
      timestamp: new Date().toISOString(),
      version: result.recordset[0]?.version?.split('\n')[0] || 'SQL Server',
    };
  } catch (err: any) {
    return {
      online: false,
      server: config.server,
      database: config.database,
      latencyMs: Date.now() - start,
      timestamp: new Date().toISOString(),
      error: err?.message || 'Không thể kết nối đến cơ sở dữ liệu',
    };
  }
}
