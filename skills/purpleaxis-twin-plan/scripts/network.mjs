#!/usr/bin/env node
import {
  CliError,
  current,
  out,
  readWorkspace,
  runMain,
  readConfig,
  readJsonSafe,
  credentialsPath,
} from "./workspace.mjs";
import { networkMain } from "./network-client.mjs";
import { deriveSpecialties } from "./specialty-drafts.mjs";

import { bindTeaching } from "./teach.mjs";
import { bindPublication } from "./learning-store.mjs";

runMain(async () => {
  if (process.argv[2] === "account") {
    if (process.argv.length !== 3) throw new CliError("INVALID_INPUT", "账号状态无需其他参数。");
    const envToken = Boolean(process.env.PURPLEAXIS_AGENT_TOKEN?.trim());
    const cached = envToken ? null : readJsonSafe(credentialsPath(), null);
    const known = Array.isArray(cached?.scopes) && Boolean(cached?.access_token);
    return out({
      ok: true,
      online_verified: false,
      credential_present: envToken || Boolean(cached?.access_token),
      sync_mode: readConfig().privacy_mode,
      sync_scope: known ? cached.scopes.includes("memory:sync") : null,
      network_scope: known ? cached.scopes.includes("network:free") : null,
      sync_types: ["plan", "memory"],
      private_learning_sync: false, // ordinary plan/memory sync never includes research
      manual_learning_sync: "requires_preview",
      learning_unlock_scope: known ? cached.scopes.includes("learning:unlock") : null,
      manual_encrypted_backup: "requires_server_check",
      automatic_publication: false,
    });
  }
  if (process.argv[2] !== "suggest") return networkMain("creator", deriveSpecialties, bindPublication, bindTeaching);
  if (process.argv.length !== 3) throw new CliError("INVALID_NETWORK_INPUT", "本机提炼无需上传文件或凭证。");
  const { state } = readWorkspace();
  const reviews = new Map(
    state.records.filter((r) => r.kind === "review").map((r) => [r.id, current(r).target.record_id]),
  );
  const signals = state.records.flatMap((record) => {
    const entry = current(record);
    switch (record.kind) {
      case "research":
        return [{ key: record.id, text: [entry.scope, entry.question, entry.judgment].join(" ") }];
      case "method":
        return [{ key: record.id, text: [entry.subject, ...entry.steps].join(" ") }];
      case "review":
        return [{ key: entry.target.record_id, text: [entry.finding, entry.lesson].join(" ") }];
      case "rule":
        return entry.status === "confirmed"
          ? [{ key: reviews.get(entry.origin.record_id), text: entry.content }]
          : [];
      default:
        return [];
    }
  });
  out({ ok: true, local_only: true, sent: false, proposed: deriveSpecialties([], signals) });
});
