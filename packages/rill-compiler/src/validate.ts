/**
 * Input validation against the authoritative JSON Schema.
 *
 * Everything else in the compiler runs only after this passes; invalid input
 * is a structured diagnostic, never a partial render.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import type { Diagnostic, ProjectInput } from "./types";

const SCHEMA_PATH = "src/schema/input.schema.json";

export type ValidationResult =
  | { valid: true; input: ProjectInput }
  | { valid: false; diagnostics: Diagnostic[] };

export function loadSchema(packageRoot: string): object {
  return JSON.parse(readFileSync(join(packageRoot, SCHEMA_PATH), "utf8")) as object;
}

export function validateInput(schema: object, data: unknown): ValidationResult {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  if (validate(data)) {
    return { valid: true, input: data as ProjectInput };
  }
  const diagnostics: Diagnostic[] = (validate.errors ?? []).map((error) => ({
    code: "input-invalid",
    severity: "error" as const,
    path: error.instancePath || "(root)",
    message: `${error.instancePath || "input"} ${error.message}`,
  }));
  return { valid: false, diagnostics };
}

/** Read and validate an input document from a consumer repository. */
export function readInput(configPath: string, packageRoot: string): ValidationResult {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(resolve(configPath), "utf8"));
  } catch (error) {
    return {
      valid: false,
      diagnostics: [
        {
          code: "input-unreadable",
          severity: "error",
          path: configPath,
          message: `cannot read input document: ${(error as Error).message}`,
        },
      ],
    };
  }
  return validateInput(loadSchema(packageRoot), data);
}
