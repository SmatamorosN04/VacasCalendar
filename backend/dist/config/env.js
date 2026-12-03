import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../../');
dotenv.config({ path: path.join(rootDir, '.env') });
export const env = {
    PORT: Number(process.env.PORT || 3000),
    HOST: process.env.HOST || '0.0.0.0',
    JWT_SECRET: process.env.JWT_SECRET || '187c2a3443a365fcb1a4ffaaf9dd2c7ef5fe87a054254bd08ea3e9f744f80367',
    DB_PATH: process.env.DB_PATH
        ? path.resolve(rootDir, process.env.DB_PATH)
        : path.join(rootDir, 'data/database.sqlite'),
    ADMIN_USERNAME: process.env.ADMIN_USERNAME || 'admin',
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'Admin123'
};
