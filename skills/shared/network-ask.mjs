#!/usr/bin/env node
import {runMain} from "./workspace.mjs";
import {networkMain} from "./network-client.mjs";
runMain(()=>networkMain("committee"));
