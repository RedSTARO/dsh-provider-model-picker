import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import vm from 'node:vm';
import { teamControls } from '../src/team.js';
import { pickerAccess, pickerSessionMode, sessionModeReader } from '../src/session.js';
import {
  buildColumns, columnPage, countSources, createEffortMemory, desiredPanelHeight, dragAxis, effortFits, effortPercent, effortPositions,
  familyOf, firstVisibleColumn, flattenColumns, horizontalWheelDelta, modelKey, moveHighlight, panelGeometry, badgeText,
  selectAndRemember, selectionFor, teamToggleAction, visibleColumns,
} from '../src/layout.js';

const model = (id, name = id, reasoning) => ({ id, name, ...(reasoning ? { reasoning } : {}) });
const group = (id, name, models) => ({ id, name, models });
const fixture = () => [
  group('deepseek-official', 'DeepSeek', [model('deepseek-v4', 'DeepSeek V4')]),
  group('anthropic', 'Anthropic API', [model('claude-opus', 'Claude Opus')]),
  group('codex', 'ChatGPT (Codex)', [model('gpt-6.1', 'GPT 6.1', { defaultEffort: 'high', efforts: [{ id: 'high', name: 'High' }] }), model('gpt-6-mini', 'GPT 6 mini')]),
  group('openai', 'OpenAI API', [model('gpt-6.1', 'GPT 6.1', { defaultEffort: 'medium', efforts: [{ id: 'medium', name: 'Medium' }] })]),
  group('copilot', 'GitHub Copilot', [model('gpt-6', 'GPT 6'), model('claude-sonnet', 'Claude Sonnet'), model('gemini-pro', 'Gemini Pro')]),
];

test('GPT routes stack in one column without deduplication', () => {
  const columns = buildColumns(fixture());
  assert.deepEqual(columns.map(column => column.id), ['deepseek', 'anthropic', 'openai', 'google']);
  const gpt = columns.find(column => column.id === 'openai');
  assert.deepEqual(gpt.providers.map(provider => provider.id), ['codex', 'openai', 'copilot']);
  const duplicates = flattenColumns([gpt]).filter(choice => choice.model.name === 'GPT 6.1');
  assert.equal(duplicates.length, 2);
  assert.notEqual(duplicates[0].key, duplicates[1].key);
  assert.equal(duplicates[0].model.reasoning.defaultEffort, 'high');
  assert.equal(duplicates[1].model.reasoning.defaultEffort, 'medium');
});

test('mixed providers split by actual model, not reseller', () => {
  const columns = buildColumns(fixture());
  for (const family of ['anthropic', 'openai', 'google']) assert.ok(columns.find(column => column.id === family).providers.some(provider => provider.id === 'copilot'));
  assert.equal(familyOf({ id: 'openai-compatible', name: 'OpenAI gateway' }, model('claude-opus')), 'anthropic');
  assert.equal(familyOf({ id: 'anything', name: 'Gateway' }, model('o3-pro')), 'openai');
});

test('unrecognized models stay selectable in Other', () => {
  const columns = buildColumns([group('custom', 'Private gateway', [model('new-model', 'New model')])]);
  assert.equal(columns[0].id, 'other');
  assert.equal(flattenColumns(columns)[0].model.id, 'new-model');
});

test('default catalog order is stable and official account precedes key', () => {
  const data = fixture();
  data.push(group('deepseek-account', 'DeepSeek Account', [model('deepseek-v4')]));
  assert.deepEqual(buildColumns(data)[0].providers.map(provider => provider.id), ['deepseek-account', 'deepseek-official']);
  assert.deepEqual(buildColumns(data).find(column => column.id === 'openai').providers[0].models.map(item => item.id), ['gpt-6.1', 'gpt-6-mini']);
});

test('prefer DSH pickerGroups for provider order and localized headings when available', () => {
  const groups = [group('deepseek-account', 'Original', [model('a', 'DeepSeek')]), group('custom', 'Gateway', [model('b', 'DeepSeek')])];
  const legacy = buildColumns(groups, { accountName: 'Legacy' });
  assert.deepEqual(legacy[0].providers.map(p => p.name), ['Legacy', 'Gateway']);
  const latest = buildColumns(groups, { pickerGroups(input) {
    assert.equal(input, groups);
    return [input[1], { ...input[0], name: 'Localized' }];
  } });
  assert.deepEqual(latest[0].providers.map(p => p.name), ['Gateway', 'Localized']);
  assert.equal(groups[0].name, 'Original');
});

test('same-named providers get stable visible ordinals', () => {
  const data = [group('a', 'API', [model('gpt-a')]), group('b', 'API', [model('gpt-b')])];
  assert.deepEqual(buildColumns(data)[0].providers.map(provider => provider.ordinal), [1, 2]);
});

test('public source labels become headings while opaque IDs stay intact', () => {
  const first = 'arbitrary:claude/%E0%A4%A';
  const second = 'different key · with separators';
  const group = {
    id: 'gateway', name: 'Gateway', models: [
      model('gpt-6.1-sol', 'GPT-6.1-Sol'),
      model(first, 'Studio · GPT-6.1-Sol'),
      model('gpt-6-astra', 'GPT-6-Astra'),
      model(second, 'Studio · GPT-6-Astra'),
    ],
  };
  const columns = buildColumns([group]);
  assert.equal(columns.length, 1);
  const [column] = columns;
  assert.equal(column.id, 'openai');
  assert.deepEqual(column.providers.map(provider => provider.name), ['Gateway', 'Studio']);
  // Both headings route through the same provider; only the model ids differ.
  assert.deepEqual(column.providers.map(provider => provider.id), ['gateway', 'gateway']);
  assert.deepEqual(column.providers[0].models.map(item => item.name), ['GPT-6.1-Sol', 'GPT-6-Astra']);
  assert.deepEqual(column.providers[1].models.map(item => item.name), ['GPT-6.1-Sol', 'GPT-6-Astra']);
  assert.deepEqual(column.providers[1].models.map(item => item.id), [first, second]);
  assert.notEqual(column.providers[0].key, column.providers[1].key);
  assert.equal(column.providers[1].ordinal, null);
  const choice = flattenColumns([column]).find(entry => entry.model.id === first);
  assert.deepEqual(selectionFor(choice.provider.id, choice.model, null), { provider: 'gateway', model: first });
  assert.equal(group.models[1].name, 'Studio · GPT-6.1-Sol', 'the shared directory stays intact');
});

