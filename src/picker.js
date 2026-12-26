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
  const checkIcon = () => glyph(['M4 10l4 4 8-8'], 'pmc-tick', { strokeWidth: 2 });
  const layersIcon = () => glyph(['M2 6l8-4 8 4-8 4z', 'M2 10l8 4 8-4', 'M2 14l8 4 8-4']);
  const effortIcon = () => glyph(['M3 15a8 8 0 1 1 14 0', 'M10 12l4-5', 'M4 15h12']);
  const boardIcon = () => glyph(['M4 3h12a1.5 1.5 0 0 1 1.5 1.5v11A1.5 1.5 0 0 1 16 17H4a1.5 1.5 0 0 1-1.5-1.5v-11A1.5 1.5 0 0 1 4 3Z', 'M6.5 6.5v6m3.5-6v3.5m3.5-3.5v5']);
  const spinner = () => h('span', { className: 'pmc-spinner', 'aria-hidden': true });
  const focus = ref => ref.current?.focus({ preventScroll: true });

  // Both the model columns and the narrow maker strip are native scrollports.
  // Only handle mouse drags here; touch keeps browser panning and inertia.
  function useHorizontalScroll(ref, enabled) {
    React.useLayoutEffect(() => {
      const node = ref.current;
      if (!enabled || !node) return;
      let start = null;
      let dragged = false;
      const wheel = event => {
        if (event.defaultPrevented || !event.cancelable || node.scrollWidth <= node.clientWidth) return;
        const body = event.target.closest('.pmc-column-body');
        const dx = horizontalWheelDelta(event, node.clientWidth, body && body.scrollHeight > body.clientHeight);
        if (!dx) return;
        event.preventDefault();
        node.scrollLeft += dx;
      };
      const down = event => {
        dragged = false;
        start = null;
        if (event.pointerType !== 'mouse' || event.button !== 0 || node.scrollWidth <= node.clientWidth) return;
        // Leave native scrollbars to the browser.
        if (event.clientY >= node.getBoundingClientRect().top + node.clientHeight) return;
        const body = event.target.closest('.pmc-column-body');
        if (body && event.clientX >= body.getBoundingClientRect().left + body.clientWidth) return;
        start = { id: event.pointerId, x: event.clientX, y: event.clientY, left: node.scrollLeft };
      };
      const end = event => {
        if (start?.id !== event.pointerId) return;
        start = null;
        delete node.dataset.dragging;
      };
      const move = event => {
        if (start?.id !== event.pointerId) return;
        if (!(event.buttons & 1)) return end(event);
        const dx = event.clientX - start.x;
        if (!dragged) {
          const axis = dragAxis(dx, event.clientY - start.y);
          if (!axis) return;
          dragged = true;
          if (axis === 'y') return end(event);
          node.setPointerCapture(event.pointerId);
          node.dataset.dragging = 'true';
        }
        node.scrollLeft = start.left - dx;
      };
      const click = event => {
        if (!dragged || event.detail === 0) return;
        dragged = false;
        event.preventDefault();
        event.stopPropagation();
      };
      // React's delegated wheel listener is passive. Cancel only the gestures
      // consumed by this scrollport, never wheel events on the rest of DSH.
      node.addEventListener('wheel', wheel, { passive: false });
      node.addEventListener('pointerdown', down);
      node.addEventListener('pointermove', move);
      node.addEventListener('pointerup', end);
      node.addEventListener('pointercancel', end);
      node.addEventListener('lostpointercapture', end);
      node.addEventListener('click', click, true);
      return () => {
        node.removeEventListener('wheel', wheel);
        node.removeEventListener('pointerdown', down);
        node.removeEventListener('pointermove', move);
        node.removeEventListener('pointerup', end);
        node.removeEventListener('pointercancel', end);
        node.removeEventListener('lostpointercapture', end);
        node.removeEventListener('click', click, true);
        if (start && node.hasPointerCapture(start.id)) node.releasePointerCapture(start.id);
        delete node.dataset.dragging;
      };
    }, [ref, enabled]);
  }

  // Keep the native range for dragging, keyboard input and accessibility. A
  // thumb one cell wide puts the native stops at the centers of the labels.
  function EffortControl({ positions, index, disabled, id, t, setDraft, commit, schedule }) {
    const track = React.useRef(null);
    const dragging = React.useRef(false);
    const [width, setWidth] = React.useState(0);
    React.useLayoutEffect(() => {
      const node = track.current;
      const measure = () => setWidth(node.clientWidth);
      measure();
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(measure);
      observer.observe(node);
      return () => observer.disconnect();
    }, []);
    const count = positions.length;
    const value = positions[index];
    const segmented = count > 1 && effortFits(positions, width - 6);
    const progress = `${effortPercent(index, count)}%`;
    return h('div', { className: 'pmc-effort' },
      h('span', { id: `${id}-effort-label`, className: 'pmc-setting-label' }, effortIcon(), t('effort.label')),
      h('div', { ref: track, className: 'pmc-effort-control', 'data-disabled': disabled },
        count === 1 ? h('span', { className: 'pmc-value', title: value.description }, value.name) : h('div', {
          className: segmented ? 'pmc-segments' : 'pmc-track',
          style: { '--pmc-count': count, '--pmc-index': index, '--pmc-progress': progress },
        },
          segmented ? positions.map((position, i) => h('span', {
            key: position.effort ?? '', className: 'pmc-step', 'aria-hidden': true, 'data-active': i === index,
          }, position.name)) : h('span', { className: 'pmc-rail', 'aria-hidden': true },
            ...positions.map((position, i) => h('span', {
              key: position.effort ?? '', className: 'pmc-dot', 'data-filled': i <= index,
              style: { left: `${effortPercent(i, count)}%` },
            })),
            h('span', { className: 'pmc-thumb' }),
          ),
          h('input', {
            id: `${id}-effort`, className: 'pmc-range', type: 'range', min: 0, max: count - 1, step: 1,
            value: index, disabled, 'aria-labelledby': `${id}-effort-label`, 'aria-valuetext': value.name,
            style: { '--pmc-hit': segmented ? `${(width - 6) / count}px` : '16px' },
            title: value.description || value.name,
            onPointerDown: () => { dragging.current = true; },
            onInput: event => {
              setDraft(Number(event.currentTarget.value));
              // Assistive input may have no keyup. Never time out a slow drag.
              if (!dragging.current) schedule();
            },
            onPointerCancel: () => { dragging.current = false; setDraft(null); },
            onPointerUp: () => { dragging.current = false; commit(); },
            onBlur: () => { dragging.current = false; commit(); },
            onKeyUp: commit,
          }),
        ),
        !segmented && count > 1 ? h('span', { className: 'pmc-value', 'aria-hidden': true, title: value.name }, value.name) : null,
      ),
    );
  }

  function Picker(props) {
    const { controller, locale, t, locked, effortMemory } = props;
    const store = controller.store;
    const subscribe = React.useCallback(fn => store.subscribe(fn), [store]);
    const snapshot = React.useCallback(() => store.getSnapshot() ?? EMPTY_STATE, [store]);
    const state = React.useSyncExternalStore(subscribe, snapshot, snapshot);
    const localeSubscribe = React.useCallback(fn => locale.subscribe(fn), [locale]);
    const localeSnapshot = React.useCallback(() => locale.getSnapshot(), [locale]);
    const language = React.useSyncExternalStore(localeSubscribe, localeSnapshot, localeSnapshot).active;
    const unavailable = props.useSession(session => session.subagent !== null || session.removed);
    const listedChild = props.useSessions?.(sessions => sessions.byId?.[props.sessionId]?.origin === 'subagent');
    const teamEnabled = props.useProjection?.('agentTeam', team => team?.enabled);
    const lastUsed = props.useProjection?.('modelSelection', selection => selection?.lastUsed);
    const teamAccess = props.useAccess?.('agentTeams/setEnabled');
    const hasBoard = !unavailable && !listedChild && teamAccess !== false && !!props.setTeamEnabled && typeof teamEnabled === 'boolean';
    const teamAction = teamToggleAction(teamEnabled, lastUsed);
    const [open, setOpen] = React.useState(false);
    const [confirming, setConfirming] = React.useState(false);
    const [teamSaving, setTeamSaving] = React.useState(false);
    const [teamFailure, setTeamFailure] = React.useState(null);
    const [activeKey, setActiveKey] = React.useState(null);
    const [error, setError] = React.useState(null);
    const [localBusy, setLocalBusy] = React.useState(false);
    const [position, setPosition] = React.useState(null);
    const [page, setPage] = React.useState({ first: 0, previous: -1, next: 1 });
    const [draftIndex, setDraftIndex] = React.useState(null);
    const [suppressRing, setSuppressRing] = React.useState(false);
    const triggerRef = React.useRef(null);
    const teamSwitch = React.useRef(null);
    const panelRef = React.useRef(null);
    const columnsRef = React.useRef(null);
    const makersRef = React.useRef(null);
    const optionRefs = React.useRef(new Map());
    const draftRef = React.useRef(null);
    const commitTimer = React.useRef(null);
    const latest = React.useRef(null);
    const alive = React.useRef(false);
    const epoch = React.useRef(0);
    const submitting = React.useRef(false);
    const shouldFocusOption = React.useRef(false);
    const restoreTriggerFocus = React.useRef(false);
    const pendingFocus = React.useRef(null);
    const id = React.useId();
    const busy = localBusy || teamSaving || state.pending !== null;
    const disabled = locked || unavailable || busy;
    const groups = React.useMemo(() => state.groups.map(group => ({
      ...group, name: group.id === 'deepseek-account' ? t('provider.account') : group.name,
    })), [state.groups, language, t]);
    const columns = React.useMemo(() => buildColumns(groups, { poolLabel: t('provider.pool') }), [groups]);
    const choices = React.useMemo(() => flattenColumns(columns), [columns]);
    const visible = visibleColumns(position?.width ?? 0, columns.length);
    const overflow = columns.length > visible;
    const makerStrip = overflow && visible === 1;
    const first = Math.max(0, Math.min(page.first, columns.length - visible));
    useHorizontalScroll(columnsRef, open && overflow);
    useHorizontalScroll(makersRef, open && makerStrip);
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
    const active = choices.find(choice => choice.key === activeKey) ?? currentChoice ?? choices[0];
    const highlighted = active?.key;
    const tabKey = active && active.columnIndex >= first && active.columnIndex < first + visible
      ? highlighted : choices.find(choice => choice.columnIndex === first)?.key;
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
    const providerName = provider => {
      const name = providerTitle(provider, t('provider.pool'));
      return provider.ordinal === null ? name : t('provider.numbered', { name, index: provider.ordinal });
    };
    const routeLabel = (provider, selected) => provider.isPool ? [t('provider.pool'), providerName(provider), selected && account].filter(Boolean).join(' · ') : providerName(provider);
    // A single provider is named by its column already; repeat it only when the
    // reseller label says something the maker column does not.
    const headingHidden = (provider, column) => !provider.isPool && column.providers.length === 1
      && provider.name.trim().toLocaleLowerCase() === t(`family.${column.id}`).trim().toLocaleLowerCase();
    const coarse = props.useMediaQuery('(pointer: coarse)');
    const height = desiredPanelHeight(columns, hasEffort, !!shownError || state.failures.length > 0 || !!teamFailure,
      headingHidden, hasBoard, (position?.width ?? 0) < 600, coarse);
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
    React.useEffect(() => {
      if (!open || !hasBoard || teamAction !== 'confirm') setConfirming(false);
    }, [open, hasBoard, teamAction]);
    const cancelDisable = React.useCallback(() => {
      setConfirming(false);
      pendingFocus.current = teamSwitch;
    }, []);
    React.useLayoutEffect(() => {
      if (!open || busy) return;
      // Native disabled controls can lose keyboard focus during a save. Only
      // restore it if that control is still here and focus hasn't moved on.
      const target = pendingFocus.current === teamSwitch ? teamSwitch.current : pendingFocus.current;
      pendingFocus.current = null;
      if (target && document.activeElement === document.body && panelRef.current?.contains(target)) target.focus({ preventScroll: true });
    }, [open, confirming, busy]);
    const toggleTeam = async () => {
      if (!hasBoard || disabled || submitting.current || teamAction === null) return;
      if (teamAction === 'confirm' && !confirming) { setConfirming(true); return; }
      submitting.current = true;
      pendingFocus.current = teamSwitch;
      setConfirming(false);
      setTeamSaving(true);
      setTeamFailure(null);
      try {
        const result = await props.setTeamEnabled(teamAction === 'enable');
        if (!result?.ok) throw new Error(result?.error?.message || t('board.noResult'));
      } catch (reason) {
        if (alive.current) setTeamFailure(t('board.failed', { message: reason instanceof Error ? reason.message : String(reason) }));
      } finally {
        submitting.current = false;
        if (alive.current) setTeamSaving(false);
      }
    };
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
      setPage({ first: 0, previous: -1, next: 1 });
      setPosition(null);
      setSuppressRing(false);
      restoreTriggerFocus.current = false;
      pendingFocus.current = null;
      shouldFocusOption.current = true;
      setOpen(true);
      reload();
    };
    const submit = async (selection, closeAfter = true) => {
      if (disabled || submitting.current) return;
      submitting.current = true;
      pendingFocus.current = document.activeElement;
      setLocalBusy(true);
      setError(null);
      const started = epoch.current;
      try {
        const result = await selectAndRemember(controller, effortMemory, selection, state.current, currentModel);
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
      void submit(selectionFor(choice.provider.id, choice.model, state.current, effortMemory.get(choice.key)));
    };
    const setDraft = value => {
      if (commitTimer.current) { clearTimeout(commitTimer.current); commitTimer.current = null; }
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
      commitTimer.current = setTimeout(() => { commitTimer.current = null; commitEffort(); }, 400);
    };
    // Maker shortcuts only scroll the existing columns. They never submit a
    // model or reset a provider's vertical scroll position.
    const syncColumns = node => {
      const next = columnPage(node.scrollLeft, node.clientWidth, columns.length, visible);
      setPage(prev => prev.first === next.first && prev.previous === next.previous && prev.next === next.next ? prev : next);
    };
    const scrollToColumn = index => {
      const node = columnsRef.current;
      if (!node || index < 0 || index > columns.length - visible) return;
      node.scrollTo({ left: node.clientWidth * index / visible, behavior: 'instant' });
      syncColumns(node);
    };
    React.useLayoutEffect(() => {
      if (open && makerStrip) makersRef.current?.children[first]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, [open, first, makerStrip]);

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
      };
      measure();
      window.addEventListener('resize', measure);
      window.addEventListener('scroll', measure, true);
      window.visualViewport?.addEventListener('resize', measure);
      window.visualViewport?.addEventListener('scroll', measure);
      const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
      observer?.observe(triggerRef.current);
      observer?.observe(panelRef.current);
      return () => {
        window.removeEventListener('resize', measure);
        window.removeEventListener('scroll', measure, true);
        window.visualViewport?.removeEventListener('resize', measure);
        window.visualViewport?.removeEventListener('scroll', measure);
        observer?.disconnect();
      };
    }, [open, columns.length, height]);
    React.useLayoutEffect(() => {
      if (!open || !position || !shouldFocusOption.current) return;
      shouldFocusOption.current = false;
      if (coarse || !highlighted) focus(triggerRef);
      else optionRefs.current.get(highlighted)?.focus({ preventScroll: true });
    }, [open, position, highlighted, coarse]);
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
        if (confirming) cancelDisable();
        else close(true);
      };
      document.addEventListener('pointerdown', outside);
      document.addEventListener('keydown', escape);
      return () => {
        document.removeEventListener('pointerdown', outside);
        document.removeEventListener('keydown', escape);
      };
    }, [open, close, confirming, cancelDisable]);
    // Do not auto-scroll on pointer focus: a drag can start on a partially
    // visible button. Only reveal a row on opening, resize or keyboard moves.
    const revealOption = key => {
      const node = columnsRef.current;
      const option = optionRefs.current.get(key);
      if (!node || !option) return;
      option.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      scrollToColumn(firstVisibleColumn(node.scrollLeft, node.clientWidth, columns.length, visible));
    };
    const focusOption = key => {
      optionRefs.current.get(key)?.focus({ preventScroll: true });
      revealOption(key);
    };
    React.useLayoutEffect(() => {
      if (open && position) revealOption(highlighted);
    }, [open, position?.width, currentKey, columns.length]);

    const onPanelKeyDown = event => {
      if (event.nativeEvent.isComposing) return;
      const inOption = event.target?.dataset?.pmcOption !== undefined;
      const inTrigger = event.target === triggerRef.current;
      // Scrolling can leave DOM focus on a model in a previous column. The
      // first activation brings focus back into view without selecting it.
      if (inOption && event.target.dataset.pmcOption !== tabKey && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        focusOption(tabKey);
        return;
      }
      if (makersRef.current?.contains(event.target) && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const target = event.key === 'Home' ? 0 : event.key === 'End' ? columns.length - 1
          : (first + (event.key === 'ArrowLeft' ? -1 : 1) + columns.length) % columns.length;
        scrollToColumn(target);
        makersRef.current.children[target].focus({ preventScroll: true });
        return;
      }
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp' || inOption && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) && (inOption || inTrigger)) {
        event.preventDefault();
        if (disabled) return;
        const next = moveHighlight(choices, tabKey, event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0, event.key === 'ArrowUp' ? -1 : 1);
        if (next) focusOption(next);
      } else if ((event.key === 'Home' || event.key === 'End') && inOption) {
        event.preventDefault();
        const columnIndex = choices.find(item => item.key === tabKey)?.columnIndex;
        const local = choices.filter(choice => choice.columnIndex === columnIndex);
        const next = (event.key === 'Home' ? local[0] : local.at(-1))?.key;
        if (next) focusOption(next);
      } else if (event.key === 'Tab') {
        const stops = [...panelRef.current.querySelectorAll('button,input,[tabindex="0"]')].filter(node => !node.disabled && node.tabIndex >= 0);
        const index = stops.indexOf(document.activeElement);
        if (event.shiftKey && index <= 0) {
          event.preventDefault(); close(true);
        } else if (!event.shiftKey && inTrigger && stops.length) {
          event.preventDefault(); stops[0].focus();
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
      hasBoard && teamFailure ? h('div', { key: 'team', className: 'pmc-error', role: 'alert' }, teamFailure) : null,
      state.failures.length ? h('div', { key: 'failures', className: 'pmc-error pmc-warning', role: 'status' },
        ...state.failures.map(failure => h('div', { key: failure.id }, t('error.provider', { name: failure.name, message: failure.message })))) : null,
    ].filter(Boolean);
    const displaySource = currentProvider?.isPool ? `${providerName(currentProvider)} · ${poolTagText(t('provider.pool'), account)}` : source;
    const info = busy ? t('status.selecting') : loading ? t('status.loading')
      : displaySource || t('status.results', { models: choices.length, sources: countSources(choices) });
    const pageButton = (target, text, path) => {
      return h('button', {
        type: 'button', className: 'pmc-icon-button', title: text, 'aria-label': text, 'aria-controls': `${id}-columns`,
        'aria-disabled': target < 0 || target > columns.length - visible,
        onClick: () => scrollToColumn(target),
      }, glyph([path]));
    };
    const panel = open ? h('section', {
      id: `${id}-panel`, ref: panelRef, className: 'pmc-panel', role: 'dialog', 'aria-label': t('panel.title'),
      'aria-busy': busy, 'data-menu-material': '', onKeyDown: onPanelKeyDown,
      style: position ?? { left: 0, top: 0, width: 352, height, visibility: 'hidden' },
    },
      h('div', { className: 'pmc-header' },
        h('span', { className: 'pmc-mark' }, busy || loading ? spinner() : layersIcon()),
        h('div', { className: 'pmc-heading' },
          h('span', { className: 'pmc-title', title: label }, compactLabel),
          h('span', { className: 'pmc-meta', role: 'status', title: info }, info),
        ),
        overflow && !makerStrip ? h('div', { className: 'pmc-navigation' },
          pageButton(page.previous, t('action.previous'), 'M12 5l-5 5 5 5'),
          h('span', { className: 'pmc-page', 'aria-live': 'polite' }, `${first + 1}–${first + visible} / ${columns.length}`),
          pageButton(page.next, t('action.next'), 'M8 5l5 5-5 5'),
        ) : null,
        h('button', { type: 'button', className: 'pmc-icon-button', title: t('action.reload'), 'aria-label': t('action.reload'), disabled: busy || loading, onClick: reload }, glyph(['M16.5 8A6.75 6.75 0 1 0 16.3 13', 'M16.5 3v5h-5'])),
        h('button', { type: 'button', className: 'pmc-icon-button', title: t('action.close'), 'aria-label': t('action.close'), onClick: () => close(true) }, closeIcon()),
      ),
      errors.length ? h('div', { className: 'pmc-messages', tabIndex: 0 }, ...errors) : null,
      makerStrip ? h('div', { className: 'pmc-makers', ref: makersRef, role: 'group', 'aria-label': t('panel.columns') },
        ...columns.map((column, index) => h('button', {
          key: column.id, type: 'button', 'aria-pressed': first === index, 'aria-controls': `${id}-column-${index}`,
          tabIndex: first === index ? 0 : -1, onClick: () => scrollToColumn(index),
        }, t(`family.${column.id}`))),
      ) : null,
      choices.length ? h('div', {
        className: 'pmc-columns', ref: columnsRef, id: `${id}-columns`, role: 'radiogroup', 'aria-label': t('panel.columns'), tabIndex: -1,
        'data-overflow': overflow, onScroll: event => syncColumns(event.currentTarget), style: { '--pmc-visible': visible },
      },
        ...columns.map((column, columnIndex) => {
          const familyLabel = t(`family.${column.id}`);
          return h('section', { className: 'pmc-column', key: column.id, id: `${id}-column-${columnIndex}`, 'aria-label': familyLabel },
            makerStrip ? null : h('header', { className: 'pmc-column-header' },
              h('span', { className: 'pmc-column-title' }, familyLabel),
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
                  poolTag(provider, currentProvider === provider),
                ),
                ...provider.models.map(model => {
                  const key = modelKey(provider.id, model.id);
                  const selected = key === currentKey;
                  const pending = state.pending?.provider === provider.id && state.pending?.model === model.id;
                  const source = routeLabel(provider, selected);
                  const tag = resolveText(model.badge?.text);
                  return h('button', {
                    type: 'button', role: 'radio', 'aria-checked': selected, className: 'pmc-model', key,
                    'data-pmc-option': key, disabled,
                    'aria-label': [t('option.aria', { model: model.name, provider: source }), tag].filter(Boolean).join(' · '),
                    title: [model.name, source, tag, model.description].filter(Boolean).join('\n'),
                    tabIndex: key === tabKey ? 0 : -1,
                    ref: node => { if (node) optionRefs.current.set(key, node); else optionRefs.current.delete(key); },
                    onFocus: () => setActiveKey(key),
                    onClick: () => choose({ key, provider, model, columnIndex }),
                  },
                    h('span', { className: 'pmc-model-name' }, model.name),
                    badge(model, tag),
                    pending ? spinner() : selected ? checkIcon() : null,
                  );
                }),
              );
            })),
          );
        }),
      ) : h('div', { className: 'pmc-empty', role: 'status' }, loading ? t('status.loading') : t('status.empty')),
      hasEffort || hasBoard ? h('div', { className: 'pmc-footer' },
        hasEffort ? h(EffortControl, {
          key: currentKey, id, t, positions, index: sliderIndex, disabled, setDraft, commit: commitEffort, schedule: scheduleEffort,
        }) : null,
        !hasBoard ? null : confirming ? h('div', { className: 'pmc-confirm', role: 'group', 'aria-labelledby': `${id}-warning` },
          h('span', { id: `${id}-warning` }, t('board.warning')),
          h('div', { className: 'pmc-confirm-actions' },
            h('button', { type: 'button', disabled: disabled || teamAction !== 'confirm', onClick: toggleTeam }, t('board.confirm')),
            h('button', { type: 'button', autoFocus: true, onClick: cancelDisable }, t('board.cancel')),
          ),
        ) : h('button', {
          type: 'button', className: 'pmc-model pmc-team-switch', role: 'switch', ref: teamSwitch,
          'aria-checked': teamEnabled, title: t('board.description'), disabled: disabled || teamAction === null,
          onClick: toggleTeam,
        },
          h('span', { className: 'pmc-setting-label' }, boardIcon(), t('board.title')),
          teamSaving ? spinner() : null,
          h('span', { className: 'pmc-switch-track', 'aria-hidden': true }),
        ),
      ) : null,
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
    inject: ['slots', 'locale', 'uiResponsive'],
    apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, dictionaries));
      const t = ctx.locale.bind(NS);
      const effortMemory = createEffortMemory();
      // The shipped selector publishes its directory in a child activation.
      // Follow that service lifetime rather than making our entry wait on it.
      ctx.inject(['slots', 'modelDirectories'], scope => {
        const directories = scope.get('modelDirectories');
        if (!directories || typeof directories.directoryFor !== 'function') return;
        // Smaller priorities win; keep the shipped selector registered as fallback.
        scope.slots.inject(SLOT, () => scope.slots.register({
          name: SLOT, priority: -1000, locale: NS,
          inject: sessionId => {
            const teams = scope.get('remote.agentTeams');
            return {
              controller: directories.directoryFor(sessionId), locale: scope.locale, rpc: scope.get('connection')?.rpc,
              setTeamEnabled: typeof teams?.setEnabled === 'function' ? enabled => teams.setEnabled(sessionId, enabled) : undefined,
            };
          },
        }, props => h(Picker, { ...props, key: props.sessionId, t, effortMemory })));
      });
    },
  };
}
