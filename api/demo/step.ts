// Serverless function: POST /api/demo/step
import { answer } from '../../server/demo-live.js';

export const POST = answer('step');