test('account-only sources keep duplicate models and their reasoning capabilities independent', () => {
  const provider = 'router';
  const name = 'GPT-6.1-Sol';
  const personal = model('opaque-first', `Personal · ${name}`);
  const work = model('opaque-second', `Work · ${name}`);
  const personalReasoning = { defaultEffort: 'low', efforts: [{ id: 'low', name: 'Low' }] };
  const workReasoning = { defaultEffort: 'high', efforts: [{ id: 'high', name: 'High' }, { id: 'max', name: 'Max' }] };
  const rows = flattenColumns(buildColumns([group(provider, 'ChatGPT (Codex)', [
    { ...personal, reasoning: personalReasoning },
    { ...work, reasoning: workReasoning },
  ])]));
  assert.deepEqual(rows.map(row => [row.provider.name, row.model.name, row.model.reasoning]), [
    ['Personal', name, personalReasoning],
    ['Work', name, workReasoning],
  ]);
  assert.equal(countSources(rows), 2);
  assert.notEqual(rows[0].key, rows[1].key);
  const personalSelection = selectionFor(rows[0].provider.id, rows[0].model, null);
  assert.deepEqual(personalSelection, { provider, model: personal.id, reasoningEffort: 'low' });
  const workSelection = selectionFor(rows[1].provider.id, rows[1].model, personalSelection);
  assert.deepEqual(workSelection, { provider, model: work.id, reasoningEffort: 'high' });
  assert.deepEqual(selectionFor(rows[0].provider.id, rows[0].model, workSelection), personalSelection);
});

test('an account alias never decides the maker column', () => {
  const entry = { id: 'gemini/something', name: 'Claude Lab · GPT-6.1-Sol' };
  const columns = buildColumns([group('gateway', 'Gateway', [entry])]);
  assert.equal(columns.length, 1);
  assert.equal(columns[0].id, 'openai');
  assert.equal(columns[0].providers[0].name, 'Claude Lab');
  assert.deepEqual(columns[0].providers[0].models.map(item => item.name), ['GPT-6.1-Sol']);
});

test('without display hints, no source, pool or family is inferred from either ID', () => {
  const entry = Object.freeze({ id: 'Pool:claude/gpt', name: 'V2',
    get extra() { throw new Error('not a public model field'); } });
  const [column] = buildColumns([group('google', 'Gateway', [entry])]);
  assert.equal(column.id, 'other');
  assert.deepEqual(column.providers.map(provider => provider.name), ['Gateway']);
  assert.equal(column.providers[0].isPool, false);
  assert.deepEqual(column.providers[0].models.map(item => item.name), ['V2']);
  assert.equal(column.providers[0].models[0].id, entry.id);
});

test('incomplete and ordinary model suffixes are not mistaken for source aliases', () => {
  const values = [
    model('one', ' · GPT'), model('two', 'GPT · '), model('three', 'GPT 6 · Preview'),
  ];
  const [column] = buildColumns([group('plain', 'Gateway', values)]);
  assert.equal(column.providers.length, 1);
  assert.deepEqual(column.providers[0].models.map(item => item.id), values.map(item => item.id));
  assert.deepEqual(column.providers[0].models.map(item => item.name), values.map(item => item.name));
});

test('duplicate account labels number only inside their column', () => {
  const one = model('A', 'Lab · GPT 6');
  const two = model('B', 'Lab · GPT 6');
  const [column] = buildColumns([group('plain', 'Gateway', [one, two])]);
  assert.deepEqual(column.providers.map(provider => provider.name), ['Lab', 'Lab']);
  assert.deepEqual(column.providers.map(provider => provider.ordinal), [1, 2]);
  assert.equal(countSources(flattenColumns([column])), 2);
  assert.deepEqual(flattenColumns([column]).map(row => row.model.id), ['A', 'B']);
});

test('one account routing several maker columns is not numbered in either', () => {
  const group = {
    id: 'copilot', name: 'GitHub Copilot', models: [
      model('A', 'Sample · GPT 6'),
      model('B', 'Sample · Gemini Pro'),
    ],
  };
  const columns = buildColumns([group]);
  assert.deepEqual(columns.map(column => column.id), ['openai', 'google']);
  for (const column of columns) assert.deepEqual(column.providers.map(provider => [provider.name, provider.ordinal]), [['Sample', null]]);
  assert.equal(countSources(flattenColumns(columns)), 1);
});

test('routing pair keys cannot collide on separators', () => {
  assert.notEqual(modelKey('a/b', 'c'), modelKey('a', 'b/c'));
  assert.notEqual(modelKey('a\0b', 'c'), modelKey('a', 'b\0c'));
});

test('same model keeps effort; another route uses its own default', () => {
  const spec = model('gpt', 'GPT', { defaultEffort: 'medium' });
  const current = { provider: 'a', model: 'gpt', reasoningEffort: 'high' };
  assert.deepEqual(selectionFor('a', spec, current), current);
  assert.deepEqual(selectionFor('b', spec, current), { provider: 'b', model: 'gpt', reasoningEffort: 'medium' });
  assert.deepEqual(selectionFor('b', model('plain'), current), { provider: 'b', model: 'plain' });
});

function preferenceStorage() {
  const entries = new Map();
  return {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, String(value)),
  };
}

test('a confirmed slider choice survives switching and reopening, isolated by full route', async () => {
  const storage = preferenceStorage();
  const memory = createEffortMemory(() => storage);
  const provider = 'codex';
  const spec = model('route/a%3Agpt', 'GPT', { defaultEffort: 'medium', efforts: [{ id: 'medium' }, { id: 'high' }] });
  const current = selectionFor(provider, spec, null);
  const high = { ...current, reasoningEffort: 'high' };
  const other = { provider, model: 'plain' };
  const directory = { select: async selection => ({ ok: true, value: selection }) };
  assert.equal((await selectAndRemember(directory, memory, high, current, spec)).value, high);
  await selectAndRemember(directory, memory, other, high, spec);
  const reopened = createEffortMemory(() => storage);
  const saved = reopened.get(modelKey(provider, spec.id));
  assert.deepEqual(selectionFor(provider, spec, other, saved), high);
  assert.deepEqual(selectionFor(provider, spec, current, saved), current, 'opening a different session preserves its selection');
  assert.equal(reopened.get(modelKey('another', spec.id)), undefined);
  for (const id of ['gpt', 'route/a:gpt', 'route/b%3Agpt']) assert.equal(reopened.get(modelKey(provider, id)), undefined);
  assert.deepEqual(selectionFor(provider, { ...spec, reasoning: { defaultEffort: 'medium', efforts: [{ id: 'medium' }] } }, other, saved), current);
  assert.deepEqual(selectionFor(provider, model('plain'), high, saved), other);
});

