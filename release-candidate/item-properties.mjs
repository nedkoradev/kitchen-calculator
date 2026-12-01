export const costCategories = {hardware: 'Обков', appliance: 'Уреди'};

export function itemProperties(part, group = false) {
  return group ? part.groupProperties?.[part.assemblyStack?.length ?? 0] ?? {} : part;
}

export function writeGroupProperties(part, change) {
  const index = part.assemblyStack?.length ?? 0;
  const values = [...(part.groupProperties ?? [])];
  values[index] = {...itemProperties(part, true), ...change};
  part.groupProperties = Array.from(values, value => value ?? null);
}

export function discardGroupProperties(part) {
  if (!part.groupProperties) return;
  part.groupProperties.length = Math.min(part.groupProperties.length, part.assemblyStack?.length ?? 0);
  if (!part.groupProperties.some(Boolean)) delete part.groupProperties;
}

export function rotateGroupLocks(part) {
  for (const entry of part.groupProperties ?? []) {
    if (entry?.locks) entry.locks = {w: !!entry.locks.d, h: !!entry.locks.h, d: !!entry.locks.w};
  }
}

export function validExtraCost(value) {
  return value && Object.hasOwn(costCategories, value.category) &&
    Number.isSafeInteger(value.cents) && value.cents >= 0 && value.cents <= 999999999;
}

export function extraCostRows(context, labels) {
  const {parts, assemblyNames} = context.snapshot;
  const selected = context.scope.kind === 'cabinet-set' ? new Set(context.scope.cabinetIds) : null;
  const rows = [];
  const counted = new Set();
  for (const {part, name} of parts) {
    const groups = [...(part.assemblyStack ?? []), part.assembly];
    const first = selected ? groups.findLastIndex(id => selected.has(id)) : groups.length - 1;
    if (selected && first < 0) continue;
    if (validExtraCost(part.extraCost)) rows.push({...part.extraCost, name: labels.get(part.key) ?? name ?? part.key});
    for (const [index, id] of groups.entries()) {
      // Outer grouping charges belong only to a report including that group.
      const cost = part.groupProperties?.[index]?.extraCost;
      if (index > first || !id || counted.has(id) || !validExtraCost(cost)) continue;
      counted.add(id);
      rows.push({...cost, name: (Object.hasOwn(assemblyNames ?? {}, id) && assemblyNames[id]) || id});
    }
  }
  return rows;
}

export function extraCostBreakdown(rows) {
  const hardware = rows.filter(row => row.category === 'hardware');
  const appliances = rows.filter(row => row.category === 'appliance');
  const total = entries => entries.reduce((sum, row) => sum + row.cents, 0) / 100;
  return {hardware, appliances, hardwareTotal: total(hardware), applianceTotal: total(appliances)};
}
