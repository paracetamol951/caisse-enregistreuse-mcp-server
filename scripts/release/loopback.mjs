// Test process only. The general HTTP entry point normally binds without an explicit host.
import { Server } from 'node:net';
const listen = Server.prototype.listen;
Server.prototype.listen = function (...args) {
    if (typeof args[0] !== 'number') throw Error('Expected TCP port');
    if (typeof args[1] !== 'string') args.splice(1, 0, '127.0.0.1');
    if (args[1] !== '127.0.0.1') throw Error('Loopback only');
    return listen.apply(this, args);
};
