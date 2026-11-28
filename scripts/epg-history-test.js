const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const testDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodecast-epg-history-test-'));
process.env.NODECAST_DATA_DIR = testDataDir;

const { sources } = require('../server/db');
const { getDb } = require('../server/db/sqlite');
const epgParser = require('../server/services/epgParser');
const epgGuideData = require('../server/services/epgGuideData');
const epgHistory = require('../server/services/epgHistory');
const syncService = require('../server/services/syncService');

const originalFetchAndParseStreaming = epgParser.fetchAndParseStreaming;
const fixtureUrl = 'http://example.test/history.xml';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Whole hours keep the fixture readable; the tests compare titles.
const NOW = Math.floor(Date.now() / HOUR) * HOUR;

function programme(channelId, title, start, stop) {
    return {
        channelId,
        start: new Date(start),
        stop: new Date(stop),
        title,
        description: `${title} description`,
        category: []
    };
}

function insertProgramme(sourceId, entry) {
    getDb().prepare(`
        INSERT INTO epg_programs (channel_id, source_id, start_time, end_time, title, description, data)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(entry.channelId, sourceId, entry.start.getTime(), entry.stop.getTime(),
        entry.title, entry.description, JSON.stringify(entry));
}

function insertLiveChannel(sourceId, itemId, data, { hidden = false } = {}) {
    getDb().prepare(`
        INSERT INTO playlist_items (id, source_id, item_id, type, name, stream_url, category_id, is_hidden, data)
        VALUES (?, ?, ?, 'live', ?, ?, 'news', ?, ?)
    `).run(`${sourceId}:live:${itemId}`, sourceId, itemId, itemId,
        `http://live.test/${itemId}.ts`, hidden ? 1 : 0, JSON.stringify(data));
}

function titles(sourceId, channelId) {
    return getDb().prepare(`
        SELECT title FROM epg_programs
        WHERE source_id = ? AND channel_id = ?
        ORDER BY start_time
    `).all(sourceId, channelId).map(row => row.title);
}

function feed(programmes) {
    epgParser.fetchAndParseStreaming = async function* fixtureFeed() {
        yield { channels: [], programmes, skippedProgrammes: 0, isLast: true };
    };
}

async function setUpCatchupChannels() {
    const xtream = await sources.create({ type: 'xtream', name: 'Archive provider', url: 'http://xtream.test', username: 'u', password: 'p' });
    const m3u = await sources.create({ type: 'm3u', name: 'Playlist', url: 'http://playlist.test/list.m3u' });
    // Xtream TV archive of 3 days, guide ID in epg_channel_id.
    insertLiveChannel(xtream.id, '101', { stream_id: 101, tv_archive: 1, tv_archive_duration: '3', epg_channel_id: 'archive.ch' });
    // M3U playlist catch-up of 2 days, guide ID in tvgId.
    insertLiveChannel(m3u.id, 'm3u-1', { tvgId: 'playlist.ch', catchup_days: 2, catchup: { mode: 'shift', days: 2 } });
    // An archive longer than the history cap.
    insertLiveChannel(xtream.id, '102', { stream_id: 102, tv_archive: 1, tv_archive_duration: 30, epg_channel_id: 'long.ch' });
    // No archive, or hidden: no history.
    insertLiveChannel(xtream.id, '103', { stream_id: 103, tv_archive: 0, tv_archive_duration: 0, epg_channel_id: 'plain.ch' });
    insertLiveChannel(xtream.id, '104', { stream_id: 104, tv_archive: 1, tv_archive_duration: 3, epg_channel_id: 'hidden.ch' }, { hidden: true });
}

function assertHistoryChannels() {
    const channels = epgHistory.historyChannels(getDb(), NOW);
    const byId = Object.fromEntries(channels.map(channel => [channel.channelId, channel.keepFrom]));
    assert.deepEqual(Object.keys(byId).sort(), ['archive.ch', 'long.ch', 'playlist.ch']);
    assert.equal(byId['archive.ch'], NOW - 3 * DAY);
    assert.equal(byId['playlist.ch'], NOW - 2 * DAY);
    assert.equal(byId['long.ch'], NOW - epgHistory.MAX_HISTORY_DAYS * DAY, 'history is capped');
}

async function assertRefreshKeepsCatchupHistory() {
    const guide = await sources.create({ type: 'epg', name: 'Guide', url: fixtureUrl });
    const seed = [
        // Within the 3-day archive: kept.
        programme('archive.ch', 'Two days ago', NOW - 2 * DAY, NOW - 2 * DAY + HOUR),
        // Older than the archive: removed.
        programme('archive.ch', 'Five days ago', NOW - 5 * DAY, NOW - 5 * DAY + HOUR),
        // Ends after the new feed's first programme for this channel: the feed wins.
        programme('archive.ch', 'Overlapped', NOW - 4 * HOUR, NOW - 2 * HOUR),
        // Old copy of a future programme: replaced.
        programme('archive.ch', 'Old future', NOW + HOUR, NOW + 2 * HOUR),
        programme('playlist.ch', 'Yesterday', NOW - DAY, NOW - DAY + HOUR),
        programme('playlist.ch', 'Three days ago', NOW - 3 * DAY, NOW - 3 * DAY + HOUR),
        programme('long.ch', 'Six days ago', NOW - 6 * DAY, NOW - 6 * DAY + HOUR),
        programme('long.ch', 'Nine days ago', NOW - 9 * DAY, NOW - 9 * DAY + HOUR),
        programme('plain.ch', 'Plain yesterday', NOW - DAY, NOW - DAY + HOUR),
        programme('hidden.ch', 'Hidden yesterday', NOW - DAY, NOW - DAY + HOUR),
        // A channel with catch-up that the new feed no longer lists keeps
        // its past, not its future.
        programme('playlist.ch', 'Playlist old future', NOW + 3 * HOUR, NOW + 4 * HOUR)
    ];
    seed.forEach(entry => insertProgramme(guide.id, entry));

    feed([
        programme('archive.ch', 'Fresh past', NOW - 3 * HOUR, NOW - HOUR),
        programme('archive.ch', 'Fresh now', NOW - HOUR, NOW + HOUR),
        programme('archive.ch', 'Fresh future', NOW + HOUR, NOW + 2 * HOUR),
        programme('plain.ch', 'Plain now', NOW - HOUR, NOW + HOUR),
        programme('long.ch', 'Long now', NOW - HOUR, NOW + HOUR)
    ]);
    await syncService.syncEpgFromUrl(guide.id, fixtureUrl);

    assert.deepEqual(titles(guide.id, 'archive.ch'), ['Two days ago', 'Fresh past', 'Fresh now', 'Fresh future']);
    assert.deepEqual(titles(guide.id, 'playlist.ch'), ['Yesterday']);
    assert.deepEqual(titles(guide.id, 'long.ch'), ['Six days ago', 'Long now']);
    assert.deepEqual(titles(guide.id, 'plain.ch'), ['Plain now'], 'channels without catch-up behave as before');
    assert.deepEqual(titles(guide.id, 'hidden.ch'), [], 'hidden channels do not keep history');

    // A second refresh with the same feed changes nothing.
    await syncService.syncEpgFromUrl(guide.id, fixtureUrl);
    assert.deepEqual(titles(guide.id, 'archive.ch'), ['Two days ago', 'Fresh past', 'Fresh now', 'Fresh future']);

    // A valid empty feed clears the guide, apart from the kept past.
    feed([]);
    await syncService.syncEpgFromUrl(guide.id, fixtureUrl);
    assert.deepEqual(titles(guide.id, 'archive.ch'), ['Two days ago', 'Fresh past']);
    assert.deepEqual(titles(guide.id, 'plain.ch'), []);
    return guide;
}

async function assertOtherSourcesUntouched(guide) {
    const other = await sources.create({ type: 'epg', name: 'Other guide', url: fixtureUrl });
    insertProgramme(other.id, programme('archive.ch', 'Other source', NOW - 6 * DAY, NOW - 6 * DAY + HOUR));
    feed([programme('archive.ch', 'Fresh now', NOW - HOUR, NOW + HOUR)]);
    await syncService.syncEpgFromUrl(guide.id, fixtureUrl);
    assert.deepEqual(titles(other.id, 'archive.ch'), ['Other source'], 'a refresh only replaces its own source');
}

function assertGuideRanges(guide) {
    const fullGuide = range => epgGuideData.getFullGuide(guide.id, NOW, range);
    const names = result => result.programmes.map(entry => entry.title).sort();

    // The default response still covers the last and next 24 hours.
    assert.ok(!names(fullGuide()).includes('Two days ago'));
    assert.ok(names(fullGuide()).includes('Fresh now'));

    // An earlier range reaches the kept history.
    const earlier = fullGuide({ from: new Date(NOW - 3 * DAY).toISOString(), to: new Date(NOW - DAY).toISOString() });
    assert.deepEqual(names(earlier), ['Two days ago']);
    // Millisecond timestamps are accepted as well.
    assert.deepEqual(names(fullGuide({ from: String(NOW - 3 * DAY), to: String(NOW - DAY) })), ['Two days ago']);

    // Bounds: at most two days per request, and not before the kept history.
    const wide = epgGuideData.resolveGuideWindow({ from: NOW - 30 * DAY, to: NOW }, NOW);
    assert.equal(wide.windowStart, NOW - (epgHistory.MAX_HISTORY_DAYS + 1) * DAY);
    assert.equal(wide.windowEnd - wide.windowStart, epgGuideData.RANGE_MAX_MS);
    const openEnded = epgGuideData.resolveGuideWindow({ from: NOW - 2 * DAY }, NOW);
    assert.equal(openEnded.windowEnd, NOW - 2 * DAY + epgGuideData.RANGE_MAX_MS);

    assert.throws(() => fullGuide({ from: 'yesterday' }), error => error.statusCode === 400);
    assert.throws(() => fullGuide({ from: String(NOW), to: String(NOW - HOUR) }), error => error.statusCode === 400);
}

async function run() {
    try {
        await setUpCatchupChannels();
        assertHistoryChannels();
        const guide = await assertRefreshKeepsCatchupHistory();
        await assertOtherSourcesUntouched(guide);
        assertGuideRanges(guide);
        console.log('EPG history tests passed.');
    } finally {
        epgParser.fetchAndParseStreaming = originalFetchAndParseStreaming;
        syncService.stopSyncTimer();
        getDb().close();
        fs.rmSync(testDataDir, { recursive: true, force: true });
    }
}

run().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
