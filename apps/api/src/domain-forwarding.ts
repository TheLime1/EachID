import { SaxesParser } from "saxes";

type Forward = { email: string; targets: string[] };

// The registrar's JSON documentation repeats "forwards_to" keys. XML preserves every destination.
export function parseForwards(source: string): Forward[] {
  const rows: Forward[] = [];
  const parser = new SaxesParser();
  const path: string[] = [];
  let current: Forward | undefined,
    content = "",
    code = "",
    operation = "";
  parser.on("doctype", () => {
    throw new Error("Unexpected DNS provider document");
  });
  parser.on("opentag", (tag) => {
    path.push(tag.name);
    content = "";
    if (path.join("/") === "namesilo/reply/addresses")
      current = { email: "", targets: [] };
  });
  parser.on("text", (s) => {
    content += s;
  });
  parser.on("closetag", () => {
    switch (path.join("/")) {
      case "namesilo/request/operation":
        operation = content.trim();
        break;
      case "namesilo/reply/code":
        code = content.trim();
        break;
      case "namesilo/reply/addresses/email":
        current!.email = content.trim().toLowerCase();
        break;
      case "namesilo/reply/addresses/forwards_to":
        current!.targets.push(content.trim().toLowerCase());
        break;
      case "namesilo/reply/addresses":
        if (!current?.email || !current.targets.length)
          throw new Error("Incomplete forwarding record");
        rows.push(current);
        current = undefined;
        break;
    }
    path.pop();
    content = "";
  });
  parser.write(source).close();
  if (operation !== "listEmailForwards" || code !== "300")
    throw new Error("Registrar forwarding lookup unavailable");
  return rows;
}

export function forwardingMx(setting: string) {
  if (!setting.trim()) return [];
  return setting.split(",").map((part) => {
    const match = /^(\d{1,5}):((?:m|mx)\d+\.emailowl\.com)$/i.exec(part.trim());
    if (!match || Number(match[1]) > 65535)
      throw new Error("Invalid NAMESILO_FORWARDING_MX");
    return { priority: Number(match[1]), host: match[2].toLowerCase() };
  });
}
