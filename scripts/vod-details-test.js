const assert = require('node:assert/strict');
const VodDetails = require('../public/js/components/VodDetails');

// Movie: catalogue item enriched with a get_vod_info response.
const movieItem = {
    name: 'The Chronicles of Riddick (2004)',
    stream_id: 41877,
    stream_icon: 'https://image.example.test/list-poster.jpg',
    rating: 6.5,
    rating_5based: 3.3
};
const vodInfo = {
    info: {
        name: 'The Chronicles of Riddick',
        o_name: 'The Chronicles of Riddick',
        cover_big: 'https://image.example.test/w600/poster.jpg',
        backdrop_path: ['https://image.example.test/w1280/backdrop.jpg'],
        plot: '  After years of outrunning\u202E bounty hunters,\n escaped convict Riddick...  ',
        cast: 'Vin Diesel, Thandie Newton',
        director: 'David Twohy',
        genre: 'Action, Science Fiction, action',
        releasedate: '2004-06-11',
        duration_secs: 8046,
        duration: '02:14:06',
        country: 'United States of America',
        rating: '6.5',
        tmdb_id: 2789,
        kinopoisk_url: 'https://www.themoviedb.org/movie/2789',
        youtube_trailer: 'cSqQxoT3wMQ'
    },
    movie_data: { stream_id: 41877, container_extension: 'mkv' }
};

const movie = VodDetails.normalize('movie', movieItem, vodInfo);
assert.equal(movie.kind, 'movie');
assert.equal(movie.title, 'The Chronicles of Riddick');
assert.equal(movie.originalTitle, '', 'identical original title is not repeated');
assert.equal(movie.year, '2004');
assert.equal(movie.runtimeSeconds, 8046);
assert.equal(VodDetails.formatRuntime(movie.runtimeSeconds), '2h 14m');
assert.equal(movie.ratingTen, 6.5);
assert.equal(movie.ratingFive, null);
assert.deepEqual(movie.genres, ['Action', 'Science Fiction'], 'genres are split and de-duplicated');
assert.equal(movie.plot, 'After years of outrunning bounty hunters, escaped convict Riddick...',
    'control and bidirectional characters are removed');
assert.equal(movie.cast, 'Vin Diesel, Thandie Newton');
assert.equal(movie.director, 'David Twohy');
assert.equal(movie.poster, 'https://image.example.test/w600/poster.jpg');
assert.equal(movie.backdrop, 'https://image.example.test/w1280/backdrop.jpg');
assert.equal(movie.tmdbId, '2789');
assert.equal(movie.imdbId, '');
assert.equal(movie.trailerId, 'cSqQxoT3wMQ');

const movieLinks = VodDetails.links(movie);
assert.deepEqual(movieLinks.map(link => link.id), ['imdb', 'tmdb', 'trailer']);
assert.equal(movieLinks[0].url, 'https://www.imdb.com/find/?q=The%20Chronicles%20of%20Riddick%202004&s=tt&ttype=ft',
    'without an IMDb ID the link searches IMDb by title and year');
assert.equal(movieLinks[1].url, 'https://www.themoviedb.org/movie/2789');
assert.equal(movieLinks[2].url, 'https://www.youtube.com/watch?v=cSqQxoT3wMQ');

// A provider-supplied IMDb ID links to the title page.
const withImdb = VodDetails.normalize('movie', { name: 'Example' }, { info: { imdb_id: 'tt0296572' } });
assert.equal(VodDetails.links(withImdb)[0].url, 'https://www.imdb.com/title/tt0296572/');

