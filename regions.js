import {rankNote,rate,partialRegions,partialNote} from './migration-format.js?v=4';
import { AVAILABILITY_GROUPS, availabilityGroup } from './availability.js?v=9';
import { renderRegionTiles } from './region-tiles.js?v=14';

const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 });
const coveragePercent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 2 });
const score = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
function formatPartialCoverage(coverage) {
    if (coverage === null || coverage >= 1) return '';
    const text = coveragePercent.format(coverage);
    const full = coveragePercent.format(1);
    return text === full ? '< ' + full : text;
}

function summarizeRegions({ geoData, ugsData }) {
    const codesByTerritory = new Map();
    for (const row of ugsData) {
        if (!row.org_id || !row.ugs_code) continue;
        const id = String(row.territory_id);
        if (!codesByTerritory.has(id)) codesByTerritory.set(id, new Set());
        codesByTerritory.get(id).add(row.ugs_code);
    }

    const regions = new Map();
    for (const { properties: p } of geoData.features) {
        if (!p.region_name) continue;
        if (!regions.has(p.region_name)) {
            regions.set(p.region_name, {
                name: p.region_name,
                city: Boolean(p.access_city),
                count: 0,
                knownCount: 0,
                population: 0,
                withoutNearbyPopulation: 0,
                accessPopulation: 0,
                accessMunicipalities: 0,
                weightedAccess: 0,
                codes: new Set(),
                groups: Object.fromEntries(AVAILABILITY_GROUPS.map(({ id }) => [id, { count: 0, population: 0 }])),
            });
        }
        const region = regions.get(p.region_name);
        for (const code of codesByTerritory.get(String(p.territory_id)) || []) region.codes.add(code);
        if (region.city && region.count > 0) continue;

        const access = p.transport_weighted_ugs;
        const group = region.groups[availabilityGroup(access, p.access_status).id];
        region.count += 1;
        group.count += 1;
        const population = Number(region.city ? p.access_city_population_15_25 : p.population_15_25);
        if (population > 0 && Number.isFinite(population)) {
            region.knownCount += 1;
            region.population += population;
            group.population += population;
            if (p.access_status === 'no_spo_50km') region.withoutNearbyPopulation += population;
            if (p.access_status !== 'no_road_data' && Number.isFinite(access)) {
                region.accessPopulation += population;
                region.accessMunicipalities += 1;
                region.weightedAccess += access * population;
            }
        }
    }

    for (const region of regions.values()) {
        region.index = region.codes.size;
        region.noNearbyShare = region.population ? region.withoutNearbyPopulation / region.population : null;
        region.meanAccessibility = region.accessPopulation ? region.weightedAccess / region.accessPopulation : null;
        region.accessCoverage = region.population
            ? region.accessPopulation / region.population
            : null;
        region.partialCoverageLabel = formatPartialCoverage(region.accessCoverage);
    }
    const ranked = [...regions.values()].sort((a, b) =>
        (b.meanAccessibility ?? -Infinity) - (a.meanAccessibility ?? -Infinity)
        || a.name.localeCompare(b.name, 'ru'));
    ranked.forEach((region, i) => {
        if (region.meanAccessibility === null) region.rank = null;
        else if (i && region.meanAccessibility === ranked[i - 1].meanAccessibility) region.rank = ranked[i - 1].rank;
        else region.rank = i + 1;
    });
    return ranked;
}

function sortValue(region, key) {
    if (key === 'migrationType') return region.flow?.migration_type ?? null;
    if (key === 'noNearbyShare') return region.noNearbyShare;
    if (key === 'name' || key === 'rank' || key === 'index' || key === 'meanAccessibility') return region[key];
    if (key === 'coverage') return region.knownCount / region.count;
    const [id, metric] = key.split('.');
    const group = region.groups[id];
    return metric === 'count' ? group.count : region.population ? group.population / region.population : null;
}

