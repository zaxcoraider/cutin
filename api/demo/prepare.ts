// Serverless function: POST /api/demo/prepare
import { answer } from '../../server/demo-live.js';

export const POST = answer('prepare');
