// Classification affects presentation only. Provider/model IDs remain opaque routing keys.
const FAMILY_RULES = [
  ['deepseek', /(?:^|[^a-z])deepseek(?:$|[^a-z])/i],
  ['anthropic', /(?:^|[^a-z])(?:claude|anthropic)(?:$|[^a-z])/i],
  ['openai', /(?:^|[^a-z])(?:gpt|chatgpt|codex|openai)(?:$|[^a-z])|(?:^|[/\s:])o[134](?:$|[-.\s])/i],
  ['google', /(?:^|[^a-z])(?:gemini|gemma|google)(?:$|[^a-z])/i],
  ['xai', /(?:^|[^a-z])(?:grok|xai)(?:$|[^a-z])/i],
  ['qwen', /(?:^|[^a-z])(?:qwen|qwq)(?:$|[^a-z])/i],
  ['meta', /(?:^|[^a-z])(?:llama|meta)(?:$|[^a-z])/i],
  ['mistral', /(?:^|[^a-z])(?:mistral|mixtral|codestral|magistral|ministral)(?:$|[^a-z])/i],
];
const FAMILY_ORDER = [...FAMILY_RULES.map(([id]) => id), 'other'];

export function modelKey(provider, model) {
  return JSON.stringify([provider, model]);
}

function maker(name) {
  return FAMILY_RULES.find(([, pattern]) => pattern.test(name ?? ''))?.[0];
}

export function familyOf(group, model) {
  // Do not infer the maker from an opaque routing key or an alias.
  return maker(model.name) ?? maker(group.name) ?? 'other';
}

export function badgeText(model, language = 'en') {
  const text = model?.badge?.text;
  if (typeof text === 'string') return text;
  return text?.[language] ?? text?.[language.split('-')[0]] ?? text?.en ?? '';
}

// These are visible labels, not an assertion about which account served a request.
function isPoolLabel(text) {
  return /^(?:账号池|账户池|account pool)$/i.test(text?.trim() ?? '');
}

function displayParts(text) {
  const split = text?.indexOf(' · ');
  if (!(split > 0)) return null;
  const label = text.slice(0, split).trim();
  const name = text.slice(split + 3).trim();
  // Keep ordinary model suffixes such as "GPT 5 · Preview" on the model.
  if (!label || !name || (maker(label) && !maker(name))) return null;
  return { label, name };
}

function legacyPickerGroups(groups, accountName) {
  // Match /model on DSH versions without modelDirectories.pickerGroups().
  const priority = id => id === 'deepseek-account' ? 0 : id === 'deepseek-official' ? 1 : 2;
  return groups.map(({ id, name, models }) => ({
    id, models, name: id === 'deepseek-account' ? accountName ?? name : name,
  })).sort((a, b) => priority(a.id) - priority(b.id));
}

