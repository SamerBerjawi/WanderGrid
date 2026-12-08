import { createServer } from 'vite';
import os from 'node:os';

const server = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
});

try {
    const mod = await server.ssrLoadModule('/scripts/bench-flights-model.ts');
    const rows = mod.runFlightsBenchmarkSuite();
    console.log(JSON.stringify({
        node: process.version,
        platform: `${os.platform()} ${os.arch()}`,
        cpus: os.cpus().length,
        rows,
    }, null, 2));
} finally {
    await server.close();
}
