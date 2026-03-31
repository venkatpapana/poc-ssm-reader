// app.js
const { SSMClient, GetParametersCommand } = require("@aws-sdk/client-ssm");

const client = new SSMClient({ region: "us-west-2" });

async function loadConfig() {
  console.log("Fetching config from SSM — no keys in source code...");

  const response = await client.send(new GetParametersCommand({
    Names: ["/poc/team-alpha/db-url"],
    WithDecryption: true,
  }));

  const params = {};
  response.Parameters.forEach(p => {
    params[p.Name] = p.Value;
  });

  return params;
}

async function main() {
  const config = await loadConfig();
  console.log("SSM read successful:");
  console.log(JSON.stringify(config, null, 2));
  console.log("\nApp running — no hardcoded keys, no bootstrap decryption.");

  // Keep the pod alive so we can inspect logs
  setInterval(() => {}, 10000);
}

main().catch(err => {
  console.error("Failed to load config:", err.message);
  process.exit(1);
});