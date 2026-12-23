import type { Response } from 'express';

interface SseClient {
  id: string;
  userId: string;
  res: Response;
}

const clients = new Map<string, SseClient>();

export function registerSseClient(userId: string, res: Response): string {
  const clientId = `sse-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');

  // On Vercel serverless, holding open SSE streams consumes Fluid Compute CPU/memory
  // and cannot broadcast across isolated instances. Signal clients to disable SSE cleanly.
  if (process.env.VERCEL === '1' && process.env.ENABLE_VERCEL_SSE !== '1') {
    res.setHeader('X-Realtime-Mode', 'serverless-disabled');
    res.flushHeaders?.();
    res.write(
      `retry: 86400000\nevent: disabled\ndata: ${JSON.stringify({
        mode: 'serverless',
        timestamp: new Date().toISOString(),
      })}\n\n`
    );
    res.end();
    return clientId;
  }

  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ clientId, timestamp: new Date().toISOString() })}\n\n`);

  clients.set(clientId, { id: clientId, userId, res });

  const heartbeat = setInterval(() => {
    if (!clients.has(clientId) || res.writableEnded || res.destroyed) {
      clearInterval(heartbeat);
      clients.delete(clientId);
      return;
    }
    try {
      res.write(`: heartbeat\n\n`);
    } catch {
      clearInterval(heartbeat);
      clients.delete(clientId);
    }
  }, 25000);

  res.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(clientId);
  });

  return clientId;
}

export function broadcastRealtimeEvent(event: string, payload: Record<string, unknown>): void {
  const safeEvent = String(event || 'message').replace(/[\r\n]+/g, '').trim() || 'message';
  const serialized = `event: ${safeEvent}\ndata: ${JSON.stringify({
    ...payload,
    timestamp: new Date().toISOString(),
  })}\n\n`;

  for (const client of clients.values()) {
    if (client.res.writableEnded || client.res.destroyed) {
      clients.delete(client.id);
      continue;
    }
    try {
      client.res.write(serialized);
    } catch {
      clients.delete(client.id);
    }
  }
}

