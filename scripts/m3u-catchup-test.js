const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// mediaAccess loads the database module; keep it away from real data.
process.env.NODECAST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'nodecast-m3u-catchup-test-'));

const m3uParser = require('../server/services/m3uParser');
const m3uCatchup = require('../server/services/m3uCatchup');
const catchup = require('../server/services/catchup');
const mediaAccess = require('../server/services/mediaAccess');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// 2026-07-01T18:30:15Z, in Unix seconds 1782930615.
const NOW = Date.parse('2026-07-01T20:00:00Z');
const START = Date.parse('2026-07-01T18:30:15Z');
const END = Date.parse('2026-07-01T19:30:00Z');
const iso = time => new Date(time).toISOString();
const seconds = time => Math.floor(time / 1000);

async function parse(text) {
    return (await m3uParser.parse(text)).channels;
}

async function testAttributeParsing() {
    const channels = await parse([
        '#EXTM3U x-tvg-url="http://epg.test/guide.xml"',
        '#EXTINF:-1 tvg-id="one" catchup="default" catchup-days="3" catchup-source="http://archive.test/one?start={utc}&end={utcend}",One',
        'http://live.test/one.ts',
        '#EXTINF:-1 tvg-id="two" catchup-type="append" catchup-days="2" catchup-source="?utc={utc}",Two',
        'http://live.test/two.ts',
        '#EXTINF:-1 tvg-id="three" catchup="shift" tvg-rec="5",Three',
        'http://live.test/three.ts',
        '#EXTINF:-1 tvg-id="four" timeshift="4",Four',
        'http://live.test/four.ts',
        '#EXTINF:-1 tvg-id="five" catchup="flussonic-ts",Five',
        'http://flu.test/five/mpegts?token=abc',
        '#EXTINF:-1 tvg-id="six" catchup="xc" catchup-days="7" catchup-correction="-1.5",Six',
        'http://xc.test:8080/user/pass/1477',
        '#EXTINF:-1 tvg-id="seven",Seven',
        'http://live.test/seven.ts',
        '#EXTINF:-1 tvg-id="eight" catchup="vod",Eight',
        'http://live.test/eight.ts',
        '#EXTINF:-1 tvg-id="nine" catchup="default",Nine without a source',
        'http://live.test/nine.ts',
        '#EXTINF:-1 tvg-id="ten" catchup="xc",Ten not an Xtream URL',
        'http://live.test/ten.m3u8',
        '#EXTINF:-1 tvg-id="eleven" CATCHUP="Append" CATCHUP-SOURCE="&t={Y}{m}{d}" catchup-days="400",Eleven',
        'http://live.test/eleven.ts?token=x'
    ].join('\n'));
    const byId = Object.fromEntries(channels.map(channel => [channel.tvgId, channel]));

    assert.deepEqual(byId.one.catchup, {
        mode: 'default', source: 'http://archive.test/one?start={utc}&end={utcend}', days: 3, correction: 0
    });
    assert.equal(byId.two.catchup.mode, 'append', 'catchup-type is an alias of catchup');
    assert.deepEqual(byId.three.catchup, { mode: 'shift', source: '', days: 5, correction: 0 }, 'tvg-rec counts as days');
    assert.deepEqual(byId.four.catchup, { mode: 'shift', source: '', days: 4, correction: 0 }, 'legacy timeshift="N" is shift mode for N days');
    assert.deepEqual(byId.five.catchup, {
        mode: 'flussonic-ts', source: '', days: m3uCatchup.DEFAULT_ARCHIVE_DAYS, correction: 0
    }, 'without a days attribute the default applies');
    assert.equal(byId.six.catchup.correction, -1.5);
    assert.equal(byId.seven.catchup, null, 'no catch-up attributes');
    assert.equal(byId.eight.catchup, null, 'unsupported types are ignored');
    assert.equal(byId.nine.catchup, null, 'default needs a catch-up source');
    assert.equal(byId.ten.catchup, null, 'xc needs an Xtream-style channel URL');
    assert.equal(byId.eleven.catchup.mode, 'append', 'attribute names and values are case-insensitive');
    assert.equal(byId.eleven.catchup.days, m3uCatchup.MAX_ARCHIVE_DAYS, 'days are capped');
    assert.equal(byId.one.name, 'One', 'the channel name still comes after the last comma');
}

