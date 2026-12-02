import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Connect, Plugin } from 'vite';
import { RegistrationError, RegistrationStore, type RegistrationRecord } from './registrations';

// Serves the simulated registration service from the Vite dev/preview server
// at /api/registrations, persisting to a local JSON file.
function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', chunk => { body += chunk; if (body.length > 64 * 1024) { reject(new RegistrationError(413, 'Request too large.')); request.destroy(); } });
    request.on('end', () => {
      if (!body) return resolve({});
      try { const value = JSON.parse(body); resolve(value && typeof value === 'object' ? value : {}); }
      catch { reject(new RegistrationError(400, 'Invalid JSON.')); }
    });
    request.on('error', reject);
  });
}

export function createRegistrationHandler(store: RegistrationStore): Connect.NextHandleFunction {
  return (request: IncomingMessage, response: ServerResponse, next: Connect.NextFunction) => {
    const path = (request.url ?? '').split('?')[0].replace(/\/+$/, '');
    const send = (status: number, value: unknown) => {
      response.statusCode = status;
      response.setHeader('Content-Type', 'application/json');
      response.setHeader('Cache-Control', 'no-store');
      response.end(JSON.stringify(value));
    };
    if (request.method !== 'POST') return next();
    void (async () => {
      try {
        const body = await readBody(request);
        const [, id, action] = path.match(/^\/?([^/]*)\/?([^/]*)$/) ?? [];
        if (!id) return send(201, store.create());
        if (id === 'status' && !action) return send(200, { statuses: store.statuses(body.ids) });
        switch (action) {
          case 'lookup': return send(200, store.lookup(id, body.token));
          case 'approve': return send(200, store.approve(id, body.approvalToken, body.revokeToken));
          case 'decline': return send(200, store.decline(id, body.approvalToken));
          case 'revoke': return send(200, store.revoke(id, { revokeToken: body.revokeToken, deviceToken: body.deviceToken }));
          default: return send(404, { error: 'Not found.' });
        }
      } catch (error) {
        if (error instanceof RegistrationError) send(error.status, { error: error.message });
        else send(500, { error: 'The registration service failed.' });
      }
    })();
  };
}

export function registrationService(file = process.env.REGISTRATION_STORE ?? '.data/registrations.json'): Plugin {
  let records: RegistrationRecord[] = [];
  try { records = JSON.parse(readFileSync(file, 'utf8')); } catch { /* Start empty. */ }
  const store = new RegistrationStore(records, next => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(next, null, 2));
  });
  const handler = createRegistrationHandler(store);
  return {
    name: 'registration-service',
    configureServer(server) { server.middlewares.use('/api/registrations', handler); },
    configurePreviewServer(server) { server.middlewares.use('/api/registrations', handler); },
  };
}
