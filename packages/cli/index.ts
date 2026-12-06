#!/usr/bin/env bun
import { Command } from "commander";
import { identities } from "@eashid/contracts";
const program = new Command().name("eashid");
program
  .command("identities")
  .description("List fixture identities")
  .option("--json")
  .action(({ json }) => {
    if (json) console.log(JSON.stringify(identities));
    else console.table(identities);
  });
program.parse();
