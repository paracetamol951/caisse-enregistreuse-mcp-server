import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';

export const version: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

export function shutdownOnSignal(server: Server) {
    let stopping = false;
    function shutdown() {
        if (stopping) return;
        stopping = true;
        const deadline = setTimeout(() => server.closeAllConnections(), 20_000);
        deadline.unref();
        server.close(() => {
            clearTimeout(deadline);
            process.exitCode = 0;
        });
    }
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
}
