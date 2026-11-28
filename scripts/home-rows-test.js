const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const projectRoot = path.join(__dirname, '..');

function getFreePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.unref();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            server.close(() => resolve(port));
        });
    });
}

async function waitForServer(baseUrl, child, timeoutMs = 30000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (child.exitCode !== null) throw new Error(`Server exited with code ${child.exitCode}.`);
        try {
            if (await require('./helpers/applicationReadiness').isApplicationReady(baseUrl)) return;
        } catch {
            // Server is still starting.
        }
        await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new Error('Server did not become ready.');
}

async function stopServer(child) {
    if (!child || child.exitCode !== null) return;
    child.kill('SIGTERM');
    await Promise.race([
        new Promise(resolve => child.once('exit', resolve)),
        new Promise(resolve => setTimeout(resolve, 5000))
    ]);
    if (child.exitCode === null) child.kill('SIGKILL');
}

function seedCatalogue(dataDirectory) {
    process.env.NODECAST_DATA_DIR = dataDirectory;
    const { getDb } = require('../server/db/sqlite');
    const db = getDb();
    const insertCategory = db.prepare(`
        INSERT INTO categories (id, source_id, category_id, type, name, is_hidden)
        VALUES (?, 1, ?, ?, ?, ?)
    `);
    const insertItem = db.prepare(`
        INSERT INTO playlist_items
            (id, source_id, item_id, type, name, category_id, rating, added_at, is_hidden, data)
        VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    db.transaction(() => {
        insertCategory.run('1:movie:visible', 'visible', 'movie', 'Visible movies', 0);
        insertCategory.run('1:movie:hidden', 'hidden', 'movie', 'Hidden movies', 1);
        insertCategory.run('1:series:visible', 'visible', 'series', 'Visible series', 0);
        const movies = [
            // item id, rating, added, hidden item, category
            ['m-low', 5.1, '1700000001', 0, 'visible'],
            ['m-best', 8.9, '1700000002', 0, 'visible'],
            ['m-tie-old', 7.5, '1700000003', 0, 'visible'],
            ['m-tie-new', 7.5, '1700000009', 0, 'visible'],
            ['m-unrated', 0, '1700000010', 0, 'visible'],
            ['m-invalid', 42, '1700000011', 0, 'visible'],
            ['m-hidden-item', 9.9, '1700000012', 1, 'visible'],
            ['m-hidden-category', 9.8, '1700000013', 0, 'hidden']
        ];
        for (const [itemId, rating, added, hidden, category] of movies) {
            insertItem.run(`1:movie:${itemId}`, itemId, 'movie', `Movie ${itemId}`, category, rating, added, hidden,
                JSON.stringify({ stream_id: itemId, name: `Movie ${itemId}` }));
        }
        insertItem.run('1:series:s-good', 's-good', 'series', 'Series good', 'visible', 8.1, '1700000020', 0,
            JSON.stringify({ series_id: 's-good', plot: 'A plot', backdrop_path: ['https://image.example.test/b.jpg'] }));
        insertItem.run('1:series:s-unrated', 's-unrated', 'series', 'Series unrated', 'visible', null, '1700000021', 0, '{}');
    })();
    db.close();
}

async function run() {
    const testRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'nodecast-home-rows-'));
    const dataDirectory = path.join(testRoot, 'data');
    await fs.mkdir(dataDirectory, { recursive: true });
    let child;

    try {
        seedCatalogue(dataDirectory);
        const port = await getFreePort();
        const baseUrl = `http://127.0.0.1:${port}`;
        child = spawn(process.execPath, ['server/index.js'], {
            cwd: projectRoot,
            env: {
                ...process.env,
                NODE_ENV: 'test',
                NODECAST_DATA_DIR: dataDirectory,
                NODECAST_DISABLE_BACKGROUND_JOBS: 'true',
                PORT: String(port),
                JWT_SECRET: crypto.randomBytes(48).toString('hex'),
                SESSION_SECRET: crypto.randomBytes(48).toString('hex'),
                TOTP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
                OIDC_ISSUER_URL: '',
                OIDC_CLIENT_ID: '',
                OIDC_CLIENT_SECRET: ''
            },
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true
        });
        await waitForServer(baseUrl, child);

        const anonymous = await fetch(`${baseUrl}/api/channels/top-rated?type=movie`);
        assert.equal(anonymous.status, 401, 'Top rated content requires a signed-in user');

        const password = crypto.randomBytes(24).toString('base64url');
        const setup = await fetch(`${baseUrl}/api/auth/setup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'home-rows-admin', password, passwordConfirmation: password })
        });
        assert.equal(setup.status, 201);
        const cookie = (setup.headers.get('set-cookie') || '').split(';', 1)[0];
        const headers = { Cookie: cookie };
        const get = async url => {
            const response = await fetch(`${baseUrl}${url}`, { headers });
            return { status: response.status, body: response.status === 200 ? await response.json() : null };
        };

        const movies = await get('/api/channels/top-rated?type=movie&limit=10');
        assert.equal(movies.status, 200);
        assert.deepEqual(movies.body.map(item => item.item_id), ['m-best', 'm-tie-new', 'm-tie-old', 'm-low'],
            'Rated, visible movies are ordered by rating and then by most recently added');
        assert.equal(movies.body[0].data.name, 'Movie m-best', 'Provider data is returned parsed');

        const limited = await get('/api/channels/top-rated?type=movie&limit=2');
        assert.deepEqual(limited.body.map(item => item.item_id), ['m-best', 'm-tie-new']);

        const series = await get('/api/channels/top-rated?type=series');
        assert.deepEqual(series.body.map(item => item.item_id), ['s-good']);
        assert.deepEqual(series.body[0].data.backdrop_path, ['https://image.example.test/b.jpg']);

        for (const query of ['type=live', 'type=', 'type=movie&limit=0', 'type=movie&limit=101', 'type=movie&limit=x']) {
            const invalid = await get(`/api/channels/top-rated?${query}`);
            assert.equal(invalid.status, 400, `Invalid top rated query accepted: ${query}`);
        }

        const recent = await get('/api/channels/recent?type=movie&limit=3');
        assert.deepEqual(recent.body.map(item => item.item_id), ['m-invalid', 'm-unrated', 'm-tie-new'],
            'Recently added keeps its ordering and visibility rules');

        console.log('Home row endpoint tests passed.');
    } finally {
        await stopServer(child);
        await fs.rm(testRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
}

run().catch(error => {
    console.error(error);
    process.exit(1);
});
