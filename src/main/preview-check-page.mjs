// This function runs inside the local document. Its arguments describe a table
// and native controls; they are never interpreted as selectors or source code.
export function tableCheckPage(action, request) {
  if (Date.now() > request.until) throw Error('预览页面响应超时，请重试');
  if (location.href !== request.url) throw Error('预览地址已改变，请打开书签原页面');
  const clean = value => String(value || '').replace(/\s+/g,' ').trim();
  const visible = el => !el.closest('[hidden],[inert]') && el.getClientRects().length > 0 &&
    el.checkVisibility({visibilityProperty:true,opacityProperty:true});
  const labelById = el => clean((el.getAttribute('aria-labelledby') || '').split(/\s+/)
    .map(id => document.getElementById(id)?.innerText || '').join(' '));
  const tables = Array.from(document.querySelectorAll('table')).filter(visible);
  if (tables.length > 32) throw Error('当前页面的表格超过 32 张，请缩小复验页面范围');
  const describeTable = table => {
    const headerRows = table.tHead?.rows;
    const first = table.tBodies[0]?.rows[0];
    const implicitHeading = first?.cells.length && Array.from(first.cells).every(cell=>
      cell.tagName==='TH' && !['row','rowgroup'].includes(cell.scope)) ? first : null;
    const headingRow = headerRows?.length ? headerRows[headerRows.length-1] : implicitHeading;
    const headers = headingRow ? Array.from(headingRow.cells).filter(visible).map(cell => clean(cell.innerText)) : [];
    const accessible = labelById(table) || clean(table.getAttribute('aria-label')) || clean(table.caption?.innerText);
    const key = table.id ? ['id',table.id] : table.getAttribute('aria-labelledby') ? ['labelledby',table.getAttribute('aria-labelledby')] :
      accessible ? ['label',accessible] : ['headers',...headers];
    return {table,key:JSON.stringify(key),label:accessible || table.id || headers.join(' / ') || '可见表格',headers,headingRow};
  };
  const choices = tables.map(describeTable);
  if (action === 'inspect') return choices.map(({key,label})=>({key,label}));
  const matches = choices.filter(table=>table.key===request.key);
  if (matches.length !== 1) throw Error(matches.length ? '多张表格的标识相同，无法准确定位' : '未找到保存时的可见表格');
  const {table,key,label,headers,headingRow} = matches[0];
  if (table.closest('[aria-busy="true"]') || table.querySelector('[aria-busy="true"]')) return {busy:true};

  const scope = table.closest('section, article, [role="region"], main') || document;
  const offered = el => !el.closest('[hidden],[inert],table') &&
    (visible(el) || Array.from(el.labels || []).some(visible));
  const controls = Array.from(scope.querySelectorAll('input[type="radio"], select')).filter(offered);
  // Some one-table dashboards put a labelled filter in the masthead directly
  // above <main>, outside the table section. Do not collect arbitrary page
  // controls. Require a dedicated radio fieldset and an unambiguous layout.
  const main=table.closest('body > main'), header=main?.previousElementSibling;
  let hasPageFilter=false;
  if(scope!==document && header?.tagName==='HEADER' && document.querySelectorAll('main').length===1 &&
      document.querySelectorAll('table').length===1 && visible(header)) {
    const ignored='form,nav,dialog,aside,[role="navigation"],[role="dialog"],[inert],[hidden],[aria-hidden="true"]';
    const pointsElsewhere=el=>{
      const owner=el.closest('[aria-controls]');
      if(!owner) return false;
      const id=clean(owner.getAttribute('aria-controls'));
      return !table.id || id!==table.id || /\s/.test(id) || document.getElementById(id)!==table ||
        Array.from(document.querySelectorAll('[id]')).some(node=>node!==table && node.id===id);
    };
    for (const set of header.querySelectorAll('fieldset')) {
      if (set.closest(ignored) || pointsElsewhere(set) ||
          set.querySelector('fieldset,button,select,textarea,input:not([type="radio"])')) continue;
      const label=clean(set.querySelector(':scope > legend')?.textContent);
      if (!/筛选|过滤|\bfilters?\b/i.test(label) && !set.hasAttribute('aria-controls')) continue;
      const group=Array.from(set.querySelectorAll('input[type="radio"]'));
      if(group.length<2 || !group[0].name || group.some(el=>el.form || el.name!==group[0].name ||
          el.closest(ignored) || pointsElsewhere(el) || !offered(el))) continue;
      if(hasPageFilter) throw Error('页头有多组筛选，无法确定哪一组用于这张表');
      hasPageFilter=true;
      controls.push(...group);
    }
  }
  if (controls.length > 100) throw Error('本表附近超过 100 个筛选控件，无法稳定复验');
  function controlLabel(el) {
    const aria = clean(el.getAttribute('aria-label')) || labelById(el);
    if (aria) return aria;
    for (const owner of el.labels || []) {
      // Exclude option text in a wrapping label, e.g. <label>排序<select>…</select></label>.
      const copy = owner.cloneNode(true);
      copy.querySelectorAll('select,input,textarea,button,script,style').forEach(child=>child.remove());
      const name = clean(copy.textContent);
      if (name) return name;
    }
    return '';
  }
  const entries = [];
  const radioGroups = new Map();
  for (const el of controls) {
    if (el.tagName === 'SELECT') {
      const label = controlLabel(el);
      if (el.multiple) throw Error('本表含多选下拉框，目前仅支持单选下拉框');
      const key = el.id ? ['select-id',el.id] : el.name ? ['select-name',el.name] : label ? ['select-label',label] : null;
      if (!key || !el.selectedOptions.length) throw Error('存在未命名或未选择的下拉框，无法复验');
      const option = el.selectedOptions[0];
      if(Array.from(el.options).filter(item=>item.value===option.value).length!==1)
        throw Error('下拉框的选中值不唯一，无法复验');
      const describe = target=>(label || el.name || el.id)+' · '+clean(target.text);
      entries.push({key:JSON.stringify(key),el,value:el.value,display:describe(option),describe});
    } else {
      if (!el.name) throw Error('单选控件未命名，无法可靠识别筛选组');
      if (!radioGroups.has(el.name)) radioGroups.set(el.name,[]);
      radioGroups.get(el.name).push(el);
    }
  }
  // Selecting a native radio implicitly unchecks same-name peers. Reject even
  // hidden or excluded peers outside the group before dispatching any events.
  const allRadios=radioGroups.size ? Array.from(document.querySelectorAll('input[type="radio"]')) : [];
  for (const [name, group] of radioGroups) {
    const selected = group.filter(el=>el.checked);
    if (new Set(group.map(el=>el.form)).size !== 1 || selected.length > 1 ||
        new Set(group.map(el=>el.value)).size !== group.length) throw Error('单选组的名称或选项不唯一，无法复验');
    if (allRadios.some(el=>el.name===name && el.form===group[0].form && !group.includes(el)))
      throw Error('筛选项与其他区域共用单选组，无法独立复验');
    const current = selected[0];
    const legend = clean(group[0].closest('fieldset')?.querySelector(':scope > legend')?.textContent);
    const describe = target=>(legend || name)+' · '+(target ? controlLabel(target) || target.value : '未选择');
    // Keep saved group identity across layout changes. Value, display label,
    // uniqueness and the table identity are all rechecked before activation.
    entries.push({key:JSON.stringify(['radio',name]),group,value:current?.value??null,display:describe(current),describe});
  }
  if (new Set(entries.map(entry=>entry.key)).size !== entries.length) throw Error('筛选控件标识重复，无法复验');
  if (request.controls) {
    // Resolve every target before changing anything. A removed option is an
    // unavailable replay even if the remaining table happens to look correct.
    if (entries.length !== request.controls.length) throw Error('当前页面的筛选控件与保存时不同，请重新选择筛选条件并另存书签');
    const updates = [], currentValues = [];
    for (const saved of request.controls) {
      const entry = entries.find(item=>item.key===saved.key);
      if (!entry) throw Error('未找到保存时的筛选控件：'+saved.display);
      currentValues.push(entry.value);
      let target, display;
      if (entry.el) {
        const options = Array.from(entry.el.options).filter(opt=>opt.value===saved.value);
        if (entry.el.matches(':disabled') || options.length!==1 || options[0].disabled || options[0].closest('optgroup')?.disabled)
          throw Error('下拉选项不可用：'+saved.display);
        target={el:entry.el,value:saved.value}; display=entry.describe(options[0]);
      } else {
        const choice = saved.value===null ? null : entry.group.find(el=>el.value===saved.value);
        if (saved.value!==null && (!choice || choice.matches(':disabled'))) throw Error('无法还原单选项：'+saved.display);
        target=choice && {el:choice,radio:true}; display=entry.describe(choice);
      }
      if (display !== saved.display) throw Error('筛选控件的文字已改变，保存时为「'+saved.display+'」，现在为「'+display+'」');
      if (entry.value === saved.value) continue;
      if (!target || (action !== 'apply' && !request.allowRestore)) throw Error('页面筛选状态未能恢复：'+saved.display);
      updates.push(target);
    }
    const fromState=updates.length ? JSON.stringify(currentValues) : null;
    if (action==='read' && fromState) return {restoreState:fromState};
    if (action === 'apply') {
      if (fromState && (request.seenStates?.includes(fromState) || request.seenStates?.length>=3))
        throw Error('筛选控件持续相互重置，无法同时恢复保存的选项');
      for (const {el,value,radio} of updates) {
        if (location.href!==request.url) throw Error('应用筛选时页面已变化');
        if (!el.isConnected) break; // A prior change rerendered a following control; re-identify it on the next read.
        if (radio) {
          // Native activation lets React and other click-based radio bindings
          // update using the same path as a real user. Only a radio can be clicked.
          if (el.tagName!=='INPUT' || el.type!=='radio') throw Error('单选控件已被替换');
          if (!el.checked) el.click();
        } else {
          if (el.value===value) continue;
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,value);
          el.dispatchEvent(new Event('input',{bubbles:true}));
          el.dispatchEvent(new Event('change',{bubbles:true}));
        }
      }
      return {applied:true,fromState};
    }
  }
  const rows = [];
  let total = 0;
  for (const section of table.tBodies) for (const row of section.rows) {
    if (row===headingRow || !visible(row)) continue;
    if (rows.length >= 200) throw Error('结果超过 200 行，请缩小筛选范围后再保存或复验');
    const cells = Array.from(row.cells).filter(visible).map(cell=>clean(cell.innerText));
    if (cells.length > 32 || cells.some(cell=>cell.length>1000)) throw Error('表格过宽或单元格超过 1000 字符，无法完整核对');
    total += cells.reduce((length,cell)=>length+cell.length,0);
    if (total > 48000) throw Error('表格文字超过 48000 字符，请缩小筛选范围');
    rows.push(cells);
  }
  return {key,label,headers,rows,controls:entries.map(({key,value,display})=>({key,value,display}))};
}
