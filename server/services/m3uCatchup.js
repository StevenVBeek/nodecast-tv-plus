/**
 * Provider catch-up for M3U playlists.
 *
 * IPTV playlists describe a channel's archive with attributes on `#EXTINF`
 * (or on the `#EXTM3U` header, as the default for every entry):
 *
 *   catchup / catchup-type   how the recording URL is formed (see MODES)
 *   catchup-days             how many days the provider keeps
 *   catchup-source           URL template, or the part appended to the
 *                            channel URL
 *   catchup-correction       hours added to the programme times
 *   timeshift="N", tvg-rec="N"  legacy ways to say "N days"
 *
 * The template variables follow the conventions shared by common IPTV
 * players. Times are Unix seconds in UTC; the date parts ({Y} … {S}) are
 * the programme start in UTC.
 */

const MAX_ARCHIVE_DAYS = 31;
const DEFAULT_ARCHIVE_DAYS = 1;
const MAX_CORRECTION_HOURS = 24;
const MAX_TEMPLATE_LENGTH = 2048;

// Accepted values of `catchup` / `catchup-type`, mapped to one mode each.
const MODE_ALIASES = Object.freeze({
    default: 'default',
    append: 'append',
    shift: 'shift',
    timeshift: 'shift',
    flussonic: 'flussonic',
    'flussonic-hls': 'flussonic',
    'flussonic-ts': 'flussonic-ts',
    fs: 'flussonic-ts',
    xc: 'xc'
});

function normalizeMode(value) {
    if (typeof value !== 'string') return null;
    return MODE_ALIASES[value.trim().toLowerCase()] || null;
}

function positiveInteger(value) {
    if (value === undefined || value === null || value === '') return null;
    const number = Math.floor(Number(value));
    return Number.isFinite(number) && number > 0 ? number : null;
}

function normalizeCorrection(value) {
    if (value === undefined || value === null || value === '') return 0;
    const hours = Number(value);
    if (!Number.isFinite(hours) || Math.abs(hours) > MAX_CORRECTION_HOURS) return 0;
    return hours;
}

function cleanSource(value) {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim();
    return trimmed.length <= MAX_TEMPLATE_LENGTH ? trimmed : '';
}

/**
 * Read the catch-up attributes of one playlist entry.
 *
 * @param {Object} attributes  lower-cased attribute names of the entry
 * @param {Object} defaults    lower-cased attributes of the #EXTM3U header
 * @returns {{mode: string, source: string, days: number, correction: number}|null}
 */
function readCatchupAttributes(attributes = {}, defaults = {}) {
    const pick = name => (attributes[name] !== undefined ? attributes[name] : defaults[name]);
    const legacyShift = positiveInteger(pick('timeshift'));

    let mode = normalizeMode(attributes.catchup ?? attributes['catchup-type']);
    if (!mode && attributes.catchup === undefined && attributes['catchup-type'] === undefined) {
        mode = normalizeMode(defaults.catchup ?? defaults['catchup-type']);
    }
    // SIPTV's `timeshift="N"` means "shift mode, N days".
    if (!mode && legacyShift) mode = 'shift';
    if (!mode) return null;

    const days = positiveInteger(pick('catchup-days'))
        || positiveInteger(pick('tvg-rec'))
        || legacyShift
        || DEFAULT_ARCHIVE_DAYS;

    return {
        mode,
        source: cleanSource(pick('catchup-source')),
        days: Math.min(days, MAX_ARCHIVE_DAYS),
        correction: normalizeCorrection(pick('catchup-correction'))
    };
}

function isHttpUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
        return false;
    }
}

// Flussonic: http://host/channel/index.m3u8?token=x
//   -> http://host/channel/timeshift_rel-{offset:1}.m3u8?token=x
// http://host/channel/mono.m3u8 -> http://host/channel/mono-timeshift_rel-{offset:1}.m3u8
// http://host/channel/mpegts    -> http://host/channel/timeshift_abs-${start}.ts
const FLUSSONIC_PATTERN = /^(https?:\/\/[^/]+)\/(.*)\/([^/]*)(mpegts|\.m3u8)(\?.+=.+)?$/i;
const FLUSSONIC_FALLBACK = /^(https?:\/\/[^/]+)\/(.*)\/([^?]*)(\?.+=.+)?$/i;

function flussonicTemplate(streamUrl, preferTs) {
    const match = streamUrl.match(FLUSSONIC_PATTERN);
    if (match) {
        const [, host, channel, listName, type, query = ''] = match;
        if (type.toLowerCase() === 'mpegts') {
            return `${host}/${channel}/timeshift_abs-\${start}.ts${query}`;
        }
        const name = listName === 'index' ? '' : `${listName}-`;
        return `${host}/${channel}/${name}timeshift_rel-{offset:1}.m3u8${query}`;
    }
    const fallback = streamUrl.match(FLUSSONIC_FALLBACK);
    if (!fallback) return null;
    const [, host, channel, , query = ''] = fallback;
    return preferTs
        ? `${host}/${channel}/timeshift_abs-\${start}.ts${query}`
        : `${host}/${channel}/timeshift_rel-{offset:1}.m3u8${query}`;
}

// Xtream-style channel URL: http://host/user/pass/id or
// http://host/live/user/pass/id.m3u8 (or .ts)
const XC_PATTERN = /^(https?:\/\/[^/]+)\/(?:live\/)?([^/]+)\/([^/]+)\/([^/.]+)(\.(?:m3u8?|ts))?$/i;

