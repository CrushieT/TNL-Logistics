import test from 'node:test';
import assert from 'node:assert/strict';
import { mountScreen, loadProductionModule } from './previewHarness.mjs';

function collectTexts(node) {
  if (node == null || typeof node === 'boolean') return [];
  if (typeof node === 'string' || typeof node === 'number') return [String(node)];
  if (Array.isArray(node)) return node.flatMap(collectTexts);
  if (typeof node === 'object') return collectTexts(node.props?.children);
  return [];
}

function collectNodes(node) {
  if (Array.isArray(node)) return node.flatMap(collectNodes);
  if (!node || typeof node !== 'object') return [];
  return [node, ...collectNodes(node.props?.children)];
}

function renderProductionComponent(relativePath, props, { width = 1280, height = 800 } = {}) {
  const slots = [];
  let cursor = 0;
  const react = {
    createElement: (type, nodeProps, ...children) => ({
      type,
      props: { ...(nodeProps || {}), children: children.length <= 1 ? children[0] : children },
    }),
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], (value) => { slots[index] = value; }];
    },
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
  };
  const native = {
    View: 'View',
    Text: 'Text',
    ScrollView: 'ScrollView',
    Pressable: 'Pressable',
    Platform: { OS: 'web' },
    StyleSheet: {
      create: (styles) => styles,
      flatten: (style) => (Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style || {}),
    },
    useWindowDimensions: () => ({ width, height }),
  };
  const theme = {
    colors: {
      ink: '#111',
      inkSoft: '#444',
      inkFaint: '#777',
      inkMuted: '#666',
      surface: '#fff',
      canvas: '#f7f7f7',
      border: '#ddd',
      accent: '#f60',
      success: '#16a34a',
      danger: '#dc2626',
    },
    fonts: { sans: 'sans', mono: 'mono' },
    spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 },
    radius: { xs: 2, sm: 4, md: 8 },
    type: { label: {}, body: {}, bodySmall: {} },
  };
  const Component = loadProductionModule(relativePath, (dependency) => {
    if (dependency === 'react') return { __esModule: true, default: react, ...react };
    if (dependency === 'react-native') return native;
    if (dependency.endsWith('/theme') || dependency === '../../theme' || dependency === '../../../theme') {
      return theme;
    }
    return { __esModule: true, default: dependency.split('/').at(-1) };
  }).default;
  return Component(props);
}

test('ComparisonBars formats large axis ticks compactly with K/M suffixes', () => {
  const treeK = renderProductionComponent('../src/components/common/ComparisonBars.js', {
    rows: [{ label: 'Billed', value: 350000, color: '#111' }],
    axisMax: 400000,
    axisSteps: 4,
  });
  const textsK = collectTexts(treeK);
  assert.ok(textsK.includes('100K'));
  assert.ok(textsK.includes('400K'));

  const treeM = renderProductionComponent('../src/components/common/ComparisonBars.js', {
    rows: [{ label: 'Billed', value: 1500000, color: '#111' }],
    axisMax: 2000000,
    axisSteps: 4,
  });
  const textsM = collectTexts(treeM);
  assert.ok(textsM.includes('1.5M'));
  assert.ok(textsM.includes('2M'));
});

test('ChargesVsCollectedChart formats compact Y-axis ticks for large client revenue', () => {
  const tree = renderProductionComponent('../src/features/reports/components/ChargesVsCollectedChart.js', {
    clientRevenue: [
      { clientName: 'Alpha Trading', totalBilled: 1500000, totalPaid: 1000000 },
      { clientName: 'Beta Supply', totalBilled: 250000, totalPaid: 125000 },
    ],
  });
  const texts = collectTexts(tree);
  assert.ok(texts.includes('Alpha'));
  assert.ok(texts.some((t) => /M$|K$/.test(t)));
});

test('ReportsKpiBar adapts KPI value typography for compact laptops vs wide monitors', () => {
  const kpis = {
    totalBilled: 1250000,
    totalCollected: 980000,
    outstandingReceivable: 270000,
    collectionRatePercent: 78.4,
    totalShipments: 42,
  };
  const compactTree = renderProductionComponent(
    '../src/features/reports/components/ReportsKpiBar.js',
    { kpis },
    { width: 1280, height: 720 },
  );
  const wideTree = renderProductionComponent(
    '../src/features/reports/components/ReportsKpiBar.js',
    { kpis },
    { width: 1470, height: 900 },
  );

  const compactStyles = collectNodes(compactTree)
    .filter((n) => n.type === 'Text')
    .flatMap((n) => (Array.isArray(n.props?.style) ? n.props.style : [n.props?.style]))
    .filter(Boolean);
  const wideStyles = collectNodes(wideTree)
    .filter((n) => n.type === 'Text')
    .flatMap((n) => (Array.isArray(n.props?.style) ? n.props.style : [n.props?.style]))
    .filter(Boolean);

  assert.ok(compactStyles.some((s) => s.fontSize === 19));
  assert.ok(wideStyles.every((s) => s.fontSize !== 19));
});

for (const screenName of ['shipments/index', 'vehicles', 'clients/index', 'waybills/index', 'payments']) {
  test(`${screenName}: mounts and settles cleanly`, async () => {
    const screen = mountScreen(screenName);
    await screen.flush();
    assert.ok(screen.text().length > 0);
    screen.unmount();
  });
}

