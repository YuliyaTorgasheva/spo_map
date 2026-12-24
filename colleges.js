import {saveCsv} from './csv.js?v=1';
import { initReach, collegeReach, significance, formatCompetition } from './comparison.js?v=9';
const $ = id => document.getElementById(id);
const dialog = $('college-dialog');
let pressedBackdrop = false;
function onBackdrop(event) {
    if (event.target !== dialog) return false;
    const box = dialog.getBoundingClientRect();
    return event.clientX < box.left || event.clientX > box.right
        || event.clientY < box.top || event.clientY > box.bottom;
}
dialog.addEventListener('pointerdown', event => { pressedBackdrop = onBackdrop(event); });
dialog.addEventListener('click', event => {
    if (pressedBackdrop && onBackdrop(event)) dialog.close();
    pressedBackdrop = false;
});
let organizations = [];
let programs = new Map();
let territories = new Map();
let website;
let farRequest;
function loadFar() {
    farRequest ??= fetch('data/college_far_neighbors.json').then(r => {
        if (!r.ok) throw Error(r.status);
        return r.json();
    }).catch(error => { farRequest = null; throw error; });
    return farRequest;
}

function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
}

function button(text, action, className = 'btn btn--secondary btn--sm') {
    const node = element('button', text, className);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
}

function municipality(p) {
    return p.municipal_district_name_short + (p.municipal_district_type ? ' (' + p.municipal_district_type + ')' : '');
}

function openCollege(org, selected, zone) {
    const out = $('college-details');
    const title = element('h2', org.spo_name);
    title.id = 'college-dialog-title';
    const year = org.monitoring_source_year;
    const header = element('header', null, 'college-card-head');
    header.append(title, element('p', [org.place.region_name, municipality(org.place), zone].filter(Boolean).join(' · ')));
    if (org.address) header.append(element('p', org.address, 'college-card-address'));
    out.replaceChildren(header);

    const facts = element('dl', null, 'college-card-facts');
    for (const [label, value] of [['Всего студентов', org.total_students], ['Из них очно', org.ochno_students], ['Доля бюджетников', org.budget_students]]) {
        if (value == null || !String(value).trim()) continue;
        const fact = element('div');
        fact.append(element('dt', label), element('dd', value));
        facts.append(fact);
    }
    if (facts.childElementCount) out.append(element('h3', 'Колледж в мониторинге · ' + year), facts);

    const matches = org.codes.filter(code => selected.has(code));
    const other = org.codes.filter(code => !selected.has(code));
    for (const [heading, codes] of [['Выбранные УГС', matches], [matches.length ? 'Другие УГС' : 'УГС колледжа', other]]) {
        if (!codes.length) continue;
        const list = element('ul', null, 'college-card-programs');
        for (const code of codes) {
            const row = element('li');
            row.append(element('span', code, 'college-card-code'), element('span', programs.get(code)));
            list.append(row);
        }
        if (codes === matches) list.classList.add('college-card-programs--selected');
        out.append(element('h3', heading), list);
    }
    out.append(element('p', org.codes.length ? 'Источник программ — мониторинг СПО за ' + org.ugs_source_year + ' год. Данные приведены по укрупнённым группам специальностей.' : 'В мониторинге нет сведений об УГС.', 'college-card-note'));

    if (org.student_groups?.length) {
        out.append(element('h3','Студенты по областям образования · '+org.ugs_source_year));
        const list=element('ul');
        for (const g of org.student_groups) {
            const label=g.codes.length===1 ? programLabel(g.codes[0]) : g.field;
            const detail=g.codes.length>1 ? ' суммарно по УГС '+g.codes.join(', ') : '';
            list.append(element('li',label+' — '+g.students.toLocaleString('ru-RU')+' чел.'+detail));
        }
        out.append(list,element('p','Число студентов относится к отдельной УГС, только если в этой области образования представлена одна группа.','college-card-note'));
    }
    if (org.indicators?.length) {
        const box=element('details',null,'access-breakdown');
        box.append(element('summary','Приём и целевое обучение · '+year));
        for (const r of org.indicators) {
            box.append(element('p',r.name),element('strong',r.value_org||'—'),element('p','Регион — '+(r.value_subject||'—')+' · Россия — '+(r.value_rf||'—')));
        }
        out.append(box);
    }
    const links = element('div', null, 'college-card-links');
    if (org['web-сайт']) {
        const site = element('span');
        site.insertAdjacentHTML('beforeend', website(org['web-сайт']));
        const link = site.querySelector('a');
        if (link) link.textContent = 'Сайт колледжа';
        links.append(site);
    }
    if (/^https?:\/\/monitoring\.miccedu\.ru\//i.test(org.monitoring_url)) {
        const link = element('a', 'Отчёт мониторинга · ' + year);
        link.href = org.monitoring_url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        links.append(link);
    }
    if (links.childElementCount) header.after(links);
    out.insertBefore(collegeReach(org), facts.parentNode ? facts.nextSibling : links.nextSibling);
    dialog.scrollTop = 0;
    if (!$('college-dialog').open) $('college-dialog').showModal();
}

