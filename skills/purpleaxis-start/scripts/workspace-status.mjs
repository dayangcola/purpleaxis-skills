#!/usr/bin/env node
/**
 * PurpleAxis read-only local workspace status check (zero network, zero writes).
 * Reports whether the user already has local plans, memories, or an initial twin draft
 * so purpleaxis-start can choose between New-User Welcome and Returning-User mode.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function expandHome(p) {
  if (!p) return p;
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return p;
}

function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

const configDir = expandHome(process.env.PURPLEAXIS_CONFIG_DIR || "~/.config/purpleaxis");
const ws = expandHome(process.env.PURPLEAXIS_WORKSPACE || "~/.purpleaxis");

const cfg = readJsonSafe(path.join(configDir, "config.json"), {});
const memories = readJsonSafe(path.join(ws, "private", "memories.json"), []);
const plans = readJsonSafe(path.join(ws, "private", "plans.json"), []);
const hasDraft = fs.existsSync(path.join(ws, "private", "twin.draft.json"));
const authenticated = fs.existsSync(path.join(configDir, "credentials.json"));

const activePlans = Array.isArray(plans)
  ? plans
      .filter((p) => p && typeof p === "object" && p.status !== "archived")
      .slice(0, 10)
      .map((p) => ({
        symbol: String(p.symbol || ""),
        planned_action: String(p.planned_action || ""),
        review_due_date: p.review_due_date ? String(p.review_due_date) : null,
      }))
  : [];

process.stdout.write(
  `${JSON.stringify(
    {
      ok: true,
      has_initial_twin_draft: hasDraft,
      authenticated,
      privacy_mode: cfg.privacy_mode === "cloud_sync" ? "cloud_sync" : "local_only",
      local_counts: {
        memories: Array.isArray(memories) ? memories.length : 0,
        plans: Array.isArray(plans) ? plans.length : 0,
      },
      active_plans: activePlans,
    },
    null,
    2,
  )}\n`,
);
