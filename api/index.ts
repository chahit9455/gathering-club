import "dotenv/config";
import { app } from "../server/app.js";

// Vercel runs this file as a single Node.js Function. All `/api/*` requests
// are rewritten here, and Express handles its own routing from the original URL.
export default app;
