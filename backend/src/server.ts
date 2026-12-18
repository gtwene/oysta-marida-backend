import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";

const env = loadEnv();
const app = createApp(env);

app.listen(env.API_PORT, env.API_HOST, () => {
  console.log(`[oysta-api] listening on http://${env.API_HOST}:${env.API_PORT} (${env.NODE_ENV})`);
});