// Catalogue-only data (no vod_info, as for an unreachable provider).
const sparse = VodDetails.normalize('movie', { name: 'NL - Sparse Movie (1999)', rating: '0', rating_5based: 4 });
assert.equal(sparse.title, 'Sparse Movie (1999)', 'the language label is not part of the displayed title');
assert.equal(sparse.rawTitle, 'NL - Sparse Movie (1999)');
assert.equal(sparse.languageCode, 'NL');
assert.equal(sparse.searchTitle, 'Sparse Movie', 'provider prefixes and year suffixes are not searched');
assert.equal(sparse.year, '1999', 'year falls back to the catalogue name');
assert.equal(sparse.ratingTen, null, 'a zero rating is treated as missing');
assert.equal(sparse.ratingFive, 4);
assert.deepEqual(VodDetails.facts(sparse).map(fact => fact.text), ['1999', '4/5', 'NL']);
assert.equal(sparse.poster, '');
assert.equal(VodDetails.links(sparse)[0].url, 'https://www.imdb.com/find/?q=Sparse%20Movie%201999&s=tt&ttype=ft');
assert.equal(VodDetails.cleanTitle('|EN| [4K] Movie Title (2020)'), 'Movie Title');
assert.equal(VodDetails.cleanTitle('Splitting Up Together - 2018'), 'Splitting Up Together');
assert.equal(VodDetails.normalize('series', { name: 'Splitting Up Together - 2018' }).year, '2018');
assert.equal(VodDetails.cleanTitle('Blade Runner 2049'), 'Blade Runner 2049', 'a year that is part of the title is kept');
assert.equal(VodDetails.cleanTitle('Show \u2013 2019'), 'Show');
assert.equal(VodDetails.cleanTitle('Spider-2000'), 'Spider-2000', 'a hyphen inside the title is kept');

// Empty provider responses ({ info: [] }) are handled like missing details.
assert.equal(VodDetails.normalize('movie', { name: 'X' }, { info: [], movie_data: [] }).title, 'X');
assert.equal(VodDetails.normalize('movie', null, null).title, 'Untitled movie');

// Series: list data plus get_series_info. Episode TMDB IDs are not series IDs.
const series = VodDetails.normalize('series', {
    name: 'Super Mario Bros. 3',
    cover: 'https://image.example.test/cover.jpg',
    releaseDate: '1990-09-08',
    rating: '8',
    episode_run_time: '11',
    backdrop_path: ['https://image.example.test/w1280/series.jpg']
}, {
    info: { genre: 'Family, Animation, Kids', cast: 'Walker Boone', episode_run_time: '11' },
    episodes: { 1: [{ id: '1', info: { tmdb_id: 518700 } }] }
});
assert.equal(series.kind, 'series');
assert.equal(series.year, '1990');
assert.equal(series.episodeRuntimeMinutes, 11);
assert.equal(series.tmdbId, '');
assert.deepEqual(VodDetails.facts(series).map(fact => fact.text), ['1990', '11 min per episode', '8/10']);
assert.equal(VodDetails.links(series)[0].url,
    'https://www.imdb.com/find/?q=Super%20Mario%20Bros.%203%201990&s=tt&ttype=tv');
const seriesWithTmdb = VodDetails.normalize('series', { name: 'S' }, { info: { tmdb: '1396' } });
assert.equal(seriesWithTmdb.tmdbId, '1396');
assert.equal(VodDetails.links(seriesWithTmdb)[1].url, 'https://www.themoviedb.org/tv/1396');

// Untrusted URLs and identifiers are rejected rather than linked.
for (const unsafe of [
    'javascript:alert(1)',
    'data:image/png;base64,AAAA',
    '//cdn.example.test/a.jpg',
    'https://image.example.test/a.jpg" onerror="x',
    'ftp://example.test/a.jpg',
    'https://image.tmdb.org/t/p/w600_and_h900_bestv2'
]) {
    assert.equal(VodDetails.safeImageUrl(unsafe), '', `Expected ${unsafe} to be rejected`);
}
assert.equal(VodDetails.safeImageUrl([' ', 'https://image.example.test/b.jpg']), 'https://image.example.test/b.jpg');
assert.equal(VodDetails.parseTmdbId('movie', 'https://evil.example.test/movie/12'), '');
assert.equal(VodDetails.parseTmdbId('movie', 'https://www.themoviedb.org/tv/12'), '', 'TMDB URL type must match');
assert.equal(VodDetails.parseTmdbId('movie', '12abc'), '');
assert.equal(VodDetails.parseImdbId('tt123'), '');
assert.equal(VodDetails.parseImdbId('https://www.imdb.com/title/tt0111161/'), 'tt0111161');
assert.equal(VodDetails.parseImdbId('https://evil.example.test/title/tt0111161/'), '');
assert.equal(VodDetails.parseTrailerId('"><script>'), '');
assert.equal(VodDetails.parseTrailerId('https://youtu.be/cSqQxoT3wMQ'), 'cSqQxoT3wMQ');
const hostile = VodDetails.normalize('movie', { name: 'A & B <img src=x onerror=alert(1)>' });
assert.ok(VodDetails.links(hostile)[0].url.startsWith('https://www.imdb.com/find/?q=A%20%26%20B%20%3Cimg'),
    'search text is URL encoded');
