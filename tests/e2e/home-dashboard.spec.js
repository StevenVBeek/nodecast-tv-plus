const path = require('node:path');
const { test, expect } = require('@playwright/test');

const publicDir = path.join(__dirname, '../../public');
const HOSTILE = '<img src=x onerror="window.__injected=1">';

function row(type, id, name, extra = {}, data = {}) {
    return {
        id: `1:${type}:${id}`,
        source_id: 1,
        item_id: String(id),
        type,
        name,
        category_id: '5',
        stream_icon: `https://image.example.test/${type}-${id}.jpg`,
        rating: 7,
        added_at: '1700000000',
        container_extension: type === 'movie' ? 'mkv' : null,
        ...extra,
        data: { name, ...data }
    };
}

const fixtures = {
    history: [{
        id: '1:1:movie:900', item_id: '900', item_type: 'movie', source_id: 1, progress: 600, duration: 6000,
        data: { title: 'Half Watched', poster: 'https://image.example.test/half.jpg', sourceId: 1, containerExtension: 'mp4' }
    }],
    recentMovies: [
        row('movie', 101, 'Recent Movie One (2024)', { rating: 6.1 }),
        row('movie', 102, HOSTILE, { rating: 5, stream_icon: 'javascript:alert(1)' })
    ],
    recentSeries: [
        row('series', 201, 'Recent Series', { rating: 8.2 }, {
            plot: 'A recent series plot.', genre: 'Drama, Crime', releaseDate: '2020-01-01',
            backdrop_path: ['https://image.example.test/series-backdrop.jpg']
        })
    ],
    topMovies: [
        row('movie', 104, 'Perfect Ten', { rating: 10 }),
        row('movie', 301, 'Top Movie', { rating: 9.1 }),
        row('movie', 103, 'Short Film', { rating: 8.9 })
    ],
    topSeries: [
        row('series', 401, 'Top Series', { rating: 8.8 }, { backdrop_path: ['https://image.example.test/top-series.jpg'] })
    ],
    channels: [{ id: 'ch1', sourceId: 1, name: 'News Channel', tvgLogo: 'https://image.example.test/news.png' }]
};

async function openHome(page, { reducedMotion = 'no-preference', sources = null } = {}) {
    await page.emulateMedia({ reducedMotion });
    await page.clock.install({ time: new Date('2026-11-28T12:00:00Z') });
    await page.route('**/home-dashboard-harness', route => route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head>
            <body><div id="app"><main class="main-content"><div id="page-home" class="page active" style="height:100vh"></div></main></div></body></html>`
    }));
    await page.goto('/home-dashboard-harness');
    await page.addStyleTag({ path: path.join(publicDir, 'css/main.css') });
    for (const script of ['js/basePath.js', 'js/icons.js', 'js/components/VodDuration.js', 'js/components/VodDetails.js',
        'js/components/MediaRail.js', 'js/components/FeaturedCarousel.js', 'js/pages/HomePage.js']) {
        await page.addScriptTag({ path: path.join(publicDir, script) });
    }
    await page.evaluate(({ data, sources }) => {
        const harness = window.harness = { opened: [], played: [], requests: [], channelPlays: [], vodInfo: [] };
        window.API = {
            favorites: { getChannels: async () => data.channels },
            ...(sources ? {
                sources: {
                    getAll: async () => sources,
                    isVisibleIn: (source, section) => source?.contentVisibility?.[section] !== false
                }
            } : {}),
            proxy: {
                xtream: {
                    vodInfo: async (sourceId, id) => {
                        harness.vodInfo.push([sourceId, id]);
                        return { info: { plot: `Plot for ${id}`, genre: 'Action', duration_secs: String(id) === '103' ? 1200 : 5400, backdrop_path: [`https://image.example.test/movie-${id}-backdrop.jpg`] } };
                    }
                }
            },
            request: async (method, url) => {
                harness.requests.push(url);
                if (url.startsWith('/history')) return data.history;
                if (url.startsWith('/channels/recent?type=movie')) return data.recentMovies;
                if (url.startsWith('/channels/recent?type=series')) return data.recentSeries;
                if (url.startsWith('/channels/top-rated?type=movie')) return data.topMovies;
                if (url.startsWith('/channels/top-rated?type=series')) return data.topSeries;
                if (url.startsWith('/proxy/xtream/')) return { url: 'https://stream.example.test/x' };
                return null;
            }
        };
        window.app = {
            currentUser: { username: 'Steven' },
            pages: {
                movies: {
                    openDetails: (item, options) => harness.opened.push({ kind: 'movie', item, options }),
                    playMovie: (item, meta, options) => harness.played.push({ kind: 'movie', item, options })
                },
                series: {
                    openDetails: (item, options) => harness.opened.push({ kind: 'series', item, options })
                },
                watch: { play: () => {} }
            },
            channelList: { playChannelRecord: async channel => { harness.channelPlays.push(channel); } },
            navigateTo: pageName => { harness.page = pageName; }
        };
        window.home = new HomePage(window.app);
    }, { data: fixtures, sources });
    await page.evaluate(() => window.home.show());
    await expect(page.locator('#favorite-channels-list .channel-tile')).toHaveCount(1);
}

