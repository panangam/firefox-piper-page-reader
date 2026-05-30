import { rm } from "node:fs/promises";
import { resolve } from "node:path";

await rm(resolve("build"), { force: true, recursive: true });