test('switching away remembers an existing choice, not stale sessions, failed changes or provider defaults', async () => {
  const storage = preferenceStorage();
  const memory = createEffortMemory(() => storage);
  const spec = model('gpt', 'GPT', { efforts: [{ id: 'off' }, { id: 'high' }] });
  const key = modelKey('a', spec.id);
  const plain = { provider: 'a', model: 'gpt' };
  const high = { ...plain, reasoningEffort: 'high' };
  const off = { ...plain, reasoningEffort: 'off' };
  const other = { provider: 'b', model: 'gpt' };
  const select = (next, current, result = { ok: true }) => selectAndRemember({ select: async () => result }, memory, next, current, spec);
  await select(other, { ...plain, reasoningEffort: 'removed' });
  assert.equal(memory.get(key), undefined);
  await select(other, high);
  assert.equal(memory.get(key), 'high');
  await select(other, off);
  await select(off, high, { ok: false });
  await assert.rejects(selectAndRemember({ select: async () => { throw Error('offline'); } }, memory, off, high, spec), /offline/);
  assert.equal(memory.get(key), 'high');
  await select(off, high);
  assert.deepEqual(selectionFor('a', spec, other, memory.get(key)), off);
  await select(plain, off);
  const reopened = createEffortMemory(() => storage);
  await selectAndRemember({ select: async () => ({ ok: true }) }, reopened, other, high, spec);
  assert.equal(reopened.get(key), null, 'leaving an old session cannot reseed a reset preference');
  assert.deepEqual(selectionFor('a', spec, other, reopened.get(key)), plain);
});

test('a late selection after disposal cannot update the stored preference', async () => {
  const storage = preferenceStorage();
  const memory = createEffortMemory(() => storage);
  const spec = model('B', 'Personal · GPT', { efforts: [{ id: 'high' }] });
  const current = { provider: 'A', model: 'B' };
  let active = true;
  const result = selectAndRemember({ select: async () => ({ ok: true }) }, memory,
    { ...current, reasoningEffort: 'high' }, current, spec, () => active);
  active = false;
  assert.equal((await result).ok, true);
  assert.equal(memory.get(modelKey('A', 'B')), undefined);
});

test('unavailable storage does not prevent effort changes or a reset', () => {
  const memory = createEffortMemory(() => { throw new Error('storage blocked'); });
  const key = modelKey('a', 'gpt');
  assert.equal(memory.get(key), undefined);
  memory.save(key, 'high');
  assert.equal(memory.get(key), 'high');
  memory.save(key, undefined);
  assert.equal(memory.get(key), null);
});

test('empty catalog has no synthetic options', () => {
  assert.deepEqual(buildColumns([]), []);
  assert.deepEqual(buildColumns([group('empty', 'Empty', [])]), []);
  assert.equal(moveHighlight([], null, 1, 0), null);
});

test('2D navigation wraps locally and moves to adjacent columns', () => {
  const rows = flattenColumns(buildColumns(fixture()));
  const start = rows.find(choice => choice.provider.id === 'codex' && choice.model.id === 'gpt-6.1');
  assert.equal(moveHighlight(rows, start.key, 0, 1), modelKey('codex', 'gpt-6-mini'));
  assert.equal(moveHighlight(rows, start.key, 0, -1), modelKey('copilot', 'gpt-6'));
  assert.equal(moveHighlight(rows, start.key, 1, 0), modelKey('copilot', 'gemini-pro'));
  assert.equal(moveHighlight(rows, modelKey('deepseek-official', 'deepseek-v4'), -1, 0), modelKey('copilot', 'gemini-pro'));
});

test('effort slider maps levels, provider default and a stale selection', () => {
  const levels = { defaultEffort: 'high', efforts: [{ id: 'off', name: 'Off' }, { id: 'high', name: 'High' }, { id: 'max', name: 'Max' }] };
  const withDefault = effortPositions(levels, 'high', 'Provider default');
  assert.deepEqual(withDefault.positions.map(position => position.effort), ['off', 'high', 'max']);
  assert.equal(withDefault.index, 1);
  // A route without a default offers the default as its own first position.
  const noDefault = effortPositions({ efforts: levels.efforts }, undefined, 'Provider default');
  assert.deepEqual(noDefault.positions.map(position => position.effort), [undefined, 'off', 'high', 'max']);
  assert.equal(noDefault.index, 0);
  assert.equal(effortPositions({ efforts: levels.efforts }, 'max', 'Provider default').index, 3);
  // A level the catalog stopped advertising stays visible and reachable.
  const stale = effortPositions(levels, 'legacy', 'Provider default');
  assert.equal(stale.index, 3);
  assert.deepEqual(stale.positions.at(-1), { effort: 'legacy', name: 'legacy' });
  assert.deepEqual(effortPositions(undefined, undefined, 'Provider default'), { positions: [], index: -1 });
  assert.deepEqual(effortPositions({ efforts: [] }, undefined, 'Provider default'), { positions: [], index: -1 });
});

test('effort progress spans the track for any level count', () => {
  assert.equal(effortPercent(0, 1), 0);
  assert.equal(effortPercent(0, 5), 0);
  assert.equal(effortPercent(2, 5), 50);
  assert.equal(effortPercent(4, 5), 100);
  assert.equal(effortPercent(9, 5), 100);
});

test('labeled effort segments fit common routes and give way to the scale before clipping', () => {
  const steps = ['Low', 'Medium', 'High', 'Extra High'].map(name => ({ name }));
  assert.equal(effortFits(steps, 320), true);
  assert.equal(effortFits(steps, 210), false);
  assert.equal(effortFits([{ name: '提供商默认' }, { name: '高' }], 188), true);
  assert.equal(effortFits([{ name: '提供商默认' }, { name: '高' }], 110), false);
  assert.equal(effortFits([...steps, ...steps], 500), false);
  assert.equal(effortFits([], 320), false);
});

test('the desktop footer shows all six effort names including Extra High', () => {
  const steps = ['None', 'Low', 'Medium', 'High', 'Max', 'Extra High'].map(name => ({ name }));
  assert.equal(effortFits(steps, 460 - 2 * 3), true);
  assert.equal(effortFits(steps, 320 - 2 * 3), false);
});

