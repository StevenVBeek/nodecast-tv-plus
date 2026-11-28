const { test, expect } = require('@playwright/test');

const fixtureBaseUrl = `http://127.0.0.1:${process.env.NODECAST_TEST_FIXTURE_PORT || 3231}`;
// Fixed for the fixture server's lifetime, shared with catchup.spec.js.
const adminPassword = 'catchup-fixture-admin-password';

async function m3uCatchupRequests() {
    return (await fetch(`${fixtureBaseUrl}/m3u-catchup-requests`)).json();
}

async function signIn(page) {
    const setup = await page.request.post('/api/auth/setup', {
        data: { username: 'catchup-admin', password: adminPassword, passwordConfirmation: adminPassword }
    });
    if (setup.status() !== 201) {
        const login = await page.request.post('/api/auth/login', {
            data: { username: 'catchup-admin', password: adminPassword }
        });
        expect(login.ok()).toBe(true);
    }
    await page.goto('/');
}

async function addSource(page, values) {
    const source = await page.evaluate(async body => {
        const response = await fetch('/api/sources', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        if (!response.ok) throw new Error(`Source creation failed: ${response.status}`);
        return response.json();
    }, values);
    await expect.poll(async () => page.evaluate(async id => {
        const response = await fetch('/api/sources/status');
        if (!response.ok) return `http-${response.status}`;
        const statuses = await response.json();
        return statuses.find(status => status.source_id === id && status.type === 'all')?.status || 'pending';
    }, source.id), { timeout: 45_000 }).toBe('success');
    return source;
}

async function removeSource(page, id) {
    const status = await page.evaluate(async sourceId => (
        await fetch(`/api/sources/${sourceId}`, { method: 'DELETE' })
    ).status, id);
    expect(status).toBeLessThan(300);
}

test('an M3U channel with playlist catch-up plays and seeks a past programme', async ({ page }) => {
    const browserErrors = [];
    page.on('pageerror', error => browserErrors.push(error.message));

    await signIn(page);
    const playlist = await addSource(page, {
        type: 'm3u', name: 'M3U Archive Provider', url: `${fixtureBaseUrl}/catchup-playlist.m3u`
    });
    const guide = await addSource(page, {
        type: 'epg', name: 'M3U Archive Guide', url: `${fixtureBaseUrl}/catchup-m3u-guide.xml`
    });

    try {
        await page.reload();
        await page.evaluate(() => window.app.navigateTo('guide'));
        await page.locator('#guide-prev').click();
        await page.locator('#guide-prev').click();

        // Only the entry whose playlist describes an archive is marked.
        const archived = page.locator('.epg-program.catchup', { hasText: 'Archived M3U Programme' });
        await expect(archived).toBeVisible();
        await expect(page.locator('.epg-program', { hasText: 'Plain Past Programme' })).toBeVisible();
        await expect(page.locator('.epg-program.catchup', { hasText: 'Plain Past Programme' })).toHaveCount(0);

        const programmeStart = Date.parse(await archived.getAttribute('data-start'));
        const startSeconds = programmeStart / 1000;

        await archived.click();
        await expect(page.locator('#modal')).toContainText('The provider keeps 2 days of this channel.');
        await page.locator('#modal-catchup-watch').click();

        await expect(page.locator('#page-watch')).toHaveClass(/active/);
        await expect(page.locator('#watch-title')).toHaveText('Archived M3U Programme');
        await expect(page.locator('#watch-live-btn')).toBeVisible();
        await expect.poll(() => page.evaluate(() => document.querySelector('#watch-video')?.currentTime || 0))
            .toBeGreaterThan(1);

        // The playlist's template, appended to the channel URL, with Unix
        // times in seconds: the exact start and the programme end.
        await expect.poll(async () => (await m3uCatchupRequests()).some(request => (
            request.start === String(startSeconds) && request.end === String(startSeconds + 3600)
        ))).toBe(true);
        expect(await page.evaluate(() => window.app.pages.watch.getPlaybackDuration())).toBe(3600);

        // Seeking beyond the loaded stream requests the archive from there,
        // through the same path as Xtream catch-up.
        await page.evaluate(() => window.app.pages.watch.seekToContentTime(1800));
        await expect.poll(async () => (await m3uCatchupRequests()).some(request => (
            request.start === String(startSeconds + 1800) && request.end === String(startSeconds + 3600)
        ))).toBe(true);
        await expect.poll(() => page.evaluate(() => window.app.pages.watch.getCurrentPlaybackTime()))
            .toBeGreaterThanOrEqual(1800);

        // Watch live returns to the channel.
        await page.locator('#watch-live-btn').click();
        await expect(page.locator('#page-live')).toHaveClass(/active/);

        // Programmes older than the guide's default 24 hours are loaded when
        // the guide steps back to them, and are marked for catch-up while
        // within the playlist's two days.
        await page.evaluate(() => window.app.navigateTo('guide'));
        expect(await page.evaluate(() => window.app.epgGuide.programmes
            .some(programme => programme.title === 'Older M3U Programme'))).toBe(false);
        const rangeRequests = [];
        page.on('request', request => {
            if (/\/api\/proxy\/epg\/\d+\?/.test(request.url())) rangeRequests.push(request.url());
        });
        await page.evaluate(() => window.app.epgGuide.navigate(-30));
        const older = page.locator('.epg-program.catchup', { hasText: 'Older M3U Programme' });
        await expect(older).toBeVisible();
        expect(rangeRequests.some(url => url.includes('from=') && url.includes('to='))).toBe(true);
    } finally {
        await removeSource(page, playlist.id);
        await removeSource(page, guide.id);
    }

    expect(browserErrors).toEqual([]);
});
