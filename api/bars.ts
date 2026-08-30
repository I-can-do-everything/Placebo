// Vercel Function: GET /api/bars?symbol=SPY
import { handleBarsRequest } from '../server/yahoo';

export function GET(request: Request): Promise<Response> {
  return handleBarsRequest(request);
}