test('one to four whole columns fit the panel, and swipes resolve to valid maker indices', () => {
  const anchor = { top: 720, right: 760 };
  const viewport = { left: 0, top: 0, width: 1600, height: 900 };
  assert.equal(panelGeometry(anchor, viewport, 9, 380).width, 1024);
  assert.equal(panelGeometry(anchor, viewport, 1, 380).width, 352);
  for (const [width, visible] of [[351, 1], [463, 1], [464, 2], [694, 2], [768, 3], [1024, 4]]) {
    assert.equal(visibleColumns(width, 9), visible);
    assert.equal(visibleColumns(width, 1), 1);
    assert.equal(firstVisibleColumn(-3, width, 9, visible), 0);
    assert.equal(firstVisibleColumn(width * 10, width, 9, visible), 9 - visible);
    for (let i = 0; i <= 9 - visible; i++) {
      assert.equal(firstVisibleColumn(Math.round(width * i / visible), width, 9, visible), i);
    }
  }
});

test('free scrolling between columns keeps both adjacent boundaries reachable', () => {
  const page = left => columnPage(left, 768, 6, 3);
  assert.deepEqual(page(0), { first: 0, previous: -1, next: 1 });
  assert.deepEqual(page(40), { first: 0, previous: 0, next: 1 });
  assert.deepEqual(page(200), { first: 1, previous: 0, next: 1 });
  assert.deepEqual(page(256), { first: 1, previous: 0, next: 2 });
  assert.deepEqual(page(702), { first: 3, previous: 2, next: 3 });
  assert.deepEqual(page(768), { first: 3, previous: 2, next: 4 });
  assert.deepEqual(columnPage(247, 740, 6, 3), { first: 1, previous: 0, next: 2 });
});

test('horizontal and shifted wheels cross columns without stealing a long list’s vertical scroll', () => {
  const wheel = (event, vertical = true) => horizontalWheelDelta({ deltaX: 0, deltaY: 0, ...event }, 768, vertical);
  assert.equal(wheel({ deltaY: 48 }), 0);
  assert.equal(wheel({ deltaX: 2, deltaY: -24 }), 0);
  assert.equal(wheel({ deltaY: 48 }, false), 48);
  assert.equal(wheel({ deltaY: -72, shiftKey: true }), -72);
  assert.equal(wheel({ deltaX: 32, shiftKey: true }), 32);
  assert.equal(wheel({ deltaX: -32, deltaY: 4 }), -32);
  assert.equal(wheel({ deltaMode: 1, deltaX: 3 }), 60);
  assert.equal(wheel({ deltaMode: 2, deltaY: -1 }, false), -768);
  for (const key of ['altKey', 'metaKey', 'ctrlKey']) {
    assert.equal(wheel({ [key]: true, deltaY: 100, shiftKey: true }, false), 0);
  }
});

test('small pointer jitter is not a drag and only horizontal drags pan columns', () => {
  assert.equal(dragAxis(0, 0), null);
  assert.equal(dragAxis(-5, 3), null);
  assert.equal(dragAxis(6, -1), 'x');
  assert.equal(dragAxis(-25, 12), 'x');
  assert.equal(dragAxis(7, -12), 'y');
});

test('panel height follows content between compact and readable bounds', () => {
  const one = buildColumns([group('a', 'A', [model('m1', 'M1')])]);
  const many = buildColumns([group('a', 'A', Array.from({ length: 40 }, (_, index) => model(`m${index}`, `M ${index}`)))]);
  assert.equal(desiredPanelHeight([]), 240);
  assert.ok(desiredPanelHeight(one) >= 240);
  assert.ok(desiredPanelHeight(many) > desiredPanelHeight(one));
  assert.ok(desiredPanelHeight(many, { hasEffort: true, hasError: true }) >= desiredPanelHeight(many, { hasEffort: true }));
  assert.equal(desiredPanelHeight(many, { hasEffort: true, hasError: true }), 540);
});

test('a provider heading the column already names costs no height', () => {
  const tall = buildColumns([group('a', 'A', Array.from({ length: 6 }, (_, index) => model(`m${index}`, `M ${index}`)))]);
  assert.equal(desiredPanelHeight(tall, { headingHidden: () => true }), desiredPanelHeight(tall) - 22);
  const wide = desiredPanelHeight(tall, { hasEffort: true });
  const controls = { hasEffort: true, hasBoard: true };
  assert.equal(desiredPanelHeight(tall, controls), wide, 'the board and effort share the desktop bar');
  const narrow = desiredPanelHeight(tall, { ...controls, width: 351 });
  assert.ok(narrow > wide);
  assert.ok(desiredPanelHeight(tall, { ...controls, width: 351, coarse: true }) > narrow);
});

test('height reserves native rows, pool badges, narrow maker strip and wrapped footer controls', () => {
  const catalog = [group('a', 'A', Array.from({ length: 5 }, (_, i) => model(`gpt-${i}`)))];
  const five = buildColumns(catalog);
  const six = buildColumns([group('a', 'A', [...catalog[0].models, model('gpt-extra')])]);
  const pool = buildColumns([group('a', 'Account Pool · A', catalog[0].models)]);
  const multi = buildColumns([...catalog, group('b', 'B', [model('claude')])]);
  assert.equal(desiredPanelHeight(six) - desiredPanelHeight(five), 34);
  assert.equal(desiredPanelHeight(pool) - desiredPanelHeight(five), 3);
  const mobile = { width: 351, coarse: true };
  assert.equal(desiredPanelHeight(six, mobile) - desiredPanelHeight(five, mobile), 44);
  assert.ok(desiredPanelHeight(multi, mobile) > desiredPanelHeight(five, mobile));
  const controls = { ...mobile, hasEffort: true, hasBoard: true };
  assert.equal(desiredPanelHeight(five, { ...controls, width: 280 }) - desiredPanelHeight(five, controls), 46);
});

