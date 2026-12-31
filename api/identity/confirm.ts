// Serverless function: POST /api/identity/confirm
import { identityServer } from '../../server/live.js';

export const POST = (request: Request): Promise<Response> => identityServer().confirm(request);
