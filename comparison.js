const number = new Intl.NumberFormat('ru-RU');
const areas = new Map();
const byTerritory = new Map();
const coverage = new Map();
const regionalPopulation = new Map();
let programs, neighbors;

function node(tag, text) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    return el;
}

function nearby(area, limit, far) {
    const ids = new Set([area.id]);
    const links = neighbors[area.tid] || {};
    for (const [distance, band] of [[50,'daily'], [150,'weekend'], [400,'monthly']]) {
        if (limit >= distance) for (const id of links[band] || []) ids.add(byTerritory.get(String(id)));
    }
    if (limit === 1000) for (const id of far[area.id] || []) ids.add(String(id));
    return [...ids].flatMap(id => areas.get(id)?.orgs || []);
}

// Count each origin's residents once for each destination college.
function calculateReach(limit) {
    const result = new Map();
    for (const origin of areas.values()) {
        if (!origin.road || !origin.population) continue;
        const providers = nearby(origin, limit);
        const byCode = new Map();
        for (const org of providers) {
            const id = String(org.org_id);
            if (!result.has(id)) result.set(id, {
                population:0, local:0, places:0, unique:new Map(), competition:new Map()
            });
            const reach = result.get(id);
            reach.places++;
            if (origin.region === org.place.region_name) reach.local += origin.population;
            result.get(id).population += origin.population;
            for (const code of org.codes) {
                if (!byCode.has(code)) byCode.set(code,new Set());
                byCode.get(code).add(id);
            }
        }
        // Competitors share at least one origin with the college.
        for (const [code,ids] of byCode) {
            for (const id of ids) {
                const reach=result.get(id);
                if (!reach.competition.has(code)) reach.competition.set(code,{others:new Set(),weighted:0});
                const stat=reach.competition.get(code);
                for (const other of ids) if (other!==id) stat.others.add(other);
                stat.weighted+=(ids.size-1)*origin.population;
                if (ids.size===1) reach.unique.set(code,(reach.unique.get(code)||0)+origin.population);
            }
        }
    }
    // Only totals are needed after the union across origins.
    for (const reach of result.values()) {
        for (const [code,stat] of reach.competition) {
            reach.competition.set(code,{rivals:stat.others.size,average:stat.weighted/reach.population});
        }
    }
    return result;
}

export function significance(org, selected=new Set(), limit=50) {
    if (!coverage.has(limit)) coverage.set(limit,calculateReach(limit));
    const reach = coverage.get(limit).get(String(org.org_id));
    if (!reach || !areas.get(String(org.place.access_area_id))?.road) return null;
    const codes=[...new Set(org.codes)].filter(code=>!selected.size || selected.has(code));
    const counts=codes.map(code=>reach.unique.get(code)||0);
    const leaders=codes.map((code,i)=>({code,count:counts[i]}))
        .filter(item=>item.count>0)
        .sort((a,b)=>b.count-a.count || a.code.localeCompare(b.code));
    const unique=counts.length===1 ? counts[0] : null;
    const exclusiveCount=counts.length ? counts.filter(n=>n>0).length : null;
    const share=counts.length ? counts.reduce((a,b)=>a+b,0)/(counts.length*reach.population) : null;
    const population = regionalPopulation.get(org.place.region_name);
    return {population:reach.population,places:reach.places,unique,
        competition:reach.competition,share,exclusiveCount,leaders,peak:leaders[0]?.count??(codes.length?0:null),considered:counts.length,
        regional:population?reach.local/population:null};
}

