/**
 * Media rails
 *
 * Horizontal rows of poster cards used on Home and below the details view.
 * Provider values are written with textContent and attributes only, and
 * images go through VodDetails.loadImage (validated http(s) URLs only).
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.MediaRail = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const POSTER_PLACEHOLDER = 'img/poster-placeholder.jpg';
    const SCROLL_FRACTION = 0.85;

    function parseData(value) {
        if (value && typeof value === 'object' && !Array.isArray(value)) return value;
        if (typeof value !== 'string' || !value) return {};
        try {
            const parsed = JSON.parse(value);
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
        } catch {
            return {};
        }
    }

    /**
     * Convert a catalogue row (GET /api/channels/recent or /top-rated) into
     * the item shape the Movies and Series pages use.
     */
    function fromCatalogueRow(row) {
        if (!row || typeof row !== 'object') return null;
        const data = parseData(row.data);
        const kind = row.type === 'series' ? 'series' : (row.type === 'movie' ? 'movie' : null);
        if (!kind || row.item_id === undefined || row.item_id === null) return null;
        const sourceId = Number(row.source_id);
        if (!Number.isSafeInteger(sourceId) || sourceId <= 0) return null;
        const icon = row.stream_icon || data.stream_icon || data.cover || '';
        const base = {
            ...data,
            sourceId,
            name: row.name || data.name || '',
            rating: row.rating ?? data.rating,
            category_id: row.category_id ?? data.category_id,
            year: row.year || data.year,
            added: row.added_at ?? data.added ?? data.last_modified
        };
        if (kind === 'movie') {
            return {
                kind,
                item: {
                    ...base,
                    stream_id: row.item_id,
                    stream_icon: icon,
                    cover: icon,
                    container_extension: row.container_extension || data.container_extension || 'mp4'
                }
            };
        }
        return { kind, item: { ...base, series_id: row.item_id, cover: icon, stream_icon: icon } };
    }

    function itemKey(kind, item) {
        const id = kind === 'series' ? item?.series_id : item?.stream_id;
        return `${kind}:${item?.sourceId}:${id}`;
    }

    // --- Featured and top rated selection ---------------------------------

    const MIN_FEATURED_MOVIE_SECONDS = 40 * 60;
    const DAY_MS = 24 * 60 * 60 * 1000;

    function rating(item) {
        const value = Number(String(item?.rating ?? '').replace(',', '.'));
        return Number.isFinite(value) ? value : 0;
    }

    /**
     * Ratings at the very top of the scale come from providers without any
     * votes behind them; treat them, and missing ratings, as implausible.
     */
    function plausibleRating(value) {
        return value > 0 && value < 9.95;
    }

    /** Catalogue-level check used by Top Rated and featured candidates. */
    function isPlausibleEntry(entry) {
        if (!entry?.item) return false;
        const item = entry.item;
        if (!plausibleRating(rating(item))) return false;
        if (!String(item.name || '').trim()) return false;
        if (!(item.cover || item.stream_icon)) return false;
        if (entry.kind === 'series' && !String(item.plot || '').trim()) return false;
        return true;
    }

    /** Check of fully loaded details before an item may be featured. */
    function isFeatureable(kind, meta) {
        if (!meta || !meta.backdrop || !meta.plot) return false;
        const score = meta.ratingTen ?? (meta.ratingFive !== null && meta.ratingFive !== undefined ? meta.ratingFive * 2 : 0);
        if (!plausibleRating(score)) return false;
        if (kind === 'movie' && meta.runtimeSeconds < MIN_FEATURED_MOVIE_SECONDS) return false;
        return true;
    }

    function dayKey(now = Date.now()) {
        const date = new Date(now);
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }

    /** Stable pseudo-random number in [0, 1) for a string (FNV-1a). */
    function stableRandom(value) {
        let hash = 0x811c9dc5;
        const input = String(value);
        for (let i = 0; i < input.length; i++) {
            hash ^= input.charCodeAt(i);
            hash = Math.imul(hash, 0x01000193);
        }
        return (hash >>> 0) / 0x100000000;
    }

    function addedMs(item) {
        const value = Number(item?.added);
        if (!Number.isFinite(value) || value <= 0) return 0;
        return value < 1e12 ? value * 1000 : value;
    }

    /**
     * Score for featuring: mostly rating, then how recently it was added,
     * plus a small per-day variation so the selection changes daily but
     * stays the same within a day.
     */
    function featuredScore(entry, now = Date.now()) {
        const item = entry.item;
        const ratingPart = Math.min(rating(item), 10) / 10;
        const added = addedMs(item);
        const ageDays = added ? Math.max(0, (now - added) / DAY_MS) : 365;
        const recencyPart = 1 - Math.min(ageDays, 365) / 365;
        const jitter = stableRandom(`${dayKey(now)}|${itemKey(entry.kind, item)}`);
        return ratingPart * 0.55 + recencyPart * 0.35 + jitter * 0.1;
    }

    function categoryKey(entry) {
        return `${entry.kind}:${entry.item.sourceId}:${entry.item.category_id ?? ''}`;
    }

    /** Plausible, de-duplicated candidates ordered by featuredScore. */
    function rankFeatured(entries, now = Date.now()) {
        const seen = new Set();
        const unique = [];
        for (const entry of entries || []) {
            if (!isPlausibleEntry(entry)) continue;
            const key = itemKey(entry.kind, entry.item);
            if (seen.has(key)) continue;
            seen.add(key);
            unique.push({ entry, key, score: featuredScore(entry, now) });
        }
        unique.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1));
        return unique.map(candidate => candidate.entry);
    }

    /**
     * Walk ranked candidates and keep those whose details qualify, with at
     * most perCategory items from one provider category.
     * load(entry) resolves to the normalized details (or null).
     */
    async function selectFeatured(entries, { load, limit = 6, perCategory = 2, maxLoads = 12, now = Date.now() } = {}) {
        const picked = [];
        const perCategoryCount = new Map();
        let loads = 0;
        for (const entry of rankFeatured(entries, now)) {
            if (picked.length >= limit) break;
            const category = categoryKey(entry);
            if ((perCategoryCount.get(category) || 0) >= perCategory) continue;
            if (loads >= maxLoads) break;
            loads++;
            let meta = null;
            try {
                meta = await load(entry);
            } catch {
                meta = null;
            }
            if (!isFeatureable(entry.kind, meta)) continue;
            perCategoryCount.set(category, (perCategoryCount.get(category) || 0) + 1);
            picked.push({ ...entry, meta });
        }
        return picked;
    }

    /** Top Rated: plausible items by rating, at most perCategory per category. */
    function topRated(entries, { limit = 24, perCategory = 4 } = {}) {
        const seen = new Set();
        const counts = new Map();
        const result = [];
        const sorted = (entries || []).filter(isPlausibleEntry)
            .sort((a, b) => rating(b.item) - rating(a.item) || addedMs(b.item) - addedMs(a.item));
        for (const entry of sorted) {
            const key = itemKey(entry.kind, entry.item);
            const category = categoryKey(entry);
            if (seen.has(key) || (counts.get(category) || 0) >= perCategory) continue;
            seen.add(key);
            counts.set(category, (counts.get(category) || 0) + 1);
            result.push(entry);
            if (result.length >= limit) break;
        }
        return result;
    }

    // --- Browser rendering ------------------------------------------------

    function element(tag, className, content) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (content !== undefined && content !== null) node.textContent = content;
        return node;
    }

    function loadImage(img, value, fallback) {
        if (typeof VodDetails !== 'undefined' && VodDetails?.loadImage) {
            VodDetails.loadImage(img, value, { fallback });
        } else {
            img.src = fallback;
        }
    }

    /**
     * Poster card as a button.
     * options: title, subtitle, image, progress (0-100), className, dataset,
     *          ariaLabel, onSelect, wide (16:9 artwork)
     */
    function posterCard(options = {}) {
        const card = element('button', `media-card ${options.className || ''}`.trim());
        card.type = 'button';
        for (const [key, value] of Object.entries(options.dataset || {})) {
            if (value !== undefined && value !== null) card.dataset[key] = String(value);
        }
        const title = options.title || 'Unknown title';
        card.setAttribute('aria-label', options.ariaLabel || (options.subtitle ? `${title}, ${options.subtitle}` : title));

        const art = element('span', 'card-image media-card-art');
        art.setAttribute('aria-hidden', 'true');
        const img = element('img');
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        loadImage(img, options.image, options.fallbackImage || POSTER_PLACEHOLDER);
        art.appendChild(img);
        if (typeof options.progress === 'number' && Number.isFinite(options.progress)) {
            const track = element('span', 'progress-bar-container');
            const bar = element('span', 'progress-bar');
            bar.style.width = `${Math.max(0, Math.min(100, Math.round(options.progress)))}%`;
            track.appendChild(bar);
            art.appendChild(track);
        }
        const overlay = element('span', 'play-icon-overlay');
        if (typeof Icons !== 'undefined' && Icons?.play) overlay.innerHTML = Icons.play; // static icon
        art.appendChild(overlay);
        card.appendChild(art);

        const info = element('span', 'card-info');
        info.setAttribute('aria-hidden', 'true');
        const titleEl = element('span', 'card-title', title);
        titleEl.title = title;
        info.appendChild(titleEl);
        if (options.subtitle) info.appendChild(element('span', 'card-subtitle', options.subtitle));
        card.appendChild(info);

        if (typeof options.onSelect === 'function') {
            card.addEventListener('click', event => {
                event.preventDefault();
                options.onSelect(event);
            });
        }
        return card;
    }

    /**
     * A titled, horizontally scrolling row with arrow buttons.
     * options: id (section id), listId, title, className, listClassName
     */
    function createRail(options = {}) {
        const section = element('section', `media-rail ${options.className || ''}`.trim());
        if (options.id) section.id = options.id;
        const header = element('div', 'section-header');
        const heading = element(options.headingTag || 'h2', null, options.title || '');
        const headingId = `${options.listId || options.id || 'rail'}-heading`;
        heading.id = headingId;
        header.appendChild(heading);
        section.appendChild(header);
        section.setAttribute('aria-labelledby', headingId);

        const wrapper = element('div', 'scroll-wrapper');
        const left = arrowButton('left');
        const list = element('div', `horizontal-scroll ${options.listClassName || ''}`.trim());
        if (options.listId) list.id = options.listId;
        const right = arrowButton('right');
        wrapper.append(left, list, right);
        section.appendChild(wrapper);
        attachArrows(wrapper);
        return { section, list, heading, update: () => wrapper._updateArrows?.() };
    }

    function arrowButton(direction) {
        const button = element('button', `scroll-arrow scroll-${direction} hidden`);
        button.type = 'button';
        button.setAttribute('aria-label', direction === 'left' ? 'Scroll left' : 'Scroll right');
        button.tabIndex = -1; // cards stay reachable with Tab; arrows are for pointers
        button.innerHTML = direction === 'left'
            ? '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>'
            : '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>';
        return button;
    }

    function attachArrows(wrapper) {
        const list = wrapper.querySelector('.horizontal-scroll');
        const left = wrapper.querySelector('.scroll-left');
        const right = wrapper.querySelector('.scroll-right');
        if (!list || !left || !right || wrapper._updateArrows) return;
        const reduceMotion = () => typeof window !== 'undefined'
            && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        const scroll = sign => list.scrollBy({
            left: sign * Math.max(200, list.clientWidth * SCROLL_FRACTION),
            behavior: reduceMotion() ? 'auto' : 'smooth'
        });
        left.addEventListener('click', () => scroll(-1));
        right.addEventListener('click', () => scroll(1));
        const update = () => {
            const { scrollLeft, scrollWidth, clientWidth } = list;
            left.classList.toggle('hidden', scrollLeft <= 4);
            right.classList.toggle('hidden', scrollLeft + clientWidth >= scrollWidth - 4);
        };
        wrapper._updateArrows = update;
        list.addEventListener('scroll', update, { passive: true });
        if (typeof ResizeObserver === 'function') {
            new ResizeObserver(update).observe(list);
        }
        setTimeout(update, 50);
    }

    /** Put cards in a rail list, each as a list item. */
    function fill(list, cards, emptyText) {
        list.replaceChildren();
        if (!cards.length) {
            if (emptyText) {
                list.appendChild(element('div', 'empty-state hint', emptyText));
            }
        } else {
            for (const card of cards) list.appendChild(card);
        }
        list.closest('.scroll-wrapper')?._updateArrows?.();
    }

    return {
        fromCatalogueRow, itemKey, posterCard, createRail, attachArrows, fill, parseData,
        isPlausibleEntry, isFeatureable, featuredScore, rankFeatured, selectFeatured, topRated, dayKey, stableRandom
    };
}));
