import 'dotenv/config';
import { DataSource } from 'typeorm';
import { dbPoolSize } from './db-pool';
const url = process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL;

export default new DataSource({
  type: 'postgres',
  url,
  ssl: url?.includes('neon.tech') ? true : false,
  // connections the migration CLI may hold (DB_POOL_SIZE, default 5; see db-pool.ts)
  poolSize: dbPoolSize(process.env),
  entities: ['src/**/*.entity.ts'],
  migrations: ['src/migrations/*.ts'],
  synchronize: false,
});