// Keep every organization selectable when monitoring reports identical coordinates.
export function collegeLocations(names) {
    const selected = new Set([...programs].filter(([, name]) => names.includes(name)).map(([code]) => code));
    const locations = new Map();
    for (const org of organizations) {
        if (selected.size && !org.codes.some(code => selected.has(code))) continue;
        if (!String(org.longitude ?? '').trim() || !String(org.latitude ?? '').trim()) continue;
        const x = Number(org.longitude), y = Number(org.latitude);
        if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90 || (!x && !y)) continue;
        const key = x + ',' + y;
        if (!locations.has(key)) locations.set(key, { coordinates: [x, y], colleges: [] });
        locations.get(key).colleges.push(org);
    }
    const features = [...locations].map(([key, location]) => ({
        type: 'Feature', properties: { key }, geometry: { type: 'Point', coordinates: location.coordinates },
    }));
    return {
        data: { type: 'FeatureCollection', features },
        open(key) {
            const rows = locations.get(key)?.colleges;
            if (!rows?.length) return;
            if (rows.length === 1) return openCollege(rows[0], selected);
            const title = element('h2', 'Колледжи и филиалы в этой точке');
            title.id = 'college-dialog-title';
            const list = element('ul');
            for (const org of rows) {
                const item = element('li');
                item.append(button(org.spo_name, () => openCollege(org, selected), 'college-link'));
                list.append(item);
            }
            $('college-details').replaceChildren(title, list);
            $('college-dialog').showModal();
        },
    };
}

function programLabel(code) { return code + ' · ' + programs.get(code); }

function renderList(container, rows, selected) {
    const size = 15;
    let start = 0;
    function draw() {
        container.replaceChildren();
        if (!rows.length) return;
        const wrap = element('div', null, 'table-wrap');
        const table = element('table', null, 'data-table');
        const header = table.createTHead().insertRow();
        for (const label of ['Колледж или филиал', 'Где находится', selected.size ? 'Подходящие УГС' : 'УГС']) header.append(element('th', label));
        const body = table.createTBody();
        for (const {org, zone} of rows.slice(start, start + size)) {
            const tr = body.insertRow();
            tr.insertCell().append(button(org.spo_name, () => openCollege(org, selected, zone), 'college-link'));
            const place = tr.insertCell();
            place.textContent = org.place.region_name + ' · ' + municipality(org.place);
            if (zone) place.append(element('br'), element('strong', zone));
            const codes = selected.size ? org.codes.filter(c => selected.has(c)) : org.codes;
            tr.insertCell().textContent = codes.join(', ') || 'Нет данных';
        }
        wrap.append(table);
        container.append(wrap);
        if (rows.length <= size) return;
        const nav = element('nav', null, 'table-pagination');
        const prev = button('Назад', () => { start -= size; draw(); });
        const next = button('Далее', () => { start += size; draw(); });
        prev.disabled = start === 0;
        next.disabled = start + size >= rows.length;
        nav.append(prev, element('span', (start + 1) + '–' + Math.min(start + size, rows.length) + ' из ' + rows.length), next);
        container.append(nav);
    }
    draw();
}

function normalize(text) { return String(text ?? '').toLocaleLowerCase('ru').replaceAll('ё', 'е').trim(); }

export function bindUgsSearch(search, list, empty) {
    function filter() {
        const query = normalize(search.value);
        let matches = 0;
        for (const label of list.querySelectorAll('label')) {
            label.hidden = !normalize(label.textContent).includes(query);
            if (!label.hidden) matches++;
        }
        empty.hidden = matches > 0;
        list.scrollTop = 0;
    }
    search.addEventListener('input', filter);
    search.addEventListener('keydown', event => {
        if (event.key === 'ArrowDown') {
            const first = list.querySelector('label:not([hidden]) input');
            if (first) { event.preventDefault(); first.focus(); }
        }
    });
    filter();
}