test('popup geometry stays inside desktop, laptop and mobile visual viewports', () => {
  for (const viewport of [
    { left: 0, top: 0, width: 1920, height: 1078 },
    { left: 0, top: 0, width: 1093, height: 566 },
    { left: 0, top: 0, width: 640, height: 480 },
    { left: 0, top: 0, width: 375, height: 812 },
    { left: 0, top: 0, width: 812, height: 375 },
    { left: 0, top: 140, width: 390, height: 280 },
  ]) {
    for (const count of [0, 1, 4, 9]) {
      const anchor = { top: viewport.top + viewport.height - 45, right: viewport.left + viewport.width - 20 };
      const rect = panelGeometry(anchor, viewport, count, 500);
      assert.ok(rect.left >= viewport.left + 12);
      assert.ok(rect.top >= viewport.top + 12);
      assert.ok(rect.left + rect.width <= viewport.left + viewport.width - 12);
      assert.ok(rect.top + rect.height <= viewport.top + viewport.height - 12);
    }
  }
});

test('the picker footer toggles teamwork in place without a second page or task list', async () => {
  const artifact = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  assert.match(artifact, /className: 'pmc-footer'[\s\S]*h\(EffortControl,[\s\S]*role: 'switch'/);
  assert.match(artifact, /className: 'pmc-model pmc-team-switch', role: 'switch'/);
  assert.match(artifact, /'aria-checked': teamEnabled/);
  assert.match(artifact, /useProjection\?\.\('agentTeam', team => team\?\.enabled\)/);
  assert.doesNotMatch(artifact, /setPane\(|pmc-board-(?:entry|body)|pmc-tasks|boardTasks\(/);
});

test('the Team switch waits for history and requires confirmation only after a request', () => {
  assert.equal(teamToggleAction(true, undefined), null);
  assert.equal(teamToggleAction(false, undefined), null);
  assert.equal(teamToggleAction(false, null), 'enable');
  assert.equal(teamToggleAction(true, null), 'disable');
  assert.equal(teamToggleAction(false, { model: 'gpt' }), 'enable');
  assert.equal(teamToggleAction(true, { model: 'gpt' }), 'confirm');
});

function teamFixture({ legacy = false, sessionResult = { ok: true }, saved = true } = {}) {
  const calls = [];
  const teams = { async setEnabled(...args) { calls.push(['session', ...args]); return sessionResult; } };
  const state = { status: 'ready', writable: true, value: { defaultEnabled: false } };
  const form = {
    getSnapshot: () => state,
    async set(...args) { calls.push(['default', ...args]); return saved; },
  };
  const services = {
    // New Cordis also accepts the old name. The old name alone must not
    // enable default writes, even with a settings service present.
    'remote.agentTeams': teams,
    'remote:agentTeams': legacy ? undefined : teams,
    configForms: { get(id) { assert.equal(id, 'agent-team'); return form; } },
  };
  let active = true;
  const control = teamControls({ get: key => services[key] }, 'root', () => active);
  return { calls, control, services, state, form, dispose() { active = false; } };
}

test('legacy Team toggles never update defaults; newer menus save the session before the default', async () => {
  const legacy = teamFixture({ legacy: true });
  assert.equal(legacy.control.savesTeamDefault, false);
  assert.equal((await legacy.control.setTeamEnabled(true, true)).ok, true);
  assert.deepEqual(legacy.calls, [['session', 'root', true]]);
  const current = teamFixture();
  assert.equal(current.control.savesTeamDefault, true);
  assert.deepEqual(current.calls, []);
  for (const enabled of [true, false]) {
    assert.deepEqual(await current.control.setTeamEnabled(enabled, true), { ok: true, defaultSaved: true });
    assert.deepEqual(current.calls.splice(0), [['session', 'root', enabled], ['default', 'defaultEnabled', enabled]]);
  }
});

test('session refusal does not write a default; rejected or failed default does not roll back the session', async () => {
  const refusal = { ok: false, error: { message: 'denied' } };
  const denied = teamFixture({ sessionResult: refusal });
  assert.equal(await denied.control.setTeamEnabled(true, true), refusal);
  assert.deepEqual(denied.calls, [['session', 'root', true]]);
  const failed = teamFixture({ saved: false });
  assert.deepEqual(await failed.control.setTeamEnabled(false, true), { ok: true, defaultSaved: false });
  assert.deepEqual(failed.calls, [['session', 'root', false], ['default', 'defaultEnabled', false]]);
  failed.form.set = async () => { throw Error('offline'); };
  assert.deepEqual(await failed.control.setTeamEnabled(true, true), { ok: true, defaultSaved: false });
  assert.deepEqual(failed.calls.at(-1), ['session', 'root', true]);
});

test('default writes require separate permission and a live writable boolean setting', async () => {
  for (const change of ['no-access', 'missing', 'read-only', 'unavailable', 'nonvolatile', 'disposed']) {
    const fixture = teamFixture();
    if (change === 'missing') delete fixture.services.configForms;
    if (change === 'read-only') fixture.state.writable = false;
    if (change === 'unavailable') fixture.state.status = 'unavailable';
    if (change === 'nonvolatile') delete fixture.state.value.defaultEnabled;
    const completion = fixture.control.setTeamEnabled(true, change !== 'no-access');
    if (change === 'disposed') fixture.dispose();
    assert.deepEqual(await completion, { ok: true, defaultSaved: false }, change);
    assert.deepEqual(fixture.calls, [['session', 'root', true]], change);
  }
});

test('settings loading is awaited without writing through a retired form', async () => {
  for (const replace of [false, true]) {
    const fixture = teamFixture();
    fixture.state.status = 'loading';
    fixture.services.configForms.describe = () => ({ async ensure() {
      fixture.state.status = 'ready';
      if (replace) fixture.services.configForms.get = () => ({ ...fixture.form });
    } });
    assert.deepEqual(await fixture.control.setTeamEnabled(true, true), { ok: true, defaultSaved: !replace });
    assert.equal(fixture.calls.length, replace ? 1 : 2);
  }
});

test('only an addressed continuable child gets a selector; missing or contradictory facts fail closed', () => {
  const row = { id: 'child', origin: 'subagent', parentId: 'parent' };
  const address = { mode: 'continuable', childSessionId: 'child', parentSessionId: 'parent' };
  const session = { sessionId: 'child', removed: false, subagent: { address } };
  assert.equal(pickerSessionMode('child', session, row), 'child');
  for (const update of [{ mode: 'unknown' }, { mode: 'one-shot' }, { mode: 'external' },
    { mode: undefined }, { childSessionId: 'other' }, { parentSessionId: 'child' }, { parentSessionId: 'other' }]) {
    assert.equal(pickerSessionMode('child', { ...session, subagent: { address: { ...address, ...update } } }, row), null);
  }
  for (const update of [{ removed: true }, { subagent: null }, { subagent: {} }, { subagent: undefined }, { sessionId: 'other' }]) {
    assert.equal(pickerSessionMode('child', { ...session, ...update }, row), null);
  }
  assert.equal(pickerSessionMode('child', session, undefined), null);
  assert.equal(pickerSessionMode('child', session, { id: 'child' }), null);
  assert.equal(pickerSessionMode('root', { sessionId: 'root', removed: false, subagent: null }, { id: 'root' }), 'root');
});

test('catalog access and the exact target permission are both required; neither route inherits the other', () => {
  assert.equal(pickerAccess('child', true, false, true), true);
  assert.equal(pickerAccess('root', true, true, false), true);
  for (const missing of [false, undefined, null, 'yes']) {
    assert.equal(pickerAccess('child', true, true, missing), false);
    assert.equal(pickerAccess('child', missing, true, true), false);
    assert.equal(pickerAccess('root', true, missing, true), false);
    assert.equal(pickerAccess('root', missing, true, true), false);
  }
  assert.equal(pickerAccess(null, true, true, true), false);
});

function sessionsFixture() {
  const bindings = new Map();
  const rows = {};
  const addresses = new Map();
  const add = (sessionId, mode) => {
    const address = mode ? { parentSessionId: 'parent', childSessionId: sessionId, mode } : undefined;
    addresses.set(sessionId, address);
    rows[sessionId] = { id: sessionId, ...(mode ? { origin: 'subagent', parentId: 'parent' } : {}) };
    const snapshot = { sessionId, removed: false, subagent: address ? { address } : null };
    bindings.set(sessionId, { sessionId, session: { getSnapshot: () => snapshot } });
  };
  const sessions = {
    binding: id => bindings.get(id), subagentAddress: id => addresses.get(id), list: { getSnapshot: () => ({ byId: rows }) },
  };
  return { add, addresses, rows, sessions };
}

test('the directory routing decision must still match the rendered session, even on a delayed commit', () => {
  const { add, addresses, rows, sessions } = sessionsFixture();
  add('root');
  add('target', 'continuable');
  const root = sessionModeReader(sessions, 'root', () => true);
  const child = sessionModeReader(sessions, 'target', () => true);
  const first = addresses.get('target');
  assert.equal(root(), 'root');
  assert.equal(child(), 'child');
  addresses.set('root', first);
  assert.equal(root(), null, 'an addressed child must never submit a root selection');
  for (const invalid of [undefined, { ...first, mode: 'unknown' }, { ...first, mode: 'one-shot' },
    { ...first, parentSessionId: 'different' }, { ...first, childSessionId: 'different' }]) {
    addresses.set('target', invalid);
    assert.equal(child(), null, 'a lost address must never fall back to a root submission');
  }
  addresses.set('target', first);
  assert.equal(child(), 'child');
  rows.target.origin = undefined;
  assert.equal(child(), null);
  add('target', 'continuable');
  assert.equal(child(), null, 'a replacement binding is a new authority');
});

test('a child selection uses its own directory without writing a shared effort preference', async () => {
  const selected = { provider: 'custom', model: 'opaque', reasoningEffort: 'high' };
  const controller = { select: async value => ({ ok: true, value }) };
  const result = await selectAndRemember(controller, null, selected, { ...selected, reasoningEffort: 'low' }, model('opaque'));
  assert.equal(result.value, selected);
});

test('selector respects native slot ownership and binds the optional teamwork Remote to root Sessions only', async () => {
  let descriptor;
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, { window: { __ModuleLoader__: { load: value => { descriptor = value; } } } });
  const plugin = descriptor.factory(name => {
    assert.ok(name === 'react' || name === 'react-dom');
    return { createElement() { throw new Error('No UI rendering in these registration tests'); } };
  });
  const effects = [];
  const calls = [];
  const services = {};
  let declaration;
  let removals = 0;
  const ctx = {
    effect(start) { const dispose = start(); effects.push(dispose); return dispose; },
    locale: { register(ns, dictionaries) { assert.equal(ns, 'local-provider-model-picker'); assert.ok(dictionaries.en); return () => {}; }, bind: () => () => '' },
    inject(dependencies, install) { assert.ok(dependencies.includes('modelDirectories') && dependencies.includes('sessions')); install(ctx); },
    get(name) {
      assert.ok(['modelDirectories', 'sessions', 'remote:agentTeams', 'remote.agentTeams', 'configForms'].includes(name), `unexpected service: ${name}`);
      return services[name];
    },
    slots: {
      inject(name, install) { assert.equal(name, 'conversation.input.model'); effects.push(install()); },
      register(options, component) { declaration = options; assert.equal(typeof component, 'function'); return () => { removals++; }; },
    },
  };
  plugin.apply(ctx);
  assert.equal(declaration, undefined, 'no directory: leave the original selector alone');
  services.modelDirectories = { directoryFor: id => ({ id }) };
  plugin.apply(ctx);
  assert.equal(declaration, undefined, 'no public routing service: leave the original selector alone');
  const { add, sessions, rows } = sessionsFixture();
  for (const sessionId of ['root', 'session-a', 'session-b']) add(sessionId);
  add('child', 'continuable');
  services.sessions = sessions;
  plugin.apply(ctx);
  assert.equal(declaration.priority, -1000);
  assert.equal(declaration.children, undefined, 'native child declarations have a different owner');
  const noTeam = declaration.inject('root');
  assert.equal(noTeam.setTeamEnabled, undefined);
  assert.equal(noTeam.controller.id, 'root');
  assert.deepEqual(Object.keys(noTeam).sort(), ['controller', 'currentMode', 'locale', 'pickerGroups']);
  services['remote.agentTeams'] = { setEnabled: async (...args) => {
    calls.push(args);
    return { ok: args[1] };
  } };
  const a = declaration.inject('session-a');
  const b = declaration.inject('session-b');
  assert.equal(calls.length, 0, 'mounting never toggles the board');
  assert.equal((await a.setTeamEnabled(true)).ok, true);
  assert.equal((await b.setTeamEnabled(false)).ok, false);
  assert.deepEqual(calls, [['session-a', true], ['session-b', false]]);
  const child = declaration.inject('child');
  assert.equal(child.currentMode(), 'child');
  assert.equal(child.controller.id, 'child');
  assert.equal(await child.setTeamEnabled(true, true), undefined);
  rows['session-a'].origin = 'subagent';
  assert.equal(await a.setTeamEnabled(true, true), undefined);
  rows['session-a'].origin = undefined;
  assert.equal(calls.length, 2);
  services['remote:agentTeams'] = services['remote.agentTeams'];
  let defaults = 0;
  services.configForms = { get() { defaults++; throw new Error('unexpected default write'); } };
  const modern = declaration.inject('root');
  assert.equal(await declaration.inject('child').setTeamEnabled(true, true), undefined);
  const result = modern.setTeamEnabled(true, true);
  rows.root.origin = 'subagent';
  assert.equal((await result).defaultSaved, false, 'a newly discovered child cannot save a root default');
  assert.equal(defaults, 0);
  const teams = services['remote.agentTeams'];
  delete services['remote.agentTeams'];
  assert.equal(await a.setTeamEnabled(true), undefined);
  services['remote.agentTeams'] = teams;
  for (const dispose of effects.reverse()) dispose?.();
  assert.equal(await b.setTeamEnabled(true), undefined);
  assert.equal(calls.length, 3, 'stale controls do not dispatch');
  assert.equal(removals, 1);
});

test('compact composer uses a bounded current model name instead of an icon', async () => {
  const artifact = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  // Check the shipped Client artifact, not just the editable style file.
  const css = JSON.parse(artifact.match(/const CSS = (.+);\n/)[1]);
  const compact = css.match(/\.pmc-trigger-text-compact\s*\{([^}]+)\}/)?.[1];
  assert.ok(compact, 'the compact model label has its own style rule');
  assert.match(compact, /display:\s*var\(--dsh-composer-model-icon-display,\s*none\)/);
  assert.match(compact, /max-inline-size:\s*min\(16ch,\s*25cqi\)/);
  assert.match(css, /\.pmc-trigger-text,\s*\.pmc-trigger-effort\s*\{[^}]*text-overflow:\s*ellipsis/);
  assert.match(css, /\.pmc-trigger-text-full,\s*\.pmc-trigger-effort\s*\{[^}]*display:\s*var\(--dsh-composer-model-text-display,\s*block\)/);
  assert.match(css, /\.pmc-model\[aria-checked="true"\] \.pmc-model-name\s*\{[^}]*white-space:\s*normal/);
  assert.match(artifact, /const compactLabel = currentChoice\?\.model\.name \|\| label/);
  assert.match(artifact, /className: 'pmc-trigger-text pmc-trigger-text-full' \}, label/);
  assert.match(artifact, /className: 'pmc-trigger-text pmc-trigger-text-compact' \}, compactLabel/);
  assert.doesNotMatch(artifact, /\bpmc-trigger-icon\b/);
});

