// Publishes the name sylva.local over Bonjour (mDNS) while the dev server runs,
// so the app opens at http://sylva.local:5173 with no /etc/hosts edit.
//   - plain dev:   sylva.local -> 127.0.0.1 (only this Mac reaches it)
//   - dev:network: sylva.local -> this Mac's LAN address (other devices too)
import { spawn } from "node:child_process";
import { networkInterfaces } from "node:os";

const PORT = 5173;
const network = process.env.SYLVA_NETWORK === "1";

if (process.platform !== "darwin") {
  console.log(`sylva.local needs macOS Bonjour; open http://localhost:${PORT} instead.`);
  process.exit(0);
}

function lanAddress() {
  for (const addrs of Object.values(networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === "IPv4" && !a.internal) return a.address;
    }
  }
  return null;
}

const ip = network ? lanAddress() : "127.0.0.1";
if (!ip) {
  console.error("No network connection found; sylva.local was not published.");
  process.exit(1);
}

const child = spawn("dns-sd", ["-P", "Sylva", "_http._tcp", "local", String(PORT), "sylva.local", ip], {
  stdio: "ignore",
});
child.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));

console.log(`Sylva: http://sylva.local:${PORT}`);
if (network) {
  console.log(`Shared on your network (${ip}). Sylva has no login: anyone on this Wi-Fi can use it.`);
}