function renderRegionRows(body, regions) {
    body.replaceChildren();
    regions.forEach((region) => {
        const row = body.insertRow();
        row.dataset.region = region.name;
        row.tabIndex = -1;
        row.insertCell().textContent = region.rank ?? '—';
        const heading = document.createElement('th');
        heading.scope = 'row';
        if (region.name === 'Россия') heading.textContent = region.name;
        else {
            const link = document.createElement('button');
            link.type = 'button';
            link.className = 'region-link';
            link.textContent = region.name;
            link.onclick = () => openRegion(region);
            heading.append(link);
        }
        row.appendChild(heading);
        row.insertCell().textContent = region.index;
        const accessCell = row.insertCell();
        accessCell.className = 'accessibility-index';
        accessCell.textContent = region.meanAccessibility === null ? '—' : score.format(region.meanAccessibility);
        if (region.knownCount < region.count || region.accessMunicipalities < region.count) {
            accessCell.textContent += '*';
            accessCell.title = 'Численность известна для '+region.knownCount+' из '+region.count+' МО. В индексе учтено '+region.accessMunicipalities+' МО.';
        }
        row.insertCell().textContent = region.noNearbyShare === null ? '—' : percent.format(region.noNearbyShare);
        const details = part('details',null,'group-details');
        const bar = part('summary');
        bar.setAttribute('aria-label','Распределение по группам · '+region.name);
        details.append(bar);
        const lines = [];
        for (const group of AVAILABILITY_GROUPS) {
            const item = region.groups[group.id];
            const label = group.label+' · '+share(item.population,region.population)+' · '+item.count+' МО';
            lines.push(label);
            const segment = part('i');
            segment.style.width = (region.population ? 100*item.population/region.population : 0)+'%';
            segment.style.background = group.color || '#a1a7af';
            bar.append(segment);
            details.append(part('div',label));
        }
        bar.title = lines.join('\n');
        row.insertCell().append(details);
        const migration = row.insertCell();
        migration.style.whiteSpace = 'normal';
        migration.textContent = region.flow?.migration_type || '—';
        if (region.flow) migration.title = 'Приток '+rate(region.flow.incoming_pct)+' · отток '+rate(region.flow.outgoing_pct);
    });
}

function renderRegionTable(data) {
    const body = document.getElementById('region-summary-body');
    if (body.children.length) return;
    const regions = summarizeRegions(data);
    const total = {
        name: 'Россия', rank: '—', city: false, codes: new Set(), groups: {},
        count: 0, knownCount: 0, population: 0, accessPopulation: 0,
        accessMunicipalities: 0, weightedAccess: 0, withoutNearbyPopulation: 0,
    };
    for (const { id } of AVAILABILITY_GROUPS) total.groups[id] = { count: 0, population: 0 };
    for (const region of regions) {
        for (const key of ['count', 'knownCount', 'population', 'accessPopulation', 'accessMunicipalities', 'weightedAccess', 'withoutNearbyPopulation']) {
            total[key] += region[key];
        }
        for (const code of region.codes) total.codes.add(code);
        for (const { id } of AVAILABILITY_GROUPS) {
            total.groups[id].count += region.groups[id].count;
            total.groups[id].population += region.groups[id].population;
        }
    }
    total.index = total.codes.size;
    total.meanAccessibility = total.accessPopulation ? total.weightedAccess / total.accessPopulation : null;
    total.noNearbyShare = total.population ? total.withoutNearbyPopulation / total.population : null;
    total.accessCoverage = total.population ? total.accessPopulation / total.population : null;
    total.partialCoverageLabel = formatPartialCoverage(total.accessCoverage);
    renderRegionRows(document.getElementById('country-total'), [total]);
    const buttons = [...document.querySelectorAll('.region-summary [data-sort]')];
    let sortKey = 'meanAccessibility';
    let direction = -1;
    let displayed = regions;
    const update = () => {
        const sorted = [...regions].sort((a, b) => {
            const av = sortValue(a, sortKey);
            const bv = sortValue(b, sortKey);
            if ((av === null) !== (bv === null)) return av === null ? 1 : -1;
            const compared = typeof av === 'string' ? av.localeCompare(bv, 'ru') : av - bv;
            return direction * compared || a.rank - b.rank || a.name.localeCompare(b.name, 'ru');
        });
        for (const button of buttons) {
            const active = button.dataset.sort === sortKey;
            button.setAttribute('aria-pressed', String(active));
            button.querySelector('span').textContent = active ? (direction === 1 ? '↑' : '↓') : '↕';
            if (active) button.closest('th').setAttribute('aria-sort', direction === 1 ? 'ascending' : 'descending');
        }
        displayed = sorted;
        renderRegionRows(body, sorted);
    };
    for (const button of buttons) {
        button.addEventListener('click', () => {
            document.querySelector('.region-summary [aria-sort]')?.removeAttribute('aria-sort');
            const key = button.dataset.sort;
            direction = sortKey === key ? -direction : (key === 'name' || key === 'migrationType' || key === 'rank' ? 1 : -1);
            sortKey = key;
            update();
        });
    }
    const legend = document.getElementById('group-key');
    for (const group of AVAILABILITY_GROUPS) {
        const item = part('span',group.label+(group.range ? ' · '+group.range : ''));
        item.style.borderLeftColor = group.color || '#a1a7af';
        legend.append(item);
    }
    const download = document.getElementById('regions-csv');
    download.onclick = () => exportRegions([total,...displayed]);
    fetch('data/migration_ranks.json',{cache:'no-cache'}).then(response=>response.json()).then(data=>{
        migrationRanks = data;
        const byName = new Map(Object.values(data['2025']).map(item=>[item.region,item]));
        for (const region of regions) {
            const flow = byName.get(region.name);
            if (!flow) continue;
            region.flow = flow;
            region.balance = flow.incoming-flow.outgoing;
        }
        const thresholds = data['2025'][Object.keys(data['2025'])[0]].medians;
        document.getElementById('migration-thresholds').textContent =
            'Медианы за 2025 год по доле прибывших и выбывших — '+rate(thresholds.incoming)+' и '+rate(thresholds.outgoing)+' соответственно.';
        renderRegionRows(document.getElementById('country-total'),[total]);
        update();
        download.disabled = false;
        // Remove the template wrapper in index.html to restore the scatter plot.
        if (document.getElementById('migration-plot')) drawMigrationPlot([...byName.values()],regions);
    }).catch(()=>{
        download.disabled = false;
        download.after(part('p','Данные миграции не загрузились. В выгрузке эти поля пусты.'));
    });
    update();
    openRegion = region => showRegionCard(region, total, regions.length);
    renderRegionTiles(regions, name => openRegion(regions.find(r => r.name === name)));
    document.getElementById('region-summary-status').hidden = true;
    document.getElementById('region-summary-wrap').hidden = false;
}

