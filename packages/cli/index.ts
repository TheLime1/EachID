#!/usr/bin/env bun
import { Command } from "commander";
import { identities } from "@eachid/contracts";
const program = new Command().name("eachid");
program
  .command("identities")
  .description("List fixture identities")
  .option("--json")
  .action(({ json }) => {
    if (json) console.log(JSON.stringify(identities));
    else console.table(identities);
  });
program.parse();