test('ClientProfileScreen handleBackToClients clears section route and pushes /clients without recursion', () => {
  const routes = [];
  const clearedSections = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
    useCallback: fn => fn,
    useEffect: () => {},
  };
  const native = {
    View: 'View', Text: 'Text', Pressable: 'Pressable', ScrollView: 'ScrollView',
    ActivityIndicator: 'ActivityIndicator', Switch: 'Switch', TextInput: 'TextInput',
    useWindowDimensions: () => ({ width: 1280, height: 800 }),
    StyleSheet: { create: s => s },
  };
  const Screen = loadProductionModule('../src/app/clients/[id].js', dependency => {
    if (dependency === 'react') return { __esModule: true, default: react, ...react };
    if (dependency === 'react-native') return native;
    if (dependency === 'expo-router') return {
      useRouter: () => ({ push: route => routes.push(route) }),
      useLocalSearchParams: () => ({ id: 'CLT-1' }),
    };
    if (dependency.endsWith('navigationState.mjs')) return {
      clearSectionRoute: route => clearedSections.push(route),
    };
    if (dependency.endsWith('/theme')) return { colors: {}, fonts: {}, spacing: {}, radius: {}, type: {} };
    return { __esModule: true, default: dependency.split('/').at(-1) };
  }).default;

  const tree = Screen();
  const pressables = collectNodes(tree).filter(n => n.type === 'Pressable');
  assert.ok(pressables.length > 0);
  const backPressable = pressables[0];
  assert.doesNotThrow(() => {
    backPressable.props.onPress();
  });
  assert.deepEqual(clearedSections, ['/clients']);
  assert.deepEqual(routes, ['/clients']);
});

test('ClientProfileScreen renders 3-row financial ledger with row-based layout and dividers', () => {
  const clientState = {
    id: 'CLT-1',
    clientId: 'LT-CL-0001',
    name: 'Sample Client',
    totalCharges: 1694182.45,
    totalPaid: 740634.95,
    outstandingBalance: 953547.5,
  };
  let stateIndex = 0;
  const stateValues = [clientState, false, false, false, false, '', false, ''];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState: initial => {
      const idx = stateIndex++;
      return [stateValues[idx] !== undefined ? stateValues[idx] : initial, () => {}];
    },
    useCallback: fn => fn,
    useEffect: () => {},
  };
  const native = {
    View: 'View', Text: 'Text', Pressable: 'Pressable', ScrollView: 'ScrollView',
    ActivityIndicator: 'ActivityIndicator', Switch: 'Switch', TextInput: 'TextInput',
    useWindowDimensions: () => ({ width: 1280, height: 800 }),
    StyleSheet: { create: s => s },
  };
  const Screen = loadProductionModule('../src/app/clients/[id].js', dependency => {
    if (dependency === 'react') return { __esModule: true, default: react, ...react };
    if (dependency === 'react-native') return native;
    if (dependency === 'expo-router') return { useRouter: () => ({ push: () => {} }), useLocalSearchParams: () => ({ id: 'CLT-1' }) };
    if (dependency.endsWith('navigationState.mjs')) return { clearSectionRoute: () => {} };
    if (dependency.endsWith('/theme')) return { colors: {}, fonts: {}, spacing: {}, radius: {}, type: {} };
    return { __esModule: true, default: dependency.split('/').at(-1) };
  }).default;

  const tree = Screen();
  const textNodes = collectNodes(tree);
  const nodeText = n => Array.isArray(n.props?.children) ? n.props.children.join('') : n.props?.children;
  const findText = label => textNodes.find(n => nodeText(n) === label);

  assert.ok(findText('TOTAL CHARGES'), 'TOTAL CHARGES label must exist');
  assert.ok(findText('PAID'), 'PAID label must exist');
  assert.ok(findText('OUTSTANDING'), 'OUTSTANDING label must exist');

  assert.ok(findText('₱1,694,182.45'), 'Total charges formatted with 2 decimal precision');
  assert.ok(findText('₱740,634.95'), 'Paid formatted with 2 decimal precision');
  assert.ok(findText('₱953,547.50'), 'Outstanding formatted with 2 decimal precision');
});

test('ClientsScreen financial columns have dedicated padding and minimum widths for large numbers', async () => {
  const screen = mountScreen('clients/index', {
    clients: async () => [{
      id: 'CLT-1',
      clientCode: 'CLT-001',
      companyName: 'Acme Logistics',
      contactPerson: 'John Doe',
      contactNumber: '09123456789',
      pricingTier: 'PLATINUM',
      isActive: true,
      totalShipments: 12,
      totalCharges: 1250000.5,
      totalPaid: 1000000,
      outstandingBalance: 250000.5,
    }],
  });
  await screen.flush();
  const tree = screen.render();
  const textNodes = collectNodes(tree);
  const findHeader = label => textNodes.find(n => n.props?.children === label || (Array.isArray(n.props?.children) && n.props.children[0] === label));
  const chargesHeader = findHeader('TOTAL CHARGES');
  const paidHeader = findHeader('PAID');
  const outstandingHeader = findHeader('OUTSTANDING');

  assert.ok(chargesHeader, 'TOTAL CHARGES header must exist');
  assert.ok(paidHeader, 'PAID header must exist');
  assert.ok(outstandingHeader, 'OUTSTANDING header must exist');

  const chargesStyles = Array.isArray(chargesHeader.props?.style) ? chargesHeader.props.style : [chargesHeader.props?.style];
  assert.ok(chargesStyles.some(s => s?.paddingHorizontal >= 12));
  assert.ok(chargesStyles.some(s => s?.minWidth >= 140));
  screen.unmount();
});