function showAppTab(id) {
    document.querySelectorAll('.app-tab').forEach((tab) => {
        const on = tab.dataset.tab === id;
        tab.classList.toggle('active', on);
        tab.setAttribute('aria-selected', String(on));
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
        const on = panel.id === id;
        panel.classList.toggle('active', on);
        panel.hidden = !on;
    });
    if (id === 'map-view' && window.spoMap) requestAnimationFrame(() => window.spoMap.resize());
    if (id === 'regions-view' && window.SpoMapData) renderRegionTable(window.SpoMapData);
}

document.querySelectorAll('.app-tab').forEach((tab) => {
    tab.addEventListener('click', () => showAppTab(tab.dataset.tab));
});
window.addEventListener('spo-data-ready', () => {
    if (!document.getElementById('regions-view').hidden) renderRegionTable(window.SpoMapData);
});
window.addEventListener('spo-data-error', () => {
    if (!window.SpoMapData) {
        document.getElementById('region-summary-status').textContent = 'Не удалось загрузить данные карты.';
        document.getElementById('region-tiles-status').textContent = 'Не удалось загрузить показатели регионов.';
    }
});


let openRegion;
let migrationData, migrationRanks;
const card = document.getElementById('region-card');
card.addEventListener('click', event => {
    if (event.target !== card) return;
    const rect = card.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) card.close();
});

function part(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
}
const share = (n, total) => total ? percent.format(n / total) : '—';
const count = n => n.toLocaleString('ru-RU');

