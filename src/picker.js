export function createPlugin(React, ReactDOM, css, dictionaries) {
  const h = React.createElement;
  const NS = 'local-provider-model-picker';
  const SLOT = 'conversation.input.model';
  const EMPTY_STATE = Object.freeze({ current: null, pending: null, groups: [], failures: [], status: 'idle', error: null });
  const glyph = (paths, className, extra = {}) => h('svg', {
    width: 14, height: 14, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5,
    strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, className, ...extra,
  }, ...paths.map((d, index) => h('path', { key: index, d })));
  const closeIcon = () => glyph(['M5 5l10 10M15 5L5 15']);
  const checkIcon = () => glyph(['M4 10l4 4 8-8']);
  const spinner = () => h('span', { className: 'pmc-spinner', 'aria-hidden': true });
  const copy = text => text ?? '';
  const focus = ref => ref.current?.focus({ preventScroll: true });

  function Picker(props) {
    const { controller, locale, t, locked } = props;
    const store = controller.store;
    const subscribe = React.useCallback(fn => store.subscribe(fn), [store]);
    const snapshot = React.useCallback(() => store.getSnapshot() ?? EMPTY_STATE, [store]);
    const state = React.useSyncExternalStore(subscribe, snapshot, snapshot);
    const localeSubscribe = React.useCallback(fn => locale.subscribe(fn), [locale]);
    const localeSnapshot = React.useCallback(() => locale.getSnapshot(), [locale]);
    const language = React.useSyncExternalStore(localeSubscribe, localeSnapshot, localeSnapshot).active;
    const unavailable = props.useSession(session => session.subagent !== null || session.removed);
    const [open, setOpen] = React.useState(false);
    const [activeKey, setActiveKey] = React.useState(null);
    const [error, setError] = React.useState(null);
    const [localBusy, setLocalBusy] = React.useState(false);
    const [position, setPosition] = React.useState(null);
    const [overflowing, setOverflowing] = React.useState(false);
    const [draftIndex, setDraftIndex] = React.useState(null);
    const [suppressRing, setSuppressRing] = React.useState(false);
    const triggerRef = React.useRef(null);
    const panelRef = React.useRef(null);
    const columnsRef = React.useRef(null);
    const optionRefs = React.useRef(new Map());
    const draftRef = React.useRef(null);
    const commitTimer = React.useRef(null);
    const latest = React.useRef(null);
    const alive = React.useRef(false);
    const epoch = React.useRef(0);
    const submitting = React.useRef(false);
    const shouldFocusOption = React.useRef(false);
    const restoreTriggerFocus = React.useRef(false);
    const id = React.useId();
    const busy = localBusy || state.pending !== null;
    const disabled = locked || unavailable || busy;
    const groups = React.useMemo(() => state.groups.map(group => ({
      ...group, name: group.id === 'deepseek-account' ? t('provider.account') : group.name,
    })), [state.groups, language, t]);
    const columns = React.useMemo(() => buildColumns(groups, { poolLabel: t('provider.pool') }), [groups]);
    const choices = React.useMemo(() => flattenColumns(columns), [columns]);
    const currentGroup = groups.find(group => group.id === state.current?.provider);
    const currentModel = currentGroup?.models.find(model => model.id === state.current?.model);
    const currentKey = currentModel ? modelKey(currentGroup.id, currentModel.id) : null;
    const currentChoice = choices.find(choice => choice.key === currentKey);
    const currentProvider = currentChoice?.provider;
    const running = props.useSession(session => session.running);
    const [served, setServed] = React.useState(null);
    const poolKey = currentProvider?.isPool && !unavailable ? currentKey : null;
    const account = poolKey && served?.key === poolKey ? served.label : null;
    React.useEffect(() => {
      if (!poolKey || !props.rpc) { setServed(null); return; }
      let disposed = false, timer;
      const [provider, model] = JSON.parse(poolKey);
      const refresh = async () => {
        let label = null;
        try {
          const result = await props.rpc.call('/api', 'subscriptions-auth.poolAccount', { sessionId: props.sessionId, provider, model });
          if (result?.ok && typeof result.value?.label === 'string') label = result.value.label;
        } catch { /* Older subscription plugins have no account readout. */ }
        if (disposed) return;
        setServed(prev => prev?.key === poolKey && prev.label === label ? prev : { key: poolKey, label });
        if (running) timer = setTimeout(refresh, 3000);
      };
      refresh();
      return () => { disposed = true; clearTimeout(timer); };
    }, [poolKey, props.sessionId, props.rpc, running, open]);
    const highlighted = choices.some(choice => choice.key === activeKey) ? activeKey
      : choices.some(choice => choice.key === currentKey) ? currentKey : choices[0]?.key ?? null;
    const reasoning = currentModel?.reasoning;
    const effectiveEffort = state.current?.reasoningEffort ?? reasoning?.defaultEffort;
    const { positions, index: effortIndex } = React.useMemo(
      () => effortPositions(reasoning, effectiveEffort, t('effort.default')),
      [reasoning, effectiveEffort, language, t]);
    const hasEffort = positions.length > 0;
    const sliderIndex = positions.length ? Math.max(0, Math.min(positions.length - 1, draftIndex ?? effortIndex)) : 0;
    const effortName = positions[effortIndex]?.name;
    const loading = state.status === 'loading' || state.status === 'idle';
    const shownError = error ?? (state.error ? t('error.load', { message: state.error }) : null);
    const providerName = provider => provider.ordinal === null ? provider.name : t('provider.numbered', { name: provider.name, index: provider.ordinal });
    const routeLabel = (provider, selected) => provider.isPool ? [t('provider.pool'), providerName(provider), selected && account].filter(Boolean).join(' · ') : providerName(provider);
    // A single provider is named by its column already; repeat it only when the
    // reseller label says something the maker column does not.
    const headingHidden = (provider, column) => !provider.isPool && column.providers.length === 1
      && provider.name.trim().toLocaleLowerCase() === t(`family.${column.id}`).trim().toLocaleLowerCase();
    const height = desiredPanelHeight(columns, hasEffort, !!shownError || state.failures.length > 0, headingHidden);
    const resolveText = text => {
      if (typeof text === 'string') return text;
      return text?.[language] ?? text?.[language.split('-')[0]] ?? text?.en ?? '';
    };
    const badge = (model, text) => text && model?.badge
      ? h('span', { className: 'pmc-badge', 'data-tone': model.badge.tone, 'aria-hidden': true }, text)
      : null;
    const poolTag = (provider, selected) => provider?.isPool
      ? h('span', { className: 'pmc-badge pmc-pool-tag', 'data-tone': 'info', 'aria-hidden': true, title: selected && account || undefined }, poolTagText(t('provider.pool'), selected ? account : null))
      : null;
    latest.current = { positions, effectiveEffort, currentGroup, currentModel, disabled };

    React.useEffect(() => {
      alive.current = true;
      return () => { alive.current = false; epoch.current += 1; };
    }, []);
    React.useEffect(() => {
      if (unavailable) return;
      controller.load().catch(reason => {
        if (alive.current) setError(t('error.load', { message: reason instanceof Error ? reason.message : String(reason) }));
      });
    }, [controller, unavailable, t]);
    React.useEffect(() => {
      if (!unavailable && !locked) return;
      epoch.current += 1;
      setOpen(false);
    }, [unavailable, locked]);
    React.useEffect(() => {
      // A draft belongs to one opened panel and one model; a newer selection wins.
      draftRef.current = null;
      setDraftIndex(null);
      if (commitTimer.current) { clearTimeout(commitTimer.current); commitTimer.current = null; }
    }, [open, currentKey]);
    React.useEffect(() => () => {
      if (commitTimer.current) clearTimeout(commitTimer.current);
    }, []);

    const close = React.useCallback((restore = false) => {
      epoch.current += 1;
      restoreTriggerFocus.current = restore;
      if (commitTimer.current) { clearTimeout(commitTimer.current); commitTimer.current = null; }
      draftRef.current = null;
      setDraftIndex(null);
      setOpen(false);
    }, []);
    React.useLayoutEffect(() => {
      if (open || busy || !restoreTriggerFocus.current) return;
      restoreTriggerFocus.current = false;
      focus(triggerRef);
    }, [open, busy]);
    const reload = () => {
      setError(null);
      controller.load().catch(reason => {
        if (alive.current) setError(t('error.load', { message: reason instanceof Error ? reason.message : String(reason) }));
      });
    };
    const show = () => {
      if (disabled) return;
      epoch.current += 1;
      setActiveKey(currentKey);
      setPosition(null);
      setSuppressRing(false);
      restoreTriggerFocus.current = false;
      shouldFocusOption.current = true;
      setOpen(true);
      reload();
    };
    const submit = async (selection, closeAfter = true) => {
      if (disabled || submitting.current) return;
      submitting.current = true;
      setLocalBusy(true);
      setError(null);
      const started = epoch.current;
      try {
        const result = await controller.select(selection);
        if (!alive.current || epoch.current !== started) return;
        if (!result?.ok) {
          const failure = result?.error;
          setError(failure?.code === 'session/writer-held' ? t('error.writer') : t('error.action', { message: failure ? `${failure.code}: ${failure.message}` : t('error.noResult') }));
          return;
        }
        if (closeAfter) { setSuppressRing(true); close(true); }
      } catch (reason) {
        if (alive.current && epoch.current === started) setError(t('error.action', { message: reason instanceof Error ? reason.message : String(reason) }));
      } finally {
        submitting.current = false;
        if (alive.current) {
          setLocalBusy(false);
          // A committed or refused effort must show the selection the directory reports, not the draft.
          if (!closeAfter) { draftRef.current = null; setDraftIndex(null); }
        }
      }
    };
    const choose = choice => {
      if (!choice || disabled) return;
      if (choice.key === currentKey) { setSuppressRing(true); close(true); return; }
      void submit(selectionFor(choice.provider.id, choice.model, state.current));
    };
    const setDraft = value => {
      draftRef.current = value;
      setDraftIndex(value);
    };
    const commitEffort = () => {
      if (commitTimer.current) { clearTimeout(commitTimer.current); commitTimer.current = null; }
      const next = draftRef.current;
      draftRef.current = null;
      if (next === null) return;
      const current = latest.current;
      const position = current.positions[next];
      if (!position || !current.currentGroup || !current.currentModel || current.disabled || submitting.current) { setDraftIndex(null); return; }
      if (position.effort === current.effectiveEffort) { setDraftIndex(null); return; }
      void submit({
        provider: current.currentGroup.id,
        model: current.currentModel.id,
        ...(position.effort === undefined ? {} : { reasoningEffort: position.effort }),
      }, false);
    };
    const scheduleEffort = () => {
      if (commitTimer.current) clearTimeout(commitTimer.current);
      commitTimer.current = setTimeout(() => { commitTimer.current = null; commitEffort(); }, 400);
    };
    // Provider headings pin while their group scrolls; the fill appears only when
    // content is actually underneath, matching the shared menu group treatment.
    const syncStuck = React.useCallback(() => {
      for (const body of columnsRef.current?.querySelectorAll('.pmc-column-body') ?? []) {
        for (const group of body.querySelectorAll('.pmc-provider')) {
          const heading = group.querySelector('.pmc-provider-heading');
          // Strictly past the group's top: the first heading is not pinned at rest.
          if (heading) heading.dataset.stuck = body.scrollTop > group.offsetTop ? 'true' : 'false';
        }
      }
    }, []);

    React.useLayoutEffect(() => {
      if (!open) return;
      const measure = event => {
        if (!triggerRef.current || !panelRef.current) return;
        // Scrolling inside the picker never moves its composer anchor.
        if (event?.type === 'scroll' && event.target instanceof Node && panelRef.current.contains(event.target)) return;
        const viewport = window.visualViewport;
        const next = panelGeometry(triggerRef.current.getBoundingClientRect(), {
          left: viewport?.offsetLeft ?? 0, top: viewport?.offsetTop ?? 0,
          width: viewport?.width ?? window.innerWidth, height: viewport?.height ?? window.innerHeight,
        }, columns.length, height);
        setPosition(previous => previous && Object.keys(next).every(key => previous[key] === next[key]) ? previous : next);
        const scroll = columnsRef.current;
        setOverflowing(!!scroll && scroll.scrollWidth > scroll.clientWidth + 1);
        syncStuck();
      };
      measure();
      const bodies = [...columnsRef.current?.querySelectorAll('.pmc-column-body') ?? []];
      for (const body of bodies) body.addEventListener('scroll', syncStuck, { passive: true });
      window.addEventListener('resize', measure);
      window.addEventListener('scroll', measure, true);
      window.visualViewport?.addEventListener('resize', measure);
      window.visualViewport?.addEventListener('scroll', measure);
      const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
      observer?.observe(triggerRef.current);
      observer?.observe(panelRef.current);
      return () => {
        for (const body of bodies) body.removeEventListener('scroll', syncStuck);
        window.removeEventListener('resize', measure);
        window.removeEventListener('scroll', measure, true);
        window.visualViewport?.removeEventListener('resize', measure);
        window.visualViewport?.removeEventListener('scroll', measure);
        observer?.disconnect();
      };
    }, [open, columns.length, height, syncStuck]);
    React.useLayoutEffect(() => {
      if (open) syncStuck();
    });
    React.useLayoutEffect(() => {
      if (!open || !position || !shouldFocusOption.current) return;
      shouldFocusOption.current = false;
      if (window.matchMedia('(pointer: coarse)').matches || !highlighted) focus(triggerRef);
      else optionRefs.current.get(highlighted)?.focus({ preventScroll: true });
    }, [open, position, highlighted]);
    React.useEffect(() => {
      if (!open) return;
      const outside = event => {
        if (triggerRef.current?.contains(event.target) || panelRef.current?.contains(event.target)) return;
        close(false);
      };
      const escape = event => {
        if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        close(true);
      };
      document.addEventListener('pointerdown', outside);
      document.addEventListener('keydown', escape);
      return () => {
        document.removeEventListener('pointerdown', outside);
        document.removeEventListener('keydown', escape);
      };
    }, [open, close]);
    React.useLayoutEffect(() => {
      if (open && position && highlighted) optionRefs.current.get(highlighted)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, [open, position?.width, highlighted]);

    const onPanelKeyDown = event => {
      if (event.nativeEvent.isComposing) return;
      const inOption = event.target?.dataset?.pmcOption !== undefined;
      const inTrigger = event.target === triggerRef.current;
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp' || inOption && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) && (inOption || inTrigger)) {
        event.preventDefault();
        if (disabled) return;
        const next = moveHighlight(choices, highlighted, event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0, event.key === 'ArrowUp' ? -1 : 1);
        setActiveKey(next);
        if (!inTrigger && next) optionRefs.current.get(next)?.focus({ preventScroll: true });
      } else if ((event.key === 'Home' || event.key === 'End') && inOption) {
        event.preventDefault();
        const local = choices.filter(choice => choice.columnIndex === choices.find(item => item.key === highlighted)?.columnIndex);
        const next = (event.key === 'Home' ? local[0] : local.at(-1))?.key;
        if (next) { setActiveKey(next); optionRefs.current.get(next)?.focus({ preventScroll: true }); }
      } else if (event.key === 'Tab') {
        const stops = [triggerRef.current, ...panelRef.current.querySelectorAll('button,input,[tabindex="0"]')].filter(node => node && !node.disabled && node.tabIndex >= 0);
        const index = stops.indexOf(document.activeElement);
        if (event.shiftKey && index <= 0) {
          event.preventDefault(); close(true);
        } else if (!event.shiftKey && index === stops.length - 1) {
          event.preventDefault(); close(true);
        }
      }
    };
    if (unavailable) return null;
    const label = currentModel?.name || t('trigger.select');
    // Use the option's model name without the account/pool prefix when space is tight.
    const compactLabel = currentChoice?.model.name || label;
    const source = currentProvider ? routeLabel(currentProvider, true) : currentGroup?.name;
    const currentBadge = resolveText(currentModel?.badge?.text);
    const aria = currentModel ? t('trigger.aria', { model: label, provider: source }) : t('trigger.select');
    const errors = [
      shownError ? h('div', { key: 'error', className: 'pmc-error', role: 'alert' }, shownError) : null,
      state.failures.length ? h('div', { key: 'failures', className: 'pmc-error pmc-warning', role: 'status' },
        ...state.failures.map(failure => h('div', { key: failure.id }, t('error.provider', { name: failure.name, message: failure.message })))) : null,
    ].filter(Boolean);
    const effortValue = positions[sliderIndex]?.name ?? t('effort.default');
    const panel = open ? h('section', {
      id: `${id}-panel`, ref: panelRef, className: 'pmc-panel', role: 'dialog', 'aria-label': t('panel.title'),
      'aria-busy': busy, onKeyDown: onPanelKeyDown,
      style: position ? { ...position, visibility: 'visible' } : { left: 0, top: 0, width: 288, height, visibility: 'hidden' },
    },
      h('div', { className: 'pmc-header' },
        h('div', { className: 'pmc-heading' },
          h('span', { className: 'pmc-title' }, t('panel.title')),
          h('span', { className: 'pmc-meta', role: 'status', 'aria-live': 'polite' },
            busy || loading ? spinner() : null,
            busy ? t('status.selecting') : loading ? t('status.loading') : t('status.results', { models: choices.length, sources: countSources(choices) }),
          ),
        ),
        h('button', { type: 'button', className: 'pmc-icon-button', title: t('action.reload'), 'aria-label': t('action.reload'), disabled: busy || loading, onClick: reload }, glyph(['M16 8a6 6 0 1 0 0 5M16 4v4h-4'])),
        h('button', { type: 'button', className: 'pmc-icon-button', title: t('action.close'), 'aria-label': t('action.close'), onClick: () => close(true) }, closeIcon()),
      ),
      ...errors,
      choices.length ? h('div', { className: 'pmc-columns', ref: columnsRef, id: `${id}-columns`, role: 'radiogroup', 'aria-label': t('panel.columns'), tabIndex: -1 },
        ...columns.map((column, columnIndex) => {
          const familyLabel = t(`family.${column.id}`);
          return h('section', { className: 'pmc-column', key: column.id, 'aria-labelledby': `${id}-column-${columnIndex}` },
            h('header', { className: 'pmc-column-header' },
              h('span', { id: `${id}-column-${columnIndex}`, className: 'pmc-column-title' }, familyLabel),
              h('span', { className: 'pmc-count', 'aria-hidden': true }, column.providers.reduce((sum, provider) => sum + provider.models.length, 0)),
            ),
            h('div', { className: 'pmc-column-body', tabIndex: -1 }, ...column.providers.map((provider, providerIndex) => {
              const redundant = headingHidden(provider, column);
              return h('div', {
                key: provider.key ?? provider.id, className: 'pmc-provider', role: 'group',
                ...(redundant
                  ? { 'aria-label': providerName(provider) }
                  : { 'aria-labelledby': `${id}-provider-${columnIndex}-${providerIndex}` }),
              },
                redundant ? null : h('div', { className: 'pmc-provider-heading', id: `${id}-provider-${columnIndex}-${providerIndex}`, title: providerName(provider) },
                  h('span', { className: 'pmc-provider-name' }, providerName(provider)),
                ),
                ...provider.models.map(model => {
                  const key = modelKey(provider.id, model.id);
                  const selected = key === currentKey;
                  const pending = state.pending?.provider === provider.id && state.pending?.model === model.id;
                  const source = routeLabel(provider, selected);
                  const tag = resolveText(model.badge?.text);
                  return h('button', {
                    type: 'button', role: 'radio', 'aria-checked': selected, className: 'pmc-model', key,
                    'data-pmc-option': key, 'data-highlighted': key === highlighted, disabled,
                    'aria-label': [t('option.aria', { model: model.name, provider: source }), tag].filter(Boolean).join(' · '),
                    title: [model.name, source, tag, model.description].filter(Boolean).join('\n'),
                    tabIndex: key === highlighted ? 0 : -1,
                    ref: node => { if (node) optionRefs.current.set(key, node); else optionRefs.current.delete(key); },
                    onFocus: () => setActiveKey(key),
                    onClick: () => choose({ key, provider, model, columnIndex }),
                  },
                    h('span', { className: 'pmc-model-name' }, model.name),
                    poolTag(provider, selected),
                    badge(model, tag),
                    h('span', { className: 'pmc-check' }, pending ? spinner() : selected ? checkIcon() : null),
                  );
                }),
              );
            })),
          );
        }),
      ) : h('div', { className: 'pmc-empty', role: 'status' }, loading ? t('status.loading') : t('status.empty')),
      hasEffort ? h('div', { className: 'pmc-effort' },
        h('div', { className: 'pmc-effort-head' },
          h('label', { htmlFor: `${id}-effort`, className: 'pmc-effort-label' }, t('effort.label')),
          h('span', { className: 'pmc-effort-value' }, effortValue),
        ),
        h('div', {
          className: 'pmc-track', 'data-disabled': disabled ? 'true' : 'false',
          style: { '--pmc-progress': `${effortPercent(sliderIndex, positions.length)}%` },
        },
          h('span', { className: 'pmc-rail', 'aria-hidden': true }),
          h('span', { className: 'pmc-fill', 'aria-hidden': true }),
          ...positions.map((position, index) => h('span', {
            key: index, className: 'pmc-dot', 'aria-hidden': true,
            'data-filled': index <= sliderIndex ? 'true' : 'false',
            'data-active': index === sliderIndex ? 'true' : 'false',
            style: { '--pmc-position': `${effortPercent(index, positions.length)}%` },
          })),
          h('span', { className: 'pmc-thumb', 'aria-hidden': true, style: { '--pmc-position': `${effortPercent(sliderIndex, positions.length)}%` } }),
          h('input', {
            id: `${id}-effort`, className: 'pmc-range', type: 'range', min: 0, max: Math.max(0, positions.length - 1), step: 1,
            value: sliderIndex, disabled,
            'aria-label': t('effort.label'), 'aria-valuetext': positions[sliderIndex]?.name ?? t('effort.default'),
            title: positions[sliderIndex]?.description ? copy(positions[sliderIndex].description) : undefined,
            onInput: event => { setDraft(Number(event.currentTarget.value)); scheduleEffort(); },
            onPointerUp: commitEffort,
            onKeyUp: commitEffort,
            onBlur: commitEffort,
          }),
        ),
      ) : null,
      overflowing ? h('div', { className: 'pmc-hint' }, t('status.scroll')) : null,
    ) : null;
    return h('div', { className: 'pmc-root' },
      h('style', null, css),
      h('button', {
        ref: triggerRef, type: 'button', className: 'pmc-trigger', disabled: locked || busy,
        'data-selection-focus': suppressRing ? 'true' : undefined,
        title: [label, source, currentBadge, effortName].filter(Boolean).join(' · '),
        'aria-label': [aria, currentBadge, effortName].filter(Boolean).join(' · '), 'aria-haspopup': 'dialog', 'aria-expanded': open,
        'aria-controls': open ? `${id}-panel` : undefined,
        onBlur: () => setSuppressRing(false),
        onClick: () => open ? close(true) : show(),
        onKeyDown: event => {
          if (event.nativeEvent.isComposing) return;
          if (open) { onPanelKeyDown(event); return; }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); show(); }
        },
      },
        poolTag(currentProvider, true),
        badge(currentModel, currentBadge),
        h('span', { className: 'pmc-trigger-text pmc-trigger-text-full' }, label),
        h('span', { className: 'pmc-trigger-text pmc-trigger-text-compact' }, compactLabel),
        effortName ? h('span', { className: 'pmc-trigger-effort' }, effortName) : null,
        busy ? spinner() : glyph(['M6 8l4 4 4-4'], 'pmc-chevron', { 'data-open': open }),
      ),
      panel ? ReactDOM.createPortal(panel, document.body) : null,
    );
  }

  return {
    inject: ['slots', 'locale'],
    apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, dictionaries));
      const t = ctx.locale.bind(NS);
      // The shipped selector publishes its directory in a child activation.
      // Follow that service lifetime rather than making our entry wait on it.
      ctx.inject(['slots', 'modelDirectories'], scope => {
        const directories = scope.get('modelDirectories');
        if (!directories || typeof directories.directoryFor !== 'function') return;
        // Smaller priorities win; keep the shipped selector registered as fallback.
        scope.slots.inject(SLOT, () => scope.slots.register({
          name: SLOT, priority: -1000, locale: NS,
          inject: sessionId => ({ controller: directories.directoryFor(sessionId), locale: scope.locale, rpc: scope.get('connection')?.rpc }),
        }, props => h(Picker, { ...props, key: props.sessionId, t })));
      });
    },
  };
}
