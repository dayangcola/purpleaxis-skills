#!/usr/bin/env node
/**
 * PurpleAxis read-only local workspace status (zero network, zero writes).
 *
 *   node scripts/workspace-status.mjs            # counts + latest plans (symbol / review date)
 *   node scripts/workspace-status.mjs --detail   # also plan thesis / conditions and recent memories
 *
 *   node scripts/workspace-status.mjs context    # scoped JSON query from stdin or --file
 *
 * Paths follow skills/shared/workspace.mjs ($PURPLEAXIS_HOME, default ~/.purpleaxis).
 */

import { context } from "./journal-context.mjs";
import { readStdinOrFile, localStatus, out, parseFlags, runMain } from "./workspace.mjs";

runMain(async () => {
  const flags = parseFlags(process.argv.slice(2));
  if (process.argv[2] === "context") return out(context(await readStdinOrFile(flags.file)));
  out(localStatus(flags));
});
