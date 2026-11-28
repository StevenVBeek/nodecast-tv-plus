/**
 * Media rails
 *
 * Horizontal rows of poster cards used on Home and below the details view.
 * Provider values are written with textContent and attributes only, and
 * images go through VodDetails.imageSrc (validated http(s), proxied).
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
            year: row.year || data.year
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

    // --- Browser rendering ------------------------------------------------

    function element(tag, className, content) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (content !== undefined && content !== null) node.textContent = content;
        return node;
    }

    function imageSrc(value) {
        if (typeof VodDetails !== 'undefined' && VodDetails?.imageSrc) return VodDetails.imageSrc(value);
        return '';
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
        const fallback = options.fallbackImage || POSTER_PLACEHOLDER;
        img.addEventListener('error', () => {
            if (!img.src.endsWith(fallback)) img.src = fallback;
        });
        img.src = imageSrc(options.image) || fallback;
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

    return { fromCatalogueRow, itemKey, posterCard, createRail, attachArrows, fill, parseData };
}));
