import { createServer } from 'vite';
import os from 'node:os';

const server = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
});

try {
    const mod = await server.ssrLoadModule('/scripts/bench-map-model.ts');
    const rows = mod.runBenchmarkSuite();
    console.log(JSON.stringify({
        node: process.version,
        platform: `${os.platform()} ${os.arch()}`,
        cpus: os.cpus().length,
        rows,
    }, null, 2));
} finally {
    await server.close();
}
