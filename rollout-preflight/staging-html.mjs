import {version} from '../release-candidate/release.mjs';
export const sheetJsPath = '/staging-sdk/xlsx-0.20.3.min.js';
const legacySheetJs = '<script src="https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js"></script>';
const seam = '}build();frame();';
const loadMaterials = '\nloadDefaultMaterials();';
const welcome = 'requestAnimationFrame(help.showStartup);';
const unsafe = [
  '<script src="./local-reset.js"></script>',
  '<script type="module" src="./app-release.js"></script>',
  '<script type="module" src="./cloud.js"></script>',
  '<link rel="manifest" href="./manifest.webmanifest">',
];

function buildPreview(source, {enabled, settings}) {
  let html = source;
  // The local fallback uses the legacy renderer offline. Even the disabled
  // preview must not boot a production Firebase client or service worker.
  for (const tag of unsafe) {
    if (html.split(tag).length !== 2) throw new Error('Review the preview safety boundary: a legacy tag changed');
    html = html.replace(tag, '');
  }
  if (!enabled) return html;
  if (html.split(legacySheetJs).length !== 2) throw new Error('Expected one legacy SheetJS script');
  html = html.replace(legacySheetJs, '<script src="' + sheetJsPath + '"></script>');
  if (html.split(seam).length !== 2 || html.split(loadMaterials).length !== 2 ||
      html.split(welcome).length !== 2 || html.split('<body>').length !== 2 || html.split('</head>').length !== 2) {
    throw new Error('Expected a local emulator and one renderer bootstrap seam');
  }
  if (html.split('<script type="module">').length !== 2 ||
      html.split('names:Object.fromEntries(projectInstances)').length !== 2) {
    throw new Error('Expected one v3 group-name visualization seam');
  }
  html = html.replace('<script type="module">',
    '<script type="module">\nimport {discardGroupProperties, extraCostBreakdown, extraCostRows, itemProperties, rotateGroupLocks, writeGroupProperties} from "./release-candidate/item-properties.mjs";\nimport {installExtraCostFields} from "./release-candidate/extra-cost-ui.mjs";\nimport {v3GroupNameMap} from "./release-candidate/group-names.mjs";\nimport {localizeReport} from "./release-candidate/report-language.mjs";\nimport {onLanguageChange, preferredLanguage, t, translateMarkup} from "./release-candidate/i18n.mjs";\ntry { document.documentElement.lang = preferredLanguage(localStorage); } catch {}\ntranslateMarkup(document);');
  html = html.replace('names:Object.fromEntries(projectInstances)',
    'names:Object.fromEntries(document.body.dataset.stageAuth ? v3GroupNameMap(customParts,Object.fromEntries(projectInstances)) : Object.fromEntries(projectInstances))');
  const treeState = 'labels:Object.fromEntries([...partLabelIndex(customParts)]';
  if (html.split(treeState).length !== 2) throw new Error('Expected one v3 part name seam');
  html = html.replace(treeState, 'partNames:labels,' + treeState);
  // The v3 report uses the same cutLayout values as XLSX. Keep the legacy
  // renderer's combined column on the static v2 site.
  const cutColumns = [
    ["long+' × '+short+' мм'+(grainRequired?' ↔':'')", "long+' мм'+(grainRequired?' ↔':''),short+' мм'"],
    ['table(cutTableHeaders,cutRows)', "table([...cutTableHeaders.slice(0,3),'Размер А (фладер)','Размер Б',...cutTableHeaders.slice(4)],cutRows)"],
    ['td.colSpan=6;td.textContent=label', 'td.colSpan=7;td.textContent=label'],
    ["[2,4,6].includes(i)?'center':'left'", "[2,3,4,5,7].includes(i)?'center':'left'"],
    ["if(i===4)cell.style.whiteSpace='nowrap'", "if([3,4,5].includes(i))cell.style.whiteSpace='nowrap'"],
    ['const edgeCell=tr.cells[5]', 'const edgeCell=tr.cells[6]'],
  ];
  for (const [original, replacement] of cutColumns) {
    if (html.split(original).length !== 2) throw new Error('Expected one cut report renderer seam');
    html = html.replace(original, replacement);
  }
  // The v3 renderer adds item metadata and expense rows without changing legacy Pages.
  const groupLocks = [
    ["$('lock'+id).checked=isGroup?false:!!custom.locks?.[k];$('lock'+id).disabled=isGroup;$('part'+id).disabled=isGroup?false:!!custom.locks?.[k]",
      "const locked=!!itemProperties(custom,isGroup).locks?.[k];$('lock'+id).checked=locked;$('lock'+id).disabled=false;$('part'+id).disabled=locked"],
    ["if('whd'.includes(k))resizeGroupNumeric(members,k,n);",
      "if('whd'.includes(k)){if(itemProperties(p,isGroup).locks?.[k]){updateEditor();return}resizeGroupNumeric(members,k,n);}"],
    ["if(!p)return;p.locks??={};p.locks[k]=$('lock'+id).checked;$('part'+id).disabled=p.locks[k]",
      "if(!p)return;rememberHistory();const locked=$('lock'+id).checked;if(p.assembly&&!singleMemberSelection){for(const member of customParts.filter(q=>q.assembly===p.assembly))writeGroupProperties(member,{locks:{...itemProperties(member,true).locks,[k]:locked}});}else{p.locks??={};p.locks[k]=locked;}$('part'+id).disabled=locked;syncGizmo()"],
    ["  p.assembly=Array.isArray(p.assemblyStack)", "  discardGroupProperties(p);\n  p.assembly=Array.isArray(p.assemblyStack)"],
    ["  delete clone.constructorCabinet;", "  delete clone.constructorCabinet;\n  if(!newAssembly)delete clone.groupProperties;"],
    ["  if(p.locks){p.locks.w=ld;p.locks.d=lw}", "  if(p.locks){p.locks.w=ld;p.locks.d=lw}\n  if(members.length>1||p.assembly&&!singleMemberSelection)rotateGroupLocks(p);"],
    ["   const marker=new THREE.Mesh(new THREE.SphereGeometry(13,", "   if(itemProperties(selectedPart,true).locks?.[{x:'w',y:'h',z:'d'}[axis]])continue;\n   const marker=new THREE.Mesh(new THREE.SphereGeometry(13,"],
  ];
  const extraCosts = [
    ["costRows.push(['Кантове','','','','','','']);", "costRows.push(['Кантове/Разкрой/Услуги/','','','','','','']);costRows.push(['Кантове','','','','','','']);"],
    ["function updateEditor(){const current=customParts.find(p=>p.key===selected);const isGroup=!!(current?.assembly&&!singleMemberSelection);",
      "let renderItemCost;\nfunction updateEditor(){const current=customParts.find(p=>p.key===selected);const isGroup=!!(current?.assembly&&!singleMemberSelection);renderItemCost?.(current,isGroup);"],
    ["dockedInspector=installInspector(", `renderItemCost=installExtraCostFields(document.querySelector('#finishEditor [data-pane="general"]'),{
      selection(){const part=customParts.find(p=>p.key===selected);
        const group=!!(part?.assembly&&!singleMemberSelection);
        return {part,group,members:group?customParts.filter(p=>p.assembly===part.assembly):[]};},
      beforeEdit:rememberHistory,
      changed(){build(false);updateSelection();}
    });
    dockedInspector=installInspector(`],
    [" costRows.push(['ОБЩА СУМА','','','','','',money(sheetTotal+edgeTotalCost+cutting+edging)]);", ` const {hardware,appliances,hardwareTotal,applianceTotal}=extraCostBreakdown(extraCostRows(context,labelIndex));
     const itemNameRows=new Set();
     const hardwareStart=costRows.length;
     if(hardware.length)costRows.push(['ОБКОВ','','','','','','']);
     for(const {name,cents} of hardware){
       itemNameRows.add(costRows.length);
       costRows.push([name,'—','—','—','—','—',money(cents/100)]);
     }
     if(hardware.length)costRows.push(['СУМА ОБКОВ','','','','','',money(hardwareTotal)]);
     costRows.push(['ОБЩА СУМА','','','','','',money(sheetTotal+edgeTotalCost+cutting+edging+hardwareTotal)]);`],
    [" costTable.classList.add('oldStyleCosts');cost.append(costTable);",
      " costTable.classList.add('oldStyleCosts');cost.append(costTable);for(const index of itemNameRows)costTable.tBodies[0].rows[index].dataset.userLabel='';if(hardware.length){const heading=costTable.tBodies[0].rows[hardwareStart];heading.classList.add('hardwareStart','costSectionHeader');heading.cells[0].colSpan=heading.cells.length;for(const cell of [...heading.cells].slice(1))cell.remove();}"],
    ["for(const tr of costTable.rows){const name=", "for(const tr of costTable.rows){const name=tr.hasAttribute('data-user-label')?'':"],
    ["if(['Кантове','Услуги'].includes(name)){", "if(['СУМА ПЛОСКОСТИ','СУМА КАНТОВЕ + УСЛУГИ','СУМА ОБКОВ'].includes(name))tr.classList.add('costHighlight');if(name==='Кантове/Разкрой/Услуги/')tr.classList.add('costSectionIntro');if(['Кантове','Услуги'].includes(name)&&!tr.cells[1].textContent){"],
    [" Не включва обков.", ""],
    [" const note=document.createElement('p');note.className='projectHint';", ` if(appliances.length){
   const heading=document.createElement('h3');heading.textContent=t('Уреди — не са включени в общата сума');cost.append(heading);
   const applianceRows=appliances.map(({name,cents})=>[name,money(cents/100)]);
   applianceRows.push([t('СУМА УРЕДИ'),money(applianceTotal)]);
   const applianceTable=table([t('Уреди'),t('Цена')],applianceRows);
   applianceTable.classList.add('oldStyleCosts','applianceCosts');
   for(const row of [...applianceTable.tBodies[0].rows].slice(0,-1))row.dataset.userLabel='';
   applianceTable.tBodies[0].rows[applianceRows.length-1].classList.add('costSubtotal','costHighlight');
   cost.append(applianceTable);
 }
 const note=document.createElement('p');note.className='projectHint';`],
  ];
  for (const [original, replacement] of [...groupLocks, ...extraCosts]) {
    if (html.split(original).length !== 2) throw new Error('Expected one v3 item properties renderer seam: ' + original.slice(0, 60));
    html = html.replace(original, replacement);
  }
  const contextMenu = [
    ["const menu=document.createElement('div');menu.id='assemblyContext';",
      "const menu=document.createElement('div');menu.id='assemblyContext';\nconst sceneContext=installSceneContextMenu(menu,rotateSelectedPart);"],
    ["function closeMenu(){menu.style.display='none'}", "function closeMenu(){sceneContext.close()}"],
    [" menu.style.left=Math.min(e.clientX,window.innerWidth-165)+'px';\n menu.style.top=Math.min(e.clientY,window.innerHeight-90)+'px';menu.style.display='block';",
      " sceneContext.open(e);"],
  ];
  for (const [original, replacement] of contextMenu) {
    if (html.split(original).length !== 2) throw new Error('Expected one scene context-menu seam');
    html = html.replace(original, replacement);
  }
  html = html.replace('<script type="module">', '<script type="module">\nimport {installSceneContextMenu} from "./release-candidate/scene-context-menu.mjs";');
  const css = '<link rel="stylesheet" href="./release-candidate/panels.css">';
  const helpImport = "import {installHelp} from './help-ui.mjs';";
  const reportReady = ' cost.append(note);';
  if (html.split(helpImport).length !== 2 || html.split(reportReady).length !== 2) {
    throw new Error('Expected one v3 help import and report localisation seam');
  }
  html = html.replace(helpImport, "import {installHelp} from './release-candidate/help-ui.mjs';");
  html = html.replace(reportReady, reportReady + '\n localizeReport({context, root, cut, cost, note, utilizationLabel, unpriced});');
  const attachDraftMenu = 'draftRecovery.attachMenu();';
  if (html.split(attachDraftMenu).length !== 2) throw new Error('Expected one legacy draft menu seam');
  html = html.replace(attachDraftMenu, '');
  const treeImport = "import {installDocumentTree} from './document-tree.mjs';";
  if (html.split(treeImport).length !== 2) throw new Error('Expected one project structure seam');
  html = html.replace(treeImport, "import {installProjectStructure as installDocumentTree} from './release-candidate/project-structure.mjs';");
  const toolbarReady = 'installResponsiveWorkspace({openProperties,getSelection:()=>!!customParts.find(p=>p.key===selected)});';
  if (html.split(toolbarReady).length !== 2) throw new Error('Expected one v3 toolbar layout seam');
  html = html.replace(toolbarReady, toolbarReady + `
    $('shellTools').append($('shellBottomTools'));
    // Reparent only the existing v3 toolbar; never duplicate commands.
    const verticalToolsQuery = matchMedia('(min-width:901px) and (pointer:fine)');
    function layoutV3Toolbar() {
      const tools = $('shellTools'), main = document.querySelector('main');
      if (verticalToolsQuery.matches) {
        main.prepend(tools);
        document.body.classList.add('v3VerticalToolbar');
      } else {
        document.body.classList.remove('v3VerticalToolbar');
        $('mobileWorkspaceBar').before(tools);
      }
    }
    verticalToolsQuery.addEventListener('change', layoutV3Toolbar);
    layoutV3Toolbar();
    window.dispatchEvent(new Event('nediq-structure-ready'));
    const inspectorPanel = $('inspectorPanel');
    const compactInspector = matchMedia('(max-width:900px)');
    let inspectorSelection = null;
    window.addEventListener('ned-selection-change', () => {
      const part = customParts.find(item => item.key === selected);
      const next = part
        ? JSON.stringify(part.assembly && !singleMemberSelection ? ['group', part.assembly] : ['part', part.key])
        : null;
      if (next === inspectorSelection) return;
      inspectorSelection = next;
      if (!compactInspector.matches) return;
      if (next) openProperties();
      else dockedInspector.close();
    });

  `);
  const shellReady = 'dockedInspector=installInspector(';
  if (html.split(shellReady).length !== 2) throw new Error('Expected one workspace shell localisation seam');
  html = html.replace(shellReady, `translateMarkup(document.getElementById('shellMenus'));
    const refreshReportMenu = () => {
      for (const [id, label] of [['navCut', 'Разкрой'], ['navCosts', 'Разходи']]) {
        $(id).textContent = t(label) + ' — ' + currentDocumentInfo().name;
      }
    };
    document.getElementById('reportsMenu').addEventListener('toggle', refreshReportMenu);
    onLanguageChange(() => {
      refreshReportMenu();
      if ($('pilotReports')?.open && !$('projectResults').hidden && activeReport) projectRefresh(activeReport);
    });
  ` + shellReady);
  html = html.replace(loadMaterials, '\nconst stagingMaterialsReady = loadDefaultMaterials();');
  html = html.replace(welcome, '').replace('</head>', css + '</head>');
  html = html.replace('<body>', '<body data-stage-auth="locked">');
  html = html.replace(seam, seam + `
    document.querySelector('main').inert = true;
    void import('./rollout-preflight/staging-auth.mjs').then(({startStagingAuth}) => startStagingAuth({
      ... ${JSON.stringify(settings).replaceAll('<', '\\u003c')}, materialsReady: stagingMaterialsReady, activate: () => activateMainNavigation('project'),
      showWelcome(signInPanel) {
        help.showStartup(signInPanel);
      },
      views: {
        renderMaterials: renderMaterialsPage,
        transportContext: scope => buildReportContext(scope ?? {kind: 'whole'}),
        renderReport(scope) {
          activeReport = null;
          projectRefresh(scope ? buildReportContext(scope) : undefined);
        },
      },
      editor: {
        capture: captureProjectSnapshot,
        title(name) { $('projectTitle').value = name; $('projectName').value = name; },
        apply(snapshot) {
          applyProjectSnapshot(snapshot, {preserveIdentity: true});
          syncDocumentCounters(); build(false); updateSelection(); refreshGroupList();
        },
        onChange(listener) {
          const legacyBuild = build;
          build = (...args) => { const result = legacyBuild(...args); listener(); return result; };
        },
      }
    })).catch(() => {
      document.body.dataset.stageAuth = 'locked';
      const status = document.createElement('p');
      status.setAttribute('role', 'alert');
      status.textContent = 'Тестовият вход е недостъпен.';
      document.querySelector('main').before(status);
    });
  `);
  // The compat distribution is served from the installed, pinned SDK on loopback.
  return html.replace('</head>', '<script defer src="/staging-sdk/app.js"></script>' +
    '<script defer src="/staging-sdk/auth.js"></script>' +
    (settings.pilot?.public && !settings.pilot.localGoogle ? '<script defer src="/staging-sdk/firestore.js"></script>' : '') + '</head>');
}

export function buildLocalPreview(source, {enabled = false, authOrigin} = {}) {
  if (enabled && !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(authOrigin)) throw new Error('Expected loopback Auth');
  return buildPreview(source, {enabled, settings: {authOrigin}});
}

export function buildPilotPreview(source, config) {
  const settings = {pilot: {origin: config.origin, authDomain: config.authDomain, apiKey: config.apiKey, public: config.public === true, version: config.public ? version : undefined}};
  if (config.localGoogle) Object.assign(settings.pilot, {localGoogle: true, projectId: config.projectId});
  const html = buildPreview(source, {enabled: true, settings});
  if (config.public) return html.replace('<title>Kitchen Designer</title>', '<title>NED-IQ v' + version + '</title>')
    .replace(/(id="appVersion">)v[0-9.]+/, '$1v' + version);
  return html.replace('</body>', '<span id="pilotVersion" aria-label="Версия на NED-IQ Pilot">Pilot v3.0.1</span></body>');
}