let dashboardAreas;
function accessDashboard(selected, region, matches) {
    const root = $('college-access');
    const fmt = n => n.toLocaleString('ru-RU',{maximumFractionDigits:1});
    const share = (n,d) => d ? fmt(100*n/d)+' %' : '—';
    const pair = (n,d) => fmt(n)+' · '+share(n,d);
    const providers = new Map();
    const codes = new Set();
    for (const org of matches) {
        if (!region || org.place.region_name === region) {
            for (const code of org.codes) {
                if (!selected.size || selected.has(code)) codes.add(code);
            }
        }
        const id = String(org.place.access_area_id);
        providers.set(id,(providers.get(id)||0)+1);
    }
    const areas = dashboardAreas.filter(a=>!region || a.region===region);
    const local = areas.filter(a=>providers.has(a.id));
    const regions = new Set(areas.map(a=>a.region));
    const represented = new Set(local.map(a=>a.region));
    const total = areas.reduce((n,a)=>n+a.pop,0);
    const known = areas.filter(a=>a.pop>0);
    const groups = new Map();
    const buckets=[0,0,0,0], counts=[0,0,0,0];
    let abroad=0;
    for (const a of areas) {
        const n=providers.get(a.id)||0;
        counts[n===0?0:n===1?1:n<5?2:3]++;
        const key=region?a.id:a.region;
        if (!groups.has(key)) groups.set(key,{name:region?a.name:a.region,n:0,places:0,sites:0,pop:0,any:0,one:0,external:0});
        const g=groups.get(key);
        g.n+=n; g.places++; g.sites+=Number(n>0);
        if (!a.pop) continue;
        let choices=0,inside=0;
        for (const dest of a.daily) {
            const num=providers.get(dest.id)||0;
            choices+=num;
            if (dest.region===a.region) inside+=num;
        }
        g.pop+=a.pop;
        if (choices) g.any+=a.pop;
        if (choices===1) g.one+=a.pop;
        if (choices && !inside) {g.external+=a.pop; abroad+=a.pop;}
        const further=!choices && a.weekend.some(id=>providers.has(id));
        buckets[choices>1?0:choices?1:further?2:3]+=a.pop;
    }
    const stats=element('div',null,'directory-stats');
    for (const [label,value] of [
        ['УГС в выборке',codes.size+' из '+programs.size],
        ['Территорий с колледжами в выборке',local.length+' из '+areas.length],
        ['Молодёжи доступен колледж до 50 км',share(buckets[0]+buckets[1],total)],
        ['До 50 км доступны только колледжи другого региона',share(abroad,total)]
    ]) {
        const card=element('div');
        card.append(element('strong',value),element('span',label)); stats.append(card);
    }
    const charts=element('div',null,'directory-charts access-charts');
    function bars(title,labels,values,denom) {
        const box=element('section'); box.append(element('h3',title));
        labels.forEach((label,i)=>{
            const line=element('div',null,'directory-bar'),track=element('span',null,'directory-track'),bar=element('span');
            bar.style.width=(denom?100*values[i]/denom:0)+'%';
            track.append(bar); line.append(element('span',label),track,element('span',denom?pair(values[i],denom):'—')); box.append(line);
        });
        charts.append(box);
    }
    bars('Сколько колледжей на самой территории',['Нет','Один','От 2 до 4','5 и более'],counts,areas.length);
    bars('Какой выбор есть у жителей 15–25 лет',['Два и более до 50 км','Один до 50 км','Ближайший в 50–150 км','Нет в пределах 150 км'],buckets,total);
    root.replaceChildren(element('h3',selected.size?[...selected].map(programLabel).join(' или '):'Все направления подготовки'),
        element('p','Колледжи из выборки представлены в '+represented.size+' из '+regions.size+' регионов и на '+share(local.length,areas.length)+' территорий. При выборе нескольких УГС достаточно одной из них.'),
        stats,charts,element('p','Для жителей учитываются и соседние регионы. Фильтры названия и УГС действуют по обе стороны границы. Доли рассчитаны для '+fmt(total)+' жителей 15–25 лет на '+known.length+' из '+areas.length+' территорий с известным населением и транспортными связями. Каждый город федерального значения считается одной территорией.','text-muted'));
    function table(title,headers,rows,open) {
        const box=element('details',null,'access-breakdown'); box.open=open;
        box.append(element('summary',title));
        const wrap=element('div',null,'table-wrap'),t=element('table',null,'data-table');
        const h=t.createTHead().insertRow();
        for(const label of headers) h.append(element('th',label));
        const body=t.createTBody();
        for(const values of rows) {const tr=body.insertRow();for(const v of values) tr.insertCell().textContent=v;}
        wrap.append(t);box.append(wrap);root.append(box);
    }
    table(region?'Распределение по муниципалитетам':'Распределение по регионам',
        [region?'Муниципалитет':'Регион','Колледжи на месте',...(region?[]:['Территории с колледжами']),'Молодёжь с доступом до 50 км','Только один колледж до 50 км','Только за границей региона до 50 км'],
        [...groups.values()].sort((a,b)=>b.n-a.n||a.name.localeCompare(b.name,'ru')).map(g=>[g.name,g.n,...(region?[]:[pair(g.sites,g.places)]),share(g.any,g.pop),share(g.one,g.pop),share(g.external,g.pop)]),false);
}

