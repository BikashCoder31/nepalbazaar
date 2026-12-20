import mysql, { type ExecuteValues, type PoolOptions } from 'mysql2/promise';

// Per worker. Catalogue requests can fan out to many independent reads.
// Keep space in the same FIFO for batches and atomic rate-limit checks.
const statementLimit = 512;
const transactionHeadroom = 32;

export function createMariaDbPool(options: PoolOptions, size = '4') {
  const connectionLimit = Number(size);
  if (!/^[1-9]\d*$/.test(size) || !Number.isSafeInteger(connectionLimit) || connectionLimit > 32) {
    throw new Error('DB_POOL_SIZE must be a whole number from 1 to 32.');
  }
  const pool = mysql.createPool({
    ...options,
    connectionLimit,
    waitForConnections: true,
    queueLimit: statementLimit + transactionHeadroom,
  });
  let outstanding = 0;
  return {
    // A transaction owns its connection through commit or rollback and lock cleanup.
    getConnection: () => pool.getConnection(),
    async execute(sql: string, values: ExecuteValues) {
      if (outstanding >= statementLimit) {
        throw Object.assign(new Error('The site is busy. Please wait a moment.'), { code: 'DB_POOL_BUSY' });
      }
      outstanding++;
      try {
        return await pool.execute(sql, values);
      } finally {
        outstanding--;
      }
    },
  };
}

export type MariaDbPool = ReturnType<typeof createMariaDbPool>;