function cardTable(parent, labels) {
    const wrap = part('div', null, 'table-wrap');
    const table = part('table', null, 'data-table');
    const header = table.createTHead().insertRow();
    for (const label of labels) header.append(part('th', label));
    wrap.append(table);
    parent.append(wrap);
    return table.createTBody();
}
function sortable(body, column, sign, redraw) {
    const headers = [...body.closest('table').tHead.rows[0].cells];
    const buttons = headers.map((header, index) => {
        const label = header.textContent;
        const button = part('button', label, 'region-sort');
        button.type = 'button';
        button.dataset.label = label;
        button.onclick = () => {
            sign = column === index ? -sign : /Место|^УГС$/.test(label) ? 1 : -1;
            column = index;
            update();
        };
        header.replaceChildren(button);
        return button;
    });
    function update() {
        buttons.forEach((button, index) => {
            headers[index].setAttribute('aria-sort', index !== column ? 'none' : sign > 0 ? 'ascending' : 'descending');
            button.textContent = button.dataset.label + (index !== column ? ' ↕' : sign > 0 ? ' ↑' : ' ↓');
        });
        body.replaceChildren();
        redraw((a,b) => {
            const x = a[column], y = b[column];
            if (x == null || y == null) return Number(x == null) - Number(y == null);
            return sign * (typeof x === 'string' ? x.localeCompare(y,'ru') : x-y);
        });
    }
    update();
    return update;
}

function addRow(body, values) {
    const row = body.insertRow();
    for (const value of values) row.insertCell().textContent = value;
    return row;
}

const cardNumber = new Intl.NumberFormat('ru-RU',{minimumFractionDigits:1,maximumFractionDigits:1});
const cardRate = value => cardNumber.format(value)+' %';
const cardShare = (n,total) => total ? cardRate(100*n/total) : '—';

async function migrationSummary(box, name) {
    try {
        migrationData ??= await fetch('data/migration.json', {cache:'no-cache'}).then(response => {
            if (!response.ok) throw Error(response.status);
            return response.json();
        });
        migrationRanks ??= await fetch('data/migration_ranks.json',{cache:'no-cache'}).then(r=>r.json());
        const {names, flows} = migrationData;
        const latest = Object.keys(migrationRanks).sort().at(-1);
        const id = Object.keys(migrationRanks[latest]).find(key=>migrationRanks[latest][key].region===name);
        if (!id && [...partialRegions].some(key=>names[key]?.trim()===name.trim())) {
            box.replaceChildren(part('h3','География приёма'),part('p',partialNote));
            return;
        }
        if (!id) throw Error(name);
        box.replaceChildren(part('h3','Куда поступают выпускники школ'));
        const flow = migrationRanks[latest][id];
        const level = key => flow[key+'_pct'] > flow.medians[key] ? 'выше медианы' : 'на уровне медианы или ниже';
        box.append(part('strong',flow.migration_type+' · '+latest),
            part('p','Приток '+cardRate(flow.incoming_pct)+' ('+level('incoming')+', медиана '+cardRate(flow.medians.incoming)+'). Отток '+cardRate(flow.outgoing_pct)+' ('+level('outgoing')+', медиана '+cardRate(flow.medians.outgoing)+').'));
        box.append(part('p',rankNote(migrationRanks[latest][id])));
        const body = cardTable(box,['Год','Остались','Прибыли','Доля','Место по притоку','Уехали','Доля','Место по оттоку','Баланс']);
        const records = [];
        const years = [...new Set(flows.map(row => row[0]))].sort().reverse();
        for (const year of years) {
            const rows = flows.filter(([y]) => y === year);
            const local = rows.find(([, ,a,b]) => a === id && b === id)?.[4];
            if (local == null) continue;
            const incoming = rows.filter(([, ,a,b]) => b === id && a !== id);
            const outgoing = rows.filter(([, ,a,b]) => a === id && b !== id);
            const sum = list => list.reduce((n,row) => n + row[4],0);
            const arrived = sum(incoming), left = sum(outgoing);
            const rank=migrationRanks[year][id];
            const size=Object.keys(migrationRanks[year]).length;
            records.push({
                keys:[Number(year),local,arrived,rank.incoming_pct,rank.incoming_rank,left,rank.outgoing_pct,rank.outgoing_rank,arrived-left],
                cells:[year,count(local),count(arrived),cardRate(rank.incoming_pct),rank.incoming_rank+' / '+size,
                    count(left),cardRate(rank.outgoing_pct),rank.outgoing_rank+' / '+size,count(arrived-left)]
            });
            if (year === years[0]) {
                const top = (list,key) => list.filter(r=>r[4]>0).sort((a,b)=>b[4]-a[4]).slice(0,3)
                    .map(r=>names[r[key]]+' ('+count(r[4])+')').join(', ') || '—';
                box.append(part('p','Куда чаще всего уезжали учиться ('+year+') — '+top(outgoing,3)+'.'),
                    part('p','Больше всего поступивших из следующих регионов — '+top(incoming,2)+'.'));
            }
        }
        sortable(body,0,-1,compare => {
            for (const record of [...records].sort((a,b)=>compare(a.keys,b.keys))) addRow(body,record.cells);
        });
        box.append(part('small','В таблице указано число человек. Учитывается выпуск школ за год до мониторинга. Регион школы сопоставляется с регионом колледжа.'));
    } catch {
        box.textContent = 'Данные о миграции временно недоступны.';
    }
}

