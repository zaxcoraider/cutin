// Serverless function: POST /api/payouts from the pages, and GET once a day from the host's timer as a backup.
import { livePayouts } from '../server/payouts-live.js';

const answer = async (request: Request): Promise<Response> => {
  try {
    return await livePayouts()(request);
  } catch (error) {
    console.error(`payouts: ${error instanceof Error ? error.message : 'could not start'}`);
    return Response.json({ error: 'TRY_AGAIN' }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
};
export const POST = answer;
export const GET = answer;
