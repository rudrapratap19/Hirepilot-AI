import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// Windows CurrentUser protection. Only binary data on stdin, never secrets in arguments.
function protect(value: Buffer, unwrap: boolean) {
  if (process.platform !== "win32")
    throw Error("Windows data protection required");
  const script =
    "Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::" +
    (unwrap ? "Unprotect" : "Protect") +
    "($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))";
  const output = execFileSync(
    join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    ),
    ["-NoProfile", "-NonInteractive", "-Command", script],
    {
      input: value.toString("base64"),
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  return Buffer.from(output.toString().trim(), "base64");
}
export const seal = (data: Buffer) => protect(data, false);
export const unseal = (data: Buffer) => protect(data, true);
export function geminiKey(dir: string, key?: string) {
  const file = join(dir, "gemini.secret");
  if (key) {
    writeFileSync(file, seal(Buffer.from(key)), { flag: "wx", mode: 0o600 });
    return "";
  }
  return unseal(readFileSync(file)).toString();
}
