# Studio LS on Cloudflare Pages

Use a separate GitHub repository for this Cloudflare package. Do not replace the existing Netlify repo or its deployment. The new site starts with empty shared data; browser-local accounts and files stay on their old origin.

1. Upload the contents of this ZIP to the root of a GitHub repository and commit to `main`.
2. In Cloudflare, create a D1 database (for example, `studio-ls`). In its SQL Console run the statement in `schema.sql`.
3. In Workers & Pages, create a **Pages** project using **Connect to Git**, select the repository and set production branch to `main`. Framework preset: None. Leave build command blank. Build output directory: `public`. Leave root directory blank (repository root). Choose your desired project name.
4. In the Pages project settings, set a production D1 binding named `STUDIO_DB` and select the database. Set a contemporary compatibility date and add the production compatibility flag `nodejs_compat` (the owner code uses Node crypto). Add two encrypted production secrets named `STUDIO_OWNER_PASSWORD` (at least 16 characters) and `STUDIO_OWNER_SECRET` (a different random value, at least 32 characters). Do not put secret values in Git or the database console.
5. Redeploy from `main` after saving these settings. Open `/api/owner?action=session` on the new domain; expect `{"owner":false}` while signed out. Check `/api/owner?action=lobby` for an empty public room response. Test sign-in, a chat message in two browser sessions, and publishing an announcement before switching visitors over.

This is a Git-connected Pages Functions build, not a dashboard drag-and-drop static upload. The signups, announcements, wallpaper, stats, chat history and bans stored on Netlify are not copied. Cloudflare quotas still apply, including polling from open lobby windows.
