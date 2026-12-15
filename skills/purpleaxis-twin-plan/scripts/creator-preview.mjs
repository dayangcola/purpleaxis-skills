#!/usr/bin/env node
import { CliError, readStdinOrFile, runMain, out } from "./workspace.mjs";
import { creatorPreview } from "./creator-contract.mjs";
runMain(async () => {
  const args = process.argv.slice(2);
  if (args.length && !(args.length === 2 && args[0] === "--file"))
    throw new CliError("INVALID_ARGUMENTS", "本地预览仅接受标准输入或 --file。");
  out(creatorPreview(await readStdinOrFile(args[1])));
});
