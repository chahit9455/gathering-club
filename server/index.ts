import "dotenv/config";
import { app, ensureInitialized } from "./app.js";

const port = Number(process.env.PORT ?? 3002);

async function startServer() {
  await ensureInitialized();
  app.listen(port, () => {
    console.log(`Gatherer API ready at http://localhost:${port}`);
  });
}

void startServer().catch((error: unknown) => {
  console.error("Gatherer API failed to start:", error);
  process.exitCode = 1;
});
