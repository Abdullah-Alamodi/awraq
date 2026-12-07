import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

// Ensure ~/.cargo/bin is on PATH so `cargo` and `rustc` are always found on Windows/macOS/Linux
const cargoBin = join(homedir(), ".cargo", "bin");
const pathKey =
  Object.keys(process.env).find((k) => k.toLowerCase() === "path") || "PATH";
const pathSep = process.platform === "win32" ? ";" : ":";
const currentPath = process.env[pathKey] || "";

if (!currentPath.toLowerCase().includes(cargoBin.toLowerCase())) {
  process.env[pathKey] = `${cargoBin}${pathSep}${currentPath}`;
}

const args = process.argv.slice(2);
const tauriBin = join(
  process.cwd(),
  "node_modules",
  ".bin",
  process.platform === "win32" ? "tauri.cmd" : "tauri"
);

const child =
  process.platform === "win32"
    ? spawn("cmd.exe", ["/d", "/s", "/c", tauriBin, ...args], {
        stdio: "inherit",
        env: process.env,
      })
    : spawn(tauriBin, args, {
        stdio: "inherit",
        env: process.env,
      });

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
