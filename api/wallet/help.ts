// Serverless function: POST /api/wallet/help
import { liveHelper } from '../../server/helper-live.js';

export const POST = async (request: Request): Promise<Response> => {
  try {
    return await liveHelper()(request);
  } catch (error) {
    console.error(`helper: ${error instanceof Error ? error.message : 'could not start'}`);
    return Response.json({ error: 'TRY_AGAIN' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
};
