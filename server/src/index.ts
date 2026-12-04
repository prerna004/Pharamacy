import { createApp } from './app.js';
import { config } from './config.js';

const app = createApp();

app.listen(config.port, () => {
  console.log(`[PharmaOS Stage 4] API & Web server listening on http://localhost:${config.port}`);
  console.log(`[PharmaOS Stage 4] OpenAPI Docs: http://localhost:${config.port}/api/v1/docs`);
});
