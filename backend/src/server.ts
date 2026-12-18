import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";

const env = loadEnv();
const app = createApp(env);

const port = env.PORT ?? env.API_PORT;
app.listen(port, env.API_HOST, () => {
  console.log(`[oysta-api] listening on http://${env.API_HOST}:${port} (${env.NODE_ENV})`);
});