export function buildColumns(groups, { language = 'en', pickerGroups, accountName } = {}) {
  const families = new Map();
  const ordered = pickerGroups ? pickerGroups(groups) : legacyPickerGroups(groups, accountName);
  for (const group of ordered) {
    const heading = displayParts(group.name);
    const shared = isPoolLabel(heading?.label);
    const providerName = shared ? heading.name : group.name;
    const occurrences = new Map();
    const split = new Map();
    for (const model of group.models) {
      const parts = displayParts(model.name);
      const poolPrefix = isPoolLabel(parts?.label);
      const poolBadge = isPoolLabel(badgeText(model, language));
      const isPool = poolPrefix || poolBadge || (shared && !parts);
      const alias = poolPrefix ? null : parts?.label ?? null;
      const name = parts?.name ?? model.name;
      const family = familyOf(group, { name });
      // The catalog has no account identity. Number repeated display rows in
      // catalog order, without ever merging or reconstructing a route.
      const row = JSON.stringify([alias, isPool, name]);
      const copy = occurrences.get(row) ?? 0;
      occurrences.set(row, copy + 1);
      const key = JSON.stringify([group.id, alias, isPool, copy]);
      if (!split.has(family)) split.set(family, new Map());
      const sources = split.get(family);
      if (!sources.has(key)) sources.set(key, {
        key, id: group.id, name: alias ?? providerName, isPool,
        order: alias ? 2 : isPool ? 1 : 0, models: [],
      });
      // The heading already renders the pool tag. Preserve unrelated badges
      // and each exact model's own reasoning metadata on the display row.
      sources.get(key).models.push({
        id: model.id, name, description: model.description, reasoning: model.reasoning,
        badge: poolBadge ? undefined : model.badge,
      });
    }
    for (const [family, sources] of split) {
      if (!families.has(family)) families.set(family, { id: family, providers: [] });
      families.get(family).providers.push(...[...sources.values()].sort((a, b) => a.order - b.order));
    }
  }
  const columns = FAMILY_ORDER.filter(id => families.has(id)).map(id => families.get(id));
  // A pool badge already distinguishes it from a plain group with the same title.
  const headingKey = provider => JSON.stringify([provider.name, provider.isPool]);
  for (const column of columns) {
    const counts = new Map();
    for (const provider of column.providers) {
      const key = headingKey(provider);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const seen = new Map();
    for (const provider of column.providers) {
      const key = headingKey(provider);
      if (counts.get(key) < 2) { provider.ordinal = null; continue; }
      const ordinal = (seen.get(key) ?? 0) + 1;
      seen.set(key, ordinal);
      provider.ordinal = ordinal;
    }
  }
  return columns;
}

export function flattenColumns(columns) {
  return columns.flatMap((column, columnIndex) => column.providers.flatMap(provider => provider.models.map(model => ({
    key: modelKey(provider.id, model.id), provider, model, columnIndex,
  }))));
}

export function countSources(choices) {
  return new Set(choices.map(choice => choice.provider.key)).size;
}

export function moveHighlight(choices, activeKey, horizontal, vertical) {
  if (!choices.length) return null;
  const active = choices.find(choice => choice.key === activeKey) ?? choices[0];
  const local = choices.filter(choice => choice.columnIndex === active.columnIndex);
  const row = local.findIndex(choice => choice.key === active.key);
  if (horizontal) {
    const indices = [...new Set(choices.map(choice => choice.columnIndex))];
    const index = (indices.indexOf(active.columnIndex) + horizontal + indices.length) % indices.length;
    const target = choices.filter(choice => choice.columnIndex === indices[index]);
    return target[Math.min(row, target.length - 1)].key;
  }
  return local[(row + vertical + local.length) % local.length].key;
}

// One preference per exact route, shared by this browser's pickers. Read on
// selection, never on render: opening an old session must not change its model.
export function createEffortMemory(getStorage = () => window.localStorage) {
  const prefix = 'local-provider-model-picker:effort:';
  const unsaved = new Map();
  const get = key => {
    if (unsaved.has(key)) return unsaved.get(key);
    try {
      const value = getStorage().getItem(prefix + key);
      // Effort IDs are nonempty. An empty value records an explicit reset,
      // distinct from a route the user has never configured on this device.
      return value === '' ? null : value ?? undefined;
    } catch { return undefined; }
  };
  const save = (key, effort) => {
    try {
      getStorage().setItem(prefix + key, effort ?? '');
      unsaved.delete(key);
    } catch {
      // Storage can be blocked or full. Keep even a reset for this page.
      unsaved.set(key, effort ?? null);
    }
  };
  return { get, save };
}

export function selectionFor(provider, model, current, remembered) {
  const same = current?.provider === provider && current?.model === model.id;
  const supported = model.reasoning?.efforts?.some(level => level.id === remembered);
  const preferred = same ? current.reasoningEffort : supported ? remembered : undefined;
  const reasoningEffort = preferred ?? model.reasoning?.defaultEffort;
  return { provider, model: model.id, ...(reasoningEffort === undefined ? {} : { reasoningEffort }) };
}

export async function selectAndRemember(controller, memory, selection, current, currentModel, isActive = () => true) {
  const result = await controller.select(selection);
  if (!memory || !result?.ok || !current || !currentModel || !isActive()) return result;
  const key = modelKey(current.provider, current.model);
  if (current.provider === selection.provider && current.model === selection.model) {
    // Slider change, including a return to the provider default.
    memory.save(key, selection.reasoningEffort);
  } else if (current.reasoningEffort !== undefined && current.reasoningEffort !== currentModel.reasoning?.defaultEffort
    && currentModel.reasoning?.efforts?.some(level => level.id === current.reasoningEffort) && memory.get(key) === undefined) {
    // Seed an existing session's explicit level on first departure, without
    // overwriting a choice already made in another session.
    memory.save(key, current.reasoningEffort);
  }
  return result;
}

/**
 * The effort slider positions for one model: its advertised levels in catalog
 * order, the provider-default position only when the route declares no default,
 * and a synthetic position for an already-selected level the catalog stopped
 * advertising so the current value stays visible and reachable.
 * Only the level ID is routed; names are presentation.
 */
export function effortPositions(reasoning, effectiveEffort, defaultLabel = '') {
  if (!reasoning?.efforts?.length) return { positions: [], index: -1 };
  const positions = reasoning.efforts.map(effort => ({ effort: effort.id, name: effort.name, description: effort.description }));
  if (reasoning.defaultEffort === undefined) positions.unshift({ effort: undefined, name: defaultLabel });
  let index = positions.findIndex(position => position.effort === effectiveEffort);
  if (index < 0) {
    positions.push({ effort: effectiveEffort, name: String(effectiveEffort) });
    index = positions.length - 1;
  }
  return { positions, index };
}

export function effortPercent(index, count) {
  if (count <= 1) return 0;
  return Math.max(0, Math.min(100, index / (count - 1) * 100));
}

// Choosing a model alone is not a request. Wait for its projection before
// deciding whether turning off teamwork needs the user's confirmation.
export function teamToggleAction(enabled, lastUsed) {
  if (lastUsed === undefined) return null;
  if (!enabled) return 'enable';
  return lastUsed === null ? 'disable' : 'confirm';
}

// Show whole maker columns even at intermediate window sizes. On a phone
// the maker strip takes the place of the individual column headings.
export function visibleColumns(width, count) {
  return Math.max(1, Math.min(count, 4, Math.floor(width / 232)));
}

export function firstVisibleColumn(scrollLeft, width, count, visible) {
  if (width <= 0) return 0;
  return Math.max(0, Math.min(count - visible, Math.round(scrollLeft * visible / width)));
}

// Free scrolling can stop between columns. The arrow in either direction
// should reach the next boundary, including a partially hidden first/last one.
export function columnPage(scrollLeft, width, count, visible) {
  const first = firstVisibleColumn(scrollLeft, width, count, visible);
  const offset = scrollLeft - first * width / visible;
  return { first, previous: offset > 1 ? first : first - 1, next: offset < -1 ? first : first + 1 };
}

// Shift overrides the inner list. Otherwise a vertical wheel belongs to that
// list for the entire gesture, even at its top or bottom.
export function horizontalWheelDelta(event, width, verticalOverflow) {
  const { deltaMode, deltaX, deltaY, shiftKey, ctrlKey, metaKey, altKey } = event;
  if (ctrlKey || metaKey || altKey) return 0;
  const horizontal = Math.abs(deltaX) > Math.abs(deltaY);
  if (!horizontal && !shiftKey && verticalOverflow) return 0;
  const unit = deltaMode === 1 ? 20 : deltaMode === 2 ? width : 1;
  return (horizontal ? deltaX : deltaY) * unit;
}

export function dragAxis(dx, dy) {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return null;
  return Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
}

// Match the 12px segment labels. The six-stop desktop control must fit
// “Extra High”; long labels and large catalogs use the compact scale.
export function effortFits(positions, width) {
  if (!positions.length || positions.length > 6) return false;
  const cell = width / positions.length;
  return cell >= 44 && positions.every(({ name }) => {
    const units = Array.from(name ?? '').reduce((total, ch) => total + (ch.codePointAt(0) > 255 ? 12 : 6.2), 0);
    return units + 10 <= cell;
  });
}

// Follow the menu's 34px model rows, 3px group gaps and 11/16 sticky labels.
// A pool tag is 19px tall; otherwise the group label takes 16px + 6px padding.
export function desiredPanelHeight(columns, { hasEffort, hasError, headingHidden, hasBoard, width = 1024, coarse } = {}) {
  const row = coarse ? 44 : 34;
  const narrow = width < 600;
  const visible = visibleColumns(width, columns.length);
  const overflow = columns.length > visible;
  const makerStrip = overflow && visible === 1;
  const rows = Math.max(0, ...columns.map(column => Math.max(72, column.providers.reduce(
    (height, group, index) => height + (index ? 3 : 0) + (headingHidden?.(group, column) ? 0 : group.isPool ? 25 : 22)
      + group.models.length * row, 0) + 4)));
  const heading = makerStrip ? row + (coarse ? 16 : 12) : 32;
  const stackedSwitch = width < 288 && hasBoard ? row + 2 : 0;
  const footer = narrow && hasEffort ? 2 * row + 15 + stackedSwitch : hasEffort || hasBoard ? row + 17 : 0;
  const chrome = (coarse ? 53 : 46) + footer + (hasError ? 34 : 0) + (overflow && !coarse ? 8 : 0);
  return Math.min(540, Math.max(240, rows + heading + chrome));
}

export function panelGeometry(anchor, viewport, columnCount, desiredHeight) {
  const margin = 12;
  const availableWidth = Math.max(0, viewport.width - margin * 2);
  const availableHeight = Math.max(0, viewport.height - margin * 2);
  const width = Math.min(Math.max(352, Math.min(columnCount, 4) * 256), availableWidth);
  const above = anchor.top - viewport.top - margin - 8;
  const height = Math.min(desiredHeight, availableHeight, above >= 220 ? above : availableHeight);
  const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
  return {
    left: clamp(anchor.right - width, viewport.left + margin, viewport.left + viewport.width - margin - width),
    top: clamp(anchor.top - 8 - height, viewport.top + margin, viewport.top + viewport.height - margin - height),
    width, height,
  };
}
