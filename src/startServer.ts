import { createAppServer } from './server.js';

const requestedPort = Number.parseInt(process.env.PORT ?? '3000', 10) || 3000;
const app = createAppServer({ autoWarmup: true });

async function start(): Promise<void> {
  const port = await app.start(requestedPort);
  console.log(`Blind Chess live push-to-talk server running at http://localhost:${port}`);
}

start().catch((err) => {
  console.error('Failed to start Blind Chess server:', err);
  process.exit(1);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void app.stop().finally(() => process.exit(0));
  });
}