test('compact composer retains model and account-pool badges with bounded one-line labels', async () => {
  const artifact = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  const css = JSON.parse(artifact.match(/const CSS = (.+);\n/)[1]);
  assert.match(css, /\.pmc-badge\s*\{\s*display:\s*inline-block;[^}]*white-space:\s*nowrap;[^}]*text-overflow:\s*ellipsis/);
  assert.doesNotMatch(css, /\.pmc-trigger[^{}]*\.pmc-(?:badge|pool-tag)\s*\{[^}]*\bdisplay\s*:/, 'badges must not inherit the hide-text rule');
  assert.match(css, /\.pmc-trigger > \.pmc-badge\s*\{[^}]*flex:\s*0 1 auto;[^}]*max-width:\s*min\(96px,\s*22cqi\)/);
  assert.match(css, /\.pmc-trigger > \.pmc-pool-tag\s*\{[^}]*max-width:\s*min\(154px,\s*28cqi\)/);
  assert.match(artifact, /poolTag\(currentProvider\),\s*badge\(currentModel, currentBadge\),\s*h\('span', \{ className: 'pmc-trigger-text pmc-trigger-text-full'/);
  assert.match(artifact, /'aria-label': \[aria, currentBadge, effortName, teamLabel\]/);
});

test('shipped controls use DSH menu material, native switch and shared effort inset', async () => {
  const artifact = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  const css = JSON.parse(artifact.match(/const CSS = (.+);\n/)[1]);
  assert.equal(css, await readFile(new URL('../src/picker.css', import.meta.url), 'utf8'), 'rebuild after CSS edits');
  assert.match(css, /--dsw-menu-surface-fill/);
  assert.match(css, /backdrop-filter: var\(--dsw-menu-backdrop-filter\)/);
  assert.match(css, /\.pmc-team-switch\[aria-checked="true"\] \.pmc-switch-track \{ background: var\(--dsw-alias-brand-primary\)/);
  assert.match(css, /\.pmc-segments \.pmc-range \{[^}]*width: calc\(100% - 2 \* var\(--pmc-inset\)\)/);
  assert.match(css, /\.pmc-step \{[^}]*font-size: 12px/);
  assert.match(artifact, /const inset = 3;/);
  assert.match(artifact, /'aria-valuetext': value.name/);
  assert.match(artifact, /'--pmc-hit': segmented \? `\$\{innerWidth \/ count\}px`/);
  assert.match(artifact, /'data-team': showTeam \? '' : undefined/);
  assert.match(artifact, /'aria-busy': busy \|\| loading/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@media \(forced-colors: active\)/);
});

test('the picker keeps DSH’s scrollbar skin on both axes and a larger drag target', async () => {
  const css = await readFile(new URL('../src/picker.css', import.meta.url), 'utf8');
  const panel = css.match(/^\.pmc-panel\s*\{([^}]+)\}/m)[1];
  assert.match(panel, /--dsh-scrollbar-width: 8px/);
  assert.match(panel, /--dsh-scrollbar-thumb-border: 2px/);
  assert.doesNotMatch(css, /^\s*scrollbar-(?:width:\s*thin|color:)/m, 'Chromium drops the themed thumb when standard scrollbar properties are set');
});

