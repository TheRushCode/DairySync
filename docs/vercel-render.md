# Vercel frontend and Render API

Keep the repository root as the root directory on both platforms.

## Vercel project

Import TheRushCode/DairySync and select the Other framework preset. The repository's vercel.json supplies the build command. Leave the output directory override unset because scripts/vercel.mjs generates Vercel Build Output API files.

Create the project to obtain its permanent production domain. Set API_ORIGIN to the HTTPS Render service origin once available, for example https://your-service.onrender.com. Redeploy after setting it. Builds intentionally fail until API_ORIGIN is supplied.

## Render service

Create a Blueprint from the same repository using render.yaml. It selects a free service initially. Review the plan in Render before creation.

Enter these values privately in Render.

| Variable | Required value |
| --- | --- |
| MONGO_URL | Atlas mongodb+srv URL including the application database |
| DATA_KEY | 64 hexadecimal characters from a securely generated 32-byte key |
| APP_ORIGIN | Permanent Vercel production HTTPS origin without a trailing slash |

Generate DATA_KEY locally with node -e "console.log(require('crypto').randomBytes(32).toString('hex'))". Preserve it separately for recovery. Keep the Atlas URL and DATA_KEY out of Vercel and Git.

Configure Atlas network access to allow the Render service's outbound IP ranges, available in the service dashboard. Use a database user scoped to this application's database. The server creates indexes and uses transactions.

The Blueprint supplies API_ONLY=true, production mode and the public bind address. Render supplies PORT. Use /api/health as the health check.

The build command is `npm ci --include=dev && npm run typecheck`. TypeScript, Node type definitions and Vite types are build dependencies, so they must be installed even when NODE_ENV is production. If the service retains an older command, update Settings → Build & Deploy → Build Command to this value and redeploy.

## Request routing

Vercel proxies /api requests to Render. The browser continues making same-origin requests, so the existing secure HttpOnly cookies work without cross-site cookie configuration. The service worker excludes /api requests. API responses use no-store. Client-side navigation falls back to index.html.

APP_ORIGIN permits the permanent frontend domain. Preview deployment domains are intentionally outside that origin. Update APP_ORIGIN when moving to a custom production domain.

Proxy hop trust remains disabled by default. This keeps rate limiting conservative behind the proxy chain. Configure TRUST_PROXY_HOPS only after verifying the actual chain, because Render's direct public endpoint is also reachable.

## Verify the live deployment

1. Check the Render /api/health endpoint.
2. Check the Vercel /api/health endpoint through the proxy.
3. Register a dairy and verify login, collection, sync and logout.
4. Reload the provisioned app offline, save an entry, reconnect and verify one accepted delivery.
5. Verify backup download and retain DATA_KEY securely.

Free service cold starts can delay the first API request. The client retains pending mutations for retries. Choose hosting capacity appropriate to actual counter usage after measuring it.

This repository configuration has been built locally. Live cookie forwarding, platform routing and Atlas access still require verification after deployment.

Configuration references are the official Vercel Build Output API and Render Blueprint documentation.

- https://vercel.com/docs/build-output-api/configuration
- https://render.com/docs/blueprint-spec
