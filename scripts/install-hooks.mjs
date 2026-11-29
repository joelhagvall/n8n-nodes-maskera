#!/usr/bin/env node
import { execFileSync } from "node:child_process"
import { chmodSync, existsSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(fileURLToPath(new URL("..", import.meta.url)))
const hook = resolve(root, ".githooks", "pre-push")

if (!existsSync(resolve(root, ".git")) || !existsSync(hook)) {
  process.exit(0)
}

chmodSync(hook, 0o755)
execFileSync("git", ["config", "core.hooksPath", ".githooks"], { cwd: root, stdio: "inherit" })