test('Home greets the user and shows the rows from local data', async ({ page }) => {
    await openHome(page);
    await expect(page.locator('#home-greeting-title')).toHaveText('Hello, Steven');
    await expect(page.locator('#page-home .media-rail h2')).toHaveText([
        'Continue Watching', 'Recently Added Movies', 'Recently Added Series', 'Top Rated', 'Favorite Channels'
    ]);
    await expect(page.locator('#continue-watching-list .dashboard-card')).toHaveCount(1);
    await expect(page.locator('#continue-watching-list .progress-bar')).toHaveAttribute('style', /width: 10%/);
    await expect(page.locator('#recent-movies-list .dashboard-card')).toHaveCount(2);
    await expect(page.locator('#recent-series-list .dashboard-card')).toHaveCount(1);
    // 10/10 without votes and series without a plot are left out of Top Rated.
    await expect(page.locator('#top-rated-list .card-title')).toHaveText(['Top Movie', 'Short Film']);

    // Provider text stays text, and only validated images are requested.
    await expect(page.locator('#recent-movies-list .card-title').nth(1)).toHaveText(HOSTILE);
    expect(await page.evaluate(() => window.__injected)).toBeUndefined();
    const sources = await page.locator('#page-home img').evaluateAll(images => images.map(image => image.getAttribute('src') || ''));
    expect(sources.some(src => src.includes('javascript'))).toBe(false);
    // HTTPS artwork loads directly; nothing else from the provider is used as a URL.
    expect(sources.filter(src => src.includes('example.test')).every(src =>
        src.startsWith('https://image.example.test/') || src.includes('/api/proxy/image?url='))).toBe(true);
});

test('row items open the details view and keep their identity', async ({ page }) => {
    await openHome(page);
    await page.locator('#recent-movies-list .dashboard-card').first().click();
    await page.locator('#recent-series-list .dashboard-card').first().focus();
    await page.keyboard.press('Enter');
    const opened = await page.evaluate(() => harness.opened);
    expect(opened[0]).toMatchObject({ kind: 'movie', item: { stream_id: '101', sourceId: 1, container_extension: 'mkv' }, options: { returnPage: 'home' } });
    expect(opened[1]).toMatchObject({ kind: 'series', item: { series_id: '201', sourceId: 1, plot: 'A recent series plot.' }, options: { returnPage: 'home' } });

    await page.locator('#favorite-channels-list .channel-tile').click();
    await expect.poll(() => page.evaluate(() => harness.channelPlays.length)).toBe(1);
    expect(await page.evaluate(() => harness.page)).toBe('live');
});

