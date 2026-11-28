/**
 * Guide history for catch-up.
 *
 * An EPG refresh replaces a source's programmes with what the XMLTV feed
 * contains, and most feeds list little or nothing of the past. Programmes of
 * channels with a provider archive would then disappear from the guide while
 * the provider can still play them.
 *
 * On refresh, past programmes of those channels are therefore kept for as
 * many days as the longest archive pointing at the guide channel (capped),
 * and only up to where the new feed starts for that channel, so kept and
 * fresh programmes never overlap. Other channels behave as before, which
 * keeps the database small: history grows with the number of catch-up
 * channels, not with the size of the provider's line-up.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_HISTORY_DAYS = 7;

// Guide channel ID and archive days of every visible live channel with
// catch-up: Xtream `tv_archive`/`tv_archive_duration` (guide ID in
// `epg_channel_id`) and M3U playlist catch-up (`catchup_days`, `tvgId`).
const CATCHUP_CHANNELS_SQL = `
    SELECT channel_id, MAX(days) AS days
    FROM (
        SELECT
            COALESCE(
                NULLIF(CAST(json_extract(data, '$.epg_channel_id') AS TEXT), ''),
                NULLIF(CAST(json_extract(data, '$.tvgId') AS TEXT), '')
            ) AS channel_id,
            CASE
                WHEN CAST(json_extract(data, '$.catchup_days') AS INTEGER) > 0
                    THEN CAST(json_extract(data, '$.catchup_days') AS INTEGER)
                WHEN CAST(json_extract(data, '$.tv_archive') AS INTEGER) = 1
                    THEN CAST(json_extract(data, '$.tv_archive_duration') AS INTEGER)
                ELSE 0
            END AS days
        FROM playlist_items
        WHERE type = 'live'
          AND is_hidden = 0
          AND json_valid(data)
    )
    WHERE channel_id IS NOT NULL AND days > 0
    GROUP BY channel_id
`;

/**
 * Guide channels whose past programmes are kept, with the earliest end
 * time kept for each.
 * @returns {Array<{channelId: string, keepFrom: number}>}
 */
function historyChannels(db, now = Date.now()) {
    return db.prepare(CATCHUP_CHANNELS_SQL).all().map(row => ({
        channelId: String(row.channel_id),
        keepFrom: now - Math.min(Number(row.days) || 0, MAX_HISTORY_DAYS) * DAY_MS
    }));
}

/**
 * Fill the temporary keep list used by REPLACE_PROGRAMMES_SQL. Must run in
 * the same transaction as the replacement.
 */
function prepareKeepList(db, now = Date.now()) {
    db.exec(`
        CREATE TEMP TABLE IF NOT EXISTS epg_history_keep (
            channel_id TEXT PRIMARY KEY,
            keep_from INTEGER NOT NULL
        );
        DELETE FROM temp.epg_history_keep;
    `);
    const insert = db.prepare('INSERT INTO temp.epg_history_keep (channel_id, keep_from) VALUES (?, ?)');
    const channels = historyChannels(db, now);
    for (const channel of channels) insert.run(channel.channelId, channel.keepFrom);
    return channels.length;
}

// Remove a source's programmes before the staged feed is inserted, except
// past programmes of catch-up channels that ended within their window and
// before the staged feed's first programme for that channel.
const REMOVE_REPLACED_PROGRAMMES_SQL = `
    DELETE FROM epg_programs
    WHERE source_id = @sourceId
      AND NOT EXISTS (
        SELECT 1
        FROM temp.epg_history_keep k
        WHERE k.channel_id = epg_programs.channel_id
          AND epg_programs.end_time >= k.keep_from
          AND epg_programs.end_time <= MIN(@now, COALESCE((
              SELECT MIN(s.start_time)
              FROM temp.epg_programs_staging s
              WHERE s.run_id = @runId
                AND s.source_id = @sourceId
                AND s.channel_id = epg_programs.channel_id
          ), @now))
      )
`;

module.exports = {
    MAX_HISTORY_DAYS,
    REMOVE_REPLACED_PROGRAMMES_SQL,
    historyChannels,
    prepareKeepList
};
