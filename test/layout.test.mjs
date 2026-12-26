import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import vm from 'node:vm';
import {
  buildColumns, columnPage, countSources, createEffortMemory, desiredPanelHeight, dragAxis, effortFits, effortPercent, effortPositions,
  familyOf, firstVisibleColumn, flattenColumns, horizontalWheelDelta, modelKey, moveHighlight, panelGeometry, poolTagText,
  providerTitle, selectAndRemember, selectionFor, teamToggleAction, visibleColumns,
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

test('same-named providers get stable visible ordinals', () => {
  const data = [group('a', 'API', [model('gpt-a')]), group('b', 'API', [model('gpt-b')])];
  assert.deepEqual(buildColumns(data)[0].providers.map(provider => provider.ordinal), [1, 2]);
});

const accountId = (account, id) => `~account:${encodeURIComponent(account)}:${encodeURIComponent(id)}`;
const accountEntry = (account, id, label, name = id) => ({ id: accountId(account, id), name: `${label} · ${name}` });

test('subscription account routes split into their own provider headings', () => {
  const account = '["71b477ca-d28a-40a1-af6a-425769f8b8b0","user","user-0WhzeLwZoU1ihn3UGpqBPL2R"]';
  const group = {
    id: 'openai-codex', name: 'ChatGPT (Codex)', models: [
      model('gpt-6.1-sol', 'GPT-6.1-Sol'),
      accountEntry(account, 'gpt-6.1-sol', 'Zya0', 'GPT-6.1-Sol'),
      model('gpt-6-astra', 'GPT-6-Astra'),
      accountEntry(account, 'gpt-6-astra', 'Zya0', 'GPT-6-Astra'),
    ],
  };
  const [column] = buildColumns([group]);
  assert.equal(column.id, 'openai');
  assert.deepEqual(column.providers.map(provider => provider.name), ['ChatGPT (Codex)', 'Zya0']);
  // Both headings route through the same provider; only the model ids differ.
  assert.deepEqual(column.providers.map(provider => provider.id), ['openai-codex', 'openai-codex']);
  assert.deepEqual(column.providers[0].models.map(item => item.name), ['GPT-6.1-Sol', 'GPT-6-Astra']);
  assert.deepEqual(column.providers[1].models.map(item => item.name), ['GPT-6.1-Sol', 'GPT-6-Astra']);
  assert.deepEqual(column.providers[1].models.map(item => item.id), [accountId(account, 'gpt-6.1-sol'), accountId(account, 'gpt-6-astra')]);
  assert.notEqual(column.providers[0].key, column.providers[1].key);
  assert.equal(column.providers[1].ordinal, null);
  const choice = flattenColumns([column]).find(entry => entry.model.id.startsWith('~account:'));
  assert.deepEqual(selectionFor(choice.provider.id, choice.model, null), { provider: 'openai-codex', model: accountId(account, 'gpt-6.1-sol') });
});

test('account-only sources keep duplicate models and their reasoning capabilities independent', () => {
  const provider = 'openai-codex';
  const id = 'gpt-6.1-sol';
  const name = 'GPT-6.1-Sol';
  const personal = accountEntry('personal', id, 'Personal', name);
  const work = accountEntry('work', id, 'Work', name);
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
  const entry = { id: accountId('acct', 'gpt-6.1-sol'), name: 'Claude Zya0 · GPT-6.1-Sol' };
  const columns = buildColumns([group('openai-codex', 'ChatGPT (Codex)', [entry])]);
  assert.equal(columns.length, 1);
  assert.equal(columns[0].id, 'openai');
  assert.equal(columns[0].providers[0].name, 'Claude Zya0');
  assert.deepEqual(columns[0].providers[0].models.map(item => item.name), ['GPT-6.1-Sol']);
});

test('account labels fall back to the account id without a name prefix', () => {
  const entry = { id: accountId('acct', 'gpt-6.1-sol'), name: 'GPT-6.1-Sol' };
  const [column] = buildColumns([group('openai-codex', 'ChatGPT (Codex)', [entry])]);
  assert.deepEqual(column.providers.map(provider => provider.name), ['acct']);
  assert.deepEqual(column.providers[0].models.map(item => item.name), ['GPT-6.1-Sol']);
});

test('malformed account routes stay in the provider list', () => {
  const values = [
    { id: '~account:no-separator', name: 'Weird' },
    { id: '~account:%E0%A4%A:model', name: 'Broken encoding' },
    { id: '~account::model', name: 'Empty account' },
  ];
  const [column] = buildColumns([group('openai-codex', 'ChatGPT (Codex)', values)]);
  assert.equal(column.providers.length, 1);
  assert.deepEqual(column.providers[0].models.map(item => item.id), values.map(item => item.id));
  assert.deepEqual(column.providers[0].models.map(item => item.name), ['Weird', 'Broken encoding', 'Empty account']);
});

test('duplicate account labels number only inside their column', () => {
  const one = accountEntry('acct-1', 'gpt-6.1-sol', 'Zya0');
  const two = accountEntry('acct-2', 'gpt-6.1-sol', 'Zya0');
  const [column] = buildColumns([group('openai-codex', 'ChatGPT (Codex)', [one, two])]);
  assert.deepEqual(column.providers.map(provider => provider.name), ['Zya0', 'Zya0']);
  assert.deepEqual(column.providers.map(provider => provider.ordinal), [1, 2]);
});

test('one account routing several maker columns is not numbered in either', () => {
  const group = {
    id: 'copilot', name: 'GitHub Copilot', models: [
      accountEntry('acct', 'gpt-6', 'Zya0', 'GPT 6'),
      accountEntry('acct', 'gemini-pro', 'Zya0', 'Gemini Pro'),
    ],
  };
  const columns = buildColumns([group]);
  assert.deepEqual(columns.map(column => column.id), ['openai', 'google']);
  for (const column of columns) assert.deepEqual(column.providers.map(provider => [provider.name, provider.ordinal]), [['Zya0', null]]);
  assert.equal(countSources(flattenColumns(columns)), 1);
});

test('routing pair keys cannot collide on separators', () => {
  assert.notEqual(modelKey('a/b', 'c'), modelKey('a', 'b/c'));
  assert.notEqual(modelKey('~account:one', 'gpt'), modelKey('~account:two', 'gpt'));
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
  const spec = model(accountId('one', 'gpt'), 'GPT', { defaultEffort: 'medium', efforts: [{ id: 'medium' }, { id: 'high' }] });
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
  for (const id of ['gpt', accountId('two', 'gpt'), '~pool:gpt']) assert.equal(reopened.get(modelKey(provider, id)), undefined);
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
  assert.equal(desiredPanelHeight([], false, false), 240);
  assert.ok(desiredPanelHeight(one, false, false) >= 240);
  assert.ok(desiredPanelHeight(many, false, false) > desiredPanelHeight(one, false, false));
  assert.ok(desiredPanelHeight(many, true, true) >= desiredPanelHeight(many, true, false));
  assert.equal(desiredPanelHeight(many, true, true), 540);
});

test('a provider heading the column already names costs no height', () => {
  const tall = buildColumns([group('a', 'A', Array.from({ length: 6 }, (_, index) => model(`m${index}`, `M ${index}`)))]);
  assert.equal(desiredPanelHeight(tall, false, false, () => true), desiredPanelHeight(tall, false, false) - 28);
  const wide = desiredPanelHeight(tall, true, false);
  assert.equal(desiredPanelHeight(tall, true, false, undefined, true), wide, 'the board and effort share the desktop bar');
  const narrow = desiredPanelHeight(tall, true, false, undefined, true, true);
  assert.ok(narrow > wide);
  assert.ok(desiredPanelHeight(tall, true, false, undefined, true, true, true) > narrow);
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

test('selector respects native slot ownership and binds the optional teamwork Remote to each Session', async () => {
  let descriptor;
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, { window: { __ModuleLoader__: { load: value => { descriptor = value; } } } });
  const plugin = descriptor.factory(name => {
    assert.ok(name === 'react' || name === 'react-dom');
    return { createElement() { throw new Error('No UI rendering in these registration tests'); } };
  });
  const effects = [];
  const calls = [];
  const services = { modelDirectories: { directoryFor: id => ({ id }) } };
  let declaration;
  let removals = 0;
  const ctx = {
    effect(start) { const dispose = start(); effects.push(dispose); return dispose; },
    locale: { register(ns, dictionaries) { assert.equal(ns, 'local-provider-model-picker'); assert.ok(dictionaries.en); return () => {}; }, bind: () => () => '' },
    inject(dependencies, install) { assert.ok(dependencies.includes('modelDirectories')); install(ctx); },
    get: name => services[name],
    slots: {
      inject(name, install) { assert.equal(name, 'conversation.input.model'); effects.push(install()); },
      register(options, component) { declaration = options; assert.equal(typeof component, 'function'); return () => { removals++; }; },
    },
  };
  plugin.apply(ctx);
  assert.equal(declaration.priority, -1000);
  assert.equal(declaration.children, undefined, 'native child declarations have a different owner');
  const noTeam = declaration.inject('root');
  assert.equal(noTeam.setTeamEnabled, undefined);
  assert.equal(noTeam.controller.id, 'root');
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
  for (const dispose of effects.reverse()) dispose?.();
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
  assert.match(artifact, /poolTag\(currentProvider, true\),\s*badge\(currentModel, currentBadge\),\s*h\('span', \{ className: 'pmc-trigger-text pmc-trigger-text-full'/);
  assert.match(artifact, /'aria-label': \[aria, currentBadge, effortName\]/);
});

test('package display resources and baseline-only bundle are complete', async () => {
  const root = new URL('../', import.meta.url);
  const load = async path => readFile(new URL(path, root), 'utf8');
  const manifest = JSON.parse(await load('package.json'));
  for (const key of ['.', './client', './icon']) assert.ok((await stat(new URL(manifest.exports[key], root))).isFile());
  const en = JSON.parse(await load('locale/en.json'));
  const zh = JSON.parse(await load('locale/zh.json'));
  assert.deepEqual(Object.keys(en.ui).sort(), Object.keys(zh.ui).sort());
  for (const locale of [en, zh]) {
    assert.ok(locale.meta.title.length > 3);
    assert.ok(locale.meta.description.length > 20);
    assert.ok(!Object.keys(locale.ui).some(key => key.startsWith('search.')), 'the search field was removed');
    assert.ok(locale.ui['effort.label']);
    assert.ok(locale.ui['action.previous'] && locale.ui['action.next']);
    for (const key of ['title', 'description', 'confirm', 'cancel', 'warning', 'failed', 'noResult']) {
      assert.ok(locale.ui[`board.${key}`]);
    }
  }
  const artifact = await load('client.js');
  assert.match(artifact, /id: "@local\/provider-model-picker"/);
  const imports = [...artifact.matchAll(/require\(['"]([^'"]+)['"]\)/g)].map(match => match[1]);
  assert.deepEqual(imports, ['react', 'react-dom']);
  assert.ok(!/\.pmc-search\b/.test(artifact), 'no search control is rendered');
  assert.ok(!/search\.(placeholder|clear)/.test(artifact), 'no search strings remain');
  assert.match(artifact, /className: 'pmc-effort'/, 'the effort slider sits below the model selector');
  assert.match(artifact, /className: 'pmc-range'/);
  assert.match(artifact, /effortMemory\.get\(choice\.key\)/);
  assert.match(artifact, /data-selection-focus/);
  assert.doesNotMatch(await load('src/picker.css'), /#[\da-f]{3,8}\b|rgba?\(/i);
  assert.match(await load('icon.svg'), /<svg[^>]+viewBox="0 0 64 64"/);
});

test('only a confirmed account extends the pool badge, using a compact email or alias', () => {
  assert.equal(poolTagText('账号池', null), '账号池');
  assert.equal(poolTagText('账号池', 'alice@example.org'), '账号池 · alice');
  assert.equal(poolTagText('账号池', '工作号'), '账号池 · 工作号');
});

test('a pool is marked once in the heading without changing account aliases', () => {
  const [column] = buildColumns([group('codex', 'ChatGPT', [
    model('~pool:gpt-6', '账号池 · GPT 6'),
    accountEntry('one', 'gpt-6', 'Work', 'GPT 6'),
  ])], { poolLabel: '账号池' });
  assert.equal(providerTitle(column.providers[0], '账号池'), 'ChatGPT');
  assert.equal(providerTitle(column.providers[1], '账号池'), 'Work');
  assert.equal(providerTitle({ name: '账号池 · 私人', isPool: false }, '账号池'), '账号池 · 私人');
  assert.equal(providerTitle({ name: 'Account Pool · ChatGPT', isPool: true }, 'Account Pool'), 'ChatGPT');
});

test('native pool tag follows only the shared model without adding a route or replacing an existing badge', () => {
  const flash = { ...model('deepseek-flash'), badge: { tone: 'info', text: '1214' } };
  const columns = buildColumns([
    group('antigravity', '账号池 · Google Antigravity', [model('gemini-4-hydrogen'), accountEntry('a', 'gemini-4-hydrogen', 'A', 'Gemini')]),
    group('deepseek-account', 'DeepSeek', [flash]),
  ]);
  const rows = flattenColumns(columns);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.filter(row => row.provider.isPool).map(row => [row.provider.name, row.model.id]), [['Google Antigravity', 'gemini-4-hydrogen']]);
  assert.equal(rows.find(row => row.model.id === flash.id).model.badge.text, '1214');
});

test('pool routes (~pool:) group into their own pool heading', () => {
  const columns = buildColumns([group('antigravity', 'Google Antigravity', [
    model('gemini-4-hydrogen', 'Gemini 4 Hydrogen'),
    { id: '~pool:gemini-4-hydrogen', name: '账号池 · Gemini 4 Hydrogen' },
    accountEntry('a@example.com', 'gemini-4-hydrogen', 'a@example.com', 'Gemini 4 Hydrogen'),
    accountEntry('b@example.com', 'gemini-4-hydrogen', 'b@example.com', 'Gemini 4 Hydrogen'),
  ])], { poolLabel: '账号池' });
  assert.equal(columns.length, 1);
  assert.equal(columns[0].id, 'google');
  assert.deepEqual(columns[0].providers.map(p => p.name), [
    'Google Antigravity',
    '账号池 · Google Antigravity',
    'a@example.com',
    'b@example.com',
  ]);
  assert.deepEqual(columns[0].providers[1].models.map(m => [m.id, m.name]), [
    ['~pool:gemini-4-hydrogen', 'Gemini 4 Hydrogen'],
  ]);
});
