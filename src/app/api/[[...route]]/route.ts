import { handleApiRequest } from '../../../server/apiRequestHandler.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  return handleApiRequest(request);
}

export async function POST(request: Request): Promise<Response> {
  return handleApiRequest(request);
}

export async function PUT(request: Request): Promise<Response> {
  return handleApiRequest(request);
}

export async function PATCH(request: Request): Promise<Response> {
  return handleApiRequest(request);
}

export async function DELETE(request: Request): Promise<Response> {
  return handleApiRequest(request);
}

export async function OPTIONS(request: Request): Promise<Response> {
  return handleApiRequest(request);
}

export async function HEAD(request: Request): Promise<Response> {
  return handleApiRequest(request);
}