async function testHeaderDefaults() {
    const playlist = [
        '#EXTM3U catchup="append" catchup-days="2" catchup-source="?utc={utc}&lutc={lutc}"',
        '#EXTINF:-1 tvg-id="inherits",Inherits',
        'http://live.test/a.ts',
        '#EXTINF:-1 tvg-id="overrides" catchup-days="6",Overrides days',
        'http://live.test/b.ts',
        '#EXTINF:-1 tvg-id="own-type" catchup="shift",Own type',
        'http://live.test/c.ts',
        '#EXTINF:-1 tvg-id="disabled" catchup="",Disabled',
        'http://live.test/d.ts'
    ].join('\n');

    for (const channels of [
        await parse(playlist),
        await collectStreaming(playlist)
    ]) {
        const byId = Object.fromEntries(channels.map(channel => [channel.tvgId, channel]));
        assert.deepEqual(byId.inherits.catchup, {
            mode: 'append', source: '?utc={utc}&lutc={lutc}', days: 2, correction: 0
        });
        assert.equal(byId.overrides.catchup.days, 6);
        assert.equal(byId['own-type'].catchup.mode, 'shift');
        assert.equal(byId.disabled.catchup, null, 'an empty catchup attribute switches the header default off');
    }
}

async function collectStreaming(text) {
    const channels = [];
    for await (const batch of m3uParser.parseStreaming(text, 2)) channels.push(...batch.channels);
    return channels;
}

function testTemplates() {
    const template = (mode, url, source = '') => m3uCatchup.buildTemplate({ mode, source, days: 1, correction: 0 }, url);

    assert.equal(template('default', 'http://live.test/1.ts', 'http://archive.test/1?s={utc}'), 'http://archive.test/1?s={utc}');
    assert.equal(template('append', 'http://live.test/1.ts', '?s={utc}'), 'http://live.test/1.ts?s={utc}');
    assert.equal(template('append', 'http://live.test/1.ts', ''), null);
    assert.equal(template('shift', 'http://live.test/1.ts'), 'http://live.test/1.ts?utc={utc}&lutc={lutc}');
    assert.equal(template('shift', 'http://live.test/1.ts?token=x'), 'http://live.test/1.ts?token=x&utc={utc}&lutc={lutc}');

    // Flussonic, as documented by common IPTV players.
    assert.equal(template('flussonic', 'http://list.tv:8888/325/index.m3u8?token=secret'),
        'http://list.tv:8888/325/timeshift_rel-{offset:1}.m3u8?token=secret');
    assert.equal(template('flussonic', 'http://list.tv:8888/325/mono.m3u8?token=secret'),
        'http://list.tv:8888/325/mono-timeshift_rel-{offset:1}.m3u8?token=secret');
    assert.equal(template('flussonic', 'http://list.tv:8888/325/mpegts?token=secret'),
        'http://list.tv:8888/325/timeshift_abs-${start}.ts?token=secret');
    assert.equal(template('flussonic', 'http://list.tv:8888/325/live?token=secret'),
        'http://list.tv:8888/325/timeshift_rel-{offset:1}.m3u8?token=secret');
    assert.equal(template('flussonic-ts', 'http://list.tv:8888/325/live?token=secret'),
        'http://list.tv:8888/325/timeshift_abs-${start}.ts?token=secret');

    // Xtream Codes channel URLs, with and without /live/ and an extension.
    assert.equal(template('xc', 'http://list.tv:8080/my@account.xc/my_password/1477'),
        'http://list.tv:8080/timeshift/my@account.xc/my_password/{duration:60}/{Y}-{m}-{d}:{H}-{M}/1477.ts');
    assert.equal(template('xc', 'http://list.tv:8080/live/user/pass/1477.m3u8'),
        'http://list.tv:8080/timeshift/user/pass/{duration:60}/{Y}-{m}-{d}:{H}-{M}/1477.m3u8');

    // Only http(s) channel URLs.
    assert.equal(template('shift', 'rtmp://live.test/1'), null);
    assert.equal(template('unknown', 'http://live.test/1.ts'), null);
}

function testExpansion() {
    const times = { start: seconds(START), end: seconds(END), now: seconds(NOW) };
    const expand = template => m3uCatchup.expandTemplate(template, times);

    assert.equal(expand('{utc}|${start}|{start}'), '1782930615|1782930615|1782930615');
    assert.equal(expand('{utcend}|${end}|{end}'), '1782934200|1782934200|1782934200');
    assert.equal(expand('{lutc}|${now}|${timestamp}'), '1782936000|1782936000|1782936000');
    assert.equal(expand('{duration}|${duration}|{duration:60}|{duration:3600}'), '3585|3585|60|1');
    assert.equal(expand('{offset:1}|{offset:60}|${offset}'), '5385|90|5385');
    assert.equal(expand('{Y}-{m}-{d}:{H}-{M}-{S}'), '2026-07-01:18-30-15');
    assert.equal(expand('{utc:YmdHMS}|${start:Y-m-d H:M}|{utcend:YmdHM}|{lutc:Ymd}'),
        '20260701183015|2026-07-01 18:30|202607011930|20260701');
    // Unknown placeholders are left as they are.
    assert.equal(expand('{catchup-id}&{unknown}'), '{catchup-id}&{unknown}');

    assert.equal(m3uCatchup.hasSecondPrecision('?s={utc}'), true);
    assert.equal(m3uCatchup.hasSecondPrecision('?s=${start}'), true);
    assert.equal(m3uCatchup.hasSecondPrecision('/timeshift_rel-{offset:1}.m3u8'), true);
    assert.equal(m3uCatchup.hasSecondPrecision('/{Y}-{m}-{d}:{H}-{M}/1.ts'), false);
    assert.equal(m3uCatchup.hasSecondPrecision('?t={utc:YmdHM}'), true, 'a formatted {utc} counts as seconds-capable');
}

