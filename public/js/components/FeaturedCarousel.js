/**
 * Featured carousel for Home.
 *
 * One slide is visible at a time. Slides advance automatically only when
 * the viewer has not asked for reduced motion, and pause while the pointer
 * or keyboard focus is inside the carousel or the Pause button is used.
 * Provider text is written with textContent only.
 */
class FeaturedCarousel {
    /**
     * @param {Object} options
     *   slides   [{ key, kind, meta, item }] with meta from VodDetails.normalize
     *   onPlay   (slide) => void
     *   onInfo   (slide) => void
     *   enrich   optional async (slide) => meta, called when a slide is shown
     *   interval auto-advance interval in ms (default 8000)
     */
    constructor(options = {}) {
        this.slides = (options.slides || []).filter(Boolean);
        this.onPlay = options.onPlay || (() => {});
        this.onInfo = options.onInfo || (() => {});
        this.enrich = options.enrich || null;
        this.interval = options.interval || 8000;
        this.index = 0;
        this.timer = null;
        this.hovered = false;
        this.focused = false;
        this.userPaused = false;
        this.destroyed = false;
        this.enriched = new Set();
        this.reducedMotion = typeof window !== 'undefined'
            && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
        this.root = this.build();
    }

    element(tag, className, content) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (content !== undefined && content !== null) node.textContent = content;
        return node;
    }

    icon(name) {
        const span = this.element('span', 'vod-btn-icon');
        span.setAttribute('aria-hidden', 'true');
        if (typeof Icons !== 'undefined' && Icons?.[name]) span.innerHTML = Icons[name]; // static icon
        return span;
    }

    build() {
        const root = this.element('section', 'home-hero');
        root.setAttribute('aria-roledescription', 'carousel');
        root.setAttribute('aria-label', 'Featured');

        this.track = this.element('div', 'home-hero-slides');
        this.track.setAttribute('aria-live', 'off');
        this.slideEls = this.slides.map((slide, index) => this.buildSlide(slide, index));
        this.track.append(...this.slideEls);
        root.appendChild(this.track);

        if (this.slides.length > 1) {
            const controls = this.element('div', 'home-hero-controls');
            this.prevBtn = this.controlButton('home-hero-prev', 'Previous slide', '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>');
            this.nextBtn = this.controlButton('home-hero-next', 'Next slide', '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>');
            this.prevBtn.addEventListener('click', () => this.go(this.index - 1, { user: true }));
            this.nextBtn.addEventListener('click', () => this.go(this.index + 1, { user: true }));

            this.dots = this.element('div', 'home-hero-dots');
            this.dots.setAttribute('role', 'group');
            this.dots.setAttribute('aria-label', 'Choose slide');
            this.dotEls = this.slides.map((slide, index) => {
                const dot = this.element('button', 'home-hero-dot');
                dot.type = 'button';
                dot.setAttribute('aria-label', `Show slide ${index + 1}: ${slide.meta.title}`);
                dot.addEventListener('click', () => this.go(index, { user: true }));
                return dot;
            });
            this.dots.append(...this.dotEls);

            this.pauseBtn = this.controlButton('home-hero-pause', 'Pause slideshow', '');
            this.pauseBtn.addEventListener('click', () => {
                this.userPaused = !this.userPaused;
                this.updatePauseButton();
                this.schedule();
            });
            if (this.reducedMotion) this.pauseBtn.classList.add('hidden');

            controls.append(this.prevBtn, this.dots, this.nextBtn, this.pauseBtn);
            root.appendChild(controls);

            root.addEventListener('keydown', event => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                if (event.target.closest?.('input, textarea, select')) return;
                event.preventDefault();
                event.stopPropagation();
                // On a dot, move relative to that dot; elsewhere, to the visible slide.
                const dotIndex = this.dotEls.indexOf(event.target);
                const base = dotIndex >= 0 ? dotIndex : this.index;
                this.go(base + (event.key === 'ArrowRight' ? 1 : -1), { user: true, focusDot: dotIndex >= 0 });
            });
        }

        // Keep activation keys away from global player shortcuts on document.
        root.addEventListener('keydown', event => {
            if ((event.key === ' ' || event.key === 'Enter') && event.target.closest?.('button, a')) {
                event.stopPropagation();
            }
        });
        root.addEventListener('mouseenter', () => { this.hovered = true; this.schedule(); });
        root.addEventListener('mouseleave', () => { this.hovered = false; this.schedule(); });
        root.addEventListener('focusin', () => { this.focused = true; this.schedule(); });
        root.addEventListener('focusout', event => {
            if (!root.contains(event.relatedTarget)) {
                this.focused = false;
                this.schedule();
            }
        });

        this.show(0);
        this.updatePauseButton();
        return root;
    }

    controlButton(className, label, svg) {
        const button = this.element('button', `home-hero-control ${className}`);
        button.type = 'button';
        button.setAttribute('aria-label', label);
        if (svg) button.innerHTML = svg; // static icon
        button.querySelector('svg')?.setAttribute('aria-hidden', 'true');
        return button;
    }

    updatePauseButton() {
        if (!this.pauseBtn) return;
        const paused = this.userPaused;
        this.pauseBtn.setAttribute('aria-label', paused ? 'Play slideshow' : 'Pause slideshow');
        this.pauseBtn.setAttribute('aria-pressed', paused ? 'true' : 'false');
        this.pauseBtn.innerHTML = paused
            ? '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>'
            : '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>';
    }

    buildSlide(slide, index) {
        const el = this.element('div', 'home-hero-slide');
        el.setAttribute('role', 'group');
        el.setAttribute('aria-roledescription', 'slide');
        el.setAttribute('aria-label', `${index + 1} of ${this.slides.length}: ${slide.meta.title}`);
        el.dataset.kind = slide.kind;
        el.dataset.key = slide.key;
        this.fillSlide(el, slide);
        return el;
    }

    fillSlide(el, slide) {
        const meta = slide.meta;
        el.replaceChildren();

        const media = this.element('div', 'home-hero-media');
        media.setAttribute('aria-hidden', 'true');
        const art = meta.backdrop || meta.poster;
        if (art) {
            const img = this.element('img', meta.backdrop ? 'home-hero-art' : 'home-hero-art is-poster-art');
            img.alt = '';
            img.decoding = 'async';
            // Only the visible and next slides load their artwork.
            img.dataset.lazyArt = 'pending';
            img._art = art;
            media.appendChild(img);
        }
        media.appendChild(this.element('div', 'home-hero-scrim'));
        el.appendChild(media);

        const body = this.element('div', 'home-hero-body');
        body.appendChild(this.element('p', 'home-hero-kicker', slide.kind === 'series' ? 'Series' : 'Movie'));
        body.appendChild(this.element('h2', 'home-hero-title', meta.title));

        if (meta.genres.length) {
            const chips = this.element('ul', 'home-hero-genres');
            chips.setAttribute('aria-label', 'Genres');
            meta.genres.slice(0, 3).forEach(genre => chips.appendChild(this.element('li', 'vod-genre-chip', genre)));
            body.appendChild(chips);
        }

        const facts = VodDetails.facts(meta);
        if (facts.length) {
            const list = this.element('ul', 'vod-details-facts home-hero-facts');
            list.setAttribute('aria-label', 'Details');
            for (const fact of facts) {
                const item = this.element('li', `vod-fact vod-fact-${fact.id}`);
                if (fact.id === 'rating') {
                    item.classList.add('vod-rating-badge');
                    item.appendChild(this.icon('star'));
                }
                const label = this.element('span', null, fact.text);
                if (fact.label) {
                    label.setAttribute('aria-hidden', 'true');
                    item.appendChild(this.element('span', 'sr-only', fact.label));
                }
                item.appendChild(label);
                list.appendChild(item);
            }
            body.appendChild(list);
        }
        if (meta.plot) body.appendChild(this.element('p', 'home-hero-plot', meta.plot));

        const actions = this.element('div', 'home-hero-actions');
        const play = this.element('button', 'btn btn-primary home-hero-play');
        play.type = 'button';
        play.append(this.icon('play'), this.element('span', null, 'Play'));
        play.setAttribute('aria-label', `Play ${meta.title}`);
        play.addEventListener('click', () => this.onPlay(slide));
        const info = this.element('button', 'btn home-hero-info');
        info.type = 'button';
        info.appendChild(this.element('span', null, 'More info'));
        info.setAttribute('aria-label', `More info about ${meta.title}`);
        info.addEventListener('click', () => this.onInfo(slide));
        actions.append(play, info);
        body.appendChild(actions);
        el.appendChild(body);
    }

    loadArt(index) {
        const el = this.slideEls[index];
        const img = el?.querySelector('img[data-lazy-art="pending"]');
        if (!img) return;
        img.dataset.lazyArt = 'loaded';
        VodDetails.loadImage(img, img._art, { onFail: () => img.remove() });
    }

    async enrichSlide(index) {
        const slide = this.slides[index];
        if (!this.enrich || !slide || this.enriched.has(slide.key)) return;
        this.enriched.add(slide.key);
        try {
            const meta = await this.enrich(slide);
            if (!meta || this.destroyed) return;
            slide.meta = meta;
            const el = this.slideEls[index];
            const active = el.contains(document.activeElement) ? document.activeElement : null;
            const focusTarget = active?.classList.contains('home-hero-info') ? '.home-hero-info' : '.home-hero-play';
            this.fillSlide(el, slide);
            if (index === this.index || index === (this.index + 1) % this.slides.length) this.loadArt(index);
            if (active) el.querySelector(focusTarget)?.focus({ preventScroll: true });
        } catch (err) {
            console.warn('[Home] Featured details unavailable:', err.message);
        }
    }

    show(index) {
        const count = this.slides.length;
        if (!count) return;
        this.index = ((index % count) + count) % count;
        this.slideEls.forEach((el, i) => {
            const active = i === this.index;
            el.classList.toggle('is-active', active);
            el.setAttribute('aria-hidden', active ? 'false' : 'true');
            if (active) el.removeAttribute('inert');
            else el.setAttribute('inert', '');
        });
        this.dotEls?.forEach((dot, i) => {
            const active = i === this.index;
            dot.classList.toggle('active', active);
            if (active) dot.setAttribute('aria-current', 'true');
            else dot.removeAttribute('aria-current');
        });
        this.loadArt(this.index);
        if (count > 1) this.loadArt((this.index + 1) % count);
        this.enrichSlide(this.index);
    }

    go(index, { user = false, focusDot = false } = {}) {
        this.show(index);
        if (user) this.track.setAttribute('aria-live', 'polite');
        if (focusDot) this.dotEls?.[this.index]?.focus();
        this.schedule();
    }

    canAutoAdvance() {
        return this.slides.length > 1 && !this.reducedMotion && !this.userPaused
            && !this.hovered && !this.focused && !this.destroyed && this.root?.isConnected;
    }

    schedule() {
        clearTimeout(this.timer);
        this.timer = null;
        if (!this.canAutoAdvance()) return;
        this.track.setAttribute('aria-live', 'off');
        this.timer = setTimeout(() => this.go(this.index + 1), this.interval);
    }

    start() {
        this.schedule();
    }

    destroy() {
        this.destroyed = true;
        clearTimeout(this.timer);
        this.timer = null;
    }
}

window.FeaturedCarousel = FeaturedCarousel;