function drawDashboard(rows) {
    const root = $('college-dashboard');
    root.replaceChildren();
    if (!rows.length) return;
    const fmt = n => n.toLocaleString('ru-RU', {maximumFractionDigits:1});
    const students = rows.map(o => String(o.total_students ?? '').replace(/\s/g,''))
        .filter(v => /^\d+$/.test(v)).map(Number);
    const widths = rows.map(o => o.codes.length).filter(Boolean);
    function median(values) {
        if (!values.length) return '—';
        const a = [...values].sort((a,b) => a-b);
        return fmt((a[Math.floor((a.length-1)/2)] + a[Math.floor(a.length/2)])/2);
    }
    const stats = element('div',null,'directory-stats');
    for (const [label,value] of [
        ['Колледжей и филиалов',fmt(rows.length)],
        ['Регионов',fmt(new Set(rows.map(o=>o.place.region_name)).size)],
        ['Студентов на организацию, медиана',median(students)],
        ['УГС на организацию, медиана',median(widths)]
    ]) {
        const card = element('div');
        card.append(element('strong',value),element('span',label));
        stats.append(card);
    }
    const charts = element('div',null,'directory-charts');
    function distribution(title,values,limits,labels) {
        const chart = element('section');
        chart.append(element('h3',title));
        const counts = limits.map(()=>0);
        for (const v of values) counts[limits.findIndex(max=>v<=max)]++;
        const peak = Math.max(1,...counts);
        counts.forEach((count,i)=>{
            const line = element('div',null,'directory-bar');
            const track = element('span',null,'directory-track');
            const bar = element('span');
            bar.style.width = (100*count/peak)+'%';
            track.append(bar);
            const share = values.length ? ' · '+fmt(100*count/values.length)+' %' : '';
            line.append(element('span',labels[i]),track,element('span',fmt(count)+share));
            chart.append(line);
        });
        chart.append(element('small','Данные есть у '+fmt(values.length)+' из '+fmt(rows.length)+' организаций. Доли и медиана рассчитаны по ним.'));
        charts.append(chart);
    }
    distribution('По числу УГС',widths,[1,2,4,7,10,Infinity],['1','2','3–4','5–7','8–10','11 и более']);
    distribution('По числу студентов',students,[249,499,999,1499,1999,Infinity],['До 250','250–499','500–999','1 000–1 499','1 500–1 999','От 2 000']);
    const old = rows.filter(o=>String(o.monitoring_source_year)==='2024').length;
    root.append(stats,charts,element('p','Каждый филиал учитывается отдельно. Фильтр по УГС отбирает организации. Для каждой учитываются все её УГС и все студенты. Основной источник — мониторинг 2025 года. Организаций с данными за 2024 год в выборке — '+fmt(old)+'.','text-muted'));
}