function storedChannel(mode, url, source = '', extra = {}) {
    return {
        stream_id: 'ch',
        stream_url: url,
        catchup: { mode, source, days: 2, correction: 0, ...extra }
    };
}

function request(start = START, end = END) {
    return catchup.resolveRequest({ start: iso(start), end: iso(end), window: { days: 2 }, now: NOW });
}

function testRecordingUrls() {
    // Second precision: the exact start is used.
    const exact = m3uCatchup.buildRecordingUrl(
        storedChannel('shift', 'http://live.test/1.ts?token=x'), request(), NOW
    );
    assert.equal(exact.url, 'http://live.test/1.ts?token=x&utc=1782930615&lutc=1782936000');
    assert.equal(exact.providerStart, START);

    // Minute precision (xc): the start is floored to the minute and the
    // length covers the programme end.
    const minute = m3uCatchup.buildRecordingUrl(
        storedChannel('xc', 'http://xc.test:8080/live/user/pass/42.ts'), request(), NOW
    );
    assert.equal(minute.url, 'http://xc.test:8080/timeshift/user/pass/60/2026-07-01:18-30/42.ts');
    assert.equal(minute.providerStart, Date.parse('2026-07-01T18:30:00Z'));

    // Flussonic HLS uses the offset from now.
    const hls = m3uCatchup.buildRecordingUrl(
        storedChannel('flussonic', 'http://flu.test/ch/index.m3u8?token=t'), request(), NOW
    );
    assert.equal(hls.url, 'http://flu.test/ch/timeshift_rel-5385.m3u8?token=t');

    // catchup-correction moves the programme times by whole hours.
    const corrected = m3uCatchup.buildRecordingUrl(
        storedChannel('default', 'http://live.test/1.ts', 'http://archive.test/1?s={utc}&e={utcend}', { correction: -2 }),
        request(), NOW
    );
    assert.equal(corrected.url, `http://archive.test/1?s=${seconds(START) - 7200}&e=${seconds(END) - 7200}`);

    // A template that does not produce an http(s) URL is refused.
    assert.throws(() => m3uCatchup.buildRecordingUrl(
        storedChannel('default', 'http://live.test/1.ts', 'javascript:{utc}'), request(), NOW
    ), error => error.statusCode === 404);

    // Without stored catch-up there is no window, so validation refuses it.
    assert.equal(m3uCatchup.channelCatchup({ stream_url: 'http://live.test/1.ts' }), null);
    assert.equal(m3uCatchup.channelCatchup({ stream_url: 'http://live.test/1.ts', catchup: { mode: 'shift', days: 0 } }), null);
    assert.throws(() => catchup.resolveRequest({
        start: iso(START), end: iso(END), window: null, now: NOW
    }), error => error.statusCode === 404);
    // Outside the playlist's catch-up days.
    assert.throws(() => catchup.resolveRequest({
        start: iso(NOW - 3 * DAY), end: iso(NOW - 3 * DAY + HOUR), window: { days: 2 }, now: NOW
    }), error => error.statusCode === 400);
}

async function testIssuedMediaUrls() {
    const url = 'http://archive.other-host.test/rec/1.ts?utc=1782930615';
    assert.equal(mediaAccess.isIssuedMediaUrl(url), false);
    await assert.rejects(mediaAccess.authorizeMediaUrl(url), error => error.statusCode === 403,
        'a recording URL on another host is refused until the server issued it');

    mediaAccess.allowIssuedMediaUrl(url, NOW);
    assert.equal(mediaAccess.isIssuedMediaUrl(url, NOW + HOUR), true);
    assert.equal(mediaAccess.isIssuedMediaUrl(`${url}&other=1`, NOW + HOUR), false, 'only the exact URL is accepted');
    assert.equal(mediaAccess.isIssuedMediaUrl(url, NOW + 13 * HOUR), false, 'issued URLs expire');

    mediaAccess.allowIssuedMediaUrl(url);
    assert.equal(await mediaAccess.isConfiguredMediaUrl(url, []), true);
}

(async () => {
    await testAttributeParsing();
    await testHeaderDefaults();
    testTemplates();
    testExpansion();
    testRecordingUrls();
    await testIssuedMediaUrls();
    console.log('M3U catch-up tests passed');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
