import http from 'node:http';

/**
 * A stand-in for a Discord webhook (#36), started by `playwright.config.ts` next to the app so the browser tests see
 * the announcements without reaching Discord (SEC-14). `GET /messages` lists what was posted; `DELETE /messages`
 * forgets it. Run directly by Node, which strips the types.
 */

const port = Number(process.env.FAKE_DISCORD_PORT ?? 4183);
const webhookPath = process.env.FAKE_DISCORD_PATH ?? '/api/webhooks/1/e2e-token';
let messages: unknown[] = [];

const server = http.createServer((request, response) => {
  const send = (status: number, body?: unknown) => {
    if (body === undefined) { response.writeHead(status).end(); return; }
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  };
  if (request.method === 'GET' && request.url === '/health') return send(200, { status: 'ok' });
  if (request.method === 'GET' && request.url === '/messages') return send(200, messages);
  if (request.method === 'DELETE' && request.url === '/messages') { messages = []; return send(204); }
  if (request.method !== 'POST' || request.url !== webhookPath) return send(404, { message: 'Unknown Webhook', code: 10015 });
  const chunks: Buffer[] = [];
  request.on('data', (chunk: Buffer) => chunks.push(chunk));
  request.on('end', () => {
    messages.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    send(204);
  });
});

server.listen(port, '127.0.0.1');
