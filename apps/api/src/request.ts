import { HTTPException } from "hono/http-exception";
import { z } from "zod";

export async function readJson<S extends z.ZodType>(
  request: Request,
  schema: S,
): Promise<z.output<S>> {
  if (
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
    "application/json"
  )
    throw new HTTPException(415, { message: "Expected application/json" });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HTTPException(400, { message: "Invalid JSON" });
  }
  const result = schema.safeParse(body);
  if (!result.success)
    throw new HTTPException(400, { message: "Invalid request body" });
  return result.data;
}

export function idParam(value: string) {
  if (!z.uuid().safeParse(value).success)
    throw new HTTPException(400, { message: "Invalid ID" });
  return value;
}