assert.equal(VodDetails.text('x'.repeat(10), 5), 'xxxx\u2026');

assert.equal(VodDetails.formatRuntime(45 * 60), '45 min');
assert.equal(VodDetails.formatRuntime(2 * 3600), '2h');
assert.equal(VodDetails.formatRuntime(0), '');

console.log('VOD details tests passed.');

// Catalogue rows from /api/channels/recent and /top-rated become page items.
const MediaRail = require('../public/js/components/MediaRail');
const movieRow = MediaRail.fromCatalogueRow({
    type: 'movie', item_id: '41877', source_id: 6, name: 'Riddick', stream_icon: 'https://image.example.test/p.jpg',
    rating: 6.5, category_id: '267', container_extension: 'mkv', data: '{"rating_5based":3.3}'
});
assert.deepEqual(
    { kind: movieRow.kind, id: movieRow.item.stream_id, sourceId: movieRow.item.sourceId, category: movieRow.item.category_id,
        container: movieRow.item.container_extension, icon: movieRow.item.stream_icon, five: movieRow.item.rating_5based },
    { kind: 'movie', id: '41877', sourceId: 6, category: '267', container: 'mkv', icon: 'https://image.example.test/p.jpg', five: 3.3 }
);
const seriesRow = MediaRail.fromCatalogueRow({
    type: 'series', item_id: '4', source_id: '6', name: 'Show', data: { plot: 'P', cover: 'https://image.example.test/c.jpg' }
});
assert.equal(seriesRow.kind, 'series');
assert.equal(seriesRow.item.series_id, '4');
assert.equal(seriesRow.item.sourceId, 6);
assert.equal(seriesRow.item.cover, 'https://image.example.test/c.jpg');
assert.equal(MediaRail.fromCatalogueRow({ type: 'live', item_id: '1', source_id: 1 }), null);
assert.equal(MediaRail.fromCatalogueRow({ type: 'movie', item_id: '1', source_id: 'x' }), null);
assert.equal(MediaRail.fromCatalogueRow({ type: 'movie', item_id: '1', source_id: 1, data: '{broken' }).item.name, '');
assert.equal(MediaRail.itemKey('series', seriesRow.item), 'series:6:4');

console.log('Media rail tests passed.');

// Runtime formats seen in real get_vod_info responses.
const runtime = info => VodDetails.formatRuntime(VodDetails.runtimeSeconds(info));
assert.equal(runtime({ duration_secs: 7160, duration: '01:59:20', episode_run_time: 119 }), '1h 59m', 'seconds that agree with the clock');
assert.equal(runtime({ duration_secs: '120', duration: '01:59:00', episode_run_time: 119 }), '1h 59m',
    'duration_secs sent in minutes is overruled by the clock value');
assert.equal(runtime({ duration_secs: '59', duration: '00:58:11', episode_run_time: 59, runtime: '59' }), '58 min');
assert.equal(runtime({ duration_secs: 6055, duration: '01:40:55', episode_run_time: '' }), '1h 41m');
assert.equal(runtime({ duration_secs: 2446, duration: '00:40:46', episode_run_time: 40 }), '41 min');
assert.equal(runtime({ duration: '00:24:00' }), '24 min', 'clock only (episodes)');
assert.equal(runtime({ episode_run_time: '96' }), '1h 36m', 'minutes only');
assert.equal(runtime({ duration_secs: '120', episode_run_time: 120 }), '2h', 'seconds field in minutes without a clock value');
assert.equal(runtime({ duration: 5400 }), '1h 30m', 'numeric duration in seconds');
assert.equal(runtime({}), '');
assert.equal(VodDetails.normalize('movie', { name: 'Street Fighter' },
    { info: { duration_secs: '120', duration: '01:59:00', episode_run_time: 119 } }).runtimeSeconds, 7140);
