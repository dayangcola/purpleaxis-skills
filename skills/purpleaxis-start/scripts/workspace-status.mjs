#!/usr/bin/env node
/**
 * PurpleAxis read-only local workspace status (zero network, zero writes).
 *
 *   node scripts/workspace-status.mjs            # counts + latest plans (symbol / review date)
 *   node scripts/workspace-status.mjs --detail   # also plan thesis / conditions and recent memories
 *
 * Paths follow skills/shared/workspace.mjs ($PURPLEAXIS_HOME, default ~/.purpleaxis).
 */

import { localStatus, out, parseFlags, runMain } from "./workspace.mjs";

runMain(async () => {
  const flags = parseFlags(process.argv.slice(2));
  out(localStatus({ detail: Boolean(flags.detail) }));
});
