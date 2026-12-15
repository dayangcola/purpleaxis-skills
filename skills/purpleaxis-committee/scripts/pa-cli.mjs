#!/usr/bin/env node
import { CliError, localStatus, out, parseFlags, runMain } from "./workspace.mjs";
import { commandTwins } from "./agent-client.mjs";

runMain(async () => {
  const [command = "status", ...args] = process.argv.slice(2);
  const flags = parseFlags(args);
  if (command === "status") return out(localStatus(flags));
  if (command === "twins") return commandTwins(flags);
  throw new CliError(
    "USE_TWIN_PLAN",
    "本包仅支持本机状态、查看目录和拉取公开卡片。账号、写档、同步与发布请使用 Twin Plan。未执行操作。",
  );
});
