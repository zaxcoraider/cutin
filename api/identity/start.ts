// Serverless function: POST /api/identity/start
import { identityServer } from '../../server/live.js';

export const POST = (request: Request): Promise<Response> => identityServer().start(request);
