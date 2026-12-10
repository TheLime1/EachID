#!/usr/bin/env bun
import { Command } from "commander";
import { listIdentities, productionApi } from "@eachid/sdk";
const program = new Command()
  .name("eachid")
  .description("Access your personal EachID workspace");
program
  .command("identities")
  .description("List inbox identities")
  .option("--json", "Print JSON")
  .action(async ({ json }) => {
    const rows = await listIdentities(
      process.env.EACHID_API_URL || productionApi,
      process.env.EACHID_TOKEN || "",
    );
    if (json) console.log(JSON.stringify(rows));
    else console.table(rows);
  });
try {
  await program.parseAsync();
} catch (error) {
  console.error(error instanceof Error ? error.message : "Request failed");
  process.exitCode = 1;
}
