import {itemProperties, validExtraCost, writeGroupProperties} from './item-properties.mjs';

export function installExtraCostFields(host, {selection, beforeEdit, changed}) {
  const categoryField = document.createElement('label');
  categoryField.append('Включи в разходите');
  const category = document.createElement('select');
  category.id = 'itemCostCategory';
  category.add(new Option('Не включвай', ''));
  category.add(new Option('Обков', 'hardware'));
  category.add(new Option('Уреди', 'appliance'));
  categoryField.append(category);

  const priceField = document.createElement('label');
  priceField.append('Цена (€)');
  const price = document.createElement('input');
  Object.assign(price, {id: 'itemCostAmount', type: 'number', min: '0', max: '9999999.99', step: '0.01', required: true});
  priceField.append(price);
  host.append(categoryField, priceField);

  function render(part, group) {
    const cost = part && itemProperties(part, group).extraCost;
    category.value = cost?.category ?? '';
    priceField.hidden = !category.value;
    price.value = cost ? (cost.cents / 100).toFixed(2) : '';
  }

  function commit() {
    const {part, group, members} = selection();
    if (!part) return;
    const previous = itemProperties(part, group).extraCost;
    const cost = category.value ? {category: category.value, cents: Math.round(price.valueAsNumber * 100)} : null;
    if (cost && (!price.validity.valid || !validExtraCost(cost))) {
      price.reportValidity();
      return;
    }
    if (previous?.category === cost?.category && previous?.cents === cost?.cents) return;
    beforeEdit();
    if (group) for (const member of members) writeGroupProperties(member, {extraCost: cost});
    else if (cost) part.extraCost = cost;
    else delete part.extraCost;
    changed();
  }

  category.onchange = () => {
    priceField.hidden = !category.value;
    if (!category.value || price.value !== '') commit();
    else price.focus();
  };
  price.onchange = commit;
  return render;
}