test('package display resources are complete and the bundle does not pin DSH', async () => {
  const root = new URL('../', import.meta.url);
  const load = async path => readFile(new URL(path, root), 'utf8');
  const manifest = JSON.parse(await load('package.json'));
  assert.equal(manifest.engines?.dsh, undefined);
  assert.equal(manifest.dependencies, undefined);
  assert.ok(manifest.dsh.client.inject.every(name => name.startsWith('@deepseek-ai/dsh-')));
  for (const key of ['.', './client', './icon']) assert.ok((await stat(new URL(manifest.exports[key], root))).isFile());
  const en = JSON.parse(await load('locale/en.json'));
  const zh = JSON.parse(await load('locale/zh.json'));
  assert.deepEqual(Object.keys(en.ui).sort(), Object.keys(zh.ui).sort());
  for (const locale of [en, zh]) {
    assert.ok(locale.meta.title.length > 3);
    assert.ok(locale.meta.description.length > 20);
    assert.ok(!Object.keys(locale.ui).some(key => key.startsWith('search.')), 'the search field was removed');
    assert.ok(locale.ui['effort.label']);
    assert.ok(locale.ui['trigger.team']);
    assert.ok(locale.ui['status.savingTeam']);
    assert.ok(locale.ui['action.previous'] && locale.ui['action.next']);
    for (const key of ['title', 'description', 'descriptionDefault', 'confirm', 'cancel', 'warning', 'warningDefault', 'failed', 'defaultFailed', 'noResult']) {
      assert.ok(locale.ui[`board.${key}`]);
    }
  }
  const artifact = await load('client.js');
  for (const path of ['src/layout.js', 'src/session.js', 'src/team.js', 'src/picker.js']) {
    assert.ok(artifact.includes((await load(path)).replace(/^export /gm, '')), `rebuild client.js after changing ${path}`);
  }
  assert.doesNotMatch(artifact, /decodeURIComponent|\.rpc\b|\bfetch\(|\.id\.(?:slice|split|indexOf|startsWith)\(/);
  assert.match(artifact, /useRemoteAccess\?\.\('settings\/mutate'\) === true/);
  assert.match(artifact, /useAccess\?\.\('subagents\/selectModelByUser'\)/);
  assert.match(artifact, /useAccess\?\.\('session\/selectModel'\)/);
  assert.match(artifact, /useRemoteAccess\?\.\('models\/catalog'\)/);
  assert.match(artifact, /const hasBoard = mode === 'root'/);
  assert.match(artifact, /const effortMemory = mode === 'root' \? props\.effortMemory : null/);
  assert.match(artifact, /const Portal = props\.useDocumentPortal\?\.\(\)/);
  assert.match(artifact, /Portal \? h\(Portal, null, panel\)/);
  assert.doesNotMatch(artifact, /\bdocument\.(body|activeElement|addEventListener)|\.remote\.session\.selectModel/);
  assert.match(artifact, /result.defaultSaved === false\) setTeamFailure\(t\('board.defaultFailed'\)\)/);
  assert.deepEqual(JSON.parse(artifact.match(/const DICTIONARIES = (.+);\n/)[1]), { en: en.ui, zh: zh.ui });
  assert.match(artifact, /'data-pmc-option': ''/, 'route IDs stay out of the DOM');
  assert.match(artifact, /id: "@local\/provider-model-picker"/);
  const imports = [...artifact.matchAll(/require\(['"]([^'"]+)['"]\)/g)].map(match => match[1]);
  assert.deepEqual(imports, ['react', 'react-dom']);
  assert.ok(!/\.pmc-search\b/.test(artifact), 'no search control is rendered');
  assert.ok(!/search\.(placeholder|clear)/.test(artifact), 'no search strings remain');
  assert.match(artifact, /className: 'pmc-effort'/, 'the effort slider sits below the model selector');
  assert.match(artifact, /className: 'pmc-range'/);
  assert.match(artifact, /effortMemory\?\.get\(choice\.key\)/);
  assert.match(artifact, /data-selection-focus/);
  assert.doesNotMatch(await load('src/picker.css'), /#[\da-f]{3,8}\b|rgba?\(/i);
  assert.match(await load('icon.svg'), /<svg[^>]+viewBox="0 0 64 64"/);
});

test('localized catalog pool badge moves to the heading once; other badges stay on their rows', () => {
  const shared = { ...model('p1', 'GPT 6'), badge: { text: { zh: '账户池', en: 'Account pool' }, tone: 'info' } };
  const other = { ...model('p2', 'Account Pool · GPT 7'), badge: { text: { zh: '试用', en: 'Preview' }, tone: 'success' } };
  for (const language of ['en', 'zh-CN', 'de']) {
    const [column] = buildColumns([group('a', 'Gateway', [shared, other])], { language });
    assert.equal(column.providers.length, 1);
    const [pool] = column.providers;
    assert.equal(pool.isPool, true);
    assert.equal(pool.name, 'Gateway');
    assert.deepEqual(pool.models.map(m => badgeText(m, language)), ['', language === 'zh-CN' ? '试用' : 'Preview']);
    assert.equal(pool.models[1].badge.tone, 'success');
    assert.equal(badgeText(shared), 'Account pool', 'original badge is still in the shared directory');
  }
});

test('a provider pool label applies only to unprefixed models without adding a route', () => {
  const flash = { ...model('deepseek-flash'), badge: { tone: 'info', text: '1214' } };
  const columns = buildColumns([
    group('g', '账号池 · Google', [model('g1', 'Gemini 4'), model('g2', 'A · Gemini')]),
    group('deepseek-account', 'DeepSeek', [flash]),
  ]);
  const rows = flattenColumns(columns);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.filter(row => row.provider.isPool).map(row => [row.provider.name, row.model.id]), [['Google', 'g1']]);
  assert.equal(rows.find(row => row.model.id === flash.id).model.badge.text, '1214');
});

test('shared, pool and individual routes remain separate even with the same provider and model name', () => {
  const columns = buildColumns([group('g', 'Gateway', [
    model('unrelated:1', 'Gemini 4'), model('second', '账号池 · Gemini 4'),
    model('custom/3', 'A · Gemini 4'), model('fourth', 'B · Gemini 4'),
  ])]);
  assert.equal(columns.length, 1);
  assert.equal(columns[0].id, 'google');
  assert.deepEqual(columns[0].providers.map(p => [p.name, p.isPool, p.ordinal]), [
    ['Gateway', false, null], ['Gateway', true, null], ['A', false, null], ['B', false, null],
  ]);
  const rows = flattenColumns(columns);
  assert.equal(countSources(rows), 4);
  assert.ok(rows.every(row => row.model.name === 'Gemini 4'));
  assert.deepEqual(rows.map(row => selectionFor(row.provider.id, row.model, null)), [
    { provider: 'g', model: 'unrelated:1' }, { provider: 'g', model: 'second' },
    { provider: 'g', model: 'custom/3' }, { provider: 'g', model: 'fourth' },
  ]);
});
