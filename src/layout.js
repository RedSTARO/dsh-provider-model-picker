// Classification affects presentation only. Provider/model IDs remain opaque routing keys.
const FAMILY_RULES = [
  ['deepseek', /(?:^|[^a-z])deepseek(?:$|[^a-z])/i],
  ['anthropic', /(?:^|[^a-z])(?:claude|anthropic)(?:$|[^a-z])/i],
  ['openai', /(?:^|[^a-z])(?:gpt|chatgpt|codex|openai)(?:$|[^a-z])|(?:^|[/\s:])o[134](?:$|[-.\s])/i],
  ['google', /(?:^|[^a-z])(?:gemini|gemma)(?:$|[^a-z])/i],
  ['xai', /(?:^|[^a-z])(?:grok|xai)(?:$|[^a-z])/i],
  ['qwen', /(?:^|[^a-z])(?:qwen|qwq)(?:$|[^a-z])/i],
  ['meta', /(?:^|[^a-z])llama(?:$|[^a-z])/i],
  ['mistral', /(?:^|[^a-z])(?:mistral|mixtral|codestral|magistral|ministral)(?:$|[^a-z])/i],
];
const FAMILY_ORDER = [...FAMILY_RULES.map(([id]) => id), 'other'];

export function modelKey(provider, model) {
  return JSON.stringify([provider, model]);
}

export function poolTagText(pool, label) {
  const name = label?.trim().replace(/^([^@\s]+)@[^@\s]+$/, '$1');
  return name ? `${pool} · ${name}` : pool;
}

// A routed pool can already include the localized prefix. The heading and
// trigger each show a single badge, regardless of which pool format is used.
export function providerTitle(provider, poolLabel) {
  const prefix = `${poolLabel} · `;
  return provider.isPool && provider.name.startsWith(prefix) ? provider.name.slice(prefix.length) : provider.name;
}

export function familyOf(group, model) {
  // Prefer the exact model over a reseller's name, which may cover several makers.
  for (const text of [model.id, model.name, group.name, group.id.startsWith('~') ? '' : group.id]) {
    for (const [family, pattern] of FAMILY_RULES) if (pattern.test(text ?? '')) return family;
  }
  if (/^(?:google|antigravity)$/i.test(group.id)) return 'google';
  if (/^(?:meta)$/i.test(group.id)) return 'meta';
  return 'other';
}

/**
 * dsh-plugin-subscriptions exposes each account's independent route under the
 * reserved `~account:<account>:<model>` model id and prefixes its display name
 * with `<alias> · `. Presentation splits those entries back out by account so
 * the prefix becomes a heading instead of a repeated part of every name.
 * Routing still uses the original id; only names are cleaned here.
 */
export const ACCOUNT_MODEL_PREFIX = '~account:';
export const POOL_MODEL_PREFIX = '~pool:';

export function accountModelOf(model) {
  if (typeof model?.id !== 'string' || !model.id.startsWith(ACCOUNT_MODEL_PREFIX)) return null;
  const rest = model.id.slice(ACCOUNT_MODEL_PREFIX.length);
  const separator = rest.indexOf(':');
  if (separator <= 0) return null;
  let account, modelId;
  try {
    account = decodeURIComponent(rest.slice(0, separator));
    modelId = decodeURIComponent(rest.slice(separator + 1));
  } catch {
    return null;
  }
  if (!account || !modelId) return null;
  const name = typeof model.name === 'string' ? model.name : '';
  const marker = name.indexOf(' · ');
  return {
    account,
    modelId,
    label: marker > 0 ? name.slice(0, marker) : account,
    name: marker > 0 ? name.slice(marker + 3) : model.name,
  };
}

export function poolModelOf(model) {
  if (typeof model?.id !== 'string' || !model.id.startsWith(POOL_MODEL_PREFIX)) return null;
  const rest = model.id.slice(POOL_MODEL_PREFIX.length);
  if (!rest || rest.includes(':')) return null;
  let modelId;
  try {
    modelId = decodeURIComponent(rest);
  } catch {
    return null;
  }
  if (!modelId) return null;
  const name = typeof model.name === 'string' ? model.name : '';
  const marker = name.indexOf(' · ');
  return {
    modelId,
    label: marker > 0 ? name.slice(0, marker) : null,
    name: marker > 0 ? name.slice(marker + 3) : model.name,
  };
}

