import { cp, mkdir, writeFile } from "node:fs/promises";
import { securityHeaders } from "./security-headers.mjs";

const origin = new URL(process.env.API_ORIGIN || "");
if (
  origin.protocol !== "https:" ||
  origin.pathname !== "/" ||
  origin.search ||
  origin.hash ||
  origin.username ||
  origin.password
) {
  throw new Error(
    "API_ORIGIN must be the HTTPS Render origin, without a path or credentials",
  );
}
await mkdir(".vercel/output", { recursive: true });
await cp("apps/web/dist", ".vercel/output/static", { recursive: true });
const config = {
  version: 3,
  routes: [
    { src: "/(.*)", headers: securityHeaders, continue: true },
    {
      src: "/(?:.*[/])?(?:[.].*|.*[.](?:map|pem|key|log|bak|sql))",
      status: 404,
    },
    {
      src: "/api/(.*)",
      dest: origin.origin + "/api/$1",
      headers: { "Cache-Control": "no-store" },
    },
    { src: "/sw.js", headers: { "Cache-Control": "no-cache" }, continue: true },
    { handle: "filesystem" },
    { src: "/.*", dest: "/index.html" },
  ],
};
await writeFile(".vercel/output/config.json", JSON.stringify(config, null, 2));