function drawDirectory() {
    const selected = new Set([...$('college-ugs').querySelectorAll('input:checked')].map(input => input.value));
    const labels = [...selected].map(code => programLabel(code));
    $('college-ugs-current').textContent = labels[0] || 'Выбрать УГС';
    $('college-ugs-more').hidden = labels.length < 2;
    $('college-ugs-more').textContent = labels.length > 1 ? 'ещё ' + (labels.length - 1) : '';
    $('college-ugs-dropdown-btn').title = labels.join('\n');
    const region = $('college-region').value;
    const query = normalize($('college-search').value);
    const matches = organizations.filter(org => normalize(org.spo_name).includes(query)
        && (!selected.size || org.codes.some(code => selected.has(code))));
    const rows = [];
    for (const org of matches) {
        if (region && org.place.region_name !== region) continue;
        const info = significance(org,selected,150);
        const students = String(org.total_students ?? '').replace(/\s/g,'');
        const counts = new Map((info?.leaders || []).map(x=>[x.code,x.count]));
        const directions = [...new Set(org.codes)].filter(c=>!selected.size || selected.has(c))
            .map(code=>({code,count:info ? counts.get(code)||0 : null,...info?.competition.get(code)}))
            .sort((a,b)=>a.rivals-b.rivals || b.count-a.count || a.code.localeCompare(b.code));
        rows.push({org,name:org.spo_name,place:municipality(org.place),region:org.place.region_name,
            students:/^\d+$/.test(students)?Number(students):null,directions,
            population:info?.population,share:info?.share,rivals:directions[0]?.rivals});
    }
    accessDashboard(selected,region,matches);
    drawDashboard(rows.map(r=>r.org));
    $('college-status').replaceChildren('Колледжей и филиалов в выборке — ', resultCount(rows.length));
    const root=$('college-results');
    root.replaceChildren();
    describeCentrality(rows,selected.size===1);
    if (!rows.length) return;
    const columns=[
        ['name','Колледж или филиал','Нажмите на название, чтобы открыть карточку'],
        ['type','Конкурентная позиция','По охвату и уникальности УГС среди колледжей в выборке'],
        ['population','Потенциальный охват, чел.','Жители 15–25 лет в пределах 150 км по транспортному графу'],
        ['rivals','Конкуренция по УГС','Сколько других колледжей с той же УГС доступно жителям зоны охвата. Первыми показаны УГС с наименьшим числом конкурентов'],
        ['students','Контингент студентов','Все студенты СПО колледжа по всем направлениям']
    ];
    const wrap=element('div',null,'table-wrap');
    const table=element('table',null,'data-table');
    const header=table.createTHead().insertRow();
    const body=table.createTBody();
    const controls=element('div',null,'college-actions');
    wrap.append(table);
    const download=button('Скачать таблицу CSV',()=>exportDirectory(rows),'btn btn--secondary csv-download');
    download.title='Все страницы с учётом фильтров и сортировки. Одна строка на каждую УГС колледжа.';
    root.append(download,wrap,controls);
    let key='rivals', ascending=true, page=0;
    const size=20;
    const format=(field,value)=>{
        if(value==null)return '—';
        if(['share','regional'].includes(field))return value.toLocaleString('ru-RU',{style:'percent',minimumFractionDigits:1,maximumFractionDigits:1});
        return value.toLocaleString('ru-RU');
    };
    function draw(){
        rows.sort((a,b)=>{
            const x=a[key];
            const y=b[key];
            if(x==null||y==null)return Number(x==null)-Number(y==null);
            const diff=typeof x==='string'?x.localeCompare(y,'ru'):x-y;
            return (ascending?diff:-diff)||(key==='rivals'?b.directions[0].count-a.directions[0].count:0)||a.name.localeCompare(b.name,'ru');
        });
        header.replaceChildren();
        for(const [field,label,hint] of columns){
            const th=element('th');
            th.setAttribute('aria-sort',key!==field?'none':ascending?'ascending':'descending');
            if(field==='rivals') th.title='Сортировка по числу конкурентов для первой УГС';
            th.append(button(label+(key!==field?' ↕':ascending?' ↑':' ↓'),()=>{
                ascending=key===field?!ascending:['name','type','rivals'].includes(field);
                key=field;page=0;draw();
            },'region-sort'));
            th.append(element('small',hint,'reach-heading-note'));
            header.append(th);
        }
        body.replaceChildren();
        for(const item of rows.slice(page*size,(page+1)*size)){
            const row=body.insertRow();
            for(const [field] of columns){
                const cell=row.insertCell();
                if(field==='name'){
                    cell.className='reach-name';
                    cell.append(button(item.name,()=>openCollege(item.org,selected),'college-link'),
                        element('small',item.region+' · '+item.place,'central-level'));
                } else if(field==='rivals'){
                    cell.className='reach-leaders';
                    if(!item.directions.length){cell.textContent='Нет сведений об УГС';continue;}
                    const more=element('details');
                    more.append(element('summary','Ещё '+(item.directions.length-3)+' УГС'));
                    item.directions.forEach(({code,rivals,average},i)=>{
                        const line=element('div',null,'reach-program');
                        line.append(element('span',programLabel(code)));
                        if(rivals==null) line.append(element('small','Нет данных об охвате'));
                        else {
                            line.append(element('strong','Конкурентов — '+format('count',rivals)));
                            line.append(element('small','В среднем на жителя — '+formatCompetition(average)));
                        }
                        (i<3?cell:more).append(line);
                    });
                    if(item.directions.length>3)cell.append(more);
                } else cell.textContent=format(field,item[field]);
            }
        }
        const move=step=>{page+=step;draw();wrap.scrollIntoView({block:'start'});};
        const back=button('Назад',()=>move(-1)),next=button('Далее',()=>move(1));
        back.disabled=page===0;
        next.disabled=(page+1)*size>=rows.length;
        controls.replaceChildren(back,element('span',(page+1)+' из '+Math.ceil(rows.length/size)),next);
    }
    draw();
}