function profileSummary(box, name) {
    const local = window.regionProfiles(name);
    const national = window.regionProfiles('');
    const country = new Map(national.rows.map(r=>[r.code,r.daily/national.population]));
    const rows = local.rows.map(r=>({...r,gap:local.population ? r.daily/local.population-country.get(r.code) : null}));
    box.replaceChildren(part('h3','Какие направления доступны жителям'));
    box.append(part('p','В регионе '+count(local.organizations)+' колледжей и филиалов. Для '+rows.filter(r=>!r.organizations && r.daily>0).length+' УГС в пределах 50 км доступны только колледжи других регионов.'));
    const controls = part('div',null,'college-actions');
    const search = part('input',null,'field-input');
    search.type='search';
    search.placeholder='Код или название УГС';
    search.setAttribute('aria-label',search.placeholder);
    controls.append(search);
    box.append(controls,part('small','Доли рассчитаны среди жителей 15–25 лет с данными о населении и связях.'));
    const body=cardTable(box,['УГС','Колледжи региона','До 50 км','До 50 км относительно среднего по России, п. п.','Два и более до 50 км','Нет до 1000 км']);
    const draw = sortable(body,3,1,compare => {
        const query=search.value.trim().toLowerCase();
        const sorted=rows.filter(r=>(r.code+' '+r.name).toLowerCase().includes(query));
        const keys = r => [r.code,r.organizations,r.daily,r.gap,r.choice,r.none];
        sorted.sort((a,b)=>compare(keys(a),keys(b)) || a.code.localeCompare(b.code));
        for(const r of sorted){
            const gap=r.gap==null?'—':(100*r.gap).toLocaleString('ru-RU',{minimumFractionDigits:1,maximumFractionDigits:1,signDisplay:'exceptZero'});
            const row=addRow(body,[r.code+' · '+r.name,r.organizations,cardShare(r.daily,local.population),
                gap,cardShare(r.choice,local.population),cardShare(r.none,local.population)]);
            row.cells[3].style.color=r.gap<0?'#973d21':'#245a79';
        }
        if(!sorted.length) body.insertRow().insertCell().textContent='Совпадений нет';
    });
    search.oninput=draw;
    const actions = part('div', null, 'college-actions');
    const download = part('button','Скачать таблицу CSV','btn btn--secondary csv-download');
    download.title='Все УГС региона и все пояса доступности';
    download.type = 'button';
    download.onclick = () => window.downloadRegionProfiles(name);
    const full=part('button','Открыть вкладку «Направления подготовки» →','btn btn--secondary');
    full.onclick=()=>{
        card.close();
        document.getElementById('profiles-tab').click();
        const picker=document.getElementById('profiles-region');
        picker.value=name;
        picker.dispatchEvent(new Event('change'));
        picker.scrollIntoView({block:'center'});
    };
    body.closest('.table-wrap').before(download);
    actions.append(full);
    box.append(actions);
}

