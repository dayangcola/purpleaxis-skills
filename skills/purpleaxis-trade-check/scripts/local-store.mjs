#!/usr/bin/env node
// Local status, list, upgrade and save-local. No network or credential reads.
import { CliError, localStatus, out, parseFlags, runMain } from "./workspace.mjs";
import { localCommand } from "./workspace-write.mjs";

runMain(async () => {
  const [command = "status", ...args] = process.argv.slice(2);
  const flags = parseFlags(args);
  if (command === "status") return out(localStatus(flags));
  if (!(await localCommand(command, flags)))
    throw new CliError("UNKNOWN_COMMAND", "支持 status、list、history、upgrade 和 save-local。");
});