export function collegeReach(org) {
    const section = node('details');
    section.className = 'college-reach';
    section.append(node('summary', 'Конкуренция и охват по УГС'));
    section.open=true;
    section.addEventListener('toggle', () => {
        if (!section.open || section.childElementCount > 1) return;
        const origin = areas.get(String(org.place.access_area_id));
        if (!origin?.road) {
            section.append(node('p', 'Нет данных о транспортных связях.'));
            return;
        }
        const limits = [50,150];
        const data = limits.map(limit => {
            if (!coverage.has(limit)) coverage.set(limit, calculateReach(limit));
            return coverage.get(limit).get(String(org.org_id));
        });
        section.append(node('p', 'Потенциальный охват — число жителей 15–25 лет, которым доступен колледж. Конкуренты — другие колледжи и филиалы с той же УГС, доступные хотя бы части этих жителей. Среднее показывает, сколько таких организаций доступно одному жителю. Строка «Только здесь» показывает число и долю жителей, которым доступен только этот колледж по данной УГС.'));
        const table = node('table');
        table.className = 'data-table';
        const header = table.createTHead().insertRow();
        for (const label of ['УГС и охват','До 50 км','До 150 км']) header.append(node('th',label));
        const body = table.createTBody();
        for (const code of [null,...org.codes]) {
            const row = body.insertRow();
            row.insertCell().textContent = code ? code + ' ' + programs.get(code) : 'Потенциальный';
            for (const reach of data) {
                const cell=row.insertCell();
                if(!reach){cell.textContent='—';continue;}
                if(!code){cell.textContent=number.format(reach.population)+' чел.';continue;}
                const {rivals,average}=reach.competition.get(code);
                const count=reach.unique.get(code)||0;
                cell.append(node('strong','Конкурентов — '+number.format(rivals)),
                    node('div','В среднем на жителя — '+formatCompetition(average)),
                    node('div','Только здесь — '+number.format(count)+' чел. ('+
                        (count/reach.population).toLocaleString('ru-RU',{style:'percent',maximumFractionDigits:1})+')'));
            }
        }
        const wrap = node('div');
        wrap.className = 'table-wrap';
        wrap.append(table);
        section.append(wrap,node('p','Учтены территории с известной численностью молодёжи и дорожными связями. Один человек может входить в охват нескольких УГС. Тире означает отсутствие данных.'));
    });
    const block=node('section');
    block.append(node('h3','Кому доступен колледж в пределах 150 км'));
    const info=significance(org,new Set(),150);
    if (!info) {
        block.append(node('p','Недостаточно данных для оценки охвата.'));
        return block;
    }
    block.append(node('p','В пределах 150 км живут '+number.format(info.population)+' человек в возрасте 15–25 лет. В расчёте учтено территорий — '+info.places+'.'));
    if (info.share!==null) block.append(node('p','По '+info.exclusiveCount+' из '+info.considered+' УГС этот колледж — единственный в пределах 150 км хотя бы для части жителей.'));
    if (info.regional!==null) block.append(node('p','В зоне охвата живёт '+(100*info.regional).toLocaleString('ru-RU',{maximumFractionDigits:1})+' % всех жителей 15–25 лет региона, где расположен колледж.'));
    block.append(section);

    return block;
}

export function initReach(orgs, territories, catalog, links) {
    coverage.clear();
    regionalPopulation.clear();
    areas.clear();
    byTerritory.clear();
    programs = catalog;
    neighbors = links;
    for (const [tid,p] of territories) {
        const id = String(p.access_area_id);
        byTerritory.set(tid,id);
        if (areas.has(id)) continue;
        areas.set(id,{id,tid,date:p.access_city ? p.access_city_population_date : p.population_date,region:p.region_name,orgs:[],road:p.access_status !== 'no_road_data',
            name:p.access_city || p.municipal_district_name_short + ' (' + p.municipal_district_type + ')',
            population:Number(p.access_city ? p.access_city_population_15_25 : p.population_15_25) || null});
    }
    for (const area of areas.values()) {
        regionalPopulation.set(area.region,(regionalPopulation.get(area.region)||0)+(area.population||0));
    }
    for (const org of orgs) areas.get(String(org.place.access_area_id)).orgs.push(org);
}

export function formatCompetition(value){
    return value>0 && value<0.05 ? 'менее 0,1' : value.toLocaleString('ru-RU',{maximumFractionDigits:1});
}
