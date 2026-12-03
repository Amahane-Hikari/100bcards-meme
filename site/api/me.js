import { handle } from '../server/app.js';
import { productionDeps } from '../server/db.js';

export async function GET(request) {
  return handle(request, productionDeps);
}

export async function PATCH(request) {
  return handle(request, productionDeps);
}

export async function DELETE(request) {
  return handle(request, productionDeps);
}
