#!/usr/bin/env node
import { CliError, readStdinOrFile, out, runMain } from "./workspace.mjs";
import { publicCards } from "./agent-client.mjs";
import { recommend, preview, freeCall, matchCards } from "./directory-client.mjs";

runMain(async () => {
  const [command, ...args] = process.argv.slice(2);
  if (args.length && !(args.length === 2 && args[0] === "--file"))
    throw new CliError("INVALID_ARGUMENTS", "从标准输入或 --file 传入 JSON。");
  const data = await readStdinOrFile(args[1]);
  if (command === "cards") {
    // Match locally so user-supplied terms never become URL query strings.
    matchCards([], data);
    const result = await publicCards();
    return out(matchCards(result.items, data));
  }
  if (command === "recommend") return out(recommend(data?.catalog, data?.query));
  if (command === "preview") return out(preview(data));
  if (["ask", "result"].includes(command)) return out(await freeCall(command, data));
  throw new CliError("UNKNOWN_COMMAND", "支持本地 recommend 和 preview。");
});
