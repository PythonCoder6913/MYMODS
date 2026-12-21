# Hosting the PMM web app on Cloudflare Workers

The web app is built with Vite and deployed as static assets on Cloudflare Workers.

## Build

From this directory:

```bash
npm run build
```

Make sure the local `.env` contains the public browser settings:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY` (a Supabase publishable key is accepted)
- `VITE_PMM_CLOUD_GATEWAY_URL`

Never put a Supabase secret/service-role key in a Vite environment variable.

## Deploy

From the `cloud-gateway` directory, where Wrangler is already installed:

```bash
npx wrangler deploy --config ../user_interface/web/wrangler.toml
```

The static site uses the account's existing `workers.dev` subdomain. The expected default URL is:

`https://pmm-web.pmm-cloud-gateway.workers.dev`

After deployment, add that exact HTTPS origin to the Cloud Gateway `WEB_ORIGINS` secret. CORS is not authentication; the API must continue validating Supabase access tokens.

GitHub Pages builds keep the existing `/MYMODS/` base path. Local and Cloudflare builds use the domain root.