function showRegionCard(region,total,size){
    document.getElementById('region-title').textContent=region.name;
    const root=card.querySelector('article');
    const stats=part('div',null,'directory-stats');
    const index=v=>v==null?'—':score.format(v);
    for(const [label,value] of [
        ['Место по доступности',region.rank ? region.rank+' из '+size:'—'],
        ['Индекс доступности · Россия '+index(total.meanAccessibility),index(region.meanAccessibility)],
        ['УГС в колледжах региона',region.index+' из '+total.index],
        ['Молодёжь без СПО до 50 км',region.noNearbyShare==null?'—':cardRate(100*region.noNearbyShare)]
    ]){
        const item=part('div');
        item.append(part('strong',value),label);
        stats.append(item);
    }
    root.replaceChildren(stats,part('small','В индексе учтено '+count(region.accessPopulation)+' жителей 15–25 лет. Мониторинг СПО за 2025 год дополнен сведениями за 2024 год.'));
    if(!region.city){
        root.append(part('h3','Как распределена молодёжь по группам доступности'));
        for(const group of [...AVAILABILITY_GROUPS].reverse()){
            const g=region.groups[group.id];
            if(!g.count)continue;
            const line=part('div',null,'directory-bar');
            const track=part('span',null,'directory-track');
            const bar=part('span');
            bar.style.width=(region.population?100*g.population/region.population:0)+'%';
            bar.style.background=group.color||'#bbb';
            track.append(bar);
            line.append(part('span',group.label),track,part('span',cardShare(g.population,region.population)+' · '+g.count+' МО'));
            root.append(line);
        }
    }
    const migration=part('section','Загрузка миграции…');
    const profiles=part('section','Загрузка УГС…');
    root.append(migration,profiles);
    card.showModal();
    card.scrollTop=0;
    migrationSummary(migration,region.name);
    const draw=()=>{if(profiles.isConnected)profileSummary(profiles,region.name)};
    if(window.regionProfiles)draw();
    else window.addEventListener('region-profiles-ready',draw,{once:true});
}


