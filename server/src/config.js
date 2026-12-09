import 'dotenv/config';

const prod = process.env.NODE_ENV === 'production';
const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set before the server can start`);
  return value;
};

export const config = {
  prod,
  port: Number(process.env.PORT) || 5000,
  mongoUri: required('MONGO_URI'),
  accessSecret: required('JWT_ACCESS_SECRET'),
  refreshSecret: required('JWT_REFRESH_SECRET'),
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  seedPassword: process.env.SEED_PASSWORD || 'ChangeMe@123',
  separationOfDuties: process.env.SEPARATION_OF_DUTIES !== 'false',
  accessTtl: '15m',
  refreshTtl: '7d',
};