assert.equal(VodDetails.normalize('movie', { name: 'Listed', trailer: '_H5PUPpmFcY', tmdb: '1153576' }).trailerId, '_H5PUPpmFcY',
    'catalogue rows can carry trailer and tmdb fields');

console.log('Runtime tests passed.');

// Featured and Top Rated selection.
(async () => {
    const entry = (kind, id, extra = {}) => ({
        kind,
        item: {
            sourceId: 1,
            [kind === 'series' ? 'series_id' : 'stream_id']: String(id),
            name: `Title ${id}`,
            cover: 'https://image.example.test/p.jpg',
            plot: kind === 'series' ? 'A plot.' : undefined,
            rating: 7,
            category_id: 'c1',
            added: '1795000000',
            ...extra
        }
    });
    assert.equal(MediaRail.isPlausibleEntry(entry('movie', 1, { rating: 10 })), false, '10/10 without votes is implausible');
    assert.equal(MediaRail.isPlausibleEntry(entry('movie', 1, { rating: 0 })), false);
    assert.equal(MediaRail.isPlausibleEntry(entry('movie', 1, { cover: '' })), false);
    assert.equal(MediaRail.isPlausibleEntry(entry('series', 1, { plot: '' })), false);
    assert.equal(MediaRail.isPlausibleEntry(entry('movie', 1, { rating: '8,4' })), true);

    const goodMeta = { backdrop: 'https://image.example.test/b.jpg', plot: 'P', ratingTen: 7, ratingFive: null, runtimeSeconds: 5400 };
    assert.equal(MediaRail.isFeatureable('movie', goodMeta), true);
    assert.equal(MediaRail.isFeatureable('movie', { ...goodMeta, backdrop: '' }), false, 'a backdrop is required');
    assert.equal(MediaRail.isFeatureable('movie', { ...goodMeta, runtimeSeconds: 39 * 60 }), false, 'movies need 40 minutes');
    assert.equal(MediaRail.isFeatureable('series', { ...goodMeta, runtimeSeconds: 0 }), true);
    assert.equal(MediaRail.isFeatureable('movie', { ...goodMeta, plot: '' }), false);

    // Deterministic within a day, may differ between days, and duplicates are removed.
    const now = Date.UTC(2026, 10, 28, 12);
    const pool = Array.from({ length: 30 }, (_, i) => entry(i % 2 ? 'series' : 'movie', i, {
        rating: 6 + (i % 4) * 0.5, category_id: `c${i % 5}`, added: String(1795000000 - i * 86400)
    }));
    const keys = list => list.map(e => MediaRail.itemKey(e.kind, e.item));
    const first = keys(MediaRail.rankFeatured([...pool, ...pool], now));
    assert.equal(new Set(first).size, first.length, 'no duplicates');
    assert.equal(first.length, 30);
    assert.deepEqual(keys(MediaRail.rankFeatured([...pool].reverse(), now + 60 * 60 * 1000)), first, 'same order later that day');
    assert.notDeepEqual(keys(MediaRail.rankFeatured(pool, now + 3 * 24 * 60 * 60 * 1000)), first, 'varies between days');

    // Higher rated and more recent titles score higher.
    assert.ok(MediaRail.featuredScore(entry('movie', 'a', { rating: 8.5, added: String(now / 1000 - 86400) }), now)
        > MediaRail.featuredScore(entry('movie', 'b', { rating: 5.5, added: '1500000000' }), now));

    // selectFeatured: category cap, detail checks and a bounded number of loads.
    const loads = [];
    const sameCategory = Array.from({ length: 5 }, (_, i) => entry('movie', `m${i}`, { category_id: 'same' }));
    const picked = await MediaRail.selectFeatured([...sameCategory, entry('series', 's1'), entry('movie', 'short')], {
        now,
        load: async e => {
            loads.push(e.item.stream_id || e.item.series_id);
            return { ...goodMeta, runtimeSeconds: e.item.stream_id === 'short' ? 600 : 5400 };
        }
    });
    assert.equal(picked.filter(e => e.item.category_id === 'same').length, 2, 'at most two per category');
    assert.ok(picked.some(e => e.item.series_id === 's1'));
    assert.ok(!picked.some(e => e.item.stream_id === 'short'), 'too short for a featured movie');
    assert.ok(picked.every(e => e.meta && e.meta.backdrop));
    const limited = await MediaRail.selectFeatured(pool, { now, maxLoads: 3, load: async () => null });
    assert.equal(limited.length, 0);

    // Top Rated: plausible only, by rating, capped per category.
    const top = MediaRail.topRated([
        entry('movie', 'ten', { rating: 10 }),
        entry('movie', 'a', { rating: 9.2, category_id: 'x' }),
        entry('movie', 'b', { rating: 9.1, category_id: 'x' }),
        entry('movie', 'c', { rating: 9.0, category_id: 'x' }),
        entry('series', 'noplot', { rating: 9.5, plot: '' }),
        entry('series', 's', { rating: 8 })
    ], { perCategory: 2 });
    assert.deepEqual(top.map(e => e.item.stream_id || e.item.series_id), ['a', 'b', 's']);

    console.log('Featured selection tests passed.');
})().catch(error => {
    console.error(error);
    process.exit(1);
});