test('the featured carousel is operable and auto-advances only when allowed', async ({ page }) => {
    await openHome(page);
    const slides = page.locator('.home-hero-slide');
    const count = await slides.count();
    expect(count).toBeGreaterThanOrEqual(3);
    // Featured titles need a backdrop, a plot, a plausible rating and (movies) 40+ minutes,
    // with at most two from one category.
    const titles = await page.locator('.home-hero-slide .home-hero-title').allTextContents();
    expect(titles).not.toContain('Perfect Ten');
    expect(titles).not.toContain('Short Film');
    expect(titles).not.toContain('Top Series');
    expect(titles).toContain('Recent Series');
    expect(await page.locator('.home-hero-slide[data-kind="movie"]').count()).toBeLessThanOrEqual(2);
    expect(await page.locator('.home-hero-art.is-poster-art').count()).toBe(0);
    await expect(page.locator('.home-hero-dot')).toHaveCount(count);
    const active = () => page.locator('.home-hero-slide.is-active .home-hero-title').textContent();

    const first = await active();
    // The order is stable within a day.
    await page.evaluate(() => window.home.show());
    await expect(page.locator('.home-hero-slide')).toHaveCount(count);
    expect(await page.locator('.home-hero-slide .home-hero-title').allTextContents()).toEqual(titles);
    // The movie slide loads its provider details for the backdrop and plot.
    await expect(page.locator('.home-hero-slide.is-active .home-hero-plot')).toHaveText(/^(Plot for \d+|A recent series plot\.)$/);
    await expect(page.locator('.home-hero-slide:not(.is-active)').first()).toHaveAttribute('aria-hidden', 'true');

    // Auto-advance after the interval.
    await page.clock.runFor(8500);
    await expect.poll(active).not.toBe(first);

    // Hovering pauses it.
    const second = await active();
    await page.locator('.home-hero').hover();
    await page.clock.runFor(20000);
    expect(await active()).toBe(second);
    await page.mouse.move(1, 1);

    // Keyboard: dots and arrow keys.
    await page.locator('.home-hero-dot').nth(0).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.home-hero-dot').nth(1)).toBeFocused();
    await expect(page.locator('.home-hero-dot').nth(1)).toHaveAttribute('aria-current', 'true');
    await page.keyboard.press('Enter');

    // Pause button stops auto-advance even without hover or focus.
    await page.locator('.home-hero-pause').click();
    await expect(page.locator('.home-hero-pause')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('body').click({ position: { x: 2, y: 2 } }).catch(() => {});
    await page.evaluate(() => document.activeElement?.blur());
    const paused = await active();
    await page.clock.runFor(20000);
    expect(await active()).toBe(paused);

    // Play and More info.
    const movieIndex = await page.locator('.home-hero-slide').evaluateAll(els => els.findIndex(el => el.dataset.kind === 'movie'));
    await page.locator('.home-hero-dot').nth(movieIndex).click();
    const movieId = (await page.locator('.home-hero-slide.is-active').getAttribute('data-key')).split(':')[2];
    await page.locator('.home-hero-slide.is-active .home-hero-info').click();
    await page.locator('.home-hero-slide.is-active .home-hero-play').click();
    expect(await page.evaluate(() => harness.opened.at(-1))).toMatchObject({ kind: 'movie', item: { stream_id: movieId } });
    expect(await page.evaluate(() => harness.played.at(-1))).toMatchObject({ kind: 'movie', item: { stream_id: movieId }, options: { returnPage: 'home' } });

    // A series slide opens its details and starts the first episode from there.
    const seriesIndex = await page.locator('.home-hero-slide').evaluateAll(els => els.findIndex(el => el.dataset.kind === 'series'));
    await page.locator('.home-hero-dot').nth(seriesIndex).click();
    await page.locator('.home-hero-slide.is-active .home-hero-play').click();
    expect(await page.evaluate(() => harness.opened.at(-1))).toMatchObject({ kind: 'series', item: { series_id: '201' }, options: { returnPage: 'home', autoplay: true } });
});

test('the carousel does not auto-advance with reduced motion', async ({ page }) => {
    await openHome(page, { reducedMotion: 'reduce' });
    const first = await page.locator('.home-hero-slide.is-active .home-hero-title').textContent();
    await page.clock.runFor(30000);
    await expect(page.locator('.home-hero-slide.is-active .home-hero-title')).toHaveText(first);
    await expect(page.locator('.home-hero-pause')).toBeHidden();
});

for (const width of [320, 768, 1280, 1920, 2560]) {
    test(`Home fits without horizontal overflow at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: width <= 400 ? 740 : 1000 });
        await openHome(page);
        const layout = await page.evaluate(() => {
            const home = document.getElementById('page-home');
            const hero = home.querySelector('.home-hero').getBoundingClientRect();
            const play = home.querySelector('.home-hero-slide.is-active .home-hero-play').getBoundingClientRect();
            return {
                pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
                homeOverflow: home.scrollWidth - home.clientWidth,
                heroHeight: hero.height,
                heroRight: hero.right,
                playRight: play.right,
                viewportWidth: window.innerWidth,
                viewportHeight: window.innerHeight
            };
        });
        expect(layout.pageOverflow).toBeLessThanOrEqual(0);
        expect(layout.homeOverflow).toBeLessThanOrEqual(0);
        expect(layout.heroRight).toBeLessThanOrEqual(layout.viewportWidth);
        expect(layout.playRight).toBeLessThanOrEqual(layout.viewportWidth);
        expect(layout.heroHeight).toBeGreaterThanOrEqual(layout.viewportHeight * 0.5);
        expect(layout.heroHeight).toBeLessThanOrEqual(layout.viewportHeight);
    });
}

test('rows leave out disabled sources and hidden sections', async ({ page }) => {
    await openHome(page, { sources: [{ id: 1, enabled: true, contentVisibility: { live: true, movies: true, series: false } }] });
    await expect(page.locator('#recent-movies-list .dashboard-card')).toHaveCount(2);
    await expect(page.locator('#recent-series-list .dashboard-card')).toHaveCount(0);
    await expect(page.locator('#recent-series-list')).toContainText('No recently added series found');
    await expect(page.locator('#top-rated-list .card-title')).toHaveText(['Top Movie', 'Short Film']);
    await expect(page.locator('.home-hero-slide[data-kind="series"]')).toHaveCount(0);
});
