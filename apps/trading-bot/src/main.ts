import { runApp } from "@hypr/desktop/main/index.ts";
import pkg from "../package.json";
import { tradingBotApp } from "./app.ts";

runApp(tradingBotApp, { repo: pkg.repository, version: pkg.version, homepage: pkg.homepage });
