import { handle } from '../../server/app.js';
import { productionDeps } from '../../server/db.js';

export async function POST(request) {
  return handle(request, productionDeps);
}
