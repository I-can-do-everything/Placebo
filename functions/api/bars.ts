// Cloudflare Pages Function: GET /api/bars?symbol=SPY
import { handleBarsRequest } from '../../server/yahoo';

export const onRequestGet = ({ request }: { request: Request }) => handleBarsRequest(request);
