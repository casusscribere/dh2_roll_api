/**
 * DH2 Roll API — minimalist Express server.
 * Run:  npm install && npm start   (default http://localhost:3210)
 *
 * The route behaviour lives in lib/api-router.mjs (dispatch), shared verbatim
 * with the static GitHub Pages build (see scripts/build-static.mjs). This file
 * is now just the HTTP transport + static file serving.
 */
import express from 'express';
import { realpathSync } from 'fs';
import { fileURLToPath, pathToFileURL } from 'url';
import { dirname, join } from 'path';
import { dispatch, GET_ROUTES, LARGE_BODY_ROUTES, POST_ROUTES } from './lib/api-router.mjs';
import { weaponsJson as weaponData } from './lib/rules/sources.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

const app = express();
// Whole rule sets travel to these routes; every other route keeps the default limit (100 KB).
app.use([...LARGE_BODY_ROUTES], express.json({ limit: '2mb' }));
app.use(express.json());
// Serve the front-end (UI) from the sibling ui/ directory.
app.use(express.static(join(__dirname, '..', 'ui')));

const send = (res, { status, body }) => res.status(status).json(body);

// GET endpoints — reference data for building forms + the DSL reference.
// (`await` because GET /api/prose resolves the git-ignored overlay through a
// dynamic import; every other route's dispatch result is a plain object.)
for (const path of GET_ROUTES) {
    app.get(path, async (req, res) => send(res, await dispatch('GET', path)));
}

// POST endpoints — every POST route of the router (README has the endpoint table).
for (const path of POST_ROUTES) {
    app.post(path, (req, res) => send(res, dispatch('POST', path, req.body ?? {})));
}

// Export the app so tests can mount it on an ephemeral port without listening.
export { app, weaponData };

// Start a server only when run directly (node server.mjs), not when imported.
// realpathSync canonicalises symlinks so the comparison holds under bind mounts.
const isMain = (() => {
    if (!process.argv[1]) return false;
    try {
        return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
    } catch {
        return false;
    }
})();
if (isMain) {
    const PORT = process.env.PORT || 3210;
    app.listen(PORT, () => console.log(`DH2 Roll API listening on http://localhost:${PORT}`));
}
