import test from 'node:test';import assert from 'node:assert/strict';import {createReportContext,reportInputs} from '../report-context.mjs';
const snapshot={room:{w:3000,h:2600,d:3000},materials:{pdcMaterials:[{name:'A'}],edgeMaterials:[],backMaterials:[],worktops:[]},parts:[{part:{key:'p1',w:600,h:18,d:400,x:0,y:9,z:0,assembly:'cab1'},name:'A'},{part:{key:'p2',w:700,h:18,d:400,x:800,y:9,z:0,assembly:'cab2',assemblyStack:['inner']},name:'B'}]};
test('report owns immutable document snapshot and explicit revision',()=>{const doc={id:'working-project',kind:'project',name:'Кухня'};const context=createReportContext(doc,snapshot);assert.equal(context.name,'Кухня');assert.equal(reportInputs(context).customParts.length,2);assert.throws(()=>context.snapshot.parts.pop());assert.deepEqual(snapshot.parts.map(e=>e.part.key),['p1','p2']);const changed=structuredClone(snapshot);changed.parts[0].part.w++;assert.notEqual(createReportContext(doc,changed).revision,context.revision)});
test('future selected-cabinet scope never falls back to all parts or renumbers the source',()=>{const doc={id:'working-project',kind:'project'},context=createReportContext(doc,snapshot,{kind:'cabinet-set',cabinetIds:['cab2']});assert.deepEqual(reportInputs(context).customParts.map(p=>p.key),['p2']);assert.equal(reportInputs(context).allParts.length,2);assert.throws(()=>createReportContext(doc,snapshot,{kind:'cabinet-set',cabinetIds:['missing']}));assert.throws(()=>createReportContext({...doc,kind:'constructor'},snapshot,{kind:'cabinet-set',cabinetIds:['cab1']}));assert.throws(()=>createReportContext(doc,snapshot,{kind:'cabinet-set',cabinetIds:[]}))});

import {discardGroupProperties, extraCostBreakdown, extraCostRows, itemProperties, writeGroupProperties} from '../release-candidate/item-properties.mjs';
test('group charges count once and follow the selected cabinet scope', () => {
  const data = structuredClone(snapshot);
  data.parts.push({...data.parts[1], part: {...data.parts[1].part, key: 'p3', x: 1600}});
  for (const {part} of data.parts.slice(1)) {
    part.assembly = 'inner';
    delete part.assemblyStack;
    writeGroupProperties(part, {extraCost: {category: 'hardware', cents: 2750}, locks: {w: true}});
    part.assemblyStack = ['inner'];
    part.assembly = 'cab2';
    writeGroupProperties(part, {extraCost: {category: 'appliance', cents: 10000}});
    assert.equal(itemProperties(part, true).locks, undefined);
  }
  data.parts[1].part.extraCost = {category: 'appliance', cents: 5000};
  const doc = {id: 'working-project', kind: 'project'};
  const rows = scope => extraCostRows(createReportContext(doc, data, scope), new Map());
  assert.deepEqual(rows().map(row => row.cents), [5000, 2750, 10000]);
  assert.deepEqual(rows({kind: 'cabinet-set', cabinetIds: ['inner']}).map(row => row.cents), [5000, 2750]);
  const breakdown = extraCostBreakdown(rows());
  assert.equal(breakdown.hardwareTotal, 27.50);
  assert.equal(breakdown.applianceTotal, 150);
  assert.equal(breakdown.hardware.length, 1);
  assert.equal(breakdown.appliances.length, 2);
  assert.deepEqual(extraCostBreakdown([]), {hardware: [], appliances: [], hardwareTotal: 0, applianceTotal: 0});
  const {part} = data.parts[1];
  discardGroupProperties(part);
  part.assembly = part.assemblyStack.pop();
  assert.deepEqual(itemProperties(part, true).locks, {w: true});
});
