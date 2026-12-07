# Deploy with MongoDB Atlas

The Express service serves both the built React application and the API on the same origin. Deploy one web service from the repository root.

## Hosting configuration

- Build command — npm ci --include=dev && npm run build
- Start command — npm start
- Health check path — /api/health
- Node version — 24
- Docker alternative — build using infra/Dockerfile with the repository root as the build context.

Configure these environment variables in the hosting provider's secret/environment dashboard.

| Variable | Value |
| --- | --- |
| NODE_ENV | production |
| MONGO_URL | Your Atlas mongodb+srv connection string, including the database name |
| APP_ORIGIN | Exact public HTTPS origin, with no trailing slash |
| DATA_KEY | Independent random 64-character hexadecimal key |
| BIND_HOST | 0.0.0.0 |
| PORT | Use the hosting provider's assigned port |
| TRUST_PROXY_HOPS | Set only to the verified number of trusted reverse proxies |

Generate DATA_KEY with node -e "console.log(require('crypto').randomBytes(32).toString('hex'))". Save it securely outside the deployment. Changing it without re-encrypting existing data makes bank details and old application backups unreadable.

## Atlas configuration

Create a database user restricted to this application's database. Allow the hosting service's outbound network addresses in Atlas network access. Use the connection string supplied by Atlas and percent-encode special characters in its password. Place the connection string only in server environment configuration.

Startup validates replica-set support and creates required indexes. The deployment account therefore needs permission to create indexes in the application database. Financial operations require transaction support.

## First deployment

1. Configure Atlas and the environment variables above.
2. Deploy the build or Docker image.
3. Verify /api/health reports ready.
4. Register the real dairy through the public registration screen.
5. Add farmers and publish rates before collecting milk.
6. Verify a small collection, sync, receipt, settlement and encrypted backup.

The seed command creates publicly documented synthetic credentials. Use it only in an isolated demonstration database.

## Recovery and release operation

Configure Atlas backup retention and perform an actual restore drill. The repository does not enable a managed backup plan. Preserve DATA_KEY separately from the database.

Keep the application origin stable where possible. IndexedDB and the service worker are origin-specific. Sync and export pending work before a domain migration.

The application handles SIGTERM with a bounded graceful shutdown. The service worker waits for the user to approve a new app version. Review docs/verification.md for tested scope and remaining limitations.

No hosted deployment has been performed by this configuration change.
