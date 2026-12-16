import express from "express";
import { pathToFileURL } from "node:url";

process.env.NODE_ENV = "production";

const { app, startServer } = await import("./server/src/index.js");

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) startServer();

export default app;
export { express };
