const [major, minor] = process.versions.node.split(".").map(Number);
if (major !== 24 || minor < 24) {
  console.error("DairySync requires Node.js 24.24.0 or a newer 24.x security release.");
  process.exit(1);
}
