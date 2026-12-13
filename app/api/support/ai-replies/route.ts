import { env } from 'cloudflare:workers';
import { requireDatabase } from '@/lib/db/d1';
import { BodyTooLargeError, readBoundedBody } from '@/lib/http/bounded-body';
import { isTrustedMutationRequest } from '@/lib/http/request-security';
import { askSupportAi, supportAiConfig, supportAiStatus } from '@/lib/support/ai-replies';

export const dynamic = 'force-dynamic';

function result(body: object, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function GET() {
  try {
    const database = requireDatabase(env);
    const available = await supportAiStatus(database, supportAiConfig(), Date.now()) === 'ready';
    return result({ available });
  } catch {
    return result({ available: false });
  }
}

export async function POST(request: Request) {
  if (!isTrustedMutationRequest(request)) return result({ status: 'fallback' }, 403);
  try {
    const body: unknown = JSON.parse(new TextDecoder().decode(await readBoundedBody(request, 4096)));
    const question = body && typeof body === 'object' && 'question' in body && typeof body.question === 'string' ? body.question.trim() : '';
    if (!question || question.length > 300) return result({ status: 'fallback' }, 400);
    return result(await askSupportAi({ database: requireDatabase(env), config: supportAiConfig(), request, question }));
  } catch (error) {
    const status = error instanceof BodyTooLargeError ? 413 : error instanceof SyntaxError ? 400 : 503;
    return result({ status: 'fallback' }, status);
  }
}