export function buildColumns(groups, options = {}) {
  const poolLabel = options.poolLabel;
  const families = new Map();
  // Keep DSH's official routes first without changing any model's catalog order.
  const priority = id => id === 'deepseek-account' ? 0 : id === 'deepseek-official' ? 1 : 2;
  const ordered = groups.map((group, index) => ({ group, index }))
    .sort((a, b) => priority(a.group.id) - priority(b.group.id) || a.index - b.index);
  for (const { group } of ordered) {
    const split = new Map();
    for (const model of group.models) {
      const account = accountModelOf(model);
      const pool = account ? null : poolModelOf(model);
      // Family comes from the routed model, never from an account alias prefix.
      const family = account
        ? familyOf(group, { id: account.modelId, name: account.name })
        : pool
          ? familyOf(group, { id: pool.modelId, name: pool.name })
          : familyOf(group, model);
      if (!split.has(family)) split.set(family, { base: [], pool: [], accounts: new Map() });
      const bucket = split.get(family);
      if (pool) {
        bucket.pool.push({ model: { ...model, name: pool.name }, label: pool.label });
        continue;
      }
      if (!account) {
        bucket.base.push(model);
        continue;
      }
      let entry = bucket.accounts.get(account.account);
      if (!entry) {
        entry = { key: `${group.id}\u0000${account.account}`, name: account.label, models: [] };
        bucket.accounts.set(account.account, entry);
      }
      entry.models.push({ ...model, name: account.name });
    }
    for (const [family, bucket] of split) {
      if (!families.has(family)) families.set(family, { id: family, providers: [] });
      const providers = families.get(family).providers;
      if (bucket.base.length) {
        // The subscriptions plugin marks its native shared route in the provider name.
        // Only the base group inherits the tag, never the pinned account rows.
        const prefix = /^(?:账号池|Account Pool) · (?=.)/.exec(group.name);
        providers.push({ key: group.id, id: group.id, name: prefix ? group.name.slice(prefix[0].length) : group.name,
          isPool: !!prefix, account: null, models: bucket.base });
      }
      if (bucket.pool.length) {
        const heading = poolLabel || bucket.pool.find(item => item.label)?.label || 'Account Pool';
        providers.push({
          key: `${group.id}\u0000~pool`, id: group.id, name: `${heading} · ${group.name || group.id}`,
          account: `${group.id}\u0000~pool`, isPool: true, models: bucket.pool.map(item => item.model),
        });
      }
      for (const entry of bucket.accounts.values()) {
        providers.push({ key: entry.key, id: group.id, name: entry.name, account: entry.key, models: entry.models });
      }
    }
  }
  const columns = FAMILY_ORDER.filter(id => families.has(id)).map(id => families.get(id));
  // Visible ordinals are per column: one account's label keeps one heading when
  // it spans several maker columns, while true duplicates in one column number.
  for (const column of columns) {
    const counts = new Map();
    for (const provider of column.providers) counts.set(provider.name, (counts.get(provider.name) ?? 0) + 1);
    const seen = new Map();
    for (const provider of column.providers) {
      if ((counts.get(provider.name) ?? 0) < 2) { provider.ordinal = null; continue; }
      const ordinal = (seen.get(provider.name) ?? 0) + 1;
      seen.set(provider.name, ordinal);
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

export async function selectAndRemember(controller, memory, selection, current, currentModel) {
  const result = await controller.select(selection);
  if (!result?.ok || !current || !currentModel) return result;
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

// Each segment needs enough space for an unambiguous label. Unusually long
// names and large catalogs use the continuous track with one value instead.
export function effortFits(positions, width) {
  if (!positions.length || positions.length > 6) return false;
  const cell = width / positions.length;
  return cell >= 44 && positions.every(({ name }) => {
    const units = Array.from(name ?? '').reduce((total, ch) => total + (ch.codePointAt(0) > 255 ? 12 : 6.2), 0);
    return units + 10 <= cell;
  });
}

// Horizontal footer controls share one row, stacking on narrow panels.
export function desiredPanelHeight(columns, hasEffort, hasError, headingHidden, hasBoard = false, narrow = false, coarse = false) {
  const row = coarse ? 44 : 36;
  const rows = Math.max(0, ...columns.map(column => Math.max(72, column.providers.reduce(
    (height, group, index) => height + (index ? 6 : 0) + (headingHidden?.(group, column) ? 0 : 28) + group.models.length * row, 0) + 8)));
  const footer = narrow && hasEffort ? (coarse ? 101 : 87) : hasEffort || hasBoard ? row + 20 : 0;
  const chrome = 52 + footer + (hasError ? 36 : 0);
  return Math.min(540, Math.max(240, rows + (narrow ? row + 4 : 36) + chrome));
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
