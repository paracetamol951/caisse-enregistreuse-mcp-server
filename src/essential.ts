import express from 'express';
import { shutdownOnSignal } from './runtime.js';
import { mountKashEssentialMcp } from './support/kashOAuthMcp.js';

// Dedicated process and credentials. Do not load generic .env files or expose the other MCP routes.
const port = Number(process.env.PORT ?? '8792');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const app = express();
app.disable('x-powered-by');
mountKashEssentialMcp(app);
app.get('/healthz', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ status: 'ready', profile: 'essential' });
});
const listener = app.listen(port, '127.0.0.1', () => console.log('Kash Essentiel ready on loopback'))
    .on('error', () => { console.error('Kash Essentiel could not start'); process.exit(1); });
shutdownOnSignal(listener);
