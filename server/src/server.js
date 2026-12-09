import mongoose from 'mongoose';
import { config } from './config.js';
import { createApp } from './app.js';

mongoose.set('strictQuery', true);
await mongoose.connect(config.mongoUri);
await mongoose.syncIndexes(); // make sure unique constraints exist
const app = createApp();
const server = app.listen(config.port, () => console.log(`API ready on http://localhost:${config.port}`));
const stop = async () => { server.close(); await mongoose.disconnect(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
