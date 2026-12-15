#!/usr/bin/env node
/**
 * PurpleAxis local-only workspace helper (zero network, zero credentials, zero remote sync).
 *
 * Commands:
 *   node scripts/local-store.mjs status [--detail]
 *   node scripts/local-store.mjs list --kind plan|memory
 *   node scripts/local-store.mjs save-local --kind plan|memory|draft [--file <path.json>]   (or JSON via stdin)
 *
 * save-local with an existing `client_item_id` updates (merges) that item instead of creating a new one.
 * Paths follow skills/shared/workspace.mjs ($PURPLEAXIS_HOME, default ~/.purpleaxis).
 */

import {
  CliError,
  draftPath,
  listItems,
  localStatus,
  out,
  parseFlags,
  readStdinOrFile,
  runMain,
  upsertItem,
  writeJsonAtomic,
} from "./workspace.mjs";

async function main() {
  const [command = "status", ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);

  if (command === "status") {
    out(localStatus({ detail: Boolean(flags.detail) }));
    return;
  }

  if (command === "list") {
    if (flags.kind !== "plan" && flags.kind !== "memory") {
      throw new CliError("INVALID_KIND", "--kind must be plan or memory.");
    }
    const items = listItems(flags.kind);
    out({ ok: true, kind: flags.kind, total: items.length, items });
    return;
  }

  if (command === "save-local") {
    const kind = flags.kind;
    const input = await readStdinOrFile(typeof flags.file === "string" ? flags.file : null);

    if (kind === "draft") {
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new CliError("INVALID_PAYLOAD", "分身草稿必须是 JSON 对象。");
      }
      const dest = draftPath();
      writeJsonAtomic(dest, { ...input, updated_at: new Date().toISOString() }, 0o600);
      out({ ok: true, kind: "draft", saved_to: dest });
      return;
    }

    if (kind === "plan" || kind === "memory") {
      const { entry, created, warnings } = upsertItem(kind, input);
      out({ ok: true, kind, action: created ? "created" : "updated", item: entry, warnings });
      return;
    }

    throw new CliError("INVALID_KIND", "--kind must be plan, memory, or draft.");
  }

  throw new CliError("UNKNOWN_COMMAND", `Unknown command: ${command}. Supported: status, list, save-local.`);
}

runMain(main);
