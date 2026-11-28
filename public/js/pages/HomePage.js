/**
 * Home Dashboard Page
 * A featured carousel followed by rows: Continue Watching, recently added
 * movies and series, top rated, and favorite channels. Built from the
 * local catalogue and watch history only.
 */
class HomePage {
    constructor(app) {
        this.app = app;
        this.container = null; // Will be set in renderLayout
        this.isLoading = false;
        this.loadId = 0;
        this.favoriteChannelsByKey = new Map();
        this.carousel = null;
        this.rails = {};
    }

    async init() {
        // Initialization if needed
    }

    async show() {
        this.renderLayout();
        await this.loadDashboardData();
    }

    hide() {
        this.loadId++;
        this.carousel?.destroy();
        this.carousel = null;
        if (this.container) {
            this.container.replaceChildren();
        }
    }

    element(tag, className, content) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (content !== undefined && content !== null) node.textContent = content;
        return node;
    }

    renderLayout() {
        const pageHome = document.getElementById('page-home');
        if (!pageHome) return;
        this.carousel?.destroy();
        this.carousel = null;

        const content = this.element('div', 'dashboard-content home-dashboard');
        content.id = 'home-content';

        const greeting = this.element('header', 'home-greeting');
        const username = String(this.app?.currentUser?.username || '').trim();
        const heading = this.element('h1', 'home-greeting-title', username ? `Hello, ${username}` : 'Hello');
        heading.id = 'home-greeting-title';
        greeting.append(heading, this.element('p', 'home-greeting-subtitle', 'What would you like to watch?'));
        content.appendChild(greeting);

        this.heroSlot = this.element('div', 'home-hero-slot');
        this.heroSlot.id = 'home-hero-slot';
        const placeholder = this.element('div', 'home-hero home-hero-loading');
        placeholder.setAttribute('aria-hidden', 'true');
        this.heroSlot.appendChild(placeholder);
        content.appendChild(this.heroSlot);

        const railSpecs = [
            ['continue', 'continue-watching-section', 'continue-watching-list', 'Continue Watching', 'Loading history...'],
            ['recentMovies', 'recent-movies-section', 'recent-movies-list', 'Recently Added Movies', 'Loading recently added...'],
            ['recentSeries', 'recent-series-section', 'recent-series-list', 'Recently Added Series', 'Loading recently added...'],
            ['topRated', 'top-rated-section', 'top-rated-list', 'Top Rated', 'Loading top rated...'],
            ['channels', 'favorite-channels-section', 'favorite-channels-list', 'Favorite Channels', 'Loading favorites...']
        ];
        this.rails = {};
        for (const [key, id, listId, title, loadingText] of railSpecs) {
            const rail = MediaRail.createRail({
                id,
                listId,
                title,
                className: 'dashboard-section',
                listClassName: key === 'channels' ? 'channel-tiles' : 'poster-row'
            });
            const loading = this.element('div', 'loading-state');
            loading.append(this.element('div', 'loading'), this.element('span', null, loadingText));
            rail.list.appendChild(loading);
            this.rails[key] = rail;
            content.appendChild(rail.section);
        }

        pageHome.replaceChildren(content);
        this.container = content;
    }

    /**
     * Re-check scroll arrow visibility for all sections
     */
    updateScrollArrows() {
        Object.values(this.rails).forEach(rail => rail.update());
    }

    async loadDashboardData() {
        if (this.isLoading) return;
        this.isLoading = true;
        const loadId = ++this.loadId;

        try {
            const request = (url) => window.API.request('GET', url).catch(err => {
                console.warn(`[Dashboard] ${url} failed:`, err.message);
                return null;
            });
            const loadSources = typeof window.API.sources?.getAll === 'function'
                ? window.API.sources.getAll().catch(() => null)
                : Promise.resolve(null);
            const [history, recentMovies, recentSeries, topMovies, topSeries, sources] = await Promise.all([
                request('/history?limit=12'),
                request('/channels/recent?type=movie&limit=20'),
                request('/channels/recent?type=series&limit=20'),
                request('/channels/top-rated?type=movie&limit=60'),
                request('/channels/top-rated?type=series&limit=60'),
                loadSources
            ]);
            if (loadId !== this.loadId) return;

            this.visibleSources = this.visibleSourceIds(sources);
            const rows = {
                recentMovies: this.toItems(recentMovies),
                recentSeries: this.toItems(recentSeries),
                topMovies: this.toItems(topMovies),
                topSeries: this.toItems(topSeries)
            };

            this.renderHistory(Array.isArray(history) ? history : []);
            this.renderItemRow(this.rails.recentMovies, rows.recentMovies, 'No recently added movies found');
            this.renderItemRow(this.rails.recentSeries, rows.recentSeries, 'No recently added series found');
            this.renderItemRow(this.rails.topRated, MediaRail.topRated([...rows.topMovies, ...rows.topSeries]), 'No rated movies or series found');
            await Promise.all([this.renderFavoriteChannels(), this.renderHero(rows, loadId)]);
        } catch (err) {
            console.error('[Dashboard] Error loading data:', err);
        } finally {
            this.isLoading = false;
        }
    }

    /**
     * Movies and series only from enabled sources that show that section,
     * matching what the Movies and Series pages list.
     */
    visibleSourceIds(sources) {
        if (!Array.isArray(sources)) return null;
        const visible = { movie: new Set(), series: new Set() };
        for (const source of sources) {
            if (!source?.enabled) continue;
            if (window.API.sources.isVisibleIn?.(source, 'movies') !== false) visible.movie.add(String(source.id));
            if (window.API.sources.isVisibleIn?.(source, 'series') !== false) visible.series.add(String(source.id));
        }
        return visible;
    }

    toItems(rows) {
        if (!Array.isArray(rows)) return [];
        return rows.map(row => MediaRail.fromCatalogueRow(row))
            .filter(entry => entry && (!this.visibleSources
                || this.visibleSources[entry.kind].has(String(entry.item.sourceId))));
    }

    metaFor(entry) {
        return VodDetails.normalize(entry.kind, entry.item, {});
    }

    subtitleFor(entry, meta) {
        const parts = [entry.kind === 'series' ? 'Series' : 'Movie'];
        if (meta.year) parts.push(meta.year);
        if (meta.ratingTen !== null) parts.push(`${meta.ratingTen}/10`);
        if (meta.languageCode) parts.push(meta.languageCode);
        return parts.join(' \u00B7 ');
    }

    renderItemRow(rail, entries, emptyText) {
        if (!rail) return;
        const cards = entries.map(entry => {
            const meta = this.metaFor(entry);
            return MediaRail.posterCard({
                title: meta.title,
                subtitle: this.subtitleFor(entry, meta),
                image: entry.item.cover || entry.item.stream_icon,
                className: 'dashboard-card',
                dataset: { type: entry.kind, id: entry.kind === 'series' ? entry.item.series_id : entry.item.stream_id, sourceId: entry.item.sourceId },
                ariaLabel: `${meta.title}, ${this.subtitleFor(entry, meta)}. Show details`,
                onSelect: () => this.openDetails(entry)
            });
        });
        MediaRail.fill(rail.list, cards, emptyText);
    }

    /**
     * Featured items: recently added and top rated titles, ranked by rating
     * and recency (stable within a day), with at most two per category.
     * A title is featured only with a real backdrop, a plot, a plausible
     * rating and, for movies, a feature-length runtime. Movie details come
     * from the provider details the server already caches.
     */
    async renderHero(rows, loadId) {
        if (!this.heroSlot || typeof FeaturedCarousel === 'undefined') return;
        const candidates = [...rows.recentMovies, ...rows.topMovies, ...rows.recentSeries, ...rows.topSeries];
        const featured = await MediaRail.selectFeatured(candidates, {
            load: async entry => {
                if (entry.kind === 'series') return VodDetails.normalize('series', entry.item, {});
                const info = await API.proxy.xtream.vodInfo(entry.item.sourceId, entry.item.stream_id);
                return VodDetails.normalize('movie', entry.item, info || {});
            }
        });
        if (loadId !== this.loadId || !this.heroSlot.isConnected) return;
        if (!featured.length) {
            this.heroSlot.replaceChildren();
            return;
        }
        const slides = featured.map(entry => ({
            key: MediaRail.itemKey(entry.kind, entry.item),
            kind: entry.kind,
            item: entry.item,
            meta: entry.meta
        }));
        this.carousel?.destroy();
        this.carousel = new FeaturedCarousel({
            slides,
            onPlay: slide => this.playFeatured(slide),
            onInfo: slide => this.openDetails(slide)
        });
        this.heroSlot.replaceChildren(this.carousel.root);
        this.carousel.start();
    }

    openDetails(entry) {
        if (entry.kind === 'series') {
            this.app.pages.series?.openDetails(entry.item, { returnPage: 'home' });
        } else {
            this.app.pages.movies?.openDetails(entry.item, { returnPage: 'home' });
        }
    }

    playFeatured(slide) {
        if (slide.kind === 'series') {
            this.app.pages.series?.openDetails(slide.item, { returnPage: 'home', autoplay: true });
        } else {
            this.app.pages.movies?.playMovie(slide.item, slide.meta, { returnPage: 'home' });
        }
    }

    async renderFavoriteChannels() {
        const list = document.getElementById('favorite-channels-list');
        const section = document.getElementById('favorite-channels-section');
        if (!list || !section) return;

        try {
            // Fetch only the resolved channel records needed by this dashboard row.
            const channels = await window.API.favorites.getChannels();

            if (!channels || channels.length === 0) {
                MediaRail.fill(list, [], 'Add channels to favorites from Live TV');
                return;
            }

            this.favoriteChannelsByKey = new Map(
                channels.map(channel => [this.favoriteChannelKey(channel.id, channel.sourceId), channel])
            );
            MediaRail.fill(list, channels.map(channel => this.createChannelTile(channel)));
        } catch (err) {
            console.error('[Dashboard] Error loading favorite channels:', err);
            MediaRail.fill(list, [], 'Error loading favorites');
        }
    }

    createChannelTile(channel) {
        const name = channel.name || 'Unknown';
        const tile = this.element('button', 'channel-tile');
        tile.type = 'button';
        tile.dataset.channelId = String(channel.id);
        tile.dataset.sourceId = String(channel.sourceId);
        tile.setAttribute('aria-label', `Watch ${name}`);
        const logo = this.element('span', 'tile-logo');
        const img = this.element('img');
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        VodDetails.loadImage(img, channel.tvgLogo, { fallback: 'img/placeholder.png' });
        logo.appendChild(img);
        const label = this.element('span', 'tile-name', name);
        label.title = name;
        tile.append(logo, label);
        tile.addEventListener('click', () => {
            const record = this.favoriteChannelsByKey.get(this.favoriteChannelKey(tile.dataset.channelId, tile.dataset.sourceId));
            if (record) this.playChannel(record);
        });
        return tile;
    }

    favoriteChannelKey(channelId, sourceId) {
        return `${sourceId}:${channelId}`;
    }

    playChannel(channel) {
        // Navigate to Live TV and select the channel
        this.app.navigateTo('live');

        // Playback can begin from the targeted dashboard record while Live TV
        // loads its broader catalogue independently in the background.
        this.app.channelList?.playChannelRecord(channel)?.catch(err => {
            console.error('[Dashboard] Error starting favorite channel:', err);
        });
    }

    renderHistory(items) {
        const list = document.getElementById('continue-watching-list');
        const section = document.getElementById('continue-watching-section');
        if (!list || !section) return;

        if (items.length === 0) {
            section.classList.add('hidden');
            return;
        }

        section.classList.remove('hidden');
        // A movie and an episode, or items from different sources, can share
        // a provider ID, so each card resumes its exact history record.
        MediaRail.fill(list, items.map((item, index) => this.createCard(item, index)));
    }

    createCard(item, index) {
        const data = item.data || {};
        const type = item.item_type || item.type;
        const progress = Number(item.progress) || 0;
        const duration = Number(item.duration) || 0;
        const percent = duration > 0 ? Math.min(100, (progress / duration) * 100) : 0;
        const title = item.name || data.title || 'Unknown Title';
        const subtitle = data.subtitle || (type === 'movie' ? 'Movie' : 'Series');

        return MediaRail.posterCard({
            title,
            subtitle,
            image: data.poster || item.stream_icon,
            progress: percent,
            className: 'dashboard-card',
            dataset: { id: item.item_id, type, historyIndex: index },
            ariaLabel: `Resume ${title}, ${subtitle}`,
            onSelect: () => this.playItem(item, true)
        });
    }

    async playItem(item, isResume = false) {
        if (!this.app.pages.watch) return;

        try {
            const type = item.item_type || item.type;
            const streamType = type === 'movie' ? 'movie' : 'series';
            const sourceId = item.source_id || (item.data && item.data.sourceId);
            const streamId = item.item_id;
            const container = item.container_extension || (item.data && item.data.containerExtension) || 'mp4';

            const result = await window.API.request('GET', `/proxy/xtream/${sourceId}/stream/${streamId}/${streamType}?container=${container}`);

            if (result && result.url) {
                const content = {
                    id: item.item_id,
                    type: type,
                    title: item.name || item.data.title,
                    subtitle: item.data.subtitle || (type === 'movie' ? 'Movie' : 'Series'),
                    poster: item.stream_icon || item.data.poster,
                    sourceId: sourceId,
                    resumeTime: isResume ? item.progress : 0,
                    containerExtension: container,
                    duration: item.duration ?? item.data?.duration_secs ?? item.data?.duration
                };

                // For episodes, try to restore series data for next episode functionality
                if (type === 'episode' && item.data) {
                    content.seriesId = item.data.seriesId || null;
                    content.currentSeason = item.data.currentSeason || null;
                    content.currentEpisode = item.data.currentEpisode || null;

                    // Fetch seriesInfo if we have a seriesId
                    if (content.seriesId && sourceId) {
                        try {
                            const seriesInfo = await window.API.request('GET', `/proxy/xtream/${sourceId}/series_info?series_id=${content.seriesId}`);
                            if (seriesInfo) {
                                content.seriesInfo = seriesInfo;
                            }
                        } catch (e) {
                            console.warn('[Dashboard] Could not fetch seriesInfo for next episode:', e);
                        }
                    }
                }

                // Switch to watch page
                this.app.navigateTo('watch');

                this.app.pages.watch.play(content, result.url);
            }
        } catch (err) {
            console.error('[Dashboard] Playback failed:', err);
        }
    }
}

window.HomePage = HomePage;