function exportRegions(regions) {
    const headers = ['Место','Регион','УГС в регионе','Индекс доступности','Без СПО до 50 км, %',
        'Всего МО','МО с населением','МО в индексе','Жители 15–25 лет','Жители в индексе','Охват индекса, %',
        'Прибыли','Выбыли','Место по притоку','Место по оттоку','Баланс образовательной миграции в СПО, чел.','Тип образовательной миграции в СПО','Приток, %','Отток, %'];
    for (const group of AVAILABILITY_GROUPS) {
        headers.push(group.label+' · МО',group.label+' · человек',group.label+' · %');
    }
    const pct = value => value == null ? null : value*100;
    const rows = regions.map(r => {
        const values = [r.rank,r.name,r.index,r.meanAccessibility,pct(r.noNearbyShare),
            r.count,r.knownCount,r.accessMunicipalities,r.population,r.accessPopulation,pct(r.accessCoverage),
            r.flow?.incoming,r.flow?.outgoing,r.flow?.incoming_rank,r.flow?.outgoing_rank,r.balance,r.flow?.migration_type,r.flow?.incoming_pct,r.flow?.outgoing_pct];
        for (const group of AVAILABILITY_GROUPS) {
            const g = r.groups[group.id];
            values.push(g.count,g.population,r.population ? 100*g.population/r.population : null);
        }
        return values;
    });
    const quote = value => {
        const text = typeof value === 'number' ? String(value).replace('.',',') : String(value ?? '');
        return '"' + text.replaceAll('"','""') + '"';
    };
    const csv = [headers,...rows].map(row=>row.map(quote).join(';')).join('\r\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
    link.download = 'Регионы — доступность СПО и миграция 2025.csv';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
function drawMigrationPlot(records,regions){
    const host=document.getElementById('migration-plot');
    const colors=['#087367','#865900','#416996','#b44821'];
    const labels=['Центр притяжения','Активный обмен','Локальная система СПО','Регион оттока'];
    const med=records[0].medians;
    const picker=part('select',null,'field-input');
    picker.setAttribute('aria-label','Регион на диаграмме');
    for(const r of [...records].sort((a,b)=>a.region.localeCompare(b.region,'ru')))picker.add(new Option(r.region,r.region));
    const detail=part('p');
    const open=part('button','Открыть карточку региона','btn btn--secondary');
    open.onclick=()=>openRegion(regions.find(r=>r.name===picker.value));
    const plot=part('div',null,'migration-plane');
    const xmax=Math.ceil(Math.max(...records.map(r=>r.incoming_pct))+.1);
    const ymax=Math.ceil(Math.max(...records.map(r=>r.outgoing_pct))+.1);
    plot.style.setProperty('--x',100*med.incoming/xmax+'%');
    plot.style.setProperty('--y',100*med.outgoing/ymax+'%');
    const legend=part('div',null,'college-actions');
    labels.forEach((label,i)=>{
        const item=part('strong',label+' · '+records.filter(r=>r.migration_type===label).length);
        item.style.color=colors[i];
        legend.append(item);
    });
    for(let i=0;i<=4;i++){
        const x=part('small',String(i*xmax/4).replace('.',','));
        x.style.left=25*i+'%';x.style.bottom='-24px';
        const y=part('small',String(i*ymax/4).replace('.',','));
        y.style.left='-22px';y.style.bottom=25*i+'%';
        plot.append(x,y);
    }
    const buttons=new Map();
    for(const r of records){
        const dot=part('button');
        dot.type='button';
        dot.style.left=100*r.incoming_pct/xmax+'%';
        dot.style.bottom=100*r.outgoing_pct/ymax+'%';
        dot.style.background=colors[labels.indexOf(r.migration_type)];
        dot.title=r.region+' · '+r.migration_type+' · приток '+rate(r.incoming_pct)+' · отток '+rate(r.outgoing_pct);
        dot.setAttribute('aria-label',dot.title);
        dot.onfocus=dot.onmouseenter=()=>{picker.value=r.region;show()};
        dot.onclick=()=>openRegion(regions.find(region=>region.name===r.region));
        buttons.set(r.region,dot);
        plot.append(dot);
    }
    function show(){
        for(const [name,dot] of buttons)dot.classList.toggle('selected',name===picker.value);
        for(const [name,dot] of buttons)dot.labelPair?.forEach(el=>el.classList.toggle('active',name===picker.value));
        detail.textContent=buttons.get(picker.value).title;
    }
    picker.onchange=show;
    const wrap=part('div',null,'migration-scroll');
    wrap.append(plot);
    const toggle=part('input');
    toggle.type='checkbox';
    toggle.checked=true;
    const control=part('label');
    control.append(toggle,' Подписи регионов');
    control.hidden=true;
    const overlay=part('div',null,'migration-labels');
    plot.append(overlay);
    toggle.onchange=()=>{overlay.hidden=!toggle.checked;wrap.classList.toggle('labelled',toggle.checked)};
    fetch('data/region_tile_layout.json').then(response=>response.json()).then(layout=>{
        const names=new Map(layout.map(r=>[r.name,r.label]));
        control.hidden=false;
        toggle.onchange();
        new ResizeObserver(()=>{
            const w=plot.clientWidth,h=plot.clientHeight;
            if(!w||!h)return;
            const points=records.map(r=>({name:r.region,x:w*r.incoming_pct/xmax,y:h*(1-r.outgoing_pct/ymax)}));
            const slots=[];
            for(let x=22;x<w-21;x+=43)for(let y=11;y<h-10;y+=20)
                if(points.every(p=>Math.abs(x-p.x)>29||Math.abs(y-p.y)>18))slots.push({x,y});
            const distance=(p,q)=>Math.hypot(q.x-p.x,q.y-p.y);
            for(const p of points){
                slots.sort((a,b)=>distance(p,a)-distance(p,b));
                p.slot=slots.shift();
            }
            // Shorten crossing lines without moving the data points.
            for(let pass=0;pass<6;pass++)for(const p of points)for(const q of points){
                if(distance(p,q.slot)+distance(q,p.slot)<distance(p,p.slot)+distance(q,q.slot))
                    [p.slot,q.slot]=[q.slot,p.slot];
            }
            overlay.replaceChildren();
            for(const p of points){
                if(!names.has(p.name))continue;
                const dot=buttons.get(p.name),q=p.slot;
                const line=part('span'),tag=part('button',names.get(p.name));
                line.style.cssText='left:'+p.x+'px;top:'+p.y+'px;width:'+distance(p,q)+'px;transform:rotate('+Math.atan2(q.y-p.y,q.x-p.x)+'rad)';
                tag.style.cssText='left:'+q.x+'px;top:'+q.y+'px;color:'+dot.style.background;
                tag.type='button';tag.title=dot.title;tag.tabIndex=-1;
                tag.onmouseenter=dot.onmouseenter;
                tag.onclick=dot.onclick;
                overlay.append(line,tag);
                dot.labelPair=[line,tag];
            }
            show();
        }).observe(plot);
    }).catch(console.warn);
    host.replaceChildren(legend,control,part('p','Отток, % ↑'),wrap,part('p','Приток, % →'),picker,detail,open);
    show();
}