function xcTemplate(streamUrl) {
    const match = streamUrl.match(XC_PATTERN);
    if (!match) return null;
    const [, host, username, password, id, extension] = match;
    return `${host}/timeshift/${username}/${password}/{duration:60}/{Y}-{m}-{d}:{H}-{M}/${id}${extension || '.ts'}`;
}

/**
 * The URL template of a channel's recordings, or null when the entry's
 * attributes cannot describe one for this channel URL.
 */
function buildTemplate(catchup, streamUrl) {
    if (!catchup || typeof streamUrl !== 'string' || !isHttpUrl(streamUrl)) return null;
    const source = catchup.source || '';
    switch (catchup.mode) {
        case 'default':
            if (source) return source;
            return null;
        case 'append':
            return source ? `${streamUrl}${source}` : null;
        case 'shift':
            return `${streamUrl}${streamUrl.includes('?') ? '&' : '?'}utc={utc}&lutc={lutc}`;
        case 'flussonic':
        case 'flussonic-ts':
            return flussonicTemplate(streamUrl, catchup.mode === 'flussonic-ts');
        case 'xc':
            return xcTemplate(streamUrl);
        default:
            return null;
    }
}

// Templates with any of these address a start time to the second; others
// address whole minutes, so the request starts at the minute.
const SECOND_PRECISION = /\{utc[}:]|\$\{start[}:]|\{start[}:]|\{S\}|\{offset:1\}|\$\{offset\}/;

function hasSecondPrecision(template) {
    return SECOND_PRECISION.test(template);
}

function pad(value) {
    return String(value).padStart(2, '0');
}

function dateParts(seconds) {
    const date = new Date(seconds * 1000);
    return {
        Y: String(date.getUTCFullYear()),
        m: pad(date.getUTCMonth() + 1),
        d: pad(date.getUTCDate()),
        H: pad(date.getUTCHours()),
        M: pad(date.getUTCMinutes()),
        S: pad(date.getUTCSeconds())
    };
}

function formatTime(seconds, format) {
    if (!format) return String(seconds);
    const parts = dateParts(seconds);
    return format.replace(/[YmdHMS]/g, letter => parts[letter]);
}

function divided(seconds, divisor) {
    const by = positiveInteger(divisor) || 1;
    return String(Math.max(0, Math.ceil(seconds / by)));
}

/**
 * Fill in a template for a recording from `start` to `end` (Unix seconds),
 * requested at `now`.
 */
function expandTemplate(template, { start, end, now }) {
    const duration = Math.max(0, end - start);
    const offset = Math.max(0, now - start);
    const parts = dateParts(start);
    const times = {
        utc: start, start,
        utcend: end, end,
        lutc: now, now, timestamp: now
    };

    return template
        // {utc}, {utc:YmdHMS}, ${start}, ${start:YmdHMS}, ...
        .replace(/\$?\{(utc|start|utcend|end|lutc|now|timestamp)(?::([YmdHMS\-_:. /T]{1,32}))?\}/g,
            (match, name, format) => formatTime(times[name], format))
        .replace(/\$?\{duration(?::(\d{1,6}))?\}/g, (match, divisor) => divided(duration, divisor))
        .replace(/\$\{offset\}/g, String(offset))
        .replace(/\{offset(?::(\d{1,6}))?\}/g, (match, divisor) => divided(offset, divisor))
        .replace(/\{([YmdHMS])\}/g, (match, letter) => parts[letter]);
}

/**
 * Catch-up of a stored live channel, as written by the M3U sync. Returns
 * null when the channel has none.
 */
function channelCatchup(channel) {
    const catchup = channel?.catchup;
    if (!catchup || typeof catchup !== 'object') return null;
    const mode = normalizeMode(catchup.mode);
    const days = positiveInteger(catchup.days);
    if (!mode || !days) return null;
    const normalized = {
        mode,
        source: cleanSource(catchup.source),
        days: Math.min(days, MAX_ARCHIVE_DAYS),
        correction: normalizeCorrection(catchup.correction)
    };
    const streamUrl = channel.stream_url || channel.url;
    return buildTemplate(normalized, streamUrl) ? normalized : null;
}

/**
 * The recording URL of a stored channel, for a request already validated
 * by catchup.resolveRequest(). Uses the exact start when the template can
 * address seconds, otherwise the minute.
 */
function buildRecordingUrl(channel, request, now = Date.now()) {
    const catchup = channelCatchup(channel);
    const template = catchup && buildTemplate(catchup, channel.stream_url || channel.url);
    if (!template) {
        const error = new Error('Catch-up is not available for this channel');
        error.statusCode = 404;
        throw error;
    }
    const providerStart = hasSecondPrecision(template)
        ? Math.floor(request.requestedStart / 1000) * 1000
        : request.providerStart;
    const correction = Math.round(catchup.correction * 3600);
    const start = Math.floor(providerStart / 1000);
    const end = Math.floor(request.providerStart / 1000) + request.minutes * 60;
    const url = expandTemplate(template, {
        start: start + correction,
        end: end + correction,
        now: Math.floor(now / 1000)
    });
    if (!isHttpUrl(url)) {
        const error = new Error('The playlist describes no valid catch-up URL for this channel');
        error.statusCode = 404;
        throw error;
    }
    return { url, providerStart };
}

module.exports = {
    DEFAULT_ARCHIVE_DAYS,
    MAX_ARCHIVE_DAYS,
    buildRecordingUrl,
    buildTemplate,
    channelCatchup,
    expandTemplate,
    hasSecondPrecision,
    normalizeMode,
    readCatchupAttributes
};
