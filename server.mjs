import "./server/src/hosted-env.js";
import express from "express";
import { pathToFileURL } from "node:url";
import app, { startServer } from "./server/src/index.js";

// The published host only sends paths it can see in this file. These match
// every address and pass the request on to the routes registered above.
app.all("/api/*", (_req, _res, next) => next());
app.all("*", (_req, _res, next) => next());

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) startServer();

export default app;
export { express };