// Language and country labels in front of provider names (real catalogue samples).
const BAR = String.fromCharCode(0x2503);
const THIN = String.fromCharCode(0x2502);
const stripped = [
    [`EN${BAR} Blue Planet III (2026)`, 'Blue Planet III (2026)', 'EN'],
    [`DE${BAR} Street Fighter - 2026`, 'Street Fighter - 2026', 'DE'],
    [`GR${BAR} Pumpkin Patch (2025)`, 'Pumpkin Patch (2025)', 'GR'],
    [`AR${BAR} The Flash`, 'The Flash', 'AR'],
    [`DE${BAR} KINO`, 'KINO', 'DE'],
    [`EN${THIN} Film`, 'Film', 'EN'],
    ['EN | Blue Planet', 'Blue Planet', 'EN'],
    ['NL - Sparse Movie (1999)', 'Sparse Movie (1999)', 'NL'],
    ['DE: Tatort', 'Tatort', 'DE'],
    ['|NL| Brasserie Valentijn', 'Brasserie Valentijn', 'NL'],
    ['[EN] Movie', 'Movie', 'EN'],
    ['(FR) Film', 'Film', 'FR']
];
for (const [name, title, code] of stripped) {
    assert.deepEqual(VodDetails.splitLanguagePrefix(name), { title, code }, name);
}
for (const name of ['UP', 'UP (2009)', 'IT', 'IT (2017)', 'US', 'US (2019)', 'UP-TO-DATE', 'M3GAN', 'AC/DC Live',
    'X-Men', 'ABC Murders', 'NL', 'NL - ', 'Spider-Man: Brand New Day (2026)', 'Klaus (2019)']) {
    assert.equal(VodDetails.splitLanguagePrefix(name).code, '', `${name} has no label`);
    assert.equal(VodDetails.displayTitle(name), VodDetails.text(name), `${name} is displayed unchanged`);
}
const labelled = VodDetails.normalize('movie', { name: `DE${BAR} Street Fighter - 2026` }, {});
assert.equal(labelled.title, 'Street Fighter - 2026');
assert.equal(labelled.searchTitle, 'Street Fighter', 'IMDb search uses the cleaned title');
assert.equal(VodDetails.links(labelled)[0].url, 'https://www.imdb.com/find/?q=Street%20Fighter%202026&s=tt&ttype=ft');
assert.equal(VodDetails.normalize('movie', { name: `EN${BAR} X` }, { info: { name: 'Clean Name' } }).languageCode, 'EN',
    'the label comes from the catalogue name when the details name has none');
console.log('Language label tests passed.');
