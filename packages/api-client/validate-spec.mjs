import { readFile } from "node:fs/promises";
import { validate } from "@scalar/openapi-parser";

const spec = JSON.parse(await readFile(process.argv[2], "utf8"));
if (spec.openapi !== "3.2.1") throw new Error("Expected OpenAPI 3.2.1");
const result = await validate(spec);
if (!result.valid) throw new Error(JSON.stringify(result.errors));
