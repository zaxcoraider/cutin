// Serverless function: POST /api/demo/start
import { answer } from '../../server/demo-live.js';

export const POST = answer('start');
