import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { MongoClient } from "mongodb";
await mkdir(".local/mongo", { recursive: true });
const child = spawn(
  process.env.MONGOD_PATH || "mongod",
  [
    "--dbpath",
    ".local/mongo",
    "--port",
    "27019",
    "--replSet",
    "rs0",
    "--bind_ip",
    "127.0.0.1",
  ],
  { stdio: "inherit", windowsHide: true },
);
child.on("error", (e) => {
  console.error(e.message);
  process.exitCode = 1;
});
for (let attempt = 0; attempt < 30; attempt++) {
  const client = new MongoClient(
    "mongodb://127.0.0.1:27019/?directConnection=true",
    { serverSelectionTimeoutMS: 1000 },
  );
  try {
    await client.connect();
    const admin = client.db("admin");
    try {
      await admin.command({ replSetGetStatus: 1 });
    } catch (e) {
      if (e.code === 94)
        await admin.command({
          replSetInitiate: {
            _id: "rs0",
            members: [{ _id: 0, host: "127.0.0.1:27019" }],
          },
        });
      else throw e;
    }
    break;
  } catch (e) {
    if (attempt === 29) throw e;
    await new Promise((r) => setTimeout(r, 1000));
  } finally {
    await client.close();
  }
}
process.on("SIGINT", () => child.kill());
process.on("SIGTERM", () => child.kill());
