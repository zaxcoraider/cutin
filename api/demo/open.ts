// Serverless function: POST /api/demo/open
import { answer } from '../../server/demo-live.js';

export const POST = answer('open');