export function initColleges(colleges, ugs, geo, catalog, websiteRenderer, neighbors) {
    territories = new Map(geo.features.map(({properties: p}) => [String(p.territory_id), p]));
    programs = new Map(catalog.map(u => [String(u.ugs_code), u.ugs_name]));
    website = websiteRenderer;
    const codesByOrg = new Map();
    for (const row of ugs) {
        if (!row.ugs_code) continue;
        const id = String(row.org_id), code = String(row.ugs_code);
        programs.set(code, row.ugs_name);
        if (!codesByOrg.has(id)) codesByOrg.set(id, new Set());
        codesByOrg.get(id).add(code);
    }
    organizations = [...new Map(colleges.map(org => [String(org.org_id), org])).values()].map(org => ({
        ...org, place: territories.get(String(org.territory_id)), codes: [...(codesByOrg.get(String(org.org_id)) || [])].sort(),
    })).sort((a, b) => a.spo_name.localeCompare(b.spo_name, 'ru'));
    for (const region of [...new Set(organizations.map(org => org.place.region_name))].sort((a,b) => a.localeCompare(b,'ru'))) {
        $('college-region').add(new Option(region, region));
    }
    for (const code of [...programs.keys()].sort()) {
        const label = element('label'), input = element('input');
        input.type = 'checkbox';
        input.value = code;
        label.append(input, ' ' + programLabel(code));
        $('college-ugs').append(label);
    }
    const search = $('college-ugs-search');
    bindUgsSearch(search, $('college-ugs'), $('college-ugs-empty'));
    const picker = $('college-ugs-dropdown');
    const trigger = $('college-ugs-dropdown-btn');
    const panel = $('college-ugs-dropdown-panel');
    const list = $('college-ugs');
    function setOpen(open, restoreFocus = false) {
        panel.hidden = !open;
        trigger.setAttribute('aria-expanded', String(open));
        if (open) {
            search.value = '';
            search.dispatchEvent(new Event('input'));
            search.focus();
        } else if (restoreFocus) trigger.focus();
    }
    trigger.onclick = () => setOpen(panel.hidden);
    $('college-ugs-confirm').onclick = () => setOpen(false, true);
    for (const [action, checked] of [['select-all', true], ['clear-all', false]]) {
        $('college-ugs-' + action).onclick = () => {
            for (const input of list.querySelectorAll('input')) input.checked = checked;
            drawDirectory();
        };
    }
    picker.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !panel.hidden) {
            event.preventDefault();
            setOpen(false, true);
        }
    });
    for (const event of ['click', 'focusin']) {
        document.addEventListener(event, e => {
            if (!panel.hidden && !picker.contains(e.target)) setOpen(false);
        });
    }
    const byArea = new Map();
    for (const [tid,p] of territories) {
        const id=String(p.access_area_id);
        if (byArea.has(id)) continue;
        const links=neighbors[tid]||{};
        const ids=band=>[...new Set((links[band]||[]).map(t=>String(territories.get(String(t))?.access_area_id)))];
        const pop=Number(p.access_city?p.access_city_population_15_25:p.population_15_25);
        byArea.set(id,{id,region:p.region_name,name:p.access_city||municipality(p),
            pop:p.access_status!=='no_road_data' && pop>0?pop:0,
            daily:[...new Set([id,...ids('daily')])],weekend:ids('weekend')});
    }
    dashboardAreas=[...byArea.values()];
    for(const a of dashboardAreas) a.daily=a.daily.map(id=>byArea.get(id)).filter(Boolean);
    initReach(organizations, territories, programs, neighbors);
    $('college-search').addEventListener('input', drawDirectory);
    $('college-region').addEventListener('change', drawDirectory);
    $('college-ugs').addEventListener('change', drawDirectory);
    drawDirectory();
}

function downloadNearby(props, rows, selected, limit) {
    const origin = props.access_city || municipality(props);
    const table = [['Регион отправления','Муниципалитет отправления','Выбранный радиус, км','Индекс доступности по всем УГС','Транспортный пояс','ID организации','Колледж или филиал','Регион колледжа','Муниципалитет колледжа','Адрес','УГС с учётом фильтра','Год данных УГС','Всего студентов в организации','Год мониторинга','Сайт','Отчёт']];
    for (const {org, zone} of rows) {
        const codes = org.codes.filter(code => !selected.size || selected.has(code));
        table.push([props.region_name, origin, limit, String(props.transport_weighted_ugs ?? '').replace('.',','), zone,
            org.org_id, org.spo_name, org.place.region_name, municipality(org.place), org.address,
            codes.map(programLabel).join(' | '), org.ugs_source_year, org.total_students,
            org.monitoring_source_year, org['web-сайт'], org.monitoring_url]);
    }
    const quote = value => {
        let text = String(value ?? '');
        if (/^\s*[=+@-]/.test(text)) text = "'" + text;
        return '"' + text.replaceAll('"','""') + '"';
    };
    const csv = table.map(row => row.map(quote).join(';')).join('\r\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(['\ufeff', csv], {type:'text/csv;charset=utf-8'}));
    link.download = 'СПО — ' + origin + ' — ' + (limit ? limit + ' км' : 'на месте') + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function renderNearbyColleges(props, local, daily, weekend, monthly, names) {
    const selected = new Set([...programs].filter(([, name]) => names.includes(name)).map(([code]) => code));
    const panel = $('colleges-table');
    panel.hidden = false;
    const title = element('h3', selected.size ? 'Колледжи по выбранным УГС' : 'Колледжи и филиалы поблизости');
    const controls = element('div', null, 'college-actions');
    const radius = element('select', null, 'field-input');
    radius.setAttribute('aria-label', 'Расстояние до колледжа');
    const zones = [props.access_city ? 'В городе' : 'В самом муниципалитете', 'До 50 км', 'Свыше 50 до 150 км', 'Свыше 150 до 400 км', 'Свыше 400 до 1000 км'];
    const limits = props.access_status === 'no_road_data' ? [0] : [0, 50, 150, 400, 1000];
    for (const [i, limit] of limits.entries()) radius.add(new Option(limit ? 'В пределах ' + limit + ' км' : zones[0], i));
    radius.value = String(props.access_city || limits.length === 1 ? 0 : 2);
    const status = element('p');
    status.setAttribute('role','status');
    const results = element('div');
    controls.append(radius, button(selected.size ? 'Все колледжи с выбранными УГС' : 'Все колледжи России', () => {
        for (const input of $('college-ugs').querySelectorAll('input')) input.checked = selected.has(input.value);
        $('college-region').value = $('college-search').value = '';
        drawDirectory();
        $('colleges-tab').click();
        $('college-search').focus();
    }));
    let visibleRows = [];
    const download = button('Скачать таблицу CSV', () => downloadNearby(props, visibleRows, selected, limits[Number(radius.value)]));
    download.title = 'Все страницы списка с учётом выбранных УГС и расстояния';
    download.classList.add('csv-download');
    panel.replaceChildren(title);
    if (selected.size) panel.append(element('p', [...selected].map(programLabel).join(' · ')));
    panel.append(controls, status, download, results);
    async function draw() {
        download.disabled = true;
        const max = Number(radius.value);
        let far;
        if (max === 4) {
            status.textContent = 'Загрузка дальних связей…';
            results.replaceChildren();
            try {
                far = new Set((await loadFar())[props.access_area_id] || []);
            } catch {
                if (radius.value === '4') status.textContent = 'Не удалось загрузить дальние связи. Выберите радиус ещё раз.';
                return;
            }
            if (Number(radius.value) !== max) return;
        }
        const rows = [];
        for (const org of organizations) {
            if (selected.size && !org.codes.some(code => selected.has(code))) continue;
            const id = String(org.territory_id);
            const band = local.has(id) ? 0 : daily.has(id) ? 1 : weekend.has(id) ? 2 : monthly.has(id) ? 3 : far?.has(org.place.access_area_id) ? 4 : Infinity;
            if (band <= max) rows.push({org, band, zone: zones[band]});
        }
        rows.sort((a,b) => a.band - b.band);
        if (rows.length) status.replaceChildren('Найдено колледжей и филиалов: ', resultCount(rows.length));
        else status.textContent = 'В выбранной зоне подходящих колледжей и филиалов нет.';
        visibleRows = rows;
        download.disabled = !rows.length;
        renderList(results, rows, selected);
    }
    radius.addEventListener('change', draw);
    draw();
}

window.addEventListener('spo-data-error', () => { $('college-status').textContent = 'Не удалось загрузить данные колледжей.'; });

function resultCount(value) {
    const count = document.createElement('strong');
    count.className = 'result-count';
    count.textContent = value.toLocaleString('ru-RU');
    return count;
}


function centralityGroups(rows) {
    const data=rows.filter(r=>r.population>0 && Number.isFinite(r.share));
    if(!data.length)return null;
    const median=key=>{
        const values=data.map(r=>r[key]).sort((a,b)=>a-b);
        const mid=Math.floor(values.length/2);
        return (values[mid]+values[Math.floor((values.length-1)/2)])/2;
    };
    const x=median('population'),y=median('share');
    const names=['Локальный участник','Высококонкурентный рынок','Локальный монополист по отдельным УГС','Лидер территориального рынка'];
    for(const r of data){
        r.populationHigh=r.population>x;
        r.shareHigh=r.share>y;
        r.group=Number(r.populationHigh)+2*Number(r.shareHigh);
        r.type=names[r.group];
    }
    return {data,x,y,names};
}

function describeCentrality(rows,single) {
    const host=$('college-centrality');
    const result=centralityGroups(rows);
    if(!result){
        host.textContent=rows.length?'Для сравнения нужны данные об охвате и доступных УГС.':'';
        return;
    }
    const {data,x,y}=result;
    const share=(100*y).toLocaleString('ru-RU',{maximumFractionDigits:2});
    const details=element('details',null,'access-breakdown');
    details.append(element('summary','Как определяется конкурентная позиция'),
        element('p','Число конкурентов показано отдельно. Для определения позиции сравниваются потенциальный охват и доля молодых жителей, для которых данная УГС в пределах 150 км представлена только в этом колледже.'+(single?'':' Для нескольких УГС берётся среднее по направлениям колледжа с учётом фильтра. Каждое направление имеет одинаковый вес. Нулевые доли включены.')),
        element('p','Медианы в текущей выборке — '+x.toLocaleString('ru-RU')+' чел. и '+share+' %. Позиция определена для '+data.length+' из '+rows.length+' организаций.'));
    const list=element('ul');
    const descriptions=['оба показателя не превышают медиану','выше медианы только охват','выше медианы только уникальность предложения','оба показателя выше медианы'];
    for(const i of [3,2,1,0])list.append(element('li',result.names[i]+' — '+descriptions[i]+'.'));
    details.append(list,element('p','Названия групп условны. Лидерство относится к охвату и уникальности предложения в текущей выборке. Локальная монополия возможна по отдельным УГС для части жителей. Качество обучения, фактическая доля рынка и спрос на выпускников не оцениваются.'),
        element('p','При изменении фильтров медианы пересчитываются. Сравнение проводится до округления. Для поиска других колледжей с той же УГС учитываются все регионы независимо от фильтра.'));
    host.replaceChildren(details);
}

function exportDirectory(rows) {
    const table=[['ID мониторинга','Колледж или филиал','Регион','Муниципалитет','Конкурентная позиция',
        'Потенциальный охват до 150 км, чел.','Код УГС','УГС','Конкуренты до 150 км',
        'Конкурентов в среднем на жителя','Уникальный охват до 150 км, чел.','Студентов во всём колледже']];
    for(const row of rows){
        for(const item of row.directions.length ? row.directions : [{}]){
            table.push([row.org.org_id,row.name,row.region,row.place,row.type,row.population,
                item.code,programs.get(item.code),item.rivals,item.average,item.count,row.students]);
        }
    }
    saveCsv('Колледжи и УГС — охват до 150 км.csv',table);
}
